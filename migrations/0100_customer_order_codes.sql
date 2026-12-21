-- Customer order codes (additive only).
-- A short code a customer can quote in store to find their order or customer record again.
-- Codes are unique per business. customer_id is a text reference (customers are not one table yet), so no foreign key.
-- order_id is optional: a code can be issued before an order exists.

CREATE TABLE IF NOT EXISTS customer_order_codes (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  order_id TEXT,
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'USED', 'VOIDED')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  UNIQUE (business_id, code)
);

CREATE INDEX IF NOT EXISTS idx_customer_order_codes_customer ON customer_order_codes (business_id, customer_id, created_at DESC);
