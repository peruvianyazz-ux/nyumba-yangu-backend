import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  Coins,
  Cpu,
  GitCompare,
  Layers,
  Package,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  Sliders,
  Trash2,
  TrendingUp,
  Truck,
  Users,
  Wrench,
} from 'lucide-react';
import {
  DEFAULT_MOBILE_MAX_RUNS,
  DEFAULT_MONTE_CARLO_RUNS,
  detectMobileSimulationContext,
} from '../../analytics/montecarlo.ts';
import { MonteCarloWorkerClient } from '../../analytics/montecarloClient.ts';
import {
  deleteSimulationScenario,
  fetchSimulationLabInputs,
  saveDigitalTwin,
  saveSimulationScenario,
  upsertSimulationRule,
} from '../../lib/simulationLabApi.ts';
import {
  createDefaultWhatIfLevers,
  createFallbackDigitalTwin,
  WHAT_IF_PRESET_CATALOG,
} from '../../shared/simulationLab/engine.ts';
import type {
  BusinessDigitalTwin,
  MonteCarloSimulationSummary,
  PercentileDistribution,
  SavedSimulationScenarioRecord,
  SimulationLabRuleRecord,
  SimulationPolicyBundle,
  SimulationRuleKey,
  WhatIfPresetId,
  WhatIfScenarioLevers,
  WhatIfSimulationResult,
} from '../../shared/simulationLab/types.ts';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from '../modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from '../modelGovernance/useGovernedFigures.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../../shared/modelGovernance/types.ts';

interface SimulationLabConsoleProps {
  sessionToken?: string | null;
  businessUid?: string;
  shopName?: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type SimLabSubTab = 'whatif_lab' | 'digital_twin' | 'compare' | 'rules';

const RULE_LABELS: Record<SimulationRuleKey, string> = {
  SIM_DEFAULT_RUNS_DESKTOP: 'Default Monte Carlo Runs (Desktop/Web)',
  SIM_MAX_RUNS_MOBILE: 'Max Monte Carlo Runs (Mobile / Android Cap)',
  SIM_DEFAULT_HORIZON_DAYS: 'Default Horizon (Days)',
  SIM_VAT_EFFECTIVE_BPS: 'Effective VAT Rate (bps, 1600 = 16%)',
  SIM_CORP_TAX_EFFECTIVE_BPS: 'Effective Income / Corporate Tax (bps)',
  SIM_EMPLOYER_STATUTORY_BPS: 'Employer Statutory Payroll On-Cost (bps)',
  SIM_PRICE_ELASTICITY_BPS: 'Price Elasticity Prior (bps, -8500 = -0.85)',
  SIM_HOLDING_COST_ANNUAL_BPS: 'Annual Inventory Carrying Cost (bps)',
  SIM_MIN_CASH_FLOOR_MINOR: 'Minimum Cash Buffer Floor (minor units)',
};

function fmtMinor(minor: number | null | undefined, currency = 'KES'): string {
  const n = Number(minor || 0) / 100;
  return `${currency} ${n.toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function fmtSignedMinor(minor: number | null | undefined, currency = 'KES'): string {
  const v = Number(minor || 0);
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}${fmtMinor(Math.abs(v), currency)}`;
}

function fmtBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return '—';
  return `${(bps / 100).toFixed(2)}%`;
}

function fmtSignedBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return '—';
  const sign = bps > 0 ? '+' : bps < 0 ? '-' : '';
  return `${sign}${(Math.abs(bps) / 100).toFixed(2)}%`;
}

const DistributionHistogramSvg: React.FC<{
  title: string;
  dist: PercentileDistribution;
  currency: string;
}> = ({ title, dist, currency }) => {
  const bins = dist.histogram || [];
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const width = 360;
  const height = 112;
  const padBottom = 18;
  const plotH = height - padBottom - 8;
  const barW = bins.length > 0 ? Math.floor((width - 16) / bins.length) : 20;

  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-[#475569]">
          {title}
        </div>
        <div className="font-mono text-xs font-semibold text-[#0F172A] tabular-nums">
          P50: {fmtMinor(dist.p50_minor, currency)}
        </div>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-28 w-full overflow-visible"
        role="img"
        aria-label={`${title} Monte Carlo distribution histogram`}
      >
        <line
          x1={8}
          y1={plotH + 8}
          x2={width - 8}
          y2={plotH + 8}
          stroke="#CBD5E1"
          strokeWidth={1}
        />
        {bins.map((bin, idx) => {
          const barHeight = Math.max(2, Math.round((bin.count / maxCount) * plotH));
          const x = 8 + idx * barW + 2;
          const y = 8 + (plotH - barHeight);
          const fill = bin.is_negative ? '#DC2626' : '#0F5132';
          return (
            <g key={`${bin.min_minor}_${idx}`}>
              <rect
                x={x}
                y={y}
                width={Math.max(4, barW - 4)}
                height={barHeight}
                rx={2}
                fill={fill}
                fillOpacity={0.85}
              >
                <title>{`${fmtMinor(bin.min_minor, currency)} to ${fmtMinor(
                  bin.max_minor,
                  currency
                )}: ${bin.count} runs`}</title>
              </rect>
            </g>
          );
        })}
        <text x={8} y={height - 3} fontSize={9} fill="#64748B">
          Min {fmtMinor(dist.min_minor, currency)}
        </text>
        <text
          x={width - 8}
          y={height - 3}
          fontSize={9}
          fill="#64748B"
          textAnchor="end"
        >
          Max {fmtMinor(dist.max_minor, currency)}
        </text>
      </svg>
      <div className="mt-2 grid grid-cols-3 gap-2 border-t border-[#F1F5F9] pt-2 text-[11px] text-[#475569]">
        <div>
          P10:{' '}
          <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
            {fmtMinor(dist.p10_minor, currency)}
          </span>
        </div>
        <div className="text-center">
          Mean:{' '}
          <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
            {fmtMinor(dist.mean_minor, currency)}
          </span>
        </div>
        <div className="text-right">
          P90:{' '}
          <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
            {fmtMinor(dist.p90_minor, currency)}
          </span>
        </div>
      </div>
    </div>
  );
};

