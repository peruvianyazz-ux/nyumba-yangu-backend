import type { ErpCurrencyCode } from '../types.ts';

export type ApSupplierStatus = 'ACTIVE' | 'ON_HOLD' | 'BLOCKED';
export type ApBillStatus = 'OPEN' | 'PARTIAL' | 'PAID' | 'VOID';
export type ApB2cDestinationType = 'PHONE_MSISDN' | 'PAYBILL' | 'TILL';
export type ApB2cIntentStatus = 'INTENT_RECORDED' | 'CANCELLED';

export interface ApSupplierRecord {
  id: string;
  business_id: string;
  branch_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  kra_pin: string | null;
  mpesa_paybill: string | null;
  mpesa_till: string | null;
  mpesa_account_no: string | null;
  payable_account_code: string;
  payment_terms_days: number;
  early_discount_days: number;
  early_discount_bps: number;
  credit_limit_minor: number;
  status: ApSupplierStatus;
  notes: string | null;
  rev: number;
  created_at: string;
  updated_at: string;
  open_balance_minor?: number;
}

export interface ApBillLineInput {
  description: string;
  sku_id?: string | null;
  account_code?: string;
  qty: number;
  unit_cost_minor: number;
  tax_ty_cd?: string;
  tax_inclusive?: boolean;
}

export interface ComputedApBillLine {
  line_no: number;
  description: string;
  sku_id: string | null;
  account_code: string;
  qty: number;
  unit_cost_minor: number;
  tax_ty_cd: string;
  tax_inclusive: boolean;
  rate_bps: number;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
}

export interface ApBillRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  supplier_id: string;
  supplier_name?: string;
  bill_no: string;
  bill_reference_norm: string;
  bill_date: string;
  due_date: string;
  discount_due_date: string | null;
  discount_bps: number;
  max_discount_minor: number;
  currency: ErpCurrencyCode;
  fx_rate: number;
  payable_account_code: string;
  expense_or_asset_account_code: string;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  paid_minor: number;
  discount_taken_minor: number;
  credited_minor: number;
  balance_minor: number;
  status: ApBillStatus;
  journal_id?: string | null;
  idempotency_key: string;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApPaymentAllocationInput {
  bill_id: string;
  cash_paid_minor?: number;
  discount_taken_minor?: number;
  apply_early_discount?: boolean;
  settled_gross_minor?: number;
}

export interface ApPaymentAllocationRecord {
  id: string;
  business_id: string;
  payment_id: string;
  bill_id: string;
  supplier_id: string;
  payable_account_code: string;
  cash_paid_minor: number;
  discount_taken_minor: number;
  settled_gross_minor: number;
  created_at: string;
}

export interface ApPaymentRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  supplier_id: string | null;
  supplier_name?: string | null;
  payment_no: string;
  payment_date: string;
  payment_method: string;
  payment_reference?: string | null;
  cash_account_code: string;
  payable_account_code: string;
  discount_account_code: string;
  cash_paid_minor: number;
  discount_taken_minor: number;
  settled_gross_minor: number;
  is_batch: number | boolean;
  approval_id?: string | null;
  mpesa_b2c_intent_id?: string | null;
  journal_id?: string | null;
  idempotency_key: string;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface ApCreditNoteRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  supplier_id: string;
  supplier_name?: string;
  bill_id?: string | null;
  note_no: string;
  note_date: string;
  credit_account_code: string;
  payable_account_code: string;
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

export interface ApMpesaB2cIntentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  supplier_id: string | null;
  supplier_name?: string | null;
  payment_id: string | null;
  approval_id: string | null;
  destination_type: ApB2cDestinationType;
  destination_value: string;
  account_reference: string | null;
  amount_minor: number;
  reason: string | null;
  status: ApB2cIntentStatus;
  stub_note: string;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
}

export type ApAgeingBucketKey = 'current' | '0_30' | '31_60' | '61_90' | '90_plus';

export interface ApAgeingSupplierRow {
  supplier_id: string;
  supplier_name: string;
  phone: string | null;
  status: ApSupplierStatus;
  payment_terms_days: number;
  open_bill_count: number;
  current_minor: number;
  days_0_30_minor: number;
  days_31_60_minor: number;
  days_61_90_minor: number;
  days_90_plus_minor: number;
  total_outstanding_minor: number;
  oldest_due_date: string | null;
  max_days_overdue: number;
}

export interface ApAgeingReport {
  as_of_date: string;
  currency: ErpCurrencyCode;
  totals: {
    supplier_count: number;
    open_bill_count: number;
    current_minor: number;
    days_0_30_minor: number;
    days_31_60_minor: number;
    days_61_90_minor: number;
    days_90_plus_minor: number;
    total_outstanding_minor: number;
  };
  suppliers: ApAgeingSupplierRow[];
}

export interface ApStatementLine {
  date: string;
  doc_type: 'BILL' | 'PAYMENT' | 'EARLY_DISCOUNT' | 'CREDIT_NOTE';
  doc_id: string;
  reference: string;
  description: string;
  debit_minor: number;
  credit_minor: number;
  running_balance_minor: number;
}

export interface ApSupplierStatement {
  supplier: ApSupplierRecord;
  from_date: string;
  to_date: string;
  as_of_date: string;
  currency: ErpCurrencyCode;
  opening_balance_minor: number;
  total_debits_minor: number;
  total_credits_minor: number;
  closing_balance_minor: number;
  lines: ApStatementLine[];
  ageing: ApAgeingSupplierRow;
}
