import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handlePersonalFinanceWorkerMessage } from '../src/personalFinance/worker.ts';
import {
  buildPersonalFinanceBalancedEntry,
  categoriseTransaction,
  computePersonalInflation,
  detectRecurringPayments,
  detectSpendingAnomalies,
  kesToMinorInt,
  learnRuleFromMerchantCategory,
  projectDebtPayoff,
  resolvePersonalFinancePolicy,
} from '../src/shared/personalFinance/engine.ts';
import type {
  CategoryRule,
  DebtAccount,
  EffectiveFinanceRule,
  PersonalTransaction,
  PersonalWallet,
  SharedBudget,
} from '../src/shared/personalFinance/types.ts';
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

function seedConsumerUser(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'consumer', 1, NULL, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'pf-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);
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
    json = { raw: text };
  }
  return { status: res.status, json };
}

test('Double-entry balanced journals hold across all personal finance event kinds', () => {
  const now = '2026-04-15T10:00:00.000Z';
  const mpesa: PersonalWallet = {
    id: 'w_mpesa',
    household_id: 'hh_1',
    owner_uid: 'u1',
    name: 'M-Pesa',
    wallet_type: 'mpesa',
    currency: 'KES',
    coa_account_code: '1020',
    opening_balance_minor: 0,
    current_balance_minor: 500_000,
    active: 1,
    created_at: now,
    updated_at: now,
  };
  const sacco: PersonalWallet = {
    id: 'w_sacco',
    household_id: 'hh_1',
    owner_uid: 'u1',
    name: 'Stima SACCO',
    wallet_type: 'sacco',
    currency: 'KES',
    coa_account_code: '1040',
    opening_balance_minor: 0,
    current_balance_minor: 1_000_000,
    active: 1,
    created_at: now,
    updated_at: now,
  };

  const kinds = [
    { kind: 'income' as const, amountMinor: 250_000, principal: 0, interest: 0 },
    { kind: 'expense' as const, amountMinor: 42_550, principal: 0, interest: 0 },
    { kind: 'transfer' as const, amountMinor: 100_000, principal: 0, interest: 0 },
    { kind: 'bill_payment' as const, amountMinor: 35_000, principal: 0, interest: 0 },
    { kind: 'goal_contribution' as const, amountMinor: 80_000, principal: 0, interest: 0 },
    { kind: 'goal_withdrawal' as const, amountMinor: 20_000, principal: 0, interest: 0 },
    { kind: 'debt_payment' as const, amountMinor: 120_000, principal: 105_000, interest: 15_000 },
  ];

  for (const k of kinds) {
    const entry = buildPersonalFinanceBalancedEntry({
      journalId: `j_${k.kind}`,
      coaBusinessId: 'pf_hh_1',
      txId: `tx_${k.kind}`,
      txDate: '2026-04-15',
      kind: k.kind,
      amountMinor: k.amountMinor,
      wallet: mpesa,
      counterpartyWallet: sacco,
      category: 'Test',
      merchantOrSource: 'Test Counterparty',
      principalMinor: k.principal,
      interestMinor: k.interest,
      actorUid: 'u1',
      createdAt: now,
    });
    assert.equal(
      Math.round(entry.total_debit_kes * 100),
      Math.round(entry.total_credit_kes * 100),
      `${k.kind} debits must equal credits`
    );
    assert.equal(Math.round(entry.total_debit_kes * 100), k.amountMinor);
    assert.ok((entry.lines?.length ?? 0) >= 2);
  }
});

