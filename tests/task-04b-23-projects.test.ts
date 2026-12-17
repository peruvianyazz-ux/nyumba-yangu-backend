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
    JWT_SECRET: hash('maze-task-04b-23-projects-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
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
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE id = ? AND business_id = ?").run(`ra_${businessId}_${staffId}`, businessId);
}

function seedProject(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO projects (
    id, business_id, legal_entity_id, branch_id, project_code, name, billing_type,
    status, start_date, created_by, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, 'MILESTONE', 'ACTIVE', '2026-01-01', ?, ?, ?, ?)`).run(
    id, businessId, `entity_${businessId}`, branchId, id.toUpperCase(), id, businessId, `seed_${id}`, now, now
  );
  sqlite.prepare(`INSERT INTO project_budget_lines (
    id, project_id, business_id, category, description, created_by, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'MATERIAL', ?, ?, ?, ?, ?)`).run(`budget_${id}`, id, businessId, `Budget ${id}`, businessId, `budget_key_${id}`, now, now);
  sqlite.prepare(`INSERT INTO project_milestones (
    id, project_id, business_id, seq_no, title, completion_pct_bps, billing_amount_minor,
    status, created_by, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 1, ?, 0, 1000, 'PENDING', ?, ?, ?, ?)`).run(
    `milestone_${id}`, id, businessId, `Milestone ${id}`, businessId, `milestone_key_${id}`, now, now
  );
  sqlite.prepare(`INSERT INTO project_cost_entries (
    id, project_id, business_id, branch_id, entry_type, entry_date, period_ym,
    amount_minor, description, created_by, idempotency_key, created_at
  ) VALUES (?, ?, ?, ?, 'LABOUR', '2026-01-01', '2026-01', 100, ?, ?, ?, ?)`).run(
    `cost_${id}`, id, businessId, branchId, `Cost ${id}`, businessId, `cost_key_${id}`, now
  );
}

async function call(env: TestEnv, token: string, method: string, path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`, Accept: 'application/json',
    'Content-Type': 'application/json', 'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-23.test${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('projects list and nested collections are restricted to the assigned branch', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_projects_scope', 'token_projects_scope');
    seedProject(sqlite, 'biz_projects_scope', 'project_a', 'branch_a');
    seedProject(sqlite, 'biz_projects_scope', 'project_b', 'branch_b');
    seedBranchManager(sqlite, 'biz_projects_scope', 'staff_projects_a');
    const now = new Date().toISOString();
    for (const branchId of ['branch_a', 'branch_b']) {
      sqlite.prepare(`INSERT INTO operations_engine_rules (
        id, business_id, branch_id, domain, rule_code, rule_value_text, rule_value_bps,
        rule_value_minor, effective_from, verification_status, created_at, updated_at
      ) VALUES (?, ?, ?, 'PROJECTS', 'BRANCH_MARKER', ?, 0, NULL, '2026-01-01', 'NEEDS_VERIFICATION', ?, ?)`)
        .run(`rule_${branchId}`, 'biz_projects_scope', branchId, branchId, now, now);
    }

    const rules = await call(env, 'token_projects_scope', 'GET', '/api/v2/projects/rules?branch_id=branch_a', undefined, 'staff_projects_a');
    assert.equal(rules.status, 200);
    assert.deepEqual((rules.json.rules as Array<{branch_id:string}>).map((row) => row.branch_id), ['branch_a']);

    const deniedRuleWrite = await call(env, 'token_projects_scope', 'POST', '/api/v2/projects/rules', {
      branch_id: 'branch_b', rule_code: 'UNAUTHORIZED', idempotency_key: 'rule-branch-b',
    }, 'staff_projects_a');
    assert.equal(deniedRuleWrite.status, 403);
    const deniedProjectCreate = await call(env, 'token_projects_scope', 'POST', '/api/v2/projects', {
      branch_id: 'branch_b', name: 'Unauthorized project', idempotency_key: 'project-branch-b',
    }, 'staff_projects_a');
    assert.equal(deniedProjectCreate.status, 403);

    const response = await call(env, 'token_projects_scope', 'GET', '/api/v2/projects', undefined, 'staff_projects_a');
    assert.equal(response.status, 200);
    const projects = response.json.projects as Array<{
      id: string;
      budget_lines: Array<{ id: string }>;
      milestones: Array<{ id: string }>;
      cost_entries: Array<{ id: string }>;
    }>;
    assert.deepEqual(projects.map((row) => row.id), ['project_a']);
    assert.deepEqual(projects[0].budget_lines.map((row) => row.id), ['budget_project_a']);
    assert.deepEqual(projects[0].milestones.map((row) => row.id), ['milestone_project_a']);
    assert.deepEqual(projects[0].cost_entries.map((row) => row.id), ['cost_project_a']);
    assert.equal((await call(env, 'token_projects_scope', 'GET', '/api/v2/projects?branch_id=branch_b', undefined, 'staff_projects_a')).status, 403);
    assert.equal((await call(env, 'token_projects_scope', 'GET', '/api/v2/projects/project_b/profitability', undefined, 'staff_projects_a')).status, 403);
  } finally {
    sqlite.close();
  }
});

