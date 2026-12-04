import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUSINESS_VERTICALS,
  DEFAULT_BUSINESS_VERTICAL,
  buildVerticalUnitOptions,
  getBusinessVertical,
  normalizeBusinessVerticalId,
} from './businessVerticals.ts';
import {
  CATALOG_DEPARTMENTS,
  FIFTEEN_DEPARTMENTS,
} from './kenyaCatalog500k.ts';

test('BUSINESS_VERTICALS covers all 18 retail/service departments plus Real Estate (19 total) with Shopping as default', () => {
  assert.equal(DEFAULT_BUSINESS_VERTICAL, 'Shopping');
  assert.equal(CATALOG_DEPARTMENTS.length, 18);
  assert.equal(FIFTEEN_DEPARTMENTS, CATALOG_DEPARTMENTS);
  assert.equal(BUSINESS_VERTICALS.length, CATALOG_DEPARTMENTS.length + 1);
  assert.equal(BUSINESS_VERTICALS.length, 19);
  const ids = new Set<string>(BUSINESS_VERTICALS.map((v) => v.id));
  for (const dept of CATALOG_DEPARTMENTS) {
    assert.equal(ids.has(dept), true, `Missing vertical config for ${dept}`);
  }
  assert.equal(ids.has('Real Estate'), true, 'Missing vertical config for Real Estate');
  assert.equal(ids.has('ISPs'), true, 'Missing vertical config for ISPs');
  assert.equal(ids.has('Energy'), true, 'Missing vertical config for Energy');
  assert.equal(
    ids.has('Wholesalers & Distributors'),
    true,
    'Missing vertical config for Wholesalers & Distributors'
  );
});

