export const RISK_ESTIMATE_DISCLAIMER =
  'Internal management estimate only — never a regulated credit rating, statutory reserve, or actuarial assessment.';

export type RiskAgeingBucketKey =
  | 'CURRENT'
  | '0_30'
  | '31_60'
  | '61_90'
  | '90_PLUS';

export type RiskRuleKey =
  | 'PD_PRIOR_CURRENT_BPS'
  | 'PD_PRIOR_0_30_BPS'
  | 'PD_PRIOR_31_60_BPS'
  | 'PD_PRIOR_61_90_BPS'
  | 'PD_PRIOR_90_PLUS_BPS'
  | 'LGD_PRIOR_CURRENT_BPS'
  | 'LGD_PRIOR_0_30_BPS'
  | 'LGD_PRIOR_31_60_BPS'
  | 'LGD_PRIOR_61_90_BPS'
  | 'LGD_PRIOR_90_PLUS_BPS'
  | 'VAR_CONFIDENCE_BPS'
  | 'CVAR_CONFIDENCE_BPS'
  | 'SIMULATION_TRIALS'
  | 'MIN_CURRENT_RATIO_BPS'
  | 'MIN_QUICK_RATIO_BPS'
  | 'MAX_DEBT_TO_EQUITY_BPS'
  | 'SUPPLIER_HHI_WARN_BPS'
  | 'DEFAULT_REV_SHOCK_BPS'
  | 'DEFAULT_COGS_SHOCK_BPS'
  | 'DEFAULT_PD_SHOCK_BPS'
  | 'DEFAULT_LGD_SHOCK_BPS'
  | 'DEFAULT_FX_SHOCK_BPS'
  | 'DEFAULT_OUTFLOW_SURGE_BPS';

export type RiskRuleUnit = 'bps' | 'count';

export interface RiskRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: RiskRuleKey;
  value_int: number;
  unit: RiskRuleUnit;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface RiskPolicyBundle {
  pd_priors_bps: Record<RiskAgeingBucketKey, number>;
  lgd_priors_bps: Record<RiskAgeingBucketKey, number>;
  var_confidence_bps: number;
  cvar_confidence_bps: number;
  simulation_trials: number;
  min_current_ratio_bps: number;
  min_quick_ratio_bps: number;
  max_debt_to_equity_bps: number;
  supplier_hhi_warn_bps: number;
  default_shocks: RiskStressShocks;
  unverified_rule_keys: RiskRuleKey[];
}

export interface RiskStressShocks {
  revenue_shock_bps: number; // Adverse revenue drop e.g. 2000 = -20.00%
  cogs_shock_bps: number; // Adverse COGS inflation e.g. 1200 = +12.00%
  ar_pd_shock_bps: number; // Additive PD shock in bps e.g. 1500 = +15.00pp
  ar_lgd_shock_bps: number; // Additive LGD shock in bps e.g. 1000 = +10.00pp
  fx_shock_bps: number; // Adverse FX movement in bps e.g. 1500 = 15.00%
  outflow_surge_bps: number; // Operating cash outflow surge e.g. 1500 = +15.00%
  supplier_disruption_bps: number; // Stockout / fulfillment disruption % of top-supplier share e.g. 2000 = 20%
}

export interface RiskBranchInput {
  id: string;
  code: string;
  name: string;
  is_default: boolean;
}

export interface RiskArCustomerInput {
  id: string;
  branch_id: string;
  name: string;
  credit_limit_minor: number;
  payment_terms_days: number;
  status: 'ACTIVE' | 'ON_HOLD' | 'BLOCKED';
}

export interface RiskArInvoiceInput {
  id: string;
  branch_id: string;
  customer_id: string;
  invoice_no: string;
  invoice_date: string;
  due_date: string;
  currency: string;
  fx_rate: number;
  total_minor: number;
  paid_minor: number;
  credited_minor: number;
  written_off_minor: number;
  balance_minor: number;
  status: 'OPEN' | 'PARTIAL' | 'PAID' | 'WRITTEN_OFF' | 'VOID';
}

export interface RiskApBillInput {
  id: string;
  branch_id: string;
  supplier_id: string;
  supplier_name?: string | null;
  bill_date: string;
  due_date: string;
  currency: string;
  fx_rate: number;
  total_minor: number;
  balance_minor: number;
  status: string;
}

export interface RiskPurchaseOrderInput {
  id: string;
  branch_id: string;
  supplier_id: string;
  supplier_name: string;
  po_date: string;
  total_minor: number;
  billed_value_minor: number;
  status: string;
}

export interface RiskGlAccountBalanceInput {
  account_code: string;
  name: string;
  account_type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  normal_side: 'DEBIT' | 'CREDIT';
  subtype: string;
  net_balance_minor: number;
  debit_total_minor: number;
  credit_total_minor: number;
}

