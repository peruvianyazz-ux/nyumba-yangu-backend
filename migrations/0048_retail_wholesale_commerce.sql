-- 0048_retail_wholesale_commerce.sql
-- Retail & Wholesale Commerce Engine:
--   - Multiple price levels, SKU tiered pricing, customer-specific prices & commercial profiles
--   - Consumer price-publishing switch (controls which price level / promos appear in consumer app)
--   - Effective-dated promotions & coupons with start/end dates and redemption tracking
--   - Sales territories, sales representatives & effective-dated commissions
--   - Van sales & route accounting (load -> sell -> return -> reconcile)
--   - Returns & exchanges with effective-dated reason codes (restock vs shrinkage)
--   - Unified retail/wholesale commerce orders integrated with loyalty, gift cards, layaway, credit limits & fulfillment
-- All ledger money fields use integer minor units (*_minor). All seeded policies/rules/reasons are NEEDS_VERIFICATION.

-- 1. Seed COA accounts for promotional contra-revenue & sales rep commissions payable (idempotent)
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4035', 'Promotional Discounts & Coupons', 'REVENUE', 'DEBIT', 'DEBIT',
  '4030', 4, 'contra_revenue', 'core', '["core","commerce","promotions","coupons"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2215', 'Sales Rep Commissions Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2200', 3, 'commission_payable', 'core', '["core","commerce","commissions"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5215', 'Sales & Staff Commission Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5210', 4, 'selling_opex', 'core', '["core","commerce","commissions"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1330', 'Van & Consignment Route Stock', 'ASSET', 'DEBIT', 'DEBIT',
  '1200', 3, 'inventory_consignment', 'core', '["core","commerce","van_sales"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-dated Commerce Policy Rules (seeded NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS commerce_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'MAX_LINE_DISCOUNT_BPS',
      'PROMO_STACK_ALLOWED',
      'COMMISSION_DEFAULT_RATE_BPS',
      'VAN_VARIANCE_TOLERANCE_MINOR',
      'CREDIT_DEFAULT_TERMS_DAYS'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  unit TEXT NOT NULL CHECK (unit IN ('bps', 'minor', 'days', 'flag')),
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

CREATE INDEX IF NOT EXISTS idx_commerce_policy_rules_lookup
  ON commerce_policy_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO commerce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'com_mld_' || b.id, b.id, '*', 'MAX_LINE_DISCOUNT_BPS', 4000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default max combined discount cap (4000 bps = 40%). Verify against commercial policy.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO commerce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'com_pst_' || b.id, b.id, '*', 'PROMO_STACK_ALLOWED', 1, 'flag',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Allow coupons to stack with stackable promotions by default (1 = yes). Verify.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO commerce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'com_cdr_' || b.id, b.id, '*', 'COMMISSION_DEFAULT_RATE_BPS', 200, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default rep commission fallback rate (200 bps = 2.00%). Verify before payroll run.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO commerce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'com_vvt_' || b.id, b.id, '*', 'VAN_VARIANCE_TOLERANCE_MINOR', 5000, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default van route cash variance tolerance (5000 minor = KES 50.00). Verify.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO commerce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'com_cdt_' || b.id, b.id, '*', 'CREDIT_DEFAULT_TERMS_DAYS', 30, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default wholesale customer payment terms (30 days). Verify.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- 3. Price Levels & Tiered SKU Pricing
