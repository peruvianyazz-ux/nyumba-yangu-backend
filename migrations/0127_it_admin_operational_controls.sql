-- Dedicated, least-privilege IT Admin operations.
ALTER TABLE devices ADD COLUMN revoked_at TEXT;
CREATE INDEX IF NOT EXISTS idx_devices_biz_revoked_seen
  ON devices (business_id, revoked_at, last_seen DESC);

INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at) VALUES
  ('it_admin', 'devices.revoke', '2026-12-31T00:00:00Z'),
  ('it_admin', 'sync.diagnostics', '2026-12-31T00:00:00Z'),
  ('it_admin', 'security.monitor', '2026-12-31T00:00:00Z'),
  ('it_admin', 'integrations.health', '2026-12-31T00:00:00Z'),
  ('it_admin', 'people.credential_reset', '2026-12-31T00:00:00Z'),
  ('hr_manager', 'people.credential_reset', '2026-12-31T00:00:00Z'),
  ('owner', 'people.credential_reset', '2026-12-31T00:00:00Z'),
  ('owner', 'devices.revoke', '2026-12-31T00:00:00Z'),
  ('owner', 'sync.diagnostics', '2026-12-31T00:00:00Z'),
  ('owner', 'security.monitor', '2026-12-31T00:00:00Z'),
  ('owner', 'integrations.health', '2026-12-31T00:00:00Z');
