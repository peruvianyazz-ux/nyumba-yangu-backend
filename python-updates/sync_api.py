"""
Web addresses (API) for the Android and Windows apps.
Supports per-household revision (`rev`) short-circuiting and "Z:" zlib+base64 payload compression.
"""

import asyncio
import hashlib
import json
import logging
import time

from fastapi import Request
from fastapi.responses import Response
from fastapi.routing import APIRoute

import account_service
import admin_service
import cloud_storage as C
import messaging
import sync_core
import sync_service
from account_service import AccountError
from cloud_storage import MARK_KEY, MARK_PREFIX, RATE_KEY_PREFIX, StorageError
from sync_service import SyncError

MAX_BODY_BYTES = 4_000_000
MAX_USERNAME_LEN = 64
MAX_PASSWORD_LEN = 200
WINDOW_SECONDS = 300
USER_LIMIT = 5
IP_LIMIT = 30
SIGNUP_IP_LIMIT = 10
WRONG_LOGIN = "Wrong username or password."

log = logging.getLogger("household.sync_api")


def _store():
    from household_app import get_store
    return get_store()


class RateLimiter:
    def __init__(self, remote=None):
        self.remote = remote
        self._memory: dict[str, tuple[int, float]] = {}

    def blocked(self, checks) -> int:
        if self.remote:
            counts = self.remote.get_many([RATE_KEY_PREFIX + key for key, _ in checks])
            for (key, limit), count in zip(checks, counts):
                if count is not None and int(count) >= limit:
                    return self.remote.seconds_left(RATE_KEY_PREFIX + key) or WINDOW_SECONDS
            return 0
        now = time.time()
        for key, limit in checks:
            count, expires = self._memory.get(key, (0, 0.0))
            if expires > now and count >= limit:
                return max(1, int(expires - now))
        return 0

    def record_failure(self, keys):
        for key in keys:
            if self.remote:
                self.remote.count_failure(RATE_KEY_PREFIX + key, WINDOW_SECONDS)
            else:
                count, expires = self._memory.get(key, (0, 0.0))
                if expires <= time.time():
                    count, expires = 0, time.time() + WINDOW_SECONDS
                self._memory[key] = (count + 1, expires)

    def clear(self, key):
        if self.remote:
            self.remote.delete(RATE_KEY_PREFIX + key)
        else:
            self._memory.pop(key, None)


def _limiter(store) -> RateLimiter:
    if getattr(store, "_rate_limiter", None) is None:
        store._rate_limiter = RateLimiter(store.remote)
    return store._rate_limiter


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:32]


def _client_ip(request) -> str:
    forwarded = (request.headers.get("x-real-ip")
                 or (request.headers.get("x-forwarded-for") or "").split(",")[0].strip())
    return forwarded or (request.client.host if request.client else "unknown")


def _reply(status: int, body: dict, headers: dict | None = None) -> Response:
    payload = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    return Response(
        content=payload,
        status_code=status,
        media_type="application/json",
        headers={"Cache-Control": "no-store", **(headers or {})},
    )


async def _read_json(request) -> dict:
    declared = request.headers.get("content-length")
    if declared and declared.isdecimal() and int(declared) > MAX_BODY_BYTES:
        raise SyncError(413, "Request too large")
    raw = await request.body()
    if len(raw) > MAX_BODY_BYTES:
        raise SyncError(413, "Request too large")
    try:
        body = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise SyncError(400, "Request is not valid JSON")
    if not isinstance(body, dict):
        raise SyncError(400, "Request must be a JSON object")
    return body


def _bearer(request) -> str:
    header = request.headers.get("authorization") or ""
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise SyncError(401, "Please sign in again")
    return token.strip()


def api(handler):
    async def wrapper(request: Request):
        try:
            return await handler(request)
        except (SyncError, AccountError) as exc:
            retry = getattr(exc, "retry_after", None)
            headers = {"Retry-After": str(retry)} if retry else None
            body = {"error": str(exc)}
            if getattr(exc, "code", None):
                body["code"] = exc.code
            if retry:
                body["retry_after"] = retry
            return _reply(exc.status, body, headers)
        except StorageError as exc:
            log.warning("storage problem: %s", exc)
            return _reply(503, {"error": "Online storage is unavailable. Please try again."})
        except Exception:
            log.exception("unexpected error in %s", handler.__name__)
            return _reply(500, {"error": "Something went wrong. Please try again."})
    wrapper.__name__ = handler.__name__
    return wrapper


