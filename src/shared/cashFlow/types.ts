export type CashFlowRuleKey =
  | 'PAYROLL_PAY_DAY'
  | 'TAX_REMITTANCE_DAY'
  | 'STATUTORY_REMITTANCE_DAY'
  | 'RESERVE_COVERAGE_DAYS'
  | 'TARGET_SHORTFALL_TOLERANCE_BPS'
  | 'MIN_CASH_THRESHOLD_MINOR'
  | 'AR_PRIOR_CURRENT_BPS'
  | 'AR_PRIOR_0_30_BPS'
  | 'AR_PRIOR_31_60_BPS'
  | 'AR_PRIOR_61_90_BPS'
  | 'AR_PRIOR_90_PLUS_BPS'
  | 'BEST_CASE_UPLIFT_BPS'
  | 'WORST_CASE_STRESS_BPS';

export type CashFlowRuleUnit = 'minor' | 'bps' | 'days' | 'day_of_month';

export interface CashFlowRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: CashFlowRuleKey;
  value_int: number;
  unit: CashFlowRuleUnit;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CashFlowPolicyBundle {
  payroll_pay_day: number;
  tax_remittance_day: number;
  statutory_remittance_day: number;
  reserve_coverage_days: number;
  target_shortfall_tolerance_bps: number;
  min_cash_threshold_minor: number;
  ar_prior_current_bps: number;
  ar_prior_0_30_bps: number;
  ar_prior_31_60_bps: number;
  ar_prior_61_90_bps: number;
  ar_prior_90_plus_bps: number;
  best_case_uplift_bps: number;
  worst_case_stress_bps: number;
  has_unverified_rules: boolean;
}

export type CashFlowCommitmentCategory =
  | 'RENT'
  | 'PAYROLL'
  | 'TAX'
  | 'LOAN_REPAYMENT'
  | 'UTILITIES'
  | 'PLANNED_PURCHASE'
  | 'SUPPLIER_PAYMENT'
  | 'REFUND'
  | 'OTHER_INFLOW'
  | 'OTHER_OUTFLOW';

export type CashFlowCadence =
  | 'ONE_OFF'
  | 'WEEKLY'
  | 'BIWEEKLY'
  | 'MONTHLY'
  | 'QUARTERLY';

export interface CashFlowCommitmentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  direction: 'INFLOW' | 'OUTFLOW';
  category: CashFlowCommitmentCategory;
  title: string;
  counterparty_name?: string | null;
  amount_minor: number;
  currency: string;
  cadence: CashFlowCadence;
  start_date: string;
  end_date?: string | null;
  due_day_of_month?: number | null;
  expense_or_liability_account_code?: string | null;
  cash_account_code?: string | null;
  probability_bps: number;
  status: 'ACTIVE' | 'PAUSED' | 'SETTLED' | 'CANCELLED';
  last_settled_date?: string | null;
  last_journal_id?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export type ArAgeingBucketKey = 'CURRENT' | '0_30' | '31_60' | '61_90' | '90_PLUS';

export interface LearnedCollectionRateBucket {
  bucket: ArAgeingBucketKey;
  label: string;
  sample_count: number;
  historical_invoiced_minor: number;
  historical_collected_minor: number;
  empirical_rate_bps: number | null;
  prior_rate_bps: number;
  effective_collection_rate_bps: number;
  best_rate_bps: number;
  worst_rate_bps: number;
  median_collection_lag_days: number;
  open_receivable_minor: number;
  expected_collection_minor: number;
}

export interface CashFlowBranchInputInfo {
  id: string;
  code: string;
  name: string;
  is_default: boolean;
  opening_cash_minor: number;
}

export interface CashFlowDailyCashHistoryRow {
  branch_id: string;
  business_date: string;
  cash_in_minor: number;
  mpesa_in_minor: number;
  card_in_minor: number;
  bank_in_minor: number;
  wallet_in_minor: number;
  cash_out_minor: number;
  mpesa_out_minor: number;
  bank_out_minor: number;
}

