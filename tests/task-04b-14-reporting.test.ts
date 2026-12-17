import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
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
  const env = { DB: createSqliteD1Adapter(sqlite), JWT_SECRET: hash('maze-task-04b-14-reporting-test-jwt'), ENVIRONMENT: 'test', NODE_ENV: 'test' } as unknown as TestEnv;
  return { sqlite, env };
}
function seedBusiness(sqlite: DatabaseSync, id: string, token: string) {
  const now = new Date().toISOString(), nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({ shop_name: id, county: 'Nairobi', town: 'Nairobi', business_type: 'retail_duka', branch_ids: ['branch_a', 'branch_b'] });
  sqlite.prepare(`INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(id, id, profile, `${id}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`).run(hash(token), `session_${id}`, id, nowSec + 3600, now, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(`org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`entity_${id}`, `org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(id, id, `org_${id}`, `entity_${id}`, id, now, now);
  for (const [i, branch] of ['branch_a', 'branch_b'].entries()) sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(id, branch, `entity_${id}`, branch, branch, i === 0 ? 1 : 0, now, now);
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'tables', 1)`).run(id, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now);
}
function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE id = ? AND business_id = ?").run(`ra_${businessId}_${staffId}`, businessId);
}
async function call(env: TestEnv, token: string, method: string, path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', 'X-Requested-With': 'maze-web' };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-14.test${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('reporting configuration is consolidated-only for branch-restricted staff', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_reporting', 'token_reporting');
    seedBranchManager(sqlite, 'biz_reporting', 'staff_reporting_a');
    const requests: Array<[string, string, Record<string, unknown>?]> = [
      ['GET', '/api/v2/reporting/policies'],
      ['POST', '/api/v2/reporting/policies', { legal_entity_id: 'entity_biz_reporting', idempotency_key: 'branch-policy' }],
      ['POST', '/api/v2/reporting/rules', { rule_code: 'BRANCH_RULE', idempotency_key: 'branch-rule' }],
      ['POST', '/api/v2/reporting/notes', { legal_entity_id: 'entity_biz_reporting', note_code: 'BRANCH_NOTE', title: 'Branch note', narrative: 'No write', idempotency_key: 'branch-note' }],
    ];
    for (const [method, path, body] of requests) assert.equal((await call(env, 'token_reporting', method, path, body, 'staff_reporting_a')).status, 403, `${method} ${path}`);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM reporting_policy_rules WHERE business_id = ? AND rule_code = ?').get('biz_reporting', 'BRANCH_RULE') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM entity_note_disclosures WHERE business_id = ? AND note_code = ?').get('biz_reporting', 'BRANCH_NOTE') as {n:number}).n, 0);
  } finally { sqlite.close(); }
});

