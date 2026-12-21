export type HealthPillarKey =
  | 'LIQUIDITY'
  | 'PROFITABILITY'
  | 'SOLVENCY'
  | 'EFFICIENCY'
  | 'INVENTORY_HEALTH'
  | 'CUSTOMER_RETENTION'
  | 'COMPLIANCE'
  | 'CONTINUITY';

export type HealthRuleKey =
  | 'WEIGHT_LIQUIDITY_BPS'
  | 'WEIGHT_PROFITABILITY_BPS'
  | 'WEIGHT_SOLVENCY_BPS'
  | 'WEIGHT_EFFICIENCY_BPS'
  | 'WEIGHT_INVENTORY_HEALTH_BPS'
  | 'WEIGHT_CUSTOMER_RETENTION_BPS'
  | 'WEIGHT_COMPLIANCE_BPS'
  | 'WEIGHT_CONTINUITY_BPS'
  | 'TARGET_CURRENT_RATIO_BPS'
  | 'TARGET_QUICK_RATIO_BPS'
  | 'TARGET_CASH_BUFFER_DAYS'
  | 'TARGET_GROSS_MARGIN_BPS'
  | 'TARGET_NET_MARGIN_BPS'
  | 'TARGET_MAX_DEBT_TO_EQUITY_BPS'
  | 'TARGET_MIN_EQUITY_RATIO_BPS'
  | 'TARGET_MAX_CCC_DAYS'
  | 'TARGET_ASSET_TURNOVER_X100'
  | 'TARGET_INVENTORY_TURNOVER_X100'
  | 'TARGET_REPEAT_CUSTOMER_BPS'
  | 'TARGET_MAX_SYNC_AGE_HOURS';

export type HealthRuleUnit = 'bps' | 'days' | 'x100' | 'hours' | 'count';
export type HealthVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export const MINIMUM_BENCHMARK_COHORT = 10 as const;

export const ALL_HEALTH_PILLARS: readonly HealthPillarKey[] = [
  'LIQUIDITY',
  'PROFITABILITY',
  'SOLVENCY',
  'EFFICIENCY',
  'INVENTORY_HEALTH',
  'CUSTOMER_RETENTION',
  'COMPLIANCE',
  'CONTINUITY',
] as const;

export interface HealthRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: HealthRuleKey;
  value_int: number;
  unit: HealthRuleUnit;
  effective_from: string;
  effective_to: string | null;
  verification_status: HealthVerificationStatus;
  active: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedHealthPolicyBundle {
  as_of_date: string;
  branch_id: string;
  values: Record<HealthRuleKey, number>;
  sources: Record<HealthRuleKey, HealthRuleRecord | null>;
  total_pillar_weight_bps: number;
  unverified_rule_keys: HealthRuleKey[];
  all_rules_verified: boolean;
}

export interface HealthGlBalanceRow {
  account_code: string;
  account_name: string;
  account_type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  period_debit_minor: number;
  period_credit_minor: number;
  cumulative_net_minor: number;
}

export interface HealthJournalRefRow {
  id: string;
  entry_date: string;
  period_ym: string;
  source_type: string;
  source_id: string | null;
  memo: string;
  account_codes: string[];
  total_debit_minor: number;
}

export interface HealthArInvoiceRow {
  id: string;
  invoice_no: string;
  customer_id: string;
  due_date: string;
  balance_minor: number;
  total_minor: number;
  status: string;
  journal_id: string | null;
}

export interface HealthInventorySkuRow {
  sku_id: string;
  name: string;
  qty: number;
  reorder_level: number;
  cost_price_minor: number;
  sell_price_minor: number;
}

export interface HealthInventoryScienceRow {
  sku_id: string;
  sku_name: string;
  turnover_ratio_x100: number | null;
  dio_days: number | null;
  dead_stock_value_minor: number;
  expiry_at_risk_value_minor: number;
  stockout_prob_bps: number;
}

export interface HealthCustomerSnapshotRow {
  customer_key: string;
  customer_name: string;
  order_count: number;
  rebook_count: number;
  lifetime_revenue_minor: number;
  last_purchase_date: string;
}

