-- 0024_audit_approvals_rules.sql
-- Adds append-only SHA-256 hash-chained audit_events, maker-checker approvals,
-- effective-dated business_rules, supplier_invoices, and business_expenses.
-- All money columns are stored as integer minor units (*_minor).
-- Regulatory / threshold seed rows are marked NEEDS_VERIFICATION.

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  actor_role TEXT,
  payload_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_audit_events_biz_seq
  ON audit_events (business_id, seq ASC);

CREATE INDEX IF NOT EXISTS idx_audit_events_biz_created
  ON audit_events (business_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_update
  BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_delete
  BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events is append-only');
END;

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  rule_id TEXT,
  summary TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  requested_by_uid TEXT NOT NULL,
  requested_by_name TEXT,
  required_approvals INTEGER NOT NULL DEFAULT 1 CHECK (required_approvals >= 1),
  approvals_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decided_by_uid TEXT,
  decided_at TEXT,
  decision_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_approvals_biz_status
  ON approvals (business_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_approvals_biz_entity
  ON approvals (business_id, entity_type, entity_id);

CREATE TABLE IF NOT EXISTS business_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  flow TEXT NOT NULL,
  name TEXT NOT NULL,
  metric TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('gt', 'gte', 'lt', 'lte', 'eq', 'neq')),
  threshold INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('require_approval', 'block', 'flag')),
  required_approvals INTEGER NOT NULL DEFAULT 1 CHECK (required_approvals >= 1),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_business_rules_biz_flow
  ON business_rules (business_id, flow, active, effective_from DESC);

CREATE TABLE IF NOT EXISTS supplier_invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  po_id TEXT,
  invoice_no TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  supplier_kra_pin TEXT,
  invoice_date TEXT NOT NULL,
  due_date TEXT,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  approval_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (approval_status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
  approval_id TEXT,
  payment_status TEXT NOT NULL DEFAULT 'UNPAID'
    CHECK (payment_status IN ('UNPAID', 'PAID')),
  paid_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT,
  payment_reference TEXT,
  paid_at TEXT,
  journal_id TEXT,
  created_by_uid TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supplier_invoices_biz
  ON supplier_invoices (business_id, approval_status, payment_status, created_at DESC);

CREATE TABLE IF NOT EXISTS business_expenses (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  expense_date TEXT NOT NULL,
  category_code TEXT NOT NULL DEFAULT '5230',
  title TEXT NOT NULL,
  payee_name TEXT,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'D',
  approval_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (approval_status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
  approval_id TEXT,
  submitted_by_uid TEXT NOT NULL,
  approved_by_uid TEXT,
  journal_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_business_expenses_biz
  ON business_expenses (business_id, approval_status, expense_date DESC);

-- Editable example rules seeded per business (marked NEEDS_VERIFICATION).
INSERT OR IGNORE INTO business_rules (
  id, business_id, branch_id, flow, name, metric, op, threshold, action,
  required_approvals, effective_from, effective_to, verification_status, active,
  note, created_by, created_at, updated_at
)
SELECT
  'rule_disc_' || b.id, b.id, '*', 'pos_discount',
  'POS discount above threshold requires approval',
  'discount_pct_bps', 'gt', 1500, 'require_approval',
  1, '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Editable example: discount above 15% (1500 bps)', b.owner_uid, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO business_rules (
  id, business_id, branch_id, flow, name, metric, op, threshold, action,
  required_approvals, effective_from, effective_to, verification_status, active,
  note, created_by, created_at, updated_at
)
SELECT
  'rule_sale_' || b.id, b.id, '*', 'pos_sale',
  'High-value POS sale flagged for review',
  'sale_total_minor', 'gt', 10000000, 'flag',
  1, '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Editable example: sale above KES 100,000 (10000000 minor)', b.owner_uid, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO business_rules (
  id, business_id, branch_id, flow, name, metric, op, threshold, action,
  required_approvals, effective_from, effective_to, verification_status, active,
  note, created_by, created_at, updated_at
)
SELECT
  'rule_po2_' || b.id, b.id, '*', 'purchase_order',
  'Large purchase order requires two approvers',
  'po_total_minor', 'gt', 5000000, 'require_approval',
  2, '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Editable example: purchase above KES 50,000 (5000000 minor) needs 2 approvers', b.owner_uid, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO business_rules (
  id, business_id, branch_id, flow, name, metric, op, threshold, action,
  required_approvals, effective_from, effective_to, verification_status, active,
  note, created_by, created_at, updated_at
)
SELECT
  'rule_stk_' || b.id, b.id, '*', 'stock_adjustment',
  'Stock adjustment above threshold requires approval',
  'stock_adjust_abs_units', 'gt', 50, 'require_approval',
  1, '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Editable example: stock variance above 50 units', b.owner_uid, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO business_rules (
  id, business_id, branch_id, flow, name, metric, op, threshold, action,
  required_approvals, effective_from, effective_to, verification_status, active,
  note, created_by, created_at, updated_at
)
SELECT
  'rule_supinv_' || b.id, b.id, '*', 'supplier_invoice_payment',
  'Supplier invoice unpayable until approved',
  'supplier_invoice_unapproved', 'eq', 1, 'block',
  1, '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Editable example: block payment when invoice approval_status != APPROVED', b.owner_uid, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'
FROM businesses b;

INSERT OR IGNORE INTO business_rules (
  id, business_id, branch_id, flow, name, metric, op, threshold, action,
  required_approvals, effective_from, effective_to, verification_status, active,
  note, created_by, created_at, updated_at
)
SELECT
  'rule_exp_' || b.id, b.id, '*', 'expense',
  'Block self-approved expenses',
  'expense_self_approval', 'eq', 1, 'block',
  1, '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Editable example: submitter cannot approve own expense', b.owner_uid, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'
FROM businesses b;
