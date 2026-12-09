-- 0051_salon_services.sql
-- Salon & Professional Services Domain:
--   * Effective-dated policy, tax & commission rules (all seed rows marked NEEDS_VERIFICATION)
--   * Service catalogues with durations, prices & backbar product consumables
--   * Staff directory, chairs/stations & staff calendars/schedules
--   * Packages & memberships with session/monetary balances & redemptions
--   * Appointments with booking, rescheduling, deposits, completion & no-show tracking
--   * Backbar product consumption logs & stylist commission accruals
-- All ledger monetary amounts are stored as integer minor units (*_minor).

-- 1. Ensure Salon & Services COA accounts exist for existing businesses
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', 'DEBIT',
  '1200', 3, 'inventory', 'core', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '2200', 'Staff Wages & Commission Liability', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'payroll_liability', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2300', 'Unearned / Deferred Revenue', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2295', 3, 'deferred_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4020', 'Service, Route & Subscription Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4025', 'Chair & Mobile Call-Out Service Fees', 'REVENUE', 'CREDIT', 'CREDIT',
  '4020', 3, 'operating_revenue', 'services', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5010', 'Cost of Goods Sold (COGS)', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5215', 'Stylist & Technician Commission Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5210', 3, 'operating_opex', 'services', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-dated Salon & Services operational policy rules
CREATE TABLE IF NOT EXISTS salon_policy_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'DEFAULT_TAX_CODE',
      'DEFAULT_DEPOSIT_BPS',
      'NO_SHOW_FORFEIT_DEPOSIT',
      'DEFAULT_COMMISSION_BPS',
      'REBOOK_REMINDER_LEAD_DAYS',
      'OPEN_MINUTES_PER_DAY',
      'SERVICE_REVENUE_ACCOUNT',
      'DEFERRED_REVENUE_ACCOUNT',
      'COMMISSION_EXPENSE_ACCOUNT'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  value_text TEXT,
  unit TEXT NOT NULL DEFAULT 'bps',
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

CREATE INDEX IF NOT EXISTS idx_salon_policy_lookup
  ON salon_policy_rules (business_id, rule_key, branch_id, active, effective_from DESC);