export interface HealthCompliancePackRow {
  id: string;
  pack_code: string;
  authority: string;
  applicability_status: string;
  licence_status: string;
  validation_passed: number;
  expiry_date: string | null;
  next_due_date: string | null;
}

export interface HealthEtimsQueueRow {
  id: string;
  receipt_id: string;
  invc_no: number;
  status: string;
  created: string;
  last_error: string | null;
}

export interface HealthDeviceRow {
  device_id: string;
  branch_id: string;
  label: string;
  last_seen: string;
  last_sync_at: string | null;
}

export interface HealthShiftRow {
  id: string;
  register_name: string;
  status: string;
  opened_at: string;
  closed_at: string | null;
  expected_cash_minor: number;
  declared_cash_minor: number;
  cash_variance_minor: number;
}

export interface HealthAccountingPeriodRow {
  period_ym: string;
  status: 'OPEN' | 'SOFT_LOCKED' | 'LOCKED';
  closed_at: string | null;
}

export interface HealthDatasetPayload {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  period_ym: string;
  period_days: number;
  currency: string;
  business_vertical: string;
  county: string;
  legal_entity_kra_pin: string | null;
  legal_entity_verification_status: HealthVerificationStatus;
  gl_balances: HealthGlBalanceRow[];
  recent_journals: HealthJournalRefRow[];
  period_sales_revenue_minor: number;
  period_sales_cogs_minor: number;
  period_sales_tx_count: number;
  ar_invoices: HealthArInvoiceRow[];
  inventory_skus: HealthInventorySkuRow[];
  inventory_science: HealthInventoryScienceRow[];
  customer_snapshots: HealthCustomerSnapshotRow[];
  compliance_packs: HealthCompliancePackRow[];
  etims_queue: HealthEtimsQueueRow[];
  vat_returns_count: number;
  devices: HealthDeviceRow[];
  shifts: HealthShiftRow[];
  /** True when the caller lacks till.variance_view: shift cash variance is withheld, not zero. */
  cash_variance_restricted?: boolean;
  accounting_periods: HealthAccountingPeriodRow[];
  active_staff_count: number;
}

export type TransactionEvidenceLinkType =
  | 'gl_drilldown'
  | 'journal'
  | 'ar_invoices'
  | 'inventory'
  | 'compliance'
  | 'continuity';

export interface TransactionEvidenceLink {
  label: string;
  link_type: TransactionEvidenceLinkType;
  account_codes?: string[];
  from_period_ym?: string;
  to_period_ym?: string;
  cumulative?: boolean;
  journal_ids?: string[];
  source_ids?: string[];
}

export interface HealthIndicatorOperand {
  label: string;
  value_text: string;
  raw_value: number | null;
}

export interface HealthIndicatorEvaluation {
  indicator_key: string;
  pillar: HealthPillarKey;
  label: string;
  formula: string;
  weight_within_pillar_bps: number;
  score_bps: number | null;
  raw_metric_value: number | null;
  raw_metric_display: string;
  target_display: string;
  rule_key: HealthRuleKey | null;
  verification_status: HealthVerificationStatus;
  operands: HealthIndicatorOperand[];
  missing_data: string[];
  tx_links: TransactionEvidenceLink[];
}

export interface HealthPillarEvaluation {
  pillar: HealthPillarKey;
  label: string;
  description: string;
  configured_weight_bps: number;
  effective_weight_bps: number;
  weight_rule_key: HealthRuleKey;
  weight_verification_status: HealthVerificationStatus;
  score_bps: number | null;
  status: 'STRONG' | 'MODERATE' | 'ATTENTION' | 'CRITICAL' | 'MISSING_DATA';
  data_completeness_bps: number;
  missing_data: string[];
  indicators: HealthIndicatorEvaluation[];
}

export type CommentarySeverity = 'POSITIVE' | 'WATCH' | 'CRITICAL' | 'MISSING_DATA';

export interface ManagementCommentaryItem {
  id: string;
  pillar: HealthPillarKey;
  severity: CommentarySeverity;
  headline: string;
  narrative: string;
  cited_figures: Array<{ label: string; value_text: string }>;
  tx_links: TransactionEvidenceLink[];
}

