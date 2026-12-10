-- 0055_apparel_fashion_jewellery.sql
-- Apparel, Footwear, Fashion & Jewellery Vertical Extensions:
--   - Style & season collections
--   - Effective-dated markdown schedules
--   - Material, gemstone & precious-metal weight specs with R2 certificate links
--   - Custom orders with measurements, deposits & balanced completion journals
--   - Jewellery / watch / fashion repair orders with metal weight tracking
--   - Multi-branch customer layaway / hold reservations
--   - Item-level insurance & valuation records with R2 doc links
--   - High-value stock adjustment controls requiring manager/owner approval
--   - Effective-dated policy rules seeded with NEEDS_VERIFICATION

-- Extend item_variants (from 0047) safely if columns are missing (collection tagging & reserved qty)
ALTER TABLE item_variants ADD COLUMN collection_id TEXT;
ALTER TABLE item_variants ADD COLUMN reserved_qty REAL NOT NULL DEFAULT 0;

-- Ensure required COA accounts exist for deposits, merchandise, repair services & shrinkage
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', 'DEBIT',
  '1200', 3, 'inventory', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'tax_liability', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2320', 'Customer Deposits & Custom Order Retainers', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2300', 3, 'contract_liability', 'apparel_fashion', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4010', 'Sales & Merchandise Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4020', 'Custom Tailoring, Repair & Service Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'operating_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5105', 'Shrinkage, High-Value Adjustment & Write-Down', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 1. Style & Season Collections
CREATE TABLE IF NOT EXISTS fashion_collections (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  collection_code TEXT NOT NULL,
  name TEXT NOT NULL,
  style_tag TEXT,
  season_name TEXT NOT NULL,
  year INTEGER NOT NULL DEFAULT 2026,
  launch_date TEXT,
  end_date TEXT,
  target_sell_through_bps INTEGER NOT NULL DEFAULT 7500,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PLANNED', 'ACTIVE', 'CLEARANCE', 'ARCHIVED')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, collection_code)
);

CREATE INDEX IF NOT EXISTS idx_fashion_collections_biz
  ON fashion_collections(business_id, status, year DESC);

-- 2. Effective-Dated Markdown Scheduling
CREATE TABLE IF NOT EXISTS fashion_markdown_schedules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_name TEXT NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('SKU', 'VARIANT', 'COLLECTION', 'CATEGORY')),
  sku_id TEXT,
  variant_id TEXT,
  collection_id TEXT,
  category_name TEXT,
  markdown_type TEXT NOT NULL CHECK (markdown_type IN ('PERCENT_BPS', 'FIXED_PRICE_MINOR')),
  discount_bps INTEGER NOT NULL DEFAULT 0,
  promo_price_minor INTEGER,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'ACTIVE', 'EXPIRED', 'CANCELLED')),
  applied_count INTEGER NOT NULL DEFAULT 0,
  last_applied_at TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fashion_markdown_biz
  ON fashion_markdown_schedules(business_id, status, effective_from DESC);

-- 3. Fashion & Jewellery Material, Gemstone, Precious-Metal Weight & Certificate Specs (R2 linked)
CREATE TABLE IF NOT EXISTS fashion_jewellery_specs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  variant_id TEXT,
  material_type TEXT NOT NULL,
  metal_type TEXT,
  metal_purity_karat TEXT,
  precious_metal_weight_grams REAL NOT NULL DEFAULT 0,
  gemstone_type TEXT,
  gemstone_carat REAL NOT NULL DEFAULT 0,
  gemstone_cut_clarity TEXT,
  hallmark_no TEXT,
  certificate_no TEXT,
  certificate_issuer TEXT,
  certificate_doc_id TEXT,
  certificate_r2_key TEXT,
  is_high_value INTEGER NOT NULL DEFAULT 0,
  appraised_value_minor INTEGER NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, sku_id, variant_id)
);

CREATE INDEX IF NOT EXISTS idx_fashion_jewellery_specs_biz
  ON fashion_jewellery_specs(business_id, is_high_value, sku_id);

