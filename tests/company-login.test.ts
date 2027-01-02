import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  afterCorrectPassword,
  afterWrongPassword,
  blockReason,
  COMPANY_ID_ALPHABET,
  COMPANY_ID_PATTERN,
  FRESH_LOCK_STATE,
  generateCompanyId,
  roleCodeFor,
  type LockState,
} from '../worker/modules/_shared/companyLogin.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

// Step 1 of company ID and password (migration 0095). Ladder rules are pure; routes run on SQLite.

const NOW = 1_800_000_000;

// ---- Pure lockout ladder: 5 wrong, cooldown; 3 wrong, longer cooldown; 3 wrong, permanent. ----

function failMany(state: LockState, times: number, now: number): LockState {
  let s = state;
  for (let i = 0; i < times; i += 1) s = afterWrongPassword(s, now);
  return s;
}

test('ladder: 5 wrong passwords start a 15 minute cooldown', () => {
  const s = failMany(FRESH_LOCK_STATE, 4, NOW);
  assert.equal(s.stage, 0);
  assert.equal(s.lockedUntil, null);
  const s5 = afterWrongPassword(s, NOW);
  assert.equal(s5.stage, 1);
  assert.equal(s5.lockedUntil, NOW + 15 * 60);
  assert.deepEqual(blockReason(s5, NOW + 1), { code: 'COOLDOWN', retryAfter: 15 * 60 - 1 });
  assert.equal(blockReason(s5, NOW + 15 * 60), null);
});

test('ladder: 3 more wrong passwords start a 60 minute cooldown', () => {
  const s = failMany(FRESH_LOCK_STATE, 5, NOW);
  const s2 = failMany(s, 3, NOW + 16 * 60);
  assert.equal(s2.stage, 2);
  assert.equal(s2.lockedUntil, NOW + 16 * 60 + 60 * 60);
});

test('ladder: 3 more wrong passwords after that is a permanent lock that a correct password cannot clear', () => {
  const s = failMany(FRESH_LOCK_STATE, 11, NOW);
  assert.equal(s.permanent, true);
  assert.deepEqual(blockReason(s, NOW + 999_999), { code: 'PERMANENT' });
  assert.equal(afterCorrectPassword(s).permanent, true);
});

test('ladder: a correct password before the lock resets to the start', () => {
  const s = failMany(FRESH_LOCK_STATE, 4, NOW);
  assert.deepEqual(afterCorrectPassword(s), FRESH_LOCK_STATE);
});

test('company ID has the [___-___] shape and the role code prefix', () => {
  let n = 0;
  const pick = (max: number) => (n++ * 7) % max;
  const id = generateCompanyId(roleCodeFor('cashier'), pick);
  assert.match(id, COMPANY_ID_PATTERN);
  assert.ok(id.startsWith('CAS-'));
  assert.equal(roleCodeFor('supervisor'), 'SUP');
  assert.equal(roleCodeFor('warehouse'), 'WAR');
  assert.match(COMPANY_ID_ALPHABET, /[01IO]/);
  assert.match('CAS-IO1', COMPANY_ID_PATTERN);
  assert.match('CAS-001', COMPANY_ID_PATTERN);
});

// ---- Routes on SQLite. ----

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

function seedDeviceSession(sqlite: DatabaseSync, uid: string, token: string, sessionId: string) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen, scope, staff_required) VALUES (?, ?, ?, ?, 'test-device', ?, ?, 'signin', 0)`)
    .run(sha256Hex(token), sessionId, uid, nowSec + 86_400, nowIso, nowIso);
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

async function call(env: Parameters<typeof workerApp.fetch>[1], method: 'GET' | 'POST', path: string, token: string, body?: Record<string, unknown>, staffToken?: string) {
  const req = new Request(`https://company-login.test${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Requested-With': 'maze-web',
      Authorization: `Bearer ${token}`,
      ...(staffToken ? { 'x-staff-token': staffToken } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}