test('reporting policy and rule IDs cannot overwrite another business', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_reporting_a', 'token_reporting_a');
    seedBusiness(sqlite, 'biz_reporting_b', 'token_reporting_b');
    const policyId = 'reporting_policy_foreign_b';
    const ruleId = 'reporting_rule_foreign_b';
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO entity_accounting_policies (id, business_id, legal_entity_id, effective_from, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).run(policyId, 'biz_reporting_b', 'entity_biz_reporting_b', '2024-01-01', now, now);
    sqlite.prepare(`INSERT INTO reporting_policy_rules (id, business_id, rule_code, effective_from, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).run(ruleId, 'biz_reporting_b', 'FOREIGN_RULE', '2024-01-01', now, now);
    const beforePolicy = sqlite.prepare('SELECT business_id, legal_entity_id, reporting_framework FROM entity_accounting_policies WHERE id = ?').get(policyId) as Record<string, unknown>;
    const beforeRule = sqlite.prepare('SELECT business_id, rule_code, rule_value_text FROM reporting_policy_rules WHERE id = ?').get(ruleId) as Record<string, unknown>;
    const policy = await call(env, 'token_reporting_a', 'POST', '/api/v2/reporting/policies', { id: policyId, legal_entity_id: 'entity_biz_reporting_a', reporting_framework: 'MANAGEMENT', effective_from: '2026-01-01', idempotency_key: 'foreign-policy-id' });
    assert.equal(policy.status, 409);
    const rule = await call(env, 'token_reporting_a', 'POST', '/api/v2/reporting/rules', { id: ruleId, rule_code: 'ATTACK_RULE', rule_value_text: 'overwritten', idempotency_key: 'foreign-rule-id' });
    assert.equal(rule.status, 409);

    const ownPolicy = await call(env, 'token_reporting_a', 'POST', '/api/v2/reporting/policies', { id: 'reporting_policy_own_a', legal_entity_id: 'entity_biz_reporting_a', reporting_framework: 'IFRS_SME', effective_from: '2026-01-01', idempotency_key: 'own-policy-id' });
    assert.equal(ownPolicy.status, 200);
    const ownRule = await call(env, 'token_reporting_a', 'POST', '/api/v2/reporting/rules', { id: 'reporting_rule_own_a', rule_code: 'OWN_RULE', rule_value_text: 'valid', idempotency_key: 'own-rule-id' });
    assert.equal(ownRule.status, 200);
    assert.deepEqual({ ...(sqlite.prepare('SELECT business_id, legal_entity_id, reporting_framework FROM entity_accounting_policies WHERE id = ?').get(policyId) as Record<string, unknown>) }, { ...beforePolicy });
    assert.deepEqual({ ...(sqlite.prepare('SELECT business_id, rule_code, rule_value_text FROM reporting_policy_rules WHERE id = ?').get(ruleId) as Record<string, unknown>) }, { ...beforeRule });
  } finally { sqlite.close(); }
});

test('reporting notes reject legal entities owned by another business', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_reporting_a', 'token_reporting_a');
    seedBusiness(sqlite, 'biz_reporting_b', 'token_reporting_b');
    const response = await call(env, 'token_reporting_a', 'POST', '/api/v2/reporting/notes', { legal_entity_id: 'entity_biz_reporting_b', note_code: 'FOREIGN_ENTITY_NOTE', title: 'Foreign note', narrative: 'Must not be written', idempotency_key: 'foreign-entity-note' });
    assert.equal(response.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM entity_note_disclosures WHERE note_code = ?').get('FOREIGN_ENTITY_NOTE') as {n:number}).n, 0);
    const ownNote = await call(env, 'token_reporting_a', 'POST', '/api/v2/reporting/notes', { legal_entity_id: 'entity_biz_reporting_a', note_code: 'OWN_ENTITY_NOTE', title: 'Own entity note', narrative: 'Valid same-tenant disclosure', idempotency_key: 'own-entity-note' });
    assert.equal(ownNote.status, 200);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM entity_note_disclosures WHERE business_id = ? AND note_code = ?').get('biz_reporting_a', 'OWN_ENTITY_NOTE') as {n:number}).n, 1);
  } finally { sqlite.close(); }
});

test('statements and drilldown default to assigned branch and reject another branch', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_reporting_scope', 'token_reporting_scope');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)`).run('entity_reporting_scope_b', 'org_biz_reporting_scope', 'biz_reporting_scope', 'Secondary Entity', now, now);
    sqlite.prepare(`UPDATE branches SET legal_entity_id = ? WHERE business_id = ? AND id = 'branch_b'`).run('entity_reporting_scope_b', 'biz_reporting_scope');
    seedBranchManager(sqlite, 'biz_reporting_scope', 'staff_reporting_scope_a');
    const statement = await call(env, 'token_reporting_scope', 'GET', '/api/v2/reporting/statements?period_ym=2026-12', undefined, 'staff_reporting_scope_a');
    assert.equal(statement.status, 200);
    assert.equal((statement.json.report as Record<string, unknown>).branch_id, 'branch_a');
    assert.deepEqual((statement.json.branches as Array<{id:string}>).map((row) => row.id), ['branch_a']);
    assert.deepEqual((statement.json.entities as Array<{id:string}>).map((row) => row.id), ['entity_biz_reporting_scope']);
    assert.equal((await call(env, 'token_reporting_scope', 'GET', '/api/v2/reporting/statements?period_ym=2026-12&branch_id=branch_b', undefined, 'staff_reporting_scope_a')).status, 403);
    assert.equal((await call(env, 'token_reporting_scope', 'GET', '/api/v2/reporting/statements?period_ym=2026-12&legal_entity_id=entity_reporting_scope_b', undefined, 'staff_reporting_scope_a')).status, 403);
    assert.equal((await call(env, 'token_reporting_scope', 'GET', '/api/v2/reporting/drilldown?account_code=1000&period_ym=2026-12', undefined, 'staff_reporting_scope_a')).status, 200);
    assert.equal((await call(env, 'token_reporting_scope', 'GET', '/api/v2/reporting/drilldown?account_code=1000&period_ym=2026-12&branch_id=branch_b', undefined, 'staff_reporting_scope_a')).status, 403);
    assert.equal((await call(env, 'token_reporting_scope', 'GET', '/api/v2/reporting/drilldown?account_code=1000&period_ym=2026-12&legal_entity_id=entity_reporting_scope_b', undefined, 'staff_reporting_scope_a')).status, 403);
  } finally { sqlite.close(); }
});

