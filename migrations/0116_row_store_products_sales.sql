-- One row per product and per sale line, so a sale touches only what it changes.
-- Not used by any live request yet; empty tables cost nothing to keep.
-- WITHOUT ROWID keeps each primary key in the table itself, so there is no second index to write.
CREATE TABLE IF NOT EXISTS biz_products (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  sku_code TEXT NOT NULL,
  stock REAL NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1,
  doc TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
) WITHOUT ROWID;

CREATE UNIQUE INDEX IF NOT EXISTS idx_biz_products_code ON biz_products (business_id, sku_code COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS biz_sales (
  business_id TEXT NOT NULL,
  id TEXT NOT NULL,
  receipt_id TEXT,
  sale_uuid TEXT,
  payment_ref TEXT,
  doc TEXT NOT NULL,
  PRIMARY KEY (business_id, id)
) WITHOUT ROWID;

-- Partial indexes: a sale without the value costs no extra index write.
CREATE INDEX IF NOT EXISTS idx_biz_sales_receipt ON biz_sales (business_id, receipt_id) WHERE receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_biz_sales_uuid ON biz_sales (business_id, sale_uuid) WHERE sale_uuid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_biz_sales_payment ON biz_sales (business_id, payment_ref) WHERE payment_ref IS NOT NULL;
