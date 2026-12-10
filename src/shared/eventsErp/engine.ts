import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  computeLineTaxMinor,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  BudgetVarianceLineRow,
  CategoryVelocityRow,
  ErpEventRecord,
  EventBudgetLineRecord,
  EventBudgetVarianceSummary,
  EventExpenseRecord,
  EventExpenseStage,
  EventPaymentMethod,
  EventPolicyRuleKey,
  EventPolicyRuleRecord,
  EventProfitabilityRow,
  EventPromoCampaignRecord,
  EventQrTicketRecord,
  EventRefundRecord,
  EventSalesVelocitySummary,
  EventSponsorRecord,
  EventTicketCategoryRecord,
  EventTicketOrderRecord,
  EventVendorRecord,
  EventsPlannerReportsBundle,
  OfflineCheckInResult,
  OfflineCheckInScanItem,
  SponsorshipReturnRow,
  TicketVelocityDayPoint,
} from './types.ts';

export class EventsErpDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'EventsErpDomainError';
    this.code = code;
    this.status = status;
  }
}

export function minorToKesDisplay(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function paymentMethodAccountCode(method?: EventPaymentMethod | null): string {
  if (method === 'cash') return '1010';
  if (method === 'bank') return '1030';
  if (method === 'credit') return '1100';
  return '1020';
}

function toPostingJournalInput(
  entry: JournalEntryRecord,
  sourceTypeOverride?: ErpJournalSourceType
): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id,
    entry_date: entry.entry_date,
    source_type: sourceTypeOverride || entry.source_type,
    source_id: entry.source_id || entry.id,
    memo: entry.memo,
    currency: entry.currency,
    fx_rate: entry.fx_rate,
    created_by: entry.created_by,
    lines: (entry.lines || []).map((l) => ({
      account_code: l.account_code,
      debit_minor: Math.round(l.debit_kes * 100),
      credit_minor: Math.round(l.credit_kes * 100),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  };
}

/**
 * Resolves effective-dated policy rules from the database (never hardcoded constants).
 */
export function resolveEffectiveEventPolicy(
  rules: readonly EventPolicyRuleRecord[],
  opts: {
    branch_id: string;
    rule_key: EventPolicyRuleKey;
    as_of_date: string;
  }
): EventPolicyRuleRecord | null {
  const dateKey = String(opts.as_of_date || '').slice(0, 10);
  const candidates = rules.filter((r) => {
    if (r.rule_key !== opts.rule_key) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== 'main' && r.branch_id !== '*') {
      return false;
    }
    if (r.effective_from && r.effective_from.slice(0, 10) > dateKey) return false;
    if (r.effective_to && r.effective_to.slice(0, 10) < dateKey) return false;
    return true;
  });

  candidates.sort((a, b) => {
    const scoreA = a.branch_id === opts.branch_id ? 2 : a.branch_id === 'main' ? 1 : 0;
    const scoreB = b.branch_id === opts.branch_id ? 2 : b.branch_id === 'main' ? 1 : 0;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0] ?? null;
}

export function evaluateTicketSaleWindow(
  category: Pick<
    EventTicketCategoryRecord,
    'active' | 'capacity' | 'sold_count' | 'sale_window_start' | 'sale_window_end'
  >,
  opts: { qty: number; nowIso: string }
): {
  allowed: boolean;
  window_status: 'UPCOMING' | 'OPEN' | 'CLOSED' | 'INACTIVE';
  remaining: number;
  reason?: string;
} {
  const remaining = Math.max(
    0,
    Math.trunc(category.capacity) - Math.trunc(category.sold_count)
  );
  if (!category.active) {
    return {
      allowed: false,
      window_status: 'INACTIVE',
      remaining,
      reason: 'Ticket category is inactive.',
    };
  }
  const nowKey = opts.nowIso.slice(0, 19);
  const startKey = String(category.sale_window_start || '').slice(0, 19);
  const endKey = String(category.sale_window_end || '').slice(0, 19);
  if (startKey && nowKey < startKey) {
    return {
      allowed: false,
      window_status: 'UPCOMING',
      remaining,
      reason: `Sale window opens at ${category.sale_window_start}.`,
    };
  }
  if (endKey && nowKey > endKey) {
    return {
      allowed: false,
      window_status: 'CLOSED',
      remaining,
      reason: `Sale window closed at ${category.sale_window_end}.`,
    };
  }
  if (opts.qty <= 0 || !Number.isInteger(opts.qty)) {
    return {
      allowed: false,
      window_status: 'OPEN',
      remaining,
      reason: 'Quantity must be a positive integer.',
    };
  }
  if (category.capacity > 0 && opts.qty > remaining) {
    return {
      allowed: false,
      window_status: 'OPEN',
      remaining,
      reason: `Only ${remaining} ticket(s) remaining in this category.`,
    };
  }
  return { allowed: true, window_status: 'OPEN', remaining };
}

export function computeTicketOrderPricingMinor(opts: {
  qty: number;
  unit_price_minor: number;
  discount_bps?: number;
  tax_ty_cd: string;
  tax_inclusive: boolean;
  tax_rules: readonly TaxRateRuleRow[];
  as_of_date: string;
}): {
  gross_before_discount_minor: number;
  discount_minor: number;
  net_minor: number;
  tax_minor: number;
  total_minor: number;
  rate_bps: number;
} {
  const qty = Math.max(1, Math.trunc(opts.qty));
  const unitPrice = Math.max(0, Math.trunc(opts.unit_price_minor));
  const grossBeforeDiscount = qty * unitPrice;
  const discBps = Math.max(0, Math.min(10_000, Math.trunc(opts.discount_bps || 0)));
  const discountMinor = Math.round((grossBeforeDiscount * discBps) / 10_000);
  const afterDiscountMinor = Math.max(0, grossBeforeDiscount - discountMinor);

  if (afterDiscountMinor === 0) {
    return {
      gross_before_discount_minor: grossBeforeDiscount,
      discount_minor: discountMinor,
      net_minor: 0,
      tax_minor: 0,
      total_minor: 0,
      rate_bps: 0,
    };
  }

  const rule = resolveEffectiveTaxRule([...opts.tax_rules], opts.tax_ty_cd, opts.as_of_date);
  if (!rule) {
    throw new EventsErpDomainError(
      'MISSING_TAX_RULE',
      `No effective tax_rate_rules row found for tax code '${opts.tax_ty_cd}' on ${opts.as_of_date}.`,
      400
    );
  }

  const split = computeLineTaxMinor({
    qty: 1,
    unitPriceMinor: afterDiscountMinor,
    rateBps: rule.rate_bps,
    taxInclusive: opts.tax_inclusive,
  });

  return {
    gross_before_discount_minor: grossBeforeDiscount,
    discount_minor: discountMinor,
    net_minor: split.taxableMinor,
    tax_minor: split.taxMinor,
    total_minor: split.totalMinor,
    rate_bps: rule.rate_bps,
  };
}

// =============================================================================
// QR TICKET PAYLOAD & OFFLINE CHECK-IN ENGINE
// =============================================================================

export function buildQrTicketPayload(ticket: {
  event_id: string;
  ticket_code: string;
  qr_token: string;
}): string {
  return `MAZE_EVT|v1|${ticket.event_id}|${ticket.ticket_code}|${ticket.qr_token}`;
}

export function parseQrScanInput(rawInput: string): {
  event_id: string | null;
  ticket_code: string | null;
  qr_token: string | null;
  raw_clean: string;
} {
  const clean = String(rawInput || '').trim();
  if (!clean) {
    return { event_id: null, ticket_code: null, qr_token: null, raw_clean: '' };
  }
  if (clean.startsWith('MAZE_EVT|v1|')) {
    const parts = clean.split('|');
    return {
      event_id: parts[2] || null,
      ticket_code: parts[3] || null,
      qr_token: parts[4] || null,
      raw_clean: clean,
    };
  }
  return {
    event_id: null,
    ticket_code: clean.toUpperCase(),
    qr_token: clean,
    raw_clean: clean,
  };
}

/**
 * Pure deterministic QR gate check-in validator used both offline (local cache) and
 * on Worker batch sync replay.
 */
export function evaluateOfflineQrCheckIns(
  tickets: readonly EventQrTicketRecord[],
  scans: readonly OfflineCheckInScanItem[]
): {
  updated_tickets: EventQrTicketRecord[];
  results: OfflineCheckInResult[];
} {
  const working = tickets.map((t) => ({ ...t }));
  const byToken = new Map<string, number>();
  const byCode = new Map<string, number>();
  working.forEach((t, idx) => {
    byToken.set(t.qr_token.trim().toLowerCase(), idx);
    byCode.set(t.ticket_code.trim().toUpperCase(), idx);
  });

  const results: OfflineCheckInResult[] = [];
  const seenScanKeys = new Set<string>();

  for (const scan of scans) {
    if (seenScanKeys.has(scan.idempotency_key)) continue;
    seenScanKeys.add(scan.idempotency_key);

    const parsed = parseQrScanInput(scan.scan_input);
    let idx: number | undefined;

    if (parsed.qr_token) {
      idx = byToken.get(parsed.qr_token.trim().toLowerCase());
    }
    if (idx === undefined && parsed.ticket_code) {
      idx = byCode.get(parsed.ticket_code.trim().toUpperCase());
    }

    if (idx === undefined) {
      results.push({
        idempotency_key: scan.idempotency_key,
        ticket_id: null,
        ticket_code: parsed.ticket_code,
        holder_name: null,
        category_id: null,
        outcome: 'NOT_FOUND',
        message: 'Ticket code or QR token not found for this event.',
        checked_in_at: null,
      });
      continue;
    }

    const ticket = working[idx];
    if (ticket.event_id !== scan.event_id) {
      results.push({
        idempotency_key: scan.idempotency_key,
        ticket_id: ticket.id,
        ticket_code: ticket.ticket_code,
        holder_name: ticket.holder_name,
        category_id: ticket.category_id,
        outcome: 'NOT_FOUND',
        message: 'QR pass belongs to a different event.',
        checked_in_at: null,
      });
      continue;
    }

    if (ticket.status === 'REFUNDED') {
      results.push({
        idempotency_key: scan.idempotency_key,
        ticket_id: ticket.id,
        ticket_code: ticket.ticket_code,
        holder_name: ticket.holder_name,
        category_id: ticket.category_id,
        outcome: 'REFUNDED',
        message: `Ticket ${ticket.ticket_code} was refunded and cannot enter.`,
        checked_in_at: null,
      });
      continue;
    }

    if (ticket.status === 'CANCELLED') {
      results.push({
        idempotency_key: scan.idempotency_key,
        ticket_id: ticket.id,
        ticket_code: ticket.ticket_code,
        holder_name: ticket.holder_name,
        category_id: ticket.category_id,
        outcome: 'CANCELLED',
        message: `Ticket ${ticket.ticket_code} is cancelled.`,
        checked_in_at: null,
      });
      continue;
    }

    if (ticket.status === 'CHECKED_IN') {
      if (ticket.checkin_idempotency_key === scan.idempotency_key) {
        results.push({
          idempotency_key: scan.idempotency_key,
          ticket_id: ticket.id,
          ticket_code: ticket.ticket_code,
          holder_name: ticket.holder_name,
          category_id: ticket.category_id,
          outcome: 'CHECKED_IN',
          message: `Ticket ${ticket.ticket_code} checked in (idempotent replay).`,
          checked_in_at: ticket.checked_in_at || scan.scanned_at,
        });
      } else {
        results.push({
          idempotency_key: scan.idempotency_key,
          ticket_id: ticket.id,
          ticket_code: ticket.ticket_code,
          holder_name: ticket.holder_name,
          category_id: ticket.category_id,
          outcome: 'ALREADY_CHECKED_IN',
          message: `Duplicate scan: ${ticket.ticket_code} already entered at ${ticket.checked_in_at || 'earlier'}.`,
          checked_in_at: ticket.checked_in_at || null,
        });
      }
      continue;
    }

    ticket.status = 'CHECKED_IN';
    ticket.checked_in_at = scan.scanned_at;
    ticket.checked_in_by = scan.operator_name || scan.device_id;
    ticket.checkin_device_id = scan.device_id;
    ticket.checkin_idempotency_key = scan.idempotency_key;
    ticket.updated_at = scan.scanned_at;

    results.push({
      idempotency_key: scan.idempotency_key,
      ticket_id: ticket.id,
      ticket_code: ticket.ticket_code,
      holder_name: ticket.holder_name,
      category_id: ticket.category_id,
      outcome: 'CHECKED_IN',
      message: `${ticket.holder_name} (${ticket.ticket_code}) checked in cleanly.`,
      checked_in_at: scan.scanned_at,
    });
  }

  return { updated_tickets: working, results };
}

// =============================================================================
// BALANCED JOURNAL BUILDERS (via src/shared/erpAccounting.ts)
// =============================================================================

export function buildTicketOrderDeferredJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  order_id: string;
  order_no: string;
  event_id: string;
  event_title: string;
  entry_date: string;
  payment_method: EventPaymentMethod;
  defer_account_code: string;
  net_minor: number;
  tax_minor: number;
  total_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  if (opts.total_minor <= 0) return null;
  const drAcct = paymentMethodAccountCode(opts.payment_method);
  const lines = [
    {
      account_code: drAcct,
      debit_kes: minorToKesDisplay(opts.total_minor),
      credit_kes: 0,
      line_memo: `Ticket receipt ${opts.order_no}: ${opts.event_title}`.slice(0, 140),
      dimension_tag: `event:${opts.event_id}`,
    },
    {
      account_code: opts.defer_account_code || '2300',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(opts.net_minor),
      line_memo: `Deferred ticket revenue (${opts.order_no})`.slice(0, 140),
      dimension_tag: `event:${opts.event_id}`,
    },
  ];
  if (opts.tax_minor > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(opts.tax_minor),
      line_memo: `Output VAT on ticket order ${opts.order_no}`.slice(0, 140),
      dimension_tag: `event:${opts.event_id}`,
    });
  }

  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'DEFERRED_REVENUE',
    source_id: opts.order_id,
    memo: `Deferred ticket sale ${opts.order_no} (${opts.event_title})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(balanced, 'DEFERRED_REVENUE');
}

export function buildTicketRefundJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  refund_id: string;
  order_no: string;
  event_id: string;
  event_title: string;
  refund_date: string;
  payment_method: EventPaymentMethod;
  was_deferred: boolean;
  defer_account_code: string;
  net_reversed_minor: number;
  tax_reversed_minor: number;
  fee_retained_minor: number;
  refund_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  const totalDebit = opts.net_reversed_minor + opts.tax_reversed_minor;
  const totalCredit = opts.refund_minor + opts.fee_retained_minor;
  if (totalDebit <= 0 || totalCredit <= 0) return null;
  if (totalDebit !== totalCredit) {
    throw new EventsErpDomainError(
      'UNBALANCED_REFUND',
      `Refund journal imbalance: debit=${totalDebit} vs credit=${totalCredit}.`,
      400
    );
  }

  const revOrDeferAcct = opts.was_deferred ? opts.defer_account_code || '2300' : '4030';
  const lines = [
    {
      account_code: revOrDeferAcct,
      debit_kes: minorToKesDisplay(opts.net_reversed_minor),
      credit_kes: 0,
      line_memo: opts.was_deferred
        ? `Reverse deferred ticket liability ${opts.order_no}`
        : `Ticket refund / sales return ${opts.order_no}`,
      dimension_tag: `event:${opts.event_id}`,
    },
  ];
  if (opts.tax_reversed_minor > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: minorToKesDisplay(opts.tax_reversed_minor),
      credit_kes: 0,
      line_memo: `Reverse Output VAT on refund ${opts.order_no}`,
      dimension_tag: `event:${opts.event_id}`,
    });
  }
  lines.push({
    account_code: paymentMethodAccountCode(opts.payment_method),
    debit_kes: 0,
    credit_kes: minorToKesDisplay(opts.refund_minor),
    line_memo: `Ticket refund payout ${opts.order_no}`,
    dimension_tag: `event:${opts.event_id}`,
  });
  if (opts.fee_retained_minor > 0) {
    lines.push({
      account_code: '4020',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(opts.fee_retained_minor),
      line_memo: `Retained cancellation fee ${opts.order_no}`,
      dimension_tag: `event:${opts.event_id}`,
    });
  }

  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.refund_date,
    source_type: 'CREDIT_NOTE',
    source_id: opts.refund_id,
    memo: `Ticket refund ${opts.order_no} (${opts.event_title})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(balanced, 'CREDIT_NOTE');
}

