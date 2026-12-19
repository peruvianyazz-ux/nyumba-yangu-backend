import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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
    JWT_SECRET: hash('maze-task-04b-21-budget-capital-test-jwt'),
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
    business_type: 'retail_duka',
    branch_ids: ['branch_a', 'branch_b'],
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

async function call(
  env: TestEnv,
  token: string,
  method: string,
  path: string,
  body?: Record<string, unknown>,
  staffId?: string
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-21.test${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('budgets and capital projects enforce branch visibility and linked-resource authorization', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_budget_scope', 'token_budget_scope');
    const createBudgetA = await call(env, 'token_budget_scope', 'POST', '/api/v2/budgets', {
      id: 'budget_branch_a',
      branch_id: 'branch_a',
      name: 'Branch A budget',
      idempotency_key: 'budget-a-create',
    });
    assert.equal(createBudgetA.status, 200);
    const createBudgetB = await call(env, 'token_budget_scope', 'POST', '/api/v2/budgets', {
      id: 'budget_branch_b',
      branch_id: 'branch_b',
      name: 'Branch B budget',
      idempotency_key: 'budget-b-create',
    });
    assert.equal(createBudgetB.status, 200);

    const createProjectA = await call(env, 'token_budget_scope', 'POST', '/api/v2/capital/projects', {
      id: 'project_branch_a',
      branch_id: 'branch_a',
      name: 'Branch A project',
      periodic_cash_flows_minor: [1000],
      idempotency_key: 'project-a-create',
    });
    assert.equal(createProjectA.status, 200);
    const createProjectB = await call(env, 'token_budget_scope', 'POST', '/api/v2/capital/projects', {
      id: 'project_branch_b',
      branch_id: 'branch_b',
      budget_id: 'budget_branch_b',
      name: 'Branch B project',
      periodic_cash_flows_minor: [1000],
      idempotency_key: 'project-b-create',
    });
    assert.equal(createProjectB.status, 200);

    seedBranchManager(sqlite, 'biz_budget_scope', 'staff_budget_branch_a');
    assert.equal((await call(env, 'token_budget_scope', 'GET', '/api/v2/budgets/meta', undefined, 'staff_budget_branch_a')).status, 403);
    assert.equal((await call(env, 'token_budget_scope', 'POST', '/api/v2/budgets/rules', {
      rule_code: 'BRANCH_CANNOT_WRITE_GLOBAL_RULE',
      idempotency_key: 'branch-global-rule',
    }, 'staff_budget_branch_a')).status, 403);

    const budgets = await call(env, 'token_budget_scope', 'GET', '/api/v2/budgets', undefined, 'staff_budget_branch_a');
    assert.equal(budgets.status, 200);
    const visibleBudgets = (budgets.json.budgets as Array<{ id: string }>).map((row) => row.id);
    assert.deepEqual(visibleBudgets, ['budget_branch_a']);
    assert.equal((await call(env, 'token_budget_scope', 'GET', '/api/v2/budgets?branch_id=branch_b', undefined, 'staff_budget_branch_a')).status, 403);

    const projects = await call(env, 'token_budget_scope', 'GET', '/api/v2/capital/projects', undefined, 'staff_budget_branch_a');
    assert.equal(projects.status, 200);
    const visibleProjects = (projects.json.projects as Array<{ id: string }>).map((row) => row.id);
    assert.deepEqual(visibleProjects, ['project_branch_a']);

    assert.equal((await call(env, 'token_budget_scope', 'POST', '/api/v2/budgets/budget_branch_b/commentary', {
      management_commentary: 'unauthorized',
      idempotency_key: 'cross-branch-commentary',
    }, 'staff_budget_branch_a')).status, 403);
    assert.equal((await call(env, 'token_budget_scope', 'POST', '/api/v2/budgets/budget_branch_b/post-event', {
      amount_minor: 100,
      idempotency_key: 'cross-branch-event',
    }, 'staff_budget_branch_a')).status, 403);
    assert.equal((await call(env, 'token_budget_scope', 'POST', '/api/v2/capital/projects/project_branch_b/approve', {
      idempotency_key: 'cross-branch-approve',
    }, 'staff_budget_branch_a')).status, 403);
  } finally {
    sqlite.close();
  }
});

test('budget and capital project IDs cannot overwrite resources owned by another tenant', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_budget_owner_a', 'token_budget_owner_a');
    seedBusiness(sqlite, 'biz_budget_owner_b', 'token_budget_owner_b');
    const foreignBudget = await call(env, 'token_budget_owner_b', 'POST', '/api/v2/budgets', {
      id: 'foreign_budget_id',
      branch_id: 'branch_a',
      name: 'Tenant B budget',
      idempotency_key: 'foreign-budget-create',
    });
    assert.equal(foreignBudget.status, 200);
    const foreignProject = await call(env, 'token_budget_owner_b', 'POST', '/api/v2/capital/projects', {
      id: 'foreign_project_id',
      branch_id: 'branch_a',
      name: 'Tenant B project',
      periodic_cash_flows_minor: [1000],
      idempotency_key: 'foreign-project-create',
    });
    assert.equal(foreignProject.status, 200);

    const budgetCollision = await call(env, 'token_budget_owner_a', 'POST', '/api/v2/budgets', {
      id: 'foreign_budget_id',
      branch_id: 'branch_a',
      name: 'Overwrite attempt',
      idempotency_key: 'foreign-budget-overwrite',
    });
    assert.equal(budgetCollision.status, 409);

    const projectCollision = await call(env, 'token_budget_owner_a', 'POST', '/api/v2/capital/projects', {
      id: 'foreign_project_id',
      branch_id: 'branch_a',
      name: 'Overwrite attempt',
      periodic_cash_flows_minor: [2000],
      idempotency_key: 'foreign-project-overwrite',
    });
    assert.equal(projectCollision.status, 409);
    assert.equal((sqlite.prepare('SELECT business_id, name FROM budgets WHERE id = ?').get('foreign_budget_id') as {business_id:string;name:string}).business_id, 'biz_budget_owner_b');
    assert.equal((sqlite.prepare('SELECT business_id, name FROM capital_projects WHERE id = ?').get('foreign_project_id') as {business_id:string;name:string}).business_id, 'biz_budget_owner_b');
  } finally {
    sqlite.close();
  }
});


test('budget multi-line department ownership checks use bounded set-based reads', () => {
  const source = readFileSync(new URL('../worker/modules/budgets/routes.ts', import.meta.url), 'utf8');
  const start = source.indexOf("router.post('/api/v2/budgets'");
  const end = source.indexOf("router.get('/api/v2/capital/projects'", start);
  const handler = source.slice(start, end);
  const checksStart = handler.indexOf('const departmentChecks');
  const checksEnd = handler.indexOf('let totalBudgetMinor', checksStart);
  const checks = handler.slice(checksStart, checksEnd);
  assert.ok(checks.includes('assertDepartmentsBelongToBranches'));
  assert.ok(!checks.includes('await assertDepartmentBelongsToBranch'));
  assert.ok(source.includes('id IN ('));
});
