import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateEqualSplitBills,
  buildFoodCogsDeductionJournalInput,
  buildFoodSaleJournalInput,
  buildFoodWastageJournalInput,
  computeFoodOrderTotals,
  computeRecipeCostSummary,
  computeTaxSplitMinor,
  explodeOrderIngredientRequirements,
  resolveEffectiveFoodTaxRule,
} from './engine.ts';
import type { FoodRecipeRecord, FoodTaxRuleRecord } from './types.ts';

test('computeRecipeCostSummary reuses BOM engine for ingredient cost, food cost bps, and margin', () => {
  const summary = computeRecipeCostSummary({
    yield_qty: 2,
    menu_price_minor: 50_000, // KES 500.00 per portion
    std_labour_minor: 4_000, // KES 40.00 per batch
    ingredients: [
      {
        material_sku_id: 'sku_beef',
        material_sku_code: 'BEEF-1',
        material_sku_name: 'Prime Beef',
        unit: 'kg',
        qty_per_batch_milli: 500, // 0.5 kg
        waste_scrap_bps: 1000, // 10% trim -> 0.55 kg
        std_unit_cost_minor: 60_000, // KES 600/kg -> KES 330.00
      },
    ],
  });

  assert.equal(summary.std_ingredient_cost_minor, 33_000);
  assert.equal(summary.std_total_cost_minor, 37_000);
  assert.equal(summary.unit_cost_minor, 18_500); // 37000 / 2
  assert.equal(summary.food_cost_bps, 3700); // 37.00%
  assert.equal(summary.margin_minor, 31_500);
});

test('effective-dated food tax rule resolution and inclusive/exclusive tax split in integer minor units', () => {
  const taxRules: FoodTaxRuleRecord[] = [
    {
      id: 'ftr_old',
      business_id: 'biz_1',
      branch_id: '*',
      tax_code: 'FOOD_STD',
      label: 'Old Rate',
      rate_bps: 1400,
      tax_inclusive: 1,
      output_account_code: '2100',
      effective_from: '2024-01-01',
      effective_to: '2024-12-31',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-01T00:00:00Z',
    },
    {
      id: 'ftr_branch',
      business_id: 'biz_1',
      branch_id: 'westlands',
      tax_code: 'FOOD_STD',
      label: 'Westlands Verified Rate',
      rate_bps: 1600,
      tax_inclusive: 1,
      output_account_code: '2100',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
  ];

  const resolved = resolveEffectiveFoodTaxRule(taxRules, {
    business_id: 'biz_1',
    branch_id: 'westlands',
    tax_code: 'FOOD_STD',
    as_of_date: '2025-06-01',
  });
  assert.equal(resolved?.id, 'ftr_branch');
  assert.equal(resolved?.rate_bps, 1600);

  const inclusive = computeTaxSplitMinor({
    amount_minor: 116_000,
    rate_bps: 1600,
    tax_inclusive: true,
  });
  assert.equal(inclusive.net_minor, 100_000);
  assert.equal(inclusive.tax_minor, 16_000);
  assert.equal(inclusive.gross_minor, 116_000);

  const exclusive = computeTaxSplitMinor({
    amount_minor: 100_000,
    rate_bps: 1600,
    tax_inclusive: false,
  });
  assert.equal(exclusive.net_minor, 100_000);
  assert.equal(exclusive.tax_minor, 16_000);
  assert.equal(exclusive.gross_minor, 116_000);
});

test('computeFoodOrderTotals and allocateEqualSplitBills preserve exact minor-unit integer totals', () => {
  const totals = computeFoodOrderTotals({
    lines: [
      { qty: 2, unit_price_minor: 45_000, modifier_prices_minor: [5_000] }, // (450+50)*2 = 1000.00
    ],
    discount_minor: 10_000, // -100.00 -> 900.00
    service_charge_bps: 500, // 5% of 900.00 = 45.00 -> 945.00
    delivery_fee_minor: 15_000, // +150.00 -> 1095.00
    packaging_fee_minor: 5_000, // +50.00 -> 1145.00
    tax_rate_bps: 1600,
    tax_inclusive: true,
  });

  assert.equal(totals.subtotal_minor, 90_000);
  assert.equal(totals.modifier_total_minor, 10_000);
  assert.equal(totals.service_charge_minor, 4_500);
  assert.equal(totals.total_minor, 114_500);
  assert.equal(totals.net_sales_minor + totals.tax_minor, totals.total_minor);

  const splits = allocateEqualSplitBills({ total_minor: 10_000, split_count: 3 });
  assert.deepEqual(splits, [3334, 3333, 3333]);
  assert.equal(
    splits.reduce((s, x) => s + x, 0),
    10_000
  );
});

test('balanced double-entry sale, COGS deduction, and wastage (5105) journals through erpAccounting', () => {
  const sale = buildFoodSaleJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-06-01',
    orderId: 'ford_1',
    orderNo: 'DLV-250601-AB12',
    channel: 'DELIVERY',
    payments: [
      { method: 'mpesa', amount_minor: 80_000 },
      { method: 'cash', amount_minor: 36_000 },
    ],
    totalMinor: 116_000,
    taxMinor: 16_000,
    createdBy: 'staff_1',
  });

  assert.equal(sale.journal_entry.total_debit_kes, 1160);
  assert.equal(sale.journal_entry.total_credit_kes, 1160);
  assert.equal(
    sale.journal_input.lines.some((l) => l.account_code === '4015' && l.credit_minor === 100_000),
    true
  );
  assert.equal(
    sale.journal_input.lines.some((l) => l.account_code === '2100' && l.credit_minor === 16_000),
    true
  );

  const cogs = buildFoodCogsDeductionJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-06-01',
    orderId: 'ford_1',
    orderNo: 'DLV-250601-AB12',
    cogsMinor: 37_000,
  });
  assert.equal(cogs.journal_entry.total_debit_kes, 370);
  assert.equal(cogs.journal_entry.total_credit_kes, 370);
  assert.equal(cogs.journal_input.lines[0].account_code, '5010');
  assert.equal(cogs.journal_input.lines[1].account_code, '1300');

  const waste = buildFoodWastageJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2025-06-01',
    wastageId: 'fwst_1',
    itemName: 'Tomatoes',
    reasonCode: 'SPOILAGE',
    lossValueMinor: 12_500,
  });
  assert.equal(waste.journal_entry.total_debit_kes, 125);
  assert.equal(waste.journal_entry.total_credit_kes, 125);
  assert.equal(waste.journal_input.lines[0].account_code, '5105');
  assert.equal(waste.journal_input.lines[1].account_code, '1300');
});

