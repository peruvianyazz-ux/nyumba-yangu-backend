"""
Chat between the admin and each client: one isolated thread per client (`thread_id`),
stored compressed in KV while remaining readable for legacy uncompressed JSON.
"""

import re
from datetime import datetime, timezone

from account_service import AccountError
from cloud_storage import MARK_KEY, MARK_PREFIX, MSG_KEY_PREFIX, ConflictError, decode, encode, fingerprint

MAX_BODY = 2000
MAX_BATCH = 50
MAX_THREAD = 500
ID_RE = re.compile(r"[A-Za-z0-9_-]{8,40}")


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def thread_key(uid: str) -> str:
    return MSG_KEY_PREFIX + uid


def _load(store, uid: str):
    raw = store.kv.get(thread_key(uid))
    doc = decode(raw) or {}
    if doc.get("uid") and doc.get("uid") != uid:
        raise AccountError("Conversation mismatch", 409)
    doc.setdefault("uid", uid)
    doc.setdefault("thread_id", uid)
    doc.setdefault("messages", [])
    return raw, doc


def _after_change(store, uid: str):
    store.kv.bump(MARK_PREFIX + uid)
    store.kv.bump(MARK_KEY)
    cache = getattr(store, "_unread", None)
    if cache is not None:
        cache.clear()


def _mutate(store, uid: str, change) -> dict:
    for attempt in range(4):
        raw, doc = _load(store, uid)
        if not change(doc):
            return doc
        del doc["messages"][:-MAX_THREAD]
        try:
            store.kv.save_if_unchanged(thread_key(uid), fingerprint(raw), encode(doc))
        except ConflictError:
            if attempt == 3:
                raise AccountError("The chat is busy. Try again.", 409)
            continue
        _after_change(store, uid)
        return doc
    return doc


def _target(store, user: dict, thread: str | None):
    if user.get("admin"):
        target = store.get_user_by_uid(thread) if thread else None
        if not target or target.get("admin") or target.get("pending"):
            raise AccountError("Conversation not found", 404)
        return target, "admin"
    if thread and thread != user["uid"]:
        raise AccountError("Not allowed", 403)
    return user, "user"


def _incoming(side: str, msg: dict) -> bool:
    return msg["from"] in ("user", "system") if side == "admin" else msg["from"] == "admin"


def _ready_legacy(store):
    if getattr(store, "_msg_migrated", False):
        return
    legacy = list(store.auth.get("messages", []))
    for msg in legacy:
        sender, recipient = msg.get("sender", ""), msg.get("recipient", "ADMIN")
        client = store.get_user(recipient if sender == "ADMIN" else sender)
        if not client or client.get("admin") or not msg.get("id"):
            continue
        item = {
            "id": str(msg["id"]),
            "thread_id": client["uid"],
            "from": "admin" if sender == "ADMIN" else "user",
            "body": str(msg.get("body", ""))[:MAX_BODY],
            "created": msg.get("created", ""),
            "received": msg.get("created", "") or now(),
            "delivered": None,
            "read": (msg.get("created") or now()) if msg.get("read") is not False else None,
        }
        if item["read"]:
            item["delivered"] = item["read"]

        def add(doc, item=item):
            if any(m["id"] == item["id"] for m in doc["messages"]):
                return False
            doc["messages"].append(item)
            doc["messages"].sort(key=lambda m: m.get("received", ""))
            return True

        _mutate(store, client["uid"], add)
    if legacy:
        with store.lock:
            store.auth["messages"] = []
            store.save_auth()
    store._msg_migrated = True


def send(store, user: dict, thread: str | None, items) -> dict:
    _ready_legacy(store)
    target, side = _target(store, user, thread)
    if not isinstance(items, list) or not items or len(items) > MAX_BATCH:
        raise AccountError(f"Send between 1 and {MAX_BATCH} messages at a time")
    clean = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not ID_RE.fullmatch(item["id"]):
            raise AccountError("Invalid message")
        body = item.get("body")
        if not isinstance(body, str) or not 1 <= len(body.strip()) <= MAX_BODY:
            raise AccountError(f"A message must be 1 to {MAX_BODY} characters")
        created = item.get("created") if isinstance(item.get("created"), str) else ""
        clean.append({"id": item["id"], "thread_id": target["uid"], "from": side, "body": body.strip(), "created": created[:40]})

    def add(doc):
        have = {m["id"] for m in doc["messages"]}
        fresh = [m for m in clean if m["id"] not in have]
        for m in fresh:
            doc["messages"].append({**m, "received": now(), "delivered": None, "read": None})
        return bool(fresh)

    _mutate(store, target["uid"], add)
    return {"stored": [m["id"] for m in clean], "thread_id": target["uid"]}


