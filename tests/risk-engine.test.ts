import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import { handleRiskWorkerMessage } from '../src/risk/worker.ts';
import {
  buildEclAllowanceAdjustmentJournal,
  computeRiskEngine,
  resolveRiskPolicyBundle,
  runRiskStressTest,
} from '../src/shared/risk/engine.ts';
import {
  RISK_ESTIMATE_DISCLAIMER,
  type RiskDatasetPayload,
  type RiskRuleRecord,
} from '../src/shared/risk/types.ts';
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
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Traders`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'retail_duka',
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
      ) VALUES (?, ?, ?, ?, NULL, NULL, 'vat_registered', 'NEEDS_VERIFICATION', 1, ?, ?)`
    )
    .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (
        id, owner_uid, organisation_id, legal_entity_id, business_type,
        display_name, default_branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'main', 'active', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (
        business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
      ) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
}

function buildSampleDataset(): RiskDatasetPayload {
  const nowIso = '2026-04-01T00:00:00Z';
  const rules: RiskRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      branch_id: '*',
      rule_key: 'PD_PRIOR_CURRENT_BPS',
      value_int: 200,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: null,
      created_by: null,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'r2',
      business_id: 'biz_1',
      branch_id: '*',
      rule_key: 'PD_PRIOR_90_PLUS_BPS',
      value_int: 7500,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: null,
      created_by: null,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'r3',
      business_id: 'biz_1',
      branch_id: '*',
      rule_key: 'SIMULATION_TRIALS',
      value_int: 400,
      unit: 'count',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      note: null,
      created_by: null,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  const policy = resolveRiskPolicyBundle(rules, {
    business_id: 'biz_1',
    branch_id: 'main',
    as_of_date: '2026-04-01',
  });

  return {
    business_id: 'biz_1',
    branch_id: '__consolidated__',
    as_of_date: '2026-04-01',
    horizon_days: 90,
    presentation_currency: 'KES',
    policy,
    branches: [{ id: 'main', code: 'MAIN', name: 'Main Branch', is_default: true }],
    ar_customers: [
      {
        id: 'cust_a',
        branch_id: 'main',
        name: 'Alpha Wholesalers',
        credit_limit_minor: 500_000,
        payment_terms_days: 30,
        status: 'ACTIVE',
      },
      {
        id: 'cust_b',
        branch_id: 'main',
        name: 'Beta Hardware',
        credit_limit_minor: 200_000,
        payment_terms_days: 30,
        status: 'BLOCKED',
      },
    ],
    ar_invoices: [
      {
        id: 'inv_1',
        branch_id: 'main',
        customer_id: 'cust_a',
        invoice_no: 'INV-001',
        invoice_date: '2026-03-20',
        due_date: '2026-04-19', // CURRENT
        currency: 'KES',
        fx_rate: 1,
        total_minor: 300_000,
        paid_minor: 0,
        credited_minor: 0,
        written_off_minor: 0,
        balance_minor: 300_000,
        status: 'OPEN',
      },
      {
        id: 'inv_2',
        branch_id: 'main',
        customer_id: 'cust_b',
        invoice_no: 'INV-002',
        invoice_date: '2025-11-01',
        due_date: '2025-12-01', // 90+ days overdue
        currency: 'USD',
        fx_rate: 130,
        total_minor: 2_000,
        paid_minor: 0,
        credited_minor: 0,
        written_off_minor: 0,
        balance_minor: 2_000,
        status: 'OPEN',
      },
    ],
    ap_bills: [
      {
        id: 'bill_1',
        branch_id: 'main',
        supplier_id: 'sup_1',
        supplier_name: 'Nairobi Mills Ltd',
        bill_date: '2026-03-10',
        due_date: '2026-04-10',
        currency: 'USD',
        fx_rate: 130,
        total_minor: 5_000,
        balance_minor: 5_000,
        status: 'OPEN',
      },
      {
        id: 'bill_2',
        branch_id: 'main',
        supplier_id: 'sup_2',
        supplier_name: 'Coast Distributors',
        bill_date: '2026-03-15',
        due_date: '2026-04-15',
        currency: 'KES',
        fx_rate: 1,
        total_minor: 200_000,
        balance_minor: 200_000,
        status: 'OPEN',
      },
    ],
    purchase_orders: [],
    gl_balances: [
      {
        account_code: '1030',
        name: 'Bank',
        account_type: 'ASSET',
        normal_side: 'DEBIT',
        subtype: 'cash',
        net_balance_minor: 2_500_000,
        debit_total_minor: 2_500_000,
        credit_total_minor: 0,
      },
      {
        account_code: '1300',
        name: 'Inventory',
        account_type: 'ASSET',
        normal_side: 'DEBIT',
        subtype: 'inventory',
        net_balance_minor: 1_800_000,
        debit_total_minor: 1_800_000,
        credit_total_minor: 0,
      },
      {
        account_code: '2010',
        name: 'Accounts Payable',
        account_type: 'LIABILITY',
        normal_side: 'CREDIT',
        subtype: 'payable',
        net_balance_minor: 900_000,
        debit_total_minor: 0,
        credit_total_minor: 900_000,
      },
      {
        account_code: '3010',
        name: 'Owner Capital',
        account_type: 'EQUITY',
        normal_side: 'CREDIT',
        subtype: 'capital',
        net_balance_minor: 3_400_000,
        debit_total_minor: 0,
        credit_total_minor: 3_400_000,
      },
    ],
    daily_cash: Array.from({ length: 20 }, (_, i) => ({
      branch_id: 'main',
      business_date: `2026-03-${String(i + 1).padStart(2, '0')}`,
      inflow_minor: 150_000 + (i % 4) * 20_000,
      outflow_minor: 130_000 + (i % 3) * 35_000,
      net_cash_flow_minor: 20_000 + (i % 4) * 20_000 - (i % 3) * 35_000,
    })),
    daily_sales: Array.from({ length: 20 }, (_, i) => ({
      branch_id: 'main',
      business_date: `2026-03-${String(i + 1).padStart(2, '0')}`,
      revenue_minor: 220_000 + (i % 5) * 30_000,
      cogs_minor: 150_000 + (i % 4) * 25_000,
      gross_profit_minor: 70_000 + (i % 5) * 30_000 - (i % 4) * 25_000,
    })),
    treasury_accounts: [
      {
        id: 'tr_kes',
        branch_id: 'main',
        account_code: '1030',
        account_name: 'KCB Main',
        account_kind: 'BANK',
        currency: 'KES',
        current_balance_minor: 2_500_000,
        available_balance_minor: 2_500_000,
      },
      {
        id: 'tr_usd',
        branch_id: 'main',
        account_code: '1035',
        account_name: 'USD Wallet',
        account_kind: 'FX_WALLET',
        currency: 'USD',
        current_balance_minor: 1_000,
        available_balance_minor: 1_000,
      },
    ],
    fx_rates: [
      {
        base_currency: 'USD',
        quote_currency: 'KES',
        rate_micros: 130_000_000,
        rate_type: 'SPOT',
        effective_from: '2026-01-01',
        verification_status: 'VERIFIED',
      },
    ],
    inventory_snapshots: [
      {
        sku_id: 'sku_1',
        sku_name: 'Cement 50kg',
        branch_id: 'main',
        qty_on_hand: 40,
        unit_cost_minor: 75_000,
        stock_value_minor: 1_200_000,
        stockout_prob_bps: 4200,
        excess_prob_bps: 500,
        dead_stock_risk_tier: 'NONE',
        dead_stock_value_minor: 0,
        expiry_risk_tier: 'NONE',
        expiry_at_risk_value_minor: 0,
        shrinkage_loss_minor: 15_000,
        mean_daily_demand: 5,
        supplier_id: 'sup_1',
        supplier_name: 'Nairobi Mills Ltd',
      },
    ],
    active_leases: [],
    prior_cash_snapshot: null,
    current_ecl_allowance_minor: 50_000,
    seed: 20260401,
  };
}

