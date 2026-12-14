# Maze — Practical Threat Model (WP02 Security Baseline)

- **Document ID**: WP02-TM
- **Audit Date**: 2026-12-13
- **Repository Commit**: `UNVERIFIED` (no `.git` directory present in workspace)
- **Scope**: Public web & marketplace, Consumer app & E2EE vault, Business POS & ERP/eTIMS backend (`worker/index.ts`, `worker/modules/*`), shared clients (Web, Capacitor Android, Electron Windows), and CI/CD pipelines (`.github/workflows/*`).

---

## 1. Threat Actors

| Actor | Capability / Access Level | Primary Objectives |
| :--- | :--- | :--- |
| **External Unauthenticated Attacker** | Public internet access to Workers, webhooks, marketplace, and signup endpoints. | Spoof payment callbacks; harvest free Enterprise/eTIMS entitlements via `dev1`–`dev21` if unclaimed; abuse public marketplace promo claims; perform CSRF if cross-origin conditions align. |
| **Untrusted / Malicious Staff or Physical POS Intruder** | Physical/browser access to an already-authenticated shared POS terminal (DevTools, local proxy, `sessionStorage`/`localStorage` access). | Escalate from `cashier`/`accountant` to `owner` by omitting/tampering `x-staff-role`; steal Bearer token (`localStorage` in native/Electron); exfiltrate shop secrets/records or alter prices/settlements. |
| **Compromised / Malicious Business Tenant** | Authenticated `vendor` account (`sync.write`, `sales.create`, `reports.view`, AI Vision proxy, storage uploads). | Upload active HTML/SVG via `/api/v2/storage/*` to attack owners/admins/customers (XSS); abuse SSRF gaps in `custom_endpoint_url`; bloat `D1JobBus` queue. |
| **Malicious Upstream File / Link Sender** | Supplies crafted `.xlsx`/`.xls` statement or external link opened by a business user / Electron desktop client. | Trigger client-side `xlsx@0.18.5` Prototype Pollution or ReDoS in `BankReconciliationConsole.tsx`; abuse Electron `shell.openExternal` or auto-selected Bluetooth/Serial/HID hardware. |
| **Privileged Insider / Compromised Admin or CI Maintainer** | Platform `admin` session or GitHub repository/tag-push access. | Trigger `/api/admin/test-accounts` in prod; read/modify arbitrary tenant records without read-only/audit split; inject unpinned dependencies or distribute unsigned/mismatched client binaries. |

---

## 2. Threat Scenarios (`TM-01` – `TM-12`)

### TM-01: Cross-Origin Credentialed Abuse & Skippable CSRF Checks
- **Assets**: `A-01` | **Boundary**: `TB-01` | **Requirements**: `SR-01` | **Risk**: `R-06`
- **Verified Code Facts `[FACT-CODE]`**:
  - `isAllowedCorsOrigin` (`worker/index.ts:2167-2180`) permits **every** `https:` origin, and `withCors` (`2182-2195`) reflects `Origin` with `Access-Control-Allow-Credentials: true` and allows `X-Requested-With, X-Staff-Role, Authorization`.
  - `assertCsrfIfCookie` (`worker/index.ts:820-833`, `guards.ts:131-144`, `storage/routes.ts:73-89`) skips validation whenever `X-Requested-With` is present and compares `Origin` against `X-Forwarded-Host || Host`.
  - Worker sets `SameSite=Lax; HttpOnly; Secure` (`worker/index.ts:792-801`), whereas legacy `server.ts:97, 108` sets `SameSite=None; Secure; Partitioned`.
- **Attack Path `[INFERRED]`**: If an attacker lures an authenticated user onto a third-party `https://` origin and either a cross-site fetch executes (under `SameSite=None` if `server.ts` is exposed, or via a same-site/subdomain origin under `SameSite=Lax`), CORS + `X-Requested-With` bypasses allow state-changing API requests using the victim's cookie.

