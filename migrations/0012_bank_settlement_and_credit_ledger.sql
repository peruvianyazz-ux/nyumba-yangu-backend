-- Tenant-scoped unique payment reference guard for bank transfers, M-Pesa, and card RRN
CREATE TABLE IF NOT EXISTS sales_external_refs (
  tenant_id TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  external_ref TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, payment_method, external_ref)
);

CREATE INDEX IF NOT EXISTS idx_sales_ext_ref_receipt ON sales_external_refs (tenant_id, receipt_id);
