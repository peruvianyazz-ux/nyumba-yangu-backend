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
- Done: rejected unsigned Worker `x-staff-id` / `x-staff-role` identity claims regardless of `REQUIRE_STAFF_TOKEN`.
- Done: added allowlisted tenant-bound repository operations for list/insert/update/delete/direct-ID/parent-child access, with bound values, tenant predicates, and automatic assigned-branch filtering. Initial allowlist is limited to partner and advertising tables with verified ownership columns.
- Done: migrated four partner read routes (`GET /api/v2/partners`, `/api/v2/partners/schedules`, `/api/v2/partners/:id/feeds/runs`, and `/api/v2/partners/catalog`) to the repository; all four policies declare consolidated scope, owners retain consolidated access, and branch-restricted staff default to their assigned branch. Explicit cross-branch requests remain denied.
- Done: added repository and route tests for same-tenant reads, cross-tenant direct-ID/update/delete denial, forced tenant/branch ownership on inserts, nested partner-feed ownership including cross-tenant and parent/child branch mismatch, table allowlisting, consolidated owner reads, and branch-restricted partner, schedule, catalog, click, conversion, reconciliation, and performance-report reads.
- Done: generated `docs/maze/authz-routes.md` from all **923** route policy entries (**908 protected**, **15 public**); the partner listing, schedule listing, nested feed-run, partner catalog, clicks, conversions, reconciliation list/detail, and performance report routes are marked covered; unverified routes remain TODO (899 protected routes).
- Files: `worker/modules/_shared/guards.ts`, `worker/modules/_shared/routePolicies.ts`, `worker/modules/partnerAffiliate/routes.ts`, `tests/wp04-auth-tenancy.test.ts`, `tests/task-04a1-staff-token.test.ts`, `docs/maze/authz-routes.md`, `docs/maze/PROGRESS.md`.
- Validation: NOT RUN in this GitHub-only environment. CI has not run. No migrations, production database changes, UI changes, or deployment.
- Open: legacy Express `server.ts` still has a header-only fallback when `REQUIRE_STAFF_TOKEN` is false; repository tooling only supports whole-file replacement, while `RULES.md` prohibits reading that large file whole. Do not bypass that rule. Remaining route handlers/services, nested records, direct IDs, exports and related records still require per-resource scoping/tests; remove all remaining client-header trust; eliminate every TODO; run required lint/tests and inspect `git status --short`.