def add_system(store, uid: str, body: str):
    _ready_legacy(store)

    def add(doc):
        doc["messages"].append({
            "id": "sys" + now().replace(":", "").replace("-", "")[-12:] + str(len(doc["messages"])),
            "thread_id": uid,
            "from": "system",
            "body": body,
            "created": now(),
            "received": now(),
            "delivered": None,
            "read": None,
        })
        return True

    _mutate(store, uid, add)


def thread(store, user: dict, thread: str | None = None) -> dict:
    _ready_legacy(store)
    target, side = _target(store, user, thread)

    def deliver(doc):
        changed = False
        for m in doc["messages"]:
            if _incoming(side, m) and not m.get("delivered"):
                m["delivered"] = now()
                changed = True
        return changed

    doc = _mutate(store, target["uid"], deliver)
    msgs = [
        {**m, "thread_id": target["uid"]}
        for m in doc["messages"]
        if m.get("thread_id", target["uid"]) == target["uid"]
    ]
    return {"uid": target["uid"], "thread_id": target["uid"], "username": target["username"], "messages": msgs}


def mark_read(store, user: dict, thread: str | None = None) -> dict:
    _ready_legacy(store)
    target, side = _target(store, user, thread)
    count = [0]

    def read(doc):
        for m in doc["messages"]:
            if _incoming(side, m) and not m.get("read"):
                stamp = now()
                m["delivered"] = m.get("delivered") or stamp
                m["read"] = stamp
                count[0] += 1
        return bool(count[0])

    _mutate(store, target["uid"], read)
    return {"read": count[0]}


def _clients(store) -> list[dict]:
    return [u for u in store.users() if not u.get("admin") and not u.get("pending")]


def _unread_in(side: str, doc: dict) -> int:
    return sum(1 for m in doc.get("messages", []) if _incoming(side, m) and not m.get("read"))


def threads(store, admin: dict) -> list[dict]:
    _ready_legacy(store)
    if not admin.get("admin"):
        raise AccountError("Not allowed", 403)
    clients = _clients(store)
    raws = store.kv.get_many([thread_key(u["uid"]) for u in clients]) if clients else []
    rows = []
    for u, raw in zip(clients, raws):
        doc = decode(raw) or {"messages": []}
        last = doc["messages"][-1] if doc["messages"] else None
        rows.append({
            "uid": u["uid"],
            "thread_id": u["uid"],
            "username": u["username"],
            "unread": _unread_in("admin", doc),
            "last": {k: last.get(k) for k in ("id", "from", "body", "created", "received")} if last else None,
        })
    with_chat = sorted((r for r in rows if r["last"]), key=lambda r: r["last"]["received"], reverse=True)
    return with_chat + sorted((r for r in rows if not r["last"]), key=lambda r: r["username"].casefold())


def unread_count(store, user: dict) -> int:
    _ready_legacy(store)
    if user.get("admin"):
        return sum(r["unread"] for r in threads(store, user))
    return _unread_in("user", _load(store, user["uid"])[1])


def web_messages(store, user: dict, thread_uid: str | None = None) -> list[dict]:
    """Return messages isolated by thread_uid when given."""
    _ready_legacy(store)
    if user.get("admin"):
        if thread_uid:
            target = store.get_user_by_uid(thread_uid)
            people = [target] if target and not target.get("admin") and not target.get("pending") else []
        else:
            people = _clients(store)
    else:
        people = [user]
    out = []
    raws = store.kv.get_many([thread_key(u["uid"]) for u in people]) if people else []
    for client, raw in zip(people, raws):
        for m in (decode(raw) or {}).get("messages", []):
            if m.get("thread_id", client["uid"]) != client["uid"]:
                continue
            mine_side = "admin" if user.get("admin") else "user"
            sender = "ADMIN" if m["from"] == "admin" else client["username"]
            out.append({
                "id": m["id"],
                "thread_id": client["uid"],
                "from": m["from"],
                "sender": sender,
                "recipient": client["username"] if m["from"] == "admin" else "ADMIN",
                "body": m["body"],
                "created": (m.get("received") or "")[:16].replace("T", " "),
                "read": True if (not _incoming(mine_side, m) or m.get("read")) else False,
                "_received": m.get("received", ""),
            })
    out.sort(key=lambda m: m["_received"])
    return out
