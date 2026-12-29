-- Till files match products by barcode or an old code; refunds must find earlier credit notes for a receipt.
ALTER TABLE biz_products ADD COLUMN barcode_key TEXT;
ALTER TABLE biz_products ADD COLUMN prev_code_key TEXT;
CREATE INDEX IF NOT EXISTS idx_biz_products_barcode ON biz_products (business_id, barcode_key) WHERE barcode_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_biz_products_prev_code ON biz_products (business_id, prev_code_key) WHERE prev_code_key IS NOT NULL;
ALTER TABLE biz_sales ADD COLUMN credit_of TEXT;
CREATE INDEX IF NOT EXISTS idx_biz_sales_credit_of ON biz_sales (business_id, credit_of) WHERE credit_of IS NOT NULL;
