import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(boundOrEmpty(st.bound) as never[])) as { changes?: number };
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
}

function boundOrEmpty(vals: unknown[]): unknown[] {
  return Array.isArray(vals) ? vals : [];
}

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  const migDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
    sqlite.exec(sql);
  }
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    shopName?: string;
    tier?: 'free' | 'growth' | 'business' | 'enterprise';
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = opts.shopName || `${opts.username} Shop`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Nairobi CBD',
    exact_location: 'Kenyatta Ave',
    business_type: 'retail_duka',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const tier = opts.tier || 'enterprise';
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [
      {
        id: `sku_${opts.uid}_1`,
        name: 'Sugar 2kg',
        category: 'Groceries',
        unit: 'pack',
        cost_price: 180,
        sell_price: 250,
        units_remaining: 50,
        reorder_level: 5,
        published: true,
        updated: nowIso,
      },
    ],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: tier,
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'test-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(opts.uid, statePayload, nowIso);

  sqlite
    .prepare(
      `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'retail_duka', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function apiJson(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  urlPath: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> }
) {
  const method = init?.method || 'GET';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.headers || {}),
  };
  const res = await workerApp.fetch(
    new Request(`https://example.workers.dev${urlPath}`, {
      method,
      headers,
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
    env
  );
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

test('Ledger & reporting: newly posted journals update integer *_minor fields and appear accurately in v2 and legacy reports', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const token = 'tok_biz_alpha_1';
  seedVendorTenant(sqlite, { uid: 'biz_alpha', username: 'alpha_shop', token, tier: 'enterprise' });

  // 1. Post manual journal via legacy ERP route (123.45 KES -> 12345 minor)
  const manualRes = await apiJson(env, token, '/api/business/erp/manual-journal', {
    method: 'POST',
    body: {
      entry_date: '2026-02-10',
      memo: 'Cash sale manual posting',
      lines: [
        { account_code: '1010', debit_kes: 123.45, credit_kes: 0 },
        { account_code: '4010', debit_kes: 0, credit_kes: 123.45 },
      ],
    },
  });
  assert.equal(manualRes.status, 200);

  // 2. Post v2 accounting journal using minor units directly (45.67 KES -> 4567 minor)
  const v2JournalRes = await apiJson(env, token, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_opex_4567' },
    body: {
      entry_date: '2026-02-12',
      source_type: 'EXPENSE',
      source_id: 'util_2026_02_12',
      memo: 'Utilities expense via v2',
      lines: [
        { account_code: '5230', debit_minor: 4567, credit_minor: 0 },
        { account_code: '1030', debit_minor: 0, credit_minor: 4567 },
      ],
    },
  });
  assert.equal(v2JournalRes.status, 201);

  // Verify raw SQLite minor columns on journal_entries, journal_lines, and account_balances
  const entries = sqlite
    .prepare(
      'SELECT id, total_debit_minor, total_credit_minor, total_debit_kes, total_credit_kes FROM journal_entries WHERE business_id = ? ORDER BY entry_date ASC'
    )
    .all('biz_alpha') as Array<Record<string, number | string>>;
  assert.equal(entries.length, 2);
  assert.equal(entries[0].total_debit_minor, 12345);
  assert.equal(entries[0].total_credit_minor, 12345);
  assert.equal(entries[1].total_debit_minor, 4567);
  assert.equal(entries[1].total_credit_minor, 4567);

  const cashBal = sqlite
    .prepare('SELECT debit_total_minor, credit_total_minor, net_balance_minor, net_balance FROM account_balances WHERE business_id = ? AND account_code = ? AND period_ym = ?')
    .get('biz_alpha', '1010', '2026-02') as Record<string, number>;
  assert.equal(cashBal.debit_total_minor, 12345);
  assert.equal(cashBal.credit_total_minor, 0);
  assert.equal(cashBal.net_balance_minor, 12345);
  assert.equal(cashBal.net_balance, 123.45);

  const bankBal = sqlite
    .prepare('SELECT debit_total_minor, credit_total_minor, net_balance_minor FROM account_balances WHERE business_id = ? AND account_code = ? AND period_ym = ?')
    .get('biz_alpha', '1030', '2026-02') as Record<string, number>;
  assert.equal(bankBal.debit_total_minor, 0);
  assert.equal(bankBal.credit_total_minor, 4567);
  assert.equal(bankBal.net_balance_minor, -4567);

  // 3. Check /api/v2/reporting/statements
  const stmtRes = await apiJson(env, token, '/api/v2/reporting/statements?from_period_ym=2026-02&to_period_ym=2026-02');
  assert.equal(stmtRes.status, 200);
  const report = stmtRes.data.report as {
    profit_and_loss: { current_summary_minor: { revenue_minor: number; operating_expenses_minor: number; net_profit_minor: number } };
    balance_sheet: { current_summary_minor: { total_assets_minor: number; balanced: boolean; imbalance_minor: number } };
    cash_flow_direct: { current_summary_minor: { net_cash_change_minor: number } };
  };
  assert.equal(report.profit_and_loss.current_summary_minor.revenue_minor, 12345);
  assert.equal(report.profit_and_loss.current_summary_minor.operating_expenses_minor, 4567);
  assert.equal(report.profit_and_loss.current_summary_minor.net_profit_minor, 12345 - 4567);
  assert.equal(report.balance_sheet.current_summary_minor.total_assets_minor, 12345 - 4567);
  assert.equal(report.balance_sheet.current_summary_minor.balanced, true);
  assert.equal(report.balance_sheet.current_summary_minor.imbalance_minor, 0);
  assert.equal(report.cash_flow_direct.current_summary_minor.net_cash_change_minor, 12345 - 4567);

  // 4. Check /api/v2/reporting/drilldown & /api/business/erp/summary
  const drillRes = await apiJson(env, token, '/api/v2/reporting/drilldown?account_codes=1010&from_period_ym=2026-02&to_period_ym=2026-02');
  assert.equal(drillRes.status, 200);
  const drillRows = drillRes.data.rows as Array<{ debit_minor: number; credit_minor: number }>;
  assert.equal(drillRows.length, 1);
  assert.equal(drillRows[0].debit_minor, 12345);

  const erpRes = await apiJson(env, token, '/api/business/erp/summary?period_ym=2026-02');
  assert.equal(erpRes.status, 200);
  const erpStatements = erpRes.data.statements as {
    profit_and_loss: { total_revenue_kes: number; net_profit_kes: number };
    balance_sheet: { total_assets_kes: number; balanced: boolean };
    cash_flow: { closing_cash_and_mpesa_kes: number };
  };
  assert.equal(erpStatements.profit_and_loss.total_revenue_kes, 123.45);
  assert.equal(erpStatements.profit_and_loss.net_profit_kes, 77.78);
  assert.equal(erpStatements.balance_sheet.total_assets_kes, 77.78);
  assert.equal(erpStatements.cash_flow.closing_cash_and_mpesa_kes, 77.78);
  assert.equal(erpStatements.balance_sheet.balanced, true);
});

