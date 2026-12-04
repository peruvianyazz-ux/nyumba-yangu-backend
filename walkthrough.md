# Security Summary

**Reviewed Files**: 34 (edge worker, Express backend, shared crypto/sync modules, Vite/Wrangler configs, Firebase rules, CI workflows, client API layer, and asset directories)
**Issues Resolved**: 10

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Cross-Origin Access | `worker/index.ts`, `server.ts` | 1939, 320 | `'null'` was included in `NATIVE_ALLOWED_ORIGINS` alongside `Access-Control-Allow-Credentials: true`, allowing sandboxed third-party iframes to make credentialed cross-origin reads. | Medium | Fixed | Removed `'null'` from `NATIVE_ALLOWED_ORIGINS` on both backends and replaced it with `'maze://app'` for the desktop shell. |
| Internal Error Disclosure | `worker/index.ts` | 12043 | Unhandled Worker exceptions returned raw `err.message` strings directly to API callers on HTTP 500 responses. | Low | Fixed | Logged exceptions server-side with `console.error('[worker]', err)` and returned a generic `'Something went wrong. Please try again.'` JSON message. |
| Encryption Key Persistence | `worker/index.ts`, `server/storage.ts` | 2387, 8398, 9836, 10317, 10595 | KRA eTIMS CMC encryption (plus Daraja/Card KEKs in `server/storage.ts`) fell back to random per-isolate in-memory keys when KEK environment variables were unset, causing decryption loss across isolate recycles or restarts. | Medium | Fixed | Added durable database-persisted KEK helpers (`sys:etims_kek`, `sys:daraja_kek`, `sys:card_ecr_kek`) in both `worker/index.ts` and `server/storage.ts` whenever environment secrets are unset. |
| Unreferenced Build Assets | `vite.config.ts` | 73 | Manual `npm run build` / `wrangler deploy` runs copied legacy Python source files, test suites, chat pastes, and unreferenced files from `public/assets/aistudio/` into `dist/assets/aistudio/`. | Medium | Fixed | Added automatic asset reference scanning and pruning in `vite.config.ts` (`closeBundle`) so production `dist/assets/aistudio/` bundles only the 41 image files referenced in source code. |
| Webhook Host Header Spoofing | `worker/index.ts`, `server.ts` | 2353, 1374 | `resolveWorkerBaseUrl` and `resolveRequestBaseUrl` accepted raw `X-Forwarded-Host` and `X-Forwarded-Proto` headers when constructing merchant M-Pesa/Card callback URLs. | Medium | Fixed | Updated `resolveWorkerBaseUrl` to use canonical `new URL(request.url).origin` and restricted `resolveRequestBaseUrl` to Express-resolved `req.protocol` and validated `Host` headers. |
| Outbound Request Target Validation | `worker/index.ts`, `server/storage.ts`, `src/shared/etimsCrypto.ts`, `src/shared/cardEcr.ts` | 11230, 7481, 308, 133 | Admin `/api/admin/import-legacy` and KRA OSCU `baseUrlOverride` only checked `https://` without blocking loopback, private RFC1918 ranges, IPv4-mapped IPv6, or cloud metadata hosts. | Medium | Fixed | Exported and tightened `isPrivateOrDisallowedHost` (blocking trailing-dot `localhost.`, `::`, `::ffff:*`, loopback, link-local metadata, and private IPv4) and enforced it on both `import-legacy` endpoints and OSCU override requests. |
| Rate-Limiter Client IP Trust | `server.ts` | 55 | `clientIp` read raw `X-Real-IP` and `X-Forwarded-For` headers before `req.ip`, allowing clients to spoof headers to bypass login/signup rate limits. | Low | Fixed | Switched `clientIp` to `req.ip || req.socket?.remoteAddress || 'unknown'` so IP extraction honors Express's `trust proxy` configuration. |
| Security Response Headers | `worker/index.ts`, `server.ts` | 639, 329 | Responses omitted `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`. | Low | Fixed | Attached both headers across all Worker responses (API and static fallback) and Express middleware while keeping iframe preview compatibility intact. |
| Webhook Token & URL Validation | `worker/index.ts`, `server/storage.ts`, `src/shared/syncCore.ts`, `src/lib/api.ts` | 8202, 10124, 530, 111 | Merchant webhook routes accepted any non-empty token string without hex format validation; `cleanHttpUrl` only checked prefix strings; custom client API override allowed plaintext external `http://` targets. | Low | Fixed | Enforced `/^[a-f0-9]{16,64}$/i` token validation on webhook handlers, parsed URLs strictly in `cleanHttpUrl`, and restricted custom client `VITE_API_BASE_URL` / `maze_server_url` overrides to `https://` or `http://localhost` / `http://127.0.0.1`. |
| Local Secrets Ignore Rules | `.gitignore` | 9 | `.dev.vars`, `.maze-local-kv/`, `android/`, and `release-desktop/` were not explicitly ignored by Git. | Low | Fixed | Added `.dev.vars`, `.maze-local-kv/`, `android/`, and `release-desktop/` to `.gitignore`. |
| Cloudflare Worker Firebase Config & Auth Mismatch | `wrangler.toml`, Cloudflare Secrets | 23 | `wrangler.toml` configures `FIREBASE_PROJECT_ID = "maze-nyumba-yangu"` (without `FIREBASE_API_KEY` secret), whereas `firebase-applet-config.json` and `src/shared/firebaseVerify.ts` target project `gen-lang-client-0443014867`. | Medium | Needs Follow-Up | Set matching `FIREBASE_PROJECT_ID`, `FIREBASE_AUTH_DOMAIN`, and `FIREBASE_API_KEY` in Cloudflare Worker settings before enabling Google Sign-In on the Worker origin. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Environment Boundaries | `.env.example`, `wrangler.toml`, `vite.config.ts` | Zero `NEXT_PUBLIC_*` prefixes and zero secret `VITE_*` prefixes exist; all third-party credentials (Brevo, Daraja, eTIMS, Card ECR, Firebase verification) run exclusively in server/Worker code. |
| Password & PIN Hashing | `src/shared/passwordHash.ts`, `worker/index.ts`, `server/storage.ts` | User passwords use bounded Argon2id (`crypto.subtle`/WASM) with transparent PBKDF2-SHA256 migration; staff PINs use per-member cryptographic salts. |
| Parameterized Database Queries | `worker/index.ts`, `server/storage.ts` | All D1/SQLite statements use `?` placeholders with `.bind(...)` rather than string interpolation. |
| Encrypted Vault & POS Payloads | `src/shared/etimsCrypto.ts`, `src/shared/darajaCrypto.ts`, `src/shared/cardEcr.ts`, `src/shared/offlineLicense.ts` | Merchant secrets are encrypted with XChaCha20-Poly1305; offline licenses use HMAC-SHA256; POS API keys are hashed with SHA-256 and zero-knowledge backups encrypt client-side. |
| Firestore Access Rules | `firestore.rules` | Default deny-all for client reads/writes outside explicit authenticated user or public catalog/verified rules. |

