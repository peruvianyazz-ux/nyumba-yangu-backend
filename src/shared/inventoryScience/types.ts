export type InventoryScienceRuleKey =
  | 'ORDERING_COST_MINOR'
  | 'ANNUAL_CARRYING_COST_BPS'
  | 'TARGET_SERVICE_LEVEL_BPS'
  | 'DEAD_STOCK_DAYS'
  | 'EXPIRY_WARNING_DAYS'
  | 'EXCESS_COVER_DAYS'
  | 'DEFAULT_LEAD_TIME_DAYS'
  | 'ANALYSIS_WINDOW_DAYS'
  | 'MIN_SAMPLE_DAYS';

export type InventoryScienceRuleUnit = 'minor' | 'bps' | 'days' | 'count';

export type RiskTier = 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type InventoryScienceAction =
  | 'REORDER'
  | 'EXPEDITE'
  | 'CLEARANCE_DISCOUNT'
  | 'EXPIRY_DISPOSAL_RISK'
  | 'INVESTIGATE_SHRINKAGE'
  | 'HOLD'
  | 'INSUFFICIENT_DATA';

export interface InventoryScienceRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: InventoryScienceRuleKey;
  value_int: number;
  unit: InventoryScienceRuleUnit;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InventorySciencePolicyBundle {
  ordering_cost_minor: number;
  annual_carrying_cost_bps: number;
  target_service_level_bps: number;
  dead_stock_days: number;
  expiry_warning_days: number;
  excess_cover_days: number;
  default_lead_time_days: number;
  analysis_window_days: number;
  min_sample_days: number;
  unverified_rule_keys: InventoryScienceRuleKey[];
}

export interface DailySkuDemandRow {
  sku_id: string;
  business_date: string;
  qty_sold: number;
  qty_returned: number;
  qty_restocked: number;
  qty_adjusted: number;
  cogs_minor: number;
  revenue_minor: number;
  tx_count: number;
}

export interface CostLayerBatchInput {
  id: string;
  sku_id: string;
  batch_no?: string | null;
  receipt_date: string;
  expiry_date?: string | null;
  remaining_qty: number;
  remaining_value_minor: number;
  unit_cost_minor: number;
}

export interface GrnLeadTimeSampleInput {
  sku_id: string;
  supplier_id: string;
  supplier_name: string;
  po_date: string;
  issued_at?: string | null;
  received_date: string;
  promised_date?: string | null;
  qty_delivered: number;
  qty_accepted: number;
  qty_rejected: number;
}

export interface StocktakeShrinkageSampleInput {
  sku_id: string;
  count_date: string;
  system_qty: number;
  counted_qty: number | null;
  variance_qty: number;
  variance_minor: number;
  reason_code?: string | null;
}

export interface InventoryAdjustmentLossInput {
  sku_id: string;
  movement_date: string;
  qty_delta: number;
  total_cost_minor: number;
  reason_code?: string | null;
}

export interface SupplierReliabilityInput {
  supplier_id: string;
  supplier_name: string;
  grn_count: number;
  on_time_count: number;
  total_delivered_qty: number;
  total_accepted_qty: number;
  delivery_score_bps: number;
  accuracy_score_bps: number;
  price_score_bps: number;
  composite_score_bps: number;
}

export interface SupplierQuoteOptionInput {
  supplier_id: string;
  supplier_name: string;
  sku_id: string;
  unit_cost_minor: number;
  lead_time_days?: number | null;
  effective_date: string;
}

export interface OpenPoArrivalInput {
  sku_id: string;
  open_qty: number;
  expected_delivery_date?: string | null;
}

export interface InventoryScienceSkuRawInput {
  sku_id: string;
  sku_name: string;
  category: string;
  tax_ty_cd: string;
  qty_on_hand: number;
  reserved_qty: number;
  unit_cost_minor: number;
  sell_price_minor: number;
  rule_reorder_point?: number | null;
  rule_reorder_qty?: number | null;
  rule_max_qty?: number | null;
  rule_lead_time_days?: number | null;
  preferred_supplier_id?: string | null;
  preferred_supplier_name?: string | null;
  open_po_qty: number;
  next_open_po_delivery_date?: string | null;
}

