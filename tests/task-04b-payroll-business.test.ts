import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    JWT_SECRET: 'test-04b-jwt-secret',
    R2_SIGNING_SECRET: 'test-04b-r2-secret',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedBusiness(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; branches: string[] }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const shopName = `${opts.username} Shop`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered',
    branch_ids: opts.branches,
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'task-04b-test', ?, ?)`
    )
    .run(
      sha256Hex(opts.token),
      `sess_${opts.uid}`,
      opts.uid,
      nowSec + 86_400,
      nowIso,
      nowIso
    );

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'tables', 1)`
    )
    .run(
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

  sqlite
    .prepare(
      `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  for (let i = 0; i < opts.branches.length; i += 1) {
    const brId = opts.branches[i];
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        opts.uid,
        brId,
        `ent_${opts.uid}`,
        brId.toUpperCase(),
        `Branch ${brId}`,
        i === 0 ? 1 : 0,
        nowIso,
        nowIso
      );
  }
}

function seedScopedStaff(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    staffId: string;
    name: string;
    role: 'cashier' | 'manager' | 'accountant' | 'auditor' | 'hr_manager';
    scopeType: 'business' | 'branch';
    scopeId: string;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run(opts.staffId, opts.businessId, opts.name, opts.role, nowIso);

  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}`,
      opts.businessId,
      opts.staffId,
      opts.staffId,
      opts.role,
      opts.scopeType,
      opts.scopeId,
      opts.businessId,
      nowIso,
      nowIso
    );
}

async function reqJson(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST';
    path: string;
    token: string;
    staffId?: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }
) {
  const rawHeaders: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    Authorization: `Bearer ${opts.token}`,
  };
  if (opts.staffId) {
    rawHeaders['x-staff-id'] = opts.staffId;
  }
  const headers = await signStaffHeaders(env, rawHeaders);
  if (opts.idempotencyKey) {
    headers['Idempotency-Key'] = opts.idempotencyKey;
  }
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await workerApp.fetch(
    new Request(`https://04b-test.local${opts.path}`, {
      method: opts.method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }),
    env
  );
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

