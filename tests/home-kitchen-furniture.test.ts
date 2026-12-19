import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const queryLog: string[] = [];
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      queryLog.push(sql);
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      queryLog.push(sql);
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
      for (const statement of statements) queryLog.push(statement.sql);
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
    getQueryLog() {
      return [...queryLog];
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

function seedTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; businessType: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Studio`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: opts.businessType,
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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, opts.businessType, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Showroom', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);

  const seedSkus = [
    { id: `${opts.uid}_sku_pot24`, code: 'KT-POT24', name: '24cm Granite Casserole', cat: 'Kitchen', unit: 'piece', cost: 280_000, sell: 460_000, qty: 10 },
    { id: `${opts.uid}_sku_lid24`, code: 'KT-LID24', name: '24cm Glass Lid', cat: 'Kitchen', unit: 'piece', cost: 85_000, sell: 160_000, qty: 6 },
    { id: `${opts.uid}_sku_mvule`, code: 'FR-MVL', name: 'Seasoned Mvule Plank', cat: 'Furniture', unit: 'plank', cost: 450_000, sell: 700_000, qty: 30 },
  ];
  for (const s of seedSkus) {
    sqlite
      .prepare(
        `INSERT INTO vendor_skus (
          business_id, id, branch_id, sku_code, name, category, unit,
          cost_price_minor, sell_price_minor, updated_at
        ) VALUES (?, ?, 'main', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(opts.uid, s.id, s.code, s.name, s.cat, s.unit, s.cost, s.sell, nowIso);

    sqlite
      .prepare(
        `INSERT INTO vendor_stock_levels (
          business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, updated_at
        ) VALUES (?, ?, 'main', 'default', ?, ?, ?)`
      )
      .run(opts.uid, s.id, s.qty, s.qty, nowIso);
  }
}

async function apiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  idemKey?: string
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = idemKey || `idem_${crypto.randomUUID()}`;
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

