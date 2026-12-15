# Maze progress
WP00-WP02 complete. WP03 implemented. H1-H4 committed; H5-H7 open. WP04 partial.

## TASK 04A-4a (complete)
- Done: Declared route policies (`public`, `session`, `business`, `platform_admin`) for all 923 registered routes in `worker/modules/_shared/routePolicies.ts`; implemented `authorizeRoute` and `assertRoutePolicyConfigured` in `worker/modules/_shared/guards.ts` (enforcing `403 AUTHZ_POLICY_MISSING`, `403 AUTHZ_PERMISSION_REQUIRED`, session, verified active business, tenant/branch scope, and canonical permissions while keeping `platform_admin` separate); wired `authorizeRoute` as the single entry point in `ModuleRouter.handle` (`worker/modules/registry.ts`); added `tests/task-04a4a-route-authz.test.ts`.
- Files: `worker/modules/_shared/routePolicies.ts`, `worker/modules/_shared/guards.ts`, `worker/modules/registry.ts`, `tests/task-04a4a-route-authz.test.ts`, `docs/maze/PROGRESS.md`.
- Results: `npm run lint` PASS; `npx tsx --test tests/task-04a4a-route-authz.test.ts` PASS (5/5); `npm test` 519/520 PASS (1 pre-existing failure in `tests/wp03-environment-hardening.test.ts` H5 because `packageManager` is absent from container `package.json`).
- Open items: H5-H7 and remaining WP04 tasks (`04A-4b`/legacy `worker/index.ts` or `04B`).