export function buildSponsorPledgeJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  sponsor_id: string;
  sponsor_name: string;
  event_id: string;
  event_title: string;
  entry_date: string;
  pledged_minor: number;
  defer_revenue: boolean;
  defer_account_code: string;
  created_by: string;
}): PostingJournalInput | null {
  if (opts.pledged_minor <= 0) return null;
  const crAcct = opts.defer_revenue ? opts.defer_account_code || '2300' : '4026';
  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: opts.defer_revenue ? 'DEFERRED_REVENUE' : 'AR_INVOICE',
    source_id: opts.sponsor_id,
    memo: `Event sponsorship pledge: ${opts.sponsor_name} (${opts.event_title})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '1100',
        debit_kes: minorToKesDisplay(opts.pledged_minor),
        credit_kes: 0,
        line_memo: `Sponsor receivable: ${opts.sponsor_name}`,
        dimension_tag: `event:${opts.event_id}`,
      },
      {
        account_code: crAcct,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(opts.pledged_minor),
        line_memo: opts.defer_revenue
          ? `Deferred sponsorship (${opts.sponsor_name})`
          : `Sponsorship revenue (${opts.sponsor_name})`,
        dimension_tag: `event:${opts.event_id}`,
      },
    ],
  });
  return toPostingJournalInput(balanced, opts.defer_revenue ? 'DEFERRED_REVENUE' : 'AR_INVOICE');
}

export function buildSponsorCollectionJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  sponsor_id: string;
  sponsor_name: string;
  event_id: string;
  event_title: string;
  entry_date: string;
  amount_minor: number;
  payment_method: EventPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  if (opts.amount_minor <= 0) return null;
  const cashAcct = paymentMethodAccountCode(opts.payment_method);
  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AR_RECEIPT',
    source_id: opts.sponsor_id,
    memo: `Sponsor payment received: ${opts.sponsor_name} (${opts.event_title})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: cashAcct,
        debit_kes: minorToKesDisplay(opts.amount_minor),
        credit_kes: 0,
        line_memo: `Sponsor funds received: ${opts.sponsor_name}`,
        dimension_tag: `event:${opts.event_id}`,
      },
      {
        account_code: '1100',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(opts.amount_minor),
        line_memo: `Clear sponsor receivable: ${opts.sponsor_name}`,
        dimension_tag: `event:${opts.event_id}`,
      },
    ],
  });
  return toPostingJournalInput(balanced, 'AR_RECEIPT');
}

