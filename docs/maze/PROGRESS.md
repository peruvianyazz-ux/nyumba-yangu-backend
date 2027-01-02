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

## TASK 04B (continuation: validation, header-trust removal, gateway matrix)
- Done: fixed the 5 type errors and the failing repository test left by the earlier unvalidated work (the performance-report expectation now includes the legitimately inserted `pa_inserted` partner).
- Done: `server.ts` `assertNotReadOnlyStaffNode` now rejects any `x-staff-id` / `x-staff-role` without a valid `x-staff-token` (401 `STAFF_TOKEN_REQUIRED`) regardless of `REQUIRE_STAFF_TOKEN`, matching the Worker. The only remaining `x-staff-*` reads are the two central resolvers, and both reject unsigned headers; `/api/business/staff/lock-to` denies requests that carry them.
- Done: repository SQL in `guards.ts` now contains a literal `business_id = ?` predicate in every statement, so `src/shared/orgRbac/tenancyAudit.test.ts` keeps auditing it.
- Done: new `tests/wp04b-route-matrix.test.ts` drives every route in `ROUTE_POLICIES` through `authorizeRoute`: same-tenant allow; cross-tenant deny (query, body, `*`); cross-branch and consolidated deny for a branch-restricted staff token, with a positive control (859 routes reachable on the own branch); anonymous 401; non-admin 403 on platform_admin routes; unsigned staff headers 401. Mutation checks (trusting client business_id; branch-scope match-any) fail the matrix on 856 routes.
- Done: older suites moved to the signed-token model via `tests/helpers/staffHeaders.ts` (`signStaffHeaders`, `seedTestStaff`): 04A-1, 04A-3, 04A-4a, analytics-foundations, compliance-registry, crm-sales-loyalty-tickets, franchise-vault-workflows, model-governance, pharmacy, pricing-customer-analytics, procurement-workflow. Role-only header cases now use seeded staff.
- Done: `docs/maze/authz-routes.md` regenerated with separate gateway and resource-level columns (gateway 908/908 protected routes; resource-level 9 verified).
- Static scan (not a test): module and `worker/index.ts` SQL on tenant tables without an owner predicate shows only payment callbacks, public ad telemetry, platform-admin and global-catalog queries. `server.ts`, `server/storage.ts` and `api/index.ts` were not scanned.
- Files: `server.ts`, `worker/modules/_shared/guards.ts`, `worker/modules/partnerAffiliate/routes.ts`, `tests/wp04b-route-matrix.test.ts`, `tests/helpers/staffHeaders.ts`, the test files listed above, `docs/maze/authz-routes.md`, `docs/maze/PROGRESS.md`.
- Results: see final report in chat for command results; no commit, push or deploy to the remote; no migrations.
- Open: resource-level verification (direct IDs, nested rows, exports) for the remaining ~882 business/session routes is still TODO; legacy `worker/index.ts` and `server.ts` routes are outside the policy table; Express `server.ts`/`storage.ts` handlers not audited.
- Validation: NOT RUN in this GitHub-only environment. Must run `npm run lint` and `npx tsx --test tests/task-04a4a-route-authz.test.ts`; then `git status --short`.
- Open: review test results and confirm legacy Express backend coverage before marking full WP04 authorization complete. No migration required or created.

## TASK 04B (Express staff-header trust fix)
- Done: Updated `assertNotReadOnlyStaffNode` in `server.ts` to reject any `x-staff-id` or `x-staff-role` header without a valid `x-staff-token` with `401 STAFF_TOKEN_REQUIRED` regardless of `REQUIRE_STAFF_TOKEN`, preserving signed-token verification, role/membership checks, and error behavior; updated `tests/task-04a3-server-staff-token.test.ts` with `401 STAFF_TOKEN_REQUIRED` expectations for unsigned headers, explicit forged cashier-ID-only and manager-role-only cases, Worker/Express parity checks, and signed cashier + manager workflow checks.
- Files: `server.ts`, `tests/task-04a3-server-staff-token.test.ts`, `docs/maze/PROGRESS.md`.
- Results: `npm run lint` PASS; `node --experimental-strip-types --test tests/task-04a3-server-staff-token.test.ts` PASS (1/1).
- Open items: Worker `REQUIRE_STAFF_TOKEN` transition remains controlled by `env.REQUIRE_STAFF_TOKEN` as before; no commit, push, or deploy performed.

04B-1 done: hardened all 51 payroll and business admin/sync/devices/orgRbac/governance routes (tenant/branch scoping, direct ID/PK checks, parent/child branch checks); added tests/task-04b-payroll-business.test.ts (2/2 pass) and updated docs/maze/authz-routes.md (0 payroll/business TODOs remaining); npm run lint pass. Verified by Claude: full suite, mutation check (removing the tenant predicate from payroll run lookups fails the test).

- TASK 04B-2 (accounting): verified 43 routes in coa.ts, posting.ts, accountingClose/routes.ts; added tests/task-04b-accounting.test.ts
04B-2 fix (Claude): the AI Studio test crashed in setup and only re-checked the gateway, so it was replaced. tests/task-04b-accounting.test.ts now posts real journals for two tenants and checks direct-ID routes (journal read/reverse/clear-suspense, GL drill-down, chart-of-accounts edit/delete, recurring schedule, branch-scoped manager). Mutation-checked: removing the tenant predicate from the journal read, recurring lookup and chart-of-accounts queries fails the tests. Routes without an ID parameter are marked "static review" in authz-routes.md, not as tested. No accounting handler needed a code change.

04B-3 G4 done (treasury-fx): 9 routes verified in tests/task-04b-treasury.test.ts (5/5 pass; 4 of 5 tests fail on the old handlers). Fixed in worker/modules/treasuryFx/routes.ts: foreign legal_entity_id / parent_entity_id / treasury_account_id and unchecked branch ids are now rejected (404/403), and a client id that already exists in any business returns 409 before anything is written. 04B-3 has no TODO rows left (AR 2 are static review). Not fixed (owner decision): FX accounts missing for businesses created after migration 0039; see HANDOFF.md.
- TASK 04B-4 (subscriptions, ads, fulfillment): 43 routes in tests/task-04b-billing-ads.test.ts (3/3 pass). Fixed: event promo/campaign could use another tenant's event (promo featured it); delivery note could link another tenant's or branch's pick/pack list; pack line could reference a foreign pick line. Open: subscribe marks invoices PAID without verified payment; trial_days and now_ms are taken from the request.
- TASK 04B-5 (commerce and sales): hardened and verified all 45 commerce routes in worker/modules/commerce/{routes.ts,vanRoutes.ts,helpers.ts} and server/commerceStore.ts (tenant/branch scoping, FK validation, cross-branch overwrite guards, direct-ID ownership checks, and passing resolved branchId to requirePermission); added tests/task-04b-commerce.test.ts (5/5 pass, mutation-checked on orders/:id/fulfill and commissions/:id/pay); updated docs/maze/authz-routes.md (0 commerce TODOs remaining); npm run lint pass.
- TASK 04B-6 (CRM and CRM-Sales): hardened and verified all 51 CRM / CRM-Sales routes in worker/modules/crmSales/{routes.ts,bootstrap.ts} and worker/modules/_shared/routePolicies.ts (consolidated/branch scoping, direct-ID and FK branch/tenant checks, global-PK rule/SLA collision guards, upfront permission checks, and branch-scoped bootstrap/Customer 360 queries); added tests/task-04b-crm.test.ts (2/2 pass); updated docs/maze/authz-routes.md (0 CRM TODOs remaining).


## TASK 04B-7 and 04B-8 — implementation on `tasks-04b-7-04b-8`
- 04B-7: addressed the 44 tax, eTIMS, compliance and fraud resource-level routes. Tax exemption IDs now have tenant/branch-conditional upserts and validated jurisdiction/category/customer/SKU references; tax classifications validate SKU branch ownership. eTIMS submission tracking verifies the source sale and optional journal belong to the same business and branch, derives receipt metadata from the sale, and performs no seed writes before those checks. eTIMS stock master, stock movements and reverse-invoice SKU references are branch-qualified. Compliance pack/checklist/evidence operations authorize the stored branch and verify checklist-item parent/branch ownership. Fraud POS audit events derive branch from the register shift; fraud rule writes preserve the staff branch scope; alert fingerprint upserts and evidence replacement cannot overwrite another branch.
- 04B-8: addressed the 52 personal-finance, planner, storage, document-intelligence, vault-contract, encrypted-vault-file and media-upload routes. Personal-finance ID upserts are household-conditional and linked wallets must belong to the same household; planner's existing household membership, plan/item parent and wallet checks were retained. Storage document lists and direct-ID actions are branch-scoped; receipt archives must reference a sale in the same business/branch. Encrypted file IDs and canonical media IDs cannot overwrite another account's records. Document-intelligence extraction cache/list/direct-ID access is branch-scoped; business-wide quota, configuration and accuracy endpoints require consolidated access and tenant-owned IDs. Vault listings/expiry actions are branch-scoped, direct-ID updates check the stored branch, and document owner metadata is derived from the authenticated actor.
- Added `tests/task-04b-tax-compliance.test.ts` (same-business exemption creation, foreign exemption-ID denial without modifying the original, foreign eTIMS receipt denial without submission/event writes, and branch-restricted fraud POS-audit isolation; plus route/source guards).
- Added `tests/task-04b-consumer-files.test.ts` (cross-user encrypted-file overwrite/read/delete/list isolation, canonical-media owner collision, plus household, business, branch and route-policy guards).
- Updated `worker/modules/_shared/routePolicies.ts` for consolidated-only business-wide quota, configuration and accuracy endpoints and branch-filtered storage/document-intelligence/vault lists and expiry sweep. Updated `docs/maze/authz-routes.md`: all 96 routes have regression tests and are CI-verified; 385 total resource-level routes are verified, with 506 TODO rows remaining outside 04B-7/04B-8. The two task groups have no TODO rows.
- Files changed: `worker/modules/tax/routes.ts`, `worker/modules/etims/routes.ts`, `worker/modules/compliance/routes.ts`, `worker/modules/fraud/routes.ts`, `worker/modules/personalFinance/routes.ts`, `worker/modules/storage/routes.ts`, `worker/modules/documentIntelligence/routes.ts`, `worker/modules/vault/routes.ts`, `worker/modules/_shared/routePolicies.ts`, `tests/task-04b-tax-compliance.test.ts`, `tests/task-04b-consumer-files.test.ts`, `docs/maze/authz-routes.md`.
- Validation: GitHub Actions run #148 passed on code commit `dbef137b48d75821c94b035f27a892fd51add1f5`: `npm run lint` PASS; `npm test` PASS (575/575); Python analytics tests PASS; production frontend build PASS; Cloudflare Worker dry run PASS; secret scan, dependency audit, migration check and Firestore rules lint PASS. PR #17 remains open and unmerged. No migrations or schema changes were created; no deployment was performed. Hold for owner validation.
- Open: 506 resource-level TODO rows remain outside 04B-7/04B-8; WP04 as a whole is not complete.

- Follow-up review additionally validates compliance checklist/evidence parent packs and same-branch storage documents; fraud alert detail/status/evidence-pack routes now require consolidated access for legacy broad alerts and filter evidence by branch. eTIMS receipt number, sale date and receipt type are derived from the validated sale record.
- First draft PR CI run stopped at secret scanning because the new test fixture assigned a literal test JWT secret; replaced it with a derived test-only key. The next typecheck exposed missing branch metadata typing and unscoped idempotency replay declarations in document intelligence, plus a branch parameter type mismatch in fraud. Those are corrected; a fresh CI run is required on the latest head.

- Follow-up validation fixes: document-intelligence image metadata now types and checks the stored branch; approval and journal-post idempotency replay happens only after the extraction's stored branch is authorized. Fraud alert status branch input is normalized before scope authorization.
- CI follow-up: first PR validation run passed typecheck, secret scan, dependency audit and migration checks; 574/575 tests passed. The sole failure was an invalid test expectation that a 404 JSON error response has an empty body. Updated the encrypted-file isolation test to assert that the foreign response never equals the owner's stored bytes. The latest full CI run passed (575/575); 04B-7 and 04B-8 are validated on this branch.


## TASK 04B-9 — remaining resource-level authorization (phase 1)
- Working branch: `task-04b-9-resource-authorization`. Base: merged PR #17 commit `048b27d256bb774bc92b97dfbfd96a0e24b9fd74`. No merge or deployment.
- Completed the first nine resource-level TODO routes across migration, device synchronization and jobs: migration backfill/status/state-mode; device list/register/heartbeat; job enqueue/list/retry.
- Migration target business IDs now resolve strictly to the authenticated tenant; platform-admin requests cannot fall through to an all-business backfill. Backfill branches are resolved and authorized server-side. Business-wide progress and state-mode endpoints require consolidated access.
- Device listing filters by the resolved branch; registration checks any existing device's stored branch before an upsert can move it; heartbeat loads and authorizes the stored branch and applies a branch-qualified update.
- Job listing supports branch filters in D1JobBus; enqueue and retry permissions are evaluated against the branch; retries load and authorize the stored job branch and use tenant/branch-qualified updates. Idempotency keys are branch-scoped for enqueue/retry and device registration.
- Added `tests/task-04b-9-migration-device-jobs.test.ts` for tenant-target rejection, branch-isolated device listing/registration/heartbeat, branch-isolated job listing/enqueue/retry, and migration scope source guards.
- Updated route policies for consolidated migration status/state-mode and devices/jobs lists, and branch-scoped device heartbeat and job retry.
- Resource-level tracker now records 385/891 previously verified, these nine routes completed and CI-verified, and 497 additional TODO routes outside this first phase. No schema or migration changes.
- Validation status: pending CI on the branch head; do not merge until the workflow completes and the owner reviews the PR.


### 04B-9 phase 1 validation completed
- PR #18 workflow run `49876063148` completed successfully on head `797b05d9c8622e0e3633d84adfe64f17d39f1f7c`.
- Passed: repository environment isolation, secret scan, dependency audit, migration check, Firestore rules lint, TypeScript typecheck, JavaScript/TypeScript tests, Python analytics tests, production frontend build, and Cloudflare Worker dry run (no deployment).
- The nine migration/device/job route rows are now counted as verified. Route-level coverage is 394/891, with 497 TODO rows remaining.


## TASK 04B-9 through 04B-11 — resource-level authorization validation
- 04B-9 migration/device/jobs: all nine routes have resource-level regression coverage. Migration targets are tenant-bound, branch IDs are server-resolved, and business-wide migration state/progress require consolidated access. Device listing and heartbeat are branch-scoped; registration cannot reassign an existing device across branches. Job listing, enqueue and retry are branch-scoped, with branch-qualified idempotency keys and updates.
- 04B-10 inventory/warehouse: 28 resource-level routes now have source regression guards, with integration checks for branch-filtered warehouse reads, direct-ID denial, and no-write preservation. Inventory business-wide policy/standard-cost operations and goods-in-transit receive are consolidated-only; branch-owned receipts, issues, landed costs, writedowns, impairments, dispatches, consignments and adjustments validate branch context. Warehouse parent references (warehouse, transfer, stocktake, reservation, order and line relationships) are checked against the authorized business/branch; retryable writes use scoped idempotency.
- 04B-11 manufacturing: all 10 resource-level routes have source regression guards and integration checks for branch-limited BOM/order lists, nested components/material/labour/variance rows, and foreign-branch direct-ID actions before stock or ledger writes. Production-order operations validate the stored order branch and use branch-qualified writes/idempotency.
- Files already present on this continuation branch and covered by CI: `worker/modules/migration/backfill.ts`, `worker/modules/devices/routes.ts`, `worker/modules/jobs/routes.ts`, `worker/modules/jobs/d1JobBus.ts`, `worker/modules/inventory/routes.ts`, `worker/modules/warehouse/routes.ts`, `worker/modules/manufacturing/routes.ts`, `worker/modules/_shared/routePolicies.ts`, `src/shared/jobs/types.ts`, `tests/task-04b-9-migration-device-jobs.test.ts`, `tests/task-04b-9-inventory-warehouse.test.ts`, `tests/task-04b-10-inventory-warehouse.test.ts`, `tests/task-04b-11-manufacturing.test.ts`, `docs/maze/authz-routes.md`, `docs/maze/PROGRESS.md`.
- CI: workflow run #152 (`49876063148`) passed on branch head `797b05d9c8622e0e3633d84adfe64f17d39f1f7c`: environment isolation, secret scan, dependency audit, migration check, Firestore rules lint, TypeScript typecheck, JavaScript/TypeScript tests, Python analytics tests, production frontend build and Cloudflare Worker dry run. No deployment.
- Resource-level coverage after this validation: **432/891 verified; 459 TODO remain**. No schema or migration changes. Item-model routes remain TODO and are not counted in this batch.


## TASK 04B-12 — Fleet and item-model resource authorization
- Fleet: 20 routes verified. Workspace bootstrap filters every branch-owned collection to the resolved branch (including the child route-stop collection); shared/global configuration is only exposed where explicitly permitted and related records remain constrained to authorized parent routes. Direct resource IDs, upserts, trip/ticket state changes, offline UUID dedupe, fuel/maintenance references and commission/ledger writes are checked against the stored resource branch. Boarding derives branch from the stored ticket before permission checks and mutation.
- Item model: eight routes verified. Catalog reads are branch-filtered; business-wide profiles/conversions reject branch-only actors; variant/batch/serial/rental parent references are tenant/branch checked; FEFO deductions use branch scope and idempotent writes.
- Regression tests: `tests/task-04b-12-fleet.test.ts` and `tests/task-04b-12-item-model.test.ts`.
- CI run #218 (`49887866396`) passed all checks on head `84a156a0c3db8572951df1bf18607f789275d395`: environment isolation, secret scan, dependency audit, migration check, Firestore rules lint, TypeScript typecheck, JavaScript/TypeScript tests, Python analytics tests, production frontend build, Cloudflare Worker dry run. No deployment.
- Combined resource-level coverage: **460/891 verified; 431 TODO remain**. No schema/migration changes.


## TASK 04B-13 — Fixed-assets resource authorization (validated)
- Scope: all 14 resource-level routes in `worker/modules/fixedAssets/routes.ts`.
- Asset overview and register reads are branch-filtered; global categories/settings/rules and deferred-tax computation require consolidated access.
- Asset, lease and location writes validate tenant and branch ownership of related categories/locations. Cross-business rule IDs and cross-branch location moves are rejected without changing protected rows.
- Revaluation, impairment, disposal, lease-period posting and depreciation authorize the stored resource branch before idempotency replay or dependent-row access. Updates, depreciation selection and prior-line checks are branch-qualified; branch-owned idempotency keys are used.
- Regression coverage: `tests/task-04b-13-fixed-assets.test.ts` covers all 14 routes through integration checks and source/policy guards.
- Final combined CI run #351 (`49915913187`) passed on commit `6543b5bbf2bc5529b130975894e853c23bacd021`; includes typecheck, all 611 JavaScript/TypeScript tests, Python analytics, production frontend build and Cloudflare Worker dry run. Secret scan, dependency audit, migration check and Firestore rules lint also passed.
- No migrations/schema changes, production data changes, merge or deployment.

