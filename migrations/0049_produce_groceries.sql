-- 0049_produce_groceries.sql
-- Groceries & Fresh Produce Domain:
-- Effective-dated vertical rules (NEEDS_VERIFICATION), produce grades,
-- wastage/shrinkage reason codes (posting to 5105), variable-weight items (per-kg),
-- farm-to-shop sourcing batches, freshness & shelf-life tracking,
-- daily quick repricing logs, wastage capture, produce supplier settlements,
-- and market price comparison feed into market_prices.
-- All ledger monetary amounts are stored as integer minor units (*_minor).

-- Ensure COA 5105 (Batch Expiry, Spoilage & Shrinkage) & 4110 exist for existing businesses
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5105', 'Batch Expiry, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5005', 3, 'cogs', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4110', 'Early-Payment Discounts Received', 'REVENUE', 'CREDIT', 'CREDIT',
  '4000', 3, 'other_income', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 1. Effective-dated produce policy rules (thresholds, shrinkage account, shelf-life defaults)
CREATE TABLE IF NOT EXISTS produce_policy_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'DEFAULT_SHELF_LIFE_DAYS',
      'NEAR_EXPIRY_ALERT_DAYS',
      'MOISTURE_LOSS_TOLERANCE_BPS',
      'MIN_SCALE_WEIGHT_GRAMS',
      'SHRINKAGE_ACCOUNT_CODE',
      'NEAR_EXPIRY_MARKDOWN_BPS'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  value_text TEXT,
  unit TEXT NOT NULL DEFAULT 'count',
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

CREATE INDEX IF NOT EXISTS idx_produce_policy_lookup
  ON produce_policy_rules (business_id, rule_key, branch_id, active, effective_from DESC);

