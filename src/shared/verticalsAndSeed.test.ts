import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUSINESS_VERTICALS,
  buildSpecsFromCustomFields,
  formatCustomFieldBadges,
  getBusinessVertical,
  getVerticalCustomFieldsForItem,
} from './businessVerticals.ts';
import { buildBusinessPitchData, isPitchRecordId } from './pitchSeedData.ts';
import {
  estimateBase64Bytes,
  pickCompressedDimensionSteps,
  sanitizeCustomFields,
  sanitizeProductPhotoDataUrl,
} from '../lib/imageCompression.ts';

test('all 15 business verticals have unique IDs, purchaseMode, and customFields', () => {
  assert.equal(BUSINESS_VERTICALS.length, 15);
  const seen = new Set<string>();
  for (const v of BUSINESS_VERTICALS) {
    assert.ok(!seen.has(v.id), `Duplicate vertical id: ${v.id}`);
    seen.add(v.id);
    assert.ok(v.purchaseMode, `Missing purchaseMode on ${v.id}`);
    assert.ok(v.customFields.length >= 3, `Expected >= 3 customFields on ${v.id}`);
  }
  assert.equal(getBusinessVertical('Food').purchaseMode, 'ingredients');
  assert.equal(getBusinessVertical('Services').purchaseMode, 'supplies');
  assert.equal(getBusinessVertical('Travelling & Transport').purchaseMode, 'fleet');
  assert.equal(getBusinessVertical('Travelling & Transport').allowPhotoUpload, false);
  assert.equal(getBusinessVertical('Events & Planners').purchaseMode, 'events_ops');
  assert.deepEqual(getBusinessVertical('Events & Planners').itemModes, [
    'Event Equipment Hire',
    'Event Tickets',
  ]);
});

test('Events vertical filters mode-specific custom fields properly', () => {
  const events = getBusinessVertical('Events & Planners');
  const ticketFields = getVerticalCustomFieldsForItem(events, 'Event Tickets').map((f) => f.key);
  const hireFields = getVerticalCustomFieldsForItem(events, 'Event Equipment Hire').map((f) => f.key);
  assert.ok(ticketFields.includes('ticket_tier'));
  assert.ok(!ticketFields.includes('capacity_or_gear'));
  assert.ok(hireFields.includes('capacity_or_gear'));
  assert.ok(!hireFields.includes('ticket_tier'));
});

test('buildBusinessPitchData includes >= 10 seeded SKUs for each of all 15 verticals plus 5 transport dispatches', () => {
  const pitch = buildBusinessPitchData();
  assert.ok(pitch.skus.length >= 150);
  assert.equal(pitch.dispatches.length, 5);
  for (const sku of pitch.skus) {
    assert.equal(isPitchRecordId(sku.id), true);
  }
  for (const d of pitch.dispatches) {
    assert.equal(isPitchRecordId(d.id), true);
    assert.ok(d.vehicle_plate.length >= 5);
  }
  for (const v of BUSINESS_VERTICALS) {
    const count = pitch.skus.filter((s) => s.category === v.id).length;
    assert.ok(count >= 10, `Vertical ${v.id} has only ${count} seeded items (expected >= 10)`);
  }
});

test('image compression helpers estimate bytes, scale down progressively, and sanitize data URLs', () => {
  const sampleDataUrl = 'data:image/webp;base64,' + 'A'.repeat(400);
  assert.equal(estimateBase64Bytes(sampleDataUrl), 300);
  assert.equal(sanitizeProductPhotoDataUrl(sampleDataUrl), sampleDataUrl);
  assert.equal(sanitizeProductPhotoDataUrl('javascript:alert(1)'), undefined);
  assert.equal(
    sanitizeProductPhotoDataUrl('data:image/webp;base64,' + 'A'.repeat(30_000)),
    undefined
  );

  const steps = pickCompressedDimensionSteps(3840, 2160, 720);
  assert.equal(steps[0].width, 720);
  assert.equal(steps[0].height, 405);
  assert.ok(steps.length >= 3);
});

test('custom field sanitization and spec badge helpers preserve clean data', () => {
  const cleaned = sanitizeCustomFields({
    allergens: '  None / Allergen-Free ',
    empty: '   ',
    serves_pax: '2 People',
  });
  assert.deepEqual(cleaned, {
    allergens: 'None / Allergen-Free',
    serves_pax: '2 People',
  });
  const specs = buildSpecsFromCustomFields(cleaned, 'Charcoal grill');
  assert.match(specs, /None \/ Allergen-Free/);
  assert.match(specs, /2 People/);
  const badges = formatCustomFieldBadges(cleaned, 'Food');
  assert.equal(badges.length, 2);
  assert.equal(badges[0].label, 'Allergens');
});
