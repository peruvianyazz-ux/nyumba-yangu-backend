import {
  makeJournalId,
  PURCHASE_DISCOUNT_RECEIVED_CODE,
  type CoaAccountPostable,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  computeLineTaxMinor,
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { ErpCurrencyCode, JournalEntryRecord } from '../types.ts';
import type {
  ApAgeingReport,
  ApAgeingSupplierRow,
  ApBillLineInput,
  ApBillRecord,
  ApBillStatus,
  ApCreditNoteRecord,
  ApPaymentAllocationInput,
  ApPaymentAllocationRecord,
  ApPaymentRecord,
  ApStatementLine,
  ApSupplierRecord,
  ApSupplierStatement,
  ComputedApBillLine,
} from './types.ts';

export class SupplierLedgerDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'SupplierLedgerDomainError';
    this.code = code;
    this.status = status;
  }
}

function asIntMinor(val: unknown): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(n);
}

function isIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function addIsoDays(baseDate: string, days: number): string {
  if (!isIsoDate(baseDate)) {
    throw new SupplierLedgerDomainError('INVALID_DATE', 'Expected YYYY-MM-DD date.');
  }
  const [y, m, d] = baseDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + Math.max(0, Math.trunc(days))));
  return dt.toISOString().slice(0, 10);
}

export function diffIsoDays(earlierDate: string, laterDate: string): number {
  if (!isIsoDate(earlierDate) || !isIsoDate(laterDate)) return 0;
  const [y1, m1, d1] = earlierDate.split('-').map((x) => Number.parseInt(x, 10));
  const [y2, m2, d2] = laterDate.split('-').map((x) => Number.parseInt(x, 10));
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((ms2 - ms1) / 86_400_000);
}