@api
async def ping(request):
    return _reply(200, {"ok": True})


def _credential_fields(body: dict) -> tuple[str, str]:
    username, password = body.get("username"), body.get("password")
    if (not isinstance(username, str) or not isinstance(password, str)
            or not 1 <= len(username.strip()) <= MAX_USERNAME_LEN
            or not 1 <= len(password) <= MAX_PASSWORD_LEN):
        raise SyncError(400, "Enter a username and password")
    return username, password


async def _gate(request, username: str):
    store = await asyncio.to_thread(_store)
    limiter = _limiter(store)
    user_key = "u:" + _digest(username.strip().casefold())
    ip_key = "i:" + _digest(_client_ip(request))
    wait = await asyncio.to_thread(limiter.blocked, [(user_key, USER_LIMIT), (ip_key, IP_LIMIT)])
    if wait:
        error = SyncError(429, f"Too many wrong attempts. Try again in about {wait // 60 + 1} min.")
        error.retry_after = wait
        raise error
    return store, limiter, user_key, ip_key


@api
async def sign_in(request):
    body = await _read_json(request)
    username, password = _credential_fields(body)
    store, limiter, user_key, ip_key = await _gate(request, username)
    try:
        result = await asyncio.to_thread(sync_service.sign_in, store, username, password)
    except SyncError as exc:
        if str(exc) == WRONG_LOGIN:
            await asyncio.to_thread(limiter.record_failure, [user_key, ip_key])
        raise
    await asyncio.to_thread(limiter.clear, user_key)
    return _reply(200, result)


async def _checked_user(request, body: dict):
    username, password = _credential_fields(body)
    store, limiter, user_key, ip_key = await _gate(request, username)
    user, error = await asyncio.to_thread(lambda: store.verify(username, password, allow_pending=True))
    if not user:
        if error == WRONG_LOGIN:
            await asyncio.to_thread(limiter.record_failure, [user_key, ip_key])
        raise SyncError(401, error)
    await asyncio.to_thread(limiter.clear, user_key)
    return store, user


def _text(body: dict, name: str, limit: int = 254) -> str:
    value = body.get(name)
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit:
        raise SyncError(400, f"Missing or invalid {name}")
    return value


@api
async def signup(request):
    body = await _read_json(request)
    if body.get("accepted_terms") is False:
        raise SyncError(400, "Please accept the Terms of Service and Privacy Policy")
    username, email, password = _text(body, "username", MAX_USERNAME_LEN), _text(body, "email"), _text(body, "password", MAX_PASSWORD_LEN)
    store = await asyncio.to_thread(_store)
    limiter = _limiter(store)
    ip_key = "s:" + _digest(_client_ip(request))
    wait = await asyncio.to_thread(limiter.blocked, [(ip_key, SIGNUP_IP_LIMIT)])
    if wait:
        error = SyncError(429, f"Too many sign-up attempts. Try again in about {wait // 60 + 1} min.")
        error.retry_after = wait
        raise error
    await asyncio.to_thread(limiter.record_failure, [ip_key])
    return _reply(200, await asyncio.to_thread(account_service.start_signup, store, username, email, password))


@api
async def set_email(request):
    body = await _read_json(request)
    store, user = await _checked_user(request, body)
    email = _text(body, "email")
    return _reply(200, await asyncio.to_thread(account_service.set_email, store, user, email))


@api
async def resend_code(request):
    store, user = await _checked_user(request, await _read_json(request))
    return _reply(200, await asyncio.to_thread(account_service.resend, store, user))


@api
async def verify_email(request):
    body = await _read_json(request)
    store, user = await _checked_user(request, body)
    code = _text(body, "code", 20)
    await asyncio.to_thread(account_service.confirm, store, user, code)
    user_now = await asyncio.to_thread(store.get_user, user["username"])
    name = user_now["username"]
    return _reply(200, {"token": await asyncio.to_thread(store.create_token, name), "username": name, "admin": bool(user_now.get("admin"))})


