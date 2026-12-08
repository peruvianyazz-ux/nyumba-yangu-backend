import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUSINESS_VERTICALS,
  getVerticalCapabilities,
} from '../businessVerticals.ts';
import type { VendorSku } from '../types.ts';
import {
  allocateFefoBatches,
  allowedDimensionsForCapabilities,
  buildRentalJournalEntry,
  calculateRentalQuoteMinor,
  computeExpiryDateFromShelfLife,
  evaluateShelfLifeStatus,
  formatVariantLabel,
  generateVariantMatrix,
  kesToMinorInt,
  resolveEffectiveItemModelPolicy,
  resolvePackagingHierarchy,
  resolvePosCartLinePricing,
  validateImeiLuhn,
  type ItemBatchLotRecord,
  type ItemModelBundle,
  type ItemModelPolicyRecord,
} from './itemModel.ts';

test('all 21 business verticals expose domain-appropriate capabilities', () => {
  assert.equal(BUSINESS_VERTICALS.length, 21);

  for (const v of BUSINESS_VERTICALS) {
    assert.ok(v.capabilities, `Missing capabilities for vertical ${v.id}`);
    const dims = allowedDimensionsForCapabilities(v.capabilities);
    assert.ok(dims.length >= 1, `Vertical ${v.id} must allow at least 1 stock dimension`);
  }

  const pharmacy = getVerticalCapabilities('Pharmacy & Chemists');
  assert.equal(pharmacy.batch_lot_expiry, true);
  assert.equal(pharmacy.fefo_picking, true);
  assert.equal(pharmacy.perishable_shelf_life, true);
  assert.equal(pharmacy.unit_conversions, true);
  assert.equal(pharmacy.packaging_hierarchy, true);

  const electronics = getVerticalCapabilities('Electronics & Appliances');
  assert.equal(electronics.serial_imei_tracking, true);
  assert.equal(electronics.variant_matrix, true);

  const clothes = getVerticalCapabilities('Clothes & Shoes');
  assert.equal(clothes.variant_matrix, true);
  assert.deepEqual(clothes.variant_axes, ['size', 'colour', 'style', 'season']);

  const events = getVerticalCapabilities('Events, Catering & Venues');
  assert.equal(events.rental_serialised_assets, true);

  const realEstate = getVerticalCapabilities('Real Estate & Property');
  assert.equal(realEstate.area_stock, true);
  assert.equal(realEstate.rental_serialised_assets, true);

  const hardware = getVerticalCapabilities('Hardware & Building Materials');
  assert.equal(hardware.weight_stock, true);
  assert.equal(hardware.length_stock, true);
  assert.equal(hardware.area_stock, true);
  assert.equal(hardware.volume_stock, true);
});

test('resolvePackagingHierarchy builds multi-tier factors and rejects cycles', () => {
  const nodes = resolvePackagingHierarchy('piece', [
    { unit_code: 'piece', unit_label: 'Piece', parent_unit_code: null, units_per_parent: 1, is_default_pos: true },
    { unit_code: 'dozen', unit_label: 'Dozen (12)', parent_unit_code: 'piece', units_per_parent: 12, sell_price_minor: 110_00 },
    { unit_code: 'carton', unit_label: 'Carton (24 pcs)', parent_unit_code: 'dozen', units_per_parent: 2, sell_price_minor: 210_00 },
  ]);

  const byCode = new Map(nodes.map((n) => [n.unit_code, n]));
  assert.equal(byCode.get('piece')?.to_base_factor, 1);
  assert.equal(byCode.get('piece')?.hierarchy_level, 0);
  assert.equal(byCode.get('dozen')?.to_base_factor, 12);
  assert.equal(byCode.get('dozen')?.hierarchy_level, 1);
  assert.equal(byCode.get('carton')?.to_base_factor, 24);
  assert.equal(byCode.get('carton')?.hierarchy_level, 2);

  // Roll -> Metre -> cm example
  const lengthNodes = resolvePackagingHierarchy('metre', [
    { unit_code: 'metre', unit_label: 'Metre', parent_unit_code: null, units_per_parent: 1 },
    { unit_code: 'roll', unit_label: 'Roll (50m)', parent_unit_code: 'metre', units_per_parent: 50 },
  ]);
  assert.equal(lengthNodes.find((n) => n.unit_code === 'roll')?.to_base_factor, 50);

  // Circular packaging chain throws
  assert.throws(() =>
    resolvePackagingHierarchy('piece', [
      { unit_code: 'pack', parent_unit_code: 'box', units_per_parent: 6 },
      { unit_code: 'box', parent_unit_code: 'pack', units_per_parent: 4 },
    ])
  );
});

