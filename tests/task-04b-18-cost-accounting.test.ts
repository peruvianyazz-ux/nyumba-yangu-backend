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
  const env = { DB: createSqliteD1Adapter(sqlite), JWT_SECRET: hash('maze-task-04b-18-cost-accounting-test'), ENVIRONMENT: 'test', NODE_ENV: 'test' } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, businessId: string, token: string) {
  const now = new Date().toISOString(), nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({ shop_name: businessId, county: 'Nairobi', town: 'Nairobi', business_type: 'retail_duka', branch_ids: ['branch_a', 'branch_b'] });
  sqlite.prepare(`INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(businessId, businessId, profile, `${businessId}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`).run(hash(token), `session_${businessId}`, businessId, nowSec + 3600, now, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(`org_${businessId}`, businessId, businessId, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`entity_${businessId}`, `org_${businessId}`, businessId, businessId, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(businessId, businessId, `org_${businessId}`, `entity_${businessId}`, businessId, now, now);
  for (const [i, branchId] of ['branch_a', 'branch_b'].entries()) sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(businessId, branchId, `entity_${businessId}`, branchId, branchId, i === 0 ? 1 : 0, now, now);
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'tables', 1)`).run(businessId, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now);
}

function seedCostAccounting(sqlite: DatabaseSync, businessId: string) {
  const now = new Date().toISOString();
  for (const branchId of ['branch_a', 'branch_b']) {
    sqlite.prepare(`INSERT INTO cost_centres (id, business_id, legal_entity_id, branch_id, code, name, centre_type, overhead_account_code, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'COST', '5238', 1, 'seed', ?, ?)`).run(`cc_${branchId}`, businessId, `entity_${businessId}`, branchId, `CC-${branchId}`, `Centre ${branchId}`, now, now);
    sqlite.prepare(`INSERT INTO cost_jobs (id, business_id, legal_entity_id, branch_id, job_code, name, start_date, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '2026-12-01', 'seed', ?, ?)`).run(`job_${branchId}`, businessId, `entity_${businessId}`, branchId, `JOB-${branchId}`, `Job ${branchId}`, now, now);
    sqlite.prepare(`INSERT INTO abc_activity_pools (id, business_id, branch_id, code, name, driver_name, period_ym, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Hours', '2026-12', 'seed', ?, ?)`).run(`pool_${branchId}`, businessId, branchId, `POOL-${branchId}`, `Pool ${branchId}`, now, now);
    sqlite.prepare(`INSERT INTO standard_cost_cards (id, business_id, branch_id, sku_id, sku_name, effective_from, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '2026-12-01', 'seed', ?, ?)`).run(`card_${branchId}`, businessId, branchId, `sku_${branchId}`, `SKU ${branchId}`, now, now);
  }
  sqlite.prepare(`INSERT INTO abc_allocations (id, business_id, branch_id, pool_id, target_type, target_id, target_name, period_ym, idempotency_key, created_by, created_at) VALUES ('alloc_branch_b', ?, 'branch_b', 'pool_branch_b', 'JOB', 'job_branch_b', 'Job branch_b', '2026-12', 'seed-alloc-b', 'seed', ?)`).run(businessId, now);
  sqlite.prepare(`INSERT INTO standard_cost_variances (id, business_id, branch_id, card_id, sku_id, period_ym, idempotency_key, created_by, created_at) VALUES ('var_branch_b', ?, 'branch_b', 'card_branch_b', 'sku_branch_b', '2026-12', 'seed-var-b', 'seed', ?)`).run(businessId, now);
  sqlite.prepare(`INSERT INTO vendor_skus (business_id, id, branch_id, sku_code, name, category, unit, cost_price_minor, sell_price_minor, tax_ty_cd, updated_at) VALUES (?, 'sku_branch_b', 'branch_b', 'SKU-B', 'Branch B SKU', 'General', 'unit', 100, 150, 'NONE', ?)`).run(businessId, now);
  sqlite.prepare(`INSERT INTO ar_customers (id, business_id, branch_id, name, created_at, updated_at) VALUES ('customer_branch_b', ?, 'branch_b', 'Branch B Customer', ?, ?)`).run(businessId, now, now);
}

