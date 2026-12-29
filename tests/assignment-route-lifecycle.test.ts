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

const ASSIGN_PATH = '/api/v2/business/rbac/assignments';
const FUTURE = '2099-01-01T00:00:00.000Z';

// The migrated test catalogue only has the legacy roles and none of them carries a duty-conflict pair.
// These fixtures add roles whose keys conflict, so the write-path refusal can be exercised. They are test data only.
function addConflictFixtures(sqlite: DatabaseSync) {
  const nowIso = '2026-06-15T10:00:00.000Z';
  const roles: Array<[string, string[]]> = [
    ['test_po', ['purchase.po_create']],
    ['test_recv', ['stock.receive_goods']],
  ];
  for (const [id, keys] of roles) {
    sqlite
      .prepare('INSERT INTO roles (id, business_id, code, name, description, is_system, created_at) VALUES (?, NULL, ?, ?, NULL, 0, ?)')
      .run(id, id, id, nowIso);
    for (const k of keys) {
      sqlite.prepare('INSERT INTO role_permissions (role_id, permission_key, created_at) VALUES (?, ?, ?)').run(id, k, nowIso);
    }
  }
  // Owner fixture: the owner also holds a key that conflicts with purchase.po_create.
  sqlite.prepare('INSERT INTO role_permissions (role_id, permission_key, created_at) VALUES (?, ?, ?)').run('owner', 'stock.receive_goods', nowIso);
}

function setupTenant() {
  const ctx = createTestEnv();
  seedBusiness(ctx.sqlite, { uid: 'biz_life_a', username: 'life_a', token: 'tok_life_a', branches: ['main', 'br_west'] });
  seedBusiness(ctx.sqlite, { uid: 'biz_life_b', username: 'life_b', token: 'tok_life_b', branches: ['main'] });
  seedScopedStaff(ctx.sqlite, {
    businessId: 'biz_life_a',
    staffId: 'stf_life_hr',
    name: 'Life HR',
    role: 'hr_manager',
    scopeType: 'business',
    scopeId: 'biz_life_a',
  });
  seedScopedStaff(ctx.sqlite, {
    businessId: 'biz_life_b',
    staffId: 'stf_life_b_mgr',
    name: 'Life B Mgr',
    role: 'hr_manager',
    scopeType: 'business',
    scopeId: 'biz_life_b',
  });
  addConflictFixtures(ctx.sqlite);
  return ctx;
}

function assign(
  env: Parameters<typeof workerApp.fetch>[1],
  body: Record<string, unknown>,
  token = 'tok_life_a',
  staffId = 'stf_life_hr'
) {
  return reqJson(env, { method: 'POST', path: ASSIGN_PATH, token, staffId, body });
}

// These cases are about lifecycle and duty conflicts, so the owner (who may assign any role) performs them.
// Clearance limits are covered in role-clearance.test.ts.
function assignAsOwner(env: Parameters<typeof workerApp.fetch>[1], body: Record<string, unknown>) {
  return assign(env, body, 'tok_life_a', '');
}

test('existing assignments keep working: legacy rows default to active with no window', () => {
  const { sqlite } = setupTenant();
  const row = sqlite
    .prepare('SELECT active, status, starts_at, expires_at FROM role_assignments WHERE id = ?')
    .get('ra_biz_life_a_stf_life_hr') as { active: number; status: string; starts_at: string | null; expires_at: string | null };
  assert.equal(row.active, 1);
  assert.equal(row.status, 'active');
  assert.equal(row.starts_at, null);
  assert.equal(row.expires_at, null);
});

test('a future-dated assignment is saved with its start, and the creation is audited for this business', async () => {
  const { sqlite, env } = setupTenant();
  const res = await assignAsOwner(env, {
    subject_uid: 'usr_future', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west', starts_at: FUTURE,
  });
  assert.equal(res.status, 200);
  const row = sqlite
    .prepare('SELECT status, starts_at, active FROM role_assignments WHERE subject_uid = ? AND role_id = ?')
    .get('usr_future', 'auditor') as { status: string; starts_at: string; active: number };
  assert.equal(row.status, 'active');
  assert.equal(row.starts_at, FUTURE);
  assert.equal(row.active, 1);
  const ev = sqlite
    .prepare('SELECT business_id, event_type, to_status, actor_uid FROM role_assignment_events WHERE subject_uid = ?')
    .all('usr_future') as Array<{ business_id: string; event_type: string; to_status: string; actor_uid: string }>;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].business_id, 'biz_life_a');
  assert.equal(ev[0].event_type, 'created');
  assert.equal(ev[0].to_status, 'active');
});