test('generateVariantMatrix creates cartesian matrix and preserves existing stock/prices', () => {
  const initial = generateVariantMatrix({
    business_id: 'biz_1',
    branch_id: 'main',
    sku_id: 'sku_shoe_1',
    sku_code: 'AIR90',
    input: {
      sizes: ['41', '42'],
      colours: ['Black', 'White'],
      styles: ['Low'],
      seasons: ['2026'],
      default_stock_qty: 5,
      default_price_override_minor: 450_000,
    },
  });

  assert.equal(initial.length, 4);
  assert.equal(initial[0].variant_code, 'AIR90-41-BLACK-LOW-2026');
  assert.equal(formatVariantLabel(initial[0]), '41 · Black · Low · 2026');
  assert.equal(initial[0].stock_qty, 5);

  // Update existing override and regenerate adding a third size
  initial[0].stock_qty = 19;
  initial[0].price_override_minor = 499_900;
  const regenerated = generateVariantMatrix({
    business_id: 'biz_1',
    branch_id: 'main',
    sku_id: 'sku_shoe_1',
    sku_code: 'AIR90',
    input: {
      sizes: ['41', '42', '43'],
      colours: ['Black', 'White'],
      styles: ['Low'],
      seasons: ['2026'],
      default_stock_qty: 2,
    },
    existing: initial,
  });

  assert.equal(regenerated.length, 6);
  const kept = regenerated.find((v) => v.size === '41' && v.colour === 'Black');
  assert.equal(kept?.stock_qty, 19);
  assert.equal(kept?.price_override_minor, 499_900);
});

test('validateImeiLuhn checks 15-digit IMEI Luhn check digit strictly', () => {
  // Valid 15-digit TAC+SNR+CD: 356938035643809
  const ok = validateImeiLuhn('356938-03564380-9');
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, '356938035643809');

  const badDigit = validateImeiLuhn('356938035643808');
  assert.equal(badDigit.valid, false);
  assert.match(badDigit.reason || '', /Luhn/);

  const wrongLen = validateImeiLuhn('1234567890');
  assert.equal(wrongLen.valid, false);
});

test('shelf life calculation and FEFO batch allocation prioritize earliest non-expired lot', () => {
  const computedExp = computeExpiryDateFromShelfLife('2026-06-01', 14);
  assert.equal(computedExp, '2026-06-15');

  assert.equal(evaluateShelfLifeStatus('2026-06-05', '2026-06-10').health, 'EXPIRED');
  assert.equal(evaluateShelfLifeStatus('2026-06-20', '2026-06-10', 14).health, 'NEAR_EXPIRY');
  assert.equal(evaluateShelfLifeStatus('2026-08-01', '2026-06-10', 14).health, 'FRESH');

  const batches: ItemBatchLotRecord[] = [
    {
      id: 'b_expired',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'main',
      sku_id: 'sku_milk',
      batch_no: 'LOT-OLD',
      expiry_date: '2026-06-05',
      received_date: '2026-05-20',
      qty_on_hand: 10,
      qty_reserved: 0,
      unit_cost_minor: 50_00,
      status: 'ACTIVE',
    },
    {
      id: 'b_later',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'main',
      sku_id: 'sku_milk',
      batch_no: 'LOT-AUG',
      expiry_date: '2026-08-01',
      received_date: '2026-06-08',
      qty_on_hand: 12,
      qty_reserved: 0,
      unit_cost_minor: 60_00,
      status: 'ACTIVE',
    },
    {
      id: 'b_near',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'main',
      sku_id: 'sku_milk',
      batch_no: 'LOT-JUN20',
      expiry_date: '2026-06-20',
      received_date: '2026-06-09',
      qty_on_hand: 4,
      qty_reserved: 1,
      unit_cost_minor: 55_00,
      status: 'ACTIVE',
    },
  ];

  const fefo = allocateFefoBatches(batches, 5, {
    as_of_date: '2026-06-10',
    picking_policy: 'FEFO',
    near_expiry_alert_days: 14,
  });

  assert.equal(fefo.skipped_expired_qty, 10);
  assert.equal(fefo.allocated_qty, 5);
  assert.equal(fefo.shortfall_qty, 0);
  // 3 available (4 - 1 reserved) taken from LOT-JUN20, remaining 2 from LOT-AUG
  assert.equal(fefo.allocations[0].batch_no, 'LOT-JUN20');
  assert.equal(fefo.allocations[0].qty_allocated, 3);
  assert.equal(fefo.allocations[1].batch_no, 'LOT-AUG');
  assert.equal(fefo.allocations[1].qty_allocated, 2);
  // Weighted avg cost: (3*5500 + 2*6000) / 5 = 5700
  assert.equal(fefo.weighted_unit_cost_minor, 5700);
});

