-- 0073_fraud_anomaly_detection.sql
-- Fraud & Anomaly Detection Engine (after Prompt 8):
-- 1) Effective-dated fraud_detector_rules (adjustable rule-based & statistical thresholds;
--    all seeded rows marked NEEDS_VERIFICATION)
-- 2) fraud_alerts with severity, risk_score ranking, exposure_minor, and status
--    ('open' | 'reviewed' | 'dismissed' | 'confirmed')
-- 3) fraud_alert_evidence rows linked to alerts for audit evidence packs
-- 4) fraud_scan_runs idempotency & scan history log (heavy detection runs client-side in Web Worker)
-- All monetary values stored as integer minor units (*_minor); percentages in basis points (*_bps);
-- z-score thresholds in integer hundredths (*_x100, e.g. 200 = 2.00 sigma).

CREATE TABLE IF NOT EXISTS fraud_detector_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '*',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'VOID_SPIKE_ZSCORE_X100',
      'VOID_MIN_COUNT',
      'REFUND_SPIKE_ZSCORE_X100',
      'REFUND_MIN_COUNT',
      'DISCOUNT_ABUSE_BPS',
      'DISCOUNT_CASHIER_ZSCORE_X100',
      'CASH_VARIANCE_ABS_MINOR',
      'CASH_VARIANCE_TREND_SHIFTS',
      'STOCK_ADJ_ZSCORE_X100',
      'STOCK_ADJ_ABS_VALUE_MINOR',
      'DUP_SUPPLIER_NAME_SIM_BPS',
      'JOURNAL_BACKDATE_DAYS',
      'BUSINESS_OPEN_HOUR',
      'BUSINESS_CLOSE_HOUR',
      'ROUND_NUMBER_MOD_MINOR',
      'ROUND_NUMBER_MIN_RATIO_BPS',
      'ROUND_NUMBER_MIN_SAMPLE',
      'MARGIN_DROP_BPS',
      'MARGIN_DROP_ZSCORE_X100'
    )
  ),
  value_int INTEGER NOT NULL CHECK (value_int >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('bps', 'x100', 'count', 'minor', 'days', 'hour')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_fraud_rules_lookup
  ON fraud_detector_rules (business_id, branch_id, rule_key, effective_from DESC);

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_void_z_' || b.id, b.id, '*', 'VOID_SPIKE_ZSCORE_X100', 200, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Cashier void rate z-score threshold (200 = 2.00 std dev above peer mean).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_void_min_' || b.id, b.id, '*', 'VOID_MIN_COUNT', 3, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum voided transactions in window before flagging a cashier void spike.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_ref_z_' || b.id, b.id, '*', 'REFUND_SPIKE_ZSCORE_X100', 200, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Cashier refund/credit-note rate z-score threshold (200 = 2.00 std dev above peer mean).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_ref_min_' || b.id, b.id, '*', 'REFUND_MIN_COUNT', 3, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum refund transactions in window before flagging a cashier refund spike.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_disc_bps_' || b.id, b.id, '*', 'DISCOUNT_ABUSE_BPS', 2000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Single-sale or override discount ceiling (2000 bps = 20.00%) before flagging discount abuse.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_disc_z_' || b.id, b.id, '*', 'DISCOUNT_CASHIER_ZSCORE_X100', 200, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Cashier average discount rate z-score threshold (200 = 2.00 std dev above peers).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_cash_abs_' || b.id, b.id, '*', 'CASH_VARIANCE_ABS_MINOR', 50000, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Single shift cash shortage/overage threshold in minor units (50000 = KES 500.00).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_cash_tr_' || b.id, b.id, '*', 'CASH_VARIANCE_TREND_SHIFTS', 3, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Consecutive short shifts required to flag a cash variance trend.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_stk_z_' || b.id, b.id, '*', 'STOCK_ADJ_ZSCORE_X100', 250, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Statistical z-score threshold for unusual stock adjustment quantities (250 = 2.50 std dev).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_stk_val_' || b.id, b.id, '*', 'STOCK_ADJ_ABS_VALUE_MINOR', 1000000, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Absolute stock adjustment value threshold (1000000 = KES 10,000.00).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_sup_sim_' || b.id, b.id, '*', 'DUP_SUPPLIER_NAME_SIM_BPS', 8500, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Fuzzy supplier name similarity threshold (8500 bps = 85.00%) for duplicate vendor detection.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_jnl_bd_' || b.id, b.id, '*', 'JOURNAL_BACKDATE_DAYS', 7, 'days',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Maximum allowed days between entry_date and created_at before flagging backdated journals.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_open_hr_' || b.id, b.id, '*', 'BUSINESS_OPEN_HOUR', 6, 'hour',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Normal operating opening hour (06:00 EAT) for after-hours activity detection.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_close_hr_' || b.id, b.id, '*', 'BUSINESS_CLOSE_HOUR', 22, 'hour',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Normal operating closing hour (22:00 EAT) for after-hours activity detection.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_rnd_mod_' || b.id, b.id, '*', 'ROUND_NUMBER_MOD_MINOR', 100000, 'minor',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Round-number divisor in minor units (100000 = exact KES 1,000 multiples).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_rnd_rat_' || b.id, b.id, '*', 'ROUND_NUMBER_MIN_RATIO_BPS', 4000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum round-number transaction share (4000 bps = 40.00%) to flag round-number clustering.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_rnd_smp_' || b.id, b.id, '*', 'ROUND_NUMBER_MIN_SAMPLE', 5, 'count',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum sample size per actor/supplier before testing round-number clustering.',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_mgn_bps_' || b.id, b.id, '*', 'MARGIN_DROP_BPS', 1000, 'bps',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Minimum sudden SKU gross margin drop (1000 bps = 10.00 pp below baseline).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO fraud_detector_rules (
  id, business_id, branch_id, rule_key, value_int, unit,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'fdr_mgn_z_' || b.id, b.id, '*', 'MARGIN_DROP_ZSCORE_X100', 200, 'x100',
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'SKU margin drop z-score threshold (200 = 2.00 std dev below historical SKU margin).',
  b.owner_uid, b.created_at, b.created_at
FROM businesses b;

CREATE TABLE IF NOT EXISTS fraud_alerts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  detector_key TEXT NOT NULL CHECK (
    detector_key IN (
      'VOID_REFUND_SPIKE',
      'DISCOUNT_ABUSE',
      'CASH_VARIANCE_TREND',
      'UNUSUAL_STOCK_ADJUSTMENT',
      'DUPLICATE_SUPPLIER_INVOICE',
      'DUPLICATE_SUPPLIER',
      'SUSPICIOUS_BACKDATED_JOURNAL',
      'AFTER_HOURS_ACTIVITY',
      'ROUND_NUMBER_PATTERN',
      'SUDDEN_SKU_MARGIN_DROP'
    )
  ),
  fingerprint TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  risk_score INTEGER NOT NULL CHECK (risk_score >= 0 AND risk_score <= 100),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  subject_label TEXT NOT NULL,
  exposure_minor INTEGER NOT NULL DEFAULT 0,
  metric_value REAL NOT NULL DEFAULT 0,
  threshold_value REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'reviewed', 'dismissed', 'confirmed')),
  detected_at TEXT NOT NULL,
  window_start TEXT NOT NULL,
  window_end TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT,
  resolution_note TEXT,
  evidence_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_fraud_alerts_inbox
  ON fraud_alerts (business_id, status, risk_score DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_fraud_alerts_detector
  ON fraud_alerts (business_id, detector_key, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS fraud_alert_evidence (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  evidence_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  record_ref TEXT,
  occurred_at TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fraud_evidence_alert
  ON fraud_alert_evidence (business_id, alert_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS fraud_scan_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '__consolidated__',
  as_of_date TEXT NOT NULL,
  lookback_days INTEGER NOT NULL DEFAULT 30,
  alerts_detected INTEGER NOT NULL DEFAULT 0,
  alerts_upserted INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT NOT NULL,
  run_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_fraud_scan_runs_lookup
  ON fraud_scan_runs (business_id, created_at DESC);
