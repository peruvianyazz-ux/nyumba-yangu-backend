-- 0031_bank_reconciliation.sql
-- Bank & M-Pesa statement reconciliation (accounts 1020 & 1030),
-- effective-dated matching & fee/interest rules (NEEDS_VERIFICATION),
-- period reconciliation sign-offs, and COA accounts 5270 & 4120.
-- All money columns are stored as integer minor units (*_minor).

-- 1. Seed Bank/M-Pesa Charges Expense (5270) and Interest Income (4120)
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '5270', 'Bank & M-Pesa Charges Expense', 'EXPENSE', 'DEBIT', 'bank_fee', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '4120', 'Bank & M-Pesa Interest Income', 'REVENUE', 'CREDIT', 'interest_income', 'core', 1, 1, 1, b.created_at
FROM businesses b;

-- 2. Statement Import Batches
CREATE TABLE IF NOT EXISTS bank_statement_imports (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  account_code TEXT NOT NULL CHECK (account_code IN ('1020', '1030')),
  statement_format TEXT NOT NULL CHECK (
    statement_format IN ('MPESA_TILL_CSV', 'MPESA_PAYBILL_CSV', 'KENYA_BANK_CSV', 'KENYA_BANK_XLSX', 'GENERIC_CSV')
  ),
  file_name TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL,
  imported_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bank_stmt_imports_biz
  ON bank_statement_imports (business_id, account_code, created_at DESC);

-- 3. Normalized Bank & M-Pesa Statement Lines
CREATE TABLE IF NOT EXISTS bank_statement_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  import_id TEXT NOT NULL,
  account_code TEXT NOT NULL CHECK (account_code IN ('1020', '1030')),
  statement_format TEXT NOT NULL CHECK (
    statement_format IN ('MPESA_TILL_CSV', 'MPESA_PAYBILL_CSV', 'KENYA_BANK_CSV', 'KENYA_BANK_XLSX', 'GENERIC_CSV')
  ),
  line_no INTEGER NOT NULL,
  tx_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  value_date TEXT,
  external_ref TEXT,
  counterparty_name TEXT,
  description TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('CREDIT', 'DEBIT')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  running_balance_minor INTEGER,
  line_fingerprint TEXT NOT NULL,
  match_status TEXT NOT NULL DEFAULT 'UNMATCHED' CHECK (
    match_status IN ('UNMATCHED', 'AUTO_MATCHED', 'MANUAL_MATCHED', 'JOURNAL_CREATED', 'IGNORED')
  ),
  matched_target_type TEXT CHECK (
    matched_target_type IS NULL OR matched_target_type IN ('JOURNAL_LINE', 'C2B_POOL', 'GENERATED_JOURNAL')
  ),
  matched_journal_id TEXT,
  matched_journal_line_id TEXT,
  matched_c2b_trans_id TEXT,
  match_confidence_bps INTEGER NOT NULL DEFAULT 0 CHECK (match_confidence_bps >= 0 AND match_confidence_bps <= 10000),
  match_reason TEXT,
  matched_by TEXT,
  matched_at TEXT,
  raw_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, account_code, line_fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_bank_stmt_lines_biz_period
  ON bank_statement_lines (business_id, account_code, period_ym, match_status, tx_date DESC);

CREATE INDEX IF NOT EXISTS idx_bank_stmt_lines_biz_ref
  ON bank_statement_lines (business_id, external_ref);

CREATE INDEX IF NOT EXISTS idx_bank_stmt_lines_biz_journal
  ON bank_statement_lines (business_id, matched_journal_line_id);

-- 4. Effective-dated Bank Reconciliation Rules (never hardcoded; seeded NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS bank_reconciliation_rules (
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

CREATE INDEX IF NOT EXISTS idx_bank_recon_rules_biz
  ON bank_reconciliation_rules (business_id, rule_code, active, effective_from DESC);

INSERT OR IGNORE INTO bank_reconciliation_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'brr_win_' || b.id, b.id, 'RECON_DATE_WINDOW_DAYS',
  'Date Window (+/- Days) for Statement vs Ledger Matching', 3, '3',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum posting date lag in days between statement date and GL entry date.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bank_reconciliation_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'brr_min_' || b.id, b.id, 'RECON_AUTO_MATCH_MIN_BPS',
  'Minimum Confidence Score (bps) Required for Auto-Match', 8500, '85%',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Confidence threshold (0-10000 bps) required before auto-matching statement lines.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bank_reconciliation_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'brr_fuz_' || b.id, b.id, 'RECON_FUZZY_NAME_MIN_BPS',
  'Minimum Fuzzy Name Similarity (bps) for Counterparty Boost', 5500, '55%',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum fuzzy counterparty/narrative similarity score (bps) for amount+date matches.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bank_reconciliation_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'brr_fee_' || b.id, b.id, 'RECON_FEE_EXPENSE_ACCOUNT',
  'Default Expense Account Code for Unmatched Bank/M-Pesa Fees', 5270, '5270',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'COA code debited on one-click fee journal creation.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bank_reconciliation_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'brr_int_' || b.id, b.id, 'RECON_INTEREST_INCOME_ACCOUNT',
  'Default Revenue Account Code for Unmatched Bank/M-Pesa Interest', 4120, '4120',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'COA code credited on one-click interest income journal creation.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO bank_reconciliation_rules (
  id, business_id, rule_code, rule_name, numeric_value, text_value,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'brr_tax_' || b.id, b.id, 'RECON_FEE_TAX_TY_CD',
  'Tax Type Code Applied to Bank/M-Pesa Fee Journals', 0, 'D',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Looks up effective-dated tax_rate_rules; D = non-VATable / verify excise treatment.',
  b.created_at
FROM businesses b;

-- 5. Period Reconciliation Sign-Offs
CREATE TABLE IF NOT EXISTS bank_reconciliation_signoffs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  account_code TEXT NOT NULL CHECK (account_code IN ('1020', '1030')),
  period_ym TEXT NOT NULL,
  statement_opening_minor INTEGER NOT NULL DEFAULT 0,
  statement_closing_minor INTEGER NOT NULL DEFAULT 0,
  gl_closing_minor INTEGER NOT NULL DEFAULT 0,
  unreconciled_statement_count INTEGER NOT NULL DEFAULT 0,
  unreconciled_statement_net_minor INTEGER NOT NULL DEFAULT 0,
  unclaimed_c2b_count INTEGER NOT NULL DEFAULT 0,
  unclaimed_c2b_minor INTEGER NOT NULL DEFAULT 0,
  variance_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SIGNED_OFF' CHECK (status IN ('SIGNED_OFF', 'REOPENED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  signed_off_by TEXT NOT NULL,
  signed_off_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, account_code, period_ym),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_bank_recon_signoffs_biz
  ON bank_reconciliation_signoffs (business_id, period_ym DESC, account_code);
