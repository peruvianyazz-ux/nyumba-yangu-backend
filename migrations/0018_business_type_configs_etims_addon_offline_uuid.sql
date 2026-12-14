-- 0018: Dynamic per-vertical subscription SKU caps (business_type_configs),
-- modular KRA eTIMS billing/overrides, offline POS sale_uuid idempotency,
-- and partial/damaged Credit Note tracking.

CREATE TABLE IF NOT EXISTS business_type_configs (
  business_type TEXT NOT NULL,
  tier TEXT NOT NULL,
  max_skus INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_type, tier)
);

CREATE TABLE IF NOT EXISTS vendor_sale_uuids (
  uid TEXT NOT NULL,
  sale_uuid TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  receipt_no TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (uid, sale_uuid)
);

CREATE INDEX IF NOT EXISTS idx_vendor_sale_uuids_receipt ON vendor_sale_uuids (uid, receipt_id);
CREATE INDEX IF NOT EXISTS idx_vendor_sale_uuids_uid ON vendor_sale_uuids (uid, created_at DESC);

-- Extend vendor_billing_state / vendor_subscription_overrides kv mirrors & columns where SQL tables exist
CREATE TABLE IF NOT EXISTS vendor_etims_billing (
  uid TEXT PRIMARY KEY,
  etims_enabled INTEGER NOT NULL DEFAULT 0,
  etims_expires_at TEXT,
  etims_source TEXT NOT NULL DEFAULT 'disabled',
  override_reason TEXT,
  override_by TEXT,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO business_type_configs (business_type, tier, max_skus, updated_at) VALUES
  ('Shopping', 'free', 120, '2026-12-04T00:00:00Z'),
  ('Shopping', 'starter', 1000, '2026-12-04T00:00:00Z'),
  ('Shopping', 'growth', 3500, '2026-12-04T00:00:00Z'),
  ('Shopping', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Shopping', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Agrovet & Farm', 'free', 120, '2026-12-04T00:00:00Z'),
  ('Agrovet & Farm', 'starter', 1000, '2026-12-04T00:00:00Z'),
  ('Agrovet & Farm', 'growth', 3500, '2026-12-04T00:00:00Z'),
  ('Agrovet & Farm', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Agrovet & Farm', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Building & Construction', 'free', 150, '2026-12-04T00:00:00Z'),
  ('Building & Construction', 'starter', 1500, '2026-12-04T00:00:00Z'),
  ('Building & Construction', 'growth', 5000, '2026-12-04T00:00:00Z'),
  ('Building & Construction', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Building & Construction', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Pharmacy & Chemists', 'free', 150, '2026-12-04T00:00:00Z'),
  ('Pharmacy & Chemists', 'starter', 1500, '2026-12-04T00:00:00Z'),
  ('Pharmacy & Chemists', 'growth', 5000, '2026-12-04T00:00:00Z'),
  ('Pharmacy & Chemists', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Pharmacy & Chemists', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('School', 'free', 150, '2026-12-04T00:00:00Z'),
  ('School', 'starter', 1500, '2026-12-04T00:00:00Z'),
  ('School', 'growth', 4500, '2026-12-04T00:00:00Z'),
  ('School', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('School', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Groceries', 'free', 100, '2026-12-04T00:00:00Z'),
  ('Groceries', 'starter', 800, '2026-12-04T00:00:00Z'),
  ('Groceries', 'growth', 3000, '2026-12-04T00:00:00Z'),
  ('Groceries', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Groceries', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Clothes & Shoes', 'free', 100, '2026-12-04T00:00:00Z'),
  ('Clothes & Shoes', 'starter', 1000, '2026-12-04T00:00:00Z'),
  ('Clothes & Shoes', 'growth', 3500, '2026-12-04T00:00:00Z'),
  ('Clothes & Shoes', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Clothes & Shoes', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Wholesalers & Distributors', 'free', 100, '2026-12-04T00:00:00Z'),
  ('Wholesalers & Distributors', 'starter', 1000, '2026-12-04T00:00:00Z'),
  ('Wholesalers & Distributors', 'growth', 4000, '2026-12-04T00:00:00Z'),
  ('Wholesalers & Distributors', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Wholesalers & Distributors', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Fashion', 'free', 80, '2026-12-04T00:00:00Z'),
  ('Fashion', 'starter', 800, '2026-12-04T00:00:00Z'),
  ('Fashion', 'growth', 3000, '2026-12-04T00:00:00Z'),
  ('Fashion', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Fashion', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Home Accessories', 'free', 80, '2026-12-04T00:00:00Z'),
  ('Home Accessories', 'starter', 800, '2026-12-04T00:00:00Z'),
  ('Home Accessories', 'growth', 3000, '2026-12-04T00:00:00Z'),
  ('Home Accessories', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Home Accessories', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Kitchen', 'free', 80, '2026-12-04T00:00:00Z'),
  ('Kitchen', 'starter', 800, '2026-12-04T00:00:00Z'),
  ('Kitchen', 'growth', 3000, '2026-12-04T00:00:00Z'),
  ('Kitchen', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Kitchen', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Utilities & Tools', 'free', 60, '2026-12-04T00:00:00Z'),
  ('Utilities & Tools', 'starter', 700, '2026-12-04T00:00:00Z'),
  ('Utilities & Tools', 'growth', 2500, '2026-12-04T00:00:00Z'),
  ('Utilities & Tools', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Utilities & Tools', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Electronics', 'free', 50, '2026-12-04T00:00:00Z'),
  ('Electronics', 'starter', 600, '2026-12-04T00:00:00Z'),
  ('Electronics', 'growth', 2500, '2026-12-04T00:00:00Z'),
  ('Electronics', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Electronics', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Food', 'free', 50, '2026-12-04T00:00:00Z'),
  ('Food', 'starter', 500, '2026-12-04T00:00:00Z'),
  ('Food', 'growth', 2000, '2026-12-04T00:00:00Z'),
  ('Food', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Food', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Energy', 'free', 40, '2026-12-04T00:00:00Z'),
  ('Energy', 'starter', 400, '2026-12-04T00:00:00Z'),
  ('Energy', 'growth', 1800, '2026-12-04T00:00:00Z'),
  ('Energy', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Energy', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Furniture', 'free', 40, '2026-12-04T00:00:00Z'),
  ('Furniture', 'starter', 400, '2026-12-04T00:00:00Z'),
  ('Furniture', 'growth', 1800, '2026-12-04T00:00:00Z'),
  ('Furniture', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Furniture', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Services', 'free', 30, '2026-12-04T00:00:00Z'),
  ('Services', 'starter', 300, '2026-12-04T00:00:00Z'),
  ('Services', 'growth', 1500, '2026-12-04T00:00:00Z'),
  ('Services', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Services', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Events & Planners', 'free', 25, '2026-12-04T00:00:00Z'),
  ('Events & Planners', 'starter', 250, '2026-12-04T00:00:00Z'),
  ('Events & Planners', 'growth', 1200, '2026-12-04T00:00:00Z'),
  ('Events & Planners', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Events & Planners', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Real Estate', 'free', 20, '2026-12-04T00:00:00Z'),
  ('Real Estate', 'starter', 200, '2026-12-04T00:00:00Z'),
  ('Real Estate', 'growth', 1000, '2026-12-04T00:00:00Z'),
  ('Real Estate', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Real Estate', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('Travelling & Transport', 'free', 15, '2026-12-04T00:00:00Z'),
  ('Travelling & Transport', 'starter', 150, '2026-12-04T00:00:00Z'),
  ('Travelling & Transport', 'growth', 800, '2026-12-04T00:00:00Z'),
  ('Travelling & Transport', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('Travelling & Transport', 'enterprise', NULL, '2026-12-04T00:00:00Z'),

  ('ISPs', 'free', 15, '2026-12-04T00:00:00Z'),
  ('ISPs', 'starter', 150, '2026-12-04T00:00:00Z'),
  ('ISPs', 'growth', 800, '2026-12-04T00:00:00Z'),
  ('ISPs', 'business', NULL, '2026-12-04T00:00:00Z'),
  ('ISPs', 'enterprise', NULL, '2026-12-04T00:00:00Z');