-- 2. Effective-dated produce grades
CREATE TABLE IF NOT EXISTS produce_grades (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  grade_code TEXT NOT NULL,
  label TEXT NOT NULL,
  price_multiplier_bps INTEGER NOT NULL DEFAULT 10000,
  shelf_life_days INTEGER NOT NULL DEFAULT 5,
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

CREATE INDEX IF NOT EXISTS idx_produce_grades_lookup
  ON produce_grades (business_id, grade_code, active, effective_from DESC);

-- 3. Effective-dated wastage & shrinkage reason codes
CREATE TABLE IF NOT EXISTS produce_wastage_reasons (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  label TEXT NOT NULL,
  affects_moisture_loss INTEGER NOT NULL DEFAULT 0 CHECK (affects_moisture_loss IN (0, 1)),
  shrinkage_account_code TEXT NOT NULL DEFAULT '5105',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_produce_wastage_reasons_lookup
  ON produce_wastage_reasons (business_id, reason_code, active, effective_from DESC);

-- 4. Variable-weight (price-per-kg) item configurations
CREATE TABLE IF NOT EXISTS produce_variable_items (
  business_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_name TEXT NOT NULL,
  price_per_kg_minor INTEGER NOT NULL DEFAULT 0,
  cost_per_kg_minor INTEGER NOT NULL DEFAULT 0,
  tare_grams INTEGER NOT NULL DEFAULT 0,
  default_grade_code TEXT NOT NULL DEFAULT 'GRADE_1',
  default_shelf_life_days INTEGER NOT NULL DEFAULT 5,
  near_expiry_days INTEGER NOT NULL DEFAULT 2,
  plu_code TEXT,
  scale_barcode_prefix TEXT DEFAULT '21',
  origin_region TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_produce_variable_items_branch
  ON produce_variable_items (business_id, active, sku_name ASC);

-- 5. Farm-to-shop sourcing batches & freshness tracking
CREATE TABLE IF NOT EXISTS produce_sourcing_batches (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  batch_no TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  grade_code TEXT NOT NULL DEFAULT 'GRADE_1',
  supplier_id TEXT,
  farmer_or_farm_name TEXT NOT NULL,
  origin_county TEXT NOT NULL,
  origin_town TEXT,
  market_source TEXT,
  harvest_date TEXT NOT NULL,
  intake_date TEXT NOT NULL,
  shelf_life_days INTEGER NOT NULL DEFAULT 5,
  expiry_date TEXT NOT NULL,
  gross_weight_grams INTEGER NOT NULL DEFAULT 0,
  tare_grams INTEGER NOT NULL DEFAULT 0,
  net_weight_grams INTEGER NOT NULL DEFAULT 0,
  remaining_grams INTEGER NOT NULL DEFAULT 0,
  cost_per_kg_minor INTEGER NOT NULL DEFAULT 0,
  transport_cost_minor INTEGER NOT NULL DEFAULT 0,
  total_cost_minor INTEGER NOT NULL DEFAULT 0,
  payment_mode TEXT NOT NULL DEFAULT 'CREDIT' CHECK (payment_mode IN ('CREDIT', 'CASH', 'MPESA', 'BANK')),
  settled_minor INTEGER NOT NULL DEFAULT 0,
  balance_minor INTEGER NOT NULL DEFAULT 0,
  settlement_status TEXT NOT NULL DEFAULT 'UNPAID'
    CHECK (settlement_status IN ('UNPAID', 'PARTIAL', 'SETTLED')),
  freshness_status TEXT NOT NULL DEFAULT 'FRESH'
    CHECK (freshness_status IN ('FRESH', 'NEAR_EXPIRY', 'EXPIRED', 'EXHAUSTED')),
  intake_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_produce_batches_idem
  ON produce_sourcing_batches (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_produce_batches_no
  ON produce_sourcing_batches (business_id, batch_no);

CREATE INDEX IF NOT EXISTS idx_produce_batches_freshness
  ON produce_sourcing_batches (business_id, expiry_date ASC, freshness_status, remaining_grams DESC);

CREATE INDEX IF NOT EXISTS idx_produce_batches_settlement
  ON produce_sourcing_batches (business_id, settlement_status, farmer_or_farm_name, intake_date DESC);

-- 6. Daily price changes log (for quick repricing)
CREATE TABLE IF NOT EXISTS produce_price_changes (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  grade_code TEXT NOT NULL DEFAULT 'GRADE_1',
  effective_date TEXT NOT NULL,
  old_price_per_kg_minor INTEGER NOT NULL DEFAULT 0,
  new_price_per_kg_minor INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  sync_to_listing INTEGER NOT NULL DEFAULT 1 CHECK (sync_to_listing IN (0, 1)),
  changed_by TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_produce_price_changes_date
  ON produce_price_changes (business_id, effective_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_produce_price_changes_idem
  ON produce_price_changes (business_id, idempotency_key);

-- 7. Wastage & shrinkage capture (posts balanced journals to 5105)
CREATE TABLE IF NOT EXISTS produce_wastage_events (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  batch_id TEXT,
  sku_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  wastage_date TEXT NOT NULL,
  weight_grams INTEGER NOT NULL DEFAULT 0,
  unit_cost_per_kg_minor INTEGER NOT NULL DEFAULT 0,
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_produce_wastage_idem
  ON produce_wastage_events (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_produce_wastage_date
  ON produce_wastage_events (business_id, wastage_date DESC, created_at DESC);

-- 8. Produce supplier settlements & batch allocations
CREATE TABLE IF NOT EXISTS produce_supplier_settlements (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  settlement_no TEXT NOT NULL,
  supplier_id TEXT,
  farmer_or_farm_name TEXT NOT NULL,
  settlement_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'mpesa' CHECK (payment_method IN ('cash', 'mpesa', 'bank')),
  payment_reference TEXT,
  cash_account_code TEXT NOT NULL DEFAULT '1020',
  payable_account_code TEXT NOT NULL DEFAULT '2010',
  gross_amount_minor INTEGER NOT NULL DEFAULT 0,
  deduction_minor INTEGER NOT NULL DEFAULT 0,
  net_paid_minor INTEGER NOT NULL DEFAULT 0,
  batch_ids_json TEXT NOT NULL,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_produce_settlements_idem
  ON produce_supplier_settlements (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_produce_settlements_date
  ON produce_supplier_settlements (business_id, settlement_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS produce_settlement_allocations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  settlement_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  allocated_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_produce_settlement_alloc_batch
  ON produce_settlement_allocations (business_id, batch_id);

-- 9. Market price comparison feed linked to market_prices
CREATE TABLE IF NOT EXISTS produce_market_comparisons (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT,
  market_price_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  market_name TEXT NOT NULL,
  county TEXT,
  unit TEXT NOT NULL DEFAULT 'kg',
  qty REAL NOT NULL DEFAULT 1,
  our_price_per_kg_minor INTEGER NOT NULL DEFAULT 0,
  market_price_minor INTEGER NOT NULL DEFAULT 0,
  variance_bps INTEGER NOT NULL DEFAULT 0,
  recorded_date TEXT NOT NULL,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_produce_market_comp_idem
  ON produce_market_comparisons (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_produce_market_comp_date
  ON produce_market_comparisons (business_id, recorded_date DESC, created_at DESC);

-- Seed default NEEDS_VERIFICATION policy rules, grades, and wastage reasons for existing businesses
INSERT OR IGNORE INTO produce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pr_' || b.id || '_shelf', b.id, '*', 'DEFAULT_SHELF_LIFE_DAYS', 5, NULL, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default shelf life for perishable produce; verify per crop', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pr_' || b.id || '_alert', b.id, '*', 'NEAR_EXPIRY_ALERT_DAYS', 2, NULL, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Days before expiry to flag near-expiry markdown', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pr_' || b.id || '_moist', b.id, '*', 'MOISTURE_LOSS_TOLERANCE_BPS', 300, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default 3.00% moisture evaporation tolerance; verify per commodity', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pr_' || b.id || '_shrink', b.id, '*', 'SHRINKAGE_ACCOUNT_CODE', 5105, '5105', 'account',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'GL expense account for produce wastage and shrinkage', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_policy_rules (
  id, business_id, branch_id, rule_key, value_int, value_text, unit,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pr_' || b.id || '_markdown', b.id, '*', 'NEAR_EXPIRY_MARKDOWN_BPS', 2500, NULL, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Suggested 25% markdown for near-expiry produce lots', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_grades (
  id, business_id, grade_code, label, price_multiplier_bps, shelf_life_days,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pg_' || b.id || '_g1', b.id, 'GRADE_1', 'Grade 1 (Select Retail)', 10000, 5,
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Standard retail display grade', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_grades (
  id, business_id, grade_code, label, price_multiplier_bps, shelf_life_days,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pg_' || b.id || '_g2', b.id, 'GRADE_2', 'Grade 2 (Value / Quick Move)', 8000, 3,
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Blemish or size variance grade', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_grades (
  id, business_id, grade_code, label, price_multiplier_bps, shelf_life_days,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pg_' || b.id || '_ki', b.id, 'KIENYEJI_ORGANIC', 'Kienyeji / Farm Organic', 11500, 5,
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Specialty smallholder/indigenous grade', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_grades (
  id, business_id, grade_code, label, price_multiplier_bps, shelf_life_days,
  effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
)
SELECT
  'pg_' || b.id || '_rj', b.id, 'PROCESSOR_REJECT', 'Processor / Animal Feed', 4500, 1,
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Salvage grade for juice/processing', 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_wastage_reasons (
  id, business_id, reason_code, label, affects_moisture_loss, shrinkage_account_code,
  effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
)
SELECT
  'pwr_' || b.id || '_spoil', b.id, 'SPOILAGE', 'Rot & Perishable Spoilage', 0, '5105',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_wastage_reasons (
  id, business_id, reason_code, label, affects_moisture_loss, shrinkage_account_code,
  effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
)
SELECT
  'pwr_' || b.id || '_moist', b.id, 'MOISTURE_LOSS', 'Moisture Evaporation / Dehydration', 1, '5105',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_wastage_reasons (
  id, business_id, reason_code, label, affects_moisture_loss, shrinkage_account_code,
  effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
)
SELECT
  'pwr_' || b.id || '_trim', b.id, 'TRIMMING_SORTING', 'Leaf Trimming & Crate Sorting', 0, '5105',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_wastage_reasons (
  id, business_id, reason_code, label, affects_moisture_loss, shrinkage_account_code,
  effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
)
SELECT
  'pwr_' || b.id || '_transit', b.id, 'TRANSIT_BRUISING', 'Farm-to-Shop Transit Bruising', 0, '5105',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'system_seed', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO produce_wastage_reasons (
  id, business_id, reason_code, label, affects_moisture_loss, shrinkage_account_code,
  effective_from, effective_to, verification_status, active, created_by, created_at, updated_at
)
SELECT
  'pwr_' || b.id || '_exp', b.id, 'EXPIRED_SHELF', 'Shelf-Life Expired Write-Off', 0, '5105',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'system_seed', b.created_at, b.created_at
FROM businesses b;
