import { Allow } from '../Allow.tsx';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileWarning,
  GitBranch,
  History,
  Info,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { ComplianceStaffHeaders } from '../../lib/complianceApi.ts';
import { modelGovernanceApi } from '../../lib/modelGovernanceApi.ts';
import {
  MODEL_DOMAIN_LABELS,
  mergeAboutThisNumberPayload,
} from '../../shared/modelGovernance/engine.ts';
import type { AboutThisNumberPayload } from '../../shared/modelGovernance/types.ts';

export interface AboutNumberTriggerProps {
  onClick: () => void;
  compact?: boolean;
  label?: string;
  className?: string;
  title?: string;
}

export const AboutNumberTrigger: React.FC<AboutNumberTriggerProps> = ({
  onClick,
  compact = false,
  label,
  className = '',
  title = 'About this number: provenance, model version, confidence interval, inputs & overrides',
}) => {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={title}
      className={`inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 ${className}`}
    >
      <Info className="h-3 w-3 shrink-0" />
      <span>{label || (compact ? 'About' : 'About this number')}</span>
    </button>
  );
};

export interface AboutThisNumberDrawerProps {
  open: boolean;
  figurePayload: AboutThisNumberPayload | null;
  sessionToken?: string | null;
  businessUid?: string;
  staffHeaders?: ComplianceStaffHeaders;
  isReadOnlyRole?: boolean;
  onClose: () => void;
  onOverrideChanged?: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

function formatMetricKey(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\bbps\b/gi, '(%)')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatMetricValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number') {
    if (key.endsWith('_bps')) {
      return `${(value / 100).toFixed(2)}%`;
    }
    return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(3);
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const AboutThisNumberDrawer: React.FC<AboutThisNumberDrawerProps> = ({
  open,
  figurePayload,
  sessionToken,
  businessUid,
  staffHeaders,
  isReadOnlyRole = false,
  onClose,
  onOverrideChanged,
  onNotify,
}) => {
  const [loadingServer, setLoadingServer] = useState(false);
  const [resolved, setResolved] = useState<AboutThisNumberPayload | null>(figurePayload);
  const [overrideValue, setOverrideValue] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setResolved(figurePayload);
    setOverrideValue(figurePayload?.active_override?.override_value_text || '');
    setOverrideReason('');
    setErrorMsg(null);
  }, [figurePayload]);

  useEffect(() => {
    if (!open || !figurePayload || !sessionToken) return;
    let cancelled = false;
    setLoadingServer(true);
    modelGovernanceApi
      .getFigure(
        sessionToken,
        {
          business_id: businessUid,
          figure_key: figurePayload.figure_key,
          branch_id: figurePayload.branch_id,
          domain: figurePayload.domain,
        },
        staffHeaders
      )
      .then((res) => {
        if (cancelled) return;
        const merged = mergeAboutThisNumberPayload({
          clientPayload: figurePayload,
          persistedFigure: res.figure,
          profile: res.profile,
          activeOverride: res.active_override,
          overrideHistory: res.override_history,
        });
        setResolved(merged);
        if (merged.active_override) {
          setOverrideValue(merged.active_override.override_value_text);
        }
      })
      .catch(() => {
        // Offline or unpersisted figure keeps client provenance payload cleanly
      })
      .finally(() => {
        if (!cancelled) setLoadingServer(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, figurePayload, sessionToken, businessUid, staffHeaders]);

  const activeOverride = resolved?.active_override || null;
  const overrideHistory = resolved?.override_history || [];
  const metricEntries = useMemo(
    () => Object.entries(resolved?.validation_metrics || {}),
    [resolved]
  );

  if (!open || !resolved) return null;

  const isFallback = resolved.active_model_mode === 'BASELINE_FALLBACK';
  const isDegrading = resolved.degradation_status === 'DEGRADING';

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    const cleanVal = overrideValue.trim();
    const cleanReason = overrideReason.trim();
    if (!cleanVal) {
      setErrorMsg('Enter an override value.');
      return;
    }
    if (cleanReason.length < 3) {
      setErrorMsg('Provide a reason explaining why a human is overriding this estimate.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const parsedNum = Number(cleanVal.replace(/[^0-9.-]/g, ''));
      const maybeMinor =
        Number.isFinite(parsedNum) && cleanVal.toUpperCase().includes('KES')
          ? Math.round(parsedNum * 100)
          : null;

      await modelGovernanceApi.recordOverride(
        sessionToken,
        {
          business_id: businessUid,
          branch_id: resolved.branch_id || '__consolidated__',
          domain: resolved.domain,
          figure_key: resolved.figure_key,
          figure_label: resolved.figure_label,
          original_value_text: resolved.point_value_text,
          override_value_text: cleanVal,
          override_value_minor: maybeMinor,
          reason: cleanReason,
          unit: resolved.unit || 'KES',
          ci_lower_text: resolved.ci_lower_text ?? null,
          ci_upper_text: resolved.ci_upper_text ?? null,
          confidence_level_bps: resolved.confidence_level_bps ?? null,
          data_provenance: resolved.data_provenance,
          model_id: resolved.model_id,
          model_version: resolved.model_version,
          baseline_model_id: resolved.baseline_model_id,
          calculation_date: resolved.calculation_date,
          training_window_start: resolved.training_window_start,
          training_window_end: resolved.training_window_end,
          validation_metrics: resolved.validation_metrics,
          known_limitations: resolved.known_limitations,
          inputs: resolved.inputs,
        },
        staffHeaders
      );

      const refreshed = await modelGovernanceApi.getFigure(
        sessionToken,
        {
          business_id: businessUid,
          figure_key: resolved.figure_key,
          branch_id: resolved.branch_id,
          domain: resolved.domain,
        },
        staffHeaders
      );
      setResolved(
        mergeAboutThisNumberPayload({
          clientPayload: resolved,
          persistedFigure: refreshed.figure,
          profile: refreshed.profile,
          activeOverride: refreshed.active_override,
          overrideHistory: refreshed.override_history,
        })
      );
      setOverrideReason('');
      onNotify?.(`Human override recorded for "${resolved.figure_label}".`, 'ok');
      onOverrideChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save override.';
      setErrorMsg(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevertOverride = async () => {
    if (isReadOnlyRole || !activeOverride) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await modelGovernanceApi.revertOverride(
        sessionToken,
        activeOverride.id,
        {
          business_id: businessUid,
          reason: 'Reverted back to computed model estimate from About This Number panel',
        },
        staffHeaders
      );
      const refreshed = await modelGovernanceApi.getFigure(
        sessionToken,
        {
          business_id: businessUid,
          figure_key: resolved.figure_key,
          branch_id: resolved.branch_id,
          domain: resolved.domain,
        },
        staffHeaders
      );
      setResolved(
        mergeAboutThisNumberPayload({
          clientPayload: resolved,
          persistedFigure: refreshed.figure,
          profile: refreshed.profile,
          activeOverride: refreshed.active_override,
          overrideHistory: refreshed.override_history,
        })
      );
      setOverrideValue('');
      onNotify?.(`Reverted "${resolved.figure_label}" back to model output.`, 'ok');
      onOverrideChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to revert override.';
      setErrorMsg(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full flex flex-col bg-[#F8F8F8] dark:bg-black"
      role="dialog"
      aria-modal="true"
      aria-label="About this number"
    >
      <div
        className="flex h-full w-full max-w-4xl mx-auto flex-col overflow-hidden border-x border-slate-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A]"
      >
        {/* Top bar */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                <Info className="h-3 w-3" />
                About this number
              </span>
              <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 border border-emerald-200">
                {MODEL_DOMAIN_LABELS[resolved.domain] || resolved.domain}
              </span>
              {isFallback ? (
                <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 border border-amber-300">
                  Baseline Fallback Active
                </span>
              ) : isDegrading ? (
                <span className="rounded bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-900 border border-rose-300">
                  Accuracy Degrading
                </span>
              ) : (
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                  Live Model
                </span>
              )}
            </div>
            <h2 className="mt-1.5 truncate text-base font-semibold text-slate-900">
              {resolved.figure_label}
            </h2>
            <p className="text-[11px] text-slate-500">
              Key: <span className="font-mono">{resolved.figure_key}</span> • Scope:{' '}
              {resolved.branch_id === '__consolidated__' ? 'All Branches' : resolved.branch_id}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
            aria-label="Close panel"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm text-slate-800">
          {loadingServer && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Syncing persisted provenance & override ledger...
            </div>
          )}

          {/* Fallback or Degradation Warning */}
          {(isFallback || isDegrading) && resolved.fallback_reason && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <div className="font-semibold">
                  {isFallback
                    ? `Switched automatically to simpler baseline (${resolved.baseline_model_id})`
                    : 'Monthly backtest flagged accuracy drift'}
                </div>
                <p className="mt-0.5 text-amber-900">{resolved.fallback_reason}</p>
              </div>
            </div>
          )}

          {/* Active Human Override Banner */}
          {activeOverride && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-indigo-800">
                    Active Human Override
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-2">
                    <span className="text-lg font-bold text-indigo-950">
                      {activeOverride.override_value_text}
                    </span>
                    <span className="text-xs text-slate-600 line-through">
                      Model: {activeOverride.original_value_text}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-indigo-950">
                    <span className="font-semibold">Reason:</span> {activeOverride.reason}
                  </p>
                  <p className="mt-1 text-[11px] text-indigo-700">
                    Recorded by {activeOverride.overridden_by} on{' '}
                    {activeOverride.overridden_at.slice(0, 16).replace('T', ' ')}
                  </p>
                </div>
                {!isReadOnlyRole && (
                  <Allow need="reports.view"><button
                    type="button"
                    disabled={submitting}
                    onClick={handleRevertOverride}
                    className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-white px-2.5 py-1 text-xs font-medium text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Revert
                  </button></Allow>
                )}
              </div>
            </div>
          )}

          {/* Value & Confidence Interval */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                {activeOverride ? 'Original Model Estimate' : 'Calculated Figure'}
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900">
                {resolved.point_value_text}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Unit: {resolved.unit || 'KES'} • Calculated {resolved.calculation_date}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Confidence Interval
                {typeof resolved.confidence_level_bps === 'number'
                  ? ` (${(resolved.confidence_level_bps / 100).toFixed(0)}%)`
                  : ''}
              </div>
              <div className="mt-1 text-base font-semibold text-slate-900">
                {resolved.ci_lower_text && resolved.ci_upper_text
                  ? `${resolved.ci_lower_text}  →  ${resolved.ci_upper_text}`
                  : 'Deterministic point metric (no interval band)'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Baseline reference:{' '}
                <span className="font-mono">{resolved.baseline_model_id}</span>
              </div>
            </div>
          </div>

          {/* Model Lineage & Training Window */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <GitBranch className="h-3.5 w-3.5 text-emerald-700" />
              Model Version & Training Window
            </div>
            <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <div>
                <dt className="text-slate-500">Model Identifier</dt>
                <dd className="font-mono font-semibold text-slate-900">{resolved.model_id}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Model Version</dt>
                <dd className="font-mono font-semibold text-slate-900">{resolved.model_version}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Training / Fit Window</dt>
                <dd className="font-medium text-slate-900">
                  {resolved.training_window_start} → {resolved.training_window_end}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Fallback Model</dt>
                <dd className="font-mono text-slate-900">{resolved.baseline_model_id}</dd>
              </div>
            </dl>
          </div>

          {/* Data Provenance */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <Database className="h-3.5 w-3.5 text-emerald-700" />
              Data Provenance
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(resolved.data_provenance?.sources || []).map((src) => (
                <span
                  key={src}
                  className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700"
                >
                  {src}
                </span>
              ))}
              {(!resolved.data_provenance?.sources ||
                resolved.data_provenance.sources.length === 0) && (
                <span className="text-xs text-slate-500">Internal business ledger & POS tables</span>
              )}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600">
              {typeof resolved.data_provenance?.sample_count === 'number' && (
                <div>
                  Samples:{' '}
                  <span className="font-semibold text-slate-900">
                    {resolved.data_provenance.sample_count.toLocaleString()}
                  </span>
                </div>
              )}
              {typeof resolved.data_provenance?.completeness_bps === 'number' && (
                <div>
                  Completeness:{' '}
                  <span className="font-semibold text-slate-900">
                    {(resolved.data_provenance.completeness_bps / 100).toFixed(1)}%
                  </span>
                </div>
              )}
              {resolved.data_provenance?.date_range && (
                <div className="col-span-2">
                  Date Coverage:{' '}
                  <span className="font-medium text-slate-900">
                    {resolved.data_provenance.date_range}
                  </span>
                </div>
              )}
              {resolved.data_provenance?.lineage_note && (
                <div className="col-span-2 text-slate-600">
                  {resolved.data_provenance.lineage_note}
                </div>
              )}
            </div>
          </div>

          {/* Validation Metrics */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
              Validation Metrics
            </div>
            {metricEntries.length > 0 ? (
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                {metricEntries.map(([k, v]) => (
                  <div key={k} className="rounded bg-slate-50 px-2.5 py-1.5 border border-slate-100">
                    <div className="text-[11px] text-slate-500">{formatMetricKey(k)}</div>
                    <div className="font-semibold text-slate-900">{formatMetricValue(k, v)}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-slate-500">
                Deterministic formula or initial baseline prior to first monthly backtest.
              </p>
            )}
          </div>

          {/* Model Inputs */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-700" />
              Inputs Used ({resolved.inputs.length})
            </div>
            {resolved.inputs.length > 0 ? (
              <div className="mt-2 overflow-x-auto rounded border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-2.5 py-1.5 font-medium">Input</th>
                      <th className="px-2.5 py-1.5 font-medium">Value</th>
                      <th className="px-2.5 py-1.5 font-medium">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {resolved.inputs.map((inp, idx) => (
                      <tr key={`${inp.name}_${idx}`}>
                        <td className="px-2.5 py-1.5 font-medium text-slate-800">{inp.name}</td>
                        <td className="px-2.5 py-1.5 font-mono text-slate-900">
                          {inp.value_text}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-500">{inp.source || inp.role || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-slate-500">No granular input parameters recorded.</p>
            )}
          </div>

          {/* Known Limitations */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <FileWarning className="h-3.5 w-3.5 text-amber-600" />
              Known Limitations
            </div>
            {resolved.known_limitations.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700">
                {resolved.known_limitations.map((lim, idx) => (
                  <li key={idx}>{lim}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-xs text-slate-500">
                Assumes historical ledger completeness and consistent tax/price posting.
              </p>
            )}
          </div>

          {/* Human Override Form */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <ShieldAlert className="h-3.5 w-3.5 text-indigo-700" />
              Human Override (With Mandatory Audit Reason)
            </div>
            {isReadOnlyRole ? (
              <p className="mt-1.5 text-xs text-slate-500">
                Read-only role cannot record or revert overrides.
              </p>
            ) : !sessionToken ? (
              <p className="mt-1.5 text-xs text-slate-500">
                Sign in with an active business session to record an audited override.
              </p>
            ) : (
              <Allow need="reports.view"><form onSubmit={handleSaveOverride} className="mt-2.5 space-y-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Override Value (e.g. KES 480,000 or 78%)
                  </label>
                  <input
                    type="text"
                    value={overrideValue}
                    onChange={(e) => setOverrideValue(e.target.value)}
                    placeholder={`Replace ${resolved.point_value_text}`}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Mandatory Override Reason
                  </label>
                  <textarea
                    rows={2}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="e.g. Confirmed bulk wholesale order or seasonal holiday closure not yet in ledger"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                {errorMsg && (
                  <p className="text-xs font-medium text-rose-700">{errorMsg}</p>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : activeOverride ? 'Update Override' : 'Record Override'}
                </button>
              </form></Allow>
            )}
          </div>

          {/* Override History */}
          {overrideHistory.length > 0 && (
            <div className="rounded-lg border border-slate-200 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
                <History className="h-3.5 w-3.5 text-slate-600" />
                Override Audit History ({overrideHistory.length})
              </div>
              <div className="mt-2 space-y-2">
                {overrideHistory.map((item) => (
                  <div
                    key={item.id}
                    className="rounded border border-slate-100 bg-slate-50 px-2.5 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {item.original_value_text} → {item.override_value_text}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          item.status === 'ACTIVE'
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <div className="mt-0.5 text-slate-700">{item.reason}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      By {item.overridden_by} • {item.overridden_at.slice(0, 16).replace('T', ' ')}
                      {item.reverted_at ? ` • Reverted: ${item.revert_reason || 'yes'}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
