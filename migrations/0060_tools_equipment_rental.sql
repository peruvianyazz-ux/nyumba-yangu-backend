-- 0060_tools_equipment_rental.sql
-- Tools & Equipment Rental ERP:
-- 1) Equipment register with serial numbers, hourly/daily/weekly rates & fixed-asset links
-- 2) Availability calendar overlap checks, rental contracts & refundable deposits held as liabilities (2310)
-- 3) Return inspections with damage/cleaning/late charges & consumables sold alongside
-- 4) Preventive maintenance schedules, meter readings & maintenance cost journals (5235)
-- 5) Effective-dated rental policy rules (NEEDS_VERIFICATION until verified by owner/accountant)

-- 1. Seed COA accounts for Equipment Rental deposits, hire/damage revenue, and maintenance expense
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2310', 'Tool & Equipment Rental Deposits Held', 'LIABILITY', 'CREDIT', 'deposit', 'tools_rental', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4025', 'Tool & Equipment Hire Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'tools_rental', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4027', 'Rental Damage, Cleaning & Late Fee Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'tools_rental', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5235', 'Equipment Maintenance & Repairs Expense', 'EXPENSE', 'DEBIT', 'fixed_opex', 'tools_rental', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_system_roles (
  business_id, role_key, account_code, verification_status, updated_at
)
SELECT b.id, 'security_deposits', '2310', 'NEEDS_VERIFICATION', b.created_at
FROM businesses b
WHERE b.business_type = 'Utilities & Tools';

-- 2. Effective-dated Equipment Rental Policy Rules
CREATE TABLE IF NOT EXISTS rental_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'DEFAULT_RENTAL_TAX_TY_CD',
      'DEFAULT_DAMAGE_TAX_TY_CD',
      'DEFAULT_DEPOSIT_PCT_BPS',
      'LATE_FEE_PCT_PER_DAY_BPS',
      'MAINTENANCE_ALERT_LEAD_HOURS',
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

CREATE INDEX IF NOT EXISTS idx_rental_policy_lookup
  ON rental_policy_rules (business_id, branch_id, rule_key, active, effective_from DESC);

-- Seed conservative default policy rows marked NEEDS_VERIFICATION
INSERT OR IGNORE INTO rental_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'rpol_tax_' || b.id, b.id, 'main', 'DEFAULT_RENTAL_TAX_TY_CD', 0, 'B', '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default VAT code for tool/equipment hire (verify tax status)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO rental_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'rpol_dtax_' || b.id, b.id, 'main', 'DEFAULT_DAMAGE_TAX_TY_CD', 0, 'B', '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default VAT code for damage/cleaning/late fees (verify tax status)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO rental_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'rpol_dep_' || b.id, b.id, 'main', 'DEFAULT_DEPOSIT_PCT_BPS', 5000, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default refundable deposit ratio when equipment deposit is 0 (5000 bps = 50%, verify shop policy)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO rental_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'rpol_late_' || b.id, b.id, 'main', 'LATE_FEE_PCT_PER_DAY_BPS', 10000, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default daily late surcharge in bps of daily rate (10000 bps = 100%, verify shop policy)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO rental_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'rpol_maint_' || b.id, b.id, 'main', 'MAINTENANCE_ALERT_LEAD_HOURS', 25, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Preventive service due-soon lead threshold in meter hours (verify per OEM manual)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO rental_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'rpol_acct_' || b.id, b.id, 'main', 'DEPOSIT_LIABILITY_ACCOUNT_CODE', 2310, '2310', '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Liability account holding refundable customer equipment deposits', b.created_at, b.created_at
FROM businesses b;

-- 3. Serialized Rental Equipment Register
CREATE TABLE IF NOT EXISTS rental_equipment (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  equipment_code TEXT NOT NULL,
  serial_no TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Power Tools',
  brand_model TEXT,
  hourly_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (hourly_rate_minor >= 0),
  daily_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (daily_rate_minor >= 0),
  weekly_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (weekly_rate_minor >= 0),
  deposit_minor INTEGER NOT NULL DEFAULT 0 CHECK (deposit_minor >= 0),
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  meter_unit TEXT NOT NULL DEFAULT 'HOURS'
    CHECK (meter_unit IN ('HOURS', 'CYCLES', 'KM', 'DAYS')),
  current_meter_reading REAL NOT NULL DEFAULT 0 CHECK (current_meter_reading >= 0),
  maintenance_interval_meter REAL NOT NULL DEFAULT 100 CHECK (maintenance_interval_meter >= 0),
  next_maintenance_meter REAL NOT NULL DEFAULT 100 CHECK (next_maintenance_meter >= 0),
  maintenance_interval_days INTEGER NOT NULL DEFAULT 90 CHECK (maintenance_interval_days >= 0),
  next_maintenance_date TEXT,
  purchase_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (purchase_cost_minor >= 0),
  fixed_asset_id TEXT,
  sku_id TEXT,
  status TEXT NOT NULL DEFAULT 'AVAILABLE'
    CHECK (status IN ('AVAILABLE', 'RESERVED', 'RENTED_OUT', 'MAINTENANCE', 'RETIRED')),
  condition_grade TEXT NOT NULL DEFAULT 'GOOD'
    CHECK (condition_grade IN ('EXCELLENT', 'GOOD', 'FAIR', 'NEEDS_REPAIR')),
  notes TEXT,
  idempotency_key TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, serial_no),
  UNIQUE (business_id, equipment_code)
);

