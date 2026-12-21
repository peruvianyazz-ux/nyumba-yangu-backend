-- Retired order codes are packed into compressed batches (additive only).
-- One row holds many retired codes: gzip of newline-separated fields, base64 encoded.
CREATE TABLE IF NOT EXISTS customer_order_code_archives (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  period TEXT NOT NULL,
  code_count INTEGER NOT NULL,
  first_used_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  payload_gz_b64 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_code_archives_biz ON customer_order_code_archives (business_id, period);
