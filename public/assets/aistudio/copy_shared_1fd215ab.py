"""
Builds device/build_src/: the one folder you point the Android/Windows build at.
It holds the three device files plus copies of the shared files from the repo root, so there is
only ever ONE real copy of each shared file (the one in the repo root). Run it before every build:

    python device/copy_shared.py
"""

import os
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SHARED = ["household_app.py", "cloud_storage.py", "account_service.py", "messaging.py", "mailer.py", "sync_core.py", "summary_core.py", "statement_pdf.py"]
OUT = os.path.join(HERE, "build_src")

if os.path.isdir(OUT):
    shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT, exist_ok=True)
for name in SHARED:
    shutil.copy2(os.path.join(ROOT, name), os.path.join(OUT, name))
for name in ("device_app.py", "device_store.py"):
    shutil.copy2(os.path.join(HERE, name), os.path.join(OUT, name))
shutil.copy2(os.path.join(HERE, "device_main.py"), os.path.join(OUT, "main.py"))
if os.path.isdir(os.path.join(ROOT, "assets")):
    shutil.copytree(os.path.join(ROOT, "assets"), os.path.join(OUT, "assets"), dirs_exist_ok=True)
print("Ready:", OUT)
