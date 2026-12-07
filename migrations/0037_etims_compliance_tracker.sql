-- 0037_etims_compliance_tracker.sql
-- KRA eTIMS Per-Invoice Submission Tracker, Buyer-Initiated & Reverse Invoicing,
-- Stock Master & Stock Movement (saveItem / saveStockIO) Reporting,
-- Effective-Dated Regulatory Rules, and Cross-Tenant Admin Rejection Audit.
-- All money is stored as integer minor units (*_minor); quantities in stock movements use integer milli-units (qty_milli).
-- Regulatory thresholds and rules are seeded as NEEDS_VERIFICATION database rows.

-- 1. Effective-Dated eTIMS Regulatory Rules (never hardcoded in worker/UI constants)
CREATE TABLE IF NOT EXISTS etims_regulatory_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  rule_code TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  int_value INTEGER NOT NULL DEFAULT 0,
  text_value TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, rule_code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_etims_reg_rules_lookup
  ON etims_regulatory_rules (business_id, rule_code, active, effective_from DESC);

-- 2. Per-Invoice Submission Status Tracker (queued, sent, accepted, rejected, retrying)
CREATE TABLE IF NOT EXISTS etims_submissions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  receipt_id TEXT NOT NULL,
  receipt_no TEXT,
  invc_no INTEGER NOT NULL DEFAULT 0,
  org_invc_no INTEGER,
  doc_kind TEXT NOT NULL DEFAULT 'POS_SALE'
    CHECK (doc_kind IN ('POS_SALE', 'CREDIT_NOTE', 'BUYER_INITIATED', 'REVERSE_INVOICE')),
  rcpt_ty_cd TEXT NOT NULL DEFAULT 'S'
    CHECK (rcpt_ty_cd IN ('S', 'R', 'P')),
  mode TEXT NOT NULL DEFAULT 'oscu'
    CHECK (mode IN ('oscu', 'vscu', 'manual_offline')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sent', 'accepted', 'rejected', 'retrying')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at TEXT,
  kra_result_cd TEXT,
  kra_result_msg TEXT,
  rejection_reason TEXT,
  cu_invc_no TEXT,
  sdc_id TEXT,
  rcpt_sign TEXT,
  qr_url TEXT,
  is_compliant_tax_invoice INTEGER NOT NULL DEFAULT 0
    CHECK (is_compliant_tax_invoice IN (0, 1)),
  compliance_label TEXT NOT NULL DEFAULT 'PROVISIONAL RECEIPT — NOT A COMPLIANT TAX INVOICE',
  sales_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  tax_rule_version TEXT,
  counterparty_name TEXT,
  counterparty_pin TEXT,
  counterparty_id_no TEXT,
  journal_id TEXT,
  payload_json TEXT NOT NULL,
  response_json TEXT,
  resolution_status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (resolution_status IN ('OPEN', 'RESOLVED', 'IGNORED')),
  resolved_by TEXT,
  resolved_at TEXT,
  resolution_note TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_etims_submissions_biz_status
  ON etims_submissions (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_etims_submissions_biz_period
  ON etims_submissions (business_id, period_ym, status, sales_date DESC);

CREATE INDEX IF NOT EXISTS idx_etims_submissions_receipt
  ON etims_submissions (business_id, receipt_id);

CREATE INDEX IF NOT EXISTS idx_etims_submissions_admin_rejections
  ON etims_submissions (status, resolution_status, updated_at DESC);

-- 3. Immutable Submission Status Transition Audit Log
CREATE TABLE IF NOT EXISTS etims_submission_events (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  from_status TEXT,
  to_status TEXT NOT NULL
    CHECK (to_status IN ('queued', 'sent', 'accepted', 'rejected', 'retrying')),
  kra_result_cd TEXT,
  reason TEXT,
  actor_uid TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_etims_submission_events_sub
  ON etims_submission_events (business_id, submission_id, created_at ASC);

-- 4. Buyer-Initiated & Reverse Invoicing (Purchases from Small / Unregistered Suppliers)
CREATE TABLE IF NOT EXISTS etims_reverse_invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  invoice_no TEXT NOT NULL,
  invoice_type TEXT NOT NULL DEFAULT 'BUYER_INITIATED'
    CHECK (invoice_type IN ('BUYER_INITIATED', 'REVERSE_INVOICE')),
  tx_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  supplier_name TEXT NOT NULL,
  supplier_pin TEXT,
  supplier_id_no TEXT,
  supplier_phone TEXT,
  small_supplier_status TEXT NOT NULL DEFAULT 'UNREGISTERED_SMALL'
    CHECK (small_supplier_status IN ('UNREGISTERED_SMALL', 'NON_VAT_PRESUMPTIVE', 'TOT_REGISTERED', 'NEEDS_VERIFICATION')),
  jurisdiction_id TEXT NOT NULL,
  tax_category_id TEXT NOT NULL,
  tax_rate_id TEXT,
  rule_version TEXT NOT NULL,
  rate_bps INTEGER NOT NULL DEFAULT 0,
  wht_rate_bps INTEGER NOT NULL DEFAULT 0,
  tax_inclusive INTEGER NOT NULL DEFAULT 0,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  wht_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  net_payable_minor INTEGER NOT NULL DEFAULT 0,
  settlement_mode TEXT NOT NULL DEFAULT 'AP_CREDIT'
    CHECK (settlement_mode IN ('AP_CREDIT', 'CASH', 'MPESA', 'BANK')),
  tax_verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (tax_verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  lines_json TEXT NOT NULL,
  submission_id TEXT,
  journal_id TEXT,
  note TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_etims_reverse_inv_biz_period
  ON etims_reverse_invoices (business_id, period_ym, tx_date DESC);

-- 5. KRA Stock Master Registry (saveItem / saveStockMaster aligned)
CREATE TABLE IF NOT EXISTS etims_stock_master (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  item_cd TEXT NOT NULL,
  item_cls_cd TEXT NOT NULL,
  item_ty_cd TEXT NOT NULL DEFAULT '2',
  item_nm TEXT NOT NULL,
  pkg_unit_cd TEXT NOT NULL DEFAULT 'NT',
  qty_unit_cd TEXT NOT NULL DEFAULT 'U',
  tax_ty_cd TEXT NOT NULL DEFAULT 'B'
    CHECK (tax_ty_cd IN ('A', 'B', 'C', 'D', 'E')),
  dft_prc_minor INTEGER NOT NULL DEFAULT 0,
  opening_qty_milli INTEGER NOT NULL DEFAULT 0,
  current_qty_milli INTEGER NOT NULL DEFAULT 0,
  kra_sync_status TEXT NOT NULL DEFAULT 'queued'
    CHECK (kra_sync_status IN ('queued', 'sent', 'accepted', 'rejected', 'retrying')),
  kra_result_cd TEXT,
  kra_result_msg TEXT,
  last_synced_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_etims_stock_master_biz
  ON etims_stock_master (business_id, branch_id, kra_sync_status);

-- 6. KRA Stock Movement Reporting (saveStockIO aligned)
CREATE TABLE IF NOT EXISTS etims_stock_movements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sar_no INTEGER NOT NULL DEFAULT 0,
  org_sar_no INTEGER NOT NULL DEFAULT 0,
  sku_id TEXT NOT NULL,
  item_cd TEXT NOT NULL,
  reg_ty_cd TEXT NOT NULL DEFAULT 'M'
    CHECK (reg_ty_cd IN ('A', 'M')),
  sar_ty_cd TEXT NOT NULL
    CHECK (sar_ty_cd IN ('01', '02', '03', '04', '05', '06', '11', '12', '13', '14', '15', '16')),
  ocrn_dt TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  qty_milli INTEGER NOT NULL,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  taxbl_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  tot_minor INTEGER NOT NULL DEFAULT 0,
  reference_id TEXT,
  note TEXT,
  kra_sync_status TEXT NOT NULL DEFAULT 'queued'
    CHECK (kra_sync_status IN ('queued', 'sent', 'accepted', 'rejected', 'retrying')),
  kra_result_cd TEXT,
  kra_result_msg TEXT,
  payload_json TEXT NOT NULL,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_etims_stock_movements_biz_period
  ON etims_stock_movements (business_id, period_ym, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_etims_stock_movements_sku
  ON etims_stock_movements (business_id, sku_id, created_at DESC);
