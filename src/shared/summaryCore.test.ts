import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStatement,
  dailyActivityForDate,
  nextDueDate,
  overdueSubscriptions,
  restockSuggestions,
  summarizeBusiness,
  summarizeHousehold,
} from './summaryCore.ts';
import { emptyHouseholdData } from './syncCore.ts';
import type { VendorRestockPurchase, VendorSale, VendorSku } from './types.ts';

test('nextDueDate computes Monthly and Yearly cycles cleanly', () => {
  assert.equal(nextDueDate('2026-11-05', 'Monthly'), '2026-12-05');
  assert.equal(nextDueDate('2026-11-05', 'Weekly'), '2026-11-12');
  assert.equal(nextDueDate('2026-11-05', 'Yearly'), '2027-11-05');
});

test('overdueSubscriptions and restockSuggestions float overdue subscriptions first', () => {
  const data = emptyHouseholdData();
  data.subscriptions = [
    {
      id: 'sub1',
      name: 'Safaricom Home Fiber',
      frequency: 'Monthly',
      price: 2999,
      paid_date: '2026-10-15',
      next_due: '2026-11-15',
      by: 'alice',
    },
    {
      id: 'sub2',
      name: 'Netflix',
      frequency: 'Monthly',
      price: 1100,
      paid_date: '2026-11-28',
      next_due: '2026-12-28',
      by: 'alice',
    },
  ];
  data.purchases = [
    {
      id: 'p1',
      product: 'White Maize Flour',
      bought: '2026-11-01',
      qty: 1,
      unit: 'unit(s)',
      unit_price: 220,
      store: 'Naivas',
      depleted: '2026-11-20',
      note: '',
      by: 'alice',
    },
  ];

  const today = new Date(2026, 10, 29); // 2026-11-29
  const subs = overdueSubscriptions(data, today);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].overdue, true);
  assert.equal(subs[0].product, 'Safaricom Home Fiber');

  const suggestions = restockSuggestions(data, today);
  assert.equal(suggestions[0].kind, 'subscription');
  assert.equal(suggestions[0].overdue, true);
});

test('dailyActivityForDate, summarizeHousehold and buildStatement include subscriptions & done plans', () => {
  const data = emptyHouseholdData();
  data.purchases = [
    {
      id: 'p1',
      product: 'Cooking Oil',
      bought: '2026-11-29',
      qty: 1,
      unit: 'L',
      unit_price: 380,
      store: 'Quickmart',
      depleted: '',
      note: '',
      by: 'alice',
    },
  ];
  data.subscriptions = [
    {
      id: 's1',
      name: 'Showmax',
      frequency: 'Monthly',
      price: 650,
      paid_date: '2026-11-29',
      next_due: '2026-12-29',
      by: 'alice',
    },
  ];
  data.plans = [
    {
      id: 'pl1',
      title: 'Pay landlord',
      date: '2026-11-29',
      notes: 'M-Pesa receipt stored',
      done: true,
      by: 'alice',
    },
  ];

  const day = dailyActivityForDate(data, '2026-11-29');
  assert.equal(day.purchases.length, 1);
  assert.equal(day.subscriptionsPaid.length, 1);
  assert.equal(day.donePlans.length, 1);

  const summary = summarizeHousehold(data, new Date(2026, 10, 29));
  assert.equal(summary.subscriptions_paid_count, 1);
  assert.equal(summary.subscriptions_spent, 650);
  assert.equal(summary.total_spent, 1030);
  assert.equal(summary.plans_done_count, 1);

  const stmt = buildStatement(data, '2026-11-01', '2026-11-30');
  assert.equal(stmt.count, 2);
  assert.equal(stmt.total, 1030);
});

test('summarizeBusiness calculates spend, revenue, COGS, gross profit, margin and stock valuation', () => {
  const skus: VendorSku[] = [
    {
      id: 'k1',
      sku_code: 'MILK-500',
      name: 'Brookside Fresh Milk 500ml',
      category: 'Dairy',
      unit: 'unit(s)',
      cost_price: 50,
      sell_price: 65,
      units_remaining: 40,
      reorder_level: 10,
      published: true,
      updated: '2026-11-29',
    },
  ];
  const restocks: VendorRestockPurchase[] = [
    {
      id: 'r1',
      sku_id: 'k1',
      item_name: 'Brookside Fresh Milk 500ml',
      supplier: 'Brookside Depot',
      category: 'Dairy',
      qty: 50,
      unit_cost: 50,
      total_cost: 2500,
      date: '2026-11-29',
    },
  ];
  const sales: VendorSale[] = [
    {
      id: 'sl1',
      sku_id: 'k1',
      sku_name: 'Brookside Fresh Milk 500ml',
      qty: 10,
      unit_price: 65,
      cost_price: 50,
      total: 650,
      profit: 150,
      channel: 'manual',
      date: '2026-11-29',
    },
  ];

  const biz = summarizeBusiness(skus, restocks, sales, new Date(2026, 10, 29));
  assert.equal(biz.total_spent, 2500);
  assert.equal(biz.revenue_total, 650);
  assert.equal(biz.cogs_total, 500);
  assert.equal(biz.gross_profit, 150);
  assert.equal(biz.stock_valuation_cost, 2000);
  assert.equal(biz.stock_valuation_retail, 2600);
  assert.equal(biz.total_units, 40);
});