async function call(env: TestEnv, token: string, method: 'GET' | 'POST', path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', 'X-Requested-With': 'maze-web' };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const response = await workerApp.fetch(new Request(`https://maze-04b-18.test${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(body || {}) : undefined }), env);
  const raw = await response.text();
  return { status: response.status, data: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}


const source = readFileSync('worker/modules/costAccounting/routes.ts', 'utf8');
const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');

function route(path: string, method: 'get' | 'post' = 'post'): string {
  const marker = `router.`;
  const routeStart = source.indexOf(`router.${method}('/api/v2/cost-accounting/${path}'`);
  assert.notEqual(routeStart, -1, `missing route ${path}`);
  const start = source.lastIndexOf(marker, routeStart);
  const next = source.indexOf('\n    router.', routeStart);
  return source.slice(start, next < 0 ? source.length : next);
}

function assertBefore(text: string, first: string, second: string, message: string): void {
  const a = text.indexOf(first);
  const b = text.indexOf(second);
  assert.ok(a >= 0, `missing first guard: ${message}`);
  assert.ok(b >= 0, `missing second guard: ${message}`);
  assert.ok(a < b, `guard must precede replay: ${message}`);
}

test('Cost Accounting direct-resource writes validate parent branch before idempotency replay', () => {
  const allocation = route('cost-centres/allocate');
  assertBefore(allocation, "assertResourceBranch(branchId, fromRow.branch_id", "checkIdempotencyReplay", 'source cost centre');
  assertBefore(allocation, "assertResourceBranch(branchId, toRow.branch_id", "checkIdempotencyReplay", 'destination cost centre');

  const jobEntry = route('jobs/:id/entries');
  assertBefore(jobEntry, "'SELECT * FROM cost_jobs WHERE business_id = ? AND id = ? LIMIT 1'", "checkIdempotencyReplay", 'job entry parent lookup');
  assertBefore(jobEntry, "assertResourceBranch(branchId, job.branch_id", "checkIdempotencyReplay", 'job entry branch');

  const abcAllocate = route('abc/allocate');
  assertBefore(abcAllocate, "'SELECT * FROM abc_activity_pools WHERE business_id = ? AND id = ? LIMIT 1'", "checkIdempotencyReplay", 'ABC pool lookup');
  assertBefore(abcAllocate, "assertResourceBranch(branchId, poolRow.branch_id", "checkIdempotencyReplay", 'ABC pool branch');
  assertBefore(abcAllocate, "assertResourceBranch(branchId, job.branch_id", "checkIdempotencyReplay", 'ABC allocation job target');

  const transfer = route('transfer-pricing/post');
  assertBefore(transfer, 'if (policyId && !policyRow)', 'checkIdempotencyReplay', 'transfer policy legal entity');
  assertBefore(transfer, 'await assertCostAccountingSkuBranch', 'checkIdempotencyReplay', 'transfer source SKU');

  const variance = route('standard-costs/variances');
  assertBefore(variance, "'SELECT * FROM standard_cost_cards WHERE business_id = ? AND id = ? LIMIT 1'", "checkIdempotencyReplay", 'standard cost card lookup');
  assertBefore(variance, "assertResourceBranch(branchId, cardRow.branch_id", "checkIdempotencyReplay", 'standard cost card branch');
  assertBefore(variance, "assertResourceBranch(branchId, jobRow.branch_id", "checkIdempotencyReplay", 'variance job branch');
});

test('Cost Accounting branch-owned parent references are checked on create and update', () => {
  const costCentres = route('cost-centres');
  assert.match(costCentres, /SELECT branch_id FROM departments WHERE business_id = \? AND id = \?/);
  assert.match(costCentres, /assertResourceBranch\(branchId, department\.branch_id, 'Department'\)/);
  assert.match(costCentres, /assertResourceBranch\(branchId, existingCentre\.branch_id, 'Existing cost centre'\)/);

  const jobs = route('jobs');
  assert.match(jobs, /SELECT branch_id FROM cost_centres WHERE business_id = \? AND id = \?/);
  assert.match(jobs, /assertResourceBranch\(branchId, costCentre\.branch_id, 'Cost centre'\)/);

  const pools = route('abc/pools');
  assert.match(pools, /assertResourceBranch\(branchId, costCentre\.branch_id, 'Cost centre'\)/);

  const cards = route('standard-costs/cards');
  assert.match(cards, /assertResourceBranch\(branchId, costCentre\.branch_id, 'Cost centre'\)/);
  assert.match(route('rules'), /resolveConsolidatedOrBranchScope\(ctx, null\)/);
  assert.match(route('transfer-pricing/policies'), /resolveConsolidatedOrBranchScope\(ctx, null\)/);
  assert.match(route('rules'), /SELECT business_id FROM cost_accounting_rules WHERE id = \?/);
  assert.match(route('standard-costs/cards'), /SELECT business_id, branch_id FROM standard_cost_cards WHERE id = \?/);
});

test('Cost Accounting route policies retain gateway authorization for all 17 routes', () => {
  const paths = [
    'GET /api/v2/cost-accounting/meta',
    'POST /api/v2/cost-accounting/rules',
    'POST /api/v2/cost-accounting/cost-centres',
    'POST /api/v2/cost-accounting/cost-centres/allocate',
    'GET /api/v2/cost-accounting/profitability',
    'GET /api/v2/cost-accounting/jobs',
    'POST /api/v2/cost-accounting/jobs',
    'POST /api/v2/cost-accounting/jobs/:id/entries',
    'GET /api/v2/cost-accounting/abc',
    'POST /api/v2/cost-accounting/abc/pools',
    'POST /api/v2/cost-accounting/abc/allocate',
    'GET /api/v2/cost-accounting/standard-costs',
    'POST /api/v2/cost-accounting/standard-costs/cards',
    'POST /api/v2/cost-accounting/standard-costs/variances',
    'GET /api/v2/cost-accounting/transfer-pricing',
    'POST /api/v2/cost-accounting/transfer-pricing/policies',
    'POST /api/v2/cost-accounting/transfer-pricing/post',
  ];
  for (const path of paths) assert.ok(policies.includes(`"${path}"`), `missing gateway policy: ${path}`);
  assert.ok(policies.includes('"POST /api/v2/cost-accounting/jobs": {"kind":"business","permission":"ledger.post","branchScope":"branch"}'));
  assert.ok(policies.includes('"GET /api/v2/cost-accounting/jobs": {"kind":"business","permission":"reports.view","branchScope":"consolidated"}'));
  assert.ok(policies.includes('"POST /api/v2/cost-accounting/rules": {"kind":"business","permission":"ledger.post","branchScope":"consolidated"}'));
  assert.match(source, /function assertResourceBranch\([\s\S]*?throw new GuardError\(403, 'FORBIDDEN'/);
});

test('Cost Accounting branch-owned read endpoints do not return other branches data', () => {
  const jobs = route('jobs', 'get');
  assert.match(source, /cost_jobs WHERE business_id = \?[\s\S]*?AND branch_id = \?/);
  assert.match(source, /cost_job_entries[\s\S]*?AND branch_id = \?/);
  assert.match(source, /abc_activity_pools[\s\S]*?AND branch_id = \?/);
  assert.match(source, /abc_allocations[\s\S]*?AND branch_id = \?/);
  assert.match(source, /standard_cost_cards[\s\S]*?AND branch_id = \?/);
  assert.match(source, /standard_cost_variances[\s\S]*?AND branch_id = \?/);
  assert.match(source, /AND \(from_branch_id = \? OR to_branch_id = \?\)/);
  assert.match(source, /Profitability reporting requires business, entity, or organisation scope/);
  assert.match(source, /Cost accounting metadata requires business, entity, or organisation scope/);
  assert.match(jobs, /resolveConsolidatedOrBranchScope\(ctx, url\.searchParams\.get\('branch_id'\)\)/);
});

test('Cost Accounting denies cross-branch parent resources and filters branch-owned reads', async () => {
  const { sqlite, env } = setup();
  const businessId = 'biz_cost_18', token = 'token_cost_18', staffId = 'staff_cost_18';
  try {
    seedBusiness(sqlite, businessId, token);
    seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
    sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE id = ? AND business_id = ?")
      .run(`ra_${businessId}_${staffId}`, businessId);
    seedCostAccounting(sqlite, businessId);
    const seededAt = new Date().toISOString();
    sqlite.prepare(`INSERT INTO cost_accounting_rules (id, business_id, rule_code, effective_from, created_at, updated_at) VALUES ('foreign_rule_global_id', 'biz_other_cost_18', 'OTHER_RULE', '2026-01-01', ?, ?)`).run(seededAt, seededAt);
    sqlite.prepare(`INSERT INTO standard_cost_cards (id, business_id, branch_id, sku_id, sku_name, effective_from, created_by, created_at, updated_at) VALUES ('foreign_card_global_id', 'biz_other_cost_18', 'main', 'sku_foreign', 'Foreign card', '2026-01-01', 'seed', ?, ?)`).run(seededAt, seededAt);

    const denied = [
      ['/api/v2/cost-accounting/jobs', { branch_id: 'branch_a', job_code: 'CROSS-CENTRE', name: 'Bad job', cost_centre_id: 'cc_branch_b', idempotency_key: 'cost-job-cross-centre' }],
      ['/api/v2/cost-accounting/jobs/job_branch_b/entries', { branch_id: 'branch_a', entry_type: 'MATERIAL', amount_minor: 500, idempotency_key: 'cost-job-entry-foreign' }],
      ['/api/v2/cost-accounting/cost-centres/allocate', { branch_id: 'branch_a', from_cost_centre_id: 'cc_branch_a', to_cost_centre_id: 'cc_branch_b', amount_minor: 500, idempotency_key: 'cost-centre-cross-allocation' }],
      ['/api/v2/cost-accounting/abc/allocate', { branch_id: 'branch_a', pool_id: 'pool_branch_b', targets: [{ target_type: 'JOB', target_id: 'job_branch_a', driver_qty_milli: 1000 }], idempotency_key: 'abc-foreign-pool' }],
      ['/api/v2/cost-accounting/standard-costs/variances', { branch_id: 'branch_a', card_id: 'card_branch_b', idempotency_key: 'variance-foreign-card' }],
      ['/api/v2/cost-accounting/jobs', { branch_id: 'branch_a', job_code: 'FOREIGN-CUSTOMER', name: 'Bad customer job', customer_id: 'customer_branch_b', idempotency_key: 'foreign-customer-job' }],
      ['/api/v2/cost-accounting/standard-costs/cards', { branch_id: 'branch_a', sku_id: 'sku_branch_b', sku_name: 'Foreign SKU', effective_from: '2026-12-01', idempotency_key: 'foreign-sku-card' }],
      ['/api/v2/cost-accounting/abc/allocate', { branch_id: 'branch_a', pool_id: 'pool_branch_a', targets: [{ target_type: 'PRODUCT', target_id: 'sku_branch_b', driver_qty_milli: 1000 }], idempotency_key: 'foreign-product-target' }],
      ['/api/v2/cost-accounting/abc/allocate', { branch_id: 'branch_a', pool_id: 'pool_branch_a', targets: [{ target_type: 'CUSTOMER', target_id: 'customer_branch_b', driver_qty_milli: 1000 }], idempotency_key: 'foreign-customer-target' }],
      ['/api/v2/cost-accounting/rules', { rule_code: 'CROSS-BRANCH', effective_from: '2026-12-01', idempotency_key: 'branch-rule-config' }],
      ['/api/v2/cost-accounting/transfer-pricing/policies', { code: 'CROSS-BRANCH', name: 'Policy', idempotency_key: 'branch-policy-config' }],
    ] as const;
    for (const [path, body] of denied) {
      const response = await call(env, token, 'POST', path, body, staffId);
      assert.equal(response.status, 403, `${path}: ${response.status} ${JSON.stringify(response.data)}`);
    }

    const foreignRuleCollision = await call(env, token, 'POST', '/api/v2/cost-accounting/rules', {
      id: 'foreign_rule_global_id', rule_code: 'COLLISION', effective_from: '2026-12-01', idempotency_key: 'foreign-rule-id-collision',
    });
    assert.equal(foreignRuleCollision.status, 404);
    assert.equal((sqlite.prepare("SELECT business_id FROM cost_accounting_rules WHERE id = 'foreign_rule_global_id'").get() as { business_id: string }).business_id, 'biz_other_cost_18');
    const foreignCardCollision = await call(env, token, 'POST', '/api/v2/cost-accounting/standard-costs/cards', {
      id: 'foreign_card_global_id', branch_id: 'branch_a', sku_id: 'sku_branch_a', sku_name: 'Collision', effective_from: '2026-12-01', idempotency_key: 'foreign-card-id-collision',
    }, staffId);
    assert.equal(foreignCardCollision.status, 404);
    assert.equal((sqlite.prepare("SELECT business_id FROM standard_cost_cards WHERE id = 'foreign_card_global_id'").get() as { business_id: string }).business_id, 'biz_other_cost_18');

    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM cost_jobs WHERE business_id = ?').get(businessId) as { n: number }).n, 2);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM cost_job_entries WHERE business_id = ?').get(businessId) as { n: number }).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM cost_centre_allocations WHERE business_id = ?').get(businessId) as { n: number }).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM abc_allocations WHERE business_id = ?').get(businessId) as { n: number }).n, 1);
    assert.equal((sqlite.prepare('SELECT branch_id FROM abc_allocations WHERE business_id = ?').get(businessId) as { branch_id: string }).branch_id, 'branch_b');
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM standard_cost_variances WHERE business_id = ?').get(businessId) as { n: number }).n, 1);
    assert.equal((sqlite.prepare('SELECT branch_id FROM standard_cost_variances WHERE business_id = ?').get(businessId) as { branch_id: string }).branch_id, 'branch_b');
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE business_id = ?').get(businessId) as { n: number }).n, 0);
    const foreignSkuTransfer = await call(env, token, 'POST', '/api/v2/cost-accounting/transfer-pricing/post', {
      from_branch_id: 'branch_a', to_branch_id: 'branch_b', sku_id: 'sku_branch_b', base_cost_minor: 500, idempotency_key: 'foreign-sku-transfer',
    });
    assert.equal(foreignSkuTransfer.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM branch_transfer_pricings WHERE business_id = ?').get(businessId) as { n: number }).n, 0);

    const jobs = await call(env, token, 'GET', '/api/v2/cost-accounting/jobs', undefined, staffId);
    assert.equal(jobs.status, 200);
    assert.deepEqual((jobs.data.jobs as Array<{ job: { id: string } }>).map((x) => x.job.id), ['job_branch_a']);

    const abc = await call(env, token, 'GET', '/api/v2/cost-accounting/abc?period_ym=2026-12', undefined, staffId);
    assert.equal(abc.status, 200);
    assert.deepEqual((abc.data.pools as Array<{ id: string }>).map((x) => x.id), ['pool_branch_a']);
    assert.deepEqual(abc.data.allocations, []);

    const standard = await call(env, token, 'GET', '/api/v2/cost-accounting/standard-costs?period_ym=2026-12', undefined, staffId);
    assert.equal(standard.status, 200);
    assert.deepEqual((standard.data.cards as Array<{ id: string }>).map((x) => x.id), ['card_branch_a']);
    assert.deepEqual(standard.data.variances, []);

    const meta = await call(env, token, 'GET', '/api/v2/cost-accounting/meta', undefined, staffId);
    assert.equal(meta.status, 403);
    const profitability = await call(env, token, 'GET', '/api/v2/cost-accounting/profitability?period_ym=2026-12', undefined, staffId);
    assert.equal(profitability.status, 403);
  } finally {
    sqlite.close();
  }
});
