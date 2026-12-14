# Maze progress
WP00-WP02 complete. WP03 implemented. H1-H4 committed; H5-H6 implemented; H7 open. WP04 partial.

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

