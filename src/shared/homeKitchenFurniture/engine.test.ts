import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFabricCutJournal,
  buildFurnitureCompletionJournal,
  buildFurnitureDepositJournal,
  buildKitchenBreakageJournal,
  buildLinenCustomOrderCompletionJournal,
  buildLinenCustomOrderDepositJournal,
  computeCurtainFabricRequirement,
  computeHomeKitchenFurnitureReport,
  computeWarrantyDates,
  evaluateFabricRollCut,
  evaluateKitchenSetsAvailability,
  resolveEffectiveHlkfPolicy,
} from './engine.ts';
import type {
  FurnitureCustomOrderRecord,
  HlkfPolicyRuleRecord,
  KitchenBreakageLogRecord,
  KitchenSetDefinitionRecord,
  LinenCustomOrderRecord,
  LinenCutLogRecord,
  LinenFabricRollRecord,
} from './types.ts';
import type {
  ProductionCostVarianceRecord,
  ProductionOrderRecord,
} from '../manufacturing/bomEngine.ts';

function sumJournalLines(lines: Array<{ debit_minor?: number; credit_minor?: number }>) {
  const debits = lines.reduce((s, l) => s + Number(l.debit_minor || 0), 0);
  const credits = lines.reduce((s, l) => s + Number(l.credit_minor || 0), 0);
  return { debits, credits };
}

