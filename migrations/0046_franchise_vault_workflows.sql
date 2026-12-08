-- 0046_franchise_vault_workflows.sql
-- Adds:
--   1. Franchise Management (networks, franchisees, effective-dated royalty & fee schedules,
--      royalty invoices & lines, franchise COA accounts).
--   2. Document & Contract Vault with Expiry Reminders built on the `documents` table.
--   3. Table-driven Generic Workflow Engine (definitions, steps, instances, events)
--      integrated with the Prompt 8 `approvals` inbox including multi-day escalation.
-- All money columns are integer minor units (*_minor).
-- Regulatory/commercial defaults in seeded rows are 0 bps / placeholder and marked NEEDS_VERIFICATION.

-- ============================================================================
-- 1. FRANCHISE COA ACCOUNTS (idempotent)
-- ============================================================================
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1130', 'Franchise Royalties & Fees Receivable', 'ASSET', 'DEBIT', 'DEBIT',
  '1100', 3, 'franchise_receivable', 'core', '["core","franchise","receivable"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2160', 'Franchise Royalties & Fees Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2000', 3, 'franchise_payable', 'core', '["core","franchise","payable"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4035', 'Franchise Royalty & Fee Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4000', 3, 'franchise_revenue', 'core', '["core","franchise","revenue"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5239', 'Franchise Royalty & Brand Fund Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5205', 3, 'franchise_expense', 'core', '["core","franchise","expense"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- ============================================================================
-- 2. FRANCHISE MANAGEMENT TABLES
-- ============================================================================
CREATE TABLE IF NOT EXISTS franchise_networks (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  network_code TEXT NOT NULL,
  name TEXT NOT NULL,
  brand_name TEXT,
  base_currency TEXT NOT NULL DEFAULT 'KES',
  default_billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY'
    CHECK (default_billing_cycle IN ('WEEKLY', 'MONTHLY', 'QUARTERLY')),
  settlement_terms_days INTEGER NOT NULL DEFAULT 14,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'PAUSED', 'ARCHIVED')),
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, network_code)
);

CREATE INDEX IF NOT EXISTS idx_franchise_networks_biz
  ON franchise_networks (business_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS franchisees (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  network_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  franchisee_code TEXT NOT NULL,
  franchisee_name TEXT NOT NULL,
  franchisee_business_id TEXT,
  territory TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  contact_email TEXT,
  kra_pin TEXT,
  contract_document_id TEXT,
  opening_date TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ONBOARDING', 'ACTIVE', 'SUSPENDED', 'TERMINATED')),
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, franchisee_code)
);

