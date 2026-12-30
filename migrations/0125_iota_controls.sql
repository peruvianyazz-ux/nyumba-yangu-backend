-- Iota spend per account and period, per-account limits, and what a proposed action will change.
CREATE TABLE IF NOT EXISTS iota_usage (
  uid TEXT NOT NULL,
  period TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, period)
);
CREATE INDEX IF NOT EXISTS idx_iota_usage_period ON iota_usage (period, cost_micros);
CREATE TABLE IF NOT EXISTS iota_limits (
  uid TEXT PRIMARY KEY,
  daily_tokens INTEGER,
  monthly_cost_micros INTEGER,
  updated INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);
ALTER TABLE iota_actions ADD COLUMN details TEXT;
ALTER TABLE iota_actions ADD COLUMN decided INTEGER;
CREATE INDEX IF NOT EXISTS idx_iota_conversations_updated ON iota_conversations (updated);
