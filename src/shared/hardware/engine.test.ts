import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allocateCuttingPlan,
  buildContractorPaymentJournalInput,
  buildCuttingWastageJournalInput,
  buildProjectCogsRecognitionJournalInput,
  buildProjectInvoiceJournalInput,
  buildProjectMaterialIssueJournalInput,
  buildSupplierComparisonGroups,
  checkContractorCredit,
  computeBoqLineEstimates,
  computeDimensionalLinePricingMinor,
  computeProgressClaimAmounts,
  computeProjectMaterialProfitability,
  convertDimensionalQty,
  normalizeSupplierQuotePriceMinor,
  resolveEffectiveHwPolicyRule,
  resolveEffectiveHwTaxRule,
} from './engine.ts';
import type {
  HardwareBoqRecord,
  HardwareContractorRecord,
  HardwareCuttingJobRecord,
  HardwareDeliveryRecord,
  HardwareDimensionalItemRecord,
  HardwarePolicyRuleRecord,
  HardwareProgressClaimRecord,
  HardwareProjectInvoiceRecord,
  HardwareProjectMaterialIssueRecord,
  HardwareQuotationRecord,
  HardwareStockPieceRecord,
  HardwareSupplierQuoteRecord,
  HardwareTaxRuleRecord,
} from './types.ts';

function sumJournalMinor(lines: Array<{ debit_minor?: number; credit_minor?: number }>) {
  return {
    debit: lines.reduce((s, l) => s + Number(l.debit_minor || 0), 0),
    credit: lines.reduce((s, l) => s + Number(l.credit_minor || 0), 0),
  };
}

test('unit conversions work accurately across length, area, volume, weight, and density-bridged mixes', () => {
  // Length: 12m -> ft, mm, and 6m standard bars ('length')
  assert.equal(
    Math.round(
      convertDimensionalQty({
        qty: 12,
        fromUnit: 'm',
        toUnit: 'mm',
        spec: { dimension_type: 'LENGTH', standard_length_mm: 6000 },
      })
    ),
    12000
  );
  assert.equal(
    convertDimensionalQty({
      qty: 12,
      fromUnit: 'm',
      toUnit: 'length',
      spec: { dimension_type: 'LENGTH', standard_length_mm: 6000 },
    }),
    2
  );
  const feet = convertDimensionalQty({
    qty: 3.048,
    fromUnit: 'm',
    toUnit: 'ft',
    spec: { dimension_type: 'LENGTH' },
  });
  assert.equal(Math.round(feet * 1000) / 1000, 10);

  // Area: 2 sheets of 2440x1220mm plywood -> sqm
  const sqm = convertDimensionalQty({
    qty: 2,
    fromUnit: 'sheet',
    toUnit: 'sqm',
    spec: { dimension_type: 'AREA', standard_length_mm: 2440, standard_width_mm: 1220 },
  });
  assert.equal(Math.round(sqm * 10000) / 10000, 5.9536);

  // Volume: 1 m3 -> litres and cft
  assert.equal(
    convertDimensionalQty({
      qty: 1,
      fromUnit: 'm3',
      toUnit: 'l',
      spec: { dimension_type: 'VOLUME' },
    }),
    1000
  );
  const cft = convertDimensionalQty({
    qty: 1,
    fromUnit: 'm3',
    toUnit: 'cft',
    spec: { dimension_type: 'VOLUME' },
  });
  assert.ok(Math.abs(cft - 35.3147) < 0.01);

  // Weight: 40 bags of 50kg cement -> tonnes
  assert.equal(
    convertDimensionalQty({
      qty: 40,
      fromUnit: 'bag',
      toUnit: 'tonne',
      spec: { dimension_type: 'WEIGHT', bag_weight_g: 50000 },
    }),
    2
  );

  // Cross-conversion via density: 2 m3 of sand at 1,600 kg/m3 -> 3.2 tonnes
  assert.equal(
    convertDimensionalQty({
      qty: 2,
      fromUnit: 'm3',
      toUnit: 'tonne',
      spec: { dimension_type: 'VOLUME', density_kg_per_m3_x1000: 1_600_000 },
    }),
    3.2
  );
});

