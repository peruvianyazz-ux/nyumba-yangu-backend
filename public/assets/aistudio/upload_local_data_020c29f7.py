"""
Optional, run ONCE on your own computer: copies your existing accounts and data
to the online storage used by the Vercel app.

    1. Set KV_REST_API_URL and KV_REST_API_TOKEN (copy them from your Vercel project).
    2. python upload_local_data.py              (skips anything already online)
       python upload_local_data.py --overwrite  (replaces what is online)

Run it BEFORE creating any account on the hosted app. Stop the local app first.
"""

import glob
import json
import os
import sys

from cloud_storage import DATA_KEY_PREFIX, USERS_KEY, RedisStorage

APP_DIR = os.environ.get("HOUSEHOLD_DATA_DIR") or os.path.join(os.path.expanduser("~"), "HouseholdTracker")


def main():
    storage = RedisStorage.from_env()
    if not storage:
        sys.exit("Set KV_REST_API_URL and KV_REST_API_TOKEN first.")
    users_file = os.path.join(APP_DIR, "household_users.json")
    if not os.path.exists(users_file):
        sys.exit(f"No accounts found in {APP_DIR}")

    files = [(USERS_KEY, users_file)]
    for path in glob.glob(os.path.join(APP_DIR, "users", "*.json")):
        files.append((DATA_KEY_PREFIX + os.path.splitext(os.path.basename(path))[0], path))

    overwrite = "--overwrite" in sys.argv
    if not overwrite and storage.get(USERS_KEY) is not None:
        sys.exit("The online app already has accounts. Nothing was uploaded.\n"
                 "To replace them with your local ones, add --overwrite.")

    # Accounts go last, so a half-finished upload can simply be run again.
    for key, path in files[1:] + files[:1]:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        if key == USERS_KEY:
            data["tokens"] = {}  # everyone signs in again on the new site
        storage._command("SET", key, json.dumps(data, ensure_ascii=False))
        print("Uploaded", os.path.basename(path))
    print("Done.")


if __name__ == "__main__":
    main()
