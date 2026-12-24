-- Company dashboard branding chosen by the owner. Additive only.
ALTER TABLE business_profile_pages ADD COLUMN company_name TEXT;
ALTER TABLE business_profile_pages ADD COLUMN logo TEXT;
ALTER TABLE business_profile_pages ADD COLUMN colors_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE business_profile_pages ADD COLUMN details_json TEXT NOT NULL DEFAULT '[]';
