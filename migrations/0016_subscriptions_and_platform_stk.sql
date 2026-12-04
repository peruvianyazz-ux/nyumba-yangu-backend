-- 0016: SaaS 5-tier subscriptions, offline/manual payments, founding/promo overrides, and fast D1 quota snapshots
CREATE TABLE IF NOT EXISTS subscription_payments (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  username TEXT NOT NULL,
  shop_name TEXT,
  business_type TEXT,
  tier TEXT NOT NULL,
  billing TEXT NOT NULL,
  method TEXT NOT NULL,
  amount_kes INTEGER NOT NULL,
  base_amount_kes INTEGER NOT NULL,
  discount_pct INTEGER NOT NULL DEFAULT 0,
  discount_kes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  phone TEXT,
  checkout_request_id TEXT,
  merchant_request_id TEXT,
  mpesa_receipt TEXT,
  reference TEXT,
  notes TEXT,
  source_platform TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  paid_at TEXT,
  marked_paid_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_sub_payments_uid_created ON subscription_payments (uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_payments_status_created ON subscription_payments (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_payments_checkout ON subscription_payments (checkout_request_id);

CREATE TABLE IF NOT EXISTS vendor_subscription_overrides (
  uid TEXT PRIMARY KEY,
  username TEXT,
  shop_name TEXT,
  business_type TEXT,
  comp_free_tier TEXT,
  expires_at TEXT,
  discount_pct INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  granted_by TEXT,
  granted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vendor_quota_snapshot (
  uid TEXT PRIMARY KEY,
  sku_count INTEGER NOT NULL DEFAULT 0,
  staff_count INTEGER NOT NULL DEFAULT 0,
  manager_count INTEGER NOT NULL DEFAULT 0,
  paid_until TEXT,
  updated_at TEXT NOT NULL
);
