# MAZE DATABASE ENGINEERING — WP01
## Deliverable 4: Database Performance Baseline & Benchmarks

- **Document ID**: `MAZE-WP01-DPB`
- **Status**: Complete (Audit Baseline — Zero Fabricated Production Metrics)
- **Metric Tagging Discipline**:
  - `[MEASURED]` — Directly observed from static code paths, SQL counts, or in-memory SQLite schema execution in this repository.
  - `[UNKNOWN / TELEMETRY NEEDED]` — Live production Cloudflare D1 `rows_read`, `rows_written`, row cardinalities, and p50/p95 latencies (no production D1 analytics telemetry is accessible inside this workspace).
  - `[TARGET]` — Proposed post-remediation query-count and efficiency budgets to be enforced in Turso/D1 tests and production telemetry.

---

## 1. Current Operation-by-Operation Measured Cost Breakdown

### 1.1 Authentication & Tenant Authorization (`requireSession` / `requireBusiness`)
| Path | Current `[MEASURED]` SQL Calls | Breakdown | `[TARGET]` Budget |
|---|---|---|---|
| **Legacy `/api/*` (`requireSession` at `worker/index.ts:1431-1450`)** | **1 query** (+ 0–1 optional `shop_staff` check at `2485`) | `SELECT u.* FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ?` (fetches `hash`, `salt`, `vendor_profile` unnecessarily) | **1 minimal-column query** (project only needed columns; short-TTL edge/isolate cache for `vendor_profile` static fields if desired, never caching `expires`/revocation) |
| **v2 `/api/v2/*` (`requireBusiness` at `worker/modules/_shared/guards.ts:499-720`)** | **5 to 6 queries on EVERY request** | (1) `sessions JOIN users` → (2–5) `Promise.all([businesses, branches, role_assignments LEFT JOIN role_permissions, shop_staff?])` → (6) fallback `role_permissions` if legacy | **1–2 queries** on warm cache (combine `businesses + branches` or cache static `role_permissions` & active `branches` with mutation invalidation; always verify `sessions.expires` & `businesses.status`/`staff.active` fresh) |

---

### 1.2 Completed POS Sale (`POST /api/business/sales`, `worker/index.ts:8056-8955`)
Trace of a standard single-or-multi-line POS receipt (excluding optional eTIMS OSCU transmit & affiliate redemption):

| Step | `[MEASURED]` Operation | Reads | Writes | Target Optimization |
|---|---|---|---|---|
| 1 | `ensureExtendedTables` (`4292`) | 0–2 (`kv_store`) | 0 (177 DDLs on miss) | Remove from runtime request path (**0**) |
| 2 | `requireSession` + `assertNotReadOnlyStaffEdge` (`8057-8058`) | 1–2 | 0 | Combine / minimize projection (**1 read**) |
| 3 | Pre-check `loadVendorState` (`8093`) | **1 full blob** | 0 | Eliminate duplicate read; check `vendor_sale_uuids` index or single CAS read |
| 4 | `enforceRules` (`pos_discount` if >0 + `pos_sale`) (`8179, 8217`) | **2–4** (`business_rules` queried twice!) | 0 (or approval write) | Load `business_rules` once per request (**1 read**) |
| 5 | `nextEtimsInvcNoEdge` (`8258`, if auto-fiscalize) | 0 | 1 (`INSERT..ON CONFLICT RETURNING`) | Keep atomic counter |
| 6 | Policies, overrides, staff (`8260-8264`) + `assertAccountingPeriodOpenEdge` (`8267`) | **4** (`kv_store`, `vendor_subscription_overrides`, `shop_staff`, `accounting_periods`) | 0 | Skip `policies/overrides/staff` unless `credit` sale; memoize period open check |
| 7 | `mutateVendorStateEdge` (`8269` → `1874-1906`) | **1+ full blob** (up to 5 on CAS retry) | **1+ full blob** | Move normalized POS writes off `vendor_states` CAS blob in WP03+ |
| 8 | `vendor_sale_uuids` (`8735`) + `appendAuditEventD1` (`8743`) | 1 (`audit_events` tail hash) | 2 | Fold into single atomic `db.batch()` |
| 9 | Optional OSCU `mutateVendorStateEdge` (`8783`) | **1 full blob** | **1 full blob** | Update `etims_queue` row only, not full `vendor_states` blob |
| 10 | `syncTouchedVendorListingsEdge` + `syncVendorListingsFtsEdge` + `kvBump` (`8814`) | 0 | **1–3+ batches** (`vendor_listings` + unconditional `DELETE+INSERT vendor_listings_fts` + `kv_store`) | Skip `vendor_listings_fts` delete/insert when text unchanged! |
| 11 | `ensureBusinessCoaSeededEdge` (`8820`) + `postBalancedJournalEdge` (`8832`) | **3–4** (`users`, `coa_accounts`, `coa_system_roles`, `journal_entries`, `accounting_periods` AGAIN!) | **1 batch** (1 header + N `journal_lines` + N `account_balances` upserts) | Deduplicate `accounting_periods` + cache COA; fold GL statements into sale `db.batch()` |
| 12 | Optional loyalty (`8875`) + `pos_audit_events` (`8907`) | 1–2 | 1–2 batches | Batch where applicable |
| **TOTAL** | **Measured per POS sale** | **14–19+ queries** (incl. 2–3 full `vendor_states` blob decompressions) | **7–12+ separate round-trips** (12–25+ row writes) | **`[TARGET]`**: **<= 5 reads**, **1–2 atomic batches** (**<= 12 row writes** for a 3-line sale) |

