import {
  ACCRUED_EXPENSE_CODE,
  CAPITAL_RESERVES_CODE,
  DEFERRED_REVENUE_CODE,
  isValidIsoDate,
  JournalPostingError,
  makeJournalId,
  OWNER_CAPITAL_CODE,
  OWNER_DRAWINGS_CODE,
  PREPAID_EXPENSE_CODE,
  PROVISIONS_LIABILITY_CODE,
  RETAINED_EARNINGS_CODE,
  type AccountingPeriodStatus,
  type CoaAccountPostable,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import {
  computeLineTaxMinor,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';

export interface AccountingCloseRuleRow {
  id: string;
  business_id: string;
  rule_code: string;
  rule_name: string;
  numeric_value: number;
  text_value?: string | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  note?: string | null;
}

export interface PeriodChecklistCounts {
  unreconciled_bank_count: number;
  unreconciled_c2b_count: number;
  unposted_invoices_count: number;
  unposted_expenses_count: number;
  unposted_sales_count: number;
  unapproved_approvals_count: number;
  unapproved_invoices_count: number;
  unapproved_expenses_count: number;
  open_suspense_count: number;
}

export interface PeriodChecklistItem {
  key: string;
  label: string;
  category: 'BANK_RECONCILIATION' | 'UNPOSTED_DOCS' | 'UNAPPROVED_ITEMS' | 'SUSPENSE';
  count: number;
  status: 'PASS' | 'BLOCK' | 'WARN';
  detail: string;
}

export interface PeriodChecklistResult {
  period_ym: string;
  unreconciled_bank_count: number;
  unposted_docs_count: number;
  unapproved_items_count: number;
  open_suspense_count: number;
  blocker_count: number;
  ready_to_close: boolean;
  strict_mode: boolean;
  items: PeriodChecklistItem[];
}

export type ScheduleType = 'ACCRUAL' | 'PREPAYMENT' | 'DEFERRED_REVENUE';
export type ScheduleCadence = 'monthly' | 'quarterly';

export interface GeneratedScheduleLine {
  seq: number;
  period_ym: string;
  release_date: string;
  amount_minor: number;
}

export type ProvisionKind = 'PROVISION' | 'CONTINGENT_LIABILITY' | 'CONTINGENT_ASSET';
export type ProvisionMovementType = 'CREATE' | 'UTILISE' | 'RELEASE';

export type EquityTxType =
  | 'CAPITAL_CONTRIBUTION'
  | 'OWNER_DRAWING'
  | 'RESERVE_TRANSFER'
  | 'RESERVE_RELEASE';

export type PriorPeriodAdjustmentType =
  | 'RETAINED_EARNINGS_RESTATEMENT'
  | 'PRIOR_PERIOD_CORRECTION';

export interface YearEndAccountBalanceRow {
  account_code: string;
  debit_total_minor: number;
  credit_total_minor: number;
}

export function resolveEffectiveCloseRule(
  rules: readonly AccountingCloseRuleRow[],
  ruleCode: string,
  asOfDate: string
): AccountingCloseRuleRow | null {
  const dateKey = String(asOfDate || '').slice(0, 10);
  const matching = rules
    .filter((r) => {
      if (r.rule_code !== ruleCode) return false;
      const isActive = typeof r.active === 'boolean' ? r.active : Number(r.active) !== 0;
      if (!isActive) return false;
      if (r.effective_from && dateKey < r.effective_from.slice(0, 10)) return false;
      if (r.effective_to && dateKey > r.effective_to.slice(0, 10)) return false;
      return true;
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return matching[0] ?? null;
}

export function computeScheduleTaxSplitMinor(opts: {
  grossOrNetMinor: number;
  taxInclusive: boolean;
  taxTyCd: string;
  taxRules: readonly TaxRateRuleRow[];
  asOfDate: string;
}): {
  net_minor: number;
  tax_minor: number;
  total_minor: number;
  rate_bps: number;
  rule_verification_status: string;
} {
  const amount = Math.trunc(Number(opts.grossOrNetMinor || 0));
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Schedule amount_minor must be a positive integer.',
      400
    );
  }
  const rule = resolveEffectiveTaxRule([...opts.taxRules], opts.taxTyCd, opts.asOfDate);
  if (!rule) {
    throw new JournalPostingError(
      'MISSING_SOURCE_REFERENCE',
      `No effective tax rate rule found for tax code '${opts.taxTyCd}' on ${opts.asOfDate}.`,
      400
    );
  }

  const split = computeLineTaxMinor({
    qty: 1,
    unitPriceMinor: amount,
    rateBps: rule.rate_bps,
    taxInclusive: opts.taxInclusive,
  });

  return {
    net_minor: split.taxableMinor,
    tax_minor: split.taxMinor,
    total_minor: split.totalMinor,
    rate_bps: rule.rate_bps,
    rule_verification_status: rule.verification_status,
  };
}

export function evaluateClosingChecklist(opts: {
  periodYm: string;
  counts: PeriodChecklistCounts;
  rules?: readonly AccountingCloseRuleRow[];
  asOfDate?: string;
}): PeriodChecklistResult {
  const asOf = opts.asOfDate || `${opts.periodYm}-28`;
  const strictRule = opts.rules
    ? resolveEffectiveCloseRule(opts.rules, 'REQUIRE_CHECKLIST_ZERO_BLOCKERS', asOf)
    : null;
  const strictMode = strictRule ? Number(strictRule.numeric_value) !== 0 : true;

  const unreconciledBankTotal =
    Math.max(0, Math.trunc(opts.counts.unreconciled_bank_count || 0)) +
    Math.max(0, Math.trunc(opts.counts.unreconciled_c2b_count || 0));

  const unpostedDocsTotal =
    Math.max(0, Math.trunc(opts.counts.unposted_invoices_count || 0)) +
    Math.max(0, Math.trunc(opts.counts.unposted_expenses_count || 0)) +
    Math.max(0, Math.trunc(opts.counts.unposted_sales_count || 0));

  const unapprovedTotal =
    Math.max(0, Math.trunc(opts.counts.unapproved_approvals_count || 0)) +
    Math.max(0, Math.trunc(opts.counts.unapproved_invoices_count || 0)) +
    Math.max(0, Math.trunc(opts.counts.unapproved_expenses_count || 0));

  const openSuspenseTotal = Math.max(0, Math.trunc(opts.counts.open_suspense_count || 0));

  const blockerStatus = (count: number): 'PASS' | 'BLOCK' | 'WARN' => {
    if (count === 0) return 'PASS';
    return strictMode ? 'BLOCK' : 'WARN';
  };

  const items: PeriodChecklistItem[] = [
    {
      key: 'unreconciled_bank_lines',
      label: 'Unreconciled Bank & M-Pesa Lines',
      category: 'BANK_RECONCILIATION',
      count: unreconciledBankTotal,
      status: blockerStatus(unreconciledBankTotal),
      detail: `${opts.counts.unreconciled_bank_count} pending bank/PDQ clearances, ${opts.counts.unreconciled_c2b_count} unclaimed M-Pesa C2B receipts`,
    },
    {
      key: 'unposted_documents',
      label: 'Unposted Approved Documents',
      category: 'UNPOSTED_DOCS',
      count: unpostedDocsTotal,
      status: blockerStatus(unpostedDocsTotal),
      detail: `${opts.counts.unposted_invoices_count} approved supplier invoices, ${opts.counts.unposted_expenses_count} approved expenses, ${opts.counts.unposted_sales_count} unposted sales`,
    },
    {
      key: 'unapproved_items',
      label: 'Pending Approvals & Maker-Checker Queue',
      category: 'UNAPPROVED_ITEMS',
      count: unapprovedTotal,
      status: blockerStatus(unapprovedTotal),
      detail: `${opts.counts.unapproved_approvals_count} approval requests, ${opts.counts.unapproved_invoices_count} pending invoices, ${opts.counts.unapproved_expenses_count} pending expenses`,
    },
    {
      key: 'open_suspense_journals',
      label: 'Uncleared Suspense Entries (2990)',
      category: 'SUSPENSE',
      count: openSuspenseTotal,
      status: openSuspenseTotal === 0 ? 'PASS' : 'WARN',
      detail: `${openSuspenseTotal} unclassified suspense journals awaiting allocation`,
    },
  ];

  const blockerCount = items.filter((i) => i.status === 'BLOCK').length;
  return {
    period_ym: opts.periodYm,
    unreconciled_bank_count: unreconciledBankTotal,
    unposted_docs_count: unpostedDocsTotal,
    unapproved_items_count: unapprovedTotal,
    open_suspense_count: openSuspenseTotal,
    blocker_count: blockerCount,
    ready_to_close: blockerCount === 0,
    strict_mode: strictMode,
    items,
  };
}

export function validatePeriodTransition(opts: {
  currentStatus: AccountingPeriodStatus;
  targetStatus: AccountingPeriodStatus;
  checklist: PeriodChecklistResult;
  forceOverride?: boolean;
}): void {
  if (opts.currentStatus === 'LOCKED' && opts.targetStatus !== 'LOCKED' && !opts.forceOverride) {
    throw new JournalPostingError(
      'PERIOD_LOCKED',
      `Period ${opts.checklist.period_ym} is LOCKED and cannot be reopened without explicit override.`,
      423
    );
  }
  if (
    (opts.targetStatus === 'SOFT_LOCKED' || opts.targetStatus === 'LOCKED') &&
    !opts.checklist.ready_to_close &&
    !opts.forceOverride
  ) {
    throw new JournalPostingError(
      'PERIOD_LOCKED',
      `Closing checklist for ${opts.checklist.period_ym} has ${opts.checklist.blocker_count} blocking item(s): ${opts.checklist.items
        .filter((i) => i.status === 'BLOCK')
        .map((i) => `${i.label} (${i.count})`)
        .join(', ')}.`,
      409
    );
  }
}

export function listFiscalYearPeriods(fiscalYear: number, fyEndMonth = 12): string[] {
  const fy = Math.trunc(fiscalYear);
  const endMonth = Math.max(1, Math.min(12, Math.trunc(fyEndMonth || 12)));
  const periods: string[] = [];
  if (endMonth === 12) {
    for (let m = 1; m <= 12; m += 1) {
      periods.push(`${fy}-${String(m).padStart(2, '0')}`);
    }
    return periods;
  }
  // Non-calendar FY ending in `fy-endMonth`: starts at `(fy - 1)-(endMonth + 1)`
  let curY = fy - 1;
  let curM = endMonth + 1;
  for (let i = 0; i < 12; i += 1) {
    periods.push(`${curY}-${String(curM).padStart(2, '0')}`);
    curM += 1;
    if (curM > 12) {
      curM = 1;
      curY += 1;
    }
  }
  return periods;
}

export function buildAnnualCloseJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  fiscal_year: number;
  close_date: string;
  retained_earnings_account?: string;
  coa: readonly CoaAccountPostable[];
  balances: readonly YearEndAccountBalanceRow[];
  created_by?: string;
  created_at?: string;
}): {
  total_revenue_minor: number;
  total_expense_minor: number;
  net_profit_minor: number;
  journalInput: PostingJournalInput | null;
} {
  if (!isValidIsoDate(opts.close_date)) {
    throw new JournalPostingError('INVALID_DATE', `Invalid close_date '${opts.close_date}'.`, 400);
  }
  const retainedAccount = (opts.retained_earnings_account || RETAINED_EARNINGS_CODE).trim();
  const coaByCode = new Map<string, CoaAccountPostable>(
    opts.coa.map((c) => [c.account_code.trim(), c])
  );
  if (!coaByCode.has(retainedAccount)) {
    throw new JournalPostingError(
      'UNKNOWN_ACCOUNT',
      `Retained earnings account '${retainedAccount}' is missing from COA.`,
      400
    );
  }

  const lines: PostingLineInput[] = [];
  let totalRevenueMinor = 0;
  let totalExpenseMinor = 0;

  const sortedBalances = [...opts.balances].sort((a, b) =>
    a.account_code.localeCompare(b.account_code)
  );

  for (const row of sortedBalances) {
    const acct = coaByCode.get(row.account_code.trim());
    if (!acct) continue;
    const d = Math.trunc(Number(row.debit_total_minor || 0));
    const c = Math.trunc(Number(row.credit_total_minor || 0));

    if (acct.account_type === 'REVENUE') {
      const netCredit = c - d;
      totalRevenueMinor += netCredit;
      if (netCredit > 0) {
        lines.push({
          account_code: acct.account_code,
          debit_minor: netCredit,
          credit_minor: 0,
          line_memo: `FY${opts.fiscal_year} close revenue ${acct.account_code}`,
          dimension_tag: `fy_close:${opts.fiscal_year}`,
        });
      } else if (netCredit < 0) {
        lines.push({
          account_code: acct.account_code,
          debit_minor: 0,
          credit_minor: Math.abs(netCredit),
          line_memo: `FY${opts.fiscal_year} close contra-revenue ${acct.account_code}`,
          dimension_tag: `fy_close:${opts.fiscal_year}`,
        });
      }
    } else if (acct.account_type === 'EXPENSE') {
      const netDebit = d - c;
      totalExpenseMinor += netDebit;
      if (netDebit > 0) {
        lines.push({
          account_code: acct.account_code,
          debit_minor: 0,
          credit_minor: netDebit,
          line_memo: `FY${opts.fiscal_year} close expense ${acct.account_code}`,
          dimension_tag: `fy_close:${opts.fiscal_year}`,
        });
      } else if (netDebit < 0) {
        lines.push({
          account_code: acct.account_code,
          debit_minor: Math.abs(netDebit),
          credit_minor: 0,
          line_memo: `FY${opts.fiscal_year} close expense reversal ${acct.account_code}`,
          dimension_tag: `fy_close:${opts.fiscal_year}`,
        });
      }
    }
  }

  const netProfitMinor = totalRevenueMinor - totalExpenseMinor;

  if (netProfitMinor > 0) {
    lines.push({
      account_code: retainedAccount,
      debit_minor: 0,
      credit_minor: netProfitMinor,
      line_memo: `FY${opts.fiscal_year} net profit rolled to Retained Earnings`,
      dimension_tag: `fy_close:${opts.fiscal_year}`,
    });
  } else if (netProfitMinor < 0) {
    lines.push({
      account_code: retainedAccount,
      debit_minor: Math.abs(netProfitMinor),
      credit_minor: 0,
      line_memo: `FY${opts.fiscal_year} net loss rolled to Retained Earnings`,
      dimension_tag: `fy_close:${opts.fiscal_year}`,
    });
  }

  if (lines.length < 2) {
    return {
      total_revenue_minor: totalRevenueMinor,
      total_expense_minor: totalExpenseMinor,
      net_profit_minor: netProfitMinor,
      journalInput: null,
    };
  }

  return {
    total_revenue_minor: totalRevenueMinor,
    total_expense_minor: totalExpenseMinor,
    net_profit_minor: netProfitMinor,
    journalInput: {
      id: opts.journalId || makeJournalId('j_fy'),
      business_id: opts.business_id,
      legal_entity_id: opts.legal_entity_id,
      branch_id: opts.branch_id || 'main',
      entry_date: opts.close_date,
      source_type: 'YEAR_END_CLOSE',
      source_id: `fy_${opts.fiscal_year}`,
      memo: `Annual Close FY${opts.fiscal_year}: P&L roll to Retained Earnings (${retainedAccount})`,
      entry_kind: 'ADJUSTING',
      created_by: opts.created_by,
      created_at: opts.created_at,
      lines,
    },
  };
}