test('Risk Engine computes PD*LGD*EAD, VaR/CVaR ordering, ratios, concentration, FX, and stress tests', () => {
  const dataset = buildSampleDataset();
  const res = computeRiskEngine(dataset);

  // 1. Disclaimer & formula presence
  assert.equal(res.estimate_disclaimer, RISK_ESTIMATE_DISCLAIMER);
  assert.equal(res.ecl.formula, 'EL = PD × LGD × EAD');
  assert.equal(res.ecl.estimate_disclaimer, RISK_ESTIMATE_DISCLAIMER);

  // 2. Per-customer & per-bucket PD*LGD*EAD
  const custB = res.ecl.customers.find((c) => c.customer_id === 'cust_b')!;
  const custA = res.ecl.customers.find((c) => c.customer_id === 'cust_a')!;
  assert.ok(custB && custA);
  assert.equal(custB.ead_minor, 260_000); // 2,000 USD * 130
  assert.ok(custB.pd_bps > custA.pd_bps, 'Blocked 90+d customer should have higher PD');
  assert.equal(
    custA.el_minor,
    Math.round((custA.ead_minor * custA.pd_bps * custA.lgd_bps) / 100_000_000)
  );

  // 3. VaR / CVaR mathematical invariants
  assert.ok(res.var_cvar.sim_30d_var_95_minor >= 0);
  assert.ok(res.var_cvar.sim_30d_cvar_95_minor >= res.var_cvar.sim_30d_var_95_minor);
  assert.ok(res.var_cvar.sim_30d_var_99_minor >= res.var_cvar.sim_30d_var_95_minor);
  assert.ok(res.var_cvar.sim_30d_cvar_99_minor >= res.var_cvar.sim_30d_var_99_minor);

  // 4. Liquidity, Solvency, Supplier HHI, Inventory & FX exposure
  assert.ok((res.liquidity.current_ratio_bps ?? 0) > 10000);
  assert.ok(res.supplier_concentration.hhi_bps > 5000); // sup_1 650k vs sup_2 200k => high HHI
  assert.equal(res.supplier_concentration.single_source_sku_count, 1);
  assert.equal(res.inventory_risk.stockout_risk_sku_count, 1);
  assert.equal(res.fx_exposure.currencies.length, 1);
  assert.equal(res.fx_exposure.currencies[0].currency, 'USD');
  // USD cash 1000 + AR 2000 - AP 5000 = -2000 USD => -260,000 KES
  assert.equal(res.fx_exposure.total_net_fx_exposure_minor, -260_000);
  assert.ok(res.fx_exposure.fx_shock_pnl_impact_minor < 0);

  // 5. Editable Stress Test worsens risk under adverse shocks
  const stressed = runRiskStressTest(dataset, res, {
    revenue_shock_bps: 3000,
    cogs_shock_bps: 2000,
    ar_pd_shock_bps: 2000,
    ar_lgd_shock_bps: 1000,
    fx_shock_bps: 2000,
    outflow_surge_bps: 2500,
    supplier_disruption_bps: 5000,
  });
  assert.ok(stressed.deltas.el_increase_minor > 0);
  assert.ok(stressed.deltas.revenue_delta_minor < 0);
  assert.ok(stressed.deltas.cash_delta_minor < 0);
  assert.equal(stressed.estimate_disclaimer, RISK_ESTIMATE_DISCLAIMER);

  // 6. Web Worker message handler parity
  const workerRes = handleRiskWorkerMessage({
    id: 'msg_1',
    type: 'COMPUTE_RISK_ENGINE',
    payload: dataset,
  });
  assert.equal(workerRes.ok, true);
  if (workerRes.ok && workerRes.type === 'COMPUTE_RISK_ENGINE') {
    assert.equal(workerRes.result.ecl.total_el_minor, res.ecl.total_el_minor);
    assert.equal(workerRes.result.var_cvar.sim_30d_cvar_95_minor, res.var_cvar.sim_30d_cvar_95_minor);
  }

  // 7. Balanced ECL adjustment journal
  const jrn = buildEclAllowanceAdjustmentJournal({
    id: 'jrn_test',
    business_id: 'biz_1',
    entry_date: '2026-04-01',
    delta_minor: 120_000,
  });
  assert.equal(jrn.total_debit_kes, 1200);
  assert.equal(jrn.total_credit_kes, 1200);
});

