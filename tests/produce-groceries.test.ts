import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function boundOrEmpty(vals: unknown[]): unknown[] {
  return Array.isArray(vals) ? vals : [];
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
      queryLog.push(sql);
      return wrapStmt(sql, []);
    },
    getQueryLog() {
      return [...queryLog];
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
            const info = sqlite.prepare(st.sql).run(...(boundOrEmpty(st.bound) as never[])) as { changes?: number };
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

function seedGroceriesTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Fresh Market`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Kiambu',
    town: 'Ruaka',
    business_type: 'Groceries',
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
       VALUES (?, ?, ?, ?, 'Groceries', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, tax_ty_cd, published, updated_at
      ) VALUES (?, 'sku_tomato', 'TOM-01', 'Tomatoes Grade 1', 'Fresh Produce', 'kg', 7000, 12000, 'B', 1, ?)`
    )
    .run(opts.uid, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_listings (
        id, vendor_uid, vendor_username, shop_name, county, town, exact_location,
        product, category, unit, price, units_remaining, updated
      ) VALUES (?, ?, ?, ?, 'Kiambu', 'Ruaka', 'Main St', 'Tomatoes Grade 1', 'Fresh Produce', 'kg', 120, 0, ?)`
    )
    .run(`${opts.uid}:sku_tomato`, opts.uid, opts.username, shopName, nowIso);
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
    if (idemKey) headers['Idempotency-Key'] = idemKey;
  }
  const res = await workerApp.fetch(
    new Request(`https://maze.local${pathname}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    }),
    env
  );
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

test('produce groceries worker flow: variable items, sourcing, repricing, GL 5105 wastage, settlement, market_prices, tenancy & idempotency', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedGroceriesTenant(sqlite, { uid: 'biz_green', username: 'greenmart', token: 'tok_green' });
  seedGroceriesTenant(sqlite, { uid: 'biz_other', username: 'othergrocer', token: 'tok_other' });

  // 1. Bootstrap seeds NEEDS_VERIFICATION defaults
  const boot = await apiCall(env, 'tok_green', 'GET', '/api/v2/produce/bootstrap?as_of_date=2026-05-05');
  assert.equal(boot.status, 200);
  assert.ok(Array.isArray(boot.data.policies) && (boot.data.policies as unknown[]).length >= 5);
  assert.ok(Array.isArray(boot.data.grades) && (boot.data.grades as unknown[]).length >= 4);
  assert.ok(Array.isArray(boot.data.wastage_reasons) && (boot.data.wastage_reasons as unknown[]).length >= 5);

  // 2. Configure variable-weight item
  const varRes = await apiCall(
    env,
    'tok_green',
    'POST',
    '/api/v2/produce/variable-items',
    {
      sku_id: 'sku_tomato',
      sku_name: 'Tomatoes Grade 1',
      price_per_kg_minor: 13000,
      cost_per_kg_minor: 7500,
      tare_grams: 20,
      default_grade_code: 'GRADE_1',
      default_shelf_life_days: 5,
      near_expiry_days: 2,
      origin_region: 'Kirinyaga',
    },
    'idem_var_1'
  );
  assert.equal(varRes.status, 200);

  // 3. Farm-to-shop sourcing batch intake on CREDIT (Dr 1300 / Cr 2010)
  const batchRes = await apiCall(
    env,
    'tok_green',
    'POST',
    '/api/v2/produce/batches',
    {
      sku_id: 'sku_tomato',
      item_name: 'Tomatoes Grade 1',
      grade_code: 'GRADE_1',
      farmer_or_farm_name: 'Mwea Growers Co-op',
      origin_county: 'Kirinyaga',
      market_source: 'Mwea Aggregation Hub',
      harvest_date: '2026-05-02',
      intake_date: '2026-05-03',
      gross_weight_grams: 52000,
      tare_grams: 2000, // 50 kg net
      cost_per_kg_minor: 7000, // KES 3500
      transport_cost_minor: 50000, // KES 500 -> Total KES 4000 (400000 minor)
      payment_mode: 'CREDIT',
    },
    'idem_batch_1'
  );
  assert.equal(batchRes.status, 200);
  const batch = batchRes.data.batch as Record<string, unknown>;
  assert.equal(batch.net_weight_grams, 50000);
  assert.equal(batch.total_cost_minor, 400000);
  assert.equal(batch.settlement_status, 'UNPAID');
  assert.ok(batchRes.data.intake_journal_id);

  // Idempotency replay returns identical batch without duplicating
  const batchReplay = await apiCall(
    env,
    'tok_green',
    'POST',
    '/api/v2/produce/batches',
    {
      sku_id: 'sku_tomato',
      item_name: 'Tomatoes Grade 1',
      grade_code: 'GRADE_1',
      farmer_or_farm_name: 'Mwea Growers Co-op',
      origin_county: 'Kirinyaga',
      harvest_date: '2026-05-02',
      intake_date: '2026-05-03',
      gross_weight_grams: 52000,
      tare_grams: 2000,
      cost_per_kg_minor: 7000,
      transport_cost_minor: 50000,
      payment_mode: 'CREDIT',
    },
    'idem_batch_1'
  );
  assert.equal(batchReplay.status, 200);
  assert.equal((batchReplay.data.batch as Record<string, unknown>).id, batch.id);

  // Cross-tenant isolation check: biz_other cannot see biz_green's batch or post to biz_green
  const otherBoot = await apiCall(env, 'tok_other', 'GET', '/api/v2/produce/bootstrap');
  assert.equal(otherBoot.status, 200);
  assert.equal((otherBoot.data.batches as unknown[]).length, 0);

  const crossTenantWrite = await apiCall(
    env,
    'tok_other',
    'POST',
    '/api/v2/produce/wastage',
    {
      business_id: 'biz_green',
      batch_id: batch.id,
      reason_code: 'SPOILAGE',
      wastage_date: '2026-05-04',
      weight_grams: 1000,
    },
    'idem_cross_1'
  );
  assert.equal(crossTenantWrite.status, 403);

  // 4. Daily quick repricing updates variable item, vendor_skus, and vendor_listings
  const repriceRes = await apiCall(
    env,
    'tok_green',
    'POST',
    '/api/v2/produce/reprice',
    {
      effective_date: '2026-05-04',
      reason: 'Afternoon quick clearance',
      changes: [
        {
          sku_id: 'sku_tomato',
          new_price_per_kg_minor: 11500,
          sync_to_listing: true,
        },
      ],
    },
    'idem_reprice_1'
  );
  assert.equal(repriceRes.status, 200);
  assert.equal(repriceRes.data.updated_count, 1);
  assert.equal(repriceRes.data.synced_listings, 1);

  const updatedListing = sqlite
    .prepare('SELECT price FROM vendor_listings WHERE id = ?')
    .get('biz_green:sku_tomato') as { price: number };
  assert.equal(updatedListing.price, 115);

  // 5. Wastage capture posts balanced journal strictly to account 5105
  const wastageRes = await apiCall(
    env,
    'tok_green',
    'POST',
    '/api/v2/produce/wastage',
    {
      batch_id: batch.id,
      reason_code: 'SPOILAGE',
      wastage_date: '2026-05-04',
      weight_grams: 5000, // 5 kg * KES 80 landed = KES 400.00 (40000 minor)
      notes: 'Damaged crate in transit',
    },
    'idem_wastage_1'
  );
  assert.equal(wastageRes.status, 200);
  const wastage = wastageRes.data.wastage as Record<string, unknown>;
  assert.equal(wastage.shrinkage_account_code, '5105');
  assert.equal(wastage.loss_value_minor, 40000);

  const wastageLines = sqlite
    .prepare(
      'SELECT account_code, debit_minor, credit_minor FROM journal_lines WHERE business_id = ? AND journal_id = ? ORDER BY debit_minor DESC'
    )
    .all('biz_green', String(wastageRes.data.journal_id)) as Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
  }>;
  assert.equal(wastageLines.length, 2);
  assert.equal(wastageLines[0].account_code, '5105');
  assert.equal(wastageLines[0].debit_minor, 40000);
  assert.equal(wastageLines[1].account_code, '1300');
  assert.equal(wastageLines[1].credit_minor, 40000);

  // 6. Supplier settlement clears batch AP balance
  const settleRes = await apiCall(
    env,
    'tok_green',
    'POST',
    '/api/v2/produce/settlements',
    {
      farmer_or_farm_name: 'Mwea Growers Co-op',
      settlement_date: '2026-05-05',
      payment_method: 'mpesa',
      payment_reference: 'TJ9901ABC',
      deduction_minor: 20000, // KES 200 crate recovery
      allocations: [{ batch_id: batch.id, amount_minor: 400000 }],
    },
    'idem_settle_1'
  );
  assert.equal(settleRes.status, 200);
  const settlement = settleRes.data.settlement as Record<string, unknown>;
  assert.equal(settlement.net_paid_minor, 380000);

  const updatedBatch = sqlite
    .prepare('SELECT remaining_grams, balance_minor, settlement_status FROM produce_sourcing_batches WHERE id = ?')
    .get(String(batch.id)) as {
    remaining_grams: number;
    balance_minor: number;
    settlement_status: string;
  };
  assert.equal(updatedBatch.remaining_grams, 45000);
  assert.equal(updatedBatch.balance_minor, 0);
  assert.equal(updatedBatch.settlement_status, 'SETTLED');

  // 7. Market price comparison feeds existing market_prices table & bumps market:rev
  const mktRes = await apiCall(
    env,
    'tok_green',
    'POST',
    '/api/v2/produce/market-prices',
    {
      sku_id: 'sku_tomato',
      product_name: 'Tomatoes Grade 1',
      market_name: 'Wakulima Market',
      county: 'Nairobi',
      qty: 1,
      unit: 'kg',
      market_price_minor: 12500,
      recorded_date: '2026-05-05',
    },
    'idem_mkt_1'
  );
  assert.equal(mktRes.status, 200);
  assert.equal(mktRes.data.position, 'BELOW_MARKET');

  const mktRow = sqlite
    .prepare('SELECT product, store, price, entry_type FROM market_prices WHERE id = ?')
    .get(String(mktRes.data.market_price_id)) as {
    product: string;
    store: string;
    price: number;
    entry_type: string;
  };
  assert.equal(mktRow.product, 'Tomatoes Grade 1');
  assert.equal(mktRow.store, 'Wakulima Market (Nairobi)');
  assert.equal(mktRow.price, 125);
  assert.equal(mktRow.entry_type, 'market_comparison');
});


