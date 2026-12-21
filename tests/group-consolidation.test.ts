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

const CONS_UID = 'biz_consol';
const CONS_TOKEN = 'tok_consol_owner';
const CONS_PATH = '/api/v2/business/group/consolidation';

test('consolidation is off by default and only the account owner can change it', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: CONS_UID, username: 'consol', token: CONS_TOKEN, branches: ['br_1'] });
  sqlite.prepare("INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at) VALUES ('owner', 'group.consolidation_manage', '2026-06-15T10:00:00.000Z')").run();
  seedScopedStaff(sqlite, { businessId: CONS_UID, staffId: 'stf_consol_cashier', name: 'Cashier', role: 'cashier', scopeType: 'business', scopeId: CONS_UID });

  const initial = await reqJson(env, { method: 'GET', path: CONS_PATH, token: CONS_TOKEN });
  assert.equal(initial.status, 200, JSON.stringify(initial.json));
  assert.equal(initial.json.consolidation_enabled, false);

  const staffTry = await reqJson(env, { method: 'POST', path: CONS_PATH, token: CONS_TOKEN, staffId: 'stf_consol_cashier', body: { enabled: true } });
  assert.equal(staffTry.status, 403, JSON.stringify(staffTry.json));
  const staffRead = await reqJson(env, { method: 'GET', path: CONS_PATH, token: CONS_TOKEN, staffId: 'stf_consol_cashier' });
  assert.equal(staffRead.status, 403);

  const bad = await reqJson(env, { method: 'POST', path: CONS_PATH, token: CONS_TOKEN, body: { enabled: 'yes' } });
  assert.equal(bad.status, 400);

  const on = await reqJson(env, { method: 'POST', path: CONS_PATH, token: CONS_TOKEN, body: { enabled: true } });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  const afterOn = await reqJson(env, { method: 'GET', path: CONS_PATH, token: CONS_TOKEN });
  assert.equal(afterOn.json.consolidation_enabled, true);

  const audit = sqlite
    .prepare("SELECT COUNT(*) AS n FROM business_group_settings WHERE business_id = ? AND consolidation_enabled = 1")
    .get(CONS_UID) as { n: number };
  assert.equal(audit.n, 1);

  const off = await reqJson(env, { method: 'POST', path: CONS_PATH, token: CONS_TOKEN, body: { enabled: false } });
  assert.equal(off.status, 200);
  const afterOff = await reqJson(env, { method: 'GET', path: CONS_PATH, token: CONS_TOKEN });
  assert.equal(afterOff.json.consolidation_enabled, false);
});
