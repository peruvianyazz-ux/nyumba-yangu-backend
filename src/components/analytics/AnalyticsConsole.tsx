import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Calendar,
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
  Tag,
  TrendingUp,
} from 'lucide-react';
import { AnalyticsWorkerClient } from '../../analytics/client.ts';
import { analyticsApi } from '../../lib/analyticsApi.ts';
import type { ComplianceStaffHeaders } from '../../lib/complianceApi.ts';
import { PricingCustomerAnalyticsPanel } from './PricingCustomerAnalyticsPanel.tsx';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from '../modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from '../modelGovernance/useGovernedFigures.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../../shared/modelGovernance/types.ts';
import type {
  AnalyticsApiKeyRecord,
  AnalyticsScope,
  AnalyticsSummaryMetrics,
  CalendarRuleEventType,
  CashTrendResult,
  ClientForecastSuiteResult,
  DailyCashSummaryRow,
  DailyCategorySummaryRow,
  DailySkuBranchSummaryRow,
  ForecastCalendarRuleRecord,
  ForecastGranularity,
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

type AnalyticsSubTab =
  | 'overview'
  | 'forecasts_calendar'
  | 'skus'
  | 'categories'
  | 'pricing_customers'
  | 'models_keys';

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
  const [calendarRules, setCalendarRules] = useState<ForecastCalendarRuleRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<AnalyticsApiKeyRecord[]>([]);

  // Web Worker derived analytics state
  const [summary, setSummary] = useState<AnalyticsSummaryMetrics | null>(null);
  const [abcRows, setAbcRows] = useState<SkuAbcRankingRow[]>([]);
  const [riskRows, setRiskRows] = useState<ForecastRiskRow[]>([]);
  const [cashTrend, setCashTrend] = useState<CashTrendResult | null>(null);
  const [tsForecastSuite, setTsForecastSuite] = useState<ClientForecastSuiteResult | null>(null);

  // Prediction interval view filters
  const [granularityFilter, setGranularityFilter] = useState<ForecastGranularity>('day');
  const [dimensionFilter, setDimensionFilter] = useState<
    'all' | 'business' | 'branch' | 'category' | 'sku'
  >('all');
  const [forecastSource, setForecastSource] = useState<'worker_ts' | 'persisted_d1'>('worker_ts');

  // Effective-dated Kenyan calendar rule form state
  const [ruleEventType, setRuleEventType] = useState<CalendarRuleEventType>('school_term');
  const [ruleName, setRuleName] = useState<string>('');
  const [ruleFrom, setRuleFrom] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [ruleTo, setRuleTo] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [ruleWeight, setRuleWeight] = useState<string>('1.0');
  const [savingRule, setSavingRule] = useState<boolean>(false);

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
      const [aggRes, fcstRes, calRes, keysRes] = await Promise.all([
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
                limit: 300,
              },
              staffHeaders
            )
          : Promise.resolve(null),
        canQueryBusinessRollups
          ? analyticsApi
              .listCalendarRules(
                sessionToken,
                { business_id: effectiveTargetBusinessId },
                staffHeaders
              )
              .catch(() => null)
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
      const nextRules = calRes?.calendar_rules || [];

      setSkuRows(nextSkus);
      setCategoryRows(nextCats);
      setCashRows(nextCash);
      setStockLevels(nextStock);
      setForecasts(nextForecasts);
      setModels(nextModels);
      setCalendarRules(nextRules);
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
        const [sRes, abcRes, riskRes, cashRes, tsRes] = await Promise.all([
          client.summarizeAggregates({
            skuRows: nextSkus,
            categoryRows: nextCats,
            cashRows: nextCash,
          }),
          client.rankSkusAbc(nextSkus, msDiff),
          client.evaluateForecastRisk(nextForecasts, nextStock),
          client.computeCashTrend(nextCash, nextForecasts),
          client.runTsForecasts({
            skuRows: nextSkus,
            categoryRows: nextCats,
            stockLevels: nextStock,
            calendarRules: nextRules,
            horizonDays: horizonFilter > 0 ? horizonFilter : 30,
            maxSkus: 15,
          }),
        ]);
        setSummary(sRes);
        setAbcRows(abcRes);
        setRiskRows(riskRes);
        setCashTrend(cashRes);
        setTsForecastSuite(tsRes);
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
    horizonFilter,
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

  const handleSaveCalendarRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRefreshAggregates || !effectiveTargetBusinessId) return;
    if (!ruleName.trim()) {
      onNotify?.('Enter a name for the calendar event rule.', 'err');
      return;
    }
    if (!ruleFrom) {
      onNotify?.('Select an effective start date.', 'err');
      return;
    }
    const weightNum = Number(ruleWeight);
    if (!Number.isFinite(weightNum) || weightNum <= 0 || weightNum > 10) {
      onNotify?.('Weight must be between 0.1 and 10.', 'err');
      return;
    }
    setSavingRule(true);
    try {
      await analyticsApi.upsertCalendarRule(
        sessionToken,
        {
          business_id: effectiveTargetBusinessId,
          branch_id: branchFilter.trim() || 'all',
          event_type: ruleEventType,
          name: ruleName.trim(),
          effective_from: ruleFrom,
          effective_to: ruleTo && ruleTo >= ruleFrom ? ruleTo : ruleFrom,
          weight: weightNum,
          verification_status: 'NEEDS_VERIFICATION',
        },
        staffHeaders
      );
      setRuleName('');
      onNotify?.('Saved effective-dated Kenyan calendar rule.', 'ok');
      await loadAnalyticsData();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save calendar rule', 'err');
    } finally {
      setSavingRule(false);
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

  const governedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    const list: UpsertFigureProvenanceInput[] = [];
    const branchScope = branchFilter.trim() || '__consolidated__';
    if (summary) {
      list.push({
        branch_id: branchScope,
        domain: 'forecast',
        figure_key: 'analytics_net_cash_flow',
        figure_label: 'Incremental Net Cash Flow',
        point_value_text: fmtMinorKes(summary.net_cash_flow_minor),
        point_value_minor: summary.net_cash_flow_minor,
        unit: 'KES',
        data_provenance: {
          sources: ['daily_cash_summary', 'daily_sku_branch_summary'],
          sample_count: cashRows.length,
          date_range: `${fromDate}..${toDate}`,
          completeness_bps: cashRows.length > 0 ? 10000 : 0,
        },
        model_id: 'incremental_cash_rollup',
        model_version: 'v1',
        baseline_model_id: 'moving_average_7d',
        calculation_date: toDate,
        training_window_start: fromDate,
        training_window_end: toDate,
        validation_metrics: { cash_rows: cashRows.length, transactions: summary.total_transactions },
        known_limitations: ['Reflects posted POS/commerce receipts and GL cash summaries in window.'],
        inputs: [
          { name: 'Cash Inflow', value_text: fmtMinorKes(summary.total_cash_inflow_minor), source: 'daily_cash_summary' },
          { name: 'Cash Outflow', value_text: fmtMinorKes(summary.total_cash_outflow_minor), source: 'daily_cash_summary' },
          { name: 'Transactions', value_text: String(summary.total_transactions), source: 'daily_sku_branch_summary' },
        ],
      });
    }
    if (cashTrend) {
      for (const b of cashTrend.forecast_band.slice(0, 3)) {
        list.push({
          branch_id: branchScope,
          domain: 'forecast',
          figure_key: `analytics_cash_band_${b.horizon}d`,
          figure_label: `${b.horizon}-Day Net Cash Flow Forecast`,
          point_value_text: fmtMinorKes(b.p50),
          point_value_minor: b.p50,
          unit: 'KES',
          ci_lower_text: fmtMinorKes(b.p10),
          ci_upper_text: fmtMinorKes(b.p90),
          confidence_level_bps: 8000,
          data_provenance: {
            sources: ['daily_cash_summary', 'forecasts'],
            sample_count: cashTrend.daily_series.length,
            date_range: `${fromDate}..${toDate}`,
          },
          model_id: 'cash_trend_quantile_band',
          model_version: 'v1',
          baseline_model_id: 'moving_average_7d',
          calculation_date: toDate,
          training_window_start: fromDate,
          training_window_end: toDate,
          validation_metrics: { avg_daily_net_minor: cashTrend.avg_daily_net_minor },
          known_limitations: ['Assumes short-horizon persistence of recent daily inflow/outflow variance.'],
          inputs: [
            { name: 'Horizon Days', value_text: `${b.horizon} days`, role: 'horizon' },
            { name: 'Target Date', value_text: b.forecast_date, role: 'target_date' },
            { name: 'Avg Daily Net', value_text: fmtMinorKes(cashTrend.avg_daily_net_minor), source: 'daily_cash_summary' },
          ],
        });
      }
    }
    for (const s of (tsForecastSuite?.series_summaries || []).slice(0, 8)) {
      list.push({
        branch_id: s.branch_id || branchScope,
        domain: 'forecast',
        figure_key: `ts_forecast_${s.entity_type}_${s.entity_id}`,
        figure_label: `${s.entity_label || s.entity_id} (${s.entity_type.toUpperCase()} Forecast)`,
        point_value_text: `${(s.backtest_wape * 100).toFixed(1)}% WAPE`,
        unit: 'bps',
        data_provenance: {
          sources: ['daily_sku_branch_summary', 'daily_category_summary', 'daily_cash_summary', 'forecast_calendar_rules'],
          sample_count: s.history_days,
          date_range: `${fromDate}..${toDate}`,
        },
        model_id: s.selected_model,
        model_version: 'ts_worker_v1',
        baseline_model_id: 'moving_average_7d',
        calculation_date: toDate,
        training_window_start: fromDate,
        training_window_end: toDate,
        validation_metrics: {
          wape_bps: Math.round(s.backtest_wape * 10000),
          mape_bps: Math.round(s.backtest_mape * 10000),
          history_days: s.history_days,
          stockout_days_corrected: s.stockout_days_corrected,
        },
        known_limitations: [
          'Stockout days imputed from neighbor uncensored demand.',
          'Auto-falls back to 7-day moving average when monthly backtest WAPE degrades.',
        ],
        inputs: [
          { name: 'History Window', value_text: `${s.history_days} days`, source: 'daily_rollups' },
          { name: 'Stockout Imputations', value_text: `${s.stockout_days_corrected} days`, role: 'cleaning' },
          { name: 'Selected Model', value_text: s.selected_model, role: 'tournament_winner' },
        ],
      });
    }
    return list;
  }, [summary, cashTrend, tsForecastSuite, branchFilter, cashRows.length, fromDate, toDate]);

  const { openAbout, drawerProps } = useGovernedFigures(
    {
      sessionToken,
      businessUid: effectiveTargetBusinessId || businessUid,
      staffHeaders,
      isReadOnlyRole,
      onNotify,
    },
    governedFigures
  );

  const filteredWorkerIntervals = useMemo(() => {
    const rows = tsForecastSuite?.forecasts || [];
    return rows.filter((r) => {
      if (r.granularity !== granularityFilter) return false;
      if (dimensionFilter !== 'all' && r.entity_type !== dimensionFilter) return false;
      return true;
    });
  }, [tsForecastSuite, granularityFilter, dimensionFilter]);

  const filteredPersistedIntervals = useMemo(() => {
    return forecasts.filter((f) => {
      const g = f.granularity || 'day';
      if (g !== granularityFilter) return false;
      if (dimensionFilter !== 'all' && f.entity_type !== dimensionFilter) return false;
      return true;
    });
  }, [forecasts, granularityFilter, dimensionFilter]);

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
              <Allow need="reports.view"><button
                type="button"
                onClick={() => void handleRefreshRollups()}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
              >
                <Activity className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Updating Rollups...' : 'Sync Pending Rollups'}
              </button></Allow>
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
            <MazeSelect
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
            </MazeSelect>
          </label>
          <label className="flex items-center gap-1.5 text-[#475569] font-medium">
            <span>Forecast Horizon</span>
            <MazeSelect
              value={horizonFilter}
              onChange={(e) => setHorizonFilter(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
            >
              <option value={7}>7 Days</option>
              <option value={14}>14 Days</option>
              <option value={30}>30 Days</option>
              <option value={0}>All Horizons</option>
            </MazeSelect>
          </label>
        </div>

        {/* Sub-navigation */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {[
            { id: 'overview' as const, label: 'Cash & Executive Summary', icon: TrendingUp },
            {
              id: 'forecasts_calendar' as const,
              label: `Forecast Intervals & Calendar (${tsForecastSuite?.series_summaries.length ?? 0})`,
              icon: Calendar,
            },
            { id: 'skus' as const, label: `SKU ABC & Stockout Risk (${abcRows.length})`, icon: PackageCheck },
            { id: 'categories' as const, label: `Categories (${categoryRollups.length})`, icon: Layers },
            {
              id: 'pricing_customers' as const,
              label: 'Pricing, Bundles, CLV & ABC-XYZ',
              icon: Tag,
            },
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

      {/* SUBTAB: PRICING, BUNDLES, CLV & ABC-XYZ */}
      {subTab === 'pricing_customers' && effectiveTargetBusinessId && (
        <PricingCustomerAnalyticsPanel
          sessionToken={sessionToken}
          businessUid={effectiveTargetBusinessId}
          branchId={branchFilter.trim() || undefined}
          fromDate={fromDate}
          toDate={toDate}
          actorRole={actorRole}
          staffHeaders={staffHeaders}
          isReadOnlyRole={isReadOnlyRole}
          isAdmin={isAdmin}
          onNotify={onNotify}
        />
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
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                  Net Cash Flow
                </p>
                {summary && (
                  <AboutNumberTrigger
                    compact
                    onClick={() =>
                      openAbout({
                        figure_key: 'analytics_net_cash_flow',
                        figure_label: 'Incremental Net Cash Flow',
                        domain: 'forecast',
                        branch_id: branchFilter.trim() || '__consolidated__',
                        point_value_text: fmtMinorKes(summary.net_cash_flow_minor),
                        point_value_minor: summary.net_cash_flow_minor,
                        unit: 'KES',
                        data_provenance: {
                          sources: ['daily_cash_summary', 'daily_sku_branch_summary'],
                          sample_count: cashRows.length,
                          date_range: `${fromDate}..${toDate}`,
                        },
                        model_id: 'incremental_cash_rollup',
                        model_version: 'v1',
                        baseline_model_id: 'moving_average_7d',
                        calculation_date: toDate,
                        training_window_start: fromDate,
                        training_window_end: toDate,
                        validation_metrics: { cash_rows: cashRows.length },
                        known_limitations: [
                          'Reflects posted POS/commerce receipts and GL cash summaries in selected range.',
                        ],
                        inputs: [
                          { name: 'Total Inflow', value_text: fmtMinorKes(summary.total_cash_inflow_minor), source: 'daily_cash_summary' },
                          { name: 'Total Outflow', value_text: fmtMinorKes(summary.total_cash_outflow_minor), source: 'daily_cash_summary' },
                        ],
                      })
                    }
                  />
                )}
              </div>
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
                        <div className="flex items-center justify-between gap-1">
                          <div className="text-[10px] font-semibold text-[#475569]">
                            {b.horizon}-Day ({b.forecast_date})
                          </div>
                          <AboutNumberTrigger
                            compact
                            onClick={() =>
                              openAbout({
                                figure_key: `analytics_cash_band_${b.horizon}d`,
                                figure_label: `${b.horizon}-Day Net Cash Flow Forecast (${b.forecast_date})`,
                                domain: 'forecast',
                                branch_id: branchFilter.trim() || '__consolidated__',
                                point_value_text: fmtMinorKes(b.p50),
                                point_value_minor: b.p50,
                                unit: 'KES',
                                ci_lower_text: fmtMinorKes(b.p10),
                                ci_upper_text: fmtMinorKes(b.p90),
                                confidence_level_bps: 8000,
                                data_provenance: {
                                  sources: ['daily_cash_summary', 'forecasts'],
                                  sample_count: cashTrend.daily_series.length,
                                  date_range: `${fromDate}..${toDate}`,
                                },
                                model_id: 'cash_trend_quantile_band',
                                model_version: 'v1',
                                baseline_model_id: 'moving_average_7d',
                                calculation_date: toDate,
                                training_window_start: fromDate,
                                training_window_end: toDate,
                                validation_metrics: { avg_daily_net_minor: cashTrend.avg_daily_net_minor },
                                known_limitations: ['Assumes short-horizon persistence of daily inflow/outflow variance.'],
                                inputs: [
                                  { name: 'Horizon', value_text: `${b.horizon} days`, role: 'horizon' },
                                  { name: 'Avg Daily Net', value_text: fmtMinorKes(cashTrend.avg_daily_net_minor), source: 'daily_cash_summary' },
                                ],
                              })
                            }
                          />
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

      {/* SUBTAB 2: PREDICTION INTERVALS, BACKTEST SELECTION & KENYAN CALENDAR RULES */}
      {subTab === 'forecasts_calendar' && effectiveTargetBusinessId && (
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                  Sales Prediction Intervals (p10 / p50 / p90) &amp; Rolling-Origin Backtest Selection
                </h4>
                <p className="text-[11px] text-[#64748B]">
                  Evaluates Moving Average, WMA, SES, Double ES, Holt-Winters, Seasonal Naive &amp; Kenyan Calendar Regression in Web Worker with stockout demand correction, or inspects Python SARIMA / Prophet-style / GBDT champion forecasts persisted in D1.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="inline-flex rounded-[7px] border border-[#CBD5E1] overflow-hidden">
                  {(['day', 'week', 'month'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGranularityFilter(g)}
                      className={`px-2.5 py-1 font-semibold capitalize ${
                        granularityFilter === g
                          ? 'bg-[#0F172A] text-white'
                          : 'bg-white text-[#475569] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <MazeSelect
                  value={dimensionFilter}
                  onChange={(e) =>
                    setDimensionFilter(
                      e.target.value as 'all' | 'business' | 'branch' | 'category' | 'sku'
                    )
                  }
                  className="px-2.5 py-1 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                >
                  <option value="all">All Dimensions</option>
                  <option value="business">Business Total</option>
                  <option value="branch">Per Branch</option>
                  <option value="category">Per Category</option>
                  <option value="sku">Per SKU</option>
                </MazeSelect>
                <MazeSelect
                  value={forecastSource}
                  onChange={(e) =>
                    setForecastSource(e.target.value as 'worker_ts' | 'persisted_d1')
                  }
                  className="px-2.5 py-1 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                >
                  <option value="worker_ts">Live TypeScript Backtest (Web Worker)</option>
                  <option value="persisted_d1">Persisted Cloud Forecasts (Python + TS)</option>
                </MazeSelect>
              </div>
            </div>

            {forecastSource === 'worker_ts' ? (
              <div className="space-y-4">
                {/* Backtest Model Selection Summary */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                        <th className="py-2 pr-3 font-semibold">Dimension</th>
                        <th className="py-2 pr-3 font-semibold">Entity</th>
                        <th className="py-2 pr-3 font-semibold">Branch</th>
                        <th className="py-2 pr-3 font-semibold">Selected Model</th>
                        <th className="py-2 pr-3 font-semibold text-right">WAPE</th>
                        <th className="py-2 pr-3 font-semibold text-right">MAPE</th>
                        <th className="py-2 pr-3 font-semibold text-right">Stockout Days Imputed</th>
                        <th className="py-2 font-semibold text-right">History Days</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(tsForecastSuite?.series_summaries || [])
                        .filter(
                          (s) =>
                            dimensionFilter === 'all' || s.entity_type === dimensionFilter
                        )
                        .slice(0, 25)
                        .map((s) => (
                          <tr
                            key={`${s.entity_type}_${s.branch_id}_${s.entity_id}`}
                            className="border-b border-[#F1F5F9]"
                          >
                            <td className="py-2 pr-3 uppercase font-mono text-[10px] text-[#475569]">
                              {s.entity_type}
                            </td>
                            <td className="py-2 pr-3 font-semibold text-[#0F172A]">
                              {s.entity_label || s.entity_id}
                            </td>
                            <td className="py-2 pr-3 font-mono text-[#475569]">{s.branch_id}</td>
                            <td className="py-2 pr-3 font-mono text-[11px] text-[#0F5132]">
                              {s.selected_model}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono">
                              {(s.backtest_wape * 100).toFixed(1)}%
                            </td>
                            <td className="py-2 pr-3 text-right font-mono text-[#475569]">
                              {(s.backtest_mape * 100).toFixed(1)}%
                            </td>
                            <td className="py-2 pr-3 text-right font-mono">
                              {s.stockout_days_corrected}
                            </td>
                            <td className="py-2 text-right font-mono text-[#64748B]">
                              {s.history_days}
                            </td>
                          </tr>
                        ))}
                      {(!tsForecastSuite || tsForecastSuite.series_summaries.length === 0) && (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-[#64748B]">
                            Insufficient sales history in this window to run rolling-origin backtests.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Granular Prediction Interval Rows */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                        <th className="py-2 pr-3 font-semibold">Entity</th>
                        <th className="py-2 pr-3 font-semibold">Branch</th>
                        <th className="py-2 pr-3 font-semibold">Period ({granularityFilter})</th>
                        <th className="py-2 pr-3 font-semibold">Model</th>
                        <th className="py-2 pr-3 font-semibold text-right">p10 (Low)</th>
                        <th className="py-2 pr-3 font-semibold text-right">p50 (Median)</th>
                        <th className="py-2 pr-3 font-semibold text-right">p90 (High)</th>
                        <th className="py-2 font-semibold text-right">Explain</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredWorkerIntervals.slice(0, 60).map((row) => (
                        <tr
                          key={`${row.entity_type}_${row.branch_id}_${row.entity_id}_${row.granularity}_${row.period_key}`}
                          className="border-b border-[#F1F5F9]"
                        >
                          <td className="py-2 pr-3">
                            <span className="font-semibold text-[#0F172A]">
                              {row.entity_label || row.entity_id}
                            </span>{' '}
                            <span className="text-[10px] uppercase font-mono text-[#64748B]">
                              ({row.entity_type})
                            </span>
                          </td>
                          <td className="py-2 pr-3 font-mono text-[#475569]">{row.branch_id}</td>
                          <td className="py-2 pr-3 font-mono text-[#334155]">
                            {row.period_key}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px] text-[#0F5132]">
                            {row.selected_model}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-[#64748B]">
                            {row.is_monetary ? fmtMinorKes(row.p10) : `${row.p10} u`}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono font-bold text-[#0F5132]">
                            {row.is_monetary ? fmtMinorKes(row.p50) : `${row.p50} u`}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-[#0F172A]">
                            {row.is_monetary ? fmtMinorKes(row.p90) : `${row.p90} u`}
                          </td>
                          <td className="py-2 text-right">
                            <AboutNumberTrigger
                              compact
                              onClick={() => {
                                const fmtV = (v: number) => (row.is_monetary ? fmtMinorKes(v) : `${v} units`);
                                const payload: AboutThisNumberPayload = {
                                  figure_key: `ts_interval_${row.entity_type}_${row.entity_id}_${row.period_key}`,
                                  figure_label: `${row.entity_label || row.entity_id} Forecast (${row.period_key})`,
                                  domain: 'forecast',
                                  branch_id: row.branch_id || '__consolidated__',
                                  point_value_text: fmtV(row.p50),
                                  point_value_minor: row.is_monetary ? Math.round(row.p50) : null,
                                  unit: row.is_monetary ? 'KES' : 'units',
                                  ci_lower_text: fmtV(row.p10),
                                  ci_upper_text: fmtV(row.p90),
                                  confidence_level_bps: 8000,
                                  data_provenance: {
                                    sources: ['daily_sku_branch_summary', 'daily_category_summary', 'daily_cash_summary', 'forecast_calendar_rules'],
                                    date_range: `${fromDate}..${toDate}`,
                                  },
                                  model_id: row.selected_model,
                                  model_version: 'ts_worker_v1',
                                  baseline_model_id: 'moving_average_7d',
                                  calculation_date: toDate,
                                  training_window_start: fromDate,
                                  training_window_end: toDate,
                                  validation_metrics: { granularity: row.granularity },
                                  known_limitations: [
                                    'Stockout days corrected before smoothing.',
                                    'Falls back to 7-day moving average if monthly backtest degrades.',
                                  ],
                                  inputs: [
                                    { name: 'Entity', value_text: `${row.entity_type}:${row.entity_id}`, role: 'target' },
                                    { name: 'Period', value_text: `${row.period_key} (${row.granularity})`, role: 'horizon' },
                                    { name: 'Selected Model', value_text: row.selected_model, role: 'model' },
                                  ],
                                };
                                openAbout(payload);
                              }}
                            />
                          </td>
                        </tr>
                      ))}
                      {filteredWorkerIntervals.length === 0 && (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-[#64748B]">
                            No {granularityFilter}-level prediction intervals generated for this filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                      <th className="py-2 pr-3 font-semibold">Entity</th>
                      <th className="py-2 pr-3 font-semibold">Branch</th>
                      <th className="py-2 pr-3 font-semibold">Horizon ({granularityFilter})</th>
                      <th className="py-2 pr-3 font-semibold">Champion Model</th>
                      <th className="py-2 pr-3 font-semibold text-right">WAPE</th>
                      <th className="py-2 pr-3 font-semibold text-right">p10</th>
                      <th className="py-2 pr-3 font-semibold text-right">p50</th>
                      <th className="py-2 pr-3 font-semibold text-right">p90</th>
                      <th className="py-2 font-semibold text-right">Explain</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPersistedIntervals.slice(0, 60).map((f) => {
                      const isUnit = f.entity_type === 'sku';
                      return (
                        <tr key={f.id} className="border-b border-[#F1F5F9]">
                          <td className="py-2 pr-3 font-semibold text-[#0F172A]">
                            {f.entity_id}{' '}
                            <span className="text-[10px] uppercase font-mono text-[#64748B]">
                              ({f.entity_type})
                            </span>
                          </td>
                          <td className="py-2 pr-3 font-mono text-[#475569]">{f.branch_id}</td>
                          <td className="py-2 pr-3 font-mono text-[#334155]">
                            {f.horizon}d ({f.forecast_date})
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px] text-[#0F5132]">
                            {f.selected_model || f.model_id}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-[#475569]">
                            {f.backtest_wape != null
                              ? `${(Number(f.backtest_wape) * 100).toFixed(1)}%`
                              : '—'}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-[#64748B]">
                            {isUnit ? `${f.p10} u` : fmtMinorKes(f.p10)}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono font-bold text-[#0F5132]">
                            {isUnit ? `${f.p50} u` : fmtMinorKes(f.p50)}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono text-[#0F172A]">
                            {isUnit ? `${f.p90} u` : fmtMinorKes(f.p90)}
                          </td>
                          <td className="py-2 text-right">
                            <AboutNumberTrigger
                              compact
                              onClick={() => {
                                const fmtV = (v: number) => (isUnit ? `${v} units` : fmtMinorKes(v));
                                const payload: AboutThisNumberPayload = {
                                  figure_key: `d1_forecast_${f.entity_type}_${f.entity_id}_${f.forecast_date}`,
                                  figure_label: `${f.entity_id} Cloud Forecast (${f.forecast_date})`,
                                  domain: 'forecast',
                                  branch_id: f.branch_id || '__consolidated__',
                                  point_value_text: fmtV(f.p50),
                                  point_value_minor: isUnit ? null : Math.round(f.p50),
                                  unit: isUnit ? 'units' : 'KES',
                                  ci_lower_text: fmtV(f.p10),
                                  ci_upper_text: fmtV(f.p90),
                                  confidence_level_bps: 8000,
                                  data_provenance: {
                                    sources: ['forecasts', 'daily_sku_branch_summary', 'daily_cash_summary'],
                                    date_range: `${fromDate}..${toDate}`,
                                  },
                                  model_id: f.selected_model || f.model_id || 'sarima_champion',
                                  model_version: f.model_id || 'persisted_d1_v1',
                                  baseline_model_id: 'moving_average_7d',
                                  calculation_date: f.forecast_date || toDate,
                                  training_window_start: fromDate,
                                  training_window_end: toDate,
                                  validation_metrics: {
                                    wape_bps: f.backtest_wape != null ? Math.round(Number(f.backtest_wape) * 10000) : null,
                                    horizon_days: f.horizon,
                                  },
                                  known_limitations: [
                                    'Persisted forecast from scheduled Python/TS cloud runner; subject to monthly automated backtest checks.',
                                  ],
                                  inputs: [
                                    { name: 'Entity', value_text: `${f.entity_type}:${f.entity_id}`, role: 'target' },
                                    { name: 'Horizon', value_text: `${f.horizon}d (${f.forecast_date})`, role: 'horizon' },
                                    { name: 'Champion Model', value_text: f.selected_model || f.model_id, role: 'model' },
                                  ],
                                };
                                openAbout(payload);
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                    {filteredPersistedIntervals.length === 0 && (
                      <tr>
                        <td colSpan={9} className="py-6 text-center text-[#64748B]">
                          No persisted cloud forecasts found for this granularity/dimension.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Effective-Dated Kenyan Calendar Regressors */}
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                Effective-Dated Kenyan Calendar Features (Holidays, School Terms &amp; Month-End)
              </h4>
              <p className="text-[11px] text-[#64748B]">
                Calendar regressors are stored as effective-dated database rows (unverified seeds remain flagged as NEEDS_VERIFICATION until reviewed).
              </p>
            </div>

            {canRefreshAggregates && (
              <Allow need="branches.manage"><form
                onSubmit={handleSaveCalendarRule}
                className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end text-xs"
              >
                <label className="space-y-1">
                  <span className="block font-semibold text-[#334155]">Event Type</span>
                  <MazeSelect
                    value={ruleEventType}
                    onChange={(e) => setRuleEventType(e.target.value as CalendarRuleEventType)}
                    className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                  >
                    <option value="school_term">School Term</option>
                    <option value="public_holiday">Public Holiday</option>
                    <option value="month_end">Month-End Window</option>
                  </MazeSelect>
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className="block font-semibold text-[#334155]">Label</span>
                  <input
                    type="text"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="e.g. Term 1 Opening Window"
                    className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block font-semibold text-[#334155]">From</span>
                  <input
                    type="date"
                    value={ruleFrom}
                    onChange={(e) => setRuleFrom(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block font-semibold text-[#334155]">To</span>
                  <input
                    type="date"
                    value={ruleTo}
                    onChange={(e) => setRuleTo(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                  />
                </label>
                <div className="flex items-end gap-2">
                  <label className="space-y-1 flex-1">
                    <span className="block font-semibold text-[#334155]">Weight</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="10"
                      value={ruleWeight}
                      onChange={(e) => setRuleWeight(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={savingRule}
                    className="px-3 py-1.5 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold text-xs disabled:opacity-50"
                  >
                    {savingRule ? 'Saving...' : 'Add Rule'}
                  </button>
                </div>
              </form></Allow>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-2 pr-3 font-semibold">Event</th>
                    <th className="py-2 pr-3 font-semibold">Type</th>
                    <th className="py-2 pr-3 font-semibold">Effective Dates</th>
                    <th className="py-2 pr-3 font-semibold text-right">Weight</th>
                    <th className="py-2 font-semibold">Verification</th>
                  </tr>
                </thead>
                <tbody>
                  {calendarRules.map((r) => (
                    <tr key={r.id} className="border-b border-[#F1F5F9]">
                      <td className="py-2 pr-3 font-semibold text-[#0F172A]">{r.name}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#475569]">
                        {r.event_type}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[#334155]">
                        {r.effective_from} → {r.effective_to || r.effective_from}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{r.weight}</td>
                      <td className="py-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${
                            r.verification_status === 'VERIFIED'
                              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {r.verification_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {calendarRules.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[#64748B]">
                        No custom calendar rules saved yet; add effective-dated Kenyan school term or holiday windows above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: SKU ABC & STOCKOUT FORECAST RISK */}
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

              <Allow need="branches.manage"><form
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
              </form></Allow>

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
                            <Allow need="branches.manage"><button
                              type="button"
                              disabled={revokingKeyId === k.id}
                              onClick={() => void handleRevokeKey(k.id)}
                              className="px-2.5 py-1 rounded-[6px] border border-red-200 bg-red-50 text-[#B91C1C] text-[11px] font-semibold disabled:opacity-50"
                            >
                              {revokingKeyId === k.id ? 'Revoking...' : 'Revoke'}
                            </button></Allow>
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
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
