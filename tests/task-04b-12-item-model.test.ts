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
    JWT_SECRET: sha256Hex('maze-task-04b-12-item-model-test'),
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
    VALUES (?, ?, ?, ?, 'task-04b-12', ?, ?)`).run(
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
  const response = await workerApp.fetch(new Request(`https://maze-04b-12.test${opts.path}`, {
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

function seedSku(sqlite: DatabaseSync, businessId: string): void {
  sqlite.prepare(`INSERT INTO vendor_skus (
    business_id, id, branch_id, sku_code, name, category, unit, updated_at
  ) VALUES (?, 'sku_shared', 'branch_a', 'SKU-SHARED', 'Shared SKU', 'General', 'each', ?)`).run(
    businessId, new Date().toISOString()
  );
}

function seedVariant(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO item_variants (
    id, business_id, branch_id, sku_id, variant_code, created_at, updated_at
  ) VALUES (?, ?, ?, 'sku_shared', ?, ?, ?)`).run(id, businessId, branchId, id.toUpperCase(), now, now);
}

function seedBatch(
  sqlite: DatabaseSync, businessId: string, id: string, branchId: string, qty = 10
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO item_batches (
    id, business_id, branch_id, warehouse_id, sku_id, batch_no, received_date,
    qty_on_hand, qty_reserved, unit_cost_minor, status, created_at, updated_at
  ) VALUES (?, ?, ?, 'main', 'sku_shared', ?, '2026-12-01', ?, 0, 100, 'ACTIVE', ?, ?)`).run(
    id, businessId, branchId, `BATCH-${id}`, qty, now, now
  );
}

function seedSerial(
  sqlite: DatabaseSync,
  businessId: string,
  id: string,
  branchId: string,
  serialNo: string,
  status = 'IN_STOCK',
  rentalContractId: string | null = null
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO item_serial_units (
    id, business_id, branch_id, warehouse_id, sku_id, serial_no, status,
    rental_contract_id, created_at, updated_at
  ) VALUES (?, ?, ?, 'main', 'sku_shared', ?, ?, ?, ?, ?)`).run(
    id, businessId, branchId, serialNo, status, rentalContractId, now, now
  );
}

function seedRental(
  sqlite: DatabaseSync, businessId: string, id: string, branchId: string, serialId: string
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO item_rental_contracts (
    id, business_id, branch_id, sku_id, serial_unit_id, customer_name,
    start_at, due_at, deposit_minor, status, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, 'sku_shared', ?, 'Rental customer', ?, ?, 500, 'ACTIVE', ?, ?, ?)`).run(
    id, businessId, branchId, serialId, now, now, `idem_${id}`, now, now
  );
}

test('04B-12 item-model catalog returns branch-owned variants, batches, serials and rentals only', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_item_model_catalog';
    const token = 'authz-item-model-catalog-token';
    seedBusiness(sqlite, businessId, token);
    seedBranchManager(sqlite, businessId, 'authz_item_model_catalog_manager', 'branch_a');
    seedSku(sqlite, businessId);
    seedVariant(sqlite, businessId, 'variant_a', 'branch_a');
    seedVariant(sqlite, businessId, 'variant_b', 'branch_b');
    seedBatch(sqlite, businessId, 'batch_a', 'branch_a');
    seedBatch(sqlite, businessId, 'batch_b', 'branch_b');
    seedSerial(sqlite, businessId, 'serial_a', 'branch_a', 'SERIAL-A');
    seedSerial(sqlite, businessId, 'serial_b', 'branch_b', 'SERIAL-B');
    seedRental(sqlite, businessId, 'rental_a', 'branch_a', 'serial_a');
    seedRental(sqlite, businessId, 'rental_b', 'branch_b', 'serial_b');

    const result = await requestJson(env, {
      token, method: 'GET',
      path: '/api/v2/item-model/catalog?branch_id=branch_a&sku_id=sku_shared',
      staffId: 'authz_item_model_catalog_manager',
    });
    assert.equal(result.status, 200);
    assert.deepEqual((result.json.variants as Array<{ id: string }>).map((row) => row.id), ['variant_a']);
    assert.deepEqual((result.json.batches as Array<{ id: string }>).map((row) => row.id), ['batch_a']);
    assert.deepEqual((result.json.serials as Array<{ id: string }>).map((row) => row.id), ['serial_a']);
    assert.deepEqual((result.json.rentals as Array<{ id: string }>).map((row) => row.id), ['rental_a']);
  } finally {
    sqlite.close();
  }
});

