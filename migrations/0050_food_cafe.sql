-- 0050_food_cafe.sql
-- Food & Cafe Vertical Domain:
--   * Effective-dated policy & tax rules (NEEDS_VERIFICATION; never hardcoded)
--   * Recipes with ingredient quantities & yields linked to bill_of_materials (BOM reuse)
--   * Modifiers & Combos with BOM/SKU ingredient mapping
--   * Restaurant floor tables, open tabs, split bills & reservations
--   * Dine-in, Takeaway & Delivery order channels + automatic ingredient deduction logs
--   * Kitchen Display Screen (KDS) tickets & status transitions
--   * Staff shifts (kitchen/FOH scheduling & clock-in/out)
--   * Daily menu management (day-parts, planned portions, 86'd availability)
--   * Wastage write-offs posting balanced journals to 5105
-- All ledger monetary amounts are stored as integer minor units (*_minor).

-- 1. Ensure Food & Cafe COA accounts exist for existing businesses
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4015', 'Takeaway, Delivery & Catering Sales', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'food', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5015', 'Kitchen Gas, Charcoal & Packaging', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'food', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5105', 'Batch Expiry, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-dated Food & Cafe operational policy rules
CREATE TABLE IF NOT EXISTS food_policy_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'DEFAULT_TAX_CODE',
      'SERVICE_CHARGE_BPS',
      'PACKAGING_FEE_MINOR',
      'DELIVERY_FEE_DEFAULT_MINOR',
      'TARGET_FOOD_COST_BPS',
      'SHRINKAGE_ACCOUNT_CODE',
      'POPULARITY_BENCHMARK_BPS'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  value_text TEXT,
  unit TEXT NOT NULL DEFAULT 'bps',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_food_policy_lookup
  ON food_policy_rules (business_id, rule_key, branch_id, active, effective_from DESC);

-- 3. Effective-dated Food tax rules (never hardcoded regulatory values)
CREATE TABLE IF NOT EXISTS food_tax_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  tax_code TEXT NOT NULL,
  label TEXT NOT NULL,
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  tax_inclusive INTEGER NOT NULL DEFAULT 1 CHECK (tax_inclusive IN (0, 1)),
  output_account_code TEXT NOT NULL DEFAULT '2100',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_food_tax_rules_lookup
  ON food_tax_rules (business_id, tax_code, branch_id, active, effective_from DESC);

-- 4. Recipes (reusing bill_of_materials + bom_components via bom_id)
CREATE TABLE IF NOT EXISTS food_recipes (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  bom_id TEXT NOT NULL,
  dish_sku_id TEXT NOT NULL,
  dish_code TEXT NOT NULL,
  dish_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Main Course',
  station TEXT NOT NULL DEFAULT 'HOT_KITCHEN',
  yield_qty REAL NOT NULL DEFAULT 1 CHECK (yield_qty > 0),
  yield_unit TEXT NOT NULL DEFAULT 'portion',
  prep_time_mins INTEGER NOT NULL DEFAULT 15 CHECK (prep_time_mins >= 0),
  menu_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (menu_price_minor >= 0),
  tax_code TEXT NOT NULL DEFAULT 'FOOD_STD',
  std_ingredient_cost_minor INTEGER NOT NULL DEFAULT 0,
  std_labour_minor INTEGER NOT NULL DEFAULT 0,
  std_overhead_minor INTEGER NOT NULL DEFAULT 0,
  std_total_cost_minor INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  food_cost_bps INTEGER NOT NULL DEFAULT 0,
  margin_minor INTEGER NOT NULL DEFAULT 0,
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_recipes_idem
  ON food_recipes (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_food_recipes_sku
  ON food_recipes (business_id, dish_sku_id, active);

CREATE TABLE IF NOT EXISTS food_recipe_ingredients (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  recipe_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  material_sku_id TEXT NOT NULL,
  material_sku_code TEXT NOT NULL,
  material_sku_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'kg',
  qty_per_batch_milli INTEGER NOT NULL CHECK (qty_per_batch_milli > 0),
  waste_scrap_bps INTEGER NOT NULL DEFAULT 0 CHECK (waste_scrap_bps >= 0 AND waste_scrap_bps <= 5000),
  std_unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (std_unit_cost_minor >= 0),
  is_optional INTEGER NOT NULL DEFAULT 0 CHECK (is_optional IN (0, 1)),
  notes TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_food_recipe_ingredients_parent
  ON food_recipe_ingredients (business_id, recipe_id, line_no ASC);

-- 5. Modifiers (add-ons, options, spice/portion extras with optional ingredient SKU deduction)
CREATE TABLE IF NOT EXISTS food_modifiers (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  recipe_id TEXT,
  group_name TEXT NOT NULL DEFAULT 'Add-ons',
  modifier_name TEXT NOT NULL,
  price_delta_minor INTEGER NOT NULL DEFAULT 0,
  material_sku_id TEXT,
  material_sku_code TEXT,
  material_sku_name TEXT,
  qty_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_milli >= 0),
  unit TEXT NOT NULL DEFAULT 'unit',
  std_unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (std_unit_cost_minor >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_modifiers_idem
  ON food_modifiers (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_food_modifiers_recipe
  ON food_modifiers (business_id, active, recipe_id, group_name);

-- 6. Combos (bundled meals combining multiple recipes)
CREATE TABLE IF NOT EXISTS food_combos (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  combo_code TEXT NOT NULL,
  name TEXT NOT NULL,
  combo_sku_id TEXT NOT NULL,
  combo_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (combo_price_minor >= 0),
  tax_code TEXT NOT NULL DEFAULT 'FOOD_STD',
  std_cost_minor INTEGER NOT NULL DEFAULT 0,
  food_cost_bps INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_combos_idem
  ON food_combos (business_id, idempotency_key);

CREATE TABLE IF NOT EXISTS food_combo_items (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  combo_id TEXT NOT NULL,
  recipe_id TEXT NOT NULL,
  dish_name TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_food_combo_items_parent
  ON food_combo_items (business_id, combo_id);

-- 7. Tables & Floor Management
CREATE TABLE IF NOT EXISTS food_tables (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  table_code TEXT NOT NULL,
  zone TEXT NOT NULL DEFAULT 'Main Dining',
  seats INTEGER NOT NULL DEFAULT 4 CHECK (seats > 0),
  status TEXT NOT NULL DEFAULT 'AVAILABLE'
    CHECK (status IN ('AVAILABLE', 'OCCUPIED', 'RESERVED', 'BILL_OPEN', 'CLEANING')),
  current_order_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_tables_code
  ON food_tables (business_id, branch_id, table_code);

-- 8. Reservations
CREATE TABLE IF NOT EXISTS food_reservations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  table_id TEXT,
  table_code TEXT,
  guest_name TEXT NOT NULL,
  guest_phone TEXT,
  party_size INTEGER NOT NULL DEFAULT 2 CHECK (party_size > 0),
  reservation_date TEXT NOT NULL,
  slot_time TEXT NOT NULL,
  duration_mins INTEGER NOT NULL DEFAULT 90 CHECK (duration_mins > 0),
  status TEXT NOT NULL DEFAULT 'BOOKED'
    CHECK (status IN ('BOOKED', 'CONFIRMED', 'SEATED', 'COMPLETED', 'CANCELLED', 'NO_SHOW')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_reservations_idem
  ON food_reservations (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_food_reservations_date
  ON food_reservations (business_id, branch_id, reservation_date ASC, slot_time ASC);

-- 9. Orders / Open Tabs / Channels (Dine-in, Takeaway, Delivery)
CREATE TABLE IF NOT EXISTS food_orders (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  order_no TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'DINE_IN'
    CHECK (channel IN ('DINE_IN', 'TAKEAWAY', 'DELIVERY')),
  table_id TEXT,
  table_code TEXT,
  reservation_id TEXT,
  guest_name TEXT,
  guest_phone TEXT,
  delivery_address TEXT,
  rider_name TEXT,
  order_date TEXT NOT NULL,
  tab_status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (tab_status IN ('OPEN', 'PARTIAL_PAID', 'SETTLED', 'VOIDED')),
  kds_status TEXT NOT NULL DEFAULT 'NEW'
    CHECK (kds_status IN ('NEW', 'IN_PREP', 'READY', 'SERVED', 'CANCELLED')),
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  modifier_total_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  service_charge_minor INTEGER NOT NULL DEFAULT 0,
  delivery_fee_minor INTEGER NOT NULL DEFAULT 0,
  packaging_fee_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  balance_minor INTEGER NOT NULL DEFAULT 0,
  cogs_minor INTEGER NOT NULL DEFAULT 0,
  sale_journal_id TEXT,
  cogs_journal_id TEXT,
  deduction_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (deduction_status IN ('PENDING', 'DEDUCTED')),
  tax_code TEXT NOT NULL DEFAULT 'FOOD_STD',
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_orders_idem
  ON food_orders (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_orders_no
  ON food_orders (business_id, order_no);

CREATE INDEX IF NOT EXISTS idx_food_orders_status
  ON food_orders (business_id, branch_id, tab_status, order_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS food_order_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_id TEXT NOT NULL,
  item_type TEXT NOT NULL DEFAULT 'RECIPE' CHECK (item_type IN ('RECIPE', 'COMBO')),
  recipe_id TEXT,
  combo_id TEXT,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  station TEXT NOT NULL DEFAULT 'HOT_KITCHEN',
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  modifier_total_minor INTEGER NOT NULL DEFAULT 0,
  line_subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  line_total_minor INTEGER NOT NULL DEFAULT 0,
  std_cost_minor INTEGER NOT NULL DEFAULT 0,
  modifiers_json TEXT,
  kds_status TEXT NOT NULL DEFAULT 'NEW'
    CHECK (kds_status IN ('NEW', 'IN_PREP', 'READY', 'SERVED', 'CANCELLED')),
  notes TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_food_order_lines_order
  ON food_order_lines (business_id, order_id);

-- 10. Split Bills & Tab Payments
CREATE TABLE IF NOT EXISTS food_order_splits (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_id TEXT NOT NULL,
  split_label TEXT NOT NULL,
  payer_name TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'credit')),
  payment_ref TEXT,
  status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID', 'PAID')),
  paid_at TEXT,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_order_splits_idem
  ON food_order_splits (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_food_order_splits_order
  ON food_order_splits (business_id, order_id);

-- 11. Kitchen Display Screen (KDS) Tickets
CREATE TABLE IF NOT EXISTS food_kitchen_tickets (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_id TEXT NOT NULL,
  order_no TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'DINE_IN',
  table_code TEXT,
  station TEXT NOT NULL DEFAULT 'HOT_KITCHEN',
  items_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'NEW'
    CHECK (status IN ('NEW', 'IN_PREP', 'READY', 'SERVED', 'CANCELLED')),
  priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL', 'RUSH')),
  prep_started_at TEXT,
  ready_at TEXT,
  served_at TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_food_kds_status
  ON food_kitchen_tickets (business_id, branch_id, status, created_at ASC);

-- 12. Automatic Ingredient Deductions Log (feeds Theoretical vs Actual report)
CREATE TABLE IF NOT EXISTS food_order_ingredient_deductions (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  order_id TEXT NOT NULL,
  order_date TEXT NOT NULL,
  material_sku_id TEXT NOT NULL,
  material_sku_code TEXT NOT NULL,
  material_sku_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'kg',
  theoretical_qty_milli INTEGER NOT NULL DEFAULT 0,
  actual_qty_milli INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_food_deductions_date_sku
  ON food_order_ingredient_deductions (business_id, order_date DESC, material_sku_id);

-- 13. Daily Menu Management
CREATE TABLE IF NOT EXISTS food_daily_menus (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  menu_date TEXT NOT NULL,
  day_part TEXT NOT NULL DEFAULT 'ALL_DAY'
    CHECK (day_part IN ('ALL_DAY', 'BREAKFAST', 'LUNCH', 'DINNER')),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'PUBLISHED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_daily_menus_date_part
  ON food_daily_menus (business_id, branch_id, menu_date, day_part);

CREATE TABLE IF NOT EXISTS food_daily_menu_items (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  daily_menu_id TEXT NOT NULL,
  recipe_id TEXT,
  combo_id TEXT,
  item_name TEXT NOT NULL,
  planned_portions INTEGER NOT NULL DEFAULT 20 CHECK (planned_portions >= 0),
  sold_portions INTEGER NOT NULL DEFAULT 0 CHECK (sold_portions >= 0),
  special_price_minor INTEGER,
  is_86 INTEGER NOT NULL DEFAULT 0 CHECK (is_86 IN (0, 1)),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_food_daily_menu_items_parent
  ON food_daily_menu_items (business_id, daily_menu_id);

-- 14. Kitchen & Floor Staff Shifts
CREATE TABLE IF NOT EXISTS food_staff_shifts (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  staff_id TEXT,
  staff_name TEXT NOT NULL,
  role_station TEXT NOT NULL DEFAULT 'WAITER'
    CHECK (role_station IN ('CHEF', 'SOUS_CHEF', 'BARISTA', 'WAITER', 'CASHIER', 'RIDER')),
  shift_date TEXT NOT NULL,
  scheduled_start TEXT NOT NULL,
  scheduled_end TEXT NOT NULL,
  clock_in_at TEXT,
  clock_out_at TEXT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED'
    CHECK (status IN ('SCHEDULED', 'ACTIVE', 'COMPLETED', 'ABSENT')),
  register_shift_id TEXT,
  hourly_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (hourly_rate_minor >= 0),
  tips_minor INTEGER NOT NULL DEFAULT 0 CHECK (tips_minor >= 0),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_staff_shifts_idem
  ON food_staff_shifts (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_food_staff_shifts_date
  ON food_staff_shifts (business_id, branch_id, shift_date DESC, created_at DESC);

-- 15. Kitchen Wastage Events (posts balanced journals to 5105)
CREATE TABLE IF NOT EXISTS food_wastage_events (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  wastage_date TEXT NOT NULL,
  item_type TEXT NOT NULL DEFAULT 'INGREDIENT' CHECK (item_type IN ('INGREDIENT', 'RECIPE')),
  material_sku_id TEXT NOT NULL,
  recipe_id TEXT,
  item_name TEXT NOT NULL,
  reason_code TEXT NOT NULL DEFAULT 'SPOILAGE'
    CHECK (reason_code IN ('SPOILAGE', 'BURNT_PREP', 'CUSTOMER_RETURN', 'DROPPED', 'EXPIRED')),
  qty_milli INTEGER NOT NULL DEFAULT 0 CHECK (qty_milli > 0),
  unit TEXT NOT NULL DEFAULT 'kg',
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  loss_value_minor INTEGER NOT NULL DEFAULT 0,
  shrinkage_account_code TEXT NOT NULL DEFAULT '5105',
  inventory_account_code TEXT NOT NULL DEFAULT '1300',
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  recorded_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_food_wastage_idem
  ON food_wastage_events (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_food_wastage_date
  ON food_wastage_events (business_id, wastage_date DESC, created_at DESC);

-- ============================================================================
-- SEED DEFAULT EFFECTIVE-DATED POLICY & TAX RULES (ALL MARKED NEEDS_VERIFICATION)
-- ============================================================================

INSERT OR IGNORE INTO food_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'fpr_' || b.id || '_taxcode', b.id, '*', 'DEFAULT_TAX_CODE', 0, 'FOOD_STD', 'code',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default tax rule code for menu items (verify rate in food_tax_rules)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO food_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'fpr_' || b.id || '_svc', b.id, '*', 'SERVICE_CHARGE_BPS', 0, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Optional dine-in service charge in bps (0 until verified)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO food_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'fpr_' || b.id || '_pkg', b.id, '*', 'PACKAGING_FEE_MINOR', 0, NULL, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default takeaway/delivery packaging fee in minor units (0 until verified)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO food_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'fpr_' || b.id || '_deliv', b.id, '*', 'DELIVERY_FEE_DEFAULT_MINOR', 0, NULL, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default delivery dispatch fee in minor units (0 until verified)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO food_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'fpr_' || b.id || '_fc', b.id, '*', 'TARGET_FOOD_COST_BPS', 3000, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Target food cost percentage benchmark (3000 bps = 30%; verify per outlet)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO food_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'fpr_' || b.id || '_shrink', b.id, '*', 'SHRINKAGE_ACCOUNT_CODE', 5105, '5105', 'account',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'GL expense account for kitchen spoilage & wastage', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO food_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'fpr_' || b.id || '_pop', b.id, '*', 'POPULARITY_BENCHMARK_BPS', 7000, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Menu engineering popularity benchmark (7000 bps = 70% of equal menu share)', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO food_tax_rules (
  id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive, output_account_code,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'ftr_' || b.id || '_std', b.id, '*', 'FOOD_STD', 'Standard Food & Beverage Tax (Verify Rate)', 0, 1, '2100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder 0 bps tax row; configure verified KRA VAT/catering levy rate', 'system_seed', b.created_at, b.created_at
FROM businesses b;
