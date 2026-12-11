import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { PostingJournalInput } from '../accounting/posting.ts';
import { kesToMinor, minorToKes } from '../migration/normalizeVendorState.ts';
import type { ErpCurrencyCode } from '../types.ts';
import type {
  ArAgeingBucketKey,
  CashFlowArHistoryRowInput,
  CashFlowArOpenInvoiceInput,
  CashFlowBranchBreakdownSummary,
  CashFlowCadence,
  CashFlowCategoryTotalsMinor,
  CashFlowCommitmentCategory,
  CashFlowCommitmentRecord,
  CashFlowDatasetPayload,
  CashFlowDayPoint,
  CashFlowForecastResult,
  CashFlowHorizonWindowSummary,
  CashFlowPolicyBundle,
  CashFlowRefundHistorySummary,
  CashFlowRuleKey,
  CashFlowRuleRecord,
  LearnedCollectionRateBucket,
} from './types.ts';

const MS_PER_DAY = 86_400_000;
const PRIOR_SHRINKAGE_WEIGHT = 5;

const DEFAULT_POLICY_VALUES: CashFlowPolicyBundle = {
  payroll_pay_day: 28,
  tax_remittance_day: 20,
  statutory_remittance_day: 9,
  reserve_coverage_days: 30,
  target_shortfall_tolerance_bps: 500,
  min_cash_threshold_minor: 0,
  ar_prior_current_bps: 9200,
  ar_prior_0_30_bps: 7800,
  ar_prior_31_60_bps: 5500,
  ar_prior_61_90_bps: 3000,
  ar_prior_90_plus_bps: 1200,
  best_case_uplift_bps: 1500,
  worst_case_stress_bps: 2000,
  has_unverified_rules: true,
};

const BUCKET_LABELS: Record<ArAgeingBucketKey, string> = {
  CURRENT: 'Current (Not Yet Due)',
  '0_30': '1–30 Days Overdue',
  '31_60': '31–60 Days Overdue',
  '61_90': '61–90 Days Overdue',
  '90_PLUS': '90+ Days Overdue',
};

const DEFAULT_LAG_DAYS: Record<ArAgeingBucketKey, number> = {
  CURRENT: 10,
  '0_30': 18,
  '31_60': 28,
  '61_90': 42,
  '90_PLUS': 58,
};

