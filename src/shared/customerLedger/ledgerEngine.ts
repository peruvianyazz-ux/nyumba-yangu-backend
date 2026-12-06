import {
  makeJournalId,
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
  ArAgeingCustomerRow,
  ArAgeingReport,
  ArCreditLimitEvaluation,
  ArCustomerRecord,
  ArCustomerStatement,
  ArDunningRuleRow,
  ArInvoiceLineInput,
  ArInvoiceRecord,
  ArInvoiceStatus,
  ArNoteRecord,
  ArReceiptAllocationInput,
  ArReceiptAllocationRecord,
  ArReceiptRecord,
  ArStatementLine,
  ArWriteOffRecord,
  ComputedArInvoiceLine,
} from './types.ts';

export class CustomerLedgerDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'CustomerLedgerDomainError';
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
  return /^\d{4}-\d{2}-\d{2}$/.test(val);
}

export function diffIsoDays(earlierDate: string, laterDate: string): number {
  if (!isIsoDate(earlierDate) || !isIsoDate(laterDate)) return 0;
  const [y1, m1, d1] = earlierDate.split('-').map((x) => Number.parseInt(x, 10));
  const [y2, m2, d2] = laterDate.split('-').map((x) => Number.parseInt(x, 10));
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((ms2 - ms1) / 86_400_000);
}

export function resolveReceivableAccountCode(
  coa: readonly CoaAccountPostable[],
  preferredCode?: string | null
): string {
  const activeReceivables = coa.filter(
    (a) =>
      (a.active === true || Number(a.active) !== 0) &&
      (a.is_postable === undefined || a.is_postable === true || Number(a.is_postable) !== 0) &&
      a.account_type === 'ASSET' &&
      (a.subtype === 'receivable' || a.account_code === '1100' || a.account_code === '1120')
  );
  const cleanPref = typeof preferredCode === 'string' ? preferredCode.trim() : '';
  if (cleanPref) {
    const matched = activeReceivables.find((a) => a.account_code === cleanPref);
    if (!matched) {
      throw new CustomerLedgerDomainError(
        'INVALID_RECEIVABLE_ACCOUNT',
        `Account '${cleanPref}' is not an active postable receivables role account.`,
        400
      );
    }
    return matched.account_code;
  }
  const primary1100 = activeReceivables.find((a) => a.account_code === '1100');
  if (primary1100) return primary1100.account_code;
  if (activeReceivables.length > 0) return activeReceivables[0].account_code;
  throw new CustomerLedgerDomainError(
    'MISSING_RECEIVABLE_ACCOUNT',
    'No active postable receivables role account is configured in Chart of Accounts.',
    400
  );
}

export function resolveCashAccountForPaymentMethod(method: string): string {
  const clean = String(method || '').trim().toLowerCase();
  if (clean === 'cash') return '1010';
  if (clean === 'bank_transfer' || clean === 'bank' || clean === 'card' || clean === 'cheque') {
    return '1030';
  }
  return '1020';
}

