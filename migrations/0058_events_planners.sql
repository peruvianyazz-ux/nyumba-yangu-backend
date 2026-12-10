-- 0058_events_planners.sql
-- Events & Planners Vertical Extension:
--   1. Effective-dated event policy rules (all seed rows marked NEEDS_VERIFICATION)
--   2. Event records with venue, capacity, budget, and consumer app linkage
--   3. Ticket categories with sale windows, capacities, and tax codes
--   4. Ticket orders linked to accounting_schedules (DEFERRED_REVENUE until event_date)
--   5. Individual QR tickets with offline-capable check-in tracking
--   6. Guest lists (VIP, Media, Speaker, Sponsor Guest, Comp, Ticket Holder)
--   7. Sponsor & Vendor management (pledges, receivables, deliverables, contracts, payables)
--   8. Event budget lines & event expenses against budget
--   9. Ticket refunds (both deferred unreleased & post-recognition returns)
--  10. Promotion campaigns linked to paid consumer app EVENT_BOOST

-- Ensure required COA accounts exist for Events & Planners
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1010', 'Cash in Till & Drawer', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'cash', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1020', 'M-Pesa Till / Paybill Wallet', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'mpesa', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1030', 'Bank & PDQ Settlement Account', 'ASSET', 'DEBIT', 'DEBIT',
  '1005', 3, 'bank', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1100', 'Accounts Receivable (Deni)', 'ASSET', 'DEBIT', 'DEBIT',
  '1105', 3, 'receivable', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1350', 'Input VAT Recoverable', 'ASSET', 'DEBIT', 'DEBIT',
  '1340', 3, 'tax_asset', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2010', 'Accounts Payable (Suppliers)', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2005', 3, 'payable', 'core', 1, 1, 1, b.created_at, b.created_at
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
  b.id, '2300', 'Unearned / Deferred Revenue', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2290', 3, 'deferred_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2310', 'Advance Event Deposits & Tickets Held', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2300', 3, 'security_deposits', 'events', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4020', 'Service, Event & Ticketing Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4005', 3, 'service_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4026', 'Event Sponsorship Revenue', 'REVENUE', 'CREDIT', 'CREDIT',
  '4020', 3, 'sponsorship_revenue', 'events', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '4030', 'Sales Returns & KRA Credit Notes', 'REVENUE', 'DEBIT', 'DEBIT',
  '4005', 3, 'contra_revenue', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5225', 'Venue Hire, Sound & Production Costs', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5200', 3, 'event_production', 'events', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5230', 'Event Marketing & Promotion Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5200', 3, 'operating_expense', 'core', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 1. Effective-dated event accounting & operational policy rules (NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS event_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'DEFAULT_TICKET_TAX_TY_CD',
      'DEFAULT_EXPENSE_TAX_TY_CD',
      'DEFAULT_REFUND_FEE_BPS',
      'REFUND_CUTOFF_HOURS_BEFORE_EVENT',
      'SPONSOR_REVENUE_DEFER_UNTIL_EVENT',
      'TICKET_DEFER_ACCOUNT_CODE'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  text_value TEXT,
  unit TEXT NOT NULL DEFAULT 'bps',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (
    verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')
  ),
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_event_policy_rules_lookup
  ON event_policy_rules (business_id, rule_key, branch_id, effective_from DESC);

INSERT OR IGNORE INTO event_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_evt_tkt_tax', b.id, 'main', 'DEFAULT_TICKET_TAX_TY_CD', 0, 'B', 'tax_ty_cd', '2024-01-01',
  'NEEDS_VERIFICATION', 'Default KRA tax code on ticket categories (looks up effective-dated tax_rate_rules; verify exemption eligibility).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO event_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_evt_exp_tax', b.id, 'main', 'DEFAULT_EXPENSE_TAX_TY_CD', 0, 'B', 'tax_ty_cd', '2024-01-01',
  'NEEDS_VERIFICATION', 'Default KRA tax code on event vendor bills and expenses (looks up effective-dated tax_rate_rules).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO event_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_evt_ref_fee', b.id, 'main', 'DEFAULT_REFUND_FEE_BPS', 0, NULL, 'bps', '2024-01-01',
  'NEEDS_VERIFICATION', 'Cancellation/refund administration fee in basis points (0 = full refund by default).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO event_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_evt_ref_cut', b.id, 'main', 'REFUND_CUTOFF_HOURS_BEFORE_EVENT', 24, NULL, 'hours', '2024-01-01',
  'NEEDS_VERIFICATION', 'Minimum hours before event date for standard self-service refunds.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO event_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_evt_spon_def', b.id, 'main', 'SPONSOR_REVENUE_DEFER_UNTIL_EVENT', 1, NULL, 'bool', '2024-01-01',
  'NEEDS_VERIFICATION', '1 = defer sponsorship revenue until event_date via accounting_schedules; 0 = recognize on pledge.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO event_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, unit, effective_from,
  verification_status, notes, created_by, created_at, updated_at
)
SELECT
  b.id || '_evt_def_acct', b.id, 'main', 'TICKET_DEFER_ACCOUNT_CODE', 0, '2300', 'account_code', '2024-01-01',
  'NEEDS_VERIFICATION', 'Deferred revenue liability account code for advance ticket receipts (2300 Unearned Revenue or 2310 Advance Event Tickets Held).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