test('Risk Engine Worker endpoints enforce tenancy, idempotency, rules, snapshots, scenarios & ECL journal', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_risk_a', username: 'risk_a', token: 'tok_risk_a' });
  seedVendorTenant(sqlite, { uid: 'biz_risk_b', username: 'risk_b', token: 'tok_risk_b' });

  const nowIso = new Date().toISOString();
  // Seed an AR customer + overdue invoice for tenant A
  sqlite
    .prepare(
      `INSERT INTO ar_customers (
        id, business_id, branch_id, name, credit_limit_minor, credit_limit_enforced,
        payment_terms_days, receivable_account_code, status, created_at, updated_at
      ) VALUES ('cust_1', 'biz_risk_a', 'main', 'Kikuyu Hardware', 100000, 1, 30, '1100', 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO ar_invoices (
        id, business_id, branch_id, customer_id, invoice_no, invoice_date, due_date,
        currency, fx_rate, total_minor, paid_minor, credited_minor, debited_minor,
        written_off_minor, balance_minor, status, source_kind, idempotency_key, created_at, updated_at
      ) VALUES ('inv_a1', 'biz_risk_a', 'main', 'cust_1', 'INV-A1', '2025-12-01', '2026-01-01', 'KES', 1, 80000, 0, 0, 0, 0, 80000, 'OPEN', 'AR_INVOICE', 'idem_inv_a1', ?, ?)`
    )
    .run(nowIso, nowIso);

  // 1. Rules GET seeds NEEDS_VERIFICATION defaults
  const rulesRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/rules', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(rulesRes.status, 200);
  const rulesJson = (await rulesRes.json()) as {
    rules: RiskRuleRecord[];
    estimate_disclaimer: string;
  };
  assert.ok(rulesJson.rules.length >= 20);
  assert.ok(rulesJson.rules.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));
  assert.equal(rulesJson.estimate_disclaimer, RISK_ESTIMATE_DISCLAIMER);

  // 2. Rules POST requires idempotency key
  const noIdemRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/rules', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_risk_a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ rule_key: 'PD_PRIOR_CURRENT_BPS', value_int: 250 }),
    }),
    env
  );
  assert.equal(noIdemRes.status, 400);

  // 3. Cross-tenant isolation -> 403
  const crossTenantRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/inputs?business_id=biz_risk_a', {
      headers: { Authorization: 'Bearer tok_risk_b' },
    }),
    env
  );
  assert.equal(crossTenantRes.status, 403);

  // 4. Bounded inputs -> Web Worker -> Save Snapshot
  const inputsRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/inputs?as_of_date=2026-04-01', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(inputsRes.status, 200);
  const inputsBody = (await inputsRes.json()) as {
    dataset: RiskDatasetPayload;
    estimate_disclaimer: string;
  };
  assert.equal(inputsBody.dataset.ar_invoices.length, 1);

  const workerOut = handleRiskWorkerMessage({
    id: 'wk_test',
    type: 'COMPUTE_RISK_ENGINE',
    payload: inputsBody.dataset,
  });
  assert.equal(workerOut.ok, true);
  if (!workerOut.ok || workerOut.type !== 'COMPUTE_RISK_ENGINE') return;

  const snapSaveRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/snapshots', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_risk_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'snap_a_1',
      },
      body: JSON.stringify({ result: workerOut.result }),
    }),
    env
  );
  assert.equal(snapSaveRes.status, 200);

  // Replay with same idempotency key
  const snapReplay = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/snapshots', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_risk_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'snap_a_1',
      },
      body: JSON.stringify({ result: workerOut.result }),
    }),
    env
  );
  assert.equal(snapReplay.status, 200);

  const snapListRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/snapshots', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(snapListRes.status, 200);
  const snapListJson = (await snapListRes.json()) as { snapshots: Array<{ total_ead_minor: number; estimate_disclaimer: string }> };
  assert.equal(snapListJson.snapshots.length, 1);
  assert.equal(snapListJson.snapshots[0].total_ead_minor, 80_000);
  assert.equal(snapListJson.snapshots[0].estimate_disclaimer, RISK_ESTIMATE_DISCLAIMER);

  // 5. Save & list stress test scenario
  const scenRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/scenarios', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_risk_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'scen_a_1',
      },
      body: JSON.stringify({
        branch_id: '__consolidated__',
        name: 'Severe Drought Stress',
        shocks: workerOut.result.stress_test.shocks,
        comparison: workerOut.result.stress_test,
      }),
    }),
    env
  );
  assert.equal(scenRes.status, 201);

  const scenListRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/scenarios', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(scenListRes.status, 200);
  const scenListJson = (await scenListRes.json()) as { scenarios: Array<{ name: string }> };
  assert.equal(scenListJson.scenarios.length, 1);
  assert.equal(scenListJson.scenarios[0].name, 'Severe Drought Stress');

  // 6. Post balanced management ECL adjustment journal
  const eclPostRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/ecl-provision', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_risk_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'ecl_jrn_a1',
      },
      body: JSON.stringify({
        branch_id: 'main',
        entry_date: '2026-04-01',
        delta_minor: workerOut.result.ecl.total_el_minor,
      }),
    }),
    env
  );
  assert.equal(eclPostRes.status, 201);
  const eclPostJson = (await eclPostRes.json()) as { ok: boolean; journal_id: string };
  assert.equal(eclPostJson.ok, true);
  assert.ok(eclPostJson.journal_id);

  // Branch B has its own risk resources and cannot read consolidated or Main
  // snapshots/scenarios by omitting branch_id.
  sqlite.prepare(
    `INSERT INTO branches (
       business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
     ) VALUES ('biz_risk_a', 'branch_b', 'le_biz_risk_a', 'BR-B', 'Branch B', 0, 1, ?, ?)`
  ).run(nowIso, nowIso);
  const userRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
    .get('biz_risk_a') as { vendor_profile: string };
  const vendorProfile = JSON.parse(userRow.vendor_profile) as Record<string, unknown>;
  vendorProfile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
    .run(JSON.stringify(vendorProfile), 'biz_risk_a');

  sqlite.prepare(
    `INSERT INTO ar_customers (
       id, business_id, branch_id, name, credit_limit_minor, credit_limit_enforced,
       payment_terms_days, receivable_account_code, status, created_at, updated_at
     ) VALUES ('cust_branch_b', 'biz_risk_a', 'branch_b', 'Branch B Hardware',
               200000, 1, 30, '1100', 'ACTIVE', ?, ?)`
  ).run(nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO ar_invoices (
       id, business_id, branch_id, customer_id, invoice_no, invoice_date, due_date,
       currency, fx_rate, total_minor, paid_minor, credited_minor, debited_minor,
       written_off_minor, balance_minor, status, source_kind, idempotency_key, created_at, updated_at
     ) VALUES ('inv_branch_b', 'biz_risk_a', 'branch_b', 'cust_branch_b', 'INV-B1',
               '2026-03-01', '2026-03-31', 'KES', 1, 40000, 0, 0, 0, 0, 40000,
               'OPEN', 'AR_INVOICE', 'idem_inv_branch_b', ?, ?)`
  ).run(nowIso, nowIso);

  sqlite.prepare(
    `INSERT INTO risk_rules (
       id, business_id, branch_id, rule_key, value_int, unit, effective_from,
       verification_status, active, created_by, created_at, updated_at
     ) VALUES ('risk_main_rule_test', 'biz_risk_a', 'main', 'PD_PRIOR_CURRENT_BPS',
               350, 'bps', '2025-01-01', 'VERIFIED', 1, 'biz_risk_a', ?, ?)`
  ).run(nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO risk_rules (
       id, business_id, branch_id, rule_key, value_int, unit, effective_from,
       verification_status, active, created_by, created_at, updated_at
     ) VALUES ('risk_branch_b_rule_test', 'biz_risk_a', 'branch_b', 'PD_PRIOR_CURRENT_BPS',
               450, 'bps', '2025-01-01', 'VERIFIED', 1, 'biz_risk_a', ?, ?)`
  ).run(nowIso, nowIso);

  const branchResult = { ...workerOut.result, branch_id: 'branch_b' };
  const branchSnapSave = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/snapshots', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_risk_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'snap_a_1',
      },
      body: JSON.stringify({ result: branchResult }),
    }),
    env
  );
  assert.equal(branchSnapSave.status, 200);

  const branchScenarioSave = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/scenarios', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_risk_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'scen_a_1',
      },
      body: JSON.stringify({
        branch_id: 'branch_b',
        name: 'Branch B Stress',
        shocks: workerOut.result.stress_test.shocks,
        comparison: workerOut.result.stress_test,
      }),
    }),
    env
  );
  assert.equal(branchScenarioSave.status, 201);

  sqlite.prepare(
    `INSERT INTO role_assignments (
       id, business_id, subject_uid, subject_type, staff_id, role_id,
       scope_type, scope_id, active, created_by, created_at, updated_at
     ) VALUES ('ra_risk_branch_owner', 'biz_risk_a', 'biz_risk_a', 'user', NULL,
               'owner', 'branch', 'branch_b', 1, 'biz_risk_a', ?, ?)`
  ).run(nowIso, nowIso);

  sqlite.prepare(
    `INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at)
     VALUES ( 'owner', ?, ?), ( 'owner', ?, ?)`
  ).run('reports.view', nowIso, 'branches.manage', nowIso);

  const branchRulesRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/rules', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(branchRulesRes.status, 200);
  const branchRulesJson = (await branchRulesRes.json()) as { rules: RiskRuleRecord[] };
  assert.ok(branchRulesJson.rules.every((rule) => rule.branch_id === '*' || rule.branch_id === 'branch_b'));
  assert.ok(!branchRulesJson.rules.some((rule) => rule.branch_id === 'main'));

  const branchInputsRes = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/inputs?as_of_date=2026-04-01', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(branchInputsRes.status, 200);
  const branchInputsJson = (await branchInputsRes.json()) as { dataset: RiskDatasetPayload };
  assert.equal(branchInputsJson.dataset.branches.length, 1);
  assert.equal(branchInputsJson.dataset.branches[0].id, 'branch_b');
  assert.equal(branchInputsJson.dataset.ar_customers.length, 1);
  assert.equal(branchInputsJson.dataset.ar_customers[0].id, 'cust_branch_b');
  assert.equal(branchInputsJson.dataset.ar_invoices.length, 1);
  assert.equal(branchInputsJson.dataset.ar_invoices[0].id, 'inv_branch_b');

  const branchSnapList = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/snapshots', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(branchSnapList.status, 200);
  const branchSnapJson = (await branchSnapList.json()) as { snapshots: Array<{ branch_id: string }> };
  assert.equal(branchSnapJson.snapshots.length, 1);
  assert.equal(branchSnapJson.snapshots[0].branch_id, 'branch_b');

  const branchScenarioList = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/scenarios', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  const branchScenarioBody = await branchScenarioList.clone().text();
  assert.equal(branchScenarioList.status, 200, branchScenarioBody);
  const branchScenarioJson = (await branchScenarioList.json()) as { scenarios: Array<{ branch_id: string; name: string }> };
  assert.equal(branchScenarioJson.scenarios.length, 1);
  assert.equal(branchScenarioJson.scenarios[0].branch_id, 'branch_b');
  assert.equal(branchScenarioJson.scenarios[0].name, 'Branch B Stress');

  const deniedMainInputs = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/inputs?branch_id=main', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(deniedMainInputs.status, 403);
  const deniedMainSnapshots = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/snapshots?branch_id=main', {
      headers: { Authorization: 'Bearer tok_risk_a' },
    }),
    env
  );
  assert.equal(deniedMainSnapshots.status, 403);
  const deniedGlobalRule = await workerApp.fetch(
    new Request('http://localhost/api/v2/risk/rules', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_risk_a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'risk-global-rule-denied',
      },
      body: JSON.stringify({ rule_key: 'PD_PRIOR_CURRENT_BPS', value_int: 500, branch_id: '*' }),
    }),
    env
  );
  assert.equal(deniedGlobalRule.status, 403);
});
