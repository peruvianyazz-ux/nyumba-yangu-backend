"""
Email verification and username changes. No web or screen code, so the website and the
Android/Windows apps share it. Every function takes the Store as its first argument.

Flow for a new account:   start_signup -> (email with code) -> confirm
Flow for an old account:  set_email    -> (email with code) -> confirm
After `confirm` the person is signed in with just username + password from then on.
"""

import hashlib
import json
import re
import secrets

import mailer
from cloud_storage import CODE_KEY_PREFIX

CODE_TTL = 900            # a code works for 15 minutes
MAX_ATTEMPTS = 5          # wrong guesses per code
RESEND_COOLDOWN = 60      # seconds between emails
SENDS_PER_HOUR = 5
UNVERIFIED = "Verify your email to finish creating your account."
EMAIL_RE = re.compile(r"[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s.]{2,}")


class AccountError(Exception):
    def __init__(self, message: str, status: int = 400, code: str | None = None, retry_after: int | None = None):
        super().__init__(message)
        self.status, self.code, self.retry_after = status, code, retry_after


def normalize_email(text) -> str:
    email = str(text or "").strip().lower()
    if len(email) > 254 or not EMAIL_RE.fullmatch(email):
        raise AccountError("Enter a valid email address")
    return email


def mask(email: str) -> str:
    name, _, domain = email.partition("@")
    return f"{name[:1]}{'*' * max(1, len(name) - 1)}@{domain}"


def needs_email(user: dict) -> bool:
    """Old accounts must add and verify an email, but only once real emailing is switched on."""
    return mailer.mode() == "smtp" and not user.get("email_verified") and not user.get("pending")


def _keys(uid: str) -> tuple[str, str, str, str]:
    base = CODE_KEY_PREFIX + uid
    return base + ":code", base + ":tries", base + ":cool", base + ":sends"


def _hash(uid: str, email: str, code: str) -> str:
    return hashlib.sha256(f"{uid}:{email}:{code}".encode("utf-8")).hexdigest()


def issue_code(store, user: dict):
    """Email a fresh 6-digit code to the address waiting to be verified."""
    email = user.get("pending_email")
    if not email:
        raise AccountError("There is no email waiting to be verified")
    code_key, tries_key, cool_key, sends_key = _keys(user["uid"])
    kv = store.kv
    if kv.get(cool_key) is not None:
        wait = kv.seconds_left(cool_key) or RESEND_COOLDOWN
        raise AccountError(f"Please wait {wait} seconds before asking for another code.", 429, "cooldown", wait)
    if kv.count_failure(sends_key, 3600) > SENDS_PER_HOUR:
        raise AccountError("Too many codes requested. Try again in an hour.", 429, "too_many", 3600)
    code = f"{secrets.randbelow(10**6):06d}"
    kv.set_ex(code_key, json.dumps({"h": _hash(user["uid"], email, code)}), CODE_TTL)
    kv.set_ex(cool_key, "1", RESEND_COOLDOWN)
    kv.delete(tries_key)
    try:
        mailer.send_code(email, code, user["username"], CODE_TTL // 60)
    except mailer.MailError as exc:
        kv.delete(code_key)
        kv.delete(cool_key)
        raise AccountError(f"{exc}. Please try again in a moment.", 503, "mail_failed")


def start_signup(store, username: str, email: str, password: str) -> dict:
    email = normalize_email(email)
    if mailer.mode() == "off":
        raise AccountError("Email sending is not set up on this server yet.", 503, "mail_off")
    err = store.add_user(username, password, email=email)
    if err:
        raise AccountError(err)
    user = store.get_user(username)
    issue_code(store, user)
    return {"pending": True, "email": mask(email)}


def set_email(store, user: dict, email: str) -> dict:
    """For an account that already exists but has no verified email."""
    email = normalize_email(email)
    if mailer.mode() == "off":
        raise AccountError("Email sending is not set up on this server yet.", 503, "mail_off")
    err = store.set_pending_email(user["username"], email)
    if err:
        raise AccountError(err)
    issue_code(store, store.get_user(user["username"]))
    return {"pending": True, "email": mask(email)}


def resend(store, user: dict) -> dict:
    user = store.get_user(user["username"])
    issue_code(store, user)
    return {"pending": True, "email": mask(user["pending_email"])}


def confirm(store, user: dict, code: str):
    user = store.get_user(user["username"])
    email = user.get("pending_email")
    code = re.sub(r"\D", "", str(code or ""))
    if not email:
        raise AccountError("There is no email waiting to be verified")
    code_key, tries_key, _cool, _sends = _keys(user["uid"])
    kv = store.kv
    raw = kv.get(code_key)
    if raw is None:
        raise AccountError("That code has expired. Request a new one.", 400, "code_expired")
    tries = kv.get(tries_key)
    if tries is not None and int(tries) >= MAX_ATTEMPTS:
        raise AccountError("Too many wrong codes. Request a new one.", 429, "too_many")
    if len(code) != 6 or not secrets.compare_digest(json.loads(raw)["h"], _hash(user["uid"], email, code)):
        used = kv.count_failure(tries_key, CODE_TTL)
        if used >= MAX_ATTEMPTS:
            kv.delete(code_key)
            raise AccountError("Too many wrong codes. Request a new one.", 429, "too_many")
        raise AccountError(f"Wrong code. {MAX_ATTEMPTS - used} attempt(s) left.", 400, "wrong_code")
    err = store.confirm_email(user["username"])
    if err:
        raise AccountError(err)
    kv.delete(code_key)
    kv.delete(tries_key)


def change_username(store, user: dict, new_username: str) -> str:
    """Rename, then leave a note in that person's chat so the admin sees it."""
    import messaging
    old = user["username"]
    err = store.rename_user(old, new_username)
    if err:
        raise AccountError(err)
    new = store.get_user(new_username)["username"]
    if not user.get("admin"):
        messaging.add_system(store, user["uid"], f"{old} changed their username to {new}.")
    return new