-- 2. Event records with venue, capacity, and budget
CREATE TABLE IF NOT EXISTS erp_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  legal_entity_id TEXT,
  event_code TEXT NOT NULL,
  title TEXT NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'Live Show',
  category TEXT NOT NULL DEFAULT 'Music & Culture',
  venue TEXT NOT NULL,
  county TEXT NOT NULL DEFAULT 'Nairobi',
  event_date TEXT NOT NULL,
  end_date TEXT,
  start_time TEXT NOT NULL DEFAULT '18:00',
  end_time TEXT,
  capacity INTEGER NOT NULL DEFAULT 0,
  budget_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES',
  organizer_name TEXT,
  dress_code TEXT,
  age_requirement TEXT,
  description TEXT,
  consumer_event_id TEXT,
  consumer_published INTEGER NOT NULL DEFAULT 0,
  consumer_featured INTEGER NOT NULL DEFAULT 0,
  revenue_recognized INTEGER NOT NULL DEFAULT 0,
  recognized_at TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'PUBLISHED', 'ON_SALE', 'CHECKIN_OPEN', 'COMPLETED', 'CANCELLED')
  ),
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, event_code),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_erp_events_biz_date
  ON erp_events (business_id, event_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_erp_events_consumer
  ON erp_events (business_id, consumer_event_id);

-- 3. Ticket categories with sale windows
CREATE TABLE IF NOT EXISTS event_ticket_categories (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  tier_group TEXT NOT NULL DEFAULT 'Regular',
  price_minor INTEGER NOT NULL DEFAULT 0,
  capacity INTEGER NOT NULL DEFAULT 0,
  sold_count INTEGER NOT NULL DEFAULT 0,
  refunded_count INTEGER NOT NULL DEFAULT 0,
  sale_window_start TEXT NOT NULL,
  sale_window_end TEXT NOT NULL,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  perks_json TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, event_id, code),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_ticket_cats_event
  ON event_ticket_categories (business_id, event_id, sort_order ASC);

-- 4. Ticket orders (each paid order creates a DEFERRED_REVENUE schedule until event_date)
CREATE TABLE IF NOT EXISTS event_ticket_orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  order_no TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  buyer_phone TEXT,
  buyer_email TEXT,
  qty INTEGER NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  net_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  refunded_minor INTEGER NOT NULL DEFAULT 0,
  refunded_qty INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  payment_method TEXT NOT NULL DEFAULT 'mpesa' CHECK (
    payment_method IN ('cash', 'mpesa', 'bank', 'credit')
  ),
  payment_reference TEXT,
  promo_campaign_id TEXT,
  promo_code TEXT,
  schedule_id TEXT,
  origin_journal_id TEXT,
  release_journal_id TEXT,
  deferred_status TEXT NOT NULL DEFAULT 'DEFERRED' CHECK (
    deferred_status IN ('DEFERRED', 'RECOGNIZED', 'REFUNDED', 'FREE')
  ),
  revenue_recognized_at TEXT,
  order_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PAID' CHECK (
    status IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')
  ),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, order_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_orders_event
  ON event_ticket_orders (business_id, event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evt_orders_schedule
  ON event_ticket_orders (business_id, schedule_id);

-- 5. Individual QR tickets & offline check-in tracking
CREATE TABLE IF NOT EXISTS event_qr_tickets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  ticket_code TEXT NOT NULL,
  qr_token TEXT NOT NULL,
  holder_name TEXT NOT NULL,
  holder_phone TEXT,
  seat_label TEXT,
  status TEXT NOT NULL DEFAULT 'VALID' CHECK (
    status IN ('VALID', 'CHECKED_IN', 'REFUNDED', 'CANCELLED')
  ),
  checked_in_at TEXT,
  checked_in_by TEXT,
  checkin_device_id TEXT,
  checkin_mode TEXT,
  checkin_idempotency_key TEXT,
  issued_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, ticket_code),
  UNIQUE (business_id, qr_token)
);

