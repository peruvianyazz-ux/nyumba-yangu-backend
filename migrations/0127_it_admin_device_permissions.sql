-- IT Admin is a technical support role, not a general business sync operator.
DELETE FROM role_permissions WHERE role_id = 'it_admin' AND permission_key IN ('sync.read', 'sync.write');

INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at) VALUES
  ('it_admin', 'devices.read', '2026-12-31T00:00:00Z'),
  ('it_admin', 'devices.register', '2026-12-31T00:00:00Z'),
  ('owner', 'devices.read', '2026-12-31T00:00:00Z'),
  ('owner', 'devices.register', '2026-12-31T00:00:00Z'),
  ('manager', 'devices.read', '2026-12-31T00:00:00Z'),
  ('manager', 'devices.register', '2026-12-31T00:00:00Z'),
  ('cashier', 'devices.register', '2026-12-31T00:00:00Z'),
  ('accountant', 'devices.read', '2026-12-31T00:00:00Z'),
  ('auditor', 'devices.read', '2026-12-31T00:00:00Z');
