import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];
const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256('maze-04b-16-energy-solar-test-secret'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedEnergyBusiness(sqlite: DatabaseSync, businessId: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: 'Energy Test Business',
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'Energy',
    tax_regime: 'vat_registered',
    branch_ids: ['main', 'branch_b'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const state = JSON.stringify({
    skus: [], sales: [], restocks: [], dispatches: [],
    subscription_tier: 'enterprise', subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`)
    .run(businessId, businessId, profile, `${businessId}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'test', ?, ?)`)
    .run(sha256(token), `sess_${businessId}`, businessId, nowSec + 86_400, now, now);
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'dual', 1)`).run(businessId, state, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, 'Energy Test Business', ?, ?)`).run(`org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, 'Energy Test Business', 1, ?, ?)`)
    .run(`entity_${businessId}`, `org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Energy', 'Energy Test Business', 'ACTIVE', ?, ?)`)
    .run(businessId, businessId, `org_${businessId}`, `entity_${businessId}`, now, now);
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`)
    .run(businessId, `entity_${businessId}`, now, now);
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'branch_b', ?, 'B', 'Branch B', 0, 1, ?, ?)`)
    .run(businessId, `entity_${businessId}`, now, now);
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main' WHERE id = ? AND business_id = ?")
    .run(`ra_${businessId}_${staffId}`, businessId);
}

async function call(
  env: TestEnv,
  token: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  staffId?: string
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  if (staffId) {
    headers['x-staff-id'] = staffId;
    Object.assign(headers, await signStaffHeaders(env, headers));
  }
  const response = await workerApp.fetch(
    new Request(`https://maze-energy.test${path}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
    }),
    env,
  );
  const raw = await response.text();
  return { status: response.status, data: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

function seedQuote(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO energy_solar_quotes (
    id, business_id, branch_id, quote_no, customer_name, idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test Customer', ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, `Q-${id}`, `seed-${id}`, now, now);
}

function seedBomLine(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, quoteId: string, lineSeq = 1) {
  sqlite.prepare(`INSERT INTO energy_solar_quote_bom_lines (
    id, business_id, branch_id, quote_id, line_seq, component_type, item_name, qty,
    unit_cost_minor, unit_price_minor, line_cost_minor, line_total_minor
  ) VALUES (?, ?, ?, ?, ?, 'PANEL', 'Test panel', 1, 100, 200, 100, 200)`)
    .run(id, businessId, branchId, quoteId, lineSeq);
}

function seedProject(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO energy_install_projects (
    id, business_id, branch_id, project_no, project_name, customer_name, start_date,
    idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test project', 'Test Customer', '2026-12-17', ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, `P-${id}`, `seed-${id}`, now, now);
}

function seedMilestone(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, projectId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO energy_install_milestones (
    id, business_id, branch_id, project_id, milestone_seq, title,
    idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 1, 'Test milestone', ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, projectId, `seed-${id}`, now, now);
}

function seedEquipment(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, serial: string, projectId?: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO energy_equipment_register (
    id, business_id, branch_id, serial_no, brand_model, project_id,
    idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test inverter', ?, ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, serial, projectId || null, `seed-${id}`, now, now);
}

function seedMaintenance(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, projectId?: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO energy_maintenance_contracts (
    id, business_id, branch_id, contract_no, site_name, customer_name, project_id,
    start_date, next_service_date, idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test site', 'Test Customer', ?, '2026-12-01', '2027-01-01', ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, `MC-${id}`, projectId || null, `seed-${id}`, now, now);
}

function seedPaygPlan(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, serial = 'SERIAL-B') {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO energy_payg_plans (
    id, business_id, branch_id, account_no, customer_name, equipment_serial,
    principal_minor, balance_minor, start_date, next_due_date, idempotency_key,
    created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test Customer', ?, 10000, 10000, '2026-11-01', '2026-11-30', ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, `PAYG-${id}`, serial, `seed-${id}`, now, now);
}

function seedCylinder(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO energy_lpg_cylinders (
    id, business_id, branch_id, brand_name, full_qty, created_at, updated_at
  ) VALUES (?, ?, ?, 'Test LPG', 5, ?, ?)`)
    .run(id, businessId, branchId, now, now);
}

function seedPump(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO energy_fuel_pumps (
    id, business_id, branch_id, pump_code, nozzle_code, current_meter_ml, created_at, updated_at
  ) VALUES (?, ?, ?, 'PUMP-B', 'N1', 100000, ?, ?)`)
    .run(id, businessId, branchId, now, now);
}

test('Energy Solar bootstrap returns only the selected branch and its own nested records/policies', async () => {
  const { sqlite, env } = setup();
  try {
    seedEnergyBusiness(sqlite, 'biz_energy_bootstrap', 'token_energy_bootstrap');
    seedBranchManager(sqlite, 'biz_energy_bootstrap', 'staff_energy_bootstrap');
    seedQuote(sqlite, 'biz_energy_bootstrap', 'quote_main', 'main');
    seedQuote(sqlite, 'biz_energy_bootstrap', 'quote_b', 'branch_b');
    seedBomLine(sqlite, 'biz_energy_bootstrap', 'line_main', 'main', 'quote_main');
    seedBomLine(sqlite, 'biz_energy_bootstrap', 'line_b', 'branch_b', 'quote_b');
    seedBomLine(sqlite, 'biz_energy_bootstrap', 'line_wrong_parent', 'main', 'quote_b', 2);

    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO energy_policy_rules (
      id, business_id, branch_id, rule_key, value_int, effective_from,
      verification_status, active, created_at, updated_at
    ) VALUES ('policy_branch_b', 'biz_energy_bootstrap', 'branch_b', 'PAYG_GRACE_DAYS', 99,
      '2026-01-01', 'VERIFIED', 1, ?, ?)`).run(now, now);

    const response = await call(
      env, 'token_energy_bootstrap', 'GET',
      '/api/v2/energy-solar/bootstrap?branch_id=main',
      undefined, 'staff_energy_bootstrap'
    );
    assert.equal(response.status, 200);
    assert.deepEqual((response.data.quotes as Array<{id:string}>).map((row) => row.id), ['quote_main']);
    assert.deepEqual((response.data.bom_lines as Array<{id:string}>).map((row) => row.id), ['line_main']);
    const policies = response.data.policies as Array<{branch_id:string}>;
    assert.ok(policies.every((row) => row.branch_id === 'main' || row.branch_id === '*'));
    assert.ok(!policies.some((row) => row.branch_id === 'branch_b'));
  } finally {
    sqlite.close();
  }
});

