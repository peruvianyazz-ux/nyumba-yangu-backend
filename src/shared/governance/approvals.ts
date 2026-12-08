import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  computeLineTaxMinor,
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord, JournalLineInput } from '../types.ts';

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ApprovalSignature {
  approver_uid: string;
  approver_name?: string | null;
  approver_role?: string | null;
  decision: 'APPROVE' | 'REJECT';
  decided_at: string;
  note?: string | null;
}

export interface ApprovalRecord {
  id: string;
  business_id: string;
  branch_id: string;
  entity_type: string;
  entity_id: string;
  action_type: string;
  rule_id?: string | null;
  summary: string;
  amount_minor: number;
  payload_json: string;
  requested_by_uid: string;
  requested_by_name?: string | null;
  required_approvals: number;
  approvals_json: string;
  status: ApprovalStatus;
  decided_by_uid?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
  workflow_instance_id?: string | null;
  workflow_step_no?: number | null;
  assigned_role?: string | null;
  assigned_uid?: string | null;
  escalation_due_at?: string | null;
  escalated_at?: string | null;
  escalation_level?: number | null;
  created_at: string;
  updated_at: string;
}

export interface SupplierInvoiceRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  po_id?: string | null;
  invoice_no: string;
  supplier_name: string;
  supplier_kra_pin?: string | null;
  invoice_date: string;
  due_date?: string | null;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  tax_ty_cd: string;
  approval_status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  approval_id?: string | null;
  payment_status: 'UNPAID' | 'PAID';
  paid_minor: number;
  payment_method?: string | null;
  payment_reference?: string | null;
  paid_at?: string | null;
  journal_id?: string | null;
  created_by_uid: string;
  created_at: string;
  updated_at: string;
}

export interface BusinessExpenseRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  expense_date: string;
  category_code: string;
  title: string;
  payee_name?: string | null;
  payment_method: string;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  tax_ty_cd: string;
  approval_status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  approval_id?: string | null;
  submitted_by_uid: string;
  approved_by_uid?: string | null;
  journal_id?: string | null;
  created_at: string;
  updated_at: string;
}

export class ApprovalRuleError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 403) {
    super(message);
    this.name = 'ApprovalRuleError';
    this.code = code;
    this.status = status;
  }
}

export function parseApprovalSignatures(raw: string): ApprovalSignature[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ApprovalSignature[]) : [];
  } catch {
    return [];
  }
}

export function validateAndApplyApprovalDecision(opts: {
  approval: ApprovalRecord;
  approver_uid: string;
  approver_name?: string | null;
  approver_role?: string | null;
  decision: 'APPROVE' | 'REJECT';
  note?: string | null;
  decided_at: string;
}): {
  nextStatus: ApprovalStatus;
  signatures: ApprovalSignature[];
  approvalsJson: string;
  completed: boolean;
} {
  const { approval, approver_uid, decision, decided_at } = opts;
  if (approval.status !== 'PENDING') {
    throw new ApprovalRuleError(
      'APPROVAL_ALREADY_FINALIZED',
      `Approval ${approval.id} is already ${approval.status}.`,
      409
    );
  }
  if (!approver_uid || approver_uid === approval.requested_by_uid) {
    throw new ApprovalRuleError(
      'SELF_APPROVAL_FORBIDDEN',
      'Maker-checker rule violation: requester cannot approve or reject their own request.',
      403
    );
  }

  const existing = parseApprovalSignatures(approval.approvals_json);
  if (existing.some((sig) => sig.approver_uid === approver_uid)) {
    throw new ApprovalRuleError(
      'DUPLICATE_APPROVER_FORBIDDEN',
      'Approver has already recorded a decision on this request.',
      409
    );
  }

  const nextSignature: ApprovalSignature = {
    approver_uid,
    approver_name: opts.approver_name ?? null,
    approver_role: opts.approver_role ?? null,
    decision,
    decided_at,
    note: opts.note ?? null,
  };
  const signatures = [...existing, nextSignature];
  const approvalsJson = JSON.stringify(signatures);

  if (decision === 'REJECT') {
    return {
      nextStatus: 'REJECTED',
      signatures,
      approvalsJson,
      completed: true,
    };
  }

  const requiredCount = Math.max(1, Math.trunc(Number(approval.required_approvals || 1)));
  const approveCount = signatures.filter((s) => s.decision === 'APPROVE').length;
  const completed = approveCount >= requiredCount;

  return {
    nextStatus: completed ? 'APPROVED' : 'PENDING',
    signatures,
    approvalsJson,
    completed,
  };
}

export function assertSupplierInvoicePayable(invoice: {
  id: string;
  approval_status: string;
  payment_status: string;
}): void {
  if (invoice.approval_status !== 'APPROVED') {
    throw new ApprovalRuleError(
      'SUPPLIER_INVOICE_UNAPPROVED',
      `Supplier invoice ${invoice.id} is unpayable until approved.`,
      403
    );
  }
  if (invoice.payment_status === 'PAID') {
    throw new ApprovalRuleError(
      'SUPPLIER_INVOICE_ALREADY_PAID',
      `Supplier invoice ${invoice.id} is already paid.`,
      409
    );
  }
}

export function assertExpenseNotSelfApproved(
  submittedByUid: string,
  approverUid: string
): void {
  if (!approverUid || submittedByUid === approverUid) {
    throw new ApprovalRuleError(
      'SELF_APPROVAL_FORBIDDEN',
      'Expenses cannot be self-approved.',
      403
    );
  }
}

