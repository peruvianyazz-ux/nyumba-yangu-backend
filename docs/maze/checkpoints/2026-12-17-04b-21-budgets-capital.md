# Maze authorization checkpoint — 04B-21 and 04B-22

Date: 2026-12-17
Repository: `peruvianyazz-ux/nyumba-yangu-backend`
Working branch: `tasks-04b-13-fixed-assets-reporting-2026-12-16`
PR: #21 (open, unmerged; do not merge or deploy)

## Completed batches

### 04B-21 — Budgets & Capital Projects (10 routes)
- Branch-scoped budget and capital-project collection reads.
- Consolidated-only budget metadata and global budget-rule mutation.
- Tenant/branch collision checks for budget and capital-project IDs.
- Parent resource checks before idempotency replay for commentary, budget event posting, and capital approval.
- Budget-line branch validation and linked-budget branch validation.
- Branch-mapped legal entity and department checks.
- Capital-project rule output filtered to the authorized legal entity.

### 04B-22 — Salon & Professional Services (17 routes)
- Branch-isolated bootstrap, services, staff, stations, schedules, commission rules, packages, and customer package sales.
- Branch-scoped customer history and analytics.
- Appointment create/reschedule/deposit/status/complete now validate parent appointment branch and nested staff, station, service, deposit, and customer-package ownership.
- Service consumables are read through their owning branch-scoped service.
- Idempotency keys are scoped by operation and branch to prevent cross-branch replay.
- Global policy seeding is skipped for branch-restricted actors.
- Handler permissions now use canonical permission keys and are evaluated against the verified branch.
- Route policy branch scopes were aligned so branch-level actors reach the handler-level parent-resource checks.

## Regression coverage
- `tests/task-04b-21-budgets-capital.test.ts`
- `tests/task-04b-22-salon-catalog.test.ts`

## CI verification
GitHub Actions run **#659** passed on commit `6914c922b8356a6532a437b978e17b979448db47`:
- TypeScript typecheck: passed.
- JavaScript/TypeScript tests: **649 passed, 0 failed**.
- Python analytics tests: **5 passed**.
- Secret scan, dependency audit, migration check, Firestore rules lint: passed.
- Production frontend build: passed.
- Cloudflare Worker dry run: passed (no deployment).

## Authorization inventory
- Protected gateway routes: 908/908.
- Resource-level routes marked complete: **641/891**.
- Remaining TODO: **250**.
- These counts are from `docs/maze/authz-routes.md`.

## Safety boundary
- No schema/migration change.
- No production data mutation.
- No merge to `main`.
- No Cloudflare deployment.

## Resume instructions
1. Continue with 04B-23 Apparel & Fashion, split catalog/configuration from transaction workflows.
2. Preserve branch scope in both route policies and handler checks.
3. Validate parent and nested resources before replaying idempotency results.
4. Add regression tests and a new checkpoint after each passing CI batch.
