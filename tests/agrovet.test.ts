import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';
import workerApp from '../worker/index.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as { changes?: number };
            results.push({ success: true, meta: { changes: Number(info?.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedAgrovetTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Agrovet`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nakuru',
    town: 'Molo',
    business_type: 'Agrovet & Farm',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'test-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(opts.uid, statePayload, nowIso);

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
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Agrovet & Farm', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Store', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function apiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  idemKey?: string | null,
  staff?: { staffId: string; staffRole: string }
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (idemKey !== null) {
      headers['Idempotency-Key'] = idemKey || `idem_${crypto.randomUUID()}`;
    }
  }
  if (staff) {
    headers['x-staff-id'] = staff.staffId;
    headers['x-staff-role'] = staff.staffRole;
    await signStaffHeaders(env, headers);
  }
  const res = await workerApp.fetch(
    new Request(`https://maze.local${pathname}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    }),
    env
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

test('E2E Agrovet & Farm ERP: empty registration fields, batch expiry, traceability, recalls blocking sales, harvest credit, planting demand & tenancy', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const tokenA = 'tok_agro_a';
  const tokenB = 'tok_agro_b';
  seedAgrovetTenant(sqlite, { uid: 'biz_ag_a', username: 'molo_agro', token: tokenA });
  seedAgrovetTenant(sqlite, { uid: 'biz_ag_b', username: 'eld_farm', token: tokenB });

  // 1. Bootstrap starts with NEEDS_VERIFICATION rules and zero invented regulatory products
  const boot = await apiCall(env, tokenA, 'GET', '/api/v2/agrovet/bootstrap');
  assert.equal(boot.status, 200);
  const policy = boot.data.resolved_policy as {
    has_unverified_rules: boolean;
    has_unverified_tax_rules: boolean;
  };
  assert.equal(policy.has_unverified_rules, true);
  assert.equal(policy.has_unverified_tax_rules, true);
  assert.equal((boot.data.products as unknown[]).length, 0);

  // 2. Write without Idempotency-Key returns 400
  const missingIdem = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/agrovet/products',
    { product_name: 'Maize Seed', category: 'SEED' },
    null
  );
  assert.equal(missingIdem.status, 400);

  // 3. Register seed product with empty registration/legality defaults + verify idempotency replay
  const seedKey = 'idem_seed_prod_1';
  const prodRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/agrovet/products',
    {
      product_name: 'Highland Hybrid Maize 2kg',
      category: 'SEED',
      unit_name: '2kg bag',
      storage_condition: 'COOL_DRY_15_25C',
      seed_crop: 'Maize',
      seed_variety: 'H614D',
      seed_maturity_days: 155,
      seed_altitude_zone: 'HIGHLAND',
      seed_germination_pct: 92,
      seed_rate_kg_per_acre_x100: 1000,
      bag_weight_kg_x100: 200,
      preferred_season: 'LONG_RAINS_MAM',
      default_cost_minor: 52000,
      default_price_minor: 68000,
    },
    seedKey
  );
  assert.equal(prodRes.status, 201);
  const seedProd = prodRes.data.product as {
    id: string;
    registration_body: string;
    registration_no: string;
    legality_status: string;
    verification_status: string;
  };
  assert.equal(seedProd.registration_body, '');
  assert.equal(seedProd.registration_no, '');
  assert.equal(seedProd.legality_status, 'UNVERIFIED');
  assert.equal(seedProd.verification_status, 'NEEDS_VERIFICATION');

  // Replay returns identical product without creating duplicate
  const replayRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/agrovet/products',
    { product_name: 'Duplicate', category: 'SEED' },
    seedKey
  );
  assert.equal(replayRes.status, 200);
  assert.equal((replayRes.data.product as { id: string }).id, seedProd.id);

  // Register user-flagged restricted agrochemical product
  const chemRes = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/products', {
    product_name: 'Restricted Crop Spray 500ml',
    category: 'AGROCHEMICAL',
    unit_name: '500ml bottle',
    storage_condition: 'LOCKED_CHEMICAL_STORE',
    restricted_flag: true,
    permit_required: true,
    legality_status: 'RESTRICTED_USER_FLAGGED',
    registration_body: 'User Supplied Body',
    registration_no: 'USR-REG-409',
    verification_status: 'VERIFIED',
    default_cost_minor: 80000,
    default_price_minor: 110000,
  });
  assert.equal(chemRes.status, 201);
  const chemProd = chemRes.data.product as { id: string };

  // 4. Receive batches (Dr 1210 / Cr 1020)
  const batSeedRes = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/batches', {
    product_id: seedProd.id,
    batch_no: 'MZ-2026-B1',
    lot_no: 'LOT-01',
    expiry_date: '2027-06-30',
    storage_condition: 'COOL_DRY_15_25C',
    storage_location: 'Bay A1',
    initial_qty: 20,
    unit_cost_minor: 52000,
    unit_price_minor: 68000,
    payment_method: 'mpesa',
  });
  assert.equal(batSeedRes.status, 201);
  const seedBatch = batSeedRes.data.batch as { id: string; batch_no: string };

  const batChemRes = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/batches', {
    product_id: chemProd.id,
    batch_no: 'CHM-2026-09',
    expiry_date: '2027-09-30',
    initial_qty: 10,
    unit_cost_minor: 80000,
    unit_price_minor: 110000,
    payment_method: 'cash',
  });
  assert.equal(batChemRes.status, 201);
  const chemBatch = batChemRes.data.batch as { id: string };

  // 5. Register farmer customer tied to seasonal harvest date
  const farmerRes = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/farmers', {
    full_name: 'Mary Wanjiku',
    phone: '0712000111',
    national_id_or_ref: '28114455',
    ward_location: 'Molo North',
    farm_size_acres_x100: 600,
    primary_crops: 'Maize',
    preferred_season: 'LONG_RAINS_MAM',
    expected_harvest_date: '2026-08-20',
    credit_limit_minor: 2_000_000,
  });
  assert.equal(farmerRes.status, 201);
  const farmer = farmerRes.data.farmer as { id: string };

  // 6. Restricted product sale without buyer ID or permit note fails (400)
  const blockedChemSale = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/sales', {
    batch_id: chemBatch.id,
    qty: 1,
    payment_method: 'cash',
    customer_name: 'Walk-in Buyer',
    sale_date: '2026-03-10',
  });
  assert.equal(blockedChemSale.status, 400);
  assert.equal(
    (blockedChemSale.data.error as { code: string }).code,
    'RESTRICTED_PERMIT_NOTE_REQUIRED'
  );

  // Restricted sale succeeds with permit note
  const okChemSale = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/sales', {
    batch_id: chemBatch.id,
    qty: 2,
    payment_method: 'mpesa',
    customer_name: 'Peter Kamau',
    customer_phone: '0722111333',
    permit_ref_note: 'Licensed sprayer ID 9044',
    sale_date: '2026-03-10',
  });
  assert.equal(okChemSale.status, 201);

  // 7. Record traceable batch-to-customer sales on seedBatch (one walk-in cash, one farmer seasonal credit)
  const seedCashSale = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/sales', {
    batch_id: seedBatch.id,
    qty: 3,
    payment_method: 'mpesa',
    customer_name: 'Grace Njeri',
    customer_phone: '0733999000',
    sale_date: '2026-03-11',
  });
  assert.equal(seedCashSale.status, 201);

  const seedCreditSale = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/sales', {
    batch_id: seedBatch.id,
    qty: 4,
    payment_method: 'seasonal_credit',
    farmer_id: farmer.id,
    sale_date: '2026-03-12',
    expected_harvest_date: '2026-08-20',
  });
  assert.equal(seedCreditSale.status, 201);
  const seasonalCredit = seedCreditSale.data.seasonal_credit as {
    id: string;
    balance_minor: number;
    expected_harvest_date: string;
  };
  assert.equal(seasonalCredit.balance_minor, 4 * 68000);
  assert.equal(seasonalCredit.expected_harvest_date, '2026-08-20');

  // 8. Initiate recall on seedBatch -> blocks subsequent sales & generates affected customer list
  const recallRes = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/recalls', {
    batch_id: seedBatch.id,
    recall_source: 'SUPPLIER_NOTICE',
    recall_reason: 'Low germination lab alert on lot MZ-2026-B1',
  });
  assert.equal(recallRes.status, 201);
  assert.equal(recallRes.data.batch_status, 'RECALLED');
  const recall = recallRes.data.recall as {
    id: string;
    affected_customers_count: number;
    affected_qty: number;
  };
  const affectedNotifs = recallRes.data.affected_notifications as Array<{
    id: string;
    customer_name: string;
    qty_bought: number;
  }>;
  assert.equal(recall.affected_customers_count, 2);
  assert.equal(recall.affected_qty, 7);
  assert.equal(affectedNotifs.length, 2);

  // Subsequent sale attempt on recalled batch MUST be blocked (409 BATCH_RECALLED)
  const blockedRecalledSale = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/sales', {
    batch_id: seedBatch.id,
    qty: 1,
    payment_method: 'cash',
    customer_name: 'Late Buyer',
  });
  assert.equal(blockedRecalledSale.status, 409);
  assert.equal(
    (blockedRecalledSale.data.error as { code: string }).code,
    'BATCH_RECALLED'
  );

  // Process customer recall return & refund for Grace Njeri
  const graceNotif = affectedNotifs.find((n) => n.customer_name === 'Grace Njeri');
  assert.ok(graceNotif);
  const returnRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/agrovet/recalls/${recall.id}/notifications/${graceNotif.id}`,
    {
      status: 'RETURNED_REPLACED',
      returned_qty: 3,
      refund_minor: 3 * 68000,
      refund_method: 'mpesa',
      refund_date: '2026-03-14',
    }
  );
  assert.equal(returnRes.status, 200);
  assert.ok(returnRes.data.return_journal_id);

  // 9. Evaluate seasonal harvest credit & record full repayment
  const evalRes = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/credits/evaluate', {
    as_of_date: '2026-08-18',
  });
  assert.equal(evalRes.status, 200);
  assert.equal(evalRes.data.updated_count, 1);

  const repayRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/agrovet/credits/${seasonalCredit.id}/repay`,
    {
      amount_minor: seasonalCredit.balance_minor,
      payment_method: 'mpesa',
      payment_date: '2026-08-21',
      payment_reference: 'MPE88219K',
    }
  );
  assert.equal(repayRes.status, 201);
  assert.equal(repayRes.data.credit_balance_minor, 0);
  assert.equal(repayRes.data.credit_status, 'SETTLED');

  // 10. Write off remaining recalled seed batch stock (5105 DR / 1210 CR)
  const woRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/agrovet/batches/${seedBatch.id}/writeoff`,
    {
      qty: 13,
      reason_code: 'RECALLED_DISPOSAL',
      writeoff_date: '2026-03-15',
    }
  );
  assert.equal(woRes.status, 201);
  assert.equal(woRes.data.new_remaining_qty, 0);
  assert.equal(woRes.data.next_status, 'RECALLED');

  // 11. Save seasonal planting plan & verify seasonal demand matrix on bootstrap
  const planRes = await apiCall(env, tokenA, 'POST', '/api/v2/agrovet/planting-plans', {
    season_window: 'LONG_RAINS_MAM',
    crop_name: 'Maize',
    target_acres_x100: 1000,
    product_id: seedProd.id,
    planned_qty: 50,
  });
  assert.equal(planRes.status, 201);

  const finalBoot = await apiCall(env, tokenA, 'GET', '/api/v2/agrovet/bootstrap');
  assert.equal(finalBoot.status, 200);
  const demand = finalBoot.data.seasonal_demand as Array<{
    product_id: string;
    explicit_planned_qty: number;
    farmer_acreage_demand_qty: number;
    restock_shortfall_qty: number;
  }>;
  const seedDemand = demand.find((d) => d.product_id === seedProd.id);
  assert.ok(seedDemand);
  assert.equal(seedDemand.explicit_planned_qty, 50);
  assert.equal(seedDemand.farmer_acreage_demand_qty, 30);
  assert.ok(seedDemand.restock_shortfall_qty > 0);

  // 12. Verify all posted journals are balanced (debit_minor === credit_minor)
  const imbalanced = sqlite
    .prepare(
      `SELECT je.id, SUM(jl.debit_minor) AS deb, SUM(jl.credit_minor) AS crd
       FROM journal_entries je
       JOIN journal_lines jl ON jl.journal_id = je.id
       WHERE je.business_id = ?
       GROUP BY je.id
       HAVING deb != crd`
    )
    .all('biz_ag_a');
  assert.equal(imbalanced.length, 0);

  // 13. Cross-tenant isolation: Tenant B cannot query or mutate Tenant A's data
  const crossBoot = await apiCall(
    env,
    tokenB,
    'GET',
    '/api/v2/agrovet/bootstrap?business_id=biz_ag_a'
  );
  assert.equal(crossBoot.status, 403);

  const crossSale = await apiCall(env, tokenB, 'POST', '/api/v2/agrovet/sales', {
    batch_id: chemBatch.id,
    qty: 1,
    payment_method: 'cash',
    customer_name: 'Intruder',
  });
  assert.equal(crossSale.status, 404);
});


test('Agrovet resource authorization isolates branch-owned records, references, policies and replay keys', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const token = 'tok_agro_branch_authz';
  const businessId = 'biz_agro_branch_authz';
  const staffId = 'staff_agro_branch_main';
  const staff = { staffId, staffRole: 'manager' };

  try {
    seedAgrovetTenant(sqlite, { uid: businessId, username: 'agro_branch_owner', token });

    const nowIso = new Date().toISOString();
    sqlite.prepare(
      `INSERT INTO branches (id, business_id, legal_entity_id, code, name, active, is_system, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`
    ).run('branch_b', businessId, `ent_${businessId}`, 'BR-B', 'Branch B', nowIso, nowIso);

    const userRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get(businessId) as { vendor_profile: string };
    const vendorProfile = JSON.parse(userRow.vendor_profile) as Record<string, unknown>;
    vendorProfile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?').run(JSON.stringify(vendorProfile), businessId);

    seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
    sqlite.prepare(
      `UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main'
       WHERE business_id = ? AND staff_id = ?`
    ).run(businessId, staffId);

    const managerBootstrapDenied = await apiCall(
      env, token, 'GET', '/api/v2/agrovet/bootstrap?branch_id=branch_b', undefined, null, staff
    );
    assert.equal(managerBootstrapDenied.status, 403);

    const mainBoot = await apiCall(env, token, 'GET', '/api/v2/agrovet/bootstrap?branch_id=main');
    assert.equal(mainBoot.status, 200);

    const today = new Date().toISOString().slice(0, 10);
    const datePlus = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const harvestDate = datePlus(30);
    const expiryDate = datePlus(365);
    const evaluationDate = datePlus(90);

    const productMainRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/products', {
      branch_id: 'main', product_name: 'Main Maize Seed', category: 'SEED',
      default_cost_minor: 1000, default_price_minor: 2000,
    }, 'agro-branch-product-shared');
    const productBRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/products', {
      branch_id: 'branch_b', product_name: 'Branch B Maize Seed', category: 'SEED',
      default_cost_minor: 1000, default_price_minor: 2000,
    }, 'agro-branch-product-shared');
    assert.equal(productMainRes.status, 201);
    assert.equal(productBRes.status, 201);
    const productMainId = (productMainRes.data.product as { id: string }).id;
    const productBId = (productBRes.data.product as { id: string }).id;

    const managerProductCreateDenied = await apiCall(env, token, 'POST', '/api/v2/agrovet/products', {
      branch_id: 'branch_b', product_name: 'Unauthorized Product', category: 'SEED',
    }, 'manager-product-create', staff);
    assert.equal(managerProductCreateDenied.status, 403);

    const managerProductMoveDenied = await apiCall(env, token, 'POST', '/api/v2/agrovet/products', {
      branch_id: 'main', id: productBId, product_name: 'Moved Product', category: 'SEED',
    }, 'manager-product-move', staff);
    assert.equal(managerProductMoveDenied.status, 404);
    const ownerProductMoveDenied = await apiCall(env, token, 'POST', '/api/v2/agrovet/products', {
      branch_id: 'main', id: productBId, product_name: 'Moved Product', category: 'SEED',
    }, 'owner-product-move');
    assert.equal(ownerProductMoveDenied.status, 409);

    const batchMainRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/batches', {
      branch_id: 'main', product_id: productMainId, batch_no: 'AUTH-MAIN-01',
      expiry_date: expiryDate, initial_qty: 10, unit_cost_minor: 1000,
      unit_price_minor: 2000, payment_method: 'cash',
    }, 'agro-branch-batch-shared');
    const batchBRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/batches', {
      branch_id: 'branch_b', product_id: productBId, batch_no: 'AUTH-BR-B-01',
      expiry_date: expiryDate, initial_qty: 10, unit_cost_minor: 1000,
      unit_price_minor: 2000, payment_method: 'cash',
    }, 'agro-branch-batch-shared');
    assert.equal(batchMainRes.status, 201);
    assert.equal(batchBRes.status, 201);
    const batchMainId = (batchMainRes.data.batch as { id: string }).id;
    const batchBId = (batchBRes.data.batch as { id: string }).id;

    const crossBranchBatchCreate = await apiCall(env, token, 'POST', '/api/v2/agrovet/batches', {
      branch_id: 'main', product_id: productBId, batch_no: 'CROSS-BRANCH',
      expiry_date: expiryDate, initial_qty: 5, unit_cost_minor: 1000,
      unit_price_minor: 2000, payment_method: 'cash',
    }, 'cross-branch-batch-create');
    assert.equal(crossBranchBatchCreate.status, 409);

    const foreignBatchStatusStaff = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/batches/${batchBId}/status`,
      { branch_id: 'main', status: 'QUARANTINED' }, 'foreign-batch-status-staff', staff
    );
    assert.equal(foreignBatchStatusStaff.status, 404);
    const foreignBatchStatusOwner = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/batches/${batchBId}/status`,
      { branch_id: 'main', status: 'QUARANTINED' }, 'foreign-batch-status-owner'
    );
    assert.equal(foreignBatchStatusOwner.status, 409);
    const quarantineB = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/batches/${batchBId}/status`,
      { branch_id: 'branch_b', status: 'QUARANTINED' }, 'branch-b-quarantine'
    );
    assert.equal(quarantineB.status, 200);
    const reactivateB = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/batches/${batchBId}/status`,
      { branch_id: 'branch_b', status: 'ACTIVE' }, 'branch-b-reactivate'
    );
    assert.equal(reactivateB.status, 200);

    const farmerMainRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/farmers', {
      branch_id: 'main', full_name: 'Main Branch Farmer', phone: '0700000001',
      national_id_or_ref: 'AG-MAIN-01', ward_location: 'Main Ward', farm_size_acres_x100: 100,
      primary_crops: 'Maize', preferred_season: 'LONG_RAINS_MAM',
      credit_limit_minor: 1_000_000, expected_harvest_date: harvestDate,
    }, 'agro-branch-farmer-shared');
    const farmerBRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/farmers', {
      branch_id: 'branch_b', full_name: 'Branch B Farmer', phone: '0700000002',
      national_id_or_ref: 'AG-B-01', ward_location: 'Branch B Ward', farm_size_acres_x100: 100,
      primary_crops: 'Maize', preferred_season: 'LONG_RAINS_MAM',
      credit_limit_minor: 1_000_000, expected_harvest_date: harvestDate,
    }, 'agro-branch-farmer-shared');
    assert.equal(farmerMainRes.status, 201);
    assert.equal(farmerBRes.status, 201);
    const farmerMainId = (farmerMainRes.data.farmer as { id: string }).id;
    const farmerBId = (farmerBRes.data.farmer as { id: string }).id;

    const managerFarmerMoveDenied = await apiCall(env, token, 'POST', '/api/v2/agrovet/farmers', {
      branch_id: 'main', id: farmerBId, full_name: 'Moved Farmer',
    }, 'manager-farmer-move', staff);
    assert.equal(managerFarmerMoveDenied.status, 404);
    const ownerFarmerMoveDenied = await apiCall(env, token, 'POST', '/api/v2/agrovet/farmers', {
      branch_id: 'main', id: farmerBId, full_name: 'Moved Farmer',
    }, 'owner-farmer-move');
    assert.equal(ownerFarmerMoveDenied.status, 409);

    const saleMainRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/sales', {
      branch_id: 'main', batch_id: batchMainId, qty: 1, payment_method: 'seasonal_credit',
      farmer_id: farmerMainId, sale_date: today, expected_harvest_date: harvestDate,
    }, 'agro-branch-sale-shared');
    const saleBRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/sales', {
      branch_id: 'branch_b', batch_id: batchBId, qty: 1, payment_method: 'seasonal_credit',
      farmer_id: farmerBId, sale_date: today, expected_harvest_date: harvestDate,
    }, 'agro-branch-sale-shared');
    assert.equal(saleMainRes.status, 201);
    assert.equal(saleBRes.status, 201);
    const creditMain = saleMainRes.data.seasonal_credit as { id: string; balance_minor: number; status: string };
    const creditB = saleBRes.data.seasonal_credit as { id: string; balance_minor: number; status: string };

    const managerCrossSale = await apiCall(env, token, 'POST', '/api/v2/agrovet/sales', {
      branch_id: 'main', batch_id: batchBId, qty: 1, payment_method: 'cash',
      customer_name: 'Cross Branch Buyer', sale_date: today,
    }, 'manager-cross-sale', staff);
    assert.equal(managerCrossSale.status, 404);
    const ownerCrossSale = await apiCall(env, token, 'POST', '/api/v2/agrovet/sales', {
      branch_id: 'main', batch_id: batchBId, qty: 1, payment_method: 'cash',
      customer_name: 'Cross Branch Buyer', sale_date: today,
    }, 'owner-cross-sale');
    assert.equal(ownerCrossSale.status, 409);

    const recallMainRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/recalls', {
      branch_id: 'main', batch_id: batchMainId, recall_source: 'SUPPLIER_NOTICE',
      recall_reason: 'Main branch traceability test',
    }, 'agro-branch-recall-shared');
    const recallBRes = await apiCall(env, token, 'POST', '/api/v2/agrovet/recalls', {
      branch_id: 'branch_b', batch_id: batchBId, recall_source: 'SUPPLIER_NOTICE',
      recall_reason: 'Branch B traceability test',
    }, 'agro-branch-recall-shared');
    assert.equal(recallMainRes.status, 201);
    assert.equal(recallBRes.status, 201);
    const recallB = recallBRes.data.recall as { id: string };
    const notifB = (recallBRes.data.affected_notifications as Array<{ id: string }>)[0];
    assert.ok(notifB);

    const managerCrossRecall = await apiCall(env, token, 'POST', '/api/v2/agrovet/recalls', {
      branch_id: 'main', batch_id: batchBId, recall_source: 'SUPPLIER_NOTICE',
      recall_reason: 'Unauthorized cross-branch recall',
    }, 'manager-cross-recall', staff);
    assert.equal(managerCrossRecall.status, 404);
    const ownerCrossRecall = await apiCall(env, token, 'POST', '/api/v2/agrovet/recalls', {
      branch_id: 'main', batch_id: batchBId, recall_source: 'SUPPLIER_NOTICE',
      recall_reason: 'Unauthorized cross-branch recall',
    }, 'owner-cross-recall');
    assert.equal(ownerCrossRecall.status, 409);

    const managerCrossNotification = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/recalls/${recallB.id}/notifications/${notifB.id}`,
      { branch_id: 'main', status: 'CONTACTED' }, 'manager-cross-notification', staff
    );
    assert.equal(managerCrossNotification.status, 404);
    const ownerCrossNotification = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/recalls/${recallB.id}/notifications/${notifB.id}`,
      { branch_id: 'main', status: 'CONTACTED' }, 'owner-cross-notification'
    );
    assert.equal(ownerCrossNotification.status, 409);
    const contactedB = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/recalls/${recallB.id}/notifications/${notifB.id}`,
      { branch_id: 'branch_b', status: 'CONTACTED' }, 'branch-b-contacted'
    );
    assert.equal(contactedB.status, 200);

    const managerCrossWriteoff = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/batches/${batchBId}/writeoff`,
      { branch_id: 'main', qty: 1, reason_code: 'RECALLED_DISPOSAL', writeoff_date: today },
      'manager-cross-writeoff', staff
    );
    assert.equal(managerCrossWriteoff.status, 404);
    const ownerCrossWriteoff = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/batches/${batchBId}/writeoff`,
      { branch_id: 'main', qty: 1, reason_code: 'RECALLED_DISPOSAL', writeoff_date: today },
      'owner-cross-writeoff'
    );
    assert.equal(ownerCrossWriteoff.status, 409);
    const writeoffB = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/batches/${batchBId}/writeoff`,
      { branch_id: 'branch_b', qty: 1, reason_code: 'RECALLED_DISPOSAL', writeoff_date: today },
      'branch-b-writeoff'
    );
    assert.equal(writeoffB.status, 201);

    const managerEvaluateBranchB = await apiCall(
      env, token, 'POST', '/api/v2/agrovet/credits/evaluate',
      { branch_id: 'branch_b', as_of_date: evaluationDate }, 'manager-evaluate-b', staff
    );
    assert.equal(managerEvaluateBranchB.status, 403);
    const evaluateMain = await apiCall(
      env, token, 'POST', '/api/v2/agrovet/credits/evaluate',
      { branch_id: 'main', as_of_date: evaluationDate }, 'agro-branch-evaluate-shared', staff
    );
    assert.equal(evaluateMain.status, 200);
    const creditBAfterMain = sqlite.prepare(
      'SELECT status FROM agrovet_seasonal_credits WHERE business_id = ? AND branch_id = ? AND id = ?'
    ).get(businessId, 'branch_b', creditB.id) as { status: string };
    assert.equal(creditBAfterMain.status, 'ACTIVE');
    const evaluateB = await apiCall(
      env, token, 'POST', '/api/v2/agrovet/credits/evaluate',
      { branch_id: 'branch_b', as_of_date: evaluationDate }, 'agro-branch-evaluate-shared'
    );
    assert.equal(evaluateB.status, 200);
    const creditBAfterEval = sqlite.prepare(
      'SELECT status FROM agrovet_seasonal_credits WHERE business_id = ? AND branch_id = ? AND id = ?'
    ).get(businessId, 'branch_b', creditB.id) as { status: string };
    assert.equal(creditBAfterEval.status, 'OVERDUE');

    const managerRepayB = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/credits/${creditB.id}/repay`,
      { branch_id: 'main', amount_minor: creditB.balance_minor, payment_method: 'mpesa', payment_date: evaluationDate },
      'manager-repay-b', staff
    );
    assert.equal(managerRepayB.status, 404);
    const ownerRepayWrongBranch = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/credits/${creditB.id}/repay`,
      { branch_id: 'main', amount_minor: creditB.balance_minor, payment_method: 'mpesa', payment_date: evaluationDate },
      'owner-repay-b-wrong-branch'
    );
    assert.equal(ownerRepayWrongBranch.status, 409);
    const repayB = await apiCall(
      env, token, 'POST', `/api/v2/agrovet/credits/${creditB.id}/repay`,
      { branch_id: 'branch_b', amount_minor: creditB.balance_minor, payment_method: 'mpesa', payment_date: evaluationDate },
      'branch-b-repay'
    );
    assert.equal(repayB.status, 201);
    assert.equal(repayB.data.credit_status, 'SETTLED');

    const managerPlantingB = await apiCall(env, token, 'POST', '/api/v2/agrovet/planting-plans', {
      branch_id: 'main', season_window: 'LONG_RAINS_MAM', crop_name: 'Maize',
      target_acres_x100: 100, product_id: productBId, planned_qty: 4,
    }, 'manager-planting-b', staff);
    assert.equal(managerPlantingB.status, 404);
    const ownerPlantingWrongBranch = await apiCall(env, token, 'POST', '/api/v2/agrovet/planting-plans', {
      branch_id: 'main', season_window: 'LONG_RAINS_MAM', crop_name: 'Maize',
      target_acres_x100: 100, product_id: productBId, planned_qty: 4,
    }, 'owner-planting-b-wrong-branch');
    assert.equal(ownerPlantingWrongBranch.status, 409);
    const plantingB = await apiCall(env, token, 'POST', '/api/v2/agrovet/planting-plans', {
      branch_id: 'branch_b', season_window: 'LONG_RAINS_MAM', crop_name: 'Maize',
      target_acres_x100: 100, product_id: productBId, planned_qty: 4,
    }, 'agro-branch-plan-shared');
    assert.equal(plantingB.status, 201);
    const plantingMain = await apiCall(env, token, 'POST', '/api/v2/agrovet/planting-plans', {
      branch_id: 'main', season_window: 'LONG_RAINS_MAM', crop_name: 'Maize',
      target_acres_x100: 100, product_id: productMainId, planned_qty: 3,
    }, 'agro-branch-plan-shared');
    assert.equal(plantingMain.status, 201);

    const policyMain = await apiCall(env, token, 'POST', '/api/v2/agrovet/policies', {
      branch_id: 'main', id: 'agpol_authz_main', rule_key: 'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      value_int: 60, effective_from: today, verification_status: 'VERIFIED',
    }, 'agro-branch-policy-shared');
    const policyB = await apiCall(env, token, 'POST', '/api/v2/agrovet/policies', {
      branch_id: 'branch_b', id: 'agpol_authz_branch_b', rule_key: 'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      value_int: 45, effective_from: today, verification_status: 'VERIFIED',
    }, 'agro-branch-policy-shared');
    assert.equal(policyMain.status, 201);
    assert.equal(policyB.status, 201);

    const managerPolicyCreateDenied = await apiCall(env, token, 'POST', '/api/v2/agrovet/policies', {
      branch_id: 'branch_b', rule_key: 'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      value_int: 30, effective_from: today, verification_status: 'VERIFIED',
    }, 'manager-policy-create-b', staff);
    assert.equal(managerPolicyCreateDenied.status, 403);
    const managerPolicyMoveDenied = await apiCall(env, token, 'POST', '/api/v2/agrovet/policies', {
      branch_id: 'main', id: 'agpol_authz_branch_b', rule_key: 'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      value_int: 30, effective_from: today, verification_status: 'VERIFIED',
    }, 'manager-policy-move-b', staff);
    assert.equal(managerPolicyMoveDenied.status, 404);
    const ownerPolicyMoveDenied = await apiCall(env, token, 'POST', '/api/v2/agrovet/policies', {
      branch_id: 'main', id: 'agpol_authz_branch_b', rule_key: 'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      value_int: 30, effective_from: today, verification_status: 'VERIFIED',
    }, 'owner-policy-move-b');
    assert.equal(ownerPolicyMoveDenied.status, 409);

    const mainBootstrap = await apiCall(env, token, 'GET', '/api/v2/agrovet/bootstrap?branch_id=main');
    const branchBBootstrap = await apiCall(env, token, 'GET', '/api/v2/agrovet/bootstrap?branch_id=branch_b');
    assert.equal(mainBootstrap.status, 200);
    assert.equal(branchBBootstrap.status, 200);
    const mainProducts = mainBootstrap.data.products as Array<{ id: string }>;
    const branchBProducts = branchBBootstrap.data.products as Array<{ id: string }>;
    assert.deepEqual(mainProducts.map((x) => x.id), [productMainId]);
    assert.deepEqual(branchBProducts.map((x) => x.id), [productBId]);
    const mainSales = mainBootstrap.data.sales as Array<{ id: string }>;
    const branchBSales = branchBBootstrap.data.sales as Array<{ id: string }>;
    assert.equal(mainSales.length, 1);
    assert.equal(branchBSales.length, 1);
    const branchBPolicies = branchBBootstrap.data.policies as Array<{ id: string }>;
    assert.ok(branchBPolicies.some((p) => p.id === 'agpol_authz_branch_b'));
    assert.ok(branchBPolicies.some((p) => p.id === 'agpol_authz_main'));
    assert.ok((mainBootstrap.data.policies as Array<{ id: string }>).some((p) => p.id === 'agpol_authz_main'));
    assert.ok(!(mainBootstrap.data.policies as Array<{ id: string }>).some((p) => p.id === 'agpol_authz_branch_b'));
    const resolvedMain = mainBootstrap.data.resolved_policy as { agrovet_near_expiry_alert_days: number };
    const resolvedBranchB = branchBBootstrap.data.resolved_policy as { agrovet_near_expiry_alert_days: number };
    assert.equal(resolvedMain.agrovet_near_expiry_alert_days, 60);
    assert.equal(resolvedBranchB.agrovet_near_expiry_alert_days, 45);

    const mainCreditStatus = sqlite.prepare(
      'SELECT status FROM agrovet_seasonal_credits WHERE business_id = ? AND branch_id = ? AND id = ?'
    ).get(businessId, 'main', creditMain.id) as { status: string };
    assert.equal(mainCreditStatus.status, 'OVERDUE');
    assert.equal(creditBAfterEval.status, 'OVERDUE');
  } finally {
    sqlite.close();
  }
});
