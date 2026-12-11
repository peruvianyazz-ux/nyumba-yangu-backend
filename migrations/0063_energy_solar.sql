-- 0063_energy_solar.sql
-- Energy, Fuel, LPG & Solar Engineering ERP:
-- 1) COA accounts for PAYG Receivables (1120), Energy Stock (1210), Solar WIP (1345),
--    LPG Cylinder Deposit Liability (2310), Warranty Reserve (2400),
--    Solar Installation & O&M Revenue (4025), Fuel & LPG Forecourt Revenue (4026),
--    PAYG Finance & Late Fee Revenue (4027), Solar BOM COGS (5025), Fuel Variance & Warranty Cost (5235)
-- 2) Effective-dated Energy & Solar policy rules (all seeded rows marked NEEDS_VERIFICATION)
-- 3) Regulator licences register (EPRA, KEBS, NEMA, KRA — marked NEEDS_VERIFICATION)
-- 4) Solar BOM quotations & bill-of-materials lines (panel Wp, inverter kVA, battery kWh)
-- 5) Installation projects, milestones & technician labour logs
-- 6) Serialised equipment & warranty registers + warranty claims
-- 7) Maintenance contracts & periodic service visits
-- 8) PAYG instalment plans, schedules & payments with automatic arrears handling
-- 9) LPG cylinder stock & refundable deposit liability ledger (2310)
-- 10) Fuel pumps & meter shift reconciliations
-- 11) Saved Payback / ROI / LCOE assumption scenarios

-- 1. Seed COA accounts for Energy & Solar
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1120', 'PAYG Solar Installment Receivables', 'ASSET', 'DEBIT', 'receivable', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1210', 'LPG Cylinders, Fuel & Solar Kit Stock', 'ASSET', 'DEBIT', 'inventory', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1345', 'Solar Installation WIP Inventory', 'ASSET', 'DEBIT', 'inventory', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2310', 'LPG Cylinder Deposit Liability', 'LIABILITY', 'CREDIT', 'deposit', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2400', 'Solar Equipment Warranty Reserve', 'LIABILITY', 'CREDIT', 'provision', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4025', 'Solar Installation & Maintenance Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4026', 'Fuel & LPG Forecourt Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4027', 'PAYG Finance & Late Fee Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5025', 'Solar BOM & Installation COGS', 'EXPENSE', 'DEBIT', 'cogs', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5235', 'Fuel Pump Variance & Warranty Cost', 'EXPENSE', 'DEBIT', 'operating_expense', 'energy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_system_roles (
  business_id, role_key, account_code, verification_status, updated_at
)
SELECT b.id, 'installment_receivables', '1120', 'NEEDS_VERIFICATION', b.created_at
FROM businesses b
WHERE b.business_type = 'Energy';

INSERT OR IGNORE INTO coa_system_roles (
  business_id, role_key, account_code, verification_status, updated_at
)
SELECT b.id, 'security_deposits', '2310', 'NEEDS_VERIFICATION', b.created_at
FROM businesses b
WHERE b.business_type = 'Energy';

