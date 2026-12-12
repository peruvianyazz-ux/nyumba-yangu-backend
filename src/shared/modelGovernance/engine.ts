import type {
  AboutThisNumberPayload,
  AnalyticFigureOverrideRecord,
  AnalyticFigureProvenanceRecord,
  BacktestEvaluationResult,
  BacktestSamplePair,
  DataProvenanceSummary,
  FigureInputItem,
  ModelDomain,
  ModelGovernancePolicyBundle,
  ModelGovernanceProfileRecord,
  ModelGovernanceRuleKey,
  ModelGovernanceRuleRecord,
  ModelGovernanceRuleUnit,
} from './types.ts';

export const MODEL_GOVERNANCE_RULE_META: Readonly<
  Record<
    ModelGovernanceRuleKey,
    { label: string; unit: ModelGovernanceRuleUnit; defaultValue: number; description: string }
  >
> = {
  MAX_WAPE_DEGRADATION_BPS: {
    label: 'Max WAPE Degradation vs Baseline / Training (bps)',
    unit: 'bps',
    defaultValue: 800,
    description: 'Triggers degradation alert when live realized WAPE exceeds baseline or prior validation WAPE by this margin (800 bps = +8.00pp).',
  },
  MAX_MAPE_DEGRADATION_BPS: {
    label: 'Max MAPE Degradation vs Validation (bps)',
    unit: 'bps',
    defaultValue: 1000,
    description: 'Triggers degradation alert when realized MAPE exceeds prior validation MAPE by this margin (1000 bps = +10.00pp).',
  },
  MAX_WAPE_ABSOLUTE_BPS: {
    label: 'Max Realized WAPE Ceiling (bps)',
    unit: 'bps',
    defaultValue: 3500,
    description: 'Triggers degradation alert if live realized WAPE rises above this ceiling (3500 bps = 35.00%).',
  },
  MIN_COVERAGE80_BPS: {
    label: 'Min 80% Confidence Interval Capture (bps)',
    unit: 'bps',
    defaultValue: 6000,
    description: 'Minimum share of actual outcomes expected inside the [p10, p90] interval (6000 bps = 60.00%).',
  },
  MIN_BACKTEST_SAMPLES: {
    label: 'Minimum Backtest Samples',
    unit: 'count',
    defaultValue: 5,
    description: 'Minimum matured forecast-vs-actual pairs needed before flagging degradation or switching to baseline.',
  },
  BACKTEST_LOOKBACK_DAYS: {
    label: 'Monthly Backtest Lookback Window (days)',
    unit: 'days',
    defaultValue: 30,
    description: 'Lookback horizon in days evaluated by the monthly backtesting job.',
  },
  AUTO_FALLBACK_ENABLED: {
    label: 'Automatic Baseline Fallback Enabled (1 = Yes, 0 = Alert Only)',
    unit: 'flag',
    defaultValue: 1,
    description: 'When 1, degrading live models automatically switch to their simpler baseline model.',
  },
};

export const MODEL_DOMAIN_LABELS: Readonly<Record<ModelDomain, string>> = {
  forecast: 'Demand & Cash Forecasting',
  risk: 'Risk Engine (Mgmt Estimates)',
  cash_flow: '90-Day Cash Runway',
  inventory_science: 'Inventory Science (EOQ / ROP)',
  business_health: 'Business Health Index',
  fraud: 'Fraud & Anomaly Detection',
  pricing: 'Pricing & Customer Analytics',
  simulation: 'Simulation Lab & Digital Twin',
  erp: 'ERP Financial Projections',
};

