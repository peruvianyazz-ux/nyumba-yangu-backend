# Maze progress
WP00-WP02 complete. WP03 implemented. H1-H4 committed; H5-H7 implemented. WP04 partial.

## TASK H5 — Toolchain compatibility
- Done:
  - Added `.node-version` (`24.24.0`), set `package.json` `engines.node` to `>=24.12.0`, `packageManager` to `bun@1.4.5`, and updated all `actions/setup-node` steps in workflows to `24.24.0`.
  - Installed `wrangler@4.173.1` as exact devDependency with `bun`; replaced all `npx --yes wrangler@4` calls across `package.json`, `.github/workflows/deploy-cloudflare.yml`, `.github/workflows/stabilisation-validation.yml`, `scripts/check-deploy-readiness.ts`, and `scripts/check-migrations-deploy.ts` with installed `wrangler` (`npx --no-install wrangler` / script bin).
  - Pinned `@capacitor/core@8.7.1`, `@capacitor/cli@8.7.1`, `@capacitor/android@8.7.1`, and `@capacitor/geolocation@8.2.6` in `.github/workflows/build-apps.yml`.
  - Added `.wrangler/` to `.gitignore`, removed `.wrangler/` and ensured `package-lock.json` is absent; left `firebase` (`^13.5.0`) and audit exceptions unchanged.
  - Added H5 positive/negative checks in `tests/wp03-environment-hardening.test.ts`.
- Files: `.node-version`, `.gitignore`, `package.json`, `bun.lock`, `.github/workflows/build-apps.yml`, `.github/workflows/deploy-cloudflare.yml`, `.github/workflows/stabilisation-validation.yml`, `scripts/check-deploy-readiness.ts`, `scripts/check-migrations-deploy.ts`, `tests/wp03-environment-hardening.test.ts`, `docs/maze/PROGRESS.md`.
- Command results (ran on container Node `v22.23.5` and `bun 1.4.5`):
  - `bun install --frozen-lockfile`: PASS
  - `bun scripts/audit-deps.ts`: PASS (0 disallowed advisories)
  - `bun scripts/scan-secrets.ts`: PASS (758 files, 0 findings)
  - `npm run lint`: PASS
  - `npm test`: PASS (495/495)
  - `VITE_APP_ENV=production npm run build`: PASS
  - `npx --no-install wrangler deploy --dry-run --env="" --outdir /tmp/wp03-wrangler-check`: PASS (`wrangler 4.173.1`)
- Open / NOT RUN:
  - Verification on Node `24.24.0` (container only has Node `v22.23.5`).
  - Android packaging (`build-apps.yml`, verified only by an owner workflow run).

## TASK H6 — Explicit `VITE_APP_ENV` on `vite build`
- Done:
  - Updated `vite.config.ts` to load `.env*` `VITE_*` vars via `loadEnv` and enforce `requireAppEnv: command === 'build' && !isTest` (without `MAZE_APP_ENV` fallback), while leaving `serve` (dev) and `test` modes unchanged.
  - Clarified the `MISSING_FRONTEND_APP_ENV` error message in `src/shared/frontendEnv.ts`.
  - Updated `package.json` Cloudflare scripts (`cf:build`, `cf:dry-run`, `cf:deploy`) to set `VITE_APP_ENV=${VITE_APP_ENV:-production}` while keeping `"build": "vite build"` fail-closed; restored `"packageManager": "bun@1.4.5"` stripped during repo import.
  - Verified `.github/workflows/stabilisation-validation.yml`, `.github/workflows/deploy-cloudflare.yml`, and `.github/workflows/build-apps.yml` already set `VITE_APP_ENV` for every build step.
  - Documented required `VITE_APP_ENV` configuration for Cloudflare (**Settings > Build**) and Vercel (`vercel.json` / **Project Settings > Environment Variables**) in `docs/BACKEND_POLICY.md` and `docs/SECURITY_REQUIREMENTS_BASELINE.md`.
  - Added H6 positive and negative tests (missing, whitespace, `MAZE_APP_ENV`-only, invalid, all 5 valid `SUPPORTED_APP_ENVS`, dev/test unchanged, real `vite build` CLI fail check, and script/workflow coverage) in `tests/wp03-environment-hardening.test.ts`.
