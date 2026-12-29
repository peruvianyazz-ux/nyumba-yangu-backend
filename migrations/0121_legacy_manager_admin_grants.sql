-- The legacy generic manager is not the approved HR or owner role.
-- Remove employee administration from existing legacy manager assignments.
-- Keep branches.manage for legacy operational/profile workflows; structural branch creation
-- is separately restricted to owner/authorised HR at the organisation route.
-- Owner-reviewed role reassignment remains the path to the new HR/operations roles.
DELETE FROM role_permissions
WHERE role_id = 'manager'
  AND permission_key = 'staff.manage';

-- Preserve the manager's explicitly approved operational branch workflows.
-- Structural branch creation remains owner/authorised-HR-only at the route handler.
INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at)
SELECT 'manager', 'branches.manage', created_at FROM roles WHERE id = 'manager';
