-- 0025_jobs_queue.sql
-- Adds D1-backed jobs queue table, idempotent job_executions log,
-- and effective-dated affiliate_commission_rules (seed rows marked NEEDS_VERIFICATION).

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  type TEXT NOT NULL CHECK (
    type IN (
      'etims_submit',
      'notify_email',
      'notify_sms',
      'report_generate',
      'stock_sync',
      'affiliate_reconcile',
      'forecast_ingest'
    )
  ),
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'completed', 'failed', 'dead_letter')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_run_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  last_error TEXT,
  result_json TEXT,
  locked_by TEXT,
  locked_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, type, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_jobs_due
  ON jobs (status, next_run_at ASC);

CREATE INDEX IF NOT EXISTS idx_jobs_biz_status
  ON jobs (business_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_status_updated
  ON jobs (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS job_executions (
  business_id TEXT NOT NULL,
  job_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  job_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed')),
  output_json TEXT,
  executed_at TEXT NOT NULL,
  PRIMARY KEY (business_id, job_type, idempotency_key)
);

CREATE TABLE IF NOT EXISTS affiliate_commission_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL DEFAULT '*',
  rate_bps INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_affiliate_comm_rules_biz_date
  ON affiliate_commission_rules (business_id, effective_from DESC);

INSERT OR IGNORE INTO affiliate_commission_rules (
  id, business_id, rate_bps, effective_from, effective_to, verification_status, note, updated_at
) VALUES (
  'aff_comm_default',
  '*',
  0,
  '2026-01-01',
  NULL,
  'NEEDS_VERIFICATION',
  'Default affiliate commission rule placeholder; configure and verify rate_bps before live billing',
  '2026-12-06T00:00:00Z'
);
