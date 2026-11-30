"""Tests email verification, usernames, chat and admin views with a simulated database and a fake mailer."""
import contextlib, io, json, os, sys, tempfile, hashlib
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
os.environ.update(KV_REST_API_URL="http://x", KV_REST_API_TOKEN="t", SMTP_USER="app@example.com", SMTP_PASSWORD="x")
os.environ.pop("VERCEL", None)

import household_app as H, mailer, account_service as A, messaging as M, admin_service as AD, summary_core as S
import sync_service as V

SENT = []
def fake_deliver(msg): SENT.append(msg)
mailer._deliver = fake_deliver
def last_code(): return __import__("re").search(r"code is: (\d{6})", SENT[-1].get_content()).group(1)
def expire_cooldown(uid): DB.pop(C.CODE_KEY_PREFIX + uid + ":cool", None)
def fails(fn, *a, code=None, status=None):
    try: fn(*a)
    except A.AccountError as e:
        assert code is None or e.code == code, (e.code, str(e))
        assert status is None or e.status == status, (e.status, str(e)); return e
    raise AssertionError("expected AccountError")

# ---------- accounts made before this update get a uid equal to their data hash ----------
old_hash = hashlib.sha256("pat".encode()).hexdigest()[:20]
DB[C.USERS_KEY] = json.dumps({"users": [
    {"username": "Pat", "salt": "00" * 16, "iterations": 1000, "hash": "x", "admin": True, "approved": True, "created": "2026-01-01"}],
    "tokens": {}, "requests": [], "messages": []})
store = H.Store()
pat = store.get_user("Pat")
assert pat["uid"] == old_hash and store._data_key("Pat") == C.DATA_KEY_PREFIX + old_hash
assert pat["email_verified"] is False
del DB[C.USERS_KEY]; store = H.Store()

# ---------- sign-up with email verification ----------
assert store.add_user("Admin", "adminpass1") is None            # old-style: no email, active at once
admin = store.get_user("Admin"); assert admin["admin"] and not admin.get("pending")
info = A.start_signup(store, "Wanjiku", "Wanjiku@Example.com", "password1")
assert info["email"].endswith("@example.com") and len(SENT) == 1 and SENT[0]["To"] == "wanjiku@example.com"
wj = store.get_user("Wanjiku"); assert wj["pending"] and not wj["admin"] and wj["pending_email"] == "wanjiku@example.com"
assert wj["uid"] != old_hash and len(wj["uid"]) == 20
assert [u["username"] for u in store.users()] == ["Admin"]                       # pending people are not listed
assert store.verify("Wanjiku", "password1") == (None, A.UNVERIFIED)               # cannot sign in yet
assert store.verify("Wanjiku", "password1", allow_pending=True)[0]["username"] == "Wanjiku"
assert store.verify("Wanjiku", "wrongwrong", allow_pending=True)[1] == "Wrong username or password."
try: V.sign_in(store, "Wanjiku", "password1"); raise SystemExit("signed in unverified")
except V.SyncError as e: assert e.status == 403 and e.code == "unverified"
assert store.create_token and store.user_for_token("nonsense") is None
fails(A.start_signup, store, "Other", "not-an-email", "password1", status=400)
fails(A.start_signup, store, "Wanjiku", "new@example.com", "password1")           # username taken
code = last_code()
wrong = "000000" if code != "000000" else "111111"
e = fails(A.confirm, store, wj, wrong, code="wrong_code"); assert "4 attempt" in str(e)
fails(A.resend, store, wj, code="cooldown", status=429)                          # too soon
expire_cooldown(wj["uid"]); A.resend(store, wj); assert len(SENT) == 2
for _ in range(4): fails(A.confirm, store, wj, wrong, code="wrong_code")         # attempts reset by resend: 4 used
fails(A.confirm, store, wj, wrong, code="too_many", status=429)                  # 5th wrong: code destroyed
fails(A.confirm, store, wj, last_code(), code="code_expired")
expire_cooldown(wj["uid"]); A.resend(store, wj); good = last_code()
A.confirm(store, wj, good)
wj = store.get_user("Wanjiku")
assert wj["email"] == "wanjiku@example.com" and wj["email_verified"] and not wj["pending"] and not wj.get("pending_email")
assert store.verify("Wanjiku", "password1")[0]["username"] == "Wanjiku"
assert "Wanjiku" in [u["username"] for u in store.users()]
fails(A.confirm, store, wj, good)                                                  # nothing left to verify
# the same email cannot be used twice, but a pending signup does not block it
fails(A.start_signup, store, "Copycat", "wanjiku@example.com", "password1")
# a code is tied to the email it was sent to
SENT.clear(); A.start_signup(store, "Juma", "juma@example.com", "password1"); jm = store.get_user("Juma")
c1 = last_code(); jm["pending_email"] = "other@example.com"
fails(A.confirm, store, jm, c1, code="wrong_code"); jm["pending_email"] = "juma@example.com"
# mail failure: account exists, code removed, resend works later
def boom(msg): raise mailer.MailError("Could not send email (timeout)")
mailer._deliver = boom
e = fails(A.start_signup, store, "Neema", "neema@example.com", "password1", code="mail_failed", status=503)
assert store.get_user("Neema")["pending"] and DB.get(C.CODE_KEY_PREFIX + store.get_user("Neema")["uid"] + ":code") is None
mailer._deliver = fake_deliver; expire_cooldown(store.get_user("Neema")["uid"])
A.resend(store, store.get_user("Neema")); A.confirm(store, store.get_user("Neema"), last_code())
# stale unverified signups are cleaned up and free their username
SENT.clear(); A.start_signup(store, "Ghost", "ghost@example.com", "password1")
store.get_user("Ghost")["created_ts"] = 0
assert store.add_user("Ghost", "password9") is None and not store.get_user("Ghost").get("pending")
# sends per hour are limited
sk = C.CODE_KEY_PREFIX + store.get_user("Juma")["uid"] + ":sends"
DB[sk] = str(A.SENDS_PER_HOUR); expire_cooldown(jm["uid"])
fails(A.resend, store, jm, code="too_many", status=429)

