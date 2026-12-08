-- 0047_configurable_item_model.sql
-- Configurable multi-vertical item model:
--   - Stock dimensions (UNIT, WEIGHT, LENGTH, AREA, VOLUME)
--   - Per-item unit conversions & packaging hierarchy
--   - Variant matrices (size, colour, style, season)
--   - Serial & IMEI tracking
--   - Batch & lot tracking with expiry, perishable shelf life & FEFO picking
--   - Rental & serialised asset contracts
--   - Effective-dated item model policies (seeded with NEEDS_VERIFICATION)

CREATE TABLE IF NOT EXISTS item_model_policies (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  vertical_id TEXT NOT NULL,
  policy_code TEXT NOT NULL,
  policy_value_text TEXT,
  policy_value_int INTEGER,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_item_model_policies_lookup
  ON item_model_policies(business_id, vertical_id, policy_code, effective_from DESC);

CREATE TABLE IF NOT EXISTS item_model_profiles (
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  stock_dimension TEXT NOT NULL DEFAULT 'UNIT' CHECK (stock_dimension IN ('UNIT', 'WEIGHT', 'LENGTH', 'AREA', 'VOLUME')),
  base_unit TEXT NOT NULL DEFAULT 'piece',
  allow_fractional_qty INTEGER NOT NULL DEFAULT 0,
  shelf_life_days INTEGER,
  min_sell_remaining_days INTEGER NOT NULL DEFAULT 0,
  picking_policy TEXT NOT NULL DEFAULT 'NONE' CHECK (picking_policy IN ('NONE', 'FIFO', 'FEFO')),
  track_variants INTEGER NOT NULL DEFAULT 0,
  track_serials INTEGER NOT NULL DEFAULT 0,
  track_batches INTEGER NOT NULL DEFAULT 0,
  is_rental_asset INTEGER NOT NULL DEFAULT 0,
  rental_rate_unit TEXT NOT NULL DEFAULT 'day' CHECK (rental_rate_unit IN ('hour', 'day', 'week', 'month')),
  rental_rate_minor INTEGER NOT NULL DEFAULT 0,
  rental_deposit_minor INTEGER NOT NULL DEFAULT 0,
  packaging_json TEXT,
  notes TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_item_model_profiles_biz
  ON item_model_profiles(business_id, picking_policy, is_rental_asset);

CREATE TABLE IF NOT EXISTS item_unit_conversions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  unit_code TEXT NOT NULL,
  unit_label TEXT NOT NULL,
  parent_unit_code TEXT,
  units_per_parent REAL NOT NULL DEFAULT 1,
  to_base_factor REAL NOT NULL DEFAULT 1,
  hierarchy_level INTEGER NOT NULL DEFAULT 0,
  barcode TEXT,
  sell_price_minor INTEGER,
  cost_price_minor INTEGER,
  is_default_pos INTEGER NOT NULL DEFAULT 0,
  is_purchase_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, sku_id, unit_code)
);

CREATE INDEX IF NOT EXISTS idx_item_unit_conversions_sku
  ON item_unit_conversions(business_id, sku_id, active);

CREATE INDEX IF NOT EXISTS idx_item_unit_conversions_barcode
  ON item_unit_conversions(business_id, barcode);

CREATE TABLE IF NOT EXISTS item_variants (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  variant_code TEXT NOT NULL,
  barcode TEXT,
  size TEXT,
  colour TEXT,
  style TEXT,
  season TEXT,
  price_override_minor INTEGER,
  cost_override_minor INTEGER,
  stock_qty REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, sku_id, variant_code)
);

CREATE INDEX IF NOT EXISTS idx_item_variants_sku
  ON item_variants(business_id, branch_id, sku_id, active);

CREATE INDEX IF NOT EXISTS idx_item_variants_barcode
  ON item_variants(business_id, barcode);

CREATE TABLE IF NOT EXISTS item_batches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  variant_id TEXT,
  batch_no TEXT NOT NULL,
  lot_code TEXT,
  mfg_date TEXT,
  expiry_date TEXT,
  shelf_life_days INTEGER,
  received_date TEXT NOT NULL,
  qty_on_hand REAL NOT NULL DEFAULT 0,
  qty_reserved REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'QUARANTINED', 'EXPIRED', 'EXHAUSTED')),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_item_batches_fefo
  ON item_batches(business_id, branch_id, sku_id, status, expiry_date ASC);

CREATE TABLE IF NOT EXISTS item_serial_units (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  variant_id TEXT,
  batch_id TEXT,
  serial_no TEXT NOT NULL,
  imei_1 TEXT,
  imei_2 TEXT,
  asset_tag TEXT,
  condition_grade TEXT,
  warranty_months INTEGER,
  status TEXT NOT NULL DEFAULT 'IN_STOCK' CHECK (status IN ('IN_STOCK', 'RESERVED', 'SOLD', 'RENTED_OUT', 'MAINTENANCE', 'RETURNED', 'WRITTEN_OFF')),
  sale_id TEXT,
  rental_contract_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, serial_no)
);

CREATE INDEX IF NOT EXISTS idx_item_serial_units_sku
  ON item_serial_units(business_id, branch_id, sku_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_item_serial_units_imei1
  ON item_serial_units(business_id, imei_1)
  WHERE imei_1 IS NOT NULL AND imei_1 != '';

CREATE TABLE IF NOT EXISTS item_rental_contracts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  variant_id TEXT,
  serial_unit_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  start_at TEXT NOT NULL,
  due_at TEXT NOT NULL,
  returned_at TEXT,
  rate_unit TEXT NOT NULL DEFAULT 'day' CHECK (rate_unit IN ('hour', 'day', 'week', 'month')),
  rate_minor INTEGER NOT NULL DEFAULT 0,
  deposit_minor INTEGER NOT NULL DEFAULT 0,
  periods_billed INTEGER NOT NULL DEFAULT 1,
  total_charge_minor INTEGER NOT NULL DEFAULT 0,
  damage_fee_minor INTEGER NOT NULL DEFAULT 0,
  deposit_refund_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RETURNED', 'OVERDUE', 'CANCELLED')),
  journal_id TEXT,
  return_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_item_rental_contracts_biz
  ON item_rental_contracts(business_id, branch_id, status, due_at);