export interface RiskDailyCashRow {
  branch_id: string;
  business_date: string;
  inflow_minor: number;
  outflow_minor: number;
  net_cash_flow_minor: number;
}

export interface RiskDailySalesRow {
  branch_id: string;
  business_date: string;
  revenue_minor: number;
  cogs_minor: number;
  gross_profit_minor: number;
}

export interface RiskTreasuryAccountInput {
  id: string;
  branch_id: string;
  account_code: string;
  account_name: string;
  account_kind: string;
  currency: string;
  current_balance_minor: number;
  available_balance_minor: number;
}

export interface RiskFxRateInput {
  base_currency: string;
  quote_currency: string;
  rate_micros: number;
  rate_type: 'SPOT' | 'CLOSING' | 'AVERAGE';
  effective_from: string;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
}

export interface RiskInventorySnapshotInput {
  sku_id: string;
  sku_name: string;
  branch_id: string;
  qty_on_hand: number;
  unit_cost_minor: number;
  stock_value_minor: number;
  stockout_prob_bps: number | null;
  excess_prob_bps: number | null;
  dead_stock_risk_tier: string;
  dead_stock_value_minor: number;
  expiry_risk_tier: string;
  expiry_at_risk_value_minor: number;
  shrinkage_loss_minor: number;
  mean_daily_demand: number;
  supplier_id: string | null;
  supplier_name: string | null;
}

export interface RiskLeaseInput {
  id: string;
  branch_id: string;
  lessor_name: string;
  liability_balance_minor: number;
  payment_minor: number;
  discount_rate_bps: number;
  status: string;
}

export interface RiskCashSnapshotPriorInput {
  starting_cash_minor: number;
  recommended_min_reserve_minor: number;
  shortfall_prob_30d_bps: number;
  shortfall_prob_90d_bps: number;
  worst_closing_90d_minor: number;
}

export interface RiskDatasetPayload {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  horizon_days: number;
  presentation_currency: string;
  policy: RiskPolicyBundle;
  branches: RiskBranchInput[];
  ar_customers: RiskArCustomerInput[];
  ar_invoices: RiskArInvoiceInput[];
  ap_bills: RiskApBillInput[];
  purchase_orders: RiskPurchaseOrderInput[];
  gl_balances: RiskGlAccountBalanceInput[];
  daily_cash: RiskDailyCashRow[];
  daily_sales: RiskDailySalesRow[];
  treasury_accounts: RiskTreasuryAccountInput[];
  fx_rates: RiskFxRateInput[];
  inventory_snapshots: RiskInventorySnapshotInput[];
  active_leases: RiskLeaseInput[];
  prior_cash_snapshot: RiskCashSnapshotPriorInput | null;
  current_ecl_allowance_minor: number;
  seed?: number;
}

export interface EclBucketSummary {
  bucket: RiskAgeingBucketKey;
  label: string;
  invoice_count: number;
  customer_count: number;
  ead_minor: number;
  pd_bps: number;
  lgd_bps: number;
  el_minor: number;
  formula: string;
  estimate_disclaimer: string;
}

export interface EclCustomerSummary {
  customer_id: string;
  customer_name: string;
  branch_id: string;
  status: 'ACTIVE' | 'ON_HOLD' | 'BLOCKED';
  credit_limit_minor: number;
  utilization_bps: number | null;
  invoice_count: number;
  overdue_minor: number;
  max_days_past_due: number;
  historical_writeoff_minor: number;
  historical_recovery_bps: number;
  ead_minor: number;
  pd_bps: number;
  lgd_bps: number;
  el_minor: number;
  el_to_ead_bps: number;
  risk_tier: 'LOW' | 'MODERATE' | 'ELEVATED' | 'CRITICAL';
  bucket_breakdown: Array<{
    bucket: RiskAgeingBucketKey;
    ead_minor: number;
    pd_bps: number;
    lgd_bps: number;
    el_minor: number;
  }>;
  estimate_disclaimer: string;
}

export interface CreditRiskEclSummary {
  formula: 'EL = PD × LGD × EAD';
  formula_notes: string;
  total_ead_minor: number;
  weighted_pd_bps: number;
  weighted_lgd_bps: number;
  total_el_minor: number;
  recorded_allowance_minor: number;
  allowance_gap_minor: number;
  coverage_bps: number;
  buckets: EclBucketSummary[];
  customers: EclCustomerSummary[];
  estimate_disclaimer: string;
}

