import json
"""Tests native signup, email verification, rename, offline-queued chat, admin views, and PDF statement."""

import os
import re
from harness import *
import mailer

SENT = []
mailer._deliver = lambda m: SENT.append(m)
last_code = lambda: re.search(r"code is: (\d{6})", SENT[-1].get_content()).group(1)

os.environ.update(SMTP_USER="app@example.com", SMTP_PASSWORD="secret")
os.environ.pop("VERCEL", None)

# Old-style admin + email verification
server_store.add_user("Admin", "adminpass1")
adm = new_device()
try:
    adm.sign_in("Admin", "adminpass1")
    raise SystemExit("should ask for email")
except D.EmailRequiredError:
    pass
adm.set_email("Admin", "adminpass1", "admin@example.com")
adm.verify_email("Admin", "adminpass1", last_code())
assert adm.is_admin("Admin") is True

# Brand-new client signup on device
cl = new_device()
res = cl.start_signup("Amina", "amina@example.com", "password1")
assert res["pending"] is True
try:
    cl.sign_in("Amina", "password1")
    raise SystemExit("should be unverified")
except D.UnverifiedError:
    pass
cl.verify_email("Amina", "password1", last_code())
assert cl.is_admin("Amina") is False

# Username change on device keeps data & updates account name
d = cl.data_for_user("Amina")
d["purchases"].append(buy("p1", 250))
cl.save("Amina", d)
cl.sync("Amina")
assert cl.change_username("Amina", "Amina Ali") == "Amina Ali"
assert cl.remembered_user() == "Amina Ali" and get(cl.data_for_user("Amina Ali"), "p1")

# Offline-queued chat -> flushed online -> delivered -> read
net["up"] = False
q = cl.queue_message("Amina Ali", "Hello while offline")
assert q["queued"] is True and cl.chat_messages("Amina Ali")[-1]["queued"] is True
net["up"] = True
msgs = cl.fetch_thread("Amina Ali")
assert not cl.acct_q if hasattr(cl, "acct_q") else True
assert msgs[-1]["body"] == "Hello while offline" and not msgs[-1].get("queued")

threads = adm.fetch_threads("Admin")
row = next(t for t in threads if t["username"] == "Amina Ali")
assert row["unread"] == 2  # 1 username-change system note + 1 user message
adm.fetch_thread("Admin", row["uid"])
assert all(m["delivered"] for m in cl.fetch_thread("Amina Ali") if m["from"] == "user")
assert adm.mark_chat_read("Admin", row["uid"]) == 2
assert all(m["read"] for m in cl.fetch_thread("Amina Ali") if m["from"] == "user")

adm.queue_message("Admin", "Karibu Amina!", thread=row["uid"])
adm.flush_chat("Admin", row["uid"])
assert cl.poll_chat_mark("Amina Ali") is True
assert cl.unread_count("Amina Ali") == 1
assert cl.mark_chat_read("Amina Ali") == 1 and cl.unread_count("Amina Ali") == 0

# Admin read-only views
accts = adm.admin_accounts("Admin")
assert any(a["username"] == "Amina Ali" and a["purchases"] == 1 for a in accts)
detail = adm.admin_account("Admin", row["uid"])
assert detail["summary"]["total_spent"] == 250

# PDF statement
try:
    import statement_pdf
    pdf_bytes = statement_pdf.build_statement_pdf("Amina Ali", detail["data"])
    assert pdf_bytes.startswith(b"%PDF") and len(pdf_bytes) > 500
except ImportError:
    print("Note: install fpdf2 to verify PDF generation")

os.environ.pop("SMTP_USER", None)
os.environ.pop("SMTP_PASSWORD", None)

# Compression, legacy JSON backward compatibility, 300 products, units, and rev short-circuit
import cloud_storage as C
import sync_core as S

assert len(S.DEFAULT_PRODUCTS) == 300 and len({n.casefold() for n, _, _ in S.DEFAULT_PRODUCTS}) == 300
assert S.UNITS == ("ml", "L", "kg", "unit(s)")
legacy_json = json.dumps({"purchases": [{"id": "x1", "product": "Tomatoes", "qty": 2, "unit": "kg", "unit_price": 80}]})
assert C.decode(legacy_json)["purchases"][0]["unit"] == "kg"
compressed = C.encode({"purchases": [{"id": "x1"}]})
assert compressed.startswith("Z:") and C.decode(compressed)["purchases"][0]["id"] == "x1"

# Rev short-circuit: second sync with no edits returns changed=False
res1 = cl.sync("Amina Ali")
res2 = cl.sync("Amina Ali")
assert res2["changed"] is False and res2["sent"] == 0

# Static products stripped in wire/disk state, hydrated in memory
stripped = S.strip_static_products(cl.data_for_user("Amina Ali"))
assert stripped["products"] == [] and len(cl.data_for_user("Amina Ali")["products"]) == 300


# Community Market Prices + Admin Ads (zlib-compressed Redis keys & market:rev check)
m1 = cl.share_market_price("Amina Ali", {
    "product": "Vegetable Cooking Oil",
    "brand": "Elianto",
    "qty": 2,
    "unit": "L",
    "store": "Naivas Westlands",
    "price": 620,
    "anonymous": False,
})
assert m1["display_name"] == "Amina Ali" and m1["brand"] == "Elianto" and m1["unit"] == "L"
m2 = cl.share_market_price("Amina Ali", {
    "product": "White Maize Flour (Unga)",
    "brand": "Jogoo",
    "qty": 2,
    "unit": "kg",
    "store": "Quickmart",
    "price": 175,
    "anonymous": True,
})
assert m2["display_name"] == "Anonymous"
assert DB[C.MARKET_PRICES_KEY].startswith("Z:")

