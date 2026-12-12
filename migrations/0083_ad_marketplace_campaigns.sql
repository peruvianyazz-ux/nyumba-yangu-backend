-- 0083_ad_marketplace_campaigns.sql
-- Advertising & Promotion Marketplace:
--   1. COA accounts 1365 (Prepaid Advertising Wallet) & 5268 (Advertising & Campaign Marketing Expense)
--   2. ad_pricing_rules: effective-dated pricing floors, tax flag, bot filtering & attribution rules (NEEDS_VERIFICATION)
--   3. ad_wallets & ad_wallet_transactions: pre-funded M-Pesa STK campaign balances (minor units + GL linkage)
--   4. ad_campaigns: sponsored products, services, vendor profiles, featured stores, featured events, banners, geo promos & discount campaigns
--   5. ad_dedup_buckets, ad_telemetry_events & ad_daily_metrics: O(1) bot-filtered impression/click logging & bounded analytics rollups
--   6. ad_conversions: click-token / promo-code attribution, CPA billing & ROAS tracking
--   7. ad_paid_event_promos: paid consumer & ERP event promotion linked to M-Pesa STK / ad wallet

-- 1. Seed Advertising Wallet (1365) & Advertising Expense (5268) accounts into existing businesses
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at
)
SELECT
  b.id,
  '1365',
  'Prepaid Advertising & Promotion Wallet',
  'ASSET',
  'DEBIT',
  'DEBIT',
  '1340',
  3,
  'prepayment',
  'core',
  '["core","ads","prepayment"]',
  1,
  1,
  1,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at
)
SELECT
  b.id,
  '5268',
  'Advertising & Campaign Marketing Expense',
  'EXPENSE',
  'DEBIT',
  'DEBIT',
  '5205',
  3,
  'selling_opex',
  'core',
  '["core","ads","marketing"]',
  1,
  1,
  1,
  b.created_at
FROM businesses b;

-- 2. Effective-Dated Ad Marketplace Pricing, Bot-Filter & Attribution Rules
CREATE TABLE IF NOT EXISTS ad_pricing_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '*',
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'MIN_CPC_MINOR',
      'MIN_CPM_MINOR',
      'MIN_CPA_MINOR',
      'MIN_WALLET_TOPUP_MINOR',
      'EVENT_BOOST_FEE_MINOR',
      'EVENT_BOOST_DURATION_DAYS',
      'AD_TAX_APPLICABLE_FLAG',
      'BOT_IMPRESSION_COOLDOWN_SEC',
      'BOT_CLICK_COOLDOWN_SEC',
      'BOT_HOURLY_VIEWER_BURST_CAP',
      'ATTRIBUTION_WINDOW_DAYS'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('minor', 'days', 'seconds', 'count', 'flag')),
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

CREATE INDEX IF NOT EXISTS idx_ad_pricing_rules_lookup
  ON ad_pricing_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO ad_pricing_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
) VALUES
  ('ad_rule_min_cpc', '*', '*', 'MIN_CPC_MINOR', 500, 'minor', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum cost-per-click bid in integer minor units (500 = KES 5.00). Review before commercial rollout.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_min_cpm', '*', '*', 'MIN_CPM_MINOR', 10000, 'minor', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum cost-per-thousand-impressions bid in minor units (10000 = KES 100.00). Review before commercial rollout.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_min_cpa', '*', '*', 'MIN_CPA_MINOR', 2500, 'minor', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum cost-per-acquisition bid in minor units (2500 = KES 25.00). Review before commercial rollout.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_min_topup', '*', '*', 'MIN_WALLET_TOPUP_MINOR', 10000, 'minor', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum M-Pesa ad wallet top-up in minor units (10000 = KES 100.00).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_evt_boost_fee', '*', '*', 'EVENT_BOOST_FEE_MINOR', 10000, 'minor', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Paid consumer event promotion fee in minor units (10000 = KES 100.00).', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_evt_boost_days', '*', '*', 'EVENT_BOOST_DURATION_DAYS', 7, 'days', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default featured event placement duration in days.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_tax_flag', '*', '*', 'AD_TAX_APPLICABLE_FLAG', 0, 'flag', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '1 = apply effective tax_rate_rules Input VAT on ad spend/boosts; 0 = disabled pending tax verification.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_bot_imp_cd', '*', '*', 'BOT_IMPRESSION_COOLDOWN_SEC', 60, 'seconds', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Cooldown window per viewer/campaign for billable impressions.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_bot_clk_cd', '*', '*', 'BOT_CLICK_COOLDOWN_SEC', 300, 'seconds', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Cooldown window per viewer/campaign for billable clicks.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_bot_burst', '*', '*', 'BOT_HOURLY_VIEWER_BURST_CAP', 20, 'count', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Maximum hourly events per viewer/campaign bucket before bot-filtering kicks in.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('ad_rule_attr_days', '*', '*', 'ATTRIBUTION_WINDOW_DAYS', 14, 'days', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Click-to-conversion attribution lookback window in days.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');

