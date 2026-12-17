import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { runScheduledJobsBatch } from '../worker/modules/jobs/scheduled.ts';
import {
  assessPriceFreshness,
  buildSponsoredPlacementsFromInput,
  buildSubstitutionSuggestions,
  optimizeBasketV2,
  resolveEffectivePriceIntelligenceConfig,
  scoreMarketOffer,
  sortOffersOrganically,
  summarizePriceHistory,
} from '../src/shared/priceIntelligence/engine.ts';
import type {
  CanonicalSubstituteRecord,
  PriceIntelligenceRuleRecord,
  PriceObservationRecord,
  RawMarketOfferInput,
} from '../src/shared/priceIntelligence/types.ts';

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
      const row = sqlite.prepare(sql).get(...(bound as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<
        Record<string, unknown>
      >;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{
        success: boolean;
        results?: unknown[];
        meta?: { changes?: number };
      }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(boundArgs(st.bound))) as Array<
              Record<string, unknown>
            >;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(boundArgs(st.bound))) as {
              changes?: number;
            };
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

function boundArgs(bound: unknown[]): never[] {
  return bound as never[];
}

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedAccount(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; role?: 'consumer' | 'vendor' | 'admin' }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const isAdmin = role === 'admin' ? 1 : 0;
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Mart`,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    branch_ids: ['main'],
  });
  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      isAdmin,
      role,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );
  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'test-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  if (role !== 'consumer') {
    sqlite
      .prepare(
        `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(`org_${opts.uid}`, opts.uid, `${opts.username} Org`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Ltd`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, ?, ?)`
      )
      .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, `${opts.username} Mart`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
      )
      .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
  }
}

