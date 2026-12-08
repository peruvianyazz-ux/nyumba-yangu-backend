import type {
  BasketAnalysisReport,
  BasketPairAffinityRow,
  CategoryProfitabilityRow,
  GrossMarginSkuRow,
} from './types.ts';

export interface SkuSalesAggInput {
  sku_id: string;
  sku_name: string;
  category: string;
  units_sold: number;
  gross_revenue_minor: number;
  discounts_minor: number;
  returns_minor: number;
  tax_minor: number;
  cogs_minor: number;
  return_cogs_minor?: number;
  commissions_minor?: number;
}

export function computeGrossMarginReport(
  rows: readonly SkuSalesAggInput[]
): {
  rows: GrossMarginSkuRow[];
  summary: {
    sku_count: number;
    units_sold: number;
    gross_revenue_minor: number;
    discounts_minor: number;
    returns_minor: number;
    net_sales_minor: number;
    cogs_minor: number;
    gross_profit_minor: number;
    margin_bps: number;
  };
} {
  const bySku = new Map<string, GrossMarginSkuRow>();
  for (const r of rows) {
    const skuId = String(r.sku_id || '').trim();
    if (!skuId) continue;
    const prev = bySku.get(skuId) || {
      sku_id: skuId,
      sku_name: String(r.sku_name || skuId),
      category: String(r.category || 'General'),
      units_sold: 0,
      gross_revenue_minor: 0,
      discounts_minor: 0,
      returns_minor: 0,
      net_sales_minor: 0,
      tax_minor: 0,
      cogs_minor: 0,
      gross_profit_minor: 0,
      margin_bps: 0,
    };
    const gross = Math.round(Number(r.gross_revenue_minor || 0));
    const disc = Math.round(Number(r.discounts_minor || 0));
    const ret = Math.round(Number(r.returns_minor || 0));
    const tax = Math.round(Number(r.tax_minor || 0));
    const netCogs = Math.max(
      0,
      Math.round(Number(r.cogs_minor || 0)) - Math.round(Number(r.return_cogs_minor || 0))
    );
    const netSales = gross - disc - ret - tax;

    prev.units_sold += Number(r.units_sold || 0);
    prev.gross_revenue_minor += gross;
    prev.discounts_minor += disc;
    prev.returns_minor += ret;
    prev.tax_minor += tax;
    prev.net_sales_minor += netSales;
    prev.cogs_minor += netCogs;
    prev.gross_profit_minor = prev.net_sales_minor - prev.cogs_minor;
    prev.margin_bps =
      prev.net_sales_minor > 0
        ? Math.round((prev.gross_profit_minor * 10000) / prev.net_sales_minor)
        : 0;
    bySku.set(skuId, prev);
  }

  const outRows = Array.from(bySku.values()).sort(
    (a, b) => b.gross_profit_minor - a.gross_profit_minor
  );

  const summary = outRows.reduce(
    (acc, row) => {
      acc.sku_count += 1;
      acc.units_sold += row.units_sold;
      acc.gross_revenue_minor += row.gross_revenue_minor;
      acc.discounts_minor += row.discounts_minor;
      acc.returns_minor += row.returns_minor;
      acc.net_sales_minor += row.net_sales_minor;
      acc.cogs_minor += row.cogs_minor;
      acc.gross_profit_minor += row.gross_profit_minor;
      return acc;
    },
    {
      sku_count: 0,
      units_sold: 0,
      gross_revenue_minor: 0,
      discounts_minor: 0,
      returns_minor: 0,
      net_sales_minor: 0,
      cogs_minor: 0,
      gross_profit_minor: 0,
      margin_bps: 0,
    }
  );
  summary.margin_bps =
    summary.net_sales_minor > 0
      ? Math.round((summary.gross_profit_minor * 10000) / summary.net_sales_minor)
      : 0;

  return { rows: outRows, summary };
}

export function computeCategoryProfitabilityReport(
  rows: readonly SkuSalesAggInput[]
): CategoryProfitabilityRow[] {
  const byCat = new Map<
    string,
    {
      skus: Set<string>;
      units_sold: number;
      gross_sales_minor: number;
      net_sales_minor: number;
      cogs_minor: number;
      discounts_minor: number;
      returns_minor: number;
      commissions_minor: number;
    }
  >();

  for (const r of rows) {
    const cat = String(r.category || 'General').trim() || 'General';
    const cur = byCat.get(cat) || {
      skus: new Set<string>(),
      units_sold: 0,
      gross_sales_minor: 0,
      net_sales_minor: 0,
      cogs_minor: 0,
      discounts_minor: 0,
      returns_minor: 0,
      commissions_minor: 0,
    };
    if (r.sku_id) cur.skus.add(r.sku_id);
    const gross = Math.round(Number(r.gross_revenue_minor || 0));
    const disc = Math.round(Number(r.discounts_minor || 0));
    const ret = Math.round(Number(r.returns_minor || 0));
    const tax = Math.round(Number(r.tax_minor || 0));
    const netCogs = Math.max(
      0,
      Math.round(Number(r.cogs_minor || 0)) - Math.round(Number(r.return_cogs_minor || 0))
    );
    const comm = Math.round(Number(r.commissions_minor || 0));

    cur.units_sold += Number(r.units_sold || 0);
    cur.gross_sales_minor += gross;
    cur.net_sales_minor += gross - disc - ret - tax;
    cur.cogs_minor += netCogs;
    cur.discounts_minor += disc;
    cur.returns_minor += ret;
    cur.commissions_minor += comm;
    byCat.set(cat, cur);
  }

  return Array.from(byCat.entries())
    .map(([category, c]) => {
      const grossProfit = c.net_sales_minor - c.cogs_minor;
      const netContribution = grossProfit - c.commissions_minor;
      const marginBps =
        c.net_sales_minor > 0 ? Math.round((grossProfit * 10000) / c.net_sales_minor) : 0;
      const returnRateBps =
        c.gross_sales_minor > 0 ? Math.round((c.returns_minor * 10000) / c.gross_sales_minor) : 0;
      return {
        category,
        sku_count: c.skus.size,
        units_sold: c.units_sold,
        net_sales_minor: c.net_sales_minor,
        cogs_minor: c.cogs_minor,
        discounts_minor: c.discounts_minor,
        returns_minor: c.returns_minor,
        commissions_minor: c.commissions_minor,
        gross_profit_minor: grossProfit,
        net_contribution_minor: netContribution,
        margin_bps: marginBps,
        return_rate_bps: returnRateBps,
      };
    })
    .sort((a, b) => b.net_contribution_minor - a.net_contribution_minor);
}

