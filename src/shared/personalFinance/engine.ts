import { buildBalancedJournalEntry, periodYmFromDate } from '../erpAccounting.ts';
import type { PostingJournalInput } from '../accounting/posting.ts';
import type { CoaAccount, JournalEntryRecord, Purchase, SubscriptionRecord } from '../types.ts';
import type {
  BillCadence,
  BillReminder,
  CategorisationResult,
  CategoryRule,
  DebtAccount,
  DebtPayoffPerDebt,
  DebtPayoffProjection,
  DebtPayoffSchedulePoint,
  DetectedRecurringPayment,
  EffectiveFinanceRule,
  MonthlyForecastBucket,
  MonthlySpendingForecast,
  PersonalFinanceDatasetPayload,
  PersonalFinanceInsightsResult,
  PersonalFinanceRuleKey,
  PersonalInflationItem,
  PersonalInflationReport,
  PersonalTransaction,
  PersonalTransactionKind,
  PersonalWallet,
  RecurringBill,
  ResolvedFinancePolicy,
  SharedBudget,
  SpendingAnomalyAlert,
  WalletType,
} from './types.ts';

const MS_PER_DAY = 86_400_000;

export const PERSONAL_FINANCE_EXPENSE_CATEGORIES: readonly string[] = [
  'Groceries & Pantry',
  'Utilities & Airtime',
  'Transport & Fuel',
  'Rent & Housing',
  'Health & Pharmacy',
  'Cleaning & Home',
  'Dining & Takeaways',
  'Education & Books',
  'Clothing & Personal',
  'Subscriptions',
  'Savings & Chamas',
  'Debt Service',
  'Miscellaneous',
];

export const PERSONAL_FINANCE_INCOME_CATEGORIES: readonly string[] = [
  'Salary & Wages',
  'Business Draw',
  'Side Hustle & Freelance',
  'SACCO Dividend & Interest',
  'Gift & Refund',
  'Other Income',
];

export const WALLET_COA_CODE_MAP: Record<WalletType, string> = {
  cash: '1010',
  mpesa: '1020',
  bank: '1030',
  sacco: '1040',
};

export const PF_SAVINGS_RESERVE_CODE = '1050';
export const PF_DEBT_LIABILITY_CODE = '2010';
export const PF_OPENING_EQUITY_CODE = '3010';
export const PF_INCOME_ACCOUNT_CODE = '4010';
export const PF_EXPENSE_ACCOUNT_CODE = '5230';
export const PF_INTEREST_EXPENSE_CODE = '5270';

