# MAZE DATABASE ENGINEERING — WP01
## Deliverable 3: Turso Testing Provider Architecture Assessment

- **Document ID**: `MAZE-WP01-TTA`
- **Status**: Implementation in progress (adapter and isolation foundations present; CI parity tiers under validation)
- **Strategic Boundary**:
  - **Cloudflare D1 (`maze-db`)** remains the **only** production database.
  - **Turso (`@libsql/client` / `libsql`)** is strictly for isolated development, automated CI testing, heavy integration testing, and load/stress testing. Never store production customer, business, payment, inventory, or accounting records in Turso, and never allow production credentials or D1 IDs (`05123ace-cc87-4b64-864a-cb6286bdc55b`) inside test/dev Turso configs.

---

## 1. Current Testing Infrastructure Assessment

Based on repository inspection (`[MEASURED]`):
- **46 test files** under `/tests/*.test.ts` plus `firestore.rules.test.ts` and `src/**/*.test.ts`, executed via `tsx --test` (`package.json:16`).
- **Ad-Hoc Duplicated Adapters**: Across `/tests/`, `createSqliteD1Adapter` / `DatabaseSync` appears **238 times across 45+ test files** (e.g., `tests/pos-sale-completion.test.ts:89-160`), each hand-rolling `.prepare()`, `.bind()`, `.first()`, `.all()`, `.run()`, and `.batch()` around Node's synchronous `node:sqlite` (`DatabaseSync(':memory:')`).
- **Migration Loader (`tests/helpers/sqliteMigrations.ts:91-119`)**: Applies all 86 `/migrations/*.sql` files sequentially, probing `sqlite_compileoption_used('ENABLE_FTS5')` and rewriting `vendor_listings_fts` to a plain table only if Node lacks FTS5 (`rewriteVendorListingsFts5ForTest`).
- **Gaps**:
  1. No shared `D1Database` test driver abstraction supporting both in-memory `node:sqlite` (fast unit/contract tests) and remote/local Turso `@libsql/client` (async HTTP/WebSocket concurrency, scale, & load tests).
  2. In-memory `:memory:` tests always run against tiny datasets (1–10 tenants, <100 rows) with single-threaded zero-latency execution, hiding multi-request race conditions, unindexed scan latency, pagination bugs, and CAS contention (`mutateVendorStateEdge`).
  3. Zero automated D1 compatibility verification via `wrangler d1` / `miniflare` in CI beyond static migration linting (`scripts/check-migrations.ts`) and `wrangler deploy --dry-run`.

---

## 2. `@libsql/client` (`TursoD1Adapter`) Compatibility Assessment

Because **4,047 `.prepare()`** and **46 `.batch()`** calls throughout `/worker/` target Cloudflare's `D1Database` interface (`D1PreparedStatement`, `D1Result`, `D1ExecResult`), Turso integrates cleanly via a **test/dev-only `D1Database` adapter** (`TursoD1Adapter`) backed by `@libsql/client` (`createClient({ url, authToken })`), without rewriting production SQL or altering `env.DB` contracts in `/worker/`.

### 2.1 Compatibility Matrix: Cloudflare D1 vs Turso (libSQL) vs `node:sqlite`