export interface BusinessHealthAssessment {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  period_ym: string;
  currency: string;
  business_vertical: string;
  county: string;
  overall_score_bps: number | null;
  overall_grade: 'A' | 'B' | 'C' | 'D' | 'INCOMPLETE';
  data_completeness_bps: number;
  evaluated_weight_bps: number;
  total_configured_weight_bps: number;
  rules_verified: boolean;
  unverified_rule_keys: HealthRuleKey[];
  pillars: HealthPillarEvaluation[];
  missing_data_summary: Array<{
    pillar: HealthPillarKey;
    pillar_label: string;
    items: string[];
  }>;
  commentary: ManagementCommentaryItem[];
  benchmark_metrics: {
    overall_score_bps: number | null;
    liquidity_score_bps: number | null;
    profitability_score_bps: number | null;
    solvency_score_bps: number | null;
    efficiency_score_bps: number | null;
    inventory_health_score_bps: number | null;
    customer_retention_score_bps: number | null;
    compliance_score_bps: number | null;
    continuity_score_bps: number | null;
    current_ratio_bps: number | null;
    gross_margin_bps: number | null;
    net_margin_bps: number | null;
    debt_to_equity_bps: number | null;
    cash_conversion_days: number | null;
    inventory_turnover_x100: number | null;
    repeat_customer_bps: number | null;
  };
}

export interface HealthSnapshotRecord {
  id: string;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  period_ym: string;
  overall_score_bps: number | null;
  data_completeness_bps: number;
  liquidity_score_bps: number | null;
  profitability_score_bps: number | null;
  solvency_score_bps: number | null;
  efficiency_score_bps: number | null;
  inventory_health_score_bps: number | null;
  customer_retention_score_bps: number | null;
  compliance_score_bps: number | null;
  continuity_score_bps: number | null;
  rules_verified: number;
  summary_json: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type HealthChallengeType =
  | 'DATA_DISPUTE'
  | 'MISSING_DATA'
  | 'WEIGHT_CHALLENGE'
  | 'CALCULATION_REVIEW';

export type HealthChallengeStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'DISMISSED';

export interface HealthChallengeRecord {
  id: string;
  business_id: string;
  branch_id: string;
  snapshot_id: string | null;
  pillar_key: HealthPillarKey;
  indicator_key: string;
  challenge_type: HealthChallengeType;
  reason: string;
  proposed_value_text: string | null;
  evidence_ref: string | null;
  status: HealthChallengeStatus;
  resolution_note: string | null;
  created_by: string;
  resolved_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BenchmarkConsentRecord {
  business_id: string;
  opted_in: boolean;
  consent_version: string;
  vertical_norm: string;
  county_norm: string;
  consented_by_uid: string | null;
  consented_at: string | null;
  revoked_at: string | null;
  updated_at: string;
}

export interface BenchmarkMetricDistribution {
  metric_key:
    | 'overall_score_bps'
    | 'liquidity_score_bps'
    | 'profitability_score_bps'
    | 'solvency_score_bps'
    | 'efficiency_score_bps'
    | 'inventory_health_score_bps'
    | 'customer_retention_score_bps'
    | 'compliance_score_bps'
    | 'continuity_score_bps'
    | 'current_ratio_bps'
    | 'gross_margin_bps'
    | 'net_margin_bps';
  label: string;
  unit: 'score_100' | 'ratio_x' | 'pct';
  sample_count: number;
  p25: number | null;
  p50_median: number | null;
  p75: number | null;
  mean: number | null;
  your_value: number | null;
  percentile_band: 'TOP_QUARTILE' | 'ABOVE_MEDIAN' | 'BELOW_MEDIAN' | 'BOTTOM_QUARTILE' | 'NO_DATA';
}

export interface BenchmarkComparisonResponse {
  ok: boolean;
  opted_in: boolean;
  eligible: boolean;
  min_cohort_required: number;
  contributor_count: number;
  vertical_norm: string;
  county_norm: string;
  period_ym: string;
  privacy_notice: string;
  distributions: BenchmarkMetricDistribution[];
}