### TM-02: Shared-POS Cashier-to-Owner Privilege Escalation
- **Assets**: `A-02`, `A-03` | **Boundary**: `TB-02` | **Requirements**: `SR-02` | **Risk**: `R-02`
- **Verified Code Facts `[FACT-CODE]`**:
  - `POST /api/business/staff/verify-pin` (`worker/index.ts:9538-9571`) lacks route rate limiting and returns `{ ok, unlocked_owner, staff }` without minting a staff-scoped session token.
  - `BusinessApp.tsx:998-999, 6543-6566` keeps the owner `session.token` in JS memory (and `localStorage` under `NATIVE_TOKEN_KEY` on native/Electron shells at `src/lib/api.ts:188-205`) while persisting `activeCashier` in browser `sessionStorage`.
  - `v2Request` (`src/lib/v2Fetch.ts:123-128`) transmits `x-staff-id` and `x-staff-role`.
  - Backend `resolveEffectiveRole` (`worker/modules/_shared/guards.ts:170-190`) only enforces `'manager' | 'cashier' | 'accountant' | 'auditor'` when sent in `x-staff-role`, otherwise defaulting to `'owner'` (`line 188`). Legacy Worker endpoints rely on `assertNotReadOnlyStaffEdge` (`worker/index.ts:2452-2457`), which only rejects `'accountant'` and `'auditor'`.
- **Attack Path `[INFERRED]`**: An actor with DevTools, local proxy, or shell access on an **already-authenticated shared POS terminal** strips/modifies `x-staff-role` or alters `sessionStorage` to execute full owner-level accounting, payout, staff, eTIMS, and Daraja/Card config mutations—or brute-forces 4-digit staff PINs without endpoint throttling.

### TM-03: Missing Vendor Role Gate on `/api/business/state` & Unaudited Admin Cross-Tenant Access
- **Assets**: `A-03` | **Boundary**: `TB-06` | **Requirements**: `SR-03` | **Risk**: `R-08`
- **Verified Code Facts `[FACT-CODE]`**:
  - `GET /api/business/state` (`worker/index.ts:6317-6339`) calls `requireSession(request, env)` and queries `vendor_states` bound to `user.uid`, without checking `user.role === 'vendor' || user.admin`. (v2 routes correctly enforce `requireBusiness` in `guards.ts:188-189`.)
  - Across v2 routes (`resolveBusinessId` in `guards.ts`, `storage/routes.ts`, `jobs/routes.ts:30-43`), `ctx.role === 'admin'` may pass any arbitrary `business_id` for read and write operations without a read-only `support` tier or mandatory tamper-evident access audit log.
- **Attack Path `[INFERRED]`**: A consumer account can initialize/query its own `vendor_states` doc via legacy `/api/business/state` (no cross-tenant leakage because `uid` is bound to session), while a compromised or rogue platform `admin` can silently read or mutate any tenant's ledger, documents, or jobs across the platform without least-privilege `support` controls.

