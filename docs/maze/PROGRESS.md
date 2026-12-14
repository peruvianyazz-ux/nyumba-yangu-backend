# Maze progress
WP00-WP02 complete. WP03 implemented. H1-H4 committed; H5-H7 open. WP04 partial.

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
