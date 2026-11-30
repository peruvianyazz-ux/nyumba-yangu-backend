-- Cloudflare D1 SQLite Initial Schema for Maze® Household & Maze® Business
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  salt TEXT NOT NULL,
  iterations INTEGER NOT NULL DEFAULT 100000,
  hash TEXT NOT NULL,
  admin INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'consumer',
  msg_visible INTEGER NOT NULL DEFAULT 0,
  vendor_profile TEXT,
  approved INTEGER NOT NULL DEFAULT 1,
  email TEXT COLLATE NOCASE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  pending INTEGER NOT NULL DEFAULT 0,
  pending_email TEXT,
  created TEXT NOT NULL,
  created_ts INTEGER NOT NULL,
  previous_usernames TEXT DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  uid TEXT NOT NULL,
  expires INTEGER NOT NULL,
  device_label TEXT NOT NULL,
  created TEXT NOT NULL,
  last_seen TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS household_ledgers (
  uid TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vendor_states (
  uid TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vendor_listings (
  id TEXT PRIMARY KEY,
  vendor_uid TEXT NOT NULL,
  vendor_username TEXT NOT NULL,
  shop_name TEXT NOT NULL,
  county TEXT NOT NULL,
  town TEXT NOT NULL,
  exact_location TEXT NOT NULL,
  contact_info TEXT,
  allow_message INTEGER NOT NULL DEFAULT 1,
  product TEXT NOT NULL,
  brand TEXT,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  price REAL NOT NULL,
  units_remaining REAL NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pos_keys (
  key_hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pos_sync_events (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  sku_ref TEXT NOT NULL,
  qty REAL NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  created TEXT NOT NULL,
  UNIQUE(uid, event_id)
);

CREATE TABLE IF NOT EXISTS market_prices (
  id TEXT PRIMARY KEY,
  owner_uid TEXT,
  product TEXT NOT NULL,
  brand TEXT,
  qty REAL NOT NULL,
  unit TEXT NOT NULL,
  store TEXT NOT NULL,
  price REAL NOT NULL,
  display_name TEXT NOT NULL,
  date TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  entry_type TEXT NOT NULL DEFAULT 'purchase'
);

CREATE TABLE IF NOT EXISTS sponsored_ads (
  id TEXT PRIMARY KEY,
  owner_uid TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  sponsor TEXT NOT NULL,
  link_url TEXT,
  image_url TEXT,
  active INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_threads (
  thread_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'support',
  participants TEXT NOT NULL,
  messages TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kv_store (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  expires_at INTEGER
);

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
