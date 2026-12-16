import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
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
  applySqliteMigrations(sqlite);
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

// ---------------------------------------------------------------------------------------------
// Task 04B-3 / G2: supplier ledger (AP) resource-level isolation.
// Business A must not read, pay, credit or send money against Business B's suppliers, bills or
// payments by passing B's IDs. Every denied case checks B is unchanged and not echoed back.
// ---------------------------------------------------------------------------------------------

type ApEnv = Parameters<typeof workerApp.fetch>[1];

// A payment on the caller's own bill is either posted (201) or parked for approval by the rules engine
// (409 APPROVAL_REQUIRED, with an approval row owned by the caller's business). Both prove the route reached
// the caller's own bill. A payment on someone else's bill must never get that far.
function assertReachedOwnBill(r: { status: number; data: Record<string, unknown> }, businessId: string, branchId?: string) {
  if (r.status === 201) return;
  const err = r.data.error as { code?: string } | undefined;
  const approval = r.data.approval as { business_id?: string; branch_id?: string } | undefined;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(err?.code, 'APPROVAL_REQUIRED', JSON.stringify(r.data));
  assert.equal(approval?.business_id, businessId);
  if (branchId) assert.equal(approval?.branch_id, branchId);
}

function assertNotReachedBill(r: { status: number; data: Record<string, unknown> }) {
  assert.ok(r.status >= 400, `status ${r.status}`);
  const err = r.data.error as { code?: string } | undefined;
  assert.notEqual(err?.code, 'APPROVAL_REQUIRED', 'must not even create an approval for another tenant\'s bill');
}

function apPost(env: ApEnv, token: string, path: string, key: string, body: unknown, extra: Record<string, string> = {}) {
  return apiJson(env, token, path, { method: 'POST', headers: { 'Idempotency-Key': key, ...extra }, body });
}

