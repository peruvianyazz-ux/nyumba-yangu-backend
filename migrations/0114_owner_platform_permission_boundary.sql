-- Business owners must not receive platform migration or Maze billing authority.
-- Older role seeds and migration 0102 granted these keys to the tenant owner.
DELETE FROM role_permissions
WHERE role_id = 'owner'
  AND permission_key IN ('migration.read', 'migration.write', 'settings.subscription');
