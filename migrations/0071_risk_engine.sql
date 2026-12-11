-- 0071_risk_engine.sql
-- Risk Engine (Internal Management Estimates):
-- 1) Effective-dated risk_rules (PD & LGD bucket priors, VaR/CVaR confidence & simulation trials,
--    liquidity/solvency/concentration thresholds, and default stress shock parameters; all seeded rows NEEDS_VERIFICATION)
-- 2) Precomputed risk_snapshots per business & branch/consolidated scope (persisted by client Web Worker; zero heavy math in CF Worker)
-- 3) Saved editable risk_stress_scenarios per business & branch
-- All money amounts stored as integer minor units (*_minor); rates & probabilities in basis points (*_bps).
-- Every output is strictly labeled as an internal management estimate and never a regulated credit or actuarial assessment.

CREATE TABLE IF NOT EXISTS risk_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'PD_PRIOR_CURRENT_BPS',
      'PD_PRIOR_0_30_BPS',
      'PD_PRIOR_31_60_BPS',
      'PD_PRIOR_61_90_BPS',
      'PD_PRIOR_90_PLUS_BPS',
      'LGD_PRIOR_CURRENT_BPS',
      'LGD_PRIOR_0_30_BPS',
      'LGD_PRIOR_31_60_BPS',
      'LGD_PRIOR_61_90_BPS',
      'LGD_PRIOR_90_PLUS_BPS',
      'VAR_CONFIDENCE_BPS',
      'CVAR_CONFIDENCE_BPS',
      'SIMULATION_TRIALS',
      'MIN_CURRENT_RATIO_BPS',
      'MIN_QUICK_RATIO_BPS',
      'MAX_DEBT_TO_EQUITY_BPS',
      'SUPPLIER_HHI_WARN_BPS',
      'DEFAULT_REV_SHOCK_BPS',
      'DEFAULT_COGS_SHOCK_BPS',
      'DEFAULT_PD_SHOCK_BPS',
      'DEFAULT_LGD_SHOCK_BPS',
      'DEFAULT_FX_SHOCK_BPS',
      'DEFAULT_OUTFLOW_SURGE_BPS'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('bps', 'count')),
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

CREATE INDEX IF NOT EXISTS idx_risk_rules_lookup
  ON risk_rules (business_id, branch_id, rule_key, effective_from DESC);

