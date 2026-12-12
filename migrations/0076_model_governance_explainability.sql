-- 0076_model_governance_explainability.sql
-- Model Governance & Explainability:
--   1. model_governance_rules: effective-dated backtest & auto-fallback thresholds (seeded NEEDS_VERIFICATION)
--   2. model_governance_profiles: per-model provenance, training window, validation metrics, limitations, baseline fallback state
--   3. analytic_figure_provenance: per-figure governance record (provenance, model version, calc date, training window, CI, inputs, limitations)
--   4. analytic_figure_overrides: auditable human overrides with mandatory reason and revert history
--   5. model_backtest_runs: monthly & on-demand backtest accuracy evaluation + automatic baseline fallback log
--   6. Expand jobs.type CHECK constraint to include 'model_backtest_monthly'
-- All thresholds/rates stored in integer basis points (*_bps) or counts/days; monetary values in integer minor units (*_minor).

CREATE TABLE IF NOT EXISTS model_governance_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'MAX_WAPE_DEGRADATION_BPS',
      'MAX_MAPE_DEGRADATION_BPS',
      'MAX_WAPE_ABSOLUTE_BPS',
      'MIN_COVERAGE80_BPS',
      'MIN_BACKTEST_SAMPLES',
      'BACKTEST_LOOKBACK_DAYS',
      'AUTO_FALLBACK_ENABLED'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('bps', 'count', 'days', 'flag')),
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

CREATE INDEX IF NOT EXISTS idx_model_gov_rules_lookup
  ON model_governance_rules (business_id, branch_id, rule_key, effective_from DESC);

