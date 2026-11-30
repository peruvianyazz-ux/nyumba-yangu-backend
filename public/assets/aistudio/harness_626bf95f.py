"""Shared test setup: a simulated online database, the real server code, and devices that talk to it."""
import os, sys, tempfile
os.environ["HOUSEHOLD_DATA_DIR"] = tempfile.mkdtemp()
_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(_HERE), os.path.join(os.path.dirname(_HERE), "device"), _HERE]
import cloud_storage as C
DB = {}
def _cmd(self, *c):
    op = c[0]
    if op == "GET": return DB.get(c[1])
    if op == "MGET": return [DB.get(k) for k in c[1:]]
    if op == "DEL": DB.pop(c[1], None); return 1
    if op == "TTL": return 250 if c[1] in DB else -2
    if op == "SET": DB[c[1]] = c[2]; return "OK"
    if op == "INCR": DB[c[1]] = str(int(DB.get(c[1]) or 0) + 1); return int(DB[c[1]])
    if op == "EVAL" and "INCR" in c[1]:
        DB[c[3]] = str(int(DB.get(c[3]) or 0) + 1); return int(DB[c[3]])
    _, _, _, k, exp, val = c
    if C.fingerprint(DB.get(k)) != exp: return 0
    DB[k] = val; return 1
C.RedisStorage._command = _cmd
os.environ.update(KV_REST_API_URL="http://x", KV_REST_API_TOKEN="t")
from fastapi import FastAPI
from fastapi.testclient import TestClient
import household_app as H, sync_api as A
import device_store as D

server_store = H.Store()
A._store = lambda: server_store
_app = FastAPI(); _app.router.routes[:0] = A.routes()
_client = TestClient(_app)
net = {"up": True}

def transport(method, path, body=None, token=None):
    if not net["up"]:
        raise D.NetworkError("simulated: no connection")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    r = _client.request(method, path, json=body, headers=headers)
    return r.status_code, r.json()

def new_device(folder=None):
    return D.DeviceStore(folder or tempfile.mkdtemp(), transport=transport)

def buy(i, price=1): return {"id": i, "product": "Rice (2kg)", "bought": "2026-11-01", "depleted": "", "qty": 1, "unit_price": price}
def get(data, i): return next((p for p in data["purchases"] if p["id"] == i), None)
def server(name="Pat"): return server_store.data_for_user(name)
