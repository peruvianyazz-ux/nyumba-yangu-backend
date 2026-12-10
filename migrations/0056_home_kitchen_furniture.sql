-- 0056_home_kitchen_furniture.sql
-- Home & Linen (Home Accessories), Kitchen, and Furniture Vertical Extensions:
--   1. Effective-dated policy rules (all seed rows marked NEEDS_VERIFICATION)
--   2. Home & Linen:
--      - Fabric & curtain rolls/metres with offcut & yield tracking
--      - Bedding size sets
--      - Custom curtain/linen orders with measurements, deposits & profitability
--   3. Kitchen:
--      - Kitchen sets with component-level stock & costing rollups
--      - Breakage & replacement tracking with balanced write-off / claim journals
--   4. Furniture:
--      - Custom manufacturing orders linked to BOM (production_orders), WIP (1345),
--        and Job Costing (projects), plus materials/finishes/upholstery, production
--        stages, delivery & installation scheduling, and warranty tracking.

-- Ensure all required COA accounts exist for deposits, WIP, COGS, breakage, variances & warranty
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1010', 'Cash in Till & Drawer', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'cash', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1020', 'M-Pesa Till / Paybill Wallet', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'mpesa', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1030', 'Bank & PDQ Settlement Account', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'bank', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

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
  b.id, '1140', 'Supplier Claims Receivable', 'ASSET', 'DEBIT', 'DEBIT',
  '1105', 3, 'supplier_claim_receivable', 'home_kitchen_furniture', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '1345', 'Work-in-Progress (WIP) Inventory', 'ASSET', 'DEBIT', 'DEBIT',
  '1200', 3, 'wip_inventory', 'core', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '2250', 'Accrued Workshop Labour Clearing', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2200', 3, 'accrual', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2320', 'Customer Deposits & Custom Order Retainers', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2300', 3, 'contract_liability', 'home_kitchen_furniture', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2400', 'Warranty & Service Reserves', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2295', 3, 'reserve', 'core', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '4020', 'Custom Orders, Workshop & Installation Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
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
  b.id, '5105', 'Fabric Scrap, Breakage & Shrinkage Loss', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5112', 'Manufacturing Cost & Efficiency Variances', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cost_variance', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5230', 'Warranty Provision & Operating Expenses', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5205', 3, 'operating_opex', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5238', 'Allocated Overhead & Cost Centre Absorption', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5205', 3, 'overhead_absorption', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 1. Effective-dated Home, Kitchen & Furniture Policy Rules (seeded NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS hlkf_policy_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'CUSTOM_ORDER_MIN_DEPOSIT_BPS',
      'OFFCUT_MIN_REUSABLE_CM',
      'CURTAIN_HEM_ALLOWANCE_CM',
      'BREAKAGE_APPROVAL_THRESHOLD_MINOR',
      'FURNITURE_WARRANTY_DEFAULT_MONTHS',
      'FURNITURE_WARRANTY_RESERVE_BPS',
      'MANUFACTURING_VARIANCE_ALERT_BPS',
      'CUSTOM_ORDER_TAX_RATE_BPS'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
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

CREATE INDEX IF NOT EXISTS idx_hlkf_policy_lookup
  ON hlkf_policy_rules (business_id, rule_key, branch_id, effective_from DESC);

INSERT OR IGNORE INTO hlkf_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_hlkf_dep_bps', b.id, 'main', 'CUSTOM_ORDER_MIN_DEPOSIT_BPS', 4000, 'bps',
  '2025-01-01', 'NEEDS_VERIFICATION',
  'Recommended minimum custom curtain/furniture order deposit in bps (NEEDS_VERIFICATION).',
  b.owner_uid, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO hlkf_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_hlkf_offcut_cm', b.id, 'main', 'OFFCUT_MIN_REUSABLE_CM', 50, 'cm',
  '2025-01-01', 'NEEDS_VERIFICATION',
  'Minimum remaining fabric roll length (cm) kept as reusable offcut vs scrap write-off (NEEDS_VERIFICATION).',
  b.owner_uid, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO hlkf_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_hlkf_hem_cm', b.id, 'main', 'CURTAIN_HEM_ALLOWANCE_CM', 25, 'cm',
  '2025-01-01', 'NEEDS_VERIFICATION',
  'Standard top + bottom curtain hem allowance in cm per drop (NEEDS_VERIFICATION).',
  b.owner_uid, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO hlkf_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_hlkf_brk_min', b.id, 'main', 'BREAKAGE_APPROVAL_THRESHOLD_MINOR', 1000000, 'minor',
  '2025-01-01', 'NEEDS_VERIFICATION',
  'Breakage cost threshold (minor units) above which manager verification is flagged (NEEDS_VERIFICATION).',
  b.owner_uid, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO hlkf_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_hlkf_furn_war_m', b.id, 'main', 'FURNITURE_WARRANTY_DEFAULT_MONTHS', 12, 'months',
  '2025-01-01', 'NEEDS_VERIFICATION',
  'Default structural/joinery warranty period in months for custom furniture (NEEDS_VERIFICATION).',
  b.owner_uid, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO hlkf_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_hlkf_furn_res_bps', b.id, 'main', 'FURNITURE_WARRANTY_RESERVE_BPS', 0, 'bps',
  '2025-01-01', 'NEEDS_VERIFICATION',
  'Optional warranty provision % in bps booked to 2400 on custom furniture completion (0 until verified).',
  b.owner_uid, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO hlkf_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_hlkf_var_bps', b.id, 'main', 'MANUFACTURING_VARIANCE_ALERT_BPS', 500, 'bps',
  '2025-01-01', 'NEEDS_VERIFICATION',
  'Manufacturing cost variance alert threshold in bps (500 = 5%; NEEDS_VERIFICATION).',
  b.owner_uid, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO hlkf_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_hlkf_tax_bps', b.id, 'main', 'CUSTOM_ORDER_TAX_RATE_BPS', 0, 'bps',
  '2025-01-01', 'NEEDS_VERIFICATION',
  'Effective-dated output VAT rate bps applied to custom orders (0 until verified against KRA VAT status).',
  b.owner_uid, b.created_at, b.updated_at
FROM businesses b;

-- ============================================================================
-- 2. HOME & LINEN: Fabric / Curtain Rolls, Offcut Cuts, Bedding Size Sets, Custom Orders
-- ============================================================================

CREATE TABLE IF NOT EXISTS linen_fabric_rolls (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  roll_code TEXT NOT NULL,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  fabric_type TEXT NOT NULL,
  colour_pattern TEXT,
  sell_mode TEXT NOT NULL DEFAULT 'METRE' CHECK (sell_mode IN ('ROLL', 'METRE', 'BOTH')),
  width_cm REAL NOT NULL DEFAULT 150,
  initial_length_cm INTEGER NOT NULL CHECK (initial_length_cm > 0),
  remaining_length_cm INTEGER NOT NULL CHECK (remaining_length_cm >= 0),
  cost_per_metre_minor INTEGER NOT NULL DEFAULT 0,
  sell_price_per_metre_minor INTEGER NOT NULL DEFAULT 0,
  sell_price_per_roll_minor INTEGER NOT NULL DEFAULT 0,
  parent_roll_id TEXT,
  bin_location TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'OFFCUT', 'DEPLETED')),
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, roll_code)
);

