-- Composite covering indexes & KV expiry index to minimize D1 rows read on Cloudflare free tier
CREATE INDEX IF NOT EXISTS idx_events_county_date_feat ON events (county, event_date, is_featured DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_listings_btype_loc_price ON vendor_listings (business_type, county, town, price ASC);
CREATE INDEX IF NOT EXISTS idx_vendor_listings_town_price ON vendor_listings (county, town, price ASC);
CREATE INDEX IF NOT EXISTS idx_kv_store_expires ON kv_store (expires_at);
CREATE INDEX IF NOT EXISTS idx_market_prices_canon_date ON market_prices (product, date DESC);

