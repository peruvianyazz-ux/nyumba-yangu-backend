# MAZE DATABASE ENGINEERING — WP01
## Deliverable 1: Database Architecture Audit

- **Document ID**: `MAZE-WP01-DAA`
- **Status**: Complete (Audit Only — Zero Code/Config/Schema Mutations)
- **Primary Production Database**: Cloudflare D1 (`DB` binding → `maze-db`, `database_id = "05123ace-cc87-4b64-864a-cb6286bdc55b"`)
- **Governance Note**: The prompt references `docs/maze/RULES.md`, which does not exist in this repository (`[MEASURED]` via directory listing of `/docs/`). This audit follows the enforceable engineering and security baselines found in `docs/BACKEND_POLICY.md` and `docs/SECURITY_REQUIREMENTS_BASELINE.md`.

---

## 1. Strategic Architecture Baseline (Non-Negotiable)

Per `docs/BACKEND_POLICY.md` and WP01 strategic requirements:
1. **Cloudflare D1 (`maze-db`)** is Maze's sole authoritative production database across launch, post-launch, and Cloudflare paid plans.
2. **Turso (libSQL)** is scoped strictly to isolated development, automated testing, integration testing, load testing, and stress testing. No production migration to Turso is planned, and zero live customer, business, payment, inventory, or accounting records may ever be stored in Turso.
3. **Legacy Node Backend (`server.ts` / `server/storage.ts`)** is frozen (`docs/BACKEND_POLICY.md:4`); `/api/v2/*` returns `501` in Express.

---

## 2. Database Bindings, Connections, Clients & Providers

| Layer / Component | Source Path | Provider / Binding | Role & Runtime Scope | Isolation Status |
|---|---|---|---|---|
| **Production Edge Worker (D1)** | `wrangler.toml:11-14`, `worker/index.ts` | `env.DB` (`D1Database`, `maze-db`, `05123ace-cc87-4b64-864a-cb6286bdc55b`) | Primary relational store, `kv_store`, `vendor_states` compressed ledger, FTS5 search, `jobs` queue, accounting GL, POS, eTIMS, M-Pesa | Authoritative production (`ENVIRONMENT = "production"`) |
| **Edge Object Storage (R2)** | `wrangler.toml:19-21`, `worker/modules/storage/service.ts` | `env.VAULT_R2` (`R2Bucket`, optional, currently commented out in `wrangler.toml`) | Tenant-scoped encrypted files, E2EE vault attachments, canonical media; falls back to D1 inline blobs (`encrypted_files`, `canonical_media`) when unbound | Optional; D1 absorbs inline payloads if R2 omitted |
| **Edge HTTP Response Cache** | `worker/index.ts:4295-4313` | `caches.default` (Cloudflare Cache API) | Caches public read routes (`/api/policies` 120s, `/api/pricing` 60s, `/api/releases` 300s, `/api/catalog/search`, `/api/routes`) | POP-local volatile HTTP cache |
| **Staging & Preview Workers** | `wrangler.toml:45-69`, `scripts/check-env.ts:204-242` | `[env.staging]`, `[env.preview]` | Intentionally declare **zero** D1/R2/Firebase bindings and `crons = []` until dedicated non-prod resources are provisioned | Fails closed if prod IDs leak (`scripts/check-env.ts:225-240`) |
| **Legacy Transitional Node API** | `server.ts`, `api/index.ts`, `server/storage.ts` | `RedisKvClient` (Upstash REST) / `LocalKvClient` | Frozen legacy household sync & transitional dev server (`npm run dev`); returns `501` on `/api/v2/*` | Not used in Cloudflare production (`wrangler.toml` runs `worker/index.ts`) |
| **Python Forecasting Client** | `analytics/maze_analytics/client.py:1-173` | `urllib` HTTP client (`MazeAnalyticsClient`) | Pulls `/api/v2/analytics/aggregates` & `/calendar-rules` and pushes `/api/v2/analytics/forecasts/ingest` using `X-Analytics-Key` | Never touches D1 directly; HTTP-only API consumer |
| **Automated Test Harness** | `tests/*.test.ts` (46 files), `tests/helpers/sqliteMigrations.ts` | Node built-in `node:sqlite` (`DatabaseSync(':memory:')`) | 45+ inline `createSqliteD1Adapter` shims wrap synchronous `DatabaseSync` to emulate async `D1Database` | In-memory per-test; no Turso/libSQL client yet |

---

## 3. Schema, Migrations & Database Object Inventory

