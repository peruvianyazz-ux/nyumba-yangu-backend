import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import { handleCashFlowWorkerMessage } from '../src/cashFlow/worker.ts';
import {
  computeCashFlowForecast,
  learnArAgeingCollectionRates,
  resolveCashFlowPolicyBundle,
} from '../src/shared/cashFlow/engine.ts';
import type { CashFlowDatasetPayload } from '../src/shared/cashFlow/types.ts';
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

async function apiReq(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: string,
  urlPath: string,
  body?: unknown,
  headersExtra: Record<string, string> = {}
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...headersExtra,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await workerApp.fetch(
    new Request(`https://app.test${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    env
  );
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // ignore non-json
  }
  return { status: res.status, json, text };
}

test('learns AR ageing collection rates from history with Bayesian prior shrinkage', () => {
  const policy = resolveCashFlowPolicyBundle([], {
    business_id: 'biz_1',
    branch_id: 'main',
    as_of_date: '2026-04-01',
  });

  const arHistory = [
    // 5 historical invoices 22 days overdue as of 2026-04-01 (only 50% collected)
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `hist_030_${i}`,
      branch_id: 'main',
      invoice_date: '2026-02-24',
      due_date: '2026-03-10',
      total_minor: 100000,
      paid_minor: 50000,
      balance_minor: 50000,
      status: 'PARTIAL',
      last_payment_date: '2026-03-28',
    })),
    // Paid current invoice
    {
      id: 'hist_curr_1',
      branch_id: 'main',
      invoice_date: '2026-03-01',
      due_date: '2026-03-20',
      total_minor: 200000,
      paid_minor: 200000,
      balance_minor: 0,
      status: 'PAID',
      last_payment_date: '2026-03-15',
    },
  ];

  const openInvoices = [
    {
      id: 'open_1',
      branch_id: 'main',
      customer_id: 'c1',
      invoice_no: 'INV-101',
      invoice_date: '2026-03-05',
      due_date: '2026-03-20', // 12 days overdue -> 0_30 bucket
      total_minor: 100000,
      balance_minor: 100000,
      currency: 'KES',
      fx_rate: 1,
      source_kind: 'AR_INVOICE' as const,
    },
  ];

  const buckets = learnArAgeingCollectionRates(arHistory, openInvoices, '2026-04-01', policy);
  const b030 = buckets.find((b) => b.bucket === '0_30')!;
  const b90Plus = buckets.find((b) => b.bucket === '90_PLUS')!;

  assert.equal(b030.sample_count, 5);
  assert.equal(b030.empirical_rate_bps, 5000);
  // Prior 7800 (weight 5) blended with empirical 5000 (weight 5) => 6400 bps
  assert.equal(b030.effective_collection_rate_bps, 6400);
  assert.equal(b030.open_receivable_minor, 100000);
  assert.equal(b030.expected_collection_minor, 64000);

  // Sparse bucket falls back cleanly to policy prior
  assert.equal(b90Plus.sample_count, 0);
  assert.equal(b90Plus.empirical_rate_bps, null);
  assert.equal(b90Plus.effective_collection_rate_bps, policy.ar_prior_90_plus_bps);
});

test('computes Base/Best/Worst trajectories, 30/60/90d shortfall probability, shortage date, and minimum reserve', () => {
  const policy = resolveCashFlowPolicyBundle([], {
    business_id: 'biz_cf',
    branch_id: 'main',
    as_of_date: '2026-04-01',
  });

  const tightPayload: CashFlowDatasetPayload = {
    business_id: 'biz_cf',
    branch_id: 'main',
    as_of_date: '2026-04-01',
    horizon_days: 90,
    presentation_currency: 'KES',
    policy,
    branches: [
      {
        id: 'main',
        code: 'MAIN',
        name: 'Main Shop',
        is_default: true,
        opening_cash_minor: 2_500_000, // KES 25,000 starting cash
      },
    ],
    daily_cash_history: Array.from({ length: 30 }, (_, idx) => ({
      branch_id: 'main',
      business_date: `2026-03-${String((idx % 28) + 1).padStart(2, '0')}`,
      cash_in_minor: 150_000,
      mpesa_in_minor: 150_000,
      card_in_minor: 0,
      bank_in_minor: 0,
      wallet_in_minor: 0,
      cash_out_minor: 0,
      mpesa_out_minor: 0,
      bank_out_minor: 0,
    })),
    sales_forecasts: [],
    ar_open_invoices: [
      {
        id: 'inv_1',
        branch_id: 'main',
        customer_id: 'cust_1',
        invoice_no: 'INV-001',
        invoice_date: '2026-03-20',
        due_date: '2026-04-15',
        total_minor: 1_000_000,
        balance_minor: 1_000_000,
        currency: 'KES',
        fx_rate: 1,
        source_kind: 'AR_INVOICE',
      },
    ],
    ar_history: [],
    ap_open_bills: [
      {
        id: 'bill_1',
        branch_id: 'main',
        supplier_id: 'sup_1',
        bill_no: 'BILL-001',
        due_date: '2026-04-20',
        discount_due_date: '2026-04-10',
        discount_bps: 500, // 5% early discount in best case
        max_discount_minor: 200_000,
        balance_minor: 2_000_000,
        currency: 'KES',
        fx_rate: 1,
      },
    ],
    planned_pos: [
      {
        id: 'po_1',
        branch_id: 'main',
        po_no: 'PO-001',
        supplier_name: 'Wholesale Co',
        expected_date: '2026-05-05',
        remaining_minor: 3_000_000,
        status: 'APPROVED',
      },
    ],
    payroll_items: [
      {
        id: 'pr_apr',
        branch_id: 'main',
        period_ym: '2026-04',
        pay_date: '2026-04-28',
        net_pay_minor: 4_000_000,
        statutory_minor: 1_200_000,
        is_paid: false,
      },
    ],
    tax_obligations: [
      {
        id: 'vat_mar',
        branch_id: 'main',
        label: 'VAT 2026-03',
        due_date: '2026-04-20',
        amount_minor: 1_500_000,
        tax_family: 'VAT',
      },
    ],
    lease_obligations: [
      {
        id: 'lease_1',
        branch_id: 'main',
        lessor_name: 'Nairobi Arcade Ltd',
        due_date: '2026-04-05',
        payment_minor: 1_200_000,
      },
    ],
    liquidity_items: [],
    commitments: [
      {
        id: 'comm_loan',
        business_id: 'biz_cf',
        branch_id: 'main',
        direction: 'OUTFLOW',
        category: 'LOAN_REPAYMENT',
        title: 'Equipment Loan',
        amount_minor: 1_000_000,
        currency: 'KES',
        cadence: 'MONTHLY',
        start_date: '2026-04-10',
        due_day_of_month: 10,
        probability_bps: 10000,
        status: 'ACTIVE',
        created_at: '2026-03-01T00:00:00Z',
        updated_at: '2026-03-01T00:00:00Z',
      },
      {
        id: 'comm_util',
        business_id: 'biz_cf',
        branch_id: 'main',
        direction: 'OUTFLOW',
        category: 'UTILITIES',
        title: 'KPLC & Fibre',
        amount_minor: 400_000,
        currency: 'KES',
        cadence: 'MONTHLY',
        start_date: '2026-04-12',
        due_day_of_month: 12,
        probability_bps: 10000,
        status: 'ACTIVE',
        created_at: '2026-03-01T00:00:00Z',
        updated_at: '2026-03-01T00:00:00Z',
      },
    ],
    refund_history: [
      {
        branch_id: 'main',
        gross_sales_minor: 10_000_000,
        refunds_minor: 200_000, // 2% refund ratio
        sample_days: 30,
      },
    ],
    simulation_trials: 400,
    seed: 42,
  };

  const result = computeCashFlowForecast(tightPayload);
  assert.equal(result.daily_series.length, 90);
  assert.equal(result.learned_refund_rate_bps, 200);

  // Verify every stream has non-zero expected totals
  assert.ok(result.category_totals_90d.expected_pos_receipts_minor > 0);
  assert.ok(result.category_totals_90d.expected_ar_collections_minor > 0);
  assert.equal(result.category_totals_90d.supplier_payments_minor, 2_000_000);
  assert.equal(result.category_totals_90d.rent_minor, 1_200_000);
  assert.ok(result.category_totals_90d.payroll_minor >= 4_000_000);
  assert.ok(result.category_totals_90d.taxes_minor >= 1_500_000);
  assert.ok(result.category_totals_90d.loan_repayments_minor >= 3_000_000);
  assert.ok(result.category_totals_90d.utilities_minor >= 1_200_000);
  assert.equal(result.category_totals_90d.planned_purchases_minor, 3_000_000);
  assert.ok(result.category_totals_90d.refunds_minor > 0);

  // Monotonic horizons & Best >= Base >= Worst
  const h90 = result.horizons.find((h) => h.horizon_days === 90)!;
  assert.ok(h90.best_closing_cash_minor >= h90.base_closing_cash_minor);
  assert.ok(h90.base_closing_cash_minor >= h90.worst_closing_cash_minor);
  assert.ok(result.shortfall_prob_30d_bps <= result.shortfall_prob_60d_bps);
  assert.ok(result.shortfall_prob_60d_bps <= result.shortfall_prob_90d_bps);
  assert.ok(result.shortfall_prob_90d_bps > 0);
  assert.ok(result.estimated_shortage_date_worst !== null);
  assert.ok(result.recommended_min_reserve_minor > 0);
  assert.ok(result.reserve_gap_minor < 0);

  // Cash-rich scenario yields 0 shortfall risk and positive reserve buffer
  const richResult = computeCashFlowForecast({
    ...tightPayload,
    branches: [
      {
        id: 'main',
        code: 'MAIN',
        name: 'Main Shop',
        is_default: true,
        opening_cash_minor: 500_000_000,
      },
    ],
  });
  assert.equal(richResult.shortfall_prob_90d_bps, 0);
  assert.equal(richResult.estimated_shortage_date_base, null);
  assert.ok(richResult.reserve_gap_minor > 0);
});

test('Worker Cash Flow API enforces tenancy, seeds NEEDS_VERIFICATION rules, supports branch/consolidated inputs, snapshots, and GL settlement', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const bizUid = 'biz_cash_1';
  const token = 'tok_cash_1';
  seedVendorTenant(sqlite, { uid: bizUid, username: 'cashflowbiz', token });

  const otherUid = 'biz_other_99';
  const otherToken = 'tok_other_99';
  seedVendorTenant(sqlite, { uid: otherUid, username: 'otherbiz', token: otherToken });

  const nowIso = '2026-04-01T08:00:00Z';
  const today = new Date().toISOString().slice(0, 10);

  // Add second branch 'mombasa' + treasury balances
  sqlite
    .prepare(
      `INSERT INTO branches (
        business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
      ) VALUES (?, 'mombasa', ?, 'MSA', 'Mombasa Branch', 0, 1, ?, ?)`
    )
    .run(bizUid, `le_${bizUid}`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO treasury_accounts (
        id, business_id, legal_entity_id, branch_id, account_code, account_name,
        account_kind, currency, opening_balance_minor, current_balance_minor,
        available_balance_minor, is_primary, active, verification_status, created_at, updated_at
      ) VALUES
        ('ta_main', ?, ?, 'main', '1020', 'Main Bank', 'BANK', 'KES', 8000000, 8000000, 8000000, 1, 1, 'VERIFIED', ?, ?),
        ('ta_msa', ?, ?, 'mombasa', '1010', 'Mombasa Till', 'MPESA', 'KES', 3500000, 3500000, 3500000, 0, 1, 'VERIFIED', ?, ?)`
    )
    .run(bizUid, `le_${bizUid}`, nowIso, nowIso, bizUid, `le_${bizUid}`, nowIso, nowIso);

  // 1. Auto-seeds NEEDS_VERIFICATION rules
  const rulesRes = await apiReq(env, token, 'GET', '/api/v2/cash-flow/rules');
  assert.equal(rulesRes.status, 200);
  const rulesList = rulesRes.json.rules as Array<{ rule_key: string; verification_status: string }>;
  assert.equal(rulesList.length, 13);
  assert.ok(rulesList.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Verify/update a rule with Idempotency-Key
  const ruleUpdate = await apiReq(
    env,
    token,
    'POST',
    '/api/v2/cash-flow/rules',
    {
      rule_key: 'RESERVE_COVERAGE_DAYS',
      value_int: 45,
      verification_status: 'VERIFIED',
      effective_from: '2026-01-01',
    },
    { 'Idempotency-Key': 'cf_rule_upd_1' }
  );
  assert.equal(ruleUpdate.status, 200);
  assert.equal((ruleUpdate.json.policy as { reserve_coverage_days: number }).reserve_coverage_days, 45);

  // 3. Create branch-scoped commitment (Utilities) and replay idempotently
  const commBody = {
    branch_id: 'mombasa',
    category: 'UTILITIES',
    title: 'Mombasa KPLC Power',
    amount_minor: 250000,
    cadence: 'MONTHLY',
    start_date: today,
    due_day_of_month: 10,
    expense_or_liability_account_code: '5220',
    cash_account_code: '1010',
  };
  const commCreate1 = await apiReq(
    env,
    token,
    'POST',
    '/api/v2/cash-flow/commitments',
    commBody,
    { 'Idempotency-Key': 'cf_comm_1' }
  );
  const commCreate2 = await apiReq(
    env,
    token,
    'POST',
    '/api/v2/cash-flow/commitments',
    commBody,
    { 'Idempotency-Key': 'cf_comm_1' }
  );
  assert.equal(commCreate1.status, 200);
  assert.equal(commCreate2.status, 200);
  const commId = (commCreate1.json.commitment as { id: string }).id;
  assert.equal(commId, (commCreate2.json.commitment as { id: string }).id);

  // 4. Consolidated vs single-branch inputs + client Web Worker execution + snapshot persistence
  const consolidatedInputs = await apiReq(
    env,
    token,
    'GET',
    '/api/v2/cash-flow/inputs?branch_id=__consolidated__&horizon_days=90'
  );
  assert.equal(consolidatedInputs.status, 200);
  const workerRes = handleCashFlowWorkerMessage({
    id: 'test_job_1',
    type: 'COMPUTE_CASH_FLOW_FORECAST',
    payload: consolidatedInputs.json.dataset as CashFlowDatasetPayload,
  });
  assert.equal(workerRes.ok, true);
  if (workerRes.ok) {
    assert.equal(workerRes.result.starting_cash_minor, 11_500_000);
    assert.equal(workerRes.result.branch_breakdown.length, 2);

    const saveSnap = await apiReq(
      env,
      token,
      'POST',
      '/api/v2/cash-flow/snapshots',
      { forecast: workerRes.result },
      { 'Idempotency-Key': 'cf_snap_save_1' }
    );
    assert.equal(saveSnap.status, 200);
  }

  const msaInputs = await apiReq(
    env,
    token,
    'GET',
    '/api/v2/cash-flow/inputs?branch_id=mombasa&horizon_days=90'
  );
  assert.equal(msaInputs.status, 200);
  const msaWorkerRes = handleCashFlowWorkerMessage({
    id: 'test_job_2',
    type: 'COMPUTE_CASH_FLOW_FORECAST',
    payload: msaInputs.json.dataset as CashFlowDatasetPayload,
  });
  assert.equal(msaWorkerRes.ok, true);
  if (msaWorkerRes.ok) {
    assert.equal(msaWorkerRes.result.starting_cash_minor, 3_500_000);
    assert.equal(msaWorkerRes.result.branch_breakdown.length, 1);
    assert.ok(msaWorkerRes.result.category_totals_90d.utilities_minor >= 500_000);

    const saveMsaSnapshot = await apiReq(
      env,
      token,
      'POST',
      '/api/v2/cash-flow/snapshots',
      { forecast: msaWorkerRes.result },
      { 'Idempotency-Key': 'cf_snap_save_1' }
    );
    assert.equal(saveMsaSnapshot.status, 200);
  }

  // 5. Settle commitment posts balanced double-entry journal to GL
  const settleRes = await apiReq(
    env,
    token,
    'POST',
    `/api/v2/cash-flow/commitments/${commId}/settle`,
    { entry_date: today, amount_minor: 250000 },
    { 'Idempotency-Key': 'cf_settle_1' }
  );
  assert.equal(settleRes.status, 200);
  const journalId = settleRes.json.journal_id as string;
  assert.ok(journalId);

  const journalRow = sqlite
    .prepare(
      `SELECT total_debit_minor, total_credit_minor FROM journal_entries
       WHERE id = ? AND business_id = ?`
    )
    .get(journalId, bizUid) as { total_debit_minor: number; total_credit_minor: number };
  assert.equal(journalRow.total_debit_minor, 250000);
  assert.equal(journalRow.total_credit_minor, 250000);

  // 6. Tenancy enforcement: cross-tenant business_id & unowned branch rejected with 403
  const crossTenant = await apiReq(
    env,
    otherToken,
    'GET',
    `/api/v2/cash-flow/inputs?business_id=${bizUid}`
  );
  assert.equal(crossTenant.status, 403);

  const badBranch = await apiReq(
    env,
    otherToken,
    'GET',
    '/api/v2/cash-flow/inputs?branch_id=mombasa'
  );
  assert.equal(badBranch.status, 403);

  // 7. Branch-restricted cash-flow actors must not receive consolidated or
  // other-branch cash, rules, snapshots, or commitment resources.
  const mainSameKey = await apiReq(
    env,
    token,
    'POST',
    '/api/v2/cash-flow/commitments',
    {
      branch_id: 'main',
      category: 'UTILITIES',
      title: 'Main Branch Power',
      amount_minor: 180000,
      cadence: 'MONTHLY',
      start_date: today,
      due_day_of_month: 12,
    },
    { 'Idempotency-Key': 'cf_comm_1' }
  );
  assert.equal(mainSameKey.status, 200);
  const mainCommitmentId = (mainSameKey.json.commitment as { id: string }).id;
  assert.notEqual(mainCommitmentId, commId);

  const globalCommitment = await apiReq(
    env,
    token,
    'POST',
    '/api/v2/cash-flow/commitments',
    {
      branch_id: '*',
      category: 'RENT',
      title: 'Consolidated Rent',
      amount_minor: 900000,
      cadence: 'MONTHLY',
      start_date: today,
      due_day_of_month: 1,
    },
    { 'Idempotency-Key': 'cf_global_commitment_1' }
  );
  assert.equal(globalCommitment.status, 200);
  const globalCommitmentId = (globalCommitment.json.commitment as { id: string }).id;

  sqlite.prepare(
    `INSERT INTO role_assignments (
       id, business_id, subject_uid, subject_type, staff_id, role_id,
       scope_type, scope_id, active, created_by, created_at, updated_at
     ) VALUES ('ra_cash_owner_mombasa', ?, ?, 'user', NULL, 'owner',
               'branch', 'mombasa', 1, ?, ?, ?)`
  ).run(bizUid, bizUid, bizUid, nowIso, nowIso);

  sqlite.prepare(
    `INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at)
     VALUES ( 'owner', ?, ?), ( 'owner', ?, ?), ( 'owner', ?, ?)`
  ).run('ledger.post', nowIso, 'branches.manage', nowIso, 'reports.view', nowIso);

  sqlite.prepare(
    `INSERT INTO cash_flow_rules (
       id, business_id, branch_id, rule_key, value_int, unit, effective_from,
       verification_status, active, created_by, created_at, updated_at
     ) VALUES ('cf_main_branch_rule_test', ?, 'main', 'MIN_CASH_THRESHOLD_MINOR',
               111, 'minor', '2025-01-01', 'VERIFIED', 1, ?, ?, ?)`
  ).run(bizUid, bizUid, nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO cash_flow_rules (
       id, business_id, branch_id, rule_key, value_int, unit, effective_from,
       verification_status, active, created_by, created_at, updated_at
     ) VALUES ('cf_mombasa_branch_rule_test', ?, 'mombasa', 'MIN_CASH_THRESHOLD_MINOR',
               222, 'minor', '2025-01-01', 'VERIFIED', 1, ?, ?, ?)`
  ).run(bizUid, bizUid, nowIso, nowIso);

  const branchHeaders = {};
  const branchRules = await apiReq(env, token, 'GET', '/api/v2/cash-flow/rules', undefined, branchHeaders);
  assert.equal(branchRules.status, 200);
  const visibleRules = branchRules.json.rules as Array<{ branch_id: string }>;
  assert.ok(visibleRules.every((rule) => rule.branch_id === '*' || rule.branch_id === 'mombasa'));
  assert.ok(!visibleRules.some((rule) => rule.branch_id === 'main'));

  const branchInputs = await apiReq(env, token, 'GET', '/api/v2/cash-flow/inputs', undefined, branchHeaders);
  assert.equal(branchInputs.status, 200);
  const branchDataset = branchInputs.json.dataset as CashFlowDatasetPayload;
  assert.equal(branchDataset.branches.length, 1);
  assert.equal(branchDataset.branches[0].id, 'mombasa');
  assert.equal(branchDataset.branches[0].opening_cash_minor, 3_500_000);

  const branchSnapshots = await apiReq(
    env,
    token,
    'GET',
    '/api/v2/cash-flow/snapshots',
    undefined,
    branchHeaders
  );
  assert.equal(branchSnapshots.status, 200);
  const branchSnapshotRows = branchSnapshots.json.snapshots as Array<{ branch_id: string }>;
  assert.equal(branchSnapshotRows.length, 1);
  assert.equal(branchSnapshotRows[0].branch_id, 'mombasa');

  const branchCommitments = await apiReq(
    env,
    token,
    'GET',
    '/api/v2/cash-flow/commitments',
    undefined,
    branchHeaders
  );
  assert.equal(branchCommitments.status, 200);
  const visibleCommitments = branchCommitments.json.commitments as Array<{ id: string; branch_id: string }>;
  assert.ok(visibleCommitments.some((row) => row.id === commId && row.branch_id === 'mombasa'));
  assert.ok(visibleCommitments.some((row) => row.id === globalCommitmentId && row.branch_id === '*'));
  assert.ok(!visibleCommitments.some((row) => row.id === mainCommitmentId));

  const replaySameRawKeyOtherBranch = await apiReq(
    env,
    token,
    'POST',
    '/api/v2/cash-flow/commitments',
    commBody,
    { ...branchHeaders, 'Idempotency-Key': 'cf_comm_1' }
  );
  assert.equal(replaySameRawKeyOtherBranch.status, 200);
  assert.equal(
    (replaySameRawKeyOtherBranch.json.commitment as { id: string }).id,
    commId
  );

  const crossBranchCommitmentUpdate = await apiReq(
    env,
    token,
    'POST',
    '/api/v2/cash-flow/commitments',
    {
      ...commBody,
      id: mainCommitmentId,
      title: 'Attempted Main Branch Rewrite',
    },
    { ...branchHeaders, 'Idempotency-Key': 'cross-branch-commitment-update-denied' }
  );
  assert.equal(crossBranchCommitmentUpdate.status, 403);

  const globalCommitmentWrite = await apiReq(
    env,
    token,
    'POST',
    '/api/v2/cash-flow/commitments',
    { ...commBody, branch_id: '*', title: 'Unauthorized Global Commitment' },
    { ...branchHeaders, 'Idempotency-Key': 'branch-global-commitment-denied' }
  );
  assert.equal(globalCommitmentWrite.status, 403);

  const globalCommitmentSettle = await apiReq(
    env,
    token,
    'POST',
    `/api/v2/cash-flow/commitments/${globalCommitmentId}/settle`,
    { entry_date: today, amount_minor: 900000 },
    { ...branchHeaders, 'Idempotency-Key': 'branch-global-settle-denied' }
  );
  assert.equal(globalCommitmentSettle.status, 403);
});
