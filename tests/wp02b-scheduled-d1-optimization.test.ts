import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { computeRetryBackoffSeconds } from '../src/shared/jobs/types.ts';
import type { Env } from '../worker/index.ts';
import { D1JobBus } from '../worker/modules/jobs/d1JobBus.ts';
import { runScheduledJobsBatch } from '../worker/modules/jobs/scheduled.ts';
import { enqueueMonthlyModelBacktestJobs } from '../worker/modules/modelGovernance/monthlyBacktestJob.ts';
import { enqueueDuePartnerFeedSyncJobs } from '../worker/modules/partnerAffiliate/jobs.ts';
import { enqueuePeriodicPriceAlertEvalJobs, runPriceAlertEvaluation } from '../worker/modules/priceIntelligence/alertJob.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

interface SqlMetrics {
  queriesExecuted: number;
  readQueries: number;
  writeQueries: number;
  batchCalls: number;
  rowsReturned: number;
  rowsWritten: number;
  sqlLog: string[];
}

function createInstrumentedD1(sqlite: DatabaseSync) {
  const metrics: SqlMetrics = {
    queriesExecuted: 0,
    readQueries: 0,
    writeQueries: 0,
    batchCalls: 0,
    rowsReturned: 0,
    rowsWritten: 0,
    sqlLog: [],
  };

  const resetMetrics = () => {
    metrics.queriesExecuted = 0;
    metrics.readQueries = 0;
    metrics.writeQueries = 0;
    metrics.batchCalls = 0;
    metrics.rowsReturned = 0;
    metrics.rowsWritten = 0;
    metrics.sqlLog.length = 0;
  };

  const recordExec = (sql: string, isWrite: boolean, returned: number, written: number) => {
    metrics.queriesExecuted += 1;
    if (isWrite) metrics.writeQueries += 1;
    else metrics.readQueries += 1;
    metrics.rowsReturned += returned;
    metrics.rowsWritten += written;
    metrics.sqlLog.push(sql.replace(/\s+/g, ' ').trim());
  };

  const isWriteSql = (sql: string): boolean => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql);

  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const write = isWriteSql(sql);
      const beforeChanges = write
        ? Number((sqlite.prepare('SELECT total_changes() AS tc').get() as { tc: number }).tc || 0)
        : 0;
      const row = sqlite.prepare(sql).get(...(bound as never[])) as
        | Record<string, unknown>
        | undefined;
      const afterChanges = write
        ? Number((sqlite.prepare('SELECT total_changes() AS tc').get() as { tc: number }).tc || 0)
        : 0;
      recordExec(sql, write, row ? 1 : 0, Math.max(0, afterChanges - beforeChanges));
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const write = isWriteSql(sql);
      const beforeChanges = write
        ? Number((sqlite.prepare('SELECT total_changes() AS tc').get() as { tc: number }).tc || 0)
        : 0;
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<
        Record<string, unknown>
      >;
      const afterChanges = write
        ? Number((sqlite.prepare('SELECT total_changes() AS tc').get() as { tc: number }).tc || 0)
        : 0;
      recordExec(sql, write, rows.length, Math.max(0, afterChanges - beforeChanges));
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      const changes = Number(info?.changes ?? 0);
      recordExec(sql, isWriteSql(sql), 0, changes);
      return { success: true, meta: { changes } };
    },
  });

  const db = {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      metrics.batchCalls += 1;
      const results: Array<{
        success: boolean;
        results?: unknown[];
        meta?: { changes?: number };
      }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const write = isWriteSql(st.sql);
            const beforeChanges = write
              ? Number((sqlite.prepare('SELECT total_changes() AS tc').get() as { tc: number }).tc || 0)
              : 0;
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
              Record<string, unknown>
            >;
            const afterChanges = write
              ? Number((sqlite.prepare('SELECT total_changes() AS tc').get() as { tc: number }).tc || 0)
              : 0;
            recordExec(st.sql, write, rows.length, Math.max(0, afterChanges - beforeChanges));
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite
              .prepare(st.sql)
              .run(...(st.bound as never[])) as { changes?: number };
            const changes = Number(info?.changes ?? 0);
            recordExec(st.sql, isWriteSql(st.sql), 0, changes);
            results.push({ success: true, meta: { changes } });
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

  return { db, metrics, resetMetrics };
}

function makeTestEnv(db: unknown): Env {
  return {
    DB: db as Env['DB'],
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
  } as unknown as Env;
}

function explainPlan(sqlite: DatabaseSync, sql: string, ...binds: unknown[]): string[] {
  const rows = sqlite
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...(binds as never[])) as Array<{ detail: string }>;
  return rows.map((r) => String(r.detail || ''));
}

function seedBusinessAndCoa(sqlite: DatabaseSync, businessId: string, nowIso: string): void {
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 1, 'vendor', 1, '{}', 1, ?, 1, 0, ?, ?)`
    )
    .run(businessId, `user_${businessId}`, `${businessId}@example.com`, nowIso, 1_760_000_000);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(`org_${businessId}`, businessId, `Org ${businessId}`, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`le_${businessId}`, `org_${businessId}`, businessId, `LE ${businessId}`, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (
        id, owner_uid, organisation_id, legal_entity_id, business_type, display_name,
        default_branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'main', 'ACTIVE', ?, ?)`
    )
    .run(businessId, businessId, `org_${businessId}`, `le_${businessId}`, `Shop ${businessId}`, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(businessId, `le_${businessId}`, nowIso, nowIso);

  const accounts: Array<[string, string, string, string, string]> = [
    ['1010', 'Cash at Till', 'ASSET', 'DEBIT', 'cash'],
    ['1100', 'Accounts Receivable', 'ASSET', 'DEBIT', 'receivables'],
    ['2100', 'VAT Output Payable', 'LIABILITY', 'CREDIT', 'vat_output'],
    ['2310', 'Tenant Security Deposits', 'LIABILITY', 'CREDIT', 'security_deposits'],
    ['4010', 'Sales Revenue', 'REVENUE', 'CREDIT', 'sales'],
    ['4026', 'Rental & Property Income', 'REVENUE', 'CREDIT', 'rental_revenue'],
    ['5230', 'Operating Expenses', 'EXPENSE', 'DEBIT', 'operating_expense'],
  ];
  for (const [code, name, type, side, role] of accounts) {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, normal_balance,
          level, system_role, is_system, active, is_postable, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 3, ?, 1, 1, 1, ?, ?)`
      )
      .run(businessId, code, name, type, side, side, role, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO coa_system_roles (business_id, role_key, account_code, verification_status, updated_at)
         VALUES (?, ?, ?, 'VERIFIED', ?)`
      )
      .run(businessId, role, code, nowIso);
  }
}

