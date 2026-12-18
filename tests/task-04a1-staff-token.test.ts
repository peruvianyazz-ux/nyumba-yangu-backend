import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { signStaffToken, verifyStaffToken } from '../worker/modules/_shared/staffToken.ts';

// Task 04A-1: the server issues a short-lived signed staff token after a correct PIN
// and, when REQUIRE_STAFF_TOKEN=true, stops trusting the x-staff-id / x-staff-role headers.

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createEnv(extra: Record<string, string> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: 'test-04a1-jwt-secret',
    R2_SIGNING_SECRET: 'test-04a1-r2-secret',
    ...extra,
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedAccount(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    role?: 'vendor' | 'consumer';
    isAdmin?: boolean;
    branches?: string[];
    expiresOffsetSec?: number;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const branchIds = opts.branches || ['main', 'br_west', 'br_cbd'];
  const shopName = `${opts.username} Shop`;
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const vendorProfile =
    role === 'vendor'
      ? JSON.stringify({
          shop_name: shopName,
          county: 'Nairobi',
          town: 'Westlands',
          business_type: 'Retail & Wholesale',
          tax_regime: 'vat_registered',
          branch_ids: branchIds,
        })
      : null;

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      opts.isAdmin ? 1 : 0,
      role,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'wp04-test', ?, ?)`
    )
    .run(
      sha256Hex(opts.token),
      `sess_${opts.uid}`,
      opts.uid,
      nowSec + (opts.expiresOffsetSec ?? 86_400),
      nowIso,
      nowIso
    );

  if (role === 'vendor') {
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

    for (let i = 0; i < branchIds.length; i += 1) {
      const brId = branchIds[i];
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
}

function seedStaff(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    staffId: string;
    name: string;
    role: 'cashier' | 'manager' | 'accountant' | 'auditor' | 'owner';
    scopeType?: 'business' | 'branch';
    scopeId?: string;
    active?: boolean;
    status?: string;
    assignmentActive?: boolean;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', ?, ?, ?)`
    )
    .run(
      opts.staffId,
      opts.businessId,
      opts.name,
      opts.role,
      opts.active === false ? 0 : 1,
      opts.status || (opts.active === false ? 'inactive' : 'active'),
      nowIso
    );

  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}`,
      opts.businessId,
      opts.staffId,
      opts.staffId,
      opts.role,
      opts.scopeType || 'business',
      opts.scopeId || opts.businessId,
      opts.assignmentActive === false ? 0 : 1,
      opts.businessId,
      nowIso,
      nowIso
    );
}

async function apiReq(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    path: string;
    token?: string;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(opts.headers || {}),
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const req = new Request(`https://wp04.test${opts.path}`, {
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

const PIN = '4821';

function seedCashier(sqlite: DatabaseSync, businessId: string, staffId: string, role: 'cashier' | 'manager', opts: { active?: boolean } = {}) {
  seedStaff(sqlite, { businessId, staffId, name: `${staffId} name`, role, active: opts.active });
  sqlite
    .prepare('UPDATE shop_staff SET pin_hash = ? WHERE id = ?')
    .run(sha256Hex(`maze-staff:salt:${PIN}`), staffId);
}

async function verifyPin(env: Parameters<typeof workerApp.fetch>[1], token: string, pin: string) {
  return apiReq(env, { method: 'POST', path: '/api/business/staff/verify-pin', token, body: { pin } });
}

test('04A-1: token module signs, verifies, and rejects tampering, expiry and other owners', async () => {
  const digest = sha256Hex('session-a');
  const exp = Math.floor(Date.now() / 1000) + 600;
  const good = await signStaffToken(digest, { sid: 'stf_1', uid: 'biz_1', exp });
  assert.deepEqual(await verifyStaffToken(digest, good, 'biz_1'), { sid: 'stf_1', uid: 'biz_1', exp });
  assert.equal(await verifyStaffToken(digest, good, 'biz_2'), null, 'other owner');
  assert.equal(await verifyStaffToken(sha256Hex('session-b'), good, 'biz_1'), null, 'other session');
  const [pre, payload, mac] = good.split('.');
  const forgedClaims = Buffer.from(JSON.stringify({ sid: 'stf_owner', uid: 'biz_1', exp })).toString('base64url');
  assert.equal(await verifyStaffToken(digest, `${pre}.${forgedClaims}.${mac}`, 'biz_1'), null, 'forged payload');
  const forgedMac = `${mac.startsWith('A') ? 'B' : 'A'}${mac.slice(1)}`;
  assert.equal(await verifyStaffToken(digest, `${pre}.${payload}.${forgedMac}`, 'biz_1'), null, 'bad mac');
  const expired = await signStaffToken(digest, { sid: 'stf_1', uid: 'biz_1', exp: Math.floor(Date.now() / 1000) - 5 });
  assert.equal(await verifyStaffToken(digest, expired, 'biz_1'), null, 'expired');
  assert.equal(await verifyStaffToken(digest, 'garbage', 'biz_1'), null);
  assert.equal(await verifyStaffToken(digest, `stf1.${'a'.repeat(2000)}`, 'biz_1'), null, 'oversized');
});

