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
// Task 04B-3 / G1: customer ledger (AR) resource-level isolation.
// Business A must not read, post against or change Business B's customers, invoices, receipts,
// notes or write-offs by passing B's IDs. Every denied case checks B is unchanged and not echoed back.
// ---------------------------------------------------------------------------------------------

async function arPost(env: Parameters<typeof workerApp.fetch>[1], token: string, path: string, key: string, body: unknown) {
  return apiJson(env, token, path, { method: 'POST', headers: { 'Idempotency-Key': key }, body });
}

function arSnapshot(sqlite: DatabaseSync, businessId: string) {
  const c = (table: string) =>
    (sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE business_id = ?`).get(businessId) as { c: number }).c;
  const inv = sqlite
    .prepare('SELECT id, status, balance_minor FROM ar_invoices WHERE business_id = ? ORDER BY id')
    .all(businessId);
  return {
    customers: c('ar_customers'),
    invoices: c('ar_invoices'),
    receipts: c('ar_receipts'),
    allocations: c('ar_receipt_allocations'),
    notes: c('ar_notes'),
    writeOffs: c('ar_write_offs'),
    dunning: c('ar_dunning_logs'),
    journals: c('journal_entries'),
    invoiceState: JSON.parse(JSON.stringify(inv)),
  };
}

async function seedArTenant(env: Parameters<typeof workerApp.fetch>[1], token: string, tag: string) {
  const cust = await arPost(env, token, '/api/v2/ar/customers', `cust-${tag}`, {
    name: `SECRET-${tag}-CUSTOMER`,
    phone: tag === 'A' ? '254700000001' : '254700000002',
    credit_limit_minor: 5_000_000,
    payment_terms_days: 30,
  });
  assert.equal(cust.status, 201, JSON.stringify(cust.data));
  const customerId = (cust.data.customer as { id: string }).id;
  const inv = await arPost(env, token, '/api/v2/ar/invoices', `inv-${tag}`, {
    customer_id: customerId,
    invoice_date: '2026-06-10',
    due_date: '2026-01-01',
    invoice_no: `INV-${tag}-77`,
    lines: [{ description: `SECRET-${tag}-ITEM`, qty: 2, unit_price_minor: 250000, tax_ty_cd: 'B', tax_inclusive: true }],
  });
  assert.equal(inv.status, 201, JSON.stringify(inv.data));
  const invoiceId = (inv.data.invoice as { id: string }).id;
  return { customerId, invoiceId };
}

test('04B-3 AR: customer, invoice, receipt, note and write-off by ID never cross tenants', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'ar_a', token: 'tok_a', tier: 'enterprise' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'ar_b', token: 'tok_b', tier: 'enterprise' });
  const a = await seedArTenant(env, 'tok_a', 'A');
  const b = await seedArTenant(env, 'tok_b', 'B');
  const bBefore = arSnapshot(sqlite, 'biz_b');
  const noLeak = (r: { data: unknown }) => {
    const text = JSON.stringify(r.data);
    assert.ok(!text.includes('SECRET-B'), `leaked B data: ${text.slice(0, 200)}`);
  };

  // Statement by customer ID.
  const ownStatement = await apiJson(env, 'tok_a', `/api/v2/ar/customers/${a.customerId}/statement`);
  assert.equal(ownStatement.status, 200);
  assert.ok(JSON.stringify(ownStatement.data).includes('SECRET-A'));
  const crossStatement = await apiJson(env, 'tok_a', `/api/v2/ar/customers/${b.customerId}/statement`);
  assert.equal(crossStatement.status, 404);
  noLeak(crossStatement);

  // Invoice for B's customer.
  const crossInvoice = await arPost(env, 'tok_a', '/api/v2/ar/invoices', 'x-inv', {
    customer_id: b.customerId,
    invoice_date: '2026-06-11',
    lines: [{ description: 'attack', qty: 1, unit_price_minor: 1000, tax_ty_cd: 'B', tax_inclusive: true }],
  });
  assert.equal(crossInvoice.status, 404);
  noLeak(crossInvoice);

  // Receipt for B's customer, and a receipt for A's customer allocated to B's invoice.
  const crossReceipt = await arPost(env, 'tok_a', '/api/v2/ar/receipts', 'x-rcpt', {
    customer_id: b.customerId,
    receipt_date: '2026-06-11',
    payment_method: 'cash',
    amount_minor: 1000,
    allocations: [{ invoice_id: b.invoiceId, amount_minor: 1000 }],
  });
  assert.equal(crossReceipt.status, 404);
  noLeak(crossReceipt);
  const crossAllocation = await arPost(env, 'tok_a', '/api/v2/ar/receipts', 'x-alloc', {
    customer_id: a.customerId,
    receipt_date: '2026-06-11',
    payment_method: 'cash',
    amount_minor: 1000,
    allocations: [{ invoice_id: b.invoiceId, amount_minor: 1000 }],
  });
  assert.ok(crossAllocation.status >= 400, `allocation to B's invoice status ${crossAllocation.status}`);
  noLeak(crossAllocation);

  // Credit/debit note for B's customer, and a note for A's customer linked to B's invoice.
  const crossNote = await arPost(env, 'tok_a', '/api/v2/ar/notes', 'x-note', {
    customer_id: b.customerId,
    note_type: 'CREDIT_NOTE',
    reason: 'attack',
    amount_minor: 1000,
  });
  assert.equal(crossNote.status, 404);
  noLeak(crossNote);
  const crossLinkedNote = await arPost(env, 'tok_a', '/api/v2/ar/notes', 'x-note-link', {
    customer_id: a.customerId,
    invoice_id: b.invoiceId,
    note_type: 'CREDIT_NOTE',
    reason: 'attack',
    amount_minor: 1000,
  });
  noLeak(crossLinkedNote);

  // Write-off against B's invoice.
  const crossWriteOff = await arPost(env, 'tok_a', '/api/v2/ar/write-offs', 'x-wo', {
    invoice_id: b.invoiceId,
    amount_minor: 1000,
    reason: 'attack',
  });
  assert.equal(crossWriteOff.status, 404);
  noLeak(crossWriteOff);

  // Credit check and dunning against B's IDs.
  const crossCredit = await arPost(env, 'tok_a', '/api/v2/ar/credit-check', 'x-credit', {
    customer_id: b.customerId,
    amount_minor: 1000,
  });
  noLeak(crossCredit);
  assert.notEqual((crossCredit.data as { matched?: boolean }).matched, true);
  const crossDunning = await arPost(env, 'tok_a', '/api/v2/ar/dunning/queue', 'x-dun', {
    invoice_id: b.invoiceId,
    channel: 'sms',
  });
  noLeak(crossDunning);

  // Business B is exactly as it was.
  assert.deepEqual(arSnapshot(sqlite, 'biz_b'), bBefore);

  // Lists and ageing for A never contain B's data.
  for (const path of [
    '/api/v2/ar/customers',
    '/api/v2/ar/invoices',
    '/api/v2/ar/receipts',
    '/api/v2/ar/notes',
    '/api/v2/ar/write-offs',
    '/api/v2/ar/ageing',
    '/api/v2/ar/dunning/logs',
  ]) {
    const list = await apiJson(env, 'tok_a', path);
    assert.equal(list.status, 200, path);
    noLeak(list);
  }
  const override = await apiJson(env, 'tok_a', '/api/v2/ar/customers?business_id=biz_b');
  assert.equal(override.status, 403);
  noLeak(override);

  // Allowed controls: A can do the same things with its own records.
  const ownReceipt = await arPost(env, 'tok_a', '/api/v2/ar/receipts', 'own-rcpt', {
    customer_id: a.customerId,
    receipt_date: '2026-06-11',
    payment_method: 'cash',
    amount_minor: 1000,
    allocations: [{ invoice_id: a.invoiceId, amount_minor: 1000 }],
  });
  assert.equal(ownReceipt.status, 201, JSON.stringify(ownReceipt.data));
  const ownNote = await arPost(env, 'tok_a', '/api/v2/ar/notes', 'own-note', {
    customer_id: a.customerId,
    invoice_id: a.invoiceId,
    note_type: 'CREDIT_NOTE',
    reason: 'goodwill',
    amount_minor: 1000,
  });
  assert.equal(ownNote.status, 201, JSON.stringify(ownNote.data));
  const ownWriteOff = await arPost(env, 'tok_a', '/api/v2/ar/write-offs', 'own-wo', {
    invoice_id: a.invoiceId,
    amount_minor: 1000,
    reason: 'bad debt',
  });
  assert.ok([200, 201, 202].includes(ownWriteOff.status), JSON.stringify(ownWriteOff.data));
  const ownCredit = await arPost(env, 'tok_a', '/api/v2/ar/credit-check', 'own-credit', {
    customer_id: a.customerId,
    amount_minor: 1000,
  });
  assert.equal(ownCredit.status, 200);
  assert.equal((ownCredit.data as { matched?: boolean }).matched, true);
  assert.deepEqual(arSnapshot(sqlite, 'biz_b'), bBefore);
});

