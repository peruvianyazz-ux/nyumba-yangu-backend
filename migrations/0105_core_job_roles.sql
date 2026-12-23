-- Makes every core job role and HR Manager assignable, with only the approved keys enforced today.
-- Additive and safe to re-run; an older Worker ignores these rows.
INSERT OR IGNORE INTO roles (id, business_id, code, name, description, is_system, created_at) VALUES
  ('hr_manager', NULL, 'hr_manager', 'HR Director / Manager', 'Core job role', 1, '2026-12-23T00:00:00Z'),
  ('it_admin', NULL, 'it_admin', 'IT & Systems Administrator', 'Core job role', 1, '2026-12-23T00:00:00Z'),
  ('procurement', NULL, 'procurement', 'Procurement Officer', 'Core job role', 1, '2026-12-23T00:00:00Z'),
  ('stock_controller', NULL, 'stock_controller', 'Stock / Inventory Controller', 'Core job role', 1, '2026-12-23T00:00:00Z'),
  ('operations_manager', NULL, 'operations_manager', 'Operations Manager', 'Core job role', 1, '2026-12-23T00:00:00Z'),
  ('branch_manager', NULL, 'branch_manager', 'Branch / Site Manager', 'Core job role', 1, '2026-12-23T00:00:00Z'),
  ('supervisor', NULL, 'supervisor', 'Supervisor / Team Lead', 'Core job role', 1, '2026-12-23T00:00:00Z'),
  ('sales_attendant', NULL, 'sales_attendant', 'Sales Attendant / Frontline Associate', 'Core job role', 1, '2026-12-23T00:00:00Z'),
  ('customer_service', NULL, 'customer_service', 'Customer Service Officer', 'Core job role', 1, '2026-12-23T00:00:00Z');

INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at) VALUES
  ('hr_manager', 'staff.manage', '2026-12-23T00:00:00Z'),
  ('it_admin', 'sync.read', '2026-12-23T00:00:00Z'),
  ('it_admin', 'sync.write', '2026-12-23T00:00:00Z'),
  ('operations_manager', 'reports.view', '2026-12-23T00:00:00Z'),
  ('operations_manager', 'purchases.approve', '2026-12-23T00:00:00Z'),
  ('branch_manager', 'reports.view', '2026-12-23T00:00:00Z'),
  ('branch_manager', 'sales.read', '2026-12-23T00:00:00Z'),
  ('branch_manager', 'shifts.manage', '2026-12-23T00:00:00Z'),
  ('supervisor', 'shifts.manage', '2026-12-23T00:00:00Z'),
  ('sales_attendant', 'sales.read', '2026-12-23T00:00:00Z'),
  ('customer_service', 'sales.read', '2026-12-23T00:00:00Z');
