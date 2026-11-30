"""
Household Inventory, Purchases & Shopping Planner  --  WEB / MULTI-DEVICE EDITION (Flet)

Run this on ONE computer (laptop, desktop, Raspberry Pi). Every phone / laptop that
opens its address in a browser can sign in. Each account has private data; only the
admin can inspect every account's data. Updates sync across devices signed into the
same account.

Features
  * Separate approved accounts and private per-user data files (first account = admin)
  * Admin approval for signups/account requests, plus in-app admin messaging
  * Admin-controlled access to account management
  * Live updates between devices (no refresh needed)
  * Phone-friendly layout (switches automatically on narrow screens)
  * "Keep me signed in" on trusted devices

Start:     pip install "flet[all]"      then      python household_app.py
Data in:   ~/HouseholdTracker/   (private account files are in its users/ folder)
Hosted:    on Vercel (see README.md) the data lives in online Redis storage instead.
"""

import asyncio
import calendar
import functools
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import socket
import threading
import time
import uuid
from datetime import date, datetime, timedelta

import flet as ft

import account_service
import messaging
from account_service import AccountError
from cloud_storage import (CODE_KEY_PREFIX, DATA_KEY_PREFIX, MARK_KEY, MARK_PREFIX, MARKET_ADS_KEY,
                           MARKET_PRICES_KEY, MARKET_REV_KEY, MSG_KEY_PREFIX, POLICIES_KEY,
                           RESET_KEY_PREFIX, REV_KEY_PREFIX, USERS_KEY, ConflictError, LocalStorage,
                           RedisStorage, StorageError, decode, encode, fingerprint)
from sync_core import (APP_VERSION, CATEGORIES as CORE_CATEGORIES, COMPANY_ADDRESS, COMPANY_NAME,
                       COPYRIGHT_NOTICE, DEFAULT_PRODUCTS, DEFAULT_TERMS_OF_SERVICE,
                       MARKET_MAX_ENTRIES, MAX_ADS, NO_DEPLETE_CATEGORIES, SUPPORT_EMAIL,
                       SUPPORT_PHONE, SUPPORT_WA_URL, UNITS, default_policies,
                       default_product_dicts, is_newer_version, normalize_ad, normalize_market_entry,
                       normalize_policies, strip_static_products, with_static_products)

# ----------------------------------------------------------------------
# SETTINGS
# ----------------------------------------------------------------------
APP_DIR = os.environ.get("HOUSEHOLD_DATA_DIR") or os.path.join(os.path.expanduser("~"), "HouseholdTracker")
DATA_FILE = os.path.join(APP_DIR, "household_tracker_data.json")
BACKUP_FILE = DATA_FILE + ".bak"
USERS_FILE = os.path.join(APP_DIR, "household_users.json")
LEGACY_FILE = "household_tracker_data.json"  # file used by the very first version

COMPACT_WIDTH = 820          # screens narrower than this get the phone layout
PBKDF2_ITERATIONS = 200_000
MIN_PASSWORD_LEN = 8
MAX_FAILED_LOGINS = 5
LOCKOUT_SECONDS = 300
TOKEN_DAYS = 30
TOKEN_KEY = "hh_token"
def _env_int(name: str, default: int, minimum: int = 5) -> int:
    try:
        return max(minimum, int(os.environ.get(name) or default))
    except ValueError:
        return default


SYNC_SECONDS = _env_int("HOUSEHOLD_SYNC_SECONDS", 10)  # hosted only: how often an open device checks for changes
APPLE_BLUE = "#007AFF"
APPLE_RED = "#FF3B30"
APPLE_GREEN = "#34C759"

# DEFAULT_PRODUCTS (500 Kenyan household products) and UNITS are imported from sync_core.
DEFAULT_HABITS = [
    "Checked pantry & shelves before shopping",
    "Bought only needed items (avoided impulse buys)",
    "Compared unit prices (Ksh per kg/L)",
    "Kept receipt & logged monthly spend",
    "Checked for bulk discounts on staples",
]

CATEGORIES = ["All", *CORE_CATEGORIES]

# Products that are never "used up", so they have no date depleted: durable/non-consumable
# categories (NO_DEPLETE_CATEGORIES), plus these names under other categories.
NO_DEPLETE_NAMES = re.compile(r"\b(fares?|exercise\s*books?|stationery|stationary)\b", re.IGNORECASE)

CADENCES = ["Weekly", "Weekly/Biweekly", "Biweekly", "Monthly", "Quarterly", "As Needed"]

CADENCE_DAYS = {"Weekly": 7, "Weekly/Biweekly": 10, "Biweekly": 14, "Monthly": 30, "Quarterly": 90}

DATE_HINT = "YYYY-MM-DD"
USERNAME_PATTERN = r"[A-Za-z0-9 _.\-]{2,30}"
PENDING_SECONDS = 86400      # an account that never verifies its email is removed after a day

# Brand colours
BRAND_BLUE = "#4287f5"   # icons, fills, highlights
BRAND_RED = "#d92b2b"    # alerts, depleted, today, unread
BLUE_TEXT = "#1f5fcf"    # darker blue for small text / white-text backgrounds (better contrast)


# ----------------------------------------------------------------------
# SMALL HELPERS
# ----------------------------------------------------------------------
def new_id() -> str:
    return uuid.uuid4().hex[:10]


def parse_date(text) -> date | None:
    try:
        return datetime.strptime(str(text).strip(), "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return None


def parse_number(text) -> float | None:
    try:
        value = float(str(text).replace(",", "").strip())
    except (ValueError, TypeError):
        return None
    return value if value >= 0 else None


def fmt_money(value: float) -> str:
    if abs(value - round(value)) < 0.005:
        return f"Ksh {value:,.0f}"
    return f"Ksh {value:,.2f}"


def fmt_qty(value: float) -> str:
    return f"{value:g}"


def fmt_date(iso: str) -> str:
    d = parse_date(iso)
    return d.strftime("%d %b %Y") if d else "—"


def read_json(path: str) -> dict | None:
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, json.JSONDecodeError):
        return None


