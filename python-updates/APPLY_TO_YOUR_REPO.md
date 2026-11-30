# Applying These Updates to Your Existing Python/Flet Repository

This folder (`python-updates/`) contains drop-in updated modules matching your original repository layout for **Vercel (Web + Stateless API)**, **Windows (`Maze-Setup.exe`)**, and **Android (`.apk`)**.

## 1. Files to Replace in Your Repository

Copy each file from `python-updates/` over the matching file in your repository:

| Drop-in File | Destination in Your Repo | Summary of Updates |
|---|---|---|
| `python-updates/sync_core.py` | `sync_core.py` | `APP_VERSION = "1.0.2"`, `CATEGORIES` (11 categories), `NO_DEPLETE_CATEGORIES`, **500 Kenyan household products** (`Beddings`, `Electronics`, `Clothes`, `Tools`, `Utilities`, `Medicine` + original 5), `owner_uid` market entry support, clean policy wording without internal jargon |
| `python-updates/cloud_storage.py` | `cloud_storage.py` | Added `RESET_KEY_PREFIX` (`hh:reset:`) for password recovery OTP codes |
| `python-updates/mailer.py` | `mailer.py` | Added `send_reset_code()` email template alongside `send_code()` |
| `python-updates/account_service.py` | `account_service.py` | Added `start_password_reset()` and `confirm_password_reset()` (6-digit OTP via Gmail/SMTP) |
| `python-updates/sync_api.py` | `sync_api.py` | Added `POST /api/forgot-password/start`, `POST /api/forgot-password/confirm`, `POST /api/market/prices/delete`, `DELETE /api/market/prices/{price_id}`, and `viewer_uid`/`is_mine` market feed privacy |
| `python-updates/household_app.py` | `household_app.py` | Searchable product selector (`_product_picker`) across Purchases, Shopping Planner, and Market Prices; selective depletion (`Medicine` & `Utilities` tracked, `Beddings`/`Electronics`/`Clothes`/`Tools`/`Miscellaneous` skipped); optional `brand` field; formal Login UI + Forgot Password flow; Market price ownership & admin moderation notices; mobile-safe Ads Manager dialog |
| `python-updates/device/device_store.py` | `device/device_store.py` | Added `start_password_reset()`, `confirm_password_reset()`, and `delete_market_price()` API methods |
| `python-updates/device/device_app.py` | `device/device_app.py` | `SYNC_EVERY = 1800` (30-min background polling alongside immediate sync on edits), formal Login + Forgot Password UI, Market price deletion UI, mobile-safe Ads Manager dialog |

## 2. Files You Do NOT Need to Change

Keep these existing files in your repo as-is:
- `app.py`, `admin_service.py`, `messaging.py`, `sync_service.py`, `statement_pdf.py`, `summary_core.py`
- `device/device_main.py`, `copy_shared.py`, `requirements.txt`, `vercel.json`
- `.github/workflows/build.yml`

## 3. Environment Variables (Vercel / Server)

Ensure your backend deployment has your Upstash and SMTP environment variables configured:
- `KV_REST_API_URL` / `UPSTASH_REDIS_REST_URL`
- `KV_REST_API_TOKEN` / `UPSTASH_REDIS_REST_TOKEN`
- `SMTP_USER` and `SMTP_PASSWORD` (for signup verification and password-reset OTP emails)

## 4. Verify & Rebuild

1. **Copy shared modules before packaging desktop/mobile** (if your workflow runs `copy_shared.py`):
   ```bash
   python device/copy_shared.py
   ```
2. **Deploy Vercel Web + Stateless API**:
   Push to `main` (or run `vercel --prod`).
3. **Build Windows (`Maze-Setup.exe`) & Android (`.apk`)**:
   Push your updated commit to trigger `.github/workflows/build.yml` (or run `flet build windows` / `flet build apk` locally after `python device/copy_shared.py`).
