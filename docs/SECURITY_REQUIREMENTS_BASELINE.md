# Maze — Security Requirements Baseline (WP02 Security Baseline)

- **Document ID**: WP02-SRB
- **Audit Date**: 2026-12-13
- **Reference Standard**: OWASP ASVS v4.0.3 (L1/L2) + Cloudflare Workers / D1 / R2 architectural controls.
- **Note on Enforcement**: Requirements below establish target security controls for WP03+ remediation. Do **not** alter runtime code under WP02.

---

## Summary of Security Requirements

### SR-01 — Strict CORS Origin Allowlist, Non-Bypassable CSRF & Consistent `SameSite` Cookie Policy
- **Maps to**: `TM-01` → `R-06` | **Assets**: `A-01` (`TB-01`)
- **Requirements**:
  1. Replace arbitrary `https:` origin acceptance in `isAllowedCorsOrigin` (`worker/index.ts:2167-2180`) with an explicit allowlist of production web, shop-subdomain, and native Capacitor/Electron origins before setting `Access-Control-Allow-Credentials: true`.
  2. Remove the unconditional `x-requested-with` bypass in `assertCsrfIfCookie` (`worker/index.ts:822`, `guards.ts:133`, `storage/routes.ts:75`); enforce strict `Origin` allowlist matching on all cookie-authenticated state-changing requests (`POST`/`PUT`/`PATCH`/`DELETE`), deriving host from canonical Worker request URL rather than untrusted `X-Forwarded-Host`.
  3. Standardize cookie policy across Worker and any transitional `server.ts` deployment to `HttpOnly; Secure; SameSite=Lax` (avoiding `SameSite=None` unless an explicit cross-site origin + strict CSRF token requirement exists).
- **Acceptance Criteria**: Negative tests confirm untrusted `https://evil.example` receives no `Access-Control-Allow-Credentials: true`, and cookie-authenticated mutating requests with `X-Requested-With` from untrusted `Origin` return `403`.

### SR-02 — Scoped Server-Issued Staff Sessions, Deny-by-Default Role Resolution & PIN Throttling
- **Maps to**: `TM-02` → `R-02` | **Assets**: `A-02`, `A-03` (`TB-02`)
- **Requirements**:
  1. Refactor `POST /api/business/staff/verify-pin` (`worker/index.ts:9538-9571`) to mint a server-signed or D1-persisted staff-scoped session token/claim bound to `staff_id` and `role` (or downgrade the active D1 session row on shared POS terminals), requiring owner password or manager PIN to re-elevate.
  2. Change `resolveEffectiveRole` (`worker/modules/_shared/guards.ts:170-190`) and legacy endpoints (`worker/index.ts:2452-2457`) to enforce **deny-by-default**: derive staff role strictly from server-verified session/token state, rejecting or ignoring client-asserted `x-staff-role` escalation and applying full cashier/read-only permission checks across both v1/legacy and v2 routes.
  3. Apply distributed D1/Edge rate limiting and progressive lockout per `(shop_uid, ip)` on `/api/business/staff/verify-pin`.
  4. Eliminate `localStorage` Bearer token persistence (`NATIVE_TOKEN_KEY` at `src/lib/api.ts:188-205`) in desktop/mobile shells in favor of OS-backed secure storage (`keytar`/SafeStorage in Electron, Android Keystore / EncryptedSharedPreferences in Capacitor) or `HttpOnly` cookie sessions.
- **Acceptance Criteria**: Negative tests confirm omitting or forging `x-staff-role` on a cashier-scoped session cannot invoke owner/manager mutations (`403`), and brute-force PIN attempts trigger `429`.

