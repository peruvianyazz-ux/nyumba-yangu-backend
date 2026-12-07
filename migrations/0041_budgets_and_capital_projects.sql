-- 0041_budgets_and_capital_projects.sql
-- Multi-dimensional budgets (Annual, Monthly, Department, Branch, Product, Payroll,
-- Capex, Procurement, Marketing, Cash Flow) with Fixed/Flexible budget support,
-- management commentary, forecast overrides, budget-to-journal links,
-- capital investment appraisal projects, and effective-dated policy rules (NEEDS_VERIFICATION).

-- 1. Effective-dated budget & capital appraisal policy rules (never hardcoded regulatory rates)
CREATE TABLE IF NOT EXISTS budget_capital_rules (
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

CREATE INDEX IF NOT EXISTS idx_budget_capital_rules_lookup
  ON budget_capital_rules (business_id, rule_code, effective_from DESC);

-- 2. Budgets header
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  department_id TEXT,
  name TEXT NOT NULL,
  budget_type TEXT NOT NULL CHECK (
    budget_type IN (
      'ANNUAL',
      'MONTHLY',
      'DEPARTMENT',
      'BRANCH',
      'PRODUCT',
      'PAYROLL',
      'CAPEX',
      'PROCUREMENT',
      'MARKETING',
      'CASH_FLOW'
    )
  ),
  budget_mode TEXT NOT NULL DEFAULT 'FIXED'
    CHECK (budget_mode IN ('FIXED', 'FLEXIBLE')),
  fiscal_year INTEGER NOT NULL,
  period_ym TEXT,
  currency TEXT NOT NULL DEFAULT 'KES',
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'LOCKED')),
  forecast_method TEXT NOT NULL DEFAULT 'REMAINING_BUDGET'
    CHECK (forecast_method IN ('REMAINING_BUDGET', 'RUN_RATE', 'MANUAL_OVERRIDE')),
  forecast_override_minor INTEGER,
  total_budget_minor INTEGER NOT NULL DEFAULT 0,
  management_commentary TEXT,
  variance_root_cause TEXT,
  corrective_action TEXT,
  commented_by TEXT,
  commented_at TEXT,
  approved_by TEXT,
  approved_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_budgets_biz_year_type
  ON budgets (business_id, fiscal_year DESC, budget_type, branch_id);

CREATE INDEX IF NOT EXISTS idx_budgets_biz_period
  ON budgets (business_id, period_ym DESC, status);

-- 3. Budget lines (integer minor units + flexible activity drivers + commentary)
CREATE TABLE IF NOT EXISTS budget_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  budget_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  department_id TEXT,
  period_ym TEXT NOT NULL,
  line_code TEXT NOT NULL,
  line_name TEXT NOT NULL,
  account_code TEXT,
  sku_id TEXT,
  cash_flow_section TEXT CHECK (
    cash_flow_section IS NULL OR cash_flow_section IN ('OPERATING', 'INVESTING', 'FINANCING')
  ),
  direction TEXT NOT NULL DEFAULT 'OUTFLOW'
    CHECK (direction IN ('INFLOW', 'OUTFLOW')),
  budget_mode TEXT NOT NULL DEFAULT 'FIXED'
    CHECK (budget_mode IN ('FIXED', 'FLEXIBLE')),
  static_budget_minor INTEGER NOT NULL DEFAULT 0,
  fixed_amount_minor INTEGER NOT NULL DEFAULT 0,
  variable_amount_minor INTEGER NOT NULL DEFAULT 0,
  activity_driver_type TEXT NOT NULL DEFAULT 'NONE'
    CHECK (activity_driver_type IN ('NONE', 'REVENUE', 'UNITS', 'HEADCOUNT', 'TRANSACTIONS')),
  budget_driver_qty REAL NOT NULL DEFAULT 0,
  actual_driver_qty REAL NOT NULL DEFAULT 0,
  actual_override_minor INTEGER,
  forecast_override_minor INTEGER,
  management_commentary TEXT,
  variance_root_cause TEXT,
  corrective_action TEXT,
  commented_by TEXT,
  commented_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_budget_lines_biz_budget
  ON budget_lines (business_id, budget_id, period_ym);

CREATE INDEX IF NOT EXISTS idx_budget_lines_biz_acct
  ON budget_lines (business_id, account_code, period_ym);

