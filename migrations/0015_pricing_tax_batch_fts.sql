-- 0015_pricing_tax_batch_fts.sql
-- Adds dynamic platform pricing config, compact daily branch rollups,
-- gzipped POS receipt batch storage, signed offline subscription licenses,
-- and FTS5 search index for vendor listings.

CREATE TABLE IF NOT EXISTS platform_config (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_branch_summary (
  uid TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  business_date TEXT NOT NULL,
  receipt_count INTEGER NOT NULL DEFAULT 0,
  revenue_kes REAL NOT NULL DEFAULT 0,
  cost_kes REAL NOT NULL DEFAULT 0,
  profit_kes REAL NOT NULL DEFAULT 0,
  cash_kes REAL NOT NULL DEFAULT 0,
  mpesa_kes REAL NOT NULL DEFAULT 0,
  card_kes REAL NOT NULL DEFAULT 0,
  credit_kes REAL NOT NULL DEFAULT 0,
  tax_kes REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (uid, branch_id, business_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_branch_summary_uid_date
  ON daily_branch_summary (uid, business_date DESC);

CREATE TABLE IF NOT EXISTS pos_receipt_batches (
  batch_id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  line_count INTEGER NOT NULL,
  gross_total_kes REAL NOT NULL,
  items_gz BLOB NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pos_receipt_batches_uid_date
  ON pos_receipt_batches (uid, business_date DESC);

CREATE TABLE IF NOT EXISTS business_licenses (
  uid TEXT PRIMARY KEY,
  tier_id TEXT NOT NULL,
  billing TEXT NOT NULL,
  issued_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  grace_days INTEGER NOT NULL DEFAULT 3,
  license_token TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS vendor_listings_fts USING fts5(
  listing_id UNINDEXED,
  product,
  brand,
  specs,
  shop_name,
  category,
  county,
  town
);
