-- 0072_simulation_lab_digital_twin.sql
-- Monte Carlo Simulation Lab & Business Digital Twin:
-- 1) Effective-dated simulation_lab_rules (run caps, default horizon, tax/statutory simulation priors,
--    elasticity & inventory holding priors — all seeded rows marked NEEDS_VERIFICATION).
-- 2) business_digital_twins (configurable per-business / per-branch digital twin state:
--    inventory, staff, equipment, branches, suppliers, customers, capacity).
-- 3) simulation_scenarios (saved what-if scenarios with paired Monte Carlo percentile outcomes
--    for side-by-side comparison).
-- All monetary values stored as integer minor units (*_minor); rates & probabilities as basis points (*_bps).
-- Heavy Monte Carlo execution runs exclusively client-side in a Web Worker (zero heavy math in CF Worker).

CREATE TABLE IF NOT EXISTS simulation_lab_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'SIM_DEFAULT_RUNS_DESKTOP',
      'SIM_MAX_RUNS_MOBILE',
      'SIM_DEFAULT_HORIZON_DAYS',
      'SIM_VAT_EFFECTIVE_BPS',
      'SIM_CORP_TAX_EFFECTIVE_BPS',
      'SIM_EMPLOYER_STATUTORY_BPS',
      'SIM_PRICE_ELASTICITY_BPS',
      'SIM_HOLDING_COST_ANNUAL_BPS',
      'SIM_MIN_CASH_FLOOR_MINOR'
    )
  ),
  value_int INTEGER NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('count', 'days', 'bps', 'minor')),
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

CREATE INDEX IF NOT EXISTS idx_sim_lab_rules_lookup
  ON simulation_lab_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_runs_desk_' || b.id, b.id, '*', 'SIM_DEFAULT_RUNS_DESKTOP', 5000, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default Monte Carlo run count on desktop/web (5,000 seeded trials).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_runs_mob_' || b.id, b.id, '*', 'SIM_MAX_RUNS_MOBILE', 1500, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum Monte Carlo trials on mobile / Capacitor Android devices (1,500 trials) to protect battery & memory.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_horizon_' || b.id, b.id, '*', 'SIM_DEFAULT_HORIZON_DAYS', 90, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default simulation horizon in days (90 days = 1 quarter).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_vat_' || b.id, b.id, '*', 'SIM_VAT_EFFECTIVE_BPS', 0, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Effective tax rate placeholder (0 bps). Verify against registered KRA tax regime (VAT / TOT / Exempt) before relying on projections.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_cit_' || b.id, b.id, '*', 'SIM_CORP_TAX_EFFECTIVE_BPS', 0, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Effective income/corporate tax rate placeholder (0 bps). Verify applicable statutory rate with tax advisor.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_stat_' || b.id, b.id, '*', 'SIM_EMPLOYER_STATUTORY_BPS', 0, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Employer statutory payroll on-cost placeholder (0 bps). Verify NSSF/Housing Levy/NITA employer rates in Payroll Statutory Rules.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_elas_' || b.id, b.id, '*', 'SIM_PRICE_ELASTICITY_BPS', -8500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Price elasticity of demand prior (-0.85 = -8500 bps: +10% price shifts demand -8.5%). Calibrate per vertical.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_hold_' || b.id, b.id, '*', 'SIM_HOLDING_COST_ANNUAL_BPS', 2400, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Annualized working-capital & storage carrying cost prior (24.00% = 2400 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO simulation_lab_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'slr_floor_' || b.id, b.id, '*', 'SIM_MIN_CASH_FLOOR_MINOR', 0, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum cash buffer floor in minor units (0 = below zero balance triggers shortfall risk).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS business_digital_twins (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  name TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  twin_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_digital_twins_lookup
  ON business_digital_twins (business_id, branch_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS simulation_scenarios (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  name TEXT NOT NULL,
  scenario_preset TEXT NOT NULL CHECK (
    scenario_preset IN (
      'price_change',
      'supplier_cost_rise',
      'sales_fall',
      'new_branch',
      'new_hires',
      'new_vehicle',
      'discount_offer',
      'custom'
    )
  ),
  notes TEXT,
  seed INTEGER NOT NULL,
  run_count INTEGER NOT NULL CHECK (run_count >= 50 AND run_count <= 20000),
  horizon_days INTEGER NOT NULL CHECK (horizon_days >= 7 AND horizon_days <= 365),
  levers_json TEXT NOT NULL,
  twin_snapshot_json TEXT NOT NULL,
  baseline_summary_json TEXT NOT NULL,
  scenario_summary_json TEXT NOT NULL,
  delta_summary_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_sim_scenarios_lookup
  ON simulation_scenarios (business_id, branch_id, updated_at DESC);
