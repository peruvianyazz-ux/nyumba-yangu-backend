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
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    JWT_SECRET: hash('maze-task-04b-26-workflows-engines-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env, db };
}

function seedBusiness(sqlite: DatabaseSync, id: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: id, county: 'Nairobi', town: 'Nairobi',
    business_type: 'retail_duka', branch_ids: ['branch_a', 'branch_b'],
  });
  sqlite.prepare(`INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(id, id, profile, `${id}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`).run(hash(token), `session_${id}`, id, nowSec + 3600, now, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(`org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`entity_${id}`, `org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(id, id, `org_${id}`, `entity_${id}`, id, now, now);
  for (const [i, branch] of ['branch_a', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(id, branch, `entity_${id}`, branch, branch, i === 0 ? 1 : 0, now, now);
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'tables', 1)`).run(id, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now);
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE id = ? AND business_id = ?")
    .run(`ra_${businessId}_${staffId}`, businessId);
}

function seedReplay(sqlite: DatabaseSync, businessId: string, key: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO sync_idempotency (
    business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
  ) VALUES (?, ?, 'workflow_instances', 'foreign-row', 'applied', ?, ?, ?)`).run(
    businessId, key, JSON.stringify({ ok: true, secret: 'must-not-replay' }), now, Math.floor(Date.now() / 1000) + 3600
  );
}

function seedWorkflow(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO workflow_definitions (
    id, business_id, branch_id, workflow_code, name, entity_type, action_type,
    effective_from, verification_status, active, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 'invoice', 'APPROVE', '2026-01-01', 'VERIFIED', 1, ?, ?, ?)`).run(
    id, businessId, branchId, `WF_${id}`, `Workflow ${id}`, businessId, now, now
  );
  sqlite.prepare(`INSERT INTO workflow_steps (
    id, workflow_id, business_id, step_no, step_name, approver_type, approver_role,
    required_approvals, escalate_after_days, notify_on_escalate, created_at, updated_at
  ) VALUES (?, ?, ?, 1, 'Manager approval', 'ROLE', 'manager', 1, 3, 1, ?, ?)`).run(
    `step_${id}`, id, businessId, now, now
  );
}

function seedEngineSwitch(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, engineKey: 'FULFILLMENT' | 'BOM_PRODUCTION' | 'PROJECTS') {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO engine_feature_switches (
    id, business_id, branch_id, engine_key, enabled, effective_from, verification_status,
    config_json, notes, updated_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 1, '2026-01-01', 'VERIFIED', '{}', 'test', ?, ?, ?)`).run(
    id, businessId, branchId, engineKey, businessId, now, now
  );
}

async function call(env: TestEnv, token: string, method: string, path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`, Accept: 'application/json',
    'Content-Type': 'application/json', 'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-26.test${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('engine switch reads and writes stay within the assigned branch', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_engine_scope', 'token_engine_scope');
    seedEngineSwitch(sqlite, 'biz_engine_scope', 'switch_a', 'branch_a', 'FULFILLMENT');
    seedEngineSwitch(sqlite, 'biz_engine_scope', 'switch_b', 'branch_b', 'BOM_PRODUCTION');
    seedEngineSwitch(sqlite, 'biz_engine_scope', 'switch_global', '*', 'PROJECTS');
    seedBranchManager(sqlite, 'biz_engine_scope', 'staff_engine_a');

    const read = await call(env, 'token_engine_scope', 'GET', '/api/v2/engines/switches', undefined, 'staff_engine_a');
    assert.equal(read.status, 200);
    const rows = read.json.rows as Array<{ id: string; branch_id: string }>;
    assert.deepEqual(rows.map((row) => row.id).sort(), ['switch_a', 'switch_global']);
    assert.ok(rows.every((row) => row.branch_id === 'branch_a' || row.branch_id === '*'));

    seedReplay(sqlite, 'biz_engine_scope', 'branch_b:engines:switches:foreign-engine');
    const denied = await call(env, 'token_engine_scope', 'POST', '/api/v2/engines/switches', {
      branch_id: 'branch_b', engine_key: 'FULFILLMENT', enabled: false,
      effective_from: '2026-02-01', idempotency_key: 'foreign-engine',
    }, 'staff_engine_a');
    assert.equal(denied.status, 403);
    assert.notEqual(denied.json.secret, 'must-not-replay');

    const allowed = await call(env, 'token_engine_scope', 'POST', '/api/v2/engines/switches', {
      branch_id: 'branch_a', engine_key: 'FULFILLMENT', enabled: false,
      effective_from: '2026-02-01', idempotency_key: 'branch-engine-update',
    }, 'staff_engine_a');
    assert.equal(allowed.status, 201);
    assert.equal((sqlite.prepare('SELECT enabled FROM engine_feature_switches WHERE business_id = ? AND branch_id = ? AND engine_key = ? AND effective_from = ?').get('biz_engine_scope', 'branch_a', 'FULFILLMENT', '2026-02-01') as {enabled:number}).enabled, 0);
  } finally {
    sqlite.close();
  }
});

