import assert from 'node:assert/strict';
import test from 'node:test';
import {
  prepareJournalPosting,
  seedExtendedAccountingCoa,
} from '../accounting/posting.ts';
import {
  buildAssetAcquisitionJournalInput,
  buildAssetDepreciationJournalInput,
  buildAssetDisposalJournalInput,
  buildAssetImpairmentJournalInput,
  buildAssetRevaluationJournalInput,
  buildDeferredTaxPlaceholderJournalInput,
  buildLeasePeriodPostingInputs,
  buildLeaseRecognitionJournalInput,
  computeDeferredTaxPlaceholder,
  computeMonthlyDepreciationMinor,
  generateLeaseAmortisationSchedule,
  resolveEffectiveFixedAssetRule,
  type FixedAssetEntityRow,
  type FixedAssetRuleRow,
  type LeaseEntityRow,
} from './fixedAssetEngine.ts';

function makeBaseAsset(overrides: Partial<FixedAssetEntityRow> = {}): FixedAssetEntityRow {
  return {
    id: 'fa_1',
    business_id: 'biz_1',
    branch_id: 'main',
    asset_code: 'FA-001',
    serial_no: 'SN-1',
    name: 'Delivery Truck',
    asset_category: 'Vehicles',
    category_id: 'cat_veh',
    location_id: 'loc_main',
    purchase_date: '2026-01-01',
    in_service_date: '2026-01-01',
    depreciation_method: 'STRAIGHT_LINE',
    reducing_balance_rate_bps: 0,
    total_estimated_units: 0,
    units_produced_total: 0,
    cost_minor: 1_200_000, // KES 12,000.00
    salvage_value_minor: 200_000, // KES 2,000.00
    useful_life_months: 10,
    accumulated_dep_minor: 0,
    net_revaluation_minor: 0,
    revaluation_reserve_minor: 0,
    impairment_loss_minor: 0,
    carrying_amount_minor: 1_200_000,
    tax_wdv_minor: 900_000,
    last_depreciated_ym: null,
    status: 'ACTIVE',
    asset_account_code: '1500',
    accum_dep_account_code: '1510',
    dep_expense_account_code: '5240',
    ...overrides,
  };
}

test('Straight-line, reducing-balance, and units-of-production depreciation clamp at salvage and post balanced journals', () => {
  const coa = seedExtendedAccountingCoa('biz_1', 'Wholesale');

  // 1. Straight-line: (1,200,000 - 200,000) / 10 = 100,000/mo
  const slAsset = makeBaseAsset();
  const slStep = computeMonthlyDepreciationMinor({ asset: slAsset, periodYm: '2026-01' });
  assert.equal(slStep.depreciation_minor, 100_000);
  assert.equal(slStep.closing_nbv_minor, 1_100_000);
  assert.equal(slStep.fully_depreciated, false);

  const slJournal = prepareJournalPosting({
    input: buildAssetDepreciationJournalInput({
      business_id: 'biz_1',
      branch_id: 'main',
      asset_id: slAsset.id,
      asset_name: slAsset.name,
      period_ym: '2026-01',
      depreciation_minor: slStep.depreciation_minor,
    }),
    idempotencyKey: 'dep_sl_2026_01',
    coa,
  });
  assert.equal(slJournal.total_debit_minor, 100_000);
  assert.equal(slJournal.total_credit_minor, 100_000);

  // 2. Reducing-balance: 2500 bps (25% p.a.) -> 1,200,000 * 0.25 / 12 = 25,000/mo
  const rbAsset = makeBaseAsset({
    id: 'fa_rb',
    depreciation_method: 'REDUCING_BALANCE',
    reducing_balance_rate_bps: 2500,
    salvage_value_minor: 1_180_000,
  });
  const rbStep = computeMonthlyDepreciationMinor({ asset: rbAsset, periodYm: '2026-02' });
  assert.equal(rbStep.depreciation_minor, 20_000); // clamped to salvage ceiling
  assert.equal(rbStep.closing_nbv_minor, 1_180_000);
  assert.equal(rbStep.fully_depreciated, true);

  // 3. Units-of-production: 1,000,000 depreciable over 10,000 km; 2,500 km used => 250,000
  const uomAsset = makeBaseAsset({
    id: 'fa_uom',
    depreciation_method: 'UNITS_OF_PRODUCTION',
    total_estimated_units: 10_000,
    units_produced_total: 0,
  });
  const uomStep = computeMonthlyDepreciationMinor({
    asset: uomAsset,
    periodYm: '2026-03',
    periodUnits: 2_500,
  });
  assert.equal(uomStep.depreciation_minor, 250_000);
  assert.equal(uomStep.closing_nbv_minor, 950_000);
  assert.equal(uomStep.units_used, 2_500);
});