test('E2E Home & Linen, Kitchen & Furniture flows: rolls/offcuts, kitchen sets/breakage, furniture BOM/WIP/warranty, reports & tenancy', async () => {
  const { sqlite, db, env } = createMigratedTestEnv();
  const tokenA = 'tok_hlkf_tenant_a';
  const tokenB = 'tok_hlkf_tenant_b';
  seedTenant(sqlite, { uid: 'biz_hlkf_a', username: 'nyumba_living', token: tokenA, businessType: 'Furniture' });
  seedTenant(sqlite, { uid: 'biz_hlkf_b', username: 'other_decor', token: tokenB, businessType: 'Home Accessories' });
  const profileRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
    .get('biz_hlkf_a') as { vendor_profile: string };
  const profile = JSON.parse(profileRow.vendor_profile) as Record<string, unknown>;
  profile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
    .run(JSON.stringify(profile), 'biz_hlkf_a');
  const branchNow = new Date().toISOString();
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'branch_b', ?, 'B', 'Branch B Home & Kitchen', 0, 1, ?, ?)`)
    .run('biz_hlkf_a', 'ent_biz_hlkf_a', branchNow, branchNow);
  for (const skuId of ['biz_hlkf_a_sku_pot24', 'biz_hlkf_a_sku_lid24', 'biz_hlkf_a_sku_mvule']) {
    sqlite.prepare(`INSERT INTO vendor_stock_levels (
      business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, updated_at
    ) VALUES (?, ?, 'branch_b', 'default', 20, 20, ?)`)
      .run('biz_hlkf_a', skuId, branchNow);
  }

  // 1. Bootstrap seeds NEEDS_VERIFICATION policies; verify updating a policy works
  const boot1 = await apiCall(env, tokenA, 'GET', '/api/v2/home-kitchen-furniture/bootstrap');
  assert.equal(boot1.status, 200);
  const policies = boot1.data.policies as Array<{ rule_key: string; verification_status: string }>;
  assert.ok(policies.length >= 8);
  assert.ok(policies.every((p) => p.verification_status === 'NEEDS_VERIFICATION'));

  const polSave = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/policies', {
    rule_key: 'FURNITURE_WARRANTY_RESERVE_BPS',
    value_int: 200,
    unit: 'bps',
    effective_from: '2026-01-01',
    verification_status: 'VERIFIED',
    notes: '2% structural warranty reserve verified by management',
  });
  assert.equal(polSave.status, 201);

  // 2. Home & Linen: Create roll, cut with reusable offcut + counter sale GL, create bedding set, create & complete custom curtain order
  const rollRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/home-kitchen-furniture/rolls',
    {
      roll_code: 'ROLL-LIN-01',
      item_name: 'Ivory Jacquard Blackout',
      fabric_type: 'Blackout Linen',
      sell_mode: 'BOTH',
      width_cm: 150,
      initial_length_cm: 2000,
      cost_per_metre_minor: 90_000,
      sell_price_per_metre_minor: 180_000,
      sell_price_per_roll_minor: 3_200_000,
    },
    'idem_roll_create_1'
  );
  assert.equal(rollRes.status, 201);
  const roll = rollRes.data.roll as { id: string };

  // Idempotency replay on roll creation returns cached result without creating duplicate
  const rollReplay = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/home-kitchen-furniture/rolls',
    {
      roll_code: 'ROLL-LIN-01',
      item_name: 'Ivory Jacquard Blackout',
      fabric_type: 'Blackout Linen',
      sell_mode: 'BOTH',
      width_cm: 150,
      initial_length_cm: 2000,
      cost_per_metre_minor: 90_000,
      sell_price_per_metre_minor: 180_000,
    },
    'idem_roll_create_1'
  );
  assert.equal(rollReplay.status, 200);
  assert.equal((rollReplay.data.roll as { id: string }).id, roll.id);

  const cutRes = await apiCall(env, tokenA, 'POST', `/api/v2/home-kitchen-furniture/rolls/${roll.id}/cut`, {
    cut_length_cm: 800,
    scrap_cm: 25,
    create_offcut_roll: true,
    offcut_length_cm: 120,
    record_counter_sale: true,
    payment_method: 'mpesa',
  });
  assert.equal(cutRes.status, 201);
  assert.ok(cutRes.data.offcut_roll);
  assert.equal((cutRes.data.offcut_roll as { status: string; remaining_length_cm: number }).status, 'OFFCUT');
  assert.equal((cutRes.data.offcut_roll as { remaining_length_cm: number }).remaining_length_cm, 120);
  assert.ok(cutRes.data.journal_id);

  const bedRes = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/bedding-sets', {
    name: 'Sultan Hotel Duvet Set',
    bed_size: '6x6 King',
    dimensions_label: '180 x 190 cm',
    material: '100% Egyptian Cotton',
    thread_count: 350,
    gsm: 140,
    pieces_count: 6,
    pieces_breakdown: '1 Duvet Cover, 1 Fitted Sheet, 4 Pillowcases',
    stock_qty: 12,
    cost_minor: 750_000,
    sell_price_minor: 1_350_000,
  });
  assert.equal(bedRes.status, 201);

  const lcoCreate = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/custom-orders', {
    order_category: 'CURTAINS',
    customer_name: 'Wanjiku Mwangi',
    roll_id: roll.id,
    width_cm: 240,
    drop_cm: 260,
    fullness_ratio_bps: 20_000,
    panels_count: 2,
    quoted_total_minor: 2_200_000,
    deposit_paid_minor: 1_000_000,
    payment_method: 'mpesa',
  });
  assert.equal(lcoCreate.status, 201);
  const lco = lcoCreate.data.order as { id: string; deposit_journal_id: string; required_metres_milli: number };
  assert.ok(lco.deposit_journal_id);
  assert.ok(lco.required_metres_milli > 10_000);

  const lcoComplete = await apiCall(env, tokenA, 'POST', `/api/v2/home-kitchen-furniture/custom-orders/${lco.id}/status`, {
    status: 'COMPLETED',
    actual_material_cost_minor: 950_000,
    actual_labour_cost_minor: 250_000,
    final_payment_method: 'bank',
  });
  assert.equal(lcoComplete.status, 200);
  assert.ok((lcoComplete.data.order as { completion_journal_id: string }).completion_journal_id);

  // 3. Kitchen: Create set with real component SKUs, assemble 2 sets, disassemble 1, log breakage supplier claim
  const ksetRes = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/kitchen-sets', {
    name: 'Prestige Granite 4-Piece Set',
    category_tag: 'Cookware Set',
    material: 'Die-Cast Granite',
    heat_compatibility: 'Induction + Gas',
    set_sell_price_minor: 1_100_000,
    components: [
      {
        component_sku_id: 'biz_hlkf_a_sku_pot24',
        component_name: '24cm Granite Casserole',
        qty_per_set: 2,
        unit_cost_minor: 280_000,
        loose_sell_price_minor: 460_000,
      },
      {
        component_sku_id: 'biz_hlkf_a_sku_lid24',
        component_name: '24cm Glass Lid',
        qty_per_set: 2,
        unit_cost_minor: 85_000,
        loose_sell_price_minor: 160_000,
      },
    ],
  });
  assert.equal(ksetRes.status, 201);
  const kset = ksetRes.data.kitchen_set as { id: string; total_component_cost_minor: number };
  assert.equal(kset.total_component_cost_minor, 730_000);

  const assembleReadStart = db.getQueryLog().length;
  const asmRes = await apiCall(env, tokenA, 'POST', `/api/v2/home-kitchen-furniture/kitchen-sets/${kset.id}/assemble`, {
    action: 'ASSEMBLE',
    qty: 2,
  });
  assert.equal(asmRes.status, 200);
  assert.equal(asmRes.data.assembled_stock_qty, 2);
  const assembleReadSql = db.getQueryLog().slice(assembleReadStart);
  assert.equal(
    assembleReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus\\s+WHERE business_id = \\? AND id IN \\(/i.test(sql)).length,
    1,
    'assembly should prefetch component SKU metadata with one set-wise query'
  );
  assert.equal(
    assembleReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus WHERE business_id = \\? AND id = \\? LIMIT 1/i.test(sql)).length,
    0,
    'assembly must not read component SKU metadata once per component'
  );

  const disassembleReadStart = db.getQueryLog().length;
  const disRes = await apiCall(env, tokenA, 'POST', `/api/v2/home-kitchen-furniture/kitchen-sets/${kset.id}/assemble`, {
    action: 'DISASSEMBLE',
    qty: 1,
  });
  assert.equal(disRes.status, 200);
  assert.equal(disRes.data.assembled_stock_qty, 1);
  const disassembleReadSql = db.getQueryLog().slice(disassembleReadStart);
  assert.equal(
    disassembleReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus\\s+WHERE business_id = \\? AND id IN \\(/i.test(sql)).length,
    1,
    'disassembly should prefetch component SKU metadata with one set-wise query'
  );
  assert.equal(
    disassembleReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus WHERE business_id = \\? AND id = \\? LIMIT 1/i.test(sql)).length,
    0,
    'disassembly must not read component SKU metadata once per component'
  );

  const brkRes = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/kitchen-breakage', {
    set_id: kset.id,
    component_sku_id: 'biz_hlkf_a_sku_lid24',
    item_name: '24cm Glass Lid',
    qty_broken: 1,
    reason: 'SUPPLIER_DEFECT',
    resolution_action: 'SUPPLIER_CLAIM',
    unit_cost_minor: 85_000,
  });
  assert.equal(brkRes.status, 201);
  assert.ok((brkRes.data.breakage_log as { journal_id: string }).journal_id);

  // Verify 1140 debit journal posted for supplier claim
  const claimLines = sqlite
    .prepare(
      `SELECT account_code, debit_minor, credit_minor FROM journal_lines WHERE business_id = ? AND account_code = '1140'`
    )
    .all('biz_hlkf_a') as Array<{ account_code: string; debit_minor: number }>;
  assert.ok(claimLines.some((l) => l.debit_minor === 85_000));

  // 4. Furniture: Custom BOM + Production Order + Project + Deposit -> Stage WIP -> Delivery -> Completion + Variance + Warranty
  const furnCreate = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/furniture-orders', {
    customer_name: 'Dr. Otieno',
    customer_phone: '0712345678',
    piece_name: 'L-Shaped Chesterfield Sofa',
    piece_category: 'SOFA',
    dimensions_label: '300 x 210 x 85 cm',
    primary_material: 'Mvule Hardwood Frame',
    finish_option: 'Walnut Stain + Matte Lacquer',
    upholstery_option: 'Emerald Belgian Velvet',
    upholstery_colour: 'Emerald',
    qty: 1,
    quoted_price_minor: 14_000_000,
    installation_fee_minor: 500_000,
    deposit_paid_minor: 6_000_000,
    payment_method: 'bank',
    warranty_months: 24,
    materials: [
      {
        material_sku_id: 'biz_hlkf_a_sku_mvule',
        material_sku_name: 'Seasoned Mvule Plank',
        qty_per_batch_milli: 10_000, // 10 planks
        unit: 'plank',
        std_unit_cost_minor: 450_000, // 4,500,000 std material
      },
    ],
    operations: [
      {
        operation_name: 'Joinery & Upholstery',
        work_centre: 'Workshop Bay 1',
        std_hours_milli: 20_000, // 20 hrs
        labour_rate_minor_per_hr: 100_000, // 2,000,000 std labour
        overhead_bps: 1500, // 300,000 std overhead
      },
    ],
  });
  assert.equal(furnCreate.status, 201);
  const furn = furnCreate.data.furniture_order as {
    id: string;
    bom_id: string;
    production_order_id: string;
    project_id: string;
    deposit_journal_id: string;
  };
  assert.ok(furn.bom_id);
  assert.ok(furn.production_order_id);
  assert.ok(furn.project_id);
  assert.ok(furn.deposit_journal_id);

  // Stage 1: Timber cutting with actual material slightly higher than std (usage variance)
  const stg1 = await apiCall(env, tokenA, 'POST', `/api/v2/home-kitchen-furniture/furniture-orders/${furn.id}/stage`, {
    to_stage: 'TIMBER_CUTTING',
    assigned_staff: 'Fundi Peter',
    hours_milli: 10_000,
    hourly_rate_minor: 100_000,
    labour_cost_minor: 1_000_000,
    overhead_cost_minor: 150_000,
    materials_used: [
      {
        material_sku_id: 'biz_hlkf_a_sku_mvule',
        qty: 12,
        unit_cost_minor: 450_000,
      },
    ],
  });
  assert.equal(stg1.status, 200);
  assert.equal(stg1.data.stage, 'TIMBER_CUTTING');
  assert.ok((stg1.data.wip_added_minor as number) > 5_000_000);

  // Stage 2: Upholstery labour & overhead
  const stg2 = await apiCall(env, tokenA, 'POST', `/api/v2/home-kitchen-furniture/furniture-orders/${furn.id}/stage`, {
    to_stage: 'UPHOLSTERY',
    assigned_staff: 'Upholsterer Grace',
    hours_milli: 12_000,
    hourly_rate_minor: 100_000,
    labour_cost_minor: 1_200_000,
    overhead_cost_minor: 200_000,
  });
  assert.equal(stg2.status, 200);

  // Schedule Delivery & Installation
  const delRes = await apiCall(env, tokenA, 'POST', `/api/v2/home-kitchen-furniture/furniture-orders/${furn.id}/schedule-delivery`, {
    scheduled_delivery_date: '2026-05-02',
    delivery_time_slot: '10:00 - 13:00',
    delivery_address: 'Runda Estate, House 14',
    installer_crew_name: 'Crew Alpha',
    vehicle_reg: 'KDL 908M',
    installation_required: true,
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.data.stage, 'DELIVERY_SCHEDULED');

  // Complete & Install -> closes BOM, posts Variance, closes Project, settles Revenue + 2% Warranty Reserve, creates Warranty Registration
  const cmpRes = await apiCall(env, tokenA, 'POST', `/api/v2/home-kitchen-furniture/furniture-orders/${furn.id}/complete`, {
    installed_date: '2026-05-02',
    pod_signed_by: 'Dr. Otieno',
    final_payment_method: 'mpesa',
  });
  assert.equal(cmpRes.status, 200);
  assert.equal(cmpRes.data.stage, 'INSTALLED_COMPLETED');
  assert.ok(cmpRes.data.warranty_registration_id);
  assert.equal(cmpRes.data.warranty_start_date, '2026-05-02');
  assert.equal(cmpRes.data.warranty_end_date, '2028-05-02');
  assert.ok((cmpRes.data.total_variance_minor as number) > 0);

  // Confirm warranty_registrations row & warranty reserve 2400 GL line exist
  const wRow = sqlite
    .prepare('SELECT id, status, warranty_months FROM warranty_registrations WHERE business_id = ? AND id = ?')
    .get('biz_hlkf_a', String(cmpRes.data.warranty_registration_id)) as { status: string; warranty_months: number } | undefined;
  assert.equal(wRow?.status, 'ACTIVE');
  assert.equal(wRow?.warranty_months, 24);

  const reserveGl = sqlite
    .prepare(`SELECT credit_minor FROM journal_lines WHERE business_id = ? AND account_code = '2400'`)
    .all('biz_hlkf_a') as Array<{ credit_minor: number }>;
  assert.ok(reserveGl.some((l) => l.credit_minor === 290_000)); // 2% of 14.5M

  // 5. Consolidated Profitability & Variance Report
  const repRes = await apiCall(env, tokenA, 'GET', '/api/v2/home-kitchen-furniture/reports');
  assert.equal(repRes.status, 200);
  const report = repRes.data.report as {
    custom_order_profitability: { order_count: number; total_revenue_minor: number };
    manufacturing_variances: { order_count: number; alert_count: number };
    kitchen_sets_summary: { sets_count: number; breakage_incidents_count: number };
    linen_yield_summary: { usable_offcuts_count: number };
  };
  assert.equal(report.custom_order_profitability.order_count, 2);
  assert.equal(report.manufacturing_variances.order_count, 1);
  assert.equal(report.manufacturing_variances.alert_count, 1);
  assert.equal(report.kitchen_sets_summary.sets_count, 1);
  assert.equal(report.kitchen_sets_summary.breakage_incidents_count, 1);
  assert.equal(report.linen_yield_summary.usable_offcuts_count, 1);

  // 5b. Branch B isolation: same raw keys, direct-ID parents, nested rows and reports.
  const mainPolicy = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/policies', {
    id: 'hlkf_policy_main_branch',
    branch_id: 'main',
    rule_key: 'FURNITURE_WARRANTY_RESERVE_BPS',
    value_int: 200,
    unit: 'bps',
    effective_from: '2026-02-01',
    verification_status: 'VERIFIED',
  }, 'idem_hlkf_policy_main_branch');
  assert.equal(mainPolicy.status, 201);
  const branchBPolicyCollision = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/policies', {
    id: 'hlkf_policy_main_branch',
    branch_id: 'branch_b',
    rule_key: 'FURNITURE_WARRANTY_RESERVE_BPS',
    value_int: 500,
    unit: 'bps',
    effective_from: '2026-02-01',
    verification_status: 'VERIFIED',
  }, 'idem_hlkf_policy_branch_collision');
  assert.equal(branchBPolicyCollision.status, 404);
  const branchBPolicy = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/policies', {
    id: 'hlkf_policy_branch_b',
    branch_id: 'branch_b',
    rule_key: 'FURNITURE_WARRANTY_RESERVE_BPS',
    value_int: 250,
    unit: 'bps',
    effective_from: '2026-02-01',
    verification_status: 'VERIFIED',
  }, 'idem_hlkf_policy_branch_b');
  assert.equal(branchBPolicy.status, 201);

  const branchBRollRes = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/rolls', {
    branch_id: 'branch_b',
    roll_code: 'ROLL-BR-01',
    item_name: 'Branch B Cotton Jacquard',
    fabric_type: 'Cotton',
    sell_mode: 'BOTH',
    width_cm: 150,
    initial_length_cm: 1200,
    cost_per_metre_minor: 60000,
    sell_price_per_metre_minor: 120000,
  }, 'idem_hlkf_shared_roll_key');
  assert.equal(branchBRollRes.status, 201);
  const branchBRoll = branchBRollRes.data.roll as { id: string };
  const mainSameRawRoll = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/rolls', {
    branch_id: 'main',
    roll_code: 'ROLL-MAIN-02',
    item_name: 'Main Branch Cotton Jacquard',
    fabric_type: 'Cotton',
    sell_mode: 'BOTH',
    width_cm: 150,
    initial_length_cm: 1200,
    cost_per_metre_minor: 60000,
    sell_price_per_metre_minor: 120000,
  }, 'idem_hlkf_shared_roll_key');
  assert.equal(mainSameRawRoll.status, 201);
  assert.notEqual((mainSameRawRoll.data.roll as { id: string }).id, branchBRoll.id);

  const branchBCut = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/rolls/' + branchBRoll.id + '/cut?branch_id=branch_b',
    { cut_length_cm: 300, scrap_cm: 10, create_offcut_roll: false, record_counter_sale: false },
    'idem_hlkf_branch_b_cut');
  assert.equal(branchBCut.status, 201);
  const foreignRollCut = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/rolls/' + branchBRoll.id + '/cut?branch_id=main',
    { cut_length_cm: 100, create_offcut_roll: false, record_counter_sale: false },
    'idem_hlkf_foreign_roll_cut');
  assert.equal(foreignRollCut.status, 404);

  const branchBLinenOrder = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/custom-orders', {
    branch_id: 'branch_b',
    order_category: 'CURTAINS',
    customer_name: 'Branch B Customer',
    roll_id: branchBRoll.id,
    width_cm: 180,
    drop_cm: 220,
    fullness_ratio_bps: 20000,
    panels_count: 2,
    quoted_total_minor: 900000,
  }, 'idem_hlkf_branch_b_linen_order');
  assert.equal(branchBLinenOrder.status, 201);
  const branchBLinenOrderId = (branchBLinenOrder.data.order as { id: string }).id;
  const foreignRollOrder = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/custom-orders', {
    branch_id: 'main',
    order_category: 'CURTAINS',
    customer_name: 'Invalid Main Customer',
    roll_id: branchBRoll.id,
    width_cm: 100,
    drop_cm: 100,
    quoted_total_minor: 100000,
  }, 'idem_hlkf_foreign_roll_order');
  assert.equal(foreignRollOrder.status, 404);
  const foreignLinenStatus = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/custom-orders/' + branchBLinenOrderId + '/status?branch_id=main',
    { status: 'CUTTING' },
    'idem_hlkf_foreign_linen_status');
  assert.equal(foreignLinenStatus.status, 404);
  const branchBLinenStatus = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/custom-orders/' + branchBLinenOrderId + '/status?branch_id=branch_b',
    { status: 'CUTTING' },
    'idem_hlkf_branch_linen_status');
  assert.equal(branchBLinenStatus.status, 200);

  const branchBBedding = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/bedding-sets', {
    branch_id: 'branch_b',
    set_code: 'BED-BR-01',
    name: 'Branch B Duvet Set',
    bed_size: '6x6 King',
    dimensions_label: '180 x 190 cm',
    material: 'Cotton',
    thread_count: 300,
    gsm: 140,
    pieces_count: 4,
    stock_qty: 5,
    cost_minor: 300000,
    sell_price_minor: 550000,
  }, 'idem_hlkf_branch_b_bedding');
  assert.equal(branchBBedding.status, 201);

  const branchBKitchenSet = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/kitchen-sets', {
    branch_id: 'branch_b',
    set_code: 'KSET-BR-01',
    name: 'Branch B Granite Set',
    category_tag: 'Cookware',
    material: 'Granite',
    heat_compatibility: 'Gas',
    set_sell_price_minor: 900000,
    components: [
      { component_sku_id: 'biz_hlkf_a_sku_pot24', component_name: '24cm Granite Casserole', qty_per_set: 2, unit_cost_minor: 280000 },
      { component_sku_id: 'biz_hlkf_a_sku_lid24', component_name: '24cm Glass Lid', qty_per_set: 2, unit_cost_minor: 85000 },
    ],
  }, 'idem_hlkf_branch_b_kitchen_set');
  assert.equal(branchBKitchenSet.status, 201);
  const branchBKitchenSetId = (branchBKitchenSet.data.kitchen_set as { id: string }).id;
  const foreignKitchenAssembly = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/kitchen-sets/' + branchBKitchenSetId + '/assemble?branch_id=main',
    { action: 'ASSEMBLE', qty: 1 },
    'idem_hlkf_foreign_kitchen_assembly');
  assert.equal(foreignKitchenAssembly.status, 404);
  const branchBAssembly = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/kitchen-sets/' + branchBKitchenSetId + '/assemble?branch_id=branch_b',
    { action: 'ASSEMBLE', qty: 1 },
    'idem_hlkf_branch_b_assembly');
  assert.equal(branchBAssembly.status, 200);
  const foreignKitchenBreakage = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/kitchen-breakage', {
    branch_id: 'main',
    set_id: branchBKitchenSetId,
    component_sku_id: 'biz_hlkf_a_sku_lid24',
    item_name: '24cm Glass Lid',
    qty_broken: 1,
    reason: 'SUPPLIER_DEFECT',
    resolution_action: 'SUPPLIER_CLAIM',
    unit_cost_minor: 85000,
  }, 'idem_hlkf_foreign_kitchen_breakage');
  assert.equal(foreignKitchenBreakage.status, 404);
  const branchBKitchenBreakage = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/kitchen-breakage', {
    branch_id: 'branch_b',
    set_id: branchBKitchenSetId,
    component_sku_id: 'biz_hlkf_a_sku_lid24',
    item_name: '24cm Glass Lid',
    qty_broken: 1,
    reason: 'SUPPLIER_DEFECT',
    resolution_action: 'SUPPLIER_CLAIM',
    unit_cost_minor: 85000,
  }, 'idem_hlkf_branch_b_kitchen_breakage');
  assert.equal(branchBKitchenBreakage.status, 201);

  const branchBFurniture = await apiCall(env, tokenA, 'POST', '/api/v2/home-kitchen-furniture/furniture-orders', {
    branch_id: 'branch_b',
    customer_name: 'Branch B Customer',
    piece_name: 'Branch B Dining Table',
    piece_category: 'TABLE',
    primary_material: 'Mvule',
    qty: 1,
    quoted_price_minor: 3500000,
    deposit_paid_minor: 500000,
    payment_method: 'cash',
    materials: [
      { material_sku_id: 'biz_hlkf_a_sku_mvule', material_sku_name: 'Seasoned Mvule Plank', qty_per_batch_milli: 1000, unit: 'plank', std_unit_cost_minor: 450000 },
    ],
    operations: [
      { operation_name: 'Joinery', work_centre: 'Branch B Workshop', std_hours_milli: 1000, labour_rate_minor_per_hr: 50000, overhead_bps: 1000 },
    ],
  }, 'idem_hlkf_branch_b_furniture');
  assert.equal(branchBFurniture.status, 201);
  const branchBFurnitureId = (branchBFurniture.data.furniture_order as { id: string }).id;
  const branchBFurnitureLinks = sqlite.prepare(
    'SELECT production_order_id, project_id FROM furniture_custom_orders WHERE business_id = ? AND id = ? AND branch_id = ?'
  ).get('biz_hlkf_a', branchBFurnitureId, 'branch_b') as { production_order_id: string; project_id: string };
  const foreignFurnitureStage = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/furniture-orders/' + branchBFurnitureId + '/stage?branch_id=main',
    { to_stage: 'TIMBER_CUTTING', materials_used: [] },
    'idem_hlkf_foreign_furniture_stage');
  assert.equal(foreignFurnitureStage.status, 404);
  const foreignFurnitureSchedule = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/furniture-orders/' + branchBFurnitureId + '/schedule-delivery?branch_id=main',
    { scheduled_delivery_date: '2026-12-20', delivery_address: 'Main Branch' },
    'idem_hlkf_foreign_furniture_schedule');
  assert.equal(foreignFurnitureSchedule.status, 404);
  const foreignFurnitureComplete = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/furniture-orders/' + branchBFurnitureId + '/complete?branch_id=main',
    { installed_date: '2026-12-20', final_payment_method: 'cash' },
    'idem_hlkf_foreign_furniture_complete');
  assert.equal(foreignFurnitureComplete.status, 404);

  const branchBFurnitureStage = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/furniture-orders/' + branchBFurnitureId + '/stage?branch_id=branch_b',
    {
      to_stage: 'TIMBER_CUTTING',
      assigned_staff: 'Branch B Fundi',
      hours_milli: 1000,
      hourly_rate_minor: 50000,
      labour_cost_minor: 50000,
      overhead_cost_minor: 5000,
      materials_used: [{ material_sku_id: 'biz_hlkf_a_sku_mvule', qty: 1, unit_cost_minor: 450000 }],
    },
    'idem_hlkf_branch_b_furniture_stage');
  assert.equal(branchBFurnitureStage.status, 200);
  const branchBFurnitureSchedule = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/furniture-orders/' + branchBFurnitureId + '/schedule-delivery?branch_id=branch_b',
    { scheduled_delivery_date: '2026-12-20', delivery_address: 'Branch B' },
    'idem_hlkf_branch_b_furniture_schedule');
  assert.equal(branchBFurnitureSchedule.status, 200);
  const branchBFurnitureComplete = await apiCall(env, tokenA, 'POST',
    '/api/v2/home-kitchen-furniture/furniture-orders/' + branchBFurnitureId + '/complete?branch_id=branch_b',
    { installed_date: '2026-12-20', final_payment_method: 'cash' },
    'idem_hlkf_branch_b_furniture_complete');
  assert.equal(branchBFurnitureComplete.status, 200);

  const branchBBootstrap = await apiCall(env, tokenA, 'GET', '/api/v2/home-kitchen-furniture/bootstrap?branch_id=branch_b');
  assert.equal(branchBBootstrap.status, 200);
  assert.ok((branchBBootstrap.data.rolls as Array<{ id: string }>).some((x) => x.id === branchBRoll.id));
  assert.ok((branchBBootstrap.data.cut_logs as Array<{ roll_id: string }>).some((x) => x.roll_id === branchBRoll.id));
  assert.ok((branchBBootstrap.data.linen_orders as Array<{ id: string }>).some((x) => x.id === branchBLinenOrderId));
  assert.ok((branchBBootstrap.data.bedding_sets as Array<{ set_code: string }>).some((x) => x.set_code === 'BED-BR-01'));
  assert.ok((branchBBootstrap.data.kitchen_sets as Array<{ id: string }>).some((x) => x.id === branchBKitchenSetId));
  assert.ok((branchBBootstrap.data.breakage_logs as Array<{ set_id: string }>).some((x) => x.set_id === branchBKitchenSetId));
  assert.ok((branchBBootstrap.data.furniture_orders as Array<{ id: string }>).some((x) => x.id === branchBFurnitureId));
  assert.ok((branchBBootstrap.data.production_orders as Array<{ id: string }>).some((x) => x.id === branchBFurnitureLinks.production_order_id));
  assert.ok((branchBBootstrap.data.projects as Array<{ id: string }>).some((x) => x.id === branchBFurnitureLinks.project_id));
  assert.ok((branchBBootstrap.data.production_variances as Array<{ production_order_id: string }>).some((x) => x.production_order_id === branchBFurnitureLinks.production_order_id));
  assert.ok((branchBBootstrap.data.policies as Array<{ id: string }>).some((x) => x.id === 'hlkf_policy_branch_b'));
  assert.ok((branchBBootstrap.data.kitchen_set_components as Array<{ set_id: string }>).some((x) => x.set_id === branchBKitchenSetId));
  const branchBSku = (branchBBootstrap.data.skus as Array<{ id: string; total_stock_qty: number }>).find((x) => x.id === 'biz_hlkf_a_sku_mvule');
  assert.equal(branchBSku?.total_stock_qty, 19);
  const mainBranchBootstrap = await apiCall(env, tokenA, 'GET', '/api/v2/home-kitchen-furniture/bootstrap?branch_id=main');
  assert.equal((mainBranchBootstrap.data.rolls as Array<{ id: string }>).some((x) => x.id === branchBRoll.id), false);
  assert.equal((mainBranchBootstrap.data.cut_logs as Array<{ roll_id: string }>).some((x) => x.roll_id === branchBRoll.id), false);
  assert.equal((mainBranchBootstrap.data.linen_orders as Array<{ id: string }>).some((x) => x.id === branchBLinenOrderId), false);
  assert.equal((mainBranchBootstrap.data.bedding_sets as Array<{ set_code: string }>).some((x) => x.set_code === 'BED-BR-01'), false);
  assert.equal((mainBranchBootstrap.data.kitchen_sets as Array<{ id: string }>).some((x) => x.id === branchBKitchenSetId), false);
  assert.equal((mainBranchBootstrap.data.breakage_logs as Array<{ set_id: string }>).some((x) => x.set_id === branchBKitchenSetId), false);
  assert.equal((mainBranchBootstrap.data.furniture_orders as Array<{ id: string }>).some((x) => x.id === branchBFurnitureId), false);
  assert.equal((mainBranchBootstrap.data.production_orders as Array<{ id: string }>).some((x) => x.id === branchBFurnitureLinks.production_order_id), false);
  assert.equal((mainBranchBootstrap.data.projects as Array<{ id: string }>).some((x) => x.id === branchBFurnitureLinks.project_id), false);
  assert.equal((mainBranchBootstrap.data.production_variances as Array<{ production_order_id: string }>).some((x) => x.production_order_id === branchBFurnitureLinks.production_order_id), false);
  assert.equal((mainBranchBootstrap.data.policies as Array<{ id: string }>).some((x) => x.id === 'hlkf_policy_branch_b'), false);
  assert.equal((mainBranchBootstrap.data.kitchen_set_components as Array<{ set_id: string }>).some((x) => x.set_id === branchBKitchenSetId), false);
  const mainBranchSku = (mainBranchBootstrap.data.skus as Array<{ id: string; total_stock_qty: number }>).find((x) => x.id === 'biz_hlkf_a_sku_mvule');
  assert.equal(mainBranchSku?.total_stock_qty, 18);

  const branchBReport = await apiCall(env, tokenA, 'GET', '/api/v2/home-kitchen-furniture/reports?branch_id=branch_b');
  assert.equal(branchBReport.status, 200);
  const branchBReportData = branchBReport.data.report as {
    custom_order_profitability: { order_count: number };
    manufacturing_variances: { order_count: number };
    kitchen_sets_summary: { sets_count: number; breakage_incidents_count: number };
  };
  assert.equal(branchBReportData.custom_order_profitability.order_count, 2);
  assert.equal(branchBReportData.manufacturing_variances.order_count, 1);
  assert.equal(branchBReportData.kitchen_sets_summary.sets_count, 1);
  assert.equal(branchBReportData.kitchen_sets_summary.breakage_incidents_count, 1);

  // 6. Verify every GL journal posted for Tenant A is strictly balanced
  const unbalanced = sqlite
    .prepare(
      `SELECT journal_id, SUM(debit_minor) AS dr, SUM(credit_minor) AS cr
       FROM journal_lines WHERE business_id = ?
       GROUP BY journal_id HAVING dr != cr`
    )
    .all('biz_hlkf_a') as Array<unknown>;
  assert.equal(unbalanced.length, 0);

  // 7. Tenant Isolation: Tenant B cannot see Tenant A's records or mutate Tenant A's furniture order
  const bootB = await apiCall(env, tokenB, 'GET', '/api/v2/home-kitchen-furniture/bootstrap');
  assert.equal(bootB.status, 200);
  assert.equal((bootB.data.rolls as unknown[]).length, 0);
  assert.equal((bootB.data.furniture_orders as unknown[]).length, 0);
  assert.equal((bootB.data.kitchen_sets as unknown[]).length, 0);

  const crossTenantCut = await apiCall(env, tokenB, 'POST', `/api/v2/home-kitchen-furniture/rolls/${roll.id}/cut`, {
    cut_length_cm: 100,
  });
  assert.equal(crossTenantCut.status, 404);
});