test('resolvePosCartLinePricing resolves unit conversions, variants, FEFO batch & warnings', () => {
  const sku: VendorSku = {
    id: 'sku_amox',
    sku_code: 'AMOX500',
    name: 'Amoxicillin 500mg Caps',
    category: 'Antibiotics',
    specs: 'Strip of 10 / Box of 100',
    unit: 'capsule',
    cost_price: 8,
    sell_price: 15,
    units_remaining: 400,
    reorder_level: 50,
    published: false,
    updated: '2026-06-10T00:00:00.000Z',
  };

  const bundle: ItemModelBundle = {
    profile: {
      business_id: 'biz_pharma',
      sku_id: 'sku_amox',
      stock_dimension: 'UNIT',
      base_unit: 'capsule',
      allow_fractional_qty: false,
      shelf_life_days: 365,
      min_sell_remaining_days: 7,
      picking_policy: 'FEFO',
      track_variants: true,
      track_serials: false,
      track_batches: true,
      is_rental_asset: false,
      rental_rate_unit: 'day',
      rental_rate_minor: 0,
      rental_deposit_minor: 0,
      verification_status: 'NEEDS_VERIFICATION',
    },
    conversions: [
      {
        id: 'c_cap',
        business_id: 'biz_pharma',
        sku_id: 'sku_amox',
        unit_code: 'capsule',
        unit_label: 'Capsule',
        parent_unit_code: null,
        units_per_parent: 1,
        to_base_factor: 1,
        hierarchy_level: 0,
        is_default_pos: false,
        is_purchase_default: false,
        active: true,
      },
      {
        id: 'c_strip',
        business_id: 'biz_pharma',
        sku_id: 'sku_amox',
        unit_code: 'strip',
        unit_label: 'Strip (10)',
        parent_unit_code: 'capsule',
        units_per_parent: 10,
        to_base_factor: 10,
        hierarchy_level: 1,
        sell_price_minor: kesToMinorInt(130),
        is_default_pos: true,
        is_purchase_default: false,
        active: true,
      },
      {
        id: 'c_box',
        business_id: 'biz_pharma',
        sku_id: 'sku_amox',
        unit_code: 'box',
        unit_label: 'Box (100)',
        parent_unit_code: 'strip',
        units_per_parent: 10,
        to_base_factor: 100,
        hierarchy_level: 2,
        sell_price_minor: kesToMinorInt(1200),
        is_default_pos: false,
        is_purchase_default: true,
        active: true,
      },
    ],
    variants: [
      {
        id: 'var_peds',
        business_id: 'biz_pharma',
        branch_id: 'main',
        sku_id: 'sku_amox',
        variant_code: 'AMOX-PEDS',
        size: '250mg',
        colour: 'Pink',
        price_override_minor: kesToMinorInt(12),
        stock_qty: 150,
        reorder_level: 20,
        active: true,
      },
    ],
    batches: [
      {
        id: 'bat_1',
        business_id: 'biz_pharma',
        branch_id: 'main',
        warehouse_id: 'main',
        sku_id: 'sku_amox',
        batch_no: 'AMX-2026-A',
        expiry_date: '2026-09-01',
        received_date: '2026-03-01',
        qty_on_hand: 250,
        qty_reserved: 0,
        unit_cost_minor: 800,
        status: 'ACTIVE',
      },
    ],
    serials: [],
  };

  // Default POS unit picks strip (10 capsules), conversion price KES 130
  const stripRes = resolvePosCartLinePricing({
    sku,
    bundle,
    qty: 2,
    as_of_date: '2026-06-10',
  });
  assert.equal(stripRes.sell_unit, 'strip');
  assert.equal(stripRes.conversion_factor, 10);
  assert.equal(stripRes.base_qty, 20);
  assert.equal(stripRes.sell_unit_price_kes, 130);
  assert.equal(stripRes.line_total_kes, 260);
  assert.equal(stripRes.price_source, 'conversion_price');
  assert.equal(stripRes.suggested_batch_no, 'AMX-2026-A');

  // Selling a Box scales factor=100, price KES 1,200
  const boxRes = resolvePosCartLinePricing({
    sku,
    bundle,
    sell_unit: 'box',
    qty: 1,
    as_of_date: '2026-06-10',
  });
  assert.equal(boxRes.base_qty, 100);
  assert.equal(boxRes.sell_unit_price_kes, 1200);

  // Selecting variant scales variant override proportionally by conversion
  const varRes = resolvePosCartLinePricing({
    sku,
    bundle,
    sell_unit: 'strip',
    variant_id: 'var_peds',
    qty: 1,
    as_of_date: '2026-06-10',
  });
  assert.equal(varRes.price_source, 'variant_override');
  // 12 * 130 / 15 = 104 KES per strip
  assert.equal(varRes.sell_unit_price_kes, 104);
});

