import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';
import { issueSkuStockForOperationsBatch, runBatches } from '../worker/modules/_shared/operationsCommon.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256Hex('maze-task-04b-10-test-jwt'),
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
    VALUES (?, ?, ?, ?, 'task-04b-10', ?, ?)`).run(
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
  const response = await workerApp.fetch(new Request(`https://maze-04b-10.test${opts.path}`, {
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

function seedSku(sqlite: DatabaseSync, businessId: string, skuId = 'sku_shared'): void {
  sqlite.prepare(`INSERT INTO vendor_skus (
    business_id, id, branch_id, sku_code, name, category, unit, updated_at
  ) VALUES (?, ?, 'branch_a', ?, ?, 'General', 'each', ?)`).run(
    businessId, skuId, skuId.toUpperCase(), skuId, new Date().toISOString()
  );
}

function seedWarehouse(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO warehouses (
    business_id, id, branch_id, code, name, is_default, active, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)`).run(
    businessId, id, branchId, id.toUpperCase(), id, now, now
  );
}

function seedStock(sqlite: DatabaseSync, businessId: string, branchId: string, qty: number): void {
  sqlite.prepare(`INSERT INTO vendor_stock_levels (
    business_id, sku_id, branch_id, warehouse_id, qty, updated_at
  ) VALUES (?, 'sku_shared', ?, 'default', ?, ?)`).run(
    businessId, branchId, qty, new Date().toISOString()
  );
}

function seedReorderRule(
  sqlite: DatabaseSync, businessId: string, id: string, branchId: string
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO warehouse_reorder_rules (
    id, business_id, branch_id, warehouse_id, sku_id, min_qty, reorder_point,
    reorder_qty, effective_from, created_at, updated_at
  ) VALUES (?, ?, ?, 'default', 'sku_shared', 1, 2, 3, '2026-01-01', ?, ?)`).run(
    id, businessId, branchId, now, now
  );
}

function seedReservation(
  sqlite: DatabaseSync, businessId: string, id: string, branchId: string
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO stock_reservations (
    id, business_id, branch_id, warehouse_id, sku_id, reference_type, reference_id,
    qty_reserved, qty_fulfilled, status, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'default', 'sku_shared', 'OTHER', ?, 2, 0, 'ACTIVE', ?, ?, ?)`).run(
    id, businessId, branchId, `ref_${id}`, `idem_${id}`, now, now
  );
}

function seedTransfer(
  sqlite: DatabaseSync,
  businessId: string,
  id: string,
  fromBranchId: string,
  toBranchId: string,
  status: 'DRAFT' | 'IN_TRANSIT'
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO stock_transfer_orders (
    id, business_id, transfer_no, transfer_scope, from_branch_id, from_warehouse_id,
    to_branch_id, to_warehouse_id, status, transfer_date, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'INTER_BRANCH', ?, 'default', ?, 'default', ?, '2026-12-16', ?, ?, ?)`).run(
    id, businessId, `no_${id}`, fromBranchId, toBranchId, status, `idem_${id}`, now, now
  );
  sqlite.prepare(`INSERT INTO stock_transfer_lines (
    id, transfer_id, business_id, sku_id, sku_name, qty_requested, updated_at
  ) VALUES (?, ?, ?, 'sku_shared', 'Shared SKU', 1, ?)`).run(
    `line_${id}`, id, businessId, now
  );
}

function seedStocktake(
  sqlite: DatabaseSync, businessId: string, id: string, branchId: string, status = 'COUNTING'
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO stocktake_sessions (
    id, business_id, branch_id, warehouse_id, session_no, session_type,
    status, count_date, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'default', ?, 'FULL', ?, '2026-12-16', ?, ?, ?)`).run(
    id, businessId, branchId, `STK_${id}`, status, `idem_${id}`, now, now
  );
  sqlite.prepare(`INSERT INTO stocktake_lines (
    id, session_id, business_id, sku_id, sku_name, system_qty, updated_at
  ) VALUES (?, ?, ?, 'sku_shared', 'Shared SKU', 5, ?)`).run(
    `line_${id}`, id, businessId, now
  );
}

function seedGit(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO inventory_goods_in_transit (
    id, business_id, branch_id, warehouse_id, sku_id, category, shipment_ref,
    supplier_name, dispatch_date, qty_shipped, unit_cost_minor, status,
    dispatch_journal_id, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'default', 'sku_shared', 'General', ?, 'Supplier', '2026-12-15', 5, 100, 'IN_TRANSIT', ?, ?, ?, ?)`).run(
    id, businessId, branchId, `shipment_${id}`, `journal_${id}`, `idem_${id}`, now, now
  );
}