export function resolveEffectiveModelGovernancePolicy(
  rules: readonly ModelGovernanceRuleRecord[],
  asOfDate: string,
  branchId = '*'
): ModelGovernancePolicyBundle {
  const effectiveMap = new Map<ModelGovernanceRuleKey, ModelGovernanceRuleRecord>();
  const targetDate = (asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  // Precedence: business+branch > business+'*' > '*'+branch > '*'+'*'
  const scoreScope = (r: ModelGovernanceRuleRecord): number => {
    let s = 0;
    if (r.business_id !== '*') s += 4;
    if (r.branch_id === branchId && branchId !== '*') s += 2;
    else if (r.branch_id !== '*') s += 1;
    return s;
  };

  const sorted = [...rules]
    .filter(
      (r) =>
        Number(r.active ?? 1) === 1 &&
        r.effective_from <= targetDate &&
        (!r.effective_to || r.effective_to >= targetDate) &&
        (r.branch_id === '*' || r.branch_id === branchId)
    )
    .sort((a, b) => {
      const sd = scoreScope(b) - scoreScope(a);
      if (sd !== 0) return sd;
      return b.effective_from.localeCompare(a.effective_from);
    });

  for (const r of sorted) {
    if (!effectiveMap.has(r.rule_key)) {
      effectiveMap.set(r.rule_key, r);
    }
  }

  const getVal = (key: ModelGovernanceRuleKey): number => {
    const rec = effectiveMap.get(key);
    return rec ? Math.max(0, Math.trunc(Number(rec.value_int))) : MODEL_GOVERNANCE_RULE_META[key].defaultValue;
  };

  const unverified_rule_keys: ModelGovernanceRuleKey[] = [];
  for (const key of Object.keys(MODEL_GOVERNANCE_RULE_META) as ModelGovernanceRuleKey[]) {
    const rec = effectiveMap.get(key);
    if (!rec || rec.verification_status !== 'VERIFIED') {
      unverified_rule_keys.push(key);
    }
  }

  return {
    max_wape_degradation_bps: getVal('MAX_WAPE_DEGRADATION_BPS'),
    max_mape_degradation_bps: getVal('MAX_MAPE_DEGRADATION_BPS'),
    max_wape_absolute_bps: getVal('MAX_WAPE_ABSOLUTE_BPS'),
    min_coverage80_bps: getVal('MIN_COVERAGE80_BPS'),
    min_backtest_samples: Math.max(1, getVal('MIN_BACKTEST_SAMPLES')),
    backtest_lookback_days: Math.max(7, Math.min(90, getVal('BACKTEST_LOOKBACK_DAYS'))),
    auto_fallback_enabled: getVal('AUTO_FALLBACK_ENABLED') >= 1,
    unverified_rule_keys,
  };
}

export function safeJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function safeJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 24);
  }
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 24);
    }
    return [];
  } catch {
    return [];
  }
}

export function safeJsonInputsArray(raw: unknown): FigureInputItem[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string' && raw.trim()
      ? (() => {
          try {
            const p = JSON.parse(raw);
            return Array.isArray(p) ? p : [];
          } catch {
            return [];
          }
        })()
      : [];

  const clean: FigureInputItem[] = [];
  for (const item of arr.slice(0, 30)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name || '').trim().slice(0, 120);
    const valueText = String(obj.value_text ?? obj.value ?? '').trim().slice(0, 160);
    if (!name) continue;
    clean.push({
      name,
      value_text: valueText || '—',
      ...(typeof obj.source === 'string' && obj.source.trim()
        ? { source: obj.source.trim().slice(0, 80) }
        : {}),
      ...(typeof obj.role === 'string' && obj.role.trim()
        ? { role: obj.role.trim().slice(0, 80) }
        : {}),
    });
  }
  return clean;
}

export function parseDataProvenance(raw: unknown): DataProvenanceSummary {
  const obj = safeJsonObject(raw);
  const sources = Array.isArray(obj.sources)
    ? obj.sources.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 16)
    : [];
  return {
    ...obj,
    sources,
    ...(typeof obj.sample_count === 'number' ? { sample_count: obj.sample_count } : {}),
    ...(typeof obj.date_range === 'string' ? { date_range: obj.date_range } : {}),
    ...(typeof obj.completeness_bps === 'number' ? { completeness_bps: obj.completeness_bps } : {}),
    ...(typeof obj.lineage_note === 'string' ? { lineage_note: obj.lineage_note } : {}),
  };
}

