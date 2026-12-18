import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, TrendingDown, TrendingUp } from 'lucide-react';
import { evaluatePermission, type PermissionEvaluationContext } from '../../shared/orgRbac/permissions';
import type { BusinessErpSummaryResponse } from '../../shared/types';
import { ChartCard } from '../ui/ChartCard';
import { EmptyState } from '../ui/EmptyState';
import { Skeleton } from '../ui/Skeleton';
import { SparklineSvg } from '../charts/SparklineSvg';
import { BarChartSvg, type BarSeriesDatum } from '../charts/BarChartSvg';
import { LineChartSvg, type LineDatum } from '../charts/LineChartSvg';
import { StackedBarSvg, type AgeingRow } from '../charts/StackedBarSvg';

export type FinanceInsightsPeriod = '7d' | '30d' | 'quarter' | 'year';

export interface FinanceKpiTile {
  id: 'revenue' | 'gross_margin' | 'expenses' | 'net' | 'cash_position';
  label: string;
  amountKsh: number;
  changePct: number;
  sparkline: number[];
}

export interface TillShrinkageRow {
  branch: string;
  tillVarianceKsh: number;
  shrinkageKsh: number;
  status: 'ok' | 'watch' | 'alert';
}

export interface FinanceInsightsData {
  kpis: FinanceKpiTile[];
  monthlyRevenueVsExpenses: BarSeriesDatum[];
  cashFlowTrend: LineDatum[];
  marginByBranch: BarSeriesDatum[];
  ageing: AgeingRow[];
  tillVarianceAndShrinkage: TillShrinkageRow[];
}

export interface FinanceInsightsScreenProps {
  permissionContext: PermissionEvaluationContext;
  data?: FinanceInsightsData | null;
  loading?: boolean;
  error?: string | null;
  period?: FinanceInsightsPeriod;
  onPeriodChange?: (period: FinanceInsightsPeriod) => void;
  onRetry?: () => void;
}

export function canViewFinanceInsights(ctx: PermissionEvaluationContext): boolean {
  const role = String(ctx.role || ctx.assignments?.[0]?.role_id || '').toLowerCase();
  if (role === 'cashier' || role === 'it_admin' || role === 'it_administrator') {
    return false;
  }
  const hasReports = evaluatePermission(ctx, 'reports.view').allowed;
  const hasFinance =
    evaluatePermission(ctx, 'ledger.post').allowed ||
    evaluatePermission(ctx, 'accounting.read').allowed ||
    evaluatePermission(ctx, 'finance.read').allowed;
  return hasReports && hasFinance;
}

export function mapErpSummaryToFinanceInsights(
  erp: BusinessErpSummaryResponse | null
): FinanceInsightsData | null {
  if (!erp || !erp.statements?.profit_and_loss) return null;
  const pnl = erp.statements.profit_and_loss;
  const taste = erp.starter_taste;
  const totalExpenses = (pnl.total_cogs_kes || 0) + (pnl.total_operating_expenses_kes || 0);
  const series = erp.runway_90d?.series ?? [];
  const sampledSeries = series.filter((_, idx) => idx % Math.max(1, Math.floor(series.length / 8)) === 0).slice(0, 8);

  const eclBuckets = erp.ecl_aging?.buckets ?? [];
  const arRow: AgeingRow | null = eclBuckets.length
    ? {
        label: 'Receivables',
        current: eclBuckets.find((b) => b.bucket === '0-30')?.gross_receivable_kes ?? 0,
        days30: eclBuckets.find((b) => b.bucket === '31-60')?.gross_receivable_kes ?? 0,
        days60: eclBuckets.find((b) => b.bucket === '61-90')?.gross_receivable_kes ?? 0,
        days90Plus: eclBuckets.find((b) => b.bucket === '90+')?.gross_receivable_kes ?? 0,
      }
    : null;

  return {
    kpis: [
      {
        id: 'revenue',
        label: 'Revenue',
        amountKsh: Math.round(pnl.total_revenue_kes || 0),
        changePct: 0,
        sparkline: sampledSeries.length
          ? sampledSeries.map((s) => Math.round(s.projected_cum_revenue_kes))
          : [Math.round(taste?.rolling_7d_revenue_kes || 0), Math.round(pnl.total_revenue_kes || 0)],
      },
      {
        id: 'gross_margin',
        label: 'Gross Margin',
        amountKsh: Math.round(pnl.gross_profit_kes || 0),
        changePct: taste?.monthly_gross_margin_pct ?? 0,
        sparkline: [Math.round(pnl.gross_profit_kes || 0)],
      },
      {
        id: 'expenses',
        label: 'Expenses',
        amountKsh: Math.round(totalExpenses),
        changePct: 0,
        sparkline: [
          Math.round(taste?.rolling_7d_cogs_and_expenses_kes || 0),
          Math.round(totalExpenses),
        ],
      },
      {
        id: 'net',
        label: 'Net Profit',
        amountKsh: Math.round(pnl.net_profit_kes || 0),
        changePct: 0,
        sparkline: [Math.round(taste?.rolling_7d_net_profit_kes || 0), Math.round(pnl.net_profit_kes || 0)],
      },
      {
        id: 'cash_position',
        label: 'Cash Position',
        amountKsh: Math.round(erp.runway_90d?.starting_cash_kes || 0),
        changePct: 0,
        sparkline: sampledSeries.length
          ? sampledSeries.map((s) => Math.round(s.projected_cash_kes))
          : [Math.round(erp.runway_90d?.starting_cash_kes || 0)],
      },
    ],
    monthlyRevenueVsExpenses: [
      {
        label: erp.period_ym,
        primary: Math.round(pnl.total_revenue_kes || 0),
        secondary: Math.round(totalExpenses),
      },
    ],
    cashFlowTrend: sampledSeries.map((s) => ({
      label: s.date.slice(5),
      value: Math.round(s.projected_cash_kes),
    })),
    marginByBranch: [],
    ageing: arRow ? [arRow] : [],
    tillVarianceAndShrinkage: [],
  };
}

