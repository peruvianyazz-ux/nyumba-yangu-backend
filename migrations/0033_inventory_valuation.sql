-- 0033_inventory_valuation.sql
-- Multi-method inventory valuation (Weighted Average default, FIFO, Moving Average,
-- Specific Identification, Standard Cost), effective-dated policies + append-only audit log,
-- landed cost allocations, PPV, NRV write-downs, impairments, goods in transit,
-- consignment stock, stock adjustments with reasons, and inventory COA accounts.
-- All ledger money columns are stored as integer minor units (*_minor).
-- Seeded policy / rule rows are marked NEEDS_VERIFICATION.

-- 1. Seed Inventory Valuation COA Accounts for existing businesses
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '1320', 'Goods in Transit', 'ASSET', 'DEBIT', 'inventory_transit', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '1330', 'Consignment Stock Outbound', 'ASSET', 'DEBIT', 'inventory_consignment', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '2020', 'Consignor Payable (Consignment Sales)', 'LIABILITY', 'CREDIT', 'payable', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '2260', 'Landed Cost & Freight Clearing', 'LIABILITY', 'CREDIT', 'accrual', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '4130', 'Inventory Count Gain & Valuation Recovery', 'REVENUE', 'CREDIT', 'other_income', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '5110', 'Purchase Price Variance (PPV)', 'EXPENSE', 'DEBIT', 'cogs', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '5115', 'Inventory Write-Down to NRV Expense', 'EXPENSE', 'DEBIT', 'cogs', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '5116', 'Inventory Impairment Loss', 'EXPENSE', 'DEBIT', 'cogs', 'core', 1, 1, 1, b.created_at
FROM businesses b;

