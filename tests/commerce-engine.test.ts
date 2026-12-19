import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';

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

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Wholesale & Retail`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Nairobi CBD',
    business_type: 'retail_duka',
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
       VALUES (?, ?, ?, ?, 'retail_duka', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

function seedSkuWithStock(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    username: string;
    skuId: string;
    skuCode: string;
    name: string;
    category: string;
    costMinor: number;
    sellMinor: number;
    qty: number;
    published?: number;
  }
) {
  const nowIso = new Date().toISOString();
  const published = opts.published ?? 1;

  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, tax_ty_cd, published, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'pcs', ?, ?, 'B', ?, ?)`
    )
    .run(
      opts.businessId,
      opts.skuId,
      opts.skuCode,
      opts.name,
      opts.category,
      opts.costMinor,
      opts.sellMinor,
      published,
      nowIso
    );

  sqlite
    .prepare(
      `INSERT INTO vendor_stock_levels (business_id, sku_id, warehouse_id, qty, updated_at)
       VALUES (?, ?, 'default', ?, ?)`
    )
    .run(opts.businessId, opts.skuId, opts.qty, nowIso);

  sqlite
    .prepare(
      `INSERT INTO inventory_cost_layers (
        id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
        receipt_date, source_type, source_id, unit_cost_minor,
        original_qty, remaining_qty, remaining_value_minor, status,
        created_at, updated_at
      ) VALUES (?, ?, 'main', 'default', ?, ?, 'FIFO', '2026-01-01', 'OPENING_BALANCE', ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
    )
    .run(
      `icl_${opts.skuId}`,
      opts.businessId,
      opts.skuId,
      opts.category,
      `open_${opts.skuId}`,
      opts.costMinor,
      opts.qty,
      opts.qty,
      opts.qty * opts.costMinor,
      nowIso,
      nowIso
    );

  if (published === 1) {
    const listingId = `${opts.businessId}:${opts.skuId}`;
    const shopName = `${opts.username} Wholesale & Retail`;
    sqlite
      .prepare(
        `INSERT INTO vendor_listings (
          id, vendor_uid, vendor_username, shop_name, county, town, exact_location,
          product, category, unit, price, units_remaining, updated
        ) VALUES (?, ?, ?, ?, 'Nairobi', 'Nairobi CBD', 'Main St', ?, ?, 'pcs', ?, ?, ?)`
      )
      .run(
        listingId,
        opts.businessId,
        opts.username,
        shopName,
        opts.name,
        opts.category,
        opts.sellMinor / 100,
        opts.qty,
        nowIso
      );
    sqlite
      .prepare(
        `INSERT INTO vendor_listings_fts (
          listing_id, product, brand, specs, shop_name, category, county, town
        ) VALUES (?, ?, '', '', ?, ?, 'Nairobi', 'Nairobi CBD')`
      )
      .run(listingId, opts.name, shopName, opts.category);
  }
}

async function apiJson(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string | null,
  urlPath: string,
  init?: { method?: string; body?: unknown; idempotencyKey?: string }
) {
  const method = init?.method || 'GET';
  const headers: Record<string, string> = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
  };
  const res = await workerApp.fetch(
    new Request(`https://example.workers.dev${urlPath}`, {
      method,
      headers,
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
    env
  );
  const data = (await res.json()) as Record<string, any>;
  return { status: res.status, data };
}

function assertJournalBalanced(sqlite: DatabaseSync, businessId: string, journalId: string) {
  const row = sqlite
    .prepare(
      `SELECT SUM(debit_minor) AS dr, SUM(credit_minor) AS cr, COUNT(*) AS cnt
       FROM journal_lines
       WHERE business_id = ? AND journal_id = ?`
    )
    .get(businessId, journalId) as { dr: number; cr: number; cnt: number } | undefined;
  assert.ok(row && row.cnt >= 2, `Expected >=2 journal lines for ${journalId}`);
  assert.ok(row.dr > 0, `Expected positive debits for ${journalId}`);
  assert.equal(row.dr, row.cr, `Journal ${journalId} out of balance: dr=${row.dr}, cr=${row.cr}`);
  return row;
}

