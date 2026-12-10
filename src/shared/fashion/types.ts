export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type FashionPolicyRuleKey =
  | 'HIGH_VALUE_THRESHOLD_MINOR'
  | 'CUSTOM_ORDER_MIN_DEPOSIT_BPS'
  | 'CUSTOM_ORDER_TAX_RATE_BPS'
  | 'REPAIR_TAX_RATE_BPS'
  | 'RESERVATION_HOLD_DAYS'
  | 'RESERVATION_MIN_DEPOSIT_BPS'
  | 'MARKDOWN_MAX_DISCOUNT_BPS'
  | 'INSURANCE_REVALUATION_INTERVAL_DAYS';

export interface FashionPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: FashionPolicyRuleKey;
  value_int: number;
  value_text: string | null;
  unit: string;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type FashionCollectionStatus = 'PLANNED' | 'ACTIVE' | 'MARKDOWN' | 'ARCHIVED';

export interface FashionCollectionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  collection_code: string;
  name: string;
  season: string;
  style_theme: string | null;
  launch_date: string;
  end_date: string | null;
  target_sell_through_bps: number;
  target_margin_bps: number;
  status: FashionCollectionStatus;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FashionSkuSpecRecord {
  business_id: string;
  sku_id: string;
  item_name: string;
  collection_id: string | null;
  style_name: string | null;
  season: string | null;
  material_primary: string | null;
  material_composition: string | null;
  gemstone_type: string | null;
  gemstone_carat: number | null;
  gemstone_clarity: string | null;
  gemstone_cut: string | null;
  precious_metal_type: string | null;
  metal_purity: string | null;
  metal_weight_grams: number | null;
  hallmark_ref: string | null;
  country_of_origin: string | null;
  care_instructions: string | null;
  is_high_value: boolean;
  declared_value_minor: number;
  requires_certificate: boolean;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FashionVariantSummaryRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_code: string;
  barcode: string | null;
  size: string | null;
  colour: string | null;
  style: string | null;
  season: string | null;
  price_override_minor: number | null;
  cost_override_minor: number | null;
  stock_qty: number;
  reorder_level: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface FashionVariantLocationStockRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  location_label: string;
  sku_id: string;
  variant_id: string;
  variant_code: string;
  qty_on_hand: number;
  qty_reserved: number;
  reorder_level: number;
  bin_rack: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FashionLocationTransferRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_id: string;
  variant_code: string;
  from_branch_id: string;
  from_warehouse_id: string;
  to_branch_id: string;
  to_warehouse_id: string;
  qty: number;
  transfer_date: string;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export type FashionMarkdownScopeType = 'COLLECTION' | 'SKU' | 'VARIANT';
export type FashionMarkdownStatus = 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED';

export interface FashionMarkdownScheduleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  title: string;
  scope_type: FashionMarkdownScopeType;
  collection_id: string | null;
  sku_id: string | null;
  variant_id: string | null;
  markdown_price_minor: number | null;
  discount_bps: number;
  effective_from: string;
  effective_to: string | null;
  status: FashionMarkdownStatus;
  reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FashionVariantSaleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  item_name: string;
  variant_id: string;
  variant_code: string;
  collection_id: string | null;
  size: string | null;
  colour: string | null;
  style: string | null;
  season: string | null;
  qty_sold: number;
  unit_price_minor: number;
  discount_minor: number;
  net_minor: number;
  cogs_minor: number;
  sale_date: string;
  sale_id: string | null;
  receipt_no: string | null;
  channel: string;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export type FashionCertType =
  | 'GIA_GEMSTONE'
  | 'HALLMARK_ASSAY'
  | 'BRAND_AUTHENTICITY'
  | 'CITES_ORIGIN'
  | 'APPRAISAL_CERT'
  | 'CUSTOM';

export type FashionCertVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION' | 'EXPIRED';

export interface FashionCertificateRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_id: string | null;
  serial_unit_id: string | null;
  item_name: string;
  cert_type: FashionCertType;
  certificate_no: string;
  issuer_name: string;
  issued_date: string;
  expiry_date: string | null;
  document_id: string | null;
  r2_key: string | null;
  storage_backend: string;
  filename: string | null;
  verification_status: FashionCertVerificationStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type FashionCustomOrderCategory =
  | 'BESPOKE_TAILORING'
  | 'CUSTOM_JEWELLERY'
  | 'CUSTOM_FOOTWEAR'
  | 'ALTERATION_PACKAGE';

export type FashionCustomOrderStatus =
  | 'MEASURING'
  | 'IN_PRODUCTION'
  | 'FITTING_READY'
  | 'COMPLETED'
  | 'CANCELLED';

export interface FashionCustomOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  legal_entity_id: string | null;
  order_no: string;
  sku_id: string | null;
  item_name: string;
  collection_id: string | null;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  order_category: FashionCustomOrderCategory;
  measurements_json: string;
  material_specs: string | null;
  gemstone_specs: string | null;
  due_date: string;
  order_date: string;
  total_price_minor: number;
  tax_rate_bps: number;
  tax_minor: number;
  deposit_minor: number;
  balance_minor: number;
  payment_method: string;
  status: FashionCustomOrderStatus;
  deposit_journal_id: string | null;
  settlement_journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type FashionRepairType =
  | 'TAILORING_ALTERATION'
  | 'RING_RESIZING'
  | 'STONE_SETTING'
  | 'CLASP_POLISH'
  | 'SHOE_COBBLER'
  | 'WATCH_SERVICE';

export type FashionRepairStatus =
  | 'INTAKE'
  | 'IN_PROGRESS'
  | 'READY_FOR_PICKUP'
  | 'COMPLETED'
  | 'CANCELLED';

export interface FashionRepairRecord {
  id: string;
  business_id: string;
  branch_id: string;
  legal_entity_id: string | null;
  ticket_no: string;
  sku_id: string | null;
  item_name: string;
  repair_type: FashionRepairType;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  work_description: string;
  technician_name: string | null;
  received_date: string;
  promised_date: string;
  completed_date: string | null;
  parts_cost_minor: number;
  parts_charge_minor: number;
  labour_charge_minor: number;
  tax_rate_bps: number;
  tax_minor: number;
  total_charge_minor: number;
  deposit_minor: number;
  payment_method: string;
  status: FashionRepairStatus;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type FashionReservationStatus =
  | 'ACTIVE'
  | 'CONVERTED'
  | 'RELEASED'
  | 'EXPIRED'
  | 'FORFEITED';

export interface FashionReservationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  legal_entity_id: string | null;
  reservation_no: string;
  sku_id: string;
  variant_id: string;
  variant_code: string;
  item_name: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  qty: number;
  unit_price_minor: number;
  total_value_minor: number;
  deposit_minor: number;
  payment_method: string;
  hold_until: string;
  reserved_date: string;
  status: FashionReservationStatus;
  deposit_journal_id: string | null;
  settlement_journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type FashionValuationStatus = 'ACTIVE' | 'DUE_REVALUATION' | 'EXPIRED' | 'CLAIMED';

export interface FashionValuationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_id: string | null;
  serial_unit_id: string | null;
  item_name: string;
  appraiser_name: string;
  valuation_date: string;
  next_revaluation_date: string | null;
  appraised_value_minor: number;
  replacement_value_minor: number;
  insurer_name: string | null;
  policy_no: string | null;
  insured_value_minor: number;
  premium_minor: number;
  coverage_start_date: string | null;
  coverage_end_date: string | null;
  certificate_id: string | null;
  document_id: string | null;
  status: FashionValuationStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type FashionHvReasonCode =
  | 'SHRINKAGE'
  | 'DAMAGE'
  | 'APPRAISAL_RECOUNT'
  | 'THEFT_LOSS'
  | 'FOUND_STOCK'
  | 'CORRECTION';

export type FashionHvAdjustmentStatus = 'PENDING_APPROVAL' | 'APPLIED' | 'REJECTED';

export interface FashionHighValueAdjustmentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  legal_entity_id: string | null;
  sku_id: string;
  variant_id: string | null;
  variant_code: string | null;
  item_name: string;
  qty_delta: number;
  unit_value_minor: number;
  total_value_minor: number;
  reason_code: FashionHvReasonCode;
  reason_note: string;
  adjustment_date: string;
  requires_approval: boolean;
  approval_id: string | null;
  status: FashionHvAdjustmentStatus;
  journal_id: string | null;
  applied_by: string | null;
  applied_at: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CollectionSellThroughRow {
  collection_id: string;
  collection_code: string;
  name: string;
  season: string;
  style_theme: string | null;
  status: FashionCollectionStatus;
  units_on_hand: number;
  units_reserved: number;
  units_sold: number;
  sell_through_bps: number;
  target_sell_through_bps: number;
  net_revenue_minor: number;
  cogs_minor: number;
  gross_margin_bps: number;
}

export interface SizeColourSalesRow {
  size: string;
  colour: string;
  variant_count: number;
  units_on_hand: number;
  units_sold: number;
  sell_through_bps: number;
  net_revenue_minor: number;
}

export interface SizeCurveRow {
  size: string;
  units_on_hand: number;
  units_sold: number;
  sales_share_bps: number;
  sell_through_bps: number;
}

export interface MultiLocationStockSummaryRow {
  branch_id: string;
  warehouse_id: string;
  location_label: string;
  variant_count: number;
  total_on_hand: number;
  total_reserved: number;
  total_available: number;
}

export interface FashionReportsSummary {
  as_of_date: string;
  summary: {
    collections_count: number;
    variants_count: number;
    total_units_on_hand: number;
    total_units_sold: number;
    overall_sell_through_bps: number;
    active_markdowns_count: number;
    custom_orders_open: number;
    custom_order_deposits_minor: number;
    repairs_open: number;
    active_reservations_count: number;
    total_appraised_minor: number;
    total_insured_minor: number;
    due_revaluations_count: number;
    pending_hv_approvals: number;
    certificates_count: number;
  };
  sell_through_by_collection: CollectionSellThroughRow[];
  size_colour_sales: SizeColourSalesRow[];
  size_curve: SizeCurveRow[];
  multi_location: MultiLocationStockSummaryRow[];
}

export interface FashionBootstrapResponse {
  ok?: boolean;
  rules: FashionPolicyRuleRecord[];
  collections: FashionCollectionRecord[];
  skuSpecs: FashionSkuSpecRecord[];
  variants: FashionVariantSummaryRecord[];
  locationStocks: FashionVariantLocationStockRecord[];
  transfers: FashionLocationTransferRecord[];
  markdowns: FashionMarkdownScheduleRecord[];
  variantSales: FashionVariantSaleRecord[];
  certificates: FashionCertificateRecord[];
  customOrders: FashionCustomOrderRecord[];
  repairs: FashionRepairRecord[];
  reservations: FashionReservationRecord[];
  valuations: FashionValuationRecord[];
  highValueAdjustments: FashionHighValueAdjustmentRecord[];
  reports: FashionReportsSummary;
}