-- 2. Effective-dated Energy & Solar Policy Rules (NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS energy_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'ENERGY_SOLAR_VAT_RATE_BPS',
      'ENERGY_SOLAR_VAT_TAX_TY_CD',
      'ENERGY_FUEL_VAT_RATE_BPS',
      'ENERGY_LPG_VAT_RATE_BPS',
      'PAYG_GRACE_DAYS',
      'PAYG_ARREARS_LOCKOUT_DAYS',
      'PAYG_LATE_FEE_BPS',
      'LPG_DEFAULT_6KG_DEPOSIT_MINOR',
      'LPG_DEFAULT_13KG_DEPOSIT_MINOR',
      'LPG_DEFAULT_50KG_DEPOSIT_MINOR',
      'FUEL_PUMP_VARIANCE_TOLERANCE_BPS',
      'WARRANTY_PROVISION_BPS'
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

CREATE INDEX IF NOT EXISTS idx_energy_policy_lookup
  ON energy_policy_rules (business_id, branch_id, rule_key, active, effective_from DESC);

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_svat_' || b.id, b.id, 'main', 'ENERGY_SOLAR_VAT_RATE_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder solar equipment/installation VAT rate in bps (verify KRA exemption/rate status)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_svatcd_' || b.id, b.id, 'main', 'ENERGY_SOLAR_VAT_TAX_TY_CD', 0, 'C', '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder solar eTIMS tax classification code (NEEDS_VERIFICATION)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_fvat_' || b.id, b.id, 'main', 'ENERGY_FUEL_VAT_RATE_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder petroleum fuel VAT rate in bps (verify statutory Finance Act rate)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_lvat_' || b.id, b.id, 'main', 'ENERGY_LPG_VAT_RATE_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder LPG VAT rate in bps (verify statutory LPG exemption/rate)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_grace_' || b.id, b.id, 'main', 'PAYG_GRACE_DAYS', 3, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'PAYG arrears grace window in days before warning/late fee', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_lock_' || b.id, b.id, 'main', 'PAYG_ARREARS_LOCKOUT_DAYS', 7, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Days overdue after due date before automatic PAYG lockout triggers', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_latefee_' || b.id, b.id, 'main', 'PAYG_LATE_FEE_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'PAYG arrears late fee in bps of overdue amount (NEEDS_VERIFICATION)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_lpg6_' || b.id, b.id, 'main', 'LPG_DEFAULT_6KG_DEPOSIT_MINOR', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default refundable 6kg LPG cylinder deposit in minor units (NEEDS_VERIFICATION)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_lpg13_' || b.id, b.id, 'main', 'LPG_DEFAULT_13KG_DEPOSIT_MINOR', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default refundable 13kg LPG cylinder deposit in minor units (NEEDS_VERIFICATION)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_lpg50_' || b.id, b.id, 'main', 'LPG_DEFAULT_50KG_DEPOSIT_MINOR', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default refundable 50kg LPG cylinder deposit in minor units (NEEDS_VERIFICATION)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_fueltol_' || b.id, b.id, 'main', 'FUEL_PUMP_VARIANCE_TOLERANCE_BPS', 50, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Acceptable fuel pump shift cash/meter variance tolerance in bps (0.50% placeholder)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO energy_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'enpol_war_' || b.id, b.id, 'main', 'WARRANTY_PROVISION_BPS', 200, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Solar equipment warranty provision rate in bps (NEEDS_VERIFICATION)', b.created_at, b.created_at
FROM businesses b;

-- 3. Regulator Licences Register (EPRA, KEBS, NEMA, KRA — never invent licence numbers)
CREATE TABLE IF NOT EXISTS energy_regulator_licences (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  authority TEXT NOT NULL DEFAULT 'EPRA'
    CHECK (authority IN ('EPRA', 'KEBS', 'NEMA', 'KRA', 'COUNTY_FIRE', 'OTHER')),
  licence_category TEXT NOT NULL DEFAULT 'SOLAR_T2'
    CHECK (
      licence_category IN (
        'SOLAR_T1',
        'SOLAR_T2',
        'SOLAR_T3',
        'SOLAR_VENDOR',
        'SOLAR_CONTRACTOR',
        'PETROLEUM_RETAIL',
        'LPG_RETAIL',
        'LPG_BULK_FILLING',
        'METER_CALIBRATION',
        'EIA_NEMA',
        'OTHER'
      )
    ),
  licence_number TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION',
  holder_name TEXT NOT NULL,
  issued_date TEXT,
  expiry_date TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_licences_biz
  ON energy_regulator_licences (business_id, authority, expiry_date ASC);

-- 4. Solar System Quotations & BOM Lines
CREATE TABLE IF NOT EXISTS energy_solar_quotes (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  quote_no TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_email TEXT,
  site_location TEXT,
  system_type TEXT NOT NULL DEFAULT 'HYBRID'
    CHECK (system_type IN ('ON_GRID', 'HYBRID', 'OFF_GRID', 'SOLAR_PUMP', 'SOLAR_HEATER')),
  total_panel_wp INTEGER NOT NULL DEFAULT 0 CHECK (total_panel_wp >= 0),
  total_inverter_kva_x100 INTEGER NOT NULL DEFAULT 0 CHECK (total_inverter_kva_x100 >= 0),
  total_battery_kwh_x100 INTEGER NOT NULL DEFAULT 0 CHECK (total_battery_kwh_x100 >= 0),
  bom_subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (bom_subtotal_minor >= 0),
  labour_minor INTEGER NOT NULL DEFAULT 0 CHECK (labour_minor >= 0),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_minor >= 0),
  margin_bps INTEGER NOT NULL DEFAULT 0,
  valid_until TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'SENT', 'APPROVED', 'CONVERTED', 'REJECTED')),
  project_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, quote_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_quotes_biz
  ON energy_solar_quotes (business_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS energy_solar_quote_bom_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  quote_id TEXT NOT NULL,
  line_seq INTEGER NOT NULL,
  component_type TEXT NOT NULL DEFAULT 'PANEL'
    CHECK (
      component_type IN (
        'PANEL',
        'INVERTER',
        'BATTERY',
        'CHARGE_CONTROLLER',
        'MOUNTING_BOS',
        'CABLE_PROTECTION',
        'LABOUR',
        'OTHER'
      )
    ),
  item_name TEXT NOT NULL,
  brand_model TEXT,
  rated_wp INTEGER NOT NULL DEFAULT 0 CHECK (rated_wp >= 0),
  inverter_kva_x100 INTEGER NOT NULL DEFAULT 0 CHECK (inverter_kva_x100 >= 0),
  battery_kwh_x100 INTEGER NOT NULL DEFAULT 0 CHECK (battery_kwh_x100 >= 0),
  voltage_v INTEGER NOT NULL DEFAULT 0 CHECK (voltage_v >= 0),
  chemistry TEXT,
  mppt_spec TEXT,
  warranty_months INTEGER NOT NULL DEFAULT 12 CHECK (warranty_months >= 0),
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  line_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (line_cost_minor >= 0),
  line_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (line_total_minor >= 0),
  UNIQUE (quote_id, line_seq)
);

