-- 0080_price_intelligence_v2.sql
-- Price Intelligence & Basket Optimiser v2:
--   1. price_intelligence_rules: effective-dated freshness decay, staleness cutoffs, alert cooldown, and split-trip threshold rules (NEEDS_VERIFICATION)
--   2. canonical_price_history: time-series price observations per canonical product & store/listing (integer *_minor)
--   3. canonical_product_substitutes: effective-dated canonical substitution graph with unit conversion ratios
--   4. price_alerts & price_alert_deliveries: user-configured target-price / price-drop / back-in-stock alerts delivered through D1 jobs
--   5. Sponsored flag & explicit last-price-verified timestamp on commerce_network_listings & vendor_listings
--   6. Expand jobs.type CHECK constraint to support 'price_alert_eval' and 'price_alert_dispatch'
-- All monetary amounts are stored in integer minor units (*_minor, e.g., KES cents).

-- 1. Effective-dated Price Intelligence Rules (seeded NEEDS_VERIFICATION; never hardcoded magic constants)
CREATE TABLE IF NOT EXISTS price_intelligence_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '*',
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'FRESHNESS_LIVE_MAX_HOURS',
      'FRESHNESS_FRESH_MAX_HOURS',
      'FRESHNESS_AGING_MAX_HOURS',
      'FRESHNESS_STALE_CUTOFF_HOURS',
      'FRESHNESS_AGING_PENALTY_BPS',
      'FRESHNESS_STALE_PENALTY_BPS',
      'FRESHNESS_EXPIRED_PENALTY_BPS',
      'MIN_SPLIT_NET_SAVINGS_MINOR',
      'EXTRA_STOP_TIME_OVERHEAD_MINOR',
      'ALERT_COOLDOWN_MINUTES',
      'ALERT_MIN_DROP_BPS'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('hours', 'minutes', 'bps', 'minor')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_price_intel_rules_lookup
  ON price_intelligence_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO price_intelligence_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
) VALUES
  ('pir_glob_live_hrs', '*', '*', 'FRESHNESS_LIVE_MAX_HOURS', 24, 'hours', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Maximum age in hours for LIVE price freshness tier (10000 bps).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_fresh_hrs', '*', '*', 'FRESHNESS_FRESH_MAX_HOURS', 72, 'hours', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Maximum age in hours for FRESH price tier (8500 bps).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_aging_hrs', '*', '*', 'FRESHNESS_AGING_MAX_HOURS', 168, 'hours', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Maximum age in hours for AGING price tier (7 days).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_stale_hrs', '*', '*', 'FRESHNESS_STALE_CUTOFF_HOURS', 720, 'hours', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Age in hours after which prices become EXPIRED (30 days).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_aging_pen', '*', '*', 'FRESHNESS_AGING_PENALTY_BPS', 400, 'bps', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Freshness uncertainty penalty added to effective comparison cost for AGING quotes (400 bps = +4%).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_stale_pen', '*', '*', 'FRESHNESS_STALE_PENALTY_BPS', 1200, 'bps', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Freshness uncertainty penalty added to effective comparison cost for STALE quotes (1200 bps = +12%).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_exp_pen', '*', '*', 'FRESHNESS_EXPIRED_PENALTY_BPS', 2500, 'bps', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Freshness uncertainty penalty added to effective comparison cost for EXPIRED quotes (2500 bps = +25%).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_min_split_sav', '*', '*', 'MIN_SPLIT_NET_SAVINGS_MINOR', 5000, 'minor', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum net saving in minor units (5000 = KES 50.00) required after transport fare to recommend splitting shops.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_stop_oh', '*', '*', 'EXTRA_STOP_TIME_OVERHEAD_MINOR', 3000, 'minor', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Optional convenience hurdle per extra shop stop (3000 = KES 30.00) when weighing split convenience.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_alert_cool', '*', '*', 'ALERT_COOLDOWN_MINUTES', 360, 'minutes', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum cooldown in minutes before re-triggering the same price alert (6 hours).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('pir_glob_alert_drop', '*', '*', 'ALERT_MIN_DROP_BPS', 300, 'bps', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default minimum price drop (300 bps = 3%) to fire PRICE_DROP alerts.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');