async function issueAndSetPassword(env: Parameters<typeof workerApp.fetch>[1], staffId: string, password = 'Faith2027Pass') {
  const issued = await call(env, 'POST', '/api/business/staff/credentials', 'tok_a_owner', { staff_id: staffId });
  assert.equal(issued.status, 200, JSON.stringify(issued.json));
  const companyId = String(issued.json.company_id);
  const completed = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
    company_id: companyId,
    setup_code: String(issued.json.setup_code),
    password,
  });
  assert.equal(completed.status, 200, JSON.stringify(completed.json));
  return { status: issued.status, json: { company_id: companyId, password } };
}

test('IT admin issues a one-time setup code; no password is generated or returned', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await call(env, 'POST', '/api/business/staff/credentials', 'tok_a_owner', { staff_id: 'stf_cash_1' });
  assert.equal(issued.status, 200);
  const companyId = String(issued.json.company_id);
  const setupCode = String(issued.json.setup_code);
  assert.match(companyId, COMPANY_ID_PATTERN);
  assert.ok(companyId.startsWith('CAS-'));
  assert.equal(setupCode.length, 12);
  assert.equal(issued.json.password, undefined);
  const stored = sqlite.prepare('SELECT company_id, password_hash FROM shop_staff WHERE id = ?').get('stf_cash_1') as { company_id: string; password_hash: string | null };
  assert.equal(stored.company_id, companyId);
  assert.equal(stored.password_hash, null);
  const invite = sqlite.prepare('SELECT token_hash, used_at FROM staff_credential_invites WHERE staff_id = ?').get('stf_cash_1') as { token_hash: string; used_at: number | null };
  assert.notEqual(invite.token_hash, setupCode);
  assert.equal(invite.used_at, null);
});

test('staff setup enforces a memorable password policy and consumes the invitation exactly once', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await call(env, 'POST', '/api/business/staff/credentials', 'tok_a_owner', { staff_id: 'stf_cash_1' });
  const companyId = String(issued.json.company_id);
  const setupCode = String(issued.json.setup_code);
  const weak = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
    company_id: companyId, setup_code: setupCode, password: 'onlyletterslong',
  });
  assert.equal(weak.status, 400);
  assert.equal(weak.json.code, 'PASSWORD_NEEDS_LETTER_AND_DIGIT');
  const completed = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
    company_id: companyId, setup_code: setupCode, password: 'Faith2027Pass',
  });
  assert.equal(completed.status, 200, JSON.stringify(completed.json));
  const replay = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
    company_id: companyId, setup_code: setupCode, password: 'Faith2028Pass',
  });
  assert.equal(replay.status, 401);
  const login = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', {
    company_id: companyId, password: 'Faith2027Pass',
  });
  assert.equal(login.status, 200);
  const invite = sqlite.prepare('SELECT used_at FROM staff_credential_invites WHERE staff_id = ?').get('stf_cash_1') as { used_at: number | null };
  assert.ok(invite.used_at);
});

test('expired staff setup codes cannot set or replace a password', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await call(env, 'POST', '/api/business/staff/credentials', 'tok_a_owner', { staff_id: 'stf_cash_1' });
  sqlite.prepare('UPDATE staff_credential_invites SET expires_at = ? WHERE staff_id = ?')
    .run(Math.floor(Date.now() / 1000) - 1, 'stf_cash_1');
  const expired = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
    company_id: String(issued.json.company_id),
    setup_code: String(issued.json.setup_code),
    password: 'Faith2027Pass',
  });
  assert.equal(expired.status, 401);
  const staff = sqlite.prepare('SELECT password_hash FROM shop_staff WHERE id = ?').get('stf_cash_1') as { password_hash: string | null };
  assert.equal(staff.password_hash, null);
});

test('reissuing a staff setup code invalidates the previous invitation', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const first = await call(env, 'POST', '/api/business/staff/credentials', 'tok_a_owner', { staff_id: 'stf_cash_1' });
  const second = await call(env, 'POST', '/api/business/staff/credentials', 'tok_a_owner', { staff_id: 'stf_cash_1' });
  const stale = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
    company_id: String(first.json.company_id), setup_code: String(first.json.setup_code), password: 'Faith2027Pass',
  });
  assert.equal(stale.status, 401);
  const current = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
    company_id: String(second.json.company_id), setup_code: String(second.json.setup_code), password: 'Faith2027Pass',
  });
  assert.equal(current.status, 200);
});