test('Legacy KES-only balances and journal lines appear in reports without double-counting and accumulate safely', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const token = 'tok_biz_legacy';
  seedVendorTenant(sqlite, { uid: 'biz_legacy', username: 'legacy_shop', token, tier: 'enterprise' });

  // Seed COA first so backfill does not run on empty journal_entries
  const coaRes = await apiJson(env, token, '/api/v2/accounting/coa');
  assert.equal(coaRes.status, 200);

  const stamp = '2026-01-15T10:00:00.000Z';
  // Insert a legacy KES-only journal (total_debit_minor = 0, debit_minor = 0)
  sqlite
    .prepare(
      `INSERT INTO journal_entries (
        id, business_id, entry_date, period_ym, source_type, memo, currency, fx_rate,
        total_debit_kes, total_credit_kes, total_debit_minor, total_credit_minor, created_by, created_at
      ) VALUES ('j_leg_1', 'biz_legacy', '2026-01-15', '2026-01', 'MANUAL', 'Legacy KES Sale', 'KES', 1, 850.75, 850.75, 0, 0, 'legacy', ?)`
    )
    .run(stamp);
  sqlite
    .prepare(
      `INSERT INTO journal_lines (id, journal_id, business_id, period_ym, branch_id, account_code, debit_kes, credit_kes, debit_minor, credit_minor)
       VALUES
         ('j_leg_1_l1', 'j_leg_1', 'biz_legacy', '2026-01', 'main', '1010', 850.75, 0, 0, 0),
         ('j_leg_1_l2', 'j_leg_1', 'biz_legacy', '2026-01', 'main', '4010', 0, 850.75, 0, 0)`
    )
    .run();
  // Insert legacy KES-only account_balances rows (all *_minor = 0)
  sqlite
    .prepare(
      `INSERT INTO account_balances (
        business_id, account_code, period_ym, debit_total, credit_total, net_balance,
        debit_total_minor, credit_total_minor, net_balance_minor, updated_at
      ) VALUES
        ('biz_legacy', '1010', '2026-01', 850.75, 0, 850.75, 0, 0, 0, ?),
        ('biz_legacy', '4010', '2026-01', 0, 850.75, 850.75, 0, 0, 0, ?)`
    )
    .run(stamp, stamp);

  // b) Legacy KES-only balance appears accurately in /api/v2/reporting/statements (both account_balances & branch journal_lines paths), drilldown, gl/accounts, and legacy summary
  const stmtUnfiltered = await apiJson(env, token, '/api/v2/reporting/statements?from_period_ym=2026-01&to_period_ym=2026-01');
  assert.equal(stmtUnfiltered.status, 200);
  const repU = stmtUnfiltered.data.report as {
    profit_and_loss: { current_summary_minor: { revenue_minor: number } };
    balance_sheet: { current_summary_minor: { total_assets_minor: number; balanced: boolean } };
    cash_flow_direct: { current_summary_minor: { net_cash_change_minor: number } };
  };
  assert.equal(repU.profit_and_loss.current_summary_minor.revenue_minor, 85075);
  assert.equal(repU.balance_sheet.current_summary_minor.total_assets_minor, 85075);
  assert.equal(repU.balance_sheet.current_summary_minor.balanced, true);
  assert.equal(repU.cash_flow_direct.current_summary_minor.net_cash_change_minor, 85075);

  const stmtBranch = await apiJson(env, token, '/api/v2/reporting/statements?from_period_ym=2026-01&to_period_ym=2026-01&branch_id=main');
  assert.equal(stmtBranch.status, 200);
  const repB = stmtBranch.data.report as typeof repU;
  assert.equal(repB.profit_and_loss.current_summary_minor.revenue_minor, 85075);
  assert.equal(repB.balance_sheet.current_summary_minor.total_assets_minor, 85075);

  const drillLegacy = await apiJson(env, token, '/api/v2/reporting/drilldown?account_codes=4010&from_period_ym=2026-01&to_period_ym=2026-01');
  assert.equal(drillLegacy.status, 200);
  assert.equal((drillLegacy.data.rows as Array<{ credit_minor: number }>)[0].credit_minor, 85075);

  const glLegacy = await apiJson(env, token, '/api/v2/accounting/gl/accounts?period_ym=2026-01');
  assert.equal(glLegacy.status, 200);
  const gl1010 = (glLegacy.data.accounts as Array<{ account_code: string; debit_total_minor: number; net_balance_minor: number }>).find(
    (a) => a.account_code === '1010'
  );
  assert.equal(gl1010?.debit_total_minor, 85075);
  assert.equal(gl1010?.net_balance_minor, 85075);

  // c) Add a row that already has BOTH representations (50000 minor AND 500 KES) in 2026-02 and ensure NO double counting
  sqlite
    .prepare(
      `INSERT INTO account_balances (
        business_id, account_code, period_ym, debit_total, credit_total, net_balance,
        debit_total_minor, credit_total_minor, net_balance_minor, updated_at
      ) VALUES
        ('biz_legacy', '1030', '2026-02', 500, 0, 500, 50000, 0, 50000, ?),
        ('biz_legacy', '3010', '2026-02', 0, 500, 500, 0, 50000, 50000, ?)`
    )
    .run(stamp, stamp);
  const stmtBoth = await apiJson(env, token, '/api/v2/reporting/statements?from_period_ym=2026-02&to_period_ym=2026-02');
  assert.equal(stmtBoth.status, 200);
  const repBoth = stmtBoth.data.report as {
    balance_sheet: { current_summary_minor: { total_assets_minor: number; equity_minor: number; balanced: boolean } };
  };
  // Cumulative BS = 85075 (Jan) + 50000 (Feb) = 135075 (not 85075 + 100000)
  assert.equal(repBoth.balance_sheet.current_summary_minor.total_assets_minor, 135075);
  assert.equal(repBoth.balance_sheet.current_summary_minor.equity_minor, 135075);
  assert.equal(repBoth.balance_sheet.current_summary_minor.balanced, true);

  // c2) Post a NEW minor-unit journal onto the existing legacy KES-only row in 2026-01 (+25.25 KES = +2525 minor)
  const addOnRes = await apiJson(env, token, '/api/business/erp/manual-journal', {
    method: 'POST',
    body: {
      entry_date: '2026-01-20',
      memo: 'New posting on legacy KES period',
      lines: [
        { account_code: '1010', debit_kes: 25.25, credit_kes: 0 },
        { account_code: '4010', debit_kes: 0, credit_kes: 25.25 },
      ],
    },
  });
  assert.equal(addOnRes.status, 200);

  const cashJan = sqlite
    .prepare('SELECT debit_total, debit_total_minor, net_balance, net_balance_minor FROM account_balances WHERE business_id = ? AND account_code = ? AND period_ym = ?')
    .get('biz_legacy', '1010', '2026-01') as Record<string, number>;
  assert.equal(cashJan.debit_total_minor, 87600);
  assert.equal(cashJan.net_balance_minor, 87600);
  assert.equal(cashJan.debit_total, 876);

  const stmtAfterAdd = await apiJson(env, token, '/api/v2/reporting/statements?from_period_ym=2026-01&to_period_ym=2026-01');
  assert.equal(stmtAfterAdd.status, 200);
  const repAfterAdd = stmtAfterAdd.data.report as typeof repU;
  assert.equal(repAfterAdd.profit_and_loss.current_summary_minor.revenue_minor, 87600);
  assert.equal(repAfterAdd.balance_sheet.current_summary_minor.total_assets_minor, 87600);
  assert.equal(repAfterAdd.balance_sheet.current_summary_minor.balanced, true);

  // GL integrity check confirms lines match account_balances with zero drift
  const integrityRes = await apiJson(env, token, '/api/v2/accounting/integrity/check', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_gl_check_legacy_1' },
    body: { period_ym: '2026-01' },
  });
  assert.equal(integrityRes.status, 200);
  const runReport = integrityRes.data.report as {
    status: string;
    unbalanced_journals_count: number;
    unbalanced_journal_ids: string[];
    drift_count: number;
    total_drift_minor: number;
    drifts: unknown[];
  };
  assert.equal(runReport.status, 'OK');
  assert.equal(runReport.unbalanced_journals_count, 0);
  assert.deepEqual(runReport.unbalanced_journal_ids, []);
  assert.equal(runReport.drift_count, 0);
  assert.equal(runReport.total_drift_minor, 0);
  assert.deepEqual(runReport.drifts, []);

  const glAfterAdd = await apiJson(env, token, '/api/v2/accounting/gl/accounts?period_ym=2026-01');
  assert.equal(glAfterAdd.status, 200);
  const tbRows = glAfterAdd.data.accounts as Array<{ debit_total_minor: number; credit_total_minor: number }>;
  const tbDr = tbRows.reduce((s, r) => s + r.debit_total_minor, 0);
  const tbCr = tbRows.reduce((s, r) => s + r.credit_total_minor, 0);
  assert.equal(tbDr, 87600);
  assert.equal(tbCr, 87600);
});

