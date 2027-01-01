import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { belowListMinor } from '../worker/modules/approvals/service.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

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

function seedStaff(sqlite: DatabaseSync, businessId: string, staffId: string, role: string) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(`INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created) VALUES (?, ?, ?, ?, 'salt', 'x', 1, 'active', ?)`)
    .run(staffId, businessId, staffId, role, nowIso);
  sqlite
    .prepare(`INSERT INTO role_assignments (id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at) VALUES (?, ?, ?, 'staff', ?, ?, 'business', ?, 1, ?, ?, ?)`)
    .run(`ra_${businessId}_${staffId}`, businessId, staffId, staffId, role, businessId, businessId, nowIso, nowIso);
}

async function call(env: Parameters<typeof workerApp.fetch>[1], method: 'GET' | 'POST' | 'PUT', path: string, token: string, body?: Record<string, unknown>, staffToken?: string) {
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

test('till approval: off until turned on, then needs a supervisor once, per terminal and business', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a_owner');
  seedBusiness(sqlite, 'biz_b', 'tok_b_owner');
  for (const [id, role] of [['stf_sup', 'supervisor'], ['stf_cash_1', 'cashier']]) seedStaff(sqlite, 'biz_a', id, role);
  const person = async (staffId: string) => {
    const made = await call(env, 'POST', '/api/business/staff/credentials', 'tok_a_owner', { staff_id: staffId });
    const creds = { company_id: String(made.json.company_id), password: 'Faith2027Pass' };
    const completed = await call(env, 'POST', '/api/business/staff/complete-setup', 'tok_a_owner', {
      company_id: creds.company_id, setup_code: String(made.json.setup_code), password: creds.password,
    });
    assert.equal(completed.status, 200, JSON.stringify(completed.json));
    const res = await call(env, 'POST', '/api/business/staff/company-login', 'tok_a_owner', creds);
    return { ...creds, token: String(res.json.staff_token) };
  };
  const sup = await person('stf_sup');
  const cashier = await person('stf_cash_1');

  const opened = await call(env, 'POST', '/api/business/shifts/open', 'tok_a_owner', { opening_float_kes: 1000, cashier_name: 'Faith' });
  assert.equal(opened.status, 200, JSON.stringify(opened.json));
  const first = await call(env, 'POST', '/api/business/shifts/movement', 'tok_a_owner', { type: 'SAFE_DROP', amount_kes: 1, reason: 'to safe' }, cashier.token);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const drop = (extra: Record<string, unknown> = {}, amount = 500) =>
    call(env, 'POST', '/api/business/shifts/movement', 'tok_a_owner',
      { type: 'SAFE_DROP', amount_kes: amount, reason: 'to safe', terminal_id: 'till-1', ...extra }, cashier.token);
  assert.equal((await drop()).status, 200, 'nothing changes until a business turns approvals on');

  const on = await call(env, 'PUT', '/api/business/approvals/settings', 'tok_a_owner', { action: 'cash_drop', required: true });
  assert.equal(on.status, 200);
  assert.equal((await drop()).json.code, 'APPROVAL_REQUIRED');

  const ask = (who: { company_id: string; password: string }, amountMinor = 50_000, token = cashier.token) =>
    call(env, 'POST', '/api/business/approvals/grant', 'tok_a_owner', {
      action: 'cash_drop', terminal_id: 'till-1', amount_minor: amountMinor,
      approver_company_id: who.company_id, approver_password: who.password,
    }, token);
  assert.equal((await ask(cashier)).json.code, 'SELF_APPROVAL');
  assert.equal((await ask(sup, 2_000_001)).json.code, 'OVER_LIMIT');
  assert.equal((await ask({ ...sup, password: 'wrong' })).status, 401);

  const grant = String((await ask(sup)).json.approval_grant_id);
  assert.equal((await drop({ approval_grant_id: grant, terminal_id: 'till-2' })).status, 403, 'other till');
  assert.equal((await drop({ approval_grant_id: grant }, 900)).status, 403, 'more than approved');
  assert.equal((await drop({ approval_grant_id: grant })).status, 200);
  assert.equal((await drop({ approval_grant_id: grant })).status, 403, 'single use');

  const expired = String((await ask(sup)).json.approval_grant_id);
  sqlite.prepare("UPDATE approval_grants SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?").run(expired);
  assert.equal((await drop({ approval_grant_id: expired })).status, 403);

  const other = await call(env, 'GET', '/api/business/approvals/settings', 'tok_b_owner');
  assert.ok((other.json.settings as { required: boolean }[]).every((row) => !row.required));
  const events = sqlite.prepare("SELECT payload_json FROM audit_events WHERE event_type = 'approval.used'").all() as { payload_json: string }[];
  assert.equal(events.length, 1);
  assert.match(events[0].payload_json, /"approver_staff_id":"stf_sup","cashier_staff_id":"stf_cash_1"/);
});

test('below list price: shelf, promo and pack prices are all list prices', async () => {
  const { sqlite } = createEnv();
  const db = createSqliteD1Adapter(sqlite) as unknown as Parameters<typeof belowListMinor>[0];
  sqlite.prepare(
    `INSERT INTO item_unit_conversions (id, business_id, sku_id, unit_code, unit_label, to_base_factor, sell_price_minor, created_at, updated_at)
     VALUES ('c1', 'biz_a', 'sku_1', 'BOX', 'Box', 10, 90000, 'x', 'x')`
  ).run();
  const line = (unitPrice: number, skuId = 'sku_1') => [{ skuId, qty: 10, unitPrice, sellPrice: 100, promoPrice: 95 }];
  assert.equal(await belowListMinor(db, 'biz_a', line(100)), 0);
  assert.equal(await belowListMinor(db, 'biz_a', line(90)), 0, 'the box price is a list price');
  assert.equal(await belowListMinor(db, 'biz_a', line(80)), 10_000);
  assert.equal(await belowListMinor(db, 'biz_b', line(90)), 5_000, 'another business\'s pack price does not count');
});
