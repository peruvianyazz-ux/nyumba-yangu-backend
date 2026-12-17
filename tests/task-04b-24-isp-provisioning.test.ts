import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: hash('maze-task-04b-24-isp-provisioning-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, id: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: id,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'isp',
    branch_ids: ['branch_a', 'branch_b'],
  });
  sqlite.prepare(`INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(id, id, profile, `${id}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`).run(hash(token), `session_${id}`, id, nowSec + 3600, now, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(`org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`entity_${id}`, `org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'isp', ?, 'ACTIVE', ?, ?)`).run(id, id, `org_${id}`, `entity_${id}`, id, now, now);
  for (const [i, branch] of ['branch_a', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(id, branch, `entity_${id}`, branch, branch, i === 0 ? 1 : 0, now, now);
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'tables', 1)`).run(id, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now);
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE id = ? AND business_id = ?").run(`ra_${businessId}_${staffId}`, businessId);
}

async function call(env: TestEnv, token: string, method: string, path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-24-isp.test${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('ISP plans, subscribers, CPE, movements and bootstrap are branch-safe', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_isp_scope', 'token_isp_scope');
    const now = new Date().toISOString();

    const planA = await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/plans', {
      branch_id: 'branch_a', plan_code: 'FIBER-A', name: 'Fiber A', connection_type: 'FIBER',
      download_mbps: 30, upload_mbps: 10, recurring_fee_minor: 250000, idempotency_key: 'same-plan-key',
    });
    const planB = await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/plans', {
      branch_id: 'branch_b', plan_code: 'FIBER-B', name: 'Fiber B', connection_type: 'FIBER',
      download_mbps: 50, upload_mbps: 20, recurring_fee_minor: 350000, idempotency_key: 'same-plan-key',
    });
    assert.equal(planA.status, 201);
    assert.equal(planB.status, 201);
    const planAId = (planA.json.plan as {id:string}).id;
    const planBId = (planB.json.plan as {id:string}).id;

    const subscriberA = await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/subscribers', {
      branch_id: 'branch_a', account_no: 'ISP-A-001', full_name: 'Subscriber A', plan_id: planAId,
      connection_type: 'FIBER', activation_date: '2026-12-17', idempotency_key: 'same-subscriber-key',
    });
    const subscriberB = await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/subscribers', {
      branch_id: 'branch_b', account_no: 'ISP-B-001', full_name: 'Subscriber B', plan_id: planBId,
      connection_type: 'FIBER', activation_date: '2026-12-17', idempotency_key: 'same-subscriber-key',
    });
    assert.equal(subscriberA.status, 201);
    assert.equal(subscriberB.status, 201);
    const subscriberAId = (subscriberA.json.subscriber as {id:string}).id;
    const subscriberBId = (subscriberB.json.subscriber as {id:string}).id;

    const cpeA = await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/cpe', {
      branch_id: 'branch_a', serial_no: 'ONT-A-001', vendor_model: 'Fiber ONT A',
      device_type: 'ONT', unit_cost_minor: 0, idempotency_key: 'same-cpe-key',
    });
    const cpeB = await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/cpe', {
      branch_id: 'branch_b', serial_no: 'ONT-B-001', vendor_model: 'Fiber ONT B',
      device_type: 'ONT', unit_cost_minor: 0, idempotency_key: 'same-cpe-key',
    });
    assert.equal(cpeA.status, 201);
    assert.equal(cpeB.status, 201);
    const cpeAId = (cpeA.json.cpe as {id:string}).id;
    const cpeBId = (cpeB.json.cpe as {id:string}).id;

    assert.equal((await call(env, 'token_isp_scope', 'POST', `/api/v2/isp/cpe/${cpeAId}/assign`, {
      branch_id: 'branch_a', subscriber_id: subscriberAId, idempotency_key: 'assign-a',
    })).status, 200);
    assert.equal((await call(env, 'token_isp_scope', 'POST', `/api/v2/isp/cpe/${cpeBId}/assign`, {
      branch_id: 'branch_b', subscriber_id: subscriberBId, idempotency_key: 'assign-b',
    })).status, 200);

    sqlite.prepare(`INSERT INTO isp_policy_rules (id, business_id, branch_id, rule_key, value_int, effective_from, verification_status, active, created_at, updated_at) VALUES (?, ?, 'branch_b', 'ISP_VAT_RATE_BPS', 1500, '2026-01-01', 'NEEDS_VERIFICATION', 1, ?, ?)`)
      .run('isp_policy_branch_b', 'biz_isp_scope', now, now);

    seedBranchManager(sqlite, 'biz_isp_scope', 'staff_isp_branch_a');
    const bootstrap = await call(env, 'token_isp_scope', 'GET', '/api/v2/isp/bootstrap?branch_id=branch_a', undefined, 'staff_isp_branch_a');
    assert.equal(bootstrap.status, 200);
    assert.deepEqual((bootstrap.json.subscribers as Array<{id:string}>).map((row) => row.id), [subscriberAId]);
    assert.deepEqual((bootstrap.json.cpe_inventory as Array<{id:string}>).map((row) => row.id), [cpeAId]);
    assert.ok((bootstrap.json.plans as Array<{id:string}>).some((row) => row.id === planAId));
    assert.ok((bootstrap.json.plans as Array<{id:string}>).some((row) => row.id === planBId));
    assert.equal((bootstrap.json.policies as Array<{id:string}>).some((row) => row.id === 'isp_policy_branch_b'), false);
    assert.ok((bootstrap.json.cpe_movements as Array<{branch_id:string}>).every((row) => row.branch_id === 'branch_a'));

    assert.equal((await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/plans', {
      branch_id: 'branch_a', plan_code: 'FIBER-B', name: 'Attempt overwrite', connection_type: 'FIBER',
      download_mbps: 999, upload_mbps: 999, recurring_fee_minor: 1, idempotency_key: 'foreign-plan-code',
    }, 'staff_isp_branch_a')).status, 403);
    assert.equal((await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/subscribers', {
      id: subscriberBId, branch_id: 'branch_a', full_name: 'Overwrite', plan_id: planAId,
      idempotency_key: 'foreign-subscriber-update',
    }, 'staff_isp_branch_a')).status, 403);
    assert.equal((await call(env, 'token_isp_scope', 'POST', `/api/v2/isp/cpe/${cpeBId}/assign`, {
      branch_id: 'branch_a', subscriber_id: subscriberAId, idempotency_key: 'foreign-cpe-assign',
    }, 'staff_isp_branch_a')).status, 403);
    assert.equal((await call(env, 'token_isp_scope', 'POST', `/api/v2/isp/cpe/${cpeAId}/assign`, {
      branch_id: 'branch_a', subscriber_id: subscriberBId, idempotency_key: 'foreign-subscriber-assign',
    }, 'staff_isp_branch_a')).status, 403);
    assert.equal((await call(env, 'token_isp_scope', 'POST', `/api/v2/isp/cpe/${cpeBId}/status`, {
      branch_id: 'branch_a', status: 'FAULTY', idempotency_key: 'foreign-cpe-status',
    }, 'staff_isp_branch_a')).status, 403);
    assert.equal((await call(env, 'token_isp_scope', 'POST', '/api/v2/isp/cpe', {
      branch_id: 'branch_a', serial_no: 'ONT-B-001', vendor_model: 'Overwrite',
      device_type: 'ONT', unit_cost_minor: 0, idempotency_key: 'foreign-serial',
    }, 'staff_isp_branch_a')).status, 403);
  } finally {
    sqlite.close();
  }
});
