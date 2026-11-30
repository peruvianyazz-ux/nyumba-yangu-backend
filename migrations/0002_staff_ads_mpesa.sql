-- Migration 0002: Multi-Cashier Staff PINs, Expandable Paid Ads, and Safaricom M-Pesa Express Payments
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS shop_staff (
  id TEXT PRIMARY KEY,
  shop_uid TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'cashier',
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shop_staff_shop ON shop_staff(shop_uid);

CREATE TABLE IF NOT EXISTS ads (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  owner_username TEXT,
  shop_name TEXT NOT NULL,
  county TEXT,
  town TEXT,
  exact_location TEXT,
  contact_info TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  offer_policy TEXT,
  payment_method TEXT,
  link_url TEXT,
  image_url TEXT,
  status TEXT NOT NULL DEFAULT 'unpaid',
  active INTEGER NOT NULL DEFAULT 0,
  amount_kes INTEGER NOT NULL DEFAULT 100,
  mpesa_receipt TEXT,
  updated TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ads_status_active ON ads(status, active);
CREATE INDEX IF NOT EXISTS idx_ads_owner ON ads(owner_uid);

CREATE TABLE IF NOT EXISTS mpesa_payments (
  checkout_request_id TEXT PRIMARY KEY,
  merchant_request_id TEXT,
  ad_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  phone TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  mpesa_receipt TEXT,
  result_code INTEGER,
  result_desc TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mpesa_ad ON mpesa_payments(ad_id);
