-- 0043_procurement.sql
-- Procurement & Purchasing domain:
-- Purchase Requisitions (PR), Purchase Orders (PO) with effective-dated approval limits,
-- Goods Received Notes (GRN) with partial deliveries, Three-Way Matching (PO <-> GRN <-> Supplier Bill),
-- Supplier Evaluation Scores (delivery time, accuracy, price), Supplier Price History & Comparison,
-- and Reorder-Driven Draft POs (drafting strictly separated from human approval authority).
-- All ledger money columns are stored as integer minor units (*_minor).
-- All seeded rule / threshold / weight rows are marked NEEDS_VERIFICATION.

-- 1. Seed Goods Received Not Invoiced (GRNI) Liability Clearing COA account (2015)
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2015', 'Goods Received Not Invoiced (GRNI)', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2005', 3, 'accrual', 'core', '["core","procurement","grni"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-dated Procurement Rules (approval limits, 3-way tolerances, scoring weights, reorder caps)
CREATE TABLE IF NOT EXISTS procurement_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'PO_APPROVAL_LIMIT_L1_MINOR',
      'PO_APPROVAL_LIMIT_L2_MINOR',
      'MATCH_QTY_TOLERANCE_BPS',
      'MATCH_PRICE_TOLERANCE_BPS',
      'SUPPLIER_WEIGHT_DELIVERY_BPS',
      'SUPPLIER_WEIGHT_ACCURACY_BPS',
      'SUPPLIER_WEIGHT_PRICE_BPS',
      'REORDER_MAX_DRAFT_LINES'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('minor', 'bps', 'count')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_procurement_rules_lookup
  ON procurement_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO procurement_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'pr_l1_' || b.id, b.id, '*', 'PO_APPROVAL_LIMIT_L1_MINOR', 1000000, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default Level-1 PO approval limit (KES 10,000.00); POs above this require human approver sign-off.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO procurement_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'pr_l2_' || b.id, b.id, '*', 'PO_APPROVAL_LIMIT_L2_MINOR', 5000000, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default Level-2 dual-signature PO approval limit (KES 50,000.00).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO procurement_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'pr_mqty_' || b.id, b.id, '*', 'MATCH_QTY_TOLERANCE_BPS', 200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default 3-way match quantity tolerance (2.00% = 200 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO procurement_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'pr_mprc_' || b.id, b.id, '*', 'MATCH_PRICE_TOLERANCE_BPS', 100, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default 3-way match unit price tolerance (1.00% = 100 bps).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO procurement_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'pr_wdel_' || b.id, b.id, '*', 'SUPPLIER_WEIGHT_DELIVERY_BPS', 3500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Supplier evaluation weight for on-time delivery (35.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO procurement_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'pr_wacc_' || b.id, b.id, '*', 'SUPPLIER_WEIGHT_ACCURACY_BPS', 3500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Supplier evaluation weight for order/GRN/invoice accuracy (35.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO procurement_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'pr_wprc_' || b.id, b.id, '*', 'SUPPLIER_WEIGHT_PRICE_BPS', 3000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Supplier evaluation weight for price competitiveness (30.00%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO procurement_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'pr_rcap_' || b.id, b.id, '*', 'REORDER_MAX_DRAFT_LINES', 50, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum lines included per reorder-driven draft PO batch.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- 3. Purchase Requisitions (PR)
CREATE TABLE IF NOT EXISTS purchase_requisitions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  req_no TEXT NOT NULL,
  req_date TEXT NOT NULL,
  needed_by_date TEXT,
  department TEXT,
  preferred_supplier_id TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CONVERTED', 'CANCELLED')
  ),
  currency TEXT NOT NULL DEFAULT 'KES',
  estimated_total_minor INTEGER NOT NULL DEFAULT 0,
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  rejection_reason TEXT,
  converted_po_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key),
  UNIQUE (business_id, req_no)
);

CREATE INDEX IF NOT EXISTS idx_pr_biz_status_date
  ON purchase_requisitions (business_id, status, req_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_requisition_lines (
  id TEXT PRIMARY KEY,
  requisition_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  qty_requested REAL NOT NULL CHECK (qty_requested > 0),
  estimated_unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (estimated_unit_cost_minor >= 0),
  estimated_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (estimated_total_minor >= 0),
  preferred_supplier_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (requisition_id, line_no)
);

CREATE INDEX IF NOT EXISTS idx_pr_lines_req
  ON purchase_requisition_lines (business_id, requisition_id, line_no ASC);

-- 4. Purchase Orders (PO) with effective-dated approval limits & authority separation
CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  po_no TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  requisition_id TEXT,
  source_mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK (
    source_mode IN ('MANUAL', 'REQUISITION', 'REORDER_DRAFT')
  ),
  po_date TEXT NOT NULL,
  expected_delivery_date TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN (
      'DRAFT',
      'PENDING_APPROVAL',
      'APPROVED',
      'ISSUED',
      'PARTIALLY_RECEIVED',
      'RECEIVED',
      'CLOSED',
      'CANCELLED'
    )
  ),
  required_approvals INTEGER NOT NULL DEFAULT 1 CHECK (required_approvals >= 0),
  approval_count INTEGER NOT NULL DEFAULT 0 CHECK (approval_count >= 0),
  approval_id TEXT,
  approver_uids_json TEXT NOT NULL DEFAULT '[]',
  currency TEXT NOT NULL DEFAULT 'KES',
  fx_rate REAL NOT NULL DEFAULT 1,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  received_value_minor INTEGER NOT NULL DEFAULT 0,
  billed_value_minor INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by TEXT NOT NULL,
  submitted_by TEXT,
  submitted_at TEXT,
  approved_by TEXT,
  approved_at TEXT,
  issued_by TEXT,
  issued_at TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key),
  UNIQUE (business_id, po_no)
);

