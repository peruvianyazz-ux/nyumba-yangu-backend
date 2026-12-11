import type {
  AnalyticsAggregateEventInput,
  AnalyticsScope,
  AnalyticsSummaryMetrics,
  CashDelta,
  CashTrendResult,
  CategoryDelta,
  DailyCashSummaryRow,
  DailyCategorySummaryRow,
  DailySkuBranchSummaryRow,
  ForecastEntityType,
  ForecastGranularity,
  ForecastRecord,
  ForecastRiskRow,
  ModelRegistryStatus,
  SkuAbcRankingRow,
  SkuBranchDelta,
  SkuStockSnapshot,
} from './types.ts';

export class AnalyticsDomainError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AnalyticsDomainError';
    this.status = status;
    this.code = code;
  }
}

export const ANALYTICS_SCOPES: readonly AnalyticsScope[] = [
  'analytics:read',
  'analytics:ingest',
];

export const VALID_FORECAST_ENTITY_TYPES: readonly ForecastEntityType[] = [
  'sku',
  'category',
  'branch',
  'cash_branch',
  'business',
];

export const VALID_FORECAST_GRANULARITIES: readonly ForecastGranularity[] = [
  'day',
  'week',
  'month',
];

export const VALID_MODEL_STATUSES: readonly ModelRegistryStatus[] = [
  'SHADOW',
  'ACTIVE',
  'DEPRECATED',
];

function intMinor(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(Math.round(n));
}

function cleanQty(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10000) / 10000;
}

function cleanDate(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim().slice(0, 10) : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return new Date().toISOString().slice(0, 10);
}

function cleanStr(raw: unknown, fallback: string, maxLen = 96): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : fallback;
}

