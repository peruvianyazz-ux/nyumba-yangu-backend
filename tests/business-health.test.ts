import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import { computeBusinessHealthAssessment } from '../src/shared/businessHealth/engine.ts';
import {
  MINIMUM_BENCHMARK_COHORT,
  type HealthDatasetPayload,
  type HealthRuleRecord,
} from '../src/shared/businessHealth/types.ts';
import workerApp from '../worker/index.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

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
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as { changes?: number };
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

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; county?: string; vertical?: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Traders`;
  const county = opts.county || 'Nairobi';
  const vertical = opts.vertical || 'Shopping';
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county,
    town: 'Westlands',
    business_type: vertical,
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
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
      `INSERT OR IGNORE INTO organisations (id, owner_uid, name, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO legal_entities (
        id, organisation_id, business_id, legal_name, kra_pin, registration_no,
        tax_regime, verification_status, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'P051234567X', NULL, 'vat_registered', 'VERIFIED', 1, ?, ?)`
    )
    .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (
        id, owner_uid, organisation_id, legal_entity_id, business_type,
        display_name, default_branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'main', 'active', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, vertical, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (
        business_id, id, legal_entity_id, code, name, county, is_default, active, created_at, updated_at
      ) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', ?, 1, 1, ?, ?)`
    )
    .run(opts.uid, `le_${opts.uid}`, county, nowIso, nowIso);
}

