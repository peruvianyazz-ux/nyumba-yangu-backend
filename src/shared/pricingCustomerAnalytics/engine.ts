import type {
  AbcClass,
  AbcXyzCell,
  AbcXyzClassificationRow,
  BundleSuggestion,
  ConfidenceLevel,
  CustomerAnalyticsProfile,
  CustomerSegment,
  DailySkuPricePointRow,
  DataUsedEvidence,
  MarginPriceSuggestion,
  PriceElasticityEstimate,
  PricingAnalyticsPolicyBundle,
  PricingAnalyticsRuleKey,
  PricingAnalyticsRuleRecord,
  PricingAnalyticsRuleUnit,
  PricingCustomerAnalyticsSuite,
  PricingCustomerDatasetInput,
  PromoEffectivenessItem,
  XyzClass,
} from './types.ts';

export const PRICING_ANALYTICS_RULE_DEFAULTS: Array<{
  key: PricingAnalyticsRuleKey;
  value_int: number;
  unit: PricingAnalyticsRuleUnit;
  note: string;
}> = [
  {
    key: 'MIN_PRICE_VARIATION_POINTS',
    value_int: 3,
    unit: 'count',
    note: 'Minimum distinct historical unit prices required before estimating price elasticity.',
  },
  {
    key: 'MIN_ELASTICITY_OBSERVATIONS',
    value_int: 8,
    unit: 'count',
    note: 'Minimum sales observation buckets required before running price elasticity regression.',
  },
  {
    key: 'MIN_ELASTICITY_SPREAD_BPS',
    value_int: 500,
    unit: 'bps',
    note: 'Minimum relative price variation spread (500 bps = 5%) required to identify elasticity.',
  },
  {
    key: 'TARGET_MIN_GROSS_MARGIN_BPS',
    value_int: 1800,
    unit: 'bps',
    note: 'Default minimum target gross margin floor (1800 bps = 18%) for pricing suggestions.',
  },
  {
    key: 'MAX_SUGGESTED_PRICE_STEP_BPS',
    value_int: 1200,
    unit: 'bps',
    note: 'Maximum recommended price change per human review cycle (1200 bps = +/-12%).',
  },
  {
    key: 'XYZ_X_MAX_CV_X100',
    value_int: 50,
    unit: 'x100',
    note: 'Maximum coefficient of variation x100 (50 = 0.50) for steady X-class demand.',
  },
  {
    key: 'XYZ_Y_MAX_CV_X100',
    value_int: 100,
    unit: 'x100',
    note: 'Maximum coefficient of variation x100 (100 = 1.00) for moderate Y-class demand (above = Z).',
  },
  {
    key: 'BUNDLE_MIN_CO_TX',
    value_int: 3,
    unit: 'count',
    note: 'Minimum co-occurring multi-line receipts required before suggesting a product bundle.',
  },
  {
    key: 'BUNDLE_MIN_LIFT_X100',
    value_int: 110,
    unit: 'x100',
    note: 'Minimum basket lift x100 (110 = 1.10x) required to surface a bundle recommendation.',
  },
  {
    key: 'BUNDLE_SUGGESTED_DISCOUNT_BPS',
    value_int: 500,
    unit: 'bps',
    note: 'Default bundle discount incentive (500 bps = 5%) when combined margin allows.',
  },
  {
    key: 'CHURN_INACTIVE_DAYS',
    value_int: 60,
    unit: 'days',
    note: 'Baseline customer inactivity horizon in days for churn probability estimation.',
  },
  {
    key: 'ANALYSIS_LOOKBACK_DAYS',
    value_int: 90,
    unit: 'days',
    note: 'Default rolling analysis window in days for pricing, basket, and ABC-XYZ inputs.',
  },
];

const DEFAULT_RULE_MAP: Record<PricingAnalyticsRuleKey, number> = Object.fromEntries(
  PRICING_ANALYTICS_RULE_DEFAULTS.map((r) => [r.key, r.value_int])
) as Record<PricingAnalyticsRuleKey, number>;

