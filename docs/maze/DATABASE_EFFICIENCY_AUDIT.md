# MAZE DATABASE ENGINEERING — WP01
## Deliverable 2: Production Cloudflare D1 Efficiency Audit

- **Document ID**: `MAZE-WP01-DEA`
- **Status**: Complete (Audit Only — Zero Production Mutations or Code Edits)
- **Evidence Standard**: All counts, line numbers, SQL statements, and index definitions below are **`[MEASURED]`** directly from repository source files and an in-memory `node:sqlite` replay of `/migrations/0001..0085`. Production row counts and Cloudflare D1 Analytics billing figures cannot be queried from this workspace and are explicitly tagged `[UNKNOWN / TELEMETRY NEEDED]`.

---

## 1. Forensic Root-Cause Trace of Observed Production Telemetry

### 1.1 Telemetry Event A: Repeated `ALTER TABLE forecasts_v2 RENAME TO forecasts`
**Traced Source**: `worker/modules/_shared/v2SchemaBootstrap.ts:2715-2718`, invoked via `worker/modules/registry.ts:180` and `worker/modules/jobs/scheduled.ts:271`.

**Exact Execution Chain**:
1. `.github/workflows/deploy-cloudflare.yml` deploys Workers without running `wrangler d1 migrations apply maze-db --remote`. Consequently, production schema changes depend on `ensureV2Schema(env.DB)` at runtime.
2. `ensureV2Schema(env.DB)` (`v2SchemaBootstrap.ts:3497-3510`) relies only on an **isolate-local** `WeakSet` (`ensuredV2Dbs`) + `inflightV2Dbs` `WeakMap` — **there is no cross-isolate lock**. Every cold start across Cloudflare edge POPs or cron invocations checks `kv_store` key `schema:v2_erp_all_v23` (`line 3364`).
3. Whenever `V2_SCHEMA_KV_KEY` is bumped (e.g., when migration `0085` updated the key to `v23` and added the `hasAdWalletCbHash` check at `lines 3401, 3414-3416`) while production D1 has not yet recorded `schema:v2_erp_all_v23 = '1'` or has not applied `0085`, the fast-path guard (`lines 3377-3434`) evaluates `false` and enters `runV2Bootstrap` (`lines 3439-3495`).
4. `runV2Bootstrap` iterates **all 53 `V2_BOOTSTRAP_STEPS` (`2,198` candidate DDL/DML statements total)**:
   - Step `0068_analytics_forecast_granularity.sql` (`lines 2715-2718`) runs **unconditionally** inside a `batch` (even when `forecasts` already contains the `0068` columns):
     ```sql
     CREATE TABLE IF NOT EXISTS forecasts_v2 (...);
     INSERT OR IGNORE INTO forecasts_v2 (id, business_id, branch_id, entity_type, entity_id, granularity, horizon, forecast_date, p10, p50, p90, model_id, model_version, generated_at)
       SELECT id, business_id, branch_id, entity_type, entity_id, 'day', horizon, forecast_date, p10, p50, p90, model_id, model_version, generated_at FROM forecasts;
     DROP TABLE forecasts;
     ALTER TABLE forecasts_v2 RENAME TO forecasts;
     ```
5. **Why It Repeats & Data-Integrity Risk**:
   - **Concurrent Isolate Storm**: Multiple Worker isolates hitting `schema:v2_erp_all_v23` miss concurrently execute `runV2Bootstrap` simultaneously. One isolate executes `DROP TABLE forecasts` while another runs `INSERT INTO forecasts_v2 ... FROM forecasts` or `CREATE INDEX`, throwing an error **before** `kv_store` (`line 3485`) is written. Every subsequent `/api/v2/*` request and 5-minute cron tick repeats the entire `2,198`-statement replay until an isolate survives to `line 3489`!
   - **Silent Data Corruption Risk**: The `INSERT ... SELECT` copies `'day'` hardcoded as `granularity` and omits `selected_model`, `backtest_mape`, `backtest_wape`, and `stockout_days_corrected` (`0068` columns), silently resetting non-daily forecasts and erasing ML backtest telemetry on every replay.

---

### 1.2 Telemetry Event B: Large Repeated `UPDATE coa_accounts` Operations
**Traced Sources**:
1. **Primary Cause — `v2SchemaBootstrap.ts:633`** (backfill from `0028_coa_templates_hierarchy_roles.sql`):
   - Inside `runV2Bootstrap`, step index for `0028` executes an **unbounded, `WHERE`-less full-table `UPDATE` across every tenant's Chart of Accounts**:
     ```sql
     UPDATE coa_accounts SET normal_balance = CASE ..., level = CASE ..., parent_code = CASE ..., system_role = CASE ...
     ```
   - Every time `runV2Bootstrap` triggers (per uncached isolate race / schema bump / fresh DB), D1 rewrites **100% of `coa_accounts` rows across all businesses**, followed by `INSERT OR IGNORE INTO coa_system_roles ... SELECT ... FROM coa_accounts` (`line 637`).
2. **Secondary Cause — Per-Request COA Maintenance (`worker/modules/accounting/coa.ts` & `worker/index.ts:2504`)**:
   - `ensureCoaSchema` (`coa.ts:76-172`) runs 12 DDL statements on isolate miss if `schema:coa_v1` is absent; `loadBusinessCoaWithRoles` repairs missing system accounts / roles dynamically when business accounts are loaded without per-tenant/KV memoization.

---

### 1.3 Telemetry Event C: Complete 5-Minute Production Cron Trigger Path
**Trigger**: `wrangler.toml:40` (`crons = ["*/5 * * * *"]` → **288 executions/day**, **8,640/month**) → `worker/index.ts:4230-4237` → `runScheduledJobsBatch(env)` (`worker/modules/jobs/scheduled.ts:266-347`).

**Step-by-Step Execution & Verified Index Audit (`PRAGMA index_list` measured on migrated schema)**:

