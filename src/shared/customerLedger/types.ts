import type { ErpCurrencyCode } from '../types.ts';

export type ArCustomerStatus = 'ACTIVE' | 'ON_HOLD' | 'BLOCKED';
export type ArInvoiceStatus = 'OPEN' | 'PARTIAL' | 'PAID' | 'WRITTEN_OFF' | 'VOID';
export type ArInvoiceSourceKind = 'AR_INVOICE' | 'POS_CREDIT';
export type ArNoteType = 'CREDIT_NOTE' | 'DEBIT_NOTE';
export type ArWriteOffApprovalStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
export type ArDunningChannel = 'sms' | 'whatsapp_link' | 'both';

export interface ArCustomerRecord {
  id: string;
  business_id: string;
  branch_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  kra_pin: string | null;
  credit_limit_minor: number;
  credit_limit_enforced: number | boolean;
  payment_terms_days: number;
  receivable_account_code: string;
  status: ArCustomerStatus;
  notes: string | null;
  rev: number;
  created_at: string;
  updated_at: string;
  open_balance_minor?: number;
  available_credit_minor?: number | null;
}

export interface ArInvoiceLineInput {
  description: string;
  sku_id?: string | null;
  qty: number;
  unit_price_minor: number;
  tax_ty_cd?: string;
  tax_inclusive?: boolean;
}

export interface ComputedArInvoiceLine {
  line_no: number;
  description: string;
  sku_id: string | null;
  qty: number;
  unit_price_minor: number;
  tax_ty_cd: string;
  tax_inclusive: boolean;
  rate_bps: number;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
}

export interface ArInvoiceRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  customer_id: string;
  customer_name?: string;
  invoice_no: string;
  invoice_date: string;
  due_date: string;
  currency: ErpCurrencyCode;
  fx_rate: number;
  receivable_account_code: string;
  revenue_account_code: string;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  paid_minor: number;
  credited_minor: number;
  debited_minor: number;
  written_off_minor: number;
  balance_minor: number;
  status: ArInvoiceStatus;
  source_kind: ArInvoiceSourceKind;
  source_sale_id?: string | null;
  journal_id?: string | null;
  idempotency_key: string;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ArReceiptAllocationInput {
  invoice_id: string;
  amount_minor: number;
}

export interface ArReceiptRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  customer_id: string;
  customer_name?: string;
  receipt_no: string;
  receipt_date: string;
  payment_method: string;
  payment_reference?: string | null;
  cash_account_code: string;
  receivable_account_code: string;
  amount_minor: number;
  allocated_minor: number;
  unallocated_minor: number;
  journal_id?: string | null;
  idempotency_key: string;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface ArReceiptAllocationRecord {
  id: string;
  business_id: string;
  receipt_id: string;
  invoice_id: string;
  amount_minor: number;
  created_at: string;
}

export interface ArNoteRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  customer_id: string;
  customer_name?: string;
  invoice_id?: string | null;
  note_type: ArNoteType;
  note_no: string;
  note_date: string;
  account_code: string;
  receivable_account_code: string;
  tax_ty_cd: string;
  tax_inclusive: number | boolean;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  reason: string;
  journal_id?: string | null;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
}

export interface ArWriteOffRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  customer_id: string;
  customer_name?: string;
  invoice_id: string;
  invoice_no?: string;
  write_off_date: string;
  amount_minor: number;
  expense_or_allowance_account_code: string;
  receivable_account_code: string;
  reason: string;
  approval_status: ArWriteOffApprovalStatus;
  approval_id?: string | null;
  journal_id?: string | null;
  idempotency_key: string;
  requested_by_uid: string;
  approved_by_uid?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ArDunningRuleRow {
  id: string;
  business_id: string;
  stage_code: string;
  days_overdue_min: number;
  days_overdue_max: number | null;
  channel: ArDunningChannel;
  template_text: string;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'NEEDS_VERIFICATION' | 'VERIFIED';
  active: number | boolean;
  note?: string | null;
  updated_at: string;
}

export interface ArDunningLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  customer_id: string;
  customer_name?: string;
  invoice_id?: string | null;
  rule_id?: string | null;
  channel: 'sms' | 'whatsapp_link';
  phone: string;
  message_text: string;
  whatsapp_link: string | null;
  job_id?: string | null;
  status: 'QUEUED' | 'SKIPPED';
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
}

export interface ArCreditLimitEvaluation {
  allowed: boolean;
  code: 'OK' | 'CUSTOMER_BLOCKED' | 'CUSTOMER_ON_HOLD' | 'CREDIT_LIMIT_EXCEEDED';
  reason: string | null;
  credit_limit_minor: number;
  credit_limit_enforced: boolean;
  current_open_minor: number;
  pending_charge_minor: number;
  projected_open_minor: number;
  excess_minor: number;
  available_minor: number | null;
}

export type ArAgeingBucketKey = 'current' | '0_30' | '31_60' | '61_90' | '90_plus';

export interface ArAgeingCustomerRow {
  customer_id: string;
  customer_name: string;
  phone: string | null;
  status: ArCustomerStatus;
  credit_limit_minor: number;
  open_invoice_count: number;
  current_minor: number;
  days_0_30_minor: number;
  days_31_60_minor: number;
  days_61_90_minor: number;
  days_90_plus_minor: number;
  total_outstanding_minor: number;
  oldest_due_date: string | null;
  max_days_overdue: number;
}

export interface ArAgeingReport {
  as_of_date: string;
  currency: ErpCurrencyCode;
  totals: {
    customer_count: number;
    open_invoice_count: number;
    current_minor: number;
    days_0_30_minor: number;
    days_31_60_minor: number;
    days_61_90_minor: number;
    days_90_plus_minor: number;
    total_outstanding_minor: number;
  };
  customers: ArAgeingCustomerRow[];
}

export interface ArStatementLine {
  date: string;
  doc_type: 'INVOICE' | 'RECEIPT' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | 'WRITE_OFF';
  doc_id: string;
  reference: string;
  description: string;
  debit_minor: number;
  credit_minor: number;
  running_balance_minor: number;
}

export interface ArCustomerStatement {
  customer: ArCustomerRecord;
  from_date: string;
  to_date: string;
  as_of_date: string;
  currency: ErpCurrencyCode;
  opening_balance_minor: number;
  total_debits_minor: number;
  total_credits_minor: number;
  closing_balance_minor: number;
  lines: ArStatementLine[];
  ageing: ArAgeingCustomerRow;
}
