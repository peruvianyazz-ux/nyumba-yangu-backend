-- 0064_agrovet_farm_inputs.sql
-- Agrovet & Farm Inputs ERP:
-- 1) COA accounts: Farmer Seasonal Credit Receivables (1125), Agrovet Inputs Inventory (1210),
--    Agrovet Seeds, Fertilizer & Vet Revenue (4028), Agrovet Inputs COGS (5028),
--    Batch Expiry, Spoilage & Shrinkage (5105)
-- 2) Effective-dated Agrovet policy rules (all seeded rows marked NEEDS_VERIFICATION)
-- 3) Agricultural product records (EMPTY user-supplied registration/legality fields; zero shipped regulatory data)
-- 4) Batch & lot tracking with expiry, storage condition, quarantine & recall locking
-- 5) Farmer customer profiles & seasonal credit tied to expected harvest dates
-- 6) Batch-to-customer sales traceability + recall management & customer return tracking
-- 7) Seasonal planting-cycle demand plans

-- 1. Seed COA accounts for Agrovet & Farm
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1125', 'Farmer Seasonal Credit Receivables', 'ASSET', 'DEBIT', 'receivable', 'agrovet', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1210', 'Agrovet Seeds, Inputs & Vet Stock', 'ASSET', 'DEBIT', 'inventory', 'agrovet', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4028', 'Agrovet Farm Inputs & Vet Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'agrovet', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5028', 'Agrovet Farm Inputs & Vet COGS', 'EXPENSE', 'DEBIT', 'cogs', 'agrovet', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5105', 'Batch Expiry, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', 'cogs', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_system_roles (
  business_id, role_key, account_code, verification_status, updated_at
)
SELECT b.id, 'agrovet_receivables', '1125', 'NEEDS_VERIFICATION', b.created_at
FROM businesses b
WHERE b.business_type = 'Agrovet & Farm';

-- 2. Effective-dated Agrovet Policy Rules (NEEDS_VERIFICATION; no static regulatory numbers assumed)
CREATE TABLE IF NOT EXISTS agrovet_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'AGROVET_INPUT_VAT_RATE_BPS',
      'AGROVET_INPUT_VAT_TAX_TY_CD',
      'AGROVET_VET_VAT_RATE_BPS',
      'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      'REQUIRE_PERMIT_NOTE_FOR_RESTRICTED',
      'HARVEST_CREDIT_GRACE_DAYS',
      'HARVEST_CREDIT_MAX_LIMIT_MINOR',
      'SEASONAL_DEMAND_SAFETY_BUFFER_BPS'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  text_value TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agrovet_policy_lookup
  ON agrovet_policy_rules (business_id, branch_id, rule_key, active, effective_from DESC);

INSERT OR IGNORE INTO agrovet_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'agpol_' || b.id || '_vat', b.id, 'main', 'AGROVET_INPUT_VAT_RATE_BPS', 0, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Effective-dated input tax rate in bps; business must verify applicable KRA schedule per item', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO agrovet_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'agpol_' || b.id || '_vatcd', b.id, 'main', 'AGROVET_INPUT_VAT_TAX_TY_CD', 0, 'D', '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Effective-dated tax type code; verify before OSCU submission', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO agrovet_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'agpol_' || b.id || '_vetvat', b.id, 'main', 'AGROVET_VET_VAT_RATE_BPS', 0, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Effective-dated veterinary medicine tax rate bps; verify applicability', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO agrovet_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'agpol_' || b.id || '_expdays', b.id, 'main', 'AGROVET_NEAR_EXPIRY_ALERT_DAYS', 45, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Days before expiry to flag near-expiry seed/vet stock', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO agrovet_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'agpol_' || b.id || '_perm', b.id, 'main', 'REQUIRE_PERMIT_NOTE_FOR_RESTRICTED', 1, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Require user-recorded buyer ID/permit note on restricted products', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO agrovet_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'agpol_' || b.id || '_grace', b.id, 'main', 'HARVEST_CREDIT_GRACE_DAYS', 14, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Post-harvest grace window days before seasonal credit turns overdue', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO agrovet_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'agpol_' || b.id || '_limit', b.id, 'main', 'HARVEST_CREDIT_MAX_LIMIT_MINOR', 10000000, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Default seasonal farmer credit cap in minor units (KES 100,000)', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO agrovet_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'agpol_' || b.id || '_buf', b.id, 'main', 'SEASONAL_DEMAND_SAFETY_BUFFER_BPS', 1500, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Seasonal planting demand safety buffer (15.00%)', 'system_seed', b.created_at, b.created_at FROM businesses b;