test('Learned categorisation rules override heuristics and boost on corrections', () => {
  const now = '2026-04-01T00:00:00.000Z';
  const rules: CategoryRule[] = [
    {
      id: 'r1',
      household_id: 'hh_1',
      owner_uid: 'u1',
      pattern: 'mama mboga',
      match_type: 'contains',
      tx_kind: 'expense',
      category: 'Groceries & Pantry',
      priority: 120,
      confidence_hits: 2,
      learned_from_corrections: 0,
      active: 1,
      created_at: now,
      updated_at: now,
    },
  ];

  const first = categoriseTransaction({
    merchant_or_source: 'Kwa Mama Mboga Stage',
    kind: 'expense',
    rules,
  });
  assert.equal(first.category, 'Groceries & Pantry');
  assert.equal(first.source, 'learned_rule');
  assert.equal(first.rule_id, 'r1');

  // Override unknown merchant "Java House" from Dining to Business -> learn new rule
  const learned = learnRuleFromMerchantCategory({
    existingRules: rules,
    merchant_or_source: 'Java House',
    tx_kind: 'expense',
    chosen_category: 'Groceries & Pantry',
    was_override: true,
  });
  assert.ok(learned);
  assert.equal(learned.matchedRuleId, undefined);
  assert.equal(learned.learned_from_corrections, 1);

  const nextRules: CategoryRule[] = [
    ...rules,
    {
      id: 'r2',
      household_id: 'hh_1',
      owner_uid: 'u1',
      pattern: learned.pattern,
      match_type: learned.match_type,
      tx_kind: learned.tx_kind,
      category: learned.category,
      priority: learned.priority,
      confidence_hits: learned.confidence_hits,
      learned_from_corrections: learned.learned_from_corrections,
      active: 1,
      created_at: now,
      updated_at: now,
    },
  ];

  const second = categoriseTransaction({
    merchant_or_source: 'Java House Westlands',
    kind: 'expense',
    rules: nextRules,
  });
  assert.equal(second.category, 'Groceries & Pantry');
  assert.equal(second.source, 'learned_rule');
});

