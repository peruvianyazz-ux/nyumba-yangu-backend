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
    JWT_SECRET: hash('maze-task-04b-23-apparel-operations-test-jwt'),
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

async function call(env: TestEnv, token: string, method: string, path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-23-ops.test${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('apparel custom orders, repairs, reservations, and stock adjustments enforce parent branch ownership', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_apparel_ops', 'token_apparel_ops');
    const now = new Date().toISOString();
    for (const [branchId, suffix, price] of [['branch_a', 'a', 10000], ['branch_b', 'b', 20000]] as const) {
      sqlite.prepare(`INSERT INTO vendor_skus (business_id, id, branch_id, sku_code, name, category, unit, sell_price_minor, cost_price_minor, updated_at) VALUES (?, ?, ?, ?, ?, 'Jewellery', 'piece', ?, 5000, ?)`)
        .run('biz_apparel_ops', `sku_${suffix}`, branchId, `SKU-${suffix.toUpperCase()}`, `Item ${suffix}`, price, now);
      assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/collections', {
        id: `ops_collection_${suffix}`, branch_id: branchId, collection_code: `OPS-${suffix.toUpperCase()}`,
        name: `Ops collection ${suffix}`, year: 2026, idempotency_key: `ops-collection-${suffix}`,
      })).status, 201);
    }

    const gridA = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/variants/bulk-grid', {
      branch_id: 'branch_a', sku_id: 'sku_a', cells: [{ size: 'M', colour: 'Black', qty: 5 }], idempotency_key: 'ops-grid-a',
    });
    const gridB = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/variants/bulk-grid', {
      branch_id: 'branch_b', sku_id: 'sku_b', cells: [{ size: 'M', colour: 'Gold', qty: 7 }], idempotency_key: 'ops-grid-b',
    });
    assert.equal(gridA.status, 201);
    assert.equal(gridB.status, 201);
    const variantA = (gridA.json.variants as Array<{id:string}>)[0].id;
    const variantB = (gridB.json.variants as Array<{id:string}>)[0].id;

    for (const [branchId, suffix, variantId] of [['branch_a', 'a', variantA], ['branch_b', 'b', variantB]] as const) {
      assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/specs', {
        id: `ops_spec_${suffix}`, branch_id: branchId, sku_id: `sku_${suffix}`, variant_id: variantId,
        material_type: 'GOLD', is_high_value: true, appraised_value_minor: 3000000,
        idempotency_key: `ops-spec-${suffix}`,
      })).status, 201);
    }

    const orderA = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/custom-orders', {
      id: 'ops_order_a', order_no: 'OPS-ORDER-A', branch_id: 'branch_a', customer_name: 'Customer A',
      garment_or_piece_type: 'Bracelet', sku_id: 'sku_a', collection_id: 'ops_collection_a',
      quoted_total_minor: 1000, idempotency_key: 'same-order-key',
    });
    const orderB = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/custom-orders', {
      id: 'ops_order_b', order_no: 'OPS-ORDER-B', branch_id: 'branch_b', customer_name: 'Customer B',
      garment_or_piece_type: 'Bracelet', sku_id: 'sku_b', collection_id: 'ops_collection_b',
      quoted_total_minor: 1000, idempotency_key: 'same-order-key',
    });
    assert.equal(orderA.status, 201);
    assert.equal(orderB.status, 201);
    assert.equal((orderB.json.custom_order as {id:string}).id, 'ops_order_b');

    const repairA = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/repairs', {
      id: 'ops_repair_a', repair_no: 'OPS-REPAIR-A', branch_id: 'branch_a', customer_name: 'Customer A',
      item_description: 'Gold bracelet', sku_id: 'sku_a', status: 'INTAKE', idempotency_key: 'same-repair-key',
    });
    const repairB = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/repairs', {
      id: 'ops_repair_b', repair_no: 'OPS-REPAIR-B', branch_id: 'branch_b', customer_name: 'Customer B',
      item_description: 'Gold bracelet', sku_id: 'sku_b', status: 'INTAKE', idempotency_key: 'same-repair-key',
    });
    assert.equal(repairA.status, 201);
    assert.equal(repairB.status, 201);

    const reservationA = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/reservations', {
      id: 'ops_reservation_a', reservation_no: 'OPS-RES-A', branch_id: 'branch_a', customer_name: 'Customer A',
      sku_id: 'sku_a', variant_id: variantA, qty: 1, reserved_price_minor: 1000, idempotency_key: 'same-reservation-key',
    });
    const reservationB = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/reservations', {
      id: 'ops_reservation_b', reservation_no: 'OPS-RES-B', branch_id: 'branch_b', customer_name: 'Customer B',
      sku_id: 'sku_b', variant_id: variantB, qty: 1, reserved_price_minor: 1000, idempotency_key: 'same-reservation-key',
    });
    assert.equal(reservationA.status, 201);
    assert.equal(reservationB.status, 201);

    const adjustmentA = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/stock-adjustments', {
      id: 'ops_adjustment_a', branch_id: 'branch_a', sku_id: 'sku_a', variant_id: variantA,
      qty_delta: 1, unit_value_minor: 3000000, reason_code: 'PHYSICAL_COUNT', idempotency_key: 'same-adjustment-key',
    });
    const adjustmentB = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/stock-adjustments', {
      id: 'ops_adjustment_b', branch_id: 'branch_b', sku_id: 'sku_b', variant_id: variantB,
      qty_delta: 1, unit_value_minor: 3000000, reason_code: 'PHYSICAL_COUNT', idempotency_key: 'same-adjustment-key',
    });
    assert.equal(adjustmentA.status, 201);
    assert.equal(adjustmentB.status, 201);

    seedBranchManager(sqlite, 'biz_apparel_ops', 'staff_apparel_ops_a');
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/custom-orders/ops_order_b/settle', {
      status: 'COMPLETED', payment_method: 'cash', idempotency_key: 'foreign-order-settle',
    }, 'staff_apparel_ops_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/repairs/ops_repair_b/complete', {
      metal_weight_out_grams: 1, payment_method: 'cash', idempotency_key: 'foreign-repair-complete',
    }, 'staff_apparel_ops_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/reservations/ops_reservation_b/status', {
      status: 'CANCELLED', idempotency_key: 'foreign-reservation-status',
    }, 'staff_apparel_ops_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/stock-adjustments/ops_adjustment_b/decide', {
      decision: 'APPROVE', idempotency_key: 'foreign-adjustment-decision',
    }, 'staff_apparel_ops_a')).status, 403);

    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/custom-orders', {
      id: 'ops_order_b', branch_id: 'branch_a', customer_name: 'Attempt', garment_or_piece_type: 'Bracelet',
      sku_id: 'sku_a', collection_id: 'ops_collection_a', quoted_total_minor: 1000, idempotency_key: 'foreign-order-id',
    }, 'staff_apparel_ops_a')).status, 403);
    const sharedCollectionOrder = await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/custom-orders', {
      id: 'ops_order_shared_collection', branch_id: 'branch_a', customer_name: 'Attempt', garment_or_piece_type: 'Bracelet',
      sku_id: 'sku_a', collection_id: 'ops_collection_b', quoted_total_minor: 1000, idempotency_key: 'shared-order-collection',
    }, 'staff_apparel_ops_a');
    assert.equal(sharedCollectionOrder.status, 201);
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/repairs', {
      id: 'ops_repair_b', branch_id: 'branch_a', customer_name: 'Attempt', item_description: 'Bracelet',
      sku_id: 'sku_a', idempotency_key: 'foreign-repair-id',
    }, 'staff_apparel_ops_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/reservations', {
      id: 'ops_reservation_b', branch_id: 'branch_a', customer_name: 'Attempt', sku_id: 'sku_a',
      variant_id: variantA, qty: 1, idempotency_key: 'foreign-reservation-id',
    }, 'staff_apparel_ops_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/reservations', {
      id: 'ops_reservation_foreign_variant', branch_id: 'branch_a', customer_name: 'Attempt', sku_id: 'sku_a',
      variant_id: variantB, qty: 1, idempotency_key: 'foreign-reservation-variant',
    }, 'staff_apparel_ops_a')).status, 404);
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/stock-adjustments', {
      id: 'ops_adjustment_b', branch_id: 'branch_a', sku_id: 'sku_a', variant_id: variantA,
      qty_delta: 1, unit_value_minor: 1000, idempotency_key: 'foreign-adjustment-id',
    }, 'staff_apparel_ops_a')).status, 403);
    assert.equal((await call(env, 'token_apparel_ops', 'POST', '/api/v2/apparel-fashion/stock-adjustments', {
      id: 'ops_adjustment_foreign_variant', branch_id: 'branch_a', sku_id: 'sku_a', variant_id: variantB,
      qty_delta: 1, unit_value_minor: 1000, idempotency_key: 'foreign-adjustment-variant',
    }, 'staff_apparel_ops_a')).status, 404);
  } finally {
    sqlite.close();
  }
});
