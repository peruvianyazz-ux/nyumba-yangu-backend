-- 0034_fixed_assets_leases_deferred_tax.sql
-- Fixed Assets Register (categories, locations, straight-line/reducing-balance/units-of-production),
-- Revaluation, Impairment, Disposal, Monthly Depreciation Job, IFRS 16 Simplified Leases,
-- and Deferred Tax Placeholders behind an effective-dated settings/rules model.
-- Note: Existing fixed_assets table from 0019 uses legacy REAL *_kes columns; we extend it with
-- integer *_minor columns and keep both synchronized for backwards compatibility.

-- 1. Seed additional COA accounts for PPE impairment, revaluation surplus, ROU leases, disposals, and deferred tax
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1530', 'Right-of-Use (ROU) Lease Assets', 'ASSET', 'DEBIT', 'fixed_asset_rou', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1535', 'Accumulated Depreciation - ROU Lease Assets', 'ASSET', 'CREDIT', 'contra_rou_asset', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1540', 'Accumulated Impairment Loss - PPE', 'ASSET', 'CREDIT', 'contra_fixed_asset', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1590', 'Deferred Tax Asset (Placeholder)', 'ASSET', 'DEBIT', 'deferred_tax_asset', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2510', 'Lease Liability (IFRS 16)', 'LIABILITY', 'CREDIT', 'lease_liability', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2590', 'Deferred Tax Liability (Placeholder)', 'LIABILITY', 'CREDIT', 'deferred_tax_liability', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '3040', 'Revaluation Surplus Reserve (OCI)', 'EQUITY', 'CREDIT', 'revaluation_reserve', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4140', 'Gain on Asset Disposal & Impairment Reversal', 'REVENUE', 'CREDIT', 'asset_disposal_gain', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5245', 'Asset Impairment & Revaluation Loss', 'EXPENSE', 'DEBIT', 'non_cash_opex', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5246', 'Loss on Fixed Asset Disposal', 'EXPENSE', 'DEBIT', 'asset_disposal_loss', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5280', 'Lease Finance Interest Expense', 'EXPENSE', 'DEBIT', 'finance_cost', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5290', 'Deferred Tax Expense / (Credit) Placeholder', 'EXPENSE', 'DEBIT', 'income_tax', 'core', 1, 1, 1, b.created_at
FROM businesses b;

-- 2. Fixed Asset Categories & Locations
CREATE TABLE IF NOT EXISTS fixed_asset_categories (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  default_method TEXT NOT NULL DEFAULT 'STRAIGHT_LINE'
    CHECK (default_method IN ('STRAIGHT_LINE', 'REDUCING_BALANCE', 'UNITS_OF_PRODUCTION', 'NONE')),
  default_life_months INTEGER NOT NULL DEFAULT 48 CHECK (default_life_months >= 0),
  default_rb_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_rb_rate_bps >= 0),
  tax_allowance_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_allowance_rate_bps >= 0),
  asset_account_code TEXT NOT NULL DEFAULT '1500',
  accum_dep_account_code TEXT NOT NULL DEFAULT '1510',
  dep_expense_account_code TEXT NOT NULL DEFAULT '5240',
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code)
);

CREATE INDEX IF NOT EXISTS idx_fa_categories_biz
  ON fixed_asset_categories (business_id, active, name);

CREATE TABLE IF NOT EXISTS fixed_asset_locations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  custodian TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code)
);

CREATE INDEX IF NOT EXISTS idx_fa_locations_biz
  ON fixed_asset_locations (business_id, branch_id, active);

-- 3. Extend fixed_assets with integer minor units, categories, locations, methods, reval, impairment & disposal
ALTER TABLE fixed_assets ADD COLUMN branch_id TEXT NOT NULL DEFAULT 'main';
ALTER TABLE fixed_assets ADD COLUMN asset_code TEXT;
ALTER TABLE fixed_assets ADD COLUMN serial_no TEXT;
ALTER TABLE fixed_assets ADD COLUMN category_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN location_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN in_service_date TEXT;
ALTER TABLE fixed_assets ADD COLUMN depreciation_method TEXT NOT NULL DEFAULT 'STRAIGHT_LINE';
ALTER TABLE fixed_assets ADD COLUMN reducing_balance_rate_bps INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN total_estimated_units INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN units_produced_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN cost_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN salvage_value_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN accumulated_dep_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN net_revaluation_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN revaluation_reserve_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN impairment_loss_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN carrying_amount_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN tax_wdv_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN asset_account_code TEXT NOT NULL DEFAULT '1500';
ALTER TABLE fixed_assets ADD COLUMN accum_dep_account_code TEXT NOT NULL DEFAULT '1510';
ALTER TABLE fixed_assets ADD COLUMN dep_expense_account_code TEXT NOT NULL DEFAULT '5240';
ALTER TABLE fixed_assets ADD COLUMN disposal_date TEXT;
ALTER TABLE fixed_assets ADD COLUMN disposal_proceeds_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN disposal_gain_loss_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_assets ADD COLUMN acquisition_journal_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN disposal_journal_id TEXT;
ALTER TABLE fixed_assets ADD COLUMN idempotency_key TEXT;

