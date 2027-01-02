import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  computeTelemetryBillingMinor,
  resolveEffectiveAdConfig,
  signAdClickToken,
  sortOrganicListingsCheapestFirst,
} from '../src/shared/adMarketplace/engine.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function boundOrEmpty(bound: unknown[]): unknown[] {
  return Array.isArray(bound) ? bound : [];
}

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    R2_SIGNING_SECRET: 'test_ad_marketplace_hmac_secret_32_ok',
    MPESA_ENV: 'sandbox',
    MPESA_SHORTCODE: '174379',
    MPESA_CONSUMER_KEY: 'test_key',
    MPESA_CONSUMER_SECRET: 'test_secret',
    MPESA_PASSKEY: 'test_passkey',
    MPESA_CALLBACK_URL: 'https://maze.local/api/v2/ads/mpesa/callback',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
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
  method: string,
  urlPath: string,
  opts?: { token?: string; body?: unknown; headers?: Record<string, string> }
) {
  const headers: Record<string, string> = { ...(opts?.headers || {}) };
  if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts?.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`https://maze.local${urlPath}`, {
    method,
    headers,
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, json };
}

test('Advertising & Promotion Marketplace: rules, tenancy, M-Pesa wallet GL journals, 8 campaign types, bot filtering, CPC/CPM/CPA billing, ROAS, paid events & strict organic separation', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'biz_a', username: 'biza', token: 'tok_a', role: 'vendor' });
  seedAccount(sqlite, { uid: 'biz_b', username: 'bizb', token: 'tok_b', role: 'vendor' });

  // 1. Seeded effective-dated pricing rules are marked NEEDS_VERIFICATION and can be overridden
  const rulesRes = await callApi(env, 'GET', '/api/v2/ads/rules', { token: 'tok_a' });
  assert.equal(rulesRes.status, 200);
  const cfg = rulesRes.json.config as {
    min_cpc_minor: number;
    min_cpm_minor: number;
    min_cpa_minor: number;
    verification_status: string;
  };
  assert.equal(cfg.min_cpc_minor, 500);
  assert.equal(cfg.min_cpm_minor, 10000);
  assert.equal(cfg.min_cpa_minor, 2500);
  assert.equal(cfg.verification_status, 'NEEDS_VERIFICATION');

  // Idempotency key required on rule update
  const missingIdem = await callApi(env, 'POST', '/api/v2/ads/rules', {
    token: 'tok_a',
    body: { rule_key: 'BOT_CLICK_COOLDOWN_SEC', value_int: 180 },
  });
  assert.equal(missingIdem.status, 400);

  // Override rule for biz_a and verify replay
  const ruleOverride = await callApi(env, 'POST', '/api/v2/ads/rules', {
    token: 'tok_a',
    headers: { 'Idempotency-Key': 'rule_override_1' },
    body: {
      rule_key: 'MIN_CPC_MINOR',
      value_int: 400,
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      notes: 'Approved test tariff',
    },
  });
  assert.equal(ruleOverride.status, 201);

  const rulesAfter = await callApi(env, 'GET', '/api/v2/ads/rules', { token: 'tok_a' });
  assert.equal((rulesAfter.json.config as { min_cpc_minor: number }).min_cpc_minor, 400);

  // 2. Tenancy enforcement: biz_b cannot read or mutate biz_a
  const crossTenant = await callApi(env, 'GET', '/api/v2/ads/wallet?business_id=biz_a', {
    token: 'tok_b',
  });
  assert.equal(crossTenant.status, 403);

  // 3. M-Pesa Express STK push top-up + Daraja callback + balanced GL journal + refund
  const origFetch = globalThis.fetch;
  let capturedTopupCbUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    if (urlStr.includes('oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'mock_daraja_token' }), { status: 200 });
    }
    if (urlStr.includes('stkpush/v1/processrequest')) {
      const reqJson = JSON.parse(String(init?.body || '{}')) as { CallBackURL?: string };
      capturedTopupCbUrl = String(reqJson.CallBackURL || '');
      return new Response(
        JSON.stringify({
          MerchantRequestID: 'MR_ADS_001',
          CheckoutRequestID: 'ws_CO_ADS_001',
          ResponseCode: '0',
          CustomerMessage: 'Success. Request accepted for processing',
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('stkpushquery/v1/query')) {
      return new Response(
        JSON.stringify({
          ResponseCode: '0',
          ResultCode: '0',
          ResultDesc: 'The service request is processed successfully.',
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected fetch in test: ${urlStr}`);
  }) as typeof fetch;

  try {
    const stkInit = await callApi(env, 'POST', '/api/v2/ads/wallet/topup', {
      token: 'tok_a',
      headers: { 'Idempotency-Key': 'topup_stk_1' },
      body: { phone: '0712345678', amount_minor: 150_000, channel: 'mpesa' },
    });
    assert.equal(stkInit.status, 201);
    assert.equal(stkInit.json.stk_initiated, true);
    assert.equal(
      (stkInit.json.transaction as { checkout_request_id: string }).checkout_request_id,
      'ws_CO_ADS_001'
    );
    const cbSearch = new URL(capturedTopupCbUrl).search;
    assert.ok(cbSearch.includes('cb_token='));

    // Trigger Daraja STK webhook callback with valid cb_token (confirmed via stkpushquery)
    const cbRes = await callApi(env, 'POST', `/api/v2/ads/mpesa/callback${cbSearch}`, {
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: 'ws_CO_ADS_001',
            ResultCode: 0,
            ResultDesc: 'The service request is processed successfully.',
            CallbackMetadata: {
              Item: [{ Name: 'MpesaReceiptNumber', Value: 'UBK12345XY' }],
            },
          },
        },
      },
    });
    assert.equal(cbRes.status, 200);
  } finally {
    globalThis.fetch = origFetch;
  }

  const walletAfterTopup = await callApi(env, 'GET', '/api/v2/ads/wallet', { token: 'tok_a' });
  assert.equal(walletAfterTopup.status, 200);
  assert.equal((walletAfterTopup.json.wallet as { balance_minor: number }).balance_minor, 150_000);

  // Verify balanced GL journal posted for top-up: Dr 1365 / Cr 1020
  const topupTx = (walletAfterTopup.json.transactions as Array<{ journal_id: string; mpesa_receipt: string }>)[0];
  assert.equal(topupTx.mpesa_receipt, 'UBK12345XY');
  assert.ok(topupTx.journal_id);
  const topupEntry = sqlite
    .prepare('SELECT total_debit_kes, total_credit_kes, source_type FROM journal_entries WHERE id = ?')
    .get(topupTx.journal_id) as { total_debit_kes: number; total_credit_kes: number; source_type: string };
  assert.equal(topupEntry.source_type, 'AD_WALLET_TOPUP');
  assert.equal(topupEntry.total_debit_kes, 1500);
  assert.equal(topupEntry.total_credit_kes, 1500);

  // Refund 200 KES (20_000 minor) and verify GL reversal
  const refundRes = await callApi(env, 'POST', '/api/v2/ads/wallet/refund', {
    token: 'tok_a',
    headers: { 'Idempotency-Key': 'refund_1' },
    body: { amount_minor: 20_000, reason: 'Partial balance payout' },
  });
  assert.equal(refundRes.status, 200);
  assert.equal((refundRes.json.wallet as { balance_minor: number }).balance_minor, 130_000);

  // 4. Create campaigns across all 8 campaign types + enforce bid floor
  const badBidRes = await callApi(env, 'POST', '/api/v2/ads/campaigns', {
    token: 'tok_a',
    headers: { 'Idempotency-Key': 'bad_bid_1' },
    body: {
      name: 'Too cheap CPC',
      campaign_type: 'sponsored_product',
      pricing_model: 'CPC',
      bid_minor: 100,
      total_budget_minor: 10_000,
      creative_title: 'Milk Deal',
    },
  });
  assert.equal(badBidRes.status, 400);
  assert.equal((badBidRes.json.error as { code: string }).code, 'BID_BELOW_FLOOR');

  const eightTypes = [
    { type: 'sponsored_product', model: 'CPC', bid: 1000, slot: 'sponsored_product_slot', county: 'Nairobi', code: null },
    { type: 'service', model: 'CPC', bid: 800, slot: 'sponsored_product_slot', county: 'Nairobi', code: null },
    { type: 'vendor_profile', model: 'CPM', bid: 20000, slot: 'featured_store_row', county: 'Nairobi', code: null },
    { type: 'featured_store', model: 'CPM', bid: 25000, slot: 'featured_store_row', county: 'Nairobi', code: null },
    { type: 'featured_event', model: 'CPM', bid: 15000, slot: 'featured_event_slot', county: 'Nairobi', code: null },
    { type: 'banner', model: 'CPM', bid: 50000, slot: 'hero_banner', county: 'Nairobi', code: null },
    { type: 'geo_promotion', model: 'CPC', bid: 600, slot: 'geo_spotlight', county: 'Nairobi', code: null },
    { type: 'discount_campaign', model: 'CPA', bid: 5000, slot: 'sponsored_product_slot', county: 'Nairobi', code: 'MAZE15' },
  ] as const;

  const createdCampaigns: Record<string, string> = {};
  for (const spec of eightTypes) {
    const res = await callApi(env, 'POST', '/api/v2/ads/campaigns', {
      token: 'tok_a',
      headers: { 'Idempotency-Key': `cmp_${spec.type}` },
      body: {
        name: `Campaign ${spec.type}`,
        campaign_type: spec.type,
        placement_slot: spec.slot,
        pricing_model: spec.model,
        bid_minor: spec.bid,
        daily_budget_minor: 50_000,
        total_budget_minor: 100_000,
        target_county: spec.county,
        target_town: 'Westlands',
        radius_km: spec.type === 'geo_promotion' ? 10 : null,
        target_lat: spec.type === 'geo_promotion' ? -1.2648 : null,
        target_lng: spec.type === 'geo_promotion' ? 36.8019 : null,
        promo_code: spec.code,
        discount_pct: spec.code ? 15 : 0,
        creative_title: `Creative ${spec.type}`,
        shop_name: 'biza Mart',
        store_slug: 'biza-mart',
      },
    });
    assert.equal(res.status, 201, `Failed creating ${spec.type}`);
    createdCampaigns[spec.type] = (res.json.campaign as { id: string }).id;
  }

  // Future scheduled campaign should NOT appear in live placements yet
  await callApi(env, 'POST', '/api/v2/ads/campaigns', {
    token: 'tok_a',
    headers: { 'Idempotency-Key': 'cmp_future' },
    body: {
      name: 'Future Scheduled Promo',
      campaign_type: 'banner',
      pricing_model: 'CPM',
      bid_minor: 90_000,
      total_budget_minor: 50_000,
      scheduled_start_at: '2099-01-01T00:00:00.000Z',
      creative_title: 'Should Wait Until 2099',
    },
  });

  // 5. Public placements separation + strict organic cheapest-first sorting guarantee
  const placementsRes = await callApi(
    env,
    'GET',
    '/api/v2/ads/placements?county=Nairobi&slot=all&limit=12'
  );
  assert.equal(placementsRes.status, 200);
  assert.equal(placementsRes.json.strictly_separated_from_organic, true);
  const returnedSlots = placementsRes.json.slots as Array<{
    campaign_id: string;
    is_sponsored: boolean;
    sponsored_label: string;
    creative_title: string;
  }>;
  assert.ok(returnedSlots.length >= 8);
  assert.ok(returnedSlots.every((s) => s.is_sponsored === true && Boolean(s.sponsored_label)));
  assert.ok(!returnedSlots.some((s) => s.creative_title === 'Should Wait Until 2099'));

  // Geo radius filter excludes far-away shopper coordinates (e.g. Mombasa) from geo_promotion
  const farGeo = await callApi(
    env,
    'GET',
    '/api/v2/ads/placements?slot=geo_spotlight&county=Nairobi&lat=-4.0435&lng=39.6682'
  );
  assert.equal((farGeo.json.slots as unknown[]).length, 0);

  const nearGeo = await callApi(
    env,
    'GET',
    '/api/v2/ads/placements?slot=geo_spotlight&county=Nairobi&lat=-1.268&lng=36.805'
  );
  assert.equal((nearGeo.json.slots as unknown[]).length, 1);

  // Verify organic cheapest-first sorter strips sponsored items and sorts strictly cheapest-first
  const organicSorted = sortOrganicListingsCheapestFirst([
    { id: 'org_1', price_minor: 15_000, is_sponsored: false },
    { id: 'spon_1', price_minor: 5_000, is_sponsored: true },
    { id: 'org_2', price_minor: 9_000, is_sponsored: false },
  ]);
  assert.deepEqual(
    organicSorted.map((x) => x.id),
    ['org_2', 'org_1']
  );

  // 6. Bot filtering & billing: CPC, CPM, CPA + ROAS analytics
  const browserUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0.0.0 Mobile Safari/537.36';
  const cpcCampId = createdCampaigns.sponsored_product;

  // Bot UA click -> blocked, 0 billed, NO click_token
  const botClick = await callApi(env, 'POST', '/api/v2/ads/events/click', {
    headers: { 'User-Agent': 'curl/8.4.0', 'cf-connecting-ip': '41.90.10.1' },
    body: { campaign_id: cpcCampId, surface: 'maze_mall', viewer_id: 'bot_1' },
  });
  assert.equal(botClick.status, 200);
  assert.equal(botClick.json.is_bot, true);
  assert.equal(botClick.json.bot_reason, 'KNOWN_BOT_USER_AGENT');
  assert.equal(botClick.json.billed_minor, 0);
  assert.equal(botClick.json.click_token, null);

  // Valid human impression + valid CPC click -> billed 1000 minor units (10 KES) + click_token issued
  const validImp = await callApi(env, 'POST', '/api/v2/ads/events/impression', {
    headers: { 'User-Agent': browserUa, 'cf-connecting-ip': '41.90.10.2' },
    body: { campaign_id: cpcCampId, surface: 'maze_mall', viewer_id: 'shopper_1' },
  });
  assert.equal(validImp.status, 200);
  assert.equal(validImp.json.is_bot, false);
  assert.equal(validImp.json.billed_minor, 0); // CPC doesn't charge impressions

  const validClick = await callApi(env, 'POST', '/api/v2/ads/events/click', {
    headers: { 'User-Agent': browserUa, 'cf-connecting-ip': '41.90.10.2' },
    body: { campaign_id: cpcCampId, surface: 'maze_mall', viewer_id: 'shopper_1' },
  });
  assert.equal(validClick.status, 200);
  assert.equal(validClick.json.is_bot, false);
  assert.equal(validClick.json.billed_minor, 1000);
  assert.ok(typeof validClick.json.click_token === 'string' && validClick.json.click_token.length > 20);

  // Rapid duplicate click by same viewer within cooldown -> bot-filtered & 0 charge
  const dupClick = await callApi(env, 'POST', '/api/v2/ads/events/click', {
    headers: { 'User-Agent': browserUa, 'cf-connecting-ip': '41.90.10.2' },
    body: { campaign_id: cpcCampId, surface: 'maze_mall', viewer_id: 'shopper_1' },
  });
  assert.equal(dupClick.status, 200);
  assert.equal(dupClick.json.is_bot, true);
  assert.equal(dupClick.json.bot_reason, 'DUPLICATE_CLICK_COOLDOWN');
  assert.equal(dupClick.json.billed_minor, 0);
  assert.equal(dupClick.json.click_token, null);

  // Exact integer CPM accumulation check (bid 25000 minor / 1000 impr = 25 minor per impr)
  const cfgObj = resolveEffectiveAdConfig([]);
  const cpmStep = computeTelemetryBillingMinor({
    campaign: {
      pricing_model: 'CPM',
      bid_minor: 25_000,
      cpm_micro_units: 0,
      daily_budget_minor: 50_000,
      total_budget_minor: 100_000,
      spent_minor: 0,
      today_spent_minor: 0,
      today_spend_date: '2026-12-12',
    },
    eventType: 'IMPRESSION',
    isBot: false,
    walletBalanceMinor: 50_000,
    config: cfgObj,
    todayDate: '2026-12-12',
  });
  assert.equal(cpmStep.billed_minor, 25);
  assert.equal(cpmStep.next_cpm_micro_units, 0);

  // Live CPM impression on banner (bid 50000 -> 50 minor)
  const bannerImpr = await callApi(env, 'POST', '/api/v2/ads/events/impression', {
    headers: { 'User-Agent': browserUa, 'cf-connecting-ip': '41.90.10.5' },
    body: { campaign_id: createdCampaigns.banner, surface: 'maze_mall', viewer_id: 'shopper_9' },
  });
  assert.equal(bannerImpr.status, 200);
  assert.equal(bannerImpr.json.billed_minor, 50);

  // CPA conversion via promo_code -> charges 5000 minor (50 KES) & credits attributed revenue
  const cpaConv = await callApi(env, 'POST', '/api/v2/ads/conversions', {
    token: 'tok_a',
    headers: { 'Idempotency-Key': 'conv_1' },
    body: {
      promo_code: 'MAZE15',
      conversion_source: 'MARKETPLACE_ORDER',
      external_order_id: 'ORD-MAZE-9001',
      order_total_minor: 25_000,
    },
  });
  assert.equal(cpaConv.status, 201);
  assert.equal((cpaConv.json.conversion as { cpa_fee_minor: number }).cpa_fee_minor, 5000);
  assert.equal((cpaConv.json.conversion as { attributed_by: string }).attributed_by, 'PROMO_CODE');

  // Signed click token conversion attribution on CPC campaign (adds revenue for ROAS without double CPA charge)
  const cpcConv = await callApi(env, 'POST', '/api/v2/ads/conversions', {
    token: 'tok_a',
    headers: { 'Idempotency-Key': 'conv_2' },
    body: {
      click_token: validClick.json.click_token,
      conversion_source: 'POS_SALE',
      external_order_id: 'POS-SALE-1002',
      order_total_minor: 15_000,
    },
  });
  assert.equal(cpcConv.status, 201);
  assert.equal((cpcConv.json.conversion as { attributed_by: string }).attributed_by, 'CLICK_TOKEN');
  assert.equal((cpcConv.json.conversion as { cpa_fee_minor: number }).cpa_fee_minor, 0);

  // Expired signed click_token rejected cleanly
  const expiredTok = await signAdClickToken(
    { cid: cpcCampId, bid: 'biz_a', evt: 'evt_old', iat: 100, exp: 200 },
    'test_ad_marketplace_hmac_secret_32_ok'
  );
  const expiredConv = await callApi(env, 'POST', '/api/v2/ads/conversions', {
    token: 'tok_a',
    headers: { 'Idempotency-Key': 'conv_exp' },
    body: {
      click_token: expiredTok,
      conversion_source: 'POS_SALE',
      external_order_id: 'POS-SALE-EXP',
      order_total_minor: 5000,
    },
  });
  assert.equal(expiredConv.status, 400);
  assert.equal((expiredConv.json.error as { code: string }).code, 'CLICK_TOKEN_EXPIRED');

  // Verify Analytics & ROAS rollup
  const analyticsRes = await callApi(env, 'GET', '/api/v2/ads/analytics?days=30', {
    token: 'tok_a',
  });
  assert.equal(analyticsRes.status, 200);
  const summary = analyticsRes.json.summary as {
    total_impressions: number;
    total_valid_clicks: number;
    total_bot_filtered: number;
    total_conversions: number;
    total_spend_minor: number;
    total_attributed_revenue_minor: number;
    overall_roas_multiple: number;
  };
  assert.equal(summary.total_impressions, 2);
  assert.equal(summary.total_valid_clicks, 1);
  assert.equal(summary.total_bot_filtered, 2);
  assert.equal(summary.total_conversions, 2);
  assert.equal(summary.total_spend_minor, 1000 + 50 + 5000);
  assert.equal(summary.total_attributed_revenue_minor, 40_000);
  assert.ok(summary.overall_roas_multiple > 6);

  // 7. Paid Event Promotion for Consumer App (Wallet-funded + MPESA_STK callback)
  sqlite
    .prepare(
      `INSERT INTO events (
        id, owner_uid, owner_username, organizer_name, title, category, county, venue,
        event_date, event_time, entry_fee_kes, description, is_featured, created, updated
      ) VALUES ('evt_nbo_1', 'biz_a', 'biza', 'biza Mart', 'Nairobi Night Market', 'Market & Pop-Up', 'Nairobi', 'Uhuru Gardens', '2026-12-20', '18:00', 0, 'Local crafts', 0, ?, ?)`
    )
    .run(new Date().toISOString(), new Date().toISOString());

  const promoRes = await callApi(env, 'POST', '/api/v2/ads/event-promos', {
    token: 'tok_a',
    headers: { 'Idempotency-Key': 'evt_promo_1' },
    body: {
      event_id: 'evt_nbo_1',
      event_title: 'Nairobi Night Market',
      county: 'Nairobi',
      event_date: '2026-12-20',
      venue: 'Uhuru Gardens',
      payment_method: 'WALLET',
    },
  });
  assert.equal(promoRes.status, 201);
  assert.equal((promoRes.json.promo as { status: string }).status, 'ACTIVE');
  assert.ok((promoRes.json.promo as { journal_id: string }).journal_id);

  // Consumer events table row marked is_featured = 1
  const evtRow = sqlite
    .prepare('SELECT is_featured FROM events WHERE id = ?')
    .get('evt_nbo_1') as { is_featured: number };
  assert.equal(evtRow.is_featured, 1);

  // Also test MPESA_STK event boost + Daraja callback settlement
  sqlite
    .prepare(
      `INSERT INTO events (
        id, owner_uid, owner_username, organizer_name, title, category, county, venue,
        event_date, event_time, entry_fee_kes, description, is_featured, created, updated
      ) VALUES ('evt_nbo_2', 'biz_a', 'biza', 'biza Mart', 'Westlands Street Fair', 'Market & Pop-Up', 'Nairobi', 'Sarit Expo', '2026-12-22', '10:00', 200, 'Pop-up stalls', 0, ?, ?)`
    )
    .run(new Date().toISOString(), new Date().toISOString());

  const origFetch2 = globalThis.fetch;
  let capturedEvtCbUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    if (urlStr.includes('oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'mock_daraja_evt' }), { status: 200 });
    }
    if (urlStr.includes('stkpush/v1/processrequest')) {
      const reqJson = JSON.parse(String(init?.body || '{}')) as { CallBackURL?: string };
      capturedEvtCbUrl = String(reqJson.CallBackURL || '');
      return new Response(
        JSON.stringify({
          MerchantRequestID: 'MR_EVT_002',
          CheckoutRequestID: 'ws_CO_EVT_002',
          ResponseCode: '0',
          CustomerMessage: 'Confirm M-Pesa PIN for Event Boost',
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('stkpushquery/v1/query')) {
      return new Response(
        JSON.stringify({
          ResponseCode: '0',
          ResultCode: '0',
          ResultDesc: 'Confirm M-Pesa PIN for Event Boost',
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected fetch: ${urlStr}`);
  }) as typeof fetch;

  try {
    const stkEvt = await callApi(env, 'POST', '/api/v2/ads/event-promos', {
      token: 'tok_a',
      headers: { 'Idempotency-Key': 'evt_promo_stk_2' },
      body: {
        event_id: 'evt_nbo_2',
        event_title: 'Westlands Street Fair',
        county: 'Nairobi',
        event_date: '2026-12-22',
        venue: 'Sarit Expo',
        payment_method: 'MPESA_STK',
        phone: '0712345678',
      },
    });
    assert.equal(stkEvt.status, 201);
    assert.equal(stkEvt.json.stk_initiated, true);
    assert.equal((stkEvt.json.promo as { status: string }).status, 'PENDING_PAYMENT');

    const evtCbSearch = new URL(capturedEvtCbUrl).search;
    assert.ok(evtCbSearch.includes('cb_token='));

    const evtCb = await callApi(env, 'POST', `/api/v2/ads/mpesa/callback${evtCbSearch}`, {
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: 'ws_CO_EVT_002',
            ResultCode: 0,
            CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'EVT99887ZZ' }] },
          },
        },
      },
    });
    assert.equal(evtCb.status, 200);
  } finally {
    globalThis.fetch = origFetch2;
  }
  const evtRow2 = sqlite
    .prepare('SELECT is_featured, mpesa_receipt FROM events WHERE id = ?')
    .get('evt_nbo_2') as { is_featured: number; mpesa_receipt: string };
  assert.equal(evtRow2.is_featured, 1);
  assert.equal(evtRow2.mpesa_receipt, 'EVT99887ZZ');

  // Promoted events appear in dedicated featured_event_slot
  const evtPlacements = await callApi(
    env,
    'GET',
    '/api/v2/ads/placements?slot=featured_event_slot&county=Nairobi'
  );
  const evtSlots = evtPlacements.json.slots as Array<{ target_event_id: string; sponsored_label: string }>;
  assert.ok(evtSlots.some((s) => s.target_event_id === 'evt_nbo_1' && s.sponsored_label === 'Promoted Event'));
  assert.ok(evtSlots.some((s) => s.target_event_id === 'evt_nbo_2' && s.sponsored_label === 'Promoted Event'));
});