-- 2. Price History per Canonical Product (append-only time-series in integer minor units)
CREATE TABLE IF NOT EXISTS canonical_price_history (
  id TEXT PRIMARY KEY,
  canonical_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  listing_id TEXT,
  listing_type TEXT NOT NULL DEFAULT 'direct_vendor'
    CHECK (listing_type IN ('direct_vendor', 'partner', 'affiliate', 'crowd_verified', 'catalog_ref')),
  shop_name TEXT NOT NULL,
  county TEXT,
  town TEXT,
  currency TEXT NOT NULL DEFAULT 'KES',
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  promo_price_minor INTEGER CHECK (promo_price_minor IS NULL OR promo_price_minor >= 0),
  effective_price_minor INTEGER NOT NULL CHECK (effective_price_minor >= 0),
  availability_status TEXT NOT NULL DEFAULT 'IN_STOCK'
    CHECK (availability_status IN ('IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK', 'PARTNER_REPORTED', 'EXTERNAL_UNCONTROLLED')),
  reported_available_qty REAL,
  is_sponsored INTEGER NOT NULL DEFAULT 0 CHECK (is_sponsored IN (0, 1)),
  source_kind TEXT NOT NULL DEFAULT 'LISTING_UPDATE'
    CHECK (source_kind IN ('POS_SYNC', 'LISTING_UPDATE', 'PARTNER_FEED', 'AFFILIATE_SYNC', 'CROWD_VERIFIED', 'ADMIN_SEED')),
  observed_at TEXT NOT NULL,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_canon_price_hist_canon_time
  ON canonical_price_history (canonical_id, observed_at DESC);

CREATE INDEX IF NOT EXISTS idx_canon_price_hist_biz
  ON canonical_price_history (business_id, branch_id, observed_at DESC);

CREATE INDEX IF NOT EXISTS idx_canon_price_hist_listing
  ON canonical_price_history (listing_id, observed_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_canon_price_hist_idem
  ON canonical_price_history (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 3. Canonical Product Substitutes (effective-dated equivalence & pack-size conversions)
CREATE TABLE IF NOT EXISTS canonical_product_substitutes (
  id TEXT PRIMARY KEY,
  canonical_id TEXT NOT NULL,
  substitute_canonical_id TEXT NOT NULL,
  relation_type TEXT NOT NULL DEFAULT 'ALTERNATIVE_BRAND'
    CHECK (relation_type IN ('ALTERNATIVE_BRAND', 'PACK_SIZE_EQUIVALENT', 'CATEGORY_EQUIVALENT', 'GENERIC_EQUIVALENT')),
  unit_conversion_factor_milli INTEGER NOT NULL DEFAULT 1000 CHECK (unit_conversion_factor_milli > 0),
  similarity_bps INTEGER NOT NULL DEFAULT 8500 CHECK (similarity_bps >= 0 AND similarity_bps <= 10000),
  bidirectional INTEGER NOT NULL DEFAULT 1 CHECK (bidirectional IN (0, 1)),
  reason TEXT,
  effective_from TEXT NOT NULL DEFAULT '2025-01-01',
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (canonical_id != substitute_canonical_id),
  UNIQUE (canonical_id, substitute_canonical_id, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_canon_substitutes_lookup
  ON canonical_product_substitutes (canonical_id, active, similarity_bps DESC);

CREATE INDEX IF NOT EXISTS idx_canon_substitutes_reverse
  ON canonical_product_substitutes (substitute_canonical_id, active, bidirectional);

-- 4. Consumer & Tenant Price Alerts + Job-Delivered Alert Dispatches
CREATE TABLE IF NOT EXISTS price_alerts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '__consumer__',
  branch_id TEXT NOT NULL DEFAULT 'main',
  owner_uid TEXT NOT NULL,
  canonical_id TEXT NOT NULL,
  product_name_snapshot TEXT NOT NULL,
  alert_type TEXT NOT NULL DEFAULT 'TARGET_PRICE'
    CHECK (alert_type IN ('TARGET_PRICE', 'PRICE_DROP', 'BACK_IN_STOCK')),
  target_price_minor INTEGER CHECK (target_price_minor IS NULL OR target_price_minor >= 0),
  min_drop_bps INTEGER CHECK (min_drop_bps IS NULL OR (min_drop_bps >= 0 AND min_drop_bps <= 10000)),
  county TEXT,
  town TEXT,
  channel TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'email', 'sms')),
  recipient_contact TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'TRIGGERED_ONCE', 'ARCHIVED')),
  baseline_price_minor INTEGER CHECK (baseline_price_minor IS NULL OR baseline_price_minor >= 0),
  last_notified_price_minor INTEGER CHECK (last_notified_price_minor IS NULL OR last_notified_price_minor >= 0),
  last_triggered_at TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_price_alerts_owner
  ON price_alerts (owner_uid, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_price_alerts_canon_active
  ON price_alerts (canonical_id, status, alert_type);

CREATE UNIQUE INDEX IF NOT EXISTS idx_price_alerts_idem
  ON price_alerts (owner_uid, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS price_alert_deliveries (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL,
  business_id TEXT NOT NULL DEFAULT '__consumer__',
  branch_id TEXT NOT NULL DEFAULT 'main',
  owner_uid TEXT NOT NULL,
  canonical_id TEXT NOT NULL,
  listing_id TEXT,
  shop_name TEXT NOT NULL,
  county TEXT,
  town TEXT,
  triggered_price_minor INTEGER NOT NULL CHECK (triggered_price_minor >= 0),
  previous_price_minor INTEGER CHECK (previous_price_minor IS NULL OR previous_price_minor >= 0),
  freshness_score_bps INTEGER NOT NULL DEFAULT 10000 CHECK (freshness_score_bps >= 0 AND freshness_score_bps <= 10000),
  freshness_tier TEXT NOT NULL DEFAULT 'LIVE',
  job_id TEXT,
  channel TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'email', 'sms')),
  delivery_status TEXT NOT NULL DEFAULT 'DELIVERED' CHECK (delivery_status IN ('QUEUED', 'DELIVERED', 'FAILED')),
  message TEXT NOT NULL,
  read_at TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (alert_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_price_alert_deliv_owner
  ON price_alert_deliveries (owner_uid, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_price_alert_deliv_unread
  ON price_alert_deliveries (owner_uid, read_at, created_at DESC);

-- 5. Sponsored Disclosure & Explicit Price Verification Stamp on Listings
ALTER TABLE commerce_network_listings ADD COLUMN is_sponsored INTEGER NOT NULL DEFAULT 0;
ALTER TABLE commerce_network_listings ADD COLUMN last_price_verified_at TEXT;

ALTER TABLE vendor_listings ADD COLUMN is_sponsored INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vendor_listings ADD COLUMN last_price_verified_at TEXT;

-- 6. Expand jobs.type CHECK constraint to support 'price_alert_eval' and 'price_alert_dispatch'
CREATE TABLE IF NOT EXISTS jobs_v8 (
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
      'model_backtest_monthly',
      'price_alert_eval',
      'price_alert_dispatch'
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

INSERT OR IGNORE INTO jobs_v8 (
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
ALTER TABLE jobs_v8 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);
