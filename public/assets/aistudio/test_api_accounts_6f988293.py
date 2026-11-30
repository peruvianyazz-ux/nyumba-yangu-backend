"""Tests the new web addresses (sign-up, email, username, chat, admin views). Simulated database and mailer."""
import os, re, sys, tempfile
os.environ["HOUSEHOLD_DATA_DIR"] = tempfile.mkdtemp()
sys.path.insert(0, ".")
import cloud_storage as C
DB, TTL = {}, {}
def cmd(self, *c):
    op = c[0]
    if op == "GET": return DB.get(c[1])
    if op == "MGET": return [DB.get(k) for k in c[1:]]
    if op == "DEL": had = c[1] in DB; DB.pop(c[1], None); TTL.pop(c[1], None); return int(had)
    if op == "TTL": return TTL.get(c[1], 250) if c[1] in DB else -2
    if op == "SET":
        DB[c[1]] = c[2]
        if len(c) > 4 and c[3] == "EX": TTL[c[1]] = c[4]
        return "OK"
    if op == "INCR": DB[c[1]] = str(int(DB.get(c[1]) or 0) + 1); return int(DB[c[1]])
    if op == "EVAL" and "INCR" in c[1]:
        DB[c[3]] = str(int(DB.get(c[3]) or 0) + 1); TTL.setdefault(c[3], int(c[4])); return int(DB[c[3]])
    _, _, _, k, exp, val = c
    if C.fingerprint(DB.get(k)) != exp: return 0
    DB[k] = val; return 1
C.RedisStorage._command = cmd
os.environ.update(KV_REST_API_URL="http://x", KV_REST_API_TOKEN="t", SMTP_USER="app@example.com", SMTP_PASSWORD="secret-pass")
os.environ.pop("VERCEL", None)
from fastapi import FastAPI
from fastapi.testclient import TestClient
import household_app as H, mailer, sync_api as A

SENT = []; mailer._deliver = lambda m: SENT.append(m)
code = lambda: re.search(r"code is: (\d{6})", SENT[-1].get_content()).group(1)
store = H.Store(); store.add_user("Admin", "adminpass1"); store.add_user("Pat", "password2")   # made the old way
A._store = lambda: store
app = FastAPI(); app.router.routes[:0] = A.routes(); client = TestClient(app)
def post(path, body=None, token=None, ip="1.1.1.1"):
    h = {"x-real-ip": ip}
    if token: h["Authorization"] = f"Bearer {token}"
    return client.post(path, json=body if body is not None else {}, headers=h)
def cool(name): DB.pop(C.CODE_KEY_PREFIX + store.get_user(name)["uid"] + ":cool", None)

# ---- older accounts are asked for an email first; then username + password is enough ----
r = post("/api/sign-in", {"username": "Pat", "password": "password2"}); assert r.status_code == 403 and r.json()["code"] == "email_required"
assert post("/api/sign-in", {"username": "Pat", "password": "nope-nope"}).status_code == 401
r = post("/api/set-email", {"username": "Pat", "password": "password2", "email": "bad"}); assert r.status_code == 400
assert post("/api/set-email", {"username": "Pat", "password": "wrongwrong", "email": "pat@example.com"}).status_code == 401
r = post("/api/set-email", {"username": "Pat", "password": "password2", "email": "pat@example.com"}); assert r.status_code == 200 and r.json()["pending"]
assert "secret-pass" not in r.text and len(SENT) == 1
r = post("/api/verify-email", {"username": "Pat", "password": "password2", "code": "000000" if code() != "000000" else "111111"})
assert r.status_code == 400 and r.json()["code"] == "wrong_code"
r = post("/api/verify-email", {"username": "Pat", "password": "password2", "code": code()}); assert r.status_code == 200
pat_token = r.json()["token"]
assert post("/api/sign-in", {"username": "Pat", "password": "password2"}).status_code == 200      # username + password only
r = post("/api/sync", {"changes": []}, pat_token); assert r.status_code == 200

