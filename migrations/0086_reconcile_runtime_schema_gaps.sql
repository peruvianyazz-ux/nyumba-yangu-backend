-- 0086_reconcile_runtime_schema_gaps.sql
-- Forward-only additive migration bringing all /migrations/*.sql schemas into parity
-- with columns and indexes previously created only via runtime DDL in worker/index.ts.
--
-- IMPORTANT FOR PRODUCTION D1 RECONCILIATION:
-- Production D1 (maze-db) previously received some of these columns via runtime
-- ensureExtendedTables() DDL before wrangler d1 migrations apply was wired into CI.
-- Before applying 0086 automatically to production, reconcile d1_migrations and
-- verify existing columns on vendor_listings, ads, and vendor_etims_billing.

-- 1) vendor_listings runtime-added columns
ALTER TABLE vendor_listings ADD COLUMN verified_b2b_supplier INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vendor_listings ADD COLUMN promo_price REAL;
ALTER TABLE vendor_listings ADD COLUMN promo_label TEXT;
ALTER TABLE vendor_listings ADD COLUMN promo_discount_pct REAL;
ALTER TABLE vendor_listings ADD COLUMN promo_ends_at TEXT;
ALTER TABLE vendor_listings ADD COLUMN has_safety_buffer INTEGER NOT NULL DEFAULT 0;

-- 2) ads runtime-added columns
ALTER TABLE ads ADD COLUMN owner_business_type TEXT;
ALTER TABLE ads ADD COLUMN verified_b2b_supplier INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ads ADD COLUMN ad_tier TEXT;
ALTER TABLE ads ADD COLUMN tier_label TEXT;
ALTER TABLE ads ADD COLUMN duration_days INTEGER;
ALTER TABLE ads ADD COLUMN priority_rank INTEGER;
ALTER TABLE ads ADD COLUMN expires_at TEXT;

-- 3) vendor_etims_billing runtime-added column
ALTER TABLE vendor_etims_billing ADD COLUMN etims_override_reason TEXT;

-- 4) Runtime-added non-destructive indexes
CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone_number);
CREATE INDEX IF NOT EXISTS idx_daily_branch_summary_uid_summary_date
  ON daily_branch_summary (uid, summary_date DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_sale_uuids_owner_created
  ON vendor_sale_uuids (owner_uid, created_at DESC);
