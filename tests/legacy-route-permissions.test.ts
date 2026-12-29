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
    role: 'cashier' | 'manager' | 'accountant' | 'auditor' | 'hr_manager';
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

const LP_UID = 'biz_legacyperm';
const LP_TOKEN = 'tok_legacyperm_owner';

function setup() {
  const ctx = createTestEnv();
  seedBusiness(ctx.sqlite, { uid: LP_UID, username: 'legacyperm', token: LP_TOKEN, branches: ['br_1'] });
  seedScopedStaff(ctx.sqlite, { businessId: LP_UID, staffId: 'stf_lp_cashier', name: 'Cashier', role: 'cashier', scopeType: 'business', scopeId: LP_UID });
  return ctx;
}

test('effective permissions: owner holds the enforced keys, cashier does not', async () => {
  const { env } = setup();
  const owner = await reqJson(env, { method: 'GET', path: '/api/v2/business/me/permissions', token: LP_TOKEN });
  assert.equal(owner.status, 200, JSON.stringify(owner.json));
  const ownerKeys = owner.json.permissions as string[];
  for (const k of ['settings.api_credentials', 'settings.subscription', 'till.variance_view', 'group.consolidation_manage', 'staff.manage']) {
    assert.ok(ownerKeys.includes(k), `owner should hold ${k}`);
  }
  const cashier = await reqJson(env, { method: 'GET', path: '/api/v2/business/me/permissions', token: LP_TOKEN, staffId: 'stf_lp_cashier' });
  assert.equal(cashier.status, 200, JSON.stringify(cashier.json));
  for (const k of ['migration.read', 'migration.write', 'admin.catalog']) {
    assert.equal(ownerKeys.includes(k), false, `business owner must not hold platform permission ${k}`);
  }
  assert.equal(ownerKeys.includes('settings.subscription'), true, 'business owner retains web subscription checkout');
  const cashierKeys = cashier.json.permissions as string[];
  assert.ok(cashierKeys.includes('sales.create'));
  for (const k of ['settings.api_credentials', 'settings.subscription', 'staff.manage', 'till.variance_view']) {
    assert.equal(cashierKeys.includes(k), false, `cashier must not hold ${k}`);
  }
});

const SENSITIVE: Array<['GET' | 'POST', string, Record<string, unknown> | undefined]> = [
  ['GET', '/api/business/mpesa/config', undefined],
  ['GET', '/api/business/card/config', undefined],
  ['GET', '/api/business/etims/config', undefined],
  ['POST', '/api/business/pos/key', {}],
  ['POST', '/api/business/staff/save', { name: 'X', role: 'cashier' }],
  ['POST', '/api/business/subscription/checkout', { plan_id: 'growth' }],
  ['POST', '/api/business/etims/init-device', {}],
  ['POST', '/api/business/etims/test-connection', {}],
  ['POST', '/api/business/billing/etims-addon', {}],
];

test('the business owner cannot read or execute platform migration operations', async () => {
  const { env } = setup();
  const status = await reqJson(env, { method: 'GET', path: '/api/v2/migration/status', token: LP_TOKEN });
  assert.equal(status.status, 403, `migration status must be platform-only: ${JSON.stringify(status.json)}`);
  const backfill = await reqJson(env, { method: 'POST', path: '/api/v2/migration/backfill', token: LP_TOKEN, body: {} });
  assert.equal(backfill.status, 403, `migration backfill must be platform-only: ${JSON.stringify(backfill.json)}`);
});

