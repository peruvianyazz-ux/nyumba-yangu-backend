"""
Storage, syncing, account steps, and chat queue for the Android and Windows apps.
Strips built-in static products when saving/syncing and restores them locally in memory.
Checks per-household `rev` first during sync polling and supports "Z:" compression.
"""

import copy
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime

import cloud_storage as C
import sync_core as S

DEFAULT_SERVER = "https://34-ace.vercel.app"
PBKDF2_ITERATIONS = 200_000
MAX_OFFLINE_FAILS = 5
OFFLINE_LOCKOUT_SECONDS = 300
REQUEST_TIMEOUT = 30
MAX_CHAT_BATCH = 50


class DeviceError(Exception):
    """Base for everything the screens may need to explain."""


class NetworkError(DeviceError):
    """The server could not be reached."""


class AuthError(DeviceError):
    """Wrong password, no approval yet, too many attempts, or nothing to unlock offline."""


class UnverifiedError(AuthError):
    """Account exists, email code still needs to be verified."""


class EmailRequiredError(AuthError):
    """Existing account needs to add and verify an email once."""


class MailFailedError(DeviceError):
    """Pending account created/updated, but sending the email failed."""


class SessionExpired(DeviceError):
    """This device's sign-in no longer works. Sign in again; nothing on the device is lost."""


class TemporaryError(DeviceError):
    """The server is busy or had a problem. Trying again later is fine."""


class SyncBusy(DeviceError):
    """A sync is already running."""


class StateDamaged(DeviceError):
    """The saved file on this device could not be read, so it was left untouched."""


def empty_data() -> dict:
    return {"products": S.default_product_dicts(), "habits": [], "months": {}, "purchases": [], "shopping_items": [], "trips": []}


def _empty_chat() -> dict:
    return {"threads": [], "messages": {}, "queued": {}, "mark": None, "unread": 0}


def _empty_market() -> dict:
    return {"rev": None, "prices": [], "ads": []}


def _replace(target: dict, new: dict):
    target.clear()
    target.update(new)


def _hash(password: str, salt_hex: str, iterations: int) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), iterations).hex()