## TASK 04B-14 — Reporting policies, statements and drilldown (validated)
- Scope: all six resource-level routes in `worker/modules/reporting/routes.ts`.
- Consolidated reporting policy/rule/note configuration is restricted to consolidated actors; branch-only staff cannot read or mutate business-wide configuration.
- Policy, rule and note writes validate legal-entity ownership. Client-selected IDs cannot overwrite another tenant's or another assigned entity's record. Notes reject legal entities belonging to another business.
- Statements and drilldown resolve branch scope from the authenticated session; omitted branch defaults to the actor's assigned branch. Consolidated actors retain consolidated reporting. Route gateway policies now use `branchScope: "consolidated"` for both reads, so the pre-handler permission check matches handler-level branch resolution.
- Statements constrain policy/rule disclosures to the selected legal entity, filter entity/branch metadata for restricted actors, and apply branch predicates to journal balances and cash-flow counterpart queries. Drilldown constrains journal lines by branch/entity and retains tenant-qualified journal/COA joins.
- Reporting idempotency replay now validates the stored operation and legal entity before returning a prior response. Cross-entity replay and cross-operation key reuse are rejected; rule and note replay payloads retain their legal-entity identifiers.
- Regression coverage: `tests/task-04b-14-reporting.test.ts` covers consolidated-only configuration, no-write denials, foreign ID collision preservation, legal-entity ownership, branch/entity statement and drilldown access, cross-entity replay and cross-operation replay.
- Final combined CI run #351 (`49915913187`) passed on commit `6543b5bbf2bc5529b130975894e853c23bacd021`; 611/611 JavaScript/TypeScript tests and all other CI checks passed.
- No migrations/schema changes, production data changes, merge or deployment.

### Authorization coverage after 04B-13 and 04B-14
- Resource-level coverage: **480/891 verified; 411 TODO remain**.
- Gateway-level coverage remains **908/908 protected routes**.
- Files changed for these batches: `worker/modules/fixedAssets/routes.ts`, `worker/modules/reporting/routes.ts`, `worker/modules/_shared/routePolicies.ts`, `tests/task-04b-13-fixed-assets.test.ts`, `tests/task-04b-14-reporting.test.ts`, `docs/maze/authz-routes.md`, `docs/maze/PROGRESS.md`.
- No migrations or schema changes. PR #21 remains draft and unmerged; no production deployment.

## COMPLETED 04B-15 — Procurement resource authorization
- Reviewed and hardened all **22 procurement resource-level routes** in `worker/modules/procurement/routes.ts`.
- Added/retained resource guards for branch-filtered rules, requisitions, purchase orders, GRNs, three-way matches, supplier prices and reorder drafts; supplier, warehouse and SKU ownership; foreign-branch direct-ID mutations; AP bill tenant/branch/legal-entity checks; and consolidated-only supplier score access/recomputation.
- Strengthened idempotency replay to validate the expected table and stored tenant/branch ownership for requisitions, purchase orders, GRNs, three-way matches, supplier prices, rules and consolidated supplier-score snapshots.
- Branch-only three-way-match operations no longer recompute business-wide supplier scores. Match updates now constrain GRN lines, PO lines, purchase orders and GRNs by their authorized parent/branch.
- Added regression coverage in `tests/task-04b-15-procurement.test.ts` for branch-specific rules, supplier price/reorder isolation, supplier/SKU ownership, foreign-branch direct-ID denial, global-rule denial, idempotency replay boundaries, AP bill branch/entity/tenant checks and consolidated-only score refresh.
- Resource-level route inventory updated: **502/891 verified; 389 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- Full CI run **#394** (`49921730157`) passed on commit `f63846a2fb3c2d2879b53e31f1a2f296bbb53060`: **618/618 JavaScript/TypeScript tests passed**, Python analytics tests passed, production frontend build passed, Cloudflare Worker dry run passed. TypeScript, secret scan, dependency audit, migration and Firestore rules checks also passed.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-15.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.
- **Next: 04B-16 — Energy Solar (21 resource-level routes).**

## COMPLETED 04B-16 — Energy Solar resource authorization
- Reviewed and secured all **21 Energy Solar routes** in `worker/modules/energySolar/routes.ts`.
- Bootstrap now filters every collection by the selected branch and constrains nested BOM, milestone, labour, warranty, maintenance visit, PAYG, LPG and fuel reconciliation rows to parents in that same branch. Linked projects/quotes/equipment/maintenance records are also branch-consistent.
- All 19 branch-scoped mutation routes now pass branch context to permission checks and use table/branch-aware idempotency replay. Legacy raw-key replays are checked against the stored resource branch; cross-operation reuse is rejected.
- Direct-ID actions resolve and authorize the stored parent branch before replay or mutation: quote conversion, project milestones/labour/billing, equipment claims, maintenance visits, PAYG payments, LPG transactions and fuel reconciliation. Create routes validate linked quote/project/equipment ownership before writing.
- PAYG arrears evaluation is consolidated-only at both route-policy and handler levels. Consolidated updates retain each plan/installment's stored branch predicate.
- Added targeted regression coverage in `tests/task-04b-16-energy-solar.test.ts` and strengthened `tests/energy-solar.test.ts` for branch-specific bootstrap, nested-parent filtering, direct-ID cross-branch denial, branch-scoped and legacy idempotency replay, and consolidated-only arrears.
- Resource-level route inventory updated: **523/891 verified; 368 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- Full CI run **#438** (`49925559308`) passed on the latest code/test commit `9eb992c2433c99244f6728bd44dd4b0b75959b3b`: **625/625 JavaScript/TypeScript tests passed**, Python analytics tests passed, production frontend build passed, and Cloudflare Worker dry run passed. TypeScript, secret scan, dependency audit, migration and Firestore rules checks also passed. This supersedes the earlier successful #436 validation with a final branch-head rerun.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-16.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.
- **Next: 04B-17 — Hardware (20 resource-level routes).**

## COMPLETED 04B-17A — Hardware core resource authorization (8 of 20 routes)
- Secured the first eight Hardware routes in `worker/modules/hardware/routes.ts`: bootstrap, policy rules, tax rules, dimensional items, stock pieces, cutting jobs, contractors and contractor payments.
- Bootstrap now filters branch-owned collections, including contractors, supplier quotes, dimensional items and policies/tax rules; BOQ and quotation line arrays are loaded through their branch-owned parent records so orphaned/foreign-parent lines are not exposed.
- Global Hardware policy/tax rules (`branch_id='*'`) require consolidated access. Branch-specific rule writes authorize the selected branch; cross-branch ID collisions are rejected before upsert. Rule/tax idempotency keys are branch-scoped.
- Dimensional item upserts retain the existing row ID for a same-branch SKU and reject cross-branch ID collisions. Same idempotency keys can be used independently in different branches; cross-operation replay is rejected.
- Stock-piece creation validates parent-piece, reserved-project and dimensional-SKU branch ownership before insert/replay. Project ownership resolves both generic projects and Hardware BOQ/quotation project references.
- Cutting jobs validate project/quotation branch ownership, select stock only from the requested branch, use branch/global policy defaults, and apply branch-qualified stock deductions.
- Contractor upserts validate existing IDs and linked AR customer branch. Contractor settlements load the stored contractor branch before replay, filter open invoices by branch, and branch-qualify invoice and contractor updates.
- Regression coverage: `tests/task-04b-17-hardware-core.test.ts` covers bootstrap parent filtering, cross-branch stock/cutting parents, foreign contractor settlement denial, branch-scoped item replay, consolidated-only global rules and source/policy guards.
- Resource-level route inventory updated: **531/891 verified; 360 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- Full CI run **#458** (`49928309184`) passed on code/test commit `43327deda18c7ec2c1b783d2cb6a37663f405e03`: **630/630 JavaScript/TypeScript tests passed**, Python analytics passed, production frontend build passed and Cloudflare Worker dry run passed. TypeScript, secret scan, dependency audit, migration and Firestore rules checks also passed.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-17a.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.
- **Next: 04B-17B — Hardware BOQs, quotations, reservations, invoicing, deliveries, material issues and progress claims (12 routes).**

## COMPLETED 04B-17B — Hardware commercial resource authorization (12 routes)
- Secured the remaining **12 Hardware routes** in `worker/modules/hardware/routes.ts`: BOQ creation and quotation conversion, direct quotations, stock reservation/release, quotation-to-invoice conversion, delivery creation/status, supplier quotes, project material issues, progress claims and invoice payments. Combined with 04B-17A, all **20 Hardware resource-level routes** are now verified.
- BOQ and quotation writes validate project, contractor, BOQ, preferred supplier and dimensional SKU branch ownership before replay or writes. Reservation, release and conversion load the stored quotation branch before replay; reservation, stock, invoice and child-line updates remain branch-qualified.
- Delivery creation validates project, contractor, quotation and invoice branch ownership. It also validates stored project/contractor/quotation links on branch-owned quotation and invoice records, preventing legacy or corrupted cross-branch references from being carried into a new delivery. Delivery status updates authorize the stored delivery branch before replay and mutation.
- Supplier quotes validate dimensional SKU and AP supplier ownership. Material issues validate project, BOQ, BOQ line, delivery and SKU parents before stock/WIP writes. Progress claims validate project, contractor and BOQ ownership before invoice posting. Invoice payments validate the stored invoice and contractor branch before replay and branch-qualified updates.
- Idempotency replay is operation-, table- and branch-aware. A foreign-branch linked SKU cannot bypass ownership checks through a previously successful BOQ idempotency key.
- Regression coverage in `tests/task-04b-17-hardware-core.test.ts` now covers all 20 Hardware routes with branch-filtered bootstrap, foreign-branch direct-ID denial, no-write preservation, same-branch commercial workflow controls, linked-resource branch checks, and idempotency boundaries.
- Resource-level route inventory updated: **543/891 verified; 348 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- Full CI run **#504** (`49969582193`) passed on code/test commit `d075a9d5c31bbe4dd3fc27b5b56a8623ea92b18a`: **633/633 JavaScript/TypeScript tests passed**, Python analytics tests passed (5/5), production frontend build passed, and Cloudflare Worker dry run passed. TypeScript, secret scan, dependency audit, migration check and Firestore rules lint also passed.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.
- **Next: inspect the remaining 348 TODO routes and select the next highest-risk domain batch from the updated inventory.**


## COMPLETED 04B-18A — Cost Accounting resource authorization (17 routes)
- Secured all **17 Cost Accounting routes** in `worker/modules/costAccounting/routes.ts` and aligned gateway policy scope in `worker/modules/_shared/routePolicies.ts`.
- Branch-owned reads for jobs/job entries, ABC pools/allocations, standard-cost cards/variances and transfer-pricing transactions are filtered by the authorized branch. Consolidated metadata and profitability endpoints remain consolidated-only until their source queries can be fully branch-filtered; branch-only staff receive 403 rather than unfiltered data.
- Cost-centre writes validate linked departments and existing centre branch ownership. Job creation validates existing job, cost centre and customer. Job-entry writes validate the stored job branch before replay.
- ABC pool creation/allocation validates pool, cost centre, job, department, product SKU and customer branch ownership before replay or writes. Standard-cost cards validate SKU, cost centre, stored card branch and cross-tenant global ID collisions; variance writes validate card/job branch and entity-scoped alert rules.
- Transfer-pricing reads are branch-filtered. Policy configuration is consolidated-only. Transfer posting validates both participating branches, policy legal-entity scope, applicable rules and source SKU before replay or journal writes.
- Cost-rule and standard-cost-card global ID upserts now reject IDs owned by another business. Idempotency replay is moved behind linked-resource and branch checks.
- Regression coverage: `tests/task-04b-18-cost-accounting.test.ts` includes cross-branch denial, branch-filtered reads, no-write preservation, cross-tenant ID collisions, foreign customer/SKU targets and replay-order guards.

## COMPLETED 04B-18B — Warranty resource authorization (15 routes)
- Secured all **15 Warranty routes** across bootstrap/reports, rules, serial capture, registrations, accessories, repairs, refurbishments, replacements, supplier claims/settlement and provision sync.
- Direct-ID mutations authorize the stored serial, registration, accessory link, repair order, supplier claim or provision branch before mutation. Bootstrap, reports and accessory listings exclude foreign-branch rows.
- Warranty SKU/supplier ownership helpers now bind the correct business/resource identifiers and fail closed on lookup errors. Branch-specific rule IDs and wildcard/global rule scope are protected; serial replay keys remain branch-scoped.
- Regression coverage: `tests/task-04b-18-warranty.test.ts` exercises all direct-resource workflows, foreign-branch denial and preservation of underlying records after rejected actions.

- Resource-level route inventory updated: **575/891 verified; 316 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- Full CI run **#567** (`49975224263`) passed on code/test commit `b55f277e0d6db3239045b8fff1abd57aaa615394`: **639/639 JavaScript/TypeScript tests passed**, Python analytics **5/5 passed**, production frontend build passed, and Cloudflare Worker dry run passed. TypeScript, secret scan, dependency audit, migration check and Firestore rules lint also passed.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-18.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.
- **Next: select the next highest-risk domain from the remaining 316 TODO routes.**

## COMPLETED 04B-19 — Real Estate resource authorization (20 routes)
- Secured all **20 Real Estate routes** in `worker/modules/realEstate/routes.ts`; all gateway policies now enforce the correct branch scope, including lease termination.
- Bootstrap, rent-invoicing inputs, service-charge allocation, landlord statements, tax assessments and policy reads/writes are branch-qualified. Business-owned SQL retains explicit `business_id` predicates.
- Added a fail-closed resource ownership guard for Real Estate tables. It validates the requested resource's tenant and branch and recursively validates linked landlord, property, unit, lease, tenant, invoice and statement relationships before idempotency replay or mutation.
- All 19 write routes now use branch- and operation-scoped idempotency keys. Foreign-branch references cannot reuse a previously successful replay key to bypass ownership checks.
- Regression coverage: `tests/task-04b-19-real-estate.test.ts` verifies branch-filtered bootstrap, foreign-branch direct and linked-resource denial, no-write preservation, operation/branch idempotency isolation, and all 20 gateway policies. Existing Real Estate ERP regression tests remain passing.
- Resource-level route inventory updated: **595/891 verified; 296 TODO remain (~67%)**. Gateway authorization remains **908/908 protected routes**.
- Full CI run **#586** (`49977801555`) passed on code/test commit `20f8b20f0baf6a483f26eb11001869d351f59870`: **641/641 JavaScript/TypeScript tests passed**, Python analytics **5/5 passed**, production frontend build passed, and Cloudflare Worker dry run passed. TypeScript, secret scan, dependency audit, migration check and Firestore rules lint also passed.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-19-real-estate.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.
- **Next: 04B-20 Events ERP (19 routes), subject to a fresh handler and linked-resource audit.**


## COMPLETED 04B-20 — Events ERP resource authorization (19 routes)
- Secured all **19 Events ERP routes** across bootstrap, policy rules, events, ticket categories, orders, revenue recognition, check-in manifest/sync, guests, sponsors/collections, vendors/payments, budget lines, expenses/settlement, refunds and promotion campaigns/boost linking.
- The bootstrap now supports both branch-filtered and consolidated views. Branch-scoped callers receive only their branch's event collections, schedules, linked consumer events and branch metadata; broad-scope callers can request the consolidated view.
- Added a fail-closed Events ERP resource guard with a tenant-scoped table allowlist and recursive branch checks for event, category, order, QR ticket, guest, sponsor, vendor, budget line, expense, refund, campaign and policy relationships.
- Create/update handlers derive branch context from the stored event when the client omits `branch_id`. Direct-ID actions resolve the stored resource branch and validate linked parents before permission checks, replay or writes.
- All **18 write routes** use branch- and operation-scoped idempotency keys. Linked resource references are validated before replay; check-in batches reject mixed/foreign branch events; deferred-revenue schedule operations are branch-qualified.
- Consumer-event references are owner-UID checked, and consumer event updates cannot overwrite another user's record. Event policy reads use the active branch plus the main-branch fallback.
- Regression coverage: `tests/task-04b-20-events-erp.test.ts` verifies branch-filtered/consolidated bootstrap, foreign event/category/ticket/sponsor/vendor/expense/refund denial with no writes, operation/branch idempotency isolation, all 19 gateway policies, branch permission enforcement and resource-check-before-replay ordering.
- Resource-level route inventory updated: **614/891 verified; 277 TODO remain (~69%)**. Gateway authorization remains **908/908 protected routes**.
- Full CI run **#625** (`49981387455`) passed on code/test commit `b7fdc8c9fa28c43c302cb1e67c16015e5dbe7d1c`: **645/645 JavaScript/TypeScript tests passed**, Python analytics **5/5 passed**, production frontend build passed, and Cloudflare Worker dry run passed. TypeScript, secret scan, dependency audit, migration check and Firestore rules lint also passed.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-20-events-erp.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.
- **Next: select the next highest-risk domain from the remaining 277 TODO routes.**


## COMPLETED 04B-21 — Budgets & Capital Projects

- Added branch-aware budget and capital-project reads, consolidated-only configuration access, tenant/branch ID collision protection, and parent-resource authorization before replay for commentary, budget event posting and capital approval.
- Validated linked budget lines, legal entities, departments and branch ownership for writes.
- Regression coverage: `tests/task-04b-21-budgets-capital.test.ts`.
- Full CI **#659** (`49981387455`) passed: 649/649 JavaScript/TypeScript tests, 5/5 Python analytics tests, TypeScript, secret scan, dependency audit, migration check, Firestore rules lint, production build and Worker dry run.
- Resource-level inventory: **624/891 verified; 267 TODO remain**.

## COMPLETED 04B-22 — Salon & Professional Services

- Added branch-isolated salon bootstrap, service catalog, staff, stations, schedules, commissions, packages and customer-package resources.
- Restricted customer history and analytics by branch; appointment operations validate parent appointment and nested staff, station, service, deposit and customer-package ownership.
- Added branch-scoped idempotency and canonical permission checks; branch-restricted actors do not seed global defaults.
- Regression coverage: `tests/task-04b-22-salon-catalog.test.ts`.
- Full CI **#659** (`49981387455`) passed, including 649/649 JavaScript/TypeScript tests and 5/5 Python analytics tests.
- Resource-level inventory: **641/891 verified; 250 TODO remain**.

## COMPLETED 04B-23 — Apparel & Fashion (17 routes)

- Completed the route-by-route handler audit for all 17 Apparel/Fashion routes in `worker/modules/apparelFashion/routes.ts`.
- Branch-scoped bootstrap and operational data; business-shared catalogue references remain intentionally shared.
- Validated branch ownership for collections, variants, markdowns, specs, valuations, custom orders, repairs, reservations, stock adjustments, policies and their linked documents/parents.
- Direct-ID operations derive the stored parent branch before permission, replay or mutation. Branch/operation-scoped idempotency protects writes.
- Added regression coverage for cross-branch document-upload denial before storage and metadata writes.
- Regression coverage: `tests/task-04b-23-apparel-catalog.test.ts` and `tests/task-04b-23-apparel-operations.test.ts`.
- Full CI **#734** (`49993269613`) passed on the combined branch state, including TypeScript, JavaScript/TypeScript tests, Python analytics, secret scan, dependency audit, migration check, Firestore rules lint, frontend build and Worker dry run.
- Resource-level inventory increased from **650/891 to 667/891 verified; 224 TODO remain**.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-23-apparel.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.

