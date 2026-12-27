import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  FlaskConical,
  RefreshCw,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import { InventoryScienceWorkerClient } from '../../inventoryScience/client.ts';
import {
  createDraftPosFromInventoryScience,
  fetchInventoryScienceInputs,
  listInventoryScienceSnapshots,
  saveInventoryScienceSnapshots,
  upsertInventoryScienceRule,
} from '../../lib/inventoryScienceApi.ts';
import {
  buildScienceDraftPoPlans,
  summarizeInventorySciencePortfolio,
} from '../../shared/inventoryScience/engine.ts';
import type {
  InventorySciencePolicyBundle,
  InventorySciencePortfolioSummary,
  InventoryScienceRuleKey,
  InventoryScienceRuleRecord,
  InventoryScienceSkuMetric,
  RiskTier,
} from '../../shared/inventoryScience/types.ts';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from '../modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from '../modelGovernance/useGovernedFigures.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../../shared/modelGovernance/types.ts';

interface InventoryScienceConsoleProps {
  sessionToken?: string | null;
  branchId?: string;
  warehouseId?: string;
  isReadOnlyRole?: boolean;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
  onOpenProcurement?: () => void;
}

type ScienceSubTab = 'overview' | 'risks' | 'suppliers' | 'draft_pos' | 'rules';

function fmtMinorKes(minor: number): string {
  const kes = (Number(minor) || 0) / 100;
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPctBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return 'Insufficient data';
  return `${(Number(bps) / 100).toFixed(1)}%`;
}