export function buildVendorContractBillJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  vendor_id: string;
  vendor_name: string;
  service_category: string;
  event_id: string;
  event_title: string;
  entry_date: string;
  contracted_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  if (opts.contracted_minor <= 0) return null;
  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AP_BILL',
    source_id: opts.vendor_id,
    memo: `Event vendor contract: ${opts.vendor_name} (${opts.service_category})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '5225',
        debit_kes: minorToKesDisplay(opts.contracted_minor),
        credit_kes: 0,
        line_memo: `Production vendor ${opts.vendor_name} (${opts.service_category})`,
        dimension_tag: `event:${opts.event_id}`,
      },
      {
        account_code: '2010',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(opts.contracted_minor),
        line_memo: `Vendor payable: ${opts.vendor_name} (${opts.event_title})`,
        dimension_tag: `event:${opts.event_id}`,
      },
    ],
  });
  return toPostingJournalInput(balanced, 'AP_BILL');
}

export function buildVendorSettlementJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  vendor_id: string;
  vendor_name: string;
  event_id: string;
  entry_date: string;
  amount_minor: number;
  payment_method: EventPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  if (opts.amount_minor <= 0) return null;
  const payAcct = paymentMethodAccountCode(opts.payment_method);
  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AP_PAYMENT',
    source_id: opts.vendor_id,
    memo: `Pay event vendor ${opts.vendor_name}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '2010',
        debit_kes: minorToKesDisplay(opts.amount_minor),
        credit_kes: 0,
        line_memo: `Clear payable to ${opts.vendor_name}`,
        dimension_tag: `event:${opts.event_id}`,
      },
      {
        account_code: payAcct,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(opts.amount_minor),
        line_memo: `Vendor payout (${opts.payment_method})`,
        dimension_tag: `event:${opts.event_id}`,
      },
    ],
  });
  return toPostingJournalInput(balanced, 'AP_PAYMENT');
}

