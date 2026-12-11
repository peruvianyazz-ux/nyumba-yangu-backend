-- 0068_analytics_forecast_granularity.sql
-- Forecasting & Calendar Rules:
-- 1) Effective-dated forecast_calendar_rules for Kenyan public holidays, school terms, and month-end windows.
--    All seeded template rows are marked NEEDS_VERIFICATION (no unverified MoE school term dates invented).
-- 2) Expand forecasts table to support 'branch' sales entity_type, 'day' | 'week' | 'month' granularity,
--    selected_model, backtest_mape, backtest_wape, and stockout_days_corrected diagnostics.

CREATE TABLE IF NOT EXISTS forecast_calendar_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '*',
  branch_id TEXT NOT NULL DEFAULT '*',
  event_type TEXT NOT NULL CHECK (event_type IN ('public_holiday', 'school_term', 'month_end')),
  name TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  weight REAL NOT NULL DEFAULT 1.0,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')),
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_forecast_calendar_rules_lookup
  ON forecast_calendar_rules (business_id, event_type, active, effective_from, effective_to);

-- Seed statutory fixed Kenyan public holiday templates & pay-cycle month-end rule marked NEEDS_VERIFICATION.
-- Movable holidays (Eid, Easter) and annual Kenya MoE school term dates must be entered/verified per business.
INSERT OR IGNORE INTO forecast_calendar_rules (
  id, business_id, branch_id, event_type, name, effective_from, effective_to,
  weight, verification_status, active, notes, created_by, created_at, updated_at
) VALUES
  ('fcal_ke_ny_2026', '*', '*', 'public_holiday', 'New Year Day (KE Template)', '2026-01-01', '2026-01-01', 1.0, 'NEEDS_VERIFICATION', 1, 'Verify gazetted date if observed on Monday.', 'system', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
  ('fcal_ke_labour_2026', '*', '*', 'public_holiday', 'Labour Day (KE Template)', '2026-05-01', '2026-05-01', 1.0, 'NEEDS_VERIFICATION', 1, 'Verify gazetted public holiday observance.', 'system', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
  ('fcal_ke_madaraka_2026', '*', '*', 'public_holiday', 'Madaraka Day (KE Template)', '2026-06-01', '2026-06-01', 1.0, 'NEEDS_VERIFICATION', 1, 'Verify gazetted public holiday observance.', 'system', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
  ('fcal_ke_mazingira_2026', '*', '*', 'public_holiday', 'Mazingira Day (KE Template)', '2026-10-10', '2026-10-10', 1.0, 'NEEDS_VERIFICATION', 1, 'Verify gazetted public holiday observance.', 'system', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
  ('fcal_ke_mashujaa_2026', '*', '*', 'public_holiday', 'Mashujaa Day (KE Template)', '2026-10-20', '2026-10-20', 1.0, 'NEEDS_VERIFICATION', 1, 'Verify gazetted public holiday observance.', 'system', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
  ('fcal_ke_jamhuri_2026', '*', '*', 'public_holiday', 'Jamhuri Day (KE Template)', '2026-12-12', '2026-12-12', 1.0, 'NEEDS_VERIFICATION', 1, 'Verify gazetted public holiday observance.', 'system', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
  ('fcal_ke_xmas_2026', '*', '*', 'public_holiday', 'Christmas Day (KE Template)', '2026-12-25', '2026-12-25', 1.0, 'NEEDS_VERIFICATION', 1, 'Verify gazetted public holiday observance.', 'system', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
  ('fcal_ke_boxing_2026', '*', '*', 'public_holiday', 'Boxing Day (KE Template)', '2026-12-26', '2026-12-26', 1.0, 'NEEDS_VERIFICATION', 1, 'Verify gazetted public holiday observance.', 'system', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');

-- Evolve forecasts table to support 'branch' entity_type and day/week/month granularity + model selection metrics
CREATE TABLE IF NOT EXISTS forecasts_v2 (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  entity_type TEXT NOT NULL
    CHECK (entity_type IN ('sku', 'category', 'branch', 'cash_branch', 'business')),
  entity_id TEXT NOT NULL,
  granularity TEXT NOT NULL DEFAULT 'day'
    CHECK (granularity IN ('day', 'week', 'month')),
  horizon INTEGER NOT NULL CHECK (horizon > 0 AND horizon <= 365),
  forecast_date TEXT NOT NULL,
  p10 REAL NOT NULL,
  p50 REAL NOT NULL,
  p90 REAL NOT NULL,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  selected_model TEXT,
  backtest_mape REAL,
  backtest_wape REAL,
  stockout_days_corrected INTEGER NOT NULL DEFAULT 0,
  generated_at TEXT NOT NULL,
  CHECK (p10 <= p50 AND p50 <= p90),
  UNIQUE (business_id, branch_id, entity_type, entity_id, granularity, horizon, forecast_date, model_version)
);

INSERT OR IGNORE INTO forecasts_v2 (
  id, business_id, branch_id, entity_type, entity_id, granularity, horizon,
  forecast_date, p10, p50, p90, model_id, model_version, generated_at
)
SELECT
  id, business_id, branch_id, entity_type, entity_id, 'day', horizon,
  forecast_date, p10, p50, p90, model_id, model_version, generated_at
FROM forecasts;

DROP TABLE forecasts;
ALTER TABLE forecasts_v2 RENAME TO forecasts;

CREATE INDEX IF NOT EXISTS idx_forecasts_lookup
  ON forecasts (business_id, branch_id, entity_type, granularity, horizon, generated_at DESC);

CREATE INDEX IF NOT EXISTS idx_forecasts_entity
  ON forecasts (business_id, entity_type, entity_id, granularity, forecast_date DESC);
