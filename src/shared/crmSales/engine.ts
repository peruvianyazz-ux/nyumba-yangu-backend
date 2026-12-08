import {
  makeJournalId,
  type CoaAccountPostable,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import {
  calculateArDocumentTotalsMinor,
  calculateSingleTaxBreakdownMinor,
  resolveCashAccountForPaymentMethod,
  resolveReceivableAccountCode,
} from '../customerLedger/ledgerEngine.ts';
import type {
  ArCustomerRecord,
  ArInvoiceLineInput,
  ArInvoiceRecord,
  ArReceiptRecord,
  ComputedArInvoiceLine,
} from '../customerLedger/types.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { minorToKes, type TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import type { ErpCurrencyCode, JournalEntryRecord } from '../types.ts';
import type {
  ContractBillingFrequency,
  ContractPaymentScheduleRecord,
  CrmOpportunityRecord,
  CrmPolicyRuleKey,
  CrmPolicyRuleRow,
  CustomerContractRecord,
  CustomerDepositRecord,
  CustomerFullProfile,
  CustomerProfileTimelineItem,
  GiftCardRecord,
  LayawayPlanRecord,
  LoyaltyAccountRecord,
  LoyaltyRuleRow,
  LoyaltyTransactionRecord,
  QuotationStatus,
  SalesOrderRecord,
  SalesQuotationRecord,
  SupportSlaPolicyRow,
  SupportTicketPriority,
  SupportTicketRecord,
} from './types.ts';

export const CRM_GIFT_CARD_LIABILITY_CODE = '2320';
export const CRM_CUSTOMER_DEPOSIT_LIABILITY_CODE = '2330';
export const CRM_LOYALTY_REWARD_EXPENSE_CODE = '5265';

export class CrmSalesDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'CrmSalesDomainError';
    this.code = code;
    this.status = status;
  }
}

export function asIntMinor(val: unknown): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(n);
}

export function isIsoDate(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(val);
}

export function addIsoDays(isoDate: string, days: number): string {
  const clean = isIsoDate(isoDate) ? isoDate : new Date().toISOString().slice(0, 10);
  const [y, m, d] = clean.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + Math.trunc(days)));
  return dt.toISOString().slice(0, 10);
}