import {
  analyzeSkuIntelligence,
  isAdLive,
  summarizeShiftPayments,
} from './summaryCore.ts';
import { cleanImageUrl, normalizeAd } from './syncCore.ts';
import {
  buildBusinessPitchData,
  buildPersonalPitchData,
  isPitchRecordId,
} from './pitchSeedData.ts';

test('pitchSeedData builds 50+ personal and business records with clean pitch_ IDs', () => {
  const personal = buildPersonalPitchData('demo');
  assert.equal(personal.purchases.length, 50);
  assert.equal(personal.subscriptions?.length, 10);
  assert.equal(personal.plans?.length, 15);
  assert.equal(personal.shopping_items.length, 15);
  assert.equal(personal.trips.length, 6);
  assert.ok(isPitchRecordId(personal.purchases[0].id));
  assert.equal(isPitchRecordId('real_purchase_1'), false);

  const biz = buildBusinessPitchData();
  assert.ok(biz.skus.length >= 150);
  assert.ok(biz.restocks.length >= 40);
  assert.ok(biz.sales.length >= 40);
  assert.ok(biz.ads.length >= 4);
  assert.ok(biz.marketPrices.length >= 25);
  assert.ok(isPitchRecordId(biz.skus[0].id));
});

test('analyzeSkuIntelligence and summarizeShiftPayments calculate benchmarks, cover days, and shift splits', () => {
  const skus: VendorSku[] = [
    {
      id: 'sku1',
      sku_code: 'SKU-1',
      name: 'Pishori Rice 2kg',
      category: 'Pantry & Kitchen',
      unit: 'kg',
      cost_price: 340,
      sell_price: 400,
      units_remaining: 10,
      reorder_level: 12,
      published: true,
      updated: '2026-11-29',
    },
  ];
  const sales: VendorSale[] = [
    {
      id: 's1',
      sku_id: 'sku1',
      sku_name: 'Pishori Rice 2kg',
      qty: 15,
      unit_price: 400,
      cost_price: 340,
      total: 6000,
      profit: 900,
      channel: 'manual',
      date: '2026-11-28',
      payment_method: 'split',
      cash_amount: 2000,
      mpesa_amount: 4000,
    },
    {
      id: 's2',
      sku_id: 'sku1',
      sku_name: 'Pishori Rice 2kg',
      qty: 5,
      unit_price: 400,
      cost_price: 340,
      total: 2000,
      profit: 300,
      channel: 'pos',
      date: '2026-11-29',
      payment_method: 'credit',
      paid: false,
    },
  ];
  const market = [
    {
      id: 'm1',
      product: 'Pishori Rice 2kg',
      qty: 1,
      unit: 'kg',
      store: 'Naivas',
      price: 440,
      display_name: 'Member',
      date: '2026-11-28',
    },
  ];

  const intel = analyzeSkuIntelligence(skus, sales, market, [], new Date(2026, 10, 29));
  assert.equal(intel.sku1.marginPct, 15);
  assert.equal(intel.sku1.profitPerUnit, 60);
  assert.equal(intel.sku1.pricePosition, 'below_market');
  assert.equal(intel.sku1.reorderCapitalNeeded, (24 - 10) * 340);

  const shift = summarizeShiftPayments(sales);
  assert.equal(shift.cashTotal, 2000);
  assert.equal(shift.mpesaTotal, 4000);
  assert.equal(shift.creditTotal, 2000);
  assert.equal(shift.unpaidCreditCount, 1);
  assert.equal(shift.totalRevenue, 8000);
});