# ---- brand-new account ----
r = post("/api/signup", {"username": "Wanjiku", "email": "wanjiku@example.com", "password": "password1"}, ip="2.2.2.2")
assert r.status_code == 200 and r.json()["pending"] and SENT[-1]["To"] == "wanjiku@example.com"
r = post("/api/sign-in", {"username": "Wanjiku", "password": "password1"}); assert r.status_code == 403 and r.json()["code"] == "unverified"
assert post("/api/sign-in", {"username": "Wanjiku", "password": "wrong-pass"}).status_code == 401
r = post("/api/resend-code", {"username": "Wanjiku", "password": "password1"})
assert r.status_code == 429 and r.json()["code"] == "cooldown" and "Retry-After" in r.headers and r.json()["retry_after"] > 0
cool("Wanjiku"); assert post("/api/resend-code", {"username": "Wanjiku", "password": "password1"}).status_code == 200
r = post("/api/verify-email", {"username": "Wanjiku", "password": "password1", "code": code()}); assert r.status_code == 200 and r.json()["username"] == "Wanjiku"
wj = r.json()["token"]
assert post("/api/signup", {"username": "Wanjiku", "email": "x@example.com", "password": "password1"}, ip="2.2.2.3").status_code == 400
assert post("/api/signup", {"username": "Copy", "email": "wanjiku@example.com", "password": "password1"}, ip="2.2.2.3").status_code == 400
for bad in ({}, {"username": "A"}, {"username": "Abc", "email": "a@b.co"}, {"username": "Abc", "email": 5, "password": "password1"}):
    assert post("/api/signup", bad, ip="2.2.2.4").status_code == 400
# sign-up attempts per network address are limited (stops anyone using us to spam inboxes)
for i in range(A.SIGNUP_IP_LIMIT): post("/api/signup", {"username": f"User{i}", "email": f"u{i}@example.com", "password": "password1"}, ip="3.3.3.3")
r = post("/api/signup", {"username": "Late", "email": "late@example.com", "password": "password1"}, ip="3.3.3.3"); assert r.status_code == 429 and r.json()["retry_after"] > 0
# wrong passwords on the email steps count towards the same lock-out as signing in
for _ in range(5): post("/api/resend-code", {"username": "Wanjiku", "password": "wrong-pass"}, ip="4.4.4.4")
assert post("/api/sign-in", {"username": "Wanjiku", "password": "password1"}, ip="5.5.5.5").status_code == 429
DB.pop(C.RATE_KEY_PREFIX + "u:" + A._digest("wanjiku"))
# a mail failure is a clean 503 with no secrets
def boom(m): raise mailer.MailError("Could not send email (SMTPAuthenticationError)")
mailer._deliver = boom
r = post("/api/signup", {"username": "Neema", "email": "neema@example.com", "password": "password1"}, ip="6.6.6.6")
assert r.status_code == 503 and r.json()["code"] == "mail_failed" and "secret-pass" not in r.text
mailer._deliver = lambda m: SENT.append(m)

# ---- username ----
assert post("/api/username", {"new_username": "Wanjiku Kamau"}).status_code == 401
assert post("/api/username", {"new_username": "Admin"}, wj).status_code == 400
r = post("/api/username", {"new_username": "Wanjiku Kamau"}, wj); assert r.status_code == 200 and r.json() == {"username": "Wanjiku Kamau"}
assert post("/api/sign-in", {"username": "Wanjiku Kamau", "password": "password1"}).status_code == 200
assert post("/api/sign-in", {"username": "Wanjiku", "password": "password1"}, ip="7.7.7.7").status_code == 401
assert post("/api/sync", {"changes": []}, wj).status_code == 200                                   # old token still works
admin_token = None
os.environ.pop("SMTP_USER")                                                                         # admin signs in before email is switched on...
admin_token = post("/api/sign-in", {"username": "Admin", "password": "adminpass1"}, ip="8.8.8.8").json()["token"]
os.environ["SMTP_USER"] = "app@example.com"

