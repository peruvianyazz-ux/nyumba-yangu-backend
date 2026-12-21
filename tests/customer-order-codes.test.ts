import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    JWT_SECRET: 'test-04b-jwt-secret',
    R2_SIGNING_SECRET: 'test-04b-r2-secret',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedBusiness(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; branches: string[] }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const shopName = `${opts.username} Shop`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered',
    branch_ids: opts.branches,
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'task-04b-test', ?, ?)`
    )
    .run(
      sha256Hex(opts.token),
      `sess_${opts.uid}`,
      opts.uid,
      nowSec + 86_400,
      nowIso,
      nowIso
    );

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'tables', 1)`
    )
    .run(
      opts.uid,
      JSON.stringify({
        skus: [],
        sales: [],
        restocks: [],
        dispatches: [],
        subscription_tier: 'enterprise',
        subscription_billing: 'monthly',
        subscription_paid_until: paidUntil,
      }),
      nowIso
    );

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
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  for (let i = 0; i < opts.branches.length; i += 1) {
    const brId = opts.branches[i];
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        opts.uid,
        brId,
        `ent_${opts.uid}`,
        brId.toUpperCase(),
        `Branch ${brId}`,
        i === 0 ? 1 : 0,
        nowIso,
        nowIso
      );
  }
}

function seedScopedStaff(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    staffId: string;
    name: string;
    role: 'cashier' | 'manager' | 'accountant' | 'auditor';
    scopeType: 'business' | 'branch';
    scopeId: string;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run(opts.staffId, opts.businessId, opts.name, opts.role, nowIso);

  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}`,
      opts.businessId,
      opts.staffId,
      opts.staffId,
      opts.role,
      opts.scopeType,
      opts.scopeId,
      opts.businessId,
      nowIso,
      nowIso
    );
}

async function reqJson(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST';
    path: string;
    token: string;
    staffId?: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }
) {
  const rawHeaders: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    Authorization: `Bearer ${opts.token}`,
  };
  if (opts.staffId) {
    rawHeaders['x-staff-id'] = opts.staffId;
  }
  const headers = await signStaffHeaders(env, rawHeaders);
  if (opts.idempotencyKey) {
    headers['Idempotency-Key'] = opts.idempotencyKey;
  }
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await workerApp.fetch(
    new Request(`https://04b-test.local${opts.path}`, {
      method: opts.method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }),
    env
  );
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

const OC_UID = 'biz_ordercodes';
const OC_TOKEN = 'tok_oc_owner';
const OC_PATH = '/api/v2/business/order-codes';

test('order codes: create, list, lookup, and refuse wrong order or other business', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: OC_UID, username: 'ordercodes', token: OC_TOKEN, branches: ['br_1'] });
  seedBusiness(sqlite, { uid: 'biz_oc_other', username: 'ocother', token: 'tok_oc_other', branches: ['br_2'] });
  sqlite.prepare("INSERT INTO sales_orders (id, business_id, branch_id, order_no, customer_id, order_date, idempotency_key, created_at, updated_at) VALUES ('so_1', ?, 'main', 'SO-1', 'cust_a', '2026-06-15', 'idem_so_1', '2026-06-15T10:00:00.000Z', '2026-06-15T10:00:00.000Z')").run(OC_UID);

  const created = await reqJson(env, { method: 'POST', path: OC_PATH, token: OC_TOKEN, body: { customer_id: 'cust_a', order_id: 'so_1' } });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const code = created.json.code as string;
  assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);

  const list = await reqJson(env, { method: 'GET', path: `${OC_PATH}?customer_id=cust_a`, token: OC_TOKEN });
  assert.equal(list.status, 200);
  assert.equal((list.json.codes as unknown[]).length, 1);

  const lookup = await reqJson(env, { method: 'GET', path: `${OC_PATH}/lookup?code=${code.toLowerCase()}`, token: OC_TOKEN });
  assert.equal(lookup.status, 200, JSON.stringify(lookup.json));
  assert.equal(lookup.json.customer_id, 'cust_a');
  assert.equal(lookup.json.order_id, 'so_1');

  const otherBusiness = await reqJson(env, { method: 'GET', path: `${OC_PATH}/lookup?code=${code}`, token: 'tok_oc_other' });
  assert.equal(otherBusiness.status, 404, 'another business must not resolve this code');

  const wrongCustomer = await reqJson(env, { method: 'POST', path: OC_PATH, token: OC_TOKEN, body: { customer_id: 'cust_b', order_id: 'so_1' } });
  assert.equal(wrongCustomer.status, 400);

  const missingOrder = await reqJson(env, { method: 'POST', path: OC_PATH, token: OC_TOKEN, body: { customer_id: 'cust_a', order_id: 'so_missing' } });
  assert.equal(missingOrder.status, 404);

  const noCustomer = await reqJson(env, { method: 'POST', path: OC_PATH, token: OC_TOKEN, body: {} });
  assert.equal(noCustomer.status, 400);
});