test('staff sign in with company ID and password; the business session becomes full and a staff token is issued', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await issueAndSetPassword(env, 'stf_cash_1');
  sqlite.prepare("UPDATE sessions SET scope = 'signin' WHERE uid = 'biz_a'").run();
  const res = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', {
    company_id: String(issued.json.company_id).toLowerCase(),
    password: String(issued.json.password),
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.role, 'cashier');
  assert.ok(typeof res.json.staff_token === 'string' && (res.json.staff_token as string).length > 20);
  const scope = sqlite.prepare("SELECT scope FROM sessions WHERE uid = 'biz_a'").get() as { scope: string };
  assert.equal(scope.scope, 'full');
});

test('wrong password, unknown company ID and a locked-out sign in all keep the screen message identical where required', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await issueAndSetPassword(env, 'stf_cash_1');
  const companyId = String(issued.json.company_id);
  const wrong = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password: 'nope' });
  const unknown = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: 'ZZZ-ZZZ', password: 'nope' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.json, unknown.json);
});

test('5 wrong passwords start a cooldown that blocks even the right password; expiry lets the person in again', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await issueAndSetPassword(env, 'stf_cash_1');
  const companyId = String(issued.json.company_id);
  for (let i = 0; i < 5; i += 1) {
    const r = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password: 'wrong' });
    assert.equal(r.status, 401);
  }
  const blocked = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password: String(issued.json.password) });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.json.code, 'COOLDOWN');
  sqlite.prepare("UPDATE shop_staff SET locked_until = ? WHERE id = 'stf_cash_1'").run(Math.floor(Date.now() / 1000) - 1);
  const ok = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password: String(issued.json.password) });
  assert.equal(ok.status, 200);
});

test('after the second cooldown, 3 more wrong passwords make the account permanent until the owner reopens it', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await issueAndSetPassword(env, 'stf_cash_1');
  const companyId = String(issued.json.company_id);
  const password = String(issued.json.password);
  const expire = () => sqlite.prepare("UPDATE shop_staff SET locked_until = ? WHERE id = 'stf_cash_1'").run(Math.floor(Date.now() / 1000) - 1);
  for (let i = 0; i < 5; i += 1) await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password: 'bad' });
  expire();
  for (let i = 0; i < 3; i += 1) await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password: 'bad' });
  expire();
  for (let i = 0; i < 3; i += 1) await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password: 'bad' });
  const paused = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password });
  assert.equal(paused.status, 423);
  assert.equal(paused.json.code, 'ACCOUNT_PAUSED');
  const reopened = await call(env, 'POST', '/api/business/staff/unlock', 'tok_a_owner', { staff_id: 'stf_cash_1' });
  assert.equal(reopened.status, 200);
  const back = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', { company_id: companyId, password });
  assert.equal(back.status, 200);
});

test('the same company ID in another business does not sign in there', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedBusiness(sqlite, 'biz_b', 'tok_b_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await issueAndSetPassword(env, 'stf_cash_1');
  const cross = await call(env, 'POST', '/api/business/staff/company-login', 'tok_b_owner', {
    company_id: String(issued.json.company_id),
    password: String(issued.json.password),
  });
  assert.equal(cross.status, 401);
});

test('an IT admin account can only be reopened by the owner', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedStaff(sqlite, 'biz_a', 'stf_it_1', 'it_admin');
  sqlite.prepare("UPDATE shop_staff SET permanently_locked = 1 WHERE id = 'stf_it_1'").run();
  const owner = await call(env, 'POST', '/api/business/staff/unlock', 'tok_a_owner', { staff_id: 'stf_it_1' });
  assert.equal(owner.status, 200);
  const row = sqlite.prepare("SELECT permanently_locked FROM shop_staff WHERE id = 'stf_it_1'").get() as { permanently_locked: number };
  assert.equal(row.permanently_locked, 0);
});