export function buildAggregateDeltas(event: AnalyticsAggregateEventInput): {
  skuDeltas: SkuBranchDelta[];
  categoryDeltas: CategoryDelta[];
  cashDelta: CashDelta | null;
} {
  const businessId = cleanStr(event.business_id, '', 96);
  if (!businessId) {
    throw new AnalyticsDomainError(400, 'MISSING_BUSINESS_ID', 'business_id is required.');
  }
  const branchId = cleanStr(event.branch_id, 'main', 48);
  const businessDate = cleanDate(event.business_date);
  const txCount = Math.max(0, Math.trunc(Number(event.tx_count_delta ?? 1)));

  const skuMap = new Map<string, SkuBranchDelta>();
  const catMap = new Map<string, CategoryDelta>();
  const touchedCatThisTx = new Set<string>();

  const lines = Array.isArray(event.lines) ? event.lines : [];
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const skuId = cleanStr(ln.sku_id, '', 64);
    if (!skuId) continue;
    const skuName = cleanStr(ln.sku_name, skuId, 140);
    const category = cleanStr(ln.category, 'General', 80);

    const qtySold = cleanQty(ln.qty);
    const qtyReturned = cleanQty(ln.returned_qty ?? 0);
    const qtyRestocked = cleanQty(ln.restocked_qty ?? 0);
    const qtyAdjusted = cleanQty(ln.adjusted_qty ?? 0);
    const revenueMinor = intMinor(ln.revenue_minor);
    const cogsMinor = intMinor(ln.cogs_minor);
    const discountMinor = intMinor(ln.discount_minor);
    const taxMinor = intMinor(ln.tax_minor);
    const grossProfitMinor =
      ln.gross_profit_minor !== undefined
        ? intMinor(ln.gross_profit_minor)
        : revenueMinor - taxMinor - cogsMinor;

    const existingSku = skuMap.get(skuId);
    if (!existingSku) {
      skuMap.set(skuId, {
        business_id: businessId,
        branch_id: branchId,
        business_date: businessDate,
        sku_id: skuId,
        sku_name: skuName,
        category,
        qty_sold: qtySold,
        qty_returned: qtyReturned,
        qty_restocked: qtyRestocked,
        qty_adjusted: qtyAdjusted,
        revenue_minor: revenueMinor,
        cogs_minor: cogsMinor,
        discount_minor: discountMinor,
        tax_minor: taxMinor,
        gross_profit_minor: grossProfitMinor,
        tx_count: txCount,
      });
    } else {
      existingSku.qty_sold = cleanQty(existingSku.qty_sold + qtySold);
      existingSku.qty_returned = cleanQty(existingSku.qty_returned + qtyReturned);
      existingSku.qty_restocked = cleanQty(existingSku.qty_restocked + qtyRestocked);
      existingSku.qty_adjusted = cleanQty(existingSku.qty_adjusted + qtyAdjusted);
      existingSku.revenue_minor += revenueMinor;
      existingSku.cogs_minor += cogsMinor;
      existingSku.discount_minor += discountMinor;
      existingSku.tax_minor += taxMinor;
      existingSku.gross_profit_minor += grossProfitMinor;
    }

    const existingCat = catMap.get(category);
    const catTxDelta = touchedCatThisTx.has(category) ? 0 : txCount;
    touchedCatThisTx.add(category);
    if (!existingCat) {
      catMap.set(category, {
        business_id: businessId,
        branch_id: branchId,
        business_date: businessDate,
        category,
        qty_sold: qtySold,
        qty_returned: qtyReturned,
        qty_restocked: qtyRestocked,
        qty_adjusted: qtyAdjusted,
        revenue_minor: revenueMinor,
        cogs_minor: cogsMinor,
        discount_minor: discountMinor,
        tax_minor: taxMinor,
        gross_profit_minor: grossProfitMinor,
        tx_count: catTxDelta,
      });
    } else {
      existingCat.qty_sold = cleanQty(existingCat.qty_sold + qtySold);
      existingCat.qty_returned = cleanQty(existingCat.qty_returned + qtyReturned);
      existingCat.qty_restocked = cleanQty(existingCat.qty_restocked + qtyRestocked);
      existingCat.qty_adjusted = cleanQty(existingCat.qty_adjusted + qtyAdjusted);
      existingCat.revenue_minor += revenueMinor;
      existingCat.cogs_minor += cogsMinor;
      existingCat.discount_minor += discountMinor;
      existingCat.tax_minor += taxMinor;
      existingCat.gross_profit_minor += grossProfitMinor;
    }
  }

  let cashDelta: CashDelta | null = null;
  if (event.cash) {
    const c = event.cash;
    const cashIn = Math.max(0, intMinor(c.cash_in_minor));
    const mpesaIn = Math.max(0, intMinor(c.mpesa_in_minor));
    const cardIn = Math.max(0, intMinor(c.card_in_minor));
    const bankIn = Math.max(0, intMinor(c.bank_in_minor));
    const walletIn = Math.max(0, intMinor(c.wallet_in_minor));
    const creditIssued = Math.max(0, intMinor(c.credit_issued_minor));
    const cashOut = Math.max(0, intMinor(c.cash_out_minor));
    const mpesaOut = Math.max(0, intMinor(c.mpesa_out_minor));
    const bankOut = Math.max(0, intMinor(c.bank_out_minor));

    const totalIn = cashIn + mpesaIn + cardIn + bankIn + walletIn;
    const totalOut = cashOut + mpesaOut + bankOut;
    if (totalIn > 0 || totalOut > 0 || creditIssued > 0) {
      cashDelta = {
        business_id: businessId,
        branch_id: branchId,
        business_date: businessDate,
        cash_in_minor: cashIn,
        mpesa_in_minor: mpesaIn,
        card_in_minor: cardIn,
        bank_in_minor: bankIn,
        wallet_in_minor: walletIn,
        credit_issued_minor: creditIssued,
        cash_out_minor: cashOut,
        mpesa_out_minor: mpesaOut,
        bank_out_minor: bankOut,
        net_cash_flow_minor: totalIn - totalOut,
        tx_count: txCount,
      };
    }
  }

  return {
    skuDeltas: Array.from(skuMap.values()),
    categoryDeltas: Array.from(catMap.values()),
    cashDelta,
  };
}

export interface NormalizedModelRegistryInput {
  business_id: string;
  model_id: string;
  version: string;
  trained_on_start: string;
  trained_on_end: string;
  parameters_json: string;
  validation_metrics_json: string;
  status: ModelRegistryStatus;
}