-- 4. Custom Orders with Measurements & Deposits
CREATE TABLE IF NOT EXISTS fashion_custom_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_no TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  garment_or_piece_type TEXT NOT NULL,
  sku_id TEXT,
  collection_id TEXT,
  measurements_json TEXT NOT NULL DEFAULT '{}',
  design_specs TEXT,
  fabric_or_metal_notes TEXT,
  quoted_total_minor INTEGER NOT NULL DEFAULT 0,
  deposit_paid_minor INTEGER NOT NULL DEFAULT 0,
  balance_due_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mpesa',
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'QUOTED' CHECK (
    status IN ('QUOTED', 'DEPOSIT_PAID', 'IN_PRODUCTION', 'READY', 'COMPLETED', 'CANCELLED')
  ),
  deposit_journal_id TEXT,
  completion_journal_id TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, order_no)
);

CREATE INDEX IF NOT EXISTS idx_fashion_custom_orders_biz
  ON fashion_custom_orders(business_id, branch_id, status, due_date ASC);

-- 5. Jewellery, Watch & Apparel Repair Services
CREATE TABLE IF NOT EXISTS fashion_repair_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  repair_no TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  item_description TEXT NOT NULL,
  sku_id TEXT,
  service_type TEXT NOT NULL,
  metal_weight_in_grams REAL NOT NULL DEFAULT 0,
  metal_weight_out_grams REAL NOT NULL DEFAULT 0,
  fault_or_work_notes TEXT,
  parts_cost_minor INTEGER NOT NULL DEFAULT 0,
  labour_charge_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_charge_minor INTEGER NOT NULL DEFAULT 0,
  deposit_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mpesa',
  promised_date TEXT,
  status TEXT NOT NULL DEFAULT 'INTAKE' CHECK (
    status IN ('INTAKE', 'IN_PROGRESS', 'QA_READY', 'COMPLETED', 'CANCELLED')
  ),
  journal_id TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, repair_no)
);

CREATE INDEX IF NOT EXISTS idx_fashion_repair_orders_biz
  ON fashion_repair_orders(business_id, branch_id, status, promised_date ASC);

-- 6. Customer Reservations / High-Value Holds
CREATE TABLE IF NOT EXISTS fashion_reservations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  reservation_no TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  sku_id TEXT NOT NULL,
  variant_id TEXT,
  item_name TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  reserved_price_minor INTEGER NOT NULL DEFAULT 0,
  deposit_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mpesa',
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CONVERTED', 'EXPIRED', 'CANCELLED')),
  notes TEXT,
  journal_id TEXT,
  idempotency_key TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, reservation_no)
);

CREATE INDEX IF NOT EXISTS idx_fashion_reservations_biz
  ON fashion_reservations(business_id, branch_id, status, expires_at ASC);

-- 7. Item-Level Insurance & Valuation Records (R2 doc linked)
CREATE TABLE IF NOT EXISTS fashion_item_valuations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  variant_id TEXT,
  serial_or_cert_no TEXT,
  valuation_date TEXT NOT NULL,
  appraiser_name TEXT,
  appraised_value_minor INTEGER NOT NULL DEFAULT 0,
  insured_value_minor INTEGER NOT NULL DEFAULT 0,
  insurer_name TEXT,
  policy_no TEXT,
  policy_expiry_date TEXT,
  valuation_doc_id TEXT,
  r2_key TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fashion_item_valuations_biz
  ON fashion_item_valuations(business_id, sku_id, policy_expiry_date ASC);

-- 8. High-Value Stock Adjustments (Approval-Gated)
CREATE TABLE IF NOT EXISTS fashion_stock_adjustments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  adjustment_no TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  variant_id TEXT,
  item_name TEXT NOT NULL,
  qty_delta REAL NOT NULL DEFAULT 0,
  unit_value_minor INTEGER NOT NULL DEFAULT 0,
  total_value_minor INTEGER NOT NULL DEFAULT 0,
  reason_code TEXT NOT NULL,
  notes TEXT,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (
    status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'APPLIED')
  ),
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  decided_at TEXT,
  rejection_reason TEXT,
  journal_id TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, adjustment_no)
);

CREATE INDEX IF NOT EXISTS idx_fashion_stock_adj_biz
  ON fashion_stock_adjustments(business_id, branch_id, status, created_at DESC);

-- 9. Effective-Dated Policy Rules (Seeded NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS fashion_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL,
  value_int INTEGER NOT NULL DEFAULT 0,
  value_text TEXT,
  unit TEXT NOT NULL DEFAULT 'minor',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fashion_policy_rules_lookup
  ON fashion_policy_rules(business_id, rule_key, effective_from DESC);