---

### 1.3 Inventory / SKU Bulk Update (`POST /api/business/skus/bulk`, `worker/index.ts:6880-6997`)
- **`[MEASURED]`**:
  - `requireSession` + `assertNotReadOnlyStaffEdge` (1–2 reads).
  - `mutateVendorStateEdge` (1 full blob read + 1 full blob write).
  - Sequential loop over every `touchedId` (`lines 6967-6993`): **$N$ sequential `await env.DB.prepare('UPDATE vendor_skus ...').run()` calls**! For 50 SKUs, that is **50 separate D1 write round-trips**.
  - `upsertVendorQuotaSnapshotEdge` (1 write) + `syncTouchedVendorListingsEdge` (chunks of 50 `vendor_listings` writes + `2*N` `vendor_listings_fts` delete+insert + `kvBump`).
- **`[TARGET]`**: Replace sequential `vendor_skus` loop with chunked `env.DB.batch()`, skip FTS writes for unchanged SKU metadata/stock-only updates, **<= 4 reads**, **<= 2 batches** per 50-SKU update.

---

### 1.4 Accounting Journal Posting (`postJournal` / `buildPostingD1Statements`, `worker/modules/accounting/posting.ts`)
- **`[MEASURED]`**:
  - `ensureBusinessCoa` → `loadBusinessCoaWithRoles` (`2–3` reads: `users.vendor_profile`, `coa_accounts`, `coa_system_roles`, plus `ensureCoaSchema` on cold start).
  - Idempotency check (`journal_entries` + `sync_idempotency` lookup) + `assertAccountingPeriodOpen` (`accounting_periods` lookup).
  - **Single atomic `db.batch()`**: `1` `INSERT journal_entries` + `L` `INSERT journal_lines` + `L` `INSERT ... ON CONFLICT DO UPDATE account_balances` + `1` `sync_idempotency` upsert = **$2L + 2$ row writes** for an $L$-line journal.
- **`[TARGET]`**: Keep `$2L + 2$` atomic batch writes intact (accounting invariant); reduce pre-posting reads from `4–6` down to **`1–2` reads** via COA & period memoization.

---

### 1.5 Invoice / Commerce Order (`POST /api/v2/commerce/orders` & `worker/modules/commerce/routes.ts`)
- **`[MEASURED]`**:
  - `ensureV2Schema` (`1` `kv_store` read, or `2,198` DDL/DML on miss).
  - `requireBusiness` (`5–6` reads).
  - Idempotency check + customer/SKU stock/pricing validation + `engine_feature_switches` (`1–4` reads).
  - Atomic batch writing order header, $L$ order lines, stock movements/lot deductions, customer balance, GL journal batch (`2L + 2` writes), and enqueueing `analytics_aggregate` job (`2` queries in `D1JobBus.enqueue`).
- **`[TARGET]`**: **<= 6 reads** (including auth), **1–2 atomic batches** (`jobs` enqueue folded into order `db.batch()`).

---

