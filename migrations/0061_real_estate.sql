-- 0061_real_estate.sql
-- Real Estate & Property Management ERP:
-- 1) COA accounts for Rental Income, Service Charge & Utility Recovery, Management Commission, Deposits Held (2310), Landlord Remittances Payable (2210), Rental Income Tax Payable (2130) & Tax Expense (5245)
-- 2) Effective-dated Real Estate policy & tax rules (all seed rows marked NEEDS_VERIFICATION)
-- 3) Landlord register, Property register (managed rentals + sale listings-only), Units & Spaces
-- 4) Tenants, Lease Agreements, Deposit Liability movements (2310)
-- 5) Automated monthly rent invoicing via jobs table ('real_estate_rent_invoicing')
-- 6) Utility meter readings & billing, Service charge allocation pools, Rent/Utility invoices & payments
-- 7) Arrears reminders, Maintenance requests, Landlord statements with agent commission & Rental income tax assessments

-- 1. Seed COA accounts for Real Estate
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2130', 'Rental Income Tax Payable', 'LIABILITY', 'CREDIT', 'tax_liability', 'real_estate', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2210', 'Landlord Remittances Payable', 'LIABILITY', 'CREDIT', 'payable', 'real_estate', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2310', 'Tenant Security Deposits Held', 'LIABILITY', 'CREDIT', 'deposit', 'real_estate', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4025', 'Rental Income Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'real_estate', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4026', 'Service Charge & Utility Recovery Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'real_estate', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4028', 'Property Management Commission Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'real_estate', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5235', 'Property Maintenance & Caretaker Fees', 'EXPENSE', 'DEBIT', 'fixed_opex', 'real_estate', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5245', 'Rental Income Tax Expense', 'EXPENSE', 'DEBIT', 'fixed_opex', 'real_estate', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_system_roles (
  business_id, role_key, account_code, verification_status, updated_at
)
SELECT b.id, 'security_deposits', '2310', 'NEEDS_VERIFICATION', b.created_at
FROM businesses b
WHERE b.business_type = 'Real Estate';

-- 2. Effective-dated Real Estate Policy & Tax Rules (NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS re_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'RENTAL_TAX_RESIDENTIAL_BPS',
      'RENTAL_TAX_COMMERCIAL_BPS',
      'RENTAL_TAX_ANNUAL_MIN_MINOR',
      'RENTAL_TAX_ANNUAL_MAX_MINOR',
      'RENTAL_VAT_TAX_TY_CD',
      'DEFAULT_AGENT_COMMISSION_BPS',
      'LEASE_EXPIRY_ALERT_DAYS',
      'ARREARS_REMINDER_GRACE_DAYS',
      'WATER_RATE_PER_UNIT_MINOR',
      'ELECTRICITY_RATE_PER_UNIT_MINOR',
      'DEPOSIT_LIABILITY_ACCOUNT_CODE'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  text_value TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_re_policy_lookup
  ON re_policy_rules (business_id, branch_id, rule_key, active, effective_from DESC);

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_rtax_res_' || b.id, b.id, 'main', 'RENTAL_TAX_RESIDENTIAL_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder residential rental income tax rate in bps (verify statutory rate with tax advisor before posting)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_rtax_com_' || b.id, b.id, 'main', 'RENTAL_TAX_COMMERCIAL_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder commercial rental income tax / withholding rate in bps (verify statutory rate before posting)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_rtax_min_' || b.id, b.id, 'main', 'RENTAL_TAX_ANNUAL_MIN_MINOR', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder annual rental income tax minimum threshold in minor units (verify statutory threshold)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_rtax_max_' || b.id, b.id, 'main', 'RENTAL_TAX_ANNUAL_MAX_MINOR', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder annual rental income tax upper threshold in minor units (0 = no cap; verify statutory band)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_vat_cd_' || b.id, b.id, 'main', 'RENTAL_VAT_TAX_TY_CD', 0, 'D', '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default eTIMS tax code for residential rent (verify exempt vs taxable commercial status per unit)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_comm_' || b.id, b.id, 'main', 'DEFAULT_AGENT_COMMISSION_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default agent management commission in bps (verify per management mandate)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_expdays_' || b.id, b.id, 'main', 'LEASE_EXPIRY_ALERT_DAYS', 60, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Lead days before lease end_date to flag EXPIRING_SOON alerts', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_grace_' || b.id, b.id, 'main', 'ARREARS_REMINDER_GRACE_DAYS', 5, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Grace days past due_date before flagging arrears reminder', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_water_' || b.id, b.id, 'main', 'WATER_RATE_PER_UNIT_MINOR', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default water tariff per cubic metre in minor units (verify county water tariff / estate sub-meter rate)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_power_' || b.id, b.id, 'main', 'ELECTRICITY_RATE_PER_UNIT_MINOR', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default electricity tariff per kWh in minor units (verify utility sub-meter tariff)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO re_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'repol_depacct_' || b.id, b.id, 'main', 'DEPOSIT_LIABILITY_ACCOUNT_CODE', 2310, '2310', '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Liability account holding refundable tenant security deposits', b.created_at, b.created_at
FROM businesses b;

-- 3. Landlords Register
CREATE TABLE IF NOT EXISTS re_landlords (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  landlord_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  kra_pin TEXT,
  payout_method TEXT NOT NULL DEFAULT 'bank'
    CHECK (payout_method IN ('mpesa', 'bank', 'cash')),
  payout_account TEXT,
  default_commission_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_commission_bps >= 0 AND default_commission_bps <= 10000),
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, landlord_code)
);