export interface InventoryScienceDatasetPayload {
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  as_of_date: string;
  sample_start_date: string;
  sample_end_date: string;
  policy: InventorySciencePolicyBundle;
  skus: InventoryScienceSkuRawInput[];
  daily_demand: DailySkuDemandRow[];
  cost_layers: CostLayerBatchInput[];
  lead_time_samples: GrnLeadTimeSampleInput[];
  stocktake_samples: StocktakeShrinkageSampleInput[];
  adjustment_losses: InventoryAdjustmentLossInput[];
  supplier_scores: SupplierReliabilityInput[];
  supplier_quotes: SupplierQuoteOptionInput[];
  open_po_arrivals: OpenPoArrivalInput[];
}

export interface InventoryScienceSkuMetric {
  id?: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  sku_name: string;
  category: string;
  as_of_date: string;
  sample_start_date: string;
  sample_end_date: string;
  sample_days: number;
  demand_observations: number;
  lead_time_observations: number;
  shrinkage_observations: number;
  qty_on_hand: number;
  available_qty: number;
  open_po_qty: number;
  unit_cost_minor: number;
  stock_value_minor: number;
  mean_daily_demand: number;
  demand_stddev: number;
  mean_lead_time_days: number;
  lead_time_stddev_days: number;
  eoq: number;
  safety_stock: number;
  reorder_point: number;
  stockout_prob_bps: number | null;
  excess_prob_bps: number | null;
  inventory_turnover: number | null;
  days_inventory_outstanding: number | null;
  carrying_cost_annual_minor: number;
  carrying_cost_period_minor: number;
  dead_stock_risk_tier: RiskTier;
  dead_stock_risk_bps: number;
  dead_stock_value_minor: number;
  days_since_last_sale: number | null;
  expiry_risk_tier: RiskTier;
  expiry_at_risk_qty: number;
  expiry_at_risk_value_minor: number;
  earliest_expiry_date: string | null;
  shrinkage_rate_bps: number | null;
  shrinkage_qty: number;
  shrinkage_loss_minor: number;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_reliability_bps: number | null;
  supplier_on_time_bps: number | null;
  supplier_accuracy_bps: number | null;
  stockout_message: string | null;
  excess_message: string | null;
  recommendation_action: InventoryScienceAction;
  suggested_order_qty: number;
  tax_ty_cd: string;
  computed_by?: string;
  updated_at?: string;
}

export interface InventorySciencePortfolioSummary {
  sku_count: number;
  total_stock_value_minor: number;
  total_carrying_cost_annual_minor: number;
  total_dead_stock_value_minor: number;
  total_expiry_at_risk_value_minor: number;
  total_shrinkage_loss_minor: number;
  high_stockout_risk_count: number;
  high_excess_risk_count: number;
  reorder_candidate_count: number;
  insufficient_data_count: number;
  avg_inventory_turnover: number | null;
  avg_dio: number | null;
  avg_supplier_reliability_bps: number | null;
}

export interface InventoryScienceComputeResult {
  metrics: InventoryScienceSkuMetric[];
  summary: InventorySciencePortfolioSummary;
}

export interface ScienceDraftPoLineInput {
  sku_id: string;
  item_name: string;
  suggested_order_qty: number;
  unit_cost_minor: number;
  supplier_id: string;
  supplier_name: string;
  lead_time_days: number;
  tax_ty_cd: string;
  stockout_prob_bps: number | null;
  eoq: number;
  reorder_point: number;
  safety_stock: number;
  stockout_message: string | null;
  sample_days: number;
  sample_start_date: string;
  sample_end_date: string;
}

export interface ScienceDraftPoPlan {
  supplier_id: string;
  supplier_name: string;
  branch_id: string;
  warehouse_id: string;
  source_mode: 'REORDER_DRAFT';
  initial_status: 'DRAFT';
  requires_human_approval: true;
  expected_delivery_date: string;
  estimated_subtotal_minor: number;
  rationale_summary: string;
  lines: ScienceDraftPoLineInput[];
}

export type InventoryScienceWorkerRequest = {
  id: string;
  type: 'COMPUTE_INVENTORY_SCIENCE';
  payload: InventoryScienceDatasetPayload;
};

export type InventoryScienceWorkerResponse =
  | {
      id: string;
      type: 'COMPUTE_INVENTORY_SCIENCE';
      ok: true;
      result: InventoryScienceComputeResult;
    }
  | {
      id: string;
      type: 'COMPUTE_INVENTORY_SCIENCE';
      ok: false;
      error: string;
    };