test('explodeOrderIngredientRequirements aggregates BOM recipe & modifier ingredients', () => {
  const recipe: FoodRecipeRecord = {
    id: 'frcp_latte',
    business_id: 'biz_1',
    branch_id: 'main',
    bom_id: 'fbom_latte',
    dish_sku_id: 'dish_latte',
    dish_code: 'LATTE',
    dish_name: 'Cafe Latte',
    category: 'Coffee',
    station: 'BARISTA',
    yield_qty: 1,
    yield_unit: 'cup',
    prep_time_mins: 4,
    menu_price_minor: 35_000,
    tax_code: 'FOOD_STD',
    std_ingredient_cost_minor: 8_000,
    std_labour_minor: 0,
    std_overhead_minor: 0,
    std_total_cost_minor: 8_000,
    unit_cost_minor: 8_000,
    food_cost_bps: 2286,
    margin_minor: 27_000,
    is_available: 1,
    active: 1,
    verification_status: 'VERIFIED',
    idempotency_key: 'idem_1',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  };

  const reqs = explodeOrderIngredientRequirements({
    lines: [
      {
        item_type: 'RECIPE',
        recipe_id: 'frcp_latte',
        combo_id: null,
        qty: 3,
        modifiers_json: JSON.stringify([{ modifier_id: 'mod_shot', modifier_name: 'Extra Shot', price_delta_minor: 10_000 }]),
      },
    ],
    recipesById: new Map([[recipe.id, recipe]]),
    ingredientsByRecipeId: new Map([
      [
        recipe.id,
        [
          {
            material_sku_id: 'sku_beans',
            material_sku_code: 'BEANS',
            material_sku_name: 'Espresso Beans',
            unit: 'kg',
            qty_per_batch_milli: 20, // 0.020 kg per cup
            waste_scrap_bps: 0,
            std_unit_cost_minor: 200_000,
          },
        ],
      ],
    ]),
    modifiersById: new Map([
      [
        'mod_shot',
        {
          id: 'mod_shot',
          business_id: 'biz_1',
          branch_id: 'main',
          group_name: 'Coffee',
          modifier_name: 'Extra Shot',
          price_delta_minor: 10_000,
          material_sku_id: 'sku_beans',
          material_sku_code: 'BEANS',
          material_sku_name: 'Espresso Beans',
          qty_milli: 10, // 0.010 kg extra per cup
          unit: 'kg',
          std_unit_cost_minor: 200_000,
          active: 1,
          idempotency_key: 'mod_1',
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
        },
      ],
    ]),
  });

  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].theoretical_qty_milli, 90); // (20 + 10) * 3 = 90 milli kg
  assert.equal(reqs[0].std_total_minor, 18_000); // 0.090 * 200,000
});
