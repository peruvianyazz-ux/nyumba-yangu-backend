-- 0052_fleet_transport_sacco.sql
-- Fleet, SACCO Routes & Offline Ticketing Domain:
--   * Effective-dated policy, tax & driver commission rules (seed rows marked NEEDS_VERIFICATION)
--   * Fleet vehicle register (seats layout, odometer, insurance/NTSA/TLB/speed governor expiries)
--   * Drivers register (licence, PSV badge expiries, default commission bps)
--   * Maintenance schedules (km & day intervals) & service history logs
--   * Tyre lifecycle tracking (wheel positions, tread depth, retreads, cost per km)
--   * Fuel logs with km/L efficiency & cost per km
--   * Routes with ordered stops/fare stages & effective-dated variable fare tables
--   * Trip scheduling with seat maps, start/end odometer, stage levies & manifests
--   * Offline-capable ticketing with idempotent UUID sync & double-entry accounting journals
-- All ledger monetary amounts are stored as integer minor units (*_minor).

-- 1. Ensure Fleet & Transport COA accounts exist for existing businesses
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1350', 'Claimable Input VAT', 'ASSET', 'DEBIT', 'DEBIT',
  '1200', 3, 'tax_receivable', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1520', 'PSV Fleet & Motor Vehicles', 'ASSET', 'DEBIT', 'DEBIT',
  '1500', 3, 'fixed_asset', 'transport', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2010', 'Accounts Payable (Suppliers)', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2005', 3, 'ap', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'tax_liability', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2200', 'Wages & Driver Commission Liability', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'payroll_liability', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4020', 'Service, Route & Passenger Fare Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'transport', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4025', 'Waybill & Parcel Freight Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4020', 3, 'operating_revenue', 'transport', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4030', 'Ticket Refunds & Voided Fares', 'REVENUE', 'DEBIT', 'DEBIT',
  '4005', 3, 'sales_returns', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5215', 'Driver & Crew Commission Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5210', 3, 'operating_opex', 'transport', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5220', 'Fuel, Fleet & Delivery Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5210', 3, 'operating_opex', 'transport', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5222', 'Fleet Maintenance, Repairs & Tyres', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5220', 3, 'operating_opex', 'transport', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5225', 'SACCO Stage Levies & Route Tolls', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5220', 3, 'operating_opex', 'transport', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-dated Fleet & Transport operational policy rules
CREATE TABLE IF NOT EXISTS fleet_policy_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'INSURANCE_ALERT_DAYS',
      'LICENCE_ALERT_DAYS',
      'NTSA_INSPECTION_ALERT_DAYS',
      'SERVICE_ALERT_KM',
      'SERVICE_ALERT_DAYS',
      'DEFAULT_TAX_CODE',
      'DEFAULT_COMMISSION_BPS',
      'FUEL_TARGET_KM_PER_LITRE_X100',
      'ROUTE_REVENUE_ACCOUNT',
      'PARCEL_REVENUE_ACCOUNT',
      'FUEL_EXPENSE_ACCOUNT',
      'MAINT_EXPENSE_ACCOUNT',
      'STAGE_LEVY_ACCOUNT',
      'COMMISSION_EXPENSE_ACCOUNT'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  value_text TEXT,
  unit TEXT NOT NULL DEFAULT 'days',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_policy_lookup
  ON fleet_policy_rules (business_id, rule_key, branch_id, active, effective_from DESC);

-- 3. Effective-dated Fleet tax rules (never hardcoded regulatory rates)
CREATE TABLE IF NOT EXISTS fleet_tax_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  tax_code TEXT NOT NULL,
  label TEXT NOT NULL,
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  tax_inclusive INTEGER NOT NULL DEFAULT 1 CHECK (tax_inclusive IN (0, 1)),
  output_account_code TEXT NOT NULL DEFAULT '2100',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_tax_lookup
  ON fleet_tax_rules (business_id, tax_code, branch_id, active, effective_from DESC);