test('Accounting period locks (LOCKED & SOFT_LOCKED) reject postings across core, edge, sync, and offline paths', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const token = 'tok_biz_lock';
  seedVendorTenant(sqlite, { uid: 'biz_lock', username: 'lock_shop', token, tier: 'enterprise' });

  // Open period 2026-02: post an initial active fixed asset for depreciation lock test later
  const assetOpenRes = await apiJson(env, token, '/api/business/erp/assets', {
    method: 'POST',
    body: {
      name: 'POS Counter',
      asset_category: 'Equipment',
      purchase_date: '2026-02-01',
      cost_kes: 36000,
      salvage_value_kes: 0,
      useful_life_months: 36,
      funding_account: '1030',
    },
  });
  assert.equal(assetOpenRes.status, 200);

  // Lock 2026-03 as LOCKED and 2026-04 as SOFT_LOCKED
  const lockMar = await apiJson(env, token, '/api/v2/accounting/periods/lock', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_lock_mar_period' },
    body: { period_ym: '2026-03', status: 'LOCKED', lock_reason: 'Month closed' },
  });
  assert.equal(lockMar.status, 200);

  const lockApr = await apiJson(env, token, '/api/v2/accounting/periods/lock', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_lock_apr_period' },
    body: { period_ym: '2026-04', status: 'SOFT_LOCKED', lock_reason: 'Review in progress' },
  });
  assert.equal(lockApr.status, 200);

  const countJournalsBefore = (sqlite.prepare('SELECT COUNT(*) AS c FROM journal_entries WHERE business_id = ?').get('biz_lock') as { c: number }).c;

  // 1. v2 journals reject STANDARD in LOCKED and SOFT_LOCKED, allow ADJUSTING in SOFT_LOCKED only
  const v2Locked = await apiJson(env, token, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_lock_mar' },
    body: {
      entry_date: '2026-03-10',
      source_type: 'MANUAL',
      source_id: 'lock_mar_1',
      memo: 'Should block in LOCKED',
      lines: [
        { account_code: '1010', debit_minor: 1000, credit_minor: 0 },
        { account_code: '4010', debit_minor: 0, credit_minor: 1000 },
      ],
    },
  });
  assert.equal(v2Locked.status, 423);
  assert.equal((v2Locked.data.error as { code?: string })?.code, 'PERIOD_LOCKED');

  const v2SoftStd = await apiJson(env, token, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_soft_std' },
    body: {
      entry_date: '2026-04-10',
      source_type: 'MANUAL',
      source_id: 'soft_std_1',
      memo: 'Standard blocked in SOFT_LOCKED',
      lines: [
        { account_code: '1010', debit_minor: 1000, credit_minor: 0 },
        { account_code: '4010', debit_minor: 0, credit_minor: 1000 },
      ],
    },
  });
  assert.equal(v2SoftStd.status, 423);

  const v2SoftAdj = await apiJson(env, token, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_soft_adj' },
    body: {
      entry_date: '2026-04-10',
      entry_kind: 'ADJUSTING',
      allow_soft_lock_override: true,
      source_type: 'ADJUSTMENT',
      source_id: 'soft_adj_1',
      memo: 'Adjusting allowed in SOFT_LOCKED',
      lines: [
        { account_code: '1010', debit_minor: 2000, credit_minor: 0 },
        { account_code: '4010', debit_minor: 0, credit_minor: 2000 },
      ],
    },
  });
  assert.equal(v2SoftAdj.status, 201);

  // 2. Legacy manual journal in LOCKED -> 423 PERIOD_LOCKED
  const erpManualLocked = await apiJson(env, token, '/api/business/erp/manual-journal', {
    method: 'POST',
    body: {
      entry_date: '2026-03-11',
      memo: 'Legacy manual locked',
      lines: [
        { account_code: '1010', debit_kes: 50, credit_kes: 0 },
        { account_code: '4010', debit_kes: 0, credit_kes: 50 },
      ],
    },
  });
  assert.equal(erpManualLocked.status, 423);
  assert.equal(erpManualLocked.data.code, 'PERIOD_LOCKED');

  // 3. Fixed asset purchase in LOCKED -> 423 AND no asset row created
  const assetCountBefore = (sqlite.prepare('SELECT COUNT(*) AS c FROM fixed_assets WHERE business_id = ?').get('biz_lock') as { c: number }).c;
  const erpAssetLocked = await apiJson(env, token, '/api/business/erp/assets', {
    method: 'POST',
    body: {
      name: 'Locked Delivery Van',
      asset_category: 'Vehicles',
      purchase_date: '2026-03-12',
      cost_kes: 500000,
    },
  });
  assert.equal(erpAssetLocked.status, 423);
  assert.equal(erpAssetLocked.data.code, 'PERIOD_LOCKED');
  const assetCountAfter = (sqlite.prepare('SELECT COUNT(*) AS c FROM fixed_assets WHERE business_id = ?').get('biz_lock') as { c: number }).c;
  assert.equal(assetCountAfter, assetCountBefore);

  // 4. Depreciation run in LOCKED -> 423
  const depLocked = await apiJson(env, token, '/api/business/erp/depreciate', {
    method: 'POST',
    body: { period_ym: '2026-03' },
  });
  assert.equal(depLocked.status, 423);
  assert.equal(depLocked.data.code, 'PERIOD_LOCKED');

  // 5. Legacy POS sale in LOCKED -> 423 AND vendor_states.sales unchanged
  const saleLocked = await apiJson(env, token, '/api/business/sales', {
    method: 'POST',
    body: {
      date: '2026-03-14',
      items: [{ sku_id: 'sku_biz_lock_1', qty: 1, unit_price: 250, payment_method: 'cash' }],
    },
  });
  assert.equal(saleLocked.status, 423);
  assert.equal(saleLocked.data.code, 'PERIOD_LOCKED');
  const vsRow = sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get('biz_lock') as { payload: string };
  assert.equal((JSON.parse(vsRow.payload) as { sales: unknown[] }).sales.length, 0);

  // 6. Offline queued sale sync in LOCKED -> 423 AND vendor_sales unchanged
  const offlineLocked = await apiJson(env, token, '/api/v2/business/offline-sales/sync', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_off_locked_1' },
    body: {
      sales: [
        {
          sale_uuid: 'off_uuid_locked_1',
          sale_date: '2026-03-15',
          payment_method: 'cash',
          lines: [{ sku_id: 'sku_biz_lock_1', sku_name: 'Sugar 2kg', qty: 1, unit_price: 250, cost_price: 180 }],
        },
      ],
    },
  });
  assert.equal(offlineLocked.status, 423);
  assert.equal((offlineLocked.data.error as { code?: string })?.code, 'PERIOD_LOCKED');
  const vSalesCount = (sqlite.prepare('SELECT COUNT(*) AS c FROM vendor_sales WHERE business_id = ?').get('biz_lock') as { c: number }).c;
  assert.equal(vSalesCount, 0);

  // 7. Business sync push in LOCKED -> 423 AND vendor_sales unchanged
  const pushLocked = await apiJson(env, token, '/api/v2/business/push', {
    method: 'POST',
    body: {
      mutations: [
        {
          table: 'vendor_sales',
          op: 'upsert',
          idempotency_key: 'idem_push_locked_1',
          row: {
            id: 'sale_push_locked_1',
            business_id: 'biz_lock',
            branch_id: 'main',
            sale_date: '2026-03-16',
            payment_method: 'cash',
            total_minor: 25000,
            paid: 1,
            created_at: '2026-03-16T09:00:00.000Z',
            updated_at: '2026-03-16T09:00:00.000Z',
            rev: 1,
          },
        },
      ],
    },
  });
  assert.equal(pushLocked.status, 423);
  assert.equal((pushLocked.data.error as { code?: string })?.code, 'PERIOD_LOCKED');
  const vSalesAfterPush = (sqlite.prepare('SELECT COUNT(*) AS c FROM vendor_sales WHERE business_id = ?').get('biz_lock') as { c: number }).c;
  assert.equal(vSalesAfterPush, 0);

  // Only the 1 adjusting journal in 2026-04 was added beyond the initial open-period asset journal
  const countJournalsAfter = (sqlite.prepare('SELECT COUNT(*) AS c FROM journal_entries WHERE business_id = ?').get('biz_lock') as { c: number }).c;
  assert.equal(countJournalsAfter, countJournalsBefore + 1);
});