## COMPLETED 04B-24 — Projects ERP (9 routes)

- Secured all 9 routes in `worker/modules/projects/routes.ts`: branch-filtered and consolidated project/rule reads, parent-branch authorization for profitability and writes, and branch/operation/project-scoped idempotency.
- Project list child collections (budget lines, milestones and cost entries) are restricted to the authorized parent project IDs. Project-specific profitability uses the branch's effective budget alert rule.
- Milestone creation, billing, cost posting and COGS recognition validate the parent project and branch before replay. Optional cost milestone IDs must belong to the same business and project before replay.
- Regression coverage: `tests/task-04b-24-projects.test.ts` verifies branch visibility, nested child isolation, branch write denial, authorization-before-replay and direct cross-tenant project IDs.
- Full CI **#702** (`49991080687`) passed: TypeScript, full JavaScript/TypeScript tests, Python analytics, secret scan, dependency audit, migration check, Firestore rules lint, production frontend build and Cloudflare Worker dry run.
- Resource-level inventory: **650/891 verified; 241 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-24-projects.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.
- **Next: finish the in-progress 04B-23 Apparel/Fashion audit, then continue through the remaining domains.**


## COMPLETED 04B-25 — Franchise (8 routes)

- Secured business-wide network and fee-schedule configuration against cross-tenant ID collisions; branch-restricted users cannot access consolidated configuration, overview or reports.
- Franchisee creation checks branch permission, network ownership, contract-document branch and ID/code identity before replay.
- Fee schedules verify network/franchisee relationships and retain stable schedule/network/code identity on upsert.
- Invoice generation derives scope from the stored franchisee branch and validates the network before replay.
- Invoice issue and payment load the invoice and linked franchisee, verify stored branch/network consistency, authorize the invoice branch, and only then check replay or post/update.
- Idempotency keys are scoped by business/branch, resource and operation.
- Regression coverage: `tests/task-04b-25-franchise.test.ts`.
- Full CI **#734** (`49993269613`) passed, including the complete JavaScript/TypeScript and Python test suites, frontend build and Cloudflare Worker dry run.
- Resource-level inventory increased from **667/891 to 675/891 verified; 216 TODO remain**.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-25-franchise.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.

## IN PROGRESS 04B-26 — Workflows & Engine Switches (7 routes)

- Branch-scope permissions are now evaluated against the resolved branch for workflow instance creation and engine-switch reads/writes.
- Engine-switch reads filter to the assigned branch and explicit global rows in SQL before applying the result limit.
- Workflow definition upserts reject cross-tenant ID collisions and enforce the database's business-wide workflow-code/effective-date uniqueness.
- Workflow and engine idempotency keys are scoped by branch or business and operation.
- Regression coverage is being added in `tests/task-04b-26-workflows-engines.test.ts`.
- These 7 routes remain TODO in the authorization matrix until final CI validation and matrix update; the verified count remains **675/891**, with **216 TODO**.


## COMPLETED 04B-26 — Workflows & Engine Switches (7 routes)
- Secured all 7 workflow/engine routes: branch-only staff cannot access consolidated workflow definitions, instances or due-escalation; engine-switch reads and writes are restricted to the assigned branch plus explicit global rows.
- Workflow instance creation validates the requested branch before replay; workflow configuration rejects ID/code collisions and uses operation-scoped idempotency. Engine-switch idempotency is branch/operation scoped.
- Regression coverage: `tests/task-04b-26-workflows-engines.test.ts` covers branch filtering, foreign-branch denial before replay, consolidated workflow restrictions, valid branch writes and idempotency/collision behavior.
- Validation: GitHub Actions run **#753** (`49995742278`) passed on head `ee4399ca38a26896f51d61a0ca860c7dad9c8589` (validate job successful).
- Resource-level inventory: **682/891 verified; 209 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft.

**Next: continue 04B-29 — ISP & Fibre ERP (17 routes), then proceed to the next unverified ERP domain.**


## COMPLETED 04B-27 — Produce ERP (10 routes)
- Completed branch-filtered Produce bootstrap and sourcing-batch reads; validated branch/consolidated policy scope and consolidated-only grade configuration.
- Scoped Produce write idempotency by branch and operation. Wastage, settlement and market-price reads are branch-filtered; foreign-branch parent/SKU ownership is checked before replay or writes. Policy record-ID reuse across branch scopes is rejected before replay.
- Regression coverage in tests/produce-groceries.test.ts covers bootstrap/batch isolation, foreign-branch SKU, batch intake, repricing, wastage, settlement and market-price rejection, policy-ID collision, branch-only global-policy denial, branch-only grade denial and consolidated grade creation.
- Full GitHub Actions run **#803** (50004327806) passed on head 9bdc767b7359c860d7ae8b6872b7df820a7d4f98: dependency install, security and dependency checks, migration check, Firestore rules lint, TypeScript, JavaScript/TypeScript tests, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- Resource-level inventory: **708/891 verified; 183 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft; main is untouched.

## COMPLETED 04B-28 — Food ERP (15 routes)
- Completed branch isolation across all 16 registered Food routes: bootstrap configuration and nested recipe/combo children are branch-filtered; policy/tax writes use validated branch/consolidated scope; recipe ingredients, modifier/combo recipes, reservation tables and order reservations are validated against the selected branch.
- Order, split, settlement, KDS, reservation-status, daily-menu, shift and wastage operations validate stored parent ownership before replay or mutation. Idempotency is scoped by branch and operation; global defaults are seeded only from consolidated scope.
- Regression coverage: `tests/produce-groceries.test.ts` covers bootstrap filtering, policy/tax/table ID collisions, linked recipe/modifier/combo/table/reservation ownership and foreign-branch reservation, order, split, settlement, KDS, daily-menu, shift and wastage actions. The test asserts rejected actions do not mutate foreign-branch records.
- Full GitHub Actions run **#788** (`50001960908`) passed on head `89125190ab7f596a17d06c975ae919aa9b9c3612`: dependency install, security and dependency checks, migration check, Firestore rules lint, TypeScript, JavaScript/TypeScript tests, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- Resource-level inventory: **706/891 verified; 185 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft; `main` is untouched.

## COMPLETED 04B-29 — ISP & Fibre ERP (17 routes)
- Preserved ISP plans as a shared business-wide catalogue while tenant-binding all plan references. Branch-owned subscriber, CPE, invoice, voucher, webhook, ticket, outage and utilisation records are filtered and validated against the selected branch.
- Branch-qualified billing, deferred revenue release, payments, voucher generation/status, webhook configuration/dispatch, ticket lifecycle, outage credits, utilisation and policy operations. Persisted branch/operation-scoped idempotency keys on ISP records; linked resource ownership is checked before replay or mutation.
- Regression coverage in `tests/isp-fibre.test.ts` verifies shared plan visibility, branch-filtered bootstrap, branch-owned creation, foreign-branch subscriber/CPE/invoice/voucher/webhook/ticket rejection, deferred schedule isolation and outage-credit isolation.
- Fixed an invoice-generation 500 caused by duplicated SQL bind arguments in seven inserts; all corrected statements now pass the complete test suite.
- Full GitHub Actions run **#811** (`50005376437`) passed: frozen dependency install, environment isolation, secret scan, dependency audit, migration check, Firestore rules lint, TypeScript, JavaScript/TypeScript tests, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- Resource-level inventory: **725/891 verified; 166 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft; `main` is untouched.

## COMPLETED 04B-30 — Pharmacy ERP (17 routes)
- Preserved the business-wide medicine master, practitioner roster and drug-interaction catalogue. Branch-scoped bootstrap filters batches, patients, licences, prescriptions/items, dispense records/lines, controlled register, cold-chain logs, recalls/notifications and write-offs; policy reads are limited to the selected branch plus the existing `main` fallback.
- Fixed branch resolution to consume the requested URL `branch_id`. Scoped pharmacy idempotency by operation and branch (or shared-catalogue scope); direct batch/log/recall IDs are included in keys where needed.
- Added branch ownership predicates to batch status/write-off, FEFO dispensing and preview, cold-chain quarantine/acknowledgement, recall tracing and recall notification/refund mutations. Prescription patient lookups and existing document references are branch-validated before R2-backed records are created.
- Added pre-upsert ownership checks for policy, patient and licence IDs. Regression coverage in `tests/pharmacy.test.ts` exercises branch-local stock and same-key idempotency, branch-specific policy reads, patient ID collision, foreign patient prescription/dispense/preview denial, batch status/write-off, cold-chain quarantine/acknowledgement and recall/notification isolation.
- Full GitHub Actions run **#834** (`50009901105`) passed on source head `182fd43fa86a263d6e0876fc7c065b7939723d2b`: frozen dependency install, environment isolation, secret scan, dependency audit, migration check, Firestore rules lint, TypeScript, JavaScript/TypeScript tests, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- Resource-level inventory: **742/891 verified; 149 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft; `main` is untouched.

## COMPLETED 04B-31 — Home, Kitchen & Furniture ERP (15 routes)
- Audited all 15 route handlers and migration 0056. Preserved shared vendor SKU catalogue while filtering stock quantities by branch; kitchen set components (no branch_id column) are scoped through their parent kitchen_set_definitions row.
- Bootstrap/report reads validate branch or consolidated scope. Branch-owned rolls/cut logs, bedding/custom orders, kitchen sets/breakage, furniture orders/stage logs, production orders/variances and projects are branch-filtered. Branch-specific policy rules are returned with the existing main/global fallback only.
- Added branch/operation-scoped idempotency for policy, roll, bedding, custom order, kitchen set, breakage and furniture workflows. Direct-ID roll cut, custom-order status, kitchen assembly and furniture stage/schedule/complete validate parent branch before replay; linked roll, set, BOM, production-order and project IDs are checked before mutation.
- Regression coverage in `tests/home-kitchen-furniture.test.ts`: branch B stock fixtures; shared raw idempotency key across branches; cross-branch roll/custom-order/set/furniture actions rejected; branch-local kitchen assembly, breakage and furniture production/completion; nested components, stock totals, bootstrap and reports isolated by branch.
- Full GitHub Actions run **#866** (`50015402553`) passed: frozen dependency install, environment isolation, secret/dependency checks, migration check, Firestore rules lint, TypeScript, all JavaScript/TypeScript tests, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- Resource-level inventory: **757/891 verified; 134 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft; `main` is untouched.

## COMPLETED 04B-32 — School & Bookshop ERP (14 routes)
- Secured all 14 routes across bootstrap, policies, shared ISBN catalogue operations, course catalogues, stationery, consignment and school orders. Bootstrap now filters branch-owned records and policies by the selected branch with the existing main/global fallback; shared ISBN and vendor SKU catalogue semantics remain explicit.
- Restricted ISBN import, metadata/stock edits and obsolescence write-downs to consolidated access. Branch users retain branch-owned stationery, course, consignment and order workflows.
- Validated direct-ID parent ownership before replay or mutation for stationery adjustments, consignment sale/return/settlement and school-order deposit/fulfilment. Nested course stationery/ISBN references, school-order catalogue/line references and consignment batch references are checked against their owning business/branch.
- Added branch-qualified stock/order writes, branch-aware permission evaluation using canonical RBAC keys, policy/course/stationery ID collision checks, and branch/operation/resource-scoped idempotency. Branch-only bootstrap and transaction paths do not seed global bookshop policy defaults.
- Regression coverage: `tests/school-bookshop.test.ts` verifies branch-filtered bootstrap, same-key cross-branch writes, cross-branch ID/reference rejection, branch-local staff access, shared ISBN write restrictions, and foreign-branch consignment/order direct-ID denial without mutation.
- Full GitHub Actions run **#897** (`50022615941`) passed on head `7fd46750b447def7d8a9602731c14583f0ad9928`: frozen dependency install, environment isolation, secret scan, dependency audit, migration check, Firestore rules lint, TypeScript typecheck, **697/697 JavaScript/TypeScript tests**, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- Resource-level inventory: **771/891 verified; 120 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-32-school-bookshop.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains open as a draft; `main` is untouched.

## COMPLETED 04B-33 — Equipment Rental ERP (12 routes)
- Secured all 12 registered routes: branch-filtered bootstrap, policy upserts, equipment upserts, fixed-asset linking, contract creation, dispatch, extension, consumables, return, cancellation, meter logs and maintenance.
- Bootstrap filters equipment, contracts, consumables, inspections, meter logs, maintenance, fixed assets, stock levels and branch lists to the selected branch. Policy reads include only the selected branch plus the existing main/global fallback; branch-only paths do not seed shared defaults.
- Validated resource ownership before replay/mutation for equipment, policies, contracts, fixed assets, meter logs and maintenance. Prevented cross-branch equipment moves, policy ID reuse, fixed-asset cross-branch/multi-equipment links, contract/equipment mismatches, foreign SKU references and maintenance ID/equipment reassignment.
- Added branch-qualified updates and branch/operation/resource-scoped idempotency. Added ledger/inventory permission checks before replay for fixed-asset links, deposit/refund/settlement journals, consumables stock/journals and completed maintenance costs.
- Regression coverage: `tests/equipment-rental.test.ts` exercises branch-filtered bootstrap and policies, same raw idempotency keys across branches, cross-branch equipment/policy/maintenance ID collisions, branch-local staff permissions, foreign-branch fixed-asset and contract actions, meter/maintenance writes and no mutation of foreign-branch records.
- Full GitHub Actions run **#940** (`50028406867`) passed on validated code head `e8fe155b05a1edb727a730f604ab624cd5a0904f`: dependency install, environment isolation, secret/dependency checks, migration check, Firestore rules lint, TypeScript, **698/698 JavaScript/TypeScript tests**, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- Resource-level inventory: **811/891 verified; 80 TODO remain**. Gateway authorization remains **908/908 protected routes**.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-33-equipment-rental-validation.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains a draft; `main` is untouched.

## COMPLETED 04B-34 — Health Index & Model Governance (15 routes)

- Scope: 7 resource-level routes under `/api/v2/health-index` (snapshots, challenges and benchmark consent) plus 8 routes under `/api/v2/model-governance`.
- Branch-safe behavior: challenge reads and snapshot references are branch-scoped; snapshot/challenge/resolve idempotency is operation- and branch-qualified; benchmark consent requires consolidated scope; model figure/override/rule/backtest operations are branch/resource scoped.
- Regression tests: `tests/business-health.test.ts` and `tests/model-governance.test.ts` cover two-branch same-key writes, foreign snapshot references, branch-filtered history, mixed-branch batch rejection and global-mode denial.
- Validation: GitHub Actions run #990 (`50036255044`) passed the complete workflow. Inventory after 04B-34: **798/891 verified; 93 TODO remain**.

## COMPLETED 04B-35 — Agrovet ERP (13 routes)

- Scope: all 13 Agrovet resource-level TODO routes in `docs/maze/authz-routes.md`.
- Reviewed branch and business ownership for bootstrap, products, batches, sales, recalls, farmers, planting plans and policies; nested batch status/write-off, recall notification and farmer-credit repayment; and branch-qualified credit-evaluation idempotency.
- Regression coverage: `tests/agrovet.test.ts` exercises two-branch staff/owner access, foreign-branch direct IDs, nested resource ownership, branch-local credit evaluation with a shared raw idempotency key, and mutation isolation.
- Validation: the same full GitHub Actions run #990 passed on the code/test head, including the Agrovet suite. Inventory after 04B-35: **811/891 verified; 80 TODO remain**.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains a draft; `main` is untouched.

## COMPLETED 04B-36 — Analytics (10 routes)

- Audited all 10 Analytics handlers: aggregate/stock reads, forecasts, model registry, ingest, refresh, API-key listing/creation/revocation, and forecast calendar rules.
- Branch-restricted aggregate stock reads now filter `vendor_stock_levels`; model-list requests validate requested branch scope. Analytics read permissions are evaluated against the resolved branch rather than an unscoped permission target.
- Namespaced Analytics idempotency by caller tenant, target business, branch/consolidated scope, operation, and resource identity where applicable.
- Regression coverage includes branch-local stock quantities, cross-operation replay, tenant-boundary API-key denial, and platform-admin wildcard access.
- Route policies now use consolidated-default scope resolution so unscoped owners retain consolidated access while branch-scoped actors resolve to their assigned branch.
- Full CI validation passed on the current PR head `7517915b15a6f637d5b39b8172f70f551fd14c89` (workflow run ID `50057256572`): 715 JavaScript/TypeScript tests passed, 0 failed; TypeScript, Python analytics, secret scan, dependency audit, migration check, Firestore rules lint, production frontend build and Cloudflare Worker dry run all succeeded.

## COMPLETED 04B-37 — Pricing & Customer Analytics (7 routes)

- Audited all seven handlers: rules read/write, refresh, inputs, human decisions, decisions read, and bundles read.
- Rules, inputs, decisions and bundles are branch-filtered; branch reads include only the selected branch and the existing global fallback where applicable. Refresh remains consolidated-only because it processes business-wide sales and commerce orders.
- Namespaced rule, refresh and decision idempotency by business, branch, operation and resource identity. Replay occurs after authorization and relevant target validation.
- Price changes require the target SKU to belong to the selected branch. Bundle creation verifies every linked SKU belongs to the same business and branch.
- Route policies now resolve consolidated scope for broad owners and assigned-branch scope for branch-restricted actors.
- Regression coverage exercises branch-local rules, SKU inputs, bundles and decisions, consolidated refresh denial, global-rule write denial, and cross-branch SKU/bundle mutation denial.
- Validation passed in full CI workflow run ID `50057256572` on validated code/test head `7517915b15a6f637d5b39b8172f70f551fd14c89`.

## COMPLETED 04B-38 — Inventory Science (6 routes)

- Audited rules, inputs, snapshots and draft purchase-order creation.
- Stock, reorder rules, demand, goods-received history and supplier price history are branch-filtered. Branch-restricted actors do not receive consolidated supplier-score snapshots.
- Snapshot and draft-PO idempotency is namespaced by business, branch, operation and warehouse. Draft-PO replay occurs after selected SKU and line ownership/quantity validation.
- Added branch-local stock, rules, supplier quote, snapshot and replay regression coverage, including denial of consolidated rule writes by branch-scoped actors.
- Validation passed in full CI workflow run ID `50057256572` on the current PR head.

## COMPLETED 04B-39 — Cash Flow (8 routes)

- Audited rules, inputs, snapshots, commitments and commitment settlement.
- Branch inputs now limit branch metadata and treasury balances to the selected branch; consolidated GL cash fallback is not exposed in a branch view. Rules, snapshots and commitments are branch-filtered, with global commitments included only as shared obligations.
- Fixed the default snapshot read scope for branch-restricted actors. Scoped snapshot, rule, commitment and settlement idempotency by business, branch, operation and resource.
- Commitment updates now preflight tenant/branch ownership and use a branch-qualified upsert guard. Branch actors cannot edit global/other-branch commitments or settle consolidated commitments.
- Regression coverage includes branch-only cash balances, same-key cross-branch commitments/snapshots, cross-branch ID collisions, global commitment protections and branch-filtered snapshots.
- Validation passed in full CI workflow run ID `50057256572` on the current PR head.