function round2(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function parseIsoDayMs(day: string): number {
  const clean = String(day || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return Date.now();
  return Date.parse(`${clean}T00:00:00.000Z`);
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const diff = (parseIsoDayMs(laterIso) - parseIsoDayMs(earlierIso)) / 86_400_000;
  return Math.max(0, Math.round(diff));
}

function weekKeyFromIso(day: string): string {
  const ms = parseIsoDayMs(day);
  const d = new Date(ms);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function listDateBuckets(windowStart: string, windowEnd: string, useWeekly: boolean): string[] {
  const startMs = parseIsoDayMs(windowStart);
  const endMs = Math.max(startMs, parseIsoDayMs(windowEnd));
  const seen = new Set<string>();
  const out: string[] = [];
  for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
    const iso = new Date(ms).toISOString().slice(0, 10);
    const key = useWeekly ? weekKeyFromIso(iso) : iso;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out.length > 0 ? out : [useWeekly ? weekKeyFromIso(windowEnd) : windowEnd.slice(0, 10)];
}

export function resolvePricingAnalyticsPolicyBundle(
  rules: PricingAnalyticsRuleRecord[],
  opts: { branchId?: string; asOfDate?: string } = {}
): PricingAnalyticsPolicyBundle {
  const branchId = (opts.branchId || '*').trim() || '*';
  const asOfDate = (opts.asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const selected = new Map<PricingAnalyticsRuleKey, PricingAnalyticsRuleRecord>();
  for (const r of rules) {
    const isActive = r.active === true || r.active === 1;
    if (!isActive) continue;
    if (r.effective_from > asOfDate) continue;
    if (r.effective_to && r.effective_to < asOfDate) continue;
    if (r.branch_id !== '*' && r.branch_id !== branchId) continue;

    const prev = selected.get(r.rule_key);
    if (!prev) {
      selected.set(r.rule_key, r);
      continue;
    }
    const curIsBranch = r.branch_id === branchId && branchId !== '*';
    const prevIsBranch = prev.branch_id === branchId && branchId !== '*';
    if (curIsBranch && !prevIsBranch) {
      selected.set(r.rule_key, r);
    } else if (curIsBranch === prevIsBranch && r.effective_from >= prev.effective_from) {
      selected.set(r.rule_key, r);
    }
  }

  const getInt = (k: PricingAnalyticsRuleKey) => {
    const row = selected.get(k);
    return row ? Math.max(0, Math.round(Number(row.value_int))) : DEFAULT_RULE_MAP[k];
  };

  let hasUnverified = selected.size === 0;
  for (const r of selected.values()) {
    if (r.verification_status === 'NEEDS_VERIFICATION') {
      hasUnverified = true;
      break;
    }
  }

  return {
    min_price_variation_points: Math.max(2, getInt('MIN_PRICE_VARIATION_POINTS')),
    min_elasticity_observations: Math.max(3, getInt('MIN_ELASTICITY_OBSERVATIONS')),
    min_elasticity_spread_bps: Math.max(50, getInt('MIN_ELASTICITY_SPREAD_BPS')),
    target_min_gross_margin_bps: clamp(getInt('TARGET_MIN_GROSS_MARGIN_BPS'), 100, 9000),
    max_suggested_price_step_bps: clamp(getInt('MAX_SUGGESTED_PRICE_STEP_BPS'), 100, 5000),
    xyz_x_max_cv: Math.max(0.05, getInt('XYZ_X_MAX_CV_X100') / 100),
    xyz_y_max_cv: Math.max(0.1, getInt('XYZ_Y_MAX_CV_X100') / 100),
    bundle_min_co_tx: Math.max(1, getInt('BUNDLE_MIN_CO_TX')),
    bundle_min_lift: Math.max(1.0, getInt('BUNDLE_MIN_LIFT_X100') / 100),
    bundle_suggested_discount_bps: clamp(getInt('BUNDLE_SUGGESTED_DISCOUNT_BPS'), 0, 5000),
    churn_inactive_days: Math.max(7, getInt('CHURN_INACTIVE_DAYS')),
    analysis_lookback_days: clamp(getInt('ANALYSIS_LOOKBACK_DAYS'), 7, 365),
    has_unverified_rules: hasUnverified,
  };
}

function confidenceFromScore(scoreBps: number): ConfidenceLevel {
  if (scoreBps >= 7500) return 'HIGH';
  if (scoreBps >= 4800) return 'MEDIUM';
  return 'LOW';
}

function buildSkuCatalogIndex(input: PricingCustomerDatasetInput) {
  const byBranchSku = new Map<string, PricingCustomerDatasetInput['skus'][number]>();
  const bySku = new Map<string, PricingCustomerDatasetInput['skus'][number]>();
  for (const sku of input.skus) {
    byBranchSku.set(`${sku.branch_id}::${sku.sku_id}`, sku);
    if (!bySku.has(sku.sku_id)) bySku.set(sku.sku_id, sku);
  }
  return { byBranchSku, bySku };
}

export function estimatePriceElasticities(
  input: PricingCustomerDatasetInput,
  policy: PricingAnalyticsPolicyBundle
): PriceElasticityEstimate[] {
  const obsDays = Math.max(1, daysBetweenIso(input.window_start, input.window_end) + 1);
  const { byBranchSku, bySku } = buildSkuCatalogIndex(input);

  const grouped = new Map<string, DailySkuPricePointRow[]>();
  for (const row of input.daily_price_points) {
    if (row.unit_price_minor <= 0 || row.qty_sold <= 0) continue;
    const branchKey = input.branch_id === '*' ? row.branch_id : input.branch_id;
    const key = `${branchKey}::${row.sku_id}`;
    const arr = grouped.get(key) || [];
    arr.push(row);
    grouped.set(key, arr);
  }

  // Ensure catalog SKUs with zero/no price variation also show transparent insufficient-data status
  for (const sku of input.skus) {
    if (input.branch_id !== '*' && sku.branch_id !== input.branch_id) continue;
    const key = `${sku.branch_id}::${sku.sku_id}`;
    if (!grouped.has(key)) grouped.set(key, []);
  }

  const results: PriceElasticityEstimate[] = [];
  for (const [key, rows] of grouped.entries()) {
    const [branchId, skuId] = key.split('::');
    const catalog = byBranchSku.get(key) || bySku.get(skuId);
    const skuName = rows[0]?.sku_name || catalog?.sku_name || skuId;
    const category = rows[0]?.category || catalog?.category || 'General';

    const distinctPrices = new Set<number>();
    let minPrice = rows.length > 0 ? Infinity : (catalog?.sell_price_minor || 0);
    let maxPrice = rows.length > 0 ? 0 : (catalog?.sell_price_minor || 0);
    let totalQty = 0;

    for (const r of rows) {
      distinctPrices.add(Math.round(r.unit_price_minor));
      if (r.unit_price_minor < minPrice) minPrice = r.unit_price_minor;
      if (r.unit_price_minor > maxPrice) maxPrice = r.unit_price_minor;
      totalQty += Number(r.qty_sold) || 0;
    }
    if (!Number.isFinite(minPrice)) minPrice = 0;

    const distinctCount = distinctPrices.size;
    const obsCount = rows.length;
    const spreadBps = minPrice > 0 ? Math.round(((maxPrice - minPrice) / minPrice) * 10000) : 0;

    const evidenceBase: DataUsedEvidence = {
      sample_size: obsCount,
      distinct_points: distinctCount,
      observation_days: obsDays,
      window_start: input.window_start,
      window_end: input.window_end,
      metrics_summary: `${obsCount} price-day buckets, ${distinctCount} distinct price points (KES ${(minPrice / 100).toFixed(2)}–${(maxPrice / 100).toFixed(2)}), ${round2(totalQty)} units sold`,
      sources: ['daily_sku_price_points', 'vendor_skus'],
    };

    const lacksPoints = distinctCount < policy.min_price_variation_points;
    const lacksObs = obsCount < policy.min_elasticity_observations;
    const lacksSpread = spreadBps < policy.min_elasticity_spread_bps;

    if (lacksPoints || lacksObs || lacksSpread) {
      const reasons: string[] = [];
      if (lacksPoints) {
        reasons.push(
          `${distinctCount}/${policy.min_price_variation_points} distinct prices`
        );
      }
      if (lacksObs) {
        reasons.push(`${obsCount}/${policy.min_elasticity_observations} price-day observations`);
      }
      if (lacksSpread) {
        reasons.push(
          `${(spreadBps / 100).toFixed(1)}%/${(policy.min_elasticity_spread_bps / 100).toFixed(1)}% price spread`
        );
      }

      results.push({
        sku_id: skuId,
        sku_name: skuName,
        category,
        branch_id: branchId,
        elasticity: null,
        r_squared: null,
        standard_error: null,
        regime: 'INSUFFICIENT_VARIATION',
        distinct_price_points: distinctCount,
        observation_count: obsCount,
        min_price_minor: Math.round(minPrice),
        max_price_minor: Math.round(maxPrice),
        price_spread_bps: spreadBps,
        total_qty_sold: round2(totalQty),
        confidence_level: 'LOW',
        confidence_score_bps: 1500,
        confidence_reason: `Insufficient historical price variation (${reasons.join('; ')}).`,
        data_used: evidenceBase,
      });
      continue;
    }

    // Log-log OLS regression: ln(Q) = a + b * ln(P)
    const xs = rows.map((r) => Math.log(r.unit_price_minor));
    const ys = rows.map((r) => Math.log(r.qty_sold));
    const n = xs.length;
    const meanX = xs.reduce((s, v) => s + v, 0) / n;
    const meanY = ys.reduce((s, v) => s + v, 0) / n;

    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = xs[i] - meanX;
      const dy = ys[i] - meanY;
      sxx += dx * dx;
      sxy += dx * dy;
      syy += dy * dy;
    }

    if (sxx <= 1e-9) {
      results.push({
        sku_id: skuId,
        sku_name: skuName,
        category,
        branch_id: branchId,
        elasticity: null,
        r_squared: null,
        standard_error: null,
        regime: 'INSUFFICIENT_VARIATION',
        distinct_price_points: distinctCount,
        observation_count: obsCount,
        min_price_minor: Math.round(minPrice),
        max_price_minor: Math.round(maxPrice),
        price_spread_bps: spreadBps,
        total_qty_sold: round2(totalQty),
        confidence_level: 'LOW',
        confidence_score_bps: 1800,
        confidence_reason: 'Log-price variance too narrow for regression.',
        data_used: evidenceBase,
      });
      continue;
    }

    const slope = sxy / sxx;
    const intercept = meanY - slope * meanX;
    let sse = 0;
    for (let i = 0; i < n; i += 1) {
      const pred = intercept + slope * xs[i];
      const err = ys[i] - pred;
      sse += err * err;
    }
    const r2 = syy > 1e-9 ? clamp(1 - sse / syy, 0, 1) : 1;
    const se = n > 2 ? Math.sqrt(Math.max(0, sse) / (n - 2) / sxx) : null;

    let regime: PriceElasticityEstimate['regime'];
    if (slope > 0.1) regime = 'ANOMALOUS_POSITIVE';
    else if (slope <= -1.15) regime = 'ELASTIC';
    else if (slope >= -0.85) regime = 'INELASTIC';
    else regime = 'UNIT_ELASTIC';

    const obsFactor = clamp(obsCount / Math.max(12, policy.min_elasticity_observations * 1.5), 0, 1);
    const ptsFactor = clamp(distinctCount / Math.max(4, policy.min_price_variation_points + 1), 0, 1);
    const fitFactor = clamp(r2, 0, 1);
    const sePenalty =
      se !== null && Math.abs(slope) > 0.05 && se > Math.abs(slope) * 0.75 ? 1800 : 0;
    const anomalyPenalty = regime === 'ANOMALOUS_POSITIVE' ? 3500 : 0;

    const rawScore = Math.round(
      (0.3 * obsFactor + 0.25 * ptsFactor + 0.45 * fitFactor) * 10000 - sePenalty - anomalyPenalty
    );
    const confidenceScoreBps = clamp(rawScore, 1500, 9600);
    const confidenceLevel = confidenceFromScore(confidenceScoreBps);

    results.push({
      sku_id: skuId,
      sku_name: skuName,
      category,
      branch_id: branchId,
      elasticity: round2(slope),
      r_squared: round2(r2),
      standard_error: se !== null ? round2(se) : null,
      regime,
      distinct_price_points: distinctCount,
      observation_count: obsCount,
      min_price_minor: Math.round(minPrice),
      max_price_minor: Math.round(maxPrice),
      price_spread_bps: spreadBps,
      total_qty_sold: round2(totalQty),
      confidence_level: confidenceLevel,
      confidence_score_bps: confidenceScoreBps,
      confidence_reason:
        regime === 'ANOMALOUS_POSITIVE'
          ? `Positive price-volume slope (+${round2(slope)}); likely seasonal or promo confounding.`
          : `OLS log-log slope ${round2(slope)} (R²=${round2(r2)}${se !== null ? `, SE=${round2(se)}` : ''}) across ${distinctCount} price points.`,
      data_used: {
        ...evidenceBase,
        metrics_summary: `ε=${round2(slope)}, R²=${round2(r2)}, ${obsCount} price-day buckets, ${distinctCount} prices, spread ${(spreadBps / 100).toFixed(1)}%`,
      },
    });
  }

  return results.sort((a, b) => {
    const aHas = a.elasticity !== null ? 1 : 0;
    const bHas = b.elasticity !== null ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    return b.total_qty_sold - a.total_qty_sold;
  });
}

export function generateMarginPriceSuggestions(
  input: PricingCustomerDatasetInput,
  elasticities: PriceElasticityEstimate[],
  policy: PricingAnalyticsPolicyBundle
): MarginPriceSuggestion[] {
  const obsDays = Math.max(1, daysBetweenIso(input.window_start, input.window_end) + 1);
  const elasticityMap = new Map<string, PriceElasticityEstimate>();
  for (const e of elasticities) {
    elasticityMap.set(`${e.branch_id}::${e.sku_id}`, e);
  }

  // Aggregate recent summary volume & avg realized price/cost per (branch, sku)
  const summaryAgg = new Map<
    string,
    {
      sku_id: string;
      sku_name: string;
      category: string;
      branch_id: string;
      qty_sold: number;
      revenue_minor: number;
      cogs_minor: number;
      days_seen: number;
    }
  >();

  for (const row of input.daily_sku_summary) {
    if (input.branch_id !== '*' && row.branch_id !== input.branch_id) continue;
    const key = `${row.branch_id}::${row.sku_id}`;
    const cur = summaryAgg.get(key) || {
      sku_id: row.sku_id,
      sku_name: row.sku_name,
      category: row.category || 'General',
      branch_id: row.branch_id,
      qty_sold: 0,
      revenue_minor: 0,
      cogs_minor: 0,
      days_seen: 0,
    };
    cur.qty_sold += Number(row.qty_sold) || 0;
    cur.revenue_minor += Number(row.revenue_minor) || 0;
    cur.cogs_minor += Number(row.cogs_minor) || 0;
    if (row.qty_sold > 0) cur.days_seen += 1;
    summaryAgg.set(key, cur);
  }

  const targets = new Map<
    string,
    {
      sku_id: string;
      sku_name: string;
      category: string;
      branch_id: string;
      current_price_minor: number;
      unit_cost_minor: number;
      recent_qty: number;
      days_seen: number;
    }
  >();

  for (const s of input.skus) {
    if (input.branch_id !== '*' && s.branch_id !== input.branch_id) continue;
    const key = `${s.branch_id}::${s.sku_id}`;
    const agg = summaryAgg.get(key);
    const derivedPrice =
      s.sell_price_minor > 0
        ? s.sell_price_minor
        : agg && agg.qty_sold > 0
          ? Math.round(agg.revenue_minor / agg.qty_sold)
          : 0;
    const derivedCost =
      s.cost_price_minor > 0
        ? s.cost_price_minor
        : agg && agg.qty_sold > 0
          ? Math.round(agg.cogs_minor / agg.qty_sold)
          : 0;
    targets.set(key, {
      sku_id: s.sku_id,
      sku_name: s.sku_name,
      category: s.category || agg?.category || 'General',
      branch_id: s.branch_id,
      current_price_minor: Math.round(derivedPrice),
      unit_cost_minor: Math.round(derivedCost),
      recent_qty: round2(agg?.qty_sold || 0),
      days_seen: agg?.days_seen || 0,
    });
  }

  for (const [key, agg] of summaryAgg.entries()) {
    if (targets.has(key) || agg.qty_sold <= 0) continue;
    targets.set(key, {
      sku_id: agg.sku_id,
      sku_name: agg.sku_name,
      category: agg.category,
      branch_id: agg.branch_id,
      current_price_minor: Math.round(agg.revenue_minor / agg.qty_sold),
      unit_cost_minor: Math.round(agg.cogs_minor / agg.qty_sold),
      recent_qty: round2(agg.qty_sold),
      days_seen: agg.days_seen,
    });
  }

  const suggestions: MarginPriceSuggestion[] = [];
  for (const [key, item] of targets.entries()) {
    if (item.current_price_minor <= 0) continue;
    const elast = elasticityMap.get(key) || null;
    const curPrice = item.current_price_minor;
    const unitCost = Math.max(0, item.unit_cost_minor);
    const curUnitContrib = curPrice - unitCost;
    const curMarginBps = curPrice > 0 ? Math.round((curUnitContrib / curPrice) * 10000) : 0;
    const baselineQty = item.recent_qty > 0 ? item.recent_qty : Math.max(1, elast?.total_qty_sold || 0);

    const maxUpFactor = 1 + policy.max_suggested_price_step_bps / 10000;
    const maxDownFactor = Math.max(0.5, 1 - policy.max_suggested_price_step_bps / 10000);
    const targetFloorPrice =
      unitCost > 0
        ? Math.ceil(unitCost / Math.max(0.1, 1 - policy.target_min_gross_margin_bps / 10000))
        : curPrice;

    let reasonCode: MarginPriceSuggestion['reason_code'] = 'HOLD';
    let suggestedPrice = curPrice;
    let rationale = 'Margin and demand positioning within target policy bounds.';
    let confidenceScoreBps = 5500;
    let elasticityUsed: number | null = elast?.elasticity ?? null;

    if (unitCost > 0 && curPrice <= unitCost) {
      reasonCode = 'BELOW_COST_FLOOR';
      const minSafeAboveCost = Math.ceil(unitCost * 1.05);
      suggestedPrice = Math.max(
        minSafeAboveCost,
        Math.min(targetFloorPrice, Math.round(curPrice * Math.max(maxUpFactor, 1.25)))
      );
      confidenceScoreBps = 9200;
      rationale = `Selling price (KES ${(curPrice / 100).toFixed(2)}) is at or below unit cost (KES ${(unitCost / 100).toFixed(2)}); immediate floor recovery required to stop unit loss.`;
    } else if (unitCost > 0 && curMarginBps < policy.target_min_gross_margin_bps) {
      reasonCode = 'BELOW_TARGET_MARGIN';
      suggestedPrice = Math.min(targetFloorPrice, Math.round(curPrice * maxUpFactor));
      if (suggestedPrice <= curPrice) suggestedPrice = curPrice + Math.max(100, Math.round(curPrice * 0.02));
      confidenceScoreBps = elast?.confidence_level === 'HIGH' ? 8400 : 7200;
      rationale = `Gross margin ${(curMarginBps / 100).toFixed(1)}% trails policy floor ${(policy.target_min_gross_margin_bps / 100).toFixed(1)}%. Raising price within ±${(policy.max_suggested_price_step_bps / 100).toFixed(1)}% guardrail lifts unit contribution.`;
    } else if (
      elast &&
      elast.elasticity !== null &&
      elast.confidence_level !== 'LOW' &&
      elast.regime === 'ELASTIC' &&
      elast.elasticity < -1.15 &&
      curMarginBps > policy.target_min_gross_margin_bps + 350
    ) {
      const candidateStepDown = clamp(
        Math.round(policy.max_suggested_price_step_bps * 0.5),
        300,
        policy.max_suggested_price_step_bps
      );
      const candidatePrice = Math.max(
        targetFloorPrice,
        Math.round(curPrice * Math.max(maxDownFactor, 1 - candidateStepDown / 10000))
      );
      if (candidatePrice < curPrice && candidatePrice > unitCost) {
        const expectedQ1 = baselineQty * Math.pow(candidatePrice / curPrice, elast.elasticity);
        const curTotalCm = curUnitContrib * baselineQty;
        const newTotalCm = (candidatePrice - unitCost) * expectedQ1;
        if (newTotalCm > curTotalCm) {
          reasonCode = 'ELASTIC_VOLUME_EXPANSION';
          suggestedPrice = candidatePrice;
          confidenceScoreBps = elast.confidence_score_bps;
          rationale = `Demand is price-elastic (ε=${elast.elasticity}) with ${(curMarginBps / 100).toFixed(1)}% margin headroom; a ${(Math.abs(candidatePrice - curPrice) / curPrice * 100).toFixed(1)}% reduction is projected to grow total contribution margin.`;
        }
      }
    } else if (
      elast &&
      elast.elasticity !== null &&
      elast.confidence_level !== 'LOW' &&
      elast.regime === 'INELASTIC' &&
      elast.elasticity >= -0.85 &&
      elast.elasticity <= -0.05
    ) {
      const candidateStepUp = clamp(
        Math.round(policy.max_suggested_price_step_bps * 0.6),
        300,
        policy.max_suggested_price_step_bps
      );
      const candidatePrice = Math.round(curPrice * Math.min(maxUpFactor, 1 + candidateStepUp / 10000));
      if (candidatePrice > curPrice) {
        const expectedQ1 = baselineQty * Math.pow(candidatePrice / curPrice, elast.elasticity);
        const curTotalCm = curUnitContrib * baselineQty;
        const newTotalCm = (candidatePrice - unitCost) * expectedQ1;
        if (newTotalCm > curTotalCm) {
          reasonCode = 'INELASTIC_MARGIN_CAPTURE';
          suggestedPrice = candidatePrice;
          confidenceScoreBps = elast.confidence_score_bps;
          rationale = `Demand is inelastic (ε=${elast.elasticity}); a ${((candidatePrice - curPrice) / curPrice * 100).toFixed(1)}% price increase expands total contribution margin with minimal unit drop.`;
        }
      }
    } else if (unitCost === 0) {
      confidenceScoreBps = 2800;
      rationale = 'Unit cost missing in catalog; record unit cost before applying margin-based price changes.';
    } else if (!elast || elast.elasticity === null) {
      confidenceScoreBps = 4500;
      rationale = 'Gross margin exceeds floor, but price variation history is insufficient for elasticity tuning.';
    }

    const changeBps = curPrice > 0 ? Math.round(((suggestedPrice - curPrice) / curPrice) * 10000) : 0;
    const sugUnitContrib = suggestedPrice - unitCost;
    const sugMarginBps =
      suggestedPrice > 0 ? Math.round((sugUnitContrib / suggestedPrice) * 10000) : 0;

    let projectedQty = baselineQty;
    if (changeBps !== 0) {
      const effectiveBeta =
        elasticityUsed !== null && elasticityUsed < 0
          ? elasticityUsed
          : -0.6;
      projectedQty = round2(baselineQty * Math.pow(suggestedPrice / curPrice, effectiveBeta));
    }

    const projectedDeltaMinor = Math.round(
      sugUnitContrib * projectedQty - curUnitContrib * baselineQty
    );

    const confidenceLevel = confidenceFromScore(confidenceScoreBps);
    const dataUsed: DataUsedEvidence = {
      sample_size: Math.max(item.days_seen, elast?.observation_count || 0),
      distinct_points: elast?.distinct_price_points,
      observation_days: obsDays,
      window_start: input.window_start,
      window_end: input.window_end,
      metrics_summary: `Current KES ${(curPrice / 100).toFixed(2)}, cost KES ${(unitCost / 100).toFixed(2)}, margin ${(curMarginBps / 100).toFixed(1)}%, recent vol ${round2(baselineQty)} units${elasticityUsed !== null ? `, ε=${elasticityUsed}` : ', ε=N/A'}`,
      sources: ['vendor_skus', 'daily_sku_branch_summary', 'daily_sku_price_points', 'pricing_analytics_rules'],
    };

    suggestions.push({
      suggestion_id: `prs_${item.branch_id}_${item.sku_id}`,
      sku_id: item.sku_id,
      sku_name: item.sku_name,
      category: item.category,
      branch_id: item.branch_id,
      reason_code: reasonCode,
      current_price_minor: curPrice,
      suggested_price_minor: suggestedPrice,
      price_change_bps: changeBps,
      unit_cost_minor: unitCost,
      current_unit_contribution_minor: curUnitContrib,
      suggested_unit_contribution_minor: sugUnitContrib,
      current_margin_bps: curMarginBps,
      suggested_margin_bps: sugMarginBps,
      projected_qty: projectedQty,
      projected_contribution_delta_minor: projectedDeltaMinor,
      elasticity_used: elasticityUsed,
      rationale,
      requires_human_approval: true,
      confidence_level: confidenceLevel,
      confidence_score_bps: confidenceScoreBps,
      data_used: dataUsed,
    });
  }

  return suggestions.sort((a, b) => {
    const aAct = a.reason_code !== 'HOLD' ? 1 : 0;
    const bAct = b.reason_code !== 'HOLD' ? 1 : 0;
    if (aAct !== bAct) return bAct - aAct;
    return Math.abs(b.projected_contribution_delta_minor) - Math.abs(a.projected_contribution_delta_minor);
  });
}

export function evaluatePromotionEffectiveness(
  input: PricingCustomerDatasetInput,
  policy: PricingAnalyticsPolicyBundle
): PromoEffectivenessItem[] {
  const obsDays = Math.max(1, daysBetweenIso(input.window_start, input.window_end) + 1);
  const { bySku } = buildSkuCatalogIndex(input);

  // Aggregate per-SKU promo vs regular performance across daily_sku_price_points
  const bySkuStats = new Map<
    string,
    {
      sku_id: string;
      sku_name: string;
      promo_qty: number;
      regular_qty: number;
      promo_days: Set<string>;
      regular_days: Set<string>;
      promo_rev_minor: number;
      promo_cogs_minor: number;
      regular_rev_minor: number;
      regular_cogs_minor: number;
      discount_cost_minor: number;
      observations: number;
    }
  >();

  for (const row of input.daily_price_points) {
    if (input.branch_id !== '*' && row.branch_id !== input.branch_id) continue;
    const promoQty = Math.max(0, Number(row.promo_qty) || 0);
    const regularQty = Math.max(0, Number(row.regular_qty) || 0);
    const totalQty = Math.max(0, Number(row.qty_sold) || 0);
    if (totalQty <= 0) continue;

    const cur = bySkuStats.get(row.sku_id) || {
      sku_id: row.sku_id,
      sku_name: row.sku_name || bySku.get(row.sku_id)?.sku_name || row.sku_id,
      promo_qty: 0,
      regular_qty: 0,
      promo_days: new Set<string>(),
      regular_days: new Set<string>(),
      promo_rev_minor: 0,
      promo_cogs_minor: 0,
      regular_rev_minor: 0,
      regular_cogs_minor: 0,
      discount_cost_minor: 0,
      observations: 0,
    };

    const promoShare = totalQty > 0 ? clamp(promoQty / totalQty, 0, 1) : 0;
    const isDiscounted = promoQty > 0 || row.discount_minor > 0;
    if (isDiscounted) {
      const effectivePromoQty = promoQty > 0 ? promoQty : totalQty;
      const share = promoQty > 0 ? promoShare : 1;
      cur.promo_qty += effectivePromoQty;
      cur.promo_rev_minor += Math.round(row.revenue_minor * share);
      cur.promo_cogs_minor += Math.round(row.cogs_minor * share);
      cur.discount_cost_minor += Math.max(0, Math.round(row.discount_minor));
      cur.promo_days.add(row.business_date);
      if (regularQty > 0 && share < 1) {
        cur.regular_qty += regularQty;
        cur.regular_rev_minor += Math.round(row.revenue_minor * (1 - share));
        cur.regular_cogs_minor += Math.round(row.cogs_minor * (1 - share));
        cur.regular_days.add(row.business_date);
      }
    } else {
      cur.regular_qty += regularQty > 0 ? regularQty : totalQty;
      cur.regular_rev_minor += Math.round(row.revenue_minor);
      cur.regular_cogs_minor += Math.round(row.cogs_minor);
      cur.regular_days.add(row.business_date);
    }
    cur.observations += 1;
    bySkuStats.set(row.sku_id, cur);
  }

  const items: PromoEffectivenessItem[] = [];
  const seenSkuIds = new Set<string>();

  for (const st of bySkuStats.values()) {
    if (st.promo_qty <= 0 && st.discount_cost_minor <= 0) continue;
    seenSkuIds.add(st.sku_id);

    const promoDays = Math.max(1, st.promo_days.size);
    const regularDays = st.regular_days.size;
    const promoAvgDaily = st.promo_qty / promoDays;
    const regularAvgDaily = regularDays > 0 ? st.regular_qty / regularDays : 0;
    const liftBps =
      regularAvgDaily > 0
        ? Math.round(((promoAvgDaily - regularAvgDaily) / regularAvgDaily) * 10000)
        : 0;

    const promoMarginMinor = st.promo_rev_minor - st.promo_cogs_minor;
    const promoMarginBps =
      st.promo_rev_minor > 0 ? Math.round((promoMarginMinor / st.promo_rev_minor) * 10000) : 0;
    const regularMarginMinor = st.regular_rev_minor - st.regular_cogs_minor;
    const regularMarginBps =
      st.regular_rev_minor > 0 ? Math.round((regularMarginMinor / st.regular_rev_minor) * 10000) : 0;

    const regularUnitMargin =
      st.regular_qty > 0 ? regularMarginMinor / st.regular_qty : 0;
    const baselineExpectedContrib =
      regularDays > 0 ? Math.round(promoDays * regularAvgDaily * regularUnitMargin) : 0;
    const netContribDeltaMinor =
      regularDays > 0 ? Math.round(promoMarginMinor - baselineExpectedContrib) : promoMarginMinor;

    const matchingPromo = input.promotions.find(
      (p) =>
        (p.scope_type === 'SKU' && p.scope_ref === st.sku_id) ||
        (p.scope_type === 'CATEGORY' && p.scope_ref === bySku.get(st.sku_id)?.category)
    );

    let verdict: PromoEffectivenessItem['verdict'];
    let action: PromoEffectivenessItem['recommended_action'];
    let rationale: string;
    let confScore: number;

    if (regularDays === 0 || st.promo_qty < 2) {
      verdict = 'INSUFFICIENT_DATA';
      action = 'GATHER_DATA';
      confScore = 3200;
      rationale = `Observed ${round2(st.promo_qty)} promotional units over ${promoDays} day(s) without a regular-price baseline (${regularDays} regular days).`;
    } else if (netContribDeltaMinor > 0 && liftBps >= 500) {
      verdict = 'VALUE_CREATING';
      action = 'KEEP_PROMO';
      confScore = clamp(5500 + promoDays * 300 + regularDays * 150, 5500, 9200);
      rationale = `Promo lifted daily velocity +${(liftBps / 100).toFixed(1)}% and added KES ${(netContribDeltaMinor / 100).toFixed(2)} net contribution vs regular baseline.`;
    } else if (netContribDeltaMinor < 0 && promoMarginBps < policy.target_min_gross_margin_bps) {
      verdict = 'MARGIN_EROSION';
      action = 'PAUSE_PROMO';
      confScore = clamp(5600 + promoDays * 250 + regularDays * 150, 5600, 9100);
      rationale = `Discount cost (KES ${(st.discount_cost_minor / 100).toFixed(2)}) dropped margin to ${(promoMarginBps / 100).toFixed(1)}% below ${(policy.target_min_gross_margin_bps / 100).toFixed(1)}% target without enough volume lift (${(liftBps / 100).toFixed(1)}%).`;
    } else if (netContribDeltaMinor < 0) {
      verdict = 'MARGIN_EROSION';
      action = 'TIGHTEN_DISCOUNT';
      confScore = clamp(5200 + promoDays * 220 + regularDays * 130, 5200, 8800);
      rationale = `Daily volume lift (${(liftBps / 100).toFixed(1)}%) did not offset margin giveaway; net contribution trailed baseline by KES ${(Math.abs(netContribDeltaMinor) / 100).toFixed(2)}.`;
    } else {
      verdict = 'NEUTRAL';
      action = 'TIGHTEN_DISCOUNT';
      confScore = clamp(5000 + promoDays * 200, 5000, 8200);
      rationale = `Promo held near-neutral contribution (KES ${(netContribDeltaMinor / 100).toFixed(2)}); consider testing a shallower discount.`;
    }

    items.push({
      suggestion_id: `prm_${st.sku_id}`,
      target_id: matchingPromo?.id || st.sku_id,
      target_label: matchingPromo ? `${matchingPromo.name} · ${st.sku_name}` : st.sku_name,
      sku_id: st.sku_id,
      promo_code: matchingPromo?.promo_code || bySku.get(st.sku_id)?.promo_label || null,
      promo_qty: round2(st.promo_qty),
      regular_qty: round2(st.regular_qty),
      promo_days: promoDays,
      regular_days: regularDays,
      promo_avg_daily_qty: round2(promoAvgDaily),
      regular_avg_daily_qty: round2(regularAvgDaily),
      volume_lift_bps: liftBps,
      promo_revenue_minor: st.promo_rev_minor,
      discount_cost_minor: st.discount_cost_minor,
      promo_margin_bps: promoMarginBps,
      regular_margin_bps: regularMarginBps,
      net_contribution_delta_minor: netContribDeltaMinor,
      verdict,
      recommended_action: action,
      rationale,
      requires_human_approval: true,
      confidence_level: confidenceFromScore(confScore),
      confidence_score_bps: confScore,
      data_used: {
        sample_size: st.observations,
        distinct_points: promoDays + regularDays,
        observation_days: obsDays,
        window_start: input.window_start,
        window_end: input.window_end,
        metrics_summary: `Promo: ${round2(st.promo_qty)} units/${promoDays}d (${round2(promoAvgDaily)}/d @ ${(promoMarginBps / 100).toFixed(1)}% GM) vs Regular: ${round2(st.regular_qty)} units/${regularDays}d (${round2(regularAvgDaily)}/d @ ${(regularMarginBps / 100).toFixed(1)}% GM)`,
        sources: ['daily_sku_price_points', 'commerce_promotions', 'vendor_skus'],
      },
    });
  }

  // Also include active configured promotions not yet seen in discounted price points
  for (const p of input.promotions) {
    if (p.scope_type === 'SKU' && p.scope_ref && seenSkuIds.has(p.scope_ref)) continue;
    if (p.active !== 1 && p.active !== true) continue;
    items.push({
      suggestion_id: `prm_cfg_${p.id}`,
      target_id: p.id,
      target_label: `${p.name} (${p.promo_code})`,
      sku_id: p.scope_type === 'SKU' ? p.scope_ref : null,
      promo_code: p.promo_code,
      promo_qty: 0,
      regular_qty: 0,
      promo_days: 0,
      regular_days: 0,
      promo_avg_daily_qty: 0,
      regular_avg_daily_qty: 0,
      volume_lift_bps: 0,
      promo_revenue_minor: 0,
      discount_cost_minor: 0,
      promo_margin_bps: 0,
      regular_margin_bps: 0,
      net_contribution_delta_minor: 0,
      verdict: 'INSUFFICIENT_DATA',
      recommended_action: 'GATHER_DATA',
      rationale: `Configured promotion ${p.promo_code} (${(p.discount_bps / 100).toFixed(1)}% / KES ${(p.discount_minor / 100).toFixed(2)}) has no tracked redemptions in this window.`,
      requires_human_approval: true,
      confidence_level: 'LOW',
      confidence_score_bps: 2000,
      data_used: {
        sample_size: 0,
        observation_days: obsDays,
        window_start: p.start_date || input.window_start,
        window_end: p.end_date || input.window_end,
        metrics_summary: `0 tracked promo redemptions during ${p.start_date}..${p.end_date}`,
        sources: ['commerce_promotions', 'daily_sku_price_points'],
      },
    });
  }

  return items.sort((a, b) => Math.abs(b.net_contribution_delta_minor) - Math.abs(a.net_contribution_delta_minor));
}

export function discoverBundleSuggestions(
  input: PricingCustomerDatasetInput,
  elasticities: PriceElasticityEstimate[],
  policy: PricingAnalyticsPolicyBundle
): BundleSuggestion[] {
  const obsDays = Math.max(1, daysBetweenIso(input.window_start, input.window_end) + 1);
  const { byBranchSku, bySku } = buildSkuCatalogIndex(input);

  const basketTotalsByBranch = new Map<string, number>();
  let totalAllBaskets = 0;
  for (const t of input.basket_totals) {
    if (input.branch_id !== '*' && t.branch_id !== input.branch_id) continue;
    basketTotalsByBranch.set(
      t.branch_id,
      (basketTotalsByBranch.get(t.branch_id) || 0) + Math.max(0, Number(t.total_baskets) || 0)
    );
    totalAllBaskets += Math.max(0, Number(t.total_baskets) || 0);
  }

  const skuCountByBranchSku = new Map<string, number>();
  for (const c of input.basket_sku_counts) {
    if (input.branch_id !== '*' && c.branch_id !== input.branch_id) continue;
    const k = `${c.branch_id}::${c.sku_id}`;
    skuCountByBranchSku.set(k, (skuCountByBranchSku.get(k) || 0) + Math.max(0, Number(c.basket_tx_count) || 0));
  }

  const elastMap = new Map<string, PriceElasticityEstimate>();
  for (const e of elasticities) elastMap.set(`${e.branch_id}::${e.sku_id}`, e);

  const minLiftX100 = Math.round(policy.bundle_min_lift * 100);
  const suggestions: BundleSuggestion[] = [];

  for (const pair of input.basket_pairs) {
    if (input.branch_id !== '*' && pair.branch_id !== input.branch_id) continue;
    if (pair.co_tx_count < policy.bundle_min_co_tx) continue;

    const totalBaskets =
      basketTotalsByBranch.get(pair.branch_id) || totalAllBaskets || Math.max(pair.co_tx_count, 1);
    const countA = Math.max(
      pair.co_tx_count,
      skuCountByBranchSku.get(`${pair.branch_id}::${pair.sku_a_id}`) || pair.co_tx_count
    );
    const countB = Math.max(
      pair.co_tx_count,
      skuCountByBranchSku.get(`${pair.branch_id}::${pair.sku_b_id}`) || pair.co_tx_count
    );

    const supportBps = Math.round((pair.co_tx_count / Math.max(1, totalBaskets)) * 10000);
    const confAtoBBps = Math.round((pair.co_tx_count / Math.max(1, countA)) * 10000);
    const confBtoABps = Math.round((pair.co_tx_count / Math.max(1, countB)) * 10000);
    const liftRaw = (pair.co_tx_count * totalBaskets) / Math.max(1, countA * countB);
    const liftX100 = Math.round(liftRaw * 100);

    if (liftX100 < minLiftX100) continue;

    const skuA = byBranchSku.get(`${pair.branch_id}::${pair.sku_a_id}`) || bySku.get(pair.sku_a_id);
    const skuB = byBranchSku.get(`${pair.branch_id}::${pair.sku_b_id}`) || bySku.get(pair.sku_b_id);

    const avgPairRev = pair.co_tx_count > 0 ? Math.round(pair.combined_revenue_minor / pair.co_tx_count) : 0;
    const avgPairCost = pair.co_tx_count > 0 ? Math.round(pair.combined_cogs_minor / pair.co_tx_count) : 0;

    const priceA = skuA?.sell_price_minor ?? Math.round(avgPairRev / 2);
    const priceB = skuB?.sell_price_minor ?? Math.round(avgPairRev / 2);
    const regularTotalMinor = Math.max(1, priceA + priceB);

    const costA = skuA?.cost_price_minor ?? Math.round(avgPairCost / 2);
    const costB = skuB?.cost_price_minor ?? Math.round(avgPairCost / 2);
    const combinedCostMinor = Math.max(0, costA + costB);

    // Choose safe bundle discount respecting minimum margin guardrail
    const desiredDiscBps = policy.bundle_suggested_discount_bps;
    const regularMarginBps =
      regularTotalMinor > 0
        ? Math.round(((regularTotalMinor - combinedCostMinor) / regularTotalMinor) * 10000)
        : 0;
    const minMarginAllowedBps = Math.min(regularMarginBps, policy.target_min_gross_margin_bps);

    let chosenDiscBps = desiredDiscBps;
    if (combinedCostMinor > 0 && regularTotalMinor > combinedCostMinor) {
      const maxAllowedPriceFloor = Math.ceil(
        combinedCostMinor / Math.max(0.1, 1 - minMarginAllowedBps / 10000)
      );
      const maxSafeDiscountBps = Math.max(
        0,
        Math.floor(((regularTotalMinor - maxAllowedPriceFloor) / regularTotalMinor) * 10000)
      );
      chosenDiscBps = Math.min(desiredDiscBps, maxSafeDiscountBps);
    }

    const suggestedBundlePriceMinor = Math.max(
      combinedCostMinor > 0 ? combinedCostMinor + 100 : 100,
      Math.round(regularTotalMinor * (1 - chosenDiscBps / 10000))
    );
    const actualDiscBps = Math.max(
      0,
      Math.round(((regularTotalMinor - suggestedBundlePriceMinor) / regularTotalMinor) * 10000)
    );
    const estimatedMarginMinor = suggestedBundlePriceMinor - combinedCostMinor;
    const estimatedMarginBps = Math.round((estimatedMarginMinor / suggestedBundlePriceMinor) * 10000);

    const confScore = clamp(
      Math.round(
        3500 +
          Math.min(3000, pair.co_tx_count * 280) +
          Math.min(2000, Math.max(0, liftX100 - 100) * 12) +
          Math.min(1200, Math.max(confAtoBBps, confBtoABps) * 0.12)
      ),
      3500,
      9500
    );

    const elastA = elastMap.get(`${pair.branch_id}::${pair.sku_a_id}`)?.elasticity;
    const elastB = elastMap.get(`${pair.branch_id}::${pair.sku_b_id}`)?.elasticity;

    suggestions.push({
      suggestion_id: `bnd_${pair.branch_id}_${pair.sku_a_id}_${pair.sku_b_id}`,
      branch_id: pair.branch_id,
      sku_a_id: pair.sku_a_id,
      sku_a_name: pair.sku_a_name || skuA?.sku_name || pair.sku_a_id,
      sku_b_id: pair.sku_b_id,
      sku_b_name: pair.sku_b_name || skuB?.sku_name || pair.sku_b_id,
      co_tx_count: pair.co_tx_count,
      total_baskets: totalBaskets,
      support_bps: supportBps,
      confidence_a_to_b_bps: confAtoBBps,
      confidence_b_to_a_bps: confBtoABps,
      lift_x100: liftX100,
      regular_total_minor: regularTotalMinor,
      suggested_bundle_price_minor: suggestedBundlePriceMinor,
      suggested_discount_bps: actualDiscBps,
      combined_cost_minor: combinedCostMinor,
      estimated_margin_minor: estimatedMarginMinor,
      estimated_margin_bps: estimatedMarginBps,
      rationale: `Bought together in ${pair.co_tx_count} receipts (${(liftX100 / 100).toFixed(2)}x lift, ${(Math.max(confAtoBBps, confBtoABps) / 100).toFixed(1)}% attach confidence). Suggest ${(actualDiscBps / 100).toFixed(1)}% bundle discount retaining ${(estimatedMarginBps / 100).toFixed(1)}% gross margin${elastA != null || elastB != null ? ` (ε=${elastA ?? 'n/a'}, ${elastB ?? 'n/a'})` : ''}.`,
      requires_human_approval: true,
      confidence_level: confidenceFromScore(confScore),
      confidence_score_bps: confScore,
      data_used: {
        sample_size: pair.co_tx_count,
        distinct_points: totalBaskets,
        observation_days: obsDays,
        window_start: input.window_start,
        window_end: pair.last_seen_date || input.window_end,
        metrics_summary: `${pair.co_tx_count} co-baskets / ${totalBaskets} total receipts, support ${(supportBps / 100).toFixed(1)}%, P(B|A)=${(confAtoBBps / 100).toFixed(1)}%, P(A|B)=${(confBtoABps / 100).toFixed(1)}%, lift ${(liftX100 / 100).toFixed(2)}x`,
        sources: ['sku_basket_pairs', 'sku_basket_sku_counts', 'pricing_basket_totals', 'vendor_skus'],
      },
    });
  }

  return suggestions.sort((a, b) => {
    if (b.lift_x100 !== a.lift_x100) return b.lift_x100 - a.lift_x100;
    return b.co_tx_count - a.co_tx_count;
  });
}

export function analyzeCustomerPortfolios(
  input: PricingCustomerDatasetInput,
  policy: PricingAnalyticsPolicyBundle
): CustomerAnalyticsProfile[] {
  const obsDays = Math.max(1, daysBetweenIso(input.window_start, input.window_end) + 1);
  const profiles: CustomerAnalyticsProfile[] = [];

  for (const c of input.customer_snapshots) {
    if (input.branch_id !== '*' && c.branch_id !== input.branch_id) continue;
    const orderCount = Math.max(0, Math.round(Number(c.order_count) || 0));
    if (orderCount === 0 && c.active_contract_mrr_minor <= 0) continue;

    const recencyDays = daysBetweenIso(c.last_purchase_date || input.as_of_date, input.as_of_date);
    const spanDays = Math.max(1, daysBetweenIso(c.first_purchase_date || c.last_purchase_date, c.last_purchase_date || input.as_of_date));
    const avgGap =
      c.avg_days_between_orders && c.avg_days_between_orders > 0
        ? round2(c.avg_days_between_orders)
        : orderCount > 1
          ? round2(spanDays / (orderCount - 1))
          : null;

    const expectedCadence = avgGap ? Math.max(7, avgGap) : policy.churn_inactive_days;
    const hazardRatio = recencyDays / expectedCadence;

    // Logistic-inspired churn probability bounded [300, 9600] bps
    let baseChurn = 1 / (1 + Math.exp(-(hazardRatio - 1.35) * 2.2));
    if (orderCount === 1 && recencyDays > policy.churn_inactive_days * 0.75) {
      baseChurn = Math.max(baseChurn, 0.58 + Math.min(0.32, (recencyDays - policy.churn_inactive_days * 0.75) / 180));
    }
    if (c.has_active_contract || c.active_contract_mrr_minor > 0) {
      baseChurn *= 0.45;
    }
    if ((c.overdue_balance_minor || 0) > 0) {
      baseChurn = Math.min(0.96, baseChurn + 0.14);
    }
    const churnProbBps = clamp(Math.round(baseChurn * 10000), 300, 9600);

    // Rebooking probability incorporates survival (1 - churn), repeat habit, and cadence alignment
    const survival = 1 - churnProbBps / 10000;
    const repeatBoost = orderCount >= 3 ? 0.18 : orderCount === 2 ? 0.09 : -0.1;
    const cadenceBonus =
      avgGap && recencyDays >= expectedCadence * 0.65 && recencyDays <= expectedCadence * 1.4
        ? 0.14
        : 0;
    const contractBoost = c.has_active_contract || c.active_contract_mrr_minor > 0 ? 0.2 : 0;
    const rawRebook = clamp(survival * 0.85 + repeatBoost + cadenceBonus + contractBoost, 0.02, 0.95);
    const rebookingProbBps = Math.round(rawRebook * 10000);

    let segment: CustomerSegment;
    if (orderCount <= 1 && c.active_contract_mrr_minor <= 0) {
      if (recencyDays <= Math.round(policy.churn_inactive_days * 0.55)) {
        segment = 'NEW_ONE_TIME';
      } else if (recencyDays <= policy.churn_inactive_days * 1.2) {
        segment = 'AT_RISK';
      } else {
        segment = 'HIBERNATING';
      }
    } else if (churnProbBps >= 7200 && recencyDays > policy.churn_inactive_days * 1.4) {
      segment = 'HIBERNATING';
    } else if (churnProbBps >= 4800 || (c.overdue_balance_minor || 0) > 0) {
      segment = 'AT_RISK';
    } else if (orderCount >= 4 && recencyDays <= expectedCadence * 1.15) {
      segment = 'CHAMPIONS';
    } else if (orderCount >= 3 || c.active_contract_mrr_minor > 0) {
      segment = 'LOYAL';
    } else {
      segment = 'POTENTIAL_LOYALIST';
    }

    const effectiveOrders = Math.max(1, orderCount);
    const aovMinor = Math.round(c.lifetime_revenue_minor / effectiveOrders);
    const histMarginMinor =
      c.lifetime_margin_minor > 0
        ? c.lifetime_margin_minor
        : Math.round(c.lifetime_revenue_minor * 0.22);
    const avgMarginPerOrder = histMarginMinor / effectiveOrders;

    const observedSpanMonths = Math.max(1, spanDays / 30);
    const annualizedOrders = clamp((orderCount / observedSpanMonths) * 12, 1, 52);
    const retentionWeight = 1 - churnProbBps / 10000;
    const futureOrdersMargin = annualizedOrders * avgMarginPerOrder * retentionWeight;
    const futureContractMargin = c.active_contract_mrr_minor * 12 * retentionWeight * 0.65;
    const predictedClvMinor = Math.max(
      0,
      Math.round(histMarginMinor + futureOrdersMargin + futureContractMargin)
    );

    let recommendedAction: string;
    switch (segment) {
      case 'CHAMPIONS':
        recommendedAction = 'Offer VIP loyalty perks or early bundle access (protect full margin).';
        break;
      case 'LOYAL':
        recommendedAction =
          rebookingProbBps >= 6000
            ? 'Send timely rebooking/restock reminder ahead of next purchase cycle.'
            : 'Cross-sell high-lift complementary SKU bundle.';
        break;
      case 'POTENTIAL_LOYALIST':
        recommendedAction = 'Nudge 3rd repeat order with a targeted threshold voucher.';
        break;
      case 'AT_RISK':
        recommendedAction =
          (c.overdue_balance_minor || 0) > 0
            ? 'Follow up on overdue balance & schedule renewal check-in.'
            : 'Trigger personal win-back outreach before expected churn horizon.';
        break;
      case 'HIBERNATING':
        recommendedAction = 'Re-engage with seasonal offer or archive from active campaigns.';
        break;
      default:
        recommendedAction = 'Send 2nd-order welcome follow-up within 14 days to build repeat habit.';
        break;
    }

    const confScore = clamp(
      Math.round(
        2600 +
          Math.min(4200, orderCount * 900) +
          Math.min(2000, spanDays * 22) +
          (c.has_active_contract ? 1000 : 0)
      ),
      2600,
      9500
    );

    profiles.push({
      suggestion_id: `cus_${c.customer_key}`,
      customer_key: c.customer_key,
      customer_id: c.customer_id,
      customer_name: c.customer_name,
      customer_phone: c.customer_phone,
      branch_id: c.branch_id,
      order_count: orderCount,
      rebook_count: Math.max(0, c.rebook_count || Math.max(0, orderCount - 1)),
      recency_days: recencyDays,
      avg_days_between_orders: avgGap,
      avg_order_value_minor: aovMinor,
      historical_revenue_minor: Math.round(c.lifetime_revenue_minor),
      historical_margin_minor: Math.round(c.lifetime_margin_minor),
      predicted_clv_minor: predictedClvMinor,
      segment,
      churn_probability_bps: churnProbBps,
      rebooking_probability_bps: rebookingProbBps,
      recommended_action: recommendedAction,
      requires_human_approval: true,
      confidence_level: confidenceFromScore(confScore),
      confidence_score_bps: confScore,
      data_used: {
        sample_size: orderCount,
        distinct_points: Math.max(1, c.rebook_count + 1),
        observation_days: Math.max(obsDays, spanDays),
        window_start: c.first_purchase_date || input.window_start,
        window_end: c.last_purchase_date || input.window_end,
        metrics_summary: `${orderCount} orders, recency ${recencyDays}d, cadence ${avgGap ? `${avgGap}d` : 'single-order'}, lifetime KES ${(c.lifetime_revenue_minor / 100).toFixed(2)}, margin KES ${(c.lifetime_margin_minor / 100).toFixed(2)}`,
        sources: ['customer_analytics_snapshots', 'ar_customers', 'customer_contracts'],
      },
    });
  }

  return profiles.sort((a, b) => b.predicted_clv_minor - a.predicted_clv_minor);
}

export function classifyAbcXyzMatrix(
  input: PricingCustomerDatasetInput,
  policy: PricingAnalyticsPolicyBundle
): AbcXyzClassificationRow[] {
  const obsDays = Math.max(1, daysBetweenIso(input.window_start, input.window_end) + 1);
  const useWeekly = obsDays >= 14;
  const buckets = listDateBuckets(input.window_start, input.window_end, useWeekly);
  const totalPeriods = buckets.length;

  const { byBranchSku, bySku } = buildSkuCatalogIndex(input);

  const skuAgg = new Map<
    string,
    {
      sku_id: string;
      sku_name: string;
      category: string;
      branch_id: string;
      revenue_minor: number;
      gross_profit_minor: number;
      qty_sold: number;
      periodQty: Map<string, number>;
      activeDays: number;
    }
  >();

  for (const row of input.daily_sku_summary) {
    if (input.branch_id !== '*' && row.branch_id !== input.branch_id) continue;
    const key = `${row.branch_id}::${row.sku_id}`;
    const cur = skuAgg.get(key) || {
      sku_id: row.sku_id,
      sku_name: row.sku_name || byBranchSku.get(key)?.sku_name || bySku.get(row.sku_id)?.sku_name || row.sku_id,
      category: row.category || 'General',
      branch_id: row.branch_id,
      revenue_minor: 0,
      gross_profit_minor: 0,
      qty_sold: 0,
      periodQty: new Map<string, number>(),
      activeDays: 0,
    };
    const qty = Math.max(0, Number(row.qty_sold) || 0);
    cur.revenue_minor += Math.max(0, Number(row.revenue_minor) || 0);
    cur.gross_profit_minor += Number(row.gross_profit_minor) || 0;
    cur.qty_sold += qty;
    if (qty > 0) cur.activeDays += 1;
    const bucket = useWeekly ? weekKeyFromIso(row.business_date) : row.business_date.slice(0, 10);
    cur.periodQty.set(bucket, (cur.periodQty.get(bucket) || 0) + qty);
    skuAgg.set(key, cur);
  }

  const list = Array.from(skuAgg.values())
    .filter((r) => r.revenue_minor > 0 || r.qty_sold > 0)
    .sort((a, b) => b.revenue_minor - a.revenue_minor);

  const totalRevenue = list.reduce((s, r) => s + r.revenue_minor, 0);
  let cumulative = 0;

  const out: AbcXyzClassificationRow[] = [];
  for (let idx = 0; idx < list.length; idx += 1) {
    const item = list[idx];
    cumulative += item.revenue_minor;
    const shareBps = totalRevenue > 0 ? Math.round((item.revenue_minor / totalRevenue) * 10000) : 0;
    const cumBps = totalRevenue > 0 ? Math.round((cumulative / totalRevenue) * 10000) : 0;

    let abcClass: AbcClass;
    if (idx === 0 || cumBps <= 8000) abcClass = 'A';
    else if (cumBps <= 9500) abcClass = 'B';
    else abcClass = 'C';

    const series = buckets.map((b) => item.periodQty.get(b) || 0);
    const mean = series.reduce((s, v) => s + v, 0) / Math.max(1, series.length);
    const variance =
      series.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(1, series.length);
    const stddev = Math.sqrt(Math.max(0, variance));
    const cv = mean > 0 ? stddev / mean : 9.99;
    const cvX100 = Math.round(cv * 100);

    let xyzClass: XyzClass;
    if (cv <= policy.xyz_x_max_cv) xyzClass = 'X';
    else if (cv <= policy.xyz_y_max_cv) xyzClass = 'Y';
    else xyzClass = 'Z';

    const cell = `${abcClass}${xyzClass}` as AbcXyzCell;
    const marginBps =
      item.revenue_minor > 0 ? Math.round((item.gross_profit_minor / item.revenue_minor) * 10000) : 0;

    let guidance: string;
    switch (cell) {
      case 'AX':
        guidance = 'Core predictable winner: protect stockout-free availability & use tight dynamic margin optimization.';
        break;
      case 'AY':
        guidance = 'High-value seasonal/promo item: keep moderate safety buffer and align pricing with peaks.';
        break;
      case 'AZ':
        guidance = 'High-value erratic SKU: order-to-forecast closely, avoid overstocking, test elasticity before discounting.';
        break;
      case 'BX':
        guidance = 'Steady contributor: automate replenishment and bundle with A-class anchors.';
        break;
      case 'BY':
        guidance = 'Variable mid-tier item: review reorder points monthly and guard target gross margin.';
        break;
      case 'BZ':
        guidance = 'Erratic mid-tier SKU: carry lean stock and verify customer demand signals.';
        break;
      case 'CX':
        guidance = 'Steady long-tail SKU: ideal low-effort add-on in multi-item bundles.';
        break;
      case 'CY':
        guidance = 'Slow variable tail: raise margin or bundle to accelerate turnover.';
        break;
      default:
        guidance = 'Slow erratic tail: stock on order/lean inventory and review for rationalization.';
        break;
    }

    const activePeriods = Array.from(item.periodQty.values()).filter((v) => v > 0).length;
    const confScore = clamp(
      Math.round(3000 + Math.min(4000, totalPeriods * 380) + Math.min(2500, item.activeDays * 140)),
      3000,
      9500
    );

    out.push({
      sku_id: item.sku_id,
      sku_name: item.sku_name,
      category: item.category,
      branch_id: item.branch_id,
      abc_class: abcClass,
      xyz_class: xyzClass,
      abc_xyz_cell: cell,
      revenue_minor: item.revenue_minor,
      gross_profit_minor: item.gross_profit_minor,
      gross_margin_bps: marginBps,
      revenue_share_bps: shareBps,
      cumulative_share_bps: cumBps,
      qty_sold: round2(item.qty_sold),
      mean_period_qty: round2(mean),
      stddev_period_qty: round2(stddev),
      cv_x100: cvX100,
      active_periods: activePeriods,
      total_periods: totalPeriods,
      policy_guidance: guidance,
      confidence_level: confidenceFromScore(confScore),
      confidence_score_bps: confScore,
      data_used: {
        sample_size: totalPeriods,
        distinct_points: activePeriods,
        observation_days: obsDays,
        window_start: input.window_start,
        window_end: input.window_end,
        metrics_summary: `Revenue KES ${(item.revenue_minor / 100).toFixed(2)} (${(shareBps / 100).toFixed(1)}% share, cum ${(cumBps / 100).toFixed(1)}%), μ=${round2(mean)}/${useWeekly ? 'wk' : 'd'}, σ=${round2(stddev)}, CV=${(cvX100 / 100).toFixed(2)}`,
        sources: ['daily_sku_branch_summary', 'pricing_analytics_rules'],
      },
    });
  }

  return out;
}

export function computePricingCustomerAnalyticsSuite(
  input: PricingCustomerDatasetInput,
  rulesOverride?: PricingAnalyticsRuleRecord[]
): PricingCustomerAnalyticsSuite {
  const policy = rulesOverride
    ? resolvePricingAnalyticsPolicyBundle(rulesOverride, {
        branchId: input.branch_id,
        asOfDate: input.as_of_date,
      })
    : input.policy;

  const elasticities = estimatePriceElasticities(input, policy);
  const priceSuggestions = generateMarginPriceSuggestions(input, elasticities, policy);
  const promoEffectiveness = evaluatePromotionEffectiveness(input, policy);
  const bundleSuggestions = discoverBundleSuggestions(input, elasticities, policy);
  const customerProfiles = analyzeCustomerPortfolios(input, policy);
  const abcXyzMatrix = classifyAbcXyzMatrix(input, policy);

  const abcXyzCounts: Record<AbcXyzCell, number> = {
    AX: 0,
    AY: 0,
    AZ: 0,
    BX: 0,
    BY: 0,
    BZ: 0,
    CX: 0,
    CY: 0,
    CZ: 0,
  };
  for (const row of abcXyzMatrix) {
    abcXyzCounts[row.abc_xyz_cell] += 1;
  }

  const segmentCounts: Record<CustomerSegment, number> = {
    CHAMPIONS: 0,
    LOYAL: 0,
    POTENTIAL_LOYALIST: 0,
    AT_RISK: 0,
    HIBERNATING: 0,
    NEW_ONE_TIME: 0,
  };
  let totalClv = 0;
  let rebookSum = 0;
  for (const c of customerProfiles) {
    segmentCounts[c.segment] += 1;
    totalClv += c.predicted_clv_minor;
    rebookSum += c.rebooking_probability_bps;
  }

  const actionable = priceSuggestions.filter((p) => p.reason_code !== 'HOLD');

  return {
    generated_at: new Date().toISOString(),
    as_of_date: input.as_of_date,
    window_start: input.window_start,
    window_end: input.window_end,
    elasticity_estimates: elasticities,
    price_suggestions: priceSuggestions,
    promo_effectiveness: promoEffectiveness,
    bundle_suggestions: bundleSuggestions,
    customer_profiles: customerProfiles,
    abc_xyz_matrix: abcXyzMatrix,
    summary: {
      skus_with_elasticity: elasticities.filter((e) => e.elasticity !== null).length,
      skus_insufficient_variation: elasticities.filter((e) => e.elasticity === null).length,
      actionable_price_suggestions: actionable.length,
      total_projected_contribution_delta_minor: actionable.reduce(
        (s, p) => s + p.projected_contribution_delta_minor,
        0
      ),
      promo_evaluated_count: promoEffectiveness.length,
      bundle_suggestions_count: bundleSuggestions.length,
      customers_analyzed: customerProfiles.length,
      total_predicted_clv_minor: totalClv,
      at_risk_customers: segmentCounts.AT_RISK + segmentCounts.HIBERNATING,
      avg_rebooking_prob_bps:
        customerProfiles.length > 0 ? Math.round(rebookSum / customerProfiles.length) : 0,
      abc_xyz_counts: abcXyzCounts,
      segment_counts: segmentCounts,
    },
  };
}