test('suspending an assignment stops it, and each transition is audited', async () => {
  const { sqlite, env } = setupTenant();
  const base = { subject_uid: 'usr_susp', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west' };
  assert.equal((await assignAsOwner(env, base)).status, 200);
  assert.equal((await assignAsOwner(env, { ...base, status: 'suspended' })).status, 200);
  const row = sqlite.prepare("SELECT active, status FROM role_assignments WHERE subject_uid = 'usr_susp'").get() as { active: number; status: string };
  assert.equal(row.active, 0);
  assert.equal(row.status, 'suspended');
  const types = (sqlite
    .prepare("SELECT event_type FROM role_assignment_events WHERE subject_uid = 'usr_susp' ORDER BY created_at, rowid")
    .all() as Array<{ event_type: string }>).map((e) => e.event_type);
  assert.deepEqual(types, ['created', 'suspended']);
});

test('invalid lifecycle input is rejected before anything is written', async () => {
  const { sqlite, env } = setupTenant();
  const base = { subject_uid: 'usr_bad', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west' };
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ ...base, status: 'paused' }, 'INVALID_STATUS'],
    [{ ...base, starts_at: 'not-a-date' }, 'INVALID_DATE'],
    [{ ...base, starts_at: FUTURE, expires_at: '2098-01-01T00:00:00.000Z' }, 'INVALID_WINDOW'],
    [{ ...base, active: false, status: 'active' }, 'CONFLICTING_STATUS'],
  ];
  for (const [body, code] of cases) {
    const res = await assignAsOwner(env, body);
    assert.equal(res.status, 400, code);
  }
  const count = sqlite.prepare("SELECT COUNT(*) AS n FROM role_assignments WHERE subject_uid = 'usr_bad'").get() as { n: number };
  assert.equal(count.n, 0);
});

test('a duty conflict is refused for a non-owner in the same scope', async () => {
  const { env } = setupTenant();
  const base = { subject_uid: 'usr_conf', subject_type: 'user', scope_type: 'branch', scope_id: 'br_west' };
  assert.equal((await assignAsOwner(env, { ...base, role_id: 'test_po' })).status, 200);
  assert.equal((await assignAsOwner(env, { ...base, role_id: 'test_recv' })).status, 409);
});

test('a duty conflict involving the owner is refused', async () => {
  const { env } = setupTenant();
  const base = { subject_uid: 'usr_owner_conf', subject_type: 'user', scope_type: 'business', scope_id: 'biz_life_a' };
  assert.equal((await assignAsOwner(env, { ...base, role_id: 'test_po' })).status, 200);
  const res = await assignAsOwner(env, { ...base, role_id: 'owner' });
  assert.equal(res.status, 409);
});

test('a conflict in another business does not refuse this business', async () => {
  const { env } = setupTenant();
  const b = await assign(env, {
    subject_uid: 'usr_shared', subject_type: 'user', role_id: 'test_po', scope_type: 'business', scope_id: 'biz_life_b',
  }, 'tok_life_b', '');
  assert.equal(b.status, 200);
  const a = await assignAsOwner(env, {
    subject_uid: 'usr_shared', subject_type: 'user', role_id: 'test_recv', scope_type: 'business', scope_id: 'biz_life_a',
  });
  assert.equal(a.status, 200);
});

test('an expired assignment does not count against a new one', async () => {
  const { env } = setupTenant();
  const base = { subject_uid: 'usr_exp', subject_type: 'user', scope_type: 'branch', scope_id: 'br_west' };
  assert.equal((await assignAsOwner(env, { ...base, role_id: 'test_po', expires_at: '2020-01-01T00:00:00.000Z' })).status, 200);
  assert.equal((await assignAsOwner(env, { ...base, role_id: 'test_recv' })).status, 200);
});

