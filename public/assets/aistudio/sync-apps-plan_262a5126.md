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

## Remaining
1. Try step 2 on the live site (`/api/ping` first), then with a test account.
3. On-device storage, offline sign-in, sync status, conflict choice screen.
4. Messages, account administration and admin viewing in the device apps.
5. Windows package for Microsoft Store; Android APK (same signing key for every update).