export function normalizeBillReference(rawRef: string): string {
  return String(rawRef || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function findDuplicateBill(opts: {
  existingBills: ReadonlyArray<
    Pick<ApBillRecord, 'id' | 'supplier_id' | 'bill_no' | 'bill_reference_norm' | 'total_minor' | 'status'>
  >;
  supplierId: string;
  billReference: string;
  totalMinor: number;
}): Pick<ApBillRecord, 'id' | 'supplier_id' | 'bill_no' | 'bill_reference_norm' | 'total_minor' | 'status'> | null {
  const norm = normalizeBillReference(opts.billReference);
  const total = asIntMinor(opts.totalMinor);
  if (!norm || total <= 0) return null;
  for (const bill of opts.existingBills) {
    if (bill.status === 'VOID') continue;
    if (bill.supplier_id !== opts.supplierId) continue;
    const existingNorm = bill.bill_reference_norm || normalizeBillReference(bill.bill_no);
    if (existingNorm === norm && asIntMinor(bill.total_minor) === total) {
      return bill;
    }
  }
  return null;
}

export function resolvePayableAccountCode(
  coa: readonly CoaAccountPostable[],
  preferredCode?: string | null
): string {
  const activePayables = coa.filter(
    (a) =>
      (a.active === true || Number(a.active) !== 0) &&
      (a.is_postable === undefined || a.is_postable === true || Number(a.is_postable) !== 0) &&
      a.account_type === 'LIABILITY' &&
      (a.subtype === 'payable' || a.account_code === '2010')
  );
  const cleanPref = typeof preferredCode === 'string' ? preferredCode.trim() : '';
  if (cleanPref) {
    const matched = activePayables.find((a) => a.account_code === cleanPref);
    if (!matched) {
      throw new SupplierLedgerDomainError(
        'INVALID_PAYABLE_ACCOUNT',
        `Account '${cleanPref}' is not an active postable payables role account.`,
        400
      );
    }
    return matched.account_code;
  }
  const primary2010 = activePayables.find((a) => a.account_code === '2010');
  if (primary2010) return primary2010.account_code;
  if (activePayables.length > 0) return activePayables[0].account_code;
  throw new SupplierLedgerDomainError(
    'MISSING_PAYABLE_ACCOUNT',
    'No active postable payables role account is configured in Chart of Accounts.',
    400
  );
}

export function resolveDiscountReceivedAccountCode(
  coa: readonly CoaAccountPostable[],
  preferredCode?: string | null
): string {
  const isPostableActive = (a: CoaAccountPostable) =>
    (a.active === true || Number(a.active) !== 0) &&
    (a.is_postable === undefined || a.is_postable === true || Number(a.is_postable) !== 0);

  const cleanPref = typeof preferredCode === 'string' ? preferredCode.trim() : '';
  if (cleanPref) {
    const matched = coa.find((a) => a.account_code === cleanPref && isPostableActive(a));
    if (!matched) {
      throw new SupplierLedgerDomainError(
        'INVALID_DISCOUNT_ACCOUNT',
        `Account '${cleanPref}' is not an active postable COA account.`,
        400
      );
    }
    return matched.account_code;
  }
  const primary4110 = coa.find(
    (a) => a.account_code === PURCHASE_DISCOUNT_RECEIVED_CODE && isPostableActive(a)
  );
  if (primary4110) return primary4110.account_code;
  const fallback5010 = coa.find((a) => a.account_code === '5010' && isPostableActive(a));
  if (fallback5010) return fallback5010.account_code;
  throw new SupplierLedgerDomainError(
    'MISSING_DISCOUNT_ACCOUNT',
    'No active postable early-payment discount account is configured in Chart of Accounts.',
    400
  );
}

export function resolveCashAccountForApPaymentMethod(method: string): string {
  const clean = String(method || '').trim().toLowerCase();
  if (clean === 'cash') return '1010';
  if (clean === 'bank_transfer' || clean === 'bank' || clean === 'eft' || clean === 'rtgs' || clean === 'cheque') {
    return '1030';
  }
  return '1020';
}

export function computeCreditTermDates(opts: {
  billDate: string;
  paymentTermsDays?: number;
  dueDateOverride?: string | null;
  earlyDiscountDays?: number;
  discountBps?: number;
  discountDueDateOverride?: string | null;
  totalMinor: number;
}): {
  due_date: string;
  discount_due_date: string | null;
  discount_bps: number;
  max_discount_minor: number;
} {
  if (!isIsoDate(opts.billDate)) {
    throw new SupplierLedgerDomainError('INVALID_DATE', 'Expected YYYY-MM-DD bill_date.');
  }
  const termsDays = Math.max(0, Math.trunc(Number(opts.paymentTermsDays ?? 30)));
  const dueDate =
    opts.dueDateOverride && isIsoDate(opts.dueDateOverride)
      ? opts.dueDateOverride
      : addIsoDays(opts.billDate, termsDays);
  if (dueDate < opts.billDate) {
    throw new SupplierLedgerDomainError(
      'INVALID_DUE_DATE',
      'Bill due_date cannot be earlier than bill_date.'
    );
  }

  const discountBps = Math.max(0, Math.min(5000, Math.trunc(Number(opts.discountBps ?? 0))));
  const earlyDays = Math.max(0, Math.trunc(Number(opts.earlyDiscountDays ?? 0)));
  let discountDueDate: string | null = null;
  if (discountBps > 0) {
    if (opts.discountDueDateOverride && isIsoDate(opts.discountDueDateOverride)) {
      discountDueDate = opts.discountDueDateOverride;
    } else if (earlyDays > 0) {
      discountDueDate = addIsoDays(opts.billDate, earlyDays);
    } else {
      discountDueDate = dueDate;
    }
    if (discountDueDate < opts.billDate) {
      throw new SupplierLedgerDomainError(
        'INVALID_DISCOUNT_DATE',
        'discount_due_date cannot be earlier than bill_date.'
      );
    }
  }

  const totalMinor = Math.max(0, asIntMinor(opts.totalMinor));
  const maxDiscountMinor =
    discountBps > 0 && totalMinor > 0 ? Math.round((totalMinor * discountBps) / 10_000) : 0;

  return {
    due_date: dueDate,
    discount_due_date: discountDueDate,
    discount_bps: discountBps,
    max_discount_minor: maxDiscountMinor,
  };
}

export function calculateApDocumentTotalsMinor(opts: {
  lines: readonly ApBillLineInput[];
  defaultExpenseOrAssetAccountCode?: string;
  taxRules: TaxRateRuleRow[];
  asOfDate: string;
}): {
  lines: ComputedApBillLine[];
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
} {
  if (!Array.isArray(opts.lines) || opts.lines.length === 0) {
    throw new SupplierLedgerDomainError('EMPTY_LINES', 'At least one supplier bill line is required.');
  }
  if (!isIsoDate(opts.asOfDate)) {
    throw new SupplierLedgerDomainError('INVALID_DATE', 'Expected YYYY-MM-DD document date.');
  }

  const defaultAcct = String(opts.defaultExpenseOrAssetAccountCode || '1300').trim() || '1300';
  const computed: ComputedApBillLine[] = [];
  let subtotalMinor = 0;
  let taxMinor = 0;
  let totalMinor = 0;

  for (let i = 0; i < opts.lines.length; i += 1) {
    const raw = opts.lines[i];
    const description = String(raw.description || '').trim().slice(0, 160);
    if (!description) {
      throw new SupplierLedgerDomainError(
        'INVALID_LINE',
        `Bill line ${i + 1} requires a description.`
      );
    }
    const qty = Number(raw.qty);
    const unitCostMinor = asIntMinor(raw.unit_cost_minor);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new SupplierLedgerDomainError(
        'INVALID_LINE_QTY',
        `Bill line ${i + 1} qty must be positive.`
      );
    }
    if (!Number.isInteger(unitCostMinor) || unitCostMinor <= 0) {
      throw new SupplierLedgerDomainError(
        'INVALID_LINE_COST',
        `Bill line ${i + 1} unit_cost_minor must be a positive integer.`
      );
    }

    const taxTyCd = String(raw.tax_ty_cd || 'B').trim().toUpperCase().slice(0, 4) || 'B';
    const taxInclusive = raw.tax_inclusive !== false;
    const rule = resolveEffectiveTaxRule(opts.taxRules, taxTyCd, opts.asOfDate);
    const rateBps = rule ? Math.max(0, Math.trunc(Number(rule.rate_bps || 0))) : 0;

    const lineTax = computeLineTaxMinor({
      qty,
      unitPriceMinor: unitCostMinor,
      rateBps,
      taxInclusive,
    });

    const lineAcct = String(raw.account_code || defaultAcct).trim().slice(0, 16) || defaultAcct;
    subtotalMinor += lineTax.taxableMinor;
    taxMinor += lineTax.taxMinor;
    totalMinor += lineTax.totalMinor;

    computed.push({
      line_no: i + 1,
      description,
      sku_id: raw.sku_id ? String(raw.sku_id).trim().slice(0, 64) : null,
      account_code: lineAcct,
      qty,
      unit_cost_minor: unitCostMinor,
      tax_ty_cd: taxTyCd,
      tax_inclusive: taxInclusive,
      rate_bps: rateBps,
      taxable_minor: lineTax.taxableMinor,
      tax_minor: lineTax.taxMinor,
      total_minor: lineTax.totalMinor,
    });
  }

  return {
    lines: computed,
    subtotal_minor: subtotalMinor,
    tax_minor: taxMinor,
    total_minor: totalMinor,
  };
}

export function calculateSingleApTaxBreakdownMinor(opts: {
  amountMinor: number;
  taxTyCd: string;
  taxInclusive: boolean;
  taxRules: TaxRateRuleRow[];
  asOfDate: string;
}): {
  rate_bps: number;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
} {
  const amountMinor = asIntMinor(opts.amountMinor);
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new SupplierLedgerDomainError('INVALID_AMOUNT', 'amount_minor must be a positive integer.');
  }
  if (!isIsoDate(opts.asOfDate)) {
    throw new SupplierLedgerDomainError('INVALID_DATE', 'Expected YYYY-MM-DD document date.');
  }
  const taxTyCd = String(opts.taxTyCd || 'B').trim().toUpperCase().slice(0, 4) || 'B';
  const rule = resolveEffectiveTaxRule(opts.taxRules, taxTyCd, opts.asOfDate);
  const rateBps = rule ? Math.max(0, Math.trunc(Number(rule.rate_bps || 0))) : 0;
  const calc = computeLineTaxMinor({
    qty: 1,
    unitPriceMinor: amountMinor,
    rateBps,
    taxInclusive: opts.taxInclusive,
  });
  return {
    rate_bps: rateBps,
    subtotal_minor: calc.taxableMinor,
    tax_minor: calc.taxMinor,
    total_minor: calc.totalMinor,
  };
}