async function apiReq(
  env: Parameters<typeof workerApp.fetch>[1],
  method: 'GET' | 'POST',
  urlPath: string,
  token: string,
  body?: unknown,
  idemKey?: string,
  extraHeaders: Record<string, string> = {}
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...extraHeaders,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idemKey) headers['Idempotency-Key'] = idemKey;
  if (extraHeaders['x-staff-id']) await signStaffHeaders(env, headers);
  const req = new Request(`https://test.maze.local${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

test('pure health engine scores all 8 pillars transparently, surfaces missing data, and generates deterministic commentary with evidence links', () => {
  const dataset: HealthDatasetPayload = {
    business_id: 'biz_demo',
    branch_id: '__consolidated__',
    as_of_date: '2026-04-15',
    period_ym: '2026-04',
    period_days: 30,
    currency: 'KES',
    business_vertical: 'Shopping',
    county: 'Nairobi',
    legal_entity_kra_pin: 'P051234567X',
    legal_entity_verification_status: 'VERIFIED',
    gl_balances: [
      {
        account_code: '1010',
        account_name: 'Cash & Till',
        account_type: 'ASSET',
        period_debit_minor: 500_000_00,
        period_credit_minor: 100_000_00,
        cumulative_net_minor: 400_000_00,
      },
      {
        account_code: '1100',
        account_name: 'Accounts Receivable',
        account_type: 'ASSET',
        period_debit_minor: 150_000_00,
        period_credit_minor: 50_000_00,
        cumulative_net_minor: 100_000_00,
      },
      {
        account_code: '1300',
        account_name: 'Inventory Asset',
        account_type: 'ASSET',
        period_debit_minor: 200_000_00,
        period_credit_minor: 50_000_00,
        cumulative_net_minor: 150_000_00,
      },
      {
        account_code: '2010',
        account_name: 'Accounts Payable',
        account_type: 'LIABILITY',
        period_debit_minor: 50_000_00,
        period_credit_minor: 250_000_00,
        cumulative_net_minor: 200_000_00,
      },
      {
        account_code: '3010',
        account_name: 'Owner Capital',
        account_type: 'EQUITY',
        period_debit_minor: 0,
        period_credit_minor: 250_000_00,
        cumulative_net_minor: 250_000_00,
      },
      {
        account_code: '4010',
        account_name: 'Sales Revenue',
        account_type: 'REVENUE',
        period_debit_minor: 0,
        period_credit_minor: 600_000_00,
        cumulative_net_minor: 600_000_00,
      },
      {
        account_code: '5010',
        account_name: 'Cost of Goods Sold',
        account_type: 'EXPENSE',
        period_debit_minor: 360_000_00,
        period_credit_minor: 0,
        cumulative_net_minor: 360_000_00,
      },
      {
        account_code: '5200',
        account_name: 'Operating Expenses',
        account_type: 'EXPENSE',
        period_debit_minor: 120_000_00,
        period_credit_minor: 0,
        cumulative_net_minor: 120_000_00,
      },
    ],
    recent_journals: [
      {
        id: 'jrn_sale_1',
        entry_date: '2026-04-14',
        period_ym: '2026-04',
        source_type: 'POS_SALE',
        source_id: 'sale_1',
        memo: 'Daily sales summary',
        account_codes: ['1010', '4010', '5010', '1300'],
        total_debit_minor: 600_000_00,
      },
    ],
    period_sales_revenue_minor: 600_000_00,
    period_sales_cogs_minor: 360_000_00,
    period_sales_tx_count: 140,
    ar_invoices: [
      {
        id: 'inv_1',
        invoice_no: 'INV-001',
        customer_id: 'cust_1',
        due_date: '2026-04-25',
        balance_minor: 100_000_00,
        total_minor: 100_000_00,
        status: 'OPEN',
        journal_id: 'jrn_sale_1',
      },
    ],
    inventory_skus: [
      { sku_id: 'sku_1', name: 'Maize Flour 2kg', qty: 40, reorder_level: 10, cost_price_minor: 15000, sell_price_minor: 22000 },
      { sku_id: 'sku_2', name: 'Cooking Oil 1L', qty: 0, reorder_level: 5, cost_price_minor: 30000, sell_price_minor: 42000 },
    ],
    inventory_science: [], // Missing inventory science -> should explicitly surface missing data!
    customer_snapshots: [], // Missing customer analytics snapshots -> should surface missing data!
    compliance_packs: [
      {
        id: 'cp_kra',
        pack_code: 'KRA',
        authority: 'KRA',
        applicability_status: 'APPLICABLE',
        licence_status: 'ACTIVE',
        validation_passed: 1,
        expiry_date: null,
        next_due_date: null,
      },
    ],
    etims_queue: [
      {
        id: 'eq_1',
        receipt_id: 'rcp_1',
        invc_no: 1,
        status: 'SUBMITTED',
        created: '2026-04-14T10:00:00Z',
        last_error: null,
      },
    ],
    vat_returns_count: 1,
    devices: [
      {
        device_id: 'dev_1',
        branch_id: 'main',
        label: 'Till 1',
        last_seen: '2026-04-15T18:00:00Z',
        last_sync_at: '2026-04-15T18:00:00Z',
      },
    ],
    shifts: [
      {
        id: 'sh_1',
        register_name: 'Counter 1',
        status: 'CLOSED',
        opened_at: '2026-04-15T07:00:00Z',
        closed_at: '2026-04-15T19:00:00Z',
        expected_cash_minor: 50_000_00,
        declared_cash_minor: 50_000_00,
        cash_variance_minor: 0,
      },
    ],
    accounting_periods: [
      { period_ym: '2026-03', status: 'LOCKED', closed_at: '2026-04-02T10:00:00Z' },
    ],
    active_staff_count: 3,
  };

  const rules: HealthRuleRecord[] = [];
  const result = computeBusinessHealthAssessment(dataset, rules);

  assert.equal(result.pillars.length, 8);
  assert.ok(result.overall_score_bps !== null && result.overall_score_bps > 0);
  // Missing inventory science and missing customer snapshots must be transparently reported
  const missingText = result.missing_data_summary
    .flatMap((m) => m.items)
    .join(' ');
  assert.match(missingText, /Inventory Science/i);
  assert.match(missingText, /customer retention snapshots/i);

  // Check deterministic commentary cites exact verified numbers & attaches transaction links
  const liqComm = result.commentary.find((c) => c.pillar === 'LIQUIDITY');
  assert.ok(liqComm);
  assert.match(liqComm.narrative, /650,000\.00/); // Current Assets 400k + 100k + 150k = 650k
  assert.match(liqComm.narrative, /3\.25x/); // 650k / 200k = 3.25x
  assert.ok(liqComm.tx_links.some((l) => l.link_type === 'gl_drilldown'));
  assert.ok(liqComm.tx_links.some((l) => l.link_type === 'journal' && l.journal_ids?.includes('jrn_sale_1')));

  const prfComm = result.commentary.find((c) => c.pillar === 'PROFITABILITY');
  assert.ok(prfComm);
  assert.match(prfComm.narrative, /40\.00%/); // Gross margin (600k - 360k)/600k = 40%
  assert.match(prfComm.narrative, /20\.00%/); // Net margin 120k/600k = 20%
});

test('worker endpoints enforce tenancy, idempotency, challenges, and >=10 opt-in k-anonymity benchmarking', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  try {
    const periodYm = '2026-04';
    const asOfDate = '2026-04-20';

    // Seed primary business (Retail / Nairobi) + 1 competitor/other tenant
    seedVendorTenant(sqlite, {
      uid: 'biz_main',
      username: 'mainshop',
      token: 'tok_main',
      county: 'Nairobi',
      vertical: 'Shopping',
    });
    seedVendorTenant(sqlite, {
      uid: 'biz_other',
      username: 'othershop',
      token: 'tok_other',
      county: 'Mombasa',
      vertical: 'Shopping',
    });

    // 1. Rules seeded as NEEDS_VERIFICATION; verify updating & idempotency
    const rulesRes = await apiReq(env, 'GET', '/api/v2/health-index/rules', 'tok_main');
    assert.equal(rulesRes.status, 200);
    const rulesList = rulesRes.json.rules as HealthRuleRecord[];
    assert.ok(rulesList.length >= 20);
    assert.ok(rulesList.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

    const updateRule1 = await apiReq(
      env,
      'POST',
      '/api/v2/health-index/rules',
      'tok_main',
      {
        rule_key: 'TARGET_GROSS_MARGIN_BPS',
        value_int: 3000,
        effective_from: '2026-01-01',
        verification_status: 'VERIFIED',
      },
      'idem_rule_1'
    );
    assert.equal(updateRule1.status, 200);
    // Replay with same idempotency key succeeds cleanly
    const updateRuleReplay = await apiReq(
      env,
      'POST',
      '/api/v2/health-index/rules',
      'tok_main',
      {
        rule_key: 'TARGET_GROSS_MARGIN_BPS',
        value_int: 3000,
        effective_from: '2026-01-01',
        verification_status: 'VERIFIED',
      },
      'idem_rule_1'
    );
    assert.equal(updateRuleReplay.status, 200);

    // Cross-tenant access must fail with 403 FORBIDDEN
    const crossTenant = await apiReq(
      env,
      'GET',
      '/api/v2/health-index/inputs?business_id=biz_other',
      'tok_main'
    );
    assert.equal(crossTenant.status, 403);

    // 2. Inputs & Snapshot computation
    const inputsRes = await apiReq(
      env,
      'GET',
      `/api/v2/health-index/inputs?period_ym=${periodYm}&as_of_date=${asOfDate}`,
      'tok_main'
    );
    assert.equal(inputsRes.status, 200);
    const dataset = inputsRes.json.dataset as HealthDatasetPayload;
    const rules = inputsRes.json.rules as HealthRuleRecord[];
    const assessment = computeBusinessHealthAssessment(dataset, rules);

    const saveSnapRes = await apiReq(
      env,
      'POST',
      '/api/v2/health-index/snapshots',
      'tok_main',
      { assessment },
      'idem_snap_1'
    );
    assert.equal(saveSnapRes.status, 200);

    // 3. Challenges workflow
    const chalCreate = await apiReq(
      env,
      'POST',
      '/api/v2/health-index/challenges',
      'tok_main',
      {
        pillar_key: 'INVENTORY_HEALTH',
        indicator_key: 'in_stock_adequacy',
        challenge_type: 'MISSING_DATA',
        reason: 'Stocktake batch import pending approval.',
        proposed_value_text: '12 SKUs counted manually',
      },
      'idem_chal_1'
    );
    assert.equal(chalCreate.status, 200);
    const challengeId = String((chalCreate.json.challenge as { id: string }).id);

    const chalResolve = await apiReq(
      env,
      'POST',
      `/api/v2/health-index/challenges/${challengeId}/resolve`,
      'tok_main',
      { status: 'RESOLVED', resolution_note: 'Approved manual stock count.' },
      'idem_chal_res_1'
    );
    assert.equal(chalResolve.status, 200);
    assert.equal((chalResolve.json.challenge as { status: string }).status, 'RESOLVED');

    // 4. Benchmarking opt-in & >= 10 businesses privacy gate
    // Without opt-in, benchmark must deny distributions
    const benchOptOut = await apiReq(
      env,
      'GET',
      `/api/v2/health-index/benchmark?period_ym=${periodYm}&vertical_norm=Shopping&county_norm=Nairobi`,
      'tok_main'
    );
    assert.equal(benchOptOut.status, 200);
    assert.equal(benchOptOut.json.opted_in, false);
    assert.equal(benchOptOut.json.eligible, false);
    assert.deepEqual(benchOptOut.json.distributions, []);

    // Opt in biz_main (1 contributor total -> still < 10)
    const optInRes = await apiReq(
      env,
      'POST',
      '/api/v2/health-index/benchmark/consent',
      'tok_main',
      { opted_in: true, vertical_norm: 'Shopping', county_norm: 'Nairobi' },
      'idem_consent_in_1'
    );
    assert.equal(optInRes.status, 200);
    assert.equal((optInRes.json.consent as { opted_in: boolean }).opted_in, true);

    // Seed 8 more opted-in businesses (total 9 < 10) -> MUST remain locked!
    const nowIso = new Date().toISOString();
    for (let i = 1; i <= 8; i += 1) {
      sqlite
        .prepare(
          `INSERT INTO benchmark_contributions (
            business_id, period_ym, vertical_norm, county_norm, opted_in,
            overall_score_bps, liquidity_score_bps, profitability_score_bps,
            solvency_score_bps, efficiency_score_bps, inventory_health_score_bps,
            customer_retention_score_bps, compliance_score_bps, continuity_score_bps,
            current_ratio_bps, gross_margin_bps, net_margin_bps, updated_at
          ) VALUES (?, ?, 'Shopping', 'Nairobi', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `peer_${i}`,
          periodYm,
          5000 + i * 300,
          5500 + i * 250,
          4800 + i * 350,
          6000 + i * 200,
          5200 + i * 200,
          5800 + i * 200,
          5000 + i * 200,
          7000 + i * 150,
          6500 + i * 200,
          12000 + i * 800,
          2000 + i * 150,
          800 + i * 120,
          nowIso
        );
    }

    const benchNine = await apiReq(
      env,
      'GET',
      `/api/v2/health-index/benchmark?period_ym=${periodYm}&vertical_norm=Shopping&county_norm=Nairobi`,
      'tok_main'
    );
    assert.equal(benchNine.status, 200);
    assert.equal(benchNine.json.opted_in, true);
    assert.equal(benchNine.json.eligible, false);
    assert.equal(benchNine.json.min_cohort_required, MINIMUM_BENCHMARK_COHORT);
    assert.equal(benchNine.json.contributor_count, 9);
    assert.deepEqual(benchNine.json.distributions, []);

    // Add 10th opted-in contributor (and 1 non-opted-in business in same cohort which must be excluded)
    sqlite
      .prepare(
        `INSERT INTO benchmark_contributions (
          business_id, period_ym, vertical_norm, county_norm, opted_in,
          overall_score_bps, liquidity_score_bps, profitability_score_bps,
          solvency_score_bps, efficiency_score_bps, inventory_health_score_bps,
          customer_retention_score_bps, compliance_score_bps, continuity_score_bps,
          current_ratio_bps, gross_margin_bps, net_margin_bps, updated_at
        ) VALUES ('peer_9', ?, 'Shopping', 'Nairobi', 1, 7800, 8200, 7600, 8000, 7100, 7400, 6800, 8600, 8400, 21000, 3500, 1900, ?),
                 ('peer_optout', ?, 'Shopping', 'Nairobi', 0, 9999, 9999, 9999, 9999, 9999, 9999, 9999, 9999, 9999, 99999, 9999, 9999, ?)`
      )
      .run(periodYm, nowIso, periodYm, nowIso);

    const benchTen = await apiReq(
      env,
      'GET',
      `/api/v2/health-index/benchmark?period_ym=${periodYm}&vertical_norm=Shopping&county_norm=Nairobi`,
      'tok_main'
    );
    assert.equal(benchTen.status, 200);
    assert.equal(benchTen.json.opted_in, true);
    assert.equal(benchTen.json.eligible, true);
    assert.equal(benchTen.json.contributor_count, 10);
    const distributions = benchTen.json.distributions as Array<{
      metric_key: string;
      sample_count: number;
      p25: number | null;
      p50_median: number | null;
      p75: number | null;
    }>;
    assert.ok(distributions.length >= 10);
    // Ensure serialized response never exposes any peer business_id
    const serialized = JSON.stringify(benchTen.json);
    assert.equal(serialized.includes('peer_1'), false);
    assert.equal(serialized.includes('peer_9'), false);
    assert.equal(serialized.includes('peer_optout'), false);

    // Opting out immediately deletes biz_main contribution and locks benchmark view
    const optOutRes = await apiReq(
      env,
      'POST',
      '/api/v2/health-index/benchmark/consent',
      'tok_main',
      { opted_in: false },
      'idem_consent_out_1'
    );
    assert.equal(optOutRes.status, 200);
    const remainingOwn = sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM benchmark_contributions WHERE business_id = 'biz_main'")
      .get() as { cnt: number };
    assert.equal(remainingOwn.cnt, 0);
  } finally {
    sqlite.close();
  }
});


