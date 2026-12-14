import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { runScheduledJobsBatch } from '../worker/modules/jobs/scheduled.ts';
import { SchemaNotReadyError, isSchemaNotReadyError } from '../worker/modules/_shared/schemaReadiness.ts';
import {
  evaluateMigrationDeploymentPlan,
  parseWranglerMigrationsList,
  resolveD1MigrationTarget,
} from '../scripts/check-migrations-deploy.ts';
import { PROD_D1_DATABASE_ID } from '../scripts/check-env.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createRecordingD1Adapter(sqlite: DatabaseSync) {
  const executedSqls: string[] = [];

  const recordSql = (sql: string) => {
    executedSqls.push(sql.replace(/\s+/g, ' ').trim());
  };

  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      recordSql(sql);
      const row = sqlite.prepare(sql).get(...(bound as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      recordSql(sql);
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<
        Record<string, unknown>
      >;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      recordSql(sql);
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  const db = {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{
        success: boolean;
        results?: unknown[];
        meta?: { changes?: number };
      }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          recordSql(st.sql);
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
              Record<string, unknown>
            >;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite
              .prepare(st.sql)
              .run(...(st.bound as never[])) as { changes?: number };
            results.push({ success: true, meta: { changes: Number(info?.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };

  return {
    db,
    executedSqls,
    clearRecordedSqls() {
      executedSqls.length = 0;
    },
    getDdlOrRebuildStatements() {
      return executedSqls.filter((s) =>
        /^(CREATE|DROP|ALTER)\s+/i.test(s) || /\bUPDATE\s+coa_accounts\b/i.test(s)
      );
    },
  };
}

function seedAdminBusinessSession(
  sqlite: DatabaseSync,
  opts: { businessId?: string; token?: string; nowIso?: string } = {}
) {
  const businessId = opts.businessId || 'biz_wp02a_1';
  const token = opts.token || `tok_${businessId}`;
  const nowIso = opts.nowIso || new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vendorProfile = JSON.stringify({
    shop_name: 'WP02A Test Mart',
    county: 'Nairobi',
    town: 'Kilimani',
    business_type: 'Retail & Wholesale',
    branch_ids: ['main'],
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 1, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(businessId, `user_${businessId}`, vendorProfile, `${businessId}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'wp02a-test', ?, ?)`
    )
    .run(sha256Hex(token), `sess_${businessId}`, businessId, nowSec + 86_400, nowIso, nowIso);

  if (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='businesses'").get()) {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO organisations (id, owner_uid, name, created_at, updated_at)
         VALUES (?, ?, 'WP02A Org', ?, ?)`
      )
      .run(`org_${businessId}`, businessId, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
         VALUES (?, ?, ?, 'WP02A Ltd', 1, ?, ?)`
      )
      .run(`le_${businessId}`, `org_${businessId}`, businessId, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, default_branch_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Retail & Wholesale', 'WP02A Test Mart', 'main', 'ACTIVE', ?, ?)`
      )
      .run(businessId, businessId, `org_${businessId}`, `le_${businessId}`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
      )
      .run(businessId, `le_${businessId}`, nowIso, nowIso);
  }

  return { businessId, token };
}

test('1 & 2: Ordinary API requests and 5-minute cron do NOT replay schema bootstrap DDL or rebuild forecasts/COA in production', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { token } = seedAdminBusinessSession(sqlite, { businessId: 'biz_prod_1' });

  // Deliberately ensure kv_store has NO schema markers so verification cannot rely on kv_store
  sqlite.prepare("DELETE FROM kv_store WHERE k LIKE 'schema:%'").run();

  const recorder = createRecordingD1Adapter(sqlite);
  const env = {
    DB: recorder.db,
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://maze.local',
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const endpoints = [
    '/api/policies',
    '/api/v2/ar/customers',
    '/api/v2/analytics/forecasts',
    '/api/v2/accounting/coa',
    '/api/v2/cash-flow/rules',
    '/api/v2/risk/rules',
    '/api/v2/simulation-lab/rules',
    '/api/v2/health-index/rules',
    '/api/v2/fraud/rules',
    '/api/v2/inventory-science/rules',
    '/api/v2/pricing-analytics/rules',
  ];

  for (const ep of endpoints) {
    const res = await workerApp.fetch(
      new Request(`https://maze.local${ep}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    assert.equal(res.status, 200, `${ep} returned ${res.status}`);
  }

  // Run 5-minute scheduled cron batch on same DB
  const schedRes = await runScheduledJobsBatch(env as Parameters<typeof runScheduledJobsBatch>[0], {
    maxJobs: 2,
    forceNightlyIntegrity: false,
  });
  assert.equal(typeof schedRes.claimed, 'number');

  // Assert ZERO DDL and ZERO unconditional UPDATE coa_accounts ran across requests + cron
  const ddls = recorder.getDdlOrRebuildStatements();
  assert.deepEqual(ddls, [], `Unexpected DDL/rebuild SQL executed: ${ddls.join(' | ')}`);
});

test('3: Concurrent cold-start requests serialize safely and never emit duplicate DDL or DROP TABLE forecasts', async () => {
  const sqlite = new DatabaseSync(':memory:');
  // Test against a fresh test DB starting from 0001_init.sql under 10 concurrent cold-start requests
  applySqliteMigrations(sqlite, { maxPrefix: '0001_init.sql' });
  const { token } = seedAdminBusinessSession(sqlite, { businessId: 'biz_conc_1' });
  const recorder = createRecordingD1Adapter(sqlite);
  const env = {
    DB: recorder.db,
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const responses = await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      workerApp.fetch(
        new Request(`https://maze.local/api/v2/ar/customers?req=${idx}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        env
      )
    )
  );

  for (const r of responses) {
    assert.equal(r.status, 200);
  }

  const dropForecasts = recorder.executedSqls.filter((s) =>
    /DROP\s+TABLE\s+forecasts|forecasts_v2/i.test(s)
  );
  assert.deepEqual(dropForecasts, []);

  // Subsequent warm request must execute zero DDL
  recorder.clearRecordedSqls();
  const warmRes = await workerApp.fetch(
    new Request('https://maze.local/api/v2/ar/customers', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(warmRes.status, 200);
  assert.deepEqual(recorder.getDdlOrRebuildStatements(), []);
});

test('4: Missing required schema in strict environments fails closed with 503 SCHEMA_MIGRATION_REQUIRED even if kv_store marker is set', async () => {
  for (const strictEnv of ['production', 'staging', 'preview'] as const) {
    const sqlite = new DatabaseSync(':memory:');
    applySqliteMigrations(sqlite);
    const { token } = seedAdminBusinessSession(sqlite, { businessId: `biz_miss_${strictEnv}` });

    // Poison kv_store with legacy bootstrap markers, then drop a required table
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('schema:v2_erp_all_v23', '1', NULL), ('schema:extended_v15', '1', NULL), ('schema:extended_ledger_v1', '1', NULL)"
      )
      .run();
    sqlite.exec('DROP TABLE forecasts;');

    const recorder = createRecordingD1Adapter(sqlite);
    const env = {
      DB: recorder.db,
      ENVIRONMENT: strictEnv,
      ...(strictEnv === 'production' ? { NODE_ENV: 'production' } : {}),
    } as unknown as Parameters<typeof workerApp.fetch>[1];

    const v2Res = await workerApp.fetch(
      new Request('https://maze.local/api/v2/ar/customers', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    assert.equal(v2Res.status, 503, `Expected 503 for ${strictEnv} missing forecasts table`);
    const v2Body = (await v2Res.json()) as { error?: { code?: string }; code?: string };
    assert.equal(v2Body.error?.code || v2Body.code, 'SCHEMA_MIGRATION_REQUIRED');

    // Verify cron path also fails explicitly instead of running DDL or ignoring missing schema
    await assert.rejects(
      () => runScheduledJobsBatch(env as Parameters<typeof runScheduledJobsBatch>[0]),
      (err: unknown) => isSchemaNotReadyError(err) && err instanceof SchemaNotReadyError
    );

    // Also test legacy /api/* extended-tables gate missing a 0086 column
    const sqliteExt = new DatabaseSync(':memory:');
    applySqliteMigrations(sqliteExt, { maxPrefix: '0085_payment_callback_security.sql' });
    sqliteExt
      .prepare(
        "INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES ('schema:extended_v15', '1', NULL), ('schema:extended_ledger_v1', '1', NULL)"
      )
      .run();
    const recorderExt = createRecordingD1Adapter(sqliteExt);
    const extRes = await workerApp.fetch(
      new Request('https://maze.local/api/policies'),
      {
        DB: recorderExt.db,
        ENVIRONMENT: strictEnv,
        ...(strictEnv === 'production' ? { NODE_ENV: 'production' } : {}),
      } as unknown as Parameters<typeof workerApp.fetch>[1]
    );
    assert.equal(extRes.status, 503);
    const extBody = (await extRes.json()) as { code?: string };
    assert.equal(extBody.code, 'SCHEMA_MIGRATION_REQUIRED');

    // Confirm zero DDL ran in strict mode
    assert.deepEqual(recorder.getDdlOrRebuildStatements(), []);
    assert.deepEqual(recorderExt.getDdlOrRebuildStatements(), []);
  }
});

test('5: Local/test DB initialization works cleanly from unmigrated 0001_init.sql', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite, { maxPrefix: '0001_init.sql' });
  const { token } = seedAdminBusinessSession(sqlite, { businessId: 'biz_local_boot' });
  const recorder = createRecordingD1Adapter(sqlite);
  const env = {
    DB: recorder.db,
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const policiesRes = await workerApp.fetch(new Request('https://maze.local/api/policies'), env);
  assert.equal(policiesRes.status, 200);

  const arRes = await workerApp.fetch(
    new Request('https://maze.local/api/v2/ar/customers', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(arRes.status, 200);
});

test('6: Pre-existing forecasts rows (day/week/month + ML backtest columns) are preserved across bootstrap, requests, and cron', async () => {
  // Part A: Full migrated DB with day, week, month forecasts + ML columns under production requests & cron
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { businessId, token } = seedAdminBusinessSession(sqlite, { businessId: 'biz_fcst_1' });
  const nowIso = new Date().toISOString();

  for (const gran of ['day', 'week', 'month'] as const) {
    sqlite
      .prepare(
        `INSERT INTO forecasts (
          id, business_id, branch_id, entity_type, entity_id, granularity, horizon,
          forecast_date, p10, p50, p90, model_id, model_version,
          selected_model, backtest_mape, backtest_wape, stockout_days_corrected, generated_at
        ) VALUES (?, ?, 'main', 'sku', 'sku_oil_1', ?, 30, '2026-12-20', 8, 12, 18, 'ensemble_v2', '2.1', 'holt_winters', 0.084, 0.071, 3, ?)`
      )
      .run(`fc_${gran}`, businessId, gran, nowIso);
  }

  const recorder = createRecordingD1Adapter(sqlite);
  const prodEnv = {
    DB: recorder.db,
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const fcRes = await workerApp.fetch(
    new Request('https://maze.local/api/v2/analytics/forecasts', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    prodEnv
  );
  assert.equal(fcRes.status, 200);
  await runScheduledJobsBatch(prodEnv as Parameters<typeof runScheduledJobsBatch>[0]);

  const savedRows = sqlite
    .prepare(
      `SELECT id, granularity, selected_model, backtest_mape, backtest_wape, stockout_days_corrected
       FROM forecasts WHERE business_id = ? ORDER BY granularity ASC`
    )
    .all(businessId) as Array<{
    id: string;
    granularity: string;
    selected_model: string;
    backtest_mape: number;
    backtest_wape: number;
    stockout_days_corrected: number;
  }>;
  assert.equal(savedRows.length, 3);
  assert.deepEqual(
    savedRows.map((r) => r.granularity),
    ['day', 'month', 'week']
  );
  for (const row of savedRows) {
    assert.equal(row.selected_model, 'holt_winters');
    assert.equal(row.backtest_mape, 0.084);
    assert.equal(row.backtest_wape, 0.071);
    assert.equal(row.stockout_days_corrected, 3);
  }

  // Part B: Legacy pre-0068 local DB in test mode upgrades non-destructively (no DROP TABLE forecasts)
  const legacySqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(legacySqlite, { maxPrefix: '0067_analytics_foundations.sql' });
  const { businessId: legBiz, token: legTok } = seedAdminBusinessSession(legacySqlite, {
    businessId: 'biz_fcst_leg',
  });
  legacySqlite
    .prepare(
      `INSERT INTO forecasts (
        id, business_id, branch_id, entity_type, entity_id, horizon,
        forecast_date, p10, p50, p90, model_id, model_version, generated_at
      ) VALUES ('fc_leg_1', ?, 'main', 'sku', 'sku_sugar', 14, '2026-12-21', 5, 9, 13, 'seasonal_v1', '1.0', ?)`
    )
    .run(legBiz, nowIso);

  const legRecorder = createRecordingD1Adapter(legacySqlite);
  const legEnv = {
    DB: legRecorder.db,
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const legRes = await workerApp.fetch(
    new Request('https://maze.local/api/v2/ar/customers', {
      headers: { Authorization: `Bearer ${legTok}` },
    }),
    legEnv
  );
  assert.equal(legRes.status, 200);
  assert.equal(
    legRecorder.executedSqls.some((s) => /DROP\s+TABLE\s+forecasts|forecasts_v2/i.test(s)),
    false
  );
  const preservedLeg = legacySqlite
    .prepare('SELECT id, granularity, p50 FROM forecasts WHERE id = ?')
    .get('fc_leg_1') as { id: string; granularity: string; p50: number } | undefined;
  assert.equal(preservedLeg?.id, 'fc_leg_1');
  assert.equal(preservedLeg?.granularity, 'day');
  assert.equal(preservedLeg?.p50, 9);
});

test('7: Pre-existing tenant COA custom names, parent_code, level, normal_balance, and system_role are never overwritten', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { businessId, token } = seedAdminBusinessSession(sqlite, { businessId: 'biz_coa_1' });
  const nowIso = new Date().toISOString();

  // Seed custom tenant COA row + account balance
  sqlite
    .prepare(
      `INSERT INTO coa_accounts (
        business_id, account_code, name, account_type, normal_side, normal_balance,
        parent_code, level, subtype, vertical_tag, tags, system_role, is_system, active, is_postable, created_at, updated_at
      ) VALUES (?, '1010', 'Custom Till Float Account', 'ASSET', 'DEBIT', 'DEBIT', '1009', 4, 'cash', 'Retail', '["custom"]', 'custom_till_role', 0, 1, 1, ?, ?)`
    )
    .run(businessId, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO account_balances (
        business_id, account_code, period_ym, debit_total, credit_total, net_balance,
        debit_total_minor, credit_total_minor, net_balance_minor, updated_at
      ) VALUES (?, '1010', '2026-12', 5000, 1000, 4000, 500000, 100000, 400000, ?)`
    )
    .run(businessId, nowIso);

  const recorder = createRecordingD1Adapter(sqlite);
  const env = {
    DB: recorder.db,
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const coaRes = await workerApp.fetch(
    new Request('https://maze.local/api/v2/accounting/coa', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(coaRes.status, 200);
  await runScheduledJobsBatch(env as Parameters<typeof runScheduledJobsBatch>[0]);

  assert.equal(
    recorder.executedSqls.some((s) => /\bUPDATE\s+coa_accounts\b/i.test(s)),
    false
  );

  const row = sqlite
    .prepare(
      'SELECT name, parent_code, level, normal_balance, system_role FROM coa_accounts WHERE business_id = ? AND account_code = ?'
    )
    .get(businessId, '1010') as {
    name: string;
    parent_code: string;
    level: number;
    normal_balance: string;
    system_role: string;
  };
  assert.equal(row.name, 'Custom Till Float Account');
  assert.equal(row.parent_code, '1009');
  assert.equal(row.level, 4);
  assert.equal(row.normal_balance, 'DEBIT');
  assert.equal(row.system_role, 'custom_till_role');

  const bal = sqlite
    .prepare('SELECT net_balance_minor FROM account_balances WHERE business_id = ? AND account_code = ?')
    .get(businessId, '1010') as { net_balance_minor: number };
  assert.equal(bal.net_balance_minor, 400000);
});

test('8: Module-level booleans removed — independent DB instances verify cleanly without cross-DB leakage or DDL in production', async () => {
  for (const idx of [1, 2]) {
    const sqlite = new DatabaseSync(':memory:');
    applySqliteMigrations(sqlite);
    const { token } = seedAdminBusinessSession(sqlite, { businessId: `biz_mod_${idx}` });
    if (idx === 2) {
      // Drop cash_flow_rules on DB #2 to prove DB #1 verification did not cache a boolean across DBs!
      sqlite.exec('DROP TABLE cash_flow_rules;');
    }
    const recorder = createRecordingD1Adapter(sqlite);
    const env = {
      DB: recorder.db,
      ENVIRONMENT: 'production',
      NODE_ENV: 'production',
    } as unknown as Parameters<typeof workerApp.fetch>[1];

    const res = await workerApp.fetch(
      new Request('https://maze.local/api/v2/cash-flow/rules', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    if (idx === 1) {
      assert.equal(res.status, 200);
      assert.deepEqual(recorder.getDdlOrRebuildStatements(), []);
    } else {
      assert.equal(res.status, 503);
      const body = (await res.json()) as { error?: { code?: string }; code?: string };
      assert.equal(body.error?.code || body.code, 'SCHEMA_MIGRATION_REQUIRED');
      assert.deepEqual(recorder.getDdlOrRebuildStatements(), []);
    }
  }
});

test('9 & 10: Migration deployment guard blocks unreconciled prod, destructive 0068, and prevents non-prod from targeting PROD_D1_DATABASE_ID', () => {
  const realToml = fs.readFileSync(path.join(process.cwd(), 'wrangler.toml'), 'utf8');

  // Unprovisioned staging/preview cannot run migrations
  for (const nonProd of ['staging', 'preview'] as const) {
    const res = resolveD1MigrationTarget(nonProd, realToml);
    assert.equal(res.ok, false);
    assert.ok(res.blockers.some((b) => b.includes('not provisioned')));
  }

  // Non-prod referencing production D1 ID or maze-db is strictly blocked
  const leakedToml = realToml.replace(
    '[env.preview.vars]',
    `[[env.preview.d1_databases]]\nbinding = "DB"\ndatabase_name = "maze-db"\ndatabase_id = "${PROD_D1_DATABASE_ID}"\n[env.preview.vars]`
  );
  const leakedRes = resolveD1MigrationTarget('preview', leakedToml);
  assert.equal(leakedRes.ok, false);
  assert.ok(leakedRes.blockers.some((b) => b.includes(PROD_D1_DATABASE_ID)));

  // Unreconciled production ledger with pre-0086 pending migrations (or 0068) MUST block deploy
  const pendingAll = parseWranglerMigrationsList(
    JSON.stringify([
      { name: '0001_init.sql' },
      { name: '0068_analytics_forecast_granularity.sql' },
      { name: '0086_reconcile_runtime_schema_gaps.sql' },
    ])
  );
  const blockedProdPlan = evaluateMigrationDeploymentPlan({
    target: 'production',
    tomlText: realToml,
    pendingMigrations: pendingAll,
    prodLedgerReconciled: false,
  });
  assert.equal(blockedProdPlan.ok, false);
  assert.equal(blockedProdPlan.shouldApply, false);
  assert.ok(blockedProdPlan.blockers.some((b) => b.includes('unreconciled')));
  assert.ok(blockedProdPlan.blockers.some((b) => b.includes('0068_analytics_forecast_granularity.sql')));

  // Reconciled production ledger with only new forward migration 0087 succeeds with explicit --env=
  const cleanProdPlan = evaluateMigrationDeploymentPlan({
    target: 'production',
    tomlText: realToml,
    pendingMigrations: ['0087_next_incremental.sql'],
    prodLedgerReconciled: true,
  });
  assert.equal(cleanProdPlan.ok, true);
  assert.equal(cleanProdPlan.shouldApply, true);
  assert.ok(cleanProdPlan.wranglerApplyArgs.includes('--env='));
  assert.ok(cleanProdPlan.wranglerApplyArgs.includes('maze-db'));

  // Isolated staging DB with valid non-prod D1 ID applies cleanly
  const validStagingToml = realToml.replace(
    '[env.staging.vars]',
    '[[env.staging.d1_databases]]\nbinding = "DB"\ndatabase_name = "maze-db-staging"\ndatabase_id = "11111111-2222-3333-4444-555555555555"\n[env.staging.vars]'
  );
  const stagingPlan = evaluateMigrationDeploymentPlan({
    target: 'staging',
    tomlText: validStagingToml,
    pendingMigrations: ['0001_init.sql', '0086_reconcile_runtime_schema_gaps.sql'],
  });
  assert.equal(stagingPlan.ok, true);
  assert.equal(stagingPlan.shouldApply, true);
  assert.ok(stagingPlan.wranglerApplyArgs.includes('maze-db-staging'));
  assert.ok(stagingPlan.wranglerApplyArgs.includes('staging'));
});
