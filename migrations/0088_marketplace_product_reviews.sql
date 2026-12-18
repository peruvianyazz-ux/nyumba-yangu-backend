-- 0088_marketplace_product_reviews.sql
-- Consumer product ratings and written reviews.
-- One review per signed-in shopper per listing; subsequent submissions edit that review.

CREATE TABLE IF NOT EXISTS marketplace_product_reviews (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL,
  vendor_uid TEXT NOT NULL,
  reviewer_uid TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  review_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'hidden')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (listing_id, reviewer_uid)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_product_reviews_listing
  ON marketplace_product_reviews (listing_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_marketplace_product_reviews_vendor
  ON marketplace_product_reviews (vendor_uid, status, created_at DESC);