test('Balanced journal totals enforced and strict tenant isolation maintained across postings, locks, and reports', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const tokenA = 'tok_tenant_a';
  const tokenB = 'tok_tenant_b';
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'shop_a', token: tokenA, tier: 'enterprise' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'shop_b', token: tokenB, tier: 'enterprise' });

  // Unbalanced manual journal rejected
  const unbalancedRes = await apiJson(env, tokenA, '/api/business/erp/manual-journal', {
    method: 'POST',
    body: {
      entry_date: '2026-05-05',
      memo: 'Unbalanced test',
      lines: [
        { account_code: '1010', debit_kes: 100, credit_kes: 0 },
        { account_code: '4010', debit_kes: 0, credit_kes: 90 },
      ],
    },
  });
  assert.equal(unbalancedRes.status, 400);

  // Lock 2026-05 ONLY for Business A
  const lockA = await apiJson(env, tokenA, '/api/v2/accounting/periods/lock', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_lock_a_may' },
    body: { period_ym: '2026-05', status: 'LOCKED', lock_reason: 'Closed A' },
  });
  assert.equal(lockA.status, 200);

  // Business A blocked in 2026-05, Business B succeeds in 2026-05
  const postALocked = await apiJson(env, tokenA, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_a_may' },
    body: {
      entry_date: '2026-05-10',
      source_type: 'MANUAL',
      source_id: 'a_may_1',
      memo: 'A blocked in May',
      lines: [
        { account_code: '1010', debit_minor: 5000, credit_minor: 0 },
        { account_code: '4010', debit_minor: 0, credit_minor: 5000 },
      ],
    },
  });
  assert.equal(postALocked.status, 423);

  const postBOpen = await apiJson(env, tokenB, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_b_may' },
    body: {
      entry_date: '2026-05-10',
      source_type: 'MANUAL',
      source_id: 'b_may_1',
      memo: 'B revenue in May',
      lines: [
        { account_code: '1010', debit_minor: 75000, credit_minor: 0 },
        { account_code: '4010', debit_minor: 0, credit_minor: 75000 },
      ],
    },
  });
  assert.equal(postBOpen.status, 201);

  // Business A posts in 2026-06 (distinct amount 33000)
  const postAJun = await apiJson(env, tokenA, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_a_jun' },
    body: {
      entry_date: '2026-06-02',
      source_type: 'MANUAL',
      source_id: 'a_jun_1',
      memo: 'A revenue in June',
      lines: [
        { account_code: '1010', debit_minor: 33000, credit_minor: 0 },
        { account_code: '4010', debit_minor: 0, credit_minor: 33000 },
      ],
    },
  });
  assert.equal(postAJun.status, 201);

  // Cross-tenant query denied with 403 FORBIDDEN
  const crossTenantRes = await apiJson(env, tokenA, '/api/v2/reporting/statements?business_id=biz_b&from_period_ym=2026-05&to_period_ym=2026-06');
  assert.equal(crossTenantRes.status, 403);

  // Business A report never includes Business B's 75000
  const repA = await apiJson(env, tokenA, '/api/v2/reporting/statements?from_period_ym=2026-05&to_period_ym=2026-06');
  assert.equal(repA.status, 200);
  const pnlA = (repA.data.report as { profit_and_loss: { current_summary_minor: { revenue_minor: number } } }).profit_and_loss;
  assert.equal(pnlA.current_summary_minor.revenue_minor, 33000);

  const repB = await apiJson(env, tokenB, '/api/v2/reporting/statements?from_period_ym=2026-05&to_period_ym=2026-06');
  assert.equal(repB.status, 200);
  const pnlB = (repB.data.report as { profit_and_loss: { current_summary_minor: { revenue_minor: number } } }).profit_and_loss;
  assert.equal(pnlB.current_summary_minor.revenue_minor, 75000);

  // Trial balance check for both tenants
  for (const [uid, tok] of [
    ['biz_a', tokenA],
    ['biz_b', tokenB],
  ] as const) {
    const check = await apiJson(env, tok, '/api/v2/accounting/integrity/check', {
      method: 'POST',
      headers: { 'Idempotency-Key': `idem_check_${uid}` },
      body: {},
    });
    assert.equal(check.status, 200);
    const r = check.data.report as {
      status: string;
      unbalanced_journals_count: number;
      drift_count: number;
      total_drift_minor: number;
    };
    assert.equal(r.status, 'OK');
    assert.equal(r.unbalanced_journals_count, 0);
    assert.equal(r.drift_count, 0);
    assert.equal(r.total_drift_minor, 0);
    const sums = sqlite
      .prepare('SELECT COALESCE(SUM(total_debit_minor), 0) AS dr, COALESCE(SUM(total_credit_minor), 0) AS cr FROM journal_entries WHERE business_id = ?')
      .get(uid) as { dr: number; cr: number };
    assert.equal(sums.dr, sums.cr);
    assert.ok(sums.dr > 0);
  }
});
