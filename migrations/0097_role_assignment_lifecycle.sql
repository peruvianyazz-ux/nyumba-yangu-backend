-- Role assignment lifecycle (additive only).
-- Existing rows keep working: status defaults to 'active', starts_at and expires_at default to NULL (no start limit, no expiry).
-- The legacy active column still denies on its own (active = 0), so rows that were switched off before this migration stay off.
-- Permission evaluation requires active = 1, status = 'active', starts_at not in the future and expires_at not in the past.
-- Expiry is evaluated at request time; no scheduled job is needed.

ALTER TABLE role_assignments ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'suspended', 'revoked'));
ALTER TABLE role_assignments ADD COLUMN starts_at TEXT;
ALTER TABLE role_assignments ADD COLUMN expires_at TEXT;
ALTER TABLE role_assignments ADD COLUMN status_changed_at TEXT;
ALTER TABLE role_assignments ADD COLUMN status_changed_by TEXT;

-- Append-only audit of every assignment write and status transition. Scoped by business_id.
CREATE TABLE IF NOT EXISTS role_assignment_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  subject_uid TEXT NOT NULL,
  role_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('created', 'updated', 'suspended', 'revoked', 'reactivated')),
  from_status TEXT,
  to_status TEXT NOT NULL,
  starts_at TEXT,
  expires_at TEXT,
  actor_uid TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_role_assignment_events_biz_assignment
  ON role_assignment_events (business_id, assignment_id, created_at);
