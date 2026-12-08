export type FoodVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type FoodPolicyRuleKey =
  | 'DEFAULT_TAX_CODE'
  | 'SERVICE_CHARGE_BPS'
  | 'PACKAGING_FEE_MINOR'
  | 'DELIVERY_FEE_DEFAULT_MINOR'
  | 'TARGET_FOOD_COST_BPS'
  | 'SHRINKAGE_ACCOUNT_CODE'
  | 'POPULARITY_BENCHMARK_BPS';

export type FoodOrderChannel = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
export type FoodTabStatus = 'OPEN' | 'PARTIAL_PAID' | 'SETTLED' | 'VOIDED';
export type FoodKdsStatus = 'NEW' | 'IN_PREP' | 'READY' | 'SERVED' | 'CANCELLED';
export type FoodTableStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'BILL_OPEN' | 'CLEANING';
export type FoodReservationStatus =
  | 'BOOKED'
  | 'CONFIRMED'
  | 'SEATED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';
export type FoodPaymentMethod = 'cash' | 'mpesa' | 'bank' | 'credit';
export type FoodShiftStatus = 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'ABSENT';
export type FoodStaffRoleStation =
  | 'CHEF'
  | 'SOUS_CHEF'
  | 'BARISTA'
  | 'WAITER'
  | 'CASHIER'
  | 'RIDER';
export type FoodWastageReasonCode =
  | 'SPOILAGE'
  | 'BURNT_PREP'
  | 'CUSTOMER_RETURN'
  | 'DROPPED'
  | 'EXPIRED';
export type FoodDayPart = 'ALL_DAY' | 'BREAKFAST' | 'LUNCH' | 'DINNER';
export type MenuEngineeringQuadrant = 'STAR' | 'PLOWHORSE' | 'PUZZLE' | 'DOG';

