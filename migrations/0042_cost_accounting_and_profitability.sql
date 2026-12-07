-- 0042_cost_accounting_and_profitability.sql
-- Cost centres, departmental accounting, job/project costing, activity-based costing (ABC),
-- standard vs actual costing & variances, inter-branch transfer pricing & segment reporting,
-- effective-dated cost accounting & regulatory rules (seeded NEEDS_VERIFICATION).
-- All ledger money fields are stored as integer minor units (*_minor).

-- 1. Cost Accounting Chart of Accounts additions (idempotent)
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1345', 'Work-in-Progress (WIP) Inventory', 'ASSET', 'DEBIT', 'DEBIT',
  '1200', 3, 'wip_inventory', 'core', '["core","cost_accounting","wip"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4190', 'Inter-Branch Transfer Revenue (Internal)', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'inter_branch_transfer_rev', 'core', '["core","cost_accounting","segment_elim"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5090', 'Inter-Branch Transfer Cost (Internal)', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'inter_branch_transfer_cost', 'core', '["core","cost_accounting","segment_elim"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5112', 'Standard Cost Manufacturing & Labour Variances', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cost_variance', 'core', '["core","cost_accounting","variance"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5238', 'Allocated Overhead & Cost Centre Absorption', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5205', 3, 'overhead_absorption', 'core', '["core","cost_accounting","overhead"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-dated cost accounting & regulatory rules (never hardcoded constants)
CREATE TABLE IF NOT EXISTS cost_accounting_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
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
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cost_accounting_rules_lookup
  ON cost_accounting_rules (business_id, rule_code, effective_from DESC);

-- 3. Cost Centres (linked to branch + department)
CREATE TABLE IF NOT EXISTS cost_centres (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  department_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  centre_type TEXT NOT NULL DEFAULT 'PROFIT'
    CHECK (centre_type IN ('PROFIT', 'COST', 'REVENUE', 'INVESTMENT', 'SERVICE')),
  manager_staff_id TEXT,
  overhead_account_code TEXT NOT NULL DEFAULT '5238',
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code)
);

CREATE INDEX IF NOT EXISTS idx_cost_centres_biz_branch
  ON cost_centres (business_id, branch_id, active);

-- 4. Cost Centre Overhead Reallocations
CREATE TABLE IF NOT EXISTS cost_centre_allocations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  from_cost_centre_id TEXT NOT NULL,
  to_cost_centre_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  basis TEXT NOT NULL DEFAULT 'DIRECT_HOURS',
  allocation_bps INTEGER NOT NULL DEFAULT 0 CHECK (allocation_bps >= 0 AND allocation_bps <= 10000),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cost_centre_alloc_idem
  ON cost_centre_allocations (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_cost_centre_alloc_period
  ON cost_centre_allocations (business_id, period_ym DESC, from_cost_centre_id);

-- 5. Job & Project Costing
CREATE TABLE IF NOT EXISTS cost_jobs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  cost_centre_id TEXT,
  job_code TEXT NOT NULL,
  name TEXT NOT NULL,
  customer_id TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CLOSED')),
  contract_price_minor INTEGER NOT NULL DEFAULT 0,
  budget_material_minor INTEGER NOT NULL DEFAULT 0,
  budget_labour_minor INTEGER NOT NULL DEFAULT 0,
  budget_overhead_minor INTEGER NOT NULL DEFAULT 0,
  wip_account_code TEXT NOT NULL DEFAULT '1345',
  cogs_account_code TEXT NOT NULL DEFAULT '5010',
  revenue_account_code TEXT NOT NULL DEFAULT '4020',
  start_date TEXT NOT NULL,
  end_date TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, job_code)
);