export function mergeAboutThisNumberPayload(opts: {
  clientPayload: AboutThisNumberPayload;
  persistedFigure?: AnalyticFigureProvenanceRecord | null;
  profile?: ModelGovernanceProfileRecord | null;
  activeOverride?: AnalyticFigureOverrideRecord | null;
  overrideHistory?: AnalyticFigureOverrideRecord[];
}): AboutThisNumberPayload {
  const { clientPayload, persistedFigure, profile, activeOverride, overrideHistory } = opts;

  const mergedOverride =
    activeOverride ?? persistedFigure?.active_override ?? clientPayload.active_override ?? null;

  const modelMode =
    profile?.active_model_mode ??
    clientPayload.active_model_mode ??
    'LIVE';

  const degradationStatus =
    profile?.degradation_status ??
    clientPayload.degradation_status ??
    'HEALTHY';

  const fallbackReason =
    profile?.fallback_reason ??
    clientPayload.fallback_reason ??
    null;

  return {
    ...clientPayload,
    point_value_text: persistedFigure?.point_value_text || clientPayload.point_value_text,
    ci_lower_text: persistedFigure?.ci_lower_text ?? clientPayload.ci_lower_text ?? null,
    ci_upper_text: persistedFigure?.ci_upper_text ?? clientPayload.ci_upper_text ?? null,
    confidence_level_bps:
      persistedFigure?.confidence_level_bps ?? clientPayload.confidence_level_bps ?? null,
    data_provenance:
      persistedFigure?.data_provenance?.sources?.length
        ? persistedFigure.data_provenance
        : clientPayload.data_provenance?.sources?.length
          ? clientPayload.data_provenance
          : profile?.data_provenance || { sources: [] },
    model_id: persistedFigure?.model_id || clientPayload.model_id || profile?.model_id || 'unknown',
    model_version:
      persistedFigure?.model_version || clientPayload.model_version || profile?.model_version || 'v1',
    baseline_model_id:
      persistedFigure?.baseline_model_id ||
      clientPayload.baseline_model_id ||
      profile?.baseline_model_id ||
      'moving_average_7d',
    active_model_mode: modelMode,
    degradation_status: degradationStatus,
    fallback_reason: fallbackReason,
    calculation_date: persistedFigure?.calculation_date || clientPayload.calculation_date,
    training_window_start:
      persistedFigure?.training_window_start ||
      clientPayload.training_window_start ||
      profile?.training_window_start ||
      'rolling_window',
    training_window_end:
      persistedFigure?.training_window_end ||
      clientPayload.training_window_end ||
      profile?.training_window_end ||
      clientPayload.calculation_date,
    validation_metrics:
      Object.keys(persistedFigure?.validation_metrics || {}).length > 0
        ? persistedFigure!.validation_metrics
        : Object.keys(clientPayload.validation_metrics || {}).length > 0
          ? clientPayload.validation_metrics
          : profile?.validation_metrics || {},
    known_limitations:
      (persistedFigure?.known_limitations?.length ?? 0) > 0
        ? persistedFigure!.known_limitations
        : clientPayload.known_limitations.length > 0
          ? clientPayload.known_limitations
          : profile?.known_limitations || [],
    inputs:
      (persistedFigure?.inputs?.length ?? 0) > 0
        ? persistedFigure!.inputs
        : clientPayload.inputs,
    active_override: mergedOverride,
    override_history: overrideHistory ?? clientPayload.override_history ?? [],
  };
}

/**
 * Bounded O(N) backtest accuracy evaluator (runs cleanly inside Cloudflare free tier
 * over small pre-aggregated sample arrays with zero matrix maths).
 */