### 1.6 5-Minute Production Cron Trigger (`runScheduledJobsBatch`, `worker/modules/jobs/scheduled.ts`)
- **`[MEASURED]`** per 5-minute run (288 runs/day):
  - **Every 5 min (always)**: `ensureV2Schema` (`1` read, or `2,198` on miss) + `recurring_journal_templates` **full scan** + `accounting_schedule_lines` scan + `re_leases` **full scan** + `price_alerts` **full `COUNT(*)` scan** + `partners` scan/sort + `workflow_instances` scan + `jobs` claim (`1` SELECT + up to `10` sequential UPDATEs).
  - **Additives 00:00–04:59 EAT (60 runs/night)**: `businesses` **full scan** + `fixed_assets` **full scan** + `monthlyBacktestJob` check.
  - **Wasted Writes**: `enqueuePeriodicPriceAlertEvalJobs` emits `INSERT OR IGNORE INTO jobs` (`price_alert_sweep:${hourBucket}`) **every 5 minutes** whenever >=1 active alert exists (**11 of 12 runs/hour are no-op duplicate writes**).
- **`[TARGET]`**:
  - Zero full-table scans (`rows_read` proportional strictly to due rows, **<= 20 rows read** when queue is idle).
  - **0 writes** when no jobs are due/created (`kv_store` or indexed due-check suppresses duplicate `price_alert_sweep` / nightly checks).
  - Single-query or batched `claimDueJobs` (**1 round-trip** for claiming up to 10 jobs).
  - **<= 15 queries total** on an idle 5-min cron tick.

---

## 2. Proposed Production & CI Performance Targets

> Note: Production D1 baseline metrics (`rows_read`, `rows_written`, p95 latency) are currently `[UNKNOWN / TELEMETRY NEEDED]` because live production Worker logs/D1 Analytics are external to the repository. Targets below establish enforceable ceilings for WP02+ validation.

| Metric | Current `[MEASURED]` / `[UNKNOWN]` | `[TARGET]` Post-WP02/WP03 | Verification Method |
|---|---|---|---|
| **Reads per completed POS sale** | `[MEASURED]`: 14–19+ SQL reads (incl. 2–3 full `vendor_states` blobs) | **`<= 5` SQL queries**; **`<= 100` rows read** (3-line sale) | Turso/D1 adapter query counter in `pos-sale-completion.test.ts` |
| **Writes per completed POS sale** | `[MEASURED]`: 7–12 separate write calls; 12–25+ row writes + full blob + FTS rebuild | **`<= 2` batches**; **`<= 15` row writes** (3-line sale, 0 FTS writes on stock delta) | Turso/D1 adapter write counter |
| **Reads per bulk SKU update (50 SKUs)** | `[MEASURED]`: 1 full blob + 50 sequential loops | **`<= 4` queries** | Adapter query counter |
| **Writes per bulk SKU update (50 SKUs)** | `[MEASURED]`: 50 individual `UPDATE`s + blob + listing chunks + 100 FTS ops | **`<= 3` batches** (chunked `db.batch()`, FTS only for text/publish changes) | Adapter write counter |
| **Queries per v2 Auth (`requireBusiness`)** | `[MEASURED]`: **5–6 D1 queries** on every request | **`<= 2` D1 queries** warm / **`<= 3`** cold | Auth benchmark test |
| **Queries per legacy Auth (`requireSession`)** | `[MEASURED]`: 1 `SELECT u.*` | **1 minimal-column query** (excl. hashes & unused blobs) | Auth benchmark test |
| **Reads/Writes per Invoice (`commerce`)** | `[MEASURED]`: 9–12+ reads, 2–3 write batches | **`<= 6` reads**, **`<= 2` atomic batches** | Commerce benchmark test |
| **Writes per GL Journal Posting** | `[MEASURED]`: `2L + 2` writes in 1 `batch()`, 4–6 pre-reads | **`1–2` pre-reads**, **`2L + 2` writes in 1 `batch()`** (invariant) | Accounting benchmark test |
| **Idle 5-Min Cron Consumption** | `[MEASURED]`: 7+ table scans (5 full scans), up to 11 claim calls, wasted hourly sweep writes | **`0` full scans**, **`0` writes when idle**, **`<= 12` SQL calls** | Cron benchmark on 10k-row Turso DB |
| **Duplicate Scheduled-Job Execution** | Protected by `job_executions` (`INSERT OR IGNORE`) | **`0` duplicate side effects** & **`<= 1` enqueue attempt per bucket** | Idempotency stress test |
| **Query & Transaction Latency (p95)** | `[UNKNOWN / TELEMETRY NEEDED]` | `[TARGET]`: Auth `< 15ms`, POS Sale `< 60ms`, Cron idle `< 40ms` (D1 regional); Track regression % in Turso CI | Worker timing instrumentation + Turso scale suite |
| **Cache Hit Rate (`/api/policies`, `/api/pricing`, static RBAC/COA)** | `[UNKNOWN / TELEMETRY NEEDED]` | `[TARGET]`: Edge public cache `>= 90%`; isolate COA/RBAC metadata cache `>= 85%` | Structured cache hit/miss counters |