export function computeApBillBalanceAndStatus(opts: {
  total_minor: number;
  paid_minor: number;
  discount_taken_minor: number;
  credited_minor: number;
  voided?: boolean;
}): {
  balance_minor: number;
  status: ApBillStatus;
} {
  if (opts.voided) {
    return { balance_minor: 0, status: 'VOID' };
  }
  const gross = Math.max(0, asIntMinor(opts.total_minor));
  const reductions =
    Math.max(0, asIntMinor(opts.paid_minor)) +
    Math.max(0, asIntMinor(opts.discount_taken_minor)) +
    Math.max(0, asIntMinor(opts.credited_minor));
  const rawBalance = Math.max(0, gross - reductions);
  if (rawBalance === 0) {
    return { balance_minor: 0, status: 'PAID' };
  }
  if (reductions > 0) {
    return { balance_minor: rawBalance, status: 'PARTIAL' };
  }
  return { balance_minor: rawBalance, status: 'OPEN' };
}

export function computeEligibleEarlyDiscountMinor(opts: {
  bill: Pick<
    ApBillRecord,
    'discount_due_date' | 'discount_bps' | 'max_discount_minor' | 'discount_taken_minor' | 'balance_minor' | 'status'
  >;
  paymentDate: string;
}): {
  eligible: boolean;
  available_discount_minor: number;
} {
  if (!isIsoDate(opts.paymentDate)) {
    throw new SupplierLedgerDomainError('INVALID_DATE', 'Expected YYYY-MM-DD payment_date.');
  }
  if (opts.bill.status === 'VOID' || opts.bill.status === 'PAID') {
    return { eligible: false, available_discount_minor: 0 };
  }
  const discountBps = Math.max(0, asIntMinor(opts.bill.discount_bps));
  const maxDiscount = Math.max(0, asIntMinor(opts.bill.max_discount_minor));
  const alreadyTaken = Math.max(0, asIntMinor(opts.bill.discount_taken_minor));
  const openBalance = Math.max(0, asIntMinor(opts.bill.balance_minor));

  if (discountBps <= 0 || maxDiscount <= 0 || !opts.bill.discount_due_date) {
    return { eligible: false, available_discount_minor: 0 };
  }
  if (opts.paymentDate > opts.bill.discount_due_date) {
    return { eligible: false, available_discount_minor: 0 };
  }
  const remainingDiscountCap = Math.max(0, maxDiscount - alreadyTaken);
  const available = Math.min(remainingDiscountCap, openBalance);
  return {
    eligible: available > 0,
    available_discount_minor: available,
  };
}