### SR-03 — Explicit Vendor Role Gate & Segregated Audited Admin / Support Access
- **Maps to**: `TM-03` → `R-08` | **Assets**: `A-03` (`TB-06`)
- **Requirements**:
  1. Enforce `user.role === 'vendor' || user.admin` on legacy `GET /api/business/state` (`worker/index.ts:6317`) and remaining legacy business routes (`403` for `consumer` accounts).
  2. Separate platform `admin` mutations from read-only `support` diagnostics; enforce explicit `X-Business-Id` / target-tenant audit logging (`actor_uid`, `target_business_id`, `route`, `reason`, `timestamp`) whenever `admin` accesses or mutates another tenant's data via `resolveBusinessId`.
- **Acceptance Criteria**: Consumer session gets `403` on `/api/business/state`; every cross-tenant admin access writes an immutable audit log record.

### SR-04 — Rail-Specific Payment Webhook Authentication, Server-Side Confirmation & Atomic Idempotent Settlement
- **Maps to**: `TM-05` → `R-01` | **Assets**: `A-04`, `A-05` (`TB-03`)
- **Cross-Rail Baseline**:
  - Note: Whether Safaricom Daraja API provides any native webhook HMAC signature capability and exact current Safaricom gateway IP ranges remain `[UNVERIFIED]` against primary `developer.safaricom.co.ke` specification text in this review; repository code implements neither signature verification nor IP allowlisting `[FACT-CODE]`.
  - Every payment rail MUST enforce: (1) unpredictable callback credentials, (2) provider source-IP allowlisting at Cloudflare WAF/Edge where supported and verified, (3) server-to-server transaction confirmation **where the relevant payment provider exposes a suitable verification mechanism** (and where such a mechanism is unavailable, enforce the strongest provider-supported callback authentication, signature verification, and payload-validation controls with that limitation explicitly documented), and (4) atomic terminal-state DB transitions with idempotent financial processing across all rails.