test('health-index snapshots and challenges isolate branch reads, parent links and idempotency replay', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  try {
    seedVendorTenant(sqlite, {
      uid: 'biz_health_branch',
      username: 'healthbranch',
      token: 'tok_health_branch',
    });
    const now = new Date().toISOString();
    const branchManagerId = 'stf_health_branch_manager';
    seedTestStaff(sqlite, { businessId: 'biz_health_branch', staffId: branchManagerId, role: 'manager' });
    sqlite.prepare(`UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main'
      WHERE business_id = ? AND staff_id = ?`).run('biz_health_branch', branchManagerId);
    sqlite.prepare(`
      INSERT INTO branches (business_id, id, legal_entity_id, code, name, county, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'BR-B', 'Branch B', 'Nairobi', 0, 1, ?, ?)
    `).run('biz_health_branch', 'le_biz_health_branch', now, now);
    const healthVendorProfile = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
      .get('biz_health_branch') as { vendor_profile: string };
    const healthProfile = JSON.parse(healthVendorProfile.vendor_profile) as Record<string, unknown>;
    healthProfile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(healthProfile), 'biz_health_branch');

    const mainRule = await apiReq(env, 'POST', '/api/v2/health-index/rules', 'tok_health_branch', {
      branch_id: 'main', rule_key: 'TARGET_GROSS_MARGIN_BPS', value_int: 3000, effective_from: '2026-12-01',
    }, 'shared-health-rule-key');
    const branchBRule = await apiReq(env, 'POST', '/api/v2/health-index/rules', 'tok_health_branch', {
      branch_id: 'branch_b', rule_key: 'TARGET_GROSS_MARGIN_BPS', value_int: 4200, effective_from: '2026-12-01',
    }, 'shared-health-rule-key');
    assert.equal(mainRule.status, 200, JSON.stringify(mainRule.json));
    assert.equal(branchBRule.status, 200, JSON.stringify(branchBRule.json));
    const mainRules = await apiReq(env, 'GET', '/api/v2/health-index/rules?branch_id=main', 'tok_health_branch');
    const branchBRules = await apiReq(env, 'GET', '/api/v2/health-index/rules?branch_id=branch_b', 'tok_health_branch');
    const mainRuleRows = mainRules.json.rules as Array<{ branch_id: string; value_int: number; rule_key: string }>;
    const branchBRuleRows = branchBRules.json.rules as Array<{ branch_id: string; value_int: number; rule_key: string }>;
    assert.ok(mainRuleRows.some((row) => row.branch_id === 'main' && row.value_int === 3000));
    assert.ok(!mainRuleRows.some((row) => row.branch_id === 'branch_b'));
    assert.ok(branchBRuleRows.some((row) => row.branch_id === 'branch_b' && row.value_int === 4200));
    assert.ok(!branchBRuleRows.some((row) => row.branch_id === 'main'));
    const branchManagerRules = await apiReq(
      env, 'GET', '/api/v2/health-index/rules?branch_id=main', 'tok_health_branch',
      undefined, undefined, { 'x-staff-id': branchManagerId }
    );
    assert.equal(branchManagerRules.status, 200);
    assert.ok(!(branchManagerRules.json.rules as Array<{ branch_id: string }>).some((row) => row.branch_id === 'branch_b'));
    const branchManagerInputs = await apiReq(
      env, 'GET', '/api/v2/health-index/inputs?branch_id=main&period_ym=2026-12&as_of_date=2026-12-17',
      'tok_health_branch', undefined, undefined, { 'x-staff-id': branchManagerId }
    );
    assert.equal(branchManagerInputs.status, 200, JSON.stringify(branchManagerInputs.json));
    assert.ok(!(branchManagerInputs.json.rules as Array<{ branch_id: string }>).some((row) => row.branch_id === 'branch_b'));

    const branchConsentRead = await apiReq(
      env, 'GET', '/api/v2/health-index/benchmark/consent', 'tok_health_branch',
      undefined, undefined, { 'x-staff-id': branchManagerId }
    );
    assert.equal(branchConsentRead.status, 403);
    const branchConsentWrite = await apiReq(
      env, 'POST', '/api/v2/health-index/benchmark/consent', 'tok_health_branch',
      { opted_in: true }, 'branch-global-consent', { 'x-staff-id': branchManagerId }
    );
    assert.equal(branchConsentWrite.status, 403);

    const mainSnap = await apiReq(env, 'POST', '/api/v2/health-index/snapshots', 'tok_health_branch', {
      assessment: { branch_id: 'main', as_of_date: '2026-12-17', period_ym: '2026-12', pillars: [] },
    }, 'shared-snapshot-key');
    const branchBSnap = await apiReq(env, 'POST', '/api/v2/health-index/snapshots', 'tok_health_branch', {
      assessment: { branch_id: 'branch_b', as_of_date: '2026-12-17', period_ym: '2026-12', pillars: [] },
    }, 'shared-snapshot-key');
    assert.equal(mainSnap.status, 200, JSON.stringify(mainSnap.json));
    assert.equal(branchBSnap.status, 200, JSON.stringify(branchBSnap.json));
    const mainSnapshotId = String((mainSnap.json.snapshot as { id: string }).id);
    const branchBSnapshotId = String((branchBSnap.json.snapshot as { id: string }).id);
    assert.notEqual(mainSnapshotId, branchBSnapshotId);
    assert.equal((mainSnap.json.snapshot as { branch_id: string }).branch_id, 'main');
    assert.equal((branchBSnap.json.snapshot as { branch_id: string }).branch_id, 'branch_b');
    const mainSnapshotList = await apiReq(env, 'GET', '/api/v2/health-index/snapshots?branch_id=main', 'tok_health_branch');
    const branchBSnapshotList = await apiReq(env, 'GET', '/api/v2/health-index/snapshots?branch_id=branch_b', 'tok_health_branch');
    assert.deepEqual((mainSnapshotList.json.snapshots as Array<{ id: string }>).map((x) => x.id), [mainSnapshotId]);
    assert.deepEqual((branchBSnapshotList.json.snapshots as Array<{ id: string }>).map((x) => x.id), [branchBSnapshotId]);

    const mainChallenge = await apiReq(env, 'POST', '/api/v2/health-index/challenges', 'tok_health_branch', {
      branch_id: 'main',
      snapshot_id: mainSnapshotId,
      pillar_key: 'INVENTORY_HEALTH',
      indicator_key: 'main-stock',
      challenge_type: 'MISSING_DATA',
      reason: 'Main branch stocktake evidence is pending.',
    }, 'shared-challenge-key');
    const branchBChallenge = await apiReq(env, 'POST', '/api/v2/health-index/challenges', 'tok_health_branch', {
      branch_id: 'branch_b',
      snapshot_id: branchBSnapshotId,
      pillar_key: 'INVENTORY_HEALTH',
      indicator_key: 'branch-b-stock',
      challenge_type: 'MISSING_DATA',
      reason: 'Branch B stocktake evidence is pending.',
    }, 'shared-challenge-key');
    assert.equal(mainChallenge.status, 200, JSON.stringify(mainChallenge.json));
    assert.equal(branchBChallenge.status, 200, JSON.stringify(branchBChallenge.json));
    const mainChallengeId = String((mainChallenge.json.challenge as { id: string }).id);
    const branchBChallengeId = String((branchBChallenge.json.challenge as { id: string }).id);
    assert.notEqual(mainChallengeId, branchBChallengeId);

    const wrongParent = await apiReq(env, 'POST', '/api/v2/health-index/challenges', 'tok_health_branch', {
      branch_id: 'branch_b',
      snapshot_id: mainSnapshotId,
      pillar_key: 'INVENTORY_HEALTH',
      indicator_key: 'foreign-snapshot',
      challenge_type: 'MISSING_DATA',
      reason: 'Must reject a snapshot owned by another branch.',
    }, 'wrong-snapshot-branch');
    assert.equal(wrongParent.status, 404);

    const mainList = await apiReq(env, 'GET', '/api/v2/health-index/challenges?branch_id=main', 'tok_health_branch');
    const branchBList = await apiReq(env, 'GET', '/api/v2/health-index/challenges?branch_id=branch_b', 'tok_health_branch');
    assert.equal(mainList.status, 200);
    assert.equal(branchBList.status, 200);
    assert.deepEqual((mainList.json.challenges as Array<{ id: string }>).map((x) => x.id), [mainChallengeId]);
    assert.deepEqual((branchBList.json.challenges as Array<{ id: string }>).map((x) => x.id), [branchBChallengeId]);

    const mainResolved = await apiReq(env, 'POST', `/api/v2/health-index/challenges/${mainChallengeId}/resolve`, 'tok_health_branch', {
      status: 'RESOLVED', resolution_note: 'Main branch evidence reviewed.',
    }, 'shared-resolve-key');
    const branchBResolved = await apiReq(env, 'POST', `/api/v2/health-index/challenges/${branchBChallengeId}/resolve`, 'tok_health_branch', {
      status: 'RESOLVED', resolution_note: 'Branch B evidence reviewed.',
    }, 'shared-resolve-key');
    assert.equal(mainResolved.status, 200, JSON.stringify(mainResolved.json));
    assert.equal(branchBResolved.status, 200, JSON.stringify(branchBResolved.json));
    assert.equal((mainResolved.json.challenge as { id: string }).id, mainChallengeId);
    assert.equal((branchBResolved.json.challenge as { id: string }).id, branchBChallengeId);
  } finally {
    sqlite.close();
  }
});