-- 4. Fleet Vehicles Register
CREATE TABLE IF NOT EXISTS fleet_vehicles (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  reg_plate TEXT NOT NULL,
  vehicle_class TEXT NOT NULL DEFAULT 'MATATU_14'
    CHECK (vehicle_class IN ('SHUTTLE_7', 'SHUTTLE_11', 'MATATU_14', 'MINIBUS_33', 'COACH_45', 'VAN_CARGO', 'BODA')),
  make_model TEXT NOT NULL,
  model_year INTEGER,
  seat_capacity INTEGER NOT NULL DEFAULT 14 CHECK (seat_capacity >= 1 AND seat_capacity <= 100),
  seat_layout_json TEXT NOT NULL,
  fuel_type TEXT NOT NULL DEFAULT 'DIESEL'
    CHECK (fuel_type IN ('DIESEL', 'PETROL', 'ELECTRIC', 'HYBRID')),
  tank_capacity_litres INTEGER NOT NULL DEFAULT 65,
  current_odometer_km INTEGER NOT NULL DEFAULT 0 CHECK (current_odometer_km >= 0),
  target_efficiency_x100 INTEGER NOT NULL DEFAULT 0,
  insurance_provider TEXT,
  insurance_policy_no TEXT,
  insurance_expiry_date TEXT,
  ntsa_inspection_expiry_date TEXT,
  tlb_psv_expiry_date TEXT,
  speed_governor_expiry_date TEXT,
  default_route_id TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'MAINTENANCE', 'RETIRED')),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fleet_vehicles_plate
  ON fleet_vehicles (business_id, reg_plate);

CREATE INDEX IF NOT EXISTS idx_fleet_vehicles_status
  ON fleet_vehicles (business_id, status, branch_id);

-- 5. Fleet Drivers Register
CREATE TABLE IF NOT EXISTS fleet_drivers (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  driver_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  national_id_ref TEXT,
  licence_no TEXT,
  licence_class TEXT,
  licence_expiry_date TEXT,
  psv_badge_no TEXT,
  psv_badge_expiry_date TEXT,
  assigned_vehicle_id TEXT,
  default_commission_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_commission_bps >= 0 AND default_commission_bps <= 10000),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'INACTIVE')),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fleet_drivers_code
  ON fleet_drivers (business_id, driver_code);

CREATE INDEX IF NOT EXISTS idx_fleet_drivers_status
  ON fleet_drivers (business_id, status, assigned_vehicle_id);

-- 6. Maintenance Schedules (km and/or day intervals)
CREATE TABLE IF NOT EXISTS fleet_maintenance_schedules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  vehicle_id TEXT NOT NULL,
  service_type TEXT NOT NULL,
  interval_km INTEGER NOT NULL DEFAULT 5000 CHECK (interval_km >= 0),
  interval_days INTEGER NOT NULL DEFAULT 90 CHECK (interval_days >= 0),
  last_service_km INTEGER NOT NULL DEFAULT 0 CHECK (last_service_km >= 0),
  last_service_date TEXT,
  next_due_km INTEGER NOT NULL DEFAULT 0 CHECK (next_due_km >= 0),
  next_due_date TEXT,
  est_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (est_cost_minor >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_maint_sched_vehicle
  ON fleet_maintenance_schedules (business_id, vehicle_id, active);

-- 7. Maintenance & Service History Logs
CREATE TABLE IF NOT EXISTS fleet_service_logs (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  vehicle_id TEXT NOT NULL,
  schedule_id TEXT,
  service_date TEXT NOT NULL,
  odometer_km INTEGER NOT NULL DEFAULT 0 CHECK (odometer_km >= 0),
  service_type TEXT NOT NULL,
  vendor_name TEXT,
  parts_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (parts_cost_minor >= 0),
  labour_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (labour_cost_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_minor >= 0),
  vat_eligible INTEGER NOT NULL DEFAULT 0 CHECK (vat_eligible IN (0, 1)),
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'credit')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_service_logs_vehicle
  ON fleet_service_logs (business_id, vehicle_id, service_date DESC);

-- 8. Tyre Tracking & Lifecycle
CREATE TABLE IF NOT EXISTS fleet_tyres (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  vehicle_id TEXT NOT NULL,
  serial_no TEXT NOT NULL,
  brand_size TEXT NOT NULL,
  wheel_position TEXT NOT NULL DEFAULT 'FRONT_LEFT',
  install_date TEXT NOT NULL,
  install_odometer_km INTEGER NOT NULL DEFAULT 0 CHECK (install_odometer_km >= 0),
  current_odometer_km INTEGER NOT NULL DEFAULT 0 CHECK (current_odometer_km >= 0),
  tread_depth_mm_x10 INTEGER NOT NULL DEFAULT 100 CHECK (tread_depth_mm_x10 >= 0),
  expected_life_km INTEGER NOT NULL DEFAULT 60000 CHECK (expected_life_km >= 0),
  purchase_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (purchase_cost_minor >= 0),
  retread_count INTEGER NOT NULL DEFAULT 0 CHECK (retread_count >= 0),
  status TEXT NOT NULL DEFAULT 'IN_SERVICE'
    CHECK (status IN ('IN_SERVICE', 'SPARE', 'RETREADING', 'RETIRED')),
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'credit')),
  journal_id TEXT,
  retired_date TEXT,
  notes TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fleet_tyres_serial
  ON fleet_tyres (business_id, serial_no);

