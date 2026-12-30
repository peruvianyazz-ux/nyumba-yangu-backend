-- Iota usage log: what ran, how long it took and what it cost. No messages, arguments or results.
CREATE TABLE IF NOT EXISTS iota_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  mode TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  ok INTEGER NOT NULL,
  error TEXT,
  latency_ms INTEGER NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  thought_tokens INTEGER
);
CREATE INDEX IF NOT EXISTS idx_iota_events_created ON iota_events (created);
CREATE INDEX IF NOT EXISTS idx_iota_events_uid ON iota_events (uid);
