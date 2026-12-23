import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { signStaffToken, STAFF_TOKEN_TTL_SECONDS } from '../worker/modules/_shared/staffToken.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

// A-2: staff tokens carry the shop_staff credentials version (cv). Changing a staff member's PIN,
// role or active state must revoke tokens issued before the change.

const CASHIER_PIN = '4821';
const ACCOUNTANT_PIN = '5932';
const OWNER_PASSWORD = 'OwnerPass!2026';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createWorkerEnv(extra: Record<string, string> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: 'test-04a3-jwt-secret',
    R2_SIGNING_SECRET: 'test-04a3-r2-secret',
    ...extra,
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedWorkerAccount(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    passwordHash?: { salt: string; iterations: number; hash: string };
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Shop`,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const salt = opts.passwordHash?.salt || 'salt';
  const iterations = opts.passwordHash?.iterations || 100_000;
  const hash = opts.passwordHash?.hash || 'hash';

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, ?, ?, ?, 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, salt, iterations, hash, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, '04a3-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  const statePayload = JSON.stringify({
    skus: [{ id: `sku_${opts.uid}_1`, name: 'Test Maize Flour', price: 200, cost: 150, stock: 50 }],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });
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
    .run(`org_${opts.uid}`, opts.uid, `${opts.username} Shop`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Shop`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, `${opts.username} Shop`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

function seedWorkerStaff(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    staffId: string;
    name: string;
    role: 'cashier' | 'manager' | 'accountant' | 'auditor' | 'owner';
    pin: string;
    active?: boolean;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', ?, ?, ?, ?)`
    )
    .run(
      opts.staffId,
      opts.businessId,
      opts.name,
      opts.role,
      sha256Hex(`maze-staff:salt:${opts.pin}`),
      opts.active === false ? 0 : 1,
      opts.active === false ? 'inactive' : 'active',
      nowIso
    );

  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, 'business', ?, ?, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}`,
      opts.businessId,
      opts.staffId,
      opts.staffId,
      opts.role,
      opts.businessId,
      opts.active === false ? 0 : 1,
      opts.businessId,
      nowIso,
      nowIso
    );
}

async function workerReq(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST';
    path: string;
    token?: string;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
  }
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(opts.headers || {}),
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const req = new Request(`https://04a3.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

const OWNER_TOKEN = 'tok_a2_owner';

function cvOf(token: string): number | undefined {
  const payload = token.split('.')[1];
  const json = JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  return json.cv;
}

async function setup() {
  const { sqlite, env } = createWorkerEnv();
  seedWorkerAccount(sqlite, { uid: 'biz_a2', username: 'a2owner', token: OWNER_TOKEN });
  seedWorkerStaff(sqlite, { businessId: 'biz_a2', staffId: 'st_cash', name: 'Cash', role: 'cashier', pin: CASHIER_PIN });
  const probe = (staffToken: string) =>
    workerReq(env, {
      method: 'POST',
      path: '/api/business/restocks/manage',
      token: OWNER_TOKEN,
      headers: { 'x-staff-token': staffToken },
      body: { id: 'missing_restock' },
    });
  const login = async () => {
    const res = await workerReq(env, {
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: OWNER_TOKEN,
      body: { pin: CASHIER_PIN },
    });
    assert.equal(res.status, 200);
    return String(res.json.staff_token);
  };
  const mint = (cv?: number) =>
    signStaffToken(sha256Hex(OWNER_TOKEN), {
      sid: 'st_cash',
      uid: 'biz_a2',
      exp: Math.floor(Date.now() / 1000) + STAFF_TOKEN_TTL_SECONDS,
      ...(cv === undefined ? {} : { cv }),
    });
  return { sqlite, env, probe, login, mint };
}

test('verify-pin issues a token carrying the staff credentials version and it is accepted', async () => {
  const { probe, login } = await setup();
  const token = await login();
  assert.equal(cvOf(token), 1);
  assert.equal((await probe(token)).status, 403); // token is valid; cashier lacks purchases.create
});

test('bumping credentials_version revokes previously issued tokens', async () => {
  const { sqlite, probe, login } = await setup();
  const token = await login();
  sqlite.prepare("UPDATE shop_staff SET credentials_version = 2 WHERE id = 'st_cash'").run();
  const res = await probe(token);
  assert.equal(res.status, 401);
  assert.equal(res.json.code, 'STAFF_TOKEN_REVOKED');
});

test('legacy tokens without cv work only while the row is still at version 1', async () => {
  const { sqlite, probe, mint } = await setup();
  const legacy = await mint();
  assert.equal((await probe(legacy)).status, 403);
  sqlite.prepare("UPDATE shop_staff SET credentials_version = 2 WHERE id = 'st_cash'").run();
  assert.equal((await probe(legacy)).status, 401);
});

test('a token must match the row version exactly (older and newer both rejected)', async () => {
  const { sqlite, probe, mint } = await setup();
  sqlite.prepare("UPDATE shop_staff SET credentials_version = 3 WHERE id = 'st_cash'").run();
  assert.equal((await probe(await mint(3))).status, 403);
  assert.equal((await probe(await mint(2))).status, 401);
  assert.equal((await probe(await mint(9))).status, 401);
});

test('changing a staff PIN or role through the save endpoint revokes the old token; a no-op save does not', async () => {
  const { sqlite, env, probe, login } = await setup();
  const token = await login();
  const save = (body: Record<string, unknown>) =>
    workerReq(env, { method: 'POST', path: '/api/business/staff/save', token: OWNER_TOKEN, body });

  const same = await save({ id: 'st_cash', name: 'Cash', role: 'cashier' });
  assert.equal(same.status, 200);
  assert.equal((await probe(token)).status, 403, 'no credential change keeps the token valid');

  // PINs are phased out: a save that sets a PIN is refused and changes nothing, so the token survives.
  const pin = await save({ id: 'st_cash', name: 'Cash', role: 'cashier', pin: '7391' });
  assert.equal(pin.status, 400);
  assert.equal((await probe(token)).status, 403, 'a refused save keeps the token valid');

  // A role change still revokes the token.
  const role = await save({ id: 'st_cash', name: 'Cash', role: 'auditor' });
  assert.equal(role.status, 200);
  const res = await probe(token);
  assert.equal(res.status, 401);
  assert.equal(res.json.code, 'STAFF_TOKEN_REVOKED');
  const row = sqlite.prepare("SELECT credentials_version AS v FROM shop_staff WHERE id = 'st_cash'").get() as { v: number };
  assert.equal(row.v, 2);
});

test('a re-created staff id starts at a high version so an old token cannot revive', async () => {
  const { sqlite, env, probe, login } = await setup();
  const token = await login();
  await workerReq(env, { method: 'POST', path: '/api/business/staff/save', token: OWNER_TOKEN, body: { action: 'delete', id: 'st_cash' } });
  await workerReq(env, { method: 'POST', path: '/api/business/staff/save', token: OWNER_TOKEN, body: { id: 'st_cash', name: 'Cash', role: 'cashier' } });
  const row = sqlite.prepare("SELECT credentials_version AS v FROM shop_staff WHERE id = 'st_cash'").get() as { v: number };
  assert.ok(row.v > 1);
  assert.equal((await probe(token)).status, 401);
});


test('signed staff tokens with malformed credentials versions are rejected', async () => {
  const { probe, mint } = await setup();
  const invalid = await mint(0);
  const res = await probe(invalid);
  assert.equal(res.status, 401);
  assert.equal(res.json.code, 'STAFF_TOKEN_INVALID');
});

test('a staff member saved without a PIN cannot sign in with any PIN (PINs are phased out)', async () => {
  const { env } = await setup();
  const created = await workerReq(env, { method: 'POST', path: '/api/business/staff/save', token: OWNER_TOKEN, body: { id: 'st_nopin', name: 'No Pin', role: 'cashier' } });
  assert.equal(created.status, 200);
  for (const pin of ['0000', '1234', '9999']) {
    const res = await workerReq(env, { method: 'POST', path: '/api/business/staff/verify-pin', token: OWNER_TOKEN, body: { staff_id: 'st_nopin', pin } });
    assert.equal(res.status, 401, `pin ${pin} must not sign in`);
  }
});
