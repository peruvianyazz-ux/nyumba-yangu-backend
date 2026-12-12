-- 0075_business_health_benchmarking.sql
-- Business Health Index, Management Commentary Challenges & Anonymised Benchmarking:
--   1. business_health_rules: effective-dated pillar weights & scoring thresholds (seeded NEEDS_VERIFICATION)
--   2. business_health_snapshots: persisted transparent 8-pillar health scores + drilldown commentary JSON
--   3. business_health_challenges: owner/auditor disputes on indicators, weights, or missing data
--   4. benchmark_consent_settings: explicit per-business opt-in consent for anonymised benchmarking
--   5. benchmark_contributions: anonymised per-business period metrics (only aggregated when >= 10 opted-in peers contribute)
-- All monetary amounts stored as integer minor units (*_minor); rates & scores in integer basis points (*_bps).

CREATE TABLE IF NOT EXISTS business_health_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'WEIGHT_LIQUIDITY_BPS',
      'WEIGHT_PROFITABILITY_BPS',
      'WEIGHT_SOLVENCY_BPS',
      'WEIGHT_EFFICIENCY_BPS',
      'WEIGHT_INVENTORY_HEALTH_BPS',
      'WEIGHT_CUSTOMER_RETENTION_BPS',
      'WEIGHT_COMPLIANCE_BPS',
      'WEIGHT_CONTINUITY_BPS',
      'TARGET_CURRENT_RATIO_BPS',
      'TARGET_QUICK_RATIO_BPS',
      'TARGET_CASH_BUFFER_DAYS',
      'TARGET_GROSS_MARGIN_BPS',
      'TARGET_NET_MARGIN_BPS',
      'TARGET_MAX_DEBT_TO_EQUITY_BPS',
      'TARGET_MIN_EQUITY_RATIO_BPS',
      'TARGET_MAX_CCC_DAYS',
      'TARGET_ASSET_TURNOVER_X100',
      'TARGET_INVENTORY_TURNOVER_X100',
      'TARGET_REPEAT_CUSTOMER_BPS',
      'TARGET_MAX_SYNC_AGE_HOURS'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('bps', 'days', 'x100', 'hours', 'count')),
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

CREATE INDEX IF NOT EXISTS idx_biz_health_rules_lookup
  ON business_health_rules (business_id, branch_id, rule_key, effective_from DESC);