CREATE INDEX IF NOT EXISTS idx_rental_equipment_biz
  ON rental_equipment (business_id, branch_id, status, category, name);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rental_equipment_idem
  ON rental_equipment (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rental_equipment_fa
  ON rental_equipment (business_id, fixed_asset_id);

-- 4. Rental Contracts (Reservations, Active Dispatch, Settlement)
CREATE TABLE IF NOT EXISTS rental_contracts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  contract_no TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_id_no TEXT,
  site_location TEXT,
  rate_unit TEXT NOT NULL DEFAULT 'DAY'
    CHECK (rate_unit IN ('HOUR', 'DAY', 'WEEK')),
  rate_qty INTEGER NOT NULL DEFAULT 1 CHECK (rate_qty > 0),
  unit_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_rate_minor >= 0),
  start_at TEXT NOT NULL,
  due_return_at TEXT NOT NULL,
  actual_return_at TEXT,
  checkout_meter_reading REAL NOT NULL DEFAULT 0,
  return_meter_reading REAL,
  rental_subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  rental_total_minor INTEGER NOT NULL DEFAULT 0,
  consumables_total_minor INTEGER NOT NULL DEFAULT 0,
  damage_fee_minor INTEGER NOT NULL DEFAULT 0,
  cleaning_fee_minor INTEGER NOT NULL DEFAULT 0,
  late_fee_minor INTEGER NOT NULL DEFAULT 0,
  deposit_required_minor INTEGER NOT NULL DEFAULT 0,
  deposit_held_minor INTEGER NOT NULL DEFAULT 0,
  deposit_applied_minor INTEGER NOT NULL DEFAULT 0,
  deposit_refunded_minor INTEGER NOT NULL DEFAULT 0,
  deposit_method TEXT NOT NULL DEFAULT 'mpesa',
  settlement_method TEXT,
  payment_reference TEXT,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  status TEXT NOT NULL DEFAULT 'ACTIVE_OUT'
    CHECK (status IN ('RESERVED', 'ACTIVE_OUT', 'RETURNED_SETTLED', 'CANCELLED')),
  checkout_journal_id TEXT,
  settlement_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, contract_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_rental_contracts_equip_window
  ON rental_contracts (business_id, equipment_id, status, start_at, due_return_at);

CREATE INDEX IF NOT EXISTS idx_rental_contracts_biz_status
  ON rental_contracts (business_id, branch_id, status, created_at DESC);

-- 5. Consumables Sold Alongside Rental Contracts
CREATE TABLE IF NOT EXISTS rental_contract_consumables (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  contract_id TEXT NOT NULL,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit TEXT NOT NULL DEFAULT 'unit(s)',
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  net_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  cogs_minor INTEGER NOT NULL DEFAULT 0,
  settled INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  idempotency_key TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rental_consumables_contract
  ON rental_contract_consumables (business_id, contract_id, created_at ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rental_consumables_idem
  ON rental_contract_consumables (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 6. Checkout & Return Inspections with Damage Charges
CREATE TABLE IF NOT EXISTS rental_inspections (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  contract_id TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  inspection_type TEXT NOT NULL CHECK (inspection_type IN ('CHECKOUT', 'RETURN')),
  inspector_name TEXT NOT NULL,
  meter_reading REAL NOT NULL DEFAULT 0,
  condition_grade TEXT NOT NULL DEFAULT 'GOOD'
    CHECK (condition_grade IN ('EXCELLENT', 'GOOD', 'FAIR', 'NEEDS_REPAIR')),
  checklist_json TEXT NOT NULL DEFAULT '{}',
  damage_notes TEXT,
  damage_charge_minor INTEGER NOT NULL DEFAULT 0,
  cleaning_fee_minor INTEGER NOT NULL DEFAULT 0,
  late_fee_minor INTEGER NOT NULL DEFAULT 0,
  requires_maintenance INTEGER NOT NULL DEFAULT 0,
  inspected_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_rental_inspections_contract
  ON rental_inspections (business_id, contract_id, inspected_at DESC);

-- 7. Equipment Meter Readings History
CREATE TABLE IF NOT EXISTS rental_meter_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  equipment_id TEXT NOT NULL,
  contract_id TEXT,
  reading_value REAL NOT NULL DEFAULT 0,
  delta_value REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'MANUAL'
    CHECK (source IN ('CONTRACT_OUT', 'CONTRACT_RETURN', 'MANUAL', 'MAINTENANCE')),
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_rental_meter_logs_equip
  ON rental_meter_logs (business_id, equipment_id, recorded_at DESC);

-- 8. Preventive & Repair Maintenance Schedules & Work Orders
CREATE TABLE IF NOT EXISTS rental_maintenance_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  equipment_id TEXT NOT NULL,
  contract_id TEXT,
  maintenance_type TEXT NOT NULL DEFAULT 'PREVENTIVE'
    CHECK (maintenance_type IN ('PREVENTIVE', 'REPAIR', 'CALIBRATION', 'INSPECTION')),
  description TEXT NOT NULL,
  vendor_name TEXT,
  parts_cost_minor INTEGER NOT NULL DEFAULT 0,
  labor_cost_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  payment_method TEXT NOT NULL DEFAULT 'cash',
  meter_at_service REAL NOT NULL DEFAULT 0,
  scheduled_date TEXT NOT NULL,
  completed_date TEXT,
  next_due_meter REAL,
  next_due_date TEXT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED'
    CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_rental_maint_equip
  ON rental_maintenance_logs (business_id, equipment_id, status, scheduled_date DESC);
