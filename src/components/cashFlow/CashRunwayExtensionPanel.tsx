import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  Cpu,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { CashFlowWorkerClient } from '../../cashFlow/client.ts';
import {
  fetchCashFlowInputs,
  getCashFlowRules,
  listCashFlowCommitments,
  listCashFlowSnapshots,
  saveCashFlowCommitment,
  saveCashFlowSnapshot,
  settleCashFlowCommitment,
  upsertCashFlowRule,
} from '../../lib/cashFlowApi.ts';
import { DEFAULT_FX_RATES_TO_KES } from '../../shared/erpAccounting.ts';
import type { ErpCurrencyCode } from '../../shared/types.ts';
import type {
  CashFlowBranchInputInfo,
  CashFlowCadence,
  CashFlowCommitmentCategory,
  CashFlowCommitmentRecord,
  CashFlowForecastResult,
  CashFlowPolicyBundle,
  CashFlowRuleKey,
  CashFlowRuleRecord,
  CashFlowSnapshotRecord,
} from '../../shared/cashFlow/types.ts';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from '../modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from '../modelGovernance/useGovernedFigures.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../../shared/modelGovernance/types.ts';

interface CashRunwayExtensionPanelProps {
  sessionToken?: string | null;
  businessUid: string;
  currency: ErpCurrencyCode;
  fallbackStartingCashMinor?: number;
  fallbackDailyInflowMinor?: number;
  fallbackDailyOutflowMinor?: number;
  isReadOnlyRole?: boolean;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type ExtensionTab = 'scenarios' | 'streams' | 'ar_learning' | 'branches' | 'commitments' | 'rules';

const COMMITMENT_CATEGORIES: ReadonlyArray<{
  value: CashFlowCommitmentCategory;
  label: string;
  defaultDirection: 'INFLOW' | 'OUTFLOW';
}> = [
  { value: 'RENT', label: 'Rent & Premises', defaultDirection: 'OUTFLOW' },
  { value: 'PAYROLL', label: 'Payroll & Wages', defaultDirection: 'OUTFLOW' },
  { value: 'TAX', label: 'Tax Remittance (KRA)', defaultDirection: 'OUTFLOW' },
  { value: 'LOAN_REPAYMENT', label: 'Loan Repayment', defaultDirection: 'OUTFLOW' },
  { value: 'UTILITIES', label: 'Utilities (Power / Water / Fibre)', defaultDirection: 'OUTFLOW' },
  { value: 'PLANNED_PURCHASE', label: 'Planned Purchase', defaultDirection: 'OUTFLOW' },
  { value: 'SUPPLIER_PAYMENT', label: 'Supplier Payment', defaultDirection: 'OUTFLOW' },
  { value: 'REFUND', label: 'Customer Refund Provision', defaultDirection: 'OUTFLOW' },
  { value: 'OTHER_INFLOW', label: 'Other Scheduled Inflow', defaultDirection: 'INFLOW' },
  { value: 'OTHER_OUTFLOW', label: 'Other Scheduled Outflow', defaultDirection: 'OUTFLOW' },
];

const CADENCE_OPTIONS: ReadonlyArray<{ value: CashFlowCadence; label: string }> = [
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'BIWEEKLY', label: 'Bi-Weekly' },
  { value: 'QUARTERLY', label: 'Quarterly' },
  { value: 'ONE_OFF', label: 'One-Off' },
];

function fmtMinorCurrency(minor: number, currency: ErpCurrencyCode): string {
  const rate = DEFAULT_FX_RATES_TO_KES[currency] || 1;
  const kes = (Number(minor) || 0) / 100;
  const val = rate > 0 ? kes / rate : kes;
  return `${currency} ${val.toLocaleString(undefined, {
    minimumFractionDigits: currency === 'KES' ? 0 : 2,
    maximumFractionDigits: currency === 'KES' ? 0 : 2,
  })}`;
}

function fmtBpsPct(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return 'Prior only';
  return `${(Number(bps) / 100).toFixed(1)}%`;
}

function probBadgeClass(bps: number): string {
  if (bps >= 4000) return 'bg-red-100 text-red-800 border-red-200';
  if (bps >= 1500) return 'bg-amber-100 text-amber-800 border-amber-200';
  if (bps > 0) return 'bg-sky-100 text-sky-800 border-sky-200';
  return 'bg-emerald-100 text-emerald-800 border-emerald-200';
}

function snapshotToForecast(snap: CashFlowSnapshotRecord): CashFlowForecastResult {
  return {
    ...snap.summary,
    business_id: snap.business_id,
    branch_id: snap.branch_id,
    as_of_date: snap.as_of_date,
    horizon_days: snap.horizon_days,
    starting_cash_minor: snap.starting_cash_minor,
    recommended_min_reserve_minor: snap.recommended_min_reserve_minor,
    reserve_gap_minor: snap.reserve_gap_minor,
    shortfall_prob_30d_bps: snap.shortfall_prob_30d_bps,
    shortfall_prob_60d_bps: snap.shortfall_prob_60d_bps,
    shortfall_prob_90d_bps: snap.shortfall_prob_90d_bps,
    estimated_shortage_date_base: snap.estimated_shortage_date_base,
    estimated_shortage_date_worst: snap.estimated_shortage_date_worst,
    estimated_shortage_date_expected: snap.estimated_shortage_date_expected,
    learned_collection_rates: snap.learned_collection_rates || [],
    daily_series: snap.daily_series || [],
  };
}

