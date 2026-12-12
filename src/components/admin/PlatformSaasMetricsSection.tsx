import React, { useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Layers,
  ShieldAlert,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { AdminPlatformSaaSMetrics } from '../../shared/platformSaaSMetrics.ts';

interface PlatformSaasMetricsSectionProps {
  metrics: AdminPlatformSaaSMetrics;
}

function fmtKes(n: number): string {
  return Number(n || 0).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function retentionCellTone(pct: number): string {
  if (pct >= 100) return 'bg-emerald-100 text-emerald-900 border-emerald-200';
  if (pct >= 80) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (pct >= 55) return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-red-50 text-red-800 border-red-200';
}

export const PlatformSaasMetricsSection: React.FC<PlatformSaasMetricsSectionProps> = ({
  metrics,
}) => {
  const [cohortMode, setCohortMode] = useState<'revenue' | 'logo'>('revenue');
  const wf = metrics.mrr_waterfall;
  const maxOffsets = metrics.cohorts.reduce(
    (max, row) => Math.max(max, row.periods.length),
    0
  );

  return (
    <div className="space-y-4">
      {/* Executive SaaS KPI Grid */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-700" />
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Platform SaaS Growth, Retention &amp; Unit Economics ({metrics.period_ym})
              </h4>
              <p className="text-xs text-slate-500">
                Normalized monthly recurring revenue, acquisition efficiency, cohort retention, and vendor renewal probability.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
            Active Paying Logos: {wf.ending_active_logos} · ARPA: KES {fmtKes(metrics.arpa_kes)}
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 tabular-nums">
          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
            <p className="text-[11px] font-semibold text-slate-500 uppercase">MRR / ARR</p>
            <p className="mt-1 text-lg font-mono font-bold text-slate-900">
              KES {fmtKes(metrics.mrr_kes)}
            </p>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600">
              ARR: KES {fmtKes(metrics.arr_kes)}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
            <p className="text-[11px] font-semibold text-slate-500 uppercase">MRR Growth (MoM)</p>
            <p
              className={`mt-1 text-lg font-mono font-bold inline-flex items-center gap-1 ${
                metrics.mrr_growth_kes >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {metrics.mrr_growth_kes >= 0 ? (
                <ArrowUpRight className="w-4 h-4" />
              ) : (
                <ArrowDownRight className="w-4 h-4" />
              )}
              {metrics.mrr_growth_pct >= 0 ? '+' : ''}
              {metrics.mrr_growth_pct.toFixed(1)}%
            </p>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600">
              {metrics.mrr_growth_kes >= 0 ? '+' : ''}KES {fmtKes(metrics.mrr_growth_kes)} vs{' '}
              {fmtKes(metrics.prev_mrr_kes)}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
            <p className="text-[11px] font-semibold text-slate-500 uppercase">
              CAC / LTV / LTV:CAC
            </p>
            <p className="mt-1 text-lg font-mono font-bold text-slate-900">
              {metrics.ltv_to_cac_ratio !== null
                ? `${metrics.ltv_to_cac_ratio.toFixed(1)}x`
                : 'N/A'}
            </p>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600">
              CAC KES {fmtKes(metrics.cac_kes)} · LTV KES {fmtKes(metrics.ltv_kes)}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
            <p className="text-[11px] font-semibold text-slate-500 uppercase">
              GRR / NRR
            </p>
            <p className="mt-1 text-lg font-mono font-bold text-slate-900">
              <span className={metrics.nrr_pct >= 100 ? 'text-emerald-700' : 'text-slate-900'}>
                {metrics.nrr_pct.toFixed(1)}% NRR
              </span>
            </p>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600">
              GRR {metrics.grr_pct.toFixed(1)}% · Churn {metrics.logo_churn_pct.toFixed(1)}% logo /{' '}
              {metrics.revenue_churn_pct.toFixed(1)}% rev
            </p>
          </div>
        </div>

        {/* MRR Bridge: Expansion, Contraction & Churn Waterfall */}
        <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <BarChart3 className="w-3.5 h-3.5 text-slate-700" />
              <span>MRR Movements Bridge ({wf.period_ym})</span>
            </div>
            <span className="text-[11px] text-slate-500 font-mono">
              CAC Spend Basis: KES {fmtKes(metrics.cac_spend_kes)} / {metrics.new_acquired_logos} new logo(s)
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs tabular-nums">
            <div className="rounded border border-slate-200 p-2 bg-slate-50">
              <div className="text-[10px] text-slate-500 uppercase">Starting MRR</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">
                KES {fmtKes(wf.starting_mrr_kes)}
              </div>
              <div className="text-[10px] text-slate-500">{wf.starting_active_logos} logos</div>
            </div>
            <div className="rounded border border-emerald-200 p-2 bg-emerald-50/50">
              <div className="text-[10px] text-emerald-700 uppercase">+ New MRR</div>
              <div className="font-mono font-bold text-emerald-800 mt-0.5">
                +KES {fmtKes(wf.new_mrr_kes)}
              </div>
              <div className="text-[10px] text-emerald-700">+{wf.new_logos} logos</div>
            </div>
            <div className="rounded border border-emerald-200 p-2 bg-emerald-50/70">
              <div className="text-[10px] text-emerald-700 uppercase">+ Expansion</div>
              <div className="font-mono font-bold text-emerald-800 mt-0.5">
                +KES {fmtKes(wf.expansion_mrr_kes)}
              </div>
              <div className="text-[10px] text-emerald-700">Upgrades / add-ons</div>
            </div>
            <div className="rounded border border-amber-200 p-2 bg-amber-50/60">
              <div className="text-[10px] text-amber-800 uppercase">- Contraction</div>
              <div className="font-mono font-bold text-amber-800 mt-0.5">
                -KES {fmtKes(wf.contraction_mrr_kes)}
              </div>
              <div className="text-[10px] text-amber-700">Tier downgrades</div>
            </div>
            <div className="rounded border border-red-200 p-2 bg-red-50/60">
              <div className="text-[10px] text-red-700 uppercase">- Churned MRR</div>
              <div className="font-mono font-bold text-red-800 mt-0.5">
                -KES {fmtKes(wf.churned_mrr_kes)}
              </div>
              <div className="text-[10px] text-red-700">-{wf.churned_logos} logos</div>
            </div>
            <div className="rounded border border-slate-900 p-2 bg-slate-900 text-white">
              <div className="text-[10px] text-slate-300 uppercase">Ending MRR</div>
              <div className="font-mono font-bold mt-0.5">KES {fmtKes(wf.ending_mrr_kes)}</div>
              <div className="text-[10px] text-slate-300">{wf.ending_active_logos} logos</div>
            </div>
          </div>
        </div>
      </div>

      {/* Cohort Retention Matrix & Renewal Probability */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Cohort Table */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-slate-700" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">Monthly Cohort Retention Table</h4>
                <p className="text-xs text-slate-500">
                  Tracks vendor cohorts by first paid month across M+0 to M+{Math.max(0, maxOffsets - 1)}
                </p>
              </div>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setCohortMode('revenue')}
                className={`px-2.5 py-1 rounded font-semibold ${
                  cohortMode === 'revenue' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Net Revenue %
              </button>
              <button
                type="button"
                onClick={() => setCohortMode('logo')}
                className={`px-2.5 py-1 rounded font-semibold ${
                  cohortMode === 'logo' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Logo %
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                  <th className="py-2 pr-2 font-semibold">Cohort</th>
                  <th className="py-2 pr-2 font-semibold text-right">Logos</th>
                  <th className="py-2 pr-2 font-semibold text-right">Start MRR</th>
                  {Array.from({ length: maxOffsets }, (_, idx) => (
                    <th key={idx} className="py-2 px-1.5 font-semibold text-center">
                      M+{idx}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metrics.cohorts.map((row) => (
                  <tr key={row.cohort_month} className="border-b border-slate-100">
                    <td className="py-1.5 pr-2 font-mono font-semibold text-slate-900">
                      {row.cohort_month}
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-right text-slate-700">
                      {row.initial_logos}
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-right text-slate-700">
                      {fmtKes(row.initial_mrr_kes)}
                    </td>
                    {Array.from({ length: maxOffsets }, (_, idx) => {
                      const cell = row.periods[idx];
                      if (!cell) {
                        return (
                          <td key={idx} className="py-1.5 px-1 text-center text-slate-300">
                            —
                          </td>
                        );
                      }
                      const pct =
                        cohortMode === 'revenue'
                          ? cell.revenue_retention_pct
                          : cell.logo_retention_pct;
                      return (
                        <td key={idx} className="py-1 px-1 text-center">
                          <span
                            title={`${cell.period_ym}: ${cell.retained_logos}/${row.initial_logos} logos, KES ${fmtKes(cell.retained_mrr_kes)}`}
                            className={`inline-block w-full px-1.5 py-0.5 rounded border font-mono text-[11px] font-semibold ${retentionCellTone(
                              pct
                            )}`}
                          >
                            {pct.toFixed(0)}%
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {metrics.cohorts.length === 0 && (
                  <tr>
                    <td colSpan={3 + Math.max(1, maxOffsets)} className="py-6 text-center text-slate-500">
                      No paid cohort payment history recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Renewal Probability */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-emerald-700" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">Vendor Renewal Probability</h4>
                <p className="text-xs text-slate-500">
                  Weighted by MRR &amp; engagement signals
                </p>
              </div>
            </div>
            <div className="text-right font-mono text-xs tabular-nums">
              <div className="font-bold text-slate-900">
                MRR-Weighted: {metrics.renewal_probability.mrr_weighted_pct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500">
                Logo Avg: {metrics.renewal_probability.logo_weighted_pct.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-600 shrink-0" />
              <div>
                <div className="text-[10px] text-slate-500 uppercase">At-Risk Logos (&lt;65%)</div>
                <div className="font-mono font-bold text-slate-900">
                  {metrics.renewal_probability.at_risk_count}
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-2.5 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <div>
                <div className="text-[10px] text-amber-800 uppercase">MRR at Risk</div>
                <div className="font-mono font-bold text-amber-900">
                  KES {fmtKes(metrics.renewal_probability.at_risk_mrr_kes)}
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                  <th className="py-1.5 pr-2 font-semibold">Vendor</th>
                  <th className="py-1.5 pr-2 font-semibold text-right">MRR</th>
                  <th className="py-1.5 pr-2 font-semibold text-right">Prob.</th>
                  <th className="py-1.5 font-semibold">Signals &amp; Drivers</th>
                </tr>
              </thead>
              <tbody>
                {metrics.renewal_probability.vendors.slice(0, 15).map((v) => (
                  <tr key={v.uid} className="border-b border-slate-100">
                    <td className="py-1.5 pr-2">
                      <div className="font-semibold text-slate-900 truncate max-w-[130px]">
                        {v.shop_name}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {v.tier} · {v.billing}
                      </div>
                    </td>
                    <td className="py-1.5 pr-2 font-mono text-right text-slate-700">
                      {fmtKes(v.current_mrr_kes)}
                    </td>
                    <td className="py-1.5 pr-2 text-right">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded font-mono text-[11px] font-bold ${
                          v.renewal_probability_pct >= 75
                            ? 'bg-emerald-50 text-emerald-800'
                            : v.renewal_probability_pct >= 55
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-red-50 text-red-800'
                        }`}
                      >
                        {v.renewal_probability_pct}%
                      </span>
                    </td>
                    <td className="py-1.5 text-[11px] text-slate-600">
                      {v.risk_drivers.slice(0, 2).join(' · ')} ({v.confidence_level})
                    </td>
                  </tr>
                ))}
                {metrics.renewal_probability.vendors.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-5 text-center text-slate-500">
                      No active or renewing vendor subscriptions found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