test('04A-1: correct PIN returns a token that identifies the cashier and ignores a spoofed role', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, { uid: 'biz_t', username: 'tok_owner', token: 'tok_t' });
  seedCashier(sqlite, 'biz_t', 'stf_cash', 'cashier');

  const wrong = await verifyPin(env, 'tok_t', '0000');
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.staff_token, undefined);

  const ok = await verifyPin(env, 'tok_t', PIN);
  assert.equal(ok.status, 200);
  const staffToken = String(ok.json.staff_token || '');
  assert.match(staffToken, /^stf1\./);

  // Token identifies the cashier: cashier may not manage staff.
  const viaToken = await apiReq(env, {
    method: 'POST',
    path: '/api/business/staff/save',
    token: 'tok_t',
    headers: { 'x-staff-token': staffToken },
    body: { id: 'stf_new', name: 'Rogue', role: 'manager', pin: '1234' },
  });
  assert.equal(viaToken.status, 403);

  // A spoofed role header cannot upgrade a token-authenticated cashier.
  const spoof = await apiReq(env, {
    method: 'POST',
    path: '/api/business/staff/save',
    token: 'tok_t',
    headers: { 'x-staff-token': staffToken, 'x-staff-role': 'manager' },
    body: { id: 'stf_new', name: 'Rogue', role: 'manager', pin: '1234' },
  });
  assert.equal(spoof.status, 403);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM shop_staff WHERE id = 'stf_new'").get()?.n, 0);
});

test('04A-1: forged, expired, cross-session and cross-business tokens are rejected', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, { uid: 'biz_a', username: 'owner_a', token: 'tok_a' });
  seedAccount(sqlite, { uid: 'biz_b', username: 'owner_b', token: 'tok_b' });
  seedCashier(sqlite, 'biz_a', 'stf_a', 'cashier');
  seedCashier(sqlite, 'biz_b', 'stf_b', 'cashier');

  const tokenA = String((await verifyPin(env, 'tok_a', PIN)).json.staff_token);
  const probe = (token: string, staffToken: string) =>
    apiReq(env, { method: 'GET', path: '/api/v2/ads/rules', token, headers: { 'x-staff-token': staffToken } });

  assert.equal((await probe('tok_a', 'stf1.e30.AAAA')).status, 401, 'forged');
  assert.equal((await probe('tok_b', tokenA)).status, 401, "A's token on B's session");
  const expired = await signStaffToken(sha256Hex('tok_a'), {
    sid: 'stf_a',
    uid: 'biz_a',
    exp: Math.floor(Date.now() / 1000) - 5,
  });
  assert.equal((await probe('tok_a', expired)).status, 401, 'expired');
  const otherBiz = await signStaffToken(sha256Hex('tok_a'), {
    sid: 'stf_b',
    uid: 'biz_b',
    exp: Math.floor(Date.now() / 1000) + 600,
  });
  assert.equal((await probe('tok_a', otherBiz)).status, 401, 'token for another business');
  const unknownStaff = await signStaffToken(sha256Hex('tok_a'), {
    sid: 'stf_ghost',
    uid: 'biz_a',
    exp: Math.floor(Date.now() / 1000) + 600,
  });
  assert.equal((await probe('tok_a', unknownStaff)).status, 403, 'signed but unknown staff');
  const mismatch = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_a',
    headers: { 'x-staff-token': tokenA, 'x-staff-id': 'stf_other' },
  });
  assert.equal(mismatch.status, 403, 'header/token mismatch');
});

test('04A-1: deactivated staff lose access even with a valid token', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, { uid: 'biz_d', username: 'owner_d', token: 'tok_d' });
  seedCashier(sqlite, 'biz_d', 'stf_d', 'cashier');
  const token = String((await verifyPin(env, 'tok_d', PIN)).json.staff_token);
  sqlite.prepare("UPDATE shop_staff SET active = 0, status = 'inactive' WHERE id = 'stf_d'").run();
  const res = await apiReq(env, { method: 'GET', path: '/api/v2/ads/rules', token: 'tok_d', headers: { 'x-staff-token': token } });
  assert.equal(res.status, 403);
});