@api
async def forgot_password_start(request):
    body = await _read_json(request)
    identifier = _text(body, "identifier")
    store = await asyncio.to_thread(_store)
    limiter = _limiter(store)
    ip_key = "rp:" + _digest(_client_ip(request))
    wait = await asyncio.to_thread(limiter.blocked, [(ip_key, SIGNUP_IP_LIMIT)])
    if wait:
        error = SyncError(429, f"Too many reset attempts. Try again in about {wait // 60 + 1} min.")
        error.retry_after = wait
        raise error
    await asyncio.to_thread(limiter.record_failure, [ip_key])
    return _reply(200, await asyncio.to_thread(account_service.start_password_reset, store, identifier))


@api
async def forgot_password_confirm(request):
    body = await _read_json(request)
    identifier = _text(body, "identifier")
    code = _text(body, "code", 20)
    new_password = _text(body, "new_password", MAX_PASSWORD_LEN)
    store = await asyncio.to_thread(_store)
    return _reply(200, await asyncio.to_thread(account_service.confirm_password_reset, store, identifier, code, new_password))


async def _session(request):
    token = _bearer(request)
    body = await _read_json(request)
    store = await asyncio.to_thread(_store)
    user = await asyncio.to_thread(store.user_for_token, token)
    if not user or user.get("pending") or not user.get("approved", True):
        raise SyncError(401, "Please sign in again")
    return store, user, body


def _thread_arg(body: dict):
    thread = body.get("thread")
    if thread is not None and (not isinstance(thread, str) or len(thread) > 64):
        raise SyncError(400, "Invalid conversation")
    return thread


@api
async def rename(request):
    store, user, body = await _session(request)
    new = await asyncio.to_thread(account_service.change_username, store, user, _text(body, "new_username", 64))
    return _reply(200, {"username": new})


@api
async def delete_account(request):
    store, user, body = await _session(request)
    password = body.get("password")
    if not isinstance(password, str) or not password:
        raise SyncError(400, "Enter your current password to confirm account deletion")
    err = await asyncio.to_thread(store.delete_own_account, user["username"], password)
    if err:
        status = 401 if "wrong" in err.lower() or "password" in err.lower() else 400
        raise SyncError(status, err)
    return _reply(200, {"ok": True})


@api
async def messages_send(request):
    store, user, body = await _session(request)
    return _reply(200, await asyncio.to_thread(messaging.send, store, user, _thread_arg(body), body.get("messages")))


@api
async def messages_thread(request):
    store, user, body = await _session(request)
    return _reply(200, await asyncio.to_thread(messaging.thread, store, user, _thread_arg(body)))


@api
async def messages_read(request):
    store, user, body = await _session(request)
    return _reply(200, await asyncio.to_thread(messaging.mark_read, store, user, _thread_arg(body)))


@api
async def messages_threads(request):
    store, user, _body = await _session(request)
    return _reply(200, {"threads": await asyncio.to_thread(messaging.threads, store, user)})


@api
async def messages_mark(request):
    store, user, _body = await _session(request)
    key = MARK_KEY if user.get("admin") else MARK_PREFIX + user["uid"]
    return _reply(200, {"mark": await asyncio.to_thread(lambda: store.kv.get(key) or "0")})


@api
async def admin_accounts(request):
    store, user, _body = await _session(request)
    return _reply(200, {"accounts": await asyncio.to_thread(admin_service.accounts, store, user)})


@api
async def admin_account(request):
    store, user, body = await _session(request)
    return _reply(200, await asyncio.to_thread(admin_service.account, store, user, body.get("uid")))


def _market_reply(feed: dict, compressed: bool) -> Response:
    if feed.get("changed") is False:
        return _reply(200, feed)
    if compressed:
        return _reply(200, {
            "changed": True,
            "rev": feed["rev"],
            "prices_z": C.encode({"entries": feed["prices"]}),
            "ads_z": C.encode({"ads": feed["ads"]}),
        })
    return _reply(200, feed)


