export type HardwareVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type HardwareDimensionType = 'UNIT' | 'LENGTH' | 'AREA' | 'VOLUME' | 'WEIGHT';

export type HardwareRuleKey =
  | 'DEFAULT_WASTAGE_BPS'
  | 'TIMBER_CUTTING_WASTAGE_BPS'
  | 'STEEL_CUTTING_WASTAGE_BPS'
  | 'KERF_WIDTH_MM'
  | 'MIN_REUSABLE_OFFCUT_MM'
  | 'MIN_REUSABLE_OFFCUT_SQCM'
  | 'RESERVATION_EXPIRY_DAYS'
  | 'DEFAULT_RETENTION_BPS'
  | 'DEFAULT_CONTRACTOR_TERMS_DAYS'
  | 'DEFAULT_TAX_CODE';

export interface HardwarePolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: HardwareRuleKey;
  value_int: number;
  value_text?: string | null;
  unit: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: HardwareVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HardwareTaxRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  tax_code: string;
  label: string;
  rate_bps: number;
  tax_inclusive: number;
  output_account_code: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: HardwareVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HardwareDimensionalItemRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  sku_code?: string | null;
  item_name: string;
  category: string;
  dimension_type: HardwareDimensionType;
  pricing_unit: string;
  base_unit: string;
  unit_price_minor: number;
  unit_cost_minor: number;
  standard_length_mm: number;
  standard_width_mm: number;
  standard_thickness_mm: number;
  bag_weight_g: number;
  density_kg_per_m3_x1000: number;
  cuttable: number;
  min_reusable_offcut_mm: number;
  min_reusable_offcut_sqcm: number;
  default_wastage_bps: number;
  tax_code: string;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type StockPieceStatus = 'AVAILABLE' | 'RESERVED' | 'CONSUMED' | 'SCRAPPED';
export type CuttingDimensionMode = '1D_LENGTH' | '2D_SHEET';

export interface HardwareStockPieceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  item_name: string;
  piece_code: string;
  dimension_mode: CuttingDimensionMode;
  original_length_mm: number;
  original_width_mm: number;
  remaining_length_mm: number;
  remaining_width_mm: number;
  remaining_area_sqcm: number;
  unit_cost_minor: number;
  remaining_value_minor: number;
  is_offcut: number;
  parent_piece_id?: string | null;
  reserved_project_id?: string | null;
  location_bin?: string | null;
  status: StockPieceStatus;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HardwareCuttingJobRecord {
  id: string;
  business_id: string;
  branch_id: string;
  job_no: string;
  sku_id: string;
  item_name: string;
  project_id?: string | null;
  quotation_id?: string | null;
  dimension_mode: CuttingDimensionMode;
  kerf_mm: number;
  total_cuts_count: number;
  total_cut_value_minor: number;
  offcuts_created_count: number;
  offcut_recovered_minor: number;
  wastage_value_minor: number;
  wastage_pct_bps: number;
  journal_id?: string | null;
  status: 'PLANNED' | 'COMPLETED' | 'CANCELLED';
  notes?: string | null;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
}

export interface HardwareCuttingAllocationRecord {
  id: string;
  business_id: string;
  cutting_job_id: string;
  source_piece_id: string;
  source_piece_code: string;
  was_existing_offcut: number;
  cut_length_mm: number;
  cut_width_mm: number;
  cut_qty: number;
  kerf_loss_mm: number;
  remnant_piece_id?: string | null;
  remnant_length_mm: number;
  remnant_area_sqcm: number;
  remnant_value_minor: number;
  scrap_value_minor: number;
  cut_cost_minor: number;
  created_at: string;
}

