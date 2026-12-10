-- 0054_warranty_serial_repair_refurb.sql
-- Serial/IMEI Capture, Warranty Registration & Expiry, Accessory Compatibility,
-- Repair & Service Orders, Refurbished Stock Grading, Replacement Tracking,
-- Supplier Warranty Claims & Expected Recoveries, and Prompt 13 Provision Integration.
-- All ledger monetary amounts are stored as integer minor units (*_minor).
-- Effective-dated policy/tax rules are seeded marked NEEDS_VERIFICATION.

-- 1. Ensure required COA accounts exist (Prompt 13 Provisions + Warranty/Repair/Claims)
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1100', 'Accounts Receivable (Deni)', 'ASSET', 'DEBIT', 'DEBIT',
  '1105', 3, 'receivable', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1140', 'Supplier Warranty Claims Receivable', 'ASSET', 'DEBIT', 'DEBIT',
  '1105', 3, 'warranty_claim_receivable', 'warranty', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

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
  b.id, '2210', 'Accrued Technician Labour & Wages Clearing', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2200', 3, 'payroll_liability', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2450', 'Provisions & Contingencies Liability', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2400', 3, 'provisions', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4010', 'Sales & Merchandise Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4020', 'Service, Repair & Labour Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '5105', 'Refurbished Write-Down, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5230', 'Warranty, Repair & Operating Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5220', 3, 'operating_opex', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Extend existing item_serial_units (from 0047) with receipt, sale, refurb & replacement fields
ALTER TABLE item_serial_units ADD COLUMN item_name TEXT;
ALTER TABLE item_serial_units ADD COLUMN restock_id TEXT;
ALTER TABLE item_serial_units ADD COLUMN receipt_date TEXT;
ALTER TABLE item_serial_units ADD COLUMN supplier_id TEXT;
ALTER TABLE item_serial_units ADD COLUMN supplier_name TEXT;
ALTER TABLE item_serial_units ADD COLUMN unit_cost_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE item_serial_units ADD COLUMN sale_date TEXT;
ALTER TABLE item_serial_units ADD COLUMN receipt_no TEXT;
ALTER TABLE item_serial_units ADD COLUMN customer_id TEXT;
ALTER TABLE item_serial_units ADD COLUMN customer_name TEXT;
ALTER TABLE item_serial_units ADD COLUMN customer_phone TEXT;
ALTER TABLE item_serial_units ADD COLUMN refurb_grade TEXT;
ALTER TABLE item_serial_units ADD COLUMN refurb_cost_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE item_serial_units ADD COLUMN resale_price_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE item_serial_units ADD COLUMN replacement_for_serial_id TEXT;

CREATE INDEX IF NOT EXISTS idx_item_serial_units_sale
  ON item_serial_units (business_id, sale_id);

CREATE INDEX IF NOT EXISTS idx_item_serial_units_refurb
  ON item_serial_units (business_id, refurb_grade, status);

-- 3. Effective-dated warranty, repair & refurb policy rules (all seed rows NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS warranty_policy_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'DEFAULT_WARRANTY_MONTHS',
      'EXPECTED_CLAIM_RATE_BPS',
      'AVG_WARRANTY_CLAIM_COST_MINOR',
      'PROVISION_PROBABILITY_BPS',
      'REPAIR_TAX_RATE_BPS',
      'REFURB_GRADE_A_VALUE_BPS',
      'REFURB_GRADE_B_VALUE_BPS',
      'REFURB_GRADE_C_VALUE_BPS',
      'WARRANTY_CLAIM_WINDOW_DAYS'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  value_text TEXT,
  unit TEXT NOT NULL DEFAULT 'bps',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_warranty_policy_lookup
  ON warranty_policy_rules (business_id, rule_key, branch_id, effective_from DESC);

-- 4. Accessory compatibility links
CREATE TABLE IF NOT EXISTS accessory_compatibility_links (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  primary_sku_id TEXT NOT NULL,
  primary_sku_name TEXT NOT NULL,
  accessory_sku_id TEXT NOT NULL,
  accessory_sku_name TEXT NOT NULL,
  compatibility_type TEXT NOT NULL DEFAULT 'RECOMMENDED'
    CHECK (compatibility_type IN ('RECOMMENDED', 'REQUIRED', 'SPARE_PART', 'CABLE_ADAPTER', 'BATTERY_CHARGER', 'CASE_PROTECTION')),
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, primary_sku_id, accessory_sku_id)
);

CREATE INDEX IF NOT EXISTS idx_accessory_compat_primary
  ON accessory_compatibility_links (business_id, primary_sku_id, active);

-- 5. Warranty registrations & expiry tracking
CREATE TABLE IF NOT EXISTS warranty_registrations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  serial_unit_id TEXT NOT NULL,
  serial_no TEXT NOT NULL,
  imei_1 TEXT,
  imei_2 TEXT,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  sale_id TEXT,
  receipt_no TEXT,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  purchase_date TEXT NOT NULL,
  warranty_start_date TEXT NOT NULL,
  warranty_months INTEGER NOT NULL DEFAULT 12,
  warranty_expiry_date TEXT NOT NULL,
  coverage_terms TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'EXPIRED', 'CLAIMED', 'REPLACED', 'VOIDED')),
  provision_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_warranty_reg_serial
  ON warranty_registrations (business_id, serial_unit_id, status);

CREATE INDEX IF NOT EXISTS idx_warranty_reg_expiry
  ON warranty_registrations (business_id, status, warranty_expiry_date ASC);

