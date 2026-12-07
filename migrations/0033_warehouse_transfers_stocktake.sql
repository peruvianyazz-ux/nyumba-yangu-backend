-- 0033_warehouse_transfers_stocktake.sql
-- Multi-warehouse stock levels (with reservations), inter-branch & inter-warehouse
-- transfer orders (DRAFT -> IN_TRANSIT -> PARTIALLY_RECEIVED -> RECEIVED),
-- effective-dated reorder rules, and blind stocktake / cycle-count sessions with approval gates.
-- All ledger money columns are stored as integer minor units (*_minor).
-- Seeded rule/policy rows are marked NEEDS_VERIFICATION.

ALTER TABLE vendor_stock_levels
  ADD COLUMN reserved_qty REAL NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_vendor_stock_levels_wh_lookup
  ON vendor_stock_levels (business_id, branch_id, warehouse_id, sku_id);

CREATE INDEX IF NOT EXISTS idx_warehouses_biz_branch_active
  ON warehouses (business_id, branch_id, active, is_default DESC);

-- 1. Effective-dated Warehouse & Branch Reorder Rules
CREATE TABLE IF NOT EXISTS warehouse_reorder_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  sku_id TEXT NOT NULL,
  min_qty REAL NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
  reorder_point REAL NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  reorder_qty REAL NOT NULL DEFAULT 0 CHECK (reorder_qty >= 0),
  max_qty REAL CHECK (max_qty IS NULL OR max_qty >= 0),
  preferred_supplier TEXT,
  lead_time_days INTEGER NOT NULL DEFAULT 0 CHECK (lead_time_days >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, warehouse_id, sku_id, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_wh_reorder_rules_lookup
  ON warehouse_reorder_rules (business_id, branch_id, warehouse_id, sku_id, effective_from DESC);

-- 2. Stock Reservations per Branch & Warehouse
CREATE TABLE IF NOT EXISTS stock_reservations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  sku_id TEXT NOT NULL,
  reference_type TEXT NOT NULL CHECK (
    reference_type IN ('SALES_ORDER', 'TRANSFER_ORDER', 'POS_HOLD', 'QUOTE', 'OTHER')
  ),
  reference_id TEXT NOT NULL,
  qty_reserved REAL NOT NULL CHECK (qty_reserved > 0),
  qty_fulfilled REAL NOT NULL DEFAULT 0 CHECK (qty_fulfilled >= 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'PARTIAL', 'FULFILLED', 'RELEASED', 'EXPIRED')
  ),
  expires_at TEXT,
  note TEXT,
  created_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_stock_reservations_active
  ON stock_reservations (business_id, branch_id, warehouse_id, sku_id, status);

CREATE INDEX IF NOT EXISTS idx_stock_reservations_ref
  ON stock_reservations (business_id, reference_type, reference_id);

-- 3. Inter-Branch & Inter-Warehouse Transfer Orders
CREATE TABLE IF NOT EXISTS stock_transfer_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  transfer_no TEXT NOT NULL,
  transfer_scope TEXT NOT NULL CHECK (transfer_scope IN ('INTRA_BRANCH', 'INTER_BRANCH')),
  from_branch_id TEXT NOT NULL,
  from_warehouse_id TEXT NOT NULL,
  to_branch_id TEXT NOT NULL,
  to_warehouse_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'IN_TRANSIT', 'PARTIALLY_RECEIVED', 'RECEIVED')
  ),
  transfer_date TEXT NOT NULL,
  expected_arrival_date TEXT,
  dispatched_at TEXT,
  received_at TEXT,
  total_requested_qty REAL NOT NULL DEFAULT 0,
  total_dispatched_qty REAL NOT NULL DEFAULT 0,
  total_received_qty REAL NOT NULL DEFAULT 0,
  total_short_qty REAL NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  received_cost_minor INTEGER NOT NULL DEFAULT 0,
  shortage_loss_minor INTEGER NOT NULL DEFAULT 0,
  dispatch_journal_id TEXT,
  receive_journal_ids_json TEXT,
  reservation_ids_json TEXT,
  notes TEXT,
  created_by TEXT,
  dispatched_by TEXT,
  received_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key),
  UNIQUE (business_id, transfer_no)
);

