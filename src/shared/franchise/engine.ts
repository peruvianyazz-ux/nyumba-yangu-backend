import type { PostingJournalInput, PostingLineInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord, JournalLineInput } from '../types.ts';

export type FranchiseBillingCycle = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY';
export type FranchiseFeeCycle = FranchiseBillingCycle | 'ONE_TIME';
export type FranchiseFeeType =
  | 'ROYALTY_PCT_REVENUE'
  | 'MARKETING_FUND_PCT'
  | 'FIXED_MONTHLY_FEE'
  | 'INITIAL_FRANCHISE_FEE'
  | 'TECH_FEE';

export type FranchiseVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';
export type FranchiseInvoiceStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'ISSUED'
  | 'PARTIAL'
  | 'PAID'
  | 'VOID';

export interface FranchiseNetworkRecord {
  id: string;
  business_id: string;
  network_code: string;
  name: string;
  brand_name?: string | null;
  base_currency: string;
  default_billing_cycle: FranchiseBillingCycle;
  settlement_terms_days: number;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  notes?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface FranchiseeRecord {
  id: string;
  business_id: string;
  network_id: string;
  branch_id: string;
  franchisee_code: string;
  franchisee_name: string;
  franchisee_business_id?: string | null;
  territory?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
  kra_pin?: string | null;
  contract_document_id?: string | null;
  opening_date?: string | null;
  status: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
  notes?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface FranchiseFeeScheduleRecord {
  id: string;
  business_id: string;
  network_id: string;
  franchisee_id?: string | null;
  schedule_code: string;
  name: string;
  fee_type: FranchiseFeeType;
  rate_bps: number;
  fixed_amount_minor: number;
  min_fee_minor: number;
  tax_ty_cd: string;
  billing_cycle: FranchiseFeeCycle;
  revenue_account_code: string;
  receivable_account_code: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: FranchiseVerificationStatus;
  active: number | boolean;
  notes?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface FranchiseRoyaltyInvoiceRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  network_id: string;
  franchisee_id: string;
  invoice_no: string;
  period_ym: string;
  invoice_date: string;
  due_date?: string | null;
  reported_sales_minor: number;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  paid_minor: number;
  tax_ty_cd: string;
  tax_rate_bps: number;
  tax_rule_id?: string | null;
  status: FranchiseInvoiceStatus;
  approval_id?: string | null;
  workflow_instance_id?: string | null;
  issue_journal_id?: string | null;
  payment_journal_id?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  paid_at?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface FranchiseRoyaltyInvoiceLineRecord {
  id: string;
  invoice_id: string;
  business_id: string;
  schedule_id?: string | null;
  fee_type: FranchiseFeeType | string;
  description: string;
  basis_minor: number;
  rate_bps: number;
  fixed_amount_minor: number;
  amount_minor: number;
  tax_minor: number;
  total_minor: number;
  revenue_account_code: string;
  rule_verification_status: FranchiseVerificationStatus;
  created_at: string;
}

export interface ComputedRoyaltyLine {
  schedule_id: string;
  fee_type: FranchiseFeeType;
  description: string;
  basis_minor: number;
  rate_bps: number;
  fixed_amount_minor: number;
  amount_minor: number;
  tax_minor: number;
  total_minor: number;
  revenue_account_code: string;
  receivable_account_code: string;
  rule_verification_status: FranchiseVerificationStatus;
}

export interface ComputedRoyaltyInvoiceResult {
  reported_sales_minor: number;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  tax_ty_cd: string;
  tax_rate_bps: number;
  tax_rule_id: string | null;
  tax_rule_verification_status: FranchiseVerificationStatus;
  lines: ComputedRoyaltyLine[];
}

export class FranchiseDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'FranchiseDomainError';
    this.code = code;
    this.status = status;
  }
}

export function resolveEffectiveFeeSchedules(
  schedules: readonly FranchiseFeeScheduleRecord[],
  opts: {
    networkId: string;
    franchiseeId?: string | null;
    asOfDate: string;
    feeTypes?: readonly FranchiseFeeType[];
  }
): FranchiseFeeScheduleRecord[] {
  const asOf = opts.asOfDate.slice(0, 10);
  const typeSet = opts.feeTypes ? new Set(opts.feeTypes) : null;

  const eligible = schedules.filter((row) => {
    if (!(row.active === true || row.active === 1)) return false;
    if (row.network_id !== opts.networkId) return false;
    if (row.franchisee_id && row.franchisee_id !== opts.franchiseeId) return false;
    if (typeSet && !typeSet.has(row.fee_type)) return false;
    if (row.effective_from > asOf) return false;
    if (row.effective_to && row.effective_to < asOf) return false;
    return true;
  });

  // Precedence: franchisee-specific schedule overrides network-wide default for same schedule_code + fee_type
  const pickedByKey = new Map<string, FranchiseFeeScheduleRecord>();
  eligible.sort((a, b) => {
    const aSpec = a.franchisee_id ? 1 : 0;
    const bSpec = b.franchisee_id ? 1 : 0;
    if (aSpec !== bSpec) return bSpec - aSpec;
    return b.effective_from.localeCompare(a.effective_from);
  });

  for (const row of eligible) {
    const key = `${row.fee_type}:${row.schedule_code}`;
    if (!pickedByKey.has(key)) {
      pickedByKey.set(key, row);
    }
  }

  return [...pickedByKey.values()];
}

export function computeRoyaltyInvoiceFromSchedules(opts: {
  schedules: readonly FranchiseFeeScheduleRecord[];
  reportedSalesMinor: number;
  taxRules: readonly TaxRateRuleRow[];
  asOfDate: string;
  taxTyCd?: string;
}): ComputedRoyaltyInvoiceResult {
  const salesMinor = Math.max(0, Math.round(Number(opts.reportedSalesMinor || 0)));
  if (opts.schedules.length === 0) {
    throw new FranchiseDomainError(
      'NO_ACTIVE_FEE_SCHEDULE',
      'No effective-dated franchise royalty or fee schedule applies for this date.',
      400
    );
  }

  const effectiveTaxTyCd = (opts.taxTyCd || opts.schedules[0]?.tax_ty_cd || 'B').toUpperCase();
  const taxRule = resolveEffectiveTaxRule(
    [...opts.taxRules],
    effectiveTaxTyCd,
    opts.asOfDate.slice(0, 10)
  );
  const taxRateBps = taxRule ? Math.max(0, Math.trunc(Number(taxRule.rate_bps || 0))) : 0;

  let subtotalMinor = 0;
  let totalTaxMinor = 0;
  const lines: ComputedRoyaltyLine[] = [];

  for (const sched of opts.schedules) {
    const rateBps = Math.max(0, Math.trunc(Number(sched.rate_bps || 0)));
    const fixedMinor = Math.max(0, Math.round(Number(sched.fixed_amount_minor || 0)));
    const minFeeMinor = Math.max(0, Math.round(Number(sched.min_fee_minor || 0)));

    let rawAmountMinor = 0;
    let basisMinor = 0;
    if (sched.fee_type === 'ROYALTY_PCT_REVENUE' || sched.fee_type === 'MARKETING_FUND_PCT') {
      basisMinor = salesMinor;
      rawAmountMinor = Math.round((salesMinor * rateBps) / 10_000) + fixedMinor;
      if (minFeeMinor > 0 && rawAmountMinor < minFeeMinor) {
        rawAmountMinor = minFeeMinor;
      }
    } else {
      basisMinor = 1;
      rawAmountMinor = fixedMinor;
    }

    const lineTaxMinor = Math.round((rawAmountMinor * taxRateBps) / 10_000);
    const lineTotalMinor = rawAmountMinor + lineTaxMinor;

    subtotalMinor += rawAmountMinor;
    totalTaxMinor += lineTaxMinor;

    lines.push({
      schedule_id: sched.id,
      fee_type: sched.fee_type,
      description: sched.name,
      basis_minor: basisMinor,
      rate_bps: rateBps,
      fixed_amount_minor: fixedMinor,
      amount_minor: rawAmountMinor,
      tax_minor: lineTaxMinor,
      total_minor: lineTotalMinor,
      revenue_account_code: sched.revenue_account_code || '4035',
      receivable_account_code: sched.receivable_account_code || '1130',
      rule_verification_status: sched.verification_status,
    });
  }

  return {
    reported_sales_minor: salesMinor,
    subtotal_minor: subtotalMinor,
    tax_minor: totalTaxMinor,
    total_minor: subtotalMinor + totalTaxMinor,
    tax_ty_cd: effectiveTaxTyCd,
    tax_rate_bps: taxRateBps,
    tax_rule_id: taxRule?.id || null,
    tax_rule_verification_status: taxRule?.verification_status || 'NEEDS_VERIFICATION',
    lines,
  };
}

export function buildFranchiseRoyaltyIssueJournal(opts: {
  journalId: string;
  invoice: FranchiseRoyaltyInvoiceRecord;
  lines: readonly FranchiseRoyaltyInvoiceLineRecord[];
  franchiseeName: string;
  receivableAccountCode?: string;
  createdBy: string;
  createdAt?: string;
}): { erpEntry: JournalEntryRecord; postingInput: PostingJournalInput } | null {
  const totalMinor = Math.max(0, Math.round(Number(opts.invoice.total_minor || 0)));
  if (totalMinor <= 0) return null;

  const receivableCode = opts.receivableAccountCode || '1130';
  const erpLines: JournalLineInput[] = [
    {
      account_code: receivableCode,
      debit_kes: minorToKes(totalMinor),
      credit_kes: 0,
      line_memo: `Royalty AR ${opts.invoice.invoice_no} · ${opts.franchiseeName}`,
    },
  ];
  const postingLines: PostingLineInput[] = [
    {
      account_code: receivableCode,
      debit_minor: totalMinor,
      credit_minor: 0,
      branch_id: opts.invoice.branch_id,
      line_memo: `Royalty AR ${opts.invoice.invoice_no} · ${opts.franchiseeName}`,
    },
  ];

  let creditedMinor = 0;
  for (const ln of opts.lines) {
    const netMinor = Math.max(0, Math.round(Number(ln.amount_minor || 0)));
    if (netMinor <= 0) continue;
    creditedMinor += netMinor;
    const revAcct = ln.revenue_account_code || '4035';
    erpLines.push({
      account_code: revAcct,
      debit_kes: 0,
      credit_kes: minorToKes(netMinor),
      line_memo: `${ln.description} (${opts.invoice.period_ym})`,
    });
    postingLines.push({
      account_code: revAcct,
      debit_minor: 0,
      credit_minor: netMinor,
      branch_id: opts.invoice.branch_id,
      line_memo: `${ln.description} (${opts.invoice.period_ym})`,
    });
  }

  const taxMinor = Math.max(0, totalMinor - creditedMinor);
  if (taxMinor > 0) {
    erpLines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKes(taxMinor),
      line_memo: `Output VAT · ${opts.invoice.invoice_no}`,
    });
    postingLines.push({
      account_code: '2100',
      debit_minor: 0,
      credit_minor: taxMinor,
      branch_id: opts.invoice.branch_id,
      line_memo: `Output VAT · ${opts.invoice.invoice_no}`,
    });
  }

  const erpEntry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.invoice.business_id,
    legal_entity_id: opts.invoice.legal_entity_id || undefined,
    branch_id: opts.invoice.branch_id || 'main',
    entry_date: opts.invoice.invoice_date,
    source_type: 'FRANCHISE_ROYALTY',
    source_id: opts.invoice.id,
    memo: `Franchise Royalty Invoice ${opts.invoice.invoice_no} (${opts.franchiseeName})`,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines: erpLines,
  });

  const postingInput: PostingJournalInput = {
    id: opts.journalId,
    business_id: opts.invoice.business_id,
    legal_entity_id: opts.invoice.legal_entity_id || undefined,
    branch_id: opts.invoice.branch_id || 'main',
    entry_date: opts.invoice.invoice_date,
    source_type: 'FRANCHISE_ROYALTY',
    source_id: opts.invoice.id,
    memo: `Franchise Royalty Invoice ${opts.invoice.invoice_no} (${opts.franchiseeName})`,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines: postingLines,
  };

  return { erpEntry, postingInput };
}