CREATE INDEX IF NOT EXISTS idx_linen_rolls_biz
  ON linen_fabric_rolls (business_id, branch_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS linen_cut_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  roll_id TEXT NOT NULL,
  roll_code TEXT NOT NULL,
  custom_order_id TEXT,
  customer_name TEXT,
  cut_length_cm INTEGER NOT NULL CHECK (cut_length_cm > 0),
  scrap_cm INTEGER NOT NULL DEFAULT 0 CHECK (scrap_cm >= 0),
  offcut_generated_cm INTEGER NOT NULL DEFAULT 0 CHECK (offcut_generated_cm >= 0),
  offcut_roll_id TEXT,
  yield_bps INTEGER NOT NULL DEFAULT 10000,
  sale_revenue_minor INTEGER NOT NULL DEFAULT 0,
  material_cost_minor INTEGER NOT NULL DEFAULT 0,
  scrap_loss_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_linen_cuts_roll
  ON linen_cut_logs (business_id, roll_id, created_at DESC);

CREATE TABLE IF NOT EXISTS linen_bedding_sets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  set_code TEXT NOT NULL,
  sku_id TEXT,
  name TEXT NOT NULL,
  bed_size TEXT NOT NULL,
  dimensions_label TEXT,
  material TEXT NOT NULL,
  thread_count INTEGER NOT NULL DEFAULT 0,
  gsm INTEGER NOT NULL DEFAULT 0,
  pieces_count INTEGER NOT NULL DEFAULT 4,
  pieces_breakdown TEXT NOT NULL,
  stock_qty REAL NOT NULL DEFAULT 0,
  cost_minor INTEGER NOT NULL DEFAULT 0,
  sell_price_minor INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, set_code)
);

