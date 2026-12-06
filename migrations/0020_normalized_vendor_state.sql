-- 0020_normalized_vendor_state.sql
-- Normalized per-tenant tables replacing the vendor_states JSON blob for operational data
-- (vendor_states is retained for settings, credentials, and metadata only).
-- Ledger money is stored as integer minor units (*_minor).

ALTER TABLE vendor_states
  ADD COLUMN state_mode TEXT NOT NULL DEFAULT 'json'
  CHECK (state_mode IN ('json', 'dual', 'tables'));

CREATE INDEX IF NOT EXISTS idx_vendor_states_state_mode
  ON vendor_states (state_mode, uid);

CREATE TABLE IF NOT EXISTS vendor_skus (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_code TEXT NOT NULL,
  barcode TEXT,
  name TEXT NOT NULL,
  brand TEXT,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  canonical_key TEXT,
  specs TEXT,
  item_mode TEXT,
  custom_fields_json TEXT,
  image_url TEXT,
  cost_price_minor INTEGER NOT NULL DEFAULT 0,
  sell_price_minor INTEGER NOT NULL DEFAULT 0,
  promo_price_minor INTEGER,
  promo_label TEXT,
  reorder_level REAL NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 1,
  contact_info TEXT,
  linked_event_id TEXT,
  tax_ty_cd TEXT,
  tax_override INTEGER,
  item_cls_cd TEXT,
  kra_item_cd TEXT,
  pkg_unit_cd TEXT,
  qty_unit_cd TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_vendor_skus_biz_updated
  ON vendor_skus (business_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_vendor_skus_biz_barcode
  ON vendor_skus (business_id, barcode);

CREATE TABLE IF NOT EXISTS vendor_stock_levels (
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  qty REAL NOT NULL DEFAULT 0,
  initial_qty REAL NOT NULL DEFAULT 0,
  safety_buffer REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (business_id, sku_id, branch_id, warehouse_id)
);

CREATE INDEX IF NOT EXISTS idx_vendor_stock_levels_biz_updated
  ON vendor_stock_levels (business_id, updated_at);

CREATE TABLE IF NOT EXISTS vendor_sales (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  receipt_no TEXT,
  sale_uuid TEXT,
  channel TEXT NOT NULL DEFAULT 'pos',
  sale_date TEXT NOT NULL,
  created_at TEXT,
  shift_id TEXT,
  rcpt_ty_cd TEXT NOT NULL DEFAULT 'S',
  rfd_rsn_cd TEXT,
  refund_restocked INTEGER,
  credit_note_of_receipt_id TEXT,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  capture_mode TEXT,
  c2b_trans_id TEXT,
  payment_provider TEXT,
  payment_reference TEXT,
  bank_rail TEXT,
  bank_account_id TEXT,
  settlement_status TEXT,
  cash_amount_minor INTEGER NOT NULL DEFAULT 0,
  mpesa_amount_minor INTEGER NOT NULL DEFAULT 0,
  card_amount_minor INTEGER NOT NULL DEFAULT 0,
  wallet_amount_minor INTEGER NOT NULL DEFAULT 0,
  bank_amount_minor INTEGER NOT NULL DEFAULT 0,
  discount_amount_minor INTEGER NOT NULL DEFAULT 0,
  taxable_amount_minor INTEGER NOT NULL DEFAULT 0,
  tax_amount_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  profit_minor INTEGER NOT NULL DEFAULT 0,
  customer_name TEXT,
  customer_phone TEXT,
  customer_kra_pin TEXT,
  paid INTEGER NOT NULL DEFAULT 1,
  credit_due_date TEXT,
  credit_paid_amount_minor INTEGER NOT NULL DEFAULT 0,
  credit_settled_at TEXT,
  credit_payments_json TEXT,
  cashier_id TEXT,
  cashier_name TEXT,
  note TEXT,
  etims_json TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_vendor_sales_biz_updated
  ON vendor_sales (business_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_vendor_sales_biz_date
  ON vendor_sales (business_id, sale_date DESC);

CREATE TABLE IF NOT EXISTS vendor_sale_lines (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  image_url TEXT,
  qty REAL NOT NULL DEFAULT 0,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  catalog_unit_price_minor INTEGER,
  discount_amount_minor INTEGER NOT NULL DEFAULT 0,
  cost_price_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT,
  taxable_amount_minor INTEGER NOT NULL DEFAULT 0,
  tax_amount_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  profit_minor INTEGER NOT NULL DEFAULT 0,
  credit_note_of_sale_id TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_vendor_sale_lines_biz_updated
  ON vendor_sale_lines (business_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_vendor_sale_lines_sale
  ON vendor_sale_lines (business_id, sale_id);

CREATE TABLE IF NOT EXISTS vendor_restocks (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  supplier TEXT NOT NULL,
  supplier_kra_pin TEXT,
  etims_cu_invc_no TEXT,
  b2b_order_id TEXT,
  po_number TEXT,
  expense_mode TEXT NOT NULL DEFAULT 'resale_stock',
  payment_status TEXT NOT NULL DEFAULT 'paid',
  paid INTEGER NOT NULL DEFAULT 1,
  vat_eligible INTEGER NOT NULL DEFAULT 0,
  input_vat_amount_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  restock_date TEXT NOT NULL,
  note TEXT,
  verified_by TEXT,
  verified_at TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_vendor_restocks_biz_updated
  ON vendor_restocks (business_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_vendor_restocks_biz_date
  ON vendor_restocks (business_id, restock_date DESC);

CREATE TABLE IF NOT EXISTS vendor_restock_lines (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  restock_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  ordered_qty REAL,
  actual_qty_received REAL,
  damaged_short_qty REAL,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT,
  vat_eligible INTEGER NOT NULL DEFAULT 0,
  input_vat_amount_minor INTEGER NOT NULL DEFAULT 0,
  batch_no TEXT,
  expiry_date TEXT,
  wac_before_minor INTEGER,
  wac_after_minor INTEGER,
  short_delivery_flagged INTEGER NOT NULL DEFAULT 0,
  short_delivery_resolved INTEGER NOT NULL DEFAULT 0,
  short_delivery_note TEXT,
  custom_fields_json TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_vendor_restock_lines_biz_updated
  ON vendor_restock_lines (business_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_vendor_restock_lines_restock
  ON vendor_restock_lines (business_id, restock_id);

CREATE TABLE IF NOT EXISTS b2b_orders (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'OUTGOING',
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_code TEXT,
  po_number TEXT NOT NULL,
  buyer_business_id TEXT NOT NULL,
  buyer_business_name TEXT,
  buyer_location TEXT,
  buyer_phone TEXT,
  supplier_business_id TEXT,
  supplier_name TEXT NOT NULL,
  supplier_contact TEXT,
  supplier_kra_pin TEXT,
  supplier_payment_instructions TEXT,
  fulfillment_type TEXT,
  notes TEXT,
  linked_marketplace_order_code TEXT,
  status TEXT NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'credit',
  vat_eligible INTEGER NOT NULL DEFAULT 0,
  etims_cu_invc_no TEXT,
  expected_date TEXT,
  accepted_at TEXT,
  supplier_modified_at TEXT,
  declined_at TEXT,
  decline_reason TEXT,
  completed_at TEXT,
  pos_receipt_id TEXT,
  pos_receipt_no TEXT,
  delivered_by_wholesaler_at TEXT,
  received_verified_at TEXT,
  received_verified_by TEXT,
  short_delivery_flagged INTEGER NOT NULL DEFAULT 0,
  short_delivery_resolved INTEGER NOT NULL DEFAULT 0,
  short_delivery_note TEXT,
  supplier_followup_status TEXT,
  supplier_followup_note TEXT,
  total_ordered_minor INTEGER NOT NULL DEFAULT 0,
  total_received_minor INTEGER,
  journal_id TEXT,
  created_at TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (business_id, id, direction)
);

CREATE INDEX IF NOT EXISTS idx_b2b_orders_biz_updated
  ON b2b_orders (business_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_b2b_orders_biz_status
  ON b2b_orders (business_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS b2b_order_lines (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'OUTGOING',
  line_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT,
  listing_id TEXT,
  item_name TEXT NOT NULL,
  brand TEXT,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  units_per_case TEXT,
  moq REAL,
  ordered_qty REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  sell_price_minor INTEGER,
  actual_qty_received REAL,
  damaged_short_qty REAL,
  verified_unit_cost_minor INTEGER,
  batch_no TEXT,
  expiry_date TEXT,
  short_delivery_flagged INTEGER NOT NULL DEFAULT 0,
  short_delivery_note TEXT,
  wac_before_minor INTEGER,
  wac_after_minor INTEGER,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_b2b_order_lines_biz_updated
  ON b2b_order_lines (business_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_b2b_order_lines_order
  ON b2b_order_lines (business_id, order_id, direction);

CREATE TABLE IF NOT EXISTS migration_progress (
  business_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'failed')),
  phase TEXT NOT NULL DEFAULT 'vendor_skus',
  cursor_offset INTEGER NOT NULL DEFAULT 0,
  rows_migrated INTEGER NOT NULL DEFAULT 0,
  skus_total INTEGER NOT NULL DEFAULT 0,
  stock_levels_total INTEGER NOT NULL DEFAULT 0,
  sales_total INTEGER NOT NULL DEFAULT 0,
  sale_lines_total INTEGER NOT NULL DEFAULT 0,
  restocks_total INTEGER NOT NULL DEFAULT 0,
  restock_lines_total INTEGER NOT NULL DEFAULT 0,
  b2b_orders_total INTEGER NOT NULL DEFAULT 0,
  b2b_order_lines_total INTEGER NOT NULL DEFAULT 0,
  source_updated TEXT,
  last_error TEXT,
  started_at TEXT,
  completed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_migration_progress_status
  ON migration_progress (status, updated_at);
