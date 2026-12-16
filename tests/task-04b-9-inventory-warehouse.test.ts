import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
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
    JWT_SECRET: sha256Hex('maze-task-04b-9-inventory-warehouse-test'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, uid: string, token: string, branches: string[]): void {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: `${uid} Shop`,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'retail_duka',
    branch_ids: branches,
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(
    uid, uid, profile, `${uid}@example.test`, now, nowSec
  );
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'task-04b-9', ?, ?)`).run(
    sha256Hex(token), `session_${uid}`, uid, nowSec + 3600, now, now
  );
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(`org_${uid}`, uid, `${uid} Org`, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`).run(
    `entity_${uid}`, `org_${uid}`, uid, `${uid} Legal`, now, now
  );
  sqlite.prepare(`INSERT INTO businesses (
    id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(
    uid, uid, `org_${uid}`, `entity_${uid}`, `${uid} Shop`, now, now
  );
  for (let i = 0; i < branches.length; i += 1) {
    const branchId = branches[i];
    sqlite.prepare(`INSERT INTO branches (
      business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
      uid, branchId, `entity_${uid}`, branchId.toUpperCase(),
      `Branch ${branchId}`, i === 0 ? 1 : 0, now, now
    );
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'tables', 1)`).run(
    uid, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now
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
  const response = await workerApp.fetch(new Request(`https://maze-04b-9.test${opts.path}`, {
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

function seedSku(sqlite: DatabaseSync, businessId: string, skuId = 'sku_main'): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO vendor_skus (
    business_id, id, branch_id, sku_code, name, category, unit, cost_price_minor, sell_price_minor, updated_at
  ) VALUES (?, ?, 'branch_a', ?, 'Test SKU', 'General', 'pcs', 100, 200, ?)`).run(
    businessId, skuId, skuId.toUpperCase(), now
  );
}

function seedWarehouse(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO warehouses (
    business_id, id, branch_id, code, name, is_default, active, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)`).run(
    businessId, id, branchId, id.toUpperCase(), `Warehouse ${id}`, now, now
  );
}

function seedStock(sqlite: DatabaseSync, businessId: string, branchId: string, warehouseId: string, skuId = 'sku_main', qty = 10): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO vendor_stock_levels (
    business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
    safety_buffer, reorder_level, reserved_qty, rev, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 1, ?)`).run(
    businessId, skuId, branchId, warehouseId, qty, qty, now
  );
}

function seedTransfer(
  sqlite: DatabaseSync, businessId: string, id: string,
  fromBranch: string, toBranch: string, status: 'DRAFT' | 'IN_TRANSIT' = 'DRAFT'
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO stock_transfer_orders (
    id, business_id, transfer_no, transfer_scope, from_branch_id, from_warehouse_id,
    to_branch_id, to_warehouse_id, status, transfer_date, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 'default', ?, 'default', ?, ?, ?, ?, ?)`).run(
    id, businessId, `TR-${id}`, fromBranch === toBranch ? 'INTRA_BRANCH' : 'INTER_BRANCH',
    fromBranch, toBranch, status, now.slice(0, 10), `idem-${id}`, now, now
  );
  sqlite.prepare(`INSERT INTO stock_transfer_lines (
    id, transfer_id, business_id, sku_id, sku_name, qty_requested, updated_at
  ) VALUES (?, ?, ?, 'sku_main', 'Test SKU', 2, ?)`).run(
    `line-${id}`, id, businessId, now
  );
}

function seedStocktake(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO stocktake_sessions (
    id, business_id, branch_id, warehouse_id, session_no, session_type,
    status, count_date, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'default', ?, 'CYCLE_COUNT', 'COUNTING', ?, ?, ?, ?)`).run(
    id, businessId, branchId, `SN-${id}`, now.slice(0, 10), `idem-${id}`, now, now
  );
  sqlite.prepare(`INSERT INTO stocktake_lines (
    id, session_id, business_id, sku_id, sku_name, system_qty, updated_at
  ) VALUES (?, ?, ?, 'sku_main', 'Test SKU', 10, ?)`).run(
    `line-${id}`, id, businessId, now
  );
}

function seedReservation(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO stock_reservations (
    id, business_id, branch_id, warehouse_id, sku_id, reference_type, reference_id,
    qty_reserved, qty_fulfilled, status, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'default', 'sku_main', 'OTHER', 'ref-test', 2, 0, 'ACTIVE', ?, ?, ?)`).run(
    id, businessId, branchId, `idem-${id}`, now, now
  );
}