# ---------- older accounts must add an email at next sign-in (only when real emailing is on) ----------
assert A.needs_email(store.get_user("Ghost"))
try: V.sign_in(store, "Ghost", "password9"); raise SystemExit("no email prompt")
except V.SyncError as e: assert e.status == 403 and e.code == "email_required"
ghost = store.get_user("Ghost"); SENT.clear()
fails(A.set_email, store, ghost, "wanjiku@example.com")                            # already someone's
A.set_email(store, ghost, "ghost@example.com"); A.confirm(store, store.get_user("Ghost"), last_code())
assert V.sign_in(store, "Ghost", "password9")["username"] == "Ghost"
os.environ.pop("SMTP_USER"); assert mailer.mode() == "console" and not A.needs_email(store.get_user("Ghost") | {"email_verified": False})
os.environ["VERCEL"] = "1"; assert mailer.mode() == "off"
fails(A.start_signup, store, "Nobody", "no@example.com", "password1", code="mail_off", status=503)
del os.environ["VERCEL"]; os.environ["SMTP_USER"] = "app@example.com"

# ---------- changing username ----------
pat = store.get_user("Wanjiku"); uid = pat["uid"]
tok = store.create_token("Wanjiku")
d = store.data_for_user("Wanjiku"); d["purchases"].append({"id": "p1", "product": "Rice (2kg)", "bought": "2026-11-01", "depleted": "", "qty": 2, "unit_price": 150, "store": "Naivas"})
store.save("Wanjiku", d)
fails(A.change_username, store, pat, "Admin")                                      # taken
fails(A.change_username, store, pat, "x")                                          # invalid
fails(A.change_username, store, pat, "Wanjiku")                                    # same
assert A.change_username(store, pat, "Wanjiku Kamau") == "Wanjiku Kamau"
now = store.get_user("Wanjiku Kamau"); assert now["uid"] == uid and now["previous_usernames"] == ["Wanjiku"] and not store.get_user("Wanjiku")
assert store.user_for_token(tok)["username"] == "Wanjiku Kamau"                    # still signed in
assert store.data_for_user("Wanjiku Kamau")["purchases"][0]["id"] == "p1" and store._data_key("Wanjiku Kamau") == C.DATA_KEY_PREFIX + uid
assert store.verify("Wanjiku Kamau", "password1")[0] and store.verify("Wanjiku", "password1")[0] is None
assert A.change_username(store, store.get_user("Wanjiku Kamau"), "wanjiku kamau") == "wanjiku kamau"   # case-only change is fine
A.change_username(store, store.get_user("wanjiku kamau"), "Wanjiku Kamau")
th = M.threads(store, admin)
row = next(r for r in th if r["uid"] == uid)
assert row["unread"] == 3 and "Wanjiku changed their username to Wanjiku Kamau" in M.thread(store, admin, uid)["messages"][0]["body"]
A.change_username(store, admin, "Boss"); assert store.get_user("Boss")["admin"]
assert store.kv.get(M.thread_key(admin["uid"])) is None                          # admin renames: nobody is notified
A.change_username(store, store.get_user("Boss"), "Admin"); admin = store.get_user("Admin")