## COMPLETED 04B-40 — Risk Management (8 routes)

- Audited rules, inputs, snapshots, scenarios and ECL provision posting.
- Risk rules, snapshots and scenarios now resolve the authenticated branch when no explicit branch is supplied; branch inputs limit branch metadata and operational records.
- Scoped rule, snapshot, scenario and ECL idempotency by business, branch, operation and relevant resource/date identity. Branch rules are read with only global fallback plus the selected branch.
- Added two-branch regression coverage for branch-local customers/invoices, rules, snapshots and scenarios, same-key cross-scope writes, and consolidated-rule denial.
- Validation passed in full CI workflow run ID `50057256572` on the current PR head.

## COMPLETED 04B-41 — Simulation Lab (7 routes)

- Audited rules, inputs, digital-twin reads/writes, scenarios and scenario deletion.
- Branch rules, input metadata, saved twins and scenario history are filtered to the resolved scope. Fixed the default scenario-list scope for branch-restricted actors.
- Scoped twin, scenario and rule idempotency by business, branch, operation and resource identity. Scenario creation now validates that the supplied twin snapshot belongs to the selected business and branch; deletion preflights the scenario's branch and deletes with a branch-qualified predicate.
- Added regression coverage for branch-local rules, input metadata, twin persistence with shared raw keys across scopes, scenario filtering and cross-branch deletion denial.
- Validation passed in full CI workflow run ID `50057256572` on the current PR head.

Resource-level inventory after 04B-36 through 04B-44: **891/891 verified; 0 TODO remain**. Gateway authorization remains **908/908 protected routes**.

No migrations/schema changes or production data changes. PR #21 remains open as a draft; do not merge or deploy.


- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-36-through-41-analytics-validation.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains a draft; `main` is untouched.

## COMPLETED 04B-42 — Health Index rules, inputs & benchmark (4 routes)

- Completed the remaining four Health Index resource-level routes: rules read/write, bounded inputs, and anonymised benchmark read.
- Verified branch-specific rule writes and reads, operation/branch-scoped idempotency, branch-filtered input aggregation, consolidated benchmark-consent controls, and the minimum-cohort privacy threshold.
- Regression coverage: `tests/business-health.test.ts` covers tenant rejection, branch-specific rules and inputs, consent denial for branch staff, opt-in/opt-out behavior and k-anonymity benchmark suppression.
- Full CI run **#1168** (`50058879945`) passed on the validated head; these 4 routes are now verified.

## COMPLETED 04B-43 — Price Intelligence (7 business/session routes)

- Audited all seven protected business/session routes: rule writes, observation ingestion, consumer alert list/create/update, delivery-read ownership, and owner-scoped evaluation. Public read/optimization routes and the platform-admin substitution write remain outside the business/session inventory.
- Confirmed tenant-bound business rule writes, explicit branch resolution, SKU/listing ownership checks before observation writes, branch/operation/resource-scoped idempotency, and consumer alert/delivery ownership predicates.
- Added focused regression coverage for the previously under-tested `POST /api/v2/price-intelligence/rules` path: same raw idempotency key across two branches creates independent records; same-branch replay returns the original payload; cross-tenant business override is rejected.
- Regression coverage: `tests/price-intelligence-v2.test.ts` and `tests/canonical-catalog.test.ts`.
- Full CI run **#1168** (`50058879945`) passed on the validated head; these 7 routes are now verified.

## COMPLETED 04B-44 — Partner & Affiliate (23 business/session routes)

- Audited all 23 protected partner/affiliate routes: partner and schedule CRUD, feeds and feed-run reads, image sync, catalog, signed-click creation, authenticated postback, conversion import/reversal, reconciliation import/read/settlement, and performance reporting. The signed public click-redirect route remains public and is not counted in the resource-level inventory.
- Confirmed tenant repository scoping for list/direct-ID reads; parent-partner and child-row branch consistency; branch-qualified updates and idempotency; partner-to-schedule, feed, conversion and reconciliation ownership checks; and branch-filtered aggregate reports.
- Regression coverage: `tests/partner-affiliate.test.ts` and `tests/wp04-auth-tenancy.test.ts` exercise branch isolation, foreign direct IDs, linked child ownership, cross-branch idempotency, feed-run parent checks, conversion/reconciliation isolation and aggregate report filtering.
- Full CI run **#1168** (`50058879945`) passed on the validated head; these 23 routes are now verified.

## Final authorization checkpoint

- **908/908** protected gateway routes covered.
- **891/891** business/session routes verified at handler/resource level.
- **0 TODO remain; 0 unmapped routes.**
- GitHub Actions run **#1168** (`50058879945`) passed: 715 JavaScript/TypeScript tests, zero failures; TypeScript; Python analytics; secret/dependency/migration/Firestore checks; production frontend build; Cloudflare Worker dry run.
- Permanent checkpoint: `docs/maze/checkpoints/2026-12-17-04b-42-through-44-final-authorization.md`.
- No migrations/schema changes, production data changes, merge or deployment. PR #21 remains an open draft; `main` is untouched.


## UI-1 — Theme and language preference reliability (Phase 1 checkpoint)
- Branch: `feat/ui-foundation-2026-12-17`; draft PR #25. No merge or deployment.
- Done: added the compact Appearance & language controls to the existing Account & Help settings surface; saved light/dark/system and English/Kiswahili preferences; applies document theme/language before React renders.
- Reliability: system theme changes now apply from app startup; unavailable/throwing `matchMedia` is handled without blocking startup; storage events refresh the local cache, document theme/language and subscribed React views across tabs; invalid stored values are normalized.
- Tests: added `src/lib/uiPreferences.test.ts` for defaults, persistence, unsupported `matchMedia`, system-theme changes, cross-tab storage events, invalid values and subscriber notifications.
- Files: `src/lib/uiPreferences.ts`, `src/lib/uiPreferences.test.ts`, `src/components/UiPreferencesPanel.tsx`, `src/components/AccountAndHelpModal.tsx`, `src/main.tsx`, `src/index.css`.
- Validation: GitHub Actions PR workflow #1176 was running at checkpoint time. Do not mark this batch verified until typecheck, full test suite, build and remaining CI jobs complete successfully.
- Design constraints: no hero banners or promotional header panels added; existing account/settings flow and component design retained.


## PHASE 1 — UI FOUNDATION CONTINUATION (2026-12-17)
- Branch: `feat/ui-foundation-2026-12-17`; draft PR #25. No merge, no deployment, and no changes to `main`.
- Done: persisted light/dark/system and English/Kiswahili preference controls in Account & Help; apply document theme/language before React startup; follow OS theme changes; tolerate restricted `matchMedia`; synchronize saved preferences between tabs.
- Done: accessible root navigation search with `Ctrl/Cmd+K`, result ranking, portal filtering, keyboard navigation, focus return/trap, body-scroll restoration, bilingual search-panel copy, and consumer/shared navigation actions.
- Done: strengthened `scrollToTarget` for missing/throwing reduced-motion media queries, bounded mount retries, optional focus safety, and added focused regression tests.
- Done: reused the existing EnergyOrb animation; reduced-motion detection now tolerates restricted webviews. No simulated AI activity or fake assistant responses were added.
- Done: preserved existing portal-specific navigation and component idioms instead of adding a universal floating dock. Existing toast behavior now uses accessible live-region roles and a longer error visibility window. Added focused CSS tooltips for the search controls.
- Done: no-hero enforcement for the identified consumer photo-led headers (Calendar, Purchases, Planner, Summary, Downloads), the Mall sponsored hero slot, and public store mini-page cover-image header. Existing controls, store data, upload records, product photos, and inline campaign cards remain intact. Responsive heading sizes in the affected compact panels are capped.
- Done: removed hero terminology from sponsored-placement labels and featured-placement pricing copy; updated `DESIGN.md` with the no-hero rule and portal-specific design constraints.
- Tests added: `src/lib/uiPreferences.test.ts`, `src/lib/globalSearch.test.ts`, `src/lib/scrollToTarget.test.ts`, `src/lib/noHeroUi.test.ts`.
- Files changed in this phase: `src/lib/uiPreferences.ts`, `src/lib/uiPreferences.test.ts`, `src/components/UiPreferencesPanel.tsx`, `src/components/AccountAndHelpModal.tsx`, `src/main.tsx`, `src/index.css`, `src/lib/globalSearch.ts`, `src/lib/globalSearch.test.ts`, `src/components/GlobalSearchPalette.tsx`, `src/App.tsx`, `src/lib/scrollToTarget.ts`, `src/lib/scrollToTarget.test.ts`, `src/lib/noHeroUi.test.ts`, `src/components/adMarketplace/SponsoredSlotStrip.tsx`, `src/components/adMarketplace/AdMarketplaceConsole.tsx`, `src/components/EnergyOrb.tsx`, `src/shared/syncCore.ts`, `DESIGN.md`.
- Validation: GitHub Actions PR workflow #1192 is running on head `11c7f2b16ca3eef062bbefd5352aeb18d2da4010`. Do not mark Phase 1 verified until the full JavaScript/TypeScript suite, Python tests, production build, and Cloudflare Worker dry run all pass.
- Explicit limits: Kiswahili copy is currently applied to the preference/search surfaces, not yet a full-app translation. Dark mode provides foundational/common-utility coverage; component-specific hard-coded colors still require later targeted passes. Business/ERP keeps its existing dock and local ERP search rather than duplicating its huge navigation tree in the root palette.


## PHASE 1 — UI FOUNDATION COMPLETE (2026-12-17)
- Branch: `feat/ui-foundation-2026-12-17`; draft PR #25: https://github.com/peruvianyazz-ux/nyumba-yangu-backend/pull/25. PR remains open and unmerged. No production deployment and no changes to `main`.
- Final branch commit: `555bae96bf350cc634d0633a1d5b2aa5e1f2ebf8`. Its Git tree `4acc8694592fdb405253f3981047da87fd5a26ef` is identical to the tree validated by successful workflow #1208 (commit `694c05005bedb768062d77c39052eccbed98865a`).
- CI #1208: https://github.com/peruvianyazz-ux/nyumba-yangu-backend/actions/runs/50099500523 — completed successfully. Environment isolation, secret scan, dependency audit, migration check, Firestore rules lint, TypeScript typecheck, JavaScript/TypeScript suite (**728 passed, 0 failed**), Python analytics tests (**5 passed**), production frontend build, and Cloudflare Worker dry run all passed. Wrangler explicitly exited with `--dry-run`; there was no deployment.
- Preferences: persistent Light/Dark/System and English/Kiswahili; initialization before React; safe system-theme fallback; device theme updates; cross-tab synchronization. Settings panel integrated into Account & Help.
- Search: accessible `Ctrl/Cmd+K` palette with ranked search, aliases, keyboard navigation, focus trap/return and scroll-lock restoration. Consumer/shared root commands and Business top-level workspace commands route through existing navigation. Results are portal- and staff-role-aware: finance-only users see ERP/Summary, cashiers see POS, and full Business users see all available Business workspace tabs. ERP retains its own detailed module/category navigation. Business search requests are consumed once to avoid stale replay.
- Navigation/interaction foundations: bounded conditional section scrolling with reduced-motion and focus handling; accessible toast status/alert roles and timing; compact CSS tooltips; existing `EnergyOrb` activity animation remains in place with safe reduced-motion handling.
- No-hero implementation: direct compact JSX replaces the photo-led page headers in Calendar, Purchases, Planner and Summary; Downloads uses compact neutral Household/Business tiles; the public store mini-page uses a compact identity header without cover-image rendering; Business storefront cover upload/preview controls are removed, while unrelated profile saves omit the legacy `banner_image_url` field so stored media is preserved. Maze Mall page-level hero-slot delivery and new page-banner campaign/placement options are suppressed. Existing campaign records/schema and compact inline sponsored product/store/event cards remain intact. Small vertical-picker thumbnails and product/store imagery are retained.
- Design guidance: `DESIGN.md` documents the no-hero rule and existing portal-specific visual idioms. Temporary alt-selector CSS was removed; compact page presentation is implemented in the components themselves.
- Regression tests: `src/lib/uiPreferences.test.ts`, `src/lib/globalSearch.test.ts`, `src/lib/scrollToTarget.test.ts`, `src/lib/noHeroUi.test.ts`. The no-hero test verifies removal of identified consumer photo sources, store cover rendering/upload, Mall hero slot behavior, and page-banner campaign choices.
- Scope limitations retained honestly: Kiswahili presently covers preferences/global-search surfaces, not every Maze screen; dark mode covers foundational surfaces/common utilities while component-specific hard-coded colors need later targeted passes. Browser-based visual review across desktop/tablet/mobile remains an owner review task. No merge or deploy was authorized by this checkpoint.
- No new dependencies, migrations, or database schema changes.

## UI-D1 — DESIGN.md Storefront System & Component Specification (2026-12-17)
- Task: `ui/d1-design-doc` (documentation-only update to `DESIGN.md`; no code, `package.json`, or lockfile changes).
- Done: replaced Maze Mall (`Supermarket Red Retail Grid`, `#E03A26`) and consumer listing rows in `DESIGN.md` with the owner's storefront system (`#F8F8F8` canvas, `#F0F0F2` surface, `#141414` primary/text, `#7A7A7E` muted, `#FFE4E6` on `#BE123C` promo pill, `#DCFCE7` on `#15803D` in-stock pill, `#FEF3C7` on `#B45309` few-left pill, plus dark twins; `20px` cards, no shadows, tabular `KSh` prices, `1.5px` stroke icons, photography on the surface color); preserved Business ERP and messaging/orb idioms while specifying neutral black messaging (no blue) with received bubbles slightly lighter than sent; kept the no-hero rule with pending note for welcome screen and planner header (UI-15, UI-18); stated platform-wide rules (no purple/violet, no decorative gradients, no emojis as icons, no SVG product thumbnails — AI/uploaded photos only, no regional slang — English default / Kiswahili when selected); listed the seven new build-prompt components (`PriceTag`, `ProductCard`, `CategoryStrip`, `ActionButton`, `SearchWidget`, `ThinkingOrbit`, `GlassPanel`).
- Validation: `npm run lint` PASS; `npm run build` PASS (`built in 4.95s`); `npm test` 729/730 PASS (1 pre-existing container failure in `tests/wp03-environment-hardening.test.ts` H5 because `"packageManager"` is absent from `package.json`, where `grep -c '"packageManager"' package.json` prints `0`). Workspace has no `.git` directory so branch `ui/d1-design-doc` could not be created locally.

## UI-01 — Design Tokens, Extended Dark Surfaces, & i18n Dictionary (2026-12-17)
- Task: `ui/01-tokens-theme-language` (reused existing Light/Dark/System & English/Kiswahili controls in `src/lib/uiPreferences.ts` and `src/components/UiPreferencesPanel.tsx`).
- Done:
  - Added `@theme` colour tokens (`--color-surface-0..3`, `--color-border-subtle`, `--color-text-1..3`, `--color-accent`, `--color-brand`, `--color-red`, `--color-blue`, `--color-yellow`, `--color-green`) and light/`:root` + `[data-theme="dark"]` / `[data-maze-theme="dark"]` CSS variables in `src/index.css`, including neutral black consumer `--accent` (`#141414` light / `#FFFFFF` dark), ERP `--brand` (`#0f5132` light / `#2eab48` dark), primary-colour thumbnail/status tokens, and glass tokens (`--glass-bg`, `--glass-border`, `--glass-blur: 16px`, `--glass-shadow`) with solid fallbacks in `@supports not (backdrop-filter: blur(1px))` and `@media (prefers-reduced-transparency: reduce)`, plus existing `prefers-reduced-motion` handling.
  - Updated `src/lib/uiPreferences.ts` to set `data-theme` alongside `data-maze-theme` on `<html>`.
  - Extended `dark:` theme classes beyond foundational surfaces across `src/components/AccountAndHelpModal.tsx` (Danger Zone + Help Release Banner), `src/components/GlobalSearchPalette.tsx`, `src/components/DownloadsView.tsx`, `src/components/VaultUnlockModal.tsx`, `src/components/RecoveryKeyModal.tsx`, and `src/components/ErrorBoundary.tsx` (replacing gradient fallback with flat `#F8F8F8`/`dark:bg-black` surface).
  - Created `src/lib/i18n.ts` (`UI_VOCABULARY_EN`, `UI_VOCABULARY_SW`, `DICTIONARY`, `translateFromDictionary`, `t(key, lang?)`, `useLang()`) covering preferences, global search, and UI-10 consumer navigation/storefront/action strings, wired into `UiPreferencesPanel.tsx` and `GlobalSearchPalette.tsx`.
  - Added `src/lib/i18n.test.ts` and extended `src/lib/uiPreferences.test.ts` to assert `data-theme` sync alongside `data-maze-theme`.
- Validation: `npm run lint` PASS; `npm run build` PASS (`built in 2.75s`); `npx tsx --test src/lib/uiPreferences.test.ts src/lib/i18n.test.ts` PASS (4/4); `npm test` 732/733 PASS (1 pre-existing container failure in `tests/wp03-environment-hardening.test.ts` H5 because `"packageManager"` is absent from `package.json`, where `grep -c '"packageManager"' package.json` prints `0`).
- Open / Light-only screens remaining: `PlannerView.tsx` (and `planner/*`), `PurchasesView.tsx`, `SummaryView.tsx`, `MarketPricesView.tsx` (and `priceIntelligence/*`), `PersonalFinanceConsole.tsx`, `AuthScreen.tsx`, `EventsSection.tsx`, `ProductSearchPicker.tsx`, `BarcodeComparisonSheet.tsx`, `BarcodeScannerModal.tsx`, `CameraPhotoModal.tsx`, `LocationSearchSelect.tsx`, `SponsoredAdBanner.tsx`, `PromotionsOffersPanel.tsx`, and domain-specific Business ERP sub-consoles under `src/components/*/`. Workspace has no `.git` directory so branch `ui/01-tokens-theme-language` could not be created locally.

## UI-02 — GlassPanel & FloatingNav (2026-12-17)
- Task: `ui/02-glass-floating-nav` (added reusable `GlassPanel` and `FloatingNav` in `src/components/ui/` using UI-1 glass tokens; no `package.json`, `bun.lock`, `wrangler.toml`, `worker/`, `server.ts`, `migrations/`, or `.github/workflows/` changes).
- Done:
  - Extended `src/index.css` glass tokens with level 1/2/3 layering (`--glass-bg`, `--glass-bg-2`, `--glass-bg-3`, `--glass-blur-rest: 12px`, `--glass-blur-scrolled: 24px`, `--glass-shadow-2`, `--glass-shadow-3`) and solid opaque fallbacks under `@supports not (backdrop-filter: blur(1px))` and `@media (prefers-reduced-transparency: reduce)`.
  - Created `src/components/ui/GlassPanel.tsx` (`level?: 1 | 2 | 3`, polymorphic `as`, `className`) and `src/components/ui/FloatingNav.tsx` (translucent floating bar with `IntersectionObserver` on an `8px` top sentinel to intensify blur and add subtle shadow after scrolling `> 8px`, plus `ResizeObserver`-matched spacer so page content is not hidden underneath).
  - Applied `FloatingNav` to the consumer app top navigation (`src/App.tsx`) and ERP shell top navigation (`src/components/BusinessApp.tsx`) while preserving every navigation item, keyboard focus order, and `aria-label`, and updating inactive/subtitle/accent text tokens so WCAG contrast is `>= 4.5:1` in both light and dark themes over both light (`#FFFFFF`) and dark (`#000000`) backgrounds.
  - Added `src/components/ui/GlassFloatingNav.test.ts` verifying layering/sentinel/spacer/reduced-transparency CSS rules, WCAG `>= 4.5:1` contrast ratios across themes and backdrops, and preserved consumer/ERP nav items.