CREATE INDEX IF NOT EXISTS idx_energy_quote_bom_quote
  ON energy_solar_quote_bom_lines (business_id, quote_id, line_seq ASC);

-- 5. Installation Projects, Milestones & Labour Logs
CREATE TABLE IF NOT EXISTS energy_install_projects (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  project_no TEXT NOT NULL,
  quote_id TEXT,
  project_name TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  site_location TEXT,
  lead_technician TEXT,
  system_kwp_x100 INTEGER NOT NULL DEFAULT 0 CHECK (system_kwp_x100 >= 0),
  contract_value_minor INTEGER NOT NULL DEFAULT 0 CHECK (contract_value_minor >= 0),
  billed_minor INTEGER NOT NULL DEFAULT 0 CHECK (billed_minor >= 0),
  materials_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (materials_cost_minor >= 0),
  labour_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (labour_cost_minor >= 0),
  status TEXT NOT NULL DEFAULT 'PLANNED'
    CHECK (status IN ('PLANNED', 'MOBILIZED', 'IN_PROGRESS', 'COMMISSIONED', 'HANDED_OVER', 'ON_HOLD')),
  start_date TEXT NOT NULL,
  target_completion_date TEXT,
  commissioned_date TEXT,
  epra_compliance_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (epra_compliance_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  epra_cert_ref TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION',
  wip_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, project_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_projects_biz
  ON energy_install_projects (business_id, status, start_date DESC);

CREATE TABLE IF NOT EXISTS energy_install_milestones (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  project_id TEXT NOT NULL,
  milestone_seq INTEGER NOT NULL,
  title TEXT NOT NULL,
  billing_pct_bps INTEGER NOT NULL DEFAULT 0 CHECK (billing_pct_bps >= 0 AND billing_pct_bps <= 10000),
  amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  target_date TEXT,
  completed_date TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'COMPLETED', 'BILLED')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_milestones_proj
  ON energy_install_milestones (business_id, project_id, milestone_seq ASC);

CREATE TABLE IF NOT EXISTS energy_install_labour_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  project_id TEXT NOT NULL,
  technician_name TEXT NOT NULL,
  task_description TEXT NOT NULL,
  work_date TEXT NOT NULL,
  hours_x100 INTEGER NOT NULL DEFAULT 100 CHECK (hours_x100 > 0),
  hourly_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (hourly_rate_minor >= 0),
  total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_minor >= 0),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_labour_proj
  ON energy_install_labour_logs (business_id, project_id, work_date DESC);

-- 6. Equipment & Warranty Registers + Claims
CREATE TABLE IF NOT EXISTS energy_equipment_register (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  serial_no TEXT NOT NULL,
  equipment_type TEXT NOT NULL DEFAULT 'INVERTER'
    CHECK (
      equipment_type IN (
        'PANEL',
        'INVERTER',
        'BATTERY',
        'CHARGE_CONTROLLER',
        'SOLAR_PUMP',
        'FUEL_DISPENSER',
        'LPG_SCALE',
        'OTHER'
      )
    ),
  brand_model TEXT NOT NULL,
  rated_spec TEXT,
  project_id TEXT,
  customer_name TEXT,
  customer_phone TEXT,
  purchase_date TEXT,
  commission_date TEXT,
  warranty_months INTEGER NOT NULL DEFAULT 24 CHECK (warranty_months >= 0),
  warranty_expiry TEXT,
  supplier_name TEXT,
  status TEXT NOT NULL DEFAULT 'IN_STOCK'
    CHECK (status IN ('IN_STOCK', 'INSTALLED', 'UNDER_WARRANTY', 'CLAIM_OPEN', 'REPLACED', 'RETIRED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, serial_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_equip_biz
  ON energy_equipment_register (business_id, status, equipment_type, warranty_expiry ASC);

CREATE TABLE IF NOT EXISTS energy_warranty_claims (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  claim_no TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  issue_summary TEXT NOT NULL,
  claim_date TEXT NOT NULL,
  resolution_type TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (resolution_type IN ('PENDING', 'REPAIR', 'REPLACE', 'CREDIT', 'REJECTED')),
  replacement_serial_no TEXT,
  claim_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (claim_cost_minor >= 0),
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'RMA_SUBMITTED', 'RESOLVED', 'CLOSED')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, claim_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_claims_biz
  ON energy_warranty_claims (business_id, equipment_id, status, claim_date DESC);

-- 7. Maintenance Contracts & Service Visits
CREATE TABLE IF NOT EXISTS energy_maintenance_contracts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  contract_no TEXT NOT NULL,
  site_name TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  project_id TEXT,
  frequency TEXT NOT NULL DEFAULT 'QUARTERLY'
    CHECK (frequency IN ('MONTHLY', 'QUARTERLY', 'BIANNUAL', 'ANNUAL')),
  fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  sla_response_hours INTEGER NOT NULL DEFAULT 24 CHECK (sla_response_hours >= 1),
  start_date TEXT NOT NULL,
  end_date TEXT,
  next_service_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'PAUSED', 'EXPIRED', 'CANCELLED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, contract_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_maint_biz
  ON energy_maintenance_contracts (business_id, status, next_service_date ASC);

CREATE TABLE IF NOT EXISTS energy_maintenance_visits (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  contract_id TEXT NOT NULL,
  visit_no TEXT NOT NULL,
  visit_date TEXT NOT NULL,
  technician_name TEXT NOT NULL,
  findings TEXT NOT NULL,
  kwh_generation_check TEXT,
  payment_method TEXT NOT NULL DEFAULT 'invoice'
    CHECK (payment_method IN ('invoice', 'mpesa', 'cash', 'bank')),
  billed_minor INTEGER NOT NULL DEFAULT 0 CHECK (billed_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_visits_contract
  ON energy_maintenance_visits (business_id, contract_id, visit_date DESC);

-- 8. PAYG Instalment Plans & Automatic Arrears Handling
CREATE TABLE IF NOT EXISTS energy_payg_plans (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  account_no TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  equipment_serial TEXT,
  device_lock_id TEXT,
  principal_minor INTEGER NOT NULL CHECK (principal_minor > 0),
  deposit_minor INTEGER NOT NULL DEFAULT 0 CHECK (deposit_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_minor >= 0),
  financed_minor INTEGER NOT NULL DEFAULT 0 CHECK (financed_minor >= 0),
  installment_count INTEGER NOT NULL DEFAULT 12 CHECK (installment_count >= 1 AND installment_count <= 120),
  interval_days INTEGER NOT NULL DEFAULT 30 CHECK (interval_days >= 1 AND interval_days <= 366),
  installment_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (installment_amount_minor >= 0),
  paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  late_fee_accrued_minor INTEGER NOT NULL DEFAULT 0 CHECK (late_fee_accrued_minor >= 0),
  balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  grace_days INTEGER NOT NULL DEFAULT 3 CHECK (grace_days >= 0),
  lockout_days INTEGER NOT NULL DEFAULT 7 CHECK (lockout_days >= 0),
  late_fee_bps INTEGER NOT NULL DEFAULT 0 CHECK (late_fee_bps >= 0),
  arrears_days INTEGER NOT NULL DEFAULT 0 CHECK (arrears_days >= 0),
  lock_status TEXT NOT NULL DEFAULT 'UNLOCKED'
    CHECK (lock_status IN ('UNLOCKED', 'ARREARS_WARNING', 'LOCKED', 'PAID_OFF')),
  last_token_code TEXT,
  start_date TEXT NOT NULL,
  next_due_date TEXT,
  last_arrears_eval_at TEXT,
  origination_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, account_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_payg_biz
  ON energy_payg_plans (business_id, lock_status, next_due_date ASC);

CREATE TABLE IF NOT EXISTS energy_payg_installments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  plan_id TEXT NOT NULL,
  installment_seq INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  principal_due_minor INTEGER NOT NULL DEFAULT 0 CHECK (principal_due_minor >= 0),
  late_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (late_fee_minor >= 0),
  paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'DUE', 'OVERDUE', 'PAID')),
  UNIQUE (plan_id, installment_seq)
);

CREATE INDEX IF NOT EXISTS idx_energy_payg_inst_due
  ON energy_payg_installments (business_id, plan_id, due_date ASC);

CREATE TABLE IF NOT EXISTS energy_payg_payments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  receipt_no TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  late_fee_portion_minor INTEGER NOT NULL DEFAULT 0 CHECK (late_fee_portion_minor >= 0),
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('mpesa', 'cash', 'bank')),
  payment_reference TEXT,
  generated_token_code TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_payg_pay_biz
  ON energy_payg_payments (business_id, plan_id, payment_date DESC);

-- 9. LPG Cylinders & Refundable Deposit Liability (2310)
CREATE TABLE IF NOT EXISTS energy_lpg_cylinders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  brand_name TEXT NOT NULL,
  size_kg TEXT NOT NULL DEFAULT '13KG'
    CHECK (size_kg IN ('3KG', '6KG', '13KG', '22_5KG', '50KG')),
  valve_type TEXT NOT NULL DEFAULT 'STANDARD'
    CHECK (valve_type IN ('STANDARD', 'COMPACT', 'INDUSTRIAL')),
  full_qty INTEGER NOT NULL DEFAULT 0 CHECK (full_qty >= 0),
  empty_qty INTEGER NOT NULL DEFAULT 0 CHECK (empty_qty >= 0),
  defective_qty INTEGER NOT NULL DEFAULT 0 CHECK (defective_qty >= 0),
  deposit_per_cylinder_minor INTEGER NOT NULL DEFAULT 0 CHECK (deposit_per_cylinder_minor >= 0),
  refill_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (refill_price_minor >= 0),
  refill_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (refill_cost_minor >= 0),
  issued_customer_deposits_qty INTEGER NOT NULL DEFAULT 0 CHECK (issued_customer_deposits_qty >= 0),
  total_deposit_liability_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_deposit_liability_minor >= 0),
  kebs_cert_ref TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION',
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, brand_name, size_kg)
);