export function validateAndNormalizeModelInput(
  raw: Record<string, unknown>,
  businessId: string
): NormalizedModelRegistryInput {
  const modelId = cleanStr(raw.model_id, '', 80);
  const version = cleanStr(raw.version, '', 48);
  if (!modelId || !version) {
    throw new AnalyticsDomainError(
      400,
      'INVALID_MODEL_METADATA',
      'model.model_id and model.version are required.'
    );
  }
  const trainedStart = cleanDate(raw.trained_on_start);
  const trainedEnd = cleanDate(raw.trained_on_end);
  if (trainedStart > trainedEnd) {
    throw new AnalyticsDomainError(
      400,
      'INVALID_TRAINED_RANGE',
      'trained_on_start cannot be after trained_on_end.'
    );
  }
  const statusRaw = String(raw.status || 'ACTIVE').trim().toUpperCase() as ModelRegistryStatus;
  const status: ModelRegistryStatus = VALID_MODEL_STATUSES.includes(statusRaw)
    ? statusRaw
    : 'ACTIVE';

  const parametersJson =
    typeof raw.parameters_json === 'string'
      ? raw.parameters_json.slice(0, 8000)
      : JSON.stringify(raw.parameters && typeof raw.parameters === 'object' ? raw.parameters : {});
  const validationJson =
    typeof raw.validation_metrics_json === 'string'
      ? raw.validation_metrics_json.slice(0, 8000)
      : JSON.stringify(
          raw.validation_metrics && typeof raw.validation_metrics === 'object'
            ? raw.validation_metrics
            : {}
        );

  return {
    business_id: businessId,
    model_id: modelId,
    version,
    trained_on_start: trainedStart,
    trained_on_end: trainedEnd,
    parameters_json: parametersJson,
    validation_metrics_json: validationJson,
    status,
  };
}

export interface NormalizedForecastInput {
  business_id: string;
  branch_id: string;
  entity_type: ForecastEntityType;
  entity_id: string;
  granularity: ForecastGranularity;
  horizon: number;
  forecast_date: string;
  p10: number;
  p50: number;
  p90: number;
  model_id: string;
  model_version: string;
  selected_model: string | null;
  backtest_mape: number | null;
  backtest_wape: number | null;
  stockout_days_corrected: number;
  generated_at: string;
}

export function validateAndNormalizeForecastInput(
  raw: Record<string, unknown>,
  opts: {
    businessId: string;
    defaultBranchId?: string | null;
    defaultModelId?: string;
    defaultModelVersion?: string;
    nowIso: string;
  }
): NormalizedForecastInput {
  const entityType = String(raw.entity_type || '').trim() as ForecastEntityType;
  if (!VALID_FORECAST_ENTITY_TYPES.includes(entityType)) {
    throw new AnalyticsDomainError(
      400,
      'INVALID_ENTITY_TYPE',
      `entity_type must be one of: ${VALID_FORECAST_ENTITY_TYPES.join(', ')}`
    );
  }
  const entityId = cleanStr(raw.entity_id, '', 96);
  if (!entityId) {
    throw new AnalyticsDomainError(400, 'MISSING_ENTITY_ID', 'forecast entity_id is required.');
  }
  const rawGranularity = String(raw.granularity || 'day').trim().toLowerCase() as ForecastGranularity;
  if (!VALID_FORECAST_GRANULARITIES.includes(rawGranularity)) {
    throw new AnalyticsDomainError(
      400,
      'INVALID_GRANULARITY',
      `granularity must be one of: ${VALID_FORECAST_GRANULARITIES.join(', ')}`
    );
  }
  const branchId = cleanStr(raw.branch_id, opts.defaultBranchId || 'main', 48);
  const horizon = Math.trunc(Number(raw.horizon ?? 0));
  if (!Number.isFinite(horizon) || horizon < 1 || horizon > 365) {
    throw new AnalyticsDomainError(
      400,
      'INVALID_HORIZON',
      'forecast horizon must be an integer between 1 and 365 days.'
    );
  }

  const rawP10 = Number(raw.p10);
  const rawP50 = Number(raw.p50);
  const rawP90 = Number(raw.p90);
  if (!Number.isFinite(rawP10) || !Number.isFinite(rawP50) || !Number.isFinite(rawP90)) {
    throw new AnalyticsDomainError(400, 'INVALID_QUANTILES', 'p10, p50, and p90 must be finite numbers.');
  }

  // Monetary forecasts (category, branch sales, cash_branch net cash, business total) are stored as integer minor units;
  // SKU demand forecasts retain up to 4 decimal places.
  const isMonetaryForecast = entityType !== 'sku';
  const p10 = isMonetaryForecast ? Math.round(rawP10) : Math.round(rawP10 * 10000) / 10000;
  const p50 = isMonetaryForecast ? Math.round(rawP50) : Math.round(rawP50 * 10000) / 10000;
  const p90 = isMonetaryForecast ? Math.round(rawP90) : Math.round(rawP90 * 10000) / 10000;

  if (p10 > p50 || p50 > p90) {
    throw new AnalyticsDomainError(
      400,
      'INVALID_QUANTILE_ORDER',
      `Quantiles must satisfy p10 <= p50 <= p90 (got ${p10}, ${p50}, ${p90}).`
    );
  }

  const modelId = cleanStr(raw.model_id, opts.defaultModelId || 'external_ts_v1', 80);
  const modelVersion = cleanStr(raw.model_version, opts.defaultModelVersion || '1.0.0', 48);
  const selectedModel =
    typeof raw.selected_model === 'string' && raw.selected_model.trim()
      ? raw.selected_model.trim().slice(0, 64)
      : null;
  const backtestMape =
    raw.backtest_mape !== undefined && raw.backtest_mape !== null && Number.isFinite(Number(raw.backtest_mape))
      ? Math.max(0, Math.round(Number(raw.backtest_mape) * 1000000) / 1000000)
      : null;
  const backtestWape =
    raw.backtest_wape !== undefined && raw.backtest_wape !== null && Number.isFinite(Number(raw.backtest_wape))
      ? Math.max(0, Math.round(Number(raw.backtest_wape) * 1000000) / 1000000)
      : null;
  const stockoutDaysCorrected = Math.max(0, Math.trunc(Number(raw.stockout_days_corrected ?? 0)));
  const forecastDate = cleanDate(raw.forecast_date);
  const generatedAt =
    typeof raw.generated_at === 'string' && raw.generated_at.trim()
      ? raw.generated_at.trim().slice(0, 40)
      : opts.nowIso;

  return {
    business_id: opts.businessId,
    branch_id: branchId,
    entity_type: entityType,
    entity_id: entityId,
    granularity: rawGranularity,
    horizon,
    forecast_date: forecastDate,
    p10,
    p50,
    p90,
    model_id: modelId,
    model_version: modelVersion,
    selected_model: selectedModel,
    backtest_mape: backtestMape,
    backtest_wape: backtestWape,
    stockout_days_corrected: stockoutDaysCorrected,
    generated_at: generatedAt,
  };
}