| Capability | Cloudflare D1 (`env.DB`) | Turso (`@libsql/client` / `sqld`) | `node:sqlite` (`DatabaseSync`) | Adapter / Test Mitigation |
|---|---|---|---|---|
| **Execution Model** | Async HTTP/RPC (`Promise`) | Async HTTP/Hrana (`Promise`) | Synchronous (`try/catch` sync) | `TursoD1Adapter` is natively async, catching `await` ordering bugs that sync `DatabaseSync` masks. |
| **SQLite Dialect** | SQLite 3.45+ | libSQL (SQLite 3.45+ compatible) | Node built-in SQLite | Standard SQL (`COALESCE`, `ON CONFLICT`, CTEs, triggers, `ROUND`) is 100% compatible. |
| **FTS5 (`vendor_listings_fts`)** | Native | Native (`FTS5` enabled in `sqld`/Turso) | Optional depending on Node build | Turso executes real `MATCH` queries natively without `rewriteVendorListingsFts5ForTest`. Keep FTS5 parity tests targeting Turso/D1! |
| **Transactions & `.batch()`** | Implicit single SQLite transaction over all statements in `db.batch([...])` | `client.batch(stmts, "write")` runs an atomic Hrana write transaction; sequential `client.execute()` is **NOT** atomic | Adapter wraps loop in `BEGIN ... COMMIT` / `ROLLBACK` | **Critical**: `TursoD1Adapter.batch()` MUST pass `"write"` mode (`client.batch(mapped, "write")`) for mutating batches so partial failure rolls back identically to D1. |
| **`RETURNING` inside `batch()` & `.first()`** | Returns row objects in `D1Result.results` | Returns `ResultSet.rows` for statements with `RETURNING` | Handled by `hasReturning` regex check | Normalize `ResultSet.rows` into plain `{ ...row }` objects (converting `bigint` if any to `number`). |
| **`D1Result.meta`** | `{ changes, last_row_id, rows_read, rows_written, duration }` | `{ rowsAffected, lastInsertRowid }` (no `rows_read`/`rows_written` counters) | `{ changes, lastInsertRowid }` | Map `changes: Number(rs.rowsAffected ?? 0)`, `last_row_id: Number(rs.lastInsertRowid ?? 0)`. Attach adapter-side query count + latency tracking for CI budgets. |
| **Multi-statement `.exec(sql)`** | Runs raw SQL script; returns `{ count, duration }` | `client.executeMultiple(sql)` | `sqlite.exec(sql)` | Map `.exec()` → `client.executeMultiple(sql)` for schema migrations. |
| **`PRAGMA` Support** | Allows read PRAGMAs (`table_info`, `index_list`); restricts file PRAGMAs | Allows `table_info`/`index_list`; remote `sqld` rejects `journal_mode`, `synchronous`, etc. | Allows all PRAGMAs | Never emit `PRAGMA journal_mode` or `PRAGMA synchronous` in migrations or `TursoD1Adapter`. |
| **Batch Size / Payload Limits** | D1 enforces statement/SQL size & parameter limits (~100 params/stmt, chunked in `worker/` to 50–100 stmts) | Turso HTTP limits frame/batch size (~few MB) | Effectively memory-bound | Enforce D1's stricter parameter (`<= 100` bound params per query) and batch-size (`<= 50–100` statements) guardrails inside `TursoD1Adapter` in strict mode so tests catch D1 overflow! |
| **Foreign Key Enforcement** | D1 enforces `PRAGMA foreign_keys = ON` per connection (`0` FKs currently in schema) | Off unless enabled per transaction/batch | Off by default (`PRAGMA foreign_keys`) | Explicitly align `PRAGMA foreign_keys` behavior when FKs are introduced later. |

### 2.2 Proposed Unified Test Adapter Interface (Design Blueprint)
Consolidate the 45+ duplicated `createSqliteD1Adapter` implementations into a single shared test driver factory (`tests/helpers/testDb.ts` in WP02+):
- **`MAZE_TEST_DB_PROVIDER=sqlite` (default for fast local/PR unit tests)**: Wraps `node:sqlite` (`:memory:` or temp file).
- **`MAZE_TEST_DB_PROVIDER=turso`**: Wraps `@libsql/client` (`TURSO_TEST_URL`, `TURSO_TEST_AUTH_TOKEN`, or local `libsql://` / `http://127.0.0.1:8080` `sqld` container).
- **Mandatory D1 Parity Mode**: `TursoD1Adapter` validates:
  - Bound parameters are `string | number | null | Uint8Array | ArrayBuffer` (rejecting `undefined`, which D1 rejects!).
  - Single-statement parameter count `<= 100` and `.batch()` size warnings/errors if exceeding configured D1 limits.
  - Optional telemetry hook counting `queriesExecuted`, `writesExecuted`, `batchesExecuted`, `selectStarQueries`, and total wall latency per test case.

---

## 3. Five-Environment Isolation Matrix

