import json, os, random
from harness import *
import sync_core as S

server_store.add_user("Admin", "password1"); server_store.add_user("Pat", "password2")
# something already online, entered from the web app
d0 = server("Pat"); d0["purchases"].append(buy("web1", 10)); server_store.save("Pat", d0)

# --- first sign-in downloads everything; nothing pending
dev = new_device(); r = dev.sign_in("pat", "password2")
assert r == {"username": "Pat", "offline": False}, r
data = dev.data_for_user("Pat")
assert get(data, "web1") and len(data["products"]) > 10 and data["habits"], "catalog not downloaded"
assert dev.pending_count("Pat") == 0 and dev.last_synced("Pat") and dev.remembered_user() == "Pat"
assert dev.get_user("Pat")["admin"] is False and dev.unread_count("Pat", False) == 0

# --- wrong password online is refused and creates nothing
other = new_device()
try: other.sign_in("Pat", "nope-nope"); raise SystemExit("accepted")
except D.AuthError as e: assert "Wrong" in str(e)
assert not other.has_users()
for bad in (("", "x"), ("Pat", "")):
    try: other.sign_in(*bad); raise SystemExit("accepted")
    except D.AuthError: pass

# --- offline: add records, nothing is lost, nothing is sent
net["up"] = False
data["purchases"].append(buy("off1", 5)); dev.save("Pat", data)
assert dev.pending_count("Pat") == 1
try: dev.sync("Pat"); raise SystemExit("synced offline")
except D.NetworkError: pass
assert dev.pending_count("Pat") == 1 and not get(server(), "off1")

# --- the app can be closed and reopened offline: records and pending work survive
dev2 = new_device(dev.folder)
assert get(dev2.data_for_user("Pat"), "off1") and dev2.pending_count("Pat") == 1 and dev2.remembered_user() == "Pat"

# --- unlocking without internet: right password works, wrong one doesn't, lockout after 5
assert dev2.sign_in("PAT", "password2") == {"username": "Pat", "offline": True}
for _ in range(4):
    try: dev2.sign_in("Pat", "wrong-pass"); raise SystemExit("accepted")
    except D.AuthError as e: assert "Wrong" in str(e)
try: dev2.sign_in("Pat", "wrong-pass"); raise SystemExit("accepted")
except D.AuthError: pass
try: dev2.sign_in("Pat", "password2"); raise SystemExit("lockout ignored")
except D.AuthError as e: assert "Too many" in str(e)
dev2._offline_fails.clear()
# an account never used on this device can't be unlocked offline
try: new_device().sign_in("Pat", "password2"); raise SystemExit("accepted")
except D.AuthError as e: assert "hasn't been signed in" in str(e)
assert dev2.state["accounts"]["pat"]["hash"] != "password2" and "password2" not in json.dumps(dev2.state)

# --- back online: the offline record uploads
net["up"] = True; dev = dev2
r_sync = dev.sync("Pat"); assert r_sync["sent"] == 1 and r_sync["conflicts"] == 0
assert get(server(), "off1") and dev.pending_count("Pat") == 0

# --- two devices, same record edited offline on both: the person chooses
phone, laptop = dev, new_device(); laptop.sign_in("Pat", "password2")
pd, ld = phone.data_for_user("Pat"), laptop.data_for_user("Pat")
get(pd, "off1")["unit_price"] = 20; get(ld, "off1")["unit_price"] = 30
phone.save("Pat", pd); laptop.save("Pat", ld)
phone.sync("Pat"); res = laptop.sync("Pat"); assert res["conflicts"] == 1
assert get(server(), "off1")["unit_price"] == 20 and get(ld, "off1")["unit_price"] == 30
laptop.sync("Pat"); assert len(laptop.conflicts("Pat")) == 1          # stays until chosen
laptop2 = new_device(laptop.folder); assert len(laptop2.conflicts("Pat")) == 1   # even after a restart
c = laptop2.conflicts("Pat")[0]; assert c["mine"]["unit_price"] == 30 and c["theirs"]["unit_price"] == 20
laptop2.resolve("Pat", c["kind"], c["key"], "mine"); laptop2.sync("Pat")
assert not laptop2.conflicts("Pat") and get(server(), "off1")["unit_price"] == 30
phone.sync("Pat"); assert get(pd, "off1")["unit_price"] == 30           # screens' own object updated in place
assert phone.data_for_user("Pat") is pd

# --- choose "theirs" this time
get(pd, "off1")["unit_price"] = 41; get(laptop2.data_for_user("Pat"), "off1")["unit_price"] = 42
phone.save("Pat", pd); laptop2.save("Pat", laptop2.data_for_user("Pat"))
phone.sync("Pat"); laptop2.sync("Pat"); c = laptop2.conflicts("Pat")[0]
laptop2.resolve("Pat", c["kind"], c["key"], "theirs"); laptop2.sync("Pat")
assert get(laptop2.data_for_user("Pat"), "off1")["unit_price"] == 41 == get(server(), "off1")["unit_price"]
laptop2.resolve("Pat", "purchases", "does-not-exist", "mine")        # harmless