@api
async def market_prices_get(request):
    token = _bearer(request)
    store = await asyncio.to_thread(_store)
    user = await asyncio.to_thread(store.user_for_token, token)
    if not user or user.get("pending") or not user.get("approved", True):
        raise SyncError(401, "Please sign in again")
    rev_q = request.query_params.get("rev")
    client_rev = int(rev_q) if rev_q and rev_q.isdigit() else None
    compressed = request.query_params.get("compressed") in ("1", "true")
    feed = await asyncio.to_thread(store.market_feed, client_rev, False, user["uid"], user["username"])
    return _market_reply(feed, compressed)


@api
async def market_prices_post(request):
    store, user, body = await _session(request)
    if body.get("action") == "delete":
        price_id = _text(body, "id", 64)
        reason = str(body.get("reason") or "")
        res = await asyncio.to_thread(store.delete_market_price, user, price_id, reason)
        return _reply(200, {"ok": True, **res})
    if body.get("action") == "fetch" or ("product" not in body and "rev" in body):
        client_rev = body.get("rev")
        if not isinstance(client_rev, int) or isinstance(client_rev, bool):
            client_rev = None
        feed = await asyncio.to_thread(store.market_feed, client_rev, False, user["uid"], user["username"])
        return _market_reply(feed, bool(body.get("compressed")))
    res = await asyncio.to_thread(store.share_market_price, user, body)
    return _reply(200, {"ok": True, **res})


@api
async def market_prices_delete(request):
    store, user, body = await _session(request)
    price_id = _text(body, "id", 64)
    reason = str(body.get("reason") or "")
    res = await asyncio.to_thread(store.delete_market_price, user, price_id, reason)
    return _reply(200, {"ok": True, **res})


@api
async def market_prices_delete_id(request):
    token = _bearer(request)
    store = await asyncio.to_thread(_store)
    user = await asyncio.to_thread(store.user_for_token, token)
    if not user or user.get("pending") or not user.get("approved", True):
        raise SyncError(401, "Please sign in again")
    price_id = str(request.path_params.get("price_id") or "").strip()
    if not price_id:
        raise SyncError(400, "Missing price id")
    raw_body = await request.body()
    reason = ""
    if raw_body:
        try:
            parsed = json.loads(raw_body.decode("utf-8"))
            if isinstance(parsed, dict):
                reason = str(parsed.get("reason") or "")
        except (ValueError, UnicodeDecodeError):
            pass
    res = await asyncio.to_thread(store.delete_market_price, user, price_id, reason)
    return _reply(200, {"ok": True, **res})


@api
async def admin_ads_get(request):
    token = _bearer(request)
    store = await asyncio.to_thread(_store)
    user = await asyncio.to_thread(store.user_for_token, token)
    if not user or user.get("pending") or not user.get("approved", True):
        raise SyncError(401, "Please sign in again")
    return _reply(200, {"ads": await asyncio.to_thread(store.admin_list_ads, user)})


@api
async def admin_ads_post(request):
    store, user, body = await _session(request)
    action = body.get("action") or ("save" if "title" in body or "ad" in body else "list")
    if action == "list":
        return _reply(200, {"ads": await asyncio.to_thread(store.admin_list_ads, user)})
    if action == "save":
        ad_payload = body.get("ad") if isinstance(body.get("ad"), dict) else body
        ads, rev = await asyncio.to_thread(store.admin_save_ad, user, ad_payload)
        return _reply(200, {"ads": ads, "rev": rev})
    if action == "toggle":
        ads, rev = await asyncio.to_thread(store.admin_toggle_ad, user, str(body.get("id") or ""))
        return _reply(200, {"ads": ads, "rev": rev})
    if action == "delete":
        ads, rev = await asyncio.to_thread(store.admin_delete_ad, user, str(body.get("id") or ""))
        return _reply(200, {"ads": ads, "rev": rev})
    raise SyncError(400, "Unknown ads action")


@api
async def policies_get(request):
    store = await asyncio.to_thread(_store)
    policies = await asyncio.to_thread(store.policies)
    return _reply(200, {"policies": policies})