-- 4. Links between budget/capex events and posted balanced GL journals
CREATE TABLE IF NOT EXISTS budget_journal_links (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  budget_id TEXT NOT NULL,
  budget_line_id TEXT,
  journal_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  entry_date TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_journal_links_idem
  ON budget_journal_links (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_budget_journal_links_budget
  ON budget_journal_links (business_id, budget_id, entry_date DESC);

-- 5. Capital investment appraisal projects & comparison scenarios
CREATE TABLE IF NOT EXISTS capital_projects (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  department_id TEXT,
  budget_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'EXPANSION',
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'EVALUATING', 'APPROVED', 'ACTIVE', 'REJECTED', 'COMPLETED')),
  currency TEXT NOT NULL DEFAULT 'KES',
  initial_outlay_minor INTEGER NOT NULL DEFAULT 0 CHECK (initial_outlay_minor >= 0),
  salvage_value_minor INTEGER NOT NULL DEFAULT 0,
  project_life_periods INTEGER NOT NULL DEFAULT 5 CHECK (project_life_periods BETWEEN 1 AND 50),
  discount_rate_bps INTEGER NOT NULL DEFAULT 0,
  finance_rate_bps INTEGER NOT NULL DEFAULT 0,
  reinvest_rate_bps INTEGER NOT NULL DEFAULT 0,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  risk_free_rate_bps INTEGER NOT NULL DEFAULT 0,
  beta_milli INTEGER NOT NULL DEFAULT 1000,
  market_risk_premium_bps INTEGER NOT NULL DEFAULT 0,
  equity_value_minor INTEGER NOT NULL DEFAULT 0,
  debt_value_minor INTEGER NOT NULL DEFAULT 0,
  pre_tax_cost_of_debt_bps INTEGER NOT NULL DEFAULT 0,
  cash_flows_json TEXT NOT NULL,
  scenarios_json TEXT,
  management_commentary TEXT,
  approved_journal_id TEXT,
  approved_by TEXT,
  approved_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_capital_projects_biz_status
  ON capital_projects (business_id, status, updated_at DESC);

-- 6. Seed effective-dated placeholder rules for existing businesses (all NEEDS_VERIFICATION)
INSERT OR IGNORE INTO budget_capital_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'bcr_tax_shield_' || b.id,
  b.id,
  NULL,
  'CORPORATE_TAX_SHIELD_RATE_BPS',
  'CORPORATE_TAX_SHIELD_PLACEHOLDER',
  0,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Effective-dated corporate tax rate for WACC tax shield and after-tax cash flows (0 bps until verified).',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO budget_capital_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'bcr_rf_' || b.id,
  b.id,
  NULL,
  'RISK_FREE_RATE_BPS',
  'RISK_FREE_RATE_PLACEHOLDER',
  0,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Effective-dated risk-free benchmark rate for CAPM (0 bps until verified against Treasury benchmark).',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO budget_capital_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'bcr_erp_' || b.id,
  b.id,
  NULL,
  'EQUITY_MARKET_RISK_PREMIUM_BPS',
  'MARKET_RISK_PREMIUM_PLACEHOLDER',
  0,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Effective-dated equity market risk premium for CAPM (0 bps until verified by finance policy).',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO budget_capital_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'bcr_hurdle_' || b.id,
  b.id,
  NULL,
  'DEFAULT_WACC_HURDLE_BPS',
  'WACC_HURDLE_PLACEHOLDER',
  0,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Default capital hurdle / WACC rate in bps (0 bps until verified by management).',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO budget_capital_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'bcr_var_alert_' || b.id,
  b.id,
  NULL,
  'BUDGET_VARIANCE_ALERT_THRESHOLD_BPS',
  'INTERNAL_VARIANCE_ALERT',
  1000,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Threshold in bps (1000 = 10%) above which unfavourable variances require management commentary.',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO budget_capital_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_minor,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'bcr_capex_limit_' || b.id,
  b.id,
  NULL,
  'CAPEX_APPROVAL_THRESHOLD_MINOR',
  'CAPEX_GOVERNANCE_THRESHOLD',
  NULL,
  0,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Capital expenditure approval threshold in minor units (0 until verified by board/owner).',
  b.created_at,
  b.updated_at
FROM businesses b;