-- 3. Campaign Wallets & M-Pesa Top-up / Spend Ledger (Integer Minor Units)
CREATE TABLE IF NOT EXISTS ad_wallets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  reserved_minor INTEGER NOT NULL DEFAULT 0 CHECK (reserved_minor >= 0),
  total_topped_up_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_topped_up_minor >= 0),
  total_spent_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_spent_minor >= 0),
  total_refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_refunded_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'KES',
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_wallets_biz
  ON ad_wallets (business_id, branch_id);

CREATE TABLE IF NOT EXISTS ad_wallet_transactions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  wallet_id TEXT NOT NULL,
  tx_type TEXT NOT NULL CHECK (
    tx_type IN ('STK_TOPUP', 'CAMPAIGN_SPEND', 'BUDGET_RESERVE', 'BUDGET_RELEASE', 'EVENT_BOOST', 'REFUND', 'ADJUSTMENT')
  ),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'COMPLETED', 'FAILED', 'REVERSED')
  ),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  balance_after_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_after_minor >= 0),
  campaign_id TEXT,
  phone TEXT,
  checkout_request_id TEXT,
  merchant_request_id TEXT,
  mpesa_receipt TEXT,
  journal_id TEXT,
  reference TEXT,
  notes TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_wallet_tx_biz_created
  ON ad_wallet_transactions (business_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ad_wallet_tx_checkout
  ON ad_wallet_transactions (checkout_request_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_wallet_tx_biz_idem
  ON ad_wallet_transactions (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 4. Advertising & Promotion Marketplace Campaigns
CREATE TABLE IF NOT EXISTS ad_campaigns (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  name TEXT NOT NULL,
  campaign_type TEXT NOT NULL CHECK (
    campaign_type IN (
      'sponsored_product',
      'service',
      'vendor_profile',
      'featured_store',
      'featured_event',
      'banner',
      'geo_promotion',
      'discount_campaign'
    )
  ),
  placement_slot TEXT NOT NULL DEFAULT 'sponsored_product_slot' CHECK (
    placement_slot IN (
      'hero_banner',
      'featured_store_row',
      'sponsored_product_slot',
      'featured_event_slot',
      'geo_spotlight'
    )
  ),
  pricing_model TEXT NOT NULL DEFAULT 'CPC' CHECK (
    pricing_model IN ('CPC', 'CPM', 'CPA')
  ),
  bid_minor INTEGER NOT NULL DEFAULT 0 CHECK (bid_minor >= 0),
  daily_budget_minor INTEGER NOT NULL DEFAULT 0 CHECK (daily_budget_minor >= 0),
  total_budget_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_budget_minor >= 0),
  spent_minor INTEGER NOT NULL DEFAULT 0 CHECK (spent_minor >= 0),
  today_spent_minor INTEGER NOT NULL DEFAULT 0 CHECK (today_spent_minor >= 0),
  today_spend_date TEXT,
  cpm_micro_units INTEGER NOT NULL DEFAULT 0 CHECK (cpm_micro_units >= 0),
  scheduled_start_at TEXT NOT NULL,
  scheduled_end_at TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'BUDGET_EXHAUSTED', 'ENDED', 'ARCHIVED')
  ),
  target_county TEXT,
  target_town TEXT,
  radius_km REAL,
  target_lat REAL,
  target_lng REAL,
  target_vertical TEXT,
  target_sku_id TEXT,
  target_service_id TEXT,
  target_event_id TEXT,
  store_slug TEXT,
  shop_name TEXT,
  promo_code TEXT,
  discount_pct REAL NOT NULL DEFAULT 0,
  original_price_minor INTEGER CHECK (original_price_minor IS NULL OR original_price_minor >= 0),
  promo_price_minor INTEGER CHECK (promo_price_minor IS NULL OR promo_price_minor >= 0),
  promo_badge TEXT,
  creative_title TEXT NOT NULL,
  creative_description TEXT,
  creative_image_url TEXT,
  cta_label TEXT,
  cta_url TEXT,
  priority_score INTEGER NOT NULL DEFAULT 100,
  impressions_count INTEGER NOT NULL DEFAULT 0,
  valid_clicks_count INTEGER NOT NULL DEFAULT 0,
  bot_filtered_count INTEGER NOT NULL DEFAULT 0,
  conversions_count INTEGER NOT NULL DEFAULT 0,
  attributed_revenue_minor INTEGER NOT NULL DEFAULT 0,
  last_served_at TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_campaigns_biz_status
  ON ad_campaigns (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_ad_campaigns_serving
  ON ad_campaigns (status, placement_slot, target_county, priority_score DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_campaigns_biz_idem
  ON ad_campaigns (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 5. O(1) Bot/Dedup Buckets, Telemetry Log & Daily Analytics Rollups
CREATE TABLE IF NOT EXISTS ad_dedup_buckets (
  bucket_key TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('IMPRESSION', 'CLICK')),
  viewer_hash TEXT NOT NULL,
  window_start_sec INTEGER NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  last_hit_sec INTEGER NOT NULL,
  expires_at_sec INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_dedup_expires
  ON ad_dedup_buckets (expires_at_sec);

CREATE TABLE IF NOT EXISTS ad_telemetry_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  campaign_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('IMPRESSION', 'CLICK')),
  placement_slot TEXT NOT NULL,
  surface TEXT NOT NULL DEFAULT 'mall',
  viewer_hash TEXT NOT NULL,
  user_agent_hash TEXT,
  is_bot INTEGER NOT NULL DEFAULT 0 CHECK (is_bot IN (0, 1)),
  bot_reason TEXT,
  billed_minor INTEGER NOT NULL DEFAULT 0 CHECK (billed_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  click_token TEXT,
  attribution_expires_at TEXT,
  journal_id TEXT,
  event_date TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_telemetry_campaign_date
  ON ad_telemetry_events (business_id, campaign_id, event_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ad_telemetry_token
  ON ad_telemetry_events (click_token)
  WHERE click_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS ad_daily_metrics (
  campaign_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  metric_date TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  valid_clicks INTEGER NOT NULL DEFAULT 0,
  bot_filtered INTEGER NOT NULL DEFAULT 0,
  conversions INTEGER NOT NULL DEFAULT 0,
  spend_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  attributed_revenue_minor INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (campaign_id, metric_date)
);

CREATE INDEX IF NOT EXISTS idx_ad_daily_metrics_biz_date
  ON ad_daily_metrics (business_id, metric_date DESC);

-- 6. Attribution & CPA Conversions
CREATE TABLE IF NOT EXISTS ad_conversions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  campaign_id TEXT NOT NULL,
  conversion_source TEXT NOT NULL CHECK (
    conversion_source IN ('MARKETPLACE_ORDER', 'POS_SALE', 'EVENT_BOOKING', 'SERVICE_BOOKING', 'PROMO_REDEEM')
  ),
  external_order_id TEXT NOT NULL,
  click_event_id TEXT,
  click_token TEXT,
  order_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (order_total_minor >= 0),
  cpa_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (cpa_fee_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  attributed_by TEXT NOT NULL CHECK (
    attributed_by IN ('CLICK_TOKEN', 'PROMO_CODE', 'DIRECT_CAMPAIGN')
  ),
  journal_id TEXT,
  idempotency_key TEXT,
  converted_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, campaign_id, external_order_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_conversions_biz_campaign
  ON ad_conversions (business_id, campaign_id, converted_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_conversions_biz_idem
  ON ad_conversions (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 7. Paid Event Promotion for Consumer App & Events ERP
CREATE TABLE IF NOT EXISTS ad_paid_event_promos (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  owner_uid TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_title TEXT NOT NULL,
  county TEXT NOT NULL,
  event_date TEXT NOT NULL,
  campaign_id TEXT,
  fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days >= 1),
  status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (
    status IN ('PENDING_PAYMENT', 'ACTIVE', 'EXPIRED', 'FAILED')
  ),
  payment_method TEXT NOT NULL DEFAULT 'MPESA_STK' CHECK (
    payment_method IN ('WALLET', 'MPESA_STK')
  ),
  checkout_request_id TEXT,
  merchant_request_id TEXT,
  mpesa_receipt TEXT,
  journal_id TEXT,
  starts_at TEXT,
  expires_at TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_event_promos_biz_status
  ON ad_paid_event_promos (business_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ad_event_promos_checkout
  ON ad_paid_event_promos (checkout_request_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_event_promos_biz_idem
  ON ad_paid_event_promos (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