test('Retail & Wholesale Commerce Engine E2E: Pricing, Promos, Loyalty/GiftCard/Layaway/Credit, Returns, Reps, Van Routes, Publish Switch & Reports', async () => {
  const { sqlite, db, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_com_a', username: 'alpha_dist', token: 'tok_com_a' });
  seedVendorTenant(sqlite, { uid: 'biz_com_b', username: 'beta_mart', token: 'tok_com_b' });

  seedSkuWithStock(sqlite, {
    businessId: 'biz_com_a',
    username: 'alpha_dist',
    skuId: 'sku_oil',
    skuCode: 'OIL-2L',
    name: 'Cooking Oil 2L',
    category: 'Pantry',
    costMinor: 18000,
    sellMinor: 40000,
    qty: 100,
  });
  seedSkuWithStock(sqlite, {
    businessId: 'biz_com_a',
    username: 'alpha_dist',
    skuId: 'sku_rice',
    skuCode: 'RICE-5K',
    name: 'Basmati Rice 5kg',
    category: 'Grains',
    costMinor: 45000,
    sellMinor: 100000,
    qty: 80,
  });

  // 1. Price Levels, Tiers, Customer & Customer-Specific Prices + Credit Terms
  const lvlRetail = await apiJson(env, 'tok_com_a', '/api/v2/commerce/price-levels', {
    method: 'POST',
    idempotencyKey: 'pl_ret_1',
    body: {
      level_code: 'RETAIL',
      name: 'Retail Walk-in',
      channel: 'RETAIL',
      adjustment_bps: 0,
      min_order_qty: 1,
      publish_to_consumer: true,
      is_default: true,
    },
  });
  assert.equal(lvlRetail.status, 201);

  const lvlWhole = await apiJson(env, 'tok_com_a', '/api/v2/commerce/price-levels', {
    method: 'POST',
    idempotencyKey: 'pl_wh_1',
    body: {
      level_code: 'WHOLESALE',
      name: 'Wholesale Carton',
      channel: 'WHOLESALE',
      adjustment_bps: -1500, // -15%
      min_order_qty: 5,
      publish_to_consumer: true,
      is_default: false,
    },
  });
  assert.equal(lvlWhole.status, 201);
  const wholesaleLevelId = lvlWhole.data.price_level.id;

  // Idempotency replay test on price level
  const lvlWholeReplay = await apiJson(env, 'tok_com_a', '/api/v2/commerce/price-levels', {
    method: 'POST',
    idempotencyKey: 'pl_wh_1',
    body: {
      level_code: 'WHOLESALE',
      name: 'Wholesale Carton',
      channel: 'WHOLESALE',
      adjustment_bps: -1500,
    },
  });
  assert.equal(lvlWholeReplay.status, 200);
  assert.equal(lvlWholeReplay.data.price_level.id, wholesaleLevelId);

  // Add volume tier on Oil under Wholesale: qty >= 10 -> 30,000 minor (300 KES)
  const tierRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/sku-prices', {
    method: 'POST',
    idempotencyKey: 'tier_oil_10',
    body: {
      price_level_id: wholesaleLevelId,
      sku_id: 'sku_oil',
      tier_min_qty: 10,
      unit_price_minor: 30000,
    },
  });
  assert.equal(tierRes.status, 201);

  // Create AR Customer via customer-ledger + commercial profile with credit limit & terms
  const custCreate = await apiJson(env, 'tok_com_a', '/api/v2/ar/customers', {
    method: 'POST',
    idempotencyKey: 'ar_cust_1',
    body: {
      name: 'Mama Mboga Supermart',
      phone: '254712345678',
      credit_limit_minor: 500000, // KES 5,000 limit
      payment_terms_days: 14,
      credit_limit_enforced: true,
    },
  });
  assert.equal(custCreate.status, 201);
  const custId = custCreate.data.customer.id;

  const profRes = await apiJson(
    env,
    'tok_com_a',
    `/api/v2/commerce/customers/${custId}/commercial-profile`,
    {
      method: 'POST',
      idempotencyKey: 'cprof_1',
      body: {
        price_level_id: wholesaleLevelId,
        credit_limit_minor: 500000,
        payment_terms_days: 14,
        credit_hold: false,
      },
    }
  );
  assert.equal(profRes.status, 200);

  // Customer-specific price on Rice: 82,000 minor (820 KES instead of 1000 KES)
  const cpRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/customer-prices', {
    method: 'POST',
    idempotencyKey: 'cp_rice_1',
    body: {
      customer_id: custId,
      sku_id: 'sku_rice',
      min_qty: 1,
      unit_price_minor: 82000,
    },
  });
  assert.equal(cpRes.status, 201);

  // 2. Consumer App Price-Publishing Switch verification on /api/market/vendors & /api/marketplace/storefront
  const marketBefore = await apiJson(env, 'tok_com_b', '/api/market/vendors?q=Cooking+Oil');
  assert.equal(marketBefore.status, 200);
  const initialListing = marketBefore.data.listings.find(
    (l: Record<string, any>) => l.id === 'biz_com_a:sku_oil'
  );
  assert.ok(initialListing);
  assert.equal(initialListing.price, 400);

  // Switch consumer app to publish WHOLESALE price level
  const swWholesale = await apiJson(env, 'tok_com_a', '/api/v2/commerce/publish-switch', {
    method: 'POST',
    idempotencyKey: 'pub_wh',
    body: {
      publish_consumer_prices: true,
      published_price_level_id: wholesaleLevelId,
      publish_promo_prices: true,
      publish_wholesale_tiers: true,
      hide_out_of_stock: true,
      verification_status: 'VERIFIED',
    },
  });
  assert.equal(swWholesale.status, 201);

  const marketWholesale = await apiJson(env, 'tok_com_b', '/api/market/vendors?q=Cooking+Oil');
  assert.equal(marketWholesale.status, 200);
  const whListing = marketWholesale.data.listings.find(
    (l: Record<string, any>) => l.id === 'biz_com_a:sku_oil'
  );
  assert.ok(whListing);
  assert.equal(whListing.price, 340); // 400 KES * -15% = 340 KES

  const sfWholesale = await apiJson(env, null, '/api/marketplace/storefront?q=Cooking+Oil');
  assert.equal(sfWholesale.status, 200);
  const sfListing = sfWholesale.data.listings.find(
    (l: Record<string, any>) => l.id === 'biz_com_a:sku_oil'
  );
  assert.ok(sfListing);
  assert.equal(sfListing.price, 340);

  // Toggle publish_consumer_prices OFF -> hidden from consumer app
  const swOff = await apiJson(env, 'tok_com_a', '/api/v2/commerce/publish-switch', {
    method: 'POST',
    idempotencyKey: 'pub_off',
    body: {
      publish_consumer_prices: false,
      published_price_level_id: wholesaleLevelId,
    },
  });
  assert.equal(swOff.status, 201);

  const marketHidden = await apiJson(env, 'tok_com_b', '/api/market/vendors?q=Cooking+Oil');
  assert.equal(
    marketHidden.data.listings.some((l: Record<string, any>) => l.id === 'biz_com_a:sku_oil'),
    false
  );

  // Toggle back ON (reversible)
  await apiJson(env, 'tok_com_a', '/api/v2/commerce/publish-switch', {
    method: 'POST',
    idempotencyKey: 'pub_on_again',
    body: {
      publish_consumer_prices: true,
      published_price_level_id: lvlRetail.data.price_level.id,
    },
  });
  const marketRestored = await apiJson(env, 'tok_com_b', '/api/market/vendors?q=Cooking+Oil');
  assert.equal(
    marketRestored.data.listings.some((l: Record<string, any>) => l.id === 'biz_com_a:sku_oil'),
    true
  );

  // 3. Date-bounded Promotion & Coupon + Territory + Sales Rep + Commission Rule
  const today = new Date().toISOString().slice(0, 10);
  const nextMonth = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  const promoRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/promotions', {
    method: 'POST',
    idempotencyKey: 'promo_1',
    body: {
      promo_code: 'OIL5',
      name: '5% Off Cooking Oil',
      promo_type: 'PCT_BPS',
      scope_type: 'SKU',
      scope_ref: 'sku_oil',
      discount_bps: 500,
      stackable: true,
      start_date: today,
      end_date: nextMonth,
    },
  });
  assert.equal(promoRes.status, 201);

  const cpnRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/coupons', {
    method: 'POST',
    idempotencyKey: 'cpn_1',
    body: {
      coupon_code: 'WELCOME200',
      name: 'KES 200 Off Wholesale',
      discount_type: 'FIXED_MINOR',
      discount_minor: 20000,
      min_order_minor: 100000,
      max_uses: 20,
      per_customer_limit: 2,
      start_date: today,
      end_date: nextMonth,
    },
  });
  assert.equal(cpnRes.status, 201);

  const terrRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/territories', {
    method: 'POST',
    idempotencyKey: 'terr_1',
    body: { territory_code: 'NBI-EAST', name: 'Nairobi Eastlands', county: 'Nairobi' },
  });
  assert.equal(terrRes.status, 201);
  const territoryId = terrRes.data.territory.id;

  const repRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/reps', {
    method: 'POST',
    idempotencyKey: 'rep_1',
    body: {
      rep_code: 'REP001',
      full_name: 'Peter Kamau',
      phone: '254700111222',
      territory_id: territoryId,
      default_price_level_id: wholesaleLevelId,
    },
  });
  assert.equal(repRes.status, 201);
  const repId = repRes.data.rep.id;

  const commRuleRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/commission-rules', {
    method: 'POST',
    idempotencyKey: 'crule_1',
    body: {
      rule_name: 'Eastlands Rep 3% Net Sales',
      rep_id: repId,
      rate_bps: 300,
      basis: 'NET_SALES',
      min_margin_bps: 500,
      effective_from: '2025-01-01',
    },
  });
  assert.equal(commRuleRes.status, 201);

  // 4. CRM Loyalty, Gift Card & Layaway Deposit setup for combined Commerce Order checkout
  const loyEarn = await apiJson(env, 'tok_com_a', `/api/v2/crm/loyalty/earn`, {
    method: 'POST',
    idempotencyKey: 'loy_seed_1',
    body: { customer_id: custId, points: 50, note: 'Initial bonus points' },
  });
  assert.equal(loyEarn.status, 201);

  const gcIssue = await apiJson(env, 'tok_com_a', '/api/v2/crm/gift-cards', {
    method: 'POST',
    idempotencyKey: 'gc_seed_1',
    body: {
      card_code: 'GC-ALPHA-100',
      customer_id: custId,
      initial_balance_minor: 50000, // KES 500
      payment_method: 'cash',
    },
  });
  assert.equal(gcIssue.status, 201);

  const layCreate = await apiJson(env, 'tok_com_a', '/api/v2/crm/layaways', {
    method: 'POST',
    idempotencyKey: 'lay_seed_1',
    body: {
      customer_id: custId,
      total_minor: 350000,
      initial_deposit_minor: 100000, // KES 1,000 deposit (>=20%)
      payment_method: 'mpesa',
      notes: 'Oil + Rice reserve',
    },
  });
  assert.equal(layCreate.status, 201);
  const layawayId = layCreate.data.layaway.id;

  // Quote preview before placing order
  const quoteRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/quote-price', {
    method: 'POST',
    body: {
      customer_id: custId,
      price_level_id: wholesaleLevelId,
      coupon_code: 'WELCOME200',
      lines: [
        { sku_id: 'sku_oil', qty: 10 },
        { sku_id: 'sku_rice', qty: 1 },
      ],
    },
  });
  assert.equal(quoteRes.status, 200);
  assert.equal(quoteRes.data.quote.coupon_valid, true);
  assert.equal(quoteRes.data.quote.coupon_discount_minor, 20000);
  assert.equal(quoteRes.data.quote.lines[0].pricing_source, 'SKU_TIER');
  assert.equal(quoteRes.data.quote.lines[1].pricing_source, 'CUSTOMER_SKU');

  // 5. Credit limit rejection test: credit order > 5,000 KES fails (409 or 400)
  const blockedCreditOrder = await apiJson(env, 'tok_com_a', '/api/v2/commerce/orders', {
    method: 'POST',
    idempotencyKey: 'ord_overlimit',
    body: {
      channel: 'WHOLESALE',
      customer_id: custId,
      price_level_id: wholesaleLevelId,
      payment_method: 'credit',
      lines: [
        { sku_id: 'sku_oil', qty: 20 },
        { sku_id: 'sku_rice', qty: 5 },
      ],
    },
  });
  assert.ok(blockedCreditOrder.status >= 400, 'Expected over-limit credit order to be rejected');

  // Place valid Credit Commerce Order with Loyalty + Gift Card + Layaway + Coupon + Rep Commission
  const orderRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/orders', {
    method: 'POST',
    idempotencyKey: 'ord_main_1',
    body: {
      channel: 'WHOLESALE',
      customer_id: custId,
      price_level_id: wholesaleLevelId,
      rep_id: repId,
      territory_id: territoryId,
      coupon_code: 'WELCOME200',
      payment_method: 'credit',
      loyalty_redeem_points: 10,
      gift_card_code: 'GC-ALPHA-100',
      gift_card_applied_minor: 30000,
      layaway_id: layawayId,
      layaway_applied_minor: 100000,
      lines: [
        { sku_id: 'sku_oil', qty: 10 },
        { sku_id: 'sku_rice', qty: 1 },
      ],
    },
  });
  assert.equal(orderRes.status, 201);
  const order = orderRes.data.order;
  assert.ok(order.ar_invoice_id, 'Expected AR invoice to be created for credit order');
  assert.ok(order.commission_minor > 0, 'Expected rep commission accrual');
  assert.equal(order.loyalty_redeemed_points, 10);
  assert.ok(order.loyalty_earned_points > 0, 'Expected loyalty points earned on net settled order');
  assertJournalBalanced(sqlite, 'biz_com_a', order.journal_id);

  const orderLoyTxns = sqlite
    .prepare(
      `SELECT txn_type, points_delta, journal_id, expires_at
       FROM loyalty_transactions
       WHERE business_id = ? AND reference_id = ?
       ORDER BY txn_type ASC`
    )
    .all('biz_com_a', order.id) as Array<{
    txn_type: string;
    points_delta: number;
    journal_id: string | null;
    expires_at: string | null;
  }>;
  const earnTxn = orderLoyTxns.find((t) => t.txn_type === 'EARN');
  const redeemTxn = orderLoyTxns.find((t) => t.txn_type === 'REDEEM');
  assert.ok(earnTxn, 'Expected EARN loyalty transaction for commerce order');
  assert.ok(earnTxn.expires_at, 'Expected EARN loyalty transaction to carry expires_at');
  assert.ok(redeemTxn, 'Expected REDEEM loyalty transaction for commerce order');
  assert.equal(redeemTxn.journal_id, order.journal_id, 'Expected REDEEM loyalty transaction to link sale journal_id');

  // Order fulfillment -> Pick List creation
  const fulfillRes = await apiJson(
    env,
    'tok_com_a',
    `/api/v2/commerce/orders/${order.id}/fulfill`,
    {
      method: 'POST',
      idempotencyKey: 'ful_1',
      body: { mode: 'CREATE_PICK_LIST' },
    }
  );
  assert.equal(fulfillRes.status, 200);
  assert.equal(fulfillRes.data.fulfillment_status, 'PICKING');
  assert.ok(fulfillRes.data.pick_list_id);

  // Pay accrued rep commission -> Balanced payout journal
  const commsList = await apiJson(env, 'tok_com_a', '/api/v2/commerce/commissions');
  assert.equal(commsList.status, 200);
  assert.ok(commsList.data.commissions.length >= 1);
  const commId = commsList.data.commissions[0].id;
  const commPay = await apiJson(
    env,
    'tok_com_a',
    `/api/v2/commerce/commissions/${commId}/pay`,
    {
      method: 'POST',
      idempotencyKey: 'cpay_1',
      body: { payment_method: 'mpesa', payment_reference: 'QWE123XYZ' },
    }
  );
  assert.equal(commPay.status, 200);
  assertJournalBalanced(sqlite, 'biz_com_a', commPay.data.payout_journal_id);

  // 6. Returns & Exchanges with Reason Codes (Restock vs Shrinkage + Differential Top-up)
  await apiJson(env, 'tok_com_a', '/api/v2/commerce/return-reasons', {
    method: 'POST',
    idempotencyKey: 'rr_dmg',
    body: {
      reason_code: 'DAMAGED',
      label: 'Damaged in transit',
      restock_allowed: false,
      shrinkage_account_code: '5105',
      kra_rfd_rsn_cd: '05',
    },
  });

  const exchRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/returns', {
    method: 'POST',
    idempotencyKey: 'ret_exch_1',
    body: {
      return_kind: 'EXCHANGE',
      original_order_id: order.id,
      customer_id: custId,
      reason_code: 'DAMAGED',
      refund_method: 'cash',
      return_lines: [{ sku_id: 'sku_oil', qty: 1, unit_price_minor: 30000 }],
      exchange_lines: [{ sku_id: 'sku_rice', qty: 1, unit_price_minor: 82000 }],
    },
  });
  assert.equal(exchRes.status, 201);
  assert.equal(exchRes.data.return_record.settlement_direction, 'CUSTOMER_TOPUP');
  assert.equal(exchRes.data.return_record.net_settlement_minor, 52000);
  assert.ok(exchRes.data.return_record.shrinkage_cost_minor > 0);
  assertJournalBalanced(sqlite, 'biz_com_a', exchRes.data.return_record.journal_id);

  const goodReason = await apiJson(env, 'tok_com_a', '/api/v2/commerce/return-reasons', {
    method: 'POST',
    idempotencyKey: 'rr_good_stock',
    body: {
      reason_code: 'GOOD_STOCK',
      label: 'Good stock returned',
      restock_allowed: true,
      shrinkage_account_code: '5105',
      kra_rfd_rsn_cd: '05',
    },
  });
  assert.equal(goodReason.status, 201);
  const oilStockBeforeReturn = Number(
    (sqlite.prepare(
      `SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_com_a' AND sku_id = 'sku_oil'`
    ).get() as { qty: number }).qty
  );
  const restockReadStart = db.getQueryLog().length;
  const restockRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/returns', {
    method: 'POST',
    idempotencyKey: 'ret_restock_batch',
    body: {
      return_kind: 'RETURN',
      original_order_id: order.id,
      customer_id: custId,
      reason_code: 'GOOD_STOCK',
      refund_method: 'cash',
      return_lines: [
        { sku_id: 'sku_oil', qty: 1, unit_price_minor: 30000 },
        { sku_id: 'sku_oil', qty: 2, unit_price_minor: 30000 },
      ],
    },
  });
  assert.equal(restockRes.status, 201, JSON.stringify(restockRes.data));
  const restockReadSql = db.getQueryLog().slice(restockReadStart);
  assert.equal(
    restockReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus\s+WHERE business_id = \? AND id IN \(/i.test(sql)).length,
    1,
    'multi-line sales return should prefetch distinct SKU valuation metadata once'
  );
  assert.equal(
    restockReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus WHERE business_id = \? AND id = \? LIMIT 1/i.test(sql)).length,
    0,
    'sales return must not read SKU valuation metadata once per returned line'
  );
  const oilStockAfterReturn = Number(
    (sqlite.prepare(
      `SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_com_a' AND sku_id = 'sku_oil'`
    ).get() as { qty: number }).qty
  );
  assert.equal(oilStockAfterReturn, oilStockBeforeReturn + 3, 'both same-SKU return lines must be restocked');

  // 7. Van Sales & Route Accounting Cycle: Route -> Load -> Sell -> Return -> Reconcile
  const vRoute = await apiJson(env, 'tok_com_a', '/api/v2/commerce/van-routes', {
    method: 'POST',
    idempotencyKey: 'vr_1',
    body: {
      route_code: 'VAN-01',
      name: 'Thika Road Route',
      vehicle_plate: 'KDL 123A',
      territory_id: territoryId,
      rep_id: repId,
    },
  });
  assert.equal(vRoute.status, 201);

  const vLoad = await apiJson(env, 'tok_com_a', '/api/v2/commerce/van-loads', {
    method: 'POST',
    idempotencyKey: 'vl_1',
    body: {
      route_id: vRoute.data.route.id,
      rep_id: repId,
      lines: [
        { sku_id: 'sku_oil', qty: 10 },
        { sku_id: 'sku_rice', qty: 5 },
      ],
    },
  });
  assert.equal(vLoad.status, 201);
  const loadId = vLoad.data.load.id;
  assertJournalBalanced(sqlite, 'biz_com_a', vLoad.data.load.load_journal_id);

  const vSell = await apiJson(env, 'tok_com_a', `/api/v2/commerce/van-loads/${loadId}/sell`, {
    method: 'POST',
    idempotencyKey: 'vs_1',
    body: {
      payment_method: 'cash',
      lines: [
        { sku_id: 'sku_oil', qty: 6 },
        { sku_id: 'sku_rice', qty: 2 },
      ],
    },
  });
  assert.equal(vSell.status, 201);
  assertJournalBalanced(sqlite, 'biz_com_a', vSell.data.sale.journal_id);

  const oilBeforeVanReturn = Number(
    (sqlite.prepare(
      `SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_com_a' AND sku_id = 'sku_oil'`
    ).get() as { qty: number }).qty
  );
  const riceBeforeVanReturn = Number(
    (sqlite.prepare(
      `SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_com_a' AND sku_id = 'sku_rice'`
    ).get() as { qty: number }).qty
  );
  const vanReturnReadStart = db.getQueryLog().length;
  const vReturn = await apiJson(env, 'tok_com_a', `/api/v2/commerce/van-loads/${loadId}/return`, {
    method: 'POST',
    idempotencyKey: 'vret_1',
    body: {
      lines: [
        { sku_id: 'sku_oil', returned_qty: 1, damaged_qty: 0 },
        { sku_id: 'sku_oil', returned_qty: 2, damaged_qty: 1 },
        { sku_id: 'sku_rice', returned_qty: 3, damaged_qty: 0 },
      ],
    },
  });
  assert.equal(vReturn.status, 200);
  assert.equal(vReturn.data.status, 'RETURNED');
  const vanReturnReadSql = db.getQueryLog().slice(vanReturnReadStart);
  assert.equal(
    vanReturnReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus\\s+WHERE business_id = \\? AND id IN \\(/i.test(sql)).length,
    1,
    'van return should prefetch all distinct returned SKUs with one set-wise valuation read'
  );
  assert.equal(
    vanReturnReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus WHERE business_id = \\? AND id = \\? LIMIT 1/i.test(sql)).length,
    0,
    'van return must not read SKU valuation metadata once per return line'
  );
  const oilAfterVanReturn = Number(
    (sqlite.prepare(
      `SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_com_a' AND sku_id = 'sku_oil'`
    ).get() as { qty: number }).qty
  );
  const riceAfterVanReturn = Number(
    (sqlite.prepare(
      `SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_com_a' AND sku_id = 'sku_rice'`
    ).get() as { qty: number }).qty
  );
  assert.equal(oilAfterVanReturn, oilBeforeVanReturn + 3, 'both same-SKU good return lines must be received');
  assert.equal(riceAfterVanReturn, riceBeforeVanReturn + 3);

  // Cash short by 1000 minor (KES 10) -> posts balanced variance journal
  const expectedCash = vSell.data.sale.cash_received_minor;
  const vRec = await apiJson(env, 'tok_com_a', `/api/v2/commerce/van-loads/${loadId}/reconcile`, {
    method: 'POST',
    idempotencyKey: 'vrec_1',
    body: {
      cash_remitted_minor: Math.max(0, expectedCash - 1000),
    },
  });
  assert.equal(vRec.status, 200);
  assert.equal(vRec.data.status, 'RECONCILED');
  assert.equal(vRec.data.cash_variance_minor, -1000);

  // 8. Reports: Gross Margin, Category Profitability, Basket Analysis
  const gmRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/reports/gross-margin');
  assert.equal(gmRes.status, 200);
  assert.ok(gmRes.data.rows.length >= 2);
  assert.ok(gmRes.data.summary.gross_profit_minor > 0);

  const catRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/reports/category-profitability');
  assert.equal(catRes.status, 200);
  assert.ok(catRes.data.categories.length >= 2);

  const basketRes = await apiJson(env, 'tok_com_a', '/api/v2/commerce/reports/basket-analysis');
  assert.equal(basketRes.status, 200);
  assert.equal(basketRes.data.report.order_count, 1);
  assert.equal(basketRes.data.report.top_pairs.length, 1);

  // 9. Tenancy isolation: Business B cannot see Business A orders, loads, or mutate Business A data
  const bOrders = await apiJson(env, 'tok_com_b', '/api/v2/commerce/orders');
  assert.equal(bOrders.status, 200);
  assert.equal(bOrders.data.orders.length, 0);

  const bCrossTenant = await apiJson(
    env,
    'tok_com_b',
    `/api/v2/commerce/orders?business_id=biz_com_a`
  );
  assert.equal(bCrossTenant.status, 403);
});

