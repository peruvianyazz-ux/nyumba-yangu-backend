import { makeJournalId, type PostingJournalInput, type PostingLineInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord } from '../types.ts';
import type {
  SalonAppointmentRecord,
  SalonAppointmentServiceRecord,
  SalonCommissionRuleRecord,
  SalonDepositMethod,
  SalonPaymentMethod,
  SalonPolicyRuleKey,
  SalonPolicyRuleRecord,
  SalonProfitabilityBucketRow,
  SalonProfitabilityReport,
  SalonServiceConsumableInput,
  SalonServiceConsumableRecord,
  SalonStaffScheduleRecord,
  SalonStationRecord,
  SalonStationUtilizationRow,
  SalonTaxRuleRecord,
} from './types.ts';

export const SALON_SERVICE_REVENUE_ACCOUNT = '4020';
export const SALON_DEFERRED_REVENUE_ACCOUNT = '2300';
export const SALON_VAT_OUTPUT_ACCOUNT = '2100';
export const SALON_COGS_ACCOUNT = '5010';
export const SALON_INVENTORY_ACCOUNT = '1300';
export const SALON_COMMISSION_EXPENSE_ACCOUNT = '5215';
export const SALON_COMMISSION_LIABILITY_ACCOUNT = '2200';

export class SalonDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'SalonDomainError';
    this.code = code;
    this.status = status;
  }
}

export function cashAccountForSalonMethod(method: SalonPaymentMethod | SalonDepositMethod): string {
  if (method === 'cash') return '1010';
  if (method === 'bank') return '1030';
  if (method === 'credit') return '1100';
  return '1020';
}

export function computeEndTimeFromStartAndDuration(
  startTime: string,
  durationMins: number
): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(startTime || '').trim());
  if (!m) {
    throw new SalonDomainError('INVALID_TIME', 'start_time must be in HH:MM format.');
  }
  const hh = Number.parseInt(m[1], 10);
  const mm = Number.parseInt(m[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    throw new SalonDomainError('INVALID_TIME', 'start_time is out of valid 24h range.');
  }
  const safeDur = Math.max(5, Math.min(720, Math.round(Number(durationMins || 60))));
  const totalMins = (hh * 60 + mm + safeDur) % (24 * 60);
  const endH = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const endM = String(totalMins % 60).padStart(2, '0');
  return `${endH}:${endM}`;
}

export function parseTimeToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return 0;
  return Number.parseInt(m[1], 10) * 60 + Number.parseInt(m[2], 10);
}

export function addDaysIsoDate(isoDate: string, days: number): string {
  const clean = String(isoDate || '').slice(0, 10);
  const base = /^\d{4}-\d{2}-\d{2}$/.test(clean)
    ? new Date(`${clean}T09:00:00.000Z`)
    : new Date();
  base.setUTCDate(base.getUTCDate() + Math.round(Number(days || 0)));
  return base.toISOString();
}

export function assertSalonJournalViaErpEngine(
  input: PostingJournalInput
): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const sumD = input.lines.reduce(
    (s, l) => s + Math.max(0, Math.round(Number(l.debit_minor || 0))),
    0
  );
  const sumC = input.lines.reduce(
    (s, l) => s + Math.max(0, Math.round(Number(l.credit_minor || 0))),
    0
  );
  if (sumD <= 0 || sumD !== sumC) {
    throw new SalonDomainError(
      'UNBALANCED_JOURNAL',
      `Salon journal debits (${sumD}) must equal credits (${sumC}).`
    );
  }
  const entry = buildBalancedJournalEntry({
    id: input.id || makeJournalId('salj'),
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    currency: input.currency || 'KES',
    fx_rate: input.fx_rate ?? 1,
    created_by: input.created_by,
    created_at: input.created_at || new Date().toISOString(),
    lines: input.lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(Math.max(0, Math.round(Number(l.debit_minor || 0)))),
      credit_kes: minorToKes(Math.max(0, Math.round(Number(l.credit_minor || 0)))),
      ...(l.line_memo ? { line_memo: l.line_memo } : {}),
      ...(l.dimension_tag ? { dimension_tag: l.dimension_tag } : {}),
    })),
  });
  return { journal_input: input, journal_entry: entry };
}

