"""Read-only views for the admin. Nothing here changes another person's data."""

import copy

import summary_core
from account_service import AccountError


def _require_admin(user: dict):
    if not user.get("admin"):
        raise AccountError("Not allowed", 403)


def accounts(store, admin: dict) -> list[dict]:
    """Everyone's name, contact and headline numbers (reads each account once)."""
    _require_admin(admin)
    out = []
    for u in store.users():
        data = store.data_for_user(u["username"])
        s = summary_core.summarize(data)
        out.append({"uid": u["uid"], "username": u["username"], "admin": bool(u.get("admin")),
                    "email": u.get("email"), "email_verified": bool(u.get("email_verified")),
                    "created": u.get("created"), "purchases": s["purchases"], "trips": s["trips"],
                    "total_spent": s["total_spent"], "month_spent": s["month_spent"],
                    "last_purchase": s["last_purchase"]})
    return sorted(out, key=lambda a: (not a["admin"], a["username"].casefold()))


def account(store, admin: dict, uid: str) -> dict:
    """One person's full data plus summary, for viewing only."""
    _require_admin(admin)
    target = store.get_user_by_uid(uid) if isinstance(uid, str) else None
    if not target or target.get("pending"):
        raise AccountError("Account not found", 404)
    data = copy.deepcopy(store.data_for_user(target["username"]))
    return {"uid": target["uid"], "username": target["username"], "email": target.get("email"),
            "data": data, "summary": summary_core.summarize(data)}