test('Debt payoff projection: Avalanche saves interest vs Snowball and extra payment accelerates', () => {
  const now = '2026-04-01T00:00:00.000Z';
  const debts: DebtAccount[] = [
    {
      id: 'd_low_small',
      household_id: 'hh_1',
      owner_uid: 'u1',
      lender: 'SACCO',
      title: 'Emergency Loan',
      debt_type: 'sacco',
      principal_minor: kesToMinorInt(20_000),
      balance_minor: kesToMinorInt(20_000),
      apr_bps: 1000, // 10%
      min_payment_minor: kesToMinorInt(2_500),
      due_day_of_month: 5,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: 'd_high_large',
      household_id: 'hh_1',
      owner_uid: 'u1',
      lender: 'Bank Card',
      title: 'Credit Card',
      debt_type: 'credit_card',
      principal_minor: kesToMinorInt(80_000),
      balance_minor: kesToMinorInt(80_000),
      apr_bps: 2800, // 28%
      min_payment_minor: kesToMinorInt(4_000),
      due_day_of_month: 15,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
  ];

  const av = projectDebtPayoff({
    debts,
    strategy: 'avalanche',
    extraMonthlyMinor: kesToMinorInt(5_000),
    asOfDate: '2026-04-01',
  });
  const sb = projectDebtPayoff({
    debts,
    strategy: 'snowball',
    extraMonthlyMinor: kesToMinorInt(5_000),
    asOfDate: '2026-04-01',
  });
  const avBase = projectDebtPayoff({
    debts,
    strategy: 'avalanche',
    extraMonthlyMinor: 0,
    asOfDate: '2026-04-01',
  });

  assert.ok(av.total_interest_minor < sb.total_interest_minor);
  assert.ok(av.months_to_debt_free < avBase.months_to_debt_free);
});

test('Worker insights: forecast, Monte Carlo budget overrun, anomalies, recurring detection & personal inflation', () => {
  const now = '2026-04-15T00:00:00.000Z';
  const rules: EffectiveFinanceRule[] = [
    {
      id: 'ef1',
      household_id: '__default__',
      rule_key: 'ANOMALY_Z_THRESHOLD_BPS',
      value_int: 20000,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      created_at: now,
      updated_at: now,
    },
    {
      id: 'ef2',
      household_id: '__default__',
      rule_key: 'ANOMALY_MIN_HISTORY_COUNT',
      value_int: 3,
      unit: 'count',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      created_at: now,
      updated_at: now,
    },
    {
      id: 'ef3',
      household_id: '__default__',
      rule_key: 'INFLATION_MIN_SPAN_DAYS',
      value_int: 14,
      unit: 'days',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      created_at: now,
      updated_at: now,
    },
  ];

  const makeTx = (
    id: string,
    tx_date: string,
    kind: PersonalTransaction['kind'],
    merchant_or_source: string,
    category: string,
    kes: number,
    item_name?: string
  ): PersonalTransaction => ({
    id,
    household_id: 'hh_1',
    created_by_uid: 'u1',
    kind,
    wallet_id: 'w_mpesa',
    amount_minor: kesToMinorInt(kes),
    tx_date,
    period_ym: tx_date.slice(0, 7),
    category,
    merchant_or_source,
    item_name: item_name || null,
    quantity: 1,
    unit_of_measure: item_name ? 'unit' : null,
    unit_price_minor: item_name ? kesToMinorInt(kes) : null,
    categorization_source: 'manual',
    created_at: now,
    updated_at: now,
  });

  const txs: PersonalTransaction[] = [
    makeTx('t1', '2026-02-05', 'expense', 'Zuku Fibre', 'Utilities & Airtime', 4200),
    makeTx('t2', '2026-03-05', 'expense', 'Zuku Fibre', 'Utilities & Airtime', 4200),
    makeTx('t3', '2026-04-05', 'expense', 'Zuku Fibre', 'Utilities & Airtime', 4200),
    makeTx('t4', '2026-02-10', 'expense', 'Naivas', 'Groceries & Pantry', 1000, 'Cooking Oil 2L'),
    makeTx('t5', '2026-03-10', 'expense', 'Naivas', 'Groceries & Pantry', 1100),
    makeTx('t6', '2026-03-20', 'expense', 'Naivas', 'Groceries & Pantry', 1050),
    makeTx('t7', '2026-04-12', 'expense', 'Naivas', 'Groceries & Pantry', 6500), // Anomaly spike + high utilization
    makeTx('t8', '2026-04-14', 'expense', 'Naivas', 'Groceries & Pantry', 1200, 'Cooking Oil 2L'), // +20% inflation
    makeTx('t9', '2026-04-01', 'income', 'Employer Payroll', 'Salary & Wages', 85000),
  ];

  const budgets: SharedBudget[] = [
    {
      id: 'b_groceries',
      household_id: 'hh_1',
      owner_uid: 'u1',
      category: 'Groceries & Pantry',
      period_ym: '2026-04',
      limit_minor: kesToMinorInt(9000),
      alert_threshold_bps: 8000,
      rollover_enabled: 0,
      created_by_uid: 'u1',
      created_at: now,
      updated_at: now,
    },
  ];

  const workerRes = handlePersonalFinanceWorkerMessage({
    id: 'wreq_1',
    type: 'COMPUTE_PERSONAL_FINANCE_INSIGHTS',
    payload: {
      household_id: 'hh_1',
      as_of_date: '2026-04-15',
      transactions: txs,
      purchases: [],
      subscriptions: [],
      bills: [],
      budgets,
      debts: [],
      effective_rules: rules,
      monte_carlo_trials: 600,
    },
  });

  assert.equal(workerRes.ok, true);
  if (!workerRes.ok) return;
  const res = workerRes.result;

  assert.ok(res.policy.has_unverified_rules);
  assert.ok(
    res.forecast.projected_p10_minor <= res.forecast.projected_p50_minor &&
      res.forecast.projected_p50_minor <= res.forecast.projected_p90_minor
  );
  assert.equal(res.forecast.budget_statuses.length, 1);
  assert.ok(res.forecast.budget_statuses[0].overrun_probability_pct > 0);
  assert.ok(res.anomalies.some((a) => a.tx_id === 't7'));
  assert.ok(res.detected_recurring.some((r) => r.merchant_or_source === 'Zuku Fibre' && r.cadence === 'MONTHLY'));
  assert.equal(res.inflation.tracked_items_count, 1);
  assert.equal(res.inflation.overall_inflation_pct, 20);

  // Also test standalone functions directly
  const policy = resolvePersonalFinancePolicy(rules, 'hh_1', '2026-04-15');
  assert.equal(
    detectSpendingAnomalies({ transactions: txs, purchases: [], policy, asOfDate: '2026-04-15' }).length > 0,
    true
  );
  assert.equal(
    detectRecurringPayments({ transactions: txs, purchases: [], existingBills: [], policy }).length > 0,
    true
  );
  assert.equal(
    computePersonalInflation({ transactions: txs, purchases: [], policy }).overall_inflation_pct,
    20
  );
});

test('Worker E2E: consumer access, tenancy, roles, idempotency & double-entry D1 journals', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedConsumerUser(sqlite, { uid: 'u_alice', username: 'alice', token: 'tok_alice' });
  seedConsumerUser(sqlite, { uid: 'u_bob', username: 'bob', token: 'tok_bob' });

  // 1. Alice loads workspace (auto-creates household + Cash & M-Pesa wallets + seeds COA)
  const wsRes = await apiReq(env, 'tok_alice', 'GET', '/api/v2/personal-finance/workspace');
  assert.equal(wsRes.status, 200);
  const hh = wsRes.json.household as { id: string; coa_business_id: string };
  const wallets = wsRes.json.wallets as PersonalWallet[];
  assert.equal(wallets.length, 2);
  const mpesaWallet = wallets.find((w) => w.wallet_type === 'mpesa')!;
  assert.ok(mpesaWallet);

  // Verify default effective rules carry NEEDS_VERIFICATION
  const effRules = wsRes.json.effective_rules as EffectiveFinanceRule[];
  assert.ok(effRules.length >= 6);
  assert.ok(effRules.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Bob (uninvited consumer) gets 403 on Alice's household
  const bobForbidden = await apiReq(
    env,
    'tok_bob',
    'GET',
    `/api/v2/personal-finance/workspace?household_id=${encodeURIComponent(hh.id)}`
  );
  assert.equal(bobForbidden.status, 403);

  // 3. Alice invites Bob as viewer -> Bob can read but cannot write
  const inviteViewer = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/households/members',
    { household_id: hh.id, username: 'bob', role: 'viewer' },
    { 'Idempotency-Key': 'pf_mem_bob_viewer' }
  );
  assert.equal(inviteViewer.status, 200);

  const bobReadOk = await apiReq(
    env,
    'tok_bob',
    'GET',
    `/api/v2/personal-finance/workspace?household_id=${encodeURIComponent(hh.id)}`
  );
  assert.equal(bobReadOk.status, 200);

  const bobViewerWriteBlocked = await apiReq(
    env,
    'tok_bob',
    'POST',
    '/api/v2/personal-finance/transactions',
    {
      household_id: hh.id,
      kind: 'expense',
      wallet_id: mpesaWallet.id,
      amount_minor: 50_000,
      tx_date: '2026-04-15',
      merchant_or_source: 'Naivas',
    },
    { 'Idempotency-Key': 'pf_tx_bob_blocked' }
  );
  assert.equal(bobViewerWriteBlocked.status, 403);

  // 4. Promote Bob to contributor -> can post transaction, still blocked on budget edit
  const promoContrib = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/households/members',
    { household_id: hh.id, username: 'bob', role: 'contributor' },
    { 'Idempotency-Key': 'pf_mem_bob_contrib' }
  );
  assert.equal(promoContrib.status, 200);

  const bobBudgetBlocked = await apiReq(
    env,
    'tok_bob',
    'POST',
    '/api/v2/personal-finance/budgets',
    {
      household_id: hh.id,
      category: 'Groceries & Pantry',
      period_ym: '2026-04',
      limit_minor: 1_500_000,
    },
    { 'Idempotency-Key': 'pf_bud_bob_blocked' }
  );
  assert.equal(bobBudgetBlocked.status, 403);

  // 5. Alice creates SACCO wallet with KES 5,000 opening balance
  const addSacco = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/wallets',
    {
      household_id: hh.id,
      name: 'Stima SACCO',
      wallet_type: 'sacco',
      provider_name: 'Stima SACCO',
      opening_balance_minor: 500_000,
    },
    { 'Idempotency-Key': 'pf_wal_sacco_1' }
  );
  assert.ok(addSacco.status === 200 || addSacco.status === 201);
  const saccoWallet = addSacco.json.wallet as PersonalWallet;
  assert.equal(saccoWallet.current_balance_minor, 500_000);

  // 6. Income -> Transfer -> Expense (with idempotency replay)
  const incRes = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/transactions',
    {
      household_id: hh.id,
      kind: 'income',
      wallet_id: mpesaWallet.id,
      amount_minor: 2_000_000, // KES 20,000
      tx_date: '2026-04-15',
      merchant_or_source: 'Client Retainer',
      category: 'Side Hustle & Freelance',
    },
    { 'Idempotency-Key': 'pf_tx_inc_1' }
  );
  assert.ok(incRes.status === 200 || incRes.status === 201);

  // Replay exact same idempotency key -> should NOT double credit M-Pesa
  const incReplay = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/transactions',
    {
      household_id: hh.id,
      kind: 'income',
      wallet_id: mpesaWallet.id,
      amount_minor: 2_000_000,
      tx_date: '2026-04-15',
      merchant_or_source: 'Client Retainer',
      category: 'Side Hustle & Freelance',
    },
    { 'Idempotency-Key': 'pf_tx_inc_1' }
  );
  assert.equal(incReplay.status, 200);

  const bobExp = await apiReq(
    env,
    'tok_bob',
    'POST',
    '/api/v2/personal-finance/transactions',
    {
      household_id: hh.id,
      kind: 'expense',
      wallet_id: mpesaWallet.id,
      amount_minor: 150_000, // KES 1,500
      tx_date: '2026-04-15',
      merchant_or_source: 'Naivas Kilimani',
      item_name: 'Cooking Oil 2L',
      quantity: 2,
      unit_of_measure: 'L',
      category: 'Groceries & Pantry',
      learn_rule: true,
    },
    { 'Idempotency-Key': 'pf_tx_exp_bob_1' }
  );
  assert.ok(bobExp.status === 200 || bobExp.status === 201);

  // 7. Recurring bill + payment + goal + debt + effective-dated rule verification
  const billRes = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/bills',
    {
      household_id: hh.id,
      title: 'KPLC Tokens',
      kind: 'bill',
      category: 'Utilities & Airtime',
      merchant_or_source: 'Kenya Power',
      amount_minor: 300_000,
      cadence: 'MONTHLY',
      next_due_date: '2026-04-15',
      wallet_id: mpesaWallet.id,
    },
    { 'Idempotency-Key': 'pf_bill_kplc' }
  );
  assert.ok(billRes.status === 200 || billRes.status === 201);
  const billId = (billRes.json.bill as { id: string }).id;

  const billPay = await apiReq(
    env,
    'tok_alice',
    'POST',
    `/api/v2/personal-finance/bills/${billId}/pay`,
    { household_id: hh.id, wallet_id: mpesaWallet.id, tx_date: '2026-04-15' },
    { 'Idempotency-Key': 'pf_bill_pay_1' }
  );
  assert.equal(billPay.status, 200);
  assert.equal((billPay.json.bill as { next_due_date: string }).next_due_date, '2026-05-15');

  const debtRes = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/debts',
    {
      household_id: hh.id,
      lender: 'M-Shwari',
      title: 'Bridge Loan',
      debt_type: 'mobile_loan',
      principal_minor: 500_000,
      apr_bps: 1200,
      min_payment_minor: 100_000,
    },
    { 'Idempotency-Key': 'pf_debt_1' }
  );
  assert.ok(debtRes.status === 200 || debtRes.status === 201);
  const debtId = (debtRes.json.debt as { id: string }).id;

  const debtPay = await apiReq(
    env,
    'tok_alice',
    'POST',
    `/api/v2/personal-finance/debts/${debtId}/pay`,
    {
      household_id: hh.id,
      wallet_id: mpesaWallet.id,
      amount_minor: 105_000,
      interest_minor: 5_000,
      tx_date: '2026-04-15',
    },
    { 'Idempotency-Key': 'pf_debt_pay_1' }
  );
  assert.equal(debtPay.status, 200);
  assert.equal((debtPay.json.debt as { balance_minor: number }).balance_minor, 400_000);

  const ruleOverride = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/effective-rules',
    {
      household_id: hh.id,
      rule_key: 'ANOMALY_Z_THRESHOLD_BPS',
      value_int: 25000,
      unit: 'bps',
      effective_from: '2026-04-01',
      verification_status: 'VERIFIED',
      notes: 'Household agreed 2.5x alert threshold',
    },
    { 'Idempotency-Key': 'pf_erul_1' }
  );
  assert.ok(ruleOverride.status === 200 || ruleOverride.status === 201);

  // Verify M-Pesa final balance: +2,000,000 - 150,000 - 300,000 - 105,000 = 1,445,000 minor
  const finalWs = await apiReq(env, 'tok_alice', 'GET', '/api/v2/personal-finance/workspace');
  assert.equal(finalWs.status, 200);
  const finalMpesa = (finalWs.json.wallets as PersonalWallet[]).find(
    (w) => w.id === mpesaWallet.id
  )!;
  assert.equal(finalMpesa.current_balance_minor, 1_445_000);

  // Verify every posted journal in D1 for this household is strictly balanced
  const unbalancedRows = sqlite
    .prepare(
      `SELECT j.id, SUM(l.debit_minor) AS td, SUM(l.credit_minor) AS tc
       FROM journal_entries j
       JOIN journal_lines l ON l.journal_id = j.id
       WHERE j.business_id = ?
       GROUP BY j.id
       HAVING td != tc`
    )
    .all(hh.coa_business_id);
  assert.equal(unbalancedRows.length, 0);

  const totalJournals = sqlite
    .prepare(`SELECT COUNT(*) AS cnt FROM journal_entries WHERE business_id = ?`)
    .get(hh.coa_business_id) as { cnt: number };
  assert.ok(totalJournals.cnt >= 5);
});
