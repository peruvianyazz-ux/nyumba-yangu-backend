# Current repository operating model — 2026-12-19

- **GitHub `main` is the source of truth.** Make changes on focused branches, open pull requests, run the complete CI pipeline, and merge only after validation and conflict checks.
- **AI Studio workspaces are retired for this project** because the repository exceeds their practical context limits. Do not ask the user to re-import the project into AI Studio, treat an AI Studio workspace as authoritative, or copy untracked workspace changes back into GitHub.
- Keep all changes compatible with the existing Cloudflare Workers + D1 production architecture. Preserve existing features, workflows, accounting, inventory, integrations, offline behavior and UI unless a scoped change explicitly requires otherwise.
- **A merge is not proof of production deployment.** The current deployment workflow delegates production deployment to Cloudflare Dashboard Git Integration; the Wrangler CLI deploy and D1 migration steps are skipped by its readiness gate. Check the workflow result and Cloudflare deployment status separately before claiming a release.
- Prefer bounded set-based reads, JOINs, grouped aggregates and D1 batches over per-record query loops. Retain single-row queries where the operation is genuinely singular or a sequential state transition is required. Preserve tenant/branch filters and idempotency.

---

# Handoff: Maze authorization work (WP04 / 04B) — read this first

Any coding agent or maintainer can resume from this file. Update the STATUS table in the same commit as the work.

## Goal
04B: every `/api/v2` route that takes a record ID, a nested record, an export or a related record must prove it only
touches the caller's tenant (and branch where the route declares branch scope). The gateway (`authorizeRoute`) already
checks permission and tenant for all 908 protected routes (`tests/wp04b-route-matrix.test.ts`). What is left is the
**handler level**: rows marked `TODO` in `docs/maze/authz-routes.md`.

## Current batch: 04B-3 (all four groups DONE; next: follow-up scan below, then 04B-4) — receivables, payables, bank reconciliation, treasury/FX (47 routes)
Branch: `claude/04b3-ar-ap-bank` (based on `main`). Files: `worker/modules/customerLedger/routes.ts` (ar),
`supplierLedger/routes.ts` (ap), `bankReconciliation/routes.ts`, `treasuryFx/routes.ts`.

### STATUS (update after every group; one commit per group)
| Group | Routes | Test file | State |
|---|---|---|---|
| G1 ar | 17 | tests/task-04b-ar.test.ts | DONE (15 tested, 2 static review: dunning rules) |
| G2 ap | 12 | tests/task-04b-ap.test.ts | DONE (12 tested) |
| G3 bank-reconciliation | 9 | tests/task-04b-bank.test.ts | DONE (9 tested; 1 real bug fixed: rules upsert) |
| G4 treasury-fx | 9 | tests/task-04b-treasury.test.ts | DONE (9 tested; 6 handler gaps fixed: foreign legal_entity_id / parent_entity_id / treasury_account_id links, reused primary-key ids -> 409, unchecked intercompany branches) |
| 04B-4 billing, ads, fulfillment | 43 | tests/task-04b-billing-ads.test.ts | DONE (43 routes; fixes: ad event ids, delivery-note links, pick-line ids; verified by a second agent) |

States: NOT STARTED, IN PROGRESS (say what is left), DONE (tests pass, mutation proof recorded, docs rows updated).

## How to do a group (one whole group per commit)
1. Read the group's handlers (grep the route paths; read only those functions). Never read `worker/index.ts` or `server.ts` whole.
2. For each route check: tenant tables are read/written with `business_id` (and `branch_id` where branch scope is declared) from the
   verified context, never body/query/params; a record fetched by ID is proven to belong to the tenant (and branch) before it is
   read, changed, deleted or exported; child records match the parent's tenant and branch; list filters and exports cannot widen scope.
   Fix gaps in place, no rewrites. If a fix needs a migration: STOP that route, mark it BLOCKED in `authz-routes.md`, tell the owner.
3. Write the test file listed above. Seed with the helpers in `tests/ledger-reporting-integrity.test.ts` (`createMigratedTestEnv`,
   `seedVendorTenant`, `apiJson`, copied at the top of `tests/task-04b-accounting.test.ts` — copy that header). Two tenants
   (`biz_a`/`tok_a`, `biz_b`/`tok_b`). For each ID route: A allowed on A's record; A denied on B's record, B's rows unchanged
   (compare counts/fields before and after) and B's values not in the response. Branch-scoped cases: see the last test in
   `tests/task-04b-accounting.test.ts` (`seedTestStaff`, `signStaffHeaders`). Many POST routes need an `Idempotency-Key` header.