test('Produce batch reads and linked batch actions remain isolated by branch', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  try {
    seedGroceriesTenant(sqlite, { uid: 'biz_branch_produce', username: 'producebranch', token: 'tok_branch_produce' });
    const user = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get('biz_branch_produce') as { vendor_profile: string };
    const profile = JSON.parse(user.vendor_profile) as Record<string, unknown>;
    profile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(profile), 'biz_branch_produce');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'B', 'Branch B', 0, 1, ?, ?)`)
      .run('biz_branch_produce', 'ent_biz_branch_produce', now, now);

    const insertBatch = sqlite.prepare(`INSERT INTO produce_sourcing_batches (
      id, business_id, branch_id, batch_no, sku_id, item_name, farmer_or_farm_name,
      origin_county, harvest_date, intake_date, expiry_date, idempotency_key, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'sku_tomato', 'Tomatoes', 'Growers Co-op', 'Kiambu',
      '2026-12-15', '2026-12-16', '2026-12-21', ?, ?, ?)`);
    insertBatch.run('batch_main', 'biz_branch_produce', 'main', 'MAIN-001', 'batch-main-key', now, now);
    insertBatch.run('batch_branch_b', 'biz_branch_produce', 'branch_b', 'B-001', 'batch-branch-b-key', now, now);

    sqlite.prepare(`INSERT INTO produce_variable_items (
      business_id, sku_id, branch_id, sku_name, price_per_kg_minor, cost_per_kg_minor,
      tare_grams, default_grade_code, default_shelf_life_days, near_expiry_days, active, updated_at
    ) VALUES (?, 'sku_tomato', 'branch_b', 'Tomatoes', 12000, 7000, 0, 'GRADE_1', 5, 2, 1, ?)`)
      .run('biz_branch_produce', now);

    const main = await apiCall(env, 'tok_branch_produce', 'GET', '/api/v2/produce/batches?branch_id=main');
    assert.equal(main.status, 200);
    assert.deepEqual((main.data.batches as Array<{ id: string }>).map((row) => row.id), ['batch_main']);

    const branchB = await apiCall(env, 'tok_branch_produce', 'GET', '/api/v2/produce/batches?branch_id=branch_b');
    assert.equal(branchB.status, 200);
    assert.deepEqual((branchB.data.batches as Array<{ id: string }>).map((row) => row.id), ['batch_branch_b']);

    const foreignWastage = await apiCall(env, 'tok_branch_produce', 'POST', '/api/v2/produce/wastage', {
      branch_id: 'main', batch_id: 'batch_branch_b', reason_code: 'SPOILAGE',
      wastage_date: '2026-12-17', weight_grams: 10,
    }, 'foreign-branch-wastage');
    assert.equal(foreignWastage.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM produce_wastage_events WHERE business_id = ?')
      .get('biz_branch_produce') as { count: number }).count, 0);

    const foreignSettlement = await apiCall(env, 'tok_branch_produce', 'POST', '/api/v2/produce/settlements', {
      branch_id: 'main', farmer_or_farm_name: 'Growers Co-op', settlement_date: '2026-12-17',
      payment_method: 'mpesa', allocations: [{ batch_id: 'batch_branch_b', amount_minor: 100 }],
    }, 'foreign-branch-settlement');
    assert.equal(foreignSettlement.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM produce_supplier_settlements WHERE business_id = ?')
      .get('biz_branch_produce') as { count: number }).count, 0);

    const foreignVariableItem = await apiCall(env, 'tok_branch_produce', 'POST', '/api/v2/produce/variable-items', {
      branch_id: 'main', sku_id: 'sku_tomato', sku_name: 'Tomatoes',
      price_per_kg_minor: 13000, cost_per_kg_minor: 7000,
    }, 'foreign-branch-variable-item');
    assert.equal(foreignVariableItem.status, 404);

    const foreignBatchIntake = await apiCall(env, 'tok_branch_produce', 'POST', '/api/v2/produce/batches', {
      branch_id: 'main', sku_id: 'sku_tomato', item_name: 'Tomatoes',
      farmer_or_farm_name: 'Growers Co-op', origin_county: 'Kiambu',
      gross_weight_grams: 1000, cost_per_kg_minor: 7000,
    }, 'foreign-branch-batch-intake');
    assert.equal(foreignBatchIntake.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM produce_sourcing_batches WHERE business_id = ?')
      .get('biz_branch_produce') as { count: number }).count, 2);

    const foreignReprice = await apiCall(env, 'tok_branch_produce', 'POST', '/api/v2/produce/reprice', {
      branch_id: 'main', changes: [{ sku_id: 'sku_tomato', price_per_kg_minor: 13000 }],
    }, 'foreign-branch-reprice');
    assert.equal(foreignReprice.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM produce_price_changes WHERE business_id = ?')
      .get('biz_branch_produce') as { count: number }).count, 0);

    const foreignMarketPrice = await apiCall(env, 'tok_branch_produce', 'POST', '/api/v2/produce/market-prices', {
      branch_id: 'main', sku_id: 'sku_tomato', product_name: 'Tomatoes',
      market_name: 'Wakulima', market_price_minor: 14000,
    }, 'foreign-branch-market-price');
    assert.equal(foreignMarketPrice.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM produce_market_comparisons WHERE business_id = ?')
      .get('biz_branch_produce') as { count: number }).count, 0);

    const bootstrap = await apiCall(env, 'tok_branch_produce', 'GET', '/api/v2/produce/bootstrap?branch_id=main');
    assert.equal(bootstrap.status, 200);
    assert.deepEqual((bootstrap.data.batches as Array<{ id: string }>).map((row) => row.id), ['batch_main']);
    assert.deepEqual((bootstrap.data.variable_items as Array<{ sku_id: string }>).map((row) => row.sku_id), []);
  } finally {
    sqlite.close();
  }
});

test('Food & Cafe bootstrap and linked recipe/table writes remain isolated by branch', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  try {
    seedGroceriesTenant(sqlite, { uid: 'biz_branch_food', username: 'foodbranch', token: 'tok_branch_food' });
    const user = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get('biz_branch_food') as { vendor_profile: string };
    const profile = JSON.parse(user.vendor_profile) as Record<string, unknown>;
    profile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(profile), 'biz_branch_food');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'B', 'Branch B', 0, 1, ?, ?)`)
      .run('biz_branch_food', 'ent_biz_branch_food', now, now);

    sqlite.prepare(`INSERT INTO food_recipes (
      id, business_id, branch_id, bom_id, dish_sku_id, dish_code, dish_name,
      idempotency_key, created_at, updated_at
    ) VALUES ('recipe_branch_b', ?, 'branch_b', 'bom_branch_b', 'dish_sku_b', 'DISH-B', 'Branch B Pilau',
      'recipe-branch-b', ?, ?)`).run('biz_branch_food', now, now);
    sqlite.prepare(`INSERT INTO food_modifiers (
      id, business_id, branch_id, modifier_name, idempotency_key, created_at, updated_at
    ) VALUES ('modifier_branch_b', ?, 'branch_b', 'Extra Kachumbari', 'modifier-branch-b', ?, ?)`)
      .run('biz_branch_food', now, now);
    sqlite.prepare(`INSERT INTO food_combos (
      id, business_id, branch_id, combo_code, name, combo_sku_id, idempotency_key, created_at, updated_at
    ) VALUES ('combo_branch_b', ?, 'branch_b', 'COMBO-B', 'Branch B Combo', 'combo_sku_b', 'combo-branch-b', ?, ?)`)
      .run('biz_branch_food', now, now);
    sqlite.prepare(`INSERT INTO food_combo_items (
      id, business_id, combo_id, recipe_id, dish_name, created_at
    ) VALUES ('combo_item_branch_b', ?, 'combo_branch_b', 'recipe_branch_b', 'Branch B Pilau', ?)`)
      .run('biz_branch_food', now);
    sqlite.prepare(`INSERT INTO food_tables (
      id, business_id, branch_id, table_code, idempotency_key, created_at, updated_at
    ) VALUES ('table_branch_b', ?, 'branch_b', 'B-01', 'table-branch-b', ?, ?)`)
      .run('biz_branch_food', now, now);

    const bootstrap = await apiCall(env, 'tok_branch_food', 'GET', '/api/v2/food/bootstrap?branch_id=main');
    assert.equal(bootstrap.status, 200);
    assert.deepEqual((bootstrap.data.recipes as Array<{ id: string }>).map((row) => row.id), []);
    assert.deepEqual((bootstrap.data.modifiers as Array<{ id: string }>).map((row) => row.id), []);
    assert.deepEqual((bootstrap.data.combos as Array<{ id: string }>).map((row) => row.id), []);
    assert.deepEqual((bootstrap.data.tables as Array<{ id: string }>).map((row) => row.id), []);

    const foreignModifier = await apiCall(env, 'tok_branch_food', 'POST', '/api/v2/food/modifiers', {
      branch_id: 'main', recipe_id: 'recipe_branch_b', modifier_name: 'Extra Sauce',
    }, 'food-foreign-modifier');
    assert.equal(foreignModifier.status, 404);

    const foreignCombo = await apiCall(env, 'tok_branch_food', 'POST', '/api/v2/food/combos', {
      branch_id: 'main', name: 'Invalid Combo', items: [{ recipe_id: 'recipe_branch_b', qty: 1 }],
    }, 'food-foreign-combo');
    assert.equal(foreignCombo.status, 404);

    const foreignReservation = await apiCall(env, 'tok_branch_food', 'POST', '/api/v2/food/reservations', {
      branch_id: 'main', table_id: 'table_branch_b', guest_name: 'Cross Branch Guest',
      reservation_date: '2026-12-17', slot_time: '18:00',
    }, 'food-foreign-reservation');
    assert.equal(foreignReservation.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM food_reservations WHERE business_id = ?')
      .get('biz_branch_food') as { count: number }).count, 0);

    const policy = await apiCall(env, 'tok_branch_food', 'POST', '/api/v2/food/policies', {
      id: 'policy_branch_b', branch_id: 'branch_b', rule_key: 'SERVICE_CHARGE_BPS', value_int: 150,
    }, 'food-policy-branch-b');
    assert.equal(policy.status, 201);
    assert.equal((policy.data.policy as { branch_id: string }).branch_id, 'branch_b');
    const foreignPolicyId = await apiCall(env, 'tok_branch_food', 'POST', '/api/v2/food/policies', {
      id: 'policy_branch_b', branch_id: 'main', rule_key: 'SERVICE_CHARGE_BPS', value_int: 200,
    }, 'food-policy-foreign-id');
    assert.equal(foreignPolicyId.status, 404);

    const taxRule = await apiCall(env, 'tok_branch_food', 'POST', '/api/v2/food/tax-rules', {
      id: 'tax_branch_b', branch_id: 'branch_b', tax_code: 'FOOD_TEST', label: 'Branch B test tax', rate_bps: 0,
    }, 'food-tax-branch-b');
    assert.equal(taxRule.status, 201);
    assert.equal((taxRule.data.tax_rule as { branch_id: string }).branch_id, 'branch_b');
    const foreignTaxId = await apiCall(env, 'tok_branch_food', 'POST', '/api/v2/food/tax-rules', {
      id: 'tax_branch_b', branch_id: 'main', tax_code: 'FOOD_TEST', label: 'Hijack attempt', rate_bps: 0,
    }, 'food-tax-foreign-id');
    assert.equal(foreignTaxId.status, 404);

    const foreignTableId = await apiCall(env, 'tok_branch_food', 'POST', '/api/v2/food/tables', {
      id: 'table_branch_b', branch_id: 'main', table_code: 'MAIN-HIJACK',
    }, 'food-table-foreign-id');
    assert.equal(foreignTableId.status, 404);
  } finally {
    sqlite.close();
  }
});

