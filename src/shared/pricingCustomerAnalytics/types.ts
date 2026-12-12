import type { DailySkuBranchSummaryRow } from '../analytics/types.ts';

export type ConfidenceLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type PricingAnalyticsRuleKey =
  | 'MIN_PRICE_VARIATION_POINTS'
  | 'MIN_ELASTICITY_OBSERVATIONS'
  | 'MIN_ELASTICITY_SPREAD_BPS'
  | 'TARGET_MIN_GROSS_MARGIN_BPS'
  | 'MAX_SUGGESTED_PRICE_STEP_BPS'
  | 'XYZ_X_MAX_CV_X100'
  | 'XYZ_Y_MAX_CV_X100'
  | 'BUNDLE_MIN_CO_TX'
  | 'BUNDLE_MIN_LIFT_X100'
  | 'BUNDLE_SUGGESTED_DISCOUNT_BPS'
  | 'CHURN_INACTIVE_DAYS'
  | 'ANALYSIS_LOOKBACK_DAYS';

export type PricingAnalyticsRuleUnit = 'count' | 'bps' | 'x100' | 'days' | 'minor';

export interface PricingAnalyticsRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: PricingAnalyticsRuleKey;
  value_int: number;
  unit: PricingAnalyticsRuleUnit;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: boolean | number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PricingAnalyticsPolicyBundle {
  min_price_variation_points: number;
  min_elasticity_observations: number;
  min_elasticity_spread_bps: number;
  target_min_gross_margin_bps: number;
  max_suggested_price_step_bps: number;
  xyz_x_max_cv: number;
  xyz_y_max_cv: number;
  bundle_min_co_tx: number;
  bundle_min_lift: number;
  bundle_suggested_discount_bps: number;
  churn_inactive_days: number;
  analysis_lookback_days: number;
  has_unverified_rules: boolean;
}

export interface DataUsedEvidence {
  sample_size: number;
  distinct_points?: number;
  observation_days: number;
  window_start: string;
  window_end: string;
  metrics_summary: string;
  sources: string[];
}

export interface PricingSkuCatalogInput {
  sku_id: string;
  sku_name: string;
  category: string;
  branch_id: string;
  cost_price_minor: number;
  sell_price_minor: number;
  promo_price_minor: number | null;
  promo_label: string | null;
}

export interface DailySkuPricePointRow {
  business_id: string;
  branch_id: string;
  business_date: string;
  sku_id: string;
  sku_name: string;
  category: string;
  unit_price_minor: number;
  qty_sold: number;
  revenue_minor: number;
  cogs_minor: number;
  discount_minor: number;
  promo_qty: number;
  regular_qty: number;
  tx_count: number;
  updated_at?: string;
}

export interface SkuBasketPairRow {
  business_id: string;
  branch_id: string;
  sku_a_id: string;
  sku_a_name: string;
  sku_b_id: string;
  sku_b_name: string;
  co_tx_count: number;
  combined_revenue_minor: number;
  combined_cogs_minor: number;
  combined_margin_minor: number;
  last_seen_date: string;
}

export interface SkuBasketCountRow {
  business_id: string;
  branch_id: string;
  sku_id: string;
  sku_name: string;
  basket_tx_count: number;
}

export interface BasketTotalsRow {
  business_id: string;
  branch_id: string;
  total_baskets: number;
  multi_item_baskets: number;
}

export interface PromotionInputRow {
  id: string;
  promo_code: string;
  name: string;
  promo_type: string;
  scope_type: string;
  scope_ref: string | null;
  discount_bps: number;
  discount_minor: number;
  start_date: string;
  end_date: string;
  active: number | boolean;
}

export interface CustomerSnapshotInputRow {
  business_id: string;
  customer_key: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  branch_id: string;
  order_count: number;
  rebook_count: number;
  lifetime_revenue_minor: number;
  lifetime_cogs_minor: number;
  lifetime_margin_minor: number;
  discount_received_minor: number;
  first_purchase_date: string;
  last_purchase_date: string;
  avg_days_between_orders: number | null;
  active_contract_mrr_minor: number;
  loyalty_points: number;
  has_active_contract?: boolean;
  contract_renewal_date?: string | null;
  overdue_balance_minor?: number;
}