### TM-04: Stored Active Content / XSS via `/api/v2/storage/*` & Unescaped Thermal Print Helper
- **Assets**: `A-01`, `A-06` | **Boundary**: `TB-04` | **Requirements**: `SR-06` | **Risk**: `R-03`
- **Verified Code Facts `[FACT-CODE]`**:
  - Contrast across upload routes: `POST /api/v2/document-intelligence/extract` (`worker/modules/documentIntelligence/routes.ts:58-64, 263-290, 595`) strictly allows `ALLOWED_DOC_MIMES` (`jpeg`, `png`, `webp`, `gif`, `pdf`), and `POST /api/media/upload` (`worker/modules/storage/routes.ts:465-474`) strictly enforces `image/(webp|jpeg|png)`.
  - However, `POST /api/v2/storage/documents` (`657-711`), `/receipts/archive` (`713-766`), and `/reports/export` (`768-828`) use `sanitizeMimeType` (`src/shared/storage/service.ts:27-38`), which allows any `type/subtype` (`MIME_EXTENSIONS` includes `'text/html': '.html'` at line `18`).
  - `GET /api/v2/storage/signed?token=...` (`storage/routes.ts:891-906`) serves stored blobs on the primary Worker origin with `Content-Type: fetched.document.mime_type` and `Content-Disposition: inline`; `GET /api/v2/storage/documents/:id` (`830-844`) sets `mime_type` with no `Content-Disposition: attachment`.
  - `withSecurityHeaders` (`worker/index.ts:742-756`) sends `X-Content-Type-Options: nosniff` (stops MIME sniffing, **not** explicit `text/html`/`image/svg+xml` execution) and omits `Content-Security-Policy` and `X-Frame-Options`.
  - Exported `printThermalReceiptDocument` (`src/lib/pdfGenerator.ts:66, 87-93`) assigns `receiptHtml` directly to `container.innerHTML`. (Standard built-in thermal Z-report generators use `escapeHtml`.)
- **Attack Path `[INFERRED]`**: An authenticated business user/staff member uploads an HTML or SVG document with `mime_type: "text/html"` or `"image/svg+xml"` and tricks an owner, admin, or customer into opening the `/api/v2/storage/signed?token=...` link. The browser executes attacker JavaScript on Maze's primary origin, stealing `NATIVE_TOKEN_KEY` (if native/Electron) or executing credentialed API requests via cookie + `X-Requested-With: maze-web`.

### TM-05: Unauthenticated / Spoofed Payment Callbacks & Cumulative Replay Activation Across Rails
- **Assets**: `A-04`, `A-05` | **Boundary**: `TB-03` | **Requirements**: `SR-04` (`SR-04A`–`SR-04D`) | **Risk**: `R-01`
- **Verified Code Facts `[FACT-CODE]`**:
  - **Platform STK callbacks** (`POST /api/mpesa/callback`, `POST /api/mpesa/platform-callback/*` at `worker/index.ts:9821-9932`): no webhook token (callback URL uses predictable `${purpose}` suffix via `src/shared/platformStk.ts`), no code-level gateway IP allowlist, no callback-time call to `queryPlatformStkStatus`. `subscription_payments` is updated by `WHERE id = ?` without `AND status = 'pending'` (`9876`), and `ResultCode === 0` unconditionally triggers `activateEtimsAddonEdge` (`3409-3457`) or `activatePaidSubscriptionEdge` (`3503-3595`), each extending future `etims_expires_at` / `subscription_paid_until` by `30`/`365` days (`3417-3419, 3517-3522`). Polling route `/api/business/subscription/payment-status/:id` (`11555-11581`) also updates without `AND status = 'pending'`.
  - **Shop STK / C2B webhooks** (`POST /api/mpesa/shop-callback/:token`, `POST /api/mpesa/c2b/:token` at `10391-10462`): authenticate solely via static `daraja_wh:<hex16..64>` path token in `kv_store`; no IP allowlist; no webhook-time status verification (`queryTenantStkStatus` is called only in `/api/business/mpesa/stk-status/:id` at `10218`). `pos_stk_attempts` updates do not guard prior terminal state (`10428-10433`). `mpesa_c2b_pool` deduplicates `trans_id` inside a 100-item JSON array slice (`10442-10456`), meaning >100 subsequent transactions evict older `trans_id` entries from `mpesa_c2b_pool` (`[INFERRED]` mitigated in part by scanning `s.sales` at `10445-10450`).
  - **Card ECR webhook** (`POST /api/card/ecr-callback/:token` at `10684-10723`): authenticates solely via `card_ecr_wh:<hex16..64>` token; no gateway signature verification, no server-to-server status query (`ecr-status/:id` at `10666-10682` also only reads D1), and no terminal-state lock on `pos_card_attempts`.
  - **Marketplace order callback mismatch**: `POST /api/marketplace/orders` (`15540`) passes `callbackUrl: ${resolveWorkerBaseUrl(request)}/api/business/mpesa/c2b/${vUser.uid}` for `VENDOR_MPESA_STK`, which does not match any registered Worker route (`[FACT-CODE]`).