function riskBadgeClass(tier: RiskTier): string {
  switch (tier) {
    case 'CRITICAL':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'HIGH':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'MEDIUM':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'LOW':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export const InventoryScienceConsole: React.FC<InventoryScienceConsoleProps> = ({
  sessionToken,
  branchId = 'main',
  warehouseId = 'default',
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
  onOpenProcurement,
}) => {
  const [subTab, setSubTab] = useState<ScienceSubTab>('overview');
  const [windowDays, setWindowDays] = useState<number>(90);
  const [loading, setLoading] = useState<boolean>(false);
  const [savingSnapshots, setSavingSnapshots] = useState<boolean>(false);
  const [creatingDrafts, setCreatingDrafts] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [metrics, setMetrics] = useState<InventoryScienceSkuMetric[]>([]);
  const [rules, setRules] = useState<InventoryScienceRuleRecord[]>([]);
  const [policy, setPolicy] = useState<InventorySciencePolicyBundle | null>(null);
  const [selectedSkuId, setSelectedSkuId] = useState<string | null>(null);
  const [selectedForPo, setSelectedForPo] = useState<Set<string>>(new Set());
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [lastDraftResult, setLastDraftResult] = useState<{
    drafted_count: number;
    po_numbers: string[];
  } | null>(null);

  // Rule editor form
  const [ruleKey, setRuleKey] = useState<InventoryScienceRuleKey>('TARGET_SERVICE_LEVEL_BPS');
  const [ruleValueInt, setRuleValueInt] = useState<string>('9500');
  const [ruleEffectiveFrom, setRuleEffectiveFrom] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [ruleVerification, setRuleVerification] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>(
    'VERIFIED'
  );
  const [ruleNote, setRuleNote] = useState<string>('');
  const [savingRule, setSavingRule] = useState<boolean>(false);

  const workerClientRef = useRef<InventoryScienceWorkerClient | null>(null);

  useEffect(() => {
    const client = new InventoryScienceWorkerClient();
    workerClientRef.current = client;
    return () => {
      client.dispose();
      workerClientRef.current = null;
    };
  }, []);

  const runSciencePipeline = useCallback(
    async (persistToDb = false) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const { dataset, rules: loadedRules } = await fetchInventoryScienceInputs(sessionToken, {
          branch_id: branchId,
          warehouse_id: warehouseId,
          window_days: windowDays,
        });
        setRules(loadedRules || []);
        setPolicy(dataset.policy);

        const client = workerClientRef.current || new InventoryScienceWorkerClient();
        const computed = await client.compute(dataset);
        setMetrics(computed.metrics);

        // Pre-select reorder/expedite candidates with valid supplier
        const autoChecked = new Set(
          computed.metrics
            .filter(
              (m) =>
                m.supplier_id &&
                m.suggested_order_qty > 0 &&
                (m.recommendation_action === 'REORDER' || m.recommendation_action === 'EXPEDITE')
            )
            .map((m) => m.sku_id)
        );
        setSelectedForPo(autoChecked);
        if (computed.metrics.length > 0) {
          setSelectedSkuId((prev) =>
            prev && computed.metrics.some((m) => m.sku_id === prev)
              ? prev
              : computed.metrics[0].sku_id
          );
        }

        if (persistToDb && computed.metrics.length > 0 && !isReadOnlyRole) {
          setSavingSnapshots(true);
          try {
            const saved = await saveInventoryScienceSnapshots(
              {
                branch_id: branchId,
                warehouse_id: warehouseId,
                metrics: computed.metrics,
              },
              sessionToken
            );
            onNotify?.(
              `Computed & saved ${saved.saved_count} Inventory Science SKU snapshot(s).`,
              'ok'
            );
          } finally {
            setSavingSnapshots(false);
          }
        }
      } catch (err) {
        // Fallback: load saved snapshots if inputs fail
        try {
          const fallback = await listInventoryScienceSnapshots(sessionToken, {
            branch_id: branchId,
            warehouse_id: warehouseId,
          });
          if (fallback.length > 0) {
            setMetrics(fallback);
          }
        } catch {
          // ignore secondary error
        }
        const msg = err instanceof Error ? err.message : 'Failed to compute Inventory Science.';
        setErrorMsg(msg);
        onNotify?.(msg, 'err');
      } finally {
        setLoading(false);
      }
    },
    [branchId, isReadOnlyRole, onNotify, sessionToken, warehouseId, windowDays]
  );

  useEffect(() => {
    void runSciencePipeline(false);
  }, [runSciencePipeline]);

  const summary: InventorySciencePortfolioSummary = useMemo(
    () => summarizeInventorySciencePortfolio(metrics),
    [metrics]
  );

  const filteredMetrics = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return metrics;
    return metrics.filter(
      (m) =>
        m.sku_name.toLowerCase().includes(q) ||
        m.sku_id.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (m.supplier_name || '').toLowerCase().includes(q)
    );
  }, [metrics, searchTerm]);

  const selectedMetric = useMemo(
    () => metrics.find((m) => m.sku_id === selectedSkuId) || null,
    [metrics, selectedSkuId]
  );

  const calcDate = useMemo(
    () => metrics[0]?.as_of_date || new Date().toISOString().slice(0, 10),
    [metrics]
  );
  const sampleStart = metrics[0]?.sample_start_date || calcDate;

  const governedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    if (!metrics.length) return [];
    const baseLimitation = [
      `Evaluated over ${windowDays}-day lookback window; stockout/excess probabilities require sufficient sales observations.`,
      policy && policy.unverified_rule_keys.length > 0
        ? `${policy.unverified_rule_keys.length} inventory science rule(s) remain NEEDS_VERIFICATION.`
        : 'Inventory science rules verified.',
    ];
    const items: UpsertFigureProvenanceInput[] = [
      {
        figure_key: `inv_carrying_cost_${branchId}`,
        figure_label: 'Annual Inventory Carrying Cost',
        domain: 'inventory_science',
        branch_id: branchId || '__consolidated__',
        point_value_text: `${fmtMinorKes(summary.total_carrying_cost_annual_minor)}/yr`,
        point_value_minor: summary.total_carrying_cost_annual_minor,
        unit: 'KES',
        data_provenance: {
          sources: ['products', 'daily_sku_branch_summary', 'inventory_science_rules'],
          date_range: `${sampleStart}..${calcDate}`,
        },
        model_id: 'eoq_safety_stock_worker_v1',
        model_version: 'inv_science_v1',
        baseline_model_id: 'fixed_par_level_baseline',
        calculation_date: calcDate,
        training_window_start: sampleStart,
        training_window_end: calcDate,
        validation_metrics: { sku_count: summary.sku_count },
        known_limitations: baseLimitation,
        inputs: [
          { name: 'Total Stock Value', value_text: fmtMinorKes(summary.total_stock_value_minor), role: 'principal' },
          { name: 'SKUs Evaluated', value_text: String(summary.sku_count), role: 'sample_size' },
        ],
      },
      {
        figure_key: `inv_stockout_risk_count_${branchId}`,
        figure_label: 'High Stockout Risk SKUs (>=70%)',
        domain: 'inventory_science',
        branch_id: branchId || '__consolidated__',
        point_value_text: `${summary.high_stockout_risk_count} SKU(s)`,
        unit: 'count',
        data_provenance: {
          sources: ['daily_sku_branch_summary', 'purchase_order_items', 'goods_received_notes'],
          date_range: `${sampleStart}..${calcDate}`,
        },
        model_id: 'eoq_safety_stock_worker_v1',
        model_version: 'inv_science_v1',
        baseline_model_id: 'fixed_par_level_baseline',
        calculation_date: calcDate,
        training_window_start: sampleStart,
        training_window_end: calcDate,
        validation_metrics: {
          reorder_candidates: summary.reorder_candidate_count,
          insufficient_data_count: summary.insufficient_data_count,
        },
        known_limitations: baseLimitation,
        inputs: [
          { name: 'Reorder Suggested', value_text: `${summary.reorder_candidate_count} SKU(s)`, role: 'action' },
          { name: 'Insufficient Data', value_text: `${summary.insufficient_data_count} SKU(s)`, role: 'coverage' },
        ],
      },
      {
        figure_key: `inv_dead_stock_exposure_${branchId}`,
        figure_label: 'Dead-Stock Exposure',
        domain: 'inventory_science',
        branch_id: branchId || '__consolidated__',
        point_value_text: fmtMinorKes(summary.total_dead_stock_value_minor),
        point_value_minor: summary.total_dead_stock_value_minor,
        unit: 'KES',
        data_provenance: {
          sources: ['products', 'daily_sku_branch_summary', 'stock_movements'],
          date_range: `${sampleStart}..${calcDate}`,
        },
        model_id: 'eoq_safety_stock_worker_v1',
        model_version: 'inv_science_v1',
        baseline_model_id: 'fixed_par_level_baseline',
        calculation_date: calcDate,
        training_window_start: sampleStart,
        training_window_end: calcDate,
        validation_metrics: { high_excess_risk_count: summary.high_excess_risk_count },
        known_limitations: baseLimitation,
        inputs: [
          { name: 'High Excess SKUs', value_text: String(summary.high_excess_risk_count), role: 'risk_count' },
        ],
      },
      {
        figure_key: `inv_supplier_reliability_${branchId}`,
        figure_label: 'Average Supplier Reliability',
        domain: 'inventory_science',
        branch_id: branchId || '__consolidated__',
        point_value_text: fmtPctBps(summary.avg_supplier_reliability_bps),
        unit: 'bps',
        data_provenance: {
          sources: ['purchase_orders', 'goods_received_notes'],
          date_range: `${sampleStart}..${calcDate}`,
        },
        model_id: 'eoq_safety_stock_worker_v1',
        model_version: 'inv_science_v1',
        baseline_model_id: 'fixed_par_level_baseline',
        calculation_date: calcDate,
        training_window_start: sampleStart,
        training_window_end: calcDate,
        validation_metrics: { sku_count: summary.sku_count },
        known_limitations: baseLimitation,
        inputs: [{ name: 'Window', value_text: `${windowDays} days`, role: 'window' }],
      },
    ];
    if (selectedMetric) {
      items.push({
        figure_key: `inv_sku_${selectedMetric.sku_id}_${branchId}`,
        figure_label: `${selectedMetric.sku_name} ROP & Stockout Risk`,
        domain: 'inventory_science',
        branch_id: branchId || '__consolidated__',
        point_value_text: `ROP ${selectedMetric.reorder_point} · Stockout ${fmtPctBps(selectedMetric.stockout_prob_bps)}`,
        unit: 'units',
        data_provenance: {
          sources: ['daily_sku_branch_summary', 'goods_received_notes', 'products'],
          sample_range: `${selectedMetric.sample_start_date}..${selectedMetric.sample_end_date}`,
        },
        model_id: 'eoq_safety_stock_worker_v1',
        model_version: 'inv_science_v1',
        baseline_model_id: 'fixed_par_level_baseline',
        calculation_date: calcDate,
        training_window_start: selectedMetric.sample_start_date,
        training_window_end: selectedMetric.sample_end_date,
        validation_metrics: {
          demand_observations: selectedMetric.demand_observations,
          lead_time_observations: selectedMetric.lead_time_observations,
        },
        known_limitations: [
          selectedMetric.stockout_message || 'Limited demand observations in selected window.',
        ],
        inputs: [
          { name: 'Mean Daily Demand', value_text: `${selectedMetric.mean_daily_demand}/d (σ ${selectedMetric.demand_stddev})`, role: 'demand' },
          { name: 'Mean Lead Time', value_text: `${selectedMetric.mean_lead_time_days}d (σ ${selectedMetric.lead_time_stddev_days}d)`, role: 'lead_time' },
          { name: 'EOQ / Safety Stock / ROP', value_text: `${selectedMetric.eoq} / ${selectedMetric.safety_stock} / ${selectedMetric.reorder_point}`, role: 'output' },
        ],
      });
    }
    return items;
  }, [branchId, calcDate, metrics.length, policy, sampleStart, selectedMetric, summary, windowDays]);

  const { openAbout, drawerProps } = useGovernedFigures(
    { sessionToken, isReadOnlyRole, onNotify },
    governedFigures
  );

  const urgentStockoutAlerts = useMemo(
    () =>
      metrics.filter(
        (m) => m.stockout_prob_bps !== null && m.stockout_message && m.stockout_prob_bps >= 5000
      ),
    [metrics]
  );

  const draftPoPlans = useMemo(() => {
    const asOfDate = metrics[0]?.as_of_date || new Date().toISOString().slice(0, 10);
    return buildScienceDraftPoPlans({
      metrics,
      branch_id: branchId,
      warehouse_id: warehouseId,
      as_of_date: asOfDate,
      selected_sku_ids: Array.from(selectedForPo),
    });
  }, [branchId, metrics, selectedForPo, warehouseId]);

  const togglePoSku = (skuId: string) => {
    setSelectedForPo((prev) => {
      const next = new Set(prev);
      if (next.has(skuId)) next.delete(skuId);
      else next.add(skuId);
      return next;
    });
  };

  const handleSendToDraftPos = async () => {
    if (draftPoPlans.length === 0) {
      onNotify?.('Select at least one SKU with a known supplier and suggested order qty.', 'err');
      return;
    }
    setCreatingDrafts(true);
    try {
      const asOfDate = metrics[0]?.as_of_date || new Date().toISOString().slice(0, 10);
      const res = await createDraftPosFromInventoryScience(
        {
          branch_id: branchId,
          warehouse_id: warehouseId,
          as_of_date: asOfDate,
          plans: draftPoPlans,
        },
        sessionToken
      );
      setLastDraftResult({
        drafted_count: res.drafted_count,
        po_numbers: (res.purchase_orders || []).map((p) => p.po_no),
      });
      onNotify?.(
        `Created ${res.drafted_count} DRAFT PO(s) for human review & approval in Procurement.`,
        'ok'
      );
      onRefreshErp?.();
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Failed to create Draft Purchase Orders.',
        'err'
      );
    } finally {
      setCreatingDrafts(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Math.trunc(Number(ruleValueInt));
    if (!Number.isFinite(val) || val < 0) {
      onNotify?.('Rule value must be a non-negative integer.', 'err');
      return;
    }
    setSavingRule(true);
    try {
      const res = await upsertInventoryScienceRule(
        {
          rule_key: ruleKey,
          value_int: val,
          branch_id: '*',
          effective_from: ruleEffectiveFrom,
          verification_status: ruleVerification,
          note: ruleNote.trim() || undefined,
        },
        sessionToken
      );
      setRules(res.rules);
      setPolicy(res.policy);
      setRuleNote('');
      onNotify?.(`Saved effective-dated rule ${ruleKey}.`, 'ok');
      void runSciencePipeline(false);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save rule.', 'err');
    } finally {
      setSavingRule(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Actions */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <FlaskConical className="w-5 h-5 text-emerald-700" />
            <h3 className="text-base font-bold text-slate-900">
              Inventory Science &amp; Replenishment Intelligence
            </h3>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-700">
              <Cpu className="w-3 h-3" /> Web Worker Stats
            </span>
            {policy && policy.unverified_rule_keys.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                <AlertTriangle className="w-3 h-3" /> {policy.unverified_rule_keys.length} rule(s)
                NEEDS_VERIFICATION
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 max-w-3xl">
            Per-SKU EOQ, Reorder Point, Safety Stock (demand + lead-time variability), Stockout
            &amp; Excess probabilities (with sample size &amp; date range), Turnover, DIO, Carrying
            Cost, Dead-Stock, Expiry, Shrinkage, and Supplier Reliability feeding Draft POs for human
            approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MazeSelect
            value={windowDays}
            onChange={(e) => setWindowDays(Number(e.target.value) || 90)}
            aria-label="Analysis sample window"
            className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
          >
            <option value={30}>30-day sample</option>
            <option value={60}>60-day sample</option>
            <option value={90}>90-day sample</option>
            <option value={180}>180-day sample</option>
          </MazeSelect>

          <Allow need="inventory.adjust"><button
            type="button"
            disabled={loading}
            onClick={() => void runSciencePipeline(true)}
            className="px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3E26] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || savingSnapshots ? 'animate-spin' : ''}`} />
            {loading ? 'Computing...' : isReadOnlyRole ? 'Recompute' : 'Recompute & Save'}
          </button></Allow>

          {!isReadOnlyRole && draftPoPlans.length > 0 && (
            <Allow need="purchases.create"><button
              type="button"
              disabled={creatingDrafts}
              onClick={() => void handleSendToDraftPos()}
              className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              {creatingDrafts
                ? 'Drafting POs...'
                : `Send ${draftPoPlans.length} Draft PO(s) for Approval`}
            </button></Allow>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          {errorMsg}
        </div>
      )}

      {lastDraftResult && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
          <div>
            <span className="font-bold">
              {lastDraftResult.drafted_count} Draft PO(s) queued in Procurement
            </span>{' '}
            ({lastDraftResult.po_numbers.join(', ')}). Status is{' '}
            <span className="font-mono font-semibold">DRAFT</span> — a human approver must submit
            and approve before issuance.
          </div>
          {onOpenProcurement && (
            <button
              type="button"
              onClick={onOpenProcurement}
              className="px-3 py-1.5 rounded-lg bg-emerald-800 text-white font-semibold inline-flex items-center gap-1"
            >
              Review in Procurement <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Portfolio KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-medium text-slate-500">Stock Value / Carrying (Yr)</p>
            <AboutNumberTrigger
              compact
              onClick={() => {
                const fig = governedFigures.find((g) => g.figure_key === `inv_carrying_cost_${branchId}`);
                if (fig) openAbout(fig as AboutThisNumberPayload);
              }}
            />
          </div>
          <p className="text-base font-mono font-bold text-slate-900 mt-1 tabular-nums">
            {fmtMinorKes(summary.total_stock_value_minor)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Carrying: {fmtMinorKes(summary.total_carrying_cost_annual_minor)}/yr
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-medium text-slate-500">Stockout Risk (&ge;70%)</p>
            <AboutNumberTrigger
              compact
              onClick={() => {
                const fig = governedFigures.find((g) => g.figure_key === `inv_stockout_risk_count_${branchId}`);
                if (fig) openAbout(fig as AboutThisNumberPayload);
              }}
            />
          </div>
          <p className="text-base font-mono font-bold text-red-700 mt-1 tabular-nums">
            {summary.high_stockout_risk_count} SKU(s)
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {summary.reorder_candidate_count} reorder suggested · {summary.insufficient_data_count}{' '}
            insufficient data
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-medium text-slate-500">Turnover &amp; DIO</p>
            <AboutNumberTrigger
              compact
              onClick={() =>
                openAbout({
                  figure_key: `inv_turnover_dio_${branchId}`,
                  figure_label: 'Portfolio Inventory Turnover & DIO',
                  domain: 'inventory_science',
                  branch_id: branchId || '__consolidated__',
                  point_value_text:
                    summary.avg_inventory_turnover !== null
                      ? `${summary.avg_inventory_turnover}x (${summary.avg_dio ?? 'N/A'}d DIO)`
                      : 'N/A',
                  unit: 'ratio',
                  data_provenance: { sources: ['daily_sku_branch_summary', 'products'], date_range: `${sampleStart}..${calcDate}` },
                  model_id: 'eoq_safety_stock_worker_v1',
                  model_version: 'inv_science_v1',
                  baseline_model_id: 'fixed_par_level_baseline',
                  calculation_date: calcDate,
                  training_window_start: sampleStart,
                  training_window_end: calcDate,
                  validation_metrics: { window_days: windowDays, sku_count: summary.sku_count },
                  known_limitations: [`Computed over ${windowDays}-day window.`],
                  inputs: [
                    { name: 'Avg Turnover', value_text: String(summary.avg_inventory_turnover ?? 'N/A'), role: 'metric' },
                    { name: 'Avg DIO', value_text: String(summary.avg_dio ?? 'N/A'), role: 'metric' },
                  ],
                })
              }
            />
          </div>
          <p className="text-base font-mono font-bold text-slate-900 mt-1 tabular-nums">
            {summary.avg_inventory_turnover !== null ? `${summary.avg_inventory_turnover}x` : 'N/A'}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Avg DIO: {summary.avg_dio !== null ? `${summary.avg_dio} days` : 'N/A'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-medium text-slate-500">Dead-Stock Exposure</p>
            <AboutNumberTrigger
              compact
              onClick={() => {
                const fig = governedFigures.find((g) => g.figure_key === `inv_dead_stock_exposure_${branchId}`);
                if (fig) openAbout(fig as AboutThisNumberPayload);
              }}
            />
          </div>
          <p className="text-base font-mono font-bold text-amber-800 mt-1 tabular-nums">
            {fmtMinorKes(summary.total_dead_stock_value_minor)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Excess risk (&ge;70%): {summary.high_excess_risk_count} SKU(s)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-medium text-slate-500">Expiry &amp; Shrinkage</p>
            <AboutNumberTrigger
              compact
              onClick={() =>
                openAbout({
                  figure_key: `inv_expiry_shrinkage_${branchId}`,
                  figure_label: 'Expiry & Shrinkage Exposure',
                  domain: 'inventory_science',
                  branch_id: branchId || '__consolidated__',
                  point_value_text: fmtMinorKes(summary.total_expiry_at_risk_value_minor),
                  point_value_minor: summary.total_expiry_at_risk_value_minor,
                  unit: 'KES',
                  data_provenance: { sources: ['stock_batches', 'stocktakes'], date_range: `${sampleStart}..${calcDate}` },
                  model_id: 'eoq_safety_stock_worker_v1',
                  model_version: 'inv_science_v1',
                  baseline_model_id: 'fixed_par_level_baseline',
                  calculation_date: calcDate,
                  training_window_start: sampleStart,
                  training_window_end: calcDate,
                  validation_metrics: {
                    window_days: windowDays,
                    sku_count: summary.sku_count,
                    shrinkage_loss_minor: summary.total_shrinkage_loss_minor,
                  },
                  known_limitations: ['Derived from batch expiry schedules and physical stocktake variances.'],
                  inputs: [
                    { name: 'Expiry at Risk', value_text: fmtMinorKes(summary.total_expiry_at_risk_value_minor), role: 'expiry' },
                    { name: 'Shrinkage Loss', value_text: fmtMinorKes(summary.total_shrinkage_loss_minor), role: 'shrinkage' },
                  ],
                })
              }
            />
          </div>
          <p className="text-base font-mono font-bold text-orange-700 mt-1 tabular-nums">
            {fmtMinorKes(summary.total_expiry_at_risk_value_minor)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Shrinkage loss: {fmtMinorKes(summary.total_shrinkage_loss_minor)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-medium text-slate-500">Supplier Reliability</p>
            <AboutNumberTrigger
              compact
              onClick={() => {
                const fig = governedFigures.find((g) => g.figure_key === `inv_supplier_reliability_${branchId}`);
                if (fig) openAbout(fig as AboutThisNumberPayload);
              }}
            />
          </div>
          <p className="text-base font-mono font-bold text-emerald-700 mt-1 tabular-nums">
            {fmtPctBps(summary.avg_supplier_reliability_bps)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {summary.sku_count} SKU(s) evaluated
          </p>
        </div>
      </div>

      {/* Sub-navigation + search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'overview', label: 'EOQ, ROP & Stockout Alerts' },
              { id: 'risks', label: 'Excess, Dead-Stock, Expiry & Shrinkage' },
              { id: 'suppliers', label: 'Supplier Reliability & Lead Times' },
              { id: 'draft_pos', label: `Draft PO Suggestions (${draftPoPlans.length})` },
              { id: 'rules', label: 'Effective-Dated Rules' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Filter SKUs, category, supplier..."
          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs w-full sm:w-64"
        />
      </div>

      {/* SUBTAB 1: OVERVIEW & STOCKOUT ALERTS */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          {urgentStockoutAlerts.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-red-900">
                <ShieldAlert className="w-4 h-4 text-red-700" />
                <span>Data-Backed Stockout Warnings ({urgentStockoutAlerts.length} SKU(s))</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {urgentStockoutAlerts.slice(0, 6).map((m) => (
                  <button
                    key={m.sku_id}
                    type="button"
                    onClick={() => setSelectedSkuId(m.sku_id)}
                    className="text-left rounded-lg border border-red-200 bg-white p-3 hover:border-red-400 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{m.sku_name}</span>
                      <span className="text-xs font-mono font-bold text-red-700">
                        {fmtPctBps(m.stockout_prob_bps)}
                      </span>
                    </div>
                    <p className="text-[11px] text-red-900 mt-1">{m.stockout_message}</p>
                    <p className="text-[11px] text-slate-500 mt-1 font-mono">
                      Avail {m.available_qty} · Open PO {m.open_po_qty} · ROP {m.reorder_point} ·
                      EOQ {m.eoq}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-8 rounded-xl border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-2.5 text-left font-semibold">PO</th>
                    <th className="py-2.5 px-2.5 text-left font-semibold">SKU &amp; Provenance</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold">Avail / PO</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold">EOQ</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold">SS / ROP</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold">Stockout Prob</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold">Turn / DIO</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold">Order Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMetrics.map((m) => {
                    const isSelected = selectedSkuId === m.sku_id;
                    const canDraft = Boolean(m.supplier_id && m.suggested_order_qty > 0);
                    return (
                      <tr
                        key={m.sku_id}
                        onClick={() => setSelectedSkuId(m.sku_id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td
                          className="py-2 px-2.5"
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                        >
                          <input
                            type="checkbox"
                            disabled={!canDraft}
                            checked={selectedForPo.has(m.sku_id)}
                            onChange={() => togglePoSku(m.sku_id)}
                            aria-label={`Include ${m.sku_name} in Draft PO`}
                          />
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="font-semibold text-slate-900">{m.sku_name}</div>
                          <div className="text-[10px] text-slate-500">
                            {m.sample_start_date}..{m.sample_end_date} (n={m.sample_days}d,{' '}
                            {m.demand_observations} sales days, {m.lead_time_observations} GRNs)
                          </div>
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {m.available_qty} / {m.open_po_qty}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">{m.eoq}</td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {m.safety_stock} / <span className="font-bold">{m.reorder_point}</span>
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {m.stockout_prob_bps !== null ? (
                            <span
                              className={`font-bold ${
                                m.stockout_prob_bps >= 7000
                                  ? 'text-red-700'
                                  : m.stockout_prob_bps >= 4000
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {fmtPctBps(m.stockout_prob_bps)}
                            </span>
                          ) : (
                            <span className="text-slate-400">Insufficient data</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {m.inventory_turnover !== null ? `${m.inventory_turnover}x` : '—'} /{' '}
                          {m.days_inventory_outstanding !== null
                            ? `${m.days_inventory_outstanding}d`
                            : '—'}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono font-bold tabular-nums text-emerald-800">
                          {m.suggested_order_qty > 0 ? m.suggested_order_qty : '—'}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredMetrics.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No SKUs found for this branch/warehouse. Add SKUs or adjust filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Drilldown Panel */}
            <div className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
              {selectedMetric ? (
                <>
                  <div className="border-b border-slate-100 pb-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900">
                        {selectedMetric.sku_name}
                      </h4>
                      <div className="flex items-center gap-1.5">
                        <AboutNumberTrigger
                          compact
                          onClick={() => {
                            const fig = governedFigures.find(
                              (g) => g.figure_key === `inv_sku_${selectedMetric.sku_id}_${branchId}`
                            );
                            if (fig) openAbout(fig as AboutThisNumberPayload);
                          }}
                        />
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-mono font-semibold text-slate-700">
                          {selectedMetric.recommendation_action}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Window: {selectedMetric.sample_start_date} to {selectedMetric.sample_end_date}{' '}
                      (n={selectedMetric.sample_days} days, {selectedMetric.demand_observations}{' '}
                      demand days, {selectedMetric.lead_time_observations} GRN lead times)
                    </p>
                  </div>

                  {selectedMetric.stockout_message ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-950">
                      {selectedMetric.stockout_message}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-600">
                      Insufficient demand history to compute stockout or excess probabilities (
                      {selectedMetric.demand_observations} sales day(s) in window).
                    </div>
                  )}

                  {selectedMetric.excess_message && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700">
                      {selectedMetric.excess_message}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 tabular-nums">
                    <div className="rounded border border-slate-200 p-2">
                      <span className="text-slate-500 block">Mean Demand / σd</span>
                      <span className="font-mono font-bold text-slate-900">
                        {selectedMetric.mean_daily_demand}/d · σ {selectedMetric.demand_stddev}
                      </span>
                    </div>
                    <div className="rounded border border-slate-200 p-2">
                      <span className="text-slate-500 block">Mean Lead Time / σL</span>
                      <span className="font-mono font-bold text-slate-900">
                        {selectedMetric.mean_lead_time_days}d · σ{' '}
                        {selectedMetric.lead_time_stddev_days}d
                      </span>
                    </div>
                    <div className="rounded border border-slate-200 p-2">
                      <span className="text-slate-500 block">EOQ / Safety Stock / ROP</span>
                      <span className="font-mono font-bold text-slate-900">
                        {selectedMetric.eoq} / {selectedMetric.safety_stock} /{' '}
                        {selectedMetric.reorder_point}
                      </span>
                    </div>
                    <div className="rounded border border-slate-200 p-2">
                      <span className="text-slate-500 block">Turnover / DIO</span>
                      <span className="font-mono font-bold text-slate-900">
                        {selectedMetric.inventory_turnover !== null
                          ? `${selectedMetric.inventory_turnover}x`
                          : 'N/A'}{' '}
                        ·{' '}
                        {selectedMetric.days_inventory_outstanding !== null
                          ? `${selectedMetric.days_inventory_outstanding}d`
                          : 'N/A'}
                      </span>
                    </div>
                    <div className="rounded border border-slate-200 p-2">
                      <span className="text-slate-500 block">Carrying Cost (Yr / Period)</span>
                      <span className="font-mono font-bold text-slate-900">
                        {fmtMinorKes(selectedMetric.carrying_cost_annual_minor)}
                      </span>
                      <span className="text-[10px] text-slate-500 block">
                        Period: {fmtMinorKes(selectedMetric.carrying_cost_period_minor)}
                      </span>
                    </div>
                    <div className="rounded border border-slate-200 p-2">
                      <span className="text-slate-500 block">Shrinkage Rate / Loss</span>
                      <span className="font-mono font-bold text-slate-900">
                        {selectedMetric.shrinkage_rate_bps !== null
                          ? fmtPctBps(selectedMetric.shrinkage_rate_bps)
                          : 'No counts'}
                      </span>
                      <span className="text-[10px] text-slate-500 block">
                        {fmtMinorKes(selectedMetric.shrinkage_loss_minor)}
                      </span>
                    </div>
                    <div className="rounded border border-slate-200 p-2">
                      <span className="text-slate-500 block">Dead-Stock Risk</span>
                      <span
                        className={`inline-block mt-0.5 px-1.5 py-0.5 rounded border text-[10px] font-bold ${riskBadgeClass(
                          selectedMetric.dead_stock_risk_tier
                        )}`}
                      >
                        {selectedMetric.dead_stock_risk_tier}
                      </span>
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        {fmtMinorKes(selectedMetric.dead_stock_value_minor)}
                      </span>
                    </div>
                    <div className="rounded border border-slate-200 p-2">
                      <span className="text-slate-500 block">Expiry Risk</span>
                      <span
                        className={`inline-block mt-0.5 px-1.5 py-0.5 rounded border text-[10px] font-bold ${riskBadgeClass(
                          selectedMetric.expiry_risk_tier
                        )}`}
                      >
                        {selectedMetric.expiry_risk_tier}
                      </span>
                      <span className="text-[10px] text-slate-500 block mt-0.5">
                        {selectedMetric.earliest_expiry_date || 'No expiring batches'}
                      </span>
                    </div>
                  </div>

                  <div className="rounded border border-slate-200 p-2.5 space-y-1">
                    <span className="text-slate-500 block">Supplier Reliability</span>
                    <div className="flex items-center justify-between font-mono font-bold text-slate-900">
                      <span>{selectedMetric.supplier_name || 'No linked supplier'}</span>
                      <span>{fmtPctBps(selectedMetric.supplier_reliability_bps)}</span>
                    </div>
                    {selectedMetric.supplier_reliability_bps !== null && (
                      <p className="text-[10px] text-slate-500">
                        On-Time {fmtPctBps(selectedMetric.supplier_on_time_bps)} · Accuracy{' '}
                        {fmtPctBps(selectedMetric.supplier_accuracy_bps)}
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-slate-500 py-8 text-center">
                  Select a SKU row to inspect all 12 Inventory Science metrics.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: EXCESS, DEAD-STOCK, EXPIRY & SHRINKAGE */}
      {subTab === 'risks' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-3 text-left font-semibold">SKU</th>
                <th className="py-2.5 px-3 text-right font-semibold">Excess Prob</th>
                <th className="py-2.5 px-3 text-right font-semibold">Carrying (Yr)</th>
                <th className="py-2.5 px-3 text-left font-semibold">Dead-Stock Risk</th>
                <th className="py-2.5 px-3 text-right font-semibold">Idle Days</th>
                <th className="py-2.5 px-3 text-left font-semibold">Expiry Risk</th>
                <th className="py-2.5 px-3 text-right font-semibold">Expiry Value</th>
                <th className="py-2.5 px-3 text-right font-semibold">Shrinkage Rate / Loss</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredMetrics.map((m) => (
                <tr key={m.sku_id}>
                  <td className="py-2 px-3">
                    <div className="font-semibold text-slate-900">{m.sku_name}</div>
                    <div className="text-[10px] text-slate-500">
                      Value: {fmtMinorKes(m.stock_value_minor)} · n={m.sample_days}d (
                      {m.sample_start_date}..{m.sample_end_date})
                    </div>
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {fmtPctBps(m.excess_prob_bps)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {fmtMinorKes(m.carrying_cost_annual_minor)}
                  </td>
                  <td className="py-2 px-3">
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${riskBadgeClass(
                        m.dead_stock_risk_tier
                      )}`}
                    >
                      {m.dead_stock_risk_tier}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {m.days_since_last_sale !== null ? `${m.days_since_last_sale}d` : '—'}
                  </td>
                  <td className="py-2 px-3">
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${riskBadgeClass(
                        m.expiry_risk_tier
                      )}`}
                    >
                      {m.expiry_risk_tier}
                    </span>
                    {m.earliest_expiry_date && (
                      <span className="ml-1.5 text-[10px] font-mono text-slate-500">
                        {m.earliest_expiry_date}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {fmtMinorKes(m.expiry_at_risk_value_minor)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {m.shrinkage_rate_bps !== null ? (
                      <>
                        <span>{fmtPctBps(m.shrinkage_rate_bps)}</span>
                        <span className="block text-[10px] text-slate-500">
                          {fmtMinorKes(m.shrinkage_loss_minor)} ({m.shrinkage_observations} obs)
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-400">No count obs</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* SUBTAB 3: SUPPLIER RELIABILITY & LEAD TIMES */}
      {subTab === 'suppliers' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-3 text-left font-semibold">SKU</th>
                <th className="py-2.5 px-3 text-left font-semibold">Supplier</th>
                <th className="py-2.5 px-3 text-right font-semibold">Lead Time μ / σ</th>
                <th className="py-2.5 px-3 text-right font-semibold">GRN Samples</th>
                <th className="py-2.5 px-3 text-right font-semibold">On-Time</th>
                <th className="py-2.5 px-3 text-right font-semibold">Accuracy</th>
                <th className="py-2.5 px-3 text-right font-semibold">Reliability Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredMetrics.map((m) => (
                <tr key={m.sku_id}>
                  <td className="py-2 px-3 font-semibold text-slate-900">{m.sku_name}</td>
                  <td className="py-2 px-3 text-slate-700">
                    {m.supplier_name || <span className="text-slate-400">Unassigned</span>}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {m.mean_lead_time_days}d / σ {m.lead_time_stddev_days}d
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {m.lead_time_observations}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {fmtPctBps(m.supplier_on_time_bps)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {fmtPctBps(m.supplier_accuracy_bps)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono font-bold tabular-nums text-emerald-700">
                    {fmtPctBps(m.supplier_reliability_bps)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* SUBTAB 4: DRAFT PO SUGGESTIONS (SYSTEM DRAFTS, HUMAN APPROVAL) */}
      {subTab === 'draft_pos' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Inventory Science Replenishment Draft POs
              </h4>
              <p className="text-xs text-slate-600">
                Recommendations stay strictly separate from purchasing authority: the system drafts{' '}
                <span className="font-mono font-semibold">REORDER_DRAFT</span> POs in{' '}
                <span className="font-mono font-semibold">DRAFT</span> status, and an authorized
                human must review, submit, and approve them in Procurement.
              </p>
            </div>
            {!isReadOnlyRole && draftPoPlans.length > 0 && (
              <Allow need="purchases.create"><button
                type="button"
                disabled={creatingDrafts}
                onClick={() => void handleSendToDraftPos()}
                className="px-3.5 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Truck className="w-3.5 h-3.5" />
                {creatingDrafts
                  ? 'Creating Draft POs...'
                  : `Create ${draftPoPlans.length} Draft PO(s)`}
              </button></Allow>
            )}
          </div>

          <div className="space-y-3">
            {draftPoPlans.map((plan, idx) => (
              <div
                key={`${plan.supplier_id}_${idx}`}
                className="rounded-lg border border-slate-200 p-3.5 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">{plan.supplier_name}</span>
                    <span className="px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-indigo-800 text-[10px] font-semibold">
                      DRAFT ONLY · APPROVAL REQUIRED
                    </span>
                  </div>
                  <span className="font-mono font-bold text-slate-900">
                    Est. {fmtMinorKes(plan.estimated_subtotal_minor)} · ETA{' '}
                    {plan.expected_delivery_date}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">{plan.rationale_summary}</p>
                <div className="divide-y divide-slate-100 border-t border-slate-100 pt-1.5">
                  {plan.lines.map((l) => (
                    <div key={l.sku_id} className="py-1.5 flex flex-wrap justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-800">{l.item_name}</span>
                        <span className="ml-2 text-[11px] text-slate-500">
                          EOQ {l.eoq} · ROP {l.reorder_point} · SS {l.safety_stock}
                          {l.stockout_prob_bps !== null
                            ? ` · Stockout ${fmtPctBps(l.stockout_prob_bps)} (n=${l.sample_days}d)`
                            : ''}
                        </span>
                      </div>
                      <span className="font-mono font-bold text-slate-900">
                        Order {l.suggested_order_qty} @ {fmtMinorKes(l.unit_cost_minor)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {draftPoPlans.length === 0 && (
              <div className="py-8 text-center text-xs text-slate-500">
                No SKUs currently selected or below their computed Reorder Point with an assigned
                supplier.
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 5: EFFECTIVE-DATED INVENTORY SCIENCE RULES */}
      {subTab === 'rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
            <h4 className="text-sm font-bold text-slate-900">
              Effective-Dated Inventory Science Rules
            </h4>
            <p className="text-[11px] text-slate-500">
              All holding costs, ordering costs, service level targets, and risk windows are stored
              as effective-dated database rows. Seeded defaults carry{' '}
              <span className="font-mono font-semibold">NEEDS_VERIFICATION</span> until confirmed.
            </p>
            <div className="space-y-2">
              {rules.map((r) => (
                <div
                  key={r.id}
                  className="rounded-lg border border-slate-200 p-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-900">{r.rule_key}</span>
                      {r.verification_status === 'NEEDS_VERIFICATION' ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                          <AlertTriangle className="w-2.5 h-2.5" /> NEEDS_VERIFICATION
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold">
                          <CheckCircle2 className="w-2.5 h-2.5" /> VERIFIED
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Effective {r.effective_from} · {r.note || ''}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-slate-900 shrink-0">
                    {r.unit === 'minor'
                      ? fmtMinorKes(r.value_int)
                      : r.unit === 'bps'
                        ? fmtPctBps(r.value_int)
                        : `${r.value_int} ${r.unit}`}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {!isReadOnlyRole && (
            <Allow need="branches.manage inventory.adjust"><form
              onSubmit={handleSaveRule}
              className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-emerald-700" />
                <h4 className="text-sm font-bold text-slate-900">Update / Verify Effective Rule</h4>
              </div>
              <MazeSelect
                value={ruleKey}
                onChange={(e) => setRuleKey(e.target.value as InventoryScienceRuleKey)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
              >
                <option value="ORDERING_COST_MINOR">ORDERING_COST_MINOR (minor)</option>
                <option value="ANNUAL_CARRYING_COST_BPS">ANNUAL_CARRYING_COST_BPS (bps)</option>
                <option value="TARGET_SERVICE_LEVEL_BPS">TARGET_SERVICE_LEVEL_BPS (bps)</option>
                <option value="DEAD_STOCK_DAYS">DEAD_STOCK_DAYS (days)</option>
                <option value="EXPIRY_WARNING_DAYS">EXPIRY_WARNING_DAYS (days)</option>
                <option value="EXCESS_COVER_DAYS">EXCESS_COVER_DAYS (days)</option>
                <option value="DEFAULT_LEAD_TIME_DAYS">DEFAULT_LEAD_TIME_DAYS (days)</option>
                <option value="ANALYSIS_WINDOW_DAYS">ANALYSIS_WINDOW_DAYS (days)</option>
                <option value="MIN_SAMPLE_DAYS">MIN_SAMPLE_DAYS (count)</option>
              </MazeSelect>

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  required
                  min="0"
                  value={ruleValueInt}
                  onChange={(e) => setRuleValueInt(e.target.value)}
                  placeholder="Integer value"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="date"
                  required
                  value={ruleEffectiveFrom}
                  onChange={(e) => setRuleEffectiveFrom(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>

              <MazeSelect
                value={ruleVerification}
                onChange={(e) =>
                  setRuleVerification(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="VERIFIED">VERIFIED</option>
                <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
              </MazeSelect>

              <input
                type="text"
                value={ruleNote}
                onChange={(e) => setRuleNote(e.target.value)}
                placeholder="Verification / policy note"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
              />

              <button
                type="submit"
                disabled={savingRule}
                className="w-full py-2 rounded-lg bg-slate-900 text-white font-semibold"
              >
                {savingRule ? 'Saving...' : 'Save Effective Rule'}
              </button>
            </form></Allow>
          )}
        </div>
      )}
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
