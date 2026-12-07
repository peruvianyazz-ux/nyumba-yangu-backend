-- 0040_reporting_policies_statements_ratios.sql
-- Per-legal-entity accounting policy configuration (IFRS for SMEs, Full IFRS, Management),
-- IFRS 18 presentation preview settings (effective 2027-01-01 by default),
-- effective-dated reporting & regulatory rules (seeded with NEEDS_VERIFICATION),
-- entity/period notes pack skeleton disclosures, and covering indexes for fast D1 entity/branch rollups.

-- 1. Covering indexes on journal headers & lines for fast bounded entity/branch reporting queries
CREATE INDEX IF NOT EXISTS idx_journal_entries_biz_entity_period
  ON journal_entries (business_id, legal_entity_id, period_ym, entry_date);

CREATE INDEX IF NOT EXISTS idx_journal_lines_biz_branch_period_acct
  ON journal_lines (business_id, branch_id, period_ym, account_code);

-- 2. Accounting policy configuration per legal entity (effective-dated)
CREATE TABLE IF NOT EXISTS entity_accounting_policies (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  reporting_framework TEXT NOT NULL DEFAULT 'IFRS_SME'
    CHECK (reporting_framework IN ('IFRS_SME', 'FULL_IFRS', 'MANAGEMENT')),
  ifrs18_preview_enabled INTEGER NOT NULL DEFAULT 0,
  ifrs18_effective_from TEXT NOT NULL DEFAULT '2027-01-01',
  fiscal_year_start_month INTEGER NOT NULL DEFAULT 1
    CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  presentation_currency TEXT NOT NULL DEFAULT 'KES',
  cash_flow_default_method TEXT NOT NULL DEFAULT 'INDIRECT'
    CHECK (cash_flow_default_method IN ('INDIRECT', 'DIRECT')),
  include_comparatives INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entity_accounting_policies_lookup
  ON entity_accounting_policies (business_id, legal_entity_id, effective_from DESC);

-- 3. Effective-dated reporting, tax & ratio policy rules (never hardcoded statutory values)
CREATE TABLE IF NOT EXISTS reporting_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  rule_code TEXT NOT NULL,
  rule_value_text TEXT,
  rule_value_bps INTEGER,
  rule_value_int INTEGER,
  rule_json TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  description TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reporting_policy_rules_lookup
  ON reporting_policy_rules (business_id, rule_code, effective_from DESC);

-- 4. Notes Pack skeleton disclosures per entity & period
CREATE TABLE IF NOT EXISTS entity_note_disclosures (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  note_code TEXT NOT NULL,
  title TEXT NOT NULL,
  framework TEXT NOT NULL DEFAULT 'IFRS_SME'
    CHECK (framework IN ('IFRS_SME', 'FULL_IFRS', 'MANAGEMENT')),
  narrative TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_entity_note_disclosures_unique
  ON entity_note_disclosures (business_id, legal_entity_id, period_ym, note_code);

-- 5. Backfill default accounting policies for existing legal entities (marked NEEDS_VERIFICATION)
INSERT OR IGNORE INTO entity_accounting_policies (
  id, business_id, legal_entity_id, reporting_framework,
  ifrs18_preview_enabled, ifrs18_effective_from, fiscal_year_start_month,
  presentation_currency, cash_flow_default_method, include_comparatives,
  effective_from, effective_to, verification_status, notes, created_at, updated_at
)
SELECT
  'pol_' || le.id || '_2024',
  le.business_id,
  le.id,
  'IFRS_SME',
  0,
  '2027-01-01',
  1,
  COALESCE(NULLIF(le.presentation_currency, ''), 'KES'),
  'INDIRECT',
  1,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Default IFRS for SMEs entity policy. Verify fiscal year start and IFRS 18 preview settings.',
  le.created_at,
  le.updated_at
FROM legal_entities le;

-- 6. Seed effective-dated reporting rules per business (all marked NEEDS_VERIFICATION; 0 bps statutory placeholder)
INSERT OR IGNORE INTO reporting_policy_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_int, rule_json,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'rpr_ifrs18_' || b.id,
  b.id,
  NULL,
  'IFRS18_EFFECTIVE_DATE',
  '2027-01-01',
  NULL,
  NULL,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Effective date from which IFRS 18 presentation categories (Operating, Investing, Financing) apply.',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO reporting_policy_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_int, rule_json,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'rpr_days_' || b.id,
  b.id,
  NULL,
  'DAY_COUNT_BASIS',
  'ACTUAL_365',
  NULL,
  365,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Annualization day-count convention for DSO, DPO, DIO, ROA, ROE, and Turnover ratios.',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO reporting_policy_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_int, rule_json,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'rpr_cit_' || b.id,
  b.id,
  NULL,
  'STATUTORY_INCOME_TAX_RATE_BPS',
  'CORPORATE_INCOME_TAX_PLACEHOLDER',
  0,
  NULL,
  NULL,
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Statutory corporate/turnover tax rate placeholder (0 bps until verified against KRA tax profile).',
  b.created_at,
  b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO reporting_policy_rules (
  id, business_id, legal_entity_id, rule_code,
  rule_value_text, rule_value_bps, rule_value_int, rule_json,
  effective_from, effective_to, verification_status, description, created_at, updated_at
)
SELECT
  'rpr_catmap_' || b.id,
  b.id,
  NULL,
  'IFRS18_CATEGORY_SUBTYPES',
  NULL,
  NULL,
  NULL,
  '{"investing":["asset_disposal_gain","asset_disposal_loss","investment_income","associate_income"],"financing":["finance_cost","lease_interest","debt_interest","financing_fx"]}',
  '2024-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Effective-dated COA subtype mapping for IFRS 18 Investing and Financing P&L categories.',
  b.created_at,
  b.updated_at
FROM businesses b;