- **Unverified External/Deployment Conditions `[UNVERIFIED]`**:
  - Safaricom Daraja API native webhook signature support (absent in Maze code; authoritative Safaricom `developer.safaricom.co.ke` specification text and current gateway IP allowlist ranges are `[UNVERIFIED]` in this offline review), Cloud ECR gateway webhook signature features per `cloud_provider`, and live Cloudflare WAF IP filtering rules are `[UNVERIFIED]`.
- **Attack Path `[INFERRED]`**:
  1. An unauthenticated attacker sends forged `ResultCode: 0` payloads to `/api/mpesa/callback` or `/api/mpesa/platform-callback/subscriptions` with harvested/guessed `CheckoutRequestID`, or replays a captured `ResultCode: 0` callback, causing unlimited cumulative +30/+365 day subscription/eTIMS extensions.
  2. An attacker obtaining a shop/ECR webhook URL token (`daraja_wh:*` / `card_ecr_wh:*`) can mark `pos_stk_attempts`, `mpesa_c2b_pool`, or `pos_card_attempts` paid without money settling.
  3. Marketplace `VENDOR_MPESA_STK` orders fail to receive automatic STK callbacks at `/api/business/mpesa/c2b/:uid`, leaving orders awaiting manual reconciliation (reconciliation gap, not unauthorized auto-paid status).

### TM-06: Marketplace Claim Client-Trusted Discount (`0..80%`) & Public Endpoint Flooding
- **Assets**: `A-10` | **Boundary**: `TB-01` | **Requirements**: `SR-05` | **Risk**: `R-07`
- **Verified Code Facts `[FACT-CODE]`**:
  - `POST /api/marketplace/claims` (`worker/index.ts:15615-15655`) accepts unauthenticated public requests, takes client-supplied `body.discount_pct`, and clamps it directly via `Math.max(0, Math.min(80, Number(body.discount_pct || 10)))` (`15628`) without verifying against any vendor promotion rule, plus client-supplied `discount_kes` / `est_total_kes` (`15647-15648`).
  - Neither `POST /api/marketplace/orders` nor `POST /api/marketplace/claims` enforces D1/Edge distributed rate limiting or bot/CAPTCHA checks. (`/api/marketplace/orders` does recompute catalog SKU totals server-side.)
- **Attack Path `[INFERRED]`**: Anonymous callers spam fake COD/STK orders or mint arbitrary `80%` discount voucher claims against vendor storefronts.

### TM-07: AI Vision Custom Endpoint SSRF Bypass Gaps & Gemini Key in Query String
- **Assets**: `A-09` | **Boundary**: `TB-05` | **Requirements**: `SR-07` | **Risk**: `R-09`
- **Verified Code Facts `[FACT-CODE]`**:
  - `validateCustomEndpoint` (`worker/modules/documentIntelligence/visionProxy.ts:21-59`) explicitly permits `http://localhost` and `http://127.0.0.1`, blocks only literal `169.254.169.254`, `metadata.google.internal`, `10.*`, `192.168.*`, `172.16-31.*`, and omits `0.0.0.0`, `[::1]`, IPv6 link-local (`fe80::/10`)/ULA (`fc00::/7`), CGNAT (`100.64.0.0/10`), `.internal`/`.local` suffixes, and DNS-resolution/redirect checks (`fetch` at `186` follows HTTP 3xx redirects by default).
  - Gemini requests embed the key in URL query string (`?key=${encodeURIComponent(apiKey)}` at `121-124`) rather than the `x-goog-api-key` header.
- **Unverified Runtime Condition `[UNVERIFIED]`**: Whether Cloudflare Workers egress sandbox independently blocks private/loopback fetches in live deployment.