def _read_json(path: str):
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def urllib_transport(server: str):
    server = server.rstrip("/")

    def call(method: str, path: str, body: dict | None = None, token: str | None = None):
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        data = json.dumps(body, separators=(",", ":")).encode("utf-8") if body is not None else None
        request = urllib.request.Request(server + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
                status, raw = response.status, response.read()
        except urllib.error.HTTPError as exc:
            status, raw = exc.code, exc.read()
        except (urllib.error.URLError, OSError, ValueError) as exc:
            raise NetworkError(f"Could not reach the server ({exc})") from exc
        try:
            parsed = json.loads(raw.decode("utf-8")) if raw else {}
        except ValueError:
            parsed = {}
        return status, parsed if isinstance(parsed, dict) else {}

    return call


class DeviceStore:
    remote = None

    def __init__(self, folder: str, server: str = DEFAULT_SERVER, transport=None):
        self.folder = folder
        self.path = os.path.join(folder, "device_state.json")
        self.lock = threading.RLock()
        self._sync_mutex = threading.Lock()
        self.call = transport or urllib_transport(server)
        self.server = server
        self._offline_fails: dict[str, tuple[int, float]] = {}
        self.state = self._load()

    def _load(self) -> dict:
        os.makedirs(self.folder, exist_ok=True)
        found = [p for p in (self.path, self.path + ".bak") if os.path.exists(p)]
        for path in found:
            state = _read_json(path)
            if state is not None:
                state.setdefault("accounts", {})
                state.setdefault("last_user", None)
                state.setdefault("remember", True)
                state.setdefault("policies", S.default_policies())
                state.setdefault("seen_version", S.APP_VERSION)
                for acct in state["accounts"].values():
                    acct.setdefault("admin", False)
                    acct.setdefault("rev", None)
                    acct.setdefault("chat", _empty_chat())
                    acct.setdefault("market", _empty_market())
                    acct.setdefault("policies", S.default_policies())
                    acct.setdefault("seen_version", S.APP_VERSION)
                    acct["base"] = S.with_static_products(acct.get("base") or empty_data())
                    acct["local"] = S.with_static_products(acct.get("local") or empty_data())
                return state
        if found:
            raise StateDamaged("The saved data on this device could not be read. It was not changed.")
        return {"version": 1, "last_user": None, "remember": True, "policies": S.default_policies(), "seen_version": S.APP_VERSION, "accounts": {}}

    def _write(self):
        with self.lock:
            serializable = {
                "version": self.state.get("version", 1),
                "last_user": self.state.get("last_user"),
                "remember": self.state.get("remember", True),
                "policies": self.state.get("policies") or S.default_policies(),
                "seen_version": self.state.get("seen_version", S.APP_VERSION),
                "accounts": {},
            }
            for k, acct in self.state["accounts"].items():
                copy_acct = dict(acct)
                copy_acct["base"] = S.strip_static_products(acct["base"])
                copy_acct["local"] = S.strip_static_products(acct["local"])
                serializable["accounts"][k] = copy_acct
            text = json.dumps(serializable, ensure_ascii=False, separators=(",", ":"))
            if _read_json(self.path) is not None:
                try:
                    with open(self.path, "rb") as src, open(self.path + ".bak", "wb") as dst:
                        dst.write(src.read())
                except OSError:
                    pass
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(text)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, self.path)
            try:
                os.chmod(self.path, 0o600)
            except OSError:
                pass

    @staticmethod
    def _key(username: str) -> str:
        return (username or "").strip().casefold()

    def _acct(self, username: str) -> dict:
        acct = self.state["accounts"].get(self._key(username))
        if acct is None:
            raise AuthError("This account is not on this device")
        acct.setdefault("admin", False)
        acct.setdefault("rev", None)
        acct.setdefault("chat", _empty_chat())
        acct.setdefault("market", _empty_market())
        acct.setdefault("policies", S.default_policies())
        acct.setdefault("seen_version", S.APP_VERSION)
        return acct

    def _token(self, username: str) -> str:
        token = self._acct(username).get("token")
        if not token:
            raise SessionExpired("Please sign in again")
        return token

    def _post_auth(self, username: str, path: str, body: dict | None = None) -> dict:
        token = self._token(username)
        status, reply = self.call("POST", path, body if body is not None else {}, token)
        if status == 401:
            raise SessionExpired(reply.get("error") or "Please sign in again")
        if status in (400, 403, 404, 429):
            raise AuthError(reply.get("error") or "Request refused")
        if status != 200:
            raise TemporaryError(reply.get("error") or "The server had a problem. Please try again.")
        return reply

    # ---------- Store compatibility ----------
    def has_users(self) -> bool:
        return bool(self.state["accounts"])

    def users(self) -> list[dict]:
        return [{"username": a["username"], "admin": bool(a.get("admin")), "approved": True}
                for a in self.state["accounts"].values()]

    def get_user(self, username: str | None):
        a = self.state["accounts"].get(self._key(username or ""))
        return {"username": a["username"], "admin": bool(a.get("admin")), "approved": True} if a else None

    def is_admin(self, username: str | None) -> bool:
        u = self.get_user(username)
        return bool(u and u.get("admin"))

    def unread_count(self, username: str, is_admin: bool = False) -> int:
        with self.lock:
            acct = self.state["accounts"].get(self._key(username))
            return int(acct.get("chat", {}).get("unread") or 0) if acct else 0

    def refresh_auth(self):
        pass

    def data_for_user(self, username: str) -> dict:
        return self._acct(username)["local"]

    def save(self, username: str, data: dict):
        with self.lock:
            self._acct(username)["local"] = data
            self._write()

    # ---------- Auth ----------
    def remembered_user(self) -> str | None:
        last = self.state.get("last_user")
        if self.state.get("remember") and last and self._key(last) in self.state["accounts"]:
            return self.state["accounts"][self._key(last)]["username"]
        return None

    def _finish_online_auth(self, username: str, password: str, token: str, admin: bool, remember: bool) -> dict:
        name = self._store_sign_in(username, password, token, admin=admin)
        self._remember(name, remember)
        try:
            self.sync(name)
        except DeviceError:
            pass
        return {"username": name, "offline": False}

    def sign_in(self, username: str, password: str, remember: bool = True) -> dict:
        username = (username or "").strip()
        if not username or not password:
            raise AuthError("Enter your username and password")
        try:
            status, body = self.call("POST", "/api/sign-in", {"username": username, "password": password}, None)
        except NetworkError:
            name = self._unlock_offline(username, password)
            self._remember(name, remember)
            return {"username": name, "offline": True}
        if status == 200 and body.get("token"):
            return self._finish_online_auth(body["username"], password, body["token"], bool(body.get("admin")), remember)
        if status == 403 and body.get("code") == "unverified":
            raise UnverifiedError((body.get("error") or "Verify your email first.")
                                  + " Verify on this screen or on the website.")
        if status == 403 and body.get("code") == "email_required":
            raise EmailRequiredError((body.get("error") or "Add and verify your email.")
                                     + " Do this here or on the website first.")
        if status in (400, 401, 403, 429):
            raise AuthError(body.get("error") or "Could not sign in")
        raise TemporaryError(body.get("error") or "The server had a problem. Please try again.")

    def start_signup(self, username: str, email: str, password: str, accepted_terms: bool = True) -> dict:
        status, body = self.call("POST", "/api/signup", {
            "username": username.strip(),
            "email": email.strip(),
            "password": password,
            "accepted_terms": bool(accepted_terms),
        })
        if status == 200:
            return body
        if status == 503 and body.get("code") == "mail_failed":
            raise MailFailedError(body.get("error") or "Could not send email right now.")
        if status in (400, 403, 429):
            raise AuthError(body.get("error") or "Could not create account")
        raise TemporaryError(body.get("error") or "The server had a problem. Please try again.")

    def set_email(self, username: str, password: str, email: str) -> dict:
        status, body = self.call("POST", "/api/set-email", {"username": username.strip(), "password": password, "email": email.strip()})
        if status == 200:
            return body
        if status == 503 and body.get("code") == "mail_failed":
            raise MailFailedError(body.get("error") or "Could not send email right now.")
        if status in (400, 401, 403, 429):
            raise AuthError(body.get("error") or "Could not set email")
        raise TemporaryError(body.get("error") or "The server had a problem. Please try again.")

    def resend_code(self, username: str, password: str) -> dict:
        status, body = self.call("POST", "/api/resend-code", {"username": username.strip(), "password": password})
        if status == 200:
            return body
        if status in (400, 401, 403, 429):
            raise AuthError(body.get("error") or "Could not resend code")
        raise TemporaryError(body.get("error") or "The server had a problem. Please try again.")

    def verify_email(self, username: str, password: str, code: str, remember: bool = True) -> dict:
        status, body = self.call("POST", "/api/verify-email", {"username": username.strip(), "password": password, "code": code.strip()})
        if status == 200 and body.get("token"):
            return self._finish_online_auth(body["username"], password, body["token"], bool(body.get("admin")), remember)
        if status in (400, 401, 403, 429):
            raise AuthError(body.get("error") or "Could not verify code")
        raise TemporaryError(body.get("error") or "The server had a problem. Please try again.")

    def start_password_reset(self, identifier: str) -> dict:
        status, body = self.call("POST", "/api/forgot-password/start", {"identifier": (identifier or "").strip()})
        if status == 200:
            return body
        if status == 503 and body.get("code") == "mail_failed":
            raise MailFailedError(body.get("error") or "Could not send reset code right now.")
        if status in (400, 403, 404, 429):
            raise AuthError(body.get("error") or "Could not start password reset")
        raise TemporaryError(body.get("error") or "The server had a problem. Please try again.")

    def confirm_password_reset(self, identifier: str, code: str, new_password: str) -> dict:
        status, body = self.call("POST", "/api/forgot-password/confirm", {
            "identifier": (identifier or "").strip(),
            "code": (code or "").strip(),
            "new_password": new_password,
        })
        if status == 200:
            return body
        if status in (400, 401, 403, 404, 429):
            raise AuthError(body.get("error") or "Could not reset password")
        raise TemporaryError(body.get("error") or "The server had a problem. Please try again.")

    def change_username(self, username: str, new_username: str) -> str:
        reply = self._post_auth(username, "/api/username", {"new_username": new_username.strip()})
        new_name = reply["username"]
        with self.lock:
            old_key, new_key = self._key(username), self._key(new_name)
            acct = self._acct(username)
            acct["username"] = new_name
            if old_key != new_key:
                self.state["accounts"].pop(old_key, None)
                self.state["accounts"][new_key] = acct
            if self.state.get("last_user") and self._key(self.state["last_user"]) == old_key:
                self.state["last_user"] = new_name
            self._write()
        return new_name

    def _store_sign_in(self, username: str, password: str, token: str, admin: bool = False) -> str:
        with self.lock:
            key = self._key(username)
            acct = self.state["accounts"].get(key)
            if acct is None:
                acct = {"base": empty_data(), "local": empty_data(), "conflicts": [], "last_synced": None, "rev": None, "chat": _empty_chat(), "market": _empty_market(), "policies": S.default_policies(), "seen_version": S.APP_VERSION}
                self.state["accounts"][key] = acct
            acct["username"] = username
            acct["token"] = token
            acct["admin"] = bool(admin)
            acct.setdefault("rev", None)
            acct.setdefault("chat", _empty_chat())
            acct["salt"] = secrets.token_hex(16)
            acct["iterations"] = PBKDF2_ITERATIONS
            acct["hash"] = _hash(password, acct["salt"], PBKDF2_ITERATIONS)
            self._offline_fails.pop(key, None)
            self._write()
            return username

    def _unlock_offline(self, username: str, password: str) -> str:
        key = self._key(username)
        fails = self._offline_fails.get(key)
        if fails and fails[1] > time.time():
            raise AuthError(f"Too many wrong attempts. Try again in about {int((fails[1] - time.time()) // 60) + 1} min.")
        acct = self.state["accounts"].get(key)
        if acct is None:
            raise AuthError("No connection, and this account hasn't been signed in on this device yet.")
        if hmac.compare_digest(_hash(password, acct["salt"], acct["iterations"]), acct["hash"]):
            self._offline_fails.pop(key, None)
            return acct["username"]
        count = (fails[0] if fails else 0) + 1
        self._offline_fails[key] = (0, time.time() + OFFLINE_LOCKOUT_SECONDS) if count >= MAX_OFFLINE_FAILS else (count, 0.0)
        raise AuthError("Wrong username or password.")

    def _remember(self, username: str, remember: bool):
        with self.lock:
            self.state["last_user"] = username if remember else None
            self.state["remember"] = bool(remember)
            self._write()

    def sign_out(self, username: str):
        with self.lock:
            acct = self.state["accounts"].get(self._key(username))
            token = acct.get("token") if acct else None
        if token:
            try:
                self.call("POST", "/api/sign-out", {}, token)
            except DeviceError:
                pass
        with self.lock:
            if acct:
                acct["token"] = None
            self.state["last_user"] = None
            self._write()

    def delete_account(self, username: str, password: str):
        self._post_auth(username, "/api/account/delete", {"password": password})
        with self.lock:
            key = self._key(username)
            self.state["accounts"].pop(key, None)
            self._offline_fails.pop(key, None)
            if self.state.get("last_user") and self._key(self.state["last_user"]) == key:
                self.state["last_user"] = None
            self._write()

    # ---------- Status & Sync ----------
    def pending_count(self, username: str) -> int:
        with self.lock:
            acct = self._acct(username)
            return len(S.diff(acct["base"], acct["local"]))

    def conflicts(self, username: str) -> list[dict]:
        with self.lock:
            return copy.deepcopy(self._acct(username)["conflicts"])

    def last_synced(self, username: str) -> str | None:
        return self._acct(username).get("last_synced")

    def has_session(self, username: str) -> bool:
        return bool(self._acct(username).get("token"))

    def sync(self, username: str, during=None) -> dict:
        if not self._sync_mutex.acquire(blocking=False):
            raise SyncBusy("A sync is already running")
        try:
            with self.lock:
                acct = self._acct(username)
                token = acct.get("token")
                if not token:
                    raise SessionExpired("Please sign in again to sync")
                sent = copy.deepcopy(acct["local"])
                changes = S.diff(acct["base"], sent)
                cur_pol_ts = (acct.get("policies") or {}).get("updated", "")
                payload = {"compressed": True, "rev": acct.get("rev"), "policies_updated": cur_pol_ts}
                if changes:
                    payload["changes_z"] = C.encode(changes)
                else:
                    payload["changes"] = []

            status, body = self.call("POST", "/api/sync", payload, token)
            if status == 401:
                raise SessionExpired(body.get("error") or "Please sign in again")
            if status != 200:
                raise TemporaryError(body.get("error") or "The server had a problem. Please try again.")
            if during:
                during()
            pol_update = None
            if "policies_z" in body:
                pol_update = C.decode(body["policies_z"])
            elif isinstance(body.get("policies"), dict):
                pol_update = body["policies"]

            if body.get("changed") is False:
                with self.lock:
                    acct["last_synced"] = datetime.now().isoformat(timespec="seconds")
                    acct["rev"] = body.get("rev", acct.get("rev"))
                    if pol_update:
                        acct["policies"] = pol_update
                        self.state["policies"] = pol_update
                    self._write()
                return {"sent": 0, "conflicts": len(acct["conflicts"]), "changed": False}

            if "data_z" in body:
                server_data = S.with_static_products(C.decode(body["data_z"]))
            else:
                server_data = S.with_static_products(body["data"])

            with self.lock:
                new_base, new_local = S.finish_sync(acct["base"], sent, acct["local"], server_data, body["conflicts"])
                acct["base"] = new_base
                _replace(acct["local"], new_local)
                acct["conflicts"] = body["conflicts"]
                acct["rev"] = body.get("rev")
                if pol_update:
                    acct["policies"] = pol_update
                    self.state["policies"] = pol_update
                acct["last_synced"] = datetime.now().isoformat(timespec="seconds")
                self._write()
            return {"sent": len(changes), "conflicts": len(body["conflicts"]), "changed": True}
        finally:
            self._sync_mutex.release()

    def resolve(self, username: str, kind: str, key: str, keep: str):
        if not self._sync_mutex.acquire(blocking=False):
            raise SyncBusy("A sync is running. Try again in a moment.")
        try:
            with self.lock:
                acct = self._acct(username)
                conflict = next((c for c in acct["conflicts"] if c["kind"] == kind and c["key"] == key), None)
                if conflict is None:
                    return
                base, local = S.resolve(acct["base"], acct["local"], conflict, keep)
                acct["base"] = base
                _replace(acct["local"], local)
                acct["conflicts"] = [c for c in acct["conflicts"] if c is not conflict]
                self._write()
        finally:
            self._sync_mutex.release()

    # ---------- Chat (strict thread_id isolation, offline queue) ----------
    @staticmethod
    def _tkey(thread: str | None) -> str:
        return thread or "_self"

    def queue_message(self, username: str, body: str, thread: str | None = None) -> dict:
        text = (body or "").strip()
        if not text:
            raise AuthError("Enter a message")
        with self.lock:
            acct = self._acct(username)
            side = "admin" if acct.get("admin") else "user"
            msg = {
                "id": secrets.token_hex(8),
                "thread_id": self._tkey(thread),
                "from": side,
                "body": text[:2000],
                "created": datetime.now().astimezone().isoformat(timespec="seconds"),
                "queued": True,
            }
            acct["chat"]["queued"].setdefault(self._tkey(thread), []).append(msg)
            self._write()
            return copy.deepcopy(msg)

    def chat_messages(self, username: str, thread: str | None = None) -> list[dict]:
        with self.lock:
            chat = self._acct(username)["chat"]
            tkey = self._tkey(thread)
            synced = [m for m in chat["messages"].get(tkey, []) if tkey == "_self" or m.get("thread_id", tkey) == tkey]
            seen = {m["id"] for m in synced}
            queued = [m for m in chat["queued"].get(tkey, []) if m["id"] not in seen]
            return copy.deepcopy(synced + queued)

    def cached_threads(self, username: str) -> list[dict]:
        with self.lock:
            return copy.deepcopy(self._acct(username)["chat"].get("threads", []))

    def flush_chat(self, username: str, thread: str | None = None) -> bool:
        with self.lock:
            chat = self._acct(username)["chat"]
            targets = [self._tkey(thread)] if thread is not None or not self.is_admin(username) else list(chat["queued"])
        changed = False
        for tkey in targets:
            while True:
                with self.lock:
                    pending = list(self._acct(username)["chat"]["queued"].get(tkey, []))[:MAX_CHAT_BATCH]
                if not pending:
                    break
                payload = {"messages": [{"id": m["id"], "body": m["body"], "created": m["created"]} for m in pending]}
                if tkey != "_self":
                    payload["thread"] = tkey
                reply = self._post_auth(username, "/api/messages/send", payload)
                stored = set(reply.get("stored", []))
                with self.lock:
                    q = self._acct(username)["chat"]["queued"].get(tkey, [])
                    self._acct(username)["chat"]["queued"][tkey] = [m for m in q if m["id"] not in stored]
                    if not self._acct(username)["chat"]["queued"][tkey]:
                        self._acct(username)["chat"]["queued"].pop(tkey, None)
                    self._write()
                changed = True
                if not stored:
                    break
        return changed

    def fetch_threads(self, username: str) -> list[dict]:
        self.flush_chat(username)
        reply = self._post_auth(username, "/api/messages/threads", {})
        rows = reply.get("threads", [])
        with self.lock:
            chat = self._acct(username)["chat"]
            chat["threads"] = rows
            chat["unread"] = sum(int(r.get("unread") or 0) for r in rows)
            self._write()
        return copy.deepcopy(rows)

    def fetch_thread(self, username: str, thread: str | None = None) -> list[dict]:
        self.flush_chat(username, thread)
        payload = {"thread": thread} if thread else {}
        reply = self._post_auth(username, "/api/messages/thread", payload)
        msgs = reply.get("messages", [])
        with self.lock:
            chat = self._acct(username)["chat"]
            chat["messages"][self._tkey(thread)] = msgs
            if not self.is_admin(username):
                chat["unread"] = sum(1 for m in msgs if m.get("from") == "admin" and not m.get("read"))
            self._write()
        return self.chat_messages(username, thread)

    def mark_chat_read(self, username: str, thread: str | None = None) -> int:
        payload = {"thread": thread} if thread else {}
        reply = self._post_auth(username, "/api/messages/read", payload)
        with self.lock:
            chat = self._acct(username)["chat"]
            if self.is_admin(username):
                for r in chat.get("threads", []):
                    if r.get("uid") == thread:
                        r["unread"] = 0
                chat["unread"] = sum(int(r.get("unread") or 0) for r in chat.get("threads", []))
            else:
                chat["unread"] = 0
            self._write()
        return int(reply.get("read") or 0)

    def poll_chat_mark(self, username: str) -> bool:
        reply = self._post_auth(username, "/api/messages/mark", {})
        mark = str(reply.get("mark") or "0")
        with self.lock:
            prev = self._acct(username)["chat"].get("mark")
        if mark == prev:
            return False
        if self.is_admin(username):
            self.fetch_threads(username)
        else:
            self.fetch_thread(username)
        with self.lock:
            self._acct(username)["chat"]["mark"] = mark
            self._write()
        return True

    def admin_accounts(self, username: str) -> list[dict]:
        return self._post_auth(username, "/api/admin/accounts", {}).get("accounts", [])

    def admin_account(self, username: str, uid: str) -> dict:
        return self._post_auth(username, "/api/admin/account", {"uid": uid})

    # ---------- Market Prices & Admin Ads ----------
    def cached_market(self, username: str) -> dict:
        with self.lock:
            return copy.deepcopy(self._acct(username)["market"])

    def fetch_market(self, username: str, force: bool = False) -> dict:
        with self.lock:
            prev_rev = None if force else self._acct(username)["market"].get("rev")
        reply = self._post_auth(username, "/api/market/prices", {
            "action": "fetch",
            "rev": prev_rev,
            "compressed": True,
        })
        if reply.get("changed") is False:
            return self.cached_market(username)
        prices = (C.decode(reply["prices_z"]) or {}).get("entries", []) if "prices_z" in reply else reply.get("prices", [])
        ads = (C.decode(reply["ads_z"]) or {}).get("ads", []) if "ads_z" in reply else reply.get("ads", [])
        with self.lock:
            m = self._acct(username)["market"]
            m["rev"] = reply.get("rev")
            m["prices"] = prices
            m["ads"] = ads
            self._write()
            return copy.deepcopy(m)

    def share_market_price(self, username: str, payload: dict) -> dict:
        reply = self._post_auth(username, "/api/market/prices", payload)
        entry = reply["entry"]
        with self.lock:
            m = self._acct(username)["market"]
            m["prices"] = [e for e in m["prices"] if e.get("id") != entry.get("id")]
            m["prices"].insert(0, entry)
            m["prices"] = m["prices"][:S.MARKET_MAX_ENTRIES]
            m["rev"] = reply.get("rev")
            self._write()
        return entry

    def delete_market_price(self, username: str, price_id: str, reason: str = "") -> dict:
        payload = {"id": price_id}
        if reason:
            payload["reason"] = reason
        reply = self._post_auth(username, "/api/market/prices/delete", payload)
        with self.lock:
            m = self._acct(username)["market"]
            m["prices"] = [e for e in m["prices"] if e.get("id") != price_id]
            if reply.get("rev") is not None:
                m["rev"] = reply.get("rev")
            self._write()
        return reply

    def admin_list_ads(self, username: str) -> list[dict]:
        return self._post_auth(username, "/api/admin/ads", {"action": "list"}).get("ads", [])

    def admin_save_ad(self, username: str, ad: dict) -> tuple[list[dict], int]:
        reply = self._post_auth(username, "/api/admin/ads", {"action": "save", "ad": ad})
        return reply.get("ads", []), int(reply.get("rev") or 0)

    def admin_toggle_ad(self, username: str, ad_id: str) -> tuple[list[dict], int]:
        reply = self._post_auth(username, "/api/admin/ads", {"action": "toggle", "id": ad_id})
        return reply.get("ads", []), int(reply.get("rev") or 0)

    def admin_delete_ad(self, username: str, ad_id: str) -> tuple[list[dict], int]:
        reply = self._post_auth(username, "/api/admin/ads", {"action": "delete", "id": ad_id})
        return reply.get("ads", []), int(reply.get("rev") or 0)

    # ---------- Help, Policies & Android Release ----------
    def policies(self, username: str | None = None) -> dict:
        with self.lock:
            base = S.default_policies()
            if username and self._key(username) in self.state["accounts"]:
                stored = self._acct(username).get("policies") or {}
            else:
                stored = self.state.get("policies") or {}
            base.update({k: v for k, v in stored.items() if v is not None})
            return base

    def has_unseen_update(self, username: str | None = None) -> bool:
        with self.lock:
            pol = self.policies(username)
            latest = pol.get("latest_android_version") or S.APP_VERSION
            if not S.is_newer_version(latest, S.APP_VERSION):
                return False
            if username and self._key(username) in self.state["accounts"]:
                seen = self._acct(username).get("seen_version") or S.APP_VERSION
            else:
                seen = self.state.get("seen_version") or S.APP_VERSION
            return S.is_newer_version(latest, seen)

    def mark_update_seen(self, username: str | None = None):
        with self.lock:
            latest = self.policies(username).get("latest_android_version") or S.APP_VERSION
            self.state["seen_version"] = latest
            if username and self._key(username) in self.state["accounts"]:
                self._acct(username)["seen_version"] = latest
            self._write()

    def admin_get_policies(self, username: str) -> dict:
        pol = self._post_auth(username, "/api/admin/policies", {"action": "get"}).get("policies") or S.default_policies()
        with self.lock:
            self._acct(username)["policies"] = pol
            self.state["policies"] = pol
            self._write()
        return pol

    def admin_save_policies(self, username: str, payload: dict) -> dict:
        pol = self._post_auth(username, "/api/admin/policies", {"action": "save", "policies": payload}).get("policies") or payload
        with self.lock:
            self._acct(username)["policies"] = pol
            self.state["policies"] = pol
            self._write()
        return pol