@api
async def admin_policies_get(request):
    token = _bearer(request)
    store = await asyncio.to_thread(_store)
    user = await asyncio.to_thread(store.user_for_token, token)
    if not user or user.get("pending") or not user.get("approved", True):
        raise SyncError(401, "Please sign in again")
    if not user.get("admin"):
        raise AccountError("Not allowed", 403)
    return _reply(200, {"policies": await asyncio.to_thread(store.policies)})


@api
async def admin_policies_post(request):
    store, user, body = await _session(request)
    if body.get("action") == "get" or (not body and not body.get("action")):
        if not user.get("admin"):
            raise AccountError("Not allowed", 403)
        return _reply(200, {"policies": await asyncio.to_thread(store.policies)})
    payload = body.get("policies") if isinstance(body.get("policies"), dict) else body
    saved = await asyncio.to_thread(store.admin_save_policies, user, payload)
    return _reply(200, {"policies": saved})


@api
async def doc_setup_pdf(request):
    import statement_pdf
    store = await asyncio.to_thread(_store)
    pol = await asyncio.to_thread(store.policies)
    pdf_bytes = await asyncio.to_thread(
        statement_pdf.build_text_pdf,
        "Maze (Nyumba Yangu) - User & Setup Guide",
        f"Latest Android Release: v{pol['latest_android_version']}  |  Support: {sync_core.SUPPORT_EMAIL} / {sync_core.SUPPORT_PHONE}",
        [
            ("Setup & Installation Guide", pol["setup_guide"]),
            ("Support & Advertising Contact",
             f"Email: {sync_core.SUPPORT_EMAIL}\nWhatsApp / Call / SMS: {sync_core.SUPPORT_PHONE}\nAndroid Portal: {pol['android_download_url']}"),
        ],
    )
    return Response(
        content=pdf_bytes,
        status_code=200,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="Maze_User_and_Setup_Guide.pdf"'},
    )


@api
async def doc_privacy_pdf(request):
    import statement_pdf
    store = await asyncio.to_thread(_store)
    pol = await asyncio.to_thread(store.policies)
    pdf_bytes = await asyncio.to_thread(
        statement_pdf.build_text_pdf,
        "Maze® (Nyumba Yangu) - Privacy & Advertising Policy",
        f"{sync_core.COMPANY_NAME}  |  {sync_core.COMPANY_ADDRESS}  |  {sync_core.SUPPORT_EMAIL}",
        [
            ("Privacy Policy (Kenya DPA 2019)", pol["privacy_policy"]),
            ("Advertising Policy", pol["ad_policy"]),
        ],
    )
    return Response(
        content=pdf_bytes,
        status_code=200,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="Maze_Privacy_Policy.pdf"'},
    )


@api
async def doc_terms_pdf(request):
    import statement_pdf
    store = await asyncio.to_thread(_store)
    pol = await asyncio.to_thread(store.policies)
    pdf_bytes = await asyncio.to_thread(
        statement_pdf.build_text_pdf,
        "Maze® (Nyumba Yangu) - Terms of Service & EULA",
        f"{sync_core.COMPANY_NAME}  |  {sync_core.COMPANY_ADDRESS}  |  {sync_core.SUPPORT_EMAIL}",
        [
            ("Terms of Service & End-User License Agreement", pol.get("terms_of_service", sync_core.DEFAULT_TERMS_OF_SERVICE)),
        ],
    )
    return Response(
        content=pdf_bytes,
        status_code=200,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="Maze_Terms_of_Service.pdf"'},
    )