test('Acquisition, revaluation, impairment test, and disposal with gain/loss & reserve release post balanced journals', () => {
  const coa = seedExtendedAccountingCoa('biz_1', 'Retail');
  const asset = makeBaseAsset({
    cost_minor: 1_000_000,
    salvage_value_minor: 0,
    accumulated_dep_minor: 200_000,
    carrying_amount_minor: 800_000,
  });

  // Acquisition
  const acqPrepared = prepareJournalPosting({
    input: buildAssetAcquisitionJournalInput({
      business_id: 'biz_1',
      branch_id: 'main',
      asset_id: asset.id,
      asset_name: asset.name,
      purchase_date: '2026-01-01',
      cost_minor: 1_000_000,
      funding_account_code: '1030',
    }),
    idempotencyKey: 'acq_1',
    coa,
  });
  assert.equal(acqPrepared.total_debit_minor, 1_000_000);

  // Upward revaluation from 800,000 to 950,000 -> +150,000 reserve
  const revalUp = buildAssetRevaluationJournalInput({
    asset,
    reval_date: '2026-06-30',
    fair_value_minor: 950_000,
    reason: 'Independent valuer',
  });
  assert.equal(revalUp.calc.reserve_delta_minor, 150_000);
  assert.ok(revalUp.journal);
  const revalPrepared = prepareJournalPosting({
    input: revalUp.journal,
    idempotencyKey: 'rev_up_1',
    coa,
  });
  assert.equal(revalPrepared.total_debit_minor, 150_000);

  const revaluedAsset: FixedAssetEntityRow = {
    ...asset,
    net_revaluation_minor: revalUp.calc.new_net_revaluation_minor,
    revaluation_reserve_minor: revalUp.calc.new_revaluation_reserve_minor,
    carrying_amount_minor: 950_000,
  };

  // Impairment test: carrying 950,000 vs recoverable 700,000 -> loss 250,000 (150k reserve + 100k P&L)
  const imp = buildAssetImpairmentJournalInput({
    asset: revaluedAsset,
    test_date: '2026-09-30',
    recoverable_amount_minor: 700_000,
  });
  assert.equal(imp.calc.outcome, 'IMPAIRED');
  assert.equal(imp.calc.reserve_absorbed_minor, 150_000);
  assert.equal(imp.calc.pnl_impact_minor, -100_000);
  assert.ok(imp.journal);
  const impPrepared = prepareJournalPosting({
    input: imp.journal,
    idempotencyKey: 'imp_1',
    coa,
  });
  assert.equal(impPrepared.total_debit_minor, 250_000);

  // Disposal with remaining revaluation reserve & gain
  const assetWithReserve: FixedAssetEntityRow = {
    ...asset,
    net_revaluation_minor: 150_000,
    revaluation_reserve_minor: 150_000,
    carrying_amount_minor: 950_000,
  };
  const disp = buildAssetDisposalJournalInput({
    asset: assetWithReserve,
    disposal_date: '2026-10-15',
    proceeds_minor: 1_050_000,
    proceeds_account_code: '1030',
  });
  assert.equal(disp.calc.carrying_amount_minor, 950_000);
  assert.equal(disp.calc.gain_loss_minor, 100_000);
  assert.equal(disp.calc.reserve_release_minor, 150_000);
  const dispPrepared = prepareJournalPosting({
    input: disp.journal,
    idempotencyKey: 'disp_1',
    coa,
  });
  assert.equal(dispPrepared.total_debit_minor, dispPrepared.total_credit_minor);
});

