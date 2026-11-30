"""Tests the web addresses with a simulated database. Never touches the real one."""
import os, sys, tempfile, subprocess, json
os.environ["HOUSEHOLD_DATA_DIR"] = tempfile.mkdtemp()
sys.path.insert(0, ".")
import cloud_storage as C
DB = {}; calls = {"n": 0}; ttls = {}
def cmd(self, *c):
    calls["n"] += 1
    op = c[0]
    if op == "GET": return DB.get(c[1])
    if op == "MGET": return [DB.get(k) for k in c[1:]]
    if op == "DEL": DB.pop(c[1], None); return 1
    if op == "TTL": return 250 if c[1] in DB else -2
    if op == "INCR": DB[c[1]] = str(int(DB.get(c[1]) or 0) + 1); return int(DB[c[1]])
    if op == "EVAL" and "INCR" in c[1]:
        DB[c[3]] = str(int(DB.get(c[3]) or 0) + 1); return int(DB[c[3]])
    _, _, _, k, exp, val = c
    if C.fingerprint(DB.get(k)) != exp: return 0
    DB[k] = val; return 1
C.RedisStorage._command = cmd
os.environ.update(KV_REST_API_URL="http://x", KV_REST_API_TOKEN="t")
from fastapi import FastAPI
from fastapi.testclient import TestClient
import household_app as H, sync_api as A, sync_core as S

store = H.Store(); store.add_user("Admin", "password1"); store.add_user("Pat", "password2")
A._store = lambda: store
app = FastAPI(); app.router.routes[:0] = A.routes(); app.router.routes.append  # same as app.py does
client = TestClient(app)
def login(u="Pat", p="password2", ip="1.1.1.1", c=client):
    return c.post("/api/sign-in", json={"username": u, "password": p}, headers={"x-real-ip": ip})
def sync(token, changes, c=client):
    return c.post("/api/sync", json={"changes": changes}, headers={"Authorization": f"Bearer {token}"})
def buy(i, price=1): return {"id": i, "product": "Rice (2kg)", "bought": "2026-11-01", "depleted": "", "qty": 1, "unit_price": price}
def add(i, price=1): return {"kind": "purchases", "key": i, "base": None, "new": buy(i, price)}

# ping needs no database
before = calls["n"]; r = client.get("/api/ping"); assert r.json() == {"ok": True} and calls["n"] == before
assert r.headers["cache-control"] == "no-store"

# sign in, sync, second device
r = login(); assert r.status_code == 200 and r.json()["username"] == "Pat"; t1 = r.json()["token"]
t2 = login().json()["token"]; assert t1 != t2
r = sync(t1, [add("a", 5)]); assert r.status_code == 200 and not r.json()["conflicts"]
assert [p["id"] for p in sync(t2, []).json()["data"]["purchases"]] == ["a"]
# same record changed on both devices -> conflict is returned, server keeps its version
ch = lambda price: {"kind": "purchases", "key": "a", "base": buy("a", 5), "new": buy("a", price)}
assert not sync(t1, [ch(6)]).json()["conflicts"]
r = sync(t2, [ch(7)]).json(); assert len(r["conflicts"]) == 1 and r["conflicts"][0]["theirs"]["unit_price"] == 6

# privacy: the body cannot pick the account; admin never sees Pat's records
r = client.post("/api/sync", json={"changes": [], "username": "Pat"},
                headers={"Authorization": "Bearer " + login("Admin", "password1", "2.2.2.2").json()["token"]})
assert r.status_code == 200 and r.json()["data"]["purchases"] == []

