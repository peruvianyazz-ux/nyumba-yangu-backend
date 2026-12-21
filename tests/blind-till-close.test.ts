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

import { blindCloseReceipt, blindShiftView, BLIND_SHIFT_HIDDEN_FIELDS } from '../worker/modules/_shared/blindClose.ts';

const OWNER_TOKEN = 'tok_blind_owner';
const OWNER_UID = 'biz_blind';
const VARIANCE_PATH = '/api/business/shifts/variance';

function grantOwnerVariance(sqlite: DatabaseSync) {
  sqlite
    .prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at) VALUES (?, ?, ?)')
    .run('owner', 'till.variance_view', '2026-06-15T10:00:00.000Z');
}

async function openAndClose(env: Parameters<typeof workerApp.fetch>[1], declared: number) {
  const opened = await reqJson(env, {
    method: 'POST',
    path: '/api/business/shifts/open',
    token: OWNER_TOKEN,
    body: { register_name: 'Till 1', opening_float_kes: 1000 },
  });
  assert.equal(opened.status, 200, JSON.stringify(opened.json));
  const shiftId = (opened.json.active_shift as { id: string }).id;
  const closed = await reqJson(env, {
    method: 'POST',
    path: '/api/business/shifts/close',
    token: OWNER_TOKEN,
    body: { shift_id: shiftId, declared_cash_kes: declared },
  });
  return { shiftId, closed };
}

test('unit: blindShiftView strips expected, variance and Z fields, keeps counted cash', () => {
  const full = {
    id: 'shf_1',
    declared_cash_kes: 1500,
    expected_cash_kes: 1600,
    cash_variance_kes: -100,
    net_revenue_kes: 900,
    sale_count: 4,
    z_report_snapshot_json: '{"x":1}',
    z_report_snapshot: { x: 1 },
  };
  const view = blindShiftView(full) as Record<string, unknown>;
  for (const k of BLIND_SHIFT_HIDDEN_FIELDS) assert.equal(k in view, false, `${k} must be stripped`);
  assert.equal(view.declared_cash_kes, 1500);
  assert.equal(view.id, 'shf_1');
  assert.equal(full.expected_cash_kes, 1600, 'source object must not be mutated');
});

test('unit: blindCloseReceipt is locked and carries no expected cash or variance', () => {
  const receipt = blindCloseReceipt({
    id: 'shf_2',
    z_report_seq: 'Z-0002',
    register_name: 'Till 2',
    status: 'CLOSED',
    opened_at: '2026-06-15T08:00:00.000Z',
    closed_at: '2026-06-15T17:00:00.000Z',
    closed_by_name: 'Amina',
    declared_cash_kes: 1500,
    expected_cash_kes: 1600,
    cash_variance_kes: -100,
  }) as unknown as Record<string, unknown>;
  assert.equal(receipt.locked, true);
  assert.equal(receipt.status, 'CLOSED');
  assert.equal(receipt.declared_cash_kes, 1500);
  assert.equal('expected_cash_kes' in receipt, false);
  assert.equal('cash_variance_kes' in receipt, false);
});

test('close returns a locked receipt with no expected cash, variance or Z report', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: OWNER_UID, username: 'blindowner', token: OWNER_TOKEN, branches: ['br_1'] });
  const { shiftId, closed } = await openAndClose(env, 1500);
  assert.equal(closed.status, 200, JSON.stringify(closed.json));
  const text = JSON.stringify(closed.json);
  for (const forbidden of ['expected_cash_kes', 'cash_variance_kes', 'z_report"', 'z_report_snapshot', 'net_revenue_kes']) {
    assert.equal(text.includes(forbidden), false, `close response must not contain ${forbidden}`);
  }
  const receipt = closed.json.receipt as Record<string, unknown>;
  assert.equal(receipt.locked, true);
  assert.equal(receipt.shift_id, shiftId);
  assert.equal(receipt.declared_cash_kes, 1500);
});

