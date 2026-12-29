-- Platform migration access belongs only to platform administrators.
-- Older role seeds granted migration status to tenant managers, accountants and auditors,
-- and migration write to tenant owners.
DELETE FROM role_permissions
WHERE role_id <> 'admin'
  AND permission_key IN ('migration.read', 'migration.write');

-- The legacy generic manager is not the approved HR or owner role.
-- Remove employee and branch administration from existing legacy manager assignments.
DELETE FROM role_permissions
WHERE role_id = 'manager'
  AND permission_key IN ('staff.manage', 'branches.manage');