test('Food & Cafe order, reservation, KDS, shift, menu and wastage actions reject foreign-branch parents', async () => {
  const { sqlite, db, env } = createMigratedTestEnv();
  try {
    seedGroceriesTenant(sqlite, { uid: 'biz_food_actions', username: 'foodactions', token: 'tok_food_actions' });
    const user = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get('biz_food_actions') as { vendor_profile: string };
    const profile = JSON.parse(user.vendor_profile) as Record<string, unknown>;
    profile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(profile), 'biz_food_actions');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'B', 'Branch B', 0, 1, ?, ?)`)
      .run('biz_food_actions', 'ent_biz_food_actions', now, now);

    sqlite.prepare(`INSERT INTO food_recipes (
      id, business_id, branch_id, bom_id, dish_sku_id, dish_code, dish_name,
      idempotency_key, created_at, updated_at
    ) VALUES ('recipe_branch_b', ?, 'branch_b', 'bom_branch_b', 'dish_sku_b', 'DISH-B', 'Branch B Pilau',
      'recipe-branch-b', ?, ?)`).run('biz_food_actions', now, now);

    sqlite.prepare(`INSERT INTO food_recipes (
      id, business_id, branch_id, bom_id, dish_sku_id, dish_code, dish_name,
      idempotency_key, created_at, updated_at
    ) VALUES ('recipe_main', ?, 'main', 'bom_main', 'dish_sku_main', 'DISH-M', 'Main Branch Pilau',
      'recipe-main', ?, ?)`).run('biz_food_actions', now, now);

    sqlite.prepare(`INSERT INTO food_orders (
      id, business_id, branch_id, order_no, order_date, idempotency_key, created_at, updated_at
    ) VALUES ('order_branch_b', ?, 'branch_b', 'ORD-B-001', '2026-12-17', 'order-b', ?, ?)`)
      .run('biz_food_actions', now, now);
    sqlite.prepare(`INSERT INTO food_order_splits (
      id, business_id, branch_id, order_id, split_label, amount_minor, idempotency_key, created_at
    ) VALUES ('split_branch_b', ?, 'branch_b', 'order_branch_b', 'Guest 1', 100, 'split-b', ?)`)
      .run('biz_food_actions', now);
    sqlite.prepare(`INSERT INTO food_kitchen_tickets (
      id, business_id, branch_id, order_id, order_no, items_json, created_at, updated_at
    ) VALUES ('ticket_branch_b', ?, 'branch_b', 'order_branch_b', 'ORD-B-001', '[]', ?, ?)`)
      .run('biz_food_actions', now, now);
    sqlite.prepare(`INSERT INTO food_reservations (
      id, business_id, branch_id, guest_name, reservation_date, slot_time, idempotency_key, created_by, created_at, updated_at
    ) VALUES ('reservation_branch_b', ?, 'branch_b', 'Branch B Guest', '2026-12-17', '19:00', 'reservation-b', 'biz_food_actions', ?, ?)`)
      .run('biz_food_actions', now, now);
    sqlite.prepare(`INSERT INTO food_staff_shifts (
      id, business_id, branch_id, staff_name, shift_date, scheduled_start, scheduled_end,
      idempotency_key, created_at, updated_at
    ) VALUES ('shift_branch_b', ?, 'branch_b', 'Branch B Chef', '2026-12-17', '08:00', '17:00', 'shift-b', ?, ?)`)
      .run('biz_food_actions', now, now);
    sqlite.prepare(`INSERT INTO food_daily_menus (
      id, business_id, branch_id, menu_date, day_part, title, idempotency_key, created_at, updated_at
    ) VALUES ('menu_branch_b', ?, 'branch_b', '2026-12-17', 'LUNCH', 'Branch B Lunch', 'menu-b', ?, ?)`)
      .run('biz_food_actions', now, now);
    sqlite.prepare(`INSERT INTO food_daily_menu_items (
      id, business_id, branch_id, daily_menu_id, item_name, created_at, updated_at
    ) VALUES ('menu_item_branch_b', ?, 'branch_b', 'menu_branch_b', 'Branch B Pilau', ?, ?)`)
      .run('biz_food_actions', now, now);
    sqlite.prepare(`INSERT INTO vendor_skus (
      business_id, id, branch_id, sku_code, name, category, unit, cost_price_minor, sell_price_minor, rev, updated_at
    ) VALUES (?, 'ingredient_branch_b', 'branch_b', 'ING-B', 'Branch B Rice', 'Ingredients', 'kg', 10000, 12000, 1, ?)`)
      .run('biz_food_actions', now);

    const foreignReservationStatus = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/reservations/status', {
      branch_id: 'main', reservation_id: 'reservation_branch_b', status: 'SEATED',
    }, 'food-foreign-reservation-status');
    assert.equal(foreignReservationStatus.status, 404);

    const foreignSplit = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/orders/split', {
      branch_id: 'main', order_id: 'order_branch_b', split_count: 2,
    }, 'food-foreign-split');
    assert.equal(foreignSplit.status, 404);

    const foreignSettlement = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/orders/settle', {
      branch_id: 'main', order_id: 'order_branch_b', amount_minor: 100,
    }, 'food-foreign-settlement');
    assert.equal(foreignSettlement.status, 404);

    const foreignKds = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/kds/status', {
      branch_id: 'main', ticket_id: 'ticket_branch_b', status: 'IN_PREP',
    }, 'food-foreign-kds');
    assert.equal(foreignKds.status, 404);

    const foreignShift = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/shifts', {
      branch_id: 'main', id: 'shift_branch_b', action: 'CLOCK_IN',
    }, 'food-foreign-shift');
    assert.equal(foreignShift.status, 404);

    const foreignDailyMenu = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/daily-menus', {
      branch_id: 'main', menu_date: '2026-12-18', day_part: 'LUNCH',
      items: [{ recipe_id: 'recipe_branch_b', item_name: 'Foreign Pilau' }],
    }, 'food-foreign-daily-menu');
    assert.equal(foreignDailyMenu.status, 404);

    // Multiple daily-menu lines validate their recipe parents with one tenant/branch-scoped read.
    for (const [id, code, name] of [
      ['recipe_main_2', 'DISH-M2', 'Main Branch Pilau 2'],
      ['recipe_main_3', 'DISH-M3', 'Main Branch Pilau 3'],
    ]) {
      sqlite.prepare(`INSERT INTO food_recipes (
        id, business_id, branch_id, bom_id, dish_sku_id, dish_code, dish_name,
        idempotency_key, created_at, updated_at
      ) VALUES (?, ?, 'main', ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, 'biz_food_actions', `bom_${id}`, `sku_${id}`, code, name, `idem_${id}`, now, now);
    }
    for (const [id, code, name] of [
      ['combo_main_1', 'COMBO-M1', 'Main Branch Combo 1'],
      ['combo_main_2', 'COMBO-M2', 'Main Branch Combo 2'],
    ]) {
      sqlite.prepare(`INSERT INTO food_combos (
        id, business_id, branch_id, combo_code, name, combo_sku_id, combo_price_minor,
        idempotency_key, created_at, updated_at
      ) VALUES (?, ?, 'main', ?, ?, ?, 25000, ?, ?, ?)`)
        .run(id, 'biz_food_actions', code, name, `sku_${id}`, `idem_${id}`, now, now);
    }
    const menuQueryStart = db.getQueryLog().length;
    const validDailyMenu = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/daily-menus', {
      branch_id: 'main', menu_date: '2026-12-19', day_part: 'DINNER',
      items: [
        { recipe_id: 'recipe_main', item_name: 'Pilau 1' },
        { recipe_id: 'recipe_main_2', item_name: 'Pilau 2' },
        { recipe_id: 'recipe_main_3', item_name: 'Pilau 3' },
        { combo_id: 'combo_main_1', item_name: 'Combo 1' },
        { combo_id: 'combo_main_2', item_name: 'Combo 2' },
      ],
    }, 'food-batched-daily-menu');
    assert.equal(validDailyMenu.status, 201);
    const menuParentReads = db.getQueryLog().slice(menuQueryStart).filter((sql) =>
      /SELECT id FROM food_recipes\s+WHERE business_id = \? AND branch_id = \? AND id IN/i.test(sql)
    );
    assert.equal(menuParentReads.length, 1, 'daily-menu recipe validation should use one bulk parent read for multiple lines');
    const menuComboReads = db.getQueryLog().slice(menuQueryStart).filter((sql) =>
      /SELECT id FROM food_combos\s+WHERE business_id = \? AND branch_id = \? AND id IN/i.test(sql)
    );
    assert.equal(menuComboReads.length, 1, 'daily-menu combo validation should use one bulk parent read for multiple lines');

    sqlite.prepare(`INSERT INTO food_combos (
      id, business_id, branch_id, combo_code, name, combo_sku_id, combo_price_minor,
      idempotency_key, created_at, updated_at
    ) VALUES ('combo_branch_b', ?, 'branch_b', 'COMBO-B', 'Branch B Combo', 'sku_combo_b', 25000, 'idem_combo_b', ?, ?)`)
      .run('biz_food_actions', now, now);
    const foreignComboDailyMenu = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/daily-menus', {
      branch_id: 'main', menu_date: '2026-12-19', day_part: 'BREAKFAST',
      items: [{ combo_id: 'combo_branch_b', item_name: 'Foreign Combo' }],
    }, 'food-foreign-combo-daily-menu');
    assert.equal(foreignComboDailyMenu.status, 404);

    const foreignWastage = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/wastage', {
      branch_id: 'main', material_sku_id: 'ingredient_branch_b', item_name: 'Branch B Rice',
      qty_milli: 1000, unit_cost_minor: 10000,
    }, 'food-foreign-wastage');
    assert.equal(foreignWastage.status, 404);

    const foreignRecipe = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/recipes', {
      branch_id: 'main', dish_name: 'Foreign Ingredient Recipe',
      ingredients: [{ material_sku_id: 'ingredient_branch_b', qty_per_batch_milli: 1000 }],
    }, 'food-foreign-recipe');
    assert.equal(foreignRecipe.status, 404);

    const foreignOrder = await apiCall(env, 'tok_food_actions', 'POST', '/api/v2/food/orders', {
      branch_id: 'main', reservation_id: 'reservation_branch_b',
      lines: [{ item_type: 'RECIPE', recipe_id: 'recipe_main', qty: 1 }],
    }, 'food-foreign-order');
    assert.equal(foreignOrder.status, 404);

    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM food_wastage_events WHERE business_id = ?')
      .get('biz_food_actions') as { count: number }).count, 0);
    assert.equal((sqlite.prepare('SELECT status FROM food_reservations WHERE business_id = ? AND id = ?')
      .get('biz_food_actions', 'reservation_branch_b') as { status: string }).status, 'BOOKED');
    assert.equal((sqlite.prepare('SELECT status FROM food_kitchen_tickets WHERE business_id = ? AND id = ?')
      .get('biz_food_actions', 'ticket_branch_b') as { status: string }).status, 'NEW');
  } finally {
    sqlite.close();
  }
});

