import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareJournalPosting, type CoaAccountPostable } from '../accounting/posting.ts';
import {
  buildAbcAllocationJournalInput,
  buildCostCentreAllocationJournalInput,
  buildJobCostJournalInput,
  buildSegmentReportWithEliminations,
  buildStandardVarianceJournalInput,
  buildTransferPricingJournalInputs,
  computeAbcPoolAllocations,
  computeMarginalVsAbsorptionAndBreakEven,
  computeProfitabilityReport,
  computeStandardCostVariances,
  computeTransferPricingAmounts,
  reconcileDimensionToGl,
  resolveEffectiveCostRule,
  summarizeJobCosting,
  type CostAccountingRuleRecord,
  type CostJobRecord,
  type GlTotalsMinor,
} from './engine.ts';

function sampleCoa(businessId = 'biz_cost_1'): CoaAccountPostable[] {
  const specs: Array<[string, string, CoaAccountPostable['account_type'], CoaAccountPostable['normal_side']]> = [
    ['1100', 'Accounts Receivable', 'ASSET', 'DEBIT'],
    ['1190', 'Inter-Branch Due-From', 'ASSET', 'DEBIT'],
    ['1300', 'Inventory Asset', 'ASSET', 'DEBIT'],
    ['1345', 'WIP Inventory', 'ASSET', 'DEBIT'],
    ['1350', 'Input VAT', 'ASSET', 'DEBIT'],
    ['2010', 'Accounts Payable', 'LIABILITY', 'CREDIT'],
    ['2100', 'Output VAT Payable', 'LIABILITY', 'CREDIT'],
    ['2190', 'Inter-Branch Due-To', 'LIABILITY', 'CREDIT'],
    ['4010', 'Sales Revenue', 'REVENUE', 'CREDIT'],
    ['4020', 'Service Revenue', 'REVENUE', 'CREDIT'],
    ['4190', 'Inter-Branch Transfer Revenue', 'REVENUE', 'CREDIT'],
    ['5010', 'Cost of Goods Sold', 'EXPENSE', 'DEBIT'],
    ['5090', 'Inter-Branch Transfer Cost', 'EXPENSE', 'DEBIT'],
    ['5112', 'Standard Cost Variances', 'EXPENSE', 'DEBIT'],
    ['5210', 'Payroll Expense', 'EXPENSE', 'DEBIT'],
    ['5230', 'Operating Expense', 'EXPENSE', 'DEBIT'],
    ['5238', 'Allocated Overhead & Cost Centre Absorption', 'EXPENSE', 'DEBIT'],
  ];
  return specs.map(([account_code, name, account_type, normal_side]) => ({
    business_id: businessId,
    account_code,
    name,
    account_type,
    normal_side,
    is_system: true,
    active: true,
    is_postable: true,
  }));
}

