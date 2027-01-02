-- A town or wholesale-only filter with few matches read every listing.
-- The town index costs one written row per listing saved. The wholesale index only holds wholesalers'
-- listings, so retail shops pay nothing for it. Its WHERE must match B2B_LISTING_SQL in worker/index.ts.
CREATE INDEX IF NOT EXISTS idx_vendor_listings_town_filter ON vendor_listings (LOWER(town), price ASC);
CREATE INDEX IF NOT EXISTS idx_vendor_listings_b2b_price ON vendor_listings (price ASC) WHERE (LOWER(COALESCE(business_type, '')) LIKE '%wholesal%' OR LOWER(COALESCE(business_type, '')) LIKE '%distributor%' OR COALESCE(verified_b2b_supplier, 0) = 1);
