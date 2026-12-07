-- 0029_period_close_schedules.sql
-- Adds period close checklists, daily/monthly/annual close records, prior-period adjustments,
-- automated accrual/prepayment/deferred-revenue schedules, provisions & contingencies,
-- equity transactions, effective-dated close policy rules (NEEDS_VERIFICATION),
-- extended COA system accounts (1360, 2250, 2450, 3030), and jobs_v3 schedule_release type.

-- 1. Extend existing accounting_periods (created in 0027 with OPEN / SOFT_LOCKED / LOCKED)
ALTER TABLE accounting_periods ADD COLUMN fiscal_year INTEGER;
ALTER TABLE accounting_periods ADD COLUMN soft_closed_by TEXT;
ALTER TABLE accounting_periods ADD COLUMN soft_closed_at TEXT;
ALTER TABLE accounting_periods ADD COLUMN closed_by TEXT;
ALTER TABLE accounting_periods ADD COLUMN closed_at TEXT;
ALTER TABLE accounting_periods ADD COLUMN closing_journal_id TEXT;
ALTER TABLE accounting_periods ADD COLUMN checklist_snapshot_json TEXT;
ALTER TABLE accounting_periods ADD COLUMN opened_next_period_ym TEXT;

UPDATE accounting_periods
SET fiscal_year = CAST(SUBSTR(period_ym, 1, 4) AS INTEGER)
WHERE fiscal_year IS NULL AND LENGTH(period_ym) >= 4;

-- 2. Seed additional postable COA accounts for accruals, prepayments, provisions, and reserves
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '1360', 'Prepaid Expenses Asset', 'ASSET', 'DEBIT', 'prepayment', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '2250', 'Accrued Expenses Payable', 'LIABILITY', 'CREDIT', 'accrual', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '2450', 'Provisions & Contingencies Liability', 'LIABILITY', 'CREDIT', 'provision', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '3030', 'Capital & Statutory Reserves', 'EQUITY', 'CREDIT', 'reserve', 'core', 1, 1, 1, b.created_at
FROM businesses b;