test('effective-dated item model policies and rental journals balance cleanly', () => {
  const policies: ItemModelPolicyRecord[] = [
    {
      id: 'p_global',
      business_id: 'biz_1',
      branch_id: 'main',
      vertical_id: '*',
      policy_code: 'FEFO_MIN_REMAINING_DAYS',
      policy_value_text: '3',
      policy_value_int: 3,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
    {
      id: 'p_branch_pharma',
      business_id: 'biz_1',
      branch_id: 'westlands',
      vertical_id: 'Pharmacy & Chemists',
      policy_code: 'FEFO_MIN_REMAINING_DAYS',
      policy_value_text: '30',
      policy_value_int: 30,
      effective_from: '2026-06-01',
      effective_to: null,
      verification_status: 'VERIFIED',
    },
  ];

  const resolved = resolveEffectiveItemModelPolicy(policies, {
    business_id: 'biz_1',
    branch_id: 'westlands',
    vertical_id: 'Pharmacy & Chemists',
    policy_code: 'FEFO_MIN_REMAINING_DAYS',
    as_of_date: '2026-06-15',
  });
  assert.equal(resolved?.id, 'p_branch_pharma');
  assert.equal(resolved?.policy_value_int, 30);

  const quote = calculateRentalQuoteMinor({
    rate_minor: kesToMinorInt(2500),
    periods: 3,
    deposit_minor: kesToMinorInt(5000),
    overdue_periods: 1,
    late_fee_bps: 1000,
  });
  assert.equal(quote.rental_charge_minor, 750_000);
  assert.equal(quote.late_fee_minor, 25_000);
  assert.equal(quote.total_due_upfront_minor, 1_250_000);

  const issueJournal = buildRentalJournalEntry({
    journal_id: 'jrn_issue_1',
    business_id: 'biz_1',
    entry_date: '2026-06-15',
    contract_id: 'rent_1',
    action: 'issue',
    payment_account_code: '1020',
    rental_charge_minor: quote.rental_charge_minor,
    deposit_minor: quote.deposit_minor,
  });
  assert.equal(issueJournal.total_debit_kes, 12500);
  assert.equal(issueJournal.total_credit_kes, 12500);

  const returnJournal = buildRentalJournalEntry({
    journal_id: 'jrn_ret_1',
    business_id: 'biz_1',
    entry_date: '2026-06-18',
    contract_id: 'rent_1',
    action: 'return',
    payment_account_code: '1020',
    rental_charge_minor: quote.rental_charge_minor,
    deposit_minor: kesToMinorInt(5000),
    damage_fee_minor: kesToMinorInt(1200),
    deposit_refund_minor: kesToMinorInt(3800),
  });
  assert.equal(returnJournal.total_debit_kes, 5000);
  assert.equal(returnJournal.total_credit_kes, 5000);
});