test('04B-9 warehouse read endpoints expose only the assigned branch resources', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_warehouse_reads';
    const token = 'authz-warehouse-reads-token';
    seedBusiness(sqlite, businessId, token, ['branch_a', 'branch_b', 'branch_c']);
    seedBranchManager(sqlite, businessId, 'authz_manager_wh_reads', 'branch_a');
    seedSku(sqlite, businessId);
    seedWarehouse(sqlite, businessId, 'wh_a', 'branch_a');
    seedWarehouse(sqlite, businessId, 'wh_b', 'branch_b');
    seedStock(sqlite, businessId, 'branch_a', 'wh_a');
    seedStock(sqlite, businessId, 'branch_b', 'wh_b', 'sku_main', 20);
    seedReservation(sqlite, businessId, 'reservation_b', 'branch_b');
    seedTransfer(sqlite, businessId, 'transfer_a', 'branch_a', 'branch_b', 'DRAFT');
    seedTransfer(sqlite, businessId, 'transfer_b', 'branch_b', 'branch_c', 'DRAFT');
    seedStocktake(sqlite, businessId, 'stocktake_a', 'branch_a');
    seedStocktake(sqlite, businessId, 'stocktake_b', 'branch_b');

    const stock = await requestJson(env, {
      token, method: 'GET', path: '/api/v2/warehouse/stock', staffId: 'authz_manager_wh_reads',
    });
    assert.equal(stock.status, 200);
    assert.deepEqual((stock.json.stock as Array<{ branch_id: string }>).map((row) => row.branch_id), ['branch_a']);
    assert.deepEqual((stock.json.warehouses as Array<{ branch_id: string }>).map((row) => row.branch_id), ['branch_a']);
    assert.deepEqual((stock.json.reservations as Array<{ branch_id: string }>).map((row) => row.branch_id), []);
    assert.deepEqual((stock.json.skus as Array<{ id: string }>).map((row) => row.id), ['sku_main']);

    const transfers = await requestJson(env, {
      token, method: 'GET', path: '/api/v2/warehouse/transfers', staffId: 'authz_manager_wh_reads',
    });
    assert.equal(transfers.status, 200);
    assert.deepEqual((transfers.json.transfers as Array<{ id: string }>).map((row) => row.id), ['transfer_a']);

    const stocktakes = await requestJson(env, {
      token, method: 'GET', path: '/api/v2/warehouse/stocktakes', staffId: 'authz_manager_wh_reads',
    });
    assert.equal(stocktakes.status, 200);
    assert.deepEqual((stocktakes.json.sessions as Array<{ id: string }>).map((row) => row.id), ['stocktake_a']);

    const policies = await requestJson(env, {
      token, method: 'GET', path: '/api/v2/inventory/policies', staffId: 'authz_manager_wh_reads',
    });
    assert.equal(policies.status, 403);
  } finally {
    sqlite.close();
  }
});