export function addIsoMonths(isoDate: string, months: number): string {
  const clean = isIsoDate(isoDate) ? isoDate : new Date().toISOString().slice(0, 10);
  const [y, m, d] = clean.split('-').map((n) => Number.parseInt(n, 10));
  const targetMonthZero = m - 1 + Math.trunc(months);
  const targetYear = y + Math.floor(targetMonthZero / 12);
  const normalizedMonth = ((targetMonthZero % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDay);
  return new Date(Date.UTC(targetYear, normalizedMonth, clampedDay)).toISOString().slice(0, 10);
}

export function addMinutesIso(isoTimestamp: string, minutes: number): string {
  const baseMs = Date.parse(isoTimestamp);
  const ms = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(ms + Math.max(0, Math.trunc(minutes)) * 60_000).toISOString();
}

export function diffIsoDays(earlierDate: string, laterDate: string): number {
  if (!isIsoDate(earlierDate) || !isIsoDate(laterDate)) return 0;
  const [y1, m1, d1] = earlierDate.split('-').map((x) => Number.parseInt(x, 10));
  const [y2, m2, d2] = laterDate.split('-').map((x) => Number.parseInt(x, 10));
  return Math.floor((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function buildDefaultCrmPolicyRules(
  businessId: string,
  nowIso = new Date().toISOString(),
  actorUid: string | null = null
): CrmPolicyRuleRow[] {
  const entries: Array<{
    prefix: string;
    rule_key: CrmPolicyRuleKey;
    value_int: number;
    unit: 'days' | 'bps';
    note: string;
  }> = [
    {
      prefix: 'crm_qvd',
      rule_key: 'QUOTE_DEFAULT_VALID_DAYS',
      value_int: 14,
      unit: 'days',
      note: 'Default quotation validity window (days). Verify against commercial policy.',
    },
    {
      prefix: 'crm_lmd',
      rule_key: 'LAYAWAY_MIN_DEPOSIT_BPS',
      value_int: 2000,
      unit: 'bps',
      note: 'Minimum initial layaway deposit percentage in basis points (2000 = 20%).',
    },
    {
      prefix: 'crm_lmx',
      rule_key: 'LAYAWAY_MAX_DAYS',
      value_int: 90,
      unit: 'days',
      note: 'Maximum layaway settlement window in days.',
    },
    {
      prefix: 'crm_lff',
      rule_key: 'LAYAWAY_FORFEIT_FEE_BPS',
      value_int: 0,
      unit: 'bps',
      note: 'Optional layaway cancellation/forfeit fee in bps (0 = full refund).',
    },
    {
      prefix: 'crm_gce',
      rule_key: 'GIFT_CARD_EXPIRY_DAYS',
      value_int: 365,
      unit: 'days',
      note: 'Default gift card validity period in days.',
    },
  ];
  return entries.map((e) => ({
    id: `${e.prefix}_${businessId}`,
    business_id: businessId,
    branch_id: '*',
    rule_key: e.rule_key,
    value_int: e.value_int,
    unit: e.unit,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
    note: e.note,
    created_by: actorUid,
    created_at: nowIso,
    updated_at: nowIso,
  }));
}

export function buildDefaultLoyaltyRule(
  businessId: string,
  nowIso = new Date().toISOString()
): LoyaltyRuleRow {
  return {
    id: `loy_def_${businessId}`,
    business_id: businessId,
    rule_name: 'Standard Loyalty Policy',
    earn_points_per_unit: 1,
    earn_unit_minor: 10_000,
    redeem_minor_per_point: 100,
    min_redeem_points: 10,
    max_redeem_bps: 5000,
    points_expiry_days: 365,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
    note: 'Default: 1 point per KES 100 spent; 1 point = KES 1.00 redemption value. Verify before launch.',
    updated_at: nowIso,
  };
}

export function buildDefaultSlaPolicies(
  businessId: string,
  nowIso = new Date().toISOString()
): SupportSlaPolicyRow[] {
  const specs: Array<{
    prefix: string;
    priority: SupportTicketPriority;
    first_response_minutes: number;
    resolution_minutes: number;
    note: string;
  }> = [
    {
      prefix: 'sla_low',
      priority: 'LOW',
      first_response_minutes: 480,
      resolution_minutes: 2880,
      note: 'Default LOW priority SLA (8h response / 48h resolution). Verify.',
    },
    {
      prefix: 'sla_med',
      priority: 'MEDIUM',
      first_response_minutes: 240,
      resolution_minutes: 1440,
      note: 'Default MEDIUM priority SLA (4h response / 24h resolution). Verify.',
    },
    {
      prefix: 'sla_high',
      priority: 'HIGH',
      first_response_minutes: 60,
      resolution_minutes: 480,
      note: 'Default HIGH priority SLA (1h response / 8h resolution). Verify.',
    },
    {
      prefix: 'sla_urg',
      priority: 'URGENT',
      first_response_minutes: 15,
      resolution_minutes: 240,
      note: 'Default URGENT priority SLA (15m response / 4h resolution). Verify.',
    },
  ];
  return specs.map((s) => ({
    id: `${s.prefix}_${businessId}`,
    business_id: businessId,
    priority: s.priority,
    first_response_minutes: s.first_response_minutes,
    resolution_minutes: s.resolution_minutes,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
    note: s.note,
    updated_at: nowIso,
  }));
}

export function resolveEffectiveCrmPolicyRule(
  rules: readonly CrmPolicyRuleRow[],
  ruleKey: CrmPolicyRuleKey,
  asOfDate: string,
  branchId = '*'
): CrmPolicyRuleRow | null {
  const eligible = rules
    .filter((r) => {
      if (!r.active || Number(r.active) === 0) return false;
      if (r.rule_key !== ruleKey) return false;
      if (r.branch_id !== branchId && r.branch_id !== '*') return false;
      if (r.effective_from && asOfDate < r.effective_from) return false;
      if (r.effective_to && asOfDate > r.effective_to) return false;
      return true;
    })
    .sort((a, b) => {
      const aBranchRank = a.branch_id === branchId ? 1 : 0;
      const bBranchRank = b.branch_id === branchId ? 1 : 0;
      if (bBranchRank !== aBranchRank) return bBranchRank - aBranchRank;
      return b.effective_from.localeCompare(a.effective_from);
    });
  return eligible[0] ?? null;
}

export function resolveEffectiveLoyaltyRule(
  rules: readonly LoyaltyRuleRow[],
  asOfDate: string
): LoyaltyRuleRow | null {
  const eligible = rules
    .filter((r) => {
      if (!r.active || Number(r.active) === 0) return false;
      if (r.effective_from && asOfDate < r.effective_from) return false;
      if (r.effective_to && asOfDate > r.effective_to) return false;
      return true;
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return eligible[0] ?? null;
}

export function resolveEffectiveSlaPolicy(
  policies: readonly SupportSlaPolicyRow[],
  priority: SupportTicketPriority,
  asOfDate: string
): SupportSlaPolicyRow | null {
  const eligible = policies
    .filter((p) => {
      if (!p.active || Number(p.active) === 0) return false;
      if (p.priority !== priority) return false;
      if (p.effective_from && asOfDate < p.effective_from) return false;
      if (p.effective_to && asOfDate > p.effective_to) return false;
      return true;
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return eligible[0] ?? null;
}

export function computeQuoteOrOrderTotals(opts: {
  lines: readonly ArInvoiceLineInput[];
  taxRules: TaxRateRuleRow[];
  asOfDate: string;
}): {
  lines: ComputedArInvoiceLine[];
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
} {
  return calculateArDocumentTotalsMinor(opts);
}

const QUOTE_STATUS_TRANSITIONS: Record<QuotationStatus, QuotationStatus[]> = {
  DRAFT: ['SENT', 'ACCEPTED', 'EXPIRED', 'CANCELLED', 'CONVERTED_ORDER', 'CONVERTED_INVOICE'],
  SENT: ['ACCEPTED', 'EXPIRED', 'CANCELLED', 'CONVERTED_ORDER', 'CONVERTED_INVOICE'],
  ACCEPTED: ['CONVERTED_ORDER', 'CONVERTED_INVOICE', 'CANCELLED', 'EXPIRED'],
  CONVERTED_ORDER: ['CONVERTED_INVOICE'],
  CONVERTED_INVOICE: [],
  EXPIRED: ['SENT', 'ACCEPTED', 'CANCELLED'],
  CANCELLED: [],
};

export function evaluateQuoteStatusTransition(
  current: QuotationStatus,
  next: QuotationStatus
): void {
  if (current === next) return;
  const allowed = QUOTE_STATUS_TRANSITIONS[current] || [];
  if (!allowed.includes(next)) {
    throw new CrmSalesDomainError(
      'INVALID_QUOTE_TRANSITION',
      `Quotation cannot transition from '${current}' to '${next}'.`,
      409
    );
  }
}

export function buildContractScheduleLines(opts: {
  businessId: string;
  contractId: string;
  startDate: string;
  endDate: string;
  billingFrequency: ContractBillingFrequency;
  totalValueMinor: number;
  recurringAmountMinor?: number;
  installmentCount?: number;
  customSchedules?: ReadonlyArray<{ due_date: string; amount_minor: number; notes?: string }>;
}): ContractPaymentScheduleRecord[] {
  const totalMinor = asIntMinor(opts.totalValueMinor);
  if (totalMinor <= 0 && (!opts.customSchedules || opts.customSchedules.length === 0)) {
    throw new CrmSalesDomainError(
      'INVALID_CONTRACT_VALUE',
      'total_value_minor must be a positive integer.'
    );
  }

  if (opts.billingFrequency === 'CUSTOM' && opts.customSchedules && opts.customSchedules.length > 0) {
    return opts.customSchedules.map((row, idx) => {
      const amt = asIntMinor(row.amount_minor);
      if (amt <= 0) {
        throw new CrmSalesDomainError(
          'INVALID_SCHEDULE_AMOUNT',
          `Installment ${idx + 1} amount_minor must be positive.`
        );
      }
      if (!isIsoDate(row.due_date)) {
        throw new CrmSalesDomainError(
          'INVALID_SCHEDULE_DATE',
          `Installment ${idx + 1} requires YYYY-MM-DD due_date.`
        );
      }
      return {
        id: `${opts.contractId}_sch_${idx + 1}`,
        business_id: opts.businessId,
        contract_id: opts.contractId,
        installment_no: idx + 1,
        due_date: row.due_date,
        amount_minor: amt,
        status: 'PENDING',
        invoice_id: null,
        paid_at: null,
        notes: row.notes ? String(row.notes).slice(0, 140) : null,
      };
    });
  }

  const stepMonths =
    opts.billingFrequency === 'ANNUAL' ? 12 : opts.billingFrequency === 'QUARTERLY' ? 3 : 1;

  let count = asIntMinor(opts.installmentCount);
  if (count <= 0) {
    const rec = asIntMinor(opts.recurringAmountMinor);
    if (rec > 0 && rec <= totalMinor) {
      count = Math.max(1, Math.min(60, Math.round(totalMinor / rec)));
    } else {
      const dueDates: string[] = [];
      let cursor = opts.startDate;
      while (cursor <= opts.endDate && dueDates.length < 60) {
        dueDates.push(cursor);
        cursor = addIsoMonths(opts.startDate, dueDates.length * stepMonths);
      }
      count = Math.max(1, dueDates.length);
    }
  }
  count = Math.max(1, Math.min(60, count));

  const baseAmt = Math.floor(totalMinor / count);
  const remainder = totalMinor - baseAmt * count;
  const schedules: ContractPaymentScheduleRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    const dueDate = i === 0 ? opts.startDate : addIsoMonths(opts.startDate, i * stepMonths);
    const amountMinor = i === count - 1 ? baseAmt + remainder : baseAmt;
    schedules.push({
      id: `${opts.contractId}_sch_${i + 1}`,
      business_id: opts.businessId,
      contract_id: opts.contractId,
      installment_no: i + 1,
      due_date: dueDate,
      amount_minor: amountMinor,
      status: 'PENDING',
      invoice_id: null,
      paid_at: null,
      notes: null,
    });
  }
  return schedules;
}

export function computeLoyaltyEarnPoints(opts: {
  spendMinor: number;
  rule: LoyaltyRuleRow;
}): { points: number; monetary_value_minor: number } {
  const spend = Math.max(0, asIntMinor(opts.spendMinor));
  const unitMinor = Math.max(1, asIntMinor(opts.rule.earn_unit_minor));
  const perUnit = Math.max(0, asIntMinor(opts.rule.earn_points_per_unit));
  const points = Math.floor(spend / unitMinor) * perUnit;
  const minorPerPoint = Math.max(0, asIntMinor(opts.rule.redeem_minor_per_point));
  return {
    points,
    monetary_value_minor: points * minorPerPoint,
  };
}

export function validateLoyaltyRedemption(opts: {
  pointsToRedeem: number;
  currentBalance: number;
  rule: LoyaltyRuleRow;
  targetAmountMinor?: number | null;
}): {
  points: number;
  monetary_value_minor: number;
  new_balance: number;
} {
  const points = asIntMinor(opts.pointsToRedeem);
  const balance = Math.max(0, asIntMinor(opts.currentBalance));
  if (points <= 0) {
    throw new CrmSalesDomainError('INVALID_POINTS', 'points must be a positive integer.');
  }
  if (points < asIntMinor(opts.rule.min_redeem_points)) {
    throw new CrmSalesDomainError(
      'BELOW_MIN_REDEEM',
      `Minimum ${opts.rule.min_redeem_points} loyalty points required per redemption.`
    );
  }
  if (points > balance) {
    throw new CrmSalesDomainError(
      'INSUFFICIENT_POINTS',
      `Insufficient loyalty points: available ${balance}, requested ${points}.`,
      409
    );
  }
  const valueMinor = points * Math.max(0, asIntMinor(opts.rule.redeem_minor_per_point));
  if (valueMinor <= 0) {
    throw new CrmSalesDomainError(
      'ZERO_REDEMPTION_VALUE',
      'Loyalty rule has zero monetary redemption value.'
    );
  }
  if (opts.targetAmountMinor !== null && opts.targetAmountMinor !== undefined) {
    const targetMinor = Math.max(0, asIntMinor(opts.targetAmountMinor));
    const maxAllowedMinor = Math.floor(
      (targetMinor * Math.max(0, Math.min(10000, asIntMinor(opts.rule.max_redeem_bps)))) / 10_000
    );
    if (valueMinor > targetMinor) {
      throw new CrmSalesDomainError(
        'EXCEEDS_TARGET_AMOUNT',
        `Redemption value (${valueMinor} minor) exceeds target document balance (${targetMinor} minor).`,
        409
      );
    }
    if (maxAllowedMinor > 0 && valueMinor > maxAllowedMinor) {
      throw new CrmSalesDomainError(
        'EXCEEDS_LOYALTY_CAP',
        `Redemption value (${valueMinor} minor) exceeds policy limit (${maxAllowedMinor} minor / ${opts.rule.max_redeem_bps} bps).`,
        409
      );
    }
  }
  return {
    points,
    monetary_value_minor: valueMinor,
    new_balance: balance - points,
  };
}

function assertBalancedViaErpEngine(input: PostingJournalInput): JournalEntryRecord {
  return buildBalancedJournalEntry({
    id: input.id || `crm_${input.source_type.toLowerCase()}_${input.source_id}`,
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

export function buildLoyaltyAccrualJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  txn_id: string;
  entry_date: string;
  customer_id: string;
  customer_name: string;
  points: number;
  monetary_value_minor: number;
  expense_account_code?: string;
  liability_account_code?: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = asIntMinor(opts.monetary_value_minor);
  if (amt <= 0) {
    throw new CrmSalesDomainError(
      'INVALID_AMOUNT',
      'Loyalty accrual monetary_value_minor must be positive.'
    );
  }
  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_loyearn'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'LOYALTY_ACCRUAL',
    source_id: opts.txn_id,
    memo: `Loyalty Accrual (${opts.points} pts · ${opts.customer_name})`.slice(0, 200),
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: opts.expense_account_code || CRM_LOYALTY_REWARD_EXPENSE_CODE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Loyalty points earned (${opts.points} pts)`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
      {
        account_code: opts.liability_account_code || CRM_GIFT_CARD_LIABILITY_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Loyalty liability · ${opts.customer_name}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
    ],
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildLoyaltyRedeemJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  txn_id: string;
  entry_date: string;
  customer_id: string;
  customer_name: string;
  points: number;
  monetary_value_minor: number;
  settlement_account_code: string;
  liability_account_code?: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = asIntMinor(opts.monetary_value_minor);
  if (amt <= 0) {
    throw new CrmSalesDomainError(
      'INVALID_AMOUNT',
      'Loyalty redemption monetary_value_minor must be positive.'
    );
  }
  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_loyred'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'LOYALTY_REDEEM',
    source_id: opts.txn_id,
    memo: `Loyalty Redemption (${opts.points} pts · ${opts.customer_name})`.slice(0, 200),
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: opts.liability_account_code || CRM_GIFT_CARD_LIABILITY_CODE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Settle loyalty liability (${opts.points} pts)`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
      {
        account_code: opts.settlement_account_code,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Loyalty redemption · ${opts.customer_name}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
    ],
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildGiftCardIssueJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  txn_id: string;
  card_code: string;
  entry_date: string;
  customer_id?: string | null;
  payment_method: string;
  cash_account_code?: string;
  liability_account_code?: string;
  amount_minor: number;
  currency?: ErpCurrencyCode;
  is_topup?: boolean;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = asIntMinor(opts.amount_minor);
  if (amt <= 0) {
    throw new CrmSalesDomainError('INVALID_AMOUNT', 'Gift card amount_minor must be positive.');
  }
  const cashCode =
    opts.cash_account_code || resolveCashAccountForPaymentMethod(opts.payment_method);
  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_gciss'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'GIFT_CARD_ISSUE',
    source_id: opts.txn_id,
    memo: `${opts.is_topup ? 'Gift Card Top-Up' : 'Gift Card Issue'} ${opts.card_code}`.slice(
      0,
      200
    ),
    currency: opts.currency || 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: cashCode,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Gift Card ${opts.card_code} via ${opts.payment_method}`.slice(0, 140),
        ...(opts.customer_id ? { dimension_tag: `customer:${opts.customer_id}` } : {}),
      },
      {
        account_code: opts.liability_account_code || CRM_GIFT_CARD_LIABILITY_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Deferred Gift Card Liability (${opts.card_code})`.slice(0, 140),
        ...(opts.customer_id ? { dimension_tag: `customer:${opts.customer_id}` } : {}),
      },
    ],
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildGiftCardRedeemJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  txn_id: string;
  card_code: string;
  entry_date: string;
  customer_id?: string | null;
  amount_minor: number;
  invoice_id?: string | null;
  receivable_account_code?: string;
  revenue_account_code?: string;
  vat_account_code?: string;
  liability_account_code?: string;
  tax_ty_cd?: string;
  taxRules?: TaxRateRuleRow[];
  currency?: ErpCurrencyCode;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = asIntMinor(opts.amount_minor);
  if (amt <= 0) {
    throw new CrmSalesDomainError('INVALID_AMOUNT', 'Redemption amount_minor must be positive.');
  }

  const lines: PostingLineInput[] = [
    {
      account_code: opts.liability_account_code || CRM_GIFT_CARD_LIABILITY_CODE,
      debit_minor: amt,
      credit_minor: 0,
      line_memo: `Redeem Gift Card ${opts.card_code}`.slice(0, 140),
      ...(opts.customer_id ? { dimension_tag: `customer:${opts.customer_id}` } : {}),
    },
  ];

  if (opts.invoice_id) {
    lines.push({
      account_code: opts.receivable_account_code || '1100',
      debit_minor: 0,
      credit_minor: amt,
      line_memo: `Settle AR Invoice via Gift Card ${opts.card_code}`.slice(0, 140),
      ...(opts.customer_id ? { dimension_tag: `customer:${opts.customer_id}` } : {}),
    });
  } else {
    const split = calculateSingleTaxBreakdownMinor({
      amountMinor: amt,
      taxTyCd: opts.tax_ty_cd || 'B',
      taxInclusive: true,
      taxRules: opts.taxRules || [],
      asOfDate: opts.entry_date,
    });
    if (split.subtotal_minor > 0) {
      lines.push({
        account_code: opts.revenue_account_code || '4010',
        debit_minor: 0,
        credit_minor: split.subtotal_minor,
        line_memo: `Gift Card sale revenue ${opts.card_code}`.slice(0, 140),
        ...(opts.customer_id ? { dimension_tag: `customer:${opts.customer_id}` } : {}),
      });
    }
    if (split.tax_minor > 0) {
      lines.push({
        account_code: opts.vat_account_code || '2100',
        debit_minor: 0,
        credit_minor: split.tax_minor,
        line_memo: `Output VAT ${opts.card_code}`.slice(0, 140),
        ...(opts.customer_id ? { dimension_tag: `customer:${opts.customer_id}` } : {}),
      });
    }
  }

  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_gcred'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'GIFT_CARD_REDEEM',
    source_id: opts.txn_id,
    memo: `Gift Card Redeem ${opts.card_code}`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function validateLayawayCreation(opts: {
  totalMinor: number;
  initialDepositMinor: number;
  startDate: string;
  dueDate: string;
  rules: readonly CrmPolicyRuleRow[];
  branchId?: string;
}): { minDepositMinor: number; maxDueDate: string } {
  const total = asIntMinor(opts.totalMinor);
  const deposit = asIntMinor(opts.initialDepositMinor);
  if (total <= 0) {
    throw new CrmSalesDomainError('INVALID_TOTAL', 'Layaway total_minor must be positive.');
  }
  if (deposit < 0 || deposit > total) {
    throw new CrmSalesDomainError(
      'INVALID_DEPOSIT',
      'initial_deposit_minor must be between 0 and total_minor.'
    );
  }
  if (!isIsoDate(opts.startDate) || !isIsoDate(opts.dueDate)) {
    throw new CrmSalesDomainError('INVALID_DATE', 'Expected YYYY-MM-DD dates.');
  }

  const minDepRule = resolveEffectiveCrmPolicyRule(
    opts.rules,
    'LAYAWAY_MIN_DEPOSIT_BPS',
    opts.startDate,
    opts.branchId || '*'
  );
  const minBps = minDepRule ? Math.max(0, Math.min(10000, minDepRule.value_int)) : 0;
  const minDepositMinor = Math.ceil((total * minBps) / 10_000);
  if (deposit < minDepositMinor) {
    throw new CrmSalesDomainError(
      'BELOW_MIN_DEPOSIT',
      `Initial layaway deposit (${deposit} minor) is below policy minimum (${minDepositMinor} minor / ${minBps} bps).`
    );
  }

  const maxDaysRule = resolveEffectiveCrmPolicyRule(
    opts.rules,
    'LAYAWAY_MAX_DAYS',
    opts.startDate,
    opts.branchId || '*'
  );
  const maxDays = maxDaysRule ? Math.max(1, maxDaysRule.value_int) : 365;
  const maxDueDate = addIsoDays(opts.startDate, maxDays);
  if (opts.dueDate > maxDueDate) {
    throw new CrmSalesDomainError(
      'EXCEEDS_MAX_LAYAWAY_DAYS',
      `Layaway due_date (${opts.dueDate}) exceeds policy maximum (${maxDueDate}, ${maxDays} days).`
    );
  }

  return { minDepositMinor, maxDueDate };
}

export function buildCustomerDepositJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  deposit_id: string;
  receipt_no: string;
  deposit_date: string;
  customer_id: string;
  customer_name: string;
  payment_method: string;
  cash_account_code?: string;
  deposit_liability_code?: string;
  amount_minor: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = asIntMinor(opts.amount_minor);
  if (amt <= 0) {
    throw new CrmSalesDomainError('INVALID_AMOUNT', 'Deposit amount_minor must be positive.');
  }
  const cashCode =
    opts.cash_account_code || resolveCashAccountForPaymentMethod(opts.payment_method);
  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_custdep'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.deposit_date,
    source_type: 'CUSTOMER_DEPOSIT',
    source_id: opts.deposit_id,
    memo: `Customer Deposit ${opts.receipt_no} (${opts.customer_name})`.slice(0, 200),
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: cashCode,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Deposit ${opts.receipt_no} via ${opts.payment_method}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
      {
        account_code: opts.deposit_liability_code || CRM_CUSTOMER_DEPOSIT_LIABILITY_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Held Customer Deposit · ${opts.customer_name}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
    ],
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildDepositApplyJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  deposit_id: string;
  receipt_no: string;
  invoice_no: string;
  apply_date: string;
  customer_id: string;
  customer_name: string;
  receivable_account_code: string;
  deposit_liability_code?: string;
  amount_minor: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = asIntMinor(opts.amount_minor);
  if (amt <= 0) {
    throw new CrmSalesDomainError('INVALID_AMOUNT', 'Applied deposit amount_minor must be positive.');
  }
  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_depapp'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.apply_date,
    source_type: 'DEPOSIT_APPLY',
    source_id: opts.deposit_id,
    memo: `Apply Deposit ${opts.receipt_no} -> ${opts.invoice_no}`.slice(0, 200),
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: opts.deposit_liability_code || CRM_CUSTOMER_DEPOSIT_LIABILITY_CODE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Release deposit ${opts.receipt_no}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
      {
        account_code: opts.receivable_account_code,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Apply to AR Invoice ${opts.invoice_no}`.slice(0, 140),
        dimension_tag: `customer:${opts.customer_id}`,
      },
    ],
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function buildDepositRefundJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  deposit_id: string;
  receipt_no: string;
  refund_date: string;
  customer_id: string;
  customer_name: string;
  payment_method: string;
  cash_account_code?: string;
  deposit_liability_code?: string;
  forfeit_revenue_code?: string;
  gross_release_minor: number;
  forfeit_fee_minor?: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const gross = asIntMinor(opts.gross_release_minor);
  const fee = Math.max(0, asIntMinor(opts.forfeit_fee_minor));
  const cashRefund = gross - fee;
  if (gross <= 0 || cashRefund < 0) {
    throw new CrmSalesDomainError(
      'INVALID_REFUND',
      'Refund gross_release_minor must be positive and forfeit_fee_minor cannot exceed it.'
    );
  }
  const cashCode =
    opts.cash_account_code || resolveCashAccountForPaymentMethod(opts.payment_method);
  const lines: PostingLineInput[] = [
    {
      account_code: opts.deposit_liability_code || CRM_CUSTOMER_DEPOSIT_LIABILITY_CODE,
      debit_minor: gross,
      credit_minor: 0,
      line_memo: `Refund/Release deposit ${opts.receipt_no}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    },
  ];
  if (cashRefund > 0) {
    lines.push({
      account_code: cashCode,
      debit_minor: 0,
      credit_minor: cashRefund,
      line_memo: `Deposit cash refund ${opts.receipt_no}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    });
  }
  if (fee > 0) {
    lines.push({
      account_code: opts.forfeit_revenue_code || '4010',
      debit_minor: 0,
      credit_minor: fee,
      line_memo: `Layaway/deposit cancellation fee ${opts.receipt_no}`.slice(0, 140),
      dimension_tag: `customer:${opts.customer_id}`,
    });
  }

  const input: PostingJournalInput = {
    id: opts.journalId || makeJournalId('j_depref'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.refund_date,
    source_type: 'DEPOSIT_REFUND',
    source_id: opts.deposit_id,
    memo: `Deposit Refund ${opts.receipt_no} (${opts.customer_name})`.slice(0, 200),
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
  assertBalancedViaErpEngine(input);
  return input;
}

export function computeTicketSlaDeadlines(opts: {
  createdAtIso: string;
  priority: SupportTicketPriority;
  policies: readonly SupportSlaPolicyRow[];
}): {
  policy: SupportSlaPolicyRow;
  first_response_due_at: string;
  resolution_due_at: string;
} {
  const asOfDate = opts.createdAtIso.slice(0, 10);
  const policy = resolveEffectiveSlaPolicy(opts.policies, opts.priority, asOfDate);
  if (!policy) {
    throw new CrmSalesDomainError(
      'MISSING_SLA_POLICY',
      `No active effective SLA policy found for priority '${opts.priority}'.`
    );
  }
  return {
    policy,
    first_response_due_at: addMinutesIso(opts.createdAtIso, policy.first_response_minutes),
    resolution_due_at: addMinutesIso(opts.createdAtIso, policy.resolution_minutes),
  };
}

export function evaluateTicketSlaBreaches(
  ticket: Pick<
    SupportTicketRecord,
    | 'status'
    | 'first_response_due_at'
    | 'resolution_due_at'
    | 'first_responded_at'
    | 'resolved_at'
    | 'sla_response_breached'
    | 'sla_resolution_breached'
  >,
  nowIso = new Date().toISOString()
): {
  sla_response_breached: boolean;
  sla_resolution_breached: boolean;
} {
  const respBreached =
    Boolean(Number(ticket.sla_response_breached || 0)) ||
    (ticket.first_responded_at
      ? ticket.first_responded_at > ticket.first_response_due_at
      : nowIso > ticket.first_response_due_at);

  const isClosedOrResolved = ticket.status === 'RESOLVED' || ticket.status === 'CLOSED';
  const resBreached =
    Boolean(Number(ticket.sla_resolution_breached || 0)) ||
    (ticket.resolved_at
      ? ticket.resolved_at > ticket.resolution_due_at
      : !isClosedOrResolved && nowIso > ticket.resolution_due_at);

  return {
    sla_response_breached: respBreached,
    sla_resolution_breached: resBreached,
  };
}

export function buildCustomerFullProfileTimeline(opts: {
  customer: ArCustomerRecord;
  loyalty_account: LoyaltyAccountRecord | null;
  invoices: ArInvoiceRecord[];
  receipts: ArReceiptRecord[];
  quotations: SalesQuotationRecord[];
  orders: SalesOrderRecord[];
  opportunities: CrmOpportunityRecord[];
  contracts: CustomerContractRecord[];
  loyalty_transactions: LoyaltyTransactionRecord[];
  gift_cards: GiftCardRecord[];
  layaways: LayawayPlanRecord[];
  deposits: CustomerDepositRecord[];
  tickets: SupportTicketRecord[];
}): CustomerFullProfile {
  const items: CustomerProfileTimelineItem[] = [];

  for (const inv of opts.invoices) {
    items.push({
      timestamp: inv.created_at || `${inv.invoice_date}T00:00:00Z`,
      kind: 'INVOICE',
      id: inv.id,
      reference: inv.invoice_no,
      summary: `Invoice due ${inv.due_date}`,
      status: inv.status,
      amount_minor: inv.total_minor,
    });
  }
  for (const r of opts.receipts) {
    items.push({
      timestamp: r.created_at || `${r.receipt_date}T00:00:00Z`,
      kind: 'RECEIPT',
      id: r.id,
      reference: r.receipt_no,
      summary: `Payment (${r.payment_method})`,
      status: 'POSTED',
      amount_minor: r.amount_minor,
    });
  }
  for (const q of opts.quotations) {
    items.push({
      timestamp: q.created_at || `${q.quote_date}T00:00:00Z`,
      kind: 'QUOTATION',
      id: q.id,
      reference: q.quote_no,
      summary: `Quotation valid until ${q.valid_until}`,
      status: q.status,
      amount_minor: q.total_minor,
    });
  }
  for (const o of opts.orders) {
    items.push({
      timestamp: o.created_at || `${o.order_date}T00:00:00Z`,
      kind: 'ORDER',
      id: o.id,
      reference: o.order_no,
      summary: 'Sales Order',
      status: o.status,
      amount_minor: o.total_minor,
    });
  }
  for (const opp of opts.opportunities) {
    items.push({
      timestamp: opp.updated_at || opp.created_at,
      kind: 'OPPORTUNITY',
      id: opp.id,
      reference: opp.title,
      summary: `Pipeline opportunity (${Math.round(opp.probability_bps / 100)}%)`,
      status: opp.stage,
      amount_minor: opp.expected_value_minor,
    });
  }
  for (const c of opts.contracts) {
    items.push({
      timestamp: c.created_at || `${c.start_date}T00:00:00Z`,
      kind: 'CONTRACT',
      id: c.id,
      reference: c.contract_no,
      summary: `${c.title} (Renews ${c.renewal_date})`,
      status: c.status,
      amount_minor: c.total_value_minor,
    });
  }
  for (const lt of opts.loyalty_transactions) {
    items.push({
      timestamp: lt.created_at,
      kind: 'LOYALTY',
      id: lt.id,
      reference: lt.txn_type,
      summary: `${lt.points_delta > 0 ? `+${lt.points_delta}` : lt.points_delta} pts${lt.note ? ` · ${lt.note}` : ''}`,
      status: lt.txn_type,
      amount_minor: lt.monetary_value_minor,
    });
  }
  for (const gc of opts.gift_cards) {
    items.push({
      timestamp: gc.created_at || `${gc.issued_date}T00:00:00Z`,
      kind: 'GIFT_CARD',
      id: gc.id,
      reference: gc.card_code,
      summary: `Gift Card (Bal KES ${minorToKes(gc.current_balance_minor).toFixed(2)})`,
      status: gc.status,
      amount_minor: gc.initial_balance_minor,
    });
  }
  for (const lay of opts.layaways) {
    items.push({
      timestamp: lay.created_at,
      kind: 'LAYAWAY',
      id: lay.id,
      reference: lay.plan_no,
      summary: `Layaway due ${lay.due_date}`,
      status: lay.status,
      amount_minor: lay.total_minor,
    });
  }
  for (const dep of opts.deposits) {
    items.push({
      timestamp: dep.created_at || `${dep.deposit_date}T00:00:00Z`,
      kind: 'DEPOSIT',
      id: dep.id,
      reference: dep.receipt_no,
      summary: `Deposit (${dep.payment_method})`,
      status: dep.status,
      amount_minor: dep.amount_minor,
    });
  }
  for (const tk of opts.tickets) {
    items.push({
      timestamp: tk.created_at,
      kind: 'TICKET',
      id: tk.id,
      reference: tk.ticket_no,
      summary: `${tk.priority}: ${tk.subject}`,
      status: tk.status,
    });
  }

  items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  const openArMinor = opts.invoices
    .filter((i) => i.status === 'OPEN' || i.status === 'PARTIAL')
    .reduce((sum, i) => sum + asIntMinor(i.balance_minor), 0);
  const enforced =
    opts.customer.credit_limit_enforced === true ||
    Number(opts.customer.credit_limit_enforced) !== 0;
  const availableCredit = enforced
    ? Math.max(0, asIntMinor(opts.customer.credit_limit_minor) - openArMinor)
    : null;

  return {
    customer: opts.customer,
    summary: {
      open_ar_balance_minor: openArMinor,
      available_credit_minor: availableCredit,
      loyalty_points_balance: opts.loyalty_account ? asIntMinor(opts.loyalty_account.points_balance) : 0,
      active_contracts_count: opts.contracts.filter(
        (c) => c.status === 'ACTIVE' || c.status === 'RENEWAL_DUE'
      ).length,
      open_quotes_count: opts.quotations.filter(
        (q) => q.status === 'DRAFT' || q.status === 'SENT' || q.status === 'ACCEPTED'
      ).length,
      open_orders_count: opts.orders.filter(
        (o) => o.status === 'OPEN' || o.status === 'CONFIRMED' || o.status === 'PARTIAL_INVOICED'
      ).length,
      open_tickets_count: opts.tickets.filter(
        (t) => t.status !== 'RESOLVED' && t.status !== 'CLOSED'
      ).length,
      held_deposits_minor: opts.deposits
        .filter((d) => d.status === 'HELD' || d.status === 'PARTIAL_APPLIED')
        .reduce((s, d) => s + asIntMinor(d.unapplied_minor), 0),
      active_gift_card_balance_minor: opts.gift_cards
        .filter((g) => g.status === 'ACTIVE')
        .reduce((s, g) => s + asIntMinor(g.current_balance_minor), 0),
      active_layaway_balance_minor: opts.layaways
        .filter((l) => l.status === 'ACTIVE')
        .reduce((s, l) => s + asIntMinor(l.balance_minor), 0),
    },
    loyalty_account: opts.loyalty_account,
    invoices: opts.invoices,
    receipts: opts.receipts,
    quotations: opts.quotations,
    orders: opts.orders,
    opportunities: opts.opportunities,
    contracts: opts.contracts,
    loyalty_transactions: opts.loyalty_transactions,
    gift_cards: opts.gift_cards,
    layaways: opts.layaways,
    deposits: opts.deposits,
    tickets: opts.tickets,
    timeline: items.slice(0, 120),
  };
}

export function resolveCrmReceivableAccount(
  coa: readonly CoaAccountPostable[],
  preferred?: string | null
): string {
  return resolveReceivableAccountCode(coa, preferred);
}