| Step | Source Location | SQL / Operation | Indexed? (`[MEASURED]`) | Production Impact |
|---|---|---|---|---|
| 1 | `scheduled.ts:271` | `await ensureV2Schema(env.DB)` | `kv_store` PK lookup (or `2,198` DDL/DML storm if `kv_store` misses) | 288 reads/day minimum; catastrophic DDL spike on schema bump/miss |
| 2 | `scheduled.ts:29-37` | `SELECT id, business_id, branch_id, next_run_date FROM recurring_journal_templates WHERE active = 1 AND next_run_date <= ? ORDER BY next_run_date ASC LIMIT 10` | **NO** — `idx_recurring_templates_due` is `(business_id, active, next_run_date)` | **Full table scan + temp sort every 5 min (288x/day)** |
| 3a | `scheduled.ts:61-75` (`00:00–04:59` EAT = **60 runs/night**) | `SELECT b.id, b.default_branch_id FROM businesses b WHERE b.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM jobs j ...)` | **NO** — `businesses` has zero index on `status` | **Full `businesses` scan + `jobs` anti-join 60x every night** |
| 3b | `scheduled.ts:98-113` (`00:00–04:59` EAT = **60 runs/night**) | `SELECT DISTINCT fa.business_id, fa.branch_id FROM fixed_assets fa WHERE fa.status IN ('ACTIVE','IMPAIRED') AND COALESCE(last_depreciated_ym,'') != ? AND NOT EXISTS (...)` | **NO** — `fixed_assets` indexes all lead with `business_id` | **Full `fixed_assets` scan 60x every night** |
| 4 | `scheduled.ts:136-153` | `SELECT ... FROM accounting_schedule_lines l JOIN accounting_schedules s ... WHERE l.status = 'PENDING' AND s.status = 'ACTIVE' AND l.release_date <= ?` | **Partial** — `idx_accounting_sched_lines_due(status, release_date, business_id)` exists | Index range scan on `(PENDING, <= today)` + join |
| 5 | `scheduled.ts:197-214` | `SELECT DISTINCT l.business_id, l.branch_id FROM re_leases l WHERE l.status = 'ACTIVE' AND l.start_date <= ? AND l.end_date >= ? AND l.billing_day <= ? AND COALESCE(l.last_billed_period_ym, '') != ? AND NOT EXISTS (...)` | **NO** — all 3 `re_leases` indexes lead with `business_id` | **Full `re_leases` scan every 5 min (288x/day)** |
| 6 | `monthlyBacktestJob.ts` (`scheduled.ts:241`) | Monthly model backtest enqueue check | Only runs in nightly/monthly window | Bounded (`[MEASURED]` via call path) |
| 7 | `alertJob.ts:610-644` (`scheduled.ts:248`) | `SELECT COUNT(*) AS cnt FROM price_alerts WHERE status = 'ACTIVE' LIMIT 1` → builds `INSERT OR IGNORE INTO jobs` (`price_alert_sweep:${hourBucket}`) | **NO** — `price_alerts` indexes lead with `owner_uid` or `canonical_id`, never `status` | **Full `price_alerts` scan every 5 min** (`COUNT(*)` ignores `LIMIT 1`!) + **11 redundant ignored `INSERT` writes/hour (264 wasted writes/day)** |
| 8 | `partnerAffiliate/jobs.ts:94-153` (`scheduled.ts:251`) | `SELECT ... FROM partners WHERE status = 'ACTIVE' AND feed_format IN ('CSV','JSON','XML') AND feed_url IS NOT NULL AND TRIM(feed_url) != '' ORDER BY COALESCE(last_feed_sync_at, '') ASC LIMIT 5` | **Partial** — `idx_partners_due_sync(status, feed_format, last_feed_sync_at)` exists, `COALESCE(...)` blocks index sort | Temp B-tree sort + repeated `INSERT OR IGNORE INTO jobs` every 5 min during sync bucket |
| 9 | `workflows/service.ts` (`scheduled.ts:277`) | `escalateDueWorkflowsD1` queries `workflow_instances WHERE status = 'PENDING_APPROVAL' AND escalation_due_at <= ?` | `idx_workflow_instances_due(status, escalation_due_at)` exists | Uses `SELECT *` + sequential N+1 lookup per due instance |
| 10 | `d1JobBus.ts:276-330` (`scheduled.ts:293`) | `SELECT * FROM jobs WHERE status IN ('pending','failed') AND next_run_at <= ? LIMIT 10` + loop of up to **10 sequential `UPDATE jobs`** | `idx_jobs_due(status, next_run_at)` exists | Up to **11 D1 round-trips** just to claim jobs; `enqueue` also executes 2 queries (`INSERT` + `SELECT *`) instead of `RETURNING` |

---

## 2. Prioritized Catalog of Read & Write Inefficiencies

### P0 — Critical / Immediate Cost & Stability Multipliers

| ID | Category | Location & Measured Evidence | Impact on D1 Consumption & Reliability |
|---|---|---|---|
| **E-01** | Write + Schema Storm | `v2SchemaBootstrap.ts:633, 2715-2718, 3361-3510`; `registry.ts:180`; `scheduled.ts:271` | Uncached/bumped `kv_store` triggers `2,198`-statement replay including `DROP/RENAME forecasts` and `WHERE`-less `UPDATE coa_accounts`; isolate races repeat storm and risk data loss. |
| **E-02** | Runtime DDL Proliferation | `worker/index.ts:2226` (`ensureExtendedTables`, 177 DDLs, called at `4292` + 10+ sub-routes) & 9 module `ensure*Schema` functions (4 with no `kv_store` guard & no `WeakSet`, 4 with `WeakSet` only) | Re-executes DDL statements on every isolate cold start across POPs (`businessHealth`, `cashFlow`, `risk`, `simulationLab`, `fraud`, `governance`, `inventoryScience`, `pricingAnalytics`). |
| **E-03** | Unindexed 5-Min Cron Scans & Redundant Writes | `scheduled.ts:29-259`, `alertJob.ts:614-643`, `partnerAffiliate/jobs.ts:98-150`, `d1JobBus.ts:292-328` | Missing leading indexes on `recurring_journal_templates`, `re_leases`, `price_alerts`, `businesses`, `fixed_assets` scan tables 288x/day (or 60x/night); `COUNT(*)` ignores `LIMIT 1`; hourly sweep writes ignored 11/12 ticks; 10 sequential `UPDATE jobs`. |
| **E-04** | Auth & RBAC Read Amplification (5–6 Queries/Req) | `worker/modules/_shared/guards.ts:14-650` (`requireBusiness`) & `worker/index.ts:1441` (`requireSession`) | Every `/api/v2/*` request queries `sessions JOIN users` + `businesses` + `branches` + `role_assignments JOIN role_permissions` + optional `shop_staff` + fallback `role_permissions` with **zero** cache; `requireSession` pulls `SELECT u.*` (incl. Argon2/PBKDF2 hashes and `vendor_profile`). |

### P1 — High-Impact Operational Hot-Path Bottlenecks

| ID | Category | Location & Measured Evidence | Impact |
|---|---|---|---|
| **E-05** | Monolithic `vendor_states` CAS Rewrites & Duplicate Reads on POS Sale | `worker/index.ts:8056-8955` (`POST /api/business/sales`) | Loads & decompresses full `vendor_states` JSON blob **twice** (`line 8093` pre-check + `line 1874` inside `mutateVendorStateEdge`), plus **third** read/write if OSCU enabled (`line 8783`). Runs `enforceRules` twice (`lines 8179, 8217`), checks `assertAccountingPeriodOpenEdge` twice (`lines 8267, 2595`), calls `ensureBusinessCoaSeededEdge` (`line 8820`), and calls `syncTouchedVendorListingsEdge`. |
| **E-06** | Unconditional `vendor_listings_fts` Rebuild on Stock-Only POS Delta | `worker/index.ts:2046, 2050-2090` | Even when a POS sale only decrements `units_remaining` (searchable FTS text `product, brand, category, specs, shop_name, county, town` is unchanged!), `syncVendorListingsFtsEdge` unconditionally runs `DELETE FROM vendor_listings_fts` + `INSERT INTO vendor_listings_fts` for every touched SKU. |
| **E-07** | Client Polling & Full-State Refetch Amplification | `src/components/BusinessApp.tsx:1758-1775, 1826-1844`, `worker/index.ts:6540-6770` | Business POS UI polls `/api/business/state` every **45s** + tab visibility (`>=10s`) + **15s** B2B order poll (`line 1843`). When `since` misses or state bumps, `GET /api/business/state` reads/decompresses full `vendor_states` blob + 6 parallel queries AND **executes a write** (`upsertVendorQuotaSnapshotEdge` at `line 6716`) on a `GET` request! |
| **E-08** | Unbatched Bulk Loops & Analytics N+1 | `worker/index.ts:6967-6993` (`POST /api/business/skus/bulk`), `worker/modules/analytics/aggregateJob.ts:418-551`, `worker/modules/businessSync/routes.ts:1699-1779` | `skus/bulk` loops sequential `await env.DB.prepare('UPDATE vendor_skus ...').run()` per SKU instead of `db.batch()`. `aggregateJob.ts` backfill & `businessSync` enqueue execute per-order/per-sale N+1 `SELECT * FROM vendor_sale_lines` / `commerce_order_lines` loops. |

