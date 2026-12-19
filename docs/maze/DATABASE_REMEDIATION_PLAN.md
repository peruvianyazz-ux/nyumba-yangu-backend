# MAZE DATABASE ENGINEERING — WP01
## Deliverable 5: Sequenced Database Remediation Plan (WP02 – WP05)

- **Document ID**: `MAZE-WP01-DRP`
- **Status**: Approved for phased execution; WP03 implementation in progress
- **Strategic Rule**: Cloudflare D1 (`maze-db`) remains the sole production database. Turso is introduced exclusively for isolated development, automated testing, integration testing, and load/stress testing.

---

## 1. Non-Negotiable Invariants Protected Across Every Phase

No remediation step may weaken or defer consistency for:
1. **Payment Integrity**: Atomic terminal-state transitions (`pos_stk_attempts`, `pos_card_attempts`, `subscription_payments`, `mpesa_payments`) + single-claim `mpesa_c2b_pool` checks (`docs/SECURITY_REQUIREMENTS_BASELINE.md` SR-04).
2. **Double-Entry Accounting Correctness**: Minor-unit balance (`SUM(debit_minor) == SUM(credit_minor)`), `assertAccountingPeriodOpen`, immutable `audit_events` hash chaining & SQLite triggers, `account_balances` consistency with `journal_lines`.
3. **Inventory Consistency**: Synchronous stock decrements/checks inside the sale/order transaction (`vendor_skus` / `vendor_stock_levels` / `inventory_movements`).
4. **Tenant & Branch Isolation & RBAC**: Strict `business_id` + `branch_id` scoping (`TenantRepository`, `requireBusiness`), never caching expired sessions, revoked staff (`active = 0`), or `businesses.status != 'ACTIVE'`.
5. **Transactional Atomicity**: Multi-statement financial/inventory writes remain inside single `env.DB.batch()` transactions with `sync_idempotency` / `vendor_sale_uuids` keys.

---

## 2. Sequenced Engineering Roadmap

### Phase WP02 — Stop Production D1 Bleeding (Schema Bootstrap, Cron Indexes & Hot-Loop Fixes)
*Goal: Eliminate runtime `forecasts` drop/rename, full-table `coa_accounts` updates, runtime DDL storms, and 5-minute cron table scans.*

1. **Eliminate Runtime DDL Execution in Production (`P0`)**:
   - **Files**: `.github/workflows/deploy-cloudflare.yml`, `worker/modules/_shared/v2SchemaBootstrap.ts`, `worker/modules/registry.ts`, `worker/modules/jobs/scheduled.ts`, `worker/index.ts` (`ensureExtendedTables` at `2226, 4292`), plus 9 module `ensure*Schema` files (`accounting/coa.ts`, `fraud/routes.ts`, `governance/enforce.ts`, `inventoryScience/routes.ts`, `pricingAnalytics/routes.ts`, `businessHealth/routes.ts`, `cashFlow/routes.ts`, `risk/routes.ts`, `simulationLab/routes.ts`).
   - **Changes**:
     - Add explicit `wrangler d1 migrations apply maze-db --remote` gate prior to Worker deploy in `deploy-cloudflare.yml` (when `wrangler_cli` mode is active, or dedicated migration step before release).
     - Remove `0028` full-table `UPDATE coa_accounts` (`v2SchemaBootstrap.ts:633`) and `0068` unconditional `CREATE/DROP/ALTER TABLE forecasts_v2 RENAME TO forecasts` (`v2SchemaBootstrap.ts:2715-2718`) from runtime request/cron code paths. Move any remaining legacy reconciliation to a dedicated one-off CLI/admin backfill script guarded by targeted `WHERE` filters (e.g., `WHERE normal_balance IS NULL OR level IS NULL`).
     - Replace per-request `ensureV2Schema` / `ensureExtendedTables` / module `ensure*Schema` calls with a **single read-only cold-start schema version check** (skipped in production once `schema_migrations` / `kv_store` version matches; optional auto-bootstrap retained **only** for ephemeral test/local D1 instances where `ENVIRONMENT IN ('local','test')`).
   - **Rollback**: Re-enable feature flag `ALLOW_RUNTIME_SCHEMA_BOOTSTRAP=1` if an emergency un-migrated edge case arises (excluding destructive `forecasts` drop/rename and unbounded `coa_accounts` updates).