# ---- chat ----
uid = store.get_user("Wanjiku Kamau")["uid"]; pat_uid = store.get_user("Pat")["uid"]
m = lambda i, b="hello": {"id": i, "body": b, "created": "2026-11-28T10:00:00"}
r = post("/api/messages/threads", {}, admin_token); assert r.status_code == 200
row = next(t for t in r.json()["threads"] if t["uid"] == uid); assert row["unread"] == 1 and "changed their username" in row["last"]["body"]
assert post("/api/messages/threads", {}, wj).status_code == 403
assert post("/api/messages/send", {"messages": [m("m0000001")]}).status_code == 401
r = post("/api/messages/send", {"messages": [m("m0000001"), m("m0000002", "second")]}, wj); assert r.json().get("stored") == ["m0000001", "m0000002"]
assert post("/api/messages/send", {"messages": [m("m0000001")]}, wj).status_code == 200            # resend is harmless
assert post("/api/messages/send", {"messages": [{"id": "x", "body": "y"}]}, wj).status_code == 400
assert post("/api/messages/send", {"messages": [m("m0000003")], "thread": pat_uid}, wj).status_code == 403   # clients cannot write to others' chats
assert post("/api/messages/send", {"messages": [m("a0000001")]}, admin_token).status_code == 404          # admin must pick a chat
assert post("/api/messages/thread", {"thread": 5}, admin_token).status_code == 400
r = post("/api/messages/thread", {"thread": uid}, admin_token); msgs = r.json()["messages"]
assert r.json()["username"] == "Wanjiku Kamau" and [x["id"] for x in msgs if x["from"] == "user"] == ["m0000001", "m0000002"]
r = post("/api/messages/thread", {}, wj); assert all(x["delivered"] for x in r.json()["messages"] if x["from"] == "user")   # client sees "delivered"
assert post("/api/messages/read", {"thread": uid}, admin_token).json() == {"read": 3}
assert all(x["read"] for x in post("/api/messages/thread", {}, wj).json()["messages"] if x["from"] == "user")
mark = post("/api/messages/mark", {}, wj).json()["mark"]
assert post("/api/messages/send", {"thread": uid, "messages": [m("a0000001", "Karibu")]}, admin_token).status_code == 200
assert post("/api/messages/mark", {}, wj).json()["mark"] != mark and int(post("/api/messages/mark", {}, admin_token).json()["mark"]) > 0
r = post("/api/messages/thread", {}, wj); assert r.json()["messages"][-1]["body"] == "Karibu" and post("/api/messages/read", {}, wj).json() == {"read": 1}

# ---- admin views ----
r = post("/api/admin/accounts", {}, admin_token); names = [a["username"] for a in r.json()["accounts"]]
assert r.status_code == 200 and names[0] == "Admin" and {"Pat", "Wanjiku Kamau"} <= set(names)
assert all("hash" not in a and "salt" not in a for a in r.json()["accounts"])
r = post("/api/admin/account", {"uid": uid}, admin_token); assert r.status_code == 200 and r.json()["username"] == "Wanjiku Kamau" and "summary" in r.json()
assert post("/api/admin/accounts", {}, wj).status_code == 403 and post("/api/admin/account", {"uid": uid}, wj).status_code == 403
assert post("/api/admin/account", {"uid": "nope"}, admin_token).status_code == 404 and post("/api/admin/account", {}, admin_token).status_code == 404
assert post("/api/admin/accounts", {}).status_code == 401 and post("/api/admin/accounts", {}, "garbage").status_code == 401
# signed-out devices lose chat access too
post("/api/sign-out", {}, wj); assert post("/api/messages/thread", {}, wj).status_code == 401
print("all account api tests passed")
