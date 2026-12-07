// Pure Budgeting, Flexible Budget, Variance, Year-End Forecast & Journal Builder (zero I/O).
// Ledger money is integer minor units; rates use basis points (100 bps = 1%).

import { makeJournalId, type PostingJournalInput } from '../accounting/posting.ts';

export type BudgetType =
  | 'ANNUAL'
  | 'MONTHLY'
  | 'DEPARTMENT'
  | 'BRANCH'
  | 'PRODUCT'
  | 'PAYROLL'
  | 'CAPEX'
  | 'PROCUREMENT'
  | 'MARKETING'
  | 'CASH_FLOW';

export type BudgetMode = 'FIXED' | 'FLEXIBLE';
export type BudgetDirection = 'INFLOW' | 'OUTFLOW';
export type BudgetStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'LOCKED';
export type ForecastMethod = 'REMAINING_BUDGET' | 'RUN_RATE' | 'MANUAL_OVERRIDE';
export type ActivityDriverType = 'NONE' | 'REVENUE' | 'UNITS' | 'HEADCOUNT' | 'TRANSACTIONS';
export type CashFlowSection = 'OPERATING' | 'INVESTING' | 'FINANCING';
export type VarianceFlag = 'FAVOURABLE' | 'UNFAVOURABLE' | 'ON_TARGET';
export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export const BUDGET_TYPES: readonly BudgetType[] = [
  'ANNUAL',
  'MONTHLY',
  'DEPARTMENT',
  'BRANCH',
  'PRODUCT',
  'PAYROLL',
  'CAPEX',
  'PROCUREMENT',
  'MARKETING',
  'CASH_FLOW',
];

export interface BudgetCapitalRuleRecord {
  id: string;
  business_id: string;
  legal_entity_id: string | null;
  rule_code: string;
  rule_value_text: string | null;
  rule_value_bps: number | null;
  rule_value_minor: number | null;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  description?: string | null;
}