test('branch-restricted Energy staff cannot mutate foreign-branch parent resources', async () => {
  const { sqlite, env } = setup();
  try {
    seedEnergyBusiness(sqlite, 'biz_energy_foreign', 'token_energy_foreign');
    seedBranchManager(sqlite, 'biz_energy_foreign', 'staff_energy_foreign');
    seedQuote(sqlite, 'biz_energy_foreign', 'quote_b', 'branch_b');
    seedProject(sqlite, 'biz_energy_foreign', 'project_b', 'branch_b');
    seedMilestone(sqlite, 'biz_energy_foreign', 'milestone_b', 'branch_b', 'project_b');
    seedEquipment(sqlite, 'biz_energy_foreign', 'equipment_b', 'branch_b', 'SERIAL-B', 'project_b');
    seedMaintenance(sqlite, 'biz_energy_foreign', 'contract_b', 'branch_b', 'project_b');
    seedPaygPlan(sqlite, 'biz_energy_foreign', 'plan_b', 'branch_b', 'SERIAL-B');
    seedCylinder(sqlite, 'biz_energy_foreign', 'cylinder_b', 'branch_b');
    seedPump(sqlite, 'biz_energy_foreign', 'pump_b', 'branch_b');

    const actions: Array<[string, Record<string, unknown>]> = [
      ['/api/v2/energy-solar/quotes/quote_b/convert-to-project', { branch_id: 'main', idempotency_key: 'foreign-quote-convert' }],
      ['/api/v2/energy-solar/projects/project_b/milestones', { branch_id: 'main', title: 'Foreign milestone', idempotency_key: 'foreign-milestone' }],
      ['/api/v2/energy-solar/projects/project_b/labour', { branch_id: 'main', work_date: '2026-12-17', technician_name: 'Foreign technician', task_description: 'Foreign work', hours: 1, hourly_rate_minor: 1000, idempotency_key: 'foreign-labour' }],
      ['/api/v2/energy-solar/projects/project_b/milestones/milestone_b/bill', { branch_id: 'main', amount_minor: 1000, idempotency_key: 'foreign-milestone-bill' }],
      ['/api/v2/energy-solar/equipment/equipment_b/claims', { branch_id: 'main', claim_date: '2026-12-17', issue_summary: 'Foreign claim', idempotency_key: 'foreign-claim' }],
      ['/api/v2/energy-solar/maintenance/contract_b/visits', { branch_id: 'main', visit_date: '2026-12-17', technician_name: 'Foreign technician', findings: 'Foreign visit', idempotency_key: 'foreign-visit' }],
      ['/api/v2/energy-solar/payg/payments', { branch_id: 'main', plan_id: 'plan_b', amount_minor: 1000, payment_date: '2026-12-17', idempotency_key: 'foreign-payg-payment' }],
      ['/api/v2/energy-solar/lpg/transactions', { branch_id: 'main', cylinder_id: 'cylinder_b', tx_type: 'ISSUE_DEPOSIT', qty: 1, idempotency_key: 'foreign-lpg-tx' }],
      ['/api/v2/energy-solar/fuel/reconcile', { branch_id: 'main', pump_id: 'pump_b', attendant_name: 'Foreign attendant', idempotency_key: 'foreign-fuel-reconcile' }],
      ['/api/v2/energy-solar/projects', { branch_id: 'main', quote_id: 'quote_b', project_name: 'Foreign project', customer_name: 'Test Customer', start_date: '2026-12-17', idempotency_key: 'foreign-project-create' }],
      ['/api/v2/energy-solar/equipment', { branch_id: 'main', project_id: 'project_b', serial_no: 'NEW-SERIAL', brand_model: 'New inverter', idempotency_key: 'foreign-equipment-create' }],
      ['/api/v2/energy-solar/maintenance', { branch_id: 'main', project_id: 'project_b', site_name: 'Foreign site', customer_name: 'Test Customer', start_date: '2026-12-17', next_service_date: '2027-01-17', idempotency_key: 'foreign-maintenance-create' }],
      ['/api/v2/energy-solar/payg/plans', { branch_id: 'main', equipment_serial: 'SERIAL-B', account_no: 'NEW-ACCOUNT', customer_name: 'Test Customer', principal_minor: 10000, start_date: '2026-12-17', idempotency_key: 'foreign-payg-plan' }],
    ];
    for (const [path, body] of actions) {
      const response = await call(env, 'token_energy_foreign', 'POST', path, body, 'staff_energy_foreign');
      assert.ok(response.status === 403 || response.status === 404, `${path}: ${response.status}`);
    }

    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_install_projects WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_install_milestones WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_install_labour_logs WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_warranty_claims WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_maintenance_visits WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_payg_payments WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_lpg_transactions WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_fuel_shift_reconciliations WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_equipment_register WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_maintenance_contracts WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM energy_payg_plans WHERE business_id = ?').get('biz_energy_foreign') as {n:number}).n, 1);
  } finally {
    sqlite.close();
  }
});