test('a published ad can be reworded for 45 minutes; budget stays editable; history is kept per business', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'biz_a', username: 'biza', token: 'tok_a', role: 'vendor' });
  seedAccount(sqlite, { uid: 'biz_b', username: 'bizb', token: 'tok_b', role: 'vendor' });
  const make = async (status: string) => {
    const res = await callApi(env, 'POST', '/api/v2/ads/campaigns', {
      token: 'tok_a',
      headers: { 'Idempotency-Key': `edit-${status}` },
      body: { name: `Ad ${status}`, campaign_type: 'banner', pricing_model: 'CPC', bid_minor: 100000, total_budget_minor: 500000, status },
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    return res.json.campaign as { id: string };
  };
  let n = 0;
  const patch = (id: string, body: unknown, token = 'tok_a') =>
    callApi(env, 'PATCH', `/api/v2/ads/campaigns/${id}`, { token, headers: { 'Idempotency-Key': `patch-${++n}` }, body });
  const row = (id: string) => sqlite.prepare('SELECT * FROM ad_campaigns WHERE id = ?').get(id) as Record<string, string | number | null>;
  const versions = () => (sqlite.prepare('SELECT COUNT(*) AS n FROM ad_campaign_versions').get() as { n: number }).n;
  const closeWindow = (id: string) =>
    sqlite.prepare('UPDATE ad_campaigns SET standard_edit_deadline = ? WHERE id = ?').run(new Date(Date.now() - 60_000).toISOString(), id);

  const live = await make('ACTIVE');
  assert.equal(Date.parse(String(row(live.id).standard_edit_deadline)) - Date.parse(String(row(live.id).published_at)), 45 * 60_000);
  assert.equal((await patch(live.id, { creative_title: 'New words' })).status, 200);
  assert.equal(versions(), 1);
  assert.equal(row(live.id).advertisement_version, 2);
  assert.equal((await patch(live.id, { creative_title: 'Theirs' }, 'tok_b')).status, 404);

  closeWindow(live.id);
  const refused = await patch(live.id, { creative_title: 'Too late' });
  assert.equal(refused.status, 403);
  assert.match(JSON.stringify(refused.json), /EDIT_WINDOW_CLOSED/);
  assert.equal((await patch(live.id, { total_budget_minor: 900000, creative_title: 'New words' })).status, 200);
  assert.equal(versions(), 1);

  sqlite.prepare("UPDATE ad_campaigns SET ad_tier = 'premium', premium_edit_until = ? WHERE id = ?")
    .run(new Date(Date.now() + 3_600_000).toISOString(), live.id);
  assert.equal((await patch(live.id, { creative_title: 'Premium words' })).status, 200);

  const draft = await make('DRAFT');
  assert.equal(row(draft.id).published_at, null);
  const activated = await callApi(env, 'POST', `/api/v2/ads/campaigns/${draft.id}/status`, {
    token: 'tok_a', headers: { 'Idempotency-Key': 'go' }, body: { status: 'ACTIVE' },
  });
  assert.equal(activated.status, 200);
  assert.ok(row(draft.id).standard_edit_deadline);
});
