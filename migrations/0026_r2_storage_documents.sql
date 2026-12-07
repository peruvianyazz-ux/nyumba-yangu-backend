-- 0026_r2_storage_documents.sql
-- Adds documents metadata & inline fallback table, O(1) per-tenant storage usage counter,
-- effective-dated storage_quota_rules per subscription tier (seed rows marked NEEDS_VERIFICATION),
-- batch inline-to-R2 migration progress tracking, and R2/inline columns on legacy media/receipt/vault tables.

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  kind TEXT NOT NULL CHECK (
    kind IN ('canonical_media', 'receipt', 'report_export', 'uploaded_document', 'vault_file')
  ),
  r2_key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  storage_backend TEXT NOT NULL DEFAULT 'r2' CHECK (storage_backend IN ('r2', 'inline')),
  inline_data_b64 TEXT,
  uploaded_by TEXT NOT NULL,
  linked_entity TEXT NOT NULL DEFAULT 'general',
  linked_entity_id TEXT,
  filename TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_documents_biz_kind_created
  ON documents (business_id, kind, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_documents_biz_hash
  ON documents (business_id, kind, content_hash);

CREATE INDEX IF NOT EXISTS idx_documents_biz_entity
  ON documents (business_id, linked_entity, linked_entity_id);

CREATE INDEX IF NOT EXISTS idx_documents_backend_active
  ON documents (storage_backend, deleted_at, created_at ASC);

CREATE TABLE IF NOT EXISTS tenant_storage_usage (
  business_id TEXT PRIMARY KEY,
  used_bytes INTEGER NOT NULL DEFAULT 0,
  document_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_quota_rules (
  id TEXT PRIMARY KEY,
  tier_id TEXT NOT NULL CHECK (tier_id IN ('free', 'starter', 'growth', 'business', 'enterprise')),
  quota_bytes INTEGER NOT NULL,
  max_file_bytes INTEGER NOT NULL,
  overage_unit_bytes INTEGER NOT NULL DEFAULT 104857600,
  overage_rate_minor INTEGER NOT NULL DEFAULT 0,
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_storage_quota_rules_tier_date
  ON storage_quota_rules (tier_id, effective_from DESC);

INSERT OR IGNORE INTO storage_quota_rules (
  id, tier_id, quota_bytes, max_file_bytes, overage_unit_bytes, overage_rate_minor,
  tax_ty_cd, effective_from, effective_to, verification_status, note, updated_at
) VALUES
  ('sq_free_2026', 'free', 52428800, 2097152, 104857600, 0, 'B', '2026-01-01', NULL, 'NEEDS_VERIFICATION', '50 MB quota placeholder for free tier; verify commercial limits', '2026-12-06T00:00:00Z'),
  ('sq_starter_2026', 'starter', 262144000, 5242880, 104857600, 0, 'B', '2026-01-01', NULL, 'NEEDS_VERIFICATION', '250 MB quota placeholder for starter tier; verify commercial limits', '2026-12-06T00:00:00Z'),
  ('sq_growth_2026', 'growth', 2147483648, 10485760, 104857600, 0, 'B', '2026-01-01', NULL, 'NEEDS_VERIFICATION', '2 GB quota placeholder for growth tier; verify commercial limits', '2026-12-06T00:00:00Z'),
  ('sq_business_2026', 'business', 10737418240, 15728640, 104857600, 0, 'B', '2026-01-01', NULL, 'NEEDS_VERIFICATION', '10 GB quota placeholder for business tier; verify commercial limits', '2026-12-06T00:00:00Z'),
  ('sq_enterprise_2026', 'enterprise', 53687091200, 26214400, 104857600, 0, 'B', '2026-01-01', NULL, 'NEEDS_VERIFICATION', '50 GB quota placeholder for enterprise tier; verify commercial limits', '2026-12-06T00:00:00Z');

CREATE TABLE IF NOT EXISTS storage_migration_progress (
  scope_id TEXT PRIMARY KEY,
  phase TEXT NOT NULL DEFAULT 'canonical_media',
  cursor_offset INTEGER NOT NULL DEFAULT 0,
  migrated_count INTEGER NOT NULL DEFAULT 0,
  bytes_migrated INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'failed')),
  last_error TEXT,
  updated_at TEXT NOT NULL
);

ALTER TABLE pos_receipt_batches ADD COLUMN r2_key TEXT;
ALTER TABLE pos_receipt_batches ADD COLUMN document_id TEXT;

ALTER TABLE encrypted_files ADD COLUMN content_hash TEXT;
ALTER TABLE encrypted_files ADD COLUMN inline_fallback TEXT;
ALTER TABLE encrypted_files ADD COLUMN storage_backend TEXT NOT NULL DEFAULT 'r2';

ALTER TABLE canonical_media ADD COLUMN business_id TEXT;
ALTER TABLE canonical_media ADD COLUMN storage_backend TEXT NOT NULL DEFAULT 'inline';