test('tenant staff roles do not receive platform migration permissions', async () => {
  const { env, sqlite } = setup();
  seedScopedStaff(sqlite, { businessId: LP_UID, staffId: 'stf_lp_manager', name: 'Manager', role: 'manager', scopeType: 'business', scopeId: LP_UID });
  seedScopedStaff(sqlite, { businessId: LP_UID, staffId: 'stf_lp_accountant', name: 'Accountant', role: 'accountant', scopeType: 'business', scopeId: LP_UID });
  seedScopedStaff(sqlite, { businessId: LP_UID, staffId: 'stf_lp_auditor', name: 'Auditor', role: 'auditor', scopeType: 'business', scopeId: LP_UID });
  for (const staffId of ['stf_lp_manager', 'stf_lp_accountant', 'stf_lp_auditor']) {
    const result = await reqJson(env, { method: 'GET', path: '/api/v2/business/me/permissions', token: LP_TOKEN, staffId });
    assert.equal(result.status, 200, JSON.stringify(result.json));
    const keys = result.json.permissions as string[];
    for (const key of ['migration.read', 'migration.write', 'settings.subscription', 'admin.catalog']) {
      assert.equal(keys.includes(key), false, `${staffId} must not hold ${key}`);
    }
  }
  const leaked = sqlite.prepare(
    "SELECT role_id, permission_key FROM role_permissions WHERE role_id <> 'admin' AND permission_key IN ('migration.read', 'migration.write')"
  ).all();
  assert.deepEqual(leaked, []);
});

test('a cashier is refused the sensitive legacy routes', async () => {
  const { env } = setup();
  for (const [method, path, body] of SENSITIVE) {
    const res = await reqJson(env, { method, path, token: LP_TOKEN, staffId: 'stf_lp_cashier', body });
    assert.equal(res.status, 403, `${method} ${path} should be 403 for a cashier, got ${res.status}: ${JSON.stringify(res.json)}`);
  }
});

test('the owner is not refused the sensitive legacy routes by the permission gate', async () => {
  const { env } = setup();
  for (const [method, path, body] of SENSITIVE) {
    const res = await reqJson(env, { method, path, token: LP_TOKEN, body });
    const code = (res.json as { error?: { code?: string } | string }).error;
    const isPermissionRefusal = res.status === 403 && JSON.stringify(code ?? '').includes('PERMISSION');
    assert.equal(isPermissionRefusal, false, `${method} ${path} refused the owner: ${JSON.stringify(res.json)}`);
  }
});


const ACCOUNT_SECURITY: Array<['GET' | 'POST', string, Record<string, unknown> | undefined]> = [
  ['POST', '/api/change-password', { current_password: 'wrong', new_password: 'new-password-123' }],
  ['POST', '/api/username', { new_username: 'changed_owner_name' }],
  ['POST', '/api/profile/settings', { msg_visible: false }],
  ['GET', '/api/sessions', undefined],
  ['POST', '/api/sessions/revoke', { id: 'other-session' }],
  ['POST', '/api/account/delete', { password: 'wrong' }],
  ['POST', '/api/vault/envelope', {}],
  ['POST', '/api/vault/disable', { confirm: 'DISABLE' }],
  ['POST', '/api/vault/pull', {}],
  ['POST', '/api/vault/push', { vault_ciphertext: 'ciphertext', expected_version: 0 }],
  ['GET', '/api/vault/files', undefined],
];

test('business staff cannot access owner account security, device, deletion or E2EE endpoints', async () => {
  const { env, sqlite } = setup();
  seedScopedStaff(sqlite, { businessId: LP_UID, staffId: 'stf_lp_manager', name: 'Manager', role: 'manager', scopeType: 'business', scopeId: LP_UID });
  for (const staffId of ['stf_lp_cashier', 'stf_lp_manager']) {
    for (const [method, path, body] of ACCOUNT_SECURITY) {
      const res = await reqJson(env, { method, path, token: LP_TOKEN, staffId, body });
      assert.equal(
        res.status,
        403,
        `${staffId} must be denied ${method} ${path}, got ${res.status}: ${JSON.stringify(res.json)}`
      );
      assert.ok(
        JSON.stringify(res.json).includes('ACCOUNT_OWNER_REQUIRED') ||
          JSON.stringify(res.json).includes('account owner') ||
          JSON.stringify(res.json).includes('business owner'),
        `${method} ${path} should explain the owner-only restriction: ${JSON.stringify(res.json)}`
      );
    }
  }
});

