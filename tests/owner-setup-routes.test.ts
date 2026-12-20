import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

// Owner first-time setup: GET status, POST sets the owner's company password once, then company login works.

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: 'test-company-login-jwt',
    R2_SIGNING_SECRET: 'test-company-login-r2',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, uid: string, token: string) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vendorProfile = JSON.stringify({
    shop_name: `${uid} Shop`, county: 'Nairobi', town: 'Westlands', business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered', branch_ids: ['main'],
  });
  sqlite
    .prepare(
      `INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts)
       VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(uid, uid, vendorProfile, `${uid}@example.com`, nowIso, nowSec);
  sqlite
    .prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`)
    .run(sha256Hex(token), `sess_${uid}`, uid, nowSec + 86_400, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(uid, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [], subscription_tier: 'enterprise', subscription_billing: 'monthly', subscription_paid_until: new Date(Date.now() + 90 * 86_400_000).toISOString() }), nowIso);
  sqlite
    .prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(`org_${uid}`, uid, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`)
    .run(`ent_${uid}`, `org_${uid}`, uid, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`)
    .run(uid, uid, `org_${uid}`, `ent_${uid}`, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`)
    .run(uid, `ent_${uid}`, nowIso, nowIso);
}

function seedStaff(sqlite: DatabaseSync, businessId: string, staffId: string, role: string) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(`INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created) VALUES (?, ?, ?, ?, 'salt', 'x', 1, 'active', ?)`)
    .run(staffId, businessId, staffId, role, nowIso);
  sqlite
    .prepare(`INSERT INTO role_assignments (id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at) VALUES (?, ?, ?, 'staff', ?, ?, 'business', ?, 1, ?, ?, ?)`)
    .run(`ra_${businessId}_${staffId}`, businessId, staffId, staffId, role, businessId, businessId, nowIso, nowIso);
}

async function call(env: Parameters<typeof workerApp.fetch>[1], method: 'GET' | 'POST', path: string, token: string, body?: Record<string, unknown>) {
  const req = new Request(`https://company-login.test${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Requested-With': 'maze-web',
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

test('owner first-time setup: status, weak password refused, valid setup issues OWN-ID, second setup refused, company login works', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_o', 'tok_o_owner');
  const before = await call(env, 'GET', '/api/business/owner-setup', 'tok_o_owner');
  assert.equal(before.status, 200);
  assert.equal(before.json.needs_setup, true);

  const weak = await call(env, 'POST', '/api/business/owner-setup', 'tok_o_owner', { password: 'short1' });
  assert.equal(weak.status, 400);
  assert.equal(weak.json.code, 'PASSWORD_TOO_SHORT');
  const stillUnset = await call(env, 'GET', '/api/business/owner-setup', 'tok_o_owner');
  assert.equal(stillUnset.json.needs_setup, true);

  const ownerPassword = 'MazeOwner2026';
  const setup = await call(env, 'POST', '/api/business/owner-setup', 'tok_o_owner', { password: ownerPassword });
  assert.equal(setup.status, 200);
  const companyId = String(setup.json.company_id);
  assert.match(companyId, /^OWN-[A-Z2-9]{3}$/);
  assert.equal(setup.json.password, undefined, 'the owner password is never echoed back');

  const after = await call(env, 'GET', '/api/business/owner-setup', 'tok_o_owner');
  assert.equal(after.json.needs_setup, false);
  assert.equal(after.json.company_id, companyId);

  const again = await call(env, 'POST', '/api/business/owner-setup', 'tok_o_owner', { password: 'AnotherOwner2026' });
  assert.equal(again.status, 409);
  assert.equal(again.json.code, 'ALREADY_SET');

  const login = await call(env, 'POST', '/api/business/staff/company-login', 'tok_o_owner', { company_id: companyId, password: ownerPassword });
  assert.equal(login.status, 200);
  assert.equal(login.json.role, 'owner');
  const wrong = await call(env, 'POST', '/api/business/staff/company-login', 'tok_o_owner', { company_id: companyId, password: 'WrongOwner2026' });
  assert.equal(wrong.status, 401);
});

test('owner can finish setup from a sign-in-only session; afterwards that session cannot change the password', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_s', 'tok_s_owner');
  sqlite.prepare("UPDATE sessions SET scope = 'signin' WHERE uid = 'biz_s'").run();

  const status = await call(env, 'GET', '/api/business/owner-setup', 'tok_s_owner');
  assert.equal(status.status, 200);
  assert.equal(status.json.needs_setup, true);

  const setup = await call(env, 'POST', '/api/business/owner-setup', 'tok_s_owner', { password: 'MazeOwner2026' });
  assert.equal(setup.status, 200, JSON.stringify(setup.json));
  const companyId = String(setup.json.company_id);

  const afterStatus = await call(env, 'GET', '/api/business/owner-setup', 'tok_s_owner');
  assert.equal(afterStatus.status, 403, 'after setup a sign-in-only session gets no owner data');

  const again = await call(env, 'POST', '/api/business/owner-setup', 'tok_s_owner', { password: 'Hijacked2026' });
  assert.equal(again.status, 403);

  const login = await call(env, 'POST', '/api/business/staff/company-login', 'tok_s_owner', { company_id: companyId, password: 'MazeOwner2026' });
  assert.equal(login.status, 200);
  const scope = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_s'").get() as { scope: string };
  assert.equal(scope.scope, 'full');
});