### P2 — Medium-Impact Structural Read/Write Debt

| ID | Category | Location & Measured Evidence | Impact |
|---|---|---|---|
| **E-09** | `SELECT *` Over-Fetching | Across `worker/`: **1,345 occurrences** (`TenantRepository` at `guards.ts:932,939`, `d1JobBus.ts:116,148,175,294`, `alertJob.ts:430`, `businessSync/routes.ts:188,1021,1701`, etc.) | Reads wide `payload_json`, `items_gz`, password hashes, and unused columns, inflating D1 `rows_read` bytes, serialization, and memory. |
| **E-10** | Uncached Read-Path Default Seeding | `operationsCommon.ts:199-258` (`loadBusinessSwitches`), `workflows/service.ts:19-83`, `warranty/routes.ts:198`, `governance/enforce.ts`, ~30 `ensure*RulesSeeded`/`Coa` helpers | Each unmemoized module probes DB (or inserts defaults if missing) inside operational read/write requests instead of checking a cached tenant config or provisioning once at onboarding. |
| **E-11** | Repeated Lookups Inside Single Request | `worker/index.ts:8820` (`ensureBusinessCoaSeededEdge` re-queries `coa_accounts` + `coa_system_roles`), `worker/index.ts:8260-8267` (`getPolicies` + `loadVendorOverrideEdge` + `assertAccountingPeriodOpenEdge` duplicated inside `postBalancedJournalEdge:2595`), `businessSync/routes.ts:1572` loop | Multiplies identical D1 reads within one HTTP request. |
| **E-12** | Duplicate `kv_store` Polling & `vendor_states` Dual-Write Overhead | `worker/index.ts` `kvGet`/`kvBump`, `businessSync/routes.ts:1576-1626` | Using D1 `kv_store` for high-frequency rate limits/cache counters converts Edge traffic into D1 writes; `'dual'` mode decodes & rewrites entire `vendor_states` gzip blob on every normalized sync push. |

---

## 3. Enforceable Maze Database Efficiency Standards

Every optimization in WP02+ **MUST** obey these database engineering rules without compromising financial, inventory, or security invariants:

1. **Zero Runtime Schema DDL on Request/Cron Paths**: Schema evolution belongs exclusively to CI/CD (`wrangler d1 migrations apply`), verified by one lightweight `schema_migrations` / schema-version check on cold start only if needed — never 2,000-statement bootstraps or per-module `CREATE/ALTER` loops.
2. **Minimal-Column Projection (No `SELECT *` in Production Paths)**: Explicitly project required columns (especially excluding password hashes, encrypted blobs, and unused `*_json` payloads).
3. **Index-Backed Predicates for All Cron & Hot Queries**: Every scheduled scan (`WHERE status = ... AND next_run_at <= ?`) and hot API filter must have a leading composite index matching equality filters before range/sort columns. Never wrap indexed filter/order columns in functions (`COALESCE(...)`) or use `COUNT(*)` for existence checks (use `SELECT 1 ... LIMIT 1`).
4. **No Writes on `GET` Requests**: Read endpoints (`/api/business/state`, `/api/market/*`, dashboards) must never mutate `vendor_quota_snapshot`, `vendor_states`, or seed default rows unconditionally; seeding happens atomically at business creation/upgrade or via idempotent one-time backfill.
5. **No-Op & Delta-Aware Writes**:
   - Never run `UPDATE` without a strict `WHERE` predicate filtering only dirty/unmigrated rows.
   - Skip `vendor_listings_fts` delete/insert when only price/stock changed and indexed text columns (`product, brand, category, specs, shop_name, county, town`) are unchanged.
