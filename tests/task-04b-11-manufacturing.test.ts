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

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256Hex('maze-task-04b-11-manufacturing-test'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, businessId: string, token: string): void {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: `${businessId} Shop`,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'retail_duka',
    branch_ids: ['branch_a', 'branch_b'],
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(
    businessId, businessId, profile, `${businessId}@example.test`, now, nowSec
  );
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'task-04b-11', ?, ?)`).run(
    sha256Hex(token), `session_${businessId}`, businessId, nowSec + 3600, now, now
  );
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(`org_${businessId}`, businessId, `${businessId} Org`, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`).run(
    `entity_${businessId}`, `org_${businessId}`, businessId, `${businessId} Legal`, now, now
  );
  sqlite.prepare(`INSERT INTO businesses (
    id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(
    businessId, businessId, `org_${businessId}`, `entity_${businessId}`, `${businessId} Shop`, now, now
  );
  for (const [index, branchId] of ['branch_a', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (
      business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
      businessId, branchId, `entity_${businessId}`, branchId.toUpperCase(),
      `Branch ${branchId}`, index === 0 ? 1 : 0, now, now
    );
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'tables', 1)`).run(
    businessId, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now
  );
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string, branchId: string): void {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare(`UPDATE role_assignments
    SET scope_type = 'branch', scope_id = ?
    WHERE id = ? AND business_id = ?`).run(
    branchId, `ra_${businessId}_${staffId}`, businessId
  );
}

async function requestJson(
  env: TestEnv,
  opts: {
    token: string;
    method: string;
    path: string;
    body?: Record<string, unknown>;
    staffId?: string;
  }
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (opts.staffId) {
    Object.assign(headers, await signStaffHeaders(env, {
      ...headers,
      'x-staff-id': opts.staffId,
    }));
  }
  const response = await workerApp.fetch(new Request(`https://maze-04b-11.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }), env);
  const raw = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = raw ? JSON.parse(raw) as Record<string, unknown> : {};
  } catch {
    json = { raw };
  }
  return { status: response.status, json };
}

function seedBom(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO bill_of_materials (
    id, business_id, branch_id, bom_code, name, finished_sku_id, finished_sku_code,
    finished_sku_name, effective_from, created_by, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-01-01', 'fixture', ?, ?, ?)`).run(
    id, businessId, branchId, `BOM-${id}`, `BOM ${id}`,
    `finished_${id}`, `finished_${id}`, `Finished ${id}`, `idem_${id}`, now, now
  );
  sqlite.prepare(`INSERT INTO bom_components (
    id, bom_id, business_id, line_no, material_sku_id, material_sku_code,
    material_sku_name, qty_per_batch_milli, created_at
  ) VALUES (?, ?, ?, 1, ?, ?, ?, 1000, ?)`).run(
    `component_${id}`, id, businessId, `material_${id}`,
    `material_${id}`, `Material ${id}`, now
  );
  sqlite.prepare(`INSERT INTO bom_operations (
    id, bom_id, business_id, seq_no, operation_name, created_at
  ) VALUES (?, ?, ?, 1, ?, ?)`).run(
    `operation_${id}`, id, businessId, `Operation ${id}`, now
  );
}

function seedProductionOrder(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, bomId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO production_orders (
    id, business_id, branch_id, warehouse_id, order_no, bom_id, finished_sku_id,
    finished_sku_code, finished_sku_name, order_date, status, planned_qty,
    created_by, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'default', ?, ?, ?, ?, ?, '2026-12-16', 'RELEASED', 1, 'fixture', ?, ?, ?)`).run(
    id, businessId, branchId, `PRO-${id}`, bomId, `finished_${bomId}`,
    `finished_${bomId}`, `Finished ${bomId}`, `idem_${id}`, now, now
  );
  sqlite.prepare(`INSERT INTO production_order_materials (
    id, production_order_id, business_id, branch_id, warehouse_id, material_sku_id,
    material_sku_code, material_sku_name, required_qty, updated_at, created_at
  ) VALUES (?, ?, ?, ?, 'default', ?, ?, ?, 1, ?, ?)`).run(
    `material_row_${id}`, id, businessId, branchId, `material_${bomId}`,
    `material_${bomId}`, `Material ${bomId}`, now, now
  );
  sqlite.prepare(`INSERT INTO production_order_labour (
    id, production_order_id, business_id, branch_id, work_date, staff_name,
    operation_name, actual_hours_milli, created_by, idempotency_key, created_at
  ) VALUES (?, ?, ?, ?, '2026-12-16', 'Test', 'Assembly', 1000, 'fixture', ?, ?)`).run(
    `labour_row_${id}`, id, businessId, branchId, `labour_idem_${id}`, now
  );
  sqlite.prepare(`INSERT INTO production_cost_variances (
    id, production_order_id, business_id, branch_id, entry_date, period_ym,
    idempotency_key, created_by, created_at
  ) VALUES (?, ?, ?, ?, '2026-12-16', '2026-12', ?, 'fixture', ?)`).run(
    `variance_row_${id}`, id, businessId, branchId, `variance_idem_${id}`, now
  );
}

function seedRule(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, ruleCode: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO operations_engine_rules (
    id, business_id, branch_id, domain, rule_code, rule_value_bps,
    effective_from, verification_status, created_at, updated_at
  ) VALUES (?, ?, ?, 'BOM_PRODUCTION', ?, 250, '2026-01-01', 'VERIFIED', ?, ?)`).run(
    id, businessId, branchId, ruleCode, now, now
  );
}