- Notes: Workspace has no `.git` directory so branch `ui/02-glass-floating-nav` could not be created locally; `grep -c '"packageManager"' package.json` prints `0` in this container.

## UI-03 — Per-Screen SearchWidget & Top-10 Search Migrations (2026-12-17)
- Task: `ui/03-search-widget` (reused existing `Ctrl/Cmd+K` global command palette in `src/lib/globalSearch.ts` / `src/components/GlobalSearchPalette.tsx`; added reusable per-screen `SearchWidget` and migrated 10 high-visibility search bars without deleting any underlying search state or filters).
- Done:
  - Created `src/lib/searchWidget.ts` (scoped active-widget registry, modal layer isolation so `Ctrl+F` only calls `preventDefault()` while a visible `SearchWidget` is in scope and preserves native browser find elsewhere, pointer-fine hint helper, and focus restoration target resolver).
  - Created `src/components/ui/SearchWidget.tsx` (compact icon/pill trigger expanding inline or into a viewport-clamped popover on click, `Ctrl+F`, or `Ctrl/Cmd+K`; `Esc` closes and returns focus without clearing existing filters; PC-only `"Ctrl+F"` `<kbd>` hidden on touch via `@media (hover: hover) and (pointer: fine)`; `storefront` & `merchant` DESIGN.md tokens with `1.5px` stroke icons and zero purple/gradients).
  - Migrated 10 visible search bars while keeping existing state, debounces, and pagination intact:
    1. `BusinessApp.tsx` (`skuFilter` — ERP inventory/SKU list)
    2. `RiskEngineConsole.tsx` (`custQuery` — Customers ECL table)
    3. `BusinessApp.tsx` (`marketSearch` — Wholesale suppliers & depots)
    4. `AdminFullConsole.tsx` (`payQuery` — Subscription invoices & payments)
    5. `MarketplaceMallView.tsx` (`query` — Maze Mall desktop + mobile header search)
    6. `MarketPricesView.tsx` (`vendorSearch` — Market Prices live shelf/duka search desktop + mobile)
    7. `PurchasesView.tsx` (`search` — Purchases & subscriptions filter; POS/restock orders list has no search input)
    8. `AdminFullConsole.tsx` (`accountsQuery` — Accounts & staff directory; `BranchStaffRoleManager` has no search input)
    9. `BusinessErpPanel.tsx` (`moduleFilterQuery` — ERP modules & reports drawer; `ReportingPolicyRatiosConsole` has no search input)
    10. `AccountAndHelpModal.tsx` (`helpQuery` — User Documentation help search)
  - Added `src/components/ui/SearchWidget.test.ts` (6 tests passing) covering `Ctrl/Cmd+F`/`K` detection, unmigrated-screen native find preservation, modal isolation, focus return, PC-only hint CSS, and all 10 migrations.
- Notes: Workspace has no `.git` directory so branch `ui/03-search-widget` could not be created locally; `tsconfig.json` and `tests/helpers/sqliteMigrations.ts` / worker modules are absent in this container (`npm run lint` exits 1 printing `tsc` help, while `npx tsc --noEmit` with explicit compiler flags + `--types node,vite/client` across all 11 touched/created files passes with 0 errors; `grep -c '"packageManager"' package.json` prints `0`). Browser widths (`320`, `375`, `768`, `1280` px) were not run interactively because no headless Chromium binary is installed in the container.

## ui/ds1-tokens (2026-12-18)
- Added `src/styles/tokens.css` (imported in `src/index.css`) with light and dark (`html[data-maze-theme="dark"]`) semantic tokens, category tokens, neutral black messenger tokens, 6-step type scale, 4px spacing scale, radii, elevation, density modes, `.maze-glass` utility with fallbacks, and motion tokens with `prefers-reduced-motion` support.
- Replaced purple/violet/fuchsia/indigo and hard-coded hex values in `BusinessApp.tsx`, `EnergyOrb.tsx`, `StoreIconPicker.tsx`, `EventsErpConsole.tsx`, `OfflineQrCheckInPanel.tsx`, and `SearchWidget.tsx`.
- Added `tests/ds1-tokens.test.ts` verifying light/dark token parity and color/gradient guardrails.

## ui/ds2-primitives (2026-12-18)
- Added `SectionGroup`, `ActionButton`, `EmptyState`, `Skeleton`, and `ChartCard` in `src/components/ui/` using DS-1 tokens and `src/lib/scrollToTarget.ts`.
- Wrapped 25 high-frequency buttons across `src/App.tsx` and `src/components/BusinessApp.tsx` with `ActionButton` (handlers unchanged).
- Added `tests/ds2-primitives.test.ts`.

## ui/erp1-navigation (2026-12-18)
- Added `tests/erp-navigation-inventory.test.ts` recording all reachable tab ids per role-visible set in `BusinessApp.tsx`.
- Added `src/components/erp/erpNavCategories.ts` (`ERP_NAV_CATEGORIES`) and applied `.maze-glass` to `FloatingNav` in `BusinessApp.tsx` without removing any tab or changing permission checks.

## ui/fin1-finance-insights (2026-12-18)
- Added hand-built SVG charts (`SparklineSvg`, `BarChartSvg`, `LineChartSvg`, `StackedBarSvg`) in `src/components/charts/` using DS-1 tokens.
- Added `FinanceInsightsScreen` in `src/components/erp/FinanceInsightsScreen.tsx` with `canViewFinanceInsights` role gating (`reports.view` + finance permission, excluding cashiers and IT administrators) and registered `finance_insights` under `Insights` in `erpNavCategories.ts`.
- Added `tests/fin1-finance-insights.test.ts`.
## ui/erp1b-erp-workspace-groups (2026-12-18)
- Added `src/components/erp/erpWorkspaceGroups.ts` (`ERP_WORKSPACE_GROUPS`, 6 groups covering all 49 `ErpWorkspaceTab` ids) and `src/components/ui/SectionGroup.tsx`.
- Updated `BusinessErpPanel.tsx` desktop workspace rail to render `ERP_WORKSPACE_GROUPS` as `SectionGroup` accordions with the active workspace group open and others collapsed.
- Added `ERP_WORKSPACE_COMMANDS` and `searchErpWorkspaceCommands` in `src/lib/globalSearch.ts`, wired into `GlobalSearchPalette.tsx`, `App.tsx`, and `BusinessApp.tsx` so Ctrl/Cmd+K lists and opens all 49 ERP workspaces.
- Added `tests/erp-workspace-inventory.test.ts` verifying 49/49 workspace ids before and after, exact 1-to-1 group coverage, Ctrl/Cmd+K entries, and `SectionGroup` accordion rendering.
## ui/fin1b-wire-finance-insights (2026-12-18)
- Copied `src/components/charts/*`, `src/components/erp/FinanceInsightsScreen.tsx`, `src/components/ui/{ChartCard,EmptyState,Skeleton}.tsx` from `ui/fin1-finance-insights`.
- Wired `finance_insights` tab into `BusinessErpPanel.tsx` using `erpPermissionContext` (`ROLE_TEMPLATES` + `evaluatePermission`), hiding the tab when `canViewFinanceInsights` is false (`cashier`, `it_admin`) and feeding widgets from `/api/business/erp/summary` (`statements`, `starter_taste`, `runway_90d`, `ecl_aging`) with labelled empty states for unsupported widgets (`marginByBranch`, `tillVarianceAndShrinkage`).
- Updated `tests/fin1-finance-insights.test.ts` to test `owner`, `accountant`, `cashier`, and `it_admin` role gating and `mapErpSummaryToFinanceInsights`.
## ui/10b-replace-slang-in-ui (2026-12-18)
- Added `vocab.*` English/Swahili keys to `src/lib/i18n.ts`.
- Replaced all user-visible `Deni`, `Marikiti`, `Gikomba`, and `Sokoni` strings across `CustomerLedgerConsole.tsx`, `FoodCafeConsole.tsx`, `VerticalIntakeWorkspace.tsx`, `BusinessApp.tsx`, `BusinessErpPanel.tsx`, `erpExports.ts`, `appDocumentation.ts`, `statementsAndRatios.ts`, `businessVerticals.ts`, `kenyaCatalog500k.ts`, `pitchSeedData.ts`, `syncCore.ts`, and `calendarCore.test.ts` while leaving stored data/identifiers/place names and `worker/` untouched.
- Added `tests/ui10b-slang-guard.test.ts`.
## ui/faq1-static-faq (2026-12-18)
- Added `src/shared/faq/` (types, index, and one file per portal: consumer, business-general, pos, inventory, accounting-tax, payroll, ads-events, builders) with English and Kiswahili answers written from the existing screens and `appDocumentation.ts`. Links use the global-search navigation targets.
- Added `src/lib/faqMatch.ts`: normalise, token and phrase scoring, top 3 with confidence, `FAQ_CONFIDENCE_THRESHOLD` (0.6). No network call.
- Added `src/components/HelpFaqPanel.tsx` inside Help: instant local answer above the threshold, otherwise suggestions and an Ask support button; searchable topic list by portal. Wired through two optional props on `AccountAndHelpModal` and `App.tsx`.
- Tests: `src/lib/faqMatch.test.ts`, `src/shared/faq/faq.test.ts`.
- Open: no AI assistant UI exists in the repo, so the fallback opens the existing Messages and Support thread with the question prefilled. Widths 320/375/768/1280 NOT RUN (no browser).

## ui/11-storefront-foundation (2026-12-18)
- Added storefront radii (`--radius-card: 20px`, `--radius-pill: 9999px`, `--radius-tile: 12px`, `--radius-hero: 24px`), `--container-max: 1440px`, `.storefront-container` (16/32/48px padding), and status pill tokens (light + dark twins) in `src/index.css`.
- Created `src/components/storefront/PriceTag.tsx` (`formatKshFromMinor`, tabular-nums, optional old price and unit) and `src/components/storefront/PriceTag.test.ts`.
- Created `src/components/storefront/listingModel.ts` (`toStorefrontListing` pure mapper) and `src/components/storefront/listingModel.test.ts`.
- Checks: `npx tsx --test src/components/storefront/PriceTag.test.ts src/components/storefront/listingModel.test.ts` (7/7 pass), `npm run lint` (pass), `npm run build` (pass).


## UI-12 — Storefront Grid compatibility integration (2026-12-18)
- Retained the authorized `CategoryStrip` and `ProductCard` implementation and integrated them additively on the latest `main`; kept the responsive 2/3/4/5-column grid, compact collection heading/count/sort treatment, category tiles, product imagery, KSh price display, and quick-add affordance.
- Preserved the `main` versions of `PriceTag` and `listingModel`, including whole-KSh to minor-unit conversion and partner/external-stock ownership rules; no rollback of PR #50 compatibility fixes.
- Preserved per-listing wishlist toggles and store messaging in the new card. Product opening is exposed through explicit image/title buttons rather than a clickable article containing nested buttons.
- No API, Worker, database, migration, dependency, or checkout-flow changes. Validation is performed by the PR CI workflow before merge.

## UI-13 — Storefront Shell compatibility integration (2026-12-18)
- Integrated the UI-13 FloatingNav shell on top of the current UI-12 storefront grid without reverting current category, product-card, wishlist, store messaging, filtering, sorting, sponsored placements, store-page, or checkout behavior.
- Added accessible cart drawer semantics, backdrop dismissal, focus restoration/trapping, and Escape-to-close handling; extracted resilient wishlist persistence with a bounded 200-item in-memory fallback.
- Reused the established `src/components/storefront/PriceTag.tsx` and explicitly converted the existing whole-KSh cart subtotal to minor units; did not add a competing `src/components/ui/PriceTag.tsx` implementation.
- No Worker, API, database, migration, dependency, or package-manager changes. Full CI/build/Worker dry-run validation is required before merge.

## ui/14-storefront-detail
- Reworked storefront product detail view into `src/components/storefront/ProductDetailView.tsx` and wired it into `src/components/MarketplaceMallView.tsx`.
- Added mobile (<768px) single-column layout with safe-area floating back/wishlist/share controls, 24px-radius gallery, brand + promo pill, title + `PriceTag`, verified storefront card, real-only variant swatches (48px, 2px ring), stock indicator, keyboard-operable Description/Specifications/Delivery & Returns accordions, and 35%/65% sticky bottom bar.
- Added tablet/desktop (>=768px) max-w-[1200px] breadcrumb + 55/45 split with sticky 520px gallery and real-only thumbnail strip, plus `actionKind` adaptations (`bag`, `book`, `enquire`, `request`, weighed `kg`/litres).
- Added `src/components/storefront/ProductDetailView.test.tsx` (6/6 passing).

## Business mobile inventory — SKU card density (2026-12-18, in progress)
- Added a mobile-only collapsed-by-default SKU detail state in `src/components/BusinessApp.tsx`; product identity, SKU, stock status, tax band, margin, barcode access and photo controls remain visible while the existing editable field grid and save action are revealed on demand.
- Added an accessible expand/collapse control with an explicit label and `aria-expanded` / `aria-controls`; newly created SKU drafts automatically open their editor so the existing create-and-focus flow is preserved.
- Tightened mobile card padding and vertical spacing. Desktop inventory table and its existing expansion behavior are unchanged.
- Added `tests/ui-business-mobile-inventory.test.ts` for the collapsed default, accessible expansion, retained save action and new-SKU creation flow.
- Validation: pending CI on this branch; no local lint, test, browser, or build result is claimed yet.

## UI Mall discovery filters — batch 1 (2026-12-18)
- Changed the Mall category strip to a dedicated All filter using the four-square LayoutGrid icon; business-type filters remain available through the separate selectable business-type control.
- Renamed Verified Storefronts to Verified Stores and Showroom Offers to Promos & Offers. Replaced Collection headings with Maze Mall.
- Kept existing category IDs, filter state, offer filter behavior, store search, listing sort, and data sources intact; no promotion, payment, pricing, inventory, or backend logic changed.
- Added source regression coverage in `tests/ui-mall-discovery-filters.test.ts`.
- Validation pending PR CI; no local lint/test/build or browser result claimed.

## UI Mall paid promotion placement — batch 2 (2026-12-18)
- Replaced the Mall's fixed 15-item promotion break with a responsive product-row calculation: one interstitial placement after each three actual grid rows (2/3/4/5 columns by viewport).
- Added a compact horizontal paid-promotion presentation. It retains the sponsored marker, creative badge/tier, image, description, store/location, current price, crossed-out original price, and view action.
- The compact interstitial now receives live paid ad records only. Unpaid listings remain in the normal product grid with their existing offer indicators and are no longer inserted into the sponsored band or falsely labelled Sponsored.
- Existing sponsored-ad modal, store messaging, product detail, quick-add, and the older row-break variant remain available to their existing callers.
- Added focused source regression coverage. Full CI pending.

## UI Mall mixed offers and premium placements — batch 3 (2026-12-18)
- Promos & Offers now applies a stable day-seeded mix: two paid/sponsored listings followed by one ordinary offer, with paid listings prioritized while preventing the feed from splitting into two isolated blocks.
- Featured-tier paid ad campaigns retain the larger existing Promotions Spotlight template. Other paid campaigns use the compact row after three responsive product rows.
- The stable daily ordering avoids reshuffling during React renders or scroll; organic offer indicators remain rendered by the existing product cards.
- Added regression assertions for mixed ordering and premium-tier template selection.

## UI Mall optional brand/event banner — batch 4 (2026-12-18)
- Reused the existing `featured_store_row` / `featured_event_slot` campaign placements rather than introducing a parallel campaign or admin system.
- Added a compact SponsoredSlotStrip presentation with small image/title/CTA treatment. It returns no markup when no approved active campaign is returned.
- The Mall places the optional strip at one day-rotated eligible product-batch position, avoiding batches already containing a paid promotion row. The campaign slot can be populated by the existing campaign manager.
- Removed the oversized Mall welcome/hero introduction as requested; sign-in remains accessible through the compact header.
- Added regression coverage for optional empty behavior and removal of the hero.

## UI Mall Explore and five-item navigation — batch 5 (2026-12-18)
- Added fixed, safe-area-aware Mall navigation for Home, Explore, Chats, Saved and Cart. Chats returns to the existing encrypted chat modal; Saved reuses the existing wishlist filter; Cart opens the existing cart drawer.
- Embedded the existing MarketPricesView inside the Mall Explore view. Reused the current price data, events, alerts, reporting, admin moderation, share, planner and trip actions; no duplicate market-pricing data or APIs were introduced.
- Retained the existing standalone Market Prices route as a compatibility entry point while the Mall Explore view is introduced.
- Added Maze Mall wordmark/motto treatment using the existing public app mark; no new logo asset or remote image dependency.
- Added regression coverage for navigation, Explore data/action wiring, and orange compact product cards. Full CI and viewport/browser validation remain pending.

## UI Mall brand-banner placement refinement — batch 6 (2026-12-18)
- Refined featured brand/event banners to appear inside a selected product batch after the first or second product row, leaving at least one product row before the paid promotion break.
- Placement is day-rotated across batches with at least two rows; this prevents adjacency to the paid promotion row while allowing banners to appear throughout the product feed instead of only at the end.
- The existing ad placement API still suppresses the strip entirely when there are no active campaigns.

## UI Mall offers source completeness — batch 7 (2026-12-18)
- Promos & Offers now requests the full storefront catalog and filters paid/sponsored listings plus ordinary price/promo offers locally. This avoids the server's deal-only query excluding sponsored listings that do not also carry a discount.
- Paid listings are day-shuffled and interleaved at a two-paid-to-one-organic-offer ratio. Product cards retain their own offer labels; paid placements remain explicitly marked as sponsored.

## UI Mall visual-system alignment — batch 8 (2026-12-18)
- Matched the repository's responsive storefront grid: 2 columns on narrow phones, then 3/4/5/6 columns at the established breakpoints. Promotion cadence uses the same active column count.
- Product cards now use the documented white/dark surface and hairline border, with the existing neutral photo stage and 20px radius.
- Flattened sponsored spotlight surfaces and removed purple accents to comply with Maze's no-decorative-gradient / no-purple guardrails while retaining distinct colored campaign headers and badges. Orange is used for the Mall's requested action treatment.

## UI Mall sponsored disclosure refinement — batch 9 (2026-12-18)
- Kept a compact Sponsored label on optional brand/event banners so the slimmer presentation does not hide paid-placement disclosure.

## UI Mall Explore entry-point refinement — batch 10 (2026-12-18)
- The existing Market Prices shortcut now opens Maze Mall directly on Explore, rather than opening a separate top-level page. The existing standalone route remains available for backward compatibility.