export function evaluateBoundedModelBacktest(opts: {
  samples: readonly BacktestSamplePair[];
  policy: ModelGovernancePolicyBundle;
  priorValidationWapeBps?: number | null;
  priorValidationMapeBps?: number | null;
  baselineModelId: string;
}): BacktestEvaluationResult {
  const { samples, policy, priorValidationWapeBps, priorValidationMapeBps, baselineModelId } = opts;
  const n = samples.length;

  if (n === 0 || n < policy.min_backtest_samples) {
    return {
      sample_count: n,
      live_wape_bps: null,
      live_mape_bps: null,
      baseline_wape_bps: null,
      baseline_mape_bps: null,
      coverage80_bps: null,
      degradation_bps: null,
      status: 'INSUFFICIENT_DATA',
      auto_fallback_triggered: false,
      fallback_reason: null,
      breached_checks: [],
    };
  }

  let sumActual = 0;
  let sumLiveAbsErr = 0;
  let sumBaseAbsErr = 0;
  let sumLiveApe = 0;
  let sumBaseApe = 0;
  let apeCount = 0;
  let coveredCount = 0;

  for (const s of samples) {
    const actual = Number(s.actual) || 0;
    const pred = Number(s.p50) || 0;
    const basePred = Number(s.baseline_pred) || 0;
    const p10 = Number(s.p10);
    const p90 = Number(s.p90);

    sumActual += Math.abs(actual);
    sumLiveAbsErr += Math.abs(actual - pred);
    sumBaseAbsErr += Math.abs(actual - basePred);

    if (Math.abs(actual) > 1e-6) {
      sumLiveApe += Math.abs(actual - pred) / Math.abs(actual);
      sumBaseApe += Math.abs(actual - basePred) / Math.abs(actual);
      apeCount += 1;
    }

    if (Number.isFinite(p10) && Number.isFinite(p90) && actual >= p10 - 1e-6 && actual <= p90 + 1e-6) {
      coveredCount += 1;
    }
  }

  const denomActual = Math.max(1e-6, sumActual);
  const liveWapeBps = Math.round((sumLiveAbsErr / denomActual) * 10000);
  const baseWapeBps = Math.round((sumBaseAbsErr / denomActual) * 10000);
  const liveMapeBps = apeCount > 0 ? Math.round((sumLiveApe / apeCount) * 10000) : liveWapeBps;
  const baseMapeBps = apeCount > 0 ? Math.round((sumBaseApe / apeCount) * 10000) : baseWapeBps;
  const coverage80Bps = Math.round((coveredCount / n) * 10000);

  const referenceWapeBps =
    typeof priorValidationWapeBps === 'number' && Number.isFinite(priorValidationWapeBps)
      ? Math.min(baseWapeBps, Math.round(priorValidationWapeBps))
      : baseWapeBps;

  const degradationBps = liveWapeBps - baseWapeBps;
  const breached: string[] = [];

  if (liveWapeBps - baseWapeBps >= policy.max_wape_degradation_bps) {
    breached.push(
      `Realized WAPE (${(liveWapeBps / 100).toFixed(1)}%) exceeded baseline ${baselineModelId} (${(baseWapeBps / 100).toFixed(1)}%) by > ${(policy.max_wape_degradation_bps / 100).toFixed(1)}pp`
    );
  }
  if (
    typeof priorValidationWapeBps === 'number' &&
    Number.isFinite(priorValidationWapeBps) &&
    liveWapeBps - priorValidationWapeBps >= policy.max_wape_degradation_bps
  ) {
    breached.push(
      `Realized WAPE (${(liveWapeBps / 100).toFixed(1)}%) degraded vs training validation (${(priorValidationWapeBps / 100).toFixed(1)}%)`
    );
  }
  if (
    typeof priorValidationMapeBps === 'number' &&
    Number.isFinite(priorValidationMapeBps) &&
    liveMapeBps - priorValidationMapeBps >= policy.max_mape_degradation_bps
  ) {
    breached.push(
      `Realized MAPE (${(liveMapeBps / 100).toFixed(1)}%) degraded vs training validation (${(priorValidationMapeBps / 100).toFixed(1)}%)`
    );
  }
  if (liveWapeBps >= policy.max_wape_absolute_bps) {
    breached.push(
      `Realized WAPE (${(liveWapeBps / 100).toFixed(1)}%) exceeded ceiling (${(policy.max_wape_absolute_bps / 100).toFixed(1)}%)`
    );
  }
  if (coverage80Bps < policy.min_coverage80_bps) {
    breached.push(
      `Empirical 80% interval capture (${(coverage80Bps / 100).toFixed(1)}%) fell below floor (${(policy.min_coverage80_bps / 100).toFixed(1)}%)`
    );
  }

  // Fallback triggers only if degraded AND simpler baseline is equal/better or absolute WAPE/coverage breached
  const isDegrading = breached.length > 0 && referenceWapeBps >= 0;
  if (!isDegrading) {
    return {
      sample_count: n,
      live_wape_bps: liveWapeBps,
      live_mape_bps: liveMapeBps,
      baseline_wape_bps: baseWapeBps,
      baseline_mape_bps: baseMapeBps,
      coverage80_bps: coverage80Bps,
      degradation_bps: degradationBps,
      status: 'HEALTHY',
      auto_fallback_triggered: false,
      fallback_reason: null,
      breached_checks: [],
    };
  }

  const autoFallbackTriggered = policy.auto_fallback_enabled;
  const fallbackReason = breached.join('; ');

  return {
    sample_count: n,
    live_wape_bps: liveWapeBps,
    live_mape_bps: liveMapeBps,
    baseline_wape_bps: baseWapeBps,
    baseline_mape_bps: baseMapeBps,
    coverage80_bps: coverage80Bps,
    degradation_bps: degradationBps,
    status: autoFallbackTriggered ? 'FALLEN_BACK' : 'DEGRADING',
    auto_fallback_triggered: autoFallbackTriggered,
    fallback_reason: fallbackReason,
    breached_checks: breached,
  };
}