test('1. EXPLAIN QUERY PLAN verifies index usage and eliminates full scans & temp sorts on all WP02-B scheduled queries', () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);

  // Seed realistic cardinality so planner checks actual B-trees
  const nowIso = '2026-12-14T10:00:00.000Z';
  for (let i = 0; i < 120; i += 1) {
    const bizId = `biz_eqp_${i}`;
    seedBusinessAndCoa(sqlite, bizId, nowIso);
    sqlite
      .prepare(
        `INSERT INTO recurring_journal_templates (
          id, business_id, branch_id, name, source_type, memo, lines_json,
          cadence, day_of_month, next_run_date, active, created_at, updated_at
        ) VALUES (?, ?, 'main', 'Rent', 'RECURRING', 'Rent', '[]', 'monthly', 1, '2026-12-28', 1, ?, ?)`
      )
      .run(`rec_${i}`, bizId, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO fixed_assets (
          id, business_id, branch_id, name, asset_category, purchase_date, cost_kes,
          last_depreciated_ym, status, created_at, updated_at
        ) VALUES (?, ?, 'main', 'Van', 'VEHICLES', '2026-01-01', 100000, '2026-12', 'ACTIVE', ?, ?)`
      )
      .run(`fa_${i}`, bizId, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO re_leases (
          id, business_id, branch_id, lease_no, property_id, unit_id, tenant_id,
          start_date, end_date, billing_day, monthly_rent_minor, last_billed_period_ym,
          status, idempotency_key, created_by, created_at, updated_at
        ) VALUES (?, ?, 'main', ?, 'prop1', ?, 'ten1', '2026-01-01', '2027-12-31', 5, 100000, '2026-12', 'ACTIVE', ?, 'u1', ?, ?)`
      )
      .run(`rl_${i}`, bizId, `L-${i}`, `unit_${i}`, `ik_${i}`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO price_alerts (
          id, business_id, branch_id, owner_uid, canonical_id, product_name_snapshot,
          alert_type, target_price_minor, status, created_at, updated_at
        ) VALUES (?, '__consumer__', 'main', ?, 'can_1', 'Sugar 2kg', 'TARGET_PRICE', 30000, 'ACTIVE', ?, ?)`
      )
      .run(`pa_${i}`, `owner_${i}`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO partners (
          id, business_id, branch_id, partner_code, name, status, feed_format, feed_url,
          sync_interval_minutes, last_feed_sync_at, created_at, updated_at
        ) VALUES (?, ?, 'main', ?, ?, 'ACTIVE', 'JSON', 'https://partner.example.com/feed.json', 60, ?, ?, ?)`
      )
      .run(`pt_${i}`, bizId, `P_${i}`, `Partner ${i}`, nowIso, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO jobs (
          id, business_id, branch_id, type, payload, status, attempts, max_attempts,
          next_run_at, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, 'main', 'report_generate', '{}', 'completed', 1, 5, ?, ?, ?, ?)`
      )
      .run(`jc_${i}`, bizId, nowIso, `k_${i}`, nowIso, nowIso);
  }

  // Recurring journals
  const recPlan = explainPlan(
    sqlite,
    `SELECT t.id, t.business_id, t.branch_id, t.next_run_date
     FROM recurring_journal_templates t
     WHERE t.active = 1
       AND t.next_run_date <= ?
       AND NOT EXISTS (
         SELECT 1 FROM jobs j
         WHERE j.business_id = t.business_id
           AND j.type = 'recurring_journal'
           AND j.idempotency_key = ('rec:' || t.id || ':' || t.next_run_date)
       )
     ORDER BY t.next_run_date ASC
     LIMIT 10`,
    '2026-12-14'
  );
  assert.ok(recPlan.some((d) => d.includes('idx_recurring_templates_sched_due')));
  assert.equal(recPlan.some((d) => d.includes('USE TEMP B-TREE FOR ORDER BY')), false);

  // Businesses (nightly GL & monthly backtest)
  const bizGlPlan = explainPlan(
    sqlite,
    `SELECT b.id AS business_id, b.default_branch_id
     FROM businesses b
     WHERE b.status = 'ACTIVE'
       AND NOT EXISTS (
         SELECT 1 FROM jobs j
         WHERE j.business_id = b.id AND j.type = 'gl_integrity_check' AND j.idempotency_key = ?
       )
     LIMIT 10`,
    'nightly_gl:2026-12-14'
  );
  assert.ok(bizGlPlan.some((d) => d.includes('USING COVERING INDEX idx_businesses_status_sched')));

  const bizBtPlan = explainPlan(
    sqlite,
    `SELECT b.id AS business_id, b.default_branch_id
     FROM businesses b
     WHERE b.status IN ('ACTIVE', 'active')
       AND NOT EXISTS (
         SELECT 1 FROM jobs j
         WHERE j.business_id = b.id AND j.type = 'model_backtest_monthly' AND j.idempotency_key = ?
       )
     LIMIT 10`,
    'monthly_backtest:2026-12'
  );
  assert.ok(bizBtPlan.some((d) => d.includes('USING COVERING INDEX idx_businesses_status_sched')));

  // Fixed assets
  const faPlan = explainPlan(
    sqlite,
    `SELECT DISTINCT business_id, branch_id FROM (
       SELECT * FROM (
         SELECT DISTINCT fa.business_id, fa.branch_id FROM fixed_assets fa
         WHERE fa.status IN ('ACTIVE', 'IMPAIRED') AND fa.last_depreciated_ym IS NULL
           AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.business_id = fa.business_id AND j.type = 'fixed_asset_depreciation' AND j.idempotency_key = ?)
         LIMIT 10
       )
       UNION ALL
       SELECT * FROM (
         SELECT DISTINCT fa.business_id, fa.branch_id FROM fixed_assets fa
         WHERE fa.status IN ('ACTIVE', 'IMPAIRED') AND fa.last_depreciated_ym < ?
           AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.business_id = fa.business_id AND j.type = 'fixed_asset_depreciation' AND j.idempotency_key = ?)
         LIMIT 10
       )
     ) LIMIT 10`,
    'monthly_dep:2026-12',
    '2026-12',
    'monthly_dep:2026-12'
  );
  assert.ok(faPlan.some((d) => d.includes('USING COVERING INDEX idx_fixed_assets_dep_sched')));

  // Real estate leases
  const rlPlan = explainPlan(
    sqlite,
    `SELECT DISTINCT business_id, branch_id FROM (
       SELECT * FROM (
         SELECT DISTINCT l.business_id, l.branch_id FROM re_leases l
         WHERE l.status = 'ACTIVE' AND l.last_billed_period_ym IS NULL
           AND l.billing_day <= ? AND l.start_date <= ? AND l.end_date >= ?
           AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.business_id = l.business_id AND j.type = 'real_estate_rent_invoicing' AND j.idempotency_key = ?)
         LIMIT 10
       )
       UNION ALL
       SELECT * FROM (
         SELECT DISTINCT l.business_id, l.branch_id FROM re_leases l
         WHERE l.status = 'ACTIVE' AND l.last_billed_period_ym < ?
           AND l.billing_day <= ? AND l.start_date <= ? AND l.end_date >= ?
           AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.business_id = l.business_id AND j.type = 'real_estate_rent_invoicing' AND j.idempotency_key = ?)
         LIMIT 10
       )
     ) LIMIT 10`,
    14,
    '2026-12-14',
    '2026-12-01',
    're_rent_sched:2026-12',
    '2026-12',
    14,
    '2026-12-14',
    '2026-12-01',
    're_rent_sched:2026-12'
  );
  assert.ok(rlPlan.some((d) => d.includes('USING COVERING INDEX idx_re_leases_rent_sched')));

  // Price alerts existence & ordered eval
  const paExistsPlan = explainPlan(
    sqlite,
    "SELECT 1 AS active_flag FROM price_alerts WHERE status = 'ACTIVE' LIMIT 1"
  );
  assert.ok(paExistsPlan.some((d) => d.includes('USING COVERING INDEX idx_price_alerts_status_updated')));
  const paEvalPlan = explainPlan(
    sqlite,
    "SELECT * FROM price_alerts WHERE status = 'ACTIVE' ORDER BY updated_at DESC LIMIT 50"
  );
  assert.ok(paEvalPlan.some((d) => d.includes('idx_price_alerts_status_updated')));
  assert.equal(paEvalPlan.some((d) => d.includes('USE TEMP B-TREE FOR ORDER BY')), false);

  // Partners due sync
  const partnerPlan = explainPlan(
    sqlite,
    `SELECT id, business_id, branch_id, sync_interval_minutes, last_feed_sync_at
     FROM partners
     WHERE status = 'ACTIVE'
       AND feed_format IN ('CSV', 'JSON', 'XML')
       AND feed_url IS NOT NULL
       AND TRIM(feed_url) != ''
     ORDER BY last_feed_sync_at ASC
     LIMIT 5`
  );
  assert.ok(partnerPlan.some((d) => d.includes('USING COVERING INDEX idx_partners_sync_sched')));
  assert.equal(partnerPlan.some((d) => d.includes('USE TEMP B-TREE FOR ORDER BY')), false);

  // Running lease recovery
  const leasePlan = explainPlan(
    sqlite,
    `UPDATE jobs
     SET status = 'failed', locked_by = NULL, locked_at = NULL, updated_at = ?
     WHERE status = 'running' AND (locked_at IS NULL OR locked_at <= ?)`,
    nowIso,
    '2026-12-14T09:55:00.000Z'
  );
  assert.ok(leasePlan.some((d) => d.includes('idx_jobs_running_lease')));
});

test('2. Empty & repeated idle cron invocations produce zero unnecessary writes', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db, metrics, resetMetrics } = createInstrumentedD1(sqlite);
  const env = makeTestEnv(db);

  // Warm schema verification once
  await runScheduledJobsBatch(env, { nowIso: '2026-12-14T10:00:00.000Z', maxJobs: 10 });
  resetMetrics();

  // Completely empty DB idle 5-min run
  const idleSummary = await runScheduledJobsBatch(env, {
    nowIso: '2026-12-14T10:05:00.000Z',
    maxJobs: 10,
  });
  assert.equal(idleSummary.claimed, 0);
  assert.equal(idleSummary.completed, 0);
  assert.equal(metrics.rowsWritten, 0, 'Empty cron invocation must write 0 rows');
  assert.equal(metrics.rowsReturned, 0, 'Empty cron invocation must read 0 rows');

  // Seed already-billed lease, already-synced partner, and already-triggered hourly price alert sweep
  const nowIso = '2026-12-14T10:05:00.000Z';
  seedBusinessAndCoa(sqlite, 'biz_idle_1', nowIso);
  sqlite
    .prepare(
      `INSERT INTO re_leases (
        id, business_id, branch_id, lease_no, property_id, unit_id, tenant_id,
        start_date, end_date, billing_day, monthly_rent_minor, last_billed_period_ym,
        status, idempotency_key, created_by, created_at, updated_at
      ) VALUES ('rl_idle_1', 'biz_idle_1', 'main', 'L-1', 'p1', 'u1', 't1', '2026-01-01', '2027-01-01', 5, 500000, '2026-12', 'ACTIVE', 'ik_1', 'u1', ?, ?)`
    )
    .run(nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO partners (
        id, business_id, branch_id, partner_code, name, status, feed_format, feed_url,
        sync_interval_minutes, last_feed_sync_at, created_at, updated_at
      ) VALUES ('pt_idle_1', 'biz_idle_1', 'main', 'PT1', 'Fresh Partner', 'ACTIVE', 'JSON', 'https://x.test/f.json', 60, ?, ?, ?)`
    )
    .run('2026-12-14T10:02:00.000Z', nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO price_alerts (
        id, business_id, branch_id, owner_uid, canonical_id, product_name_snapshot,
        alert_type, target_price_minor, status, created_at, updated_at
      ) VALUES ('pa_idle_1', '__consumer__', 'main', 'buyer_1', 'can_idle', 'Sugar', 'TARGET_PRICE', 10000, 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso);

  // First tick of hour 10: enqueues & executes the hourly price_alert_eval job
  await runScheduledJobsBatch(env, { nowIso: '2026-12-14T10:10:00.000Z', maxJobs: 10 });
  resetMetrics();

  // Subsequent tick 5 minutes later in same hour 10: must perform ZERO writes
  const secondTick = await runScheduledJobsBatch(env, {
    nowIso: '2026-12-14T10:15:00.000Z',
    maxJobs: 10,
  });
  assert.equal(secondTick.claimed, 0);
  assert.equal(metrics.rowsWritten, 0, 'Repeated tick with no due work must write 0 rows');
});

