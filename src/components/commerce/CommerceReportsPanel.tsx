import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Layers, RefreshCw, ShoppingBasket } from 'lucide-react';
import {
  getBasketAnalysisReport,
  getCategoryProfitabilityReport,
  getGrossMarginReport,
} from '../../lib/commerceApi.ts';
import type {
  BasketAnalysisReport,
  CategoryProfitabilityRow,
  GrossMarginSkuRow,
} from '../../shared/commerce/types.ts';

interface CommerceReportsPanelProps {
  sessionToken: string;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

function fmtKes(minor: number | null | undefined): string {
  const v = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(bps: number | null | undefined): string {
  const v = Number(bps || 0) / 100;
  return `${v.toFixed(2)}%`;
}

export const CommerceReportsPanel: React.FC<CommerceReportsPanelProps> = ({
  sessionToken,
  onNotify,
}) => {
  const [loading, setLoading] = useState(false);
  const [marginRows, setMarginRows] = useState<GrossMarginSkuRow[]>([]);
  const [marginSummary, setMarginSummary] = useState<{
    sku_count: number;
    units_sold: number;
    gross_revenue_minor: number;
    discounts_minor: number;
    returns_minor: number;
    net_sales_minor: number;
    cogs_minor: number;
    gross_profit_minor: number;
    margin_bps: number;
  } | null>(null);
  const [categories, setCategories] = useState<CategoryProfitabilityRow[]>([]);
  const [basket, setBasket] = useState<BasketAnalysisReport | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const [gm, cat, bsk] = await Promise.all([
        getGrossMarginReport(sessionToken),
        getCategoryProfitabilityReport(sessionToken),
        getBasketAnalysisReport(sessionToken),
      ]);
      setMarginRows(gm.rows || []);
      setMarginSummary(gm.summary || null);
      setCategories(cat.categories || []);
      setBasket(bsk.report || null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load commerce reports.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border border-slate-200 bg-white px-4 py-3 rounded-lg">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Gross-Margin, Category Profitability &amp; Basket Analysis
          </h3>
          <p className="text-xs text-slate-500">
            Computed from balanced commerce orders, promotional contra-revenue, returns, COGS, and rep commissions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadReports()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Reports
        </button>
      </div>

      {/* KPI Strip */}
      {marginSummary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="border border-slate-200 bg-white p-3 rounded-lg">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Net Sales (Ex-VAT)</div>
            <div className="mt-1 text-base font-semibold text-slate-900 tabular-nums">
              {fmtKes(marginSummary.net_sales_minor)}
            </div>
          </div>
          <div className="border border-slate-200 bg-white p-3 rounded-lg">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Discounts &amp; Promos</div>
            <div className="mt-1 text-base font-semibold text-slate-900 tabular-nums">
              {fmtKes(marginSummary.discounts_minor)}
            </div>
          </div>
          <div className="border border-slate-200 bg-white p-3 rounded-lg">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">COGS</div>
            <div className="mt-1 text-base font-semibold text-slate-900 tabular-nums">
              {fmtKes(marginSummary.cogs_minor)}
            </div>
          </div>
          <div className="border border-slate-200 bg-white p-3 rounded-lg">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Gross Profit</div>
            <div className="mt-1 text-base font-semibold text-emerald-700 tabular-nums">
              {fmtKes(marginSummary.gross_profit_minor)}
            </div>
          </div>
          <div className="border border-slate-200 bg-white p-3 rounded-lg">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Gross Margin</div>
            <div className="mt-1 text-base font-semibold text-slate-900 tabular-nums">
              {fmtPct(marginSummary.margin_bps)}
            </div>
          </div>
        </div>
      )}

      {/* 1. SKU Gross Margin Table */}
      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5 bg-slate-50">
          <BarChart3 className="h-4 w-4 text-slate-600" />
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
            SKU Gross-Margin Report ({marginRows.length})
          </h4>
        </div>
        {marginRows.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No completed commerce orders yet. Complete an order to populate SKU margin analytics.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">SKU</th>
                  <th className="px-3 py-2 font-medium">Category</th>
                  <th className="px-3 py-2 font-medium text-right">Units</th>
                  <th className="px-3 py-2 font-medium text-right">Discounts</th>
                  <th className="px-3 py-2 font-medium text-right">Returns</th>
                  <th className="px-3 py-2 font-medium text-right">Net Sales</th>
                  <th className="px-3 py-2 font-medium text-right">COGS</th>
                  <th className="px-3 py-2 font-medium text-right">Gross Profit</th>
                  <th className="px-3 py-2 font-medium text-right">Margin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {marginRows.map((r) => (
                  <tr key={r.sku_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-900">{r.sku_name}</td>
                    <td className="px-3 py-2 text-slate-600">{r.category}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.units_sold}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                      {fmtKes(r.discounts_minor)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-rose-700">
                      {fmtKes(r.returns_minor)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtKes(r.net_sales_minor)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtKes(r.cogs_minor)}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-700">
                      {fmtKes(r.gross_profit_minor)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">
                      {fmtPct(r.margin_bps)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 2. Category Profitability */}
      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5 bg-slate-50">
          <Layers className="h-4 w-4 text-slate-600" />
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
            Category Profitability ({categories.length})
          </h4>
        </div>
        {categories.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No category data recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Category</th>
                  <th className="px-3 py-2 font-medium text-right">SKUs</th>
                  <th className="px-3 py-2 font-medium text-right">Units</th>
                  <th className="px-3 py-2 font-medium text-right">Net Sales</th>
                  <th className="px-3 py-2 font-medium text-right">COGS</th>
                  <th className="px-3 py-2 font-medium text-right">Commissions</th>
                  <th className="px-3 py-2 font-medium text-right">Net Contribution</th>
                  <th className="px-3 py-2 font-medium text-right">Margin</th>
                  <th className="px-3 py-2 font-medium text-right">Return Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {categories.map((c) => (
                  <tr key={c.category} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-900">{c.category}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.sku_count}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.units_sold}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtKes(c.net_sales_minor)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtKes(c.cogs_minor)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtKes(c.commissions_minor)}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-700">
                      {fmtKes(c.net_contribution_minor)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtPct(c.margin_bps)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtPct(c.return_rate_bps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3. Basket Analysis */}
      <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 bg-slate-50">
          <div className="flex items-center gap-2">
            <ShoppingBasket className="h-4 w-4 text-slate-600" />
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Basket Analysis &amp; Co-Purchase Affinity
            </h4>
          </div>
          {basket && (
            <div className="flex items-center gap-4 text-xs text-slate-600 tabular-nums">
              <span>Orders: <strong>{basket.order_count}</strong></span>
              <span>Avg Items: <strong>{basket.avg_basket_items}</strong></span>
              <span>Avg Basket: <strong>{fmtKes(basket.avg_basket_value_minor)}</strong></span>
              <span>Multi-Item: <strong>{fmtPct(basket.multi_item_basket_pct_bps)}</strong></span>
            </div>
          )}
        </div>
        {!basket || basket.top_pairs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No multi-item basket pairs yet. Orders with 2+ SKUs generate SKU affinity, confidence, and lift metrics.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Item A</th>
                  <th className="px-3 py-2 font-medium">Item B</th>
                  <th className="px-3 py-2 font-medium text-right">Co-Occurrences</th>
                  <th className="px-3 py-2 font-medium text-right">Support</th>
                  <th className="px-3 py-2 font-medium text-right">Conf (A-&gt;B)</th>
                  <th className="px-3 py-2 font-medium text-right">Conf (B-&gt;A)</th>
                  <th className="px-3 py-2 font-medium text-right">Lift</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {basket.top_pairs.map((p) => (
                  <tr key={`${p.sku_a_id}_${p.sku_b_id}`} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-900">{p.sku_a_name}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">{p.sku_b_name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.co_occurrence_count}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtPct(p.support_bps)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtPct(p.confidence_a_to_b_bps)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtPct(p.confidence_b_to_a_bps)}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">
                      {(p.lift_bps / 10000).toFixed(2)}x
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
