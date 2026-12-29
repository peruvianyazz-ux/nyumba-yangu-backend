-- A payment code may sit in a sale's reference or its M-Pesa code; both must be findable.
ALTER TABLE biz_sales ADD COLUMN c2b_ref TEXT;
CREATE INDEX IF NOT EXISTS idx_biz_sales_c2b ON biz_sales (business_id, c2b_ref) WHERE c2b_ref IS NOT NULL;
