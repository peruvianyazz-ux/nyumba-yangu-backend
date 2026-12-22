import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { signStaffToken, STAFF_TOKEN_TTL_SECONDS } from '../worker/modules/_shared/staffToken.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

// A-3b: named role sign-in (staff_id + PIN + requested_role).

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

const OWNER_TOKEN = 'tok_a3_owner';
const OTHER_PIN = '7391';

function setup() {
  const { sqlite, env } = createWorkerEnv();
  seedWorkerAccount(sqlite, { uid: 'biz_a3', username: 'a3owner', token: OWNER_TOKEN });
  seedWorkerStaff(sqlite, { businessId: 'biz_a3', staffId: 'st_cash', name: 'Cash', role: 'cashier', pin: CASHIER_PIN });
  seedWorkerStaff(sqlite, { businessId: 'biz_a3', staffId: 'st_mgr', name: 'Mgr', role: 'manager', pin: OTHER_PIN });
  const signIn = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    workerReq(env, { method: 'POST', path: '/api/business/staff/verify-pin', token: OWNER_TOKEN, headers, body });
  return { sqlite, env, signIn };
}

test('household accounts cannot enumerate or authenticate Business staff', async () => {
  const { sqlite, env, signIn } = setup();
  sqlite.prepare("UPDATE users SET role = 'consumer', vendor_profile = NULL WHERE uid = 'biz_a3'").run();

  const options = await workerReq(env, {
    method: 'GET',
    path: '/api/business/staff/signin-options',
    token: OWNER_TOKEN,
  });
  assert.equal(options.status, 403);
  assert.equal(options.json.code, 'BUSINESS_ACCOUNT_REQUIRED');

  const companyLogin = await workerReq(env, {
    method: 'POST',
    path: '/api/business/staff/company-login',
    token: OWNER_TOKEN,
    body: { company_id: 'CASHIER01', password: 'Correct#Horse2026' },
  });
  assert.equal(companyLogin.status, 403);
  assert.equal(companyLogin.json.code, 'BUSINESS_ACCOUNT_REQUIRED');

  const pinLogin = await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN, requested_role: 'cashier' });
  assert.equal(pinLogin.status, 403);
  assert.equal(pinLogin.json.code, 'BUSINESS_ACCOUNT_REQUIRED');

  const ownerSetup = await workerReq(env, {
    method: 'GET',
    path: '/api/business/owner-setup',
    token: OWNER_TOKEN,
  });
  assert.equal(ownerSetup.status, 403);
});

test('named sign-in with the right PIN issues a token with role and cv', async () => {
  const { signIn } = setup();
  const res = await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN, requested_role: 'cashier' });
  assert.equal(res.status, 200);
  assert.equal(res.json.role, 'cashier');
  assert.deepEqual(res.json.roles, ['cashier']);
  assert.equal((res.json.staff as { id: string }).id, 'st_cash');
  assert.ok(String(res.json.staff_token).startsWith('stf1.'));
});

test('another staff member PIN does not work for this staff id (no PIN-only matching)', async () => {
  const { signIn } = setup();
  const res = await signIn({ staff_id: 'st_cash', pin: OTHER_PIN });
  assert.equal(res.status, 401);
  assert.equal(res.json.staff_token, undefined);
});

test('a requested role the staff member does not hold is refused with 403', async () => {
  const { signIn } = setup();
  const res = await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN, requested_role: 'manager' });
  assert.equal(res.status, 403);
  assert.equal(res.json.staff_token, undefined);
});

test('an assigned extra role can be requested; an inactive assignment cannot', async () => {
  const { sqlite, signIn } = setup();
  const now = new Date().toISOString();
  const ins = (id: string, role: string, active: number) =>
    sqlite.prepare(`INSERT INTO role_assignments (id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_at, updated_at)
      VALUES (?, 'biz_a3', 'st_cash', 'staff', 'st_cash', ?, 'business', 'biz_a3', ?, ?, ?)`).run(id, role, active, now, now);
  ins('ra1', 'auditor', 1);
  ins('ra2', 'accountant', 0);
  assert.equal((await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN, requested_role: 'auditor' })).status, 200);
  assert.equal((await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN, requested_role: 'accountant' })).status, 403);
});

