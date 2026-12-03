-- Multi-tenant Safaricom Daraja C2B incoming payment pool & duplicate reference lock
CREATE TABLE IF NOT EXISTS mpesa_c2b_pool (
  trans_id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  short_code TEXT NOT NULL,
  amount REAL NOT NULL,
  bill_ref TEXT,
  payer_name TEXT,
  msisdn TEXT,
  trans_time TEXT,
  status TEXT NOT NULL DEFAULT 'UNCLAIMED',
  claimed_receipt_id TEXT,
  received_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mpesa_c2b_uid_status ON mpesa_c2b_pool (uid, status, received_at DESC);
