# Maze® — Nyumba Yangu: Step-by-Step Multi-Platform Guide (Web PWA, Windows, Android)

This workspace runs a **stateless Express + TypeScript REST API (`/api/*`)** paired with an **offline-first React PWA** (`dist/`) that matches the exact Upstash Redis schema, zlib (`Z:`) compression, and PBKDF2-SHA256 authentication of your Python backend (`app.py`, `sync_api.py`, `cloud_storage.py`).

Because the API is 100% stateless and keeps every Redis key (`hh:users`, `hh:data:<uid>`, `hh:rev:<uid>`, `hh:msg:<uid>`, `market:prices`, `market:ads`, `app:policies`) identical, **Web PWA, Windows (`Maze-Setup.exe`), and Android (`.apk`) share the exact same live household accounts, market prices, ads, and support chat threads**.

---

## Step 1: Configure Environment Variables (Upstash Redis + Gmail SMTP)

Set these variables in your hosting provider (Vercel Project Settings -> Environment Variables) and in a local `.env` file when testing locally:

```env
UPSTASH_REDIS_REST_URL="https://YOUR-DB.upstash.io"
UPSTASH_REDIS_REST_TOKEN="YOUR_UPSTASH_REST_TOKEN"
HOUSEHOLD_KEY_PREFIX="hh"

SMTP_HOST="smtp.gmail.com"
SMTP_PORT="587"
SMTP_USER="mazeverif@gmail.com"
SMTP_PASSWORD="YOUR_16_CHAR_GMAIL_APP_PASSWORD"
SMTP_FROM="Maze <mazeverif@gmail.com>"
APP_NAME="Maze"
APP_TIMEZONE="Africa/Nairobi"
```

> **Note:** When running locally without `UPSTASH_REDIS_REST_*`, `server/storage.ts` automatically persists to `.maze-local-kv/` and logs 6-digit OTPs to the server console so every flow can be verified immediately.

---

## Step 2: Deploy the Stateless Web PWA & Shared API

1. Install & build locally to verify:
   ```bash
   npm install
   npm run build
   npm start
   ```
2. Deploy to **Vercel**:
   - Push this repository to GitHub and import it into Vercel (or run `vercel --prod`).
   - Vercel uses `vercel.json` to route `/api/*` to `server.ts` (stateless Node Express) and serve static PWA assets from `dist/`.
   - Confirm `/api/ping` returns `{"ok": true}` on your live URL (e.g., `https://your-maze-api.vercel.app`).

---

## Step 3: Align Windows (`Maze-Setup.exe`) & Android (`.apk`) Flet Clients

Your uploaded Python Flet app (`device/device_app.py`, `device/device_store.py`, `sync_core.py`, `sync_api.py`) uses pure `Authorization: Bearer <token>` headers and calls the exact `/api/*` endpoints implemented by `server.ts`.

To bring all 6 new features to your Windows and Android builds while protecting Upstash free-tier command limits:

### 3.1 Point `device_app.py` / Build Secret to Your Stateless API URL
Set `CLOUD_URL` (and GitHub Actions secret `CLOUD_URL`) to your deployed server origin:
```python
CLOUD_URL = os.environ.get("HOUSEHOLD_SYNC_URL", "https://your-maze-api.vercel.app")
```

### 3.2 Update Sync Interval for Native Devices (`device/device_app.py`)
In `device/device_app.py`, set the background polling timer to **30 minutes** (`1800` seconds) alongside immediate sync on local mutations (`EDIT_DEBOUNCE = 1.5`):
```python
SYNC_EVERY = 1800
```
*(Web PWA polls every `300s` only while visible in the browser tab.)*

### 3.3 Port the 6 Feature Updates to the Flet Source (`device_app.py` / `device_store.py`)
1. **Forgot Password / OTP Reset**:
   - Add `start_password_reset(identifier)` -> `POST /api/forgot-password/start` with `{"identifier": ...}`
   - Add `confirm_password_reset(identifier, code, new_password)` -> `POST /api/forgot-password/confirm` with `{"identifier": ..., "code": ..., "new_password": ...}`
   - Add a `"Forgot password?"` `TextButton` on the Sign-In view in `household_app.py`.
2. **Anonymous Market Price Toggle**:
   - Include `"anonymous": bool(anon_switch.value)` in `POST /api/market/prices`.
   - `server.ts` automatically stores `owner_uid` internally, hides it from JSON responses, sets `display_name = "Anonymous"`, and sets `"is_mine": True` only for the author's token.
3. **Price Deletion & Admin Moderation (`device_store.py` & `household_app.py`)**:
   - Call `POST /api/market/prices/delete` with `{"id": entry["id"], "reason": reason_text}`.
   - Render a `Delete` icon button when `entry.get("is_mine")` is `True`, and a `Moderate` button when `self.is_admin` is `True` (opening a reason dialog that delivers the moderation notice privately to `hh:msg:<owner_uid>`).
4. **Optional Manual `brand` Field**:
   - Add an optional `brand` `ft.TextField` to Add/Edit Product, Log/Edit Purchase, Shopping Item, and Share Market Price dialogs, and include `p.get("brand", "").lower()` in search filters.
5. **Unclipped Mobile Ads Manager Button (`household_app.py`)**:
   - Wrap the Ads Manager dialog content in `ft.Column(..., scroll=ft.ScrollMode.AUTO, expand=True)` with `actions=[clear_btn, close_btn, save_btn]` outside the scroll container so `Publish Ad` / `Save Ad` is never pushed off-screen on narrow phones.
6. **Zero-Error PDF Export (`statement_pdf.py`)**:
   - Ensure `fpdf2>=2.8.0` is included in `requirements-device.txt` / PyInstaller `--collect-all fpdf` and `build.yml` for Windows/Android, while Web PWA generates A4 PDFs directly in-browser via `jspdf`.

---

## Step 4: Build & Distribute Android (`.apk`) and Windows (`Maze-Setup.exe`)

Using your `.github/workflows/build.yml`:
1. Ensure GitHub Repository Secrets include:
   - `CLOUD_URL`: `https://your-maze-api.vercel.app`
   - `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASS`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASS` (for release-signed APKs so updates install seamlessly without uninstalling).
2. Tag and push a release (`git tag v1.0.2 && git push --tags`):
   - **Android**: `flet build apk --product "Maze" ...` outputs `Maze-v1.0.2.apk`.
   - **Windows**: PyInstaller + Inno Setup outputs `Maze-Setup.exe`.
3. Sign in as Admin on the Web PWA -> **Account -> Admin Console -> Release Portal & Legal Policies** to publish `latest_android_version = "1.0.2"` and your release URL so all existing users see the update banner.