function seedConsignment(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO inventory_consignment_lots (
    id, business_id, branch_id, direction, counterparty_name, sku_id, category, lot_ref,
    qty_initial, qty_remaining, unit_cost_minor, agreed_remit_minor, status,
    idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'CONSIGNMENT_OUT', 'Consignor', 'sku_shared', 'General', ?, 5, 5, 100, 0, 'OPEN', ?, ?, ?)`).run(
    id, businessId, branchId, `lot_${id}`, `idem_${id}`, now, now
  );
}

test('bulk inventory valuation issues share one loaded state per SKU and preserve same-SKU order', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'valuation_batch_test';
    seedBusiness(sqlite, businessId, 'valuation-batch-test-token');
    seedSku(sqlite, businessId, 'sku_shared');
    seedSku(sqlite, businessId, 'sku_second');
    seedStock(sqlite, businessId, 'branch_a', 10);
    const now = new Date().toISOString();
    sqlite.prepare(
      `INSERT INTO vendor_stock_levels (
        business_id, sku_id, branch_id, warehouse_id, qty, updated_at
      ) VALUES (?, 'sku_second', 'branch_a', 'default', 10, ?)`
    ).run(businessId, now);
    sqlite.prepare(
      'UPDATE vendor_skus SET cost_price_minor = 100 WHERE business_id = ? AND id IN (?, ?)'
    ).run(businessId, 'sku_shared', 'sku_second');
    sqlite.prepare(
      `INSERT INTO inventory_valuation_policies (
        id, business_id, category, method, effective_from, verification_status,
        created_by, created_at, updated_at
      ) VALUES (?, ?, 'General', 'FIFO', '2026-01-01', 'VERIFIED', ?, ?, ?)`
    ).run('policy_valuation_batch', businessId, businessId, now, now);
    const insertLayer = sqlite.prepare(
      `INSERT INTO inventory_cost_layers (
        id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
        source_type, source_id, receipt_date, seq, unit_cost_minor, landed_addon_minor,
        original_qty, remaining_qty, remaining_value_minor, status, created_at, updated_at
      ) VALUES (?, ?, 'branch_a', 'default', ?, 'General', 'FIFO', 'RECEIPT', ?, ?, ?, ?, 0, ?, ?, ?, 'ACTIVE', ?, ?)`
    );
    for (const skuId of ['sku_shared', 'sku_second']) {
      insertLayer.run(`layer_${skuId}_1`, businessId, skuId, `receipt_${skuId}_1`,
        '2026-01-01', 1, 100, 3, 3, 300, now, now);
      insertLayer.run(`layer_${skuId}_2`, businessId, skuId, `receipt_${skuId}_2`,
        '2026-02-01', 2, 200, 7, 7, 1400, now, now);
    }

    const batch = await issueSkuStockForOperationsBatch(env.DB, {
      businessId,
      branchId: 'branch_a',
      warehouseId: 'default',
      issueDate: '2026-12-19',
      actorUid: businessId,
      nowIso: now,
      issues: [
        { skuId: 'sku_shared', qty: 4, issueId: 'issue_shared_1' },
        { skuId: 'sku_second', qty: 3, issueId: 'issue_second_1' },
        { skuId: 'sku_shared', qty: 3, issueId: 'issue_shared_2' },
        { skuId: 'sku_second', qty: 8, issueId: 'issue_second_2' },
      ],
    });

    assert.equal(batch.results[0].total_cost_minor, 500);
    assert.equal(batch.results[1].total_cost_minor, 300);
    assert.equal(batch.results[2].total_cost_minor, 600);
    assert.ok(batch.results[3].error, 'the second same-SKU issue must see the first issue’s reduced quantity');
    assert.ok(env.DB.batch, 'D1 batch support is required for valuation persistence');
    await env.DB.batch(batch.persist_statements);

    assert.equal((sqlite.prepare(
      'SELECT qty FROM vendor_stock_levels WHERE business_id = ? AND sku_id = ?'
    ).get(businessId, 'sku_shared') as { qty: number }).qty, 3);
    assert.equal((sqlite.prepare(
      'SELECT qty FROM vendor_stock_levels WHERE business_id = ? AND sku_id = ?'
    ).get(businessId, 'sku_second') as { qty: number }).qty, 7);
    assert.equal((sqlite.prepare(
      'SELECT remaining_qty FROM inventory_cost_layers WHERE business_id = ? AND id = ?'
    ).get(businessId, 'layer_sku_shared_2') as { remaining_qty: number }).remaining_qty, 3);
    assert.equal((sqlite.prepare(
      'SELECT remaining_qty FROM inventory_cost_layers WHERE business_id = ? AND id = ?'
    ).get(businessId, 'layer_sku_second_2') as { remaining_qty: number }).remaining_qty, 7);
  } finally {
    sqlite.close();
  }
});

test('04B-10 warehouse read endpoints return only the selected branch resources', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_warehouse_reads';
    seedBusiness(sqlite, businessId, 'authz-warehouse-reads-token');
    seedBranchManager(sqlite, businessId, 'authz_warehouse_reads_manager', 'branch_a');
    seedSku(sqlite, businessId);
    seedWarehouse(sqlite, businessId, 'warehouse_a', 'branch_a');
    seedWarehouse(sqlite, businessId, 'warehouse_b', 'branch_b');
    seedStock(sqlite, businessId, 'branch_a', 10);
    seedStock(sqlite, businessId, 'branch_b', 50);
    seedReorderRule(sqlite, businessId, 'rule_a', 'branch_a');
    seedReorderRule(sqlite, businessId, 'rule_b', 'branch_b');
    seedReorderRule(sqlite, businessId, 'rule_all', '*');
    seedReservation(sqlite, businessId, 'reservation_a', 'branch_a');
    seedReservation(sqlite, businessId, 'reservation_b', 'branch_b');
    seedTransfer(sqlite, businessId, 'transfer_a_to_b', 'branch_a', 'branch_b', 'DRAFT');
    seedTransfer(sqlite, businessId, 'transfer_b_to_b', 'branch_b', 'branch_b', 'DRAFT');
    seedStocktake(sqlite, businessId, 'stocktake_a', 'branch_a');
    seedStocktake(sqlite, businessId, 'stocktake_b', 'branch_b');

    const stock = await requestJson(env, {
      token: 'authz-warehouse-reads-token', method: 'GET',
      path: '/api/v2/warehouse/stock?branch_id=branch_a',
      staffId: 'authz_warehouse_reads_manager',
    });
    assert.equal(stock.status, 200);
    assert.deepEqual((stock.json.stock as Array<{ branch_id: string }>).map((r) => r.branch_id), ['branch_a']);
    assert.deepEqual((stock.json.branches as Array<{ id: string }>).map((r) => r.id), ['branch_a']);
    assert.deepEqual((stock.json.warehouses as Array<{ id: string }>).map((r) => r.id), ['warehouse_a']);
    assert.deepEqual(
      (stock.json.reservations as Array<{ id: string }>).map((r) => r.id),
      ['reservation_a']
    );

    const rules = await requestJson(env, {
      token: 'authz-warehouse-reads-token', method: 'GET',
      path: '/api/v2/warehouse/reorder-rules?branch_id=branch_a',
      staffId: 'authz_warehouse_reads_manager',
    });
    assert.equal(rules.status, 200);
    assert.deepEqual(
      (rules.json.rules as Array<{ id: string }>).map((r) => r.id).sort(),
      ['rule_a', 'rule_all']
    );

    const transfers = await requestJson(env, {
      token: 'authz-warehouse-reads-token', method: 'GET',
      path: '/api/v2/warehouse/transfers?branch_id=branch_a',
      staffId: 'authz_warehouse_reads_manager',
    });
    assert.equal(transfers.status, 200);
    assert.deepEqual(
      (transfers.json.transfers as Array<{ id: string }>).map((r) => r.id),
      ['transfer_a_to_b']
    );
    assert.equal(
      ((transfers.json.transfers as Array<{ lines: unknown[] }>)[0]?.lines || []).length,
      1
    );

    const stocktakes = await requestJson(env, {
      token: 'authz-warehouse-reads-token', method: 'GET',
      path: '/api/v2/warehouse/stocktakes?branch_id=branch_a',
      staffId: 'authz_warehouse_reads_manager',
    });
    assert.equal(stocktakes.status, 200);
    const visibleSessions = stocktakes.json.sessions as Array<{
      id: string;
      lines: Array<{ session_id: string }>;
    }>;
    assert.deepEqual(visibleSessions.map((r) => r.id), ['stocktake_a']);
    assert.equal(visibleSessions[0]?.lines.length, 1);
    assert.equal(visibleSessions[0]?.lines.every((line) => line.session_id === 'stocktake_a'), true);
  } finally {
    sqlite.close();
  }
});

test('04B-10 warehouse direct-ID mutations reject another branch and preserve stored records', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_warehouse_writes';
    seedBusiness(sqlite, businessId, 'authz-warehouse-writes-token');
    seedBranchManager(sqlite, businessId, 'authz_warehouse_writes_manager', 'branch_a');
    seedTestStaff(sqlite, { businessId, staffId: 'authz_warehouse_writes_hr', role: 'hr_manager' });
    sqlite.prepare(`UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a'
      WHERE id = ? AND business_id = ?`).run(`ra_${businessId}_authz_warehouse_writes_hr`, businessId);
    seedSku(sqlite, businessId);
    seedWarehouse(sqlite, businessId, 'warehouse_b', 'branch_b');
    seedReservation(sqlite, businessId, 'reservation_b', 'branch_b');
    seedTransfer(sqlite, businessId, 'transfer_from_b', 'branch_b', 'branch_a', 'DRAFT');
    seedTransfer(sqlite, businessId, 'transfer_to_b', 'branch_a', 'branch_b', 'IN_TRANSIT');
    seedStocktake(sqlite, businessId, 'stocktake_b', 'branch_b', 'PENDING_APPROVAL');

    const managerWarehouseCreate = await requestJson(env, {
      token: 'authz-warehouse-writes-token', method: 'POST',
      path: '/api/v2/warehouse/warehouses', staffId: 'authz_warehouse_writes_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', id: 'warehouse_manager_new',
        code: 'MGR-NEW', name: 'Manager Must Not Create Warehouse', idempotency_key: 'warehouse-manager-denied',
      },
    });
    assert.equal(managerWarehouseCreate.status, 403);

    const hrWarehouseCreate = await requestJson(env, {
      token: 'authz-warehouse-writes-token', method: 'POST',
      path: '/api/v2/warehouse/warehouses', staffId: 'authz_warehouse_writes_hr',
      body: {
        business_id: businessId, branch_id: 'branch_a', id: 'warehouse_hr_new',
        code: 'HR-NEW', name: 'HR Created Warehouse', idempotency_key: 'warehouse-hr-create',
      },
    });
    assert.equal(hrWarehouseCreate.status, 201);

    const hrCannotCreateOutsideScope = await requestJson(env, {
      token: 'authz-warehouse-writes-token', method: 'POST',
      path: '/api/v2/warehouse/warehouses', staffId: 'authz_warehouse_writes_hr',
      body: {
        business_id: businessId, branch_id: 'branch_b', id: 'warehouse_hr_other',
        code: 'HR-OTHER', name: 'Out of Scope Warehouse', idempotency_key: 'warehouse-hr-outside',
      },
    });
    assert.equal(hrCannotCreateOutsideScope.status, 403);

    const warehouseMove = await requestJson(env, {
      token: 'authz-warehouse-writes-token', method: 'POST',
      path: '/api/v2/warehouse/warehouses', staffId: 'authz_warehouse_writes_hr',
      body: {
        business_id: businessId, branch_id: 'branch_a', id: 'warehouse_b',
        code: 'MOVED', name: 'Attempted cross-branch move', idempotency_key: 'warehouse-move',
      },
    });
    assert.equal(warehouseMove.status, 403);

    const release = await requestJson(env, {
      token: 'authz-warehouse-writes-token', method: 'POST',
      path: '/api/v2/warehouse/reservations', staffId: 'authz_warehouse_writes_manager',
      body: {
        business_id: businessId, action: 'RELEASE', reservation_id: 'reservation_b',
        idempotency_key: 'release-foreign',
      },
    });
    assert.equal(release.status, 403);

    const dispatch = await requestJson(env, {
      token: 'authz-warehouse-writes-token', method: 'POST',
      path: '/api/v2/warehouse/transfers/transfer_from_b/dispatch',
      staffId: 'authz_warehouse_writes_manager',
      body: { business_id: businessId, idempotency_key: 'dispatch-foreign' },
    });
    assert.equal(dispatch.status, 403);

    const receive = await requestJson(env, {
      token: 'authz-warehouse-writes-token', method: 'POST',
      path: '/api/v2/warehouse/transfers/transfer_to_b/receive',
      staffId: 'authz_warehouse_writes_manager',
      body: { business_id: businessId, idempotency_key: 'receive-foreign' },
    });
    assert.equal(receive.status, 403);

    for (const [path, key] of [
      ['/api/v2/warehouse/stocktakes/stocktake_b/counts', 'counts-foreign'],
      ['/api/v2/warehouse/stocktakes/stocktake_b/submit-review', 'review-foreign'],
      ['/api/v2/warehouse/stocktakes/stocktake_b/approve', 'approve-foreign'],
      ['/api/v2/warehouse/stocktakes/stocktake_b/post', 'post-foreign'],
    ]) {
      const result = await requestJson(env, {
        token: 'authz-warehouse-writes-token', method: 'POST', path,
        staffId: 'authz_warehouse_writes_manager',
        body: { business_id: businessId, idempotency_key: key, counts: [] },
      });
      assert.equal(result.status, 403, path);
    }

    assert.equal(
      (sqlite.prepare('SELECT branch_id FROM warehouses WHERE business_id = ? AND id = ?')
        .get(businessId, 'warehouse_b') as { branch_id: string }).branch_id,
      'branch_b'
    );
    assert.equal(
      (sqlite.prepare('SELECT status FROM stock_reservations WHERE business_id = ? AND id = ?')
        .get(businessId, 'reservation_b') as { status: string }).status,
      'ACTIVE'
    );
    assert.equal(
      (sqlite.prepare('SELECT status FROM stock_transfer_orders WHERE business_id = ? AND id = ?')
        .get(businessId, 'transfer_from_b') as { status: string }).status,
      'DRAFT'
    );
    assert.equal(
      (sqlite.prepare('SELECT status FROM stock_transfer_orders WHERE business_id = ? AND id = ?')
        .get(businessId, 'transfer_to_b') as { status: string }).status,
      'IN_TRANSIT'
    );
    assert.equal(
      (sqlite.prepare('SELECT status FROM stocktake_sessions WHERE business_id = ? AND id = ?')
        .get(businessId, 'stocktake_b') as { status: string }).status,
      'PENDING_APPROVAL'
    );
    assert.equal(
      (sqlite.prepare('SELECT counted_qty FROM stocktake_lines WHERE business_id = ? AND session_id = ?')
        .get(businessId, 'stocktake_b') as { counted_qty: number | null }).counted_qty,
      null
    );
  } finally {
    sqlite.close();
  }
});

test('04B-10 inventory consolidated settings and direct branch-owned records deny cross-branch access', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_inventory_writes';
    seedBusiness(sqlite, businessId, 'authz-inventory-writes-token');
    seedBranchManager(sqlite, businessId, 'authz_inventory_writes_manager', 'branch_a');
    seedSku(sqlite, businessId);
    seedGit(sqlite, businessId, 'git_b', 'branch_b');
    seedConsignment(sqlite, businessId, 'consignment_b', 'branch_b');

    const getPolicies = await requestJson(env, {
      token: 'authz-inventory-writes-token', method: 'GET',
      path: '/api/v2/inventory/policies?branch_id=branch_a',
      staffId: 'authz_inventory_writes_manager',
    });
    assert.equal(getPolicies.status, 403);

    const postPolicy = await requestJson(env, {
      token: 'authz-inventory-writes-token', method: 'POST',
      path: '/api/v2/inventory/policies', staffId: 'authz_inventory_writes_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', category: 'General',
        method: 'FIFO', effective_from: '2026-12-16', reason: 'test',
        idempotency_key: 'policy-branch-denied',
      },
    });
    assert.equal(postPolicy.status, 403);

    const standardCost = await requestJson(env, {
      token: 'authz-inventory-writes-token', method: 'POST',
      path: '/api/v2/inventory/standard-costs', staffId: 'authz_inventory_writes_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', sku_id: 'sku_shared',
        standard_cost_minor: 100, effective_from: '2026-12-16',
        idempotency_key: 'standard-cost-branch-denied',
      },
    });
    assert.equal(standardCost.status, 403);

    const receiveGit = await requestJson(env, {
      token: 'authz-inventory-writes-token', method: 'POST',
      path: '/api/v2/inventory/git/receive', staffId: 'authz_inventory_writes_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', git_id: 'git_b',
        qty_received: 2, idempotency_key: 'git-receive-foreign',
      },
    });
    assert.equal(receiveGit.status, 403);

    const returnConsignment = await requestJson(env, {
      token: 'authz-inventory-writes-token', method: 'POST',
      path: '/api/v2/inventory/consignment', staffId: 'authz_inventory_writes_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', action: 'OUT_RETURN',
        consignment_id: 'consignment_b', qty: 1, idempotency_key: 'consignment-return-foreign',
      },
    });
    assert.equal(returnConsignment.status, 404);

    assert.equal(
      (sqlite.prepare('SELECT status, qty_received FROM inventory_goods_in_transit WHERE business_id = ? AND id = ?')
        .get(businessId, 'git_b') as { status: string; qty_received: number }).status,
      'IN_TRANSIT'
    );
    assert.equal(
      (sqlite.prepare('SELECT qty_remaining FROM inventory_consignment_lots WHERE business_id = ? AND id = ?')
        .get(businessId, 'consignment_b') as { qty_remaining: number }).qty_remaining,
      5
    );
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS count FROM inventory_valuation_policies WHERE business_id = ? AND category = ?')
        .get(businessId, 'General')?.count ?? 0,
      0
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

test('04B-10 inventory and warehouse route handlers keep tenant, branch and parent boundaries', () => {
  const inventory = readFileSync(new URL('../worker/modules/inventory/routes.ts', import.meta.url), 'utf8');
  const warehouse = readFileSync(new URL('../worker/modules/warehouse/routes.ts', import.meta.url), 'utf8');

  for (const path of ['/api/v2/inventory/policies']) {
    assertRouteContains(inventory, 'GET', path, ['resolveConsolidatedOrBranchScope', 'require consolidated access']);
  }
  assertRouteContains(inventory, 'POST', '/api/v2/inventory/policies', [
    'resolveConsolidatedOrBranchScope', 'require consolidated access',
  ]);
  assertRouteContains(warehouse, 'POST', '/api/v2/warehouse/reorder-rules', [
    'resolveConsolidatedOrBranchScope', 'loadWarehouseProducts(env.DB, businessId, [skuId])', 'id = ? AND branch_id = ? AND active = 1',
  ]);
  assertRouteContains(warehouse, 'POST', '/api/v2/warehouse/transfers', [
    'resolveBranchId(ctx, body.from_branch_id)', 'resolveBranchId(ctx, body.to_branch_id)',
    'assertWarehouseBranch', 'scopedIdempotencyKey',
  ]);
  assertRouteContains(warehouse, 'POST', '/api/v2/warehouse/stocktakes', [
    'resolveBranchId(ctx, body.branch_id)', 'assertWarehouseBranch',
  ]);
  assertRouteContains(inventory, 'POST', '/api/v2/inventory/standard-costs', [
    'resolveConsolidatedOrBranchScope', 'require consolidated access',
    'WHERE business_id = ? AND id = ?',
  ]);
  assertRouteContains(inventory, 'GET', '/api/v2/inventory/valuation', [
    'resolveBranchId', 'requirePermission', 'WHERE business_id = ? AND branch_id = ?',
  ]);
  for (const path of [
    '/api/v2/inventory/receipts', '/api/v2/inventory/issues',
    '/api/v2/inventory/landed-costs', '/api/v2/inventory/writedowns',
    '/api/v2/inventory/impairments', '/api/v2/inventory/git/dispatch',
    '/api/v2/inventory/adjustments',
  ]) {
    assertRouteContains(inventory, 'POST', path, ['resolveBranchId', 'requirePermission']);
  }
  assertRouteContains(inventory, 'POST', '/api/v2/inventory/git/receive', [
    'resolveTenantBranchId(ctx, gitRow.branch_id)', 'requirePermission',
    'WHERE business_id = ? AND id = ? AND branch_id = ?',
  ]);
  assertRouteContains(inventory, 'POST', '/api/v2/inventory/consignment', [
    'resolveBranchId', 'scopedIdempotencyKey',
    "AND branch_id = ? AND direction = 'CONSIGNMENT_OUT'",
    "AND branch_id = ? AND direction = 'CONSIGNMENT_IN'",
  ]);

  assertRouteContains(warehouse, 'GET', '/api/v2/warehouse/stock', [
    'resolveConsolidatedOrBranchScope', 'branchFilter', 'reservations:',
  ]);
  assertRouteContains(warehouse, 'POST', '/api/v2/warehouse/warehouses', [
    'existingWarehouse', 'resolveTenantBranchId(ctx, existingWarehouse.branch_id)',
    'requirePermission', 'scopedIdempotencyKey',
  ]);
  assertRouteContains(warehouse, 'GET', '/api/v2/warehouse/reorder-rules', [
    'resolveConsolidatedOrBranchScope', 'branchClause',
  ]);
  assertRouteContains(warehouse, 'POST', '/api/v2/warehouse/reservations', [
    'resolveTenantBranchId(ctx, existing.branch_id)', 'AND branch_id = ?',
    "refType === 'TRANSFER_ORDER'",
  ]);
  assertRouteContains(warehouse, 'GET', '/api/v2/warehouse/transfers', [
    'resolveConsolidatedOrBranchScope', 'from_branch_id', 'to_branch_id',
  ]);
  assertRouteContains(warehouse, 'POST', '/api/v2/warehouse/transfers/:id/dispatch', [
    'resolveTenantBranchId(ctx, order.from_branch_id)', 'requirePermission',
    'AND from_branch_id = ?',
  ]);
  assertRouteContains(warehouse, 'POST', '/api/v2/warehouse/transfers/:id/receive', [
    'resolveTenantBranchId(ctx, order.to_branch_id)', 'requirePermission',
    'AND to_branch_id = ?',
  ]);
  assertRouteContains(warehouse, 'GET', '/api/v2/warehouse/stocktakes', [
    'resolveConsolidatedOrBranchScope', 'branchClause', 'stocktake_lines',
  ]);
  for (const path of [
    '/api/v2/warehouse/stocktakes/:id/counts',
    '/api/v2/warehouse/stocktakes/:id/submit-review',
    '/api/v2/warehouse/stocktakes/:id/approve',
    '/api/v2/warehouse/stocktakes/:id/post',
  ]) {
    assertRouteContains(warehouse, 'POST', path, [
      'resolveTenantBranchId(ctx, session.branch_id)', 'requirePermission',
    ]);
  }
});


test('warehouse transfer receive batches distinct SKU valuation and persists each final SKU state once', () => {
  const warehouse = readFileSync(new URL('../worker/modules/warehouse/routes.ts', import.meta.url), 'utf8');
  const block = routeBlock(warehouse, 'POST', '/api/v2/warehouse/transfers/:id/receive');
  assert.ok(block.includes('loadWarehouseSkuStates(env.DB'));
  assert.ok(block.includes('skuIds: resolvedReceiveItems.map'));
  assert.ok(block.includes('lastStateIndexBySku'));
  assert.ok(!block.includes('loadWarehouseSkuState(env.DB'));
});

test('warehouse stocktake posting batches valuation reads across counted SKU lines', () => {
  const warehouse = readFileSync(new URL('../worker/modules/warehouse/routes.ts', import.meta.url), 'utf8');
  const block = routeBlock(warehouse, 'POST', '/api/v2/warehouse/stocktakes/:id/post');
  assert.ok(block.includes('const countedLines = lines.filter'));
  assert.ok(block.includes('loadWarehouseSkuStates(env.DB'));
  assert.ok(block.includes('skuIds: countedLines.map((line) => line.sku_id)'));
  assert.ok(block.includes('loadedBySku.get(line.sku_id)'));
  assert.ok(!block.includes('loadWarehouseSkuState(env.DB'));
});

test('reservation capacity triggers reject stale concurrent reservations across stock domains', async () => {
  const { sqlite, env } = createTestEnv();
  const businessId = 'biz_reservation_capacity';
  const token = 'tok_reservation_capacity';
  seedBusiness(sqlite, businessId, token);
  seedSku(sqlite, businessId);
  seedStock(sqlite, businessId, 'branch_a', 5);
  const now = new Date().toISOString();

  const stockReservation = (id: string) =>
    env.DB.prepare(`INSERT INTO stock_reservations (
      id, business_id, branch_id, warehouse_id, sku_id, reference_type, reference_id,
      qty_reserved, qty_fulfilled, status, idempotency_key, created_at, updated_at
    ) VALUES (?, ?, 'branch_a', 'default', 'sku_shared', 'OTHER', ?, 3, 0, 'ACTIVE', ?, ?, ?)`)
      .bind(id, businessId, `ref_${id}`, `idem_${id}`, now, now);
  const incrementCounter = () =>
    env.DB.prepare(`UPDATE vendor_stock_levels
      SET reserved_qty = COALESCE(reserved_qty, 0) + 3
      WHERE business_id = ? AND branch_id = 'branch_a'
        AND warehouse_id = 'default' AND sku_id = 'sku_shared'`)
      .bind(businessId);

  await runBatches(env.DB, [stockReservation('res_stock_1'), incrementCounter()]);
  await assert.rejects(
    runBatches(env.DB, [stockReservation('res_stock_2'), incrementCounter()]),
    (error: unknown) => {
      const value = error as { status?: number; code?: string };
      return value.status === 409 && value.code === 'INSUFFICIENT_AVAILABLE_STOCK';
    }
  );
  assert.equal(
    Number((sqlite.prepare(`SELECT COUNT(*) AS n FROM stock_reservations WHERE business_id = ?`).get(businessId) as { n: number }).n),
    1,
    'the failed D1 batch must roll back the second reservation row'
  );
  assert.equal(
    Number((sqlite.prepare(`SELECT reserved_qty FROM vendor_stock_levels WHERE business_id = ? AND sku_id = 'sku_shared'`).get(businessId) as { reserved_qty: number }).reserved_qty),
    3
  );

  const releasedNow = new Date().toISOString();
  await runBatches(env.DB, [
    env.DB.prepare(`INSERT INTO stock_reservations (
      id, business_id, branch_id, warehouse_id, sku_id, reference_type, reference_id,
      qty_reserved, qty_fulfilled, status, idempotency_key, created_at, updated_at
    ) VALUES ('res_reactivate', ?, 'branch_a', 'default', 'sku_shared', 'OTHER', 'ref_reactivate', 3, 0, 'RELEASED', 'idem_reactivate', ?, ?)`)
      .bind(businessId, releasedNow, releasedNow),
  ]);
  await assert.rejects(
    runBatches(env.DB, [
      env.DB.prepare(`UPDATE stock_reservations SET status = 'ACTIVE' WHERE business_id = ? AND id = 'res_reactivate'`)
        .bind(businessId),
    ]),
    (error: unknown) => {
      const value = error as { status?: number; code?: string };
      return value.status === 409 && value.code === 'INSUFFICIENT_AVAILABLE_STOCK';
    }
  );
  assert.equal(
    String((sqlite.prepare(`SELECT status FROM stock_reservations WHERE business_id = ? AND id = 'res_reactivate'`).get(businessId) as { status: string }).status),
    'RELEASED',
    'a reactivation that exceeds stock capacity must be rolled back'
  );

  const second = createTestEnv();
  seedBusiness(second.sqlite, 'biz_hw_capacity', 'tok_hw_capacity');
  seedSku(second.sqlite, 'biz_hw_capacity');
  seedStock(second.sqlite, 'biz_hw_capacity', 'branch_a', 5);
  const hwNow = new Date().toISOString();
  const hwInsert = (id: string) =>
    second.env.DB.prepare(`INSERT INTO hw_stock_reservations (
      id, business_id, branch_id, warehouse_id, quotation_id, project_id,
      sku_id, item_name, qty_reserved_milli, status, expires_at, created_by, created_at, updated_at
    ) VALUES (?, 'biz_hw_capacity', 'branch_a', 'default', ?, NULL, 'sku_shared', 'Shared SKU', 3000, 'ACTIVE', ?, 'biz_hw_capacity', ?, ?)`)
      .bind(id, `quote_${id}`, new Date(Date.now() + 3600_000).toISOString(), hwNow, hwNow);
  const hwIncrement = () =>
    second.env.DB.prepare(`UPDATE vendor_stock_levels
      SET reserved_qty = COALESCE(reserved_qty, 0) + 3
      WHERE business_id = 'biz_hw_capacity' AND branch_id = 'branch_a'
        AND warehouse_id = 'default' AND sku_id = 'sku_shared'`);

  await runBatches(second.env.DB, [hwInsert('hw_res_1'), hwIncrement()]);
  await assert.rejects(
    runBatches(second.env.DB, [stockReservationFor(second.env.DB, 'biz_hw_capacity', 'res_cross_domain'), hwIncrement()]),
    (error: unknown) => {
      const value = error as { status?: number; code?: string };
      return value.status === 409 && value.code === 'INSUFFICIENT_AVAILABLE_STOCK';
    }
  );
  assert.equal(
    Number((second.sqlite.prepare(`SELECT COUNT(*) AS n FROM stock_reservations WHERE business_id = 'biz_hw_capacity'`).get() as { n: number }).n),
    0,
    'a stock reservation must also respect active hardware reservations'
  );
  assert.equal(
    Number((second.sqlite.prepare(`SELECT COUNT(*) AS n FROM hw_stock_reservations WHERE business_id = 'biz_hw_capacity'`).get() as { n: number }).n),
    1
  );

  const releasedHwNow = new Date().toISOString();
  await runBatches(second.env.DB, [
    second.env.DB.prepare(`INSERT INTO hw_stock_reservations (
      id, business_id, branch_id, warehouse_id, quotation_id, project_id,
      sku_id, item_name, qty_reserved_milli, status, expires_at, created_by, created_at, updated_at
    ) VALUES ('hw_res_reactivate', 'biz_hw_capacity', 'branch_a', 'default', 'quote_reactivate', NULL, 'sku_shared', 'Shared SKU', 3000, 'RELEASED', ?, 'biz_hw_capacity', ?, ?)`)
      .bind(new Date(Date.now() + 3600_000).toISOString(), releasedHwNow, releasedHwNow),
  ]);
  await assert.rejects(
    runBatches(second.env.DB, [
      second.env.DB.prepare(`UPDATE hw_stock_reservations SET status = 'ACTIVE'
        WHERE business_id = 'biz_hw_capacity' AND id = 'hw_res_reactivate'`),
    ]),
    (error: unknown) => {
      const value = error as { status?: number; code?: string };
      return value.status === 409 && value.code === 'INSUFFICIENT_AVAILABLE_STOCK';
    }
  );
  assert.equal(
    String((second.sqlite.prepare(`SELECT status FROM hw_stock_reservations
      WHERE business_id = 'biz_hw_capacity' AND id = 'hw_res_reactivate'`).get() as { status: string }).status),
    'RELEASED'
  );

  const third = createTestEnv();
  seedBusiness(third.sqlite, 'biz_stock_hw_capacity', 'tok_stock_hw_capacity');
  seedSku(third.sqlite, 'biz_stock_hw_capacity');
  seedStock(third.sqlite, 'biz_stock_hw_capacity', 'branch_a', 5);
  await runBatches(third.env.DB, [
    stockReservationFor(third.env.DB, 'biz_stock_hw_capacity', 'res_stock_existing'),
  ]);
  const hwCapacityNow = new Date().toISOString();
  await assert.rejects(
    runBatches(third.env.DB, [
      third.env.DB.prepare(`INSERT INTO hw_stock_reservations (
        id, business_id, branch_id, warehouse_id, quotation_id, project_id,
        sku_id, item_name, qty_reserved_milli, status, expires_at, created_by, created_at, updated_at
      ) VALUES ('hw_over_capacity', 'biz_stock_hw_capacity', 'branch_a', 'default', 'quote_over_capacity', NULL, 'sku_shared', 'Shared SKU', 3000, 'ACTIVE', ?, 'biz_stock_hw_capacity', ?, ?)`)
        .bind(new Date(Date.now() + 3600_000).toISOString(), hwCapacityNow, hwCapacityNow),
    ]),
    (error: unknown) => {
      const value = error as { status?: number; code?: string };
      return value.status === 409 && value.code === 'INSUFFICIENT_AVAILABLE_STOCK';
    }
  );
  assert.equal(
    Number((third.sqlite.prepare(`SELECT COUNT(*) AS n FROM hw_stock_reservations WHERE business_id = 'biz_stock_hw_capacity'`).get() as { n: number }).n),
    0,
    'hardware reservations must respect existing normalized stock reservations'
  );
});

function stockReservationFor(
  db: TestEnv['DB'],
  businessId: string,
  id: string
) {
  const now = new Date().toISOString();
  return db.prepare(`INSERT INTO stock_reservations (
    id, business_id, branch_id, warehouse_id, sku_id, reference_type, reference_id,
    qty_reserved, qty_fulfilled, status, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, 'branch_a', 'default', 'sku_shared', 'OTHER', ?, 3, 0, 'ACTIVE', ?, ?, ?)`)
    .bind(id, businessId, `ref_${id}`, `idem_${id}`, now, now);
}
