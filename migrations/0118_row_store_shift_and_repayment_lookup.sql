-- Closing a shift needs that shift's sales and the credit repaid during it, without reading all history.
ALTER TABLE biz_sales ADD COLUMN shift_id TEXT;
ALTER TABLE biz_sales ADD COLUMN repaid_on TEXT;
CREATE INDEX IF NOT EXISTS idx_biz_sales_shift ON biz_sales (business_id, shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_biz_sales_repaid ON biz_sales (business_id, repaid_on) WHERE repaid_on IS NOT NULL;
