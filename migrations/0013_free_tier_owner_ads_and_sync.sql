-- Owner-scoped ads index and (vendor_uid, id) lookup index for single-row stock updates on Cloudflare D1 free tier
CREATE INDEX IF NOT EXISTS idx_ads_owner_updated ON ads (owner_uid, updated DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_listings_uid_id ON vendor_listings (vendor_uid, id);