CREATE INDEX IF NOT EXISTS idx_linen_bedding_biz
  ON linen_bedding_sets (business_id, branch_id, bed_size, active);

CREATE TABLE IF NOT EXISTS linen_custom_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_no TEXT NOT NULL,
  order_category TEXT NOT NULL DEFAULT 'CURTAINS' CHECK (order_category IN ('CURTAINS', 'BEDDING', 'UPHOLSTERY_COVER', 'OTHER')),
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  roll_id TEXT,
  sku_id TEXT,
  fabric_name TEXT,
  measurements_json TEXT NOT NULL DEFAULT '{}',
  width_cm REAL NOT NULL DEFAULT 0,
  drop_cm REAL NOT NULL DEFAULT 0,
  fullness_ratio_bps INTEGER NOT NULL DEFAULT 20000,
  pleat_style TEXT,
  hem_allowance_cm REAL NOT NULL DEFAULT 25,
  panels_count INTEGER NOT NULL DEFAULT 2,
  required_metres_milli INTEGER NOT NULL DEFAULT 0,
  estimated_yield_bps INTEGER NOT NULL DEFAULT 10000,
  quoted_total_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  deposit_paid_minor INTEGER NOT NULL DEFAULT 0,
  balance_due_minor INTEGER NOT NULL DEFAULT 0,
  actual_material_cost_minor INTEGER NOT NULL DEFAULT 0,
  actual_labour_cost_minor INTEGER NOT NULL DEFAULT 0,
  actual_scrap_cost_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mpesa',
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'QUOTED'
    CHECK (status IN ('QUOTED', 'DEPOSIT_PAID', 'CUTTING', 'SEWING', 'READY', 'COMPLETED', 'CANCELLED')),
  deposit_journal_id TEXT,
  completion_journal_id TEXT,
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, order_no)
);

CREATE INDEX IF NOT EXISTS idx_linen_custom_orders_biz
  ON linen_custom_orders (business_id, branch_id, status, due_date ASC);

-- ============================================================================
-- 3. KITCHEN: Component-Level Kitchen Sets, Costing & Breakage/Replacement
-- ============================================================================

CREATE TABLE IF NOT EXISTS kitchen_set_definitions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  set_code TEXT NOT NULL,
  set_sku_id TEXT,
  name TEXT NOT NULL,
  category_tag TEXT NOT NULL DEFAULT 'Cookware Set',
  material TEXT,
  heat_compatibility TEXT,
  set_sell_price_minor INTEGER NOT NULL DEFAULT 0,
  total_component_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_loose_retail_minor INTEGER NOT NULL DEFAULT 0,
  allow_loose_sale INTEGER NOT NULL DEFAULT 1,
  assembled_stock_qty REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, set_code)
);

CREATE INDEX IF NOT EXISTS idx_kitchen_sets_biz
  ON kitchen_set_definitions (business_id, branch_id, active);

CREATE TABLE IF NOT EXISTS kitchen_set_components (
  id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  component_sku_id TEXT NOT NULL,
  component_sku_code TEXT,
  component_name TEXT NOT NULL,
  qty_per_set REAL NOT NULL DEFAULT 1 CHECK (qty_per_set > 0),
  unit TEXT NOT NULL DEFAULT 'piece',
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  loose_sell_price_minor INTEGER NOT NULL DEFAULT 0,
  is_breakable INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kitchen_set_components_parent
  ON kitchen_set_components (business_id, set_id, line_no ASC);

CREATE TABLE IF NOT EXISTS kitchen_breakage_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  log_no TEXT NOT NULL,
  set_id TEXT,
  component_sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  qty_broken REAL NOT NULL CHECK (qty_broken > 0),
  reason TEXT NOT NULL DEFAULT 'SHOWROOM_HANDLING'
    CHECK (reason IN ('TRANSIT_DAMAGE', 'SHOWROOM_HANDLING', 'CUSTOMER_RETURN_DEFECT', 'SUPPLIER_DEFECT')),
  resolution_action TEXT NOT NULL DEFAULT 'WRITE_OFF'
    CHECK (resolution_action IN ('WRITE_OFF', 'STOCK_REPLACEMENT', 'SUPPLIER_CLAIM')),
  replacement_sku_id TEXT,
  replacement_qty REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  requires_manager_review INTEGER NOT NULL DEFAULT 0,
  incident_date TEXT NOT NULL,
  reported_by TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, log_no)
);