export function buildFranchiseRoyaltySettlementJournal(opts: {
  journalId: string;
  invoice: FranchiseRoyaltyInvoiceRecord;
  franchiseeName: string;
  paidMinor: number;
  paymentMethod: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr';
  entryDate: string;
  receivableAccountCode?: string;
  createdBy: string;
  createdAt?: string;
}): { erpEntry: JournalEntryRecord; postingInput: PostingJournalInput } | null {
  const paidMinor = Math.max(0, Math.round(Number(opts.paidMinor || 0)));
  if (paidMinor <= 0) return null;

  const cashAcct =
    opts.paymentMethod === 'mpesa' || opts.paymentMethod === 'wallet_qr'
      ? '1020'
      : opts.paymentMethod === 'bank_transfer' || opts.paymentMethod === 'card'
        ? '1030'
        : '1010';
  const arAcct = opts.receivableAccountCode || '1130';
  const kesAmt = minorToKes(paidMinor);

  const erpEntry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.invoice.business_id,
    legal_entity_id: opts.invoice.legal_entity_id || undefined,
    branch_id: opts.invoice.branch_id || 'main',
    entry_date: opts.entryDate,
    source_type: 'FRANCHISE_SETTLEMENT',
    source_id: opts.invoice.id,
    memo: `Franchise Royalty Settlement ${opts.invoice.invoice_no} (${opts.franchiseeName})`,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines: [
      {
        account_code: cashAcct,
        debit_kes: kesAmt,
        credit_kes: 0,
        line_memo: `Collected via ${opts.paymentMethod}`,
      },
      {
        account_code: arAcct,
        debit_kes: 0,
        credit_kes: kesAmt,
        line_memo: `Clear Franchise AR · ${opts.invoice.invoice_no}`,
      },
    ],
  });

  const postingInput: PostingJournalInput = {
    id: opts.journalId,
    business_id: opts.invoice.business_id,
    legal_entity_id: opts.invoice.legal_entity_id || undefined,
    branch_id: opts.invoice.branch_id || 'main',
    entry_date: opts.entryDate,
    source_type: 'FRANCHISE_SETTLEMENT',
    source_id: opts.invoice.id,
    memo: `Franchise Royalty Settlement ${opts.invoice.invoice_no} (${opts.franchiseeName})`,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines: [
      {
        account_code: cashAcct,
        debit_minor: paidMinor,
        credit_minor: 0,
        branch_id: opts.invoice.branch_id,
        line_memo: `Collected via ${opts.paymentMethod}`,
      },
      {
        account_code: arAcct,
        debit_minor: 0,
        credit_minor: paidMinor,
        branch_id: opts.invoice.branch_id,
        line_memo: `Clear Franchise AR · ${opts.invoice.invoice_no}`,
      },
    ],
  };

  return { erpEntry, postingInput };
}