export interface BudgetHeaderRecord {
  id: string;
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  department_id: string | null;
  name: string;
  budget_type: BudgetType;
  budget_mode: BudgetMode;
  fiscal_year: number;
  period_ym: string | null;
  currency: string;
  status: BudgetStatus;
  forecast_method: ForecastMethod;
  forecast_override_minor: number | null;
  total_budget_minor: number;
  management_commentary: string | null;
  variance_root_cause: string | null;
  corrective_action: string | null;
  commented_by: string | null;
  commented_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface BudgetLineRecord {
  id: string;
  business_id: string;
  budget_id: string;
  branch_id: string;
  department_id: string | null;
  period_ym: string;
  line_code: string;
  line_name: string;
  account_code: string | null;
  sku_id: string | null;
  cash_flow_section: CashFlowSection | null;
  direction: BudgetDirection;
  budget_mode: BudgetMode;
  static_budget_minor: number;
  fixed_amount_minor: number;
  variable_amount_minor: number;
  activity_driver_type: ActivityDriverType;
  budget_driver_qty: number;
  actual_driver_qty: number;
  actual_override_minor: number | null;
  forecast_override_minor: number | null;
  management_commentary: string | null;
  variance_root_cause: string | null;
  corrective_action: string | null;
  commented_by: string | null;
  commented_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BudgetLineVarianceResult {
  line: BudgetLineRecord;
  static_budget_minor: number;
  flexible_budget_minor: number;
  flex_adjustment_minor: number;
  effective_budget_minor: number;
  actual_minor: number;
  /** Always computed strictly as actual_minor - effective_budget_minor */
  variance_minor: number;
  variance_bps: number | null;
  variance_pct: number | null;
  variance_flag: VarianceFlag;
  alert_triggered: boolean;
  year_end_forecast_minor: number;
  forecast_run_rate_minor: number;
  forecast_remaining_budget_minor: number;
  forecast_variance_minor: number;
  forecast_variance_flag: VarianceFlag;
}

export interface BudgetVarianceSummary {
  budget: BudgetHeaderRecord;
  as_of_period_ym: string;
  elapsed_months: number;
  alert_threshold_bps: number;
  total_static_inflow_minor: number;
  total_flex_inflow_minor: number;
  total_actual_inflow_minor: number;
  inflow_variance_minor: number;
  inflow_variance_bps: number | null;
  inflow_variance_flag: VarianceFlag;
  total_static_outflow_minor: number;
  total_flex_outflow_minor: number;
  total_actual_outflow_minor: number;
  outflow_variance_minor: number;
  outflow_variance_bps: number | null;
  outflow_variance_flag: VarianceFlag;
  net_budget_minor: number;
  net_actual_minor: number;
  net_variance_minor: number;
  net_variance_bps: number | null;
  net_variance_flag: VarianceFlag;
  year_end_net_forecast_minor: number;
  year_end_net_forecast_variance_minor: number;
  lines: BudgetLineVarianceResult[];
}

export function resolveEffectiveBudgetRule(
  rules: readonly BudgetCapitalRuleRecord[],
  ruleCode: string,
  asOfDate: string,
  legalEntityId?: string | null
): BudgetCapitalRuleRecord | null {
  const cleanDate = String(asOfDate || '').slice(0, 10) || '2026-01-01';
  const candidates = rules
    .filter((r) => {
      if (r.rule_code !== ruleCode) return false;
      if (r.legal_entity_id && legalEntityId && r.legal_entity_id !== legalEntityId) return false;
      if (r.effective_from > cleanDate) return false;
      if (r.effective_to && r.effective_to < cleanDate) return false;
      return true;
    })
    .sort((a, b) => {
      const entA = a.legal_entity_id ? 1 : 0;
      const entB = b.legal_entity_id ? 1 : 0;
      if (entB !== entA) return entB - entA;
      return b.effective_from.localeCompare(a.effective_from);
    });
  return candidates[0] ?? null;
}

export function computeFlexibleBudgetMinor(opts: {
  budgetMode: BudgetMode;
  staticBudgetMinor: number;
  fixedAmountMinor: number;
  variableAmountMinor: number;
  budgetDriverQty: number;
  actualDriverQty: number;
}): {
  staticBudgetMinor: number;
  flexibleBudgetMinor: number;
  flexAdjustmentMinor: number;
} {
  const staticMinor = Math.trunc(Number(opts.staticBudgetMinor || 0));
  if (opts.budgetMode !== 'FLEXIBLE') {
    return {
      staticBudgetMinor: staticMinor,
      flexibleBudgetMinor: staticMinor,
      flexAdjustmentMinor: 0,
    };
  }
  const fixed = Math.trunc(Number(opts.fixedAmountMinor || 0));
  const variable = Math.trunc(Number(opts.variableAmountMinor || 0));
  const bQty = Number(opts.budgetDriverQty || 0);
  const aQty = Number(opts.actualDriverQty || 0);

  let flexMinor: number;
  if (bQty > 0) {
    flexMinor = fixed + Math.round((variable * aQty) / bQty);
  } else {
    flexMinor = fixed + variable;
  }

  return {
    staticBudgetMinor: staticMinor,
    flexibleBudgetMinor: flexMinor,
    flexAdjustmentMinor: flexMinor - staticMinor,
  };
}

export function classifyVarianceFlag(
  varianceMinor: number,
  direction: BudgetDirection
): VarianceFlag {
  if (varianceMinor === 0) return 'ON_TARGET';
  if (direction === 'INFLOW') {
    return varianceMinor > 0 ? 'FAVOURABLE' : 'UNFAVOURABLE';
  }
  return varianceMinor < 0 ? 'FAVOURABLE' : 'UNFAVOURABLE';
}

export function computeVarianceMetrics(opts: {
  actualMinor: number;
  budgetMinor: number;
  direction: BudgetDirection;
  alertThresholdBps?: number;
}): {
  variance_minor: number;
  variance_bps: number | null;
  variance_pct: number | null;
  variance_flag: VarianceFlag;
  alert_triggered: boolean;
} {
  const actual = Math.trunc(Number(opts.actualMinor || 0));
  const budget = Math.trunc(Number(opts.budgetMinor || 0));
  // Variance is strictly actual minus budget
  const variance_minor = actual - budget;
  const variance_flag = classifyVarianceFlag(variance_minor, opts.direction);

  let variance_bps: number | null = null;
  let variance_pct: number | null = null;
  if (budget !== 0) {
    variance_bps = Math.round((variance_minor / Math.abs(budget)) * 10_000);
    variance_pct = Math.round((variance_bps / 100) * 100) / 100;
  }

  const threshold = Math.max(0, Math.trunc(Number(opts.alertThresholdBps ?? 1000)));
  const alert_triggered =
    variance_flag === 'UNFAVOURABLE' &&
    variance_bps !== null &&
    Math.abs(variance_bps) >= threshold;

  return {
    variance_minor,
    variance_bps,
    variance_pct,
    variance_flag,
    alert_triggered,
  };
}

export function computeYearEndForecast(opts: {
  annualBudgetMinor: number;
  ytdBudgetMinor: number;
  ytdActualMinor: number;
  elapsedMonths: number;
  method: ForecastMethod;
  manualOverrideMinor: number | null;
  direction: BudgetDirection;
}): {
  forecast_run_rate_minor: number;
  forecast_remaining_budget_minor: number;
  year_end_forecast_minor: number;
  forecast_variance_minor: number;
  forecast_variance_flag: VarianceFlag;
} {
  const annual = Math.trunc(Number(opts.annualBudgetMinor || 0));
  const ytdBudget = Math.trunc(Number(opts.ytdBudgetMinor || 0));
  const ytdActual = Math.trunc(Number(opts.ytdActualMinor || 0));
  const elapsed = Math.max(1, Math.min(12, Math.trunc(Number(opts.elapsedMonths || 1))));

  const runRate = Math.round((ytdActual / elapsed) * 12);
  const remainingBudget = annual - ytdBudget;
  const eacRemaining = ytdActual + remainingBudget;

  let resolved = eacRemaining;
  if (opts.method === 'MANUAL_OVERRIDE' && opts.manualOverrideMinor !== null) {
    resolved = Math.trunc(Number(opts.manualOverrideMinor));
  } else if (opts.method === 'RUN_RATE') {
    resolved = runRate;
  }

  const forecastVariance = resolved - annual;
  return {
    forecast_run_rate_minor: runRate,
    forecast_remaining_budget_minor: eacRemaining,
    year_end_forecast_minor: resolved,
    forecast_variance_minor: forecastVariance,
    forecast_variance_flag: classifyVarianceFlag(forecastVariance, opts.direction),
  };
}

export function evaluateBudgetVariance(opts: {
  budget: BudgetHeaderRecord;
  lines: readonly BudgetLineRecord[];
  actualsByLineId: Record<string, number>;
  asOfPeriodYm: string;
  alertThresholdBps: number;
}): BudgetVarianceSummary {
  const asOfClean = /^\d{4}-\d{2}$/.test(opts.asOfPeriodYm)
    ? opts.asOfPeriodYm
    : `${opts.budget.fiscal_year}-12`;
  const asOfYear = Number.parseInt(asOfClean.slice(0, 4), 10);
  const asOfMonth = Number.parseInt(asOfClean.slice(5, 7), 10);
  const elapsedMonths =
    asOfYear > opts.budget.fiscal_year
      ? 12
      : asOfYear < opts.budget.fiscal_year
        ? 1
        : Math.max(1, Math.min(12, asOfMonth));

  const evaluatedLines: BudgetLineVarianceResult[] = opts.lines.map((line) => {
    const flex = computeFlexibleBudgetMinor({
      budgetMode: line.budget_mode,
      staticBudgetMinor: line.static_budget_minor,
      fixedAmountMinor: line.fixed_amount_minor,
      variableAmountMinor: line.variable_amount_minor,
      budgetDriverQty: line.budget_driver_qty,
      actualDriverQty: line.actual_driver_qty,
    });

    const actualMinor =
      line.actual_override_minor !== null && line.actual_override_minor !== undefined
        ? Math.trunc(Number(line.actual_override_minor))
        : Math.trunc(Number(opts.actualsByLineId[line.id] || 0));

    const variance = computeVarianceMetrics({
      actualMinor,
      budgetMinor: flex.flexibleBudgetMinor,
      direction: line.direction,
      alertThresholdBps: opts.alertThresholdBps,
    });

    const isMonthlyScoped = opts.budget.budget_type === 'MONTHLY';
    const annualBase = isMonthlyScoped
      ? flex.flexibleBudgetMinor * 12
      : flex.flexibleBudgetMinor;
    const ytdBudget = isMonthlyScoped
      ? flex.flexibleBudgetMinor
      : Math.round((flex.flexibleBudgetMinor * elapsedMonths) / 12);

    const forecast = computeYearEndForecast({
      annualBudgetMinor: annualBase,
      ytdBudgetMinor: ytdBudget,
      ytdActualMinor: actualMinor,
      elapsedMonths: isMonthlyScoped ? 1 : elapsedMonths,
      method:
        line.forecast_override_minor !== null && line.forecast_override_minor !== undefined
          ? 'MANUAL_OVERRIDE'
          : opts.budget.forecast_method,
      manualOverrideMinor: line.forecast_override_minor,
      direction: line.direction,
    });

    return {
      line,
      static_budget_minor: flex.staticBudgetMinor,
      flexible_budget_minor: flex.flexibleBudgetMinor,
      flex_adjustment_minor: flex.flexAdjustmentMinor,
      effective_budget_minor: flex.flexibleBudgetMinor,
      actual_minor: actualMinor,
      variance_minor: variance.variance_minor,
      variance_bps: variance.variance_bps,
      variance_pct: variance.variance_pct,
      variance_flag: variance.variance_flag,
      alert_triggered: variance.alert_triggered,
      year_end_forecast_minor: forecast.year_end_forecast_minor,
      forecast_run_rate_minor: forecast.forecast_run_rate_minor,
      forecast_remaining_budget_minor: forecast.forecast_remaining_budget_minor,
      forecast_variance_minor: forecast.forecast_variance_minor,
      forecast_variance_flag: forecast.forecast_variance_flag,
    };
  });

  let staticIn = 0;
  let flexIn = 0;
  let actualIn = 0;
  let forecastIn = 0;
  let staticOut = 0;
  let flexOut = 0;
  let actualOut = 0;
  let forecastOut = 0;

  for (const row of evaluatedLines) {
    if (row.line.direction === 'INFLOW') {
      staticIn += row.static_budget_minor;
      flexIn += row.flexible_budget_minor;
      actualIn += row.actual_minor;
      forecastIn += row.year_end_forecast_minor;
    } else {
      staticOut += row.static_budget_minor;
      flexOut += row.flexible_budget_minor;
      actualOut += row.actual_minor;
      forecastOut += row.year_end_forecast_minor;
    }
  }

  const inVar = computeVarianceMetrics({
    actualMinor: actualIn,
    budgetMinor: flexIn,
    direction: 'INFLOW',
    alertThresholdBps: opts.alertThresholdBps,
  });
  const outVar = computeVarianceMetrics({
    actualMinor: actualOut,
    budgetMinor: flexOut,
    direction: 'OUTFLOW',
    alertThresholdBps: opts.alertThresholdBps,
  });

  const netBudget = flexIn - flexOut;
  const netActual = actualIn - actualOut;
  const netVar = computeVarianceMetrics({
    actualMinor: netActual,
    budgetMinor: netBudget,
    direction: 'INFLOW',
    alertThresholdBps: opts.alertThresholdBps,
  });

  const yearEndNetForecast =
    opts.budget.forecast_method === 'MANUAL_OVERRIDE' &&
    opts.budget.forecast_override_minor !== null
      ? Math.trunc(Number(opts.budget.forecast_override_minor))
      : forecastIn - forecastOut;

  const netAnnualBudget =
    opts.budget.budget_type === 'MONTHLY' ? netBudget * 12 : netBudget;

  return {
    budget: opts.budget,
    as_of_period_ym: asOfClean,
    elapsed_months: elapsedMonths,
    alert_threshold_bps: opts.alertThresholdBps,
    total_static_inflow_minor: staticIn,
    total_flex_inflow_minor: flexIn,
    total_actual_inflow_minor: actualIn,
    inflow_variance_minor: inVar.variance_minor,
    inflow_variance_bps: inVar.variance_bps,
    inflow_variance_flag: inVar.variance_flag,
    total_static_outflow_minor: staticOut,
    total_flex_outflow_minor: flexOut,
    total_actual_outflow_minor: actualOut,
    outflow_variance_minor: outVar.variance_minor,
    outflow_variance_bps: outVar.variance_bps,
    outflow_variance_flag: outVar.variance_flag,
    net_budget_minor: netBudget,
    net_actual_minor: netActual,
    net_variance_minor: netVar.variance_minor,
    net_variance_bps: netVar.variance_bps,
    net_variance_flag: netVar.variance_flag,
    year_end_net_forecast_minor: yearEndNetForecast,
    year_end_net_forecast_variance_minor: yearEndNetForecast - netAnnualBudget,
    lines: evaluatedLines,
  };
}

export function buildBudgetEventJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  budget_id: string;
  budget_line_id?: string | null;
  entry_date: string;
  debit_account_code: string;
  credit_account_code: string;
  amount_minor: number;
  memo: string;
  source_type?: 'EXPENSE' | 'FIXED_ASSET_ACQ' | 'ACCRUAL' | 'MANUAL';
  created_by?: string;
}): PostingJournalInput {
  const amount = Math.max(0, Math.trunc(Number(opts.amount_minor || 0)));
  if (amount <= 0) {
    throw new Error('Journal event amount must be greater than zero minor units.');
  }
  const tag = opts.budget_line_id
    ? `budget:${opts.budget_id}:${opts.budget_line_id}`
    : `budget:${opts.budget_id}`;

  return {
    id: makeJournalId('j_bud'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date.slice(0, 10),
    source_type: opts.source_type || 'EXPENSE',
    source_id: opts.budget_line_id || opts.budget_id,
    memo: opts.memo.slice(0, 200),
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    lines: [
      {
        account_code: opts.debit_account_code.trim(),
        debit_minor: amount,
        branch_id: opts.branch_id,
        line_memo: opts.memo.slice(0, 140),
        dimension_tag: tag.slice(0, 80),
      },
      {
        account_code: opts.credit_account_code.trim(),
        credit_minor: amount,
        branch_id: opts.branch_id,
        line_memo: opts.memo.slice(0, 140),
        dimension_tag: tag.slice(0, 80),
      },
    ],
  };
}
