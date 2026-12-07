-- 0026_documents_r2_storage.sql
-- Adds documents registry, per-tenant storage usage counters, effective-dated
-- subscription-tier storage quota rules (seed rows marked NEEDS_VERIFICATION),
-- and inline-fallback + migration tracking columns on encrypted_files and canonical_media.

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
  uploaded_by TEXT NOT NULL,
  linked_entity TEXT,
  filename TEXT,
  storage_backend TEXT NOT NULL DEFAULT 'inline_d1'
    CHECK (storage_backend IN ('r2', 'inline_d1')),
  inline_fallback TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_documents_biz_kind
  ON documents (business_id, kind, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_documents_biz_hash
  ON documents (business_id, content_hash);

CREATE INDEX IF NOT EXISTS idx_documents_biz_entity
  ON documents (business_id, linked_entity);

CREATE INDEX IF NOT EXISTS idx_documents_inline_mig
  ON documents (storage_backend, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_documents_r2_key
  ON documents (r2_key);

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
  id, tier_id, quota_bytes, max_file_bytes, effective_from, effective_to, verification_status, note, updated_at
) VALUES
  (
    'sq_free_2026',
    'free',
    26214400,
    2097152,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Free tier default 25 MiB storage quota / 2 MiB max object; verify commercial limits',
    '2026-12-06T00:00:00Z'
  ),
  (
    'sq_starter_2026',
    'starter',
    262144000,
    5242880,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Starter tier default 250 MiB storage quota / 5 MiB max object; verify commercial limits',
    '2026-12-06T00:00:00Z'
  ),
  (
    'sq_growth_2026',
    'growth',
    2147483648,
    10485760,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Growth tier default 2 GiB storage quota / 10 MiB max object; verify commercial limits',
    '2026-12-06T00:00:00Z'
  ),
  (
    'sq_business_2026',
    'business',
    10737418240,
    20971520,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Business tier default 10 GiB storage quota / 20 MiB max object; verify commercial limits',
    '2026-12-06T00:00:00Z'
  ),
  (
    'sq_enterprise_2026',
    'enterprise',
    53687091200,
    52428800,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    'Enterprise tier default 50 GiB storage quota / 50 MiB max object; verify commercial limits',
    '2026-12-06T00:00:00Z'
  );

ALTER TABLE encrypted_files ADD COLUMN content_hash TEXT;
ALTER TABLE encrypted_files ADD COLUMN inline_fallback TEXT;
ALTER TABLE encrypted_files ADD COLUMN storage_backend TEXT NOT NULL DEFAULT 'r2';

ALTER TABLE canonical_media ADD COLUMN business_id TEXT;
ALTER TABLE canonical_media ADD COLUMN storage_backend TEXT NOT NULL DEFAULT 'inline_d1';

CREATE INDEX IF NOT EXISTS idx_canonical_media_inline_mig
  ON canonical_media (storage_backend, created_at ASC);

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