export interface HardwareContractorRecord {
  id: string;
  business_id: string;
  branch_id: string;
  ar_customer_id?: string | null;
  contractor_code: string;
  company_name: string;
  contact_name?: string | null;
  phone?: string | null;
  email?: string | null;
  kra_pin?: string | null;
  nca_reg_no?: string | null;
  credit_limit_minor: number;
  credit_used_minor: number;
  payment_terms_days: number;
  credit_enforced: number;
  project_tags_json: string;
  status: 'ACTIVE' | 'ON_HOLD' | 'BLOCKED';
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HardwareBoqRecord {
  id: string;
  business_id: string;
  branch_id: string;
  boq_no: string;
  project_id?: string | null;
  project_name: string;
  contractor_id?: string | null;
  contractor_name?: string | null;
  site_location?: string | null;
  project_tags_json: string;
  status: 'DRAFT' | 'APPROVED' | 'QUOTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  estimated_material_cost_minor: number;
  estimated_wastage_minor: number;
  estimated_sell_total_minor: number;
  actual_material_cost_minor: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  lines?: HardwareBoqLineRecord[];
}

export interface HardwareBoqLineRecord {
  id: string;
  business_id: string;
  boq_id: string;
  line_no: number;
  section_name: string;
  sku_id?: string | null;
  item_name: string;
  dimension_type: HardwareDimensionType;
  unit: string;
  net_qty_milli: number;
  wastage_bps: number;
  gross_qty_milli: number;
  unit_cost_minor: number;
  unit_price_minor: number;
  estimated_cost_minor: number;
  estimated_wastage_minor: number;
  estimated_total_minor: number;
  issued_qty_milli: number;
  actual_cost_minor: number;
  preferred_supplier_id?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface HardwareQuotationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  quote_no: string;
  project_id?: string | null;
  project_name?: string | null;
  boq_id?: string | null;
  contractor_id?: string | null;
  contractor_name?: string | null;
  project_tags_json: string;
  quote_date: string;
  valid_until: string;
  tax_code: string;
  tax_rate_bps: number;
  tax_inclusive: number;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  stock_reserved: number;
  reservation_expires_at?: string | null;
  converted_invoice_id?: string | null;
  status: 'DRAFT' | 'SENT' | 'RESERVED' | 'APPROVED' | 'CONVERTED' | 'EXPIRED' | 'CANCELLED';
  notes?: string | null;
  created_at: string;
  updated_at: string;
  lines?: HardwareQuotationLineRecord[];
}

export interface HardwareQuotationLineRecord {
  id: string;
  business_id: string;
  quotation_id: string;
  line_no: number;
  sku_id?: string | null;
  item_name: string;
  dimension_type: HardwareDimensionType;
  unit: string;
  qty_milli: number;
  base_qty_milli: number;
  unit_price_minor: number;
  unit_cost_minor: number;
  wastage_bps: number;
  line_subtotal_minor: number;
  line_tax_minor: number;
  line_total_minor: number;
  reserved_qty_milli: number;
  created_at: string;
}

export interface HardwareStockReservationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  quotation_id: string;
  project_id?: string | null;
  sku_id: string;
  item_name: string;
  qty_reserved_milli: number;
  status: 'ACTIVE' | 'CONSUMED' | 'RELEASED' | 'EXPIRED';
  expires_at: string;
  released_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HardwareDeliveryRecord {
  id: string;
  business_id: string;
  branch_id: string;
  delivery_no: string;
  project_id?: string | null;
  project_name?: string | null;
  contractor_id?: string | null;
  contractor_name?: string | null;
  quotation_id?: string | null;
  invoice_id?: string | null;
  scheduled_date: string;
  time_window: 'MORNING' | 'AFTERNOON' | 'FULL_DAY' | 'EXPRESS';
  site_address: string;
  site_contact_name?: string | null;
  site_contact_phone?: string | null;
  vehicle_reg?: string | null;
  driver_name?: string | null;
  driver_phone?: string | null;
  delivery_fee_minor: number;
  delivery_cost_minor: number;
  items_json: string;
  status: 'SCHEDULED' | 'LOADING' | 'IN_TRANSIT' | 'DELIVERED' | 'PARTIAL' | 'CANCELLED';
  dispatched_at?: string | null;
  delivered_at?: string | null;
  signed_by?: string | null;
  journal_id?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HardwareSupplierQuoteRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id?: string | null;
  item_name: string;
  dimension_type: HardwareDimensionType;
  base_unit: string;
  supplier_id?: string | null;
  supplier_name: string;
  supplier_phone?: string | null;
  quoted_unit: string;
  quoted_price_minor: number;
  conversion_to_base_milli: number;
  normalized_base_price_minor: number;
  min_order_qty_milli: number;
  lead_time_days: number;
  delivery_included: number;
  valid_from: string;
  valid_until?: string | null;
  is_preferred: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HardwareProjectInvoiceRecord {
  id: string;
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  invoice_no: string;
  invoice_date: string;
  due_date: string;
  billing_kind: 'DIRECT' | 'PROGRESS_CLAIM' | 'QUOTATION_CONVERSION' | 'FINAL_ACCOUNT';
  project_id?: string | null;
  project_name?: string | null;
  contractor_id?: string | null;
  contractor_name?: string | null;
  quotation_id?: string | null;
  boq_id?: string | null;
  project_tags_json: string;
  payment_method: 'credit' | 'cash' | 'mpesa' | 'bank';
  progress_pct_bps: number;
  retention_bps: number;
  retention_minor: number;
  tax_code: string;
  tax_rate_bps: number;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  net_receivable_minor: number;
  paid_minor: number;
  balance_minor: number;
  material_cost_minor: number;
  status: 'OPEN' | 'PARTIAL' | 'PAID' | 'VOID';
  journal_id?: string | null;
  cogs_journal_id?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HardwareProgressClaimRecord {
  id: string;
  business_id: string;
  branch_id: string;
  claim_no: string;
  project_id: string;
  project_name: string;
  contractor_id?: string | null;
  contractor_name?: string | null;
  boq_id?: string | null;
  milestone_title: string;
  claim_date: string;
  contract_value_minor: number;
  previous_cumulative_bps: number;
  cumulative_pct_bps: number;
  gross_cumulative_minor: number;
  previous_billed_minor: number;
  current_claim_minor: number;
  retention_bps: number;
  retention_minor: number;
  tax_code: string;
  tax_rate_bps: number;
  tax_minor: number;
  net_payable_minor: number;
  invoice_id?: string | null;
  journal_id?: string | null;
  status: 'DRAFT' | 'CERTIFIED' | 'INVOICED' | 'PAID';
  notes?: string | null;
  created_at: string;
}

export interface HardwareProjectMaterialIssueRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  project_id: string;
  boq_id?: string | null;
  boq_line_id?: string | null;
  sku_id?: string | null;
  item_name: string;
  unit: string;
  qty_milli: number;
  unit_cost_minor: number;
  total_cost_minor: number;
  issue_date: string;
  delivery_id?: string | null;
  journal_id?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface HardwareProjectProfitabilityRow {
  project_id: string;
  project_name: string;
  contractor_name?: string | null;
  project_tags: string[];
  boq_estimated_cost_minor: number;
  boq_wastage_allowance_minor: number;
  actual_material_issued_minor: number;
  cutting_wastage_minor: number;
  offcut_recovered_minor: number;
  delivery_cost_minor: number;
  total_material_and_direct_cost_minor: number;
  quoted_total_minor: number;
  invoiced_subtotal_minor: number;
  invoiced_tax_minor: number;
  invoiced_total_minor: number;
  retention_held_minor: number;
  collected_minor: number;
  outstanding_minor: number;
  gross_profit_minor: number;
  gross_margin_bps: number;
  material_variance_minor: number;
  progress_pct_bps: number;
}

export interface HardwareSupplierComparisonGroup {
  key: string;
  sku_id?: string | null;
  item_name: string;
  dimension_type: HardwareDimensionType;
  base_unit: string;
  best_quote_id: string;
  best_supplier_name: string;
  best_normalized_price_minor: number;
  highest_normalized_price_minor: number;
  potential_savings_minor: number;
  quotes: Array<
    HardwareSupplierQuoteRecord & {
      rank: number;
      savings_vs_highest_minor: number;
      premium_vs_best_bps: number;
    }
  >;
}

export interface HardwareBootstrapResponse {
  ok: boolean;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  policy_rules: HardwarePolicyRuleRecord[];
  tax_rules: HardwareTaxRuleRecord[];
  dimensional_items: HardwareDimensionalItemRecord[];
  stock_pieces: HardwareStockPieceRecord[];
  cutting_jobs: HardwareCuttingJobRecord[];
  contractors: HardwareContractorRecord[];
  boqs: HardwareBoqRecord[];
  quotations: HardwareQuotationRecord[];
  reservations: HardwareStockReservationRecord[];
  deliveries: HardwareDeliveryRecord[];
  supplier_quotes: HardwareSupplierQuoteRecord[];
  supplier_comparisons: HardwareSupplierComparisonGroup[];
  invoices: HardwareProjectInvoiceRecord[];
  progress_claims: HardwareProgressClaimRecord[];
  material_issues: HardwareProjectMaterialIssueRecord[];
  project_profitability: HardwareProjectProfitabilityRow[];
  summary: {
    active_contractors: number;
    open_contractor_ar_minor: number;
    active_quotes_count: number;
    reserved_stock_items_count: number;
    scheduled_deliveries_count: number;
    reusable_offcuts_count: number;
    reusable_offcuts_value_minor: number;
    total_project_invoiced_minor: number;
    total_project_material_cost_minor: number;
    total_project_gross_profit_minor: number;
  };
}
