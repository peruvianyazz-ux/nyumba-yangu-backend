-- A-3a: public dashboard address for a business. Additive only.
ALTER TABLE business_profile_pages ADD COLUMN slug TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_business_profile_pages_slug ON business_profile_pages (slug) WHERE slug IS NOT NULL;
