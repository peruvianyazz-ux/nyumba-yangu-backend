import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import type { ComplianceStaffHeaders } from '../../lib/complianceApi.ts';
import {
  modelGovernanceApi,
  type ModelGovernanceOverviewResponse,
} from '../../lib/modelGovernanceApi.ts';
import {
  MODEL_DOMAIN_LABELS,
  MODEL_GOVERNANCE_RULE_META,
} from '../../shared/modelGovernance/engine.ts';
import type {
  AboutThisNumberPayload,
  AnalyticFigureProvenanceRecord,
  ModelDomain,
  ModelGovernanceProfileRecord,
  ModelGovernanceRuleKey,
} from '../../shared/modelGovernance/types.ts';
import { AboutNumberTrigger, AboutThisNumberDrawer } from './AboutThisNumberDrawer.tsx';

export interface ModelGovernanceConsoleProps {
  sessionToken: string;
  businessUid: string;
  shopName: string;
  actorRole?: string;
  staffHeaders?: ComplianceStaffHeaders;
  isReadOnlyRole?: boolean;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

type GovSubTab = 'models' | 'backtests' | 'overrides' | 'figures' | 'rules';

function formatBps(bps: number | null | undefined): string {
  if (typeof bps !== 'number' || !Number.isFinite(bps)) return '—';
  return `${(bps / 100).toFixed(2)}%`;
}

function statusBadgeClass(status: string): string {
  if (status === 'HEALTHY') return 'bg-emerald-100 text-emerald-900 border-emerald-200';
  if (status === 'FALLEN_BACK') return 'bg-amber-100 text-amber-900 border-amber-300';
  if (status === 'DEGRADING') return 'bg-rose-100 text-rose-900 border-rose-300';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function figureToAboutPayload(
  fig: AnalyticFigureProvenanceRecord,
  profile?: ModelGovernanceProfileRecord
): AboutThisNumberPayload {
  return {
    figure_key: fig.figure_key,
    figure_label: fig.figure_label,
    domain: fig.domain,
    branch_id: fig.branch_id,
    point_value_text: fig.point_value_text,
    point_value_minor: fig.point_value_minor,
    unit: fig.unit,
    ci_lower_text: fig.ci_lower_text,
    ci_upper_text: fig.ci_upper_text,
    confidence_level_bps: fig.confidence_level_bps,
    data_provenance: fig.data_provenance,
    model_id: fig.model_id,
    model_version: fig.model_version,
    baseline_model_id: fig.baseline_model_id,
    active_model_mode: profile?.active_model_mode || 'LIVE',
    degradation_status: profile?.degradation_status || 'HEALTHY',
    fallback_reason: profile?.fallback_reason || null,
    calculation_date: fig.calculation_date,
    training_window_start: fig.training_window_start,
    training_window_end: fig.training_window_end,
    validation_metrics: fig.validation_metrics,
    known_limitations: fig.known_limitations,
    inputs: fig.inputs,
    active_override: fig.active_override || null,
  };
}

export const ModelGovernanceConsole: React.FC<ModelGovernanceConsoleProps> = ({
  sessionToken,
  businessUid,
  shopName,
  staffHeaders,
  isReadOnlyRole = false,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<GovSubTab>('models');
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [overview, setOverview] = useState<ModelGovernanceOverviewResponse | null>(null);
  const [domainFilter, setDomainFilter] = useState<ModelDomain | 'all'>('all');
  const [aboutPayload, setAboutPayload] = useState<AboutThisNumberPayload | null>(null);

  // Mode toggle inline state
  const [toggleTarget, setToggleTarget] = useState<ModelGovernanceProfileRecord | null>(null);
  const [toggleReason, setToggleReason] = useState('');

  // Rule editor state
  const [editingRuleKey, setEditingRuleKey] = useState<ModelGovernanceRuleKey | null>(null);
  const [ruleValueInput, setRuleValueInput] = useState('');
  const [ruleEffectiveFrom, setRuleEffectiveFrom] = useState(
    () => new Date().toISOString().slice(0, 10)
  );
  const [ruleVerified, setRuleVerified] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>('VERIFIED');
  const [ruleNote, setRuleNote] = useState('');

  const loadOverview = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const data = await modelGovernanceApi.getOverview(
        sessionToken,
        { business_id: businessUid },
        staffHeaders
      );
      setOverview(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load model governance overview.';
      onNotify?.(msg, 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, businessUid, staffHeaders, onNotify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const profileByModel = useMemo(() => {
    const m = new Map<string, ModelGovernanceProfileRecord>();
    for (const p of overview?.profiles || []) {
      m.set(`${p.domain}::${p.model_id}`, p);
      if (!m.has(p.domain)) m.set(p.domain, p);
    }
    return m;
  }, [overview]);

  const activeOverridesCount = useMemo(
    () => (overview?.overrides || []).filter((o) => o.status === 'ACTIVE').length,
    [overview]
  );

  const fallbackModelsCount = useMemo(
    () =>
      (overview?.profiles || []).filter((p) => p.active_model_mode === 'BASELINE_FALLBACK').length,
    [overview]
  );

  const filteredFigures = useMemo(() => {
    const list = overview?.figures || [];
    if (domainFilter === 'all') return list;
    return list.filter((f) => f.domain === domainFilter);
  }, [overview, domainFilter]);

  const handleRunBacktestNow = async () => {
    if (isReadOnlyRole) return;
    setBusyAction(true);
    try {
      const res = await modelGovernanceApi.runBacktest(
        sessionToken,
        { business_id: businessUid },
        staffHeaders
      );
      const count = res.evaluated_models ?? 0;
      const fb = res.fallback_count ?? 0;
      onNotify?.(
        `Monthly backtest complete: ${count} model stream(s) evaluated, ${fb} fallback(s) triggered.`,
        'ok'
      );
      await loadOverview();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Backtest run failed.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmToggleMode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toggleTarget || isReadOnlyRole) return;
    if (toggleReason.trim().length < 3) {
      onNotify?.('Provide a reason (min 3 chars) to switch active model mode.', 'err');
      return;
    }
    const nextMode =
      toggleTarget.active_model_mode === 'BASELINE_FALLBACK' ? 'LIVE' : 'BASELINE_FALLBACK';
    setBusyAction(true);
    try {
      await modelGovernanceApi.toggleFallback(
        sessionToken,
        {
          business_id: businessUid,
          domain: toggleTarget.domain,
          model_id: toggleTarget.model_id,
          model_version: toggleTarget.model_version,
          baseline_model_id: toggleTarget.baseline_model_id,
          active_model_mode: nextMode,
          reason: toggleReason.trim(),
        },
        staffHeaders
      );
      onNotify?.(`Switched ${toggleTarget.display_name} to ${nextMode}.`, 'ok');
      setToggleTarget(null);
      setToggleReason('');
      await loadOverview();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to toggle model mode.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevertOverride = async (overrideId: string, figureLabel: string) => {
    if (isReadOnlyRole) return;
    setBusyAction(true);
    try {
      await modelGovernanceApi.revertOverride(
        sessionToken,
        overrideId,
        { business_id: businessUid, reason: 'Reverted from Model Governance Ledger' },
        staffHeaders
      );
      onNotify?.(`Reverted override for "${figureLabel}".`, 'ok');
      await loadOverview();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to revert override.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRuleKey || isReadOnlyRole) return;
    const val = Math.trunc(Number(ruleValueInput));
    if (!Number.isFinite(val) || val < 0) {
      onNotify?.('Rule value must be a non-negative integer.', 'err');
      return;
    }
    setBusyAction(true);
    try {
      await modelGovernanceApi.upsertRule(
        sessionToken,
        {
          business_id: businessUid,
          branch_id: '*',
          rule_key: editingRuleKey,
          value_int: val,
          effective_from: ruleEffectiveFrom,
          verification_status: ruleVerified,
          note: ruleNote.trim() || null,
        },
        staffHeaders
      );
      onNotify?.(`Saved governance rule ${editingRuleKey} effective ${ruleEffectiveFrom}.`, 'ok');
      setEditingRuleKey(null);
      await loadOverview();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save rule.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-700" />
            <h2 className="text-lg font-bold text-slate-900">
              Model Governance & Explainability
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-600">
            Data provenance, training windows, monthly live-vs-baseline backtests, automatic
            fallback protection, and human overrides for {shopName}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {!isReadOnlyRole && (
            <Allow need="reports.view"><button
              type="button"
              onClick={() => void handleRunBacktestNow()}
              disabled={busyAction}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              Run Monthly Backtest
            </button></Allow>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Governed Models</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {overview?.profiles.length ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Lookback: {overview?.policy.backtest_lookback_days ?? 30}d
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Baseline Fallbacks</div>
          <div
            className={`mt-1 text-2xl font-bold ${
              fallbackModelsCount > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {fallbackModelsCount}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Auto-fallback:{' '}
            {overview?.policy.auto_fallback_enabled ? 'Enabled' : 'Alert Only'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Governed Figures Logged</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {overview?.figures.length ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Provenance + CI + inputs stored
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Active Human Overrides</div>
          <div className="mt-1 text-2xl font-bold text-indigo-700">{activeOverridesCount}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Total audit entries: {overview?.overrides.length ?? 0}
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {(
          [
            { id: 'models', label: 'Model Registry & Fallback', icon: Activity },
            { id: 'backtests', label: 'Monthly Backtests', icon: CheckCircle2 },
            { id: 'overrides', label: `Human Overrides (${activeOverridesCount})`, icon: RotateCcw },
            { id: 'figures', label: `Governed Figures (${overview?.figures.length ?? 0})`, icon: Database },
            { id: 'rules', label: 'Governance Rules', icon: Sliders },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Inline Fallback Toggle Modal */}
      {toggleTarget && (
        <Allow need="reports.view"><form
          onSubmit={handleConfirmToggleMode}
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5"
        >
          <div className="text-xs font-semibold text-amber-950">
            Switch {toggleTarget.display_name} ({toggleTarget.model_id}) to{' '}
            {toggleTarget.active_model_mode === 'BASELINE_FALLBACK'
              ? 'LIVE MODEL'
              : `BASELINE FALLBACK (${toggleTarget.baseline_model_id})`}
          </div>
          <input
            type="text"
            value={toggleReason}
            onChange={(e) => setToggleReason(e.target.value)}
            placeholder="Mandatory governance reason (e.g. re-validated after holiday spike)"
            className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs text-slate-900"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busyAction}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Confirm Switch
            </button>
            <button
              type="button"
              onClick={() => {
                setToggleTarget(null);
                setToggleReason('');
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
            >
              Cancel
            </button>
          </div>
        </form></Allow>
      )}

      {/* TAB 1: Models */}
      {subTab === 'models' && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {(overview?.profiles || []).map((prof) => (
            <div
              key={prof.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                      {MODEL_DOMAIN_LABELS[prof.domain] || prof.domain}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">{prof.display_name}</h3>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                      {prof.model_id} ({prof.model_version}) • Baseline: {prof.baseline_model_id}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                        prof.degradation_status
                      )}`}
                    >
                      {prof.degradation_status}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        prof.active_model_mode === 'BASELINE_FALLBACK'
                          ? 'bg-amber-600 text-white'
                          : 'bg-slate-900 text-white'
                      }`}
                    >
                      {prof.active_model_mode}
                    </span>
                  </div>
                </div>

                {prof.fallback_reason && (
                  <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{prof.fallback_reason}</span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                  <div>
                    <span className="text-slate-500">Training Window:</span>{' '}
                    <span className="font-medium text-slate-900">
                      {prof.training_window_start} → {prof.training_window_end}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Last Backtest:</span>{' '}
                    <span className="font-medium text-slate-900">
                      {prof.last_backtest_at ? prof.last_backtest_at.slice(0, 10) : 'Pending'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1">
                  {prof.data_provenance.sources.map((src) => (
                    <span
                      key={src}
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700"
                    >
                      {src}
                    </span>
                  ))}
                </div>

                {prof.known_limitations.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-600">
                    {prof.known_limitations.slice(0, 3).map((lim, idx) => (
                      <li key={idx}>{lim}</li>
                    ))}
                  </ul>
                )}
              </div>

              {!isReadOnlyRole && (
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5">
                  <span className="text-[11px] text-slate-500">
                    {prof.active_model_mode === 'BASELINE_FALLBACK'
                      ? 'Serving simpler baseline automatically'
                      : 'Serving live analytic engine'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setToggleTarget(prof);
                      setToggleReason('');
                    }}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {prof.active_model_mode === 'BASELINE_FALLBACK'
                      ? 'Restore Live Model'
                      : 'Switch to Baseline'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* TAB 2: Monthly Backtests */}
      {subTab === 'backtests' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Period / Window</th>
                <th className="px-3 py-2.5">Model</th>
                <th className="px-3 py-2.5">Samples</th>
                <th className="px-3 py-2.5">Live WAPE</th>
                <th className="px-3 py-2.5">Baseline WAPE</th>
                <th className="px-3 py-2.5">80% Coverage</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Notes / Fallback Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(overview?.backtest_runs || []).map((run) => (
                <tr key={run.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-900">{run.eval_period_ym}</div>
                    <div className="text-[11px] text-slate-500">
                      {run.window_start} → {run.window_end}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-mono font-medium text-slate-900">
                      {run.model_id} ({run.model_version})
                    </div>
                    <div className="text-[11px] text-slate-500">vs {run.baseline_model_id}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono">{run.sample_count}</td>
                  <td className="px-3 py-2.5 font-mono">{formatBps(run.live_wape_bps)}</td>
                  <td className="px-3 py-2.5 font-mono">{formatBps(run.baseline_wape_bps)}</td>
                  <td className="px-3 py-2.5 font-mono">{formatBps(run.coverage80_bps)}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass(
                        run.status
                      )}`}
                    >
                      {run.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">
                    {run.fallback_reason || (run.status === 'INSUFFICIENT_DATA'
                      ? 'Waiting for more realized actuals to backtest'
                      : 'Within accuracy tolerances')}
                  </td>
                </tr>
              ))}
              {(overview?.backtest_runs || []).length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                    No monthly backtest runs recorded yet. Click "Run Monthly Backtest" above to
                    evaluate matured forecasts against realized daily totals.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: Human Overrides */}
      {subTab === 'overrides' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Figure</th>
                <th className="px-3 py-2.5">Model → Override</th>
                <th className="px-3 py-2.5">Mandatory Reason</th>
                <th className="px-3 py-2.5">Actor / Timestamp</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(overview?.overrides || []).map((ovr) => (
                <tr key={ovr.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-900">{ovr.figure_label}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {MODEL_DOMAIN_LABELS[ovr.domain] || ovr.domain}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="text-slate-500 line-through">{ovr.original_value_text}</div>
                    <div className="font-semibold text-indigo-800">{ovr.override_value_text}</div>
                  </td>
                  <td className="max-w-xs px-3 py-2.5 text-slate-700">{ovr.reason}</td>
                  <td className="px-3 py-2.5 text-slate-600">
                    <div>{ovr.overridden_by}</div>
                    <div className="text-[11px] text-slate-400">
                      {ovr.overridden_at.slice(0, 16).replace('T', ' ')}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        ovr.status === 'ACTIVE'
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {ovr.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {ovr.status === 'ACTIVE' && !isReadOnlyRole ? (
                      <Allow need="reports.view"><button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleRevertOverride(ovr.id, ovr.figure_label)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Revert
                      </button></Allow>
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        {ovr.revert_reason || '—'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {(overview?.overrides || []).length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                    No human overrides recorded yet. Open "About this number" on any forecast, risk
                    figure, or score to inspect inputs and record an audited override.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 4: Governed Figures Catalog */}
      {subTab === 'figures' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Filter domain:</span>
            <MazeSelect
              value={domainFilter}
              onChange={(e) => setDomainFilter(e.target.value as ModelDomain | 'all')}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
            >
              <option value="all">All domains</option>
              {(Object.keys(MODEL_DOMAIN_LABELS) as ModelDomain[]).map((d) => (
                <option key={d} value={d}>
                  {MODEL_DOMAIN_LABELS[d]}
                </option>
              ))}
            </MazeSelect>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Figure</th>
                  <th className="px-3 py-2.5">Domain</th>
                  <th className="px-3 py-2.5">Point / Override</th>
                  <th className="px-3 py-2.5">Confidence Interval</th>
                  <th className="px-3 py-2.5">Model & Calc Date</th>
                  <th className="px-3 py-2.5 text-right">Explainability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFigures.map((fig) => {
                  const prof =
                    profileByModel.get(`${fig.domain}::${fig.model_id}`) ||
                    profileByModel.get(fig.domain);
                  return (
                    <tr key={fig.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900">{fig.figure_label}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {fig.figure_key}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {MODEL_DOMAIN_LABELS[fig.domain] || fig.domain}
                      </td>
                      <td className="px-3 py-2.5">
                        {fig.active_override ? (
                          <div>
                            <div className="font-bold text-indigo-800">
                              {fig.active_override.override_value_text}
                            </div>
                            <div className="text-[11px] text-slate-400 line-through">
                              {fig.point_value_text}
                            </div>
                          </div>
                        ) : (
                          <span className="font-semibold text-slate-900">
                            {fig.point_value_text}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {fig.ci_lower_text && fig.ci_upper_text
                          ? `${fig.ci_lower_text} – ${fig.ci_upper_text}`
                          : 'Deterministic'}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-mono text-slate-800">
                          {fig.model_id} ({fig.model_version})
                        </div>
                        <div className="text-[11px] text-slate-500">Calc: {fig.calculation_date}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <AboutNumberTrigger
                          onClick={() => setAboutPayload(figureToAboutPayload(fig, prof))}
                        />
                      </td>
                    </tr>
                  );
                })}
                {filteredFigures.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                      Open any Analytics, Risk, Health, Inventory, Fraud, or Cash Runway tab to
                      automatically populate governed figures here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: Effective-Dated Rules */}
      {subTab === 'rules' && (
        <div className="space-y-3">
          {editingRuleKey && (
            <Allow need="reports.view"><form
              onSubmit={handleSaveRule}
              className="rounded-xl border border-slate-300 bg-slate-50 p-4 space-y-3"
            >
              <div className="text-xs font-semibold text-slate-900">
                Update Rule: {MODEL_GOVERNANCE_RULE_META[editingRuleKey]?.label || editingRuleKey}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-[11px] text-slate-600">
                    Value ({MODEL_GOVERNANCE_RULE_META[editingRuleKey]?.unit})
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={ruleValueInput}
                    onChange={(e) => setRuleValueInput(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600">Effective From</label>
                  <input
                    type="date"
                    value={ruleEffectiveFrom}
                    onChange={(e) => setRuleEffectiveFrom(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600">Verification Status</label>
                  <MazeSelect
                    value={ruleVerified}
                    onChange={(e) =>
                      setRuleVerified(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')
                    }
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="VERIFIED">VERIFIED</option>
                    <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600">Audit Note</label>
                  <input
                    type="text"
                    value={ruleNote}
                    onChange={(e) => setRuleNote(e.target.value)}
                    placeholder="Reason for threshold"
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busyAction}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Effective-Dated Rule
                </button>
                <button
                  type="button"
                  onClick={() => setEditingRuleKey(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form></Allow>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Rule</th>
                  <th className="px-3 py-2.5">Value</th>
                  <th className="px-3 py-2.5">Effective From</th>
                  <th className="px-3 py-2.5">Verification</th>
                  <th className="px-3 py-2.5">Scope</th>
                  <th className="px-3 py-2.5 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(overview?.rules || []).map((rule) => (
                  <tr key={rule.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">
                        {MODEL_GOVERNANCE_RULE_META[rule.rule_key]?.label || rule.rule_key}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {rule.note || MODEL_GOVERNANCE_RULE_META[rule.rule_key]?.description}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">
                      {rule.unit === 'bps'
                        ? formatBps(rule.value_int)
                        : rule.unit === 'flag'
                          ? rule.value_int >= 1
                            ? 'Enabled (1)'
                            : 'Disabled (0)'
                          : `${rule.value_int} ${rule.unit}`}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{rule.effective_from}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          rule.verification_status === 'VERIFIED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {rule.verification_status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {rule.business_id === '*' ? 'Platform Seed' : 'Business Override'}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {!isReadOnlyRole && (
                        <Allow need="reports.view"><button
                          type="button"
                          onClick={() => {
                            setEditingRuleKey(rule.rule_key);
                            setRuleValueInput(String(rule.value_int));
                            setRuleEffectiveFrom(new Date().toISOString().slice(0, 10));
                            setRuleVerified('VERIFIED');
                            setRuleNote(rule.note || '');
                          }}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Edit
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

      <AboutThisNumberDrawer
        open={Boolean(aboutPayload)}
        figurePayload={aboutPayload}
        sessionToken={sessionToken}
        businessUid={businessUid}
        staffHeaders={staffHeaders}
        isReadOnlyRole={isReadOnlyRole}
        onClose={() => setAboutPayload(null)}
        onOverrideChanged={() => void loadOverview()}
        onNotify={onNotify}
      />
    </div>
  );
};