export function normalizeScopes(rawScopes: unknown): AnalyticsScope[] {
  if (!Array.isArray(rawScopes)) return ['analytics:read'];
  const clean = new Set<AnalyticsScope>();
  for (const s of rawScopes) {
    const val = String(s || '').trim() as AnalyticsScope;
    if ((ANALYTICS_SCOPES as readonly string[]).includes(val)) {
      clean.add(val);
    }
  }
  return clean.size > 0 ? Array.from(clean) : ['analytics:read'];
}

export function summarizeAggregatesForWorker(input: {
  skuRows: readonly DailySkuBranchSummaryRow[];
  categoryRows: readonly DailyCategorySummaryRow[];
  cashRows: readonly DailyCashSummaryRow[];
}): AnalyticsSummaryMetrics {
  let totalRev = 0;
  let totalCogs = 0;
  let totalDiscount = 0;
  let totalTax = 0;
  let totalGp = 0;
  let totalQtySold = 0;
  let totalQtyReturned = 0;
  let totalQtyRestocked = 0;

  const uniqueSkus = new Set<string>();
  for (const r of input.skuRows) {
    uniqueSkus.add(r.sku_id);
    totalQtySold += Number(r.qty_sold || 0);
    totalQtyReturned += Number(r.qty_returned || 0);
    totalQtyRestocked += Number(r.qty_restocked || 0);
  }

  const catTotals = new Map<
    string,
    { revenue_minor: number; gross_profit_minor: number; qty_sold: number }
  >();
  if (input.categoryRows.length > 0) {
    for (const c of input.categoryRows) {
      const rev = intMinor(c.revenue_minor);
      const cogs = intMinor(c.cogs_minor);
      const disc = intMinor(c.discount_minor);
      const tax = intMinor(c.tax_minor);
      const gp = intMinor(c.gross_profit_minor);
      totalRev += rev;
      totalCogs += cogs;
      totalDiscount += disc;
      totalTax += tax;
      totalGp += gp;

      const cur = catTotals.get(c.category) || {
        revenue_minor: 0,
        gross_profit_minor: 0,
        qty_sold: 0,
      };
      cur.revenue_minor += rev;
      cur.gross_profit_minor += gp;
      cur.qty_sold += Number(c.qty_sold || 0);
      catTotals.set(c.category, cur);
    }
  } else {
    for (const r of input.skuRows) {
      const rev = intMinor(r.revenue_minor);
      const cogs = intMinor(r.cogs_minor);
      const disc = intMinor(r.discount_minor);
      const tax = intMinor(r.tax_minor);
      const gp = intMinor(r.gross_profit_minor);
      totalRev += rev;
      totalCogs += cogs;
      totalDiscount += disc;
      totalTax += tax;
      totalGp += gp;

      const cur = catTotals.get(r.category) || {
        revenue_minor: 0,
        gross_profit_minor: 0,
        qty_sold: 0,
      };
      cur.revenue_minor += rev;
      cur.gross_profit_minor += gp;
      cur.qty_sold += Number(r.qty_sold || 0);
      catTotals.set(r.category, cur);
    }
  }

  let cashIn = 0;
  let cashOut = 0;
  let netCash = 0;
  let totalTx = 0;
  for (const c of input.cashRows) {
    cashIn +=
      intMinor(c.cash_in_minor) +
      intMinor(c.mpesa_in_minor) +
      intMinor(c.card_in_minor) +
      intMinor(c.bank_in_minor) +
      intMinor(c.wallet_in_minor);
    cashOut +=
      intMinor(c.cash_out_minor) +
      intMinor(c.mpesa_out_minor) +
      intMinor(c.bank_out_minor);
    netCash += intMinor(c.net_cash_flow_minor);
    totalTx += Math.max(0, intMinor(c.tx_count));
  }

  const netSalesBase = Math.max(0, totalRev - totalTax);
  const grossMarginBps =
    netSalesBase > 0 ? Math.round((totalGp * 10000) / netSalesBase) : 0;

  const topCategories = Array.from(catTotals.entries())
    .map(([category, vals]) => ({
      category,
      revenue_minor: vals.revenue_minor,
      gross_profit_minor: vals.gross_profit_minor,
      qty_sold: cleanQty(vals.qty_sold),
      share_bps: totalRev > 0 ? Math.round((vals.revenue_minor * 10000) / totalRev) : 0,
    }))
    .sort((a, b) => b.revenue_minor - a.revenue_minor)
    .slice(0, 12);

  return {
    total_revenue_minor: totalRev,
    total_cogs_minor: totalCogs,
    total_discount_minor: totalDiscount,
    total_tax_minor: totalTax,
    total_gross_profit_minor: totalGp,
    gross_margin_bps: grossMarginBps,
    total_qty_sold: cleanQty(totalQtySold),
    total_qty_returned: cleanQty(totalQtyReturned),
    total_qty_restocked: cleanQty(totalQtyRestocked),
    total_cash_inflow_minor: cashIn,
    total_cash_outflow_minor: cashOut,
    net_cash_flow_minor: netCash,
    total_transactions: totalTx,
    active_sku_count: uniqueSkus.size,
    active_category_count: catTotals.size,
    top_categories: topCategories,
  };
}

