-- 0014_shift_management_audit.sql
-- Kenyan Retail & Wholesale POS Shift Management ("Blind Close"), Petty Cash / Safe Drops,
-- and Anti-Fraud Loss Prevention Audit Events (Cloudflare D1 Free Tier friendly)

CREATE TABLE IF NOT EXISTS register_shifts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  register_name TEXT NOT NULL DEFAULT 'Counter 1',
  z_report_seq TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | CLOSED
  opened_by_id TEXT,
  opened_by_name TEXT NOT NULL,
  closed_by_id TEXT,
  closed_by_name TEXT,
  verified_by_name TEXT,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  opening_float_kes REAL NOT NULL DEFAULT 0,
  expected_cash_kes REAL,
  declared_cash_kes REAL,
  cash_variance_kes REAL,
  denominations_json TEXT,
  closing_notes TEXT,
  z_report_snapshot_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_register_shifts_tenant_opened
  ON register_shifts (tenant_id, opened_at DESC);

CREATE INDEX IF NOT EXISTS idx_register_shifts_tenant_status
  ON register_shifts (tenant_id, status, opened_at DESC);

CREATE TABLE IF NOT EXISTS shift_cash_movements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  shift_id TEXT NOT NULL,
  movement_type TEXT NOT NULL, -- PAYOUT_EXPENSE | SAFE_DROP | FLOAT_TOPUP
  amount_kes REAL NOT NULL,
  reason TEXT NOT NULL,
  recorded_by_id TEXT,
  recorded_by_name TEXT NOT NULL,
  authorized_by TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shift_movements_shift
  ON shift_cash_movements (shift_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shift_movements_tenant
  ON shift_cash_movements (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pos_audit_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  shift_id TEXT,
  event_type TEXT NOT NULL, -- SALE_VOIDED | CART_LINE_REMOVED | PRICE_OVERRIDE | MANUAL_DISCOUNT | NO_SALE_DRAWER_OPEN
  sku_id TEXT,
  sku_name TEXT,
  qty REAL,
  original_amount REAL,
  adjusted_amount REAL,
  delta_amount REAL,
  receipt_no TEXT,
  reason TEXT,
  staff_id TEXT,
  staff_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pos_audit_tenant_created
  ON pos_audit_events (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pos_audit_shift
  ON pos_audit_events (shift_id, created_at DESC);
