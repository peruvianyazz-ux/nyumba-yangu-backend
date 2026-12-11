import type {
  ClientForecastIntervalRow,
  ClientForecastSuiteResult,
  DailyCategorySummaryRow,
  DailySkuBranchSummaryRow,
  ForecastCalendarRuleRecord,
  ForecastGranularity,
  SkuStockSnapshot,
} from '../shared/analytics/types.ts';

export type ForecastModelName =
  | 'moving_average'
  | 'weighted_moving_average'
  | 'simple_exponential_smoothing'
  | 'double_exponential_smoothing'
  | 'holt_winters'
  | 'seasonal_naive'
  | 'linear_regression';

export const ALL_FORECAST_MODELS: readonly ForecastModelName[] = [
  'moving_average',
  'weighted_moving_average',
  'simple_exponential_smoothing',
  'double_exponential_smoothing',
  'holt_winters',
  'seasonal_naive',
  'linear_regression',
];

export const Z_80 = 1.2815515655446004;

export interface DailyDemandObservation {
  date: string; // YYYY-MM-DD
  value: number;
  inStock?: boolean;
  isStockoutDay?: boolean;
  openingStockQty?: number | null;
  closingStockQty?: number | null;
  stockoutHours?: number | null;
}

export interface DateRangeWindow {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
  weight?: number;
}

export interface KenyanCalendarOptions {
  calendarRules?: readonly ForecastCalendarRuleRecord[];
  /** Optional explicit school term date ranges (prefer passing effective-dated calendarRules from D1) */
  schoolTermRanges?: readonly DateRangeWindow[];
  /**
   * When no `public_holiday` rules are supplied in `calendarRules`, use fixed-date
   * statutory Kenyan holidays (Jan 1, May 1, Jun 1, Oct 10, Oct 20, Dec 12, Dec 25, Dec 26).
   * Defaults to true for offline/library ergonomics; pass false to rely strictly on DB rows.
   */
  fallbackFixedKenyaHolidays?: boolean;
  /** Pay-cycle month-end window: day >= monthEndStartDay (default 25) or day <= monthStartEndDay (default 3) */
  monthEndStartDay?: number;
  monthStartEndDay?: number;
}

export interface KenyaCalendarFeatures {
  date: string;
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  isPublicHoliday: number; // 0 or weighted (>= 0)
  isSchoolTerm: number; // 0 or weighted (>= 0)
  isMonthEnd: number; // 0 or weighted (>= 0)
}

export interface StockoutDayDiagnostic {
  date: string;
  observedValue: number;
  correctedValue: number;
  wasCorrected: boolean;
  reason: 'in_stock' | 'partial_day_stockout' | 'full_stockout_imputed' | 'zero_closing_stock_imputed';
}

export interface StockoutCorrectionResult {
  series: Array<{ date: string; value: number; observedValue: number; isStockout: boolean }>;
  stockoutDaysDetected: number;
  stockoutDaysCorrected: number;
  totalObserved: number;
  totalCorrected: number;
  diagnostics: StockoutDayDiagnostic[];
}

export interface PointForecastStep {
  horizon: number;
  date: string;
  p10: number;
  p50: number;
  p90: number;
}

export interface PeriodForecastInterval {
  granularity: ForecastGranularity;
  periodKey: string;
  forecastDate: string;
  horizon: number;
  p10: number;
  p50: number;
  p90: number;
}

export interface BacktestMetrics {
  model: ForecastModelName;
  mae: number;
  rmse: number;
  mape: number;
  wape: number;
  coverage80: number;
  points: number;
  originsEvaluated: number;
}

export interface SingleModelForecastResult {
  model: ForecastModelName;
  params: Record<string, number | string | boolean>;
  fittedResiduals: number[];
  dailyForecasts: PointForecastStep[];
  weeklyForecasts: PeriodForecastInterval[];
  monthlyForecasts: PeriodForecastInterval[];
}

export interface AutoForecastResult {
  selectedModel: ForecastModelName;
  selectionMetric: 'wape' | 'mape';
  backtestMetrics: BacktestMetrics;
  candidateMetrics: BacktestMetrics[];
  stockoutCorrection: StockoutCorrectionResult;
  dailyForecasts: PointForecastStep[];
  weeklyForecasts: PeriodForecastInterval[];
  monthlyForecasts: PeriodForecastInterval[];
  params: Record<string, number | string | boolean>;
}

export interface ForecastOptions extends KenyanCalendarOptions {
  horizonDays?: number;
  seasonLength?: number;
  allowNegative?: boolean;
  isMonetary?: boolean;
  enableStockoutCorrection?: boolean;
  candidateModels?: readonly ForecastModelName[];
  selectionMetric?: 'wape' | 'mape';
  backtestHorizon?: number;
  maxBacktestOrigins?: number;
  minTrainSize?: number;
  maWindow?: number;
  wmaWindow?: number;
  sesAlpha?: number;
  holtAlpha?: number;
  holtBeta?: number;
  holtPhi?: number;
  hwAlpha?: number;
  hwBeta?: number;
  hwGamma?: number;
  hwSeasonalMode?: 'additive' | 'multiplicative' | 'auto';
  ridgeLambda?: number;
}

// Fixed-date statutory Kenyan public holidays (MM-DD) used only as fallback when DB rules have no public_holiday entries.
const FIXED_KENYA_STATUTORY_HOLIDAYS_MMDD = new Set<string>([
  '01-01', // New Year's Day
  '05-01', // Labour Day
  '06-01', // Madaraka Day
  '10-10', // Mazingira Day
  '10-20', // Mashujaa Day
  '12-12', // Jamhuri Day
  '12-25', // Christmas Day
  '12-26', // Boxing Day
]);