CREATE INDEX IF NOT EXISTS idx_re_landlords_biz
  ON re_landlords (business_id, active, full_name ASC);

-- 4. Property Register (Managed Rentals & Sale Listings Only)
CREATE TABLE IF NOT EXISTS re_properties (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  landlord_id TEXT,
  property_code TEXT NOT NULL,
  name TEXT NOT NULL,
  property_type TEXT NOT NULL DEFAULT 'RESIDENTIAL'
    CHECK (property_type IN ('RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'LAND', 'SHORT_STAY')),
  listing_mode TEXT NOT NULL DEFAULT 'MANAGED_RENTAL'
    CHECK (listing_mode IN ('MANAGED_RENTAL', 'SALE_LISTING_ONLY', 'MIXED')),
  county TEXT,
  town TEXT,
  address TEXT,
  lr_title_ref TEXT,
  total_area_sqft INTEGER NOT NULL DEFAULT 0 CHECK (total_area_sqft >= 0),
  market_value_minor INTEGER NOT NULL DEFAULT 0 CHECK (market_value_minor >= 0),
  asking_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (asking_price_minor >= 0),
  listing_status TEXT NOT NULL DEFAULT 'NONE'
    CHECK (listing_status IN ('NONE', 'FOR_SALE', 'UNDER_OFFER', 'SOLD_OFFLINE', 'WITHDRAWN')),
  default_service_charge_minor INTEGER NOT NULL DEFAULT 0 CHECK (default_service_charge_minor >= 0),
  default_agent_commission_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_agent_commission_bps >= 0 AND default_agent_commission_bps <= 10000),
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, property_code)
);

CREATE INDEX IF NOT EXISTS idx_re_properties_biz
  ON re_properties (business_id, branch_id, listing_mode, active, created_at DESC);

