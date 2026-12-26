-- Brands. Additive only; the brand text on products is left as it is.
-- Recovery: redeploy the previous Worker; these tables stay unused.

CREATE TABLE IF NOT EXISTS global_brands (
  brand_id TEXT PRIMARY KEY,
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS global_brand_aliases (
  brand_id TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  alias_text TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  PRIMARY KEY (normalized_alias, locale)
);

CREATE TABLE IF NOT EXISTS business_brands (
  business_id TEXT NOT NULL,
  business_brand_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  global_brand_id TEXT,
  status TEXT NOT NULL DEFAULT 'TEMPORARY' CHECK (status IN ('TEMPORARY', 'PENDING', 'VERIFIED', 'REJECTED', 'ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, business_brand_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_business_brands_name ON business_brands (business_id, normalized_name);

CREATE TABLE IF NOT EXISTS business_sku_brands (
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  business_brand_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, sku_id)
);
CREATE INDEX IF NOT EXISTS idx_business_sku_brands_brand ON business_sku_brands (business_id, business_brand_id);

CREATE TABLE IF NOT EXISTS brand_verification_requests (
  request_id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  business_brand_id TEXT NOT NULL,
  proposed_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_brand_requests_open ON brand_verification_requests (business_id, business_brand_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_brand_requests_status ON brand_verification_requests (status, created_at);

CREATE TABLE IF NOT EXISTS brand_verification_events (
  event_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  business_brand_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS global_manufacturers (
  manufacturer_id TEXT PRIMARY KEY,
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS manufacturer_aliases (
  manufacturer_id TEXT NOT NULL,
  alias_text TEXT NOT NULL,
  normalized_alias TEXT NOT NULL PRIMARY KEY
);