export function addIsoDays(isoDate: string, days: number): string {
  const clean = String(isoDate || '').slice(0, 10);
  const baseMs = Date.parse(`${clean}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) {
    const now = new Date();
    return new Date(now.getTime() + days * MS_PER_DAY).toISOString().slice(0, 10);
  }
  return new Date(baseMs + days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function diffIsoDays(fromIso: string, toIso: string): number {
  const a = Date.parse(`${String(fromIso || '').slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${String(toIso || '').slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / MS_PER_DAY);
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function toMonthDayIso(year: number, monthIndex0: number, dayOfMonth: number): string {
  const daysInMonth = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const safeDay = clampInt(dayOfMonth, 1, daysInMonth);
  const d = new Date(Date.UTC(year, monthIndex0, safeDay));
  return d.toISOString().slice(0, 10);
}

function addMonthsClampDay(isoDate: string, monthsDelta: number, preferredDay?: number | null): string {
  const clean = String(isoDate || '').slice(0, 10);
  const parts = clean.split('-').map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return addIsoDays(clean, monthsDelta * 30);
  }
  const year = parts[0];
  const month0 = parts[1] - 1 + monthsDelta;
  const targetDay = preferredDay && preferredDay >= 1 ? preferredDay : parts[2];
  const d = new Date(Date.UTC(year, month0, 1));
  return toMonthDayIso(d.getUTCFullYear(), d.getUTCMonth(), targetDay);
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function normalSample(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = Math.max(0, Math.min(1, q)) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return Math.round(sorted[lo] * (1 - frac) + sorted[hi] * frac);
}

function medianInt(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return quantileSorted(sorted, 0.5);
}

export function resolveCashFlowPolicyBundle(
  rules: CashFlowRuleRecord[],
  opts: { business_id: string; branch_id: string; as_of_date: string }
): CashFlowPolicyBundle {
  const asOf = String(opts.as_of_date || '').slice(0, 10);
  const targetBranch = String(opts.branch_id || 'main').trim() || 'main';
  const bundle: CashFlowPolicyBundle = { ...DEFAULT_POLICY_VALUES, has_unverified_rules: false };
  const winningByKey = new Map<CashFlowRuleKey, CashFlowRuleRecord>();

  const candidates = (rules || []).filter((r) => {
    if (!r || Number(r.active ?? 1) !== 1) return false;
    if (r.business_id && r.business_id !== opts.business_id) return false;
    if (r.branch_id !== '*' && r.branch_id !== targetBranch) return false;
    if (r.effective_from && r.effective_from > asOf) return false;
    if (r.effective_to && r.effective_to < asOf) return false;
    return true;
  });

  candidates.sort((a, b) => {
    const aSpecific = a.branch_id === targetBranch ? 1 : 0;
    const bSpecific = b.branch_id === targetBranch ? 1 : 0;
    if (aSpecific !== bSpecific) return bSpecific - aSpecific;
    if (a.effective_from !== b.effective_from) {
      return b.effective_from.localeCompare(a.effective_from);
    }
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  for (const row of candidates) {
    if (!winningByKey.has(row.rule_key)) {
      winningByKey.set(row.rule_key, row);
    }
  }

  let anyUnverified = winningByKey.size === 0;
  const readRule = (key: CashFlowRuleKey, fallback: number, min: number, max: number): number => {
    const found = winningByKey.get(key);
    if (!found) {
      anyUnverified = true;
      return fallback;
    }
    if (found.verification_status !== 'VERIFIED') {
      anyUnverified = true;
    }
    return clampInt(Number(found.value_int), min, max);
  };

  bundle.payroll_pay_day = readRule('PAYROLL_PAY_DAY', DEFAULT_POLICY_VALUES.payroll_pay_day, 1, 31);
  bundle.tax_remittance_day = readRule(
    'TAX_REMITTANCE_DAY',
    DEFAULT_POLICY_VALUES.tax_remittance_day,
    1,
    31
  );
  bundle.statutory_remittance_day = readRule(
    'STATUTORY_REMITTANCE_DAY',
    DEFAULT_POLICY_VALUES.statutory_remittance_day,
    1,
    31
  );
  bundle.reserve_coverage_days = readRule(
    'RESERVE_COVERAGE_DAYS',
    DEFAULT_POLICY_VALUES.reserve_coverage_days,
    5,
    180
  );
  bundle.target_shortfall_tolerance_bps = readRule(
    'TARGET_SHORTFALL_TOLERANCE_BPS',
    DEFAULT_POLICY_VALUES.target_shortfall_tolerance_bps,
    100,
    4000
  );
  bundle.min_cash_threshold_minor = readRule(
    'MIN_CASH_THRESHOLD_MINOR',
    DEFAULT_POLICY_VALUES.min_cash_threshold_minor,
    0,
    10_000_000_000
  );
  bundle.ar_prior_current_bps = readRule(
    'AR_PRIOR_CURRENT_BPS',
    DEFAULT_POLICY_VALUES.ar_prior_current_bps,
    500,
    10000
  );
  bundle.ar_prior_0_30_bps = readRule(
    'AR_PRIOR_0_30_BPS',
    DEFAULT_POLICY_VALUES.ar_prior_0_30_bps,
    300,
    10000
  );
  bundle.ar_prior_31_60_bps = readRule(
    'AR_PRIOR_31_60_BPS',
    DEFAULT_POLICY_VALUES.ar_prior_31_60_bps,
    100,
    10000
  );
  bundle.ar_prior_61_90_bps = readRule(
    'AR_PRIOR_61_90_BPS',
    DEFAULT_POLICY_VALUES.ar_prior_61_90_bps,
    100,
    10000
  );
  bundle.ar_prior_90_plus_bps = readRule(
    'AR_PRIOR_90_PLUS_BPS',
    DEFAULT_POLICY_VALUES.ar_prior_90_plus_bps,
    0,
    10000
  );
  bundle.best_case_uplift_bps = readRule(
    'BEST_CASE_UPLIFT_BPS',
    DEFAULT_POLICY_VALUES.best_case_uplift_bps,
    100,
    5000
  );
  bundle.worst_case_stress_bps = readRule(
    'WORST_CASE_STRESS_BPS',
    DEFAULT_POLICY_VALUES.worst_case_stress_bps,
    100,
    6000
  );
  bundle.has_unverified_rules = anyUnverified;

  return bundle;
}

export function classifyDaysOverdueBucket(daysOverdue: number): ArAgeingBucketKey {
  if (daysOverdue <= 0) return 'CURRENT';
  if (daysOverdue <= 30) return '0_30';
  if (daysOverdue <= 60) return '31_60';
  if (daysOverdue <= 90) return '61_90';
  return '90_PLUS';
}

export function learnArAgeingCollectionRates(
  arHistory: CashFlowArHistoryRowInput[],
  openInvoices: CashFlowArOpenInvoiceInput[],
  asOfDate: string,
  policy: CashFlowPolicyBundle
): LearnedCollectionRateBucket[] {
  const orderedBuckets: ArAgeingBucketKey[] = ['CURRENT', '0_30', '31_60', '61_90', '90_PLUS'];
  const priorByBucket: Record<ArAgeingBucketKey, number> = {
    CURRENT: policy.ar_prior_current_bps,
    '0_30': policy.ar_prior_0_30_bps,
    '31_60': policy.ar_prior_31_60_bps,
    '61_90': policy.ar_prior_61_90_bps,
    '90_PLUS': policy.ar_prior_90_plus_bps,
  };

  const histAcc: Record<
    ArAgeingBucketKey,
    { count: number; invoicedMinor: number; collectedMinor: number; lags: number[] }
  > = {
    CURRENT: { count: 0, invoicedMinor: 0, collectedMinor: 0, lags: [] },
    '0_30': { count: 0, invoicedMinor: 0, collectedMinor: 0, lags: [] },
    '31_60': { count: 0, invoicedMinor: 0, collectedMinor: 0, lags: [] },
    '61_90': { count: 0, invoicedMinor: 0, collectedMinor: 0, lags: [] },
    '90_PLUS': { count: 0, invoicedMinor: 0, collectedMinor: 0, lags: [] },
  };

  for (const row of arHistory || []) {
    if (!row || row.status === 'VOID') continue;
    const totalMinor = Math.max(0, Math.round(Number(row.total_minor || 0)));
    if (totalMinor <= 0) continue;
    const paidMinor = clampInt(Number(row.paid_minor || 0), 0, totalMinor);

    let bucketAgeDays: number;
    if (row.status === 'PAID' && row.last_payment_date) {
      bucketAgeDays = Math.max(0, diffIsoDays(row.due_date, row.last_payment_date));
      const paidLagFromInvoice = Math.max(1, diffIsoDays(row.invoice_date, row.last_payment_date));
      const bKey = classifyDaysOverdueBucket(bucketAgeDays);
      histAcc[bKey].lags.push(clampInt(paidLagFromInvoice, 1, 120));
    } else {
      bucketAgeDays = diffIsoDays(row.due_date, asOfDate);
      if (row.status === 'WRITTEN_OFF') {
        bucketAgeDays = Math.max(91, bucketAgeDays);
      }
      // Skip brand-new uncollected future invoices from penalizing CURRENT history
      if (bucketAgeDays < 0 && paidMinor === 0) {
        continue;
      }
    }

    const bucket = classifyDaysOverdueBucket(bucketAgeDays);
    histAcc[bucket].count += 1;
    histAcc[bucket].invoicedMinor += totalMinor;
    histAcc[bucket].collectedMinor += paidMinor;
  }

  const openByBucket: Record<ArAgeingBucketKey, number> = {
    CURRENT: 0,
    '0_30': 0,
    '31_60': 0,
    '61_90': 0,
    '90_PLUS': 0,
  };

  for (const inv of openInvoices || []) {
    const fx = Number(inv.fx_rate || 1) > 0 ? Number(inv.fx_rate || 1) : 1;
    const balMinor = Math.max(0, Math.round(Number(inv.balance_minor || 0) * fx));
    if (balMinor <= 0) continue;
    const ageDays = diffIsoDays(inv.due_date, asOfDate);
    const bucket = classifyDaysOverdueBucket(ageDays);
    openByBucket[bucket] += balMinor;
  }

  return orderedBuckets.map((bucket) => {
    const acc = histAcc[bucket];
    const priorRateBps = priorByBucket[bucket];
    const empiricalRateBps =
      acc.invoicedMinor > 0
        ? clampInt(Math.round((acc.collectedMinor / acc.invoicedMinor) * 10000), 0, 10000)
        : null;

    const effectiveRateBps =
      empiricalRateBps !== null && acc.count > 0
        ? clampInt(
            Math.round(
              (priorRateBps * PRIOR_SHRINKAGE_WEIGHT + empiricalRateBps * acc.count) /
                (PRIOR_SHRINKAGE_WEIGHT + acc.count)
            ),
            0,
            10000
          )
        : priorRateBps;

    const bestRateBps = clampInt(
      Math.round((effectiveRateBps * (10000 + policy.best_case_uplift_bps)) / 10000),
      effectiveRateBps,
      10000
    );
    const worstRateBps = clampInt(
      Math.round((effectiveRateBps * (10000 - policy.worst_case_stress_bps)) / 10000),
      0,
      effectiveRateBps
    );

    const openReceivableMinor = openByBucket[bucket];
    const expectedCollectionMinor = Math.round((openReceivableMinor * effectiveRateBps) / 10000);

    return {
      bucket,
      label: BUCKET_LABELS[bucket],
      sample_count: acc.count,
      historical_invoiced_minor: acc.invoicedMinor,
      historical_collected_minor: acc.collectedMinor,
      empirical_rate_bps: empiricalRateBps,
      prior_rate_bps: priorRateBps,
      effective_collection_rate_bps: effectiveRateBps,
      best_rate_bps: bestRateBps,
      worst_rate_bps: worstRateBps,
      median_collection_lag_days: medianInt(acc.lags, DEFAULT_LAG_DAYS[bucket]),
      open_receivable_minor: openReceivableMinor,
      expected_collection_minor: expectedCollectionMinor,
    };
  });
}

export function learnRefundRateBps(refundHistory: CashFlowRefundHistorySummary[]): number {
  let totalGross = 0;
  let totalRefunds = 0;
  for (const row of refundHistory || []) {
    totalGross += Math.max(0, Math.round(Number(row.gross_sales_minor || 0)));
    totalRefunds += Math.max(0, Math.round(Number(row.refunds_minor || 0)));
  }
  if (totalGross <= 0) return 0;
  return clampInt(Math.round((totalRefunds / totalGross) * 10000), 0, 2500);
}

function expandCommitmentDates(
  commitment: CashFlowCommitmentRecord,
  asOfDate: string,
  horizonDays: number
): string[] {
  if (commitment.status !== 'ACTIVE') return [];
  const horizonEnd = addIsoDays(asOfDate, horizonDays);
  const startDate = String(commitment.start_date || asOfDate).slice(0, 10);
  const endDate = commitment.end_date ? String(commitment.end_date).slice(0, 10) : null;
  const windowEnd = endDate && endDate < horizonEnd ? endDate : horizonEnd;
  if (windowEnd < asOfDate) return [];

  const dates: string[] = [];
  const cadence: CashFlowCadence = commitment.cadence || 'MONTHLY';

  if (cadence === 'ONE_OFF') {
    if (startDate > asOfDate && startDate <= windowEnd) {
      dates.push(startDate);
    } else if (startDate <= asOfDate && !commitment.last_settled_date) {
      // Overdue un-settled one-off commitment scheduled cleanly near start of horizon
      dates.push(addIsoDays(asOfDate, 2));
    }
    return dates;
  }

  if (cadence === 'WEEKLY' || cadence === 'BIWEEKLY') {
    const stepDays = cadence === 'WEEKLY' ? 7 : 14;
    let cursor = startDate;
    let guard = 0;
    while (cursor <= asOfDate && guard < 1000) {
      cursor = addIsoDays(cursor, stepDays);
      guard += 1;
    }
    while (cursor <= windowEnd && guard < 1200) {
      if (cursor > asOfDate) dates.push(cursor);
      cursor = addIsoDays(cursor, stepDays);
      guard += 1;
    }
    return dates;
  }

  const monthStep = cadence === 'QUARTERLY' ? 3 : 1;
  const prefDay = commitment.due_day_of_month ?? Number(startDate.slice(8, 10) || 1);
  let cursor = startDate;
  if (prefDay >= 1 && prefDay <= 31) {
    cursor = addMonthsClampDay(startDate, 0, prefDay);
  }
  let guard = 0;
  while (cursor <= asOfDate && guard < 240) {
    cursor = addMonthsClampDay(cursor, monthStep, prefDay);
    guard += 1;
  }
  while (cursor <= windowEnd && guard < 300) {
    if (cursor > asOfDate) dates.push(cursor);
    cursor = addMonthsClampDay(cursor, monthStep, prefDay);
    guard += 1;
  }
  return dates;
}

interface DayStreamBuckets {
  pos_receipts_minor: number;
  ar_collections_minor: number;
  other_inflows_minor: number;
  supplier_payments_minor: number;
  rent_minor: number;
  payroll_minor: number;
  taxes_minor: number;
  loan_repayments_minor: number;
  utilities_minor: number;
  planned_purchases_minor: number;
  refunds_minor: number;
  other_outflows_minor: number;
}

function emptyDayBuckets(): DayStreamBuckets {
  return {
    pos_receipts_minor: 0,
    ar_collections_minor: 0,
    other_inflows_minor: 0,
    supplier_payments_minor: 0,
    rent_minor: 0,
    payroll_minor: 0,
    taxes_minor: 0,
    loan_repayments_minor: 0,
    utilities_minor: 0,
    planned_purchases_minor: 0,
    refunds_minor: 0,
    other_outflows_minor: 0,
  };
}

function mapCommitmentCategoryToBucketKey(
  category: CashFlowCommitmentCategory,
  direction: 'INFLOW' | 'OUTFLOW'
): keyof DayStreamBuckets {
  if (direction === 'INFLOW') {
    return category === 'OTHER_INFLOW' ? 'other_inflows_minor' : 'other_inflows_minor';
  }
  switch (category) {
    case 'SUPPLIER_PAYMENT':
      return 'supplier_payments_minor';
    case 'RENT':
      return 'rent_minor';
    case 'PAYROLL':
      return 'payroll_minor';
    case 'TAX':
      return 'taxes_minor';
    case 'LOAN_REPAYMENT':
      return 'loan_repayments_minor';
    case 'UTILITIES':
      return 'utilities_minor';
    case 'PLANNED_PURCHASE':
      return 'planned_purchases_minor';
    case 'REFUND':
      return 'refunds_minor';
    default:
      return 'other_outflows_minor';
  }
}

function mapLiquidityCategoryToBucketKey(
  category: string,
  direction: 'INFLOW' | 'OUTFLOW'
): keyof DayStreamBuckets {
  const upper = String(category || '').toUpperCase();
  if (direction === 'INFLOW') {
    if (upper.includes('RECEIVABLE')) return 'ar_collections_minor';
    return 'other_inflows_minor';
  }
  if (upper.includes('RENT') || upper.includes('LEASE')) return 'rent_minor';
  if (upper.includes('PAYROLL') || upper.includes('SALARY')) return 'payroll_minor';
  if (upper.includes('TAX') || upper.includes('VAT')) return 'taxes_minor';
  if (upper.includes('CREDIT') || upper.includes('LOAN')) return 'loan_repayments_minor';
  if (upper.includes('UTILIT')) return 'utilities_minor';
  if (upper.includes('PAYABLE') || upper.includes('SUPPLIER')) return 'supplier_payments_minor';
  return 'other_outflows_minor';
}

function daySumInflow(b: DayStreamBuckets): number {
  return b.pos_receipts_minor + b.ar_collections_minor + b.other_inflows_minor;
}

function daySumOutflow(b: DayStreamBuckets): number {
  return (
    b.supplier_payments_minor +
    b.rent_minor +
    b.payroll_minor +
    b.taxes_minor +
    b.loan_repayments_minor +
    b.utilities_minor +
    b.planned_purchases_minor +
    b.refunds_minor +
    b.other_outflows_minor
  );
}

interface SingleScopeOutput {
  starting_cash_minor: number;
  learned_collection_rates: LearnedCollectionRateBucket[];
  learned_refund_rate_bps: number;
  daily_series: CashFlowDayPoint[];
  horizons: CashFlowHorizonWindowSummary[];
  category_totals_90d: CashFlowCategoryTotalsMinor;
  shortfall_prob_30d_bps: number;
  shortfall_prob_60d_bps: number;
  shortfall_prob_90d_bps: number;
  estimated_shortage_date_base: string | null;
  estimated_shortage_date_worst: string | null;
  estimated_shortage_date_expected: string | null;
  recommended_min_reserve_minor: number;
  reserve_gap_minor: number;
  reserve_basis_note: string;
}

function runSingleScopeCashFlow(opts: {
  scopeBranchId: string;
  startingCashMinor: number;
  payload: CashFlowDatasetPayload;
  policy: CashFlowPolicyBundle;
  trials: number;
}): SingleScopeOutput {
  const { scopeBranchId, startingCashMinor, payload, policy, trials } = opts;
  const horizonDays = clampInt(Number(payload.horizon_days || 90), 30, 180);
  const asOfDate = String(payload.as_of_date || '').slice(0, 10);
  const isConsolidated = scopeBranchId === '__consolidated__';

  const matchBranch = (branchId?: string | null): boolean => {
    if (isConsolidated) return true;
    const clean = (branchId || 'main').trim() || 'main';
    return clean === scopeBranchId || clean === '*';
  };

  const dailyHistory = (payload.daily_cash_history || []).filter((r) => matchBranch(r.branch_id));
  const forecasts = (payload.sales_forecasts || []).filter((r) => matchBranch(r.branch_id));
  const arOpen = (payload.ar_open_invoices || []).filter((r) => matchBranch(r.branch_id));
  const arHist = (payload.ar_history || []).filter((r) => matchBranch(r.branch_id));
  const apOpen = (payload.ap_open_bills || []).filter((r) => matchBranch(r.branch_id));
  const plannedPos = (payload.planned_pos || []).filter((r) => matchBranch(r.branch_id));
  const payrollItems = (payload.payroll_items || []).filter((r) => matchBranch(r.branch_id));
  const taxObligations = (payload.tax_obligations || []).filter((r) => matchBranch(r.branch_id));
  const leaseObligations = (payload.lease_obligations || []).filter((r) => matchBranch(r.branch_id));
  const liquidityItems = (payload.liquidity_items || []).filter((r) => matchBranch(r.branch_id));
  const commitments = (payload.commitments || []).filter((r) => matchBranch(r.branch_id));
  const refundHist = (payload.refund_history || []).filter((r) => matchBranch(r.branch_id));

  // 1. Learn AR collection rates & refund ratio
  const learnedRates = learnArAgeingCollectionRates(arHist, arOpen, asOfDate, policy);
  const rateByBucket = new Map(learnedRates.map((b) => [b.bucket, b]));
  const learnedRefundBps = learnRefundRateBps(refundHist);

  // 2. Calibrate POS daily inflows & day-of-week profile
  const dailyByDate = new Map<string, { inflow: number; outflow: number }>();
  for (const row of dailyHistory) {
    const inflow =
      Math.max(0, Number(row.cash_in_minor || 0)) +
      Math.max(0, Number(row.mpesa_in_minor || 0)) +
      Math.max(0, Number(row.card_in_minor || 0)) +
      Math.max(0, Number(row.bank_in_minor || 0)) +
      Math.max(0, Number(row.wallet_in_minor || 0));
    const outflow =
      Math.max(0, Number(row.cash_out_minor || 0)) +
      Math.max(0, Number(row.mpesa_out_minor || 0)) +
      Math.max(0, Number(row.bank_out_minor || 0));
    const prev = dailyByDate.get(row.business_date) || { inflow: 0, outflow: 0 };
    dailyByDate.set(row.business_date, {
      inflow: prev.inflow + inflow,
      outflow: prev.outflow + outflow,
    });
  }

  const histInflows = [...dailyByDate.entries()].map(([dt, v]) => ({
    date: dt,
    inflow: v.inflow,
    outflow: v.outflow,
  }));
  const meanHistInflow =
    histInflows.length > 0
      ? Math.round(histInflows.reduce((s, d) => s + d.inflow, 0) / histInflows.length)
      : Math.max(0, Math.round(Number(payload.fallback_daily_inflow_minor || 0)));
  const meanHistOutflow =
    histInflows.length > 0
      ? Math.round(histInflows.reduce((s, d) => s + d.outflow, 0) / histInflows.length)
      : Math.max(0, Math.round(Number(payload.fallback_daily_outflow_minor || 0)));

  const dowSums = new Array<number>(7).fill(0);
  const dowCounts = new Array<number>(7).fill(0);
  for (const d of histInflows) {
    const dow = new Date(`${d.date}T00:00:00Z`).getUTCDay();
    if (Number.isInteger(dow) && dow >= 0 && dow <= 6) {
      dowSums[dow] += d.inflow;
      dowCounts[dow] += 1;
    }
  }
  const dowMult = dowSums.map((sum, idx) => {
    if (meanHistInflow <= 0 || dowCounts[idx] < 2) return 1;
    const avgDow = sum / dowCounts[idx];
    return Math.max(0.55, Math.min(1.65, avgDow / meanHistInflow));
  });

  const histVariance =
    histInflows.length > 2
      ? histInflows.reduce((s, d) => s + Math.pow(d.inflow - meanHistInflow, 2), 0) /
        (histInflows.length - 1)
      : Math.pow(Math.max(100, Math.round(meanHistInflow * 0.2)), 2);
  const empiricalStdPosMinor = Math.max(0, Math.round(Math.sqrt(histVariance)));

  // Aggregate sales forecast intervals by forecast_date
  const forecastByDate = new Map<string, { p10: number; p50: number; p90: number }>();
  for (const fc of forecasts) {
    const dt = String(fc.forecast_date || '').slice(0, 10);
    const prev = forecastByDate.get(dt) || { p10: 0, p50: 0, p90: 0 };
    forecastByDate.set(dt, {
      p10: prev.p10 + Math.max(0, Math.round(Number(fc.p10_minor || 0))),
      p50: prev.p50 + Math.max(0, Math.round(Number(fc.p50_minor || 0))),
      p90: prev.p90 + Math.max(0, Math.round(Number(fc.p90_minor || 0))),
    });
  }

  // Allocate day-indexed buckets for Base, Best, Worst
  const baseDays: DayStreamBuckets[] = Array.from({ length: horizonDays + 1 }, () =>
    emptyDayBuckets()
  );
  const bestDays: DayStreamBuckets[] = Array.from({ length: horizonDays + 1 }, () =>
    emptyDayBuckets()
  );
  const worstDays: DayStreamBuckets[] = Array.from({ length: horizonDays + 1 }, () =>
    emptyDayBuckets()
  );
  const posSigmaByDay = new Array<number>(horizonDays + 1).fill(empiricalStdPosMinor);

  const dayIndexForDate = (targetDate: string, overdueFallbackDay = 3): number | null => {
    const diff = diffIsoDays(asOfDate, targetDate);
    if (diff < 1) return clampInt(overdueFallbackDay, 1, horizonDays);
    if (diff > horizonDays) return null;
    return diff;
  };

  // Populate daily POS inflows & learned baseline refunds
  for (let day = 1; day <= horizonDays; day += 1) {
    const iso = addIsoDays(asOfDate, day);
    const fc = forecastByDate.get(iso);
    let posBase: number;
    let posBest: number;
    let posWorst: number;
    let daySigma: number;

    if (fc && fc.p50 > 0) {
      posBase = fc.p50;
      posBest = Math.max(
        fc.p90,
        Math.round((posBase * (10000 + policy.best_case_uplift_bps)) / 10000)
      );
      posWorst = Math.min(
        fc.p10 > 0 ? fc.p10 : posBase,
        Math.round((posBase * (10000 - policy.worst_case_stress_bps)) / 10000)
      );
      daySigma = Math.max(
        empiricalStdPosMinor,
        Math.round((Math.max(posBest - posWorst, 0) / 2.563))
      );
    } else {
      const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
      const mult = dowMult[dow] ?? 1;
      posBase = Math.max(0, Math.round(meanHistInflow * mult));
      posBest = Math.max(
        posBase,
        Math.round((posBase * (10000 + policy.best_case_uplift_bps)) / 10000)
      );
      posWorst = Math.max(
        0,
        Math.round((posBase * (10000 - policy.worst_case_stress_bps)) / 10000)
      );
      daySigma = Math.max(empiricalStdPosMinor, Math.round(posBase * 0.18));
    }

    posSigmaByDay[day] = daySigma;
    baseDays[day].pos_receipts_minor += posBase;
    bestDays[day].pos_receipts_minor += posBest;
    worstDays[day].pos_receipts_minor += posWorst;

    if (learnedRefundBps > 0) {
      baseDays[day].refunds_minor += Math.round((posBase * learnedRefundBps) / 10000);
      bestDays[day].refunds_minor += Math.round((posBest * Math.max(0, learnedRefundBps - 50)) / 10000);
      const stressedRefundBps = Math.min(
        3500,
        Math.round((learnedRefundBps * (10000 + policy.worst_case_stress_bps)) / 10000)
      );
      worstDays[day].refunds_minor += Math.round((posWorst * stressedRefundBps) / 10000);
    }
  }

  // Track scheduled AR collections for Monte Carlo timing/rate shocks
  const scheduledArItems: Array<{
    baseDay: number;
    openMinor: number;
    rateBps: number;
  }> = [];

  for (const inv of arOpen) {
    const fx = Number(inv.fx_rate || 1) > 0 ? Number(inv.fx_rate || 1) : 1;
    const balMinor = Math.max(0, Math.round(Number(inv.balance_minor || 0) * fx));
    if (balMinor <= 0) continue;

    const ageDays = diffIsoDays(inv.due_date, asOfDate);
    const bucketKey = classifyDaysOverdueBucket(ageDays);
    const learned = rateByBucket.get(bucketKey)!;

    let baseDay: number;
    if (ageDays < 0) {
      const daysUntilDue = diffIsoDays(asOfDate, inv.due_date);
      baseDay = daysUntilDue;
    } else {
      baseDay = learned.median_collection_lag_days;
    }

    if (baseDay <= horizonDays) {
      const baseIdx = clampInt(baseDay, 1, horizonDays);
      const bestIdx = clampInt(baseDay - 3, 1, horizonDays);
      const worstIdx = clampInt(baseDay + 7, 1, horizonDays);

      const baseColl = Math.round((balMinor * learned.effective_collection_rate_bps) / 10000);
      const bestColl = Math.round((balMinor * learned.best_rate_bps) / 10000);
      const worstColl = Math.round((balMinor * learned.worst_rate_bps) / 10000);

      baseDays[baseIdx].ar_collections_minor += baseColl;
      bestDays[bestIdx].ar_collections_minor += bestColl;
      worstDays[worstIdx].ar_collections_minor += worstColl;

      scheduledArItems.push({
        baseDay: baseIdx,
        openMinor: balMinor,
        rateBps: learned.effective_collection_rate_bps,
      });
    }
  }

  // Supplier Payments (AP bills + early-payment discount capture in Best case)
  for (const bill of apOpen) {
    const fx = Number(bill.fx_rate || 1) > 0 ? Number(bill.fx_rate || 1) : 1;
    const balMinor = Math.max(0, Math.round(Number(bill.balance_minor || 0) * fx));
    if (balMinor <= 0) continue;

    const baseIdx = dayIndexForDate(bill.due_date, 2);
    if (baseIdx !== null) {
      baseDays[baseIdx].supplier_payments_minor += balMinor;
      worstDays[dayIndexForDate(bill.due_date, 1) ?? 1].supplier_payments_minor += balMinor;

      let bestPayMinor = balMinor;
      let bestDate = bill.due_date;
      if (
        bill.discount_due_date &&
        bill.discount_due_date >= asOfDate &&
        bill.discount_bps > 0
      ) {
        const rawDisc = Math.round((balMinor * bill.discount_bps) / 10000);
        const capDisc =
          bill.max_discount_minor > 0 ? Math.min(rawDisc, bill.max_discount_minor) : rawDisc;
        bestPayMinor = Math.max(0, balMinor - capDisc);
        bestDate = bill.discount_due_date;
      } else {
        bestDate = addIsoDays(bill.due_date, 5);
      }
      const bestIdx = dayIndexForDate(bestDate, 3);
      if (bestIdx !== null) {
        bestDays[bestIdx].supplier_payments_minor += bestPayMinor;
      }
    }
  }

  // Planned Purchases (approved/issued/partially received POs)
  for (const po of plannedPos) {
    const remMinor = Math.max(0, Math.round(Number(po.remaining_minor || 0)));
    if (remMinor <= 0) continue;
    const baseIdx = dayIndexForDate(po.expected_date, 5);
    if (baseIdx !== null) {
      baseDays[baseIdx].planned_purchases_minor += remMinor;
      bestDays[clampInt(baseIdx + 4, 1, horizonDays)].planned_purchases_minor += Math.round(
        remMinor * 0.9
      );
      worstDays[clampInt(baseIdx - 2, 1, horizonDays)].planned_purchases_minor += Math.round(
        (remMinor * (10000 + Math.round(policy.worst_case_stress_bps / 2))) / 10000
      );
    }
  }

  // Lease schedules -> Rent
  for (const lease of leaseObligations) {
    const amt = Math.max(0, Math.round(Number(lease.payment_minor || 0)));
    if (amt <= 0) continue;
    const idx = dayIndexForDate(lease.due_date, 2);
    if (idx !== null) {
      baseDays[idx].rent_minor += amt;
      bestDays[idx].rent_minor += amt;
      worstDays[idx].rent_minor += amt;
    }
  }

  // Tax obligations -> Taxes
  for (const tax of taxObligations) {
    const amt = Math.max(0, Math.round(Number(tax.amount_minor || 0)));
    if (amt <= 0) continue;
    const idx = dayIndexForDate(tax.due_date, 3);
    if (idx !== null) {
      baseDays[idx].taxes_minor += amt;
      bestDays[idx].taxes_minor += amt;
      worstDays[idx].taxes_minor += amt;
    }
  }

  // Payroll runs + recurring monthly payroll projection when future run is not yet created
  const payrollPeriodsCovered = new Set<string>();
  const explicitPayrollCommitments = commitments.filter(
    (c) => c.status === 'ACTIVE' && c.category === 'PAYROLL'
  );
  let latestPayrollBaseline: { net_pay_minor: number; statutory_minor: number } | null = null;

  for (const pr of payrollItems) {
    if (pr.period_ym) payrollPeriodsCovered.add(pr.period_ym);
    if (!latestPayrollBaseline && (pr.net_pay_minor > 0 || pr.statutory_minor > 0)) {
      latestPayrollBaseline = {
        net_pay_minor: Math.max(0, Math.round(Number(pr.net_pay_minor || 0))),
        statutory_minor: Math.max(0, Math.round(Number(pr.statutory_minor || 0))),
      };
    }
    if (!pr.is_paid && pr.net_pay_minor > 0) {
      const payIdx = dayIndexForDate(pr.pay_date, 2);
      if (payIdx !== null) {
        const netMinor = Math.max(0, Math.round(Number(pr.net_pay_minor || 0)));
        baseDays[payIdx].payroll_minor += netMinor;
        bestDays[payIdx].payroll_minor += netMinor;
        worstDays[payIdx].payroll_minor += netMinor;
      }
      if (pr.statutory_minor > 0) {
        const statDate = addMonthsClampDay(
          `${pr.period_ym}-01`,
          1,
          policy.statutory_remittance_day
        );
        const statIdx = dayIndexForDate(statDate, 4);
        if (statIdx !== null) {
          const statMinor = Math.max(0, Math.round(Number(pr.statutory_minor || 0)));
          baseDays[statIdx].taxes_minor += statMinor;
          bestDays[statIdx].taxes_minor += statMinor;
          worstDays[statIdx].taxes_minor += statMinor;
        }
      }
    }
  }

  // Project recurring monthly payroll for months inside horizon if not covered by an unpaid run or commitment
  if (latestPayrollBaseline && explicitPayrollCommitments.length === 0) {
    const startYear = Number(asOfDate.slice(0, 4));
    const startMonth0 = Number(asOfDate.slice(5, 7)) - 1;
    for (let m = 0; m <= Math.ceil(horizonDays / 28) + 1; m += 1) {
      const monthProbe = new Date(Date.UTC(startYear, startMonth0 + m, 1));
      const ym = monthProbe.toISOString().slice(0, 7);
      if (payrollPeriodsCovered.has(ym)) continue;
      const payDate = toMonthDayIso(
        monthProbe.getUTCFullYear(),
        monthProbe.getUTCMonth(),
        policy.payroll_pay_day
      );
      if (payDate > asOfDate && payDate <= addIsoDays(asOfDate, horizonDays)) {
        const payIdx = diffIsoDays(asOfDate, payDate);
        if (payIdx >= 1 && payIdx <= horizonDays && latestPayrollBaseline.net_pay_minor > 0) {
          baseDays[payIdx].payroll_minor += latestPayrollBaseline.net_pay_minor;
          bestDays[payIdx].payroll_minor += latestPayrollBaseline.net_pay_minor;
          worstDays[payIdx].payroll_minor += latestPayrollBaseline.net_pay_minor;
        }
      }
      const statDate = addMonthsClampDay(`${ym}-01`, 1, policy.statutory_remittance_day);
      if (statDate > asOfDate && statDate <= addIsoDays(asOfDate, horizonDays)) {
        const statIdx = diffIsoDays(asOfDate, statDate);
        if (statIdx >= 1 && statIdx <= horizonDays && latestPayrollBaseline.statutory_minor > 0) {
          baseDays[statIdx].taxes_minor += latestPayrollBaseline.statutory_minor;
          bestDays[statIdx].taxes_minor += latestPayrollBaseline.statutory_minor;
          worstDays[statIdx].taxes_minor += latestPayrollBaseline.statutory_minor;
        }
      }
    }
  }

  // Liquidity items (loans, utilities, treasury schedule)
  for (const li of liquidityItems) {
    const amt = Math.max(0, Math.round(Number(li.functional_amount_minor || 0)));
    if (amt <= 0) continue;
    const idx = dayIndexForDate(li.due_date, 2);
    if (idx === null) continue;
    const key = mapLiquidityCategoryToBucketKey(li.category, li.direction);
    baseDays[idx][key] += amt;
    bestDays[idx][key] += amt;
    worstDays[idx][key] += amt;
  }

  // User/ERP cash_flow_commitments (Rent, Payroll, Tax, Loan Repayments, Utilities, Planned Purchases, Refunds)
  for (const c of commitments) {
    if (c.status !== 'ACTIVE') continue;
    const rawAmt = Math.max(0, Math.round(Number(c.amount_minor || 0)));
    if (rawAmt <= 0) continue;
    const probBps = clampInt(Number(c.probability_bps ?? 10000), 0, 10000);
    const baseAmt = Math.round((rawAmt * probBps) / 10000);
    const bestAmt =
      c.direction === 'INFLOW'
        ? rawAmt
        : c.category === 'PLANNED_PURCHASE'
          ? Math.round(baseAmt * 0.85)
          : baseAmt;
    const worstAmt =
      c.direction === 'INFLOW'
        ? Math.round((baseAmt * (10000 - policy.worst_case_stress_bps)) / 10000)
        : rawAmt;

    const bucketKey = mapCommitmentCategoryToBucketKey(c.category, c.direction);
    const dates = expandCommitmentDates(c, asOfDate, horizonDays);
    for (const dt of dates) {
      const idx = diffIsoDays(asOfDate, dt);
      if (idx >= 1 && idx <= horizonDays) {
        baseDays[idx][bucketKey] += baseAmt;
        bestDays[idx][bucketKey] += bestAmt;
        worstDays[idx][bucketKey] += worstAmt;
      }
    }
  }

  // Fallback daily outflow only when NO explicit scheduled outflows exist (seamless onboarding parity)
  const totalScheduledOutflow = baseDays.reduce((s, d, idx) => (idx === 0 ? s : s + daySumOutflow(d)), 0);
  if (totalScheduledOutflow === 0 && meanHistOutflow > 0) {
    for (let day = 1; day <= horizonDays; day += 1) {
      baseDays[day].other_outflows_minor += meanHistOutflow;
      bestDays[day].other_outflows_minor += Math.round(meanHistOutflow * 0.92);
      worstDays[day].other_outflows_minor += Math.round(
        (meanHistOutflow * (10000 + Math.round(policy.worst_case_stress_bps / 2))) / 10000
      );
    }
  }

  // 3. Deterministic Base / Best / Worst cash curves
  const baseCashPath = new Array<number>(horizonDays + 1).fill(startingCashMinor);
  const bestCashPath = new Array<number>(horizonDays + 1).fill(startingCashMinor);
  const worstCashPath = new Array<number>(horizonDays + 1).fill(startingCashMinor);

  const categoryTotals: CashFlowCategoryTotalsMinor = {
    expected_pos_receipts_minor: 0,
    expected_ar_collections_minor: 0,
    other_inflows_minor: 0,
    supplier_payments_minor: 0,
    rent_minor: 0,
    payroll_minor: 0,
    taxes_minor: 0,
    loan_repayments_minor: 0,
    utilities_minor: 0,
    planned_purchases_minor: 0,
    refunds_minor: 0,
    other_outflows_minor: 0,
  };

  for (let day = 1; day <= horizonDays; day += 1) {
    const b = baseDays[day];
    const be = bestDays[day];
    const w = worstDays[day];

    baseCashPath[day] = baseCashPath[day - 1] + daySumInflow(b) - daySumOutflow(b);
    bestCashPath[day] = bestCashPath[day - 1] + daySumInflow(be) - daySumOutflow(be);
    worstCashPath[day] = worstCashPath[day - 1] + daySumInflow(w) - daySumOutflow(w);

    if (day <= 90) {
      categoryTotals.expected_pos_receipts_minor += b.pos_receipts_minor;
      categoryTotals.expected_ar_collections_minor += b.ar_collections_minor;
      categoryTotals.other_inflows_minor += b.other_inflows_minor;
      categoryTotals.supplier_payments_minor += b.supplier_payments_minor;
      categoryTotals.rent_minor += b.rent_minor;
      categoryTotals.payroll_minor += b.payroll_minor;
      categoryTotals.taxes_minor += b.taxes_minor;
      categoryTotals.loan_repayments_minor += b.loan_repayments_minor;
      categoryTotals.utilities_minor += b.utilities_minor;
      categoryTotals.planned_purchases_minor += b.planned_purchases_minor;
      categoryTotals.refunds_minor += b.refunds_minor;
      categoryTotals.other_outflows_minor += b.other_outflows_minor;
    }
  }

  // 4. Monte Carlo Simulation for Shortfall Probabilities (30 / 60 / 90d), p10/p90 bands & Minimum Reserve
  const seedBase =
    Number(payload.seed) ||
    `${payload.business_id}:${scopeBranchId}:${asOfDate}`.split('').reduce(
      (acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0,
      2166136261
    );
  const rng = mulberry32(seedBase);
  const threshold = policy.min_cash_threshold_minor;

  const cashMatrixByDay: number[][] = Array.from({ length: horizonDays + 1 }, () =>
    new Array<number>(trials)
  );
  const maxDrawdowns90: number[] = new Array<number>(trials);
  let shortfall30Count = 0;
  let shortfall60Count = 0;
  let shortfall90Count = 0;
  const firstShortageDays: number[] = [];

  const regimeStressSigma = Math.max(0.04, policy.worst_case_stress_bps / 24000);

  for (let tr = 0; tr < trials; tr += 1) {
    let cash = startingCashMinor;
    let min30 = cash;
    let min60 = cash;
    let min90 = cash;
    let firstBreachDay: number | null = cash < threshold ? 0 : null;

    // Persistent macroeconomic/demand regime factor for this trial
    const demandRegimeMult = Math.max(0.45, Math.min(1.55, 1 + normalSample(rng) * regimeStressSigma));
    const arExtraBuckets = new Array<number>(horizonDays + 1).fill(0);

    // Sample AR realization & timing jitter per open invoice
    for (const ar of scheduledArItems) {
      const rateProb = Math.max(0, Math.min(1, ar.rateBps / 10000));
      // Add slight correlation with regime
      const adjProb = Math.max(0.02, Math.min(0.99, rateProb * (0.85 + 0.15 * demandRegimeMult)));
      if (rng() <= adjProb) {
        const delayJitter = rng() < 0.25 ? Math.floor(rng() * 10) : 0;
        const collectDay = clampInt(ar.baseDay + delayJitter, 1, horizonDays);
        arExtraBuckets[collectDay] += ar.openMinor;
      }
    }

    cashMatrixByDay[0][tr] = cash;

    for (let day = 1; day <= horizonDays; day += 1) {
      const b = baseDays[day];
      const basePos = b.pos_receipts_minor;
      const sigma = posSigmaByDay[day];
      const simPos = Math.max(
        0,
        Math.round(basePos * demandRegimeMult + normalSample(rng) * sigma)
      );
      const simRefund =
        learnedRefundBps > 0
          ? Math.max(
              0,
              Math.round((simPos * learnedRefundBps * (0.85 + rng() * 0.4)) / 10000)
            )
          : 0;
      const baseAutoRefund =
        learnedRefundBps > 0 ? Math.round((basePos * learnedRefundBps) / 10000) : 0;
      const explicitRefundDelta = Math.max(0, b.refunds_minor - baseAutoRefund);

      // Small execution jitter on discretionary planned purchases / utilities (+/- 6%)
      const discretionaryShock =
        b.planned_purchases_minor > 0 ? Math.round(b.planned_purchases_minor * (0.94 + rng() * 0.14)) : 0;
      const fixedOutflows =
        b.supplier_payments_minor +
        b.rent_minor +
        b.payroll_minor +
        b.taxes_minor +
        b.loan_repayments_minor +
        b.utilities_minor +
        b.other_outflows_minor +
        explicitRefundDelta;

      const dayInflow = simPos + arExtraBuckets[day] + b.other_inflows_minor;
      const dayOutflow = fixedOutflows + discretionaryShock + simRefund;

      cash = cash + dayInflow - dayOutflow;
      cashMatrixByDay[day][tr] = cash;

      if (day <= 30 && cash < min30) min30 = cash;
      if (day <= 60 && cash < min60) min60 = cash;
      if (day <= 90 && cash < min90) min90 = cash;
      if (day <= 90 && firstBreachDay === null && cash < threshold) {
        firstBreachDay = day;
      }
    }

    if (min30 < threshold) shortfall30Count += 1;
    if (min60 < threshold) shortfall60Count += 1;
    if (min90 < threshold) shortfall90Count += 1;
    if (firstBreachDay !== null && firstBreachDay >= 1) {
      firstShortageDays.push(firstBreachDay);
    }
    maxDrawdowns90[tr] = Math.max(0, startingCashMinor - min90);
  }

  const shortfallProb30 = clampInt(Math.round((shortfall30Count / trials) * 10000), 0, 10000);
  const shortfallProb60 = clampInt(Math.round((shortfall60Count / trials) * 10000), 0, 10000);
  const shortfallProb90 = clampInt(Math.round((shortfall90Count / trials) * 10000), 0, 10000);

  // Build daily series with p10 & p90 bands
  const dailySeries: CashFlowDayPoint[] = [];
  for (let day = 1; day <= horizonDays; day += 1) {
    const sortedCol = [...cashMatrixByDay[day]].sort((a, b) => a - b);
    const p10Cash = quantileSorted(sortedCol, 0.1);
    const p90Cash = quantileSorted(sortedCol, 0.9);
    const b = baseDays[day];
    dailySeries.push({
      day,
      date: addIsoDays(asOfDate, day),
      base_cash_minor: baseCashPath[day],
      best_cash_minor: bestCashPath[day],
      worst_cash_minor: worstCashPath[day],
      p10_cash_minor: p10Cash,
      p90_cash_minor: p90Cash,
      base_inflow_minor: daySumInflow(b),
      base_outflow_minor: daySumOutflow(b),
      pos_receipts_minor: b.pos_receipts_minor,
      ar_collections_minor: b.ar_collections_minor,
      other_inflows_minor: b.other_inflows_minor,
      supplier_payments_minor: b.supplier_payments_minor,
      rent_minor: b.rent_minor,
      payroll_minor: b.payroll_minor,
      taxes_minor: b.taxes_minor,
      loan_repayments_minor: b.loan_repayments_minor,
      utilities_minor: b.utilities_minor,
      planned_purchases_minor: b.planned_purchases_minor,
      refunds_minor: b.refunds_minor,
      other_outflows_minor: b.other_outflows_minor,
    });
  }

  // Horizon window summaries (30 / 60 / 90 days)
  const horizons: CashFlowHorizonWindowSummary[] = ([30, 60, 90] as const).map((h) => {
    const idx = Math.min(h, dailySeries.length);
    const slice = dailySeries.slice(0, idx);
    const last = slice[slice.length - 1];
    const totalInflows = slice.reduce((s, d) => s + d.base_inflow_minor, 0);
    const totalOutflows = slice.reduce((s, d) => s + d.base_outflow_minor, 0);
    const p10Min = slice.reduce((m, d) => Math.min(m, d.p10_cash_minor), startingCashMinor);
    const prob = h === 30 ? shortfallProb30 : h === 60 ? shortfallProb60 : shortfallProb90;
    return {
      horizon_days: h,
      shortfall_probability_bps: prob,
      base_closing_cash_minor: last ? last.base_cash_minor : startingCashMinor,
      best_closing_cash_minor: last ? last.best_cash_minor : startingCashMinor,
      worst_closing_cash_minor: last ? last.worst_cash_minor : startingCashMinor,
      p10_min_cash_minor: p10Min,
      total_inflows_base_minor: totalInflows,
      total_outflows_base_minor: totalOutflows,
      net_cash_flow_base_minor: totalInflows - totalOutflows,
    };
  });

  // Shortage dates
  const baseBreach = dailySeries.find((d) => d.base_cash_minor < threshold);
  const worstBreach = dailySeries.find((d) => d.worst_cash_minor < threshold);
  const estimatedShortageBase = baseBreach ? baseBreach.date : null;
  const estimatedShortageWorst = worstBreach ? worstBreach.date : null;
  let estimatedShortageExpected: string | null = null;
  if (firstShortageDays.length > 0 && (shortfallProb90 >= 500 || baseBreach || worstBreach)) {
    const medianDay = medianInt(firstShortageDays, horizonDays);
    estimatedShortageExpected = addIsoDays(asOfDate, medianDay);
  }

  // Recommended Minimum Cash Reserve
  const horizon90 = horizons[2];
  const avgDailyOutflowBase =
    horizon90 && horizon90.total_outflows_base_minor > 0
      ? Math.round(horizon90.total_outflows_base_minor / Math.min(90, dailySeries.length || 90))
      : 0;
  const operatingCoverageMinor = Math.round(avgDailyOutflowBase * policy.reserve_coverage_days);
  const sortedDrawdowns = [...maxDrawdowns90].sort((a, b) => a - b);
  const confidenceQuantile = Math.max(
    0.5,
    Math.min(0.99, 1 - policy.target_shortfall_tolerance_bps / 10000)
  );
  const quantileDrawdownMinor = quantileSorted(sortedDrawdowns, confidenceQuantile);
  const tailRiskReserveMinor = Math.max(0, threshold + quantileDrawdownMinor);
  const recommendedMinReserveMinor = Math.max(operatingCoverageMinor, tailRiskReserveMinor);
  const reserveGapMinor = startingCashMinor - recommendedMinReserveMinor;

  const reserveBasisNote =
    recommendedMinReserveMinor === tailRiskReserveMinor && tailRiskReserveMinor > operatingCoverageMinor
      ? `Tail-risk buffer (${((1 - policy.target_shortfall_tolerance_bps / 10000) * 100).toFixed(1)}% Monte Carlo drawdown coverage + floor)`
      : `${policy.reserve_coverage_days}-day operating outflow coverage`;

  return {
    starting_cash_minor: startingCashMinor,
    learned_collection_rates: learnedRates,
    learned_refund_rate_bps: learnedRefundBps,
    daily_series: dailySeries,
    horizons,
    category_totals_90d: categoryTotals,
    shortfall_prob_30d_bps: shortfallProb30,
    shortfall_prob_60d_bps: shortfallProb60,
    shortfall_prob_90d_bps: shortfallProb90,
    estimated_shortage_date_base: estimatedShortageBase,
    estimated_shortage_date_worst: estimatedShortageWorst,
    estimated_shortage_date_expected: estimatedShortageExpected,
    recommended_min_reserve_minor: recommendedMinReserveMinor,
    reserve_gap_minor: reserveGapMinor,
    reserve_basis_note: reserveBasisNote,
  };
}

export function computeCashFlowForecast(
  payload: CashFlowDatasetPayload
): CashFlowForecastResult {
  const scopeBranchId = String(payload.branch_id || '__consolidated__').trim() || '__consolidated__';
  const asOfDate = String(payload.as_of_date || '').slice(0, 10);
  const horizonDays = clampInt(Number(payload.horizon_days || 90), 30, 180);
  const trials = clampInt(Number(payload.simulation_trials || 600), 100, 2000);
  const branches = payload.branches || [];
  const isConsolidated = scopeBranchId === '__consolidated__';

  const startingCashMinor = isConsolidated
    ? branches.reduce((s, b) => s + Math.round(Number(b.opening_cash_minor || 0)), 0)
    : (() => {
        const found = branches.find((b) => b.id === scopeBranchId);
        return found ? Math.round(Number(found.opening_cash_minor || 0)) : 0;
      })();

  const mainOut = runSingleScopeCashFlow({
    scopeBranchId,
    startingCashMinor,
    payload,
    policy: payload.policy,
    trials,
  });

  const branchBreakdown: CashFlowBranchBreakdownSummary[] = [];
  if (isConsolidated && branches.length > 0) {
    const branchTrials = clampInt(Math.round(trials / 2), 150, 400);
    for (const br of branches) {
      const brOut = runSingleScopeCashFlow({
        scopeBranchId: br.id,
        startingCashMinor: Math.round(Number(br.opening_cash_minor || 0)),
        payload,
        policy: payload.policy,
        trials: branchTrials,
      });
      const h90 = brOut.horizons[2];
      branchBreakdown.push({
        branch_id: br.id,
        branch_name: br.name,
        starting_cash_minor: brOut.starting_cash_minor,
        base_closing_90d_minor: h90 ? h90.base_closing_cash_minor : brOut.starting_cash_minor,
        best_closing_90d_minor: h90 ? h90.best_closing_cash_minor : brOut.starting_cash_minor,
        worst_closing_90d_minor: h90 ? h90.worst_closing_cash_minor : brOut.starting_cash_minor,
        shortfall_prob_30d_bps: brOut.shortfall_prob_30d_bps,
        shortfall_prob_60d_bps: brOut.shortfall_prob_60d_bps,
        shortfall_prob_90d_bps: brOut.shortfall_prob_90d_bps,
        estimated_shortage_date_base: brOut.estimated_shortage_date_base,
        estimated_shortage_date_worst: brOut.estimated_shortage_date_worst,
        recommended_min_reserve_minor: brOut.recommended_min_reserve_minor,
        reserve_gap_minor: brOut.reserve_gap_minor,
      });
    }
  } else {
    const br = branches.find((b) => b.id === scopeBranchId);
    const h90 = mainOut.horizons[2];
    branchBreakdown.push({
      branch_id: scopeBranchId,
      branch_name: br ? br.name : scopeBranchId,
      starting_cash_minor: mainOut.starting_cash_minor,
      base_closing_90d_minor: h90 ? h90.base_closing_cash_minor : mainOut.starting_cash_minor,
      best_closing_90d_minor: h90 ? h90.best_closing_cash_minor : mainOut.starting_cash_minor,
      worst_closing_90d_minor: h90 ? h90.worst_closing_cash_minor : mainOut.starting_cash_minor,
      shortfall_prob_30d_bps: mainOut.shortfall_prob_30d_bps,
      shortfall_prob_60d_bps: mainOut.shortfall_prob_60d_bps,
      shortfall_prob_90d_bps: mainOut.shortfall_prob_90d_bps,
      estimated_shortage_date_base: mainOut.estimated_shortage_date_base,
      estimated_shortage_date_worst: mainOut.estimated_shortage_date_worst,
      recommended_min_reserve_minor: mainOut.recommended_min_reserve_minor,
      reserve_gap_minor: mainOut.reserve_gap_minor,
    });
  }

  return {
    business_id: payload.business_id,
    branch_id: scopeBranchId,
    as_of_date: asOfDate,
    horizon_days: horizonDays,
    presentation_currency: payload.presentation_currency || 'KES',
    starting_cash_minor: mainOut.starting_cash_minor,
    recommended_min_reserve_minor: mainOut.recommended_min_reserve_minor,
    reserve_gap_minor: mainOut.reserve_gap_minor,
    reserve_basis_note: mainOut.reserve_basis_note,
    shortfall_prob_30d_bps: mainOut.shortfall_prob_30d_bps,
    shortfall_prob_60d_bps: mainOut.shortfall_prob_60d_bps,
    shortfall_prob_90d_bps: mainOut.shortfall_prob_90d_bps,
    estimated_shortage_date_base: mainOut.estimated_shortage_date_base,
    estimated_shortage_date_worst: mainOut.estimated_shortage_date_worst,
    estimated_shortage_date_expected: mainOut.estimated_shortage_date_expected,
    horizons: mainOut.horizons,
    category_totals_90d: mainOut.category_totals_90d,
    learned_collection_rates: mainOut.learned_collection_rates,
    daily_series: mainOut.daily_series,
    branch_breakdown: branchBreakdown,
    simulation_trials: trials,
    learned_refund_rate_bps: mainOut.learned_refund_rate_bps,
    has_unverified_rules: payload.policy.has_unverified_rules,
  };
}

export function buildCashFlowCommitmentSettlementJournal(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  commitment: CashFlowCommitmentRecord;
  amountMinor: number;
  idempotencyKey?: string;
  actorUid?: string;
}): PostingJournalInput {
  const amountMinor = Math.max(1, Math.round(Number(opts.amountMinor || 0)));
  const amountKes = minorToKes(amountMinor);
  const cashCode = opts.commitment.cash_account_code || '1020';
  const offsetCode =
    opts.commitment.expense_or_liability_account_code ||
    (opts.commitment.category === 'LOAN_REPAYMENT'
      ? '2400'
      : opts.commitment.category === 'TAX'
        ? '2100'
        : opts.commitment.category === 'RENT'
          ? '5210'
          : opts.commitment.category === 'UTILITIES'
            ? '5220'
            : '5230');

  const isInflow = opts.commitment.direction === 'INFLOW';
  const balanced = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'MANUAL',
    source_id: opts.commitment.id,
    memo: `Cash-flow ${opts.commitment.category.toLowerCase()} settlement: ${opts.commitment.title}`,
    currency: (opts.commitment.currency || 'KES') as ErpCurrencyCode,
    fx_rate: 1,
    created_by: opts.actorUid,
    lines: isInflow
      ? [
          { account_code: cashCode, debit_kes: amountKes, credit_kes: 0, line_memo: opts.commitment.title },
          { account_code: offsetCode, debit_kes: 0, credit_kes: amountKes, line_memo: opts.commitment.title },
        ]
      : [
          { account_code: offsetCode, debit_kes: amountKes, credit_kes: 0, line_memo: opts.commitment.title },
          { account_code: cashCode, debit_kes: 0, credit_kes: amountKes, line_memo: opts.commitment.title },
        ],
  });

  return {
    id: balanced.id,
    business_id: balanced.business_id,
    legal_entity_id: balanced.legal_entity_id,
    branch_id: balanced.branch_id,
    entry_date: balanced.entry_date,
    source_type: balanced.source_type,
    source_id: balanced.source_id || opts.commitment.id,
    memo: balanced.memo,
    currency: balanced.currency,
    fx_rate: balanced.fx_rate,
    created_by: balanced.created_by,
    lines: (balanced.lines || []).map((ln) => ({
      account_code: ln.account_code,
      debit_minor: kesToMinor(ln.debit_kes),
      credit_minor: kesToMinor(ln.credit_kes),
      branch_id: opts.branchId,
      line_memo: ln.line_memo,
      dimension_tag: ln.dimension_tag,
    })),
  };
}