CREATE INDEX IF NOT EXISTS idx_cost_jobs_biz_status
  ON cost_jobs (business_id, branch_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS cost_job_entries (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  job_id TEXT NOT NULL,
  entry_type TEXT NOT NULL
    CHECK (entry_type IN ('MATERIAL', 'LABOUR', 'OVERHEAD', 'SUBCONTRACT', 'REVENUE', 'WIP_CLOSE')),
  entry_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  qty_milli INTEGER NOT NULL DEFAULT 1000,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  amount_minor INTEGER NOT NULL,
  description TEXT NOT NULL,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cost_job_entries_idem
  ON cost_job_entries (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_cost_job_entries_job
  ON cost_job_entries (business_id, job_id, period_ym DESC);

-- 6. Activity-Based Costing (ABC) Pools & Allocations
CREATE TABLE IF NOT EXISTS abc_activity_pools (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  cost_centre_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  driver_name TEXT NOT NULL,
  driver_unit TEXT NOT NULL DEFAULT 'units',
  pool_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (pool_cost_minor >= 0),
  total_driver_qty_milli INTEGER NOT NULL DEFAULT 0 CHECK (total_driver_qty_milli >= 0),
  overhead_account_code TEXT NOT NULL DEFAULT '5238',
  period_ym TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_abc_pools_biz_period
  ON abc_activity_pools (business_id, period_ym DESC, active);

CREATE TABLE IF NOT EXISTS abc_allocations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  pool_id TEXT NOT NULL,
  target_type TEXT NOT NULL
    CHECK (target_type IN ('PRODUCT', 'SERVICE', 'JOB', 'CUSTOMER', 'DEPARTMENT')),
  target_id TEXT NOT NULL,
  target_name TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  driver_qty_milli INTEGER NOT NULL DEFAULT 0,
  allocated_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_abc_alloc_idem
  ON abc_allocations (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_abc_alloc_pool
  ON abc_allocations (business_id, pool_id, period_ym DESC);

-- 7. Standard Cost Cards & Variance Records
CREATE TABLE IF NOT EXISTS standard_cost_cards (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  cost_centre_id TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  std_material_qty_milli INTEGER NOT NULL DEFAULT 1000,
  std_material_price_minor INTEGER NOT NULL DEFAULT 0,
  std_labour_hours_milli INTEGER NOT NULL DEFAULT 0,
  std_labour_rate_minor INTEGER NOT NULL DEFAULT 0,
  std_var_oh_rate_minor INTEGER NOT NULL DEFAULT 0,
  std_fixed_oh_rate_minor INTEGER NOT NULL DEFAULT 0,
  std_budgeted_units_milli INTEGER NOT NULL DEFAULT 1000,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_std_cost_cards_sku
  ON standard_cost_cards (business_id, sku_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS standard_cost_variances (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  card_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  job_id TEXT,
  period_ym TEXT NOT NULL,
  actual_units_milli INTEGER NOT NULL DEFAULT 0,
  material_price_var_minor INTEGER NOT NULL DEFAULT 0,
  material_usage_var_minor INTEGER NOT NULL DEFAULT 0,
  labour_rate_var_minor INTEGER NOT NULL DEFAULT 0,
  labour_efficiency_var_minor INTEGER NOT NULL DEFAULT 0,
  var_oh_spend_var_minor INTEGER NOT NULL DEFAULT 0,
  var_oh_eff_var_minor INTEGER NOT NULL DEFAULT 0,
  fixed_oh_budget_var_minor INTEGER NOT NULL DEFAULT 0,
  fixed_oh_volume_var_minor INTEGER NOT NULL DEFAULT 0,
  total_variance_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_std_var_idem
  ON standard_cost_variances (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_std_var_period
  ON standard_cost_variances (business_id, period_ym DESC, sku_id);

-- 8. Transfer Pricing Policies & Inter-Branch Transfers
CREATE TABLE IF NOT EXISTS transfer_pricing_policies (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'COST_PLUS_MARKUP'
    CHECK (method IN ('COST', 'COST_PLUS_MARKUP', 'MARKET_PRICE', 'NEGOTIATED')),
  markup_bps INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_tp_policies_lookup
  ON transfer_pricing_policies (business_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS branch_transfer_pricings (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  from_branch_id TEXT NOT NULL,
  to_branch_id TEXT NOT NULL,
  policy_id TEXT,
  sku_id TEXT,
  description TEXT NOT NULL,
  entry_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  qty_milli INTEGER NOT NULL DEFAULT 1000,
  base_cost_minor INTEGER NOT NULL DEFAULT 0,
  transfer_price_minor INTEGER NOT NULL DEFAULT 0,
  markup_minor INTEGER NOT NULL DEFAULT 0,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  from_journal_id TEXT,
  to_journal_id TEXT,
  eliminated_on_consolidation INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_branch_tp_idem
  ON branch_transfer_pricings (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_branch_tp_period
  ON branch_transfer_pricings (business_id, period_ym DESC, from_branch_id, to_branch_id);

-- 9. Seed default General Cost Centre & effective-dated placeholder rules (all NEEDS_VERIFICATION)
INSERT OR IGNORE INTO cost_centres (
  id, business_id, legal_entity_id, branch_id, department_id, code, name,
  centre_type, overhead_account_code, active, created_by, created_at, updated_at
)
SELECT
  'cc_main_' || b.id,
  b.id,
  b.legal_entity_id,
  'main',
  'general',
  'CC-MAIN',
  b.display_name || ' — General Profit Centre',
  'PROFIT',
  '5238',
  1,
  b.owner_uid,
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO cost_accounting_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'car_ibtax_' || b.id,
  b.id,
  NULL,
  'INTERBRANCH_TRANSFER_TAX_BPS',
  'INTERBRANCH_TAX_PLACEHOLDER',
  0,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Effective-dated VAT/transfer tax rate in bps for cross-entity or inter-branch transfers (0 bps until verified).',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO cost_accounting_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'car_tpcap_' || b.id,
  b.id,
  NULL,
  'TRANSFER_PRICING_MARKUP_CAP_BPS',
  'ARMS_LENGTH_CAP_PLACEHOLDER',
  0,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Effective-dated arm-length markup cap in bps for inter-branch/intercompany transfer pricing (0 bps = no cap until verified).',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO cost_accounting_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'car_stdvar_' || b.id,
  b.id,
  NULL,
  'STANDARD_COST_VARIANCE_ALERT_BPS',
  'INTERNAL_VARIANCE_ALERT',
  500,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Threshold in bps (500 = 5%) above which standard vs actual cost variances are flagged.',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO cost_accounting_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'car_segmat_' || b.id,
  b.id,
  NULL,
  'SEGMENT_MATERIALITY_THRESHOLD_BPS',
  'IFRS8_SEGMENT_THRESHOLD',
  1000,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Reportable segment materiality threshold in bps (1000 = 10% of revenue/profit/assets; verify per reporting policy).',
  b.created_at,
  b.updated_at
FROM businesses b;