export interface ConsolidatedFranchiseRow {
  franchisee_id: string;
  franchisee_code: string;
  franchisee_name: string;
  territory: string | null;
  status: string;
  reported_sales_minor: number;
  billed_subtotal_minor: number;
  billed_tax_minor: number;
  billed_total_minor: number;
  collected_minor: number;
  outstanding_minor: number;
  overdue_minor: number;
  invoice_count: number;
}

export interface ConsolidatedFranchiseReport {
  period_ym: string | null;
  as_of_date: string;
  totals: {
    active_franchisees: number;
    total_franchisees: number;
    reported_sales_minor: number;
    billed_subtotal_minor: number;
    billed_tax_minor: number;
    billed_total_minor: number;
    collected_minor: number;
    outstanding_minor: number;
    overdue_minor: number;
    collection_rate_bps: number;
  };
  by_franchisee: ConsolidatedFranchiseRow[];
}

export function buildConsolidatedFranchiseReport(opts: {
  franchisees: readonly FranchiseeRecord[];
  invoices: readonly FranchiseRoyaltyInvoiceRecord[];
  periodYm?: string | null;
  asOfDate: string;
}): ConsolidatedFranchiseReport {
  const asOf = opts.asOfDate.slice(0, 10);
  const byId = new Map<string, ConsolidatedFranchiseRow>();
  for (const f of opts.franchisees) {
    byId.set(f.id, {
      franchisee_id: f.id,
      franchisee_code: f.franchisee_code,
      franchisee_name: f.franchisee_name,
      territory: f.territory || null,
      status: f.status,
      reported_sales_minor: 0,
      billed_subtotal_minor: 0,
      billed_tax_minor: 0,
      billed_total_minor: 0,
      collected_minor: 0,
      outstanding_minor: 0,
      overdue_minor: 0,
      invoice_count: 0,
    });
  }

  for (const inv of opts.invoices) {
    if (inv.status === 'VOID') continue;
    if (opts.periodYm && inv.period_ym !== opts.periodYm) continue;
    const bucket = byId.get(inv.franchisee_id);
    if (!bucket) continue;

    bucket.reported_sales_minor += Math.max(0, Math.round(Number(inv.reported_sales_minor || 0)));
    bucket.billed_subtotal_minor += Math.max(0, Math.round(Number(inv.subtotal_minor || 0)));
    bucket.billed_tax_minor += Math.max(0, Math.round(Number(inv.tax_minor || 0)));
    const tot = Math.max(0, Math.round(Number(inv.total_minor || 0)));
    const paid = Math.max(0, Math.min(tot, Math.round(Number(inv.paid_minor || 0))));
    const open = inv.status === 'ISSUED' || inv.status === 'PARTIAL' ? Math.max(0, tot - paid) : 0;
    const isOverdue = open > 0 && Boolean(inv.due_date && inv.due_date < asOf);

    bucket.billed_total_minor += tot;
    bucket.collected_minor += paid;
    bucket.outstanding_minor += open;
    if (isOverdue) bucket.overdue_minor += open;
    bucket.invoice_count += 1;
  }

  const rows = [...byId.values()].sort((a, b) => b.billed_total_minor - a.billed_total_minor);
  const totals = rows.reduce(
    (acc, r) => {
      acc.reported_sales_minor += r.reported_sales_minor;
      acc.billed_subtotal_minor += r.billed_subtotal_minor;
      acc.billed_tax_minor += r.billed_tax_minor;
      acc.billed_total_minor += r.billed_total_minor;
      acc.collected_minor += r.collected_minor;
      acc.outstanding_minor += r.outstanding_minor;
      acc.overdue_minor += r.overdue_minor;
      return acc;
    },
    {
      active_franchisees: opts.franchisees.filter((f) => f.status === 'ACTIVE').length,
      total_franchisees: opts.franchisees.length,
      reported_sales_minor: 0,
      billed_subtotal_minor: 0,
      billed_tax_minor: 0,
      billed_total_minor: 0,
      collected_minor: 0,
      outstanding_minor: 0,
      overdue_minor: 0,
      collection_rate_bps: 0,
    }
  );
  totals.collection_rate_bps =
    totals.billed_total_minor > 0
      ? Math.min(10_000, Math.round((totals.collected_minor * 10_000) / totals.billed_total_minor))
      : 0;

  return {
    period_ym: opts.periodYm || null,
    as_of_date: asOf,
    totals,
    by_franchisee: rows,
  };
}
