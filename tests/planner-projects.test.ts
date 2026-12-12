import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { kesToMinorInt } from '../src/shared/planner/engine.ts';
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
       VALUES (?, ?, ?, ?, 'planner-test', ?, ?)`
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
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
    if (!headers['Idempotency-Key']) {
      headers['Idempotency-Key'] = `test_${crypto.randomUUID()}`;
    }
  }
  const req = new Request(`http://localhost${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

test('E2E Household Project Plans: create plan, manage items, reconcile purchase to GL & budget, run recurrence, enforce tenancy & idempotency', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedConsumerUser(sqlite, { uid: 'u_alice', username: 'alice', token: 'tok_alice' });
  seedConsumerUser(sqlite, { uid: 'u_bob', username: 'bob', token: 'tok_bob' });

  // 1. Bootstrap default household & wallets via GET /api/v2/planner/plans
  const ws0 = await apiReq(env, 'tok_alice', 'GET', '/api/v2/planner/plans');
  assert.equal(ws0.status, 200);
  const household = ws0.data.household as { id: string; coa_business_id: string };
  const wallets = ws0.data.wallets as Array<{ id: string; wallet_type: string }>;
  const mpesaWallet = wallets.find((w) => w.wallet_type === 'mpesa')!;
  assert.ok(mpesaWallet);

  // Fund Alice's M-Pesa wallet via personal-finance income tx (KES 50,000)
  const incomeRes = await apiReq(
    env,
    'tok_alice',
    'POST',
    '/api/v2/personal-finance/transactions',
    {
      kind: 'income',
      wallet_id: mpesaWallet.id,
      amount_minor: kesToMinorInt(50_000),
      tx_date: '2026-05-01',
      category: 'Salary & Wages',
      merchant_or_source: 'Employer Payroll',
    }
  );
  assert.equal(incomeRes.status, 201);

  // 2. Create a Monthly Provisioning project plan with budget cap + starter items + recurrence
  const createPlanRes = await apiReq(env, 'tok_alice', 'POST', '/api/v2/planner/plans', {
    title: 'May Bulk Household Provisioning',
    plan_type: 'monthly_provisioning',
    budget_limit_minor: kesToMinorInt(15_000),
    transport_est_minor: kesToMinorInt(400),
    target_date: '2026-05-05',
    recurrence_cadence: 'MONTHLY',
    linked_wallet_id: mpesaWallet.id,
    origin_county: 'Nairobi',
    origin_town: 'Kilimani',
    destination_county: 'Nairobi',
    destination_town: 'Westlands',
    transport_mode: 'matatu',
    round_trip: true,
    notes: 'Buy dry staples in bulk',
    starter_items: [
      {
        product_name: 'Unga 2kg',
        quantity: 4,
        unit: 'pkt',
        est_unit_price_minor: kesToMinorInt(180),
        preferred_vendor: 'Naivas Westlands',
      },
      {
        product_name: 'Cooking Oil 2L',
        quantity: 2,
        unit: 'bottle',
        est_unit_price_minor: kesToMinorInt(700),
        preferred_vendor: 'Carrefour Sarit',
      },
    ],
  });
  assert.equal(createPlanRes.status, 201);
  const plan = createPlanRes.data.plan as {
    id: string;
    estimated_items_minor: number;
    estimated_total_minor: number;
    budget_category: string;
    next_run_date: string;
  };
  const starterItems = createPlanRes.data.created_items as Array<{ id: string }>;
  assert.equal(starterItems.length, 2);
  assert.equal(plan.estimated_items_minor, kesToMinorInt(2120));
  assert.equal(plan.estimated_total_minor, kesToMinorInt(2520));
  assert.equal(plan.next_run_date, '2026-06-05');
  assert.ok(createPlanRes.data.shared_budget);

  // 3. Add a third item via POST /api/v2/planner/plans/:id/items
  const addItemRes = await apiReq(
    env,
    'tok_alice',
    'POST',
    `/api/v2/planner/plans/${plan.id}/items`,
    {
      product_name: 'Pishori Rice 5kg',
      quantity: 1,
      unit: 'bag',
      est_unit_price_minor: kesToMinorInt(1100),
      preferred_vendor: 'Quickmart Kilimani',
      purchase_status: 'shortlisted',
    }
  );
  assert.equal(addItemRes.status, 200);
  const allItems = addItemRes.data.items as Array<{ id: string; product_name: string }>;
  assert.equal(allItems.length, 3);

  // 4. Record purchase & transport spend with explicit Idempotency-Key -> verify GL, ledger & replay
  const purchaseKey = 'buy_idem_001';
  const buyRes = await apiReq(
    env,
    'tok_alice',
    'POST',
    `/api/v2/planner/plans/${plan.id}/record-purchase`,
    {
      wallet_id: mpesaWallet.id,
      tx_date: '2026-05-05',
      transport_actual_minor: kesToMinorInt(350),
      items: [
        {
          item_id: allItems[0].id,
          actual_unit_price_minor: kesToMinorInt(175),
          quantity: 4,
        },
        {
          item_id: allItems[1].id,
          actual_unit_price_minor: kesToMinorInt(690),
          quantity: 2,
        },
        {
          item_id: allItems[2].id,
          actual_unit_price_minor: kesToMinorInt(1080),
          quantity: 1,
        },
      ],
    },
    { 'Idempotency-Key': purchaseKey }
  );
  assert.equal(buyRes.status, 201);
  const boughtPlan = buyRes.data.plan as {
    status: string;
    completion_bps: number;
    actual_items_minor: number;
    actual_total_minor: number;
  };
  assert.equal(boughtPlan.status, 'COMPLETED');
  assert.equal(boughtPlan.completion_bps, 10000);
  // 4*175 + 2*690 + 1*1080 = 700 + 1380 + 1080 = 3160; + 350 transport = 3510 KES
  assert.equal(boughtPlan.actual_items_minor, kesToMinorInt(3160));
  assert.equal(boughtPlan.actual_total_minor, kesToMinorInt(3510));

  const updatedWallet = buyRes.data.wallet as { current_balance_minor: number };
  assert.equal(updatedWallet.current_balance_minor, kesToMinorInt(50_000 - 3510));

  // Verify idempotency replay does not double charge
  const replayRes = await apiReq(
    env,
    'tok_alice',
    'POST',
    `/api/v2/planner/plans/${plan.id}/record-purchase`,
    {
      wallet_id: mpesaWallet.id,
      tx_date: '2026-05-05',
      transport_actual_minor: kesToMinorInt(350),
      items: [],
    },
    { 'Idempotency-Key': purchaseKey }
  );
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.data.idempotent_replay, true);

  // Verify balanced GL journal entry in D1
  const journalRow = sqlite
    .prepare(
      `SELECT total_debit_minor, total_credit_minor FROM journal_entries
       WHERE business_id = ? AND source_id = ? LIMIT 1`
    )
    .get(household.coa_business_id, plan.id) as {
    total_debit_minor: number;
    total_credit_minor: number;
  };
  assert.equal(journalRow.total_debit_minor, kesToMinorInt(3510));
  assert.equal(journalRow.total_credit_minor, kesToMinorInt(3510));

  // Verify personal-finance workspace sees all 4 expense transactions & reconciled shared budget
  const pfRes = await apiReq(env, 'tok_alice', 'GET', '/api/v2/personal-finance/workspace');
  assert.equal(pfRes.status, 200);
  const pfTxs = pfRes.data.transactions as Array<{
    project_plan_id?: string | null;
    amount_minor: number;
  }>;
  const planLinkedTxs = pfTxs.filter((t) => t.project_plan_id === plan.id);
  assert.equal(planLinkedTxs.length, 4);

  // 5. Generate next recurring cycle -> resets items to pending
  const recRes = await apiReq(
    env,
    'tok_alice',
    'POST',
    `/api/v2/planner/plans/${plan.id}/recurrence`,
    {}
  );
  assert.equal(recRes.status, 201);
  const nextCyclePlan = recRes.data.plan as {
    id: string;
    status: string;
    target_date: string;
    parent_plan_id: string;
    completion_bps: number;
  };
  const nextCycleItems = recRes.data.items as Array<{ purchase_status: string }>;
  assert.equal(nextCyclePlan.status, 'ACTIVE');
  assert.equal(nextCyclePlan.target_date, '2026-06-05');
  assert.equal(nextCyclePlan.parent_plan_id, plan.id);
  assert.equal(nextCyclePlan.completion_bps, 0);
  assert.equal(nextCycleItems.length, 3);
  assert.ok(nextCycleItems.every((it) => it.purchase_status === 'pending'));

  // 6. Cross-household tenancy enforcement: Bob cannot read or mutate Alice's household planner
  const bobGet = await apiReq(
    env,
    'tok_bob',
    'GET',
    `/api/v2/planner/plans?household_id=${encodeURIComponent(household.id)}`
  );
  assert.equal(bobGet.status, 403);
});