export function rankSkusAbcForWorker(
  skuRows: readonly DailySkuBranchSummaryRow[],
  daysObserved = 30
): SkuAbcRankingRow[] {
  const safeDays = Math.max(1, Math.trunc(daysObserved || 30));
  const bySkuBranch = new Map<
    string,
    {
      sku_id: string;
      sku_name: string;
      category: string;
      branch_id: string;
      qty_sold: number;
      qty_returned: number;
      qty_restocked: number;
      revenue_minor: number;
      cogs_minor: number;
      tax_minor: number;
      gross_profit_minor: number;
    }
  >();

  let totalRevenueMinor = 0;
  for (const r of skuRows) {
    const key = `${r.branch_id}::${r.sku_id}`;
    const cur = bySkuBranch.get(key) || {
      sku_id: r.sku_id,
      sku_name: r.sku_name || r.sku_id,
      category: r.category || 'General',
      branch_id: r.branch_id || 'main',
      qty_sold: 0,
      qty_returned: 0,
      qty_restocked: 0,
      revenue_minor: 0,
      cogs_minor: 0,
      tax_minor: 0,
      gross_profit_minor: 0,
    };
    const rev = intMinor(r.revenue_minor);
    cur.qty_sold += Number(r.qty_sold || 0);
    cur.qty_returned += Number(r.qty_returned || 0);
    cur.qty_restocked += Number(r.qty_restocked || 0);
    cur.revenue_minor += rev;
    cur.cogs_minor += intMinor(r.cogs_minor);
    cur.tax_minor += intMinor(r.tax_minor);
    cur.gross_profit_minor += intMinor(r.gross_profit_minor);
    totalRevenueMinor += Math.max(0, rev);
    bySkuBranch.set(key, cur);
  }

  const sorted = Array.from(bySkuBranch.values()).sort(
    (a, b) => b.revenue_minor - a.revenue_minor
  );

  let cumulativeMinor = 0;
  return sorted.map((row) => {
    const positiveRev = Math.max(0, row.revenue_minor);
    const prevCumulativeBps =
      totalRevenueMinor > 0 ? Math.round((cumulativeMinor * 10000) / totalRevenueMinor) : 10000;
    cumulativeMinor += positiveRev;
    const shareBps =
      totalRevenueMinor > 0 ? Math.round((positiveRev * 10000) / totalRevenueMinor) : 0;
    const cumulativeBps =
      totalRevenueMinor > 0 ? Math.round((cumulativeMinor * 10000) / totalRevenueMinor) : 10000;
    const abcClass: 'A' | 'B' | 'C' =
      prevCumulativeBps < 8000 ? 'A' : prevCumulativeBps < 9500 ? 'B' : 'C';
    const netRev = Math.max(0, row.revenue_minor - row.tax_minor);
    const marginBps = netRev > 0 ? Math.round((row.gross_profit_minor * 10000) / netRev) : 0;

    return {
      sku_id: row.sku_id,
      sku_name: row.sku_name,
      category: row.category,
      branch_id: row.branch_id,
      qty_sold: cleanQty(row.qty_sold),
      qty_returned: cleanQty(row.qty_returned),
      qty_restocked: cleanQty(row.qty_restocked),
      revenue_minor: row.revenue_minor,
      cogs_minor: row.cogs_minor,
      gross_profit_minor: row.gross_profit_minor,
      gross_margin_bps: marginBps,
      revenue_share_bps: shareBps,
      cumulative_share_bps: Math.min(10000, cumulativeBps),
      abc_class: abcClass,
      avg_daily_units: cleanQty(row.qty_sold / safeDays),
    };
  });
}

