import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareJournalPosting, type CoaAccountPostable } from '../accounting/posting.ts';
import {
  buildBudgetEventJournalInput,
  computeFlexibleBudgetMinor,
  computeVarianceMetrics,
  computeYearEndForecast,
  evaluateBudgetVariance,
  resolveEffectiveBudgetRule,
  type BudgetCapitalRuleRecord,
  type BudgetHeaderRecord,
  type BudgetLineRecord,
} from './budgets.ts';
import {
  calculateCapmCostOfEquityBps,
  calculateDiscountedPaybackPeriod,
  calculateIrrBps,
  calculateMirrBps,
  calculateNpvMinor,
  calculatePaybackPeriod,
  calculateProfitabilityIndex,
  calculateWaccBps,
  compareCapitalProjects,
  evaluateCapitalProject,
  runScenarioAnalysis,
  runSensitivityAnalysis,
  type CapitalProjectInput,
} from './capital.ts';

function sampleCoa(businessId = 'biz_fin_1'): CoaAccountPostable[] {
  return [
    {
      business_id: businessId,
      account_code: '1030',
      name: 'Bank Account',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      subtype: 'cash',
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: '1500',
      name: 'Property Plant & Equipment',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      subtype: 'fixed_asset',
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: '5230',
      name: 'Operating Expense',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      subtype: 'fixed_opex',
      is_system: true,
      active: true,
      is_postable: true,
    },
  ];
}

test('flexible budget variance (actual - budget), flags, forecast, and effective-dated rules', () => {
  const flex = computeFlexibleBudgetMinor({
    budgetMode: 'FLEXIBLE',
    staticBudgetMinor: 40_000_00,
    fixedAmountMinor: 10_000_00,
    variableAmountMinor: 30_000_00,
    budgetDriverQty: 1000,
    actualDriverQty: 1200,
  });
  // 10000 + 30000 * (1200/1000) = 46000.00 KES => 4600000 minor
  assert.equal(flex.flexibleBudgetMinor, 4_600_000);
  assert.equal(flex.flexAdjustmentMinor, 600_000);

  // Outflow variance: actual 45,000 - flex 46,000 = -1,000 => FAVOURABLE (spent under flex budget)
  const outVar = computeVarianceMetrics({
    actualMinor: 4_500_000,
    budgetMinor: flex.flexibleBudgetMinor,
    direction: 'OUTFLOW',
    alertThresholdBps: 1000,
  });
  assert.equal(outVar.variance_minor, -100_000);
  assert.equal(outVar.variance_flag, 'FAVOURABLE');
  assert.equal(outVar.alert_triggered, false);

  // Inflow variance: actual 90,000 - budget 100,000 = -10,000 (-10%) => UNFAVOURABLE + alert triggered
  const inVar = computeVarianceMetrics({
    actualMinor: 9_000_000,
    budgetMinor: 10_000_000,
    direction: 'INFLOW',
    alertThresholdBps: 1000,
  });
  assert.equal(inVar.variance_minor, -1_000_000);
  assert.equal(inVar.variance_bps, -1000);
  assert.equal(inVar.variance_flag, 'UNFAVOURABLE');
  assert.equal(inVar.alert_triggered, true);

  const forecast = computeYearEndForecast({
    annualBudgetMinor: 12_000_000,
    ytdBudgetMinor: 6_000_000,
    ytdActualMinor: 6_600_000,
    elapsedMonths: 6,
    method: 'RUN_RATE',
    manualOverrideMinor: null,
    direction: 'OUTFLOW',
  });
  assert.equal(forecast.forecast_run_rate_minor, 13_200_000);
  assert.equal(forecast.forecast_remaining_budget_minor, 12_600_000);
  assert.equal(forecast.year_end_forecast_minor, 13_200_000);
  assert.equal(forecast.forecast_variance_flag, 'UNFAVOURABLE');

  const rules: BudgetCapitalRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      legal_entity_id: null,
      rule_code: 'CORPORATE_TAX_SHIELD_RATE_BPS',
      rule_value_text: 'PLACEHOLDER',
      rule_value_bps: 0,
      rule_value_minor: null,
      effective_from: '2024-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
    {
      id: 'r2',
      business_id: 'biz_1',
      legal_entity_id: 'ent_1',
      rule_code: 'CORPORATE_TAX_SHIELD_RATE_BPS',
      rule_value_text: 'VERIFIED_RATE',
      rule_value_bps: 3000,
      rule_value_minor: null,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
    },
  ];
  const resolved = resolveEffectiveBudgetRule(rules, 'CORPORATE_TAX_SHIELD_RATE_BPS', '2026-06-30', 'ent_1');
  assert.equal(resolved?.rule_value_bps, 3000);
  assert.equal(resolved?.verification_status, 'VERIFIED');
});