CREATE INDEX IF NOT EXISTS idx_po_biz_status_date
  ON purchase_orders (business_id, status, po_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_po_biz_supplier
  ON purchase_orders (business_id, supplier_id, status);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id TEXT PRIMARY KEY,
  po_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  qty_ordered REAL NOT NULL CHECK (qty_ordered > 0),
  qty_received REAL NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
  qty_rejected REAL NOT NULL DEFAULT 0 CHECK (qty_rejected >= 0),
  qty_billed REAL NOT NULL DEFAULT 0 CHECK (qty_billed >= 0),
  unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_inclusive INTEGER NOT NULL DEFAULT 0 CHECK (tax_inclusive IN (0, 1)),
  tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0),
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  line_total_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (po_id, line_no)
);

CREATE INDEX IF NOT EXISTS idx_po_lines_po
  ON purchase_order_lines (business_id, po_id, line_no ASC);

CREATE INDEX IF NOT EXISTS idx_po_lines_sku
  ON purchase_order_lines (business_id, sku_id);

-- 5. Goods Received Notes (GRN) supporting partial deliveries & GL receipt posting
CREATE TABLE IF NOT EXISTS goods_received_notes (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  grn_no TEXT NOT NULL,
  po_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  received_date TEXT NOT NULL,
  promised_date TEXT,
  delivery_note_ref TEXT,
  is_partial INTEGER NOT NULL DEFAULT 0 CHECK (is_partial IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (
    status IN ('POSTED', 'MATCHED', 'PARTIALLY_MATCHED', 'VOID')
  ),
  total_received_qty REAL NOT NULL DEFAULT 0,
  total_accepted_qty REAL NOT NULL DEFAULT 0,
  total_rejected_qty REAL NOT NULL DEFAULT 0,
  accepted_value_minor INTEGER NOT NULL DEFAULT 0,
  grni_account_code TEXT NOT NULL DEFAULT '2015',
  inventory_account_code TEXT NOT NULL DEFAULT '1300',
  journal_id TEXT NOT NULL,
  received_by TEXT NOT NULL,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key),
  UNIQUE (business_id, grn_no)
);

CREATE INDEX IF NOT EXISTS idx_grn_biz_po
  ON goods_received_notes (business_id, po_id, received_date DESC);

CREATE INDEX IF NOT EXISTS idx_grn_biz_supplier
  ON goods_received_notes (business_id, supplier_id, received_date DESC);

CREATE TABLE IF NOT EXISTS goods_received_note_lines (
  id TEXT PRIMARY KEY,
  grn_id TEXT NOT NULL,
  po_id TEXT NOT NULL,
  po_line_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  qty_delivered REAL NOT NULL CHECK (qty_delivered > 0),
  qty_accepted REAL NOT NULL CHECK (qty_accepted >= 0),
  qty_rejected REAL NOT NULL DEFAULT 0 CHECK (qty_rejected >= 0),
  rejection_reason TEXT,
  unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
  accepted_value_minor INTEGER NOT NULL DEFAULT 0,
  qty_matched REAL NOT NULL DEFAULT 0 CHECK (qty_matched >= 0),
  batch_no TEXT,
  expiry_date TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (grn_id, line_no)
);