test('dimensional line pricing computes integer minor totals with wastage and inclusive/exclusive tax', () => {
  const timber: Pick<
    HardwareDimensionalItemRecord,
    | 'dimension_type'
    | 'pricing_unit'
    | 'unit_price_minor'
    | 'unit_cost_minor'
    | 'standard_length_mm'
    | 'standard_width_mm'
    | 'standard_thickness_mm'
    | 'bag_weight_g'
    | 'density_kg_per_m3_x1000'
  > = {
    dimension_type: 'LENGTH',
    pricing_unit: 'ft',
    unit_price_minor: 15000, // KES 150.00 / ft
    unit_cost_minor: 10000, // KES 100.00 / ft
    standard_length_mm: 3657.6,
    standard_width_mm: 100,
    standard_thickness_mm: 50,
    bag_weight_g: 0,
    density_kg_per_m3_x1000: 0,
  };

  const excl = computeDimensionalLinePricingMinor({
    qty: 3.048, // 10 ft
    inputUnit: 'm',
    item: timber,
    wastageBps: 500, // +5% => 10.5 ft
    taxRateBps: 1600, // +16%
    taxInclusive: false,
  });
  assert.equal(excl.pricingQty, 10);
  assert.equal(excl.grossPricingQtyMilli, 10500);
  assert.equal(excl.lineSubtotalMinor, 157500); // 10.5 * 15000
  assert.equal(excl.lineTaxMinor, 25200);
  assert.equal(excl.lineTotalMinor, 182700);
  assert.equal(excl.lineCostMinor, 105000);

  const incl = computeDimensionalLinePricingMinor({
    qty: 10,
    inputUnit: 'ft',
    item: timber,
    wastageBps: 0,
    taxRateBps: 1600,
    taxInclusive: true,
  });
  assert.equal(incl.lineTotalMinor, 150000);
  assert.equal(incl.lineSubtotalMinor + incl.lineTaxMinor, 150000);
});