export function calculateArDocumentTotalsMinor(opts: {
  lines: readonly ArInvoiceLineInput[];
  taxRules: TaxRateRuleRow[];
  asOfDate: string;
}): {
  lines: ComputedArInvoiceLine[];
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
} {
  if (!Array.isArray(opts.lines) || opts.lines.length === 0) {
    throw new CustomerLedgerDomainError('EMPTY_LINES', 'At least one invoice line is required.');
  }
  if (!isIsoDate(opts.asOfDate)) {
    throw new CustomerLedgerDomainError('INVALID_DATE', 'Expected YYYY-MM-DD document date.');
  }

  const computed: ComputedArInvoiceLine[] = [];
  let subtotalMinor = 0;
  let taxMinor = 0;
  let totalMinor = 0;

  for (let i = 0; i < opts.lines.length; i += 1) {
    const raw = opts.lines[i];
    const description = String(raw.description || '').trim().slice(0, 160);
    if (!description) {
      throw new CustomerLedgerDomainError(
        'INVALID_LINE',
        `Invoice line ${i + 1} requires a description.`
      );
    }
    const qty = Number(raw.qty);
    const unitPriceMinor = asIntMinor(raw.unit_price_minor);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new CustomerLedgerDomainError(
        'INVALID_LINE_QTY',
        `Invoice line ${i + 1} qty must be positive.`
      );
    }
    if (!Number.isInteger(unitPriceMinor) || unitPriceMinor <= 0) {
      throw new CustomerLedgerDomainError(
        'INVALID_LINE_PRICE',
        `Invoice line ${i + 1} unit_price_minor must be a positive integer.`
      );
    }

    const taxTyCd = String(raw.tax_ty_cd || 'B').trim().toUpperCase().slice(0, 4) || 'B';
    const taxInclusive = raw.tax_inclusive !== false;
    const rule = resolveEffectiveTaxRule(opts.taxRules, taxTyCd, opts.asOfDate);
    const rateBps = rule ? Math.max(0, Math.trunc(Number(rule.rate_bps || 0))) : 0;

    const lineTax = computeLineTaxMinor({
      qty,
      unitPriceMinor,
      rateBps,
      taxInclusive,
    });

    subtotalMinor += lineTax.taxableMinor;
    taxMinor += lineTax.taxMinor;
    totalMinor += lineTax.totalMinor;

    computed.push({
      line_no: i + 1,
      description,
      sku_id: raw.sku_id ? String(raw.sku_id).trim().slice(0, 64) : null,
      qty,
      unit_price_minor: unitPriceMinor,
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

export function calculateSingleTaxBreakdownMinor(opts: {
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
    throw new CustomerLedgerDomainError('INVALID_AMOUNT', 'amount_minor must be a positive integer.');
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

export function computeInvoiceBalanceAndStatus(opts: {
  total_minor: number;
  paid_minor: number;
  credited_minor: number;
  debited_minor: number;
  written_off_minor: number;
  voided?: boolean;
}): {
  balance_minor: number;
  status: ArInvoiceStatus;
} {
  if (opts.voided) {
    return { balance_minor: 0, status: 'VOID' };
  }
  const gross = asIntMinor(opts.total_minor) + asIntMinor(opts.debited_minor);
  const reductions =
    asIntMinor(opts.paid_minor) +
    asIntMinor(opts.credited_minor) +
    asIntMinor(opts.written_off_minor);
  const rawBalance = Math.max(0, gross - reductions);
  if (rawBalance === 0) {
    if (asIntMinor(opts.written_off_minor) > 0 && asIntMinor(opts.paid_minor) === 0) {
      return { balance_minor: 0, status: 'WRITTEN_OFF' };
    }
    if (asIntMinor(opts.written_off_minor) > 0 && reductions >= gross) {
      return { balance_minor: 0, status: 'WRITTEN_OFF' };
    }
    return { balance_minor: 0, status: 'PAID' };
  }
  if (reductions > 0) {
    return { balance_minor: rawBalance, status: 'PARTIAL' };
  }
  return { balance_minor: rawBalance, status: 'OPEN' };
}

export function evaluateCustomerCreditLimit(opts: {
  customer: Pick<
    ArCustomerRecord,
    'name' | 'status' | 'credit_limit_minor' | 'credit_limit_enforced'
  >;
  currentOpenBalanceMinor: number;
  pendingChargeMinor: number;
}): ArCreditLimitEvaluation {
  const limitMinor = Math.max(0, asIntMinor(opts.customer.credit_limit_minor));
  const enforced =
    opts.customer.credit_limit_enforced === true ||
    Number(opts.customer.credit_limit_enforced) !== 0;
  const currentOpenMinor = Math.max(0, asIntMinor(opts.currentOpenBalanceMinor));
  const pendingMinor = Math.max(0, asIntMinor(opts.pendingChargeMinor));
  const projectedMinor = currentOpenMinor + pendingMinor;

  if (opts.customer.status === 'BLOCKED') {
    return {
      allowed: false,
      code: 'CUSTOMER_BLOCKED',
      reason: `Customer '${opts.customer.name}' is BLOCKED for credit sales.`,
      credit_limit_minor: limitMinor,
      credit_limit_enforced: enforced,
      current_open_minor: currentOpenMinor,
      pending_charge_minor: pendingMinor,
      projected_open_minor: projectedMinor,
      excess_minor: pendingMinor,
      available_minor: 0,
    };
  }
  if (opts.customer.status === 'ON_HOLD') {
    return {
      allowed: false,
      code: 'CUSTOMER_ON_HOLD',
      reason: `Customer '${opts.customer.name}' is ON HOLD pending settlement.`,
      credit_limit_minor: limitMinor,
      credit_limit_enforced: enforced,
      current_open_minor: currentOpenMinor,
      pending_charge_minor: pendingMinor,
      projected_open_minor: projectedMinor,
      excess_minor: pendingMinor,
      available_minor: 0,
    };
  }

  if (!enforced) {
    return {
      allowed: true,
      code: 'OK',
      reason: null,
      credit_limit_minor: limitMinor,
      credit_limit_enforced: false,
      current_open_minor: currentOpenMinor,
      pending_charge_minor: pendingMinor,
      projected_open_minor: projectedMinor,
      excess_minor: 0,
      available_minor: null,
    };
  }

  const excessMinor = Math.max(0, projectedMinor - limitMinor);
  const availableMinor = Math.max(0, limitMinor - currentOpenMinor);
  if (pendingMinor > 0 && projectedMinor > limitMinor) {
    return {
      allowed: false,
      code: 'CREDIT_LIMIT_EXCEEDED',
      reason: `Credit limit exceeded for '${opts.customer.name}': balance KES ${minorToKes(
        currentOpenMinor
      ).toFixed(2)} + sale KES ${minorToKes(pendingMinor).toFixed(
        2
      )} exceeds limit KES ${minorToKes(limitMinor).toFixed(2)}.`,
      credit_limit_minor: limitMinor,
      credit_limit_enforced: true,
      current_open_minor: currentOpenMinor,
      pending_charge_minor: pendingMinor,
      projected_open_minor: projectedMinor,
      excess_minor: excessMinor,
      available_minor: availableMinor,
    };
  }

  return {
    allowed: true,
    code: 'OK',
    reason: null,
    credit_limit_minor: limitMinor,
    credit_limit_enforced: true,
    current_open_minor: currentOpenMinor,
    pending_charge_minor: pendingMinor,
    projected_open_minor: projectedMinor,
    excess_minor: 0,
    available_minor: availableMinor,
  };
}

export function validateReceiptAllocations(opts: {
  receiptAmountMinor: number;
  customerId: string;
  allocations: readonly ArReceiptAllocationInput[];
  invoicesById: ReadonlyMap<string, ArInvoiceRecord>;
}): {
  allocated_minor: number;
  unallocated_minor: number;
  normalized: Array<{
    invoice_id: string;
    amount_minor: number;
    new_paid_minor: number;
    new_balance_minor: number;
    new_status: ArInvoiceStatus;
  }>;
} {
  const receiptAmountMinor = asIntMinor(opts.receiptAmountMinor);
  if (!Number.isInteger(receiptAmountMinor) || receiptAmountMinor <= 0) {
    throw new CustomerLedgerDomainError(
      'INVALID_RECEIPT_AMOUNT',
      'Receipt amount_minor must be a positive integer.'
    );
  }

  const seen = new Set<string>();
  const normalized: Array<{
    invoice_id: string;
    amount_minor: number;
    new_paid_minor: number;
    new_balance_minor: number;
    new_status: ArInvoiceStatus;
  }> = [];
  let allocatedMinor = 0;

  for (const alloc of opts.allocations) {
    const invId = String(alloc.invoice_id || '').trim();
    const amt = asIntMinor(alloc.amount_minor);
    if (!invId) {
      throw new CustomerLedgerDomainError('INVALID_ALLOCATION', 'Allocation requires invoice_id.');
    }
    if (seen.has(invId)) {
      throw new CustomerLedgerDomainError(
        'DUPLICATE_ALLOCATION',
        `Invoice '${invId}' cannot appear twice in one receipt allocation.`
      );
    }
    seen.add(invId);
    if (!Number.isInteger(amt) || amt <= 0) {
      throw new CustomerLedgerDomainError(
        'INVALID_ALLOCATION_AMOUNT',
        `Allocation for invoice '${invId}' must be a positive integer.`
      );
    }

    const inv = opts.invoicesById.get(invId);
    if (!inv) {
      throw new CustomerLedgerDomainError('INVOICE_NOT_FOUND', `Invoice '${invId}' not found.`, 404);
    }
    if (inv.customer_id !== opts.customerId) {
      throw new CustomerLedgerDomainError(
        'CUSTOMER_MISMATCH',
        `Invoice '${inv.invoice_no}' belongs to a different customer.`
      );
    }
    if (inv.status === 'VOID' || inv.status === 'WRITTEN_OFF') {
      throw new CustomerLedgerDomainError(
        'INVOICE_CLOSED',
        `Invoice '${inv.invoice_no}' is ${inv.status} and cannot accept allocations.`,
        409
      );
    }
    if (amt > asIntMinor(inv.balance_minor)) {
      throw new CustomerLedgerDomainError(
        'OVER_ALLOCATION',
        `Allocation (${amt} minor) exceeds invoice '${inv.invoice_no}' open balance (${inv.balance_minor} minor).`,
        409
      );
    }

    allocatedMinor += amt;
    const newPaidMinor = asIntMinor(inv.paid_minor) + amt;
    const nextState = computeInvoiceBalanceAndStatus({
      total_minor: inv.total_minor,
      paid_minor: newPaidMinor,
      credited_minor: inv.credited_minor,
      debited_minor: inv.debited_minor,
      written_off_minor: inv.written_off_minor,
    });

    normalized.push({
      invoice_id: inv.id,
      amount_minor: amt,
      new_paid_minor: newPaidMinor,
      new_balance_minor: nextState.balance_minor,
      new_status: nextState.status,
    });
  }

  if (allocatedMinor > receiptAmountMinor) {
    throw new CustomerLedgerDomainError(
      'OVER_ALLOCATION',
      `Total allocations (${allocatedMinor} minor) exceed receipt amount (${receiptAmountMinor} minor).`
    );
  }

  return {
    allocated_minor: allocatedMinor,
    unallocated_minor: receiptAmountMinor - allocatedMinor,
    normalized,
  };
}

function assertBalancedViaErpEngine(input: PostingJournalInput): JournalEntryRecord {
  return buildBalancedJournalEntry({
    id: input.id || `ar_${input.source_type.toLowerCase()}_${input.source_id}`,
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

export function buildArInvoiceJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  invoice_id: string;
  invoice_no: string;
  invoice_date: string;
  customer_id: string;
  customer_name: string;
  receivable_account_code: string;
  revenue_account_code: string;
  vat_account_code?: string;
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
    throw new CustomerLedgerDomainError(
      'UNBALANCED_INVOICE',
      `Invoice totals must satisfy subtotal (${subtotal}) + tax (${tax}) = total (${total}) > 0.`
    );
  }
  const lines: PostingLineInput[] = [
    {
      account_code: opts.receivable_account_code,
      debit_minor: total,
      credit_minor: 0,
      line_memo: `AR Invoice ${opts.invoice_no} · ${opts.customer_name}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    },
  ];
  if (subtotal > 0) {
    lines.push({
      account_code: opts.revenue_account_code,
      debit_minor: 0,
      credit_minor: subtotal,
      line_memo: `Credit revenue ${opts.invoice_no}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: opts.vat_account_code || '2100',
      debit_minor: 0,
      credit_minor: tax,
      line_memo: `Output VAT ${opts.invoice_no}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    });
  }

  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_arinv'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.invoice_date,
    source_type: 'AR_INVOICE',
    source_id: opts.invoice_id,
    memo: `Credit Invoice ${opts.invoice_no} (${opts.customer_name})`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildArReceiptJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  receipt_id: string;
  receipt_no: string;
  receipt_date: string;
  customer_id: string;
  customer_name: string;
  cash_account_code: string;
  receivable_account_code: string;
  amount_minor: number;
  payment_method: string;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = asIntMinor(opts.amount_minor);
  if (amt <= 0) {
    throw new CustomerLedgerDomainError('INVALID_RECEIPT_AMOUNT', 'Receipt amount_minor must be > 0.');
  }
  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_arrcpt'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.receipt_date,
    source_type: 'AR_RECEIPT',
    source_id: opts.receipt_id,
    memo: `Customer Receipt ${opts.receipt_no} (${opts.customer_name}, ${opts.payment_method})`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: opts.cash_account_code,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Receipt ${opts.receipt_no} via ${opts.payment_method}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
      {
        account_code: opts.receivable_account_code,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Settle AR · ${opts.customer_name}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
    ],
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildArCreditNoteJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  note_id: string;
  note_no: string;
  note_date: string;
  customer_id: string;
  customer_name: string;
  contra_revenue_account_code: string;
  receivable_account_code: string;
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
    throw new CustomerLedgerDomainError(
      'UNBALANCED_NOTE',
      `Credit note totals must satisfy subtotal (${subtotal}) + tax (${tax}) = total (${total}) > 0.`
    );
  }
  const lines: PostingLineInput[] = [];
  if (subtotal > 0) {
    lines.push({
      account_code: opts.contra_revenue_account_code,
      debit_minor: subtotal,
      credit_minor: 0,
      line_memo: `Credit Note ${opts.note_no}: ${opts.reason}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: opts.vat_account_code || '2100',
      debit_minor: tax,
      credit_minor: 0,
      line_memo: `VAT reversal ${opts.note_no}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    });
  }
  lines.push({
    account_code: opts.receivable_account_code,
    debit_minor: 0,
    credit_minor: total,
    line_memo: `Reduce AR · ${opts.customer_name}`.slice(0, 140),
    dimension_tag: `customer:${opts.customer_id}`,
  });

  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_arcn'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.note_date,
    source_type: 'CREDIT_NOTE',
    source_id: opts.note_id,
    memo: `AR Credit Note ${opts.note_no} (${opts.customer_name})`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildArDebitNoteJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  note_id: string;
  note_no: string;
  note_date: string;
  customer_id: string;
  customer_name: string;
  revenue_account_code: string;
  receivable_account_code: string;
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
    throw new CustomerLedgerDomainError(
      'UNBALANCED_NOTE',
      `Debit note totals must satisfy subtotal (${subtotal}) + tax (${tax}) = total (${total}) > 0.`
    );
  }
  const lines: PostingLineInput[] = [
    {
      account_code: opts.receivable_account_code,
      debit_minor: total,
      credit_minor: 0,
      line_memo: `Debit Note ${opts.note_no} · ${opts.customer_name}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    },
  ];
  if (subtotal > 0) {
    lines.push({
      account_code: opts.revenue_account_code,
      debit_minor: 0,
      credit_minor: subtotal,
      line_memo: `Debit Note charge: ${opts.reason}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: opts.vat_account_code || '2100',
      debit_minor: 0,
      credit_minor: tax,
      line_memo: `Output VAT ${opts.note_no}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    });
  }

  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_ardn'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.note_date,
    source_type: 'DEBIT_NOTE',
    source_id: opts.note_id,
    memo: `AR Debit Note ${opts.note_no} (${opts.customer_name})`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildArWriteOffJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  write_off_id: string;
  write_off_date: string;
  customer_id: string;
  customer_name: string;
  invoice_no: string;
  expense_or_allowance_account_code: string;
  receivable_account_code: string;
  amount_minor: number;
  reason: string;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = asIntMinor(opts.amount_minor);
  if (amt <= 0) {
    throw new CustomerLedgerDomainError(
      'INVALID_WRITE_OFF_AMOUNT',
      'Write-off amount_minor must be a positive integer.'
    );
  }
  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_arwo'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.write_off_date,
    source_type: 'AR_WRITE_OFF',
    source_id: opts.write_off_id,
    memo: `AR Write-Off ${opts.invoice_no} (${opts.customer_name}): ${opts.reason}`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: opts.expense_or_allowance_account_code,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Write-off ${opts.invoice_no}: ${opts.reason}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
      {
        account_code: opts.receivable_account_code,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Derecognize AR ${opts.invoice_no}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
    ],
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function classifyOverdueBucket(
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

export function computeArAgeingReport(opts: {
  customers: readonly ArCustomerRecord[];
  invoices: readonly ArInvoiceRecord[];
  asOfDate: string;
  currency?: ErpCurrencyCode;
}): ArAgeingReport {
  const byCustomer = new Map<string, ArAgeingCustomerRow>();
  for (const c of opts.customers) {
    byCustomer.set(c.id, {
      customer_id: c.id,
      customer_name: c.name,
      phone: c.phone,
      status: c.status,
      credit_limit_minor: asIntMinor(c.credit_limit_minor),
      open_invoice_count: 0,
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

  for (const inv of opts.invoices) {
    if (inv.status === 'VOID' || inv.status === 'PAID' || inv.status === 'WRITTEN_OFF') continue;
    const bal = asIntMinor(inv.balance_minor);
    if (bal <= 0) continue;

    let row = byCustomer.get(inv.customer_id);
    if (!row) {
      row = {
        customer_id: inv.customer_id,
        customer_name: inv.customer_name || inv.customer_id,
        phone: null,
        status: 'ACTIVE',
        credit_limit_minor: 0,
        open_invoice_count: 0,
        current_minor: 0,
        days_0_30_minor: 0,
        days_31_60_minor: 0,
        days_61_90_minor: 0,
        days_90_plus_minor: 0,
        total_outstanding_minor: 0,
        oldest_due_date: null,
        max_days_overdue: 0,
      };
      byCustomer.set(inv.customer_id, row);
    }

    const { bucket, daysOverdue } = classifyOverdueBucket(inv.due_date, opts.asOfDate);
    row.open_invoice_count += 1;
    row.total_outstanding_minor += bal;
    if (!row.oldest_due_date || inv.due_date < row.oldest_due_date) {
      row.oldest_due_date = inv.due_date;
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

  const rows = Array.from(byCustomer.values()).sort(
    (a, b) =>
      b.total_outstanding_minor - a.total_outstanding_minor ||
      a.customer_name.localeCompare(b.customer_name)
  );

  const totals = {
    customer_count: rows.filter((r) => r.total_outstanding_minor > 0).length,
    open_invoice_count: rows.reduce((s, r) => s + r.open_invoice_count, 0),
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
    customers: rows,
  };
}

export function buildCustomerStatement(opts: {
  customer: ArCustomerRecord;
  invoices: readonly ArInvoiceRecord[];
  receipts: readonly ArReceiptRecord[];
  allocations?: readonly ArReceiptAllocationRecord[];
  notes: readonly ArNoteRecord[];
  writeOffs: readonly ArWriteOffRecord[];
  fromDate: string;
  toDate: string;
  asOfDate: string;
  currency?: ErpCurrencyCode;
}): ArCustomerStatement {
  const allocByReceipt = new Map<string, number>();
  for (const a of opts.allocations || []) {
    allocByReceipt.set(a.receipt_id, (allocByReceipt.get(a.receipt_id) || 0) + asIntMinor(a.amount_minor));
  }

  type RawEvent = {
    date: string;
    sortOrder: number;
    doc_type: ArStatementLine['doc_type'];
    doc_id: string;
    reference: string;
    description: string;
    debit_minor: number;
    credit_minor: number;
  };

  const events: RawEvent[] = [];

  for (const inv of opts.invoices) {
    if (inv.customer_id !== opts.customer.id || inv.status === 'VOID') continue;
    events.push({
      date: inv.invoice_date,
      sortOrder: 1,
      doc_type: 'INVOICE',
      doc_id: inv.id,
      reference: inv.invoice_no,
      description: `Credit Invoice (Due ${inv.due_date})`,
      debit_minor: asIntMinor(inv.total_minor),
      credit_minor: 0,
    });
  }

  for (const rcpt of opts.receipts) {
    if (rcpt.customer_id !== opts.customer.id) continue;
    const allocTotal = allocByReceipt.get(rcpt.id);
    const allocSuffix =
      allocTotal && allocTotal > 0 ? ` · Alloc ${minorToKes(allocTotal).toFixed(2)}` : '';
    events.push({
      date: rcpt.receipt_date,
      sortOrder: 2,
      doc_type: 'RECEIPT',
      doc_id: rcpt.id,
      reference: rcpt.receipt_no,
      description: `Receipt (${rcpt.payment_method}${rcpt.payment_reference ? ` ${rcpt.payment_reference}` : ''})${allocSuffix}`,
      debit_minor: 0,
      credit_minor: asIntMinor(rcpt.amount_minor),
    });
  }

  for (const note of opts.notes) {
    if (note.customer_id !== opts.customer.id) continue;
    if (note.note_type === 'CREDIT_NOTE') {
      events.push({
        date: note.note_date,
        sortOrder: 3,
        doc_type: 'CREDIT_NOTE',
        doc_id: note.id,
        reference: note.note_no,
        description: `Credit Note: ${note.reason}`,
        debit_minor: 0,
        credit_minor: asIntMinor(note.total_minor),
      });
    } else {
      events.push({
        date: note.note_date,
        sortOrder: 3,
        doc_type: 'DEBIT_NOTE',
        doc_id: note.id,
        reference: note.note_no,
        description: `Debit Note: ${note.reason}`,
        debit_minor: asIntMinor(note.total_minor),
        credit_minor: 0,
      });
    }
  }

  for (const wo of opts.writeOffs) {
    if (wo.customer_id !== opts.customer.id || wo.approval_status !== 'APPROVED') continue;
    events.push({
      date: wo.write_off_date,
      sortOrder: 4,
      doc_type: 'WRITE_OFF',
      doc_id: wo.id,
      reference: wo.invoice_no || wo.invoice_id,
      description: `Approved Write-Off: ${wo.reason}`,
      debit_minor: 0,
      credit_minor: asIntMinor(wo.amount_minor),
    });
  }

  events.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.sortOrder - b.sortOrder ||
      a.reference.localeCompare(b.reference)
  );

  let openingBalanceMinor = 0;
  let running = 0;
  let totalDebitsMinor = 0;
  let totalCreditsMinor = 0;
  const lines: ArStatementLine[] = [];

  for (const ev of events) {
    if (ev.date < opts.fromDate) {
      openingBalanceMinor += ev.debit_minor - ev.credit_minor;
      running = openingBalanceMinor;
      continue;
    }
    if (ev.date > opts.toDate) continue;

    running += ev.debit_minor - ev.credit_minor;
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

  const ageingReport = computeArAgeingReport({
    customers: [opts.customer],
    invoices: opts.invoices.filter((i) => i.customer_id === opts.customer.id),
    asOfDate: opts.asOfDate,
    currency: opts.currency,
  });

  return {
    customer: opts.customer,
    from_date: opts.fromDate,
    to_date: opts.toDate,
    as_of_date: opts.asOfDate,
    currency: opts.currency || 'KES',
    opening_balance_minor: openingBalanceMinor,
    total_debits_minor: totalDebitsMinor,
    total_credits_minor: totalCreditsMinor,
    closing_balance_minor: running,
    lines,
    ageing: ageingReport.customers[0],
  };
}

export function buildDefaultDunningRules(
  businessId: string,
  nowIso = '2026-12-06T00:00:00Z'
): ArDunningRuleRow[] {
  return [
    {
      id: `dun_s1_${businessId}`,
      business_id: businessId,
      stage_code: 'STAGE_1_SOFT',
      days_overdue_min: 1,
      days_overdue_max: 30,
      channel: 'both',
      template_text:
        'Hello {{customer_name}}, friendly reminder from {{business_name}}: Invoice {{invoice_no}} (KES {{balance_kes}}) was due on {{due_date}} ({{days_overdue}}d overdue). Kindly settle via Till/Paybill.',
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable dunning stage 1 policy (1-30 days overdue)',
      updated_at: nowIso,
    },
    {
      id: `dun_s2_${businessId}`,
      business_id: businessId,
      stage_code: 'STAGE_2_FIRM',
      days_overdue_min: 31,
      days_overdue_max: 60,
      channel: 'both',
      template_text:
        'Dear {{customer_name}}, your overdue balance on Invoice {{invoice_no}} with {{business_name}} is KES {{balance_kes}} ({{days_overdue}} days past due {{due_date}}). Please remit payment urgently to keep credit active.',
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable dunning stage 2 policy (31-60 days overdue)',
      updated_at: nowIso,
    },
    {
      id: `dun_s3_${businessId}`,
      business_id: businessId,
      stage_code: 'STAGE_3_FINAL',
      days_overdue_min: 61,
      days_overdue_max: null,
      channel: 'both',
      template_text:
        'FINAL NOTICE from {{business_name}} to {{customer_name}}: Invoice {{invoice_no}} of KES {{balance_kes}} is {{days_overdue}} days overdue (due {{due_date}}). Credit facility is subject to hold pending settlement.',
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable dunning stage 3 policy (61+ days overdue)',
      updated_at: nowIso,
    },
  ];
}

export function resolveEffectiveDunningRule(
  rules: readonly ArDunningRuleRow[],
  daysOverdue: number,
  asOfDate: string
): ArDunningRuleRow | null {
  const days = Math.max(0, Math.trunc(daysOverdue));
  const eligible = rules
    .filter((r) => {
      if (!r.active || Number(r.active) === 0) return false;
      if (r.effective_from && asOfDate < r.effective_from) return false;
      if (r.effective_to && asOfDate > r.effective_to) return false;
      if (days < Number(r.days_overdue_min || 0)) return false;
      if (r.days_overdue_max !== null && r.days_overdue_max !== undefined && days > Number(r.days_overdue_max)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => Number(b.days_overdue_min) - Number(a.days_overdue_min));
  return eligible[0] ?? null;
}

export function normalizeKenyaPhoneForWhatsApp(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('254') && digits.length >= 12) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `254${digits.slice(1)}`;
  if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    return `254${digits}`;
  }
  return digits;
}

export function buildDunningMessageAndLink(opts: {
  customerName: string;
  phone: string;
  invoiceNo: string;
  balanceMinor: number;
  dueDate: string;
  daysOverdue: number;
  businessName: string;
  templateText: string;
}): {
  message_text: string;
  whatsapp_link: string | null;
  normalized_phone: string;
} {
  const balKes = minorToKes(asIntMinor(opts.balanceMinor)).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const message = String(opts.templateText || '')
    .replace(/\{\{customer_name\}\}/g, opts.customerName)
    .replace(/\{\{business_name\}\}/g, opts.businessName)
    .replace(/\{\{invoice_no\}\}/g, opts.invoiceNo)
    .replace(/\{\{balance_kes\}\}/g, balKes)
    .replace(/\{\{due_date\}\}/g, opts.dueDate)
    .replace(/\{\{days_overdue\}\}/g, String(Math.max(0, Math.trunc(opts.daysOverdue))))
    .trim()
    .slice(0, 600);

  const normalizedPhone = normalizeKenyaPhoneForWhatsApp(opts.phone);
  const whatsappLink = normalizedPhone
    ? `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`
    : null;

  return {
    message_text: message,
    whatsapp_link: whatsappLink,
    normalized_phone: normalizedPhone || String(opts.phone || '').trim(),
  };
}