export interface LiquidityAndCarSummary {
  cash_and_equivalents_minor: number;
  current_receivables_net_minor: number;
  inventory_asset_minor: number;
  current_assets_minor: number;
  current_liabilities_minor: number;
  net_working_capital_minor: number;
  current_ratio_bps: number | null;
  quick_ratio_bps: number | null;
  cash_ratio_bps: number | null;
  avg_daily_outflow_minor: number;
  operating_cash_buffer_days: number | null;
  cash_at_risk_30d_95_minor: number;
  cash_at_risk_90d_95_minor: number;
  shortfall_prob_30d_bps: number;
  shortfall_prob_90d_bps: number;
  min_projected_cash_p05_minor: number;
  liquidity_status: 'STRONG' | 'ADEQUATE' | 'TIGHT' | 'CRITICAL';
  estimate_disclaimer: string;
}

export interface SolvencyProjectionSummary {
  total_assets_minor: number;
  total_liabilities_minor: number;
  lease_liabilities_minor: number;
  total_equity_minor: number;
  debt_to_equity_bps: number | null;
  debt_to_assets_bps: number | null;
  equity_ratio_bps: number | null;
  annualized_ebit_minor: number;
  estimated_interest_minor: number;
  interest_coverage_x100: number | null;
  projected_net_earnings_90d_minor: number;
  projected_net_earnings_12m_minor: number;
  projected_equity_90d_minor: number;
  projected_equity_12m_minor: number;
  projected_dte_90d_bps: number | null;
  projected_dte_12m_bps: number | null;
  solvency_status: 'HEALTHY' | 'WATCH' | 'STRESSED' | 'INSOLVENCY_RISK';
  estimate_disclaimer: string;
}

export interface RevenueAndEarningsRiskSummary {
  sample_days: number;
  mean_daily_revenue_minor: number;
  revenue_stddev_minor: number;
  revenue_cv_bps: number;
  annualized_rev_volatility_bps: number;
  expected_30d_revenue_minor: number;
  revenue_at_risk_30d_95_minor: number;
  revenue_at_risk_30d_99_minor: number;
  mean_daily_gross_profit_minor: number;
  earnings_stddev_minor: number;
  earnings_cv_bps: number;
  expected_30d_earnings_minor: number;
  earnings_at_risk_30d_95_minor: number;
  estimate_disclaimer: string;
}

export interface SupplierConcentrationRow {
  supplier_id: string;
  supplier_name: string;
  spend_minor: number;
  share_bps: number;
  open_ap_minor: number;
  open_po_minor: number;
  sku_count: number;
}

export interface SupplierConcentrationSummary {
  supplier_count: number;
  total_spend_minor: number;
  hhi_bps: number; // 0..10000
  top1_share_bps: number;
  top3_share_bps: number;
  top5_share_bps: number;
  single_source_sku_count: number;
  concentration_tier: 'DIVERSIFIED' | 'MODERATE' | 'CONCENTRATED' | 'CRITICAL';
  suppliers: SupplierConcentrationRow[];
  estimate_disclaimer: string;
}

export interface InventoryRiskSkuItem {
  sku_id: string;
  sku_name: string;
  branch_id: string;
  stock_value_minor: number;
  stockout_prob_bps: number | null;
  excess_prob_bps: number | null;
  dead_stock_value_minor: number;
  expiry_at_risk_value_minor: number;
  shrinkage_loss_minor: number;
  total_risk_value_minor: number;
}

export interface InventoryRiskSummary {
  sku_count: number;
  total_stock_value_minor: number;
  stockout_risk_sku_count: number;
  stockout_exposure_value_minor: number;
  excess_stock_sku_count: number;
  excess_stock_value_minor: number;
  dead_stock_value_minor: number;
  near_expiry_value_minor: number;
  annualized_shrinkage_loss_minor: number;
  total_inventory_value_at_risk_minor: number;
  top_at_risk_skus: InventoryRiskSkuItem[];
  estimate_disclaimer: string;
}

export interface FxCurrencyExposureRow {
  currency: string;
  cash_minor: number;
  ar_minor: number;
  ap_minor: number;
  net_open_position_minor: number;
  rate_micros: number;
  rate_verified: boolean;
  functional_equivalent_minor: number;
  shock_impact_minor: number;
}

export interface FxExposureSummary {
  functional_currency: string;
  shock_applied_bps: number;
  currencies: FxCurrencyExposureRow[];
  total_gross_fx_exposure_minor: number;
  total_net_fx_exposure_minor: number;
  fx_shock_pnl_impact_minor: number;
  unverified_rate_currencies: string[];
  estimate_disclaimer: string;
}

export interface VarDistributionBin {
  label: string;
  min_minor: number;
  max_minor: number;
  count: number;
  is_tail: boolean;
}