CREATE INDEX IF NOT EXISTS idx_fleet_tyres_vehicle
  ON fleet_tyres (business_id, vehicle_id, status);

-- 9. Fuel Logs & Efficiency (litres in milli-litres, efficiency in km/L * 100)
CREATE TABLE IF NOT EXISTS fleet_fuel_logs (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  vehicle_id TEXT NOT NULL,
  driver_id TEXT,
  trip_id TEXT,
  fill_date TEXT NOT NULL,
  station_name TEXT,
  fuel_type TEXT NOT NULL DEFAULT 'DIESEL'
    CHECK (fuel_type IN ('DIESEL', 'PETROL', 'ELECTRIC', 'HYBRID')),
  litres_milli INTEGER NOT NULL CHECK (litres_milli > 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_cost_minor INTEGER NOT NULL CHECK (total_cost_minor >= 0),
  vat_eligible INTEGER NOT NULL DEFAULT 0 CHECK (vat_eligible IN (0, 1)),
  odometer_km INTEGER NOT NULL CHECK (odometer_km >= 0),
  prev_odometer_km INTEGER,
  distance_km INTEGER NOT NULL DEFAULT 0 CHECK (distance_km >= 0),
  efficiency_x100 INTEGER NOT NULL DEFAULT 0 CHECK (efficiency_x100 >= 0),
  cost_per_km_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_per_km_minor >= 0),
  full_tank INTEGER NOT NULL DEFAULT 1 CHECK (full_tank IN (0, 1)),
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'credit')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_fuel_logs_vehicle
  ON fleet_fuel_logs (business_id, vehicle_id, fill_date DESC, odometer_km DESC);

