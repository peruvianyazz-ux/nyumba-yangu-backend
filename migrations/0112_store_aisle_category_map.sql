-- Physical shop-floor aisles are separate from product taxonomy and warehouse stock.
-- A standard business category may be assigned to one aisle in each business.
CREATE TABLE IF NOT EXISTS business_store_aisles (
  business_id TEXT NOT NULL,
  aisle_id TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, aisle_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_business_store_aisles_name
  ON business_store_aisles (business_id, LOWER(name));

CREATE TABLE IF NOT EXISTS business_category_aisles (
  business_id TEXT NOT NULL,
  business_category_id TEXT NOT NULL,
  aisle_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, business_category_id)
);

CREATE INDEX IF NOT EXISTS idx_business_category_aisles_aisle
  ON business_category_aisles (business_id, aisle_id);