### TM-08: Plaintext D1 `kv_store` Secret-Generation Fallbacks When `Env` Secrets Unset
- **Assets**: `A-08` | **Boundary**: `TB-06` | **Requirements**: `SR-08A` | **Risk**: `R-05`
- **Verified Code Facts `[FACT-CODE]`**:
  - `resolveWorkerDarajaKekSecret` (`2934-2946`), `resolveWorkerCardKekSecret` (`2948-2962`), `resolveWorkerEtimsKekSecret` (`2964-2976`), `resolveWorkerLicenseSecret` (`2978-2992`), and `resolveStorageSigningSecret` (`worker/modules/storage/service.ts:113-140`) auto-generate random hex secrets and write them in plaintext to D1 `kv_store` (`sys:daraja_kek`, `sys:card_ecr_kek`, `sys:etims_kek`, `sys:license_hmac_key`, `sys:r2_signing_hmac_key`) whenever the corresponding `Env` secrets are omitted. (`cardEcr.ts:43-52` uses an in-memory `ephemeralCardKek` if `kekSecret` is empty.)
- **Unverified Runtime Condition `[UNVERIFIED]`**: Whether live Cloudflare production `Env` secrets are configured (if all secrets are provisioned in Cloudflare Dashboard/Wrangler secrets, these D1 `sys:*` fallbacks do not execute).

### TM-09: Seeded Test Accounts (`dev1`–`dev21`) & Self-Claimable Entitlement Exemption Without Production Guard
- **Assets**: `A-04` | **Boundary**: `TB-06` | **Requirements**: `SR-09` | **Risk**: `R-04`
- **Verified Code Facts `[FACT-CODE]`**:
  - `POST /api/admin/test-accounts` (`worker/index.ts:13722-13860`) requires `requireSession` + `if (!user.admin)` (`13723-13724`), and has **no** `ENVIRONMENT !== 'production'` check. Launching provisions 21 vendor accounts (`test_dev_01`..`test_dev_21`, usernames `dev1`..`dev21`) with hardcoded shared password `TEST_ACCOUNT_DEFAULT_PASSWORD = 'development'` (`src/shared/testAccounts.ts:5`, `worker/index.ts:13802`).
  - `isSubscriptionExemptAccount` (`src/shared/subscriptionEntitlements.ts:42-54`) grants full **Enterprise tier & `kra_etims = true` entitlement exemption** (`effectiveTier = 'enterprise'`, unlimited SKUs/branches/tills/staff at `139-158, 257-258, 311-318, 345`) when `isTestAccountUid(user?.uid) || isTestAccountUsername(user?.username)` (`/^dev([1-9]|1\d|2[01])$/i` at `testAccounts.ts:12-14`).
  - `isTestAccountUid` / `isTestAccountUsername` do **not** bypass authentication and do **not** grant admin (`admin = 0`, and `worker/index.ts:4553` prevents `test_dev_*` from auto-promoting to first admin).
  - **Self-Claimable Path**: `validateUsernamePolicy` (`src/shared/usernamePolicy.ts:1-35, 111-130`), used by `POST /api/signup` (`worker/index.ts:4407`) and `POST /api/username` (`4746`), does **not** reserve `dev1`–`dev21`.
- **Deployment Preconditions & Unverified Production State `[UNVERIFIED]`**:
  - If `dev1`–`dev21` are unclaimed in production, any ordinary user can register/rename to `dev1`–`dev21` (case-insensitive) and obtain free Enterprise + eTIMS entitlements (capped at 21 slots).
  - If an authenticated admin previously ran `POST /api/admin/test-accounts` (`launch`) in production, 21 exempt vendor accounts exist with public password `'development'`. Live production D1 state for `test_dev_*` and `dev1`–`dev21` is `[UNVERIFIED]`.