export function validateApPaymentAllocations(opts: {
  paymentDate: string;
  supplierId?: string | null;
  allocations: readonly ApPaymentAllocationInput[];
  billsById: ReadonlyMap<string, ApBillRecord>;
}): {
  is_batch: boolean;
  supplier_ids: string[];
  single_supplier_id: string | null;
  cash_paid_minor: number;
  discount_taken_minor: number;
  settled_gross_minor: number;
  normalized: Array<{
    bill_id: string;
    bill_no: string;
    supplier_id: string;
    payable_account_code: string;
    cash_paid_minor: number;
    discount_taken_minor: number;
    settled_gross_minor: number;
    new_paid_minor: number;
    new_discount_taken_minor: number;
    new_balance_minor: number;
    new_status: ApBillStatus;
  }>;
} {
  if (!isIsoDate(opts.paymentDate)) {
    throw new SupplierLedgerDomainError('INVALID_DATE', 'Expected YYYY-MM-DD payment_date.');
  }
  if (!Array.isArray(opts.allocations) || opts.allocations.length === 0) {
    throw new SupplierLedgerDomainError(
      'EMPTY_ALLOCATIONS',
      'At least one bill allocation is required for payment.'
    );
  }

  const seen = new Set<string>();
  const supplierSet = new Set<string>();
  const normalized: Array<{
    bill_id: string;
    bill_no: string;
    supplier_id: string;
    payable_account_code: string;
    cash_paid_minor: number;
    discount_taken_minor: number;
    settled_gross_minor: number;
    new_paid_minor: number;
    new_discount_taken_minor: number;
    new_balance_minor: number;
    new_status: ApBillStatus;
  }> = [];

  let totalCashMinor = 0;
  let totalDiscountMinor = 0;
  let totalSettledMinor = 0;

  for (const alloc of opts.allocations) {
    const billId = String(alloc.bill_id || '').trim();
    if (!billId) {
      throw new SupplierLedgerDomainError('INVALID_ALLOCATION', 'Allocation requires bill_id.');
    }
    if (seen.has(billId)) {
      throw new SupplierLedgerDomainError(
        'DUPLICATE_ALLOCATION',
        `Bill '${billId}' cannot appear twice in one payment.`
      );
    }
    seen.add(billId);

    const bill = opts.billsById.get(billId);
    if (!bill) {
      throw new SupplierLedgerDomainError('BILL_NOT_FOUND', `Bill '${billId}' not found.`, 404);
    }
    if (opts.supplierId && bill.supplier_id !== opts.supplierId) {
      throw new SupplierLedgerDomainError(
        'SUPPLIER_MISMATCH',
        `Bill '${bill.bill_no}' belongs to a different supplier.`
      );
    }
    if (bill.status === 'VOID' || bill.status === 'PAID') {
      throw new SupplierLedgerDomainError(
        'BILL_CLOSED',
        `Bill '${bill.bill_no}' is ${bill.status} and cannot be paid.`,
        409
      );
    }

    const openBalance = Math.max(0, asIntMinor(bill.balance_minor));
    if (openBalance <= 0) {
      throw new SupplierLedgerDomainError(
        'BILL_CLOSED',
        `Bill '${bill.bill_no}' has zero open balance.`,
        409
      );
    }

    const eligibility = computeEligibleEarlyDiscountMinor({
      bill,
      paymentDate: opts.paymentDate,
    });

    let discountMinor = 0;
    let cashMinor = 0;

    if (alloc.discount_taken_minor !== undefined && alloc.discount_taken_minor !== null) {
      discountMinor = asIntMinor(alloc.discount_taken_minor);
      if (!Number.isInteger(discountMinor) || discountMinor < 0) {
        throw new SupplierLedgerDomainError(
          'INVALID_DISCOUNT',
          `Discount for bill '${bill.bill_no}' must be a non-negative integer.`
        );
      }
      if (discountMinor > 0 && !eligibility.eligible) {
        throw new SupplierLedgerDomainError(
          'DISCOUNT_WINDOW_EXPIRED',
          `Early-payment discount window for bill '${bill.bill_no}' (${bill.discount_due_date || 'none'}) is not eligible on ${opts.paymentDate}.`,
          400
        );
      }
      if (discountMinor > eligibility.available_discount_minor) {
        throw new SupplierLedgerDomainError(
          'DISCOUNT_EXCEEDS_TERMS',
          `Discount (${discountMinor} minor) exceeds eligible early-payment discount (${eligibility.available_discount_minor} minor) on bill '${bill.bill_no}'.`,
          400
        );
      }
    } else if (alloc.apply_early_discount) {
      const targetGross =
        alloc.settled_gross_minor !== undefined && alloc.settled_gross_minor !== null
          ? asIntMinor(alloc.settled_gross_minor)
          : openBalance;
      if (targetGross <= 0 || targetGross > openBalance) {
        throw new SupplierLedgerDomainError(
          'OVER_ALLOCATION',
          `Target gross settlement (${targetGross} minor) on bill '${bill.bill_no}' must be between 1 and ${openBalance} minor.`,
          409
        );
      }
      if (eligibility.eligible && targetGross >= openBalance) {
        discountMinor = eligibility.available_discount_minor;
      } else if (eligibility.eligible && bill.discount_bps > 0) {
        const prorated = Math.round((targetGross * bill.discount_bps) / 10_000);
        discountMinor = Math.min(prorated, eligibility.available_discount_minor, targetGross);
      }
      cashMinor = targetGross - discountMinor;
    }

    if (alloc.cash_paid_minor !== undefined && alloc.cash_paid_minor !== null) {
      cashMinor = asIntMinor(alloc.cash_paid_minor);
    } else if (!alloc.apply_early_discount) {
      const targetGross =
        alloc.settled_gross_minor !== undefined && alloc.settled_gross_minor !== null
          ? asIntMinor(alloc.settled_gross_minor)
          : openBalance;
      cashMinor = targetGross - discountMinor;
    }

    if (!Number.isInteger(cashMinor) || cashMinor < 0) {
      throw new SupplierLedgerDomainError(
        'INVALID_PAYMENT_AMOUNT',
        `Cash payment for bill '${bill.bill_no}' must be a non-negative integer.`
      );
    }

    const settledGross = cashMinor + discountMinor;
    if (settledGross <= 0) {
      throw new SupplierLedgerDomainError(
        'INVALID_PAYMENT_AMOUNT',
        `Bill '${bill.bill_no}' settlement must be positive.`
      );
    }
    if (settledGross > openBalance) {
      throw new SupplierLedgerDomainError(
        'OVER_ALLOCATION',
        `Settlement (${settledGross} minor = cash ${cashMinor} + discount ${discountMinor}) exceeds bill '${bill.bill_no}' open balance (${openBalance} minor).`,
        409
      );
    }

    const newPaid = asIntMinor(bill.paid_minor) + cashMinor;
    const newDisc = asIntMinor(bill.discount_taken_minor) + discountMinor;
    const nextState = computeApBillBalanceAndStatus({
      total_minor: bill.total_minor,
      paid_minor: newPaid,
      discount_taken_minor: newDisc,
      credited_minor: bill.credited_minor,
    });

    supplierSet.add(bill.supplier_id);
    totalCashMinor += cashMinor;
    totalDiscountMinor += discountMinor;
    totalSettledMinor += settledGross;

    normalized.push({
      bill_id: bill.id,
      bill_no: bill.bill_no,
      supplier_id: bill.supplier_id,
      payable_account_code: bill.payable_account_code || '2010',
      cash_paid_minor: cashMinor,
      discount_taken_minor: discountMinor,
      settled_gross_minor: settledGross,
      new_paid_minor: newPaid,
      new_discount_taken_minor: newDisc,
      new_balance_minor: nextState.balance_minor,
      new_status: nextState.status,
    });
  }

  const supplierIds = Array.from(supplierSet);
  return {
    is_batch: normalized.length > 1 || supplierIds.length > 1,
    supplier_ids: supplierIds,
    single_supplier_id: supplierIds.length === 1 ? supplierIds[0] : null,
    cash_paid_minor: totalCashMinor,
    discount_taken_minor: totalDiscountMinor,
    settled_gross_minor: totalSettledMinor,
    normalized,
  };
}