-- 3. Agricultural Product Records (empty user-supplied registration & legality fields; zero shipped regulatory data)
CREATE TABLE IF NOT EXISTS agrovet_products (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  product_code TEXT NOT NULL,
  product_name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN ('SEED', 'FERTILIZER', 'AGROCHEMICAL', 'VET_MEDICINE', 'ANIMAL_FEED', 'EQUIPMENT_IRRIGATION')
  ),
  unit_name TEXT NOT NULL DEFAULT 'bag',
  pack_size_label TEXT,
  manufacturer_or_brand TEXT,
  -- User-supplied product registration & restriction fields (always empty until entered by business)
  registration_body TEXT NOT NULL DEFAULT '',
  registration_no TEXT NOT NULL DEFAULT '',
  legality_status TEXT NOT NULL DEFAULT 'UNVERIFIED'
    CHECK (legality_status IN ('UNVERIFIED', 'USER_DECLARED_PERMITTED', 'RESTRICTED_USER_FLAGGED')),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  restricted_flag INTEGER NOT NULL DEFAULT 0 CHECK (restricted_flag IN (0, 1)),
  permit_required INTEGER NOT NULL DEFAULT 0 CHECK (permit_required IN (0, 1)),
  restriction_note TEXT,
  -- Storage conditions
  storage_condition TEXT NOT NULL DEFAULT 'AMBIENT_DRY' CHECK (
    storage_condition IN ('AMBIENT_DRY', 'COOL_DRY_15_25C', 'COLD_CHAIN_2_8C', 'LOCKED_CHEMICAL_STORE', 'FLAMMABLE_BUNKER')
  ),
  storage_instructions TEXT,
  -- Seed variety & crop specifications
  seed_crop TEXT,
  seed_variety TEXT,
  seed_maturity_days INTEGER,
  seed_altitude_zone TEXT CHECK (
    seed_altitude_zone IS NULL OR seed_altitude_zone IN ('HIGHLAND', 'MID_ALTITUDE', 'DRYLAND', 'COASTAL', 'UNIVERSAL')
  ),
  seed_germination_pct INTEGER,
  seed_rate_kg_per_acre_x100 INTEGER NOT NULL DEFAULT 0,
  -- Fertiliser specifications
  npk_ratio TEXT,
  fertiliser_form TEXT CHECK (
    fertiliser_form IS NULL OR fertiliser_form IN ('GRANULAR', 'FOLIAR_LIQUID', 'WATER_SOLUBLE', 'ORGANIC')
  ),
  bag_weight_kg_x100 INTEGER NOT NULL DEFAULT 0,
  application_stage TEXT CHECK (
    application_stage IS NULL OR application_stage IN ('PLANTING', 'TOP_DRESSING', 'FOLIAR_BLOOM', 'ALL_STAGE')
  ),
  -- Active ingredient / target species & user-supplied withdrawal note
  active_ingredient TEXT,
  target_species_or_crop TEXT,
  withdrawal_phi_note TEXT,
  -- Seasonal demand & pricing (integer minor units)
  preferred_season TEXT NOT NULL DEFAULT 'ALL_YEAR' CHECK (
    preferred_season IN ('LONG_RAINS_MAM', 'SHORT_RAINS_OND', 'DRY_IRRIGATION', 'ALL_YEAR')
  ),
  default_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (default_cost_minor >= 0),
  default_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (default_price_minor >= 0),
  apply_vat INTEGER NOT NULL DEFAULT 0 CHECK (apply_vat IN (0, 1)),
  reorder_level_qty INTEGER NOT NULL DEFAULT 5 CHECK (reorder_level_qty >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, product_code),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_agrovet_products_biz
  ON agrovet_products (business_id, category, active, product_name ASC);

-- 4. Batch & Lot Tracking (Expiry, Storage, Quarantine & Recall Block)
CREATE TABLE IF NOT EXISTS agrovet_batches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  product_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  lot_no TEXT NOT NULL DEFAULT '',
  supplier_name TEXT,
  received_date TEXT NOT NULL,
  manufacture_date TEXT,
  expiry_date TEXT NOT NULL,
  storage_condition TEXT NOT NULL DEFAULT 'AMBIENT_DRY' CHECK (
    storage_condition IN ('AMBIENT_DRY', 'COOL_DRY_15_25C', 'COLD_CHAIN_2_8C', 'LOCKED_CHEMICAL_STORE', 'FLAMMABLE_BUNKER')
  ),
  storage_location TEXT,
  initial_qty INTEGER NOT NULL DEFAULT 0 CHECK (initial_qty >= 0),
  remaining_qty INTEGER NOT NULL DEFAULT 0 CHECK (remaining_qty >= 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_minor >= 0),
  payment_method TEXT NOT NULL DEFAULT 'mpesa' CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'credit')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'NEAR_EXPIRY', 'EXPIRED', 'RECALLED', 'QUARANTINED', 'EXHAUSTED')
  ),
  recall_id TEXT,
  intake_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, product_id, batch_no, lot_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_agrovet_batches_fefo
  ON agrovet_batches (business_id, status, expiry_date ASC, remaining_qty DESC);

