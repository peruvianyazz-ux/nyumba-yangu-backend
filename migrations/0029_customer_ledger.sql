-- 0029_customer_ledger.sql
-- Accounts Receivable Customer Ledger beyond POS Deni:
-- Customers & credit limits, non-till credit sales invoices, receipts with invoice allocations,
-- credit & debit notes, maker-checker write-offs, effective-dated dunning rules, and dunning queue logs.
-- All money fields are integer minor units (*_minor); every business-owned row carries business_id.

CREATE TABLE IF NOT EXISTS ar_customers (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  kra_pin TEXT,
  credit_limit_minor INTEGER NOT NULL DEFAULT 0,
  credit_limit_enforced INTEGER NOT NULL DEFAULT 1,
  payment_terms_days INTEGER NOT NULL DEFAULT 30,
  receivable_account_code TEXT NOT NULL DEFAULT '1100',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ON_HOLD', 'BLOCKED')),
  notes TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_ar_customers_biz_name
  ON ar_customers (business_id, name);

CREATE INDEX IF NOT EXISTS idx_ar_customers_biz_phone
  ON ar_customers (business_id, phone);

CREATE INDEX IF NOT EXISTS idx_ar_customers_biz_status
  ON ar_customers (business_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS ar_invoices (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  invoice_no TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES',
  fx_rate REAL NOT NULL DEFAULT 1,
  receivable_account_code TEXT NOT NULL DEFAULT '1100',
  revenue_account_code TEXT NOT NULL DEFAULT '4010',
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  credited_minor INTEGER NOT NULL DEFAULT 0,
  debited_minor INTEGER NOT NULL DEFAULT 0,
  written_off_minor INTEGER NOT NULL DEFAULT 0,
  balance_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PARTIAL', 'PAID', 'WRITTEN_OFF', 'VOID')),
  source_kind TEXT NOT NULL DEFAULT 'AR_INVOICE' CHECK (source_kind IN ('AR_INVOICE', 'POS_CREDIT')),
  source_sale_id TEXT,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ar_invoices_idem
  ON ar_invoices (business_id, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ar_invoices_no
  ON ar_invoices (business_id, invoice_no);

CREATE INDEX IF NOT EXISTS idx_ar_invoices_cust_status_due
  ON ar_invoices (business_id, customer_id, status, due_date);

CREATE INDEX IF NOT EXISTS idx_ar_invoices_biz_date
  ON ar_invoices (business_id, invoice_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS ar_invoice_lines (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  line_no INTEGER NOT NULL DEFAULT 1,
  description TEXT NOT NULL,
  sku_id TEXT,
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

CREATE INDEX IF NOT EXISTS idx_ar_invoice_lines_inv
  ON ar_invoice_lines (business_id, invoice_id, line_no ASC);

CREATE TABLE IF NOT EXISTS ar_receipts (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  receipt_no TEXT NOT NULL,
  receipt_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'mpesa',
  payment_reference TEXT,
  cash_account_code TEXT NOT NULL DEFAULT '1020',
  receivable_account_code TEXT NOT NULL DEFAULT '1100',
  amount_minor INTEGER NOT NULL DEFAULT 0,
  allocated_minor INTEGER NOT NULL DEFAULT 0,
  unallocated_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ar_receipts_idem
  ON ar_receipts (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_ar_receipts_cust_date
  ON ar_receipts (business_id, customer_id, receipt_date DESC);

CREATE TABLE IF NOT EXISTS ar_receipt_allocations (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_ar_receipt_alloc_inv
  ON ar_receipt_allocations (business_id, invoice_id);

CREATE INDEX IF NOT EXISTS idx_ar_receipt_alloc_rcpt
  ON ar_receipt_allocations (business_id, receipt_id);

CREATE TABLE IF NOT EXISTS ar_notes (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  invoice_id TEXT,
  note_type TEXT NOT NULL CHECK (note_type IN ('CREDIT_NOTE', 'DEBIT_NOTE')),
  note_no TEXT NOT NULL,
  note_date TEXT NOT NULL,
  account_code TEXT NOT NULL,
  receivable_account_code TEXT NOT NULL DEFAULT '1100',
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ar_notes_idem
  ON ar_notes (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_ar_notes_cust_date
  ON ar_notes (business_id, customer_id, note_date DESC);

CREATE TABLE IF NOT EXISTS ar_write_offs (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  legal_entity_id TEXT,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  write_off_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  expense_or_allowance_account_code TEXT NOT NULL DEFAULT '5250',
  receivable_account_code TEXT NOT NULL DEFAULT '1100',
  reason TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (approval_status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
  approval_id TEXT,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  requested_by_uid TEXT NOT NULL,
  approved_by_uid TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ar_write_offs_idem
  ON ar_write_offs (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_ar_write_offs_cust_status
  ON ar_write_offs (business_id, customer_id, approval_status, created_at DESC);

CREATE TABLE IF NOT EXISTS ar_dunning_rules (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  stage_code TEXT NOT NULL,
  days_overdue_min INTEGER NOT NULL DEFAULT 1,
  days_overdue_max INTEGER,
  channel TEXT NOT NULL DEFAULT 'both' CHECK (channel IN ('sms', 'whatsapp_link', 'both')),
  template_text TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_ar_dunning_rules_biz_stage
  ON ar_dunning_rules (business_id, active, days_overdue_min ASC);

CREATE TABLE IF NOT EXISTS ar_dunning_logs (
  id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  customer_id TEXT NOT NULL,
  invoice_id TEXT,
  rule_id TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'whatsapp_link')),
  phone TEXT NOT NULL,
  message_text TEXT NOT NULL,
  whatsapp_link TEXT,
  job_id TEXT,
  status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'SKIPPED')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ar_dunning_logs_idem
  ON ar_dunning_logs (business_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_ar_dunning_logs_cust_date
  ON ar_dunning_logs (business_id, customer_id, created_at DESC);