@api
async def sync(request):
    token = _bearer(request)
    body = await _read_json(request)
    if "changes_z" in body and isinstance(body["changes_z"], str):
        try:
            changes = C.decode_any(body["changes_z"])
        except StorageError:
            raise SyncError(400, "Invalid compressed changes")
    elif "changes" in body:
        changes = body["changes"]
    else:
        raise SyncError(400, "Missing list of changes")

    store = await asyncio.to_thread(_store)
    client_rev = body.get("rev")
    client_pol_ts = body.get("policies_updated")
    if isinstance(changes, list) and not changes and isinstance(client_rev, int) and not isinstance(client_rev, bool):
        user = await asyncio.to_thread(store.user_for_token, token)
        if not user or user.get("pending") or not user.get("approved", True):
            raise SyncError(401, "Please sign in again")
        current_rev, policies = await asyncio.to_thread(store.sync_meta, user["username"])
        if current_rev == client_rev:
            out = {"changed": False, "rev": current_rev}
            if client_pol_ts is not None and policies.get("updated", "") != client_pol_ts:
                if body.get("compressed"):
                    out["policies_z"] = C.encode(policies)
                else:
                    out["policies"] = policies
            return _reply(200, out)

    result = await asyncio.to_thread(sync_service.sync, store, token, changes)
    user = await asyncio.to_thread(store.user_for_token, token)
    if user:
        current_rev, policies = await asyncio.to_thread(store.sync_meta, user["username"])
    else:
        current_rev, policies = 0, sync_core.default_policies()

    if body.get("compressed"):
        stripped = sync_core.strip_static_products(result["data"])
        return _reply(200, {
            "changed": True,
            "rev": current_rev,
            "data_z": C.encode(stripped),
            "policies_z": C.encode(policies),
            "conflicts": result["conflicts"],
        })
    return _reply(200, {
        "changed": True,
        "rev": current_rev,
        "data": result["data"],
        "policies": policies,
        "conflicts": result["conflicts"],
    })


@api
async def sign_out(request):
    token = _bearer(request)
    store = await asyncio.to_thread(_store)
    await asyncio.to_thread(store.revoke_token, token)
    return _reply(200, {"ok": True})


def routes() -> list[APIRoute]:
    return [
        APIRoute("/api/ping", ping, methods=["GET"]),
        APIRoute("/api/sign-in", sign_in, methods=["POST"]),
        APIRoute("/api/signup", signup, methods=["POST"]),
        APIRoute("/api/set-email", set_email, methods=["POST"]),
        APIRoute("/api/resend-code", resend_code, methods=["POST"]),
        APIRoute("/api/verify-email", verify_email, methods=["POST"]),
        APIRoute("/api/forgot-password/start", forgot_password_start, methods=["POST"]),
        APIRoute("/api/forgot-password/confirm", forgot_password_confirm, methods=["POST"]),
        APIRoute("/api/sync", sync, methods=["POST"]),
        APIRoute("/api/sign-out", sign_out, methods=["POST"]),
        APIRoute("/api/username", rename, methods=["POST"]),
        APIRoute("/api/account/delete", delete_account, methods=["POST"]),
        APIRoute("/api/messages/send", messages_send, methods=["POST"]),
        APIRoute("/api/messages/thread", messages_thread, methods=["POST"]),
        APIRoute("/api/messages/read", messages_read, methods=["POST"]),
        APIRoute("/api/messages/threads", messages_threads, methods=["POST"]),
        APIRoute("/api/messages/mark", messages_mark, methods=["POST"]),
        APIRoute("/api/admin/accounts", admin_accounts, methods=["POST"]),
        APIRoute("/api/admin/account", admin_account, methods=["POST"]),
        APIRoute("/api/market/prices", market_prices_get, methods=["GET"]),
        APIRoute("/api/market/prices", market_prices_post, methods=["POST"]),
        APIRoute("/api/market/prices/delete", market_prices_delete, methods=["POST"]),
        APIRoute("/api/market/prices/{price_id}", market_prices_delete_id, methods=["DELETE"]),
        APIRoute("/api/admin/ads", admin_ads_get, methods=["GET"]),
        APIRoute("/api/admin/ads", admin_ads_post, methods=["POST"]),
        APIRoute("/api/policies", policies_get, methods=["GET"]),
        APIRoute("/api/admin/policies", admin_policies_get, methods=["GET"]),
        APIRoute("/api/admin/policies", admin_policies_post, methods=["POST"]),
        APIRoute("/docs/Maze_User_and_Setup_Guide.pdf", doc_setup_pdf, methods=["GET"]),
        APIRoute("/docs/Maze_Privacy_Policy.pdf", doc_privacy_pdf, methods=["GET"]),
        APIRoute("/docs/Maze_Terms_of_Service.pdf", doc_terms_pdf, methods=["GET"]),
    ]
