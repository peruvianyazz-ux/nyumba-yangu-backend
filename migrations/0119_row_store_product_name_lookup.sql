-- Receiving stock by name must find that product without reading the catalogue.
ALTER TABLE biz_products ADD COLUMN name_key TEXT;
CREATE INDEX IF NOT EXISTS idx_biz_products_name ON biz_products (business_id, name_key);
