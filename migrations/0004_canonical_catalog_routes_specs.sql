-- Migration 0004: 500k+ Canonical Catalog, Kenyan Transport Routes, Vendor Listing Specs & 100k-Scale Indexes

ALTER TABLE vendor_listings ADD COLUMN canonical_key TEXT;
ALTER TABLE vendor_listings ADD COLUMN specs TEXT;
ALTER TABLE vendor_listings ADD COLUMN vendor_icon TEXT;
ALTER TABLE vendor_listings ADD COLUMN initial_stock REAL;
ALTER TABLE vendor_listings ADD COLUMN stock_display_mode TEXT;

CREATE INDEX IF NOT EXISTS idx_vendor_listings_canonical_price
  ON vendor_listings (canonical_key, price ASC);

CREATE INDEX IF NOT EXISTS idx_vendor_listings_cat_loc_price
  ON vendor_listings (category, county, town, price ASC);

CREATE INDEX IF NOT EXISTS idx_vendor_listings_vendor
  ON vendor_listings (vendor_uid);

CREATE TABLE IF NOT EXISTS canonical_catalog (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  canonical_key TEXT NOT NULL,
  department TEXT NOT NULL,
  category TEXT NOT NULL,
  brand TEXT,
  unit TEXT NOT NULL,
  specs TEXT,
  ref_price REAL NOT NULL DEFAULT 0,
  barcode TEXT,
  store_hint TEXT,
  county TEXT,
  search_text TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_canonical_catalog_key
  ON canonical_catalog (canonical_key);

CREATE INDEX IF NOT EXISTS idx_canonical_catalog_dept_price
  ON canonical_catalog (department, ref_price ASC);

CREATE INDEX IF NOT EXISTS idx_canonical_catalog_barcode
  ON canonical_catalog (barcode);

CREATE TABLE IF NOT EXISTS transport_routes (
  id TEXT PRIMARY KEY,
  origin_county TEXT NOT NULL,
  origin_town TEXT NOT NULL,
  destination_county TEXT NOT NULL,
  destination_town TEXT NOT NULL,
  mode TEXT NOT NULL,
  operator_hint TEXT,
  distance_km REAL NOT NULL DEFAULT 0,
  est_duration_min INTEGER NOT NULL DEFAULT 0,
  fare_min_kes REAL NOT NULL DEFAULT 0,
  fare_max_kes REAL NOT NULL DEFAULT 0,
  fare_typical_kes REAL NOT NULL DEFAULT 0,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_transport_routes_corridor
  ON transport_routes (origin_county, origin_town, destination_county, destination_town);

CREATE INDEX IF NOT EXISTS idx_transport_routes_dest
  ON transport_routes (destination_county, destination_town, mode);