export function kesToMinorInt(kes: number): number {
  const n = Number(kes || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function minorIntToKes(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function addIsoDays(isoDate: string, days: number): string {
  const clean = String(isoDate || '').slice(0, 10);
  const baseMs = Date.parse(`${clean}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) {
    return new Date(Date.now() + days * MS_PER_DAY).toISOString().slice(0, 10);
  }
  return new Date(baseMs + days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function diffIsoDays(fromIso: string, toIso: string): number {
  const a = Date.parse(`${String(fromIso || '').slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${String(toIso || '').slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / MS_PER_DAY);
}

export function addMonthsIso(isoDate: string, months: number): string {
  const clean = String(isoDate || '').slice(0, 10);
  const parts = clean.split('-').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return addIsoDays(clean, months * 30);
  }
  const [y, m, d] = parts;
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const daysInTarget = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const safeDay = Math.min(d, daysInTarget);
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), safeDay))
    .toISOString()
    .slice(0, 10);
}

export function computeNextBillDueDate(currentDate: string, cadence: BillCadence): string {
  const base = String(currentDate || '').slice(0, 10);
  if (cadence === 'WEEKLY') return addIsoDays(base, 7);
  if (cadence === 'BIWEEKLY') return addIsoDays(base, 14);
  if (cadence === 'QUARTERLY') return addMonthsIso(base, 3);
  if (cadence === 'YEARLY') return addMonthsIso(base, 12);
  return addMonthsIso(base, 1);
}

/**
 * Seeds a clean Personal Finance Chart of Accounts compatible with `erpAccounting.ts`
 * and `accounting/posting.ts`.
 */
export function seedPersonalFinanceCoa(coaBusinessId: string): CoaAccount[] {
  const defs: Array<{
    account_code: string;
    name: string;
    account_type: CoaAccount['account_type'];
    normal_side: CoaAccount['normal_side'];
    subtype: string;
    system_role?: string;
  }> = [
    { account_code: '1010', name: 'Household Cash Wallet', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash', system_role: 'cash' },
    { account_code: '1020', name: 'Personal M-Pesa Wallet', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash', system_role: 'mpesa' },
    { account_code: '1030', name: 'Personal Bank Account', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash', system_role: 'bank' },
    { account_code: '1040', name: 'SACCO Savings & FOSA Account', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash' },
    { account_code: PF_SAVINGS_RESERVE_CODE, name: 'Earmarked Savings Goals Reserve', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'savings_goal' },
    { account_code: PF_DEBT_LIABILITY_CODE, name: 'Personal Loans & Debt Obligations', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'payable', system_role: 'payables' },
    { account_code: '2990', name: 'Suspense Clearing', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'suspense', system_role: 'suspense' },
    { account_code: PF_OPENING_EQUITY_CODE, name: 'Household Opening Net Worth', account_type: 'EQUITY', normal_side: 'CREDIT', subtype: 'capital', system_role: 'capital' },
    { account_code: PF_INCOME_ACCOUNT_CODE, name: 'Household & Personal Income', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'income', system_role: 'sales' },
    { account_code: PF_EXPENSE_ACCOUNT_CODE, name: 'Household Living & Consumption Expenses', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'operating_expense', system_role: 'operating_expense' },
    { account_code: PF_INTEREST_EXPENSE_CODE, name: 'Loan Interest & Finance Charges', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'finance_cost' },
  ];

  return defs.map((d) => ({
    business_id: coaBusinessId,
    account_code: d.account_code,
    name: d.name,
    account_type: d.account_type,
    normal_side: d.normal_side,
    normal_balance: d.normal_side,
    parent_code: null,
    level: 3,
    subtype: d.subtype,
    vertical_tag: 'personal_finance',
    tags: ['personal_finance'],
    system_role: d.system_role ?? null,
    is_system: true,
    active: true,
    is_postable: true,
  }));
}

export function buildPersonalFinanceJournalInput(opts: {
  journalId: string;
  coaBusinessId: string;
  txId: string;
  txDate: string;
  kind: PersonalTransactionKind;
  amountMinor: number;
  wallet: Pick<PersonalWallet, 'id' | 'name' | 'coa_account_code' | 'wallet_type'>;
  counterpartyWallet?: Pick<PersonalWallet, 'id' | 'name' | 'coa_account_code' | 'wallet_type'> | null;
  category: string;
  merchantOrSource: string;
  principalMinor?: number;
  interestMinor?: number;
  actorUid?: string;
  createdAt?: string;
}): PostingJournalInput {
  const amt = Math.trunc(Number(opts.amountMinor || 0));
  if (!Number.isInteger(amt) || amt <= 0) {
    throw new Error('Personal finance journal amount_minor must be a positive integer.');
  }
  const walletCode = opts.wallet.coa_account_code || WALLET_COA_CODE_MAP[opts.wallet.wallet_type] || '1010';
  const createdAt = opts.createdAt || new Date().toISOString();
  const tag = `pf:${opts.kind}:${opts.category}`.slice(0, 80);

  let sourceType: PostingJournalInput['source_type'] = 'MANUAL';
  let memo = `${opts.kind}: ${opts.merchantOrSource}`.slice(0, 200);
  const lines: PostingJournalInput['lines'] = [];

  if (opts.kind === 'income') {
    sourceType = 'MANUAL';
    memo = `Income · ${opts.merchantOrSource} (${opts.category})`.slice(0, 200);
    lines.push(
      {
        account_code: walletCode,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Receipt into ${opts.wallet.name}`,
        dimension_tag: tag,
      },
      {
        account_code: PF_INCOME_ACCOUNT_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `${opts.category} · ${opts.merchantOrSource}`,
        dimension_tag: tag,
      }
    );
  } else if (opts.kind === 'expense' || opts.kind === 'bill_payment') {
    sourceType = opts.kind === 'bill_payment' ? 'RECURRING' : 'EXPENSE';
    memo = `${opts.kind === 'bill_payment' ? 'Bill Paid' : 'Expense'} · ${opts.merchantOrSource} (${opts.category})`.slice(0, 200);
    lines.push(
      {
        account_code: PF_EXPENSE_ACCOUNT_CODE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `${opts.category} · ${opts.merchantOrSource}`,
        dimension_tag: tag,
      },
      {
        account_code: walletCode,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Paid from ${opts.wallet.name}`,
        dimension_tag: tag,
      }
    );
  } else if (opts.kind === 'transfer') {
    const destWallet = opts.counterpartyWallet;
    if (!destWallet) {
      throw new Error('Transfer requires a counterparty_wallet.');
    }
    const destCode =
      destWallet.coa_account_code || WALLET_COA_CODE_MAP[destWallet.wallet_type] || '1010';
    sourceType = 'MANUAL';
    memo = `Wallet Transfer · ${opts.wallet.name} -> ${destWallet.name}`.slice(0, 200);
    lines.push(
      {
        account_code: destCode,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Transfer in (${destWallet.name})`,
        dimension_tag: `pf:transfer:to:${destWallet.id}`.slice(0, 80),
      },
      {
        account_code: walletCode,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Transfer out (${opts.wallet.name})`,
        dimension_tag: `pf:transfer:from:${opts.wallet.id}`.slice(0, 80),
      }
    );
  } else if (opts.kind === 'goal_contribution') {
    sourceType = 'MANUAL';
    memo = `Savings Goal Contribution · ${opts.merchantOrSource}`.slice(0, 200);
    lines.push(
      {
        account_code: PF_SAVINGS_RESERVE_CODE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Earmarked to ${opts.merchantOrSource}`,
        dimension_tag: tag,
      },
      {
        account_code: walletCode,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Funded from ${opts.wallet.name}`,
        dimension_tag: tag,
      }
    );
  } else if (opts.kind === 'goal_withdrawal') {
    sourceType = 'MANUAL';
    memo = `Savings Goal Withdrawal · ${opts.merchantOrSource}`.slice(0, 200);
    lines.push(
      {
        account_code: walletCode,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Returned to ${opts.wallet.name}`,
        dimension_tag: tag,
      },
      {
        account_code: PF_SAVINGS_RESERVE_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Withdrawn from ${opts.merchantOrSource}`,
        dimension_tag: tag,
      }
    );
  } else if (opts.kind === 'debt_payment') {
    sourceType = 'AP_PAYMENT';
    memo = `Debt Payment · ${opts.merchantOrSource}`.slice(0, 200);
    const interest = Math.max(0, Math.min(amt, Math.trunc(Number(opts.interestMinor || 0))));
    const principal = Math.max(0, amt - interest);
    if (principal > 0) {
      lines.push({
        account_code: PF_DEBT_LIABILITY_CODE,
        debit_minor: principal,
        credit_minor: 0,
        line_memo: `Principal reduction (${opts.merchantOrSource})`,
        dimension_tag: tag,
      });
    }
    if (interest > 0) {
      lines.push({
        account_code: PF_INTEREST_EXPENSE_CODE,
        debit_minor: interest,
        credit_minor: 0,
        line_memo: `Interest charge (${opts.merchantOrSource})`,
        dimension_tag: tag,
      });
    }
    lines.push({
      account_code: walletCode,
      debit_minor: 0,
      credit_minor: amt,
      line_memo: `Debt payment from ${opts.wallet.name}`,
      dimension_tag: tag,
    });
  }

  return {
    id: opts.journalId,
    business_id: opts.coaBusinessId,
    branch_id: 'main',
    entry_date: opts.txDate.slice(0, 10),
    source_type: sourceType,
    source_id: opts.txId,
    memo,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actorUid,
    created_at: createdAt,
    lines,
  };
}

export function buildPersonalFinanceBalancedEntry(opts: {
  journalId: string;
  coaBusinessId: string;
  txId: string;
  txDate: string;
  kind: PersonalTransactionKind;
  amountMinor: number;
  wallet: Pick<PersonalWallet, 'id' | 'name' | 'coa_account_code' | 'wallet_type'>;
  counterpartyWallet?: Pick<PersonalWallet, 'id' | 'name' | 'coa_account_code' | 'wallet_type'> | null;
  category: string;
  merchantOrSource: string;
  principalMinor?: number;
  interestMinor?: number;
  actorUid?: string;
  createdAt?: string;
}): JournalEntryRecord {
  const input = buildPersonalFinanceJournalInput(opts);
  return buildBalancedJournalEntry({
    id: input.id || opts.journalId,
    business_id: input.business_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    currency: input.currency,
    fx_rate: input.fx_rate,
    created_by: input.created_by,
    created_at: input.created_at,
    lines: input.lines.map((ln) => ({
      account_code: ln.account_code,
      debit_kes: minorIntToKes(ln.debit_minor || 0),
      credit_kes: minorIntToKes(ln.credit_minor || 0),
      line_memo: ln.line_memo,
      dimension_tag: ln.dimension_tag,
    })),
  });
}

export function resolvePersonalFinancePolicy(
  rules: readonly EffectiveFinanceRule[],
  householdId: string,
  asOfDate: string
): ResolvedFinancePolicy {
  const iso = String(asOfDate || new Date().toISOString()).slice(0, 10);
  const pickRule = (key: PersonalFinanceRuleKey, fallback: number): { value: number; unverified: boolean } => {
    const active = rules
      .filter(
        (r) =>
          r.rule_key === key &&
          r.effective_from <= iso &&
          (!r.effective_to || r.effective_to >= iso) &&
          (r.household_id === householdId || r.household_id === '__default__')
      )
      .sort((a, b) => {
        if (a.household_id !== b.household_id) {
          return a.household_id === householdId ? -1 : 1;
        }
        return b.effective_from.localeCompare(a.effective_from);
      });
    if (active.length === 0) {
      return { value: fallback, unverified: true };
    }
    const chosen = active[0];
    return {
      value: Math.trunc(Number(chosen.value_int)),
      unverified: chosen.verification_status === 'NEEDS_VERIFICATION',
    };
  };

  const anomZ = pickRule('ANOMALY_Z_THRESHOLD_BPS', 20000);
  const anomMin = pickRule('ANOMALY_MIN_HISTORY_COUNT', 3);
  const recTol = pickRule('RECURRING_AMOUNT_TOLERANCE_BPS', 1500);
  const forecastDays = pickRule('FORECAST_LOOKBACK_DAYS', 90);
  const budgetWarn = pickRule('BUDGET_ALERT_DEFAULT_BPS', 8000);
  const inflationSpan = pickRule('INFLATION_MIN_SPAN_DAYS', 14);

  return {
    anomaly_z_threshold_bps: clampInt(anomZ.value, 10500, 50000),
    anomaly_min_history_count: clampInt(anomMin.value, 2, 24),
    recurring_amount_tolerance_bps: clampInt(recTol.value, 100, 5000),
    forecast_lookback_days: clampInt(forecastDays.value, 14, 365),
    budget_alert_default_bps: clampInt(budgetWarn.value, 3000, 9900),
    inflation_min_span_days: clampInt(inflationSpan.value, 1, 180),
    has_unverified_rules:
      anomZ.unverified ||
      anomMin.unverified ||
      recTol.unverified ||
      forecastDays.unverified ||
      budgetWarn.unverified ||
      inflationSpan.unverified,
  };
}

const KEYWORD_CATEGORY_HINTS: ReadonlyArray<{
  kind: 'expense' | 'income';
  keywords: readonly string[];
  category: string;
}> = [
  { kind: 'income', keywords: ['salary', 'payroll', 'payday', 'stipend', 'wages'], category: 'Salary & Wages' },
  { kind: 'income', keywords: ['dividend', 'sacco', 'interest', 'yield'], category: 'SACCO Dividend & Interest' },
  { kind: 'income', keywords: ['freelance', 'client', 'consulting', 'gig', 'side hustle'], category: 'Side Hustle & Freelance' },
  { kind: 'income', keywords: ['refund', 'cashback', 'gift'], category: 'Gift & Refund' },
  { kind: 'expense', keywords: ['kplc', 'kenya power', 'token', 'electricity', 'water', 'nairobi water', 'airtime', 'safaricom', 'airtel', 'zuku', 'fibre', 'wifi'], category: 'Utilities & Airtime' },
  { kind: 'expense', keywords: ['naivas', 'carrefour', 'quickmart', 'chandarana', 'cleanshelf', 'milk', 'bread', 'unga', 'sugar', 'rice', 'cooking oil', 'tomato', 'grocery', 'supermarket', 'mama mboga'], category: 'Groceries & Pantry' },
  { kind: 'expense', keywords: ['uber', 'bolt', 'little', 'matatu', 'bus', 'sgr', 'fuel', 'petrol', 'diesel', 'totalenergies', 'shell', 'rubis', 'boda'], category: 'Transport & Fuel' },
  { kind: 'expense', keywords: ['rent', 'landlord', 'service charge', 'mortgage', 'house'], category: 'Rent & Housing' },
  { kind: 'expense', keywords: ['pharmacy', 'chemist', 'goodlife', 'clinic', 'hospital', 'doctor', 'medicine', 'nhif', 'sha'], category: 'Health & Pharmacy' },
  { kind: 'expense', keywords: ['omo', 'ariel', 'detergent', 'soap', 'bleach', 'tissue', 'cleaning'], category: 'Cleaning & Home' },
  { kind: 'expense', keywords: ['java', 'kfc', 'artcaffe', 'chicken inn', 'restaurant', 'cafe', 'lunch', 'dinner'], category: 'Dining & Takeaways' },
  { kind: 'expense', keywords: ['school', 'fees', 'tuition', 'textbook', 'bookshop', 'stationery'], category: 'Education & Books' },
  { kind: 'expense', keywords: ['netflix', 'showmax', 'spotify', 'youtube', 'icloud', 'subscription', 'dstv', 'gotv'], category: 'Subscriptions' },
  { kind: 'expense', keywords: ['chama', 'savings', 'mmf', 'goal'], category: 'Savings & Chamas' },
  { kind: 'expense', keywords: ['tala', 'branch', 'mshwari', 'fuliza', 'kcb mpesa', 'loan'], category: 'Debt Service' },
];

export function normalizeMatchText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function categoriseTransaction(opts: {
  merchant_or_source: string;
  item_name?: string | null;
  notes?: string | null;
  kind: 'expense' | 'income';
  rules: readonly CategoryRule[];
  explicit_category?: string | null;
}): CategorisationResult {
  const explicit = String(opts.explicit_category || '').trim();
  if (explicit && explicit !== 'Auto') {
    return { category: explicit, source: 'manual', rule_id: null, confidence: 1 };
  }

  const haystack = normalizeMatchText(
    [opts.merchant_or_source, opts.item_name, opts.notes].filter(Boolean).join(' ')
  );

  const sortedRules = [...opts.rules]
    .filter((r) => Boolean(r.active) && (r.tx_kind === 'any' || r.tx_kind === opts.kind))
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (b.confidence_hits !== a.confidence_hits) return b.confidence_hits - a.confidence_hits;
      const specRank = (t: CategoryRule['match_type']) =>
        t === 'exact' ? 3 : t === 'starts_with' ? 2 : 1;
      return specRank(b.match_type) - specRank(a.match_type);
    });

  for (const rule of sortedRules) {
    const pat = normalizeMatchText(rule.pattern);
    if (!pat) continue;
    let matched = false;
    if (rule.match_type === 'exact') {
      matched = haystack === pat || normalizeMatchText(opts.merchant_or_source) === pat;
    } else if (rule.match_type === 'starts_with') {
      matched =
        haystack.startsWith(pat) || normalizeMatchText(opts.merchant_or_source).startsWith(pat);
    } else {
      matched = haystack.includes(pat);
    }
    if (matched) {
      return {
        category: rule.category,
        source: 'learned_rule',
        rule_id: rule.id,
        confidence: Math.min(0.99, 0.75 + Math.min(20, rule.confidence_hits) * 0.01),
      };
    }
  }

  for (const hint of KEYWORD_CATEGORY_HINTS) {
    if (hint.kind !== opts.kind) continue;
    if (hint.keywords.some((kw) => haystack.includes(kw))) {
      return { category: hint.category, source: 'keyword', rule_id: null, confidence: 0.72 };
    }
  }

  return {
    category: opts.kind === 'income' ? 'Other Income' : 'Miscellaneous',
    source: 'keyword',
    rule_id: null,
    confidence: 0.35,
  };
}

export function learnRuleFromMerchantCategory(opts: {
  existingRules: readonly CategoryRule[];
  merchant_or_source: string;
  tx_kind: 'expense' | 'income';
  chosen_category: string;
  was_override: boolean;
}): {
  matchedRuleId?: string;
  pattern: string;
  match_type: CategoryRule['match_type'];
  tx_kind: 'expense' | 'income';
  category: string;
  priority: number;
  confidence_hits: number;
  learned_from_corrections: number;
} | null {
  const cleanMerchant = String(opts.merchant_or_source || '').trim();
  const norm = normalizeMatchText(cleanMerchant);
  if (!norm || norm.length < 2 || !opts.chosen_category.trim()) return null;

  const existing = opts.existingRules.find(
    (r) =>
      normalizeMatchText(r.pattern) === norm &&
      (r.tx_kind === opts.tx_kind || r.tx_kind === 'any')
  );

  if (existing) {
    return {
      matchedRuleId: existing.id,
      pattern: cleanMerchant.slice(0, 80),
      match_type: existing.match_type,
      tx_kind: opts.tx_kind,
      category: opts.chosen_category.trim(),
      priority: existing.category === opts.chosen_category.trim() ? existing.priority : existing.priority + 10,
      confidence_hits: existing.confidence_hits + 1,
      learned_from_corrections: existing.learned_from_corrections + (opts.was_override ? 1 : 0),
    };
  }

  return {
    pattern: cleanMerchant.slice(0, 80),
    match_type: 'contains',
    tx_kind: opts.tx_kind,
    category: opts.chosen_category.trim(),
    priority: opts.was_override ? 120 : 100,
    confidence_hits: 1,
    learned_from_corrections: opts.was_override ? 1 : 0,
  };
}

export function computeBillReminders(
  bills: readonly RecurringBill[],
  asOfDate: string
): BillReminder[] {
  const today = String(asOfDate || new Date().toISOString()).slice(0, 10);
  const reminders: BillReminder[] = [];
  for (const b of bills) {
    if (b.status !== 'ACTIVE') continue;
    const days = diffIsoDays(today, b.next_due_date);
    const band: BillReminder['status_band'] =
      days < 0 ? 'OVERDUE' : days <= Math.max(1, Number(b.reminder_days_before || 3)) ? 'DUE_SOON' : 'UPCOMING';
    reminders.push({
      bill_id: b.id,
      title: b.title,
      kind: b.kind,
      category: b.category,
      amount_minor: b.amount_minor,
      next_due_date: b.next_due_date,
      days_until_due: days,
      status_band: band,
      wallet_id: b.wallet_id || null,
    });
  }
  return reminders.sort((a, b) => a.days_until_due - b.days_until_due);
}

export function projectDebtPayoff(opts: {
  debts: readonly DebtAccount[];
  strategy: 'avalanche' | 'snowball';
  extraMonthlyMinor?: number;
  asOfDate: string;
}): DebtPayoffProjection {
  const activeDebts = opts.debts.filter((d) => d.status === 'ACTIVE' && d.balance_minor > 0);
  const extra = Math.max(0, Math.trunc(Number(opts.extraMonthlyMinor || 0)));
  const asOf = String(opts.asOfDate || new Date().toISOString()).slice(0, 10);

  if (activeDebts.length === 0) {
    return {
      strategy: opts.strategy,
      extra_monthly_minor: extra,
      total_starting_balance_minor: 0,
      months_to_debt_free: 0,
      payoff_date: asOf,
      total_interest_minor: 0,
      total_paid_minor: 0,
      capped_at_max_horizon: false,
      per_debt: [],
      schedule: [],
    };
  }

  const ordered = [...activeDebts].sort((a, b) => {
    if (opts.strategy === 'avalanche') {
      if (b.apr_bps !== a.apr_bps) return b.apr_bps - a.apr_bps;
      return a.balance_minor - b.balance_minor;
    }
    if (a.balance_minor !== b.balance_minor) return a.balance_minor - b.balance_minor;
    return b.apr_bps - a.apr_bps;
  });

  const state = ordered.map((d) => ({
    id: d.id,
    title: d.title,
    lender: d.lender,
    starting: d.balance_minor,
    balance: d.balance_minor,
    apr_bps: Math.max(0, d.apr_bps),
    min_payment: Math.max(100, d.min_payment_minor || Math.ceil(d.balance_minor * 0.05)),
    months: 0,
    interest_paid: 0,
    total_paid: 0,
    paid_off: false,
  }));

  const maxMonths = 360;
  const schedule: DebtPayoffSchedulePoint[] = [];
  let totalInterest = 0;
  let totalPaid = 0;
  let month = 0;
  const totalStart = state.reduce((sum, s) => sum + s.starting, 0);

  while (month < maxMonths && state.some((s) => s.balance > 0)) {
    month += 1;
    let freedMinimums = 0;
    let monthInterest = 0;
    let monthPaid = 0;

    // 1. Accrue monthly interest & apply minimum payments
    for (const s of state) {
      if (s.balance <= 0) {
        freedMinimums += s.min_payment;
        continue;
      }
      const interest = Math.round((s.balance * s.apr_bps) / (10_000 * 12));
      s.balance += interest;
      s.interest_paid += interest;
      monthInterest += interest;
      totalInterest += interest;

      const pay = Math.min(s.balance, s.min_payment);
      s.balance -= pay;
      s.total_paid += pay;
      monthPaid += pay;
      totalPaid += pay;

      if (s.balance === 0) {
        s.paid_off = true;
        s.months = month;
        freedMinimums += s.min_payment - pay;
      }
    }

    // 2. Apply snowball/avalanche surplus (extra + freed minimums) in priority order
    let pool = extra + freedMinimums;
    for (const s of state) {
      if (pool <= 0) break;
      if (s.balance <= 0) continue;
      const pay = Math.min(s.balance, pool);
      s.balance -= pay;
      s.total_paid += pay;
      monthPaid += pay;
      totalPaid += pay;
      pool -= pay;
      if (s.balance === 0 && !s.paid_off) {
        s.paid_off = true;
        s.months = month;
      }
    }

    const remaining = state.reduce((sum, s) => sum + s.balance, 0);
    if (month <= 60 || remaining === 0 || month % 6 === 0) {
      schedule.push({
        month_index: month,
        period_ym: addMonthsIso(asOf, month).slice(0, 7),
        remaining_balance_minor: remaining,
        monthly_payment_minor: monthPaid,
        monthly_interest_minor: monthInterest,
        cumulative_interest_minor: totalInterest,
      });
    }
  }

  const capped = state.some((s) => s.balance > 0);
  const perDebt: DebtPayoffPerDebt[] = state.map((s) => {
    const m = s.paid_off ? s.months : maxMonths;
    return {
      debt_id: s.id,
      title: s.title,
      lender: s.lender,
      starting_balance_minor: s.starting,
      apr_bps: s.apr_bps,
      min_payment_minor: s.min_payment,
      months_to_payoff: m,
      payoff_date: addMonthsIso(asOf, m),
      total_interest_minor: s.interest_paid,
      total_paid_minor: s.total_paid,
    };
  });

  return {
    strategy: opts.strategy,
    extra_monthly_minor: extra,
    total_starting_balance_minor: totalStart,
    months_to_debt_free: month,
    payoff_date: addMonthsIso(asOf, month),
    total_interest_minor: totalInterest,
    total_paid_minor: totalPaid,
    capped_at_max_horizon: capped,
    per_debt: perDebt,
    schedule,
  };
}

interface NormalizedSpendEvent {
  id: string;
  tx_date: string;
  period_ym: string;
  category: string;
  merchant: string;
  item_label: string;
  unit: string;
  amount_minor: number;
  unit_price_minor: number | null;
  from_purchase: boolean;
}

function collectUnifiedSpendEvents(
  transactions: readonly PersonalTransaction[],
  purchases: readonly Purchase[],
  rules: readonly CategoryRule[] = []
): NormalizedSpendEvent[] {
  const events: NormalizedSpendEvent[] = [];
  const bridgedPurchaseIds = new Set<string>();

  for (const tx of transactions) {
    if (tx.source_purchase_id) bridgedPurchaseIds.add(tx.source_purchase_id);
    if (tx.kind === 'expense' || tx.kind === 'bill_payment') {
      events.push({
        id: tx.id,
        tx_date: tx.tx_date.slice(0, 10),
        period_ym: tx.period_ym || periodYmFromDate(tx.tx_date),
        category: tx.category || 'Miscellaneous',
        merchant: tx.merchant_or_source || 'Expense',
        item_label: (tx.item_name || tx.merchant_or_source || 'Item').trim(),
        unit: (tx.unit_of_measure || 'unit').trim(),
        amount_minor: tx.amount_minor,
        unit_price_minor:
          typeof tx.unit_price_minor === 'number' && tx.unit_price_minor > 0
            ? tx.unit_price_minor
            : tx.item_name && tx.quantity > 0
              ? Math.round(tx.amount_minor / tx.quantity)
              : null,
        from_purchase: false,
      });
    }
  }

  for (const p of purchases) {
    if (!p.bought || bridgedPurchaseIds.has(p.id)) continue;
    const qty = Math.max(0.01, Number(p.qty || 1));
    const unitPriceMinor = kesToMinorInt(Number(p.unit_price || 0));
    const totalMinor = Math.round(qty * unitPriceMinor);
    if (totalMinor <= 0) continue;
    const cat = categoriseTransaction({
      merchant_or_source: p.store || p.product,
      item_name: p.product,
      notes: p.note,
      kind: 'expense',
      rules,
    }).category;
    events.push({
      id: `pur_${p.id}`,
      tx_date: p.bought.slice(0, 10),
      period_ym: periodYmFromDate(p.bought),
      category: cat,
      merchant: (p.store || p.product || 'Purchase').trim(),
      item_label: (p.brand ? `${p.product} (${p.brand})` : p.product).trim(),
      unit: (p.unit || 'unit(s)').trim(),
      amount_minor: totalMinor,
      unit_price_minor: unitPriceMinor,
      from_purchase: true,
    });
  }

  return events.sort((a, b) => a.tx_date.localeCompare(b.tx_date));
}

function medianInt(sorted: readonly number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function detectRecurringPayments(opts: {
  transactions: readonly PersonalTransaction[];
  purchases: readonly Purchase[];
  existingBills: readonly RecurringBill[];
  policy: ResolvedFinancePolicy;
}): DetectedRecurringPayment[] {
  const events = collectUnifiedSpendEvents(opts.transactions, opts.purchases);
  const grouped = new Map<string, NormalizedSpendEvent[]>();

  for (const ev of events) {
    const key = normalizeMatchText(ev.merchant || ev.item_label);
    if (!key) continue;
    const list = grouped.get(key) || [];
    list.push(ev);
    grouped.set(key, list);
  }

  const trackedKeys = new Set(
    opts.existingBills.map((b) => normalizeMatchText(b.merchant_or_source || b.title))
  );
  const tolFraction = opts.policy.recurring_amount_tolerance_bps / 10_000;
  const detected: DetectedRecurringPayment[] = [];

  for (const [key, list] of grouped.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.tx_date.localeCompare(b.tx_date));
    const intervals: number[] = [];
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = diffIsoDays(sorted[i - 1].tx_date, sorted[i].tx_date);
      if (gap >= 4) intervals.push(gap);
    }
    if (intervals.length === 0) continue;

    const avgGap = intervals.reduce((s, g) => s + g, 0) / intervals.length;
    let cadence: BillCadence | null = null;
    let targetGap = 30;
    if (avgGap >= 5 && avgGap <= 10) {
      cadence = 'WEEKLY';
      targetGap = 7;
    } else if (avgGap >= 11 && avgGap <= 18) {
      cadence = 'BIWEEKLY';
      targetGap = 14;
    } else if (avgGap >= 24 && avgGap <= 37) {
      cadence = 'MONTHLY';
      targetGap = 30;
    } else if (avgGap >= 80 && avgGap <= 105) {
      cadence = 'QUARTERLY';
      targetGap = 90;
    } else if (avgGap >= 340 && avgGap <= 390) {
      cadence = 'YEARLY';
      targetGap = 365;
    }
    if (!cadence) continue;

    const amounts = sorted.map((s) => s.amount_minor).sort((a, b) => a - b);
    const medAmount = medianInt(amounts);
    if (medAmount <= 0) continue;
    const withinAmountBand = sorted.filter(
      (s) => Math.abs(s.amount_minor - medAmount) / medAmount <= tolFraction
    ).length;
    if (withinAmountBand < Math.max(2, Math.ceil(sorted.length * 0.6))) continue;

    const maxIntervalDrift = Math.max(
      ...intervals.map((g) => Math.abs(g - targetGap) / Math.max(1, targetGap))
    );
    if (maxIntervalDrift > 0.45 && intervals.length > 1) continue;

    const avgAmount = Math.round(
      sorted.reduce((sum, s) => sum + s.amount_minor, 0) / sorted.length
    );
    const lastEv = sorted[sorted.length - 1];
    const nextDate = computeNextBillDueDate(lastEv.tx_date, cadence);
    const confidencePct = clampInt(
      Math.round(
        55 +
          Math.min(25, sorted.length * 6) +
          (1 - Math.min(0.45, maxIntervalDrift)) * 20
      ),
      50,
      98
    );

    detected.push({
      signature: key,
      merchant_or_source: lastEv.merchant,
      category: lastEv.category,
      cadence,
      avg_amount_minor: avgAmount,
      occurrences: sorted.length,
      last_date: lastEv.tx_date,
      next_expected_date: nextDate,
      confidence_pct: confidencePct,
      already_tracked: trackedKeys.has(key),
    });
  }

  return detected.sort((a, b) => b.confidence_pct - a.confidence_pct || b.avg_amount_minor - a.avg_amount_minor);
}

export function detectSpendingAnomalies(opts: {
  transactions: readonly PersonalTransaction[];
  purchases: readonly Purchase[];
  policy: ResolvedFinancePolicy;
  asOfDate: string;
}): SpendingAnomalyAlert[] {
  const events = collectUnifiedSpendEvents(opts.transactions, opts.purchases);
  const cutoff = addIsoDays(opts.asOfDate, -35);
  const thresholdFactor = opts.policy.anomaly_z_threshold_bps / 10_000;
  const minHist = opts.policy.anomaly_min_history_count;
  const alerts: SpendingAnomalyAlert[] = [];

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (ev.tx_date < cutoff) continue;

    const priorSameCategory = events
      .slice(0, i)
      .filter((p) => p.category === ev.category)
      .map((p) => p.amount_minor)
      .sort((a, b) => a - b);

    if (priorSameCategory.length < minHist) continue;

    const median = medianInt(priorSameCategory);
    if (median <= 0) continue;
    const deviations = priorSameCategory.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
    const mad = medianInt(deviations);
    const effectiveScale = Math.max(mad, Math.round(median * 0.25));
    const upperFence = median + Math.round(effectiveScale * thresholdFactor);

    if (ev.amount_minor > upperFence) {
      const ratio = Math.round((ev.amount_minor / median) * 100) / 100;
      const severity: SpendingAnomalyAlert['severity'] = ratio >= 2.8 ? 'HIGH' : 'MEDIUM';
      alerts.push({
        id: `anom_${ev.id}`,
        tx_id: ev.id,
        tx_date: ev.tx_date,
        category: ev.category,
        merchant_or_source: ev.merchant,
        amount_minor: ev.amount_minor,
        baseline_median_minor: median,
        deviation_ratio: ratio,
        severity,
        reason: `${ratio.toFixed(1)}x your typical ${ev.category} spend (median KES ${minorIntToKes(median).toLocaleString()}).`,
      });
    }
  }

  return alerts.sort((a, b) => b.tx_date.localeCompare(a.tx_date) || b.deviation_ratio - a.deviation_ratio);
}

export function computePersonalInflation(opts: {
  transactions: readonly PersonalTransaction[];
  purchases: readonly Purchase[];
  policy: ResolvedFinancePolicy;
}): PersonalInflationReport {
  const events = collectUnifiedSpendEvents(opts.transactions, opts.purchases).filter(
    (e) => e.unit_price_minor !== null && e.unit_price_minor > 0 && e.item_label.length > 0
  );

  const byItem = new Map<string, NormalizedSpendEvent[]>();
  for (const ev of events) {
    const key = `${normalizeMatchText(ev.item_label)}::${normalizeMatchText(ev.unit)}`;
    if (!key || key === '::') continue;
    const list = byItem.get(key) || [];
    list.push(ev);
    byItem.set(key, list);
  }

  const items: PersonalInflationItem[] = [];
  let weightedStartTotal = 0;
  let weightedLatestTotal = 0;
  let totalTrackedSpend = 0;

  // For monthly index (Laspeyres-like average across observed months relative to baseline)
  const itemBaselines = new Map<string, number>();

  for (const [key, rawList] of byItem.entries()) {
    const sorted = [...rawList].sort((a, b) => a.tx_date.localeCompare(b.tx_date));
    if (sorted.length < 2) continue;
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const span = diffIsoDays(first.tx_date, last.tx_date);
    if (span < opts.policy.inflation_min_span_days) continue;

    const firstPrice = first.unit_price_minor!;
    const lastPrice = last.unit_price_minor!;
    const totalSpend = sorted.reduce((sum, s) => sum + s.amount_minor, 0);
    const pctChange = Math.round(((lastPrice - firstPrice) / firstPrice) * 10000) / 100;

    itemBaselines.set(key, firstPrice);
    // Weight by spend share
    weightedStartTotal += totalSpend;
    weightedLatestTotal += Math.round(totalSpend * (lastPrice / firstPrice));
    totalTrackedSpend += totalSpend;

    items.push({
      item_key: key,
      label: last.item_label,
      unit: last.unit,
      baseline_date: first.tx_date,
      baseline_unit_price_minor: firstPrice,
      latest_date: last.tx_date,
      latest_unit_price_minor: lastPrice,
      price_change_pct: pctChange,
      observations: sorted.length,
      total_spend_minor: totalSpend,
    });
  }

  items.sort((a, b) => Math.abs(b.price_change_pct) - Math.abs(a.price_change_pct));

  const overallInflationPct =
    weightedStartTotal > 0
      ? Math.round(((weightedLatestTotal - weightedStartTotal) / weightedStartTotal) * 10000) / 100
      : 0;

  // Build monthly personal price index (base = 100)
  const monthBuckets = new Map<string, number[]>();
  for (const [key, list] of byItem.entries()) {
    const basePrice = itemBaselines.get(key);
    if (!basePrice || basePrice <= 0) continue;
    for (const ev of list) {
      if (!ev.unit_price_minor) continue;
      const ratio = (ev.unit_price_minor / basePrice) * 100;
      const arr = monthBuckets.get(ev.period_ym) || [];
      arr.push(ratio);
      monthBuckets.set(ev.period_ym, arr);
    }
  }

  const monthlyUnitIndex = Array.from(monthBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period_ym, ratios]) => ({
      period_ym,
      index_value: Math.round((ratios.reduce((s, r) => s + r, 0) / ratios.length) * 100) / 100,
    }));

  return {
    overall_inflation_pct: overallInflationPct,
    basket_weight_total_minor: totalTrackedSpend,
    tracked_items_count: items.length,
    items,
    monthly_unit_index: monthlyUnitIndex,
  };
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentileInt(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.floor((sortedAsc.length - 1) * p))
  );
  return sortedAsc[idx];
}