CREATE INDEX IF NOT EXISTS idx_energy_lpg_biz
  ON energy_lpg_cylinders (business_id, branch_id, size_kg, brand_name);

CREATE TABLE IF NOT EXISTS energy_lpg_transactions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  tx_no TEXT NOT NULL,
  cylinder_id TEXT NOT NULL,
  tx_type TEXT NOT NULL
    CHECK (tx_type IN ('ISSUE_DEPOSIT', 'SWAP_REFILL', 'RETURN_REFUND', 'RESTOCK_FULL')),
  customer_name TEXT,
  customer_phone TEXT,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_deposit_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_deposit_minor >= 0),
  deposit_delta_minor INTEGER NOT NULL DEFAULT 0,
  gas_revenue_minor INTEGER NOT NULL DEFAULT 0 CHECK (gas_revenue_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_cash_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('cash', 'mpesa', 'bank')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_lpg_tx_biz
  ON energy_lpg_transactions (business_id, cylinder_id, created_at DESC);

-- 10. Fuel Pumps & Meter Shift Reconciliation
CREATE TABLE IF NOT EXISTS energy_fuel_pumps (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  pump_code TEXT NOT NULL,
  nozzle_code TEXT NOT NULL,
  fuel_grade TEXT NOT NULL DEFAULT 'PMS'
    CHECK (fuel_grade IN ('PMS', 'AGO', 'IK', 'AUTOGAS')),
  tank_name TEXT NOT NULL DEFAULT 'Tank 1',
  current_meter_ml INTEGER NOT NULL DEFAULT 0 CHECK (current_meter_ml >= 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  cost_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_price_minor >= 0),
  epra_calibration_cert TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION',
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, pump_code, nozzle_code)
);

