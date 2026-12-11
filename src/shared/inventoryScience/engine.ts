import type {
  CostLayerBatchInput,
  DailySkuDemandRow,
  GrnLeadTimeSampleInput,
  InventoryAdjustmentLossInput,
  InventoryScienceAction,
  InventoryScienceComputeResult,
  InventoryScienceDatasetPayload,
  InventorySciencePolicyBundle,
  InventorySciencePortfolioSummary,
  InventoryScienceRuleKey,
  InventoryScienceRuleRecord,
  InventoryScienceSkuMetric,
  InventoryScienceSkuRawInput,
  RiskTier,
  ScienceDraftPoLineInput,
  ScienceDraftPoPlan,
  StocktakeShrinkageSampleInput,
  SupplierQuoteOptionInput,
  SupplierReliabilityInput,
} from './types.ts';

function roundQty(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function diffIsoDays(startIso: string, endIso: string): number {
  const a = Date.parse(`${startIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${endIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export function addIsoDays(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + Math.round(deltaDays) * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Standard normal cumulative distribution function Φ(z)
 * Abramowitz & Stegun 7.1.26 approximation (max abs error < 1.5e-7).
 */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0;
  if (z < -8) return 0;
  if (z > 8) return 1;
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

/**
 * Inverse standard normal CDF Φ⁻¹(p) via Acklam's rational approximation.
 */
export function normalInvCdf(pRaw: number): number {
  const p = clamp(pRaw, 0.0005, 0.9995);
  if (p === 0.5) return 0;
  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.38357751867269e2,
    -3.066479806614716e1,
    2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996,
    3.754408661907416,
  ];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return (
    -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

const RULE_FALLBACK_METADATA: Record<
  InventoryScienceRuleKey,
  { value_int: number; unit: 'minor' | 'bps' | 'days' | 'count' }
> = {
  ORDERING_COST_MINOR: { value_int: 50000, unit: 'minor' },
  ANNUAL_CARRYING_COST_BPS: { value_int: 2400, unit: 'bps' },
  TARGET_SERVICE_LEVEL_BPS: { value_int: 9500, unit: 'bps' },
  DEAD_STOCK_DAYS: { value_int: 90, unit: 'days' },
  EXPIRY_WARNING_DAYS: { value_int: 30, unit: 'days' },
  EXCESS_COVER_DAYS: { value_int: 60, unit: 'days' },
  DEFAULT_LEAD_TIME_DAYS: { value_int: 7, unit: 'days' },
  ANALYSIS_WINDOW_DAYS: { value_int: 90, unit: 'days' },
  MIN_SAMPLE_DAYS: { value_int: 7, unit: 'count' },
};

export function resolveEffectiveScienceRule(
  rules: readonly InventoryScienceRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: InventoryScienceRuleKey;
    as_of_date: string;
  }
): { value_int: number; verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION' } {
  const matching = rules
    .filter((r) => {
      if (r.business_id !== opts.business_id) return false;
      if (r.rule_key !== opts.rule_key) return false;
      if (Number(r.active) !== 1) return false;
      if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
      if (r.effective_from > opts.as_of_date) return false;
      if (r.effective_to && r.effective_to < opts.as_of_date) return false;
      return true;
    })
    .sort((a, b) => {
      const aSpec = a.branch_id === opts.branch_id ? 1 : 0;
      const bSpec = b.branch_id === opts.branch_id ? 1 : 0;
      if (aSpec !== bSpec) return bSpec - aSpec;
      if (a.effective_from !== b.effective_from) {
        return b.effective_from.localeCompare(a.effective_from);
      }
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });

  if (matching.length > 0) {
    return {
      value_int: Math.max(0, Math.trunc(Number(matching[0].value_int || 0))),
      verification_status: matching[0].verification_status,
    };
  }
  return {
    value_int: RULE_FALLBACK_METADATA[opts.rule_key].value_int,
    verification_status: 'NEEDS_VERIFICATION',
  };
}

export function resolveInventorySciencePolicyBundle(
  rules: readonly InventoryScienceRuleRecord[],
  opts: { business_id: string; branch_id: string; as_of_date: string }
): InventorySciencePolicyBundle {
  const keys = Object.keys(RULE_FALLBACK_METADATA) as InventoryScienceRuleKey[];
  const unverified: InventoryScienceRuleKey[] = [];
  const resolved = {} as Record<InventoryScienceRuleKey, number>;

  for (const k of keys) {
    const r = resolveEffectiveScienceRule(rules, { ...opts, rule_key: k });
    resolved[k] = r.value_int;
    if (r.verification_status === 'NEEDS_VERIFICATION') {
      unverified.push(k);
    }
  }

  return {
    ordering_cost_minor: resolved.ORDERING_COST_MINOR,
    annual_carrying_cost_bps: resolved.ANNUAL_CARRYING_COST_BPS,
    target_service_level_bps: clamp(resolved.TARGET_SERVICE_LEVEL_BPS, 5000, 9990),
    dead_stock_days: Math.max(1, resolved.DEAD_STOCK_DAYS),
    expiry_warning_days: Math.max(1, resolved.EXPIRY_WARNING_DAYS),
    excess_cover_days: Math.max(1, resolved.EXCESS_COVER_DAYS),
    default_lead_time_days: Math.max(1, resolved.DEFAULT_LEAD_TIME_DAYS),
    analysis_window_days: clamp(resolved.ANALYSIS_WINDOW_DAYS, 7, 365),
    min_sample_days: clamp(resolved.MIN_SAMPLE_DAYS, 2, 90),
    unverified_rule_keys: unverified,
  };
}

function sampleStats(values: readonly number[]): { mean: number; stddev: number } {
  const n = values.length;
  if (n === 0) return { mean: 0, stddev: 0 };
  let sum = 0;
  for (const v of values) sum += v;
  const mean = sum / n;
  if (n < 2) return { mean, stddev: 0 };
  let sq = 0;
  for (const v of values) {
    const d = v - mean;
    sq += d * d;
  }
  return { mean, stddev: Math.sqrt(sq / (n - 1)) };
}

function computeDemandSeriesStats(
  rows: readonly DailySkuDemandRow[],
  sampleStartDate: string,
  sampleEndDate: string
): {
  sampleDays: number;
  demandObservations: number;
  totalQtySold: number;
  totalCogsMinor: number;
  meanDailyDemand: number;
  demandStddev: number;
  lastSaleDate: string | null;
} {
  const sampleDays = Math.max(1, diffIsoDays(sampleStartDate, sampleEndDate) + 1);
  const qtyByDate = new Map<string, number>();
  let totalQtySold = 0;
  let totalCogsMinor = 0;
  let lastSaleDate: string | null = null;
  let demandObservations = 0;

  for (const r of rows) {
    const d = String(r.business_date || '').slice(0, 10);
    if (!d || d < sampleStartDate || d > sampleEndDate) continue;
    const netQty = Math.max(0, Number(r.qty_sold || 0) - Math.max(0, Number(r.qty_returned || 0)) * 0);
    const sold = Math.max(0, Number(r.qty_sold || 0));
    qtyByDate.set(d, (qtyByDate.get(d) || 0) + sold);
    totalQtySold += sold;
    totalCogsMinor += Math.max(0, Math.round(Number(r.cogs_minor || 0)));
    if (sold > 0) {
      demandObservations += 1;
      if (!lastSaleDate || d > lastSaleDate) {
        lastSaleDate = d;
      }
    } else if (Number(r.tx_count || 0) > 0) {
      demandObservations += 1;
    }
    void netQty;
  }

  // Zero-fill across every calendar day in [sampleStartDate, sampleEndDate]
  const meanDailyDemand = totalQtySold / sampleDays;
  if (sampleDays < 2) {
    return {
      sampleDays,
      demandObservations,
      totalQtySold: roundQty(totalQtySold),
      totalCogsMinor,
      meanDailyDemand: roundQty(meanDailyDemand),
      demandStddev: 0,
      lastSaleDate,
    };
  }

  let sqDiffSum = 0;
  let activeDaysCount = 0;
  for (const dayQty of qtyByDate.values()) {
    activeDaysCount += 1;
    const d = dayQty - meanDailyDemand;
    sqDiffSum += d * d;
  }
  const zeroDaysCount = Math.max(0, sampleDays - activeDaysCount);
  sqDiffSum += zeroDaysCount * (meanDailyDemand * meanDailyDemand);
  const demandStddev = Math.sqrt(sqDiffSum / (sampleDays - 1));

  return {
    sampleDays,
    demandObservations,
    totalQtySold: roundQty(totalQtySold),
    totalCogsMinor,
    meanDailyDemand: roundQty(meanDailyDemand),
    demandStddev: roundQty(demandStddev),
    lastSaleDate,
  };
}

function selectPreferredSupplier(opts: {
  sku: InventoryScienceSkuRawInput;
  quotes: readonly SupplierQuoteOptionInput[];
  scoresBySupplierId: ReadonlyMap<string, SupplierReliabilityInput>;
  leadTimeSamples: readonly GrnLeadTimeSampleInput[];
}): {
  supplier_id: string | null;
  supplier_name: string | null;
  unit_cost_minor: number;
  quote_lead_time_days: number | null;
} {
  const { sku, quotes, scoresBySupplierId, leadTimeSamples } = opts;
  if (sku.preferred_supplier_id) {
    const matchingQuotes = quotes
      .filter((q) => q.supplier_id === sku.preferred_supplier_id)
      .sort((a, b) => b.effective_date.localeCompare(a.effective_date));
    const latestQuote = matchingQuotes[0];
    const score = scoresBySupplierId.get(sku.preferred_supplier_id);
    return {
      supplier_id: sku.preferred_supplier_id,
      supplier_name:
        sku.preferred_supplier_name ||
        latestQuote?.supplier_name ||
        score?.supplier_name ||
        sku.preferred_supplier_id,
      unit_cost_minor:
        latestQuote && latestQuote.unit_cost_minor > 0
          ? latestQuote.unit_cost_minor
          : sku.unit_cost_minor,
      quote_lead_time_days: latestQuote?.lead_time_days ?? null,
    };
  }

  if (quotes.length > 0) {
    // Pick best composite reliability or lowest cost from latest quotes per supplier
    const latestBySup = new Map<string, SupplierQuoteOptionInput>();
    for (const q of [...quotes].sort((a, b) => b.effective_date.localeCompare(a.effective_date))) {
      if (!latestBySup.has(q.supplier_id)) {
        latestBySup.set(q.supplier_id, q);
      }
    }
    const candidates = [...latestBySup.values()].sort((a, b) => {
      if (a.unit_cost_minor !== b.unit_cost_minor) {
        return a.unit_cost_minor - b.unit_cost_minor;
      }
      const sa = scoresBySupplierId.get(a.supplier_id)?.composite_score_bps ?? 0;
      const sb = scoresBySupplierId.get(b.supplier_id)?.composite_score_bps ?? 0;
      return sb - sa;
    });
    const best = candidates[0];
    return {
      supplier_id: best.supplier_id,
      supplier_name: best.supplier_name,
      unit_cost_minor: best.unit_cost_minor > 0 ? best.unit_cost_minor : sku.unit_cost_minor,
      quote_lead_time_days: best.lead_time_days ?? null,
    };
  }

  if (leadTimeSamples.length > 0) {
    const latest = [...leadTimeSamples].sort((a, b) =>
      b.received_date.localeCompare(a.received_date)
    )[0];
    return {
      supplier_id: latest.supplier_id,
      supplier_name: latest.supplier_name,
      unit_cost_minor: sku.unit_cost_minor,
      quote_lead_time_days: null,
    };
  }

  return {
    supplier_id: null,
    supplier_name: null,
    unit_cost_minor: sku.unit_cost_minor,
    quote_lead_time_days: null,
  };
}

function evaluateExpiryRisk(opts: {
  layers: readonly CostLayerBatchInput[];
  asOfDate: string;
  meanDailyDemand: number;
  expiryWarningDays: number;
}): {
  tier: RiskTier;
  atRiskQty: number;
  atRiskValueMinor: number;
  earliestExpiryDate: string | null;
} {
  let earliestExpiryDate: string | null = null;
  let atRiskQty = 0;
  let atRiskValueMinor = 0;
  let maxTierRank = 0;

  const rankTier = (t: RiskTier): number =>
    t === 'CRITICAL' ? 4 : t === 'HIGH' ? 3 : t === 'MEDIUM' ? 2 : t === 'LOW' ? 1 : 0;

  const sortedExpiring = opts.layers
    .filter((l) => l.expiry_date && Number(l.remaining_qty || 0) > 0)
    .sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date)));

  let cumulativeDemandHorizonUsed = 0;
  for (const layer of sortedExpiring) {
    const expDate = String(layer.expiry_date).slice(0, 10);
    if (!earliestExpiryDate || expDate < earliestExpiryDate) {
      earliestExpiryDate = expDate;
    }
    const daysLeft = diffIsoDays(opts.asOfDate, expDate);
    const remQty = Math.max(0, Number(layer.remaining_qty || 0));
    const unitVal =
      remQty > 0 ? Math.max(0, Math.round(Number(layer.remaining_value_minor || 0) / remQty)) : 0;

    if (daysLeft <= 0) {
      atRiskQty += remQty;
      atRiskValueMinor += Math.max(0, Math.round(Number(layer.remaining_value_minor || 0)));
      maxTierRank = Math.max(maxTierRank, rankTier('CRITICAL'));
      continue;
    }

    const expectedSalesBeforeExpiry = Math.max(
      0,
      opts.meanDailyDemand * daysLeft - cumulativeDemandHorizonUsed
    );
    const projectedUnsold = Math.max(0, remQty - expectedSalesBeforeExpiry);
    cumulativeDemandHorizonUsed += Math.min(remQty, expectedSalesBeforeExpiry);

    if (daysLeft <= opts.expiryWarningDays) {
      if (projectedUnsold > 0) {
        atRiskQty += projectedUnsold;
        atRiskValueMinor += Math.round(projectedUnsold * unitVal);
        const tier: RiskTier =
          daysLeft <= 7 || projectedUnsold / remQty >= 0.5 ? 'CRITICAL' : 'HIGH';
        maxTierRank = Math.max(maxTierRank, rankTier(tier));
      } else {
        maxTierRank = Math.max(maxTierRank, rankTier('MEDIUM'));
      }
    } else if (daysLeft <= opts.expiryWarningDays * 2 && projectedUnsold > 0) {
      atRiskQty += projectedUnsold;
      atRiskValueMinor += Math.round(projectedUnsold * unitVal);
      maxTierRank = Math.max(maxTierRank, rankTier('LOW'));
    }
  }

  const tier: RiskTier =
    maxTierRank === 4
      ? 'CRITICAL'
      : maxTierRank === 3
        ? 'HIGH'
        : maxTierRank === 2
          ? 'MEDIUM'
          : maxTierRank === 1
            ? 'LOW'
            : 'NONE';

  return {
    tier,
    atRiskQty: roundQty(atRiskQty),
    atRiskValueMinor,
    earliestExpiryDate,
  };
}

function evaluateDeadStockRisk(opts: {
  qtyOnHand: number;
  stockValueMinor: number;
  daysSinceLastSale: number | null;
  dio: number | null;
  deadStockDays: number;
  demandObservations: number;
  hasSufficientDemandData: boolean;
}): { tier: RiskTier; riskBps: number; deadStockValueMinor: number } {
  if (opts.qtyOnHand <= 0 || opts.stockValueMinor <= 0) {
    return { tier: 'NONE', riskBps: 0, deadStockValueMinor: 0 };
  }

  const daysNoSale =
    opts.daysSinceLastSale ?? (opts.demandObservations === 0 ? opts.deadStockDays : 0);
  const dio = opts.hasSufficientDemandData ? opts.dio : null;

  if (daysNoSale >= opts.deadStockDays || (dio !== null && dio >= opts.deadStockDays * 2)) {
    return {
      tier: 'CRITICAL',
      riskBps: 9000,
      deadStockValueMinor: opts.stockValueMinor,
    };
  }
  if (
    daysNoSale >= Math.round(opts.deadStockDays * 0.75) ||
    (dio !== null && dio >= Math.round(opts.deadStockDays * 1.5))
  ) {
    return {
      tier: 'HIGH',
      riskBps: 7000,
      deadStockValueMinor: opts.stockValueMinor,
    };
  }
  if (
    daysNoSale >= Math.round(opts.deadStockDays * 0.5) ||
    (dio !== null && dio >= opts.deadStockDays)
  ) {
    return {
      tier: 'MEDIUM',
      riskBps: 4500,
      deadStockValueMinor: Math.round(opts.stockValueMinor * 0.5),
    };
  }
  if (dio !== null && dio >= Math.round(opts.deadStockDays * 0.7)) {
    return {
      tier: 'LOW',
      riskBps: 2000,
      deadStockValueMinor: 0,
    };
  }
  return { tier: 'NONE', riskBps: 500, deadStockValueMinor: 0 };
}

export function computeInventoryScience(
  payload: InventoryScienceDatasetPayload
): InventoryScienceComputeResult {
  const { policy, as_of_date: asOfDate, sample_start_date: sampleStart, sample_end_date: sampleEnd } =
    payload;

  const demandBySku = new Map<string, DailySkuDemandRow[]>();
  for (const row of payload.daily_demand) {
    const arr = demandBySku.get(row.sku_id) || [];
    arr.push(row);
    demandBySku.set(row.sku_id, arr);
  }

  const layersBySku = new Map<string, CostLayerBatchInput[]>();
  for (const l of payload.cost_layers) {
    const arr = layersBySku.get(l.sku_id) || [];
    arr.push(l);
    layersBySku.set(l.sku_id, arr);
  }

  const ltBySku = new Map<string, GrnLeadTimeSampleInput[]>();
  const ltBySupplier = new Map<string, GrnLeadTimeSampleInput[]>();
  for (const lt of payload.lead_time_samples) {
    const sArr = ltBySku.get(lt.sku_id) || [];
    sArr.push(lt);
    ltBySku.set(lt.sku_id, sArr);

    const supArr = ltBySupplier.get(lt.supplier_id) || [];
    supArr.push(lt);
    ltBySupplier.set(lt.supplier_id, supArr);
  }

  const stocktakeBySku = new Map<string, StocktakeShrinkageSampleInput[]>();
  for (const st of payload.stocktake_samples) {
    const arr = stocktakeBySku.get(st.sku_id) || [];
    arr.push(st);
    stocktakeBySku.set(st.sku_id, arr);
  }

  const adjLossBySku = new Map<string, InventoryAdjustmentLossInput[]>();
  for (const adj of payload.adjustment_losses) {
    const arr = adjLossBySku.get(adj.sku_id) || [];
    arr.push(adj);
    adjLossBySku.set(adj.sku_id, arr);
  }

  const quotesBySku = new Map<string, SupplierQuoteOptionInput[]>();
  for (const q of payload.supplier_quotes) {
    const arr = quotesBySku.get(q.sku_id) || [];
    arr.push(q);
    quotesBySku.set(q.sku_id, arr);
  }

  const scoresBySupplierId = new Map<string, SupplierReliabilityInput>(
    payload.supplier_scores.map((s) => [s.supplier_id, s])
  );

  const openPoArrivalsBySku = new Map(
    payload.open_po_arrivals.map((o) => [o.sku_id, o])
  );

  const zService = normalInvCdf(policy.target_service_level_bps / 10000);
  const metrics: InventoryScienceSkuMetric[] = [];

  for (const sku of payload.skus) {
    const demandStats = computeDemandSeriesStats(
      demandBySku.get(sku.sku_id) || [],
      sampleStart,
      sampleEnd
    );
    const layers = layersBySku.get(sku.sku_id) || [];
    const skuQuotes = quotesBySku.get(sku.sku_id) || [];
    const skuLtSamples = ltBySku.get(sku.sku_id) || [];

    const chosenSup = selectPreferredSupplier({
      sku,
      quotes: skuQuotes,
      scoresBySupplierId,
      leadTimeSamples: skuLtSamples,
    });

    const supScore = chosenSup.supplier_id
      ? scoresBySupplierId.get(chosenSup.supplier_id) || null
      : null;

    // Lead-time observations: prefer SKU-specific GRN->PO durations, else supplier-level durations
    const effectiveLtRecords =
      skuLtSamples.length > 0
        ? skuLtSamples
        : chosenSup.supplier_id
          ? ltBySupplier.get(chosenSup.supplier_id) || []
          : [];

    const observedLtDays = effectiveLtRecords
      .map((rec) => {
        const startD = rec.issued_at ? rec.issued_at.slice(0, 10) : rec.po_date.slice(0, 10);
        const days = diffIsoDays(startD, rec.received_date.slice(0, 10));
        return Number.isFinite(days) && days >= 0 ? Math.max(0.5, days) : null;
      })
      .filter((d): d is number => d !== null);

    const leadTimeObservations = observedLtDays.length;
    const fallbackLeadTime =
      sku.rule_lead_time_days && sku.rule_lead_time_days > 0
        ? sku.rule_lead_time_days
        : chosenSup.quote_lead_time_days && chosenSup.quote_lead_time_days > 0
          ? chosenSup.quote_lead_time_days
          : policy.default_lead_time_days;

    const ltStats =
      leadTimeObservations > 0
        ? sampleStats(observedLtDays)
        : { mean: fallbackLeadTime, stddev: 0 };

    const meanLeadTimeDays = roundQty(Math.max(0.5, ltStats.mean));
    const leadTimeStddevDays = roundQty(Math.max(0, ltStats.stddev));

    // Stock value & unit cost (in minor units)
    const layerQtySum = layers.reduce((s, l) => s + Math.max(0, Number(l.remaining_qty || 0)), 0);
    const layerValSum = layers.reduce(
      (s, l) => s + Math.max(0, Math.round(Number(l.remaining_value_minor || 0))),
      0
    );
    const qtyOnHand = roundQty(Math.max(0, Number(sku.qty_on_hand || 0)));
    const availableQty = roundQty(
      Math.max(0, qtyOnHand - Math.max(0, Number(sku.reserved_qty || 0)))
    );
    const openPoArrival = openPoArrivalsBySku.get(sku.sku_id);
    const openPoQty = roundQty(
      Math.max(0, Number(sku.open_po_qty ?? openPoArrival?.open_qty ?? 0))
    );

    const unitCostMinor = Math.max(
      0,
      Math.round(
        chosenSup.unit_cost_minor > 0
          ? chosenSup.unit_cost_minor
          : sku.unit_cost_minor > 0
            ? sku.unit_cost_minor
            : layerQtySum > 0
              ? layerValSum / layerQtySum
              : 0
      )
    );

    const stockValueMinor =
      layers.length > 0 && Math.abs(layerQtySum - qtyOnHand) < 0.01
        ? layerValSum
        : Math.round(qtyOnHand * unitCostMinor);

    // 1. EOQ = sqrt(2 * D_annual * K / h)
    const annualDemand = demandStats.meanDailyDemand * 365;
    const annualHoldingPerUnitMinor = (unitCostMinor * policy.annual_carrying_cost_bps) / 10000;
    let eoq = 0;
    if (annualDemand > 0 && policy.ordering_cost_minor > 0 && annualHoldingPerUnitMinor > 0) {
      eoq = Math.max(
        1,
        Math.round(Math.sqrt((2 * annualDemand * policy.ordering_cost_minor) / annualHoldingPerUnitMinor))
      );
    } else if (sku.rule_reorder_qty && sku.rule_reorder_qty > 0) {
      eoq = roundQty(sku.rule_reorder_qty);
    }

    // 2. Safety Stock from demand variability + lead-time variability
    // σ_DL = sqrt( L_bar * σ_d^2 + d_bar^2 * σ_L^2 )
    const leadTimeDemandMean = demandStats.meanDailyDemand * meanLeadTimeDays;
    const leadTimeDemandVariance =
      meanLeadTimeDays * (demandStats.demandStddev * demandStats.demandStddev) +
      demandStats.meanDailyDemand *
        demandStats.meanDailyDemand *
        (leadTimeStddevDays * leadTimeStddevDays);
    const leadTimeDemandStddev = Math.sqrt(Math.max(0, leadTimeDemandVariance));

    const safetyStock = roundQty(zService * leadTimeDemandStddev);

    // 3. Reorder Point (ROP) = μ_DL + SS
    const reorderPoint = roundQty(leadTimeDemandMean + safetyStock);

    // Data sufficiency guard: NEVER fabricate stockout/excess probabilities without observed data
    const hasSufficientDemandData =
      demandStats.sampleDays >= policy.min_sample_days &&
      demandStats.demandObservations >= 2 &&
      demandStats.totalQtySold > 0;

    let stockoutProbBps: number | null = null;
    let excessProbBps: number | null = null;
    let stockoutMessage: string | null = null;
    let excessMessage: string | null = null;

    if (hasSufficientDemandData) {
      // 4. Stockout probability before the next replenishment arrives
      let arrivalDays = meanLeadTimeDays;
      let arrivalLtStddev = leadTimeStddevDays;
      const expectedDate = sku.next_open_po_delivery_date || openPoArrival?.expected_delivery_date;
      if (openPoQty > 0 && expectedDate) {
        const daysToPo = diffIsoDays(asOfDate, expectedDate);
        if (daysToPo >= 0) {
          arrivalDays = Math.max(1, daysToPo);
          arrivalLtStddev = leadTimeStddevDays * 0.5;
        }
      }

      const arrivalDemandMean = demandStats.meanDailyDemand * arrivalDays;
      const arrivalDemandStddev = Math.sqrt(
        Math.max(
          0,
          arrivalDays * (demandStats.demandStddev * demandStats.demandStddev) +
            demandStats.meanDailyDemand *
              demandStats.meanDailyDemand *
              (arrivalLtStddev * arrivalLtStddev)
        )
      );

      let pStockout = 0;
      if (availableQty <= 0) {
        pStockout = 1;
      } else if (arrivalDemandStddev > 0.0001) {
        const zStockout = (availableQty - arrivalDemandMean) / arrivalDemandStddev;
        pStockout = 1 - normalCdf(zStockout);
      } else {
        pStockout = availableQty < arrivalDemandMean ? 1 : 0;
      }
      stockoutProbBps = Math.round(clamp(pStockout, 0, 1) * 10000);

      const pctInt = Math.round(stockoutProbBps / 100);
      const ltNote =
        leadTimeObservations > 0
          ? `, ${leadTimeObservations} GRN lead-time sample${leadTimeObservations === 1 ? '' : 's'}`
          : '';
      stockoutMessage = `Estimated ${pctInt}% chance of running out before the next order arrives (n=${demandStats.sampleDays} days, ${sampleStart} to ${sampleEnd}${ltNote}).`;

      // 5. Excess inventory probability over EXCESS_COVER_DAYS window
      const projectedQty = availableQty + openPoQty;
      const coverMean = demandStats.meanDailyDemand * policy.excess_cover_days;
      const coverStddev = Math.sqrt(policy.excess_cover_days) * demandStats.demandStddev;
      let pExcess = 0;
      if (projectedQty <= 0) {
        pExcess = 0;
      } else if (coverStddev > 0.0001) {
        const zExcess = (projectedQty - coverMean) / coverStddev;
        pExcess = normalCdf(zExcess);
      } else {
        pExcess = projectedQty > coverMean ? 1 : 0;
      }
      excessProbBps = Math.round(clamp(pExcess, 0, 1) * 10000);
      const excessPctInt = Math.round(excessProbBps / 100);
      excessMessage = `Estimated ${excessPctInt}% chance of holding excess stock beyond ${policy.excess_cover_days}-day cover (n=${demandStats.sampleDays} days, ${sampleStart} to ${sampleEnd}).`;
    }

    // 6. Inventory Turnover & 7. Days Inventory Outstanding (DIO)
    const effectivePeriodCogsMinor =
      demandStats.totalCogsMinor > 0
        ? demandStats.totalCogsMinor
        : Math.round(demandStats.totalQtySold * unitCostMinor);
    const annualizedCogsMinor =
      demandStats.sampleDays > 0 ? (effectivePeriodCogsMinor / demandStats.sampleDays) * 365 : 0;

    let inventoryTurnover: number | null = null;
    let daysInventoryOutstanding: number | null = null;
    if (stockValueMinor > 0 && annualizedCogsMinor > 0) {
      inventoryTurnover = Math.round((annualizedCogsMinor / stockValueMinor) * 100) / 100;
      if (inventoryTurnover > 0) {
        daysInventoryOutstanding = Math.round((365 / inventoryTurnover) * 10) / 10;
      }
    }

    // 8. Carrying Cost (integer minor units)
    const carryingCostAnnualMinor = Math.round(
      (stockValueMinor * policy.annual_carrying_cost_bps) / 10000
    );
    const carryingCostPeriodMinor = Math.round(
      (carryingCostAnnualMinor * demandStats.sampleDays) / 365
    );

    // 9. Dead-stock & Obsolescence Risk
    const oldestLayerReceipt =
      layers.length > 0
        ? [...layers].sort((a, b) => a.receipt_date.localeCompare(b.receipt_date))[0].receipt_date
        : null;
    const referenceIdleDate = demandStats.lastSaleDate || oldestLayerReceipt;
    const daysSinceLastSale = referenceIdleDate
      ? Math.max(0, diffIsoDays(referenceIdleDate, asOfDate))
      : null;

    const deadStock = evaluateDeadStockRisk({
      qtyOnHand,
      stockValueMinor,
      daysSinceLastSale,
      dio: daysInventoryOutstanding,
      deadStockDays: policy.dead_stock_days,
      demandObservations: demandStats.demandObservations,
      hasSufficientDemandData,
    });

    // 10. Expiry Risk
    const expiry = evaluateExpiryRisk({
      layers,
      asOfDate,
      meanDailyDemand: demandStats.meanDailyDemand,
      expiryWarningDays: policy.expiry_warning_days,
    });

    // 11. Shrinkage Rate (from stocktake negative variances + negative inventory adjustments)
    const stSamples = stocktakeBySku.get(sku.sku_id) || [];
    const adjLosses = adjLossBySku.get(sku.sku_id) || [];
    const shrinkageObservations = stSamples.length + adjLosses.length;

    let shrinkageQty = 0;
    let shrinkageLossMinor = 0;
    let accountedQtyBasis = 0;

    for (const st of stSamples) {
      accountedQtyBasis += Math.max(0, Number(st.system_qty || 0));
      if (Number(st.variance_qty || 0) < 0) {
        shrinkageQty += Math.abs(Number(st.variance_qty || 0));
        shrinkageLossMinor += Math.abs(Math.round(Number(st.variance_minor || 0)));
      }
    }
    for (const adj of adjLosses) {
      if (Number(adj.qty_delta || 0) < 0) {
        shrinkageQty += Math.abs(Number(adj.qty_delta || 0));
        shrinkageLossMinor += Math.abs(Math.round(Number(adj.total_cost_minor || 0)));
      }
    }

    let shrinkageRateBps: number | null = null;
    if (shrinkageObservations > 0) {
      const denom = Math.max(accountedQtyBasis, qtyOnHand + shrinkageQty + demandStats.totalQtySold);
      shrinkageRateBps =
        denom > 0 ? Math.min(10000, Math.round((shrinkageQty / denom) * 10000)) : 0;
    }

    // 12. Supplier Reliability
    const supplierReliabilityBps = supScore ? supScore.composite_score_bps : null;
    const supplierOnTimeBps = supScore ? supScore.delivery_score_bps : null;
    const supplierAccuracyBps = supScore ? supScore.accuracy_score_bps : null;

    // Recommendation & Suggested Order Qty
    const projectedPosition = availableQty + openPoQty;
    let suggestedOrderQty = 0;
    if (hasSufficientDemandData && projectedPosition <= reorderPoint) {
      const targetLevel = Math.max(reorderPoint + eoq, safetyStock + leadTimeDemandMean * 2);
      suggestedOrderQty = Math.max(1, Math.ceil(targetLevel - projectedPosition));
      if (sku.rule_max_qty && sku.rule_max_qty > 0) {
        const cap = Math.max(0, Math.floor(sku.rule_max_qty - projectedPosition));
        suggestedOrderQty = Math.min(suggestedOrderQty, cap);
      }
    }

    let recommendationAction: InventoryScienceAction = 'HOLD';
    if (!hasSufficientDemandData) {
      if (expiry.tier === 'CRITICAL' || expiry.tier === 'HIGH') {
        recommendationAction = 'EXPIRY_DISPOSAL_RISK';
      } else if (deadStock.tier === 'CRITICAL' || deadStock.tier === 'HIGH') {
        recommendationAction = 'CLEARANCE_DISCOUNT';
      } else {
        recommendationAction = 'INSUFFICIENT_DATA';
      }
    } else if (expiry.tier === 'CRITICAL' || expiry.tier === 'HIGH') {
      recommendationAction = 'EXPIRY_DISPOSAL_RISK';
    } else if ((stockoutProbBps ?? 0) >= 7500 && openPoQty > 0 && availableQty <= safetyStock) {
      recommendationAction = 'EXPEDITE';
    } else if (suggestedOrderQty > 0 || (stockoutProbBps ?? 0) >= 5000) {
      recommendationAction = 'REORDER';
      if (suggestedOrderQty <= 0 && eoq > 0) {
        suggestedOrderQty = Math.max(1, Math.round(eoq));
      }
    } else if (shrinkageRateBps !== null && shrinkageRateBps >= 500) {
      recommendationAction = 'INVESTIGATE_SHRINKAGE';
    } else if (
      deadStock.tier === 'CRITICAL' ||
      deadStock.tier === 'HIGH' ||
      (excessProbBps ?? 0) >= 8500
    ) {
      recommendationAction = 'CLEARANCE_DISCOUNT';
    }

    metrics.push({
      business_id: payload.business_id,
      branch_id: payload.branch_id,
      warehouse_id: payload.warehouse_id,
      sku_id: sku.sku_id,
      sku_name: sku.sku_name,
      category: sku.category || 'General',
      as_of_date: asOfDate,
      sample_start_date: sampleStart,
      sample_end_date: sampleEnd,
      sample_days: demandStats.sampleDays,
      demand_observations: demandStats.demandObservations,
      lead_time_observations: leadTimeObservations,
      shrinkage_observations: shrinkageObservations,
      qty_on_hand: qtyOnHand,
      available_qty: availableQty,
      open_po_qty: openPoQty,
      unit_cost_minor: unitCostMinor,
      stock_value_minor: stockValueMinor,
      mean_daily_demand: demandStats.meanDailyDemand,
      demand_stddev: demandStats.demandStddev,
      mean_lead_time_days: meanLeadTimeDays,
      lead_time_stddev_days: leadTimeStddevDays,
      eoq,
      safety_stock: safetyStock,
      reorder_point: reorderPoint,
      stockout_prob_bps: stockoutProbBps,
      excess_prob_bps: excessProbBps,
      inventory_turnover: inventoryTurnover,
      days_inventory_outstanding: daysInventoryOutstanding,
      carrying_cost_annual_minor: carryingCostAnnualMinor,
      carrying_cost_period_minor: carryingCostPeriodMinor,
      dead_stock_risk_tier: deadStock.tier,
      dead_stock_risk_bps: deadStock.riskBps,
      dead_stock_value_minor: deadStock.deadStockValueMinor,
      days_since_last_sale: daysSinceLastSale,
      expiry_risk_tier: expiry.tier,
      expiry_at_risk_qty: expiry.atRiskQty,
      expiry_at_risk_value_minor: expiry.atRiskValueMinor,
      earliest_expiry_date: expiry.earliestExpiryDate,
      shrinkage_rate_bps: shrinkageRateBps,
      shrinkage_qty: roundQty(shrinkageQty),
      shrinkage_loss_minor: shrinkageLossMinor,
      supplier_id: chosenSup.supplier_id,
      supplier_name: chosenSup.supplier_name,
      supplier_reliability_bps: supplierReliabilityBps,
      supplier_on_time_bps: supplierOnTimeBps,
      supplier_accuracy_bps: supplierAccuracyBps,
      stockout_message: stockoutMessage,
      excess_message: excessMessage,
      recommendation_action: recommendationAction,
      suggested_order_qty: roundQty(suggestedOrderQty),
      tax_ty_cd: sku.tax_ty_cd || 'B',
    });
  }

  // Sort urgent stockout risks first
  metrics.sort((a, b) => {
    const pa = a.stockout_prob_bps ?? -1;
    const pb = b.stockout_prob_bps ?? -1;
    if (pb !== pa) return pb - pa;
    return b.stock_value_minor - a.stock_value_minor;
  });

  const summary = summarizeInventorySciencePortfolio(metrics);
  return { metrics, summary };
}

export function summarizeInventorySciencePortfolio(
  metrics: readonly InventoryScienceSkuMetric[]
): InventorySciencePortfolioSummary {
  let totalStockValueMinor = 0;
  let totalCarryingMinor = 0;
  let totalDeadMinor = 0;
  let totalExpiryMinor = 0;
  let totalShrinkMinor = 0;
  let highStockout = 0;
  let highExcess = 0;
  let reorderCount = 0;
  let insufficientCount = 0;

  let turnoverSum = 0;
  let turnoverN = 0;
  let dioSum = 0;
  let dioN = 0;
  let relSum = 0;
  let relN = 0;

  for (const m of metrics) {
    totalStockValueMinor += m.stock_value_minor;
    totalCarryingMinor += m.carrying_cost_annual_minor;
    totalDeadMinor += m.dead_stock_value_minor;
    totalExpiryMinor += m.expiry_at_risk_value_minor;
    totalShrinkMinor += m.shrinkage_loss_minor;
    if ((m.stockout_prob_bps ?? 0) >= 7000) highStockout += 1;
    if ((m.excess_prob_bps ?? 0) >= 7000) highExcess += 1;
    if (m.suggested_order_qty > 0 && m.recommendation_action === 'REORDER') reorderCount += 1;
    if (m.stockout_prob_bps === null) insufficientCount += 1;
    if (m.inventory_turnover !== null && m.inventory_turnover > 0) {
      turnoverSum += m.inventory_turnover;
      turnoverN += 1;
    }
    if (m.days_inventory_outstanding !== null && m.days_inventory_outstanding > 0) {
      dioSum += m.days_inventory_outstanding;
      dioN += 1;
    }
    if (m.supplier_reliability_bps !== null) {
      relSum += m.supplier_reliability_bps;
      relN += 1;
    }
  }

  return {
    sku_count: metrics.length,
    total_stock_value_minor: totalStockValueMinor,
    total_carrying_cost_annual_minor: totalCarryingMinor,
    total_dead_stock_value_minor: totalDeadMinor,
    total_expiry_at_risk_value_minor: totalExpiryMinor,
    total_shrinkage_loss_minor: totalShrinkMinor,
    high_stockout_risk_count: highStockout,
    high_excess_risk_count: highExcess,
    reorder_candidate_count: reorderCount,
    insufficient_data_count: insufficientCount,
    avg_inventory_turnover: turnoverN > 0 ? Math.round((turnoverSum / turnoverN) * 100) / 100 : null,
    avg_dio: dioN > 0 ? Math.round((dioSum / dioN) * 10) / 10 : null,
    avg_supplier_reliability_bps: relN > 0 ? Math.round(relSum / relN) : null,
  };
}

/**
 * Feeds Inventory Science recommendations into Prompt 27 Draft PO plans.
 * Recommendations stay strictly separate from purchasing authority:
 * generated plans carry source_mode='REORDER_DRAFT', initial_status='DRAFT', requires_human_approval=true.
 */
export function buildScienceDraftPoPlans(opts: {
  metrics: readonly InventoryScienceSkuMetric[];
  branch_id: string;
  warehouse_id: string;
  as_of_date: string;
  max_lines?: number;
  selected_sku_ids?: readonly string[];
}): ScienceDraftPoPlan[] {
  const selectedSet =
    opts.selected_sku_ids && opts.selected_sku_ids.length > 0
      ? new Set(opts.selected_sku_ids)
      : null;

  const eligible = opts.metrics.filter((m) => {
    if (selectedSet && !selectedSet.has(m.sku_id)) return false;
    if (!m.supplier_id) return false;
    if (m.suggested_order_qty <= 0) return false;
    if (
      !selectedSet &&
      m.recommendation_action !== 'REORDER' &&
      m.recommendation_action !== 'EXPEDITE'
    ) {
      return false;
    }
    return true;
  });

  const maxLines = Math.max(1, Math.min(100, Math.trunc(opts.max_lines ?? 50)));
  const capped = eligible.slice(0, maxLines);
  const grouped = new Map<string, ScienceDraftPoLineInput[]>();

  for (const m of capped) {
    const supId = m.supplier_id!;
    const arr = grouped.get(supId) || [];
    arr.push({
      sku_id: m.sku_id,
      item_name: m.sku_name,
      suggested_order_qty: roundQty(m.suggested_order_qty),
      unit_cost_minor: Math.max(0, Math.round(m.unit_cost_minor)),
      supplier_id: supId,
      supplier_name: m.supplier_name || supId,
      lead_time_days: Math.max(1, Math.round(m.mean_lead_time_days)),
      tax_ty_cd: m.tax_ty_cd || 'B',
      stockout_prob_bps: m.stockout_prob_bps,
      eoq: m.eoq,
      reorder_point: m.reorder_point,
      safety_stock: m.safety_stock,
      stockout_message: m.stockout_message,
      sample_days: m.sample_days,
      sample_start_date: m.sample_start_date,
      sample_end_date: m.sample_end_date,
    });
    grouped.set(supId, arr);
  }

  const plans: ScienceDraftPoPlan[] = [];
  for (const lines of grouped.values()) {
    const first = lines[0];
    const maxLead = lines.reduce((acc, l) => Math.max(acc, l.lead_time_days), 1);
    const estSubtotal = lines.reduce(
      (sum, l) => sum + Math.round(l.suggested_order_qty * l.unit_cost_minor),
      0
    );
    const highestProb = lines.reduce<number | null>(
      (maxP, l) =>
        l.stockout_prob_bps !== null && (maxP === null || l.stockout_prob_bps > maxP)
          ? l.stockout_prob_bps
          : maxP,
      null
    );
    const probText =
      highestProb !== null ? `peak stockout risk ${Math.round(highestProb / 100)}%` : 'EOQ/ROP trigger';
    plans.push({
      supplier_id: first.supplier_id,
      supplier_name: first.supplier_name,
      branch_id: opts.branch_id,
      warehouse_id: opts.warehouse_id,
      source_mode: 'REORDER_DRAFT',
      initial_status: 'DRAFT',
      requires_human_approval: true,
      expected_delivery_date: addIsoDays(opts.as_of_date, maxLead),
      estimated_subtotal_minor: estSubtotal,
      rationale_summary: `Inventory Science suggestion (${lines.length} SKU${lines.length === 1 ? '' : 's'}, ${probText}, sample ${first.sample_start_date}..${first.sample_end_date}); DRAFT requires human approval.`,
      lines,
    });
  }

  return plans;
}