test('3. Price alerts: hourly deduplication skips redundant writes without suppressing legitimate new alerts', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db, metrics, resetMetrics } = createInstrumentedD1(sqlite);
  const env = makeTestEnv(db);
  const nowIso = '2026-12-14T11:00:00.000Z';

  sqlite
    .prepare(
      `INSERT INTO canonical_catalog (id, name, canonical_key, department, category, unit, ref_price)
       VALUES ('can_rice_2kg', 'Pishori Rice 2kg', 'pishori_rice_2kg', 'Food', 'Grains', '2kg', 400)`
    )
    .run();
  sqlite
    .prepare(
      `INSERT INTO vendor_listings (
        id, vendor_uid, vendor_username, shop_name, county, town, exact_location,
        product, category, unit, price, units_remaining, updated, canonical_id, verified_b2b_supplier
      ) VALUES ('lst_rice_1', 'seller_1', 'seller1', 'Nairobi Grocer', 'Nairobi', 'Westlands', 'Mall', 'Pishori Rice 2kg', 'Grains', '2kg', 340, 20, ?, 'can_rice_2kg', 1)`
    )
    .run(nowIso);
  sqlite
    .prepare(
      `INSERT INTO price_alerts (
        id, business_id, branch_id, owner_uid, canonical_id, product_name_snapshot,
        alert_type, target_price_minor, baseline_price_minor, county, channel, status, created_at, updated_at
      ) VALUES ('alert_1', '__consumer__', 'main', 'buyer_a', 'can_rice_2kg', 'Pishori Rice 2kg', 'TARGET_PRICE', 35000, 40000, 'Nairobi', 'in_app', 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso);

  // Run 1 at 11:00 -> enqueues hourly sweep -> evaluates alert_1 -> enqueues dispatch -> Run 2 delivers
  const stmts1 = await enqueuePeriodicPriceAlertEvalJobs(db as Env['DB'], '2026-12-14T11:00:00.000Z');
  assert.equal(stmts1.length, 1);
  await runScheduledJobsBatch(env, { nowIso: '2026-12-14T11:00:00.000Z', maxJobs: 10 });
  await runScheduledJobsBatch(env, { nowIso: '2026-12-14T11:01:00.000Z', maxJobs: 10 });

  // Subsequent check within same hour 11 returns [] (0 INSERT OR IGNORE writes)
  resetMetrics();
  const stmts2 = await enqueuePeriodicPriceAlertEvalJobs(db as Env['DB'], '2026-12-14T11:05:00.000Z');
  assert.equal(stmts2.length, 0);
  assert.equal(metrics.writeQueries, 0);

  // Legitimate new alert added mid-hour (11:10) with explicit eval job still triggers & delivers independently
  sqlite
    .prepare(
      `INSERT INTO price_alerts (
        id, business_id, branch_id, owner_uid, canonical_id, product_name_snapshot,
        alert_type, target_price_minor, baseline_price_minor, county, channel, status, created_at, updated_at
      ) VALUES ('alert_2', '__consumer__', 'main', 'buyer_b', 'can_rice_2kg', 'Pishori Rice 2kg', 'TARGET_PRICE', 36000, 40000, 'Nairobi', 'in_app', 'ACTIVE', '2026-12-14T11:10:00.000Z', '2026-12-14T11:10:00.000Z')`
    )
    .run();
  const bus = new D1JobBus(db as Env['DB']);
  await bus.enqueue({
    business_id: '__consumer__',
    branch_id: 'main',
    type: 'price_alert_eval',
    payload: { canonical_id: 'can_rice_2kg', owner_uid: 'buyer_b', alert_id: 'alert_2' },
    idempotency_key: 'new_alert:alert_2',
    run_at: '2026-12-14T11:10:00.000Z',
  });
  await runScheduledJobsBatch(env, { nowIso: '2026-12-14T11:10:00.000Z', maxJobs: 10 });
  await runScheduledJobsBatch(env, { nowIso: '2026-12-14T11:11:00.000Z', maxJobs: 10 });

  const deliveries = sqlite
    .prepare('SELECT alert_id, owner_uid, triggered_price_minor FROM price_alert_deliveries ORDER BY alert_id ASC')
    .all() as Array<{ alert_id: string; owner_uid: string; triggered_price_minor: number }>;
  assert.equal(deliveries.length, 2);
  assert.deepEqual(deliveries.map((d) => d.alert_id), ['alert_1', 'alert_2']);

  // Next hour (12:00) creates a fresh hourly sweep statement cleanly
  const stmtsNextHour = await enqueuePeriodicPriceAlertEvalJobs(db as Env['DB'], '2026-12-14T12:00:00.000Z');
  assert.equal(stmtsNextHour.length, 1);
});

test('3b. Price alert inline dispatch batches delivery writes and notification jobs', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db, metrics, resetMetrics } = createInstrumentedD1(sqlite);
  const env = makeTestEnv(db);
  const nowIso = '2026-12-14T13:00:00.000Z';

  sqlite.prepare(
    `INSERT INTO canonical_catalog (id, name, canonical_key, department, category, unit, ref_price)
     VALUES ('can_alert_batch', 'Synthetic Alert Batch Product', 'synthetic_alert_batch', 'Food', 'Grains', 'unit', 400)`
  ).run();
  sqlite.prepare(
    `INSERT INTO vendor_listings (
      id, vendor_uid, vendor_username, shop_name, county, town, exact_location,
      product, category, unit, price, units_remaining, updated, canonical_id, verified_b2b_supplier
    ) VALUES ('lst_alert_batch', 'seller_batch', 'sellerbatch', 'Nairobi Batch Grocer', 'Nairobi', 'Westlands', 'Mall',
      'Synthetic Alert Batch Product', 'Grains', 'unit', 340, 20, ?, 'can_alert_batch', 1)`
  ).run(nowIso);

  for (let index = 1; index <= 12; index += 1) {
    const suffix = String(index).padStart(2, '0');
    const channel = index % 2 === 0 ? 'email' : 'sms';
    const contact = channel === 'email'
      ? `buyer${suffix}@example.test`
      : `+2547000000${suffix}`;
    sqlite.prepare(
      `INSERT INTO price_alerts (
        id, business_id, branch_id, owner_uid, canonical_id, product_name_snapshot,
        alert_type, target_price_minor, baseline_price_minor, county, channel, recipient_contact,
        status, created_at, updated_at
      ) VALUES (?, '__consumer__', 'main', ?, 'can_alert_batch', 'Synthetic Alert Batch Product',
        'TARGET_PRICE', 35000, 40000, 'Nairobi', ?, ?, 'ACTIVE', ?, ?)`
    ).run(`alert_batch_${suffix}`, `buyer_batch_${suffix}`, channel, contact, nowIso, nowIso);
  }

  resetMetrics();
  const result = await runPriceAlertEvaluation(env, {
    dispatchMode: 'inline',
    nowIso,
    limit: 20,
  });
  assert.equal(result.evaluated_alerts, 12);
  assert.equal(result.triggered_count, 12);
  assert.equal(result.delivered_inline, 12);
  assert.equal(result.triggers.length, 12);
  assert.equal(metrics.batchCalls, 1, 'one atomic D1 batch should commit delivery rows, alert updates and notification jobs for 12 triggers');
  assert.ok(metrics.queriesExecuted <= 30, `expected bounded SQL statement count for 12 triggers, got ${metrics.queriesExecuted}`);

  const deliveries = sqlite.prepare(
    'SELECT id, alert_id, idempotency_key FROM price_alert_deliveries ORDER BY alert_id'
  ).all() as Array<{ id: string; alert_id: string; idempotency_key: string }>;
  assert.equal(deliveries.length, 12);
  assert.equal(new Set(deliveries.map((row) => row.idempotency_key)).size, 12);
  assert.deepEqual(
    [...result.triggers.map((trigger) => trigger.delivery_id)].sort(),
    deliveries.map((row) => row.id).sort(),
    'every returned trigger must point to its persisted delivery row',
  );

  const notificationJobs = sqlite.prepare(
    `SELECT type, idempotency_key FROM jobs
     WHERE type IN ('notify_email', 'notify_sms') ORDER BY id`
  ).all() as Array<{ type: string; idempotency_key: string }>;
  assert.equal(notificationJobs.length, 12);
  assert.equal(notificationJobs.filter((job) => job.type === 'notify_email').length, 6);
  assert.equal(notificationJobs.filter((job) => job.type === 'notify_sms').length, 6);
  assert.equal(new Set(notificationJobs.map((job) => job.idempotency_key)).size, 12);

  const updatedAlerts = sqlite.prepare(
    'SELECT COUNT(*) AS count FROM price_alerts WHERE last_triggered_at = ? AND last_notified_price_minor IS NOT NULL'
  ).get(nowIso) as { count: number };
  assert.equal(updatedAlerts.count, 12);
  sqlite.close();
});

test('3c. Price alert inline dispatch falls back to the original per-trigger path when a D1 batch fails', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db, metrics, resetMetrics } = createInstrumentedD1(sqlite);
  const originalBatch = db.batch.bind(db);
  let failNextBatch = true;
  const wrappedDb = new Proxy(db, {
    get(target, property) {
      if (property === 'batch') {
        return async (statements: Parameters<typeof target.batch>[0]) => {
          if (failNextBatch) {
            failNextBatch = false;
            throw new Error('injected batch failure');
          }
          return originalBatch(statements);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const env = makeTestEnv(wrappedDb);
  const nowIso = '2026-12-14T14:00:00.000Z';

  sqlite.prepare(
    `INSERT INTO canonical_catalog (id, name, canonical_key, department, category, unit, ref_price)
     VALUES ('can_alert_fallback', 'Synthetic Alert Fallback Product', 'synthetic_alert_fallback', 'Food', 'Grains', 'unit', 400)`
  ).run();
  sqlite.prepare(
    `INSERT INTO vendor_listings (
      id, vendor_uid, vendor_username, shop_name, county, town, exact_location,
      product, category, unit, price, units_remaining, updated, canonical_id, verified_b2b_supplier
    ) VALUES ('lst_alert_fallback', 'seller_fallback', 'sellerfallback', 'Nairobi Fallback Grocer', 'Nairobi', 'Westlands', 'Mall',
      'Synthetic Alert Fallback Product', 'Grains', 'unit', 340, 20, ?, 'can_alert_fallback', 1)`
  ).run(nowIso);
  for (let index = 1; index <= 3; index += 1) {
    const suffix = String(index).padStart(2, '0');
    sqlite.prepare(
      `INSERT INTO price_alerts (
        id, business_id, branch_id, owner_uid, canonical_id, product_name_snapshot,
        alert_type, target_price_minor, baseline_price_minor, county, channel, recipient_contact,
        status, created_at, updated_at
      ) VALUES (?, '__consumer__', 'main', ?, 'can_alert_fallback', 'Synthetic Alert Fallback Product',
        'TARGET_PRICE', 35000, 40000, 'Nairobi', 'email', ?, 'ACTIVE', ?, ?)`
    ).run(
      `alert_fallback_${suffix}`,
      `buyer_fallback_${suffix}`,
      `fallback${suffix}@example.test`,
      nowIso,
      nowIso
    );
  }

  resetMetrics();
  const result = await runPriceAlertEvaluation(env, {
    dispatchMode: 'inline',
    nowIso,
    limit: 10,
  });
  assert.equal(result.triggered_count, 3);
  assert.equal(result.delivered_inline, 3);
  assert.equal(metrics.batchCalls, 0, 'failed batch should fall back to per-trigger statements without retrying a batch');

  const deliveries = sqlite.prepare(
    'SELECT COUNT(*) AS count FROM price_alert_deliveries'
  ).get() as { count: number };
  const jobs = sqlite.prepare(
    "SELECT COUNT(*) AS count FROM jobs WHERE type = 'notify_email'"
  ).get() as { count: number };
  assert.equal(deliveries.count, 3);
  assert.equal(jobs.count, 3);
  sqlite.close();
});

test('D1JobBus sidecar statements and queued jobs commit atomically', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db } = createInstrumentedD1(sqlite);
  sqlite.exec('CREATE TABLE sidecar_atomic_test (id TEXT PRIMARY KEY)');
  const bus = new D1JobBus(db as unknown as Env['DB']);
  const baseInput = {
    business_id: 'biz-sidecar',
    branch_id: 'main',
    type: 'notify_email' as const,
    payload: { to: 'atomic@example.test', subject: 'Atomic', body: 'Test' },
  };

  await bus.enqueueBatchWithSidecar(
    [{ ...baseInput, idempotency_key: 'sidecar-atomic-success' }],
    [db.prepare('INSERT INTO sidecar_atomic_test (id) VALUES (?)').bind('only-row')]
  );
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM sidecar_atomic_test').get() as { count: number }).count, 1);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS count FROM jobs WHERE idempotency_key = 'sidecar-atomic-success'").get() as { count: number }).count, 1);

  await assert.rejects(() => bus.enqueueBatchWithSidecar(
    [{ ...baseInput, idempotency_key: 'sidecar-atomic-rollback' }],
    [db.prepare('INSERT INTO sidecar_atomic_test (id) VALUES (?)').bind('only-row')]
  ));
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM sidecar_atomic_test').get() as { count: number }).count, 1);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS count FROM jobs WHERE idempotency_key = 'sidecar-atomic-rollback'").get() as { count: number }).count, 0);
  sqlite.close();
});

test('4. D1JobBus concurrent job claiming is atomic, ordered, and prevents duplicate claims across workers', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db } = createInstrumentedD1(sqlite);
  const busA = new D1JobBus(db as Env['DB']);
  const busB = new D1JobBus(db as Env['DB']);

  const baseMs = Date.parse('2026-12-14T10:00:00.000Z');
  for (let i = 0; i < 15; i += 1) {
    await busA.enqueue({
      business_id: i % 2 === 0 ? 'biz_a' : 'biz_b',
      branch_id: 'main',
      type: 'report_generate',
      payload: { seq: i },
      idempotency_key: `conc_${i}`,
      run_at: new Date(baseMs + i * 1000).toISOString(),
    });
  }

  const nowIso = new Date(baseMs + 30_000).toISOString();
  const [claimedA, claimedB] = await Promise.all([
    busA.claimDueJobs({ limit: 8, workerId: 'worker_A', nowIso }),
    busB.claimDueJobs({ limit: 8, workerId: 'worker_B', nowIso }),
  ]);

  assert.equal(claimedA.length + claimedB.length, 15);
  const idsA = new Set(claimedA.map((j) => j.id));
  const idsB = new Set(claimedB.map((j) => j.id));
  for (const id of idsA) {
    assert.equal(idsB.has(id), false, `Job ${id} was claimed by both workers`);
  }
  // Verify ordering within each claimed batch matches next_run_at ASC
  for (const batch of [claimedA, claimedB]) {
    for (let i = 1; i < batch.length; i += 1) {
      assert.ok(batch[i - 1].next_run_at <= batch[i].next_run_at);
    }
  }
});

test('5. Expired running lease recovery, retry/backoff, max_attempts dead-letter, and stale-worker fencing', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db } = createInstrumentedD1(sqlite);
  const bus = new D1JobBus(db as Env['DB']);

  const t0 = Date.parse('2026-12-14T10:00:00.000Z');
  const t0Iso = new Date(t0).toISOString();

  // Job 1: will stall mid-execution with attempts = 1 / max_attempts = 3
  const j1 = (
    await bus.enqueue({
      business_id: 'biz_lease',
      type: 'report_generate',
      payload: { kind: 'recoverable' },
      idempotency_key: 'lease_rec_1',
      run_at: t0Iso,
      max_attempts: 3,
    })
  ).job;

  // Job 2: max_attempts = 1, will stall and hit dead_letter when lease expires
  const j2 = (
    await bus.enqueue({
      business_id: 'biz_lease',
      type: 'report_generate',
      payload: { kind: 'exhausted' },
      idempotency_key: 'lease_exp_2',
      run_at: t0Iso,
      max_attempts: 1,
    })
  ).job;

  const firstClaim = await bus.claimDueJobs({ limit: 10, workerId: 'worker_dead', nowIso: t0Iso });
  assert.equal(firstClaim.length, 2);
  const claimedJ1 = firstClaim.find((j) => j.id === j1.id)!;
  const claimedJ2 = firstClaim.find((j) => j.id === j2.id)!;
  assert.equal(claimedJ1.attempts, 1);
  assert.equal(claimedJ2.attempts, 1);

  // Before lease timeout (t0 + 2 min): another worker must NOT steal active leases
  const earlyClaim = await bus.claimDueJobs({
    limit: 10,
    workerId: 'worker_other',
    nowIso: new Date(t0 + 120_000).toISOString(),
    leaseTimeoutMs: 300_000,
  });
  assert.equal(earlyClaim.length, 0);

  // After lease timeout (t0 + 6 min): worker_recovery recovers j1 (attempts becomes 2) and dead-letters j2
  const recoveryIso = new Date(t0 + 360_000).toISOString();
  const recoveredClaim = await bus.claimDueJobs({
    limit: 10,
    workerId: 'worker_recovery',
    nowIso: recoveryIso,
    leaseTimeoutMs: 300_000,
  });
  assert.equal(recoveredClaim.length, 1);
  assert.equal(recoveredClaim[0].id, j1.id);
  assert.equal(recoveredClaim[0].attempts, 2);
  assert.equal(recoveredClaim[0].locked_by, 'worker_recovery');

  const j2Row = await bus.getById(j2.id, 'biz_lease');
  assert.equal(j2Row?.status, 'dead_letter');
  assert.equal(j2Row?.attempts, 1);

  // Stale worker_dead belatedly calling markFailedOrDeadLetter must NOT clobber worker_recovery's active lease
  await bus.markFailedOrDeadLetter({
    job: claimedJ1,
    errorMessage: 'stale worker error',
    nowMs: t0 + 365_000,
  });
  const stillLocked = await bus.getById(j1.id, 'biz_lease');
  assert.equal(stillLocked?.status, 'running');
  assert.equal(stillLocked?.locked_by, 'worker_recovery');

  // Now worker_recovery fails legitimately -> enters failed + exponential backoff
  const failMs = t0 + 370_000;
  const backoffSec = computeRetryBackoffSeconds(2); // 60s
  const transition = await bus.markFailedOrDeadLetter({
    job: recoveredClaim[0],
    errorMessage: 'transient downstream timeout',
    nowMs: failMs,
  });
  assert.equal(transition.status, 'failed');
  assert.equal(transition.next_run_at, new Date(failMs + backoffSec * 1000).toISOString());

  // Before backoff elapses: NOT claimable
  const beforeBackoff = await bus.claimDueJobs({
    limit: 10,
    workerId: 'worker_retry',
    nowIso: new Date(failMs + (backoffSec - 5) * 1000).toISOString(),
  });
  assert.equal(beforeBackoff.length, 0);

  // After backoff elapses: claimable and completes
  const afterBackoffIso = new Date(failMs + (backoffSec + 1) * 1000).toISOString();
  const afterBackoff = await bus.claimDueJobs({
    limit: 10,
    workerId: 'worker_retry',
    nowIso: afterBackoffIso,
  });
  assert.equal(afterBackoff.length, 1);
  assert.equal(afterBackoff[0].attempts, 3);
  await bus.markCompleted({
    job: afterBackoff[0],
    output: { ok: true },
    nowIso: afterBackoffIso,
  });
  const finalRow = await bus.getById(j1.id, 'biz_lease');
  assert.equal(finalRow?.status, 'completed');
});

test('6. Recurring journals, real-estate leases, partner sync priority, and tenant isolation preserve exact domain correctness', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db, metrics, resetMetrics } = createInstrumentedD1(sqlite);
  const env = makeTestEnv(db);
  const nowIso = '2026-12-14T02:00:00.000Z';

  seedBusinessAndCoa(sqlite, 'biz_alpha', nowIso);
  seedBusinessAndCoa(sqlite, 'biz_beta', nowIso);

  // Recurring templates for two separate tenants
  sqlite
    .prepare(
      `INSERT INTO recurring_journal_templates (
        id, business_id, branch_id, name, source_type, memo, lines_json,
        cadence, day_of_month, next_run_date, active, verification_status, created_by, created_at, updated_at
      ) VALUES (
        'tpl_alpha', 'biz_alpha', 'main', 'Alpha Rent Expense', 'RECURRING', 'Monthly rent',
        '[{"account_code":"5230","debit_minor":250000,"credit_minor":0},{"account_code":"1010","debit_minor":0,"credit_minor":250000}]',
        'monthly', 14, '2026-12-14', 1, 'VERIFIED', 'owner_a', ?, ?
      )`
    )
    .run(nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO recurring_journal_templates (
        id, business_id, branch_id, name, source_type, memo, lines_json,
        cadence, day_of_month, next_run_date, active, verification_status, created_by, created_at, updated_at
      ) VALUES (
        'tpl_beta', 'biz_beta', 'main', 'Beta Utility Expense', 'RECURRING', 'Monthly power',
        '[{"account_code":"5230","debit_minor":90000,"credit_minor":0},{"account_code":"1010","debit_minor":0,"credit_minor":90000}]',
        'monthly', 14, '2026-12-14', 1, 'VERIFIED', 'owner_b', ?, ?
      )`
    )
    .run(nowIso, nowIso);

  // Real estate lease for biz_alpha only (due billing_day = 5 <= 14) + future billing_day lease (25)
  sqlite
    .prepare(
      `INSERT INTO re_properties (id, business_id, branch_id, property_code, name, property_type, listing_mode, active, created_by, created_at, updated_at)
       VALUES ('prop_a', 'biz_alpha', 'main', 'PA', 'Alpha Plaza', 'RESIDENTIAL', 'MANAGED_RENTAL', 1, 'owner_a', ?, ?)`
    )
    .run(nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO re_units (id, business_id, branch_id, property_id, unit_code, unit_name, unit_type, monthly_rent_minor, occupancy_status, created_at, updated_at)
       VALUES ('unit_a1', 'biz_alpha', 'main', 'prop_a', 'A1', 'Unit A1', 'APARTMENT', 400000, 'OCCUPIED', ?, ?),
              ('unit_a2', 'biz_alpha', 'main', 'prop_a', 'A2', 'Unit A2', 'APARTMENT', 300000, 'OCCUPIED', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO re_tenants (id, business_id, branch_id, tenant_code, full_name, active, created_by, created_at, updated_at)
       VALUES ('ten_a1', 'biz_alpha', 'main', 'T1', 'Alice', 1, 'owner_a', ?, ?)`
    )
    .run(nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO re_leases (
        id, business_id, branch_id, lease_no, property_id, unit_id, tenant_id,
        start_date, end_date, billing_day, monthly_rent_minor, service_charge_minor,
        tax_ty_cd, status, idempotency_key, created_by, created_at, updated_at
      ) VALUES
        ('lease_due', 'biz_alpha', 'main', 'L-DUE', 'prop_a', 'unit_a1', 'ten_a1', '2026-01-01', '2027-12-31', 5, 400000, 0, 'D', 'ACTIVE', 'lk_1', 'owner_a', ?, ?),
        ('lease_future', 'biz_alpha', 'main', 'L-FUT', 'prop_a', 'unit_a2', 'ten_a1', '2026-01-01', '2027-12-31', 25, 300000, 0, 'D', 'ACTIVE', 'lk_2', 'owner_a', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  // Partners with distinct sync ordering (NULL first, then oldest timestamp)
  sqlite
    .prepare(
      `INSERT INTO partners (
        id, business_id, branch_id, partner_code, name, status, feed_format, feed_url,
        sync_interval_minutes, last_feed_sync_at, created_at, updated_at
      ) VALUES
        ('pt_oldest', 'biz_alpha', 'main', 'PO', 'Oldest Sync', 'ACTIVE', 'CSV', 'https://x.test/old.csv', 60, '2026-12-14T00:00:00.000Z', ?, ?),
        ('pt_null', 'biz_beta', 'main', 'PN', 'Never Synced', 'ACTIVE', 'JSON', 'https://x.test/null.json', 60, NULL, ?, ?),
        ('pt_fresh', 'biz_alpha', 'main', 'PF', 'Fresh Sync', 'ACTIVE', 'XML', 'https://x.test/fresh.xml', 60, '2026-12-14T01:45:00.000Z', ?, ?),
        ('pt_paused', 'biz_alpha', 'main', 'PP', 'Paused Partner', 'PAUSED', 'JSON', 'https://x.test/paused.json', 60, NULL, ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso, nowIso, nowIso, nowIso, nowIso);

  resetMetrics();
  const partnerStmts = await enqueueDuePartnerFeedSyncJobs(db as Env['DB'], nowIso);
  assert.equal(
    metrics.sqlLog.filter((sql) => sql.includes('FROM jobs') && sql.includes("type = 'partner_feed_sync'")).length,
    1,
    'due partner jobs should be checked with one set-based existence query'
  );
  assert.equal(metrics.readQueries, 2, 'partner scan plus one batched job lookup');
  assert.equal(partnerStmts.length, 2, 'Only never-synced and >60m stale ACTIVE partners should enqueue');
  // Calling again in same bucket must return []
  await (db as { batch: (s: unknown[]) => Promise<unknown> }).batch(partnerStmts);
  const partnerJobs = sqlite
    .prepare("SELECT business_id, idempotency_key, payload FROM jobs WHERE type = 'partner_feed_sync' ORDER BY rowid ASC")
    .all() as Array<{ business_id: string; idempotency_key: string; payload: string }>;
  assert.equal(JSON.parse(partnerJobs[0].payload).partner_id, 'pt_null');
  assert.equal(JSON.parse(partnerJobs[1].payload).partner_id, 'pt_oldest');
  assert.equal(partnerJobs[0].business_id, 'biz_beta');
  assert.equal(partnerJobs[1].business_id, 'biz_alpha');

  resetMetrics();
  const partnerStmtsDup = await enqueueDuePartnerFeedSyncJobs(db as Env['DB'], nowIso);
  assert.equal(
    metrics.sqlLog.filter((sql) => sql.includes('FROM jobs') && sql.includes("type = 'partner_feed_sync'")).length,
    1
  );
  assert.equal(partnerStmtsDup.length, 0);

  // Mark those test partners as synced so runScheduledJobsBatch tests recurring journals & leases cleanly
  sqlite
    .prepare("UPDATE partners SET last_feed_sync_at = ? WHERE id IN ('pt_null', 'pt_oldest')")
    .run(nowIso);
  sqlite.prepare("DELETE FROM jobs WHERE type = 'partner_feed_sync'").run();

  const batchSummary = await runScheduledJobsBatch(env, {
    nowIso,
    maxJobs: 10,
    forceNightlyIntegrity: false,
  });
  assert.equal(batchSummary.completed, 3); // 2 recurring journals + 1 rent invoicing job

  // Verify tenant-isolated recurring journal postings and advanced next_run_date
  const alphaJournals = sqlite
    .prepare("SELECT source_id, total_debit_minor FROM journal_entries WHERE business_id = 'biz_alpha' AND source_type = 'RECURRING'")
    .all() as Array<{ source_id: string; total_debit_minor: number }>;
  const betaJournals = sqlite
    .prepare("SELECT source_id, total_debit_minor FROM journal_entries WHERE business_id = 'biz_beta' AND source_type = 'RECURRING'")
    .all() as Array<{ source_id: string; total_debit_minor: number }>;
  assert.equal(alphaJournals.length, 1);
  assert.equal(alphaJournals[0].total_debit_minor, 250000);
  assert.equal(betaJournals.length, 1);
  assert.equal(betaJournals[0].total_debit_minor, 90000);

  const nextAlphaTpl = sqlite
    .prepare("SELECT next_run_date FROM recurring_journal_templates WHERE id = 'tpl_alpha'")
    .get() as { next_run_date: string };
  assert.equal(nextAlphaTpl.next_run_date, '2027-01-14');

  // Verify lease invoicing created invoice ONLY for lease_due, NOT lease_future, and isolated to biz_alpha
  const invoices = sqlite
    .prepare('SELECT business_id, lease_id, total_minor FROM re_invoices')
    .all() as Array<{ business_id: string; lease_id: string; total_minor: number }>;
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].business_id, 'biz_alpha');
  assert.equal(invoices[0].lease_id, 'lease_due');
  assert.equal(invoices[0].total_minor, 400000);

  // Re-running scheduled batch 5 minutes later must produce 0 writes & 0 duplicate invoices/journals
  resetMetrics();
  const secondRun = await runScheduledJobsBatch(env, {
    nowIso: '2026-12-14T02:05:00.000Z',
    maxJobs: 10,
    forceNightlyIntegrity: false,
  });
  assert.equal(secondRun.claimed, 0);
  assert.equal(metrics.rowsWritten, 0);
});