4. Mutation proof: replace a tenant predicate (`business_id = ?`) in one or two queries with `(? IS NOT NULL)` (keeps the bind count), confirm
   a test fails, then restore. Record it in the Mutation log below.
5. Update the group's rows in `docs/maze/authz-routes.md`: tested routes cite the test; routes with no client-supplied ID are marked
   "Static review <date>: ..." (not "tested"). Do not mark a row verified unless a test exercises it.
6. Run the checks, commit, push.

## Checks (all must pass before a group is DONE)
Node 24.24.0, Bun 1.4.5: `bun install --frozen-lockfile`; `npm run lint`; the group's test file; `npm test` once at the end of the batch
(about 6 min); `VITE_APP_ENV=production npm run build`; `bun scripts/scan-secrets.ts`; `bun scripts/audit-deps.ts`; `npm run check:migrations`.

## Pitfalls seen so far

Historical AI Studio references below record earlier tool-related failures; they are retained as repository hygiene lessons, not as instructions to resume that workspace workflow.
- AI Studio / other tools have dropped `"packageManager": "bun@1.4.5"` from `package.json` three times and deleted lines of
  `docs/maze/PROGRESS.md`. Never reformat `package.json`. Check `grep -c packageManager package.json` = 1 before every push.
- Do not write tests against a guessed schema: copy seeds from existing passing tests. A test that was never run is not evidence.
- A test that only adds `?business_id=other` checks the gateway, not the handler. Test the direct ID.
- Staff headers need a signed token: use `signStaffHeaders` from `tests/helpers/staffHeaders.ts`.
- Do NOT set `REQUIRE_STAFF_TOKEN=true` in production until a real till test is done (owner decision).
- Do not add a migration without telling the owner first (Cloudflare may not apply it; the live D1 migration record is complete through 0087).

## Follow-up scan (open): client-supplied ids upserted by primary key alone
G3 found `POST /api/v2/bank-reconciliation/rules` accepting a client `id` with `ON CONFLICT(id) DO UPDATE` and no business guard, so tenant A could overwrite tenant B's row. Fixed in G3 (pre-check returns 404 for another tenant's id, plus `WHERE <table>.business_id = excluded.business_id` on the upsert).
`grep -rn "ON CONFLICT(id) DO UPDATE" worker/modules/*/routes.ts` finds about 55 more. For each: is `id` taken from the request body, and is the table's primary key `id` alone? If both, apply the same two-part fix and add a collision test (B creates id X, A posts id X with other values, B's row unchanged). Do this scan in the batch that owns each module and record it in the table below.

## Follow-up queue: client-supplied ids upserted by primary key alone (scan 2026-12-16, after G4)
Scan: `INSERT ... ON CONFLICT(id) DO UPDATE` on a table whose primary key is `id` alone, update branch has no `business_id` guard, id appears to come from the request. 49 upserts in total; 42 lack the guard; 8 of those use a server-generated id (not exploitable) and treasury_accounts is fixed in G4, leaving the 33 below (static triage: confirm the id really is client-supplied before changing anything; `supplierLedger/routes.ts:440` was read in G2 and needs a re-check for this specific pattern).
Recipe (as G3 bank rules and G4 treasury accounts): (1) before the upsert, `SELECT <owner column> FROM <table> WHERE id = ?`; if the row exists for another owner return 404/409 without echoing data; (2) add `WHERE <table>.<owner column> = excluded.<owner column>` to the DO UPDATE; (3) collision test: B creates a row with a known value, A posts B's id, assert 404/409 and B's row byte-identical; plus an own-id re-save control that still updates. Do not assume the owner column: `pf_*` tables use the owner column shown below, not business_id.

