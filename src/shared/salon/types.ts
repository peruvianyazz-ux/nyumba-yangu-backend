export type SalonVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type SalonPolicyRuleKey =
  | 'DEFAULT_TAX_CODE'
  | 'DEFAULT_DEPOSIT_BPS'
  | 'NO_SHOW_FORFEIT_DEPOSIT'
  | 'DEFAULT_COMMISSION_BPS'
  | 'REBOOK_REMINDER_LEAD_DAYS'
  | 'OPEN_MINUTES_PER_DAY'
  | 'SERVICE_REVENUE_ACCOUNT'
  | 'DEFERRED_REVENUE_ACCOUNT'
  | 'COMMISSION_EXPENSE_ACCOUNT';

export type SalonPaymentMethod = 'cash' | 'mpesa' | 'bank' | 'credit';
export type SalonDepositMethod = 'cash' | 'mpesa' | 'bank';

export type SalonAppointmentStatus =
  | 'BOOKED'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export type SalonScheduleStatus = 'AVAILABLE' | 'ON_LEAVE' | 'BLOCKED';
export type SalonCommissionType = 'PERCENT_BPS' | 'FLAT_MINOR';
export type SalonPackageType = 'SESSION_PACK' | 'MEMBERSHIP';
export type SalonCustomerPackageStatus = 'ACTIVE' | 'EXHAUSTED' | 'EXPIRED' | 'CANCELLED';

export interface SalonPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: SalonPolicyRuleKey;
  value_int: number;
  value_text?: string | null;
  unit: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: SalonVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalonTaxRuleRecord {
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
  verification_status: SalonVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalonServiceConsumableInput {
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  unit: string;
  qty_per_service_milli: number;
  std_unit_cost_minor: number;
  is_optional?: boolean;
  notes?: string;
}

export interface SalonServiceConsumableRecord {
  id: string;
  business_id: string;
  service_id: string;
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  unit: string;
  qty_per_service_milli: number;
  std_unit_cost_minor: number;
  is_optional: number;
  notes?: string | null;
  created_at: string;
}

export interface SalonServiceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  service_code: string;
  name: string;
  category: string;
  duration_mins: number;
  price_minor: number;
  tax_code: string;
  station_type: string;
  default_commission_bps: number;
  rebook_interval_days: number;
  std_consumable_cost_minor: number;
  active: number;
  verification_status: SalonVerificationStatus;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  consumables?: SalonServiceConsumableRecord[];
}

