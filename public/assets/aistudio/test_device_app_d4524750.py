"""Tests the device screens with a stand-in page (no window), against the real server code."""
import asyncio, tempfile
from unittest.mock import MagicMock
from harness import *
import flet as ft
import device_app as DA, household_app as HH

server_store.add_user("Admin", "password1"); server_store.add_user("Pat", "password2")
d0 = server("Pat"); d0["purchases"].append(buy("web1", 10)); server_store.save("Pat", d0)

def texts(control, out=None):
    """Every piece of text inside a control tree."""
    out = [] if out is None else out
    if isinstance(control, ft.Text) and control.value: out.append(str(control.value))
    for name in ("controls", "actions"):
        for child in getattr(control, name, None) or []: texts(child, out)
    for name in ("content", "title", "label"):
        child = getattr(control, name, None)
        if isinstance(child, ft.Control): texts(child, out)
    return out

def make_app(store, width=400):
    page = MagicMock(); page.width = width; page.web = True; page.theme_mode = ft.ThemeMode.LIGHT
    page.shown = []; page.show_dialog = lambda d: page.shown.append(d)
    HH._STORE = store
    return DA.DeviceApp(page), page
run = asyncio.run

# ---- describing records
assert DA.describe("purchases", None) == "Deleted"
assert "Rice (2kg)" in DA.describe("purchases", buy("x", 150)) and "Ksh 150" in DA.describe("purchases", buy("x", 150))
assert DA.describe("habit_day", True) == "Ticked" and "Milk" in DA.describe("shopping_items", {"product": "Milk", "qty": 2})
assert DA.title_of({"kind": "purchases", "key": "a", "mine": buy("a"), "theirs": None}).startswith("Purchase: Rice")
assert "Habit tick: Read" in DA.title_of({"kind": "habit_day", "key": "2026-11\x1fRead\x1f5", "mine": True, "theirs": None})
from datetime import datetime
assert DA.ago(None) == "never" and DA.ago(datetime.now().isoformat()) == "just now"

# ---- sign-in screen: wrong password, then right password; both screen sizes
store = new_device(); app, page = make_app(store)
run(app.start()); assert app.user is None and app.login_user.value == ""        # nobody remembered yet
app.login_user.value, app.login_pass.value = "Pat", "wrong-pass"; run(app._do_login(None))
assert app.user is None and "Wrong" in app.auth_error.value and app.login_pass.value == ""
app.login_user.value, app.login_pass.value = "Pat", "password2"; run(app._do_login(None))
assert app.user == "Pat" and get(app.data, "web1") and page.run_task.called
assert app.data is store.data_for_user("Pat")

# ---- status messages
def status(): return app._status()[2]
assert status().startswith("Synced just now")
app.data["purchases"].append(buy("n1", 5)); app._save_data()                    # a change made on the phone
assert status() == "1 change waiting to sync" and app.sync_wanted_at is not None
net["up"] = False; run(app._sync_now())
assert app.offline and status() == "Offline · 1 change waiting to sync" and not get(server(), "n1")
net["up"] = True; run(app._sync_now(manual=True))
assert not app.offline and status().startswith("Synced") and get(server(), "n1")
app.sync_busy = True; assert status() == "Syncing…"; app.sync_busy = False
app.sync_note = "The server had a problem."; assert "Will try again" in status(); app.sync_note = ""
assert app.status_bar in page.controls.insert.call_args[0] and page.controls.insert.call_args[0][0] == 1
app.sync_busy = True; run(app._sync_now()); app.sync_busy = False               # never two at once

# ---- changes arriving from another device refresh the screens
other = new_device(); other.sign_in("Pat", "password2")
od = other.data_for_user("Pat"); od["purchases"].append(buy("from-laptop", 7)); other.save("Pat", od); other.sync("Pat")
run(app._sync_now()); assert get(app.data, "from-laptop")

# ---- both layouts build, with the status bar each time
for width in (400, 1200):
    a, p = make_app(store, width); a.user = "Pat"; a.data = store.data_for_user("Pat"); a._build_main_ui(); a._refresh_all()
    assert p.controls.insert.called and a.status_label.value.startswith("Synced")

# ---- conflict: same purchase edited on both devices
get(app.data, "web1")["unit_price"] = 111; app._save_data()
get(od, "web1")["unit_price"] = 222; other.save("Pat", od); other.sync("Pat")
run(app._sync_now())
assert len(store.conflicts("Pat")) == 1 and "changed on two devices" in status() and app._status()[1] == HH.BRAND_RED
page.shown.clear(); app._open_conflicts_dialog(); dialog = page.shown[-1]
shown = texts(dialog); assert any("Purchase: Rice" in t for t in shown) and any("Ksh 111" in t for t in shown) and any("Ksh 222" in t for t in shown), shown
assert "On this device" in shown and "On your other device" in shown
# press "Keep this device's"
card = dialog.content.content.controls[0]; keep_mine = card.content.controls[-1].controls[0]
keep_mine.on_click(None)
assert not store.conflicts("Pat") and dialog.open is False and get(app.data, "web1")["unit_price"] == 111
run(app._sync_now()); assert get(server(), "web1")["unit_price"] == 111 and status().startswith("Synced")
page.shown.clear(); app._open_conflicts_dialog(); assert not page.shown                      # nothing to show
assert "Nothing to choose" in page.overlay.append.call_args[0][0].content.value