test('04B-12 branch managers cannot change business-wide item profiles or unit conversions', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_item_model_global';
    const token = 'authz-item-model-global-token';
    seedBusiness(sqlite, businessId, token);
    seedBranchManager(sqlite, businessId, 'authz_item_model_global_manager', 'branch_a');
    seedSku(sqlite, businessId);

    const profile = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/item-model/profile',
      staffId: 'authz_item_model_global_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', sku_id: 'sku_shared',
        stock_dimension: 'WEIGHT', base_unit: 'kg', idempotency_key: 'profile-global-denied',
      },
    });
    assert.equal(profile.status, 403);

    const conversions = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/item-model/conversions',
      staffId: 'authz_item_model_global_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', sku_id: 'sku_shared',
        base_unit: 'piece', conversions: [{ unit_code: 'case', unit_label: 'Case', to_base_factor: 12 }],
        idempotency_key: 'conversions-global-denied',
      },
    });
    assert.equal(conversions.status, 403);
    assert.equal(
      Number((sqlite.prepare('SELECT COUNT(*) AS count FROM item_model_profiles WHERE business_id = ?')
        .get(businessId) as { count: number }).count),
      0
    );
    assert.equal(
      Number((sqlite.prepare('SELECT COUNT(*) AS count FROM item_unit_conversions WHERE business_id = ?')
        .get(businessId) as { count: number }).count),
      0
    );
  } finally {
    sqlite.close();
  }
});

test('04B-12 item-model batch and serial writes reject foreign branch IDs and parent references', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_item_model_ids';
    const token = 'authz-item-model-ids-token';
    seedBusiness(sqlite, businessId, token);
    seedBranchManager(sqlite, businessId, 'authz_item_model_ids_manager', 'branch_a');
    seedSku(sqlite, businessId);
    seedVariant(sqlite, businessId, 'variant_b', 'branch_b');
    seedBatch(sqlite, businessId, 'batch_b', 'branch_b');
    seedSerial(sqlite, businessId, 'serial_b', 'branch_b', 'SERIAL-B');

    const batchOverwrite = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/item-model/batches',
      staffId: 'authz_item_model_ids_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', sku_id: 'sku_shared',
        id: 'batch_b', batch_no: 'ATTACK', qty_on_hand: 99, idempotency_key: 'batch-cross-branch',
      },
    });
    assert.equal(batchOverwrite.status, 404);

    const serialByNumber = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/item-model/serials',
      staffId: 'authz_item_model_ids_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', sku_id: 'sku_shared',
        idempotency_key: 'serial-cross-branch-number', serials: [{ serial_no: 'SERIAL-B' }],
      },
    });
    assert.equal(serialByNumber.status, 404);

    const serialById = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/item-model/serials',
      staffId: 'authz_item_model_ids_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', sku_id: 'sku_shared',
        idempotency_key: 'serial-cross-branch-id',
        serials: [{ id: 'serial_b', serial_no: 'SERIAL-NEW' }],
      },
    });
    assert.equal(serialById.status, 404);

    const serialWithForeignBatch = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/item-model/serials',
      staffId: 'authz_item_model_ids_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', sku_id: 'sku_shared',
        idempotency_key: 'serial-foreign-batch',
        serials: [{ id: 'serial_new', serial_no: 'SERIAL-NEW-2', batch_id: 'batch_b' }],
      },
    });
    assert.equal(serialWithForeignBatch.status, 404);

    assert.equal(
      (sqlite.prepare('SELECT branch_id, qty_on_hand FROM item_batches WHERE id = ?')
        .get('batch_b') as { branch_id: string; qty_on_hand: number }).branch_id,
      'branch_b'
    );
    assert.equal(
      (sqlite.prepare('SELECT branch_id, status FROM item_serial_units WHERE id = ?')
        .get('serial_b') as { branch_id: string; status: string }).status,
      'IN_STOCK'
    );
    assert.equal(
      Number((sqlite.prepare('SELECT COUNT(*) AS count FROM item_serial_units WHERE business_id = ? AND branch_id = ?')
        .get(businessId, 'branch_a') as { count: number }).count),
      0
    );
  } finally {
    sqlite.close();
  }
});

test('04B-12 FEFO commit idempotency and deductions are branch-scoped', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_item_model_fefo';
    const token = 'authz-item-model-fefo-token';
    seedBusiness(sqlite, businessId, token);
    seedBranchManager(sqlite, businessId, 'authz_item_model_fefo_a', 'branch_a');
    seedBranchManager(sqlite, businessId, 'authz_item_model_fefo_b', 'branch_b');
    seedSku(sqlite, businessId);
    seedBatch(sqlite, businessId, 'fefo_batch_a', 'branch_a', 10);
    seedBatch(sqlite, businessId, 'fefo_batch_b', 'branch_b', 10);

    for (const [branchId, staffId] of [
      ['branch_a', 'authz_item_model_fefo_a'],
      ['branch_b', 'authz_item_model_fefo_b'],
    ]) {
      const result = await requestJson(env, {
        token, method: 'POST', path: '/api/v2/item-model/fefo-pick', staffId,
        body: {
          business_id: businessId, branch_id: branchId, sku_id: 'sku_shared',
          qty: 2, commit: true, idempotency_key: 'same-fefo-key',
          as_of_date: '2026-12-16',
        },
      });
      assert.equal(result.status, 200);
      assert.equal(result.json.committed, true);
    }

    assert.equal(
      (sqlite.prepare('SELECT qty_on_hand FROM item_batches WHERE id = ?').get('fefo_batch_a') as { qty_on_hand: number }).qty_on_hand,
      8
    );
    assert.equal(
      (sqlite.prepare('SELECT qty_on_hand FROM item_batches WHERE id = ?').get('fefo_batch_b') as { qty_on_hand: number }).qty_on_hand,
      8
    );
  } finally {
    sqlite.close();
  }
});