const PERIOD_OPTIONS: Array<{ id: FinanceInsightsPeriod; label: string }> = [
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: 'quarter', label: 'Quarter' },
  { id: 'year', label: 'Year' },
];

export function FinanceInsightsScreen({
  permissionContext,
  data,
  loading = false,
  error = null,
  period: controlledPeriod,
  onPeriodChange,
  onRetry,
}: FinanceInsightsScreenProps) {
  const [internalPeriod, setInternalPeriod] = useState<FinanceInsightsPeriod>('30d');
  const period = controlledPeriod ?? internalPeriod;

  if (!canViewFinanceInsights(permissionContext)) {
    return (
      <EmptyState
        icon={Info}
        message="Finance insights is restricted to roles with reports.view and finance permissions."
      />
    );
  }

  const handlePeriod = (next: FinanceInsightsPeriod) => {
    setInternalPeriod(next);
    onPeriodChange?.(next);
  };

  const periodSelector = (
    <div className="inline-flex items-center gap-1 rounded-[var(--maze-radius-tile)] border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] p-1">
      {PERIOD_OPTIONS.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => handlePeriod(opt.id)}
          aria-pressed={period === opt.id}
          className={`px-2.5 py-1 text-xs font-semibold rounded-[8px] transition-colors ${
            period === opt.id
              ? 'bg-[var(--maze-accent)] text-[var(--maze-surface)]'
              : 'text-[var(--maze-text-muted)] hover:text-[var(--maze-text)]'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={AlertTriangle}
        message={error}
        actionLabel={onRetry ? 'Retry' : undefined}
        onAction={onRetry}
      />
    );
  }

  if (!data || !data.kpis.length) {
    return (
      <EmptyState
        icon={Info}
        message="No finance insights data is available for the selected period."
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--maze-text)]">Finance insights</h2>
          <p className="text-xs text-[var(--maze-text-muted)]">
            Read-only financial summary in whole Kenyan Shillings.
          </p>
        </div>
        {periodSelector}
      </div>

      {/* 1. KPI tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {data.kpis.map((kpi) => {
          const positive = kpi.changePct >= 0;
          return (
            <div
              key={kpi.id}
              className="rounded-[var(--maze-radius-tile)] border border-[var(--maze-border)] bg-[var(--maze-surface)] p-3.5 flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--maze-text-muted)]">
                  {kpi.label}
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums ${
                    positive ? 'text-[var(--maze-success)]' : 'text-[var(--maze-danger)]'
                  }`}
                >
                  {positive ? (
                    <TrendingUp className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="w-3 h-3" aria-hidden="true" />
                  )}
                  {positive ? '+' : ''}
                  {kpi.changePct.toFixed(1)}%
                </span>
              </div>
              <div className="flex items-end justify-between gap-2">
                <span className="text-lg font-bold text-[var(--maze-text)] tabular-nums">
                  KSh {Math.round(kpi.amountKsh).toLocaleString()}
                </span>
                <SparklineSvg values={kpi.sparkline} label={`${kpi.label} trend`} />
              </div>
            </div>
          );
        })}
      </div>

      {/* 2. Revenue vs Expenses, Cash-Flow Trend, Margin by Branch */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard
          title="Revenue vs expenses"
          subtitle="Monthly comparison (KSh)"
          periodSelector={periodSelector}
          dataTableFallback={
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Revenue</th>
                  <th>Expenses</th>
                </tr>
              </thead>
              <tbody>
                {data.monthlyRevenueVsExpenses.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td>{Math.round(row.primary)}</td>
                    <td>{Math.round(row.secondary ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          <BarChartSvg
            data={data.monthlyRevenueVsExpenses}
            primaryLabel="Revenue"
            secondaryLabel="Expenses"
          />
        </ChartCard>

        <ChartCard
          title="Cash-flow trend"
          subtitle="Net cash movement (KSh)"
          periodSelector={periodSelector}
          dataTableFallback={
            <table>
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Cash Flow</th>
                </tr>
              </thead>
              <tbody>
                {data.cashFlowTrend.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td>{Math.round(row.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          <LineChartSvg data={data.cashFlowTrend} ariaLabel="Cash-flow trend" />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard
          title="Margin by branch"
          subtitle="Gross margin per branch (KSh)"
          dataTableFallback={
            <table>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Margin</th>
                </tr>
              </thead>
              <tbody>
                {data.marginByBranch.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td>{Math.round(row.primary)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          {data.marginByBranch.length > 0 ? (
            <BarChartSvg data={data.marginByBranch} primaryLabel="Margin" horizontal />
          ) : (
            <EmptyState
              icon={Info}
              message="Branch-level margin breakdown is not available from the current ERP summary endpoint."
            />
          )}
        </ChartCard>

        {/* 3. Receivables and payables ageing */}
        <ChartCard
          title="Receivables & payables ageing"
          subtitle="Current, 30, 60, and 90+ days (KSh)"
          dataTableFallback={
            <table>
              <thead>
                <tr>
                  <th>Bucket</th>
                  <th>Current</th>
                  <th>30d</th>
                  <th>60d</th>
                  <th>90+d</th>
                </tr>
              </thead>
              <tbody>
                {data.ageing.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td>{Math.round(row.current)}</td>
                    <td>{Math.round(row.days30)}</td>
                    <td>{Math.round(row.days60)}</td>
                    <td>{Math.round(row.days90Plus)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          {data.ageing.length > 0 ? (
            <StackedBarSvg rows={data.ageing} ariaLabel="Receivables and payables ageing" />
          ) : (
            <EmptyState
              icon={Info}
              message="No receivables or payables ageing data for this period."
            />
          )}
        </ChartCard>
      </div>

      {/* 4. Till variance and shrinkage summary */}
      <div className="rounded-[var(--maze-radius-card)] border border-[var(--maze-border)] bg-[var(--maze-surface)] p-4 sm:p-5 overflow-x-auto">
        <h3 className="text-sm font-semibold text-[var(--maze-text)] mb-3">
          Till variance & shrinkage summary
        </h3>
        {data.tillVarianceAndShrinkage.length === 0 ? (
          <EmptyState
            icon={Info}
            message="Till variance and shrinkage summary is not available from the current ERP summary endpoint."
          />
        ) : (
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-[var(--maze-border)] text-[var(--maze-text-muted)]">
              <th className="py-2 pr-3 font-semibold">Branch</th>
              <th className="py-2 pr-3 font-semibold">Till Variance</th>
              <th className="py-2 pr-3 font-semibold">Shrinkage</th>
              <th className="py-2 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {data.tillVarianceAndShrinkage.map((row) => (
              <tr key={row.branch} className="border-b border-[var(--maze-border)] last:border-0">
                <td className="py-2.5 pr-3 font-medium text-[var(--maze-text)]">{row.branch}</td>
                <td className="py-2.5 pr-3 tabular-nums text-[var(--maze-text)]">
                  KSh {Math.round(row.tillVarianceKsh).toLocaleString()}
                </td>
                <td className="py-2.5 pr-3 tabular-nums text-[var(--maze-text)]">
                  KSh {Math.round(row.shrinkageKsh).toLocaleString()}
                </td>
                <td className="py-2.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--maze-radius-pill)] text-[11px] font-semibold ${
                      row.status === 'ok'
                        ? 'bg-[var(--maze-surface-muted)] text-[var(--maze-success)]'
                        : row.status === 'watch'
                          ? 'bg-[var(--maze-surface-muted)] text-[var(--maze-warning)]'
                          : 'bg-[var(--maze-surface-muted)] text-[var(--maze-danger)]'
                    }`}
                  >
                    {row.status === 'ok' ? (
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                    )}
                    <span>
                      {row.status === 'ok' ? 'Balanced' : row.status === 'watch' ? 'Watch' : 'Action needed'}
                    </span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>
    </div>
  );
}
