-- Device metadata and staff ownership for active business sessions.
ALTER TABLE sessions ADD COLUMN device_metadata_json TEXT;
ALTER TABLE sessions ADD COLUMN staff_id TEXT;
ALTER TABLE sessions ADD COLUMN staff_role TEXT;
CREATE INDEX IF NOT EXISTS idx_sessions_business_staff_active
  ON sessions (uid, staff_id, expires, last_seen DESC);
