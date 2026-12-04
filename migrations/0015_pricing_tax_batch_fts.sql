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
  summary_date TEXT NOT NULL,
  receipt_count INTEGER NOT NULL DEFAULT 0,
  gross_sales_kes REAL NOT NULL DEFAULT 0,
  net_sales_kes REAL NOT NULL DEFAULT 0,
  tax_total_kes REAL NOT NULL DEFAULT 0,
  cogs_total_kes REAL NOT NULL DEFAULT 0,
  updated TEXT NOT NULL,
  PRIMARY KEY (uid, branch_id, summary_date)
);

CREATE TABLE IF NOT EXISTS pos_receipt_batches (
  batch_id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  batch_date TEXT NOT NULL,
  receipt_count INTEGER NOT NULL DEFAULT 0,
  total_kes REAL NOT NULL DEFAULT 0,
  items_gz BLOB NOT NULL,
  created TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pos_receipt_batches_uid_date
  ON pos_receipt_batches (uid, batch_date DESC);

CREATE TABLE IF NOT EXISTS business_licenses (
  uid TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  signed_license_json TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  grace_days INTEGER NOT NULL DEFAULT 5,
  updated TEXT NOT NULL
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
