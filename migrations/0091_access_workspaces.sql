-- 0089: access, workspaces, ad edit windows, event promotion and tenant usage metering.
-- Additive only: CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS and ALTER TABLE ADD COLUMN.
-- No drops, no data rewrites. Owner approved this scope (docs/maze/ACCESS_PLAN.md section 5).

-- Business dashboard content that the business controls (public fields are listed explicitly).
CREATE TABLE IF NOT EXISTS business_profile_pages (
  business_id TEXT PRIMARY KEY,
  headline TEXT,
  tagline TEXT,
  about TEXT,
  theme_json TEXT NOT NULL DEFAULT '{}',
  sections_json TEXT NOT NULL DEFAULT '[]',
  public_fields_json TEXT NOT NULL DEFAULT '[]',
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Departments and reporting lines.
CREATE TABLE IF NOT EXISTS org_departments (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_department_id TEXT,
  reports_to_role TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, branch_id, code)
);
CREATE INDEX IF NOT EXISTS idx_org_departments_parent ON org_departments (business_id, parent_department_id);

-- Supervisor approvals so a manager does not need to visit each till.
CREATE TABLE IF NOT EXISTS approval_grants (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  action TEXT NOT NULL,
  terminal_id TEXT,
  requester_staff_id TEXT NOT NULL,
  approver_staff_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);
CREATE INDEX IF NOT EXISTS idx_approval_grants_open ON approval_grants (business_id, requester_staff_id, expires_at);

-- Professional licences (pharmacist, agrovet dispenser and others) with expiry.
CREATE TABLE IF NOT EXISTS professional_licences (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  licence_type TEXT NOT NULL,
  licence_number TEXT NOT NULL,
  issued_at TEXT,
  expires_at TEXT NOT NULL,
  verified_by TEXT,
  verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE (business_id, staff_id, licence_type, licence_number)
);
CREATE INDEX IF NOT EXISTS idx_professional_licences_staff ON professional_licences (business_id, staff_id, licence_type);

-- Extend existing role assignments instead of creating a second table.
ALTER TABLE role_assignments ADD COLUMN department_id TEXT;
ALTER TABLE role_assignments ADD COLUMN approval_limit_minor INTEGER;

-- Offboarding and role changes bump this so older staff tokens stop working.
ALTER TABLE shop_staff ADD COLUMN credentials_version INTEGER NOT NULL DEFAULT 1;

-- Ads: standard edit window, premium edit rights and history.
ALTER TABLE ad_campaigns ADD COLUMN published_at TEXT;
ALTER TABLE ad_campaigns ADD COLUMN standard_edit_deadline TEXT;
ALTER TABLE ad_campaigns ADD COLUMN ad_tier TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE ad_campaigns ADD COLUMN premium_edit_until TEXT;
ALTER TABLE ad_campaigns ADD COLUMN advertisement_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ad_campaigns ADD COLUMN last_edited_at TEXT;

CREATE TABLE IF NOT EXISTS ad_campaign_versions (
  business_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  edited_by TEXT,
  edited_at TEXT NOT NULL,
  PRIMARY KEY (business_id, campaign_id, version)
);

-- Events: paid promotion priority that ends at expiry.
ALTER TABLE events ADD COLUMN promotion_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE events ADD COLUMN promoted_until TEXT;
ALTER TABLE events ADD COLUMN promotion_entitlement_id TEXT;

-- One row per business per day to keep the write budget small.
CREATE TABLE IF NOT EXISTS tenant_usage_daily (
  business_id TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, day)
);