test('04A-1: REQUIRE_STAFF_TOKEN=true rejects header-only staff identity; unsigned headers are rejected in every environment', async () => {
  const strict = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(strict.sqlite, { uid: 'biz_s', username: 'owner_s', token: 'tok_s' });
  seedCashier(strict.sqlite, 'biz_s', 'stf_s', 'cashier');
  const headerOnly = await apiReq(strict.env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_s',
    headers: { 'x-staff-id': 'stf_s' },
  });
  assert.equal(headerOnly.status, 401);
  const roleOnly = await apiReq(strict.env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_s',
    headers: { 'x-staff-role': 'manager' },
  });
  assert.equal(roleOnly.status, 401);

  const loose = createEnv();
  seedAccount(loose.sqlite, { uid: 'biz_l', username: 'owner_l', token: 'tok_l' });
  seedCashier(loose.sqlite, 'biz_l', 'stf_l', 'cashier');
  const legacy = await apiReq(loose.env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_l',
    headers: { 'x-staff-id': 'stf_l' },
  });
  assert.equal(legacy.status, 401, 'header-only staff identity is rejected even when REQUIRE_STAFF_TOKEN is unset');
  assert.equal((legacy.json.error as { code?: string }).code, 'STAFF_TOKEN_REQUIRED');
});

test('04A-1: repeated wrong PINs are rate limited and a correct PIN resets the counter', async () => {
  const { sqlite, env } = createEnv();
  seedAccount(sqlite, { uid: 'biz_r', username: 'owner_r', token: 'tok_r' });
  seedCashier(sqlite, 'biz_r', 'stf_r', 'cashier');
  for (let i = 0; i < 3; i += 1) assert.equal((await verifyPin(env, 'tok_r', '0000')).status, 401);
  assert.equal((await verifyPin(env, 'tok_r', PIN)).status, 200);
  for (let i = 0; i < 10; i += 1) assert.equal((await verifyPin(env, 'tok_r', '0000')).status, 401);
  const locked = await verifyPin(env, 'tok_r', PIN);
  assert.equal(locked.status, 429, 'locked even for the right PIN after 10 failures');
  assert.equal(locked.json.staff_token, undefined);
});

test('04A-2: owner counter can lock to a cashier (no PIN) but never receives a manager token', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, { uid: 'biz_k', username: 'owner_k', token: 'tok_k' });
  seedAccount(sqlite, { uid: 'biz_k2', username: 'owner_k2', token: 'tok_k2' });
  seedCashier(sqlite, 'biz_k', 'stf_k_cash', 'cashier');
  seedCashier(sqlite, 'biz_k', 'stf_k_mgr', 'manager');
  seedCashier(sqlite, 'biz_k2', 'stf_other', 'cashier');
  const lock = (token: string, staffId: string, headers: Record<string, string> = {}) =>
    apiReq(env, { method: 'POST', path: '/api/business/staff/lock-to', token, headers, body: { staff_id: staffId } });

  const ok = await lock('tok_k', 'stf_k_cash');
  assert.equal(ok.status, 200);
  assert.match(String(ok.json.staff_token), /^stf1\./);
  const usable = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_k',
    headers: { 'x-staff-token': String(ok.json.staff_token) },
  });
  assert.equal(usable.status, 403, 'token resolves to the cashier (no ads permission), not owner');

  assert.equal((await lock('tok_k', 'stf_k_mgr')).status, 403, 'no manager token without a PIN');
  assert.equal((await lock('tok_k', 'stf_other')).status, 404, "another business's staff");
  assert.equal((await lock('tok_k', 'stf_k_cash', { 'x-staff-id': 'stf_k_cash' })).status, 403, 'already staff');
  assert.equal((await lock('tok_k', 'stf_k_cash', { 'x-staff-token': String(ok.json.staff_token) })).status, 403);
  assert.equal((await apiReq(env, { method: 'POST', path: '/api/business/staff/lock-to', body: { staff_id: 'x' } })).status, 401);
});

test('04A-2: a rejected staff token reports a STAFF_TOKEN_* code the till can tell apart from a signed-out session', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, { uid: 'biz_c', username: 'owner_c', token: 'tok_c' });
  const res = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_c',
    headers: { 'x-staff-token': 'stf1.e30.AAAA' },
  });
  assert.equal(res.status, 401);
  assert.equal((res.json.error as { code?: string }).code, 'STAFF_TOKEN_INVALID');
  const headerOnly = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_c',
    headers: { 'x-staff-id': 'stf_x' },
  });
  assert.equal((headerOnly.json.error as { code?: string }).code, 'STAFF_TOKEN_REQUIRED');
});


test('04B: unsigned staff identity and role headers are rejected regardless of environment flag', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'false' });
  seedAccount(sqlite, { uid: 'biz_legacy', username: 'legacy_owner', token: 'tok_legacy' });

  const forgedHeaderSets: Array<Record<string, string>> = [
    { 'x-staff-id': 'stf_forged' },
    { 'x-staff-role': 'owner' },
    { 'x-staff-id': 'stf_forged', 'x-staff-role': 'owner' },
  ];
  for (const headers of forgedHeaderSets) {
    const response = await apiReq(env, {
      method: 'GET',
      path: '/api/v2/ads/rules',
      token: 'tok_legacy',
      headers,
    });
    assert.equal(response.status, 401);
    assert.equal((response.json.error as { code?: string }).code, 'STAFF_TOKEN_REQUIRED');
  }
});
