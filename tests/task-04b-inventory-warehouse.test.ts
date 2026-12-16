import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256Hex('maze-04b-inventory-warehouse-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; branches: string[] }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Shop`;
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered',
    branch_ids: opts.branches,
  });

  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible,
    vendor_profile, approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(
    opts.uid, opts.username, vendorProfile, `${opts.uid}@example.test`, nowIso, nowSec
  );
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, '04b-inventory-warehouse', ?, ?)`).run(
    sha256Hex(opts.token), `session_${opts.uid}`, opts.uid, nowSec + 3600, nowIso, nowIso
  );
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'tables', 1)`).run(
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
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`).run(
    opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso
  );

  for (let index = 0; index < opts.branches.length; index += 1) {
    const branchId = opts.branches[index];
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
      opts.uid,
      branchId,
      `ent_${opts.uid}`,
      branchId.toUpperCase(),
      `Branch ${branchId}`,
      index === 0 ? 1 : 0,
      nowIso,
      nowIso
    );
  }
}

function seedBranchAuditor(sqlite: DatabaseSync, businessId: string, staffId: string, branchId: string) {
  const nowIso = new Date().toISOString();
  sqlite.prepare(`INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
    VALUES (?, ?, ?, 'auditor', 'salt', 'hash', 1, 'active', ?)`).run(
    staffId, businessId, `Auditor ${staffId}`, nowIso
  );
  sqlite.prepare(`INSERT INTO role_assignments (
    id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id,
    active, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, 'staff', ?, 'auditor', 'branch', ?, 1, ?, ?, ?)`).run(
    `ra_${staffId}`, businessId, staffId, staffId, branchId, businessId, nowIso, nowIso
  );
}

async function requestGet(
  env: TestEnv,
  opts: { token: string; staffId: string; path: string }
) {
  const headers = await signStaffHeaders(env, {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    'x-staff-id': opts.staffId,
  });
  const response = await workerApp.fetch(new Request(`https://maze-04b.test${opts.path}`, {
    method: 'GET',
    headers,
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

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

function routeBlock(text: string, route: string, nextRoute: string): string {
  const start = text.indexOf(route);
  assert.notEqual(start, -1, `Missing route handler ${route}`);
  const end = text.indexOf(nextRoute, start + route.length);
  assert.notEqual(end, -1, `Missing next route marker ${nextRoute}`);
  return text.slice(start, end);
}

const inventory = source('../worker/modules/inventory/routes.ts');
const warehouse = source('../worker/modules/warehouse/routes.ts');
const routePolicies = source('../worker/modules/_shared/routePolicies.ts');

test('inventory handlers validate tenant SKU and stored branch ownership', () => {
  const valuationPoliciesGet = routeBlock(
    inventory,
    "router.get('/api/v2/inventory/policies'",
    "router.post('/api/v2/inventory/policies'"
  );
  assert.match(valuationPoliciesGet, /inventory_valuation_policies/);
  assert.match(valuationPoliciesGet, /inventory_valuation_policy_audit/);
  assert.match(valuationPoliciesGet, /WHERE business_id = \?/);

  const valuationPoliciesPost = routeBlock(
    inventory,
    "router.post('/api/v2/inventory/policies'",
    "router.post('/api/v2/inventory/standard-costs'"
  );
  assert.match(valuationPoliciesPost, /resolveBusinessId\(ctx, body\.business_id\)/);
  assert.match(valuationPoliciesPost, /INSERT INTO inventory_valuation_policy_audit/);

  const valuationGet = routeBlock(
    inventory,
    "router.get('/api/v2/inventory/valuation'",
    "router.post('/api/v2/inventory/receipts'"
  );
  assert.match(valuationGet, /resolveBranchId\(ctx, url\.searchParams\.get\('branch_id'\)\)/);
  assert.match(valuationGet, /WHERE business_id = \? AND branch_id = \?/);

  const standardCosts = routeBlock(
    inventory,
    "router.post('/api/v2/inventory/standard-costs'",
    "router.get('/api/v2/inventory/valuation'"
  );
  assert.match(standardCosts, /SELECT id FROM vendor_skus WHERE business_id = \? AND id = \? AND deleted_at IS NULL/);

  const skuScopedRoutes = [
    ["router.post('/api/v2/inventory/receipts'", "router.post('/api/v2/inventory/issues'"],
    ["router.post('/api/v2/inventory/issues'", "router.post('/api/v2/inventory/landed-costs'"],
    ["router.post('/api/v2/inventory/landed-costs'", "router.post('/api/v2/inventory/writedowns'"],
    ["router.post('/api/v2/inventory/writedowns'", "router.post('/api/v2/inventory/impairments'"],
    ["router.post('/api/v2/inventory/impairments'", "router.post('/api/v2/inventory/git/dispatch'"],
    ["router.post('/api/v2/inventory/git/dispatch'", "router.post('/api/v2/inventory/git/receive'"],
    ["router.post('/api/v2/inventory/adjustments'", '  },\n};'],
  ];
  for (const [start, end] of skuScopedRoutes) {
    assert.match(routeBlock(inventory, start, end), /loadSkuValuationState\(env\.DB/);
  }

  const gitReceive = routeBlock(
    inventory,
    "router.post('/api/v2/inventory/git/receive'",
    "router.post('/api/v2/inventory/consignment'"
  );
  assert.match(gitReceive, /resolveBranchId\(ctx, gitRow\.branch_id\)/);
  assert.match(gitReceive, /WHERE business_id = \? AND id = \? AND branch_id = \?/);
  assert.ok(gitReceive.indexOf('checkIdempotencyReplay') > gitReceive.indexOf("requirePermission(ctx, 'purchases.create', branchId)"));

  const consignment = routeBlock(
    inventory,
    "router.post('/api/v2/inventory/consignment'",
    "router.post('/api/v2/inventory/adjustments'"
  );
  assert.equal((consignment.match(/resolveBranchId\(ctx, lot\.branch_id\)/g) || []).length, 2);
  assert.equal((consignment.match(/WHERE business_id = \? AND id = \? AND branch_id = \?/g) || []).length, 4);
  assert.ok(consignment.indexOf('checkIdempotencyReplay') > consignment.indexOf('resolveBranchId(ctx, storedLot.branch_id)'));
});

test('warehouse handlers enforce branch-scoped lists and validate nested records', () => {
  const stock = routeBlock(warehouse, "router.get('/api/v2/warehouse/stock'", "router.post('/api/v2/warehouse/warehouses'");
  assert.match(stock, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(stock, /reservations: \(reservationsRes\.results \|\| \[\]\)\.filter/);
  assert.match(stock, /warehouses: \(warehousesRes\.results \|\| \[\]\)\.filter/);

  const createWarehouse = routeBlock(warehouse, "router.post('/api/v2/warehouse/warehouses'", "router.get('/api/v2/warehouse/reorder-rules'");
  assert.match(createWarehouse, /SELECT branch_id FROM warehouses WHERE business_id = \? AND id = \?/);
  assert.match(createWarehouse, /WAREHOUSE_BRANCH_MISMATCH/);

  const rulesGet = routeBlock(warehouse, "router.get('/api/v2/warehouse/reorder-rules'", "router.post('/api/v2/warehouse/reorder-rules'");
  assert.match(rulesGet, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(rulesGet, /branch_id = \? OR branch_id = '\*'/);

  const rulesPost = routeBlock(warehouse, "router.post('/api/v2/warehouse/reorder-rules'", "router.post('/api/v2/warehouse/reservations'");
  assert.match(rulesPost, /resolveConsolidatedOrBranchScope\(ctx, '\*', \{ allowStar: true \}\)/);
  assert.match(rulesPost, /SELECT id FROM vendor_skus WHERE business_id = \? AND id = \?/);

  const transferCreate = routeBlock(warehouse, "router.post('/api/v2/warehouse/transfers'", "router.post('/api/v2/warehouse/transfers/:id/dispatch'");
  assert.match(transferCreate, /resolveBranchId\(ctx, body\.from_branch_id\)/);
  assert.match(transferCreate, /resolveBranchId\(ctx, body\.to_branch_id\)/);

  const reservations = routeBlock(warehouse, "router.post('/api/v2/warehouse/reservations'", "router.get('/api/v2/warehouse/transfers'");
  assert.match(reservations, /resolveBranchId\(ctx, existing\.branch_id\)/);
  const reservationReplayPositions = [...reservations.matchAll(/checkIdempotencyReplay/g)].map((match) => match.index ?? -1);
  assert.equal(reservationReplayPositions.length, 2);
  assert.ok(reservationReplayPositions[0] > reservations.indexOf('requirePermission(ctx, \'inventory.adjust\', reservationBranchId)'));
  assert.ok(reservationReplayPositions[1] > reservations.indexOf('requirePermission(ctx, \'inventory.adjust\', branchId)'));

  const transfersGet = routeBlock(warehouse, "router.get('/api/v2/warehouse/transfers'", "router.post('/api/v2/warehouse/transfers'");
  assert.match(transfersGet, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(transfersGet, /transfer_id IN \(/);

  const dispatch = routeBlock(warehouse, "router.post('/api/v2/warehouse/transfers/:id/dispatch'", "router.post('/api/v2/warehouse/transfers/:id/receive'");
  assert.match(dispatch, /resolveBranchId\(ctx, order\.from_branch_id\)/);
  assert.match(dispatch, /SELECT id FROM branches WHERE business_id = \? AND id = \? AND active = 1/);
  assert.ok(dispatch.indexOf('checkIdempotencyReplay') > dispatch.indexOf("requirePermission(ctx, 'inventory.adjust', fromBranchId)"));
  assert.ok(dispatch.indexOf('ensureBusinessCoa') > dispatch.indexOf('checkIdempotencyReplay'));

  const receive = routeBlock(warehouse, "router.post('/api/v2/warehouse/transfers/:id/receive'", "router.get('/api/v2/warehouse/stocktakes'");
  assert.match(receive, /resolveBranchId\(ctx, order\.to_branch_id\)/);
  assert.match(receive, /SELECT id FROM branches WHERE business_id = \? AND id = \? AND active = 1/);
  assert.ok(receive.indexOf('checkIdempotencyReplay') > receive.indexOf("requirePermission(ctx, 'inventory.adjust', toBranchId)"));
  assert.ok(receive.indexOf('ensureBusinessCoa') > receive.indexOf('checkIdempotencyReplay'));

  const stocktakeCreate = routeBlock(warehouse, "router.post('/api/v2/warehouse/stocktakes'", "router.post('/api/v2/warehouse/stocktakes/:id/counts'");
  assert.match(stocktakeCreate, /resolveBranchId\(ctx, body\.branch_id\)/);
  assert.match(stocktakeCreate, /WHERE business_id = \? AND branch_id = \? AND warehouse_id = \?/);

  const stocktakesGet = routeBlock(warehouse, "router.get('/api/v2/warehouse/stocktakes'", "router.post('/api/v2/warehouse/stocktakes'");
  assert.match(stocktakesGet, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(stocktakesGet, /session_id IN \(/);

  for (const [start, end, permission] of [
    ["router.post('/api/v2/warehouse/stocktakes/:id/counts'", "router.post('/api/v2/warehouse/stocktakes/:id/submit-review'", 'inventory.adjust'],
    ["router.post('/api/v2/warehouse/stocktakes/:id/submit-review'", "router.post('/api/v2/warehouse/stocktakes/:id/approve'", 'inventory.adjust'],
    ["router.post('/api/v2/warehouse/stocktakes/:id/approve'", "router.post('/api/v2/warehouse/stocktakes/:id/post'", 'purchases.approve'],
    ["router.post('/api/v2/warehouse/stocktakes/:id/post'", '  },\n};', 'inventory.adjust'],
  ]) {
    const block = routeBlock(warehouse, start, end);
    assert.match(block, /resolveBranchId\(ctx, session\.branch_id\)/);
    assert.ok(block.includes(`requirePermission(ctx, '${permission}', sessionBranchId)`));
    assert.ok(block.indexOf('checkIdempotencyReplay') > block.indexOf(`requirePermission(ctx, '${permission}', sessionBranchId)`));
  }

  const approval = routeBlock(warehouse, "router.post('/api/v2/warehouse/stocktakes/:id/approve'", "router.post('/api/v2/warehouse/stocktakes/:id/post'");
  assert.match(approval, /aprRow\.entity_type !== 'stocktake_session'/);
  assert.match(approval, /aprRow\.entity_id !== session\.id/);
  assert.match(approval, /aprRow\.branch_id !== sessionBranchId/);
  assert.match(approval, /if \(!session\.approval_id\)/);
  assert.ok(approval.indexOf('checkIdempotencyReplay') > approval.indexOf("requirePermission(ctx, 'purchases.approve', sessionBranchId)"));
  const post = routeBlock(warehouse, "router.post('/api/v2/warehouse/stocktakes/:id/post'", '  },\n};');
  assert.ok(post.indexOf('checkIdempotencyReplay') > post.indexOf("requirePermission(ctx, 'inventory.adjust', sessionBranchId)"));
  assert.ok(post.indexOf('ensureBusinessCoa') > post.indexOf('checkIdempotencyReplay'));
});

test('warehouse list route policies allow consolidated handling only through the scope resolver', () => {
  for (const route of ['stock', 'reorder-rules', 'transfers', 'stocktakes']) {
    assert.match(
      routePolicies,
      new RegExp(`"GET /api/v2/warehouse/${route}": \\{[^\\n]*"branchScope":"consolidated"`)
    );
  }
});

test('branch-restricted staff cannot list other branches through warehouse list endpoints', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, {
      uid: 'inventory_warehouse_business',
      username: 'inventorywarehouse',
      token: 'inventory-warehouse-owner-token',
      branches: ['north', 'south'],
    });
    seedBranchAuditor(sqlite, 'inventory_warehouse_business', 'staff_north', 'north');

    const allowedPaths = [
      '/api/v2/warehouse/stock',
      '/api/v2/warehouse/reorder-rules',
      '/api/v2/warehouse/transfers',
      '/api/v2/warehouse/stocktakes',
    ];
    for (const path of allowedPaths) {
      const allowed = await requestGet(env, {
        token: 'inventory-warehouse-owner-token',
        staffId: 'staff_north',
        path,
      });
      assert.equal(allowed.status, 200, `${path}: ${JSON.stringify(allowed.json)}`);
    }

    const stock = await requestGet(env, {
      token: 'inventory-warehouse-owner-token',
      staffId: 'staff_north',
      path: '/api/v2/warehouse/stock',
    });
    const branches = Array.isArray(stock.json.branches) ? stock.json.branches as Array<{ id: string }> : [];
    assert.deepEqual(branches.map((branch) => branch.id), ['north']);

    for (const path of allowedPaths) {
      const denied = await requestGet(env, {
        token: 'inventory-warehouse-owner-token',
        staffId: 'staff_north',
        path: `${path}?branch_id=south`,
      });
      assert.equal(denied.status, 403, `${path}: ${JSON.stringify(denied.json)}`);
    }
  } finally {
    sqlite.close();
  }
});