export interface FoodPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: FoodPolicyRuleKey;
  value_int: number;
  value_text?: string | null;
  unit: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: FoodVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FoodTaxRuleRecord {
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
  verification_status: FoodVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FoodRecipeIngredientInput {
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  unit?: string;
  qty_per_batch_milli: number;
  waste_scrap_bps?: number;
  std_unit_cost_minor: number;
  is_optional?: boolean | number;
  notes?: string | null;
}

export interface FoodRecipeIngredientRecord extends FoodRecipeIngredientInput {
  id: string;
  business_id: string;
  recipe_id: string;
  line_no: number;
  unit: string;
  waste_scrap_bps: number;
  is_optional: number;
  created_at: string;
}

export interface FoodRecipeRecord {
  id: string;
  business_id: string;
  branch_id: string;
  bom_id: string;
  dish_sku_id: string;
  dish_code: string;
  dish_name: string;
  category: string;
  station: string;
  yield_qty: number;
  yield_unit: string;
  prep_time_mins: number;
  menu_price_minor: number;
  tax_code: string;
  std_ingredient_cost_minor: number;
  std_labour_minor: number;
  std_overhead_minor: number;
  std_total_cost_minor: number;
  unit_cost_minor: number;
  food_cost_bps: number;
  margin_minor: number;
  is_available: number;
  active: number;
  verification_status: FoodVerificationStatus;
  notes?: string | null;
  created_by?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  ingredients?: FoodRecipeIngredientRecord[];
}

export interface FoodModifierRecord {
  id: string;
  business_id: string;
  branch_id: string;
  recipe_id?: string | null;
  group_name: string;
  modifier_name: string;
  price_delta_minor: number;
  material_sku_id?: string | null;
  material_sku_code?: string | null;
  material_sku_name?: string | null;
  qty_milli: number;
  unit: string;
  std_unit_cost_minor: number;
  active: number;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FoodComboItemRecord {
  id: string;
  business_id: string;
  combo_id: string;
  recipe_id: string;
  dish_name: string;
  qty: number;
  created_at: string;
}

export interface FoodComboRecord {
  id: string;
  business_id: string;
  branch_id: string;
  combo_code: string;
  name: string;
  combo_sku_id: string;
  combo_price_minor: number;
  tax_code: string;
  std_cost_minor: number;
  food_cost_bps: number;
  active: number;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  items?: FoodComboItemRecord[];
}

export interface FoodTableRecord {
  id: string;
  business_id: string;
  branch_id: string;
  table_code: string;
  zone: string;
  seats: number;
  status: FoodTableStatus;
  current_order_id?: string | null;
  active: number;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface FoodReservationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  table_id?: string | null;
  table_code?: string | null;
  guest_name: string;
  guest_phone?: string | null;
  party_size: number;
  reservation_date: string;
  slot_time: string;
  duration_mins: number;
  status: FoodReservationStatus;
  notes?: string | null;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FoodOrderLineModifier {
  modifier_id: string;
  modifier_name: string;
  price_delta_minor: number;
}

export interface FoodOrderLineRecord {
  id: string;
  business_id: string;
  branch_id: string;
  order_id: string;
  item_type: 'RECIPE' | 'COMBO';
  recipe_id?: string | null;
  combo_id?: string | null;
  sku_id: string;
  item_name: string;
  station: string;
  qty: number;
  unit_price_minor: number;
  modifier_total_minor: number;
  line_subtotal_minor: number;
  tax_minor: number;
  line_total_minor: number;
  std_cost_minor: number;
  modifiers_json?: string | null;
  kds_status: FoodKdsStatus;
  notes?: string | null;
  created_at: string;
}

export interface FoodOrderSplitRecord {
  id: string;
  business_id: string;
  branch_id: string;
  order_id: string;
  split_label: string;
  payer_name?: string | null;
  amount_minor: number;
  payment_method: FoodPaymentMethod;
  payment_ref?: string | null;
  status: 'UNPAID' | 'PAID';
  paid_at?: string | null;
  journal_id?: string | null;
  idempotency_key: string;
  created_at: string;
}

export interface FoodOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  order_no: string;
  channel: FoodOrderChannel;
  table_id?: string | null;
  table_code?: string | null;
  reservation_id?: string | null;
  guest_name?: string | null;
  guest_phone?: string | null;
  delivery_address?: string | null;
  rider_name?: string | null;
  order_date: string;
  tab_status: FoodTabStatus;
  kds_status: FoodKdsStatus;
  subtotal_minor: number;
  modifier_total_minor: number;
  discount_minor: number;
  service_charge_minor: number;
  delivery_fee_minor: number;
  packaging_fee_minor: number;
  tax_minor: number;
  total_minor: number;
  paid_minor: number;
  balance_minor: number;
  cogs_minor: number;
  sale_journal_id?: string | null;
  cogs_journal_id?: string | null;
  deduction_status: 'PENDING' | 'DEDUCTED';
  tax_code: string;
  tax_rate_bps: number;
  notes?: string | null;
  created_by?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  lines?: FoodOrderLineRecord[];
  splits?: FoodOrderSplitRecord[];
}

export interface FoodKitchenTicketRecord {
  id: string;
  business_id: string;
  branch_id: string;
  order_id: string;
  order_no: string;
  channel: FoodOrderChannel;
  table_code?: string | null;
  station: string;
  items_json: string;
  status: FoodKdsStatus;
  priority: 'NORMAL' | 'RUSH';
  prep_started_at?: string | null;
  ready_at?: string | null;
  served_at?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FoodOrderIngredientDeductionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  order_id: string;
  order_date: string;
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  unit: string;
  theoretical_qty_milli: number;
  actual_qty_milli: number;
  unit_cost_minor: number;
  total_cost_minor: number;
  created_at: string;
}

export interface FoodDailyMenuItemRecord {
  id: string;
  business_id: string;
  branch_id: string;
  daily_menu_id: string;
  recipe_id?: string | null;
  combo_id?: string | null;
  item_name: string;
  planned_portions: number;
  sold_portions: number;
  special_price_minor?: number | null;
  is_86: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FoodDailyMenuRecord {
  id: string;
  business_id: string;
  branch_id: string;
  menu_date: string;
  day_part: FoodDayPart;
  title: string;
  status: 'DRAFT' | 'PUBLISHED';
  notes?: string | null;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  items?: FoodDailyMenuItemRecord[];
}

export interface FoodStaffShiftRecord {
  id: string;
  business_id: string;
  branch_id: string;
  staff_id?: string | null;
  staff_name: string;
  role_station: FoodStaffRoleStation;
  shift_date: string;
  scheduled_start: string;
  scheduled_end: string;
  clock_in_at?: string | null;
  clock_out_at?: string | null;
  status: FoodShiftStatus;
  register_shift_id?: string | null;
  hourly_rate_minor: number;
  tips_minor: number;
  notes?: string | null;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FoodWastageEventRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  wastage_date: string;
  item_type: 'INGREDIENT' | 'RECIPE';
  material_sku_id: string;
  recipe_id?: string | null;
  item_name: string;
  reason_code: FoodWastageReasonCode;
  qty_milli: number;
  unit: string;
  unit_cost_minor: number;
  loss_value_minor: number;
  shrinkage_account_code: string;
  inventory_account_code: string;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  recorded_by?: string | null;
  created_at: string;
}

export interface MenuEngineeringItemSummary {
  recipe_id: string;
  dish_name: string;
  category: string;
  qty_sold: number;
  menu_price_minor: number;
  unit_cost_minor: number;
  contribution_margin_minor: number;
  total_revenue_minor: number;
  total_margin_minor: number;
  food_cost_bps: number;
  popularity_bps: number;
  quadrant: MenuEngineeringQuadrant;
}

export interface MenuEngineeringReport {
  total_units_sold: number;
  total_revenue_minor: number;
  total_margin_minor: number;
  popularity_threshold_bps: number;
  weighted_avg_margin_minor: number;
  items: MenuEngineeringItemSummary[];
}

export interface TheoreticalVsActualRow {
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  unit: string;
  theoretical_qty_milli: number;
  actual_deducted_qty_milli: number;
  wastage_qty_milli: number;
  total_actual_qty_milli: number;
  variance_qty_milli: number;
  variance_bps: number;
  unit_cost_minor: number;
  theoretical_cost_minor: number;
  actual_cost_minor: number;
  variance_cost_minor: number;
}

export interface FoodBootstrapResponse {
  ok: boolean;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  policies: FoodPolicyRuleRecord[];
  tax_rules: FoodTaxRuleRecord[];
  recipes: FoodRecipeRecord[];
  modifiers: FoodModifierRecord[];
  combos: FoodComboRecord[];
  tables: FoodTableRecord[];
  reservations: FoodReservationRecord[];
  orders: FoodOrderRecord[];
  kds_tickets: FoodKitchenTicketRecord[];
  daily_menus: FoodDailyMenuRecord[];
  staff_shifts: FoodStaffShiftRecord[];
  wastage: FoodWastageEventRecord[];
  menu_engineering: MenuEngineeringReport;
  theoretical_vs_actual: TheoreticalVsActualRow[];
}
