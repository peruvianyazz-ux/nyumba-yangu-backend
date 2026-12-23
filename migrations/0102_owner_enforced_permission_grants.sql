-- Grants the owner role the permission keys whose enforcement has been implemented (additive only).
-- Without these rows the owner would be refused by the new checks, because the database owner role
-- predates those keys. INSERT OR IGNORE makes this safe to run on databases that already have them.
INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at) VALUES
  ('owner', 'settings.api_credentials', '2026-12-21T00:00:00Z'),
  ('owner', 'settings.subscription', '2026-12-21T00:00:00Z'),
  ('owner', 'till.variance_view', '2026-12-21T00:00:00Z'),
  ('owner', 'group.consolidation_manage', '2026-12-21T00:00:00Z');
