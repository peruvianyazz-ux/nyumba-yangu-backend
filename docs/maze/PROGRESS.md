# Maze progress
WP00-WP02 complete. WP03 implemented. H1-H4 committed; H5-H7 open. WP04 partial.

## TASK 04A-4a (complete)
- Done: Declared route policies (`public`, `session`, `business`, `platform_admin`) for all 923 registered routes in `worker/modules/_shared/routePolicies.ts`; implemented `authorizeRoute` and `assertRoutePolicyConfigured` in `worker/modules/_shared/guards.ts` (enforcing `403 AUTHZ_POLICY_MISSING`, `403 AUTHZ_PERMISSION_REQUIRED`, session, verified active business, tenant/branch scope, and canonical permissions while keeping `platform_admin` separate); wired `authorizeRoute` as the single entry point in `ModuleRouter.handle` (`worker/modules/registry.ts`); added `tests/task-04a4a-route-authz.test.ts`.
- Files: `worker/modules/_shared/routePolicies.ts`, `worker/modules/_shared/guards.ts`, `worker/modules/registry.ts`, `tests/task-04a4a-route-authz.test.ts`, `docs/maze/PROGRESS.md`.
- Results: `npm run lint` PASS; `npx tsx --test tests/task-04a4a-route-authz.test.ts` PASS (5/5); `npm test` 519/520 PASS (1 pre-existing failure in `tests/wp03-environment-hardening.test.ts` H5 because `packageManager` is absent from container `package.json`).
- Open items: H5-H7 and remaining WP04 tasks (`04A-4b`/legacy `worker/index.ts` or `04B`).

## TASK 04A-4b (complete; merged and deployed per owner confirmation)
- Done: Business routes require a verified business (explicit non-ACTIVE statuses denied; missing legacy status retains ACTIVE default); staff identity requires an existing active `shop_staff` record even if role assignments remain; client staff-role assertions without verified staff identity and role mismatches fail with `ROLE_ESCALATION_DENIED`; platform admins are rejected from tenant staff-header flows.
- Tests added: forged role without identity, staff role escalation, deleted staff with lingering assignment, inactive business, platform-admin staff-header misuse. Existing 04A-4a tests continue covering cross-tenant rejection and authorized access.
- Files: `worker/modules/_shared/guards.ts`, `tests/task-04a4a-route-authz.test.ts`, `docs/maze/AUTHZ_MODEL.md`, `docs/maze/PROGRESS.md`.
- Validation: Owner confirmed all checks passed, PR #4 merged, and Cloudflare deployment succeeded. No migration required or created.
- Open: TASK 04B tenant data-access coverage.


## TASK 04B (in progress; not complete)
- Done: rejected unsigned `x-staff-id` / `x-staff-role` identity claims in the Worker regardless of `REQUIRE_STAFF_TOKEN`; added generic tenant-bound list/insert/update/delete/direct-ID/parent-child repository operations with bound values, validated identifiers, tenant predicates, and automatic assigned-branch filtering.
- Done: added tenant repository regression tests for same-tenant reads, cross-tenant direct-ID/update/delete denial, tenant ownership override on insert, and branch-scoped list/direct-ID/update/delete denial.
- Done: generated `docs/maze/authz-routes.md` from all **923** route policy entries (**908 protected**, **15 public**). Unverified resource-level tests remain explicitly TODO.
- Files: `worker/modules/_shared/guards.ts`, `tests/wp04-auth-tenancy.test.ts`, `tests/task-04a1-staff-token.test.ts`, `docs/maze/authz-routes.md`, `docs/maze/PROGRESS.md`.
- Validation: NOT RUN in this GitHub-only environment. CI has not yet run. No migrations, production database changes, UI changes, or deployment.
- Open: verify legacy Express staff-token enforcement; enumerate and tenant-scope every route handler/service including nested records, direct IDs, exports and related records; add per-resource positive and cross-tenant/cross-branch tests; remove all remaining client-header trust; eliminate every TODO from the coverage table; run required lint/tests and inspect `git status --short`.
