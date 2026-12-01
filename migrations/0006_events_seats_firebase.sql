-- Migration 0006: Firebase Auth columns, Event seating & setup cost fields, and Vendor listing rich metadata
ALTER TABLE users ADD COLUMN firebase_uid TEXT;
ALTER TABLE users ADD COLUMN phone_number TEXT;
ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password';
ALTER TABLE users ADD COLUMN has_local_password INTEGER NOT NULL DEFAULT 1;

ALTER TABLE events ADD COLUMN event_type TEXT;
ALTER TABLE events ADD COLUMN dress_code TEXT;
ALTER TABLE events ADD COLUMN total_seats INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN tickets_sold INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN setup_cost_kes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN linked_sku_id TEXT;

ALTER TABLE vendor_listings ADD COLUMN business_type TEXT;
ALTER TABLE vendor_listings ADD COLUMN item_mode TEXT;
ALTER TABLE vendor_listings ADD COLUMN custom_fields TEXT;
ALTER TABLE vendor_listings ADD COLUMN image_url TEXT;

CREATE INDEX IF NOT EXISTS idx_users_firebase_uid ON users (firebase_uid);
CREATE INDEX IF NOT EXISTS idx_users_phone_number ON users (phone_number);