test('Commerce loyalty auto-seeds default policy on direct orders and rejects walk-in redemptions', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_loy_c', username: 'gamma_mart', token: 'tok_loy_c' });
  seedSkuWithStock(sqlite, {
    businessId: 'biz_loy_c',
    username: 'gamma_mart',
    skuId: 'sku_sugar',
    skuCode: 'SUG-2K',
    name: 'Sugar 2kg',
    category: 'Pantry',
    costMinor: 20000,
    sellMinor: 35000,
    qty: 50,
  });

  const custRes = await apiJson(env, 'tok_loy_c', '/api/v2/ar/customers', {
    method: 'POST',
    idempotencyKey: 'loy_c_cust',
    body: { name: 'Grace Wanjiru', phone: '254701000222' },
  });
  assert.equal(custRes.status, 201);
  const custId = custRes.data.customer.id as string;

  // Walk-in redemption must fail loudly instead of silently zeroing points
  const walkinRedeem = await apiJson(env, 'tok_loy_c', '/api/v2/commerce/orders', {
    method: 'POST',
    idempotencyKey: 'loy_c_walkin_red',
    body: {
      channel: 'RETAIL',
      payment_method: 'cash',
      loyalty_redeem_points: 5,
      lines: [{ sku_id: 'sku_sugar', qty: 1 }],
    },
  });
  assert.equal(walkinRedeem.status, 400);
  assert.equal(walkinRedeem.data.error?.code, 'CUSTOMER_REQUIRED');

  // Direct Commerce order without hitting CRM routes first still auto-seeds loyalty rule and earns points
  const cashOrder = await apiJson(env, 'tok_loy_c', '/api/v2/commerce/orders', {
    method: 'POST',
    idempotencyKey: 'loy_c_cash_1',
    body: {
      channel: 'RETAIL',
      customer_id: custId,
      payment_method: 'cash',
      lines: [{ sku_id: 'sku_sugar', qty: 2 }], // 70,000 minor -> 7 default loyalty points
    },
  });
  assert.equal(cashOrder.status, 201);
  assert.equal(cashOrder.data.order.loyalty_earned_points, 7);

  const seededRuleCount = sqlite
    .prepare('SELECT COUNT(*) AS cnt FROM loyalty_rules WHERE business_id = ?')
    .get('biz_loy_c') as { cnt: number };
  assert.equal(seededRuleCount.cnt, 1);
});
