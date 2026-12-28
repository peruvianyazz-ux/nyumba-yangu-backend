import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import workerApp from '../worker/index.ts';
import { signStaffToken, STAFF_TOKEN_TTL_SECONDS } from '../worker/modules/_shared/staffToken.ts';
import { hashPasswordArgon2id } from '../src/shared/passwordHash.ts';
import { ROUTE_POLICIES } from '../worker/modules/_shared/routePolicies.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

// A-3c: sign-in-only sessions (dashboard_only login) cannot reach any data until a role signs in.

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

const PASSWORD = 'Correct#Horse2026';
const FULL = 'tok_a3c_full';

async function setup() {
  const { sqlite, env } = createWorkerEnv();
  seedWorkerAccount(sqlite, { uid: 'biz_c', username: 'cowner', token: FULL });
  sqlite.prepare("UPDATE users SET salt = '', iterations = 0, hash = ? WHERE uid = 'biz_c'").run(await hashPasswordArgon2id(PASSWORD));
  seedWorkerStaff(sqlite, { businessId: 'biz_c', staffId: 'st_c', name: 'Cash', role: 'cashier', pin: CASHIER_PIN });
  const req = (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) =>
    workerReq(env, { method: method as 'GET' | 'POST', path, token, headers, body: body as Record<string, unknown> | undefined });
  const dashboardLogin = async () => {
    const res = await req('POST', '/api/sign-in', undefined, { username: 'cowner', password: PASSWORD, dashboard_only: true, web_cookie: false });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    return res;
  };
  return { sqlite, env, req, dashboardLogin };
}

test('vendor-session migration downgrades existing full sessions to sign-in-only', async () => {
  const { sqlite } = await setup();
  sqlite.prepare("UPDATE sessions SET scope = 'full' WHERE uid = 'biz_c'").run();
  const migration = readFileSync(
    new URL('../migrations/0103_vendor_sessions_require_company_login.sql', import.meta.url),
    'utf8'
  );
  sqlite.exec(migration);
  const rows = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_c'").all() as Array<{ scope: string }>;
  assert.ok(rows.length > 0);
  assert.ok(rows.every((row) => row.scope === 'signin'));
});

test('dashboard_only login opens a sign-in-only session with no vault envelope', async () => {
  const { sqlite, dashboardLogin } = await setup();
  const res = await dashboardLogin();
  assert.equal(res.json.signin_only, true);
  assert.ok(!JSON.stringify(res.json).toLowerCase().includes('vault_envelope') || res.json.vault_envelope == null);
  const row = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_c' ORDER BY created DESC LIMIT 1").get() as { scope: string };
  assert.equal(row.scope, 'signin');
});