-- 5. Farmer Customer Records (linked to seasonal credit & harvest dates)
CREATE TABLE IF NOT EXISTS agrovet_farmers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  farmer_no TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  national_id_or_ref TEXT,
  ward_location TEXT,
  farm_size_acres_x100 INTEGER NOT NULL DEFAULT 100 CHECK (farm_size_acres_x100 >= 0),
  primary_crops TEXT,
  preferred_season TEXT NOT NULL DEFAULT 'LONG_RAINS_MAM' CHECK (
    preferred_season IN ('LONG_RAINS_MAM', 'SHORT_RAINS_OND', 'DRY_IRRIGATION', 'ALL_YEAR')
  ),
  expected_harvest_date TEXT,
  credit_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit_minor >= 0),
  outstanding_credit_minor INTEGER NOT NULL DEFAULT 0 CHECK (outstanding_credit_minor >= 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CREDIT_HOLD', 'INACTIVE')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, farmer_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_agrovet_farmers_biz
  ON agrovet_farmers (business_id, status, full_name ASC);

-- 6. Batch-to-Customer Sales Traceability
CREATE TABLE IF NOT EXISTS agrovet_sales (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sale_no TEXT NOT NULL,
  sale_date TEXT NOT NULL,
  product_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  lot_no TEXT NOT NULL DEFAULT '',
  farmer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_id_no TEXT,
  permit_ref_note TEXT,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  cogs_minor INTEGER NOT NULL DEFAULT 0 CHECK (cogs_minor >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'seasonal_credit')),
  season_code TEXT NOT NULL DEFAULT 'LONG_RAINS_MAM',
  credit_id TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, sale_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_agrovet_sales_batch
  ON agrovet_sales (business_id, batch_id, sale_date DESC);

CREATE INDEX IF NOT EXISTS idx_agrovet_sales_farmer
  ON agrovet_sales (business_id, farmer_id, sale_date DESC);

-- 7. Recall Management & Affected Customer Notifications
CREATE TABLE IF NOT EXISTS agrovet_recalls (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  recall_no TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  recall_date TEXT NOT NULL,
  recall_source TEXT NOT NULL DEFAULT 'SUPPLIER_NOTICE',
  recall_reason TEXT NOT NULL,
  affected_customers_count INTEGER NOT NULL DEFAULT 0,
  affected_qty INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RESOLVED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, recall_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_agrovet_recalls_biz
  ON agrovet_recalls (business_id, status, recall_date DESC);

CREATE TABLE IF NOT EXISTS agrovet_recall_notifications (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  recall_id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  farmer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  qty_bought INTEGER NOT NULL DEFAULT 0,
  returned_qty INTEGER NOT NULL DEFAULT 0,
  refund_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'CONTACTED', 'RETURNED_REPLACED', 'UNREACHABLE')
  ),
  return_journal_id TEXT,
  notes TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agrovet_recall_notif_lookup
  ON agrovet_recall_notifications (business_id, recall_id, status);

-- 8. Seasonal Credit Linked to Harvest Date + Repayments
CREATE TABLE IF NOT EXISTS agrovet_seasonal_credits (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  credit_no TEXT NOT NULL,
  farmer_id TEXT NOT NULL,
  sale_id TEXT,
  season_code TEXT NOT NULL,
  crop_name TEXT,
  issue_date TEXT NOT NULL,
  expected_harvest_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  principal_minor INTEGER NOT NULL DEFAULT 0 CHECK (principal_minor >= 0),
  paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'HARVEST_DUE', 'OVERDUE', 'SETTLED')
  ),
  last_payment_date TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, credit_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_agrovet_credits_harvest
  ON agrovet_seasonal_credits (business_id, status, expected_harvest_date ASC);

CREATE TABLE IF NOT EXISTS agrovet_credit_payments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  receipt_no TEXT NOT NULL,
  credit_id TEXT NOT NULL,
  farmer_id TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'bank')),
  payment_reference TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, receipt_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_agrovet_credit_payments_biz
  ON agrovet_credit_payments (business_id, credit_id, payment_date DESC);

-- 9. Batch Write-Offs (Expiry / Spoilage / Recall Disposal posted to 5105)
CREATE TABLE IF NOT EXISTS agrovet_batch_writeoffs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  writeoff_no TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  writeoff_date TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  loss_value_minor INTEGER NOT NULL DEFAULT 0,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('EXPIRED', 'DAMAGED', 'RECALLED_DISPOSAL', 'COLD_CHAIN_FAILURE')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, writeoff_no),
  UNIQUE (business_id, idempotency_key)
);

-- 10. Seasonal Planting-Cycle Demand Plans
CREATE TABLE IF NOT EXISTS agrovet_planting_plans (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  season_code TEXT NOT NULL,
  season_window TEXT NOT NULL CHECK (
    season_window IN ('LONG_RAINS_MAM', 'SHORT_RAINS_OND', 'DRY_IRRIGATION', 'ALL_YEAR')
  ),
  crop_name TEXT NOT NULL,
  target_acres_x100 INTEGER NOT NULL DEFAULT 0 CHECK (target_acres_x100 >= 0),
  product_id TEXT NOT NULL,
  planned_qty INTEGER NOT NULL DEFAULT 0 CHECK (planned_qty >= 0),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_agrovet_planting_plans_biz
  ON agrovet_planting_plans (business_id, season_window, updated_at DESC);