test('04B-9 inventory and warehouse mutations deny foreign-branch records without writes', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_warehouse_writes';
    const token = 'authz-warehouse-writes-token';
    seedBusiness(sqlite, businessId, token, ['branch_a', 'branch_b', 'branch_c']);
    seedBranchManager(sqlite, businessId, 'authz_manager_wh_writes', 'branch_a');
    seedSku(sqlite, businessId);
    seedWarehouse(sqlite, businessId, 'wh_a', 'branch_a');
    seedWarehouse(sqlite, businessId, 'wh_b', 'branch_b');
    seedStock(sqlite, businessId, 'branch_b', 'wh_b', 'sku_main', 20);
    seedReservation(sqlite, businessId, 'reservation_b', 'branch_b');
    seedTransfer(sqlite, businessId, 'transfer_b', 'branch_b', 'branch_c', 'DRAFT');
    seedStocktake(sqlite, businessId, 'stocktake_b', 'branch_b');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO sales_orders (
      id, business_id, branch_id, order_no, customer_id, order_date, status,
      currency, subtotal_minor, tax_minor, total_minor, invoiced_minor, deposit_applied_minor,
      idempotency_key, created_at, updated_at
    ) VALUES ('order_b', ?, 'branch_b', 'SO-B', 'customer-b', ?, 'CONFIRMED',
      'KES', 1000, 0, 1000, 0, 0, 'order-b-idem', ?, ?)`).run(businessId, now.slice(0, 10), now, now);
    sqlite.prepare(`INSERT INTO sales_quotations (
      id, business_id, branch_id, quote_no, customer_id, quote_date, valid_until, status,
      currency, subtotal_minor, tax_minor, total_minor, idempotency_key, created_at, updated_at
    ) VALUES ('quote_b', ?, 'branch_b', 'QT-B', 'customer-b', ?, ?, 'SENT',
      'KES', 1000, 0, 1000, 'quote-b-idem', ?, ?)`).run(businessId, now.slice(0, 10), now.slice(0, 10), now, now);

    const reservationBefore = sqlite.prepare(
      'SELECT status, qty_fulfilled FROM stock_reservations WHERE business_id = ? AND id = ?'
    ).get(businessId, 'reservation_b');
    const release = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/warehouse/reservations', staffId: 'authz_manager_wh_writes',
      body: { business_id: businessId, action: 'RELEASE', reservation_id: 'reservation_b', idempotency_key: 'release-foreign' },
    });
    assert.equal(release.status, 403);
    assert.deepEqual(
      sqlite.prepare('SELECT status, qty_fulfilled FROM stock_reservations WHERE business_id = ? AND id = ?')
        .get(businessId, 'reservation_b'),
      reservationBefore
    );

    const foreignOrderReservation = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/warehouse/reservations',
      staffId: 'authz_manager_wh_writes',
      body: {
        business_id: businessId, branch_id: 'branch_a', warehouse_id: 'default',
        sku_id: 'sku_main', reference_type: 'SALES_ORDER', reference_id: 'order_b',
        qty: 1, idempotency_key: 'reserve-order-foreign',
      },
    });
    assert.equal(foreignOrderReservation.status, 404);
    const foreignQuoteReservation = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/warehouse/reservations',
      staffId: 'authz_manager_wh_writes',
      body: {
        business_id: businessId, branch_id: 'branch_a', warehouse_id: 'default',
        sku_id: 'sku_main', reference_type: 'QUOTE', reference_id: 'quote_b',
        qty: 1, idempotency_key: 'reserve-quote-foreign',
      },
    });
    assert.equal(foreignQuoteReservation.status, 404);
    const unsupportedHold = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/warehouse/reservations',
      staffId: 'authz_manager_wh_writes',
      body: {
        business_id: businessId, branch_id: 'branch_a', warehouse_id: 'default',
        sku_id: 'sku_main', reference_type: 'POS_HOLD', reference_id: 'pos-hold-unknown',
        qty: 1, idempotency_key: 'reserve-pos-hold-unverified',
      },
    });
    assert.equal(unsupportedHold.status, 404);
    assert.equal(
      Number((sqlite.prepare(
        'SELECT COUNT(*) AS count FROM stock_reservations WHERE business_id = ? AND idempotency_key IN (?, ?, ?)'
      ).get(businessId, 'branch_a:reserve-order-foreign', 'branch_a:reserve-quote-foreign', 'branch_a:reserve-pos-hold-unverified') as { count: number }).count),
      0
    );

    const transferBefore = sqlite.prepare(
      'SELECT status, dispatched_at FROM stock_transfer_orders WHERE business_id = ? AND id = ?'
    ).get(businessId, 'transfer_b');
    const dispatch = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/warehouse/transfers/transfer_b/dispatch',
      staffId: 'authz_manager_wh_writes',
      body: { business_id: businessId, idempotency_key: 'dispatch-foreign' },
    });
    assert.equal(dispatch.status, 403);
    assert.deepEqual(
      sqlite.prepare('SELECT status, dispatched_at FROM stock_transfer_orders WHERE business_id = ? AND id = ?')
        .get(businessId, 'transfer_b'),
      transferBefore
    );

    const stocktakeCountBefore = sqlite.prepare(
      'SELECT counted_qty FROM stocktake_lines WHERE business_id = ? AND session_id = ?'
    ).get(businessId, 'stocktake_b');
    const count = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/warehouse/stocktakes/stocktake_b/counts',
      staffId: 'authz_manager_wh_writes',
      body: { business_id: businessId, idempotency_key: 'count-foreign', counts: [{ sku_id: 'sku_main', counted_qty: 99 }] },
    });
    assert.equal(count.status, 403);
    assert.deepEqual(
      sqlite.prepare('SELECT counted_qty FROM stocktake_lines WHERE business_id = ? AND session_id = ?')
        .get(businessId, 'stocktake_b'),
      stocktakeCountBefore
    );

    const transitNow = new Date().toISOString();
    sqlite.prepare(`INSERT INTO inventory_goods_in_transit (
      id, business_id, branch_id, warehouse_id, sku_id, category, shipment_ref, supplier_name,
      dispatch_date, qty_shipped, unit_cost_minor, total_transit_minor, status,
      dispatch_journal_id, idempotency_key, created_at, updated_at
    ) VALUES ('git_b', ?, 'branch_b', 'wh_b', 'sku_main', 'General', 'SHIP-B', 'Supplier B',
      ?, 5, 100, 500, 'IN_TRANSIT', 'journal-git-b', 'git-idem-b', ?, ?)`).run(
      businessId, transitNow.slice(0, 10), transitNow, transitNow
    );
    const gitBefore = sqlite.prepare(
      'SELECT qty_received, qty_short, status FROM inventory_goods_in_transit WHERE business_id = ? AND id = ?'
    ).get(businessId, 'git_b');
    const receive = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/inventory/git/receive', staffId: 'authz_manager_wh_writes',
      body: { business_id: businessId, git_id: 'git_b', qty_received: 1, idempotency_key: 'receive-foreign' },
    });
    assert.equal(receive.status, 403);
    assert.deepEqual(
      sqlite.prepare('SELECT qty_received, qty_short, status FROM inventory_goods_in_transit WHERE business_id = ? AND id = ?')
        .get(businessId, 'git_b'),
      gitBefore
    );

    sqlite.prepare(`INSERT INTO inventory_consignment_lots (
      id, business_id, branch_id, direction, counterparty_name, sku_id, lot_ref,
      qty_initial, qty_remaining, unit_cost_minor, status, idempotency_key, created_at, updated_at
    ) VALUES ('cons_b', ?, 'branch_b', 'CONSIGNMENT_OUT', 'Consignor B', 'sku_main', 'LOT-B',
      4, 4, 100, 'OPEN', 'cons-idem-b', ?, ?)`).run(businessId, now, now);
    const consignmentBefore = sqlite.prepare(
      'SELECT qty_remaining, status FROM inventory_consignment_lots WHERE business_id = ? AND id = ?'
    ).get(businessId, 'cons_b');
    const sale = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/inventory/consignment', staffId: 'authz_manager_wh_writes',
      body: { business_id: businessId, branch_id: 'branch_a', action: 'OUT_SALE', consignment_id: 'cons_b', qty: 1, idempotency_key: 'sale-foreign' },
    });
    assert.equal(sale.status, 404);
    assert.deepEqual(
      sqlite.prepare('SELECT qty_remaining, status FROM inventory_consignment_lots WHERE business_id = ? AND id = ?')
        .get(businessId, 'cons_b'),
      consignmentBefore
    );
  } finally {
    sqlite.close();
  }
});
