export type RentalRateUnit = 'HOUR' | 'DAY' | 'WEEK';
export type RentalMeterUnit = 'HOURS' | 'CYCLES' | 'KM' | 'DAYS';
export type RentalEquipmentStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'RENTED_OUT'
  | 'MAINTENANCE'
  | 'RETIRED';
export type RentalConditionGrade = 'EXCELLENT' | 'GOOD' | 'FAIR' | 'NEEDS_REPAIR';
export type RentalContractStatus =
  | 'RESERVED'
  | 'ACTIVE_OUT'
  | 'RETURNED_SETTLED'
  | 'CANCELLED';
export type RentalInspectionType = 'CHECKOUT' | 'RETURN';
export type RentalMeterLogSource =
  | 'CONTRACT_OUT'
  | 'CONTRACT_RETURN'
  | 'MANUAL'
  | 'MAINTENANCE';
export type RentalMaintenanceType =
  | 'PREVENTIVE'
  | 'REPAIR'
  | 'CALIBRATION'
  | 'INSPECTION';
export type RentalMaintenanceStatus =
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';
export type RentalPaymentMethod = 'mpesa' | 'cash' | 'bank' | 'credit';

export type RentalPolicyRuleKey =
  | 'DEFAULT_RENTAL_TAX_TY_CD'
  | 'DEFAULT_DAMAGE_TAX_TY_CD'
  | 'DEFAULT_DEPOSIT_PCT_BPS'
  | 'LATE_FEE_PCT_PER_DAY_BPS'
  | 'MAINTENANCE_ALERT_LEAD_HOURS'
  | 'DEPOSIT_LIABILITY_ACCOUNT_CODE';

export interface RentalPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: RentalPolicyRuleKey;
  value_int: number;
  text_value?: string | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  notes?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RentalEquipmentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  equipment_code: string;
  serial_no: string;
  name: string;
  category: string;
  brand_model?: string | null;
  hourly_rate_minor: number;
  daily_rate_minor: number;
  weekly_rate_minor: number;
  deposit_minor: number;
  tax_ty_cd: string;
  meter_unit: RentalMeterUnit;
  current_meter_reading: number;
  maintenance_interval_meter: number;
  next_maintenance_meter: number;
  maintenance_interval_days: number;
  next_maintenance_date?: string | null;
  purchase_cost_minor: number;
  fixed_asset_id?: string | null;
  sku_id?: string | null;
  status: RentalEquipmentStatus;
  condition_grade: RentalConditionGrade;
  notes?: string | null;
  idempotency_key?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface RentalFixedAssetSummary {
  id: string;
  name: string;
  asset_code?: string | null;
  serial_no?: string | null;
  purchase_date: string;
  depreciation_method: string;
  useful_life_months: number;
  cost_minor: number;
  salvage_value_minor: number;
  accumulated_dep_minor: number;
  carrying_amount_minor: number;
  last_depreciated_ym?: string | null;
  status: string;
}

export interface RentalContractRecord {
  id: string;
  business_id: string;
  branch_id: string;
  contract_no: string;
  equipment_id: string;
  customer_name: string;
  customer_phone?: string | null;
  customer_id_no?: string | null;
  site_location?: string | null;
  rate_unit: RentalRateUnit;
  rate_qty: number;
  unit_rate_minor: number;
  start_at: string;
  due_return_at: string;
  actual_return_at?: string | null;
  checkout_meter_reading: number;
  return_meter_reading?: number | null;
  rental_subtotal_minor: number;
  tax_minor: number;
  rental_total_minor: number;
  consumables_total_minor: number;
  damage_fee_minor: number;
  cleaning_fee_minor: number;
  late_fee_minor: number;
  deposit_required_minor: number;
  deposit_held_minor: number;
  deposit_applied_minor: number;
  deposit_refunded_minor: number;
  deposit_method: RentalPaymentMethod;
  settlement_method?: RentalPaymentMethod | null;
  payment_reference?: string | null;
  tax_ty_cd: string;
  status: RentalContractStatus;
  checkout_journal_id?: string | null;
  settlement_journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface RentalContractConsumableRecord {
  id: string;
  business_id: string;
  branch_id: string;
  contract_id: string;
  sku_id?: string | null;
  item_name: string;
  qty: number;
  unit: string;
  unit_price_minor: number;
  unit_cost_minor: number;
  tax_ty_cd: string;
  net_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  settled: number | boolean;
  journal_id?: string | null;
  idempotency_key?: string | null;
  created_by: string;
  created_at: string;
}

export interface RentalInspectionChecklist {
  power_test_ok?: boolean;
  safety_guards_ok?: boolean;
  cables_hoses_ok?: boolean;
  accessories_complete?: boolean;
  clean_condition?: boolean;
}

export interface RentalInspectionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  contract_id: string;
  equipment_id: string;
  inspection_type: RentalInspectionType;
  inspector_name: string;
  meter_reading: number;
  condition_grade: RentalConditionGrade;
  checklist_json: string;
  damage_notes?: string | null;
  damage_charge_minor: number;
  cleaning_fee_minor: number;
  late_fee_minor: number;
  requires_maintenance: number | boolean;
  inspected_at: string;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface RentalMeterLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  equipment_id: string;
  contract_id?: string | null;
  reading_value: number;
  delta_value: number;
  source: RentalMeterLogSource;
  recorded_by: string;
  recorded_at: string;
  notes?: string | null;
  idempotency_key: string;
}