test('branch-scoped role permissions are returned for accessible UI workspaces', async () => {
  const { env, sqlite } = setup();
  seedScopedStaff(sqlite, {
    businessId: LP_UID,
    staffId: 'stf_lp_branch_manager',
    name: 'Branch Manager',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_1',
  });
  const result = await reqJson(env, {
    method: 'GET',
    path: '/api/v2/business/me/permissions',
    token: LP_TOKEN,
    staffId: 'stf_lp_branch_manager',
  });
  assert.equal(result.status, 200, JSON.stringify(result.json));
  const keys = result.json.permissions as string[];
  assert.ok(keys.includes('reports.view'), 'branch-scoped manager should see reporting workspace');
  assert.ok(keys.includes('purchases.create'), 'branch-scoped manager should see purchasing workspace');
  assert.equal(keys.includes('staff.manage'), false, 'legacy manager must not receive employee administration');
  assert.equal(keys.includes('branches.manage'), true, 'legacy manager retains operational branch/profile workflows; structural branch creation is route-gated');
});

test('ERP journal, asset and depreciation writes need ledger.post', async () => {
  const { env, sqlite } = setup();
  seedScopedStaff(sqlite, { businessId: LP_UID, staffId: 'stf_lp_auditor', name: 'Auditor', role: 'auditor', scopeType: 'business', scopeId: LP_UID });
  seedScopedStaff(sqlite, { businessId: LP_UID, staffId: 'stf_lp_accountant', name: 'Accountant', role: 'accountant', scopeType: 'business', scopeId: LP_UID });
  const writes = ['/api/business/erp/manual-journal', '/api/business/erp/assets', '/api/business/erp/depreciate'];
  const refused = (res: { status: number; json: Record<string, unknown> }) =>
    res.status === 403 && JSON.stringify(res.json).includes('PERMISSION');

  for (const path of writes) {
    for (const staffId of ['stf_lp_cashier', 'stf_lp_auditor']) {
      const res = await reqJson(env, { method: 'POST', path, token: LP_TOKEN, staffId, body: {} });
      assert.equal(res.status, 403, `${staffId} ${path}: ${JSON.stringify(res.json)}`);
    }
    for (const staffId of ['stf_lp_accountant', undefined]) {
      const res = await reqJson(env, { method: 'POST', path, token: LP_TOKEN, staffId, body: {} });
      assert.equal(refused(res), false, `${staffId ?? 'owner'} ${path}: ${JSON.stringify(res.json)}`);
    }
  }
});

test('shop profile saves need branches.manage for signed-in staff; the owner is unaffected', async () => {
  const { env, sqlite } = setup();
  seedScopedStaff(sqlite, { businessId: LP_UID, staffId: 'stf_lp_manager', name: 'Manager', role: 'manager', scopeType: 'business', scopeId: LP_UID });
  seedScopedStaff(sqlite, { businessId: LP_UID, staffId: 'stf_lp_accountant', name: 'Accountant', role: 'accountant', scopeType: 'business', scopeId: LP_UID });
  const path = '/api/profile/settings';
  const save = (staffId: string | undefined, body: Record<string, unknown>) =>
    reqJson(env, { method: 'POST', path, token: LP_TOKEN, staffId, body });
  const profile = () => (sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get(LP_UID) as { vendor_profile: string | null }).vendor_profile;

  const before = profile();
  for (const staffId of ['stf_lp_cashier', 'stf_lp_accountant']) {
    for (const body of [{ vendor_profile: { shop_name: 'Changed by staff' } }, { vendor_profile: null }, { enable_vendor: true }]) {
      const res = await save(staffId, body);
      assert.equal(res.status, 403, `${staffId} ${JSON.stringify(body)}: ${JSON.stringify(res.json)}`);
    }
  }
  assert.equal(profile(), before);
  assert.equal((await save('stf_lp_cashier', { msg_visible: true })).status, 403, 'cashiers cannot change account visibility');
  assert.equal((await save(undefined, { msg_visible: true })).status, 200, 'the owner can change account visibility');

  for (const staffId of ['stf_lp_manager', undefined]) {
    const res = await save(staffId, { vendor_profile: { ...JSON.parse(before || '{}'), shop_name: 'Renamed shop', county: 'Nairobi', town: 'Westlands', exact_location: 'Synthetic test street' } });
    assert.equal(res.status, 200, `${staffId ?? 'owner'}: ${JSON.stringify(res.json)}`);
  }
});

