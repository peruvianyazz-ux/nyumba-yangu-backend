-- 0084_entitlements_subscription_engine.sql
-- Data-driven Entitlements, Plans, Per-Seat/Branch/Terminal Pricing, Add-on Modules,
-- Usage Metering, Trials, Proration, Grace Periods, Suspension/Reactivation,
-- Cancellation, Refunds, Discounts, Tax Policies, and Full Subscription History.

-- 1. Seed Tenant SaaS Subscription Expense account (5232) on existing businesses
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at
)
SELECT
  b.id,
  '5232',
  'POS & ERP Subscription Expense',
  'EXPENSE',
  'DEBIT',
  'DEBIT',
  '5205',
  3,
  'operating_expense',
  'core',
  '["core","saas","subscription"]',
  1,
  1,
  1,
  b.created_at
FROM businesses b;

-- 2. Effective-dated Subscription Plan Catalog (pricing & lifecycle changes require zero code changes)
CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  plan_code TEXT NOT NULL,
  label TEXT NOT NULL,
  tagline TEXT,
  tier_rank INTEGER NOT NULL DEFAULT 0,
  billing_currency TEXT NOT NULL DEFAULT 'KES',
  monthly_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (monthly_price_minor >= 0),
  annual_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (annual_price_minor >= 0),
  per_branch_monthly_minor INTEGER NOT NULL DEFAULT 0 CHECK (per_branch_monthly_minor >= 0),
  per_branch_annual_minor INTEGER NOT NULL DEFAULT 0 CHECK (per_branch_annual_minor >= 0),
  per_terminal_monthly_minor INTEGER NOT NULL DEFAULT 0 CHECK (per_terminal_monthly_minor >= 0),
  per_terminal_annual_minor INTEGER NOT NULL DEFAULT 0 CHECK (per_terminal_annual_minor >= 0),
  per_employee_monthly_minor INTEGER NOT NULL DEFAULT 0 CHECK (per_employee_monthly_minor >= 0),
  per_employee_annual_minor INTEGER NOT NULL DEFAULT 0 CHECK (per_employee_annual_minor >= 0),
  trial_days INTEGER NOT NULL DEFAULT 30 CHECK (trial_days >= 0),
  grace_days INTEGER NOT NULL DEFAULT 3 CHECK (grace_days >= 0),
  offline_grace_days INTEGER NOT NULL DEFAULT 3 CHECK (offline_grace_days >= 0),
  sync_interval_min INTEGER NOT NULL DEFAULT 60 CHECK (sync_interval_min >= 1),
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'VERIFIED'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (plan_code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_subscription_plans_lookup
  ON subscription_plans (plan_code, active, effective_from DESC);

INSERT OR IGNORE INTO subscription_plans (
  id, plan_code, label, tagline, tier_rank, billing_currency,
  monthly_price_minor, annual_price_minor,
  per_branch_monthly_minor, per_branch_annual_minor,
  per_terminal_monthly_minor, per_terminal_annual_minor,
  per_employee_monthly_minor, per_employee_annual_minor,
  trial_days, grace_days, offline_grace_days, sync_interval_min,
  is_public, effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
) VALUES
  ('plan_free_2025', 'free', 'Free', 'Single user starter POS with 30-day Growth trial', 0, 'KES',
   0, 0, 50000, 500000, 20000, 200000, 10000, 100000,
   30, 3, 3, 60, 1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Baseline free plan; per-seat rates marked NEEDS_VERIFICATION.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('plan_starter_2025', 'starter', 'Starter', 'Growing shops, salons, electronics & neighborhood counters', 1, 'KES',
   50000, 500000, 40000, 400000, 15000, 150000, 10000, 100000,
   30, 3, 3, 30, 1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Starter plan (KES 500/mo); incremental seat rates NEEDS_VERIFICATION.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('plan_growth_2025', 'growth', 'Growth', 'Multi-counter minimarts, agrovets, pharmacies & hospitality', 2, 'KES',
   200000, 2000000, 35000, 350000, 15000, 150000, 8000, 80000,
   30, 3, 3, 10, 1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Growth plan (KES 2,000/mo) with eTIMS included; seat rates NEEDS_VERIFICATION.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('plan_business_2025', 'business', 'Business', 'High-volume supermarkets, hardware yards & wholesalers', 3, 'KES',
   450000, 4500000, 30000, 300000, 12000, 120000, 6000, 60000,
   30, 5, 5, 5, 1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Business plan (KES 4,500/mo); incremental seat rates NEEDS_VERIFICATION.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'),
  ('plan_enterprise_2025', 'enterprise', 'Enterprise', 'Unlimited SKUs, tills, staff & branches for national chains', 4, 'KES',
   1000000, 10000000, 0, 0, 0, 0, 0, 0,
   30, 7, 7, 1, 1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Enterprise plan (KES 10,000/mo) with unlimited base seats.', 'system', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');

-- 3. Effective-dated Plan Entitlements (feature flags + numeric allowances)
CREATE TABLE IF NOT EXISTS plan_entitlements (
  id TEXT PRIMARY KEY,
  plan_code TEXT NOT NULL,
  entitlement_key TEXT NOT NULL,
  value_type TEXT NOT NULL CHECK (value_type IN ('boolean', 'limit', 'string', 'json')),
  bool_value INTEGER CHECK (bool_value IN (0, 1)),
  limit_value INTEGER,
  text_value TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at TEXT NOT NULL,
  UNIQUE (plan_code, entitlement_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_plan_entitlements_lookup
  ON plan_entitlements (plan_code, active, effective_from DESC);

-- Numeric allowances per plan (NULL limit_value = unlimited)
INSERT OR IGNORE INTO plan_entitlements (
  id, plan_code, entitlement_key, value_type, bool_value, limit_value, text_value, effective_from, effective_to, active, updated_at
) VALUES
  -- FREE
  ('pe_free_max_skus', 'free', 'max_skus', 'limit', NULL, 120, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_inc_branches', 'free', 'included_branches', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_max_branches', 'free', 'max_branches', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_inc_terminals', 'free', 'included_terminals', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_max_terminals', 'free', 'max_terminals', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_inc_employees', 'free', 'included_employees', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_max_employees', 'free', 'max_employees', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_max_managers', 'free', 'max_managers', 'limit', NULL, 0, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_storage_bytes', 'free', 'storage_bytes', 'limit', NULL, 26214400, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_max_file_bytes', 'free', 'max_file_bytes', 'limit', NULL, 2097152, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),

  -- STARTER
  ('pe_starter_max_skus', 'starter', 'max_skus', 'limit', NULL, 1000, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_inc_branches', 'starter', 'included_branches', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_max_branches', 'starter', 'max_branches', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_inc_terminals', 'starter', 'included_terminals', 'limit', NULL, 3, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_max_terminals', 'starter', 'max_terminals', 'limit', NULL, 3, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_inc_employees', 'starter', 'included_employees', 'limit', NULL, 5, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_max_employees', 'starter', 'max_employees', 'limit', NULL, 5, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_max_managers', 'starter', 'max_managers', 'limit', NULL, 0, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_storage_bytes', 'starter', 'storage_bytes', 'limit', NULL, 262144000, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_max_file_bytes', 'starter', 'max_file_bytes', 'limit', NULL, 5242880, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),

  -- GROWTH
  ('pe_growth_max_skus', 'growth', 'max_skus', 'limit', NULL, 3500, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_inc_branches', 'growth', 'included_branches', 'limit', NULL, 2, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_max_branches', 'growth', 'max_branches', 'limit', NULL, 2, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_inc_terminals', 'growth', 'included_terminals', 'limit', NULL, 6, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_max_terminals', 'growth', 'max_terminals', 'limit', NULL, 6, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_inc_employees', 'growth', 'included_employees', 'limit', NULL, 10, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_max_employees', 'growth', 'max_employees', 'limit', NULL, 10, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_max_managers', 'growth', 'max_managers', 'limit', NULL, 1, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_storage_bytes', 'growth', 'storage_bytes', 'limit', NULL, 2147483648, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_max_file_bytes', 'growth', 'max_file_bytes', 'limit', NULL, 10485760, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),

  -- BUSINESS
  ('pe_business_max_skus', 'business', 'max_skus', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_inc_branches', 'business', 'included_branches', 'limit', NULL, 5, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_max_branches', 'business', 'max_branches', 'limit', NULL, 5, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_inc_terminals', 'business', 'included_terminals', 'limit', NULL, 15, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_max_terminals', 'business', 'max_terminals', 'limit', NULL, 15, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_inc_employees', 'business', 'included_employees', 'limit', NULL, 25, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_max_employees', 'business', 'max_employees', 'limit', NULL, 25, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_max_managers', 'business', 'max_managers', 'limit', NULL, 2, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_storage_bytes', 'business', 'storage_bytes', 'limit', NULL, 10737418240, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_max_file_bytes', 'business', 'max_file_bytes', 'limit', NULL, 20971520, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),

  -- ENTERPRISE
  ('pe_enterprise_max_skus', 'enterprise', 'max_skus', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_inc_branches', 'enterprise', 'included_branches', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_max_branches', 'enterprise', 'max_branches', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_inc_terminals', 'enterprise', 'included_terminals', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_max_terminals', 'enterprise', 'max_terminals', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_inc_employees', 'enterprise', 'included_employees', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_max_employees', 'enterprise', 'max_employees', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_max_managers', 'enterprise', 'max_managers', 'limit', NULL, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_storage_bytes', 'enterprise', 'storage_bytes', 'limit', NULL, 53687091200, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_max_file_bytes', 'enterprise', 'max_file_bytes', 'limit', NULL, 52428800, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z');

-- Feature gates & ERP module grants per plan
INSERT OR IGNORE INTO plan_entitlements (
  id, plan_code, entitlement_key, value_type, bool_value, limit_value, text_value, effective_from, effective_to, active, updated_at
) VALUES
  -- FREE gates & modules
  ('pe_free_wa', 'free', 'gate.whatsapp_receipt_sharing', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_lowstock', 'free', 'gate.low_stock_alerts', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_shift', 'free', 'gate.shift_audit_logs', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_credit', 'free', 'gate.credit_ledger_mode', 'string', NULL, NULL, 'read_only', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_stk', 'free', 'gate.daraja_stk_push', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_batch', 'free', 'gate.batch_expiry_tracking', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_profit', 'free', 'gate.profit_analytics', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_po', 'free', 'gate.purchase_orders', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_etims', 'free', 'gate.kra_etims', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_wholesale', 'free', 'gate.wholesale_tiered_pricing', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_transfers', 'free', 'gate.multi_branch_transfers', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_connectors', 'free', 'gate.erp_connectors', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_erp_tier', 'free', 'gate.erp_tier_access', 'string', NULL, NULL, 'preview', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_csv', 'free', 'gate.erp_csv_reconcile', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_loan', 'free', 'gate.erp_loan_dossier', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_ro_staff', 'free', 'gate.erp_readonly_staff', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_pos', 'free', 'module.pos', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_inv', 'free', 'module.inventory_science', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_wh', 'free', 'module.warehouse', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_proc', 'free', 'module.procurement', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_crm', 'free', 'module.crm_loyalty', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_pay', 'free', 'module.payroll_hr', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_bom', 'free', 'module.manufacturing_bom', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_anl', 'free', 'module.analytics_forecast', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_sim', 'free', 'module.simulation_lab', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_free_m_api', 'free', 'module.api_webhooks', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),

  -- STARTER
  ('pe_starter_wa', 'starter', 'gate.whatsapp_receipt_sharing', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_lowstock', 'starter', 'gate.low_stock_alerts', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_shift', 'starter', 'gate.shift_audit_logs', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_credit', 'starter', 'gate.credit_ledger_mode', 'string', NULL, NULL, 'full', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_stk', 'starter', 'gate.daraja_stk_push', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_batch', 'starter', 'gate.batch_expiry_tracking', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_profit', 'starter', 'gate.profit_analytics', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_po', 'starter', 'gate.purchase_orders', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_etims', 'starter', 'gate.kra_etims', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_wholesale', 'starter', 'gate.wholesale_tiered_pricing', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_transfers', 'starter', 'gate.multi_branch_transfers', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_connectors', 'starter', 'gate.erp_connectors', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_erp_tier', 'starter', 'gate.erp_tier_access', 'string', NULL, NULL, 'starter_taste', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_csv', 'starter', 'gate.erp_csv_reconcile', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_loan', 'starter', 'gate.erp_loan_dossier', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_ro_staff', 'starter', 'gate.erp_readonly_staff', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_pos', 'starter', 'module.pos', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_inv', 'starter', 'module.inventory_science', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_wh', 'starter', 'module.warehouse', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_proc', 'starter', 'module.procurement', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_crm', 'starter', 'module.crm_loyalty', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_pay', 'starter', 'module.payroll_hr', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_bom', 'starter', 'module.manufacturing_bom', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_anl', 'starter', 'module.analytics_forecast', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_sim', 'starter', 'module.simulation_lab', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_starter_m_api', 'starter', 'module.api_webhooks', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),

  -- GROWTH
  ('pe_growth_wa', 'growth', 'gate.whatsapp_receipt_sharing', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_lowstock', 'growth', 'gate.low_stock_alerts', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_shift', 'growth', 'gate.shift_audit_logs', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_credit', 'growth', 'gate.credit_ledger_mode', 'string', NULL, NULL, 'full', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_stk', 'growth', 'gate.daraja_stk_push', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_batch', 'growth', 'gate.batch_expiry_tracking', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_profit', 'growth', 'gate.profit_analytics', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_po', 'growth', 'gate.purchase_orders', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_etims', 'growth', 'gate.kra_etims', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_wholesale', 'growth', 'gate.wholesale_tiered_pricing', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_transfers', 'growth', 'gate.multi_branch_transfers', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_connectors', 'growth', 'gate.erp_connectors', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_erp_tier', 'growth', 'gate.erp_tier_access', 'string', NULL, NULL, 'growth_statements', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_csv', 'growth', 'gate.erp_csv_reconcile', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_loan', 'growth', 'gate.erp_loan_dossier', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_ro_staff', 'growth', 'gate.erp_readonly_staff', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_pos', 'growth', 'module.pos', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_inv', 'growth', 'module.inventory_science', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_wh', 'growth', 'module.warehouse', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_proc', 'growth', 'module.procurement', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_crm', 'growth', 'module.crm_loyalty', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_pay', 'growth', 'module.payroll_hr', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_bom', 'growth', 'module.manufacturing_bom', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_anl', 'growth', 'module.analytics_forecast', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_sim', 'growth', 'module.simulation_lab', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_growth_m_api', 'growth', 'module.api_webhooks', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),

  -- BUSINESS
  ('pe_business_wa', 'business', 'gate.whatsapp_receipt_sharing', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_lowstock', 'business', 'gate.low_stock_alerts', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_shift', 'business', 'gate.shift_audit_logs', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_credit', 'business', 'gate.credit_ledger_mode', 'string', NULL, NULL, 'full', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_stk', 'business', 'gate.daraja_stk_push', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_batch', 'business', 'gate.batch_expiry_tracking', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_profit', 'business', 'gate.profit_analytics', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_po', 'business', 'gate.purchase_orders', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_etims', 'business', 'gate.kra_etims', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_wholesale', 'business', 'gate.wholesale_tiered_pricing', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_transfers', 'business', 'gate.multi_branch_transfers', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_connectors', 'business', 'gate.erp_connectors', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_erp_tier', 'business', 'gate.erp_tier_access', 'string', NULL, NULL, 'enterprise_actuarial', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_csv', 'business', 'gate.erp_csv_reconcile', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_loan', 'business', 'gate.erp_loan_dossier', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_ro_staff', 'business', 'gate.erp_readonly_staff', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_pos', 'business', 'module.pos', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_inv', 'business', 'module.inventory_science', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_wh', 'business', 'module.warehouse', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_proc', 'business', 'module.procurement', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_crm', 'business', 'module.crm_loyalty', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_pay', 'business', 'module.payroll_hr', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_bom', 'business', 'module.manufacturing_bom', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_anl', 'business', 'module.analytics_forecast', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_sim', 'business', 'module.simulation_lab', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_business_m_api', 'business', 'module.api_webhooks', 'boolean', 0, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),

  -- ENTERPRISE
  ('pe_enterprise_wa', 'enterprise', 'gate.whatsapp_receipt_sharing', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_lowstock', 'enterprise', 'gate.low_stock_alerts', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_shift', 'enterprise', 'gate.shift_audit_logs', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_credit', 'enterprise', 'gate.credit_ledger_mode', 'string', NULL, NULL, 'full', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_stk', 'enterprise', 'gate.daraja_stk_push', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_batch', 'enterprise', 'gate.batch_expiry_tracking', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_profit', 'enterprise', 'gate.profit_analytics', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_po', 'enterprise', 'gate.purchase_orders', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_etims', 'enterprise', 'gate.kra_etims', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_wholesale', 'enterprise', 'gate.wholesale_tiered_pricing', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_transfers', 'enterprise', 'gate.multi_branch_transfers', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_connectors', 'enterprise', 'gate.erp_connectors', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_erp_tier', 'enterprise', 'gate.erp_tier_access', 'string', NULL, NULL, 'enterprise_actuarial', '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_csv', 'enterprise', 'gate.erp_csv_reconcile', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_loan', 'enterprise', 'gate.erp_loan_dossier', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_ro_staff', 'enterprise', 'gate.erp_readonly_staff', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_pos', 'enterprise', 'module.pos', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_inv', 'enterprise', 'module.inventory_science', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_wh', 'enterprise', 'module.warehouse', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_proc', 'enterprise', 'module.procurement', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_crm', 'enterprise', 'module.crm_loyalty', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_pay', 'enterprise', 'module.payroll_hr', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_bom', 'enterprise', 'module.manufacturing_bom', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_anl', 'enterprise', 'module.analytics_forecast', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_sim', 'enterprise', 'module.simulation_lab', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z'),
  ('pe_enterprise_m_api', 'enterprise', 'module.api_webhooks', 'boolean', 1, NULL, NULL, '2025-01-01', NULL, 1, '2025-01-01T00:00:00Z');

-- 4. Effective-dated Per-Vertical SKU Caps (replaces hardcoded vertical cap dicts)
CREATE TABLE IF NOT EXISTS plan_vertical_sku_caps (
  id TEXT PRIMARY KEY,
  plan_code TEXT NOT NULL,
  business_type TEXT NOT NULL,
  max_skus INTEGER,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at TEXT NOT NULL,
  UNIQUE (plan_code, business_type, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_plan_vertical_sku_caps_lookup
  ON plan_vertical_sku_caps (plan_code, business_type, effective_from DESC);

INSERT OR IGNORE INTO plan_vertical_sku_caps (
  id, plan_code, business_type, max_skus, effective_from, effective_to, active, updated_at
)
SELECT
  'pvsc_' || btc.tier || '_' || REPLACE(LOWER(btc.business_type), ' ', '_'),
  btc.tier,
  btc.business_type,
  btc.max_skus,
  '2025-01-01',
  NULL,
  1,
  btc.updated_at
FROM business_type_configs btc;

-- 5. Effective-dated Add-on Modules Catalog (integer minor units)
CREATE TABLE IF NOT EXISTS subscription_addons (
  id TEXT PRIMARY KEY,
  addon_code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  billing_unit TEXT NOT NULL DEFAULT 'flat' CHECK (billing_unit IN ('flat', 'per_unit')),
  monthly_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (monthly_price_minor >= 0),
  annual_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (annual_price_minor >= 0),
  grants_json TEXT NOT NULL,
  min_plan_rank INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at TEXT NOT NULL,
  UNIQUE (addon_code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_subscription_addons_lookup
  ON subscription_addons (addon_code, active, effective_from DESC);

INSERT OR IGNORE INTO subscription_addons (
  id, addon_code, name, description, billing_unit, monthly_price_minor, annual_price_minor,
  grants_json, min_plan_rank, effective_from, effective_to, verification_status, active, updated_at
) VALUES
  ('addon_kra_etims_2025', 'kra_etims', 'KRA eTIMS OSCU/VSCU Module',
   'Full KRA eTIMS receipt fiscalization, credit notes & invoice QR signing on any plan.',
   'flat', 100000, 1000000,
   '{"feature_flags":{"gate.kra_etims":true},"modules":["etims"]}',
   0, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '2025-01-01T00:00:00Z'),
  ('addon_extra_storage_10gb_2025', 'extra_storage_10gb', 'Extra Cloud Storage (+10 GiB)',
   'Adds 10 GiB tenant document & media storage per unit.',
   'per_unit', 30000, 300000,
   '{"allowance_deltas":{"storage_bytes":10737418240}}',
   0, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '2025-01-01T00:00:00Z'),
  ('addon_payroll_hr_2025', 'payroll_hr', 'Kenya Payroll & Statutory HR',
   'Unlocks Payroll, PAYE, NSSF, SHIF & Housing Levy compliance engine.',
   'flat', 120000, 1200000,
   '{"feature_flags":{"module.payroll_hr":true},"modules":["payroll_hr"]}',
   1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '2025-01-01T00:00:00Z'),
  ('addon_mfg_bom_2025', 'manufacturing_bom', 'Manufacturing & Multi-Level BOM',
   'Unlocks bill-of-materials, WIP job costing & production variance journals.',
   'flat', 150000, 1500000,
   '{"feature_flags":{"module.manufacturing_bom":true},"modules":["manufacturing_bom"]}',
   1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '2025-01-01T00:00:00Z'),
  ('addon_erp_connectors_2025', 'erp_connectors', 'ERP & API Webhook Connectors',
   'Unlocks external accounting exports, REST webhooks & API sync connectors.',
   'flat', 250000, 2500000,
   '{"feature_flags":{"gate.erp_connectors":true,"module.api_webhooks":true},"modules":["api_webhooks","erp_connectors"]}',
   1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '2025-01-01T00:00:00Z'),
  ('addon_wholesale_2025', 'wholesale_tiered_pricing', 'Wholesale & B2B Tiered Pricing',
   'Unlocks customer-group tiered wholesale pricing & multi-branch stock transfers.',
   'flat', 100000, 1000000,
   '{"feature_flags":{"gate.wholesale_tiered_pricing":true,"gate.multi_branch_transfers":true},"modules":["wholesale"]}',
   1, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '2025-01-01T00:00:00Z');

-- 6. Effective-dated Subscription Tax & Lifecycle Policy Rules (never hardcode tax rates)
CREATE TABLE IF NOT EXISTS subscription_billing_rules (
  id TEXT PRIMARY KEY,
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'SUBSCRIPTION_TAX_APPLICABLE_FLAG',
      'SUBSCRIPTION_TAX_TY_CD',
      'DEFAULT_TRIAL_DAYS',
      'DEFAULT_GRACE_DAYS',
      'PRORATION_MIN_CHARGE_MINOR',
      'AUTO_SUSPEND_AFTER_GRACE_FLAG',
      'MONTHLY_CYCLE_DAYS',
      'ANNUAL_CYCLE_DAYS'
    )
  ),
  value_int INTEGER,
  value_text TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_subscription_billing_rules_lookup
  ON subscription_billing_rules (rule_key, active, effective_from DESC);

INSERT OR IGNORE INTO subscription_billing_rules (
  id, rule_key, value_int, value_text, effective_from, effective_to, verification_status, active, notes, updated_at
) VALUES
  ('sbr_tax_flag', 'SUBSCRIPTION_TAX_APPLICABLE_FLAG', 0, '0', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '1 = apply effective tax_rate_rules VAT on SaaS subscriptions; 0 = disabled pending tax verification.', '2025-01-01T00:00:00Z'),
  ('sbr_tax_code', 'SUBSCRIPTION_TAX_TY_CD', NULL, 'B', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'tax_rate_rules code for SaaS VAT lookup when SUBSCRIPTION_TAX_APPLICABLE_FLAG = 1.', '2025-01-01T00:00:00Z'),
  ('sbr_trial_days', 'DEFAULT_TRIAL_DAYS', 30, '30', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default free trial window in days.', '2025-01-01T00:00:00Z'),
  ('sbr_grace_days', 'DEFAULT_GRACE_DAYS', 3, '3', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default post-expiry grace window in days before downgrade/suspension.', '2025-01-01T00:00:00Z'),
  ('sbr_proration_min', 'PRORATION_MIN_CHARGE_MINOR', 100, '100', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum positive proration charge in minor units (100 = KES 1.00).', '2025-01-01T00:00:00Z'),
  ('sbr_auto_suspend', 'AUTO_SUSPEND_AFTER_GRACE_FLAG', 0, '0', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, '0 = non-destructive downgrade to free baseline after grace; 1 = suspend business after grace.', '2025-01-01T00:00:00Z'),
  ('sbr_monthly_days', 'MONTHLY_CYCLE_DAYS', 30, '30', '2025-01-01', NULL, 'VERIFIED', 1, 'Standard monthly billing period length in days.', '2025-01-01T00:00:00Z'),
  ('sbr_annual_days', 'ANNUAL_CYCLE_DAYS', 365, '365', '2025-01-01', NULL, 'VERIFIED', 1, 'Standard annual billing period length in days.', '2025-01-01T00:00:00Z');

-- 7. Discounts & Promo Coupons (percentage in bps or fixed amount_minor, effective-dated)
CREATE TABLE IF NOT EXISTS subscription_discounts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  business_id TEXT NOT NULL DEFAULT '*',
  name TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed_minor')),
  discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (discount_bps >= 0 AND discount_bps <= 10000),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  duration_cycles INTEGER,
  max_redemptions INTEGER,
  redemptions_count INTEGER NOT NULL DEFAULT 0 CHECK (redemptions_count >= 0),
  applicable_plans_json TEXT,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscription_discounts_code
  ON subscription_discounts (code, active, valid_from DESC);

CREATE TABLE IF NOT EXISTS business_discount_redemptions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  discount_id TEXT NOT NULL,
  discount_code TEXT NOT NULL,
  invoice_id TEXT,
  applied_amount_minor INTEGER NOT NULL DEFAULT 0,
  redeemed_by TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_biz_discount_redemptions_biz
  ON business_discount_redemptions (business_id, created_at DESC);

-- 8. Business Subscription State (tenancy: business_id + branch_id)
CREATE TABLE IF NOT EXISTS business_subscriptions (
  business_id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  plan_code TEXT NOT NULL DEFAULT 'free',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('TRIAL', 'ACTIVE', 'GRACE_PERIOD', 'SUSPENDED', 'CANCELLED', 'PAST_DUE', 'DOWNGRADED')
  ),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
  purchased_branches INTEGER NOT NULL DEFAULT 0 CHECK (purchased_branches >= 0),
  purchased_terminals INTEGER NOT NULL DEFAULT 0 CHECK (purchased_terminals >= 0),
  purchased_employees INTEGER NOT NULL DEFAULT 0 CHECK (purchased_employees >= 0),
  trial_started_at TEXT,
  trial_ends_at TEXT,
  trial_plan_code TEXT,
  current_period_start TEXT,
  current_period_end TEXT,
  grace_ends_at TEXT,
  suspended_at TEXT,
  suspension_reason TEXT,
  suspended_by TEXT,
  cancelled_at TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0, 1)),
  cancellation_reason TEXT,
  discount_code TEXT,
  discount_cycles_remaining INTEGER,
  credit_balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_balance_minor >= 0),
  auto_renew INTEGER NOT NULL DEFAULT 1 CHECK (auto_renew IN (0, 1)),
  last_invoice_id TEXT,
  last_evaluated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_business_subscriptions_status
  ON business_subscriptions (status, plan_code, current_period_end);

-- 9. Business Active Add-on Modules
CREATE TABLE IF NOT EXISTS business_subscription_addons (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  addon_code TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'GRACE_PERIOD', 'CANCELLED', 'EXPIRED', 'SUSPENDED')
  ),
  source TEXT NOT NULL DEFAULT 'addon_paid' CHECK (
    source IN ('addon_paid', 'admin_override', 'plan_included')
  ),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  started_at TEXT NOT NULL,
  expires_at TEXT,
  cancelled_at TEXT,
  override_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, addon_code)
);

CREATE INDEX IF NOT EXISTS idx_biz_sub_addons_biz_status
  ON business_subscription_addons (business_id, status, expires_at);

-- 10. O(1) Bounded Usage Metering Snapshot + Idempotent Events
CREATE TABLE IF NOT EXISTS business_usage_meters (
  business_id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  skus_used INTEGER NOT NULL DEFAULT 0 CHECK (skus_used >= 0),
  branches_used INTEGER NOT NULL DEFAULT 1 CHECK (branches_used >= 0),
  terminals_used INTEGER NOT NULL DEFAULT 1 CHECK (terminals_used >= 0),
  employees_used INTEGER NOT NULL DEFAULT 1 CHECK (employees_used >= 0),
  managers_used INTEGER NOT NULL DEFAULT 0 CHECK (managers_used >= 0),
  storage_bytes_used INTEGER NOT NULL DEFAULT 0 CHECK (storage_bytes_used >= 0),
  etims_submissions_month INTEGER NOT NULL DEFAULT 0 CHECK (etims_submissions_month >= 0),
  etims_period_ym TEXT,
  last_metered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_meter_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  metric_key TEXT NOT NULL CHECK (
    metric_key IN (
      'skus_used',
      'branches_used',
      'terminals_used',
      'employees_used',
      'managers_used',
      'storage_bytes_used',
      'etims_submissions_month'
    )
  ),
  delta INTEGER NOT NULL,
  new_value INTEGER NOT NULL CHECK (new_value >= 0),
  source TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_usage_meter_events_biz_created
  ON usage_meter_events (business_id, created_at DESC);

-- 11. Subscription Invoices, Itemized Lines, Refunds & Full Lifecycle History (minor units)
CREATE TABLE IF NOT EXISTS subscription_invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  invoice_no TEXT NOT NULL,
  invoice_type TEXT NOT NULL CHECK (
    invoice_type IN (
      'NEW_SUBSCRIPTION',
      'RENEWAL',
      'UPGRADE_PRORATION',
      'DOWNGRADE_ADJUSTMENT',
      'SEAT_CHANGE',
      'ADDON_PURCHASE',
      'REACTIVATION'
    )
  ),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED')
  ),
  plan_code TEXT NOT NULL,
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  currency TEXT NOT NULL DEFAULT 'KES',
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  proration_credit_minor INTEGER NOT NULL DEFAULT 0 CHECK (proration_credit_minor >= 0),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  applied_credit_balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (applied_credit_balance_minor >= 0),
  tax_rule_id TEXT,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  discount_code TEXT,
  payment_method TEXT NOT NULL DEFAULT 'mpesa_stk',
  external_ref TEXT,
  period_start TEXT,
  period_end TEXT,
  tenant_journal_id TEXT,
  platform_journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  notes TEXT,
  paid_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_sub_invoices_biz_created
  ON subscription_invoices (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS subscription_invoice_lines (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  line_type TEXT NOT NULL CHECK (
    line_type IN (
      'PLAN_BASE',
      'EXTRA_BRANCHES',
      'EXTRA_TERMINALS',
      'EXTRA_EMPLOYEES',
      'ADDON',
      'PRORATION_CREDIT',
      'PRORATION_CHARGE',
      'DISCOUNT',
      'TAX',
      'CREDIT_BALANCE_APPLIED'
    )
  ),
  item_code TEXT NOT NULL,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  proration_factor_bps INTEGER NOT NULL DEFAULT 10000,
  amount_minor INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sub_invoice_lines_inv
  ON subscription_invoice_lines (invoice_id);

CREATE TABLE IF NOT EXISTS subscription_refunds (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  invoice_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  net_minor INTEGER NOT NULL CHECK (net_minor >= 0),
  refund_method TEXT NOT NULL DEFAULT 'mpesa_b2c',
  external_ref TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED')),
  tenant_journal_id TEXT,
  platform_journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_sub_refunds_biz_created
  ON subscription_refunds (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS subscription_history (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'TRIAL_STARTED',
      'SUBSCRIBED',
      'UPGRADED',
      'DOWNGRADED',
      'PRORATED',
      'SEATS_ADJUSTED',
      'ADDON_ACTIVATED',
      'ADDON_CANCELLED',
      'RENEWED',
      'GRACE_ENTERED',
      'SUSPENDED',
      'REACTIVATED',
      'CANCELLED',
      'REFUNDED',
      'DISCOUNT_APPLIED',
      'USAGE_METERED',
      'LICENSE_REFRESHED',
      'STAFF_PAUSED_BY_DOWNGRADE',
      'STAFF_RESTORED',
      'OVERRIDE_UPDATED'
    )
  ),
  plan_code TEXT NOT NULL,
  previous_plan_code TEXT,
  status_before TEXT,
  status_after TEXT,
  delta_minor INTEGER NOT NULL DEFAULT 0,
  invoice_id TEXT,
  refund_id TEXT,
  journal_id TEXT,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  actor_uid TEXT,
  idempotency_key TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sub_history_biz_created
  ON subscription_history (business_id, created_at DESC);

-- 12. Backfill existing businesses into business_usage_meters & business_subscriptions where present
INSERT OR IGNORE INTO business_usage_meters (
  business_id, branch_id, skus_used, branches_used, terminals_used, employees_used, managers_used,
  storage_bytes_used, etims_submissions_month, etims_period_ym, last_metered_at, updated_at
)
SELECT
  b.id,
  COALESCE(b.default_branch_id, 'main'),
  COALESCE(q.sku_count, 0),
  MAX(1, COALESCE((SELECT COUNT(*) FROM branches br WHERE br.business_id = b.id AND br.active = 1), 1)),
  MAX(1, COALESCE((SELECT COUNT(*) FROM terminals tr WHERE tr.business_id = b.id AND tr.active = 1), 1)),
  MAX(1, COALESCE(q.staff_count, 1)),
  COALESCE(q.manager_count, 0),
  COALESCE(su.used_bytes, 0),
  0,
  strftime('%Y-%m', 'now'),
  COALESCE(q.updated_at, b.created_at),
  COALESCE(q.updated_at, b.created_at)
FROM businesses b
LEFT JOIN vendor_quota_snapshot q ON q.uid = b.id
LEFT JOIN tenant_storage_usage su ON su.business_id = b.id;

INSERT OR IGNORE INTO business_subscriptions (
  business_id, branch_id, plan_code, status, billing_cycle,
  purchased_branches, purchased_terminals, purchased_employees,
  current_period_end, last_evaluated_at, created_at, updated_at
)
SELECT
  b.id,
  COALESCE(b.default_branch_id, 'main'),
  COALESCE(
    CASE WHEN json_valid(vs.payload) THEN json_extract(vs.payload, '$.subscription_tier') END,
    'free'
  ),
  'ACTIVE',
  COALESCE(
    CASE WHEN json_valid(vs.payload) THEN json_extract(vs.payload, '$.subscription_billing') END,
    'monthly'
  ),
  0,
  0,
  0,
  q.paid_until,
  COALESCE(q.updated_at, b.created_at),
  b.created_at,
  COALESCE(q.updated_at, b.created_at)
FROM businesses b
LEFT JOIN vendor_states vs ON vs.uid = b.id
LEFT JOIN vendor_quota_snapshot q ON q.uid = b.id;