| File:line | Table | Owner column(s) in migrations | State |
|---|---|---|---|
| reporting/routes.ts:581 | entity_accounting_policies | business_id | TODO |
| reporting/routes.ts:686 | reporting_policy_rules | business_id | TODO |
| schoolBookshop/routes.ts:498 | bookshop_policy_rules | business_id | TODO |
| schoolBookshop/routes.ts:981 | bookshop_course_catalogues | business_id | TODO |
| schoolBookshop/routes.ts:1166 | bookshop_stationery_items | business_id | TODO |
| eventsErp/routes.ts:1362 | event_ticket_categories | business_id | TODO |
| eventsErp/routes.ts:2238 | event_guests | business_id | TODO |
| apparelFashion/routes.ts:820 | fashion_markdown_schedules | business_id | TODO |
| apparelFashion/routes.ts:1249 | fashion_item_valuations | business_id | TODO |
| apparelFashion/routes.ts:2347 | fashion_policy_rules | business_id | TODO |
| tax/routes.ts:1076 | exemptions | business_id | TODO |
| crmSales/routes.ts:4537 | support_sla_policies | business_id | TODO |
| fixedAssets/routes.ts:1015 | fixed_asset_rules | business_id | TODO |
| accounting/posting.ts:1989 | recurring_journal_templates | business_id | TODO |
| cashFlow/routes.ts:1359 | cash_flow_commitments | business_id | TODO |
| realEstate/routes.ts:684 | re_landlords | business_id | TODO |
| realEstate/routes.ts:806 | re_properties | business_id | TODO |
| realEstate/routes.ts:968 | re_units | business_id | TODO |
| realEstate/routes.ts:1080 | re_tenants | business_id | TODO |
| budgets/routes.ts:613 | budget_capital_rules | business_id | TODO |
| pharmacy/routes.ts:736 | pharmacy_policy_rules | business_id | TODO |
| pharmacy/routes.ts:1461 | pharmacy_patients | business_id | TODO |
| pharmacy/routes.ts:1672 | pharmacy_licences | business_id | TODO |
| personalFinance/routes.ts:1206 | pf_category_rules | household_id, owner_uid | TODO |
| personalFinance/routes.ts:1301 | pf_recurring_bills | household_id, owner_uid | TODO |
| personalFinance/routes.ts:1538 | pf_savings_goals | household_id, owner_uid | TODO |
| personalFinance/routes.ts:1760 | pf_debts | household_id, owner_uid | TODO |
| itemModel/routes.ts:990 | item_batches | business_id | TODO |
| costAccounting/routes.ts:452 | cost_accounting_rules | business_id | TODO |
| costAccounting/routes.ts:1904 | standard_cost_cards | business_id | TODO |
| accountingClose/routes.ts:1960 | accounting_close_rules | business_id | TODO |
| supplierLedger/routes.ts:440 | ap_suppliers | business_id | TODO |
| documentIntelligence/routes.ts:521 | doc_intel_quota_rules | business_id | TODO |

