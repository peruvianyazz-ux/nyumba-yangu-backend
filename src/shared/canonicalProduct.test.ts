import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCanonicalProductKey,
  canonicalTokenScore,
  compareCatalogAndVendorPrices,
  computeTripBudgetBreakdown,
  computeTripStockReadiness,
  normalizeBarcode,
  suggestCanonicalTitle,
} from './canonicalProduct.ts';
import type { MarketPriceEntry, ShoppingItem, ShoppingTrip, VendorListing } from './types.ts';

test('normalizeBarcode cleans valid 8-14 digit EAN/UPC codes and rejects junk', () => {
  assert.equal(normalizeBarcode('616-1100-120045'), '6161100120045');
  assert.equal(normalizeBarcode(' 61611001 '), '61611001');
  assert.equal(normalizeBarcode('12345'), '');
  assert.equal(normalizeBarcode('abc-xyz'), '');
});

test('buildCanonicalProductKey normalizes pack sizes and orders tokens deterministically', () => {
  const k1 = buildCanonicalProductKey('Pembe Maize Flour', 'Pembe', '2 kg');
  const k2 = buildCanonicalProductKey('Maize Flour 2000g Pack', 'Pembe', '2kg');
  assert.equal(k1, k2);
  assert.equal(
    buildCanonicalProductKey('Fresh Milk 1000ml', 'Brookside'),
    buildCanonicalProductKey('Brookside Milk 1 Litre')
  );
  assert.equal(
    buildCanonicalProductKey('rice pishori', '', '2kg'),
    buildCanonicalProductKey('Pishori Rice 2000g', '', '')
  );
  assert.equal(
    buildCanonicalProductKey('green grams 1kg'),
    buildCanonicalProductKey('Ndengu 1000g')
  );
  assert.equal(suggestCanonicalTitle('rice pishori', '', '2kg').suggestedTitle, 'Pishori Rice');
  assert.ok(canonicalTokenScore(['1kg', 'beans', 'yellow'], ['beans', 'yellow', '1kg']) === 1);
});

test('compareCatalogAndVendorPrices matches exact barcode first and sorts stores cheapest first', () => {
  const listings: VendorListing[] = [
    {
      id: 'v1',
      vendor_uid: 'u1',
      vendor_username: 'KamauMart',
      shop_name: 'Kamau Mini Mart',
      county: 'Kiambu',
      town: 'Ruaka',
      exact_location: 'Opposite Quickmart',
      allow_message: true,
      product: 'Pembe Maize Meal 2kg',
      brand: 'Pembe',
      barcode: '6161100120045',
      category: 'Groceries',
      unit: '2kg',
      price: 175,
      units_remaining: 24,
      initial_stock: 40,
      stock_display_mode: 'exact',
      updated: '2026-12-01T08:00:00Z',
    },
    {
      id: 'v2',
      vendor_uid: 'u2',
      vendor_username: 'KasaraniFresh',
      shop_name: 'Kasarani Fresh Grocers',
      county: 'Nairobi',
      town: 'Kasarani',
      exact_location: 'Seasons Stage',
      allow_message: true,
      product: 'Pembe Maize Flour',
      brand: 'Pembe',
      barcode: '6161100120045',
      category: 'Groceries',
      unit: '2kg',
      price: 160,
      units_remaining: 4,
      initial_stock: 20,
      stock_display_mode: 'relative',
      updated: '2026-12-01T08:00:00Z',
    },
  ];

  const crowd: MarketPriceEntry[] = [
    {
      id: 'm1',
      product: 'Pembe Maize Flour 2kg',
      qty: 1,
      unit: '2kg',
      store: 'Naivas Westlands',
      price: 168,
      display_name: 'Wanjiku',
      date: '2026-12-01',
    },
  ];

  const result = compareCatalogAndVendorPrices({
    barcode: '6161100120045',
    vendorListings: listings,
    marketPrices: crowd,
  });

  assert.equal(result.storeOffers.length, 2);
  assert.equal(result.storeOffers[0].listing.shop_name, 'Kasarani Fresh Grocers');
  assert.equal(result.storeOffers[0].listing.price, 160);
  assert.equal(result.storeOffers[0].stockLabel, 'Only 4 left');
  assert.equal(result.storeOffers[1].stockLabel, 'Stock left: 24');
  assert.equal(result.canonicalHeader.lowestVendorPrice, 160);
  assert.equal(result.crowdOffers.length, 1);
});

test('computeTripStockReadiness calculates nearby stock status and estimated cost', () => {
  const listings: VendorListing[] = [
    {
      id: 'v1',
      vendor_uid: 'u1',
      vendor_username: 'ShopA',
      shop_name: 'Shop A',
      county: 'Nairobi',
      town: 'Kilimani',
      exact_location: 'Yaya',
      allow_message: true,
      product: 'Yellow Beans 1kg',
      category: 'Groceries',
      unit: '1kg',
      price: 180,
      units_remaining: 30,
      initial_stock: 40,
      stock_display_mode: 'relative',
      updated: '2026-12-01',
    },
    {
      id: 'v2',
      vendor_uid: 'u2',
      vendor_username: 'ShopB',
      shop_name: 'Shop B',
      county: 'Nairobi',
      town: 'Kilimani',
      exact_location: 'Arcade',
      allow_message: true,
      product: 'Cooking Oil 1L',
      category: 'Groceries',
      unit: '1L',
      price: 340,
      units_remaining: 3,
      initial_stock: 20,
      stock_display_mode: 'relative',
      updated: '2026-12-01',
    },
  ];

  const items: ShoppingItem[] = [
    {
      id: 'i1',
      product: 'Yellow Beans',
      qty: 2,
      unit: '1kg',
      est_price: 190,
      trip_id: 't1',
      picked: false,
      by: 'test',
    },
    {
      id: 'i2',
      product: 'Cooking Oil 1L',
      qty: 1,
      unit: '1L',
      est_price: 350,
      trip_id: 't1',
      picked: false,
      by: 'test',
    },
  ];

  const readiness = computeTripStockReadiness(items, listings);
  assert.equal(readiness.totalItems, 2);
  assert.equal(readiness.matchedInStock, 2);
  assert.equal(readiness.lowStockCount, 1);
  assert.equal(readiness.tone, 'warn');
  assert.equal(readiness.estTotalKes, 2 * 180 + 340);

  const trip: ShoppingTrip = {
    id: 't1',
    title: 'Wakulima Market',
    date: '2026-12-01',
    notes: '',
    done: false,
    by: 'test',
    origin_county: 'Nairobi',
    origin_town: 'Kasarani',
    destination_county: 'Nairobi',
    destination_town: 'Wakulia / CBD',
    transport_mode: 'Matatu',
    est_fare_kes: 100,
    round_trip: true,
  };
  const breakdown = computeTripBudgetBreakdown(trip, items, listings);
  assert.equal(breakdown.itemsEstKes, 700);
  assert.equal(breakdown.oneWayFareKes, 100);
  assert.equal(breakdown.effectiveFareKes, 200);
  assert.equal(breakdown.totalCashNeededKes, 900);
});