test('entity-scoped reporting access cannot read or replay another entity', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_reporting_entity', 'token_reporting_entity');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)`).run('entity_reporting_entity_b', 'org_biz_reporting_entity', 'biz_reporting_entity', 'Restricted Secondary Entity', now, now);
    seedTestStaff(sqlite, { businessId: 'biz_reporting_entity', staffId: 'staff_reporting_entity_a', role: 'manager' });
    sqlite.prepare("UPDATE role_assignments SET scope_type = 'entity', scope_id = 'entity_biz_reporting_entity' WHERE id = ? AND business_id = ?").run('ra_biz_reporting_entity_staff_reporting_entity_a', 'biz_reporting_entity');
    sqlite.prepare(`INSERT INTO entity_accounting_policies (id, business_id, legal_entity_id, effective_from, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).run('policy_entity_a', 'biz_reporting_entity', 'entity_biz_reporting_entity', '2026-01-01', now, now);
    sqlite.prepare(`INSERT INTO entity_accounting_policies (id, business_id, legal_entity_id, effective_from, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).run('policy_entity_b', 'biz_reporting_entity', 'entity_reporting_entity_b', '2026-01-01', now, now);
    sqlite.prepare(`INSERT INTO reporting_policy_rules (id, business_id, legal_entity_id, rule_code, effective_from, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run('rule_entity_b', 'biz_reporting_entity', 'entity_reporting_entity_b', 'ENTITY_B_RULE', '2026-01-01', now, now);
    sqlite.prepare(`INSERT INTO sync_idempotency (business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at) VALUES (?, ?, 'entity_accounting_policies', ?, 'applied', ?, ?, ?)`).run('biz_reporting_entity', 'entity-b-secret-replay', 'policy_entity_b', JSON.stringify({ ok: true, legal_entity_id: 'entity_reporting_entity_b', secret: 'entity-b-secret' }), now, Math.floor(Date.now() / 1000) + 3600);

    const policies = await call(env, 'token_reporting_entity', 'GET', '/api/v2/reporting/policies', undefined, 'staff_reporting_entity_a');
    assert.equal(policies.status, 200);
    assert.deepEqual((policies.json.entities as Array<{id:string}>).map((row) => row.id), ['entity_biz_reporting_entity']);
    assert.deepEqual((policies.json.policies as Array<{id:string}>).map((row) => row.id), ['policy_entity_a']);

    const crossEntityPolicyId = await call(env, 'token_reporting_entity', 'POST', '/api/v2/reporting/policies', { id: 'policy_entity_b', legal_entity_id: 'entity_biz_reporting_entity', effective_from: '2026-02-01', idempotency_key: 'cross-entity-policy-id' }, 'staff_reporting_entity_a');
    assert.equal(crossEntityPolicyId.status, 409);
    const crossEntityRuleId = await call(env, 'token_reporting_entity', 'POST', '/api/v2/reporting/rules', { id: 'rule_entity_b', legal_entity_id: 'entity_biz_reporting_entity', rule_code: 'ATTEMPTED_REASSIGN', idempotency_key: 'cross-entity-rule-id' }, 'staff_reporting_entity_a');
    assert.equal(crossEntityRuleId.status, 409);
    assert.equal((sqlite.prepare('SELECT legal_entity_id FROM reporting_policy_rules WHERE id = ?').get('rule_entity_b') as {legal_entity_id:string}).legal_entity_id, 'entity_reporting_entity_b');

    const replay = await call(env, 'token_reporting_entity', 'POST', '/api/v2/reporting/policies', { legal_entity_id: 'entity_reporting_entity_b', effective_from: '2026-01-01', idempotency_key: 'entity-b-secret-replay' }, 'staff_reporting_entity_a');
    assert.equal(replay.status, 403);
    assert.equal(replay.json.secret, undefined);

    const mismatchedReplay = await call(env, 'token_reporting_entity', 'POST', '/api/v2/reporting/policies', { legal_entity_id: 'entity_biz_reporting_entity', effective_from: '2026-02-01', idempotency_key: 'entity-b-secret-replay' }, 'staff_reporting_entity_a');
    assert.equal(mismatchedReplay.status, 403);
    assert.equal(mismatchedReplay.json.secret, undefined);

    const crossOperationReplay = await call(env, 'token_reporting_entity', 'POST', '/api/v2/reporting/rules', { legal_entity_id: 'entity_biz_reporting_entity', rule_code: 'REPLAY_CONFLICT', idempotency_key: 'entity-b-secret-replay' }, 'staff_reporting_entity_a');
    assert.equal(crossOperationReplay.status, 409);
    assert.equal(crossOperationReplay.json.secret, undefined);

    const statement = await call(env, 'token_reporting_entity', 'GET', '/api/v2/reporting/statements?period_ym=2026-12', undefined, 'staff_reporting_entity_a');
    assert.equal(statement.status, 200);
    assert.equal((statement.json.report as Record<string, unknown>).legal_entity_id, 'entity_biz_reporting_entity');
    assert.equal((await call(env, 'token_reporting_entity', 'GET', '/api/v2/reporting/statements?period_ym=2026-12&legal_entity_id=entity_reporting_entity_b', undefined, 'staff_reporting_entity_a')).status, 403);
  } finally { sqlite.close(); }
});

test('reporting handlers retain tenant, entity and branch predicates', () => {
  const source = readFileSync('worker/modules/reporting/routes.ts', 'utf8');
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  assert.ok(source.includes('function requireConsolidatedReportingAccess'));
  assert.ok(source.includes('SELECT id FROM legal_entities WHERE id = ? AND business_id = ? LIMIT 1'));
  assert.ok(source.includes('WHERE business_id = ? AND legal_entity_id = ? AND effective_from = ?'));
  assert.ok(source.includes('jl.branch_id = ?'));
  assert.ok(source.includes("resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'))"));
  assert.ok(policies.includes('"GET /api/v2/reporting/policies": {"kind":"business","permission":"reports.view","branchScope":"consolidated"}'));
  assert.ok(policies.includes('"GET /api/v2/reporting/statements": {"kind":"business","permission":"reports.view","branchScope":"consolidated"}'));
  assert.ok(policies.includes('"GET /api/v2/reporting/drilldown": {"kind":"business","permission":"reports.view","branchScope":"consolidated"}'));
});