# ---- "keep the other", and "keep all"
for pick, mine_v, theirs_v in (("theirs", 301, 401), ("all-mine", 501, 601)):   # new values each round, or nothing differs
    run(app._sync_now()); other.sync("Pat"); od = other.data_for_user("Pat")          # both start in step
    get(app.data, "web1")["unit_price"] = mine_v; app._save_data()                    # edited here, not yet sent
    get(od, "web1")["unit_price"] = theirs_v; other.save("Pat", od); other.sync("Pat")  # other device gets there first
    run(app._sync_now())
    assert len(store.conflicts("Pat")) == 1 and get(server(), "web1")["unit_price"] == theirs_v
    page.shown.clear(); app._open_conflicts_dialog(); dialog = page.shown[-1]
    if pick == "theirs":
        card = dialog.content.content.controls[0]; card.content.controls[-1].controls[1].on_click(None)   # "Keep the other"
        assert get(app.data, "web1")["unit_price"] == theirs_v
        run(app._sync_now()); assert get(server(), "web1")["unit_price"] == theirs_v
    else:
        dialog.actions[0].on_click(None)                                              # "Keep all of this device's"
        assert get(app.data, "web1")["unit_price"] == mine_v
        run(app._sync_now()); assert get(server(), "web1")["unit_price"] == mine_v
    assert not store.conflicts("Pat") and status().startswith("Synced")
    other.sync("Pat"); assert get(other.data_for_user("Pat"), "web1")["unit_price"] == get(server(), "web1")["unit_price"]
od = other.data_for_user("Pat")

# ---- account box and sign out (with something unsynced -> asks first)
page.shown.clear(); app._open_account_dialog(); box = page.shown[-1]; t = texts(box)
assert "Signed in as Pat" in t and any("website" in x for x in t) and "Waiting to sync" in t
app.data["purchases"].append(buy("unsynced", 2)); app._save_data()
page.shown.clear(); app._open_account_dialog(); box = page.shown[-1]
box.actions[0].on_click(None)                                    # Sign out
asked = page.shown[-1]; assert "haven't synced" in " ".join(texts(asked)), texts(asked)
run(app._sign_out()); assert app.user is None and app._prefill == "Pat" and not store.has_session("Pat")
assert get(store.data_for_user("Pat"), "unsynced") and store.remembered_user() is None

# ---- sign in again with no internet: opens the copy on the device, then syncs once back online
net["up"] = False
app.login_user.value, app.login_pass.value = "Pat", "password2"; run(app._do_login(None))
assert app.user == "Pat" and app.offline is True and not store.has_session("Pat")
assert "Sign-in expired" in status()                              # no token yet: asks to sign in when online
net["up"] = True; app.user = None; app._show_login(); assert app.login_user.value == ""
app.login_user.value, app.login_pass.value = "Pat", "password2"; run(app._do_login(None))
assert app.user == "Pat" and not app.offline and get(server(), "unsynced") and status().startswith("Synced")

# ---- restart: remembered user opens straight in and syncs soon
app2, page2 = make_app(new_device(store.folder)); run(app2.start())
assert app2.user == "Pat" and app2.sync_wanted_at is not None

# ---- expired session (password changed elsewhere): records stay, bar says sign in again
server_store.change_password("Pat", "password3"); run(app2._sync_now())
assert app2.expired and "Sign-in expired" in app2._status()[2] and get(app2.data, "unsynced")
run(app2._status_clicked(None)); assert app2.user is None and app2._prefill == "Pat"

# ---- the build helper makes one folder from one copy of each file
import subprocess, sys, os, shutil
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
subprocess.run([sys.executable, os.path.join(root, "device", "copy_shared.py")], check=True, capture_output=True)
built = sorted(os.listdir(os.path.join(root, "device", "build_src")))
assert built == sorted(["account_service.py", "cloud_storage.py", "device_app.py", "device_store.py", "household_app.py",
                        "mailer.py", "main.py", "messaging.py", "statement_pdf.py", "summary_core.py", "sync_core.py", "assets"]), built
for req_asset in ("icon.png", "icon_android.png", "icon_windows.png", "splash.png", "favicon.png", "manifest.json"):
    assert os.path.isfile(os.path.join(root, "device", "build_src", "assets", req_asset)), req_asset
assert os.path.isfile(os.path.join(root, "device", "build_src", "assets", "icons", "app.ico"))

# ---- sign-up consent checkbox & About/legal links
app._show_signup()
assert app.signup_agree.value is False
app.signup_user.value = "ConsentTest"
app.signup_email.value = "consent@example.com"
app.signup_pass.value = app.signup_pass2.value = "password1"
run(app._do_signup(None))
assert "Terms of Service" in app.auth_error.value
shutil.rmtree(os.path.join(root, "device", "build_src"), ignore_errors=True)
print("all device app tests passed")
