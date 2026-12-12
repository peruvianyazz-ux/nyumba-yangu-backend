-- 0081_household_project_plans.sql
-- Household Project Plans: groceries, monthly provisioning, school shopping,
-- furniture, building projects, events, travel, and home improvement.
-- Minor-unit integer money, vendor preferences, transport estimates, recurring
-- schedules, completion tracking, effective-dated policy rules, and ledger linkage.

CREATE TABLE IF NOT EXISTS pf_project_plans (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  title TEXT NOT NULL,
  plan_type TEXT NOT NULL CHECK (
    plan_type IN (
      'groceries',
      'monthly_provisioning',
      'school_shopping',
      'furniture',
      'building_projects',
      'events',
      'travel',
      'home_improvement'
    )
  ),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('DRAFT', 'ACTIVE', 'IN_PROGRESS', 'COMPLETED', 'ARCHIVED')
  ),
  budget_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (budget_limit_minor >= 0),
  transport_est_minor INTEGER NOT NULL DEFAULT 0 CHECK (transport_est_minor >= 0),
  transport_actual_minor INTEGER NOT NULL DEFAULT 0 CHECK (transport_actual_minor >= 0),
  estimated_items_minor INTEGER NOT NULL DEFAULT 0 CHECK (estimated_items_minor >= 0),
  actual_items_minor INTEGER NOT NULL DEFAULT 0 CHECK (actual_items_minor >= 0),
  estimated_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (estimated_total_minor >= 0),
  actual_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (actual_total_minor >= 0),
  item_count INTEGER NOT NULL DEFAULT 0,
  purchased_count INTEGER NOT NULL DEFAULT 0,
  completion_bps INTEGER NOT NULL DEFAULT 0,
  budget_category TEXT NOT NULL,
  budget_period_ym TEXT NOT NULL,
  auto_reconcile_budget INTEGER NOT NULL DEFAULT 1 CHECK (auto_reconcile_budget IN (0, 1)),
  linked_wallet_id TEXT,
  target_date TEXT,
  recurrence_cadence TEXT NOT NULL DEFAULT 'NONE' CHECK (
    recurrence_cadence IN (
      'NONE',
      'WEEKLY',
      'BIWEEKLY',
      'MONTHLY',
      'QUARTERLY',
      'TERMLY',
      'YEARLY'
    )
  ),
  recurrence_interval_days INTEGER,
  next_run_date TEXT,
  last_generated_at TEXT,
  parent_plan_id TEXT,
  origin_county TEXT,
  origin_town TEXT,
  destination_county TEXT,
  destination_town TEXT,
  transport_mode TEXT DEFAULT 'matatu',
  round_trip INTEGER NOT NULL DEFAULT 1 CHECK (round_trip IN (0, 1)),
  notes TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_project_plans_household
  ON pf_project_plans (household_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_pf_project_plans_recurrence
  ON pf_project_plans (household_id, recurrence_cadence, next_run_date);

CREATE TABLE IF NOT EXISTS pf_project_plan_items (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  brand TEXT,
  category TEXT,
  quantity REAL NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit TEXT NOT NULL DEFAULT 'unit(s)',
  est_unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (est_unit_price_minor >= 0),
  actual_unit_price_minor INTEGER CHECK (actual_unit_price_minor IS NULL OR actual_unit_price_minor >= 0),
  est_line_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (est_line_total_minor >= 0),
  actual_line_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (actual_line_total_minor >= 0),
  preferred_vendor TEXT,
  vendor_listing_id TEXT,
  purchase_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    purchase_status IN ('pending', 'shortlisted', 'ordered', 'purchased', 'skipped')
  ),
  purchased_date TEXT,
  linked_tx_id TEXT,
  linked_journal_id TEXT,
  linked_purchase_id TEXT,
  notes TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pf_plan_items_plan
  ON pf_project_plan_items (household_id, plan_id, sort_order ASC, created_at ASC);

CREATE TABLE IF NOT EXISTS pf_project_plan_rules (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  rule_key TEXT NOT NULL,
  value_int INTEGER NOT NULL,
  unit TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (household_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_pf_plan_rules_lookup
  ON pf_project_plan_rules (household_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO pf_project_plan_rules (
  id, household_id, rule_key, value_int, unit, effective_from, effective_to,
  verification_status, notes, updated_by, created_at, updated_at
) VALUES
  (
    'pf_plan_rule_watch_bps_default',
    '__default__',
    'BUDGET_WATCH_THRESHOLD_BPS',
    8000,
    'bps',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Warning threshold (80.00% = 8000 bps) for household project budget utilization.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'pf_plan_rule_overrun_bps_default',
    '__default__',
    'BUDGET_OVERRUN_ALERT_BPS',
    10000,
    'bps',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Overrun threshold (100.00% = 10000 bps) for household project budget alerts.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'pf_plan_rule_transport_buf_default',
    '__default__',
    'TRANSPORT_CONTINGENCY_BPS',
    1000,
    'bps',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Recommended transport buffer contingency (10.00% = 1000 bps) on corridor estimates.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  ),
  (
    'pf_plan_rule_term_days_default',
    '__default__',
    'TERM_RECURRENCE_DAYS',
    90,
    'days',
    '2025-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Default Kenyan school-term recurrence spacing (90 days) when TERMLY cadence is selected.',
    'system',
    '2025-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  );

ALTER TABLE pf_transactions ADD COLUMN project_plan_id TEXT;
ALTER TABLE pf_transactions ADD COLUMN project_plan_item_id TEXT;

CREATE INDEX IF NOT EXISTS idx_pf_transactions_project_plan
  ON pf_transactions (household_id, project_plan_id, tx_date DESC);