test('04B-3 AR: a branch-scoped staff member cannot post receipts into another branch', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'ar_a', token: 'tok_a', tier: 'enterprise' });
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES ('biz_a', 'br_west', 'ent_biz_a', 'WEST', 'West', 0, 1, ?, ?)`
    )
    .run(nowIso, nowIso);
  const a = await seedArTenant(env, 'tok_a', 'A');

  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_west', role: 'accountant' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'br_west' WHERE staff_id = 'stf_west'").run();
  const headers = await signStaffHeaders(env, { Authorization: 'Bearer tok_a', 'x-staff-id': 'stf_west' });
  const post = (branch: string, key: string) =>
    apiJson(env, 'tok_a', '/api/v2/ar/receipts', {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': key },
      body: {
        branch_id: branch,
        customer_id: a.customerId,
        receipt_date: '2026-06-11',
        payment_method: 'cash',
        amount_minor: 1000,
        allocations: [{ invoice_id: a.invoiceId, amount_minor: 1000 }],
      },
    });
  const before = arSnapshot(sqlite, 'biz_a');
  const denied = await post('main', 'west-main');
  assert.ok([403, 404].includes(denied.status), `other branch ${denied.status}: ${JSON.stringify(denied.data)}`);
  assert.deepEqual(arSnapshot(sqlite, 'biz_a'), before);
  const allowed = await post('br_west', 'west-west');
  assert.equal(allowed.status, 201, JSON.stringify(allowed.data));
});


test('04B-3 AR: dunning rules are isolated by verified business context', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'ar_a', token: 'tok_a', tier: 'enterprise' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'ar_b', token: 'tok_b', tier: 'enterprise' });

  const readA = await apiJson(env, 'tok_a', '/api/v2/ar/dunning/rules');
  const readB = await apiJson(env, 'tok_b', '/api/v2/ar/dunning/rules');
  assert.equal(readA.status, 200);
  assert.equal(readB.status, 200);
  assert.equal(readA.data.business_id, 'biz_a');
  assert.equal(readB.data.business_id, 'biz_b');

  const spoofedWrite = await apiJson(env, 'tok_a', '/api/v2/ar/dunning/rules', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'dunning-cross-tenant-spoof' },
    body: {
      business_id: 'biz_b',
      stage_code: 'FOREIGN_STAGE',
      days_overdue_min: 10,
      channel: 'sms',
      template_text: 'Foreign tenant rule',
    },
  });
  assert.equal(spoofedWrite.status, 403);
  const foreignRuleCount = sqlite.prepare(
    'SELECT COUNT(*) AS c FROM ar_dunning_rules WHERE business_id = ? AND stage_code = ?'
  ).get('biz_b', 'FOREIGN_STAGE') as { c: number };
  assert.equal(foreignRuleCount.c, 0);

  for (const [token, businessId] of [['tok_a', 'biz_a'], ['tok_b', 'biz_b']] as const) {
    const write = await apiJson(env, token, '/api/v2/ar/dunning/rules', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'same-dunning-rule-key' },
      body: {
        stage_code: 'TEST_STAGE',
        days_overdue_min: 7,
        channel: 'sms',
        template_text: 'Your invoice is overdue.',
        effective_from: '2026-01-01',
      },
    });
    assert.equal(write.status, 201, JSON.stringify(write.data));
    assert.equal(write.data.business_id, businessId);
  }

  const rows = sqlite.prepare(
    'SELECT business_id, stage_code FROM ar_dunning_rules WHERE stage_code = ? ORDER BY business_id'
  ).all('TEST_STAGE') as Array<{ business_id: string; stage_code: string }>;
  assert.deepEqual(rows.map((r) => r.business_id), ['biz_a', 'biz_b']);

  const afterA = await apiJson(env, 'tok_a', '/api/v2/ar/dunning/rules');
  const afterB = await apiJson(env, 'tok_b', '/api/v2/ar/dunning/rules');
  assert.ok((afterA.data.rules as Array<{ stage_code: string }>).some((r) => r.stage_code === 'TEST_STAGE'));
  assert.ok((afterB.data.rules as Array<{ stage_code: string }>).some((r) => r.stage_code === 'TEST_STAGE'));
});
