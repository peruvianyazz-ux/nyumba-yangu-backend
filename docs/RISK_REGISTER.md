# Maze — Security Risk Register (WP02 Security Baseline)

- **Document ID**: WP02-RR
- **Audit Date**: 2026-12-13
- **Repository Commit**: `UNVERIFIED` (no `.git` directory in workspace)

---

## 1. Deterministic Risk Scoring Methodology

Each risk receives **exactly one** rating per dimension (no ranges).

### 1.1 Impact Scale
- **High**: Cross-tenant data breach, full tenant/admin account compromise, direct payment/billing forgery, RCE/SSRF to privileged services, or global cryptographic key exposure.
- **Medium**: Bounded commercial abuse (e.g., promo abuse, capped 21-slot test exemption), client-only renderer/tab DoS or supply-chain continuity break, or localized availability/offline-backup weakness.
- **Low**: Minor information disclosure or cosmetic/non-security defect.

### 1.2 Likelihood Scale
- **High**: Remotely exploitable by unauthenticated or ordinary internet/public-API users without insider/physical terminal preconditions, or actively exposed on public endpoints.
- **Medium**: Requires valid tenant/user authentication + targeted interaction, access to an already-authenticated shared POS terminal, victim opening malicious uploaded content, authenticated admin trigger, or a specific unverified deployment precondition.
- **Low**: Requires chaining multiple rare preconditions or compromising isolated platform infrastructure.

### 1.3 Inherent Risk Matrix (`Impact × Likelihood`)

| Impact \ Likelihood | **Low** | **Medium** | **High** |
| :--- | :---: | :---: | :---: |
| **High** | Medium | **High** | **Critical** |
| **Medium** | Low | **Medium** | **High** |
| **Low** | Low | Low | Medium |

### 1.4 Control Effectiveness & Reproducible Residual Risk Matrix

- **Strong**: Verified defense-in-depth controls fully block the attack path (`Critical → Medium`, `High → Low`, `Medium → Low`, `Low → Low`).
- **Partial**: Meaningful barriers exist (e.g., `SameSite=Lax`, tenant auth scoping, IP literal blocklist) but gaps remain (`Critical → High`, `High → Medium`, `Medium → Low`, `Low → Low`).
- **Weak**: Missing primary control or easily bypassed check (`Critical → Critical`, `High → High`, `Medium → Medium`, `Low → Low`).
- **Unverified**: Critical production control/secret state cannot be verified from repository; scored conservatively equal to Weak (`Inherent Risk` unchanged).

### 1.5 Release Gate Policy
- **Production-Blocking**: Unacceptable exposure for live multi-tenant production (unauthenticated payment/billing compromise, shared-POS privilege escalation where shared tills are used, same-origin stored XSS, or unverified production KEK secrets).
- **Pre-GA / Hardening**: Must be remediated or verified cleanly before public GA / public store distribution / billing launch (with targeted store-release blocking noted where applicable).

---

## 2. Active Security Risk Register (`R-01` – `R-11`)