All figures below are **`[MEASURED]`** by executing all repository migrations sequentially inside `node:sqlite` (`:memory:`) and parsing `sqlite_master` + `PRAGMA` outputs:

| Metric | Measured Value | Source / Details |
|---|---|---|
| Migration SQL files | **86 files** (`0001_init.sql` .. `0085_payment_callback_security.sql`) | `/migrations/` (`0011` has two files: `0011_c2b_pool_and_zreport.sql` and `0011_promotions_buffers_connector.sql`, explicitly whitelisted in `scripts/check-migrations.ts:33-48`) |
| Clean apply on SQLite | **0 errors** (`FAILED_MIGRATIONS = []`) | Verified across all 86 files (with FTS5 shadow rewrite fallback when FTS5 unavailable) |
| Base tables | **609 tables** (614 total `table` entries incl. 5 FTS5 shadow tables) | `sqlite_master WHERE type = 'table'` |
| Secondary & auto indexes | **846 indexes** | `sqlite_master WHERE type = 'index'` |
| Triggers | **4 triggers** | `trg_audit_events_no_delete`, `trg_audit_events_no_update`, `trg_inv_policy_audit_no_delete`, `trg_inv_policy_audit_no_update` |
| SQL Views | **0 views** | `sqlite_master WHERE type = 'view'` |
| Virtual Tables (FTS5) | **1 FTS5 table** | `vendor_listings_fts` (8 columns: `listing_id, product, brand, specs, shop_name, category, county, town`) |
| Foreign Key Constraints | **0 foreign keys** | `PRAGMA foreign_key_list` across all 609 tables = 0 |
| `WITHOUT ROWID` tables | **0 tables** | None defined in migrations |
| Runtime DDL in Worker | **2,198 candidate statements** in `v2SchemaBootstrap.ts` + **177** in `ensureExtendedTables` + **8** module `ensure*Schema` functions | Re-runs at runtime because CI deploys Workers without `wrangler d1 migrations apply` |

### 3.1 Migration Governance & Runtime DDL Drift
- **Deployment Gap**: `.github/workflows/deploy-cloudflare.yml:217-229` deploys via `wrangler@4 deploy --env=""` (or Dashboard Git Integration) **without running `wrangler d1 migrations apply maze-db --remote`**. Only local dev (`package.json:18` `migrate:local`) and CI validation (`package.json:19` `check:migrations`) touch `/migrations/*.sql`.
- **Consequence — Dual Schema Truth**: Engineers duplicated DDL inside TypeScript runtime helpers:
  1. `worker/modules/_shared/v2SchemaBootstrap.ts`: `ensureV2Schema(env.DB)` (`3,510` lines; generated by `scripts/generate-v2-schema-bootstrap.ts` from `0019..0085` plus `CORE_BASE_DDL_STATEMENTS`). Invoked on **every `/api/v2/*` request** except `/api/v2/health` (`worker/modules/registry.ts:179-181`) and **every 5-minute cron execution** (`worker/modules/jobs/scheduled.ts:271`).
  2. `worker/index.ts:2226-2458`: `ensureExtendedTables(env.DB)` executes up to **36 `CREATE TABLE`**, **85 `ALTER TABLE`**, **56 `CREATE INDEX`** statements (`177` total DDL ops) when `kv_store` keys `schema:extended_v15` / `schema:extended_ledger_v1` miss, called globally on legacy `/api/*` dispatch (`worker/index.ts:4292`) and redundantly inside sub-handlers (`5750`, `5943`, `6017`, `6133`, `8907`, `10212`, etc.).
  3. **9 Module-Local `ensure*Schema` Functions** across `worker/modules/`:
     - `kv_store` + `WeakSet`: `accounting/coa.ts:76` (`ensureCoaSchema`, 12 DDLs).
     - `WeakSet` only (re-runs DDLs on every Worker isolate cold start): `fraud/routes.ts:82`, `governance/enforce.ts:54`, `inventoryScience/routes.ts:137`, `pricingAnalytics/routes.ts:65`.
     - Single module boolean `let schemaEnsured = false` (broken in multi-DB tests and resets on every isolate cold start): `businessHealth/routes.ts:77`, `cashFlow/routes.ts:184`, `risk/routes.ts:118`, `simulationLab/routes.ts:132`.

---

## 4. Data Access Patterns, Abstractions & Transaction Architecture