## Mutation log
- G3 bank: removing the tenant predicate from the three statement-line-by-id lookups (manual-match, unmatch, create-journal) and the journal-line lookup each fails tests/task-04b-bank.test.ts; removing the rules pre-check fails the rule-collision test (before the fix that test failed with 200). Equivalent (second layer): the rules upsert `WHERE business_id` guard alone, and the C2B select alone (the C2B UPDATE repeats the uid check).
- G1 ar: removing the tenant predicate from the customer-by-id lookups (7 places), invoice-by-id lookups (4) and the dunning invoice query each makes tests/task-04b-ar.test.ts fail. Removing it from the receipt-allocation invoice query alone does NOT fail (equivalent mutant: the query is also bound to the caller's own customer_id).
- G2 ap: removing the tenant predicate from supplier-by-id (4 places), the B2C supplier lookup, the payment bills IN-list and the B2C payment lookup each fails tests/task-04b-ap.test.ts. Removing it from the credit-note bill lookup alone does NOT fail (equivalent mutant: the bill must also match the supplier).
- G2 note: payments on the caller's own bill are parked by the rules engine (409 APPROVAL_REQUIRED); the test treats that as 'reached own bill' and requires that another tenant's bill never creates an approval.
- G1 note: the 404 message echoes the ID the caller sent; that is not a leak. Assert on B's data (`SECRET-B...`) not on the ID.

- G4 treasury: removing the tenant predicate from the overview treasury-accounts query, from the entity-in-business check, or from the treasury-account link check each fails tests/task-04b-treasury.test.ts; removing the intercompany source/target branch resolvers fails it. Removing the `resolveTenantBranchId` call on body `branch_id` alone does NOT fail it: the gateway already rejects a foreign `branch_id` in the body, so the handler check is a second layer.
- G4 notes: (1) every treasury table has `id TEXT PRIMARY KEY` alone, so a client `id` that exists in another business used to fail the INSERT with a database error; handlers now return 409 `ID_CONFLICT` before writing and before posting any journal. (2) Treasury handlers call `requirePermission` without a branch, so staff whose role is limited to one branch are refused on every branch (403), including their own; this is safe but stricter than the declared scope `none` (owner decision if branch staff should use treasury). (3) Functional gap, NOT fixed (not an isolation issue): migration 0039 seeds the FX accounts 1195, 2195, 3050, 3060, 4105, 5285 only for businesses that existed when it ran; a business created later gets `JournalPostingError: Unknown chart of accounts code` (HTTP 500) on `/revalue` and `/intercompany` and the realised-FX settlement. The test seeds them with `seedFxAccounts`. Owner decision: seed them in `ensureBusinessCoa` or via a new migration (do not add a migration without asking).

## Resume prompt (paste to any Claude agent)
"Read docs/maze/HANDOFF.md on branch claude/04b3-ar-ap-bank of peruvianyazz-ux/nyumba-yangu-backend, continue from the STATUS table, finish the next group, update the file, commit and push to that branch. Do not push to main."

## Later batches
04B-4 .. 04B-18 are defined on the owner's prompt page (module groups, same method). After each batch the owner sends the branch name for review.

## Open findings for the owner (not security, not fixed here)
- **Intercompany posting (FIXED, branch claude/intercompany-chart-fix).** Accounts 1195/2195 are now in the chart template for new businesses, and `loadBusinessCoaWithRoles` adds just those two (idempotent, `INSERT OR IGNORE`) to an existing chart that lacks them. Tests: `tests/task-intercompany-chart.test.ts`. An optional eager backfill for all live businesses is the same `INSERT OR IGNORE ... FROM businesses` pair as migration 0039.
- **Root-level patch files were committed to main** by an upload (`04b3-g4-treasury.patch`, `04b4-billing-ads-fulfillment.patch`). They were applied on branch `claude/04b3-g4-04b4` and removed there.
- **04B-5 commerce (45 routes, `tests/task-04b-commerce.test.ts`) DONE (5/5 pass).** Hardened `worker/modules/commerce/{routes.ts,vanRoutes.ts,helpers.ts}` and `server/commerceStore.ts`: tenant/branch predicates on reads & mutations, FK/scope validation, cross-branch code/ID overwrite guards, Express 404 parity on `/promotions/toggle` and `/orders/:id/fulfill`, and passing resolved `branchId` to `requirePermission`. Mutation log: replacing `business_id = ?` with `(? IS NOT NULL)` in `orders/:id/fulfill` (`routes.ts`) and `commissions/:id/pay` (`vanRoutes.ts`) fails `tests/task-04b-commerce.test.ts` subtests 4 & 5 (`Expected 400/403/404, got 200` for business-wide `stf_biz`). All 45 `commerce` rows in `docs/maze/authz-routes.md` updated (0 TODOs remaining).

## 04B-5 commerce: coverage gap (RESOLVED by 04B-5b, tests/task-04b-commerce-direct-ids.test.ts)
Mutation testing (replace `business_id = ?` with `(? IS NOT NULL)` on one line, run the commerce tests) found 26 of 51 by-ID tenant filters that the 04B-5 tests did not prove. 04B-5b adds 3 tests: (1) direct-ID attacks by Business A's owner in branch `main` (B's rows live there, so no branch check can mask a missing tenant filter), each asserting the exact refusal code, B unchanged and nothing of B echoed; (2) reusing B's client-chosen ids creates only A's own row; (3) two businesses sharing a client-chosen id (promotion, coupon, rep, customer) never affect each other.
Result: 21 of the 26 are now caught (routes.ts 289, 706, 860, 1078, 1406, 1418, 1835, 2634; vanRoutes.ts 380, 404, 557, 658, 862, 1057, 1094, 1378 and the rest listed in the test). 12 survive by design and are recorded here: they are writes keyed by ids that the server generates (order, commission entry, van load and van load line ids) or fetches through an earlier tenant-scoped lookup, so another business cannot choose or collide with them: routes.ts 1937 (gift card update), 1991 (layaway update), 2485 (order fulfil update); vanRoutes.ts 599, 1174, 1330, 1453, 1494, 1563, 1615. The filters stay as defence in depth.
Open check for 04B-6 (CRM): gift cards and layaway plans are created in worker/modules/crmSales/routes.ts. Confirm whether clients can choose their ids; if so add a shared-id collision test, because routes.ts 1937 and 1991 depend on those ids being unique per business.