test('workflow configuration and consolidated operations cannot be accessed by branch-only staff', async () => {
  const { sqlite, env, db } = setup();
  try {
    seedBusiness(sqlite, 'biz_workflow_scope', 'token_workflow_scope');
    seedBusiness(sqlite, 'biz_workflow_foreign', 'token_workflow_foreign');
    seedWorkflow(sqlite, 'biz_workflow_foreign', 'workflow_foreign', 'branch_b');
    seedBranchManager(sqlite, 'biz_workflow_scope', 'staff_workflow_a');

    const definitions = await call(env, 'token_workflow_scope', 'GET', '/api/v2/workflows/definitions', undefined, 'staff_workflow_a');
    assert.equal(definitions.status, 403);
    const instances = await call(env, 'token_workflow_scope', 'GET', '/api/v2/workflows/instances', undefined, 'staff_workflow_a');
    assert.equal(instances.status, 403);
    const escalation = await call(env, 'token_workflow_scope', 'POST', '/api/v2/workflows/escalate-due', {
      as_of_date: '2026-12-17', idempotency_key: 'branch-escalation',
    }, 'staff_workflow_a');
    assert.equal(escalation.status, 403);
    const definitionWrite = await call(env, 'token_workflow_scope', 'POST', '/api/v2/workflows/definitions', {
      workflow_code: 'BRANCH_ONLY', name: 'Branch workflow', entity_type: 'invoice',
      branch_id: 'branch_a', steps: [{ step_no: 1, step_name: 'Manager', approver_type: 'ROLE', approver_role: 'manager' }],
      idempotency_key: 'branch-definition',
    }, 'staff_workflow_a');
    assert.equal(definitionWrite.status, 403);

    seedReplay(sqlite, 'biz_workflow_scope', 'branch_b:workflows:instances:foreign-instance');
    const instanceWrite = await call(env, 'token_workflow_scope', 'POST', '/api/v2/workflows/instances', {
      branch_id: 'branch_b', workflow_code: 'WF_WORKFLOW_FOREIGN', entity_type: 'invoice',
      entity_id: 'invoice_foreign', action_type: 'APPROVE', summary: 'Foreign branch approval',
      idempotency_key: 'foreign-instance',
    }, 'staff_workflow_a');
    assert.equal(instanceWrite.status, 403);
    assert.notEqual(instanceWrite.json.secret, 'must-not-replay');

    const definitionBody = {
      workflow_code: 'IDEMPOTENT_WF', name: 'Idempotent workflow', entity_type: 'invoice',
      action_type: 'APPROVE', branch_id: 'branch_a',
      steps: [
        { id: 'step_workflow_scope_1', step_no: 1, step_name: 'Manager', approver_type: 'ROLE', approver_role: 'manager' },
        { id: 'step_workflow_scope_2', step_no: 2, step_name: 'Finance', approver_type: 'ROLE', approver_role: 'finance' },
        { id: 'step_workflow_scope_3', step_no: 3, step_name: 'Owner', approver_type: 'ROLE', approver_role: 'owner' },
      ],
      idempotency_key: 'definition-replay',
    };
    db.resetTelemetry();
    const definitionFirst = await call(env, 'token_workflow_scope', 'POST', '/api/v2/workflows/definitions', definitionBody);
    const workflowStepReads = db.getTelemetry().sqlLog.filter((entry) =>
      /^SELECT\b.*FROM workflow_steps/i.test(entry.sql)
    );
    assert.equal(workflowStepReads.length, 1);
    assert.equal(definitionFirst.status, 200);
    const definitionReplay = await call(env, 'token_workflow_scope', 'POST', '/api/v2/workflows/definitions', definitionBody);
    assert.equal(definitionReplay.status, 200);
    assert.equal(definitionReplay.json.idempotent_replay, true);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM workflow_definitions WHERE business_id = ? AND workflow_code = ?').get('biz_workflow_scope', 'IDEMPOTENT_WF') as {n:number}).n, 1);
  } finally {
    sqlite.close();
  }
});

