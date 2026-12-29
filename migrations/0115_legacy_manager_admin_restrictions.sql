-- The legacy generic manager role is not the approved HR or owner role.
-- Keep operational legacy permissions for compatibility, but remove employee and branch administration.
DELETE FROM role_permissions
WHERE role_id = 'manager'
  AND permission_key IN ('staff.manage', 'branches.manage');