test('an expired staff role stops working on the next request, with no cleanup job', async () => {
  const { sqlite, env } = setupTenant();
  const ok = await assign(env, { subject_uid: 'usr_chk1', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west' });
  assert.equal(ok.status, 200);
  sqlite.prepare("UPDATE role_assignments SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = 'ra_biz_life_a_stf_life_hr'").run();
  const res = await assign(env, { subject_uid: 'usr_chk2', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west' });
  assert.equal(res.status, 403);
});

test('a suspended staff role grants nothing on the next request', async () => {
  const { sqlite, env } = setupTenant();
  sqlite.prepare("UPDATE role_assignments SET status = 'suspended', active = 0 WHERE id = 'ra_biz_life_a_stf_life_hr'").run();
  const res = await assign(env, { subject_uid: 'usr_chk3', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west' });
  assert.equal(res.status, 403);
});

test('a future-dated staff role grants nothing before its start', async () => {
  const { sqlite, env } = setupTenant();
  sqlite.prepare("UPDATE role_assignments SET starts_at = '2099-01-01T00:00:00.000Z' WHERE id = 'ra_biz_life_a_stf_life_hr'").run();
  const res = await assign(env, { subject_uid: 'usr_chk4', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west' });
  assert.equal(res.status, 403);
});


test('HR cannot assign the IT administrator role', async () => {
  const { env } = setupTenant();
  const res = await assign(env, {
    subject_uid: 'usr_it_admin',
    subject_type: 'user',
    role_id: 'it_admin',
    scope_type: 'business',
    scope_id: 'biz_life_a',
  });
  assert.equal(res.status, 403);
});

test('role assignment idempotency replay still enforces role clearance', async () => {
  const { sqlite, env } = setupTenant();
  const body = {
    subject_uid: 'usr_manager_replay',
    subject_type: 'user',
    role_id: 'manager',
    scope_type: 'business',
    scope_id: 'biz_life_a',
  };
  const created = await reqJson(env, {
    method: 'POST',
    path: ASSIGN_PATH,
    token: 'tok_life_a',
    body,
    idempotencyKey: 'owner-manager-assignment',
  });
  assert.equal(created.status, 200);

  const replay = await reqJson(env, {
    method: 'POST',
    path: ASSIGN_PATH,
    token: 'tok_life_a',
    staffId: 'stf_life_hr',
    body,
    idempotencyKey: 'owner-manager-assignment',
  });
  assert.equal(replay.status, 403);

  const rows = sqlite
    .prepare('SELECT role_id FROM role_assignments WHERE business_id = ? AND subject_uid = ?')
    .all('biz_life_a', 'usr_manager_replay') as Array<{ role_id: string }>;
  assert.deepEqual(rows.map((row) => row.role_id), ['manager']);
});


test('an assignment ID cannot be rebound to another subject or role', async () => {
  const { sqlite, env } = setupTenant();
  const created = await reqJson(env, {
    method: 'POST',
    path: ASSIGN_PATH,
    token: 'tok_life_a',
    body: {
      id: 'ra_existing_target',
      subject_uid: 'usr_existing_target',
      subject_type: 'user',
      role_id: 'auditor',
      scope_type: 'branch',
      scope_id: 'br_west',
    },
  });
  assert.equal(created.status, 200);

  const rebound = await assign(env, {
    id: 'ra_existing_target',
    subject_uid: 'usr_other_target',
    subject_type: 'user',
    role_id: 'auditor',
    scope_type: 'branch',
    scope_id: 'br_west',
  });
  assert.equal(rebound.status, 404);

  const rows = sqlite
    .prepare('SELECT subject_uid, role_id, scope_id FROM role_assignments WHERE id = ?')
    .get('ra_existing_target') as { subject_uid: string; role_id: string; scope_id: string };
  assert.deepEqual({ ...rows }, {
    subject_uid: 'usr_existing_target',
    role_id: 'auditor',
    scope_id: 'br_west',
  });
});
