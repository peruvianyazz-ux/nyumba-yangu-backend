import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  Copy,
  Cpu,
  KeyRound,
  Layers,
  Lock,
  PackageCheck,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { AnalyticsWorkerClient } from '../../analytics/client.ts';
import { analyticsApi } from '../../lib/analyticsApi.ts';
import type { ComplianceStaffHeaders } from '../../lib/complianceApi.ts';
import type {
  AnalyticsApiKeyRecord,
  AnalyticsScope,
  AnalyticsSummaryMetrics,
  CashTrendResult,
  DailyCashSummaryRow,
  DailyCategorySummaryRow,
  DailySkuBranchSummaryRow,
  ForecastRecord,
  ForecastRiskRow,
  ModelRegistryRecord,
  SkuAbcRankingRow,
  SkuStockSnapshot,
} from '../../shared/analytics/types.ts';

interface AnalyticsConsoleProps {
  sessionToken?: string | null;
  businessUid: string;
  shopName?: string;
  actorRole?: string;
  staffHeaders?: ComplianceStaffHeaders;
  isReadOnlyRole?: boolean;
  isAdmin?: boolean;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

type AnalyticsSubTab = 'overview' | 'skus' | 'categories' | 'models_keys';

function fmtMinorKes(minor: number): string {
  const kes = (Number(minor) || 0) / 100;
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPctBps(bps: number): string {
  return `${((Number(bps) || 0) / 100).toFixed(1)}%`;
}

function isoDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function safeParseJsonObj(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export const AnalyticsConsole: React.FC<AnalyticsConsoleProps> = ({
  sessionToken,
  businessUid,
  shopName,
  actorRole = 'owner',
  staffHeaders,
  isReadOnlyRole = false,
  isAdmin = false,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<AnalyticsSubTab>('overview');
  const [fromDate, setFromDate] = useState<string>(() => isoDaysAgo(29));
  const [toDate, setToDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [horizonFilter, setHorizonFilter] = useState<number>(7);

  const [loading, setLoading] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [skuRows, setSkuRows] = useState<DailySkuBranchSummaryRow[]>([]);
  const [categoryRows, setCategoryRows] = useState<DailyCategorySummaryRow[]>([]);
  const [cashRows, setCashRows] = useState<DailyCashSummaryRow[]>([]);
  const [stockLevels, setStockLevels] = useState<SkuStockSnapshot[]>([]);
  const [forecasts, setForecasts] = useState<ForecastRecord[]>([]);
  const [models, setModels] = useState<ModelRegistryRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<AnalyticsApiKeyRecord[]>([]);

  // Web Worker derived analytics state
  const [summary, setSummary] = useState<AnalyticsSummaryMetrics | null>(null);
  const [abcRows, setAbcRows] = useState<SkuAbcRankingRow[]>([]);
  const [riskRows, setRiskRows] = useState<ForecastRiskRow[]>([]);
  const [cashTrend, setCashTrend] = useState<CashTrendResult | null>(null);

  // Scoped API Key creation form state
  const [keyName, setKeyName] = useState<string>('GitHub Actions Forecast Runner');
  const [keyScopeRead, setKeyScopeRead] = useState<boolean>(true);
  const [keyScopeIngest, setKeyScopeIngest] = useState<boolean>(true);
  const [keyPlatformWide, setKeyPlatformWide] = useState<boolean>(false);
  const [keyBranchId, setKeyBranchId] = useState<string>('');
  const [keyExpiresDays, setKeyExpiresDays] = useState<number>(180);
  const [creatingKey, setCreatingKey] = useState<boolean>(false);
  const [revokingKeyId, setRevokingKeyId] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<boolean>(false);

  const workerClientRef = useRef<AnalyticsWorkerClient | null>(null);

  const normalizedRole = (actorRole || 'owner').toLowerCase();
  const canManageKeys =
    isAdmin || (!isReadOnlyRole && (normalizedRole === 'owner' || normalizedRole === 'admin'));
  const canRefreshAggregates =
    isAdmin ||
    (!isReadOnlyRole && normalizedRole !== 'auditor' && normalizedRole !== 'cashier');

  const effectiveTargetBusinessId = businessUid === '*' ? undefined : businessUid;

  useEffect(() => {
    const client = new AnalyticsWorkerClient();
    workerClientRef.current = client;
    return () => {
      client.dispose();
      workerClientRef.current = null;
    };
  }, []);

  const loadAnalyticsData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const canQueryBusinessRollups = Boolean(effectiveTargetBusinessId);
      const [aggRes, fcstRes, keysRes] = await Promise.all([
        canQueryBusinessRollups
          ? analyticsApi.getAggregates(
              sessionToken,
              {
                business_id: effectiveTargetBusinessId,
                branch_id: branchFilter.trim() || undefined,
                from_date: fromDate,
                to_date: toDate,
                limit: 300,
                include_stock: true,
              },
              staffHeaders
            )
          : Promise.resolve(null),
        canQueryBusinessRollups
          ? analyticsApi.getForecasts(
              sessionToken,
              {
                business_id: effectiveTargetBusinessId,
                branch_id: branchFilter.trim() || undefined,
                limit: 250,
              },
              staffHeaders
            )
          : Promise.resolve(null),
        canManageKeys
          ? analyticsApi
              .listApiKeys(
                sessionToken,
                isAdmin && businessUid === '*'
                  ? { scope: 'all' }
                  : { business_id: effectiveTargetBusinessId },
                staffHeaders
              )
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      const nextSkus = aggRes?.daily_sku_branch_summary || [];
      const nextCats = aggRes?.daily_category_summary || [];
      const nextCash = aggRes?.daily_cash_summary || [];
      const nextStock = aggRes?.stock_levels || [];
      const nextForecasts = fcstRes?.forecasts || [];
      const nextModels = fcstRes?.models || [];

      setSkuRows(nextSkus);
      setCategoryRows(nextCats);
      setCashRows(nextCash);
      setStockLevels(nextStock);
      setForecasts(nextForecasts);
      setModels(nextModels);
      if (keysRes) {
        setApiKeys(keysRes.api_keys || []);
      } else if (!canManageKeys) {
        setApiKeys([]);
      }

      const client = workerClientRef.current;
      if (client) {
        const msDiff = Math.max(
          1,
          Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000) + 1
        );
        const [sRes, abcRes, riskRes, cashRes] = await Promise.all([
          client.summarizeAggregates({
            skuRows: nextSkus,
            categoryRows: nextCats,
            cashRows: nextCash,
          }),
          client.rankSkusAbc(nextSkus, msDiff),
          client.evaluateForecastRisk(nextForecasts, nextStock),
          client.computeCashTrend(nextCash, nextForecasts),
        ]);
        setSummary(sRes);
        setAbcRows(abcRes);
        setRiskRows(riskRes);
        setCashTrend(cashRes);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load analytics rollups';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, [
    branchFilter,
    businessUid,
    canManageKeys,
    effectiveTargetBusinessId,
    fromDate,
    isAdmin,
    sessionToken,
    staffHeaders,
    toDate,
  ]);

  useEffect(() => {
    void loadAnalyticsData();
  }, [loadAnalyticsData]);

  const handleRefreshRollups = async () => {
    if (!canRefreshAggregates || !effectiveTargetBusinessId) return;
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const res = await analyticsApi.refreshAggregates(
        sessionToken,
        {
          business_id: effectiveTargetBusinessId,
          from_date: fromDate,
          to_date: toDate,
        },
        staffHeaders
      );
      onNotify?.(
        `Processed ${res.jobs_processed} queued analytics job(s) and backfilled ${res.events_backfilled} event(s).`,
        'ok'
      );
      await loadAnalyticsData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to refresh analytics rollups';
      setErrorMsg(msg);
      onNotify?.(msg, 'err');
    } finally {
      setRefreshing(false);
    }
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageKeys) return;
    const scopes: AnalyticsScope[] = [];
    if (keyScopeRead) scopes.push('analytics:read');
    if (keyScopeIngest) scopes.push('analytics:ingest');
    if (scopes.length === 0) {
      onNotify?.('Select at least one API key scope.', 'err');
      return;
    }
    if (!keyName.trim()) {
      onNotify?.('Enter a descriptive name for the analytics API key.', 'err');
      return;
    }

    setCreatingKey(true);
    try {
      const targetBiz = isAdmin && (keyPlatformWide || businessUid === '*') ? '*' : businessUid;
      const res = await analyticsApi.createApiKey(
        sessionToken,
        {
          business_id: targetBiz,
          branch_id: targetBiz === '*' ? null : keyBranchId.trim() || null,
          name: keyName.trim(),
          scopes,
          expires_in_days: keyExpiresDays,
        },
        staffHeaders
      );
      setRevealedToken(res.plaintext_token || null);
      setCopiedToken(false);
      onNotify?.(`Issued scoped analytics API key (${res.api_key.key_prefix}).`, 'ok');
      await loadAnalyticsData();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to issue API key', 'err');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    if (!canManageKeys) return;
    setRevokingKeyId(keyId);
    try {
      await analyticsApi.revokeApiKey(sessionToken, keyId, staffHeaders);
      onNotify?.('Revoked analytics API key.', 'ok');
      await loadAnalyticsData();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to revoke key', 'err');
    } finally {
      setRevokingKeyId(null);
    }
  };

  const handleCopyToken = async () => {
    if (!revealedToken || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(revealedToken);
      setCopiedToken(true);
    } catch {
      setCopiedToken(false);
    }
  };

  const filteredSkuRisks = useMemo(
    () =>
      riskRows.filter(
        (r) => r.entity_type === 'sku' && (horizonFilter <= 0 || r.horizon === horizonFilter)
      ),
    [riskRows, horizonFilter]
  );

  const filteredCategoryForecasts = useMemo(
    () =>
      forecasts.filter(
        (f) => f.entity_type === 'category' && (horizonFilter <= 0 || f.horizon === horizonFilter)
      ),
    [forecasts, horizonFilter]
  );

  const skuRiskMap = useMemo(() => {
    const map = new Map<string, ForecastRiskRow>();
    for (const r of filteredSkuRisks) {
      const k = `${r.branch_id}::${r.entity_id}`;
      if (!map.has(k)) map.set(k, r);
    }
    return map;
  }, [filteredSkuRisks]);

  const categoryRollups = useMemo(() => {
    const map = new Map<
      string,
      {
        category: string;
        qty_sold: number;
        qty_returned: number;
        revenue_minor: number;
        cogs_minor: number;
        gross_profit_minor: number;
      }
    >();
    for (const row of categoryRows) {
      const key = row.category || 'General';
      const cur = map.get(key) || {
        category: key,
        qty_sold: 0,
        qty_returned: 0,
        revenue_minor: 0,
        cogs_minor: 0,
        gross_profit_minor: 0,
      };
      cur.qty_sold += Number(row.qty_sold) || 0;
      cur.qty_returned += Number(row.qty_returned) || 0;
      cur.revenue_minor += Number(row.revenue_minor) || 0;
      cur.cogs_minor += Number(row.cogs_minor) || 0;
      cur.gross_profit_minor += Number(row.gross_profit_minor) || 0;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.revenue_minor - a.revenue_minor);
  }, [categoryRows]);

  const branchesSeen = useMemo(() => {
    const s = new Set<string>();
    for (const r of cashRows) if (r.branch_id) s.add(r.branch_id);
    for (const r of skuRows) if (r.branch_id) s.add(r.branch_id);
    return Array.from(s).sort();
  }, [cashRows, skuRows]);

  return (
    <div className="space-y-4">
      {/* Header & Controls Bar */}
      <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-[8px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] flex items-center justify-center">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Incremental Analytics &amp; ML Forecasting{shopName ? ` · ${shopName}` : ''}
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Reads pre-aggregated SKU, category &amp; cash rollups via bounded D1 queries; client aggregations run off-thread in Web Worker.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isReadOnlyRole && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#475569]">
                <Lock className="w-3 h-3" />
                Read-Only Auditor View
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadAnalyticsData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Reload
            </button>
            {canRefreshAggregates && effectiveTargetBusinessId && (
              <button
                type="button"
                onClick={() => void handleRefreshRollups()}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
              >
                <Activity className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Updating Rollups...' : 'Sync Pending Rollups'}
              </button>
            )}
          </div>
        </div>

        {/* Date, Branch & Horizon Filters */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F1F5F9] text-xs">
          <label className="flex items-center gap-1.5 text-[#475569] font-medium">
            <span>From</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
            />
          </label>
          <label className="flex items-center gap-1.5 text-[#475569] font-medium">
            <span>To</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
            />
          </label>
          <label className="flex items-center gap-1.5 text-[#475569] font-medium">
            <span>Branch</span>
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
            >
              <option value="">All Branches</option>
              {branchesSeen.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[#475569] font-medium">
            <span>Forecast Horizon</span>
            <select
              value={horizonFilter}
              onChange={(e) => setHorizonFilter(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
            >
              <option value={7}>7 Days</option>
              <option value={14}>14 Days</option>
              <option value={30}>30 Days</option>
              <option value={0}>All Horizons</option>
            </select>
          </label>
        </div>

        {/* Sub-navigation */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {[
            { id: 'overview' as const, label: 'Cash & Executive Summary', icon: TrendingUp },
            { id: 'skus' as const, label: `SKU ABC & Stockout Risk (${abcRows.length})`, icon: PackageCheck },
            { id: 'categories' as const, label: `Categories (${categoryRollups.length})`, icon: Layers },
            {
              id: 'models_keys' as const,
              label: canManageKeys ? 'ML Models & Scoped API Keys' : 'ML Model Registry',
              icon: canManageKeys ? KeyRound : Cpu,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] border text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#0F172A] border-[#0F172A] text-white'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-[8px] border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#B91C1C] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!effectiveTargetBusinessId && subTab !== 'models_keys' && (
        <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-6 text-center text-xs text-[#64748B]">
          Select a specific business above to inspect incremental SKU, category, and cash rollups, or switch to{' '}
          <button
            type="button"
            onClick={() => setSubTab('models_keys')}
            className="font-semibold text-[#0F5132] underline"
          >
            ML Models &amp; Scoped API Keys
          </button>{' '}
          to issue platform-wide forecasting keys.
        </div>
      )}

      {/* SUBTAB 1: CASH & EXECUTIVE OVERVIEW */}
      {subTab === 'overview' && effectiveTargetBusinessId && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                Incremental Revenue
              </p>
              <p className="mt-1 text-xl font-mono font-bold text-[#0F172A]">
                {fmtMinorKes(summary?.total_revenue_minor ?? 0)}
              </p>
              <p className="mt-1 text-[11px] text-[#64748B]">
                {summary?.total_transactions ?? 0} txn · {summary?.total_qty_sold ?? 0} units sold
              </p>
            </div>
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                Gross Profit &amp; Margin
              </p>
              <p className="mt-1 text-xl font-mono font-bold text-[#0F5132]">
                {fmtMinorKes(summary?.total_gross_profit_minor ?? 0)}
              </p>
              <p className="mt-1 text-[11px] text-[#64748B]">
                Margin {fmtPctBps(summary?.gross_margin_bps ?? 0)} · COGS {fmtMinorKes(summary?.total_cogs_minor ?? 0)}
              </p>
            </div>
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                Net Cash Flow
              </p>
              <p
                className={`mt-1 text-xl font-mono font-bold ${
                  (summary?.net_cash_flow_minor ?? 0) >= 0 ? 'text-[#0F5132]' : 'text-[#B91C1C]'
                }`}
              >
                {fmtMinorKes(summary?.net_cash_flow_minor ?? 0)}
              </p>
              <p className="mt-1 text-[11px] text-[#64748B]">
                In {fmtMinorKes(summary?.total_cash_inflow_minor ?? 0)} · Out{' '}
                {fmtMinorKes(summary?.total_cash_outflow_minor ?? 0)}
              </p>
            </div>
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                Catalogue &amp; Returns
              </p>
              <p className="mt-1 text-xl font-mono font-bold text-[#0F172A]">
                {summary?.active_sku_count ?? 0} SKUs
              </p>
              <p className="mt-1 text-[11px] text-[#64748B]">
                {summary?.active_category_count ?? 0} categories · {summary?.total_qty_returned ?? 0} returned
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Cash Trend & Forecast Band */}
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                  Daily Cash Flow &amp; Forecast Intervals (p10 / p50 / p90)
                </h4>
                <span className="text-[11px] font-mono text-[#64748B]">
                  Avg Net/Day: {fmtMinorKes(cashTrend?.avg_daily_net_minor ?? 0)}
                </span>
              </div>

              {cashTrend && cashTrend.forecast_band.length > 0 && (
                <div className="rounded-[8px] border border-[#D1FAE5] bg-[#ECFDF5] p-3 space-y-2">
                  <p className="text-[11px] font-bold text-[#0F5132]">
                    Projected Branch Net Cash Flow Bands
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 tabular-nums">
                    {cashTrend.forecast_band.slice(0, 3).map((b, idx) => (
                      <div
                        key={`${b.forecast_date}_${b.horizon}_${idx}`}
                        className="rounded-[6px] bg-white border border-[#A7F3D0] p-2.5"
                      >
                        <div className="text-[10px] font-semibold text-[#475569]">
                          {b.horizon}-Day ({b.forecast_date})
                        </div>
                        <div className="text-xs font-mono font-bold text-[#0F5132] mt-0.5">
                          p50: {fmtMinorKes(b.p50)}
                        </div>
                        <div className="text-[10px] font-mono text-[#64748B] mt-0.5">
                          p10 {fmtMinorKes(b.p10)} — p90 {fmtMinorKes(b.p90)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                      <th className="py-2 pr-3 font-semibold">Date</th>
                      <th className="py-2 pr-3 font-semibold text-right">Inflow</th>
                      <th className="py-2 pr-3 font-semibold text-right">Outflow</th>
                      <th className="py-2 pr-3 font-semibold text-right">Net Cash</th>
                      <th className="py-2 font-semibold text-right">7D Avg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(cashTrend?.daily_series || []).slice(-10).reverse().map((d) => (
                      <tr key={d.business_date} className="border-b border-[#F1F5F9]">
                        <td className="py-2 pr-3 font-mono text-[#0F172A]">{d.business_date}</td>
                        <td className="py-2 pr-3 text-right font-mono text-[#0F5132]">
                          {fmtMinorKes(d.inflow_minor)}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono text-[#B91C1C]">
                          {fmtMinorKes(d.outflow_minor)}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono font-semibold text-[#0F172A]">
                          {fmtMinorKes(d.net_cash_flow_minor)}
                        </td>
                        <td className="py-2 text-right font-mono text-[#64748B]">
                          {fmtMinorKes(d.rolling_7d_net_minor)}
                        </td>
                      </tr>
                    ))}
                    {(!cashTrend || cashTrend.daily_series.length === 0) && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-[#64748B]">
                          No daily cash summaries in this date window yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Top Categories */}
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                Top Performing Categories (Pre-Aggregated)
              </h4>
              <div className="space-y-2.5">
                {(summary?.top_categories || []).map((cat) => (
                  <div key={cat.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="font-semibold text-[#0F172A]">{cat.category}</span>
                      <span className="font-mono text-[#0F172A]">
                        {fmtMinorKes(cat.revenue_minor)} ({fmtPctBps(cat.share_bps)})
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-[4px] bg-[#F1F5F9] overflow-hidden">
                      <div
                        className="h-full bg-[#0F5132]"
                        style={{
                          width: `${Math.min(100, Math.max(2, Math.round(cat.share_bps / 100)))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
                {(!summary || summary.top_categories.length === 0) && (
                  <p className="py-8 text-center text-xs text-[#64748B]">
                    Post POS sales or commerce orders to populate incremental category summaries.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: SKU ABC & STOCKOUT FORECAST RISK */}
      {subTab === 'skus' && effectiveTargetBusinessId && (
        <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                SKU ABC Classification &amp; Demand Forecast Risk
              </h4>
              <p className="text-[11px] text-[#64748B]">
                ABC tiers computed in Web Worker from `daily_sku_branch_summary`; stockout risk compares current stock against p50/p90 forecast demand.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                  <th className="py-2 pr-3 font-semibold">ABC</th>
                  <th className="py-2 pr-3 font-semibold">SKU</th>
                  <th className="py-2 pr-3 font-semibold">Branch</th>
                  <th className="py-2 pr-3 font-semibold text-right">Sold</th>
                  <th className="py-2 pr-3 font-semibold text-right">Revenue</th>
                  <th className="py-2 pr-3 font-semibold text-right">Gross Profit</th>
                  <th className="py-2 pr-3 font-semibold text-right">Forecast (p10/p50/p90)</th>
                  <th className="py-2 font-semibold text-right">Stock Risk</th>
                </tr>
              </thead>
              <tbody>
                {abcRows.slice(0, 100).map((row) => {
                  const fc = skuRiskMap.get(`${row.branch_id}::${row.sku_id}`);
                  return (
                    <tr key={`${row.branch_id}_${row.sku_id}`} className="border-b border-[#F1F5F9]">
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${
                            row.abc_class === 'A'
                              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]'
                              : row.abc_class === 'B'
                                ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                                : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                          }`}
                        >
                          {row.abc_class}
                        </span>
                      </td>
                      <td className="py-2 pr-3">
                        <div className="font-semibold text-[#0F172A]">{row.sku_name}</div>
                        <div className="text-[10px] text-[#64748B]">
                          {row.category} · <span className="font-mono">{row.sku_id}</span>
                        </div>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[#475569]">{row.branch_id}</td>
                      <td className="py-2 pr-3 text-right font-mono">{row.qty_sold}</td>
                      <td className="py-2 pr-3 text-right font-mono font-semibold text-[#0F172A]">
                        {fmtMinorKes(row.revenue_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-[#0F5132]">
                        {fmtMinorKes(row.gross_profit_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-[11px] text-[#334155]">
                        {fc ? `${fc.p10} / ${fc.p50} / ${fc.p90}` : '—'}
                      </td>
                      <td className="py-2 text-right">
                        {fc ? (
                          <span
                            className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${
                              fc.risk_level === 'CRITICAL'
                                ? 'bg-red-50 border-red-200 text-[#B91C1C]'
                                : fc.risk_level === 'WATCH'
                                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                                  : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]'
                            }`}
                          >
                            {fc.risk_level}
                            {fc.stock_on_hand !== null ? ` (${fc.stock_on_hand} on hand)` : ''}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#94A3B8]">No forecast</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {abcRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#64748B]">
                      No SKU branch rollups found for the selected period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 3: CATEGORY ROLLUPS & FORECASTS */}
      {subTab === 'categories' && effectiveTargetBusinessId && (
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
              Category Revenue, COGS &amp; Gross Margin Rollup
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-2 pr-3 font-semibold">Category</th>
                    <th className="py-2 pr-3 font-semibold text-right">Qty Sold</th>
                    <th className="py-2 pr-3 font-semibold text-right">Returned</th>
                    <th className="py-2 pr-3 font-semibold text-right">Revenue</th>
                    <th className="py-2 pr-3 font-semibold text-right">COGS</th>
                    <th className="py-2 font-semibold text-right">Gross Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {categoryRollups.map((cat) => (
                    <tr key={cat.category} className="border-b border-[#F1F5F9]">
                      <td className="py-2 pr-3 font-semibold text-[#0F172A]">{cat.category}</td>
                      <td className="py-2 pr-3 text-right font-mono">{cat.qty_sold}</td>
                      <td className="py-2 pr-3 text-right font-mono text-[#64748B]">
                        {cat.qty_returned}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono font-semibold text-[#0F172A]">
                        {fmtMinorKes(cat.revenue_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-[#475569]">
                        {fmtMinorKes(cat.cogs_minor)}
                      </td>
                      <td className="py-2 text-right font-mono text-[#0F5132]">
                        {fmtMinorKes(cat.gross_profit_minor)}
                      </td>
                    </tr>
                  ))}
                  {categoryRollups.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#64748B]">
                        No category rollups in the selected period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {filteredCategoryForecasts.length > 0 && (
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                Category Revenue Quantile Forecasts
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                      <th className="py-2 pr-3 font-semibold">Category</th>
                      <th className="py-2 pr-3 font-semibold">Branch</th>
                      <th className="py-2 pr-3 font-semibold">Horizon</th>
                      <th className="py-2 pr-3 font-semibold text-right">p10 (Conservative)</th>
                      <th className="py-2 pr-3 font-semibold text-right">p50 (Median)</th>
                      <th className="py-2 font-semibold text-right">p90 (Upside)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCategoryForecasts.map((f) => (
                      <tr key={f.id} className="border-b border-[#F1F5F9]">
                        <td className="py-2 pr-3 font-semibold text-[#0F172A]">{f.entity_id}</td>
                        <td className="py-2 pr-3 font-mono text-[#475569]">{f.branch_id}</td>
                        <td className="py-2 pr-3 font-mono text-[#475569]">
                          {f.horizon}d ({f.forecast_date})
                        </td>
                        <td className="py-2 pr-3 text-right font-mono text-[#64748B]">
                          {fmtMinorKes(f.p10)}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono font-bold text-[#0F5132]">
                          {fmtMinorKes(f.p50)}
                        </td>
                        <td className="py-2 text-right font-mono text-[#334155]">
                          {fmtMinorKes(f.p90)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: ML MODEL REGISTRY & SCOPED API KEYS */}
      {subTab === 'models_keys' && (
        <div className="space-y-4">
          {/* Model Registry */}
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                  Forecasting Model Registry
                </h4>
                <p className="text-[11px] text-[#64748B]">
                  Registered model versions, training date ranges, hyperparameters, and walk-forward validation metrics posted via `/api/v2/analytics/ingest`.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-2 pr-3 font-semibold">Model ID &amp; Version</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 pr-3 font-semibold">Trained Range</th>
                    <th className="py-2 pr-3 font-semibold">Validation Metrics</th>
                    <th className="py-2 font-semibold">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((m) => {
                    const metrics = safeParseJsonObj(m.validation_metrics_json);
                    return (
                      <tr key={m.id} className="border-b border-[#F1F5F9]">
                        <td className="py-2 pr-3">
                          <div className="font-semibold text-[#0F172A]">{m.model_id}</div>
                          <div className="text-[10px] font-mono text-[#64748B]">v{m.version}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${
                              m.status === 'ACTIVE'
                                ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]'
                                : m.status === 'SHADOW'
                                  ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                            }`}
                          >
                            {m.status}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[#334155]">
                          {m.trained_on_start} → {m.trained_on_end}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-[#334155]">
                          {Object.keys(metrics).length > 0
                            ? `MAE ${String(metrics.mae ?? '—')} · MAPE ${String(metrics.mape ?? '—')} · Cov80 ${String(metrics.coverage_80 ?? '—')}`
                            : m.validation_metrics_json}
                        </td>
                        <td className="py-2 font-mono text-[11px] text-[#64748B]">
                          {m.created_at.slice(0, 10)}
                        </td>
                      </tr>
                    );
                  })}
                  {models.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#64748B]">
                        No ML models ingested yet. Issue a scoped API key below and run the GitHub Actions forecasting workflow.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Scoped API Key Management (Owner / Admin Only) */}
          {canManageKeys ? (
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-4">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                  Scoped Analytics API Keys (External Python Pipeline)
                </h4>
                <p className="text-[11px] text-[#64748B]">
                  Issue SHA-256 hashed keys (`X-Analytics-Key`) scoped strictly to `analytics:read` and/or `analytics:ingest` for GitHub Actions. Plaintext tokens are shown once at creation.
                </p>
              </div>

              {revealedToken && (
                <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#0F5132]">
                      New Analytics API Key (copy now — it cannot be retrieved again):
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyToken()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[#0F5132] bg-white text-[#0F5132] text-xs font-semibold"
                    >
                      {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedToken ? 'Copied' : 'Copy Token'}
                    </button>
                  </div>
                  <code className="block w-full p-2 rounded-[6px] bg-white border border-[#A7F3D0] font-mono text-xs text-[#0F172A] break-all select-all">
                    {revealedToken}
                  </code>
                </div>
              )}

              <form
                onSubmit={handleCreateApiKey}
                className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs"
              >
                <label className="space-y-1 sm:col-span-2">
                  <span className="block font-semibold text-[#334155]">Key Label</span>
                  <input
                    type="text"
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                    placeholder="e.g. Nightly Forecasting CI"
                    className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="block font-semibold text-[#334155]">Branch Scope (optional)</span>
                  <input
                    type="text"
                    value={keyBranchId}
                    onChange={(e) => setKeyBranchId(e.target.value)}
                    disabled={isAdmin && (keyPlatformWide || businessUid === '*')}
                    placeholder="All branches"
                    className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A] disabled:bg-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="block font-semibold text-[#334155]">Expires (days)</span>
                  <input
                    type="number"
                    min={1}
                    max={730}
                    value={keyExpiresDays}
                    onChange={(e) => setKeyExpiresDays(Math.max(1, Math.min(730, Number(e.target.value) || 180)))}
                    className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                  />
                </label>

                <button
                  type="submit"
                  disabled={creatingKey}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {creatingKey ? 'Issuing...' : 'Issue Key'}
                </button>

                <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center gap-4 pt-1">
                  <label className="inline-flex items-center gap-1.5 font-medium text-[#334155]">
                    <input
                      type="checkbox"
                      checked={keyScopeRead}
                      onChange={(e) => setKeyScopeRead(e.target.checked)}
                    />
                    <span>`analytics:read` (pull aggregates)</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 font-medium text-[#334155]">
                    <input
                      type="checkbox"
                      checked={keyScopeIngest}
                      onChange={(e) => setKeyScopeIngest(e.target.checked)}
                    />
                    <span>`analytics:ingest` (post forecasts &amp; models)</span>
                  </label>
                  {isAdmin && (
                    <label className="inline-flex items-center gap-1.5 font-semibold text-[#1D4ED8]">
                      <input
                        type="checkbox"
                        checked={keyPlatformWide || businessUid === '*'}
                        disabled={businessUid === '*'}
                        onChange={(e) => setKeyPlatformWide(e.target.checked)}
                      />
                      <span>Platform-wide (`*`) key for multi-tenant CI</span>
                    </label>
                  )}
                </div>
              </form>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                      <th className="py-2 pr-3 font-semibold">Name &amp; Prefix</th>
                      <th className="py-2 pr-3 font-semibold">Tenancy</th>
                      <th className="py-2 pr-3 font-semibold">Scopes</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 pr-3 font-semibold">Last Used</th>
                      <th className="py-2 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apiKeys.map((k) => (
                      <tr key={k.id} className="border-b border-[#F1F5F9]">
                        <td className="py-2 pr-3">
                          <div className="font-semibold text-[#0F172A]">{k.name}</div>
                          <div className="text-[10px] font-mono text-[#64748B]">{k.key_prefix}</div>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[#334155]">
                          {k.business_id}
                          {k.branch_id ? ` / ${k.branch_id}` : ''}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-[#334155]">
                          {k.scopes.join(', ')}
                        </td>
                        <td className="py-2 pr-3">
                          {k.active && !k.revoked_at ? (
                            <span className="inline-block px-2 py-0.5 rounded-[5px] border border-[#A7F3D0] bg-[#ECFDF5] text-[10px] font-bold text-[#0F5132]">
                              ACTIVE
                            </span>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded-[5px] border border-red-200 bg-red-50 text-[10px] font-bold text-[#B91C1C]">
                              REVOKED
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-[#64748B]">
                          {k.last_used_at ? k.last_used_at.slice(0, 16).replace('T', ' ') : 'Never'}
                        </td>
                        <td className="py-2 text-right">
                          {k.active && !k.revoked_at ? (
                            <button
                              type="button"
                              disabled={revokingKeyId === k.id}
                              onClick={() => void handleRevokeKey(k.id)}
                              className="px-2.5 py-1 rounded-[6px] border border-red-200 bg-red-50 text-[#B91C1C] text-[11px] font-semibold disabled:opacity-50"
                            >
                              {revokingKeyId === k.id ? 'Revoking...' : 'Revoke'}
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#94A3B8]">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {apiKeys.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-[#64748B]">
                          No analytics API keys issued yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 flex items-center gap-2.5 text-xs text-[#475569]">
              <ShieldAlert className="w-4 h-4 text-[#64748B] shrink-0" />
              <span>
                Scoped Analytics API Key management is restricted to Business Owners and Platform Admins.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