-- 3. Effective-dated Salon tax rules (never hardcoded regulatory rates)
CREATE TABLE IF NOT EXISTS salon_tax_rules (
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

CREATE INDEX IF NOT EXISTS idx_salon_tax_rules_lookup
  ON salon_tax_rules (business_id, tax_code, branch_id, active, effective_from DESC);

-- 4. Service Catalogue with durations, prices, rebooking cadence & consumables
CREATE TABLE IF NOT EXISTS salon_services (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  service_code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Hair & Styling',
  duration_mins INTEGER NOT NULL DEFAULT 60 CHECK (duration_mins > 0),
  price_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  tax_code TEXT NOT NULL DEFAULT 'SALON_STD',
  station_type TEXT NOT NULL DEFAULT 'CHAIR',
  default_commission_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_commission_bps >= 0 AND default_commission_bps <= 10000),
  rebook_interval_days INTEGER NOT NULL DEFAULT 28 CHECK (rebook_interval_days >= 0),
  std_consumable_cost_minor INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_services_idem
  ON salon_services (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_salon_services_active
  ON salon_services (business_id, branch_id, active, category);

CREATE TABLE IF NOT EXISTS salon_service_consumables (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  material_sku_id TEXT NOT NULL,
  material_sku_code TEXT NOT NULL,
  material_sku_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'ml',
  qty_per_service_milli INTEGER NOT NULL CHECK (qty_per_service_milli > 0),
  std_unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (std_unit_cost_minor >= 0),
  is_optional INTEGER NOT NULL DEFAULT 0 CHECK (is_optional IN (0, 1)),
  notes TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_salon_service_consumables_parent
  ON salon_service_consumables (business_id, service_id);

-- 5. Salon Staff & Chairs / Stations
CREATE TABLE IF NOT EXISTS salon_staff (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  staff_code TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  role_title TEXT NOT NULL DEFAULT 'Stylist',
  phone TEXT,
  base_commission_bps INTEGER NOT NULL DEFAULT 0 CHECK (base_commission_bps >= 0 AND base_commission_bps <= 10000),
  hourly_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (hourly_cost_minor >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_staff_idem
  ON salon_staff (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_salon_staff_branch
  ON salon_staff (business_id, branch_id, active);

CREATE TABLE IF NOT EXISTS salon_stations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  station_code TEXT NOT NULL,
  station_name TEXT NOT NULL,
  station_type TEXT NOT NULL DEFAULT 'CHAIR',
  hourly_overhead_minor INTEGER NOT NULL DEFAULT 0 CHECK (hourly_overhead_minor >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_stations_code
  ON salon_stations (business_id, branch_id, station_code);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_stations_idem
  ON salon_stations (business_id, idempotency_key);

-- 6. Staff Calendars / Availability Schedules
CREATE TABLE IF NOT EXISTS salon_staff_schedules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  staff_id TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  station_id TEXT,
  station_code TEXT,
  schedule_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'AVAILABLE'
    CHECK (status IN ('AVAILABLE', 'ON_LEAVE', 'BLOCKED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_schedules_idem
  ON salon_staff_schedules (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_salon_schedules_date
  ON salon_staff_schedules (business_id, branch_id, schedule_date ASC, staff_id);

-- 7. Effective-dated Commission Structures per Staff & Service
CREATE TABLE IF NOT EXISTS salon_commission_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  staff_id TEXT NOT NULL DEFAULT '*',
  service_id TEXT NOT NULL DEFAULT '*',
  commission_type TEXT NOT NULL DEFAULT 'PERCENT_BPS'
    CHECK (commission_type IN ('PERCENT_BPS', 'FLAT_MINOR')),
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  flat_minor INTEGER NOT NULL DEFAULT 0 CHECK (flat_minor >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_comm_rules_idem
  ON salon_commission_rules (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_salon_comm_rules_lookup
  ON salon_commission_rules (business_id, active, staff_id, service_id, effective_from DESC);

-- 8. Packages & Memberships with Balances & Redemptions
CREATE TABLE IF NOT EXISTS salon_packages (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  package_code TEXT NOT NULL,
  name TEXT NOT NULL,
  package_type TEXT NOT NULL DEFAULT 'SESSION_PACK'
    CHECK (package_type IN ('SESSION_PACK', 'MEMBERSHIP')),
  service_id TEXT,
  service_name TEXT,
  total_sessions INTEGER NOT NULL DEFAULT 1 CHECK (total_sessions >= 0),
  price_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  credit_value_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_value_minor >= 0),
  validity_days INTEGER NOT NULL DEFAULT 90 CHECK (validity_days > 0),
  tax_code TEXT NOT NULL DEFAULT 'SALON_STD',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_packages_idem
  ON salon_packages (business_id, idempotency_key);

CREATE TABLE IF NOT EXISTS salon_customer_packages (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  package_id TEXT NOT NULL,
  package_name TEXT NOT NULL,
  package_type TEXT NOT NULL DEFAULT 'SESSION_PACK'
    CHECK (package_type IN ('SESSION_PACK', 'MEMBERSHIP')),
  service_id TEXT,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  total_sessions INTEGER NOT NULL DEFAULT 1 CHECK (total_sessions >= 0),
  remaining_sessions INTEGER NOT NULL DEFAULT 1 CHECK (remaining_sessions >= 0),
  purchase_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price_minor >= 0),
  balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'EXHAUSTED', 'EXPIRED', 'CANCELLED')),
  purchase_journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_cust_pkg_idem
  ON salon_customer_packages (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_salon_cust_pkg_phone
  ON salon_customer_packages (business_id, customer_phone, status);

-- 9. Appointments (Booking, Rescheduling, Deposits, Completion, No-Show)
CREATE TABLE IF NOT EXISTS salon_appointments (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  appointment_no TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_email TEXT,
  staff_id TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  station_id TEXT,
  station_code TEXT,
  appointment_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  duration_mins INTEGER NOT NULL DEFAULT 60 CHECK (duration_mins > 0),
  status TEXT NOT NULL DEFAULT 'BOOKED'
    CHECK (status IN ('BOOKED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW')),
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  package_redeemed_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  deposit_required_minor INTEGER NOT NULL DEFAULT 0,
  deposit_paid_minor INTEGER NOT NULL DEFAULT 0,
  balance_due_minor INTEGER NOT NULL DEFAULT 0,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  product_cogs_minor INTEGER NOT NULL DEFAULT 0,
  commission_minor INTEGER NOT NULL DEFAULT 0,
  staff_labour_cost_minor INTEGER NOT NULL DEFAULT 0,
  station_overhead_minor INTEGER NOT NULL DEFAULT 0,
  net_profit_minor INTEGER NOT NULL DEFAULT 0,
  vendor_sale_id TEXT,
  deposit_journal_id TEXT,
  sale_journal_id TEXT,
  cogs_journal_id TEXT,
  commission_journal_id TEXT,
  no_show_journal_id TEXT,
  rebook_reminder_job_id TEXT,
  tax_code TEXT NOT NULL DEFAULT 'SALON_STD',
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  rescheduled_from_date TEXT,
  rescheduled_from_time TEXT,
  reschedule_count INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  no_show_at TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_appts_idem
  ON salon_appointments (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_appts_no
  ON salon_appointments (business_id, appointment_no);

CREATE INDEX IF NOT EXISTS idx_salon_appts_date_staff
  ON salon_appointments (business_id, branch_id, appointment_date DESC, staff_id, status);

CREATE INDEX IF NOT EXISTS idx_salon_appts_cust_phone
  ON salon_appointments (business_id, customer_phone, appointment_date DESC);

CREATE TABLE IF NOT EXISTS salon_appointment_services (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  appointment_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  service_name TEXT NOT NULL,
  duration_mins INTEGER NOT NULL DEFAULT 60 CHECK (duration_mins > 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  line_total_minor INTEGER NOT NULL DEFAULT 0,
  commission_bps INTEGER NOT NULL DEFAULT 0,
  commission_minor INTEGER NOT NULL DEFAULT 0,
  consumable_cost_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_salon_appt_services_parent
  ON salon_appointment_services (business_id, appointment_id);

CREATE TABLE IF NOT EXISTS salon_appointment_deposits (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  appointment_id TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('cash', 'mpesa', 'bank')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  payment_ref TEXT,
  status TEXT NOT NULL DEFAULT 'HELD'
    CHECK (status IN ('HELD', 'APPLIED', 'FORFEITED', 'REFUNDED')),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_deposits_idem
  ON salon_appointment_deposits (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_salon_deposits_appt
  ON salon_appointment_deposits (business_id, appointment_id, status);

CREATE TABLE IF NOT EXISTS salon_package_redemptions (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_package_id TEXT NOT NULL,
  appointment_id TEXT NOT NULL,
  sessions_used INTEGER NOT NULL DEFAULT 1 CHECK (sessions_used >= 0),
  redeemed_minor INTEGER NOT NULL DEFAULT 0 CHECK (redeemed_minor >= 0),
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_salon_pkg_red_idem
  ON salon_package_redemptions (business_id, idempotency_key);

CREATE TABLE IF NOT EXISTS salon_service_consumptions (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  appointment_id TEXT NOT NULL,
  appointment_date TEXT NOT NULL,
  service_id TEXT NOT NULL,
  material_sku_id TEXT NOT NULL,
  material_sku_code TEXT NOT NULL,
  material_sku_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'ml',
  theoretical_qty_milli INTEGER NOT NULL DEFAULT 0,
  actual_qty_milli INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_salon_consumptions_appt
  ON salon_service_consumptions (business_id, appointment_id);

CREATE TABLE IF NOT EXISTS salon_commission_entries (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  appointment_id TEXT NOT NULL,
  appointment_date TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  service_id TEXT NOT NULL,
  service_name TEXT NOT NULL,
  gross_service_minor INTEGER NOT NULL DEFAULT 0,
  commission_bps INTEGER NOT NULL DEFAULT 0,
  commission_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACCRUED' CHECK (status IN ('ACCRUED', 'PAID', 'REVERSED')),
  journal_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_salon_comm_entries_staff_date
  ON salon_commission_entries (business_id, staff_id, appointment_date DESC);

-- ============================================================================
-- SEED DEFAULT EFFECTIVE-DATED POLICY & TAX RULES (ALL MARKED NEEDS_VERIFICATION)
-- ============================================================================

INSERT OR IGNORE INTO salon_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'spr_' || b.id || '_taxcode', b.id, '*', 'DEFAULT_TAX_CODE', 0, 'SALON_STD', 'code',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default tax rule code for salon services (verify rate in salon_tax_rules)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO salon_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'spr_' || b.id || '_dep', b.id, '*', 'DEFAULT_DEPOSIT_BPS', 0, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default appointment booking deposit percentage in bps (0 until verified)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO salon_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'spr_' || b.id || '_noshow', b.id, '*', 'NO_SHOW_FORFEIT_DEPOSIT', 1, NULL, 'bool',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Forfeit held deposit to revenue on NO_SHOW (1=yes, 0=no; verify salon policy)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO salon_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'spr_' || b.id || '_comm', b.id, '*', 'DEFAULT_COMMISSION_BPS', 0, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Fallback stylist commission rate in bps when no staff/service rule matches (0 until verified)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO salon_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'spr_' || b.id || '_rebook', b.id, '*', 'REBOOK_REMINDER_LEAD_DAYS', 28, NULL, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default days after completed appointment to schedule rebooking reminder job', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO salon_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'spr_' || b.id || '_openmins', b.id, '*', 'OPEN_MINUTES_PER_DAY', 600, NULL, 'mins',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Standard chair/station available minutes per operating day (600 mins = 10h; verify salon hours)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO salon_tax_rules (
  id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive, output_account_code,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'str_' || b.id || '_std', b.id, '*', 'SALON_STD', 'Standard Salon & Service Tax (Verify Rate)', 0, 1, '2100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder 0 bps tax row; configure verified KRA VAT rate before production use', 'system_seed', b.created_at, b.created_at
FROM businesses b;