def atomic_write(path: str, text: str, keep_backup: str | None = None, private: bool = False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if keep_backup and read_json(path) is not None:
        shutil.copy2(path, keep_backup)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
    if private:
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass


def lan_address(port: int) -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return f"http://{ip}:{port}"
    except OSError:
        return f"http://localhost:{port}"


def synced(method):
    """Account changes: start from the latest saved copy, and retry if another server saved first."""
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        with self.lock:
            for attempt in range(3):
                self.refresh_auth()
                try:
                    return method(self, *args, **kwargs)
                except ConflictError:
                    if attempt == 2:
                        raise
    return wrapper


def storage_guard(handler):
    """Show a message, instead of crashing, if online storage fails during an action."""
    @functools.wraps(handler)
    def wrapper(*args, **kwargs):
        try:
            return handler(*args, **kwargs)
        except (StorageError, AccountError) as exc:
            owner = wrapper.owner(args)
            owner._notify(f"{exc}. Please try again.", is_error=True)
            return False
    wrapper.owner = lambda args: args[0]
    return wrapper


# ----------------------------------------------------------------------
# SHARED STORE  (one copy of the data + accounts, shared by every device)
# ----------------------------------------------------------------------
class Store:
    def __init__(self):
        self.lock = threading.RLock()
        self.fails: dict[str, tuple[int, float]] = {}
        self.remote = RedisStorage.from_env()  # None = use local files
        # Chat threads, verification codes and counters: online storage when hosted, files when local.
        self.kv = self.remote or LocalStorage(os.path.join(APP_DIR, "kv"))
        self._unread: dict[str, int] = {}      # unread chat counts, cleared whenever a chat changes
        self._msg_migrated = False
        self._versions: dict[str, str] = {}    # fingerprint of what we last read/saved
        self._data_cache = {}
        if not self.remote and os.environ.get("VERCEL"):
            raise StorageError("Storage is not connected. Add Upstash Redis to this Vercel project, then redeploy")
        self.auth = self._load_auth()
        if self.remote:
            return
        self._legacy_data = self._load_data()
        # Move the old shared dataset into the first (admin) account only.
        admin = next((u for u in self.auth["users"] if u.get("admin")), None)
        if admin and not os.path.exists(self._user_data_path(admin["username"])):
            self._data_cache[admin["username"].casefold()] = self._legacy_data
            self.save_user_data(admin["username"], self._legacy_data)
        self.save_auth()

    # ---------- household data ----------
    def _load_data(self) -> dict:
        base = {
            "products": default_product_dicts(),
            "habits": list(DEFAULT_HABITS),
            "months": {},
            "purchases": [],
            "shopping_items": [],
            "trips": [],
        }
        loaded = None
        for path in (DATA_FILE, BACKUP_FILE, LEGACY_FILE):
            loaded = read_json(path)
            if loaded is not None:
                break
        if loaded:
            for key in base:
                if loaded.get(key):
                    base[key] = loaded[key]
        self._migrate_legacy(base)
        return base

    @staticmethod
    def _migrate_legacy(data: dict):
        for key, rec in data["months"].items():
            old = rec.pop("depletions", None)
            if not old:
                continue
            for product, days in old.items():
                for d in days:
                    try:
                        iso = date(int(key[:4]), int(key[5:7]), int(d)).isoformat()
                    except (ValueError, TypeError):
                        continue
                    data["purchases"].append(
                        {
                            "id": new_id(), "product": product, "bought": "", "qty": 0,
                            "unit_price": 0, "store": "", "depleted": iso,
                            "note": "Imported from earlier version", "by": "",
                        }
                    )

    @staticmethod
    def _empty_data() -> dict:
        return {
            "products": default_product_dicts(),
            "habits": list(DEFAULT_HABITS), "months": {}, "purchases": [],
            "shopping_items": [], "trips": [],
        }

    def _user_data_path(self, username: str) -> str:
        # Data is stored under the account's permanent uid, so renaming a user moves nothing.
        user = self.get_user(username)
        safe = (user or {}).get("uid") or hashlib.sha256(username.casefold().encode("utf-8")).hexdigest()[:20]
        return os.path.join(APP_DIR, "users", f"{safe}.json")

    def _rev_key(self, username: str) -> str:
        return REV_KEY_PREFIX + os.path.splitext(os.path.basename(self._user_data_path(username)))[0]

    def data_rev(self, username: str) -> int:
        raw = self.kv.get(self._rev_key(username))
        try:
            return int(raw) if raw is not None else 0
        except (TypeError, ValueError):
            return 0

    def policies(self) -> dict:
        doc = decode(self.kv.get(POLICIES_KEY)) or {}
        base = default_policies()
        base.update({k: v for k, v in doc.items() if v is not None})
        return base

    def sync_meta(self, username: str) -> tuple[int, dict]:
        rev_raw, pol_raw = self.kv.get_many([self._rev_key(username), POLICIES_KEY])
        try:
            rev = int(rev_raw) if rev_raw is not None else 0
        except (TypeError, ValueError):
            rev = 0
        pol = default_policies()
        pol.update({k: v for k, v in (decode(pol_raw) or {}).items() if v is not None})
        return rev, pol

    def admin_save_policies(self, admin_user: dict, payload: dict) -> dict:
        self._require_admin_user(admin_user)
        try:
            doc = normalize_policies(payload, datetime.now().isoformat(timespec="seconds"))
        except ValueError as exc:
            raise AccountError(str(exc), 400)
        for attempt in range(4):
            raw = self.kv.get(POLICIES_KEY)
            try:
                self.kv.save_if_unchanged(POLICIES_KEY, fingerprint(raw), encode(doc))
                return doc
            except ConflictError:
                if attempt == 3:
                    raise AccountError("Policies storage is busy. Try again.", 409)
        return doc

    def data_for_user(self, username: str) -> dict:
        key = username.casefold()
        with self.lock:
            if self.remote:
                data_key = self._data_key(username)
                self._apply_data(username, self.remote.get(data_key))
                return self._data_cache[key]
            if key not in self._data_cache:
                path = self._user_data_path(username)
                loaded = read_json(path)
                self._data_cache[key] = with_static_products(loaded) if loaded else self._empty_data()
            return self._data_cache[key]

    def save_user_data(self, username: str, data: dict):
        with self.lock:
            if self.remote:
                data_key = self._data_key(username)
                try:
                    self._remote_save(data_key, encode(strip_static_products(data)))
                    self.kv.bump(self._rev_key(username))
                except StorageError:
                    # Don't keep showing a change that was never saved.
                    try:
                        self._apply_data(username, self.remote.get(data_key))
                    except StorageError:
                        pass  # offline: the next successful sync reloads it
                    raise
                self._data_cache[username.casefold()] = data
                return
            path = self._user_data_path(username)
            atomic_write(path, json.dumps(data, indent=2, ensure_ascii=False),
                         keep_backup=path + ".bak")
            self.kv.bump(self._rev_key(username))
            self._data_cache[username.casefold()] = data

    def save(self, username: str, data: dict):
        self.save_user_data(username, data)

    # ---------- online storage ----------
    def _data_key(self, username: str) -> str:
        return DATA_KEY_PREFIX + os.path.splitext(os.path.basename(self._user_data_path(username)))[0]

    def _remote_save(self, key: str, text: str):
        if fingerprint(text) == self._versions.get(key):
            return
        try:
            self.remote.save_if_unchanged(key, self._versions.get(key, ""), text)
        except StorageError:
            self._versions.pop(key, None)  # forces a reload on the next read
            raise
        self._versions[key] = fingerprint(text)

    def _apply_data(self, username: str, raw: str | None) -> bool:
        """Update the cached data IN PLACE, so every open screen sees the same object."""
        key, data_key = username.casefold(), self._data_key(username)
        cached = self._data_cache.get(key)
        if cached is not None and self._versions.get(data_key) == fingerprint(raw):
            return False
        fresh = with_static_products(decode(raw) or self._empty_data())
        if cached is None:
            self._data_cache[key] = fresh
        else:
            cached.clear()
            cached.update(fresh)
        self._versions[data_key] = fingerprint(raw)
        return True

    def _apply_auth(self, raw: str | None) -> bool:
        if self._versions.get(USERS_KEY) == fingerprint(raw):
            return False
        auth = decode(raw) or {}
        self._with_defaults(auth)
        self.auth = auth
        self._versions[USERS_KEY] = fingerprint(raw)
        return True

    def refresh_auth(self):
        if self.remote:
            with self.lock:
                self._apply_auth(self.remote.get(USERS_KEY))

    def sync_snapshot(self, username: str):
        """Fetch the latest copies (network only, safe to run in a background thread)."""
        keys = [USERS_KEY, self._data_key(username), self.watch_key(username), POLICIES_KEY]
        before = [self._versions.get(k) for k in keys]
        return keys, before, self.remote.get_many(keys)

    def apply_snapshot(self, username: str, snapshot) -> bool:
        keys, before, values = snapshot
        auth_raw, data_raw, watch_raw = values[:3]
        pol_raw = values[3] if len(values) > 3 else None
        with self.lock:
            if before != [self._versions.get(k) for k in keys]:
                return False
            auth_changed = self._apply_auth(auth_raw)
            data_changed = self._apply_data(username, data_raw)
            self._versions[keys[2]] = fingerprint(watch_raw)
            pol_changed = len(keys) > 3 and self._versions.get(keys[3]) != fingerprint(pol_raw)
            if len(keys) > 3:
                self._versions[keys[3]] = fingerprint(pol_raw)
            return auth_changed or data_changed or pol_changed

    # ---------- accounts ----------
    @staticmethod
    def _with_defaults(auth: dict) -> dict:
        auth.setdefault("users", [])
        auth.setdefault("tokens", {})
        auth.setdefault("requests", [])
        auth.setdefault("messages", [])
        for u in auth["users"]:
            # Existing accounts get a uid equal to the hash their data is already stored under.
            u.setdefault("uid", hashlib.sha256(u["username"].casefold().encode("utf-8")).hexdigest()[:20])
            u.setdefault("email", None)
            u.setdefault("email_verified", False)
        return auth

    def _load_auth(self) -> dict:
        if self.remote:
            raw = self.remote.get(USERS_KEY)
            self._versions[USERS_KEY] = fingerprint(raw)
            return self._with_defaults(decode(raw) or {})
        return self._with_defaults(read_json(USERS_FILE) or {})

    def save_auth(self):
        with self.lock:
            if self.remote:
                self._remote_save(USERS_KEY, encode(self.auth))
                return
            atomic_write(USERS_FILE, json.dumps(self.auth, indent=2), private=True)

    @staticmethod
    def _hash(password: str, salt_hex: str, iterations: int) -> str:
        return hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), iterations
        ).hex()

    @synced
    def has_users(self) -> bool:
        return bool(self.auth["users"])

    def users(self) -> list[dict]:
        """Active accounts (people who have not yet verified their email are not listed)."""
        return [u for u in self.auth["users"] if not u.get("pending")]

    def get_user_by_uid(self, uid: str | None) -> dict | None:
        return next((u for u in self.auth["users"] if uid and u.get("uid") == uid), None)

    def email_taken(self, email: str, exclude: str | None = None) -> bool:
        key = (exclude or "").casefold()
        return any(u.get("email_verified") and (u.get("email") or "").casefold() == email.casefold()
                   and u["username"].casefold() != key for u in self.auth["users"])

    def _purge_pending(self):
        cutoff = time.time() - PENDING_SECONDS
        self.auth["users"] = [u for u in self.auth["users"]
                              if not (u.get("pending") and u.get("created_ts", 0) < cutoff)]

    @synced
    def set_pending_email(self, username: str, email: str) -> str | None:
        with self.lock:
            user = self.get_user(username)
            if not user:
                return "Account not found"
            if self.email_taken(email, exclude=user["username"]):
                return "That email is already registered"
            user["pending_email"] = email
            self.save_auth()
        return None

    @synced
    def confirm_email(self, username: str) -> str | None:
        with self.lock:
            user = self.get_user(username)
            email = (user or {}).get("pending_email")
            if not user or not email:
                return "There is no email waiting to be verified"
            if self.email_taken(email, exclude=user["username"]):
                return "That email is already registered"
            user.update(email=email, email_verified=True, pending=False, pending_email=None)
            self.save_auth()
        return None

    @synced
    def rename_user(self, username: str, new_username: str) -> str | None:
        new_username = (new_username or "").strip()
        if not re.fullmatch(USERNAME_PATTERN, new_username):
            return "Username: 2-30 letters, numbers, spaces, _ . -"
        with self.lock:
            user = self.get_user(username)
            if not user:
                return "Account not found"
            if new_username == user["username"]:
                return "That is already your username"
            other = self.get_user(new_username)
            if other is not None and other is not user:
                return "That username is already taken"
            old = user["username"]
            user["previous_usernames"] = (user.get("previous_usernames", []) + [old])[-10:]
            user["username"] = new_username
            for t in self.auth["tokens"].values():   # keep every signed-in device signed in
                if t["user"].casefold() == old.casefold():
                    t["user"] = new_username
            self.save_auth()
            cached = self._data_cache.pop(old.casefold(), None)
            if cached is not None:
                self._data_cache[new_username.casefold()] = cached
        return None

    def watch_key(self, username: str) -> str:
        """A tiny counter that changes when this person's chats change (cheap to poll)."""
        user = self.get_user(username)
        if not user or user.get("admin"):
            return MARK_KEY
        return MARK_PREFIX + user["uid"]

    def get_user(self, username: str | None) -> dict | None:
        if not username:
            return None
        key = username.strip().casefold()
        for u in self.auth["users"]:
            if u["username"].casefold() == key:
                return u
        return None

    def get_user_by_identifier(self, identifier: str | None) -> dict | None:
        if not identifier:
            return None
        key = identifier.strip().casefold()
        for u in self.auth["users"]:
            if u["username"].casefold() == key:
                return u
            if u.get("email_verified") and (u.get("email") or "").casefold() == key:
                return u
        return None

    @synced
    def add_user(self, username: str, password: str, approved: bool = True, email: str | None = None) -> str | None:
        """Create an account. With an email it stays 'pending' until that email is verified."""
        username = (username or "").strip()
        if not re.fullmatch(USERNAME_PATTERN, username):
            return "Username: 2-30 letters, numbers, spaces, _ . -"
        if len(password or "") < MIN_PASSWORD_LEN:
            return f"Password must be at least {MIN_PASSWORD_LEN} characters"
        with self.lock:
            self._purge_pending()
            if self.get_user(username):
                return "That username is already taken"
            if email and self.email_taken(email):
                return "That email is already registered"
            salt = secrets.token_hex(16)
            first = not self.auth["users"]
            self.auth["users"].append(
                {
                    "uid": secrets.token_hex(10),
                    "username": username,
                    "salt": salt,
                    "iterations": PBKDF2_ITERATIONS,
                    "hash": self._hash(password, salt, PBKDF2_ITERATIONS),
                    "admin": first,  # first account is the admin
                    "approved": bool(approved) or first,
                    "email": None,
                    "email_verified": False,
                    "pending": bool(email),
                    "pending_email": email or None,
                    "created": date.today().isoformat(),
                    "created_ts": time.time(),
                }
            )
            self.save_auth()
        return None

    @synced
    def approve_user(self, username: str) -> bool:
        with self.lock:
            user = self.get_user(username)
            if not user or user.get("admin"):
                return False
            user["approved"] = True
            self.save_auth()
            return True

    def pending_users(self) -> list[dict]:
        return [u for u in self.auth["users"] if not u.get("approved", True)]

    def add_message(self, sender: str, body: str, recipient: str = "ADMIN"):
        """Used by the website's chat box. Messages now live in one thread per client."""
        self.refresh_auth()
        if sender == "ADMIN":
            user, client = next((u for u in self.auth["users"] if u.get("admin")), None), self.get_user(recipient)
            thread = client["uid"] if client else None
        else:
            user, thread = self.get_user(sender), None
        if not user:
            raise AccountError("Account not found")
        messaging.send(self, user, thread, [{"id": uuid.uuid4().hex[:16], "body": body,
                                             "created": datetime.now().isoformat(timespec="seconds")}])

    def legacy_messages(self, username: str, is_admin: bool, thread_uid: str | None = None) -> list[dict]:
        user = self.get_user(username)
        return messaging.web_messages(self, user, thread_uid=thread_uid) if user else []

    @staticmethod
    def is_unread(msg: dict, username: str, is_admin: bool) -> bool:
        """True if this message was sent TO this person and is not marked read.
        (Messages from before this update have no flag and count as read.)"""
        if msg.get("read") is not False:
            return False
        if is_admin:
            return msg.get("sender") != "ADMIN" and msg.get("recipient", "ADMIN") == "ADMIN"
        return msg.get("sender") == "ADMIN" and msg.get("recipient") == username

    def unread_count(self, username: str, is_admin: bool) -> int:
        user = self.get_user(username)
        if not user:
            return 0
        if user["uid"] not in self._unread:
            try:
                self._unread[user["uid"]] = messaging.unread_count(self, user)
            except (StorageError, AccountError):
                return 0
        return self._unread[user["uid"]]

    def mark_read(self, username: str, is_admin: bool, sender: str | None = None):
        self.refresh_auth()
        user = self.get_user(username)
        if not user:
            return
        if is_admin:
            clients = [self.get_user(sender)] if sender else messaging._clients(self)
            for client in clients:
                if client:
                    messaging.mark_read(self, user, client["uid"])
        else:
            messaging.mark_read(self, user)

    @synced
    def verify(self, username: str, password: str, allow_pending: bool = False) -> tuple[dict | None, str | None]:
        key = (username or "").strip().casefold()
        with self.lock:
            fail = self.fails.get(key)
            if fail and fail[1] > time.time():
                mins = int((fail[1] - time.time()) // 60) + 1
                return None, f"Too many wrong attempts. Try again in about {mins} min."
            user = self.get_user(username)
            if user and not user.get("approved", True):
                return None, "Your account is awaiting admin approval."
            if user:
                ok = hmac.compare_digest(
                    self._hash(password or "", user["salt"], user["iterations"]), user["hash"]
                )
            else:
                self._hash(password or "", "00" * 16, PBKDF2_ITERATIONS)  # keep timing similar
                ok = False
            if ok:
                self.fails.pop(key, None)
                if user.get("pending") and not allow_pending:
                    return None, account_service.UNVERIFIED
                return user, None
            count = (fail[0] if fail else 0) + 1
            if count >= MAX_FAILED_LOGINS:
                self.fails[key] = (0, time.time() + LOCKOUT_SECONDS)
            else:
                self.fails[key] = (count, 0.0)
            return None, "Wrong username or password."

    @synced
    def change_password(self, username: str, new_password: str) -> str | None:
        if len(new_password or "") < MIN_PASSWORD_LEN:
            return f"Password must be at least {MIN_PASSWORD_LEN} characters"
        with self.lock:
            user = self.get_user(username)
            if not user:
                return "Account not found"
            user["salt"] = secrets.token_hex(16)
            user["iterations"] = PBKDF2_ITERATIONS
            user["hash"] = self._hash(new_password, user["salt"], PBKDF2_ITERATIONS)
            self._drop_tokens(user["username"])  # signs the person out on other devices
            self.save_auth()
        return None

    @synced
    def delete_user(self, username: str) -> str | None:
        with self.lock:
            user = self.get_user(username)
            if not user:
                return "Account not found"
            if user.get("admin"):
                return "The admin account cannot be deleted"
            self.auth["users"] = [u for u in self.auth["users"] if u is not user]
            self._drop_tokens(user["username"])
            self.save_auth()
        return None

    def delete_own_account(self, username: str, password: str) -> str | None:
        user, err = self.verify(username, password, allow_pending=True)
        if not user:
            return err or "Wrong username or password."
        uid = user.get("uid") or ""
        uname = user["username"]
        data_key = self._data_key(uname)
        rev_key = self._rev_key(uname)
        data_path = self._user_data_path(uname)

        @synced
        def _remove_record(self):
            with self.lock:
                target = self.get_user(uname)
                if not target:
                    return "Account not found"
                if target.get("admin") and any(
                    u is not target and not u.get("pending") for u in self.auth["users"]
                ):
                    return "Remove other household accounts before deleting the admin account"
                self.auth["users"] = [u for u in self.auth["users"] if u is not target]
                self._drop_tokens(uname)
                self.save_auth()
                return None

        err = _remove_record(self)
        if err:
            return err

        keys_to_delete = [data_key, rev_key]
        if uid:
            keys_to_delete.extend([
                MSG_KEY_PREFIX + uid,
                MARK_PREFIX + uid,
                CODE_KEY_PREFIX + uid + ":code",
                CODE_KEY_PREFIX + uid + ":tries",
                CODE_KEY_PREFIX + uid + ":cool",
                CODE_KEY_PREFIX + uid + ":sends",
                RESET_KEY_PREFIX + uid + ":code",
                RESET_KEY_PREFIX + uid + ":tries",
                RESET_KEY_PREFIX + uid + ":cool",
                RESET_KEY_PREFIX + uid + ":sends",
            ])
        for k in keys_to_delete:
            try:
                self.kv.delete(k)
            except StorageError:
                pass
        with self.lock:
            self._data_cache.pop(uname.casefold(), None)
            self._versions.pop(data_key, None)
            if uid:
                self._unread.pop(uid, None)
            if not self.remote:
                for p in (data_path, data_path + ".bak"):
                    try:
                        os.remove(p)
                    except OSError:
                        pass
        return None

    # ---------- "keep me signed in" tokens ----------
    @staticmethod
    def _token_hash(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def _drop_tokens(self, username: str):
        self.auth["tokens"] = {
            h: t for h, t in self.auth["tokens"].items() if t["user"].casefold() != username.casefold()
        }

    @synced
    def create_token(self, username: str) -> str:
        with self.lock:
            token = secrets.token_urlsafe(32)
            self.auth["tokens"][self._token_hash(token)] = {
                "user": username,
                "expires": time.time() + TOKEN_DAYS * 86400,
            }
            self.save_auth()
            return token

    @synced
    def user_for_token(self, token: str | None) -> dict | None:
        if not token:
            return None
        with self.lock:
            now = time.time()
            self.auth["tokens"] = {h: t for h, t in self.auth["tokens"].items() if t["expires"] > now}
            rec = self.auth["tokens"].get(self._token_hash(str(token)))
            return self.get_user(rec["user"]) if rec else None

    @synced
    def revoke_token(self, token: str | None):
        if not token:
            return
        with self.lock:
            if self.auth["tokens"].pop(self._token_hash(str(token)), None) is not None:
                self.save_auth()

    # ---------- Community Market Prices & Admin Ads ----------
    @staticmethod
    def _can_delete_market_entry(entry: dict, user: dict | None) -> bool:
        if not user:
            return False
        if user.get("admin"):
            return True
        if entry.get("owner_uid"):
            return entry.get("owner_uid") == user.get("uid")
        return not entry.get("anonymous") and (entry.get("display_name") or "").casefold() == user["username"].casefold()

    @staticmethod
    def _sanitize_market_entry(entry: dict, viewer_uid: str | None = None, viewer_name: str | None = None) -> dict:
        if entry.get("owner_uid"):
            is_mine = bool(viewer_uid and entry.get("owner_uid") == viewer_uid)
        else:
            is_mine = bool(
                viewer_name
                and not entry.get("anonymous")
                and (entry.get("display_name") or "").casefold() == viewer_name.casefold()
            )
        return {
            "id": entry.get("id", ""),
            "product": entry.get("product", ""),
            "brand": entry.get("brand", ""),
            "qty": entry.get("qty", 1),
            "unit": entry.get("unit", "unit(s)"),
            "store": entry.get("store", ""),
            "price": entry.get("price", 0),
            "display_name": entry.get("display_name", "Member"),
            "date": entry.get("date", ""),
            "anonymous": bool(entry.get("anonymous") or entry.get("display_name") == "Anonymous"),
            "is_mine": is_mine,
        }

    def market_feed(
        self,
        client_rev: int | None = None,
        include_all_ads: bool = False,
        viewer_uid: str | None = None,
        viewer_name: str | None = None,
    ) -> dict:
        rev_raw, prices_raw, ads_raw = self.kv.get_many([MARKET_REV_KEY, MARKET_PRICES_KEY, MARKET_ADS_KEY])
        try:
            rev = int(rev_raw) if rev_raw is not None else 0
        except (TypeError, ValueError):
            rev = 0
        if client_rev is not None and client_rev == rev and rev > 0:
            return {"changed": False, "rev": rev}
        prices_doc = decode(prices_raw) or {}
        ads_doc = decode(ads_raw) or {}
        entries = [
            self._sanitize_market_entry(e, viewer_uid=viewer_uid, viewer_name=viewer_name)
            for e in prices_doc.get("entries", [])
        ]
        ads = list(ads_doc.get("ads", []))
        if not include_all_ads:
            ads = [a for a in ads if a.get("active")]
        return {"changed": True, "rev": rev, "prices": entries, "ads": ads}

    def share_market_price(self, user_or_name, payload: dict) -> dict:
        if isinstance(user_or_name, dict):
            user = user_or_name
            username = user["username"]
            owner_uid = user.get("uid")
        else:
            username = str(user_or_name or "")
            user = self.get_user(username)
            owner_uid = user.get("uid") if user else None
        try:
            entry = normalize_market_entry(payload, username, new_id(), date.today().isoformat(), owner_uid=owner_uid)
        except ValueError as exc:
            raise AccountError(str(exc), 400)
        for attempt in range(4):
            raw = self.kv.get(MARKET_PRICES_KEY)
            doc = decode(raw) or {}
            entries = [e for e in doc.get("entries", []) if e.get("id") != entry["id"]]
            entries.insert(0, entry)
            entries = entries[:MARKET_MAX_ENTRIES]
            try:
                self.kv.save_if_unchanged(MARKET_PRICES_KEY, fingerprint(raw), encode({"entries": entries}))
                rev = self.kv.bump(MARKET_REV_KEY)
                return {
                    "entry": self._sanitize_market_entry(entry, viewer_uid=owner_uid, viewer_name=username),
                    "rev": rev,
                }
            except ConflictError:
                if attempt == 3:
                    raise AccountError("Market feed is busy. Please try again.", 409)
        raise AccountError("Could not share price.", 500)

    def delete_market_price(self, user: dict, price_id: str, reason: str = "") -> dict:
        target_id = str(price_id or "").strip()
        if not target_id:
            raise AccountError("Missing price id", 400)
        removed_entry = None
        rev = 0
        for attempt in range(4):
            raw = self.kv.get(MARKET_PRICES_KEY)
            doc = decode(raw) or {}
            existing = list(doc.get("entries", []))
            found = next((e for e in existing if e.get("id") == target_id), None)
            if found is None:
                raise AccountError("Market price entry not found", 404)
            if not self._can_delete_market_entry(found, user):
                raise AccountError("You can only remove market prices you shared.", 403)
            removed_entry = found
            kept = [e for e in existing if e.get("id") != target_id]
            try:
                self.kv.save_if_unchanged(MARKET_PRICES_KEY, fingerprint(raw), encode({"entries": kept}))
                rev = self.kv.bump(MARKET_REV_KEY)
                break
            except ConflictError:
                if attempt == 3:
                    raise AccountError("Market feed is busy. Please try again.", 409)

        if removed_entry and user.get("admin"):
            target_uid = removed_entry.get("owner_uid") or ""
            if not target_uid and not removed_entry.get("anonymous") and removed_entry.get("display_name"):
                owner = self.get_user(removed_entry["display_name"])
                if owner:
                    target_uid = owner.get("uid", "")
            if target_uid and target_uid != user.get("uid"):
                clean_reason = str(reason or "").strip()[:300] or "Violated community price guidelines"
                brand_txt = f" ({removed_entry['brand']})" if removed_entry.get("brand") else ""
                messaging.add_system(
                    self,
                    target_uid,
                    f"Moderation notice: Your shared market price for \"{removed_entry.get('product', '')}{brand_txt}\" at {removed_entry.get('store', '')} was removed by Admin. Reason: {clean_reason}.",
                )
        return {"deleted": target_id, "rev": rev}

    def _require_admin_user(self, admin_user: dict):
        if not admin_user or not admin_user.get("admin"):
            raise AccountError("Not allowed", 403)

    def admin_list_ads(self, admin_user: dict) -> list[dict]:
        self._require_admin_user(admin_user)
        doc = decode(self.kv.get(MARKET_ADS_KEY)) or {}
        return list(doc.get("ads", []))

    def _mutate_ads(self, admin_user: dict, change) -> tuple[list[dict], int]:
        self._require_admin_user(admin_user)
        for attempt in range(4):
            raw = self.kv.get(MARKET_ADS_KEY)
            doc = decode(raw) or {}
            ads = list(doc.get("ads", []))
            ads = change(ads)
            try:
                self.kv.save_if_unchanged(MARKET_ADS_KEY, fingerprint(raw), encode({"ads": ads[:MAX_ADS]}))
                rev = self.kv.bump(MARKET_REV_KEY)
                return ads[:MAX_ADS], rev
            except ConflictError:
                if attempt == 3:
                    raise AccountError("Ads storage is busy. Try again.", 409)
        return [], 0

    def admin_save_ad(self, admin_user: dict, payload: dict) -> tuple[list[dict], int]:
        ad_id = str(payload.get("id") or "").strip() or new_id()
        try:
            ad = normalize_ad(payload, ad_id, datetime.now().isoformat(timespec="seconds"))
        except ValueError as exc:
            raise AccountError(str(exc), 400)

        def apply(ads):
            idx = next((i for i, a in enumerate(ads) if a.get("id") == ad_id), None)
            if idx is not None:
                ads[idx] = ad
            else:
                ads.insert(0, ad)
            return ads

        return self._mutate_ads(admin_user, apply)

    def admin_toggle_ad(self, admin_user: dict, ad_id: str) -> tuple[list[dict], int]:
        def apply(ads):
            found = False
            for a in ads:
                if a.get("id") == ad_id:
                    a["active"] = not bool(a.get("active", True))
                    found = True
            if not found:
                raise AccountError("Ad not found", 404)
            return ads

        return self._mutate_ads(admin_user, apply)

    def admin_delete_ad(self, admin_user: dict, ad_id: str) -> tuple[list[dict], int]:
        def apply(ads):
            kept = [a for a in ads if a.get("id") != ad_id]
            if len(kept) == len(ads):
                raise AccountError("Ad not found", 404)
            return kept

        return self._mutate_ads(admin_user, apply)


_STORE: Store | None = None
_STORE_LOCK = threading.Lock()


def get_store() -> Store:
    global _STORE
    with _STORE_LOCK:
        if _STORE is None:
            _STORE = Store()
        return _STORE


# ----------------------------------------------------------------------
# THE APP (one instance per open browser tab / device)
# ----------------------------------------------------------------------
class HouseholdApp:
    def __init__(self, page: ft.Page):
        self.page = page
        self.store = get_store()
        self.data = None  # Loaded from this account's private data file

        today = date.today()
        self.user: str | None = None
        self.prefs = None
        self.compact = False

        self.view_year = today.year
        self.view_month = today.month
        self.selected_day = today.day
        self.selected_product: str | None = None
        self.category_filter = "All"
        self.search_query = ""
        self.log_search = ""
        self.log_period = "All time"
        self.selected_trip_id: str | None = None
        self.nav_index = 0
        self.dash_section = "Calendar"
        self.planner_section = "Items"
        self.market_search = ""
        self.market_prices: list[dict] = []
        self.market_ads: list[dict] = []
        self.market_rev: int | None = None
        self.dismissed_ads: set[str] = set()
        self._market_loaded = False
        self.help_tab = "Setup"
        self.help_badge_dots: list[ft.Control] = []

        self.month_labels: list[ft.Text] = []

        page.title = "Maze® — Home manager"
        if not page.web:
            page.window.width = 1320
            page.window.height = 820
        page.theme_mode = ft.ThemeMode.LIGHT
        page.theme = ft.Theme(color_scheme_seed=BRAND_BLUE, use_material3=True)
        page.dark_theme = ft.Theme(color_scheme_seed=BRAND_BLUE, use_material3=True)
        page.padding = 0
        page.on_resize = self._on_resize
        self.connected, self.closed, self.syncing = True, False, False
        self._save_failed_at = 0.0
        if self.store.remote:
            page.on_connect = lambda _: setattr(self, "connected", True)
            page.on_disconnect = lambda _: setattr(self, "connected", False)
            page.on_close = lambda _: setattr(self, "closed", True)
        page.pubsub.subscribe(self._on_pubsub)

    # ==================================================================
    # STARTUP / AUTH
    # ==================================================================
    async def start(self):
        try:
            self.prefs = ft.SharedPreferences()
        except Exception:
            self.prefs = None

        try:
            if not self.store.has_users():
                self._show_setup()
                return

            token = await self._get_saved_token()
            user = self.store.user_for_token(token)
            if user:
                self._enter_app(user["username"])
            else:
                self._show_login()
        except StorageError as exc:
            show_storage_error(self.page, exc)

    async def _get_saved_token(self):
        if not self.prefs:
            return None
        try:
            return await asyncio.wait_for(self.prefs.get(TOKEN_KEY), timeout=3)
        except Exception:
            return None

    async def _save_token(self, token: str):
        if not self.prefs:
            return
        try:
            await asyncio.wait_for(self.prefs.set(TOKEN_KEY, token), timeout=3)
        except Exception:
            pass

    async def _clear_token(self):
        token = await self._get_saved_token()
        try:
            self.store.revoke_token(token)
        except StorageError:
            pass  # still sign out on this device
        if self.prefs:
            try:
                await asyncio.wait_for(self.prefs.remove(TOKEN_KEY), timeout=3)
            except Exception:
                pass

    def _brand_logo(self, size: int = 32) -> ft.Control:
        src = "/icon.png" if getattr(self.page, "web", False) else "icon.png"
        return ft.Image(
            src=src,
            width=size,
            height=size,
            border_radius=max(6, size // 4),
            fit=ft.BoxFit.COVER,
        )

    def _legal_consent_row(self, attr_name: str) -> ft.Control:
        cb = ft.Checkbox(value=False)
        setattr(self, attr_name, cb)
        return ft.Row(
            spacing=2,
            wrap=True,
            vertical_alignment=ft.CrossAxisAlignment.CENTER,
            controls=[
                cb,
                ft.Text("I agree to the", size=12),
                ft.TextButton(
                    "Terms of Service",
                    style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=2, vertical=0)),
                    on_click=lambda _: self._open_help_privacy_dialog(initial_tab="Terms"),
                ),
                ft.Text("and", size=12),
                ft.TextButton(
                    "Privacy Policy",
                    style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=2, vertical=0)),
                    on_click=lambda _: self._open_help_privacy_dialog(initial_tab="Privacy"),
                ),
            ],
        )

    def _auth_width(self) -> int:
        return int(min(400, (self.page.width or 400) - 32))

    def _auth_screen(self, heading: str, sub: str, fields: list, button_label: str, handler, extra=None, benefits: list | None = None):
        self.page.clean()
        self.page.appbar = None
        self.page.navigation_bar = None
        self.page.spacing = 0
        is_dark = self.page.theme_mode == ft.ThemeMode.DARK
        page_bg = "#000000" if is_dark else "#F2F2F7"
        card_bg = "#1C1C1E" if is_dark else "#FFFFFF"
        field_bg = "#2C2C2E" if is_dark else "#F2F2F7"
        border_col = "#38383A" if is_dark else "#E5E5EA"
        pill_bg = "#1C3557" if is_dark else "#E8F2FF"
        for field in fields:
            if isinstance(field, ft.TextField):
                field.border_radius = 16
                field.filled = True
                field.bgcolor = field_bg
                field.border_color = border_col
                field.focused_border_color = APPLE_BLUE
        self.auth_error = ft.Text("", color=BRAND_RED, size=12, text_align=ft.TextAlign.CENTER)
        logo = (
            self._brand_logo(54)
            if hasattr(self, "_brand_logo")
            else ft.Icon(ft.Icons.INVENTORY_2_ROUNDED, size=44, color=APPLE_BLUE)
        )
        brand_pill = ft.Container(
            padding=ft.Padding.symmetric(horizontal=12, vertical=4),
            border_radius=14,
            bgcolor=pill_bg,
            content=ft.Text("Maze® · Nyumba Yangu", size=12, weight=ft.FontWeight.BOLD, color=APPLE_BLUE),
        )
        controls = [
            ft.Column(
                spacing=8,
                horizontal_alignment=ft.CrossAxisAlignment.CENTER,
                controls=[logo, brand_pill],
            ),
            ft.Text(heading, size=21, weight=ft.FontWeight.BOLD, text_align=ft.TextAlign.CENTER),
            ft.Text(sub, size=12, color=ft.Colors.OUTLINE, text_align=ft.TextAlign.CENTER),
        ]
        if benefits:
            benefit_rows = []
            for title_b, desc_b in benefits:
                benefit_rows.append(
                    ft.Container(
                        padding=ft.Padding.symmetric(horizontal=10, vertical=8),
                        border_radius=12,
                        bgcolor=field_bg,
                        border=ft.Border.all(1, border_col),
                        content=ft.Column(
                            spacing=2,
                            controls=[
                                ft.Text(title_b, size=12, weight=ft.FontWeight.W_600),
                                ft.Text(desc_b, size=11, color=ft.Colors.OUTLINE),
                            ],
                        ),
                    )
                )
            controls.append(ft.Column(spacing=6, controls=benefit_rows))
        controls.extend(fields)
        if extra is not None:
            controls.append(extra)
        controls += [
            self.auth_error,
            ft.FilledButton(
                content=ft.Text(button_label, size=14, weight=ft.FontWeight.W_600, color=ft.Colors.WHITE),
                height=44,
                style=ft.ButtonStyle(
                    bgcolor=APPLE_BLUE,
                    color=ft.Colors.WHITE,
                    shape=ft.RoundedRectangleBorder(radius=22),
                ),
                on_click=handler,
            ),
            ft.Row(
                alignment=ft.MainAxisAlignment.CENTER,
                wrap=True,
                spacing=4,
                controls=[
                    ft.TextButton("Setup Guide", on_click=lambda _: self._open_help_privacy_dialog("Setup")),
                    ft.TextButton("Privacy Policy", on_click=lambda _: self._open_help_privacy_dialog("Privacy")),
                    ft.TextButton("Terms", on_click=lambda _: self._open_help_privacy_dialog("Terms")),
                ],
            ),
            ft.Text(
                "© 2026 Maze Technologies Limited. All rights reserved.",
                size=10,
                color=ft.Colors.OUTLINE,
                text_align=ft.TextAlign.CENTER,
            ),
        ]
        card = ft.Container(
            width=self._auth_width(),
            padding=ft.Padding.symmetric(horizontal=22, vertical=24),
            border_radius=28,
            bgcolor=card_bg,
            border=ft.Border.all(1, border_col),
            shadow=ft.BoxShadow(
                spread_radius=0,
                blur_radius=24,
                color="#40000000" if is_dark else "#14000000",
                offset=ft.Offset(0, 8),
            ),
            content=ft.Column(
                tight=True,
                spacing=12,
                horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                controls=controls,
            ),
        )
        self.page.add(
            ft.Container(
                expand=True,
                alignment=ft.Alignment.CENTER,
                bgcolor=page_bg,
                padding=ft.Padding.symmetric(horizontal=16, vertical=16),
                content=ft.Column(
                    tight=True,
                    scroll=ft.ScrollMode.AUTO,
                    horizontal_alignment=ft.CrossAxisAlignment.CENTER,
                    alignment=ft.MainAxisAlignment.CENTER,
                    controls=[card],
                ),
            )
        )
        self.page.update()

    def _show_login(self):
        self.user = None
        self.login_user = ft.TextField(label="Username", autofocus=True, border_radius=8)
        self.login_pass = ft.TextField(
            label="Password", password=True, can_reveal_password=True, border_radius=8, on_submit=self._do_login
        )
        self.keep_signed_in = ft.Checkbox(label="Keep me signed in on this device", value=True)
        links = ft.Row(
            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
            wrap=True,
            controls=[
                ft.TextButton("Forgot password?", on_click=lambda _: self._show_forgot_start()),
                ft.TextButton("Create an account", on_click=lambda _: self._show_signup()),
            ],
        )
        self._auth_screen(
            "Household Inventory & Expense Ledger",
            "Track daily household purchases, pantry depletion, shopping trips, and community market prices in one structured workspace.",
            [self.login_user, self.login_pass],
            "Sign in",
            self._do_login,
            extra=ft.Column([self.keep_signed_in, links], spacing=4),
            benefits=[
                ("Structured Monthly Ledger", "Monitor household expenditure, restock cycles, and PDF statements."),
                ("Smart Shopping Planner", "Organize shopping trips and restock reminders before staples run out."),
                ("Private Household Access", "Dedicated account records isolated per user across devices."),
            ],
        )

    def _show_forgot_start(self):
        self.forgot_ident = ft.TextField(
            label="Username or verified email", autofocus=True, border_radius=8, on_submit=self._do_forgot_start
        )
        self._auth_screen(
            "Reset your password",
            "Enter your username or verified email address to receive a 6-digit recovery code.",
            [self.forgot_ident],
            "Send reset code",
            self._do_forgot_start,
            extra=ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()),
        )

    async def _do_forgot_start(self, _e):
        ident = (self.forgot_ident.value or "").strip()
        if not ident:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Enter your username or verified email"
            self.page.update()
            return
        try:
            info = await asyncio.to_thread(account_service.start_password_reset, self.store, ident)
        except AccountError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
            self.page.update()
            return
        except StorageError as exc:
            self._notify(f"{exc}. Please try again.", is_error=True)
            return
        self._show_forgot_confirm(ident, masked_email=info.get("email"))

    def _show_forgot_confirm(self, identifier: str, masked_email: str | None = None):
        self._reset_ident = identifier
        self.forgot_code = ft.TextField(
            label="6-digit recovery code", autofocus=True, border_radius=8, max_length=6,
            keyboard_type=ft.KeyboardType.NUMBER,
        )
        self.forgot_pass = ft.TextField(
            label=f"New password (min {MIN_PASSWORD_LEN} characters)", password=True, can_reveal_password=True, border_radius=8
        )
        self.forgot_pass2 = ft.TextField(
            label="Repeat new password", password=True, can_reveal_password=True, border_radius=8,
            on_submit=self._do_forgot_confirm,
        )
        sent_to = masked_email or "your verified email"
        self._auth_screen(
            "Enter recovery code",
            f"Enter the 6-digit code sent to {sent_to} and choose a new password.",
            [self.forgot_code, self.forgot_pass, self.forgot_pass2],
            "Update password",
            self._do_forgot_confirm,
            extra=ft.Column([
                ft.TextButton("Request a new code", on_click=lambda _: self._show_forgot_start()),
                ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()),
            ], spacing=4),
        )

    async def _do_forgot_confirm(self, _e):
        pwd = self.forgot_pass.value or ""
        if pwd != (self.forgot_pass2.value or ""):
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Passwords do not match"
            self.page.update()
            return
        try:
            await asyncio.to_thread(
                account_service.confirm_password_reset, self.store, self._reset_ident, self.forgot_code.value or "", pwd
            )
        except AccountError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
            self.page.update()
            return
        except StorageError as exc:
            self._notify(f"{exc}. Please try again.", is_error=True)
            return
        self._show_login()
        self._notify("Password updated. Please sign in with your new password.")

    def _show_signup(self):
        self.signup_user = ft.TextField(label="Choose a username", border_radius=8)
        self.signup_email = ft.TextField(label="Email address", border_radius=8,
                                         keyboard_type=ft.KeyboardType.EMAIL)
        self.signup_pass = ft.TextField(label=f"Password (min {MIN_PASSWORD_LEN} characters)",
                                         password=True, can_reveal_password=True, border_radius=8)
        self.signup_pass2 = ft.TextField(label="Repeat password", password=True,
                                          can_reveal_password=True, border_radius=8)
        consent = self._legal_consent_row("signup_agree")
        self._auth_screen("Create an account",
                          "We will email you a 6-digit code to verify your address.",
                          [self.signup_user, self.signup_email, self.signup_pass, self.signup_pass2, consent],
                          "Send code", self._do_signup,
                          extra=ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()))

    async def _do_signup(self, _e):
        if not bool(self.signup_agree.value):
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Please accept the Terms of Service and Privacy Policy"
            self.page.update()
            return
        if (self.signup_pass.value or "") != (self.signup_pass2.value or ""):
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Passwords do not match"
            self.page.update()
            return
        await self._start_signup(self.signup_user.value or "", self.signup_email.value or "",
                                 self.signup_pass.value or "")

    async def _start_signup(self, username: str, email: str, password: str):
        try:
            await asyncio.to_thread(account_service.start_signup, self.store, username, email, password)
        except AccountError as exc:
            if exc.code == "mail_failed":  # the account exists, only the email failed: let them resend
                self._show_verify(username.strip(), password, note=str(exc))
                return
            self.auth_error.value = str(exc)
            self.page.update()
            return
        except StorageError as exc:
            self._notify(f"{exc}. Please try again.", is_error=True)
            return
        self._show_verify(username.strip(), password)

    def _show_set_email(self, username: str, password: str):
        """An account made before email verification existed: add and verify an email once."""
        self._creds = (username, password)
        self.setemail_field = ft.TextField(label="Email address", autofocus=True, border_radius=8,
                                           keyboard_type=ft.KeyboardType.EMAIL, on_submit=self._do_set_email)
        self._auth_screen("Add your email",
                          "Verify an email address to keep your account safe. You only do this once.",
                          [self.setemail_field], "Send code", self._do_set_email,
                          extra=ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()))

    async def _do_set_email(self, _e):
        username, password = self._creds
        try:
            self.store.refresh_auth()
            user = self.store.get_user(username)
            await asyncio.to_thread(account_service.set_email, self.store, user, self.setemail_field.value or "")
        except AccountError as exc:
            if exc.code == "mail_failed":
                self._show_verify(username, password, note=str(exc))
                return
            self.auth_error.value = str(exc)
            self.page.update()
            return
        except StorageError as exc:
            self._notify(f"{exc}. Please try again.", is_error=True)
            return
        self._show_verify(username, password)

    def _show_verify(self, username: str, password: str, note: str = ""):
        self._creds = (username, password)
        user = self.store.get_user(username) or {}
        self.verify_code = ft.TextField(label="6-digit code", autofocus=True, border_radius=8, max_length=6,
                                        keyboard_type=ft.KeyboardType.NUMBER, on_submit=self._do_verify)
        self.keep_signed_in = ft.Checkbox(label="Keep me signed in on this device", value=True)
        sent_to = account_service.mask(user["pending_email"]) if user.get("pending_email") else "your email"
        self._auth_screen("Verify your email", f"Enter the code we sent to {sent_to}. It expires in 15 minutes.",
                          [self.verify_code], "Verify", self._do_verify,
                          extra=ft.Column([self.keep_signed_in,
                                           ft.TextButton("Send a new code", on_click=self._do_resend),
                                           ft.TextButton("Back to sign in", on_click=lambda _: self._show_login())],
                                          spacing=4))
        if note:
            self.auth_error.value = note
            self.page.update()

    def _confirm_blocking(self, code: str):
        self.store.refresh_auth()
        user = self.store.get_user(self._creds[0])
        if not user:
            raise AccountError("Account not found. Please sign up again.")
        account_service.confirm(self.store, user, code)

    async def _do_verify(self, _e):
        try:
            await asyncio.to_thread(self._confirm_blocking, self.verify_code.value or "")
        except AccountError as exc:
            self.auth_error.value = str(exc)
            self.page.update()
            return
        except StorageError as exc:
            self._notify(f"{exc}. Please try again.", is_error=True)
            return
        self.page.pubsub.send_all({"kind": "users"})
        user = self.store.get_user(self._creds[0])
        if self.keep_signed_in.value:
            await self._save_token(self.store.create_token(user["username"]))
        self._enter_app(user["username"])
        if user.get("admin"):
            self._notify("Admin account ready. New people verify their own email, no approval needed.")

    async def _do_resend(self, _e):
        try:
            self.store.refresh_auth()
            user = self.store.get_user(self._creds[0])
            await asyncio.to_thread(account_service.resend, self.store, user)
            self.auth_error.color = ft.Colors.GREEN_700
            self.auth_error.value = "A new code is on its way."
        except AccountError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
        except StorageError as exc:
            self.auth_error.value = str(exc)
        self.page.update()

    async def _do_login(self, _e):
        try:
            await self._login()
        except StorageError as exc:
            self._notify(f"{exc}. Please try again.", is_error=True)

    async def _login(self):
        password = self.login_pass.value or ""
        user, error = self.store.verify(self.login_user.value or "", password, allow_pending=True)
        if not user:
            self.auth_error.value = error or "Could not sign in"
            self.login_pass.value = ""
            self.page.update()
            return
        if user.get("pending"):
            self._show_verify(user["username"], password, note="Enter the code we emailed you, or ask for a new one.")
            return
        if account_service.needs_email(user):
            self._show_set_email(user["username"], password)
            return
        if self.keep_signed_in.value:
            await self._save_token(self.store.create_token(user["username"]))
        self._enter_app(user["username"])

    def _show_setup(self):
        self.setup_user = ft.TextField(label="Choose a username", autofocus=True, border_radius=8)
        self.setup_email = ft.TextField(label="Email address", border_radius=8, keyboard_type=ft.KeyboardType.EMAIL)
        self.setup_pass = ft.TextField(
            label=f"Password (min {MIN_PASSWORD_LEN} characters)", password=True, can_reveal_password=True, border_radius=8
        )
        self.setup_pass2 = ft.TextField(
            label="Repeat password", password=True, can_reveal_password=True, border_radius=8, on_submit=self._do_setup
        )
        consent = self._legal_consent_row("setup_agree")
        self._auth_screen(
            "Create the first account",
            "This is the administrator account. We will email you a code to verify it.",
            [self.setup_user, self.setup_email, self.setup_pass, self.setup_pass2, consent],
            "Send code",
            self._do_setup,
        )

    async def _do_setup(self, _e):
        if not bool(self.setup_agree.value):
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Please accept the Terms of Service and Privacy Policy"
            self.page.update()
            return
        if (self.setup_pass.value or "") != (self.setup_pass2.value or ""):
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Passwords do not match"
            self.page.update()
            return
        await self._start_signup(self.setup_user.value or "", self.setup_email.value or "",
                                 self.setup_pass.value or "")

    def _enter_app(self, username: str):
        self.user = username
        self.data = self.store.data_for_user(username)
        self._ensure_month_record(self.view_year, self.view_month)
        self._build_main_ui()
        self._refresh_all()
        if self.store.remote and not self.syncing:
            self.syncing = True
            self.page.run_task(self._sync_loop)

    async def _sync_loop(self):
        """Hosted only: devices may be on different servers, so check storage for changes."""
        while not self.closed:
            await asyncio.sleep(SYNC_SECONDS)
            username = self.user
            if not username or not self.connected or self.closed:
                continue
            try:
                snapshot = await asyncio.to_thread(self.store.sync_snapshot, username)
                if self.user != username:
                    continue
                self.store.apply_snapshot(username, snapshot)
                seen = (self.store._versions.get(USERS_KEY),
                        self.store._versions.get(self.store._data_key(username)),
                        self.store._versions.get(self.store.watch_key(username)))
                if seen != getattr(self, "_seen_versions", None):
                    self._seen_versions = seen
                    self.store._unread.clear()
                    self._on_pubsub({"kind": "messages"})
            except Exception:
                pass  # try again on the next round

    async def _sign_out(self, _e=None):
        await self._clear_token()
        self._show_login()

    # ==================================================================
    # DATA HELPERS
    # ==================================================================
    def _month_key(self, year: int, month: int) -> str:
        return f"{year:04d}-{month:02d}"

    def _ensure_month_record(self, year: int, month: int) -> dict:
        key = self._month_key(year, month)
        months = self.data["months"]
        if key not in months:
            months[key] = {"habit_days": {h: [] for h in self.data["habits"]}}
        else:
            months[key].setdefault("habit_days", {})
            for h in self.data["habits"]:
                months[key]["habit_days"].setdefault(h, [])
        return months[key]

    def _current_month_rec(self) -> dict:
        return self._ensure_month_record(self.view_year, self.view_month)

    def _save_data(self):
        """Save to disk, then tell every other open device to refresh."""
        try:
            self.store.save(self.user, self.data)
        except ConflictError:
            self._save_failed_at = time.monotonic()
            self._notify("This account was changed on another device, so your last change was NOT saved. "
                         "The latest data is loaded; please try again.", is_error=True)
            return
        except (OSError, StorageError) as exc:
            self._save_failed_at = time.monotonic()
            self._notify(f"Failed to save data: {exc}", is_error=True)
            return
        try:
            self.page.pubsub.send_others({"kind": "data", "by": self.user})
        except Exception:
            pass

    def _on_pubsub(self, message):
        """Another device changed something."""
        try:
            if not self.user or not isinstance(message, dict):
                return
            if not self.store.get_user(self.user):
                self._show_login()
                return
            if message.get("kind") in ("data", "users", "messages"):
                self._refresh_all()
                if message.get("kind") == "messages" and hasattr(self, "_refresh_messages"):
                    self._refresh_messages()
                    self.page.update()
        except Exception:
            pass

    def _notify(self, message: str, is_error: bool = False):
        if not is_error and time.monotonic() - self._save_failed_at < 1:
            return  # don't follow a "not saved" message with a success message
        snack = ft.SnackBar(
            content=ft.Text(message, color=ft.Colors.WHITE),
            bgcolor=BRAND_RED if is_error else BLUE_TEXT,
            duration=2600,
        )
        self.page.overlay.append(snack)
        snack.open = True
        self.page.update()

    def _product_names(self) -> list[str]:
        return sorted(p["name"] for p in self.data["products"])

    def _category_of(self, name: str) -> str:
        for p in self.data["products"]:
            if p["name"] == name:
                return p.get("category", "")
        return ""

    def _tracks_depletion(self, name: str) -> bool:
        return not (self._category_of(name) in NO_DEPLETE_CATEGORIES or NO_DEPLETE_NAMES.search(name or ""))

    def _depleted_of(self, p: dict) -> str:
        """A purchase's date depleted; always empty for products that don't have one."""
        return (p.get("depleted") or "") if self._tracks_depletion(p.get("product", "")) else ""

    def _purchases_of(self, name: str) -> list[dict]:
        return [p for p in self.data["purchases"] if p["product"] == name]

    def _lifespan(self, p: dict) -> int | None:
        b, d = parse_date(p.get("bought", "")), parse_date(self._depleted_of(p))
        return (d - b).days if b and d else None

    def _open_purchase(self, name: str) -> dict | None:
        if not self._tracks_depletion(name):
            return None
        opens = [
            p for p in self._purchases_of(name)
            if parse_date(p.get("bought", "")) and not parse_date(p.get("depleted", ""))
        ]
        return min(opens, key=lambda p: p["bought"]) if opens else None

    def _product_stats(self, name: str) -> dict:
        ps = self._purchases_of(name)
        bought = [p for p in ps if parse_date(p.get("bought", ""))]
        lifes = [x for x in (self._lifespan(p) for p in ps) if x is not None and x >= 0]
        priced = [p["unit_price"] for p in bought if p.get("unit_price")]
        last = max(bought, key=lambda p: p["bought"]) if bought else None
        return {
            "count": len(bought),
            "avg_life": (sum(lifes) / len(lifes)) if lifes else None,
            "avg_price": (sum(priced) / len(priced)) if priced else None,
            "last_bought": last["bought"] if last else None,
            "last_price": (last.get("unit_price") or None) if last else None,
        }

    def _restock_suggestions(self) -> list[tuple[date, str, str]]:
        today = date.today()
        already = {i["product"] for i in self.data["shopping_items"]}
        out = []
        for prod in self.data["products"]:
            name = prod["name"]
            if name in already or not self._tracks_depletion(name):
                continue
            stats = self._product_stats(name)
            if not stats["count"]:
                continue
            last = max(
                (p for p in self._purchases_of(name) if parse_date(p.get("bought", ""))),
                key=lambda p: p["bought"],
            )
            last_bought = parse_date(last["bought"])
            last_depleted = parse_date(last.get("depleted", ""))
            if last_depleted:
                due, reason = last_depleted, "Marked as depleted"
            else:
                life = stats["avg_life"]
                if life is None:
                    life = CADENCE_DAYS.get(prod.get("cadence", ""))
                if life is None:
                    continue
                due = last_bought + timedelta(days=round(life))
                reason = f"Expected to run out (lasts ~{life:.0f} days)"
            if due <= today + timedelta(days=7):
                out.append((due, name, reason))
        return sorted(out)

    # ==================================================================
    # LAYOUT HELPERS (phone vs wide screen)
    # ==================================================================
    def _is_compact(self) -> bool:
        w = self.page.width
        return bool(w) and w < COMPACT_WIDTH

    def _on_resize(self, _e):
        if not self.user:
            return
        if self._is_compact() != self.compact:
            self._build_main_ui()
            self._refresh_all()

    def _lv(self, compact_height: int | None = None) -> ft.Control:
        """Virtualized ListView on wide and compact screens for fast 300-item scrolling."""
        if self.compact:
            if compact_height is None:
                ph = self.page.height if isinstance(self.page.height, (int, float)) and self.page.height > 400 else 720
                compact_height = max(360, int(ph - 280))
            return ft.ListView(height=compact_height, spacing=5, padding=ft.Padding.only(right=2))
        return ft.ListView(expand=True, spacing=6, padding=ft.Padding.only(right=4))

    def _scroll_col(self, spacing: int = 2) -> ft.Column:
        if self.compact:
            return ft.Column(spacing=spacing)
        return ft.Column(spacing=spacing, scroll=ft.ScrollMode.AUTO, expand=True)

    def _card(self, controls: list, expand: int | None = None, spacing: int = 10, radius: int = 16) -> ft.Card:
        return ft.Card(
            elevation=2,
            margin=ft.Margin.all(2) if self.compact else None,
            shape=ft.RoundedRectangleBorder(radius=radius),
            expand=None if self.compact else expand,
            content=ft.Container(
                padding=10 if self.compact else 16,
                border_radius=radius,
                content=ft.Column(spacing=min(spacing, 6) if self.compact else spacing, expand=not self.compact, controls=controls),
            ),
        )

    def _make_month_label(self) -> ft.Text:
        label = ft.Text(size=15 if self.compact else 16, weight=ft.FontWeight.BOLD)
        self.month_labels.append(label)
        return label

    def _month_nav_row(self) -> ft.Control:
        btn_style = ft.ButtonStyle(padding=ft.Padding.all(4)) if self.compact else None
        return ft.Row(
            alignment=ft.MainAxisAlignment.CENTER,
            spacing=4 if self.compact else 8,
            controls=[
                ft.IconButton(icon=ft.Icons.CHEVRON_LEFT, icon_size=20 if self.compact else 24,
                              style=btn_style, on_click=lambda _: self._prev_month()),
                ft.Container(
                    content=self._make_month_label(),
                    padding=ft.Padding.symmetric(horizontal=12, vertical=3 if self.compact else 6),
                    border_radius=8,
                    bgcolor=ft.Colors.PRIMARY_CONTAINER,
                ),
                ft.IconButton(icon=ft.Icons.CHEVRON_RIGHT, icon_size=20 if self.compact else 24,
                              style=btn_style, on_click=lambda _: self._next_month()),
            ],
        )

    def _make_toggle(self, options: list[str], attr: str, on_change) -> ft.Row:
        row = ft.Row(spacing=6)
        btn_style = ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=6, vertical=4))

        def render():
            row.controls.clear()
            for opt in options:
                lbl = ft.Text(opt, size=12, weight=ft.FontWeight.W_600, max_lines=1, overflow=ft.TextOverflow.ELLIPSIS)
                if getattr(self, attr) == opt:
                    row.controls.append(ft.FilledButton(content=lbl, height=34, style=btn_style, expand=True))
                else:
                    row.controls.append(ft.OutlinedButton(content=lbl, height=34, style=btn_style, expand=True,
                                                          on_click=lambda _, o=opt: choose(o)))

        def choose(opt: str):
            setattr(self, attr, opt)
            render()
            on_change()
            self.page.update()

        render()
        return row

    @staticmethod
    def _cell(text: str, expand: int, bold=False, color=None, size=13, align=ft.TextAlign.LEFT) -> ft.Control:
        return ft.Text(
            text,
            expand=expand,
            size=size,
            text_align=align,
            weight=ft.FontWeight.BOLD if bold else ft.FontWeight.W_400,
            color=color,
            max_lines=2,
            overflow=ft.TextOverflow.ELLIPSIS,
        )

    @staticmethod
    def _legend_item(icon, color, text) -> ft.Control:
        return ft.Row(
            spacing=4,
            tight=True,
            controls=[ft.Icon(icon, size=14, color=color), ft.Text(text, size=11, color=ft.Colors.OUTLINE)],
        )

    # ==================================================================
    # MAIN UI
    # ==================================================================
    def _build_main_ui(self):
        self.compact = self._is_compact()
        self.month_labels = []
        page = self.page
        page.clean()
        page.appbar = None
        page.navigation_bar = None
        page.spacing = 0

        btn_pad = ft.ButtonStyle(padding=ft.Padding.all(4)) if self.compact else None
        top_icon_sz = 20 if self.compact else 22
        self.theme_btn = ft.IconButton(
            icon=ft.Icons.DARK_MODE_OUTLINED if page.theme_mode == ft.ThemeMode.LIGHT else ft.Icons.LIGHT_MODE_OUTLINED,
            icon_size=top_icon_sz,
            style=btn_pad,
            tooltip="Toggle Light / Dark Mode",
            on_click=self._toggle_theme,
        )
        account_btn = ft.IconButton(
            icon=ft.Icons.ACCOUNT_CIRCLE,
            icon_size=top_icon_sz,
            style=btn_pad,
            tooltip=f"Signed in as {self.user}",
            on_click=lambda _: self._open_account_dialog(),
        )
        # Red dot on the account button while there are unread messages.
        self.unread_dot = self._message_dot()
        self.unread_dot.right = 4 if self.compact else 6
        self.unread_dot.top = 4 if self.compact else 6
        account_btn = ft.Stack(controls=[account_btn, self.unread_dot])
        self._update_unread_dot()

        self.help_badge_dots = []
        help_btn_compact = self._make_help_button(with_label=False)
        help_btn_wide = self._make_help_button(with_label=True)
        if self.compact:
            page.appbar = ft.AppBar(
                toolbar_height=44,
                leading=ft.Container(padding=ft.Padding.only(left=8), alignment=ft.Alignment.CENTER, content=self._brand_logo(28)),
                leading_width=42,
                title=ft.Text("Maze®", weight=ft.FontWeight.BOLD, size=18),
                center_title=False,
                bgcolor=ft.Colors.SURFACE_CONTAINER_HIGHEST,
                actions=[help_btn_compact, self.theme_btn, account_btn],
            )
        else:
            page.appbar = ft.AppBar(
                toolbar_height=52,
                leading=ft.Container(padding=ft.Padding.only(left=10), alignment=ft.Alignment.CENTER, content=self._brand_logo(32)),
                leading_width=48,
                title=ft.Text("Maze® · Home manager", weight=ft.FontWeight.BOLD, size=18),
                center_title=False,
                bgcolor=ft.Colors.SURFACE_CONTAINER_HIGHEST,
                actions=[
                    ft.IconButton(icon=ft.Icons.CHEVRON_LEFT, tooltip="Previous Month", on_click=lambda _: self._prev_month()),
                    ft.Container(
                        content=self._make_month_label(),
                        padding=ft.Padding.symmetric(horizontal=12, vertical=6),
                        border_radius=8,
                        bgcolor=ft.Colors.PRIMARY_CONTAINER,
                    ),
                    ft.IconButton(icon=ft.Icons.CHEVRON_RIGHT, tooltip="Next Month", on_click=lambda _: self._next_month()),
                    ft.VerticalDivider(width=12),
                    help_btn_wide,
                    self.theme_btn,
                    ft.Text(self.user, size=12, color=ft.Colors.OUTLINE),
                    account_btn,
                    ft.Container(width=8),
                ],
            )

        self.views = [
            self._build_dashboard_view(),
            self._build_purchases_view(),
            self._build_planner_view(),
            self._build_summary_view(),
            self._build_prices_view(),
        ]
        self.content_area = ft.Container(
            expand=True,
            padding=ft.Padding.symmetric(horizontal=6, vertical=4) if self.compact else 12,
            content=self.views[self.nav_index],
        )

        page.add(ft.Container(
            height=2,
            gradient=ft.LinearGradient(
                begin=ft.Alignment.CENTER_LEFT, end=ft.Alignment.CENTER_RIGHT,
                colors=[BRAND_BLUE, BRAND_BLUE, BRAND_RED],
            ),
        ))
        if self.compact:
            page.navigation_bar = ft.NavigationBar(
                selected_index=self.nav_index,
                destinations=[
                    ft.NavigationBarDestination(
                        icon=ft.Icons.CALENDAR_MONTH_OUTLINED, selected_icon=ft.Icons.CALENDAR_MONTH, label="Calendar"
                    ),
                    ft.NavigationBarDestination(
                        icon=ft.Icons.RECEIPT_LONG_OUTLINED, selected_icon=ft.Icons.RECEIPT_LONG, label="Purchases"
                    ),
                    ft.NavigationBarDestination(
                        icon=ft.Icons.SHOPPING_CART_OUTLINED, selected_icon=ft.Icons.SHOPPING_CART, label="Planner"
                    ),
                    ft.NavigationBarDestination(
                        icon=ft.Icons.SUMMARIZE_OUTLINED, selected_icon=ft.Icons.SUMMARIZE, label="Summary"
                    ),
                    ft.NavigationBarDestination(
                        icon=ft.Icons.LOCAL_OFFER_OUTLINED, selected_icon=ft.Icons.LOCAL_OFFER, label="Prices"
                    ),
                ],
                on_change=self._on_nav_change,
            )
            page.add(self.content_area)
        else:
            rail = ft.NavigationRail(
                selected_index=self.nav_index,
                label_type=ft.NavigationRailLabelType.ALL,
                min_width=90,
                destinations=[
                    ft.NavigationRailDestination(
                        icon=ft.Icons.CALENDAR_MONTH_OUTLINED, selected_icon=ft.Icons.CALENDAR_MONTH, label="Calendar"
                    ),
                    ft.NavigationRailDestination(
                        icon=ft.Icons.RECEIPT_LONG_OUTLINED, selected_icon=ft.Icons.RECEIPT_LONG, label="Purchases"
                    ),
                    ft.NavigationRailDestination(
                        icon=ft.Icons.SHOPPING_CART_OUTLINED, selected_icon=ft.Icons.SHOPPING_CART, label="Planner"
                    ),
                    ft.NavigationRailDestination(
                        icon=ft.Icons.SUMMARIZE_OUTLINED, selected_icon=ft.Icons.SUMMARIZE, label="Summary"
                    ),
                    ft.NavigationRailDestination(
                        icon=ft.Icons.LOCAL_OFFER_OUTLINED, selected_icon=ft.Icons.LOCAL_OFFER, label="Prices"
                    ),
                ],
                on_change=self._on_nav_change,
            )
            page.add(
                ft.Row(expand=True, spacing=0, controls=[rail, ft.VerticalDivider(width=1), self.content_area])
            )

    @staticmethod
    def _message_dot() -> ft.Container:
        return ft.Container(width=10, height=10, border_radius=5, bgcolor=BRAND_RED)

    def _is_admin(self) -> bool:
        me = self.store.get_user(self.user)
        return bool(me and me.get("admin"))

    def _current_policies(self) -> dict:
        try:
            if hasattr(self.store, "policies"):
                return self.store.policies()
        except Exception:
            pass
        return default_policies()

    def _has_unseen_update(self) -> bool:
        return False

    def _mark_update_seen(self):
        self._refresh_help_dots()

    def _refresh_help_dots(self):
        visible = self._has_unseen_update()
        for dot in getattr(self, "help_badge_dots", []):
            dot.visible = visible

    def _make_help_button(self, with_label: bool = True) -> ft.Control:
        dot = ft.Container(
            width=8,
            height=8,
            border_radius=4,
            bgcolor=APPLE_RED,
            right=4,
            top=4,
            visible=self._has_unseen_update(),
        )
        self.help_badge_dots.append(dot)
        if with_label:
            btn = ft.TextButton(
                "Help & Privacy",
                icon=ft.Icons.HELP_OUTLINE,
                on_click=lambda _: self._open_help_privacy_dialog(),
            )
        else:
            btn = ft.IconButton(
                icon=ft.Icons.HELP_OUTLINE,
                icon_size=20 if self.compact else 22,
                style=ft.ButtonStyle(padding=ft.Padding.all(4)) if self.compact else None,
                tooltip="Help & Privacy",
                on_click=lambda _: self._open_help_privacy_dialog(),
            )
        return ft.Stack(controls=[btn, dot])

    async def _download_policy_pdf(self, kind: str):
        try:
            import statement_pdf
        except ImportError:
            self._notify("Install fpdf2 to export PDF documents.", is_error=True)
            return
        pol = self._current_policies()
        if kind == "setup":
            title = "Maze® (Nyumba Yangu) - User & Setup Guide"
            subtitle = f"Latest Android Release: v{pol['latest_android_version']}  |  Support: {SUPPORT_EMAIL} / {SUPPORT_PHONE}"
            sections = [
                ("Setup & Installation Guide", pol["setup_guide"]),
                ("Support & Advertising Contact",
                 f"{COMPANY_NAME}\n{COMPANY_ADDRESS}\nEmail: {SUPPORT_EMAIL}\nWhatsApp / Call / SMS: {SUPPORT_PHONE}\nAndroid Portal: {pol['android_download_url']}"),
            ]
            filename = "Maze_User_and_Setup_Guide.pdf"
        elif kind == "terms":
            title = "Maze® (Nyumba Yangu) - Terms of Service & EULA"
            subtitle = f"{COMPANY_NAME}  |  {COMPANY_ADDRESS}  |  {SUPPORT_EMAIL}"
            sections = [
                ("Terms of Service & End-User License Agreement", pol.get("terms_of_service", DEFAULT_TERMS_OF_SERVICE)),
            ]
            filename = "Maze_Terms_of_Service.pdf"
        else:
            title = "Maze® (Nyumba Yangu) - Privacy & Advertising Policy"
            subtitle = f"{COMPANY_NAME}  |  {COMPANY_ADDRESS}  |  {SUPPORT_EMAIL}"
            sections = [
                ("Privacy Policy (Kenya DPA 2019)", pol["privacy_policy"]),
                ("Advertising Policy", pol["ad_policy"]),
            ]
            filename = "Maze_Privacy_Policy.pdf"
        try:
            pdf_bytes = await asyncio.to_thread(statement_pdf.build_text_pdf, title, subtitle, sections)
            path = await ft.FilePicker().save_file(
                dialog_title="Save PDF Document",
                file_name=filename,
                allowed_extensions=["pdf"],
                file_type=ft.FilePickerFileType.CUSTOM,
                src_bytes=pdf_bytes,
            )
            if path and not self.page.web and not os.path.exists(path):
                with open(path, "wb") as f:
                    f.write(pdf_bytes)
            if self.page.web or path:
                self._notify(f"{filename} saved" if path else f"{filename} download started")
        except Exception as exc:
            self._notify(f"Could not save PDF: {exc}", is_error=True)

    def _open_help_privacy_dialog(self, initial_tab: str | None = None):
        pol = self._current_policies()
        self._mark_update_seen()
        tabs = ("Setup", "Privacy", "Terms", "Support", "About")
        if initial_tab in tabs:
            self.help_tab = initial_tab
        elif self.help_tab not in tabs:
            self.help_tab = "Privacy" if self.help_tab == "Privacy & Ads" else "Setup"
        latest_ver = pol.get("latest_android_version") or APP_VERSION
        dl_url = pol.get("android_download_url") or ""
        has_update = is_newer_version(latest_ver, APP_VERSION)

        tab_row = ft.Row(spacing=6, wrap=True)
        body_col = ft.Column(spacing=10, scroll=ft.ScrollMode.AUTO, height=340 if not self.compact else 380)

        def switch_tab(name: str):
            self.help_tab = name
            render_tabs()
            render_body()
            self.page.update()

        def render_tabs():
            tab_row.controls.clear()
            for label in tabs:
                active = self.help_tab == label
                if active:
                    tab_row.controls.append(ft.FilledButton(
                        label,
                        style=ft.ButtonStyle(bgcolor=APPLE_BLUE, color=ft.Colors.WHITE),
                    ))
                else:
                    tab_row.controls.append(ft.OutlinedButton(
                        label,
                        on_click=lambda _, n=label: switch_tab(n),
                    ))

        def section_card(heading: str, text: str) -> ft.Control:
            return ft.Container(
                padding=12,
                border_radius=14,
                bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                content=ft.Column(spacing=6, controls=[
                    ft.Text(heading, size=14, weight=ft.FontWeight.BOLD, color=APPLE_BLUE),
                    ft.Text(text, size=12, selectable=True),
                ]),
            )

        def render_body():
            body_col.controls.clear()
            if self.help_tab == "Setup":
                if has_update and dl_url:
                    body_col.controls.append(ft.Container(
                        padding=12,
                        border_radius=16,
                        bgcolor=ft.Colors.PRIMARY_CONTAINER,
                        border=ft.Border.all(1, APPLE_BLUE),
                        content=ft.Column(spacing=6, controls=[
                            ft.Text(f"New Android Release Available (v{latest_ver})", size=13, weight=ft.FontWeight.BOLD),
                            ft.Text(f"Current app version: v{APP_VERSION}", size=11, color=ft.Colors.OUTLINE),
                            ft.FilledButton(
                                f"Download Latest Update (v{latest_ver})",
                                icon=ft.Icons.DOWNLOAD_ROUNDED,
                                style=ft.ButtonStyle(bgcolor=APPLE_BLUE, color=ft.Colors.WHITE),
                                on_click=lambda _, u=dl_url: self.page.run_task(self._open_ad_url, u),
                            ),
                        ]),
                    ))
                body_col.controls.append(section_card("Setup & Updates Guide", pol["setup_guide"]))
            elif self.help_tab == "Privacy":
                body_col.controls.append(section_card("Privacy Policy (Kenya DPA 2019)", pol["privacy_policy"]))
                body_col.controls.append(section_card("Advertising Policy", pol["ad_policy"]))
            elif self.help_tab == "Terms":
                body_col.controls.append(section_card(
                    "Terms of Service & EULA",
                    pol.get("terms_of_service", DEFAULT_TERMS_OF_SERVICE),
                ))
            elif self.help_tab == "About":
                body_col.controls.append(ft.Container(
                    padding=16,
                    border_radius=14,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Column(spacing=8, horizontal_alignment=ft.CrossAxisAlignment.CENTER, controls=[
                        self._brand_logo(56),
                        ft.Text("Maze® (Nyumba Yangu)", size=17, weight=ft.FontWeight.BOLD),
                        ft.Text(f"Version {APP_VERSION}", size=12, color=APPLE_BLUE, weight=ft.FontWeight.W_600),
                        ft.Divider(height=1),
                        ft.Text(COMPANY_NAME, size=13, weight=ft.FontWeight.W_600),
                        ft.Text(COMPANY_ADDRESS, size=12, color=ft.Colors.OUTLINE),
                        ft.Text(f"Support: {SUPPORT_EMAIL} · {SUPPORT_PHONE}", size=12, color=ft.Colors.OUTLINE),
                        ft.Text(COPYRIGHT_NOTICE, size=11, weight=ft.FontWeight.W_600, text_align=ft.TextAlign.CENTER),
                        ft.Row(alignment=ft.MainAxisAlignment.CENTER, wrap=True, spacing=8, controls=[
                            ft.TextButton("Privacy Policy PDF", icon=ft.Icons.PICTURE_AS_PDF,
                                          on_click=lambda _: self.page.run_task(self._download_policy_pdf, "privacy")),
                            ft.TextButton("Terms of Service PDF", icon=ft.Icons.PICTURE_AS_PDF,
                                          on_click=lambda _: self.page.run_task(self._download_policy_pdf, "terms")),
                        ]),
                    ]),
                ))
            else:
                body_col.controls.append(ft.Container(
                    padding=12,
                    border_radius=14,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Column(spacing=8, horizontal_alignment=ft.CrossAxisAlignment.STRETCH, controls=[
                        ft.Text("Support & Advertising Contact", size=14, weight=ft.FontWeight.BOLD, color=APPLE_BLUE),
                        ft.FilledTonalButton(
                            f"Email Support ({SUPPORT_EMAIL})",
                            icon=ft.Icons.EMAIL_OUTLINED,
                            on_click=lambda _: self.page.run_task(self._open_ad_url, f"mailto:{SUPPORT_EMAIL}"),
                        ),
                        ft.FilledTonalButton(
                            f"WhatsApp / Call / SMS ({SUPPORT_PHONE})",
                            icon=ft.Icons.CHAT_OUTLINED,
                            on_click=lambda _: self.page.run_task(self._open_ad_url, SUPPORT_WA_URL),
                        ),
                        ft.Divider(height=1),
                        ft.Text("Download Official Documents", size=12, weight=ft.FontWeight.W_600),
                        ft.OutlinedButton(
                            "Download User Guide PDF",
                            icon=ft.Icons.PICTURE_AS_PDF,
                            on_click=lambda _: self.page.run_task(self._download_policy_pdf, "setup"),
                        ),
                        ft.OutlinedButton(
                            "Download Privacy Policy PDF",
                            icon=ft.Icons.PICTURE_AS_PDF,
                            on_click=lambda _: self.page.run_task(self._download_policy_pdf, "privacy"),
                        ),
                        ft.OutlinedButton(
                            "Download Terms of Service PDF",
                            icon=ft.Icons.PICTURE_AS_PDF,
                            on_click=lambda _: self.page.run_task(self._download_policy_pdf, "terms"),
                        ),
                    ]),
                ))

        render_tabs()
        render_body()

        actions = []
        if self.user and self._is_admin():
            actions.append(ft.TextButton(
                "Edit (Admin)",
                on_click=lambda _: (self._close_dialog(dialog), self._open_edit_policies_dialog()),
            ))
        actions.append(ft.TextButton("Close", on_click=lambda _: self._close_dialog(dialog)))

        dialog = ft.AlertDialog(
            modal=False,
            shape=ft.RoundedRectangleBorder(radius=20),
            title=ft.Text("Maze® · Help, Legal & About", weight=ft.FontWeight.BOLD),
            content=ft.Container(
                width=self._dialog_width(500),
                content=ft.Column(tight=True, spacing=10, controls=[tab_row, body_col]),
            ),
            actions=actions,
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)

    def _open_edit_policies_dialog(self):
        if not self.user or not self._is_admin():
            return
        pol = self._current_policies()
        ver_in = ft.TextField(label="Latest Android Version (e.g. 1.0.1)", value=pol["latest_android_version"], border_radius=8, dense=True)
        url_in = ft.TextField(label="Android Download URL", value=pol["android_download_url"], border_radius=8, dense=True)
        setup_in = ft.TextField(label="Setup Guide Text", value=pol["setup_guide"], multiline=True, min_lines=4, max_lines=6, border_radius=8)
        priv_in = ft.TextField(label="Privacy Policy Text", value=pol["privacy_policy"], multiline=True, min_lines=4, max_lines=6, border_radius=8)
        terms_in = ft.TextField(label="Terms of Service Text", value=pol.get("terms_of_service", DEFAULT_TERMS_OF_SERVICE), multiline=True, min_lines=4, max_lines=6, border_radius=8)
        ad_in = ft.TextField(label="Advertising Policy Text", value=pol["ad_policy"], multiline=True, min_lines=3, max_lines=5, border_radius=8)
        err_txt = ft.Text("", size=12, color=BRAND_RED)

        def reset_defaults(_e):
            d = default_policies()
            ver_in.value = d["latest_android_version"]
            url_in.value = d["android_download_url"]
            setup_in.value = d["setup_guide"]
            priv_in.value = d["privacy_policy"]
            terms_in.value = d["terms_of_service"]
            ad_in.value = d["ad_policy"]
            err_txt.value = ""
            self.page.update()

        def save(_e):
            me = self.store.get_user(self.user)
            try:
                self.store.admin_save_policies(me, {
                    "latest_android_version": ver_in.value or "",
                    "android_download_url": url_in.value or "",
                    "setup_guide": setup_in.value or "",
                    "privacy_policy": priv_in.value or "",
                    "terms_of_service": terms_in.value or "",
                    "ad_policy": ad_in.value or "",
                })
                dialog.open = False
                self._refresh_help_dots()
                self._notify("Help, policies & release settings saved")
            except (AccountError, StorageError) as exc:
                err_txt.value = str(exc)
                self.page.update()

        dialog = ft.AlertDialog(
            modal=True,
            shape=ft.RoundedRectangleBorder(radius=20),
            title=ft.Text("Edit Help, Policies & App Release", weight=ft.FontWeight.BOLD),
            content=ft.Container(
                width=self._dialog_width(520),
                content=ft.Column(
                    tight=True, spacing=8, scroll=ft.ScrollMode.AUTO, height=440,
                    horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                    controls=[ver_in, url_in, setup_in, priv_in, terms_in, ad_in, err_txt],
                ),
            ),
            actions=[
                ft.TextButton("Reset Defaults", on_click=reset_defaults),
                ft.TextButton("Cancel", on_click=lambda _: self._close_dialog(dialog)),
                ft.FilledButton("Save", on_click=save),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)

    def _update_unread_dot(self):
        if not self.user or not hasattr(self, "unread_dot"):
            return
        count = self.store.unread_count(self.user, self._is_admin())
        self.unread_dot.visible = count > 0
        self.unread_dot.tooltip = f"{count} unread message(s)" if count else None

    def _on_nav_change(self, e):
        self.nav_index = int(e.control.selected_index)
        self.content_area.content = self.views[self.nav_index]
        if self.nav_index in (3, 4):
            self._load_market_data()
        self._refresh_all()

    # ------------------------------------------------------------------
    # VIEW 1: DASHBOARD
    # ------------------------------------------------------------------
    def _build_dashboard_view(self) -> ft.Control:
        c = self.compact

        self.search_field = ft.TextField(
            hint_text="Search products...",
            prefix_icon=ft.Icons.SEARCH,
            dense=True,
            expand=None if c else True,
            border_radius=8,
            on_change=self._on_search_change,
        )
        self.cat_dropdown = ft.Dropdown(
            value=self.category_filter,
            width=None if c else 195,
            dense=True,
            border_radius=8,
            options=[ft.dropdown.Option(x) for x in CATEGORIES],
            on_select=self._on_category_change,
        )
        add_btn = ft.FilledButton("New Product", icon=ft.Icons.ADD, on_click=lambda _: self._open_add_product_dialog())
        self.product_list = self._lv()
        self.selected_prod_banner = ft.Text(
            self._banner_text(), size=12, weight=ft.FontWeight.W_600, color=ft.Colors.PRIMARY
        )

        filters = (
            ft.Column(spacing=8, horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                      controls=[self.search_field, self.cat_dropdown])
            if c
            else ft.Row(spacing=8, controls=[self.search_field, self.cat_dropdown])
        )
        products_card = self._card(
            [
                ft.Row(
                    alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                    controls=[ft.Text("Household Catalog", size=16, weight=ft.FontWeight.BOLD), add_btn],
                ),
                filters,
                ft.Container(
                    content=self.selected_prod_banner,
                    padding=ft.Padding.symmetric(horizontal=10, vertical=6),
                    border_radius=6,
                    bgcolor=ft.Colors.SECONDARY_CONTAINER,
                ),
                self.product_list,
            ],
            expand=3,
        )

        self.habit_day_chip = ft.Chip(label=ft.Text("Day 01"), leading=ft.Icon(ft.Icons.TODAY, size=16))
        self.habits_column = self._scroll_col(2)
        self.habit_progress_bar = ft.ProgressBar(value=0, border_radius=6, height=8)
        self.habit_score_text = ft.Text(size=12, color=ft.Colors.OUTLINE)
        habits_card = self._card(
            [
                ft.Row(
                    alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                    controls=[ft.Text("Shopping Habits", size=16, weight=ft.FontWeight.BOLD), self.habit_day_chip],
                ),
                self.habits_column,
                self.habit_progress_bar,
                self.habit_score_text,
            ],
            expand=2,
            spacing=8,
        )

        day_names = ["M", "T", "W", "T", "F", "S", "S"] if c else ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        weekday_row = ft.Row(
            spacing=3 if c else 6,
            controls=[
                ft.Container(
                    expand=1,
                    alignment=ft.Alignment.CENTER,
                    padding=ft.Padding.symmetric(vertical=3 if c else 6),
                    border_radius=6,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_HIGHEST,
                    content=ft.Text(d, weight=ft.FontWeight.BOLD, size=11 if c else 12, text_align=ft.TextAlign.CENTER),
                )
                for d in day_names
            ],
        )
        legend = ft.Row(
            spacing=10 if c else 14,
            wrap=True,
            controls=[
                self._legend_item(ft.Icons.SHOPPING_CART, ft.Colors.GREEN_700, "Bought"),
                self._legend_item(ft.Icons.REMOVE_SHOPPING_CART, BRAND_RED, "Depleted"),
                self._legend_item(ft.Icons.EVENT, BRAND_BLUE, "Shopping trip"),
            ],
        )
        self.calendar_grid = ft.Column(spacing=3 if c else 6, expand=not c)

        if c:
            action_buttons = ft.Column(
                spacing=5,
                controls=[
                    ft.Row(
                        spacing=8,
                        controls=[
                            ft.FilledButton(
                                "Record Purchase",
                                icon=ft.Icons.ADD_SHOPPING_CART,
                                height=34,
                                expand=True,
                                style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=10, vertical=4)),
                                on_click=lambda _: self._dashboard_record_purchase(),
                            ),
                            ft.FilledTonalButton(
                                "Mark Depleted",
                                icon=ft.Icons.REMOVE_SHOPPING_CART,
                                height=34,
                                expand=True,
                                style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=10, vertical=4)),
                                on_click=lambda _: self._dashboard_mark_depleted(),
                            ),
                        ],
                    ),
                    legend,
                ],
            )
        else:
            action_buttons = ft.Row(
                spacing=10,
                alignment=ft.MainAxisAlignment.START,
                vertical_alignment=ft.CrossAxisAlignment.CENTER,
                wrap=True,
                controls=[
                    ft.FilledButton("Record Purchase", icon=ft.Icons.ADD_SHOPPING_CART, height=40,
                                    style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=14, vertical=8)),
                                    on_click=lambda _: self._dashboard_record_purchase()),
                    ft.FilledTonalButton("Mark Depleted", icon=ft.Icons.REMOVE_SHOPPING_CART,
                                         height=40, style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=14, vertical=8)),
                                         on_click=lambda _: self._dashboard_mark_depleted()),
                    ft.VerticalDivider(width=12, thickness=1),
                    self._legend_item(ft.Icons.SHOPPING_CART, ft.Colors.GREEN_700, "Bought"),
                    self._legend_item(ft.Icons.REMOVE_SHOPPING_CART, BRAND_RED, "Depleted"),
                    self._legend_item(ft.Icons.EVENT, BRAND_BLUE, "Shopping trip"),
                ],
            )
        cal_title = ft.Column(
            spacing=1 if c else 2,
            controls=[
                ft.Text("Purchase & Depletion Calendar", size=15 if c else 16, weight=ft.FontWeight.BOLD),
                ft.Text(
                    "Tap a date, pick a product, then record a purchase or mark depletion",
                    size=11 if c else 12,
                    color=ft.Colors.OUTLINE,
                ),
            ],
        )
        calendar_card = self._card(
            [
                cal_title,
                action_buttons,
                weekday_row,
                self.calendar_grid,
            ],
            expand=8,
            spacing=6 if c else 10,
            radius=20,
        )

        self.detail_title = ft.Text(size=15, weight=ft.FontWeight.BOLD)
        self.detail_body = self._scroll_col(6)
        details_card = self._card([self.detail_title, ft.Divider(height=1), self.detail_body], expand=3, spacing=8)

        if not c:
            left = ft.Column(expand=4, spacing=12, controls=[products_card, habits_card])
            right = ft.Column(expand=6, spacing=12, controls=[calendar_card])
            return ft.Row(expand=True, spacing=14, controls=[left, right])

        sections = {
            "Calendar": [calendar_card],
            "Products": [products_card],
            "Habits": [habits_card],
        }

        def apply_section():
            for name, cards in sections.items():
                for card in cards:
                    card.visible = name == self.dash_section

        apply_section()
        toggle = self._make_toggle(["Calendar", "Products", "Habits"], "dash_section", apply_section)
        return ft.Column(
            expand=True,
            scroll=ft.ScrollMode.AUTO,
            spacing=4,
            controls=[self._month_nav_row(), toggle, calendar_card, products_card, habits_card],
        )

    def _build_summary_view(self) -> ft.Control:
        """Dedicated, account-private spending and activity dashboard."""
        self.summary_total_spent = ft.Text("Ksh 0", size=22, weight=ft.FontWeight.BOLD)
        self.summary_month_spent = ft.Text("Ksh 0", size=22, weight=ft.FontWeight.BOLD)
        self.summary_purchase_count = ft.Text("0", size=22, weight=ft.FontWeight.BOLD)
        self.summary_trip_count = ft.Text("0", size=22, weight=ft.FontWeight.BOLD)

        def metric_card(label, value_control, icon, tint):
            return self._card(
                [
                    ft.Row(spacing=8, vertical_alignment=ft.CrossAxisAlignment.CENTER, controls=[
                        ft.Icon(icon, color=tint, size=20),
                        ft.Text(label, size=12, color=ft.Colors.OUTLINE, weight=ft.FontWeight.W_600),
                    ]),
                    value_control,
                ],
                expand=1,
                spacing=8,
            )

        if self.compact:
            metrics = ft.Column(spacing=8, controls=[
                ft.Row(spacing=8, controls=[
                    metric_card("Total spent · all time", self.summary_total_spent, ft.Icons.ACCOUNT_BALANCE_WALLET, BRAND_BLUE),
                    metric_card("Spent this month", self.summary_month_spent, ft.Icons.CALENDAR_MONTH, BRAND_RED),
                ]),
                ft.Row(spacing=8, controls=[
                    metric_card("Purchases logged", self.summary_purchase_count, ft.Icons.RECEIPT_LONG, BRAND_BLUE),
                    metric_card("Shopping trips", self.summary_trip_count, ft.Icons.EVENT, ft.Colors.DEEP_PURPLE),
                ]),
            ])
        else:
            metrics = ft.Row(spacing=10, controls=[
                metric_card("Total spent · all time", self.summary_total_spent, ft.Icons.ACCOUNT_BALANCE_WALLET, BRAND_BLUE),
                metric_card("Spent this month", self.summary_month_spent, ft.Icons.CALENDAR_MONTH, BRAND_RED),
                metric_card("Purchases logged", self.summary_purchase_count, ft.Icons.RECEIPT_LONG, BRAND_BLUE),
                metric_card("Shopping trips", self.summary_trip_count, ft.Icons.EVENT, ft.Colors.DEEP_PURPLE),
            ])

        activity_card = self._card(
            [
                ft.Row(alignment=ft.MainAxisAlignment.SPACE_BETWEEN, controls=[
                    ft.Text("Daily activity", size=17, weight=ft.FontWeight.BOLD),
                    ft.Chip(label=ft.Text("Selected calendar date"), leading=ft.Icon(ft.Icons.TODAY, size=15)),
                ]),
                self.detail_title,
                ft.Divider(height=1),
                self.detail_body,
            ],
            expand=True,
            spacing=10,
        )
        export_btn = ft.FilledTonalButton(
            "Export PDF",
            icon=ft.Icons.PICTURE_AS_PDF,
            on_click=self._export_my_statement,
        )
        self.summary_ad_slot = ft.Container(visible=False)
        return ft.Column(expand=True, scroll=ft.ScrollMode.AUTO, spacing=6 if self.compact else 12, controls=[
            ft.Row(alignment=ft.MainAxisAlignment.SPACE_BETWEEN, wrap=True, controls=[
                ft.Text("My Summary", size=19 if self.compact else 21, weight=ft.FontWeight.BOLD),
                ft.Row(spacing=8, controls=[
                    ft.Text(f"Account: {self.user}", size=12, color=ft.Colors.OUTLINE),
                    export_btn,
                ]),
            ]),
            metrics,
            activity_card,
            self.summary_ad_slot,
        ])

    async def _export_my_statement(self, _e):
        await self._export_statement_pdf(self.user, self.data)

    async def _export_statement_pdf(self, username: str | None, data: dict | None):
        if not username or data is None:
            return
        try:
            import statement_pdf
        except ImportError:
            self._notify("Install fpdf2 to export PDF statements.", is_error=True)
            return
        try:
            pdf_bytes = await asyncio.to_thread(statement_pdf.build_statement_pdf, username, data)
            safe = re.sub(r"[^A-Za-z0-9_-]+", "_", username).strip("_") or "account"
            filename = f"statement_{safe}_{date.today().isoformat()}.pdf"
            path = await ft.FilePicker().save_file(
                dialog_title="Save Expenditure Statement",
                file_name=filename,
                allowed_extensions=["pdf"],
                file_type=ft.FilePickerFileType.CUSTOM,
                src_bytes=pdf_bytes,
            )
            if path and not self.page.web and not os.path.exists(path):
                with open(path, "wb") as f:
                    f.write(pdf_bytes)
            if self.page.web or path:
                self._notify("Statement PDF saved" if path else "Statement download started")
        except Exception as exc:
            self._notify(f"Could not export PDF: {exc}", is_error=True)

    # ------------------------------------------------------------------
    # VIEW 5: COMMUNITY MARKET PRICES & TASTEFUL APPLE-STYLE ADS
    # ------------------------------------------------------------------
    def _build_prices_view(self) -> ft.Control:
        c = self.compact
        self.prices_ad_slot = ft.Container(visible=False)
        self.market_search_field = ft.TextField(
            hint_text="Search product, brand, or store...",
            prefix_icon=ft.Icons.SEARCH,
            dense=True,
            expand=True,
            border_radius=12,
            on_change=self._on_market_search,
        )
        self.prices_count_txt = ft.Text("Loading community prices...", size=12, color=ft.Colors.OUTLINE)
        self.prices_list = self._lv()
        admin_btn = ft.OutlinedButton(
            "Manage Ads",
            icon=ft.Icons.CAMPAIGN_OUTLINED,
            visible=self._is_admin(),
            on_click=lambda _: self._open_ads_manager_dialog(),
        )
        header = ft.Row(
            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
            wrap=True,
            controls=[
                ft.Column(spacing=1, controls=[
                    ft.Text("Market Prices", size=18, weight=ft.FontWeight.BOLD),
                    self.prices_count_txt,
                ]),
                ft.Row(spacing=6, wrap=True, controls=[
                    admin_btn,
                    ft.IconButton(
                        icon=ft.Icons.REFRESH,
                        tooltip="Refresh prices",
                        on_click=lambda _: self._load_market_data(force=True),
                    ),
                    ft.FilledButton("Share Price", icon=ft.Icons.SHARE, on_click=lambda _: self._open_share_price_dialog()),
                ]),
            ],
        )
        card = self._card([header, self.prices_ad_slot, self.market_search_field, self.prices_list], expand=True, radius=18)
        if c:
            return ft.Column(expand=True, scroll=ft.ScrollMode.AUTO, spacing=4, controls=[card])
        return card

    def _on_market_search(self, e):
        self.market_search = (e.control.value or "").strip().lower()
        self._refresh_prices()
        self.page.update()

    def _load_market_data(self, force: bool = False):
        if not self.user or not hasattr(self.store, "market_feed"):
            return
        try:
            me = self.store.get_user(self.user)
            feed = self.store.market_feed(
                client_rev=None if force else self.market_rev,
                viewer_uid=me.get("uid") if me else None,
                viewer_name=self.user,
            )
            if feed.get("changed", True):
                self.market_rev = feed.get("rev")
                self.market_prices = feed.get("prices", [])
                self.market_ads = feed.get("ads", [])
            self._market_loaded = True
            self._refresh_prices()
            self._refresh_ad_slots()
            self.page.update()
        except StorageError:
            pass

    def _share_market_entry(self, payload: dict):
        if not self.user or not hasattr(self.store, "share_market_price"):
            return
        try:
            me = self.store.get_user(self.user)
            res = self.store.share_market_price(me or self.user, payload)
            self.market_prices.insert(0, res["entry"])
            self.market_prices = self.market_prices[:MARKET_MAX_ENTRIES]
            self.market_rev = res.get("rev")
            self._refresh_prices()
            self._notify("Shared price with the community")
        except (AccountError, StorageError) as exc:
            self._notify(str(exc), is_error=True)

    def _delete_market_entry(self, entry: dict, reason: str = ""):
        if not self.user or not hasattr(self.store, "delete_market_price"):
            return
        try:
            me = self.store.get_user(self.user)
            res = self.store.delete_market_price(me, entry["id"], reason)
            self.market_prices = [e for e in self.market_prices if e.get("id") != entry["id"]]
            if res.get("rev") is not None:
                self.market_rev = res.get("rev")
            self._refresh_prices()
            self.page.update()
            self._notify("Market price removed")
        except (AccountError, StorageError) as exc:
            self._notify(str(exc), is_error=True)

    def _prompt_delete_market_entry(self, entry: dict):
        is_mine = bool(entry.get("is_mine"))
        if is_mine or not self._is_admin():
            self._confirm(
                f"Remove your shared price for '{entry.get('product', '')}' at {entry.get('store', '')}?",
                lambda: self._delete_market_entry(entry, ""),
                "Remove",
            )
            return
        reason_in = ft.TextField(
            label="Reason for removal (sent privately to member)",
            value="Outdated or inaccurate price report",
            border_radius=8,
            autofocus=True,
        )

        def save():
            self._delete_market_entry(entry, (reason_in.value or "").strip())

        self._show_form(
            "Remove Market Price (Admin)",
            [
                ft.Text(
                    f"Removing {entry.get('product', '')} ({fmt_money(entry.get('price') or 0)}) shared at {entry.get('store', '')}.",
                    size=12,
                    color=ft.Colors.OUTLINE,
                ),
                reason_in,
            ],
            save,
            "Remove Price",
            420,
        )

    async def _open_ad_url(self, url: str):
        if not url:
            return
        try:
            await ft.UrlLauncher().launch_url(url)
        except Exception as exc:
            self._notify(f"Could not open link: {exc}", is_error=True)

    def _dismiss_ad(self, ad_id: str):
        self.dismissed_ads.add(ad_id)
        self._refresh_ad_slots()
        self.page.update()

    def _build_ad_card(self, ad: dict, compact_horizontal: bool = False) -> ft.Control:
        is_dark = self.page.theme_mode == ft.ThemeMode.DARK
        bg = "#1C1C1E" if is_dark else "#F5F7FA"
        if ad.get("image_url"):
            thumb = ft.Image(
                src=ad["image_url"],
                width=52 if compact_horizontal else 58,
                height=52 if compact_horizontal else 58,
                border_radius=12,
                fit=ft.BoxFit.COVER,
            )
        else:
            thumb = ft.Container(
                width=46, height=46, border_radius=12,
                alignment=ft.Alignment.CENTER,
                bgcolor=ft.Colors.PRIMARY_CONTAINER,
                content=ft.Icon(ft.Icons.STOREFRONT_OUTLINED, color=APPLE_BLUE, size=22),
            )
        sponsored_pill = ft.Container(
            padding=ft.Padding.symmetric(horizontal=7, vertical=2),
            border_radius=10,
            bgcolor=ft.Colors.SURFACE_CONTAINER_HIGHEST,
            content=ft.Text("Sponsored", size=10, weight=ft.FontWeight.W_600, color=ft.Colors.OUTLINE),
        )
        top_row = ft.Row(
            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
            vertical_alignment=ft.CrossAxisAlignment.CENTER,
            controls=[
                ft.Row(spacing=6, tight=True, controls=[
                    sponsored_pill,
                    ft.Text(ad.get("sponsor", ""), size=11, color=ft.Colors.OUTLINE, weight=ft.FontWeight.W_600),
                ]),
                ft.IconButton(
                    icon=ft.Icons.CLOSE, icon_size=15, tooltip="Hide ad",
                    style=ft.ButtonStyle(padding=ft.Padding.all(2)),
                    on_click=lambda _, aid=ad["id"]: self._dismiss_ad(aid),
                ),
            ],
        )
        action_btn = (
            ft.TextButton(
                "View Offer" if compact_horizontal else "Learn More",
                icon=ft.Icons.OPEN_IN_NEW,
                on_click=lambda _, u=ad["link_url"]: self.page.run_task(self._open_ad_url, u),
            )
            if ad.get("link_url") else ft.Container()
        )
        text_col = ft.Column(
            spacing=2,
            expand=True,
            controls=[
                ft.Text(ad.get("title", ""), size=14, weight=ft.FontWeight.BOLD, max_lines=1, overflow=ft.TextOverflow.ELLIPSIS),
                ft.Text(ad.get("description", ""), size=12, color=ft.Colors.OUTLINE, max_lines=2, overflow=ft.TextOverflow.ELLIPSIS),
            ],
        )
        body_row = ft.Row(
            spacing=10,
            vertical_alignment=ft.CrossAxisAlignment.CENTER,
            controls=[thumb, text_col, action_btn],
        )
        return ft.Container(
            padding=ft.Padding.symmetric(horizontal=12, vertical=8),
            border_radius=18,
            bgcolor=bg,
            border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
            content=ft.Column(spacing=4, tight=True, controls=[top_row, body_row]),
        )

    def _active_ad(self) -> dict | None:
        for ad in self.market_ads:
            if ad.get("active") and ad.get("id") not in self.dismissed_ads:
                return ad
        return None

    def _refresh_ad_slots(self):
        ad = self._active_ad()
        for slot, horiz in ((getattr(self, "prices_ad_slot", None), False),
                            (getattr(self, "summary_ad_slot", None), True)):
            if slot is None:
                continue
            if ad is None:
                slot.visible = False
                slot.content = None
            else:
                slot.visible = True
                slot.content = self._build_ad_card(ad, compact_horizontal=horiz)

    def _refresh_prices(self):
        if not hasattr(self, "prices_list"):
            return
        q = self.market_search
        items = [
            e for e in self.market_prices
            if not q or q in e.get("product", "").lower() or q in e.get("brand", "").lower()
            or q in e.get("store", "").lower() or q in e.get("display_name", "").lower()
        ]
        self.prices_count_txt.value = (
            f"{len(items)} shared price(s)" if items else "No shared prices yet - tap Share Price to post one"
        )
        self.prices_list.controls.clear()
        if not items:
            self.prices_list.controls.append(
                ft.Container(padding=20, content=ft.Text("No matching prices yet.", color=ft.Colors.OUTLINE))
            )
            return
        for e in items:
            brand = e.get("brand", "")
            title = f"{e.get('product', '')} · {brand}" if brand else e.get("product", "")
            qty = e.get("qty") or 1
            unit = e.get("unit") or "unit(s)"
            qty_lbl = f"{fmt_qty(qty)} {unit}".strip()
            meta = f"{qty_lbl} · {e.get('store', '')} · by {e.get('display_name', 'Member')} · {fmt_date(e.get('date', ''))}"
            can_delete = bool(e.get("is_mine")) or self._is_admin()
            right_controls = [
                ft.Container(
                    padding=ft.Padding.symmetric(horizontal=10, vertical=5),
                    border_radius=12,
                    bgcolor=ft.Colors.PRIMARY_CONTAINER,
                    content=ft.Text(fmt_money(e.get("price") or 0), size=13, weight=ft.FontWeight.BOLD, color=APPLE_BLUE),
                ),
            ]
            if can_delete:
                right_controls.append(
                    ft.IconButton(
                        icon=ft.Icons.DELETE_OUTLINE,
                        icon_size=18,
                        tooltip="Remove price" if e.get("is_mine") else "Moderate / remove price",
                        icon_color=BRAND_RED,
                        on_click=lambda _, ee=e: self._prompt_delete_market_entry(ee),
                    )
                )
            self.prices_list.controls.append(
                ft.Container(
                    padding=ft.Padding.symmetric(horizontal=12, vertical=8),
                    border_radius=14,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Row(
                        alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                        vertical_alignment=ft.CrossAxisAlignment.CENTER,
                        controls=[
                            ft.Column(spacing=2, expand=True, controls=[
                                ft.Text(title, size=14, weight=ft.FontWeight.W_600, max_lines=1, overflow=ft.TextOverflow.ELLIPSIS),
                                ft.Text(meta, size=11, color=ft.Colors.OUTLINE, max_lines=2, overflow=ft.TextOverflow.ELLIPSIS),
                            ]),
                            ft.Row(spacing=4, tight=True, vertical_alignment=ft.CrossAxisAlignment.CENTER, controls=right_controls),
                        ],
                    ),
                )
            )

    def _open_share_price_dialog(self):
        product_dd = self._product_picker(self.selected_product, label="Search or pick a product")
        brand_in = ft.TextField(label="Brand (optional, e.g. Elianto, Jogoo)", border_radius=8)
        qty_in = ft.TextField(label="Quantity", value="1", border_radius=8, expand=1, keyboard_type=ft.KeyboardType.NUMBER)
        unit_dd = ft.Dropdown(label="Unit", value="unit(s)", width=105, border_radius=8,
                              options=[ft.dropdown.Option(u) for u in UNITS])
        store_in = ft.TextField(label="Store / market (e.g. Naivas, Quickmart)", border_radius=8)
        price_in = ft.TextField(label="Total Price (KES)", border_radius=8, keyboard_type=ft.KeyboardType.NUMBER)
        anon_cb = ft.Checkbox(label="Post as Anonymous", value=False)

        def save():
            for f in (product_dd, qty_in, store_in, price_in):
                f.error_text = None
            ok = True
            if not product_dd.value:
                product_dd.error_text = "Choose a product"
                ok = False
            q = parse_number(qty_in.value)
            if q is None or q <= 0:
                qty_in.error_text = "Enter quantity above 0"
                ok = False
            if not (store_in.value or "").strip():
                store_in.error_text = "Enter a store or market"
                ok = False
            pr = parse_number(price_in.value)
            if pr is None:
                price_in.error_text = "Enter a valid price"
                ok = False
            if not ok:
                self.page.update()
                return False
            self._share_market_entry({
                "product": product_dd.value,
                "brand": (brand_in.value or "").strip(),
                "qty": q,
                "unit": unit_dd.value or "unit(s)",
                "store": (store_in.value or "").strip(),
                "price": pr,
                "anonymous": bool(anon_cb.value),
                "date": date.today().isoformat(),
            })

        self._show_form(
            "Share Market Price",
            [product_dd, brand_in, ft.Row(spacing=8, controls=[qty_in, unit_dd]), store_in, price_in, anon_cb],
            save,
            "Share Price",
            440,
        )

    def _open_ads_manager_dialog(self):
        if not self._is_admin():
            return
        editing_id = {"id": None}
        title_in = ft.TextField(label="Title", border_radius=8, dense=True)
        desc_in = ft.TextField(label="Description (1-2 sentences)", multiline=True, min_lines=2, max_lines=3, border_radius=8, dense=True)
        sponsor_in = ft.TextField(label="Sponsor / Store Name", border_radius=8, dense=True)
        link_in = ft.TextField(label="Link URL (optional https://... or https://wa.me/...)", border_radius=8, dense=True)
        img_in = ft.TextField(label="Image URL (optional .png/.jpg/.webp)", border_radius=8, dense=True)
        active_sw = ft.Switch(label="Active", value=True)
        err_txt = ft.Text("", size=12, color=BRAND_RED)
        ads_col = ft.Column(spacing=8, scroll=ft.ScrollMode.AUTO, height=210)
        publish_btn = ft.FilledButton("Publish Ad", icon=ft.Icons.PUBLISH)

        def reset_form():
            editing_id["id"] = None
            title_in.value = desc_in.value = sponsor_in.value = link_in.value = img_in.value = ""
            active_sw.value = True
            err_txt.value = ""
            publish_btn.text = "Publish Ad"

        def load_into_form(ad: dict):
            editing_id["id"] = ad["id"]
            title_in.value = ad.get("title", "")
            desc_in.value = ad.get("description", "")
            sponsor_in.value = ad.get("sponsor", "")
            link_in.value = ad.get("link_url", "")
            img_in.value = ad.get("image_url", "")
            active_sw.value = bool(ad.get("active", True))
            err_txt.value = ""
            publish_btn.text = "Save Ad"
            self.page.update()

        def render_list(ads: list[dict]):
            ads_col.controls.clear()
            if not ads:
                ads_col.controls.append(ft.Text("No ads yet. Publish one above.", size=12, color=ft.Colors.OUTLINE))
                return
            for ad in ads:
                is_active = bool(ad.get("active", True))
                ads_col.controls.append(ft.Container(
                    padding=10, border_radius=12, bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Row(alignment=ft.MainAxisAlignment.SPACE_BETWEEN, controls=[
                        ft.Column(spacing=2, expand=True, controls=[
                            ft.Text(f"{ad.get('title')} ({'Active' if is_active else 'Paused'})",
                                    size=13, weight=ft.FontWeight.BOLD),
                            ft.Text(f"{ad.get('sponsor')} · {ad.get('description')}",
                                    size=11, color=ft.Colors.OUTLINE, max_lines=2, overflow=ft.TextOverflow.ELLIPSIS),
                        ]),
                        ft.Row(spacing=0, controls=[
                            ft.IconButton(icon=ft.Icons.EDIT_OUTLINED, icon_size=18, tooltip="Edit",
                                          on_click=lambda _, a=ad: load_into_form(a)),
                            ft.IconButton(
                                icon=ft.Icons.PAUSE_CIRCLE_OUTLINE if is_active else ft.Icons.PLAY_CIRCLE_OUTLINE,
                                icon_size=18, tooltip="Pause" if is_active else "Resume",
                                on_click=lambda _, aid=ad["id"]: toggle_ad(aid),
                            ),
                            ft.IconButton(icon=ft.Icons.DELETE_OUTLINE, icon_size=18, tooltip="Delete",
                                          on_click=lambda _, aid=ad["id"]: delete_ad(aid)),
                        ]),
                    ]),
                ))

        def sync_local_ads(ads: list[dict], rev: int):
            self.market_ads = [a for a in ads if a.get("active")]
            self.market_rev = rev
            self._refresh_ad_slots()

        def save_ad(_e):
            me = self.store.get_user(self.user)
            try:
                ads, rev = self.store.admin_save_ad(me, {
                    "id": editing_id["id"],
                    "title": title_in.value or "",
                    "description": desc_in.value or "",
                    "sponsor": sponsor_in.value or "",
                    "link_url": link_in.value or "",
                    "image_url": img_in.value or "",
                    "active": bool(active_sw.value),
                })
                reset_form()
                render_list(ads)
                sync_local_ads(ads, rev)
                self._notify("Ad saved")
            except (AccountError, StorageError) as exc:
                err_txt.value = str(exc)
            self.page.update()

        def toggle_ad(ad_id: str):
            me = self.store.get_user(self.user)
            try:
                ads, rev = self.store.admin_toggle_ad(me, ad_id)
                render_list(ads)
                sync_local_ads(ads, rev)
            except (AccountError, StorageError) as exc:
                err_txt.value = str(exc)
            self.page.update()

        def delete_ad(ad_id: str):
            me = self.store.get_user(self.user)
            try:
                ads, rev = self.store.admin_delete_ad(me, ad_id)
                if editing_id["id"] == ad_id:
                    reset_form()
                render_list(ads)
                sync_local_ads(ads, rev)
            except (AccountError, StorageError) as exc:
                err_txt.value = str(exc)
            self.page.update()

        publish_btn.on_click = save_ad
        try:
            initial_ads = self.store.admin_list_ads(self.store.get_user(self.user))
        except (AccountError, StorageError):
            initial_ads = []
        render_list(initial_ads)

        dialog = ft.AlertDialog(
            modal=False,
            title=ft.Text("Ads Manager (Admin)", weight=ft.FontWeight.BOLD),
            content=ft.Container(
                width=self._dialog_width(480),
                content=ft.Column(
                    tight=True, spacing=8, scroll=ft.ScrollMode.AUTO,
                    height=380 if self.compact else 460,
                    horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                    controls=[
                        title_in, desc_in, sponsor_in, link_in, img_in,
                        ft.Row(
                            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                            wrap=True,
                            controls=[
                                active_sw,
                                ft.Row(spacing=6, tight=True, controls=[
                                    ft.TextButton("Clear", on_click=lambda _: (reset_form(), self.page.update())),
                                    publish_btn,
                                ]),
                            ],
                        ),
                        err_txt,
                        ft.Divider(height=1),
                        ft.Text("Existing Ads", weight=ft.FontWeight.W_600),
                        ads_col,
                    ],
                ),
            ),
            actions=[ft.TextButton("Close", on_click=lambda _: self._close_dialog(dialog))],
        )
        self.page.show_dialog(dialog)

    def _banner_text(self) -> str:
        if self.selected_product and not self._tracks_depletion(self.selected_product):
            return f"Selected: {self.selected_product} — pick a date, then record a purchase"
        if self.selected_product:
            return f"Selected: {self.selected_product} — pick a date, then record a purchase or mark depletion"
        return "Select a product below, then use the buttons on the calendar."

    # ------------------------------------------------------------------
    # VIEW 2: PURCHASES
    # ------------------------------------------------------------------
    def _build_purchases_view(self) -> ft.Control:
        c = self.compact
        self.log_search_field = ft.TextField(
            hint_text="Search product or store..." if c else "Search by product or store...",
            prefix_icon=ft.Icons.SEARCH,
            dense=True,
            expand=True,
            text_size=13 if c else None,
            content_padding=ft.Padding.symmetric(horizontal=10, vertical=8) if c else None,
            border_radius=10,
            on_change=self._on_log_search,
        )
        self.log_period_dd = ft.Dropdown(
            value=self.log_period,
            width=124 if c else 190,
            dense=True,
            text_size=12 if c else None,
            content_padding=ft.Padding.symmetric(horizontal=8, vertical=6) if c else None,
            border_radius=10,
            options=(
                [ft.dropdown.Option("All time"), ft.dropdown.Option(key="Viewed month only", text="This month")]
                if c
                else [ft.dropdown.Option("All time"), ft.dropdown.Option("Viewed month only")]
            ),
            on_select=self._on_log_period,
        )
        self.log_summary = ft.Text(size=12 if c else 13, weight=ft.FontWeight.W_600, color=ft.Colors.PRIMARY)
        self.log_list = self._lv()

        title_row = ft.Row(
            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
            vertical_alignment=ft.CrossAxisAlignment.CENTER,
            controls=[
                ft.Text("Purchases Log", size=17 if c else 18, weight=ft.FontWeight.BOLD, expand=True),
                ft.FilledButton(
                    "Record",
                    icon=ft.Icons.ADD_SHOPPING_CART,
                    height=34 if c else 38,
                    style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=12, vertical=4)) if c else None,
                    on_click=lambda _: self._open_purchase_dialog(),
                ),
            ],
        )
        filters = ft.Row(spacing=6 if c else 8, controls=[self.log_search_field, self.log_period_dd])
        summary = ft.Container(
            content=self.log_summary,
            padding=ft.Padding.symmetric(horizontal=10, vertical=5 if c else 6),
            border_radius=8,
            bgcolor=ft.Colors.SECONDARY_CONTAINER,
        )
        controls = [title_row, filters, summary]
        if not c:
            controls.append(
                ft.Container(
                    padding=ft.Padding.symmetric(horizontal=12, vertical=8),
                    border_radius=8,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_HIGHEST,
                    content=ft.Row(
                        spacing=12,
                        controls=[
                            self._cell("Product", 4, bold=True),
                            self._cell("Bought", 2, bold=True),
                            self._cell("Qty", 1, bold=True, align=ft.TextAlign.RIGHT),
                            self._cell("Unit price", 2, bold=True, align=ft.TextAlign.RIGHT),
                            self._cell("Total", 2, bold=True, align=ft.TextAlign.RIGHT),
                            self._cell("Depleted", 2, bold=True),
                            self._cell("Lasted", 2, bold=True),
                            ft.Container(width=130),
                        ],
                    ),
                )
            )
        controls.append(self.log_list)
        card = self._card(controls, expand=True)
        if c:
            return ft.Column(expand=True, scroll=ft.ScrollMode.AUTO, spacing=4, controls=[self._month_nav_row(), card])
        return card

    def _on_log_search(self, e):
        self.log_search = (e.control.value or "").strip().lower()
        self._refresh_purchases()
        self.page.update()

    def _on_log_period(self, e):
        self.log_period = e.control.value or "All time"
        self._refresh_purchases()
        self.page.update()

    # ------------------------------------------------------------------
    # VIEW 3: PLANNER
    # ------------------------------------------------------------------
    def _build_planner_view(self) -> ft.Control:
        c = self.compact
        self.trip_list = self._lv()
        trips_card = self._card(
            [
                ft.Row(
                    alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                    vertical_alignment=ft.CrossAxisAlignment.CENTER,
                    spacing=8,
                    controls=[
                        ft.Text("Scheduled Shopping", size=15 if c else 16, weight=ft.FontWeight.BOLD, expand=True),
                        ft.FilledButton(
                            "Trip",
                            icon=ft.Icons.EVENT_AVAILABLE,
                            height=34 if c else 38,
                            style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=12, vertical=4)) if c else None,
                            on_click=lambda _: self._open_trip_dialog(),
                        ),
                    ],
                ),
                ft.Text("Tap a trip to show only its items. Tap again to show all.", size=12, color=ft.Colors.OUTLINE),
                self.trip_list,
            ],
            expand=4,
        )

        self.items_title = ft.Text(
            "Products to Shop",
            size=15 if c else 16,
            weight=ft.FontWeight.BOLD,
            expand=True,
            max_lines=2,
            overflow=ft.TextOverflow.ELLIPSIS,
        )
        self.items_filter_text = ft.Text(size=12, color=ft.Colors.PRIMARY, weight=ft.FontWeight.W_600)
        self.items_list = self._lv()
        items_card = self._card(
            [
                ft.Row(
                    alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                    vertical_alignment=ft.CrossAxisAlignment.CENTER,
                    spacing=8,
                    controls=[
                        self.items_title,
                        ft.FilledButton(
                            "Add",
                            icon=ft.Icons.PLAYLIST_ADD,
                            height=34 if c else 38,
                            style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=12, vertical=4)) if c else None,
                            on_click=lambda _: self._open_item_dialog(),
                        ),
                    ],
                ),
                self.items_filter_text,
                self.items_list,
            ],
            expand=5,
            spacing=6 if c else 8,
        )

        self.suggest_list = self._lv()
        suggest_card = self._card(
            [
                ft.Text("Suggested Restocks", size=16, weight=ft.FontWeight.BOLD),
                ft.Text("Based on your purchase history (out, or due within 7 days).", size=12, color=ft.Colors.OUTLINE),
                self.suggest_list,
            ],
            expand=3,
            spacing=8,
        )

        if not c:
            right = ft.Column(expand=7, spacing=12, controls=[items_card, suggest_card])
            return ft.Row(expand=True, spacing=14, controls=[trips_card, right])

        sections = {"Items": [items_card], "Trips": [trips_card], "Suggestions": [suggest_card]}

        def apply_section():
            for name, cards in sections.items():
                for card in cards:
                    card.visible = name == self.planner_section

        apply_section()
        toggle = self._make_toggle(["Items", "Trips", "Suggestions"], "planner_section", apply_section)
        return ft.Column(
            expand=True,
            scroll=ft.ScrollMode.AUTO,
            spacing=4,
            controls=[toggle, items_card, trips_card, suggest_card],
        )

    # ==================================================================
    # EVENTS
    # ==================================================================
    def _toggle_theme(self, _e):
        if self.page.theme_mode == ft.ThemeMode.LIGHT:
            self.page.theme_mode = ft.ThemeMode.DARK
            self.theme_btn.icon = ft.Icons.LIGHT_MODE_OUTLINED
        else:
            self.page.theme_mode = ft.ThemeMode.LIGHT
            self.theme_btn.icon = ft.Icons.DARK_MODE_OUTLINED
        self.page.update()

    def _max_day_in_month(self, year: int, month: int) -> int:
        return calendar.monthrange(year, month)[1]

    def _prev_month(self):
        if self.view_month == 1:
            self.view_year -= 1
            self.view_month = 12
        else:
            self.view_month -= 1
        self._after_month_change()

    def _next_month(self):
        if self.view_month == 12:
            self.view_year += 1
            self.view_month = 1
        else:
            self.view_month += 1
        self._after_month_change()

    def _after_month_change(self):
        self.selected_day = min(self.selected_day, self._max_day_in_month(self.view_year, self.view_month))
        self._ensure_month_record(self.view_year, self.view_month)
        self._refresh_all()

    def _selected_date(self) -> date:
        return date(self.view_year, self.view_month, self.selected_day)

    def _on_search_change(self, e):
        self.search_query = (e.control.value or "").strip().lower()
        self._refresh_product_list()
        self.page.update()

    def _on_category_change(self, e):
        self.category_filter = e.control.value or "All"
        self._refresh_product_list()
        self.page.update()

    def _select_product(self, prod_name: str):
        self.selected_product = None if self.selected_product == prod_name else prod_name
        self.selected_prod_banner.value = self._banner_text()
        self._refresh_product_list()
        self._refresh_calendar()
        self._refresh_day_details()
        self.page.update()

    def _select_day(self, day_num: int):
        self.selected_day = day_num
        self._refresh_habits_panel()
        self._refresh_calendar()
        self._refresh_day_details()
        self.page.update()

    def _dashboard_record_purchase(self):
        self._open_purchase_dialog(product=self.selected_product, bought=self._selected_date().isoformat())

    def _dashboard_mark_depleted(self):
        if not self.selected_product:
            self._notify("Select a product from the catalog first.")
            return
        if not self._tracks_depletion(self.selected_product):
            self._notify(f"'{self.selected_product}' doesn't have a date depleted.")
            return
        open_p = self._open_purchase(self.selected_product)
        if not open_p:
            self._notify(f"No open purchase for '{self.selected_product}'. Record a purchase first.", is_error=True)
            return
        self._open_depleted_dialog(open_p, default=self._selected_date().isoformat())

    def _toggle_habit_for_day(self, habit_name: str, checked: bool):
        rec = self._current_month_rec()
        h_days = rec["habit_days"].setdefault(habit_name, [])
        if checked and self.selected_day not in h_days:
            h_days.append(self.selected_day)
            h_days.sort()
        elif not checked and self.selected_day in h_days:
            h_days.remove(self.selected_day)
        self._save_data()
        self._refresh_habits_panel()
        self._refresh_day_details()
        self.page.update()

    # ==================================================================
    # DIALOGS
    # ==================================================================
    def _dialog_width(self, wanted: int) -> int:
        if self.compact:
            return max(240, int((self.page.width or 360) - 72))
        return wanted

    def _show_form(self, title: str, fields: list, on_save, save_label: str = "Save", width: int = 420):
        def handle_save(_e):
            if on_save() is False:
                return
            dialog.open = False
            self.page.update()

        dialog = ft.AlertDialog(
            modal=True,
            title=ft.Text(title, weight=ft.FontWeight.BOLD),
            content=ft.Container(
                width=self._dialog_width(width),
                content=ft.Column(
                    tight=True,
                    spacing=14,
                    scroll=ft.ScrollMode.AUTO,
                    horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                    controls=fields,
                ),
            ),
            actions=[
                ft.TextButton("Cancel", on_click=lambda _: self._close_dialog(dialog)),
                ft.FilledButton(save_label, on_click=handle_save),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)

    def _close_dialog(self, dialog: ft.AlertDialog):
        dialog.open = False
        self.page.update()

    def _confirm(self, message: str, on_yes, yes_label: str = "Delete"):
        def yes(_e):
            dialog.open = False
            self.page.update()
            on_yes()

        dialog = ft.AlertDialog(
            modal=True,
            title=ft.Text("Please confirm", weight=ft.FontWeight.BOLD),
            content=ft.Text(message),
            actions=[
                ft.TextButton("Cancel", on_click=lambda _: self._close_dialog(dialog)),
                ft.FilledButton(yes_label, on_click=yes),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)

    def _product_dropdown(self, value: str | None, label: str = "Product") -> ft.Dropdown:
        names = self._product_names()
        return ft.Dropdown(
            label=label,
            value=value if value in names else None,
            border_radius=8,
            options=[ft.dropdown.Option(n) for n in names],
        )

    def _product_picker(self, value: str | None, label: str = "Product", allow_custom: bool = True) -> ft.Column:
        products = sorted(self.data["products"], key=lambda p: p["name"].casefold())
        names_map = {p["name"].casefold(): p for p in products}
        init_val = value.strip() if isinstance(value, str) and value.strip() else ""
        page = self.page

        class _SearchPicker(ft.Column):
            def __init__(self):
                super().__init__(spacing=4, tight=True)
                self._value = init_val
                self.on_select = None
                self.list_view = ft.ListView(spacing=2, height=150)
                self.results_box = ft.Container(
                    visible=not bool(init_val),
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    border_radius=8,
                    padding=4,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    content=self.list_view,
                )
                self.clear_btn = ft.IconButton(
                    icon=ft.Icons.CLOSE,
                    icon_size=16,
                    tooltip="Clear search",
                    visible=bool(init_val),
                    on_click=self._on_clear,
                )
                self.search_in = ft.TextField(
                    label=label,
                    hint_text="Type to search 500+ products...",
                    value=init_val,
                    prefix_icon=ft.Icons.SEARCH,
                    suffix=self.clear_btn,
                    border_radius=8,
                    dense=True,
                    on_change=self._on_query_change,
                )
                self.controls = [self.search_in, self.results_box]
                self._render_matches(init_val)

            @property
            def value(self) -> str:
                return self._value

            @value.setter
            def value(self, val: str):
                self._value = (val or "").strip()
                self.search_in.value = self._value

            @property
            def error_text(self) -> str | None:
                return self.search_in.error_text

            @error_text.setter
            def error_text(self, val: str | None):
                self.search_in.error_text = val

            def _choose(self, name: str):
                self._value = name
                self.search_in.value = name
                self.search_in.error_text = None
                self.clear_btn.visible = bool(name)
                self.results_box.visible = False
                if callable(self.on_select):
                    self.on_select(None)
                page.update()

            def _on_clear(self, _e):
                self._value = ""
                self.search_in.value = ""
                self.search_in.error_text = None
                self.clear_btn.visible = False
                self.results_box.visible = True
                self._render_matches("")
                if callable(self.on_select):
                    self.on_select(None)
                page.update()

            def _on_query_change(self, e):
                q = (e.control.value or "").strip()
                self.search_in.error_text = None
                self.clear_btn.visible = bool(q)
                exact = names_map.get(q.casefold())
                if exact:
                    self._value = exact["name"]
                elif allow_custom and q:
                    self._value = q
                else:
                    self._value = ""
                self.results_box.visible = True
                self._render_matches(q)
                if callable(self.on_select):
                    self.on_select(None)
                page.update()

            def _render_matches(self, query: str):
                self.list_view.controls.clear()
                ql = query.strip().casefold()
                if not ql:
                    matches = products[:40]
                else:
                    matches = [
                        p for p in products
                        if ql in p["name"].casefold() or ql in p.get("category", "").casefold()
                    ][:50]
                for p in matches:
                    n = p["name"]
                    is_sel = n == self._value
                    self.list_view.controls.append(
                        ft.Container(
                            padding=ft.Padding.symmetric(horizontal=8, vertical=6),
                            border_radius=6,
                            bgcolor=ft.Colors.PRIMARY_CONTAINER if is_sel else None,
                            ink=True,
                            on_click=lambda _, name=n: self._choose(name),
                            content=ft.Row(
                                alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                                controls=[
                                    ft.Text(n, size=12, weight=ft.FontWeight.W_600 if is_sel else ft.FontWeight.NORMAL, expand=True),
                                    ft.Text(p.get("category", ""), size=10, color=ft.Colors.OUTLINE),
                                ],
                            ),
                        )
                    )
                if allow_custom and query.strip() and query.strip().casefold() not in names_map:
                    q_clean = query.strip()
                    self.list_view.controls.append(
                        ft.Container(
                            padding=ft.Padding.symmetric(horizontal=8, vertical=6),
                            border_radius=6,
                            bgcolor=ft.Colors.SECONDARY_CONTAINER,
                            ink=True,
                            on_click=lambda _, name=q_clean: self._choose(name),
                            content=ft.Text(f"Use custom product: \"{q_clean}\"", size=12, weight=ft.FontWeight.W_600),
                        )
                    )
                if not self.list_view.controls:
                    self.list_view.controls.append(
                        ft.Container(padding=8, content=ft.Text("No matching products.", size=12, color=ft.Colors.OUTLINE))
                    )

        return _SearchPicker()

    # ---------- accounts dialog ----------
    @storage_guard
    def _open_account_dialog(self):
        self.store.refresh_auth()
        me = self.store.get_user(self.user)
        is_admin = bool(me and me.get("admin"))
        users_col = ft.Column(spacing=2)

        def guard(handler):
            wrapped = storage_guard(handler)
            wrapped.owner = lambda _args: self
            return wrapped

        @guard
        def inspect_user_data(name: str):
            data = self.store.data_for_user(name)
            lines = [
                ft.Text(f"Private workspace for {name}", weight=ft.FontWeight.BOLD),
                ft.Text("Catalog", weight=ft.FontWeight.W_600),
            ]
            lines.extend(ft.Text(f"• {p.get('name','')} — {p.get('category','')} · {p.get('cadence','')}", size=11)
                         for p in data.get("products", []))
            lines.extend([ft.Divider(), ft.Text(f"Purchases ({len(data.get('purchases', []))})", weight=ft.FontWeight.W_600)])
            def depletion_text(p):
                product = p.get("product", "")
                category = next((x.get("category") for x in data.get("products", []) if x.get("name") == product), "")
                if category in NO_DEPLETE_CATEGORIES or NO_DEPLETE_NAMES.search(product):
                    return ""
                return f"depleted {p.get('depleted') or 'not yet'} · "

            lines.extend(ft.Text(
                f"• {p.get('product','')} · bought {p.get('bought','—')} · {depletion_text(p)}"
                f"qty {p.get('qty',0)} · Ksh {p.get('unit_price',0)} · by {p.get('by','')}", size=11)
                for p in data.get("purchases", []))
            lines.extend([ft.Divider(), ft.Text(f"Shopping list ({len(data.get('shopping_items', []))})", weight=ft.FontWeight.W_600)])
            lines.extend(ft.Text(f"• {i.get('product','')} × {i.get('qty',1)}", size=11)
                         for i in data.get("shopping_items", []))
            lines.extend([ft.Divider(), ft.Text(f"Shopping trips ({len(data.get('trips', []))})", weight=ft.FontWeight.W_600)])
            lines.extend(ft.Text(f"• {t.get('title','')} · {t.get('date','')} · {'Done' if t.get('done') else 'Planned'}", size=11)
                         for t in data.get("trips", []))
            lines.extend([ft.Divider(), ft.Text("Habit calendar", weight=ft.FontWeight.W_600)])
            for month_key, month_data in sorted(data.get("months", {}).items()):
                checked = sum(len(days) for days in month_data.get("habit_days", {}).values())
                lines.append(ft.Text(f"• {month_key}: {checked} habit check-ins", size=11))
            view_dialog = ft.AlertDialog(
                modal=True, title=ft.Text(f"{name} — account data"),
                content=ft.Container(width=self._dialog_width(620),
                    content=ft.Column(controls=lines, spacing=5, scroll=ft.ScrollMode.AUTO, height=520)),
                actions=[ft.TextButton("Close", on_click=lambda _: self._close_dialog(view_dialog))],
            )
            self.page.show_dialog(view_dialog)

        @guard
        def inspect_user_summary(name: str):
            data = self.store.data_for_user(name)
            purchases = data.get("purchases", [])
            total_spent = sum((p.get("qty") or 0) * (p.get("unit_price") or 0) for p in purchases)
            this_month = sum(
                (p.get("qty") or 0) * (p.get("unit_price") or 0)
                for p in purchases
                if (parse_date(p.get("bought", "")) is not None
                    and parse_date(p.get("bought", "")).year == date.today().year
                    and parse_date(p.get("bought", "")).month == date.today().month)
            )
            purchase_rows = []
            for purchase in sorted(purchases, key=lambda x: x.get("bought", ""), reverse=True):
                amount = (purchase.get("qty") or 0) * (purchase.get("unit_price") or 0)
                purchase_rows.append(ft.ListTile(
                    leading=ft.Icon(ft.Icons.RECEIPT_LONG, color=ft.Colors.GREEN_700),
                    title=ft.Text(purchase.get("product", "Purchase")),
                    subtitle=ft.Text(f"{purchase.get('bought') or 'Date not recorded'} · Qty {purchase.get('qty', 0)}"),
                    trailing=ft.Text(fmt_money(amount), weight=ft.FontWeight.BOLD),
                ))
            if not purchase_rows:
                purchase_rows.append(ft.Text("No purchases have been recorded for this account yet.", color=ft.Colors.OUTLINE))

            def spend_metric(label, value, icon, color):
                return self._card([
                    ft.Row(spacing=6, controls=[
                        ft.Icon(icon, color=color, size=18),
                        ft.Text(label, size=11, color=ft.Colors.OUTLINE, weight=ft.FontWeight.W_600),
                    ]),
                    ft.Text(value, size=20, weight=ft.FontWeight.BOLD),
                ], expand=1, spacing=6)

            dialog = ft.AlertDialog(
                modal=True,
                title=ft.Text(f"{name} — expenditure summary"),
                content=ft.Container(
                    width=self._dialog_width(680),
                    content=ft.Column(scroll=ft.ScrollMode.AUTO, height=540, spacing=10, controls=[
                        ft.Row(spacing=8, controls=[
                            spend_metric("Total spent · all time", fmt_money(total_spent), ft.Icons.ACCOUNT_BALANCE_WALLET, BRAND_BLUE),
                            spend_metric("Spent this month", fmt_money(this_month), ft.Icons.CALENDAR_MONTH, BRAND_RED),
                        ]),
                        ft.Row(spacing=8, controls=[
                            spend_metric("Purchases", str(len(purchases)), ft.Icons.RECEIPT_LONG, BRAND_BLUE),
                            spend_metric("Shopping trips", str(len(data.get("trips", []))), ft.Icons.EVENT, ft.Colors.DEEP_PURPLE),
                        ]),
                        ft.Text("Individual purchases", size=16, weight=ft.FontWeight.BOLD),
                        ft.Divider(height=1),
                        *purchase_rows,
                    ]),
                ),
                actions=[ft.TextButton("Close", on_click=lambda _: self._close_dialog(dialog))],
            )
            self.page.show_dialog(dialog)

        def account_row(row: list) -> ft.Control:
            """Wide screens: one line. Phones: the name on its own full line, buttons underneath."""
            if not self.compact:
                return ft.Row(controls=row, vertical_alignment=ft.CrossAxisAlignment.CENTER)
            name_text, actions = row[0], row[1:]
            name_text.expand = None
            name_text.size = 14
            name_text.weight = ft.FontWeight.W_600
            name_text.max_lines = 1
            name_text.overflow = ft.TextOverflow.ELLIPSIS
            controls = [name_text]
            if actions:
                controls.append(ft.Row(controls=actions, wrap=True, spacing=4, run_spacing=4))
            return ft.Column(spacing=2, horizontal_alignment=ft.CrossAxisAlignment.STRETCH, controls=controls)

        def render_users():
            users_col.controls.clear()
            for u in self.store.users():
                # Non-admin accounts should not be able to browse the account directory.
                if not is_admin and u["username"].casefold() != (self.user or "").casefold():
                    continue
                if not u.get("approved", True):
                    if is_admin:
                        row = [ft.Text(f"{u['username']} (pending approval)", size=13, expand=True),
                               ft.FilledTonalButton("Approve", on_click=lambda _, name=u["username"]: approve_user(name))]
                        users_col.controls.append(account_row(row))
                    continue
                tag = " (admin)" if u.get("admin") else ""
                you = "  ← you" if u["username"].casefold() == (self.user or "").casefold() else ""
                row = [ft.Text(f"{u['username']}{tag}{you}", size=13, expand=True)]
                if is_admin:
                    row.append(ft.TextButton("Summary", on_click=lambda _, name=u["username"]: inspect_user_summary(name)))
                    row.append(ft.TextButton("View data", on_click=lambda _, name=u["username"]: inspect_user_data(name)))
                if is_admin and not u.get("admin"):
                    row.append(
                        ft.IconButton(
                            icon=ft.Icons.DELETE_OUTLINE,
                            icon_size=18,
                            tooltip="Remove account",
                            on_click=lambda _, name=u["username"]: remove_user(name),
                        )
                    )
                users_col.controls.append(account_row(row))

        @guard
        def approve_user(name: str):
            if self.store.approve_user(name):
                render_users()
                self.page.pubsub.send_all({"kind": "users"})
                self._notify(f"Approved account '{name}'")

        def remove_user(name: str):
            @guard
            def do():
                err = self.store.delete_user(name)
                if err:
                    self._notify(err, is_error=True)
                    return
                render_users()
                self.page.pubsub.send_others({"kind": "users"})
                self._notify(f"Removed account '{name}'")

            self._confirm(f"Remove the account '{name}'? Their purchases stay in the log.", do, "Remove")

        new_user = ft.TextField(label="New username", border_radius=8, dense=True)
        new_pass = ft.TextField(
            label=f"Password (min {MIN_PASSWORD_LEN})", password=True, can_reveal_password=True, border_radius=8, dense=True
        )
        add_msg = ft.Text("", size=12, color=BRAND_RED)

        @guard
        def add_account(_e):
            err = self.store.add_user(new_user.value or "", new_pass.value or "", approved=is_admin)
            if err:
                add_msg.value = err
                add_msg.color = BRAND_RED
            else:
                add_msg.value = (f"Account '{new_user.value.strip()}' created and can sign in."
                                 if is_admin else f"Request for '{new_user.value.strip()}' sent to the admin for approval.")
                add_msg.color = ft.Colors.GREEN_700
                new_user.value = ""
                new_pass.value = ""
                render_users()
                self.page.pubsub.send_all({"kind": "users"})
            self.page.update()

        new_name = ft.TextField(label="New username", border_radius=8, dense=True)
        name_msg = ft.Text("", size=12, color=BRAND_RED)

        @guard
        def rename_me(_e):
            try:
                new = account_service.change_username(self.store, self.store.get_user(self.user), new_name.value or "")
            except AccountError as exc:
                name_msg.value, name_msg.color = str(exc), BRAND_RED
                self.page.update()
                return
            self.user = new
            dialog.open = False
            self.page.pubsub.send_others({"kind": "users"})
            self._build_main_ui()
            self._refresh_all()
            self._notify(f"Username changed to {new}" + ("" if is_admin else ". The admin has been told."))

        old_pass = ft.TextField(label="Current password", password=True, can_reveal_password=True, border_radius=8, dense=True)
        chg_pass = ft.TextField(
            label=f"New password (min {MIN_PASSWORD_LEN})", password=True, can_reveal_password=True, border_radius=8, dense=True
        )
        chg_msg = ft.Text("", size=12, color=BRAND_RED)

        @guard
        def change_password(_e):
            user, _err = self.store.verify(self.user, old_pass.value or "")
            if not user:
                chg_msg.value = "Current password is wrong"
                chg_msg.color = BRAND_RED
            else:
                err = self.store.change_password(self.user, chg_pass.value or "")
                if err:
                    chg_msg.value = err
                    chg_msg.color = BRAND_RED
                else:
                    chg_msg.value = "Password changed. Other devices will need to sign in again."
                    chg_msg.color = ft.Colors.GREEN_700
                    old_pass.value = ""
                    chg_pass.value = ""
            self.page.update()

        inbox_col = ft.Column(spacing=8, scroll=ft.ScrollMode.AUTO, height=260)
        message_input = ft.TextField(label="Write a message...", multiline=True, min_lines=1, max_lines=4, border_radius=18)
        clients = sorted(
            (u for u in self.store.users() if not u.get("admin") and u.get("approved", True)),
            key=lambda u: u["username"].casefold(),
        )
        reply_target = {"uid": clients[0]["uid"] if is_admin and clients else None,
                        "username": clients[0]["username"] if is_admin and clients else None}
        reply_status = ft.Text(
            f"Chat with {reply_target['username']}" if is_admin and reply_target["username"] else "",
            size=11, color=APPLE_BLUE,
        )
        threads_bar = ft.Row(scroll=ft.ScrollMode.AUTO, spacing=8, visible=is_admin)

        def _initials(name: str) -> str:
            parts = [p for p in (name or "?").split() if p]
            return "".join(p[0].upper() for p in parts[:2]) or "?"

        def choose_thread(uid: str, username: str):
            reply_target["uid"] = uid
            reply_target["username"] = username
            reply_status.value = f"Chat with {username}"
            message_input.label = f"Message {username}"
            mark_messages_read(username)
            self.page.update()

        messages_dot = self._message_dot()
        unread_label = ft.Text(size=11, color=APPLE_RED)
        mark_read_btn = ft.TextButton("Mark as read", on_click=lambda _: mark_all_read())

        @guard
        def mark_messages_read(sender=None):
            self.store.mark_read(self.user, is_admin, sender=sender)
            render_messages()
            self._update_unread_dot()

        def mark_all_read():
            mark_messages_read(reply_target["username"] if is_admin else None)
            self.page.update()

        def render_threads_bar():
            threads_bar.controls.clear()
            if not is_admin:
                return
            try:
                rows = messaging.threads(self.store, me)
            except Exception:
                rows = [{"uid": u["uid"], "username": u["username"], "unread": 0} for u in clients]
            if not rows:
                threads_bar.controls.append(ft.Text("No client chats yet.", size=12, color=ft.Colors.OUTLINE))
                return
            if not reply_target["uid"] or not any(r["uid"] == reply_target["uid"] for r in rows):
                reply_target["uid"] = rows[0]["uid"]
                reply_target["username"] = rows[0]["username"]
                reply_status.value = f"Chat with {rows[0]['username']}"
                message_input.label = f"Message {rows[0]['username']}"
            for r in rows:
                selected = r["uid"] == reply_target["uid"]
                unread = int(r.get("unread") or 0)
                avatar = ft.Stack(controls=[
                    ft.CircleAvatar(
                        radius=18,
                        bgcolor=APPLE_BLUE if selected else ft.Colors.SURFACE_CONTAINER_HIGHEST,
                        color=ft.Colors.WHITE if selected else ft.Colors.ON_SURFACE,
                        content=ft.Text(_initials(r["username"]), size=12, weight=ft.FontWeight.BOLD),
                    ),
                    ft.Container(
                        visible=unread > 0,
                        right=0, top=0, width=10, height=10, border_radius=5,
                        bgcolor=APPLE_RED, border=ft.Border.all(1.5, ft.Colors.SURFACE),
                    ),
                ])
                threads_bar.controls.append(ft.Container(
                    padding=ft.Padding.symmetric(horizontal=10, vertical=6),
                    border_radius=16,
                    bgcolor=ft.Colors.PRIMARY_CONTAINER if selected else ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1.5 if selected else 1, APPLE_BLUE if selected else ft.Colors.OUTLINE_VARIANT),
                    ink=True,
                    on_click=lambda _, uid=r["uid"], uname=r["username"]: choose_thread(uid, uname),
                    content=ft.Row(spacing=6, tight=True, controls=[
                        avatar,
                        ft.Column(spacing=0, tight=True, controls=[
                            ft.Text(r["username"], size=12, weight=ft.FontWeight.BOLD if selected else ft.FontWeight.W_500),
                            ft.Text(f"{unread} unread" if unread else "Synced",
                                    size=10, color=APPLE_RED if unread else ft.Colors.OUTLINE),
                        ]),
                    ]),
                ))

        def render_messages():
            render_threads_bar()
            inbox_col.controls.clear()
            count = self.store.unread_count(self.user, is_admin) if self.user else 0
            messages_dot.visible = mark_read_btn.visible = unread_label.visible = count > 0
            unread_label.value = f"{count} unread"
            thread_uid = reply_target["uid"] if is_admin else None
            msgs = self.store.legacy_messages(self.user, is_admin, thread_uid=thread_uid) if (not is_admin or thread_uid) else []
            is_dark = self.page.theme_mode == ft.ThemeMode.DARK
            for msg in msgs:
                if msg.get("from") == "system":
                    inbox_col.controls.append(ft.Row(alignment=ft.MainAxisAlignment.CENTER, controls=[
                        ft.Container(
                            padding=ft.Padding.symmetric(horizontal=10, vertical=4),
                            border_radius=12, bgcolor=ft.Colors.SURFACE_CONTAINER_HIGHEST,
                            content=ft.Text(msg.get("body", ""), size=11, color=ft.Colors.OUTLINE),
                        )
                    ]))
                    continue
                sender = msg.get("sender", "")
                mine = (sender == "ADMIN") if is_admin else (sender != "ADMIN")
                bubble_bg = APPLE_BLUE if mine else ("#2C2C2E" if is_dark else "#E9E9EB")
                txt_color = ft.Colors.WHITE if (mine or is_dark) else "#1C1C1E"
                ts_color = "#D6E9FF" if mine else ft.Colors.OUTLINE
                radius = (
                    ft.BorderRadius.only(top_left=18, top_right=18, bottom_left=18, bottom_right=4)
                    if mine else
                    ft.BorderRadius.only(top_left=18, top_right=18, bottom_left=4, bottom_right=18)
                )
                bubble = ft.Container(
                    padding=ft.Padding.symmetric(horizontal=12, vertical=8),
                    border_radius=radius,
                    bgcolor=bubble_bg,
                    content=ft.Column(spacing=2, tight=True, controls=[
                        ft.Text(msg.get("body", ""), size=13, color=txt_color),
                        ft.Text(msg.get("created", ""), size=9, color=ts_color, text_align=ft.TextAlign.RIGHT),
                    ]),
                )
                inbox_col.controls.append(ft.Row(
                    alignment=ft.MainAxisAlignment.END if mine else ft.MainAxisAlignment.START,
                    controls=[ft.Container(width=250 if not self.compact else 210, content=bubble)],
                ))
            if not inbox_col.controls:
                inbox_col.controls.append(ft.Text("No messages in this conversation yet.", size=12, color=ft.Colors.OUTLINE))

        @guard
        def send_message(_e):
            body = (message_input.value or "").strip()
            if not body:
                return
            if is_admin and not reply_target["username"]:
                reply_status.value = "Pick a conversation above first."
                self.page.update()
                return
            recipient = reply_target["username"] if is_admin else "ADMIN"
            self.store.add_message("ADMIN" if is_admin else self.user, body, recipient=recipient)
            if not is_admin:
                mark_messages_read()
            else:
                mark_messages_read(reply_target["username"])
            message_input.value = ""
            render_messages()
            self.page.pubsub.send_all({"kind": "messages"})
            self.page.update()

        render_users()
        render_messages()
        self._refresh_messages = render_messages
        sections = [
            ft.Text(f"Signed in as {self.user}", weight=ft.FontWeight.BOLD),
            ft.Text("Accounts", size=12, color=ft.Colors.OUTLINE),
            users_col,
            (ft.Text("Admin overview · private datasets", size=12, color=ft.Colors.OUTLINE) if is_admin else ft.Container()),
            (ft.Column(spacing=2, controls=[
                ft.Text(f"{name}: {len(d['purchases'])} purchases · {len(d['products'])} products · "
                        f"{len(d['shopping_items'])} shopping items", size=11)
                for name, d in ((u["username"], self.store.data_for_user(u["username"]))
                                for u in self.store.users() if u.get("approved", True))
            ]) if is_admin else ft.Container()),
            ft.Divider(height=1),
            ft.Column(visible=is_admin, spacing=10, horizontal_alignment=ft.CrossAxisAlignment.STRETCH, controls=[
                ft.OutlinedButton("Ads Manager", icon=ft.Icons.CAMPAIGN_OUTLINED,
                                  on_click=lambda _: (self._close_dialog(dialog), self._open_ads_manager_dialog())),
                ft.OutlinedButton("Edit Help, Policies & App Release", icon=ft.Icons.POLICY_OUTLINED,
                                  on_click=lambda _: (self._close_dialog(dialog), self._open_edit_policies_dialog())),
                ft.Text("Add another person (they verify an email at first sign-in)", weight=ft.FontWeight.W_600),
                new_user,
                new_pass,
                ft.FilledTonalButton("Create account", icon=ft.Icons.PERSON_ADD, on_click=add_account),
                add_msg,
                ft.Divider(height=1),
            ]),
            ft.Text("Change my username" + ("" if is_admin else " (the admin is told)"), weight=ft.FontWeight.W_600),
            new_name,
            ft.FilledTonalButton("Change username", icon=ft.Icons.BADGE_OUTLINED, on_click=rename_me),
            name_msg,
            ft.Divider(height=1),
            ft.Text("Change my password", weight=ft.FontWeight.W_600),
            old_pass,
            chg_pass,
            ft.FilledTonalButton("Change password", icon=ft.Icons.LOCK_RESET, on_click=change_password),
            chg_msg,
            ft.Divider(height=1),
            ft.Row(spacing=6, wrap=True, vertical_alignment=ft.CrossAxisAlignment.CENTER, controls=[
                ft.Text("Messages" if is_admin else "Message the admin", weight=ft.FontWeight.W_600),
                messages_dot,
                unread_label,
                mark_read_btn,
            ]),
            threads_bar,
            reply_status,
            inbox_col,
            message_input,
            ft.FilledTonalButton("Send message", icon=ft.Icons.SEND, on_click=send_message),
            ft.Divider(height=1),
            ft.Text("Legal & About", weight=ft.FontWeight.W_600),
            ft.Row(wrap=True, spacing=6, controls=[
                ft.OutlinedButton("Privacy Policy", on_click=lambda _: (self._close_dialog(dialog), self._open_help_privacy_dialog("Privacy"))),
                ft.OutlinedButton("Terms of Service", on_click=lambda _: (self._close_dialog(dialog), self._open_help_privacy_dialog("Terms"))),
                ft.OutlinedButton("About Maze®", on_click=lambda _: (self._close_dialog(dialog), self._open_help_privacy_dialog("About"))),
            ]),
            ft.OutlinedButton(
                "Delete Account & Cloud Data",
                icon=ft.Icons.DELETE_FOREVER_OUTLINED,
                style=ft.ButtonStyle(color=APPLE_RED),
                on_click=lambda _: (self._close_dialog(dialog), self._open_delete_account_dialog()),
            ),
            ft.Text(COPYRIGHT_NOTICE, size=11, color=ft.Colors.OUTLINE, text_align=ft.TextAlign.CENTER),
        ]

        async def sign_out(_e):
            dialog.open = False
            self.page.update()
            await self._sign_out()

        dialog = ft.AlertDialog(
            modal=False,
            inset_padding=ft.Padding.symmetric(horizontal=12, vertical=24) if self.compact else None,
            title=ft.Text("Account", weight=ft.FontWeight.BOLD),
            content=ft.Container(
                width=self._dialog_width(420),
                content=ft.Column(
                    tight=True,
                    spacing=10,
                    scroll=ft.ScrollMode.AUTO,
                    horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                    controls=sections,
                ),
            ),
            actions=[
                ft.TextButton("Sign out", icon=ft.Icons.LOGOUT, on_click=sign_out),
                ft.TextButton("Close", on_click=lambda _: self._close_dialog(dialog)),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)

    def _open_delete_account_dialog(self):
        user = self.user
        if not user:
            return
        pwd_in = ft.TextField(
            label="Enter your current password to confirm",
            password=True,
            can_reveal_password=True,
            border_radius=8,
            dense=True,
        )
        err_txt = ft.Text("", size=12, color=BRAND_RED)

        async def do_delete(_e):
            pwd = pwd_in.value or ""
            if not pwd:
                err_txt.value = "Enter your current password"
                self.page.update()
                return
            try:
                err = await asyncio.to_thread(self.store.delete_own_account, user, pwd)
            except StorageError as exc:
                err_txt.value = str(exc)
                self.page.update()
                return
            if err:
                err_txt.value = err
                self.page.update()
                return
            dialog.open = False
            await self._clear_token()
            self.user = None
            self.data = None
            if not self.store.has_users():
                self._show_setup()
            else:
                self._show_login()
            self._notify("Your account and cloud data have been permanently deleted.")

        dialog = ft.AlertDialog(
            modal=True,
            shape=ft.RoundedRectangleBorder(radius=20),
            title=ft.Text("Delete Account & Cloud Data", weight=ft.FontWeight.BOLD, color=APPLE_RED),
            content=ft.Container(
                width=self._dialog_width(400),
                content=ft.Column(
                    tight=True,
                    spacing=10,
                    controls=[
                        ft.Text(
                            "This permanently deletes your account, purchases, inventory catalog, shopping trips, "
                            "chat history, and active sessions. This action cannot be undone.",
                            size=12,
                        ),
                        pwd_in,
                        err_txt,
                    ],
                ),
            ),
            actions=[
                ft.TextButton("Cancel", on_click=lambda _: self._close_dialog(dialog)),
                ft.FilledButton(
                    "Delete Permanently",
                    style=ft.ButtonStyle(bgcolor=APPLE_RED, color=ft.Colors.WHITE),
                    on_click=lambda e: self.page.run_task(do_delete, e),
                ),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)

    # ---------- add product ----------
    def _open_add_product_dialog(self):
        name_input = ft.TextField(label="Product Name", autofocus=True, border_radius=8)
        cat_input = ft.Dropdown(
            label="Category",
            value="Pantry & Kitchen",
            border_radius=8,
            options=[ft.dropdown.Option(x) for x in CATEGORIES if x != "All"],
        )
        cadence_input = ft.Dropdown(
            label="Typical Restock Cadence",
            value="Monthly",
            border_radius=8,
            options=[ft.dropdown.Option(x) for x in CADENCES],
        )

        def on_category_select(_e):
            if cat_input.value in NO_DEPLETE_CATEGORIES:
                cadence_input.value = "As Needed"
                self.page.update()

        cat_input.on_select = on_category_select

        def save():
            name = (name_input.value or "").strip()
            if not name:
                name_input.error_text = "Enter a product name"
                self.page.update()
                return False
            if any(p["name"].lower() == name.lower() for p in self.data["products"]):
                name_input.error_text = "Product already exists"
                self.page.update()
                return False
            self.data["products"].append(
                {
                    "name": name,
                    "category": cat_input.value or "Pantry & Kitchen",
                    "cadence": cadence_input.value or "Monthly",
                }
            )
            self._save_data()
            self.selected_product = name
            self.selected_prod_banner.value = self._banner_text()
            self._refresh_all()
            self._notify(f"Added '{name}' to catalog")

        self._show_form("Add Household Product", [name_input, cat_input, cadence_input], save, "Save Product", 380)

    # ---------- purchase ----------
    def _open_purchase_dialog(
        self,
        purchase: dict | None = None,
        product: str | None = None,
        bought: str | None = None,
        qty: float | None = None,
        unit: str | None = None,
        price: float | None = None,
        from_item: str | None = None,
    ):
        editing = purchase is not None
        init_product = purchase["product"] if editing else product
        product_dd = self._product_picker(init_product, label="Search or pick a product")

        if editing:
            init_bought = purchase.get("bought", "")
            init_qty = fmt_qty(purchase["qty"]) if purchase.get("qty") else ""
            init_unit = purchase.get("unit") if purchase.get("unit") in UNITS else "unit(s)"
            init_price = fmt_qty(purchase["unit_price"]) if purchase.get("unit_price") else ""
            init_depleted = purchase.get("depleted", "")
            init_store = purchase.get("store", "")
            init_note = purchase.get("note", "")
            init_brand = purchase.get("brand", "")
        else:
            init_bought = bought or date.today().isoformat()
            init_qty = fmt_qty(qty) if qty else "1"
            init_unit = unit if unit in UNITS else "unit(s)"
            if price:
                init_price = fmt_qty(price)
            else:
                last = self._product_stats(init_product)["last_price"] if init_product else None
                init_price = fmt_qty(last) if last else ""
            init_depleted, init_store, init_note, init_brand = "", "", "", ""

        bought_in = ft.TextField(label=f"Date bought ({DATE_HINT})", value=init_bought, border_radius=8)
        qty_in = ft.TextField(label="Quantity", value=init_qty, border_radius=8, expand=1, keyboard_type=ft.KeyboardType.NUMBER)
        unit_dd = ft.Dropdown(
            label="Unit",
            value=init_unit,
            width=105,
            border_radius=8,
            options=[ft.dropdown.Option(u) for u in UNITS],
        )
        price_in = ft.TextField(
            label="Price per unit (Ksh)", value=init_price, border_radius=8, expand=1, keyboard_type=ft.KeyboardType.NUMBER
        )
        brand_in = ft.TextField(label="Brand (optional, e.g. Elianto, Jogoo)", value=init_brand, border_radius=8)
        store_in = ft.TextField(label="Store / shop (optional)", value=init_store, border_radius=8)
        depleted_in = ft.TextField(
            label=f"Date depleted ({DATE_HINT}) — empty if in use", value=init_depleted, border_radius=8,
            visible=not init_product or self._tracks_depletion(init_product),
        )
        note_in = ft.TextField(label="Note (optional)", value=init_note, border_radius=8)
        anon_share_cb = ft.Checkbox(label="Post as Anonymous", value=False)
        share_opts = ft.Column(visible=False, spacing=6, controls=[anon_share_cb])
        share_cb = ft.Checkbox(
            label="Share price with community",
            value=False,
            visible=not editing,
            on_change=lambda e: (setattr(share_opts, "visible", bool(e.control.value)), self.page.update()),
        )
        total_text = ft.Text(size=13, weight=ft.FontWeight.BOLD, color=ft.Colors.PRIMARY)

        def total_label() -> str:
            q, pr = parse_number(qty_in.value), parse_number(price_in.value)
            return f"Total: {fmt_money(q * pr)}" if q is not None and pr is not None else "Total: —"

        total_text.value = total_label()

        def on_amount_change(_e):
            total_text.value = total_label()
            self.page.update()

        def on_product_select(_e):
            tracked = not product_dd.value or self._tracks_depletion(product_dd.value)
            depleted_in.visible = tracked
            if not tracked:
                depleted_in.value = ""
            if not editing and product_dd.value and not (price_in.value or "").strip():
                last = self._product_stats(product_dd.value)["last_price"]
                if last:
                    price_in.value = fmt_qty(last)
                    total_text.value = total_label()
            self.page.update()

        qty_in.on_change = on_amount_change
        price_in.on_change = on_amount_change
        product_dd.on_select = on_product_select

        def save():
            for f in (product_dd, bought_in, qty_in, price_in, depleted_in):
                f.error_text = None
            ok = True
            if not product_dd.value:
                product_dd.error_text = "Choose a product"
                ok = False
            b = parse_date(bought_in.value)
            if not b:
                bought_in.error_text = f"Use format {DATE_HINT}"
                ok = False
            q = parse_number(qty_in.value)
            if q is None or q <= 0:
                qty_in.error_text = "Enter a quantity above 0"
                ok = False
            pr = parse_number(price_in.value)
            if pr is None:
                price_in.error_text = "Enter a valid price"
                ok = False
            tracked = not product_dd.value or self._tracks_depletion(product_dd.value)
            dep_txt = (depleted_in.value or "").strip() if tracked else ""
            if dep_txt:
                d = parse_date(dep_txt)
                if not d:
                    depleted_in.error_text = f"Use format {DATE_HINT}"
                    ok = False
                elif b and d < b:
                    depleted_in.error_text = "Cannot be before the date bought"
                    ok = False
            if not ok:
                self.page.update()
                return False

            record = {
                "product": product_dd.value,
                "brand": (brand_in.value or "").strip(),
                "bought": b.isoformat(),
                "qty": q,
                "unit": unit_dd.value or "unit(s)",
                "unit_price": pr,
                "store": (store_in.value or "").strip(),
                "depleted": dep_txt,
                "note": (note_in.value or "").strip(),
            }
            if editing:
                current = next((p for p in self.data["purchases"] if p["id"] == purchase["id"]), None)
                if current is None:
                    self._notify("That purchase was deleted on another device.", is_error=True)
                    return
                current.update(record)
            else:
                record["id"] = new_id()
                record["by"] = self.user or ""
                self.data["purchases"].append(record)
                if from_item:
                    self.data["shopping_items"] = [i for i in self.data["shopping_items"] if i["id"] != from_item]
            self._save_data()
            if not editing and share_cb.value:
                self._share_market_entry({
                    "product": record["product"],
                    "brand": record["brand"],
                    "qty": record["qty"],
                    "unit": record["unit"],
                    "store": record["store"] or "Local Store",
                    "price": record["qty"] * record["unit_price"],
                    "anonymous": bool(anon_share_cb.value),
                    "date": record["bought"],
                })
            self._refresh_all()
            self._notify("Purchase updated" if editing else f"Recorded purchase of {record['product']}")

        self._show_form(
            "Edit Purchase" if editing else "Record Purchase",
            [
                product_dd,
                brand_in,
                bought_in,
                ft.Row(spacing=8, vertical_alignment=ft.CrossAxisAlignment.START, controls=[qty_in, unit_dd]),
                price_in,
                total_text,
                store_in,
                depleted_in,
                note_in,
                share_cb,
                share_opts,
            ],
            save,
            "Save Changes" if editing else "Save Purchase",
            460,
        )

    def _open_depleted_dialog(self, purchase: dict, default: str | None = None):
        if not self._tracks_depletion(purchase["product"]):
            self._notify(f"'{purchase['product']}' doesn't have a date depleted.")
            return
        date_in = ft.TextField(
            label=f"Date depleted ({DATE_HINT})",
            value=default or date.today().isoformat(),
            autofocus=True,
            border_radius=8,
        )
        info = ft.Text(
            f"{purchase['product']} — bought {fmt_date(purchase.get('bought', ''))}",
            size=13,
            color=ft.Colors.OUTLINE,
        )

        def save():
            d = parse_date(date_in.value)
            if not d:
                date_in.error_text = f"Use format {DATE_HINT}"
                self.page.update()
                return False
            b = parse_date(purchase.get("bought", ""))
            if b and d < b:
                date_in.error_text = "Cannot be before the date bought"
                self.page.update()
                return False
            current = next((p for p in self.data["purchases"] if p["id"] == purchase["id"]), None)
            if current is None:
                self._notify("That purchase was deleted on another device.", is_error=True)
                return
            current["depleted"] = d.isoformat()
            self._save_data()
            self._refresh_all()
            life = f" (lasted {(d - b).days} days)" if b else ""
            self._notify(f"{purchase['product']} marked depleted{life}")

        self._show_form("Mark as Depleted", [info, date_in], save, "Save", 380)

    def _delete_purchase(self, purchase: dict):
        def do():
            self.data["purchases"] = [p for p in self.data["purchases"] if p["id"] != purchase["id"]]
            self._save_data()
            self._refresh_all()
            self._notify("Purchase deleted")

        self._confirm(f"Delete this purchase of '{purchase['product']}'?", do)

    # ---------- trips & items ----------
    def _open_trip_dialog(self):
        date_in = ft.TextField(
            label=f"Shopping date ({DATE_HINT})", value=date.today().isoformat(), border_radius=8, autofocus=True
        )
        title_in = ft.TextField(label="Title / store (e.g. Naivas weekly shop)", border_radius=8)
        notes_in = ft.TextField(label="Notes / budget (optional)", border_radius=8, multiline=True, min_lines=2)

        def save():
            d = parse_date(date_in.value)
            ok = True
            date_in.error_text = None
            title_in.error_text = None
            if not d:
                date_in.error_text = f"Use format {DATE_HINT}"
                ok = False
            title = (title_in.value or "").strip()
            if not title:
                title_in.error_text = "Enter a title"
                ok = False
            if not ok:
                self.page.update()
                return False
            trip = {
                "id": new_id(),
                "date": d.isoformat(),
                "title": title,
                "notes": (notes_in.value or "").strip(),
                "done": False,
                "by": self.user or "",
            }
            self.data["trips"].append(trip)
            self._save_data()
            self._refresh_all()
            self._notify(f"Scheduled '{title}' for {fmt_date(trip['date'])}")

        self._show_form("Schedule Shopping Trip", [date_in, title_in, notes_in], save, "Save Trip", 400)

    def _open_item_dialog(self, product: str | None = None):
        product_dd = self._product_picker(product, label="Search or pick a product")
        brand_in = ft.TextField(label="Brand (optional, e.g. Jogoo, Elianto)", border_radius=8)
        qty_in = ft.TextField(label="Quantity", value="1", border_radius=8, expand=1, keyboard_type=ft.KeyboardType.NUMBER)
        unit_dd = ft.Dropdown(
            label="Unit",
            value="unit(s)",
            width=105,
            border_radius=8,
            options=[ft.dropdown.Option(u) for u in UNITS],
        )
        est_in = ft.TextField(
            label="Est. price per unit (optional)", border_radius=8, keyboard_type=ft.KeyboardType.NUMBER
        )
        open_trips = sorted((t for t in self.data["trips"] if not t.get("done")), key=lambda t: t["date"])
        default_trip = self.selected_trip_id if any(t["id"] == self.selected_trip_id for t in open_trips) else "none"
        trip_dd = ft.Dropdown(
            label="Add to trip",
            value=default_trip,
            border_radius=8,
            options=[ft.dropdown.Option(key="none", text="No specific trip")]
            + [ft.dropdown.Option(key=t["id"], text=f"{fmt_date(t['date'])} · {t['title']}") for t in open_trips],
        )

        def on_product_select(_e):
            if product_dd.value and not (est_in.value or "").strip():
                last = self._product_stats(product_dd.value)["last_price"]
                if last:
                    est_in.value = fmt_qty(last)
            self.page.update()

        product_dd.on_select = on_product_select

        def save():
            product_dd.error_text = None
            qty_in.error_text = None
            ok = True
            if not product_dd.value:
                product_dd.error_text = "Choose a product"
                ok = False
            q = parse_number(qty_in.value)
            if q is None or q <= 0:
                qty_in.error_text = "Enter a quantity above 0"
                ok = False
            est_txt = (est_in.value or "").strip()
            est = parse_number(est_txt) if est_txt else 0.0
            if est is None:
                est_in.error_text = "Enter a valid price"
                ok = False
            if not ok:
                self.page.update()
                return False
            existing = next((i for i in self.data["shopping_items"] if i["product"] == product_dd.value), None)
            trip_id = None if trip_dd.value in (None, "none") else trip_dd.value
            chosen_unit = unit_dd.value or "unit(s)"
            brand_val = (brand_in.value or "").strip()
            if existing:
                existing["qty"] += q
                existing["unit"] = chosen_unit
                if brand_val:
                    existing["brand"] = brand_val
                if est:
                    existing["est_price"] = est
                if trip_id:
                    existing["trip_id"] = trip_id
            else:
                self.data["shopping_items"].append(
                    {
                        "id": new_id(),
                        "product": product_dd.value,
                        "brand": brand_val,
                        "qty": q,
                        "unit": chosen_unit,
                        "est_price": est,
                        "trip_id": trip_id,
                        "picked": False,
                        "by": self.user or "",
                    }
                )
            self._save_data()
            self._refresh_all()
            self._notify(f"Added {product_dd.value} to shopping list")

        self._show_form(
            "Add Product to Shop",
            [
                product_dd,
                brand_in,
                ft.Row(spacing=8, vertical_alignment=ft.CrossAxisAlignment.START, controls=[qty_in, unit_dd]),
                est_in,
                trip_dd,
            ],
            save,
            "Add to List",
            440,
        )

    def _toggle_trip_done(self, trip: dict, value: bool):
        trip["done"] = value
        self._save_data()
        self._refresh_all()

    def _select_trip(self, trip_id: str):
        self.selected_trip_id = None if self.selected_trip_id == trip_id else trip_id
        self._refresh_planner()
        self.page.update()

    def _delete_trip(self, trip: dict):
        def do():
            self.data["trips"] = [t for t in self.data["trips"] if t["id"] != trip["id"]]
            for item in self.data["shopping_items"]:
                if item.get("trip_id") == trip["id"]:
                    item["trip_id"] = None
            if self.selected_trip_id == trip["id"]:
                self.selected_trip_id = None
            self._save_data()
            self._refresh_all()
            self._notify("Trip deleted (its items stay on your list)")

        self._confirm(f"Delete the trip '{trip['title']}'? Its items will stay on your shopping list.", do)

    def _toggle_item_picked(self, item: dict, value: bool):
        item["picked"] = value
        self._save_data()
        self._refresh_planner()
        self.page.update()

    def _delete_item(self, item: dict):
        self.data["shopping_items"] = [i for i in self.data["shopping_items"] if i["id"] != item["id"]]
        self._save_data()
        self._refresh_planner()
        self.page.update()

    def _log_item_purchase(self, item: dict):
        self._open_purchase_dialog(
            product=item["product"],
            qty=item.get("qty"),
            unit=item.get("unit"),
            price=item.get("est_price") or None,
            from_item=item["id"],
        )

    def _add_suggestion(self, name: str):
        self.data["shopping_items"].append(
            {
                "id": new_id(), "product": name, "qty": 1, "est_price": 0,
                "trip_id": self.selected_trip_id, "picked": False, "by": self.user or "",
            }
        )
        self._save_data()
        self._refresh_planner()
        self.page.update()

    # ==================================================================
    # RENDERING
    # ==================================================================
    def _refresh_all(self):
        if not self.user:
            return
        text = f"{calendar.month_name[self.view_month]} {self.view_year}"
        for label in self.month_labels:
            label.value = text
        self._refresh_product_list()
        self._refresh_habits_panel()
        self._refresh_calendar()
        self._refresh_day_details()
        self._refresh_purchases()
        self._refresh_planner()
        self._refresh_prices()
        self._refresh_ad_slots()
        self._update_unread_dot()
        self._refresh_help_dots()
        self.page.update()

    # ---------- catalog ----------
    def _refresh_product_list(self):
        self.product_list.controls.clear()
        for prod in self.data["products"]:
            if self.category_filter != "All" and prod["category"] != self.category_filter:
                continue
            if self.search_query and self.search_query not in prod["name"].lower():
                continue

            name = prod["name"]
            is_selected = name == self.selected_product
            open_p = self._open_purchase(name)
            if open_p:
                days = (date.today() - parse_date(open_p["bought"])).days
                badge = ft.Container(
                    padding=ft.Padding.symmetric(horizontal=8, vertical=3),
                    border_radius=12,
                    bgcolor=ft.Colors.GREEN_100,
                    content=ft.Text(f"In use · {days}d", size=11, weight=ft.FontWeight.BOLD, color=ft.Colors.GREEN_900),
                )
            else:
                badge = ft.Text(prod.get("cadence", ""), size=11, color=ft.Colors.OUTLINE)

            stats = self._product_stats(name)
            sub = prod["category"]
            if stats["last_bought"]:
                sub += f" · last bought {fmt_date(stats['last_bought'])}"

            self.product_list.controls.append(
                ft.Container(
                    padding=ft.Padding.symmetric(horizontal=12, vertical=8),
                    border_radius=10,
                    bgcolor=ft.Colors.PRIMARY_CONTAINER if is_selected else ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(
                        2 if is_selected else 1,
                        ft.Colors.PRIMARY if is_selected else ft.Colors.OUTLINE_VARIANT,
                    ),
                    ink=True,
                    on_click=lambda _, n=name: self._select_product(n),
                    content=ft.Row(
                        alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                        controls=[
                            ft.Column(
                                spacing=2,
                                expand=True,
                                controls=[
                                    ft.Text(
                                        name,
                                        size=13,
                                        weight=ft.FontWeight.BOLD if is_selected else ft.FontWeight.W_500,
                                    ),
                                    ft.Text(sub, size=11, color=ft.Colors.OUTLINE),
                                ],
                            ),
                            badge,
                        ],
                    ),
                )
            )

    # ---------- habits ----------
    def _refresh_habits_panel(self):
        rec = self._current_month_rec()
        self.habit_day_chip.label = ft.Text(
            f"{calendar.month_abbr[self.view_month]} {self.selected_day:02d}", weight=ft.FontWeight.BOLD
        )
        self.habits_column.controls.clear()
        for h_name in self.data["habits"]:
            checked = self.selected_day in rec["habit_days"].get(h_name, [])
            self.habits_column.controls.append(
                ft.Checkbox(
                    label=h_name,
                    value=checked,
                    on_change=lambda e, name=h_name: self._toggle_habit_for_day(name, bool(e.control.value)),
                )
            )
        total_checks = sum(len(days) for days in rec["habit_days"].values())
        possible = len(self.data["habits"]) * self._max_day_in_month(self.view_year, self.view_month)
        ratio = (total_checks / possible) if possible else 0
        self.habit_progress_bar.value = ratio
        self.habit_score_text.value = f"Monthly habit check-ins: {total_checks} / {possible} ({ratio * 100:.0f}%)"

    # ---------- calendar ----------
    def _month_events(self):
        vy, vm = self.view_year, self.view_month
        bought: dict[int, list[dict]] = {}
        depleted: dict[int, list[dict]] = {}
        trips: dict[int, list[dict]] = {}
        for p in self.data["purchases"]:
            b = parse_date(p.get("bought", ""))
            if b and (b.year, b.month) == (vy, vm):
                bought.setdefault(b.day, []).append(p)
            d = parse_date(self._depleted_of(p))
            if d and (d.year, d.month) == (vy, vm):
                depleted.setdefault(d.day, []).append(p)
        for t in self.data["trips"]:
            d = parse_date(t.get("date", ""))
            if d and (d.year, d.month) == (vy, vm):
                trips.setdefault(d.day, []).append(t)
        return bought, depleted, trips

    @staticmethod
    def _mini_badge(icon, count: int, color) -> ft.Control:
        return ft.Row(
            spacing=1,
            tight=True,
            controls=[
                ft.Icon(icon, size=11, color=color),
                ft.Text(str(count), size=10, weight=ft.FontWeight.BOLD, color=color),
            ],
        )

    @staticmethod
    def _dot(color) -> ft.Control:
        return ft.Container(width=7, height=7, border_radius=4, bgcolor=color)

    def _refresh_calendar(self):
        c = self.compact
        self.calendar_grid.controls.clear()
        bought, depleted, trips = self._month_events()
        today = date.today()

        sel = self.selected_product
        sel_days = set()
        if sel:
            sel_days = {d for d, ps in bought.items() if any(p["product"] == sel for p in ps)}
            sel_days |= {d for d, ps in depleted.items() if any(p["product"] == sel for p in ps)}

        for week in calendar.monthcalendar(self.view_year, self.view_month):
            row_cells = []
            for day_num in week:
                if day_num == 0:
                    row_cells.append(
                        ft.Container(
                            expand=1,
                            height=42 if c else 54,
                            border_radius=8 if c else 10,
                            bgcolor=ft.Colors.SURFACE_CONTAINER_LOWEST,
                        )
                    )
                    continue

                is_selected_day = day_num == self.selected_day
                is_today = date(self.view_year, self.view_month, day_num) == today
                has_events = day_num in bought or day_num in depleted or day_num in trips
                is_prod_day = day_num in sel_days

                if is_prod_day:
                    bg_color = ft.Colors.ERROR_CONTAINER
                elif has_events:
                    bg_color = ft.Colors.SURFACE_CONTAINER_HIGHEST
                else:
                    bg_color = ft.Colors.SURFACE_CONTAINER_LOW

                if is_selected_day:
                    pill_bg, num_color, border_color = APPLE_BLUE, ft.Colors.WHITE, APPLE_BLUE
                elif is_today:
                    pill_bg, num_color, border_color = APPLE_RED, ft.Colors.WHITE, APPLE_RED
                elif is_prod_day:
                    pill_bg, num_color, border_color = ft.Colors.ERROR, ft.Colors.WHITE, ft.Colors.ERROR
                else:
                    pill_bg, num_color, border_color = ft.Colors.TRANSPARENT, ft.Colors.ON_SURFACE, ft.Colors.OUTLINE_VARIANT

                def _event_pill(icon, count: int, color) -> ft.Control:
                    return ft.Container(
                        padding=ft.Padding.symmetric(horizontal=5, vertical=1),
                        border_radius=10,
                        bgcolor=ft.Colors.SURFACE,
                        content=self._mini_badge(icon, count, color),
                    )

                if c:
                    marks = []
                    if day_num in bought:
                        marks.append(self._dot(APPLE_GREEN))
                    if day_num in depleted:
                        marks.append(self._dot(APPLE_RED))
                    if day_num in trips:
                        marks.append(self._dot(APPLE_BLUE))
                    lower = ft.Row(spacing=3, controls=marks)
                else:
                    badges = []
                    if day_num in bought:
                        badges.append(_event_pill(ft.Icons.SHOPPING_CART, len(bought[day_num]), APPLE_GREEN))
                    if day_num in depleted:
                        badges.append(_event_pill(ft.Icons.REMOVE_SHOPPING_CART, len(depleted[day_num]), APPLE_RED))
                    if day_num in trips:
                        badges.append(_event_pill(ft.Icons.EVENT, len(trips[day_num]), APPLE_BLUE))
                    lower = ft.Row(spacing=3, run_spacing=2, wrap=True, alignment=ft.MainAxisAlignment.START,
                                   vertical_alignment=ft.CrossAxisAlignment.CENTER, controls=badges)

                star = (
                    ft.Icon(ft.Icons.STAR_ROUNDED, size=12 if c else 14, color=APPLE_RED)
                    if is_prod_day
                    else ft.Container(width=12 if c else 14, height=12 if c else 14)
                )
                row_cells.append(
                    ft.Container(
                        expand=1,
                        height=42 if c else 56,
                        padding=ft.Padding.symmetric(horizontal=3 if c else 7, vertical=3 if c else 6),
                        border_radius=10 if c else 14,
                        bgcolor=bg_color,
                        alignment=ft.Alignment.TOP_LEFT,
                        border=ft.Border.all(2 if (is_selected_day or is_today) else 0.8, border_color),
                        ink=True,
                        on_click=lambda _, d=day_num: self._select_day(d),
                        content=ft.Column(
                            spacing=1 if c else 3,
                            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                            horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                            expand=True,
                            controls=[
                                ft.Row(
                                    alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                                    vertical_alignment=ft.CrossAxisAlignment.CENTER,
                                    controls=[
                                        ft.Container(
                                            width=26 if not c else 20, height=26 if not c else 20,
                                            alignment=ft.Alignment.CENTER,
                                            border_radius=13 if not c else 10,
                                            bgcolor=pill_bg,
                                            content=ft.Text(f"{day_num:02d}", size=11 if c else 12,
                                                            weight=ft.FontWeight.BOLD, color=num_color),
                                        ),
                                        star,
                                    ],
                                ),
                                ft.Container(
                                    expand=True,
                                    alignment=ft.Alignment.BOTTOM_LEFT,
                                    content=lower,
                                ),
                            ],
                        ),
                    )
                )

            if c:
                self.calendar_grid.controls.append(ft.Row(spacing=3, controls=row_cells))
            else:
                self.calendar_grid.controls.append(ft.Row(spacing=6, controls=row_cells))

    # ---------- day summary ----------
    def _detail_row(self, icon, color, text, bold=False) -> ft.Control:
        return ft.Row(
            spacing=8,
            vertical_alignment=ft.CrossAxisAlignment.START,
            controls=[
                ft.Icon(icon, size=18, color=color),
                ft.Text(text, size=13, expand=True, weight=ft.FontWeight.W_600 if bold else ft.FontWeight.W_400),
            ],
        )

    def _refresh_day_details(self):
        rec = self._current_month_rec()
        iso = self._selected_date().isoformat()

        # This summary reads only the signed-in account's private dataset.
        purchases_all = self.data.get("purchases", [])
        total_all = sum((p.get("qty") or 0) * (p.get("unit_price") or 0) for p in purchases_all)
        month_total = 0
        for purchase in purchases_all:
            bought_date = parse_date(purchase.get("bought", ""))
            if bought_date and bought_date.year == self.view_year and bought_date.month == self.view_month:
                month_total += (purchase.get("qty") or 0) * (purchase.get("unit_price") or 0)
        if hasattr(self, "summary_total_spent"):
            self.summary_total_spent.value = fmt_money(total_all)
            self.summary_month_spent.value = fmt_money(month_total)
            self.summary_purchase_count.value = str(len(purchases_all))
            self.summary_trip_count.value = str(len(self.data.get("trips", [])))

        bought_today = [p for p in self.data["purchases"] if p.get("bought") == iso]
        depleted_today = [p for p in self.data["purchases"] if self._depleted_of(p) == iso]
        trips_today = [t for t in self.data["trips"] if t.get("date") == iso]
        day_habits = [h for h, days in rec["habit_days"].items() if self.selected_day in days]

        self.detail_title.value = f"Summary — {calendar.month_name[self.view_month]} {self.selected_day}, {self.view_year}"
        body = self.detail_body.controls
        body.clear()

        if bought_today:
            lines = ", ".join(
                f"{p['product']} (x{fmt_qty(p['qty'])} @ {fmt_money(p['unit_price'])})"
                + (f" by {p['by']}" if p.get("by") else "")
                for p in bought_today
            )
            spent = sum(p["qty"] * p["unit_price"] for p in bought_today)
            body.append(self._detail_row(ft.Icons.SHOPPING_CART, ft.Colors.GREEN_700, f"Bought: {lines} — total {fmt_money(spent)}"))
        else:
            body.append(self._detail_row(ft.Icons.SHOPPING_CART_OUTLINED, ft.Colors.OUTLINE, "Bought: nothing recorded"))

        body.append(
            self._detail_row(
                ft.Icons.REMOVE_SHOPPING_CART,
                BRAND_RED if depleted_today else ft.Colors.OUTLINE,
                "Depleted: " + (", ".join(p["product"] for p in depleted_today) if depleted_today else "nothing recorded"),
            )
        )
        if trips_today:
            body.append(
                self._detail_row(
                    ft.Icons.EVENT,
                    BRAND_BLUE,
                    "Shopping trip: " + ", ".join(t["title"] + (" (done)" if t.get("done") else "") for t in trips_today),
                )
            )
        body.append(
            self._detail_row(
                ft.Icons.CHECK_CIRCLE_OUTLINE,
                BRAND_BLUE,
                f"Shopping habits completed: {len(day_habits)} of {len(self.data['habits'])}",
            )
        )
        if self.selected_product:
            name = self.selected_product
            st = self._product_stats(name)
            parts = [f"{name}: {st['count']} purchase(s) logged"]
            if st["avg_life"] is not None:
                parts.append(f"lasts ~{st['avg_life']:.1f} days on average")
            if st["avg_price"] is not None:
                parts.append(f"average price {fmt_money(st['avg_price'])}")
            open_p = self._open_purchase(name)
            if open_p:
                parts.append(f"currently in use since {fmt_date(open_p['bought'])}")
            body.append(self._detail_row(ft.Icons.TIMELINE, ft.Colors.PRIMARY, " · ".join(parts), bold=True))

    # ---------- purchases ----------
    def _filtered_purchases(self) -> list[dict]:
        out = []
        for p in self.data["purchases"]:
            if self.log_search and self.log_search not in p["product"].lower() \
                    and self.log_search not in (p.get("store", "") or "").lower():
                continue
            if self.log_period == "Viewed month only":
                dates = [parse_date(p.get("bought", "")), parse_date(self._depleted_of(p))]
                if not any(d and (d.year, d.month) == (self.view_year, self.view_month) for d in dates):
                    continue
            out.append(p)
        return sorted(out, key=lambda p: (p.get("bought") or p.get("depleted") or ""), reverse=True)

    def _purchase_actions(self, p: dict, can_deplete: bool, width: int | None) -> ft.Control:
        pad = ft.ButtonStyle(padding=ft.Padding.all(4)) if self.compact else None
        sz = 17 if self.compact else 18
        return ft.Row(
            spacing=0,
            tight=self.compact,
            width=width,
            alignment=ft.MainAxisAlignment.END,
            controls=[
                ft.IconButton(
                    icon=ft.Icons.REMOVE_SHOPPING_CART,
                    icon_size=sz,
                    style=pad,
                    tooltip="Mark depleted",
                    icon_color=BRAND_RED,
                    visible=can_deplete,
                    on_click=lambda _, pp=p: self._open_depleted_dialog(pp),
                ),
                ft.IconButton(
                    icon=ft.Icons.EDIT_OUTLINED,
                    icon_size=sz,
                    style=pad,
                    tooltip="Edit",
                    on_click=lambda _, pp=p: self._open_purchase_dialog(purchase=pp),
                ),
                ft.IconButton(
                    icon=ft.Icons.DELETE_OUTLINE,
                    icon_size=sz,
                    style=pad,
                    tooltip="Delete",
                    on_click=lambda _, pp=p: self._delete_purchase(pp),
                ),
            ],
        )

    def _refresh_purchases(self):
        rows = self._filtered_purchases()
        self.log_list.controls.clear()

        total_spent = sum((p.get("qty") or 0) * (p.get("unit_price") or 0) for p in rows)
        lifes = [x for x in (self._lifespan(p) for p in rows) if x is not None and x >= 0]
        avg_life = f"{sum(lifes) / len(lifes):.1f} days" if lifes else "—"
        self.log_summary.value = (
            f"{len(rows)} purchase(s)  ·  Spent: {fmt_money(total_spent)}  ·  Avg time to deplete: {avg_life}"
        )

        if not rows:
            self.log_list.controls.append(
                ft.Container(
                    padding=24,
                    content=ft.Text(
                        "No purchases yet. Tap “Record” to log what you bought, how much it cost, and when it ran out.",
                        color=ft.Colors.OUTLINE,
                    ),
                )
            )
            return

        today = date.today()
        for p in rows:
            b = parse_date(p.get("bought", ""))
            d = parse_date(self._depleted_of(p))
            tracked = self._tracks_depletion(p["product"])
            qty = p.get("qty") or 0
            unit_lbl = p.get("unit") or ""
            qty_txt = (f"{fmt_qty(qty)} {unit_lbl}".strip() if unit_lbl and unit_lbl != "unit(s)" else fmt_qty(qty)) if qty else "—"
            price = p.get("unit_price") or 0
            life = self._lifespan(p)
            if not tracked:
                life_txt = "—"
            elif life is not None:
                life_txt = f"{life} days"
            elif b:
                life_txt = f"In use ({(today - b).days} d)"
            else:
                life_txt = "—"
            sub = " · ".join(x for x in [p.get("brand", ""), p.get("store", ""), p.get("note", ""), f"by {p['by']}" if p.get("by") else ""] if x)

            if self.compact:
                status_txt = (
                    f"Depleted {fmt_date(p['depleted'])}  ·  lasted {life_txt}"
                    if d
                    else f"Not depleted yet · {life_txt}"
                )
                meta_col = ft.Column(
                    spacing=1,
                    expand=True,
                    controls=[
                        ft.Text(
                            status_txt,
                            size=12,
                            color=BRAND_RED if d else ft.Colors.GREEN_800,
                            visible=tracked,
                        ),
                        ft.Text(sub, size=11, color=ft.Colors.OUTLINE, visible=bool(sub)),
                    ],
                )
                self.log_list.controls.append(
                    ft.Container(
                        padding=ft.Padding.symmetric(horizontal=10, vertical=7),
                        border_radius=10,
                        bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                        border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                        content=ft.Column(
                            spacing=2,
                            controls=[
                                ft.Row(
                                    alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                                    controls=[
                                        ft.Text(p["product"], size=14, weight=ft.FontWeight.BOLD, expand=True),
                                        ft.Text(
                                            fmt_money(qty * price) if qty and price else "—",
                                            size=14,
                                            weight=ft.FontWeight.BOLD,
                                        ),
                                    ],
                                ),
                                ft.Text(
                                    f"Bought {fmt_date(p.get('bought', ''))}"
                                    + (f"  ·  {qty_txt} × {fmt_money(price)}" if qty and price else ""),
                                    size=12,
                                ),
                                ft.Row(
                                    spacing=4,
                                    vertical_alignment=ft.CrossAxisAlignment.CENTER,
                                    controls=[meta_col, self._purchase_actions(p, bool(tracked and b and not d), None)],
                                ),
                            ],
                        ),
                    )
                )
                continue

            product_col = ft.Column(
                spacing=1,
                expand=4,
                controls=[
                    ft.Text(p["product"], size=13, weight=ft.FontWeight.W_600),
                    ft.Text(sub, size=11, color=ft.Colors.OUTLINE),
                ],
            )
            self.log_list.controls.append(
                ft.Container(
                    padding=ft.Padding.symmetric(horizontal=12, vertical=6),
                    border_radius=10,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Row(
                        spacing=12,
                        vertical_alignment=ft.CrossAxisAlignment.CENTER,
                        controls=[
                            product_col,
                            self._cell(fmt_date(p.get("bought", "")), 2),
                            self._cell(qty_txt, 1, align=ft.TextAlign.RIGHT),
                            self._cell(fmt_money(price) if price else "—", 2, align=ft.TextAlign.RIGHT),
                            self._cell(fmt_money(qty * price) if qty and price else "—", 2, align=ft.TextAlign.RIGHT),
                            self._cell(
                                fmt_date(p["depleted"]) if d else ("Not yet" if tracked else "N/A"), 2,
                                color=BRAND_RED if d else ft.Colors.OUTLINE,
                            ),
                            self._cell(life_txt, 2, color=ft.Colors.GREEN_800 if (tracked and b and not d) else None),
                            self._purchase_actions(p, bool(tracked and b and not d), 130),
                        ],
                    ),
                )
            )

    # ---------- planner ----------
    def _refresh_planner(self):
        today = date.today()
        trips = sorted(self.data["trips"], key=lambda t: (t.get("done", False), t["date"]))
        trip_by_id = {t["id"]: t for t in self.data["trips"]}

        self.trip_list.controls.clear()
        if not trips:
            self.trip_list.controls.append(ft.Container(padding=16, content=ft.Text("No trips scheduled yet.", color=ft.Colors.OUTLINE)))
        for t in trips:
            d = parse_date(t["date"])
            n_items = sum(1 for i in self.data["shopping_items"] if i.get("trip_id") == t["id"])
            is_sel = t["id"] == self.selected_trip_id
            if t.get("done"):
                status, status_color = "Done", ft.Colors.GREEN_700
            elif d and d < today:
                status, status_color = "Overdue", BRAND_RED
            elif d == today:
                status, status_color = "Today", ft.Colors.ORANGE_800
            else:
                status, status_color = f"In {(d - today).days if d else 0} day(s)", BLUE_TEXT

            meta = f"{fmt_date(t['date'])} · {n_items} item(s)"
            if t.get("notes"):
                meta += f" · {t['notes']}"
            if t.get("by"):
                meta += f" · by {t['by']}"
            self.trip_list.controls.append(
                ft.Container(
                    padding=ft.Padding.symmetric(horizontal=10, vertical=8),
                    border_radius=10,
                    bgcolor=ft.Colors.PRIMARY_CONTAINER if is_sel else ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(2 if is_sel else 1, ft.Colors.PRIMARY if is_sel else ft.Colors.OUTLINE_VARIANT),
                    ink=True,
                    on_click=lambda _, tid=t["id"]: self._select_trip(tid),
                    content=ft.Row(
                        vertical_alignment=ft.CrossAxisAlignment.CENTER,
                        controls=[
                            ft.Checkbox(
                                value=bool(t.get("done")),
                                tooltip="Mark trip as done",
                                on_change=lambda e, tt=t: self._toggle_trip_done(tt, bool(e.control.value)),
                            ),
                            ft.Column(
                                spacing=2,
                                expand=True,
                                controls=[
                                    ft.Text(
                                        t["title"],
                                        size=13,
                                        weight=ft.FontWeight.W_600,
                                        style=ft.TextStyle(decoration=ft.TextDecoration.LINE_THROUGH if t.get("done") else None),
                                    ),
                                    ft.Text(meta, size=11, color=ft.Colors.OUTLINE),
                                    ft.Text(status, size=11, weight=ft.FontWeight.BOLD, color=status_color),
                                ],
                            ),
                            ft.IconButton(
                                icon=ft.Icons.DELETE_OUTLINE,
                                icon_size=18,
                                tooltip="Delete trip",
                                on_click=lambda _, tt=t: self._delete_trip(tt),
                            ),
                        ],
                    ),
                )
            )

        items = self.data["shopping_items"]
        if self.selected_trip_id and self.selected_trip_id in trip_by_id:
            t = trip_by_id[self.selected_trip_id]
            items = [i for i in items if i.get("trip_id") == self.selected_trip_id]
            self.items_filter_text.value = f"Showing items for: {t['title']} ({fmt_date(t['date'])})"
        else:
            self.selected_trip_id = None
            self.items_filter_text.value = "Showing all items"

        est_total = sum((i.get("qty") or 0) * (i.get("est_price") or 0) for i in items)
        self.items_title.value = f"Products to Shop ({len(items)})" + (f" · est. {fmt_money(est_total)}" if est_total else "")

        self.items_list.controls.clear()
        if not items:
            self.items_list.controls.append(ft.Container(padding=16, content=ft.Text("Nothing on the list. Tap “Add”.", color=ft.Colors.OUTLINE)))
        for i in sorted(items, key=lambda x: (x.get("picked", False), self._category_of(x["product"]), x["product"])):
            trip = trip_by_id.get(i.get("trip_id"))
            sub_parts = [self._category_of(i["product"])]
            if i.get("brand"):
                sub_parts.append(i["brand"])
            if i.get("est_price"):
                sub_parts.append(f"est. {fmt_money(i['est_price'])} each")
            if trip:
                sub_parts.append(f"trip: {fmt_date(trip['date'])}")
            if i.get("by"):
                sub_parts.append(f"added by {i['by']}")
            item_pad = ft.ButtonStyle(padding=ft.Padding.all(4)) if self.compact else None
            self.items_list.controls.append(
                ft.Container(
                    padding=ft.Padding.symmetric(horizontal=8 if self.compact else 10, vertical=5 if self.compact else 6),
                    border_radius=10,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Row(
                        spacing=4 if self.compact else 8,
                        vertical_alignment=ft.CrossAxisAlignment.CENTER,
                        controls=[
                            ft.Checkbox(
                                value=bool(i.get("picked")),
                                tooltip="Got it / in the cart",
                                on_change=lambda e, ii=i: self._toggle_item_picked(ii, bool(e.control.value)),
                            ),
                            ft.Column(
                                spacing=1,
                                expand=True,
                                controls=[
                                    ft.Text(
                                        f"{i['product']}  ×{fmt_qty(i['qty'])}"
                                        + (f" {i['unit']}" if i.get("unit") and i["unit"] != "unit(s)" else ""),
                                        size=13,
                                        weight=ft.FontWeight.W_600,
                                        style=ft.TextStyle(decoration=ft.TextDecoration.LINE_THROUGH if i.get("picked") else None),
                                    ),
                                    ft.Text(" · ".join(x for x in sub_parts if x), size=11, color=ft.Colors.OUTLINE),
                                ],
                            ),
                            ft.IconButton(
                                icon=ft.Icons.ADD_SHOPPING_CART,
                                icon_size=17 if self.compact else 18,
                                style=item_pad,
                                icon_color=ft.Colors.GREEN_700,
                                tooltip="Bought it — log purchase",
                                on_click=lambda _, ii=i: self._log_item_purchase(ii),
                            ),
                            ft.IconButton(
                                icon=ft.Icons.CLOSE,
                                icon_size=17 if self.compact else 18,
                                style=item_pad,
                                tooltip="Remove from list",
                                on_click=lambda _, ii=i: self._delete_item(ii),
                            ),
                        ],
                    ),
                )
            )

        self.suggest_list.controls.clear()
        suggestions = self._restock_suggestions()
        if not suggestions:
            self.suggest_list.controls.append(
                ft.Container(
                    padding=12,
                    content=ft.Text(
                        "No suggestions right now. They appear once you log purchases and depletion dates.",
                        size=12,
                        color=ft.Colors.OUTLINE,
                    ),
                )
            )
        for due, name, reason in suggestions:
            delta = (due - today).days
            when = "due now" if delta == 0 else (f"overdue by {-delta} day(s)" if delta < 0 else f"due in {delta} day(s)")
            self.suggest_list.controls.append(
                ft.Container(
                    padding=ft.Padding.symmetric(horizontal=10, vertical=6),
                    border_radius=10,
                    bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Row(
                        vertical_alignment=ft.CrossAxisAlignment.CENTER,
                        controls=[
                            ft.Column(
                                spacing=1,
                                expand=True,
                                controls=[
                                    ft.Text(name, size=13, weight=ft.FontWeight.W_600),
                                    ft.Text(f"{reason} · {when}", size=11, color=ft.Colors.OUTLINE),
                                ],
                            ),
                            ft.TextButton("Add", icon=ft.Icons.ADD, on_click=lambda _, n=name: self._add_suggestion(n)),
                        ],
                    ),
                )
            )


# ----------------------------------------------------------------------
# ENTRY POINT
# ----------------------------------------------------------------------
def show_storage_error(page: ft.Page, exc: Exception):
    page.clean()
    page.add(ft.Container(padding=24, content=ft.Column(tight=True, controls=[
        ft.Text("The app can't reach its data", size=20, weight=ft.FontWeight.BOLD),
        ft.Text(str(exc)),
        ft.Text("Reload the page to try again.", color=ft.Colors.OUTLINE),
    ])))
    page.update()


async def main(page: ft.Page):
    try:
        get_store()
    except StorageError as exc:
        show_storage_error(page, exc)
        return
    app = HouseholdApp(page)
    await app.start()


if __name__ == "__main__":
    import webbrowser

    host = os.environ.get("HOUSEHOLD_HOST") or "0.0.0.0"
    port = int(os.environ.get("HOUSEHOLD_PORT", "8550"))
    get_store()  # load data + accounts once, before anyone connects
    print("=" * 60)
    print(" Household Tracker is starting")
    print(f"  On this computer : http://localhost:{port}")
    print(f"  On your phone    : {lan_address(port)}   (same Wi-Fi)")
    print(f"  Data folder      : {APP_DIR}")
    print("=" * 60)

    # Stop Flet opening its own browser page, then open the localhost one.
    os.environ["FLET_FORCE_WEB_SERVER"] = "true"
    opener = threading.Timer(3, webbrowser.open, args=[f"http://localhost:{port}"])
    opener.daemon = True
    opener.start()

    ft.run(
        main,
        view=ft.AppView.WEB_BROWSER,
        host=host,
        port=port,
        no_cdn=True,
        assets_dir="assets",
    )