- Files: `vite.config.ts`, `src/shared/frontendEnv.ts`, `package.json`, `docs/BACKEND_POLICY.md`, `docs/SECURITY_REQUIREMENTS_BASELINE.md`, `tests/wp03-environment-hardening.test.ts`, `docs/maze/PROGRESS.md`.
- Command results:
  - `env -u VITE_APP_ENV -u MAZE_APP_ENV npx --no-install vite build`: FAIL as expected (`MISSING_FRONTEND_APP_ENV`).
  - `npm run lint`: PASS.
  - `npm test`: PASS (496/496).
  - `npm run cf:build`: PASS (`appEnv: "production"`).
  - `VITE_APP_ENV=staging npm run build`, `VITE_APP_ENV=production VITE_APP_FLAVOR=consumer npm run build`, `VITE_APP_ENV=production VITE_APP_FLAVOR=business npm run build`, `VITE_APP_ENV=production npm run build`: PASS.
  - `npx --no-install wrangler deploy --dry-run --env="" --outdir /tmp/wp03-wrangler-check`: PASS.
  - `ENVIRONMENT=test NODE_ENV=test VITE_APP_ENV=production npx tsx scripts/check-env.ts --require-frontend-env`: PASS.
  - `npx tsx scripts/scan-secrets.ts`: PASS (758 files, 0 findings).
- Open / NOT RUN:
  - Android APK & Windows EXE CI packaging workflows (`build-apps.yml`, `electron-builder` on `windows-latest`, Android Gradle on `ubuntu-latest`) not run locally (verified `consumer` and `business` Vite builds locally).
  - Cloudflare Dashboard `Settings > Build` / Vercel dashboard variable configuration (external hosting UI).

## TASK H7 — Permanent Android Release Keystore Signing & Inline Secret Scanning
- Done:
  - Removed ephemeral `keytool -genkeypair` and hardcoded password from `.github/workflows/build-apps.yml`; added read-only workflow `permissions`.
  - Updated `.github/workflows/build-apps.yml` to load permanent signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) from GitHub Secrets, verify the decoded keystore with `keytool -list -storepass:env ANDROID_KEYSTORE_PASSWORD`, sign aligned release APKs with `apksigner` using `env:ANDROID_KEYSTORE_PASSWORD` and `env:ANDROID_KEY_PASSWORD`, verify via `apksigner verify`, and clean up the decoded keystore on exit.
  - Configured fail-closed gating so tag builds (`v*` / `V*` / `GITHUB_REF_TYPE=tag` / non-`workflow_dispatch`) and partial secret configurations fail immediately, while manual `workflow_dispatch` runs with zero signing secrets fall back to `./gradlew assembleDebug` for manual testing only.
  - Taught `scripts/scan-secrets.ts` (`KEYTOOL_INLINE_PASSWORD`, `APKSIGNER_INLINE_PASSWORD`) to detect inline `keytool`/`jarsigner` (`-storepass`, `-keypass`, `-srcstorepass`, `-srckeypass`, `-deststorepass`, `-destkeypass`) and `apksigner` (`--ks-pass`, `--key-pass`, `pass:...`) passwords across single-line, multi-line, `=`, and quoted forms while allowing `:env`, `:file`, `env:`, `file:`, `stdin`, shell variables, `${{ secrets.* }}`, and placeholders; redacted the historical inline password string in `docs/THREAT_MODEL.md`.
  - Added owner one-time keystore creation, SHA-256 fingerprint verification, encrypted backup, and GitHub Secrets setup runbook in `docs/ANDROID_RELEASE_SIGNING.md`; added `*.keystore` and `*.jks` to `.gitignore` without generating or committing any keystore.
  - Added H7 positive/negative workflow preflight and secret-scanner tests in `tests/task-h7-android-signing.test.ts`.
- Files: `.github/workflows/build-apps.yml`, `scripts/scan-secrets.ts`, `.gitignore`, `docs/THREAT_MODEL.md`, `docs/ANDROID_RELEASE_SIGNING.md`, `tests/task-h7-android-signing.test.ts`, `docs/maze/PROGRESS.md`.
- Command results:
  - `bun scripts/scan-secrets.ts`: PASS (760 files scanned, 0 findings).
  - `npm run lint`: PASS (`tsc --noEmit`).
  - `npx tsx --test tests/task-h7-android-signing.test.ts`: PASS (4/4).
  - `npm test`: 499/500 PASS (all H7 tests PASS; 1 pre-existing failure on `H5` due to `"packageManager": "bun@1.4.5"` absent in imported `package.json`).
