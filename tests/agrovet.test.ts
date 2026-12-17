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
