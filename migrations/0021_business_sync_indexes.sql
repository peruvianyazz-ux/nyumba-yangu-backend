-- 0021_business_sync_indexes.sql
-- Adds monotonic per-business sync_rev counter, covering (business_id, rev, ...) indexes
-- for bounded incremental sync, and sync_idempotency for push deduplication.

ALTER TABLE vendor_states
  ADD COLUMN sync_rev INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_vendor_skus_biz_rev
  ON vendor_skus (business_id, rev, id);

CREATE INDEX IF NOT EXISTS idx_vendor_stock_levels_biz_rev
  ON vendor_stock_levels (business_id, rev, sku_id, branch_id, warehouse_id);

CREATE INDEX IF NOT EXISTS idx_vendor_sales_biz_rev
  ON vendor_sales (business_id, rev, id);

CREATE INDEX IF NOT EXISTS idx_vendor_sale_lines_biz_rev
  ON vendor_sale_lines (business_id, rev, id);

CREATE INDEX IF NOT EXISTS idx_vendor_restocks_biz_rev
  ON vendor_restocks (business_id, rev, id);

CREATE INDEX IF NOT EXISTS idx_vendor_restock_lines_biz_rev
  ON vendor_restock_lines (business_id, rev, id);

CREATE INDEX IF NOT EXISTS idx_b2b_orders_biz_rev
  ON b2b_orders (business_id, rev, id, direction);

CREATE INDEX IF NOT EXISTS idx_b2b_order_lines_biz_rev
  ON b2b_order_lines (business_id, rev, id);

CREATE TABLE IF NOT EXISTS sync_idempotency (
  business_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  table_name TEXT NOT NULL,
  row_key TEXT NOT NULL,
  status TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_sync_idempotency_expires
  ON sync_idempotency (expires_at);