export function computeMonthlyForecastAndOverrun(opts: {
  transactions: readonly PersonalTransaction[];
  purchases: readonly Purchase[];
  subscriptions?: readonly SubscriptionRecord[];
  budgets: readonly SharedBudget[];
  bills: readonly RecurringBill[];
  policy: ResolvedFinancePolicy;
  asOfDate: string;
  monteCarloTrials?: number;
}): MonthlySpendingForecast {
  const asOf = String(opts.asOfDate || new Date().toISOString()).slice(0, 10);
  const currentYm = asOf.slice(0, 7);
  const [yNum, mNum, dNum] = asOf.split('-').map((n) => Number.parseInt(n, 10));
  const daysInMonth =
    Number.isFinite(yNum) && Number.isFinite(mNum)
      ? new Date(Date.UTC(yNum, mNum, 0)).getUTCDate()
      : 30;
  const daysElapsed = clampInt(Number.isFinite(dNum) ? dNum : 15, 1, daysInMonth);
  const daysRemaining = Math.max(0, daysInMonth - daysElapsed);
  const monthEndIso = `${currentYm}-${String(daysInMonth).padStart(2, '0')}`;

  const events = collectUnifiedSpendEvents(opts.transactions, opts.purchases);
  const lookbackStart = addIsoDays(asOf, -opts.policy.forecast_lookback_days);

  // Month-to-date income & spend
  let mtdSpend = 0;
  let mtdIncome = 0;
  const mtdByCategory = new Map<string, number>();

  for (const tx of opts.transactions) {
    if (tx.kind === 'income' && tx.period_ym === currentYm) {
      mtdIncome += tx.amount_minor;
    }
  }
  for (const ev of events) {
    if (ev.period_ym === currentYm) {
      mtdSpend += ev.amount_minor;
      mtdByCategory.set(ev.category, (mtdByCategory.get(ev.category) || 0) + ev.amount_minor);
    }
  }

  // Historical daily spend buckets (per day over lookback window)
  const histByDayTotal = new Map<string, number>();
  const histByCategoryDay = new Map<string, Map<string, number>>();
  for (const ev of events) {
    if (ev.tx_date < lookbackStart || ev.tx_date > asOf) continue;
    histByDayTotal.set(ev.tx_date, (histByDayTotal.get(ev.tx_date) || 0) + ev.amount_minor);
    const catMap = histByCategoryDay.get(ev.category) || new Map<string, number>();
    catMap.set(ev.tx_date, (catMap.get(ev.tx_date) || 0) + ev.amount_minor);
    histByCategoryDay.set(ev.category, catMap);
  }

  const windowDays = Math.max(14, Math.min(opts.policy.forecast_lookback_days, 90));
  const totalDailySamples: number[] = [];
  for (let d = 0; d < windowDays; d += 1) {
    const dt = addIsoDays(asOf, -d);
    totalDailySamples.push(histByDayTotal.get(dt) || 0);
  }

  // Known upcoming recurring bills due in remainder of current month
  let upcomingBillsRemainingMinor = 0;
  const upcomingBillsByCat = new Map<string, number>();
  for (const b of opts.bills) {
    if (b.status !== 'ACTIVE' || b.kind === 'income') continue;
    if (b.next_due_date > asOf && b.next_due_date <= monthEndIso) {
      upcomingBillsRemainingMinor += b.amount_minor;
      upcomingBillsByCat.set(
        b.category,
        (upcomingBillsByCat.get(b.category) || 0) + b.amount_minor
      );
    }
  }
  for (const sub of opts.subscriptions || []) {
    if (sub.next_due && sub.next_due > asOf && sub.next_due <= monthEndIso) {
      const subMinor = kesToMinorInt(sub.price);
      if (subMinor > 0) {
        upcomingBillsRemainingMinor += subMinor;
        upcomingBillsByCat.set(
          'Subscriptions',
          (upcomingBillsByCat.get('Subscriptions') || 0) + subMinor
        );
      }
    }
  }

  // Seeded Monte Carlo simulation (deterministic across calls, runs in <3ms in Web Worker)
  const trials = clampInt(opts.monteCarloTrials ?? 400, 100, 1500);
  const seed =
    yNum * 10000 +
    mNum * 100 +
    events.length +
    opts.budgets.length * 17;
  const rand = createMulberry32(seed || 20260101);

  const totalSimEnds: number[] = [];
  if (daysRemaining === 0) {
    totalSimEnds.push(mtdSpend);
  } else {
    for (let t = 0; t < trials; t += 1) {
      let remSpend = upcomingBillsRemainingMinor;
      for (let d = 0; d < daysRemaining; d += 1) {
        const pick = Math.floor(rand() * totalDailySamples.length);
        remSpend += totalDailySamples[pick] || 0;
      }
      totalSimEnds.push(mtdSpend + remSpend);
    }
    totalSimEnds.sort((a, b) => a - b);
  }

  const p10Total = percentileInt(totalSimEnds, 0.1);
  const p50Total = percentileInt(totalSimEnds, 0.5);
  const p90Total = percentileInt(totalSimEnds, 0.9);

  // Per-budget overrun probability
  const periodBudgets = opts.budgets.filter((b) => b.period_ym === currentYm);
  const overallBudgetLimitMinor = periodBudgets.reduce((s, b) => s + b.limit_minor, 0);
  const overallOverrunProbPct =
    overallBudgetLimitMinor > 0
      ? Math.round(
          (totalSimEnds.filter((v) => v > overallBudgetLimitMinor).length /
            Math.max(1, totalSimEnds.length)) *
            1000
        ) / 10
      : 0;

  const budgetStatuses = periodBudgets.map((b) => {
    const spent = mtdByCategory.get(b.category) || 0;
    const catMap = histByCategoryDay.get(b.category) || new Map<string, number>();
    const catDailySamples: number[] = [];
    for (let d = 0; d < windowDays; d += 1) {
      catDailySamples.push(catMap.get(addIsoDays(asOf, -d)) || 0);
    }
    const catUpcomingBills = upcomingBillsByCat.get(b.category) || 0;

    const catSimEnds: number[] = [];
    if (daysRemaining === 0) {
      catSimEnds.push(spent);
    } else {
      for (let t = 0; t < trials; t += 1) {
        let rem = catUpcomingBills;
        for (let d = 0; d < daysRemaining; d += 1) {
          rem += catDailySamples[Math.floor(rand() * catDailySamples.length)] || 0;
        }
        catSimEnds.push(spent + rem);
      }
      catSimEnds.sort((a, b) => a - b);
    }

    const p10 = percentileInt(catSimEnds, 0.1);
    const p50 = percentileInt(catSimEnds, 0.5);
    const p90 = percentileInt(catSimEnds, 0.9);
    const overrunPct =
      b.limit_minor > 0
        ? Math.round(
            (catSimEnds.filter((v) => v > b.limit_minor).length /
              Math.max(1, catSimEnds.length)) *
              1000
          ) / 10
        : spent > 0
          ? 100
          : 0;
    const utilizationPct =
      b.limit_minor > 0 ? Math.round((spent / b.limit_minor) * 1000) / 10 : 0;
    const warnPct = (b.alert_threshold_bps || opts.policy.budget_alert_default_bps) / 100;

    let status: 'ON_TRACK' | 'WATCH' | 'AT_RISK' | 'EXCEEDED' = 'ON_TRACK';
    if (spent > b.limit_minor) status = 'EXCEEDED';
    else if (overrunPct >= 50) status = 'AT_RISK';
    else if (utilizationPct >= warnPct || overrunPct >= 25) status = 'WATCH';

    return {
      budget_id: b.id,
      category: b.category,
      period_ym: b.period_ym,
      limit_minor: b.limit_minor,
      spent_minor: spent,
      projected_month_end_minor: p50,
      p10_minor: p10,
      p50_minor: p50,
      p90_minor: p90,
      overrun_probability_pct: overrunPct,
      utilization_pct: utilizationPct,
      status,
    };
  });

  // Historical monthly income baseline for 3-month projection
  const monthlyIncomeMap = new Map<string, number>();
  for (const tx of opts.transactions) {
    if (tx.kind === 'income') {
      monthlyIncomeMap.set(
        tx.period_ym,
        (monthlyIncomeMap.get(tx.period_ym) || 0) + tx.amount_minor
      );
    }
  }
  const incVals = Array.from(monthlyIncomeMap.values());
  const avgMonthlyIncomeMinor =
    incVals.length > 0
      ? Math.round(incVals.reduce((s, v) => s + v, 0) / incVals.length)
      : mtdIncome;

  const avgDailySpend =
    totalDailySamples.reduce((s, v) => s + v, 0) / Math.max(1, totalDailySamples.length);
  const spreadRatio = p50Total > 0 ? Math.max(0.1, (p90Total - p10Total) / (2 * p50Total)) : 0.15;

  const next3Months: MonthlyForecastBucket[] = [1, 2, 3].map((mOffset) => {
    const nextYm = addMonthsIso(asOf, mOffset).slice(0, 7);
    const [ny, nm] = nextYm.split('-').map((n) => Number.parseInt(n, 10));
    const dCount = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    const proj = Math.round(avgDailySpend * dCount + upcomingBillsRemainingMinor);
    return {
      period_ym: nextYm,
      projected_spend_minor: proj,
      p10_minor: Math.max(0, Math.round(proj * (1 - spreadRatio))),
      p90_minor: Math.round(proj * (1 + spreadRatio)),
      projected_income_minor: avgMonthlyIncomeMinor,
    };
  });

  return {
    period_ym: currentYm,
    as_of_date: asOf,
    days_elapsed: daysElapsed,
    days_in_month: daysInMonth,
    days_remaining: daysRemaining,
    month_to_date_spend_minor: mtdSpend,
    month_to_date_income_minor: mtdIncome,
    projected_month_end_spend_minor: p50Total,
    projected_p10_minor: p10Total,
    projected_p50_minor: p50Total,
    projected_p90_minor: p90Total,
    projected_savings_minor: Math.max(mtdIncome, avgMonthlyIncomeMinor) - p50Total,
    overall_budget_limit_minor: overallBudgetLimitMinor,
    overall_overrun_probability_pct: overallOverrunProbPct,
    next_3_months: next3Months,
    budget_statuses: budgetStatuses,
  };
}