UPDATE fixed_assets
SET
  cost_minor = CASE WHEN cost_minor = 0 THEN CAST(ROUND(cost_kes * 100) AS INTEGER) ELSE cost_minor END,
  salvage_value_minor = CASE WHEN salvage_value_minor = 0 THEN CAST(ROUND(salvage_value_kes * 100) AS INTEGER) ELSE salvage_value_minor END,
  accumulated_dep_minor = CASE WHEN accumulated_dep_minor = 0 THEN CAST(ROUND(accumulated_dep_kes * 100) AS INTEGER) ELSE accumulated_dep_minor END,
  in_service_date = COALESCE(in_service_date, purchase_date),
  carrying_amount_minor = CASE
    WHEN carrying_amount_minor = 0 THEN MAX(0, CAST(ROUND((cost_kes - accumulated_dep_kes) * 100) AS INTEGER))
    ELSE carrying_amount_minor
  END,
  tax_wdv_minor = CASE
    WHEN tax_wdv_minor = 0 THEN MAX(0, CAST(ROUND((cost_kes - accumulated_dep_kes) * 100) AS INTEGER))
    ELSE tax_wdv_minor
  END;

CREATE INDEX IF NOT EXISTS idx_fixed_assets_biz_branch
  ON fixed_assets (business_id, branch_id, status, purchase_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fixed_assets_biz_idem
  ON fixed_assets (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 4. Depreciation runs & per-asset lines
CREATE TABLE IF NOT EXISTS fixed_asset_depreciation_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  period_ym TEXT NOT NULL,
  run_date TEXT NOT NULL,
  asset_count INTEGER NOT NULL DEFAULT 0,
  total_depreciation_minor INTEGER NOT NULL DEFAULT 0,
  triggered_by TEXT NOT NULL DEFAULT 'manual',
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_fa_dep_runs_biz
  ON fixed_asset_depreciation_runs (business_id, period_ym DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS fixed_asset_depreciation_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  method TEXT NOT NULL,
  units_used INTEGER NOT NULL DEFAULT 0,
  opening_nbv_minor INTEGER NOT NULL,
  depreciation_minor INTEGER NOT NULL CHECK (depreciation_minor >= 0),
  closing_nbv_minor INTEGER NOT NULL,
  journal_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, asset_id, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_fa_dep_lines_asset
  ON fixed_asset_depreciation_lines (business_id, asset_id, period_ym DESC);

-- 5. Immutable asset lifecycle events (ACQUISITION, DEPRECIATION, REVALUATION, IMPAIRMENT, IMPAIRMENT_REVERSAL, DISPOSAL)
CREATE TABLE IF NOT EXISTS fixed_asset_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  asset_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'ACQUISITION',
      'DEPRECIATION',
      'REVALUATION',
      'IMPAIRMENT',
      'IMPAIRMENT_REVERSAL',
      'DISPOSAL'
    )
  ),
  event_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  carrying_before_minor INTEGER NOT NULL DEFAULT 0,
  carrying_after_minor INTEGER NOT NULL DEFAULT 0,
  gain_loss_minor INTEGER NOT NULL DEFAULT 0,
  reserve_delta_minor INTEGER NOT NULL DEFAULT 0,
  recoverable_amount_minor INTEGER,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_fa_events_asset
  ON fixed_asset_events (business_id, asset_id, event_date DESC, created_at DESC);

-- 6. Simplified Lease Accounting (IFRS 16 style ROU Asset & Lease Liability)
CREATE TABLE IF NOT EXISTS fixed_asset_leases (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  location_id TEXT,
  lease_code TEXT NOT NULL,
  lessor_name TEXT NOT NULL,
  asset_description TEXT NOT NULL,
  start_date TEXT NOT NULL,
  term_months INTEGER NOT NULL CHECK (term_months >= 1),
  payment_frequency TEXT NOT NULL DEFAULT 'monthly' CHECK (payment_frequency IN ('monthly', 'quarterly')),
  payment_minor INTEGER NOT NULL CHECK (payment_minor > 0),
  discount_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (discount_rate_bps >= 0),
  initial_direct_costs_minor INTEGER NOT NULL DEFAULT 0 CHECK (initial_direct_costs_minor >= 0),
  initial_rou_minor INTEGER NOT NULL CHECK (initial_rou_minor > 0),
  initial_liability_minor INTEGER NOT NULL CHECK (initial_liability_minor > 0),
  rou_accum_dep_minor INTEGER NOT NULL DEFAULT 0,
  liability_balance_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'TERMINATED')),
  origin_journal_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_fa_leases_biz
  ON fixed_asset_leases (business_id, status, start_date DESC);

