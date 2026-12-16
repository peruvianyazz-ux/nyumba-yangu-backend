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
    JWT_SECRET: sha256Hex('maze-04b-procurement-resource-test-jwt'),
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
    VALUES (?, ?, ?, ?, '04b-procurement', ?, ?)`).run(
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

const procurement = source('../worker/modules/procurement/routes.ts');
const routePolicies = source('../worker/modules/_shared/routePolicies.ts');

test('procurement read handlers scope branch records and parent-linked lines', () => {
  const rules = routeBlock(procurement, "router.get('/api/v2/procurement/rules'", "router.post('/api/v2/procurement/rules'");
  assert.match(rules, /requirePermission\(ctx, 'reports\.view', branchId\)/);
  assert.match(rules, /rule\.branch_id === '\*' \|\| rule\.branch_id === branchId/);

  const requisitions = routeBlock(procurement, "router.get('/api/v2/procurement/requisitions'", "router.post('/api/v2/procurement/requisitions'");
  assert.match(requisitions, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(requisitions, /branch_id = \?/);
  assert.match(requisitions, /requisition_id IN \(/);

  const purchaseOrders = routeBlock(procurement, "router.get('/api/v2/procurement/purchase-orders'", "router.post('/api/v2/procurement/purchase-orders'");
  assert.match(purchaseOrders, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(purchaseOrders, /branch_id = \?/);
  assert.match(purchaseOrders, /po_id IN \(/);

  const grns = routeBlock(procurement, "router.get('/api/v2/procurement/grns'", "router.post('/api/v2/procurement/grns'");
  assert.match(grns, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(grns, /SELECT branch_id FROM purchase_orders/);
  assert.match(grns, /grn_id IN \(/);

  const matches = routeBlock(procurement, "router.get('/api/v2/procurement/three-way-match'", "router.post('/api/v2/procurement/three-way-match'");
  assert.match(matches, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(matches, /SELECT branch_id FROM purchase_orders/);

  const prices = routeBlock(procurement, "router.get('/api/v2/procurement/prices'", "router.post('/api/v2/procurement/prices'");
  assert.match(prices, /resolveConsolidatedOrBranchScope\(ctx/);
  assert.match(prices, /branch_id = \?/);
  assert.match(prices, /branchScope === '__consolidated__'/);

  const reorderDrafts = routeBlock(procurement, "router.get('/api/v2/procurement/reorder-drafts'", "router.post('/api/v2/procurement/reorder-drafts'");
  assert.match(reorderDrafts, /requirePermission\(ctx, 'reports\.view', branchId\)/);
});

test('business-wide supplier score reads and recompute require consolidated scope', () => {
  const scoreGet = routeBlock(procurement, "router.get('/api/v2/procurement/suppliers/scores'", "router.post('/api/v2/procurement/suppliers/scores/recompute'");
  assert.match(scoreGet, /branchScope !== '__consolidated__'/);
  assert.match(scoreGet, /CONSOLIDATED_SCOPE_REQUIRED/);

  const scorePost = routeBlock(procurement, "router.post('/api/v2/procurement/suppliers/scores/recompute'", "router.get('/api/v2/procurement/prices'");
  assert.match(scorePost, /branchScope !== '__consolidated__'/);
  assert.match(scorePost, /CONSOLIDATED_SCOPE_REQUIRED/);

  for (const route of [
    'GET /api/v2/procurement/requisitions',
    'GET /api/v2/procurement/purchase-orders',
    'GET /api/v2/procurement/grns',
    'GET /api/v2/procurement/three-way-match',
    'GET /api/v2/procurement/suppliers/scores',
    'POST /api/v2/procurement/suppliers/scores/recompute',
    'GET /api/v2/procurement/prices',
  ]) {
    const policy = routePolicies.split('\n').find((line) => line.includes('"' + route + '"'));
    assert.ok(policy?.includes('"branchScope":"consolidated"'), `Expected consolidated policy for ${route}`);
  }
});

test('procurement writes validate tenant SKUs and branch warehouses', () => {
  assert.match(procurement, /async function assertActiveProcurementWarehouse/);
  assert.match(procurement, /async function assertBusinessProcurementSkus/);
  assert.match(procurement, /WHERE business_id = \? AND id = \? AND branch_id = \? AND active = 1/);
  assert.match(procurement, /WHERE business_id = \? AND deleted_at IS NULL AND id IN \(/);

  const requisitionCreate = routeBlock(procurement, "router.post('/api/v2/procurement/requisitions'", "router.post('/api/v2/procurement/requisitions/:id/decide'");
  assert.match(requisitionCreate, /assertActiveProcurementWarehouse\(env\.DB, businessId, branchId, warehouseId\)/);
  assert.match(requisitionCreate, /assertBusinessProcurementSkus\(env\.DB, businessId, validated\.lines\.map/);

  const poCreate = routeBlock(procurement, "router.post('/api/v2/procurement/purchase-orders'", "router.post('/api/v2/procurement/purchase-orders/:id/submit'");
  assert.match(poCreate, /assertActiveProcurementWarehouse\(env\.DB, businessId, branchId, warehouseId\)/);
  assert.match(poCreate, /assertBusinessProcurementSkus\(env\.DB, businessId, poCalc\.lines\.map/);

  const priceCreate = routeBlock(procurement, "router.post('/api/v2/procurement/prices'", "router.get('/api/v2/procurement/reorder-drafts'");
  assert.match(priceCreate, /assertBusinessProcurementSkus\(env\.DB, businessId, \[skuId\]\)/);
});

test('direct procurement actions authorize stored parents before resource-bound idempotency replay', () => {
  const decision = routeBlock(procurement, "router.post('/api/v2/procurement/requisitions/:id/decide'", "router.post('/api/v2/procurement/requisitions/:id/convert-to-po'");
  assert.ok(decision.indexOf('resolveBranchId(ctx, reqRow.branch_id)') < decision.indexOf('checkIdempotencyReplay'));
  assert.match(decision, /tableName: 'purchase_requisitions', rowKey: reqId/);
  assert.match(decision, /AND branch_id = \?/);

  const convert = routeBlock(procurement, "router.post('/api/v2/procurement/requisitions/:id/convert-to-po'", "router.get('/api/v2/procurement/purchase-orders'");
  assert.ok(convert.indexOf('resolveBranchId(ctx, reqRow.branch_id)') < convert.indexOf('checkIdempotencyReplay'));
  assert.match(convert, /tableName: 'purchase_requisitions', rowKey: reqId/);
  assert.match(convert, /assertBusinessProcurementSkus/);

  for (const [start, end, permission] of [
    ["router.post('/api/v2/procurement/purchase-orders/:id/submit'", "router.post('/api/v2/procurement/purchase-orders/:id/approve'", 'purchases.create'],
    ["router.post('/api/v2/procurement/purchase-orders/:id/approve'", "router.post('/api/v2/procurement/purchase-orders/:id/issue'", 'purchases.approve'],
    ["router.post('/api/v2/procurement/purchase-orders/:id/issue'", "router.post('/api/v2/procurement/purchase-orders/:id/cancel'", 'purchases.approve'],
    ["router.post('/api/v2/procurement/purchase-orders/:id/cancel'", "router.get('/api/v2/procurement/grns'", 'purchases.approve'],
  ]) {
    const block = routeBlock(procurement, start, end);
    assert.ok(block.indexOf('resolveBranchId(ctx, poRow.branch_id)') < block.indexOf('checkIdempotencyReplay'));
    assert.ok(block.includes(`requirePermission(ctx, '${permission}', poBranchId)`));
    assert.match(block, /tableName: 'purchase_orders', rowKey: poId/);
    assert.match(block, /AND branch_id = \?/);
  }

  const approve = routeBlock(procurement, "router.post('/api/v2/procurement/purchase-orders/:id/approve'", "router.post('/api/v2/procurement/purchase-orders/:id/issue'");
  assert.match(approve, /entity_type = 'purchase_order'/);
  assert.match(approve, /entity_id = \?/);

  const grn = routeBlock(procurement, "router.post('/api/v2/procurement/grns'", "router.get('/api/v2/procurement/three-way-match'");
  assert.ok(grn.indexOf('resolveBranchId(ctx, poRow.branch_id)') < grn.indexOf('checkIdempotencyReplay'));
  assert.match(grn, /tableName: 'goods_received_notes', branchId: poBranchId/);
  assert.match(grn, /AND po_id = \?/);

  const match = routeBlock(procurement, "router.post('/api/v2/procurement/three-way-match'", "router.get('/api/v2/procurement/suppliers/scores'");
  assert.ok(match.indexOf('resolveBranchId(ctx, poRow.branch_id)') < match.indexOf('checkIdempotencyReplay'));
  assert.match(match, /GRN_SCOPE_MISMATCH/);
  assert.match(match, /GRN_LINE_SCOPE_MISMATCH/);
  assert.match(match, /AP_BILL_NOT_FOUND/);
  assert.match(match, /tableName: 'procurement_three_way_matches', branchId: poBranchId/);
});

test('branch-restricted procurement reads do not expose another branch or consolidated supplier scores', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, {
      uid: 'procurement_scope_business',
      username: 'procurementscope',
      token: 'procurement-scope-owner-token',
      branches: ['north', 'south'],
    });
    seedBranchAuditor(sqlite, 'procurement_scope_business', 'staff_procurement_north', 'north');

    const branchLists = [
      '/api/v2/procurement/rules',
      '/api/v2/procurement/requisitions',
      '/api/v2/procurement/purchase-orders',
      '/api/v2/procurement/grns',
      '/api/v2/procurement/three-way-match',
      '/api/v2/procurement/prices',
      '/api/v2/procurement/reorder-drafts',
    ];
    for (const path of branchLists) {
      const allowed = await requestGet(env, {
        token: 'procurement-scope-owner-token',
        staffId: 'staff_procurement_north',
        path,
      });
      assert.equal(allowed.status, 200, `${path}: ${JSON.stringify(allowed.json)}`);

      const denied = await requestGet(env, {
        token: 'procurement-scope-owner-token',
        staffId: 'staff_procurement_north',
        path: `${path}?branch_id=south`,
      });
      assert.equal(denied.status, 403, `${path}: ${JSON.stringify(denied.json)}`);
    }

    const scores = await requestGet(env, {
      token: 'procurement-scope-owner-token',
      staffId: 'staff_procurement_north',
      path: '/api/v2/procurement/suppliers/scores',
    });
    assert.equal(scores.status, 403, JSON.stringify(scores.json));
  } finally {
    sqlite.close();
  }
});