import { packRetiredCodes, unpackRetiredCodes } from '../worker/modules/orderCodes/archive.ts';

test('retired codes round-trip through compression and a batch is far smaller than the raw text', async () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    code: `ABCD${String(1000 + i)}`,
    customer_id: 'cust_a',
    order_id: `so_${i}`,
    created_at: '2026-12-21T08:00:00.000Z',
    used_at: '2026-12-21T09:00:00.000Z',
  }));
  const packed = await packRetiredCodes(rows);
  assert.deepEqual(await unpackRetiredCodes(packed), rows);
  const raw = rows.map((r) => Object.values(r).join('|')).join('\n').length;
  assert.ok(packed.length < raw / 2, `packed ${packed.length} should be under half of raw ${raw}`);
});

test('redeem retires a code once, then batches retired codes into one archive row', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: OC_UID, username: 'ordercodes', token: OC_TOKEN, branches: ['br_1'] });
  const codes: string[] = [];
  for (let i = 0; i < 100; i += 1) {
    const r = await reqJson(env, { method: 'POST', path: OC_PATH, token: OC_TOKEN, body: { customer_id: 'cust_a' } });
    codes.push(r.json.code as string);
  }
  const first = await reqJson(env, { method: 'POST', path: `${OC_PATH}/redeem`, token: OC_TOKEN, body: { code: codes[0] } });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const again = await reqJson(env, { method: 'POST', path: `${OC_PATH}/redeem`, token: OC_TOKEN, body: { code: codes[0] } });
  assert.equal(again.status, 409);
  const missing = await reqJson(env, { method: 'POST', path: `${OC_PATH}/redeem`, token: OC_TOKEN, body: { code: 'ZZZZZZZZ' } });
  assert.equal(missing.status, 404);
  for (const c of codes.slice(1)) await reqJson(env, { method: 'POST', path: `${OC_PATH}/redeem`, token: OC_TOKEN, body: { code: c } });
  const live = sqlite.prepare("SELECT COUNT(*) AS n FROM customer_order_codes WHERE business_id = ?").get(OC_UID) as { n: number };
  const arch = sqlite.prepare('SELECT COUNT(*) AS n, SUM(code_count) AS c FROM customer_order_code_archives WHERE business_id = ?').get(OC_UID) as { n: number; c: number };
  assert.equal(live.n, 0, 'retired rows leave the live table once batched');
  assert.equal(arch.n, 1);
  assert.equal(arch.c, 100);
  const period = new Date().toISOString().slice(0, 7);
  const read = await reqJson(env, { method: 'GET', path: `${OC_PATH}/archive?period=${period}`, token: OC_TOKEN });
  assert.equal(read.status, 200, JSON.stringify(read.json));
  assert.equal((read.json.codes as unknown[]).length, 100);
});