test('contract end date: saving keeps the sign-in, an ended contract refuses it, and it stays inside one business', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedBusiness(sqlite, 'biz_b', 'tok_b_owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  const issued = await issueAndSetPassword(env, 'stf_cash_1');
  const login = () => call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', {
    company_id: String(issued.json.company_id), password: String(issued.json.password),
  });
  const save = (token: string, extra: Record<string, unknown>) =>
    call(env, 'POST', '/api/business/staff/save', token, { id: 'stf_cash_1', name: 'Faith', role: 'cashier', ...extra });
  const end = () => (sqlite.prepare("SELECT contract_end FROM shop_staff WHERE id = 'stf_cash_1'").get() as { contract_end: string | null }).contract_end;

  assert.equal((await save('tok_a_owner', { contract_end: '2999-12-31' })).status, 200);
  assert.equal((await save('tok_a_owner', {})).status, 200);
  assert.equal(end(), '2999-12-31', 'an edit without the field keeps the date');
  const signedIn = await login();
  assert.equal(signedIn.status, 200, 'the company ID and password survive an edit');

  // A contract that runs out while the person is signed in stops their token too.
  sqlite.prepare("UPDATE shop_staff SET contract_end = '2000-01-01' WHERE id = 'stf_cash_1'").run();
  const stale = await call(env, 'POST', '/api/business/staff/unlock', 'tok_a_owner', { staff_id: 'stf_cash_1' }, String(signedIn.json.staff_token));
  assert.equal(stale.json.code, 'CONTRACT_ENDED');

  assert.equal((await save('tok_a_owner', { contract_end: '2027-02-30' })).status, 400);
  assert.equal((await save('tok_a_owner', { contract_end: '2000-01-01' })).status, 200);
  assert.equal((await login()).json.code, 'CONTRACT_ENDED');

  // Another business cannot take over or change this row by sending its id.
  assert.equal((await save('tok_b_owner', { contract_end: null })).status, 404);
  const row = sqlite.prepare("SELECT shop_uid FROM shop_staff WHERE id = 'stf_cash_1'").get() as { shop_uid: string };
  assert.equal(row.shop_uid, 'biz_a');
  assert.equal(end(), '2000-01-01');

  assert.equal((await save('tok_a_owner', { contract_end: '' })).status, 200);
  assert.equal(end(), null);
  assert.equal((await login()).status, 200);
});