2. **Add Missing Composite Indexes for 5-Minute Cron & Auth (`P0`)**:
   - **Files**: New migration `0086_cron_and_hotpath_indexes.sql` (+ `scripts/check-migrations.ts` validation).
   - **Changes**:
     ```sql
     CREATE INDEX IF NOT EXISTS idx_recurring_templates_sched ON recurring_journal_templates (active, next_run_date, business_id);
     CREATE INDEX IF NOT EXISTS idx_businesses_status_id ON businesses (status, id);
     CREATE INDEX IF NOT EXISTS idx_fixed_assets_sched ON fixed_assets (status, last_depreciated_ym, business_id);
     CREATE INDEX IF NOT EXISTS idx_re_leases_sched ON re_leases (status, last_billed_period_ym, billing_day, start_date, end_date, business_id);
     CREATE INDEX IF NOT EXISTS idx_price_alerts_status_updated ON price_alerts (status, updated_at DESC);
     CREATE INDEX IF NOT EXISTS idx_partners_active_sync ON partners (status, feed_format, last_feed_sync_at);
     ```
   - **Cron Query Fixes**:
     - `priceIntelligence/alertJob.ts:615`: Replace `SELECT COUNT(*) AS cnt FROM price_alerts WHERE status = 'ACTIVE' LIMIT 1` with `SELECT 1 AS found FROM price_alerts WHERE status = 'ACTIVE' LIMIT 1`, AND gate hourly sweep enqueue behind a `kv_store` / `jobs` bucket check or time check (`minute < 5`) so it does not emit 11 wasted `INSERT OR IGNORE` writes per hour.
     - `partnerAffiliate/jobs.ts:106`: Align `ORDER BY` with `idx_partners_active_sync` (`ORDER BY last_feed_sync_at ASC`) so SQLite avoids temp sorting (NULLs sort first natively in SQLite `ASC`).
     - `jobs/d1JobBus.ts:276-330`: Replace `SELECT *` + 10 sequential `UPDATE`s in `claimDueJobs` with a single atomic `UPDATE jobs ... WHERE id IN (SELECT id FROM jobs WHERE status IN ('pending','failed') AND next_run_at <= ? ORDER BY next_run_at ASC LIMIT ?) AND status IN ('pending','failed') RETURNING ...`; update `enqueue` (`lines 91-125`) to use `INSERT ... ON CONFLICT DO NOTHING RETURNING ...` avoiding the second `SELECT` on new inserts.
   - **Verification**: Run `EXPLAIN QUERY PLAN` in CI against all cron queries asserting zero `SCAN` on `recurring_journal_templates`, `businesses`, `fixed_assets`, `re_leases`, `price_alerts`, `jobs`, `workflow_instances`.

3. **Batch Bulk Loops & Remove Unnecessary FTS / `GET` Writes (`P1`)**:
   - **Files**: `worker/index.ts` (`POST /api/business/skus/bulk`, `syncVendorListingsFtsEdge`, `GET /api/business/state`), `worker/modules/analytics/aggregateJob.ts`, `worker/modules/businessSync/routes.ts`.
   - **Changes**:
     - Batch `UPDATE vendor_skus` in `POST /api/business/skus/bulk` (`lines 6967-6993`) using chunked `env.DB.batch()`.
     - Add `includeText?: boolean` (false on POS sale/restock stock-only deltas) to `syncTouchedVendorListingsEdge` (`line 2046`) so `syncVendorListingsFtsEdge` skips `DELETE+INSERT` on `vendor_listings_fts` when product text didn't change.
     - Remove `upsertVendorQuotaSnapshotEdge` (`line 6716`) from `GET /api/business/state`; update quota snapshots only on SKU/staff/subscription mutations.
     - Replace N+1 `lines` queries in `aggregateJob.ts:418-551` and `businessSync/routes.ts:1699-1779` with `IN (...)` batched line fetches (`<= 50` IDs per batch) or pass in-memory line arrays already validated during the push.