- Open / NOT RUN:
  - Owner one-time local keystore creation, encrypted backup, and GitHub Secrets population (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) per `docs/ANDROID_RELEASE_SIGNING.md`.
  - Full Android Gradle (`./gradlew assembleRelease` / `assembleDebug`) & `apksigner` execution on GitHub Actions `ubuntu-latest`.

## TASK M1 — Reconcile Migration Schemas with `v2SchemaBootstrap.ts`
- Done:
  - Updated `daily_branch_summary`, `pos_receipt_batches`, and `business_licenses` (plus `idx_daily_branch_summary_uid_date` and `idx_pos_receipt_batches_uid_date`) in `migrations/0015_pricing_tax_batch_fts.sql` to match `worker/modules/_shared/v2SchemaBootstrap.ts` (`NOT NULL`, defaults, and primary keys).
  - Updated `vendor_sale_uuids`, `idx_vendor_sale_uuids_receipt`, and `idx_vendor_sale_uuids_uid` in `migrations/0018_business_type_configs_etims_addon_offline_uuid.sql` to match `v2SchemaBootstrap.ts` (`uid`, nullable `receipt_no`, PK `(uid, sale_uuid)`).
  - Updated `migrations/0023_org_hierarchy_and_rbac.sql` (`vendor_sale_uuids` backfill using `uid` instead of `owner_uid`), `migrations/0086_reconcile_runtime_schema_gaps.sql` (`idx_daily_branch_summary_uid_date`, `idx_vendor_sale_uuids_uid`), and `scripts/generate-v2-schema-bootstrap.ts` (`runtime_gap_indexes` filter), and regenerated `worker/modules/_shared/v2SchemaBootstrap.ts`.
  - Preserved columns added by later migrations (`0023` `legal_entity_id` / `branch_id`; `0026` `r2_key` / `document_id`) with zero new migration files and without touching any live database.
  - Added `tests/task-m1-migrations-schema-parity.test.ts` verifying full column/PK/default/index parity, executing every Worker `INSERT` for all four tables against an empty database built solely from `migrations/` in `production` mode (zero runtime DDL, zero SQL errors), and testing negative constraints.
- Files: `migrations/0015_pricing_tax_batch_fts.sql`, `migrations/0018_business_type_configs_etims_addon_offline_uuid.sql`, `migrations/0023_org_hierarchy_and_rbac.sql`, `migrations/0086_reconcile_runtime_schema_gaps.sql`, `scripts/generate-v2-schema-bootstrap.ts`, `worker/modules/_shared/v2SchemaBootstrap.ts`, `tests/task-m1-migrations-schema-parity.test.ts`, `docs/maze/PROGRESS.md`.
- Command results:
  - `npm run check:migrations`: PASS (`88 sequential files (0001..0087)`).
  - `npm run lint`: PASS (`tsc --noEmit`).
  - `bun scripts/scan-secrets.ts`: PASS (`761 files scanned, 0 hardcoded secrets detected`).
  - `npx tsx --test tests/task-m1-migrations-schema-parity.test.ts`: PASS (3/3).
  - `npm test`: 502/503 PASS (all M1, migration, and schema bootstrap tests PASS; 1 pre-existing failure on `H5` in `tests/wp03-environment-hardening.test.ts:820` because imported `package.json` omits `"packageManager": "bun@1.4.5"`).
- Open / NOT RUN:
  - No live Cloudflare D1 database touched (per TASK M1 constraint).


## TASK 04A-1 — Server staff token
- Done:
  - `worker/modules/_shared/staffToken.ts`: signed, expiring staff token (`stf1.<payload>.<HMAC>`), key derived from the owner's session digest, so it needs no new secret and cannot be used from another session.
  - `POST /api/business/staff/verify-pin` now returns `staff_token` (12h) after a correct PIN, and limits wrong PINs (10 per 5 min per business, then 429; a correct PIN resets the count).
  - `guards.ts` (`requireBusiness`, `resolveStaffActorForBusiness`) accept `x-staff-token`. A token fixes the staff identity and any `x-staff-role` header is ignored. A bad, expired or cross-business token returns 401; a header that disagrees with the token returns 403.
  - New env flag `REQUIRE_STAFF_TOKEN`. Unset = legacy headers still accepted (no till breaks on deploy). `true` = header-only staff identity is rejected with 401.
- Tests: `tests/task-04a1-staff-token.test.ts` (6). Full suite 509/509, lint, build, secret scan, dependency audit, migrations check pass on Node 24.24.0 / Bun 1.4.5. No migration added.
- Open:
  - 04A-2 (till app must store and send the token) before `REQUIRE_STAFF_TOKEN=true` is set.
  - 04A-3 (`server.ts`), 04A-4 (central default-deny, `docs/maze/AUTHZ_MODEL.md`).
  - A cashier signed in with the owner's own login and no staff headers still has owner rights; needs a staff-only login (after 04B).
  - Not tested on a real till.

