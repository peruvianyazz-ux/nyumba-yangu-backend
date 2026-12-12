-- 0074_pricing_customer_analytics.sql
-- Pricing & Customer Analytics:
--   1. Effective-dated analytical thresholds & guardrails (seeded NEEDS_VERIFICATION)
--   2. Bounded pre-aggregated daily SKU price-point buckets (for elasticity & promo lift)
--   3. Bounded pre-aggregated basket co-occurrence pairs & basket totals (for bundle discovery)
--   4. Bounded per-customer analytics snapshots (for CLV, segmentation, churn & rebooking)
--   5. Human-approved SKU bundles & human-in-the-loop pricing decision audit log
--   6. Applied-transaction idempotency log so incremental rollups never double-count
-- All monetary values use integer minor units (*_minor); every business-owned row carries business_id.

CREATE TABLE IF NOT EXISTS pricing_analytics_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'MIN_PRICE_VARIATION_POINTS',
      'MIN_ELASTICITY_OBSERVATIONS',
      'MIN_ELASTICITY_SPREAD_BPS',
      'TARGET_MIN_GROSS_MARGIN_BPS',
      'MAX_SUGGESTED_PRICE_STEP_BPS',
      'XYZ_X_MAX_CV_X100',
      'XYZ_Y_MAX_CV_X100',
      'BUNDLE_MIN_CO_TX',
      'BUNDLE_MIN_LIFT_X100',
      'BUNDLE_SUGGESTED_DISCOUNT_BPS',
      'CHURN_INACTIVE_DAYS',
      'ANALYSIS_LOOKBACK_DAYS'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('count', 'bps', 'x100', 'days', 'minor')),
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

CREATE INDEX IF NOT EXISTS idx_pricing_analytics_rules_lookup
  ON pricing_analytics_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_min_pts_' || b.id, b.id, '*', 'MIN_PRICE_VARIATION_POINTS', 3, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum distinct historical unit prices required before estimating price elasticity.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_min_obs_' || b.id, b.id, '*', 'MIN_ELASTICITY_OBSERVATIONS', 8, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum sales observation buckets required before running price elasticity regression.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_min_spr_' || b.id, b.id, '*', 'MIN_ELASTICITY_SPREAD_BPS', 500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum relative price variation spread (500 bps = 5%) required to identify elasticity.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_min_mgn_' || b.id, b.id, '*', 'TARGET_MIN_GROSS_MARGIN_BPS', 1800, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default minimum target gross margin floor (1800 bps = 18%) for pricing suggestions.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_max_stp_' || b.id, b.id, '*', 'MAX_SUGGESTED_PRICE_STEP_BPS', 1200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum recommended price change per human review cycle (1200 bps = +/-12%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_xyz_x_' || b.id, b.id, '*', 'XYZ_X_MAX_CV_X100', 50, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum coefficient of variation x100 (50 = 0.50) for steady X-class demand.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_xyz_y_' || b.id, b.id, '*', 'XYZ_Y_MAX_CV_X100', 100, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum coefficient of variation x100 (100 = 1.00) for moderate Y-class demand (above = Z).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_bnd_co_' || b.id, b.id, '*', 'BUNDLE_MIN_CO_TX', 3, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum co-occurring multi-line receipts required before suggesting a product bundle.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_bnd_lft_' || b.id, b.id, '*', 'BUNDLE_MIN_LIFT_X100', 110, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum basket lift x100 (110 = 1.10x) required to surface a bundle recommendation.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_bnd_dsc_' || b.id, b.id, '*', 'BUNDLE_SUGGESTED_DISCOUNT_BPS', 500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default bundle discount incentive (500 bps = 5%) when combined margin allows.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_chn_day_' || b.id, b.id, '*', 'CHURN_INACTIVE_DAYS', 60, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Baseline customer inactivity horizon in days for churn probability estimation.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO pricing_analytics_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'par_lbk_day_' || b.id, b.id, '*', 'ANALYSIS_LOOKBACK_DAYS', 90, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default rolling analysis window in days for pricing, basket, and ABC-XYZ inputs.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- 2. Bounded daily price-point buckets per SKU & branch
CREATE TABLE IF NOT EXISTS daily_sku_price_points (
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  business_date TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'General',
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  qty_sold REAL NOT NULL DEFAULT 0,
  revenue_minor INTEGER NOT NULL DEFAULT 0,
  cogs_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  promo_qty REAL NOT NULL DEFAULT 0,
  regular_qty REAL NOT NULL DEFAULT 0,
  tx_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, branch_id, business_date, sku_id, unit_price_minor)
);