test('register keeps expected cash and variance server-side only', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: OWNER_UID, username: 'blindowner', token: OWNER_TOKEN, branches: ['br_1'] });
  const { shiftId } = await openAndClose(env, 1500);
  const row = sqlite
    .prepare('SELECT declared_cash_kes, expected_cash_kes, cash_variance_kes FROM register_shifts WHERE id = ?')
    .get(shiftId) as { declared_cash_kes: number; expected_cash_kes: number; cash_variance_kes: number } | undefined;
  assert.ok(row, 'register_shifts row must exist');
  assert.equal(row.declared_cash_kes, 1500);
  assert.equal(typeof row.expected_cash_kes, 'number');
  assert.equal(typeof row.cash_variance_kes, 'number');
});

test('GET state never exposes expected cash or variance for any shift', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: OWNER_UID, username: 'blindowner', token: OWNER_TOKEN, branches: ['br_1'] });
  await openAndClose(env, 1500);
  const state = await reqJson(env, { method: 'GET', path: '/api/business/state', token: OWNER_TOKEN });
  assert.equal(state.status, 200, JSON.stringify(state.json));
  const text = JSON.stringify(state.json);
  assert.equal(text.includes('expected_cash_kes'), false, 'state must not carry expected cash');
  assert.equal(text.includes('cash_variance_kes'), false, 'state must not carry variance');
});

test('variance endpoint denies a cashier and audits the denial', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: OWNER_UID, username: 'blindowner', token: OWNER_TOKEN, branches: ['br_1'] });
  grantOwnerVariance(sqlite);
  const { shiftId } = await openAndClose(env, 1500);
  seedScopedStaff(sqlite, {
    businessId: OWNER_UID,
    staffId: 'stf_blind_cashier',
    name: 'Cashier',
    role: 'cashier',
    scopeType: 'business',
    scopeId: OWNER_UID,
  });
  const res = await reqJson(env, {
    method: 'GET',
    path: `${VARIANCE_PATH}?shift_id=${shiftId}`,
    token: OWNER_TOKEN,
    staffId: 'stf_blind_cashier',
  });
  assert.equal(res.status, 403, JSON.stringify(res.json));
  assert.equal('expected_cash_kes' in res.json, false);
  const audit = sqlite
    .prepare("SELECT COUNT(*) AS n FROM pos_audit_events WHERE tenant_id = ? AND event_type = 'till_variance_denied'")
    .get(OWNER_UID) as { n: number };
  assert.equal(audit.n, 1);
});

test('variance endpoint returns variance to an authorised owner and audits the read', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: OWNER_UID, username: 'blindowner', token: OWNER_TOKEN, branches: ['br_1'] });
  grantOwnerVariance(sqlite);
  const { shiftId } = await openAndClose(env, 1500);
  const res = await reqJson(env, {
    method: 'GET',
    path: `${VARIANCE_PATH}?shift_id=${shiftId}`,
    token: OWNER_TOKEN,
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.declared_cash_kes, 1500);
  assert.equal(typeof res.json.expected_cash_kes, 'number');
  assert.equal(typeof res.json.cash_variance_kes, 'number');
  const audit = sqlite
    .prepare("SELECT COUNT(*) AS n FROM pos_audit_events WHERE tenant_id = ? AND event_type = 'till_variance_viewed'")
    .get(OWNER_UID) as { n: number };
  assert.equal(audit.n, 1);
});

test('variance endpoint returns 404 for a shift belonging to another business', async () => {
  const { sqlite, env } = createTestEnv();
  seedBusiness(sqlite, { uid: OWNER_UID, username: 'blindowner', token: OWNER_TOKEN, branches: ['br_1'] });
  grantOwnerVariance(sqlite);
  const { shiftId } = await openAndClose(env, 1500);
  seedBusiness(sqlite, { uid: 'biz_other', username: 'otherowner', token: 'tok_other_owner', branches: ['br_2'] });
  grantOwnerVariance(sqlite);
  const res = await reqJson(env, {
    method: 'GET',
    path: `${VARIANCE_PATH}?shift_id=${shiftId}`,
    token: 'tok_other_owner',
  });
  assert.equal(res.status, 404, JSON.stringify(res.json));
});