## 04B-6b: CRM same-id collision tests (Claude)
- Added to `tests/task-04b-crm.test.ts`: 23 collision cases (Alpha rows cloned into Beta under the SAME ids, one Alpha write replayed, Beta must stay byte-identical) and 8 foreign-reference cases (body ids that exist only in Beta must be refused, no row created, with a positive control for each).
- Mutation re-run on the 41 CRM by-ID filters that survived before: 29 are now caught (24 by the first set of cases, 5 more after adding cases for quotation-with-opportunity, loyalty redeem, order-with-quotation, deposit refund with layaway, layaway complete with held deposit). 12 still survive: 11 are SELECT lookups of body-supplied ids where a second check (customer/branch match) still refuses the request, which the foreign-reference tests prove; 1 (layaway complete invoice update, line ~4346) updates a server-generated invoice id, so a cross-tenant collision cannot occur (defence in depth only).
- `support_sla_policies` ON CONFLICT(id): safe. It has an ownership pre-check and a `WHERE support_sla_policies.business_id = excluded.business_id` guard.

## G-3: tenant SQL lint ratchet (Claude)
- Finding: a mutation sample on procurement (30 query filters, `business_id = ?` replaced by `(? IS NOT NULL)`) was caught by the existing tests only 1 time in 30. The authorization tests check branch scope inside ONE business; very few seed a second business, so removing a tenant filter from a list or sub-query would not fail any test. The code itself is correct today.
- Added `tests/task-g3-tenant-sql-lint.test.ts`: scans every SELECT/UPDATE/DELETE under `worker/` that touches a table with a `business_id` column (taken from the migrations) and requires `business_id` after its WHERE. 147 existing statements are recorded in `tests/fixtures/g3-tenant-sql-baseline.json` as a ratchet: new violations fail, the baseline may only shrink (MAX_BASELINE = 147).
- Re-run of the same 30 procurement mutations: 25 caught by the lint (5 remain: statements where `business_id` appears twice, so one copy survives).
- Open: triage the 147 baseline statements. Expected classes: owner lookups (`SELECT business_id FROM t WHERE id = ?` followed by a code comparison), platform or global tables, payment-callback lookups by provider id, anonymised benchmark aggregates, bootstrap and job maintenance, dynamic `WHERE ${conditions}` built elsewhere. Anything that is a real by-id read or write on a composite-key table without a later ownership check should get the filter added.

### G-3 baseline triage (147 statements) - result: no tenant leak found
Classified by reading the code around each statement.
- 54 by-id lookups (`SELECT ... WHERE id = ?`, including multi-line ones): each is followed by a `business_id` comparison or a collision check that returns 404 (equipmentRental, cashFlow, ap_suppliers, workflows, payroll, itemModel, franchise and others). Safe. Exceptions that are safe for other reasons: `partner_clicks` is looked up by a signed token, `price_alerts` is scoped by `owner_uid` (consumer data).
- 27 dynamic `WHERE ${...}` statements: the condition list starts with `business_id`, except 4 `benchmark_contributions` reads (anonymised opt-in aggregates; the interpolated column is checked against `ALLOWED_METRIC_COLUMNS`) and 1 reporting query whose list begins with `jl.business_id = ?`. Safe.
- 22 platform or global tables (canonical catalogue, benchmarks, subscription discounts, affiliate partners): not tenant data by design.
- 19 jobs and bootstrap statements (`v2SchemaBootstrap.ts`, analytics and price-alert jobs, ad payment callbacks): global maintenance, run without a tenant.
- 4 payment-callback lookups by provider checkout id.
Remaining risk is regression only: the tests do not seed a second business, so these relationships are guarded by code review and by this lint, not by behaviour tests. Next: two-business tests for tax, eTIMS, compliance, fraud and vault (G-4 mutation sample: 75 of 78 filters survived the module tests).

## A-1: organisation registry (Claude)
Added src/shared/orgRegistry (permissions, 12 core roles, 3 business sizes, duty conflicts, 21 vertical presets) with tests/org-registry.test.ts and generated docs/maze/permission-matrix.md and permissions-existing.md. No runtime, route, UI or migration change. 17 enforced keys (16 canonical plus admin.catalog) and 36 planned finer keys. Vertical role lists for 19 of 21 verticals are pending the owner (ROLE_PRESETS_INPUT.md).

## SIGNUP-3 contract end date (31 Dec 2026)
Shipped on feat/staff-contract-end. Open: decide whether HR should still be able to issue company IDs (today `staff.manage` allows it). Anyone edited before this fix may need their company ID issued again. Next: A-4 till approvals.