export const CashRunwayExtensionPanel: React.FC<CashRunwayExtensionPanelProps> = ({
  sessionToken,
  businessUid,
  currency,
  fallbackStartingCashMinor = 0,
  fallbackDailyInflowMinor = 0,
  fallbackDailyOutflowMinor = 0,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [branchScope, setBranchScope] = useState<string>('__consolidated__');
  const [branches, setBranches] = useState<CashFlowBranchInputInfo[]>([]);
  const [activeTab, setActiveTab] = useState<ExtensionTab>('scenarios');
  const [loading, setLoading] = useState<boolean>(false);
  const [computing, setComputing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [forecast, setForecast] = useState<CashFlowForecastResult | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [commitments, setCommitments] = useState<CashFlowCommitmentRecord[]>([]);
  const [rules, setRules] = useState<CashFlowRuleRecord[]>([]);
  const [policy, setPolicy] = useState<CashFlowPolicyBundle | null>(null);

  // Add commitment form state
  const [showAddCommitment, setShowAddCommitment] = useState<boolean>(false);
  const [newCategory, setNewCategory] = useState<CashFlowCommitmentCategory>('RENT');
  const [newTitle, setNewTitle] = useState<string>('');
  const [newCounterparty, setNewCounterparty] = useState<string>('');
  const [newAmountKes, setNewAmountKes] = useState<string>('');
  const [newCadence, setNewCadence] = useState<CashFlowCadence>('MONTHLY');
  const [newStartDate, setNewStartDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [newDueDay, setNewDueDay] = useState<string>('5');
  const [newProbabilityPct, setNewProbabilityPct] = useState<string>('100');
  const [savingCommitment, setSavingCommitment] = useState<boolean>(false);
  const [settlingId, setSettlingId] = useState<string | null>(null);

  // Rule inline edits
  const [ruleEdits, setRuleEdits] = useState<Record<string, string>>({});
  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);

  const workerRef = useRef<CashFlowWorkerClient | null>(null);
  useEffect(() => {
    const client = new CashFlowWorkerClient();
    workerRef.current = client;
    return () => {
      client.dispose();
      workerRef.current = null;
    };
  }, []);

  const computeAndPersist = useCallback(
    async (scope: string, persistSnapshot: boolean) => {
      if (!sessionToken) return;
      setComputing(true);
      setErrorMsg(null);
      try {
        const { dataset, rules: loadedRules } = await fetchCashFlowInputs(sessionToken, {
          branch_id: scope,
          horizon_days: 90,
        });
        setRules(loadedRules || []);
        setPolicy(dataset.policy);
        if (dataset.branches?.length) {
          setBranches(dataset.branches);
        }

        const enrichedDataset = {
          ...dataset,
          branches:
            dataset.branches.length === 1 &&
            dataset.branches[0].opening_cash_minor === 0 &&
            fallbackStartingCashMinor > 0
              ? [{ ...dataset.branches[0], opening_cash_minor: fallbackStartingCashMinor }]
              : dataset.branches,
          fallback_daily_inflow_minor: fallbackDailyInflowMinor,
          fallback_daily_outflow_minor: fallbackDailyOutflowMinor,
          simulation_trials: 600,
        };

        const client = workerRef.current || new CashFlowWorkerClient();
        const computed = await client.compute(enrichedDataset);
        setForecast(computed);

        if (persistSnapshot) {
          const saved = await saveCashFlowSnapshot(computed, sessionToken);
          setLastUpdatedAt(saved.updated_at);
          onNotify?.('90-day probabilistic cash-flow forecast updated and saved', 'ok');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to compute cash-flow forecast.';
        setErrorMsg(msg);
        onNotify?.(msg, 'err');
      } finally {
        setComputing(false);
      }
    },
    [
      sessionToken,
      fallbackStartingCashMinor,
      fallbackDailyInflowMinor,
      fallbackDailyOutflowMinor,
      onNotify,
    ]
  );

  const loadInitialState = useCallback(
    async (scope: string) => {
      if (!sessionToken) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const [snapRes, commRes, ruleRes] = await Promise.all([
          listCashFlowSnapshots(sessionToken, { branch_id: scope }).catch(() => ({
            snapshots: [] as CashFlowSnapshotRecord[],
          })),
          listCashFlowCommitments(sessionToken, { branch_id: scope }).catch(() => ({
            commitments: [] as CashFlowCommitmentRecord[],
          })),
          getCashFlowRules(sessionToken, { branch_id: scope }).catch(() => null),
        ]);

        setCommitments(commRes.commitments || []);
        if (ruleRes) {
          setRules(ruleRes.rules || []);
          setPolicy(ruleRes.policy);
        }

        if (snapRes.snapshots && snapRes.snapshots.length > 0) {
          const latest = snapRes.snapshots[0];
          setForecast(snapshotToForecast(latest));
          setLastUpdatedAt(latest.updated_at);
          // Populate branch picker list without recalculating heavy math
          const inputsPreview = await fetchCashFlowInputs(sessionToken, {
            branch_id: scope,
            horizon_days: 90,
          }).catch(() => null);
          if (inputsPreview?.dataset?.branches?.length) {
            setBranches(inputsPreview.dataset.branches);
          }
        } else {
          await computeAndPersist(scope, false);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load cash-flow engine.');
      } finally {
        setLoading(false);
      }
    },
    [sessionToken, computeAndPersist]
  );

  useEffect(() => {
    void loadInitialState(branchScope);
  }, [branchScope, businessUid, loadInitialState]);

  const governedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    if (!forecast) return [];
    const h90Snap =
      forecast.horizons?.find((h) => h.horizon_days === 90) ||
      forecast.horizons?.[forecast.horizons.length - 1];
    const calcDate = forecast.as_of_date || new Date().toISOString().slice(0, 10);
    const sources = [
      'erp_journals',
      'customer_invoices',
      'supplier_bills',
      'cash_flow_commitments',
      'cash_flow_rules',
    ];
    const limitations = [
      `Monte Carlo simulation across ${forecast.simulation_trials} trials using AR collection ageing priors.`,
      policy?.has_unverified_rules
        ? 'Effective-dated cash-flow policy includes NEEDS_VERIFICATION defaults.'
        : 'Cash-flow threshold rules verified.',
    ];

    return [
      {
        figure_key: `cf_shortfall_prob_${branchScope}`,
        figure_label: 'Cash Shortfall Probability (30d / 60d / 90d)',
        domain: 'cash_flow',
        branch_id: branchScope || '__consolidated__',
        point_value_text: `30d ${fmtBpsPct(forecast.shortfall_prob_30d_bps)} · 60d ${fmtBpsPct(forecast.shortfall_prob_60d_bps)} · 90d ${fmtBpsPct(forecast.shortfall_prob_90d_bps)}`,
        unit: 'bps',
        data_provenance: { sources, as_of_date: calcDate },
        model_id: 'cashflow_mc_ar_ageing_v1',
        model_version: 'cashflow_mc_v1',
        baseline_model_id: 'linear_net_burn_runway_v1',
        calculation_date: calcDate,
        training_window_start: calcDate,
        training_window_end: calcDate,
        validation_metrics: { simulation_trials: forecast.simulation_trials },
        known_limitations: limitations,
        inputs: [
          { name: 'Starting Cash', value_text: fmtMinorCurrency(forecast.starting_cash_minor, currency), role: 'initial_cash' },
          { name: '30d Shortfall Prob', value_text: fmtBpsPct(forecast.shortfall_prob_30d_bps), role: 'horizon_30d' },
          { name: '90d Shortfall Prob', value_text: fmtBpsPct(forecast.shortfall_prob_90d_bps), role: 'horizon_90d' },
        ],
      },
      {
        figure_key: `cf_recommended_reserve_${branchScope}`,
        figure_label: 'Recommended Minimum Cash Reserve',
        domain: 'cash_flow',
        branch_id: branchScope || '__consolidated__',
        point_value_text: fmtMinorCurrency(forecast.recommended_min_reserve_minor, currency),
        point_value_minor: forecast.recommended_min_reserve_minor,
        unit: currency,
        data_provenance: { sources, as_of_date: calcDate },
        model_id: 'cashflow_mc_ar_ageing_v1',
        model_version: 'cashflow_mc_v1',
        baseline_model_id: 'linear_net_burn_runway_v1',
        calculation_date: calcDate,
        training_window_start: calcDate,
        training_window_end: calcDate,
        validation_metrics: { reserve_gap_minor: forecast.reserve_gap_minor },
        known_limitations: limitations,
        inputs: [
          { name: 'Starting Cash', value_text: fmtMinorCurrency(forecast.starting_cash_minor, currency), role: 'actual' },
          { name: 'Reserve Gap', value_text: fmtMinorCurrency(forecast.reserve_gap_minor, currency), role: 'gap' },
        ],
      },
      {
        figure_key: `cf_closing_cash_90d_${branchScope}`,
        figure_label: '90-Day Closing Cash Projection',
        domain: 'cash_flow',
        branch_id: branchScope || '__consolidated__',
        point_value_text: fmtMinorCurrency(h90Snap?.base_closing_cash_minor ?? 0, currency),
        point_value_minor: h90Snap?.base_closing_cash_minor ?? 0,
        unit: currency,
        ci_lower_text: fmtMinorCurrency(h90Snap?.worst_closing_cash_minor ?? 0, currency),
        ci_upper_text: fmtMinorCurrency(h90Snap?.best_closing_cash_minor ?? 0, currency),
        confidence_level_bps: 8000,
        data_provenance: { sources, as_of_date: calcDate },
        model_id: 'cashflow_mc_ar_ageing_v1',
        model_version: 'cashflow_mc_v1',
        baseline_model_id: 'linear_net_burn_runway_v1',
        calculation_date: calcDate,
        training_window_start: calcDate,
        training_window_end: calcDate,
        validation_metrics: { simulation_trials: forecast.simulation_trials },
        known_limitations: limitations,
        inputs: [
          { name: 'Starting Cash', value_text: fmtMinorCurrency(forecast.starting_cash_minor, currency), role: 'initial_cash' },
          { name: 'Best Case', value_text: fmtMinorCurrency(h90Snap?.best_closing_cash_minor ?? 0, currency), role: 'upper_case' },
          { name: 'Worst Case', value_text: fmtMinorCurrency(h90Snap?.worst_closing_cash_minor ?? 0, currency), role: 'lower_case' },
        ],
      },
    ];
  }, [branchScope, currency, forecast, policy]);

  const { openAbout, drawerProps } = useGovernedFigures(
    { sessionToken, businessUid, isReadOnlyRole, onNotify },
    governedFigures
  );

  const handleCreateCommitment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken || isReadOnlyRole) return;
    const amountMinor = Math.round(Number(newAmountKes || 0) * 100);
    if (!newTitle.trim() || !Number.isFinite(amountMinor) || amountMinor <= 0) {
      onNotify?.('Enter a title and positive KES amount.', 'err');
      return;
    }
    const catMeta = COMMITMENT_CATEGORIES.find((c) => c.value === newCategory);
    setSavingCommitment(true);
    try {
      await saveCashFlowCommitment(
        {
          branch_id: branchScope,
          direction: catMeta?.defaultDirection || 'OUTFLOW',
          category: newCategory,
          title: newTitle.trim(),
          counterparty_name: newCounterparty.trim() || null,
          amount_minor: amountMinor,
          cadence: newCadence,
          start_date: newStartDate,
          due_day_of_month:
            newCadence === 'MONTHLY' || newCadence === 'QUARTERLY'
              ? Math.max(1, Math.min(31, Number(newDueDay || 1)))
              : null,
          probability_bps: Math.max(
            0,
            Math.min(10000, Math.round(Number(newProbabilityPct || 100) * 100))
          ),
        },
        sessionToken
      );
      setNewTitle('');
      setNewCounterparty('');
      setNewAmountKes('');
      setShowAddCommitment(false);
      const commRes = await listCashFlowCommitments(sessionToken, { branch_id: branchScope });
      setCommitments(commRes.commitments || []);
      await computeAndPersist(branchScope, true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save commitment.', 'err');
    } finally {
      setSavingCommitment(false);
    }
  };

  const handleSettleCommitment = async (c: CashFlowCommitmentRecord) => {
    if (!sessionToken || isReadOnlyRole) return;
    setSettlingId(c.id);
    try {
      await settleCashFlowCommitment(
        c.id,
        {
          amount_minor: c.amount_minor,
          mark_settled: c.cadence === 'ONE_OFF',
        },
        sessionToken
      );
      const commRes = await listCashFlowCommitments(sessionToken, { branch_id: branchScope });
      setCommitments(commRes.commitments || []);
      onNotify?.(`Posted ${c.title} settlement journal to ledger.`, 'ok');
      onRefreshErp?.();
      await computeAndPersist(branchScope, true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to settle commitment.', 'err');
    } finally {
      setSettlingId(null);
    }
  };

  const handleSaveRule = async (rule: CashFlowRuleRecord, verify: boolean) => {
    if (!sessionToken || isReadOnlyRole) return;
    const rawVal = ruleEdits[rule.id] ?? String(rule.value_int);
    const valInt = Math.max(0, Math.round(Number(rawVal || 0)));
    setSavingRuleKey(rule.id);
    try {
      const res = await upsertCashFlowRule(
        {
          rule_key: rule.rule_key as CashFlowRuleKey,
          value_int: valInt,
          branch_id: rule.branch_id,
          effective_from: rule.effective_from,
          effective_to: rule.effective_to,
          verification_status: verify ? 'VERIFIED' : rule.verification_status,
          note: rule.note || undefined,
        },
        sessionToken
      );
      setRules(res.rules || []);
      setPolicy(res.policy);
      onNotify?.(`Updated cash-flow rule ${rule.rule_key}.`, 'ok');
      await computeAndPersist(branchScope, true);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to update rule.', 'err');
    } finally {
      setSavingRuleKey(null);
    }
  };

  const chartSvg = useMemo(() => {
    const series = forecast?.daily_series || [];
    if (series.length < 2) return null;

    const allVals: number[] = [];
    for (const pt of series) {
      allVals.push(
        pt.base_cash_minor,
        pt.best_cash_minor,
        pt.worst_cash_minor,
        pt.p10_cash_minor,
        pt.p90_cash_minor
      );
    }
    const minCashFloor = policy?.min_cash_threshold_minor ?? 0;
    allVals.push(minCashFloor);

    const minVal = Math.min(...allVals);
    const maxVal = Math.max(...allVals, minVal + 100);
    const span = Math.max(1, maxVal - minVal);
    const width = 620;
    const height = 160;
    const padY = 14;
    const plotH = height - padY * 2;

    const toX = (idx: number) => (idx / Math.max(1, series.length - 1)) * width;
    const toY = (val: number) => height - padY - ((val - minVal) / span) * plotH;

    const poly = (getter: (d: (typeof series)[number]) => number) =>
      series.map((d, idx) => `${toX(idx).toFixed(1)},${toY(getter(d)).toFixed(1)}`).join(' ');

    const bandTop = series.map((d, idx) => `${toX(idx).toFixed(1)},${toY(d.p90_cash_minor).toFixed(1)}`);
    const bandBot = [...series]
      .reverse()
      .map((d, rIdx) => {
        const idx = series.length - 1 - rIdx;
        return `${toX(idx).toFixed(1)},${toY(d.p10_cash_minor).toFixed(1)}`;
      });

    return {
      width,
      height,
      floorY: toY(minCashFloor),
      bandPolygon: [...bandTop, ...bandBot].join(' '),
      bestPoints: poly((d) => d.best_cash_minor),
      basePoints: poly((d) => d.base_cash_minor),
      worstPoints: poly((d) => d.worst_cash_minor),
    };
  }, [forecast, policy]);

  const h90 = forecast?.horizons?.find((h) => h.horizon_days === 90);

  return (
    <div className="pt-4 mt-4 border-t border-slate-200 space-y-4">
      {/* Header & Branch Scope Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-700" />
            <h4 className="text-xs sm:text-sm font-bold text-slate-900">
              Probabilistic Cash-Flow Engine (Base / Best / Worst &amp; Liquidity Risk)
            </h4>
            {forecast?.has_unverified_rules && (
              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                Rules Pending Verification
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Ageing-learned AR collections, AP early discounts, payroll, taxes, leases, loans, utilities, planned POs &amp; refunds
            {lastUpdatedAt ? ` · Saved ${lastUpdatedAt.slice(0, 16).replace('T', ' ')}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
            <Building2 className="w-3.5 h-3.5 text-slate-500" />
            <MazeSelect
              value={branchScope}
              onChange={(e) => setBranchScope(e.target.value)}
              aria-label="Cash-flow branch scope"
              className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none"
            >
              <option value="__consolidated__">Consolidated (All Branches)</option>
              {branches.map((br) => (
                <option key={br.id} value={br.id}>
                  {br.name} ({br.code})
                </option>
              ))}
            </MazeSelect>
          </div>

          <Allow need="reports.view"><button
            type="button"
            disabled={computing || loading || !sessionToken}
            onClick={() => void computeAndPersist(branchScope, true)}
            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${computing ? 'animate-spin' : ''}`} />
            {computing ? 'Simulating...' : 'Run & Save Forecast'}
          </button></Allow>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Core Risk & Reserve KPIs */}
      {forecast && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {/* Shortfall Probabilities 30 / 60 / 90d */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-slate-700">Shortfall Probability</span>
                <div className="flex items-center gap-1">
                  <AboutNumberTrigger
                    compact
                    onClick={() => {
                      const fig = governedFigures.find((g) => g.figure_key === `cf_shortfall_prob_${branchScope}`);
                      if (fig) openAbout(fig as AboutThisNumberPayload);
                    }}
                  />
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-center tabular-nums">
                {(
                  [
                    ['30d', forecast.shortfall_prob_30d_bps],
                    ['60d', forecast.shortfall_prob_60d_bps],
                    ['90d', forecast.shortfall_prob_90d_bps],
                  ] as const
                ).map(([lbl, bps]) => (
                  <div
                    key={lbl}
                    className={`rounded border px-1.5 py-1 ${probBadgeClass(bps)}`}
                  >
                    <p className="text-[10px] font-medium">{lbl}</p>
                    <p className="font-mono font-bold text-xs">{fmtBpsPct(bps)}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Estimated Shortage Date */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-slate-700">Estimated Shortage Date</span>
                <div className="flex items-center gap-1">
                  <AboutNumberTrigger
                    compact
                    onClick={() =>
                      openAbout({
                        figure_key: `cf_shortage_date_${branchScope}`,
                        figure_label: 'Estimated Cash Shortage Date',
                        domain: 'cash_flow',
                        branch_id: branchScope || '__consolidated__',
                        point_value_text:
                          forecast.estimated_shortage_date_base ||
                          forecast.estimated_shortage_date_expected ||
                          'None in 90d',
                        unit: 'date',
                        ci_lower_text: forecast.estimated_shortage_date_worst || 'None',
                        ci_upper_text: 'No shortage in 90d',
                        data_provenance: {
                          sources: ['erp_journals', 'cash_flow_commitments'],
                          as_of_date: forecast.as_of_date,
                        },
                        model_id: 'cashflow_mc_ar_ageing_v1',
                        model_version: 'cashflow_mc_v1',
                        baseline_model_id: 'linear_net_burn_runway_v1',
                        calculation_date: forecast.as_of_date,
                        training_window_start: forecast.as_of_date,
                        training_window_end: forecast.as_of_date,
                        validation_metrics: { simulation_trials: forecast.simulation_trials },
                        known_limitations: ['First date projected cash dips below minimum threshold floor.'],
                        inputs: [
                          { name: 'Base Shortage Date', value_text: forecast.estimated_shortage_date_base || 'None in 90d', role: 'base' },
                          { name: 'Worst Case Date', value_text: forecast.estimated_shortage_date_worst || 'None', role: 'worst_case' },
                        ],
                      })
                    }
                  />
                  <CalendarClock className="w-3.5 h-3.5 text-slate-500" />
                </div>
              </div>
              <p className="font-mono font-bold text-sm text-slate-900">
                {forecast.estimated_shortage_date_base ||
                  forecast.estimated_shortage_date_expected ||
                  'None in 90d'}
              </p>
              <p className="text-[11px] text-slate-500">
                Worst case:{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {forecast.estimated_shortage_date_worst || 'None'}
                </span>
              </p>
            </div>

            {/* Recommended Minimum Cash Reserve */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-slate-700">Recommended Min Reserve</span>
                <div className="flex items-center gap-1">
                  <AboutNumberTrigger
                    compact
                    onClick={() => {
                      const fig = governedFigures.find((g) => g.figure_key === `cf_recommended_reserve_${branchScope}`);
                      if (fig) openAbout(fig as AboutThisNumberPayload);
                    }}
                  />
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                </div>
              </div>
              <p className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                {fmtMinorCurrency(forecast.recommended_min_reserve_minor, currency)}
              </p>
              <p
                className={`text-[11px] font-semibold tabular-nums ${
                  forecast.reserve_gap_minor >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {forecast.reserve_gap_minor >= 0
                  ? `Buffer surplus: +${fmtMinorCurrency(forecast.reserve_gap_minor, currency)}`
                  : `Reserve shortfall: ${fmtMinorCurrency(forecast.reserve_gap_minor, currency)}`}
              </p>
            </div>

            {/* 90-Day Scenario Envelope */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1 tabular-nums">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-slate-700">90-Day Closing Cash</span>
                <AboutNumberTrigger
                  compact
                  onClick={() => {
                    const fig = governedFigures.find((g) => g.figure_key === `cf_closing_cash_90d_${branchScope}`);
                    if (fig) openAbout(fig as AboutThisNumberPayload);
                  }}
                />
              </div>
              <p className="font-mono font-bold text-sm text-slate-900">
                Base: {fmtMinorCurrency(h90?.base_closing_cash_minor ?? 0, currency)}
              </p>
              <p className="text-[11px] text-slate-600 flex justify-between gap-2">
                <span className="text-emerald-700">
                  Best: {fmtMinorCurrency(h90?.best_closing_cash_minor ?? 0, currency)}
                </span>
                <span className="text-red-700">
                  Worst: {fmtMinorCurrency(h90?.worst_closing_cash_minor ?? 0, currency)}
                </span>
              </p>
            </div>
          </div>

          {/* Sub-navigation tabs */}
          <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2 text-xs">
            {(
              [
                ['scenarios', 'Scenarios & Curve'],
                ['streams', 'Cash Streams (90d)'],
                ['ar_learning', 'AR Collection Learning'],
                ['branches', 'Branch Breakdown'],
                ['commitments', `Commitments (${commitments.length})`],
                ['rules', 'Policy Rules'],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setActiveTab(tabId)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  activeTab === tabId
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Tab 1: Scenarios & Multi-Case Chart */}
          {activeTab === 'scenarios' && (
            <div className="space-y-3">
              {chartSvg && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-slate-700">
                      90-Day Scenario Trajectory (with p10–p90 Monte Carlo Band)
                    </span>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <span className="w-3 h-0.5 bg-emerald-500 inline-block" /> Best
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-900">
                        <span className="w-3 h-0.5 bg-slate-900 inline-block" /> Base
                      </span>
                      <span className="inline-flex items-center gap-1 text-red-700">
                        <span className="w-3 h-0.5 bg-red-600 inline-block" /> Worst
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-500">
                        <span className="w-3 h-2 bg-emerald-200/70 inline-block rounded-xs" /> p10–p90
                      </span>
                    </div>
                  </div>
                  <svg
                    viewBox={`0 0 ${chartSvg.width} ${chartSvg.height}`}
                    className="w-full h-36"
                    role="img"
                    aria-label="Base Best Worst Cash Flow Trajectory"
                  >
                    <line
                      x1="0"
                      x2={chartSvg.width}
                      y1={chartSvg.floorY}
                      y2={chartSvg.floorY}
                      stroke="#94A3B8"
                      strokeDasharray="4 4"
                      strokeWidth="1"
                    />
                    <polygon points={chartSvg.bandPolygon} fill="#A7F3D0" fillOpacity="0.4" />
                    <polyline
                      fill="none"
                      stroke="#10B981"
                      strokeDasharray="5 3"
                      strokeWidth="1.8"
                      points={chartSvg.bestPoints}
                    />
                    <polyline
                      fill="none"
                      stroke="#0F172A"
                      strokeWidth="2.4"
                      points={chartSvg.basePoints}
                    />
                    <polyline
                      fill="none"
                      stroke="#DC2626"
                      strokeWidth="1.8"
                      points={chartSvg.worstPoints}
                    />
                  </svg>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 pr-3 font-semibold">Horizon</th>
                      <th className="py-1.5 px-2 font-semibold">Shortfall Risk</th>
                      <th className="py-1.5 px-2 font-semibold">Base Closing</th>
                      <th className="py-1.5 px-2 font-semibold">Best Closing</th>
                      <th className="py-1.5 px-2 font-semibold">Worst Closing</th>
                      <th className="py-1.5 pl-2 font-semibold">p10 Floor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {forecast.horizons.map((hw) => (
                      <tr key={hw.horizon_days} className="border-b border-slate-100">
                        <td className="py-1.5 pr-3 font-semibold text-slate-800">
                          Next {hw.horizon_days} Days
                        </td>
                        <td className="py-1.5 px-2">
                          <span
                            className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${probBadgeClass(
                              hw.shortfall_probability_bps
                            )}`}
                          >
                            {fmtBpsPct(hw.shortfall_probability_bps)}
                          </span>
                        </td>
                        <td className="py-1.5 px-2 font-mono font-semibold text-slate-900">
                          {fmtMinorCurrency(hw.base_closing_cash_minor, currency)}
                        </td>
                        <td className="py-1.5 px-2 font-mono text-emerald-700">
                          {fmtMinorCurrency(hw.best_closing_cash_minor, currency)}
                        </td>
                        <td className="py-1.5 px-2 font-mono text-red-700">
                          {fmtMinorCurrency(hw.worst_closing_cash_minor, currency)}
                        </td>
                        <td className="py-1.5 pl-2 font-mono text-slate-600">
                          {fmtMinorCurrency(hw.p10_min_cash_minor, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-500">
                Reserve methodology: {forecast.reserve_basis_note} · Learned refund ratio:{' '}
                {fmtBpsPct(forecast.learned_refund_rate_bps)}.
              </p>
            </div>
          )}

          {/* Tab 2: 90-Day Cash Stream Breakdown */}
          {activeTab === 'streams' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs tabular-nums">
              <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                <h5 className="font-bold text-emerald-800">Expected 90-Day Receipts</h5>
                {(
                  [
                    ['POS / Till / M-Pesa Sales', forecast.category_totals_90d.expected_pos_receipts_minor],
                    ['AR Collections (Ageing Learned)', forecast.category_totals_90d.expected_ar_collections_minor],
                    ['Other Scheduled Inflows', forecast.category_totals_90d.other_inflows_minor],
                  ] as const
                ).map(([label, amt]) => (
                  <div key={label} className="flex justify-between gap-2 border-b border-slate-100 pb-1">
                    <span className="text-slate-600">{label}</span>
                    <span className="font-mono font-semibold text-emerald-700">
                      {fmtMinorCurrency(amt, currency)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                <h5 className="font-bold text-slate-800">Scheduled 90-Day Outflows</h5>
                {(
                  [
                    ['Supplier Payments (AP)', forecast.category_totals_90d.supplier_payments_minor],
                    ['Rent & Leases', forecast.category_totals_90d.rent_minor],
                    ['Payroll & Net Wages', forecast.category_totals_90d.payroll_minor],
                    ['Taxes & Statutory Remittances', forecast.category_totals_90d.taxes_minor],
                    ['Loan Repayments', forecast.category_totals_90d.loan_repayments_minor],
                    ['Utilities', forecast.category_totals_90d.utilities_minor],
                    ['Planned Purchases (POs)', forecast.category_totals_90d.planned_purchases_minor],
                    ['Expected Refunds', forecast.category_totals_90d.refunds_minor],
                    ['Other Operating Outflows', forecast.category_totals_90d.other_outflows_minor],
                  ] as const
                ).map(([label, amt]) => (
                  <div key={label} className="flex justify-between gap-2 border-b border-slate-100 pb-1">
                    <span className="text-slate-600">{label}</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {fmtMinorCurrency(amt, currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tab 3: Learned AR Ageing Collection Rates */}
          {activeTab === 'ar_learning' && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 pr-2 font-semibold">Ageing Bucket</th>
                    <th className="py-1.5 px-2 font-semibold">History (n)</th>
                    <th className="py-1.5 px-2 font-semibold">Empirical Rate</th>
                    <th className="py-1.5 px-2 font-semibold">Effective Rate</th>
                    <th className="py-1.5 px-2 font-semibold">Median Lag</th>
                    <th className="py-1.5 px-2 font-semibold">Open AR</th>
                    <th className="py-1.5 pl-2 font-semibold">Expected Cash</th>
                  </tr>
                </thead>
                <tbody>
                  {forecast.learned_collection_rates.map((b) => (
                    <tr key={b.bucket} className="border-b border-slate-100">
                      <td className="py-1.5 pr-2 font-semibold text-slate-800">{b.label}</td>
                      <td className="py-1.5 px-2 font-mono">{b.sample_count}</td>
                      <td className="py-1.5 px-2 font-mono text-slate-600">
                        {fmtBpsPct(b.empirical_rate_bps)}
                      </td>
                      <td className="py-1.5 px-2 font-mono font-bold text-emerald-700">
                        {fmtBpsPct(b.effective_collection_rate_bps)}
                      </td>
                      <td className="py-1.5 px-2 font-mono">{b.median_collection_lag_days}d</td>
                      <td className="py-1.5 px-2 font-mono">
                        {fmtMinorCurrency(b.open_receivable_minor, currency)}
                      </td>
                      <td className="py-1.5 pl-2 font-mono font-semibold text-slate-900">
                        {fmtMinorCurrency(b.expected_collection_minor, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Tab 4: Per-Branch Breakdown */}
          {activeTab === 'branches' && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 pr-2 font-semibold">Branch</th>
                    <th className="py-1.5 px-2 font-semibold">Starting Cash</th>
                    <th className="py-1.5 px-2 font-semibold">Base 90d</th>
                    <th className="py-1.5 px-2 font-semibold">90d Shortfall Risk</th>
                    <th className="py-1.5 px-2 font-semibold">Min Reserve</th>
                    <th className="py-1.5 pl-2 font-semibold">Shortage Date</th>
                  </tr>
                </thead>
                <tbody>
                  {forecast.branch_breakdown.map((br) => (
                    <tr key={br.branch_id} className="border-b border-slate-100">
                      <td className="py-1.5 pr-2 font-semibold text-slate-800">{br.branch_name}</td>
                      <td className="py-1.5 px-2 font-mono">
                        {fmtMinorCurrency(br.starting_cash_minor, currency)}
                      </td>
                      <td className="py-1.5 px-2 font-mono font-semibold">
                        {fmtMinorCurrency(br.base_closing_90d_minor, currency)}
                      </td>
                      <td className="py-1.5 px-2">
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${probBadgeClass(
                            br.shortfall_prob_90d_bps
                          )}`}
                        >
                          {fmtBpsPct(br.shortfall_prob_90d_bps)}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 font-mono">
                        {fmtMinorCurrency(br.recommended_min_reserve_minor, currency)}
                      </td>
                      <td className="py-1.5 pl-2 font-mono text-slate-600">
                        {br.estimated_shortage_date_base ||
                          br.estimated_shortage_date_worst ||
                          'Safe'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Tab 5: Commitments (Rent, Loan Repayments, Utilities, Planned Purchases, etc.) */}
          {activeTab === 'commitments' && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="text-slate-600">
                  Manage recurring rent, loans, utilities, taxes, payroll, and planned purchases included in the forecast.
                </p>
                {!isReadOnlyRole && (
                  <button
                    type="button"
                    onClick={() => setShowAddCommitment((v) => !v)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Commitment
                  </button>
                )}
              </div>

              {showAddCommitment && !isReadOnlyRole && (
                <Allow need="ledger.post reports.view"><form
                  onSubmit={handleCreateCommitment}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5"
                >
                  <MazeSelect
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as CashFlowCommitmentCategory)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    {COMMITMENT_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="text"
                    placeholder="Title (e.g. Shop Rent, KPLC, Equity Loan)"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    required
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    placeholder="Amount (KES)"
                    value={newAmountKes}
                    onChange={(e) => setNewAmountKes(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    required
                  />
                  <MazeSelect
                    value={newCadence}
                    onChange={(e) => setNewCadence(e.target.value as CashFlowCadence)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    {CADENCE_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="date"
                    value={newStartDate}
                    onChange={(e) => setNewStartDate(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min="1"
                      max="31"
                      placeholder="Due Day"
                      value={newDueDay}
                      onChange={(e) => setNewDueDay(e.target.value)}
                      className="w-20 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      min="0"
                      max="100"
                      placeholder="Prob %"
                      value={newProbabilityPct}
                      onChange={(e) => setNewProbabilityPct(e.target.value)}
                      className="w-20 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={savingCommitment}
                      className="flex-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1.5 font-semibold"
                    >
                      {savingCommitment ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </form></Allow>
              )}

              {commitments.length === 0 ? (
                <p className="text-slate-500 py-2">
                  No custom commitments added yet. AP bills, POs, leases, payroll runs, and tax returns are pulled automatically.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 pr-2 font-semibold">Category</th>
                        <th className="py-1.5 px-2 font-semibold">Title</th>
                        <th className="py-1.5 px-2 font-semibold">Cadence</th>
                        <th className="py-1.5 px-2 font-semibold">Amount</th>
                        <th className="py-1.5 px-2 font-semibold">Prob</th>
                        <th className="py-1.5 pl-2 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {commitments.map((c) => (
                        <tr key={c.id} className="border-b border-slate-100">
                          <td className="py-1.5 pr-2 font-semibold text-slate-700">
                            {c.category}
                          </td>
                          <td className="py-1.5 px-2 text-slate-900">{c.title}</td>
                          <td className="py-1.5 px-2 text-slate-600">{c.cadence}</td>
                          <td className="py-1.5 px-2 font-mono font-semibold">
                            {fmtMinorCurrency(c.amount_minor, currency)}
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            {fmtBpsPct(c.probability_bps)}
                          </td>
                          <td className="py-1.5 pl-2 text-right">
                            {!isReadOnlyRole && c.status === 'ACTIVE' && (
                              <Allow need="ledger.post reports.view"><button
                                type="button"
                                disabled={settlingId === c.id}
                                onClick={() => void handleSettleCommitment(c)}
                                className="px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-100 text-[11px] font-semibold"
                              >
                                {settlingId === c.id ? 'Posting...' : 'Post Payment'}
                              </button></Allow>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab 6: Effective-Dated Cash-Flow Rules (NEEDS_VERIFICATION governance) */}
          {activeTab === 'rules' && (
            <div className="space-y-2 text-xs">
              <div className="flex items-center gap-2 text-slate-600">
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  Effective-dated cash-flow thresholds &amp; priors. Verify seeded defaults for your business.
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 pr-2 font-semibold">Rule Key</th>
                      <th className="py-1.5 px-2 font-semibold">Value</th>
                      <th className="py-1.5 px-2 font-semibold">Unit</th>
                      <th className="py-1.5 px-2 font-semibold">Status</th>
                      <th className="py-1.5 pl-2 font-semibold text-right">Update</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rules.map((r) => (
                      <tr key={r.id} className="border-b border-slate-100">
                        <td className="py-1.5 pr-2 font-mono text-[11px] font-semibold text-slate-800">
                          {r.rule_key}
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            disabled={isReadOnlyRole}
                            value={ruleEdits[r.id] ?? String(r.value_int)}
                            onChange={(e) =>
                              setRuleEdits((prev) => ({ ...prev, [r.id]: e.target.value }))
                            }
                            className="w-24 rounded border border-slate-300 px-1.5 py-0.5 font-mono text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-slate-500">{r.unit}</td>
                        <td className="py-1.5 px-2">
                          {r.verification_status === 'VERIFIED' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <CheckCircle2 className="w-3 h-3" /> VERIFIED
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold text-[10px]">
                              NEEDS_VERIFICATION
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 pl-2 text-right">
                          {!isReadOnlyRole && (
                            <Allow need="branches.manage reports.view"><button
                              type="button"
                              disabled={savingRuleKey === r.id}
                              onClick={() => void handleSaveRule(r, true)}
                              className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold"
                            >
                              {savingRuleKey === r.id ? 'Saving...' : 'Save & Verify'}
                            </button></Allow>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
