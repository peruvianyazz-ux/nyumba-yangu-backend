-- 0023_org_hierarchy_and_rbac.sql
-- Adds multi-level organisation/entity/business/branch/warehouse/department/terminal
-- hierarchy, DB-backed RBAC (roles, role_permissions, role_assignments),
-- nullable legal_entity_id & branch_id columns on journal_entries and main sales tables,
-- and idempotent backfill for existing businesses and staff.

CREATE TABLE IF NOT EXISTS organisations (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS legal_entities (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  legal_name TEXT NOT NULL,
  kra_pin TEXT,
  registration_no TEXT,
  tax_regime TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_legal_entities_biz
  ON legal_entities (business_id, is_default DESC);

CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL UNIQUE,
  organisation_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  business_type TEXT,
  display_name TEXT NOT NULL,
  default_branch_id TEXT NOT NULL DEFAULT 'main',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_businesses_org
  ON businesses (organisation_id, id);

CREATE TABLE IF NOT EXISTS branches (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  county TEXT,
  town TEXT,
  address TEXT,
  phone TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_branches_biz_active
  ON branches (business_id, active, is_default DESC);

CREATE TABLE IF NOT EXISTS warehouses (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_warehouses_biz_branch
  ON warehouses (business_id, branch_id, active);

CREATE TABLE IF NOT EXISTS departments (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_departments_biz_branch
  ON departments (business_id, branch_id, active);

CREATE TABLE IF NOT EXISTS terminals (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  department_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  device_id TEXT,
  etims_scu_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_terminals_biz_branch
  ON terminals (business_id, branch_id, active);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  business_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_roles_biz
  ON roles (business_id, code);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL,
  permission_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE IF NOT EXISTS role_assignments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  subject_uid TEXT NOT NULL,
  subject_type TEXT NOT NULL DEFAULT 'user'
    CHECK (subject_type IN ('user', 'staff')),
  staff_id TEXT,
  role_id TEXT NOT NULL,
  scope_type TEXT NOT NULL
    CHECK (scope_type IN ('organisation', 'entity', 'business', 'branch')),
  scope_id TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, subject_uid, role_id, scope_type, scope_id)
);

CREATE INDEX IF NOT EXISTS idx_role_assignments_biz_subject
  ON role_assignments (business_id, subject_uid, active);

CREATE INDEX IF NOT EXISTS idx_role_assignments_biz_scope
  ON role_assignments (business_id, scope_type, scope_id, active);

-- Nullable legal_entity_id and branch_id additions on journal_entries and main sales tables
ALTER TABLE journal_entries ADD COLUMN legal_entity_id TEXT;
ALTER TABLE journal_entries ADD COLUMN branch_id TEXT;

ALTER TABLE vendor_sales ADD COLUMN legal_entity_id TEXT;
ALTER TABLE vendor_sale_lines ADD COLUMN legal_entity_id TEXT;
ALTER TABLE pos_receipt_batches ADD COLUMN legal_entity_id TEXT;
ALTER TABLE daily_branch_summary ADD COLUMN legal_entity_id TEXT;

ALTER TABLE vendor_sale_uuids ADD COLUMN legal_entity_id TEXT;
ALTER TABLE vendor_sale_uuids ADD COLUMN branch_id TEXT;

ALTER TABLE sales_external_refs ADD COLUMN legal_entity_id TEXT;
ALTER TABLE sales_external_refs ADD COLUMN branch_id TEXT;

ALTER TABLE marketplace_orders ADD COLUMN legal_entity_id TEXT;
ALTER TABLE marketplace_orders ADD COLUMN branch_id TEXT;

ALTER TABLE register_shifts ADD COLUMN legal_entity_id TEXT;
ALTER TABLE register_shifts ADD COLUMN branch_id TEXT;

ALTER TABLE etims_queue ADD COLUMN legal_entity_id TEXT;
ALTER TABLE etims_queue ADD COLUMN branch_id TEXT;

CREATE INDEX IF NOT EXISTS idx_journal_entries_biz_entity_branch
  ON journal_entries (business_id, legal_entity_id, branch_id, entry_date DESC);

CREATE INDEX IF NOT EXISTS idx_vendor_sales_biz_entity_branch
  ON vendor_sales (business_id, legal_entity_id, branch_id, sale_date DESC);

CREATE INDEX IF NOT EXISTS idx_vendor_sale_lines_biz_entity_branch
  ON vendor_sale_lines (business_id, legal_entity_id, branch_id);

-- Canonical RBAC roles
INSERT OR IGNORE INTO roles (id, business_id, code, name, description, is_system, created_at) VALUES
  ('owner', NULL, 'owner', 'Business Owner', 'Full access across owned organisation, entities, businesses, and branches.', 1, '2026-12-06T00:00:00Z'),
  ('admin', NULL, 'admin', 'Platform Admin', 'Full system and multi-tenant administrative privileges.', 1, '2026-12-06T00:00:00Z'),
  ('manager', NULL, 'manager', 'Branch Manager', 'Operational management including voids, discounts, approvals, ledger posting, and staff.', 1, '2026-12-06T00:00:00Z'),
  ('cashier', NULL, 'cashier', 'POS Cashier', 'Checkout sales, shift handling, and basic sync reads within assigned scope.', 1, '2026-12-06T00:00:00Z'),
  ('accountant', NULL, 'accountant', 'Accountant', 'Financial reporting, ledger posting, purchase approvals, and read-only sales audit.', 1, '2026-12-06T00:00:00Z'),
  ('auditor', NULL, 'auditor', 'Auditor', 'Read-only access to reports, sales, and ledger audit trails.', 1, '2026-12-06T00:00:00Z');

-- Canonical role_permissions
INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at) VALUES
  -- admin
  ('admin', 'sales.create', '2026-12-06T00:00:00Z'),
  ('admin', 'sales.read', '2026-12-06T00:00:00Z'),
  ('admin', 'sales.void', '2026-12-06T00:00:00Z'),
  ('admin', 'sales.discount', '2026-12-06T00:00:00Z'),
  ('admin', 'purchases.create', '2026-12-06T00:00:00Z'),
  ('admin', 'purchases.approve', '2026-12-06T00:00:00Z'),
  ('admin', 'inventory.adjust', '2026-12-06T00:00:00Z'),
  ('admin', 'ledger.post', '2026-12-06T00:00:00Z'),
  ('admin', 'reports.view', '2026-12-06T00:00:00Z'),
  ('admin', 'staff.manage', '2026-12-06T00:00:00Z'),
  ('admin', 'branches.manage', '2026-12-06T00:00:00Z'),
  ('admin', 'shifts.manage', '2026-12-06T00:00:00Z'),
  ('admin', 'sync.read', '2026-12-06T00:00:00Z'),
  ('admin', 'sync.write', '2026-12-06T00:00:00Z'),
  ('admin', 'migration.read', '2026-12-06T00:00:00Z'),
  ('admin', 'migration.write', '2026-12-06T00:00:00Z'),
  ('admin', 'admin.*', '2026-12-06T00:00:00Z'),
  ('admin', 'platform.*', '2026-12-06T00:00:00Z'),
  -- owner
  ('owner', 'sales.create', '2026-12-06T00:00:00Z'),
  ('owner', 'sales.read', '2026-12-06T00:00:00Z'),
  ('owner', 'sales.void', '2026-12-06T00:00:00Z'),
  ('owner', 'sales.discount', '2026-12-06T00:00:00Z'),
  ('owner', 'purchases.create', '2026-12-06T00:00:00Z'),
  ('owner', 'purchases.approve', '2026-12-06T00:00:00Z'),
  ('owner', 'inventory.adjust', '2026-12-06T00:00:00Z'),
  ('owner', 'ledger.post', '2026-12-06T00:00:00Z'),
  ('owner', 'reports.view', '2026-12-06T00:00:00Z'),
  ('owner', 'staff.manage', '2026-12-06T00:00:00Z'),
  ('owner', 'branches.manage', '2026-12-06T00:00:00Z'),
  ('owner', 'shifts.manage', '2026-12-06T00:00:00Z'),
  ('owner', 'sync.read', '2026-12-06T00:00:00Z'),
  ('owner', 'sync.write', '2026-12-06T00:00:00Z'),
  ('owner', 'migration.read', '2026-12-06T00:00:00Z'),
  ('owner', 'migration.write', '2026-12-06T00:00:00Z'),
  -- manager
  ('manager', 'sales.create', '2026-12-06T00:00:00Z'),
  ('manager', 'sales.read', '2026-12-06T00:00:00Z'),
  ('manager', 'sales.void', '2026-12-06T00:00:00Z'),
  ('manager', 'sales.discount', '2026-12-06T00:00:00Z'),
  ('manager', 'purchases.create', '2026-12-06T00:00:00Z'),
  ('manager', 'purchases.approve', '2026-12-06T00:00:00Z'),
  ('manager', 'inventory.adjust', '2026-12-06T00:00:00Z'),
  ('manager', 'ledger.post', '2026-12-06T00:00:00Z'),
  ('manager', 'reports.view', '2026-12-06T00:00:00Z'),
  ('manager', 'staff.manage', '2026-12-06T00:00:00Z'),
  ('manager', 'branches.manage', '2026-12-06T00:00:00Z'),
  ('manager', 'shifts.manage', '2026-12-06T00:00:00Z'),
  ('manager', 'sync.read', '2026-12-06T00:00:00Z'),
  ('manager', 'sync.write', '2026-12-06T00:00:00Z'),
  ('manager', 'migration.read', '2026-12-06T00:00:00Z'),
  -- cashier
  ('cashier', 'sales.create', '2026-12-06T00:00:00Z'),
  ('cashier', 'sales.read', '2026-12-06T00:00:00Z'),
  ('cashier', 'shifts.manage', '2026-12-06T00:00:00Z'),
  ('cashier', 'sync.read', '2026-12-06T00:00:00Z'),
  ('cashier', 'sync.write', '2026-12-06T00:00:00Z'),
  -- accountant
  ('accountant', 'sales.read', '2026-12-06T00:00:00Z'),
  ('accountant', 'purchases.approve', '2026-12-06T00:00:00Z'),
  ('accountant', 'ledger.post', '2026-12-06T00:00:00Z'),
  ('accountant', 'reports.view', '2026-12-06T00:00:00Z'),
  ('accountant', 'sync.read', '2026-12-06T00:00:00Z'),
  ('accountant', 'migration.read', '2026-12-06T00:00:00Z'),
  -- auditor
  ('auditor', 'sales.read', '2026-12-06T00:00:00Z'),
  ('auditor', 'reports.view', '2026-12-06T00:00:00Z'),
  ('auditor', 'sync.read', '2026-12-06T00:00:00Z'),
  ('auditor', 'migration.read', '2026-12-06T00:00:00Z');

-- Backfill one default organisation per business user
INSERT OR IGNORE INTO organisations (id, owner_uid, name, status, created_at, updated_at)
SELECT
  'org_' || u.uid,
  u.uid,
  COALESCE(
    CASE
      WHEN json_valid(u.vendor_profile) = 1
      THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.shop_name') AS TEXT)), '')
      ELSE NULL
    END,
    u.username
  ),
  'ACTIVE',
  COALESCE(NULLIF(u.created, ''), '2026-12-06T00:00:00Z'),
  '2026-12-06T00:00:00Z'
FROM users u
WHERE u.role = 'vendor' OR u.admin = 1 OR EXISTS (
  SELECT 1 FROM vendor_states vs WHERE vs.uid = u.uid
);

-- Backfill one default legal entity per business (marked NEEDS_VERIFICATION; never invent PINs)
INSERT OR IGNORE INTO legal_entities (
  id, organisation_id, business_id, legal_name, kra_pin, registration_no, tax_regime,
  verification_status, is_default, created_at, updated_at
)
SELECT
  'ent_' || u.uid,
  'org_' || u.uid,
  u.uid,
  COALESCE(
    CASE
      WHEN json_valid(u.vendor_profile) = 1
      THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.shop_name') AS TEXT)), '')
      ELSE NULL
    END,
    u.username
  ),
  NULL,
  NULL,
  CASE
    WHEN json_valid(u.vendor_profile) = 1
    THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.tax_regime') AS TEXT)), '')
    ELSE NULL
  END,
  'NEEDS_VERIFICATION',
  1,
  COALESCE(NULLIF(u.created, ''), '2026-12-06T00:00:00Z'),
  '2026-12-06T00:00:00Z'
FROM users u
WHERE u.role = 'vendor' OR u.admin = 1 OR EXISTS (
  SELECT 1 FROM vendor_states vs WHERE vs.uid = u.uid
);

-- Backfill businesses mapped 1:1 to owner_uid
INSERT OR IGNORE INTO businesses (
  id, owner_uid, organisation_id, legal_entity_id, business_type,
  display_name, default_branch_id, status, created_at, updated_at
)
SELECT
  u.uid,
  u.uid,
  'org_' || u.uid,
  'ent_' || u.uid,
  CASE
    WHEN json_valid(u.vendor_profile) = 1
    THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.business_type') AS TEXT)), '')
    ELSE NULL
  END,
  COALESCE(
    CASE
      WHEN json_valid(u.vendor_profile) = 1
      THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.shop_name') AS TEXT)), '')
      ELSE NULL
    END,
    u.username
  ),
  'main',
  'ACTIVE',
  COALESCE(NULLIF(u.created, ''), '2026-12-06T00:00:00Z'),
  '2026-12-06T00:00:00Z'
FROM users u
WHERE u.role = 'vendor' OR u.admin = 1 OR EXISTS (
  SELECT 1 FROM vendor_states vs WHERE vs.uid = u.uid
);

-- Backfill one default branch per business
INSERT OR IGNORE INTO branches (
  business_id, id, legal_entity_id, code, name, county, town, address, phone,
  is_default, active, created_at, updated_at
)
SELECT
  b.id,
  'main',
  b.legal_entity_id,
  'MAIN',
  b.display_name || ' — Main Branch',
  CASE
    WHEN json_valid(u.vendor_profile) = 1
    THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.county') AS TEXT)), '')
    ELSE NULL
  END,
  CASE
    WHEN json_valid(u.vendor_profile) = 1
    THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.town') AS TEXT)), '')
    ELSE NULL
  END,
  CASE
    WHEN json_valid(u.vendor_profile) = 1
    THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.exact_location') AS TEXT)), '')
    ELSE NULL
  END,
  CASE
    WHEN json_valid(u.vendor_profile) = 1
    THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.contact_info') AS TEXT)), '')
    ELSE NULL
  END,
  1,
  1,
  b.created_at,
  b.updated_at
FROM businesses b
JOIN users u ON u.uid = b.owner_uid;

-- Backfill default warehouse, department, and terminal per business
INSERT OR IGNORE INTO warehouses (
  business_id, id, branch_id, code, name, is_default, active, created_at, updated_at
)
SELECT
  b.id, 'default', 'main', 'WH-MAIN', 'Main Warehouse', 1, 1, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO departments (
  business_id, id, branch_id, code, name, active, created_at, updated_at
)
SELECT
  b.id, 'general', 'main', 'GEN', 'General Counter', 1, b.created_at, b.updated_at
FROM businesses b;

INSERT OR IGNORE INTO terminals (
  business_id, id, branch_id, department_id, code, name, device_id,
  etims_scu_id, verification_status, active, created_at, updated_at
)
SELECT
  b.id, 'till_main', 'main', 'general', 'TILL-01', 'Main Till', NULL,
  NULL, 'NEEDS_VERIFICATION', 1, b.created_at, b.updated_at
FROM businesses b;

-- Backfill owner/admin role_assignments
INSERT OR IGNORE INTO role_assignments (
  id, business_id, subject_uid, subject_type, staff_id, role_id,
  scope_type, scope_id, active, created_by, created_at, updated_at
)
SELECT
  'ra_owner_' || b.id,
  b.id,
  b.owner_uid,
  'user',
  NULL,
  CASE WHEN u.admin = 1 THEN 'admin' ELSE 'owner' END,
  'business',
  b.id,
  1,
  b.owner_uid,
  b.created_at,
  b.updated_at
FROM businesses b
JOIN users u ON u.uid = b.owner_uid;

-- Backfill existing shop_staff role_assignments
INSERT OR IGNORE INTO role_assignments (
  id, business_id, subject_uid, subject_type, staff_id, role_id,
  scope_type, scope_id, active, created_by, created_at, updated_at
)
SELECT
  'ra_staff_' || s.id,
  s.shop_uid,
  s.id,
  'staff',
  s.id,
  CASE
    WHEN LOWER(s.role) IN ('owner', 'manager', 'cashier', 'accountant', 'auditor')
    THEN LOWER(s.role)
    ELSE 'cashier'
  END,
  'business',
  s.shop_uid,
  s.active,
  s.shop_uid,
  COALESCE(NULLIF(s.created, ''), '2026-12-06T00:00:00Z'),
  '2026-12-06T00:00:00Z'
FROM shop_staff s;

-- Backfill legal_entity_id and branch_id on journal_entries and main sales tables
UPDATE journal_entries
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || business_id),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL OR branch_id IS NULL;

UPDATE vendor_sales
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || business_id),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL;

UPDATE vendor_sale_lines
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || business_id),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL;

UPDATE pos_receipt_batches
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || uid),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL;

UPDATE daily_branch_summary
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || uid),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL;

UPDATE vendor_sale_uuids
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || owner_uid),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL OR branch_id IS NULL;

UPDATE sales_external_refs
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || tenant_id),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL OR branch_id IS NULL;

UPDATE marketplace_orders
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || business_id),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL OR branch_id IS NULL;

UPDATE register_shifts
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || tenant_id),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL OR branch_id IS NULL;

UPDATE etims_queue
SET
  legal_entity_id = COALESCE(legal_entity_id, 'ent_' || uid),
  branch_id = COALESCE(NULLIF(branch_id, ''), 'main')
WHERE legal_entity_id IS NULL OR branch_id IS NULL;