- **Rail-Specific Sub-Requirements**:
  - **SR-04A — Tenant Daraja STK Push (`/api/mpesa/shop-callback/:token`, `/api/business/mpesa/stk-status/:id`)**:
    1. Keep high-entropy rotatable `daraja_wh:*` callback token (`>=128-bit` hex) + Cloudflare WAF gateway IP restriction where verified.
    2. Before transitioning `pos_stk_attempts` to `'completed'` inside webhook handling (`worker/index.ts:10423-10434`), confirm transaction status & amount via server-to-server `queryTenantStkStatus` (`stkpushquery` at `src/shared/darajaCrypto.ts:523`).
    3. Enforce atomic terminal-state locking: ignore/no-op callbacks once `pos_stk_attempts.status` is `'completed'` or `'failed'`, returning idempotent `200 { ResultCode: 0 }`.
  - **SR-04B — Tenant Daraja C2B & Marketplace Direct Vendor STK (`/api/mpesa/c2b/:token`, `/api/marketplace/orders`)**:
    1. Do **NOT** require `queryTenantStkStatus` or `queryPlatformStkStatus` for Paybill/Till C2B payments (technically inapplicable without `CheckoutRequestID`). Require rotatable per-merchant `daraja_wh:*` token, C2B validation URL rules where enabled, and Edge/WAF Safaricom IP allowlisting where verified.
    2. Where server-side C2B re-verification is exposed and configured, verify against Daraja `TransactionStatusQuery` keyed on `TransID` alongside `BusinessShortCode` + `TransAmount` validation; where synchronous server-side C2B re-query is unavailable or unconfigured, enforce the strongest supported callback validation, IP allowlisting, and `BusinessShortCode`/`TransAmount` checks and explicitly document the verification limitation.
    3. Persist C2B transactions in an indexed D1 relational table keyed by `UNIQUE(business_id, trans_id)` rather than the bounded 100-entry `vendor_states.mpesa_c2b_pool` JSON array (`worker/index.ts:10456`), eliminating eviction-based replay risk and enforcing atomic single-claim (`409` on reuse).
    4. Fix `POST /api/marketplace/orders` (`worker/index.ts:15540`) so `VENDOR_MPESA_STK` passes the merchant's registered `daraja_wh` callback URL (`/api/mpesa/shop-callback/${webhookToken}`) and records a trackable attempt for `queryTenantStkStatus` polling and atomic order settlement.
  - **SR-04C — Card & PDQ ECR (`/api/card/ecr-callback/:token`, `/api/business/card/ecr-status/:id`)**:
    1. Do **NOT** require `queryTenantStkStatus` / `queryPlatformStkStatus`. Require high-entropy `card_ecr_wh:*` token plus gateway-native cryptographic webhook signature/HMAC verification and gateway source-IP allowlisting as supported by each `cloud_provider` (`pesapal_sabi`, `dpo_pay`, `cellulant`, `custom_cloud_ecr`).
    2. Before finalizing `pos_card_attempts` to `'APPROVED'` in `/api/card/ecr-callback/:token` (`10697-10721`) and in `/api/business/card/ecr-status/:id` (`10666`), perform provider-specific server-to-server status confirmation (e.g., Pesapal API 3.0 `GetTransactionStatus`) verifying `amount` and `attempt_id`/`OrderTrackingId`; where a custom gateway exposes no status-verification endpoint, enforce the strongest provider-supported callback signature/authentication and payload-validation controls and document that limitation explicitly.
    3. Enforce atomic terminal-state locking on `pos_card_attempts` (`PENDING -> APPROVED|DECLINED|TIMEOUT` once only), preventing duplicate settlement or overwrite on callback replay.
  - **SR-04D — Platform Subscriptions, eTIMS Add-On, Ads & Events (`/api/mpesa/callback`, `/api/mpesa/platform-callback/*`, `/api/business/subscription/payment-status/:id`)**:
    1. Replace unauthenticated predictable callback URLs (`/api/mpesa/callback`, `/api/mpesa/platform-callback/${purpose}` at `9822`, `src/shared/platformStk.ts`) with a mandatory high-entropy secret callback token stored in Worker `Env` secrets + Cloudflare WAF Safaricom IP restriction where verified.
    2. Confirm `ResultCode === 0` and exact KES amount via `queryPlatformStkStatus` (`stkpushquery`) before marking `subscription_payments` or `mpesa_payments` paid (`9834-9930`).
    3. Enforce atomic conditional SQL updates (`UPDATE subscription_payments SET status = 'paid', ... WHERE id = ? AND status = 'pending'` and equivalent `WHERE checkout_request_id = ? AND status = 'pending'` on `mpesa_payments`) in both webhook (`9876`) and polling (`11557`) handlers; invoke `activatePaidSubscriptionEdge`, `activateEtimsAddonEdge`, or ad/event publishing **only** when `changes === 1` so duplicate callbacks or concurrent poll+webhook races never stack extra 30/365-day expiries.
- **Acceptance Criteria**: Automated negative tests verify unauthenticated/wrong-token platform & shop callbacks fail (`401`/`403` or ignored without mutation), mismatched provider-query amounts fail to activate, replayed `ResultCode: 0` callbacks keep `subscription_paid_until` and `etims_expires_at` unchanged, and `/api/marketplace/orders` `VENDOR_MPESA_STK` emits a valid `/api/mpesa/shop-callback/:token` URL.

### SR-05 — Server-Authoritative Marketplace Discounts & Public Throttling
- **Maps to**: `TM-06` → `R-07` | **Assets**: `A-10` (`TB-01`)
- **Requirements**:
  1. Remove client-controlled `discount_pct` (`0..80%`), `discount_kes`, and `est_total_kes` trust in `POST /api/marketplace/claims` (`worker/index.ts:15628, 15647-15648`); compute/validate discounts exclusively from server-stored vendor promotion records or `vendor_listings` promo fields.
  2. Enforce distributed edge rate limiting and bot/challenge protection (e.g., Cloudflare Turnstile / edge rate rules) on unauthenticated `POST /api/marketplace/orders` and `POST /api/marketplace/claims`.