feed1 = cl.fetch_market("Amina Ali")
assert len(feed1["prices"]) == 2 and feed1["prices"][0]["brand"] == "Jogoo"
feed2 = cl.fetch_market("Amina Ali")
assert feed2["rev"] == feed1["rev"] and len(feed2["prices"]) == 2

# Non-admin cannot manage ads; Admin can publish, toggle, edit, and delete ads
try:
    cl.admin_save_ad("Amina Ali", {"title": "Nope", "description": "x", "sponsor": "y"})
    raise SystemExit("non-admin created ad")
except D.AuthError:
    pass

ads, r1 = adm.admin_save_ad("Admin", {
    "title": "Weekend Maize Flour Offer",
    "description": "Save on 2kg fortified maize meal across Nairobi branches.",
    "sponsor": "Naivas",
    "link_url": "https://example.com/offer",
    "image_url": "",
    "active": True,
})
assert len(ads) == 1 and DB[C.MARKET_ADS_KEY].startswith("Z:")
feed3 = cl.fetch_market("Amina Ali")
assert feed3["rev"] == r1 and len(feed3["ads"]) == 1 and feed3["ads"][0]["title"] == "Weekend Maize Flour Offer"

ads, r2 = adm.admin_toggle_ad("Admin", ads[0]["id"])
assert ads[0]["active"] is False
feed4 = cl.fetch_market("Amina Ali")
assert feed4["rev"] == r2 and feed4["ads"] == []

ads, _ = adm.admin_delete_ad("Admin", ads[0]["id"])
assert ads == []


# Admin-editable Help & Policies (`app:policies`), quiet badge dot, and PDF docs
assert S.is_newer_version("1.0.2", "1.0.1") is True
assert S.is_newer_version("1.0.1", "1.0.1") is False
assert cl.has_unseen_update("Amina Ali") is False

try:
    cl.admin_save_policies("Amina Ali", {"latest_android_version": "9.9.9"})
    raise SystemExit("non-admin edited policies")
except D.AuthError:
    pass

saved_pol = adm.admin_save_policies("Admin", {
    "latest_android_version": "1.0.2",
    "android_download_url": "https://maze-releases.vercel.app/v1.0.2",
    "setup_guide": "Custom Setup Guide text",
    "privacy_policy": "Custom Privacy Policy text",
    "ad_policy": "Custom Advertising Policy text",
})
assert DB[C.POLICIES_KEY].startswith("Z:")
assert saved_pol["latest_android_version"] == "1.0.2"

# Next normal sync delivers updated policies without extra polling, lighting up quiet dot
sync_pol_res = cl.sync("Amina Ali")
assert sync_pol_res["changed"] is False
assert cl.policies("Amina Ali")["latest_android_version"] == "1.0.2"
assert cl.has_unseen_update("Amina Ali") is True
cl.mark_update_seen("Amina Ali")
assert cl.has_unseen_update("Amina Ali") is False

# Server /docs/*.pdf routes + public /api/policies
from app import app; _client = TestClient(app)
assert _client.get("/api/policies").json()["policies"]["latest_android_version"] == "1.0.2"
try:
    import fpdf  # noqa: F401
    r_guide = _client.get("/docs/Maze_User_and_Setup_Guide.pdf")
    r_priv = _client.get("/docs/Maze_Privacy_Policy.pdf")
    assert r_guide.status_code == 200 and r_guide.content.startswith(b"%PDF")
    assert r_priv.status_code == 200 and r_priv.content.startswith(b"%PDF")
except ImportError:
    pass

# Branding, Privacy Policy, Terms of Service, Sign-up Consent & Self-Delete
assert S.COPYRIGHT_NOTICE == "© 2026 Maze Technologies Limited. All rights reserved."
assert "Maze Technologies Limited" in S.DEFAULT_PRIVACY_POLICY and "not sell" in S.DEFAULT_PRIVACY_POLICY.lower()
assert "License Grant" in S.DEFAULT_TERMS_OF_SERVICE and "Liability Disclaimer" in S.DEFAULT_TERMS_OF_SERVICE

try:
    import fpdf  # noqa: F401
    r_terms = _client.get("/docs/Maze_Terms_of_Service.pdf")
    assert r_terms.status_code == 200 and r_terms.content.startswith(b"%PDF")
except ImportError:
    pass

# Explicit accepted_terms=False must be blocked
try:
    cl.start_signup("NoTerms", "noterms@example.com", "password1", accepted_terms=False)
    raise SystemExit("signup allowed without accepting terms")
except D.AuthError:
    pass

# In-app permanent account & cloud data deletion
os.environ.update(SMTP_USER="app@example.com", SMTP_PASSWORD="secret")
del_dev = new_device()
del_dev.start_signup("TempUser", "temp@example.com", "password1", accepted_terms=True)
del_dev.verify_email("TempUser", "password1", last_code())
del_uid = server_store.get_user("TempUser")["uid"]
td = del_dev.data_for_user("TempUser")
td["purchases"].append(buy("t1", 99))
del_dev.save("TempUser", td)
del_dev.sync("TempUser")
assert C.DATA_KEY_PREFIX + del_uid in DB
try:
    del_dev.delete_account("TempUser", "wrong-pass")
    raise SystemExit("deleted account with wrong password")
except D.DeviceError:
    pass
del_dev.delete_account("TempUser", "password1")
assert server_store.get_user("TempUser") is None
assert (C.DATA_KEY_PREFIX + del_uid) not in DB
assert del_dev.get_user("TempUser") is None
os.environ.pop("SMTP_USER", None)
os.environ.pop("SMTP_PASSWORD", None)

print("all device feature tests passed")



