-- Stock held outside a business's main location. The main/default figure stays on biz_products.stock,
-- so a single-location shop writes nothing here. Nothing reads this table until warehouse moves to biz_*.
-- Recovery: drop the table while it is unused.
CREATE TABLE IF NOT EXISTS biz_stock_levels (
  business_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  warehouse_id TEXT NOT NULL DEFAULT 'default',
  qty REAL NOT NULL DEFAULT 0,
  reserved_qty REAL NOT NULL DEFAULT 0,
  safety_buffer REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1,
  changed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, product_id, branch_id, warehouse_id),
  CHECK (NOT (branch_id = 'main' AND warehouse_id = 'default'))
) WITHOUT ROWID;
