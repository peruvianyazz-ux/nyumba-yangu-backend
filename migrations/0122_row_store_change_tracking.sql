-- Lets a device read only the rows that changed since it last looked, instead of the whole catalogue.
ALTER TABLE biz_products ADD COLUMN changed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE biz_sales ADD COLUMN changed INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_biz_products_changed ON biz_products (business_id, changed);
CREATE INDEX IF NOT EXISTS idx_biz_sales_changed ON biz_sales (business_id, changed);

-- Removed products and voided sales, so a device can drop its copy.
CREATE TABLE IF NOT EXISTS biz_deleted (
  business_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  changed INTEGER NOT NULL,
  PRIMARY KEY (business_id, kind, id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_biz_deleted_changed ON biz_deleted (business_id, changed);