- **Acceptance Criteria**: Forged `discount_pct: 80` on a store without an active 80% promo is rejected (`400`) or clamped to server promo terms.

### SR-06 — Strict Storage MIME Allowlist, Sandbox/Attachment Serving, CSP & Safe Print Rendering
- **Maps to**: `TM-04` → `R-03` | **Assets**: `A-01`, `A-06` (`TB-04`)
- **Requirements**:
  1. Replace permissive `sanitizeMimeType` allow-all behavior on `POST /api/v2/storage/documents`, `/receipts/archive`, and `/reports/export` (`storage/routes.ts:657-828`) with a strict safe MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `image/gif`, `application/pdf`, `text/csv`, `text/plain`, `application/json`, `application/octet-stream`) matching or tightening `ALLOWED_DOC_MIMES`; explicitly block `text/html`, `application/xhtml+xml`, and `image/svg+xml` (or coerce to `application/octet-stream`).
  2. Serve `/api/v2/storage/signed` (`891-906`) and `/api/v2/storage/documents/:id` (`830-844`) with `Content-Disposition: attachment` (or isolate inline preview onto an untrusted/sandboxed download origin with `Content-Security-Policy: sandbox; default-src 'none'`).
  3. Add strict `Content-Security-Policy`, `X-Frame-Options: DENY` (or `frame-ancestors 'none'`), and `Strict-Transport-Security` to `withSecurityHeaders` (`worker/index.ts:742-756`).
  4. Sanitize or replace raw `innerHTML` usage in `printHtmlDocument` / `printThermalReceiptDocument` (`src/lib/pdfGenerator.ts:46-93`) with DOM/text-node builders or mandatory `DOMPurify`/strict escaping.
- **Acceptance Criteria**: Uploading `text/html` or `image/svg+xml` to `/api/v2/storage/documents` is rejected (`400`); fetching `/api/v2/storage/signed` returns `Content-Disposition: attachment` and restrictive CSP headers.

### SR-07 — Hardened SSRF Controls & Header-Based AI Keys
- **Maps to**: `TM-07` → `R-09` | **Assets**: `A-09` (`TB-05`)
- **Requirements**:
  1. Harden `validateCustomEndpoint` (`visionProxy.ts:21-59`): reject `http://` completely in production (including `localhost` and `127.0.0.1`), block `0.0.0.0`, `::`, `::1`, IPv4-mapped IPv6 (`::ffff:*`), IPv6 link-local/ULA (`fe80:`, `fc`, `fd`), CGNAT (`100.64.0.0/10`), `.local`, `.internal`, `.localhost` (aligning with `isPrivateOrDisallowedHost` in `src/shared/cardEcr.ts:133-168`), and disable automatic redirect following (`redirect: 'error'` / `'manual'` with re-validation).
  2. Move Gemini API authentication in `visionProxy.ts:121-126` from URL query string (`?key=...`) to the `x-goog-api-key` HTTP header.
- **Acceptance Criteria**: Negative tests confirm `http://127.0.0.1`, `http://0.0.0.0`, `https://[::1]`, `https://foo.internal`, and 302 redirects to internal IPs are blocked (`400`/`502`), and Gemini requests carry no key in URL.

### SR-08A — Fail-Closed Runtime Secret Provisioning (No D1 `kv_store` Secret Fallbacks)
- **Maps to**: `TM-08` → `R-05` | **Assets**: `A-08` (`TB-06`)
- **Requirements**:
  1. Require explicit Cloudflare `Env` secrets (`DARAJA_KEK_SECRET`, `CARD_ECR_KEK_SECRET`, `ETIMS_KEK_SECRET`, `MAZE_LICENSE_SECRET`, `R2_SIGNING_SECRET`) when `ENVIRONMENT === 'production'` (or non-dev); fail closed (`503`/startup error) rather than generating plaintext keys into D1 `kv_store` (`sys:*`) or volatile memory (`ephemeralCardKek`).
  2. Verify production Cloudflare `Env` secrets are populated, rotate any `sys:*` keys generated previously in D1 `kv_store`, and re-encrypt affected `daraja_secrets_enc` / `card_secrets_enc` / `etims_secrets_enc` payloads if D1 fallback keys were ever active.