test('04B-11 manufacturing lists and nested records are isolated to the authorised branch', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_manufacturing_lists';
    const token = 'authz-manufacturing-lists-token';
    seedBusiness(sqlite, businessId, token);
    seedBranchManager(sqlite, businessId, 'authz_manufacturing_manager', 'branch_a');
    seedBom(sqlite, businessId, 'bom_a', 'branch_a');
    seedBom(sqlite, businessId, 'bom_b', 'branch_b');
    seedProductionOrder(sqlite, businessId, 'order_a', 'branch_a', 'bom_a');
    seedProductionOrder(sqlite, businessId, 'order_b', 'branch_b', 'bom_b');
    seedRule(sqlite, businessId, 'rule_a', 'branch_a', 'OVERHEAD_ABSORPTION_RATE_BPS');
    seedRule(sqlite, businessId, 'rule_b', 'branch_b', 'OVERHEAD_ABSORPTION_RATE_BPS');
    seedRule(sqlite, businessId, 'rule_global', '*', 'VARIANCE_ALERT_THRESHOLD_BPS');

    const boms = await requestJson(env, {
      token, method: 'GET', path: '/api/v2/manufacturing/boms',
      staffId: 'authz_manufacturing_manager',
    });
    assert.equal(boms.status, 200);
    const visibleBoms = boms.json.boms as Array<{
      id: string; components: Array<{ id: string }>; operations: Array<{ id: string }>;
    }>;
    assert.deepEqual(visibleBoms.map((row) => row.id), ['bom_a']);
    assert.deepEqual(visibleBoms[0]?.components.map((row) => row.id), ['component_bom_a']);
    assert.deepEqual(visibleBoms[0]?.operations.map((row) => row.id), ['operation_bom_a']);

    const orders = await requestJson(env, {
      token, method: 'GET', path: '/api/v2/manufacturing/production-orders',
      staffId: 'authz_manufacturing_manager',
    });
    assert.equal(orders.status, 200);
    const visibleOrders = orders.json.production_orders as Array<{
      id: string;
      materials: Array<{ id: string; branch_id: string }>;
      labour: Array<{ id: string; branch_id: string }>;
      variances: Array<{ id: string; branch_id: string }>;
    }>;
    assert.deepEqual(visibleOrders.map((row) => row.id), ['order_a']);
    assert.deepEqual(visibleOrders[0]?.materials.map((row) => row.id), ['material_row_order_a']);
    assert.deepEqual(visibleOrders[0]?.labour.map((row) => row.id), ['labour_row_order_a']);
    assert.deepEqual(visibleOrders[0]?.variances.map((row) => row.id), ['variance_row_order_a']);
    assert.equal(visibleOrders[0]?.materials.every((row) => row.branch_id === 'branch_a'), true);

    const rules = await requestJson(env, {
      token, method: 'GET', path: '/api/v2/manufacturing/rules',
      staffId: 'authz_manufacturing_manager',
    });
    assert.equal(rules.status, 200);
    assert.deepEqual(
      (rules.json.rules as Array<{ id: string }>).map((row) => row.id).sort(),
      ['rule_a', 'rule_global']
    );
  } finally {
    sqlite.close();
  }
});