| Environment | Database Provider | Purpose | Credentials & Data Rules | Cron / Payments / eTIMS |
|---|---|---|---|---|
| **1. Cloudflare D1 Production** | Cloudflare D1 (`maze-db`, ID `05123ace-cc87-4b64-864a-cb6286bdc55b`) | Live customer, POS, inventory, M-Pesa, eTIMS & GL traffic | Authoritative prod data; prod Worker secrets only (`ENVIRONMENT="production"`) | `crons = ["*/5 * * * *"]`, `MPESA_ENV="production"`, `KRA_ETIMS_ENV="production"` |
| **2. Cloudflare D1 Staging / Compatibility Verification** | Dedicated non-prod Cloudflare D1 (`maze-db-staging`) OR local `wrangler dev` / `miniflare` D1 | Pre-release `wrangler d1 migrations apply` verification, FTS5/D1 API parity smoke tests, staging Worker dry-runs | Separate D1 ID & sandbox secrets (`ENVIRONMENT="staging"`); zero prod data | `crons = []`, `MPESA_ENV="sandbox"`, `KRA_ETIMS_ENV="sandbox"` |
| **3. Turso Development** | Local `sqld` (`http://127.0.0.1:8080`) or developer-scoped Turso dev DB (`maze-dev-<handle>`) | Interactive backend feature dev, query profiling, migration authoring | Synthetic seed fixtures only; developer-scoped short-lived Turso token (`TURSO_DEV_URL` / `TURSO_DEV_AUTH_TOKEN`) | Disabled / mocked adapters; blocked from prod URLs/IDs |
| **4. Turso Automated Testing (CI)** | Ephemeral Turso CI DB (`maze-ci-pr-<run_id>`) or ephemeral CI `sqld` service container | Async integration tests, concurrency/CAS race tests, FTS5 search tests, cron job tests | Ephemeral DB created/seeded per CI workflow & destroyed in `always()` teardown; synthetic data only | In-process Worker `fetch()` / `scheduled()` execution against Turso adapter |
| **5. Turso Heavy Integration & Performance Testing** | Dedicated isolated Turso scale DB (`maze-perf-<suite>` / Turso branch) | Multi-tenant scale benchmarks (10k–100k+ rows), festive POS burst stress tests, EXPLAIN/index validation, `aggregateJob` & cron load | Synthetic generated Kenyan retail/wholesale/ERP datasets; zero PII or prod dumps | Nightly or manual `workflow_dispatch` CI benchmark suite |

---

## 4. Schema Initialization, Cleanup, Isolation & Credential Guardrails

### 4.1 Migration & Fixture Initialization on Turso
- **Versioned Migration Tracking (`schema_migrations`)**: Turso test databases apply `/migrations/*.sql` cleanly using the identical ordering logic as `scripts/check-migrations.ts` (including sorted `0011_*` handling), recording SHA-256 checksum + filename in a test/staging migration ledger so incremental migration tests work identically to `wrangler d1 migrations apply`.
- **Base Template / DB Branching (Turso Advantage)**: For Turso CI & Performance tiers, seed a golden schema snapshot once per migration checksum (`maze-ci-template-<hash>`) and fork/branch an isolated DB per run, or run transactional/tenant-namespace cleanup (`test_biz_<uuid>`) between test cases.
- **No Production Dump Hydration**: Never restore backups or anonymized exports from `maze-db` into Turso. All fixtures must come from deterministic synthetic generators (Kenyan counties/towns, simulated SKUs, synthetic M-Pesa/eTIMS sandbox stubs).

### 4.2 Preventing Accidental Production Access (Fail-Closed Guards)
Extend `scripts/check-env.ts` and test bootstrap guards (in WP02+) so Turso can **never** cross-wire into production or vice-versa:
1. **Runtime Guard (`worker/index.ts` & `src/shared/runtimeEnv.ts`)**: Production Workers accept **only** Cloudflare `env.DB` (`D1Database`); `@libsql/client` is strictly a `devDependency` and **must never be imported inside `/worker/` or `/src/`**, enforced by `npm run lint` + CI import-boundary check.
2. **Test Runner Pre-Flight Guard**:
   - Require `ENVIRONMENT` to be `'test'` or `'local'` whenever `MAZE_TEST_DB_PROVIDER=turso`.
   - Reject startup if `TURSO_TEST_URL` / `TURSO_DEV_URL` matches any Cloudflare endpoint, contains `maze-db` or `05123ace-cc87-4b64-864a-cb6286bdc55b`, or lacks explicit `dev`/`test`/`ci`/`perf` naming prefix/allowlist.
   - Require explicit `TURSO_TEST_AUTH_TOKEN` via CI secrets (or local `127.0.0.1` `sqld` with auth disabled locally); fail closed if token variables are missing when `turso` mode is explicitly requested.
3. **CI Secret Scope**: Store `TURSO_CI_URL` / `TURSO_CI_AUTH_TOKEN` (scoped to a dedicated `maze-testing` Turso org/group) separately from `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`, which remain restricted to deployment jobs.

---

## 5. Recommended CI & D1 Compatibility Verification Strategy

