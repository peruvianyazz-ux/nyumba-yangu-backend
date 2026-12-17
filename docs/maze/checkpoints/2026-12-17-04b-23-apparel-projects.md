# Maze authorization checkpoint — 04B-23 Apparel & Projects parent-scope correction

Date: 2026-12-17
Repository: `peruvianyazz-ux/nyumba-yangu-backend`
Working branch: `tasks-04b-13-fixed-assets-reporting-2026-12-16`
PR: #21 (open, unmerged; do not merge or deploy)

## Completed: 04B-23 Apparel & Fashion (17 routes)

### Catalog and configuration
- Branch-filtered bootstrap for variants, stock, jewellery specs, valuations, policies, markdowns, CPE-independent transaction resources and network data; shared business-wide collection and SKU catalog semantics preserved.
- Collection mutations validate branch ownership and business-wide collection-code uniqueness.
- Variant grids validate business-owned collection references while variant and stock rows remain branch-bound.
- Markdown schedules support branch-owned schedules and consolidated global schedules. A branch actor applying a global schedule is restricted to their own branch; consolidated actors may apply it across branches.
- Document references in jewellery specs and valuations are validated against the same business and branch.
- Jewellery specs, valuations and policy rules validate resource IDs before replay/upsert and scope idempotency by branch.

### Operations
- Custom orders validate branch-owned IDs/order numbers, preserve shared collection references, and scope idempotency by branch.
- Custom-order settlement loads and validates the parent order branch before replay; updates are branch-bound.
- Repair creation uses branch-aware policy lookups and branch-owned identifiers; repair completion validates the parent branch before replay.
- Reservations validate branch/SKU/variant consistency and branch-owned identifiers; status changes validate the parent and variant before replay.
- Stock adjustments validate branch/SKU/variant/spec/policy context and branch-owned identifiers; decisions validate the parent and variant branch before replay.
- Transaction writes and inventory updates include branch predicates.

## Project parent-scope correction
The project handlers already checked parent ownership, but five route-policy entries were incorrectly marked `branchScope: none`. Changed them to `consolidated` so branch-scoped actors can reach the handler's parent lookup:
- `GET /api/v2/projects/:id/profitability`
- `POST /api/v2/projects/:id/milestones`
- `POST /api/v2/projects/:id/milestones/:milestoneId/bill`
- `POST /api/v2/projects/:id/costs`
- `POST /api/v2/projects/:id/recognize-cogs`

This preserves the intended result: foreign-tenant parent IDs return 404; same-business resources outside the actor's branch return 403. Coverage: `tests/task-04b-24-projects.test.ts`.

## Regression coverage
- `tests/task-04b-23-apparel-catalog.test.ts`
- `tests/task-04b-23-apparel-operations.test.ts`
- Existing `tests/apparel-fashion.test.ts` legacy workflows remain passing.
- `tests/task-04b-24-projects.test.ts`

## CI verification
GitHub Actions run **#712** passed on the latest branch head:
- TypeScript typecheck: passed.
- JavaScript/TypeScript tests: **685 passed, 0 failed**.
- Python analytics tests: **5 passed**.
- Secret scan: 818 files scanned, 0 hardcoded secrets.
- Dependency audit: 0 disallowed advisories.
- Migration check and Firestore rules lint: passed.
- Production frontend build: passed.
- Cloudflare Worker dry run: passed (no deployment).

## Authorization inventory
- Protected gateway routes: **908/908**.
- Resource-level routes marked complete: **658/891**.
- Remaining TODO: **233**.
- Inventory source: `docs/maze/authz-routes.md`.

## Safety boundary
- No schema or migration changes.
- No production data mutation.
- No merge to `main`.
- No Cloudflare deployment.
- Existing architecture and shared catalog behavior preserved.

## Resume instructions
1. Continue with 04B-24 ISP Fibre ERP, in small sub-batches.
2. Preserve branch scoping for subscribers, CPE, invoices, payments, vouchers, tickets, outages and utilisation.
3. Keep ISP plans business-shared while restricting plan mutation to the owning branch; verify this against existing schema semantics.
4. Scope all idempotency keys by branch and validate parent/child ownership before replay.
5. Add regression tests and a new checkpoint after each passing CI batch.