-- Seed default effective-dated weights & targets for existing businesses (ALL marked NEEDS_VERIFICATION)
INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_w_liq_' || b.id, b.id, '*', 'WEIGHT_LIQUIDITY_BPS', 1500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default pillar weight for Liquidity (15.00%). Verify weight allocation for your business.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_w_prf_' || b.id, b.id, '*', 'WEIGHT_PROFITABILITY_BPS', 1500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default pillar weight for Profitability (15.00%). Verify weight allocation for your business.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_w_sol_' || b.id, b.id, '*', 'WEIGHT_SOLVENCY_BPS', 1200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default pillar weight for Solvency (12.00%). Verify weight allocation for your business.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_w_eff_' || b.id, b.id, '*', 'WEIGHT_EFFICIENCY_BPS', 1200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default pillar weight for Efficiency (12.00%). Verify weight allocation for your business.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_w_inv_' || b.id, b.id, '*', 'WEIGHT_INVENTORY_HEALTH_BPS', 1200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default pillar weight for Inventory Health (12.00%). Verify weight allocation for your business.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_w_ret_' || b.id, b.id, '*', 'WEIGHT_CUSTOMER_RETENTION_BPS', 1200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default pillar weight for Customer Retention (12.00%). Verify weight allocation for your business.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_w_cmp_' || b.id, b.id, '*', 'WEIGHT_COMPLIANCE_BPS', 1200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default pillar weight for Compliance (12.00%). Verify weight allocation for your business.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_w_cnt_' || b.id, b.id, '*', 'WEIGHT_CONTINUITY_BPS', 1000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default pillar weight for Continuity (10.00%). Verify weight allocation for your business.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_cur_' || b.id, b.id, '*', 'TARGET_CURRENT_RATIO_BPS', 15000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Full-score benchmark for Current Ratio (15000 bps = 1.50x).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_qck_' || b.id, b.id, '*', 'TARGET_QUICK_RATIO_BPS', 10000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Full-score benchmark for Quick Ratio (10000 bps = 1.00x).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_buf_' || b.id, b.id, '*', 'TARGET_CASH_BUFFER_DAYS', 30, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Full-score cash runway buffer benchmark against daily operating outflows (30 days).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_gm_' || b.id, b.id, '*', 'TARGET_GROSS_MARGIN_BPS', 2500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Full-score Gross Margin target (2500 bps = 25.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_nm_' || b.id, b.id, '*', 'TARGET_NET_MARGIN_BPS', 1000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Full-score Net Margin target (1000 bps = 10.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_dte_' || b.id, b.id, '*', 'TARGET_MAX_DEBT_TO_EQUITY_BPS', 20000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum healthy Debt-to-Equity threshold before score degrades (20000 bps = 2.00x).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_eqr_' || b.id, b.id, '*', 'TARGET_MIN_EQUITY_RATIO_BPS', 3500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Target minimum Equity-to-Assets ratio (3500 bps = 35.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_ccc_' || b.id, b.id, '*', 'TARGET_MAX_CCC_DAYS', 45, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Target Cash Conversion Cycle ceiling in days (45 days).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_at_' || b.id, b.id, '*', 'TARGET_ASSET_TURNOVER_X100', 120, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Target annualized Asset Turnover x100 (120 = 1.20x).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_it_' || b.id, b.id, '*', 'TARGET_INVENTORY_TURNOVER_X100', 600, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Target annualized Inventory Turnover x100 (600 = 6.00x).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_rep_' || b.id, b.id, '*', 'TARGET_REPEAT_CUSTOMER_BPS', 3500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Target repeat customer share (3500 bps = 35.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO business_health_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'bhr_t_syn_' || b.id, b.id, '*', 'TARGET_MAX_SYNC_AGE_HOURS', 48, 'hours',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum healthy offline gap before device sync freshness score degrades (48 hours).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS business_health_snapshots (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  as_of_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  overall_score_bps INTEGER,
  data_completeness_bps INTEGER NOT NULL DEFAULT 0,
  liquidity_score_bps INTEGER,
  profitability_score_bps INTEGER,
  solvency_score_bps INTEGER,
  efficiency_score_bps INTEGER,
  inventory_health_score_bps INTEGER,
  customer_retention_score_bps INTEGER,
  compliance_score_bps INTEGER,
  continuity_score_bps INTEGER,
  rules_verified INTEGER NOT NULL DEFAULT 0 CHECK (rules_verified IN (0, 1)),
  summary_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  computed_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_biz_health_snapshots_lookup
  ON business_health_snapshots (business_id, branch_id, as_of_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS business_health_challenges (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  snapshot_id TEXT,
  pillar_key TEXT NOT NULL CHECK (
    pillar_key IN (
      'LIQUIDITY',
      'PROFITABILITY',
      'SOLVENCY',
      'EFFICIENCY',
      'INVENTORY_HEALTH',
      'CUSTOMER_RETENTION',
      'COMPLIANCE',
      'CONTINUITY'
    )
  ),
  indicator_key TEXT NOT NULL,
  challenge_type TEXT NOT NULL CHECK (
    challenge_type IN ('DATA_DISPUTE', 'MISSING_DATA', 'WEIGHT_CHALLENGE', 'CALCULATION_REVIEW')
  ),
  reason TEXT NOT NULL,
  proposed_value_text TEXT,
  evidence_ref TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (
    status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED')
  ),
  resolution_note TEXT,
  created_by TEXT NOT NULL,
  resolved_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_biz_health_challenges_lookup
  ON business_health_challenges (business_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS benchmark_consent_settings (
  business_id TEXT PRIMARY KEY,
  opted_in INTEGER NOT NULL DEFAULT 0 CHECK (opted_in IN (0, 1)),
  consent_version TEXT NOT NULL DEFAULT 'v1',
  vertical_norm TEXT NOT NULL DEFAULT 'Shopping',
  county_norm TEXT NOT NULL DEFAULT 'Unknown',
  consented_by_uid TEXT,
  consented_at TEXT,
  revoked_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS benchmark_contributions (
  business_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  vertical_norm TEXT NOT NULL,
  county_norm TEXT NOT NULL,
  opted_in INTEGER NOT NULL DEFAULT 1 CHECK (opted_in IN (0, 1)),
  overall_score_bps INTEGER,
  liquidity_score_bps INTEGER,
  profitability_score_bps INTEGER,
  solvency_score_bps INTEGER,
  efficiency_score_bps INTEGER,
  inventory_health_score_bps INTEGER,
  customer_retention_score_bps INTEGER,
  compliance_score_bps INTEGER,
  continuity_score_bps INTEGER,
  current_ratio_bps INTEGER,
  gross_margin_bps INTEGER,
  net_margin_bps INTEGER,
  debt_to_equity_bps INTEGER,
  cash_conversion_days INTEGER,
  inventory_turnover_x100 INTEGER,
  repeat_customer_bps INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_benchmark_cohort_lookup
  ON benchmark_contributions (vertical_norm, county_norm, period_ym, opted_in);

CREATE INDEX IF NOT EXISTS idx_benchmark_vertical_lookup
  ON benchmark_contributions (vertical_norm, period_ym, opted_in);