### SR-08B — Strengthened `.mazebackup` Key Derivation & AES-GCM AAD Binding
- **Maps to**: `TM-10` → `R-11` | **Assets**: `A-07` (`TB-04`)
- **Requirements**:
  1. Increase `.mazebackup` (`src/lib/backupVault.ts:10-80`) minimum passphrase length from `6` to `>= 12` characters (with strength guidance) and raise KDF work factor to `PBKDF2-SHA256 >= 600_000` iterations (or Argon2id), introducing a `maze-backup-v2` envelope while retaining v1 read compatibility.
  2. Bind authenticated header metadata (`format`, `kdf`, `iterations`, `created_at`) via AES-GCM `additionalData` (AAD).

### SR-09 — Secret-Gated Production Dev Accounts & Reserved Official Usernames
- **Maps to**: `TM-09` → `R-04` | **Assets**: `A-04` (`TB-06`)
- **Requirements**:
  1. Keep `GET/POST /api/admin/test-accounts` admin-session-only and fail-closed in production unless Cloudflare Worker secret `DEV_ACCOUNTS_PASSWORD` is configured with 16–200 characters. Never return a password hint or place the secret in source, client bundles, logs, or API responses.
  2. On explicit admin activation, hash the configured secret with Argon2id for all 21 `test_dev_*` accounts; production authentication must require an activation fingerprint matching the currently configured secret and a matching stored hash, so the former shared development credential cannot continue to work; rotating the secret blocks access until re-activation. Keep all Dev accounts non-admin, revoke their pre-activation sessions and POS/analytics API keys, and do not run global legacy-data purges during production activation.
  3. Grant subscription exemptions only by immutable `test_dev_*` UID, never by username. Reserve `dev1`–`dev21` and common lookalike variants in `validateUsernamePolicy` for both signup and rename flows, regardless of whether Dev rows exist.
  4. Before activation, inspect production D1 for existing `dev1`–`dev21` claimants and reconcile only after verifying ownership; after activation, confirm all 21 rows are the expected `test_dev_*` vendor accounts with `admin = 0`.

### SR-10 — Distributed Edge Rate Limiting & Per-Tenant Job Queue Quotas
- **Maps to**: `TM-11` → `R-11` | **Assets**: `A-11` (`TB-01`)
- **Requirements**:
  1. Replace isolate-local `publicIpRateLimit` `Map` with Cloudflare Rate Limiting Rules / Durable Objects / D1-backed sliding counters across edge POPs.
  2. Enforce per-tenant pending/running `jobs` count and enqueue-rate limits in `POST /api/v2/jobs/enqueue` (`worker/modules/jobs/routes.ts:123-179`).

### SR-11 — Client `xlsx` Mitigation, Locked CI Supply Chain, Persistent Client Signing & Electron Controls
- **Maps to**: `TM-12` → `R-10` | **Assets**: `A-12` (`TB-04`, `TB-07`)
- **Requirements**:
  1. Replace or isolate `xlsx@0.18.5` (2 High CVEs: `GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9`), prioritizing `BankReconciliationConsole.tsx:130, 143` where untrusted user-uploaded files reach `XLSX.read` client-side (e.g., migrate to maintained non-vulnerable parser/exporter `exceljs` or sandboxed CSV/Worker parsing with strict file-size/cell limits).
  2. Commit deterministic lockfile support for CI (`package-lock.json` for `npm ci` or standardized `bun install --frozen-lockfile`), pin `@capacitor/*`, `wrangler`, and GitHub Actions to commit SHAs, and add `bun audit` / `npm audit` gating in CI.
  3. Replace ephemeral `/tmp/maze-ci.keystore` (`maze123456`) generation in `build-apps.yml:44-47, 165-177` with encrypted CI release-signing keystore secrets for Google Play / public APK continuity, and enable Authenticode code signing on Windows EXEs (`electron-builder`).
  4. Restrict `shell.openExternal` in `desktop/electron-main.cjs:89-94` to validated `https:` URLs (host allowlist or explicit user confirmation) and replace blind `deviceList[0]`/`portList[0]` auto-selection (`95-121`) with an explicit device-picker UI or persisted user-approved hardware ID.