export interface VarCvarSummary {
  method: 'HISTORICAL_AND_MONTE_CARLO';
  trials: number;
  seed: number;
  var_confidence_bps: number;
  cvar_confidence_bps: number;
  historical_sample_days: number;
  hist_1d_var_95_minor: number;
  hist_1d_cvar_95_minor: number;
  sim_1d_var_minor: number;
  sim_1d_cvar_minor: number;
  sim_30d_var_95_minor: number;
  sim_30d_cvar_95_minor: number;
  sim_30d_var_99_minor: number;
  sim_30d_cvar_99_minor: number;
  sim_30d_var_configured_minor: number;
  sim_30d_cvar_configured_minor: number;
  expected_30d_pnl_minor: number;
  worst_simulated_30d_pnl_minor: number;
  best_simulated_30d_pnl_minor: number;
  histogram_30d_pnl: VarDistributionBin[];
  estimate_disclaimer: string;
}

export interface StressScenarioComparison {
  shocks: RiskStressShocks;
  baseline: {
    total_el_minor: number;
    expected_30d_revenue_minor: number;
    expected_30d_earnings_minor: number;
    cash_and_equivalents_minor: number;
    cash_at_risk_30d_95_minor: number;
    current_ratio_bps: number | null;
    debt_to_equity_bps: number | null;
    projected_equity_90d_minor: number;
    var_30d_95_minor: number;
    cvar_30d_95_minor: number;
  };
  stressed: {
    total_el_minor: number;
    expected_30d_revenue_minor: number;
    expected_30d_earnings_minor: number;
    cash_and_equivalents_minor: number;
    cash_at_risk_30d_95_minor: number;
    current_ratio_bps: number | null;
    debt_to_equity_bps: number | null;
    projected_equity_90d_minor: number;
    var_30d_95_minor: number;
    cvar_30d_95_minor: number;
    fx_shock_pnl_impact_minor: number;
    supplier_disruption_revenue_loss_minor: number;
  };
  deltas: {
    el_increase_minor: number;
    revenue_delta_minor: number;
    earnings_delta_minor: number;
    cash_delta_minor: number;
    equity_delta_minor: number;
    var_increase_minor: number;
    cvar_increase_minor: number;
  };
  survival_days_under_stress: number | null;
  stress_severity: 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE';
  estimate_disclaimer: string;
}

export interface RiskEngineResult {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  horizon_days: number;
  presentation_currency: string;
  estimate_disclaimer: string;
  policy: RiskPolicyBundle;
  ecl: CreditRiskEclSummary;
  liquidity: LiquidityAndCarSummary;
  solvency: SolvencyProjectionSummary;
  revenue_earnings: RevenueAndEarningsRiskSummary;
  supplier_concentration: SupplierConcentrationSummary;
  inventory_risk: InventoryRiskSummary;
  fx_exposure: FxExposureSummary;
  var_cvar: VarCvarSummary;
  stress_test: StressScenarioComparison;
  computed_at: string;
}

export interface RiskSnapshotRecord {
  id: string;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  horizon_days: number;
  total_ead_minor: number;
  total_ecl_minor: number;
  cash_at_risk_30d_minor: number;
  revenue_at_risk_30d_minor: number;
  var_30d_95_minor: number;
  cvar_30d_95_minor: number;
  current_ratio_bps: number | null;
  debt_to_equity_bps: number | null;
  supplier_hhi_bps: number;
  inventory_at_risk_minor: number;
  net_fx_exposure_minor: number;
  estimate_disclaimer: string;
  summary: RiskEngineResult;
  computed_by: string;
  updated_at: string;
}

export interface RiskStressScenarioRecord {
  id: string;
  business_id: string;
  branch_id: string;
  name: string;
  notes: string | null;
  shocks: RiskStressShocks;
  comparison: StressScenarioComparison;
  estimate_disclaimer: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type RiskWorkerRequest =
  | {
      id: string;
      type: 'COMPUTE_RISK_ENGINE';
      payload: RiskDatasetPayload;
      shocks?: Partial<RiskStressShocks>;
    }
  | {
      id: string;
      type: 'RUN_STRESS_TEST';
      payload: RiskDatasetPayload;
      baseline: RiskEngineResult;
      shocks: RiskStressShocks;
    };

export type RiskWorkerResponse =
  | {
      id: string;
      type: 'COMPUTE_RISK_ENGINE';
      ok: true;
      result: RiskEngineResult;
    }
  | {
      id: string;
      type: 'RUN_STRESS_TEST';
      ok: true;
      result: StressScenarioComparison;
    }
  | {
      id: string;
      type: 'COMPUTE_RISK_ENGINE' | 'RUN_STRESS_TEST';
      ok: false;
      error: string;
    };