# bad requests
assert sync("nonsense", []).status_code == 401
assert client.post("/api/sync", json={"changes": []}).status_code == 401
assert client.post("/api/sync", json={}, headers={"Authorization": f"Bearer {t1}"}).status_code == 400
assert client.post("/api/sync", content=b"{not json", headers={"Authorization": f"Bearer {t1}"}).status_code == 400
assert client.post("/api/sync", json=[1], headers={"Authorization": f"Bearer {t1}"}).status_code == 400
assert sync(t1, [{"kind": "users", "key": "x", "base": None, "new": 1}]).status_code == 400
assert sync(t1, "x").status_code == 400
big = client.post("/api/sync", content=b" " * (A.MAX_BODY_BYTES + 1), headers={"Authorization": f"Bearer {t1}"})
assert big.status_code == 413
for body in ({}, {"username": 1, "password": "x"}, {"username": "Pat", "password": "x" * 201}, {"username": "", "password": "x"}):
    assert client.post("/api/sign-in", json=body).status_code == 400
assert client.get("/api/sync").status_code == 405

# sign out stops that device only
assert client.post("/api/sign-out", headers={"Authorization": f"Bearer {t2}"}).status_code == 200
assert sync(t2, []).status_code == 401 and sync(t1, []).status_code == 200

# five wrong passwords lock the account, even for the right password, and even on ANOTHER server
for _ in range(5): assert login("Pat", "wrong-pass", "3.3.3.3").status_code == 401
r = login("Pat", "password2", "4.4.4.4"); assert r.status_code == 429 and "Retry-After" in r.headers and r.json()["retry_after"] > 0
store2 = H.Store(); A._store = lambda: store2         # a different server, same database
assert login("Pat", "password2", "5.5.5.5").status_code == 429
assert login("Admin", "password1", "6.6.6.6").status_code == 200   # other accounts unaffected
del DB[C.RATE_KEY_PREFIX + "u:" + A._digest("pat")]              # lock expires
assert login("Pat", "password2", "7.7.7.7").status_code == 200
# a good sign-in resets that account's counter
for _ in range(3): login("Pat", "wrong-pass", "8.8.8.8")
login("Pat", "password2", "8.8.8.8")
for _ in range(4): assert login("Pat", "wrong-pass", "9.9.9.9").status_code == 401

# one network address guessing many accounts gets blocked as well
for i in range(A.IP_LIMIT): assert login(f"nobody{i}", "wrong-pass", "10.0.0.1").status_code == 401
assert login("Pat", "password2", "10.0.0.1").status_code == 429
assert login("Pat", "password2", "10.0.0.2").status_code == 200

# storage failure -> clean 503, no details leaked
orig = C.RedisStorage.get_many
def boom(self, keys): raise C.StorageError("secret url http://x")
C.RedisStorage.get_many = boom
r = login("Pat", "password2", "11.0.0.1"); assert r.status_code == 503 and "secret" not in r.text
C.RedisStorage.get_many = orig

# no database (running on one computer): the same limits work in memory
os.environ.pop("KV_REST_API_URL"); os.environ.pop("KV_REST_API_TOKEN")
local = H.Store(); local.add_user("Sam", "password4"); A._store = lambda: local
for _ in range(5): login("Sam", "nope-nope", "12.0.0.1")
assert login("Sam", "password4", "12.0.0.2").status_code == 429

# test records can be kept apart from real ones with a key prefix
out = subprocess.run([sys.executable, "-c", "import cloud_storage as c; print(c.USERS_KEY, c.DATA_KEY_PREFIX, c.RATE_KEY_PREFIX)"],
                     env={**os.environ, "HOUSEHOLD_KEY_PREFIX": "test:"}, capture_output=True, text=True).stdout.split()
assert out == ["test:hh:users", "test:hh:data:", "test:hh:rl:"], out
default = subprocess.run([sys.executable, "-c", "import cloud_storage as c; print(c.USERS_KEY, c.DATA_KEY_PREFIX)"],
                         env={k: v for k, v in os.environ.items() if k != "HOUSEHOLD_KEY_PREFIX"}, capture_output=True, text=True).stdout.split()
assert default == ["hh:users", "hh:data:"], default
print("all api tests passed")
