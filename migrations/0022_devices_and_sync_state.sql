-- 0022_devices_and_sync_state.sql
-- Adds registered POS till devices table, sale_uuid uniqueness index on vendor_sales,
-- and effective-dated tax_rate_rules table (seed rows marked NEEDS_VERIFICATION).

CREATE TABLE IF NOT EXISTS devices (
  business_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  label TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web',
  last_seen TEXT NOT NULL,
  last_sync_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_devices_biz_last_seen
  ON devices (business_id, last_seen DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_vendor_sales_biz_sale_uuid
  ON vendor_sales (business_id, sale_uuid)
  WHERE sale_uuid IS NOT NULL;

CREATE TABLE IF NOT EXISTS tax_rate_rules (
  id TEXT PRIMARY KEY,
  tax_ty_cd TEXT NOT NULL,
  rate_bps INTEGER NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tax_rate_rules_code_date
  ON tax_rate_rules (tax_ty_cd, effective_from DESC);

INSERT OR IGNORE INTO tax_rate_rules (
  id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status, note, updated_at
) VALUES
  ('kra_tax_a_exempt', 'A', 0, '2020-01-01', NULL, 'NEEDS_VERIFICATION', 'Pending regulatory verification', '2026-12-06T00:00:00Z'),
  ('kra_tax_b_std', 'B', 1600, '2021-01-01', NULL, 'NEEDS_VERIFICATION', 'Pending regulatory verification', '2026-12-06T00:00:00Z'),
  ('kra_tax_c_zero', 'C', 0, '2020-01-01', NULL, 'NEEDS_VERIFICATION', 'Pending regulatory verification', '2026-12-06T00:00:00Z'),
  ('kra_tax_d_nonvat', 'D', 0, '2020-01-01', NULL, 'NEEDS_VERIFICATION', 'Pending regulatory verification', '2026-12-06T00:00:00Z'),
  ('kra_tax_e_reduced', 'E', 800, '2023-07-01', NULL, 'NEEDS_VERIFICATION', 'Pending regulatory verification', '2026-12-06T00:00:00Z');