test('Shopping preserves the exact default green theme while Services, Food, Real Estate, ISPs, and Energy adapt appropriately', () => {
  const fallback = getBusinessVertical(undefined);
  assert.equal(fallback.id, 'Shopping');
  assert.equal(fallback.theme.primaryHex, '#2EAB48');
  assert.equal(fallback.fields.showBarcode, true);

  const salon = getBusinessVertical('Services');
  assert.notEqual(salon.theme.primaryHex, fallback.theme.primaryHex);
  assert.equal(salon.fields.showBarcode, false);
  assert.equal(salon.fields.defaultUnit, 'session');
  assert.match(salon.fields.priceLabel, /Service Fee/i);
  assert.match(salon.fields.stockLabel, /Slots/i);

  const transport = getBusinessVertical('Travelling & Transport');
  assert.equal(transport.fields.defaultUnit, 'seat');
  assert.match(transport.fields.priceLabel, /Fare/i);

  const food = getBusinessVertical('Food');
  assert.equal(food.fields.defaultUnit, 'plate');
  assert.match(food.fields.nameLabel, /Dish|Meal/i);

  const realEstate = getBusinessVertical('Real Estate');
  assert.equal(realEstate.id, 'Real Estate');
  assert.equal(realEstate.fields.showBarcode, false);
  assert.equal(realEstate.fields.defaultUnit, 'month');
  assert.match(realEstate.fields.priceLabel, /Rent|Sale Price/i);
  assert.ok(realEstate.itemModes?.includes('For Rent (Monthly)'));
  assert.ok(realEstate.itemModes?.includes('For Sale'));
  const fieldKeys = realEstate.customFields.map((f) => f.key);
  assert.ok(fieldKeys.includes('property_type'));
  assert.ok(fieldKeys.includes('location_area'));
  assert.ok(fieldKeys.includes('floor_level'));
  assert.ok(fieldKeys.includes('deposit_terms'));
  assert.ok(fieldKeys.includes('rent_includes'));

  const isps = getBusinessVertical('ISPs');
  assert.equal(isps.id, 'ISPs');
  assert.equal(isps.theme.primaryHex, '#0891B2');
  assert.equal(isps.fields.showBarcode, false);
  assert.equal(isps.fields.defaultUnit, 'month');
  assert.equal(isps.purchaseMode, 'supplies');
  assert.ok(isps.itemModes?.includes('Home Fiber (FTTH)'));
  assert.ok(isps.itemModes?.includes('Public Wi-Fi Hotspot Pass'));
  const ispKeys = isps.customFields.map((f) => f.key);
  assert.ok(ispKeys.includes('connection_tech'));
  assert.ok(ispKeys.includes('speed_mbps'));
  assert.ok(ispKeys.includes('coverage_areas'));

  const energy = getBusinessVertical('Energy');
  assert.equal(energy.id, 'Energy');
  assert.equal(energy.theme.primaryHex, '#CA8A04');
  assert.equal(energy.fields.showBarcode, true);
  assert.equal(energy.fields.defaultUnit, 'litre');
  assert.equal(energy.purchaseMode, 'resale');
  assert.ok(energy.itemModes?.includes('Petroleum Fuel (PMS / AGO / IK)'));
  assert.ok(energy.itemModes?.includes('Turnkey Solar Installation'));
  const energyKeys = energy.customFields.map((f) => f.key);
  assert.ok(energyKeys.includes('energy_sub_category'));
  assert.ok(energyKeys.includes('capacity_rating'));
  assert.ok(energyKeys.includes('certification_std'));

  const wholesale = getBusinessVertical('Wholesalers & Distributors');
  assert.equal(wholesale.id, 'Wholesalers & Distributors');
  assert.equal(wholesale.theme.primaryHex, '#334155');
  assert.equal(wholesale.fields.showBarcode, true);
  assert.equal(wholesale.fields.defaultUnit, 'carton');
  assert.equal(wholesale.purchaseMode, 'resale');
  assert.ok(wholesale.itemModes?.includes('Master Carton / Case'));
  assert.ok(wholesale.itemModes?.includes('Van / Route Distribution'));
  const whKeys = wholesale.customFields.map((f) => f.key);
  assert.ok(whKeys.includes('units_per_case'));
  assert.ok(whKeys.includes('min_order_qty'));
  assert.ok(whKeys.includes('bulk_tier_discount'));
  assert.ok(whKeys.includes('dispatch_mode'));
  assert.ok(whKeys.includes('b2b_credit_terms'));
});

test('every vertical photo references an existing file in public/assets/aistudio', () => {
  const rootDir = process.cwd();
  for (const v of BUSINESS_VERTICALS) {
    assert.ok(v.heroImage.startsWith('/assets/aistudio/'), `${v.id} heroImage must be local`);
    const heroOnDisk = path.join(rootDir, 'public', v.heroImage.replace(/^\//, ''));
    assert.equal(fs.existsSync(heroOnDisk), true, `Missing image file: ${heroOnDisk}`);
    for (const img of v.galleryImages) {
      const p = path.join(rootDir, 'public', img.replace(/^\//, ''));
      assert.equal(fs.existsSync(p), true, `Missing gallery image: ${p}`);
    }
  }
});

test('normalizeBusinessVerticalId handles case variations, real estate, ISPs, Energy, Wholesale, and unknown fallback safely', () => {
  assert.equal(normalizeBusinessVerticalId('services'), 'Services');
  assert.equal(normalizeBusinessVerticalId('real estate'), 'Real Estate');
  assert.equal(normalizeBusinessVerticalId('fiber internet'), 'ISPs');
  assert.equal(normalizeBusinessVerticalId('solar installation'), 'Energy');
  assert.equal(normalizeBusinessVerticalId('wholesale distributor depot'), 'Wholesalers & Distributors');
  assert.equal(normalizeBusinessVerticalId('unknown-type'), 'Shopping');
  const units = buildVerticalUnitOptions(getBusinessVertical('Services'), 'box');
  assert.ok(units.includes('session'));
  assert.ok(units.includes('box'));
  assert.ok(units.includes('unit(s)'));
});