-- Seed effective-dated PD priors (basis points, NEEDS_VERIFICATION)
INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_pd_cur_' || b.id, b.id, '*', 'PD_PRIOR_CURRENT_BPS', 200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior PD (2.00%) for CURRENT receivables; blended with customer payment history.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_pd_30_' || b.id, b.id, '*', 'PD_PRIOR_0_30_BPS', 800, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior PD (8.00%) for 1-30 day overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_pd_60_' || b.id, b.id, '*', 'PD_PRIOR_31_60_BPS', 2200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior PD (22.00%) for 31-60 day overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_pd_90_' || b.id, b.id, '*', 'PD_PRIOR_61_90_BPS', 4500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior PD (45.00%) for 61-90 day overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_pd_90p_' || b.id, b.id, '*', 'PD_PRIOR_90_PLUS_BPS', 7500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior PD (75.00%) for 90+ day overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- Seed effective-dated LGD priors (basis points, NEEDS_VERIFICATION)
INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_lgd_cur_' || b.id, b.id, '*', 'LGD_PRIOR_CURRENT_BPS', 4500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior LGD (45.00%) for CURRENT unsecured trade receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_lgd_30_' || b.id, b.id, '*', 'LGD_PRIOR_0_30_BPS', 5500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior LGD (55.00%) for 1-30 day overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_lgd_60_' || b.id, b.id, '*', 'LGD_PRIOR_31_60_BPS', 6500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior LGD (65.00%) for 31-60 day overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_lgd_90_' || b.id, b.id, '*', 'LGD_PRIOR_61_90_BPS', 7500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior LGD (75.00%) for 61-90 day overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_lgd_90p_' || b.id, b.id, '*', 'LGD_PRIOR_90_PLUS_BPS', 8500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Management prior LGD (85.00%) for 90+ day overdue receivables.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- Seed VaR / CVaR, simulation, threshold & stress defaults (NEEDS_VERIFICATION)
INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_var_conf_' || b.id, b.id, '*', 'VAR_CONFIDENCE_BPS', 9500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default Value-at-Risk confidence level (95.00% = 9500 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_cvar_conf_' || b.id, b.id, '*', 'CVAR_CONFIDENCE_BPS', 9500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default Conditional Value-at-Risk (Expected Shortfall) confidence level (95.00% = 9500 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_trials_' || b.id, b.id, '*', 'SIMULATION_TRIALS', 1000, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Deterministic Monte Carlo trial count executed client-side in Web Worker (1000 trials).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_cur_rat_' || b.id, b.id, '*', 'MIN_CURRENT_RATIO_BPS', 15000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Internal liquidity target for Current Ratio (1.50x = 15000 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_qck_rat_' || b.id, b.id, '*', 'MIN_QUICK_RATIO_BPS', 10000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Internal liquidity target for Quick Ratio (1.00x = 10000 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_dte_max_' || b.id, b.id, '*', 'MAX_DEBT_TO_EQUITY_BPS', 20000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Internal solvency ceiling for Debt-to-Equity (2.00x = 20000 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_sup_hhi_' || b.id, b.id, '*', 'SUPPLIER_HHI_WARN_BPS', 2500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Supplier spend concentration alert threshold (HHI >= 2500 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_shk_rev_' || b.id, b.id, '*', 'DEFAULT_REV_SHOCK_BPS', 2000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default stress-test revenue drop shock (-20.00% = 2000 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_shk_cogs_' || b.id, b.id, '*', 'DEFAULT_COGS_SHOCK_BPS', 1200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default stress-test COGS inflation shock (+12.00% = 1200 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_shk_pd_' || b.id, b.id, '*', 'DEFAULT_PD_SHOCK_BPS', 1500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default stress-test AR PD uplift shock (+1500 bps = +15pp).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_shk_lgd_' || b.id, b.id, '*', 'DEFAULT_LGD_SHOCK_BPS', 1000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default stress-test AR LGD uplift shock (+1000 bps = +10pp).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_shk_fx_' || b.id, b.id, '*', 'DEFAULT_FX_SHOCK_BPS', 1500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default stress-test FX depreciation shock (15.00% = 1500 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO risk_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'rkr_shk_out_' || b.id, b.id, '*', 'DEFAULT_OUTFLOW_SURGE_BPS', 1500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default stress-test operating outflow surge (+15.00% = 1500 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS risk_snapshots (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  as_of_date TEXT NOT NULL,
  horizon_days INTEGER NOT NULL DEFAULT 90,
  total_ead_minor INTEGER NOT NULL DEFAULT 0,
  total_ecl_minor INTEGER NOT NULL DEFAULT 0,
  cash_at_risk_30d_minor INTEGER NOT NULL DEFAULT 0,
  revenue_at_risk_30d_minor INTEGER NOT NULL DEFAULT 0,
  var_30d_95_minor INTEGER NOT NULL DEFAULT 0,
  cvar_30d_95_minor INTEGER NOT NULL DEFAULT 0,
  current_ratio_bps INTEGER,
  debt_to_equity_bps INTEGER,
  supplier_hhi_bps INTEGER NOT NULL DEFAULT 0,
  inventory_at_risk_minor INTEGER NOT NULL DEFAULT 0,
  net_fx_exposure_minor INTEGER NOT NULL DEFAULT 0,
  estimate_disclaimer TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  computed_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_risk_snapshots_lookup
  ON risk_snapshots (business_id, branch_id, as_of_date DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS risk_stress_scenarios (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  name TEXT NOT NULL,
  notes TEXT,
  revenue_shock_bps INTEGER NOT NULL DEFAULT 0,
  cogs_shock_bps INTEGER NOT NULL DEFAULT 0,
  ar_pd_shock_bps INTEGER NOT NULL DEFAULT 0,
  ar_lgd_shock_bps INTEGER NOT NULL DEFAULT 0,
  fx_shock_bps INTEGER NOT NULL DEFAULT 0,
  outflow_surge_bps INTEGER NOT NULL DEFAULT 0,
  supplier_disruption_bps INTEGER NOT NULL DEFAULT 0,
  baseline_summary_json TEXT NOT NULL,
  stressed_summary_json TEXT NOT NULL,
  estimate_disclaimer TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_risk_scenarios_lookup
  ON risk_stress_scenarios (business_id, branch_id, updated_at DESC);
