"""
Server side of syncing. A device only ever gets its own account's records.
Used by the web addresses in sync_api.py.
"""

import copy

import account_service
from cloud_storage import ConflictError
from sync_core import LISTS, SEP, apply_changes

MAX_CHANGES = 5000
KINDS = set(LISTS) | {"habits", "habit_day", "month_field"}


class SyncError(Exception):
    def __init__(self, status: int, message: str, code: str | None = None):
        super().__init__(message)
        self.status, self.code = status, code


def sign_in(store, username: str, password: str) -> dict:
    """Each device gets its own token, so one account works on several devices."""
    user, error = store.verify(username, password)
    if not user:
        if error == account_service.UNVERIFIED:
            raise SyncError(403, error, "unverified")
        raise SyncError(401, error)
    if account_service.needs_email(user):
        raise SyncError(403, "Add and verify your email to continue.", "email_required")
    return {"token": store.create_token(user["username"]), "username": user["username"], "admin": bool(user.get("admin"))}


def _check(change):
    bad = SyncError(400, "Invalid change")
    if not isinstance(change, dict) or set(change) != {"kind", "key", "base", "new"}:
        raise bad
    kind, key, new = change["kind"], change["key"], change["new"]
    if kind not in KINDS or not isinstance(key, str):
        raise bad
    if new is None:
        return
    if kind in LISTS:
        value = new.get(LISTS[kind]) if isinstance(new, dict) else None
        if not isinstance(value, str) or (value.casefold() if kind == "products" else value) != key:
            raise bad
    elif kind == "habits":
        if new != key:
            raise bad
    elif kind == "habit_day":
        parts = key.split(SEP)
        if new is not True or len(parts) != 3 or not parts[2].isdecimal():
            raise bad
    elif len(key.split(SEP)) != 2 or key.split(SEP)[1] == "habit_days":
        raise bad


def sync(store, token: str, changes: list) -> dict:
    user = store.user_for_token(token)
    if not user or user.get("pending") or not user.get("approved", True):
        raise SyncError(401, "Please sign in again")
    if not isinstance(changes, list) or len(changes) > MAX_CHANGES:
        raise SyncError(400, "Invalid list of changes")
    for change in changes:
        _check(change)
    name = user["username"]  # taken from the token, never from the request
    with store.lock:
        for attempt in range(3):
            data = store.data_for_user(name)
            merged, conflicts = apply_changes(data, changes)
            if merged != data:
                # Update in place: open web screens share this same object.
                data.clear()
                data.update(merged)
                try:
                    store.save(name, data)
                except ConflictError:
                    if attempt == 2:
                        raise SyncError(409, "The account is busy. Try again")
                    continue
            return {"data": copy.deepcopy(data), "conflicts": conflicts}
