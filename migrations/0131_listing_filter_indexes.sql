-- A county or category filter with few matches read every listing in the marketplace.
-- Each of the three indexes costs one written row per listing saved.
CREATE INDEX IF NOT EXISTS idx_vendor_listings_category_price ON vendor_listings (LOWER(category), price ASC);
CREATE INDEX IF NOT EXISTS idx_vendor_listings_county_price ON vendor_listings (LOWER(county), price ASC);
-- With both filters set, either single index reads its whole bucket when the pair has few listings.
CREATE INDEX IF NOT EXISTS idx_vendor_listings_county_category_price
  ON vendor_listings (LOWER(county), LOWER(category), price ASC);
