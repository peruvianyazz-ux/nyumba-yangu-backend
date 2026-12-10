export type HlkfPaymentMethod = 'cash' | 'mpesa' | 'bank' | 'credit';

export type HlkfPolicyRuleKey =
  | 'CUSTOM_ORDER_MIN_DEPOSIT_BPS'
  | 'OFFCUT_MIN_REUSABLE_CM'
  | 'CURTAIN_HEM_ALLOWANCE_CM'
  | 'BREAKAGE_APPROVAL_THRESHOLD_MINOR'
  | 'FURNITURE_WARRANTY_DEFAULT_MONTHS'
  | 'FURNITURE_WARRANTY_RESERVE_BPS'
  | 'MANUFACTURING_VARIANCE_ALERT_BPS'
  | 'CUSTOM_ORDER_TAX_RATE_BPS';

export interface HlkfPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: HlkfPolicyRuleKey;
  value_int: number;
  unit: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type FabricRollSellMode = 'ROLL' | 'METRE' | 'BOTH';
export type FabricRollStatus = 'ACTIVE' | 'OFFCUT' | 'DEPLETED';

export interface LinenFabricRollRecord {
  id: string;
  business_id: string;
  branch_id: string;
  roll_code: string;
  sku_id?: string | null;
  item_name: string;
  fabric_type: string;
  colour_pattern?: string | null;
  sell_mode: FabricRollSellMode;
  width_cm: number;
  initial_length_cm: number;
  remaining_length_cm: number;
  cost_per_metre_minor: number;
  sell_price_per_metre_minor: number;
  sell_price_per_roll_minor: number;
  parent_roll_id?: string | null;
  bin_location?: string | null;
  status: FabricRollStatus;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LinenCutLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  roll_id: string;
  roll_code: string;
  custom_order_id?: string | null;
  customer_name?: string | null;
  cut_length_cm: number;
  scrap_cm: number;
  offcut_generated_cm: number;
  offcut_roll_id?: string | null;
  yield_bps: number;
  sale_revenue_minor: number;
  material_cost_minor: number;
  scrap_loss_minor: number;
  journal_id?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface LinenBeddingSetRecord {
  id: string;
  business_id: string;
  branch_id: string;
  set_code: string;
  sku_id?: string | null;
  name: string;
  bed_size: string;
  dimensions_label?: string | null;
  material: string;
  thread_count: number;
  gsm: number;
  pieces_count: number;
  pieces_breakdown: string;
  stock_qty: number;
  cost_minor: number;
  sell_price_minor: number;
  active: boolean;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type LinenCustomOrderCategory = 'CURTAINS' | 'BEDDING' | 'UPHOLSTERY_COVER' | 'OTHER';
export type LinenCustomOrderStatus =
  | 'QUOTED'
  | 'DEPOSIT_PAID'
  | 'CUTTING'
  | 'SEWING'
  | 'READY'
  | 'COMPLETED'
  | 'CANCELLED';

export interface LinenCustomOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  order_no: string;
  order_category: LinenCustomOrderCategory;
  customer_name: string;
  customer_phone?: string | null;
  roll_id?: string | null;
  sku_id?: string | null;
  fabric_name?: string | null;
  measurements_json: Record<string, string | number>;
  width_cm: number;
  drop_cm: number;
  fullness_ratio_bps: number;
  pleat_style?: string | null;
  hem_allowance_cm: number;
  panels_count: number;
  required_metres_milli: number;
  estimated_yield_bps: number;
  quoted_total_minor: number;
  tax_minor: number;
  deposit_paid_minor: number;
  balance_due_minor: number;
  actual_material_cost_minor: number;
  actual_labour_cost_minor: number;
  actual_scrap_cost_minor: number;
  payment_method: HlkfPaymentMethod;
  due_date?: string | null;
  status: LinenCustomOrderStatus;
  deposit_journal_id?: string | null;
  completion_journal_id?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface KitchenSetComponentRecord {
  id: string;
  set_id: string;
  business_id: string;
  line_no: number;
  component_sku_id: string;
  component_sku_code?: string | null;
  component_name: string;
  qty_per_set: number;
  unit: string;
  unit_cost_minor: number;
  loose_sell_price_minor: number;
  is_breakable: boolean;
  notes?: string | null;
  created_at: string;
}

export interface KitchenSetDefinitionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  set_code: string;
  set_sku_id?: string | null;
  name: string;
  category_tag: string;
  material?: string | null;
  heat_compatibility?: string | null;
  set_sell_price_minor: number;
  total_component_cost_minor: number;
  total_loose_retail_minor: number;
  allow_loose_sale: boolean;
  assembled_stock_qty: number;
  active: boolean;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  components: KitchenSetComponentRecord[];
  // Computed fields enriched by shared engine
  buildable_sets?: number;
  total_effective_sets?: number;
  bottleneck_component?: string | null;
  set_margin_minor?: number;
  set_margin_bps?: number;
  bundle_savings_minor?: number;
}

export type KitchenBreakageReason =
  | 'TRANSIT_DAMAGE'
  | 'SHOWROOM_HANDLING'
  | 'CUSTOMER_RETURN_DEFECT'
  | 'SUPPLIER_DEFECT';

export type KitchenBreakageResolution =
  | 'WRITE_OFF'
  | 'STOCK_REPLACEMENT'
  | 'SUPPLIER_CLAIM';

export interface KitchenBreakageLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  log_no: string;
  set_id?: string | null;
  component_sku_id: string;
  item_name: string;
  qty_broken: number;
  reason: KitchenBreakageReason;
  resolution_action: KitchenBreakageResolution;
  replacement_sku_id?: string | null;
  replacement_qty: number;
  unit_cost_minor: number;
  total_cost_minor: number;
  requires_manager_review: boolean;
  incident_date: string;
  reported_by?: string | null;
  journal_id?: string | null;
  notes?: string | null;
  created_at: string;
}