test('04B-12 rental issue and return enforce the stored serial and contract branch', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_item_model_rentals';
    const token = 'authz-item-model-rentals-token';
    seedBusiness(sqlite, businessId, token);
    seedBranchManager(sqlite, businessId, 'authz_item_model_rentals_manager', 'branch_a');
    seedSku(sqlite, businessId);
    seedSerial(sqlite, businessId, 'serial_b', 'branch_b', 'RENTAL-SERIAL-B', 'RENTED_OUT', 'rental_b');
    seedRental(sqlite, businessId, 'rental_b', 'branch_b', 'serial_b');

    const issueForeignSerial = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/item-model/rentals',
      staffId: 'authz_item_model_rentals_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', sku_id: 'sku_shared',
        serial_unit_id: 'serial_b', customer_name: 'Customer',
        idempotency_key: 'issue-foreign-serial',
      },
    });
    assert.equal(issueForeignSerial.status, 404);

    const returnForeignContract = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/item-model/rentals',
      staffId: 'authz_item_model_rentals_manager',
      body: {
        business_id: businessId, branch_id: 'branch_a', action: 'return',
        contract_id: 'rental_b', idempotency_key: 'return-foreign-contract',
      },
    });
    assert.equal(returnForeignContract.status, 403);
    assert.equal(
      (sqlite.prepare('SELECT status, branch_id FROM item_rental_contracts WHERE id = ?')
        .get('rental_b') as { status: string; branch_id: string }).status,
      'ACTIVE'
    );
    const unchangedSerial = sqlite.prepare(
      'SELECT status, rental_contract_id FROM item_serial_units WHERE id = ?'
    ).get('serial_b') as { status: string; rental_contract_id: string | null };
    assert.equal(unchangedSerial.status, 'RENTED_OUT');
    assert.equal(unchangedSerial.rental_contract_id, 'rental_b');
    assert.equal(
      Number((sqlite.prepare('SELECT COUNT(*) AS count FROM item_rental_contracts WHERE business_id = ?')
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

test('04B-12 item-model handlers enforce global configuration and branch parent boundaries', () => {
  const source = readFileSync(new URL('../worker/modules/itemModel/routes.ts', import.meta.url), 'utf8');
  const policies = readFileSync(new URL('../worker/modules/_shared/routePolicies.ts', import.meta.url), 'utf8');
  assertRouteContains(source, 'POST', '/api/v2/item-model/profile', [
    "resolveConsolidatedOrBranchScope(ctx, '__consolidated__')",
    'WHERE item_model_policies.business_id = excluded.business_id',
    'AND item_model_policies.branch_id = excluded.branch_id',
  ]);
  assertRouteContains(source, 'POST', '/api/v2/item-model/conversions', [
    "resolveConsolidatedOrBranchScope(ctx, '__consolidated__')",
    'DELETE FROM item_unit_conversions WHERE business_id = ? AND sku_id = ?',
  ]);
  for (const path of ['/api/v2/item-model/variants', '/api/v2/item-model/batches', '/api/v2/item-model/serials']) {
    assertRouteContains(source, 'POST', path, [
      'scopedIdempotencyKey',
      'assertSkuBelongsToBusinessOrLegacy(env.DB, businessId, skuId)',
    ]);
  }
  assertRouteContains(source, 'POST', '/api/v2/item-model/batches', [
    'existingBatch', 'item_batches.branch_id = excluded.branch_id',
    'item_variants WHERE business_id = ? AND id = ? AND branch_id = ?',
  ]);
  assertRouteContains(source, 'POST', '/api/v2/item-model/serials', [
    'existingBySerial', 'item_serial_units.branch_id = excluded.branch_id',
    'item_batches WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND id IN',
  ]);
  assertRouteContains(source, 'POST', '/api/v2/item-model/fefo-pick', [
    'scopedIdempotencyKey', 'AND branch_id = ?',
  ]);
  assertRouteContains(source, 'POST', '/api/v2/item-model/rentals', [
    'scopedIdempotencyKey', 'serialRow.branch_id !== branchId',
    'resolveBranchId(ctx, existing.branch_id)', 'AND branch_id = ?',
    'AND rental_contract_id = ?',
  ]);
  for (const path of ['/api/v2/item-model/profile', '/api/v2/item-model/conversions']) {
    assert.ok(
      policies.includes(`"POST ${path}": {"kind":"business","permission":"inventory.adjust","branchScope":"consolidated"}`),
      `${path} policy must support consolidated authorization only for global configuration`
    );
  }
});