test('project child mutations authorize the parent before idempotency replay', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_projects_replay', 'token_projects_replay');
    seedProject(sqlite, 'biz_projects_replay', 'project_b', 'branch_b');
    seedBranchManager(sqlite, 'biz_projects_replay', 'staff_projects_replay_a');

    const key = 'branch_b:projects:project_b:milestones:foreign-replay';
    sqlite.prepare(`INSERT INTO sync_idempotency (
      business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
    ) VALUES (?, ?, 'project_milestones', 'milestone_secret', 'applied', ?, ?, ?)`).run(
      'biz_projects_replay', key, JSON.stringify({ ok: true, secret: 'must-not-replay' }),
      new Date().toISOString(), Math.floor(Date.now() / 1000) + 3600
    );

    const denied = await call(env, 'token_projects_replay', 'POST', '/api/v2/projects/project_b/milestones', {
      title: 'Unauthorized milestone', idempotency_key: 'foreign-replay',
    }, 'staff_projects_replay_a');
    assert.equal(denied.status, 403);
    assert.notEqual(denied.json.secret, 'must-not-replay');
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM project_milestones WHERE business_id = ? AND title = ?').get('biz_projects_replay', 'Unauthorized milestone') as {n:number}).n, 0);

    for (const [path, body] of [
      ['/api/v2/projects/project_b/costs', { entry_type: 'LABOUR', amount_minor: 100 }],
      ['/api/v2/projects/project_b/recognize-cogs', { amount_minor: 1 }],
      ['/api/v2/projects/project_b/milestones/milestone_project_b/bill', { billing_amount_minor: 1000 }],
    ] as Array<[string, Record<string, unknown>]>) {
      const result = await call(env, 'token_projects_replay', 'POST', path, {
        ...body, idempotency_key: `denied-${path}`,
      }, 'staff_projects_replay_a');
      assert.equal(result.status, 403, path);
    }
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM project_cost_entries WHERE business_id = ? AND project_id = ?').get('biz_projects_replay', 'project_b') as {n:number}).n, 1);
  } finally {
    sqlite.close();
  }
});

test('project direct IDs cannot cross tenant boundaries', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_projects_owner', 'token_projects_owner');
    seedBusiness(sqlite, 'biz_projects_foreign', 'token_projects_foreign');
    seedProject(sqlite, 'biz_projects_foreign', 'project_foreign', 'branch_a');
    seedBranchManager(sqlite, 'biz_projects_owner', 'staff_projects_owner');

    const read = await call(env, 'token_projects_owner', 'GET', '/api/v2/projects/project_foreign/profitability', undefined, 'staff_projects_owner');
    assert.equal(read.status, 404);
    const write = await call(env, 'token_projects_owner', 'POST', '/api/v2/projects/project_foreign/milestones', {
      title: 'Cross-tenant attempt', idempotency_key: 'foreign-project-write',
    }, 'staff_projects_owner');
    assert.equal(write.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM project_milestones WHERE business_id = ? AND title = ?').get('biz_projects_foreign', 'Cross-tenant attempt') as {n:number}).n, 0);
  } finally {
    sqlite.close();
  }
});
