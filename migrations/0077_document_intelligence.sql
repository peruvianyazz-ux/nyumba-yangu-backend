-- 0077_document_intelligence.sql
-- Document Intelligence domain:
-- 1. Effective-dated daily scan & size quota rules (seed rows marked NEEDS_VERIFICATION)
-- 2. Per-business daily usage counters for O(1) quota enforcement
-- 3. Cached extractions by SHA-256 file_hash + editable drafts + proposed journals
-- 4. Per-field accuracy feedback log + O(1) calibrated confidence rollup stats
-- All business-owned rows carry business_id (and branch_id where relevant).
-- All monetary fields inside JSON/drafts use integer minor units (*_minor).

CREATE TABLE IF NOT EXISTS doc_intel_quota_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '*',
  tier_id TEXT NOT NULL CHECK (tier_id IN ('free', 'starter', 'growth', 'business', 'enterprise', '*')),
  daily_scan_limit INTEGER NOT NULL DEFAULT 10 CHECK (daily_scan_limit >= 0),
  daily_cache_hit_limit INTEGER NOT NULL DEFAULT 250 CHECK (daily_cache_hit_limit >= 0),
  max_file_bytes INTEGER NOT NULL DEFAULT 4194304 CHECK (max_file_bytes > 0),
  cache_ttl_days INTEGER NOT NULL DEFAULT 30 CHECK (cache_ttl_days >= 1),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_doc_intel_quota_lookup
  ON doc_intel_quota_rules (business_id, tier_id, active, effective_from DESC);

INSERT OR IGNORE INTO doc_intel_quota_rules (
  id, business_id, tier_id, daily_scan_limit, daily_cache_hit_limit,
  max_file_bytes, cache_ttl_days, effective_from, effective_to,
  verification_status, active, note, updated_by, created_at, updated_at
) VALUES
  (
    'di_quota_free_2026',
    '*',
    'free',
    5,
    100,
    2097152,
    30,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Editable baseline: Free tier 5 external vision extractions/day, 2 MiB max upload; verify commercial limits.',
    'system',
    '2026-12-06T00:00:00Z',
    '2026-12-06T00:00:00Z'
  ),
  (
    'di_quota_starter_2026',
    '*',
    'starter',
    25,
    250,
    4194304,
    30,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Editable baseline: Starter tier 25 external vision extractions/day, 4 MiB max upload; verify commercial limits.',
    'system',
    '2026-12-06T00:00:00Z',
    '2026-12-06T00:00:00Z'
  ),
  (
    'di_quota_growth_2026',
    '*',
    'growth',
    100,
    500,
    5242880,
    60,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Editable baseline: Growth tier 100 external vision extractions/day, 5 MiB max upload; verify commercial limits.',
    'system',
    '2026-12-06T00:00:00Z',
    '2026-12-06T00:00:00Z'
  ),
  (
    'di_quota_business_2026',
    '*',
    'business',
    300,
    1000,
    8388608,
    90,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Editable baseline: Business tier 300 external vision extractions/day, 8 MiB max upload; verify commercial limits.',
    'system',
    '2026-12-06T00:00:00Z',
    '2026-12-06T00:00:00Z'
  ),
  (
    'di_quota_enterprise_2026',
    '*',
    'enterprise',
    1000,
    2500,
    10485760,
    180,
    '2026-01-01',
    NULL,
    'NEEDS_VERIFICATION',
    1,
    'Editable baseline: Enterprise tier 1000 external vision extractions/day, 10 MiB max upload; verify commercial limits.',
    'system',
    '2026-12-06T00:00:00Z',
    '2026-12-06T00:00:00Z'
  );

CREATE TABLE IF NOT EXISTS doc_intel_usage_daily (
  business_id TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  scans_used INTEGER NOT NULL DEFAULT 0,
  provider_calls INTEGER NOT NULL DEFAULT 0,
  cache_hits INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, usage_date)
);

CREATE TABLE IF NOT EXISTS doc_intel_extractions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  document_id TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  filename TEXT,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  document_type TEXT NOT NULL CHECK (
    document_type IN ('supplier_invoice', 'receipt', 'delivery_note', 'bank_statement')
  ),
  vision_provider TEXT NOT NULL,
  vision_model TEXT NOT NULL,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  cached_from_extraction_id TEXT,
  status TEXT NOT NULL DEFAULT 'EXTRACTED' CHECK (
    status IN ('EXTRACTED', 'APPROVED', 'REJECTED', 'POSTED')
  ),
  raw_extraction_json TEXT NOT NULL,
  edited_draft_json TEXT NOT NULL,
  confidence_summary_json TEXT NOT NULL,
  approval_target_type TEXT CHECK (
    approval_target_type IN ('SUPPLIER_INVOICE_DRAFT', 'BUSINESS_EXPENSE_DRAFT')
  ),
  approved_target_id TEXT,
  proposed_journal_json TEXT,
  posted_journal_id TEXT,
  posted_ap_bill_id TEXT,
  idempotency_key TEXT,
  cache_expires_at TEXT,
  created_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  rejected_by TEXT,
  rejected_at TEXT,
  rejection_reason TEXT,
  posted_by TEXT,
  posted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_doc_intel_extractions_cache
  ON doc_intel_extractions (business_id, file_hash, document_type, vision_model, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_doc_intel_extractions_biz_status
  ON doc_intel_extractions (business_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_doc_intel_extractions_hash_any
  ON doc_intel_extractions (business_id, file_hash, document_type, created_at DESC);

CREATE TABLE IF NOT EXISTS doc_intel_field_feedback (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  extraction_id TEXT NOT NULL,
  document_type TEXT NOT NULL CHECK (
    document_type IN ('supplier_invoice', 'receipt', 'delivery_note', 'bank_statement')
  ),
  vision_provider TEXT NOT NULL,
  vision_model TEXT NOT NULL,
  field_name TEXT NOT NULL,
  extracted_value TEXT NOT NULL,
  approved_value TEXT NOT NULL,
  was_corrected INTEGER NOT NULL DEFAULT 0 CHECK (was_corrected IN (0, 1)),
  raw_confidence_bps INTEGER NOT NULL DEFAULT 5000,
  calibrated_confidence_bps INTEGER NOT NULL DEFAULT 5000,
  reviewed_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_doc_intel_feedback_biz_model
  ON doc_intel_field_feedback (business_id, document_type, vision_model, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_doc_intel_feedback_extraction
  ON doc_intel_field_feedback (business_id, extraction_id);

CREATE TABLE IF NOT EXISTS doc_intel_confidence_stats (
  business_id TEXT NOT NULL,
  document_type TEXT NOT NULL CHECK (
    document_type IN ('supplier_invoice', 'receipt', 'delivery_note', 'bank_statement')
  ),
  vision_model TEXT NOT NULL,
  field_name TEXT NOT NULL,
  sample_count INTEGER NOT NULL DEFAULT 0,
  exact_match_count INTEGER NOT NULL DEFAULT 0,
  correction_count INTEGER NOT NULL DEFAULT 0,
  sum_raw_confidence_bps INTEGER NOT NULL DEFAULT 0,
  last_accuracy_bps INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, document_type, vision_model, field_name)
);
