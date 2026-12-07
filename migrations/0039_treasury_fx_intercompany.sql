-- 0039_treasury_fx_intercompany.sql
-- Multi-currency per-transaction FX with stored integer-scaled rates (rate_micros = 1e6),
-- realised & unrealised FX gain/loss + month-end revaluation, legal entity functional &
-- presentation currency settings + ownership_bps (minority interest / NCI),
-- intercompany transactions with mirror & elimination journals, consolidated statements,
-- and treasury cash/bank positions with short-term liquidity schedules.
-- All seed rate/rule rows are marked NEEDS_VERIFICATION (no invented regulatory or market rates).

-- 1. Multi-currency, Intercompany, and Consolidation Chart of Accounts additions
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1195', 'Intercompany Due-From (Group Receivable)', 'ASSET', 'DEBIT', 'DEBIT',
  '1105', 3, 'intercompany', 'core', '["core","intercompany","consolidation"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2195', 'Intercompany Due-To (Group Payable)', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2005', 3, 'intercompany', 'core', '["core","intercompany","consolidation"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '3050', 'Non-Controlling Interest (Minority Interest)', 'EQUITY', 'CREDIT', 'CREDIT',
  '3005', 3, 'minority_interest', 'core', '["core","consolidation","nci"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '3060', 'Foreign Currency Translation Reserve (OCI)', 'EQUITY', 'CREDIT', 'CREDIT',
  '3005', 3, 'fx_translation_reserve', 'core', '["core","fx","oci"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4105', 'Realised FX Gain / (Loss)', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'fx_realised', 'core', '["core","fx","realised"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5285', 'Unrealised FX Revaluation Loss / (Gain)', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5205', 3, 'fx_unrealised', 'core', '["core","fx","unrealised"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Legal entity currency settings & minority interest ownership
ALTER TABLE legal_entities ADD COLUMN functional_currency TEXT NOT NULL DEFAULT 'KES';
ALTER TABLE legal_entities ADD COLUMN presentation_currency TEXT NOT NULL DEFAULT 'KES';
ALTER TABLE legal_entities ADD COLUMN ownership_bps INTEGER NOT NULL DEFAULT 10000;
ALTER TABLE legal_entities ADD COLUMN parent_entity_id TEXT;
ALTER TABLE legal_entities ADD COLUMN minority_interest_account_code TEXT NOT NULL DEFAULT '3050';
ALTER TABLE legal_entities ADD COLUMN translation_reserve_account_code TEXT NOT NULL DEFAULT '3060';
ALTER TABLE legal_entities ADD COLUMN is_consolidated INTEGER NOT NULL DEFAULT 1;

-- 3. Per-transaction currency & integer-scaled rate columns on journal headers & lines
ALTER TABLE journal_entries ADD COLUMN trans_currency TEXT NOT NULL DEFAULT 'KES';
ALTER TABLE journal_entries ADD COLUMN functional_currency TEXT NOT NULL DEFAULT 'KES';
ALTER TABLE journal_entries ADD COLUMN fx_rate_micros INTEGER NOT NULL DEFAULT 1000000;
ALTER TABLE journal_entries ADD COLUMN trans_total_minor INTEGER NOT NULL DEFAULT 0;

UPDATE journal_entries
SET
  trans_currency = COALESCE(NULLIF(currency, ''), 'KES'),
  fx_rate_micros = CASE
    WHEN fx_rate > 0 THEN CAST(ROUND(fx_rate * 1000000) AS INTEGER)
    ELSE 1000000
  END
WHERE fx_rate_micros = 1000000 AND (currency != 'KES' OR fx_rate != 1);

ALTER TABLE journal_lines ADD COLUMN trans_currency TEXT NOT NULL DEFAULT 'KES';
ALTER TABLE journal_lines ADD COLUMN fx_rate_micros INTEGER NOT NULL DEFAULT 1000000;
ALTER TABLE journal_lines ADD COLUMN trans_debit_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE journal_lines ADD COLUMN trans_credit_minor INTEGER NOT NULL DEFAULT 0;

-- 4. Effective-dated FX rate registry (1 base_currency = rate_micros / 1_000_000 quote_currency)
CREATE TABLE IF NOT EXISTS fx_rates (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  rate_micros INTEGER NOT NULL CHECK (rate_micros >= 0),
  rate_type TEXT NOT NULL DEFAULT 'SPOT' CHECK (rate_type IN ('SPOT', 'CLOSING', 'AVERAGE')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')),
  source_note TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fx_rates_lookup
  ON fx_rates (business_id, base_currency, quote_currency, rate_type, effective_from DESC);

-- Seed identity KES->KES and unverified zero-rate placeholders for main currencies
INSERT OR IGNORE INTO fx_rates (
  id, business_id, base_currency, quote_currency, rate_micros, rate_type,
  effective_from, effective_to, verification_status, source_note, created_at, updated_at
)
SELECT
  'fx_kes_' || b.id, b.id, 'KES', 'KES', 1000000, 'SPOT',
  '2024-01-01', NULL, 'VERIFIED', 'Functional currency identity rate (1.000000)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fx_rates (
  id, business_id, base_currency, quote_currency, rate_micros, rate_type,
  effective_from, effective_to, verification_status, source_note, created_at, updated_at
)
SELECT
  'fx_usd_placeholder_' || b.id, b.id, 'USD', 'KES', 0, 'SPOT',
  '2024-01-01', NULL, 'NEEDS_VERIFICATION', 'Placeholder row — set verified CBK/treasury rate before FX posting', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fx_rates (
  id, business_id, base_currency, quote_currency, rate_micros, rate_type,
  effective_from, effective_to, verification_status, source_note, created_at, updated_at
)
SELECT
  'fx_eur_placeholder_' || b.id, b.id, 'EUR', 'KES', 0, 'SPOT',
  '2024-01-01', NULL, 'NEEDS_VERIFICATION', 'Placeholder row — set verified CBK/treasury rate before FX posting', b.created_at, b.created_at
FROM businesses b;

-- 5. Effective-dated FX & Consolidation policy rules
CREATE TABLE IF NOT EXISTS fx_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  rule_key TEXT NOT NULL DEFAULT 'FX_DEFAULT_POLICY',
  realised_gain_loss_account_code TEXT NOT NULL DEFAULT '4105',
  unrealised_gain_loss_account_code TEXT NOT NULL DEFAULT '5285',
  translation_reserve_account_code TEXT NOT NULL DEFAULT '3060',
  intercompany_due_from_account_code TEXT NOT NULL DEFAULT '1195',
  intercompany_due_to_account_code TEXT NOT NULL DEFAULT '2195',
  minority_interest_account_code TEXT NOT NULL DEFAULT '3050',
  auto_reverse_revaluation INTEGER NOT NULL DEFAULT 1 CHECK (auto_reverse_revaluation IN (0, 1)),
  closing_translation_method TEXT NOT NULL DEFAULT 'CLOSING_RATE'
    CHECK (closing_translation_method IN ('CLOSING_RATE', 'TEMPORAL')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')),
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fx_policy_rules_biz_eff
  ON fx_policy_rules (business_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO fx_policy_rules (
  id, business_id, rule_key, realised_gain_loss_account_code, unrealised_gain_loss_account_code,
  translation_reserve_account_code, intercompany_due_from_account_code, intercompany_due_to_account_code,
  minority_interest_account_code, auto_reverse_revaluation, closing_translation_method,
  effective_from, effective_to, verification_status, note, updated_at
)
SELECT
  'fxpol_default_' || b.id, b.id, 'FX_DEFAULT_POLICY', '4105', '5285', '3060', '1195', '2195', '3050',
  1, 'CLOSING_RATE', '2024-01-01', NULL, 'NEEDS_VERIFICATION',
  'Default IAS 21 / IFRS 10 FX and consolidation mapping — verify with group accountant', b.created_at
FROM businesses b;

-- 6. Per-transaction FX & Realised FX settlement ledger
CREATE TABLE IF NOT EXISTS fx_transactions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  period_ym TEXT NOT NULL,
  tx_date TEXT NOT NULL,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('FX_JOURNAL', 'FX_SETTLEMENT')),
  source_ref TEXT NOT NULL,
  trans_currency TEXT NOT NULL,
  functional_currency TEXT NOT NULL DEFAULT 'KES',
  booked_rate_micros INTEGER NOT NULL CHECK (booked_rate_micros > 0),
  settled_rate_micros INTEGER CHECK (settled_rate_micros IS NULL OR settled_rate_micros > 0),
  trans_amount_minor INTEGER NOT NULL CHECK (trans_amount_minor >= 0),
  booked_functional_minor INTEGER NOT NULL,
  settled_functional_minor INTEGER NOT NULL,
  realised_fx_delta_minor INTEGER NOT NULL DEFAULT 0,
  settlement_account_code TEXT,
  counterparty_account_code TEXT,
  fx_account_code TEXT,
  journal_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fx_transactions_idem
  ON fx_transactions (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_fx_transactions_biz_period
  ON fx_transactions (business_id, period_ym DESC, tx_date DESC);

-- 7. Month-end Unrealised FX Revaluation runs & lines
CREATE TABLE IF NOT EXISTS fx_revaluations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  period_ym TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  functional_currency TEXT NOT NULL DEFAULT 'KES',
  total_unrealised_delta_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT NOT NULL,
  reversal_journal_id TEXT,
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fx_revaluations_idem
  ON fx_revaluations (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_fx_revaluations_biz_period
  ON fx_revaluations (business_id, period_ym DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS fx_revaluation_lines (
  id TEXT PRIMARY KEY,
  revaluation_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  account_code TEXT NOT NULL,
  currency TEXT NOT NULL,
  closing_rate_micros INTEGER NOT NULL,
  foreign_balance_minor INTEGER NOT NULL,
  carrying_functional_minor INTEGER NOT NULL,
  revalued_functional_minor INTEGER NOT NULL,
  unrealised_delta_minor INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fx_reval_lines_run
  ON fx_revaluation_lines (business_id, revaluation_id);

-- 8. Intercompany transactions with automatic mirror journals & elimination entries
CREATE TABLE IF NOT EXISTS intercompany_transactions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  organisation_id TEXT,
  period_ym TEXT NOT NULL,
  tx_date TEXT NOT NULL,
  source_entity_id TEXT NOT NULL,
  target_entity_id TEXT NOT NULL,
  source_branch_id TEXT NOT NULL DEFAULT 'main',
  target_branch_id TEXT NOT NULL DEFAULT 'main',
  tx_kind TEXT NOT NULL CHECK (tx_kind IN ('FUND_TRANSFER', 'REVENUE_RECHARGE', 'EXPENSE_RECHARGE', 'INVENTORY_TRANSFER')),
  description TEXT NOT NULL,
  trans_currency TEXT NOT NULL DEFAULT 'KES',
  fx_rate_micros INTEGER NOT NULL DEFAULT 1000000 CHECK (fx_rate_micros > 0),
  trans_amount_minor INTEGER NOT NULL CHECK (trans_amount_minor > 0),
  functional_amount_minor INTEGER NOT NULL CHECK (functional_amount_minor > 0),
  source_journal_id TEXT NOT NULL,
  mirror_journal_id TEXT NOT NULL,
  elimination_journal_id TEXT,
  status TEXT NOT NULL DEFAULT 'MIRROR_POSTED' CHECK (status IN ('MIRROR_POSTED', 'ELIMINATED', 'VOID')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_intercompany_idem
  ON intercompany_transactions (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_intercompany_biz_period
  ON intercompany_transactions (business_id, period_ym DESC, tx_date DESC);

-- 9. Treasury accounts & short-term liquidity schedules
CREATE TABLE IF NOT EXISTS treasury_accounts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  account_code TEXT NOT NULL,
  account_name TEXT NOT NULL,
  institution_name TEXT,
  account_number_masked TEXT,
  account_kind TEXT NOT NULL CHECK (account_kind IN ('CASH', 'MPESA', 'BANK', 'FX_WALLET')),
  currency TEXT NOT NULL DEFAULT 'KES',
  opening_balance_minor INTEGER NOT NULL DEFAULT 0,
  current_balance_minor INTEGER NOT NULL DEFAULT 0,
  available_balance_minor INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_treasury_accounts_biz
  ON treasury_accounts (business_id, active, currency, account_code);

CREATE TABLE IF NOT EXISTS treasury_liquidity_items (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  treasury_account_id TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('INFLOW', 'OUTFLOW')),
  category TEXT NOT NULL CHECK (
    category IN ('AR_COLLECTION', 'AP_PAYMENT', 'PAYROLL', 'TAX_REMITTANCE', 'FX_SETTLEMENT', 'CREDIT_FACILITY', 'OTHER')
  ),
  counterparty_name TEXT NOT NULL,
  due_date TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES',
  fx_rate_micros INTEGER NOT NULL DEFAULT 1000000 CHECK (fx_rate_micros > 0),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  functional_amount_minor INTEGER NOT NULL CHECK (functional_amount_minor >= 0),
  status TEXT NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED', 'SETTLED', 'CANCELLED')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_treasury_liquidity_idem
  ON treasury_liquidity_items (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_treasury_liquidity_biz_due
  ON treasury_liquidity_items (business_id, status, due_date ASC);
