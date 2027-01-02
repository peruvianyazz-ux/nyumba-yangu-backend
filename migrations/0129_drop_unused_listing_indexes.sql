-- Each of these costs one written row per listing saved, and no query uses them:
-- category, county and town are compared through LOWER(), business_type through LIKE,
-- and vendor_uid is already the leading column of idx_vendor_listings_uid_id.
-- No data is removed. Recreate from 0004, 0007 or 0010 if a query ever needs one.
DROP INDEX IF EXISTS idx_vendor_listings_btype;
DROP INDEX IF EXISTS idx_vendor_listings_btype_loc_price;
DROP INDEX IF EXISTS idx_vendor_listings_town_price;
DROP INDEX IF EXISTS idx_vendor_listings_cat_loc_price;
DROP INDEX IF EXISTS idx_vendor_listings_vendor;