test('Produce policy IDs and grade configuration enforce branch versus consolidated scope', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  try {
    seedGroceriesTenant(sqlite, { uid: 'biz_produce_scope', username: 'producescope', token: 'tok_produce_scope' });
    const user = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get('biz_produce_scope') as { vendor_profile: string };
    const profile = JSON.parse(user.vendor_profile) as Record<string, unknown>;
    profile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(profile), 'biz_produce_scope');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'B', 'Branch B', 0, 1, ?, ?)`)
      .run('biz_produce_scope', 'ent_biz_produce_scope', now, now);

    seedTestStaff(sqlite, { businessId: 'biz_produce_scope', staffId: 'stf_produce_branch', role: 'manager' });
    sqlite.prepare(`UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main'
      WHERE business_id = ? AND staff_id = ?`).run('biz_produce_scope', 'stf_produce_branch');

    const branchPolicy = await apiCall(env, 'tok_produce_scope', 'POST', '/api/v2/produce/policies', {
      id: 'policy_branch_b', branch_id: 'branch_b', rule_key: 'DEFAULT_SHELF_LIFE_DAYS', value_int: 100,
    }, 'produce-policy-branch-b');
    assert.equal(branchPolicy.status, 200);

    const foreignPolicyId = await apiCall(env, 'tok_produce_scope', 'POST', '/api/v2/produce/policies', {
      id: 'policy_branch_b', branch_id: 'main', rule_key: 'DEFAULT_SHELF_LIFE_DAYS', value_int: 999,
    }, 'produce-policy-cross-branch-id');
    assert.equal(foreignPolicyId.status, 404);
    const storedPolicy = sqlite.prepare('SELECT branch_id, value_int FROM produce_policy_rules WHERE business_id = ? AND id = ?')
      .get('biz_produce_scope', 'policy_branch_b') as { branch_id: string; value_int: number };
    assert.equal(storedPolicy.branch_id, 'branch_b');
    assert.equal(storedPolicy.value_int, 100);

    const globalPolicyHeaders = await signStaffHeaders(env, {
      Authorization: 'Bearer tok_produce_scope',
      'x-staff-id': 'stf_produce_branch',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'produce-policy-global-scope',
    });
    const globalPolicyResponse = await workerApp.fetch(new Request('https://maze.local/api/v2/produce/policies', {
      method: 'POST',
      headers: globalPolicyHeaders,
      body: JSON.stringify({
        branch_id: '*', rule_key: 'DEFAULT_SHELF_LIFE_DAYS', value_int: 200,
      }),
    }), env);
    assert.equal(globalPolicyResponse.status, 403);

    const branchGradeHeaders = await signStaffHeaders(env, {
      Authorization: 'Bearer tok_produce_scope',
      'x-staff-id': 'stf_produce_branch',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'produce-grade-branch-scope',
    });
    const branchGradeResponse = await workerApp.fetch(new Request('https://maze.local/api/v2/produce/grades', {
      method: 'POST',
      headers: branchGradeHeaders,
      body: JSON.stringify({ grade_code: 'A', label: 'Grade A' }),
    }), env);
    assert.equal(branchGradeResponse.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM produce_grades WHERE business_id = ?')
      .get('biz_produce_scope') as { count: number }).count, 0);

    const consolidatedGrade = await apiCall(env, 'tok_produce_scope', 'POST', '/api/v2/produce/grades', {
      id: 'grade_a', grade_code: 'A', label: 'Grade A',
    }, 'produce-grade-consolidated');
    assert.equal(consolidatedGrade.status, 200);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS count FROM produce_grades WHERE business_id = ?')
      .get('biz_produce_scope') as { count: number }).count, 1);
  } finally {
    sqlite.close();
  }
});


test('School & Bookshop ERP enforces branch isolation and validates linked resources before replay', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  try {
    const businessId = 'biz_bookshop_scope';
    const token = 'tok_bookshop_scope';
    seedGroceriesTenant(sqlite, { uid: businessId, username: 'bookshopscope', token });

    const nowIso = new Date().toISOString();
    const profileRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
      .get(businessId) as { vendor_profile: string };
    const profile = JSON.parse(profileRow.vendor_profile) as Record<string, unknown>;
    profile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(profile), businessId);
    sqlite.prepare(
      `INSERT INTO branches (
        business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
      ) VALUES (?, 'branch_b', ?, 'BR-B', 'Branch B', 0, 1, ?, ?)`
    ).run(businessId, `ent_${businessId}`, nowIso, nowIso);

    sqlite.prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id,
        scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES ('ra_bookshop_branch_b', ?, ?, 'user', NULL, 'owner',
                'branch', 'branch_b', 1, ?, ?, ?)`
    ).run(businessId, businessId, businessId, nowIso, nowIso);
    sqlite.prepare(
      `INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at)
       VALUES ('owner', 'reports.view', ?), ('owner', 'branches.manage', ?),
              ('owner', 'inventory.adjust', ?), ('owner', 'sales.create', ?),
              ('owner', 'ledger.post', ?)`
    ).run(nowIso, nowIso, nowIso, nowIso, nowIso);

    sqlite.prepare(
      `INSERT INTO bookshop_stationery_items (
        id, business_id, branch_id, item_code, name, stock_qty, created_at, updated_at
      ) VALUES
        ('stationery_main', ?, 'main', 'MAIN-01', 'Main Branch Exercise Books', 40, ?, ?),
        ('stationery_branch_b', ?, 'branch_b', 'BRB-01', 'Branch B Exercise Books', 25, ?, ?)`
    ).run(businessId, nowIso, nowIso, businessId, nowIso, nowIso);

    sqlite.prepare(
      `INSERT INTO bookshop_policy_rules (
        id, business_id, branch_id, rule_key, value_int, unit, effective_from,
        verification_status, created_by, created_at, updated_at
      ) VALUES
        ('policy_main_scope', ?, 'main', 'STATIONERY_TAX_RATE_BPS', 1600, 'bps', '2025-01-01', 'VERIFIED', ?, ?, ?),
        ('policy_branch_b_scope', ?, 'branch_b', 'STATIONERY_TAX_RATE_BPS', 800, 'bps', '2025-01-01', 'VERIFIED', ?, ?, ?)`
    ).run(businessId, businessId, nowIso, nowIso, businessId, businessId, nowIso, nowIso);

    const bootstrap = await apiCall(
      env, token, 'GET', '/api/v2/school-bookshop/bootstrap'
    );
    assert.equal(bootstrap.status, 200);
    const stationery = bootstrap.data.stationery_items as Array<{ id: string; branch_id: string }>;
    assert.deepEqual(stationery.map((row) => row.id), ['stationery_branch_b']);
    const policies = bootstrap.data.policies as Array<{ id: string; branch_id: string }>;
    assert.ok(policies.some((row) => row.id === 'policy_branch_b_scope'));
    // The main-branch default is intentionally inherited as a shared policy fallback.
    assert.ok(policies.some((row) => row.id === 'policy_main_scope'));
    assert.ok(!policies.some((row) => row.branch_id === 'branch_c'));

    const foreignAdjust = await apiCall(
      env, token, 'POST',
      '/api/v2/school-bookshop/stationery/stationery_main/adjust',
      { delta_qty: 5 }, 'bookshop-foreign-adjust'
    );
    assert.equal(foreignAdjust.status, 403);
    assert.equal(
      (sqlite.prepare('SELECT stock_qty FROM bookshop_stationery_items WHERE business_id = ? AND id = ?')
        .get(businessId, 'stationery_main') as { stock_qty: number }).stock_qty,
      40
    );

    const foreignIdUpsert = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/stationery',
      {
        id: 'stationery_main', branch_id: 'branch_b', item_code: 'BRB-02',
        name: 'Attempted Main Branch Rewrite',
      }, 'bookshop-foreign-id-upsert'
    );
    assert.equal(foreignIdUpsert.status, 409);
    assert.equal(
      (sqlite.prepare('SELECT name FROM bookshop_stationery_items WHERE business_id = ? AND id = ?')
        .get(businessId, 'stationery_main') as { name: string }).name,
      'Main Branch Exercise Books'
    );

    sqlite.prepare(
      `INSERT INTO bookshop_course_catalogues (
        id, business_id, branch_id, catalogue_code, title, academic_level,
        class_or_course_name, created_at, updated_at
      ) VALUES ('course_main', ?, 'main', 'MAIN-COURSE', 'Main Course List',
                'PRIMARY', 'Grade 1', ?, ?)`
    ).run(businessId, nowIso, nowIso);
    const foreignCourseId = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/courses',
      {
        id: 'course_main', branch_id: 'branch_b', catalogue_code: 'BRB-COURSE',
        title: 'Attempted Main Course Rewrite', class_or_course_name: 'Grade 2',
      }, 'bookshop-foreign-course-id'
    );
    assert.equal(foreignCourseId.status, 409);

    const validCourse = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/courses',
      {
        id: 'course_branch_b', branch_id: 'branch_b', catalogue_code: 'BRB-COURSE',
        title: 'Branch B Course List', class_or_course_name: 'Grade 3',
        items: [{
          item_kind: 'STATIONERY', stationery_item_id: 'stationery_branch_b',
          item_label: 'Exercise books', qty_per_student: 2,
        }],
      }, 'bookshop-course-replay-key'
    );
    assert.equal(validCourse.status, 201);
    const replayCourseWithForeignChild = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/courses',
      {
        id: 'course_branch_b', branch_id: 'branch_b', catalogue_code: 'BRB-COURSE',
        title: 'Tampered Course Replay', class_or_course_name: 'Grade 3',
        items: [{
          item_kind: 'STATIONERY', stationery_item_id: 'stationery_main',
          item_label: 'Foreign branch item', qty_per_student: 1,
        }],
      }, 'bookshop-course-replay-key'
    );
    assert.equal(replayCourseWithForeignChild.status, 404);

    const foreignGlobalPolicyId = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/policies',
      {
        id: 'policy_main_scope', branch_id: 'branch_b',
        rule_key: 'STATIONERY_TAX_RATE_BPS', value_int: 900,
      }, 'bookshop-foreign-policy-id'
    );
    assert.equal(foreignGlobalPolicyId.status, 409);

    for (const [path, body] of [
      ['/api/v2/school-bookshop/isbn/import', {}],
      ['/api/v2/school-bookshop/isbn/entry', { id: 'shared-isbn' }],
      ['/api/v2/school-bookshop/isbn/shared-isbn/obsolescence-writedown', { amount_minor: 1 }],
    ] as Array<[string, Record<string, unknown>]>) {
      const denied = await apiCall(env, token, 'POST', path, body, `bookshop-global-denied-${path}`);
      assert.equal(denied.status, 403);
    }

    seedGroceriesTenant(sqlite, {
      uid: 'biz_other_bookshop_scope', username: 'otherbookshop', token: 'tok_other_bookshop_scope',
    });
    sqlite.prepare(
      `INSERT INTO bookshop_isbn_catalogue (
        id, business_id, branch_id, isbn_13, title, publisher, author, edition,
        academic_level, created_at, updated_at
      ) VALUES ('isbn_other_tenant', 'biz_other_bookshop_scope', 'main',
                '9780306406157', 'Foreign ISBN', 'Other Publisher', 'Other Author',
                'First', 'GENERAL_REFERENCE', ?, ?)`
    ).run(nowIso, nowIso);

    const validConsignment = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/consignment/batches',
      {
        branch_id: 'branch_b', isbn_13: '9780306406157',
        publisher_name: 'Local Publisher', book_title: 'Valid Consignment',
        qty_received: 10, retail_unit_price_minor: 1000, publisher_unit_cost_minor: 700,
      }, 'bookshop-consignment-replay-key'
    );
    assert.equal(validConsignment.status, 201);
    const replayWithForeignIsbn = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/consignment/batches',
      {
        branch_id: 'branch_b', isbn_entry_id: 'isbn_other_tenant',
        isbn_13: '9780306406157', publisher_name: 'Local Publisher',
        book_title: 'Tampered Consignment', qty_received: 10,
        retail_unit_price_minor: 1000, publisher_unit_cost_minor: 700,
      }, 'bookshop-consignment-replay-key'
    );
    assert.equal(replayWithForeignIsbn.status, 404);

    sqlite.prepare(
      `INSERT INTO bookshop_consignment_batches (
        id, business_id, branch_id, batch_no, publisher_name, isbn_13, book_title,
        received_date, qty_received, publisher_unit_cost_minor, retail_unit_price_minor,
        idempotency_key, created_at, updated_at
      ) VALUES ('batch_main_scope', ?, 'main', 'MAIN-CONS-1', 'Main Publisher',
                '9780306406157', 'Main Branch Book', '2026-01-01', 5, 700, 1000,
                'main-consignment-key', ?, ?)`
    ).run(businessId, nowIso, nowIso);
    sqlite.prepare(
      `INSERT INTO bookshop_school_orders (
        id, business_id, branch_id, order_no, school_name, quote_date,
        idempotency_key, created_at, updated_at
      ) VALUES ('order_main_scope', ?, 'main', 'MAIN-ORDER-1', 'Main Branch School',
                '2026-01-01', 'main-order-key', ?, ?)`
    ).run(businessId, nowIso, nowIso);

    const foreignSale = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/consignment/batches/batch_main_scope/sale-return',
      { qty: 1, event_type: 'SALE' }, 'bookshop-foreign-sale'
    );
    assert.equal(foreignSale.status, 403);
    const foreignSettlement = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/consignment/settlements',
      { batch_id: 'batch_main_scope' }, 'bookshop-foreign-settlement'
    );
    assert.equal(foreignSettlement.status, 403);
    const foreignDeposit = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/school-orders/order_main_scope/deposit',
      { deposit_minor: 100 }, 'bookshop-foreign-deposit'
    );
    assert.equal(foreignDeposit.status, 403);
    const foreignFulfillment = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/school-orders/order_main_scope/fulfill',
      {}, 'bookshop-foreign-fulfillment'
    );
    assert.equal(foreignFulfillment.status, 403);

    const validOrder = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/school-orders',
      {
        branch_id: 'branch_b',
        school_name: 'Branch B Primary School',
        lines: [{
          item_kind: 'STATIONERY',
          stationery_item_id: 'stationery_branch_b',
          description: 'Exercise books',
          qty_ordered: 10,
          unit_price_minor: 100,
          unit_cost_minor: 60,
        }],
      }, 'bookshop-shared-order-key'
    );
    assert.equal(validOrder.status, 201);

    const replayWithForeignChild = await apiCall(
      env, token, 'POST', '/api/v2/school-bookshop/school-orders',
      {
        branch_id: 'branch_b',
        school_name: 'Tampered Replay',
        lines: [{
          item_kind: 'STATIONERY',
          stationery_item_id: 'stationery_main',
          description: 'Foreign branch item',
          qty_ordered: 1,
          unit_price_minor: 100,
          unit_cost_minor: 60,
        }],
      }, 'bookshop-shared-order-key'
    );
    assert.equal(replayWithForeignChild.status, 404);
    assert.equal(
      (sqlite.prepare("SELECT COUNT(*) AS count FROM bookshop_school_orders WHERE business_id = ? AND branch_id = 'branch_b'")
        .get(businessId) as { count: number }).count,
      1
    );
  } finally {
    sqlite.close();
  }
});