### TM-10: Weak `.mazebackup` Key Derivation & Missing AES-GCM AAD Binding
- **Assets**: `A-07` | **Boundary**: `TB-04` | **Requirements**: `SR-08B` | **Risk**: `R-11`
- **Verified Code Facts `[FACT-CODE]`**:
  - `src/lib/backupVault.ts:10-22, 60, 76-79` enforces a minimum backup password length of only `6` characters, derives keys with `PBKDF2-SHA256` at `100_000` iterations, and calls `crypto.subtle.encrypt({ name: 'AES-GCM', iv }, ...)` without `additionalData` (AAD) binding envelope metadata (`format`, `kdf`, `iterations`, `created_at`).

### TM-11: Isolate-Local Rate Limiting & Uncapped Per-Tenant D1 Job Enqueue
- **Assets**: `A-11` | **Boundary**: `TB-01` | **Requirements**: `SR-10` | **Risk**: `R-11`
- **Verified Code Facts `[FACT-CODE]`**:
  - `publicIpRateLimit` in `worker/index.ts` uses an in-memory isolate `Map` (non-shared across Cloudflare edge isolates/POPs).
  - `POST /api/v2/jobs/enqueue` (`worker/modules/jobs/routes.ts:123-179`) enforces `Idempotency-Key` deduplication (`134-141`) and business scoping (`127`), but enforces no per-tenant active/pending `jobs` queue cap.

### TM-12: Client-Side `xlsx@0.18.5` Parsing CVEs, Unpinned CI Installs, Ephemeral Android Signing & Electron Hardware/URL Risks
- **Assets**: `A-12` | **Boundary**: `TB-04`, `TB-07` | **Requirements**: `SR-11` | **Risk**: `R-10`
- **Verified Code Facts `[FACT-CODE]` / `[FACT-TEST]`**:
  - `package.json:46` & `bun.lock:949` specify `xlsx@0.18.5`; `bun audit` `[FACT-TEST]` reports 2 High CVEs (`GHSA-4r6h-8v6p-xvw6` Prototype Pollution, `GHSA-5pgg-2g8v-p4x9` ReDoS).
  - **Execution Contexts**: Zero imports of `xlsx` exist in `worker/` or `server/` (zero backend exposure). Five `src/lib/*Exports.ts` modules perform write-only client exports (`book_new`, `json_to_sheet`, `writeFile`). Only `src/components/bankReconciliation/BankReconciliationConsole.tsx:130, 143` passes untrusted user-uploaded files (`.xlsx`/`.xls`/`.csv`) directly into `XLSX.read(...)` inside the browser/Electron renderer.
  - **Android Signing**: `.github/workflows/build-apps.yml:44-47, 165-177` generates a **fresh ephemeral** RSA-2048 keystore `/tmp/maze-ci.keystore` per CI run with a hardcoded `-storepass` / `-keypass` literal password (redacted). Because the keystore is never persisted or uploaded, the primary risk is **APK signing continuity & update authenticity failure** across releases (not disclosure of a long-term release private key). Windows EXEs build with `CSC_IDENTITY_AUTO_DISCOVERY: 'false'` (`241`) (unsigned).
  - **CI Dependencies**: `package-lock.json` is absent in repository while `bun.lock` (`123,965` B) is present, causing `build-apps.yml:27-32, 208-229` to run unpinned `npm install --legacy-peer-deps`; `@capacitor/*`, `wrangler@4`, and Action `@v4` tags are unpinned. Live GitHub Actions secrets (`CLOUDFLARE_API_TOKEN`, `MAZE_ANALYTICS_API_KEY`, etc.) are `[UNVERIFIED]`.
  - **Electron Client**: `desktop/electron-main.cjs:89-121` allows `shell.openExternal(url)` for any `http://`/`https://` URL without host/policy confirmation and auto-selects the first Bluetooth/Serial/HID device (`deviceList[0]` / `portList[0]`) instead of prompting the user.