Static analysis across all 91 `.ts` files in `/worker/` (`[MEASURED]`):
- **`.prepare(...)` call sites**: **4,047**
- **`SELECT *` occurrences**: **1,345**
- **`.batch(...)` call sites**: **46**
- **Direct `env.DB.prepare()` vs Repository Abstraction**:
  - `TenantRepository` (`worker/modules/_shared/guards.ts:889-972`) enforces `business_id` / `branch_id` scoping on `findScopedById` / `requireScopedById`, but uses `SELECT *` (`lines 932, 939`) and covers only single-row ID lookups.
  - Most domain services (`worker/index.ts`, `commerce/routes.ts`, `businessSync/routes.ts`, `accounting/posting.ts`, `analytics/aggregateJob.ts`, vertical ERP modules) issue direct raw SQL via `db.prepare(...)`.
  - `D1JobBus` (`worker/modules/jobs/d1JobBus.ts:56-411`) encapsulates `jobs` and `job_executions` persistence.

### 4.1 Dual Ledger Architecture (`vendor_states` Blob vs Normalized Tables)
Maze currently bridges two persistence models (`worker/index.ts`, `worker/modules/businessSync/routes.ts`):
1. **Compressed JSON CAS Blob (`vendor_states`)**: Stores per-business `VendorStateDoc` (`skus`, `sales`, `restocks`, `b2b_restock_orders`, `incoming_b2b_orders`, `dispatches`, `etims_config`, `etims_queue`, `mpesa_c2b_pool`, `pos_stk_attempts`, `pos_card_attempts`, `shifts`, `shift_movements`, `pos_audit_events`, etc.) as gzip/base64 JSON (`encodeZ` / `decodeZ`) guarded by optimistic CAS (`UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?`, up to 5 retries in `mutateVendorStateEdge` at `worker/index.ts:1868-1909`).
2. **Normalized ERP & Operational Tables**: `vendor_skus`, `vendor_stock_levels`, `vendor_sales`, `vendor_sale_lines`, `vendor_restocks`, `vendor_restock_lines`, `journal_entries`, `journal_lines`, `account_balances`, `inventory_movements`, `inventory_lots`, `ar_customers`, `ap_suppliers`, etc.
3. **Sync Engine (`worker/modules/businessSync/routes.ts`)**: Supports `'dual'` mode (`lines 1576-1626`: decodes, mutates, re-encodes the entire `vendor_states` blob on every normalized push) or `'normalized'` mode (`lines 1628-1642`: CAS-bumps `sync_rev`), followed by batched normalized upserts (`line 1674`), financial journal posting (`line 1676`), and analytics job enqueueing (`lines 1699-1779`).

### 4.2 Transaction Handling & Batching
- Cloudflare D1 does not support multi-request `BEGIN` / `COMMIT` transactions over the Workers binding. Atomicity is achieved exclusively via **`env.DB.batch([...])`**, which executes all statements in a single implicit SQLite transaction (`posting.ts:62-77`, `d1JobBus.ts:42-54`).
- **Chunking Risk**: Helpers like `executeD1Batches` (`posting.ts:59-77`, max 100) and `runBatches` (`operationsCommon.ts:166-178`, `d1JobBus.ts:19-54`, max 50) split batches larger than chunk size across separate transactions. Any operation exceeding one chunk loses all-or-nothing atomicity across chunk boundaries unless keyed for idempotent retry.
- **Unbatched Multi-Step Sequences**: Core routes such as `POST /api/business/sales` (`worker/index.ts:8056-8956`) perform CAS mutation on `vendor_states`, then separate async writes to `vendor_sale_uuids`, `audit_events`, optional second CAS write for OSCU eTIMS (`line 8783`), `vendor_listings` + `vendor_listings_fts`, `journal_entries`/`journal_lines`/`account_balances`, loyalty award, and `pos_audit_events` — across multiple non-atomic D1 round-trips.

### 4.3 Authentication, Tenancy & Branch Isolation
- **Legacy `/api/*` Auth** (`worker/index.ts:1431-1450`, `requireSession`): Queries `SELECT u.* FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ?`. Checks `assertNotReadOnlyStaffEdge` (`x-staff-role`, `x-staff-id`) separately.
- **v2 `/api/v2/*` Auth & RBAC** (`worker/modules/_shared/guards.ts:499-720`, `requireBusiness`): Executes `requireSessionIdentity` (`SELECT s.uid, u.uid, u.username, u.role, u.admin, u.vendor_profile, u.pending, u.approved FROM sessions s JOIN users u ...`), then `Promise.all` across `businesses`, `branches`, `role_assignments LEFT JOIN role_permissions`, optional `shop_staff`, plus optional fallback `role_permissions` lookup — **5 to 6 D1 queries per request**.
- **Tenant & Branch Isolation**: Enforced at application layer via `resolveTenantBusinessId` (non-admins locked to `ctx.business_id`; cross-tenant admin via `X-Business-Id`) and `resolveTenantBranchId` (checks `branch_ids` + `role_assignments` scope). Because **0 foreign keys** exist in D1, tenant/referential integrity depends entirely on explicit `WHERE business_id = ?` predicates and guard checks.