export interface SalonStaffRecord {
  id: string;
  business_id: string;
  branch_id: string;
  staff_code: string;
  staff_name: string;
  role_title: string;
  phone?: string | null;
  base_commission_bps: number;
  hourly_cost_minor: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface SalonStationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  station_code: string;
  station_name: string;
  station_type: string;
  hourly_overhead_minor: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface SalonStaffScheduleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  staff_id: string;
  staff_name: string;
  station_id?: string | null;
  station_code?: string | null;
  schedule_date: string;
  start_time: string;
  end_time: string;
  status: SalonScheduleStatus;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalonCommissionRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  staff_id: string;
  service_id: string;
  commission_type: SalonCommissionType;
  rate_bps: number;
  flat_minor: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: SalonVerificationStatus;
  active: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalonPackageRecord {
  id: string;
  business_id: string;
  branch_id: string;
  package_code: string;
  name: string;
  package_type: SalonPackageType;
  service_id?: string | null;
  service_name?: string | null;
  total_sessions: number;
  price_minor: number;
  credit_value_minor: number;
  validity_days: number;
  tax_code: string;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface SalonCustomerPackageRecord {
  id: string;
  business_id: string;
  branch_id: string;
  package_id: string;
  package_name: string;
  package_type: SalonPackageType;
  service_id?: string | null;
  customer_id?: string | null;
  customer_name: string;
  customer_phone: string;
  total_sessions: number;
  remaining_sessions: number;
  purchase_price_minor: number;
  balance_minor: number;
  tax_minor: number;
  expires_at: string;
  status: SalonCustomerPackageStatus;
  purchase_journal_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalonAppointmentServiceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  appointment_id: string;
  service_id: string;
  service_name: string;
  duration_mins: number;
  unit_price_minor: number;
  tax_minor: number;
  line_total_minor: number;
  commission_bps: number;
  commission_minor: number;
  consumable_cost_minor: number;
  created_at: string;
}

export interface SalonAppointmentDepositRecord {
  id: string;
  business_id: string;
  branch_id: string;
  appointment_id: string;
  payment_method: SalonDepositMethod;
  amount_minor: number;
  payment_ref?: string | null;
  status: 'HELD' | 'APPLIED' | 'FORFEITED' | 'REFUNDED';
  journal_id?: string | null;
  created_at: string;
}

export interface SalonAppointmentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  appointment_no: string;
  customer_id?: string | null;
  customer_name: string;
  customer_phone?: string | null;
  customer_email?: string | null;
  staff_id: string;
  staff_name: string;
  station_id?: string | null;
  station_code?: string | null;
  appointment_date: string;
  start_time: string;
  end_time: string;
  duration_mins: number;
  status: SalonAppointmentStatus;
  subtotal_minor: number;
  discount_minor: number;
  package_redeemed_minor: number;
  tax_minor: number;
  total_minor: number;
  deposit_required_minor: number;
  deposit_paid_minor: number;
  balance_due_minor: number;
  paid_minor: number;
  product_cogs_minor: number;
  commission_minor: number;
  staff_labour_cost_minor: number;
  station_overhead_minor: number;
  net_profit_minor: number;
  vendor_sale_id?: string | null;
  deposit_journal_id?: string | null;
  sale_journal_id?: string | null;
  cogs_journal_id?: string | null;
  commission_journal_id?: string | null;
  no_show_journal_id?: string | null;
  rebook_reminder_job_id?: string | null;
  tax_code: string;
  tax_rate_bps: number;
  rescheduled_from_date?: string | null;
  rescheduled_from_time?: string | null;
  reschedule_count: number;
  completed_at?: string | null;
  no_show_at?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  services?: SalonAppointmentServiceRecord[];
  deposits?: SalonAppointmentDepositRecord[];
}

export interface SalonStationUtilizationRow {
  station_id: string;
  station_code: string;
  station_name: string;
  station_type: string;
  completed_count: number;
  no_show_count: number;
  booked_mins: number;
  available_mins: number;
  utilization_bps: number;
  revenue_minor: number;
  revenue_per_hour_minor: number;
  net_profit_minor: number;
}

export interface SalonProfitabilityBucketRow {
  key: string;
  label: string;
  appointments_count: number;
  total_mins: number;
  revenue_minor: number;
  product_cogs_minor: number;
  commission_minor: number;
  labour_cost_minor: number;
  station_overhead_minor: number;
  net_profit_minor: number;
  margin_bps: number;
  revenue_per_minute_minor: number;
}

export interface SalonProfitabilityReport {
  total_appointments: number;
  completed_appointments: number;
  no_show_appointments: number;
  no_show_rate_bps: number;
  total_revenue_minor: number;
  total_cogs_minor: number;
  total_commission_minor: number;
  total_net_profit_minor: number;
  by_stylist: SalonProfitabilityBucketRow[];
  by_service: SalonProfitabilityBucketRow[];
  by_station: SalonProfitabilityBucketRow[];
  by_appointment_length: SalonProfitabilityBucketRow[];
  station_utilization: SalonStationUtilizationRow[];
}

export interface SalonBootstrapResponse {
  ok: boolean;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  policies: SalonPolicyRuleRecord[];
  tax_rules: SalonTaxRuleRecord[];
  services: SalonServiceRecord[];
  staff: SalonStaffRecord[];
  stations: SalonStationRecord[];
  schedules: SalonStaffScheduleRecord[];
  commission_rules: SalonCommissionRuleRecord[];
  packages: SalonPackageRecord[];
  customer_packages: SalonCustomerPackageRecord[];
  appointments: SalonAppointmentRecord[];
  analytics: SalonProfitabilityReport;
}

export interface SalonCustomerHistoryResponse {
  ok: boolean;
  customer_phone?: string | null;
  customer_id?: string | null;
  visit_count: number;
  no_show_count: number;
  lifetime_spend_minor: number;
  appointments: SalonAppointmentRecord[];
  packages: SalonCustomerPackageRecord[];
}
