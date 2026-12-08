-- 0044_crm_sales_loyalty_tickets.sql
-- CRM, Quotations -> Orders -> Invoices, Contracts & Schedules, Loyalty Points,
-- Gift Cards, Layaway & Customer Deposits, and Support Tickets with SLAs.
-- All money columns are integer minor units (*_minor); every business-owned row carries business_id.
-- All seeded policy/SLA/loyalty rows are marked NEEDS_VERIFICATION.

-- 1. Seed COA accounts for Gift Cards/Loyalty Liability (2320), Layaway/Deposits Held (2330),
--    and Loyalty Rewards Expense (5265).
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2320', 'Gift Cards & Loyalty Liability', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2295', 3, 'deferred_revenue', 'core', '["core","crm","gift_cards","loyalty"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2330', 'Customer Layaway & Order Deposits', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2295', 3, 'deposit', 'core', '["core","crm","layaway","deposits"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5265', 'Loyalty & Promotional Rewards Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5205', 3, 'selling_opex', 'core', '["core","crm","loyalty"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Effective-dated CRM / Commercial Policy Rules
CREATE TABLE IF NOT EXISTS crm_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'QUOTE_DEFAULT_VALID_DAYS',
      'LAYAWAY_MIN_DEPOSIT_BPS',
      'LAYAWAY_MAX_DAYS',
      'LAYAWAY_FORFEIT_FEE_BPS',
      'GIFT_CARD_EXPIRY_DAYS'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('days', 'bps')),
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

CREATE INDEX IF NOT EXISTS idx_crm_policy_rules_lookup
  ON crm_policy_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO crm_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'crm_qvd_' || b.id, b.id, '*', 'QUOTE_DEFAULT_VALID_DAYS', 14, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default quotation validity window (days). Verify against commercial policy.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO crm_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'crm_lmd_' || b.id, b.id, '*', 'LAYAWAY_MIN_DEPOSIT_BPS', 2000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum initial layaway deposit percentage in basis points (2000 = 20%).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO crm_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'crm_lmx_' || b.id, b.id, '*', 'LAYAWAY_MAX_DAYS', 90, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum layaway settlement window in days.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO crm_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'crm_lff_' || b.id, b.id, '*', 'LAYAWAY_FORFEIT_FEE_BPS', 0, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Optional layaway cancellation/forfeit fee in bps (0 = full refund).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO crm_policy_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'crm_gce_' || b.id, b.id, '*', 'GIFT_CARD_EXPIRY_DAYS', 365, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default gift card validity period in days.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- 3. Effective-dated Loyalty Rules
CREATE TABLE IF NOT EXISTS loyalty_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  rule_name TEXT NOT NULL,
  earn_points_per_unit INTEGER NOT NULL DEFAULT 1 CHECK (earn_points_per_unit >= 0),
  earn_unit_minor INTEGER NOT NULL DEFAULT 10000 CHECK (earn_unit_minor > 0),
  redeem_minor_per_point INTEGER NOT NULL DEFAULT 100 CHECK (redeem_minor_per_point >= 0),
  min_redeem_points INTEGER NOT NULL DEFAULT 10 CHECK (min_redeem_points >= 0),
  max_redeem_bps INTEGER NOT NULL DEFAULT 5000 CHECK (max_redeem_bps >= 0 AND max_redeem_bps <= 10000),
  points_expiry_days INTEGER NOT NULL DEFAULT 365 CHECK (points_expiry_days >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_loyalty_rules_biz
  ON loyalty_rules (business_id, active, effective_from DESC);

INSERT OR IGNORE INTO loyalty_rules (
  id, business_id, rule_name, earn_points_per_unit, earn_unit_minor, redeem_minor_per_point,
  min_redeem_points, max_redeem_bps, points_expiry_days, effective_from, effective_to,
  verification_status, active, note, updated_at
)
SELECT
  'loy_def_' || b.id, b.id, 'Standard Loyalty Policy', 1, 10000, 100,
  10, 5000, 365, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1,
  'Default: 1 point per KES 100 spent; 1 point = KES 1.00 redemption value. Verify before launch.',
  b.created_at
FROM businesses b;

-- 4. Effective-dated Support SLA Policies
CREATE TABLE IF NOT EXISTS support_sla_policies (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  first_response_minutes INTEGER NOT NULL CHECK (first_response_minutes > 0),
  resolution_minutes INTEGER NOT NULL CHECK (resolution_minutes > 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_support_sla_lookup
  ON support_sla_policies (business_id, priority, active, effective_from DESC);

INSERT OR IGNORE INTO support_sla_policies (
  id, business_id, priority, first_response_minutes, resolution_minutes,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'sla_low_' || b.id, b.id, 'LOW', 480, 2880, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default LOW priority SLA (8h response / 48h resolution). Verify.', b.created_at
FROM businesses b;

INSERT OR IGNORE INTO support_sla_policies (
  id, business_id, priority, first_response_minutes, resolution_minutes,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'sla_med_' || b.id, b.id, 'MEDIUM', 240, 1440, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default MEDIUM priority SLA (4h response / 24h resolution). Verify.', b.created_at
FROM businesses b;

INSERT OR IGNORE INTO support_sla_policies (
  id, business_id, priority, first_response_minutes, resolution_minutes,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'sla_high_' || b.id, b.id, 'HIGH', 60, 480, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default HIGH priority SLA (1h response / 8h resolution). Verify.', b.created_at
FROM businesses b;

INSERT OR IGNORE INTO support_sla_policies (
  id, business_id, priority, first_response_minutes, resolution_minutes,
  effective_from, effective_to, verification_status, active, note, updated_at
)
SELECT
  'sla_urg_' || b.id, b.id, 'URGENT', 15, 240, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Default URGENT priority SLA (15m response / 4h resolution). Verify.', b.created_at
FROM businesses b;

-- 5. Leads & Opportunities
CREATE TABLE IF NOT EXISTS crm_leads (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  company TEXT,
  source TEXT,
  stage TEXT NOT NULL DEFAULT 'NEW'
    CHECK (stage IN ('NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'WON', 'LOST')),
  expected_value_minor INTEGER NOT NULL DEFAULT 0,
  probability_bps INTEGER NOT NULL DEFAULT 2000 CHECK (probability_bps >= 0 AND probability_bps <= 10000),
  assigned_to TEXT,
  next_follow_up_date TEXT,
  notes TEXT,
  converted_customer_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_leads_idem
  ON crm_leads (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_crm_leads_stage_date
  ON crm_leads (business_id, stage, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_crm_leads_cust
  ON crm_leads (business_id, customer_id);

CREATE TABLE IF NOT EXISTS crm_opportunities (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  lead_id TEXT,
  customer_id TEXT NOT NULL,
  title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'DISCOVERY'
    CHECK (stage IN ('DISCOVERY', 'QUALIFICATION', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST')),
  expected_value_minor INTEGER NOT NULL DEFAULT 0,
  probability_bps INTEGER NOT NULL DEFAULT 2500 CHECK (probability_bps >= 0 AND probability_bps <= 10000),
  expected_close_date TEXT,
  assigned_to TEXT,
  quotation_id TEXT,
  lost_reason TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_opportunities_idem
  ON crm_opportunities (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_crm_opportunities_cust_stage
  ON crm_opportunities (business_id, customer_id, stage, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_crm_opportunities_biz_stage
  ON crm_opportunities (business_id, stage, expected_close_date);

-- 6. Quotations & Sales Orders
CREATE TABLE IF NOT EXISTS sales_quotations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  quote_no TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  opportunity_id TEXT,
  quote_date TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'SENT', 'ACCEPTED', 'CONVERTED_ORDER', 'CONVERTED_INVOICE', 'EXPIRED', 'CANCELLED')),
  currency TEXT NOT NULL DEFAULT 'KES',
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  converted_order_id TEXT,
  converted_invoice_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_quotations_idem
  ON sales_quotations (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_quotations_no
  ON sales_quotations (business_id, quote_no);

CREATE INDEX IF NOT EXISTS idx_sales_quotations_cust_date
  ON sales_quotations (business_id, customer_id, quote_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS sales_quotation_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  quotation_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  line_no INTEGER NOT NULL DEFAULT 1,
  sku_id TEXT,
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  rate_bps INTEGER NOT NULL DEFAULT 0,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_sales_quotation_lines_q
  ON sales_quotation_lines (business_id, quotation_id, line_no ASC);

CREATE TABLE IF NOT EXISTS sales_orders (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  order_no TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  quotation_id TEXT,
  order_date TEXT NOT NULL,
  expected_date TEXT,
  status TEXT NOT NULL DEFAULT 'CONFIRMED'
    CHECK (status IN ('OPEN', 'CONFIRMED', 'PARTIAL_INVOICED', 'INVOICED', 'CANCELLED')),
  currency TEXT NOT NULL DEFAULT 'KES',
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  invoiced_minor INTEGER NOT NULL DEFAULT 0,
  deposit_applied_minor INTEGER NOT NULL DEFAULT 0,
  converted_invoice_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_orders_idem
  ON sales_orders (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_orders_no
  ON sales_orders (business_id, order_no);

CREATE INDEX IF NOT EXISTS idx_sales_orders_cust_date
  ON sales_orders (business_id, customer_id, order_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS sales_order_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  line_no INTEGER NOT NULL DEFAULT 1,
  sku_id TEXT,
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  rate_bps INTEGER NOT NULL DEFAULT 0,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_sales_order_lines_o
  ON sales_order_lines (business_id, order_id, line_no ASC);

-- 7. Customer Contracts & Payment Schedules
CREATE TABLE IF NOT EXISTS customer_contracts (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  contract_no TEXT NOT NULL,
  title TEXT NOT NULL,
  contract_type TEXT NOT NULL DEFAULT 'SERVICE',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  renewal_date TEXT NOT NULL,
  auto_renew INTEGER NOT NULL DEFAULT 0 CHECK (auto_renew IN (0, 1)),
  billing_frequency TEXT NOT NULL DEFAULT 'MONTHLY'
    CHECK (billing_frequency IN ('MONTHLY', 'QUARTERLY', 'ANNUAL', 'CUSTOM')),
  total_value_minor INTEGER NOT NULL DEFAULT 0,
  recurring_amount_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'RENEWAL_DUE', 'EXPIRED', 'CANCELLED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_contracts_idem
  ON customer_contracts (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_contracts_no
  ON customer_contracts (business_id, contract_no);

CREATE INDEX IF NOT EXISTS idx_customer_contracts_cust_renewal
  ON customer_contracts (business_id, customer_id, renewal_date ASC);

CREATE TABLE IF NOT EXISTS contract_payment_schedules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  contract_id TEXT NOT NULL,
  installment_no INTEGER NOT NULL DEFAULT 1,
  due_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'INVOICED', 'PAID', 'OVERDUE', 'WAIVED')),
  invoice_id TEXT,
  paid_at TEXT,
  notes TEXT,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_contract_schedules_contract
  ON contract_payment_schedules (business_id, contract_id, installment_no ASC);

CREATE INDEX IF NOT EXISTS idx_contract_schedules_due
  ON contract_payment_schedules (business_id, status, due_date ASC);

-- 8. Loyalty Accounts & Transactions
CREATE TABLE IF NOT EXISTS loyalty_accounts (
  business_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  points_balance INTEGER NOT NULL DEFAULT 0,
  lifetime_earned INTEGER NOT NULL DEFAULT 0,
  lifetime_redeemed INTEGER NOT NULL DEFAULT 0,
  tier_code TEXT NOT NULL DEFAULT 'STANDARD',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, customer_id)
);

CREATE TABLE IF NOT EXISTS loyalty_transactions (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  txn_type TEXT NOT NULL CHECK (txn_type IN ('EARN', 'REDEEM', 'ADJUST', 'EXPIRE')),
  points_delta INTEGER NOT NULL,
  monetary_value_minor INTEGER NOT NULL DEFAULT 0,
  reference_type TEXT,
  reference_id TEXT,
  journal_id TEXT,
  expires_at TEXT,
  note TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_txns_idem
  ON loyalty_transactions (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_loyalty_txns_cust_date
  ON loyalty_transactions (business_id, customer_id, created_at DESC);

-- 9. Gift Cards
CREATE TABLE IF NOT EXISTS gift_cards (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  card_code TEXT NOT NULL,
  customer_id TEXT,
  initial_balance_minor INTEGER NOT NULL DEFAULT 0,
  current_balance_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES',
  issued_date TEXT NOT NULL,
  expiry_date TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'DEPLETED', 'EXPIRED', 'CANCELLED')),
  issue_journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_cards_idem
  ON gift_cards (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_cards_code
  ON gift_cards (business_id, card_code);

CREATE INDEX IF NOT EXISTS idx_gift_cards_cust
  ON gift_cards (business_id, customer_id, status);

CREATE TABLE IF NOT EXISTS gift_card_transactions (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  gift_card_id TEXT NOT NULL,
  txn_type TEXT NOT NULL CHECK (txn_type IN ('ISSUE', 'TOPUP', 'REDEEM', 'EXPIRE_BREAKAGE')),
  amount_minor INTEGER NOT NULL DEFAULT 0,
  balance_after_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT,
  invoice_id TEXT,
  journal_id TEXT,
  note TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_card_txns_idem
  ON gift_card_transactions (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_gift_card_txns_card
  ON gift_card_transactions (business_id, gift_card_id, created_at DESC);

-- 10. Layaway Plans & Customer Deposits
CREATE TABLE IF NOT EXISTS layaway_plans (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  plan_no TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  order_id TEXT,
  total_minor INTEGER NOT NULL DEFAULT 0,
  deposit_paid_minor INTEGER NOT NULL DEFAULT 0,
  balance_minor INTEGER NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'COMPLETED', 'FORFEITED', 'CANCELLED')),
  invoice_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_layaway_plans_idem
  ON layaway_plans (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_layaway_plans_no
  ON layaway_plans (business_id, plan_no);

CREATE INDEX IF NOT EXISTS idx_layaway_plans_cust_status
  ON layaway_plans (business_id, customer_id, status, due_date ASC);

CREATE TABLE IF NOT EXISTS customer_deposits (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  layaway_id TEXT,
  order_id TEXT,
  receipt_no TEXT NOT NULL,
  deposit_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'mpesa',
  payment_reference TEXT,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  applied_minor INTEGER NOT NULL DEFAULT 0,
  unapplied_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'HELD'
    CHECK (status IN ('HELD', 'PARTIAL_APPLIED', 'APPLIED', 'REFUNDED', 'FORFEITED')),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_deposits_idem
  ON customer_deposits (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_customer_deposits_cust_status
  ON customer_deposits (business_id, customer_id, status, deposit_date DESC);

-- 11. Support Tickets & SLA Tracking
CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  ticket_no TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'GENERAL',
  priority TEXT NOT NULL DEFAULT 'MEDIUM'
    CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED')),
  assigned_to_uid TEXT,
  assigned_to_name TEXT,
  sla_policy_id TEXT,
  first_response_due_at TEXT NOT NULL,
  resolution_due_at TEXT NOT NULL,
  first_responded_at TEXT,
  resolved_at TEXT,
  sla_response_breached INTEGER NOT NULL DEFAULT 0 CHECK (sla_response_breached IN (0, 1)),
  sla_resolution_breached INTEGER NOT NULL DEFAULT 0 CHECK (sla_resolution_breached IN (0, 1)),
  resolution_summary TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_support_tickets_idem
  ON support_tickets (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_support_tickets_no
  ON support_tickets (business_id, ticket_no);

CREATE INDEX IF NOT EXISTS idx_support_tickets_cust_status
  ON support_tickets (business_id, customer_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_assignee_status
  ON support_tickets (business_id, assigned_to_uid, status, resolution_due_at ASC);

CREATE TABLE IF NOT EXISTS support_ticket_comments (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  author_uid TEXT NOT NULL,
  author_name TEXT,
  is_internal INTEGER NOT NULL DEFAULT 0 CHECK (is_internal IN (0, 1)),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_comments_ticket
  ON support_ticket_comments (business_id, ticket_id, created_at ASC);
