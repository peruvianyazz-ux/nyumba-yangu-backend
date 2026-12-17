# Checkpoint 04B-36 through 04B-41 — Analytics and decision engines (validated)

- Date: 2026-12-17
- Branch: `tasks-04b-13-fixed-assets-reporting-2026-12-16`
- Pull request: #21 (open draft; not merged)
- Validated head: `7517915b15a6f637d5b39b8172f70f551fd14c89`
- Full workflow run ID: `50057256572`
- Scope: 46 resource-level routes across Analytics (10), Pricing & Customer Analytics (7), Inventory Science (6), Cash Flow (8), Risk Management (8), and Simulation Lab (7).

## Authorization and regression scope

- Analytics: branch-filtered stock aggregates, branch-aware model/forecast reads, tenant-bound API keys, scoped ingest/refresh operations and forecast calendar rules.
- Pricing & Customer Analytics: branch-filtered rules, inputs, decisions and bundles; consolidated-only refresh; same-branch SKU ownership for pricing and bundles; operation/branch-scoped replay.
- Inventory Science: branch-scoped stock, reorder rules, demand, goods-received and supplier-price inputs; isolated snapshots and draft purchase orders; validate SKU/line ownership before replay.
- Cash Flow: branch-local cash inputs and balances, branch-aware rules/snapshots/commitments, protected global commitments, and branch-qualified settlement.
- Risk Management: assigned-branch defaults for rules, snapshots and scenarios; scoped inputs and ECL posting; branch/operation/resource-scoped idempotency.
- Simulation Lab: scoped rules, input metadata, saved twins and scenarios; snapshot ownership validation before scenario creation; branch-qualified deletion.

## Regression coverage

- `tests/analytics-foundations.test.ts`
- `tests/pricing-customer-analytics.test.ts`
- `tests/inventory-science.test.ts`
- `tests/cash-flow-engine.test.ts`
- `tests/risk-engine.test.ts`
- `tests/simulation-lab.test.ts`

## Validation

GitHub Actions workflow run ID `50057256572` completed successfully on the validated head:
- 715 JavaScript/TypeScript tests passed; 0 failed.
- TypeScript typecheck passed.
- Python analytics tests passed.
- Secret scan, dependency audit, migration check and Firestore rules lint passed.
- Production frontend build passed.
- Cloudflare Worker dry run passed; no deployment occurred.

The 46 routes are now recorded as verified in `docs/maze/authz-routes.md`. Resource-level inventory advances from 811/891 to **857/891 verified; 34 TODO remain**. Gateway authorization remains **908/908 protected routes**.

No migrations/schema changes, production data changes, merge or deployment. `main` remains untouched; PR #21 remains an open draft.
