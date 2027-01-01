-- Marketplace browsing sorts by price; without this every page view read and sorted every listing.
CREATE INDEX IF NOT EXISTS idx_vendor_listings_price ON vendor_listings (price ASC);

-- Listings with no canonical product no longer cost a written row here. Every query that uses this
-- index compares canonical_id with a value, so rows without one were never read through it.
DROP INDEX IF EXISTS idx_vendor_listings_canonical_type;
CREATE INDEX IF NOT EXISTS idx_vendor_listings_canonical_type
  ON vendor_listings (canonical_id, listing_type, price ASC) WHERE canonical_id IS NOT NULL;