export function resolveEffectiveSalonPolicy(
  rules: readonly SalonPolicyRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: SalonPolicyRuleKey;
    as_of_date: string;
  }
): SalonPolicyRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.rule_key !== opts.rule_key || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const branchScoreA = a.branch_id === opts.branch_id ? 1 : 0;
    const branchScoreB = b.branch_id === opts.branch_id ? 1 : 0;
    if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function resolveEffectiveSalonTaxRule(
  taxRules: readonly SalonTaxRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    tax_code: string;
    as_of_date: string;
  }
): SalonTaxRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = taxRules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.tax_code !== opts.tax_code || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const branchScoreA = a.branch_id === opts.branch_id ? 1 : 0;
    const branchScoreB = b.branch_id === opts.branch_id ? 1 : 0;
    if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function resolveEffectiveCommissionRule(
  rules: readonly SalonCommissionRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    staff_id: string;
    service_id: string;
    as_of_date: string;
  }
): SalonCommissionRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.staff_id !== opts.staff_id && r.staff_id !== '*') return false;
    if (r.service_id !== opts.service_id && r.service_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const specA =
      (a.staff_id === opts.staff_id ? 4 : 0) +
      (a.service_id === opts.service_id ? 2 : 0) +
      (a.branch_id === opts.branch_id ? 1 : 0);
    const specB =
      (b.staff_id === opts.staff_id ? 4 : 0) +
      (b.service_id === opts.service_id ? 2 : 0) +
      (b.branch_id === opts.branch_id ? 1 : 0);
    if (specA !== specB) return specB - specA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function computeTaxSplitMinor(opts: {
  amount_minor: number;
  rate_bps: number;
  tax_inclusive: boolean;
}): { net_minor: number; tax_minor: number; gross_minor: number } {
  const amt = Math.max(0, Math.round(Number(opts.amount_minor || 0)));
  const bps = Math.max(0, Math.round(Number(opts.rate_bps || 0)));
  if (amt <= 0 || bps <= 0) {
    return { net_minor: amt, tax_minor: 0, gross_minor: amt };
  }
  if (opts.tax_inclusive) {
    const net = Math.round((amt * 10_000) / (10_000 + bps));
    const tax = amt - net;
    return { net_minor: net, tax_minor: tax, gross_minor: amt };
  }
  const tax = Math.round((amt * bps) / 10_000);
  return { net_minor: amt, tax_minor: tax, gross_minor: amt + tax };
}

export function computeServiceConsumableCostMinor(
  consumables: readonly (SalonServiceConsumableInput | SalonServiceConsumableRecord)[]
): number {
  let total = 0;
  for (const item of consumables) {
    const qtyMilli = Math.max(0, Math.round(Number(item.qty_per_service_milli || 0)));
    const unitCostMinor = Math.max(0, Math.round(Number(item.std_unit_cost_minor || 0)));
    total += Math.round((qtyMilli * unitCostMinor) / 1000);
  }
  return total;
}

export function computeCommissionMinor(opts: {
  net_service_minor: number;
  rule: SalonCommissionRuleRecord | null;
  service_default_bps?: number;
  staff_base_bps?: number;
  policy_default_bps?: number;
}): { commission_bps: number; commission_minor: number } {
  const netMinor = Math.max(0, Math.round(Number(opts.net_service_minor || 0)));
  if (opts.rule) {
    if (opts.rule.commission_type === 'FLAT_MINOR') {
      const flat = Math.max(0, Math.round(Number(opts.rule.flat_minor || 0)));
      const effectiveBps = netMinor > 0 ? Math.round((flat * 10_000) / netMinor) : 0;
      return { commission_bps: effectiveBps, commission_minor: flat };
    }
    const bps = Math.max(0, Math.min(10_000, Math.round(Number(opts.rule.rate_bps || 0))));
    return {
      commission_bps: bps,
      commission_minor: Math.round((netMinor * bps) / 10_000),
    };
  }
  const fallbackBps = Math.max(
    0,
    Math.min(
      10_000,
      Math.round(
        Number(
          opts.service_default_bps ||
            opts.staff_base_bps ||
            opts.policy_default_bps ||
            0
        )
      )
    )
  );
  return {
    commission_bps: fallbackBps,
    commission_minor: Math.round((netMinor * fallbackBps) / 10_000),
  };
}

export function computeAppointmentPricingTotals(opts: {
  service_prices_minor: readonly number[];
  discount_minor?: number;
  package_redeemed_minor?: number;
  deposit_paid_minor?: number;
  tax_rate_bps: number;
  tax_inclusive: boolean;
}): {
  subtotal_minor: number;
  discount_minor: number;
  taxable_gross_minor: number;
  net_revenue_minor: number;
  tax_minor: number;
  total_minor: number;
  package_redeemed_minor: number;
  deposit_applied_minor: number;
  balance_due_minor: number;
} {
  const subtotal = opts.service_prices_minor.reduce(
    (s, p) => s + Math.max(0, Math.round(Number(p || 0))),
    0
  );
  const discount = Math.min(
    subtotal,
    Math.max(0, Math.round(Number(opts.discount_minor || 0)))
  );
  const afterDiscount = Math.max(0, subtotal - discount);
  const split = computeTaxSplitMinor({
    amount_minor: afterDiscount,
    rate_bps: opts.tax_rate_bps,
    tax_inclusive: opts.tax_inclusive,
  });
  const totalMinor = split.gross_minor;
  const packageRedeemed = Math.min(
    totalMinor,
    Math.max(0, Math.round(Number(opts.package_redeemed_minor || 0)))
  );
  const remainingAfterPkg = Math.max(0, totalMinor - packageRedeemed);
  const depositApplied = Math.min(
    remainingAfterPkg,
    Math.max(0, Math.round(Number(opts.deposit_paid_minor || 0)))
  );
  const balanceDue = Math.max(0, remainingAfterPkg - depositApplied);

  return {
    subtotal_minor: subtotal,
    discount_minor: discount,
    taxable_gross_minor: afterDiscount,
    net_revenue_minor: split.net_minor,
    tax_minor: split.tax_minor,
    total_minor: totalMinor,
    package_redeemed_minor: packageRedeemed,
    deposit_applied_minor: depositApplied,
    balance_due_minor: balanceDue,
  };
}

export function buildSalonDepositJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  appointmentId: string;
  appointmentNo: string;
  depositId: string;
  paymentMethod: SalonDepositMethod;
  amountMinor: number;
  deferredRevenueAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const amt = Math.max(0, Math.round(Number(opts.amountMinor || 0)));
  if (amt <= 0) {
    throw new SalonDomainError('INVALID_AMOUNT', 'Deposit amount_minor must be > 0.');
  }
  const deferredAcct =
    (opts.deferredRevenueAccountCode || SALON_DEFERRED_REVENUE_ACCOUNT).trim() ||
    SALON_DEFERRED_REVENUE_ACCOUNT;
  return assertSalonJournalViaErpEngine({
    id: opts.journalId || makeJournalId('saldep'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'DEFERRED_REVENUE',
    source_id: opts.depositId,
    memo: `Salon booking deposit · ${opts.appointmentNo}`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: cashAccountForSalonMethod(opts.paymentMethod),
        debit_minor: amt,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `${opts.paymentMethod.toUpperCase()} deposit · ${opts.appointmentNo}`,
        dimension_tag: `salon_appt:${opts.appointmentId}`,
      },
      {
        account_code: deferredAcct,
        debit_minor: 0,
        credit_minor: amt,
        branch_id: opts.branchId,
        line_memo: `Appointment deposit liability · ${opts.appointmentNo}`,
        dimension_tag: `salon_appt:${opts.appointmentId}`,
      },
    ],
  });
}

export function buildSalonNoShowForfeitureJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  appointmentId: string;
  appointmentNo: string;
  forfeitedMinor: number;
  taxRateBps: number;
  taxInclusive: boolean;
  deferredRevenueAccountCode?: string;
  serviceRevenueAccountCode?: string;
  taxOutputAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const amt = Math.max(0, Math.round(Number(opts.forfeitedMinor || 0)));
  if (amt <= 0) {
    throw new SalonDomainError('INVALID_AMOUNT', 'Forfeited deposit amount_minor must be > 0.');
  }
  const deferredAcct =
    (opts.deferredRevenueAccountCode || SALON_DEFERRED_REVENUE_ACCOUNT).trim() ||
    SALON_DEFERRED_REVENUE_ACCOUNT;
  const revAcct =
    (opts.serviceRevenueAccountCode || SALON_SERVICE_REVENUE_ACCOUNT).trim() ||
    SALON_SERVICE_REVENUE_ACCOUNT;
  const taxAcct =
    (opts.taxOutputAccountCode || SALON_VAT_OUTPUT_ACCOUNT).trim() ||
    SALON_VAT_OUTPUT_ACCOUNT;

  const split = computeTaxSplitMinor({
    amount_minor: amt,
    rate_bps: opts.taxRateBps,
    tax_inclusive: true, // deposit collected is gross cash held
  });

  const lines: PostingLineInput[] = [
    {
      account_code: deferredAcct,
      debit_minor: amt,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `No-show deposit forfeited · ${opts.appointmentNo}`,
      dimension_tag: `salon_appt:${opts.appointmentId}`,
    },
  ];
  if (split.net_minor > 0) {
    lines.push({
      account_code: revAcct,
      debit_minor: 0,
      credit_minor: split.net_minor,
      branch_id: opts.branchId,
      line_memo: `No-show forfeiture revenue · ${opts.appointmentNo}`,
      dimension_tag: `salon_appt:${opts.appointmentId}`,
    });
  }
  if (split.tax_minor > 0) {
    lines.push({
      account_code: taxAcct,
      debit_minor: 0,
      credit_minor: split.tax_minor,
      branch_id: opts.branchId,
      line_memo: `Output VAT on no-show forfeiture · ${opts.appointmentNo}`,
      dimension_tag: `salon_appt:${opts.appointmentId}`,
    });
  }

  return assertSalonJournalViaErpEngine({
    id: opts.journalId || makeJournalId('salns'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'POS_SALE',
    source_id: opts.appointmentId,
    memo: `Salon no-show deposit forfeiture · ${opts.appointmentNo}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildSalonPackagePurchaseJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  customerPackageId: string;
  packageName: string;
  paymentMethod: SalonPaymentMethod;
  priceMinor: number;
  taxMinor: number;
  deferredRevenueAccountCode?: string;
  taxOutputAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const totalMinor = Math.max(0, Math.round(Number(opts.priceMinor || 0)));
  const taxMinor = Math.max(0, Math.round(Number(opts.taxMinor || 0)));
  const netDeferredMinor = totalMinor - taxMinor;
  if (totalMinor <= 0 || netDeferredMinor < 0) {
    throw new SalonDomainError('INVALID_AMOUNT', 'Package purchase price_minor must be > 0.');
  }
  const deferredAcct =
    (opts.deferredRevenueAccountCode || SALON_DEFERRED_REVENUE_ACCOUNT).trim() ||
    SALON_DEFERRED_REVENUE_ACCOUNT;
  const taxAcct =
    (opts.taxOutputAccountCode || SALON_VAT_OUTPUT_ACCOUNT).trim() ||
    SALON_VAT_OUTPUT_ACCOUNT;

  const lines: PostingLineInput[] = [
    {
      account_code: cashAccountForSalonMethod(opts.paymentMethod),
      debit_minor: totalMinor,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `Package sale (${opts.packageName})`,
      dimension_tag: `salon_pkg:${opts.customerPackageId}`,
    },
  ];
  if (netDeferredMinor > 0) {
    lines.push({
      account_code: deferredAcct,
      debit_minor: 0,
      credit_minor: netDeferredMinor,
      branch_id: opts.branchId,
      line_memo: `Unearned package liability (${opts.packageName})`,
      dimension_tag: `salon_pkg:${opts.customerPackageId}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: taxAcct,
      debit_minor: 0,
      credit_minor: taxMinor,
      branch_id: opts.branchId,
      line_memo: `Output VAT on package (${opts.packageName})`,
      dimension_tag: `salon_pkg:${opts.customerPackageId}`,
    });
  }

  return assertSalonJournalViaErpEngine({
    id: opts.journalId || makeJournalId('salpkg'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'DEFERRED_REVENUE',
    source_id: opts.customerPackageId,
    memo: `Salon package/membership sold · ${opts.packageName}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildSalonAppointmentSaleJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  appointmentId: string;
  appointmentNo: string;
  totalMinor: number;
  taxMinor: number;
  depositAppliedMinor: number;
  packageRedeemedMinor: number;
  balancePaymentMethod: SalonPaymentMethod;
  balancePaidMinor: number;
  serviceRevenueAccountCode?: string;
  deferredRevenueAccountCode?: string;
  taxOutputAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const totalMinor = Math.max(0, Math.round(Number(opts.totalMinor || 0)));
  const taxMinor = Math.max(0, Math.round(Number(opts.taxMinor || 0)));
  const netRevenueMinor = totalMinor - taxMinor;
  const depositApplied = Math.max(0, Math.round(Number(opts.depositAppliedMinor || 0)));
  const pkgRedeemed = Math.max(0, Math.round(Number(opts.packageRedeemedMinor || 0)));
  const balancePaid = Math.max(0, Math.round(Number(opts.balancePaidMinor || 0)));

  if (totalMinor <= 0) {
    throw new SalonDomainError('INVALID_AMOUNT', 'Completed appointment total_minor must be > 0.');
  }
  const debitTotal = depositApplied + pkgRedeemed + balancePaid;
  if (debitTotal !== totalMinor) {
    throw new SalonDomainError(
      'SETTLEMENT_MISMATCH',
      `Settlement (${debitTotal}) must equal appointment total (${totalMinor}).`
    );
  }

  const revAcct =
    (opts.serviceRevenueAccountCode || SALON_SERVICE_REVENUE_ACCOUNT).trim() ||
    SALON_SERVICE_REVENUE_ACCOUNT;
  const deferredAcct =
    (opts.deferredRevenueAccountCode || SALON_DEFERRED_REVENUE_ACCOUNT).trim() ||
    SALON_DEFERRED_REVENUE_ACCOUNT;
  const taxAcct =
    (opts.taxOutputAccountCode || SALON_VAT_OUTPUT_ACCOUNT).trim() ||
    SALON_VAT_OUTPUT_ACCOUNT;

  const lines: PostingLineInput[] = [];
  if (balancePaid > 0) {
    lines.push({
      account_code: cashAccountForSalonMethod(opts.balancePaymentMethod),
      debit_minor: balancePaid,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `${opts.balancePaymentMethod.toUpperCase()} settlement · ${opts.appointmentNo}`,
      dimension_tag: `salon_appt:${opts.appointmentId}`,
    });
  }
  const deferredRelease = depositApplied + pkgRedeemed;
  if (deferredRelease > 0) {
    lines.push({
      account_code: deferredAcct,
      debit_minor: deferredRelease,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `Release deposit/package balance · ${opts.appointmentNo}`,
      dimension_tag: `salon_appt:${opts.appointmentId}`,
    });
  }
  if (netRevenueMinor > 0) {
    lines.push({
      account_code: revAcct,
      debit_minor: 0,
      credit_minor: netRevenueMinor,
      branch_id: opts.branchId,
      line_memo: `Salon service revenue · ${opts.appointmentNo}`,
      dimension_tag: `salon_appt:${opts.appointmentId}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: taxAcct,
      debit_minor: 0,
      credit_minor: taxMinor,
      branch_id: opts.branchId,
      line_memo: `Output VAT · ${opts.appointmentNo}`,
      dimension_tag: `salon_appt:${opts.appointmentId}`,
    });
  }

  return assertSalonJournalViaErpEngine({
    id: opts.journalId || makeJournalId('salsale'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'POS_SALE',
    source_id: opts.appointmentId,
    memo: `Salon completed appointment ${opts.appointmentNo}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildSalonConsumableCogsJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  appointmentId: string;
  appointmentNo: string;
  cogsMinor: number;
  cogsAccountCode?: string;
  inventoryAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const cogsMinor = Math.max(0, Math.round(Number(opts.cogsMinor || 0)));
  if (cogsMinor <= 0) {
    throw new SalonDomainError('INVALID_AMOUNT', 'Consumable COGS must be > 0.');
  }
  const cogsAcct = (opts.cogsAccountCode || SALON_COGS_ACCOUNT).trim() || SALON_COGS_ACCOUNT;
  const invAcct =
    (opts.inventoryAccountCode || SALON_INVENTORY_ACCOUNT).trim() || SALON_INVENTORY_ACCOUNT;

  return assertSalonJournalViaErpEngine({
    id: opts.journalId || makeJournalId('salcogs'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'POS_SALE',
    source_id: opts.appointmentId,
    memo: `Salon backbar product consumption · ${opts.appointmentNo}`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: cogsAcct,
        debit_minor: cogsMinor,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `Service backbar consumables (${opts.appointmentNo})`,
        dimension_tag: `salon_appt:${opts.appointmentId}`,
      },
      {
        account_code: invAcct,
        debit_minor: 0,
        credit_minor: cogsMinor,
        branch_id: opts.branchId,
        line_memo: `Backbar inventory relief (${opts.appointmentNo})`,
        dimension_tag: `salon_appt:${opts.appointmentId}`,
      },
    ],
  });
}

export function buildSalonCommissionAccrualJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  appointmentId: string;
  appointmentNo: string;
  staffName: string;
  commissionMinor: number;
  commissionExpenseAccountCode?: string;
  commissionLiabilityAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const commMinor = Math.max(0, Math.round(Number(opts.commissionMinor || 0)));
  if (commMinor <= 0) {
    throw new SalonDomainError('INVALID_AMOUNT', 'Commission amount must be > 0.');
  }
  const expAcct =
    (opts.commissionExpenseAccountCode || SALON_COMMISSION_EXPENSE_ACCOUNT).trim() ||
    SALON_COMMISSION_EXPENSE_ACCOUNT;
  const liabAcct =
    (opts.commissionLiabilityAccountCode || SALON_COMMISSION_LIABILITY_ACCOUNT).trim() ||
    SALON_COMMISSION_LIABILITY_ACCOUNT;

  return assertSalonJournalViaErpEngine({
    id: opts.journalId || makeJournalId('salcomm'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'PAYROLL',
    source_id: opts.appointmentId,
    memo: `Stylist commission accrual (${opts.staffName}) · ${opts.appointmentNo}`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: expAcct,
        debit_minor: commMinor,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `Commission earned by ${opts.staffName}`,
        dimension_tag: `salon_appt:${opts.appointmentId}`,
      },
      {
        account_code: liabAcct,
        debit_minor: 0,
        credit_minor: commMinor,
        branch_id: opts.branchId,
        line_memo: `Commission payable to ${opts.staffName}`,
        dimension_tag: `salon_appt:${opts.appointmentId}`,
      },
    ],
  });
}

export function appointmentLengthBucket(durationMins: number): { key: string; label: string } {
  const d = Math.max(1, Math.round(Number(durationMins || 0)));
  if (d <= 30) return { key: '0_30', label: 'Quick (<= 30 mins)' };
  if (d <= 60) return { key: '31_60', label: 'Standard (31-60 mins)' };
  if (d <= 120) return { key: '61_120', label: 'Extended (61-120 mins)' };
  return { key: '121_plus', label: 'Signature (> 120 mins)' };
}

function accumulateBucket(
  map: Map<
    string,
    {
      key: string;
      label: string;
      appointments_count: number;
      total_mins: number;
      revenue_minor: number;
      product_cogs_minor: number;
      commission_minor: number;
      labour_cost_minor: number;
      station_overhead_minor: number;
      net_profit_minor: number;
    }
  >,
  key: string,
  label: string,
  vals: {
    mins: number;
    revenue_minor: number;
    product_cogs_minor: number;
    commission_minor: number;
    labour_cost_minor: number;
    station_overhead_minor: number;
    net_profit_minor: number;
  }
): void {
  const prev = map.get(key) || {
    key,
    label,
    appointments_count: 0,
    total_mins: 0,
    revenue_minor: 0,
    product_cogs_minor: 0,
    commission_minor: 0,
    labour_cost_minor: 0,
    station_overhead_minor: 0,
    net_profit_minor: 0,
  };
  prev.appointments_count += 1;
  prev.total_mins += Math.max(0, Math.round(vals.mins));
  prev.revenue_minor += Math.round(vals.revenue_minor);
  prev.product_cogs_minor += Math.round(vals.product_cogs_minor);
  prev.commission_minor += Math.round(vals.commission_minor);
  prev.labour_cost_minor += Math.round(vals.labour_cost_minor);
  prev.station_overhead_minor += Math.round(vals.station_overhead_minor);
  prev.net_profit_minor += Math.round(vals.net_profit_minor);
  map.set(key, prev);
}

function finalizeBucketRows(
  map: Map<
    string,
    {
      key: string;
      label: string;
      appointments_count: number;
      total_mins: number;
      revenue_minor: number;
      product_cogs_minor: number;
      commission_minor: number;
      labour_cost_minor: number;
      station_overhead_minor: number;
      net_profit_minor: number;
    }
  >
): SalonProfitabilityBucketRow[] {
  return [...map.values()]
    .map((r) => ({
      ...r,
      margin_bps:
        r.revenue_minor > 0 ? Math.round((r.net_profit_minor * 10_000) / r.revenue_minor) : 0,
      revenue_per_minute_minor:
        r.total_mins > 0 ? Math.round(r.revenue_minor / r.total_mins) : 0,
    }))
    .sort((a, b) => b.net_profit_minor - a.net_profit_minor);
}

export function computeSalonProfitabilityReport(opts: {
  appointments: readonly SalonAppointmentRecord[];
  appointmentServices: readonly SalonAppointmentServiceRecord[];
  stations: readonly SalonStationRecord[];
  schedules?: readonly SalonStaffScheduleRecord[];
  openMinutesPerDay?: number;
  operatingDays?: number;
}): SalonProfitabilityReport {
  const openMinsPerDay = Math.max(60, Math.round(Number(opts.openMinutesPerDay || 600)));
  const activeDates = new Set(opts.appointments.map((a) => a.appointment_date));
  const operatingDays = Math.max(1, Math.round(Number(opts.operatingDays || activeDates.size || 1)));

  const stylistMap = new Map<string, Parameters<typeof accumulateBucket>[3] & { key: string; label: string; appointments_count: number; total_mins: number }>();
  const serviceMap = new Map<string, Parameters<typeof accumulateBucket>[3] & { key: string; label: string; appointments_count: number; total_mins: number }>();
  const stationMap = new Map<string, Parameters<typeof accumulateBucket>[3] & { key: string; label: string; appointments_count: number; total_mins: number }>();
  const lengthMap = new Map<string, Parameters<typeof accumulateBucket>[3] & { key: string; label: string; appointments_count: number; total_mins: number }>();

  const apptById = new Map<string, SalonAppointmentRecord>();
  let completedCount = 0;
  let noShowCount = 0;
  let totalRev = 0;
  let totalCogs = 0;
  let totalComm = 0;
  let totalProfit = 0;

  for (const a of opts.appointments) {
    apptById.set(a.id, a);
    if (a.status === 'NO_SHOW') {
      noShowCount += 1;
      continue;
    }
    if (a.status !== 'COMPLETED') continue;
    completedCount += 1;

    const netRev = Math.max(0, Math.round(a.total_minor - a.tax_minor));
    const cogs = Math.max(0, Math.round(a.product_cogs_minor || 0));
    const comm = Math.max(0, Math.round(a.commission_minor || 0));
    const labour = Math.max(0, Math.round(a.staff_labour_cost_minor || 0));
    const overhead = Math.max(0, Math.round(a.station_overhead_minor || 0));
    const netProfit = netRev - cogs - comm - labour - overhead;

    totalRev += netRev;
    totalCogs += cogs;
    totalComm += comm;
    totalProfit += netProfit;

    accumulateBucket(stylistMap, a.staff_id, a.staff_name, {
      mins: a.duration_mins,
      revenue_minor: netRev,
      product_cogs_minor: cogs,
      commission_minor: comm,
      labour_cost_minor: labour,
      station_overhead_minor: overhead,
      net_profit_minor: netProfit,
    });

    const stKey = a.station_id || 'unassigned';
    const stLabel = a.station_code || 'Unassigned Chair';
    accumulateBucket(stationMap, stKey, stLabel, {
      mins: a.duration_mins,
      revenue_minor: netRev,
      product_cogs_minor: cogs,
      commission_minor: comm,
      labour_cost_minor: labour,
      station_overhead_minor: overhead,
      net_profit_minor: netProfit,
    });

    const bucket = appointmentLengthBucket(a.duration_mins);
    accumulateBucket(lengthMap, bucket.key, bucket.label, {
      mins: a.duration_mins,
      revenue_minor: netRev,
      product_cogs_minor: cogs,
      commission_minor: comm,
      labour_cost_minor: labour,
      station_overhead_minor: overhead,
      net_profit_minor: netProfit,
    });
  }

  for (const line of opts.appointmentServices) {
    const parent = apptById.get(line.appointment_id);
    if (!parent || parent.status !== 'COMPLETED') continue;
    const lineNetRev = Math.max(0, Math.round(line.line_total_minor - line.tax_minor));
    const lineCogs = Math.max(0, Math.round(line.consumable_cost_minor || 0));
    const lineComm = Math.max(0, Math.round(line.commission_minor || 0));
    const lineNetProfit = lineNetRev - lineCogs - lineComm;

    accumulateBucket(serviceMap, line.service_id, line.service_name, {
      mins: line.duration_mins,
      revenue_minor: lineNetRev,
      product_cogs_minor: lineCogs,
      commission_minor: lineComm,
      labour_cost_minor: 0,
      station_overhead_minor: 0,
      net_profit_minor: lineNetProfit,
    });
  }

  // Station utilization across booked & completed appointments
  const schedByStationMins = new Map<string, number>();
  for (const sch of opts.schedules || []) {
    if (sch.station_id && sch.status === 'AVAILABLE') {
      const mins = Math.max(0, parseTimeToMinutes(sch.end_time) - parseTimeToMinutes(sch.start_time));
      schedByStationMins.set(sch.station_id, (schedByStationMins.get(sch.station_id) || 0) + mins);
    }
  }

  const stationUtilization: SalonStationUtilizationRow[] = opts.stations.map((st) => {
    let comp = 0;
    let ns = 0;
    let bookedMins = 0;
    let rev = 0;
    let profit = 0;
    for (const a of opts.appointments) {
      if (a.station_id !== st.id) continue;
      if (a.status === 'CANCELLED') continue;
      if (a.status === 'NO_SHOW') {
        ns += 1;
        continue;
      }
      bookedMins += Math.max(0, Math.round(a.duration_mins));
      if (a.status === 'COMPLETED') {
        comp += 1;
        const netRev = Math.max(0, Math.round(a.total_minor - a.tax_minor));
        const netProf =
          netRev -
          (a.product_cogs_minor || 0) -
          (a.commission_minor || 0) -
          (a.staff_labour_cost_minor || 0) -
          (a.station_overhead_minor || 0);
        rev += netRev;
        profit += netProf;
      }
    }
    const availableMins = Math.max(
      bookedMins,
      schedByStationMins.get(st.id) || operatingDays * openMinsPerDay
    );
    const utilizationBps =
      availableMins > 0 ? Math.min(10_000, Math.round((bookedMins * 10_000) / availableMins)) : 0;
    const revPerHr = bookedMins > 0 ? Math.round((rev * 60) / bookedMins) : 0;

    return {
      station_id: st.id,
      station_code: st.station_code,
      station_name: st.station_name,
      station_type: st.station_type,
      completed_count: comp,
      no_show_count: ns,
      booked_mins: bookedMins,
      available_mins: availableMins,
      utilization_bps: utilizationBps,
      revenue_minor: rev,
      revenue_per_hour_minor: revPerHr,
      net_profit_minor: profit,
    };
  });

  const nonCancelledCount = opts.appointments.filter((a) => a.status !== 'CANCELLED').length;
  const noShowRateBps =
    nonCancelledCount > 0 ? Math.round((noShowCount * 10_000) / nonCancelledCount) : 0;

  return {
    total_appointments: opts.appointments.length,
    completed_appointments: completedCount,
    no_show_appointments: noShowCount,
    no_show_rate_bps: noShowRateBps,
    total_revenue_minor: totalRev,
    total_cogs_minor: totalCogs,
    total_commission_minor: totalComm,
    total_net_profit_minor: totalProfit,
    by_stylist: finalizeBucketRows(stylistMap as Map<string, never>),
    by_service: finalizeBucketRows(serviceMap as Map<string, never>),
    by_station: finalizeBucketRows(stationMap as Map<string, never>),
    by_appointment_length: finalizeBucketRows(lengthMap as Map<string, never>),
    station_utilization: stationUtilization.sort((a, b) => b.utilization_bps - a.utilization_bps),
  };
}
