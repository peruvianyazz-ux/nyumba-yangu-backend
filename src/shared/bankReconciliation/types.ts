export type ReconAccountCode = '1020' | '1030';

export type StatementFormat =
  | 'MPESA_TILL_CSV'
  | 'MPESA_PAYBILL_CSV'
  | 'KENYA_BANK_CSV'
  | 'KENYA_BANK_XLSX'
  | 'GENERIC_CSV';

export type StatementDirection = 'CREDIT' | 'DEBIT';

export type StatementMatchStatus =
  | 'UNMATCHED'
  | 'AUTO_MATCHED'
  | 'MANUAL_MATCHED'
  | 'JOURNAL_CREATED'
  | 'IGNORED';

export type MatchTargetType = 'JOURNAL_LINE' | 'C2B_POOL' | 'GENERATED_JOURNAL';

export type ReconJournalKind = 'BANK_FEE' | 'BANK_INTEREST';

export interface NormalizedStatementLineInput {
  line_no: number;
  tx_date: string;
  period_ym: string;
  value_date?: string | null;
  external_ref?: string | null;
  counterparty_name?: string | null;
  description: string;
  direction: StatementDirection;
  amount_minor: number;
  running_balance_minor?: number | null;
  line_fingerprint: string;
  raw_json?: string | null;
}

export interface NormalizedStatementBatch {
  format: StatementFormat;
  account_code: ReconAccountCode;
  row_count: number;
  skipped_rows: number;
  total_credit_minor: number;
  total_debit_minor: number;
  lines: NormalizedStatementLineInput[];
}

export interface BankStatementLineRecord {
  id: string;
  business_id: string;
  branch_id: string;
  import_id: string;
  account_code: ReconAccountCode;
  statement_format: StatementFormat;
  line_no: number;
  tx_date: string;
  period_ym: string;
  value_date?: string | null;
  external_ref?: string | null;
  counterparty_name?: string | null;
  description: string;
  direction: StatementDirection;
  amount_minor: number;
  running_balance_minor?: number | null;
  line_fingerprint: string;
  match_status: StatementMatchStatus;
  matched_target_type?: MatchTargetType | null;
  matched_journal_id?: string | null;
  matched_journal_line_id?: string | null;
  matched_c2b_trans_id?: string | null;
  match_confidence_bps: number;
  match_reason?: string | null;
  matched_by?: string | null;
  matched_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BankReconciliationRuleRow {
  id: string;
  business_id: string;
  rule_code: string;
  rule_name: string;
  numeric_value: number;
  text_value?: string | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  note?: string | null;
  updated_at?: string;
}

export interface LedgerReconcileCandidate {
  journal_line_id: string;
  journal_id: string;
  entry_date: string;
  period_ym: string;
  branch_id: string;
  account_code: ReconAccountCode;
  source_type: string;
  source_id?: string | null;
  memo: string;
  line_memo?: string | null;
  direction: StatementDirection; // CREDIT on statement == DEBIT on asset GL; DEBIT on statement == CREDIT on asset GL
  amount_minor: number;
  already_matched?: boolean;
}

export interface C2bPoolReconcileCandidate {
  trans_id: string;
  short_code: string;
  amount_minor: number;
  bill_ref?: string | null;
  payer_name?: string | null;
  msisdn?: string | null;
  trans_date: string;
  received_at: string;
  status: 'UNCLAIMED' | 'CLAIMED';
  claimed_receipt_id?: string | null;
}

export interface MatchScoreCandidate {
  target_type: 'JOURNAL_LINE' | 'C2B_POOL';
  target_id: string;
  journal_id?: string | null;
  c2b_trans_id?: string | null;
  confidence_bps: number;
  exact_ref_match: boolean;
  date_diff_days: number;
  fuzzy_name_bps: number;
  reason: string;
}

export interface AutoMatchProposal {
  statement_line_id: string;
  best_match: MatchScoreCandidate;
}

export interface UnreconciledItemsReport {
  business_id: string;
  account_code: ReconAccountCode;
  period_ym: string;
  unreconciled_statement_lines: BankStatementLineRecord[];
  unmatched_gl_candidates: LedgerReconcileCandidate[];
  unclaimed_c2b_pool: C2bPoolReconcileCandidate[];
  totals: {
    statement_unmatched_credit_minor: number;
    statement_unmatched_debit_minor: number;
    statement_unmatched_net_minor: number;
    gl_unmatched_debit_minor: number;
    gl_unmatched_credit_minor: number;
    gl_unmatched_net_minor: number;
    c2b_unclaimed_count: number;
    c2b_unclaimed_minor: number;
  };
}

export interface BankReconciliationSignoffRecord {
  id: string;
  business_id: string;
  branch_id: string;
  account_code: ReconAccountCode;
  period_ym: string;
  statement_opening_minor: number;
  statement_closing_minor: number;
  gl_closing_minor: number;
  unreconciled_statement_count: number;
  unreconciled_statement_net_minor: number;
  unclaimed_c2b_count: number;
  unclaimed_c2b_minor: number;
  variance_minor: number;
  status: 'SIGNED_OFF' | 'REOPENED';
  notes?: string | null;
  idempotency_key: string;
  signed_off_by: string;
  signed_off_at: string;
  updated_at: string;
}
