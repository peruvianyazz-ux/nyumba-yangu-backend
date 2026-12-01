-- Migration 0003: Local Events table + barcode column on public vendor_listings

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  owner_username TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  county TEXT NOT NULL,
  venue TEXT NOT NULL,
  event_date TEXT NOT NULL,
  event_time TEXT NOT NULL DEFAULT '10:00',
  entry_fee_kes INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  organizer_name TEXT NOT NULL,
  is_featured INTEGER NOT NULL DEFAULT 0,
  mpesa_receipt TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_events_county_date
  ON events (county, is_featured DESC, event_date ASC);

ALTER TABLE vendor_listings ADD COLUMN barcode TEXT;