-- 10. Routes & Ordered Stops / Fare Stages
CREATE TABLE IF NOT EXISTS fleet_routes (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  route_code TEXT NOT NULL,
  curated_corridor_id TEXT,
  name TEXT NOT NULL,
  origin_county TEXT NOT NULL,
  origin_town TEXT NOT NULL,
  destination_county TEXT NOT NULL,
  destination_town TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'matatu',
  distance_km INTEGER NOT NULL DEFAULT 0 CHECK (distance_km >= 0),
  est_duration_mins INTEGER NOT NULL DEFAULT 0 CHECK (est_duration_mins >= 0),
  base_fare_minor INTEGER NOT NULL DEFAULT 0 CHECK (base_fare_minor >= 0),
  parcel_base_fare_minor INTEGER NOT NULL DEFAULT 0 CHECK (parcel_base_fare_minor >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fleet_routes_code
  ON fleet_routes (business_id, route_code);

CREATE INDEX IF NOT EXISTS idx_fleet_routes_active
  ON fleet_routes (business_id, active, origin_county);

CREATE TABLE IF NOT EXISTS fleet_route_stops (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  route_id TEXT NOT NULL,
  stop_order INTEGER NOT NULL CHECK (stop_order >= 1),
  stage_name TEXT NOT NULL,
  county TEXT,
  town TEXT,
  distance_from_origin_km INTEGER NOT NULL DEFAULT 0 CHECK (distance_from_origin_km >= 0),
  cumulative_mins INTEGER NOT NULL DEFAULT 0 CHECK (cumulative_mins >= 0),
  boarding_allowed INTEGER NOT NULL DEFAULT 1 CHECK (boarding_allowed IN (0, 1)),
  alighting_allowed INTEGER NOT NULL DEFAULT 1 CHECK (alighting_allowed IN (0, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_route_stops_order
  ON fleet_route_stops (business_id, route_id, stop_order ASC);

-- 11. Variable Effective-Dated Fare Tables (stage-to-stage, class & demand band)
CREATE TABLE IF NOT EXISTS fleet_fare_tables (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  route_id TEXT NOT NULL,
  origin_stop_id TEXT NOT NULL DEFAULT '*',
  destination_stop_id TEXT NOT NULL DEFAULT '*',
  vehicle_class TEXT NOT NULL DEFAULT '*',
  fare_band TEXT NOT NULL DEFAULT 'STANDARD'
    CHECK (fare_band IN ('STANDARD', 'PEAK', 'OFF_PEAK', 'WEEKEND', 'HOLIDAY', 'PARCEL')),
  fare_minor INTEGER NOT NULL CHECK (fare_minor >= 0),
  min_fare_minor INTEGER NOT NULL DEFAULT 0 CHECK (min_fare_minor >= 0),
  max_fare_minor INTEGER NOT NULL DEFAULT 0 CHECK (max_fare_minor >= 0),
  tax_code TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_fare_lookup
  ON fleet_fare_tables (business_id, route_id, active, effective_from DESC);

-- 12. Trip Scheduling & Operations
CREATE TABLE IF NOT EXISTS fleet_trips (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  trip_no TEXT NOT NULL,
  route_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  driver_id TEXT,
  trip_date TEXT NOT NULL,
  departure_time TEXT NOT NULL,
  eta_time TEXT,
  direction TEXT NOT NULL DEFAULT 'OUTBOUND'
    CHECK (direction IN ('OUTBOUND', 'RETURN')),
  fare_band TEXT NOT NULL DEFAULT 'STANDARD'
    CHECK (fare_band IN ('STANDARD', 'PEAK', 'OFF_PEAK', 'WEEKEND', 'HOLIDAY', 'PARCEL')),
  seats_total INTEGER NOT NULL DEFAULT 14 CHECK (seats_total >= 1 AND seats_total <= 100),
  seat_map_json TEXT NOT NULL,
  start_odometer_km INTEGER,
  end_odometer_km INTEGER,
  stage_levy_minor INTEGER NOT NULL DEFAULT 0 CHECK (stage_levy_minor >= 0),
  other_expense_minor INTEGER NOT NULL DEFAULT 0 CHECK (other_expense_minor >= 0),
  expense_journal_id TEXT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED'
    CHECK (status IN ('SCHEDULED', 'BOARDING', 'DEPARTED', 'COMPLETED', 'CANCELLED')),
  notes TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fleet_trips_no
  ON fleet_trips (business_id, trip_no);

CREATE INDEX IF NOT EXISTS idx_fleet_trips_date
  ON fleet_trips (business_id, trip_date DESC, status);

-- 13. Offline-Capable Passenger Ticketing & Manifests
CREATE TABLE IF NOT EXISTS fleet_tickets (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  trip_id TEXT NOT NULL,
  ticket_no TEXT NOT NULL,
  ticket_uuid TEXT NOT NULL,
  route_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  origin_stop_id TEXT,
  destination_stop_id TEXT,
  origin_stage_name TEXT NOT NULL,
  destination_stage_name TEXT NOT NULL,
  seat_no TEXT NOT NULL,
  passenger_name TEXT NOT NULL,
  passenger_phone TEXT,
  next_of_kin_name TEXT,
  next_of_kin_phone TEXT,
  fare_band TEXT NOT NULL DEFAULT 'STANDARD',
  gross_fare_minor INTEGER NOT NULL CHECK (gross_fare_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  net_fare_minor INTEGER NOT NULL DEFAULT 0 CHECK (net_fare_minor >= 0),
  tax_code TEXT,
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'credit')),
  payment_ref TEXT,
  boarding_status TEXT NOT NULL DEFAULT 'BOOKED'
    CHECK (boarding_status IN ('BOOKED', 'BOARDED', 'ALIGHTED', 'NO_SHOW', 'VOID')),
  issued_offline INTEGER NOT NULL DEFAULT 0 CHECK (issued_offline IN (0, 1)),
  issued_at TEXT NOT NULL,
  journal_id TEXT,
  void_journal_id TEXT,
  void_reason TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fleet_tickets_uuid
  ON fleet_tickets (business_id, ticket_uuid);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fleet_tickets_active_seat
  ON fleet_tickets (business_id, trip_id, seat_no)
  WHERE boarding_status != 'VOID';

CREATE INDEX IF NOT EXISTS idx_fleet_tickets_trip
  ON fleet_tickets (business_id, trip_id, boarding_status);

-- 14. Effective-Dated Driver Commission Rules
CREATE TABLE IF NOT EXISTS fleet_commission_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  driver_id TEXT NOT NULL DEFAULT '*',
  route_id TEXT NOT NULL DEFAULT '*',
  commission_type TEXT NOT NULL DEFAULT 'PERCENT_BPS'
    CHECK (commission_type IN ('PERCENT_BPS', 'FLAT_PER_TRIP_MINOR', 'FLAT_PER_SEAT_MINOR')),
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  flat_minor INTEGER NOT NULL DEFAULT 0 CHECK (flat_minor >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_comm_rules_lookup
  ON fleet_commission_rules (business_id, active, effective_from DESC);

-- 15. Driver Commission Accrual & Payout Ledger
CREATE TABLE IF NOT EXISTS fleet_commission_entries (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  driver_id TEXT NOT NULL,
  driver_name TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  ticket_id TEXT,
  entry_date TEXT NOT NULL,
  gross_fare_minor INTEGER NOT NULL DEFAULT 0,
  commission_bps INTEGER NOT NULL DEFAULT 0,
  commission_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACCRUED'
    CHECK (status IN ('ACCRUED', 'PAID', 'REVERSED')),
  accrual_journal_id TEXT,
  payout_journal_id TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_fleet_comm_entries_driver
  ON fleet_commission_entries (business_id, driver_id, status, entry_date DESC);