test('cutting and offcut allocator reuses existing offcuts first, tracks kerf, recovers remnants, and flags scrap', () => {
  const pieces1D: HardwareStockPieceRecord[] = [
    {
      id: 'pc_full_6m',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'wh_main',
      sku_id: 'sku_bar',
      item_name: 'Y12 Rebar 6m',
      piece_code: 'BAR-001',
      dimension_mode: '1D_LENGTH',
      original_length_mm: 6000,
      original_width_mm: 0,
      remaining_length_mm: 6000,
      remaining_width_mm: 0,
      remaining_area_sqcm: 0,
      unit_cost_minor: 90000,
      remaining_value_minor: 90000,
      is_offcut: 0,
      status: 'AVAILABLE',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'pc_offcut_2m',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'wh_main',
      sku_id: 'sku_bar',
      item_name: 'Y12 Rebar Offcut',
      piece_code: 'OFF-001',
      dimension_mode: '1D_LENGTH',
      original_length_mm: 2000,
      original_width_mm: 0,
      remaining_length_mm: 2000,
      remaining_width_mm: 0,
      remaining_area_sqcm: 0,
      unit_cost_minor: 30000,
      remaining_value_minor: 30000,
      is_offcut: 1,
      status: 'AVAILABLE',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  // Cut 1800mm (fits offcut, leaves 200mm scrap < 300mm min) + 4500mm (uses full bar, leaves 1500mm reusable offcut)
  const plan1D = allocateCuttingPlan({
    dimensionMode: '1D_LENGTH',
    pieces: pieces1D,
    requests: [
      { length_mm: 1800, qty: 1 },
      { length_mm: 4500, qty: 1 },
    ],
    kerfMm: 4,
    minReusableMm: 300,
    minReusableSqcm: 900,
  });

  assert.equal(plan1D.unfulfilled_cuts.length, 0);
  assert.equal(plan1D.total_cuts_count, 2);
  assert.equal(plan1D.allocations.length, 2);

  const offcutAlloc = plan1D.allocations.find((a) => a.source_piece_id === 'pc_offcut_2m');
  assert.ok(offcutAlloc);
  assert.equal(offcutAlloc.was_existing_offcut, true);
  assert.equal(offcutAlloc.is_reusable_remnant, false);
  assert.equal(offcutAlloc.new_piece_status, 'SCRAPPED');
  assert.ok(offcutAlloc.scrap_value_minor > 0);

  const fullAlloc = plan1D.allocations.find((a) => a.source_piece_id === 'pc_full_6m');
  assert.ok(fullAlloc);
  assert.equal(fullAlloc.is_reusable_remnant, true);
  assert.equal(fullAlloc.new_piece_status, 'AVAILABLE');
  assert.equal(fullAlloc.remnant_length_mm, 1496); // 6000 - 4500 - 4 kerf
  assert.ok(fullAlloc.remnant_value_minor > 0);

  // 2D sheet cutting supports rotated fit and remnant sqcm recovery
  const sheetPieces: HardwareStockPieceRecord[] = [
    {
      id: 'sh_1',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'wh_main',
      sku_id: 'sku_ply',
      item_name: '18mm Marine Ply 2440x1220',
      piece_code: 'PLY-01',
      dimension_mode: '2D_SHEET',
      original_length_mm: 2440,
      original_width_mm: 1220,
      remaining_length_mm: 2440,
      remaining_width_mm: 1220,
      remaining_area_sqcm: 29768,
      unit_cost_minor: 450000,
      remaining_value_minor: 450000,
      is_offcut: 0,
      status: 'AVAILABLE',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const plan2D = allocateCuttingPlan({
    dimensionMode: '2D_SHEET',
    pieces: sheetPieces,
    requests: [{ length_mm: 1000, width_mm: 1500, qty: 1 }], // requires rotation (1500 <= 2440, 1000 <= 1220)
    kerfMm: 4,
    minReusableMm: 300,
    minReusableSqcm: 900,
  });
  assert.equal(plan2D.unfulfilled_cuts.length, 0);
  assert.equal(plan2D.offcuts_created_count, 1);
  assert.ok(plan2D.offcut_recovered_minor > 0);
});

test('BOQ wastage gross-up, contractor credit check, and supplier price comparison behave deterministically', () => {
  const boqLine = computeBoqLineEstimates({
    netQtyMilli: 100_000, // 100 bags
    wastageBps: 500, // 5% -> 105 bags
    unitCostMinor: 65000,
    unitPriceMinor: 78000,
  });
  assert.equal(boqLine.grossQtyMilli, 105_000);
  assert.equal(boqLine.estimatedCostMinor, 6_825_000);
  assert.equal(boqLine.estimatedWastageMinor, 325_000);
  assert.equal(boqLine.estimatedTotalMinor, 8_190_000);

  const activeContractor: Pick<
    HardwareContractorRecord,
    'company_name' | 'status' | 'credit_enforced' | 'credit_limit_minor' | 'credit_used_minor'
  > = {
    company_name: 'Rift Valley Builders Ltd',
    status: 'ACTIVE',
    credit_enforced: 1,
    credit_limit_minor: 50_000_00, // KES 500,000
    credit_used_minor: 40_000_00,
  };
  assert.equal(checkContractorCredit(activeContractor, 10_000_00).allowed, true);
  assert.equal(checkContractorCredit(activeContractor, 10_000_01).allowed, false);
  assert.equal(
    checkContractorCredit({ ...activeContractor, status: 'ON_HOLD' }, 100_00).allowed,
    false
  );

  // Supplier price comparison normalizes pack sizes into base unit minor cost
  const qBagPriceMinor = normalizeSupplierQuotePriceMinor({
    quotedPriceMinor: 1_520_000, // KES 15,200 per tonne
    conversionToBaseMilli: 20_000, // 20 x 50kg bags per tonne => KES 760 / bag (76000 minor)
  });
  assert.equal(qBagPriceMinor, 76000);

  const quotes: HardwareSupplierQuoteRecord[] = [
    {
      id: 'sq_1',
      business_id: 'biz_1',
      branch_id: 'main',
      sku_id: 'sku_cem',
      item_name: 'Cement 50kg 42.5N',
      dimension_type: 'WEIGHT',
      base_unit: 'bag',
      supplier_name: 'Supplier Alpha',
      quoted_unit: 'bag',
      quoted_price_minor: 82000,
      conversion_to_base_milli: 1000,
      normalized_base_price_minor: 82000,
      min_order_qty_milli: 10000,
      lead_time_days: 1,
      delivery_included: 1,
      valid_from: '2026-01-01',
      is_preferred: 0,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'sq_2',
      business_id: 'biz_1',
      branch_id: 'main',
      sku_id: 'sku_cem',
      item_name: 'Cement 50kg 42.5N',
      dimension_type: 'WEIGHT',
      base_unit: 'bag',
      supplier_name: 'Supplier Depot Bulk',
      quoted_unit: 'tonne',
      quoted_price_minor: 1_520_000,
      conversion_to_base_milli: 20000,
      normalized_base_price_minor: qBagPriceMinor,
      min_order_qty_milli: 20000,
      lead_time_days: 2,
      delivery_included: 0,
      valid_from: '2026-01-01',
      is_preferred: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const groups = buildSupplierComparisonGroups(quotes);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].best_supplier_name, 'Supplier Depot Bulk');
  assert.equal(groups[0].best_normalized_price_minor, 76000);
  assert.equal(groups[0].potential_savings_minor, 6000);
  assert.equal(groups[0].quotes[0].rank, 1);
});

test('progress billing and project profitability report compute retention, variance, and margins', () => {
  const claim = computeProgressClaimAmounts({
    contractValueMinor: 10_000_000, // KES 100,000
    previousCumulativeBps: 2500, // 25% billed earlier
    previousBilledMinor: 2_500_000,
    cumulativePctBps: 6000, // 60% certified now (+35%)
    retentionBps: 1000, // 10% retention
    taxRateBps: 1600, // 16% VAT on claim
  });
  assert.equal(claim.grossCumulativeMinor, 6_000_000);
  assert.equal(claim.currentClaimMinor, 3_500_000);
  assert.equal(claim.retentionMinor, 350_000);
  assert.equal(claim.taxMinor, 560_000);
  assert.equal(claim.netPayableMinor, 3_710_000);

  const boqs: HardwareBoqRecord[] = [
    {
      id: 'boq_1',
      business_id: 'biz_1',
      branch_id: 'main',
      boq_no: 'BOQ-001',
      project_id: 'proj_kilimani',
      project_name: 'Kilimani Apartments',
      contractor_name: 'Rift Builders',
      project_tags_json: '["phase-1","structural"]',
      status: 'IN_PROGRESS',
      estimated_material_cost_minor: 2_000_000,
      estimated_wastage_minor: 100_000,
      estimated_sell_total_minor: 3_000_000,
      actual_material_cost_minor: 1_800_000,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const cuttingJobs: HardwareCuttingJobRecord[] = [
    {
      id: 'cj_1',
      business_id: 'biz_1',
      branch_id: 'main',
      job_no: 'CUT-001',
      sku_id: 'sku_bar',
      item_name: 'Y12 Rebar',
      project_id: 'proj_kilimani',
      dimension_mode: '1D_LENGTH',
      kerf_mm: 4,
      total_cuts_count: 10,
      total_cut_value_minor: 200_000,
      offcuts_created_count: 2,
      offcut_recovered_minor: 50_000,
      wastage_value_minor: 40_000,
      wastage_pct_bps: 200,
      status: 'COMPLETED',
      idempotency_key: 'idem_cj_1',
      created_at: '2026-01-02T00:00:00Z',
    },
  ];
  const deliveries: HardwareDeliveryRecord[] = [
    {
      id: 'del_1',
      business_id: 'biz_1',
      branch_id: 'main',
      delivery_no: 'DEL-001',
      project_id: 'proj_kilimani',
      project_name: 'Kilimani Apartments',
      scheduled_date: '2026-01-03',
      time_window: 'MORNING',
      site_address: 'Kilimani Rd',
      delivery_fee_minor: 50_000,
      delivery_cost_minor: 35_000,
      items_json: '[]',
      status: 'DELIVERED',
      created_at: '2026-01-03T00:00:00Z',
      updated_at: '2026-01-03T00:00:00Z',
    },
  ];
  const materialIssues: HardwareProjectMaterialIssueRecord[] = [
    {
      id: 'iss_1',
      business_id: 'biz_1',
      branch_id: 'main',
      warehouse_id: 'wh_main',
      project_id: 'proj_kilimani',
      item_name: 'Y12 Rebar + Cement',
      unit: 'unit',
      qty_milli: 100000,
      unit_cost_minor: 18000,
      total_cost_minor: 1_800_000,
      issue_date: '2026-01-02',
      created_at: '2026-01-02T00:00:00Z',
    },
  ];
  const invoices: HardwareProjectInvoiceRecord[] = [
    {
      id: 'inv_1',
      business_id: 'biz_1',
      legal_entity_id: 'le_1',
      branch_id: 'main',
      invoice_no: 'HINV-001',
      invoice_date: '2026-01-05',
      due_date: '2026-02-04',
      billing_kind: 'PROGRESS_CLAIM',
      project_id: 'proj_kilimani',
      project_name: 'Kilimani Apartments',
      project_tags_json: '["phase-1"]',
      payment_method: 'credit',
      progress_pct_bps: 6000,
      retention_bps: 1000,
      retention_minor: 350_000,
      tax_code: 'VAT_STD',
      tax_rate_bps: 1600,
      subtotal_minor: 3_500_000,
      tax_minor: 560_000,
      total_minor: 4_060_000,
      net_receivable_minor: 3_710_000,
      paid_minor: 1_000_000,
      balance_minor: 2_710_000,
      material_cost_minor: 0,
      status: 'PARTIAL',
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
    },
  ];
  const claims: HardwareProgressClaimRecord[] = [
    {
      id: 'cl_1',
      business_id: 'biz_1',
      branch_id: 'main',
      claim_no: 'CLM-001',
      project_id: 'proj_kilimani',
      project_name: 'Kilimani Apartments',
      milestone_title: 'Slab 1',
      claim_date: '2026-01-05',
      contract_value_minor: 10_000_000,
      previous_cumulative_bps: 2500,
      cumulative_pct_bps: 6000,
      gross_cumulative_minor: 6_000_000,
      previous_billed_minor: 2_500_000,
      current_claim_minor: 3_500_000,
      retention_bps: 1000,
      retention_minor: 350_000,
      tax_code: 'VAT_STD',
      tax_rate_bps: 1600,
      tax_minor: 560_000,
      net_payable_minor: 3_710_000,
      status: 'INVOICED',
      created_at: '2026-01-05T00:00:00Z',
    },
  ];
  const quotations: HardwareQuotationRecord[] = [];

  const report = computeProjectMaterialProfitability({
    boqs,
    quotations,
    cuttingJobs,
    deliveries,
    invoices,
    claims,
    materialIssues,
  });
  assert.equal(report.length, 1);
  const row = report[0];
  assert.equal(row.actual_material_issued_minor, 1_800_000);
  assert.equal(row.cutting_wastage_minor, 40_000);
  assert.equal(row.delivery_cost_minor, 35_000);
  assert.equal(row.total_material_and_direct_cost_minor, 1_875_000);
  assert.equal(row.gross_profit_minor, 3_500_000 - 1_875_000);
  assert.equal(row.material_variance_minor, 1_840_000 - 2_000_000); // -160,000 under budget
  assert.equal(row.progress_pct_bps, 6000);
});

test('effective-dated rule resolvers and double-entry minor-unit journal builders maintain strict balance', () => {
  const rules: HardwarePolicyRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      branch_id: '*',
      rule_key: 'KERF_WIDTH_MM',
      value_int: 3,
      unit: 'mm',
      effective_from: '2026-01-01',
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    },
    {
      id: 'r2',
      business_id: 'biz_1',
      branch_id: 'westlands',
      rule_key: 'KERF_WIDTH_MM',
      value_int: 5,
      unit: 'mm',
      effective_from: '2026-06-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-06-01',
      updated_at: '2026-06-01',
    },
  ];
  assert.equal(
    resolveEffectiveHwPolicyRule(rules, {
      business_id: 'biz_1',
      branch_id: 'westlands',
      rule_key: 'KERF_WIDTH_MM',
      as_of_date: '2026-07-01',
    })?.value_int,
    5
  );
  assert.equal(
    resolveEffectiveHwPolicyRule(rules, {
      business_id: 'biz_1',
      branch_id: 'westlands',
      rule_key: 'KERF_WIDTH_MM',
      as_of_date: '2026-05-01',
    })?.value_int,
    3
  );

  const taxRules: HardwareTaxRuleRecord[] = [
    {
      id: 'tr_1',
      business_id: 'biz_1',
      branch_id: '*',
      tax_code: 'VAT_STD',
      label: 'Standard VAT',
      rate_bps: 1600,
      tax_inclusive: 0,
      output_account_code: '2100',
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    },
  ];
  assert.equal(
    resolveEffectiveHwTaxRule(taxRules, {
      business_id: 'biz_1',
      branch_id: 'main',
      tax_code: 'VAT_STD',
      as_of_date: '2026-06-01',
    })?.rate_bps,
    1600
  );

  const wasteJournal = buildCuttingWastageJournalInput({
    business_id: 'biz_1',
    legal_entity_id: 'le_1',
    branch_id: 'main',
    job_id: 'cj_1',
    job_no: 'CUT-001',
    entry_date: '2026-06-15',
    wastage_value_minor: 15000,
    project_id: 'proj_1',
    actor_uid: 'u_1',
  });
  assert.ok(wasteJournal);
  assert.deepEqual(sumJournalMinor(wasteJournal.lines), { debit: 15000, credit: 15000 });

  const issueJournal = buildProjectMaterialIssueJournalInput({
    business_id: 'biz_1',
    legal_entity_id: 'le_1',
    branch_id: 'main',
    issue_id: 'iss_1',
    project_id: 'proj_1',
    item_name: 'Cement 50kg',
    entry_date: '2026-06-15',
    cost_minor: 65000,
    actor_uid: 'u_1',
  });
  assert.deepEqual(sumJournalMinor(issueJournal.lines), { debit: 65000, credit: 65000 });

  const invJournal = buildProjectInvoiceJournalInput({
    business_id: 'biz_1',
    legal_entity_id: 'le_1',
    branch_id: 'main',
    invoice_id: 'inv_1',
    invoice_no: 'HINV-001',
    entry_date: '2026-06-15',
    payment_method: 'credit',
    subtotal_minor: 350_000,
    tax_minor: 56_000,
    retention_minor: 35_000,
    actor_uid: 'u_1',
  });
  assert.deepEqual(sumJournalMinor(invJournal.lines), { debit: 406_000, credit: 406_000 });

  const cogsJournal = buildProjectCogsRecognitionJournalInput({
    business_id: 'biz_1',
    legal_entity_id: 'le_1',
    branch_id: 'main',
    invoice_id: 'inv_1',
    invoice_no: 'HINV-001',
    entry_date: '2026-06-15',
    cost_minor: 210_000,
    credit_wip: true,
    actor_uid: 'u_1',
  });
  assert.ok(cogsJournal);
  assert.deepEqual(sumJournalMinor(cogsJournal.lines), { debit: 210_000, credit: 210_000 });

  const payJournal = buildContractorPaymentJournalInput({
    business_id: 'biz_1',
    legal_entity_id: 'le_1',
    branch_id: 'main',
    payment_id: 'pay_1',
    contractor_name: 'Rift Builders',
    entry_date: '2026-06-20',
    payment_method: 'mpesa',
    amount_minor: 150_000,
    actor_uid: 'u_1',
  });
  assert.deepEqual(sumJournalMinor(payJournal.lines), { debit: 150_000, credit: 150_000 });
});
