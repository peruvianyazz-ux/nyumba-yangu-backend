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
import { FIFTEEN_DEPARTMENTS } from './kenyaCatalog500k.ts';

test('BUSINESS_VERTICALS covers all 15 retail departments plus Real Estate (16 total) with Shopping as default', () => {
  assert.equal(DEFAULT_BUSINESS_VERTICAL, 'Shopping');
  assert.equal(BUSINESS_VERTICALS.length, FIFTEEN_DEPARTMENTS.length + 1);
  const ids = new Set<string>(BUSINESS_VERTICALS.map((v) => v.id));
  for (const dept of FIFTEEN_DEPARTMENTS) {
    assert.equal(ids.has(dept), true, `Missing vertical config for ${dept}`);
  }
  assert.equal(ids.has('Real Estate'), true, 'Missing vertical config for Real Estate');
});

test('Shopping preserves the exact default green theme while Services, Food, and Real Estate adapt appropriately', () => {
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

test('normalizeBusinessVerticalId handles case variations, real estate, and unknown fallback safely', () => {
  assert.equal(normalizeBusinessVerticalId('services'), 'Services');
  assert.equal(normalizeBusinessVerticalId('real estate'), 'Real Estate');
  assert.equal(normalizeBusinessVerticalId('unknown-type'), 'Shopping');
  const units = buildVerticalUnitOptions(getBusinessVertical('Services'), 'box');
  assert.ok(units.includes('session'));
  assert.ok(units.includes('box'));
  assert.ok(units.includes('unit(s)'));
});
