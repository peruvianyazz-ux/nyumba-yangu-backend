-- 0053_building_hardware_contractors.sql
-- Building, Construction, Hardware & Timber Supply Domain:
--   * Effective-dated operational policy & tax rules (all seed rows marked NEEDS_VERIFICATION)
--   * Dimensional item profiles & unit conversions (length, area, volume, weight, unit)
--   * Stock pieces, 1D/2D cutting plans, offcut remnant pool & wastage accounting
--   * Contractor credit accounts with credit limits, balances & project tags
--   * Bills of Quantities (BOQ) with material estimates & wastage allowances
--   * Quotations with atomic stock reservation & conversion to invoices
--   * Site delivery scheduling & dispatch tracking
--   * Normalized supplier price comparisons
--   * Project-based invoicing, progress billing & material cost/profitability reporting
-- All ledger monetary amounts are stored as integer minor units (*_minor).

-- 1. Ensure Hardware, Construction & Progress Billing COA accounts exist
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
  b.id, '1125', 'Contractor Retention Receivable', 'ASSET', 'DEBIT', 'DEBIT',
  '1105', 3, 'retention_receivable', 'hardware', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '1345', 'Project Work-In-Progress (WIP)', 'ASSET', 'DEBIT', 'DEBIT',
  '1200', 3, 'wip', 'hardware', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '2320', 'Project Progress Billings & Contract Liability', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2295', 3, 'contract_liability', 'hardware', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '4020', 'Project Supply & Progress Billing Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'hardware', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '5105', 'Cutting Offcut Waste, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5225', 'Yard Offloading & Hardware Delivery Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5220', 3, 'operating_opex', 'hardware', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-Dated Hardware & Construction Policy Rules (NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS hw_policy_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'DEFAULT_WASTAGE_BPS',
      'TIMBER_CUTTING_WASTAGE_BPS',
      'STEEL_CUTTING_WASTAGE_BPS',
      'KERF_WIDTH_MM',
      'MIN_REUSABLE_OFFCUT_MM',
      'MIN_REUSABLE_OFFCUT_SQCM',
      'RESERVATION_EXPIRY_DAYS',
      'DEFAULT_RETENTION_BPS',
      'DEFAULT_CONTRACTOR_TERMS_DAYS',
      'DEFAULT_TAX_CODE'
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

CREATE INDEX IF NOT EXISTS idx_hw_policy_lookup
  ON hw_policy_rules (business_id, rule_key, branch_id, active, effective_from DESC);

-- 3. Effective-Dated Hardware Tax Rules (0 bps placeholder until verified)
CREATE TABLE IF NOT EXISTS hw_tax_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  tax_code TEXT NOT NULL,
  label TEXT NOT NULL,
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  tax_inclusive INTEGER NOT NULL DEFAULT 0 CHECK (tax_inclusive IN (0, 1)),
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

CREATE INDEX IF NOT EXISTS idx_hw_tax_lookup
  ON hw_tax_rules (business_id, tax_code, branch_id, active, effective_from DESC);

-- 4. Dimensional Item Specs (Length, Area, Volume, Weight, Unit + Conversion Factors)
CREATE TABLE IF NOT EXISTS hw_dimensional_items (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  sku_code TEXT,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General Hardware',
  dimension_type TEXT NOT NULL DEFAULT 'UNIT'
    CHECK (dimension_type IN ('UNIT', 'LENGTH', 'AREA', 'VOLUME', 'WEIGHT')),
  pricing_unit TEXT NOT NULL DEFAULT 'piece',
  base_unit TEXT NOT NULL DEFAULT 'piece',
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  standard_length_mm INTEGER NOT NULL DEFAULT 0 CHECK (standard_length_mm >= 0),
  standard_width_mm INTEGER NOT NULL DEFAULT 0 CHECK (standard_width_mm >= 0),
  standard_thickness_mm INTEGER NOT NULL DEFAULT 0 CHECK (standard_thickness_mm >= 0),
  bag_weight_g INTEGER NOT NULL DEFAULT 0 CHECK (bag_weight_g >= 0),
  density_kg_per_m3_x1000 INTEGER NOT NULL DEFAULT 0 CHECK (density_kg_per_m3_x1000 >= 0),
  cuttable INTEGER NOT NULL DEFAULT 0 CHECK (cuttable IN (0, 1)),
  min_reusable_offcut_mm INTEGER NOT NULL DEFAULT 300 CHECK (min_reusable_offcut_mm >= 0),
  min_reusable_offcut_sqcm INTEGER NOT NULL DEFAULT 900 CHECK (min_reusable_offcut_sqcm >= 0),
  default_wastage_bps INTEGER NOT NULL DEFAULT 500 CHECK (default_wastage_bps >= 0 AND default_wastage_bps <= 5000),
  tax_code TEXT NOT NULL DEFAULT 'STD',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, branch_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_hw_dim_items_lookup
  ON hw_dimensional_items (business_id, branch_id, dimension_type, active);

-- 5. Stock Pieces & Offcut Remnants Pool (for Cutting & Offcut Allocation)
CREATE TABLE IF NOT EXISTS hw_stock_pieces (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  piece_code TEXT NOT NULL,
  dimension_mode TEXT NOT NULL DEFAULT '1D_LENGTH'
    CHECK (dimension_mode IN ('1D_LENGTH', '2D_SHEET')),
  original_length_mm INTEGER NOT NULL CHECK (original_length_mm > 0),
  original_width_mm INTEGER NOT NULL DEFAULT 0 CHECK (original_width_mm >= 0),
  remaining_length_mm INTEGER NOT NULL DEFAULT 0 CHECK (remaining_length_mm >= 0),
  remaining_width_mm INTEGER NOT NULL DEFAULT 0 CHECK (remaining_width_mm >= 0),
  remaining_area_sqcm INTEGER NOT NULL DEFAULT 0 CHECK (remaining_area_sqcm >= 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  remaining_value_minor INTEGER NOT NULL DEFAULT 0 CHECK (remaining_value_minor >= 0),
  is_offcut INTEGER NOT NULL DEFAULT 0 CHECK (is_offcut IN (0, 1)),
  parent_piece_id TEXT,
  reserved_project_id TEXT,
  location_bin TEXT,
  status TEXT NOT NULL DEFAULT 'AVAILABLE'
    CHECK (status IN ('AVAILABLE', 'RESERVED', 'CONSUMED', 'SCRAPPED')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, piece_code)
);

CREATE INDEX IF NOT EXISTS idx_hw_stock_pieces_avail
  ON hw_stock_pieces (business_id, branch_id, sku_id, status, is_offcut, remaining_length_mm DESC);

-- 6. Cutting & Offcut Allocation Jobs
CREATE TABLE IF NOT EXISTS hw_cutting_jobs (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  job_no TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  project_id TEXT,
  quotation_id TEXT,
  dimension_mode TEXT NOT NULL DEFAULT '1D_LENGTH'
    CHECK (dimension_mode IN ('1D_LENGTH', '2D_SHEET')),
  kerf_mm INTEGER NOT NULL DEFAULT 3 CHECK (kerf_mm >= 0),
  total_cuts_count INTEGER NOT NULL DEFAULT 0,
  total_cut_value_minor INTEGER NOT NULL DEFAULT 0,
  offcuts_created_count INTEGER NOT NULL DEFAULT 0,
  offcut_recovered_minor INTEGER NOT NULL DEFAULT 0,
  wastage_value_minor INTEGER NOT NULL DEFAULT 0,
  wastage_pct_bps INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  status TEXT NOT NULL DEFAULT 'COMPLETED'
    CHECK (status IN ('PLANNED', 'COMPLETED', 'CANCELLED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, job_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hw_cutting_jobs_biz
  ON hw_cutting_jobs (business_id, branch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hw_cutting_allocations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  cutting_job_id TEXT NOT NULL,
  source_piece_id TEXT NOT NULL,
  source_piece_code TEXT NOT NULL,
  was_existing_offcut INTEGER NOT NULL DEFAULT 0,
  cut_length_mm INTEGER NOT NULL DEFAULT 0,
  cut_width_mm INTEGER NOT NULL DEFAULT 0,
  cut_qty INTEGER NOT NULL DEFAULT 1,
  kerf_loss_mm INTEGER NOT NULL DEFAULT 0,
  remnant_piece_id TEXT,
  remnant_length_mm INTEGER NOT NULL DEFAULT 0,
  remnant_area_sqcm INTEGER NOT NULL DEFAULT 0,
  remnant_value_minor INTEGER NOT NULL DEFAULT 0,
  scrap_value_minor INTEGER NOT NULL DEFAULT 0,
  cut_cost_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_hw_cutting_alloc_job
  ON hw_cutting_allocations (business_id, cutting_job_id);

-- 7. Contractor Credit Accounts & Project Tags
CREATE TABLE IF NOT EXISTS hw_contractors (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  ar_customer_id TEXT,
  contractor_code TEXT NOT NULL,
  company_name TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  email TEXT,
  kra_pin TEXT,
  nca_reg_no TEXT,
  credit_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit_minor >= 0),
  credit_used_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_used_minor >= 0),
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  credit_enforced INTEGER NOT NULL DEFAULT 1 CHECK (credit_enforced IN (0, 1)),
  project_tags_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ON_HOLD', 'BLOCKED')),
  notes TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, contractor_code)
);

CREATE INDEX IF NOT EXISTS idx_hw_contractors_biz
  ON hw_contractors (business_id, branch_id, status, company_name);

-- 8. Bills of Quantities (BOQ) with Material Estimates & Wastage Allowances
CREATE TABLE IF NOT EXISTS hw_boqs (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  boq_no TEXT NOT NULL,
  project_id TEXT,
  project_name TEXT NOT NULL,
  contractor_id TEXT,
  contractor_name TEXT,
  site_location TEXT,
  project_tags_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'APPROVED', 'QUOTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  estimated_material_cost_minor INTEGER NOT NULL DEFAULT 0,
  estimated_wastage_minor INTEGER NOT NULL DEFAULT 0,
  estimated_sell_total_minor INTEGER NOT NULL DEFAULT 0,
  actual_material_cost_minor INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, boq_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hw_boqs_biz
  ON hw_boqs (business_id, branch_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS hw_boq_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  boq_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  section_name TEXT NOT NULL DEFAULT 'General Works',
  sku_id TEXT,
  item_name TEXT NOT NULL,
  dimension_type TEXT NOT NULL DEFAULT 'UNIT',
  unit TEXT NOT NULL DEFAULT 'piece',
  net_qty_milli INTEGER NOT NULL CHECK (net_qty_milli > 0),
  wastage_bps INTEGER NOT NULL DEFAULT 0 CHECK (wastage_bps >= 0 AND wastage_bps <= 5000),
  gross_qty_milli INTEGER NOT NULL CHECK (gross_qty_milli > 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  estimated_cost_minor INTEGER NOT NULL DEFAULT 0,
  estimated_wastage_minor INTEGER NOT NULL DEFAULT 0,
  estimated_total_minor INTEGER NOT NULL DEFAULT 0,
  issued_qty_milli INTEGER NOT NULL DEFAULT 0,
  actual_cost_minor INTEGER NOT NULL DEFAULT 0,
  preferred_supplier_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_hw_boq_lines_parent
  ON hw_boq_lines (business_id, boq_id, line_no ASC);

-- 9. Quotations & Atomic Stock Reservations
CREATE TABLE IF NOT EXISTS hw_quotations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'main',
  quote_no TEXT NOT NULL,
  project_id TEXT,
  project_name TEXT,
  boq_id TEXT,
  contractor_id TEXT,
  contractor_name TEXT,
  project_tags_json TEXT NOT NULL DEFAULT '[]',
  quote_date TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  tax_code TEXT NOT NULL DEFAULT 'STD',
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  tax_inclusive INTEGER NOT NULL DEFAULT 0,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  stock_reserved INTEGER NOT NULL DEFAULT 0 CHECK (stock_reserved IN (0, 1)),
  reservation_expires_at TEXT,
  converted_invoice_id TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'SENT', 'RESERVED', 'APPROVED', 'CONVERTED', 'EXPIRED', 'CANCELLED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, quote_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hw_quotations_biz
  ON hw_quotations (business_id, branch_id, status, quote_date DESC);

CREATE TABLE IF NOT EXISTS hw_quotation_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  quotation_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  dimension_type TEXT NOT NULL DEFAULT 'UNIT',
  unit TEXT NOT NULL DEFAULT 'piece',
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  base_qty_milli INTEGER NOT NULL DEFAULT 1000,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  wastage_bps INTEGER NOT NULL DEFAULT 0,
  line_subtotal_minor INTEGER NOT NULL DEFAULT 0,
  line_tax_minor INTEGER NOT NULL DEFAULT 0,
  line_total_minor INTEGER NOT NULL DEFAULT 0,
  reserved_qty_milli INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_hw_quote_lines_parent
  ON hw_quotation_lines (business_id, quotation_id, line_no ASC);

CREATE TABLE IF NOT EXISTS hw_stock_reservations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'main',
  quotation_id TEXT NOT NULL,
  project_id TEXT,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  qty_reserved_milli INTEGER NOT NULL CHECK (qty_reserved_milli > 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'CONSUMED', 'RELEASED', 'EXPIRED')),
  expires_at TEXT NOT NULL,
  released_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_hw_reservations_lookup
  ON hw_stock_reservations (business_id, branch_id, sku_id, status);

CREATE INDEX IF NOT EXISTS idx_hw_reservations_quote
  ON hw_stock_reservations (business_id, quotation_id, status);

-- 10. Site Delivery Scheduling
CREATE TABLE IF NOT EXISTS hw_deliveries (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  delivery_no TEXT NOT NULL,
  project_id TEXT,
  project_name TEXT,
  contractor_id TEXT,
  contractor_name TEXT,
  quotation_id TEXT,
  invoice_id TEXT,
  scheduled_date TEXT NOT NULL,
  time_window TEXT NOT NULL DEFAULT 'MORNING'
    CHECK (time_window IN ('MORNING', 'AFTERNOON', 'FULL_DAY', 'EXPRESS')),
  site_address TEXT NOT NULL,
  site_contact_name TEXT,
  site_contact_phone TEXT,
  vehicle_reg TEXT,
  driver_name TEXT,
  driver_phone TEXT,
  delivery_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
  delivery_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (delivery_cost_minor >= 0),
  items_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'SCHEDULED'
    CHECK (status IN ('SCHEDULED', 'LOADING', 'IN_TRANSIT', 'DELIVERED', 'PARTIAL', 'CANCELLED')),
  dispatched_at TEXT,
  delivered_at TEXT,
  signed_by TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, delivery_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hw_deliveries_schedule
  ON hw_deliveries (business_id, branch_id, scheduled_date ASC, status);

-- 11. Supplier Price Comparison Quotes
CREATE TABLE IF NOT EXISTS hw_supplier_quotes (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT,
  item_name TEXT NOT NULL,
  dimension_type TEXT NOT NULL DEFAULT 'UNIT',
  base_unit TEXT NOT NULL DEFAULT 'piece',
  supplier_id TEXT,
  supplier_name TEXT NOT NULL,
  supplier_phone TEXT,
  quoted_unit TEXT NOT NULL DEFAULT 'piece',
  quoted_price_minor INTEGER NOT NULL CHECK (quoted_price_minor >= 0),
  conversion_to_base_milli INTEGER NOT NULL DEFAULT 1000 CHECK (conversion_to_base_milli > 0),
  normalized_base_price_minor INTEGER NOT NULL CHECK (normalized_base_price_minor >= 0),
  min_order_qty_milli INTEGER NOT NULL DEFAULT 1000 CHECK (min_order_qty_milli > 0),
  lead_time_days INTEGER NOT NULL DEFAULT 1 CHECK (lead_time_days >= 0),
  delivery_included INTEGER NOT NULL DEFAULT 0 CHECK (delivery_included IN (0, 1)),
  valid_from TEXT NOT NULL,
  valid_until TEXT,
  is_preferred INTEGER NOT NULL DEFAULT 0 CHECK (is_preferred IN (0, 1)),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hw_supplier_quotes_item
  ON hw_supplier_quotes (business_id, item_name, normalized_base_price_minor ASC);

-- 12. Project-Based Invoicing, Progress Billing & Material Cost Tracking
CREATE TABLE IF NOT EXISTS hw_project_invoices (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  invoice_no TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  billing_kind TEXT NOT NULL DEFAULT 'DIRECT'
    CHECK (billing_kind IN ('DIRECT', 'PROGRESS_CLAIM', 'QUOTATION_CONVERSION', 'FINAL_ACCOUNT')),
  project_id TEXT,
  project_name TEXT,
  contractor_id TEXT,
  contractor_name TEXT,
  quotation_id TEXT,
  boq_id TEXT,
  project_tags_json TEXT NOT NULL DEFAULT '[]',
  payment_method TEXT NOT NULL DEFAULT 'credit'
    CHECK (payment_method IN ('credit', 'cash', 'mpesa', 'bank')),
  progress_pct_bps INTEGER NOT NULL DEFAULT 10000 CHECK (progress_pct_bps >= 0 AND progress_pct_bps <= 10000),
  retention_bps INTEGER NOT NULL DEFAULT 0 CHECK (retention_bps >= 0 AND retention_bps <= 3000),
  retention_minor INTEGER NOT NULL DEFAULT 0,
  tax_code TEXT NOT NULL DEFAULT 'STD',
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  net_receivable_minor INTEGER NOT NULL DEFAULT 0,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  balance_minor INTEGER NOT NULL DEFAULT 0,
  material_cost_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'PARTIAL', 'PAID', 'VOID')),
  journal_id TEXT,
  cogs_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, invoice_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hw_proj_inv_biz
  ON hw_project_invoices (business_id, branch_id, project_id, contractor_id, invoice_date DESC);

CREATE TABLE IF NOT EXISTS hw_project_invoice_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'piece',
  qty_milli INTEGER NOT NULL DEFAULT 1000,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  line_subtotal_minor INTEGER NOT NULL DEFAULT 0,
  line_tax_minor INTEGER NOT NULL DEFAULT 0,
  line_total_minor INTEGER NOT NULL DEFAULT 0,
  line_cost_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_hw_proj_inv_lines_parent
  ON hw_project_invoice_lines (business_id, invoice_id, line_no ASC);

CREATE TABLE IF NOT EXISTS hw_progress_claims (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  claim_no TEXT NOT NULL,
  project_id TEXT NOT NULL,
  project_name TEXT NOT NULL,
  contractor_id TEXT,
  contractor_name TEXT,
  boq_id TEXT,
  milestone_title TEXT NOT NULL,
  claim_date TEXT NOT NULL,
  contract_value_minor INTEGER NOT NULL DEFAULT 0,
  previous_cumulative_bps INTEGER NOT NULL DEFAULT 0,
  cumulative_pct_bps INTEGER NOT NULL CHECK (cumulative_pct_bps > 0 AND cumulative_pct_bps <= 10000),
  gross_cumulative_minor INTEGER NOT NULL DEFAULT 0,
  previous_billed_minor INTEGER NOT NULL DEFAULT 0,
  current_claim_minor INTEGER NOT NULL DEFAULT 0,
  retention_bps INTEGER NOT NULL DEFAULT 0,
  retention_minor INTEGER NOT NULL DEFAULT 0,
  tax_code TEXT NOT NULL DEFAULT 'STD',
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  net_payable_minor INTEGER NOT NULL DEFAULT 0,
  invoice_id TEXT,
  journal_id TEXT,
  status TEXT NOT NULL DEFAULT 'INVOICED'
    CHECK (status IN ('DRAFT', 'CERTIFIED', 'INVOICED', 'PAID')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, claim_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hw_progress_claims_proj
  ON hw_progress_claims (business_id, project_id, claim_date DESC);

CREATE TABLE IF NOT EXISTS hw_project_material_issues (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'main',
  project_id TEXT NOT NULL,
  boq_id TEXT,
  boq_line_id TEXT,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'piece',
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  issue_date TEXT NOT NULL,
  delivery_id TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hw_mat_issues_proj
  ON hw_project_material_issues (business_id, project_id, issue_date DESC);

-- 13. Seed Default Effective-Dated Policy & Tax Rules for Existing Businesses (NEEDS_VERIFICATION)
INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_waste_' || b.id, b.id, '*', 'DEFAULT_WASTAGE_BPS', 500, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default 5.00% BOQ wastage allowance; verify per trade and project spec.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_timber_' || b.id, b.id, '*', 'TIMBER_CUTTING_WASTAGE_BPS', 700, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default 7.00% timber cutting wastage allowance; verify per yard standard.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_steel_' || b.id, b.id, '*', 'STEEL_CUTTING_WASTAGE_BPS', 300, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default 3.00% steel/rebar cutting wastage allowance; verify per yard standard.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_kerf_' || b.id, b.id, '*', 'KERF_WIDTH_MM', 3, NULL, 'mm',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default 3mm blade kerf loss per cut; verify saw/cutter blade thickness.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_off1d_' || b.id, b.id, '*', 'MIN_REUSABLE_OFFCUT_MM', 300, NULL, 'mm',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum 300mm remnant length eligible to return to reusable offcut pool.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_off2d_' || b.id, b.id, '*', 'MIN_REUSABLE_OFFCUT_SQCM', 900, NULL, 'sqcm',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum 900 sqcm sheet remnant eligible to return to reusable offcut pool.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_res_' || b.id, b.id, '*', 'RESERVATION_EXPIRY_DAYS', 7, NULL, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default 7-day stock reservation hold on quoted jobs; verify yard policy.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_ret_' || b.id, b.id, '*', 'DEFAULT_RETENTION_BPS', 0, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder 0 bps contract retention; verify contract terms before enabling.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'hwp_terms_' || b.id, b.id, '*', 'DEFAULT_CONTRACTOR_TERMS_DAYS', 30, NULL, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default 30-day contractor credit terms; verify per contractor agreement.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_tax_rules (
  id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive,
  output_account_code, effective_from, effective_to, verification_status, active,
  notes, created_by, created_at, updated_at
)
SELECT
  'hwt_std_' || b.id, b.id, '*', 'STD', 'Standard Hardware Supply Tax (Placeholder — Verify)',
  0, 0, '2100', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder 0 bps tax rate. Verify applicable statutory VAT rate before invoicing.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hw_tax_rules (
  id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive,
  output_account_code, effective_from, effective_to, verification_status, active,
  notes, created_by, created_at, updated_at
)
SELECT
  'hwt_zero_' || b.id, b.id, '*', 'ZERO', 'Zero-Rated / Non-VAT Supply (Placeholder — Verify)',
  0, 0, '2100', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder 0 bps zero-rated schedule. Verify applicability.',
  'migration:0053', b.created_at, b.created_at
FROM businesses b;