-- 2. Effective-dated Inventory Valuation Policies (per business '*' or per category)
CREATE TABLE IF NOT EXISTS inventory_valuation_policies (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '*',
  method TEXT NOT NULL DEFAULT 'WEIGHTED_AVERAGE' CHECK (
    method IN ('WEIGHTED_AVERAGE', 'FIFO', 'MOVING_AVERAGE', 'SPECIFIC_IDENTIFICATION', 'STANDARD_COST')
  ),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, category, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_inv_val_policies_biz_cat_date
  ON inventory_valuation_policies (business_id, category, effective_from DESC);

INSERT OR IGNORE INTO inventory_valuation_policies (
  id, business_id, category, method, effective_from, effective_to,
  verification_status, reason, created_by, created_at, updated_at
)
SELECT
  'ivp_def_' || b.id, b.id, '*', 'WEIGHTED_AVERAGE', '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 'Default business valuation policy (Weighted Average Cost)',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- 3. Append-only Audit Record of Inventory Valuation Policy Changes
CREATE TABLE IF NOT EXISTS inventory_valuation_policy_audit (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  policy_id TEXT NOT NULL,
  category TEXT NOT NULL,
  previous_method TEXT,
  new_method TEXT NOT NULL CHECK (
    new_method IN ('WEIGHTED_AVERAGE', 'FIFO', 'MOVING_AVERAGE', 'SPECIFIC_IDENTIFICATION', 'STANDARD_COST')
  ),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  reason TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  changed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inv_val_policy_audit_biz
  ON inventory_valuation_policy_audit (business_id, changed_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_inv_policy_audit_no_update
  BEFORE UPDATE ON inventory_valuation_policy_audit
BEGIN
  SELECT RAISE(ABORT, 'inventory_valuation_policy_audit is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_inv_policy_audit_no_delete
  BEFORE DELETE ON inventory_valuation_policy_audit
BEGIN
  SELECT RAISE(ABORT, 'inventory_valuation_policy_audit is append-only');
END;

-- 4. Effective-dated Standard Costs per SKU
CREATE TABLE IF NOT EXISTS inventory_standard_costs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  standard_cost_minor INTEGER NOT NULL CHECK (standard_cost_minor >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, sku_id, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_inv_std_costs_biz_sku
  ON inventory_standard_costs (business_id, sku_id, effective_from DESC);

-- 5. Inventory Cost Layers & Valuation Pools (FIFO layers, Specific ID lots/serials, Avg/Standard pools)
CREATE TABLE IF NOT EXISTS inventory_cost_layers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  sku_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  layer_type TEXT NOT NULL CHECK (layer_type IN ('FIFO', 'SPECIFIC_ID', 'POOL')),
  lot_or_serial TEXT,
  batch_no TEXT,
  expiry_date TEXT,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  receipt_date TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 1,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  landed_addon_minor INTEGER NOT NULL DEFAULT 0,
  original_qty REAL NOT NULL DEFAULT 0,
  remaining_qty REAL NOT NULL DEFAULT 0,
  remaining_value_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXHAUSTED', 'IMPAIRED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inv_cost_layers_active
  ON inventory_cost_layers (business_id, sku_id, branch_id, status, receipt_date ASC, seq ASC);

CREATE INDEX IF NOT EXISTS idx_inv_cost_layers_lot
  ON inventory_cost_layers (business_id, sku_id, lot_or_serial);

-- 6. Inventory Valuation Movements Subledger (every financial movement links to journal_id)
CREATE TABLE IF NOT EXISTS inventory_movements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  sku_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  movement_type TEXT NOT NULL CHECK (
    movement_type IN (
      'RECEIPT',
      'ISSUE',
      'LANDED_COST',
      'PPV',
      'WRITE_DOWN_NRV',
      'IMPAIRMENT',
      'GIT_DISPATCH',
      'GIT_RECEIVE',
      'CONSIGNMENT_OUT_DISPATCH',
      'CONSIGNMENT_OUT_SALE',
      'CONSIGNMENT_OUT_RETURN',
      'CONSIGNMENT_IN_RECEIPT',
      'CONSIGNMENT_IN_SALE',
      'CONSIGNMENT_IN_RETURN',
      'ADJUSTMENT'
    )
  ),
  movement_date TEXT NOT NULL,
  valuation_method TEXT NOT NULL CHECK (
    valuation_method IN ('WEIGHTED_AVERAGE', 'FIFO', 'MOVING_AVERAGE', 'SPECIFIC_IDENTIFICATION', 'STANDARD_COST')
  ),
  qty_delta REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  landed_cost_minor INTEGER NOT NULL DEFAULT 0,
  variance_minor INTEGER NOT NULL DEFAULT 0,
  nrv_writedown_minor INTEGER NOT NULL DEFAULT 0,
  impairment_minor INTEGER NOT NULL DEFAULT 0,
  lot_or_serial TEXT,
  reason_code TEXT,
  reason_note TEXT,
  reference_id TEXT,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_inv_movements_biz_sku
  ON inventory_movements (business_id, sku_id, movement_date DESC, created_at DESC);

-- 7. Landed Cost Allocation Batches
CREATE TABLE IF NOT EXISTS inventory_landed_costs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  allocation_date TEXT NOT NULL,
  allocation_basis TEXT NOT NULL CHECK (allocation_basis IN ('VALUE', 'QTY', 'WEIGHT', 'EQUAL')),
  freight_minor INTEGER NOT NULL DEFAULT 0,
  customs_minor INTEGER NOT NULL DEFAULT 0,
  handling_minor INTEGER NOT NULL DEFAULT 0,
  total_landed_minor INTEGER NOT NULL DEFAULT 0,
  credit_account_code TEXT NOT NULL DEFAULT '2260',
  allocations_json TEXT NOT NULL,
  journal_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_inv_landed_costs_biz
  ON inventory_landed_costs (business_id, allocation_date DESC);

-- 8. Goods in Transit (GIT)
CREATE TABLE IF NOT EXISTS inventory_goods_in_transit (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  sku_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  shipment_ref TEXT NOT NULL,
  supplier_id TEXT,
  supplier_name TEXT NOT NULL,
  dispatch_date TEXT NOT NULL,
  expected_arrival_date TEXT,
  qty_shipped REAL NOT NULL CHECK (qty_shipped > 0),
  qty_received REAL NOT NULL DEFAULT 0,
  qty_short REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
  freight_minor INTEGER NOT NULL DEFAULT 0,
  customs_minor INTEGER NOT NULL DEFAULT 0,
  handling_minor INTEGER NOT NULL DEFAULT 0,
  total_transit_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'IN_TRANSIT' CHECK (status IN ('IN_TRANSIT', 'PARTIAL', 'RECEIVED')),
  dispatch_journal_id TEXT NOT NULL,
  receive_journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_inv_git_biz_status
  ON inventory_goods_in_transit (business_id, status, dispatch_date DESC);

-- 9. Consignment Stock Lots (CONSIGNMENT_OUT = owned by business; CONSIGNMENT_IN = held for consignor)
CREATE TABLE IF NOT EXISTS inventory_consignment_lots (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  direction TEXT NOT NULL CHECK (direction IN ('CONSIGNMENT_IN', 'CONSIGNMENT_OUT')),
  counterparty_id TEXT,
  counterparty_name TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  lot_ref TEXT NOT NULL,
  qty_initial REAL NOT NULL CHECK (qty_initial > 0),
  qty_remaining REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  agreed_remit_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'DEPLETED', 'RETURNED')),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_inv_consignment_biz_dir
  ON inventory_consignment_lots (business_id, direction, status, created_at DESC);
