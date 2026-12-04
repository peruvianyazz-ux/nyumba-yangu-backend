-- 0011: Promotions offer pricing/expiry/department + safety buffer & price visibility shield
ALTER TABLE ads ADD COLUMN promo_price_kes REAL;
ALTER TABLE ads ADD COLUMN original_price_kes REAL;
ALTER TABLE ads ADD COLUMN valid_until TEXT;
ALTER TABLE ads ADD COLUMN department TEXT;
ALTER TABLE ads ADD COLUMN promo_badge TEXT;

ALTER TABLE vendor_listings ADD COLUMN safety_buffer REAL NOT NULL DEFAULT 0;
ALTER TABLE vendor_listings ADD COLUMN price_visibility_mode TEXT DEFAULT 'public_all';
ALTER TABLE vendor_listings ADD COLUMN geo_price_radius_km REAL DEFAULT 15;