export function computePersonalFinanceInsights(
  payload: PersonalFinanceDatasetPayload
): PersonalFinanceInsightsResult {
  const policy = resolvePersonalFinancePolicy(
    payload.effective_rules || [],
    payload.household_id,
    payload.as_of_date
  );
  const forecast = computeMonthlyForecastAndOverrun({
    transactions: payload.transactions || [],
    purchases: payload.purchases || [],
    subscriptions: payload.subscriptions || [],
    budgets: payload.budgets || [],
    bills: payload.bills || [],
    policy,
    asOfDate: payload.as_of_date,
    monteCarloTrials: payload.monte_carlo_trials,
  });
  const anomalies = detectSpendingAnomalies({
    transactions: payload.transactions || [],
    purchases: payload.purchases || [],
    policy,
    asOfDate: payload.as_of_date,
  });
  const detected_recurring = detectRecurringPayments({
    transactions: payload.transactions || [],
    purchases: payload.purchases || [],
    existingBills: payload.bills || [],
    policy,
  });
  const inflation = computePersonalInflation({
    transactions: payload.transactions || [],
    purchases: payload.purchases || [],
    policy,
  });
  const bill_reminders = computeBillReminders(payload.bills || [], payload.as_of_date);
  const extraMinor = Math.max(0, Math.trunc(Number(payload.extra_debt_monthly_minor || 0)));
  const debt_avalanche = projectDebtPayoff({
    debts: payload.debts || [],
    strategy: 'avalanche',
    extraMonthlyMinor: extraMinor,
    asOfDate: payload.as_of_date,
  });
  const debt_snowball = projectDebtPayoff({
    debts: payload.debts || [],
    strategy: 'snowball',
    extraMonthlyMinor: extraMinor,
    asOfDate: payload.as_of_date,
  });

  return {
    policy,
    forecast,
    anomalies,
    detected_recurring,
    inflation,
    bill_reminders,
    debt_avalanche,
    debt_snowball,
  };
}