-- 6. Repair & service orders with parts, labour & status
CREATE TABLE IF NOT EXISTS repair_orders (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  legal_entity_id TEXT,
  ticket_no TEXT NOT NULL,
  serial_unit_id TEXT,
  serial_no TEXT,
  imei_1 TEXT,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  warranty_registration_id TEXT,
  is_warranty_covered INTEGER NOT NULL DEFAULT 0,
  provision_id TEXT,
  fault_description TEXT NOT NULL,
  diagnosis_notes TEXT,
  technician_name TEXT,
  status TEXT NOT NULL DEFAULT 'INTAKE'
    CHECK (status IN ('INTAKE', 'DIAGNOSED', 'AWAITING_PARTS', 'IN_REPAIR', 'QA_READY', 'COMPLETED', 'CANCELLED')),
  opened_date TEXT NOT NULL,
  completed_date TEXT,
  parts_cost_minor INTEGER NOT NULL DEFAULT 0,
  labour_cost_minor INTEGER NOT NULL DEFAULT 0,
  parts_charge_minor INTEGER NOT NULL DEFAULT 0,
  labour_charge_minor INTEGER NOT NULL DEFAULT 0,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_charge_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  cost_journal_id TEXT,
  revenue_journal_id TEXT,
  provision_movement_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, ticket_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_repair_orders_status
  ON repair_orders (business_id, branch_id, status, opened_date DESC);

CREATE INDEX IF NOT EXISTS idx_repair_orders_serial
  ON repair_orders (business_id, serial_unit_id);

CREATE TABLE IF NOT EXISTS repair_order_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  repair_order_id TEXT NOT NULL,
  line_type TEXT NOT NULL CHECK (line_type IN ('PART', 'LABOUR', 'DIAGNOSTIC', 'OTHER')),
  sku_id TEXT,
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  line_cost_minor INTEGER NOT NULL DEFAULT 0,
  line_charge_minor INTEGER NOT NULL DEFAULT 0,
  deduct_stock INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_repair_order_lines_order
  ON repair_order_lines (business_id, repair_order_id);

-- 7. Refurbished stock grading
CREATE TABLE IF NOT EXISTS refurbished_gradings (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  legal_entity_id TEXT,
  serial_unit_id TEXT NOT NULL,
  serial_no TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  repair_order_id TEXT,
  condition_grade TEXT NOT NULL
    CHECK (condition_grade IN ('GRADE_A', 'GRADE_B', 'GRADE_C', 'SALVAGE')),
  grading_date TEXT NOT NULL,
  inspector_name TEXT,
  checklist_notes TEXT,
  original_cost_minor INTEGER NOT NULL DEFAULT 0,
  refurb_cost_minor INTEGER NOT NULL DEFAULT 0,
  assessed_value_minor INTEGER NOT NULL DEFAULT 0,
  resale_price_minor INTEGER NOT NULL DEFAULT 0,
  write_down_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_refurb_gradings_serial
  ON refurbished_gradings (business_id, serial_unit_id, grading_date DESC);

-- 8. Warranty / repair replacement tracking
CREATE TABLE IF NOT EXISTS warranty_replacements (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  legal_entity_id TEXT,
  warranty_registration_id TEXT,
  repair_order_id TEXT,
  original_serial_unit_id TEXT NOT NULL,
  original_serial_no TEXT NOT NULL,
  replacement_serial_unit_id TEXT NOT NULL,
  replacement_serial_no TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  replacement_date TEXT NOT NULL,
  replacement_reason TEXT NOT NULL,
  replacement_cost_minor INTEGER NOT NULL DEFAULT 0,
  defective_disposition TEXT NOT NULL DEFAULT 'RETURNED'
    CHECK (defective_disposition IN ('RETURNED', 'MAINTENANCE', 'WRITTEN_OFF')),
  provision_id TEXT,
  provision_movement_id TEXT,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_warranty_replacements_orig
  ON warranty_replacements (business_id, original_serial_unit_id, replacement_date DESC);

-- 9. Supplier warranty claims with expected & settled recoveries
CREATE TABLE IF NOT EXISTS supplier_warranty_claims (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  legal_entity_id TEXT,
  rma_no TEXT NOT NULL,
  supplier_id TEXT,
  supplier_name TEXT NOT NULL,
  serial_unit_id TEXT,
  serial_no TEXT,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  warranty_registration_id TEXT,
  repair_order_id TEXT,
  claim_date TEXT NOT NULL,
  defect_summary TEXT NOT NULL,
  expected_recovery_minor INTEGER NOT NULL DEFAULT 0,
  approved_recovery_minor INTEGER NOT NULL DEFAULT 0,
  recovered_minor INTEGER NOT NULL DEFAULT 0,
  written_off_minor INTEGER NOT NULL DEFAULT 0,
  settlement_method TEXT CHECK (settlement_method IN ('CREDIT_NOTE', 'CASH_REFUND', 'REPLACEMENT_UNIT')),
  settlement_account_code TEXT,
  settled_date TEXT,
  status TEXT NOT NULL DEFAULT 'SUBMITTED'
    CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PARTIAL_RECOVERY', 'SETTLED', 'REJECTED', 'WRITTEN_OFF')),
  submit_journal_id TEXT,
  settlement_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, rma_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_supplier_claims_status
  ON supplier_warranty_claims (business_id, status, claim_date DESC);