export function parseIsoDateUtc(isoDate: string): Date {
  const clean = String(isoDate || '').slice(0, 10);
  const [y, m, d] = clean.split('-').map((v) => Number.parseInt(v, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return new Date(Date.UTC(2026, 0, 1));
  }
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatIsoDateUtc(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

export function addDaysIso(isoDate: string, days: number): string {
  const dt = parseIsoDateUtc(isoDate);
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatIsoDateUtc(dt);
}

export function isoWeekKey(isoDate: string): string {
  const dt = parseIsoDateUtc(isoDate);
  const target = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
  const weekNo = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
  return `${target.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function monthKeyFromIso(isoDate: string): string {
  return String(isoDate || '').slice(0, 7);
}

function isRuleActiveOnDate(
  rule: { effective_from: string; effective_to?: string | null; active?: boolean | number },
  isoDate: string
): boolean {
  if (rule.active === false || rule.active === 0) return false;
  const from = String(rule.effective_from || '').slice(0, 10);
  const to = rule.effective_to ? String(rule.effective_to).slice(0, 10) : from;
  if (!from) return false;
  return isoDate >= from && isoDate <= (to || from);
}

export function extractKenyanCalendarFeatures(
  isoDate: string,
  opts?: KenyanCalendarOptions
): KenyaCalendarFeatures {
  const cleanDate = String(isoDate || '').slice(0, 10);
  const dt = parseIsoDateUtc(cleanDate);
  const dayOfWeek = dt.getUTCDay(); // 0=Sun .. 6=Sat
  const dom = dt.getUTCDate();

  const rules = opts?.calendarRules || [];
  const holidayRules = rules.filter((r) => r.event_type === 'public_holiday');
  const schoolRules = rules.filter((r) => r.event_type === 'school_term');
  const monthEndRules = rules.filter((r) => r.event_type === 'month_end');

  let isPublicHoliday = 0;
  for (const r of holidayRules) {
    if (isRuleActiveOnDate(r, cleanDate)) {
      isPublicHoliday = Math.max(isPublicHoliday, Number(r.weight ?? 1) || 1);
    }
  }
  const fallbackFixed = opts?.fallbackFixedKenyaHolidays ?? true;
  if (isPublicHoliday === 0 && holidayRules.length === 0 && fallbackFixed) {
    const mmdd = cleanDate.slice(5, 10);
    if (FIXED_KENYA_STATUTORY_HOLIDAYS_MMDD.has(mmdd)) {
      isPublicHoliday = 1;
    }
  }

  let isSchoolTerm = 0;
  for (const r of schoolRules) {
    if (isRuleActiveOnDate(r, cleanDate)) {
      isSchoolTerm = Math.max(isSchoolTerm, Number(r.weight ?? 1) || 1);
    }
  }
  for (const w of opts?.schoolTermRanges || []) {
    if (cleanDate >= w.start.slice(0, 10) && cleanDate <= w.end.slice(0, 10)) {
      isSchoolTerm = Math.max(isSchoolTerm, Number(w.weight ?? 1) || 1);
    }
  }

  let isMonthEnd = 0;
  for (const r of monthEndRules) {
    if (isRuleActiveOnDate(r, cleanDate)) {
      isMonthEnd = Math.max(isMonthEnd, Number(r.weight ?? 1) || 1);
    }
  }
  if (isMonthEnd === 0 && monthEndRules.length === 0) {
    const endStart = opts?.monthEndStartDay ?? 25;
    const startEnd = opts?.monthStartEndDay ?? 3;
    if (dom >= endStart || dom <= startEnd) {
      isMonthEnd = 1;
    }
  }

  return {
    date: cleanDate,
    dayOfWeek,
    isPublicHoliday,
    isSchoolTerm,
    isMonthEnd,
  };
}

/**
 * Fill gaps between min and max date with zero-value observations (preserving stockout signals).
 */
export function normalizeDenseDailyObservations(
  observations: readonly DailyDemandObservation[]
): DailyDemandObservation[] {
  if (observations.length === 0) return [];
  const byDate = new Map<string, DailyDemandObservation>();
  for (const obs of observations) {
    const d = String(obs.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const prev = byDate.get(d);
    if (!prev) {
      byDate.set(d, { ...obs, date: d, value: Number(obs.value) || 0 });
    } else {
      byDate.set(d, {
        date: d,
        value: (Number(prev.value) || 0) + (Number(obs.value) || 0),
        inStock:
          prev.inStock === false || obs.inStock === false
            ? false
            : prev.inStock ?? obs.inStock,
        isStockoutDay: Boolean(prev.isStockoutDay || obs.isStockoutDay),
        openingStockQty: obs.openingStockQty ?? prev.openingStockQty,
        closingStockQty: obs.closingStockQty ?? prev.closingStockQty,
        stockoutHours:
          prev.stockoutHours != null || obs.stockoutHours != null
            ? Math.min(24, Math.max(0, (prev.stockoutHours ?? 0) + (obs.stockoutHours ?? 0)))
            : undefined,
      });
    }
  }
  const dates = Array.from(byDate.keys()).sort();
  if (dates.length === 0) return [];
  const start = dates[0];
  const end = dates[dates.length - 1];
  const out: DailyDemandObservation[] = [];
  let cur = start;
  let guard = 0;
  while (cur <= end && guard < 2000) {
    const found = byDate.get(cur);
    out.push(found ?? { date: cur, value: 0, inStock: true });
    cur = addDaysIso(cur, 1);
    guard += 1;
  }
  return out;
}

function isObservationStockout(obs: DailyDemandObservation): {
  isStockout: boolean;
  reason: StockoutDayDiagnostic['reason'];
} {
  if (obs.stockoutHours != null && obs.stockoutHours > 0 && obs.stockoutHours < 24 && obs.value > 0) {
    return { isStockout: true, reason: 'partial_day_stockout' };
  }
  if (
    obs.isStockoutDay === true ||
    obs.inStock === false ||
    (obs.openingStockQty != null && obs.openingStockQty <= 0) ||
    (obs.stockoutHours != null && obs.stockoutHours >= 24)
  ) {
    return { isStockout: true, reason: 'full_stockout_imputed' };
  }
  if (obs.closingStockQty != null && obs.closingStockQty <= 0) {
    return { isStockout: true, reason: 'zero_closing_stock_imputed' };
  }
  return { isStockout: false, reason: 'in_stock' };
}

/**
 * Estimates true latent demand on days when an item was partially or fully out of stock.
 * Never reduces observed sales (censored demand lower bound: corrected >= observed).
 */
export function correctStockoutDemand(
  observations: readonly DailyDemandObservation[],
  opts?: KenyanCalendarOptions & { enabled?: boolean }
): StockoutCorrectionResult {
  const dense = normalizeDenseDailyObservations(observations);
  const enabled = opts?.enabled ?? true;
  if (dense.length === 0) {
    return {
      series: [],
      stockoutDaysDetected: 0,
      stockoutDaysCorrected: 0,
      totalObserved: 0,
      totalCorrected: 0,
      diagnostics: [],
    };
  }

  const flags = dense.map((obs) => isObservationStockout(obs));
  const uncensoredIndices: number[] = [];
  for (let i = 0; i < dense.length; i += 1) {
    if (!flags[i].isStockout) uncensoredIndices.push(i);
  }

  // Fallback mean if every day was flagged
  const uncensoredValues = uncensoredIndices.map((idx) => Math.max(0, dense[idx].value));
  const globalUncensoredMean =
    uncensoredValues.length > 0
      ? uncensoredValues.reduce((s, v) => s + v, 0) / uncensoredValues.length
      : dense.reduce((s, o) => s + Math.max(0, o.value), 0) / dense.length;

  // Same-day-of-week uncensored average & overall DOW multipliers
  const dowSums = new Array<number>(7).fill(0);
  const dowCounts = new Array<number>(7).fill(0);
  const monthEndValues: number[] = [];
  const nonMonthEndValues: number[] = [];

  for (const idx of uncensoredIndices) {
    const obs = dense[idx];
    const feat = extractKenyanCalendarFeatures(obs.date, opts);
    const val = Math.max(0, obs.value);
    dowSums[feat.dayOfWeek] += val;
    dowCounts[feat.dayOfWeek] += 1;
    if (feat.isMonthEnd > 0) monthEndValues.push(val);
    else nonMonthEndValues.push(val);
  }

  const dowMean = dowSums.map((sum, d) =>
    dowCounts[d] > 0 ? sum / dowCounts[d] : globalUncensoredMean
  );
  const monthEndMean =
    monthEndValues.length >= 2
      ? monthEndValues.reduce((s, v) => s + v, 0) / monthEndValues.length
      : globalUncensoredMean;
  const nonMonthEndMean =
    nonMonthEndValues.length >= 2
      ? nonMonthEndValues.reduce((s, v) => s + v, 0) / nonMonthEndValues.length
      : globalUncensoredMean;
  const monthEndRatio =
    nonMonthEndMean > 1e-6
      ? Math.max(0.75, Math.min(2.0, monthEndMean / nonMonthEndMean))
      : 1.0;

  let stockoutDaysDetected = 0;
  let stockoutDaysCorrected = 0;
  let totalObserved = 0;
  let totalCorrected = 0;

  const series: StockoutCorrectionResult['series'] = [];
  const diagnostics: StockoutDayDiagnostic[] = [];

  for (let i = 0; i < dense.length; i += 1) {
    const obs = dense[i];
    const observed = Number(obs.value) || 0;
    totalObserved += observed;
    const { isStockout, reason } = flags[i];
    if (isStockout) stockoutDaysDetected += 1;

    if (!enabled || !isStockout) {
      totalCorrected += observed;
      series.push({ date: obs.date, value: observed, observedValue: observed, isStockout });
      diagnostics.push({
        date: obs.date,
        observedValue: observed,
        correctedValue: observed,
        wasCorrected: false,
        reason: isStockout ? reason : 'in_stock',
      });
      continue;
    }

    let estimated = observed;
    if (reason === 'partial_day_stockout' && obs.stockoutHours != null && obs.stockoutHours > 0) {
      const openFraction = Math.max(0.25, (24 - obs.stockoutHours) / 24);
      estimated = observed / openFraction;
    } else {
      // Local recency-weighted uncensored neighborhood (±14 days)
      let weightedSum = 0;
      let weightSum = 0;
      for (const uIdx of uncensoredIndices) {
        const dist = Math.abs(uIdx - i);
        if (dist <= 14) {
          const w = 1 / (1 + dist * 0.35);
          weightedSum += Math.max(0, dense[uIdx].value) * w;
          weightSum += w;
        }
      }
      const localBaseline = weightSum > 0 ? weightedSum / weightSum : globalUncensoredMean;
      const feat = extractKenyanCalendarFeatures(obs.date, opts);
      const dowBaseline = dowMean[feat.dayOfWeek];
      const dowFactor =
        globalUncensoredMean > 1e-6
          ? Math.max(0.5, Math.min(1.8, dowBaseline / globalUncensoredMean))
          : 1.0;
      const calendarBoost = feat.isMonthEnd > 0 ? monthEndRatio : 1.0;

      const blended =
        uncensoredIndices.length > 0
          ? 0.55 * (localBaseline * (weightSum > 0 ? 1 : dowFactor)) + 0.45 * dowBaseline
          : observed;
      estimated = blended * (feat.isMonthEnd > 0 ? calendarBoost : 1.0);
    }

    const corrected = Math.max(observed, Math.round(estimated * 10000) / 10000);
    const wasCorrected = corrected > observed + 1e-6;
    if (wasCorrected) stockoutDaysCorrected += 1;
    totalCorrected += corrected;
    series.push({
      date: obs.date,
      value: corrected,
      observedValue: observed,
      isStockout: true,
    });
    diagnostics.push({
      date: obs.date,
      observedValue: observed,
      correctedValue: corrected,
      wasCorrected,
      reason,
    });
  }

  return {
    series,
    stockoutDaysDetected,
    stockoutDaysCorrected,
    totalObserved,
    totalCorrected,
    diagnostics,
  };
}

// ============================================================================
// Metrics: MAPE, WAPE, MAE, RMSE, Coverage
// ============================================================================

export function computeMae(actual: readonly number[], predicted: readonly number[]): number {
  const n = Math.min(actual.length, predicted.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    sum += Math.abs(actual[i] - predicted[i]);
  }
  return sum / n;
}

export function computeRmse(actual: readonly number[], predicted: readonly number[]): number {
  const n = Math.min(actual.length, predicted.length);
  if (n === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const err = actual[i] - predicted[i];
    sumSq += err * err;
  }
  return Math.sqrt(sumSq / n);
}

/**
 * Mean Absolute Percentage Error (decimal fraction, e.g. 0.12 = 12%).
 * Evaluated over points where |actual| > eps to avoid division-by-zero on zero-sale SKU days.
 */
export function computeMape(actual: readonly number[], predicted: readonly number[]): number {
  const n = Math.min(actual.length, predicted.length);
  if (n === 0) return 0;
  let apeSum = 0;
  let nonZeroCount = 0;
  let maxPredOnZero = 0;
  for (let i = 0; i < n; i += 1) {
    const a = actual[i];
    const p = predicted[i];
    if (Math.abs(a) > 1e-9) {
      apeSum += Math.abs(a - p) / Math.abs(a);
      nonZeroCount += 1;
    } else {
      maxPredOnZero = Math.max(maxPredOnZero, Math.abs(p));
    }
  }
  if (nonZeroCount === 0) {
    return maxPredOnZero <= 1e-9 ? 0 : 1;
  }
  return apeSum / nonZeroCount;
}

/**
 * Weighted Absolute Percentage Error (decimal fraction, e.g. 0.10 = 10%):
 * sum(|actual - predicted|) / sum(|actual|). Robust for intermittent SKU demand.
 */
export function computeWape(actual: readonly number[], predicted: readonly number[]): number {
  const n = Math.min(actual.length, predicted.length);
  if (n === 0) return 0;
  let absErrSum = 0;
  let absActualSum = 0;
  for (let i = 0; i < n; i += 1) {
    absErrSum += Math.abs(actual[i] - predicted[i]);
    absActualSum += Math.abs(actual[i]);
  }
  if (absActualSum <= 1e-9) {
    return absErrSum <= 1e-9 ? 0 : 1;
  }
  return absErrSum / absActualSum;
}

function quantileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = Math.max(0, Math.min(1, q)) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function stdDev(values: readonly number[]): number {
  if (values.length <= 1) return Math.abs(values[0] ?? 0);
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(Math.max(0, variance));
}

function roundForecastValue(val: number, isMonetary: boolean): number {
  if (!Number.isFinite(val)) return 0;
  return isMonetary ? Math.round(val) : Math.round(val * 10000) / 10000;
}

function buildDailyIntervals(
  pointPreds: readonly number[],
  lastDate: string,
  residuals: readonly number[],
  opts?: { allowNegative?: boolean; isMonetary?: boolean }
): PointForecastStep[] {
  const allowNegative = opts?.allowNegative ?? false;
  const isMonetary = opts?.isMonetary ?? false;
  const cleanRes = residuals.length > 0 ? residuals : [0];
  const sortedRes = [...cleanRes].sort((a, b) => a - b);
  const q10 = quantileSorted(sortedRes, 0.1);
  const q90 = quantileSorted(sortedRes, 0.9);
  const sigma = stdDev(cleanRes);

  const steps: PointForecastStep[] = [];
  for (let i = 0; i < pointPreds.length; i += 1) {
    const h = i + 1;
    const rawP50 = allowNegative ? pointPreds[i] : Math.max(0, pointPreds[i]);
    const scale = Math.sqrt(h);
    const analyticalHalf = Z_80 * sigma * scale;
    const minSpread =
      sigma > 1e-9 || rawP50 > 1e-9 ? Math.max(Math.abs(rawP50) * 0.04, analyticalHalf * 0.65) : 0;

    const lowerOffset = Math.min(q10 * scale, -analyticalHalf, -minSpread);
    const upperOffset = Math.max(q90 * scale, analyticalHalf, minSpread);

    let p10 = rawP50 + lowerOffset;
    let p50 = rawP50;
    let p90 = rawP50 + upperOffset;

    if (!allowNegative) {
      p10 = Math.max(0, p10);
      p50 = Math.max(0, p50);
      p90 = Math.max(p50, p90);
    }

    p10 = roundForecastValue(p10, isMonetary);
    p50 = Math.max(p10, roundForecastValue(p50, isMonetary));
    p90 = Math.max(p50, roundForecastValue(p90, isMonetary));

    steps.push({
      horizon: h,
      date: addDaysIso(lastDate, h),
      p10,
      p50,
      p90,
    });
  }
  return steps;
}

/**
 * Aggregates daily prediction intervals into weekly or monthly buckets using
 * variance-summed interval half-widths (plus 15% correlation buffer) so multi-day
 * intervals are neither unrealistically wide nor collapsed.
 */
export function aggregateDailyToPeriodIntervals(
  dailySteps: readonly PointForecastStep[],
  granularity: 'week' | 'month',
  opts?: { allowNegative?: boolean; isMonetary?: boolean }
): PeriodForecastInterval[] {
  if (dailySteps.length === 0) return [];
  const allowNegative = opts?.allowNegative ?? false;
  const isMonetary = opts?.isMonetary ?? false;

  const buckets = new Map<string, PointForecastStep[]>();
  const orderedKeys: string[] = [];
  for (const step of dailySteps) {
    const key = granularity === 'week' ? isoWeekKey(step.date) : monthKeyFromIso(step.date);
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
      orderedKeys.push(key);
    }
    arr.push(step);
  }

  const out: PeriodForecastInterval[] = [];
  for (const key of orderedKeys) {
    const steps = buckets.get(key)!;
    const sumP50 = steps.reduce((s, x) => s + x.p50, 0);
    let lowVar = 0;
    let highVar = 0;
    for (const st of steps) {
      const dLow = Math.max(0, st.p50 - st.p10);
      const dHigh = Math.max(0, st.p90 - st.p50);
      lowVar += dLow * dLow;
      highVar += dHigh * dHigh;
    }
    // Slight correlation factor (1.15) to avoid under-coverage when errors are autocorrelated
    const halfLow = Math.sqrt(lowVar) * 1.15;
    const halfHigh = Math.sqrt(highVar) * 1.15;
    let p10 = sumP50 - halfLow;
    let p50 = sumP50;
    let p90 = sumP50 + halfHigh;

    if (!allowNegative) {
      p10 = Math.max(0, p10);
      p50 = Math.max(0, p50);
      p90 = Math.max(p50, p90);
    }

    p10 = roundForecastValue(p10, isMonetary);
    p50 = Math.max(p10, roundForecastValue(p50, isMonetary));
    p90 = Math.max(p50, roundForecastValue(p90, isMonetary));

    const lastStep = steps[steps.length - 1];
    out.push({
      granularity,
      periodKey: key,
      forecastDate: lastStep.date,
      horizon: lastStep.horizon,
      p10,
      p50,
      p90,
    });
  }
  return out;
}

// ============================================================================
// Individual Forecasting Models
// ============================================================================

type SeriesPt = { date: string; value: number };

function finalizeSingleModel(
  model: ForecastModelName,
  params: Record<string, number | string | boolean>,
  pointPreds: number[],
  residuals: number[],
  lastDate: string,
  opts?: ForecastOptions
): SingleModelForecastResult {
  const intervalOpts = {
    allowNegative: opts?.allowNegative ?? false,
    isMonetary: opts?.isMonetary ?? false,
  };
  const dailyForecasts = buildDailyIntervals(pointPreds, lastDate, residuals, intervalOpts);
  return {
    model,
    params,
    fittedResiduals: residuals,
    dailyForecasts,
    weeklyForecasts: aggregateDailyToPeriodIntervals(dailyForecasts, 'week', intervalOpts),
    monthlyForecasts: aggregateDailyToPeriodIntervals(dailyForecasts, 'month', intervalOpts),
  };
}

/** 1. Moving Average (SMA) */
export function forecastMovingAverage(
  series: readonly SeriesPt[],
  horizonDays: number,
  opts?: ForecastOptions
): SingleModelForecastResult {
  const n = series.length;
  if (n === 0) {
    return finalizeSingleModel('moving_average', { window: 1 }, new Array(horizonDays).fill(0), [0], '2026-01-01', opts);
  }
  const vals = series.map((s) => s.value);
  const candidates = opts?.maWindow
    ? [Math.max(1, Math.min(n, Math.trunc(opts.maWindow)))]
    : Array.from(new Set([Math.min(3, n), Math.min(7, n), Math.min(14, n)]));

  let bestK = candidates[0];
  let bestSse = Number.POSITIVE_INFINITY;
  let bestRes: number[] = [0];

  for (const k of candidates) {
    let sse = 0;
    const res: number[] = [];
    for (let t = 1; t < n; t += 1) {
      const start = Math.max(0, t - k);
      let sum = 0;
      for (let j = start; j < t; j += 1) sum += vals[j];
      const pred = sum / (t - start);
      const err = vals[t] - pred;
      res.push(err);
      sse += err * err;
    }
    if (sse < bestSse) {
      bestSse = sse;
      bestK = k;
      bestRes = res.length > 0 ? res : [0];
    }
  }

  const tailStart = Math.max(0, n - bestK);
  let tailSum = 0;
  for (let j = tailStart; j < n; j += 1) tailSum += vals[j];
  const level = tailSum / (n - tailStart);
  const preds = new Array<number>(horizonDays).fill(level);

  return finalizeSingleModel(
    'moving_average',
    { window: bestK },
    preds,
    bestRes,
    series[n - 1].date,
    opts
  );
}

/** 2. Weighted Moving Average (linearly increasing recency weights) */
export function forecastWeightedMovingAverage(
  series: readonly SeriesPt[],
  horizonDays: number,
  opts?: ForecastOptions
): SingleModelForecastResult {
  const n = series.length;
  if (n === 0) {
    return finalizeSingleModel('weighted_moving_average', { window: 1 }, new Array(horizonDays).fill(0), [0], '2026-01-01', opts);
  }
  const vals = series.map((s) => s.value);
  const candidates = opts?.wmaWindow
    ? [Math.max(1, Math.min(n, Math.trunc(opts.wmaWindow)))]
    : Array.from(new Set([Math.min(3, n), Math.min(7, n), Math.min(14, n)]));

  const calcWma = (endExclusive: number, k: number): number => {
    const start = Math.max(0, endExclusive - k);
    let weightedSum = 0;
    let weightTotal = 0;
    for (let j = start; j < endExclusive; j += 1) {
      const w = j - start + 1;
      weightedSum += vals[j] * w;
      weightTotal += w;
    }
    return weightTotal > 0 ? weightedSum / weightTotal : 0;
  };

  let bestK = candidates[0];
  let bestSse = Number.POSITIVE_INFINITY;
  let bestRes: number[] = [0];

  for (const k of candidates) {
    let sse = 0;
    const res: number[] = [];
    for (let t = 1; t < n; t += 1) {
      const pred = calcWma(t, k);
      const err = vals[t] - pred;
      res.push(err);
      sse += err * err;
    }
    if (sse < bestSse) {
      bestSse = sse;
      bestK = k;
      bestRes = res.length > 0 ? res : [0];
    }
  }

  const level = calcWma(n, bestK);
  const preds = new Array<number>(horizonDays).fill(level);

  return finalizeSingleModel(
    'weighted_moving_average',
    { window: bestK },
    preds,
    bestRes,
    series[n - 1].date,
    opts
  );
}

/** 3. Simple Exponential Smoothing (SES) */
export function forecastSimpleExponentialSmoothing(
  series: readonly SeriesPt[],
  horizonDays: number,
  opts?: ForecastOptions
): SingleModelForecastResult {
  const n = series.length;
  if (n === 0) {
    return finalizeSingleModel('simple_exponential_smoothing', { alpha: 0.3 }, new Array(horizonDays).fill(0), [0], '2026-01-01', opts);
  }
  const vals = series.map((s) => s.value);
  const alphaGrid = opts?.sesAlpha != null ? [opts.sesAlpha] : [0.1, 0.2, 0.35, 0.5, 0.7];

  let bestAlpha = alphaGrid[0];
  let bestSse = Number.POSITIVE_INFINITY;
  let bestLevel = vals[0];
  let bestRes: number[] = [0];

  for (const alpha of alphaGrid) {
    let level = vals[0];
    let sse = 0;
    const res: number[] = [];
    for (let t = 1; t < n; t += 1) {
      const err = vals[t] - level;
      res.push(err);
      sse += err * err;
      level = alpha * vals[t] + (1 - alpha) * level;
    }
    if (sse < bestSse) {
      bestSse = sse;
      bestAlpha = alpha;
      bestLevel = level;
      bestRes = res.length > 0 ? res : [0];
    }
  }

  return finalizeSingleModel(
    'simple_exponential_smoothing',
    { alpha: bestAlpha },
    new Array<number>(horizonDays).fill(bestLevel),
    bestRes,
    series[n - 1].date,
    opts
  );
}

/** 4. Double Exponential Smoothing (Holt's Linear Trend, optionally damped) */
export function forecastDoubleExponentialSmoothing(
  series: readonly SeriesPt[],
  horizonDays: number,
  opts?: ForecastOptions
): SingleModelForecastResult {
  const n = series.length;
  if (n === 0) {
    return finalizeSingleModel('double_exponential_smoothing', { alpha: 0.3, beta: 0.1, phi: 0.9 }, new Array(horizonDays).fill(0), [0], '2026-01-01', opts);
  }
  const vals = series.map((s) => s.value);
  const alphas = opts?.holtAlpha != null ? [opts.holtAlpha] : [0.2, 0.4, 0.6];
  const betas = opts?.holtBeta != null ? [opts.holtBeta] : [0.05, 0.15, 0.3];
  const phis = opts?.holtPhi != null ? [opts.holtPhi] : [0.85, 0.95, 1.0];

  let bestParams = { alpha: alphas[0], beta: betas[0], phi: phis[0] };
  let bestSse = Number.POSITIVE_INFINITY;
  let bestLevel = vals[0];
  let bestTrend = 0;
  let bestRes: number[] = [0];

  for (const alpha of alphas) {
    for (const beta of betas) {
      for (const phi of phis) {
        let level = vals[0];
        let trend = n >= 2 ? (vals[1] - vals[0]) * 0.5 : 0;
        let sse = 0;
        const res: number[] = [];
        for (let t = 1; t < n; t += 1) {
          const pred = level + phi * trend;
          const err = vals[t] - pred;
          res.push(err);
          sse += err * err;
          const prevLevel = level;
          level = alpha * vals[t] + (1 - alpha) * (level + phi * trend);
          trend = beta * (level - prevLevel) + (1 - beta) * phi * trend;
        }
        if (sse < bestSse) {
          bestSse = sse;
          bestParams = { alpha, beta, phi };
          bestLevel = level;
          bestTrend = trend;
          bestRes = res.length > 0 ? res : [0];
        }
      }
    }
  }

  const preds: number[] = [];
  let phiSum = 0;
  for (let h = 1; h <= horizonDays; h += 1) {
    phiSum += bestParams.phi ** h;
    preds.push(bestLevel + phiSum * bestTrend);
  }

  return finalizeSingleModel(
    'double_exponential_smoothing',
    bestParams,
    preds,
    bestRes,
    series[n - 1].date,
    opts
  );
}

/** 5. Holt-Winters Triple Exponential Smoothing (Additive & Multiplicative) */
export function forecastHoltWinters(
  series: readonly SeriesPt[],
  horizonDays: number,
  opts?: ForecastOptions
): SingleModelForecastResult {
  const n = series.length;
  const m = Math.max(2, Math.trunc(opts?.seasonLength ?? 7));
  if (n < m + 2) {
    // Insufficient seasonal history; degrade cleanly to Double Exponential Smoothing
    const fallback = forecastDoubleExponentialSmoothing(series, horizonDays, opts);
    return {
      ...fallback,
      model: 'holt_winters',
      params: { ...fallback.params, seasonLength: m, degradedToHolt: true },
    };
  }

  const vals = series.map((s) => s.value);
  const allPositive = vals.every((v) => v > 1e-6);
  const modes: Array<'additive' | 'multiplicative'> =
    opts?.hwSeasonalMode === 'multiplicative'
      ? allPositive
        ? ['multiplicative']
        : ['additive']
      : opts?.hwSeasonalMode === 'additive'
        ? ['additive']
        : allPositive
          ? ['additive', 'multiplicative']
          : ['additive'];

  const alphas = opts?.hwAlpha != null ? [opts.hwAlpha] : [0.2, 0.4];
  const betas = opts?.hwBeta != null ? [opts.hwBeta] : [0.05, 0.15];
  const gammas = opts?.hwGamma != null ? [opts.hwGamma] : [0.15, 0.35];

  let bestMode: 'additive' | 'multiplicative' = 'additive';
  let bestAlpha = alphas[0];
  let bestBeta = betas[0];
  let bestGamma = gammas[0];
  let bestSse = Number.POSITIVE_INFINITY;
  let bestLevel = vals[0];
  let bestTrend = 0;
  let bestSeasonals = new Array<number>(m).fill(0);
  let bestRes: number[] = [0];

  const firstMean = vals.slice(0, m).reduce((s, v) => s + v, 0) / m;
  const initTrend =
    n >= 2 * m
      ? (vals.slice(m, 2 * m).reduce((s, v) => s + v, 0) / m - firstMean) / m
      : (vals[m] - vals[0]) / m * 0.25;

  for (const mode of modes) {
    const initSeason = new Array<number>(m);
    for (let i = 0; i < m; i += 1) {
      initSeason[i] =
        mode === 'multiplicative'
          ? firstMean > 1e-6
            ? Math.max(0.25, Math.min(3.0, vals[i] / firstMean))
            : 1.0
          : vals[i] - firstMean;
    }

    for (const alpha of alphas) {
      for (const beta of betas) {
        for (const gamma of gammas) {
          let level = firstMean;
          let trend = initTrend;
          const seasonals = [...initSeason];
          let sse = 0;
          const res: number[] = [];

          for (let t = m; t < n; t += 1) {
            const sIdx = t % m;
            const sPrev = seasonals[sIdx];
            const pred =
              mode === 'multiplicative' ? (level + trend) * sPrev : level + trend + sPrev;
            const err = vals[t] - pred;
            res.push(err);
            sse += err * err;

            const prevLevel = level;
            if (mode === 'multiplicative') {
              const safeS = Math.abs(sPrev) > 1e-6 ? sPrev : 1;
              level = alpha * (vals[t] / safeS) + (1 - alpha) * (level + trend);
              trend = beta * (level - prevLevel) + (1 - beta) * trend;
              const safeL = Math.abs(level) > 1e-6 ? level : 1;
              seasonals[sIdx] = Math.max(
                0.15,
                Math.min(4.0, gamma * (vals[t] / safeL) + (1 - gamma) * sPrev)
              );
            } else {
              level = alpha * (vals[t] - sPrev) + (1 - alpha) * (level + trend);
              trend = beta * (level - prevLevel) + (1 - beta) * trend;
              seasonals[sIdx] = gamma * (vals[t] - level) + (1 - gamma) * sPrev;
            }
          }

          if (sse < bestSse) {
            bestSse = sse;
            bestMode = mode;
            bestAlpha = alpha;
            bestBeta = beta;
            bestGamma = gamma;
            bestLevel = level;
            bestTrend = trend;
            bestSeasonals = seasonals;
            bestRes = res.length > 0 ? res : [0];
          }
        }
      }
    }
  }

  const preds: number[] = [];
  for (let h = 1; h <= horizonDays; h += 1) {
    const sIdx = (n + h - 1) % m;
    const damp = bestTrend * Math.min(h, m * 2);
    const pred =
      bestMode === 'multiplicative'
        ? (bestLevel + damp) * bestSeasonals[sIdx]
        : bestLevel + damp + bestSeasonals[sIdx];
    preds.push(pred);
  }

  return finalizeSingleModel(
    'holt_winters',
    {
      alpha: bestAlpha,
      beta: bestBeta,
      gamma: bestGamma,
      seasonLength: m,
      seasonalMode: bestMode,
    },
    preds,
    bestRes,
    series[n - 1].date,
    opts
  );
}

/** 6. Seasonal Naive */
export function forecastSeasonalNaive(
  series: readonly SeriesPt[],
  horizonDays: number,
  opts?: ForecastOptions
): SingleModelForecastResult {
  const n = series.length;
  if (n === 0) {
    return finalizeSingleModel('seasonal_naive', { seasonLength: 7 }, new Array(horizonDays).fill(0), [0], '2026-01-01', opts);
  }
  const m = Math.max(1, Math.min(n, Math.trunc(opts?.seasonLength ?? 7)));
  const vals = series.map((s) => s.value);
  const res: number[] = [];
  for (let t = 1; t < n; t += 1) {
    const refIdx = t >= m ? t - m : t - 1;
    res.push(vals[t] - vals[refIdx]);
  }
  const preds: number[] = [];
  for (let h = 1; h <= horizonDays; h += 1) {
    const idx = n - m + ((h - 1) % m);
    preds.push(vals[Math.max(0, Math.min(n - 1, idx))]);
  }

  return finalizeSingleModel(
    'seasonal_naive',
    { seasonLength: m },
    preds,
    res.length > 0 ? res : [0],
    series[n - 1].date,
    opts
  );
}

function buildRegressionFeatureVector(
  isoDate: string,
  trendIndex: number,
  scaleDivisor: number,
  opts?: KenyanCalendarOptions
): number[] {
  const feat = extractKenyanCalendarFeatures(isoDate, opts);
  // 11 features: [intercept, trend_norm, dow_1..dow_6 (Mon..Sat, Sun=ref), is_holiday, is_school_term, is_month_end]
  return [
    1,
    trendIndex / Math.max(1, scaleDivisor),
    feat.dayOfWeek === 1 ? 1 : 0,
    feat.dayOfWeek === 2 ? 1 : 0,
    feat.dayOfWeek === 3 ? 1 : 0,
    feat.dayOfWeek === 4 ? 1 : 0,
    feat.dayOfWeek === 5 ? 1 : 0,
    feat.dayOfWeek === 6 ? 1 : 0,
    feat.isPublicHoliday,
    feat.isSchoolTerm,
    feat.isMonthEnd,
  ];
}

function solveLinearSystem(matrixA: number[][], vecB: number[]): number[] {
  const p = vecB.length;
  const aug = matrixA.map((row, idx) => [...row, vecB[idx]]);

  for (let col = 0; col < p; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < p; r += 1) {
      const cand = Math.abs(aug[r][col]);
      if (cand > maxVal) {
        maxVal = cand;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const diag = aug[col][col];
    if (Math.abs(diag) < 1e-12) continue;

    for (let c = col; c <= p; c += 1) {
      aug[col][c] /= diag;
    }
    for (let r = 0; r < p; r += 1) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let c = col; c <= p; c += 1) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  return aug.map((row) => (Number.isFinite(row[p]) ? row[p] : 0));
}

/**
 * 7. Multivariate Linear Regression (Ridge-stabilized OLS) with:
 *    - linear trend
 *    - day-of-week dummies
 *    - Kenyan public holiday feature
 *    - Kenyan school term feature
 *    - Month-end pay-cycle feature
 */
export function forecastLinearRegression(
  series: readonly SeriesPt[],
  horizonDays: number,
  opts?: ForecastOptions
): SingleModelForecastResult {
  const n = series.length;
  if (n === 0) {
    return finalizeSingleModel('linear_regression', { ridgeLambda: 0.01 }, new Array(horizonDays).fill(0), [0], '2026-01-01', opts);
  }
  const lambda = opts?.ridgeLambda ?? 0.05;
  const scaleDiv = Math.max(1, n - 1);
  const X = series.map((pt, idx) => buildRegressionFeatureVector(pt.date, idx, scaleDiv, opts));
  const y = series.map((pt) => pt.value);
  const p = X[0].length;

  const XtX = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const Xty = new Array<number>(p).fill(0);

  for (let i = 0; i < n; i += 1) {
    const row = X[i];
    const yi = y[i];
    for (let a = 0; a < p; a += 1) {
      const xa = row[a];
      if (xa === 0) continue;
      Xty[a] += xa * yi;
      for (let b = 0; b < p; b += 1) {
        XtX[a][b] += xa * row[b];
      }
    }
  }
  // Do not penalize intercept (index 0); gentle ridge on slopes/dummies
  for (let a = 1; a < p; a += 1) {
    XtX[a][a] += lambda;
  }

  const beta = solveLinearSystem(XtX, Xty);

  const residuals: number[] = [];
  for (let i = 0; i < n; i += 1) {
    let pred = 0;
    for (let a = 0; a < p; a += 1) pred += X[i][a] * beta[a];
    residuals.push(y[i] - pred);
  }

  const lastDate = series[n - 1].date;
  const preds: number[] = [];
  for (let h = 1; h <= horizonDays; h += 1) {
    const targetDate = addDaysIso(lastDate, h);
    const featVec = buildRegressionFeatureVector(targetDate, n - 1 + h, scaleDiv, opts);
    let pred = 0;
    for (let a = 0; a < p; a += 1) pred += featVec[a] * beta[a];
    preds.push(pred);
  }

  return finalizeSingleModel(
    'linear_regression',
    {
      ridgeLambda: lambda,
      coefIntercept: Math.round(beta[0] * 10000) / 10000,
      coefTrend: Math.round(beta[1] * 10000) / 10000,
      coefHoliday: Math.round(beta[8] * 10000) / 10000,
      coefSchoolTerm: Math.round(beta[9] * 10000) / 10000,
      coefMonthEnd: Math.round(beta[10] * 10000) / 10000,
    },
    preds,
    residuals.length > 0 ? residuals : [0],
    lastDate,
    opts
  );
}

export function runForecastModel(
  model: ForecastModelName,
  series: readonly SeriesPt[],
  horizonDays: number,
  opts?: ForecastOptions
): SingleModelForecastResult {
  switch (model) {
    case 'moving_average':
      return forecastMovingAverage(series, horizonDays, opts);
    case 'weighted_moving_average':
      return forecastWeightedMovingAverage(series, horizonDays, opts);
    case 'simple_exponential_smoothing':
      return forecastSimpleExponentialSmoothing(series, horizonDays, opts);
    case 'double_exponential_smoothing':
      return forecastDoubleExponentialSmoothing(series, horizonDays, opts);
    case 'holt_winters':
      return forecastHoltWinters(series, horizonDays, opts);
    case 'seasonal_naive':
      return forecastSeasonalNaive(series, horizonDays, opts);
    case 'linear_regression':
      return forecastLinearRegression(series, horizonDays, opts);
  }
}

// ============================================================================
// Rolling-Origin Backtesting & Automatic Model Selection
// ============================================================================

export function rollingOriginBacktest(
  model: ForecastModelName,
  series: readonly SeriesPt[],
  opts?: ForecastOptions
): BacktestMetrics {
  const n = series.length;
  const maxOrigins = Math.max(1, Math.min(24, Math.trunc(opts?.maxBacktestOrigins ?? 8)));
  const evalHorizon = Math.max(1, Math.min(14, Math.trunc(opts?.backtestHorizon ?? 7)));
  const defaultMinTrain = n >= 14 ? Math.max(7, Math.floor(n * 0.5)) : Math.max(2, Math.floor(n * 0.5));
  const minTrain = Math.max(2, Math.min(n - 1, Math.trunc(opts?.minTrainSize ?? defaultMinTrain)));

  if (n < 3 || minTrain >= n) {
    return {
      model,
      mae: 0,
      rmse: 0,
      mape: 0,
      wape: 0,
      coverage80: 0,
      points: 0,
      originsEvaluated: 0,
    };
  }

  const availableOrigins = n - minTrain;
  const stride = Math.max(1, Math.floor(availableOrigins / maxOrigins));
  const actuals: number[] = [];
  const preds: number[] = [];
  let covered = 0;
  let originsEvaluated = 0;

  for (let origin = minTrain; origin < n; origin += stride) {
    const trainSlice = series.slice(0, origin);
    const stepsAhead = Math.min(evalHorizon, n - origin);
    const fc = runForecastModel(model, trainSlice, stepsAhead, opts);
    originsEvaluated += 1;
    for (let h = 0; h < stepsAhead; h += 1) {
      const actual = series[origin + h].value;
      const step = fc.dailyForecasts[h];
      actuals.push(actual);
      preds.push(step.p50);
      if (actual >= step.p10 - 1e-9 && actual <= step.p90 + 1e-9) {
        covered += 1;
      }
    }
  }

  return {
    model,
    mae: Math.round(computeMae(actuals, preds) * 10000) / 10000,
    rmse: Math.round(computeRmse(actuals, preds) * 10000) / 10000,
    mape: Math.round(computeMape(actuals, preds) * 1_000_000) / 1_000_000,
    wape: Math.round(computeWape(actuals, preds) * 1_000_000) / 1_000_000,
    coverage80: actuals.length > 0 ? Math.round((covered / actuals.length) * 10000) / 10000 : 0,
    points: actuals.length,
    originsEvaluated,
  };
}

/**
 * Applies stockout correction (when enabled), evaluates candidate models via
 * rolling-origin backtesting (WAPE + MAPE), automatically selects the winning model,
 * and refits on full history to return daily, weekly, and monthly prediction intervals.
 */
export function forecastWithAutoSelection(
  observations: readonly DailyDemandObservation[],
  opts?: ForecastOptions
): AutoForecastResult {
  const horizonDays = Math.max(1, Math.min(365, Math.trunc(opts?.horizonDays ?? 30)));
  const selectionMetric = opts?.selectionMetric ?? 'wape';
  const stockoutCorrection = correctStockoutDemand(observations, {
    ...opts,
    enabled: opts?.enableStockoutCorrection ?? true,
  });

  const cleanSeries: SeriesPt[] = stockoutCorrection.series.map((pt) => ({
    date: pt.date,
    value: pt.value,
  }));

  if (cleanSeries.length === 0) {
    const emptyDaily = buildDailyIntervals(new Array(horizonDays).fill(0), '2026-01-01', [0], opts);
    return {
      selectedModel: 'moving_average',
      selectionMetric,
      backtestMetrics: {
        model: 'moving_average',
        mae: 0,
        rmse: 0,
        mape: 0,
        wape: 0,
        coverage80: 1,
        points: 0,
        originsEvaluated: 0,
      },
      candidateMetrics: [],
      stockoutCorrection,
      dailyForecasts: emptyDaily,
      weeklyForecasts: aggregateDailyToPeriodIntervals(emptyDaily, 'week', opts),
      monthlyForecasts: aggregateDailyToPeriodIntervals(emptyDaily, 'month', opts),
      params: {},
    };
  }

  const seasonLen = Math.max(2, Math.trunc(opts?.seasonLength ?? 7));
  const rawCandidates = opts?.candidateModels ?? ALL_FORECAST_MODELS;
  const eligibleCandidates = rawCandidates.filter((m) => {
    if (m === 'holt_winters' && cleanSeries.length < seasonLen + 4) return false;
    if (m === 'linear_regression' && cleanSeries.length < 12) return false;
    return true;
  });
  const candidates = eligibleCandidates.length > 0 ? eligibleCandidates : (['moving_average'] as const);

  const metricsList = candidates.map((model) => rollingOriginBacktest(model, cleanSeries, opts));
  const sortedMetrics = [...metricsList].sort((a, b) => {
    const primaryA = selectionMetric === 'mape' ? a.mape : a.wape;
    const primaryB = selectionMetric === 'mape' ? b.mape : b.wape;
    if (Math.abs(primaryA - primaryB) > 1e-6) return primaryA - primaryB;
    const secondaryA = selectionMetric === 'mape' ? a.wape : a.mape;
    const secondaryB = selectionMetric === 'mape' ? b.wape : b.mape;
    if (Math.abs(secondaryA - secondaryB) > 1e-6) return secondaryA - secondaryB;
    return a.mae - b.mae;
  });

  const winner = sortedMetrics[0];
  const refitted = runForecastModel(winner.model, cleanSeries, horizonDays, opts);

  return {
    selectedModel: winner.model,
    selectionMetric,
    backtestMetrics: winner,
    candidateMetrics: sortedMetrics,
    stockoutCorrection,
    dailyForecasts: refitted.dailyForecasts,
    weeklyForecasts: refitted.weeklyForecasts,
    monthlyForecasts: refitted.monthlyForecasts,
    params: refitted.params,
  };
}

// ============================================================================
// Multi-Entity Sales Prediction Intervals (SKU, Category, Branch, Business)
// across Day, Week, and Month Granularities
// ============================================================================

export function generateGranularSalesForecasts(input: {
  skuRows: readonly DailySkuBranchSummaryRow[];
  categoryRows: readonly DailyCategorySummaryRow[];
  stockLevels?: readonly SkuStockSnapshot[];
  calendarRules?: readonly ForecastCalendarRuleRecord[];
  horizonDays?: number;
  maxSkus?: number;
  generatedAt?: string;
}): ClientForecastSuiteResult {
  const horizonDays = Math.max(7, Math.min(90, Math.trunc(input.horizonDays ?? 30)));
  const maxSkus = Math.max(1, Math.min(60, Math.trunc(input.maxSkus ?? 25)));
  const generatedAt = input.generatedAt || new Date().toISOString();
  const calendarRules = input.calendarRules || [];

  const allDates = new Set<string>();
  for (const r of input.skuRows) {
    if (r.business_date) allDates.add(r.business_date.slice(0, 10));
  }
  for (const r of input.categoryRows) {
    if (r.business_date) allDates.add(r.business_date.slice(0, 10));
  }
  const sortedDates = Array.from(allDates).sort();
  if (sortedDates.length === 0) {
    return { generated_at: generatedAt, forecasts: [], series_summaries: [] };
  }
  const minDate = sortedDates[0];
  const maxDate = sortedDates[sortedDates.length - 1];

  const stockMap = new Map<string, SkuStockSnapshot>();
  for (const s of input.stockLevels || []) {
    stockMap.set(`${s.branch_id || 'main'}::${s.sku_id}`, s);
  }

  const forecasts: ClientForecastIntervalRow[] = [];
  const seriesSummaries: ClientForecastSuiteResult['series_summaries'] = [];

  const pushSeriesResult = (
    meta: {
      entity_type: 'sku' | 'category' | 'branch' | 'business';
      entity_id: string;
      entity_label?: string;
      branch_id: string;
      is_monetary: boolean;
      history_days: number;
    },
    res: AutoForecastResult
  ) => {
    seriesSummaries.push({
      entity_type: meta.entity_type,
      entity_id: meta.entity_id,
      entity_label: meta.entity_label,
      branch_id: meta.branch_id,
      selected_model: res.selectedModel,
      backtest_wape: res.backtestMetrics.wape,
      backtest_mape: res.backtestMetrics.mape,
      stockout_days_corrected: res.stockoutCorrection.stockoutDaysCorrected,
      history_days: meta.history_days,
      candidates: res.candidateMetrics.map((c) => ({
        model: c.model,
        wape: c.wape,
        mape: c.mape,
        mae: c.mae,
        coverage80: c.coverage80,
      })),
    });

    for (const d of res.dailyForecasts) {
      forecasts.push({
        entity_type: meta.entity_type,
        entity_id: meta.entity_id,
        entity_label: meta.entity_label,
        branch_id: meta.branch_id,
        granularity: 'day',
        period_key: d.date,
        forecast_date: d.date,
        horizon: d.horizon,
        p10: d.p10,
        p50: d.p50,
        p90: d.p90,
        is_monetary: meta.is_monetary,
        selected_model: res.selectedModel,
        backtest_wape: res.backtestMetrics.wape,
        backtest_mape: res.backtestMetrics.mape,
        stockout_days_corrected: res.stockoutCorrection.stockoutDaysCorrected,
      });
    }
    for (const w of res.weeklyForecasts) {
      forecasts.push({
        entity_type: meta.entity_type,
        entity_id: meta.entity_id,
        entity_label: meta.entity_label,
        branch_id: meta.branch_id,
        granularity: 'week',
        period_key: w.periodKey,
        forecast_date: w.forecastDate,
        horizon: w.horizon,
        p10: w.p10,
        p50: w.p50,
        p90: w.p90,
        is_monetary: meta.is_monetary,
        selected_model: res.selectedModel,
        backtest_wape: res.backtestMetrics.wape,
        backtest_mape: res.backtestMetrics.mape,
        stockout_days_corrected: res.stockoutCorrection.stockoutDaysCorrected,
      });
    }
    for (const m of res.monthlyForecasts) {
      forecasts.push({
        entity_type: meta.entity_type,
        entity_id: meta.entity_id,
        entity_label: meta.entity_label,
        branch_id: meta.branch_id,
        granularity: 'month',
        period_key: m.periodKey,
        forecast_date: m.forecastDate,
        horizon: m.horizon,
        p10: m.p10,
        p50: m.p50,
        p90: m.p90,
        is_monetary: meta.is_monetary,
        selected_model: res.selectedModel,
        backtest_wape: res.backtestMetrics.wape,
        backtest_mape: res.backtestMetrics.mape,
        stockout_days_corrected: res.stockoutCorrection.stockoutDaysCorrected,
      });
    }
  };

  // 1. Top SKUs by revenue (with stockout correction when stock snapshot indicates zero on latest date)
  const skuGroups = new Map<
    string,
    {
      branchId: string;
      skuId: string;
      skuName: string;
      totalRev: number;
      byDate: Map<string, number>;
    }
  >();
  for (const r of input.skuRows) {
    const branchId = r.branch_id || 'main';
    const key = `${branchId}::${r.sku_id}`;
    const g = skuGroups.get(key) || {
      branchId,
      skuId: r.sku_id,
      skuName: r.sku_name || r.sku_id,
      totalRev: 0,
      byDate: new Map<string, number>(),
    };
    g.totalRev += Number(r.revenue_minor || 0);
    const dt = r.business_date.slice(0, 10);
    g.byDate.set(dt, (g.byDate.get(dt) || 0) + Number(r.qty_sold || 0));
    skuGroups.set(key, g);
  }

  const rankedSkus = Array.from(skuGroups.values())
    .sort((a, b) => b.totalRev - a.totalRev)
    .slice(0, maxSkus);

  for (const g of rankedSkus) {
    const stockSnap = stockMap.get(`${g.branchId}::${g.skuId}`);
    const obs: DailyDemandObservation[] = [];
    let cur = minDate;
    let guard = 0;
    while (cur <= maxDate && guard < 2000) {
      const val = g.byDate.get(cur) || 0;
      const isLatestZeroStock =
        cur === maxDate && stockSnap != null && Number(stockSnap.qty_on_hand) <= 0;
      obs.push({
        date: cur,
        value: val,
        inStock: !isLatestZeroStock,
        closingStockQty: isLatestZeroStock ? 0 : undefined,
      });
      cur = addDaysIso(cur, 1);
      guard += 1;
    }
    const res = forecastWithAutoSelection(obs, {
      horizonDays,
      calendarRules,
      allowNegative: false,
      isMonetary: false,
      enableStockoutCorrection: true,
    });
    pushSeriesResult(
      {
        entity_type: 'sku',
        entity_id: g.skuId,
        entity_label: g.skuName,
        branch_id: g.branchId,
        is_monetary: false,
        history_days: obs.length,
      },
      res
    );
  }

  // 2. Category sales revenue (integer minor units)
  const catSource = input.categoryRows.length > 0 ? input.categoryRows : input.skuRows;
  const catGroups = new Map<
    string,
    { branchId: string; category: string; byDate: Map<string, number> }
  >();
  const branchTotals = new Map<string, Map<string, number>>();
  const bizTotals = new Map<string, number>();

  for (const r of catSource) {
    const branchId = r.branch_id || 'main';
    const category = r.category || 'General';
    const dt = r.business_date.slice(0, 10);
    const rev = Math.round(Number(r.revenue_minor || 0));

    const cKey = `${branchId}::${category}`;
    const cg = catGroups.get(cKey) || {
      branchId,
      category,
      byDate: new Map<string, number>(),
    };
    cg.byDate.set(dt, (cg.byDate.get(dt) || 0) + rev);
    catGroups.set(cKey, cg);

    const bm = branchTotals.get(branchId) || new Map<string, number>();
    bm.set(dt, (bm.get(dt) || 0) + rev);
    branchTotals.set(branchId, bm);

    bizTotals.set(dt, (bizTotals.get(dt) || 0) + rev);
  }

  const buildDenseMonetary = (byDate: Map<string, number>): DailyDemandObservation[] => {
    const out: DailyDemandObservation[] = [];
    let cur = minDate;
    let guard = 0;
    while (cur <= maxDate && guard < 2000) {
      out.push({ date: cur, value: byDate.get(cur) || 0, inStock: true });
      cur = addDaysIso(cur, 1);
      guard += 1;
    }
    return out;
  };

  for (const cg of catGroups.values()) {
    const obs = buildDenseMonetary(cg.byDate);
    const res = forecastWithAutoSelection(obs, {
      horizonDays,
      calendarRules,
      allowNegative: false,
      isMonetary: true,
      enableStockoutCorrection: false,
    });
    pushSeriesResult(
      {
        entity_type: 'category',
        entity_id: cg.category,
        entity_label: cg.category,
        branch_id: cg.branchId,
        is_monetary: true,
        history_days: obs.length,
      },
      res
    );
  }

  // 3. Branch sales revenue (integer minor units)
  for (const [branchId, byDate] of branchTotals.entries()) {
    const obs = buildDenseMonetary(byDate);
    const res = forecastWithAutoSelection(obs, {
      horizonDays,
      calendarRules,
      allowNegative: false,
      isMonetary: true,
      enableStockoutCorrection: false,
    });
    pushSeriesResult(
      {
        entity_type: 'branch',
        entity_id: branchId,
        entity_label: `Branch: ${branchId}`,
        branch_id: branchId,
        is_monetary: true,
        history_days: obs.length,
      },
      res
    );
  }

  // 4. Total Business sales revenue (integer minor units)
  if (bizTotals.size > 0) {
    const obs = buildDenseMonetary(bizTotals);
    const res = forecastWithAutoSelection(obs, {
      horizonDays,
      calendarRules,
      allowNegative: false,
      isMonetary: true,
      enableStockoutCorrection: false,
    });
    pushSeriesResult(
      {
        entity_type: 'business',
        entity_id: 'all_branches',
        entity_label: 'Total Business Sales',
        branch_id: 'all',
        is_monetary: true,
        history_days: obs.length,
      },
      res
    );
  }

  return {
    generated_at: generatedAt,
    forecasts,
    series_summaries: seriesSummaries,
  };
}