---

## WP03 Implementation Controls & Narrow Audit Exceptions

### WP03-ENV — Fail-Closed Environment Classification & Wrangler Isolation
- Runtime `ENVIRONMENT` (`local`, `test`, `staging`, `preview`, `production`) is classified independently of `NODE_ENV` in `src/shared/runtimeEnv.ts` (rejecting unknown values and conflicting pairs with HTTP `500 INVALID_ENVIRONMENT_CONFIG`).
- `wrangler.toml` preserves top-level production bindings (`ENVIRONMENT="production"`, `MPESA_ENV="production"`, `KRA_ETIMS_ENV="production"`) and isolates `[env.staging]` and `[env.preview]` with sandbox payment/eTIMS flags, empty cron triggers, and zero production D1/R2/Firebase bindings. Staging and preview remain un-deployable until dedicated resources and independent Worker secrets are provisioned.
- Frontend builds (`vite build`, `capacitor.config.ts`, and `scripts/check-env.ts --require-frontend-env`) fail closed unless `VITE_APP_ENV` is explicitly set (`local`, `test`, `staging`, `preview`, or `production`) via `src/shared/frontendEnv.ts` (`local`/`test`/`staging`/`preview` never silently fall back to the production Worker URL or `maze-nyumba-yangu`), and disallow secret-bearing `VITE_*` variables. Cloudflare **Settings > Build** (and Vercel **Project Settings > Environment Variables**, if Vercel remains active) must configure `VITE_APP_ENV` for the target environment.

### WP03-SEC — Fail-Closed Cryptographic Secrets & Test-Account Protection
- In `production`, `staging`, and `preview`, all Worker/Express KEK and HMAC resolvers reject ephemeral memory or D1 `kv_store` (`sys:*`) secret generation and return controlled `503 MISSING_SECURITY_SECRET` errors without exposing secret values or swallowing errors in catch blocks.
- `worker/modules/etims/routes.ts` (`loadEtimsConfigForBusiness`) preserves reading only `ETIMS_KEK_SECRET`: missing secret returns `503 MISSING_SECURITY_SECRET` only when `cmc_key_encrypted` exists in strict environments.
- Dev-account administration and authentication fail closed in production until `DEV_ACCOUNTS_PASSWORD` is configured as a Cloudflare secret (minimum 16 characters); activation stores Argon2id hashes, never returns a password hint, and never purges unrelated production data.

### WP03-DEP — Frozen Bun Lockfile & Narrow Documented `xlsx@0.18.5` Exception
- CI workflows pin `bun@1.4.5` and install via `bun install --frozen-lockfile` using the committed `bun.lock`.
- `scripts/audit-deps.ts` runs `bun audit --json`, prints the full raw JSON audit output without suppression, and permits **only** the two known SheetJS advisories on `xlsx@0.18.5` during WP03 stabilization:
  - `GHSA-4r6h-8v6p-xvw6` (Prototype Pollution in SheetJS `<0.19.3`)
  - `GHSA-5pgg-2g8v-p4x9` (Regular Expression Denial of Service in SheetJS `<0.20.2`)
- Any other advisory on `xlsx` or any other package fails CI immediately. Planned replacement of `xlsx@0.18.5` remains tracked under `SR-11`.