export function buildPriorPeriodAdjustmentJournalInput(opts: {
  journalId?: string;
  adjustmentId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  target_period_ym: string;
  adjustment_date: string;
  adjustment_type: PriorPeriodAdjustmentType;
  debit_account_code: string;
  credit_account_code: string;
  amount_minor: number;
  description: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  if (!/^\d{4}-\d{2}$/.test(opts.target_period_ym)) {
    throw new JournalPostingError('INVALID_DATE', 'target_period_ym must be YYYY-MM.', 400);
  }
  if (!isValidIsoDate(opts.adjustment_date)) {
    throw new JournalPostingError('INVALID_DATE', 'adjustment_date must be YYYY-MM-DD.', 400);
  }
  const amt = Math.trunc(Number(opts.amount_minor || 0));
  if (!Number.isInteger(amt) || amt <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Prior-period adjustment amount_minor must be a positive integer.',
      400
    );
  }
  const drCode = opts.debit_account_code.trim();
  const crCode = opts.credit_account_code.trim();
  if (!drCode || !crCode || drCode === crCode) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Prior-period adjustment requires two distinct account codes.',
      400
    );
  }
  if (
    opts.adjustment_type === 'RETAINED_EARNINGS_RESTATEMENT' &&
    drCode !== RETAINED_EARNINGS_CODE &&
    crCode !== RETAINED_EARNINGS_CODE
  ) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      `Retained earnings restatement must target ${RETAINED_EARNINGS_CODE}.`,
      400
    );
  }

  return {
    id: opts.journalId || makeJournalId('j_ppa'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.adjustment_date,
    source_type: 'PRIOR_PERIOD_ADJ',
    source_id: opts.adjustmentId,
    memo: `Prior-Period Adj (${opts.target_period_ym}): ${opts.description}`.slice(0, 200),
    entry_kind: 'ADJUSTING',
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: drCode,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `PPA for ${opts.target_period_ym}: ${opts.description}`.slice(0, 140),
        dimension_tag: `prior_period:${opts.target_period_ym}`,
      },
      {
        account_code: crCode,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `PPA for ${opts.target_period_ym}: ${opts.description}`.slice(0, 140),
        dimension_tag: `prior_period:${opts.target_period_ym}`,
      },
    ],
  };
}