function assertBalancedViaErpEngine(input: PostingJournalInput): JournalEntryRecord {
  return buildBalancedJournalEntry({
    id: input.id || `ap_${input.source_type.toLowerCase()}_${input.source_id}`,
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    currency: input.currency || 'KES',
    fx_rate: input.fx_rate || 1,
    created_by: input.created_by,
    created_at: input.created_at,
    lines: input.lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor || 0),
      credit_kes: minorToKes(l.credit_minor || 0),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  });
}

export function buildApBillJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  bill_id: string;
  bill_no: string;
  bill_date: string;
  supplier_id: string;
  supplier_name: string;
  payable_account_code: string;
  expense_or_asset_account_code?: string;
  vat_account_code?: string;
  lines?: readonly ComputedApBillLine[];
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const subtotal = asIntMinor(opts.subtotal_minor);
  const tax = asIntMinor(opts.tax_minor);
  const total = asIntMinor(opts.total_minor);
  if (total <= 0 || subtotal + tax !== total) {
    throw new SupplierLedgerDomainError(
      'UNBALANCED_BILL',
      `Bill totals must satisfy subtotal (${subtotal}) + tax (${tax}) = total (${total}) > 0.`
    );
  }

  const journalLines: PostingLineInput[] = [];
  if (opts.lines && opts.lines.length > 0) {
    const grouped = new Map<string, number>();
    for (const ln of opts.lines) {
      const code = ln.account_code || opts.expense_or_asset_account_code || '1300';
      grouped.set(code, (grouped.get(code) || 0) + asIntMinor(ln.taxable_minor));
    }
    for (const [acctCode, amountMinor] of grouped.entries()) {
      if (amountMinor > 0) {
        journalLines.push({
          account_code: acctCode,
          debit_minor: amountMinor,
          credit_minor: 0,
          line_memo: `AP Bill ${opts.bill_no} · ${opts.supplier_name}`.slice(0, 140),
          dimension_tag: `supplier:${opts.supplier_id}`,
        });
      }
    }
  } else if (subtotal > 0) {
    journalLines.push({
      account_code: opts.expense_or_asset_account_code || '1300',
      debit_minor: subtotal,
      credit_minor: 0,
      line_memo: `AP Bill ${opts.bill_no} · ${opts.supplier_name}`.slice(0, 140),
      dimension_tag: `supplier:${opts.supplier_id}`,
    });
  }

  if (tax > 0) {
    journalLines.push({
      account_code: opts.vat_account_code || '1350',
      debit_minor: tax,
      credit_minor: 0,
      line_memo: `Input VAT ${opts.bill_no}`.slice(0, 140),
      dimension_tag: `supplier:${opts.supplier_id}`,
    });
  }

  journalLines.push({
    account_code: opts.payable_account_code,
    debit_minor: 0,
    credit_minor: total,
    line_memo: `Payable ${opts.bill_no} (${opts.supplier_name})`.slice(0, 140),
    dimension_tag: `supplier:${opts.supplier_id}`,
  });

  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_apbill'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.bill_date,
    source_type: 'AP_BILL',
    source_id: opts.bill_id,
    memo: `Supplier Bill ${opts.bill_no} (${opts.supplier_name})`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: journalLines,
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildApPaymentJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  payment_id: string;
  payment_no: string;
  payment_date: string;
  payment_method: string;
  cash_account_code: string;
  discount_account_code?: string;
  allocations: ReadonlyArray<{
    bill_no: string;
    supplier_id: string;
    payable_account_code: string;
    cash_paid_minor: number;
    discount_taken_minor: number;
    settled_gross_minor: number;
  }>;
  supplier_label: string;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const payableByAccountAndSupplier = new Map<
    string,
    { account_code: string; supplier_id: string; amount_minor: number }
  >();
  let totalCashMinor = 0;
  let totalDiscountMinor = 0;

  for (const a of opts.allocations) {
    const cash = asIntMinor(a.cash_paid_minor);
    const disc = asIntMinor(a.discount_taken_minor);
    const settled = asIntMinor(a.settled_gross_minor);
    if (cash < 0 || disc < 0 || settled <= 0 || cash + disc !== settled) {
      throw new SupplierLedgerDomainError(
        'UNBALANCED_PAYMENT',
        `Payment allocation for bill '${a.bill_no}' must satisfy cash (${cash}) + discount (${disc}) = settled (${settled}) > 0.`
      );
    }
    totalCashMinor += cash;
    totalDiscountMinor += disc;
    const key = `${a.payable_account_code}:${a.supplier_id}`;
    const existing = payableByAccountAndSupplier.get(key) || {
      account_code: a.payable_account_code,
      supplier_id: a.supplier_id,
      amount_minor: 0,
    };
    existing.amount_minor += settled;
    payableByAccountAndSupplier.set(key, existing);
  }

  const totalSettled = totalCashMinor + totalDiscountMinor;
  if (totalSettled <= 0) {
    throw new SupplierLedgerDomainError(
      'INVALID_PAYMENT_AMOUNT',
      'Total payment settlement must be positive.'
    );
  }

  const lines: PostingLineInput[] = [];
  for (const group of payableByAccountAndSupplier.values()) {
    lines.push({
      account_code: group.account_code,
      debit_minor: group.amount_minor,
      credit_minor: 0,
      line_memo: `Settle AP ${opts.payment_no} · ${opts.supplier_label}`.slice(0, 140),
      dimension_tag: `supplier:${group.supplier_id}`,
    });
  }

  if (totalCashMinor > 0) {
    lines.push({
      account_code: opts.cash_account_code,
      debit_minor: 0,
      credit_minor: totalCashMinor,
      line_memo: `AP Payment ${opts.payment_no} via ${opts.payment_method}`.slice(0, 140),
      dimension_tag:
        payableByAccountAndSupplier.size === 1
          ? `supplier:${Array.from(payableByAccountAndSupplier.values())[0].supplier_id}`
          : 'ap:batch',
    });
  }

  if (totalDiscountMinor > 0) {
    lines.push({
      account_code: opts.discount_account_code || PURCHASE_DISCOUNT_RECEIVED_CODE,
      debit_minor: 0,
      credit_minor: totalDiscountMinor,
      line_memo: `Early-Payment Discount ${opts.payment_no}`.slice(0, 140),
      dimension_tag:
        payableByAccountAndSupplier.size === 1
          ? `supplier:${Array.from(payableByAccountAndSupplier.values())[0].supplier_id}`
          : 'ap:batch',
    });
  }

  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_appay'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.payment_date,
    source_type: 'AP_PAYMENT',
    source_id: opts.payment_id,
    memo: `Supplier Payment ${opts.payment_no} (${opts.supplier_label}, ${opts.payment_method})`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildApCreditNoteJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  note_id: string;
  note_no: string;
  note_date: string;
  supplier_id: string;
  supplier_name: string;
  credit_account_code: string;
  payable_account_code: string;
  vat_account_code?: string;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  reason: string;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const subtotal = asIntMinor(opts.subtotal_minor);
  const tax = asIntMinor(opts.tax_minor);
  const total = asIntMinor(opts.total_minor);
  if (total <= 0 || subtotal + tax !== total) {
    throw new SupplierLedgerDomainError(
      'UNBALANCED_CREDIT_NOTE',
      `Supplier credit note totals must satisfy subtotal (${subtotal}) + tax (${tax}) = total (${total}) > 0.`
    );
  }

  const lines: PostingLineInput[] = [
    {
      account_code: opts.payable_account_code,
      debit_minor: total,
      credit_minor: 0,
      line_memo: `AP Credit Note ${opts.note_no} · ${opts.supplier_name}`.slice(0, 140),
      dimension_tag: `supplier:${opts.supplier_id}`,
    },
  ];
  if (subtotal > 0) {
    lines.push({
      account_code: opts.credit_account_code,
      debit_minor: 0,
      credit_minor: subtotal,
      line_memo: `Supplier credit: ${opts.reason}`.slice(0, 140),
      dimension_tag: `supplier:${opts.supplier_id}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: opts.vat_account_code || '1350',
      debit_minor: 0,
      credit_minor: tax,
      line_memo: `Input VAT reversal ${opts.note_no}`.slice(0, 140),
      dimension_tag: `supplier:${opts.supplier_id}`,
    });
  }

  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_apcn'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.note_date,
    source_type: 'AP_CREDIT_NOTE',
    source_id: opts.note_id,
    memo: `Supplier Credit Note ${opts.note_no} (${opts.supplier_name})`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function classifyApOverdueBucket(
  dueDate: string,
  asOfDate: string
): { bucket: 'current' | '0_30' | '31_60' | '61_90' | '90_plus'; daysOverdue: number } {
  const days = diffIsoDays(dueDate, asOfDate);
  if (days <= 0) return { bucket: 'current', daysOverdue: 0 };
  if (days <= 30) return { bucket: '0_30', daysOverdue: days };
  if (days <= 60) return { bucket: '31_60', daysOverdue: days };
  if (days <= 90) return { bucket: '61_90', daysOverdue: days };
  return { bucket: '90_plus', daysOverdue: days };
}

export function computeApAgeingReport(opts: {
  suppliers: readonly ApSupplierRecord[];
  bills: readonly ApBillRecord[];
  asOfDate: string;
  currency?: ErpCurrencyCode;
}): ApAgeingReport {
  const bySupplier = new Map<string, ApAgeingSupplierRow>();
  for (const s of opts.suppliers) {
    bySupplier.set(s.id, {
      supplier_id: s.id,
      supplier_name: s.name,
      phone: s.phone,
      status: s.status,
      payment_terms_days: Math.max(0, Math.trunc(Number(s.payment_terms_days || 0))),
      open_bill_count: 0,
      current_minor: 0,
      days_0_30_minor: 0,
      days_31_60_minor: 0,
      days_61_90_minor: 0,
      days_90_plus_minor: 0,
      total_outstanding_minor: 0,
      oldest_due_date: null,
      max_days_overdue: 0,
    });
  }

  for (const bill of opts.bills) {
    if (bill.status === 'VOID' || bill.status === 'PAID') continue;
    const bal = asIntMinor(bill.balance_minor);
    if (bal <= 0) continue;

    let row = bySupplier.get(bill.supplier_id);
    if (!row) {
      row = {
        supplier_id: bill.supplier_id,
        supplier_name: bill.supplier_name || bill.supplier_id,
        phone: null,
        status: 'ACTIVE',
        payment_terms_days: 30,
        open_bill_count: 0,
        current_minor: 0,
        days_0_30_minor: 0,
        days_31_60_minor: 0,
        days_61_90_minor: 0,
        days_90_plus_minor: 0,
        total_outstanding_minor: 0,
        oldest_due_date: null,
        max_days_overdue: 0,
      };
      bySupplier.set(bill.supplier_id, row);
    }

    const { bucket, daysOverdue } = classifyApOverdueBucket(bill.due_date, opts.asOfDate);
    row.open_bill_count += 1;
    row.total_outstanding_minor += bal;
    if (!row.oldest_due_date || bill.due_date < row.oldest_due_date) {
      row.oldest_due_date = bill.due_date;
    }
    if (daysOverdue > row.max_days_overdue) {
      row.max_days_overdue = daysOverdue;
    }
    if (bucket === 'current') row.current_minor += bal;
    else if (bucket === '0_30') row.days_0_30_minor += bal;
    else if (bucket === '31_60') row.days_31_60_minor += bal;
    else if (bucket === '61_90') row.days_61_90_minor += bal;
    else row.days_90_plus_minor += bal;
  }

  const rows = Array.from(bySupplier.values()).sort(
    (a, b) =>
      b.total_outstanding_minor - a.total_outstanding_minor ||
      a.supplier_name.localeCompare(b.supplier_name)
  );

  const totals = {
    supplier_count: rows.filter((r) => r.total_outstanding_minor > 0).length,
    open_bill_count: rows.reduce((s, r) => s + r.open_bill_count, 0),
    current_minor: rows.reduce((s, r) => s + r.current_minor, 0),
    days_0_30_minor: rows.reduce((s, r) => s + r.days_0_30_minor, 0),
    days_31_60_minor: rows.reduce((s, r) => s + r.days_31_60_minor, 0),
    days_61_90_minor: rows.reduce((s, r) => s + r.days_61_90_minor, 0),
    days_90_plus_minor: rows.reduce((s, r) => s + r.days_90_plus_minor, 0),
    total_outstanding_minor: rows.reduce((s, r) => s + r.total_outstanding_minor, 0),
  };

  return {
    as_of_date: opts.asOfDate,
    currency: opts.currency || 'KES',
    totals,
    suppliers: rows,
  };
}

export function buildSupplierStatement(opts: {
  supplier: ApSupplierRecord;
  bills: readonly ApBillRecord[];
  payments: readonly ApPaymentRecord[];
  allocations: readonly ApPaymentAllocationRecord[];
  creditNotes: readonly ApCreditNoteRecord[];
  fromDate: string;
  toDate: string;
  asOfDate: string;
  currency?: ErpCurrencyCode;
}): ApSupplierStatement {
  const paymentById = new Map<string, ApPaymentRecord>();
  for (const p of opts.payments) {
    paymentById.set(p.id, p);
  }

  const allocTotalsByPayment = new Map<
    string,
    { cash_paid_minor: number; discount_taken_minor: number; bill_count: number }
  >();
  for (const a of opts.allocations) {
    if (a.supplier_id !== opts.supplier.id) continue;
    const prev = allocTotalsByPayment.get(a.payment_id) || {
      cash_paid_minor: 0,
      discount_taken_minor: 0,
      bill_count: 0,
    };
    prev.cash_paid_minor += asIntMinor(a.cash_paid_minor);
    prev.discount_taken_minor += asIntMinor(a.discount_taken_minor);
    prev.bill_count += 1;
    allocTotalsByPayment.set(a.payment_id, prev);
  }

  type RawEvent = {
    date: string;
    sortOrder: number;
    doc_type: ApStatementLine['doc_type'];
    doc_id: string;
    reference: string;
    description: string;
    debit_minor: number;
    credit_minor: number;
  };

  const events: RawEvent[] = [];

  for (const bill of opts.bills) {
    if (bill.supplier_id !== opts.supplier.id || bill.status === 'VOID') continue;
    const discNote =
      bill.discount_bps > 0 && bill.discount_due_date
        ? ` · ${(bill.discount_bps / 100).toFixed(2)}% disc by ${bill.discount_due_date}`
        : '';
    events.push({
      date: bill.bill_date,
      sortOrder: 1,
      doc_type: 'BILL',
      doc_id: bill.id,
      reference: bill.bill_no,
      description: `Supplier Bill (Due ${bill.due_date}${discNote})`,
      debit_minor: 0,
      credit_minor: asIntMinor(bill.total_minor),
    });
  }

  // Payments allocated to this supplier (supports both single-supplier and multi-supplier batch payments)
  for (const [paymentId, allocAgg] of allocTotalsByPayment.entries()) {
    const pay = paymentById.get(paymentId);
    if (!pay) continue;
    if (allocAgg.cash_paid_minor > 0) {
      events.push({
        date: pay.payment_date,
        sortOrder: 2,
        doc_type: 'PAYMENT',
        doc_id: pay.id,
        reference: pay.payment_no,
        description: `Payment (${pay.payment_method}${pay.payment_reference ? ` ${pay.payment_reference}` : ''}${pay.is_batch ? `, batch ${allocAgg.bill_count} bill(s)` : ''})`,
        debit_minor: allocAgg.cash_paid_minor,
        credit_minor: 0,
      });
    }
    if (allocAgg.discount_taken_minor > 0) {
      events.push({
        date: pay.payment_date,
        sortOrder: 3,
        doc_type: 'EARLY_DISCOUNT',
        doc_id: pay.id,
        reference: `${pay.payment_no}-DISC`,
        description: `Early-Payment Discount Taken on ${pay.payment_no}`,
        debit_minor: allocAgg.discount_taken_minor,
        credit_minor: 0,
      });
    }
  }

  // Fallback for any single-supplier payment passed without allocation rows (e.g. unit tests)
  for (const pay of opts.payments) {
    if (pay.supplier_id !== opts.supplier.id) continue;
    if (allocTotalsByPayment.has(pay.id)) continue;
    if (asIntMinor(pay.cash_paid_minor) > 0) {
      events.push({
        date: pay.payment_date,
        sortOrder: 2,
        doc_type: 'PAYMENT',
        doc_id: pay.id,
        reference: pay.payment_no,
        description: `Payment (${pay.payment_method}${pay.payment_reference ? ` ${pay.payment_reference}` : ''})`,
        debit_minor: asIntMinor(pay.cash_paid_minor),
        credit_minor: 0,
      });
    }
    if (asIntMinor(pay.discount_taken_minor) > 0) {
      events.push({
        date: pay.payment_date,
        sortOrder: 3,
        doc_type: 'EARLY_DISCOUNT',
        doc_id: pay.id,
        reference: `${pay.payment_no}-DISC`,
        description: `Early-Payment Discount Taken on ${pay.payment_no}`,
        debit_minor: asIntMinor(pay.discount_taken_minor),
        credit_minor: 0,
      });
    }
  }

  for (const cn of opts.creditNotes) {
    if (cn.supplier_id !== opts.supplier.id) continue;
    events.push({
      date: cn.note_date,
      sortOrder: 4,
      doc_type: 'CREDIT_NOTE',
      doc_id: cn.id,
      reference: cn.note_no,
      description: `Supplier Credit Note: ${cn.reason}`,
      debit_minor: asIntMinor(cn.total_minor),
      credit_minor: 0,
    });
  }

  events.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.sortOrder - b.sortOrder ||
      a.reference.localeCompare(b.reference)
  );

  // AP payable is credit-normal: balance owed = credits (bills) - debits (payments, discounts, credit notes)
  let openingBalanceMinor = 0;
  let running = 0;
  let totalDebitsMinor = 0;
  let totalCreditsMinor = 0;
  const lines: ApStatementLine[] = [];

  for (const ev of events) {
    if (ev.date < opts.fromDate) {
      openingBalanceMinor += ev.credit_minor - ev.debit_minor;
      running = openingBalanceMinor;
      continue;
    }
    if (ev.date > opts.toDate) continue;

    running += ev.credit_minor - ev.debit_minor;
    totalDebitsMinor += ev.debit_minor;
    totalCreditsMinor += ev.credit_minor;
    lines.push({
      date: ev.date,
      doc_type: ev.doc_type,
      doc_id: ev.doc_id,
      reference: ev.reference,
      description: ev.description,
      debit_minor: ev.debit_minor,
      credit_minor: ev.credit_minor,
      running_balance_minor: running,
    });
  }

  const ageingReport = computeApAgeingReport({
    suppliers: [opts.supplier],
    bills: opts.bills.filter((b) => b.supplier_id === opts.supplier.id),
    asOfDate: opts.asOfDate,
    currency: opts.currency,
  });

  return {
    supplier: opts.supplier,
    from_date: opts.fromDate,
    to_date: opts.toDate,
    as_of_date: opts.asOfDate,
    currency: opts.currency || 'KES',
    opening_balance_minor: openingBalanceMinor,
    total_debits_minor: totalDebitsMinor,
    total_credits_minor: totalCreditsMinor,
    closing_balance_minor: running,
    lines,
    ageing: ageingReport.suppliers[0],
  };
}