test('cleanImageUrl and normalizeAd reject XSS SVG URIs and enforce live status gating', () => {
  assert.throws(() => cleanImageUrl('data:image/svg+xml;base64,PHN2Zz4='));
  assert.throws(() => cleanImageUrl('javascript:alert(1)'));
  assert.throws(() => cleanImageUrl('/api/media/../secret.webp'));
  assert.throws(() => cleanImageUrl('/assets/icon.svg'));
  assert.equal(cleanImageUrl('/api/media/ad_banner_123'), '/api/media/ad_banner_123');
  assert.equal(cleanImageUrl('/r2/media/sku_1.webp'), '/r2/media/sku_1.webp');
  assert.ok(cleanImageUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==').startsWith('data:image/jpeg'));

  const unpaidAd = normalizeAd(
    {
      title: 'Flash Sugar Promo',
      description: 'Save on 2kg brown sugar today.',
      sponsor: 'Kasuku Mart',
      status: 'unpaid',
      active: false,
    },
    'ad_1',
    '2026-11-29T10:00:00Z'
  );
  assert.equal(isAdLive(unpaidAd), false);

  const liveAd = normalizeAd(
    {
      title: 'Flash Sugar Promo',
      description: 'Save on 2kg brown sugar today.',
      sponsor: 'Kasuku Mart',
      offer_policy: 'Valid weekends',
      payment_method: 'M-Pesa Till 550011',
      status: 'published',
      active: true,
    },
    'ad_2',
    '2026-11-29T10:00:00Z'
  );
  assert.equal(isAdLive(liveAd), true);
  assert.equal(liveAd.offer_policy, 'Valid weekends');
});

import {
  canShopperSeeFullPrice,
  computeBufferedPublicUnits,
  mergeVerifiedCatalogItem,
} from './summaryCore.ts';

test('computeBufferedPublicUnits enforces phantom inventory safety buffer and floors at 0', () => {
  assert.equal(computeBufferedPublicUnits(12, 3), 9);
  assert.equal(computeBufferedPublicUnits(2, 5), 0);
  assert.equal(computeBufferedPublicUnits(10, 0), 10);
  assert.equal(computeBufferedPublicUnits(10, undefined), 10);
});

test('canShopperSeeFullPrice enforces promo_only and geo_radius anti-scraping rules', () => {
  const baseListing = {
    price: 230,
    county: 'Nyeri',
    town: 'DeKUT / Bomas',
    price_visibility: 'promo_only' as const,
  };
  const nyeriLoc = {
    county: 'Nyeri',
    town: 'Nyeri Town',
    source: 'manual' as const,
    updatedAt: '2026-12-03T00:00:00Z',
  };
  const mombasaLoc = {
    county: 'Mombasa',
    town: 'Nyali',
    source: 'manual' as const,
    updatedAt: '2026-12-03T00:00:00Z',
  };
  const hiddenShelf = canShopperSeeFullPrice(baseListing, nyeriLoc);
  assert.equal(hiddenShelf.visible, false);
  assert.equal(hiddenShelf.displayPrice, null);

  const visiblePromo = canShopperSeeFullPrice(
    { ...baseListing, promo_price: 199, promo_label: 'Weekend Deal' },
    mombasaLoc
  );
  assert.equal(visiblePromo.visible, true);
  assert.equal(visiblePromo.displayPrice, 199);

  const geoListing = {
    price: 230,
    county: 'Nyeri',
    town: 'DeKUT / Bomas',
    price_visibility: 'geo_radius' as const,
    price_radius_km: 12,
  };
  const nearbyNyeri = canShopperSeeFullPrice(geoListing, nyeriLoc);
  assert.equal(nearbyNyeri.visible, true);
  assert.equal(nearbyNyeri.displayPrice, 230);

  const farMombasa = canShopperSeeFullPrice(geoListing, mombasaLoc);
  assert.equal(farMombasa.visible, false);
  assert.equal(farMombasa.displayPrice, null);
});

test('mergeVerifiedCatalogItem upgrades unverified blueprint price with verified business/barcode price', () => {
  const unverified = {
    id: 'cat_pembe_2kg',
    name: 'Pembe Maize Meal 2kg',
    barcode: '6161100123456',
    department: 'Groceries',
    category: 'Groceries',
    store_hint: 'Quickmart',
    unit: 'pkt',
    ref_price: 185,
  };

  const upgraded = mergeVerifiedCatalogItem(
    unverified,
    [
      {
        id: 'ver_1',
        key: 'barcode:6161100123456',
        name: 'Pembe Maize Meal 2kg',
        barcode: '6161100123456',
        department: 'Groceries',
        unit: 'pkt',
        verified_price: 205,
        verified_source: 'barcode',
        verified_count: 2,
        verified_store: 'DeKUT MiniMart',
        verified_county: 'Nyeri',
        verified_updated: '2026-12-03',
      },
    ],
    [],
    []
  );

  assert.equal(upgraded.verified, true);
  assert.equal(upgraded.verified_price, 205);
  assert.equal(upgraded.ref_price, 205);
  assert.equal(upgraded.verified_source, 'barcode');
  assert.equal(upgraded.verified_store, 'DeKUT MiniMart');
});