export function buildEventExpenseJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  expense_id: string;
  event_id: string;
  event_title: string;
  category: string;
  description: string;
  expense_date: string;
  net_minor: number;
  input_vat_minor: number;
  total_minor: number;
  payment_method: EventPaymentMethod;
  expense_stage?: EventExpenseStage;
  is_unprecedented?: boolean;
  created_by: string;
}): PostingJournalInput | null {
  if (opts.total_minor <= 0) return null;
  const crAcct =
    opts.payment_method === 'credit'
      ? '2010'
      : paymentMethodAccountCode(opts.payment_method);
  const stageTag =
    opts.expense_stage === 'POST_EVENT'
      ? ' [Post-Event]'
      : opts.expense_stage === 'DURING_EVENT'
        ? ' [During Event]'
        : '';
  const unprecTag = opts.is_unprecedented ? ' [Unprecedented]' : '';
  const lines = [
    {
      account_code: '5225',
      debit_kes: minorToKesDisplay(opts.net_minor),
      credit_kes: 0,
      line_memo: `${opts.category}: ${opts.description}${stageTag}${unprecTag}`.slice(0, 140),
      dimension_tag: `event:${opts.event_id}`,
    },
  ];
  if (opts.input_vat_minor > 0) {
    lines.push({
      account_code: '1350',
      debit_kes: minorToKesDisplay(opts.input_vat_minor),
      credit_kes: 0,
      line_memo: `Input VAT on ${opts.description}`.slice(0, 140),
      dimension_tag: `event:${opts.event_id}`,
    });
  }
  lines.push({
    account_code: crAcct,
    debit_kes: 0,
    credit_kes: minorToKesDisplay(opts.total_minor),
    line_memo: `Expense settlement (${opts.event_title})${stageTag}`.slice(0, 140),
    dimension_tag: `event:${opts.event_id}`,
  });

  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.expense_date,
    source_type: 'EXPENSE',
    source_id: opts.expense_id,
    memo: `Event expense (${opts.category}${stageTag}${unprecTag}): ${opts.description}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(balanced, 'EXPENSE');
}

export function buildEventExpenseSettlementJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  expense_id: string;
  event_id: string;
  event_title: string;
  description: string;
  entry_date: string;
  amount_minor: number;
  payment_method: EventPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  if (opts.amount_minor <= 0) return null;
  const payAcct = paymentMethodAccountCode(
    opts.payment_method === 'credit' ? 'mpesa' : opts.payment_method
  );
  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AP_PAYMENT',
    source_id: opts.expense_id,
    memo: `Settle event expense AP: ${opts.description} (${opts.event_title})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '2010',
        debit_kes: minorToKesDisplay(opts.amount_minor),
        credit_kes: 0,
        line_memo: `Clear AP for ${opts.description}`.slice(0, 140),
        dimension_tag: `event:${opts.event_id}`,
      },
      {
        account_code: payAcct,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(opts.amount_minor),
        line_memo: `Paid via ${opts.payment_method}`.slice(0, 140),
        dimension_tag: `event:${opts.event_id}`,
      },
    ],
  });
  return toPostingJournalInput(balanced, 'AP_PAYMENT');
}

