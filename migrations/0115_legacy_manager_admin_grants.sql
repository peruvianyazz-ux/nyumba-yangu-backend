-- The legacy generic manager is not the approved HR or owner role.
-- Remove employee and branch administration from existing legacy manager assignments.
-- Owner-reviewed role reassignment remains the path to the new HR/operations roles.
DELETE FROM role_permissions
WHERE role_id = 'manager'
  AND permission_key IN ('staff.manage', 'branches.manage');