CREATE TABLE IF NOT EXISTS commerce_price_levels (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  level_code TEXT NOT NULL,
  name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'RETAIL'
    CHECK (channel IN ('RETAIL', 'WHOLESALE', 'VIP', 'DISTRIBUTOR', 'CONSUMER')),
  adjustment_bps INTEGER NOT NULL DEFAULT 0,
  min_order_qty REAL NOT NULL DEFAULT 1 CHECK (min_order_qty >= 0),
  publish_to_consumer INTEGER NOT NULL DEFAULT 0 CHECK (publish_to_consumer IN (0, 1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_price_levels_code
  ON commerce_price_levels (business_id, level_code);

CREATE INDEX IF NOT EXISTS idx_commerce_price_levels_active
  ON commerce_price_levels (business_id, active, publish_to_consumer);

INSERT OR IGNORE INTO commerce_price_levels (
  id, business_id, branch_id, level_code, name, channel, adjustment_bps,
  min_order_qty, publish_to_consumer, is_default, effective_from, effective_to,
  verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pl_ret_' || b.id, b.id, 'main', 'RETAIL', 'Standard Retail Shelf', 'RETAIL', 0,
  1, 1, 1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default retail price level published to consumer storefront.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO commerce_price_levels (
  id, business_id, branch_id, level_code, name, channel, adjustment_bps,
  min_order_qty, publish_to_consumer, is_default, effective_from, effective_to,
  verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pl_whl_' || b.id, b.id, 'main', 'WHOLESALE', 'Wholesale Case / Trade', 'WHOLESALE', -800,
  5, 0, 0, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default wholesale trade price level (-8% basis off retail unless overridden per SKU).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS commerce_sku_prices (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  price_level_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  tier_min_qty REAL NOT NULL DEFAULT 1 CHECK (tier_min_qty >= 0),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  discount_bps INTEGER NOT NULL DEFAULT 0,
  publish_override INTEGER CHECK (publish_override IN (0, 1)),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_sku_prices_lookup
  ON commerce_sku_prices (business_id, price_level_id, sku_id, active, tier_min_qty DESC);

CREATE INDEX IF NOT EXISTS idx_commerce_sku_prices_sku
  ON commerce_sku_prices (business_id, sku_id, active);

-- 4. Customer Commercial Profiles & Customer-Specific Prices
CREATE TABLE IF NOT EXISTS commerce_customer_profiles (
  business_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  price_level_id TEXT,
  territory_id TEXT,
  rep_id TEXT,
  credit_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit_minor >= 0),
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  credit_hold INTEGER NOT NULL DEFAULT 0 CHECK (credit_hold IN (0, 1)),
  tier_discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (tier_discount_bps >= 0 AND tier_discount_bps <= 10000),
  notes TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_customer_profiles_rep
  ON commerce_customer_profiles (business_id, territory_id, rep_id);

CREATE TABLE IF NOT EXISTS commerce_customer_prices (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  sku_id TEXT,
  category TEXT,
  min_qty REAL NOT NULL DEFAULT 1 CHECK (min_qty >= 0),
  unit_price_minor INTEGER CHECK (unit_price_minor >= 0),
  discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (discount_bps >= 0 AND discount_bps <= 10000),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_customer_prices_lookup
  ON commerce_customer_prices (business_id, customer_id, active, min_qty DESC);

-- 5. Consumer Price-Publishing Switch Settings (effective-dated)
CREATE TABLE IF NOT EXISTS commerce_price_publish_settings (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  publish_consumer_prices INTEGER NOT NULL DEFAULT 1 CHECK (publish_consumer_prices IN (0, 1)),
  published_price_level_id TEXT,
  publish_promo_prices INTEGER NOT NULL DEFAULT 1 CHECK (publish_promo_prices IN (0, 1)),
  publish_wholesale_tiers INTEGER NOT NULL DEFAULT 0 CHECK (publish_wholesale_tiers IN (0, 1)),
  hide_out_of_stock INTEGER NOT NULL DEFAULT 0 CHECK (hide_out_of_stock IN (0, 1)),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_publish_settings_lookup
  ON commerce_price_publish_settings (business_id, branch_id, effective_from DESC);

INSERT OR IGNORE INTO commerce_price_publish_settings (
  id, business_id, branch_id, publish_consumer_prices, published_price_level_id,
  publish_promo_prices, publish_wholesale_tiers, hide_out_of_stock,
  effective_from, effective_to, verification_status, notes, updated_by, created_at, updated_at
)
SELECT
  'pub_def_' || b.id, b.id, 'main', 1, 'pl_ret_' || b.id,
  1, 0, 0, '2025-01-01', NULL, 'NEEDS_VERIFICATION',
  'Default consumer storefront price-publishing switch (RETAIL price level active).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- 6. Promotions & Coupons (date-bounded)
CREATE TABLE IF NOT EXISTS commerce_promotions (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  promo_code TEXT NOT NULL,
  name TEXT NOT NULL,
  promo_type TEXT NOT NULL DEFAULT 'PCT_BPS'
    CHECK (promo_type IN ('PCT_BPS', 'FIXED_MINOR', 'VOLUME_TIER', 'BUY_X_GET_Y')),
  scope_type TEXT NOT NULL DEFAULT 'ALL'
    CHECK (scope_type IN ('ALL', 'CATEGORY', 'SKU', 'PRICE_LEVEL')),
  scope_ref TEXT,
  discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (discount_bps >= 0 AND discount_bps <= 10000),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  buy_qty REAL NOT NULL DEFAULT 0 CHECK (buy_qty >= 0),
  get_qty REAL NOT NULL DEFAULT 0 CHECK (get_qty >= 0),
  min_qty REAL NOT NULL DEFAULT 1 CHECK (min_qty >= 0),
  min_spend_minor INTEGER NOT NULL DEFAULT 0 CHECK (min_spend_minor >= 0),
  max_discount_minor INTEGER,
  stackable INTEGER NOT NULL DEFAULT 0 CHECK (stackable IN (0, 1)),
  priority INTEGER NOT NULL DEFAULT 10,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_promotions_idem
  ON commerce_promotions (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_promotions_code
  ON commerce_promotions (business_id, promo_code);

CREATE INDEX IF NOT EXISTS idx_commerce_promotions_window
  ON commerce_promotions (business_id, active, start_date, end_date);

CREATE TABLE IF NOT EXISTS commerce_coupons (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  coupon_code TEXT NOT NULL,
  name TEXT NOT NULL,
  discount_type TEXT NOT NULL DEFAULT 'PCT_BPS'
    CHECK (discount_type IN ('PCT_BPS', 'FIXED_MINOR')),
  discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (discount_bps >= 0 AND discount_bps <= 10000),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  min_order_minor INTEGER NOT NULL DEFAULT 0 CHECK (min_order_minor >= 0),
  max_discount_minor INTEGER,
  max_uses INTEGER,
  per_customer_limit INTEGER NOT NULL DEFAULT 1 CHECK (per_customer_limit >= 1),
  uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_coupons_idem
  ON commerce_coupons (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_coupons_code
  ON commerce_coupons (business_id, coupon_code);

CREATE TABLE IF NOT EXISTS commerce_coupon_redemptions (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  coupon_id TEXT NOT NULL,
  customer_id TEXT,
  order_id TEXT NOT NULL,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  redeemed_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_coupon_redemptions_cust
  ON commerce_coupon_redemptions (business_id, coupon_id, customer_id);

-- 7. Sales Territories, Sales Representatives & Commissions
CREATE TABLE IF NOT EXISTS commerce_sales_territories (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  territory_code TEXT NOT NULL,
  name TEXT NOT NULL,
  county TEXT,
  region TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_territories_code
  ON commerce_sales_territories (business_id, territory_code);

CREATE TABLE IF NOT EXISTS commerce_sales_reps (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rep_code TEXT NOT NULL,
  staff_uid TEXT,
  full_name TEXT NOT NULL,
  phone TEXT,
  territory_id TEXT,
  default_price_level_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_reps_code
  ON commerce_sales_reps (business_id, rep_code);

CREATE INDEX IF NOT EXISTS idx_commerce_reps_territory
  ON commerce_sales_reps (business_id, territory_id, active);

CREATE TABLE IF NOT EXISTS commerce_commission_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_name TEXT NOT NULL,
  rep_id TEXT,
  territory_id TEXT,
  price_level_id TEXT,
  category TEXT,
  rate_bps INTEGER NOT NULL DEFAULT 200 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  basis TEXT NOT NULL DEFAULT 'NET_SALES' CHECK (basis IN ('NET_SALES', 'GROSS_MARGIN')),
  min_margin_bps INTEGER NOT NULL DEFAULT 0,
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

CREATE INDEX IF NOT EXISTS idx_commerce_comm_rules_lookup
  ON commerce_commission_rules (business_id, active, effective_from DESC);

INSERT OR IGNORE INTO commerce_commission_rules (
  id, business_id, branch_id, rule_name, rep_id, territory_id, price_level_id, category,
  rate_bps, basis, min_margin_bps, effective_from, effective_to, verification_status,
  active, notes, created_by, created_at, updated_at
)
SELECT
  'comm_def_' || b.id, b.id, 'main', 'Default Sales Rep Commission (2%)',
  NULL, NULL, NULL, NULL,
  200, 'NET_SALES', 0, '2025-01-01', NULL, 'NEEDS_VERIFICATION',
  1, 'Default fallback rep commission rule (200 bps on net sales ex-VAT). Verify.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS commerce_commission_entries (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rep_id TEXT NOT NULL,
  territory_id TEXT,
  source_type TEXT NOT NULL CHECK (source_type IN ('ORDER', 'VAN_SALE', 'RETURN_CLAWBACK')),
  source_id TEXT NOT NULL,
  order_date TEXT NOT NULL,
  commissionable_minor INTEGER NOT NULL DEFAULT 0,
  margin_minor INTEGER NOT NULL DEFAULT 0,
  rate_bps INTEGER NOT NULL DEFAULT 0,
  commission_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACCRUED' CHECK (status IN ('ACCRUED', 'PAID', 'REVERSED')),
  accrual_journal_id TEXT,
  payout_journal_id TEXT,
  paid_at TEXT,
  payment_method TEXT,
  payment_reference TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_comm_entries_idem
  ON commerce_commission_entries (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_commerce_comm_entries_rep_status
  ON commerce_commission_entries (business_id, rep_id, status, order_date DESC);

-- 8. Van Sales & Route Accounting (load, sell, return, reconcile)
CREATE TABLE IF NOT EXISTS commerce_van_routes (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  route_code TEXT NOT NULL,
  name TEXT NOT NULL,
  vehicle_plate TEXT,
  territory_id TEXT,
  rep_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_van_routes_code
  ON commerce_van_routes (business_id, route_code);

CREATE TABLE IF NOT EXISTS commerce_van_loads (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  load_no TEXT NOT NULL,
  route_id TEXT NOT NULL,
  rep_id TEXT NOT NULL,
  territory_id TEXT,
  load_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LOADED'
    CHECK (status IN ('LOADED', 'SELLING', 'RETURNED', 'RECONCILED')),
  loaded_cost_minor INTEGER NOT NULL DEFAULT 0,
  sold_revenue_minor INTEGER NOT NULL DEFAULT 0,
  sold_cogs_minor INTEGER NOT NULL DEFAULT 0,
  cash_expected_minor INTEGER NOT NULL DEFAULT 0,
  cash_remitted_minor INTEGER NOT NULL DEFAULT 0,
  cash_variance_minor INTEGER NOT NULL DEFAULT 0,
  stock_variance_minor INTEGER NOT NULL DEFAULT 0,
  load_journal_id TEXT,
  return_journal_id TEXT,
  reconcile_journal_id TEXT,
  reconciled_at TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_van_loads_idem
  ON commerce_van_loads (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_van_loads_no
  ON commerce_van_loads (business_id, load_no);

CREATE INDEX IF NOT EXISTS idx_commerce_van_loads_status_date
  ON commerce_van_loads (business_id, status, load_date DESC);

CREATE TABLE IF NOT EXISTS commerce_van_load_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  load_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  category TEXT NOT NULL,
  loaded_qty REAL NOT NULL DEFAULT 0,
  sold_qty REAL NOT NULL DEFAULT 0,
  returned_qty REAL NOT NULL DEFAULT 0,
  damaged_qty REAL NOT NULL DEFAULT 0,
  variance_qty REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  loaded_cost_minor INTEGER NOT NULL DEFAULT 0,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_van_load_lines_load
  ON commerce_van_load_lines (business_id, load_id, line_no ASC);

CREATE TABLE IF NOT EXISTS commerce_van_sales (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  load_id TEXT NOT NULL,
  sale_no TEXT NOT NULL,
  sale_date TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  cogs_minor INTEGER NOT NULL DEFAULT 0,
  cash_received_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  ar_invoice_id TEXT,
  commission_id TEXT,
  lines_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_van_sales_idem
  ON commerce_van_sales (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_commerce_van_sales_load_date
  ON commerce_van_sales (business_id, load_id, sale_date DESC);

-- 9. Effective-Dated Return & Exchange Reason Codes (NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS commerce_return_reason_codes (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  label TEXT NOT NULL,
  restock_allowed INTEGER NOT NULL DEFAULT 1 CHECK (restock_allowed IN (0, 1)),
  requires_inspection INTEGER NOT NULL DEFAULT 0 CHECK (requires_inspection IN (0, 1)),
  shrinkage_account_code TEXT NOT NULL DEFAULT '5105',
  kra_rfd_rsn_cd TEXT NOT NULL DEFAULT '01',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_return_reasons_code
  ON commerce_return_reason_codes (business_id, reason_code, effective_from);

INSERT OR IGNORE INTO commerce_return_reason_codes (
  id, business_id, reason_code, label, restock_allowed, requires_inspection,
  shrinkage_account_code, kra_rfd_rsn_cd, effective_from, effective_to,
  verification_status, active, notes, updated_at
)
SELECT
  'rr_cmi_' || b.id, b.id, 'CUSTOMER_CHANGE_MIND', 'Customer Return (Resalable)', 1, 0,
  '5105', '01', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default resalable customer return reason mapped to KRA refund code 01. Verify against KRA eTIMS table.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO commerce_return_reason_codes (
  id, business_id, reason_code, label, restock_allowed, requires_inspection,
  shrinkage_account_code, kra_rfd_rsn_cd, effective_from, effective_to,
  verification_status, active, notes, updated_at
)
SELECT
  'rr_dmg_' || b.id, b.id, 'DAMAGED', 'Damaged / Spoiled Goods', 0, 1,
  '5105', '03', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Damaged return written off to shrinkage (5105). Verify KRA refund reason code.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO commerce_return_reason_codes (
  id, business_id, reason_code, label, restock_allowed, requires_inspection,
  shrinkage_account_code, kra_rfd_rsn_cd, effective_from, effective_to,
  verification_status, active, notes, updated_at
)
SELECT
  'rr_exp_' || b.id, b.id, 'EXPIRED', 'Expired Shelf Stock', 0, 1,
  '5105', '03', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Expired stock return written off to shrinkage (5105). Verify KRA refund reason code.',
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO commerce_return_reason_codes (
  id, business_id, reason_code, label, restock_allowed, requires_inspection,
  shrinkage_account_code, kra_rfd_rsn_cd, effective_from, effective_to,
  verification_status, active, notes, updated_at
)
SELECT
  'rr_wrg_' || b.id, b.id, 'WRONG_ITEM', 'Wrong Item / Exchange Swap', 1, 0,
  '5105', '02', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Wrong item supplied or size/variant exchange; restocks into warehouse.',
  b.created_at
FROM businesses b;

-- 10. Unified Retail / Wholesale Commerce Orders & Lines
CREATE TABLE IF NOT EXISTS commerce_orders (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  order_no TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'RETAIL'
    CHECK (channel IN ('RETAIL', 'WHOLESALE', 'CONSUMER', 'VAN')),
  order_date TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT,
  price_level_id TEXT,
  territory_id TEXT,
  rep_id TEXT,
  coupon_id TEXT,
  coupon_code TEXT,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  status TEXT NOT NULL DEFAULT 'COMPLETED'
    CHECK (status IN ('CONFIRMED', 'COMPLETED', 'CANCELLED')),
  fulfillment_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (fulfillment_status IN ('PENDING', 'PICKING', 'FULFILLED')),
  pick_list_id TEXT,
  ar_invoice_id TEXT,
  gross_subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tier_discount_minor INTEGER NOT NULL DEFAULT 0,
  promo_discount_minor INTEGER NOT NULL DEFAULT 0,
  coupon_discount_minor INTEGER NOT NULL DEFAULT 0,
  loyalty_redeemed_points INTEGER NOT NULL DEFAULT 0,
  loyalty_redeem_minor INTEGER NOT NULL DEFAULT 0,
  gift_card_id TEXT,
  gift_card_applied_minor INTEGER NOT NULL DEFAULT 0,
  layaway_id TEXT,
  layaway_applied_minor INTEGER NOT NULL DEFAULT 0,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  cash_settled_minor INTEGER NOT NULL DEFAULT 0,
  cogs_minor INTEGER NOT NULL DEFAULT 0,
  gross_margin_minor INTEGER NOT NULL DEFAULT 0,
  loyalty_earned_points INTEGER NOT NULL DEFAULT 0,
  commission_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  loyalty_journal_id TEXT,
  gift_card_journal_id TEXT,
  layaway_journal_id TEXT,
  commission_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_orders_idem
  ON commerce_orders (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_orders_no
  ON commerce_orders (business_id, order_no);

CREATE INDEX IF NOT EXISTS idx_commerce_orders_biz_date
  ON commerce_orders (business_id, order_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_commerce_orders_cust_rep
  ON commerce_orders (business_id, customer_id, rep_id, status);

CREATE TABLE IF NOT EXISTS commerce_order_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  category TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  base_unit_price_minor INTEGER NOT NULL DEFAULT 0,
  resolved_unit_price_minor INTEGER NOT NULL DEFAULT 0,
  tier_discount_minor INTEGER NOT NULL DEFAULT 0,
  promo_discount_minor INTEGER NOT NULL DEFAULT 0,
  line_net_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  rate_bps INTEGER NOT NULL DEFAULT 1600,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  cogs_minor INTEGER NOT NULL DEFAULT 0,
  margin_minor INTEGER NOT NULL DEFAULT 0,
  pricing_source TEXT NOT NULL DEFAULT 'BASE',
  promo_id TEXT,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_order_lines_order
  ON commerce_order_lines (business_id, order_id, line_no ASC);

CREATE INDEX IF NOT EXISTS idx_commerce_order_lines_sku_cat
  ON commerce_order_lines (business_id, category, sku_id);

-- 11. Returns & Exchanges with Reason Codes
CREATE TABLE IF NOT EXISTS commerce_returns_exchanges (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  return_no TEXT NOT NULL,
  return_kind TEXT NOT NULL DEFAULT 'RETURN' CHECK (return_kind IN ('RETURN', 'EXCHANGE')),
  return_date TEXT NOT NULL,
  original_order_id TEXT,
  customer_id TEXT,
  reason_code TEXT NOT NULL,
  kra_rfd_rsn_cd TEXT NOT NULL DEFAULT '01',
  refund_method TEXT NOT NULL DEFAULT 'cash',
  return_subtotal_minor INTEGER NOT NULL DEFAULT 0,
  return_tax_minor INTEGER NOT NULL DEFAULT 0,
  return_total_minor INTEGER NOT NULL DEFAULT 0,
  restock_cost_minor INTEGER NOT NULL DEFAULT 0,
  shrinkage_cost_minor INTEGER NOT NULL DEFAULT 0,
  exchange_total_minor INTEGER NOT NULL DEFAULT 0,
  exchange_tax_minor INTEGER NOT NULL DEFAULT 0,
  exchange_cogs_minor INTEGER NOT NULL DEFAULT 0,
  net_settlement_minor INTEGER NOT NULL DEFAULT 0,
  settlement_direction TEXT NOT NULL DEFAULT 'REFUND_TO_CUSTOMER'
    CHECK (settlement_direction IN ('REFUND_TO_CUSTOMER', 'CUSTOMER_TOPUP', 'EVEN')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_commerce_returns_idem
  ON commerce_returns_exchanges (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_commerce_returns_date
  ON commerce_returns_exchanges (business_id, return_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS commerce_return_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  return_id TEXT NOT NULL,
  line_kind TEXT NOT NULL DEFAULT 'RETURN' CHECK (line_kind IN ('RETURN', 'EXCHANGE')),
  line_no INTEGER NOT NULL DEFAULT 1,
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  category TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  restocked INTEGER NOT NULL DEFAULT 1 CHECK (restocked IN (0, 1)),
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_return_lines_ret
  ON commerce_return_lines (business_id, return_id, line_kind, line_no ASC);
