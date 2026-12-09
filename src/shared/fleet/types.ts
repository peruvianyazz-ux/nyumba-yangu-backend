export type FleetVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type FleetVehicleClass =
  | 'SHUTTLE_7'
  | 'SHUTTLE_11'
  | 'MATATU_14'
  | 'MINIBUS_33'
  | 'COACH_45'
  | 'VAN_CARGO'
  | 'BODA';

export type FleetFuelType = 'DIESEL' | 'PETROL' | 'ELECTRIC' | 'HYBRID';
export type FleetVehicleStatus = 'ACTIVE' | 'MAINTENANCE' | 'RETIRED';
export type FleetDriverStatus = 'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED' | 'INACTIVE';
export type FleetPaymentMethod = 'cash' | 'mpesa' | 'bank' | 'credit';
export type FleetPayoutMethod = 'cash' | 'mpesa' | 'bank';

export type FleetTyreStatus = 'IN_SERVICE' | 'SPARE' | 'RETREADING' | 'RETIRED';
export type FleetFareBand = 'STANDARD' | 'PEAK' | 'OFF_PEAK' | 'WEEKEND' | 'HOLIDAY' | 'PARCEL';
export type FleetTripDirection = 'OUTBOUND' | 'RETURN';
export type FleetTripStatus = 'SCHEDULED' | 'BOARDING' | 'DEPARTED' | 'COMPLETED' | 'CANCELLED';
export type FleetBoardingStatus = 'BOOKED' | 'BOARDED' | 'ALIGHTED' | 'NO_SHOW' | 'VOID';
export type FleetCommissionType = 'PERCENT_BPS' | 'FLAT_PER_TRIP_MINOR' | 'FLAT_PER_SEAT_MINOR';
export type FleetCommissionEntryStatus = 'ACCRUED' | 'PAID' | 'REVERSED';

export type FleetPolicyRuleKey =
  | 'INSURANCE_ALERT_DAYS'
  | 'LICENCE_ALERT_DAYS'
  | 'NTSA_INSPECTION_ALERT_DAYS'
  | 'SERVICE_ALERT_KM'
  | 'SERVICE_ALERT_DAYS'
  | 'DEFAULT_TAX_CODE'
  | 'DEFAULT_COMMISSION_BPS'
  | 'FUEL_TARGET_KM_PER_LITRE_X100'
  | 'ROUTE_REVENUE_ACCOUNT'
  | 'PARCEL_REVENUE_ACCOUNT'
  | 'FUEL_EXPENSE_ACCOUNT'
  | 'MAINT_EXPENSE_ACCOUNT'
  | 'STAGE_LEVY_ACCOUNT'
  | 'COMMISSION_EXPENSE_ACCOUNT';