---

## PoC Verification

### 1. Sandboxed `Origin: null` Cross-Origin Request Blocked
#### Summary
| Field | Value |
|---|---|
| Issue Type | Permissive Cross-Origin Access |
| Impact | Medium |
| Affected File | `worker/index.ts:1939`, `server.ts:320` |
| Test Scenario | Send a request to `/api/ping` with `Origin: null` and inspect response headers. |

#### How It Was Fixed
Removed `'null'` from `NATIVE_ALLOWED_ORIGINS` in both `worker/index.ts` and `server.ts`, retaining only explicit native app schemes (`https://localhost`, `http://localhost`, `capacitor://localhost`, `ionic://localhost`, `maze://app`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request with header `Origin: null` reaches `workerApp.fetch` -> `withCors` (`worker/index.ts:1947`). | Request enters CORS wrapper |
| 2 | `NATIVE_ALLOWED_ORIGINS.has('null')` (`worker/index.ts:1949`) evaluates to `false`. | Origin rejected from allowlist |
| 3 | Response omits `Access-Control-Allow-Origin` and includes `X-Content-Type-Options: nosniff` + `Referrer-Policy: strict-origin-when-cross-origin`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by automated workflow test #47 (`tests/maze-workflows.test.ts:4597`), confirming `Access-Control-Allow-Origin` is `null` when `Origin: null` is sent.

---

### 2. Unhandled Worker Exception Redaction
#### Summary
| Field | Value |
|---|---|
| Issue Type | Internal Error Message Leakage |
| Impact | Low |
| Affected File | `worker/index.ts:12042` |
| Test Scenario | Trigger an unexpected database throw (`D1_INTERNAL_SQLITE_SECRET_DETAILS: table leaked_internal_name missing`) during `GET /api/policies`. |

#### How It Was Fixed
Updated the outer catch block in `handleWorkerRequest` to log the error server-side (`console.error('[worker]', err)`) and respond with `{ error: 'Something went wrong. Please try again.' }`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `GET /api/policies` executes `env.DB.prepare(...)`, throwing an internal `Error` (`tests/maze-workflows.test.ts:4614`). | Internal exception raised |
| 2 | Error is caught in `worker/index.ts:12026`, skips `Argon2BusyError` / `EdgeApiError`, and executes `console.error` + generic `json(..., 500)` at `worker/index.ts:12042-12043`. | Exception message redacted |
| 3 | Caller receives HTTP `500` with `{ "error": "Something went wrong. Please try again." }` and zero SQLite table/schema details. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by automated workflow test #47 confirming internal exception text is absent from the response body.

---

### 3. Outbound Request Target Validation (Admin Legacy Import & KRA OSCU Override)
#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Target Validation |
| Impact | Medium |
| Affected File | `worker/index.ts:11230`, `server/storage.ts:7481`, `src/shared/etimsCrypto.ts:308`, `src/shared/cardEcr.ts:133` |
| Test Scenario | Supply `https://169.254.169.254/latest/meta-data/`, `https://127.0.0.1:8787/`, and `https://[::ffff:127.0.0.1]/` to `adminImportLegacy` and `transmitOscuSalesReceipt`. |

#### How It Was Fixed
Exported `isPrivateOrDisallowedHost` from `src/shared/cardEcr.ts` (expanded to block trailing-dot `localhost.`, `::`, and IPv4-mapped IPv6 `::ffff:*` addresses) and enforced URL parsing plus host blocklist checks before any outbound `fetch()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Untrusted URL `https://169.254.169.254/latest/meta-data/` enters `adminImportLegacy` (`server/storage.ts:7481`) or `transmitOscuSalesReceipt` (`src/shared/etimsCrypto.ts:296`). | URL parsed with `new URL()` |
| 2 | `isPrivateOrDisallowedHost('169.254.169.254')` (`src/shared/cardEcr.ts:157`) matches link-local `169.254.x.x` and returns `true`. | Disallowed host detected |
| 3 | Request aborts immediately with HTTP `400` / `{ fiscalized: false }` before `fetch()` is invoked. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by automated workflow test #47 across metadata IPv4, loopback, IPv4-mapped IPv6, and trailing-dot `localhost.` inputs.

---

### 4. Production Build Asset Pruning & Canonical Webhook Origin
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unreferenced Build Artifact Exposure & Host Header Spoofing |
| Impact | Medium |
| Affected File | `vite.config.ts:73`, `worker/index.ts:2353`, `server.ts:1374` |
| Test Scenario | Run `npm run build` with 126 mixed files in `public/assets/aistudio/`, and query `/api/business/mpesa/config` with `X-Forwarded-Host: evil-attacker.example`. |

#### How It Was Fixed
`vite.config.ts` now parses source references dynamically after bundle output and prunes every unreferenced file in `dist/assets/aistudio/`. `resolveWorkerBaseUrl` now derives origins strictly from `new URL(request.url).origin`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `npm run build` copies `public/` and invokes `closeBundle` (`vite.config.ts:56`); meanwhile `GET /api/business/mpesa/config` arrives with `X-Forwarded-Host: evil-attacker.example`. | Build pruning and request handling trigger |
| 2 | `vite.config.ts:73-105` retains only the 41 referenced images and deletes all `.py`, `.txt`, `.md`, `.json`, and unused screenshots in `dist/assets/aistudio/`. `resolveWorkerBaseUrl` (`worker/index.ts:2353`) ignores `X-Forwarded-Host` and returns `https://nyumba-yangu-backend.peruvianyazz.workers.dev`. | Unreferenced files removed; host canonicalized |
| 3 | `dist/assets/aistudio/` contains `41` files (`0` non-image assets) and `callback_url` points strictly to the canonical Worker origin. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified via `npm run build` directory verification (`DIST_AISTUDIO_COUNT=41`, zero `.py`/`.txt`/`.md`/`.json` files) and automated workflow test #47.
