export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type ProducePolicyRuleKey =
  | 'DEFAULT_SHELF_LIFE_DAYS'
  | 'NEAR_EXPIRY_ALERT_DAYS'
  | 'MOISTURE_LOSS_TOLERANCE_BPS'
  | 'MIN_SCALE_WEIGHT_GRAMS'
  | 'SHRINKAGE_ACCOUNT_CODE'
  | 'NEAR_EXPIRY_MARKDOWN_BPS';

export interface ProducePolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: ProducePolicyRuleKey;
  value_int: number;
  value_text: string | null;
  unit: string;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProduceGradeRecord {
  id: string;
  business_id: string;
  grade_code: string;
  label: string;
  price_multiplier_bps: number;
  shelf_life_days: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProduceWastageReasonRecord {
  id: string;
  business_id: string;
  reason_code: string;
  label: string;
  affects_moisture_loss: number;
  shrinkage_account_code: string;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  active: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProduceVariableItemRecord {
  business_id: string;
  sku_id: string;
  branch_id: string;
  sku_name: string;
  price_per_kg_minor: number;
  cost_per_kg_minor: number;
  tare_grams: number;
  default_grade_code: string;
  default_shelf_life_days: number;
  near_expiry_days: number;
  plu_code: string | null;
  scale_barcode_prefix: string | null;
  origin_region: string | null;
  active: number;
  updated_by?: string | null;
  updated_at: string;
}

export type ProducePaymentMode = 'CREDIT' | 'CASH' | 'MPESA' | 'BANK';
export type ProduceSettlementStatus = 'UNPAID' | 'PARTIAL' | 'SETTLED';
export type ProduceFreshnessStatus = 'FRESH' | 'NEAR_EXPIRY' | 'EXPIRED' | 'EXHAUSTED';

export interface ProduceSourcingBatchRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  batch_no: string;
  sku_id: string;
  item_name: string;
  grade_code: string;
  supplier_id: string | null;
  farmer_or_farm_name: string;
  origin_county: string;
  origin_town: string | null;
  market_source: string | null;
  harvest_date: string;
  intake_date: string;
  shelf_life_days: number;
  expiry_date: string;
  gross_weight_grams: number;
  tare_grams: number;
  net_weight_grams: number;
  remaining_grams: number;
  cost_per_kg_minor: number;
  transport_cost_minor: number;
  total_cost_minor: number;
  payment_mode: ProducePaymentMode;
  settled_minor: number;
  balance_minor: number;
  settlement_status: ProduceSettlementStatus;
  freshness_status: ProduceFreshnessStatus;
  intake_journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProducePriceChangeRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  item_name: string;
  grade_code: string;
  effective_date: string;
  old_price_per_kg_minor: number;
  new_price_per_kg_minor: number;
  reason: string | null;
  sync_to_listing: number;
  changed_by: string | null;
  idempotency_key: string;
  created_at: string;
}

export interface ProduceWastageEventRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  batch_id: string | null;
  sku_id: string;
  item_name: string;
  reason_code: string;
  wastage_date: string;
  weight_grams: number;
  unit_cost_per_kg_minor: number;
  loss_value_minor: number;
  shrinkage_account_code: string;
  inventory_account_code: string;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  recorded_by: string | null;
  created_at: string;
}

export interface ProduceSupplierSettlementRecord {
  id: string;
  business_id: string;
  branch_id: string;
  settlement_no: string;
  supplier_id: string | null;
  farmer_or_farm_name: string;
  settlement_date: string;
  payment_method: 'cash' | 'mpesa' | 'bank';
  payment_reference: string | null;
  cash_account_code: string;
  payable_account_code: string;
  gross_amount_minor: number;
  deduction_minor: number;
  net_paid_minor: number;
  batch_ids_json: string;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export interface ProduceMarketComparisonRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string | null;
  market_price_id: string;
  product_name: string;
  market_name: string;
  county: string | null;
  unit: string;
  qty: number;
  our_price_per_kg_minor: number;
  market_price_minor: number;
  variance_bps: number;
  recorded_date: string;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export interface ScaleWeightReading {
  grams: number;
  kg: number;
  stable: boolean;
  unit: 'kg' | 'g' | 'lb';
  raw: string;
}

export interface ProduceFreshnessAlert {
  batch_id: string;
  batch_no: string;
  sku_id: string;
  item_name: string;
  grade_code: string;
  remaining_grams: number;
  harvest_date: string;
  expiry_date: string;
  days_remaining: number;
  freshness_status: ProduceFreshnessStatus;
  recommended_markdown_bps: number;
}

export interface ProduceBootstrapResponse {
  ok: boolean;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  policies: ProducePolicyRuleRecord[];
  grades: ProduceGradeRecord[];
  wastage_reasons: ProduceWastageReasonRecord[];
  variable_items: ProduceVariableItemRecord[];
  batches: ProduceSourcingBatchRecord[];
  freshness_alerts: ProduceFreshnessAlert[];
  price_changes: ProducePriceChangeRecord[];
  wastage_events: ProduceWastageEventRecord[];
  settlements: ProduceSupplierSettlementRecord[];
  market_comparisons: ProduceMarketComparisonRecord[];
}