CREATE TABLE IF NOT EXISTS fixed_asset_lease_schedule_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  period_ym TEXT NOT NULL,
  due_date TEXT NOT NULL,
  opening_liability_minor INTEGER NOT NULL,
  payment_minor INTEGER NOT NULL,
  interest_minor INTEGER NOT NULL,
  principal_minor INTEGER NOT NULL,
  closing_liability_minor INTEGER NOT NULL,
  rou_dep_minor INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'POSTED')),
  payment_journal_id TEXT,
  dep_journal_id TEXT,
  posted_at TEXT,
  UNIQUE (business_id, lease_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_fa_lease_sched_due
  ON fixed_asset_lease_schedule_lines (business_id, lease_id, status, seq ASC);

-- 7. Fixed Asset Settings, Effective-Dated Tax/Policy Rules (NEEDS_VERIFICATION), and Deferred Tax Placeholders
CREATE TABLE IF NOT EXISTS fixed_asset_settings (
  business_id TEXT PRIMARY KEY,
  deferred_tax_enabled INTEGER NOT NULL DEFAULT 0,
  revaluation_model_enabled INTEGER NOT NULL DEFAULT 1,
  auto_monthly_dep_job INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fixed_asset_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  rule_code TEXT NOT NULL,
  rule_name TEXT NOT NULL,
  numeric_value INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fa_rules_biz
  ON fixed_asset_rules (business_id, rule_code, active, effective_from DESC);

INSERT OR IGNORE INTO fixed_asset_settings (
  business_id, deferred_tax_enabled, revaluation_model_enabled, auto_monthly_dep_job, updated_by, updated_at
)
SELECT b.id, 0, 1, 0, 'migration:0034', b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fixed_asset_rules (
  id, business_id, rule_code, rule_name, numeric_value, effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'far_dtax_' || b.id, b.id, 'DEFERRED_TAX_RATE_BPS',
  'Corporate Income Tax Rate for Deferred Tax (bps; verify statutory rate)',
  0, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder (0 bps). Verify and set statutory tax rate in basis points before enabling deferred tax posting.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fixed_asset_rules (
  id, business_id, rule_code, rule_name, numeric_value, effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'far_capallow_' || b.id, b.id, 'CAPITAL_ALLOWANCE_DEFAULT_BPS',
  'Default Annual Tax Wear-and-Tear / Capital Allowance Rate (bps; verify Income Tax Act schedule)',
  0, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder (0 bps). Verify applicable Kenyan capital allowance / investment deduction rate by asset class.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fixed_asset_rules (
  id, business_id, rule_code, rule_name, numeric_value, effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'far_ibr_' || b.id, b.id, 'LEASE_DEFAULT_IBR_BPS',
  'Default Incremental Borrowing Rate for IFRS 16 Leases (annual bps)',
  0, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder (0 bps). Set entity incremental borrowing rate in basis points per lease or policy.',
  b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS deferred_tax_snapshots (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  total_accounting_nbv_minor INTEGER NOT NULL DEFAULT 0,
  total_tax_wdv_minor INTEGER NOT NULL DEFAULT 0,
  total_rou_net_minor INTEGER NOT NULL DEFAULT 0,
  taxable_temp_diff_minor INTEGER NOT NULL DEFAULT 0,
  deductible_temp_diff_minor INTEGER NOT NULL DEFAULT 0,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  dtl_minor INTEGER NOT NULL DEFAULT 0,
  dta_minor INTEGER NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  journal_id TEXT,
  breakdown_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_deferred_tax_snap_biz
  ON deferred_tax_snapshots (business_id, period_ym DESC, created_at DESC);

-- 8. Expand jobs.type CHECK constraint to support fixed_asset_depreciation
CREATE TABLE IF NOT EXISTS jobs_v4 (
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
      'fixed_asset_depreciation'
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

INSERT OR IGNORE INTO jobs_v4 (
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
ALTER TABLE jobs_v4 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);