---

### Phase WP03 — Turso Testing Provider Integration & CI Parity Suite
*Goal: Establish Turso/libSQL isolated dev/CI/load-test infrastructure while keeping D1 compatibility verified.*

1. **Install `@libsql/client` as `devDependency` & Build Shared Adapter**:
   - **Files**: `package.json` (`devDependencies`), new `tests/helpers/testDb.ts` (`TursoD1Adapter` + unified `SqliteD1Adapter`), `tests/helpers/d1ParityAssertions.ts`, refactor 45+ `/tests/*.test.ts` to remove duplicated `createSqliteD1Adapter`.
   - **Changes**: Implement strict `D1Database` semantics (`batch(..., "write")`, `undefined` bind rejection, `meta.changes`/`last_row_id`, query/read/write/batch counters).
2. **Environment Isolation & Guardrails**:
   - **Files**: `scripts/check-env.ts`, `.env.example`, new `scripts/turso-test-setup.ts`.
   - **Changes**: Add fail-closed checks preventing Turso test scripts from reading production D1 IDs/URLs and preventing `/worker/` or `/src/` from importing `@libsql/client`.
3. **CI Workflows & Synthetic Benchmark Suite**:
   - **Files**: `.github/workflows/stabilisation-validation.yml`, `.github/workflows/deploy-cloudflare.yml`, new `.github/workflows/turso-scale-tests.yml` (nightly / manual).
   - **Changes**:
     - Add Tier 2 (`sqld` local container running Turso parity, FTS5, and CAS concurrency tests) + Tier 3 (`wrangler d1 migrations apply --local` + `EXPLAIN QUERY PLAN` guard) to PR/main CI.
     - Build synthetic Kenyan retail/wholesale dataset generator (Profiles A–D) for Tier 4 Turso scale benchmarks.

---

### Phase WP04 — Auth Caching, POS Sale Consolidation & Query Optimization
*Goal: Cut per-request reads by 60–75% on auth and POS checkout while preserving strict security and accounting invariants.*

1. **Optimize Auth & RBAC (`requireSession` & `requireBusiness`) (`P0`)**:
   - **Files**: `worker/index.ts:1431-1450`, `worker/modules/_shared/guards.ts:290-720`.
   - **Changes**:
     - Eliminate `SELECT u.*` in `requireSession`; project explicit non-secret columns.
     - Combine `businesses` + `branches` or cache immutable/low-churn `role_permissions` & active `branch` metadata in isolate memory with short TTL (e.g., 30s) + explicit invalidation version token on branch/role edits, while **always** validating `sessions.expires`, `users.approved/pending`, `businesses.status`, and `shop_staff.active` fresh in D1.
2. **Consolidate `POST /api/business/sales` & Decouple `vendor_states` Blob (`P1`)**:
   - **Files**: `worker/index.ts:8056-8955`, `worker/modules/businessSync/routes.ts`.
   - **Changes**:
     - Deduplicate `loadVendorState`, `enforceRules` (single `business_rules` query for both `pos_discount` + `pos_sale`), `assertAccountingPeriodOpenEdge`, and `coa_accounts` lookups inside `POST /api/business/sales`.
     - Atomically combine `vendor_sale_uuids`, `audit_events`, balanced GL statements (`buildPostingD1Statements`), and `pos_audit_events` into minimal `env.DB.batch()` calls.
     - Advance normalized migration (`state_mode = 'normalized'`) for active businesses so `POST /api/business/sales` and `businessSync` stop decompressing and rewriting the monolithic `vendor_states` blob on every sale, and reduce client POS polling (`BusinessApp.tsx:1763, 1843`) using lightweight delta ETags / `vendor:rev` checks.
3. **Eliminate `SELECT *` & Memoize Read-Only Tenant Rules (`P2`)**:
   - **Files**: `worker/modules/_shared/guards.ts` (`TenantRepository`), `worker/modules/jobs/d1JobBus.ts`, `worker/modules/_shared/operationsCommon.ts`, `worker/modules/accounting/coa.ts`.
   - **Changes**: Replace `SELECT *` across top 20 hot routes with explicit column lists; shift default `engine_feature_switches`, `workflow_definitions`, and `COA` seeding to business creation / explicit setup instead of probing on every operational call.