test('resolveEffectiveHlkfPolicy prefers branch-specific and latest effective_from rule', () => {
  const rules: HlkfPolicyRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      branch_id: 'main',
      rule_key: 'OFFCUT_MIN_REUSABLE_CM',
      value_int: 50,
      unit: 'cm',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
    {
      id: 'r2',
      business_id: 'biz_1',
      branch_id: 'br_west',
      rule_key: 'OFFCUT_MIN_REUSABLE_CM',
      value_int: 80,
      unit: 'cm',
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const mainRes = resolveEffectiveHlkfPolicy(rules, {
    branch_id: 'main',
    rule_key: 'OFFCUT_MIN_REUSABLE_CM',
    as_of_date: '2026-06-01',
  });
  assert.equal(mainRes?.value_int, 50);

  const westRes = resolveEffectiveHlkfPolicy(rules, {
    branch_id: 'br_west',
    rule_key: 'OFFCUT_MIN_REUSABLE_CM',
    as_of_date: '2026-06-01',
  });
  assert.equal(westRes?.value_int, 80);
});

test('computeCurtainFabricRequirement calculates symmetric drops, hem allowance & yield bps', () => {
  const calc = computeCurtainFabricRequirement({
    window_width_cm: 240,
    window_drop_cm: 260,
    fullness_ratio_bps: 20_000, // 2.0x
    hem_allowance_cm: 25,
    panels_count: 2,
    fabric_width_cm: 150,
  });

  // 240 * 2.0 = 480cm gathered -> 480 / 150 = 3.2 -> ceil 4 drops (even across 2 panels)
  assert.equal(calc.gathered_width_cm, 480);
  assert.equal(calc.drops_needed, 4);
  assert.equal(calc.cut_length_per_drop_cm, 285);
  assert.equal(calc.total_required_cm, 1140);
  assert.equal(calc.required_metres_milli, 11400);
  assert.equal(calc.estimated_yield_bps, Math.round((4 * 260 * 10_000) / 1140));
});

test('evaluateFabricRollCut handles offcut splitting, small auto-scrap write-off, and balanced journals', () => {
  const roll: LinenFabricRollRecord = {
    id: 'roll_1',
    business_id: 'biz_1',
    branch_id: 'main',
    roll_code: 'ROLL-VEL-01',
    sku_id: 'sku_vel',
    item_name: 'Blackout Velvet',
    fabric_type: 'Velvet',
    sell_mode: 'BOTH',
    width_cm: 150,
    initial_length_cm: 1000,
    remaining_length_cm: 1000,
    cost_per_metre_minor: 80_000, // KES 800/m
    sell_price_per_metre_minor: 150_000, // KES 1,500/m
    sell_price_per_roll_minor: 1_400_000,
    status: 'ACTIVE',
    created_at: '2026-04-01T00:00:00Z',
    updated_at: '2026-04-01T00:00:00Z',
  };

  // Cut 600cm + 20cm explicit scrap + keep 150cm reusable offcut -> 230cm left on parent roll
  const cut1 = evaluateFabricRollCut({
    roll,
    cut_length_cm: 600,
    scrap_cm: 20,
    create_offcut_roll: true,
    offcut_length_cm: 150,
    min_reusable_offcut_cm: 50,
  });
  assert.equal(cut1.offcut_generated_cm, 150);
  assert.equal(cut1.remaining_after_cm, 230);
  assert.equal(cut1.total_scrap_cm, 20);
  assert.equal(cut1.material_cost_minor, 480_000);
  assert.equal(cut1.scrap_loss_minor, 16_000);
  assert.equal(cut1.sale_revenue_minor, 900_000);

  const jCut = buildFabricCutJournal({
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-04-02',
    cut_id: 'cut_1',
    roll_code: roll.roll_code,
    material_cost_minor: cut1.material_cost_minor,
    scrap_loss_minor: cut1.scrap_loss_minor,
    sale_revenue_minor: cut1.sale_revenue_minor,
    payment_method: 'mpesa',
    record_counter_sale: true,
    created_by: 'usr_1',
  });
  assert.ok(jCut);
  const sums = sumJournalLines(jCut.lines);
  assert.equal(sums.debits, sums.credits);
  assert.ok(jCut.lines.some((l) => l.account_code === '5105' && l.debit_minor === 16_000));

  // Cut 200cm when remaining is 230cm -> 30cm left < 50cm min reusable -> auto-scrap & DEPLETED
  const cut2 = evaluateFabricRollCut({
    roll: { ...roll, remaining_length_cm: 230 },
    cut_length_cm: 200,
    min_reusable_offcut_cm: 50,
  });
  assert.equal(cut2.auto_scrap_remainder_cm, 30);
  assert.equal(cut2.remaining_after_cm, 0);
  assert.equal(cut2.roll_next_status, 'DEPLETED');
});

test('linen and furniture custom order deposit & completion journals balance cleanly including warranty reserve', () => {
  const linenDep = buildLinenCustomOrderDepositJournal({
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-04-02',
    order: {
      id: 'lco_1',
      order_no: 'LIN-001',
      customer_name: 'Amina',
      deposit_paid_minor: 500_000,
      payment_method: 'mpesa',
    },
  });
  assert.deepEqual(sumJournalLines(linenDep.lines), { debits: 500_000, credits: 500_000 });
  assert.ok(linenDep.lines.some((l) => l.account_code === '2320' && l.credit_minor === 500_000));

  const linenCmp = buildLinenCustomOrderCompletionJournal({
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-04-06',
    order: {
      id: 'lco_1',
      order_no: 'LIN-001',
      customer_name: 'Amina',
      quoted_total_minor: 1_200_000,
      tax_minor: 165_517,
      deposit_paid_minor: 500_000,
      actual_material_cost_minor: 420_000,
      payment_method: 'mpesa',
    },
    final_payment_method: 'bank',
  });
  const lCmpSums = sumJournalLines(linenCmp.lines);
  assert.equal(lCmpSums.debits, lCmpSums.credits);
  assert.ok(linenCmp.lines.some((l) => l.account_code === '1030' && l.debit_minor === 700_000));
  assert.ok(linenCmp.lines.some((l) => l.account_code === '2100' && l.credit_minor === 165_517));

  const furnDep = buildFurnitureDepositJournal({
    business_id: 'biz_1',
    entry_date: '2026-04-03',
    order: {
      id: 'furn_1',
      order_no: 'FUR-001',
      customer_name: 'Brian',
      deposit_paid_minor: 3_000_000,
      payment_method: 'bank',
    },
  });
  assert.deepEqual(sumJournalLines(furnDep.lines), { debits: 3_000_000, credits: 3_000_000 });

  const furnCmp = buildFurnitureCompletionJournal({
    business_id: 'biz_1',
    entry_date: '2026-04-18',
    order: {
      id: 'furn_1',
      order_no: 'FUR-001',
      customer_name: 'Brian',
      quoted_price_minor: 8_000_000,
      installation_fee_minor: 500_000,
      tax_minor: 0,
      deposit_paid_minor: 3_000_000,
      payment_method: 'bank',
    },
    final_payment_method: 'mpesa',
    warranty_reserve_bps: 200, // 2% warranty reserve on net revenue
  });
  const fCmpSums = sumJournalLines(furnCmp.lines);
  assert.equal(fCmpSums.debits, fCmpSums.credits);
  assert.ok(furnCmp.lines.some((l) => l.account_code === '2400' && l.credit_minor === 170_000));
  assert.ok(furnCmp.lines.some((l) => l.account_code === '5230' && l.debit_minor === 170_000));
});

test('evaluateKitchenSetsAvailability & buildKitchenBreakageJournal track component bottlenecks and claims', () => {
  const sets: KitchenSetDefinitionRecord[] = [
    {
      id: 'kset_1',
      business_id: 'biz_1',
      branch_id: 'main',
      set_code: 'SET-GRN-10',
      name: '10-Piece Cookware Set',
      category_tag: 'Cookware',
      set_sell_price_minor: 1_500_000,
      total_component_cost_minor: 0,
      total_loose_retail_minor: 0,
      allow_loose_sale: true,
      assembled_stock_qty: 2,
      active: true,
      created_at: '2026-04-01T00:00:00Z',
      updated_at: '2026-04-01T00:00:00Z',
      components: [
        {
          id: 'c1',
          set_id: 'kset_1',
          business_id: 'biz_1',
          line_no: 1,
          component_sku_id: 'sku_pot24',
          component_name: '24cm Casserole Pot',
          qty_per_set: 1,
          unit: 'piece',
          unit_cost_minor: 280_000,
          loose_sell_price_minor: 450_000,
          is_breakable: false,
          created_at: '2026-04-01T00:00:00Z',
        },
        {
          id: 'c2',
          set_id: 'kset_1',
          business_id: 'biz_1',
          line_no: 2,
          component_sku_id: 'sku_lid24',
          component_name: 'Tempered Glass Lid 24cm',
          qty_per_set: 2,
          unit: 'piece',
          unit_cost_minor: 90_000,
          loose_sell_price_minor: 180_000,
          is_breakable: true,
          created_at: '2026-04-01T00:00:00Z',
        },
      ],
    },
  ];
  const stockMap = new Map([
    ['sku_pot24', 10],
    ['sku_lid24', 7], // limits buildable sets to floor(7/2) = 3
  ]);
  const evaluated = evaluateKitchenSetsAvailability(sets, stockMap);
  assert.equal(evaluated[0]?.total_component_cost_minor, 460_000);
  assert.equal(evaluated[0]?.total_loose_retail_minor, 810_000);
  assert.equal(evaluated[0]?.buildable_sets, 3);
  assert.equal(evaluated[0]?.total_effective_sets, 5);
  assert.equal(evaluated[0]?.bottleneck_component, 'Tempered Glass Lid 24cm');

  const claimJournal = buildKitchenBreakageJournal({
    business_id: 'biz_1',
    entry_date: '2026-04-05',
    log_id: 'brk_1',
    log_no: 'BRK-001',
    item_name: 'Tempered Glass Lid 24cm',
    resolution_action: 'SUPPLIER_CLAIM',
    total_cost_minor: 180_000,
  });
  assert.deepEqual(sumJournalLines(claimJournal.lines), { debits: 180_000, credits: 180_000 });
  assert.ok(claimJournal.lines.some((l) => l.account_code === '1140' && l.debit_minor === 180_000));
});

test('computeWarrantyDates & computeHomeKitchenFurnitureReport consolidate profitability and variances', () => {
  const wDates = computeWarrantyDates('2026-04-10', 24);
  assert.deepEqual(wDates, {
    warranty_start_date: '2026-04-10',
    warranty_end_date: '2028-04-10',
  });

  const rolls: LinenFabricRollRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      branch_id: 'main',
      roll_code: 'R1',
      item_name: 'Velvet',
      fabric_type: 'Velvet',
      sell_mode: 'METRE',
      width_cm: 150,
      initial_length_cm: 3000,
      remaining_length_cm: 2000,
      cost_per_metre_minor: 50_000,
      sell_price_per_metre_minor: 100_000,
      sell_price_per_roll_minor: 0,
      status: 'ACTIVE',
      created_at: '2026-04-01T00:00:00Z',
      updated_at: '2026-04-01T00:00:00Z',
    },
  ];
  const cuts: LinenCutLogRecord[] = [
    {
      id: 'c1',
      business_id: 'biz_1',
      branch_id: 'main',
      roll_id: 'r1',
      roll_code: 'R1',
      cut_length_cm: 950,
      scrap_cm: 50,
      offcut_generated_cm: 0,
      yield_bps: 9500,
      sale_revenue_minor: 950_000,
      material_cost_minor: 475_000,
      scrap_loss_minor: 25_000,
      created_at: '2026-04-02T00:00:00Z',
    },
  ];
  const linenOrders: LinenCustomOrderRecord[] = [
    {
      id: 'lo_1',
      business_id: 'biz_1',
      branch_id: 'main',
      order_no: 'LIN-1',
      order_category: 'CURTAINS',
      customer_name: 'Nadia',
      measurements_json: {},
      width_cm: 200,
      drop_cm: 250,
      fullness_ratio_bps: 20_000,
      hem_allowance_cm: 20,
      panels_count: 2,
      required_metres_milli: 8000,
      estimated_yield_bps: 9200,
      quoted_total_minor: 1_500_000,
      tax_minor: 0,
      deposit_paid_minor: 600_000,
      balance_due_minor: 0,
      actual_material_cost_minor: 600_000,
      actual_labour_cost_minor: 150_000,
      actual_scrap_cost_minor: 25_000,
      payment_method: 'mpesa',
      status: 'COMPLETED',
      created_at: '2026-04-01T00:00:00Z',
      updated_at: '2026-04-05T00:00:00Z',
    },
  ];
  const furnitureOrders: FurnitureCustomOrderRecord[] = [
    {
      id: 'fo_1',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'default',
      order_no: 'FUR-1',
      customer_name: 'Kamau',
      piece_name: 'Mvule Dining Table',
      piece_category: 'DINING',
      production_order_id: 'po_1',
      primary_material: 'Mvule Hardwood',
      finish_option: 'Matte Oil',
      custom_specs_json: {},
      qty: 1,
      quoted_price_minor: 9_000_000,
      installation_fee_minor: 300_000,
      tax_minor: 0,
      deposit_paid_minor: 4_000_000,
      balance_due_minor: 0,
      payment_method: 'bank',
      stage: 'INSTALLED_COMPLETED',
      std_cost_minor: 5_000_000,
      actual_material_minor: 3_600_000,
      actual_labour_minor: 1_400_000,
      actual_overhead_minor: 400_000,
      total_variance_minor: 400_000,
      installation_required: true,
      warranty_months: 12,
      warranty_status: 'ACTIVE',
      created_at: '2026-04-01T00:00:00Z',
      updated_at: '2026-04-12T00:00:00Z',
    },
  ];
  const prodOrders: ProductionOrderRecord[] = [
    {
      id: 'po_1',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'default',
      order_no: 'MO-1',
      bom_id: 'bom_1',
      finished_sku_id: 'sku_fg',
      finished_sku_code: 'TBL-MVL-01',
      finished_sku_name: 'Mvule Dining Table',
      order_date: '2026-04-01',
      status: 'COMPLETED',
      planned_qty: 1,
      produced_qty: 1,
      scrap_qty: 0,
      std_material_minor: 3_200_000,
      std_labour_minor: 1_400_000,
      std_overhead_minor: 400_000,
      actual_material_minor: 3_600_000,
      actual_labour_minor: 1_400_000,
      actual_overhead_minor: 400_000,
      wip_balance_minor: 0,
      finished_unit_cost_minor: 5_000_000,
      total_variance_minor: 400_000,
      created_by: 'usr_1',
      idempotency_key: 'idem_po_1',
      created_at: '2026-04-01T00:00:00Z',
      updated_at: '2026-04-12T00:00:00Z',
    },
  ];
  const variances: ProductionCostVarianceRecord[] = [
    {
      id: 'v1',
      production_order_id: 'po_1',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-04-12',
      period_ym: '2026-04',
      material_price_var_minor: 150_000,
      material_usage_var_minor: 250_000,
      labour_rate_var_minor: 0,
      labour_efficiency_var_minor: 0,
      overhead_var_minor: 0,
      total_variance_minor: 400_000,
      idempotency_key: 'idem_var_1',
      created_by: 'usr_1',
      created_at: '2026-04-12T00:00:00Z',
    },
  ];
  const breakageLogs: KitchenBreakageLogRecord[] = [];
  const kitchenSets: KitchenSetDefinitionRecord[] = [];

  const rep = computeHomeKitchenFurnitureReport({
    as_of_date: '2026-04-12',
    variance_alert_threshold_bps: 500, // 5%
    rolls,
    cut_logs: cuts,
    linen_orders: linenOrders,
    kitchen_sets: kitchenSets,
    breakage_logs: breakageLogs,
    furniture_orders: furnitureOrders,
    production_orders: prodOrders,
    production_variances: variances,
  });

  assert.equal(rep.custom_order_profitability.order_count, 2);
  assert.equal(rep.custom_order_profitability.total_revenue_minor, 10_800_000);
  assert.equal(rep.custom_order_profitability.total_cost_minor, 6_175_000);
  assert.equal(rep.custom_order_profitability.total_profit_minor, 4_625_000);
  assert.equal(rep.manufacturing_variances.order_count, 1);
  assert.equal(rep.manufacturing_variances.total_variance_minor, 400_000);
  assert.equal(rep.manufacturing_variances.alert_count, 1); // 400k / 5M = 800 bps > 500 bps
  assert.equal(rep.linen_yield_summary.avg_yield_bps, 9500);
});