| Tier | Trigger | Database Target | Suite Scope & Budget |
|---|---|---|---|
| **Tier 1: Fast Unit & Contract** | Every PR & push | `node:sqlite` (`:memory:`) | Pure domain logic (`src/shared/*`), `firestore.rules`, migration linting (`check:migrations`), fast Worker contract tests (< 60s) |
| **Tier 2: Turso Async Parity & Concurrency** | Every PR (via local `sqld` service container in GitHub Actions) or `main` merge (Turso CI branch) | Turso (`sqld` / libSQL) via `TursoD1Adapter` | Real FTS5 search, async `db.batch()` rollback tests, CAS race contention (`mutateVendorStateEdge`), query-budget assertions (reads/writes per op), full 5-min cron tick |
| **Tier 3: D1 Compatibility Gate** | Every PR & pre-deploy | Local `wrangler d1 migrations apply --local` + `EXPLAIN QUERY PLAN` check | Verifies all 86+ migrations apply cleanly under real `workerd` / `wrangler` D1 SQLite engine + confirms zero accidental full-table scans on cron/hot queries |
| **Tier 4: Turso Heavy Scale & Stress** | Nightly / `workflow_dispatch` | Turso (`maze-perf` branch) | Synthetic 100k+ row multi-tenant dataset, sustained POS checkout bursts, 500+ business nightly cron simulation, p95/p99 latency regression gate |

---

## 7. Implementation checkpoint — 2026-12-19

The original sections above remain the design specification. The repository now contains part of the implementation; the original statements describing the absence of a shared adapter are historical baseline findings, not the current state.

- **Shared adapter foundation present:** `@libsql/client` is pinned at `0.18.0` in `devDependencies` and `bun.lock`; `tests/helpers/testDb.ts` exposes the shared SQLite/Turso provider factory; `tests/helpers/tursoD1Adapter.ts` implements the async D1-shaped adapter, strict bind/parameter checks, atomic `batch(..., "write")`, RETURNING normalization, and query telemetry.
- **Isolation foundation present:** `scripts/check-env.ts` blocks Turso imports from `src/` and `worker/`, requires explicit `test`/`local` environment selection, rejects production identifiers/endpoints, and rejects Turso configuration in strict production environments.
- **Existing tests are only partly consolidated:** PRs #217–#224 have migrated twenty-nine test files to the shared helper. PR #226 covers six more. Many legacy files still define local `createSqliteD1Adapter` wrappers. Continue in small, validated batches; do not replace all fixtures mechanically because some tests have custom query logs, mocks, or transaction expectations.
- **PRs #216 and #221:** add a fresh, isolated `wrangler d1 --local` migration apply/list gate and assert Wrangler reports no pending migrations. Both are merged; the check does not connect to production.
- **PR #217:** adds a disposable `sqld` service integration test for applying the full ordered migration set, exercising real FTS5 MATCH, checking atomic batch rollback, and testing competing CAS updates. It also adds a PR/main/nightly/manual workflow. The workflow result is required before merge.
- **PR #225:** adds eight representative query-plan checks to both local D1 validation workflows; all required hot-path indexes are asserted against Wrangler's local D1 engine.
- **Still outstanding:** migrate remaining duplicate adapters safely; add a repeatable D1 query-plan/EXPLAIN suite; add deterministic synthetic scale data and benchmark thresholds for the Tier 4 workload. No production Turso database or customer data is involved, and D1 remains the sole production database.

Do not mark WP03 complete until the local D1 gate and sqld integration workflow pass, the remaining duplicated adapters are either migrated or explicitly justified, and the D1/Turso boundary checks remain green.


---

## 6. WP03 Implementation Checkpoint — 2026-12-20

This checkpoint supersedes the earlier duplicated-adapter and missing-parity statements above where they conflict:

- The shared SQLite/Turso D1 adapter and test-environment isolation guard are implemented in tests/helpers/testDb.ts and tests/helpers/tursoD1Adapter.ts.
- Standard duplicate inline SQLite D1 adapters have been consolidated. One intentionally specialized adapter remains in tests/wp03-environment-hardening.test.ts because it has distinct minimal/no-query-log semantics; it is not a standard duplicate and should not be replaced without a separate parity test.
- The ephemeral sqld CI workflow applies the full migration set and validates FTS5, atomic batch rollback and CAS contention.
- The initial synthetic retail scale smoke suite seeds 100 synthetic business tenant IDs, 15,000 vendor_skus, 3,000 vendor_sales and 9,000 vendor_sale_lines. Its measured tenant read path asserts three SQL reads, expected composite-index plans and zero SELECT * queries.
- The first successful CI benchmark sample reported 5.32 seconds to seed and 34.91 ms for the measured three-read workload. These are one CI runner's diagnostics only, not production D1 p95 or a latency SLO.
- The first scale suite is intentionally narrower than the proposed WP01 Profiles A–D. Cron, concurrency, marketplace/FTS and accounting scale profiles remain outstanding; WP03 must not be marked fully complete until those workloads and broader acceptance checks are implemented and pass.
- Cloudflare D1 remains the only production database. The scale suite uses the disposable loopback sqld service and synthetic data only; no hosted Turso account is required for this CI tier.