CREATE INDEX IF NOT EXISTS idx_daily_sku_price_pts_lookup
  ON daily_sku_price_points (business_id, business_date DESC, sku_id);

-- 3. Bounded basket co-occurrence pairs & basket counts
CREATE TABLE IF NOT EXISTS sku_basket_pairs (
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_a_id TEXT NOT NULL,
  sku_a_name TEXT NOT NULL DEFAULT '',
  sku_b_id TEXT NOT NULL,
  sku_b_name TEXT NOT NULL DEFAULT '',
  co_tx_count INTEGER NOT NULL DEFAULT 0,
  combined_revenue_minor INTEGER NOT NULL DEFAULT 0,
  combined_cogs_minor INTEGER NOT NULL DEFAULT 0,
  combined_margin_minor INTEGER NOT NULL DEFAULT 0,
  last_seen_date TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, branch_id, sku_a_id, sku_b_id)
);

CREATE INDEX IF NOT EXISTS idx_sku_basket_pairs_rank
  ON sku_basket_pairs (business_id, co_tx_count DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS sku_basket_sku_counts (
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL DEFAULT '',
  basket_tx_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, branch_id, sku_id)
);

CREATE TABLE IF NOT EXISTS pricing_basket_totals (
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  total_baskets INTEGER NOT NULL DEFAULT 0,
  multi_item_baskets INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, branch_id)
);

-- 4. Bounded customer analytics snapshots
CREATE TABLE IF NOT EXISTS customer_analytics_snapshots (
  business_id TEXT NOT NULL,
  customer_key TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_count INTEGER NOT NULL DEFAULT 0,
  rebook_count INTEGER NOT NULL DEFAULT 0,
  lifetime_revenue_minor INTEGER NOT NULL DEFAULT 0,
  lifetime_cogs_minor INTEGER NOT NULL DEFAULT 0,
  lifetime_margin_minor INTEGER NOT NULL DEFAULT 0,
  discount_received_minor INTEGER NOT NULL DEFAULT 0,
  first_purchase_date TEXT NOT NULL,
  last_purchase_date TEXT NOT NULL,
  avg_days_between_orders REAL,
  active_contract_mrr_minor INTEGER NOT NULL DEFAULT 0,
  loyalty_points INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, customer_key)
);

CREATE INDEX IF NOT EXISTS idx_customer_analytics_snap_rev
  ON customer_analytics_snapshots (business_id, lifetime_revenue_minor DESC, last_purchase_date DESC);

-- 5. Applied-transaction idempotency log
CREATE TABLE IF NOT EXISTS pricing_analytics_applied_tx (
  business_id TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (business_id, source_type, source_id)
);

-- 6. Human-approved SKU bundles
CREATE TABLE IF NOT EXISTS sku_bundles (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  bundle_code TEXT NOT NULL,
  bundle_name TEXT NOT NULL,
  sku_ids_json TEXT NOT NULL,
  sku_names_json TEXT NOT NULL,
  regular_total_minor INTEGER NOT NULL DEFAULT 0,
  bundle_price_minor INTEGER NOT NULL DEFAULT 0,
  discount_bps INTEGER NOT NULL DEFAULT 0,
  estimated_margin_minor INTEGER NOT NULL DEFAULT 0,
  source_decision_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sku_bundles_code
  ON sku_bundles (business_id, bundle_code);

-- 7. Strict Human-in-the-Loop Suggestion Decisions Audit Log
CREATE TABLE IF NOT EXISTS pricing_suggestion_decisions (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  suggestion_type TEXT NOT NULL CHECK (
    suggestion_type IN ('PRICE_CHANGE', 'PROMO_ADJUST', 'BUNDLE_CREATE', 'CUSTOMER_ACTION')
  ),
  target_id TEXT NOT NULL,
  target_label TEXT NOT NULL,
  action_taken TEXT NOT NULL CHECK (action_taken IN ('APPLIED', 'DISMISSED')),
  previous_value_json TEXT NOT NULL,
  applied_value_json TEXT NOT NULL,
  data_used_json TEXT NOT NULL,
  confidence_level TEXT NOT NULL CHECK (confidence_level IN ('LOW', 'MEDIUM', 'HIGH')),
  note TEXT,
  applied_by_uid TEXT NOT NULL,
  applied_by_name TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pricing_decisions_idem
  ON pricing_suggestion_decisions (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_pricing_decisions_lookup
  ON pricing_suggestion_decisions (business_id, created_at DESC);