export interface BasketOrderLineInput {
  order_id: string;
  order_total_minor: number;
  sku_id: string;
  sku_name: string;
  qty: number;
}

export function computeBasketAnalysisReport(
  lines: readonly BasketOrderLineInput[],
  topN = 15
): BasketAnalysisReport {
  const baskets = new Map<
    string,
    { total_minor: number; items: Map<string, { sku_name: string; qty: number }> }
  >();
  for (const ln of lines) {
    if (!ln.order_id || !ln.sku_id) continue;
    let b = baskets.get(ln.order_id);
    if (!b) {
      b = { total_minor: Math.round(Number(ln.order_total_minor || 0)), items: new Map() };
      baskets.set(ln.order_id, b);
    }
    const prev = b.items.get(ln.sku_id);
    b.items.set(ln.sku_id, {
      sku_name: ln.sku_name || ln.sku_id,
      qty: (prev?.qty || 0) + Number(ln.qty || 0),
    });
  }

  const orderCount = baskets.size;
  if (orderCount === 0) {
    return {
      order_count: 0,
      total_line_items: 0,
      avg_basket_items: 0,
      avg_basket_value_minor: 0,
      multi_item_basket_pct_bps: 0,
      top_pairs: [],
    };
  }

  const skuCounts = new Map<string, { name: string; count: number }>();
  const pairCounts = new Map<string, { a: string; b: string; count: number }>();
  let totalDistinctItems = 0;
  let totalOrderValue = 0;
  let multiItemOrders = 0;

  for (const basket of baskets.values()) {
    totalOrderValue += basket.total_minor;
    const skus = Array.from(basket.items.entries())
      .map(([id, info]) => ({ id, name: info.sku_name }))
      .sort((x, y) => x.id.localeCompare(y.id));
    totalDistinctItems += skus.length;
    if (skus.length >= 2) multiItemOrders += 1;

    for (const s of skus) {
      const sc = skuCounts.get(s.id) || { name: s.name, count: 0 };
      sc.count += 1;
      skuCounts.set(s.id, sc);
    }

    // Bounded pair scan (cap per-basket to first 20 items to prevent O(k^2) CPU spikes)
    const bounded = skus.slice(0, 20);
    for (let i = 0; i < bounded.length; i += 1) {
      for (let j = i + 1; j < bounded.length; j += 1) {
        const key = `${bounded[i].id}::${bounded[j].id}`;
        const cur = pairCounts.get(key) || { a: bounded[i].id, b: bounded[j].id, count: 0 };
        cur.count += 1;
        pairCounts.set(key, cur);
      }
    }
  }

  const topPairs: BasketPairAffinityRow[] = Array.from(pairCounts.values())
    .map((p) => {
      const aInfo = skuCounts.get(p.a)!;
      const bInfo = skuCounts.get(p.b)!;
      const supportBps = Math.round((p.count * 10000) / orderCount);
      const confABps = aInfo.count > 0 ? Math.round((p.count * 10000) / aInfo.count) : 0;
      const confBBps = bInfo.count > 0 ? Math.round((p.count * 10000) / bInfo.count) : 0;
      const probB = bInfo.count / orderCount;
      const confA = p.count / Math.max(1, aInfo.count);
      const liftBps = probB > 0 ? Math.round((confA / probB) * 10000) : 0;
      return {
        sku_a_id: p.a,
        sku_a_name: aInfo.name,
        sku_b_id: p.b,
        sku_b_name: bInfo.name,
        co_occurrence_count: p.count,
        support_bps: supportBps,
        confidence_a_to_b_bps: confABps,
        confidence_b_to_a_bps: confBBps,
        lift_bps: liftBps,
      };
    })
    .sort((x, y) => {
      if (y.co_occurrence_count !== x.co_occurrence_count) {
        return y.co_occurrence_count - x.co_occurrence_count;
      }
      return y.lift_bps - x.lift_bps;
    })
    .slice(0, Math.max(1, Math.min(50, topN)));

  return {
    order_count: orderCount,
    total_line_items: totalDistinctItems,
    avg_basket_items: Math.round((totalDistinctItems / orderCount) * 100) / 100,
    avg_basket_value_minor: Math.round(totalOrderValue / orderCount),
    multi_item_basket_pct_bps: Math.round((multiItemOrders * 10000) / orderCount),
    top_pairs: topPairs,
  };
}