# --- an edit made while the request is in flight is kept, then uploaded
pd["purchases"].append(buy("m1", 1)); phone.save("Pat", pd)
phone.sync("Pat", during=lambda: get(pd, "m1").update(unit_price=9))
assert get(pd, "m1")["unit_price"] == 9 and phone.pending_count("Pat") == 1
phone.sync("Pat"); assert get(server(), "m1")["unit_price"] == 9 and phone.pending_count("Pat") == 0

# --- only one sync at a time
import threading
def slow(): 
    try: phone.sync("Pat"); raise SystemExit("ran twice")
    except D.SyncBusy: pass
    try: phone.resolve("Pat", "purchases", "x", "mine"); raise SystemExit("resolved during sync")
    except D.SyncBusy: pass
phone.sync("Pat", during=slow)

# --- password changed elsewhere: sync stops, records and pending work stay, signing in again resumes
pd["purchases"].append(buy("keep", 3)); phone.save("Pat", pd)
server_store.change_password("Pat", "password3")
try: phone.sync("Pat"); raise SystemExit("old token worked")
except D.SessionExpired: pass
assert get(phone.data_for_user("Pat"), "keep") and phone.pending_count("Pat") == 1
try: phone.sign_in("Pat", "password2"); raise SystemExit("old password worked")
except D.AuthError: pass
phone.sign_in("Pat", "password3"); assert get(server(), "keep") and phone.pending_count("Pat") == 0
assert phone.sign_in("Pat", "password3")["offline"] is False

# --- sign out: token stops working, records stay, unlock still works offline
token = phone.state["accounts"]["pat"]["token"]; phone.sign_out("Pat")
assert phone.remembered_user() is None and not phone.has_session("Pat")
assert transport("POST", "/api/sync", {"changes": []}, token)[0] == 401
try: phone.sync("Pat"); raise SystemExit("synced signed out")
except D.SessionExpired: pass
net["up"] = False; assert phone.sign_in("Pat", "password3", remember=False)["offline"] and phone.remembered_user() is None
net["up"] = True

# --- emailing switched on: an account without a verified email is told to do it on the website
os.environ.update(SMTP_USER="app@example.com", SMTP_PASSWORD="x")
try: new_device().sign_in("Admin", "password1"); raise SystemExit("signed in without email")
except D.AuthError as e: assert "website" in str(e) and "email" in str(e).lower(), str(e)
os.environ.pop("SMTP_USER"); os.environ.pop("SMTP_PASSWORD")

# --- admin account on a device works the same and never sees Pat's records
adm = new_device(); adm.sign_in("Admin", "password1"); assert not adm.data_for_user("Admin")["purchases"]

# --- damaged file: backup is used; if both are damaged nothing is overwritten
f = phone.path; assert os.path.exists(f + ".bak")
open(f, "w").write("{broken"); assert get(new_device(phone.folder).data_for_user("Pat"), "keep")
open(f + ".bak", "w").write("{broken")
try: new_device(phone.folder); raise SystemExit("started over a damaged file")
except D.StateDamaged: pass
assert open(f).read() == "{broken"

# --- random stress: devices restart, go offline, resolve conflicts; all must end identical
for seed in range(25):
    random.seed(seed); name = f"S{seed}"
    server_store.add_user(name, "password9")
    folders = [tempfile.mkdtemp() for _ in range(3)]
    devs = []
    for fo in folders:
        x = new_device(fo); x.sign_in(name, "password9"); devs.append(x)
    for step in range(50):
        i = random.randrange(3); x = devs[i]
        op = random.choice(["add", "edit", "del", "sync", "sync", "choose", "restart", "toggle"])
        ps = x.data_for_user(name)["purchases"]
        if op == "add": ps.append(buy(f"{seed}-{step}"))
        elif op == "edit" and ps: random.choice(ps)["unit_price"] = random.randint(1, 9)
        elif op == "del" and ps: ps.remove(random.choice(ps))
        elif op == "toggle": net["up"] = not net["up"]
        elif op == "restart": devs[i] = x = new_device(folders[i])
        elif op == "choose" and x.conflicts(name):
            c = random.choice(x.conflicts(name)); x.resolve(name, c["kind"], c["key"], random.choice(["mine", "theirs"]))
        elif op == "sync":
            try: x.sync(name)
            except D.NetworkError: pass
        if op in ("add", "edit", "del"): x.save(name, x.data_for_user(name))
    net["up"] = True
    for _ in range(4):
        for x in devs:
            x.sync(name)
            for c in x.conflicts(name): x.resolve(name, c["kind"], c["key"], "theirs")
    want = S.flatten(server(name))
    for x in devs:
        assert S.flatten(x.data_for_user(name)) == want and not x.pending_count(name) and not x.conflicts(name), seed
print("all device store tests passed")
