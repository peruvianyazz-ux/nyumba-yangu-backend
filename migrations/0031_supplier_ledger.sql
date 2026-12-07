-- 0031_supplier_ledger.sql
-- Accounts Payable (AP) / Supplier Ledger domain:
-- Suppliers, Bills (with duplicate detection index & early-payment discount terms),
-- Single & Batch Bill Payments, Credit Notes, M-Pesa B2C Payout Intent Stub,
-- COA 4110 (Early-Payment Discounts Received), and effective-dated AP payment rule (NEEDS_VERIFICATION).
-- All money columns are stored as integer minor units (*_minor).

-- 1. Seed COA 4110 (Early-Payment Discounts Received) for existing businesses
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT
  b.id, '4110', 'Early-Payment Discounts Received', 'REVENUE', 'CREDIT', 'other_income', 'core', 1, 1, 1, b.created_at
FROM businesses b;

-- 2. Suppliers master
CREATE TABLE IF NOT EXISTS ap_suppliers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  kra_pin TEXT,
  mpesa_paybill TEXT,
  mpesa_till TEXT,
  mpesa_account_no TEXT,
  payable_account_code TEXT NOT NULL DEFAULT '2010',
  payment_terms_days INTEGER NOT NULL DEFAULT 30,
  early_discount_days INTEGER NOT NULL DEFAULT 0,
  early_discount_bps INTEGER NOT NULL DEFAULT 0,
  credit_limit_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ON_HOLD', 'BLOCKED')),
  notes TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ap_suppliers_biz_status
  ON ap_suppliers (business_id, status, name ASC);

-- 3. Supplier Bills
CREATE TABLE IF NOT EXISTS ap_bills (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  supplier_id TEXT NOT NULL,
  bill_no TEXT NOT NULL,
  bill_reference_norm TEXT NOT NULL,
  bill_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  discount_due_date TEXT,
  discount_bps INTEGER NOT NULL DEFAULT 0,
  max_discount_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES',
  fx_rate REAL NOT NULL DEFAULT 1,
  payable_account_code TEXT NOT NULL DEFAULT '2010',
  expense_or_asset_account_code TEXT NOT NULL DEFAULT '1300',
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  discount_taken_minor INTEGER NOT NULL DEFAULT 0,
  credited_minor INTEGER NOT NULL DEFAULT 0,
  balance_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PARTIAL', 'PAID', 'VOID')),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Duplicate bill detection by supplier + normalized reference + total_minor (excluding VOID)
CREATE UNIQUE INDEX IF NOT EXISTS idx_ap_bills_dup_detect
  ON ap_bills (business_id, supplier_id, bill_reference_norm, total_minor)
  WHERE status != 'VOID';

CREATE UNIQUE INDEX IF NOT EXISTS idx_ap_bills_idem
  ON ap_bills (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_ap_bills_biz_sup
  ON ap_bills (business_id, supplier_id, status, due_date ASC);

CREATE INDEX IF NOT EXISTS idx_ap_bills_biz_due
  ON ap_bills (business_id, status, due_date ASC);

-- 4. Supplier Bill Lines
CREATE TABLE IF NOT EXISTS ap_bill_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  description TEXT NOT NULL,
  sku_id TEXT,
  account_code TEXT NOT NULL DEFAULT '1300',
  qty REAL NOT NULL DEFAULT 1,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  rate_bps INTEGER NOT NULL DEFAULT 0,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ap_bill_lines_bill
  ON ap_bill_lines (business_id, bill_id, line_no ASC);

-- 5. Supplier Bill Payments (single and batch)
CREATE TABLE IF NOT EXISTS ap_payments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  supplier_id TEXT,
  payment_no TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  payment_reference TEXT,
  cash_account_code TEXT NOT NULL DEFAULT '1020',
  payable_account_code TEXT NOT NULL DEFAULT '2010',
  discount_account_code TEXT NOT NULL DEFAULT '4110',
  cash_paid_minor INTEGER NOT NULL DEFAULT 0,
  discount_taken_minor INTEGER NOT NULL DEFAULT 0,
  settled_gross_minor INTEGER NOT NULL DEFAULT 0,
  is_batch INTEGER NOT NULL DEFAULT 0,
  approval_id TEXT,
  mpesa_b2c_intent_id TEXT,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ap_payments_idem
  ON ap_payments (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ap_payments_approval
  ON ap_payments (business_id, approval_id)
  WHERE approval_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ap_payments_biz_date
  ON ap_payments (business_id, supplier_id, payment_date DESC, created_at DESC);

-- 6. Supplier Payment Allocations
CREATE TABLE IF NOT EXISTS ap_payment_allocations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  payable_account_code TEXT NOT NULL DEFAULT '2010',
  cash_paid_minor INTEGER NOT NULL DEFAULT 0,
  discount_taken_minor INTEGER NOT NULL DEFAULT 0,
  settled_gross_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ap_pay_alloc_payment
  ON ap_payment_allocations (business_id, payment_id);

CREATE INDEX IF NOT EXISTS idx_ap_pay_alloc_bill
  ON ap_payment_allocations (business_id, bill_id);

-- 7. Supplier Credit Notes
CREATE TABLE IF NOT EXISTS ap_credit_notes (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  supplier_id TEXT NOT NULL,
  bill_id TEXT,
  note_no TEXT NOT NULL,
  note_date TEXT NOT NULL,
  credit_account_code TEXT NOT NULL DEFAULT '1300',
  payable_account_code TEXT NOT NULL DEFAULT '2010',
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ap_credit_notes_idem
  ON ap_credit_notes (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_ap_credit_notes_biz_sup
  ON ap_credit_notes (business_id, supplier_id, note_date DESC);

-- 8. M-Pesa B2C Payment Intent Stub (records intent only; no live Daraja B2C transfer)
CREATE TABLE IF NOT EXISTS ap_mpesa_b2c_intents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  supplier_id TEXT,
  payment_id TEXT,
  approval_id TEXT,
  destination_type TEXT NOT NULL CHECK (destination_type IN ('PHONE_MSISDN', 'PAYBILL', 'TILL')),
  destination_value TEXT NOT NULL,
  account_reference TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'INTENT_RECORDED' CHECK (status IN ('INTENT_RECORDED', 'CANCELLED')),
  stub_note TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ap_b2c_intents_idem
  ON ap_mpesa_b2c_intents (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_ap_b2c_intents_biz
  ON ap_mpesa_b2c_intents (business_id, created_at DESC);

-- 9. Seed effective-dated AP payment approval rule for existing businesses (NEEDS_VERIFICATION)
INSERT OR IGNORE INTO business_rules (
  id, business_id, branch_id, flow, name, metric, op, threshold, action,
  required_approvals, effective_from, effective_to, verification_status, active,
  note, created_by, created_at, updated_at
)
SELECT
  'rule_appay_' || b.id, b.id, '*', 'ap_bill_payment',
  'Supplier bill payment requires rules-engine approval',
  'payment_amount_minor', 'gt', 0, 'require_approval',
  1, '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Editable policy: all AP supplier bill payments (single & batch) require approval before settlement.',
  b.id, b.created_at, b.created_at
FROM businesses b;