## UI Mall image fidelity — batch 11 (2026-12-18)
- Product photography now uses the repository's crisp image utility, asynchronous decode, lazy loading and `no-referrer` policy. This improves rendering quality where source assets support it without claiming to upscale low-resolution source images.

## UI Mall overlay stacking — batch 12 (2026-12-18)
- Set the fixed Mall dock below product-detail and cart dialogs in the stacking order so it remains available on catalog views without obscuring modal controls.

## UI Mall global offers filter — batch 13 (2026-12-18)
- Activating Promos & Offers clears any selected business type/category and search term so the filter can show paid placements and organic offers across the full catalog, as specified.

## UI Mall Market Prices theme alignment — batch 14 (2026-12-18)
- Applied the requested orange action treatment to Market Prices Explore: active department/subtab controls, GPS/location actions, basket optimization, scanning, save/publish actions and vendor-deal controls now use Maze orange instead of the previous green/red primary fills.
- Updated the 21-vertical category picker with an orange All-category treatment while retaining each vertical's own color identity when selected.
- Flattened the Market Prices promotions header and removed its gradient; green remains reserved for positive/verified states and status indicators.

## UI Mall product detail action styling — batch 15 (2026-12-18)
- Applied the orange directional specular finish to the product-detail primary action while preserving its stock guard, quantity handling, booking/enquiry variants and existing action callback.

## UI Mall product detail media refinement — batch 16 (2026-12-18)
- Product-detail gallery and thumbnails now use the crisp storefront image utility, async decoding and no-referrer policy while preserving existing image source, aspect ratio, zoom-free object-fit and fallback behavior.

## UI Mall Market Prices primary actions — batch 17 (2026-12-18)
- Finished the orange directional treatment on the Market Prices Basket action and active sub-tabs/deal controls. Green remains on verification/success indicators rather than primary navigation and actions.

## UI Mall brand and event campaign source correction — batch 18 (2026-12-18)
- The optional compact strip now combines the existing `featured_store_row` and `featured_event_slot` campaign placements. This lets admins publish both featured-brand and featured-event creatives through the existing campaign manager; it no longer relies on event campaigns alone.
- Both slots are fetched through the existing placement API, combined and capped to the configured display limit. No new campaign types, database fields or migrations were introduced.

## UI Mall sponsored promotion action consistency — batch 19 (2026-12-18)
- Standardized sponsored spotlight and compact paid-promotion CTAs to the same orange directional button finish used by product cards and Market Prices. Existing campaign header color variants remain distinct; no purple or gradient treatments were reintroduced.

## UI Mall Market Prices category accent — batch 20 (2026-12-18)
- The 21-vertical Market Prices category picker now uses Maze orange for selected states instead of applying each vertical's raw primary color. This keeps the new Mall/Explore theme consistent and avoids purple/violet selection states while preserving category names and imagery.

## UI Mall Home navigation behavior — batch 21 (2026-12-18)
- The Home dock action now clears search, category/business-type and offers filters before returning to the full Mall catalog; location preference is retained.

## UI Mall discovery filter hierarchy refinement — batch 22 (2026-12-18)
- Aligned the toolbar hierarchy with the requested order: All, Verified Stores and business-type selector share the discovery row; Promos & Offers is now a distinct row immediately below. Sorting/count remain on the right side of the discovery row.

## UI Mall orange contrast refinement — batch 15 (2026-12-18)
- Darkened primary orange fills and text accents from `#E85D04` to `#C94F03` where white/surface text needs readable contrast; the selected action, quick-add, checkout, product-detail and Market Prices buttons retain the directional specular border.
- `#C94F03` provides 4.56:1 contrast with white text; hover darkens to `#B84300`.
- Preserved the warm orange art direction while meeting the consumer UI contrast requirement. Regression assertions updated; full CI pending.

## Maze Mall five-star product reviews — compatibility integration (2026-12-18)
- Rebased the already validated review feature onto the merged Mall redesign without overwriting its updated `MarketplaceMallView`, orange `ProductDetailView`, or Explore integration.
- Added additive D1 migration `0088_marketplace_product_reviews.sql`, one review per signed-in shopper/listing, integer rating constraint 1–5, public review summaries and authenticated submissions/updates.
- Added dedicated Worker module and explicit route policies; vendors cannot review their own listings and public responses do not expose reviewer IDs. Reviews are presented as shopper feedback, not verified purchases.
- Integrated accessible five-star selection, average and distribution, review list, optional text and sign-in gating into the current product detail view.
- Reused existing session identity, D1, API client and Worker module registry. No new dependency or payment/stock/accounting changes.
- Regression coverage: `tests/marketplace-product-reviews.test.ts`. The original review PR #59 passed full CI before compatibility integration; this integration branch requires its own full CI run.

## MALL-1 integration on current main (2026-12-19)
- Integrated the latest Mall discovery filter, business-type picker, deal tiles and custom storefront selects onto the current `main` implementation.
- Preserved the current `main` product-review and collapsing-header integrations; no backend/API or database changes.
- Removed the duplicate `All` filter row and kept the listing sort control in the Mall heading.
- Reused Maze's existing category-specific vector illustrations in the business-type picker instead of generic category glyphs.
- CI and responsive visual validation remain required before merge.

## MALL-2 — deterministic Mall feed composition (2026-12-19)
- Added a pure seeded feed composer for existing `VendorListing`, live `SponsoredAd` and admin-managed `SponsoredSlotItem` records. Organic listings retain their sorted order; paid items enter after each three responsive product rows. Promos & Offers uses a seeded 3:1 paid-first mix, and featured-tier ads retain the wide template.
- Replaced the inline Marketplace Mall feed with a focused `MallFeed` component. Reused the existing sponsored-placement fetch and impression/click tracking; the combined featured-event/store slots now render in the feed without duplicate placement fetches or an empty banner slot.
- Added compact promoted listing rows, promoted ad row/card presentations and a thin admin-campaign banner. Organic offers keep the Offer treatment; paid items use Promoted. No existing product, store, message, cart, wishlist, voucher, navigation or review actions were removed.
- Existing listing/ad contracts do not expose a reliable review-rating summary or admin-selected banner colour. No ratings or colour settings were fabricated; campaign labels, imagery, shop names and CTA data are shown only when supplied.
- Added deterministic composition tests for cadence, responsive column count, unpaid-offer separation, paid-first filtering, featured tier, zero banners, banner spacing, stable seeds and empty/single-item inputs. `MarketPricesView.tsx`, Worker/server, permissions, migrations, dependencies and infrastructure were not changed.
- Validation status at commit: GitHub Actions pending; local `npm run lint`, `npm test`, `npm run build` NOT RUN (no repository checkout/runtime available in this session). Browser widths 320/375/768/1280: NOT RUN.

- Validation update: GitHub Actions run #1498 on `08f062c87c704e22223b141b8ff60db3799afc39` completed successfully. `npm run lint` PASS (`tsc --noEmit`); `npm test` PASS (855 tests, 855 passed, 0 failed); `npm run build` PASS (Vite 8.4.4, built in 1.48s); Cloudflare Worker dry run PASS. Browser widths 320/375/768/1280 remain NOT RUN. `grep -c '"packageManager"' package.json` NOT RUN in a repository shell; fetched package content contains exactly one entry.

## MALL-3 — compact product card density (2026-12-19)
- Refined `ProductCard` to a shorter 4:3 image, top-right wishlist control, optional verified green In Stock tag, one-line title/store metadata, no-wrap price row with struck-through original price, Offer/discount chips and a round dark-mode-aware cart action. Kept the store/stock/rating metadata row reserved for MALL-8; no rating value is fabricated.
- Tightened promoted listing rows to 88–92px with the Promoted tag over the image, single-line title/store, current/original/discount prices and right-edge chevron. Brand campaign banners are 64–68px and use accessible Maze theme tokens.
- Replaced fixed desktop grid columns with auto-fill/minmax from 769px, capped at six cards, and apply a 1360px centred content cap only from 1600px. Loading skeleton follows the same grid.
- Added the single Marketplace call-site connection for verified stock state and the feed/skeleton grid integration. No `MarketPricesView.tsx`, Worker/server/auth, migrations, package/dependencies, workflows or infrastructure changes.
- The current `SponsoredSlotItem` schema has no admin colour or separate top-brand flag. The banner therefore uses accessible theme tokens and displays only the admin-supplied `sponsored_label`; it does not invent an “Our Top Brand” label. The existing data also has no reliable rating summary; MALL-8 owns rating/stock-dot wiring.
- Added rendered component tests for single-line card layout, stock/offer treatment, promoted-row price parts, banner sizing, auto-fill breakpoints and WCAG 4.5:1 light/dark token contrast. The JSX test is imported through a `.test.ts` bridge so `npm test` discovers it.
- Validation: pending MALL-3 pull-request GitHub Actions. Browser widths 320/375/768/1280: NOT RUN.

- Validation update: GitHub Actions run #1501 on `a4bcd931825f7e117fe464f7fc7db446007b94cf` completed successfully. `npm run lint` PASS (`tsc --noEmit`); `npm test` PASS (869 tests, 869 passed, 0 failed); `npm run build` PASS (Vite 8.4.4, built in 1.42s); Python analytics tests PASS; Cloudflare Worker dry run PASS (no deployment). The exact branch `package.json` content was checked with `grep -c '"packageManager"'`: output `1`. Browser widths 320/375/768/1280 remain NOT RUN.

## DBE-2026-12-19 — POS vendor-state CAS snapshot reuse (PR #137)
- Reused the request's existing versioned `vendor_states` snapshot for the first POS sale CAS attempt, removing the duplicate full-row read/decompression on the normal success path.
- Preserved the existing updated-stamp CAS. If the snapshot is stale, the mutation retries from a fresh row; if validation throws against the snapshot, the code checks the current version and retries only when it changed.
- Added a regression assertion that a normal POS sale performs one vendor-state payload read before commit.
- Files: `worker/index.ts`, `tests/pos-sale-completion.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI run `50472942850` PASS (TypeScript, JavaScript/TypeScript tests, Python analytics, production frontend build and Cloudflare Worker dry run). Merged to `main` as `e94b5b4`.
- Open: the previously reported POS sale-completion error remains separate and unverified; reproduce it with Worker logs before any speculative fix. The GitHub workflow performed a dry run only; no production deployment is claimed.

## DBE-2026-12-19 — warehouse stocktake valuation read batching
- Replaced the stocktake posting path's per-counted-line valuation loader calls with the existing tenant/branch/warehouse-scoped set-wise loader.
- Reuses one loaded state per distinct SKU and preserves the existing missing-SKU error, stocktake plan, valuation ordering, journal construction, and batched persistence.
- Added a regression guard requiring the stocktake route to use the batch loader.
- Files: `worker/modules/warehouse/routes.ts`, `tests/task-04b-10-inventory-warehouse.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI run `50473462019` PASS. Merged to `main` as `7e6ed7e`; Worker workflow was a dry run, not a production deployment.

## DBE-2026-12-19 — fleet route ownership read batching
- Replaced per-stop ownership SELECTs during route save with one tenant-scoped `IN` read for the bounded 40-stop request.
- Added a bounded multi-ID branch ownership helper and use it for curated corridor import, replacing one route lookup per imported corridor while preserving cross-branch 404 behavior and invalid-corridor skipping.
- Added regression coverage for 40-stop route saves, cross-route stop rejection, and multi-corridor branch validation query counts.
- Files: `worker/modules/fleet/routes.ts`, `tests/fleet-transport.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI run `50473660299` PASS. Merged to `main` as `a007a3c` via rebased PR #140; Worker workflow was a dry run, not a production deployment.

## DBE-2026-12-19 — offline POS journal duplicate prefetch
- Replaced per-sale journal duplicate SELECTs in offline sales sync with a bounded set-wise lookup, grouped by tenant and source type and chunked at 25 candidates.
- Preserved legacy-schema fallback behavior when `idempotency_key` is unavailable, including the prior fail-open behavior if both lookup forms are unavailable.
- The request still checks branch ownership, sale UUID idempotency, and accounting period locks before posting; journal statements and sale order are unchanged.
- Added a 25-sale integration regression assertion that the maximum offline batch performs one journal duplicate lookup rather than one lookup per sale.
- Files: `worker/modules/accounting/posting.ts`, `worker/modules/devices/routes.ts`, `tests/task-04b-payroll-business.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI run `50474135615` PASS. Merged to `main` as `8030100`; Worker workflow was a dry run, not a production deployment.

## DBE-2026-12-19 — fulfillment return receipt batching
- Replaced per-delivery-line SKU valuation reads for RETURNED delivery notes with the existing bounded set-wise valuation loader.
- Applies repeated receipts for the same SKU sequentially to one in-memory valuation state, then persists once per distinct SKU. This prevents the last duplicate line from overwriting earlier returned quantity.
- Preserves line-level quantities, unit costs, lot/serial values, receipt metadata, and the delivery-note return journal flow.
- Added an end-to-end duplicate-SKU return regression that checks both combined stock restoration and set-wise SKU metadata reads.
- Files: `worker/modules/_shared/operationsCommon.ts`, `worker/modules/fulfillment/routes.ts`, `tests/fulfillment-bom-projects.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI run `50474737770` PASS. Merged to `main` as `dffb3f8`; Worker workflow was a dry run, not a production deployment.

## DBE-2026-12-19 — home & kitchen component valuation batching
- Replaced per-component valuation loads during kitchen-set ASSEMBLE with the existing `issueSkuStockForOperations` set-wise loader.
- Replaced per-component valuation loads during DISASSEMBLE with `receiveSkuStockForOperationsBatch`, applying repeated SKU receipts sequentially and persisting once per distinct SKU.
- Preserved component order, quantities, unit costs, issue/receipt identifiers, assembled-set quantity updates, and existing domain-error handling.
- Added end-to-end query-count assertions for both assembly and disassembly, requiring one set-wise SKU metadata read and no per-component SKU lookup.
- Files: `worker/modules/homeKitchenFurniture/routes.ts`, `tests/home-kitchen-furniture.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI run `50475353804` PASS. Merged to `main` as `ae89a4d`; Worker workflow was a dry run, not a production deployment.

## DBE-2026-12-19 — commerce stock return valuation batching
- Replaced per-line valuation reads in sales returns and van returns with the shared bounded set-wise receipt loader.
- Applies multiple same-SKU return lines sequentially before persisting the final valuation state once per distinct SKU.
- Van return validation now updates its in-request returned/damaged quantities as each line is processed, preventing duplicate SKU lines from each validating against the same stale remaining quantity.
- Preserved per-line return records, receipt identifiers, return costs, damage accounting, journal construction, and idempotency.
- Added integration assertions for same-SKU sales returns, multi-SKU van returns, combined stock restoration, and one set-wise valuation lookup.
- Files: `worker/modules/commerce/routes.ts`, `worker/modules/commerce/vanRoutes.ts`, `tests/commerce-engine.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI run `50475954486` PASS. Merged to `main` as `a71dd11`; Worker workflow was a dry run, not a production deployment.

## DBE-2026-12-19 — request-scoped accounting-period prefetch (PR pending)
- Added a request-scoped guard that preloads distinct accounting-period statuses using tenant-scoped `IN` queries in chunks of at most 80 periods.
- Applied it to business-sync pushes and offline POS sale sync, replacing one SELECT per distinct month with one bounded read for the common batch sizes.
- Kept lock decisions at the original point in each sale/mutation loop, preserving first-error order; invalid period validation remains deferred to the same call site.
- If a bulk query fails, the affected chunk falls back to the existing single-period helper, retaining its legacy fail-open behavior. No cross-request caching.
- Added query-count assertions for 25 offline sales across 25 distinct months and the business-sync push route.
- Files: `worker/modules/accounting/posting.ts`, `worker/modules/devices/routes.ts`, `worker/modules/businessSync/routes.ts`, `tests/task-04b-payroll-business.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI pending; no production deployment attempted.