test('Energy idempotency is branch-scoped and cannot replay another operation or legacy branch result', async () => {
  const { sqlite, env } = setup();
  try {
    seedEnergyBusiness(sqlite, 'biz_energy_replay', 'token_energy_replay');
    const quoteBody = (branchId: string) => ({
      branch_id: branchId,
      customer_name: 'Test Customer',
      system_type: 'HYBRID',
      bom_lines: [{ component_type: 'PANEL', item_name: '500W panel', qty: 1, rated_wp: 500, unit_cost_minor: 100, unit_price_minor: 200 }],
      idempotency_key: 'same-energy-key',
    });
    const mainCreate = await call(env, 'token_energy_replay', 'POST', '/api/v2/energy-solar/quotes', quoteBody('main'));
    const branchCreate = await call(env, 'token_energy_replay', 'POST', '/api/v2/energy-solar/quotes', quoteBody('branch_b'));
    assert.equal(mainCreate.status, 201);
    assert.equal(branchCreate.status, 201);
    const mainReplay = await call(env, 'token_energy_replay', 'POST', '/api/v2/energy-solar/quotes', quoteBody('main'));
    const branchReplay = await call(env, 'token_energy_replay', 'POST', '/api/v2/energy-solar/quotes', quoteBody('branch_b'));
    assert.equal(mainReplay.status, 200);
    assert.equal(branchReplay.status, 200);
    assert.equal((mainReplay.data.quote as {branch_id:string}).branch_id, 'main');
    assert.equal((branchReplay.data.quote as {branch_id:string}).branch_id, 'branch_b');

    const wrongOperation = await call(env, 'token_energy_replay', 'POST', '/api/v2/energy-solar/lcoe-scenarios', {
      branch_id: 'main', scenario_name: 'Should not be created', idempotency_key: 'same-energy-key',
    });
    assert.equal(wrongOperation.status, 409);

    seedQuote(sqlite, 'biz_energy_replay', 'legacy_quote_main', 'main');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO sync_idempotency (
      business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
    ) VALUES (?, 'legacy-energy-key', 'energy_solar_quotes', 'legacy_quote_main', 'applied', ?, ?, ?)`)
      .run('biz_energy_replay', JSON.stringify({ ok: true, quote: { id: 'legacy_quote_main', branch_id: 'main' } }), now, Math.floor(Date.now() / 1000) + 3600);
    const legacyCrossBranch = await call(env, 'token_energy_replay', 'POST', '/api/v2/energy-solar/quotes', {
      ...quoteBody('branch_b'), idempotency_key: 'legacy-energy-key',
    });
    assert.equal(legacyCrossBranch.status, 403);
  } finally {
    sqlite.close();
  }
});

test('PAYG arrears evaluation is consolidated-only and keeps every update branch-qualified', async () => {
  const { sqlite, env } = setup();
  try {
    seedEnergyBusiness(sqlite, 'biz_energy_arrears', 'token_energy_arrears');
    seedBranchManager(sqlite, 'biz_energy_arrears', 'staff_energy_arrears');
    seedPaygPlan(sqlite, 'biz_energy_arrears', 'plan_branch_b', 'branch_b');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO energy_payg_installments (
      id, business_id, branch_id, plan_id, installment_seq, due_date, principal_due_minor,
      paid_minor, late_fee_minor, status
    ) VALUES ('inst_branch_b', 'biz_energy_arrears', 'branch_b', 'plan_branch_b',
      1, '2026-11-01', 10000, 0, 0, 'DUE')`).run();

    const before = sqlite.prepare('SELECT arrears_days, lock_status FROM energy_payg_plans WHERE id = ?')
      .get('plan_branch_b') as Record<string, unknown>;
    const denied = await call(env, 'token_energy_arrears', 'POST', '/api/v2/energy-solar/payg/evaluate-arrears', {
      as_of_date: '2026-12-17', idempotency_key: 'branch-arrears-attempt',
    }, 'staff_energy_arrears');
    assert.equal(denied.status, 403);
    assert.deepEqual({ ...(sqlite.prepare('SELECT arrears_days, lock_status FROM energy_payg_plans WHERE id = ?').get('plan_branch_b') as Record<string, unknown>) }, { ...before });
    assert.equal((sqlite.prepare('SELECT status FROM energy_payg_installments WHERE id = ?').get('inst_branch_b') as {status:string}).status, 'DUE');
  } finally {
    sqlite.close();
  }
});

