import type { CoaAccountPostable, PostingJournalInput } from '../accounting/posting.ts';
import type { ErpCurrencyCode, JournalEntryRecord } from '../types.ts';

export const DOC_INTEL_DOCUMENT_TYPES = [
  'supplier_invoice',
  'receipt',
  'delivery_note',
  'bank_statement',
] as const;

export type DocIntelDocumentType = (typeof DOC_INTEL_DOCUMENT_TYPES)[number];

export const VISION_PROVIDER_IDS = [
  'gemini',
  'openai',
  'anthropic',
  'custom_openai_compatible',
] as const;

export type VisionProviderId = (typeof VISION_PROVIDER_IDS)[number];

export interface VisionModelOption {
  provider: VisionProviderId;
  model: string;
  label: string;
  description: string;
  env_key_hint: string;
  requires_endpoint?: boolean;
}

export type DocIntelExtractionStatus = 'EXTRACTED' | 'APPROVED' | 'REJECTED' | 'POSTED';

export type DocIntelApprovalTargetType = 'SUPPLIER_INVOICE_DRAFT' | 'BUSINESS_EXPENSE_DRAFT';

export type DocIntelApprovalTargetChoice = 'bill' | 'expense';

export interface DocIntelExtractedLineItem {
  line_no: number;
  description: string;
  sku_code?: string | null;
  qty: number;
  unit_cost_minor: number;
  tax_ty_cd: string;
  tax_inclusive: boolean;
  account_code: string;
  line_total_minor: number;
}

export interface DocIntelStatementLine {
  line_no: number;
  tx_date: string;
  reference: string;
  description: string;
  debit_minor: number;
  credit_minor: number;
  suggested_account_code: string;
}

export interface DocIntelDraftPayload {
  document_type: DocIntelDocumentType;
  supplier_name: string;
  supplier_kra_pin: string | null;
  supplier_id: string | null;
  document_no: string;
  document_date: string;
  due_date: string | null;
  currency: ErpCurrencyCode;
  payment_method: string;
  tax_ty_cd: string;
  tax_inclusive: boolean;
  default_account_code: string;
  counterpart_account_code: string;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  opening_balance_minor: number | null;
  closing_balance_minor: number | null;
  bank_account_hint: string | null;
  notes: string | null;
  line_items: DocIntelExtractedLineItem[];
  statement_lines: DocIntelStatementLine[];
}

export interface DocIntelFieldConfidence {
  field_name: string;
  raw_confidence_bps: number;
  calibrated_confidence_bps: number;
  historical_samples: number;
  historical_accuracy_bps: number | null;
  needs_attention: boolean;
  calibration_note: string;
}

export interface DocIntelConfidenceSummary {
  overall_raw_bps: number;
  overall_calibrated_bps: number;
  fields: Record<string, DocIntelFieldConfidence>;
}

export interface DocIntelConfidenceStatRow {
  business_id: string;
  document_type: DocIntelDocumentType;
  vision_model: string;
  field_name: string;
  sample_count: number;
  exact_match_count: number;
  correction_count: number;
  sum_raw_confidence_bps: number;
  last_accuracy_bps: number;
  updated_at: string;
}

export interface DocIntelFieldFeedbackRow {
  id: string;
  business_id: string;
  branch_id: string;
  extraction_id: string;
  document_type: DocIntelDocumentType;
  vision_provider: VisionProviderId;
  vision_model: string;
  field_name: string;
  extracted_value: string;
  approved_value: string;
  was_corrected: number;
  raw_confidence_bps: number;
  calibrated_confidence_bps: number;
  reviewed_by: string;
  created_at: string;
}

export interface DocIntelQuotaRuleRow {
  id: string;
  business_id: string;
  tier_id: string;
  daily_scan_limit: number;
  daily_cache_hit_limit: number;
  max_file_bytes: number;
  cache_ttl_days: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  note: string | null;
  updated_by?: string | null;
  created_at?: string;
  updated_at: string;
}

export interface DocIntelQuotaStatus {
  business_id: string;
  tier_id: string;
  usage_date: string;
  daily_scan_limit: number;
  daily_cache_hit_limit: number;
  max_file_bytes: number;
  cache_ttl_days: number;
  scans_used: number;
  provider_calls_used: number;
  cache_hits_used: number;
  remaining_provider_calls: number;
  rule_id: string | null;
  rule_verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION' | null;
}

export interface DocIntelProposedJournal {
  posting_input: PostingJournalInput;
  preview_entry: JournalEntryRecord;
  total_debit_minor: number;
  total_credit_minor: number;
  approval_target_type: DocIntelApprovalTargetType;
  target_record_id: string;
}

export interface DocIntelExtractionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  document_id: string;
  file_hash: string;
  filename: string | null;
  mime_type: string;
  file_size: number;
  document_type: DocIntelDocumentType;
  vision_provider: VisionProviderId;
  vision_model: string;
  cache_hit: boolean;
  cached_from_extraction_id: string | null;
  status: DocIntelExtractionStatus;
  raw_extraction: DocIntelDraftPayload;
  edited_draft: DocIntelDraftPayload;
  confidence_summary: DocIntelConfidenceSummary;
  approval_target_type: DocIntelApprovalTargetType | null;
  approved_target_id: string | null;
  proposed_journal: DocIntelProposedJournal | null;
  posted_journal_id: string | null;
  posted_ap_bill_id: string | null;
  cache_expires_at: string | null;
  created_by: string;
  approved_by: string | null;
  approved_at: string | null;
  rejected_by: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  posted_by: string | null;
  posted_at: string | null;
  created_at: string;
  updated_at: string;
  image_url?: string;
}

export interface DocIntelFieldDiff {
  field_name: string;
  extracted_value: string;
  approved_value: string;
  was_corrected: boolean;
  raw_confidence_bps: number;
  calibrated_confidence_bps: number;
}

export interface DocIntelCoaHelper {
  coa: readonly CoaAccountPostable[];
}