test('Simplified IFRS 16 lease schedule amortizes exactly to zero and posts balanced journals', () => {
  const coa = seedExtendedAccountingCoa('biz_1', 'Services');
  const { recognition, lines } = generateLeaseAmortisationSchedule({
    start_date: '2026-01-01',
    term_months: 12,
    payment_frequency: 'monthly',
    payment_minor: 100_000,
    discount_rate_bps: 1200, // 12% p.a. = 1% / month
    initial_direct_costs_minor: 25_000,
  });

  assert.equal(lines.length, 12);
  assert.equal(lines[11].closing_liability_minor, 0);
  assert.equal(
    recognition.initial_rou_minor,
    recognition.initial_liability_minor + 25_000
  );
  const sumRouDep = lines.reduce((s, l) => s + l.rou_dep_minor, 0);
  assert.equal(sumRouDep, recognition.initial_rou_minor);

  const recPrepared = prepareJournalPosting({
    input: buildLeaseRecognitionJournalInput({
      business_id: 'biz_1',
      branch_id: 'main',
      lease_id: 'lse_1',
      lease_code: 'LSE-001',
      asset_description: 'Shop Floor Lease',
      start_date: '2026-01-01',
      initial_rou_minor: recognition.initial_rou_minor,
      initial_liability_minor: recognition.initial_liability_minor,
      initial_direct_costs_minor: 25_000,
    }),
    idempotencyKey: 'lse_rec_1',
    coa,
  });
  assert.equal(recPrepared.total_debit_minor, recPrepared.total_credit_minor);

  const periodPosts = buildLeasePeriodPostingInputs({
    business_id: 'biz_1',
    branch_id: 'main',
    lease_id: 'lse_1',
    lease_code: 'LSE-001',
    line: lines[0],
  });
  const payPrepared = prepareJournalPosting({
    input: periodPosts.paymentJournal,
    idempotencyKey: 'lse_pay_1',
    coa,
  });
  assert.equal(payPrepared.total_debit_minor, lines[0].payment_minor);
  assert.ok(periodPosts.rouDepJournal);
  const depPrepared = prepareJournalPosting({
    input: periodPosts.rouDepJournal,
    idempotencyKey: 'lse_dep_1',
    coa,
  });
  assert.equal(depPrepared.total_debit_minor, lines[0].rou_dep_minor);
});

test('Effective-dated deferred tax rule resolution and placeholder journal behind setting', () => {
  const coa = seedExtendedAccountingCoa('biz_1', 'Retail');
  const rules: FixedAssetRuleRow[] = [
    {
      id: 'r_old',
      business_id: 'biz_1',
      rule_code: 'DEFERRED_TAX_RATE_BPS',
      rule_name: 'Tax rate',
      numeric_value: 0,
      effective_from: '2025-01-01',
      effective_to: '2025-12-31',
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
    },
    {
      id: 'r_new',
      business_id: 'biz_1',
      rule_code: 'DEFERRED_TAX_RATE_BPS',
      rule_name: 'Tax rate 2026',
      numeric_value: 3000, // 30% supplied via DB rule
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
  ];

  const resolved = resolveEffectiveFixedAssetRule(rules, 'DEFERRED_TAX_RATE_BPS', '2026-03-31');
  assert.equal(resolved?.numeric_value, 3000);

  const disabledRes = computeDeferredTaxPlaceholder({
    enabled: false,
    period_ym: '2026-03',
    as_of_date: '2026-03-31',
    assets: [makeBaseAsset()],
    leases: [],
    rules,
  });
  assert.equal(disabledRes.enabled, false);
  assert.equal(disabledRes.dtl_minor, 0);

  const lease: LeaseEntityRow = {
    id: 'lse_1',
    business_id: 'biz_1',
    branch_id: 'main',
    lease_code: 'LSE-001',
    lessor_name: 'Landlord',
    asset_description: 'Store',
    start_date: '2026-01-01',
    term_months: 12,
    payment_frequency: 'monthly',
    payment_minor: 100_000,
    discount_rate_bps: 1200,
    initial_direct_costs_minor: 0,
    initial_rou_minor: 1_000_000,
    initial_liability_minor: 1_000_000,
    rou_accum_dep_minor: 200_000, // ROU NBV = 800,000
    liability_balance_minor: 900_000, // Deductible temp diff = 100,000
    status: 'ACTIVE',
    verification_status: 'VERIFIED',
  };

  // Asset NBV 1,200,000 vs tax WDV 900,000 => 300,000 taxable -> 90,000 DTL
  // Lease ROU 800,000 vs liability 900,000 => 100,000 deductible -> 30,000 DTA
  const enabledRes = computeDeferredTaxPlaceholder({
    enabled: true,
    period_ym: '2026-03',
    as_of_date: '2026-03-31',
    assets: [makeBaseAsset()],
    leases: [lease],
    rules,
  });
  assert.equal(enabledRes.taxable_temp_diff_minor, 300_000);
  assert.equal(enabledRes.deductible_temp_diff_minor, 100_000);
  assert.equal(enabledRes.dtl_minor, 90_000);
  assert.equal(enabledRes.dta_minor, 30_000);

  const dtJournalInput = buildDeferredTaxPlaceholderJournalInput({
    business_id: 'biz_1',
    branch_id: 'main',
    snapshot_id: 'dts_1',
    as_of_date: '2026-03-31',
    target_dtl_minor: enabledRes.dtl_minor,
    target_dta_minor: enabledRes.dta_minor,
  });
  assert.ok(dtJournalInput);
  const dtPrepared = prepareJournalPosting({
    input: dtJournalInput,
    idempotencyKey: 'dtax_2026_03',
    coa,
  });
  assert.equal(dtPrepared.total_debit_minor, dtPrepared.total_credit_minor);
});