---

## 3. Instrumentation Blueprint (Zero-UI-Noise Observability)

To close the `[UNKNOWN / TELEMETRY NEEDED]` gap cleanly in WP02 without exposing telemetry or status widgets in the UI:
1. **D1 Wrapper / Query Observer (`worker/modules/_shared/dbTelemetry.ts`)**: Optionally wrap `env.DB` per request/cron when `ENABLE_DB_TELEMETRY` / sampling is active to aggregate D1's built-in `meta.rows_read`, `meta.rows_written`, `meta.duration`, query count, and batch count per route template (`POST /api/business/sales`, `scheduled:cron`).
2. **Structured Worker Logs (Cloudflare Workers Logpush / `console.log` JSON)**: Emit one compact summary JSON event per sampled request / every cron run (`route`, `queries`, `batches`, `rows_read`, `rows_written`, `db_ms`, `slowest_sql_tag`) — zero PII, zero UI output.
3. **CI Query-Budget Assertions**: Wire the exact same telemetry hook into `TursoD1Adapter` / `SqliteD1Adapter` so CI fails if a PR regresses POS sale query count, introduces a `SELECT *`, or triggers an `EXPLAIN QUERY PLAN` `SCAN TABLE` on cron queries.

---

## 4. Synthetic Dataset & Workload Scenarios for Turso Heavy Integration Tests

| Dataset Profile | Scale Parameters (Synthetic Data Only) | Simulated Workloads |
|---|---|---|
| **Profile A: Small Kenyan Duka** | 100 businesses × 1 branch × 150 SKUs × 30 days sales (~50 sales/day/biz = 150k sale lines) | Baseline POS checkout, `GET /api/business/state`, M-Pesa STK/C2B callback contention |
| **Profile B: Multi-Branch Supermarket** | 10 businesses × 5 branches × 2,500 SKUs × 90 days sales (~400 sales/day/branch = 1.8M lines), 20 cashiers/biz | Concurrent multi-cashier `POST /api/business/sales` CAS stress, eTIMS queue bursts, shift Z-reports, GL trial balance |
| **Profile C: B2B Wholesaler & Marketplace** | 25 wholesalers × 1,000 SKUs, `vendor_listings` + `vendor_listings_fts` = 50,000 rows, 500 `partners`, 2,000 `re_leases`, 5,000 `price_alerts` | `/api/catalog/search`, `/api/market/prices`, `/api/consumer/basket-optimize`, bulk 500-SKU price updates, 5-min cron benchmark |
| **Profile D: Nightly & Festive Peak Spike** | 500 active businesses, 10,000 `fixed_assets`, 1,000 `recurring_journal_templates`, 500 queued `jobs` | `00:05 EAT` nightly cron window burst, `aggregateJob` catch-up backfill, concurrent `claimDueJobs` across overlapping cron invocations |


---

## 5. WP03 Synthetic Scale Benchmark — Initial CI Harness

The isolated wp03-scale-benchmark.test.ts suite seeds deterministic synthetic records into the ephemeral local sqld service after applying the complete migration set:

| Record type | Synthetic count |
|---|---:|
| Synthetic business tenant IDs | 100 |
| vendor_skus | 15,000 |
| vendor_sales | 3,000 |
| vendor_sale_lines | 9,000 |
| **Total operational rows** | **27,000** |

The measured tenant workload is intentionally narrow and enforceable:
- Read up to 100 SKU revision rows for one business.
- Read 10 sale IDs for that business, then fetch their 30 sale lines.
- Assert exactly **3 SQL reads**, zero writes during the measured section, and zero SELECT * statements.
- Assert the SKU and sale-line plans use idx_vendor_skus_biz_rev and idx_vendor_sale_lines_sale.
- Print seed duration, measured read duration, query count and returned-row count as CI diagnostics.

**Scope limitation:** this is the first deterministic synthetic scale smoke benchmark, not completion of every proposed WP01 Profile A–D workload. Its latency values are CI-runner diagnostics, not production D1 p95 measurements or hard latency SLOs. Additional cron, concurrency, marketplace/FTS and accounting workload profiles remain separate follow-up coverage. All data is generated in the disposable local sqld service; no hosted Turso credentials or production D1 access are used.