# ---------- chat ----------
cl = store.get_user("Wanjiku Kamau")
msg = lambda i, b="hello": {"id": i, "body": b, "created": "2026-11-28T10:00:00"}
assert M.send(store, cl, None, [msg("m0000001")]).get("stored") == ["m0000001"]
M.send(store, cl, None, [msg("m0000001"), msg("m0000002", "second")])             # resend after lost reply: no duplicate
t = M.thread(store, cl)["messages"]; assert [m["id"] for m in t if m["from"] == "user"] == ["m0000001", "m0000002"]
assert all(m["delivered"] is None and m["read"] is None and m["received"] for m in t if m["from"] == "user")
th = M.threads(store, admin); mine = next(r for r in th if r["uid"] == uid)
assert th[0]["uid"] == uid and mine["unread"] == 5 and mine["last"]["body"] == "second"        # 3 system + 2 user
assert [r["username"] for r in th[1:]] == sorted((r["username"] for r in th[1:]), key=str.casefold)
assert M.unread_count(store, admin) >= 5
view = M.thread(store, admin, uid)                                                 # admin opens it: delivered
assert all(m["delivered"] for m in view["messages"]) and not any(m["read"] for m in view["messages"])
assert all(m["delivered"] for m in M.thread(store, cl)["messages"] if m["from"] == "user")   # client's ticks update
assert M.mark_read(store, admin, uid) == {"read": 5} and M.unread_count(store, admin) == 0
assert all(m["read"] for m in M.thread(store, cl)["messages"] if m["from"] == "user")
M.send(store, admin, uid, [msg("a0000001", "Karibu")])
assert M.unread_count(store, cl) == 1                                              # clients count only the admin's messages
assert [m["from"] for m in M.thread(store, cl)["messages"]][-1] == "admin" and M.mark_read(store, cl) == {"read": 1} and M.unread_count(store, cl) == 0
fails(M.thread, store, cl, admin["uid"], status=403); fails(M.thread, store, admin, None, status=404)
fails(M.thread, store, admin, admin["uid"], status=404)                            # the admin has no chat with themself
fails(M.send, store, cl, None, [{"id": "bad", "body": "x"}]); fails(M.send, store, cl, None, [msg("m0000009", "   ")])
fails(M.send, store, cl, None, [msg("m0000009", "x" * 2001)]); fails(M.send, store, cl, None, [msg(f"m{i:07d}") for i in range(51)])
fails(M.send, store, cl, None, []); fails(M.threads, store, cl, status=403)
tm = store.get_user("Juma"); assert tm["pending"]
fails(M.send, store, admin, tm["uid"], [msg("a0000002")], status=404)             # no chat with unverified accounts
other = store.get_user("Neema")
__import__("time").sleep(0.01); M.send(store, other, None, [msg("n0000001", "hi admin")])
assert M.threads(store, admin)[0]["uid"] == other["uid"]                           # newest conversation on top
# change markers (what apps poll cheaply)
before = DB.get(C.MARK_PREFIX + uid); M.send(store, admin, uid, [msg("a0000003", "again")]); assert DB.get(C.MARK_PREFIX + uid) != before
assert int(DB[C.MARK_KEY]) > 0
# another server saving at the same moment: retried, nothing lost
def race():
    k = M.thread_key(uid); doc = C.decode(DB[k]); doc["messages"].append({"id": "r0000001", "from": "user", "body": "race", "created": "", "received": "z", "delivered": None, "read": None}); DB[k] = C.encode(doc)
orig = C.RedisStorage.save_if_unchanged; state = {"n": 0}
def racy(self, key, expected, text):
    if key == M.thread_key(uid) and state["n"] == 0: state["n"] = 1; race()
    return orig(self, key, expected, text)
C.RedisStorage.save_if_unchanged = racy
M.send(store, cl, None, [msg("m0000050", "mine")]); C.RedisStorage.save_if_unchanged = orig
ids = {m["id"] for m in M.thread(store, cl)["messages"]}; assert {"r0000001", "m0000050"} <= ids

# ---------- older chat messages are moved into threads once ----------
legacy = H.Store(); legacy.auth["messages"] = [
    {"id": "old00000001", "sender": "Ghost", "recipient": "ADMIN", "body": "from before", "created": "2026-11-01T09:00", "read": False},
    {"id": "old00000002", "sender": "ADMIN", "recipient": "Ghost", "body": "reply", "created": "2026-11-01T09:05", "read": True}]