CREATE INDEX IF NOT EXISTS idx_kitchen_breakage_biz
  ON kitchen_breakage_logs (business_id, branch_id, incident_date DESC);

-- ============================================================================
-- 4. FURNITURE: Custom Manufacturing (BOM + WIP + Job Costing + Delivery + Warranty)
-- ============================================================================

CREATE TABLE IF NOT EXISTS furniture_custom_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  order_no TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  piece_name TEXT NOT NULL,
  piece_category TEXT NOT NULL DEFAULT 'Sofa / Lounge',
  finished_sku_id TEXT,
  bom_id TEXT,
  production_order_id TEXT,
  project_id TEXT,
  dimensions_label TEXT,
  primary_material TEXT NOT NULL,
  finish_option TEXT NOT NULL,
  upholstery_option TEXT,
  upholstery_colour TEXT,
  custom_specs_json TEXT NOT NULL DEFAULT '{}',
  qty REAL NOT NULL DEFAULT 1 CHECK (qty > 0),
  quoted_price_minor INTEGER NOT NULL DEFAULT 0,
  installation_fee_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  deposit_paid_minor INTEGER NOT NULL DEFAULT 0,
  balance_due_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mpesa',
  stage TEXT NOT NULL DEFAULT 'DESIGN_QUOTE' CHECK (
    stage IN (
      'DESIGN_QUOTE',
      'DEPOSIT_PAID',
      'TIMBER_CUTTING',
      'JOINERY_FRAME',
      'SANDING_FINISHING',
      'UPHOLSTERY',
      'QC_INSPECTION',
      'DELIVERY_SCHEDULED',
      'INSTALLED_COMPLETED',
      'CANCELLED'
    )
  ),
  std_cost_minor INTEGER NOT NULL DEFAULT 0,
  actual_material_minor INTEGER NOT NULL DEFAULT 0,
  actual_labour_minor INTEGER NOT NULL DEFAULT 0,
  actual_overhead_minor INTEGER NOT NULL DEFAULT 0,
  total_variance_minor INTEGER NOT NULL DEFAULT 0,
  due_date TEXT,
  scheduled_delivery_date TEXT,
  delivery_time_slot TEXT,
  delivery_address TEXT,
  installer_crew_name TEXT,
  installer_phone TEXT,
  vehicle_reg TEXT,
  installation_required INTEGER NOT NULL DEFAULT 1,
  installed_at TEXT,
  pod_signed_by TEXT,
  delivery_notes TEXT,
  warranty_months INTEGER NOT NULL DEFAULT 12,
  warranty_start_date TEXT,
  warranty_end_date TEXT,
  warranty_terms TEXT,
  warranty_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (warranty_status IN ('PENDING', 'ACTIVE', 'EXPIRED', 'CLAIMED')),
  warranty_registration_id TEXT,
  deposit_journal_id TEXT,
  completion_journal_id TEXT,
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, order_no)
);

CREATE INDEX IF NOT EXISTS idx_furniture_orders_biz
  ON furniture_custom_orders (business_id, branch_id, stage, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_furniture_orders_links
  ON furniture_custom_orders (business_id, production_order_id, project_id);

CREATE TABLE IF NOT EXISTS furniture_stage_logs (
  id TEXT PRIMARY KEY,
  furniture_order_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  work_date TEXT NOT NULL,
  assigned_staff TEXT,
  hours_milli INTEGER NOT NULL DEFAULT 0,
  labour_cost_minor INTEGER NOT NULL DEFAULT 0,
  material_cost_minor INTEGER NOT NULL DEFAULT 0,
  overhead_cost_minor INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  journal_id TEXT,
  created_by TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_furniture_stage_logs_order
  ON furniture_stage_logs (business_id, furniture_order_id, created_at DESC);