async function callApi(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    token?: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts.method === 'POST' || opts.method === 'PATCH') {
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`https://worker.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.method === 'POST' || opts.method === 'PATCH' ? JSON.stringify(opts.body || {}) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  return { status: res.status, data };
}

test('effective-dated price rules and freshness decay discount stale prices', () => {
  const rules: PriceIntelligenceRuleRecord[] = [
    {
      id: 'r1',
      business_id: '*',
      branch_id: '*',
      rule_key: 'FRESHNESS_LIVE_MAX_HOURS',
      value_int: 24,
      unit: 'hours',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
    },
    {
      id: 'r2',
      business_id: 'biz_1',
      branch_id: 'main',
      rule_key: 'FRESHNESS_STALE_PENALTY_BPS',
      value_int: 1500,
      unit: 'bps',
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
  ];

  const cfg = resolveEffectivePriceIntelligenceConfig(rules, {
    business_id: 'biz_1',
    branch_id: 'main',
    as_of_date: '2026-06-01',
  });
  assert.equal(cfg.live_max_hours, 24);
  assert.equal(cfg.stale_penalty_bps, 1500);
  assert.equal(cfg.resolved_from_db, true);

  const asOfIso = '2026-06-15T12:00:00.000Z';
  const liveAssess = assessPriceFreshness({
    quoted_price_minor: 20000,
    last_updated_at: '2026-06-15T10:00:00.000Z',
    as_of_iso: asOfIso,
    config: cfg,
  });
  assert.equal(liveAssess.tier, 'LIVE');
  assert.equal(liveAssess.penalty_bps, 0);
  assert.equal(liveAssess.freshness_adjusted_price_minor, 20000);

  // 15 days old (360h) -> STALE tier -> +15% penalty
  const staleAssess = assessPriceFreshness({
    quoted_price_minor: 19000,
    last_updated_at: '2026-05-31T12:00:00.000Z',
    as_of_iso: asOfIso,
    config: cfg,
  });
  assert.equal(staleAssess.tier, 'STALE');
  assert.equal(staleAssess.penalty_bps, 1500);
  assert.equal(staleAssess.freshness_adjusted_price_minor, 21850);

  // Organic sorting ranks fresher live 200 KES offer BEFORE stale 190 KES offer (adjusted 218.50 KES)
  const offers: RawMarketOfferInput[] = [
    {
      id: 'off_stale_sponsored',
      canonical_id: 'can_oil_2l',
      product_name: 'Elianto Corn Oil 2L',
      business_id: 'b_stale',
      shop_name: 'Old Price Mart',
      listing_type: 'direct_vendor',
      price_minor: 19000,
      reported_available_qty: 10,
      last_updated_at: '2026-05-31T12:00:00.000Z',
      is_sponsored: true,
    },
    {
      id: 'off_live_organic',
      canonical_id: 'can_oil_2l',
      product_name: 'Elianto Corn Oil 2L',
      business_id: 'b_live',
      shop_name: 'Fresh Mart',
      listing_type: 'direct_vendor',
      price_minor: 20000,
      reported_available_qty: 10,
      last_updated_at: '2026-06-15T11:00:00.000Z',
      is_sponsored: false,
    },
    {
      id: 'off_oos_sponsored',
      canonical_id: 'can_oil_2l',
      product_name: 'Elianto Corn Oil 2L',
      business_id: 'b_oos',
      shop_name: 'Empty Sponsored Mart',
      listing_type: 'direct_vendor',
      price_minor: 15000,
      reported_available_qty: 0,
      last_updated_at: '2026-06-15T11:30:00.000Z',
      is_sponsored: true,
    },
  ];
  const scored = offers.map((o) => scoreMarketOffer(o, cfg, asOfIso));
  const sorted = sortOffersOrganically(scored, 'freshness_adjusted_price');
  assert.equal(sorted[0].id, 'off_live_organic');
  assert.equal(sorted[1].id, 'off_stale_sponsored');
  assert.equal(sorted[2].id, 'off_oos_sponsored');

  // Sponsored placement explicitly labeled 'Sponsored' and isolated
  const sponsored = buildSponsoredPlacementsFromInput({
    sponsoredOffers: sorted.filter((o) => o.is_sponsored),
  });
  assert.equal(sponsored.length, 2);
  assert.equal(sponsored[0].sponsored_label, 'Sponsored');
});

test('price history summary and substitution unit conversion work accurately', () => {
  const obs: PriceObservationRecord[] = [
    {
      id: '1',
      canonical_id: 'can_sugar_2kg',
      business_id: 'b1',
      branch_id: 'main',
      listing_type: 'direct_vendor',
      shop_name: 'Shop 1',
      currency: 'KES',
      price_minor: 34000,
      effective_price_minor: 34000,
      availability_status: 'IN_STOCK',
      is_sponsored: false,
      source_kind: 'LISTING_UPDATE',
      observed_at: '2026-06-01T10:00:00Z',
    },
    {
      id: '2',
      canonical_id: 'can_sugar_2kg',
      business_id: 'b2',
      branch_id: 'main',
      listing_type: 'direct_vendor',
      shop_name: 'Shop 2',
      currency: 'KES',
      price_minor: 32000,
      effective_price_minor: 30000,
      promo_price_minor: 30000,
      availability_status: 'IN_STOCK',
      is_sponsored: false,
      source_kind: 'POS_SYNC',
      observed_at: '2026-06-10T10:00:00Z',
    },
  ];
  const hist = summarizePriceHistory('can_sugar_2kg', obs);
  assert.equal(hist.min_price_minor, 30000);
  assert.equal(hist.max_price_minor, 34000);
  assert.equal(hist.trend_direction, 'DOWN');
  assert.equal(hist.change_pct_bps, -1176);

  const cfg = resolveEffectivePriceIntelligenceConfig([]);
  const subRecords: CanonicalSubstituteRecord[] = [
    {
      id: 'sub1',
      canonical_id: 'can_sugar_2kg',
      substitute_canonical_id: 'can_sugar_1kg',
      relation_type: 'PACK_SIZE_EQUIVALENT',
      unit_conversion_factor_milli: 500, // 1kg pack = 0.5x of 2kg target
      similarity_bps: 9200,
      bidirectional: 1,
      reason: 'Two 1kg packs equal one 2kg bag',
      effective_from: '2025-01-01',
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      substitute_standard_name: 'Kabras Sugar 1kg',
    },
  ];
  const subOffers = [
    scoreMarketOffer(
      {
        id: 'o_1kg',
        canonical_id: 'can_sugar_1kg',
        product_name: 'Kabras Sugar 1kg',
        unit: '1kg',
        business_id: 'b3',
        shop_name: 'QuickMart',
        listing_type: 'direct_vendor',
        price_minor: 14500, // 145 KES -> 290 KES for 2kg equiv!
        reported_available_qty: 20,
        last_updated_at: '2026-06-15T10:00:00Z',
      },
      cfg,
      '2026-06-15T11:00:00Z'
    ),
  ];

  const suggestions = buildSubstitutionSuggestions({
    canonical_id: 'can_sugar_2kg',
    target_name: 'Mumias Sugar 2kg',
    reference_price_minor: 32000,
    db_substitutes: subRecords,
    candidate_offers: subOffers,
    as_of_date: '2026-06-15',
  });
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].unit_normalized_price_minor, 29000);
  assert.equal(suggestions[0].estimated_savings_minor, 3000);
});

test('Basket Optimiser v2 weighs single-shop vs split savings against transit fares', () => {
  const asOfIso = '2026-06-15T12:00:00.000Z';

  // Scenario A: Splitting saves only KES 30 on shelf prices, but requires Nairobi CBD <-> Westlands extra fare (~KES 50+ per leg) -> SINGLE_SHOP_BETTER
  const offersSmallSaving: RawMarketOfferInput[] = [
    {
      id: 'cbd_oil',
      canonical_id: 'can_oil',
      product_name: 'Cooking Oil 2L',
      business_id: 'biz_cbd',
      shop_name: 'CBD Wholesale',
      county: 'Nairobi',
      town: 'Nairobi CBD',
      listing_type: 'direct_vendor',
      price_minor: 52000,
      reported_available_qty: 12,
      last_updated_at: asOfIso,
    },
    {
      id: 'cbd_flour',
      canonical_id: 'can_flour',
      product_name: 'Maize Flour 2kg',
      business_id: 'biz_cbd',
      shop_name: 'CBD Wholesale',
      county: 'Nairobi',
      town: 'Nairobi CBD',
      listing_type: 'direct_vendor',
      price_minor: 18000,
      reported_available_qty: 20,
      last_updated_at: asOfIso,
    },
    {
      id: 'west_flour',
      canonical_id: 'can_flour',
      product_name: 'Maize Flour 2kg',
      business_id: 'biz_west',
      shop_name: 'Westlands Fresh',
      county: 'Nairobi',
      town: 'Westlands',
      listing_type: 'direct_vendor',
      price_minor: 15000, // 30 KES cheaper
      reported_available_qty: 20,
      last_updated_at: asOfIso,
    },
    {
      id: 'west_oil',
      canonical_id: 'can_oil',
      product_name: 'Cooking Oil 2L',
      business_id: 'biz_west',
      shop_name: 'Westlands Fresh',
      county: 'Nairobi',
      town: 'Westlands',
      listing_type: 'direct_vendor',
      price_minor: 65000,
      reported_available_qty: 20,
      last_updated_at: asOfIso,
    },
  ];

  const smallRes = optimizeBasketV2({
    demand_items: [
      { id: 'd1', product: 'Cooking Oil 2L', canonical_id: 'can_oil', qty: 1 },
      { id: 'd2', product: 'Maize Flour 2kg', canonical_id: 'can_flour', qty: 1 },
    ],
    offers: offersSmallSaving,
    origin: { county: 'Nairobi', town: 'Nairobi CBD' },
    transport_mode: 'boda',
    as_of_iso: asOfIso,
  });
  assert.equal(smallRes.justification.worth_extra_trip, false);
  assert.equal(smallRes.justification.verdict, 'SINGLE_SHOP_BETTER');
  assert.ok(smallRes.justification.extra_transport_cost_minor > smallRes.justification.gross_goods_savings_minor);

  // Scenario B: Splitting across two nearby Westlands shops saves KES 400 with minimal extra fare -> SPLIT_RECOMMENDED
  const offersBigSaving: RawMarketOfferInput[] = [
    {
      id: 'w1_oil',
      canonical_id: 'can_oil',
      product_name: 'Cooking Oil 2L',
      business_id: 'biz_w1',
      shop_name: 'Westlands Mart A',
      county: 'Nairobi',
      town: 'Westlands',
      listing_type: 'direct_vendor',
      price_minor: 50000,
      reported_available_qty: 10,
      last_updated_at: asOfIso,
    },
    {
      id: 'w1_rice',
      canonical_id: 'can_rice',
      product_name: 'Pishori Rice 5kg',
      business_id: 'biz_w1',
      shop_name: 'Westlands Mart A',
      county: 'Nairobi',
      town: 'Westlands',
      listing_type: 'direct_vendor',
      price_minor: 140000, // 1400 KES
      reported_available_qty: 10,
      last_updated_at: asOfIso,
    },
    {
      id: 'w2_rice',
      canonical_id: 'can_rice',
      product_name: 'Pishori Rice 5kg',
      business_id: 'biz_w2',
      shop_name: 'Westlands Millers B',
      county: 'Nairobi',
      town: 'Westlands',
      listing_type: 'direct_vendor',
      price_minor: 100000, // 1000 KES -> saves 400 KES!
      reported_available_qty: 10,
      last_updated_at: asOfIso,
    },
    {
      id: 'w2_oil',
      canonical_id: 'can_oil',
      product_name: 'Cooking Oil 2L',
      business_id: 'biz_w2',
      shop_name: 'Westlands Millers B',
      county: 'Nairobi',
      town: 'Westlands',
      listing_type: 'direct_vendor',
      price_minor: 95000,
      reported_available_qty: 10,
      last_updated_at: asOfIso,
    },
  ];

  const bigRes = optimizeBasketV2({
    demand_items: [
      { id: 'd1', product: 'Cooking Oil 2L', canonical_id: 'can_oil', qty: 1 },
      { id: 'd2', product: 'Pishori Rice 5kg', canonical_id: 'can_rice', qty: 1 },
    ],
    offers: offersBigSaving,
    origin: { county: 'Nairobi', town: 'Westlands' },
    transport_mode: 'walk',
    as_of_iso: asOfIso,
  });
  assert.equal(bigRes.justification.worth_extra_trip, true);
  assert.equal(bigRes.justification.verdict, 'SPLIT_RECOMMENDED');
  assert.equal(bigRes.justification.gross_goods_savings_minor, 40000);
});

test('Worker API enforces tenancy/idempotency, evaluates price alerts via D1 jobs without duplicates, and serves Basket v2', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'seller_a', username: 'SellerA', token: 'tok_a', role: 'vendor' });
  seedAccount(sqlite, { uid: 'seller_b', username: 'SellerB', token: 'tok_b', role: 'vendor' });
  seedAccount(sqlite, { uid: 'buyer_1', username: 'BuyerOne', token: 'tok_buyer', role: 'consumer' });

  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO canonical_catalog (
        id, name, canonical_key, department, category, brand, unit, ref_price,
        standard_name, unit_of_measure, ref_price_minor, verification_status, status, created_at, updated_at
      ) VALUES ('can_sugar_2kg', 'Mumias Sugar 2kg', 'mumias sugar 2kg', 'Pantry', 'Sugar', 'Mumias', '2kg', 340, 'Mumias Sugar 2kg', '2kg', 34000, 'NEEDS_VERIFICATION', 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_network_listings (
        id, business_id, branch_id, canonical_id, listing_type, seller_identifier, seller_description,
        shop_name, county, town, currency, price_minor, promo_price_minor,
        platform_controlled_stock, stock_control_mode, reported_available_qty,
        disclosure_text, status, is_sponsored, last_price_verified_at, created_at, updated_at
      ) VALUES
      ('lst_a', 'seller_a', 'main', 'can_sugar_2kg', 'direct_vendor', 'SKU-A', 'Mumias Sugar 2kg', 'SellerA Mart', 'Nairobi', 'Westlands', 'KES', 34000, NULL, 1, 'SELLER_POS_CONTROLLED', 25, 'Seller POS stock', 'ACTIVE', 0, ?, ?, ?),
      ('lst_b', 'seller_b', 'main', 'can_sugar_2kg', 'partner', 'SKU-B', 'Mumias Sugar 2kg', 'SellerB Mart', 'Nairobi', 'Nairobi CBD', 'KES', 36000, NULL, 0, 'PARTNER_EXTERNAL_UNCONTROLLED', 12, 'Partner stock', 'ACTIVE', 1, ?, ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso, nowIso, nowIso);

  // Resource authorization: price rules must remain isolated by tenant, branch and idempotency scope.
  const sellerProfileRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
    .get('seller_a') as { vendor_profile: string };
  const sellerProfile = JSON.parse(sellerProfileRow.vendor_profile) as Record<string, unknown>;
  sellerProfile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
    .run(JSON.stringify(sellerProfile), 'seller_a');
  sqlite.prepare(`
    INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES ('seller_a', 'branch_b', 'ent_seller_a', 'BR-B', 'Branch B', 0, 1, ?, ?)
  `).run(nowIso, nowIso);

  const mainRuleWrite = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/rules',
    token: 'tok_a',
    idempotencyKey: 'shared-price-rule-key',
    body: {
      branch_id: 'main',
      rule_key: 'FRESHNESS_LIVE_MAX_HOURS',
      value_int: 36,
      unit: 'hours',
      effective_from: '2026-12-01',
    },
  });
  const branchBRuleWrite = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/rules',
    token: 'tok_a',
    idempotencyKey: 'shared-price-rule-key',
    body: {
      branch_id: 'branch_b',
      rule_key: 'FRESHNESS_LIVE_MAX_HOURS',
      value_int: 48,
      unit: 'hours',
      effective_from: '2026-12-01',
    },
  });
  assert.equal(mainRuleWrite.status, 201, JSON.stringify(mainRuleWrite.data));
  assert.equal(branchBRuleWrite.status, 201, JSON.stringify(branchBRuleWrite.data));
  const priceRuleRows = sqlite.prepare(
    `SELECT branch_id, value_int FROM price_intelligence_rules
     WHERE business_id = 'seller_a' AND rule_key = 'FRESHNESS_LIVE_MAX_HOURS'
       AND effective_from = '2026-12-01' ORDER BY branch_id`
  ).all() as Array<{ branch_id: string; value_int: number }>;
  assert.deepEqual(priceRuleRows.map((row) => ({ ...row })), [
    { branch_id: 'branch_b', value_int: 48 },
    { branch_id: 'main', value_int: 36 },
  ]);

  const branchBReplay = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/rules',
    token: 'tok_a',
    idempotencyKey: 'shared-price-rule-key',
    body: {
      branch_id: 'branch_b',
      rule_key: 'FRESHNESS_LIVE_MAX_HOURS',
      value_int: 72,
      unit: 'hours',
      effective_from: '2026-12-01',
    },
  });
  assert.equal(branchBReplay.status, 200, JSON.stringify(branchBReplay.data));
  assert.equal(
    (branchBReplay.data.rule as { value_int: number }).value_int,
    48,
    'same-branch replay must return the original result rather than apply a changed payload'
  );
  const foreignPriceRule = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/rules',
    token: 'tok_a',
    idempotencyKey: 'foreign-price-rule',
    body: {
      business_id: 'seller_b',
      branch_id: 'main',
      rule_key: 'FRESHNESS_LIVE_MAX_HOURS',
      value_int: 72,
      unit: 'hours',
      effective_from: '2026-12-01',
    },
  });
  assert.equal(foreignPriceRule.status, 403);

  // 1. Verify rules read back NEEDS_VERIFICATION
  const rulesRes = await callApi(env, { method: 'GET', path: '/api/v2/price-intelligence/rules' });
  assert.equal(rulesRes.status, 200);
  const config = rulesRes.data.config as { verification_status: string };
  assert.equal(config.verification_status, 'NEEDS_VERIFICATION');

  // 2. Tenancy enforcement: seller_a cannot submit an observation claiming business_id = seller_b
  const badTenant = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/observations',
    token: 'tok_a',
    idempotencyKey: 'obs_bad_tenant',
    body: {
      business_id: 'seller_b',
      canonical_id: 'can_sugar_2kg',
      shop_name: 'SellerB Mart',
      price_minor: 29500,
    },
  });
  assert.equal(badTenant.status, 403);

  // 3. Buyer sets a TARGET_PRICE alert at KES 300.00 (30000 minor)
  const alertCreate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/alerts',
    token: 'tok_buyer',
    idempotencyKey: 'buyer_alert_1',
    body: {
      canonical_id: 'can_sugar_2kg',
      product_name_snapshot: 'Mumias Sugar 2kg',
      alert_type: 'TARGET_PRICE',
      target_price_minor: 30000,
      baseline_price_minor: 34000,
      county: 'Nairobi',
      channel: 'in_app',
    },
  });
  assert.equal(alertCreate.status, 201);

  // 4. Seller A drops price to KES 290.00 (29000 minor) -> updates listing & enqueues price_alert_eval job
  const obsCreate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/observations',
    token: 'tok_a',
    idempotencyKey: 'obs_drop_1',
    body: {
      canonical_id: 'can_sugar_2kg',
      listing_id: 'lst_a',
      shop_name: 'SellerA Mart',
      county: 'Nairobi',
      town: 'Westlands',
      price_minor: 29000,
      availability_status: 'IN_STOCK',
      reported_available_qty: 20,
      source_kind: 'POS_SYNC',
    },
  });
  assert.equal(obsCreate.status, 201);
  assert.ok(obsCreate.data.alert_eval_job_id);

  // Idempotent replay does NOT double-write canonical_price_history
  const obsReplay = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/observations',
    token: 'tok_a',
    idempotencyKey: 'obs_drop_1',
    body: {
      canonical_id: 'can_sugar_2kg',
      listing_id: 'lst_a',
      shop_name: 'SellerA Mart',
      price_minor: 29000,
    },
  });
  assert.equal(obsReplay.status, 200);
  assert.equal(obsReplay.data.ok, true);
  const histCnt = sqlite
    .prepare('SELECT COUNT(*) AS cnt FROM canonical_price_history WHERE canonical_id = ?')
    .get('can_sugar_2kg') as { cnt: number };
  assert.equal(histCnt.cnt, 1);

  // 5. Run scheduled jobs batch twice: pass 1 runs price_alert_eval -> enqueues price_alert_dispatch -> pass 2 delivers notification
  const evalIso = new Date(Date.now() + 1000).toISOString();
  await runScheduledJobsBatch(env, { maxJobs: 10, nowIso: evalIso });
  await runScheduledJobsBatch(env, { maxJobs: 10, nowIso: evalIso });
  // Extra third pass must NOT deliver duplicate notification
  await runScheduledJobsBatch(env, { maxJobs: 10, nowIso: evalIso });

  const buyerAlertsRes = await callApi(env, {
    method: 'GET',
    path: '/api/v2/price-intelligence/alerts',
    token: 'tok_buyer',
  });
  assert.equal(buyerAlertsRes.status, 200);
  const deliveries = buyerAlertsRes.data.deliveries as Array<{
    triggered_price_minor: number;
    shop_name: string;
  }>;
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].triggered_price_minor, 29000);
  assert.equal(deliveries[0].shop_name, 'SellerA Mart');

  // 6. History & Basket Optimiser v2 endpoints return organic offers + isolated Sponsored placements
  const histRes = await callApi(env, {
    method: 'GET',
    path: '/api/v2/price-intelligence/history?canonical_id=can_sugar_2kg',
  });
  assert.equal(histRes.status, 200);
  const offers = histRes.data.offers as Array<{ id: string; is_sponsored: boolean; sponsored_label: string | null }>;
  assert.equal(offers[0].id, 'lst_a');
  const sponsored = histRes.data.sponsored_placements as Array<{ sponsored_label: string }>;
  assert.ok(sponsored.some((s) => s.sponsored_label === 'Sponsored'));

  const boptRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/price-intelligence/basket-optimize',
    body: {
      items: [{ id: 'i1', product: 'Mumias Sugar 2kg', canonical_id: 'can_sugar_2kg', qty: 2 }],
      origin: { county: 'Nairobi', town: 'Westlands' },
      transport_mode: 'matatu',
    },
  });
  assert.equal(boptRes.status, 200);
  assert.equal(boptRes.data.ok, true);
  assert.ok(Array.isArray(boptRes.data.single_shop_options));
});