CREATE INDEX IF NOT EXISTS idx_franchisees_biz_status
  ON franchisees (business_id, status, network_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_franchisees_linked_biz
  ON franchisees (franchisee_business_id);

CREATE TABLE IF NOT EXISTS franchise_fee_schedules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  network_id TEXT NOT NULL,
  franchisee_id TEXT,
  schedule_code TEXT NOT NULL,
  name TEXT NOT NULL,
  fee_type TEXT NOT NULL
    CHECK (fee_type IN (
      'ROYALTY_PCT_REVENUE',
      'MARKETING_FUND_PCT',
      'FIXED_MONTHLY_FEE',
      'INITIAL_FRANCHISE_FEE',
      'TECH_FEE'
    )),
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  fixed_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (fixed_amount_minor >= 0),
  min_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (min_fee_minor >= 0),
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY'
    CHECK (billing_cycle IN ('WEEKLY', 'MONTHLY', 'QUARTERLY', 'ONE_TIME')),
  revenue_account_code TEXT NOT NULL DEFAULT '4035',
  receivable_account_code TEXT NOT NULL DEFAULT '1130',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, schedule_code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_franchise_fee_schedules_lookup
  ON franchise_fee_schedules (business_id, network_id, active, effective_from DESC);

CREATE TABLE IF NOT EXISTS franchise_royalty_invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  network_id TEXT NOT NULL,
  franchisee_id TEXT NOT NULL,
  invoice_no TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  due_date TEXT,
  reported_sales_minor INTEGER NOT NULL DEFAULT 0 CHECK (reported_sales_minor >= 0),
  subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0),
  tax_rule_id TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ISSUED', 'PARTIAL', 'PAID', 'VOID')),
  approval_id TEXT,
  workflow_instance_id TEXT,
  issue_journal_id TEXT,
  payment_journal_id TEXT,
  payment_method TEXT,
  payment_reference TEXT,
  paid_at TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, invoice_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_franchise_invoices_biz_period
  ON franchise_royalty_invoices (business_id, period_ym DESC, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_franchise_invoices_franchisee
  ON franchise_royalty_invoices (business_id, franchisee_id, period_ym DESC);

CREATE TABLE IF NOT EXISTS franchise_royalty_invoice_lines (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  schedule_id TEXT,
  fee_type TEXT NOT NULL,
  description TEXT NOT NULL,
  basis_minor INTEGER NOT NULL DEFAULT 0,
  rate_bps INTEGER NOT NULL DEFAULT 0,
  fixed_amount_minor INTEGER NOT NULL DEFAULT 0,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  revenue_account_code TEXT NOT NULL DEFAULT '4035',
  rule_verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (rule_verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_franchise_invoice_lines_inv
  ON franchise_royalty_invoice_lines (business_id, invoice_id);

-- ============================================================================
-- 3. DOCUMENT & CONTRACT VAULT WITH EXPIRY REMINDERS (BUILT ON `documents`)
-- ============================================================================
ALTER TABLE documents ADD COLUMN vault_category TEXT;
ALTER TABLE documents ADD COLUMN title TEXT;
ALTER TABLE documents ADD COLUMN counterparty_name TEXT;
ALTER TABLE documents ADD COLUMN contract_ref TEXT;
ALTER TABLE documents ADD COLUMN effective_date TEXT;
ALTER TABLE documents ADD COLUMN expiry_date TEXT;
ALTER TABLE documents ADD COLUMN reminder_days_before INTEGER NOT NULL DEFAULT 30;
ALTER TABLE documents ADD COLUMN vault_status TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE documents ADD COLUMN owner_uid TEXT;
ALTER TABLE documents ADD COLUMN notes TEXT;
ALTER TABLE documents ADD COLUMN last_reminded_at TEXT;
ALTER TABLE documents ADD COLUMN archived_at TEXT;

CREATE INDEX IF NOT EXISTS idx_documents_vault_expiry
  ON documents (business_id, expiry_date, vault_status);

CREATE INDEX IF NOT EXISTS idx_documents_vault_cat
  ON documents (business_id, vault_category, created_at DESC);

CREATE TABLE IF NOT EXISTS document_expiry_reminders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  document_id TEXT NOT NULL,
  remind_on_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  days_remaining INTEGER NOT NULL DEFAULT 0,
  channel TEXT NOT NULL DEFAULT 'INBOX'
    CHECK (channel IN ('INBOX', 'EMAIL', 'SMS', 'ALL')),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'SENT', 'ACKNOWLEDGED', 'DISMISSED')),
  message TEXT NOT NULL,
  acknowledged_by TEXT,
  acknowledged_at TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, document_id, remind_on_date)
);

CREATE INDEX IF NOT EXISTS idx_doc_expiry_reminders_biz
  ON document_expiry_reminders (business_id, status, remind_on_date ASC);

-- ============================================================================
-- 4. GENERIC TABLE-DRIVEN WORKFLOW ENGINE + PROMPT 8 APPROVALS INBOX LINK
-- ============================================================================
ALTER TABLE approvals ADD COLUMN workflow_instance_id TEXT;
ALTER TABLE approvals ADD COLUMN workflow_step_no INTEGER;
ALTER TABLE approvals ADD COLUMN assigned_role TEXT;
ALTER TABLE approvals ADD COLUMN assigned_uid TEXT;
ALTER TABLE approvals ADD COLUMN escalation_due_at TEXT;
ALTER TABLE approvals ADD COLUMN escalated_at TEXT;
ALTER TABLE approvals ADD COLUMN escalation_level INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_approvals_workflow_instance
  ON approvals (business_id, workflow_instance_id, workflow_step_no);

CREATE INDEX IF NOT EXISTS idx_approvals_escalation_due
  ON approvals (status, escalation_due_at);

CREATE TABLE IF NOT EXISTS workflow_definitions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  workflow_code TEXT NOT NULL,
  name TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  action_type TEXT NOT NULL,
  description TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT NOT NULL,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, workflow_code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_workflow_defs_lookup
  ON workflow_definitions (business_id, entity_type, action_type, active, effective_from DESC);

