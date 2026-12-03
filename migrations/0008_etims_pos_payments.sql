-- Multi-tenant KRA eTIMS sequential counters & offline fiscalization queue
-- Compatible with Cloudflare D1 (Free Tier — no Durable Objects required)

CREATE TABLE IF NOT EXISTS etims_counters (
  uid TEXT PRIMARY KEY,
  last_invc_no INTEGER NOT NULL DEFAULT 0,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS etims_queue (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  invc_no INTEGER NOT NULL,
  org_invc_no INTEGER,
  rcpt_ty_cd TEXT NOT NULL DEFAULT 'S',
  mode TEXT NOT NULL DEFAULT 'oscu',
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED_OFFLINE',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_etims_queue_uid_status ON etims_queue (uid, status, created DESC);
CREATE INDEX IF NOT EXISTS idx_etims_queue_receipt ON etims_queue (uid, receipt_id);