6. **Single-Batch Atomic Financial & Inventory Commits**:
   - POS sales, commerce checkout, inventory valuation/ledger, and balanced GL journal posting (`journal_entries` + `journal_lines` + `account_balances`) must commit in **one `env.DB.batch([...])` transaction** (within D1's batch limits) alongside their `sync_idempotency` / `vendor_sale_uuids` record.
   - Preserve `assertAccountingPeriodOpen`, double-entry minor-unit balance checks (`SUM(debit_minor) == SUM(credit_minor)`), immutable `audit_events` hash chaining, and `UNIQUE(business_id, idempotency_key)` guarantees unconditionally.
7. **Request-Scoped & Isolate-Safe Memoization (Never Stale for Security/Money)**:
   - Deduplicate identical intra-request reads (`policies`, `COA`, `accounting_periods`, `business_rules`) in a per-request context cache.
   - Cache static/low-churn tenant metadata (`coa_accounts`, `role_permissions`, `businesses`) only with explicit short TTL + version/invalidation key on mutation — **never** cache account balances, stock quantities, `sessions.expires`, revocation flags (`approved`, `active`, `status`), or payment attempt states across requests.
8. **Strict Idempotency & Single-Trip Job Claiming**:
   - Use `UPDATE ... WHERE id IN (SELECT id FROM jobs WHERE status IN ('pending','failed') AND next_run_at <= ? ORDER BY next_run_at ASC LIMIT ?) AND status IN ('pending','failed') RETURNING *` (or bounded atomic claim) + `INSERT ... RETURNING *` on enqueue.
   - Coarse-bucket cron idempotency checks (e.g., hourly `price_alert_sweep`, nightly `gl_integrity_check`) should skip enqueue work when the bucket already ran or let `INSERT OR IGNORE` run without redundant pre-scans.


---

## 4. 2026-12-19 Source Revalidation & Implementation Checkpoint

This section supersedes earlier findings where the current source has changed. The audit above remains historical evidence for the earlier baseline; do not treat every P0/P1 item as still open.

### 4.1 Findings verified as already remediated in current source

| Earlier finding | Current source evidence | Current assessment |
|---|---|---|
| E-01 / E-02: production runtime DDL replay and destructive forecast table rebuild | `verifyOrBootstrapV2Schema()` calls `verifyV2SchemaReady()`; strict environments throw `SchemaNotReadyError` when required schema objects are missing. Local/test bootstrap is the only path to `runV2BootstrapLocalTest()`. Forecast evolution uses `ensureForecastsSchemaSafe()` and explicitly avoids dropping/renaming the live table. `ensureExtendedTables()` follows the same strict verify/fail-closed pattern. | **Production DDL replay is no longer supported by these paths.** A cold-isolate V2 check currently performs 9 parallel metadata reads (one sentinel-table catalog query, one jobs-table definition query and seven `PRAGMA table_info` checks); the legacy extended-schema check similarly performs 9 (one catalog query plus eight column checks). These are source-counted checks, not measured latency. Local/test bootstrap code remains intentionally available. |
| E-03: missing indexes on recurring templates, active businesses, fixed assets, leases, price alerts and partner sync | Migration `0087_scheduled_jobs_and_cron_indexes.sql` defines `idx_recurring_templates_sched_due`, `idx_businesses_status_sched`, `idx_fixed_assets_dep_sched`, `idx_re_leases_rent_sched`, `idx_price_alerts_status_updated`, `idx_partners_sync_sched`, and `idx_jobs_running_lease`. | **Index definitions exist and CI migration checks pass.** Production application of every pending D1 migration was not independently confirmed during this source audit. |
| E-03: price-alert active scan uses `COUNT(*)` | Current `enqueuePeriodicPriceAlertEvalJobs()` uses `SELECT 1 ... LIMIT 1`; migration 0087 adds the supporting status index. A same-hour existing-sweep check prevents unnecessary duplicate inserts. | **Earlier COUNT(*) finding is stale.** Do not remove the idempotency pre-check without measuring read-versus-write cost and preserving idle-cron zero-write behaviour. |
| E-03: job claiming uses SELECT plus up to ten sequential updates | `D1JobBus.claimDueJobs()` recovers expired leases in one update, then claims due jobs with one guarded `UPDATE ... RETURNING *`. | **Claim N+1 is remediated in current source.** |
| E-08: analytics backfill and businessSync parent lookups are N+1 | `analytics/aggregateJob.ts` loads order and sale lines using bounded `IN` chunks of 50; `businessSync/routes.ts` loads missing sale/restock/B2B parents in bounded chunks of 50. Legacy SKU bulk sync batches normalized `vendor_skus` updates in chunks of 50. | **Earlier N+1 claims are stale for these paths.** Continue to review new code for regressions. |

### 4.2 Optimisations implemented in the current programme

| Area | Change | Verification |
|---|---|---|
| Workflow escalation | Two bounded set-based reads replace per-instance approval and step reads; workflow state, step events and hash-chained audit events commit in one atomic D1 batch. | PR #68 and #71 merged after full CI success. |
| Fraud alert ingestion | Existing fingerprint/branch lookups are resolved with bounded `IN` queries rather than one SELECT per alert. | PR #68 merged after full CI success. |
| Consolidated supplier-score recomputation | Four grouped aggregate reads replace up to 400 per-supplier aggregate reads for 100 suppliers; score snapshots are written through bounded D1 batches. The shared scoring engine and single-supplier transactional flows remain in place. | PR #70 merged after full CI success. |
| Supplier match aggregate index | Additive migration 0089 adds `(business_id, supplier_id)` index for the grouped three-way-match aggregate; `EXPLAIN QUERY PLAN` regression test added. | PR #73 merged after full CI success; production migration application remains unverified because the post-merge workflow used the Cloudflare Dashboard Git Integration handoff and skipped the Wrangler D1 migration step. |
| Item serial registration | Five bounded, tenant-explicit lookup groups replace up to 400 per-serial reads; global ID collision checks and per-record branch/SKU validation remain. | PR #74 merged after full CI success. |
| ABC allocation target validation | Four grouped tenant-scoped reads replace up to 50 sequential target lookups, preserving missing-resource and branch-validation semantics. | PR #75 merged after full CI success. |
| Events ERP offline check-in | One event lookup and one per-event-capped ticket query replace up to 11 sequential preflight reads. | PR #76 merged after full CI success. |
| Hardware quotations and stock reservations | Bulk SKU branch and stock lookups replace up to 80–100 per-line reads; duplicate-SKU demand is aggregated before availability checks. | PR #77 merged after full CI success. |
| Workflow escalation audit chain | One set-based tail query, sequential per-business SHA-256 link construction, and one atomic D1 batch containing workflow state, step-event and audit-chain writes; retries sequence uniqueness races. | PR #71 merged after full CI success. |

### 4.3 Remaining priority areas — not yet cleared

1. **Cold-isolate schema verification cost:** production schema checks are read-only, but sentinel table/column verification still issues metadata reads. Measure the exact query count and latency per isolate before reducing coverage.
2. **Auth/RBAC read amplification:** PR #126 adds a one-use, exact-Request authorization-to-handler context handoff. This removes the duplicate `requireBusiness` resolution when both route authorization and the handler verify the same request. Standalone calls and subsequent handler calls still resolve afresh; session, staff, tenant and branch state is never cached across requests. Remaining authentication reads are intentional security checks and require separate profiling before further reduction.
3. **Legacy POS state mutation path:** inspect duplicate `vendor_states` reads/decompression, repeated policy/period checks, normalized dual writes and FTS rebuild conditions. Any changes must preserve sale idempotency, stock consistency, eTIMS and balanced GL posting.
4. **Route-wide SQL review:** continue classifying each registered route by JOIN, grouped aggregate, bounded batch lookup, single-row indexed lookup or justified sequential dependency. Record query counts and bind limits; do not replace necessary sequential state transitions with unsafe concurrency.
5. **Production measurement:** repository tests and static query-count analysis do not establish live D1 latency or rows-read reduction. Production p50/p95, rows read/written, Worker CPU and cold-start metadata-query telemetry remain required before claiming measured runtime speedups.
6. **Stock reservation concurrency:** PR #77 and PR #132 aggregate duplicate SKU demand within one quotation/pick-list request. The current candidate adds database-level capacity triggers across normalized and hardware reservations, maps trigger conflicts to HTTP 409, batches reservation rows and counter updates into one bounded leading D1 batch, and changes warehouse counter updates to increments. Exact-head CI is pending; retain this item as open until the trigger/rollback tests and full CI pass.
7. **Shared inventory valuation issue/receipt path:** multi-line stock issues and receipts use the shared set-based valuation loader and ordered batch helpers. Current batch callers include hardware quotations, food recipe consumption, salon backbar consumption, commerce van loads/exchanges/returns, fulfillment dispatch/returns, manufacturing, warranty repair completion, equipment-rental checkout and home/kitchen assembly/disassembly. Warehouse transfer receive also batch-loads distinct destination SKU valuation states and applies repeated lines sequentially before one final state persistence per SKU (PR #129); fulfillment returns, home/kitchen component operations and commerce returns were subsequently migrated in PRs #144, #146 and #147. The loader reads distinct SKU valuation state in bounded 90-SKU chunks; repeated operations for a SKU are applied sequentially in memory, then persisted in bounded D1 batches. Single-item helpers remain for genuine one-SKU actions, not line loops. Preserve FIFO/FEFO, effective dates, lot/serial constraints and sequence ordering.

### 4.4 Measurement and safety rule

All query-count reductions in this programme are source-level round-trip reductions unless explicitly labelled as runtime measurements. No heavy caching is introduced. Use JOINs and grouped reads for relational access, bounded `IN` chunks for parent/child sets, and D1 batches for writes. Preserve tenant/branch predicates, financial transaction atomicity, idempotency and append-only audit-chain integrity.


### 4.5 Route-audit checkpoint — 2026-12-19

The following changes have since been merged into `main`. Query reductions are source-level unless explicitly stated otherwise; production latency and D1 rows-read measurements are still outstanding. The additional changes below have also now merged and passed their PR validation:

| Area | Verified change | Current status |
|---|---|---|
| Job batch enqueue API | `D1JobBus.enqueueBatch()` uses bounded D1 batches and consolidated idempotency lookups, preserving result order and duplicate semantics. Chunks are capped at 24 tuples to stay below 100 bind parameters, including the explicit tenant filter. | PR #79 merged after full CI. A current route-callsite search found no direct `enqueueBatch()` callers, so this is API hardening rather than a measured hot-route reduction. |
| Fleet offline ticket sync — UUID and seat | Existing ticket UUIDs are prefetched with one tenant-scoped `IN` query; active trip/seat pairs are prefetched in bounded 40-pair queries. | PR #80 and PR #84 merged after full CI. If either bulk prefetch fails, the original per-ticket lookup remains as a safe fallback. The active-seat unique index remains the concurrency guard. |
| Events ERP deferred-revenue preflight | Ticket-order and sponsor parent resources are validated with JOINs; schedule IDs are checked in bounded `IN` chunks rather than one schedule SELECT per row. | PR #81 merged after full CI. Journal posting remains unchanged. |
| Accounting schedule recognition | Next pending release date and completion state are derived inside the atomic schedule UPDATE after the current line is marked posted. Migration 0090 adds the supporting `(business_id, schedule_id, status, seq, release_date)` index. | PR #82 merged after full CI, including migration and query-plan checks. Production application of migration 0090 has not been independently confirmed. |
| Inventory landed-cost allocation | Distinct SKU valuation contexts are loaded with six set-based reads for the current 50-line allocation cap, rather than six reads per unique SKU. Per-SKU policy resolution, FIFO layers, effective standard costs, max sequence and legacy-stock fallback are preserved. | PR #83 merged after full CI. Regression tests verify the six-read plan and valuation state. |
| Commerce van loads and exchanges | PR #107 and #115 replace per-line stock valuation reads with ordered shared batch valuation; repeated SKUs consume one in-memory state sequentially. | Both merged after full CI success. |
| Food recipe and salon backbar consumption | PR #119 batches recipe ingredient and salon consumable valuation, preserving partial-consumption semantics and line-level records. | Merged after full CI success. |
| Warranty repair parts | PR #123 batches tracked repair-part valuation and SKU ownership checks while preserving strict insufficient-stock behavior and serial/lot association. | Merged after full CI success. |
| Home & Kitchen/Furniture production materials | PR #124 batches production stock lookups and valuation while retaining existing availability gates, fallback costs and WIP/COGS accounting. | Merged after full CI success. |
| Fleet offline trip metadata | PR #125 prefetches trip, vehicle, route, route-stop and driver records set-wise for each <=50-ticket batch, retaining fallback lookups and the per-route 50-stop cap. | Merged after full CI success. |
| Equipment-rental consumables | PR #127 batches distinct SKU/stock lookups and ordered valuation issues for checkout consumables, including SKU existence validation. | Merged after full CI success. |
| Authorization context handoff | PR #126 removes duplicate `requireBusiness` resolution between `authorizeRoute` and the first handler call using a one-use exact-Request handoff. No cross-request security cache is introduced. | Merged after full CI success; main validation passed. |
| Warehouse transfer receive | PR #129 replaces six valuation reads per received line with one shared set-based load for distinct destination SKUs, applies repeated-SKU receipts sequentially, and persists final valuation state once per SKU while retaining every line movement and journal. | Merged after full CI success; main validation passed. |
| Procurement line ownership checks | PR #130 batches tenant-scoped SKU validation across requisitions, PR-to-PO conversion, purchase orders, GRNs and reorder drafts; preferred-supplier branch checks are also batched. Original line-order error contracts are retained. | Merged after full CI success. |
| Partner-feed scheduled jobs | PR #131 replaces per-partner job idempotency SELECTs with one tenant-scoped composite lookup for the bounded cron window; per-partner fallback remains if the bulk read fails. | Merged after full CI success. |
| Fulfillment pick-list stock preflight | PR #132 batches stock-level reads for distinct SKUs and updates request-scoped availability sequentially, preventing duplicate lines in one pick list from reserving the same stock twice. PR #149 adds the D1 trigger guard for cross-request capacity races and atomic multi-line reservation behavior. | PR #132 and PR #149 merged after full CI success. |
| Budget department ownership | PR #133 batches department/branch checks across multi-line budget requests in 80-ID chunks and validates in original line order. | Merged after full CI success. |
| Warranty repair creation | PR #134 batches linked and line SKU branch validation in 80-ID chunks, retaining missing-SKU and branch error behavior. | Merged after full CI success. |
| Hardware BOQ parent validation | PR #135 batches dimensional SKU and preferred-supplier branch lookups during BOQ creation and batches SKU branch validation during BOQ-to-quotation conversion. | Merged after full CI success. |
| POS vendor-state snapshot reuse | PR #137 reuses the transaction's loaded vendor-state snapshot and preserves compare-and-swap persistence instead of re-reading/decompressing the same state. | Merged after full CI success. |
| Warehouse stocktake valuation | PR #138 batches stocktake valuation context while preserving ordered same-SKU state transitions and final persistence. | Merged after full CI success. |
| Fleet route/stop ownership | PR #140 batches tenant/branch-scoped route and stop ownership validation for multi-stop operations. | Merged after full CI success. |
| Offline journal duplicate checks | PR #141 batches bounded journal idempotency lookups for offline sync while retaining per-record error handling. | Merged after full CI success. |
| Fulfillment return valuation | PR #144 batches return SKU valuation context and retains ordered per-line valuation and return records. | Merged after full CI success. |
| Home & Kitchen component valuation | PR #146 batches component SKU valuation reads and preserves component consumption and WIP/COGS behavior. | Merged after full CI success. |
| Commerce sale and van-return valuation | PR #147 batches sale/return valuation reads while retaining sequential same-SKU transitions and existing return accounting. | Merged after full CI success. |
| Staff license and permission resolution | PR #148 batches staff entitlement/permission resolution for the bounded request set without weakening role checks. | Merged after full CI success. |
| Stock reservation concurrency | PR #149 moves capacity enforcement into atomic D1-side guards and protects multi-line reservations against concurrent over-allocation. | Merged after full CI success. |
| Accounting period lock reads | PR #150 batches shared period-lock reads across the bounded accounting operation while preserving closed-period rejection. | Merged after full CI success. |
| POS credit entitlement reads | PR #154 defers policy, vendor override and staff roster reads unless an unpaid credit sale actually requires entitlement evaluation. | Merged after exact-head and post-merge CI success. |
| Food daily-menu parent validation | PR #155 replaces per-line recipe/combo ownership reads with deduplicated, branch-scoped bulk queries and preserves first-invalid-item errors. | Merged after exact-head CI success. |
| ISP deferred-revenue posting | PR #157 shares COA, accounting-period and journal idempotency context across due schedule lines while preserving per-line journal and schedule update order. | Merged after exact-head and post-merge CI success. |
| Warehouse transfer and stocktake journal periods | PR #159 batches accounting-period reads for multi-journal transfer receipts and stocktake completion, retaining journal and valuation ordering. | Merged after exact-head CI success. |
| Fleet offline ticket journal context | PR #160 shares COA, period and journal-idempotency reads across the bounded offline ticket batch; per-ticket failures, seat conflicts and result order remain isolated. | Merged after exact-head CI; post-merge main CI and Worker dry run passed. Dashboard-side production rollout is not independently verified. |
| Manufacturing completion journal context | PR #162 shares COA, period and idempotency reads for production-completion and optional variance journals, preserving completion-before-variance order and all-or-nothing behavior. | Merged after exact-head full CI; post-merge main CI and Worker dry run passed. Dashboard-side production rollout is not independently verified. |
| Real-estate service-charge journal context | PR #164 batches per-unit service-charge journal context across one allocation while preserving per-unit invoice/journal IDs, allocation order and all-or-nothing behavior. | Merged after exact-head full CI and post-merge main validation passed; Cloudflare production build record confirmed for the latest main release. |
| POS governance rule reads | PR #165 shares the request-loaded business-rule snapshot across both POS sale governance evaluations, preserving separate evaluation and audit flows. | Merged after exact-head CI and post-merge validation. Cloudflare production build record confirmed. |
| Entitlement staff transitions | PR #166 replaces per-staff status UPDATE statements with tenant-scoped bounded grouped updates, retaining downgrade/restore states and existing audit/history behavior. | Merged after exact-head CI and post-merge validation. Cloudflare production build record confirmed. |
| Legacy admin import existence checks | PR #163 batches existing-user UID/username, household-ledger UID and market-price ID checks in the Worker admin import path, preserving sequential Upstash fetches and per-row writes. | Merged after exact-head full CI and post-merge main validation passed; Cloudflare production build record confirmed for the latest main release. |

### 4.6 Remaining high-priority work

1. **POS legacy state mutation path:** PR #137 now reuses the loaded vendor-state snapshot, and PR #154 removes unnecessary credit-entitlement reads from non-credit sales. Continue tracing remaining legacy state mutation, policy and accounting-period checks, normalized dual writes and FTS rebuild conditions. Preserve sale idempotency, stock consistency, eTIMS and balanced GL posting. The previously reported POS sale-completion error remains a separate functional issue and must be verified with a reproducible request and Worker logs before any speculative refactor.
2. **Stock reservation concurrency:** PR #77 and PR #132 aggregate duplicate SKU demand within one request; PR #149 adds the D1-side capacity guard for concurrent inserts/updates and atomic multi-line reservation behavior. Keep regression coverage for duplicate demand, stale concurrent writes, stable 409 responses and rollback semantics.
3. **Schema verification and cold-isolate metadata cost:** production schema checks are now read-only and fail closed, but still perform bounded catalog/PRAGMA reads per cold isolate. Measure query count and latency before reducing verification coverage or adding caches.
4. **Legacy admin import and entitlement reconciliation:** the Worker legacy admin import is now optimized by PR #163, with admin-only authorization unchanged and sequential Upstash fetches/per-row writes preserved. The current entitlement staff transition uses one bounded shop_staff read and batches staff updates plus audit/history writes; no per-staff database read loop was found.
5. **Route-wide semantic SQL review:** continue classifying handlers as JOIN, grouped aggregate, bounded `IN`, D1 batch or justified single-row lookup. Static loop scans are not proof of an N+1 defect; trace exact call paths and test query counts before changing them.
6. **Production measurements:** collect D1 rows-read/written, query counts, Worker CPU and p50/p95 latency for representative POS, inventory, sync and cron requests. Current improvements are source-level round-trip reductions, not measured live latency claims.
7. **Events ERP schedule posting:** retain independent journal posting per release line unless an all-or-nothing multi-line posting transaction is explicitly designed and proven safe. The next-pending-line read is already removed by PR #82.
8. **New N+1 regression prevention:** continue scanning all registered modules and direct Worker routes. The shared inventory batch APIs are now the preferred path for multi-line stock issues; retain the single-item helper only for truly single-resource actions. Do not parallelise state transitions for the same SKU.
### 4.7 Query-mode decision rules

- **JOIN:** relational parent/child reads where joins do not multiply one-to-many rows or change authorization semantics.
- **Grouped aggregate:** counts, sums, averages and supplier/analytics rollups.
- **Bounded `IN` queries:** batch parent/child lookup sets; use chunks of at most 80 IDs when extra tenant/branch bindings are present.
- **D1 `batch()`:** independent writes and atomic related writes; preserve per-record group boundaries and append-only audit ordering.
- **Sequential in-memory transitions:** same-SKU inventory valuation and journal sequencing where each result depends on the previous state.
- **Single-row indexed lookup:** genuinely single-resource actions and idempotency checks.
- **No default heavy caching:** prefer request-scoped reuse and set-based reads; do not trade away revocation, tenant or branch correctness for cross-request cache hits.

The route registry has been enumerated, and static loop/query pattern scans plus targeted source tracing have been applied to the major and high-volume module routes and the direct Worker route layer. This is not yet a semantic review or runtime query-plan audit of every handler. Remaining candidates must be traced to their exact call paths and validated with tests before being classified as confirmed N+1 defects.


### 4.8 Revalidation checkpoint — 2026-12-19

The latest targeted source review confirms the following classification:

- **Confirmed and merged:** POS conditional entitlement reads (#154), Food daily-menu parent validation (#155), ISP deferred-revenue journal context (#157), warehouse transfer/stocktake journal-period batching (#159), Fleet offline ticket journal-context batching (#160), manufacturing completion/variance journal batching (#162), Worker legacy-import existence checks (#163), Real Estate service-charge journal batching (#164), POS governance read reuse (#165), and grouped entitlement staff updates (#166). Exact-head CI and post-merge main validation passed for the latest changes. Cloudflare Workers Build records confirm production versions for the latest merged commits; these build records do not establish end-to-end live workflow correctness.
- **Intentional sequential checks:** scheduled-job execution-marker lookups remain per job. A bulk prefetch was evaluated and rejected because jobs are processed sequentially under a five-minute lease; an earlier slow handler can allow a later job's lease to expire, making a prefetched marker stale and risking duplicate side effects. The exploratory PR #158 was closed without merging.
- **Failure-only fallbacks:** partner-feed and fulfillment per-record lookups are retained only when their normal bulk read fails; they are not the steady-state query path.
- **Staff entitlement reconciliation:** the current downgrade/restore path reads at most 200 staff rows once, computes transitions in memory, then batches staff status and history writes; it is not an N+1 path.
- **Accounting period snapshots:** shared journal batches reuse one period snapshot per distinct period; the general journal batch helper loads periods in bounded IN chunks and falls back to per-period reads only if the bulk query fails. Warehouse transfer/stocktake actions use a single period read for their normal same-date journal groups.
- **Fleet offline sync:** journal context is shared across the bounded ticket batch, but each ticket's validation result is handled independently. A failed ticket's statements are discarded; successful tickets continue, and duplicate-seat conflict precedence and input result order are preserved.
- **Manufacturing completion:** completion and optional variance journals share one posting context and duplicate-key query; the completion journal remains before the variance journal, and either validation failure still aborts the whole completion action before writes.
- **Not claimed as production latency gains:** these are source-level round-trip reductions with regression coverage. Representative D1 rows-read/written, Worker CPU and p50/p95 measurements are still required.
- **Deployment boundary:** PR #166's post-merge Cloudflare Workers Build check completed successfully and recorded production version `2bbb4a45-e2ee-4557-908d-fd2cc0a5c6f9`. This confirms a production build/version record, not end-to-end POS or subscription workflow correctness.

The next review should focus on any remaining true multi-record journal-build loops and production query telemetry; Worker legacy-import and Real Estate service-charge batching are now merged with regression coverage. Retain per-record idempotency checks wherever their timing is part of a lease, concurrency or partial-failure guarantee. Do not classify fixed small numbers of independent reads or failure-only fallbacks as N+1 defects without evidence.

### 4.10 Latest POS and entitlement query reductions — 2026-12-19

- **PR #165:** the legacy POS sale request now loads business rules once and shares that immutable request-scoped snapshot across `pos_discount` and `pos_sale` governance evaluations. Evaluation, approval, metrics and audit flows remain separate; no cross-request cache was introduced.
- **PR #166:** subscription downgrade/recovery groups staff status updates by target state, tenant-scoped by `shop_uid`, in chunks of 80 IDs (81 bind parameters including tenant). The transition logic, audit/history writes and surrounding entitlement lifecycle remain intact. This reduces SQL statement count; the previous statements were already D1-batched, so it is not claimed as a D1 round-trip reduction.
- Both PRs passed exact-head CI and post-merge main validation. Cloudflare Workers Build records show successful production build versions; this is not a substitute for exercising live POS, subscription and recovery workflows.
- The previously reported POS sale-completion error remains a separate issue. PR #165 is a governance read reduction, not a proven fix for that functional failure.


### 4.11 Additional bounded-read eliminations — 2026-12-19

- **PR #173 — partner conversion reversals:** cancellation/return report imports now resolve the conversion inside the reversal operation using business, branch, partner and external-order predicates. The already-authorized partner record is reused instead of reloaded per reversal. Each conversion is still freshly read for reversal calculations, and journal reversals remain sequential. Missing conversions and repeated report imports retain their prior skip/idempotency/count semantics.
- **PR #178 — partner report accrual context:** partner rules, commission schedules, tax rules and recent partner clicks are prefetched once per report import when accrual rows exist, then reused across rows. Effective partner rules are still resolved against each row's own conversion date. Per-row conversion existence checks remain in place for concurrency/idempotency, and journal posting remains sequential.
- **PR #181 — workflow definition step ownership:** up to 10 submitted step IDs are checked in one bounded SQL statement instead of one SELECT per step. Same-business and foreign-business branches retain global ID-collision detection; duplicate step-number validation and write ordering are unchanged.
- **PR #183 — document-intelligence extraction list:** the bounded 50-row list now loads document R2 keys through one tenant-scoped LEFT JOIN instead of one document SELECT per extraction. Signing-secret resolution is request-scoped, document IDs are deduplicated, and signed URLs are generated concurrently. Per-document signing failures still omit only that image URL; single-document routes are unchanged.
- All four PRs passed exact-head full CI before merge. No schema migrations were added. The tenant-SQL baseline was reduced from 146 to 144 after removing the two resolved dynamic-query findings; the lint test remains enabled.
- **Measurement boundary:** these are tested source-level query-count/round-trip reductions, not measured production latency claims. Representative D1 rows-read/written, Worker CPU and p50/p95 telemetry are still needed. The remaining per-row conversion existence check and per-journal sequencing are retained intentionally for idempotency and accounting correctness.
- **Deployment boundary:** the post-merge GitHub deployment workflow passed its validation, readiness and deploy jobs, but the deploy job reported a Cloudflare Dashboard Git Integration handoff; its direct Wrangler deploy and D1 migration steps were skipped. This is not independent confirmation of a live Worker version or end-to-end application behaviour.


### 4.12 Marketplace, admin hydration, entitlement and partner-media reductions — 2026-12-19

- **PR #186 — multi-vendor marketplace checkout:** deduplicates checkout business IDs and prefetches eligible vendor user records and vendor-state payloads in bounded IN chunks (maximum 80 IDs per query). Checkout groups continue to be processed in their original order, and missing vendors retain the existing skip behaviour. This replaces two vendor-specific reads per group on the normal path; no cross-request cache is introduced.
- **PR #191 — admin deep-summary hydration:** replaces per-vendor vendor-state and staff reads for missing quota snapshots with one bounded vendor-state query and one grouped staff aggregate. Snapshot upserts are issued in bounded batches, with per-vendor fallback reads only when the relevant bulk read fails and per-statement fallback if a batch write fails.
- **PR #194 — legacy entitlement transitions:** replaces per-staff downgrade/restore UPDATE statements with tenant-scoped grouped updates in chunks of 80 IDs, while preserving pause-before-restore ordering, exact status values and per-person failure fallback. This reduces SQL statement count, not D1 round trips.
- **PR #195 — partner image canonical media:** prefetches existing same-business canonical media for the bounded image job in one query. Global canonical-ID uniqueness and foreign-business ownership checks remain intact; missing/foreign rows retain the guarded insert/re-read path, and bulk-read failure retains the original per-item lookup fallback.
- All four merged changes have query-count or behaviour regression coverage. Post-merge main CI and deployment workflows were triggered. Dashboard Git Integration handoff means the GitHub deployment job does not independently prove the live Worker version or application workflows.

### 4.13 Accounting idempotency safety correction — 2026-12-19

- **PR #189** initially shared the accounting-period read and prefetched journal-existence markers for a bounded fixed-asset depreciation batch.
- A subsequent concurrency review identified that journal-existence markers must be fresh immediately before each asset's journal write: a stale prefetch could miss a concurrent journal while journal insertion and account-balance updates are separate operations, risking a duplicate balance increment.
- The correction retains the request-scoped accounting-period guard but restores a fresh findExistingJournalId check for each sequential asset post. Per-asset fixed-asset updates and posting order are unchanged.
- **PR #206 (merged):** carries this correction on current main after exact-head full CI passed. The earlier PR #189 journal-prefetch behaviour is not the final design for fixed-asset depreciation.

### 4.14 Session-scope migration deployment gate — 2026-12-19

- **PR #156** merged migration 0094, adding `sessions.scope` with a default of `full` and the allowed values `full` and `signin`. Main validation completed successfully.
- The main deployment workflow initially selected the Cloudflare Dashboard Git Integration handoff. Its direct D1 migration-apply and Wrangler Worker deploy steps were skipped.
- **PR #209 gates only the GitHub Actions deployment workflow.** Cloudflare Workers Builds Git integration is a separate system and automatically deploys on pushes; a failed GitHub readiness job does not, by itself, prove that Cloudflare's independent build trigger is disabled. Production Git integration must be paused/disabled or separately configured to respect the migration gate until reconciliation is complete.
- Therefore the repository proves that migration 0094 is present and passes local migration validation, but it does **not** prove that production D1 has applied it. Production schema state remains unverified until the remote D1 migration ledger and the `sessions` table column are checked through Cloudflare.
- Do not treat sign-in-only session functionality as production-ready, and do not infer that a failed GitHub deployment workflow prevents an independent Cloudflare Git integration deployment.
- GitHub check-run records show successful Cloudflare Workers and Pages build checks for the PR #156 merge commit, the PR #209 merge commit, and the PR #205 merge commit. This confirms the separate Cloudflare integration is running independently of the GitHub Actions readiness job; it does not establish that D1 migration 0094 was applied or that the live workflows are correct.

### 4.15 Warehouse multi-period journal batches — 2026-12-19

- **PR #204 (merged):** `prepareValidatedJournalStatementsBatch` now loads distinct accounting periods in bounded tenant-scoped IN chunks of 80 rather than one SELECT per distinct period. The per-period lookup remains only as a failure-only fallback; journal preparation order and per-journal posting validation remain unchanged. A regression test covers three distinct periods with one normal-path read.

### 4.16 Latest validated merges and remaining release gate — 2026-12-19

- **PR #205 (merged):** School Bookshop course catalogue, school-order creation and fulfilment now share bounded, deduplicated lookups for stationery, ISBN and consignment references. Exact-head full CI passed after test-only fixture corrections; query-count assertions cover all three workflows.
- **PR #208 (merged):** legacy-session compatibility preserves full login if `sessions.scope` is absent and fails closed for sign-in-only login. This is a compatibility safeguard, not a replacement for migration 0094. Exact-head CI passed after covering both SQLite missing-column error forms.
- **PR #209 (merged after exact-head CI):** production Dashboard Git Integration fallback now requires explicit `PROD_MIGRATIONS_RECONCILED=true` attestation. The attestation must be set only after remote D1 migrations have actually been applied and verified; it does not itself apply or inspect remote migrations.


### 4.17 Sequential journal posting review — 2026-12-19

A further loop-focused review covered accounting close, CRM layaway completion, analytics, business sync, fulfilment, School Bookshop, fleet, partner media, commerce, inventory, warehouse, payroll, procurement, tax, governance, events, and supporting modules.

- **Accounting schedule releases (worker/modules/accountingClose/routes.ts):** up to 20 due schedule lines are loaded in one bounded query and the COA is loaded once. Each release still calls postJournal sequentially with its own journal idempotency key and schedule-line state updates. The per-journal duplicate-key and accounting-period checks remain fresh immediately before each journal write. Do not replace this with a stale marker prefetch or parallel journal posting; preserve retry and per-line failure isolation.
- **Legacy ERP journal backfill (worker/index.ts):** when a business has no journal history, up to 300 recent receipts are grouped by receipt and posted as separate sale/credit-note journals. Each journal retains a fresh duplicate/idempotency and period check, and failures are isolated per receipt. The loop is a one-time recovery/backfill path; combining it into one all-or-nothing batch would change partial-failure and retry behaviour.
- **CRM layaway completion (worker/modules/crmSales/routes.ts):** up to 50 held deposits are applied in order. One COA snapshot is reused, but each deposit retains its own journal, idempotency key, deposit update, and sequential commit. This is a deliberate multi-journal workflow, not an accidental per-row lookup loop. A bulk conversion would need to prove equivalent per-deposit retry, partial-failure, period-lock, and account-balance semantics before being considered.
- **Partner image synchronization:** the bounded image batch prefetches canonical media once. Per-image external fetch/R2 put and D1 status/pointer writes remain sequential so one image failure does not invalidate successful sibling items; foreign-business canonical ownership checks and insert/re-read collision handling remain.
- **Legacy pitch cleanup (worker/index.ts):** for each changed vendor state, the one-time/admin cleanup currently reads that owner's user row and rebuilds that vendor's public listings. Vendor-state mutation and listing rebuild are tenant-specific and sequential; the cleanup is gated to at most 500 rows unless explicitly forced and is not a normal hot-path route. The owner lookup is a low-frequency bounded maintenance read candidate for future bulk-prefetch work, but it was not changed without regression coverage for partial cleanup and listing rebuild ordering.
- **Measurement boundary:** this was targeted source tracing, not a full runtime query-plan audit. Retain query-count regression tests for each future batch refactor and preserve tenant/branch predicates, D1 bind limits, idempotency freshness, and failure isolation.


### 4.18 Fulfilment and Events ERP bulk-read completion — 2026-12-19

- **PR #213 (merged):** fulfilment pick-list, pack-list and delivery-note hydration now scopes child-table reads to the returned parent IDs in chunks of 80, rather than scanning business-wide child rows and filtering in memory. The regression test seeds 405 unrelated rows in each child table and verifies that valid parent rows are not crowded out. Response shape, tenant predicates and existing ordering are preserved.
- **PR #214 (merged):** Events ERP revenue recognition now collects ticket-order and sponsor schedule IDs and calls the accounting-schedule release loader once. Due-line reads use chunks of at most 80 schedule IDs and a `ROW_NUMBER() OVER (PARTITION BY schedule_id)` cap to preserve the prior maximum of 10 due lines per schedule. A 161-ID regression test verifies three queries and no more than 83 bound parameters per query. Sequential journal posting, fresh per-journal idempotency and accounting-period checks remain unchanged.
- **Systematic source pass:** reviewed all 97 TypeScript files under `worker/modules/` plus the legacy `worker/index.ts` hot paths for direct per-record database reads and async map/loop query patterns. No further normal-path N+1 database-read candidate was identified after these changes.
- **Retained by design:** bounded per-item read fallbacks in fulfilment, fleet, School Bookshop, warehouse and shared operations helpers run only when the corresponding bulk read fails. Sequential journal posts retain fresh duplicate/idempotency and period checks. R2 fetch/put and partner-media status updates retain per-item failure isolation. These are not normal-path N+1 reads.
- **Not included in this N+1 completion claim:** constant per-request auth/RBAC query fan-out, runtime schema-bootstrap/migration readiness, broader POS/blob architecture work, and the WP03–WP05 Turso, telemetry and query-budget roadmap. These are separate optimisation and deployment-readiness workstreams.
- **Validation:** both PRs passed exact-head full CI, including TypeScript, JavaScript/TypeScript tests, Python analytics tests, frontend build and Cloudflare Worker dry run. No schema migrations or API response changes were introduced by PRs #213 or #214.
- **Measurement/deployment boundary:** source and regression tests establish the query-shape changes, not measured production latency or D1 consumption improvements. Production deployment remains subject to the previously documented remote D1 migration reconciliation gate; these merges do not independently prove a live Worker deployment.
