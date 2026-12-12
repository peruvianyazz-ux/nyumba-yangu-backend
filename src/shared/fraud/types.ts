export type FraudAlertStatus = 'open' | 'reviewed' | 'dismissed' | 'confirmed';

export type FraudSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type FraudDetectorKey =
  | 'VOID_REFUND_SPIKE'
  | 'DISCOUNT_ABUSE'
  | 'CASH_VARIANCE_TREND'
  | 'UNUSUAL_STOCK_ADJUSTMENT'
  | 'DUPLICATE_SUPPLIER_INVOICE'
  | 'DUPLICATE_SUPPLIER'
  | 'SUSPICIOUS_BACKDATED_JOURNAL'
  | 'AFTER_HOURS_ACTIVITY'
  | 'ROUND_NUMBER_PATTERN'
  | 'SUDDEN_SKU_MARGIN_DROP';

export type FraudRuleKey =
  | 'VOID_SPIKE_ZSCORE_X100'
  | 'VOID_MIN_COUNT'
  | 'REFUND_SPIKE_ZSCORE_X100'
  | 'REFUND_MIN_COUNT'
  | 'DISCOUNT_ABUSE_BPS'
  | 'DISCOUNT_CASHIER_ZSCORE_X100'
  | 'CASH_VARIANCE_ABS_MINOR'
  | 'CASH_VARIANCE_TREND_SHIFTS'
  | 'STOCK_ADJ_ZSCORE_X100'
  | 'STOCK_ADJ_ABS_VALUE_MINOR'
  | 'DUP_SUPPLIER_NAME_SIM_BPS'
  | 'JOURNAL_BACKDATE_DAYS'
  | 'BUSINESS_OPEN_HOUR'
  | 'BUSINESS_CLOSE_HOUR'
  | 'ROUND_NUMBER_MOD_MINOR'
  | 'ROUND_NUMBER_MIN_RATIO_BPS'
  | 'ROUND_NUMBER_MIN_SAMPLE'
  | 'MARGIN_DROP_BPS'
  | 'MARGIN_DROP_ZSCORE_X100';

export type FraudRuleUnit = 'bps' | 'x100' | 'count' | 'minor' | 'days' | 'hour';

export interface FraudDetectorRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: FraudRuleKey;
  value_int: number;
  unit: FraudRuleUnit;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  note?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FraudThresholdPolicy {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  void_spike_zscore_x100: number;
  void_min_count: number;
  refund_spike_zscore_x100: number;
  refund_min_count: number;
  discount_abuse_bps: number;
  discount_cashier_zscore_x100: number;
  cash_variance_abs_minor: number;
  cash_variance_trend_shifts: number;
  stock_adj_zscore_x100: number;
  stock_adj_abs_value_minor: number;
  dup_supplier_name_sim_bps: number;
  journal_backdate_days: number;
  business_open_hour: number;
  business_close_hour: number;
  round_number_mod_minor: number;
  round_number_min_ratio_bps: number;
  round_number_min_sample: number;
  margin_drop_bps: number;
  margin_drop_zscore_x100: number;
  unverified_rule_keys: FraudRuleKey[];
}

export interface FraudSaleInput {
  id: string;
  branch_id: string;
  receipt_no?: string | null;
  sale_date: string;
  created_at: string;
  rcpt_ty_cd: string;
  rfd_rsn_cd?: string | null;
  credit_note_of_receipt_id?: string | null;
  payment_method: string;
  discount_amount_minor: number;
  total_minor: number;
  profit_minor: number;
  cashier_id?: string | null;
  cashier_name?: string | null;
  note?: string | null;
}

export interface FraudPosAuditInput {
  id: string;
  branch_id: string;
  shift_id?: string | null;
  event_type: string;
  sku_id?: string | null;
  sku_name?: string | null;
  qty?: number | null;
  original_amount_minor: number;
  adjusted_amount_minor: number;
  delta_amount_minor: number;
  receipt_no?: string | null;
  reason?: string | null;
  staff_id?: string | null;
  staff_name: string;
  created_at: string;
}

export interface FraudShiftInput {
  id: string;
  branch_id: string;
  register_name: string;
  z_report_seq: string;
  status: string;
  opened_by_id?: string | null;
  opened_by_name: string;
  closed_by_id?: string | null;
  closed_by_name?: string | null;
  opened_at: string;
  closed_at?: string | null;
  expected_cash_minor: number;
  declared_cash_minor: number;
  cash_variance_minor: number;
}

export interface FraudStockAdjustmentInput {
  id: string;
  branch_id: string;
  sku_id: string;
  sku_name?: string | null;
  source: 'inventory_movement' | 'stocktake_line' | 'pos_audit';
  movement_type: string;
  movement_date: string;
  qty_delta: number;
  unit_cost_minor: number;
  total_value_minor: number;
  reason_code?: string | null;
  reason_note?: string | null;
  actor_id?: string | null;
  actor_name?: string | null;
  created_at: string;
}

export interface FraudSupplierInvoiceInput {
  id: string;
  branch_id: string;
  source: 'ap_bill' | 'supplier_invoice';
  supplier_id?: string | null;
  supplier_name: string;
  supplier_kra_pin?: string | null;
  invoice_no: string;
  invoice_date: string;
  total_minor: number;
  status: string;
  created_by?: string | null;
  created_at: string;
}