test('effective-dated rules resolve entity-specific and date-scoped tax/policy rates', () => {
  const rules: CostAccountingRuleRecord[] = [
    {
      id: 'r_def',
      business_id: 'biz_cost_1',
      legal_entity_id: null,
      rule_code: 'INTERBRANCH_TRANSFER_TAX_BPS',
      rule_value_text: 'PLACEHOLDER',
      rule_value_bps: 0,
      rule_value_minor: null,
      effective_from: '2024-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
    {
      id: 'r_ent',
      business_id: 'biz_cost_1',
      legal_entity_id: 'ent_1',
      rule_code: 'INTERBRANCH_TRANSFER_TAX_BPS',
      rule_value_text: 'CROSS_ENTITY_VAT',
      rule_value_bps: 1600,
      rule_value_minor: null,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
    },
  ];

  const pre2026 = resolveEffectiveCostRule(rules, 'INTERBRANCH_TRANSFER_TAX_BPS', '2025-12-31', 'ent_1');
  assert.equal(pre2026?.rule_value_bps, 0);
  assert.equal(pre2026?.verification_status, 'NEEDS_VERIFICATION');

  const in2026 = resolveEffectiveCostRule(rules, 'INTERBRANCH_TRANSFER_TAX_BPS', '2026-06-15', 'ent_1');
  assert.equal(in2026?.rule_value_bps, 1600);
  assert.equal(in2026?.verification_status, 'VERIFIED');
});

test('cost centre reallocation & job costing post balanced journals in integer minor units', () => {
  const coa = sampleCoa('biz_cost_1');
  const period = { business_id: 'biz_cost_1', period_ym: '2026-06', status: 'OPEN' as const };

  const ccInput = buildCostCentreAllocationJournalInput({
    business_id: 'biz_cost_1',
    legal_entity_id: 'ent_1',
    branch_id: 'main',
    entry_date: '2026-06-15',
    allocation_id: 'cca_1',
    from_cost_centre_id: 'cc_admin',
    to_cost_centre_id: 'cc_retail',
    from_account_code: '5230',
    to_account_code: '5238',
    amount_minor: 125_050, // KES 1,250.50
    memo: 'Allocate admin rent to retail centre',
    created_by: 'u1',
  });
  const ccPosted = prepareJournalPosting({
    input: ccInput,
    idempotencyKey: 'idem_cca_1',
    coa,
    period,
  });
  assert.equal(ccPosted.total_debit_minor, 125_050);
  assert.equal(ccPosted.total_credit_minor, 125_050);

  const job: CostJobRecord = {
    id: 'job_1',
    business_id: 'biz_cost_1',
    legal_entity_id: 'ent_1',
    branch_id: 'main',
    cost_centre_id: 'cc_main',
    job_code: 'JOB-001',
    name: 'Solar Borehole Install',
    customer_id: 'cust_1',
    status: 'ACTIVE',
    contract_price_minor: 500_000_00,
    budget_material_minor: 200_000_00,
    budget_labour_minor: 80_000_00,
    budget_overhead_minor: 40_000_00,
    wip_account_code: '1345',
    cogs_account_code: '5010',
    revenue_account_code: '4020',
    start_date: '2026-06-01',
    end_date: null,
  };

  const matInput = buildJobCostJournalInput({
    business_id: 'biz_cost_1',
    legal_entity_id: 'ent_1',
    branch_id: 'main',
    job_id: job.id,
    job_code: job.job_code,
    entry_id: 'je_mat_1',
    entry_type: 'MATERIAL',
    entry_date: '2026-06-10',
    amount_minor: 150_000_00,
    wip_account_code: job.wip_account_code,
    cogs_account_code: job.cogs_account_code,
    revenue_account_code: job.revenue_account_code,
    memo: 'Solar pump & panels issued to JOB-001',
  });
  const matPosted = prepareJournalPosting({
    input: matInput,
    idempotencyKey: 'idem_job_mat_1',
    coa,
    period,
  });
  assert.equal(matPosted.total_debit_minor, 15_000_000);
  assert.equal(matPosted.total_credit_minor, 15_000_000);
  assert.equal(matPosted.lines[0].account_code, '1345');

  const summary = summarizeJobCosting(job, [
    {
      id: 'e1',
      job_id: 'job_1',
      entry_type: 'MATERIAL',
      entry_date: '2026-06-10',
      period_ym: '2026-06',
      qty_milli: 1000,
      unit_cost_minor: 150_000_00,
      amount_minor: 150_000_00,
      description: 'Materials',
      journal_id: matPosted.entry.id,
    },
    {
      id: 'e2',
      job_id: 'job_1',
      entry_type: 'REVENUE',
      entry_date: '2026-06-20',
      period_ym: '2026-06',
      qty_milli: 1000,
      unit_cost_minor: 250_000_00,
      amount_minor: 250_000_00,
      description: 'Milestone 1',
      journal_id: 'j_rev',
    },
  ]);
  assert.equal(summary.wip_balance_minor, 15_000_000);
  assert.equal(summary.gross_margin_minor, 10_000_000);
  assert.equal(summary.gross_margin_bps, 4000); // 40%
});

test('ABC allocation preserves exact minor-unit pool sum and posts balanced journal', () => {
  const evalAbc = computeAbcPoolAllocations({
    pool_cost_minor: 100_001, // Odd cent to test zero-sum rounding adjustment
    targets: [
      { target_type: 'PRODUCT', target_id: 'sku_a', target_name: 'Product A', driver_qty_milli: 1000 },
      { target_type: 'PRODUCT', target_id: 'sku_b', target_name: 'Product B', driver_qty_milli: 2000 },
      { target_type: 'SERVICE', target_id: 'srv_c', target_name: 'Service C', driver_qty_milli: 3000 },
    ],
  });

  assert.equal(evalAbc.total_allocated_minor, 100_001);
  assert.equal(evalAbc.reconciled, true);
  assert.equal(
    evalAbc.allocations.reduce((s, a) => s + a.allocated_minor, 0),
    100_001
  );

  const abcJournal = buildAbcAllocationJournalInput({
    business_id: 'biz_cost_1',
    legal_entity_id: 'ent_1',
    branch_id: 'main',
    pool_id: 'pool_setup',
    pool_code: 'SETUP-HRS',
    entry_date: '2026-06-22',
    source_overhead_account_code: '5238',
    target_expense_account_code: '5010',
    allocations: evalAbc.allocations,
  });
  const posted = prepareJournalPosting({
    input: abcJournal,
    idempotencyKey: 'idem_abc_1',
    coa: sampleCoa('biz_cost_1'),
    period: { business_id: 'biz_cost_1', period_ym: '2026-06', status: 'OPEN' },
  });
  assert.equal(posted.total_debit_minor, 100_001);
  assert.equal(posted.total_credit_minor, 100_001);
});

test('standard vs actual variance analysis computes 8-way variances and balanced variance journal', () => {
  const breakdown = computeStandardCostVariances({
    card: {
      sku_id: 'sku_bread',
      sku_name: 'Artisan Loaf',
      std_material_qty_milli: 2000, // 2 kg/unit
      std_material_price_minor: 50_00, // 50 KES/kg
      std_labour_hours_milli: 500, // 0.5 hrs/unit
      std_labour_rate_minor: 200_00, // 200 KES/hr
      std_var_oh_rate_minor: 40_00, // 40 KES/hr
      std_fixed_oh_rate_minor: 60_00, // 60 KES/hr
      std_budgeted_units_milli: 100_000, // 100 units budgeted
    },
    actual: {
      actual_units_milli: 120_000, // 120 units produced
      actual_material_qty_milli: 250_000, // 250 kg used (std allowed = 240 kg)
      actual_material_price_minor: 52_00, // 52 KES/kg (std = 50)
      actual_labour_hours_milli: 58_000, // 58 hrs worked (std allowed = 60 hrs)
      actual_labour_rate_minor: 210_00, // 210 KES/hr (std = 200)
      actual_var_oh_minor: 240_000, // KES 2,400 (std at 58 hrs = 2,320)
      actual_fixed_oh_minor: 310_000, // KES 3,100 (budgeted = 100*0.5*60 = 3,000)
    },
    alertThresholdBps: 500,
  });

  // Mat price: (52 - 50) * 250 = +500 KES = +50,000 minor (U)
  assert.equal(breakdown.material_price_var_minor, 50_000);
  // Mat usage: (250 - 240) * 50 = +500 KES = +50,000 minor (U)
  assert.equal(breakdown.material_usage_var_minor, 50_000);
  // Lab rate: (210 - 200) * 58 = +580 KES = +58,000 minor (U)
  assert.equal(breakdown.labour_rate_var_minor, 58_000);
  // Lab efficiency: (58 - 60) * 200 = -400 KES = -40,000 minor (F)
  assert.equal(breakdown.labour_efficiency_var_minor, -40_000);
  // Var OH spend: 2400 - (58 * 40 = 2320) = +80 KES = +8,000 minor (U)
  assert.equal(breakdown.var_oh_spend_var_minor, 8_000);
  // Var OH eff: (58 - 60) * 40 = -80 KES = -8,000 minor (F)
  assert.equal(breakdown.var_oh_eff_var_minor, -8_000);
  // Fixed OH budget: 3100 - 3000 = +100 KES = +10,000 minor (U)
  assert.equal(breakdown.fixed_oh_budget_var_minor, 10_000);
  // Fixed OH volume: 3000 - (120 * 0.5 * 60 = 3600) = -600 KES = -60,000 minor (F)
  assert.equal(breakdown.fixed_oh_volume_var_minor, -60_000);
  // Total = 50000+50000+58000-40000+8000-8000+10000-60000 = +68,000 minor
  assert.equal(breakdown.total_variance_minor, 68_000);
  assert.equal(breakdown.classification, 'UNFAVOURABLE');

  const varInput = buildStandardVarianceJournalInput({
    business_id: 'biz_cost_1',
    branch_id: 'main',
    variance_id: 'stdv_1',
    sku_id: 'sku_bread',
    entry_date: '2026-06-30',
    breakdown,
    memo: 'June standard cost variance posting',
  });
  const posted = prepareJournalPosting({
    input: varInput,
    idempotencyKey: 'idem_stdv_1',
    coa: sampleCoa('biz_cost_1'),
    period: { business_id: 'biz_cost_1', period_ym: '2026-06', status: 'OPEN' },
  });
  assert.equal(posted.total_debit_minor, 68_000);
  assert.equal(posted.total_credit_minor, 68_000);
});

test('marginal vs absorption costing reconciles inventory fixed OH difference and break-even CVP', () => {
  const cvp = computeMarginalVsAbsorptionAndBreakEven({
    opening_inventory_units: 100,
    units_produced: 1200,
    units_sold: 1000,
    selling_price_per_unit_minor: 50_000, // KES 500
    variable_prod_cost_per_unit_minor: 20_000, // KES 200
    variable_selling_per_unit_minor: 5_000, // KES 50
    fixed_prod_overhead_total_minor: 12_000_000, // KES 120,000
    budgeted_prod_units: 1000, // Fixed OH rate = KES 120/unit = 12,000 minor
    fixed_selling_admin_minor: 6_000_000, // KES 60,000
    target_profit_minor: 9_000_000, // KES 90,000
  });

  assert.equal(cvp.closing_inventory_units, 300);
  assert.equal(cvp.fixed_oh_absorption_rate_minor, 12_000);
  // Unit contribution = 500 - (200 + 50) = 250 KES (25,000 minor); CM ratio = 50% (5000 bps)
  assert.equal(cvp.marginal.contribution_margin_per_unit_minor, 25_000);
  assert.equal(cvp.marginal.contribution_margin_ratio_bps, 5000);
  // Total fixed = 180,000 KES -> Break-even = 180,000 / 250 = 720 units
  assert.equal(cvp.break_even.break_even_units, 720);
  assert.equal(cvp.break_even.margin_of_safety_units, 280);
  // Target profit units = (180,000 + 90,000) / 250 = 1080 units
  assert.equal(cvp.break_even.target_profit_units, 1080);
  // Inventory increased by 200 units * 12,000 minor = +2,400,000 minor higher absorption profit
  assert.equal(cvp.reconciliation.inventory_change_units, 200);
  assert.equal(cvp.reconciliation.absorption_minus_marginal_profit_minor, 2_400_000);
  assert.equal(cvp.reconciliation.reconciled, true);
});

test('transfer pricing, paired inter-branch journals, segment eliminations & profitability GL reconciliation', () => {
  const tp = computeTransferPricingAmounts({
    base_cost_minor: 100_000,
    method: 'COST_PLUS_MARKUP',
    markup_bps: 1500, // 15% markup
    markup_cap_bps: 1000, // capped by effective-dated rule at 10%
    tax_rate_bps: 1600, // effective-dated 16% tax
  });
  assert.equal(tp.capped_by_rule, true);
  assert.equal(tp.transfer_price_minor, 110_000);
  assert.equal(tp.markup_minor, 10_000);
  assert.equal(tp.tax_minor, 17_600);
  assert.equal(tp.total_minor, 127_600);

  const { fromBranchEntry, toBranchEntry } = buildTransferPricingJournalInputs({
    business_id: 'biz_cost_1',
    legal_entity_id: 'ent_1',
    transfer_id: 'tp_1',
    entry_date: '2026-06-25',
    from_branch_id: 'main',
    to_branch_id: 'westlands',
    base_cost_minor: tp.base_cost_minor,
    transfer_price_minor: tp.transfer_price_minor,
    tax_minor: tp.tax_minor,
    total_minor: tp.total_minor,
    memo: 'Stock transfer Main -> Westlands',
  });

  const coa = sampleCoa('biz_cost_1');
  const period = { business_id: 'biz_cost_1', period_ym: '2026-06', status: 'OPEN' as const };
  const pFrom = prepareJournalPosting({ input: fromBranchEntry, idempotencyKey: 'tp_1:from', coa, period });
  const pTo = prepareJournalPosting({ input: toBranchEntry, idempotencyKey: 'tp_1:to', coa, period });

  assert.equal(pFrom.total_debit_minor, pFrom.total_credit_minor);
  assert.equal(pTo.total_debit_minor, pTo.total_credit_minor);
  assert.equal(pFrom.total_debit_minor, 227_600); // 127,600 Due-From + 100,000 Transfer Cost
  assert.equal(pTo.total_debit_minor, 127_600);

  const gl: GlTotalsMinor = {
    revenue_minor: 500_000,
    cogs_minor: 250_000,
    opex_minor: 100_000,
    net_profit_minor: 150_000,
    total_debit_minor: 850_000,
    total_credit_minor: 850_000,
  };

  const seg = buildSegmentReportWithEliminations({
    segments: [
      {
        segment_id: 'main',
        segment_name: 'Main Branch',
        external_revenue_minor: 300_000,
        internal_transfer_revenue_minor: 110_000,
        external_cogs_minor: 150_000,
        internal_transfer_cost_minor: 100_000,
        opex_minor: 60_000,
        assets_minor: 400_000,
      },
      {
        segment_id: 'westlands',
        segment_name: 'Westlands Branch',
        external_revenue_minor: 200_000,
        internal_transfer_revenue_minor: 0,
        external_cogs_minor: 100_000,
        internal_transfer_cost_minor: 0,
        opex_minor: 40_000,
        assets_minor: 200_000,
      },
    ],
    gl,
    materialityThresholdBps: 1000,
  });

  assert.equal(seg.inter_segment_revenue_elimination_minor, 110_000);
  assert.equal(seg.consolidated_revenue_minor, 500_000);
  assert.equal(seg.consolidated_segment_profit_minor, 150_000);
  assert.equal(seg.gl_reconciliation.reconciled, true);
  assert.equal(seg.gl_reconciliation.unallocated_or_reconciling_net_profit_minor, 0);

  const prodProf = computeProfitabilityReport({
    dimension: 'PRODUCT',
    rows: [
      { key: 'sku_1', label: 'Maize Flour 2kg', revenue_minor: 320_000, cogs_minor: 200_000, tx_count: 40 },
    ],
    gl,
  });
  assert.equal(prodProf.reconciliation.reconciled, false);
  assert.equal(prodProf.reconciliation.unallocated_or_reconciling_revenue_minor, 180_000);
  assert.equal(prodProf.reconciliation.unallocated_or_reconciling_opex_minor, 100_000);

  const exactRecon = reconcileDimensionToGl({
    rows: [
      {
        key: 'cc_1',
        label: 'Retail',
        revenue_minor: 500_000,
        cogs_minor: 250_000,
        direct_cost_minor: 350_000,
        allocated_overhead_minor: 0,
        gross_profit_minor: 250_000,
        net_profit_minor: 150_000,
        gross_margin_bps: 5000,
        net_margin_bps: 3000,
        tx_count: 10,
      },
    ],
    gl,
  });
  assert.equal(exactRecon.reconciled, true);

  const unbalancedGlRecon = reconcileDimensionToGl({
    rows: [
      {
        key: 'cc_1',
        label: 'Retail',
        revenue_minor: 500_000,
        cogs_minor: 250_000,
        direct_cost_minor: 350_000,
        allocated_overhead_minor: 0,
        gross_profit_minor: 250_000,
        net_profit_minor: 150_000,
        gross_margin_bps: 5000,
        net_margin_bps: 3000,
        tx_count: 10,
      },
    ],
    gl: { ...gl, total_credit_minor: gl.total_credit_minor + 100 },
  });
  assert.equal(unbalancedGlRecon.reconciled, false);
});