export function generateScheduleLines(opts: {
  total_minor: number;
  periods_total: number;
  start_period_ym: string;
  release_day?: number;
  cadence?: ScheduleCadence;
}): GeneratedScheduleLine[] {
  const totalMinor = Math.trunc(Number(opts.total_minor || 0));
  const periods = Math.trunc(Number(opts.periods_total || 0));
  if (!Number.isInteger(totalMinor) || totalMinor <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Schedule total_minor must be a positive integer.',
      400
    );
  }
  if (!Number.isInteger(periods) || periods < 1 || periods > 120) {
    throw new JournalPostingError(
      'INVALID_RECURRING_TEMPLATE',
      'periods_total must be an integer between 1 and 120.',
      400
    );
  }
  if (!/^\d{4}-\d{2}$/.test(opts.start_period_ym)) {
    throw new JournalPostingError('INVALID_DATE', 'start_period_ym must be YYYY-MM.', 400);
  }

  const [startYear, startMonth] = opts.start_period_ym
    .split('-')
    .map((n) => Number.parseInt(n, 10));
  const stepMonths = opts.cadence === 'quarterly' ? 3 : 1;
  const preferredDay = Math.max(1, Math.min(31, Math.trunc(Number(opts.release_day || 28))));

  const base = Math.floor(totalMinor / periods);
  const remainder = totalMinor % periods;
  const out: GeneratedScheduleLine[] = [];

  for (let i = 0; i < periods; i += 1) {
    const totalMonths = startYear * 12 + (startMonth - 1) + i * stepMonths;
    const y = Math.floor(totalMonths / 12);
    const mZero = totalMonths % 12;
    const maxDay = new Date(Date.UTC(y, mZero + 1, 0)).getUTCDate();
    const safeDay = Math.min(preferredDay, maxDay);
    const periodYm = `${y}-${String(mZero + 1).padStart(2, '0')}`;
    const releaseDate = `${periodYm}-${String(safeDay).padStart(2, '0')}`;
    const amt = base + (i < remainder ? 1 : 0);
    if (amt <= 0) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        'Schedule installment minor amount must be positive; reduce periods_total.',
        400
      );
    }
    out.push({
      seq: i + 1,
      period_ym: periodYm,
      release_date: releaseDate,
      amount_minor: amt,
    });
  }

  return out;
}