CREATE INDEX IF NOT EXISTS idx_grn_lines_grn
  ON goods_received_note_lines (business_id, grn_id, line_no ASC);

CREATE INDEX IF NOT EXISTS idx_grn_lines_po_line
  ON goods_received_note_lines (business_id, po_line_id);

-- 6. Three-Way Matching (PO <-> GRN <-> Supplier Bill)
CREATE TABLE IF NOT EXISTS procurement_three_way_matches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  match_no TEXT NOT NULL,
  po_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  bill_id TEXT,
  bill_no TEXT NOT NULL,
  match_date TEXT NOT NULL,
  grn_ids_json TEXT NOT NULL DEFAULT '[]',
  match_status TEXT NOT NULL CHECK (
    match_status IN ('MATCHED', 'VARIANCE_WITHIN_TOLERANCE', 'BLOCKED_VARIANCE', 'APPROVED_OVERRIDE')
  ),
  qty_variance REAL NOT NULL DEFAULT 0,
  price_variance_minor INTEGER NOT NULL DEFAULT 0,
  tax_variance_minor INTEGER NOT NULL DEFAULT 0,
  grni_cleared_minor INTEGER NOT NULL DEFAULT 0,
  input_vat_minor INTEGER NOT NULL DEFAULT 0,
  ppv_minor INTEGER NOT NULL DEFAULT 0,
  bill_total_minor INTEGER NOT NULL DEFAULT 0,
  variance_reason TEXT,
  override_approved_by TEXT,
  journal_id TEXT,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key),
  UNIQUE (business_id, match_no)
);

CREATE INDEX IF NOT EXISTS idx_3way_match_biz_po
  ON procurement_three_way_matches (business_id, po_id, match_date DESC);

CREATE INDEX IF NOT EXISTS idx_3way_match_biz_bill
  ON procurement_three_way_matches (business_id, bill_id);

CREATE TABLE IF NOT EXISTS procurement_three_way_match_lines (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  po_line_id TEXT NOT NULL,
  grn_line_id TEXT,
  sku_id TEXT,
  item_name TEXT NOT NULL,
  po_qty REAL NOT NULL,
  grn_qty REAL NOT NULL,
  bill_qty REAL NOT NULL,
  qty_variance REAL NOT NULL,
  po_unit_cost_minor INTEGER NOT NULL,
  bill_unit_cost_minor INTEGER NOT NULL,
  price_variance_minor INTEGER NOT NULL,
  bill_tax_minor INTEGER NOT NULL,
  bill_line_total_minor INTEGER NOT NULL,
  line_status TEXT NOT NULL CHECK (
    line_status IN ('MATCHED', 'WITHIN_TOLERANCE', 'VARIANCE_HOLD', 'OVERRIDE')
  ),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_3way_match_lines_match
  ON procurement_three_way_match_lines (business_id, match_id);

-- 7. Supplier Price History & SKU Price Comparison
CREATE TABLE IF NOT EXISTS supplier_price_history (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  supplier_id TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'KES',
  source_type TEXT NOT NULL CHECK (source_type IN ('QUOTE', 'PO', 'GRN', 'BILL')),
  source_id TEXT,
  effective_date TEXT NOT NULL,
  lead_time_days INTEGER,
  min_order_qty REAL,
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_price_hist_idem
  ON supplier_price_history (business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_supplier_price_hist_sku
  ON supplier_price_history (business_id, sku_id, effective_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_supplier_price_hist_sup_sku
  ON supplier_price_history (business_id, supplier_id, sku_id, effective_date DESC);

-- 8. Supplier Evaluation Score Snapshots (delivery time, accuracy, price)
CREATE TABLE IF NOT EXISTS supplier_score_snapshots (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  grn_count INTEGER NOT NULL DEFAULT 0,
  on_time_count INTEGER NOT NULL DEFAULT 0,
  total_delivered_qty REAL NOT NULL DEFAULT 0,
  total_accepted_qty REAL NOT NULL DEFAULT 0,
  match_count INTEGER NOT NULL DEFAULT 0,
  clean_match_count INTEGER NOT NULL DEFAULT 0,
  delivery_score_bps INTEGER NOT NULL DEFAULT 0,
  accuracy_score_bps INTEGER NOT NULL DEFAULT 0,
  price_score_bps INTEGER NOT NULL DEFAULT 0,
  composite_score_bps INTEGER NOT NULL DEFAULT 0,
  weights_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, supplier_id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_score_biz_rank
  ON supplier_score_snapshots (business_id, composite_score_bps DESC);