CREATE INDEX IF NOT EXISTS idx_evt_qr_event_status
  ON event_qr_tickets (business_id, event_id, status, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_evt_qr_order
  ON event_qr_tickets (business_id, order_id);

-- 6. Guest list (VIP, Media, Speaker, Sponsor Guest, Comp, Ticket Holder)
CREATE TABLE IF NOT EXISTS event_guests (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  ticket_id TEXT,
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  guest_type TEXT NOT NULL DEFAULT 'VIP' CHECK (
    guest_type IN ('VIP', 'MEDIA', 'SPEAKER', 'SPONSOR_GUEST', 'COMP', 'TICKET_HOLDER')
  ),
  organization TEXT,
  table_or_zone TEXT,
  plus_ones INTEGER NOT NULL DEFAULT 0,
  rsvp_status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (
    rsvp_status IN ('INVITED', 'CONFIRMED', 'DECLINED', 'WAITLIST')
  ),
  checked_in INTEGER NOT NULL DEFAULT 0,
  checked_in_at TEXT,
  dietary_notes TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_guests_event
  ON event_guests (business_id, event_id, guest_type, full_name ASC);

-- 7. Sponsor management
CREATE TABLE IF NOT EXISTS event_sponsors (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  sponsor_name TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'GOLD',
  contact_name TEXT,
  contact_phone TEXT,
  contact_email TEXT,
  pledged_minor INTEGER NOT NULL DEFAULT 0,
  collected_minor INTEGER NOT NULL DEFAULT 0,
  promo_campaign_id TEXT,
  deliverables_json TEXT,
  deliverables_completed_pct INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'PLEDGED' CHECK (
    payment_status IN ('PLEDGED', 'PARTIAL', 'PAID', 'CANCELLED')
  ),
  schedule_id TEXT,
  ar_journal_id TEXT,
  receipt_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_sponsors_event
  ON event_sponsors (business_id, event_id, created_at DESC);

-- 8. Vendor / supplier management
CREATE TABLE IF NOT EXISTS event_vendors (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  vendor_name TEXT NOT NULL,
  service_category TEXT NOT NULL DEFAULT 'Sound & Lighting',
  contact_name TEXT,
  contact_phone TEXT,
  contracted_minor INTEGER NOT NULL DEFAULT 0,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  deliverables_json TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'CONTRACTED' CHECK (
    delivery_status IN ('CONTRACTED', 'IN_PROGRESS', 'DELIVERED', 'VERIFIED', 'DISPUTED')
  ),
  payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (
    payment_status IN ('UNPAID', 'PARTIAL', 'PAID')
  ),
  bill_journal_id TEXT,
  payment_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_vendors_event
  ON event_vendors (business_id, event_id, created_at DESC);

-- 9. Event budget lines
CREATE TABLE IF NOT EXISTS event_budget_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  category TEXT NOT NULL,
  line_name TEXT NOT NULL,
  planned_minor INTEGER NOT NULL DEFAULT 0,
  actual_minor INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_budget_lines_event
  ON event_budget_lines (business_id, event_id, category ASC);

-- 10. Event expenses against budget
CREATE TABLE IF NOT EXISTS event_expenses (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  budget_line_id TEXT,
  vendor_id TEXT,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  expense_date TEXT NOT NULL,
  tax_ty_cd TEXT NOT NULL DEFAULT 'D',
  net_minor INTEGER NOT NULL DEFAULT 0,
  input_vat_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mpesa' CHECK (
    payment_method IN ('cash', 'mpesa', 'bank', 'credit')
  ),
  payment_reference TEXT,
  journal_id TEXT,
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'VOID')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_expenses_event
  ON event_expenses (business_id, event_id, expense_date DESC);

-- 11. Ticket refunds
CREATE TABLE IF NOT EXISTS event_refunds (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  ticket_id TEXT,
  qty_refunded INTEGER NOT NULL DEFAULT 1,
  net_reversed_minor INTEGER NOT NULL DEFAULT 0,
  tax_reversed_minor INTEGER NOT NULL DEFAULT 0,
  fee_retained_minor INTEGER NOT NULL DEFAULT 0,
  refund_minor INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mpesa' CHECK (
    payment_method IN ('cash', 'mpesa', 'bank', 'credit')
  ),
  reason TEXT NOT NULL,
  refund_date TEXT NOT NULL,
  was_deferred INTEGER NOT NULL DEFAULT 1,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_refunds_event
  ON event_refunds (business_id, event_id, created_at DESC);

-- 12. Promotion campaigns linked to paid consumer app EVENT_BOOST
CREATE TABLE IF NOT EXISTS event_promo_campaigns (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  event_id TEXT NOT NULL,
  campaign_name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'Consumer App Featured',
  promo_code TEXT,
  discount_bps INTEGER NOT NULL DEFAULT 0,
  budget_minor INTEGER NOT NULL DEFAULT 0,
  spend_minor INTEGER NOT NULL DEFAULT 0,
  consumer_event_id TEXT,
  boost_requested INTEGER NOT NULL DEFAULT 0,
  boost_fee_minor INTEGER NOT NULL DEFAULT 0,
  boost_checkout_request_id TEXT,
  boost_mpesa_receipt TEXT,
  boost_status TEXT NOT NULL DEFAULT 'NONE' CHECK (
    boost_status IN ('NONE', 'PENDING_STK', 'FEATURED', 'FAILED')
  ),
  clicks INTEGER NOT NULL DEFAULT 0,
  attributed_orders INTEGER NOT NULL DEFAULT 0,
  attributed_revenue_minor INTEGER NOT NULL DEFAULT 0,
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED')
  ),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_evt_campaigns_event
  ON event_promo_campaigns (business_id, event_id, created_at DESC);
