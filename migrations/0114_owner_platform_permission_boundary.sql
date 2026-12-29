-- Platform migration access belongs only to platform administrators.
-- Older role seeds granted migration status to tenant managers, accountants and auditors,
-- and migration write to tenant owners.
DELETE FROM role_permissions
WHERE role_id <> 'admin'
  AND permission_key IN ('migration.read', 'migration.write');