test('evaluateBudgetVariance computes net actual - budget variance across lines', () => {
  const budget: BudgetHeaderRecord = {
    id: 'bud_1',
    business_id: 'biz_1',
    legal_entity_id: 'ent_1',
    branch_id: 'main',
    department_id: null,
    name: 'FY2026 Master',
    budget_type: 'ANNUAL',
    budget_mode: 'FLEXIBLE',
    fiscal_year: 2026,
    period_ym: null,
    currency: 'KES',
    status: 'APPROVED',
    forecast_method: 'REMAINING_BUDGET',
    forecast_override_minor: null,
    total_budget_minor: 14_000_000,
    management_commentary: 'Approved FY26 plan',
    variance_root_cause: null,
    corrective_action: null,
    commented_by: 'u1',
    commented_at: '2026-01-01T00:00:00Z',
    approved_by: 'u1',
    approved_at: '2026-01-01T00:00:00Z',
    created_by: 'u1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const lines: BudgetLineRecord[] = [
    {
      id: 'l_rev',
      business_id: 'biz_1',
      budget_id: 'bud_1',
      branch_id: 'main',
      department_id: null,
      period_ym: '2026-00',
      line_code: 'REV',
      line_name: 'Sales',
      account_code: '4010',
      sku_id: null,
      cash_flow_section: null,
      direction: 'INFLOW',
      budget_mode: 'FIXED',
      static_budget_minor: 10_000_000,
      fixed_amount_minor: 10_000_000,
      variable_amount_minor: 0,
      activity_driver_type: 'NONE',
      budget_driver_qty: 0,
      actual_driver_qty: 0,
      actual_override_minor: null,
      forecast_override_minor: null,
      management_commentary: null,
      variance_root_cause: null,
      corrective_action: null,
      commented_by: null,
      commented_at: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'l_exp',
      business_id: 'biz_1',
      budget_id: 'bud_1',
      branch_id: 'main',
      department_id: null,
      period_ym: '2026-00',
      line_code: 'EXP',
      line_name: 'Operating Cost',
      account_code: '5230',
      sku_id: null,
      cash_flow_section: null,
      direction: 'OUTFLOW',
      budget_mode: 'FLEXIBLE',
      static_budget_minor: 4_000_000,
      fixed_amount_minor: 1_000_000,
      variable_amount_minor: 3_000_000,
      activity_driver_type: 'UNITS',
      budget_driver_qty: 100,
      actual_driver_qty: 110,
      actual_override_minor: null,
      forecast_override_minor: null,
      management_commentary: null,
      variance_root_cause: null,
      corrective_action: null,
      commented_by: null,
      commented_at: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const summary = evaluateBudgetVariance({
    budget,
    lines,
    actualsByLineId: { l_rev: 11_000_000, l_exp: 4_200_000 },
    asOfPeriodYm: '2026-06',
    alertThresholdBps: 1000,
  });

  // Flex expense budget = 1,000,000 + 3,000,000 * (110/100) = 4,300,000
  assert.equal(summary.total_flex_outflow_minor, 4_300_000);
  // Outflow variance = 4,200,000 - 4,300,000 = -100,000 (FAVOURABLE)
  assert.equal(summary.outflow_variance_minor, -100_000);
  assert.equal(summary.outflow_variance_flag, 'FAVOURABLE');
  // Inflow variance = 11,000,000 - 10,000,000 = +1,000,000 (FAVOURABLE)
  assert.equal(summary.inflow_variance_minor, 1_000_000);
  // Net budget = 10,000,000 - 4,300,000 = 5,700,000; Net actual = 11,000,000 - 4,200,000 = 6,800,000; Net var = +1,100,000
  assert.equal(summary.net_variance_minor, 1_100_000);
  assert.equal(summary.net_variance_flag, 'FAVOURABLE');
});

test('capital appraisal helpers: NPV, IRR, MIRR, Payback, Discounted Payback, PI, CAPM, WACC, Sensitivity, Scenarios & Comparison', () => {
  const capm = calculateCapmCostOfEquityBps({
    riskFreeRateBps: 1100, // 11%
    betaMilli: 1200, // 1.2
    equityMarketRiskPremiumBps: 500, // 5%
  });
  assert.equal(capm.costOfEquityBps, 1700); // 11% + 1.2 * 5% = 17%

  const wacc = calculateWaccBps({
    equityValueMinor: 60_000_000,
    debtValueMinor: 40_000_000,
    costOfEquityBps: capm.costOfEquityBps, // 17%
    preTaxCostOfDebtBps: 1200, // 12%
    taxRateBps: 3000, // 30% tax shield -> after-tax Kd = 8.4%
  });
  assert.equal(wacc.afterTaxCostOfDebtBps, 840);
  // 0.6 * 1700 + 0.4 * 840 = 1020 + 336 = 1356 bps (13.56%)
  assert.equal(wacc.waccBps, 1356);

  const series = [-1_000_000, 400_000, 400_000, 400_000, 400_000];
  const npv = calculateNpvMinor(series, 1000); // 10%
  assert.equal(npv, 267_946); // 4000 * 3.169865 - 10000 = 2679.46 major = 267946 minor

  const irr = calculateIrrBps(series);
  assert.equal(irr.converged, true);
  assert.ok(irr.irrBps !== null && Math.abs(irr.irrBps - 2186) <= 2); // ~21.86%
  assert.equal(irr.multipleIrrWarning, false);

  const nonConvIrr = calculateIrrBps([-100_000, 230_000, -132_000]);
  assert.equal(nonConvIrr.multipleIrrWarning, true);

  const mirr = calculateMirrBps(series, 1000, 1200);
  assert.ok(mirr.mirrBps !== null && mirr.mirrBps > 1400 && mirr.mirrBps < 2000);

  const payback = calculatePaybackPeriod(series);
  assert.equal(payback, 2.5);

  const discPayback = calculateDiscountedPaybackPeriod(series, 1000);
  assert.ok(discPayback !== null && discPayback > 3.0 && discPayback < 3.4);

  const pi = calculateProfitabilityIndex(series, 1000);
  assert.ok(pi.pi !== null && Math.abs(pi.pi - 1.2679) <= 0.001);

  const pA: CapitalProjectInput = {
    id: 'pA',
    code: 'A',
    name: 'Cold Room',
    initialOutlayMinor: 1_000_000,
    periodicCashFlowsMinor: [400_000, 400_000, 400_000, 400_000],
    discountRateBps: 1000,
  };
  const pB: CapitalProjectInput = {
    id: 'pB',
    code: 'B',
    name: 'Delivery Truck',
    initialOutlayMinor: 1_500_000,
    periodicCashFlowsMinor: [700_000, 700_000, 700_000],
    discountRateBps: 1000,
  };

  const evA = evaluateCapitalProject(pA);
  assert.equal(evA.npvMinor, 267_946);

  const sens = runSensitivityAnalysis(pA);
  assert.equal(sens.tornado.length, 5);
  assert.equal(sens.twoWayMatrix.cellsNpvMinor.length, 5);

  const scen = runScenarioAnalysis(pA, []);
  assert.equal(scen.totalProbabilityBps, 10_000);
  assert.ok(scen.stdDevNpvMinor > 0);

  const cmp = compareCapitalProjects([pA, pB]);
  assert.equal(cmp.projects.length, 2);
  assert.ok(cmp.recommendedProjectId !== null);
  assert.ok(cmp.crossoverRateBps !== null);
});

test('budget & capex events post balanced double-entry journals via src/shared/erpAccounting.ts', () => {
  const input = buildBudgetEventJournalInput({
    business_id: 'biz_fin_1',
    legal_entity_id: 'ent_fin_1',
    branch_id: 'main',
    budget_id: 'bud_capex_1',
    budget_line_id: 'bl_1',
    entry_date: '2026-06-15',
    debit_account_code: '1500',
    credit_account_code: '1030',
    amount_minor: 250_000_00,
    memo: 'Capex approval drawdown',
    source_type: 'FIXED_ASSET_ACQ',
    created_by: 'user_1',
  });

  const validated = prepareJournalPosting({
    input,
    idempotencyKey: 'idem_bud_cap_1',
    coa: sampleCoa('biz_fin_1'),
    period: { business_id: 'biz_fin_1', period_ym: '2026-06', status: 'OPEN' },
  });

  assert.equal(validated.total_debit_minor, 25_000_000);
  assert.equal(validated.total_credit_minor, 25_000_000);
  assert.equal(validated.entry.total_debit_kes, 250_000);
  assert.equal(validated.entry.total_credit_kes, 250_000);
  assert.equal(validated.lines.length, 2);
});