export interface CashFlowForecastIntervalInput {
  branch_id: string;
  forecast_date: string;
  p10_minor: number;
  p50_minor: number;
  p90_minor: number;
}

export interface CashFlowArOpenInvoiceInput {
  id: string;
  branch_id: string;
  customer_id: string;
  invoice_no: string;
  invoice_date: string;
  due_date: string;
  total_minor: number;
  balance_minor: number;
  currency: string;
  fx_rate: number;
  source_kind: 'AR_INVOICE' | 'POS_CREDIT';
}

export interface CashFlowArHistoryRowInput {
  id: string;
  branch_id: string;
  invoice_date: string;
  due_date: string;
  total_minor: number;
  paid_minor: number;
  balance_minor: number;
  status: string;
  last_payment_date?: string | null;
}

export interface CashFlowApOpenBillInput {
  id: string;
  branch_id: string;
  supplier_id: string;
  bill_no: string;
  due_date: string;
  discount_due_date?: string | null;
  discount_bps: number;
  max_discount_minor: number;
  balance_minor: number;
  currency: string;
  fx_rate: number;
}

export interface CashFlowPlannedPoInput {
  id: string;
  branch_id: string;
  po_no: string;
  supplier_name: string;
  expected_date: string;
  remaining_minor: number;
  status: string;
}

export interface CashFlowPayrollProjectionInput {
  id: string;
  branch_id: string;
  period_ym: string;
  pay_date: string;
  net_pay_minor: number;
  statutory_minor: number;
  is_paid: boolean;
  is_recurring_baseline?: boolean;
}

export interface CashFlowTaxObligationInput {
  id: string;
  branch_id: string;
  label: string;
  due_date: string;
  amount_minor: number;
  tax_family: 'VAT' | 'TOT' | 'WHT' | 'EXCISE' | 'CORP_TAX' | 'STATUTORY';
}

export interface CashFlowLeaseObligationInput {
  id: string;
  branch_id: string;
  lessor_name: string;
  due_date: string;
  payment_minor: number;
}

export interface CashFlowLiquidityScheduleItemInput {
  id: string;
  branch_id: string;
  direction: 'INFLOW' | 'OUTFLOW';
  category: string;
  counterparty_name: string;
  due_date: string;
  functional_amount_minor: number;
}

export interface CashFlowRefundHistorySummary {
  branch_id: string;
  gross_sales_minor: number;
  refunds_minor: number;
  sample_days: number;
}

export interface CashFlowDatasetPayload {
  business_id: string;
  branch_id: string; // specific branch_id or '__consolidated__'
  as_of_date: string;
  horizon_days: number; // default 90
  presentation_currency: string;
  policy: CashFlowPolicyBundle;
  branches: CashFlowBranchInputInfo[];
  daily_cash_history: CashFlowDailyCashHistoryRow[];
  sales_forecasts: CashFlowForecastIntervalInput[];
  ar_open_invoices: CashFlowArOpenInvoiceInput[];
  ar_history: CashFlowArHistoryRowInput[];
  ap_open_bills: CashFlowApOpenBillInput[];
  planned_pos: CashFlowPlannedPoInput[];
  payroll_items: CashFlowPayrollProjectionInput[];
  tax_obligations: CashFlowTaxObligationInput[];
  lease_obligations: CashFlowLeaseObligationInput[];
  liquidity_items: CashFlowLiquidityScheduleItemInput[];
  commitments: CashFlowCommitmentRecord[];
  refund_history: CashFlowRefundHistorySummary[];
  /** Optional fallback daily POS inflow minor if D1 history is empty */
  fallback_daily_inflow_minor?: number;
  fallback_daily_outflow_minor?: number;
  simulation_trials?: number;
  seed?: number;
}

export interface CashFlowDayPoint {
  day: number;
  date: string;
  base_cash_minor: number;
  best_cash_minor: number;
  worst_cash_minor: number;
  p10_cash_minor: number;
  p90_cash_minor: number;
  base_inflow_minor: number;
  base_outflow_minor: number;
  pos_receipts_minor: number;
  ar_collections_minor: number;
  other_inflows_minor: number;
  supplier_payments_minor: number;
  rent_minor: number;
  payroll_minor: number;
  taxes_minor: number;
  loan_repayments_minor: number;
  utilities_minor: number;
  planned_purchases_minor: number;
  refunds_minor: number;
  other_outflows_minor: number;
}