test('already listed products are renumbered on load and old till codes still match', async () => {
  const { env, sqlite } = setup();
  const profile = { shop_name: 'Synthetic Salon', county: 'Nairobi', town: 'Westlands', exact_location: 'Test street', business_type: 'Services' };
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?').run(JSON.stringify(profile), LP_UID);
  const sku = (id: string, name: string, sku_code: string) => ({ id, name, sku_code, category: 'Services', unit: 'session', cost_price: 0, sell_price: 100, units_remaining: 5, published: false });
  sqlite
    .prepare('INSERT OR REPLACE INTO vendor_states (uid, payload, updated) VALUES (?, ?, ?)')
    .run(LP_UID, JSON.stringify({ skus: [sku('p2', 'Braids', 'SKU-002'), sku('p1', 'Wash', 'SKU-001')] }), 'v1');

  const get = () => reqJson(env, { method: 'GET', path: '/api/business/state', token: LP_TOKEN });
  const codes = (json: unknown) => (json as { skus: { sku_code: string }[] }).skus.map((s) => s.sku_code);
  const first = await get();
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.deepEqual(codes(first.json), ['SRV-002', 'SRV-001']);
  assert.deepEqual(codes((await get()).json), ['SRV-002', 'SRV-001']);

  const added = await reqJson(env, {
    method: 'POST', path: '/api/business/skus/bulk', token: LP_TOKEN,
    body: { upserts: [{ name: 'Beard Fade', category: 'Services', unit: 'session', sell_price: 200, sku_code: '' }, { id: 'p1', name: 'Wash', category: 'Services', unit: 'session', sell_price: 100, sku_code: 'SKU-001' }] },
  });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  const after = codes(added.json);
  assert.equal(new Set(after).size, 3);
  assert.ok(after.every((c) => /^SRV-\d{3}$/.test(c)), after.join(','));
});

test('renumbering also updates the normalised product table', async () => {
  const { env, sqlite } = setup();
  const profile = { shop_name: 'Synthetic Salon', county: 'Nairobi', town: 'Westlands', exact_location: 'Test street', business_type: 'Services' };
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?').run(JSON.stringify(profile), LP_UID);
  sqlite
    .prepare("INSERT INTO vendor_skus (business_id, id, sku_code, name, category, unit, updated_at) VALUES (?, 'p1', 'SKU-001', 'Wash', 'Services', 'session', ?)")
    .run(LP_UID, new Date().toISOString());
  sqlite
    .prepare('INSERT OR REPLACE INTO vendor_states (uid, payload, updated) VALUES (?, ?, ?)')
    .run(LP_UID, JSON.stringify({ skus: [{ id: 'p1', name: 'Wash', sku_code: 'SKU-001', category: 'Services', unit: 'session' }] }), 'v1');
  assert.equal((await reqJson(env, { method: 'GET', path: '/api/business/state', token: LP_TOKEN })).status, 200);
  const row = sqlite.prepare("SELECT sku_code FROM vendor_skus WHERE business_id = ? AND id = 'p1'").get(LP_UID) as { sku_code: string };
  assert.equal(row.sku_code, 'SRV-001');
});
