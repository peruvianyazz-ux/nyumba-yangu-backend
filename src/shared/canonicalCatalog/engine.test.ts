import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSynonymAwareCanonicalKey,
  buildValidatedNetworkListing,
  presentNetworkOffer,
  resolveEffectiveRegulatoryClass,
  resolveItemToCanonicalCatalog,
  validateAndNormalizeGtin,
} from './engine.ts';
import type {
  CanonicalCatalogItem,
  CanonicalProductAlias,
  CanonicalRegulatoryClassRule,
  CanonicalTokenSynonym,
} from './types.ts';

const SAMPLE_SYNONYMS: CanonicalTokenSynonym[] = [
  {
    id: 'syn_1',
    synonym_type: 'TOKEN',
    source_term: 'mchele',
    target_term: 'rice',
    locale: 'sw-KE',
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
  {
    id: 'syn_2',
    synonym_type: 'PHRASE',
    source_term: 'green grams',
    target_term: 'ndengu',
    locale: 'en-KE',
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
];

const SAMPLE_CATALOG: CanonicalCatalogItem[] = [
  {
    id: 'canon_pishori_2kg',
    name: 'Pishori Rice',
    standard_name: 'Mwea Pishori Aromatic Rice',
    canonical_key: 'aromatic|mwea|pishori|rice',
    gtin: '6161100140011',
    barcode: '6161100140011',
    brand: 'Mwea Millers',
    manufacturer: 'Mwea Cooperative Millers',
    department: 'Pantry & Kitchen',
    category: 'Rice & Grains',
    unit: 'kg',
    unit_of_measure: 'kg',
    specs: 'Grade 1 Mwea Pishori',
    attributes: { origin: 'Kirinyaga', grade: '1' },
    packaging_hierarchy: [
      { level_name: 'Retail Pack', uom: 'kg', qty_in_base: 2, gtin: '6161100140011' },
      { level_name: 'Bale', uom: 'bale', qty_in_base: 24, gtin: null },
    ],
    regulatory_class_code: 'GENERAL_FOOD_BEVERAGE',
    images: [],
    source_provenance: { source_system: 'test_seed', confidence_bps: 10000 },
    ref_price_minor: 45000,
    verification_status: 'NEEDS_VERIFICATION',
    status: 'ACTIVE',
  },
];

const SAMPLE_ALIASES: CanonicalProductAlias[] = [
  {
    id: 'alias_1',
    canonical_id: 'canon_pishori_2kg',
    alias_text: 'Pishori Rice',
    normalized_alias_text: 'pishori rice',
    normalized_token_key: 'pishori|rice',
    locale: 'en-KE',
    source_kind: 'CURATED',
    active: 1,
    verification_status: 'VERIFIED',
  },
];

test('validateAndNormalizeGtin enforces GS1 check digits', () => {
  const valid = validateAndNormalizeGtin('6161100140011');
  assert.equal(valid.valid, true);
  assert.equal(valid.format, 'GTIN-13');
  assert.equal(valid.gtin, '6161100140011');

  const badDigit = validateAndNormalizeGtin('6161100140019');
  assert.equal(badDigit.valid, false);
  assert.equal(badDigit.gtin, null);
});

test('synonym and word-order invariance unifies "rice pishori", "pishori rice", and "mchele pishori"', () => {
  const k1 = buildSynonymAwareCanonicalKey({
    name: 'rice pishori',
    synonyms: SAMPLE_SYNONYMS,
    asOfDate: '2026-06-01',
  });
  const k2 = buildSynonymAwareCanonicalKey({
    name: 'pishori rice',
    synonyms: SAMPLE_SYNONYMS,
    asOfDate: '2026-06-01',
  });
  const k3 = buildSynonymAwareCanonicalKey({
    name: 'mchele pishori',
    synonyms: SAMPLE_SYNONYMS,
    asOfDate: '2026-06-01',
  });
  assert.equal(k1, 'pishori|rice');
  assert.equal(k2, 'pishori|rice');
  assert.equal(k3, 'pishori|rice');
});

test('resolveItemToCanonicalCatalog matches alias regardless of word order and produces ranked suggestions when unmatched', () => {
  const resolved = resolveItemToCanonicalCatalog({
    input: { description: 'rice pishori' },
    catalogItems: SAMPLE_CATALOG,
    aliases: SAMPLE_ALIASES,
    synonyms: SAMPLE_SYNONYMS,
  });
  assert.equal(resolved.matched, true);
  assert.equal(resolved.canonical_id, 'canon_pishori_2kg');
  assert.equal(resolved.match_method, 'EXACT_ALIAS');

  const unmatched = resolveItemToCanonicalCatalog({
    input: { description: 'Kirinyaga Basmati Grain Special', brand: 'OtherBrand' },
    catalogItems: SAMPLE_CATALOG,
    aliases: SAMPLE_ALIASES,
    synonyms: SAMPLE_SYNONYMS,
  });
  assert.equal(unmatched.matched, false);
  assert.equal(unmatched.needs_moderation, true);
});

test('resolveEffectiveRegulatoryClass selects latest effective-dated rule', () => {
  const rules: CanonicalRegulatoryClassRule[] = [
    {
      id: 'r1',
      class_code: 'PHARMA_CONTROLLED',
      authority_code: 'PPB',
      name: 'Old Schedule',
      requires_license: 1,
      requires_batch_expiry: 1,
      restricted_channel_only: 1,
      effective_from: '2024-01-01',
      effective_to: '2025-12-31',
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      notes: null,
    },
    {
      id: 'r2',
      class_code: 'PHARMA_CONTROLLED',
      authority_code: 'PPB',
      name: '2026 Schedule',
      requires_license: 1,
      requires_batch_expiry: 1,
      restricted_channel_only: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      notes: null,
    },
  ];
  assert.equal(resolveEffectiveRegulatoryClass(rules, 'PHARMA_CONTROLLED', '2025-05-01')?.id, 'r1');
  assert.equal(resolveEffectiveRegulatoryClass(rules, 'PHARMA_CONTROLLED', '2026-06-01')?.id, 'r2');
});

test('partner and affiliate listings never present platform-controlled inventory', () => {
  const direct = buildValidatedNetworkListing({
    business_id: 'b1',
    branch_id: 'main',
    canonical_id: 'canon_pishori_2kg',
    listing_type: 'direct_vendor',
    seller_identifier: 'SKU-1',
    seller_description: 'Pishori 2kg',
    shop_name: 'Kenyatta Market Mart',
    price_minor: 44000,
    reported_available_qty: 20,
  });
  assert.equal(direct.platform_controlled_stock, 1);
  assert.equal(direct.stock_control_mode, 'SELLER_POS_CONTROLLED');

  const partner = buildValidatedNetworkListing({
    business_id: 'b2',
    branch_id: 'main',
    canonical_id: 'canon_pishori_2kg',
    listing_type: 'partner',
    partner_code: 'partner_ke',
    seller_identifier: 'PRT-99',
    seller_description: 'Rice Pishori 2kg Partner Bag',
    shop_name: 'Partner Wholesale',
    price_minor: 43000,
    reported_available_qty: 50,
  });
  assert.equal(partner.platform_controlled_stock, 0);
  assert.equal(partner.stock_control_mode, 'PARTNER_EXTERNAL_UNCONTROLLED');

  const presentedPartner = presentNetworkOffer({
    id: 'nl_p',
    business_id: 'b2',
    branch_id: 'main',
    canonical_id: 'canon_pishori_2kg',
    listing_type: 'partner',
    seller_identifier: 'PRT-99',
    seller_description: 'Rice Pishori 2kg Partner Bag',
    shop_name: 'Partner Wholesale',
    price_minor: partner.price_minor,
    reported_available_qty: partner.reported_available_qty,
    disclosure_text: partner.disclosure_text,
    status: 'ACTIVE',
    updated_at: '2026-06-01T00:00:00Z',
  });
  assert.equal(presentedPartner.platform_controlled_stock, false);
  assert.equal(presentedPartner.can_reserve_platform_stock, false);
  assert.match(presentedPartner.stock_disclosure_label, /external stock/i);

  assert.throws(() =>
    buildValidatedNetworkListing({
      business_id: 'b3',
      branch_id: 'main',
      canonical_id: 'canon_pishori_2kg',
      listing_type: 'affiliate',
      seller_identifier: 'AFF-1',
      seller_description: 'Affiliate Pishori',
      shop_name: 'External Store',
      price_minor: 46000,
    })
  );

  const affiliate = buildValidatedNetworkListing({
    business_id: 'b3',
    branch_id: 'main',
    canonical_id: 'canon_pishori_2kg',
    listing_type: 'affiliate',
    seller_identifier: 'AFF-1',
    seller_description: 'Affiliate Pishori',
    shop_name: 'External Store',
    price_minor: 46000,
    reported_available_qty: 999,
    external_offer_url: 'https://partner.example.co.ke/pishori-rice',
  });
  assert.equal(affiliate.platform_controlled_stock, 0);
  assert.equal(affiliate.reported_available_qty, null);
  assert.equal(affiliate.stock_control_mode, 'AFFILIATE_REFERRAL_NO_INVENTORY');
});