| Risk ID | Title & Threat/Req Mapping | Impact | Likelihood | Inherent Risk | Control Effectiveness | Residual Risk | Release Gate | Evidence & Primary Code Anchors |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| **R-01** | **Unauthenticated / Unverified Payment Callbacks & Cumulative Replay Activation Across Rails**<br>(`TM-05` → `SR-04A`–`SR-04D`) | **High** | **High** | **Critical** | **Weak** | **Critical** | **Production-Blocking** | `[FACT-CODE]` Platform callbacks (`/api/mpesa/callback`, `/api/mpesa/platform-callback/*`, `worker/index.ts:9821-9932`) have no token, no IP allowlist, no callback-time `queryPlatformStkStatus`, and trigger cumulative +30/+365d extensions (`3409-3457, 3503-3595`). Shop STK/C2B (`10391-10462`) and Card ECR (`10684-10723`) check only static hex tokens without server-side confirmation or terminal-state lock. `/api/marketplace/orders:15540` sets unregistered `VENDOR_MPESA_STK` callback URL. Safaricom native signature/IP range & WAF rules `[UNVERIFIED]`. |
| **R-02** | **Shared-POS Cashier-to-Owner Privilege Escalation via `x-staff-role` / `sessionStorage`**<br>(`TM-02` → `SR-02`) | **High** | **Medium** | **High** | **Weak** | **High** | **Production-Blocking** *(multi-staff / shared-POS deployments)* | `[FACT-CODE]` Requires access to already-authenticated shared POS terminal (`Medium` likelihood). `verify-pin` (`9538-9571`) returns JSON metadata with no scoped staff token and no rate limit; `activeCashier` sits in `sessionStorage` (`BusinessApp.tsx:998, 6543-6566`); `resolveEffectiveRole` (`guards.ts:170-190`) defaults missing/invalid `x-staff-role` to `'owner'`; legacy `assertNotReadOnlyStaffEdge` (`2452-2457`) ignores cashier restrictions; native/Electron Bearer tokens sit in `localStorage` (`src/lib/api.ts:188-205`). |
| **R-03** | **Stored Active Content / XSS via `/api/v2/storage/*` & Raw HTML Print Helper**<br>(`TM-04` → `SR-06`) | **High** | **Medium** | **High** | **Weak** | **High** | **Production-Blocking** | `[FACT-CODE]` Requires authenticated uploader + victim opening URL (`Medium` likelihood). `/api/v2/storage/{documents,receipts/archive,reports/export}` (`storage/routes.ts:657-828`) use `sanitizeMimeType` (`src/shared/storage/service.ts:18, 27-38`), allowing `text/html`/`image/svg+xml`; `/signed` (`891-906`) serves `inline` on primary origin; `/documents/:id` (`830-844`) lacks `attachment`; `withSecurityHeaders` (`worker/index.ts:742-756`) lacks CSP/`X-Frame-Options`; `printThermalReceiptDocument` (`src/lib/pdfGenerator.ts:66, 87-93`) writes raw `receiptHtml` to `innerHTML`. |
| **R-04** | **Seeded Test Accounts (`dev1`–`dev21`) & Unprotected Entitlement Exemption Without Env Guard**<br>(`TM-09` → `SR-09`) | **Medium** | **Medium** | **Medium** | **Weak** | **Medium** | **Pre-GA / Hardening** *(pre-launch prod D1 verification required)* | `[FACT-CODE]` `/api/admin/test-accounts` (`13722-13860`) requires `user.admin === 1`, has no `ENVIRONMENT !== 'production'` guard, and sets hardcoded password `'development'` (`testAccounts.ts:5`). `isSubscriptionExemptAccount` (`subscriptionEntitlements.ts:42-54`) grants Enterprise + eTIMS entitlement exemption (not auth or admin role; `4553` blocks admin promotion) to `test_dev_*` or `dev1`–`dev21`; `validateUsernamePolicy` (`usernamePolicy.ts:111-130`) does not reserve `dev1`–`dev21`, allowing self-claim if unclaimed in prod (`[UNVERIFIED]`). |
| **R-05** | **Plaintext D1 `kv_store` Secret-Generation Fallbacks When `Env` Secrets Omitted**<br>(`TM-08` → `SR-08A`) | **High** | **Medium** | **High** | **Unverified** | **High** | **Production-Blocking** *(conservative until prod `Env` secrets verified)* | `[FACT-CODE]` `resolveWorker*Secret` (`worker/index.ts:2934-2992`) and `resolveStorageSigningSecret` (`storage/service.ts:113-140`) write random keys into D1 `kv_store` (`sys:*`) if `Env` secrets are unset (`cardEcr.ts:43-52` uses ephemeral memory key). Live Cloudflare production `Env` secrets are `[UNVERIFIED]`. *(Note: `wrangler.toml:14` `database_id` is config metadata, not a secret.)* |
| **R-06** | **Permissive HTTPS CORS, Skippable CSRF Checks & Cookie `SameSite` Drift**<br>(`TM-01` → `SR-01`) | **High** | **Medium** | **High** | **Partial** | **Medium** | **Pre-GA / Hardening** *(Blocking if `server.ts` `SameSite=None` is live)* | `[FACT-CODE]` `isAllowedCorsOrigin` (`worker/index.ts:2167-2195`) allows any `https:` origin with credentials; `assertCsrfIfCookie` (`820-833`, `guards.ts:131-144`, `storage/routes.ts:73-89`) skips on `x-requested-with` and reads `x-forwarded-host`. Worker cookie uses `SameSite=Lax` (`796`, mitigating simple CSRF -> `Partial`), while legacy `server.ts:97, 108` uses `SameSite=None`. |
| **R-07** | **Client-Trusted Marketplace Claim Discounts (`0..80%`) & Public Flood Exposure**<br>(`TM-06` → `SR-05`) | **Medium** | **High** | **High** | **Weak** | **High** | **Production-Blocking** *(for public marketplace launch)* | `[FACT-CODE]` Public unauthenticated `POST /api/marketplace/claims` (`worker/index.ts:15615-15655`) trusts client `discount_pct` (`0..80` at `15628`), `discount_kes`, and `est_total_kes` with no rate limit or promo lookup; `POST /api/marketplace/orders` also unthrottled (catalog prices recomputed server-side, bounding impact to `Medium`). |
| **R-08** | **Missing Vendor Role Check on `/api/business/state` & Unaudited Admin Cross-Tenant Access**<br>(`TM-03` → `SR-03`) | **High** | **Medium** | **High** | **Partial** | **Medium** | **Pre-GA / Hardening** | `[FACT-CODE]` `GET /api/business/state` (`worker/index.ts:6317`) lacks `user.role === 'vendor'` check (still session-bound to `user.uid`, no cross-tenant read -> `Partial`). v2 `resolveBusinessId` allows admin read/write override across tenants without read-only `support` role or mandatory audit log. |
| **R-09** | **AI Vision Custom Endpoint SSRF Bypass Gaps & Gemini Key in Query String**<br>(`TM-07` → `SR-07`) | **High** | **Medium** | **High** | **Partial** | **Medium** | **Pre-GA / Hardening** *(Blocking outside Cloudflare egress sandbox)* | `[FACT-CODE]` `validateCustomEndpoint` (`visionProxy.ts:21-59`) blocks RFC1918 IPv4 & `169.254.169.254` (`Partial`), but permits `http://localhost`/`127.0.0.1`, misses `0.0.0.0`/`[::1]`/IPv6 ULA/link-local/`.internal`, follows redirects (`186`), and passes Gemini key in `?key=` (`123`). Cloudflare runtime egress blocking is `[UNVERIFIED]`. |
| **R-10** | **Client-Only `xlsx@0.18.5` Parsing CVEs, Unpinned CI Installs, Ephemeral APK Key Continuity & Electron Controls**<br>(`TM-12` → `SR-11`) | **Medium** | **Medium** | **Medium** | **Weak** | **Medium** | **Pre-GA / Hardening** *(Blocking for public APK / Windows EXE store releases)* | `[FACT-CODE]` / `[FACT-TEST]` `bun audit` flags 2 High CVEs on `xlsx@0.18.5` (`GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9`). Zero backend (`worker/`/`server/`) `xlsx` imports; untrusted user uploads reach `XLSX.read` only client-side in `BankReconciliationConsole.tsx:130, 143`. `package-lock.json` absent vs `bun.lock` (`build-apps.yml` runs unpinned `npm install --legacy-peer-deps`). Ephemeral `/tmp/maze-ci.keystore` (`maze123456`, `build-apps.yml:44-47, 165-177`) breaks APK signing continuity rather than leaking persistent keys; Windows EXEs unsigned (`241`). `electron-main.cjs:89-121` lacks `openExternal` allowlist and auto-selects BT/Serial/HID devices. |
| **R-11** | **Weak `.mazebackup` KDF/Password/AAD, Isolate-Local Rate Limits & Uncapped Job Enqueue**<br>(`TM-10`, `TM-11` → `SR-08B`, `SR-10`) | **Medium** | **Medium** | **Medium** | **Weak** | **Medium** | **Pre-GA / Hardening** | `[FACT-CODE]` `src/lib/backupVault.ts:10-22, 60, 76-79` enforces 6-char min password, `PBKDF2` `100_000` iters, and no AAD. `publicIpRateLimit` uses isolate-local `Map`. `/api/v2/jobs/enqueue` (`jobs/routes.ts:123-179`) enforces `Idempotency-Key` dedup but lacks per-tenant queue cap. |