export function computeEffectiveMinorTaxBreakdown(opts: {
  totalMinor: number;
  taxRules: readonly TaxRateRuleRow[];
  taxTyCd: string;
  asOfDate: string;
  taxInclusive?: boolean;
}): {
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  rateBps: number;
} {
  const cleanTotal = Math.max(0, Math.round(Number(opts.totalMinor || 0)));
  const rule = resolveEffectiveTaxRule([...opts.taxRules], opts.taxTyCd, opts.asOfDate);
  const rateBps = rule ? rule.rate_bps : 0;
  const calc = computeLineTaxMinor({
    qty: 1,
    unitPriceMinor: cleanTotal,
    rateBps,
    taxInclusive: opts.taxInclusive !== false,
  });
  return {
    subtotalMinor: calc.taxableMinor,
    taxMinor: calc.taxMinor,
    totalMinor: calc.totalMinor,
    rateBps,
  };
}

export function buildJournalForSupplierInvoiceApproval(opts: {
  journalId: string;
  invoice: SupplierInvoiceRecord;
  expenseAccountCode?: string;
  createdBy: string;
  createdAt?: string;
}): JournalEntryRecord | null {
  const totalMinor = Math.max(0, Math.round(Number(opts.invoice.total_minor || 0)));
  if (totalMinor <= 0) return null;
  const taxMinor = Math.max(0, Math.min(totalMinor, Math.round(Number(opts.invoice.tax_minor || 0))));
  const netMinor = totalMinor - taxMinor;
  const debitAcct = opts.expenseAccountCode || '1300';

  const lines: JournalLineInput[] = [];
  if (netMinor > 0) {
    lines.push({
      account_code: debitAcct,
      debit_kes: minorToKes(netMinor),
      credit_kes: 0,
      line_memo: `Supplier invoice ${opts.invoice.invoice_no} (${opts.invoice.supplier_name})`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '1350',
      debit_kes: minorToKes(taxMinor),
      credit_kes: 0,
      line_memo: `Input VAT · ${opts.invoice.invoice_no}`,
    });
  }
  lines.push({
    account_code: '2010',
    debit_kes: 0,
    credit_kes: minorToKes(totalMinor),
    line_memo: `AP · ${opts.invoice.supplier_name}`,
  });

  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.invoice.business_id,
    legal_entity_id: opts.invoice.legal_entity_id || undefined,
    branch_id: opts.invoice.branch_id || 'main',
    entry_date: opts.invoice.invoice_date,
    source_type: 'RESTOCK',
    source_id: opts.invoice.id,
    memo: `Approved Supplier Invoice ${opts.invoice.invoice_no}`,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines,
  });
}

export function buildJournalForSupplierInvoicePayment(opts: {
  journalId: string;
  invoice: SupplierInvoiceRecord;
  paymentMethod: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr';
  paidMinor: number;
  entryDate: string;
  createdBy: string;
  createdAt?: string;
}): JournalEntryRecord | null {
  const amtMinor = Math.max(0, Math.round(Number(opts.paidMinor || 0)));
  if (amtMinor <= 0) return null;
  const cashAcct =
    opts.paymentMethod === 'mpesa' || opts.paymentMethod === 'wallet_qr'
      ? '1020'
      : opts.paymentMethod === 'bank_transfer' || opts.paymentMethod === 'card'
        ? '1030'
        : '1010';
  const amtKes = minorToKes(amtMinor);

  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.invoice.business_id,
    legal_entity_id: opts.invoice.legal_entity_id || undefined,
    branch_id: opts.invoice.branch_id || 'main',
    entry_date: opts.entryDate,
    source_type: 'EXPENSE',
    source_id: opts.invoice.id,
    memo: `Supplier Invoice Payment ${opts.invoice.invoice_no}`,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines: [
      {
        account_code: '2010',
        debit_kes: amtKes,
        credit_kes: 0,
        line_memo: `Settle AP · ${opts.invoice.supplier_name}`,
      },
      {
        account_code: cashAcct,
        debit_kes: 0,
        credit_kes: amtKes,
        line_memo: `Paid via ${opts.paymentMethod}`,
      },
    ],
  });
}

export function buildJournalForApprovedExpense(opts: {
  journalId: string;
  expense: BusinessExpenseRecord;
  createdBy: string;
  createdAt?: string;
}): JournalEntryRecord | null {
  const totalMinor = Math.max(0, Math.round(Number(opts.expense.total_minor || 0)));
  if (totalMinor <= 0) return null;
  const taxMinor = Math.max(0, Math.min(totalMinor, Math.round(Number(opts.expense.tax_minor || 0))));
  const netMinor = totalMinor - taxMinor;
  const expAcct = opts.expense.category_code || '5230';
  const pm = opts.expense.payment_method || 'cash';
  const creditAcct =
    pm === 'credit'
      ? '2010'
      : pm === 'mpesa' || pm === 'wallet_qr'
        ? '1020'
        : pm === 'bank_transfer' || pm === 'card'
          ? '1030'
          : '1010';

  const lines: JournalLineInput[] = [];
  if (netMinor > 0) {
    lines.push({
      account_code: expAcct,
      debit_kes: minorToKes(netMinor),
      credit_kes: 0,
      line_memo: opts.expense.title,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '1350',
      debit_kes: minorToKes(taxMinor),
      credit_kes: 0,
      line_memo: `Input VAT · ${opts.expense.title}`,
    });
  }
  lines.push({
    account_code: creditAcct,
    debit_kes: 0,
    credit_kes: minorToKes(totalMinor),
    line_memo: `Expense settlement (${pm})`,
  });

  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.expense.business_id,
    legal_entity_id: opts.expense.legal_entity_id || undefined,
    branch_id: opts.expense.branch_id || 'main',
    entry_date: opts.expense.expense_date,
    source_type: 'EXPENSE',
    source_id: opts.expense.id,
    memo: `Approved Expense · ${opts.expense.title}`,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines,
  });
}