test('TASK 04B-1 (Business Admin, Sync, Devices, Org/RBAC, Governance): all 22 routes enforce tenant, branch, and parent/ID ownership', async () => {
  const { sqlite, db, env } = createTestEnv();
  const nowIso = '2026-06-15T10:00:00.000Z';

  // Use two tenants sharing an 8-char prefix (`biz_scop`)
  const bizA = 'biz_scope_a';
  const bizB = 'biz_scope_b';
  const tokA = 'tok_04b_biz_a';
  const tokB = 'tok_04b_biz_b';

  seedBusiness(sqlite, { uid: bizA, username: 'alpha_biz', token: tokA, branches: ['main', 'br_west', 'br_cbd'] });
  seedBusiness(sqlite, { uid: bizB, username: 'beta_biz', token: tokB, branches: ['main', 'br_west'] });

  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_mgr',
    name: 'Alpha Mgr',
    role: 'manager',
    scopeType: 'business',
    scopeId: bizA,
  });
  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_hr',
    name: 'Alpha HR',
    role: 'hr_manager',
    scopeType: 'business',
    scopeId: bizA,
  });
  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_acc',
    name: 'Alpha Acc',
    role: 'accountant',
    scopeType: 'business',
    scopeId: bizA,
  });
  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_west',
    name: 'West Branch Mgr',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });
  seedScopedStaff(sqlite, {
    businessId: bizB,
    staffId: 'stf_b_mgr',
    name: 'Beta Mgr',
    role: 'manager',
    scopeType: 'business',
    scopeId: bizB,
  });

  // Seed baseline tenant data for business/governance tests
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (business_id, id, branch_id, sku_code, name, category, unit, cost_price_minor, sell_price_minor, rev, updated_at)
       VALUES (?, 'sku_a_1', 'br_west', 'SKUA1', 'Alpha Flour', 'Food', 'bag', 10000, 15000, 1, ?),
              (?, 'sku_b_1', 'main', 'SKUB1', 'Beta Sugar', 'Food', 'bag', 20000, 25000, 1, ?)`
    )
    .run(bizA, nowIso, bizB, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_stock_levels (business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, safety_buffer, reorder_level, rev, updated_at)
       VALUES (?, 'sku_a_1', 'br_west', 'default', 20, 20, 2, 5, 1, ?),
              (?, 'sku_b_1', 'main', 'default', 30, 30, 2, 5, 1, ?)`
    )
    .run(bizA, nowIso, bizB, nowIso);

  sqlite
    .prepare(
      `INSERT INTO warehouses (business_id, id, branch_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'wh_a_west', 'br_west', 'WHW', 'West Warehouse', 0, 1, ?, ?),
              (?, 'wh_a_cbd', 'br_cbd', 'WHC', 'CBD Warehouse', 0, 1, ?, ?),
              (?, 'wh_b_main', 'main', 'WHB', 'Beta Warehouse', 1, 1, ?, ?)`
    )
    .run(bizA, nowIso, nowIso, bizA, nowIso, nowIso, bizB, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO departments (business_id, id, branch_id, code, name, active, created_at, updated_at)
       VALUES (?, 'dep_a_cbd', 'br_cbd', 'DEPC', 'CBD Dept', 1, ?, ?),
              (?, 'dep_b_main', 'main', 'DEPB', 'Beta Dept', 1, ?, ?)`
    )
    .run(bizA, nowIso, nowIso, bizB, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO devices (business_id, device_id, branch_id, label, platform, last_seen, created_at, updated_at)
       VALUES (?, 'dev_a_west', 'br_west', 'West Till', 'web', ?, ?, ?),
              (?, 'dev_a_cbd', 'br_cbd', 'CBD Till', 'web', ?, ?, ?),
              (?, 'dev_b_main', 'main', 'Beta Till', 'web', ?, ?, ?)`
    )
    .run(bizA, nowIso, nowIso, nowIso, bizA, nowIso, nowIso, nowIso, bizB, nowIso, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_sales (business_id, id, branch_id, sale_date, sale_uuid, total_minor, payment_method, created_at, rev, updated_at)
       VALUES (?, 'sale_a_cbd', 'br_cbd', '2026-06-15', 'uuid_sale_a_cbd', 50000, 'cash', ?, 1, ?),
              (?, 'sale_b_main', 'main', '2026-06-15', 'uuid_sale_b_main', 60000, 'cash', ?, 1, ?)`
    )
    .run(bizA, nowIso, nowIso, bizB, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO purchase_orders (id, business_id, branch_id, warehouse_id, po_no, supplier_id, supplier_name, po_date, status, total_minor, created_by, idempotency_key, created_at, updated_at)
       VALUES ('po_a_cbd', ?, 'br_cbd', 'wh_a_cbd', 'PO-CBD-1', 'sup_1', 'CBD Supplier', '2026-06-15', 'ISSUED', 100000, ?, 'idem_po_a_cbd', ?, ?),
              ('po_b_main', ?, 'main', 'wh_b_main', 'PO-B-1', 'sup_2', 'Beta Supplier', '2026-06-15', 'ISSUED', 120000, ?, 'idem_po_b_main', ?, ?)`
    )
    .run(bizA, bizA, nowIso, nowIso, bizB, bizB, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO accounting_periods (business_id, period_ym, status, updated_at)
       VALUES (?, '2026-06', 'OPEN', ?),
              (?, '2026-06', 'OPEN', ?)`
    )
    .run(bizA, nowIso, bizB, nowIso);

  // 1. GET /api/v2/business/sync
  {
    const okRes = await reqJson(env, { method: 'GET', path: '/api/v2/business/sync', token: tokA, staffId: 'stf_a_mgr' });
    assert.equal(okRes.status, 200);
    const tables = okRes.json.changes as Record<string, Array<{ business_id: string; id: string }>>;
    assert.ok(tables.vendor_skus.some((r) => r.id === 'sku_a_1'));
    assert.equal(tables.vendor_skus.some((r) => r.business_id === bizB || r.id === 'sku_b_1'), false);

    const xTenant = await reqJson(env, {
      method: 'GET',
      path: `/api/v2/business/sync?business_id=${bizB}`,
      token: tokA,
      staffId: 'stf_a_mgr',
    });
    assert.equal(xTenant.status, 403);
  }

  // 2. POST /api/v2/business/push
  {
    const pushQueryStart = db.getQueryLog().length;
    const okPush = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/push',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: {
        mutations: [
          {
            table: 'vendor_sales',
            op: 'upsert',
            idempotency_key: 'push-sale-west-1',
            row: {
              id: 'sale_a_west',
              branch_id: 'br_west',
              sale_date: '2026-06-15',
              total_minor: 15000,
              payment_method: 'cash',
              created_at: nowIso,
            },
          },
          {
            table: 'vendor_sale_lines',
            op: 'upsert',
            idempotency_key: 'push-sline-west-1',
            row: {
              id: 'sline_a_west',
              sale_id: 'sale_a_west',
              branch_id: 'br_west',
              sku_id: 'sku_a_1',
              sku_name: 'Alpha Flour',
              qty: 1,
              unit_price_minor: 15000,
              total_minor: 15000,
            },
          },
        ],
      },
    });
    assert.equal(okPush.status, 200);

    const pushSql = db.getQueryLog().slice(pushQueryStart);
    assert.equal(
      pushSql.filter((sql) => /SELECT period_ym, status FROM accounting_periods\s+WHERE business_id = \? AND period_ym IN \(/i.test(sql)).length,
      1,
      'business sync push should prefetch distinct accounting periods with one set-wise read'
    );
    assert.equal(
      pushSql.filter((sql) => /SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at FROM accounting_periods\s+WHERE business_id = \? AND period_ym = \?/i.test(sql)).length,
      0,
      'business sync push must not perform a single-period lookup for each period'
    );

    // Cross-tenant query/body denied
    const xTenant = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/push',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { business_id: bizB, mutations: [] },
    });
    assert.equal(xTenant.status, 403);

    // Cross-branch overwrite of existing sale in br_cbd by branch-restricted stf_a_west -> 403
    const xBranchRow = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/push',
      token: tokA,
      staffId: 'stf_a_west',
      body: {
        mutations: [
          {
            table: 'vendor_sales',
            op: 'upsert',
            idempotency_key: 'push-sale-xbranch-1',
            row: {
              id: 'sale_a_cbd',
              branch_id: 'br_west',
              sale_date: '2026-06-15',
              total_minor: 1,
              payment_method: 'cash',
              created_at: nowIso,
            },
          },
        ],
      },
    });
    assert.equal(xBranchRow.status, 403);
    const cbdSaleAfter = sqlite
      .prepare('SELECT branch_id, total_minor FROM vendor_sales WHERE business_id = ? AND id = ?')
      .get(bizA, 'sale_a_cbd') as { branch_id: string; total_minor: number };
    assert.equal(cbdSaleAfter.branch_id, 'br_cbd');
    assert.equal(cbdSaleAfter.total_minor, 50000);

    // Nested line referencing Tenant B's parent sale_id -> 404 PARENT_NOT_FOUND
    const xParentLine = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/push',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: {
        mutations: [
          {
            table: 'vendor_sale_lines',
            op: 'upsert',
            idempotency_key: 'push-sline-xtenant-1',
            row: {
              id: 'sline_bad_parent',
              sale_id: 'sale_b_main',
              branch_id: 'br_west',
              sku_id: 'sku_a_1',
              sku_name: 'Alpha Flour',
              qty: 1,
              unit_price_minor: 100,
              total_minor: 100,
            },
          },
        ],
      },
    });
    assert.equal(xParentLine.status, 404);
    assert.equal(
      sqlite.prepare('SELECT id FROM vendor_sale_lines WHERE id = ?').get('sline_bad_parent'),
      undefined
    );
  }

  // 3. POST /api/v2/business/offline-sales/sync
  {
    const offlineSyncQueryStart = db.getQueryLog().length;
    const okOff = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/offline-sales/sync',
      token: tokA,
      staffId: 'stf_a_west',
      body: {
        branch_id: 'br_west',
        device_id: 'dev_a_west',
        sales: Array.from({ length: 25 }, (_, index) => ({
          sale_id: `offline_receipt_${index + 1}`,
          sale_uuid: `off_uuid_west_${index + 1}`,
          branch_id: 'br_west',
          total_minor: 15000,
          payment_method: 'cash',
          sale_date: new Date(Date.UTC(2024, index, 15)).toISOString().slice(0, 10),
          created_at: nowIso,
          lines: [{ sku_id: 'sku_a_1', qty: 1, unit_price_minor: 15000, line_total_minor: 15000 }],
        })),
      },
    });
    assert.equal(okOff.status, 200);
    const offlineSyncSql = db.getQueryLog().slice(offlineSyncQueryStart);
    assert.equal(
      offlineSyncSql.filter((sql) => /SELECT id, idempotency_key, source_type, source_id FROM journal_entries/i.test(sql)).length,
      1,
      'all 25 offline sale journals should be checked with one bounded duplicate lookup'
    );
    assert.equal(
      offlineSyncSql.filter((sql) => /SELECT id FROM journal_entries\s+WHERE business_id = \? AND \(id = \? OR idempotency_key = \? OR \(source_type = \? AND source_id = \?\)\)/i.test(sql)).length,
      0,
      'offline sale sync must not issue one journal duplicate lookup per sale'
    );

    assert.equal(
      offlineSyncSql.filter((sql) => /SELECT period_ym, status FROM accounting_periods\s+WHERE business_id = \? AND period_ym IN \(/i.test(sql)).length,
      1,
      '25 distinct sale months should be checked with one bounded accounting-period read'
    );
    assert.equal(
      offlineSyncSql.filter((sql) => /SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at FROM accounting_periods\s+WHERE business_id = \? AND period_ym = \?/i.test(sql)).length,
      0,
      'offline sale sync must not issue one accounting-period lookup per distinct month'
    );

    // Cross-tenant denied
    const xTenant = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/offline-sales/sync',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { business_id: bizB, branch_id: 'main', device_id: 'dev_b_main', sales: [] },
    });
    assert.equal(xTenant.status, 403);

    // Cross-branch device_id (dev_a_cbd) used from br_west -> 403
    const xBranchDevice = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/offline-sales/sync',
      token: tokA,
      staffId: 'stf_a_west',
      body: {
        branch_id: 'br_west',
        device_id: 'dev_a_cbd',
        sales: [
          {
            sale_uuid: 'off_uuid_west_2',
            branch_id: 'br_west',
            total_minor: 1000,
            payment_method: 'cash',
            created_at: nowIso,
            lines: [{ sku_id: 'sku_a_1', qty: 1, unit_price_minor: 1000, line_total_minor: 1000 }],
          },
        ],
      },
    });
    assert.equal(xBranchDevice.status, 403);

    // Cross-branch duplicate sale_uuid probe (sale_a_cbd's uuid from br_west) -> 403
    const xBranchDupProbe = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/offline-sales/sync',
      token: tokA,
      staffId: 'stf_a_west',
      body: {
        branch_id: 'br_west',
        device_id: 'dev_a_west',
        sales: [
          {
            sale_uuid: 'uuid_sale_a_cbd',
            branch_id: 'br_west',
            total_minor: 50000,
            payment_method: 'cash',
            created_at: nowIso,
            lines: [{ sku_id: 'sku_a_1', qty: 1, unit_price_minor: 50000, line_total_minor: 50000 }],
          },
        ],
      },
    });
    assert.equal(xBranchDupProbe.status, 403);
  }

  // 4. GET /api/v2/business/org/structure
  {
    const okRes = await reqJson(env, { method: 'GET', path: '/api/v2/business/org/structure', token: tokA, staffId: 'stf_a_mgr' });
    assert.equal(okRes.status, 200);
    const whs = okRes.json.warehouses as Array<{ id: string; business_id: string }>;
    assert.ok(whs.some((w) => w.id === 'wh_a_west'));
    assert.equal(whs.some((w) => w.business_id === bizB || w.id === 'wh_b_main'), false);

    const xTenant = await reqJson(env, {
      method: 'GET',
      path: `/api/v2/business/org/structure?business_id=${bizB}`,
      token: tokA,
      staffId: 'stf_a_mgr',
    });
    assert.equal(xTenant.status, 403);
  }

  // 5. POST /api/v2/business/org/branches
  {
    const managerBranchDenied = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/branches',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { id: 'br_manager_denied', code: 'MGR-DENIED', name: 'Manager Denied Branch' },
    });
    assert.equal(managerBranchDenied.status, 403);

    const hrBranch = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/branches',
      token: tokA,
      staffId: 'stf_a_hr',
      body: { id: 'br_hr_created', code: 'HR-NEW', name: 'HR Created Branch' },
    });
    assert.equal(hrBranch.status, 200);

    const okBr = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/branches',
      token: tokA,
      body: { id: 'br_east', code: 'EAST', name: 'East Branch' },
    });
    assert.equal(okBr.status, 200);

    const xTenant = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/branches',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { business_id: bizB, id: 'br_x', code: 'X', name: 'X' },
    });
    assert.equal(xTenant.status, 403);
    assert.equal(
      sqlite.prepare('SELECT id FROM branches WHERE business_id = ? AND id = ?').get(bizB, 'br_x'),
      undefined
    );

    const xBranchStaff = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/branches',
      token: tokA,
      staffId: 'stf_a_west',
      body: { id: 'br_blocked', code: 'BLK', name: 'Blocked' },
    });
    assert.equal(xBranchStaff.status, 403);
  }

  // 6. POST /api/v2/business/org/units
  {
    const managerUnitDenied = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/units',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { unit_type: 'department', id: 'dep_manager_denied', branch_id: 'main', name: 'Manager Denied Unit' },
    });
    assert.equal(managerUnitDenied.status, 403);

    const hrUnit = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/units',
      token: tokA,
      staffId: 'stf_a_hr',
      body: { unit_type: 'department', id: 'dep_hr_created', branch_id: 'main', name: 'HR Created Unit' },
    });
    assert.equal(hrUnit.status, 200);

    const branchManagerUnitDenied = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/units',
      token: tokA,
      staffId: 'stf_a_west',
      body: { unit_type: 'department', id: 'dep_a_west', branch_id: 'br_west', code: 'DEPW', name: 'West Dept' },
    });
    assert.equal(branchManagerUnitDenied.status, 403);
    assert.equal(
      sqlite.prepare("SELECT 1 FROM departments WHERE business_id = 'biz_scope_a' AND id = 'dep_a_west'").get(),
      undefined
    );

    // Cross-tenant denied
    const xTenant = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/units',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { business_id: bizB, unit_type: 'warehouse', id: 'wh_x', branch_id: 'main', name: 'X' },
    });
    assert.equal(xTenant.status, 403);

    // Cross-branch unit hijack (overwrite wh_a_cbd using branch_id: 'br_west') -> 403
    const xBranchHijack = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/units',
      token: tokA,
      staffId: 'stf_a_west',
      body: { unit_type: 'warehouse', id: 'wh_a_cbd', branch_id: 'br_west', name: 'Hijacked' },
    });
    assert.equal(xBranchHijack.status, 403);

    // Terminal linking cross-branch department dep_a_cbd onto br_west -> 403
    const xBranchDept = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/org/units',
      token: tokA,
      staffId: 'stf_a_west',
      body: { unit_type: 'terminal', id: 'term_west_bad', branch_id: 'br_west', department_id: 'dep_a_cbd', name: 'T' },
    });
    assert.equal(xBranchDept.status, 403);
  }

  // 7. GET /api/v2/business/rbac/roles
  {
    const managerRolesDenied = await reqJson(env, { method: 'GET', path: '/api/v2/business/rbac/roles', token: tokA, staffId: 'stf_a_mgr' });
    assert.equal(managerRolesDenied.status, 403);

    const okRoles = await reqJson(env, { method: 'GET', path: '/api/v2/business/rbac/roles', token: tokA });
    assert.equal(okRoles.status, 200);
    const assignments = okRoles.json.assignments as Array<{ business_id: string; id: string }>;
    assert.ok(assignments.some((a) => a.business_id === bizA));
    assert.equal(assignments.some((a) => a.business_id === bizB), false);

    const xTenant = await reqJson(env, {
      method: 'GET',
      path: `/api/v2/business/rbac/roles?business_id=${bizB}`,
      token: tokA,
      staffId: 'stf_a_mgr',
    });
    assert.equal(xTenant.status, 403);
  }

  // 8. POST /api/v2/business/rbac/assignments
  {
    const managerAssignDenied = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rbac/assignments',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { subject_uid: 'usr_a_viewer', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west' },
    });
    assert.equal(managerAssignDenied.status, 403);

    const okAssign = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rbac/assignments',
      token: tokA,
      body: { subject_uid: 'usr_a_viewer', subject_type: 'user', role_id: 'auditor', scope_type: 'branch', scope_id: 'br_west' },
    });
    assert.equal(okAssign.status, 200);

    // Cross-tenant direct ID collision on role_assignments PK -> 404
    const xTenantId = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rbac/assignments',
      token: tokA,
      body: {
        id: `ra_${bizB}_stf_b_mgr`,
        subject_uid: 'attacker',
        subject_type: 'user',
        role_id: 'owner',
        scope_type: 'business',
        scope_id: bizA,
      },
    });
    assert.equal(xTenantId.status, 404);
    const bRa = sqlite
      .prepare('SELECT business_id, role_id FROM role_assignments WHERE id = ?')
      .get(`ra_${bizB}_stf_b_mgr`) as { business_id: string; role_id: string };
    assert.equal(bRa.business_id, bizB);
    assert.equal(bRa.role_id, 'manager');

    // Cross-branch denied
    const xBranch = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rbac/assignments',
      token: tokA,
      staffId: 'stf_a_west',
      body: { subject_uid: 'usr_x', role_id: 'cashier', scope_type: 'branch', scope_id: 'br_cbd' },
    });
    assert.equal(xBranch.status, 403);
  }

  // 11 & 12. GET /api/v2/business/rules & POST /api/v2/business/rules
  let westRuleId = '';
  let bRuleId = '';
  {
    const bRuleCreate = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rules',
      token: tokB,
      staffId: 'stf_b_mgr',
      body: {
        id: 'rule_b_only_1',
        flow: 'pos_discount',
        name: 'Beta Discount Rule',
        metric: 'discount_pct_bps',
        op: 'gt',
        threshold: 500,
        action: 'block',
        branch_id: 'main',
      },
    });
    assert.equal(bRuleCreate.status, 200);
    bRuleId = (bRuleCreate.json.rule as { id: string }).id;

    const aRuleCreate = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rules',
      token: tokA,
      staffId: 'stf_a_west',
      body: {
        id: 'rule_a_west_1',
        flow: 'pos_discount',
        name: 'West Discount Rule',
        metric: 'discount_pct_bps',
        op: 'gt',
        threshold: 1000,
        action: 'require_approval',
        branch_id: 'br_west',
      },
    });
    assert.equal(aRuleCreate.status, 200);
    westRuleId = (aRuleCreate.json.rule as { id: string }).id;

    // Also seed a br_cbd rule via business-scoped manager
    const aCbdRule = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rules',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: {
        id: 'rule_a_cbd_1',
        flow: 'pos_discount',
        name: 'CBD Discount Rule',
        metric: 'discount_pct_bps',
        op: 'gt',
        threshold: 800,
        action: 'require_approval',
        branch_id: 'br_cbd',
      },
    });
    assert.equal(aCbdRule.status, 200);

    // Cross-tenant direct ID overwrite denied (404), Beta rule intact
    const xTenantRuleId = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rules',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: {
        id: bRuleId,
        flow: 'pos_discount',
        name: 'Tampered',
        metric: 'discount_pct_bps',
        op: 'gt',
        threshold: 9999,
        action: 'flag',
      },
    });
    assert.equal(xTenantRuleId.status, 404);
    const bRuleRow = sqlite.prepare('SELECT threshold, name FROM business_rules WHERE id = ?').get(bRuleId) as {
      threshold: number;
      name: string;
    };
    assert.equal(bRuleRow.threshold, 500);
    assert.equal(bRuleRow.name, 'Beta Discount Rule');

    // Cross-branch rule overwrite denied (403)
    const xBranchRule = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rules',
      token: tokA,
      staffId: 'stf_a_west',
      body: {
        id: 'rule_a_cbd_1',
        flow: 'pos_discount',
        name: 'Tampered CBD',
        metric: 'discount_pct_bps',
        op: 'gt',
        threshold: 1,
        action: 'flag',
        branch_id: 'br_west',
      },
    });
    assert.equal(xBranchRule.status, 403);

    // GET rules scoped by branch omits br_cbd rules and Tenant B rules
    const westRulesList = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/rules?branch_id=br_west',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(westRulesList.status, 200);
    const rules = westRulesList.json.rules as Array<{ id: string; branch_id: string; business_id: string }>;
    assert.ok(rules.some((r) => r.id === westRuleId));
    assert.equal(rules.some((r) => r.id === 'rule_a_cbd_1' || r.business_id === bizB), false);

    const xBranchList = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/rules?branch_id=br_cbd',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(xBranchList.status, 403);
  }

  // 13. POST /api/v2/business/rules/evaluate
  {
    const okEval = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rules/evaluate',
      token: tokA,
      staffId: 'stf_a_west',
      body: {
        flow: 'pos_discount',
        branch_id: 'br_west',
        mode: 'preview',
        metrics: { discount_pct_bps: 1200 },
      },
    });
    assert.equal(okEval.status, 200);
    assert.equal(okEval.json.allowed, false);

    const xTenant = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rules/evaluate',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { business_id: bizB, flow: 'pos_discount', metrics: { discount_pct_bps: 1200 } },
    });
    assert.equal(xTenant.status, 403);

    const xBranch = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/rules/evaluate',
      token: tokA,
      staffId: 'stf_a_west',
      body: { flow: 'pos_discount', branch_id: 'br_cbd', metrics: { discount_pct_bps: 1200 } },
    });
    assert.equal(xBranch.status, 403);
  }

  // 14, 15, 16. Approvals GET / POST / :id/decide
  let aprWestId = '';
  let aprCbdId = '';
  let aprBId = '';
  {
    const bApr = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/approvals',
      token: tokB,
      staffId: 'stf_b_mgr',
      body: { entity_type: 'manual_op', summary: 'Beta Approval', branch_id: 'main', amount_minor: 5000 },
    });
    assert.equal(bApr.status, 200);
    aprBId = (bApr.json.approval as { id: string }).id;

    const aWestApr = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/approvals',
      token: tokA,
      staffId: 'stf_a_west',
      body: {
        entity_type: 'manual_op',
        summary: 'West Approval',
        branch_id: 'br_west',
        rule_id: westRuleId,
        amount_minor: 5000,
      },
    });
    assert.equal(aWestApr.status, 200);
    aprWestId = (aWestApr.json.approval as { id: string }).id;

    const aCbdApr = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/approvals',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { entity_type: 'manual_op', summary: 'CBD Approval', branch_id: 'br_cbd', amount_minor: 7000 },
    });
    assert.equal(aCbdApr.status, 200);
    aprCbdId = (aCbdApr.json.approval as { id: string }).id;

    // Cross-tenant/cross-branch rule_id rejected
    const badRuleApr = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/approvals',
      token: tokA,
      staffId: 'stf_a_west',
      body: { entity_type: 'manual_op', summary: 'Bad Rule', branch_id: 'br_west', rule_id: bRuleId },
    });
    assert.equal(badRuleApr.status, 404);

    const xBranchRuleApr = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/approvals',
      token: tokA,
      staffId: 'stf_a_west',
      body: { entity_type: 'manual_op', summary: 'CBD Rule', branch_id: 'br_west', rule_id: 'rule_a_cbd_1' },
    });
    assert.equal(xBranchRuleApr.status, 403);

    // GET approvals scoped by branch
    const westAprList = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/approvals?branch_id=br_west',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(westAprList.status, 200);
    const aprs = westAprList.json.approvals as Array<{ id: string; branch_id: string }>;
    assert.ok(aprs.some((a) => a.id === aprWestId));
    assert.equal(aprs.some((a) => a.id === aprCbdId || a.id === aprBId), false);

    // Decide cross-tenant :id denied (404), Beta approval remains PENDING
    const xTenantDecide = await reqJson(env, {
      method: 'POST',
      path: `/api/v2/business/approvals/${aprBId}/decide`,
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { decision: 'APPROVE' },
    });
    assert.equal(xTenantDecide.status, 404);
    assert.equal(
      (sqlite.prepare('SELECT status FROM approvals WHERE id = ?').get(aprBId) as { status: string }).status,
      'PENDING'
    );

    // Decide cross-branch :id denied (403), CBD approval remains PENDING
    const xBranchDecide = await reqJson(env, {
      method: 'POST',
      path: `/api/v2/business/approvals/${aprCbdId}/decide`,
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_west', decision: 'APPROVE' },
    });
    assert.equal(xBranchDecide.status, 403);
    assert.equal(
      (sqlite.prepare('SELECT status FROM approvals WHERE id = ?').get(aprCbdId) as { status: string }).status,
      'PENDING'
    );

    // Same-tenant same-branch decide allowed (owner/another approver)
    const okDecide = await reqJson(env, {
      method: 'POST',
      path: `/api/v2/business/approvals/${aprWestId}/decide`,
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { decision: 'APPROVE' },
    });
    assert.equal(okDecide.status, 200);
  }

  // 17, 18, 19. Supplier Invoices GET / POST / :id/pay
  {
    const bSinvRes = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/supplier-invoices',
      token: tokB,
      staffId: 'stf_b_mgr',
      body: { branch_id: 'main', invoice_no: 'SINV-B1', supplier_name: 'Beta Sup', total_minor: 50000, invoice_date: '2026-06-15' },
    });
    assert.equal(bSinvRes.status, 200);
    const bSinvId = (bSinvRes.json.invoice as { id: string }).id;

    // Cross-branch PO rejected (403)
    const badPoSinv = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/supplier-invoices',
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_west', po_id: 'po_a_cbd', invoice_no: 'SINV-W0', supplier_name: 'Sup', total_minor: 20000, invoice_date: '2026-06-15' },
    });
    assert.equal(badPoSinv.status, 403);

    // Cross-tenant PO rejected (404)
    const xTenantPoSinv = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/supplier-invoices',
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_west', po_id: 'po_b_main', invoice_no: 'SINV-W0B', supplier_name: 'Sup', total_minor: 20000, invoice_date: '2026-06-15' },
    });
    assert.equal(xTenantPoSinv.status, 404);

    // Valid West & CBD supplier invoices
    const aWestSinv = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/supplier-invoices',
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_west', invoice_no: 'SINV-W1', supplier_name: 'West Sup', total_minor: 40000, invoice_date: '2026-06-15' },
    });
    assert.equal(aWestSinv.status, 200);
    const westSinvId = (aWestSinv.json.invoice as { id: string }).id;
    const westSinvAprId = aWestSinv.json.approval_id as string;

    const aCbdSinv = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/supplier-invoices',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { branch_id: 'br_cbd', po_id: 'po_a_cbd', invoice_no: 'SINV-C1', supplier_name: 'CBD Sup', total_minor: 45000, invoice_date: '2026-06-15' },
    });
    assert.equal(aCbdSinv.status, 200);
    const cbdSinvId = (aCbdSinv.json.invoice as { id: string }).id;
    const cbdSinvAprId = aCbdSinv.json.approval_id as string;

    // Approve both A invoices (by owner)
    assert.equal(
      (await reqJson(env, { method: 'POST', path: `/api/v2/business/approvals/${westSinvAprId}/decide`, token: tokA, body: { decision: 'APPROVE' } })).status,
      200
    );
    assert.equal(
      (await reqJson(env, { method: 'POST', path: `/api/v2/business/approvals/${cbdSinvAprId}/decide`, token: tokA, body: { decision: 'APPROVE' } })).status,
      200
    );

    // GET supplier-invoices scoped by branch
    const westList = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/supplier-invoices?branch_id=br_west',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(westList.status, 200);
    const invs = westList.json.invoices as Array<{ id: string }>;
    assert.ok(invs.some((i) => i.id === westSinvId));
    assert.equal(invs.some((i) => i.id === cbdSinvId || i.id === bSinvId), false);

    // Pay cross-tenant invoice -> 404
    const xTenantPay = await reqJson(env, {
      method: 'POST',
      path: `/api/v2/business/supplier-invoices/${bSinvId}/pay`,
      token: tokA,
      staffId: 'stf_a_acc',
      body: { payment_method: 'bank_transfer' },
    });
    assert.equal(xTenantPay.status, 404);
    assert.equal(
      (sqlite.prepare('SELECT payment_status FROM supplier_invoices WHERE id = ?').get(bSinvId) as { payment_status: string }).payment_status,
      'UNPAID'
    );

    // Pay cross-branch invoice (accountant passing mismatched branch_id) -> 403
    const xBranchPay = await reqJson(env, {
      method: 'POST',
      path: `/api/v2/business/supplier-invoices/${cbdSinvId}/pay`,
      token: tokA,
      staffId: 'stf_a_acc',
      body: { branch_id: 'br_west', payment_method: 'bank_transfer' },
    });
    assert.equal(xBranchPay.status, 403);

    // Same-tenant same-branch pay -> 200
    const okPay = await reqJson(env, {
      method: 'POST',
      path: `/api/v2/business/supplier-invoices/${westSinvId}/pay`,
      token: tokA,
      staffId: 'stf_a_acc',
      body: { payment_method: 'bank_transfer', paid_date: '2026-06-15' },
    });
    assert.equal(okPay.status, 200);
  }

  // 20 & 21. Expenses GET / POST
  {
    const bExp = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/expenses',
      token: tokB,
      staffId: 'stf_b_mgr',
      body: { branch_id: 'main', title: 'Beta Rent', total_minor: 30000, expense_date: '2026-06-15' },
    });
    assert.equal(bExp.status, 200);

    const aWestExp = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/expenses',
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_west', title: 'West Utilities', total_minor: 12000, expense_date: '2026-06-15' },
    });
    assert.equal(aWestExp.status, 200);

    const aCbdExp = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/expenses',
      token: tokA,
      staffId: 'stf_a_mgr',
      body: { branch_id: 'br_cbd', title: 'CBD Utilities', total_minor: 18000, expense_date: '2026-06-15' },
    });
    assert.equal(aCbdExp.status, 200);

    // Cross-branch POST denied
    const xBranchPost = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/expenses',
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_cbd', title: 'Unauthorized', total_minor: 5000 },
    });
    assert.equal(xBranchPost.status, 403);

    // GET scoped by branch
    const westExpList = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/expenses?branch_id=br_west',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(westExpList.status, 200);
    const expenses = westExpList.json.expenses as Array<{ title: string; business_id: string }>;
    assert.ok(expenses.some((e) => e.title === 'West Utilities'));
    assert.equal(expenses.some((e) => e.title === 'CBD Utilities' || e.business_id === bizB), false);
  }

  // 22. POST /api/v2/business/stock-adjustments
  {
    const okAdj = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/stock-adjustments',
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_west', sku_id: 'sku_a_1', delta_units: 5, reason: 'Restock' },
    });
    assert.equal(okAdj.status, 200);

    // Cross-tenant SKU ID -> 404, Tenant B stock untouched
    const xTenantSku = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/stock-adjustments',
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_west', sku_id: 'sku_b_1', delta_units: -10, reason: 'Tamper' },
    });
    assert.equal(xTenantSku.status, 404);
    assert.equal(
      (sqlite.prepare('SELECT qty FROM vendor_stock_levels WHERE business_id = ? AND sku_id = ?').get(bizB, 'sku_b_1') as { qty: number }).qty,
      30
    );

    // Cross-branch warehouse -> 403
    const xBranchWh = await reqJson(env, {
      method: 'POST',
      path: '/api/v2/business/stock-adjustments',
      token: tokA,
      staffId: 'stf_a_west',
      body: { branch_id: 'br_west', warehouse_id: 'wh_a_cbd', sku_id: 'sku_a_1', delta_units: 2 },
    });
    assert.equal(xBranchWh.status, 403);
  }

  // 9 & 10. GET /api/v2/business/audit/events & GET /api/v2/business/audit/verify
  {
    const eventsWest = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/audit/events?branch_id=br_west',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(eventsWest.status, 200);
    const evs = eventsWest.json.events as Array<{ business_id: string; branch_id: string }>;
    assert.ok(evs.length > 0);
    assert.ok(evs.every((e) => e.business_id === bizA && e.branch_id === 'br_west'));

    const xBranchEvents = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/audit/events?branch_id=br_cbd',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(xBranchEvents.status, 403);

    const okVerify = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/audit/verify',
      token: tokA,
      staffId: 'stf_a_mgr',
    });
    assert.equal(okVerify.status, 200);
    assert.equal(okVerify.json.valid, true);

    const xBranchVerify = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/business/audit/verify',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(xBranchVerify.status, 403);
  }
});

test('TASK 04B-1 (Payroll & HR): all 29 payroll routes enforce tenant, branch, and parent/ID ownership', async () => {
  const { sqlite, env } = createTestEnv();
  const nowIso = '2026-06-15T10:00:00.000Z';
  const periodYm = '2026-06';

  const bizA = 'biz_scope_a';
  const bizB = 'biz_scope_b';
  const tokA = 'tok_04b_pay_a';
  const tokB = 'tok_04b_pay_b';

  seedBusiness(sqlite, { uid: bizA, username: 'alpha_pay', token: tokA, branches: ['main', 'br_west', 'br_cbd'] });
  seedBusiness(sqlite, { uid: bizB, username: 'beta_pay', token: tokB, branches: ['main', 'br_west'] });

  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_mgr',
    name: 'Alpha Mgr',
    role: 'manager',
    scopeType: 'business',
    scopeId: bizA,
  });
  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_hr',
    name: 'Alpha HR',
    role: 'hr_manager',
    scopeType: 'business',
    scopeId: bizA,
  });
  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_hr_west',
    name: 'Alpha West HR',
    role: 'hr_manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });
  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_acc',
    name: 'Alpha Acc',
    role: 'accountant',
    scopeType: 'business',
    scopeId: bizA,
  });
  seedScopedStaff(sqlite, {
    businessId: bizA,
    staffId: 'stf_a_west',
    name: 'West Branch Mgr',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });
  seedScopedStaff(sqlite, {
    businessId: bizB,
    staffId: 'stf_b_mgr',
    name: 'Beta Mgr',
    role: 'manager',
    scopeType: 'business',
    scopeId: bizB,
  });
  seedScopedStaff(sqlite, {
    businessId: bizB,
    staffId: 'stf_b_hr',
    name: 'Beta HR',
    role: 'hr_manager',
    scopeType: 'business',
    scopeId: bizB,
  });

  // Seed accounting periods & shifts
  sqlite
    .prepare(
      `INSERT INTO accounting_periods (business_id, period_ym, status, updated_at)
       VALUES (?, ?, 'OPEN', ?),
              (?, ?, 'OPEN', ?)`
    )
    .run(bizA, periodYm, nowIso, bizB, periodYm, nowIso);

  sqlite
    .prepare(
      `INSERT INTO register_shifts (id, tenant_id, register_name, z_report_seq, opened_by_id, opened_by_name, opened_at, closed_at, opening_float_kes, status)
       VALUES ('sh_a_west', ?, 'Counter W', 'Z-W-1', 'stf_a_west', 'West Emp', '2026-06-10T08:00:00Z', '2026-06-10T17:00:00Z', 0, 'CLOSED'),
              ('sh_a_cbd', ?, 'Counter C', 'Z-C-1', NULL, 'CBD Emp', '2026-06-10T08:00:00Z', '2026-06-10T17:00:00Z', 0, 'CLOSED'),
              ('sh_b_main', ?, 'Counter B', 'Z-B-1', 'stf_b_mgr', 'Beta Emp', '2026-06-10T08:00:00Z', '2026-06-10T17:00:00Z', 0, 'CLOSED')`
    )
    .run(bizA, bizA, bizB);

  // Bootstrap COA and Payroll seed accounts (1010, 1020, 1140, 2200, 2210..2248, 5210, 5212)
  assert.equal((await reqJson(env, { method: 'GET', path: '/api/v2/accounting/coa/details', token: tokA })).status, 200);
  assert.equal((await reqJson(env, { method: 'GET', path: '/api/v2/accounting/coa/details', token: tokB })).status, 200);
  assert.equal((await reqJson(env, { method: 'GET', path: `/api/v2/payroll/overview?period_ym=${periodYm}`, token: tokA })).status, 200);
  assert.equal((await reqJson(env, { method: 'GET', path: `/api/v2/payroll/overview?period_ym=${periodYm}`, token: tokB })).status, 200);

  // 1. POST /api/v2/payroll/employees
  const empBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employees',
    token: tokB,
    idempotencyKey: 'emp-b-1',
    body: {
      id: 'emp_b_1',
      branch_id: 'main',
      staff_id: 'stf_b_mgr',
      employee_code: 'EB01',
      full_name: 'Beta Emp',
      national_id: '12345678',
      department: 'Ops',
    },
  });
  assert.equal(empBRes.status, 201);

  const empBUpdate = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employees',
    token: tokB,
    idempotencyKey: 'emp-b-update-preserve-hr-fields',
    body: {
      id: 'emp_b_1',
      branch_id: 'main',
      staff_id: 'stf_b_mgr',
      employee_code: 'EB01',
      full_name: 'Beta Employee Updated',
    },
  });
  assert.equal(empBUpdate.status, 201);
  const preservedEmployee = sqlite.prepare(
    'SELECT national_id, department FROM hr_employees WHERE business_id = ? AND id = ?'
  ).get(bizB, 'emp_b_1') as { national_id: string | null; department: string };
  assert.equal(preservedEmployee.national_id, '12345678');
  assert.equal(preservedEmployee.department, 'Ops');

  const duplicateStaffIdentity = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employees',
    token: tokB,
    idempotencyKey: 'emp-b-duplicate-staff',
    body: {
      id: 'emp_b_duplicate_staff',
      branch_id: 'main',
      staff_id: 'stf_b_mgr',
      employee_code: 'EB02',
      full_name: 'Different Person',
    },
  });
  assert.equal(duplicateStaffIdentity.status, 409);
  assert.equal(
    (sqlite.prepare('SELECT COUNT(*) AS count FROM hr_employees WHERE business_id = ? AND staff_id = ?').get(bizB, 'stf_b_mgr') as { count: number }).count,
    1
  );

  const duplicateNationalId = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employees',
    token: tokB,
    idempotencyKey: 'emp-b-duplicate-national-id',
    body: {
      id: 'emp_b_duplicate_national',
      branch_id: 'main',
      staff_id: 'stf_b_hr',
      employee_code: 'EB03',
      full_name: 'Another Person',
      national_id: '12345678',
    },
  });
  assert.equal(duplicateNationalId.status, 409);

  const duplicateEmployeeCode = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employees',
    token: tokB,
    idempotencyKey: 'emp-b-duplicate-code',
    body: {
      id: 'emp_b_duplicate_code',
      branch_id: 'main',
      employee_code: 'EB01',
      full_name: 'Third Person',
    },
  });
  assert.equal(duplicateEmployeeCode.status, 409);

  const managerEmployeeDenied = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employees',
    token: tokB,
    staffId: 'stf_b_mgr',
    idempotencyKey: 'emp-b-manager-denied',
    body: { id: 'emp_b_mgr_denied', branch_id: 'main', employee_code: 'EB-MGR', full_name: 'Manager Denied' },
  });
  assert.equal(managerEmployeeDenied.status, 403);

  const empAWestRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employees',
    token: tokA,
    idempotencyKey: 'emp-a-west',
    body: {
      id: 'emp_a_west',
      branch_id: 'br_west',
      staff_id: 'stf_a_west',
      employee_code: 'EAW1',
      full_name: 'West Emp',
      department: 'Sales',
    },
  });
  assert.equal(empAWestRes.status, 201);

  const empACbdRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employees',
    token: tokA,
    idempotencyKey: 'emp-a-cbd',
    body: {
      id: 'emp_a_cbd',
      branch_id: 'br_cbd',
      employee_code: 'EAC1',
      full_name: 'CBD Emp',
      department: 'Finance',
    },
  });
  assert.equal(empACbdRes.status, 201);

  // Cross-tenant primary-key collisions are concealed as not-found; the protected row remains unchanged.
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/employees',
        token: tokA,
        idempotencyKey: 'emp-xtenant-id',
        body: { id: 'emp_b_1', branch_id: 'main', employee_code: 'HACK', full_name: 'Hacked' },
      })
    ).status,
    404
  );
  assert.equal(
    (sqlite.prepare('SELECT full_name FROM hr_employees WHERE id = ?').get('emp_b_1') as { full_name: string }).full_name,
    'Beta Employee Updated'
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/employees',
        token: tokA,
        staffId: 'stf_a_mgr',
        idempotencyKey: 'emp-xstaff',
        body: { branch_id: 'main', staff_id: 'stf_b_mgr', employee_code: 'XSTF', full_name: 'X' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/employees',
        token: tokA,
        staffId: 'stf_a_mgr',
        idempotencyKey: 'emp-xuid',
        body: { branch_id: 'main', user_uid: bizB, employee_code: 'XUID', full_name: 'X' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/employees',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'emp-xbranch-move',
        body: { id: 'emp_a_cbd', branch_id: 'br_west', employee_code: 'EAC1', full_name: 'Hijack' },
      })
    ).status,
    403
  );

  // 2. POST /api/v2/payroll/contracts
  const ctrBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/contracts',
    token: tokB,
    idempotencyKey: 'ctr-b-1',
    body: { employee_id: 'emp_b_1', branch_id: 'main', start_date: '2026-06-01', basic_salary_minor: 5_000_000, activate: true },
  });
  assert.equal(ctrBRes.status, 201);
  const ctrBId = ctrBRes.json.contract_id as string;

  const ctrAWestRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/contracts',
    token: tokA, // owner authorises the employment contract
    idempotencyKey: 'ctr-a-west',
    body: { employee_id: 'emp_a_west', branch_id: 'br_west', start_date: '2026-06-01', basic_salary_minor: 4_000_000, activate: true },
  });
  assert.equal(ctrAWestRes.status, 201);
  const ctrAWestId = ctrAWestRes.json.contract_id as string;

  // Legacy manager cannot administer employment contracts; owner performs the valid setup.
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/contracts',
        token: tokA,
        staffId: 'stf_a_mgr',
        idempotencyKey: 'ctr-a-cbd-manager-denied',
        body: { employee_id: 'emp_a_cbd', branch_id: 'br_cbd', start_date: '2026-06-01', basic_salary_minor: 6_000_000, activate: true },
      })
    ).status,
    403
  );
  const ctrACbdRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/contracts',
    token: tokA,
    idempotencyKey: 'ctr-a-cbd',
    body: { employee_id: 'emp_a_cbd', branch_id: 'br_cbd', start_date: '2026-06-01', basic_salary_minor: 6_000_000, activate: true },
  });
  assert.equal(ctrACbdRes.status, 201);
  const ctrACbdId = ctrACbdRes.json.contract_id as string;

  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/contracts',
        token: tokA, // owner reaches the tenant-bound lookup; foreign employee IDs remain concealed
        idempotencyKey: 'ctr-xtenant',
        body: { employee_id: 'emp_b_1', branch_id: 'br_west', basic_salary_minor: 100_000 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/contracts',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'ctr-xbranch',
        body: { employee_id: 'emp_a_cbd', branch_id: 'br_west', basic_salary_minor: 100_000 },
      })
    ).status,
    403
  );

  // 3 & 4. POST /api/v2/payroll/pay-changes & POST /api/v2/payroll/pay-changes/:id/decide
  const pcrBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/pay-changes',
    token: tokB,
    staffId: 'stf_b_hr',
    idempotencyKey: 'pcr-b-1',
    body: { employee_id: 'emp_b_1', contract_id: ctrBId, reason: 'Raise', new_basic_minor: 5_500_000 },
  });
  assert.equal(pcrBRes.status, 201);
  const pcrBId = pcrBRes.json.pay_change_request_id as string;

  const pcrAWestRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/pay-changes',
    token: tokA,
    staffId: 'stf_a_hr',
    idempotencyKey: 'pcr-a-west',
    body: { employee_id: 'emp_a_west', contract_id: ctrAWestId, branch_id: 'br_west', effective_date: '2026-06-01', reason: 'Annual raise', new_basic_minor: 4_200_000 },
  });
  assert.equal(pcrAWestRes.status, 201);
  const pcrAWestId = pcrAWestRes.json.pay_change_request_id as string;

  // Legacy manager cannot submit employee pay changes; owner performs the valid setup.
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/pay-changes',
        token: tokA,
        staffId: 'stf_a_mgr',
        idempotencyKey: 'pcr-a-cbd-manager-denied',
        body: { employee_id: 'emp_a_cbd', contract_id: ctrACbdId, branch_id: 'br_cbd', effective_date: '2026-06-01', reason: 'CBD raise', new_basic_minor: 6_200_000 },
      })
    ).status,
    403
  );
  const pcrACbdRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/pay-changes',
    token: tokA,
    idempotencyKey: 'pcr-a-cbd',
    body: { employee_id: 'emp_a_cbd', contract_id: ctrACbdId, branch_id: 'br_cbd', effective_date: '2026-06-01', reason: 'CBD raise', new_basic_minor: 6_200_000 },
  });
  assert.equal(pcrACbdRes.status, 201);
  const pcrACbdId = pcrACbdRes.json.pay_change_request_id as string;

  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/pay-changes',
        token: tokA, // owner reaches the tenant-bound lookup; foreign employee IDs remain concealed
        idempotencyKey: 'pcr-xtenant',
        body: { employee_id: 'emp_b_1', contract_id: ctrBId, branch_id: 'br_west', reason: 'Hack', new_basic_minor: 9_000_000 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/pay-changes',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'pcr-xbranch',
        body: { employee_id: 'emp_a_cbd', contract_id: ctrACbdId, branch_id: 'br_west', reason: 'X', new_basic_minor: 9_000_000 },
      })
    ).status,
    403
  );

  // Decide cross-tenant & cross-branch denied; owner approve allowed
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/pay-changes/${pcrBId}/decide`,
        token: tokA,
        idempotencyKey: 'pcr-dec-xtenant',
        body: { decision: 'APPROVE' },
      })
    ).status,
    404
  );
  assert.equal(
    (sqlite.prepare('SELECT status FROM hr_pay_change_requests WHERE id = ?').get(pcrBId) as { status: string }).status,
    'PENDING'
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/pay-changes/${pcrACbdId}/decide`,
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'pcr-dec-xbranch',
        body: { branch_id: 'br_west', decision: 'APPROVE' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/pay-changes/${pcrAWestId}/decide`,
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'pcr-dec-ok',
        body: { decision: 'APPROVE' },
      })
    ).status,
    200
  );

  const managerPayDecisionReplayDenied = await reqJson(env, {
    method: 'POST',
    path: `/api/v2/payroll/pay-changes/${pcrAWestId}/decide`,
    token: tokA,
    staffId: 'stf_a_mgr',
    idempotencyKey: 'pcr-dec-ok',
    body: { decision: 'APPROVE' },
  });
  assert.equal(managerPayDecisionReplayDenied.status, 403);

  // 5, 6, 7, 8. Leave types, balances, requests, decide
  const managerLeaveTypeDenied = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/leave/types',
    token: tokB,
    staffId: 'stf_b_mgr',
    idempotencyKey: 'lt-b-manager-denied',
    body: { code: 'MGR', name: 'Manager Must Not Create Leave Types' },
  });
  assert.equal(managerLeaveTypeDenied.status, 403);

  const ltBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/leave/types',
    token: tokB,
    staffId: 'stf_b_hr',
    idempotencyKey: 'lt-b-1',
    body: { id: 'lt_custom_b', code: 'STUDY', name: 'Study Leave', is_paid: 1 },
  });
  assert.equal(ltBRes.status, 201);

  const ltARes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/leave/types',
    token: tokA,
    staffId: 'stf_a_hr',
    idempotencyKey: 'lt-a-1',
    body: { id: 'lt_custom_a', code: 'MATERNITY', name: 'Maternity Leave', is_paid: 1 },
  });
  assert.equal(ltARes.status, 201);
  // Cross-tenant leave type ID overwrite denied (404)
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/leave/types',
        token: tokA,
        staffId: 'stf_a_hr',
        idempotencyKey: 'lt-xtenant',
        body: { id: 'lt_custom_b', code: 'STUDY', name: 'Tampered' },
      })
    ).status,
    404
  );

  // Leave balances: HR may administer balances only within its assigned scope.
  const managerLeaveBalanceDenied = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/leave/balances',
    token: tokA,
    staffId: 'stf_a_west',
    idempotencyKey: 'lb-manager-denied',
    body: { employee_id: 'emp_a_west', branch_id: 'br_west', leave_type_id: 'lt_custom_a', leave_year: 2026, entitled_days: 21 },
  });
  assert.equal(managerLeaveBalanceDenied.status, 403);
  assert.equal(sqlite.prepare("SELECT 1 FROM hr_leave_balances WHERE business_id = ? AND employee_id = ?").get(bizA, 'emp_a_west'), undefined);
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/leave/balances',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'lb-ok',
        body: { employee_id: 'emp_a_west', branch_id: 'br_west', leave_type_id: 'lt_custom_a', leave_year: 2026, entitled_days: 21 },
      })
    ).status,
    201
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/leave/balances',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'lb-xtenant',
        body: { employee_id: 'emp_a_west', branch_id: 'br_west', leave_type_id: 'lt_custom_b', leave_year: 2026, entitled_days: 10 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/leave/balances',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'lb-xbranch',
        body: { employee_id: 'emp_a_cbd', leave_type_id: 'lt_custom_a', branch_id: 'br_west', leave_year: 2026, entitled_days: 10 },
      })
    ).status,
    403
  );

  // Leave requests & decide
  const lrBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/leave/requests',
    token: tokB,
    staffId: 'stf_b_mgr',
    idempotencyKey: 'lr-b-1',
    body: { employee_id: 'emp_b_1', leave_type_id: 'lt_custom_b', start_date: '2026-06-16', days: 2 },
  });
  assert.equal(lrBRes.status, 201);
  const lrBId = lrBRes.json.leave_request_id as string;

  const lrAWestRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/leave/requests',
    token: tokA,
    staffId: 'stf_a_west',
    idempotencyKey: 'lr-a-west',
    body: { employee_id: 'emp_a_west', leave_type_id: 'lt_custom_a', branch_id: 'br_west', start_date: '2026-06-16', days: 1 },
  });
  assert.equal(lrAWestRes.status, 201);
  const lrAWestId = lrAWestRes.json.leave_request_id as string;

  const lrACbdRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/leave/requests',
    token: tokA,
    staffId: 'stf_a_mgr',
    idempotencyKey: 'lr-a-cbd',
    body: { employee_id: 'emp_a_cbd', leave_type_id: 'lt_custom_a', branch_id: 'br_cbd', start_date: '2026-06-16', days: 1 },
  });
  assert.equal(lrACbdRes.status, 201);
  const lrACbdId = lrACbdRes.json.leave_request_id as string;

  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/leave/requests',
        token: tokA,
        staffId: 'stf_a_west',
        idempotencyKey: 'lr-xtenant',
        body: { employee_id: 'emp_b_1', branch_id: 'br_west', leave_type_id: 'lt_custom_a', start_date: '2026-06-16', days: 1 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/leave/requests',
        token: tokA,
        staffId: 'stf_a_west',
        idempotencyKey: 'lr-xbranch',
        body: { employee_id: 'emp_a_cbd', leave_type_id: 'lt_custom_a', branch_id: 'br_west', start_date: '2026-06-16', days: 1 },
      })
    ).status,
    403
  );
  const managerLeaveDecisionDenied = await reqJson(env, {
    method: 'POST',
    path: `/api/v2/payroll/leave/requests/${lrAWestId}/decide`,
    token: tokA,
    staffId: 'stf_a_west',
    idempotencyKey: 'lr-dec-manager-denied',
    body: { decision: 'APPROVE' },
  });
  assert.equal(managerLeaveDecisionDenied.status, 403);

  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/leave/requests/${lrBId}/decide`,
        token: tokA,
        idempotencyKey: 'lr-dec-xtenant',
        body: { decision: 'APPROVE' },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/leave/requests/${lrACbdId}/decide`,
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'lr-dec-xbranch',
        body: { branch_id: 'br_west', decision: 'APPROVE' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/leave/requests/${lrAWestId}/decide`,
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'lr-dec-ok',
        body: { decision: 'APPROVE' },
      })
    ).status,
    200
  );

  const managerLeaveDecisionReplayDenied = await reqJson(env, {
    method: 'POST',
    path: `/api/v2/payroll/leave/requests/${lrAWestId}/decide`,
    token: tokA,
    staffId: 'stf_a_mgr',
    idempotencyKey: 'lr-dec-ok',
    body: { decision: 'APPROVE' },
  });
  assert.equal(managerLeaveDecisionReplayDenied.status, 403);

  // 9 & 10. Attendance & Sync Shifts
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/attendance',
        token: tokA,
        staffId: 'stf_a_west',
        idempotencyKey: 'att-ok',
        body: { employee_id: 'emp_a_west', branch_id: 'br_west', work_date: '2026-06-12', worked_minutes: 480 },
      })
    ).status,
    201
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/attendance',
        token: tokA,
        staffId: 'stf_a_west',
        idempotencyKey: 'att-xtenant',
        body: { employee_id: 'emp_b_1', branch_id: 'br_west', work_date: '2026-06-12', worked_minutes: 480 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/attendance',
        token: tokA,
        staffId: 'stf_a_west',
        idempotencyKey: 'att-xbranch',
        body: { employee_id: 'emp_a_cbd', branch_id: 'br_west', work_date: '2026-06-12', worked_minutes: 480 },
      })
    ).status,
    403
  );

  const syncWestRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/attendance/sync-shifts',
    token: tokA,
    staffId: 'stf_a_west',
    idempotencyKey: 'sync-sh-west',
    body: { branch_id: 'br_west', period_ym: periodYm },
  });
  assert.equal(syncWestRes.status, 200);
  // Only emp_a_west should be synced when branch_id=br_west (not emp_a_cbd, not emp_b_1)
  assert.equal(
    sqlite
      .prepare("SELECT COUNT(*) AS c FROM hr_attendance_logs WHERE business_id = ? AND source = 'POS_SHIFT' AND employee_id = 'emp_a_cbd'")
      .get(bizA)?.c,
    0
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/attendance/sync-shifts',
        token: tokA,
        staffId: 'stf_a_west',
        idempotencyKey: 'sync-sh-xbranch',
        body: { branch_id: 'br_cbd', period_ym: periodYm },
      })
    ).status,
    403
  );

  // 11 & 12. Statutory Rules & PAYE Bands (including shared 8-char business prefix!)
  const srBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/statutory/rules',
    token: tokB,
    staffId: 'stf_b_mgr',
    idempotencyKey: 'sr-b-1',
    body: {
      id: 'psr_b_only',
      rule_code: 'PAYE_PERSONAL_RELIEF',
      rule_family: 'PAYE_RELIEF',
      fixed_minor: 240_000,
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
    },
  });
  assert.equal(srBRes.status, 201);
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/statutory/rules',
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'sr-xtenant',
        body: { id: 'psr_b_only', rule_code: 'PAYE_PERSONAL_RELIEF', effective_from: '2026-01-01', fixed_minor: 1 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/statutory/rules',
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'sr-a-1',
        body: {
          rule_code: 'PAYE_PERSONAL_RELIEF',
          rule_family: 'PAYE_RELIEF',
          fixed_minor: 240_000,
          effective_from: '2026-01-01',
          verification_status: 'VERIFIED',
        },
      })
    ).status,
    201
  );

  // PAYE bands: both biz_scope_a and biz_scope_b use identical rule_version without PK collision
  const payeBandsBody = {
    rule_version: 'shared-ver-2026',
    effective_from: '2026-01-01',
    verification_status: 'VERIFIED',
    bands: [
      { band_order: 1, lower_minor: 0, upper_minor: 2_400_000, rate_bps: 1000 },
      { band_order: 2, lower_minor: 2_400_000, upper_minor: null, rate_bps: 2500 },
    ],
  };
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/statutory/paye-bands',
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'pb-a',
        body: payeBandsBody,
      })
    ).status,
    201
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/statutory/paye-bands',
        token: tokB,
        staffId: 'stf_b_mgr',
        idempotencyKey: 'pb-b',
        body: payeBandsBody,
      })
    ).status,
    201
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/statutory/paye-bands',
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'pb-xtenant',
        body: { ...payeBandsBody, business_id: bizB },
      })
    ).status,
    403
  );

  // 13 & 14. Deduction Types & Employee Deductions
  const dtBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/deduction-types',
    token: tokB,
    staffId: 'stf_b_mgr',
    idempotencyKey: 'dt-b',
    body: { code: 'SACCOB', name: 'Beta Sacco', category: 'SACCO', calc_mode: 'FIXED_MINOR', default_amount_minor: 50_000 },
  });
  assert.equal(dtBRes.status, 201);
  const dtBId = dtBRes.json.deduction_type_id as string;

  const dtARes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/deduction-types',
    token: tokA,
    staffId: 'stf_a_acc',
    idempotencyKey: 'dt-a',
    body: { code: 'SACCOA', name: 'Alpha Sacco', category: 'SACCO', calc_mode: 'FIXED_MINOR', default_amount_minor: 50_000 },
  });
  assert.equal(dtARes.status, 201);
  const dtAId = dtARes.json.deduction_type_id as string;

  const managerEmployeeDeductionDenied = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/employee-deductions',
    token: tokA,
    staffId: 'stf_a_west',
    idempotencyKey: 'ed-manager-denied',
    body: { employee_id: 'emp_a_west', branch_id: 'br_west', deduction_type_id: dtAId, amount_minor: 50_000 },
  });
  assert.equal(managerEmployeeDeductionDenied.status, 403);

  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/employee-deductions',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'ed-ok',
        body: { employee_id: 'emp_a_west', branch_id: 'br_west', deduction_type_id: dtAId, amount_minor: 50_000 },
      })
    ).status,
    201
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/employee-deductions',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'ed-xtenant',
        body: { employee_id: 'emp_a_west', branch_id: 'br_west', deduction_type_id: dtBId, amount_minor: 50_000 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/employee-deductions',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'ed-xbranch',
        body: { employee_id: 'emp_a_cbd', branch_id: 'br_west', deduction_type_id: dtAId, amount_minor: 50_000 },
      })
    ).status,
    403
  );

  // 15, 16, 17. Loans: POST /loans, :id/disburse, :id/repay
  const loanBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/loans',
    token: tokB,
    staffId: 'stf_b_mgr',
    idempotencyKey: 'ln-b-1',
    body: { employee_id: 'emp_b_1', principal_minor: 200_000, monthly_installment_minor: 50_000, disburse_now: false },
  });
  assert.equal(loanBRes.status, 201);
  const loanBId = loanBRes.json.loan_id as string;

  const loanAWestRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/loans',
    token: tokA,
    staffId: 'stf_a_acc',
    idempotencyKey: 'ln-a-west',
    body: {
      employee_id: 'emp_a_west',
      branch_id: 'br_west',
      principal_minor: 300_000,
      monthly_installment_minor: 50_000,
      disbursement_date: '2026-06-10',
      start_recovery_period_ym: periodYm,
      disburse_now: false,
    },
  });
  assert.equal(loanAWestRes.status, 201);
  const loanAWestId = loanAWestRes.json.loan_id as string;

  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/loans',
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'ln-xtenant',
        body: { employee_id: 'emp_b_1', principal_minor: 100_000, monthly_installment_minor: 20_000 },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/loans',
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'ln-xbranch',
        body: { employee_id: 'emp_a_cbd', branch_id: 'br_west', principal_minor: 100_000, monthly_installment_minor: 20_000 },
      })
    ).status,
    403
  );

  // Disburse: cross-tenant denied (404), cross-branch mismatch denied (403), valid allowed (200)
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/loans/${loanBId}/disburse`,
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'lnd-xtenant',
        body: { entry_date: '2026-06-10' },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/loans/${loanAWestId}/disburse`,
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'lnd-xbranch',
        body: { branch_id: 'br_cbd', entry_date: '2026-06-10' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/loans/${loanAWestId}/disburse`,
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'lnd-ok',
        body: { branch_id: 'br_west', entry_date: '2026-06-10' },
      })
    ).status,
    200
  );

  // Repay: cross-tenant denied (404), cross-branch mismatch denied (403), valid allowed (200)
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/loans/${loanBId}/repay`,
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'lnr-xtenant',
        body: { amount_minor: 10_000, repayment_date: '2026-06-15' },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/loans/${loanAWestId}/repay`,
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'lnr-xbranch',
        body: { branch_id: 'br_cbd', amount_minor: 10_000, repayment_date: '2026-06-15' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: `/api/v2/payroll/loans/${loanAWestId}/repay`,
        token: tokA,
        staffId: 'stf_a_acc',
        idempotencyKey: 'lnr-ok',
        body: { branch_id: 'br_west', amount_minor: 20_000, repayment_date: '2026-06-15' },
      })
    ).status,
    200
  );

  // 18 & 19. Payroll Runs Preview & Create (branch isolation!)
  const prevWest = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/runs/preview',
    token: tokA,
    staffId: 'stf_a_west',
    body: { branch_id: 'br_west', period_ym: periodYm, pay_date: '2026-06-28' },
  });
  assert.equal(prevWest.status, 200);
  const previewObj = prevWest.json.preview as { employee_count: number; payslips: Array<{ employee_id: string }> };
  assert.equal(previewObj.employee_count, 1);
  assert.equal(previewObj.payslips[0].employee_id, 'emp_a_west');
  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/runs/preview',
        token: tokA,
        staffId: 'stf_a_west',
        body: { branch_id: 'br_cbd', period_ym: periodYm },
      })
    ).status,
    403
  );

  // Legacy managers cannot create payroll runs; HR owns the employee/payroll administration workflow.
  const managerPayrollRunDenied = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/runs',
    token: tokA,
    staffId: 'stf_a_west',
    idempotencyKey: 'pr-manager-denied',
    body: { branch_id: 'br_west', period_ym: periodYm, pay_date: '2026-06-28' },
  });
  assert.equal(managerPayrollRunDenied.status, 403);

  // Create run for Tenant B (isolated)
  const runBRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/runs',
    token: tokB,
    staffId: 'stf_b_hr',
    idempotencyKey: 'pr-b-1',
    body: { branch_id: 'main', period_ym: periodYm, pay_date: '2026-06-28' },
  });
  assert.equal(runBRes.status, 201);
  const runBId = runBRes.json.payroll_run_id as string;

  // Create run for Tenant A West branch and CBD branch
  const runAWestRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/runs',
    token: tokA,
    staffId: 'stf_a_hr_west',
    idempotencyKey: 'pr-a-west',
    body: { branch_id: 'br_west', period_ym: periodYm, pay_date: '2026-06-28' },
  });
  assert.equal(runAWestRes.status, 201);
  assert.equal(runAWestRes.json.employee_count, 1);
  const runAWestId = runAWestRes.json.payroll_run_id as string;

  const runACbdRes = await reqJson(env, {
    method: 'POST',
    path: '/api/v2/payroll/runs',
    token: tokA,
    staffId: 'stf_a_hr',
    idempotencyKey: 'pr-a-cbd',
    body: { branch_id: 'br_cbd', period_ym: periodYm, pay_date: '2026-06-28' },
  });
  assert.equal(runACbdRes.status, 201);
  const runACbdId = runACbdRes.json.payroll_run_id as string;

  assert.equal(
    (
      await reqJson(env, {
        method: 'POST',
        path: '/api/v2/payroll/runs',
        token: tokA,
        staffId: 'stf_a_hr_west',
        idempotencyKey: 'pr-xbranch',
        body: { branch_id: 'br_cbd', period_ym: periodYm },
      })
    ).status,
    403
  );

  // 20, 21, 22, 23. Payroll Runs approve, post, pay, remit-statutory
  for (const action of ['approve', 'post', 'pay', 'remit-statutory'] as const) {
    const extraBody =
      action === 'pay'
        ? { settlement_account_code: '1010', entry_date: '2026-06-28' }
        : action === 'remit-statutory'
          ? { return_type: 'PAYE', settlement_account_code: '1010', entry_date: '2026-06-28' }
          : {};

    // Cross-tenant run ID denied (404)
    assert.equal(
      (
        await reqJson(env, {
          method: 'POST',
          path: `/api/v2/payroll/runs/${runBId}/${action}`,
          token: tokA,
          staffId: 'stf_a_acc',
          idempotencyKey: `run-xt-${action}`,
          body: extraBody,
        })
      ).status,
      404
    );

    // Cross-branch mismatch on Tenant A CBD run denied (403)
    assert.equal(
      (
        await reqJson(env, {
          method: 'POST',
          path: `/api/v2/payroll/runs/${runACbdId}/${action}`,
          token: tokA,
          staffId: 'stf_a_acc',
          idempotencyKey: `run-xb-${action}`,
          body: { branch_id: 'br_west', ...extraBody },
        })
      ).status,
      403
    );

    // Same-tenant West run allowed (200)
    assert.equal(
      (
        await reqJson(env, {
          method: 'POST',
          path: `/api/v2/payroll/runs/${runAWestId}/${action}`,
          token: tokA,
          staffId: 'stf_a_acc',
          idempotencyKey: `run-ok-${action}`,
          body: { branch_id: 'br_west', ...extraBody },
        })
      ).status,
      200
    );
  }
  // Confirm Beta run is still DRAFT after all cross-tenant attempts
  assert.equal(
    (sqlite.prepare('SELECT status FROM payroll_runs WHERE id = ?').get(runBId) as { status: string }).status,
    'DRAFT'
  );

  // 24. GET /api/v2/payroll/payslips
  {
    const slipsWest = await reqJson(env, {
      method: 'GET',
      path: `/api/v2/payroll/payslips?branch_id=br_west&period_ym=${periodYm}`,
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(slipsWest.status, 200);
    const slips = slipsWest.json.payslips as Array<{ employee_id: string; branch_id: string }>;
    assert.equal(slips.length, 1);
    assert.equal(slips[0].employee_id, 'emp_a_west');
    assert.equal(
      (
        await reqJson(env, {
          method: 'GET',
          path: `/api/v2/payroll/payslips?branch_id=br_cbd&period_ym=${periodYm}`,
          token: tokA,
          staffId: 'stf_a_west',
        })
      ).status,
      403
    );
  }

  // 25. GET /api/v2/payroll/p9
  {
    const p9Ok = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/payroll/p9?employee_id=emp_a_west&branch_id=br_west&year=2026',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(p9Ok.status, 200);
    assert.equal(
      (
        await reqJson(env, {
          method: 'GET',
          path: '/api/v2/payroll/p9?employee_id=emp_b_1&year=2026',
          token: tokA,
          staffId: 'stf_a_mgr',
        })
      ).status,
      404
    );
    assert.equal(
      (
        await reqJson(env, {
          method: 'GET',
          path: '/api/v2/payroll/p9?employee_id=emp_a_cbd&branch_id=br_west&year=2026',
          token: tokA,
          staffId: 'stf_a_west',
        })
      ).status,
      403
    );
  }

  // 26. GET /api/v2/payroll/returns/export
  {
    const expWest = await reqJson(env, {
      method: 'GET',
      path: `/api/v2/payroll/returns/export?branch_id=br_west&period_ym=${periodYm}&return_type=PAYE`,
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(expWest.status, 200);
    const expObj = expWest.json.export as { rows: Array<Record<string, string | number>> };
    assert.equal(expObj.rows.length, 1);
    assert.equal(expObj.rows[0]['Employee Code'], 'EAW1');
    assert.equal(
      (
        await reqJson(env, {
          method: 'GET',
          path: `/api/v2/payroll/returns/export?branch_id=br_cbd&period_ym=${periodYm}&return_type=PAYE`,
          token: tokA,
          staffId: 'stf_a_west',
        })
      ).status,
      403
    );
  }

  // 27 & 28. POST /api/v2/payroll/budgets & GET /api/v2/payroll/budget-comparison
  {
    assert.equal(
      (
        await reqJson(env, {
          method: 'POST',
          path: '/api/v2/payroll/budgets',
          token: tokA,
          staffId: 'stf_a_acc',
          idempotencyKey: 'bud-west',
          body: { branch_id: 'br_west', period_ym: periodYm, department: 'Sales', budget_gross_minor: 5_000_000 },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await reqJson(env, {
          method: 'POST',
          path: '/api/v2/payroll/budgets',
          token: tokA,
          staffId: 'stf_a_west',
          idempotencyKey: 'bud-xbranch',
          body: { branch_id: 'br_cbd', period_ym: periodYm, department: 'Finance', budget_gross_minor: 5_000_000 },
        })
      ).status,
      403
    );
    const bcWest = await reqJson(env, {
      method: 'GET',
      path: `/api/v2/payroll/budget-comparison?branch_id=br_west&period_ym=${periodYm}`,
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(bcWest.status, 200);
    assert.equal(
      (
        await reqJson(env, {
          method: 'GET',
          path: `/api/v2/payroll/budget-comparison?branch_id=br_cbd&period_ym=${periodYm}`,
          token: tokA,
          staffId: 'stf_a_west',
        })
      ).status,
      403
    );
  }

  // 29. GET /api/v2/payroll/overview (isolated by tenant and branch)
  {
    const ovWest = await reqJson(env, {
      method: 'GET',
      path: `/api/v2/payroll/overview?branch_id=br_west&period_ym=${periodYm}`,
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(ovWest.status, 200);
    const emps = ovWest.json.employees as Array<{ id: string }>;
    assert.ok(emps.some((e) => e.id === 'emp_a_west'));
    assert.equal(emps.some((e) => e.id === 'emp_a_cbd' || e.id === 'emp_b_1'), false);

    const ovXTenant = await reqJson(env, {
      method: 'GET',
      path: `/api/v2/payroll/overview?business_id=${bizB}`,
      token: tokA,
      staffId: 'stf_a_mgr',
    });
    assert.equal(ovXTenant.status, 403);
    const ovXBranch = await reqJson(env, {
      method: 'GET',
      path: '/api/v2/payroll/overview?branch_id=br_cbd',
      token: tokA,
      staffId: 'stf_a_west',
    });
    assert.equal(ovXBranch.status, 403);
  }
});