export interface FraudSupplierInput {
  id: string;
  branch_id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  kra_pin?: string | null;
  mpesa_paybill?: string | null;
  mpesa_till?: string | null;
  mpesa_account_no?: string | null;
  status: string;
  created_at: string;
}

export interface FraudJournalEntryInput {
  id: string;
  branch_id: string;
  entry_date: string;
  period_ym: string;
  source_type: string;
  source_id?: string | null;
  memo: string;
  total_debit_minor: number;
  total_credit_minor: number;
  entry_kind?: string | null;
  is_suspense?: number;
  created_by?: string | null;
  created_at: string;
}

export interface FraudBusinessExpenseInput {
  id: string;
  branch_id: string;
  expense_date: string;
  title: string;
  payee_name?: string | null;
  total_minor: number;
  approval_status: string;
  submitted_by_uid: string;
  created_at: string;
}

export interface FraudSkuDailyMarginInput {
  branch_id: string;
  business_date: string;
  sku_id: string;
  sku_name: string;
  category: string;
  qty_sold: number;
  revenue_minor: number;
  cogs_minor: number;
  gross_profit_minor: number;
}

export interface FraudDatasetInput {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  lookback_days: number;
  timezone_offset_minutes?: number;
  sales: FraudSaleInput[];
  pos_audit_events: FraudPosAuditInput[];
  shifts: FraudShiftInput[];
  stock_adjustments: FraudStockAdjustmentInput[];
  supplier_invoices: FraudSupplierInvoiceInput[];
  suppliers: FraudSupplierInput[];
  journals: FraudJournalEntryInput[];
  expenses: FraudBusinessExpenseInput[];
  sku_daily_metrics: FraudSkuDailyMarginInput[];
}

export interface FraudEvidenceInput {
  branch_id: string;
  evidence_type: string;
  record_id: string;
  record_ref?: string | null;
  occurred_at: string;
  actor_id?: string | null;
  actor_name?: string | null;
  amount_minor: number;
  detail: Record<string, unknown>;
}

export interface FraudDetectedAlert {
  detector_key: FraudDetectorKey;
  fingerprint: string;
  branch_id: string;
  severity: FraudSeverity;
  risk_score: number;
  title: string;
  summary: string;
  subject_type: string;
  subject_id: string;
  subject_label: string;
  exposure_minor: number;
  metric_value: number;
  threshold_value: number;
  window_start: string;
  window_end: string;
  evidence: FraudEvidenceInput[];
}

export interface FraudScanSummary {
  total_alerts: number;
  by_severity: Record<FraudSeverity, number>;
  by_detector: Record<string, number>;
  total_exposure_minor: number;
  unverified_rule_count: number;
}

export interface FraudScanResult {
  business_id: string;
  branch_id: string;
  as_of_date: string;
  lookback_days: number;
  policy: FraudThresholdPolicy;
  alerts: FraudDetectedAlert[];
  summary: FraudScanSummary;
}

export interface FraudAlertRecord {
  id: string;
  business_id: string;
  branch_id: string;
  detector_key: FraudDetectorKey;
  fingerprint: string;
  severity: FraudSeverity;
  risk_score: number;
  title: string;
  summary: string;
  subject_type: string;
  subject_id: string;
  subject_label: string;
  exposure_minor: number;
  metric_value: number;
  threshold_value: number;
  status: FraudAlertStatus;
  detected_at: string;
  window_start: string;
  window_end: string;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  resolution_note?: string | null;
  evidence_count: number;
  created_at: string;
  updated_at: string;
}

export interface FraudEvidenceRecord {
  id: string;
  alert_id: string;
  business_id: string;
  branch_id: string;
  evidence_type: string;
  record_id: string;
  record_ref?: string | null;
  occurred_at: string;
  actor_id?: string | null;
  actor_name?: string | null;
  amount_minor: number;
  detail_json: string;
  created_at: string;
}

export interface FraudScanRunRecord {
  id: string;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  lookback_days: number;
  alerts_detected: number;
  alerts_upserted: number;
  summary_json: string;
  run_by: string;
  created_at: string;
}

export interface FraudEvidencePack {
  pack_version: '1.0';
  generated_at: string;
  business_id: string;
  branch_id: string;
  exported_by: string;
  alert_count: number;
  total_exposure_minor: number;
  policy_snapshot: FraudThresholdPolicy;
  alerts: Array<{
    alert: FraudAlertRecord;
    evidence: FraudEvidenceRecord[];
  }>;
}

export type FraudWorkerRequest = {
  id: string;
  type: 'RUN_FRAUD_SCAN';
  dataset: FraudDatasetInput;
  rules: FraudDetectorRuleRecord[];
};

export type FraudWorkerResponse =
  | {
      id: string;
      type: 'RUN_FRAUD_SCAN';
      ok: true;
      result: FraudScanResult;
    }
  | {
      id: string;
      type: 'RUN_FRAUD_SCAN';
      ok: false;
      error: string;
    };
