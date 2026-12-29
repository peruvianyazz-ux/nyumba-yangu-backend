-- Platform migration access belongs only to platform administrators.
-- Older role seeds granted migration status to tenant managers, accountants and auditors,
-- and migration write to tenant owners. Maze subscription billing is also not a business role.
DELETE FROM role_permissions
WHERE role_id <> 'admin'
  AND permission_key IN ('migration.read', 'migration.write');

DELETE FROM role_permissions
WHERE role_id = 'owner'
  AND permission_key = 'settings.subscription';