test('vendor email verification also returns a sign-in-only session', async () => {
  const { sqlite, req } = await setup();
  // A verified admin must already exist, or this vendor is promoted to the first admin.
  sqlite.prepare(
    "INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, approved, email, email_verified, pending, created, created_ts) VALUES ('adm_a3c', 'adm_a3c', '', 0, 'unused', 1, 'admin', 1, 1, 'admin@example.com', 1, 0, ?, 0)"
  ).run(new Date().toISOString());
  const email = 'cowner.pending@example.com';
  const code = '123456';
  sqlite.prepare("UPDATE users SET email = NULL, email_verified = 0, pending = 1, pending_email = ? WHERE uid = 'biz_c'").run(email);
  const codeHash = sha256Hex(`biz_c:${email}:${code}`);
  sqlite.prepare('INSERT INTO kv_store (k, v, expires_at) VALUES (?, ?, ?)').run(
    'otp:biz_c:code',
    codeHash,
    Math.floor(Date.now() / 1000) + 600
  );
  const res = await req('POST', '/api/verify-email', undefined, {
    username: 'cowner',
    password: PASSWORD,
    code,
    web_cookie: false,
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.signin_only, true);
  assert.equal(res.json.vault_envelope, null);
  const row = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_c' ORDER BY created DESC LIMIT 1").get() as { scope: string };
  assert.equal(row.scope, 'signin');
});

test('vendor password login always requires company sign-in, even without dashboard_only', async () => {
  const { sqlite, req } = await setup();
  const res = await req('POST', '/api/sign-in', undefined, { username: 'cowner', password: PASSWORD, web_cookie: false });
  assert.equal(res.status, 200);
  assert.equal(res.json.signin_only, true);
  assert.equal(res.json.vault_envelope, null);
  // setup() seeds a full-scope fixture session, so check only the one this login created.
  const rows = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_c' AND digest != ?").all(sha256Hex(FULL)) as Array<{ scope: string }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].scope, 'signin');
});

test('consumer password login remains full scope', async () => {
  const { sqlite, req } = await setup();
  sqlite.prepare("UPDATE users SET role = 'consumer', vendor_profile = NULL WHERE uid = 'biz_c'").run();
  const res = await req('POST', '/api/sign-in', undefined, { username: 'cowner', password: PASSWORD, web_cookie: false });
  assert.equal(res.status, 200);
  assert.notEqual(res.json.signin_only, true);
  const rows = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_c'").all() as Array<{ scope: string }>;
  assert.ok(rows.every((r) => r.scope === 'full'));
});

test('household profile settings cannot promote the account to Business', async () => {
  const { sqlite, req } = await setup();
  sqlite.prepare("UPDATE users SET role = 'consumer', vendor_profile = NULL WHERE uid = 'biz_c'").run();
  const res = await req('POST', '/api/profile/settings', FULL, {
    enable_vendor: true,
    vendor_profile: {
      shop_name: 'Unauthorised Shop',
      county: 'Nairobi',
      town: 'Westlands',
      exact_location: 'Test location',
      business_type: 'Retail & Wholesale',
    },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'BUSINESS_ACCOUNT_REQUIRED');
  const row = sqlite.prepare("SELECT role FROM users WHERE uid = 'biz_c'").get() as { role: string };
  assert.equal(row.role, 'consumer');
});

test('a sign-in-only session is refused on every authenticated route policy and legacy data routes', async () => {
  const { req, dashboardLogin } = await setup();
  const token = String((await dashboardLogin()).json.token);
  assert.ok(token.length > 10);
  const concrete = (p: string) => p.replace(/:[A-Za-z]+/g, 'x');
  const paths = Object.entries(ROUTE_POLICIES)
    .filter(([, policy]) => policy.kind !== 'public')
    .map(([key]) => { const [m, ...rest] = key.split(' '); return [m, concrete(rest.join(' '))] as const; });
  assert.ok(paths.length > 100, 'sweeps the whole policy table');
  const leaks: string[] = [];
  for (const [method, path] of paths) {
    const res = await req(method, path, token, method === 'GET' ? undefined : {});
    if (res.status >= 200 && res.status < 300) leaks.push(`${method} ${path} -> ${res.status}`);
    else if (res.status === 404) leaks.push(`${method} ${path} -> 404 (reached routing without auth)`);
  }
  for (const [method, path] of [['GET', '/api/vault/files'], ['POST', '/api/sync'], ['POST', '/api/business/ads'], ['POST', '/api/business/restocks/manage']] as const) {
    const res = await req(method, path, token, method === 'GET' ? undefined : {});
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.deepEqual(leaks, []);
});

test('the sign-in-only session can still read /api/session (flagged) and sign out', async () => {
  const { req, dashboardLogin } = await setup();
  const token = String((await dashboardLogin()).json.token);
  const me = await req('GET', '/api/session', token);
  assert.equal(me.status, 200);
  assert.equal(me.json.signin_only, true);
  assert.equal((await req('POST', '/api/sign-out', token, {})).status, 200);
  assert.equal((await req('GET', '/api/session', token)).status, 401);
});

test('sign-in-only sessions cannot use the legacy PIN route to bypass company login', async () => {
  const { sqlite, req, dashboardLogin } = await setup();
  const token = String((await dashboardLogin()).json.token);
  const bypass = await req('POST', '/api/business/staff/verify-pin', token, { staff_id: 'st_c', pin: CASHIER_PIN });
  assert.equal(bypass.status, 403);
  assert.equal(bypass.json.code, 'SIGNIN_REQUIRED');
  const row = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_c' ORDER BY created DESC LIMIT 1").get() as { scope: string };
  assert.equal(row.scope, 'signin');
});


test('the sign-in-only session expires within 12 hours', async () => {
  const { sqlite, dashboardLogin } = await setup();
  await dashboardLogin();
  const row = sqlite.prepare("SELECT expires FROM sessions WHERE scope = 'signin' LIMIT 1").get() as { expires: number };
  assert.ok(row.expires - Math.floor(Date.now() / 1000) <= 12 * 3600 + 5);
});


test('legacy sessions schema fails closed for vendor login when scope column is missing', async () => {
  const { sqlite, req } = await setup();
  try {
    sqlite.exec('ALTER TABLE sessions DROP COLUMN scope');

    const normal = await req('POST', '/api/sign-in', undefined, {
      username: 'cowner',
      password: PASSWORD,
      web_cookie: false,
    });
    assert.equal(normal.status, 503, JSON.stringify(normal.json));
    assert.equal(normal.json.code, 'SESSION_SCOPE_MIGRATION_REQUIRED');

    const dashboardOnly = await req('POST', '/api/sign-in', undefined, {
      username: 'cowner',
      password: PASSWORD,
      dashboard_only: true,
      web_cookie: false,
    });
    assert.equal(dashboardOnly.status, 503, JSON.stringify(dashboardOnly.json));
    assert.equal(dashboardOnly.json.code, 'SESSION_SCOPE_MIGRATION_REQUIRED');
  } finally {
    sqlite.close();
  }
});


async function ownerSignedIn() {
  const ctx = await setup();
  const { req, dashboardLogin } = ctx;
  const token = String((await dashboardLogin()).json.token);
  const saved = await req('POST', '/api/business/owner-setup', token, { password: 'MazeOwner2026', account_password: PASSWORD });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const login = await req('POST', '/api/business/staff/company-login', token, { company_id: saved.json.company_id, password: 'MazeOwner2026' });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  return { ...ctx, token, ownerToken: String(login.json.staff_token) };
}

const staffHeader = (staffToken: unknown): Record<string, string> => ({ 'x-staff-token': String(staffToken) });

test('a counter locked to a cashier cannot get owner access by dropping the staff token', async () => {
  const { req, token, ownerToken } = await ownerSignedIn();
  const lock = await req('POST', '/api/business/staff/lock-to', token, { staff_id: 'st_c' }, staffHeader(ownerToken));
  assert.equal(lock.status, 200, JSON.stringify(lock.json));
  const dropped = await req('GET', '/api/business/staff', token);
  assert.equal(dropped.status, 403, JSON.stringify(dropped.json));
});

test('owner password unlock of a locked counter returns a working owner staff token', async () => {
  const { req, token, ownerToken } = await ownerSignedIn();
  const lock = await req('POST', '/api/business/staff/lock-to', token, { staff_id: 'st_c' }, staffHeader(ownerToken));
  const wrong = await req('POST', '/api/business/staff/verify-pin', token, { password: 'not-the-password' }, staffHeader(lock.json.staff_token));
  assert.equal(wrong.status, 401);
  const unlocked = await req('POST', '/api/business/staff/verify-pin', token, { password: PASSWORD }, staffHeader(lock.json.staff_token));
  assert.equal(unlocked.status, 200, JSON.stringify(unlocked.json));
  const after = await req('GET', '/api/business/staff', token, undefined, staffHeader(unlocked.json.staff_token));
  assert.equal(after.status, 200, JSON.stringify(after.json));
});

test('changing the password keeps the new session tied to the signed-in staff member', async () => {
  const { req, token, ownerToken } = await ownerSignedIn();
  const changed = await req('POST', '/api/change-password', token, { current_password: PASSWORD, new_password: 'Another#Horse2027' }, staffHeader(ownerToken));
  assert.equal(changed.status, 200, JSON.stringify(changed.json));
  const next = String(changed.json.token);
  const bare = await req('GET', '/api/business/staff', next);
  assert.equal(bare.status, 403, JSON.stringify(bare.json));
  const signed = await req('GET', '/api/business/staff', next, undefined, staffHeader(changed.json.staff_token));
  assert.equal(signed.status, 200, JSON.stringify(signed.json));
});