### 4.4 Scheduled Jobs, Queue & Background Access
- `wrangler.toml:40` fires `*/5 * * * *` (288x/day) → `worker/index.ts:4230-4237` → `runScheduledJobsBatch(env)` (`worker/modules/jobs/scheduled.ts:266-347`).
- Enqueues nightly integrity & depreciation jobs (`00:00–04:59` EAT), recurring journals, accounting schedule releases, real-estate rent invoicing, monthly model backtests, hourly price alert sweeps, and due partner feed syncs; escalates due workflows; then claims and runs up to 10 jobs from `jobs` via `D1JobBus`.

---

## 5. D1-Specific vs Portable SQLite/libSQL Operations Matrix

| Feature / Pattern | Classification | Current Usage in Repo | Portability Notes (D1 vs `node:sqlite` vs Turso/libSQL) |
|---|---|---|---|
| Standard SQL DML (`SELECT`, `INSERT ... ON CONFLICT DO UPDATE`, `UPDATE`, `DELETE`, CTEs, `ROUND`, `COALESCE`) | **Portable SQL** | Almost all queries in `worker/` and `migrations/` | Identical SQLite semantics across D1, `node:sqlite`, and Turso (`libSQL`). |
| `INSERT/UPDATE ... RETURNING` | **Portable SQL (SQLite 3.35+)** | `etims_counters` (`worker/index.ts:1717`), `vendor_states` (`businessSync/routes.ts:1616,1632`) | Supported natively in D1, modern `node:sqlite`, and Turso; test shims must parse `RETURNING` when calling `.first()` / `.all()` / `.run()`. |
| `FTS5` virtual table (`vendor_listings_fts`) | **SQLite Extension (D1 + Turso native)** | `migrations/0015_pricing_tax_batch_fts.sql`, `worker/index.ts:2062-2080`, catalog search | Supported natively in D1 and Turso libSQL; `tests/helpers/sqliteMigrations.ts:44-83` rewrites to plain table only when local Node build lacks `ENABLE_FTS5`. |
| Append-only triggers (`RAISE(ABORT, ...)`) | **Portable SQL** | `audit_events`, `inventory_policy_audit` | Portable across all SQLite/libSQL engines. |
| `D1Database.prepare().bind().first/all/run` & `.batch()` | **Cloudflare D1 API** | `4,047` `.prepare()` and `46` `.batch()` calls | Requires thin `D1Database` adapter (`TursoD1Adapter`) over `@libsql/client` `client.batch(..., "write")` for testing. |
| `D1Result.meta` (`changes`, `last_row_id`, `rows_read`, `rows_written`, `duration`) | **Cloudflare D1 API** | `meta.changes` heavily used for CAS, idempotency deduplication (`D1JobBus`), and job claiming | `@libsql/client` returns `rowsAffected` and `lastInsertRowid`; adapter must map `changes` faithfully. Turso does not emit D1 billing counters (`rows_read`/`rows_written`). |
| `PRAGMA table_info(...)` / `sqlite_master` introspection | **SQLite Metadata (Avoid in Hot Paths)** | `v2SchemaBootstrap.ts:3378-3404`, `3451` | Portable syntax, but degrades D1 schema-cache efficiency and adds latency; some low-level PRAGMAs (`journal_mode`, `synchronous`) are disallowed on remote Turso HTTP. |
| `caches.default` (Edge Cache API) & `VAULT_R2` (`R2Bucket`) | **Cloudflare-Specific APIs** | Public GET caching & R2 blob fallback | Guarded by `typeof caches !== 'undefined'` / `if (env.VAULT_R2)` in worker tests. |
| `kv_store` table (`kvGet`/`kvSet`/`kvBump`) | **Portable SQL Table emulating KV** | Sessions/policies cache, schema version markers, `vendor:rev`, rate-limit counters | Stored in D1 itself (consumes D1 rows read/written per access!). |