test('unknown, inactive and wrong-PIN failures are indistinguishable', async () => {
  const { sqlite, signIn } = setup();
  sqlite.prepare("UPDATE shop_staff SET active = 0 WHERE id = 'st_mgr'").run();
  const a = await signIn({ staff_id: 'st_ghost', pin: '1234' });
  const b = await signIn({ staff_id: 'st_mgr', pin: OTHER_PIN });
  const c = await signIn({ staff_id: 'st_cash', pin: '0000' });
  for (const r of [a, b, c]) assert.equal(r.status, 401);
  assert.deepEqual([a.json.error, b.json.error], [c.json.error, c.json.error]);
});

test('same staff id in another business never signs in here', async () => {
  const { sqlite, env, signIn } = setup();
  seedWorkerAccount(sqlite, { uid: 'biz_other', username: 'otherowner', token: 'tok_other' });
  seedWorkerStaff(sqlite, { businessId: 'biz_other', staffId: 'st_same', name: 'Other', role: 'cashier', pin: '2468' });
  assert.equal((await signIn({ staff_id: 'st_same', pin: '2468' })).status, 401);
  const own = await workerReq(env, { method: 'POST', path: '/api/business/staff/verify-pin', token: 'tok_other', body: { staff_id: 'st_same', pin: '2468' } });
  assert.equal(own.status, 200);
});

test('wrong PINs lock that staff id after 10 tries, even with the right PIN, without locking other businesses', async () => {
  const { sqlite, env, signIn } = setup();
  for (let i = 0; i < 10; i += 1) assert.equal((await signIn({ staff_id: 'st_cash', pin: '0000' })).status, 401);
  const locked = await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN });
  assert.equal(locked.status, 429);
  assert.equal((await signIn({ staff_id: 'st_mgr', pin: OTHER_PIN })).status, 200, 'a colleague is not locked out');
  seedWorkerAccount(sqlite, { uid: 'biz_free', username: 'freeowner', token: 'tok_free' });
  seedWorkerStaff(sqlite, { businessId: 'biz_free', staffId: 'st_cash_free', name: 'Cash', role: 'cashier', pin: CASHIER_PIN });
  const free = await workerReq(env, { method: 'POST', path: '/api/business/staff/verify-pin', token: 'tok_free', body: { staff_id: 'st_cash_free', pin: CASHIER_PIN } });
  assert.equal(free.status, 200);
});

test('the device limiter counts across staff ids', async () => {
  const { signIn } = setup();
  const dev = { 'x-device-id': 'till-7' };
  for (let i = 0; i < 3; i += 1) {
    await signIn({ staff_id: 'st_cash', pin: '0000' }, dev);
    await signIn({ staff_id: 'st_mgr', pin: '0000' }, dev);
  }
  assert.equal((await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN }, dev)).status, 429);
});

test('a token from named sign-in is revoked when credentials_version changes', async () => {
  const { sqlite, env, signIn } = setup();
  const res = await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN });
  const probe = () => workerReq(env, { method: 'POST', path: '/api/business/restocks/manage', token: OWNER_TOKEN, headers: { 'x-staff-token': String(res.json.staff_token) }, body: { id: 'missing' } });
  assert.equal((await probe()).status, 403); // valid token; cashier lacks purchases.create
  sqlite.prepare("UPDATE shop_staff SET credentials_version = 2 WHERE id = 'st_cash'").run();
  assert.equal((await probe()).status, 401);
});

test('the legacy PIN-only sign-in still works unchanged', async () => {
  const { signIn } = setup();
  const res = await signIn({ pin: CASHIER_PIN });
  assert.equal(res.status, 200);
  assert.equal((res.json.staff as { id: string }).id, 'st_cash');
});

test('role assignments of another business with the same staff id never count', async () => {
  const { sqlite, signIn } = setup();
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO role_assignments (id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_at, updated_at)
    VALUES ('ra_x', 'biz_other', 'st_cash', 'staff', 'st_cash', 'auditor', 'business', 'biz_other', 1, ?, ?)`).run(now, now);
  assert.equal((await signIn({ staff_id: 'st_cash', pin: CASHIER_PIN, requested_role: 'auditor' })).status, 403);
});