export function defaultScheduleAccounts(scheduleType: ScheduleType): {
  source_account_code: string;
  recognition_account_code: string;
} {
  if (scheduleType === 'PREPAYMENT') {
    return {
      source_account_code: PREPAID_EXPENSE_CODE,
      recognition_account_code: '5230',
    };
  }
  if (scheduleType === 'DEFERRED_REVENUE') {
    return {
      source_account_code: DEFERRED_REVENUE_CODE,
      recognition_account_code: '4020',
    };
  }
  return {
    source_account_code: ACCRUED_EXPENSE_CODE,
    recognition_account_code: '5230',
  };
}

export function buildScheduleOriginJournalInput(opts: {
  journalId?: string;
  scheduleId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  schedule_type: 'PREPAYMENT' | 'DEFERRED_REVENUE';
  entry_date: string;
  title: string;
  source_account_code: string;
  settlement_account_code: string;
  net_minor: number;
  tax_minor?: number;
  tax_account_code?: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const net = Math.trunc(Number(opts.net_minor || 0));
  const tax = Math.max(0, Math.trunc(Number(opts.tax_minor || 0)));
  const total = net + tax;
  if (net <= 0 || total <= 0) {
    throw new JournalPostingError('UNBALANCED_JOURNAL', 'Schedule amount must be positive.', 400);
  }
  const lines: PostingLineInput[] = [];

  if (opts.schedule_type === 'PREPAYMENT') {
    lines.push({
      account_code: opts.source_account_code.trim(),
      debit_minor: net,
      credit_minor: 0,
      line_memo: `Prepayment capitalized: ${opts.title}`.slice(0, 140),
      dimension_tag: `schedule:${opts.scheduleId}`,
    });
    if (tax > 0) {
      lines.push({
        account_code: (opts.tax_account_code || '1350').trim(),
        debit_minor: tax,
        credit_minor: 0,
        line_memo: `Input VAT on prepayment: ${opts.title}`.slice(0, 140),
        dimension_tag: `schedule:${opts.scheduleId}`,
      });
    }
    lines.push({
      account_code: opts.settlement_account_code.trim(),
      debit_minor: 0,
      credit_minor: total,
      line_memo: `Prepayment settlement: ${opts.title}`.slice(0, 140),
      dimension_tag: `schedule:${opts.scheduleId}`,
    });
  } else {
    lines.push({
      account_code: opts.settlement_account_code.trim(),
      debit_minor: total,
      credit_minor: 0,
      line_memo: `Advance receipt for deferred revenue: ${opts.title}`.slice(0, 140),
      dimension_tag: `schedule:${opts.scheduleId}`,
    });
    lines.push({
      account_code: opts.source_account_code.trim(),
      debit_minor: 0,
      credit_minor: net,
      line_memo: `Deferred revenue recorded: ${opts.title}`.slice(0, 140),
      dimension_tag: `schedule:${opts.scheduleId}`,
    });
    if (tax > 0) {
      lines.push({
        account_code: (opts.tax_account_code || '2100').trim(),
        debit_minor: 0,
        credit_minor: tax,
        line_memo: `Output VAT on advance receipt: ${opts.title}`.slice(0, 140),
        dimension_tag: `schedule:${opts.scheduleId}`,
      });
    }
  }

  return {
    id: opts.journalId || makeJournalId('j_sch0'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: opts.schedule_type,
    source_id: opts.scheduleId,
    memo: `${opts.schedule_type} origin: ${opts.title}`.slice(0, 200),
    entry_kind: 'STANDARD',
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
}

export function buildScheduleReleaseJournalInput(opts: {
  journalId?: string;
  scheduleId: string;
  lineId: string;
  seq: number;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  schedule_type: ScheduleType;
  title: string;
  source_account_code: string;
  recognition_account_code: string;
  release_date: string;
  amount_minor: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = Math.trunc(Number(opts.amount_minor || 0));
  if (!Number.isInteger(amt) || amt <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Schedule release amount_minor must be a positive integer.',
      400
    );
  }
  if (!isValidIsoDate(opts.release_date)) {
    throw new JournalPostingError('INVALID_DATE', `Invalid release_date '${opts.release_date}'.`, 400);
  }

  const src = opts.source_account_code.trim();
  const rec = opts.recognition_account_code.trim();
  let lines: PostingLineInput[];

  if (opts.schedule_type === 'DEFERRED_REVENUE') {
    // Release unearned liability -> recognize revenue
    lines = [
      {
        account_code: src,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Deferred revenue release #${opts.seq}: ${opts.title}`.slice(0, 140),
        dimension_tag: `schedule:${opts.scheduleId}`,
      },
      {
        account_code: rec,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Revenue recognized #${opts.seq}: ${opts.title}`.slice(0, 140),
        dimension_tag: `schedule:${opts.scheduleId}`,
      },
    ];
  } else {
    // ACCRUAL: Dr Expense / Cr Accrued Payable
    // PREPAYMENT: Dr Expense / Cr Prepaid Asset
    lines = [
      {
        account_code: rec,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `${opts.schedule_type} expense release #${opts.seq}: ${opts.title}`.slice(0, 140),
        dimension_tag: `schedule:${opts.scheduleId}`,
      },
      {
        account_code: src,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `${opts.schedule_type} balance update #${opts.seq}: ${opts.title}`.slice(0, 140),
        dimension_tag: `schedule:${opts.scheduleId}`,
      },
    ];
  }

  return {
    id: opts.journalId || makeJournalId('j_srel'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.release_date,
    source_type: opts.schedule_type,
    source_id: `${opts.scheduleId}:${opts.lineId}`,
    memo: `${opts.schedule_type} release #${opts.seq}: ${opts.title}`.slice(0, 200),
    entry_kind: 'ADJUSTING',
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
}

export function shouldRecognizeProvisionOnBalanceSheet(opts: {
  kind: ProvisionKind;
  probability_bps: number;
  rules?: readonly AccountingCloseRuleRow[];
  asOfDate: string;
}): boolean {
  if (opts.kind !== 'PROVISION') return false;
  const thresholdRule = opts.rules
    ? resolveEffectiveCloseRule(opts.rules, 'PROVISION_RECOGNITION_MIN_BPS', opts.asOfDate)
    : null;
  const minBps = thresholdRule ? Math.trunc(Number(thresholdRule.numeric_value)) : 5000;
  return Math.trunc(Number(opts.probability_bps || 0)) > minBps;
}

export function buildProvisionMovementJournalInput(opts: {
  journalId?: string;
  provisionId: string;
  movementId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  movement_type: ProvisionMovementType;
  provision_title: string;
  provision_account_code?: string;
  expense_account_code?: string;
  counterpart_account_code?: string;
  amount_minor: number;
  remaining_minor?: number;
  movement_date: string;
  memo?: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = Math.trunc(Number(opts.amount_minor || 0));
  if (!Number.isInteger(amt) || amt <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Provision movement amount_minor must be a positive integer.',
      400
    );
  }
  if (!isValidIsoDate(opts.movement_date)) {
    throw new JournalPostingError('INVALID_DATE', `Invalid movement_date '${opts.movement_date}'.`, 400);
  }

  const provAcct = (opts.provision_account_code || PROVISIONS_LIABILITY_CODE).trim();
  const expAcct = (opts.expense_account_code || '5230').trim();
  const counterpart = (opts.counterpart_account_code || expAcct).trim();

  if (opts.movement_type === 'UTILISE' || opts.movement_type === 'RELEASE') {
    const remaining = Math.trunc(Number(opts.remaining_minor ?? 0));
    if (amt > remaining) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        `Cannot ${opts.movement_type.toLowerCase()} ${amt} minor units when only ${remaining} minor units remain on provision.`,
        409
      );
    }
  }

  let lines: PostingLineInput[];
  if (opts.movement_type === 'CREATE') {
    lines = [
      {
        account_code: expAcct,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Provision recognized: ${opts.provision_title}`.slice(0, 140),
        dimension_tag: `provision:${opts.provisionId}`,
      },
      {
        account_code: provAcct,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Provision liability: ${opts.provision_title}`.slice(0, 140),
        dimension_tag: `provision:${opts.provisionId}`,
      },
    ];
  } else if (opts.movement_type === 'UTILISE') {
    lines = [
      {
        account_code: provAcct,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Provision utilised: ${opts.provision_title}`.slice(0, 140),
        dimension_tag: `provision:${opts.provisionId}`,
      },
      {
        account_code: counterpart,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Settlement for provision: ${opts.provision_title}`.slice(0, 140),
        dimension_tag: `provision:${opts.provisionId}`,
      },
    ];
  } else {
    // RELEASE unused provision back to expense/income counterpart
    lines = [
      {
        account_code: provAcct,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Unused provision released: ${opts.provision_title}`.slice(0, 140),
        dimension_tag: `provision:${opts.provisionId}`,
      },
      {
        account_code: counterpart,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Provision reversal credit: ${opts.provision_title}`.slice(0, 140),
        dimension_tag: `provision:${opts.provisionId}`,
      },
    ];
  }

  return {
    id: opts.journalId || makeJournalId('j_prov'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.movement_date,
    source_type: 'PROVISION',
    source_id: `${opts.provisionId}:${opts.movementId}`,
    memo: (opts.memo || `Provision ${opts.movement_type}: ${opts.provision_title}`).slice(0, 200),
    entry_kind: 'ADJUSTING',
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
}

export function buildEquityTransactionJournalInput(opts: {
  journalId?: string;
  txId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  tx_type: EquityTxType;
  equity_account_code?: string;
  counterpart_account_code?: string;
  amount_minor: number;
  tx_date: string;
  stakeholder_name?: string;
  memo: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const amt = Math.trunc(Number(opts.amount_minor || 0));
  if (!Number.isInteger(amt) || amt <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Equity transaction amount_minor must be a positive integer.',
      400
    );
  }
  if (!isValidIsoDate(opts.tx_date)) {
    throw new JournalPostingError('INVALID_DATE', `Invalid tx_date '${opts.tx_date}'.`, 400);
  }

  let eqAcct = (opts.equity_account_code || '').trim();
  let counterAcct = (opts.counterpart_account_code || '').trim();

  if (opts.tx_type === 'CAPITAL_CONTRIBUTION') {
    eqAcct = eqAcct || OWNER_CAPITAL_CODE;
    counterAcct = counterAcct || '1030';
    return {
      id: opts.journalId || makeJournalId('j_eq'),
      business_id: opts.business_id,
      legal_entity_id: opts.legal_entity_id,
      branch_id: opts.branch_id || 'main',
      entry_date: opts.tx_date,
      source_type: 'EQUITY',
      source_id: opts.txId,
      memo: opts.memo.slice(0, 200),
      entry_kind: 'STANDARD',
      created_by: opts.created_by,
      created_at: opts.created_at,
      lines: [
        {
          account_code: counterAcct,
          debit_minor: amt,
          credit_minor: 0,
          line_memo: `Capital injection${opts.stakeholder_name ? ` (${opts.stakeholder_name})` : ''}`.slice(0, 140),
          dimension_tag: `equity:capital`,
        },
        {
          account_code: eqAcct,
          debit_minor: 0,
          credit_minor: amt,
          line_memo: opts.memo.slice(0, 140),
          dimension_tag: `equity:capital`,
        },
      ],
    };
  }

  if (opts.tx_type === 'OWNER_DRAWING') {
    eqAcct = eqAcct || OWNER_DRAWINGS_CODE;
    counterAcct = counterAcct || '1010';
    return {
      id: opts.journalId || makeJournalId('j_eq'),
      business_id: opts.business_id,
      legal_entity_id: opts.legal_entity_id,
      branch_id: opts.branch_id || 'main',
      entry_date: opts.tx_date,
      source_type: 'EQUITY',
      source_id: opts.txId,
      memo: opts.memo.slice(0, 200),
      entry_kind: 'STANDARD',
      created_by: opts.created_by,
      created_at: opts.created_at,
      lines: [
        {
          account_code: eqAcct,
          debit_minor: amt,
          credit_minor: 0,
          line_memo: `Owner drawings${opts.stakeholder_name ? ` (${opts.stakeholder_name})` : ''}`.slice(0, 140),
          dimension_tag: `equity:drawings`,
        },
        {
          account_code: counterAcct,
          debit_minor: 0,
          credit_minor: amt,
          line_memo: opts.memo.slice(0, 140),
          dimension_tag: `equity:drawings`,
        },
      ],
    };
  }

  if (opts.tx_type === 'RESERVE_TRANSFER') {
    eqAcct = eqAcct || CAPITAL_RESERVES_CODE;
    counterAcct = counterAcct || RETAINED_EARNINGS_CODE;
    return {
      id: opts.journalId || makeJournalId('j_eq'),
      business_id: opts.business_id,
      legal_entity_id: opts.legal_entity_id,
      branch_id: opts.branch_id || 'main',
      entry_date: opts.tx_date,
      source_type: 'EQUITY',
      source_id: opts.txId,
      memo: opts.memo.slice(0, 200),
      entry_kind: 'ADJUSTING',
      created_by: opts.created_by,
      created_at: opts.created_at,
      lines: [
        {
          account_code: counterAcct,
          debit_minor: amt,
          credit_minor: 0,
          line_memo: `Transfer to reserve (${eqAcct})`.slice(0, 140),
          dimension_tag: `equity:reserve`,
        },
        {
          account_code: eqAcct,
          debit_minor: 0,
          credit_minor: amt,
          line_memo: opts.memo.slice(0, 140),
          dimension_tag: `equity:reserve`,
        },
      ],
    };
  }

  // RESERVE_RELEASE
  eqAcct = eqAcct || CAPITAL_RESERVES_CODE;
  counterAcct = counterAcct || RETAINED_EARNINGS_CODE;
  return {
    id: opts.journalId || makeJournalId('j_eq'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.tx_date,
    source_type: 'EQUITY',
    source_id: opts.txId,
    memo: opts.memo.slice(0, 200),
    entry_kind: 'ADJUSTING',
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: eqAcct,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Release from reserve (${eqAcct})`.slice(0, 140),
        dimension_tag: `equity:reserve`,
      },
      {
        account_code: counterAcct,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: opts.memo.slice(0, 140),
        dimension_tag: `equity:reserve`,
      },
    ],
  };
}