test('workflow definition IDs cannot collide across businesses', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_workflow_owner', 'token_workflow_owner');
    seedBusiness(sqlite, 'biz_workflow_foreign_id', 'token_workflow_foreign_id');
    seedWorkflow(sqlite, 'biz_workflow_owner', 'workflow_owner', 'branch_a');
    seedWorkflow(sqlite, 'biz_workflow_foreign_id', 'workflow_shared', 'branch_b');

    const identityChange = await call(env, 'token_workflow_owner', 'POST', '/api/v2/workflows/definitions', {
      id: 'workflow_owner', workflow_code: 'REPLACEMENT_CODE', name: 'Changed identity',
      entity_type: 'invoice', action_type: 'APPROVE', branch_id: 'branch_a',
      effective_from: '2026-01-01',
      steps: [{ step_no: 1, step_name: 'Manager', approver_type: 'ROLE', approver_role: 'manager' }],
      idempotency_key: 'workflow-identity-change',
    });
    assert.equal(identityChange.status, 409);
    assert.equal((sqlite.prepare('SELECT workflow_code FROM workflow_definitions WHERE id = ?').get('workflow_owner') as {workflow_code:string}).workflow_code, 'WF_workflow_owner');

    const collision = await call(env, 'token_workflow_owner', 'POST', '/api/v2/workflows/definitions', {
      id: 'workflow_shared', workflow_code: 'ATTACK_WORKFLOW', name: 'Overwrite workflow',
      entity_type: 'invoice', action_type: 'APPROVE', branch_id: 'branch_a',
      effective_from: '2026-01-01',
      steps: [{ step_no: 1, step_name: 'Manager', approver_type: 'ROLE', approver_role: 'manager' }],
      idempotency_key: 'workflow-id-collision',
    });
    assert.equal(collision.status, 409);
    assert.equal((sqlite.prepare('SELECT business_id, name FROM workflow_definitions WHERE id = ?').get('workflow_shared') as {business_id:string;name:string}).business_id, 'biz_workflow_foreign_id');
    assert.equal((sqlite.prepare('SELECT name FROM workflow_definitions WHERE id = ?').get('workflow_shared') as {name:string}).name, 'Workflow workflow_shared');

    assert.equal((sqlite.prepare('SELECT workflow_id FROM workflow_steps WHERE id = ?').get('step_workflow_shared') as {workflow_id:string}).workflow_id, 'workflow_shared');
    const stepCollision = await call(env, 'token_workflow_owner', 'POST', '/api/v2/workflows/definitions', {
      id: 'workflow_new', workflow_code: 'NEW_WORKFLOW', name: 'New workflow',
      entity_type: 'invoice', action_type: 'APPROVE', branch_id: 'branch_a',
      effective_from: '2026-02-01',
      steps: [{ id: 'step_workflow_shared', step_no: 1, step_name: 'Manager', approver_type: 'ROLE', approver_role: 'manager' }],
      idempotency_key: 'workflow-step-id-collision',
    });
    assert.equal(stepCollision.status, 409);
    assert.equal((sqlite.prepare('SELECT workflow_id FROM workflow_steps WHERE id = ?').get('step_workflow_shared') as {workflow_id:string}).workflow_id, 'workflow_shared');
  } finally {
    sqlite.close();
  }
});