test('7. Reproducible before-vs-after synthetic benchmark measures queries, rows read/returned, rows written, and execution time', async () => {
  // Build two identical synthetic DBs:
  // - Baseline: pre-0087 schema (drop 0087 indexes) running pre-WP02-B queries & sequential claim
  // - Optimized: post-0087 schema running WP02-B optimized queries & atomic claim
  const buildSyntheticDb = (withWp02bIndexes: boolean) => {
    const sqlite = new DatabaseSync(':memory:');
    applySqliteMigrations(sqlite);
    if (!withWp02bIndexes) {
      sqlite.exec(`
        DROP INDEX IF EXISTS idx_recurring_templates_sched_due;
        DROP INDEX IF EXISTS idx_businesses_status_sched;
        DROP INDEX IF EXISTS idx_fixed_assets_dep_sched;
        DROP INDEX IF EXISTS idx_re_leases_rent_sched;
        DROP INDEX IF EXISTS idx_price_alerts_status_updated;
        DROP INDEX IF EXISTS idx_partners_sync_sched;
        DROP INDEX IF EXISTS idx_jobs_running_lease;
      `);
    }

    const baseIso = '2026-12-14T10:00:00.000Z';
    const freshSyncIso = '2026-12-14T09:50:00.000Z';
    const bizCount = 2000;
    sqlite.exec('BEGIN');
    const insBiz = sqlite.prepare(
      `INSERT INTO businesses (
        id, owner_uid, organisation_id, legal_entity_id, business_type, display_name,
        default_branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'Retail', ?, 'main', 'ACTIVE', ?, ?)`
    );
    const insTpl = sqlite.prepare(
      `INSERT INTO recurring_journal_templates (
        id, business_id, branch_id, name, source_type, memo, lines_json,
        cadence, day_of_month, next_run_date, active, created_at, updated_at
      ) VALUES (?, ?, 'main', 'T', 'RECURRING', 'M', '[]', 'monthly', 20, '2026-12-20', 1, ?, ?)`
    );
    const insFa = sqlite.prepare(
      `INSERT INTO fixed_assets (
        id, business_id, branch_id, name, asset_category, purchase_date, cost_kes,
        last_depreciated_ym, status, created_at, updated_at
      ) VALUES (?, ?, 'main', 'Asset', 'EQUIPMENT', '2026-01-01', 50000, '2026-12', 'ACTIVE', ?, ?)`
    );
    const insRl = sqlite.prepare(
      `INSERT INTO re_leases (
        id, business_id, branch_id, lease_no, property_id, unit_id, tenant_id,
        start_date, end_date, billing_day, monthly_rent_minor, last_billed_period_ym,
        status, idempotency_key, created_by, created_at, updated_at
      ) VALUES (?, ?, 'main', ?, 'p', ?, 't', '2026-01-01', '2027-12-31', 5, 250000, '2026-12', 'ACTIVE', ?, 'u', ?, ?)`
    );
    const insPa = sqlite.prepare(
      `INSERT INTO price_alerts (
        id, business_id, branch_id, owner_uid, canonical_id, product_name_snapshot,
        alert_type, target_price_minor, status, created_at, updated_at
      ) VALUES (?, '__consumer__', 'main', ?, 'can_1', 'Item', 'TARGET_PRICE', 10000, 'ACTIVE', ?, ?)`
    );
    const insPt = sqlite.prepare(
      `INSERT INTO partners (
        id, business_id, branch_id, partner_code, name, status, feed_format, feed_url,
        sync_interval_minutes, last_feed_sync_at, created_at, updated_at
      ) VALUES (?, ?, 'main', ?, ?, 'ACTIVE', 'JSON', 'https://x.test/f.json', 60, ?, ?, ?)`
    );
    const insJob = sqlite.prepare(
      `INSERT INTO jobs (
        id, business_id, branch_id, type, payload, status, attempts, max_attempts,
        next_run_at, idempotency_key, created_at, updated_at
      ) VALUES
        (?, ?, 'main', 'gl_integrity_check', '{}', 'completed', 1, 5, ?, 'nightly_gl:2026-12-14', ?, ?),
        (?, ?, 'main', 'report_generate', '{}', 'completed', 1, 5, ?, ?, ?, ?)`
    );

    for (let i = 0; i < bizCount; i += 1) {
      const bizId = `bench_biz_${i}`;
      insBiz.run(bizId, `u_${i}`, `org_${i}`, `le_${i}`, `Shop ${i}`, baseIso, baseIso);
      insTpl.run(`btpl_${i}`, bizId, baseIso, baseIso);
      for (let a = 0; a < 2; a += 1) {
        insFa.run(`bfa_${i}_${a}`, bizId, baseIso, baseIso);
      }
      for (let l = 0; l < 2; l += 1) {
        insRl.run(`brl_${i}_${l}`, bizId, `L-${i}-${l}`, `u_${i}_${l}`, `ik_${i}_${l}`, baseIso, baseIso);
      }
      insPa.run(`bpa_${i}`, `bo_${i}`, baseIso, baseIso);
      insPt.run(`bpt_${i}`, bizId, `PC_${i}`, `Partner ${i}`, freshSyncIso, baseIso, baseIso);
      insJob.run(
        `bj_gl_${i}`,
        bizId,
        baseIso,
        baseIso,
        baseIso,
        `bj_hist_${i}`,
        bizId,
        baseIso,
        `hist_${i}`,
        baseIso,
        baseIso
      );
    }
    // Existing hourly price_alert_sweep already queued in hour 10
    sqlite
      .prepare(
        `INSERT INTO jobs (
          id, business_id, branch_id, type, payload, status, attempts, max_attempts,
          next_run_at, idempotency_key, created_at, updated_at
        ) VALUES ('job_palert_2026121410', '__consumer__', 'main', 'price_alert_eval', '{}', 'completed', 1, 5, ?, 'price_alert_sweep:2026-12-14T10', ?, ?)`
      )
      .run(baseIso, baseIso, baseIso);
    sqlite.exec('COMMIT');
    return sqlite;
  };

  // Pre-WP02-B baseline scheduled runner (exact pre-optimization SQL)
  async function runBaselineIdleCron(db: ReturnType<typeof createInstrumentedD1>['db'], nowIso: string) {
    const todayDate = nowIso.slice(0, 10);
    const periodYm = todayDate.slice(0, 7);
    const currentDay = Number(todayDate.slice(8, 10));
    await db
      .prepare(
        `SELECT id, business_id, branch_id, next_run_date
         FROM recurring_journal_templates
         WHERE active = 1 AND next_run_date <= ?
         ORDER BY next_run_date ASC LIMIT 10`
      )
      .bind(todayDate)
      .all();
    await db
      .prepare(
        `SELECT l.id AS line_id, l.schedule_id, l.business_id, s.branch_id, l.release_date
         FROM accounting_schedule_lines l
         JOIN accounting_schedules s ON s.id = l.schedule_id AND s.business_id = l.business_id
         WHERE l.status = 'PENDING' AND s.status = 'ACTIVE' AND l.release_date <= ?
           AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.business_id = l.business_id AND j.type = 'schedule_release' AND j.idempotency_key = ('sched_line:' || l.id))
         ORDER BY l.release_date ASC LIMIT 10`
      )
      .bind(todayDate)
      .all();
    await db
      .prepare(
        `SELECT DISTINCT l.business_id, l.branch_id
         FROM re_leases l
         WHERE l.status = 'ACTIVE' AND l.start_date <= ? AND l.end_date >= ? AND l.billing_day <= ?
           AND COALESCE(l.last_billed_period_ym, '') != ?
           AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.business_id = l.business_id AND j.type = 'real_estate_rent_invoicing' AND j.idempotency_key = ?)
         LIMIT 10`
      )
      .bind(todayDate, `${periodYm}-01`, currentDay, periodYm, `re_rent_sched:${periodYm}`)
      .all();
    const paCnt = await db
      .prepare("SELECT COUNT(*) AS cnt FROM price_alerts WHERE status = 'ACTIVE' LIMIT 1")
      .first<{ cnt: number }>();
    if (paCnt && paCnt.cnt > 0) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO jobs (
            id, business_id, branch_id, type, payload, status, attempts, max_attempts,
            next_run_at, idempotency_key, last_error, created_at, updated_at
          ) VALUES (?, '__consumer__', 'main', 'price_alert_eval', '{}', 'pending', 0, 5, ?, ?, NULL, ?, ?)`
        )
        .bind('job_palert_2026121410', nowIso, 'price_alert_sweep:2026-12-14T10', nowIso, nowIso)
        .run();
    }
    await db
      .prepare(
        `SELECT id, business_id, branch_id, sync_interval_minutes, last_feed_sync_at
         FROM partners
         WHERE status = 'ACTIVE' AND feed_format IN ('CSV', 'JSON', 'XML')
           AND feed_url IS NOT NULL AND TRIM(feed_url) != ''
         ORDER BY COALESCE(last_feed_sync_at, '') ASC LIMIT 5`
      )
      .all();
    await db
      .prepare(
        `SELECT * FROM workflow_instances
         WHERE status = 'PENDING' AND escalation_due_at IS NOT NULL AND escalation_due_at <= ?
         ORDER BY escalation_due_at ASC LIMIT 10`
      )
      .bind(nowIso)
      .all();
    await db
      .prepare(
        `SELECT * FROM jobs WHERE status IN ('pending', 'failed') AND next_run_at <= ?
         ORDER BY next_run_at ASC LIMIT 10`
      )
      .bind(nowIso)
      .all();
  }

  async function runBaselineClaim10(db: ReturnType<typeof createInstrumentedD1>['db'], nowIso: string) {
    const due = await db
      .prepare(
        `SELECT * FROM jobs WHERE status IN ('pending', 'failed') AND next_run_at <= ?
         ORDER BY next_run_at ASC LIMIT 10`
      )
      .bind(nowIso)
      .all<{ id: string }>();
    for (const c of due.results || []) {
      await db
        .prepare(
          `UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_by = 'w_base', locked_at = ?, updated_at = ?
           WHERE id = ? AND status IN ('pending', 'failed') AND next_run_at <= ?`
        )
        .bind(nowIso, nowIso, c.id, nowIso)
        .run();
    }
    return (due.results || []).length;
  }

  // 1) Benchmark Idle 5-minute cron (10 iterations)
  const baseIdleSqlite = buildSyntheticDb(false);
  const optIdleSqlite = buildSyntheticDb(true);
  const baseIdleD1 = createInstrumentedD1(baseIdleSqlite);
  const optIdleD1 = createInstrumentedD1(optIdleSqlite);
  const optEnv = makeTestEnv(optIdleD1.db);

  // Warm both sides identically, so neither side pays first-call cost in the measured runs.
  await runScheduledJobsBatch(optEnv, { nowIso: '2026-12-14T10:05:00.000Z', maxJobs: 10 });
  await runBaselineIdleCron(baseIdleD1.db, '2026-12-14T10:05:00.000Z');
  baseIdleD1.resetMetrics();
  optIdleD1.resetMetrics();

  // Counted pass: the deterministic query and row metrics are read from this single pass only.
  for (let i = 0; i < 10; i += 1) {
    await runBaselineIdleCron(baseIdleD1.db, '2026-12-14T10:15:00.000Z');
  }
  for (let i = 0; i < 10; i += 1) {
    await runScheduledJobsBatch(optEnv, { nowIso: '2026-12-14T10:15:00.000Z', maxJobs: 10 });
  }

  // Baseline still executes 10 ignored INSERT OR IGNORE writes & scans price_alerts/re_leases/partners.
  // Optimized executes 0 INSERTs (reclaim + claim UPDATEs modify 0 rows when queue is idle).
  assert.equal(baseIdleD1.metrics.writeQueries, 10);
  assert.equal(
    optIdleD1.metrics.sqlLog.filter((s) => /^INSERT\b/i.test(s)).length,
    0,
    'Optimized idle cron must execute 0 INSERT queries'
  );
  assert.equal(optIdleD1.metrics.rowsWritten, 0);

  // Timing: five interleaved trials per side, each trial is 10 iterations. The best trial of each side is compared,
  // so one trial slowed by scheduler contention (for example, the full suite running in parallel) cannot decide it.
  // The comparison itself is unchanged: optimized must be faster than baseline.
  const baseTrials: number[] = [];
  const optTrials: number[] = [];
  for (let trial = 0; trial < 5; trial += 1) {
    const tb = performance.now();
    for (let i = 0; i < 10; i += 1) {
      await runBaselineIdleCron(baseIdleD1.db, '2026-12-14T10:15:00.000Z');
    }
    baseTrials.push(performance.now() - tb);
    const to = performance.now();
    for (let i = 0; i < 10; i += 1) {
      await runScheduledJobsBatch(optEnv, { nowIso: '2026-12-14T10:15:00.000Z', maxJobs: 10 });
    }
    optTrials.push(performance.now() - to);
  }
  const baseIdleMs = Math.min(...baseTrials);
  const optIdleMs = Math.min(...optTrials);
  assert.ok(
    optIdleMs < baseIdleMs,
    `Expected optimized idle cron (${optIdleMs.toFixed(2)}ms) < baseline (${baseIdleMs.toFixed(2)}ms); trials base=[${baseTrials.map((t) => t.toFixed(1)).join(', ')}] opt=[${optTrials.map((t) => t.toFixed(1)).join(', ')}]`
  );

  // 2) Benchmark Claiming 10 due jobs (10 iterations x 10 jobs = 100 jobs)
  const baseClaimSqlite = buildSyntheticDb(false);
  const optClaimSqlite = buildSyntheticDb(true);
  for (let i = 0; i < 100; i += 1) {
    const sql = `INSERT INTO jobs (id, business_id, branch_id, type, payload, status, attempts, max_attempts, next_run_at, idempotency_key, created_at, updated_at)
                 VALUES (?, ?, 'main', 'report_generate', '{}', 'pending', 0, 5, ?, ?, '2026-12-14T09:00:00.000Z', '2026-12-14T09:00:00.000Z')`;
    const ts = `2026-12-14T10:00:${String(i % 60).padStart(2, '0')}.000Z`;
    baseClaimSqlite.prepare(sql).run(`cj_${i}`, `bench_biz_${i}`, ts, `ck_${i}`);
    optClaimSqlite.prepare(sql).run(`cj_${i}`, `bench_biz_${i}`, ts, `ck_${i}`);
  }

  const baseClaimD1 = createInstrumentedD1(baseClaimSqlite);
  const optClaimD1 = createInstrumentedD1(optClaimSqlite);
  const optBus = new D1JobBus(optClaimD1.db as Env['DB']);

  const tcBaseStart = performance.now();
  for (let round = 0; round < 10; round += 1) {
    const n = await runBaselineClaim10(baseClaimD1.db, '2026-12-14T10:05:00.000Z');
    assert.equal(n, 10);
  }
  const baseClaimMs = performance.now() - tcBaseStart;

  const tcOptStart = performance.now();
  for (let round = 0; round < 10; round += 1) {
    const claimed = await optBus.claimDueJobs({
      limit: 10,
      workerId: 'w_opt',
      nowIso: '2026-12-14T10:05:00.000Z',
    });
    assert.equal(claimed.length, 10);
  }
  const optClaimMs = performance.now() - tcOptStart;

  assert.equal(baseClaimD1.metrics.queriesExecuted, 110); // 10 * (1 SELECT + 10 UPDATEs)
  assert.equal(optClaimD1.metrics.queriesExecuted, 20); // 10 * (1 reclaim + 1 atomic claim)
  assert.equal(optClaimD1.metrics.rowsWritten, 100);
  assert.ok(optClaimD1.metrics.queriesExecuted < baseClaimD1.metrics.queriesExecuted);

  console.log(
    JSON.stringify(
      {
        benchmark: 'wp02b_synthetic_2000_businesses',
        idle_cron_10x: {
          baseline: {
            queries: baseIdleD1.metrics.queriesExecuted,
            write_queries: baseIdleD1.metrics.writeQueries,
            rows_returned: baseIdleD1.metrics.rowsReturned,
            rows_written: baseIdleD1.metrics.rowsWritten,
            duration_ms: Number(baseIdleMs.toFixed(2)),
          },
          optimized: {
            queries: optIdleD1.metrics.queriesExecuted,
            write_queries: optIdleD1.metrics.writeQueries,
            rows_returned: optIdleD1.metrics.rowsReturned,
            rows_written: optIdleD1.metrics.rowsWritten,
            duration_ms: Number(optIdleMs.toFixed(2)),
          },
        },
        claim_10_jobs_10x: {
          baseline: {
            queries: baseClaimD1.metrics.queriesExecuted,
            rows_returned: baseClaimD1.metrics.rowsReturned,
            rows_written: baseClaimD1.metrics.rowsWritten,
            duration_ms: Number(baseClaimMs.toFixed(2)),
          },
          optimized: {
            queries: optClaimD1.metrics.queriesExecuted,
            rows_returned: optClaimD1.metrics.rowsReturned,
            rows_written: optClaimD1.metrics.rowsWritten,
            duration_ms: Number(optClaimMs.toFixed(2)),
          },
        },
      },
      null,
      2
    )
  );
});


test('8. enqueueBatch persists up to 50 jobs with one D1 batch and preserves idempotent result order', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db, metrics, resetMetrics } = createInstrumentedD1(sqlite);
  const nowIso = '2026-12-19T00:00:00.000Z';
  sqlite.prepare(
    `INSERT INTO jobs (
      id, business_id, branch_id, type, payload, status, attempts, max_attempts,
      next_run_at, idempotency_key, created_at, updated_at
    ) VALUES (?, ?, 'main', 'report_generate', '{}', 'pending', 0, 5, ?, ?, ?, ?)`
  ).run('job_existing', 'biz_batch', nowIso, 'existing-key', nowIso, nowIso);

  const bus = new D1JobBus(db as Env['DB']);
  resetMetrics();
  const results = await bus.enqueueBatch([
    { business_id: 'biz_batch', branch_id: 'main', type: 'report_generate', payload: { report: 'a' }, idempotency_key: 'new-key' },
    { business_id: 'biz_batch', branch_id: 'main', type: 'report_generate', payload: { report: 'duplicate' }, idempotency_key: 'new-key' },
    { business_id: 'biz_batch', branch_id: 'main', type: 'report_generate', payload: { report: 'existing' }, idempotency_key: 'existing-key' },
    { business_id: 'biz_batch', branch_id: 'main', type: 'gl_integrity_check', payload: { period: '2026-12' }, idempotency_key: 'new-gl-key' },
  ]);

  assert.equal(results.length, 4);
  assert.deepEqual(results.map((r) => r.deduplicated), [false, true, true, false]);
  assert.equal(results[0].job.id, results[1].job.id);
  assert.equal(results[2].job.id, 'job_existing');
  assert.equal(new Set(results.map((r) => r.job.id)).size, 3);
  assert.equal(metrics.batchCalls, 1);
  assert.equal(metrics.queriesExecuted, 5, 'four INSERT attempts plus one consolidated SELECT');
  assert.equal(metrics.rowsWritten, 2, 'only the two new idempotency keys should insert');
});

test('enqueueBatch rejects more than 50 inputs without silently dropping jobs or writing partial work', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const { db, metrics, resetMetrics } = createInstrumentedD1(sqlite);
  const bus = new D1JobBus(db as Env['DB']);
  const inputs = Array.from({ length: 51 }, (_, index) => ({
    business_id: 'biz_batch_overflow',
    branch_id: 'main',
    type: 'report_generate' as const,
    payload: { report: index },
    idempotency_key: `overflow-${index}`,
  }));

  resetMetrics();
  await assert.rejects(
    () => bus.enqueueBatch(inputs),
    /enqueueBatch accepts at most 50 jobs per call/,
  );
  assert.equal(metrics.queriesExecuted, 0, 'oversized batches must be rejected before any SQL is issued');
  assert.equal(metrics.rowsWritten, 0, 'oversized batches must not partially persist jobs');
  assert.equal(
    sqlite.prepare('SELECT COUNT(*) AS count FROM jobs WHERE business_id = ?')
      .get('biz_batch_overflow')?.count,
    0,
  );
  sqlite.close();
});



test('accounting schedule next-pending lookup uses the dedicated business/schedule/status/sequence index', () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const plan = explainPlan(
    sqlite,
    `SELECT release_date FROM accounting_schedule_lines
     WHERE business_id = ? AND schedule_id = ? AND status = 'PENDING'
     ORDER BY seq ASC LIMIT 1`,
    'biz_schedule_index',
    'schedule_index'
  );
  assert.ok(
    plan.some((detail) => detail.includes('idx_accounting_sched_lines_schedule_pending_seq')),
    plan.join('\n')
  );
  assert.equal(plan.some((detail) => detail.includes('USE TEMP B-TREE FOR ORDER BY')), false);
  sqlite.close();
});