CREATE INDEX IF NOT EXISTS idx_transfer_orders_biz_status
  ON stock_transfer_orders (business_id, status, transfer_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS stock_transfer_lines (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  barcode TEXT,
  qty_requested REAL NOT NULL CHECK (qty_requested > 0),
  qty_dispatched REAL NOT NULL DEFAULT 0,
  qty_received REAL NOT NULL DEFAULT 0,
  qty_short REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  dispatched_value_minor INTEGER NOT NULL DEFAULT 0,
  received_value_minor INTEGER NOT NULL DEFAULT 0,
  shortage_value_minor INTEGER NOT NULL DEFAULT 0,
  lot_or_serial TEXT,
  expiry_date TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (transfer_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_transfer_lines_transfer
  ON stock_transfer_lines (business_id, transfer_id);

-- 4. Stocktake & Cycle-Count Sessions with Blind Counts & Maker-Checker Approval Gate
CREATE TABLE IF NOT EXISTS stocktake_sessions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  session_no TEXT NOT NULL,
  session_type TEXT NOT NULL CHECK (session_type IN ('FULL', 'CYCLE_COUNT')),
  blind_count INTEGER NOT NULL DEFAULT 1 CHECK (blind_count IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN (
      'DRAFT',
      'COUNTING',
      'VARIANCE_REVIEW',
      'PENDING_APPROVAL',
      'APPROVED',
      'POSTED',
      'REJECTED'
    )
  ),
  count_date TEXT NOT NULL,
  approval_id TEXT,
  requested_by TEXT,
  approved_by TEXT,
  approved_at TEXT,
  posted_by TEXT,
  posted_at TEXT,
  rejected_reason TEXT,
  total_variance_qty REAL NOT NULL DEFAULT 0,
  total_gain_minor INTEGER NOT NULL DEFAULT 0,
  total_loss_minor INTEGER NOT NULL DEFAULT 0,
  net_variance_minor INTEGER NOT NULL DEFAULT 0,
  adjustment_journal_ids_json TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key),
  UNIQUE (business_id, session_no)
);

CREATE INDEX IF NOT EXISTS idx_stocktake_sessions_biz_status
  ON stocktake_sessions (business_id, branch_id, warehouse_id, status, count_date DESC);

CREATE TABLE IF NOT EXISTS stocktake_lines (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  barcode TEXT,
  system_qty REAL NOT NULL DEFAULT 0,
  system_unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  system_value_minor INTEGER NOT NULL DEFAULT 0,
  counted_qty REAL,
  variance_qty REAL NOT NULL DEFAULT 0,
  variance_minor INTEGER NOT NULL DEFAULT 0,
  reason_code TEXT,
  reason_note TEXT,
  counted_by TEXT,
  counted_at TEXT,
  offline_count_uuid TEXT,
  scan_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE (session_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_stocktake_lines_session
  ON stocktake_lines (business_id, session_id);

CREATE INDEX IF NOT EXISTS idx_stocktake_lines_offline_uuid
  ON stocktake_lines (business_id, offline_count_uuid);

-- 5. Seed Editable Stocktake Variance Approval Rule for Existing Businesses
INSERT OR IGNORE INTO business_rules (
  id, business_id, branch_id, flow, name, metric, op, threshold, action,
  required_approvals, effective_from, effective_to, verification_status, active,
  note, created_by, created_at, updated_at
)
SELECT
  'rule_stkv_' || b.id, b.id, '*', 'stocktake_variance',
  'Stocktake variance requires approval before posting adjustment',
  'abs_variance_minor', 'gte', 0, 'require_approval', 1, '2026-01-01', NULL,
  'NEEDS_VERIFICATION', 1,
  'Editable policy: all stocktake variances require checker approval before stock & GL adjustment.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;