-- 5. Units & Spaces Register
CREATE TABLE IF NOT EXISTS re_units (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  property_id TEXT NOT NULL,
  unit_code TEXT NOT NULL,
  unit_name TEXT NOT NULL,
  unit_type TEXT NOT NULL DEFAULT 'APARTMENT'
    CHECK (unit_type IN ('APARTMENT', 'STUDIO', 'BEDSITTER', 'HOUSE', 'OFFICE', 'SHOP_RETAIL', 'WAREHOUSE', 'PARKING_BAY', 'PLOT', 'COMMON_SPACE')),
  floor_label TEXT,
  area_sqft INTEGER NOT NULL DEFAULT 0 CHECK (area_sqft >= 0),
  bedrooms INTEGER NOT NULL DEFAULT 0 CHECK (bedrooms >= 0),
  occupancy_status TEXT NOT NULL DEFAULT 'VACANT'
    CHECK (occupancy_status IN ('VACANT', 'OCCUPIED', 'RESERVED', 'MAINTENANCE', 'LISTING_ONLY')),
  monthly_rent_minor INTEGER NOT NULL DEFAULT 0 CHECK (monthly_rent_minor >= 0),
  service_charge_minor INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
  deposit_required_minor INTEGER NOT NULL DEFAULT 0 CHECK (deposit_required_minor >= 0),
  valuation_minor INTEGER NOT NULL DEFAULT 0 CHECK (valuation_minor >= 0),
  listing_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (listing_price_minor >= 0),
  meter_water_no TEXT,
  meter_power_no TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, property_id, unit_code)
);

CREATE INDEX IF NOT EXISTS idx_re_units_biz_prop
  ON re_units (business_id, property_id, occupancy_status, active);

-- 6. Tenants Directory
CREATE TABLE IF NOT EXISTS re_tenants (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  tenant_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  national_id_ref TEXT,
  kra_pin TEXT,
  emergency_contact TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, tenant_code)
);

CREATE INDEX IF NOT EXISTS idx_re_tenants_biz
  ON re_tenants (business_id, active, full_name ASC);

-- 7. Lease Agreements
CREATE TABLE IF NOT EXISTS re_leases (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  lease_no TEXT NOT NULL,
  property_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  billing_day INTEGER NOT NULL DEFAULT 1 CHECK (billing_day >= 1 AND billing_day <= 28),
  monthly_rent_minor INTEGER NOT NULL CHECK (monthly_rent_minor >= 0),
  service_charge_minor INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
  deposit_required_minor INTEGER NOT NULL DEFAULT 0 CHECK (deposit_required_minor >= 0),
  deposit_held_minor INTEGER NOT NULL DEFAULT 0 CHECK (deposit_held_minor >= 0),
  tax_ty_cd TEXT NOT NULL DEFAULT 'D',
  escalation_pct_bps INTEGER NOT NULL DEFAULT 0 CHECK (escalation_pct_bps >= 0),
  last_billed_period_ym TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'TERMINATED', 'EXPIRED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, lease_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_leases_biz_status
  ON re_leases (business_id, status, end_date ASC);

CREATE INDEX IF NOT EXISTS idx_re_leases_unit
  ON re_leases (business_id, unit_id, status);

-- 8. Tenant Security Deposit Liability Movements (Account 2310)
CREATE TABLE IF NOT EXISTS re_deposit_movements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  lease_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  movement_type TEXT NOT NULL
    CHECK (movement_type IN ('HOLD', 'APPLY_TO_INVOICE', 'APPLY_TO_DAMAGE', 'REFUND')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('mpesa', 'cash', 'bank')),
  reference TEXT,
  invoice_id TEXT,
  entry_date TEXT NOT NULL,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_deposit_moves_lease
  ON re_deposit_movements (business_id, lease_id, entry_date DESC);

-- 9. Rent, Utility & Service Charge Invoices
CREATE TABLE IF NOT EXISTS re_invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  invoice_no TEXT NOT NULL,
  property_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  invoice_kind TEXT NOT NULL DEFAULT 'RENT'
    CHECK (invoice_kind IN ('RENT', 'UTILITY', 'SERVICE_CHARGE', 'MAINTENANCE_RECOVERY')),
  source TEXT NOT NULL DEFAULT 'MANUAL'
    CHECK (source IN ('MANUAL', 'JOB_AUTO', 'UTILITY', 'SERVICE_CHARGE', 'MAINTENANCE')),
  rent_minor INTEGER NOT NULL DEFAULT 0 CHECK (rent_minor >= 0),
  service_charge_minor INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
  utility_minor INTEGER NOT NULL DEFAULT 0 CHECK (utility_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'PARTIAL', 'PAID', 'VOID')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, invoice_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_invoices_biz_period
  ON re_invoices (business_id, period_ym DESC, status, due_date ASC);

CREATE INDEX IF NOT EXISTS idx_re_invoices_lease
  ON re_invoices (business_id, lease_id, period_ym DESC);

-- 10. Rent & Invoice Payments
CREATE TABLE IF NOT EXISTS re_payments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  receipt_no TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('mpesa', 'cash', 'bank')),
  payment_reference TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_payments_biz_date
  ON re_payments (business_id, payment_date DESC, created_at DESC);