---

### Phase WP05 — Production Observability & Continuous Regression Gates
*Goal: Establish live D1 consumption visibility and prevent future N+1/scan regressions.*

1. **Telemetry Wrapper (`worker/modules/_shared/dbTelemetry.ts`)**: Sample and log structured D1 metrics (`rows_read`, `rows_written`, `queries`, `batches`, `db_ms` per route/cron) to Cloudflare Logs without modifying UI components.
2. **CI Query-Budget Gate**: Enforce target read/write/batch assertions (`DATABASE_PERFORMANCE_BASELINE.md` Section 2) in automated tests on every PR.

---

## 3. Acceptance Criteria Before Proceeding & After Each Phase

| Phase | Pre-Implementation Gate | Post-Implementation Acceptance Criteria |
|---|---|---|
| **WP02** | User approval of WP01 audit; verify prod D1 migration ledger status (`wrangler d1 migrations list maze-db --remote`) | Zero `forecasts_v2` renames or `WHERE`-less `coa_accounts` updates in Worker code; `EXPLAIN QUERY PLAN` shows 0 `SCAN` on cron tables; all 86+ migrations & existing tests pass; bulk SKU & FTS stock-delta write reductions verified in tests |
| **WP03** | WP02 green | `@libsql/client` isolated strictly to dev/test; 0 duplicated `createSqliteD1Adapter` copies; Tier 2 Turso (`sqld`) + Tier 3 `wrangler d1 --local` gates green in CI; guard tests prove prod D1 ID/URL rejected by Turso runner |
| **WP04** | WP03 green & baseline benchmarks captured on Turso | POS sale `<= 5` reads / `<= 2` batches; `requireBusiness` `<= 2–3` queries; zero regressions on auth/RBAC, payment idempotency, stock accuracy, or double-entry GL trial balance across concurrency stress tests |
| **WP05** | WP04 green | Structured D1 telemetry active on Worker routes & cron; CI fails automatically on query-budget or table-scan regressions |

---

## 4. Execution checkpoint — 2026-12-19

The user has authorized continuation into WP03. The production architecture remains Cloudflare Workers + D1; Turso/libSQL is restricted to isolated development, automated tests, integration tests and synthetic load testing.

- **WP03 adapter/isolation foundation:** the pinned `@libsql/client`, shared SQLite/Turso D1 adapter, and fail-closed test-environment boundary checks are already present.
- **Local Cloudflare D1 migration gate (PRs #216 and #221, merged):** main validation and deployment validation apply migrations using an isolated `wrangler d1 --local` database, then assert Wrangler reports no pending migrations against the repository's full migration inventory. The check is strictly local and does not attest production D1.
- **Turso/libSQL parity (PR #217, merged):** a disposable `sqld` CI service applies the ordered migration set and exercises FTS5, atomic batch rollback and compare-and-swap contention. The workflow runs on pull requests, main pushes, nightly schedule and manual dispatch.
- **Shared test adapter consolidation:** PRs #218, #219 and #220 are merged, alongside the three test migrations in PR #217. Sixteen identical inline test adapters now use the shared helper. Only mechanically identical shims are replaced in small batches; custom query-log fixtures and specialized adapters are retained until their semantics are separately reviewed.
- **Query-plan regression gate (PR #225, merged):** adds eight hot-path `EXPLAIN QUERY PLAN` checks to the isolated local D1 validation and deployment-validation workflows. The checks passed against Wrangler's local Cloudflare D1 engine.
- **Remaining WP03 work:** finish the shared-adapter migration and add the isolated synthetic scale dataset/benchmark suite. WP03 must not be marked complete until those acceptance criteria pass.
- **Production release boundary:** local migration tests do not attest production D1. The Cloudflare deployment readiness gate still blocks deployment until the Cloudflare API token is configured and remote D1 migrations are actually reconciled and attested.

