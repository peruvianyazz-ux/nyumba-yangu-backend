import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { hashPasswordArgon2id } from '../src/shared/passwordHash.ts';

// Owner company sign-in: the owner proves who they are, sets (or resets) the company password, then signs in.

const ACCOUNT_PASSWORD = 'Account#Horse2026';
const account_password = ACCOUNT_PASSWORD;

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

async function seedBusiness(sqlite: DatabaseSync, uid: string, token: string) {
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
  sqlite.prepare("UPDATE users SET salt = '', iterations = 0, hash = ? WHERE uid = ?").run(await hashPasswordArgon2id(ACCOUNT_PASSWORD), uid);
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

async function call(env: Parameters<typeof workerApp.fetch>[1], method: 'GET' | 'POST', path: string, token: string, body?: Record<string, unknown>, extraHeaders: Record<string, string> = {}) {
  const req = new Request(`https://company-login.test${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Requested-With': 'maze-web',
      Authorization: `Bearer ${token}`,
      ...extraHeaders,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

test('owner first-time setup: status, weak password refused, valid setup issues OWN-ID, no change without proof, company login works', async () => {
  const { sqlite, env } = createEnv();
  await seedBusiness(sqlite, 'biz_o', 'tok_o_owner');
  const before = await call(env, 'GET', '/api/business/owner-setup', 'tok_o_owner');
  assert.equal(before.status, 200);
  assert.equal(before.json.needs_setup, true);

  const weak = await call(env, 'POST', '/api/business/owner-setup', 'tok_o_owner', { password: 'short1', account_password });
  assert.equal(weak.status, 400);
  assert.equal(weak.json.code, 'PASSWORD_TOO_SHORT');
  const stillUnset = await call(env, 'GET', '/api/business/owner-setup', 'tok_o_owner');
  assert.equal(stillUnset.json.needs_setup, true);

  const ownerPassword = 'MazeOwner2026';
  const setup = await call(env, 'POST', '/api/business/owner-setup', 'tok_o_owner', { password: ownerPassword, account_password });
  assert.equal(setup.status, 200);
  const companyId = String(setup.json.company_id);
  assert.match(companyId, /^OWN-[A-Z0-9]{3}$/);
  assert.equal(setup.json.password, undefined, 'the owner password is never echoed back');

  const after = await call(env, 'GET', '/api/business/owner-setup', 'tok_o_owner');
  assert.equal(after.json.needs_setup, false);
  assert.equal(after.json.company_id, companyId);

  const noProof = await call(env, 'POST', '/api/business/owner-setup', 'tok_o_owner', { password: 'AnotherOwner2026' });
  assert.equal(noProof.status, 401);
  assert.equal(noProof.json.code, 'PROOF_REQUIRED');

  const login = await call(env, 'POST', '/api/business/staff/company-login', 'tok_o_owner', { company_id: companyId, password: ownerPassword });
  assert.equal(login.status, 200);
  assert.equal(login.json.role, 'owner');
  const wrong = await call(env, 'POST', '/api/business/staff/company-login', 'tok_o_owner', { company_id: companyId, password: 'WrongOwner2026' });
  assert.equal(wrong.status, 401);
});

test('owner can finish setup from a sign-in-only session; afterwards that session cannot change the password', async () => {
  const { sqlite, env } = createEnv();
  await seedBusiness(sqlite, 'biz_s', 'tok_s_owner');
  sqlite.prepare("UPDATE sessions SET scope = 'signin' WHERE uid = 'biz_s'").run();

  const status = await call(env, 'GET', '/api/business/owner-setup', 'tok_s_owner');
  assert.equal(status.status, 200);
  assert.equal(status.json.needs_setup, true);

  const setup = await call(env, 'POST', '/api/business/owner-setup', 'tok_s_owner', { password: 'MazeOwner2026', account_password });
  assert.equal(setup.status, 200, JSON.stringify(setup.json));
  const companyId = String(setup.json.company_id);

  const afterStatus = await call(env, 'GET', '/api/business/owner-setup', 'tok_s_owner');
  assert.equal(afterStatus.status, 403, 'after setup a sign-in-only session gets no owner data');

  const again = await call(env, 'POST', '/api/business/owner-setup', 'tok_s_owner', { password: 'Hijacked2026' });
  assert.equal(again.status, 401);

  const login = await call(env, 'POST', '/api/business/staff/company-login', 'tok_s_owner', { company_id: companyId, password: 'MazeOwner2026' });
  assert.equal(login.status, 200);
  const scope = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_s'").get() as { scope: string };
  assert.equal(scope.scope, 'full');
});

test('after company sign-in the computer is unusable without that person\'s staff token', async () => {
  const { sqlite, env } = createEnv();
  await seedBusiness(sqlite, 'biz_t', 'tok_t');
  sqlite.prepare("UPDATE sessions SET scope = 'signin' WHERE uid = 'biz_t'").run();
  const setup = await call(env, 'POST', '/api/business/owner-setup', 'tok_t', { password: 'MazeOwner2026', account_password });
  const login = await call(env, 'POST', '/api/business/staff/company-login', 'tok_t', { company_id: String(setup.json.company_id), password: 'MazeOwner2026' });
  const staff = { 'x-staff-token': String(login.json.staff_token) };

  const bareSession = await call(env, 'GET', '/api/session', 'tok_t');
  assert.equal(bareSession.json.signin_only, true);
  const bareSettings = await call(env, 'GET', '/api/business/security-settings', 'tok_t');
  assert.equal(bareSettings.status, 403);
  assert.equal(bareSettings.json.code, 'SIGNIN_REQUIRED');

  const session = await call(env, 'GET', '/api/session', 'tok_t', undefined, staff);
  assert.notEqual(session.json.signin_only, true);
  assert.equal((await call(env, 'GET', '/api/business/security-settings', 'tok_t', undefined, staff)).status, 200);
});

test('owner who lost their ID resets it with an emailed code; the ID is kept and the old password stops working', async () => {
  const { sqlite, env } = createEnv();
  await seedBusiness(sqlite, 'biz_r', 'tok_r');
  const first = await call(env, 'POST', '/api/business/owner-setup', 'tok_r', { password: 'MazeOwner2026', account_password });
  const companyId = String(first.json.company_id);
  sqlite.prepare("UPDATE sessions SET scope = 'signin' WHERE uid = 'biz_r'").run();

  const mail = { ...(env as object), RESEND_API_KEY: 'test-key' } as typeof env;
  const realFetch = globalThis.fetch;
  let sent = '';
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sent = String(init?.body);
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const asked = await call(mail, 'POST', '/api/business/owner-setup/code', 'tok_r', {});
    assert.equal(asked.json.method, 'email', JSON.stringify(asked.json));
    const codeMatch = /\b(\d{6})\b/.exec(sent);
    assert.ok(codeMatch, 'email payload should contain the six-digit owner reset code');
    const code = codeMatch[1];

    // The account password alone is not enough once email is available.
    const noCode = await call(mail, 'POST', '/api/business/owner-setup', 'tok_r', { password: 'NewOwner2026x', account_password });
    assert.equal(noCode.status, 400);

    const reset = await call(mail, 'POST', '/api/business/owner-setup', 'tok_r', { password: 'NewOwner2026x', code });
    assert.equal(reset.status, 200, JSON.stringify(reset.json));
    assert.equal(reset.json.company_id, companyId);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal((await call(env, 'POST', '/api/business/staff/company-login', 'tok_r', { company_id: companyId, password: 'MazeOwner2026' })).status, 401);
  assert.equal((await call(env, 'POST', '/api/business/staff/company-login', 'tok_r', { company_id: companyId, password: 'NewOwner2026x' })).status, 200);
});


test('Dev owner first-time setup uses account-password proof instead of placeholder-email OTP', async () => {
  const { sqlite, env } = createEnv();
  await seedBusiness(sqlite, 'test_dev_1', 'tok_dev_owner');
  sqlite.prepare("UPDATE users SET email = 'dev@test.maze.local', email_verified = 1 WHERE uid = 'test_dev_1'").run();

  const mail = { ...(env as object), RESEND_API_KEY: 'test-key' } as typeof env;
  const realFetch = globalThis.fetch;
  let sendCount = 0;
  globalThis.fetch = (async () => {
    sendCount += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const asked = await call(mail, 'POST', '/api/business/owner-setup/code', 'tok_dev_owner', {});
    assert.equal(asked.status, 200);
    assert.equal(asked.json.method, 'password');
    assert.equal(asked.json.email, undefined);
    assert.equal(sendCount, 0, 'Dev placeholder email must never receive an OTP attempt');

    const setup = await call(mail, 'POST', '/api/business/owner-setup', 'tok_dev_owner', {
      password: 'MazeOwner2026',
      account_password,
    });
    assert.equal(setup.status, 200, JSON.stringify(setup.json));
    assert.match(String(setup.json.company_id), /^OWN-[A-Z0-9]{3}$/);
    assert.equal(sendCount, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});
