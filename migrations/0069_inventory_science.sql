-- 0069_inventory_science.sql
-- Inventory Science module:
-- 1) Effective-dated policy/cost/threshold rules (all seeded rows marked NEEDS_VERIFICATION)
-- 2) Precomputed per-SKU Inventory Science snapshots (EOQ, ROP, Safety Stock, Stockout/Excess probabilities,
--    Turnover, DIO, Carrying Cost, Dead-stock/Obsolescence risk, Expiry risk, Shrinkage rate, Supplier reliability)
-- All money amounts stored as integer minor units (*_minor); rates & probabilities in basis points (*_bps).
-- Heavy statistical math executes client-side in Web Worker; Worker stores/serves bounded snapshots & draft POs.

CREATE TABLE IF NOT EXISTS inventory_science_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'ORDERING_COST_MINOR',
      'ANNUAL_CARRYING_COST_BPS',
      'TARGET_SERVICE_LEVEL_BPS',
      'DEAD_STOCK_DAYS',
      'EXPIRY_WARNING_DAYS',
      'EXCESS_COVER_DAYS',
      'DEFAULT_LEAD_TIME_DAYS',
      'ANALYSIS_WINDOW_DAYS',
      'MIN_SAMPLE_DAYS'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('minor', 'bps', 'days', 'count')),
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

CREATE INDEX IF NOT EXISTS idx_inv_science_rules_lookup
  ON inventory_science_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_ord_' || b.id, b.id, '*', 'ORDERING_COST_MINOR', 50000, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default fixed ordering & admin cost per PO (KES 500.00) used in EOQ formula.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_car_' || b.id, b.id, '*', 'ANNUAL_CARRYING_COST_BPS', 2400, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default annual inventory carrying cost rate (24.00% = 2400 bps covering capital, storage, insurance).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_srv_' || b.id, b.id, '*', 'TARGET_SERVICE_LEVEL_BPS', 9500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default cycle service level target (95.00% = 9500 bps) for safety stock z-score.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_dead_' || b.id, b.id, '*', 'DEAD_STOCK_DAYS', 90, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Days without sale or excess cover threshold for dead-stock & obsolescence risk.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_exp_' || b.id, b.id, '*', 'EXPIRY_WARNING_DAYS', 30, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Near-expiry horizon in days for batch expiry exposure scoring.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_exc_' || b.id, b.id, '*', 'EXCESS_COVER_DAYS', 60, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Target cover window in days above which stock is evaluated for excess probability.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_lt_' || b.id, b.id, '*', 'DEFAULT_LEAD_TIME_DAYS', 7, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Fallback supplier lead time in days when observed GRN/PO lead-time sample size is zero.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_win_' || b.id, b.id, '*', 'ANALYSIS_WINDOW_DAYS', 90, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default lookback calendar window in days for demand and shrinkage sampling.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO inventory_science_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'isr_min_' || b.id, b.id, '*', 'MIN_SAMPLE_DAYS', 7, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum observed calendar days required before emitting probabilistic stockout messages.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS inventory_science_snapshots (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  sku_id TEXT NOT NULL,
  sku_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  as_of_date TEXT NOT NULL,
  sample_start_date TEXT NOT NULL,
  sample_end_date TEXT NOT NULL,
  sample_days INTEGER NOT NULL DEFAULT 0,
  demand_observations INTEGER NOT NULL DEFAULT 0,
  lead_time_observations INTEGER NOT NULL DEFAULT 0,
  shrinkage_observations INTEGER NOT NULL DEFAULT 0,
  qty_on_hand REAL NOT NULL DEFAULT 0,
  available_qty REAL NOT NULL DEFAULT 0,
  open_po_qty REAL NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  stock_value_minor INTEGER NOT NULL DEFAULT 0,
  mean_daily_demand REAL NOT NULL DEFAULT 0,
  demand_stddev REAL NOT NULL DEFAULT 0,
  mean_lead_time_days REAL NOT NULL DEFAULT 0,
  lead_time_stddev_days REAL NOT NULL DEFAULT 0,
  eoq REAL NOT NULL DEFAULT 0,
  safety_stock REAL NOT NULL DEFAULT 0,
  reorder_point REAL NOT NULL DEFAULT 0,
  stockout_prob_bps INTEGER,
  excess_prob_bps INTEGER,
  inventory_turnover REAL,
  days_inventory_outstanding REAL,
  carrying_cost_annual_minor INTEGER NOT NULL DEFAULT 0,
  carrying_cost_period_minor INTEGER NOT NULL DEFAULT 0,
  dead_stock_risk_tier TEXT NOT NULL DEFAULT 'NONE'
    CHECK (dead_stock_risk_tier IN ('NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  dead_stock_risk_bps INTEGER NOT NULL DEFAULT 0,
  dead_stock_value_minor INTEGER NOT NULL DEFAULT 0,
  days_since_last_sale INTEGER,
  expiry_risk_tier TEXT NOT NULL DEFAULT 'NONE'
    CHECK (expiry_risk_tier IN ('NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  expiry_at_risk_qty REAL NOT NULL DEFAULT 0,
  expiry_at_risk_value_minor INTEGER NOT NULL DEFAULT 0,
  earliest_expiry_date TEXT,
  shrinkage_rate_bps INTEGER,
  shrinkage_qty REAL NOT NULL DEFAULT 0,
  shrinkage_loss_minor INTEGER NOT NULL DEFAULT 0,
  supplier_id TEXT,
  supplier_name TEXT,
  supplier_reliability_bps INTEGER,
  supplier_on_time_bps INTEGER,
  supplier_accuracy_bps INTEGER,
  stockout_message TEXT,
  excess_message TEXT,
  recommendation_action TEXT NOT NULL DEFAULT 'HOLD'
    CHECK (
      recommendation_action IN (
        'REORDER',
        'EXPEDITE',
        'CLEARANCE_DISCOUNT',
        'EXPIRY_DISPOSAL_RISK',
        'INVESTIGATE_SHRINKAGE',
        'HOLD',
        'INSUFFICIENT_DATA'
      )
    ),
  suggested_order_qty REAL NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  computed_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, warehouse_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_inv_science_snap_lookup
  ON inventory_science_snapshots (business_id, branch_id, warehouse_id, stockout_prob_bps DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_inv_science_snap_sku
  ON inventory_science_snapshots (business_id, sku_id, updated_at DESC);