-- 11. Utility Meter Readings
CREATE TABLE IF NOT EXISTS re_meter_readings (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  property_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  lease_id TEXT,
  utility_type TEXT NOT NULL DEFAULT 'WATER'
    CHECK (utility_type IN ('WATER', 'ELECTRICITY', 'GAS', 'OTHER')),
  meter_no TEXT,
  period_ym TEXT NOT NULL,
  reading_date TEXT NOT NULL,
  previous_reading INTEGER NOT NULL DEFAULT 0 CHECK (previous_reading >= 0),
  current_reading INTEGER NOT NULL DEFAULT 0 CHECK (current_reading >= 0),
  consumption_units INTEGER NOT NULL DEFAULT 0 CHECK (consumption_units >= 0),
  rate_per_unit_minor INTEGER NOT NULL DEFAULT 0 CHECK (rate_per_unit_minor >= 0),
  total_charge_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_charge_minor >= 0),
  status TEXT NOT NULL DEFAULT 'RECORDED'
    CHECK (status IN ('RECORDED', 'BILLED')),
  invoice_id TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_meters_unit_period
  ON re_meter_readings (business_id, unit_id, period_ym DESC, reading_date DESC);

-- 12. Service Charge Allocation Pools
CREATE TABLE IF NOT EXISTS re_service_charge_pools (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  property_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  description TEXT NOT NULL,
  allocation_method TEXT NOT NULL DEFAULT 'EQUAL'
    CHECK (allocation_method IN ('EQUAL', 'AREA_SQFT', 'FIXED_UNIT')),
  total_pool_minor INTEGER NOT NULL CHECK (total_pool_minor > 0),
  allocated_units_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'BILLED'
    CHECK (status IN ('DRAFT', 'BILLED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_sc_pools_prop
  ON re_service_charge_pools (business_id, property_id, period_ym DESC);

-- 13. Arrears Reminders Log
CREATE TABLE IF NOT EXISTS re_arrears_reminders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  invoice_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'SMS'
    CHECK (channel IN ('SMS', 'EMAIL', 'WHATSAPP', 'CALL')),
  recipient TEXT,
  message TEXT NOT NULL,
  balance_at_send_minor INTEGER NOT NULL DEFAULT 0,
  job_id TEXT,
  idempotency_key TEXT NOT NULL,
  sent_by TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_reminders_inv
  ON re_arrears_reminders (business_id, invoice_id, sent_at DESC);

-- 14. Maintenance Requests
CREATE TABLE IF NOT EXISTS re_maintenance_requests (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  request_no TEXT NOT NULL,
  property_id TEXT NOT NULL,
  unit_id TEXT,
  lease_id TEXT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'PLUMBING'
    CHECK (category IN ('PLUMBING', 'ELECTRICAL', 'STRUCTURAL', 'PAINTING', 'SECURITY', 'CLEANING', 'APPLIANCE', 'OTHER')),
  priority TEXT NOT NULL DEFAULT 'MEDIUM'
    CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  reported_date TEXT NOT NULL,
  completed_date TEXT,
  vendor_name TEXT,
  estimated_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_minor >= 0),
  actual_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (actual_cost_minor >= 0),
  charge_to TEXT NOT NULL DEFAULT 'LANDLORD'
    CHECK (charge_to IN ('LANDLORD', 'TENANT', 'MANAGEMENT')),
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('mpesa', 'cash', 'bank', 'credit')),
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  invoice_id TEXT,
  journal_id TEXT,
  landlord_statement_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, request_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_maint_prop_status
  ON re_maintenance_requests (business_id, property_id, status, reported_date DESC);

-- 15. Landlord Statements with Agent Commission
CREATE TABLE IF NOT EXISTS re_landlord_statements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  statement_no TEXT NOT NULL,
  landlord_id TEXT NOT NULL,
  property_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  gross_rent_collected_minor INTEGER NOT NULL DEFAULT 0,
  service_charge_collected_minor INTEGER NOT NULL DEFAULT 0,
  maintenance_deduction_minor INTEGER NOT NULL DEFAULT 0,
  commission_bps INTEGER NOT NULL DEFAULT 0 CHECK (commission_bps >= 0 AND commission_bps <= 10000),
  agent_commission_minor INTEGER NOT NULL DEFAULT 0,
  rental_tax_withheld_minor INTEGER NOT NULL DEFAULT 0,
  net_payable_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'POSTED'
    CHECK (status IN ('DRAFT', 'POSTED', 'SETTLED')),
  accrual_journal_id TEXT,
  settlement_method TEXT,
  settlement_reference TEXT,
  settlement_date TEXT,
  settlement_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, statement_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_landlord_stmt_biz
  ON re_landlord_statements (business_id, period_ym DESC, status);

-- 16. Configurable Rental Income Tax Assessments
CREATE TABLE IF NOT EXISTS re_tax_assessments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  period_ym TEXT NOT NULL,
  residential_rent_minor INTEGER NOT NULL DEFAULT 0,
  commercial_rent_minor INTEGER NOT NULL DEFAULT 0,
  residential_rate_bps INTEGER NOT NULL DEFAULT 0,
  commercial_rate_bps INTEGER NOT NULL DEFAULT 0,
  annualized_residential_minor INTEGER NOT NULL DEFAULT 0,
  annual_min_threshold_minor INTEGER NOT NULL DEFAULT 0,
  annual_max_threshold_minor INTEGER NOT NULL DEFAULT 0,
  residential_tax_minor INTEGER NOT NULL DEFAULT 0,
  commercial_tax_minor INTEGER NOT NULL DEFAULT 0,
  total_tax_minor INTEGER NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  posted_to_ledger INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_re_tax_assess_biz
  ON re_tax_assessments (business_id, period_ym DESC, created_at DESC);

-- 17. Expand jobs.type CHECK constraint to support real_estate_rent_invoicing
CREATE TABLE IF NOT EXISTS jobs_v5 (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  type TEXT NOT NULL CHECK (
    type IN (
      'etims_submit',
      'notify_email',
      'notify_sms',
      'report_generate',
      'stock_sync',
      'affiliate_reconcile',
      'forecast_ingest',
      'recurring_journal',
      'gl_integrity_check',
      'schedule_release',
      'fixed_asset_depreciation',
      'real_estate_rent_invoicing'
    )
  ),
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'completed', 'failed', 'dead_letter')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_run_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  last_error TEXT,
  result_json TEXT,
  locked_by TEXT,
  locked_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, type, idempotency_key)
);

INSERT OR IGNORE INTO jobs_v5 (
  id, business_id, branch_id, type, payload, status, attempts, max_attempts,
  next_run_at, idempotency_key, last_error, result_json, locked_by, locked_at,
  completed_at, created_at, updated_at
)
SELECT
  id, business_id, branch_id, type, payload, status, attempts, max_attempts,
  next_run_at, idempotency_key, last_error, result_json, locked_by, locked_at,
  completed_at, created_at, updated_at
FROM jobs;

DROP TABLE jobs;
ALTER TABLE jobs_v5 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);
