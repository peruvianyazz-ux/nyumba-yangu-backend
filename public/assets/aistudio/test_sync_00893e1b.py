import sys, os, copy, random, tempfile
os.environ["HOUSEHOLD_DATA_DIR"] = tempfile.mkdtemp()
sys.path[:0] = ['.', '/home/claude/out/household-vercel', '/home/claude/flet-dev/flet/sdk/python/packages/flet/src']
import cloud_storage as C
DB = {}; race = [None]
def cmd(self, *c):
    if c[0] == "GET": return DB.get(c[1])
    if c[0] == "MGET": return [DB.get(k) for k in c[1:]]
    if c[0] == "SET": DB[c[1]] = c[2]; return "OK"
    if c[0] == "INCR": DB[c[1]] = str(int(DB.get(c[1]) or 0) + 1); return int(DB[c[1]])
    _, _, _, k, exp, val = c
    if race[0]: f, race[0] = race[0], None; f()
    if C.fingerprint(DB.get(k)) != exp: return 0
    DB[k] = val; return 1
C.RedisStorage._command = cmd
os.environ.update(KV_REST_API_URL="http://x", KV_REST_API_TOKEN="t")
import household_app as H, sync_core as S, sync_service as V
store = H.Store()
store.add_user("Admin", "password1"); store.add_user("Pat", "password2")

class Device:
    def __init__(s, name="Pat", pw="password2"):
        s.token = V.sign_in(store, name, pw)["token"]
        r = V.sync(store, s.token, []); s.base = r["data"]; s.local = copy.deepcopy(s.base); s.conflicts = []
    def sync(s, during=None):
        sent = copy.deepcopy(s.local); r = V.sync(store, s.token, S.diff(s.base, sent))
        if during: during(s.local)
        s.base, s.local = S.finish_sync(s.base, sent, s.local, r["data"], r["conflicts"]); s.conflicts = r["conflicts"]
    def choose(s, keep):
        for c in s.conflicts: s.base, s.local = S.resolve(s.base, s.local, c, keep)
        s.sync()
def buy(i, price=1): return {"id": i, "product": "Rice (2kg)", "bought": "2026-11-01", "depleted": "", "qty": 1, "unit_price": price}
def get(d, i): return next((p for p in d["purchases"] if p["id"] == i), None)
server = lambda: store.data_for_user("Pat")

# round trip keeps real-shaped data intact
d = H.Store._empty_data(); d["months"] = {"2026-11": {"habit_days": {d["habits"][0]: [1, 5]}}}; d["purchases"] = [buy("z")]
assert S.unflatten(S.flatten(d), d) == d

a, b = Device(), Device()                       # one account, two devices
a.local["purchases"].append(buy("a")); b.local["purchases"].append(buy("b"))
a.sync(); b.sync(); a.sync()
assert {p["id"] for p in a.local["purchases"]} == {"a", "b"} and a.local == b.local

for keep, theirs, mine, want in (("mine", 20, 30, 30), ("theirs", 40, 50, 40)):  # same record edited on both
    a.sync(); b.sync()
    get(a.local, "a")["unit_price"] = theirs; get(b.local, "a")["unit_price"] = mine
    a.sync(); b.sync()
    assert len(b.conflicts) == 1 and get(server(), "a")["unit_price"] == theirs and get(b.local, "a")["unit_price"] == mine
    b.sync(); assert len(b.conflicts) == 1      # stays until the person chooses
    b.choose(keep); a.sync()
    assert not b.conflicts and get(a.local, "a")["unit_price"] == want == get(server(), "a")["unit_price"]

a.local["purchases"] = [p for p in a.local["purchases"] if p["id"] != "b"]   # delete
a.sync(); b.sync(); assert not get(b.local, "b") and not b.conflicts

get(a.local, "a")["unit_price"] = 99; b.local["purchases"] = []             # edit vs delete
a.sync(); b.sync(); assert b.conflicts and get(server(), "a"); b.choose("mine"); assert not get(server(), "a")

# habit days ticked on two devices are both kept
a.sync(); b.sync(); h = a.local["habits"][0]
for dev, day in ((a, 3), (b, 4)):
    dev.local["months"].setdefault("2026-11", {"habit_days": {}})["habit_days"].setdefault(h, []).append(day)
a.sync(); b.sync(); assert not b.conflicts and server()["months"]["2026-11"]["habit_days"][h] == [3, 4]

# resending after a lost reply does not duplicate
a.sync(); a.local["purchases"].append(buy("r")); ch = S.diff(a.base, a.local)
V.sync(store, a.token, ch); r = V.sync(store, a.token, ch)
assert not r["conflicts"] and sum(p["id"] == "r" for p in r["data"]["purchases"]) == 1; a.sync()

# edit made while syncing survives, then uploads
a.local["purchases"].append(buy("m"))
a.sync(during=lambda d: get(d, "m").update(unit_price=7)); assert get(a.local, "m")["unit_price"] == 7
a.sync(); assert get(server(), "m")["unit_price"] == 7 and not a.conflicts

# another server writes during the save: retried, nothing lost
a.sync(); a.local["purchases"].append(buy("mine"))
def other():
    import json
    k = store._data_key("Pat"); x = C.decode(DB[k]); x["purchases"].append(buy("other")); DB[k] = C.encode(x)
race[0] = other; a.sync(); assert get(server(), "mine") and get(server(), "other")

# trip deleted elsewhere
a.sync(); a.local["trips"].append({"id": "t1", "date": "2026-12-01", "title": "x", "done": False}); a.sync(); b.sync()
b.local["shopping_items"].append({"id": "s1", "product": "Rice (2kg)", "qty": 1, "est_price": 0, "trip_id": "t1", "done": False})
a.local["trips"] = []; a.sync(); b.sync(); assert b.local["shopping_items"][-1]["trip_id"] is None

# privacy + sign-in rules
admin = Device("Admin", "password1"); assert not admin.local["purchases"]
for bad in ([{"kind": "users", "key": "x", "base": None, "new": 1}],
            [{"kind": "purchases", "key": "x", "base": None, "new": {"id": "y"}}]):
    try: V.sync(store, a.token, bad); raise SystemExit("accepted bad")
    except V.SyncError as e: assert e.status == 400
store.change_password("Pat", "password3")
for dev in (a, b):
    try: dev.sync(); raise SystemExit("old token accepted")
    except V.SyncError as e: assert e.status == 401

# random stress: three devices must end up identical, with nothing left pending
for seed in range(60):
    random.seed(seed); devs = [Device("Pat", "password3") for _ in range(3)]
    for step in range(60):
        d = random.choice(devs); op = random.choice(["add", "edit", "del", "sync", "sync", "choose"])
        ps = d.local["purchases"]
        if op == "add": ps.append(buy(f"{seed}-{step}"))
        elif op == "edit" and ps: random.choice(ps)["unit_price"] = random.randint(1, 9)
        elif op == "del" and ps: ps.remove(random.choice(ps))
        elif op == "sync": d.sync()
        elif op == "choose" and d.conflicts: d.choose(random.choice(["mine", "theirs"]))
    for _ in range(4):
        for d in devs:
            d.sync()
            if d.conflicts: d.choose("theirs")
    want = S.flatten(server())
    for d in devs: assert S.flatten(d.local) == want and not S.diff(d.base, d.local), seed
print("all sync tests passed")