export interface RentalMaintenanceLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  equipment_id: string;
  contract_id?: string | null;
  maintenance_type: RentalMaintenanceType;
  description: string;
  vendor_name?: string | null;
  parts_cost_minor: number;
  labor_cost_minor: number;
  tax_minor: number;
  total_cost_minor: number;
  tax_ty_cd: string;
  payment_method: RentalPaymentMethod;
  meter_at_service: number;
  scheduled_date: string;
  completed_date?: string | null;
  next_due_meter?: number | null;
  next_due_date?: string | null;
  status: RentalMaintenanceStatus;
  journal_id?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AvailabilityConflict {
  kind: 'STATUS' | 'CONTRACT' | 'MAINTENANCE';
  reference_id: string;
  label: string;
  start_at: string;
  end_at: string;
}

export interface MaintenanceAlertStatus {
  equipment_id: string;
  alert_level: 'OK' | 'DUE_SOON' | 'OVERDUE';
  meter_remaining: number | null;
  days_remaining: number | null;
  reason: string;
}

export interface EquipmentUtilisationRow {
  equipment_id: string;
  equipment_code: string;
  serial_no: string;
  name: string;
  category: string;
  status: RentalEquipmentStatus;
  rented_hours: number;
  available_window_hours: number;
  utilisation_pct: number;
  contract_count: number;
  meter_units_logged: number;
}

export interface EquipmentRentalYieldRow {
  equipment_id: string;
  equipment_code: string;
  serial_no: string;
  name: string;
  asset_basis_minor: number;
  carrying_amount_minor: number;
  accumulated_dep_minor: number;
  rental_revenue_minor: number;
  damage_late_fee_minor: number;
  consumables_revenue_minor: number;
  maintenance_cost_minor: number;
  net_operating_income_minor: number;
  gross_yield_pct: number;
  net_yield_pct: number;
  revenue_per_meter_unit_minor: number;
}

export interface EquipmentMaintenanceCostRow {
  equipment_id: string;
  equipment_code: string;
  serial_no: string;
  name: string;
  preventive_count: number;
  repair_count: number;
  parts_cost_minor: number;
  labor_cost_minor: number;
  total_maintenance_cost_minor: number;
  maintenance_pct_of_hire_revenue: number;
}

export interface EquipmentRentalReportsBundle {
  window_start_date: string;
  window_end_date: string;
  totals: {
    equipment_count: number;
    available_count: number;
    rented_out_count: number;
    reserved_count: number;
    maintenance_count: number;
    active_deposits_held_minor: number;
    total_hire_revenue_minor: number;
    total_damage_late_minor: number;
    total_consumables_minor: number;
    total_maintenance_cost_minor: number;
    total_asset_basis_minor: number;
    total_accumulated_dep_minor: number;
    avg_utilisation_pct: number;
    fleet_net_yield_pct: number;
    overdue_maintenance_count: number;
    due_soon_maintenance_count: number;
  };
  utilisation: EquipmentUtilisationRow[];
  yield: EquipmentRentalYieldRow[];
  maintenance_costs: EquipmentMaintenanceCostRow[];
  maintenance_alerts: MaintenanceAlertStatus[];
}
