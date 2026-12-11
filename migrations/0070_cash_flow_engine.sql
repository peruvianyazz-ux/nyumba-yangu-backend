-- 0070_cash_flow_engine.sql
-- Cash-Flow Forecasting Engine:
-- 1) Effective-dated cash_flow_rules (payday, tax/statutory remittance days, AR ageing collection priors,
--    reserve coverage & stress/tolerance parameters — all seeded rows marked NEEDS_VERIFICATION)
-- 2) Branch-scoped cash_flow_commitments for recurring/planned rent, loan repayments, utilities,
--    payroll, taxes, planned purchases, and refunds
-- 3) Precomputed per-branch and consolidated 90-day cash_flow_snapshots (Base/Best/Worst cases,
--    30/60/90d liquidity shortfall probabilities in bps, estimated shortage dates, recommended reserve)
-- All money amounts stored as integer minor units (*_minor); probabilities/rates in basis points (*_bps).

CREATE TABLE IF NOT EXISTS cash_flow_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'PAYROLL_PAY_DAY',
      'TAX_REMITTANCE_DAY',
      'STATUTORY_REMITTANCE_DAY',
      'RESERVE_COVERAGE_DAYS',
      'TARGET_SHORTFALL_TOLERANCE_BPS',
      'MIN_CASH_THRESHOLD_MINOR',
      'AR_PRIOR_CURRENT_BPS',
      'AR_PRIOR_0_30_BPS',
      'AR_PRIOR_31_60_BPS',
      'AR_PRIOR_61_90_BPS',
      'AR_PRIOR_90_PLUS_BPS',
      'BEST_CASE_UPLIFT_BPS',
      'WORST_CASE_STRESS_BPS'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('minor', 'bps', 'days', 'day_of_month')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_cash_flow_rules_lookup
  ON cash_flow_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_payday_' || b.id, b.id, '*', 'PAYROLL_PAY_DAY', 28, 'day_of_month',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default monthly payroll disbursement day of month (28th). Verify against HR policy.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_taxday_' || b.id, b.id, '*', 'TAX_REMITTANCE_DAY', 20, 'day_of_month',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default monthly VAT / Turnover Tax remittance day of month. Verify filing schedule.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_statday_' || b.id, b.id, '*', 'STATUTORY_REMITTANCE_DAY', 9, 'day_of_month',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default monthly payroll statutory remittance day of month. Verify statutory due date.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_rescov_' || b.id, b.id, '*', 'RESERVE_COVERAGE_DAYS', 14, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Target operating cash reserve floor in days of committed daily cash outflows (14 days).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_tol_' || b.id, b.id, '*', 'TARGET_SHORTFALL_TOLERANCE_BPS', 500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum acceptable 90-day liquidity shortfall tail risk (5.00% = 500 bps) for reserve sizing.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_thresh_' || b.id, b.id, '*', 'MIN_CASH_THRESHOLD_MINOR', 0, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Liquidity shortfall trigger floor in integer minor units (0 = below zero cash balance).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_arcur_' || b.id, b.id, '*', 'AR_PRIOR_CURRENT_BPS', 9200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Prior collection probability (92.00%) for current / not-yet-due receivables when history is sparse.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_ar30_' || b.id, b.id, '*', 'AR_PRIOR_0_30_BPS', 8200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Prior collection probability (82.00%) for 0-30 days overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_ar60_' || b.id, b.id, '*', 'AR_PRIOR_31_60_BPS', 6200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Prior collection probability (62.00%) for 31-60 days overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_ar90_' || b.id, b.id, '*', 'AR_PRIOR_61_90_BPS', 4000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Prior collection probability (40.00%) for 61-90 days overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_ar90p_' || b.id, b.id, '*', 'AR_PRIOR_90_PLUS_BPS', 2000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Prior collection probability (20.00%) for 90+ days overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_best_' || b.id, b.id, '*', 'BEST_CASE_UPLIFT_BPS', 1500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Fallback best-case inflow uplift (+15.00%) when forecast interval history is sparse.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO cash_flow_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'cfr_worst_' || b.id, b.id, '*', 'WORST_CASE_STRESS_BPS', 2500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Fallback worst-case inflow stress haircut (-25.00%) when forecast interval history is sparse.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS cash_flow_commitments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  direction TEXT NOT NULL DEFAULT 'OUTFLOW' CHECK (direction IN ('INFLOW', 'OUTFLOW')),
  category TEXT NOT NULL CHECK (
    category IN (
      'RENT',
      'PAYROLL',
      'TAX',
      'LOAN_REPAYMENT',
      'UTILITIES',
      'PLANNED_PURCHASE',
      'SUPPLIER_PAYMENT',
      'REFUND',
      'OTHER_INFLOW',
      'OTHER_OUTFLOW'
    )
  ),
  title TEXT NOT NULL,
  counterparty_name TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'KES',
  cadence TEXT NOT NULL DEFAULT 'ONE_OFF' CHECK (
    cadence IN ('ONE_OFF', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY')
  ),
  start_date TEXT NOT NULL,
  end_date TEXT,
  due_day_of_month INTEGER CHECK (due_day_of_month IS NULL OR (due_day_of_month >= 1 AND due_day_of_month <= 31)),
  expense_or_liability_account_code TEXT,
  cash_account_code TEXT DEFAULT '1020',
  probability_bps INTEGER NOT NULL DEFAULT 10000 CHECK (probability_bps >= 0 AND probability_bps <= 10000),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'SETTLED', 'CANCELLED')),
  last_settled_date TEXT,
  last_journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_cf_commitments_lookup
  ON cash_flow_commitments (business_id, branch_id, status, category, start_date);

CREATE TABLE IF NOT EXISTS cash_flow_snapshots (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  as_of_date TEXT NOT NULL,
  horizon_days INTEGER NOT NULL DEFAULT 90,
  starting_cash_minor INTEGER NOT NULL DEFAULT 0,
  recommended_min_reserve_minor INTEGER NOT NULL DEFAULT 0,
  reserve_gap_minor INTEGER NOT NULL DEFAULT 0,
  shortfall_prob_30d_bps INTEGER NOT NULL DEFAULT 0,
  shortfall_prob_60d_bps INTEGER NOT NULL DEFAULT 0,
  shortfall_prob_90d_bps INTEGER NOT NULL DEFAULT 0,
  estimated_shortage_date_base TEXT,
  estimated_shortage_date_worst TEXT,
  estimated_shortage_date_expected TEXT,
  base_closing_30d_minor INTEGER NOT NULL DEFAULT 0,
  base_closing_60d_minor INTEGER NOT NULL DEFAULT 0,
  base_closing_90d_minor INTEGER NOT NULL DEFAULT 0,
  best_closing_90d_minor INTEGER NOT NULL DEFAULT 0,
  worst_closing_90d_minor INTEGER NOT NULL DEFAULT 0,
  learned_collection_rates_json TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  daily_series_json TEXT NOT NULL,
  computed_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_cf_snapshots_lookup
  ON cash_flow_snapshots (business_id, branch_id, as_of_date DESC, updated_at DESC);