export type FurnitureStage =
  | 'DESIGN_QUOTE'
  | 'DEPOSIT_PAID'
  | 'TIMBER_CUTTING'
  | 'JOINERY_FRAME'
  | 'SANDING_FINISHING'
  | 'UPHOLSTERY'
  | 'QC_INSPECTION'
  | 'DELIVERY_SCHEDULED'
  | 'INSTALLED_COMPLETED'
  | 'CANCELLED';

export type FurnitureWarrantyStatus = 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'CLAIMED';

export interface FurnitureCustomOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  order_no: string;
  customer_id?: string | null;
  customer_name: string;
  customer_phone?: string | null;
  piece_name: string;
  piece_category: string;
  finished_sku_id?: string | null;
  bom_id?: string | null;
  production_order_id?: string | null;
  project_id?: string | null;
  dimensions_label?: string | null;
  primary_material: string;
  finish_option: string;
  upholstery_option?: string | null;
  upholstery_colour?: string | null;
  custom_specs_json: Record<string, string | number | boolean>;
  qty: number;
  quoted_price_minor: number;
  installation_fee_minor: number;
  tax_minor: number;
  deposit_paid_minor: number;
  balance_due_minor: number;
  payment_method: HlkfPaymentMethod;
  stage: FurnitureStage;
  std_cost_minor: number;
  actual_material_minor: number;
  actual_labour_minor: number;
  actual_overhead_minor: number;
  total_variance_minor: number;
  due_date?: string | null;
  scheduled_delivery_date?: string | null;
  delivery_time_slot?: string | null;
  delivery_address?: string | null;
  installer_crew_name?: string | null;
  installer_phone?: string | null;
  vehicle_reg?: string | null;
  installation_required: boolean;
  installed_at?: string | null;
  pod_signed_by?: string | null;
  delivery_notes?: string | null;
  warranty_months: number;
  warranty_start_date?: string | null;
  warranty_end_date?: string | null;
  warranty_terms?: string | null;
  warranty_status: FurnitureWarrantyStatus;
  warranty_registration_id?: string | null;
  deposit_journal_id?: string | null;
  completion_journal_id?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FurnitureStageLogRecord {
  id: string;
  furniture_order_id: string;
  business_id: string;
  branch_id: string;
  from_stage?: string | null;
  to_stage: string;
  work_date: string;
  assigned_staff?: string | null;
  hours_milli: number;
  labour_cost_minor: number;
  material_cost_minor: number;
  overhead_cost_minor: number;
  notes?: string | null;
  journal_id?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface CustomOrderProfitabilityRow {
  id: string;
  order_no: string;
  domain: 'HOME_LINEN' | 'FURNITURE';
  customer_name: string;
  item_label: string;
  status_or_stage: string;
  quoted_revenue_minor: number;
  deposit_paid_minor: number;
  actual_material_minor: number;
  actual_labour_minor: number;
  actual_overhead_minor: number;
  scrap_cost_minor: number;
  total_actual_cost_minor: number;
  gross_profit_minor: number;
  margin_bps: number;
}

export interface ManufacturingVarianceReportRow {
  furniture_order_id: string;
  order_no: string;
  piece_name: string;
  customer_name: string;
  production_order_id: string;
  production_order_no?: string | null;
  stage: FurnitureStage;
  std_cost_minor: number;
  actual_cost_minor: number;
  material_price_var_minor: number;
  material_usage_var_minor: number;
  labour_rate_var_minor: number;
  labour_efficiency_var_minor: number;
  overhead_var_minor: number;
  total_variance_minor: number;
  variance_bps: number;
  is_unfavourable: boolean;
  exceeds_alert_threshold: boolean;
}

export interface HomeKitchenFurnitureReport {
  as_of_date: string;
  variance_alert_threshold_bps: number;
  custom_order_profitability: {
    rows: CustomOrderProfitabilityRow[];
    order_count: number;
    total_revenue_minor: number;
    total_deposits_minor: number;
    total_cost_minor: number;
    total_profit_minor: number;
    avg_margin_bps: number;
  };
  manufacturing_variances: {
    rows: ManufacturingVarianceReportRow[];
    order_count: number;
    total_std_cost_minor: number;
    total_actual_cost_minor: number;
    total_material_var_minor: number;
    total_labour_var_minor: number;
    total_overhead_var_minor: number;
    total_variance_minor: number;
    alert_count: number;
  };
  linen_yield_summary: {
    active_rolls_count: number;
    usable_offcuts_count: number;
    total_remaining_cm: number;
    total_cut_cm: number;
    total_scrap_cm: number;
    avg_yield_bps: number;
    total_scrap_loss_minor: number;
  };
  kitchen_sets_summary: {
    sets_count: number;
    total_buildable_sets: number;
    total_effective_sets: number;
    low_component_sets_count: number;
    breakage_incidents_count: number;
    total_breakage_loss_minor: number;
  };
}
