-- 0082_partner_affiliate_platform.sql
-- Partner Integration & Affiliate Platform:
--   1. partners: partner/affiliate onboarding profiles, feed config, freshness TTL, retention window, signing secrets
--   2. partner_rules: effective-dated DB rules (freshness TTL fallback, retention window fallback, tax flags; NEEDS_VERIFICATION)
--   3. partner_commission_schedules: effective-dated per-partner & per-category commission schedules (bps + fixed minor)
--   4. partner_feed_runs & partner_catalog_items: CSV/JSON/XML catalogue imports, canonical mapping, R2 image sync, stock freshness timestamps
--   5. partner_clicks: HMAC-signed click tracking with retention window expiry
--   6. partner_conversions: postback & manual report imports, referral attribution, cancellation/return reversals, ERP journal linkage
--   7. partner_reconciliations & partner_reconciliation_lines: monthly statement reconciliation & receipt settlement journals
--   8. Expand jobs.type CHECK constraint to add 'partner_feed_sync' and 'partner_image_sync'
-- All monetary amounts are stored in integer minor units (*_minor, e.g., KES cents).

-- 1. Partner Onboarding Registry
CREATE TABLE IF NOT EXISTS partners (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  partner_code TEXT NOT NULL,
  name TEXT NOT NULL,
  listing_type TEXT NOT NULL DEFAULT 'partner'
    CHECK (listing_type IN ('partner', 'affiliate')),
  status TEXT NOT NULL DEFAULT 'ONBOARDING'
    CHECK (status IN ('ONBOARDING', 'ACTIVE', 'PAUSED', 'SUSPENDED')),
  feed_format TEXT NOT NULL DEFAULT 'JSON'
    CHECK (feed_format IN ('CSV', 'JSON', 'XML', 'NONE')),
  feed_url TEXT,
  feed_auth_header TEXT,
  sync_interval_minutes INTEGER NOT NULL DEFAULT 60 CHECK (sync_interval_minutes >= 5),
  freshness_ttl_minutes INTEGER NOT NULL DEFAULT 180 CHECK (freshness_ttl_minutes >= 1),
  retention_window_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_window_days >= 1),
  deep_link_base_url TEXT,
  postback_secret_hash TEXT,
  settlement_currency TEXT NOT NULL DEFAULT 'KES',
  settlement_channel TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (settlement_channel IN ('cash', 'mpesa', 'bank')),
  last_feed_sync_at TEXT,
  last_feed_status TEXT,
  last_feed_error TEXT,
  notes TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, partner_code)
);