export interface SkuBundleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  bundle_code: string;
  bundle_name: string;
  sku_ids_json: string;
  sku_names_json: string;
  regular_total_minor: number;
  bundle_price_minor: number;
  discount_bps: number;
  estimated_margin_minor: number;
  source_decision_id: string | null;
  active: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type PricingSuggestionType =
  | 'PRICE_CHANGE'
  | 'PROMO_ADJUST'
  | 'BUNDLE_CREATE'
  | 'CUSTOMER_ACTION';

export interface PricingDecisionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  suggestion_type: PricingSuggestionType;
  target_id: string;
  target_label: string;
  action_taken: 'APPLIED' | 'DISMISSED';
  previous_value_json: string;
  applied_value_json: string;
  data_used_json: string;
  confidence_level: ConfidenceLevel;
  note: string | null;
  applied_by_uid: string;
  applied_by_name: string | null;
  created_at: string;
}

export interface PricingCustomerDatasetInput {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  window_start: string;
  window_end: string;
  policy: PricingAnalyticsPolicyBundle;
  skus: PricingSkuCatalogInput[];
  daily_sku_summary: DailySkuBranchSummaryRow[];
  daily_price_points: DailySkuPricePointRow[];
  basket_pairs: SkuBasketPairRow[];
  basket_sku_counts: SkuBasketCountRow[];
  basket_totals: BasketTotalsRow[];
  promotions: PromotionInputRow[];
  customer_snapshots: CustomerSnapshotInputRow[];
}

export type ElasticityRegime =
  | 'ELASTIC'
  | 'UNIT_ELASTIC'
  | 'INELASTIC'
  | 'ANOMALOUS_POSITIVE'
  | 'INSUFFICIENT_VARIATION';

export interface PriceElasticityEstimate {
  sku_id: string;
  sku_name: string;
  category: string;
  branch_id: string;
  elasticity: number | null;
  r_squared: number | null;
  standard_error: number | null;
  regime: ElasticityRegime;
  distinct_price_points: number;
  observation_count: number;
  min_price_minor: number;
  max_price_minor: number;
  price_spread_bps: number;
  total_qty_sold: number;
  confidence_level: ConfidenceLevel;
  confidence_score_bps: number;
  confidence_reason: string;
  data_used: DataUsedEvidence;
}

export interface MarginPriceSuggestion {
  suggestion_id: string;
  sku_id: string;
  sku_name: string;
  category: string;
  branch_id: string;
  reason_code:
    | 'BELOW_COST_FLOOR'
    | 'BELOW_TARGET_MARGIN'
    | 'ELASTIC_VOLUME_EXPANSION'
    | 'INELASTIC_MARGIN_CAPTURE'
    | 'HOLD';
  current_price_minor: number;
  suggested_price_minor: number;
  price_change_bps: number;
  unit_cost_minor: number;
  current_unit_contribution_minor: number;
  suggested_unit_contribution_minor: number;
  current_margin_bps: number;
  suggested_margin_bps: number;
  projected_qty: number;
  projected_contribution_delta_minor: number;
  elasticity_used: number | null;
  rationale: string;
  requires_human_approval: true;
  confidence_level: ConfidenceLevel;
  confidence_score_bps: number;
  data_used: DataUsedEvidence;
}

export interface PromoEffectivenessItem {
  suggestion_id: string;
  target_id: string;
  target_label: string;
  sku_id: string | null;
  promo_code: string | null;
  promo_qty: number;
  regular_qty: number;
  promo_days: number;
  regular_days: number;
  promo_avg_daily_qty: number;
  regular_avg_daily_qty: number;
  volume_lift_bps: number;
  promo_revenue_minor: number;
  discount_cost_minor: number;
  promo_margin_bps: number;
  regular_margin_bps: number;
  net_contribution_delta_minor: number;
  verdict: 'VALUE_CREATING' | 'MARGIN_EROSION' | 'NEUTRAL' | 'INSUFFICIENT_DATA';
  recommended_action: 'KEEP_PROMO' | 'TIGHTEN_DISCOUNT' | 'PAUSE_PROMO' | 'GATHER_DATA';
  rationale: string;
  requires_human_approval: true;
  confidence_level: ConfidenceLevel;
  confidence_score_bps: number;
  data_used: DataUsedEvidence;
}