## DBE-2026-12-19 — accounting-period read amplification reduction
- Added `createAccountingPeriodGuard()` in the accounting posting module. It preloads distinct period statuses with tenant-scoped, 80-period-bounded `IN` queries and exposes an ordered per-period assertion callback.
- Reused the guard in offline POS sales sync, business-sync pushes, and the normalized-sync journal posting helper. Duplicate periods are read once per request; already-checked periods are not re-read by journal posting.
- Kept each lock decision at its previous point in the sale/mutation processing order, preserving first-error ordering. Invalid periods are still rejected when the original code reaches their assertion.
- If a bulk read fails, only that chunk falls back to the original single-period check, including its existing fail-open behavior. No cross-request cache or financial-write changes.
- Regression coverage exercises 25 offline sales across 25 distinct months and verifies one accounting-period read, plus the business-sync push path. Existing period-lock integration coverage remains in place.
- Files: `worker/modules/accounting/posting.ts`, `worker/modules/devices/routes.ts`, `worker/modules/businessSync/routes.ts`, `tests/task-04b-payroll-business.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI pending; no production deployment attempted.

## DBE-2026-12-19 — cross-request stock reservation capacity guard
- Added D1 capacity triggers for normalized stock reservations and hardware reservations. The triggers evaluate active reservations across both domains against the matching business, branch, warehouse, SKU and on-hand quantity, and protect reservation reactivation/quantity increases.
- The trigger raises a stable capacity error inside the D1 transaction; shared and warehouse-local batch helpers map it to HTTP 409 `INSUFFICIENT_AVAILABLE_STOCK`.
- Fulfillment, hardware quotation creation/reservation, and warehouse transfer-order reservation rows are inserted in bounded multi-row statements, with reserved-quantity counters updated set-wise. Reservation statements are kept together at the start of the D1 batch so a capacity failure rolls back the complete reservation set.
- Warehouse single-reservation updates now increment the current counter instead of writing a preflight-derived absolute value; transfer-order reservation idempotency keys remain unique per line.
- Added regression coverage for stale competing preflight attempts in both directions (stock against hardware and hardware against stock), stock and hardware reactivation, and rollback of failed reservation/counter changes.
- Files: `migrations/0092_stock_reservation_capacity_guards.sql`, `worker/modules/_shared/operationsCommon.ts`, `worker/modules/fulfillment/routes.ts`, `worker/modules/hardware/routes.ts`, `worker/modules/warehouse/routes.ts`, `tests/task-04b-10-inventory-warehouse.test.ts`, `docs/maze/PROGRESS.md`.
- Validation: exact-head GitHub CI pending; no production deployment attempted.

## DBE-2026-12-19 — POS governance snapshot reuse (PR #165)
- Load the business-rule snapshot once for the POS sale request and pass the same snapshot to the separate discount and sale governance evaluations.
- Preserve independent evaluation, approval, metrics, and audit flows; no cross-request caching.
- Added query-count regression coverage in `tests/pos-sale-completion.test.ts`.
- Exact-head CI and post-merge main validation passed. Cloudflare Workers Build record: production version `2bbb4a45-e2ee-4557-908d-fd2cc0a5c6f9` (latest merged main includes #165 and #166).
- The previously reported POS completion failure remains unverified and separate from this optimization.

## DBE-2026-12-19 — grouped entitlement staff transitions (PR #166)
- Replace per-staff status UPDATE statements during subscription downgrade and recovery with tenant-scoped grouped updates, chunked at 80 IDs (81 bind parameters including `shop_uid`).
- Preserve paused/restored status values, active flags, transition calculation, audit/history writes, and the existing entitlement lifecycle.
- Added SQL query-log assertions proving one grouped UPDATE per target state in the tested downgrade/recovery cases.
- Exact-head CI and post-merge main validation passed. Cloudflare Workers Build record: `2bbb4a45-e2ee-4557-908d-fd2cc0a5c6f9`.
- This reduces statement count, not D1 network round trips; the original statements were already submitted through D1 batch.

## UI-MALL6 — Light/dark semantic contrast enforcement (2026-12-19)
- Added `tests/dark-contrast.test.ts`, which parses the light and dark token blocks in `src/styles/tokens.css`, calculates WCAG relative luminance/contrast, and checks text (4.5:1), button ink, category/status icon colours, borders and message-bubble pairs (3:1 for non-text).
- Updated low-contrast light muted text and border tokens, dark border token, and light category yellow/green tokens. Aligned dark sent/received message bubble tokens with the documented neutral messenger distinction.
- Replaced repeated neutral storefront, Market Prices, messaging and ERP palette literals with the existing semantic surface, text and border tokens in the affected views. Brand/status accent colours and business-specific green actions remain unchanged.
- Files: `src/styles/tokens.css`, `tests/dark-contrast.test.ts`, `src/components/MarketplaceMallView.tsx`, `src/components/MarketPricesView.tsx`, `src/components/SupportChatModal.tsx`, `src/components/BusinessErpPanel.tsx`, `docs/maze/PROGRESS.md`.
- Validation: source-level contrast matrix independently calculated; GitHub Actions / lint / full test suite / build not yet verified in this session.


## DBE-2026-12-19 — partner, workflow and document-intelligence N+1 reductions
- **PR #173 (merged):** remove the duplicate partner conversion lookup during cancellation/return report imports and reuse the request-authorized partner record. Keep tenant/branch predicates, fresh reversal-state reads, sequential journal posting and replay semantics.
- **PR #178 (merged):** share partner rules, commission schedules, tax rules and recent-click context across a bounded partner report import. Keep per-row conversion existence checks for idempotency and per-row journal ordering.
- **PR #181 (merged):** replace per-step workflow ownership SELECTs with one bounded statement for up to 10 step IDs. Preserve cross-business collision detection and duplicate step-number validation.
- **PR #183 (merged):** replace per-extraction document lookups in the 50-row document-intelligence list with one tenant-scoped document join and request-scoped signed URL generation.
- Added query-count regression coverage for the partner import, workflow definition and document-intelligence list paths. Removed the two resolved dynamic-query findings from the tenant SQL baseline and reduced its permitted count from 146 to 144; security lint remains active.
- Exact-head full CI passed for all four PRs. The post-merge main CI after PR #181 passed. The latest Cloudflare deployment workflow passed validation/readiness/deploy jobs but reported a Dashboard Git Integration handoff; direct Wrangler deployment and D1 migration steps were skipped, so live Worker rollout is not independently verified.
- No D1 schema migrations were added. Query-count reductions are source-level/test-verified; no production latency improvement is claimed without D1/Worker telemetry.


## MALL-7 Explore destinations and Market Prices restructuring (in progress)
- Added four photographic Explore entry cards using existing repository assets: Market Prices, Events, Food, and Promos & Offers.
- Added Market Prices navigation with Vendor Prices and Catalog as the two top-level categories; Catalog retains Market Estimates and User Published views backed by the existing 500K Kenyan catalogue and community price records.
- Added a paired product-search / barcode-scan control across Explore subviews; barcode scans continue through the existing product comparison sheet.
- Food routes to the Fast Food & Restaurant Food department; Events opens the existing published events surface; Promos & Offers opens the existing promotions surface.
- Added one-step history back from Explore subviews and a Mall-chat return flag so closing Mall-origin chats returns to Mall Home.
- Added GPS to Mall Browse Area while retaining manual County and Town selection; existing Market Prices location and basket optimisation controls are retained.
- Reused existing local banner images; no generated or external imagery added.
- Validation: NOT RUN. Lint, full tests, build, viewport checks, packageManager count, and branch-diff checks require a terminal/browser environment. No deployment performed.

- Added `--maze-price` and promoted-banner semantic tokens; contrast calculation: light price red on white 5.03:1, dark price red on black 7.60:1, promoted dark text on yellow 14.79:1.
- Added the documented `.maze-specular` masked 1px edge utility, applied to active Mall filter states and the active bottom-navigation state; reduced-motion and forced-colors use a plain border.
- Rebased the integration by creating a fresh branch from current `main` and carrying forward MALL-7 changes, avoiding the older branch's five-commit divergence. The original `ui/mall7-orange-specular` branch remains untouched.

- MALL-7 CI remediation: corrected the Events Explore JSX conditional, replaced remaining orange Mall/Market Prices/Event accents with neutral controls, removed decorative gradients from the touched Events surface, and limited the token audit's gradient exception to the documented masked `.maze-specular` border.
- Updated affected regression assertions to verify the new user-specified filter layout, four Explore destinations, two-category Market Prices navigation, semantic offer-red token, and neutral specular primary actions. No functionality was intentionally removed.

## DBE-2026-12-19 — marketplace, admin hydration, entitlement and partner media
- **PR #186 (merged):** multi-vendor checkout deduplicates business IDs and prefetches eligible vendor users and state snapshots in bounded chunks of 80. Group order and missing-vendor behaviour remain unchanged.
- **PR #191 (merged):** admin deep-summary hydration uses one bounded vendor-state query and one grouped staff aggregate, then batches quota-snapshot upserts. Failure-only fallbacks preserve recovery behaviour.
- **PR #194 (merged):** legacy entitlement pause/restore writes are grouped by tenant and target state in chunks of 80. This reduces SQL statement count, not D1 round trips.
- **PR #195 (merged):** partner image sync prefetches existing same-business canonical media once per bounded image batch; foreign-owner checks and failure-only fallbacks remain.
- Exact-head CI passed for these changes. Post-merge GitHub deployment handoff does not independently verify live Worker deployment or workflows.

## DBE-2026-12-19 — fixed-asset depreciation idempotency correction (PR #206)
- Retain one request-scoped accounting-period guard but restore a fresh journal-existence check immediately before each sequential asset journal post.
- A stale journal prefetch could miss a concurrent insert and allow a duplicate account-balance increment because journal insertion and balance updates are separate operations.
- Per-asset updates and posting order remain unchanged. PR #206 passed exact-head CI and is merged.

## DBE-2026-12-19 — migration 0094 production release gate (PR #156 / #208 / #209)
- PR #156 merged migration 0094 adding `sessions.scope`; PR #208 preserves full-login compatibility on a legacy schema and fails closed for sign-in-only sessions until the column exists.
- PR #209 gates the GitHub Actions Dashboard fallback behind explicit `PROD_MIGRATIONS_RECONCILED=true` attestation.
- Cloudflare Workers Builds Git integration is separate from GitHub Actions. Its build checks show it remains independently active; the GitHub gate alone does not prove Cloudflare auto-deploy is blocked.
- Production D1 migration 0094 remains unverified. Confirm the remote migration ledger and `sessions.scope` column before treating sign-in-only sessions as production-ready.

## DBE-2026-12-19 — warehouse periods and School Bookshop
- **PR #204 (merged):** warehouse multi-period journal preparation bulk-loads distinct accounting periods in tenant-scoped chunks of 80; failure-only per-period fallback remains.
- **PR #205 (merged):** School Bookshop course, order and fulfilment linked-resource checks are batched across stationery, ISBN and consignment IDs. Exact-head full CI passed.
- **PR #208 (merged):** legacy session-schema compatibility guard passed exact-head CI.
- **PR #209 (merged):** production deployment fallback requires migration reconciliation attestation; remote D1 application still requires explicit verification.


## DBE-2026-12-19 — sequential journal and external-side-effect exceptions
- Accounting schedule releases keep one bounded due-line read and one shared COA read, but post each journal sequentially with fresh per-journal idempotency and accounting-period checks. Preserve per-line retry/failure isolation; do not prefetch stale markers or parallelize.
- Legacy ERP backfill groups up to 300 recent sales by receipt and posts separate journals with fresh idempotency/period checks and per-receipt failure isolation; it is a one-time recovery path, not a hot-path batch candidate.
- CRM layaway completion applies up to 50 held deposits in order. It reuses one COA snapshot but retains separate sequential journals, idempotency keys, and deposit updates. Any future batching must prove identical partial-failure, retry, period-lock and account-balance semantics.
- Partner image sync prefetches canonical media once; per-image external fetch/R2 writes and status updates remain sequential to isolate failures and maintain ownership/collision handling.
- Reviewed these paths alongside analytics, business sync, fulfilment, School Bookshop, fleet, commerce, inventory, warehouse, payroll, procurement, tax, governance and events. One low-frequency maintenance candidate remains: legacy pitch cleanup reads an owner row for each changed vendor before rebuilding that vendor's listings. It is bounded/gated and not a normal request hot path; leave it unchanged until partial-cleanup and listing-order regression coverage is available.

## UI permissions, first slice (22 Dec 2026, stacked on PR #298)
- Done: `useCan` hook (keyed on the staff token) and `uiAccess.ts` surface map; gates Summary and Market navigation, More hub entries, and the POS Sync and B2B Market header shortcuts. Owner and unknown permissions keep existing behaviour.
- Validation: tsc PASS; npm test 1175 pass, 0 fail. Browser (Chromium, 390/820/1440, synthetic account, mocked permissions response, owner and manager): payment settings hidden for manager, no horizontal overflow. Not committed as tests.
- Open: other payment/eTIMS buttons, Sales/Purchases/Inventory actions, subscription screens; cashier/accountant/auditor browser runs.
- Open (backend): a vendor registered after migration 0023 has no `businesses` row and gets 403 BUSINESS_INACTIVE from `requireBusiness` (reproduced in a test env with production settings).

## PR #300 CI test fixes (23 Dec 2026)
- Done: updated five stale or faulty tests to match sign-in-only sessions, the household-promotion block and staff-token revocation (401). No application code changed.
- Files: tests/a3-signin-session, maze-workflows, task-04a3-server-staff-token, task-h4-test-accounts-guard (.test.ts).
- Validation (local, Node 22): npm test 1183 pass, 0 fail; tsc, build, Worker dry run, D1 migration checks, secret scan, dependency audit, Python tests PASS.
- Open: server.ts refuses sign-in-only sessions but has no company-login route, so vendor password logins there cannot reach business APIs.

## Owner company sign-in (23 Dec 2026, supersedes "Owner sign-in" above)
- Done (Worker): every computer's account login opens company sign-in; everyone, owner included, enters company ID and password. Owner sets up or recovers these with an emailed code (account password only if email is not configured).
- Done: a signed-in computer requires that person's staff token (migration 0104; recovery: additive column, older Worker ignores it). 0103 restored so existing sessions return to company sign-in.
- Open: server.ts has no company sign-in, so business accounts cannot use that backend.

## Job roles and household/business separation (23 Dec 2026)
- Done: 14 job roles (5 existing, 8 core job roles and HR Manager) assignable in the staff screen and server, limited by the assigner's level (owner/admin all; HR below owner; manager junior roles only). Manager can no longer reissue a senior person's sign-in. Migration 0105 (additive).
- Done: business accounts no longer see the household switch; platform admin keeps it. Signed-out screen still offers both sign-in types.
- Validation (local): npm test 1188 pass, 0 fail, 2 skipped; tsc, build, migration check, secret scan, local D1 apply PASS. Browser testing NOT RUN.
- Open: new roles only get permissions that are enforced today, so several see little. Other vertical job titles have no permissions defined and are not in the staff list. server.ts not updated.

## Company dashboard branding and sign-in fix (24 Dec 2026)
- Fixed: on the website, company ID sign-in left users stuck because the staff token was not sent with cookie sign-in (introduced by PR 301).
- Done: owner-only company name, logo, description, up to 3 colours and business details, shown on the company sign-in screen, workspace and published page. Settings shows a small widget that opens a full page. Searchable role assignment in the ERP, staff screen and branch role screen. Migration 0106 (additive).
- Validation (local): npm test 1191 pass, 0 fail, 2 skipped; tsc, build, migration check, secret scan PASS. Phone-size Chromium run of owner setup, branding save, add staff, change role: PASS. Live site, native apps, desktop layout and public page in browser: NOT RUN.

## More tab clean-up and page link name (24 Dec 2026)
- Done: business type picker and header "Type" button removed once a type is chosen; "Cashier PIN Lock" renamed "Lock till"; "Staff & Till PINs" renamed "Staff"; typed web addresses are converted to a valid page link name. Household switch already hidden from non-admin accounts.
- Validation (local): npm test 1192 pass, 0 fail, 2 skipped; tsc, build, secret scan PASS; phone-size Chromium check of the More tab (non-admin owner), saving the page and opening it: PASS. Live site NOT RUN.

## Taxonomy batch 1 (24 Dec 2026)
- Done: category comparison with the app; progress tracker in docs/maze/taxonomy/PROGRESS.md. Owner approval pending.
- Validation: lint and tests NOT RUN (no code changed).

## Taxonomy release 1 (25 Dec 2026)
- Built on feat/taxonomy-release-1; details in docs/maze/taxonomy/PROGRESS.md. Merged and deployed 25 Dec 2026.
- Validation: npm test 1194 pass, 0 fail, 2 skipped; tsc, build PASS. Live site NOT RUN.

## Taxonomy release 2 (26 Dec 2026)
- Built on feat/taxonomy-products; details in docs/maze/taxonomy/PROGRESS.md. Merged and deployed 26 Dec 2026.

## Stock count and sale categories without table upgrade (26 Dec 2026)
- Done: businesses on standard storage can run a stock count at the main branch; posting updates Inventory stock; new sales record their category; returns keep it. No owner action and no storage-mode change. Removed the in-app table upgrade button, which was not safe with more than one device. Recovery: redeploy the previous Worker.
- Limits: one stock figure per product, so counts at other branches or warehouses still need table storage. Posted counts on standard storage do not create cost layers.
- Open: records of any business that already pressed the upgrade need a separate repair.


## Kileleshwa Freshmart storage (26 Dec 2026)
- Migration 0109 returns that one business to standard storage; it switched table sync on and off without recording anything. No data changed. Recovery: set its state_mode back to 'tables'.

## Taxonomy release 3 (26 Dec 2026)
- Built on feat/taxonomy-brands; details in docs/maze/taxonomy/PROGRESS.md. Waiting for owner merge approval.

## Taxonomy release 4 (26 Dec 2026)
- Built on feat/taxonomy-fields; details in docs/maze/taxonomy/PROGRESS.md. Waiting for owner merge approval.

## Taxonomy release 5 (27 Dec 2026)
- Built on feat/taxonomy-selling; details in docs/maze/taxonomy/PROGRESS.md. Includes the phone layout fix for the Inventory category filters. Waiting for owner merge approval.

## Taxonomy release 6 (27 Dec 2026)
- Built on feat/taxonomy-reports; details in docs/maze/taxonomy/PROGRESS.md. Waiting for owner merge approval.

## Taxonomy release 7 (27 Dec 2026)
- Built on feat/taxonomy-mall; details in docs/maze/taxonomy/PROGRESS.md. Waiting for owner merge approval.

## Taxonomy release 8 (27 Dec 2026)
- Built on feat/taxonomy-all-types; details in docs/maze/taxonomy/PROGRESS.md. Waiting for owner review and merge approval.


## Company dashboard and authentication inputs (27 Dec 2026)
- Done: expanded both the company navigation and workspace content to use the available viewport width with responsive gutters and clearer vertical spacing.
- Done: added reusable show/hide controls to password fields across business sign-in, owner setup, business modals, account settings, admin credentials, ISP, affiliate and document-intelligence screens. AuthScreen retains its existing login/signup visibility controls and now gives confirmation/reset password fields independent visibility.
- Done: replaced email verification and password-reset code fields, plus owner email proof, with six responsive digit cells supporting keyboard navigation, paste and one-time-code autofill.
- Done: removed Maze-owned Scandinavian-specific UI comments and the obsolete test assertion. Upstream design libraries and their original content remain unchanged; AGENTS.md already permits unrestricted creative use and combination of the imported libraries.
- Protected: no authentication logic, permissions, routes, API contracts, database schema, migrations, dependencies or deployment configuration changed.
- CI caught an incorrect relative import in AdminFullConsole; corrected it. Final automated tests, lint/typecheck, production build and Worker dry run are awaiting CI on the updated branch head; responsive browser review NOT RUN in this environment.

## Taxonomy release 9 (27 Dec 2026)
- Built on feat/taxonomy-adoption; details in docs/maze/taxonomy/PROGRESS.md. Waiting for owner merge approval.

## Role-based UI fit (27 Dec 2026, branch fix/role-ui-fit)
- Done: hid remaining unpermitted shortcuts, quick actions and sale/dispatch/ad/eTIMS/M-Pesa/upgrade controls in BusinessApp; staff on a tab they cannot open move to the first one they can; button rows and the mobile bar now share the freed width (.maze-fit). No font sizes changed.
- Files: src/components/BusinessApp.tsx, src/index.css, src/shared/orgRbac/uiAccess.ts, tests/ui-access.test.ts.
- Open: vertical consoles and ERP panel internals not audited; browser check NOT RUN; offline staff still see permission-gated shortcuts hidden (existing fail-closed behaviour).

## Role-based UI: ERP and industry consoles (27 Dec 2026, branch fix/role-ui-erp-verticals)
- Done: write controls in the ERP panel modules are wrapped in <Allow need="..."> using the permission of the server route each calls (routePolicies.ts); ERP modules, industry shortcuts and the POS checkout follow permissions; last known permissions are kept for the tab so offline tills keep their buttons.
- Open: legacy routes /api/business/erp/manual-journal, assets and depreciate have no route policy (Journal button hidden by ledger.post in the UI only); per-console browser check with real data NOT RUN.

## Role-based UI follow-up (27 Dec 2026, branch fix/role-ui-followup)
- Done: ledger.post now required for ERP manual journal, asset and depreciation routes (reports.view to list assets); opened all 50 ERP modules as auditor/accountant/manager against the real Worker and fixed what showed (sub-panels, read-only actors, shop edit, wholesale desk, gates outside the permission provider).
- Open: shop-profile save has no server permission check; identity headers stay asserted until REQUIRE_STAFF_TOKEN is on; server.ts (local Node server) has no permission checks on these routes; desktop top navigation scrolls when it has many items.

## Desktop menu and shop-profile permission (27 Dec 2026, branch fix/role-ui-menu-profile)
- Done: desktop menus with more than four items get a full-width row of their own and show every item (no sideways scroll); saving the shop profile as signed-in staff now needs branches.manage on the Worker, and the matching controls are hidden without it. Username visibility is unchanged.
- Files: src/components/BusinessApp.tsx, src/index.css, src/lib/api.ts, worker/index.ts, tests/legacy-route-permissions.test.ts.
- Results: npm run lint PASS; npm test 1247 pass, 0 fail, 2 skipped; browser check of the menu PASS at 1024, 1100, 1280, 1440, 1920 px (owner, manager, auditor; synthetic data).
- Correction: the follow-up entry above is wrong that staff identity is header-asserted. The Worker refuses x-staff-id/x-staff-role without a signed staff token.
- Open: a caller holding the business session can omit staff headers and act as the owner; server.ts has no permission check on profile save or the ERP routes.

## Signed-in staff token kept through password change and owner unlock (28 Dec 2026, branch fix/till-lock-requires-staff-token)
- Done: changing the password now keeps the new session tied to the signed-in person (before, it worked with no staff token); unlocking a locked counter with the owner password returns the owner's staff token (before, the app was sent back to company sign-in); choosing a manager in the staff list no longer discards the current token.
- Files: worker/index.ts, src/lib/api.ts, src/App.tsx, src/components/BusinessApp.tsx, tests/a3-signin-session.test.ts.
- Correction: the earlier "caller can omit staff headers and act as owner" item does not apply to company sign-in sessions; a new test shows a locked counter is refused without the token.
- Open: admin accounts still get full sessions with no staff token; server.ts was not changed; browser check NOT RUN.

## One product-code rule for every business type (29 Dec 2026, branch feat/unified-product-codes)
- Done: codes are <business type prefix>-001, unique per business (SKU, SRV, MNU, FRM, ...). Listed products with app-made, wrong-prefix or repeated codes are renumbered when the business next loads; typed unique codes are kept; barcodes unchanged; the old code is kept so till files still match.
- Files: src/shared/productCodes.ts, worker/index.ts, src/components/BusinessApp.tsx, src/shared/types.ts, migrations/0115_refresh_state_for_product_codes.sql, tests.
- Results: lint PASS; full npm test run once, its two failures fixed and re-run PASS; browser check NOT RUN.
- Open: server.ts (local dev) and the opt-in V2 offline sync path (VITE_BUSINESS_SYNC_V2, off by default) do not apply the rule; past receipts keep the code they were recorded with.

## Row storage for sales, step 1a (29 Dec 2026, branch feat/rows-storage)
- Done: biz_products and biz_sales tables, and a store that reads and writes a sale in two round trips whatever its size, with a revision check against concurrent tills. Not connected to any request, so it adds no database usage.
- Next: connect POS checkout behind the per-business "tables" mode, returning only changed records.
- Open: shifts, payments (M-Pesa, card), eTIMS and journals still live in the business record.

## Row storage for sales, step 1b: checkout connected (29 Dec 2026, branch feat/rows-checkout)
- Done: POS checkout works from biz_products and biz_sales for a business whose record has rows_store set. It reads only the sold items, saves stock, sale lines and the business record in one transaction, and returns only what changed (the app merges it). Every other save is refused for such a business, so the catalogue cannot be overwritten.
- Off: nothing sets rows_store. Do not set it until every path below is converted. Businesses without it behave as before.
- Files: worker/index.ts, worker/modules/rowStore/salesStore.ts, src/shared/saleDelta.ts, src/lib/api.ts, src/components/BusinessApp.tsx, migrations/0117_row_store_sale_mpesa_code.sql, tests.
- Next: shifts, M-Pesa and card records, eTIMS queue; then voids and returns, stock and purchases, paged product lists, moving existing data into the rows, branch codes.
- Open: B2B order completion at checkout is refused in this mode; product reads still come from the business record; browser check NOT RUN; not tested on real D1.

## Row storage, step 2: shifts, payments, eTIMS and voids (29 Dec 2026, branch feat/rows-handlers)
- Done: for a rows_store business these now work: voids and sale edits, credit repayment, shift open/movement/close, M-Pesa (config, STK, C2B), card terminal flows, eTIMS config, fiscalize and queue sync, POS audit, dispatches, subscription and licence saves. Each reads only the lines and products it needs. Shift, payment and eTIMS records stay in the business record (each list is capped, so it does not grow with the catalogue).
- Files: worker/index.ts, worker/modules/rowStore/salesStore.ts, src/shared/saleDelta.ts, src/components/BusinessApp.tsx, migrations/0118_row_store_shift_and_repayment_lookup.sql, tests.
- Still off: nothing sets rows_store. Still refused: adding or editing products, stock and purchases, B2B orders, till file sync, batch sales, eTIMS credit notes.
- Open: reads (business load, reports, Z report view) are not converted; stock figures inside a saved shift report cover only the products sold in it; browser check NOT RUN; real D1 NOT RUN.

## Row storage, step 3: products, stock and purchases (29 Dec 2026, branch feat/rows-products)
- Done: for a rows_store business, adding, editing and deleting products and recording, changing or deleting purchases now work. Only the products named are read, and only those that really changed are written. Product count and next code number are kept in the record, so nothing is counted or scanned. Category lookups on sales and purchases now read only the items involved (all businesses).
- Files: worker/index.ts, worker/modules/rowStore/salesStore.ts, worker/modules/taxonomy/productRoutes.ts, src/shared/productCodes.ts, src/shared/subscriptionEntitlements.ts, src/shared/saleDelta.ts, src/components/BusinessApp.tsx, migrations/0119_row_store_product_name_lookup.sql, tests.
- Still off: nothing sets rows_store. Still refused: B2B orders, till file sync, batch sales, eTIMS credit notes.
- Open: screens and reports are not converted; existing data is not moved (that step must set product_count, code_seq and name_key); the product screen still sends every product it holds on "save all"; browser check NOT RUN; real D1 NOT RUN.

## Row storage, step 4: the remaining saves (29 Dec 2026, branch feat/rows-remaining-writes)
- Done: for a rows_store business these now work: B2B orders and goods received, till file sync, offline batch sales, eTIMS credit notes, stock counts, marketplace checkout pricing, order status, admin listing takedown and demo-data purge. Every save through the shared save function now says which rows it needs.
- Files: worker/index.ts, worker/modules/rowStore/salesStore.ts, worker/modules/warehouse/{blobStock,routes}.ts, src/components/BusinessApp.tsx, migrations/0120_row_store_barcode_and_credit_note_lookup.sql, tests.
- Still off: nothing sets rows_store.
- Open: screens and reports are not converted; existing data is not moved (that step must fill product_count, code_seq, name_key, barcode_key, prev_code_key, and the sale lookup columns); marketplace checkout has no rows-mode test; browser check NOT RUN; real D1 NOT RUN.

## Row storage, step 5: moving existing data (30 Dec 2026, branch feat/rows-move)
- Done: admin-only POST /api/admin/row-store {uid, action: check | move | undo}. Move and undo each run in one transaction and are refused if the business saved something meanwhile. Large inserts are split to stay under D1's value limit.
- Off: move is refused unless ROW_STORE_MOVES=on. Leave it unset until the screens read the row store.
- Files: worker/modules/rowStore/{move,salesStore}.ts, worker/index.ts, tests.
- Open: screens and reports not converted; undo is refused above about 1.9 MB; real D1 limits and timing NOT RUN.

## Button label wrapping (30 Dec 2026, branch fix/button-word-wrap)
- Cause: global button styles used overflow-wrap: anywhere and overrode whitespace-nowrap and min-w-* utilities, so squeezed labels split inside a word ("Sav/e").
- Fix: the defaults moved to the base layer, break between words only, and a button in a row keeps its longest word whole. Delete Account and the per-SKU Save stay on one line; the header username is cut with "…".
- Checked in a local dev run with a synthetic shop at 360px and 1280px: Delete Account, Save, Ctrl+K and About split before; none after. Mall and the 360px Summary screen were not reached.

## Row storage, step 6: screens and reports (30 Dec 2026, branch feat/rows-screens)
- Done: a rows_store business's screens now get products and sales through GET /api/business/rows. The device keeps a copy (IndexedDB), reads everything once and then only what changed; nothing is read when nothing changed. The copy is cleared on sign-out. Screens, reports and offline selling work from the full product list, as before. This replaces the earlier plan of loading product pages.
- Also fixed: saving profile settings would have removed a rows_store business's marketplace listings; Z report, ERP summary, SKU counts and limits read an empty list.
- Sales kept on a device and used by server reports: the latest 2000 lines, the same as the single record.
- Cost: each changed product or sale row now writes one extra index row.
- Files: migrations/0122_row_store_change_tracking.sql, worker/index.ts, worker/modules/rowStore/{move,salesStore}.ts, worker/modules/warehouse/blobStock.ts, worker/modules/entitlements/service.ts, src/lib/{rowSync,api,businessStore}.ts, tests.
- Open: ROW_STORE_MOVES still unset; browser and IndexedDB check NOT RUN (tests use the in-memory copy); real D1 NOT RUN; marketplace checkout has no rows-mode test.

## Iota assistant, first version (30 Dec 2026, branch feat/iota-assistant)
- Done: role-aware chat (Business, Household, Platform Admin) on a Gemini gateway in the Worker, help search, read-only lookups, confirm-first shopping-list action, D1 history, rate limits. Setup and limits: docs/maze/IOTA.md.
- Data access is off unless IOTA_DATA_ACCESS=on.
- Open: real Gemini call NOT RUN; real D1 NOT RUN.

## Iota: usage log and streaming (30 Dec 2026, branch feat/iota-streaming-logs)
- Done: per-call log without content (migration 0124), admin totals endpoint, answers streamed to the chat panel.
- Open: real Gemini stream NOT RUN; real Cloudflare streaming NOT RUN; no admin screen for usage.

## Iota controls and screens (30 Dec 2026, branch feat/iota-controls)
- Done: one permission rule for tools and actions, provider registry, history limits, action framework, token and spend limits (migration 0125), chat history and allowance views, admin Iota section.
- Checked with sample data at 360px and 1100px, light theme. Open: dark theme, real Gemini, real D1 NOT RUN.

## SIGNUP-3: staff contract end date (31 Dec 2026, branch feat/staff-contract-end)
- Done: optional end date in Shop Staff; staff save accepts and validates it; sign-in and live staff tokens are refused after the last day (East Africa Time); owners have none; nobody but the owner changes their own.
- Fixed: editing a staff member replaced the row, wiping company ID, password and lockout; a staff id from another business could overwrite that row.
- No migration (column exists since 0095). Real D1 and phone check NOT RUN.

## Company ID issuing: owner, HR, IT admin (31 Dec 2026, branch feat/it-admin-credentials)
- Owner decision: these three may issue company IDs and passwords. IT admin cannot issue for the owner or another IT admin, and cannot add, edit or remove staff.
- IT admin gets the Staff list (More tab) in sign-ins-only mode. Phone check NOT RUN.
## A-4: supervisor till approvals, server (31 Dec 2026, branch feat/till-approvals)
- POST /api/business/approvals/grant and GET/PUT /api/business/approvals/settings. Off by default. Enforced on: lowering or deleting a sale (line_void), credit notes, safe drops. Grants: company ID and password, not self, within role limit, one use, 5 minutes, one till; audited with both ids.
- Migration 0126 (approval_grants.amount_minor, approval_settings).
- NOT DONE: price override in checkout, receipt cancel and no-sale (no route), blind shift-close variance, screens (A-4ui). Do not switch on until A-4ui ships: tills cannot prompt yet.

## A-4ui: till approval screens (31 Dec 2026, branch feat/approval-screens)
- Approval prompt (supervisor company ID and password) opens on a refused sale change, credit note or safe drop, then retries once. Settings for the three actions are in Shop Staff (owner, admin, manager, HR).
- Fixed: a wrong password at company sign-in was treated as an expired session.
- Phone check NOT RUN. Blind shift close and price override not built.

## A-4: price override approval (31 Dec 2026, branch feat/price-override-approval)
- Online checkout below list price (shelf, promo, pack or variant price) can require a supervisor. Off by default.
- Offline sales synced later are not gated (the sale already happened). Receipt cancel and no-sale: no route exists. Shift variance was already restricted by till.variance_view.

## A-8: fair use limits (31 Dec 2026, branch feat/fairness-limits)
- Bulk product save: up to 5,000 per request, 20,000 per business per UTC day (requests of 50 or more are counted, one upsert each). Sales and payments are never limited. Uses the 0091 table; no migration.
- Report ranges were already capped. NOT DONE: owner usage card, request meter, v2 sync path (capped per push only).

## A-8: upload limit waiver (31 Dec 2026, branch feat/upload-limit-waiver)
- Platform admin can lift the 20,000 daily limit for an Enterprise business (Admin console, business override panel). Applies only while the plan is Enterprise. The 5,000 per-request cap stays.

## SIGNUP-2: owner unlock code (31 Dec 2026, branch feat/owner-unlock-code)
- A paused owner sign-in can be reopened with a six-digit code sent to the verified account email (15 minutes, one use, rate limited). Owner row only. No migration.
## Bulk import D1 reads (31 Dec 2026)
- Cause: vendor_listings_fts has listing_id UNINDEXED, and the save ran one DELETE by listing_id per product, each scanning the whole index.
- Done: one DELETE per save. Row store (off by default): sale/edit statements now look rows up by primary key or code index instead of walking the business's catalogue.
- Files: worker/index.ts, worker/modules/rowStore/salesStore.ts, tests/bulk-import-reads.test.ts.
- Open: real D1 rows-read NOT MEASURED. server.ts has no FTS table. A single product edit still scans the index once.

## biz_* consolidation, step 1: schema (1 Jan 2027, branch feat/biz-schema-step1)
- Done: biz_daily (per product per day, kept by triggers) and biz_stock_levels (locations other than main/default).
- Files: migrations/0127, 0128, tests/biz-daily-summary.test.ts.
- Open: nothing reads either table yet. Next: move product and stock modules to biz_*. Real D1 NOT RUN.

## biz_* consolidation, step 2a: warehouse product reads (1 Jan 2027, branch feat/biz-warehouse)
- Done: stock list, reorder rules, reservations and transfers find products in the product record or biz_products, not only vendor_skus. Main/default stock is listed from the product.
- Open: reserving or transferring out of main/default stock still checks vendor_stock_levels only; non-main levels not yet in biz_stock_levels. Both need the write paths moved together.

## biz_* consolidation, step 2b: main-location moves (1 Jan 2027, branch feat/biz-warehouse-moves)
- Done: for rows_store businesses, reservations and transfers use biz_products stock for main/default, changed in the same batch as the ledger. Goods in Transit (1320) is now in the chart template and topped up on older charts.
- Not done for non-rows_store businesses (they move to biz_* next). Stocktake is unchanged. Layer costing is not applied to main/default moves (product cost is used).
- Correction: vendor_stock_levels stays as the other-location stock table. biz_stock_levels (0128) duplicates it and is unused; dropping it needs approval.
- Found, open: etims routes JSON.parse the vendor_states payload, which fails on the compressed form.

## biz_* is the default (1 Jan 2027, branch feat/biz-default)
- Done: ROW_STORE_MOVES=on in wrangler.toml; a business still on the single record moves when its app next loads.
- Measured on local D1, one business, 5,000 products (rows read / written): import new 10,009 / 75,008; re-import unchanged 15,010 / 4; second sale 143 / 67; first sale 5,241 / 368; edit one product 5,023 / 22; app load 625 / 0; idle poll 4 / 0.
- Open: import writes are high (vendor_listings has 8 indexes); a product edit scans the whole FTS table; first-sale reads not traced. Production D1 NOT RUN.

## 2027-01-01 Listing writes and search-index reads (feat/listing-writes)

- Migration 0129 drops five `vendor_listings` indexes no query uses; their runtime `CREATE INDEX` lines are removed too.
- Search-index rows are keyed by a hash of `listing_id`, so saves no longer scan the whole index. Existing rows are rebuilt once, on the next product save (flag `migration:listings_fts_keyed_rowid_v1`).
- Measured on local D1, 5,000 products, rows read / written, before -> after: import new 20,013 / 75,008 -> 15,012 / 50,008; re-import 15,010 / 4 unchanged; edit one product 5,024 / 22 -> 22 / 16. Production: NOT RUN.
- Noted, not fixed: marketplace text filters scan all listings; `pricingAnalytics/routes.ts` updates `vendor_listings.updated_at`, a column I found no definition for.

## 2027-01-01 Browse, cold-start and import reads (feat/import-costs)

- Migration 0130: price index for marketplace browsing; the canonical index now skips listings with no canonical product.
- Schema checks look tables up with `pragma_table_info` instead of scanning `sqlite_master`.
- Imports join ids straight to the `biz_products` primary key.
- Price suggestions now update the marketplace price (the statement wrote a missing column and the error was swallowed).
- Measured on local D1, 5,000 products, rows read before -> after: marketplace page 10,312 -> 911; first request 3,223 -> 675; first sale 5,233 -> 60; import 15,012 -> 10,012. Rows written unchanged. Production: NOT RUN.
- Left: a browse filter that matches few listings still walks all of them; app load reads ~625, mostly plan tables.

## 2027-01-01 Reads at marketplace scale (feat/scale-reads)

- Migration 0131: category, county and county+category indexes on listings (+3 written rows per listing saved).
- Storefront reads newest listings in rowid order (last published or edited; a sale no longer moves a listing up).
- A search word matching over 2,000 listings walks the price order with LIKE instead of reading every match.
- Plan catalogue cached 60s per isolate.
- Measured on local D1, 80,000 listings, rows read before -> after: storefront 160,040 -> 411; search "item" 320,339 -> 2,948; county or category with no match 80,047 -> 5; repeat app load 625 -> 7.
- Open: z-report and ERP summary load every product (~22,000 reads at 20,000 products); town and business-type filters still walk listings; a 20,000-product upload writes ~260,000 rows, over the free plan's 100,000 a day.

## 2027-01-01 Report reads (feat/report-reads)

- ERP summary and the sales export no longer load the product list (neither uses it). Local D1, 20,000 products: ERP summary 22,947 -> 2,946 rows read on first open, 22,284 -> 2,283 after.
- `/api/business/reports/z-report` still loads every product for stock totals. No component calls it (`getShopZReport` is only defined in `src/lib/api.ts`).

## 2027-01-02 Sale reads, sale writes, town and wholesale filters (feat/filter-and-sale-writes)

- Sale lookups now name their partial index (`INDEXED BY`). SQLite was walking the `biz_sales` primary key, so each sale read the whole sales history. Local D1, 20,000 past sales: 40,196 -> 202 rows read.
- Listing stock updates no longer name `price` in SET, so a sale rewrites no listing index. Writes for a 10-line sale: 158 -> 138.
- Migration 0134: town index (+1 written row per listing saved) and a wholesale-only partial index. A town filter with no match reads 5 rows; wholesale-only reads 948 of 80,000 listings.
- Full test suite left to CI for this change.

## 2027-01-02 Bulk updates find rows by id (feat/bulk-update-reads)

- Changing earlier sales and posting a stock count walked every sale or product of the business. Both updates now pass the ids as an IN list; `tests/bulk-update-plans.test.ts` checks the query plans. Rows read not measured.

## A-6: ad edit window (2 Jan 2027, branch feat/ad-edit-window)
- A published ad's wording, media and audience can be changed for 45 minutes; budget, bid, schedule and status stay editable. Each such change keeps the previous version. Premium (ad_tier 'premium') stays open until premium_edit_until.
- No migration (columns exist since 0091). Campaigns published before this have no deadline and stay editable.
- NOT DONE: restore-a-version route, a way to buy premium, ad moderation (none exists), an edit screen (no UI calls the edit route).