## TASK 04A-2 — Till app sends the staff token
- Done:
  - `src/lib/staffSession.ts`: keeps the staff token in sessionStorage (this tab only, so a reload while locked keeps working), clears it on sign-out, unlock by manager/owner, and when the server rejects it.
  - `src/lib/api.ts`, `src/lib/v2Fetch.ts`, `src/lib/documentIntelligenceApi.ts`: attach `x-staff-token` to every authenticated request while a token is held. A 401 with a `STAFF_TOKEN_*` code sends the till back to the PIN screen and does NOT sign the owner out.
  - `BusinessApp.tsx`: stores the token after a PIN, and the owner's "lock counter to cashier" button now asks the server for one.
  - New `POST /api/business/staff/lock-to`: owner counter only; only for cashier/accountant/auditor (never manager/owner); refused if the request already carries staff identity.
- Tests: `tests/task-04a1-staff-token.test.ts` (8), `tests/task-04a2-staff-session.test.ts` (3). Full suite 514/514; lint, build, secret scan, dependency audit, migrations check pass (Node 24.24.0, Bun 1.4.5). No migration added.
- Open:
  - Do NOT set `REQUIRE_STAFF_TOKEN=true` until a real till has been tried (checklist in the PR/chat) and 04A-3 is done.
  - Not tested in a real browser or on a real till.

## TASK 04A-3 — Legacy Express (`server.ts`) staff token parity
- Done:
  - Updated `POST /api/business/staff/verify-pin` in `server.ts` to enforce the same 10-attempts / 5-min `staffpin:<uid>` rate limit (429 + `Retry-After` on lock, reset on valid PIN) and issue the same 12h `stf1.` `staff_token` via `signStaffToken` from `worker/modules/_shared/staffToken.ts` keyed by `tokenDigest(token)`.
  - Updated `assertNotReadOnlyStaffNode` in `server.ts` to verify `x-staff-token` via `verifyStaffToken`, ignore `x-staff-role` when token-authenticated, enforce `REQUIRE_STAFF_TOKEN=true`, and emit the same error statuses/codes/messages as the Worker (`STAFF_TOKEN_INVALID`, `STAFF_TOKEN_REQUIRED`, `STAFF_IDENTITY_MISMATCH`, `MEMBERSHIP_REVOKED`, `STAFF_NOT_FOUND`, `ROLE_ESCALATION_DENIED`, `FORBIDDEN`, and read-only Accountant/Auditor 403).
  - Left the rest of `server.ts` untouched.
- Files: `server.ts`, `tests/task-04a3-server-staff-token.test.ts`, `docs/maze/PROGRESS.md`.
- Command results:
  - `npx tsx --test tests/task-04a3-server-staff-token.test.ts`: PASS (1/1 parity suite covering valid, forged, tampered, expired, cross-session, wrong-owner, mismatched, deactivated, unknown, legacy, `REQUIRE_STAFF_TOKEN=true`, and PIN rate-limiting).
  - `npm run lint`: PASS (`tsc --noEmit`).
  - Full `npm test` suite: NOT RUN (per task instruction to run only the added test file and `npm run lint`).
- Open:
  - `04A-4` (central default-deny, `docs/maze/AUTHZ_MODEL.md`).
  - Not tested on a real till; keep `REQUIRE_STAFF_TOKEN` unset until a real till has been tried.


## 04A-4 status (main reverted to ade9e93 on 2026-12-15)
- Commit a8e4f85 ("implement and test maze authorization model") was reverted on main because it was incomplete: `worker/modules/_shared/routePolicies.ts` (imported by `worker/modules/registry.ts`) was never committed, `tsc` reported 4 errors (`ctx` undefined in analytics/priceIntelligence routes, an impossible `admin`/`vendor` comparison), ~190 tests failed at import, and it dropped `"packageManager": "bun@1.4.5"` from `package.json`.
- The original work is preserved on branch `fix/04a4-central-authorizati` (same commit). Redo 04A-4 in small pieces from there; do not merge it until `npm run lint` and `npm test` pass and every file it imports is committed (`git status` clean).
- CI: `build-apps.yml` artifacts now expire after 1 day (they were kept 90 days; the Windows installers are ~130 MB each).