export function evaluateForecastRiskForWorker(input: {
  forecasts: readonly ForecastRecord[];
  stockLevels: readonly SkuStockSnapshot[];
}): ForecastRiskRow[] {
  const stockByKey = new Map<string, SkuStockSnapshot>();
  const stockBySkuFallback = new Map<string, SkuStockSnapshot>();
  for (const s of input.stockLevels) {
    const branch = s.branch_id || 'main';
    stockByKey.set(`${branch}::${s.sku_id}`, s);
    if (!stockBySkuFallback.has(s.sku_id)) {
      stockBySkuFallback.set(s.sku_id, s);
    }
  }

  return input.forecasts.map((f) => {
    const spread = Math.max(0, Number(f.p90) - Number(f.p10));
    const denom = Math.max(1, Math.abs(Number(f.p50)));
    const uncertaintyRatio = Math.round((spread / denom) * 100) / 100;

    if (f.entity_type === 'sku') {
      const stock =
        stockByKey.get(`${f.branch_id}::${f.entity_id}`) ||
        stockBySkuFallback.get(f.entity_id) ||
        null;
      const qtyOnHand = stock ? Number(stock.qty_on_hand || 0) : null;
      const reorderLevel =
        stock && stock.reorder_level !== undefined ? Number(stock.reorder_level) : null;
      const gapP50 = qtyOnHand !== null ? cleanQty(qtyOnHand - f.p50) : null;
      const gapP90 = qtyOnHand !== null ? cleanQty(qtyOnHand - f.p90) : null;

      let risk: ForecastRiskRow['risk_level'] = 'HEALTHY';
      if (qtyOnHand !== null) {
        if (qtyOnHand < f.p50) {
          risk = 'CRITICAL';
        } else if (qtyOnHand < f.p90 || (reorderLevel !== null && qtyOnHand <= reorderLevel)) {
          risk = 'WATCH';
        }
      } else {
        risk = 'INFO';
      }

      return {
        forecast_id: f.id,
        entity_type: f.entity_type,
        entity_id: f.entity_id,
        branch_id: f.branch_id,
        horizon: f.horizon,
        forecast_date: f.forecast_date,
        p10: f.p10,
        p50: f.p50,
        p90: f.p90,
        model_id: f.model_id,
        model_version: f.model_version,
        stock_on_hand: qtyOnHand,
        reorder_level: reorderLevel,
        projected_stock_gap_p50: gapP50,
        projected_stock_gap_p90: gapP90,
        uncertainty_ratio: uncertaintyRatio,
        risk_level: risk,
      };
    }

    const riskLevel: ForecastRiskRow['risk_level'] =
      f.p10 < 0 ? 'WATCH' : 'INFO';
    return {
      forecast_id: f.id,
      entity_type: f.entity_type,
      entity_id: f.entity_id,
      branch_id: f.branch_id,
      horizon: f.horizon,
      forecast_date: f.forecast_date,
      p10: f.p10,
      p50: f.p50,
      p90: f.p90,
      model_id: f.model_id,
      model_version: f.model_version,
      stock_on_hand: null,
      reorder_level: null,
      projected_stock_gap_p50: null,
      projected_stock_gap_p90: null,
      uncertainty_ratio: uncertaintyRatio,
      risk_level: riskLevel,
    };
  });
}