-- 3. Daily close records (branch-scoped daily Z/POS/bank reconciliation lock)
CREATE TABLE IF NOT EXISTS daily_closes (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  close_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'CLOSED' CHECK (status IN ('CLOSED', 'REOPENED')),
  sales_count INTEGER NOT NULL DEFAULT 0,
  gross_sales_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  cash_minor INTEGER NOT NULL DEFAULT 0,
  mpesa_minor INTEGER NOT NULL DEFAULT 0,
  card_bank_minor INTEGER NOT NULL DEFAULT 0,
  unreconciled_count INTEGER NOT NULL DEFAULT 0,
  unapproved_count INTEGER NOT NULL DEFAULT 0,
  unposted_count INTEGER NOT NULL DEFAULT 0,
  checklist_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  closed_by TEXT NOT NULL,
  closed_at TEXT NOT NULL,
  notes TEXT,
  UNIQUE (business_id, branch_id, close_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_closes_biz_date
  ON daily_closes (business_id, close_date DESC, branch_id);

-- 4. Period closing checklist snapshots
CREATE TABLE IF NOT EXISTS period_close_checklists (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  unreconciled_bank_count INTEGER NOT NULL DEFAULT 0,
  unposted_docs_count INTEGER NOT NULL DEFAULT 0,
  unapproved_items_count INTEGER NOT NULL DEFAULT 0,
  open_suspense_count INTEGER NOT NULL DEFAULT 0,
  ready_to_close INTEGER NOT NULL DEFAULT 0,
  items_json TEXT NOT NULL,
  checked_by TEXT NOT NULL,
  checked_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_period_close_checklists_biz_ym
  ON period_close_checklists (business_id, period_ym, checked_at DESC);

-- 5. Annual closes (roll P&L to Retained Earnings 3020 & open next fiscal year)
CREATE TABLE IF NOT EXISTS annual_closes (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  fiscal_year INTEGER NOT NULL,
  start_period_ym TEXT NOT NULL,
  end_period_ym TEXT NOT NULL,
  close_date TEXT NOT NULL,
  total_revenue_minor INTEGER NOT NULL DEFAULT 0,
  total_expense_minor INTEGER NOT NULL DEFAULT 0,
  net_profit_minor INTEGER NOT NULL DEFAULT 0,
  closing_journal_id TEXT NOT NULL,
  next_fiscal_year INTEGER NOT NULL,
  opened_next_period_ym TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'CLOSED' CHECK (status IN ('CLOSED')),
  idempotency_key TEXT NOT NULL,
  closed_by TEXT NOT NULL,
  closed_at TEXT NOT NULL,
  UNIQUE (business_id, fiscal_year)
);

CREATE INDEX IF NOT EXISTS idx_annual_closes_biz_fy
  ON annual_closes (business_id, fiscal_year DESC);

-- 6. Prior-period adjustment log (links to postJournal entry)
CREATE TABLE IF NOT EXISTS prior_period_adjustments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  target_period_ym TEXT NOT NULL,
  adjustment_date TEXT NOT NULL,
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('RETAINED_EARNINGS_RESTATEMENT', 'PRIOR_PERIOD_CORRECTION')),
  description TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  debit_account_code TEXT NOT NULL,
  credit_account_code TEXT NOT NULL,
  journal_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  approved_by TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_prior_period_adj_biz
  ON prior_period_adjustments (business_id, target_period_ym DESC, created_at DESC);

-- 7. Accrual, Prepayment, and Deferred Revenue schedules
CREATE TABLE IF NOT EXISTS accounting_schedules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  schedule_type TEXT NOT NULL CHECK (schedule_type IN ('ACCRUAL', 'PREPAYMENT', 'DEFERRED_REVENUE')),
  title TEXT NOT NULL,
  counterparty TEXT,
  source_account_code TEXT NOT NULL,
  recognition_account_code TEXT NOT NULL,
  settlement_account_code TEXT,
  tax_ty_cd TEXT NOT NULL DEFAULT 'D',
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL CHECK (total_minor > 0),
  recognized_minor INTEGER NOT NULL DEFAULT 0,
  periods_total INTEGER NOT NULL CHECK (periods_total >= 1),
  periods_recognized INTEGER NOT NULL DEFAULT 0,
  start_period_ym TEXT NOT NULL,
  next_release_date TEXT NOT NULL,
  cadence TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('monthly', 'quarterly')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
  origin_journal_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_accounting_schedules_biz_due
  ON accounting_schedules (business_id, status, next_release_date ASC);

CREATE TABLE IF NOT EXISTS accounting_schedule_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  schedule_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  period_ym TEXT NOT NULL,
  release_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'POSTED', 'SKIPPED')),
  journal_id TEXT,
  posted_at TEXT,
  idempotency_key TEXT,
  UNIQUE (business_id, schedule_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_accounting_sched_lines_due
  ON accounting_schedule_lines (status, release_date ASC, business_id);

-- 8. Provisions & Contingencies
CREATE TABLE IF NOT EXISTS provisions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  kind TEXT NOT NULL CHECK (kind IN ('PROVISION', 'CONTINGENT_LIABILITY', 'CONTINGENT_ASSET')),
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  probability_bps INTEGER NOT NULL DEFAULT 5000,
  provision_account_code TEXT NOT NULL DEFAULT '2450',
  expense_account_code TEXT NOT NULL DEFAULT '5230',
  initial_minor INTEGER NOT NULL DEFAULT 0,
  utilised_minor INTEGER NOT NULL DEFAULT 0,
  released_minor INTEGER NOT NULL DEFAULT 0,
  remaining_minor INTEGER NOT NULL DEFAULT 0,
  effective_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DISCLOSED_ONLY', 'ACTIVE', 'UTILISED', 'RELEASED', 'CLOSED')),
  create_journal_id TEXT,
  notes TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_provisions_biz_status
  ON provisions (business_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS provision_movements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  provision_id TEXT NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('CREATE', 'UTILISE', 'RELEASE')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  counterpart_account_code TEXT NOT NULL,
  movement_date TEXT NOT NULL,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  memo TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_provision_movements_prov
  ON provision_movements (business_id, provision_id, created_at DESC);

-- 9. Equity Transactions (Capital Contributions, Drawings, Reserves)
CREATE TABLE IF NOT EXISTS equity_transactions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  tx_type TEXT NOT NULL CHECK (tx_type IN ('CAPITAL_CONTRIBUTION', 'OWNER_DRAWING', 'RESERVE_TRANSFER', 'RESERVE_RELEASE')),
  stakeholder_name TEXT,
  equity_account_code TEXT NOT NULL,
  counterpart_account_code TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  tx_date TEXT NOT NULL,
  journal_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  memo TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_equity_tx_biz_date
  ON equity_transactions (business_id, tx_date DESC, created_at DESC);

-- 10. Effective-dated accounting close policy rules (never hardcoded; seeded NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS accounting_close_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  rule_code TEXT NOT NULL,
  rule_name TEXT NOT NULL,
  numeric_value INTEGER NOT NULL DEFAULT 0,
  text_value TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_accounting_close_rules_biz
  ON accounting_close_rules (business_id, rule_code, active, effective_from DESC);

INSERT OR IGNORE INTO accounting_close_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'acr_fyend_' || b.id, b.id, 'FISCAL_YEAR_END_MONTH',
  'Fiscal Year End Calendar Month (1-12)', 12, '12',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default calendar year-end month; verify against business constitutional documents.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO accounting_close_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'acr_chk_' || b.id, b.id, 'REQUIRE_CHECKLIST_ZERO_BLOCKERS',
  'Require Closing Checklist Zero Blockers Before Lock (1=Yes, 0=Warn)', 1, 'strict',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Controls whether monthly/annual close blocks on unreconciled/unposted/unapproved items.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO accounting_close_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'acr_prov_' || b.id, b.id, 'PROVISION_RECOGNITION_MIN_BPS',
  'Minimum Probability Basis Points for Provision Recognition (IAS 37)', 5000, '50%',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Threshold (>5000 bps = >50%) separating balance-sheet provisions from contingent disclosures.',
  b.created_at
FROM businesses b;

-- 11. Expand jobs.type CHECK constraint to support schedule_release
CREATE TABLE IF NOT EXISTS jobs_v3 (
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
      'schedule_release'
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

INSERT OR IGNORE INTO jobs_v3 (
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
ALTER TABLE jobs_v3 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);