---

## 3. Cross-Document Traceability Matrix

| Asset ID | Trust Boundary | Threat ID | Requirement ID(s) | Risk ID | Residual Risk | Release Gate |
| :--- | :--- | :--- | :--- | :--- | :---: | :--- |
| `A-04`, `A-05`, `A-10` | `TB-03` | `TM-05` | `SR-04` (`SR-04A` Daraja STK, `SR-04B` Daraja C2B & Marketplace route, `SR-04C` Card ECR, `SR-04D` Platform Billing) | **R-01** | **Critical** | **Production-Blocking** |
| `A-02`, `A-03` | `TB-02` | `TM-02` | `SR-02` | **R-02** | **High** | **Production-Blocking** *(shared-POS / multi-staff)* |
| `A-01`, `A-06` | `TB-04` | `TM-04` | `SR-06` | **R-03** | **High** | **Production-Blocking** |
| `A-04` | `TB-06` | `TM-09` | `SR-09` | **R-04** | **Medium** | **Pre-GA / Hardening** *(pre-launch prod D1 check)* |
| `A-08` | `TB-06` | `TM-08` | `SR-08A` | **R-05** | **High** | **Production-Blocking** *(until prod secrets verified)* |
| `A-01` | `TB-01` | `TM-01` | `SR-01` | **R-06** | **Medium** | **Pre-GA / Hardening** *(Blocking if `server.ts` `SameSite=None` live)* |
| `A-10` | `TB-01` | `TM-06` | `SR-05` | **R-07** | **High** | **Production-Blocking** *(public marketplace)* |
| `A-03` | `TB-06` | `TM-03` | `SR-03` | **R-08** | **Medium** | **Pre-GA / Hardening** |
| `A-09` | `TB-05` | `TM-07` | `SR-07` | **R-09** | **Medium** | **Pre-GA / Hardening** *(Blocking outside CF egress sandbox)* |
| `A-12` | `TB-04`, `TB-07` | `TM-12` | `SR-11` | **R-10** | **Medium** | **Pre-GA / Hardening** *(Blocking for public APK/EXE store releases)* |
| `A-07`, `A-11` | `TB-01`, `TB-04` | `TM-10`, `TM-11` | `SR-08B`, `SR-10` | **R-11** | **Medium** | **Pre-GA / Hardening** |

*(Verification: Every asset `A-01`–`A-12`, trust boundary `TB-01`–`TB-07`, threat `TM-01`–`TM-12`, requirement `SR-01` through `SR-07`, `SR-08A`, `SR-08B`, and `SR-09` through `SR-11`—including rail-specific sub-requirements `SR-04A` through `SR-04D`—and risk `R-01`–`R-11` is accounted for with valid bidirectional references. No standalone `SR-08` identifier exists.)*
