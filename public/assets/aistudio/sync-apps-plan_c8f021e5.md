# Android and Windows apps with offline sync

## Decisions (2026-11-27)
- Each account sees only its own records (admin access as now). One account can be used on several devices.
- Windows: Microsoft Store. Android: APK shared directly.
- Same record edited on two devices: the user chooses which version to keep.

## Status
- Done: record-level merge (`sync_core.py`) and server sync logic (`sync_service.py`).
  Tested with a simulated database and simulated devices. Not connected to the live app, not deployed.
- The web app's saved record format does not need to change.

- Done (step 2): web addresses in `sync_api.py` (`/api/ping`, `/api/sign-in`, `/api/sync`, `/api/sign-out`),
  wrong-password limits kept in Upstash (5 per account, 30 per network address, per 5 minutes),
  and `HOUSEHOLD_KEY_PREFIX` so test records get their own key names. Tested with a simulated
  database and the real Flet app object; not yet tried against the live database or over a real network.

## Decisions (2026-11-28)
- Email: Gmail SMTP with an App Password (no domain needed); settings come from `SMTP_*` variables.
- Email verification replaces admin approval. Existing accounts add and verify an email once.
- Every account has a permanent `uid`; usernames can change. Admin gets a chat note when they do.
- Chat is one thread per client (`hh:msg:<uid>`), ids made on the device so resending is safe.

## Status (step 1, server) 
- Done: `uid`, email verification (`mailer.py`, `account_service.py`), username change, chat
  (`messaging.py`), admin read-only views (`admin_service.py`), statement numbers (`summary_core.py`),
  new addresses in `sync_api.py`, website updated to match. Tests: `test_accounts.py`, `test_api_accounts.py`.
  Tested with a simulated database and mailer; not yet against the live database or a real Gmail account.

## Status (step 3, device apps code)
- Done: `device/device_store.py` (saves on the device, offline unlock, sync, conflicts kept until chosen),
  `device/device_app.py` (the website screens plus sync status bar, conflict choice screen, account box),
  `device/device_main.py`, `device/copy_shared.py`. Tests: `tests/test_device_store.py`, `tests/test_device_app.py`
  (real server code, simulated database, stand-in page). Not run on a real phone or PC yet.

## Remaining
1. Deploy, set `SMTP_*`, try `/api/ping`, then a real sign-up and a real email.
3. Run the device app on a PC and a phone against the live site (a test account first).
4. Messages, account administration and admin viewing in the device apps.
5. Windows package for Microsoft Store; Android APK (same signing key for every update).