test('Energy Solar route policies and bootstrap queries enforce branch/parent scope', () => {
  const source = readFileSync('worker/modules/energySolar/routes.ts', 'utf8');
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  const routeCount = (source.match(/router\.(?:get|post)\('\/api\/v2\/energy-solar\//g) || []).length;
  assert.equal(routeCount, 21);
  assert.equal((source.match(/checkEnergySolarBranchReplay\(/g) || []).length - 1, 19);
  assert.equal((source.match(/checkEnergySolarConsolidatedReplay\(/g) || []).length - 1, 1);
  assert.match(policies, /"POST \/api\/v2\/energy-solar\/payg\/evaluate-arrears": \{"kind":"business","permission":"inventory\.adjust","branchScope":"consolidated"\}/);
  assert.match(source, /SELECT \* FROM energy_solar_quote_bom_lines WHERE business_id = \? AND branch_id = \? AND quote_id IN \(SELECT id FROM energy_solar_quotes WHERE business_id = \? AND branch_id = \?\)/);
  assert.match(source, /SELECT \* FROM energy_install_milestones WHERE business_id = \? AND branch_id = \? AND project_id IN \(SELECT id FROM energy_install_projects WHERE business_id = \? AND branch_id = \?\)/);
  assert.match(source, /SELECT \* FROM energy_warranty_claims WHERE business_id = \? AND branch_id = \? AND equipment_id IN \(SELECT id FROM energy_equipment_register WHERE business_id = \? AND branch_id = \?\)/);
  assert.match(source, /SELECT \* FROM energy_payg_installments WHERE business_id = \? AND branch_id = \? AND plan_id IN \(SELECT id FROM energy_payg_plans WHERE business_id = \? AND branch_id = \?\)/);
  assert.match(source, /UPDATE energy_payg_installments[\s\S]*?AND branch_id = \?/);
  assert.match(source, /UPDATE energy_payg_plans[\s\S]*?AND branch_id = \?/);
  assert.match(source, /resolveConsolidatedOrBranchScope\(auth, null\)/);
});