-- Global effective-dated fallback rules (NEEDS_VERIFICATION)
INSERT OR IGNORE INTO model_governance_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
) VALUES
  ('mgr_glob_wape_deg', '*', '*', 'MAX_WAPE_DEGRADATION_BPS', 800, 'bps', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Max allowed realized WAPE degradation vs baseline/validation before flagging (800 bps = +8.00pp). Verify per vertical.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('mgr_glob_mape_deg', '*', '*', 'MAX_MAPE_DEGRADATION_BPS', 1000, 'bps', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Max allowed realized MAPE degradation vs validation MAPE before flagging (1000 bps = +10.00pp). Verify per vertical.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('mgr_glob_wape_abs', '*', '*', 'MAX_WAPE_ABSOLUTE_BPS', 3500, 'bps', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Absolute realized WAPE ceiling (3500 bps = 35.00%) triggering degradation check.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('mgr_glob_cov80_min', '*', '*', 'MIN_COVERAGE80_BPS', 6000, 'bps', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum 80% interval (p10-p90) empirical capture rate (6000 bps = 60.00%).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('mgr_glob_min_samp', '*', '*', 'MIN_BACKTEST_SAMPLES', 5, 'count', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum matured forecast-actual pairs required to evaluate backtest degradation.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('mgr_glob_lookback', '*', '*', 'BACKTEST_LOOKBACK_DAYS', 30, 'days', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Rolling lookback window in days for monthly model backtesting.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('mgr_glob_autofb', '*', '*', 'AUTO_FALLBACK_ENABLED', 1, 'flag', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '1 = Automatically switch live model to simpler baseline on accuracy degradation.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');

-- Seed per-business governance rules for existing businesses (NEEDS_VERIFICATION)
INSERT OR IGNORE INTO model_governance_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'mgr_wape_deg_' || b.id, b.id, '*', 'MAX_WAPE_DEGRADATION_BPS', 800, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Max WAPE degradation vs baseline/validation before flagging (800 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO model_governance_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'mgr_mape_deg_' || b.id, b.id, '*', 'MAX_MAPE_DEGRADATION_BPS', 1000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Max MAPE degradation vs validation MAPE before flagging (1000 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO model_governance_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'mgr_wape_abs_' || b.id, b.id, '*', 'MAX_WAPE_ABSOLUTE_BPS', 3500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Absolute realized WAPE ceiling (3500 bps = 35.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO model_governance_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'mgr_cov80_min_' || b.id, b.id, '*', 'MIN_COVERAGE80_BPS', 6000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum 80% interval (p10-p90) empirical capture rate (6000 bps = 60.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO model_governance_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'mgr_min_samp_' || b.id, b.id, '*', 'MIN_BACKTEST_SAMPLES', 5, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum matured forecast-actual samples required before degradation trigger.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO model_governance_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'mgr_lookback_' || b.id, b.id, '*', 'BACKTEST_LOOKBACK_DAYS', 30, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Rolling lookback days for monthly backtest job.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO model_governance_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'mgr_autofb_' || b.id, b.id, '*', 'AUTO_FALLBACK_ENABLED', 1, 'flag',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  '1 = Automatically fall back to simpler baseline model if live accuracy degrades.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS model_governance_profiles (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '*',
  domain TEXT NOT NULL CHECK (
    domain IN (
      'forecast',
      'risk',
      'business_health',
      'cash_flow',
      'inventory_science',
      'fraud',
      'pricing',
      'simulation',
      'erp'
    )
  ),
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  display_name TEXT NOT NULL,
  baseline_model_id TEXT NOT NULL,
  active_model_mode TEXT NOT NULL DEFAULT 'LIVE'
    CHECK (active_model_mode IN ('LIVE', 'BASELINE_FALLBACK')),
  degradation_status TEXT NOT NULL DEFAULT 'HEALTHY'
    CHECK (degradation_status IN ('HEALTHY', 'DEGRADING', 'FALLEN_BACK', 'INSUFFICIENT_DATA')),
  training_window_start TEXT NOT NULL,
  training_window_end TEXT NOT NULL,
  data_provenance_json TEXT NOT NULL,
  validation_metrics_json TEXT NOT NULL,
  known_limitations_json TEXT NOT NULL,
  last_backtest_at TEXT,
  last_backtest_run_id TEXT,
  fallback_reason TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, domain, model_id, model_version)
);

CREATE INDEX IF NOT EXISTS idx_model_gov_profiles_lookup
  ON model_governance_profiles (business_id, domain, updated_at DESC);

-- Seed global governance profiles for the 8 core Maze analytical/scoring engines
INSERT OR IGNORE INTO model_governance_profiles (
  id, business_id, domain, model_id, model_version, display_name,
  baseline_model_id, active_model_mode, degradation_status,
  training_window_start, training_window_end,
  data_provenance_json, validation_metrics_json, known_limitations_json,
  updated_by, created_at, updated_at
) VALUES
  (
    'mgp_glob_forecast', '*', 'forecast', 'ts_forecast_suite', 'v2.ts_ensemble',
    'Demand & Cash Time-Series Ensemble (Holt-Winters / ETS / Regression)',
    'moving_average_7d', 'LIVE', 'HEALTHY',
    'rolling_90d_start', 'as_of_date',
    '{"sources":["daily_sku_branch_summary","daily_category_summary","daily_cash_summary","forecast_calendar_rules"],"granularity":"daily_rollup","stockout_imputation":"uncensored_days_adjusted"}',
    '{"backtest_method":"walk_forward_rolling","target_wape_bps":1800,"target_coverage80_bps":8000}',
    '["Requires at least 14 days of uncensored history for seasonal Holt-Winters selection; shorter series fall back to moving average.","Zero-stockout days are imputed from local non-stockout mean and can understate sudden bulk orders.","Movable Kenyan holidays (Eid, Easter) and school term calendar weights remain NEEDS_VERIFICATION until confirmed."]',
    'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
  ),
  (
    'mgp_glob_risk', '*', 'risk', 'risk_ecl_var_engine', 'v1.internal_mgmt',
    'Internal Risk Engine (PD x LGD x EAD & Monte Carlo VaR/CVaR)',
    'prior_ageing_buckets_static', 'LIVE', 'HEALTHY',
    'rolling_180d_start', 'as_of_date',
    '{"sources":["ar_invoices","ar_payments","ap_bills","daily_cash_summary","account_balances","risk_rules"],"scope":"internal_management_estimate"}',
    '{"var_confidence_bps":9500,"cvar_confidence_bps":9500,"trials":1000}',
    '["Strictly an internal management estimate — never a regulated IFRS 9 credit rating or statutory reserve.","Historical tail volatility assumes stationary daily shocks when < 30 days of cash history exist.","AR PD and LGD bucket priors use unverified defaults (NEEDS_VERIFICATION) when customer payment sample size is low."]',
    'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
  ),
  (
    'mgp_glob_cash', '*', 'cash_flow', 'cash_runway_probabilistic', 'v1.mc_ar_blend',
    '90-Day Probabilistic Cash Runway & AR Collection Learning',
    'deterministic_moving_avg_runway', 'LIVE', 'HEALTHY',
    'rolling_90d_start', 'as_of_date',
    '{"sources":["daily_cash_summary","cash_flow_commitments","ar_invoices","ar_payments","cash_flow_rules"],"trials":600}',
    '{"shortfall_horizon_days":90,"ar_blending":"empirical_bayesian_shrinkage"}',
    '["Unrecorded cash/M-Pesa disbursements not entered as commitments or journals are excluded from runway projection.","AR collection curve falls back to unverified priors (NEEDS_VERIFICATION) when < 5 paid historical invoices exist.","Confidence bands do not capture macroeconomic FX shocks unless modeled in Stress Lab."]',
    'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
  ),
  (
    'mgp_glob_inv', '*', 'inventory_science', 'inventory_eoq_rop_science', 'v1.normal_lt_demand',
    'Inventory Science (EOQ, Dynamic Safety Stock, ROP & Stockout Risk)',
    'static_reorder_level', 'LIVE', 'HEALTHY',
    'rolling_90d_start', 'as_of_date',
    '{"sources":["daily_sku_branch_summary","inventory_cost_layers","goods_receipts","stocktake_counts","inventory_science_rules"]}',
    '{"target_service_level_bps":9500,"lead_time_source":"grn_empirical_or_rule_prior"}',
    '["Safety stock assumes approximately normal demand during replenishment lead time.","Lumpy B2B wholesale SKUs with < 14 demand days default to static rule priors.","Carrying cost and ordering cost rules start as NEEDS_VERIFICATION until verified by finance."]',
    'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
  ),
  (
    'mgp_glob_health', '*', 'business_health', 'business_health_8pillar', 'v1.weighted_kpi',
    '8-Pillar Business Health Index & Cohort Benchmark',
    'equal_weight_complete_pillars', 'LIVE', 'HEALTHY',
    'period_ym_start', 'as_of_date',
    '{"sources":["account_balances","journal_entries","daily_cash_summary","ar_invoices","inventory_valuation","device_sync_state","business_health_rules"]}',
    '{"cohort_anonymity_min_peers":10,"formula_transparency":"exact_operand_audit"}',
    '["Missing bookkeeping modules (e.g., unposted stocktake or unlinked devices) lower Data Completeness % and omit unmeasurable sub-indicators rather than guessing 0.","Pillar weights start as NEEDS_VERIFICATION until ratified by business owner.","Cohort medians are suppressed below 10 opted-in peers."]',
    'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
  ),
  (
    'mgp_glob_fraud', '*', 'fraud', 'fraud_statistical_detectors', 'v1.robust_zscore_rules',
    'Fraud & Anomaly Statistical + Rule Detectors',
    'fixed_threshold_rules_only', 'LIVE', 'HEALTHY',
    'rolling_30d_start', 'as_of_date',
    '{"sources":["vendor_sales","pos_audit_events","register_shifts","inventory_movements","supplier_invoices","fraud_detector_rules"]}',
    '{"zscore_threshold_x100":250,"suppression":"statistical_alerts_require_min_sample"}',
    '["Statistical anomaly flags indicate deviation from historical peer/store baselines — never proof of fraud without human investigation.","Small sample sizes (< 10 shifts or receipts per cashier) suppress z-score ranking and rely solely on rule checks.","Thresholds are marked NEEDS_VERIFICATION until tuned for store shift patterns."]',
    'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
  ),
  (
    'mgp_glob_pricing', '*', 'pricing', 'pricing_elasticity_rfm', 'v1.elasticity_margin_rfm',
    'Pricing Margin Elasticity, Promo Lift & RFM Customer Analytics',
    'cost_plus_target_margin', 'LIVE', 'HEALTHY',
    'rolling_90d_start', 'to_date',
    '{"sources":["sku_price_points","pos_sales","commerce_orders","ar_customers","pricing_analytics_rules"]}',
    '{"rfm_quintiles":5,"abc_xyz_matrix":"revenue_by_cv"}',
    '["Observed price elasticity can conflate competitor actions or stockouts with price changes.","Promotional lift comparisons do not isolate external holiday spikes unless annotated in calendar rules.","Elasticity and target margin floors default to NEEDS_VERIFICATION."]',
    'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
  ),
  (
    'mgp_glob_sim', '*', 'simulation', 'simulation_monte_carlo_twin', 'v1.seeded_5k_twin',
    'Simulation Lab Seeded Monte Carlo & 7-Pillar Digital Twin',
    'deterministic_linear_sensitivity', 'LIVE', 'HEALTHY',
    'rolling_90d_start', 'as_of_date',
    '{"sources":["daily_cash_summary","account_balances","digital_twin_state","simulation_lab_rules"]}',
    '{"desktop_trials":5000,"mobile_capped_trials":1000,"prng":"mulberry32_seeded"}',
    '["What-If simulations apply user-configured shocks to historical baseline volatility and assume independent log-normal/normal daily noise.","Mobile devices cap simulation trials for thermal/battery protection.","Statutory VAT/tax and elasticity assumptions are marked NEEDS_VERIFICATION until confirmed."]',
    'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
  );

CREATE TABLE IF NOT EXISTS analytic_figure_provenance (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  domain TEXT NOT NULL CHECK (
    domain IN (
      'forecast',
      'risk',
      'business_health',
      'cash_flow',
      'inventory_science',
      'fraud',
      'pricing',
      'simulation',
      'erp'
    )
  ),
  figure_key TEXT NOT NULL,
  figure_label TEXT NOT NULL,
  point_value_text TEXT NOT NULL,
  point_value_minor INTEGER,
  unit TEXT NOT NULL DEFAULT 'KES',
  ci_lower_text TEXT,
  ci_upper_text TEXT,
  confidence_level_bps INTEGER,
  data_provenance_json TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  baseline_model_id TEXT NOT NULL,
  calculation_date TEXT NOT NULL,
  training_window_start TEXT NOT NULL,
  training_window_end TEXT NOT NULL,
  validation_metrics_json TEXT NOT NULL,
  known_limitations_json TEXT NOT NULL,
  inputs_json TEXT NOT NULL,
  active_override_id TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, figure_key)
);

CREATE INDEX IF NOT EXISTS idx_analytic_fig_prov_lookup
  ON analytic_figure_provenance (business_id, domain, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_analytic_fig_prov_key
  ON analytic_figure_provenance (business_id, figure_key, branch_id);

CREATE TABLE IF NOT EXISTS analytic_figure_overrides (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  figure_id TEXT,
  figure_key TEXT NOT NULL,
  domain TEXT NOT NULL CHECK (
    domain IN (
      'forecast',
      'risk',
      'business_health',
      'cash_flow',
      'inventory_science',
      'fraud',
      'pricing',
      'simulation',
      'erp'
    )
  ),
  figure_label TEXT NOT NULL,
  original_value_text TEXT NOT NULL,
  override_value_text TEXT NOT NULL,
  override_value_minor INTEGER,
  reason TEXT NOT NULL,
  model_id TEXT,
  model_version TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVERTED')),
  overridden_by TEXT NOT NULL,
  overridden_at TEXT NOT NULL,
  reverted_by TEXT,
  reverted_at TEXT,
  revert_reason TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_analytic_fig_ovr_lookup
  ON analytic_figure_overrides (business_id, figure_key, status, overridden_at DESC);

CREATE TABLE IF NOT EXISTS model_backtest_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  domain TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  baseline_model_id TEXT NOT NULL,
  eval_period_ym TEXT NOT NULL,
  window_start TEXT NOT NULL,
  window_end TEXT NOT NULL,
  sample_count INTEGER NOT NULL DEFAULT 0,
  live_wape_bps INTEGER,
  live_mape_bps INTEGER,
  baseline_wape_bps INTEGER,
  baseline_mape_bps INTEGER,
  coverage80_bps INTEGER,
  degradation_bps INTEGER,
  status TEXT NOT NULL CHECK (
    status IN ('HEALTHY', 'DEGRADING', 'FALLEN_BACK', 'INSUFFICIENT_DATA')
  ),
  auto_fallback_triggered INTEGER NOT NULL DEFAULT 0 CHECK (auto_fallback_triggered IN (0, 1)),
  fallback_reason TEXT,
  metrics_detail_json TEXT NOT NULL,
  triggered_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_model_backtest_runs_lookup
  ON model_backtest_runs (business_id, eval_period_ym DESC, created_at DESC);

-- Expand jobs.type CHECK constraint to support 'model_backtest_monthly'
CREATE TABLE IF NOT EXISTS jobs_v7 (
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
      'schedule_release',
      'fixed_asset_depreciation',
      'real_estate_rent_invoicing',
      'analytics_aggregate',
      'model_backtest_monthly'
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

INSERT OR IGNORE INTO jobs_v7 (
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
ALTER TABLE jobs_v7 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);