test('04B-11 manufacturing direct-ID actions deny another branch before stock or ledger writes', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_manufacturing_writes';
    const token = 'authz-manufacturing-writes-token';
    seedBusiness(sqlite, businessId, token);
    seedBranchManager(sqlite, businessId, 'authz_manufacturing_write_manager', 'branch_a');
    seedBom(sqlite, businessId, 'bom_b', 'branch_b');
    seedProductionOrder(sqlite, businessId, 'order_b', 'branch_b', 'bom_b');

    const beforeOrder = sqlite.prepare(
      'SELECT status, actual_material_minor, actual_labour_minor, wip_balance_minor, produced_qty FROM production_orders WHERE business_id = ? AND id = ?'
    ).get(businessId, 'order_b');
    const beforeMaterials = sqlite.prepare(
      'SELECT issued_qty, actual_total_minor FROM production_order_materials WHERE business_id = ? AND production_order_id = ?'
    ).get(businessId, 'order_b');
    const beforeLabour = sqlite.prepare(
      'SELECT COUNT(*) AS count FROM production_order_labour WHERE business_id = ? AND production_order_id = ?'
    ).get(businessId, 'order_b');

    const actions = [
      ['/api/v2/manufacturing/production-orders/order_b/issue-materials', 'issue-foreign'],
      ['/api/v2/manufacturing/production-orders/order_b/record-labour', 'labour-foreign'],
      ['/api/v2/manufacturing/production-orders/order_b/complete', 'complete-foreign'],
    ] as const;
    for (const [path, key] of actions) {
      const result = await requestJson(env, {
        token, method: 'POST', path, staffId: 'authz_manufacturing_write_manager',
        body: {
          business_id: businessId,
          idempotency_key: key,
          actual_hours_milli: 1000,
          actual_rate_minor: 100,
          produced_qty: 1,
        },
      });
      assert.equal(result.status, 403, path);
    }

    const foreignExplode = await requestJson(env, {
      token, method: 'GET',
      path: '/api/v2/manufacturing/boms/bom_b/explode',
      staffId: 'authz_manufacturing_write_manager',
    });
    assert.equal(foreignExplode.status, 403);

    const foreignBomOrder = await requestJson(env, {
      token, method: 'POST',
      path: '/api/v2/manufacturing/production-orders',
      staffId: 'authz_manufacturing_write_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', bom_id: 'bom_b',
        planned_qty: 1, idempotency_key: 'create-from-foreign-bom',
      },
    });
    assert.equal(foreignBomOrder.status, 403);

    assert.deepEqual(
      sqlite.prepare('SELECT status, actual_material_minor, actual_labour_minor, wip_balance_minor, produced_qty FROM production_orders WHERE business_id = ? AND id = ?')
        .get(businessId, 'order_b'),
      beforeOrder
    );
    assert.deepEqual(
      sqlite.prepare('SELECT issued_qty, actual_total_minor FROM production_order_materials WHERE business_id = ? AND production_order_id = ?')
        .get(businessId, 'order_b'),
      beforeMaterials
    );
    assert.deepEqual(
      sqlite.prepare('SELECT COUNT(*) AS count FROM production_order_labour WHERE business_id = ? AND production_order_id = ?')
        .get(businessId, 'order_b'),
      beforeLabour
    );
    assert.equal(
      Number((sqlite.prepare('SELECT COUNT(*) AS count FROM production_orders WHERE business_id = ?')
        .get(businessId) as { count: number }).count),
      1
    );
  } finally {
    sqlite.close();
  }
});

function routeBlock(source: string, method: string, path: string): string {
  const marker = `router.${method.toLowerCase()}('${path}'`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing ${method.toUpperCase()} ${path}`);
  const next = source.indexOf('router.', start + marker.length);
  return source.slice(start, next === -1 ? source.length : next);
}

function assertRouteContains(source: string, method: string, path: string, fragments: string[]): void {
  const block = routeBlock(source, method, path);
  for (const fragment of fragments) {
    assert.ok(block.includes(fragment), `${method.toUpperCase()} ${path} must contain: ${fragment}`);
  }
}

test('04B-11 manufacturing handlers enforce branch scope, parent ownership and branch-qualified writes', () => {
  const source = readFileSync(new URL('../worker/modules/manufacturing/routes.ts', import.meta.url), 'utf8');
  assertRouteContains(source, 'GET', '/api/v2/manufacturing/rules', [
    'resolveBranchId', "requirePermission(ctx, 'reports.view', branchId)",
    'rule.branch_id === branchId || rule.branch_id ===',
  ]);
  assertRouteContains(source, 'POST', '/api/v2/manufacturing/rules', [
    'resolveBranchId', "requirePermission(ctx, 'branches.manage', branchId)",
    'scopedIdempotencyKey',
  ]);
  assertRouteContains(source, 'GET', '/api/v2/manufacturing/boms', [
    'resolveConsolidatedOrBranchScope', 'branchClause',
    'bom_id IN (', 'FROM bill_of_materials WHERE business_id = ?',
  ]);
  assertRouteContains(source, 'POST', '/api/v2/manufacturing/boms', [
    'resolveBranchId', "requirePermission(ctx, 'inventory.adjust', branchId)",
    'scopedIdempotencyKey',
  ]);
  assertRouteContains(source, 'GET', '/api/v2/manufacturing/boms/:id/explode', [
    'SELECT * FROM bill_of_materials WHERE business_id = ? AND id = ?',
    'resolveBranchId(ctx, bom.branch_id)',
    "requirePermission(ctx, 'reports.view', branchId)",
  ]);
  assertRouteContains(source, 'GET', '/api/v2/manufacturing/production-orders', [
    'resolveConsolidatedOrBranchScope', 'branchClause', 'production_order_id IN (',
  ]);
  assertRouteContains(source, 'POST', '/api/v2/manufacturing/production-orders', [
    'resolveBranchId(ctx, bom.branch_id)', '!== branchId',
    "requirePermission(ctx, 'inventory.adjust', branchId)",
  ]);
  for (const [path, permission] of [
    ['/api/v2/manufacturing/production-orders/:id/issue-materials', 'inventory.adjust'],
    ['/api/v2/manufacturing/production-orders/:id/record-labour', 'ledger.post'],
    ['/api/v2/manufacturing/production-orders/:id/complete', 'inventory.adjust'],
  ]) {
    assertRouteContains(source, 'POST', path, [
      'SELECT * FROM production_orders WHERE business_id = ? AND id = ?',
      'resolveBranchId(ctx, order.branch_id)',
      `requirePermission(ctx, '${permission}', branchId)`,
      'scopedIdempotencyKey',
      'AND branch_id = ?',
    ]);
  }
});