export interface CashFlowHorizonWindowSummary {
  horizon_days: 30 | 60 | 90;
  shortfall_probability_bps: number;
  base_closing_cash_minor: number;
  best_closing_cash_minor: number;
  worst_closing_cash_minor: number;
  p10_min_cash_minor: number;
  total_inflows_base_minor: number;
  total_outflows_base_minor: number;
  net_cash_flow_base_minor: number;
}

export interface CashFlowCategoryTotalsMinor {
  expected_pos_receipts_minor: number;
  expected_ar_collections_minor: number;
  other_inflows_minor: number;
  supplier_payments_minor: number;
  rent_minor: number;
  payroll_minor: number;
  taxes_minor: number;
  loan_repayments_minor: number;
  utilities_minor: number;
  planned_purchases_minor: number;
  refunds_minor: number;
  other_outflows_minor: number;
}

export interface CashFlowBranchBreakdownSummary {
  branch_id: string;
  branch_name: string;
  starting_cash_minor: number;
  base_closing_90d_minor: number;
  best_closing_90d_minor: number;
  worst_closing_90d_minor: number;
  shortfall_prob_30d_bps: number;
  shortfall_prob_60d_bps: number;
  shortfall_prob_90d_bps: number;
  estimated_shortage_date_base: string | null;
  estimated_shortage_date_worst: string | null;
  recommended_min_reserve_minor: number;
  reserve_gap_minor: number;
}

export interface CashFlowForecastResult {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  horizon_days: number;
  presentation_currency: string;
  starting_cash_minor: number;
  recommended_min_reserve_minor: number;
  reserve_gap_minor: number;
  reserve_basis_note: string;
  shortfall_prob_30d_bps: number;
  shortfall_prob_60d_bps: number;
  shortfall_prob_90d_bps: number;
  estimated_shortage_date_base: string | null;
  estimated_shortage_date_worst: string | null;
  estimated_shortage_date_expected: string | null;
  horizons: CashFlowHorizonWindowSummary[];
  category_totals_90d: CashFlowCategoryTotalsMinor;
  learned_collection_rates: LearnedCollectionRateBucket[];
  daily_series: CashFlowDayPoint[];
  branch_breakdown: CashFlowBranchBreakdownSummary[];
  simulation_trials: number;
  learned_refund_rate_bps: number;
  has_unverified_rules: boolean;
}

export interface CashFlowSnapshotRecord {
  id: string;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  horizon_days: number;
  starting_cash_minor: number;
  recommended_min_reserve_minor: number;
  reserve_gap_minor: number;
  shortfall_prob_30d_bps: number;
  shortfall_prob_60d_bps: number;
  shortfall_prob_90d_bps: number;
  estimated_shortage_date_base: string | null;
  estimated_shortage_date_worst: string | null;
  estimated_shortage_date_expected: string | null;
  base_closing_30d_minor: number;
  base_closing_60d_minor: number;
  base_closing_90d_minor: number;
  best_closing_90d_minor: number;
  worst_closing_90d_minor: number;
  learned_collection_rates: LearnedCollectionRateBucket[];
  summary: Omit<
    CashFlowForecastResult,
    'daily_series' | 'learned_collection_rates'
  >;
  daily_series: CashFlowDayPoint[];
  computed_by: string;
  updated_at: string;
}

export type CashFlowWorkerRequest = {
  id: string;
  type: 'COMPUTE_CASH_FLOW_FORECAST';
  payload: CashFlowDatasetPayload;
};

export type CashFlowWorkerResponse =
  | {
      id: string;
      type: 'COMPUTE_CASH_FLOW_FORECAST';
      ok: true;
      result: CashFlowForecastResult;
    }
  | {
      id: string;
      type: 'COMPUTE_CASH_FLOW_FORECAST';
      ok: false;
      error: string;
    };