CREATE INDEX IF NOT EXISTS idx_partners_biz_status
  ON partners (business_id, branch_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_partners_due_sync
  ON partners (status, feed_format, last_feed_sync_at ASC);

-- 2. Effective-Dated Partner Platform Rules (never hardcoded constants; seed rows NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS partner_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '*',
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES',
      'AFFILIATE_DEFAULT_RETENTION_DAYS',
      'PARTNER_COMMISSION_TAX_APPLICABLE',
      'PARTNER_SYNC_MAX_ITEMS_PER_RUN',
      'PARTNER_IMAGE_SYNC_MAX_PER_RUN'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('minutes', 'days', 'flag', 'count')),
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

CREATE INDEX IF NOT EXISTS idx_partner_rules_lookup
  ON partner_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO partner_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
) VALUES
  ('prt_rule_freshness_ttl', '*', '*', 'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES', 180, 'minutes', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default TTL (180 min) during which partner stock is considered live after feed sync.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('prt_rule_retention_days', '*', '*', 'AFFILIATE_DEFAULT_RETENTION_DAYS', 30, 'days', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default referral click attribution retention window (30 days).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('prt_rule_comm_tax_flag', '*', '*', 'PARTNER_COMMISSION_TAX_APPLICABLE', 0, 'flag', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Whether Output VAT (from tax_rate_rules) applies to affiliate commission accruals (0 = off until verified).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('prt_rule_sync_cap', '*', '*', 'PARTNER_SYNC_MAX_ITEMS_PER_RUN', 50, 'count', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Bounded max catalogue items processed per feed sync job on Cloudflare free tier.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('prt_rule_img_cap', '*', '*', 'PARTNER_IMAGE_SYNC_MAX_PER_RUN', 5, 'count', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Bounded max remote images synced to R2 per background job run.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');

-- 3. Effective-Dated Commission Schedules per Partner & Category
CREATE TABLE IF NOT EXISTS partner_commission_schedules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  partner_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '*',
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  fixed_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (fixed_fee_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'KES',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, partner_id, category, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_partner_comm_sched_lookup
  ON partner_commission_schedules (business_id, partner_id, category, active, effective_from DESC);

-- 4. Feed Import Runs & Partner Catalogue Items
CREATE TABLE IF NOT EXISTS partner_feed_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  partner_id TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('CSV', 'JSON', 'XML')),
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('MANUAL_UPLOAD', 'MANUAL_URL', 'SCHEDULED_JOB')),
  status TEXT NOT NULL CHECK (status IN ('COMPLETED', 'PARTIAL', 'FAILED')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  imported_rows INTEGER NOT NULL DEFAULT 0,
  matched_canonical INTEGER NOT NULL DEFAULT 0,
  queued_moderation INTEGER NOT NULL DEFAULT 0,
  images_queued INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  idempotency_key TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_partner_feed_runs_partner
  ON partner_feed_runs (business_id, partner_id, started_at DESC);

CREATE TABLE IF NOT EXISTS partner_catalog_items (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  partner_id TEXT NOT NULL,
  external_item_id TEXT NOT NULL,
  gtin TEXT,
  title TEXT NOT NULL,
  brand TEXT,
  category TEXT NOT NULL DEFAULT 'General',
  unit TEXT NOT NULL DEFAULT 'unit',
  price_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  promo_price_minor INTEGER CHECK (promo_price_minor IS NULL OR promo_price_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'KES',
  reported_stock_qty REAL,
  external_url TEXT NOT NULL,
  image_source_url TEXT,
  r2_document_id TEXT,
  r2_key TEXT,
  canonical_media_id TEXT,
  image_sync_status TEXT NOT NULL DEFAULT 'NONE'
    CHECK (image_sync_status IN ('NONE', 'PENDING', 'SYNCED', 'FAILED')),
  canonical_id TEXT,
  seller_mapping_id TEXT,
  moderation_queue_id TEXT,
  network_listing_id TEXT,
  mapping_status TEXT NOT NULL DEFAULT 'UNMATCHED'
    CHECK (mapping_status IN ('MATCHED', 'MODERATION_PENDING', 'UNMATCHED')),
  last_feed_run_id TEXT,
  feed_synced_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'PAUSED', 'OUT_OF_STOCK', 'ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, partner_id, external_item_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_catalog_items_lookup
  ON partner_catalog_items (business_id, partner_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_catalog_items_canon
  ON partner_catalog_items (canonical_id, status, feed_synced_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_catalog_items_img_sync
  ON partner_catalog_items (business_id, partner_id, image_sync_status, updated_at ASC);

-- 5. Signed Click Tracking & Referral Retention Window
CREATE TABLE IF NOT EXISTS partner_clicks (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  partner_id TEXT NOT NULL,
  partner_item_id TEXT,
  canonical_id TEXT,
  click_token TEXT NOT NULL UNIQUE,
  signature_hex TEXT NOT NULL,
  signature_verified INTEGER NOT NULL DEFAULT 1 CHECK (signature_verified IN (0, 1)),
  shopper_hash TEXT NOT NULL,
  referral_tag TEXT,
  utm_source TEXT,
  utm_campaign TEXT,
  target_url TEXT NOT NULL,
  deep_link_url TEXT NOT NULL,
  clicked_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_partner_clicks_attribution
  ON partner_clicks (business_id, partner_id, shopper_hash, clicked_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_clicks_tag
  ON partner_clicks (business_id, partner_id, referral_tag, clicked_at DESC);

-- 6. Partner Conversions (Postback + Report Import + Cancellation/Return Reversals)
CREATE TABLE IF NOT EXISTS partner_conversions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  partner_id TEXT NOT NULL,
  external_order_id TEXT NOT NULL,
  click_id TEXT,
  attributed_by TEXT NOT NULL DEFAULT 'DIRECT_PARTNER'
    CHECK (attributed_by IN ('SIGNED_CLICK_WINDOW', 'REFERRAL_TAG', 'DIRECT_PARTNER', 'REPORT_IMPORT')),
  category TEXT NOT NULL DEFAULT '*',
  currency TEXT NOT NULL DEFAULT 'KES',
  order_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (order_total_minor >= 0),
  commission_schedule_id TEXT,
  commission_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (commission_rate_bps >= 0 AND commission_rate_bps <= 10000),
  commission_fixed_minor INTEGER NOT NULL DEFAULT 0 CHECK (commission_fixed_minor >= 0),
  gross_commission_minor INTEGER NOT NULL DEFAULT 0 CHECK (gross_commission_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  net_commission_minor INTEGER NOT NULL DEFAULT 0 CHECK (net_commission_minor >= 0),
  reversed_commission_minor INTEGER NOT NULL DEFAULT 0 CHECK (reversed_commission_minor >= 0),
  reversed_tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (reversed_tax_minor >= 0),
  status TEXT NOT NULL DEFAULT 'APPROVED'
    CHECK (status IN ('PENDING', 'APPROVED', 'REVERSED', 'PARTIAL_REVERSED', 'DISPUTED', 'SETTLED')),
  source TEXT NOT NULL CHECK (source IN ('POSTBACK', 'REPORT_IMPORT', 'MANUAL')),
  reversal_reason TEXT,
  accrual_journal_id TEXT,
  reversal_journal_id TEXT,
  receipt_journal_id TEXT,
  reconciliation_id TEXT,
  converted_at TEXT NOT NULL,
  reversed_at TEXT,
  settled_at TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, partner_id, external_order_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_conversions_biz
  ON partner_conversions (business_id, partner_id, status, converted_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_conversions_click
  ON partner_conversions (click_id);

-- 7. Monthly Affiliate Reconciliations Against Partner Statements
CREATE TABLE IF NOT EXISTS partner_reconciliations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  partner_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  statement_ref TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'RECONCILED', 'DISPUTED', 'SETTLED')),
  maze_conversion_count INTEGER NOT NULL DEFAULT 0,
  statement_line_count INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  unmatched_maze_count INTEGER NOT NULL DEFAULT 0,
  unmatched_partner_count INTEGER NOT NULL DEFAULT 0,
  variance_count INTEGER NOT NULL DEFAULT 0,
  maze_commission_minor INTEGER NOT NULL DEFAULT 0,
  statement_commission_minor INTEGER NOT NULL DEFAULT 0,
  variance_minor INTEGER NOT NULL DEFAULT 0,
  settled_amount_minor INTEGER NOT NULL DEFAULT 0,
  settlement_channel TEXT,
  settlement_reference TEXT,
  receipt_journal_id TEXT,
  adjustment_journal_id TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, partner_id, period_ym, statement_ref)
);

CREATE INDEX IF NOT EXISTS idx_partner_recon_biz_period
  ON partner_reconciliations (business_id, partner_id, period_ym DESC);

CREATE TABLE IF NOT EXISTS partner_reconciliation_lines (
  id TEXT PRIMARY KEY,
  reconciliation_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  partner_id TEXT NOT NULL,
  external_order_id TEXT NOT NULL,
  conversion_id TEXT,
  maze_commission_minor INTEGER NOT NULL DEFAULT 0,
  statement_commission_minor INTEGER NOT NULL DEFAULT 0,
  variance_minor INTEGER NOT NULL DEFAULT 0,
  match_status TEXT NOT NULL CHECK (
    match_status IN ('MATCHED', 'AMOUNT_VARIANCE', 'MISSING_IN_MAZE', 'MISSING_IN_STATEMENT', 'REVERSED_MISMATCH')
  ),
  partner_status TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_partner_recon_lines_parent
  ON partner_reconciliation_lines (reconciliation_id, match_status);

-- 8. Expand jobs.type CHECK constraint to support 'partner_feed_sync' and 'partner_image_sync'
CREATE TABLE IF NOT EXISTS jobs_v9 (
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
      'price_alert_dispatch',
      'partner_feed_sync',
      'partner_image_sync'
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

INSERT OR IGNORE INTO jobs_v9 (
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
ALTER TABLE jobs_v9 RENAME TO jobs;

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);
