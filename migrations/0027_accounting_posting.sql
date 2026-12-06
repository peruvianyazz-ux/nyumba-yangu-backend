-- 0027_accounting_posting.sql
-- Adds double-entry GL posting controls: postable COA flag, integer minor-unit columns
-- on journal_entries / journal_lines / account_balances, idempotency_key uniqueness,
-- reversal & suspense & template links, accounting_periods locks,
-- recurring_journal_templates, gl_integrity_runs, and expanded jobs type constraint.

-- 1. COA postable flag + standard inter-branch & suspense system accounts
ALTER TABLE coa_accounts ADD COLUMN is_postable INTEGER NOT NULL DEFAULT 1;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '1190', 'Inter-Branch Due-From (Receivable)', 'ASSET', 'DEBIT', 'inter_branch', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '2190', 'Inter-Branch Due-To (Payable)', 'LIABILITY', 'CREDIT', 'inter_branch', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '2990', 'Suspense & Unclassified Clearing', 'LIABILITY', 'CREDIT', 'suspense', 'core', 1, 1, 1, b.created_at
FROM businesses b;

-- 2. Extend journal_entries with integer minor totals, idempotency, reversal, suspense, and template metadata
ALTER TABLE journal_entries ADD COLUMN idempotency_key TEXT;
ALTER TABLE journal_entries ADD COLUMN total_debit_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE journal_entries ADD COLUMN total_credit_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE journal_entries ADD COLUMN entry_kind TEXT NOT NULL DEFAULT 'STANDARD';
ALTER TABLE journal_entries ADD COLUMN reversed_journal_id TEXT;
ALTER TABLE journal_entries ADD COLUMN reversed_by_journal_id TEXT;
ALTER TABLE journal_entries ADD COLUMN reversal_reason TEXT;
ALTER TABLE journal_entries ADD COLUMN is_suspense INTEGER NOT NULL DEFAULT 0;
ALTER TABLE journal_entries ADD COLUMN suspense_cleared_by_journal_id TEXT;
ALTER TABLE journal_entries ADD COLUMN parent_journal_id TEXT;
ALTER TABLE journal_entries ADD COLUMN template_id TEXT;

UPDATE journal_entries
SET
  total_debit_minor = CAST(ROUND(total_debit_kes * 100) AS INTEGER),
  total_credit_minor = CAST(ROUND(total_credit_kes * 100) AS INTEGER)
WHERE total_debit_minor = 0 AND total_credit_minor = 0 AND (total_debit_kes != 0 OR total_credit_kes != 0);

CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_biz_idem
  ON journal_entries (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_journal_entries_biz_period
  ON journal_entries (business_id, period_ym, entry_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_journal_entries_reversed
  ON journal_entries (business_id, reversed_journal_id);

CREATE INDEX IF NOT EXISTS idx_journal_entries_suspense
  ON journal_entries (business_id, is_suspense, suspense_cleared_by_journal_id);

-- 3. Extend journal_lines with branch_id and integer minor columns
ALTER TABLE journal_lines ADD COLUMN branch_id TEXT;
ALTER TABLE journal_lines ADD COLUMN debit_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE journal_lines ADD COLUMN credit_minor INTEGER NOT NULL DEFAULT 0;

UPDATE journal_lines
SET
  debit_minor = CAST(ROUND(debit_kes * 100) AS INTEGER),
  credit_minor = CAST(ROUND(credit_kes * 100) AS INTEGER)
WHERE debit_minor = 0 AND credit_minor = 0 AND (debit_kes != 0 OR credit_kes != 0);

CREATE INDEX IF NOT EXISTS idx_journal_lines_biz_acct_period
  ON journal_lines (business_id, account_code, period_ym);

-- 4. Extend account_balances with integer minor columns
ALTER TABLE account_balances ADD COLUMN debit_total_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE account_balances ADD COLUMN credit_total_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE account_balances ADD COLUMN net_balance_minor INTEGER NOT NULL DEFAULT 0;

UPDATE account_balances
SET
  debit_total_minor = CAST(ROUND(debit_total * 100) AS INTEGER),
  credit_total_minor = CAST(ROUND(credit_total * 100) AS INTEGER),
  net_balance_minor = CAST(ROUND(net_balance * 100) AS INTEGER)
WHERE debit_total_minor = 0 AND credit_total_minor = 0 AND net_balance_minor = 0
  AND (debit_total != 0 OR credit_total != 0 OR net_balance != 0);

-- 5. Accounting periods for period lock enforcement
CREATE TABLE IF NOT EXISTS accounting_periods (
  business_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SOFT_LOCKED', 'LOCKED')),
  locked_by TEXT,
  locked_at TEXT,
  lock_reason TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_accounting_periods_biz_status
  ON accounting_periods (business_id, status, period_ym DESC);

-- 6. Recurring journal templates (scheduled via D1 jobs queue)
CREATE TABLE IF NOT EXISTS recurring_journal_templates (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  name TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'RECURRING',
  memo TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES',
  fx_rate REAL NOT NULL DEFAULT 1,
  lines_json TEXT NOT NULL,
  cadence TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('daily', 'weekly', 'monthly', 'quarterly')),
  day_of_month INTEGER NOT NULL DEFAULT 1,
  next_run_date TEXT NOT NULL,
  last_run_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recurring_templates_due
  ON recurring_journal_templates (business_id, active, next_run_date ASC);

-- 7. Nightly GL balance integrity check reports
CREATE TABLE IF NOT EXISTS gl_integrity_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  period_ym TEXT,
  status TEXT NOT NULL CHECK (status IN ('OK', 'DRIFT_DETECTED', 'REPAIRED')),
  checked_accounts INTEGER NOT NULL DEFAULT 0,
  drift_count INTEGER NOT NULL DEFAULT 0,
  unbalanced_journals_count INTEGER NOT NULL DEFAULT 0,
  total_drift_minor INTEGER NOT NULL DEFAULT 0,
  report_json TEXT NOT NULL,
  repaired INTEGER NOT NULL DEFAULT 0,
  checked_by TEXT,
  checked_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gl_integrity_runs_biz
  ON gl_integrity_runs (business_id, checked_at DESC);

-- 8. Expand jobs.type CHECK constraint to support recurring_journal and gl_integrity_check
CREATE TABLE IF NOT EXISTS jobs_v2 (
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
      'gl_integrity_check'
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

INSERT OR IGNORE INTO jobs_v2 (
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
ALTER TABLE jobs_v2 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);