export interface BundleSuggestion {
  suggestion_id: string;
  branch_id: string;
  sku_a_id: string;
  sku_a_name: string;
  sku_b_id: string;
  sku_b_name: string;
  co_tx_count: number;
  total_baskets: number;
  support_bps: number;
  confidence_a_to_b_bps: number;
  confidence_b_to_a_bps: number;
  lift_x100: number;
  regular_total_minor: number;
  suggested_bundle_price_minor: number;
  suggested_discount_bps: number;
  combined_cost_minor: number;
  estimated_margin_minor: number;
  estimated_margin_bps: number;
  rationale: string;
  requires_human_approval: true;
  confidence_level: ConfidenceLevel;
  confidence_score_bps: number;
  data_used: DataUsedEvidence;
}

export type CustomerSegment =
  | 'CHAMPIONS'
  | 'LOYAL'
  | 'POTENTIAL_LOYALIST'
  | 'AT_RISK'
  | 'HIBERNATING'
  | 'NEW_ONE_TIME';

export interface CustomerAnalyticsProfile {
  suggestion_id: string;
  customer_key: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  branch_id: string;
  order_count: number;
  rebook_count: number;
  recency_days: number;
  avg_days_between_orders: number | null;
  avg_order_value_minor: number;
  historical_revenue_minor: number;
  historical_margin_minor: number;
  predicted_clv_minor: number;
  segment: CustomerSegment;
  churn_probability_bps: number;
  rebooking_probability_bps: number;
  recommended_action: string;
  requires_human_approval: true;
  confidence_level: ConfidenceLevel;
  confidence_score_bps: number;
  data_used: DataUsedEvidence;
}

export type XyzClass = 'X' | 'Y' | 'Z';
export type AbcClass = 'A' | 'B' | 'C';
export type AbcXyzCell = 'AX' | 'AY' | 'AZ' | 'BX' | 'BY' | 'BZ' | 'CX' | 'CY' | 'CZ';

export interface AbcXyzClassificationRow {
  sku_id: string;
  sku_name: string;
  category: string;
  branch_id: string;
  abc_class: AbcClass;
  xyz_class: XyzClass;
  abc_xyz_cell: AbcXyzCell;
  revenue_minor: number;
  gross_profit_minor: number;
  gross_margin_bps: number;
  revenue_share_bps: number;
  cumulative_share_bps: number;
  qty_sold: number;
  mean_period_qty: number;
  stddev_period_qty: number;
  cv_x100: number;
  active_periods: number;
  total_periods: number;
  policy_guidance: string;
  confidence_level: ConfidenceLevel;
  confidence_score_bps: number;
  data_used: DataUsedEvidence;
}

export interface PricingCustomerAnalyticsSuite {
  generated_at: string;
  as_of_date: string;
  window_start: string;
  window_end: string;
  elasticity_estimates: PriceElasticityEstimate[];
  price_suggestions: MarginPriceSuggestion[];
  promo_effectiveness: PromoEffectivenessItem[];
  bundle_suggestions: BundleSuggestion[];
  customer_profiles: CustomerAnalyticsProfile[];
  abc_xyz_matrix: AbcXyzClassificationRow[];
  summary: {
    skus_with_elasticity: number;
    skus_insufficient_variation: number;
    actionable_price_suggestions: number;
    total_projected_contribution_delta_minor: number;
    promo_evaluated_count: number;
    bundle_suggestions_count: number;
    customers_analyzed: number;
    total_predicted_clv_minor: number;
    at_risk_customers: number;
    avg_rebooking_prob_bps: number;
    abc_xyz_counts: Record<AbcXyzCell, number>;
    segment_counts: Record<CustomerSegment, number>;
  };
}