export function computeCashTrendForWorker(input: {
  cashRows: readonly DailyCashSummaryRow[];
  forecasts: readonly ForecastRecord[];
}): CashTrendResult {
  const byDate = new Map<
    string,
    { inflow_minor: number; outflow_minor: number; net_cash_flow_minor: number }
  >();
  for (const r of input.cashRows) {
    const cur = byDate.get(r.business_date) || {
      inflow_minor: 0,
      outflow_minor: 0,
      net_cash_flow_minor: 0,
    };
    const inflow =
      intMinor(r.cash_in_minor) +
      intMinor(r.mpesa_in_minor) +
      intMinor(r.card_in_minor) +
      intMinor(r.bank_in_minor) +
      intMinor(r.wallet_in_minor);
    const outflow =
      intMinor(r.cash_out_minor) +
      intMinor(r.mpesa_out_minor) +
      intMinor(r.bank_out_minor);
    cur.inflow_minor += inflow;
    cur.outflow_minor += outflow;
    cur.net_cash_flow_minor += intMinor(r.net_cash_flow_minor);
    byDate.set(r.business_date, cur);
  }

  const orderedDates = Array.from(byDate.keys()).sort();
  const dailySeries: CashTrendResult['daily_series'] = [];
  for (let i = 0; i < orderedDates.length; i += 1) {
    const dt = orderedDates[i];
    const row = byDate.get(dt)!;
    const windowStart = Math.max(0, i - 6);
    let sumNet = 0;
    for (let j = windowStart; j <= i; j += 1) {
      sumNet += byDate.get(orderedDates[j])!.net_cash_flow_minor;
    }
    const rolling = Math.round(sumNet / (i - windowStart + 1));
    dailySeries.push({
      business_date: dt,
      inflow_minor: row.inflow_minor,
      outflow_minor: row.outflow_minor,
      net_cash_flow_minor: row.net_cash_flow_minor,
      rolling_7d_net_minor: rolling,
    });
  }

  const n = dailySeries.length || 1;
  const totalIn = dailySeries.reduce((s, d) => s + d.inflow_minor, 0);
  const totalOut = dailySeries.reduce((s, d) => s + d.outflow_minor, 0);
  const totalNet = dailySeries.reduce((s, d) => s + d.net_cash_flow_minor, 0);
  const avgNet = Math.round(totalNet / n);
  const variance =
    dailySeries.reduce((s, d) => s + (d.net_cash_flow_minor - avgNet) ** 2, 0) / n;

  const cashForecasts = input.forecasts
    .filter((f) => f.entity_type === 'cash_branch' || f.entity_type === 'business')
    .sort((a, b) => a.horizon - b.horizon || a.forecast_date.localeCompare(b.forecast_date))
    .map((f) => ({
      forecast_date: f.forecast_date,
      horizon: f.horizon,
      p10: intMinor(f.p10),
      p50: intMinor(f.p50),
      p90: intMinor(f.p90),
    }));

  return {
    avg_daily_inflow_minor: Math.round(totalIn / n),
    avg_daily_outflow_minor: Math.round(totalOut / n),
    avg_daily_net_minor: avgNet,
    volatility_minor: Math.round(Math.sqrt(Math.max(0, variance))),
    daily_series: dailySeries,
    forecast_band: cashForecasts,
  };
}
