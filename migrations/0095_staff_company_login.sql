-- Company ID and password for staff (step 1). Additive only. The PIN columns stay until the till test passes.
ALTER TABLE shop_staff ADD COLUMN company_id TEXT;
ALTER TABLE shop_staff ADD COLUMN password_salt TEXT;
ALTER TABLE shop_staff ADD COLUMN password_hash TEXT;
ALTER TABLE shop_staff ADD COLUMN password_set_at INTEGER;
ALTER TABLE shop_staff ADD COLUMN contract_end TEXT;
ALTER TABLE shop_staff ADD COLUMN lock_stage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shop_staff ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shop_staff ADD COLUMN locked_until INTEGER;
ALTER TABLE shop_staff ADD COLUMN permanently_locked INTEGER NOT NULL DEFAULT 0;
-- A company ID is unique inside one business only, so two businesses may issue the same code.
CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_staff_company_id ON shop_staff (shop_uid, company_id);