export interface FleetPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: FleetPolicyRuleKey;
  value_int: number;
  value_text?: string | null;
  unit: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: FleetVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetTaxRuleRecord {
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
  verification_status: FleetVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetSeatCell {
  row: number;
  col: number;
  kind: 'DRIVER' | 'DOOR' | 'AISLE' | 'SEAT';
  seat_no?: string;
  label?: string;
  seat_type?: 'STANDARD' | 'VIP' | 'BACK_ROW';
}

export interface FleetSeatLayout {
  template: string;
  cols: number;
  rows: number;
  cells: FleetSeatCell[];
  seat_numbers: string[];
}

export interface FleetVehicleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  reg_plate: string;
  vehicle_class: FleetVehicleClass;
  make_model: string;
  model_year?: number | null;
  seat_capacity: number;
  seat_layout_json: string;
  fuel_type: FleetFuelType;
  tank_capacity_litres: number;
  current_odometer_km: number;
  target_efficiency_x100: number;
  insurance_provider?: string | null;
  insurance_policy_no?: string | null;
  insurance_expiry_date?: string | null;
  ntsa_inspection_expiry_date?: string | null;
  tlb_psv_expiry_date?: string | null;
  speed_governor_expiry_date?: string | null;
  default_route_id?: string | null;
  status: FleetVehicleStatus;
  verification_status: FleetVerificationStatus;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetDriverRecord {
  id: string;
  business_id: string;
  branch_id: string;
  driver_code: string;
  full_name: string;
  phone?: string | null;
  national_id_ref?: string | null;
  licence_no?: string | null;
  licence_class?: string | null;
  licence_expiry_date?: string | null;
  psv_badge_no?: string | null;
  psv_badge_expiry_date?: string | null;
  assigned_vehicle_id?: string | null;
  default_commission_bps: number;
  status: FleetDriverStatus;
  verification_status: FleetVerificationStatus;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetMaintenanceScheduleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  vehicle_id: string;
  service_type: string;
  interval_km: number;
  interval_days: number;
  last_service_km: number;
  last_service_date?: string | null;
  next_due_km: number;
  next_due_date?: string | null;
  est_cost_minor: number;
  active: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetServiceLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  vehicle_id: string;
  schedule_id?: string | null;
  service_date: string;
  odometer_km: number;
  service_type: string;
  vendor_name?: string | null;
  parts_cost_minor: number;
  labour_cost_minor: number;
  tax_minor: number;
  total_cost_minor: number;
  vat_eligible: number;
  payment_method: FleetPaymentMethod;
  journal_id?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface FleetTyreRecord {
  id: string;
  business_id: string;
  branch_id: string;
  vehicle_id: string;
  serial_no: string;
  brand_size: string;
  wheel_position: string;
  install_date: string;
  install_odometer_km: number;
  current_odometer_km: number;
  tread_depth_mm_x10: number;
  expected_life_km: number;
  purchase_cost_minor: number;
  retread_count: number;
  status: FleetTyreStatus;
  payment_method: FleetPaymentMethod;
  journal_id?: string | null;
  retired_date?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetFuelLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  vehicle_id: string;
  driver_id?: string | null;
  trip_id?: string | null;
  fill_date: string;
  station_name?: string | null;
  fuel_type: FleetFuelType;
  litres_milli: number;
  unit_price_minor: number;
  tax_minor: number;
  total_cost_minor: number;
  vat_eligible: number;
  odometer_km: number;
  prev_odometer_km?: number | null;
  distance_km: number;
  efficiency_x100: number;
  cost_per_km_minor: number;
  full_tank: number;
  payment_method: FleetPaymentMethod;
  journal_id?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface FleetRouteRecord {
  id: string;
  business_id: string;
  branch_id: string;
  route_code: string;
  curated_corridor_id?: string | null;
  name: string;
  origin_county: string;
  origin_town: string;
  destination_county: string;
  destination_town: string;
  mode: string;
  distance_km: number;
  est_duration_mins: number;
  base_fare_minor: number;
  parcel_base_fare_minor: number;
  active: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetRouteStopRecord {
  id: string;
  business_id: string;
  route_id: string;
  stop_order: number;
  stage_name: string;
  county?: string | null;
  town?: string | null;
  distance_from_origin_km: number;
  cumulative_mins: number;
  boarding_allowed: number;
  alighting_allowed: number;
  created_at: string;
}

export interface FleetFareTableRecord {
  id: string;
  business_id: string;
  branch_id: string;
  route_id: string;
  origin_stop_id: string;
  destination_stop_id: string;
  vehicle_class: string;
  fare_band: FleetFareBand;
  fare_minor: number;
  min_fare_minor: number;
  max_fare_minor: number;
  tax_code?: string | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: FleetVerificationStatus;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface FleetTripRecord {
  id: string;
  business_id: string;
  branch_id: string;
  trip_no: string;
  route_id: string;
  vehicle_id: string;
  driver_id?: string | null;
  trip_date: string;
  departure_time: string;
  eta_time?: string | null;
  direction: FleetTripDirection;
  fare_band: FleetFareBand;
  seats_total: number;
  seat_map_json: string;
  start_odometer_km?: number | null;
  end_odometer_km?: number | null;
  stage_levy_minor: number;
  other_expense_minor: number;
  expense_journal_id?: string | null;
  status: FleetTripStatus;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetTicketRecord {
  id: string;
  business_id: string;
  branch_id: string;
  trip_id: string;
  ticket_no: string;
  ticket_uuid: string;
  route_id: string;
  vehicle_id: string;
  origin_stop_id?: string | null;
  destination_stop_id?: string | null;
  origin_stage_name: string;
  destination_stage_name: string;
  seat_no: string;
  passenger_name: string;
  passenger_phone?: string | null;
  next_of_kin_name?: string | null;
  next_of_kin_phone?: string | null;
  fare_band: FleetFareBand;
  gross_fare_minor: number;
  tax_minor: number;
  net_fare_minor: number;
  tax_code?: string | null;
  payment_method: FleetPaymentMethod;
  payment_ref?: string | null;
  boarding_status: FleetBoardingStatus;
  issued_offline: number;
  issued_at: string;
  journal_id?: string | null;
  void_journal_id?: string | null;
  void_reason?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetCommissionRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  driver_id: string;
  route_id: string;
  commission_type: FleetCommissionType;
  rate_bps: number;
  flat_minor: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: FleetVerificationStatus;
  active: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetCommissionEntryRecord {
  id: string;
  business_id: string;
  branch_id: string;
  driver_id: string;
  driver_name: string;
  trip_id: string;
  ticket_id?: string | null;
  entry_date: string;
  gross_fare_minor: number;
  commission_bps: number;
  commission_minor: number;
  status: FleetCommissionEntryStatus;
  accrual_journal_id?: string | null;
  payout_journal_id?: string | null;
  paid_at?: string | null;
  created_at: string;
}

export type FleetAlertSeverity = 'EXPIRED' | 'DUE_SOON' | 'OK';
export type FleetAlertCategory =
  | 'VEHICLE_INSURANCE'
  | 'NTSA_INSPECTION'
  | 'TLB_PSV'
  | 'SPEED_GOVERNOR'
  | 'DRIVER_LICENCE'
  | 'DRIVER_PSV_BADGE'
  | 'MAINTENANCE_KM'
  | 'MAINTENANCE_DATE';

export interface FleetComplianceAlert {
  id: string;
  entity_type: 'VEHICLE' | 'DRIVER' | 'MAINTENANCE';
  entity_id: string;
  entity_label: string;
  category: FleetAlertCategory;
  severity: FleetAlertSeverity;
  due_date?: string | null;
  days_remaining?: number | null;
  due_km?: number | null;
  current_km?: number | null;
  km_remaining?: number | null;
  message: string;
}

export interface FleetVehicleEfficiencyRow {
  vehicle_id: string;
  reg_plate: string;
  vehicle_class: FleetVehicleClass;
  trips_count: number;
  passengers_count: number;
  seats_offered: number;
  load_factor_bps: number;
  total_km: number;
  fuel_litres_milli: number;
  avg_efficiency_x100: number;
  revenue_net_minor: number;
  fuel_cost_minor: number;
  maintenance_cost_minor: number;
  tyre_cost_minor: number;
  stage_levy_minor: number;
  commission_minor: number;
  total_operating_cost_minor: number;
  cost_per_km_minor: number;
  cost_per_passenger_minor: number;
  net_contribution_minor: number;
}

export interface FleetRouteProfitabilityRow {
  route_id: string;
  route_code: string;
  route_name: string;
  trips_count: number;
  seats_offered: number;
  seats_sold: number;
  empty_seats: number;
  load_factor_bps: number;
  gross_fare_minor: number;
  net_revenue_minor: number;
  fuel_cost_minor: number;
  maintenance_cost_minor: number;
  stage_levy_minor: number;
  commission_minor: number;
  total_cost_minor: number;
  net_profit_minor: number;
  margin_bps: number;
  est_empty_seat_opportunity_minor: number;
  avg_fare_minor: number;
}

export interface FleetEmptySeatTripRow {
  trip_id: string;
  trip_no: string;
  trip_date: string;
  departure_time: string;
  route_id: string;
  route_name: string;
  reg_plate: string;
  seats_total: number;
  seats_sold: number;
  empty_seats: number;
  load_factor_bps: number;
  gross_fare_minor: number;
  est_empty_seat_opportunity_minor: number;
}

export interface FleetAnalyticsReport {
  as_of_date: string;
  total_trips: number;
  total_tickets_sold: number;
  total_seats_offered: number;
  total_empty_seats: number;
  overall_load_factor_bps: number;
  total_distance_km: number;
  total_fuel_litres_milli: number;
  fleet_avg_km_per_l_x100: number;
  gross_ticket_revenue_minor: number;
  net_ticket_revenue_minor: number;
  total_tax_minor: number;
  total_fuel_cost_minor: number;
  total_maintenance_cost_minor: number;
  total_tyre_cost_minor: number;
  total_stage_levy_minor: number;
  total_commission_minor: number;
  total_operating_cost_minor: number;
  fleet_net_profit_minor: number;
  cost_per_km_minor: number;
  cost_per_passenger_minor: number;
  est_empty_seat_opportunity_minor: number;
  unverified_rules_count: number;
  alerts_expired_count: number;
  alerts_due_soon_count: number;
  by_vehicle: FleetVehicleEfficiencyRow[];
  by_route: FleetRouteProfitabilityRow[];
  empty_seat_trips: FleetEmptySeatTripRow[];
}

export interface FleetBootstrapResponse {
  ok: boolean;
  as_of_date: string;
  policies: FleetPolicyRuleRecord[];
  tax_rules: FleetTaxRuleRecord[];
  vehicles: FleetVehicleRecord[];
  drivers: FleetDriverRecord[];
  maintenance_schedules: FleetMaintenanceScheduleRecord[];
  service_logs: FleetServiceLogRecord[];
  tyres: FleetTyreRecord[];
  fuel_logs: FleetFuelLogRecord[];
  routes: FleetRouteRecord[];
  route_stops: FleetRouteStopRecord[];
  fare_tables: FleetFareTableRecord[];
  trips: FleetTripRecord[];
  tickets: FleetTicketRecord[];
  commission_rules: FleetCommissionRuleRecord[];
  commission_entries: FleetCommissionEntryRecord[];
  alerts: FleetComplianceAlert[];
  report: FleetAnalyticsReport;
}

export interface OfflinePendingTicket {
  local_id: string;
  ticket_uuid: string;
  provisional_ticket_no: string;
  trip_id: string;
  route_id: string;
  vehicle_id: string;
  origin_stop_id?: string | null;
  destination_stop_id?: string | null;
  origin_stage_name: string;
  destination_stage_name: string;
  seat_no: string;
  passenger_name: string;
  passenger_phone?: string | null;
  next_of_kin_name?: string | null;
  next_of_kin_phone?: string | null;
  fare_band: FleetFareBand;
  gross_fare_minor: number;
  tax_minor: number;
  net_fare_minor: number;
  tax_code?: string | null;
  payment_method: FleetPaymentMethod;
  payment_ref?: string | null;
  issued_at: string;
  sync_status: 'PENDING' | 'CONFLICT' | 'FAILED';
  sync_error?: string;
}

export interface FleetOfflineBatchSyncResult {
  ticket_uuid: string;
  status: 'SYNCED' | 'CONFLICT' | 'FAILED';
  ticket?: FleetTicketRecord;
  error_code?: string;
  error_message?: string;
}