adm2 = legacy.get_user("Admin"); g = legacy.get_user("Ghost")
th = {r["uid"]: r for r in M.threads(legacy, adm2)}
assert legacy.auth["messages"] == [] and th[g["uid"]]["unread"] == 1
shape = legacy.legacy_messages("Ghost", False); assert [m["sender"] for m in shape] == ["Ghost", "ADMIN"] and legacy.unread_count("Ghost", False) == 0
assert legacy.unread_count("Admin", True) >= 1 and H.Store.is_unread(next(m for m in legacy.legacy_messages("Admin", True) if m["id"] == "old00000001"), "Admin", True)
legacy.mark_read("Admin", True, sender="Ghost"); assert legacy.unread_count("Admin", True) == sum(r["unread"] for r in M.threads(legacy, adm2))
legacy.add_message("ADMIN", "web hello", recipient="Ghost"); assert legacy.unread_count("Ghost", False) == 1
legacy.add_message("Ghost", "web reply"); legacy.mark_read("Ghost", False); assert legacy.unread_count("Ghost", False) == 0

# ---------- the website's background check also watches the chat counter ----------
keys, before, raws = store.sync_snapshot("Wanjiku Kamau"); assert len(keys) == 4 and keys[2] == C.MARK_PREFIX + uid and len(raws) == 4
assert store.watch_key("Admin") == C.MARK_KEY and store.apply_snapshot("Wanjiku Kamau", (keys, before, raws)) in (True, False)

# ---------- admin read-only views ----------
accts = AD.accounts(store, admin); names = [a["username"] for a in accts]
assert accts[0]["admin"] and "Wanjiku Kamau" in names and "Juma" not in names     # pending accounts are not listed
w = next(a for a in accts if a["username"] == "Wanjiku Kamau"); assert w["purchases"] == 1 and w["total_spent"] == 300 and w["email"] == "wanjiku@example.com"
v = AD.account(store, admin, uid); assert v["data"]["purchases"][0]["id"] == "p1" and v["summary"]["total_spent"] == 300
v["data"]["purchases"].clear(); assert len(store.data_for_user("Wanjiku Kamau")["purchases"]) == 1     # a copy: viewing cannot change anything
fails(AD.accounts, store, cl, status=403); fails(AD.account, store, cl, uid, status=403)
fails(AD.account, store, admin, "nope", status=404); fails(AD.account, store, admin, tm["uid"], status=404)

# ---------- statement numbers ----------
data = {"purchases": [
    {"id": "b", "product": "Sugar", "bought": "2026-10-20", "qty": 1, "unit_price": 100.5, "store": "A"},
    {"id": "a", "product": "Rice", "bought": "2026-10-05", "qty": 2, "unit_price": 150},
    {"id": "c", "product": "Oil", "bought": "2026-11-10", "qty": 1, "unit_price": 400},
    {"id": "d", "product": "Lost", "bought": "", "qty": 1, "unit_price": 50}], "trips": [1, 2]}
st = S.statement(data); assert [r["product"] for r in st["rows"]] == ["Rice", "Sugar", "Oil"] and st["undated"] == 1
assert [r["running"] for r in st["rows"]] == [300, 400.5, 800.5] and st["total"] == 800.5 and st["by_month"] == {"2026-10": 400.5, "2026-11": 400}
from datetime import date
oct_ = S.statement(data, date(2026, 10, 1), date(2026, 10, 31)); assert oct_["count"] == 2 and oct_["total"] == 400.5 and oct_["start"] == "2026-10-01"
sm = S.summarize(data, date(2026, 11, 28)); assert sm["total_spent"] == 850.5 and sm["month_spent"] == 400 and sm["trips"] == 2
assert sm["first_purchase"] == "2026-10-05" and sm["last_purchase"] == "2026-11-10" and sm["top_products"][0]["product"] == "Oil"
assert S.statement({})["rows"] == [] and S.summarize({})["first_purchase"] is None

# ---------- running on one computer: files and a printed code, no Redis, no SMTP ----------
for k in ("KV_REST_API_URL", "KV_REST_API_TOKEN", "SMTP_USER"): os.environ.pop(k)
local = H.Store(); assert isinstance(local.kv, C.LocalStorage) and mailer.mode() == "console"
out = io.StringIO()
with contextlib.redirect_stdout(out): A.start_signup(local, "Sam", "sam@example.com", "password1")
code = __import__("re").search(r"(\d{6})", out.getvalue()).group(1)
fails(A.confirm, local, local.get_user("Sam"), "123456" if code != "123456" else "654321", code="wrong_code")
A.confirm(local, local.get_user("Sam"), code); assert local.get_user("Sam")["admin"] and local.get_user("Sam")["email_verified"]   # first account = admin
local.add_user("Tom", "password2"); tom = local.get_user("Tom")
M.send(local, tom, None, [msg("t0000001")]); assert M.threads(local, local.get_user("Sam"))[0]["unread"] == 1
assert H.Store().get_user("Sam")["uid"] == local.get_user("Sam")["uid"]                                   # saved to disk
assert len(M.thread(H.Store(), tom)["messages"]) == 1                                                       # chats saved to disk too
print("all account tests passed")
