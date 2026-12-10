export type ApparelVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';
export type FashionCollectionStatus = 'PLANNED' | 'ACTIVE' | 'CLEARANCE' | 'ARCHIVED';
export type FashionMarkdownScope = 'SKU' | 'VARIANT' | 'COLLECTION' | 'CATEGORY';
export type FashionMarkdownType = 'PERCENT_BPS' | 'FIXED_PRICE_MINOR';
export type FashionMarkdownStatus = 'SCHEDULED' | 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
export type FashionCustomOrderStatus =
  | 'QUOTED'
  | 'DEPOSIT_PAID'
  | 'IN_PRODUCTION'
  | 'READY'
  | 'COMPLETED'
  | 'CANCELLED';
export type FashionRepairStatus =
  | 'INTAKE'
  | 'IN_PROGRESS'
  | 'QA_READY'
  | 'COMPLETED'
  | 'CANCELLED';
export type FashionReservationStatus = 'ACTIVE' | 'CONVERTED' | 'EXPIRED' | 'CANCELLED';
export type FashionAdjustmentStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'APPLIED';
export type FashionPaymentMethod = 'cash' | 'mpesa' | 'bank';

export type FashionPolicyRuleKey =
  | 'HIGH_VALUE_ADJUSTMENT_THRESHOLD_MINOR'
  | 'CUSTOM_ORDER_MIN_DEPOSIT_BPS'
  | 'RESERVATION_HOLD_DAYS'
  | 'REPAIR_TAX_RATE_BPS'
  | 'VALUATION_RENEWAL_ALERT_DAYS';

export interface FashionPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: FashionPolicyRuleKey;
  value_int: number;
  value_text?: string | null;
  unit: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: ApparelVerificationStatus;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FashionCollectionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  collection_code: string;
  name: string;
  style_tag?: string | null;
  season_name: string;
  year: number;
  launch_date?: string | null;
  end_date?: string | null;
  target_sell_through_bps: number;
  status: FashionCollectionStatus;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FashionMarkdownScheduleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_name: string;
  scope_type: FashionMarkdownScope;
  sku_id?: string | null;
  variant_id?: string | null;
  collection_id?: string | null;
  category_name?: string | null;
  markdown_type: FashionMarkdownType;
  discount_bps: number;
  promo_price_minor?: number | null;
  effective_from: string;
  effective_to?: string | null;
  status: FashionMarkdownStatus;
  applied_count: number;
  last_applied_at?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FashionJewellerySpecRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_id?: string | null;
  material_type: string;
  metal_type?: string | null;
  metal_purity_karat?: string | null;
  precious_metal_weight_grams: number;
  gemstone_type?: string | null;
  gemstone_carat: number;
  gemstone_cut_clarity?: string | null;
  hallmark_no?: string | null;
  certificate_no?: string | null;
  certificate_issuer?: string | null;
  certificate_doc_id?: string | null;
  certificate_r2_key?: string | null;
  is_high_value: boolean;
  appraised_value_minor: number;
  verification_status: ApparelVerificationStatus;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FashionCustomOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  order_no: string;
  customer_name: string;
  customer_phone?: string | null;
  garment_or_piece_type: string;
  sku_id?: string | null;
  collection_id?: string | null;
  measurements_json: string;
  design_specs?: string | null;
  fabric_or_metal_notes?: string | null;
  quoted_total_minor: number;
  deposit_paid_minor: number;
  balance_due_minor: number;
  payment_method: FashionPaymentMethod;
  due_date?: string | null;
  status: FashionCustomOrderStatus;
  deposit_journal_id?: string | null;
  completion_journal_id?: string | null;
  idempotency_key?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FashionRepairOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  repair_no: string;
  customer_name: string;
  customer_phone?: string | null;
  item_description: string;
  sku_id?: string | null;
  service_type: string;
  metal_weight_in_grams: number;
  metal_weight_out_grams: number;
  fault_or_work_notes?: string | null;
  parts_cost_minor: number;
  labour_charge_minor: number;
  tax_minor: number;
  total_charge_minor: number;
  deposit_minor: number;
  payment_method: FashionPaymentMethod;
  promised_date?: string | null;
  status: FashionRepairStatus;
  journal_id?: string | null;
  idempotency_key?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FashionReservationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  reservation_no: string;
  customer_name: string;
  customer_phone?: string | null;
  sku_id: string;
  variant_id?: string | null;
  item_name: string;
  qty: number;
  reserved_price_minor: number;
  deposit_minor: number;
  payment_method: FashionPaymentMethod;
  expires_at: string;
  status: FashionReservationStatus;
  notes?: string | null;
  journal_id?: string | null;
  idempotency_key?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FashionItemValuationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_id?: string | null;
  serial_or_cert_no?: string | null;
  valuation_date: string;
  appraiser_name?: string | null;
  appraised_value_minor: number;
  insured_value_minor: number;
  insurer_name?: string | null;
  policy_no?: string | null;
  policy_expiry_date?: string | null;
  valuation_doc_id?: string | null;
  r2_key?: string | null;
  verification_status: ApparelVerificationStatus;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FashionStockAdjustmentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  adjustment_no: string;
  sku_id: string;
  variant_id?: string | null;
  item_name: string;
  qty_delta: number;
  unit_value_minor: number;
  total_value_minor: number;
  reason_code: string;
  notes?: string | null;
  requires_approval: boolean;
  status: FashionAdjustmentStatus;
  requested_by: string;
  approved_by?: string | null;
  decided_at?: string | null;
  rejection_reason?: string | null;
  journal_id?: string | null;
  idempotency_key?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ExtendedVariantStockRow {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_code: string;
  barcode?: string | null;
  size?: string | null;
  colour?: string | null;
  style?: string | null;
  season?: string | null;
  collection_id?: string | null;
  price_override_minor?: number | null;
  cost_override_minor?: number | null;
  stock_qty: number;
  reserved_qty: number;
  reorder_level: number;
  active: boolean;
  updated_at?: string;
}

export interface SizeColourGridCellInput {
  size: string;
  colour: string;
  qty: number;
  barcode?: string | null;
  price_override_minor?: number | null;
  cost_override_minor?: number | null;
  reorder_level?: number;
}

export interface MultiLocationVariantSummary {
  sku_id: string;
  variant_code: string;
  size: string | null;
  colour: string | null;
  style: string | null;
  season: string | null;
  total_on_hand: number;
  total_reserved: number;
  total_available: number;
  branches: Array<{
    branch_id: string;
    variant_id: string;
    stock_qty: number;
    reserved_qty: number;
    available_qty: number;
    reorder_level: number;
    price_override_minor: number | null;
  }>;
}

export interface SellThroughBucket {
  key: string;
  label: string;
  sold_qty: number;
  on_hand_qty: number;
  reserved_qty: number;
  sell_through_bps: number;
  revenue_minor: number;
}

export interface ApparelSellThroughReport {
  as_of_date: string;
  total_sold_qty: number;
  total_on_hand_qty: number;
  total_reserved_qty: number;
  overall_sell_through_bps: number;
  total_revenue_minor: number;
  by_size: SellThroughBucket[];
  by_colour: SellThroughBucket[];
  by_collection: SellThroughBucket[];
  low_stock_variants: ExtendedVariantStockRow[];
}
