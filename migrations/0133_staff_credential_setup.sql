-- 0133_staff_credential_setup.sql
-- Replace manager-issued passwords with short-lived, single-use staff setup codes.
CREATE TABLE IF NOT EXISTS staff_credential_invites (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_staff_credential_invites_lookup
  ON staff_credential_invites (business_id, staff_id, expires_at);
