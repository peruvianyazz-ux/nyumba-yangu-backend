-- 0079_personal_finance.sql
-- Consumer Personal Finance: multi-wallet accounts (cash, M-Pesa, bank, SACCO),
-- income/expense/transfer ledger (integer minor units), learned categorisation rules,
-- recurring bills & reminders, savings goals, debt ledger & payments,
-- shared household budgets with role-based access, and effective-dated policy rules.

CREATE TABLE IF NOT EXISTS pf_households (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES',
  coa_business_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_households_owner
  ON pf_households (owner_uid, updated_at DESC);

CREATE TABLE IF NOT EXISTS pf_household_members (
  household_id TEXT NOT NULL,
  member_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'contributor'
    CHECK (role IN ('owner', 'admin', 'editor', 'contributor', 'viewer')),
  invited_by TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (household_id, member_uid)
);

CREATE INDEX IF NOT EXISTS idx_pf_members_user
  ON pf_household_members (member_uid, active, household_id);

CREATE TABLE IF NOT EXISTS pf_wallets (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  name TEXT NOT NULL,
  wallet_type TEXT NOT NULL CHECK (wallet_type IN ('cash', 'mpesa', 'bank', 'sacco')),
  provider_name TEXT,
  account_ref TEXT,
  currency TEXT NOT NULL DEFAULT 'KES',
  coa_account_code TEXT NOT NULL DEFAULT '1010',
  opening_balance_minor INTEGER NOT NULL DEFAULT 0,
  current_balance_minor INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_wallets_household
  ON pf_wallets (household_id, active, wallet_type);

CREATE TABLE IF NOT EXISTS pf_transactions (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  created_by_uid TEXT NOT NULL,
  created_by_username TEXT,
  kind TEXT NOT NULL CHECK (
    kind IN (
      'income',
      'expense',
      'transfer',
      'bill_payment',
      'goal_contribution',
      'goal_withdrawal',
      'debt_payment'
    )
  ),
  wallet_id TEXT NOT NULL,
  counterparty_wallet_id TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  tx_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  category TEXT NOT NULL,
  merchant_or_source TEXT NOT NULL,
  item_name TEXT,
  quantity REAL NOT NULL DEFAULT 1,
  unit_of_measure TEXT,
  unit_price_minor INTEGER,
  notes TEXT,
  categorization_source TEXT NOT NULL DEFAULT 'manual'
    CHECK (categorization_source IN ('manual', 'learned_rule', 'keyword', 'import')),
  rule_id TEXT,
  journal_id TEXT,
  source_purchase_id TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pf_transactions_idem
  ON pf_transactions (household_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pf_transactions_purchase_bridge
  ON pf_transactions (household_id, source_purchase_id)
  WHERE source_purchase_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pf_transactions_household_date
  ON pf_transactions (household_id, tx_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pf_transactions_period_cat
  ON pf_transactions (household_id, period_ym, kind, category);

CREATE TABLE IF NOT EXISTS pf_category_rules (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  pattern TEXT NOT NULL,
  match_type TEXT NOT NULL DEFAULT 'contains'
    CHECK (match_type IN ('exact', 'contains', 'starts_with')),
  tx_kind TEXT NOT NULL DEFAULT 'expense'
    CHECK (tx_kind IN ('expense', 'income', 'any')),
  category TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  confidence_hits INTEGER NOT NULL DEFAULT 1,
  learned_from_corrections INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  last_used_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_rules_household
  ON pf_category_rules (household_id, active, priority DESC, confidence_hits DESC);

CREATE TABLE IF NOT EXISTS pf_recurring_bills (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'bill' CHECK (kind IN ('bill', 'subscription', 'income')),
  category TEXT NOT NULL,
  merchant_or_source TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  cadence TEXT NOT NULL DEFAULT 'MONTHLY'
    CHECK (cadence IN ('WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY')),
  next_due_date TEXT NOT NULL,
  reminder_days_before INTEGER NOT NULL DEFAULT 3,
  wallet_id TEXT,
  last_paid_date TEXT,
  detected_from_history INTEGER NOT NULL DEFAULT 0 CHECK (detected_from_history IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_bills_household_due
  ON pf_recurring_bills (household_id, status, next_due_date ASC);

CREATE TABLE IF NOT EXISTS pf_savings_goals (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  title TEXT NOT NULL,
  target_minor INTEGER NOT NULL CHECK (target_minor > 0),
  current_minor INTEGER NOT NULL DEFAULT 0,
  target_date TEXT,
  monthly_target_minor INTEGER NOT NULL DEFAULT 0,
  linked_wallet_id TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'PAUSED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_goals_household
  ON pf_savings_goals (household_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS pf_goal_contributions (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  wallet_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  tx_date TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'CONTRIBUTE' CHECK (direction IN ('CONTRIBUTE', 'WITHDRAW')),
  notes TEXT,
  journal_id TEXT,
  idempotency_key TEXT,
  created_by_uid TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_goal_contrib_goal
  ON pf_goal_contributions (household_id, goal_id, tx_date DESC);

CREATE TABLE IF NOT EXISTS pf_debts (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  lender TEXT NOT NULL,
  title TEXT NOT NULL,
  debt_type TEXT NOT NULL DEFAULT 'loan'
    CHECK (debt_type IN ('loan', 'sacco', 'mobile_loan', 'credit_card', 'chama', 'informal')),
  principal_minor INTEGER NOT NULL CHECK (principal_minor > 0),
  balance_minor INTEGER NOT NULL CHECK (balance_minor >= 0),
  apr_bps INTEGER NOT NULL DEFAULT 0 CHECK (apr_bps >= 0),
  min_payment_minor INTEGER NOT NULL DEFAULT 0 CHECK (min_payment_minor >= 0),
  due_day_of_month INTEGER NOT NULL DEFAULT 5 CHECK (due_day_of_month BETWEEN 1 AND 31),
  linked_wallet_id TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAID_OFF', 'PAUSED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_debts_household
  ON pf_debts (household_id, status, balance_minor DESC);

CREATE TABLE IF NOT EXISTS pf_debt_payments (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  debt_id TEXT NOT NULL,
  wallet_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  principal_minor INTEGER NOT NULL DEFAULT 0,
  interest_minor INTEGER NOT NULL DEFAULT 0,
  tx_date TEXT NOT NULL,
  notes TEXT,
  journal_id TEXT,
  idempotency_key TEXT,
  created_by_uid TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_debt_payments_debt
  ON pf_debt_payments (household_id, debt_id, tx_date DESC);

CREATE TABLE IF NOT EXISTS pf_shared_budgets (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  category TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  limit_minor INTEGER NOT NULL CHECK (limit_minor >= 0),
  alert_threshold_bps INTEGER NOT NULL DEFAULT 8000,
  rollover_enabled INTEGER NOT NULL DEFAULT 0 CHECK (rollover_enabled IN (0, 1)),
  notes TEXT,
  created_by_uid TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (household_id, category, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_pf_budgets_household_period
  ON pf_shared_budgets (household_id, period_ym, category);

CREATE TABLE IF NOT EXISTS pf_effective_rules (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  rule_key TEXT NOT NULL,
  value_int INTEGER NOT NULL,
  unit TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (household_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_pf_effective_rules_lookup
  ON pf_effective_rules (household_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO pf_effective_rules (
  id, household_id, rule_key, value_int, unit, effective_from, effective_to,
  verification_status, notes, updated_by, created_at, updated_at
) VALUES
  (
    'pf_rule_anom_z_default',
    '__default__',
    'ANOMALY_Z_THRESHOLD_BPS',
    20000,
    'bps',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Default spending anomaly sensitivity threshold (2.00x = 20000 bps above baseline MAD/sigma). Review per household.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'pf_rule_anom_min_hist_default',
    '__default__',
    'ANOMALY_MIN_HISTORY_COUNT',
    3,
    'count',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Minimum historical samples before raising a category/merchant spending anomaly alert.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'pf_rule_rec_tol_default',
    '__default__',
    'RECURRING_AMOUNT_TOLERANCE_BPS',
    1500,
    'bps',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Tolerance band (15.00% = 1500 bps) for detecting recurring periodic charges across history.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'pf_rule_forecast_days_default',
    '__default__',
    'FORECAST_LOOKBACK_DAYS',
    90,
    'days',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Historical lookback window (days) used for monthly spending forecast and budget overrun Monte Carlo.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'pf_rule_budget_warn_default',
    '__default__',
    'BUDGET_ALERT_DEFAULT_BPS',
    8000,
    'bps',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Default household budget warning threshold (80.00% = 8000 bps).',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'pf_rule_inflation_span_default',
    '__default__',
    'INFLATION_MIN_SPAN_DAYS',
    14,
    'days',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Minimum day span between baseline and latest unit price observations for personal inflation basket.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  );