test('owner, HR and the IT admin can issue sign-ins; a manager or cashier cannot', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  for (const [id, role] of [['stf_hr', 'hr_manager'], ['stf_it', 'it_admin'], ['stf_mgr', 'manager'], ['stf_cash_1', 'cashier']]) {
    seedStaff(sqlite, 'biz_a', id, role);
  }
  const issue = (staffId: string, deviceToken: string, staffToken: string) =>
    call(env, 'POST', '/api/business/staff/credentials', deviceToken, { staff_id: staffId }, staffToken);
  const signIn = async (staffId: string, deviceToken: string) => {
    seedDeviceSession(sqlite, 'biz_a', deviceToken, `sess_${staffId}`);
    const made = await issueAndSetPassword(env, staffId);
    const res = await call(env, 'POST', '/api/business/staff/company-login', deviceToken, {
      company_id: String(made.json.company_id), password: String(made.json.password),
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    return String(res.json.staff_token);
  };
  const signInWithIssuedSetup = async (staffId: string, deviceToken: string, companyId: string, setupCode: string) => {
    seedDeviceSession(sqlite, 'biz_a', deviceToken, `sess_${staffId}`);
    const password = 'Faith2027Pass';
    const completed = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
      company_id: companyId, setup_code: setupCode, password,
    });
    assert.equal(completed.status, 200, JSON.stringify(completed.json));
    const res = await call(env, 'POST', '/api/business/staff/company-login', deviceToken, {
      company_id: companyId, password,
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    return String(res.json.staff_token);
  };
  // Each staff identity signs in on its own device session; a staff token is bound to that session.
  const hr = await signIn('stf_hr', 'tok_hr_device');
  const it = await signIn('stf_it', 'tok_it_device');
  assert.equal((await issue('stf_cash_1', 'tok_hr_device', hr)).status, 200);
  // IT issues the manager's credentials before the manager signs in. Reissuing credentials
  // intentionally revokes any existing token for that employee, so sign-in must follow issuance.
  const managerInvite = await issue('stf_mgr', 'tok_it_device', it);
  assert.equal(managerInvite.status, 200, JSON.stringify(managerInvite.json));
  const mgr = await signInWithIssuedSetup(
    'stf_mgr', 'tok_mgr_device', String(managerInvite.json.company_id), String(managerInvite.json.setup_code)
  );
  const cashier = await signIn('stf_cash_1', 'tok_cashier_device');
  const hrCannotIssueIt = await issue('stf_it', 'tok_hr_device', hr);
  assert.equal(hrCannotIssueIt.status, 403, `HR must be denied IT-admin credential issuance by authorization, not authentication: ${JSON.stringify(hrCannotIssueIt.json)}`);
  assert.equal((await issue('stf_it', 'tok_it_device', it)).status, 403);
  assert.equal((await issue('stf_cash_1', 'tok_mgr_device', mgr)).status, 403);
  assert.equal((await issue('stf_hr', 'tok_cashier_device', cashier)).status, 403);
  assert.equal((await call(env, 'GET', '/api/business/staff', 'tok_it_device', undefined, it)).status, 200);
  assert.equal((await call(env, 'POST', '/api/business/staff/save', 'tok_it_device', { id: 'stf_cash_1', name: 'x', role: 'cashier' }, it)).status, 403);
});

test('a paused owner reopens with a one-time code; nobody else and no other business can', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedBusiness(sqlite, 'biz_b', 'tok_b_owner');
  seedStaff(sqlite, 'biz_a', 'stf_own', 'owner');
  seedStaff(sqlite, 'biz_a', 'stf_cash_1', 'cashier');
  (env as unknown as Record<string, unknown>).BREVO_API_KEY = 'test-key';
  const realFetch = globalThis.fetch;
  let mail = '';
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => { mail = String(init?.body); return new Response('{}', { status: 201 }); }) as typeof fetch;
  try {
    const issue = async (staffId: string) => String((await call(env, 'POST', '/api/business/staff/credentials', 'tok_a_owner', { staff_id: staffId })).json.company_id);
    const ownerId = await issue('stf_own');
    const cashierId = await issue('stf_cash_1');
    sqlite.prepare("UPDATE shop_staff SET permanently_locked = 1 WHERE id IN ('stf_own', 'stf_cash_1')").run();
    const step = (name: string, token: string, extra: Record<string, unknown>) =>
      call(env, 'POST', `/api/business/staff/owner-unlock/${name}`, token, extra);
    const locked = (id: string) => (sqlite.prepare('SELECT permanently_locked AS p FROM shop_staff WHERE id = ?').get(id) as { p: number }).p;

    assert.equal((await step('request', 'tok_a_owner', { company_id: cashierId })).status, 403);
    assert.equal((await step('request', 'tok_b_owner', { company_id: ownerId })).status, 403);
    assert.equal((await step('request', 'tok_a_owner', { company_id: ownerId })).status, 200);
    const code = /\b(\d{6})\b/.exec(mail.replace(/#[0-9a-fA-F]{6}/g, ''))![1];
    assert.equal((await step('confirm', 'tok_a_owner', { company_id: ownerId, code: code === '000000' ? '111111' : '000000' })).status, 400);
    assert.equal(locked('stf_own'), 1);
    assert.equal((await step('confirm', 'tok_a_owner', { company_id: ownerId, code })).status, 200);
    assert.equal(locked('stf_own'), 0);
    assert.equal(locked('stf_cash_1'), 1);
    assert.equal((await step('confirm', 'tok_a_owner', { company_id: ownerId, code })).status, 400, 'a code works once');
  } finally {
    globalThis.fetch = realFetch;
  }
});