CREATE TABLE IF NOT EXISTS workflow_steps (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  step_no INTEGER NOT NULL CHECK (step_no >= 1),
  step_name TEXT NOT NULL,
  approver_type TEXT NOT NULL DEFAULT 'ROLE'
    CHECK (approver_type IN ('ROLE', 'USER', 'ANY_CHECKER')),
  approver_role TEXT,
  approver_uid TEXT,
  required_approvals INTEGER NOT NULL DEFAULT 1 CHECK (required_approvals >= 1),
  escalate_after_days INTEGER NOT NULL DEFAULT 3 CHECK (escalate_after_days >= 0),
  escalate_to_role TEXT,
  escalate_to_uid TEXT,
  notify_on_escalate INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_escalate IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workflow_id, step_no)
);

CREATE INDEX IF NOT EXISTS idx_workflow_steps_wf
  ON workflow_steps (business_id, workflow_id, step_no ASC);

CREATE TABLE IF NOT EXISTS workflow_instances (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  workflow_id TEXT NOT NULL,
  workflow_code TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  current_step_no INTEGER NOT NULL DEFAULT 1,
  total_steps INTEGER NOT NULL DEFAULT 1,
  current_approval_id TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  requested_by_uid TEXT NOT NULL,
  requested_by_name TEXT,
  step_started_at TEXT NOT NULL,
  escalation_due_at TEXT,
  escalated_count INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_workflow_instances_biz_status
  ON workflow_instances (business_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workflow_instances_due
  ON workflow_instances (status, escalation_due_at ASC);

CREATE TABLE IF NOT EXISTS workflow_step_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  step_no INTEGER NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('STARTED', 'STEP_APPROVED', 'STEP_REJECTED', 'STEP_ADVANCED', 'ESCALATED', 'COMPLETED', 'CANCELLED')),
  approval_id TEXT,
  actor_uid TEXT NOT NULL,
  actor_role TEXT,
  assigned_to_role TEXT,
  assigned_to_uid TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workflow_events_instance
  ON workflow_step_events (business_id, instance_id, created_at ASC);

-- ============================================================================
-- 5. SEED EDITABLE EXAMPLE WORKFLOWS & FRANCHISE SCHEDULES (NEEDS_VERIFICATION)
-- ============================================================================
INSERT OR IGNORE INTO workflow_definitions (
  id, business_id, branch_id, workflow_code, name, entity_type, action_type,
  description, effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
)
SELECT
  'wf_frinv_' || b.id, b.id, '*', 'FRANCHISE_INVOICE_RELEASE',
  'Franchise Royalty Invoice Release (2-Step)', 'franchise_royalty_invoice', 'FRANCHISE_INVOICE_ISSUE',
  'Editable table-driven workflow: Accountant review then Owner release with multi-day escalation.',
  '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'migration:0046', '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO workflow_steps (
  id, workflow_id, business_id, step_no, step_name, approver_type, approver_role,
  required_approvals, escalate_after_days, escalate_to_role, notify_on_escalate, created_at, updated_at
)
SELECT
  'wfs_frinv_1_' || b.id, 'wf_frinv_' || b.id, b.id, 1,
  'Finance Review (Royalty Calculation)', 'ROLE', 'accountant',
  1, 3, 'manager', 1, '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO workflow_steps (
  id, workflow_id, business_id, step_no, step_name, approver_type, approver_role,
  required_approvals, escalate_after_days, escalate_to_role, notify_on_escalate, created_at, updated_at
)
SELECT
  'wfs_frinv_2_' || b.id, 'wf_frinv_' || b.id, b.id, 2,
  'Franchisor Executive Sign-Off', 'ROLE', 'owner',
  1, 5, 'admin', 1, '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO workflow_definitions (
  id, business_id, branch_id, workflow_code, name, entity_type, action_type,
  description, effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
)
SELECT
  'wf_vault_' || b.id, b.id, '*', 'CONTRACT_RENEWAL_APPROVAL',
  'Contract & Lease Renewal Sign-Off', 'vault_document', 'CONTRACT_RENEWAL',
  'Editable table-driven workflow for contract renewals or compliance filings.',
  '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'migration:0046', '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO workflow_steps (
  id, workflow_id, business_id, step_no, step_name, approver_type, approver_role,
  required_approvals, escalate_after_days, escalate_to_role, notify_on_escalate, created_at, updated_at
)
SELECT
  'wfs_vault_1_' || b.id, 'wf_vault_' || b.id, b.id, 1,
  'Operations Manager Review', 'ROLE', 'manager',
  1, 2, 'owner', 1, '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z'
FROM businesses b;
