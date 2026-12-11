-- 0067_analytics_foundations.sql
-- Analytics Foundations:
-- 1) Incremental aggregate tables: daily_sku_branch_summary, daily_category_summary, daily_cash_summary
-- 2) Event idempotency log (analytics_applied_events) so aggregate jobs never double-count
-- 3) Model registry (model_registry) & probabilistic forecasts (forecasts with p10/p50/p90)
-- 4) Scoped API keys (analytics_api_keys) for external Python ML pipelines (SHA-256 hashed)
-- 5) Expand jobs.type CHECK constraint to include 'analytics_aggregate'

CREATE TABLE IF NOT EXISTS daily_sku_branch_summary (
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  business_date TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'General',
  qty_sold REAL NOT NULL DEFAULT 0,
  qty_returned REAL NOT NULL DEFAULT 0,
  qty_restocked REAL NOT NULL DEFAULT 0,
  qty_adjusted REAL NOT NULL DEFAULT 0,
  revenue_minor INTEGER NOT NULL DEFAULT 0,
  cogs_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  gross_profit_minor INTEGER NOT NULL DEFAULT 0,
  tx_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, branch_id, business_date, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_daily_sku_branch_date
  ON daily_sku_branch_summary (business_id, business_date DESC, branch_id, sku_id);

CREATE INDEX IF NOT EXISTS idx_daily_sku_branch_cat
  ON daily_sku_branch_summary (business_id, category, business_date DESC);

CREATE TABLE IF NOT EXISTS daily_category_summary (
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  business_date TEXT NOT NULL,
  category TEXT NOT NULL,
  qty_sold REAL NOT NULL DEFAULT 0,
  qty_returned REAL NOT NULL DEFAULT 0,
  qty_restocked REAL NOT NULL DEFAULT 0,
  qty_adjusted REAL NOT NULL DEFAULT 0,
  revenue_minor INTEGER NOT NULL DEFAULT 0,
  cogs_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  gross_profit_minor INTEGER NOT NULL DEFAULT 0,
  tx_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, branch_id, business_date, category)
);

CREATE INDEX IF NOT EXISTS idx_daily_category_date
  ON daily_category_summary (business_id, business_date DESC, branch_id, category);

CREATE TABLE IF NOT EXISTS daily_cash_summary (
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  business_date TEXT NOT NULL,
  cash_in_minor INTEGER NOT NULL DEFAULT 0,
  mpesa_in_minor INTEGER NOT NULL DEFAULT 0,
  card_in_minor INTEGER NOT NULL DEFAULT 0,
  bank_in_minor INTEGER NOT NULL DEFAULT 0,
  wallet_in_minor INTEGER NOT NULL DEFAULT 0,
  credit_issued_minor INTEGER NOT NULL DEFAULT 0,
  cash_out_minor INTEGER NOT NULL DEFAULT 0,
  mpesa_out_minor INTEGER NOT NULL DEFAULT 0,
  bank_out_minor INTEGER NOT NULL DEFAULT 0,
  net_cash_flow_minor INTEGER NOT NULL DEFAULT 0,
  tx_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, branch_id, business_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_cash_date
  ON daily_cash_summary (business_id, business_date DESC, branch_id);

CREATE TABLE IF NOT EXISTS analytics_applied_events (
  business_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (business_id, event_type, event_id)
);

CREATE INDEX IF NOT EXISTS idx_analytics_applied_date
  ON analytics_applied_events (business_id, business_date DESC);

CREATE TABLE IF NOT EXISTS model_registry (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '*',
  model_id TEXT NOT NULL,
  version TEXT NOT NULL,
  trained_on_start TEXT NOT NULL,
  trained_on_end TEXT NOT NULL,
  parameters_json TEXT NOT NULL,
  validation_metrics_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('SHADOW', 'ACTIVE', 'DEPRECATED')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, model_id, version)
);

CREATE INDEX IF NOT EXISTS idx_model_registry_lookup
  ON model_registry (business_id, model_id, created_at DESC);

CREATE TABLE IF NOT EXISTS forecasts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  entity_type TEXT NOT NULL
    CHECK (entity_type IN ('sku', 'category', 'cash_branch', 'business')),
  entity_id TEXT NOT NULL,
  horizon INTEGER NOT NULL CHECK (horizon > 0 AND horizon <= 365),
  forecast_date TEXT NOT NULL,
  p10 REAL NOT NULL,
  p50 REAL NOT NULL,
  p90 REAL NOT NULL,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  CHECK (p10 <= p50 AND p50 <= p90),
  UNIQUE (business_id, branch_id, entity_type, entity_id, horizon, forecast_date, model_version)
);

CREATE INDEX IF NOT EXISTS idx_forecasts_lookup
  ON forecasts (business_id, branch_id, entity_type, horizon, generated_at DESC);

CREATE INDEX IF NOT EXISTS idx_forecasts_entity
  ON forecasts (business_id, entity_type, entity_id, forecast_date DESC);

CREATE TABLE IF NOT EXISTS analytics_api_keys (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  last_used_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_analytics_api_keys_biz
  ON analytics_api_keys (business_id, active, created_at DESC);

-- Expand jobs.type CHECK constraint to support analytics_aggregate
CREATE TABLE IF NOT EXISTS jobs_v6 (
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
      'analytics_aggregate'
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

INSERT OR IGNORE INTO jobs_v6 (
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
ALTER TABLE jobs_v6 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);