export function buildPromoCampaignSpendJournal(opts: {
  journal_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  campaign_id: string;
  campaign_name: string;
  event_id: string;
  entry_date: string;
  spend_minor: number;
  payment_method: EventPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  if (opts.spend_minor <= 0) return null;
  const crAcct =
    opts.payment_method === 'credit'
      ? '2010'
      : paymentMethodAccountCode(opts.payment_method);
  const balanced = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'EXPENSE',
    source_id: opts.campaign_id,
    memo: `Event promotion spend: ${opts.campaign_name}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '5230',
        debit_kes: minorToKesDisplay(opts.spend_minor),
        credit_kes: 0,
        line_memo: `Promo campaign: ${opts.campaign_name}`,
        dimension_tag: `event:${opts.event_id}`,
      },
      {
        account_code: crAcct,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(opts.spend_minor),
        line_memo: `Promo spend settlement`,
        dimension_tag: `event:${opts.event_id}`,
      },
    ],
  });
  return toPostingJournalInput(balanced, 'EXPENSE');
}

// =============================================================================
// ANALYTICS & REPORTING ENGINE (runs purely in src/shared or client)
// =============================================================================

export function computeEventReports(opts: {
  events: readonly ErpEventRecord[];
  categories: readonly EventTicketCategoryRecord[];
  orders: readonly EventTicketOrderRecord[];
  tickets: readonly EventQrTicketRecord[];
  sponsors: readonly EventSponsorRecord[];
  vendors: readonly EventVendorRecord[];
  budget_lines: readonly EventBudgetLineRecord[];
  expenses: readonly EventExpenseRecord[];
  refunds: readonly EventRefundRecord[];
  campaigns: readonly EventPromoCampaignRecord[];
  nowIso?: string;
}): EventsPlannerReportsBundle {
  const nowIso = opts.nowIso || new Date().toISOString();
  const eventMap = new Map(opts.events.map((e) => [e.id, e]));

  const profitability: EventProfitabilityRow[] = [];
  const salesVelocity: EventSalesVelocitySummary[] = [];
  const sponsorshipReturn: SponsorshipReturnRow[] = [];
  const budgetVariance: EventBudgetVarianceSummary[] = [];

  let totalDeferredMinor = 0;
  let totalRecognizedMinor = 0;
  let totalSponsorCollectedMinor = 0;
  let totalExpensesMinor = 0;
  let totalNetProfitMinor = 0;
  let totalTicketsSold = 0;
  const totalTicketsCheckedIn = opts.tickets.filter((t) => t.status === 'CHECKED_IN').length;

  const campaignById = new Map(opts.campaigns.map((c) => [c.id, c]));

  for (const evt of opts.events) {
    const evtOrders = opts.orders.filter((o) => o.event_id === evt.id);
    const evtRefunds = opts.refunds.filter((r) => r.event_id === evt.id);
    const evtSponsors = opts.sponsors.filter(
      (s) => s.event_id === evt.id && s.payment_status !== 'CANCELLED'
    );
    const evtVendors = opts.vendors.filter((v) => v.event_id === evt.id);
    const evtBudgetLines = opts.budget_lines.filter((b) => b.event_id === evt.id);
    const evtExpenses = opts.expenses.filter(
      (x) => x.event_id === evt.id && x.status !== 'VOID'
    );
    const evtCampaigns = opts.campaigns.filter((c) => c.event_id === evt.id);
    const evtCats = opts.categories.filter((c) => c.event_id === evt.id);

    let deferredTicketMinor = 0;
    let recognizedTicketMinor = 0;
    let soldQty = 0;
    for (const o of evtOrders) {
      const remainingQty = Math.max(0, o.qty - o.refunded_qty);
      soldQty += remainingQty;
      const ratio = o.qty > 0 ? remainingQty / o.qty : 0;
      const remainingNetMinor = Math.round(o.net_minor * ratio);
      if (o.deferred_status === 'RECOGNIZED') {
        recognizedTicketMinor += remainingNetMinor;
      } else if (o.deferred_status === 'DEFERRED') {
        deferredTicketMinor += remainingNetMinor;
      }
    }

    const refundedQty = evtRefunds.reduce((s, r) => s + r.qty_refunded, 0);
    const refundsNetMinor = evtRefunds.reduce((s, r) => s + r.net_reversed_minor, 0);

    const sponsorPledgedMinor = evtSponsors.reduce((s, sp) => s + sp.pledged_minor, 0);
    const sponsorCollectedMinor = evtSponsors.reduce((s, sp) => s + sp.collected_minor, 0);
    const sponsorRecognizedMinor = evt.revenue_recognized ? sponsorPledgedMinor : 0;

    const expensesNetMinor = evtExpenses.reduce((s, x) => s + x.net_minor, 0);
    const isDuringOrPostExpense = (x: EventExpenseRecord) =>
      x.expense_stage === 'POST_EVENT' ||
      x.expense_stage === 'DURING_EVENT' ||
      (!x.expense_stage && x.expense_date > evt.event_date);
    const postEventExpensesNetMinor = evtExpenses
      .filter(isDuringOrPostExpense)
      .reduce((s, x) => s + x.net_minor, 0);
    const unprecedentedExpensesNetMinor = evtExpenses
      .filter((x) => Boolean(x.is_unprecedented))
      .reduce((s, x) => s + x.net_minor, 0);
    // Avoid double counting vendor bills already booked into expenses; include unpaid/unexpensed vendor contracts separately
    const vendorContractedMinor = evtVendors.reduce((s, v) => s + v.contracted_minor, 0);
    const vendorExpensedMinor = evtExpenses
      .filter((x) => Boolean(x.vendor_id))
      .reduce((s, x) => s + x.net_minor, 0);
    const additionalVendorCostMinor = Math.max(0, vendorContractedMinor - vendorExpensedMinor);

    const promoSpendMinor = evtCampaigns.reduce(
      (s, c) => s + c.spend_minor + (c.boost_status === 'FEATURED' ? c.boost_fee_minor : 0),
      0
    );

    const totalCostMinor = expensesNetMinor + additionalVendorCostMinor + promoSpendMinor;
    const totalRecognizedRevMinor = recognizedTicketMinor + sponsorRecognizedMinor;
    const projectedAllRevMinor =
      recognizedTicketMinor + deferredTicketMinor + sponsorPledgedMinor;
    // Net profit uses recognized revenue if event recognized, or projected earned vs costs if still pre-event
    const baseRevenueForProfit = evt.revenue_recognized
      ? totalRecognizedRevMinor
      : projectedAllRevMinor;
    const netProfitMinor = baseRevenueForProfit - totalCostMinor;
    const marginBps =
      baseRevenueForProfit > 0 ? Math.round((netProfitMinor * 10_000) / baseRevenueForProfit) : 0;

    profitability.push({
      event_id: evt.id,
      event_code: evt.event_code,
      title: evt.title,
      event_date: evt.event_date,
      status: evt.status,
      revenue_recognized: Boolean(evt.revenue_recognized),
      tickets_sold: soldQty,
      tickets_refunded: refundedQty,
      deferred_ticket_revenue_minor: deferredTicketMinor,
      recognized_ticket_revenue_minor: recognizedTicketMinor,
      gross_ticket_net_minor: deferredTicketMinor + recognizedTicketMinor,
      refunds_net_minor: refundsNetMinor,
      sponsor_pledged_minor: sponsorPledgedMinor,
      sponsor_collected_minor: sponsorCollectedMinor,
      sponsor_recognized_minor: sponsorRecognizedMinor,
      expenses_net_minor: expensesNetMinor,
      post_event_expenses_minor: postEventExpensesNetMinor,
      unprecedented_expenses_minor: unprecedentedExpensesNetMinor,
      vendor_unpaid_committed_minor: additionalVendorCostMinor,
      promo_spend_minor: promoSpendMinor,
      total_cost_minor: totalCostMinor,
      net_profit_minor: netProfitMinor,
      margin_bps: marginBps,
    });

    totalDeferredMinor += deferredTicketMinor;
    totalRecognizedMinor += recognizedTicketMinor + sponsorRecognizedMinor;
    totalSponsorCollectedMinor += sponsorCollectedMinor;
    totalExpensesMinor += totalCostMinor;
    totalNetProfitMinor += netProfitMinor;
    totalTicketsSold += soldQty;

    // 2. Ticket Sales Velocity
    const dayMap = new Map<string, { tickets: number; revenue: number }>();
    for (const o of evtOrders) {
      const remQty = Math.max(0, o.qty - o.refunded_qty);
      if (remQty <= 0) continue;
      const dayKey = o.order_date.slice(0, 10);
      const cur = dayMap.get(dayKey) || { tickets: 0, revenue: 0 };
      cur.tickets += remQty;
      cur.revenue += Math.max(0, o.total_minor - o.refunded_minor);
      dayMap.set(dayKey, cur);
    }
    const sortedDays = [...dayMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    let cumulative = 0;
    const dailySeries: TicketVelocityDayPoint[] = sortedDays.map(([date, agg]) => {
      cumulative += agg.tickets;
      return {
        date,
        tickets_sold: agg.tickets,
        cumulative_sold: cumulative,
        revenue_minor: agg.revenue,
      };
    });

    const catTotalCapacity = evtCats.reduce((s, c) => s + Math.max(0, c.capacity), 0);
    const effectiveCap = evt.capacity > 0 ? evt.capacity : catTotalCapacity;
    const sellThroughBps =
      effectiveCap > 0 ? Math.min(10_000, Math.round((soldQty * 10_000) / effectiveCap)) : 0;
    const activeDaysCount = Math.max(1, sortedDays.length);
    const avgDailyTickets = Number((soldQty / activeDaysCount).toFixed(2));
    const remainingCap = Math.max(0, effectiveCap - soldQty);
    const projectedDaysToSellout =
      effectiveCap > 0 && remainingCap > 0 && avgDailyTickets > 0
        ? Math.ceil(remainingCap / avgDailyTickets)
        : null;

    const categoryRows: CategoryVelocityRow[] = evtCats.map((cat) => {
      const winCheck = evaluateTicketSaleWindow(cat, { qty: 1, nowIso });
      const catRevenue = evtOrders
        .filter((o) => o.category_id === cat.id)
        .reduce((s, o) => s + Math.max(0, o.total_minor - o.refunded_minor), 0);
      return {
        category_id: cat.id,
        code: cat.code,
        name: cat.name,
        price_minor: cat.price_minor,
        capacity: cat.capacity,
        sold_count: cat.sold_count,
        refunded_count: cat.refunded_count,
        remaining: winCheck.remaining,
        sell_through_bps:
          cat.capacity > 0
            ? Math.min(10_000, Math.round((cat.sold_count * 10_000) / cat.capacity))
            : 0,
        revenue_minor: catRevenue,
        window_status: winCheck.window_status,
      };
    });

    salesVelocity.push({
      event_id: evt.id,
      title: evt.title,
      capacity: effectiveCap,
      sold_count: soldQty,
      remaining_capacity: remainingCap,
      sell_through_bps: sellThroughBps,
      avg_daily_tickets: avgDailyTickets,
      projected_days_to_sellout: projectedDaysToSellout,
      daily_series: dailySeries,
      categories: categoryRows,
    });

    // 3. Sponsorship Return
    for (const sp of evtSponsors) {
      const linkedCampaign = sp.promo_campaign_id
        ? campaignById.get(sp.promo_campaign_id)
        : undefined;
      const attributedOrders = linkedCampaign?.attributed_orders || 0;
      const attributedRev = linkedCampaign?.attributed_revenue_minor || 0;
      const campaignSpend = linkedCampaign?.spend_minor || 0;
      const collectionBps =
        sp.pledged_minor > 0 ? Math.round((sp.collected_minor * 10_000) / sp.pledged_minor) : 0;

      sponsorshipReturn.push({
        sponsor_id: sp.id,
        event_id: evt.id,
        event_title: evt.title,
        sponsor_name: sp.sponsor_name,
        tier: sp.tier,
        pledged_minor: sp.pledged_minor,
        collected_minor: sp.collected_minor,
        outstanding_minor: Math.max(0, sp.pledged_minor - sp.collected_minor),
        collection_rate_bps: collectionBps,
        deliverables_completed_pct: sp.deliverables_completed_pct,
        attributed_orders: attributedOrders,
        attributed_revenue_minor: attributedRev,
        campaign_spend_minor: campaignSpend,
        net_return_minor: sp.collected_minor + attributedRev - campaignSpend,
      });
    }

    // 4. Budget Variance
    const lineRows: BudgetVarianceLineRow[] = evtBudgetLines.map((bl) => {
      const linkedExpMinor = evtExpenses
        .filter((x) => x.budget_line_id === bl.id)
        .reduce((s, x) => s + x.total_minor, 0);
      const actual = Math.max(bl.actual_minor, linkedExpMinor);
      const variance = bl.planned_minor - actual;
      const utilBps =
        bl.planned_minor > 0 ? Math.round((actual * 10_000) / bl.planned_minor) : actual > 0 ? 10_000 : 0;
      return {
        budget_line_id: bl.id,
        event_id: evt.id,
        event_title: evt.title,
        category: bl.category,
        line_name: bl.line_name,
        planned_minor: bl.planned_minor,
        actual_minor: actual,
        variance_minor: variance,
        utilization_bps: utilBps,
        over_budget: actual > bl.planned_minor,
      };
    });

    const budgetLineIds = new Set(evtBudgetLines.map((b) => b.id));
    const unbudgetedExpenses = evtExpenses.filter(
      (x) => !x.budget_line_id || !budgetLineIds.has(x.budget_line_id)
    );
    const unbudgetedGroups = new Map<
      string,
      { category: string; isUnprecedented: boolean; totalMinor: number }
    >();
    for (const ux of unbudgetedExpenses) {
      const isUnprec = Boolean(ux.is_unprecedented);
      const key = `${isUnprec ? 'UNPREC' : 'GEN'}:${ux.category || 'Production'}`;
      const prev = unbudgetedGroups.get(key) || {
        category: ux.category || 'Production',
        isUnprecedented: isUnprec,
        totalMinor: 0,
      };
      prev.totalMinor += ux.total_minor;
      unbudgetedGroups.set(key, prev);
    }
    for (const [grpKey, grp] of unbudgetedGroups.entries()) {
      lineRows.push({
        budget_line_id: `UNBUDGETED:${evt.id}:${grpKey}`,
        event_id: evt.id,
        event_title: evt.title,
        category: grp.category,
        line_name: grp.isUnprecedented
          ? `Unprecedented / Post-Plan (${grp.category})`
          : `Unallocated Expenses (${grp.category})`,
        planned_minor: 0,
        actual_minor: grp.totalMinor,
        variance_minor: -grp.totalMinor,
        utilization_bps: 10_000,
        over_budget: grp.totalMinor > 0,
        is_unbudgeted: true,
      });
    }

    const totalPlannedLinesMinor = lineRows.reduce((s, l) => s + l.planned_minor, 0);
    const totalActualExpensesMinor = evtExpenses.reduce((s, x) => s + x.total_minor, 0);
    const unbudgetedExpensesMinor = unbudgetedExpenses.reduce((s, x) => s + x.total_minor, 0);
    const postEventExpensesTotalMinor = evtExpenses
      .filter(isDuringOrPostExpense)
      .reduce((s, x) => s + x.total_minor, 0);
    const unprecedentedExpensesTotalMinor = evtExpenses
      .filter((x) => Boolean(x.is_unprecedented))
      .reduce((s, x) => s + x.total_minor, 0);
    const refBudgetMinor = evt.budget_minor > 0 ? evt.budget_minor : totalPlannedLinesMinor;
    const totalCommittedOrActual = totalActualExpensesMinor + additionalVendorCostMinor;
    const varianceVsBudget = refBudgetMinor - totalCommittedOrActual;
    const evtUtilBps =
      refBudgetMinor > 0 ? Math.round((totalCommittedOrActual * 10_000) / refBudgetMinor) : 0;

    budgetVariance.push({
      event_id: evt.id,
      event_title: evt.title,
      event_budget_minor: refBudgetMinor,
      total_planned_lines_minor: totalPlannedLinesMinor,
      total_actual_expenses_minor: totalActualExpensesMinor,
      unbudgeted_expenses_minor: unbudgetedExpensesMinor,
      post_event_expenses_minor: postEventExpensesTotalMinor,
      unprecedented_expenses_minor: unprecedentedExpensesTotalMinor,
      vendor_contracted_minor: vendorContractedMinor,
      variance_vs_event_budget_minor: varianceVsBudget,
      utilization_bps: evtUtilBps,
      over_budget: refBudgetMinor > 0 && totalCommittedOrActual > refBudgetMinor,
      lines: lineRows,
    });
  }

  // Keep eventMap referenced only if helpful; sort results cleanly
  void eventMap;

  return {
    profitability,
    sales_velocity: salesVelocity,
    sponsorship_return: sponsorshipReturn,
    budget_variance: budgetVariance,
    totals: {
      events_count: opts.events.length,
      tickets_sold: totalTicketsSold,
      tickets_checked_in: totalTicketsCheckedIn,
      deferred_revenue_minor: totalDeferredMinor,
      recognized_revenue_minor: totalRecognizedMinor,
      sponsor_collected_minor: totalSponsorCollectedMinor,
      expenses_total_minor: totalExpensesMinor,
      net_profit_minor: totalNetProfitMinor,
    },
  };
}