CREATE INDEX IF NOT EXISTS idx_energy_fuel_pumps_biz
  ON energy_fuel_pumps (business_id, branch_id, active, fuel_grade);

CREATE TABLE IF NOT EXISTS energy_fuel_shift_reconciliations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  shift_no TEXT NOT NULL,
  pump_id TEXT NOT NULL,
  shift_date TEXT NOT NULL,
  attendant_name TEXT NOT NULL,
  opening_meter_ml INTEGER NOT NULL CHECK (opening_meter_ml >= 0),
  closing_meter_ml INTEGER NOT NULL CHECK (closing_meter_ml >= 0),
  test_return_ml INTEGER NOT NULL DEFAULT 0 CHECK (test_return_ml >= 0),
  metered_ml INTEGER NOT NULL DEFAULT 0 CHECK (metered_ml >= 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  cost_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_price_minor >= 0),
  expected_gross_minor INTEGER NOT NULL DEFAULT 0 CHECK (expected_gross_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  expected_net_minor INTEGER NOT NULL DEFAULT 0 CHECK (expected_net_minor >= 0),
  expected_cogs_minor INTEGER NOT NULL DEFAULT 0 CHECK (expected_cogs_minor >= 0),
  cash_collected_minor INTEGER NOT NULL DEFAULT 0 CHECK (cash_collected_minor >= 0),
  mpesa_collected_minor INTEGER NOT NULL DEFAULT 0 CHECK (mpesa_collected_minor >= 0),
  card_collected_minor INTEGER NOT NULL DEFAULT 0 CHECK (card_collected_minor >= 0),
  credit_collected_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_collected_minor >= 0),
  collected_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (collected_total_minor >= 0),
  variance_minor INTEGER NOT NULL DEFAULT 0,
  variance_status TEXT NOT NULL DEFAULT 'BALANCED'
    CHECK (variance_status IN ('BALANCED', 'OVER', 'SHORT', 'FLAGGED_VARIANCE')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, shift_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_fuel_recon_biz
  ON energy_fuel_shift_reconciliations (business_id, shift_date DESC, created_at DESC);

-- 11. Payback, ROI & LCOE Assumption Scenarios
CREATE TABLE IF NOT EXISTS energy_lcoe_scenarios (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  scenario_name TEXT NOT NULL,
  system_kwp_x100 INTEGER NOT NULL DEFAULT 500 CHECK (system_kwp_x100 > 0),
  capex_minor INTEGER NOT NULL DEFAULT 0 CHECK (capex_minor >= 0),
  annual_opex_minor INTEGER NOT NULL DEFAULT 0 CHECK (annual_opex_minor >= 0),
  replacement_minor INTEGER NOT NULL DEFAULT 0 CHECK (replacement_minor >= 0),
  replacement_year INTEGER NOT NULL DEFAULT 10 CHECK (replacement_year >= 1 AND replacement_year <= 50),
  annual_yield_kwh INTEGER NOT NULL DEFAULT 7500 CHECK (annual_yield_kwh > 0),
  degradation_bps INTEGER NOT NULL DEFAULT 50 CHECK (degradation_bps >= 0 AND degradation_bps <= 5000),
  discount_rate_bps INTEGER NOT NULL DEFAULT 1000 CHECK (discount_rate_bps >= 0 AND discount_rate_bps <= 5000),
  project_life_years INTEGER NOT NULL DEFAULT 25 CHECK (project_life_years >= 1 AND project_life_years <= 50),
  grid_tariff_minor_per_kwh INTEGER NOT NULL DEFAULT 2600 CHECK (grid_tariff_minor_per_kwh >= 0),
  grid_escalation_bps INTEGER NOT NULL DEFAULT 300 CHECK (grid_escalation_bps >= 0 AND grid_escalation_bps <= 5000),
  computed_payback_years_x100 INTEGER NOT NULL DEFAULT 0,
  computed_roi_pct_bps INTEGER NOT NULL DEFAULT 0,
  computed_lcoe_minor_per_kwh INTEGER NOT NULL DEFAULT 0,
  computed_npv_minor INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_energy_lcoe_biz
  ON energy_lcoe_scenarios (business_id, updated_at DESC);
