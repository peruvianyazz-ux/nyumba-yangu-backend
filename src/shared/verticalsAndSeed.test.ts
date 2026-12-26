import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUSINESS_VERTICALS,
  buildSpecsFromCustomFields,
  formatCustomFieldBadges,
  getBusinessVertical,
  getVerticalCustomFieldsForItem,
} from './businessVerticals.ts';
import { isPitchRecordId } from './pitchSeedData.ts';
import { validateUsernamePolicy } from './usernamePolicy.ts';
import { isSubscriptionExemptAccount } from './subscriptionEntitlements.ts';
import {
  buildTestAccountSpecs,
  isTestAccountUid,
  isTestAccountUsername,
  TEST_ACCOUNT_COUNT,
} from './testAccounts.ts';
import {
  estimateBase64Bytes,
  pickCompressedDimensionSteps,
  sanitizeCustomFields,
  sanitizeProductPhotoDataUrl,
} from '../lib/imageCompression.ts';

test('all 21 business verticals have unique IDs, purchaseMode, and customFields', () => {
  assert.equal(BUSINESS_VERTICALS.length, 21);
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
  const realEstate = getBusinessVertical('Real Estate');
  assert.equal(realEstate.purchaseMode, 'resale');
  assert.ok(realEstate.itemModes?.includes('For Rent (Monthly)'));
  assert.ok(realEstate.itemModes?.includes('For Sale'));
});

test('Events and Real Estate verticals filter mode-specific custom fields properly', () => {
  const events = getBusinessVertical('Events & Planners');
  const ticketFields = getVerticalCustomFieldsForItem(events, 'Event Tickets').map((f) => f.key);
  const hireFields = getVerticalCustomFieldsForItem(events, 'Event Equipment Hire').map((f) => f.key);
  assert.ok(ticketFields.includes('ticket_tier'));
  assert.ok(!ticketFields.includes('capacity_or_gear'));
  assert.ok(hireFields.includes('capacity_or_gear'));
  assert.ok(!hireFields.includes('ticket_tier'));

  const realEstate = getBusinessVertical('Real Estate');
  const rentFields = getVerticalCustomFieldsForItem(realEstate, 'For Rent (Monthly)').map((f) => f.key);
  const saleFields = getVerticalCustomFieldsForItem(realEstate, 'For Sale').map((f) => f.key);
  assert.ok(rentFields.includes('rent_includes'));
  assert.ok(rentFields.includes('deposit_terms'));
  assert.ok(rentFields.includes('floor_level'));
  assert.ok(saleFields.includes('property_type'));
  assert.ok(saleFields.includes('location_area'));
  assert.ok(saleFields.includes('size_bedrooms'));
});

test('buildTestAccountSpecs defines 21 non-admin development accounts covering all 21 verticals including Agrovet & Farm and Pharmacy & Chemists', () => {
  const specs = buildTestAccountSpecs();
  assert.equal(specs.length, TEST_ACCOUNT_COUNT);
  assert.equal(TEST_ACCOUNT_COUNT, 21);

  const usernames = new Set(specs.map((s) => s.username));
  for (let i = 1; i <= 21; i += 1) {
    assert.equal(usernames.has(`dev${i}`), true);
  }
  const byUsername = new Map(specs.map((s) => [s.username, s]));
  assert.equal(byUsername.get('dev17')?.vendor_profile.business_type, 'Agrovet & Farm');
  assert.equal(byUsername.get('dev18')?.vendor_profile.business_type, 'Wholesalers & Distributors');
  assert.equal(byUsername.get('dev19')?.vendor_profile.business_type, 'ISPs');
  assert.equal(byUsername.get('dev20')?.vendor_profile.business_type, 'Energy');
  assert.equal(byUsername.get('dev21')?.vendor_profile.business_type, 'Pharmacy & Chemists');

  const verticalsCovered = new Set(specs.map((s) => s.vendor_profile.business_type));
  for (const v of BUSINESS_VERTICALS) {
    assert.equal(verticalsCovered.has(v.id), true, `Missing test account coverage for ${v.id}`);
  }
  for (const spec of specs) {
    assert.equal(spec.role, 'vendor');
    assert.equal(isTestAccountUid(spec.uid), true);
    assert.equal(isTestAccountUsername(spec.username), true);
  }
  assert.equal(isTestAccountUsername('admin'), false);
  assert.equal(isPitchRecordId('pitch_sku_123'), true);
  assert.equal(isPitchRecordId('dev_real_123'), false);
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

test('official Dev account usernames and common lookalikes are reserved against impersonation', () => {
  for (const username of ['dev1', 'DEV21', 'dev_1', 'd.e.v.1', 'd3v01', 'dev-02', 'devi', 'devl']) {
    assert.equal(validateUsernamePolicy(username).ok, false, `Expected ${username} to be reserved`);
  }
  assert.equal(validateUsernamePolicy('dev1', { allowAdminOwned: true }).ok, false);
  assert.equal(validateUsernamePolicy('dev22').ok, true);
  assert.equal(validateUsernamePolicy('developer').ok, true);
});

test('Dev subscription exemption is bound to reserved system UIDs, never a claimed username alone', () => {
  assert.deepEqual(isSubscriptionExemptAccount({ uid: 'test_dev_01', username: 'ordinary-name' }), {
    exempt: true,
    reason: 'dev_test_account',
  });
  assert.deepEqual(isSubscriptionExemptAccount({ uid: 'ordinary_user_01', username: 'dev1' }), {
    exempt: false,
    reason: null,
  });
});
