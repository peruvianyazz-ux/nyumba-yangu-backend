-- 0045_fulfillment_bom_projects.sql
-- Reusable Phase-2-switchable engines:
--   1. Engine Feature Switches & Effective-Dated Operations Rules (NEEDS_VERIFICATION)
--   2. Fulfillment & Logistics (Pick Lists, Pack Lists, Delivery Notes, Dispatch Tracking)
--   3. Generic Bill of Materials (BOM) & Production Orders (Raw -> WIP -> FG + Cost Variances)
--   4. Projects Module (Budgets, Milestones, Labour & Material Costs, Project Profitability)
-- All ledger money fields are stored as integer minor units (*_minor).

-- 1. Supporting COA Accounts for Projects & Manufacturing (idempotent)
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1120', 'Unbilled Project Revenue (Contract Asset)', 'ASSET', 'DEBIT', 'DEBIT',
  '1100', 3, 'unbilled_revenue', 'core', '["core","projects","contract_asset"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2320', 'Project Progress Billings & Contract Liability', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2300', 3, 'contract_liability', 'core', '["core","projects","progress_billing"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-Dated Engine Feature Switches (Phase 2 vertical activation registry)
CREATE TABLE IF NOT EXISTS engine_feature_switches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  engine_key TEXT NOT NULL
    CHECK (engine_key IN ('FULFILLMENT', 'BOM_PRODUCTION', 'PROJECTS')),
  vertical_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  config_json TEXT,
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, engine_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_engine_switches_lookup
  ON engine_feature_switches (business_id, branch_id, engine_key, effective_from DESC);

-- 3. Effective-Dated Domain Rules (thresholds, rates & posting account mappings; never constants)
CREATE TABLE IF NOT EXISTS operations_engine_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  domain TEXT NOT NULL
    CHECK (domain IN ('FULFILLMENT', 'BOM_PRODUCTION', 'PROJECTS')),
  rule_code TEXT NOT NULL,
  rule_value_text TEXT,
  rule_value_bps INTEGER,
  rule_value_minor INTEGER,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  description TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, domain, rule_code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_ops_engine_rules_lookup
  ON operations_engine_rules (business_id, branch_id, domain, rule_code, effective_from DESC);

-- ============================================================================
-- ENGINE 1: FULFILLMENT (Picking, Packing, Delivery Notes & Dispatch Tracking)
-- ============================================================================

CREATE TABLE IF NOT EXISTS pick_lists (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  pick_no TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'MANUAL'
    CHECK (source_type IN ('SALES_ORDER', 'TRANSFER_ORDER', 'PRODUCTION_ORDER', 'PROJECT', 'MANUAL')),
  source_id TEXT,
  customer_id TEXT,
  customer_name TEXT,
  assigned_to TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'IN_PROGRESS', 'PICKED', 'CANCELLED')),
  pick_date TEXT NOT NULL,
  notes TEXT,
  total_requested_qty REAL NOT NULL DEFAULT 0,
  total_picked_qty REAL NOT NULL DEFAULT 0,
  reservation_ids_json TEXT,
  picked_at TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, pick_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pick_lists_biz_status
  ON pick_lists (business_id, branch_id, status, pick_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS pick_list_lines (
  id TEXT PRIMARY KEY,
  pick_list_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  sku_id TEXT NOT NULL,
  sku_code TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  bin_location TEXT,
  unit TEXT NOT NULL DEFAULT 'unit',
  requested_qty REAL NOT NULL CHECK (requested_qty > 0),
  picked_qty REAL NOT NULL DEFAULT 0 CHECK (picked_qty >= 0),
  lot_or_serial TEXT,
  reservation_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pick_list_lines_parent
  ON pick_list_lines (business_id, pick_list_id, line_no ASC);

CREATE TABLE IF NOT EXISTS pack_lists (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  pack_no TEXT NOT NULL,
  pick_list_id TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'MANUAL',
  source_id TEXT,
  customer_name TEXT,
  package_count INTEGER NOT NULL DEFAULT 1 CHECK (package_count >= 1),
  total_weight_grams INTEGER NOT NULL DEFAULT 0 CHECK (total_weight_grams >= 0),
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PACKED', 'HANDED_OVER', 'CANCELLED')),
  packed_by TEXT,
  packed_at TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, pack_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pack_lists_biz_status
  ON pack_lists (business_id, branch_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS pack_list_lines (
  id TEXT PRIMARY KEY,
  pack_list_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  pick_line_id TEXT,
  sku_id TEXT NOT NULL,
  sku_code TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  package_no INTEGER NOT NULL DEFAULT 1,
  packed_qty REAL NOT NULL CHECK (packed_qty > 0),
  lot_or_serial TEXT,
  weight_grams INTEGER NOT NULL DEFAULT 0 CHECK (weight_grams >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pack_list_lines_parent
  ON pack_list_lines (business_id, pack_list_id, package_no ASC);

CREATE TABLE IF NOT EXISTS delivery_notes (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  dn_no TEXT NOT NULL,
  pick_list_id TEXT,
  pack_list_id TEXT,
  source_type TEXT NOT NULL DEFAULT 'MANUAL',
  source_id TEXT,
  customer_id TEXT,
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT,
  delivery_address TEXT,
  carrier_name TEXT,
  driver_name TEXT,
  driver_phone TEXT,
  vehicle_reg TEXT,
  tracking_code TEXT NOT NULL,
  dispatch_date TEXT NOT NULL,
  expected_delivery_date TEXT,
  delivered_at TEXT,
  signed_by TEXT,
  pod_notes TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN (
      'DRAFT', 'DISPATCHED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY',
      'DELIVERED', 'FAILED_DELIVERY', 'RETURNED', 'CANCELLED'
    )),
  total_qty REAL NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  dispatch_journal_id TEXT,
  delivery_journal_id TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  dispatched_by TEXT,
  delivered_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, dn_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_delivery_notes_biz_status
  ON delivery_notes (business_id, branch_id, status, dispatch_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS delivery_note_lines (
  id TEXT PRIMARY KEY,
  delivery_note_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  sku_code TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'unit',
  qty_dispatched REAL NOT NULL CHECK (qty_dispatched > 0),
  qty_delivered REAL NOT NULL DEFAULT 0 CHECK (qty_delivered >= 0),
  qty_returned REAL NOT NULL DEFAULT 0 CHECK (qty_returned >= 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  line_cost_minor INTEGER NOT NULL DEFAULT 0,
  lot_or_serial TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_delivery_note_lines_parent
  ON delivery_note_lines (business_id, delivery_note_id);

CREATE TABLE IF NOT EXISTS dispatch_tracking_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  delivery_note_id TEXT NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN (
      'CREATED', 'DISPATCHED', 'CHECKPOINT', 'IN_TRANSIT',
      'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_ATTEMPT', 'RETURNED', 'CANCELLED'
    )),
  status_after TEXT NOT NULL,
  location_name TEXT,
  latitude REAL,
  longitude REAL,
  notes TEXT,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_dispatch_events_dn
  ON dispatch_tracking_events (business_id, delivery_note_id, recorded_at DESC);

-- ============================================================================
-- ENGINE 2: BILL OF MATERIALS (BOM) & PRODUCTION ORDER ENGINE
-- ============================================================================

CREATE TABLE IF NOT EXISTS bill_of_materials (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  bom_code TEXT NOT NULL,
  name TEXT NOT NULL,
  finished_sku_id TEXT NOT NULL,
  finished_sku_code TEXT NOT NULL,
  finished_sku_name TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  output_qty REAL NOT NULL DEFAULT 1 CHECK (output_qty > 0),
  output_unit TEXT NOT NULL DEFAULT 'unit',
  std_batch_cost_minor INTEGER NOT NULL DEFAULT 0,
  std_labour_cost_minor INTEGER NOT NULL DEFAULT 0,
  std_overhead_cost_minor INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'ARCHIVED')),
  notes TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, bom_code, revision),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bom_biz_sku
  ON bill_of_materials (business_id, finished_sku_id, status, effective_from DESC);

CREATE TABLE IF NOT EXISTS bom_components (
  id TEXT PRIMARY KEY,
  bom_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  material_sku_id TEXT NOT NULL,
  material_sku_code TEXT NOT NULL,
  material_sku_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'unit',
  qty_per_batch_milli INTEGER NOT NULL CHECK (qty_per_batch_milli > 0),
  scrap_bps INTEGER NOT NULL DEFAULT 0 CHECK (scrap_bps >= 0 AND scrap_bps <= 5000),
  std_unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (std_unit_cost_minor >= 0),
  is_optional INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bom_components_parent
  ON bom_components (business_id, bom_id, line_no ASC);

CREATE TABLE IF NOT EXISTS bom_operations (
  id TEXT PRIMARY KEY,
  bom_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  seq_no INTEGER NOT NULL DEFAULT 1,
  operation_name TEXT NOT NULL,
  work_centre TEXT NOT NULL DEFAULT 'MAIN_FLOOR',
  std_hours_milli INTEGER NOT NULL DEFAULT 0 CHECK (std_hours_milli >= 0),
  labour_rate_minor_per_hr INTEGER NOT NULL DEFAULT 0 CHECK (labour_rate_minor_per_hr >= 0),
  machine_rate_minor_per_hr INTEGER NOT NULL DEFAULT 0 CHECK (machine_rate_minor_per_hr >= 0),
  overhead_bps INTEGER NOT NULL DEFAULT 0 CHECK (overhead_bps >= 0),
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bom_operations_parent
  ON bom_operations (business_id, bom_id, seq_no ASC);

CREATE TABLE IF NOT EXISTS production_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  order_no TEXT NOT NULL,
  bom_id TEXT NOT NULL,
  finished_sku_id TEXT NOT NULL,
  finished_sku_code TEXT NOT NULL,
  finished_sku_name TEXT NOT NULL,
  project_id TEXT,
  cost_centre_id TEXT,
  order_date TEXT NOT NULL,
  start_date TEXT,
  due_date TEXT,
  completed_at TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED')),
  planned_qty REAL NOT NULL CHECK (planned_qty > 0),
  produced_qty REAL NOT NULL DEFAULT 0 CHECK (produced_qty >= 0),
  scrap_qty REAL NOT NULL DEFAULT 0 CHECK (scrap_qty >= 0),
  std_material_minor INTEGER NOT NULL DEFAULT 0,
  std_labour_minor INTEGER NOT NULL DEFAULT 0,
  std_overhead_minor INTEGER NOT NULL DEFAULT 0,
  actual_material_minor INTEGER NOT NULL DEFAULT 0,
  actual_labour_minor INTEGER NOT NULL DEFAULT 0,
  actual_overhead_minor INTEGER NOT NULL DEFAULT 0,
  wip_balance_minor INTEGER NOT NULL DEFAULT 0,
  finished_unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_variance_minor INTEGER NOT NULL DEFAULT 0,
  issue_journal_id TEXT,
  labour_journal_id TEXT,
  completion_journal_id TEXT,
  variance_journal_id TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  completed_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, order_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_prod_orders_biz_status
  ON production_orders (business_id, branch_id, status, order_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS production_order_materials (
  id TEXT PRIMARY KEY,
  production_order_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  material_sku_id TEXT NOT NULL,
  material_sku_code TEXT NOT NULL,
  material_sku_name TEXT NOT NULL,
  required_qty REAL NOT NULL CHECK (required_qty > 0),
  issued_qty REAL NOT NULL DEFAULT 0 CHECK (issued_qty >= 0),
  scrap_qty REAL NOT NULL DEFAULT 0 CHECK (scrap_qty >= 0),
  std_unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  actual_unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  std_total_minor INTEGER NOT NULL DEFAULT 0,
  actual_total_minor INTEGER NOT NULL DEFAULT 0,
  lot_or_serial TEXT,
  last_journal_id TEXT,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prod_order_materials_parent
  ON production_order_materials (business_id, production_order_id);

CREATE TABLE IF NOT EXISTS production_order_labour (
  id TEXT PRIMARY KEY,
  production_order_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  work_date TEXT NOT NULL,
  staff_id TEXT,
  staff_name TEXT NOT NULL,
  operation_name TEXT NOT NULL,
  std_hours_milli INTEGER NOT NULL DEFAULT 0,
  actual_hours_milli INTEGER NOT NULL CHECK (actual_hours_milli > 0),
  std_rate_minor INTEGER NOT NULL DEFAULT 0,
  actual_rate_minor INTEGER NOT NULL DEFAULT 0,
  labour_cost_minor INTEGER NOT NULL DEFAULT 0,
  overhead_cost_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_prod_order_labour_parent
  ON production_order_labour (business_id, production_order_id, work_date DESC);

CREATE TABLE IF NOT EXISTS production_cost_variances (
  id TEXT PRIMARY KEY,
  production_order_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  entry_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  material_price_var_minor INTEGER NOT NULL DEFAULT 0,
  material_usage_var_minor INTEGER NOT NULL DEFAULT 0,
  labour_rate_var_minor INTEGER NOT NULL DEFAULT 0,
  labour_efficiency_var_minor INTEGER NOT NULL DEFAULT 0,
  overhead_var_minor INTEGER NOT NULL DEFAULT 0,
  total_variance_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_prod_variances_order
  ON production_cost_variances (business_id, production_order_id, period_ym DESC);

-- ============================================================================
-- ENGINE 3: PROJECTS MODULE (Budgets, Milestones, Labour/Materials, Profitability)
-- ============================================================================

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  project_code TEXT NOT NULL,
  name TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT,
  cost_centre_id TEXT,
  vertical_tag TEXT,
  billing_type TEXT NOT NULL DEFAULT 'MILESTONE'
    CHECK (billing_type IN ('FIXED_PRICE', 'TIME_AND_MATERIALS', 'MILESTONE', 'INTERNAL')),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CLOSED', 'CANCELLED')),
  start_date TEXT NOT NULL,
  target_end_date TEXT,
  actual_end_date TEXT,
  contract_revenue_minor INTEGER NOT NULL DEFAULT 0 CHECK (contract_revenue_minor >= 0),
  budget_material_minor INTEGER NOT NULL DEFAULT 0 CHECK (budget_material_minor >= 0),
  budget_labour_minor INTEGER NOT NULL DEFAULT 0 CHECK (budget_labour_minor >= 0),
  budget_subcontract_minor INTEGER NOT NULL DEFAULT 0 CHECK (budget_subcontract_minor >= 0),
  budget_overhead_minor INTEGER NOT NULL DEFAULT 0 CHECK (budget_overhead_minor >= 0),
  budget_total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (budget_total_cost_minor >= 0),
  actual_material_minor INTEGER NOT NULL DEFAULT 0,
  actual_labour_minor INTEGER NOT NULL DEFAULT 0,
  actual_subcontract_minor INTEGER NOT NULL DEFAULT 0,
  actual_overhead_minor INTEGER NOT NULL DEFAULT 0,
  actual_wip_minor INTEGER NOT NULL DEFAULT 0,
  actual_cogs_minor INTEGER NOT NULL DEFAULT 0,
  billed_revenue_minor INTEGER NOT NULL DEFAULT 0,
  wip_account_code TEXT NOT NULL DEFAULT '1345',
  cogs_account_code TEXT NOT NULL DEFAULT '5010',
  revenue_account_code TEXT NOT NULL DEFAULT '4020',
  manager_staff_id TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, project_code),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_projects_biz_status
  ON projects (business_id, branch_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS project_budget_lines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  category TEXT NOT NULL
    CHECK (category IN ('MATERIAL', 'LABOUR', 'SUBCONTRACT', 'OVERHEAD', 'EQUIPMENT', 'OTHER')),
  description TEXT NOT NULL,
  sku_id TEXT,
  budgeted_qty_milli INTEGER NOT NULL DEFAULT 1000 CHECK (budgeted_qty_milli > 0),
  budgeted_unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (budgeted_unit_cost_minor >= 0),
  budgeted_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (budgeted_amount_minor >= 0),
  notes TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_project_budget_lines_proj
  ON project_budget_lines (business_id, project_id, category);

CREATE TABLE IF NOT EXISTS project_milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  seq_no INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  description TEXT,
  due_date TEXT,
  completed_at TEXT,
  completion_pct_bps INTEGER NOT NULL DEFAULT 0 CHECK (completion_pct_bps >= 0 AND completion_pct_bps <= 10000),
  billing_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (billing_amount_minor >= 0),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'BILLED', 'CANCELLED')),
  invoice_journal_id TEXT,
  billed_at TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_project_milestones_proj
  ON project_milestones (business_id, project_id, seq_no ASC);

CREATE TABLE IF NOT EXISTS project_cost_entries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT DEFAULT 'default',
  milestone_id TEXT,
  entry_type TEXT NOT NULL
    CHECK (entry_type IN ('MATERIAL', 'LABOUR', 'SUBCONTRACT', 'OVERHEAD', 'WIP_CLOSE', 'REVENUE_BILLING')),
  entry_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  sku_id TEXT,
  staff_id TEXT,
  worker_name TEXT,
  supplier_name TEXT,
  qty_milli INTEGER NOT NULL DEFAULT 1000,
  hours_milli INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  amount_minor INTEGER NOT NULL,
  billable INTEGER NOT NULL DEFAULT 1 CHECK (billable IN (0, 1)),
  description TEXT NOT NULL,
  journal_id TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_project_cost_entries_proj
  ON project_cost_entries (business_id, project_id, period_ym DESC, entry_date DESC);

-- ============================================================================
-- SEED DEFAULT EFFECTIVE-DATED SWITCHES & RULES (ALL MARKED NEEDS_VERIFICATION)
-- ============================================================================

INSERT OR IGNORE INTO engine_feature_switches (
  id, business_id, branch_id, engine_key, vertical_id, enabled,
  effective_from, effective_to, verification_status, config_json, notes, created_at, updated_at
)
SELECT
  'engsw_ful_' || b.id, b.id, 'main', 'FULFILLMENT', COALESCE(b.business_type, 'Shopping'), 1,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  '{"picking":true,"packing":true,"delivery_notes":true,"dispatch_tracking":true}',
  'Default Phase-2 Fulfillment switch (NEEDS_VERIFICATION per vertical).',
  b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO engine_feature_switches (
  id, business_id, branch_id, engine_key, vertical_id, enabled,
  effective_from, effective_to, verification_status, config_json, notes, created_at, updated_at
)
SELECT
  'engsw_bom_' || b.id, b.id, 'main', 'BOM_PRODUCTION', COALESCE(b.business_type, 'Shopping'), 1,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  '{"multi_revision_bom":true,"wip_journals":true,"variance_posting":true}',
  'Default Phase-2 BOM & Production switch (NEEDS_VERIFICATION per vertical).',
  b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO engine_feature_switches (
  id, business_id, branch_id, engine_key, vertical_id, enabled,
  effective_from, effective_to, verification_status, config_json, notes, created_at, updated_at
)
SELECT
  'engsw_prj_' || b.id, b.id, 'main', 'PROJECTS', COALESCE(b.business_type, 'Shopping'), 1,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  '{"budgets":true,"milestones":true,"labour_materials":true,"profitability":true}',
  'Default Phase-2 Projects switch (NEEDS_VERIFICATION per vertical).',
  b.created_at, b.updated_at
FROM businesses b;

-- Fulfillment Rules (NEEDS_VERIFICATION)
INSERT OR IGNORE INTO operations_engine_rules (
  id, business_id, branch_id, domain, rule_code, rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'oer_ful_git_' || b.id, b.id, 'main', 'FULFILLMENT', 'DISPATCH_POST_GIT', '1', 1, NULL,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  'Post Dr Goods-in-Transit (1320) / Cr Inventory (1300) when Delivery Note dispatches; transfer to COGS on delivery.',
  b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO operations_engine_rules (
  id, business_id, branch_id, domain, rule_code, rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'oer_ful_res_' || b.id, b.id, 'main', 'FULFILLMENT', 'PICK_AUTO_RESERVE', '1', 1, NULL,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  'Automatically reserve warehouse stock when creating or confirming a pick list.',
  b.created_at, b.updated_at
FROM businesses b;

-- BOM & Production Rules (NEEDS_VERIFICATION)
INSERT OR IGNORE INTO operations_engine_rules (
  id, business_id, branch_id, domain, rule_code, rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'oer_bom_oh_' || b.id, b.id, 'main', 'BOM_PRODUCTION', 'OVERHEAD_ABSORPTION_RATE_BPS', '0', 0, NULL,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  'Default factory overhead absorption rate in bps on direct labour (0 bps until verified).',
  b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO operations_engine_rules (
  id, business_id, branch_id, domain, rule_code, rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'oer_bom_var_' || b.id, b.id, 'main', 'BOM_PRODUCTION', 'VARIANCE_ALERT_THRESHOLD_BPS', '500', 500, NULL,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  'Manufacturing cost variance alert threshold in bps (500 = 5%; verify per business policy).',
  b.created_at, b.updated_at
FROM businesses b;

-- Projects Rules (NEEDS_VERIFICATION)
INSERT OR IGNORE INTO operations_engine_rules (
  id, business_id, branch_id, domain, rule_code, rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'oer_prj_oh_' || b.id, b.id, 'main', 'PROJECTS', 'PROJECT_OVERHEAD_RATE_BPS', '0', 0, NULL,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  'Default project overhead burden rate in bps on direct labour (0 bps until verified).',
  b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO operations_engine_rules (
  id, business_id, branch_id, domain, rule_code, rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'oer_prj_bgt_' || b.id, b.id, 'main', 'PROJECTS', 'PROJECT_BUDGET_ALERT_BPS', '9000', 9000, NULL,
  '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  'Project budget consumption alert threshold in bps (9000 = 90%; verify per business policy).',
  b.created_at, b.updated_at
FROM businesses b;