export const SimulationLabConsole: React.FC<SimulationLabConsoleProps> = ({
  sessionToken,
  businessUid,
  shopName,
  isReadOnlyRole = false,
  onNotify,
}) => {
  const workerRef = useRef<MonteCarloWorkerClient | null>(null);
  const isMobileEnv = useMemo(() => detectMobileSimulationContext(), []);

  const [subTab, setSubTab] = useState<SimLabSubTab>('whatif_lab');
  const [branchId, setBranchId] = useState<string>('__consolidated__');
  const [branches, setBranches] = useState<
    Array<{ id: string; code: string; name: string; is_default: boolean }>
  >([{ id: 'main', code: 'MAIN', name: 'Main Branch', is_default: true }]);

  const [twin, setTwin] = useState<BusinessDigitalTwin>(() =>
    createFallbackDigitalTwin({
      business_id: businessUid || 'biz',
      branch_id: '__consolidated__',
      name: shopName ? `${shopName} Digital Twin` : 'Business Digital Twin',
    })
  );
  const [hasSavedTwin, setHasSavedTwin] = useState(false);
  const [rules, setRules] = useState<SimulationLabRuleRecord[]>([]);
  const [policy, setPolicy] = useState<SimulationPolicyBundle | null>(null);
  const [scenarios, setScenarios] = useState<SavedSimulationScenarioRecord[]>([]);

  const [seed, setSeed] = useState<number>(20260401);
  const [requestedRuns, setRequestedRuns] = useState<number>(
    DEFAULT_MONTE_CARLO_RUNS
  );
  const [levers, setLevers] = useState<WhatIfScenarioLevers>(() =>
    createDefaultWhatIfLevers('price_change')
  );
  const [simResult, setSimResult] = useState<WhatIfSimulationResult | null>(null);

  const [loading, setLoading] = useState<boolean>(false);
  const [runningSim, setRunningSim] = useState<boolean>(false);
  const [savingTwin, setSavingTwin] = useState<boolean>(false);
  const [savingScenario, setSavingScenario] = useState<boolean>(false);

  const [scenarioName, setScenarioName] = useState<string>('Price +10% Elasticity Test');
  const [scenarioNotes, setScenarioNotes] = useState<string>('');
  const [compareIds, setCompareIds] = useState<string[]>([]);

  // Rule editor state
  const [ruleKeyEdit, setRuleKeyEdit] = useState<SimulationRuleKey>(
    'SIM_VAT_EFFECTIVE_BPS'
  );
  const [ruleValEdit, setRuleValEdit] = useState<string>('0');
  const [ruleDateEdit, setRuleDateEdit] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [ruleStatusEdit, setRuleStatusEdit] = useState<
    'VERIFIED' | 'NEEDS_VERIFICATION'
  >('VERIFIED');
  const [ruleNoteEdit, setRuleNoteEdit] = useState<string>('');
  const [savingRule, setSavingRule] = useState<boolean>(false);

  const getWorker = useCallback(() => {
    if (!workerRef.current) {
      workerRef.current = new MonteCarloWorkerClient();
    }
    return workerRef.current;
  }, []);

  useEffect(() => {
    return () => {
      workerRef.current?.dispose();
      workerRef.current = null;
    };
  }, []);

  const executeSimulation = useCallback(
    async (
      targetTwin: BusinessDigitalTwin,
      targetLevers: WhatIfScenarioLevers,
      opts?: { seed?: number; runs?: number; maxMobileRuns?: number }
    ) => {
      setRunningSim(true);
      try {
        const res = await getWorker().runWhatIfComparison(
          targetTwin,
          targetLevers,
          {
            seed: opts?.seed ?? seed,
            runs: opts?.runs ?? requestedRuns,
            isMobile: isMobileEnv,
            maxMobileRuns:
              opts?.maxMobileRuns ?? policy?.max_runs_mobile ?? DEFAULT_MOBILE_MAX_RUNS,
          }
        );
        setSimResult(res);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Monte Carlo simulation failed.',
          'err'
        );
      } finally {
        setRunningSim(false);
      }
    },
    [getWorker, isMobileEnv, onNotify, policy?.max_runs_mobile, requestedRuns, seed]
  );

  const hydrateFromServer = useCallback(
    async (opts?: { resetToLive?: boolean; targetBranch?: string }) => {
      setLoading(true);
      try {
        const b = opts?.targetBranch ?? branchId;
        const data = await fetchSimulationLabInputs(sessionToken, {
          branch_id: b,
          reset_to_live: opts?.resetToLive,
        });
        setTwin(data.twin);
        setHasSavedTwin(data.has_saved_twin);
        setRules(data.rules || []);
        setPolicy(data.policy);
        if (data.branches?.length) setBranches(data.branches);
        setScenarios(data.scenarios || []);
        setCompareIds((prev) =>
          prev.length > 0
            ? prev.filter((id) => data.scenarios.some((s) => s.id === id))
            : (data.scenarios || []).slice(0, 3).map((s) => s.id)
        );
        const defaultRuns = data.policy?.default_runs_desktop || DEFAULT_MONTE_CARLO_RUNS;
        setRequestedRuns(defaultRuns);
        const initialLevers = createDefaultWhatIfLevers(
          levers.preset,
          data.policy?.price_elasticity_bps ?? -8500
        );
        if (opts?.resetToLive) {
          onNotify('Digital Twin refreshed from live ERP metrics.', 'ok');
        }
        await executeSimulation(data.twin, levers.preset ? levers : initialLevers, {
          runs: defaultRuns,
          maxMobileRuns: data.policy?.max_runs_mobile ?? DEFAULT_MOBILE_MAX_RUNS,
        });
      } catch (err) {
        // Offline / preview fallback: still run client-side simulation immediately
        onNotify(
          err instanceof Error
            ? `Loaded offline twin fallback: ${err.message}`
            : 'Using offline Digital Twin fallback.',
          'err'
        );
        await executeSimulation(twin, levers);
      } finally {
        setLoading(false);
      }
    },
    [branchId, executeSimulation, levers, onNotify, sessionToken, twin]
  );

  useEffect(() => {
    void hydrateFromServer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);

  const handleSelectPreset = (preset: WhatIfPresetId) => {
    const nextLevers = createDefaultWhatIfLevers(
      preset,
      policy?.price_elasticity_bps ?? -8500
    );
    setLevers(nextLevers);
    const meta = WHAT_IF_PRESET_CATALOG.find((p) => p.id === preset);
    if (meta) {
      setScenarioName(`${meta.label} (${twin.horizon_days}d)`);
    }
    void executeSimulation(twin, nextLevers);
  };

  const handleSaveTwin = async () => {
    if (isReadOnlyRole) {
      onNotify('Read-only role cannot save Digital Twin configuration.', 'err');
      return;
    }
    setSavingTwin(true);
    try {
      const res = await saveDigitalTwin({ branch_id: branchId, twin }, sessionToken);
      setTwin(res.twin);
      setHasSavedTwin(true);
      onNotify('Business Digital Twin configuration saved.', 'ok');
      await executeSimulation(res.twin, levers);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to save Digital Twin.',
        'err'
      );
    } finally {
      setSavingTwin(false);
    }
  };

  const handleSaveScenario = async () => {
    if (!simResult) {
      onNotify('Run a simulation first before saving the scenario.', 'err');
      return;
    }
    const cleanName = scenarioName.trim();
    if (!cleanName) {
      onNotify('Enter a scenario name before saving.', 'err');
      return;
    }
    setSavingScenario(true);
    try {
      const res = await saveSimulationScenario(
        {
          branch_id: branchId,
          name: cleanName,
          scenario_preset: levers.preset,
          notes: scenarioNotes.trim() || null,
          seed: simResult.scenario.seed,
          run_count: simResult.scenario.effective_runs,
          horizon_days: simResult.scenario.horizon_days,
          levers,
          twin_snapshot: simResult.scenario_twin,
          baseline_summary: simResult.baseline,
          scenario_summary: simResult.scenario,
          delta_summary: simResult.deltas,
        },
        sessionToken
      );
      setScenarios((prev) => [res.scenario, ...prev]);
      setCompareIds((prev) => [res.scenario.id, ...prev].slice(0, 4));
      onNotify(`Saved scenario "${res.scenario.name}" for comparison.`, 'ok');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to save scenario.',
        'err'
      );
    } finally {
      setSavingScenario(false);
    }
  };

  const handleDeleteScenario = async (id: string) => {
    try {
      await deleteSimulationScenario(id, sessionToken);
      setScenarios((prev) => prev.filter((s) => s.id !== id));
      setCompareIds((prev) => prev.filter((c) => c !== id));
      onNotify('Saved scenario removed.', 'ok');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not delete scenario.',
        'err'
      );
    }
  };

  const handleLoadScenarioIntoLab = (rec: SavedSimulationScenarioRecord) => {
    setLevers(rec.levers);
    setSeed(rec.seed);
    setRequestedRuns(rec.run_count);
    setScenarioName(`${rec.name} (Copy)`);
    setScenarioNotes(rec.notes || '');
    setSubTab('whatif_lab');
    void executeSimulation(twin, rec.levers, {
      seed: rec.seed,
      runs: rec.run_count,
    });
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRule(true);
    try {
      const parsedVal = Math.round(Number(ruleValEdit || 0));
      const res = await upsertSimulationRule(
        {
          rule_key: ruleKeyEdit,
          value_int: parsedVal,
          branch_id: branchId === '__consolidated__' ? '*' : branchId,
          effective_from: ruleDateEdit,
          verification_status: ruleStatusEdit,
          note: ruleNoteEdit.trim() || undefined,
        },
        sessionToken
      );
      setRules(res.rules);
      setPolicy(res.policy);
      onNotify(`Saved rule ${ruleKeyEdit}.`, 'ok');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to save simulation rule.',
        'err'
      );
    } finally {
      setSavingRule(false);
    }
  };

  const currency = twin.currency || 'KES';
  const unverifiedCount = policy?.unverified_rule_keys?.length ?? 0;

  const selectedCompareScenarios = useMemo(
    () => scenarios.filter((s) => compareIds.includes(s.id)).slice(0, 4),
    [compareIds, scenarios]
  );

  const calcDate = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const governedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    if (!simResult) return [];
    const sc = simResult.scenario;
    const winStart = simResult.scenario_twin.as_of_date || calcDate;
    const sources = ['business_digital_twin', 'simulation_lab_rules', 'monte_carlo_worker'];
    const limitations = [
      `Seeded Monte Carlo (${sc.effective_runs} trials, seed=${seed}) over ${sc.horizon_days}-day horizon.`,
      unverifiedCount > 0
        ? `${unverifiedCount} simulation policy rule(s) remain NEEDS_VERIFICATION.`
        : 'All simulation elasticity & tax parameters verified.',
    ];
    return [
      {
        figure_key: `sim_ending_cash_${branchId}_${sc.horizon_days}d`,
        figure_label: `Simulated Ending Cash (${sc.horizon_days}d P50)`,
        domain: 'simulation',
        branch_id: branchId || '__consolidated__',
        point_value_text: fmtMinor(sc.ending_cash_distribution.p50_minor, currency),
        point_value_minor: sc.ending_cash_distribution.p50_minor,
        unit: currency,
        ci_lower_text: fmtMinor(sc.ending_cash_distribution.p10_minor, currency),
        ci_upper_text: fmtMinor(sc.ending_cash_distribution.p90_minor, currency),
        confidence_level_bps: 8000,
        data_provenance: { sources, preset: levers.preset },
        model_id: 'monte_carlo_digital_twin_v1',
        model_version: 'mc_twin_v1',
        baseline_model_id: 'deterministic_baseline_twin',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { run_count: sc.effective_runs, seed },
        known_limitations: limitations,
        inputs: [
          { name: 'Horizon', value_text: `${sc.horizon_days} days`, role: 'horizon' },
          { name: 'Min Trough (P10)', value_text: fmtMinor(sc.min_cash_trough_p10_minor, currency), role: 'trough' },
          { name: 'Delta vs Base', value_text: fmtSignedMinor(simResult.deltas.ending_cash_p50_delta_minor, currency), role: 'delta' },
        ],
      },
      {
        figure_key: `sim_net_profit_${branchId}_${sc.horizon_days}d`,
        figure_label: `Simulated Net Profit (${sc.horizon_days}d P50)`,
        domain: 'simulation',
        branch_id: branchId || '__consolidated__',
        point_value_text: fmtMinor(sc.profit_distribution.p50_minor, currency),
        point_value_minor: sc.profit_distribution.p50_minor,
        unit: currency,
        ci_lower_text: fmtMinor(sc.profit_distribution.p10_minor, currency),
        ci_upper_text: fmtMinor(sc.profit_distribution.p90_minor, currency),
        confidence_level_bps: 8000,
        data_provenance: { sources, preset: levers.preset },
        model_id: 'monte_carlo_digital_twin_v1',
        model_version: 'mc_twin_v1',
        baseline_model_id: 'deterministic_baseline_twin',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { run_count: sc.effective_runs, seed },
        known_limitations: limitations,
        inputs: [
          { name: 'Revenue P50', value_text: fmtMinor(sc.revenue_p50_minor, currency), role: 'revenue' },
          { name: 'Delta vs Base', value_text: fmtSignedMinor(simResult.deltas.profit_p50_delta_minor, currency), role: 'delta' },
        ],
      },
      {
        figure_key: `sim_break_even_${branchId}_${sc.horizon_days}d`,
        figure_label: 'Simulated Monthly Break-Even Revenue',
        domain: 'simulation',
        branch_id: branchId || '__consolidated__',
        point_value_text: `${fmtMinor(sc.break_even.monthly_break_even_revenue_minor, currency)}/mo`,
        point_value_minor: sc.break_even.monthly_break_even_revenue_minor,
        unit: currency,
        data_provenance: { sources, preset: levers.preset },
        model_id: 'monte_carlo_digital_twin_v1',
        model_version: 'mc_twin_v1',
        baseline_model_id: 'deterministic_baseline_twin',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { contribution_margin_bps: sc.break_even.contribution_margin_bps },
        known_limitations: limitations,
        inputs: [
          { name: 'Contribution Margin', value_text: fmtBps(sc.break_even.contribution_margin_bps), role: 'margin' },
          { name: 'Break-Even Units/Day', value_text: String(sc.break_even.daily_break_even_units), role: 'units' },
        ],
      },
      {
        figure_key: `sim_working_capital_${branchId}_${sc.horizon_days}d`,
        figure_label: 'Simulated Net Working Capital',
        domain: 'simulation',
        branch_id: branchId || '__consolidated__',
        point_value_text: fmtMinor(sc.working_capital.net_working_capital_minor, currency),
        point_value_minor: sc.working_capital.net_working_capital_minor,
        unit: currency,
        data_provenance: { sources, preset: levers.preset },
        model_id: 'monte_carlo_digital_twin_v1',
        model_version: 'mc_twin_v1',
        baseline_model_id: 'deterministic_baseline_twin',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: { ccc_days: sc.working_capital.cash_conversion_cycle_days },
        known_limitations: limitations,
        inputs: [
          { name: 'Cash Conversion Cycle', value_text: `${sc.working_capital.cash_conversion_cycle_days}d`, role: 'ccc' },
          { name: 'Carrying Cost', value_text: fmtMinor(sc.working_capital.inventory_holding_cost_minor, currency), role: 'cost' },
        ],
      },
      {
        figure_key: `sim_shortfall_risk_${branchId}_${sc.horizon_days}d`,
        figure_label: `Simulated Cash Shortfall Risk (${sc.horizon_days}d)`,
        domain: 'simulation',
        branch_id: branchId || '__consolidated__',
        point_value_text: fmtBps(sc.risk.cash_shortfall_probability_bps),
        unit: 'bps',
        data_provenance: { sources, preset: levers.preset },
        model_id: 'monte_carlo_digital_twin_v1',
        model_version: 'mc_twin_v1',
        baseline_model_id: 'deterministic_baseline_twin',
        calculation_date: calcDate,
        training_window_start: winStart,
        training_window_end: calcDate,
        validation_metrics: {
          loss_probability_bps: sc.risk.loss_probability_bps,
          var_95_profit_minor: sc.risk.var_95_profit_minor,
        },
        known_limitations: limitations,
        inputs: [
          { name: 'Loss Probability', value_text: fmtBps(sc.risk.loss_probability_bps), role: 'loss_prob' },
          { name: 'Profit VaR (95%)', value_text: fmtMinor(sc.risk.var_95_profit_minor, currency), role: 'var95' },
        ],
      },
    ];
  }, [branchId, calcDate, currency, levers.preset, seed, simResult, unverifiedCount]);

  const { openAbout, drawerProps } = useGovernedFigures(
    { sessionToken, businessUid, isReadOnlyRole, onNotify },
    governedFigures
  );

  return (
    <div className="space-y-4">
      {/* Header & Execution Controls */}
      <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="h-5 w-5 text-[#0F5132]" />
              <h2 className="text-lg font-bold text-[#0F172A]">
                Monte Carlo Simulation Lab & Digital Twin
              </h2>
              {hasSavedTwin && (
                <span className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#0F5132]">
                  Custom Twin Active
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#475569]">
              Seeded Web Worker Monte Carlo distributions over sales, supplier lead times, COGS &amp; operating expenses paired with your configurable 7-pillar Business Digital Twin.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <MazeSelect
              aria-label="Simulation Branch Scope"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A]"
            >
              <option value="__consolidated__">All Branches (Consolidated)</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </MazeSelect>

            <MazeSelect
              aria-label="Simulation Horizon Days"
              value={twin.horizon_days}
              onChange={(e) => {
                const days = Number(e.target.value);
                const updated = { ...twin, horizon_days: days };
                setTwin(updated);
                void executeSimulation(updated, levers);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A]"
            >
              <option value={30}>30 Days (1 Mo)</option>
              <option value={60}>60 Days (2 Mo)</option>
              <option value={90}>90 Days (Quarter)</option>
              <option value={180}>180 Days (6 Mo)</option>
              <option value={365}>365 Days (1 Yr)</option>
            </MazeSelect>

            <div className="flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-1">
              <span className="text-[11px] font-medium text-[#64748B]">Runs</span>
              <input
                type="number"
                aria-label="Monte Carlo Run Count"
                min={50}
                max={20000}
                step={250}
                value={requestedRuns}
                onChange={(e) => setRequestedRuns(Number(e.target.value) || DEFAULT_MONTE_CARLO_RUNS)}
                className="w-16 bg-transparent text-right font-mono text-xs font-semibold text-[#0F172A] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-1">
              <span className="text-[11px] font-medium text-[#64748B]">Seed</span>
              <input
                type="number"
                aria-label="Monte Carlo Random Seed"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value) || 20260401)}
                className="w-20 bg-transparent text-right font-mono text-xs font-semibold text-[#0F172A] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  const next = Math.floor(10000000 + Math.random() * 89999999);
                  setSeed(next);
                  void executeSimulation(twin, levers, { seed: next });
                }}
                title="Randomize Seed"
                className="rounded px-1 text-[11px] font-semibold text-[#0F5132] hover:bg-[#ECFDF5]"
              >
                ↻
              </button>
            </div>

            <button
              type="button"
              onClick={() => void executeSimulation(twin, levers)}
              disabled={runningSim}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-60"
            >
              <Play className="h-3.5 w-3.5" />
              {runningSim ? 'Running...' : 'Run Simulation'}
            </button>

            <button
              type="button"
              onClick={() => void hydrateFromServer({ resetToLive: true })}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
              title="Re-hydrate Digital Twin from live ERP data"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync ERP
            </button>
          </div>
        </div>

        {/* Worker Telemetry Strip & Mobile Cap Notice */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-2.5 text-[11px] text-[#475569]">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Effective Trials:{' '}
              <strong className="font-mono text-[#0F172A]">
                {simResult ? simResult.scenario.effective_runs.toLocaleString() : requestedRuns.toLocaleString()}
              </strong>
              {simResult?.scenario.capped_for_mobile && (
                <span className="ml-1.5 rounded bg-[#FEF3C7] px-1.5 py-0.5 font-semibold text-[#92400E]">
                  Mobile Capped (max {policy?.max_runs_mobile ?? DEFAULT_MOBILE_MAX_RUNS})
                </span>
              )}
            </span>
            {simResult && (
              <span>
                Web Worker Time:{' '}
                <strong className="font-mono text-[#0F172A]">
                  {simResult.baseline.elapsed_ms + simResult.scenario.elapsed_ms} ms
                </strong>
              </span>
            )}
            <span>
              Twin Bottleneck:{' '}
              <strong className="uppercase text-[#0F172A]">
                {simResult?.scenario_twin.capacity.capacity_bottleneck || twin.capacity.capacity_bottleneck}
              </strong>
            </span>
          </div>

          {unverifiedCount > 0 && (
            <button
              type="button"
              onClick={() => setSubTab('rules')}
              className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FEFCE8] px-2 py-0.5 text-[11px] font-semibold text-[#A16207]"
            >
              <AlertTriangle className="h-3 w-3" />
              {unverifiedCount} rules marked NEEDS_VERIFICATION
            </button>
          )}
        </div>

        {/* Sub-tab Switcher */}
        <div className="mt-3 flex flex-wrap gap-2 border-t border-[#F1F5F9] pt-3">
          {(
            [
              { id: 'whatif_lab', label: 'What-If Lab & Distributions', icon: BarChart3 },
              { id: 'digital_twin', label: 'Business Digital Twin (7 Pillars)', icon: Layers },
              {
                id: 'compare',
                label: `Compare Saved (${scenarios.length})`,
                icon: GitCompare,
              },
              { id: 'rules', label: 'Policy Rules & Tax Priors', icon: Sliders },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-[#0F5132] bg-[#0F5132] text-white'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:bg-[#F1F5F9]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: WHAT-IF LAB & MONTE CARLO */}
      {subTab === 'whatif_lab' && (
        <div className="space-y-4">
          {/* Scenario Preset Selector */}
          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0F172A]">1. Choose What-If Scenario Preset</h3>
              <span className="text-[11px] text-[#64748B]">
                Scenarios mutate a clone of your Business Digital Twin using paired-seed variance reduction
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {WHAT_IF_PRESET_CATALOG.map((preset) => {
                const selected = levers.preset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      selected
                        ? 'border-[#0F5132] bg-[#ECFDF5] ring-1 ring-[#0F5132]'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="text-xs font-bold text-[#0F172A]">{preset.label}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-[#475569]">
                      {preset.description}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Interactive Scenario Lever Controls */}
            <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#F1F5F9] pt-4 md:grid-cols-3 lg:grid-cols-4">
              {/* Price & Elasticity */}
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-bold uppercase text-[#475569]">
                  Price &amp; Demand Shock
                </div>
                <label className="mt-2 block text-[11px] text-[#334155]">
                  Price Change ({fmtSignedBps(levers.price_change_bps)})
                  <input
                    type="range"
                    min={-4000}
                    max={5000}
                    step={100}
                    value={levers.price_change_bps}
                    onChange={(e) =>
                      setLevers((p) => ({
                        ...p,
                        preset: 'custom',
                        price_change_bps: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-[#0F5132]"
                  />
                </label>
                <label className="mt-2 block text-[11px] text-[#334155]">
                  Sales Demand Shock ({fmtSignedBps(levers.sales_volume_change_bps)})
                  <input
                    type="range"
                    min={-6000}
                    max={6000}
                    step={100}
                    value={levers.sales_volume_change_bps}
                    onChange={(e) =>
                      setLevers((p) => ({
                        ...p,
                        preset: 'custom',
                        sales_volume_change_bps: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-[#0F5132]"
                  />
                </label>
                <label className="mt-2 block text-[11px] text-[#334155]">
                  Price Elasticity ({(levers.price_elasticity_bps / 10000).toFixed(2)})
                  <input
                    type="number"
                    step={0.05}
                    value={(levers.price_elasticity_bps / 10000).toFixed(2)}
                    onChange={(e) =>
                      setLevers((p) => ({
                        ...p,
                        price_elasticity_bps: Math.round(Number(e.target.value || 0) * 10000),
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs"
                  />
                </label>
              </div>

              {/* Supplier Cost, Lead Time & Opex */}
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-bold uppercase text-[#475569]">
                  Supply Cost, Lead Time &amp; Opex
                </div>
                <label className="mt-2 block text-[11px] text-[#334155]">
                  Supplier Unit Cost Δ ({fmtSignedBps(levers.supplier_cost_change_bps)})
                  <input
                    type="range"
                    min={-3000}
                    max={6000}
                    step={100}
                    value={levers.supplier_cost_change_bps}
                    onChange={(e) =>
                      setLevers((p) => ({
                        ...p,
                        preset: 'custom',
                        supplier_cost_change_bps: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-[#0F5132]"
                  />
                </label>
                <label className="mt-2 block text-[11px] text-[#334155]">
                  Supplier Lead Time Δ (days)
                  <input
                    type="number"
                    min={-15}
                    max={30}
                    value={levers.lead_time_delta_days}
                    onChange={(e) =>
                      setLevers((p) => ({
                        ...p,
                        preset: 'custom',
                        lead_time_delta_days: Number(e.target.value || 0),
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs"
                  />
                </label>
                <label className="mt-2 block text-[11px] text-[#334155]">
                  Operating Expenses Δ ({fmtSignedBps(levers.opex_change_bps)})
                  <input
                    type="range"
                    min={-3000}
                    max={5000}
                    step={100}
                    value={levers.opex_change_bps}
                    onChange={(e) =>
                      setLevers((p) => ({
                        ...p,
                        preset: 'custom',
                        opex_change_bps: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-[#0F5132]"
                  />
                </label>
              </div>

              {/* Discount Campaign & Working Capital */}
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase text-[#475569]">
                    Discount &amp; Working Cap
                  </span>
                  <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F5132]">
                    <input
                      type="checkbox"
                      checked={levers.discount_offer.enabled}
                      onChange={(e) =>
                        setLevers((p) => ({
                          ...p,
                          discount_offer: {
                            ...p.discount_offer,
                            enabled: e.target.checked,
                            discount_bps: e.target.checked
                              ? p.discount_offer.discount_bps || 1000
                              : 0,
                            volume_lift_bps: e.target.checked
                              ? p.discount_offer.volume_lift_bps || 2200
                              : 0,
                          },
                        }))
                      }
                    />
                    Promo Active
                  </label>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <label className="text-[11px] text-[#334155]">
                    Discount (%)
                    <input
                      type="number"
                      disabled={!levers.discount_offer.enabled}
                      value={(levers.discount_offer.discount_bps / 100).toFixed(0)}
                      onChange={(e) =>
                        setLevers((p) => ({
                          ...p,
                          discount_offer: {
                            ...p.discount_offer,
                            discount_bps: Math.round(Number(e.target.value || 0) * 100),
                          },
                        }))
                      }
                      className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs disabled:bg-[#E2E8F0]"
                    />
                  </label>
                  <label className="text-[11px] text-[#334155]">
                    Vol Lift (%)
                    <input
                      type="number"
                      disabled={!levers.discount_offer.enabled}
                      value={(levers.discount_offer.volume_lift_bps / 100).toFixed(0)}
                      onChange={(e) =>
                        setLevers((p) => ({
                          ...p,
                          discount_offer: {
                            ...p.discount_offer,
                            volume_lift_bps: Math.round(Number(e.target.value || 0) * 100),
                          },
                        }))
                      }
                      className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs disabled:bg-[#E2E8F0]"
                    />
                  </label>
                  <label className="text-[11px] text-[#334155]">
                    AR DSO Δ (d)
                    <input
                      type="number"
                      value={levers.ar_dso_delta_days}
                      onChange={(e) =>
                        setLevers((p) => ({
                          ...p,
                          ar_dso_delta_days: Number(e.target.value || 0),
                        }))
                      }
                      className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs"
                    />
                  </label>
                  <label className="text-[11px] text-[#334155]">
                    AP Terms Δ (d)
                    <input
                      type="number"
                      value={levers.ap_terms_delta_days}
                      onChange={(e) =>
                        setLevers((p) => ({
                          ...p,
                          ap_terms_delta_days: Number(e.target.value || 0),
                        }))
                      }
                      className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs"
                    />
                  </label>
                </div>
              </div>

              {/* Expansion Capex: New Branch, Hires, Vehicle */}
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-bold uppercase text-[#475569]">
                  Expansion: Branch / Hires / Fleet
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  <label className="text-[11px] text-[#334155]">
                    +Branches
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={levers.new_branch.count_delta}
                      onChange={(e) => {
                        const cnt = Math.max(0, Math.round(Number(e.target.value || 0)));
                        setLevers((p) => ({
                          ...p,
                          new_branch: {
                            ...p.new_branch,
                            count_delta: cnt,
                            capex_minor:
                              cnt > 0 && p.new_branch.capex_minor === 0
                                ? 85000000
                                : p.new_branch.capex_minor,
                            monthly_rent_opex_minor:
                              cnt > 0 && p.new_branch.monthly_rent_opex_minor === 0
                                ? 6500000
                                : p.new_branch.monthly_rent_opex_minor,
                            daily_sales_lift_bps:
                              cnt > 0 && p.new_branch.daily_sales_lift_bps === 0
                                ? 4500
                                : p.new_branch.daily_sales_lift_bps,
                            extra_staff_count:
                              cnt > 0 && p.new_branch.extra_staff_count === 0
                                ? 3
                                : p.new_branch.extra_staff_count,
                          },
                        }));
                      }}
                      className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs"
                    />
                  </label>
                  <label className="text-[11px] text-[#334155]">
                    +Hires
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={levers.new_hires.count_delta}
                      onChange={(e) => {
                        const cnt = Math.max(0, Math.round(Number(e.target.value || 0)));
                        setLevers((p) => ({
                          ...p,
                          new_hires: {
                            ...p.new_hires,
                            count_delta: cnt,
                          },
                        }));
                      }}
                      className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs"
                    />
                  </label>
                  <label className="text-[11px] text-[#334155]">
                    +Vehicles
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={levers.new_vehicle.count_delta}
                      onChange={(e) => {
                        const cnt = Math.max(0, Math.round(Number(e.target.value || 0)));
                        setLevers((p) => ({
                          ...p,
                          new_vehicle: {
                            ...p.new_vehicle,
                            count_delta: cnt,
                            capex_minor:
                              cnt > 0 && p.new_vehicle.capex_minor === 0
                                ? 180000000
                                : p.new_vehicle.capex_minor,
                            monthly_fuel_maint_minor:
                              cnt > 0 && p.new_vehicle.monthly_fuel_maint_minor === 0
                                ? 4500000
                                : p.new_vehicle.monthly_fuel_maint_minor,
                            delivery_trips_day_delta:
                              cnt > 0 && p.new_vehicle.delivery_trips_day_delta === 0
                                ? 8
                                : p.new_vehicle.delivery_trips_day_delta,
                            sales_lift_bps:
                              cnt > 0 && p.new_vehicle.sales_lift_bps === 0
                                ? 1800
                                : p.new_vehicle.sales_lift_bps,
                          },
                        }));
                      }}
                      className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs"
                    />
                  </label>
                </div>

                {(levers.new_branch.count_delta > 0 || levers.new_vehicle.count_delta > 0) && (
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {levers.new_branch.count_delta > 0 && (
                      <label className="text-[10px] text-[#334155]">
                        Branch Capex ({currency})
                        <input
                          type="number"
                          value={Math.round(levers.new_branch.capex_minor / 100)}
                          onChange={(e) =>
                            setLevers((p) => ({
                              ...p,
                              new_branch: {
                                ...p.new_branch,
                                capex_minor: Math.round(Number(e.target.value || 0) * 100),
                              },
                            }))
                          }
                          className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 font-mono text-[11px]"
                        />
                      </label>
                    )}
                    {levers.new_vehicle.count_delta > 0 && (
                      <label className="text-[10px] text-[#334155]">
                        Vehicle Capex ({currency})
                        <input
                          type="number"
                          value={Math.round(levers.new_vehicle.capex_minor / 100)}
                          onChange={(e) =>
                            setLevers((p) => ({
                              ...p,
                              new_vehicle: {
                                ...p.new_vehicle,
                                capex_minor: Math.round(Number(e.target.value || 0) * 100),
                              },
                            }))
                          }
                          className="mt-0.5 w-full rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 font-mono text-[11px]"
                        />
                      </label>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void executeSimulation(twin, levers)}
                  disabled={runningSim}
                  className="mt-2.5 w-full rounded-lg bg-[#0F5132] py-1.5 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-60"
                >
                  Apply Levers &amp; Run {requestedRuns.toLocaleString()} Trials
                </button>
              </div>
            </div>
          </div>

          {/* Results Section */}
          {simResult && (
            <>
              {/* 5 Impact Pillars: Cash Flow, Profit, Break-Even, Working Capital, Risk */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
                {/* 1. Cash Flow */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-bold uppercase text-[#475569]">
                    <span>Cash Flow ({simResult.scenario.horizon_days}d)</span>
                    <div className="flex items-center gap-1">
                      <AboutNumberTrigger
                        compact
                        onClick={() => {
                          const fig = governedFigures.find(
                            (g) => g.figure_key === `sim_ending_cash_${branchId}_${simResult.scenario.horizon_days}d`
                          );
                          if (fig) openAbout(fig as AboutThisNumberPayload);
                        }}
                      />
                      <Coins className="h-4 w-4 text-[#0F5132]" />
                    </div>
                  </div>
                  <div className="mt-2 font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                    {fmtMinor(simResult.scenario.ending_cash_distribution.p50_minor, currency)}
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                      simResult.deltas.ending_cash_p50_delta_minor >= 0
                        ? 'text-[#0F5132]'
                        : 'text-[#B91C1C]'
                    }`}
                  >
                    vs Base: {fmtSignedMinor(simResult.deltas.ending_cash_p50_delta_minor, currency)}
                  </div>
                  <div className="mt-2 space-y-0.5 border-t border-[#F1F5F9] pt-2 text-[11px] text-[#475569]">
                    <div className="flex justify-between">
                      <span>Net Cash Flow P50:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {fmtSignedMinor(simResult.scenario.net_cash_flow_distribution.p50_minor, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Min Trough (P10):</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {fmtMinor(simResult.scenario.min_cash_trough_p10_minor, currency)}
                      </span>
                    </div>
                    {simResult.scenario.capex_outflow_minor > 0 && (
                      <div className="flex justify-between text-[#C2410C]">
                        <span>Upfront Capex:</span>
                        <span className="font-mono font-semibold">
                          -{fmtMinor(simResult.scenario.capex_outflow_minor, currency)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. Profit */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-bold uppercase text-[#475569]">
                    <span>Net Profit (P50)</span>
                    <div className="flex items-center gap-1">
                      <AboutNumberTrigger
                        compact
                        onClick={() => {
                          const fig = governedFigures.find(
                            (g) => g.figure_key === `sim_net_profit_${branchId}_${simResult.scenario.horizon_days}d`
                          );
                          if (fig) openAbout(fig as AboutThisNumberPayload);
                        }}
                      />
                      <TrendingUp className="h-4 w-4 text-[#0F5132]" />
                    </div>
                  </div>
                  <div className="mt-2 font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                    {fmtMinor(simResult.scenario.profit_distribution.p50_minor, currency)}
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                      simResult.deltas.profit_p50_delta_minor >= 0
                        ? 'text-[#0F5132]'
                        : 'text-[#B91C1C]'
                    }`}
                  >
                    vs Base: {fmtSignedMinor(simResult.deltas.profit_p50_delta_minor, currency)}
                  </div>
                  <div className="mt-2 space-y-0.5 border-t border-[#F1F5F9] pt-2 text-[11px] text-[#475569]">
                    <div className="flex justify-between">
                      <span>Downside P10:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {fmtMinor(simResult.scenario.profit_distribution.p10_minor, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Upside P90:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {fmtMinor(simResult.scenario.profit_distribution.p90_minor, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Revenue P50:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {fmtMinor(simResult.scenario.revenue_p50_minor, currency)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3. Break-Even */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-bold uppercase text-[#475569]">
                    <span>Break-Even</span>
                    <div className="flex items-center gap-1">
                      <AboutNumberTrigger
                        compact
                        onClick={() => {
                          const fig = governedFigures.find(
                            (g) => g.figure_key === `sim_break_even_${branchId}_${simResult.scenario.horizon_days}d`
                          );
                          if (fig) openAbout(fig as AboutThisNumberPayload);
                        }}
                      />
                      <Activity className="h-4 w-4 text-[#0F5132]" />
                    </div>
                  </div>
                  <div className="mt-2 font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                    {fmtMinor(simResult.scenario.break_even.monthly_break_even_revenue_minor, currency)}
                    <span className="text-xs font-normal text-[#64748B]">/mo</span>
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                      simResult.deltas.break_even_revenue_delta_minor <= 0
                        ? 'text-[#0F5132]'
                        : 'text-[#C2410C]'
                    }`}
                  >
                    vs Base: {fmtSignedMinor(simResult.deltas.break_even_revenue_delta_minor, currency)}
                  </div>
                  <div className="mt-2 space-y-0.5 border-t border-[#F1F5F9] pt-2 text-[11px] text-[#475569]">
                    <div className="flex justify-between">
                      <span>Contribution Margin:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {fmtBps(simResult.scenario.break_even.contribution_margin_bps)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Break-Even Units/Day:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {simResult.scenario.break_even.daily_break_even_units}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Horizon Break-Even:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {simResult.scenario.break_even.expected_days_to_break_even}d (
                        {simResult.deltas.break_even_days_delta >= 0 ? '+' : ''}
                        {simResult.deltas.break_even_days_delta}d)
                      </span>
                    </div>
                  </div>
                </div>

                {/* 4. Working Capital */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-bold uppercase text-[#475569]">
                    <span>Working Capital</span>
                    <div className="flex items-center gap-1">
                      <AboutNumberTrigger
                        compact
                        onClick={() => {
                          const fig = governedFigures.find(
                            (g) => g.figure_key === `sim_working_capital_${branchId}_${simResult.scenario.horizon_days}d`
                          );
                          if (fig) openAbout(fig as AboutThisNumberPayload);
                        }}
                      />
                      <Package className="h-4 w-4 text-[#0F5132]" />
                    </div>
                  </div>
                  <div className="mt-2 font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                    {fmtMinor(simResult.scenario.working_capital.net_working_capital_minor, currency)}
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-[#475569] tabular-nums">
                    vs Base NWC: {fmtSignedMinor(simResult.deltas.working_capital_delta_minor, currency)}
                  </div>
                  <div className="mt-2 space-y-0.5 border-t border-[#F1F5F9] pt-2 text-[11px] text-[#475569]">
                    <div className="flex justify-between">
                      <span>Cash Conversion Cycle:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {simResult.scenario.working_capital.cash_conversion_cycle_days}d (
                        {simResult.deltas.ccc_days_delta >= 0 ? '+' : ''}
                        {simResult.deltas.ccc_days_delta}d)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>AR + Inv - AP:</span>
                      <span className="font-mono text-[#0F172A]">
                        {fmtMinor(
                          simResult.scenario.working_capital.projected_ar_minor +
                            simResult.scenario.working_capital.projected_inventory_minor -
                            simResult.scenario.working_capital.projected_ap_minor,
                          currency
                        )}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Carrying Cost:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {fmtMinor(simResult.scenario.working_capital.inventory_holding_cost_minor, currency)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 5. Risk */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
                  <div className="flex items-center justify-between text-xs font-bold uppercase text-[#475569]">
                    <span>Downside &amp; Risk</span>
                    <div className="flex items-center gap-1">
                      <AboutNumberTrigger
                        compact
                        onClick={() => {
                          const fig = governedFigures.find(
                            (g) => g.figure_key === `sim_shortfall_risk_${branchId}_${simResult.scenario.horizon_days}d`
                          );
                          if (fig) openAbout(fig as AboutThisNumberPayload);
                        }}
                      />
                      <ShieldAlert className="h-4 w-4 text-[#B91C1C]" />
                    </div>
                  </div>
                  <div className="mt-2 font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                    {fmtBps(simResult.scenario.risk.cash_shortfall_probability_bps)}
                    <span className="ml-1 text-xs font-normal text-[#64748B]">shortfall</span>
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                      simResult.deltas.shortfall_prob_delta_bps <= 0
                        ? 'text-[#0F5132]'
                        : 'text-[#B91C1C]'
                    }`}
                  >
                    vs Base: {fmtSignedBps(simResult.deltas.shortfall_prob_delta_bps)}
                  </div>
                  <div className="mt-2 space-y-0.5 border-t border-[#F1F5F9] pt-2 text-[11px] text-[#475569]">
                    <div className="flex justify-between">
                      <span>Loss Prob (Profit &lt; 0):</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {fmtBps(simResult.scenario.risk.loss_probability_bps)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Profit VaR (95%):</span>
                      <span className="font-mono font-semibold text-[#B91C1C]">
                        {fmtMinor(simResult.scenario.risk.var_95_profit_minor, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Stockouts / Cap Lost:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {simResult.scenario.risk.avg_stockout_days}d ·{' '}
                        {fmtMinor(simResult.scenario.risk.expected_lost_sales_minor, currency)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Histograms & Percentile Table */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <DistributionHistogramSvg
                  title="Scenario Net Profit Distribution"
                  dist={simResult.scenario.profit_distribution}
                  currency={currency}
                />
                <DistributionHistogramSvg
                  title="Scenario Ending Cash Distribution"
                  dist={simResult.scenario.ending_cash_distribution}
                  currency={currency}
                />
              </div>

              {/* Full Percentile Breakdown Table */}
              <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#0F172A]">
                    Monte Carlo Percentiles ({simResult.scenario.effective_runs.toLocaleString()} Runs · Seed {simResult.scenario.seed})
                  </h3>
                  <span className="text-[11px] text-[#64748B]">
                    Includes Baseline P50 reference for side-by-side distribution shift
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase text-[#475569]">
                        <th className="px-3 py-2">Metric</th>
                        <th className="px-2 py-2 text-right">P5</th>
                        <th className="px-2 py-2 text-right">P10</th>
                        <th className="px-2 py-2 text-right">P25</th>
                        <th className="px-2 py-2 text-right">P50 (Median)</th>
                        <th className="px-2 py-2 text-right">P75</th>
                        <th className="px-2 py-2 text-right">P90</th>
                        <th className="px-2 py-2 text-right">P95</th>
                        <th className="px-2 py-2 text-right">Baseline P50</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                      {[
                        {
                          label: 'Scenario Net Profit',
                          dist: simResult.scenario.profit_distribution,
                          baseP50: simResult.baseline.profit_distribution.p50_minor,
                        },
                        {
                          label: 'Scenario Ending Cash',
                          dist: simResult.scenario.ending_cash_distribution,
                          baseP50: simResult.baseline.ending_cash_distribution.p50_minor,
                        },
                        {
                          label: 'Scenario Net Cash Flow',
                          dist: simResult.scenario.net_cash_flow_distribution,
                          baseP50: simResult.baseline.net_cash_flow_distribution.p50_minor,
                        },
                      ].map((row) => (
                        <tr key={row.label} className="hover:bg-[#F8FAFC]">
                          <td className="px-3 py-2 font-sans font-semibold text-[#0F172A]">
                            {row.label}
                          </td>
                          <td className="px-2 py-2 text-right text-[#B91C1C]">
                            {fmtMinor(row.dist.p5_minor, currency)}
                          </td>
                          <td className="px-2 py-2 text-right text-[#C2410C]">
                            {fmtMinor(row.dist.p10_minor, currency)}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {fmtMinor(row.dist.p25_minor, currency)}
                          </td>
                          <td className="px-2 py-2 text-right font-bold text-[#0F5132]">
                            {fmtMinor(row.dist.p50_minor, currency)}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {fmtMinor(row.dist.p75_minor, currency)}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {fmtMinor(row.dist.p90_minor, currency)}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {fmtMinor(row.dist.p95_minor, currency)}
                          </td>
                          <td className="px-2 py-2 text-right text-[#64748B]">
                            {fmtMinor(row.baseP50, currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Digital Twin Mutation Preview + Save Scenario */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm lg:col-span-2">
                  <h3 className="mb-2 text-sm font-bold text-[#0F172A]">
                    How This Scenario Modifies Your Digital Twin
                  </h3>
                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    {[
                      {
                        label: 'Unit Price',
                        before: fmtMinor(simResult.baseline_twin.inventory.avg_unit_price_minor, currency),
                        after: fmtMinor(simResult.scenario_twin.inventory.avg_unit_price_minor, currency),
                      },
                      {
                        label: 'Unit Cost (COGS)',
                        before: fmtMinor(simResult.baseline_twin.inventory.avg_unit_cost_minor, currency),
                        after: fmtMinor(simResult.scenario_twin.inventory.avg_unit_cost_minor, currency),
                      },
                      {
                        label: 'Daily Units Demand',
                        before: `${simResult.baseline_twin.inventory.daily_demand_units_mean}/d`,
                        after: `${simResult.scenario_twin.inventory.daily_demand_units_mean}/d`,
                      },
                      {
                        label: 'Branches / Staff',
                        before: `${simResult.baseline_twin.branches.branch_count} br / ${simResult.baseline_twin.staff.headcount} staff`,
                        after: `${simResult.scenario_twin.branches.branch_count} br / ${simResult.scenario_twin.staff.headcount} staff`,
                      },
                      {
                        label: 'Vehicles / Trips',
                        before: `${simResult.baseline_twin.equipment.vehicles_count} veh / ${simResult.baseline_twin.capacity.max_delivery_trips_per_day} trips`,
                        after: `${simResult.scenario_twin.equipment.vehicles_count} veh / ${simResult.scenario_twin.capacity.max_delivery_trips_per_day} trips`,
                      },
                      {
                        label: 'Supplier Lead Time',
                        before: `${simResult.baseline_twin.suppliers.mean_lead_time_days}d`,
                        after: `${simResult.scenario_twin.suppliers.mean_lead_time_days}d`,
                      },
                      {
                        label: 'Order Cap / Day',
                        before: `${simResult.baseline_twin.capacity.max_daily_orders}`,
                        after: `${simResult.scenario_twin.capacity.max_daily_orders}`,
                      },
                      {
                        label: 'Capacity Utilization',
                        before: fmtBps(simResult.baseline_twin.capacity.utilization_bps),
                        after: fmtBps(simResult.scenario_twin.capacity.utilization_bps),
                      },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5"
                      >
                        <div className="text-[11px] font-medium text-[#64748B]">{item.label}</div>
                        <div className="mt-1 font-mono text-xs font-bold text-[#0F172A]">
                          {item.after}
                        </div>
                        <div className="text-[10px] text-[#64748B]">Base: {item.before}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Save Scenario Card */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
                  <h3 className="text-sm font-bold text-[#0F172A]">Save Scenario for Comparison</h3>
                  <p className="mt-0.5 text-[11px] text-[#64748B]">
                    Saves twin snapshot, levers, and full percentile outcomes to compare side-by-side.
                  </p>
                  <div className="mt-3 space-y-2.5">
                    <label className="block text-xs font-medium text-[#334155]">
                      Scenario Name
                      <input
                        type="text"
                        value={scenarioName}
                        onChange={(e) => setScenarioName(e.target.value)}
                        placeholder="e.g. Q3 New Westlands Branch"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs text-[#0F172A]"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      Notes (optional)
                      <textarea
                        rows={2}
                        value={scenarioNotes}
                        onChange={(e) => setScenarioNotes(e.target.value)}
                        placeholder="Assumptions, supplier notes, promo dates..."
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs text-[#0F172A]"
                      />
                    </label>
                    <Allow need="reports.view"><button
                      type="button"
                      onClick={() => void handleSaveScenario()}
                      disabled={savingScenario}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-60"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingScenario ? 'Saving...' : 'Save Scenario'}
                    </button></Allow>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: CONFIGURABLE BUSINESS DIGITAL TWIN */}
      {subTab === 'digital_twin' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A]">
                Configurable Business Digital Twin — {twin.name}
              </h3>
              <p className="text-xs text-[#475569]">
                Configure all 7 operational pillars (Inventory, Staff, Equipment, Branches, Suppliers, Customers, Capacity) in minor-unit precision.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void hydrateFromServer({ resetToLive: true })}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reset from Live ERP
              </button>
              <Allow need="reports.view"><button
                type="button"
                onClick={() => void handleSaveTwin()}
                disabled={savingTwin || isReadOnlyRole}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {savingTwin ? 'Saving Twin...' : 'Save Digital Twin'}
              </button></Allow>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {/* 1. Macro & Cash */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase text-[#0F5132]">
                <Coins className="h-4 w-4" /> Cash &amp; Tax Baseline
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="col-span-2 text-[#334155]">
                  Opening Cash ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.opening_cash_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        opening_cash_minor: Math.round(Number(e.target.value || 0) * 100),
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Min Cash Floor ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.min_cash_floor_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        min_cash_floor_minor: Math.round(Number(e.target.value || 0) * 100),
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Effective VAT (%)
                  <input
                    type="number"
                    step={0.5}
                    value={(twin.vat_effective_bps / 100).toFixed(1)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        vat_effective_bps: Math.max(
                          0,
                          Math.round(Number(e.target.value || 0) * 100)
                        ),
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="col-span-2 text-[#334155]">
                  Effective Income/Corp Tax (%)
                  <input
                    type="number"
                    step={0.5}
                    value={(twin.corp_tax_effective_bps / 100).toFixed(1)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        corp_tax_effective_bps: Math.max(
                          0,
                          Math.round(Number(e.target.value || 0) * 100)
                        ),
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
              </div>
            </div>

            {/* 2. Inventory */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase text-[#0F5132]">
                <Package className="h-4 w-4" /> Pillar 1: Inventory
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="text-[#334155]">
                  Stock On Hand (Units)
                  <input
                    type="number"
                    value={twin.inventory.stock_on_hand_units}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        inventory: {
                          ...t.inventory,
                          stock_on_hand_units: Math.max(0, Number(e.target.value || 0)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Daily Demand (Units)
                  <input
                    type="number"
                    step={0.5}
                    value={twin.inventory.daily_demand_units_mean}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        inventory: {
                          ...t.inventory,
                          daily_demand_units_mean: Math.max(0.1, Number(e.target.value || 1)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Avg Unit Price ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.inventory.avg_unit_price_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        inventory: {
                          ...t.inventory,
                          avg_unit_price_minor: Math.max(100, Math.round(Number(e.target.value || 1) * 100)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Avg Unit Cost ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.inventory.avg_unit_cost_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        inventory: {
                          ...t.inventory,
                          avg_unit_cost_minor: Math.max(50, Math.round(Number(e.target.value || 1) * 100)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Reorder Point (Units)
                  <input
                    type="number"
                    value={twin.inventory.reorder_point_units}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        inventory: {
                          ...t.inventory,
                          reorder_point_units: Math.max(0, Number(e.target.value || 0)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Demand Volatility CV (%)
                  <input
                    type="number"
                    value={(twin.inventory.daily_demand_cv_bps / 100).toFixed(0)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        inventory: {
                          ...t.inventory,
                          daily_demand_cv_bps: Math.max(100, Math.round(Number(e.target.value || 10) * 100)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
              </div>
            </div>

            {/* 3. Staff */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase text-[#0F5132]">
                <Users className="h-4 w-4" /> Pillar 2: Staff
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="text-[#334155]">
                  Active Headcount
                  <input
                    type="number"
                    min={1}
                    value={twin.staff.headcount}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        staff: { ...t.staff, headcount: Math.max(1, Math.round(Number(e.target.value || 1))) },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Monthly Payroll ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.staff.monthly_payroll_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        staff: {
                          ...t.staff,
                          monthly_payroll_minor: Math.max(0, Math.round(Number(e.target.value || 0) * 100)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Orders / Staff / Day
                  <input
                    type="number"
                    value={twin.staff.productivity_orders_per_staff_day}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        staff: {
                          ...t.staff,
                          productivity_orders_per_staff_day: Math.max(1, Number(e.target.value || 1)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Sales Commission (%)
                  <input
                    type="number"
                    step={0.5}
                    value={(twin.staff.sales_commission_bps / 100).toFixed(1)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        staff: {
                          ...t.staff,
                          sales_commission_bps: Math.max(0, Math.round(Number(e.target.value || 0) * 100)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
              </div>
            </div>

            {/* 4. Equipment & Branches */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase text-[#0F5132]">
                <Wrench className="h-4 w-4" /> Pillars 3 &amp; 4: Equipment &amp; Branches
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="text-[#334155]">
                  Active Branches
                  <input
                    type="number"
                    min={1}
                    value={twin.branches.branch_count}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        branches: {
                          ...t.branches,
                          branch_count: Math.max(1, Math.round(Number(e.target.value || 1))),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Rent &amp; Utilities/mo ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.branches.monthly_rent_utilities_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        branches: {
                          ...t.branches,
                          monthly_rent_utilities_minor: Math.max(
                            0,
                            Math.round(Number(e.target.value || 0) * 100)
                          ),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Other Fixed Opex/mo ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.branches.fixed_opex_monthly_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        branches: {
                          ...t.branches,
                          fixed_opex_monthly_minor: Math.max(
                            0,
                            Math.round(Number(e.target.value || 0) * 100)
                          ),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Fleet Vehicles Count
                  <input
                    type="number"
                    min={0}
                    value={twin.equipment.vehicles_count}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        equipment: {
                          ...t.equipment,
                          vehicles_count: Math.max(0, Math.round(Number(e.target.value || 0))),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Vehicle Opex/mo ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.equipment.monthly_vehicle_opex_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        equipment: {
                          ...t.equipment,
                          monthly_vehicle_opex_minor: Math.max(
                            0,
                            Math.round(Number(e.target.value || 0) * 100)
                          ),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Equipment Uptime (%)
                  <input
                    type="number"
                    min={20}
                    max={100}
                    value={(twin.equipment.equipment_uptime_bps / 100).toFixed(0)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        equipment: {
                          ...t.equipment,
                          equipment_uptime_bps: Math.min(
                            10000,
                            Math.max(2000, Math.round(Number(e.target.value || 95) * 100))
                          ),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
              </div>
            </div>

            {/* 5. Suppliers */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase text-[#0F5132]">
                <Truck className="h-4 w-4" /> Pillar 5: Suppliers
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="text-[#334155]">
                  Mean Lead Time (Days)
                  <input
                    type="number"
                    step={0.5}
                    min={1}
                    value={twin.suppliers.mean_lead_time_days}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        suppliers: {
                          ...t.suppliers,
                          mean_lead_time_days: Math.max(1, Number(e.target.value || 1)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Lead Time StdDev (Days)
                  <input
                    type="number"
                    step={0.5}
                    min={0.5}
                    value={twin.suppliers.lead_time_stddev_days}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        suppliers: {
                          ...t.suppliers,
                          lead_time_stddev_days: Math.max(0.5, Number(e.target.value || 1)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  AP Payment Terms (Days)
                  <input
                    type="number"
                    min={0}
                    value={twin.suppliers.supplier_payment_terms_days}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        suppliers: {
                          ...t.suppliers,
                          supplier_payment_terms_days: Math.max(
                            0,
                            Math.round(Number(e.target.value || 0))
                          ),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Current AP Balance ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.suppliers.ap_balance_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        suppliers: {
                          ...t.suppliers,
                          ap_balance_minor: Math.max(
                            0,
                            Math.round(Number(e.target.value || 0) * 100)
                          ),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
              </div>
            </div>

            {/* 6 & 7. Customers & Capacity */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase text-[#0F5132]">
                <Building2 className="h-4 w-4" /> Pillars 6 &amp; 7: Customers &amp; Capacity
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <label className="text-[#334155]">
                  Daily Transactions Mean
                  <input
                    type="number"
                    step={0.5}
                    min={0.5}
                    value={twin.customers.daily_transactions_mean}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        customers: {
                          ...t.customers,
                          daily_transactions_mean: Math.max(0.5, Number(e.target.value || 1)),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Credit Sales Share (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={(twin.customers.credit_sales_share_bps / 100).toFixed(0)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        customers: {
                          ...t.customers,
                          credit_sales_share_bps: Math.min(
                            10000,
                            Math.max(0, Math.round(Number(e.target.value || 0) * 100))
                          ),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  AR DSO Collection (Days)
                  <input
                    type="number"
                    min={0}
                    value={twin.customers.ar_dso_days}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        customers: {
                          ...t.customers,
                          ar_dso_days: Math.max(0, Math.round(Number(e.target.value || 0))),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Opening AR Balance ({currency})
                  <input
                    type="number"
                    value={Math.round(twin.customers.ar_balance_minor / 100)}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        customers: {
                          ...t.customers,
                          ar_balance_minor: Math.max(
                            0,
                            Math.round(Number(e.target.value || 0) * 100)
                          ),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Max Daily Orders Cap
                  <input
                    type="number"
                    min={1}
                    value={twin.capacity.max_daily_orders}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        capacity: {
                          ...t.capacity,
                          max_daily_orders: Math.max(1, Math.round(Number(e.target.value || 1))),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
                <label className="text-[#334155]">
                  Max Storage Units
                  <input
                    type="number"
                    min={1}
                    value={twin.capacity.max_storage_units}
                    onChange={(e) =>
                      setTwin((t) => ({
                        ...t,
                        capacity: {
                          ...t.capacity,
                          max_storage_units: Math.max(1, Math.round(Number(e.target.value || 1))),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono"
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: COMPARE SAVED SCENARIOS */}
      {subTab === 'compare' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Saved Scenarios Comparison Matrix
            </h3>
            <p className="mt-0.5 text-xs text-[#475569]">
              Select up to 4 saved scenarios to compare against Baseline across Cash Flow, Profit, Break-Even, Working Capital &amp; Risk.
            </p>

            {scenarios.length === 0 ? (
              <div className="mt-4 rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]">
                No saved scenarios yet. Run a What-If scenario and click <strong>Save Scenario</strong> to build your comparison matrix.
              </div>
            ) : (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  {scenarios.map((scen) => {
                    const checked = compareIds.includes(scen.id);
                    return (
                      <div
                        key={scen.id}
                        className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                          checked
                            ? 'border-[#0F5132] bg-[#ECFDF5] text-[#0F5132]'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                        }`}
                      >
                        <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setCompareIds((prev) => [...prev, scen.id].slice(-4));
                              } else {
                                setCompareIds((prev) => prev.filter((id) => id !== scen.id));
                              }
                            }}
                          />
                          {scen.name}
                        </label>
                        <button
                          type="button"
                          onClick={() => handleLoadScenarioIntoLab(scen)}
                          className="rounded px-1 text-[11px] font-medium text-[#0F5132] underline"
                        >
                          Load
                        </button>
                        <Allow need="reports.view"><button
                          type="button"
                          onClick={() => void handleDeleteScenario(scen.id)}
                          aria-label={`Delete scenario ${scen.name}`}
                          className="text-[#94A3B8] hover:text-[#B91C1C]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button></Allow>
                      </div>
                    );
                  })}
                </div>

                {selectedCompareScenarios.length > 0 && (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase text-[#475569]">
                          <th className="px-3 py-2">Outcome Metric</th>
                          <th className="px-3 py-2 text-right">Baseline ({selectedCompareScenarios[0].horizon_days}d)</th>
                          {selectedCompareScenarios.map((sc) => (
                            <th key={sc.id} className="px-3 py-2 text-right text-[#0F5132]">
                              {sc.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                        {[
                          {
                            label: 'Ending Cash (P50)',
                            base: fmtMinor(
                              selectedCompareScenarios[0].baseline_summary.ending_cash_distribution.p50_minor,
                              currency
                            ),
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtMinor(sc.scenario_summary.ending_cash_distribution.p50_minor, currency),
                          },
                          {
                            label: 'Ending Cash Downside (P10)',
                            base: fmtMinor(
                              selectedCompareScenarios[0].baseline_summary.ending_cash_distribution.p10_minor,
                              currency
                            ),
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtMinor(sc.scenario_summary.ending_cash_distribution.p10_minor, currency),
                          },
                          {
                            label: 'Net Profit (P50)',
                            base: fmtMinor(
                              selectedCompareScenarios[0].baseline_summary.profit_distribution.p50_minor,
                              currency
                            ),
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtMinor(sc.scenario_summary.profit_distribution.p50_minor, currency),
                          },
                          {
                            label: 'Profit Δ vs Baseline',
                            base: '—',
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtSignedMinor(sc.delta_summary.profit_p50_delta_minor, currency),
                          },
                          {
                            label: 'Monthly Break-Even Rev',
                            base: fmtMinor(
                              selectedCompareScenarios[0].baseline_summary.break_even
                                .monthly_break_even_revenue_minor,
                              currency
                            ),
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtMinor(
                                sc.scenario_summary.break_even.monthly_break_even_revenue_minor,
                                currency
                              ),
                          },
                          {
                            label: 'Net Working Capital',
                            base: fmtMinor(
                              selectedCompareScenarios[0].baseline_summary.working_capital
                                .net_working_capital_minor,
                              currency
                            ),
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtMinor(
                                sc.scenario_summary.working_capital.net_working_capital_minor,
                                currency
                              ),
                          },
                          {
                            label: 'Cash Conversion Cycle',
                            base: `${selectedCompareScenarios[0].baseline_summary.working_capital.cash_conversion_cycle_days}d`,
                            val: (sc: SavedSimulationScenarioRecord) =>
                              `${sc.scenario_summary.working_capital.cash_conversion_cycle_days}d`,
                          },
                          {
                            label: 'Cash Shortfall Prob',
                            base: fmtBps(
                              selectedCompareScenarios[0].baseline_summary.risk
                                .cash_shortfall_probability_bps
                            ),
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtBps(sc.scenario_summary.risk.cash_shortfall_probability_bps),
                          },
                          {
                            label: 'Loss Prob (Profit < 0)',
                            base: fmtBps(
                              selectedCompareScenarios[0].baseline_summary.risk.loss_probability_bps
                            ),
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtBps(sc.scenario_summary.risk.loss_probability_bps),
                          },
                          {
                            label: 'Profit VaR (95%)',
                            base: fmtMinor(
                              selectedCompareScenarios[0].baseline_summary.risk.var_95_profit_minor,
                              currency
                            ),
                            val: (sc: SavedSimulationScenarioRecord) =>
                              fmtMinor(sc.scenario_summary.risk.var_95_profit_minor, currency),
                          },
                        ].map((row) => (
                          <tr key={row.label} className="hover:bg-[#F8FAFC]">
                            <td className="px-3 py-2 font-sans font-semibold text-[#0F172A]">
                              {row.label}
                            </td>
                            <td className="px-3 py-2 text-right text-[#64748B]">{row.base}</td>
                            {selectedCompareScenarios.map((sc) => (
                              <td
                                key={sc.id}
                                className="px-3 py-2 text-right font-semibold text-[#0F172A]"
                              >
                                {row.val(sc)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: EFFECTIVE-DATED POLICY & TAX RULES */}
      {subTab === 'rules' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm lg:col-span-2">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Effective-Dated Simulation &amp; Tax Policy Rules
            </h3>
            <p className="mt-0.5 text-xs text-[#475569]">
              Tax, statutory payroll, elasticity, and mobile run-cap settings are stored as effective-dated rows (never hardcoded constants). Seeded tax placeholders start at 0 bps marked <span className="font-semibold text-[#A16207]">NEEDS_VERIFICATION</span>.
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase text-[#475569]">
                    <th className="px-2.5 py-2">Rule</th>
                    <th className="px-2.5 py-2 text-right">Value</th>
                    <th className="px-2.5 py-2">Effective From</th>
                    <th className="px-2.5 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {rules.map((r) => (
                    <tr key={r.id} className="hover:bg-[#F8FAFC]">
                      <td className="px-2.5 py-2">
                        <div className="font-semibold text-[#0F172A]">
                          {RULE_LABELS[r.rule_key] || r.rule_key}
                        </div>
                        {r.note && (
                          <div className="text-[11px] text-[#64748B]">{r.note}</div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-[#0F172A]">
                        {r.value_int} {r.unit}
                      </td>
                      <td className="px-2.5 py-2 font-mono text-[#475569]">
                        {r.effective_from}
                      </td>
                      <td className="px-2.5 py-2">
                        {r.verification_status === 'VERIFIED' ? (
                          <span className="inline-flex items-center gap-1 rounded bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#0F5132]">
                            <CheckCircle2 className="h-3 w-3" /> VERIFIED
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded bg-[#FEFCE8] px-2 py-0.5 text-[11px] font-semibold text-[#A16207]">
                            <AlertTriangle className="h-3 w-3" /> NEEDS_VERIFICATION
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <Allow need="branches.manage"><form
            onSubmit={handleSaveRule}
            className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-sm"
          >
            <h3 className="text-sm font-bold text-[#0F172A]">Update Effective-Dated Rule</h3>
            <div className="mt-3 space-y-2.5 text-xs">
              <label className="block font-medium text-[#334155]">
                Rule Key
                <MazeSelect
                  value={ruleKeyEdit}
                  onChange={(e) => setRuleKeyEdit(e.target.value as SimulationRuleKey)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                >
                  {(Object.keys(RULE_LABELS) as SimulationRuleKey[]).map((k) => (
                    <option key={k} value={k}>
                      {RULE_LABELS[k]}
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="block font-medium text-[#334155]">
                Integer Value (bps / count / days / minor)
                <input
                  type="number"
                  value={ruleValEdit}
                  onChange={(e) => setRuleValEdit(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block font-medium text-[#334155]">
                Effective From
                <input
                  type="date"
                  value={ruleDateEdit}
                  onChange={(e) => setRuleDateEdit(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block font-medium text-[#334155]">
                Verification Status
                <MazeSelect
                  value={ruleStatusEdit}
                  onChange={(e) =>
                    setRuleStatusEdit(
                      e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION'
                    )
                  }
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
              </label>
              <label className="block font-medium text-[#334155]">
                Audit Note
                <input
                  type="text"
                  value={ruleNoteEdit}
                  onChange={(e) => setRuleNoteEdit(e.target.value)}
                  placeholder="Source or approval reference"
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                />
              </label>
              <button
                type="submit"
                disabled={savingRule || isReadOnlyRole}
                className="w-full rounded-lg bg-[#0F5132] py-2 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-60"
              >
                {savingRule ? 'Saving Rule...' : 'Save Rule'}
              </button>
            </div>
          </form></Allow>
        </div>
      )}
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
