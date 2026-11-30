"""Runs every test. From the repo root:  python tests/run_all.py"""
import os, subprocess, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
bad = 0
for name in ("test_sync", "test_api", "test_accounts", "test_api_accounts", "test_device_store", "test_device_app", "test_device_features"):
    r = subprocess.run([sys.executable, os.path.join("tests", name + ".py")], cwd=root, capture_output=True, text=True)
    last = (r.stdout.strip().splitlines() or ["(no output)"])[-1]
    print(("PASS  " if r.returncode == 0 else "FAIL  ") + name + "  " + last)
    if r.returncode:
        bad += 1; print(r.stdout[-1500:], r.stderr[-1500:])
sys.exit(bad)