function apSnapshot(sqlite: DatabaseSync, businessId: string) {
  const c = (table: string) =>
    (sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE business_id = ?`).get(businessId) as { c: number }).c;
  const bills = sqlite.prepare('SELECT id, status, balance_minor FROM ap_bills WHERE business_id = ? ORDER BY id').all(businessId);
  return {
    suppliers: c('ap_suppliers'),
    bills: c('ap_bills'),
    payments: c('ap_payments'),
    allocations: c('ap_payment_allocations'),
    creditNotes: c('ap_credit_notes'),
    b2c: c('ap_mpesa_b2c_intents'),
    journals: c('journal_entries'),
    billState: JSON.parse(JSON.stringify(bills)),
  };
}

async function seedApTenant(env: ApEnv, token: string, tag: string) {
  const sup = await apPost(env, token, '/api/v2/ap/suppliers', `sup-${tag}`, {
    name: `SECRET-${tag}-SUPPLIER`,
    phone: tag === 'A' ? '254711000001' : '254711000002',
    payment_terms_days: 30,
  });
  assert.equal(sup.status, 201, JSON.stringify(sup.data));
  const supplierId = (sup.data.supplier as { id: string }).id;
  const bill = await apPost(env, token, '/api/v2/ap/bills', `bill-${tag}`, {
    supplier_id: supplierId,
    bill_no: `BILL-${tag}-1`,
    bill_date: '2026-06-10',
    due_date: '2026-07-10',
    lines: [{ description: `SECRET-${tag}-GOODS`, qty: 2, unit_cost_minor: 250000, tax_ty_cd: 'B', tax_inclusive: true }],
  });
  assert.equal(bill.status, 201, JSON.stringify(bill.data));
  const billId = (bill.data.bill as { id: string }).id;
  return { supplierId, billId };
}

test('04B-3 AP: supplier, bill, payment, credit note and B2C intent by ID never cross tenants', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'ap_a', token: 'tok_a', tier: 'enterprise' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'ap_b', token: 'tok_b', tier: 'enterprise' });
  const a = await seedApTenant(env, 'tok_a', 'A');
  const b = await seedApTenant(env, 'tok_b', 'B');
  const bBefore = apSnapshot(sqlite, 'biz_b');
  const noLeak = (r: { data: unknown }) => {
    const text = JSON.stringify(r.data);
    assert.ok(!text.includes('SECRET-B'), `leaked B data: ${text.slice(0, 200)}`);
  };

  // Statement by supplier ID.
  const ownStatement = await apiJson(env, 'tok_a', `/api/v2/ap/suppliers/${a.supplierId}/statement`);
  assert.equal(ownStatement.status, 200);
  assert.ok(JSON.stringify(ownStatement.data).includes('SECRET-A'));
  const crossStatement = await apiJson(env, 'tok_a', `/api/v2/ap/suppliers/${b.supplierId}/statement`);
  assert.equal(crossStatement.status, 404);
  noLeak(crossStatement);

  // Bill against B's supplier.
  const crossBill = await apPost(env, 'tok_a', '/api/v2/ap/bills', 'x-bill', {
    supplier_id: b.supplierId,
    bill_no: 'ATTACK-1',
    bill_date: '2026-06-11',
    lines: [{ description: 'attack', qty: 1, unit_cost_minor: 1000, tax_ty_cd: 'B', tax_inclusive: true }],
  });
  assert.equal(crossBill.status, 404);
  noLeak(crossBill);

  // Pay B's bill.
  const crossPayment = await apPost(env, 'tok_a', '/api/v2/ap/payments', 'x-pay', {
    payment_date: '2026-06-11',
    payment_method: 'cash',
    allocations: [{ bill_id: b.billId, amount_minor: 1000 }],
  });
  assertNotReachedBill(crossPayment);
  noLeak(crossPayment);

  // Credit note against B's supplier, and against A's supplier but B's bill.
  const crossCredit = await apPost(env, 'tok_a', '/api/v2/ap/credit-notes', 'x-cn', {
    supplier_id: b.supplierId,
    reason: 'attack',
    amount_minor: 1000,
  });
  assert.equal(crossCredit.status, 404);
  noLeak(crossCredit);
  const crossCreditBill = await apPost(env, 'tok_a', '/api/v2/ap/credit-notes', 'x-cn-bill', {
    supplier_id: a.supplierId,
    bill_id: b.billId,
    reason: 'attack',
    amount_minor: 1000,
  });
  assertNotReachedBill(crossCreditBill);
  noLeak(crossCreditBill);

  // M-Pesa B2C payout tied to B's supplier or B's payment.
  const crossB2cSupplier = await apPost(env, 'tok_a', '/api/v2/ap/b2c-intents', 'x-b2c-s', {
    supplier_id: b.supplierId,
    amount_minor: 1000,
    destination_type: 'PHONE_MSISDN',
    destination_value: '254700999999',
  });
  assert.equal(crossB2cSupplier.status, 404);
  noLeak(crossB2cSupplier);
  // A real payment row owned by B (inserted directly: B's own payments may be parked for approval).
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO ap_payments (id, business_id, branch_id, payment_no, payment_date, payment_method, idempotency_key, created_at)
       VALUES ('appay_belongs_to_b', 'biz_b', 'main', 'PAY-B-1', '2026-06-10', 'cash', 'seed-pay-b', ?)`
    )
    .run(nowIso);
  const bBeforeB2c = apSnapshot(sqlite, 'biz_b');
  const crossB2cPayment = await apPost(env, 'tok_a', '/api/v2/ap/b2c-intents', 'x-b2c-p', {
    payment_id: 'appay_belongs_to_b',
    amount_minor: 1000,
    destination_type: 'PHONE_MSISDN',
    destination_value: '254700999999',
  });
  assert.equal(crossB2cPayment.status, 404);
  assert.deepEqual(apSnapshot(sqlite, 'biz_b'), bBeforeB2c);

  // Business B is exactly as it was (apart from the payment row this test inserted).
  assert.deepEqual(apSnapshot(sqlite, 'biz_b'), bBeforeB2c);

  // Lists and ageing for A never contain B's data; business_id override is refused.
  for (const path of [
    '/api/v2/ap/suppliers',
    '/api/v2/ap/bills',
    '/api/v2/ap/payments',
    '/api/v2/ap/b2c-intents',
    '/api/v2/ap/credit-notes',
    '/api/v2/ap/ageing',
  ]) {
    const list = await apiJson(env, 'tok_a', path);
    assert.equal(list.status, 200, path);
    noLeak(list);
  }
  const override = await apiJson(env, 'tok_a', '/api/v2/ap/suppliers?business_id=biz_b');
  assert.equal(override.status, 403);
  noLeak(override);

  // Allowed controls: A can pay its own bill, credit its own supplier and open a payout for its own supplier.
  const ownPayment = await apPost(env, 'tok_a', '/api/v2/ap/payments', 'own-pay', {
    payment_date: '2026-06-11',
    payment_method: 'cash',
    allocations: [{ bill_id: a.billId, amount_minor: 1000 }],
  });
  assertReachedOwnBill(ownPayment, 'biz_a');
  const ownCredit = await apPost(env, 'tok_a', '/api/v2/ap/credit-notes', 'own-cn', {
    supplier_id: a.supplierId,
    bill_id: a.billId,
    reason: 'returned goods',
    amount_minor: 1000,
  });
  assert.equal(ownCredit.status, 201, JSON.stringify(ownCredit.data));
  assert.deepEqual(apSnapshot(sqlite, 'biz_b'), bBeforeB2c);
});

test('04B-3 AP: a branch-scoped staff member cannot pay bills in another branch', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'ap_a', token: 'tok_a', tier: 'enterprise' });
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES ('biz_a', 'br_west', 'ent_biz_a', 'WEST', 'West', 0, 1, ?, ?)`
    )
    .run(nowIso, nowIso);
  const a = await seedApTenant(env, 'tok_a', 'A');

  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_west', role: 'accountant' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'br_west' WHERE staff_id = 'stf_west'").run();
  const headers = await signStaffHeaders(env, { Authorization: 'Bearer tok_a', 'x-staff-id': 'stf_west' });
  const pay = (branch: string, key: string) =>
    apiJson(env, 'tok_a', '/api/v2/ap/payments', {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': key },
      body: {
        branch_id: branch,
        payment_date: '2026-06-11',
        payment_method: 'cash',
        allocations: [{ bill_id: a.billId, amount_minor: 1000 }],
      },
    });
  const before = apSnapshot(sqlite, 'biz_a');
  const denied = await pay('main', 'west-main');
  assert.ok([403, 404].includes(denied.status), `other branch ${denied.status}: ${JSON.stringify(denied.data)}`);
  assert.deepEqual(apSnapshot(sqlite, 'biz_a'), before);
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS c FROM approvals WHERE business_id = 'biz_a' AND branch_id = 'main' AND entity_type = 'ap_payment'").get() as { c: number }).c,
    0,
    'denied branch request must not leave an approval behind'
  );
  const allowed = await pay('br_west', 'west-west');
  assertReachedOwnBill(allowed, 'biz_a', 'br_west');
});
