import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Globe2,
  PackageCheck,
  RefreshCw,
  Save,
  ShieldAlert,
  Sliders,
  TrendingDown,
  Truck,
} from 'lucide-react';
import {
  fetchRiskInputs,
  listRiskSnapshots,
  listRiskStressScenarios,
  postEclManagementProvision,
  saveRiskSnapshot,
  saveRiskStressScenario,
  upsertRiskRule,
} from '../../lib/riskApi.ts';
import { RiskWorkerClient } from '../../risk/client.ts';
import { SearchWidget } from '../ui/SearchWidget.tsx';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from '../modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from '../modelGovernance/useGovernedFigures.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../../shared/modelGovernance/types.ts';
import {
  RISK_ESTIMATE_DISCLAIMER,
  type RiskDatasetPayload,
  type RiskEngineResult,
  type RiskRuleKey,
  type RiskRuleRecord,
  type RiskStressScenarioRecord,
  type RiskStressShocks,
  type StressScenarioComparison,
} from '../../shared/risk/types.ts';

interface RiskEngineConsoleProps {
  sessionToken?: string | null;
  shopName?: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type RiskSubTab =
  | 'overview_var'
  | 'credit_ecl'
  | 'liquidity_solvency'
  | 'supply_inv_fx'
  | 'stress_tests'
  | 'policy_rules';

const RULE_LABELS: Record<RiskRuleKey, string> = {
  PD_PRIOR_CURRENT_BPS: 'PD Prior — Current Receivables (bps)',
  PD_PRIOR_0_30_BPS: 'PD Prior — 1–30 Days Overdue (bps)',
  PD_PRIOR_31_60_BPS: 'PD Prior — 31–60 Days Overdue (bps)',
  PD_PRIOR_61_90_BPS: 'PD Prior — 61–90 Days Overdue (bps)',
  PD_PRIOR_90_PLUS_BPS: 'PD Prior — 90+ Days Overdue (bps)',
  LGD_PRIOR_CURRENT_BPS: 'LGD Prior — Current Receivables (bps)',
  LGD_PRIOR_0_30_BPS: 'LGD Prior — 1–30 Days Overdue (bps)',
  LGD_PRIOR_31_60_BPS: 'LGD Prior — 31–60 Days Overdue (bps)',
  LGD_PRIOR_61_90_BPS: 'LGD Prior — 61–90 Days Overdue (bps)',
  LGD_PRIOR_90_PLUS_BPS: 'LGD Prior — 90+ Days Overdue (bps)',
  VAR_CONFIDENCE_BPS: 'Value-at-Risk (VaR) Confidence (bps)',
  CVAR_CONFIDENCE_BPS: 'Expected Shortfall (CVaR) Confidence (bps)',
  SIMULATION_TRIALS: 'Monte Carlo Simulation Trials (count)',
  MIN_CURRENT_RATIO_BPS: 'Target Minimum Current Ratio (bps, 15000 = 1.50x)',
  MIN_QUICK_RATIO_BPS: 'Target Minimum Quick Ratio (bps, 10000 = 1.00x)',
  MAX_DEBT_TO_EQUITY_BPS: 'Maximum Debt-to-Equity Guardrail (bps, 20000 = 2.00x)',
  SUPPLIER_HHI_WARN_BPS: 'Supplier Concentration HHI Warning (bps)',
  DEFAULT_REV_SHOCK_BPS: 'Default Stress Revenue Drop (bps)',
  DEFAULT_COGS_SHOCK_BPS: 'Default Stress COGS Inflation (bps)',
  DEFAULT_PD_SHOCK_BPS: 'Default Stress AR PD Uplift (bps)',
  DEFAULT_LGD_SHOCK_BPS: 'Default Stress AR LGD Uplift (bps)',
  DEFAULT_FX_SHOCK_BPS: 'Default Stress FX Shock (bps)',
  DEFAULT_OUTFLOW_SURGE_BPS: 'Default Stress Outflow Surge (bps)',
};

function fmtMinor(minor: number | null | undefined, currency = 'KES'): string {
  const n = Number(minor || 0) / 100;
  return `${currency} ${n.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtBpsPct(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return '—';
  return `${(bps / 100).toFixed(2)}%`;
}

function fmtRatioFromBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return '—';
  return `${(bps / 10000).toFixed(2)}x`;
}

function tierBadgeClass(tier: string): string {
  switch (tier) {
    case 'CRITICAL':
    case 'SEVERE':
    case 'INSOLVENCY_RISK':
      return 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]';
    case 'ELEVATED':
    case 'HIGH':
    case 'CONCENTRATED':
    case 'TIGHT':
    case 'STRESSED':
      return 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]';
    case 'MODERATE':
    case 'WATCH':
    case 'ADEQUATE':
      return 'bg-[#FEFCE8] text-[#A16207] border-[#FDE68A]';
    default:
      return 'bg-[#ECFDF5] text-[#0F5132] border-[#A7F3D0]';
  }
}

export const RiskEngineConsole: React.FC<RiskEngineConsoleProps> = ({
  sessionToken,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<RiskSubTab>('overview_var');
  const [branchId, setBranchId] = useState<string>('__consolidated__');
  const [loading, setLoading] = useState<boolean>(true);
  const [computing, setComputing] = useState<boolean>(false);
  const [savingSnapshot, setSavingSnapshot] = useState<boolean>(false);
  const [postingProvision, setPostingProvision] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [dataset, setDataset] = useState<RiskDatasetPayload | null>(null);
  const [rules, setRules] = useState<RiskRuleRecord[]>([]);
  const [result, setResult] = useState<RiskEngineResult | null>(null);
  const [scenarios, setScenarios] = useState<RiskStressScenarioRecord[]>([]);

  // Customer filter for ECL table
  const [custQuery, setCustQuery] = useState<string>('');

  // Editable stress test shocks
  const [shocks, setShocks] = useState<RiskStressShocks>({
    revenue_shock_bps: 2000,
    cogs_shock_bps: 1200,
    ar_pd_shock_bps: 1500,
    ar_lgd_shock_bps: 1000,
    fx_shock_bps: 1500,
    outflow_surge_bps: 1500,
    supplier_disruption_bps: 2000,
  });
  const [stressResult, setStressResult] = useState<StressScenarioComparison | null>(null);
  const [scenarioName, setScenarioName] = useState<string>('');
  const [scenarioNotes, setScenarioNotes] = useState<string>('');
  const [savingScenario, setSavingScenario] = useState<boolean>(false);

  // Policy rule editing
  const [editingRuleKey, setEditingRuleKey] = useState<RiskRuleKey>('PD_PRIOR_CURRENT_BPS');
  const [editingRuleVal, setEditingRuleVal] = useState<string>('200');
  const [editingRuleStatus, setEditingRuleStatus] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>(
    'VERIFIED'
  );
  const [editingRuleNote, setEditingRuleNote] = useState<string>('');
  const [savingRule, setSavingRule] = useState<boolean>(false);

  const workerRef = useRef<RiskWorkerClient | null>(null);

  useEffect(() => {
    const client = new RiskWorkerClient();
    workerRef.current = client;
    return () => {
      client.dispose();
      workerRef.current = null;
    };
  }, []);

  const loadAndCompute = useCallback(
    async (selectedBranch = branchId, persistSnapshot = false) => {
      setLoading(true);
      setError(null);
      try {
        const [inputsRes, scenRes, snapListRes] = await Promise.all([
          fetchRiskInputs(sessionToken, { branch_id: selectedBranch, horizon_days: 90 }),
          listRiskStressScenarios(sessionToken, { branch_id: selectedBranch }).catch(() => ({
            scenarios: [],
          })),
          listRiskSnapshots(sessionToken, { branch_id: selectedBranch }).catch(() => ({
            snapshots: [],
          })),
        ]);

        setDataset(inputsRes.dataset);
        setRules(inputsRes.rules || []);
        setScenarios(scenRes.scenarios || []);
        setShocks(inputsRes.dataset.policy.default_shocks);

        setComputing(true);
        const worker = workerRef.current || new RiskWorkerClient();
        const computed = await worker.computeAll(inputsRes.dataset);
        setResult(computed);
        setStressResult(computed.stress_test);

        if (persistSnapshot && !isReadOnlyRole) {
          setSavingSnapshot(true);
          await saveRiskSnapshot(computed, sessionToken).catch(() => undefined);
          setSavingSnapshot(false);
        } else if (!computed && (snapListRes.snapshots || []).length > 0) {
          setResult(snapListRes.snapshots[0].summary);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to compute Risk Engine estimates.');
      } finally {
        setComputing(false);
        setLoading(false);
        setSavingSnapshot(false);
      }
    },
    [branchId, isReadOnlyRole, sessionToken]
  );

  useEffect(() => {
    void loadAndCompute(branchId, false);
  }, [branchId, loadAndCompute]);

  const handleRunStress = useCallback(
    async (nextShocks: RiskStressShocks) => {
      if (!dataset || !result) return;
      setComputing(true);
      try {
        const worker = workerRef.current || new RiskWorkerClient();
        const comp = await worker.runStressTest(dataset, result, nextShocks);
        setStressResult(comp);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Stress test calculation failed.', 'err');
      } finally {
        setComputing(false);
      }
    },
    [dataset, onNotify, result]
  );

  const handleSaveSnapshot = async () => {
    if (!result || isReadOnlyRole) return;
    setSavingSnapshot(true);
    try {
      await saveRiskSnapshot(result, sessionToken);
      onNotify('Risk estimate snapshot saved (internal management estimate).', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save snapshot.', 'err');
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleSaveScenario = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stressResult || isReadOnlyRole) return;
    const cleanName = scenarioName.trim();
    if (!cleanName) {
      onNotify('Enter a scenario name before saving.', 'err');
      return;
    }
    setSavingScenario(true);
    try {
      const res = await saveRiskStressScenario(
        {
          branch_id: branchId,
          name: cleanName,
          notes: scenarioNotes.trim() || null,
          shocks,
          comparison: stressResult,
        },
        sessionToken
      );
      setScenarios((prev) => [res.scenario, ...prev]);
      setScenarioName('');
      setScenarioNotes('');
      onNotify(`Saved stress scenario "${res.scenario.name}".`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save scenario.', 'err');
    } finally {
      setSavingScenario(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setSavingRule(true);
    try {
      await upsertRiskRule(
        {
          rule_key: editingRuleKey,
          value_int: Math.max(0, Math.round(Number(editingRuleVal || 0))),
          branch_id: '*',
          verification_status: editingRuleStatus,
          note: editingRuleNote.trim() || undefined,
        },
        sessionToken
      );
      onNotify(`Updated policy parameter ${editingRuleKey}. Recomputing...`, 'ok');
      await loadAndCompute(branchId, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update rule.', 'err');
    } finally {
      setSavingRule(false);
    }
  };

  const handlePostEclAdjustment = async () => {
    if (!result || isReadOnlyRole) return;
    const delta = result.ecl.allowance_gap_minor;
    if (delta === 0) return;
    setPostingProvision(true);
    try {
      const res = await postEclManagementProvision(
        {
          branch_id: branchId === '__consolidated__' ? 'main' : branchId,
          entry_date: result.as_of_date,
          delta_minor: delta,
        },
        sessionToken
      );
      onNotify(`Posted balanced management ECL adjustment journal (${res.journal_id}).`, 'ok');
      onRefreshErp?.();
      await loadAndCompute(branchId, false);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to post ECL management adjustment.',
        'err'
      );
    } finally {
      setPostingProvision(false);
    }
  };

  const filteredCustomers = useMemo(() => {
    if (!result) return [];
    const q = custQuery.trim().toLowerCase();
    if (!q) return result.ecl.customers;
    return result.ecl.customers.filter(
      (c) =>
        c.customer_name.toLowerCase().includes(q) ||
        c.customer_id.toLowerCase().includes(q) ||
        c.risk_tier.toLowerCase().includes(q)
    );
  }, [custQuery, result]);

  const currency = result?.presentation_currency || dataset?.presentation_currency || 'KES';
  const branches = dataset?.branches || [];

  const maxHistCount = useMemo(() => {
    if (!result?.var_cvar.histogram_30d_pnl.length) return 1;
    return Math.max(1, ...result.var_cvar.histogram_30d_pnl.map((b) => b.count));
  }, [result]);

  const governedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    if (!result) return [];
    const asOf = result.as_of_date || new Date().toISOString().slice(0, 10);
    const winStart = new Date(Date.parse(`${asOf}T00:00:00Z`) - Math.max(30, result.var_cvar.historical_sample_days) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    return [
      {
        branch_id: branchId,
        domain: 'risk',
        figure_key: 'risk_ecl_total',
        figure_label: 'Expected Credit Loss (PD × LGD × EAD)',
        point_value_text: fmtMinor(result.ecl.total_el_minor, currency),
        point_value_minor: result.ecl.total_el_minor,
        unit: currency,
        data_provenance: {
          sources: ['customer_invoices', 'customers', 'risk_rules'],
          sample_count: result.ecl.customers.length,
          date_range: `${winStart}..${asOf}`,
        },
        model_id: 'ecl_pd_lgd_ead_v1',
        model_version: 'v1',
        baseline_model_id: 'static_ar_aging_provision',
        calculation_date: asOf,
        training_window_start: winStart,
        training_window_end: asOf,
        validation_metrics: {
          weighted_pd_bps: result.ecl.weighted_pd_bps,
          weighted_lgd_bps: result.ecl.weighted_lgd_bps,
          coverage_bps: result.ecl.coverage_bps,
        },
        known_limitations: [
          'Internal management estimate only; not a statutory IFRS 9 external audit valuation.',
          'Receivables without linked customer repayment history fall back to effective-dated ageing PD/LGD priors.',
        ],
        inputs: [
          { name: 'Total Exposure (EAD)', value_text: fmtMinor(result.ecl.total_ead_minor, currency), source: 'customer_invoices' },
          { name: 'Weighted PD', value_text: fmtBpsPct(result.ecl.weighted_pd_bps), source: 'risk_rules' },
          { name: 'Weighted LGD', value_text: fmtBpsPct(result.ecl.weighted_lgd_bps), source: 'risk_rules' },
          { name: 'GL Allowance (1150)', value_text: fmtMinor(result.ecl.recorded_allowance_minor, currency), source: 'journal_lines' },
        ],
      },
      {
        branch_id: branchId,
        domain: 'risk',
        figure_key: 'risk_car_30d_95',
        figure_label: '30-Day Cash-at-Risk (95%)',
        point_value_text: fmtMinor(result.liquidity.cash_at_risk_30d_95_minor, currency),
        point_value_minor: result.liquidity.cash_at_risk_30d_95_minor,
        unit: currency,
        data_provenance: {
          sources: ['daily_cash_summary', 'journal_lines', 'risk_rules'],
          sample_count: result.var_cvar.historical_sample_days,
          date_range: `${winStart}..${asOf}`,
        },
        model_id: 'var_cvar_historical_mc',
        model_version: `trials_${result.var_cvar.trials}`,
        baseline_model_id: 'parametric_normal_var_7d',
        calculation_date: asOf,
        training_window_start: winStart,
        training_window_end: asOf,
        validation_metrics: {
          current_ratio_bps: result.liquidity.current_ratio_bps,
          shortfall_prob_30d_bps: result.liquidity.shortfall_prob_30d_bps,
        },
        known_limitations: [
          'Assumes daily net cash flow shocks scale with observed historical variance.',
        ],
        inputs: [
          { name: 'Current Ratio', value_text: fmtRatioFromBps(result.liquidity.current_ratio_bps), source: 'balance_sheet' },
          { name: 'Net Working Capital', value_text: fmtMinor(result.liquidity.net_working_capital_minor, currency), source: 'balance_sheet' },
          { name: '30d Shortfall Prob', value_text: fmtBpsPct(result.liquidity.shortfall_prob_30d_bps), source: 'cash_sim' },
        ],
      },
      {
        branch_id: branchId,
        domain: 'risk',
        figure_key: 'risk_var_30d_95',
        figure_label: '30-Day Monte Carlo Value-at-Risk (95%)',
        point_value_text: fmtMinor(result.var_cvar.sim_30d_var_95_minor, currency),
        point_value_minor: result.var_cvar.sim_30d_var_95_minor,
        unit: currency,
        ci_lower_text: fmtMinor(result.var_cvar.worst_simulated_30d_pnl_minor, currency),
        ci_upper_text: fmtMinor(result.var_cvar.best_simulated_30d_pnl_minor, currency),
        confidence_level_bps: 9500,
        data_provenance: {
          sources: ['daily_cash_summary', 'daily_category_summary', 'journal_lines'],
          sample_count: result.var_cvar.historical_sample_days,
          date_range: `${winStart}..${asOf}`,
        },
        model_id: 'var_cvar_historical_mc',
        model_version: `seed_${result.var_cvar.seed}`,
        baseline_model_id: 'historical_1d_scaled_var',
        calculation_date: asOf,
        training_window_start: winStart,
        training_window_end: asOf,
        validation_metrics: {
          trials: result.var_cvar.trials,
          historical_sample_days: result.var_cvar.historical_sample_days,
          cvar_30d_95_minor: result.var_cvar.sim_30d_cvar_95_minor,
        },
        known_limitations: [
          'Uses deterministic seeded bootstrap/Monte Carlo draws in client Web Worker.',
          'Extreme black-swan shocks beyond observed daily samples require manual Stress Tests.',
        ],
        inputs: [
          { name: 'Trials', value_text: String(result.var_cvar.trials), role: 'simulation_count' },
          { name: 'Seed', value_text: String(result.var_cvar.seed), role: 'reproducibility' },
          { name: 'CVaR (Tail Mean)', value_text: fmtMinor(result.var_cvar.sim_30d_cvar_95_minor, currency), role: 'tail_risk' },
        ],
      },
      {
        branch_id: branchId,
        domain: 'risk',
        figure_key: 'risk_rar_30d_95',
        figure_label: '30-Day Revenue-at-Risk (95%)',
        point_value_text: fmtMinor(result.revenue_earnings.revenue_at_risk_30d_95_minor, currency),
        point_value_minor: result.revenue_earnings.revenue_at_risk_30d_95_minor,
        unit: currency,
        data_provenance: {
          sources: ['daily_cash_summary', 'sales', 'supplier_invoices', 'skus'],
          sample_count: result.revenue_earnings.sample_days,
          date_range: `${winStart}..${asOf}`,
        },
        model_id: 'revenue_volatility_parametric',
        model_version: 'v1',
        baseline_model_id: 'trailing_30d_min_revenue',
        calculation_date: asOf,
        training_window_start: winStart,
        training_window_end: asOf,
        validation_metrics: {
          annualized_rev_volatility_bps: result.revenue_earnings.annualized_rev_volatility_bps,
          supplier_hhi_bps: result.supplier_concentration.hhi_bps,
        },
        known_limitations: [
          'Assumes revenue dispersion around historical daily mean without regime shift.',
        ],
        inputs: [
          { name: 'Mean Daily Revenue', value_text: fmtMinor(result.revenue_earnings.mean_daily_revenue_minor, currency), source: 'sales' },
          { name: 'Daily Std Dev', value_text: fmtMinor(result.revenue_earnings.revenue_stddev_minor, currency), source: 'sales' },
          { name: 'Supplier HHI', value_text: (result.supplier_concentration.hhi_bps / 10000).toFixed(3), source: 'supplier_invoices' },
        ],
      },
    ];
  }, [result, branchId, currency]);

  const { openAbout, drawerProps } = useGovernedFigures(
    { sessionToken, isReadOnlyRole, onNotify },
    governedFigures
  );

  return (
    <div className="space-y-4">
      {/* Mandatory Internal Management Estimate Banner */}
      <div
        role="note"
        className="rounded-[10px] border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
      >
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
          <div className="text-xs text-[#92400E]">
            <span className="font-bold uppercase tracking-wider mr-1.5">
              Internal Management Estimate:
            </span>
            <span>
              {RISK_ESTIMATE_DISCLAIMER} Outputs are computed client-side in a dedicated Web Worker
              from your operational ledgers and policy priors.
            </span>
          </div>
        </div>
        {result && result.policy.unverified_rule_keys.length > 0 && (
          <span className="inline-flex items-center px-2.5 py-1 rounded-[5px] bg-[#FEF3C7] border border-[#F59E0B]/40 text-[11px] font-semibold text-[#92400E] whitespace-nowrap shrink-0">
            {result.policy.unverified_rule_keys.length} Unverified Priors
          </span>
        )}
      </div>

      {/* Controls & Toolbar */}
      <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#0F172A]">
              Enterprise Risk Engine (Management Estimates)
            </h3>
            <p className="text-xs text-[#64748B]">
              PD × LGD × EAD credit loss, liquidity &amp; Cash-at-Risk, solvency projections, VaR/CVaR,
              FX &amp; concentration risk, and editable stress tests.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <MazeSelect
              aria-label="Risk Scope Branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] min-h-[36px]"
            >
              <option value="__consolidated__">Consolidated (All Branches)</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </MazeSelect>
            <button
              type="button"
              onClick={() => void loadAndCompute(branchId, false)}
              disabled={loading || computing}
              className="px-3 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] inline-flex items-center gap-1.5 min-h-[36px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading || computing ? 'animate-spin' : ''}`} />
              Recompute
            </button>
            {!isReadOnlyRole && (
              <Allow need="reports.view"><button
                type="button"
                onClick={() => void handleSaveSnapshot()}
                disabled={!result || savingSnapshot}
                className="px-3 py-1.5 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold inline-flex items-center gap-1.5 min-h-[36px] disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSnapshot ? 'Saving...' : 'Save Snapshot'}
              </button></Allow>
            )}
          </div>
        </div>

        {/* Sub-navigation */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#E2E8F0]">
          {[
            { id: 'overview_var', label: 'Overview & VaR / CVaR', icon: BarChart3 },
            { id: 'credit_ecl', label: 'Credit Risk (EL = PD × LGD × EAD)', icon: CreditCard },
            { id: 'liquidity_solvency', label: 'Liquidity, Solvency & Volatility', icon: Activity },
            { id: 'supply_inv_fx', label: 'Suppliers, Inventory & FX', icon: Globe2 },
            { id: 'stress_tests', label: 'Stress Testing (Editable Shocks)', icon: TrendingDown },
            { id: 'policy_rules', label: 'Policy & Priors', icon: Sliders },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id as RiskSubTab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-[#ECFDF5] border-[#0F5132] text-[#0F5132]'
                    : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {loading && !result ? (
        <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-8 text-center text-xs text-[#64748B]">
          Loading ledger inputs and running client-side risk simulations...
        </div>
      ) : !result ? null : (
        <>
          {/* TAB 1: OVERVIEW & VAR / CVAR */}
          {subTab === 'overview_var' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-semibold text-[#64748B]">
                      Expected Credit Loss (EL = PD × LGD × EAD)
                    </p>
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        if (governedFigures[0]) openAbout(governedFigures[0] as AboutThisNumberPayload);
                      }}
                    />
                  </div>
                  <p className="text-lg font-bold text-[#0F172A] tabular-nums mt-1">
                    {fmtMinor(result.ecl.total_el_minor, currency)}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                    EAD {fmtMinor(result.ecl.total_ead_minor, currency)} · Coverage{' '}
                    {fmtBpsPct(result.ecl.coverage_bps)}
                  </p>
                  <p className="text-[10px] text-[#94A3B8] mt-1">Internal management estimate</p>
                </div>

                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-semibold text-[#64748B]">
                      30d Cash-at-Risk (95%) &amp; Liquidity
                    </p>
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        if (governedFigures[1]) openAbout(governedFigures[1] as AboutThisNumberPayload);
                      }}
                    />
                  </div>
                  <p className="text-lg font-bold text-[#0F172A] tabular-nums mt-1">
                    {fmtMinor(result.liquidity.cash_at_risk_30d_95_minor, currency)}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                    Current Ratio {fmtRatioFromBps(result.liquidity.current_ratio_bps)} · 30d Shortfall{' '}
                    {fmtBpsPct(result.liquidity.shortfall_prob_30d_bps)}
                  </p>
                  <p className="text-[10px] text-[#94A3B8] mt-1">Internal management estimate</p>
                </div>

                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-semibold text-[#64748B]">
                      30d Monte Carlo VaR / CVaR (95%)
                    </p>
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        if (governedFigures[2]) openAbout(governedFigures[2] as AboutThisNumberPayload);
                      }}
                    />
                  </div>
                  <p className="text-lg font-bold text-[#0F172A] tabular-nums mt-1">
                    {fmtMinor(result.var_cvar.sim_30d_var_95_minor, currency)}
                  </p>
                  <p className="text-[11px] text-[#B91C1C] font-semibold mt-0.5 tabular-nums">
                    CVaR (Tail Mean): {fmtMinor(result.var_cvar.sim_30d_cvar_95_minor, currency)}
                  </p>
                  <p className="text-[10px] text-[#94A3B8] mt-1">Internal management estimate</p>
                </div>

                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] font-semibold text-[#64748B]">
                      30d Revenue-at-Risk (95%) &amp; Concentration
                    </p>
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        if (governedFigures[3]) openAbout(governedFigures[3] as AboutThisNumberPayload);
                      }}
                    />
                  </div>
                  <p className="text-lg font-bold text-[#0F172A] tabular-nums mt-1">
                    {fmtMinor(result.revenue_earnings.revenue_at_risk_30d_95_minor, currency)}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                    Supplier HHI {(result.supplier_concentration.hhi_bps / 10000).toFixed(2)} · Inv Risk{' '}
                    {fmtMinor(result.inventory_risk.total_inventory_value_at_risk_minor, currency)}
                  </p>
                  <p className="text-[10px] text-[#94A3B8] mt-1">Internal management estimate</p>
                </div>
              </div>

              {/* VaR & CVaR Historical + Simulated Detail */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-[#0F172A]">
                        Value-at-Risk (VaR) &amp; Conditional VaR (CVaR)
                      </h4>
                      <p className="text-[11px] text-[#64748B]">
                        Historical ({result.var_cvar.historical_sample_days} obs days) + Monte Carlo (
                        {result.var_cvar.trials} trials, seed {result.var_cvar.seed}) — Internal
                        management estimate
                      </p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                          <th className="py-2 font-semibold">Horizon / Basis</th>
                          <th className="py-2 font-semibold text-right">VaR Loss</th>
                          <th className="py-2 font-semibold text-right">CVaR (Expected Shortfall)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9] tabular-nums">
                        <tr>
                          <td className="py-2 font-medium text-[#0F172A]">1-Day Historical (95%)</td>
                          <td className="py-2 text-right">
                            {fmtMinor(result.var_cvar.hist_1d_var_95_minor, currency)}
                          </td>
                          <td className="py-2 text-right font-semibold text-[#B91C1C]">
                            {fmtMinor(result.var_cvar.hist_1d_cvar_95_minor, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 font-medium text-[#0F172A]">
                            1-Day Simulated ({fmtBpsPct(result.var_cvar.var_confidence_bps)})
                          </td>
                          <td className="py-2 text-right">
                            {fmtMinor(result.var_cvar.sim_1d_var_minor, currency)}
                          </td>
                          <td className="py-2 text-right font-semibold text-[#B91C1C]">
                            {fmtMinor(result.var_cvar.sim_1d_cvar_minor, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 font-medium text-[#0F172A]">30-Day Simulated (95%)</td>
                          <td className="py-2 text-right">
                            {fmtMinor(result.var_cvar.sim_30d_var_95_minor, currency)}
                          </td>
                          <td className="py-2 text-right font-semibold text-[#B91C1C]">
                            {fmtMinor(result.var_cvar.sim_30d_cvar_95_minor, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 font-medium text-[#0F172A]">30-Day Simulated (99%)</td>
                          <td className="py-2 text-right">
                            {fmtMinor(result.var_cvar.sim_30d_var_99_minor, currency)}
                          </td>
                          <td className="py-2 text-right font-semibold text-[#B91C1C]">
                            {fmtMinor(result.var_cvar.sim_30d_cvar_99_minor, currency)}
                          </td>
                        </tr>
                        <tr className="bg-[#F8FAFC]">
                          <td className="py-2 font-semibold text-[#0F172A]">
                            30d Policy Confidence (VaR {fmtBpsPct(result.var_cvar.var_confidence_bps)} /
                            CVaR {fmtBpsPct(result.var_cvar.cvar_confidence_bps)})
                          </td>
                          <td className="py-2 text-right font-bold">
                            {fmtMinor(result.var_cvar.sim_30d_var_configured_minor, currency)}
                          </td>
                          <td className="py-2 text-right font-bold text-[#B91C1C]">
                            {fmtMinor(result.var_cvar.sim_30d_cvar_configured_minor, currency)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 30-day Simulated P&L Distribution */}
                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                  <div>
                    <h4 className="text-sm font-bold text-[#0F172A]">
                      Simulated 30-Day P&amp;L Outcome Distribution
                    </h4>
                    <p className="text-[11px] text-[#64748B] tabular-nums">
                      Expected: {fmtMinor(result.var_cvar.expected_30d_pnl_minor, currency)} · Worst:{' '}
                      {fmtMinor(result.var_cvar.worst_simulated_30d_pnl_minor, currency)} · Best:{' '}
                      {fmtMinor(result.var_cvar.best_simulated_30d_pnl_minor, currency)}
                    </p>
                  </div>
                  <div className="flex items-end gap-1.5 h-36 pt-4 border-b border-[#E2E8F0]">
                    {result.var_cvar.histogram_30d_pnl.map((bin, idx) => {
                      const heightPct = Math.max(4, Math.round((bin.count / maxHistCount) * 100));
                      return (
                        <div
                          key={`${bin.label}_${idx}`}
                          className="flex-1 flex flex-col items-center justify-end h-full group"
                          title={`${fmtMinor(bin.min_minor, currency)} to ${fmtMinor(bin.max_minor, currency)}: ${bin.count} trials`}
                        >
                          <span className="text-[9px] text-[#64748B] mb-0.5 tabular-nums">
                            {bin.count}
                          </span>
                          <div
                            style={{ height: `${heightPct}%` }}
                            className={`w-full rounded-t-[3px] ${
                              bin.is_tail ? 'bg-[#DC2626]' : 'bg-[#0F5132]'
                            }`}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[#64748B]">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-[2px] bg-[#DC2626] inline-block" /> Tail Loss
                      Region (VaR/CVaR)
                    </span>
                    <span>{RISK_ESTIMATE_DISCLAIMER}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: CREDIT RISK (EL = PD x LGD x EAD) */}
          {subTab === 'credit_ecl' && (
            <div className="space-y-4">
              {/* Explicit Formula Documentation Banner */}
              <div className="rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5] p-4 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#0F5132]">
                      Expected Credit Loss Framework (Internal Management Estimate)
                    </p>
                    <p className="text-base font-extrabold text-[#0F172A] mt-0.5 font-mono">
                      Formula: {result.ecl.formula}
                    </p>
                  </div>
                  {!isReadOnlyRole && result.ecl.allowance_gap_minor !== 0 && (
                    <Allow need="ledger.post"><button
                      type="button"
                      onClick={() => void handlePostEclAdjustment()}
                      disabled={postingProvision}
                      className="px-3 py-1.5 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold min-h-[36px] disabled:opacity-50"
                    >
                      {postingProvision
                        ? 'Posting...'
                        : `Post Management Allowance Δ (${fmtMinor(result.ecl.allowance_gap_minor, currency)})`}
                    </button></Allow>
                  )}
                </div>
                <p className="text-xs text-[#065F46]">{result.ecl.formula_notes}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs tabular-nums">
                  <div className="rounded-[7px] bg-white/80 border border-[#A7F3D0] p-2">
                    <span className="text-[#64748B] block text-[10px]">Total EAD</span>
                    <span className="font-bold text-[#0F172A]">
                      {fmtMinor(result.ecl.total_ead_minor, currency)}
                    </span>
                  </div>
                  <div className="rounded-[7px] bg-white/80 border border-[#A7F3D0] p-2">
                    <span className="text-[#64748B] block text-[10px]">Weighted PD / LGD</span>
                    <span className="font-bold text-[#0F172A]">
                      {fmtBpsPct(result.ecl.weighted_pd_bps)} × {fmtBpsPct(result.ecl.weighted_lgd_bps)}
                    </span>
                  </div>
                  <div className="rounded-[7px] bg-white/80 border border-[#A7F3D0] p-2">
                    <span className="text-[#64748B] block text-[10px]">Estimated EL</span>
                    <span className="font-bold text-[#B91C1C]">
                      {fmtMinor(result.ecl.total_el_minor, currency)}
                    </span>
                  </div>
                  <div className="rounded-[7px] bg-white/80 border border-[#A7F3D0] p-2">
                    <span className="text-[#64748B] block text-[10px]">GL Allowance (1150)</span>
                    <span className="font-bold text-[#0F172A]">
                      {fmtMinor(result.ecl.recorded_allowance_minor, currency)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Per-Ageing-Bucket Table */}
              <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-[#0F172A]">
                    ECL by Ageing Bucket (EL = PD × LGD × EAD)
                  </h4>
                  <span className="text-[11px] text-[#64748B]">Internal management estimate</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                        <th className="py-2 font-semibold">Ageing Bucket</th>
                        <th className="py-2 font-semibold text-right">Invoices</th>
                        <th className="py-2 font-semibold text-right">Customers</th>
                        <th className="py-2 font-semibold text-right">EAD</th>
                        <th className="py-2 font-semibold text-right">PD</th>
                        <th className="py-2 font-semibold text-right">LGD</th>
                        <th className="py-2 font-semibold text-right">Expected Loss (EL)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] tabular-nums">
                      {result.ecl.buckets.map((b) => (
                        <tr key={b.bucket}>
                          <td className="py-2 font-semibold text-[#0F172A]">{b.label}</td>
                          <td className="py-2 text-right">{b.invoice_count}</td>
                          <td className="py-2 text-right">{b.customer_count}</td>
                          <td className="py-2 text-right">{fmtMinor(b.ead_minor, currency)}</td>
                          <td className="py-2 text-right">{fmtBpsPct(b.pd_bps)}</td>
                          <td className="py-2 text-right">{fmtBpsPct(b.lgd_bps)}</td>
                          <td className="py-2 text-right font-bold text-[#B91C1C]">
                            {fmtMinor(b.el_minor, currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Per-Customer ECL Table */}
              <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#0F172A]">
                      ECL per Customer (PD × LGD × EAD)
                    </h4>
                    <p className="text-[11px] text-[#64748B]">
                      {result.ecl.estimate_disclaimer}
                    </p>
                  </div>
                  <SearchWidget
                    variant="merchant"
                    mode="inline"
                    value={custQuery}
                    onChange={setCustQuery}
                    placeholder="Filter customer or tier..."
                    label="Filter customer"
                    ariaLabel="Filter customer or tier"
                    className="w-full sm:w-auto sm:min-w-[220px]"
                  />
                </div>
                {filteredCustomers.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-4 text-center">
                    No open customer receivable balances found for this scope.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                          <th className="py-2 font-semibold">Customer</th>
                          <th className="py-2 font-semibold">Tier</th>
                          <th className="py-2 font-semibold text-right">Max DPD</th>
                          <th className="py-2 font-semibold text-right">Limit Util.</th>
                          <th className="py-2 font-semibold text-right">EAD</th>
                          <th className="py-2 font-semibold text-right">PD</th>
                          <th className="py-2 font-semibold text-right">LGD</th>
                          <th className="py-2 font-semibold text-right">EL</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9] tabular-nums">
                        {filteredCustomers.map((c) => (
                          <tr key={c.customer_id}>
                            <td className="py-2">
                              <span className="font-semibold text-[#0F172A] block">
                                {c.customer_name}
                              </span>
                              <span className="text-[10px] text-[#64748B]">
                                {c.invoice_count} open inv · Status {c.status}
                              </span>
                            </td>
                            <td className="py-2">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-[4px] border text-[10px] font-bold ${tierBadgeClass(c.risk_tier)}`}
                              >
                                {c.risk_tier}
                              </span>
                            </td>
                            <td className="py-2 text-right">{c.max_days_past_due}d</td>
                            <td className="py-2 text-right">{fmtBpsPct(c.utilization_bps)}</td>
                            <td className="py-2 text-right">{fmtMinor(c.ead_minor, currency)}</td>
                            <td className="py-2 text-right">{fmtBpsPct(c.pd_bps)}</td>
                            <td className="py-2 text-right">{fmtBpsPct(c.lgd_bps)}</td>
                            <td className="py-2 text-right font-bold text-[#B91C1C]">
                              {fmtMinor(c.el_minor, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: LIQUIDITY, SOLVENCY & VOLATILITY */}
          {subTab === 'liquidity_solvency' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Liquidity & Cash-at-Risk */}
              <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-[#0F172A]">Liquidity Ratios &amp; CaR</h4>
                  <span
                    className={`px-2 py-0.5 rounded-[4px] border text-[10px] font-bold ${tierBadgeClass(result.liquidity.liquidity_status)}`}
                  >
                    {result.liquidity.liquidity_status}
                  </span>
                </div>
                <dl className="space-y-2 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Current Ratio</dt>
                    <dd className="font-bold text-[#0F172A]">
                      {fmtRatioFromBps(result.liquidity.current_ratio_bps)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Quick Ratio (Acid-Test)</dt>
                    <dd className="font-bold text-[#0F172A]">
                      {fmtRatioFromBps(result.liquidity.quick_ratio_bps)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Cash Ratio</dt>
                    <dd className="font-bold text-[#0F172A]">
                      {fmtRatioFromBps(result.liquidity.cash_ratio_bps)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Net Working Capital</dt>
                    <dd className="font-bold text-[#0F172A]">
                      {fmtMinor(result.liquidity.net_working_capital_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Cash Buffer Days</dt>
                    <dd className="font-bold text-[#0F172A]">
                      {result.liquidity.operating_cash_buffer_days !== null
                        ? `${result.liquidity.operating_cash_buffer_days} days`
                        : '—'}
                    </dd>
                  </div>
                  <div className="border-t border-[#E2E8F0] pt-2 flex justify-between">
                    <dt className="text-[#64748B]">30d Cash-at-Risk (95%)</dt>
                    <dd className="font-bold text-[#B91C1C]">
                      {fmtMinor(result.liquidity.cash_at_risk_30d_95_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">90d Cash-at-Risk (95%)</dt>
                    <dd className="font-bold text-[#B91C1C]">
                      {fmtMinor(result.liquidity.cash_at_risk_90d_95_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">30d / 90d Shortfall Prob.</dt>
                    <dd className="font-semibold text-[#0F172A]">
                      {fmtBpsPct(result.liquidity.shortfall_prob_30d_bps)} /{' '}
                      {fmtBpsPct(result.liquidity.shortfall_prob_90d_bps)}
                    </dd>
                  </div>
                </dl>
                <p className="text-[10px] text-[#94A3B8] pt-1">Internal management estimate</p>
              </div>

              {/* Solvency Projections */}
              <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-[#0F172A]">Solvency Projections</h4>
                  <span
                    className={`px-2 py-0.5 rounded-[4px] border text-[10px] font-bold ${tierBadgeClass(result.solvency.solvency_status)}`}
                  >
                    {result.solvency.solvency_status}
                  </span>
                </div>
                <dl className="space-y-2 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Total Assets</dt>
                    <dd className="font-semibold">
                      {fmtMinor(result.solvency.total_assets_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Total Liabilities (incl. Leases)</dt>
                    <dd className="font-semibold">
                      {fmtMinor(result.solvency.total_liabilities_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Total Equity</dt>
                    <dd className="font-bold text-[#0F172A]">
                      {fmtMinor(result.solvency.total_equity_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Debt-to-Equity / Equity Ratio</dt>
                    <dd className="font-bold">
                      {fmtRatioFromBps(result.solvency.debt_to_equity_bps)} /{' '}
                      {fmtBpsPct(result.solvency.equity_ratio_bps)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Interest Coverage</dt>
                    <dd className="font-bold">
                      {result.solvency.interest_coverage_x100 !== null
                        ? `${(result.solvency.interest_coverage_x100 / 100).toFixed(2)}x`
                        : '—'}
                    </dd>
                  </div>
                  <div className="border-t border-[#E2E8F0] pt-2 flex justify-between">
                    <dt className="text-[#64748B]">Projected 90d Equity</dt>
                    <dd className="font-bold text-[#0F5132]">
                      {fmtMinor(result.solvency.projected_equity_90d_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Projected 12m Equity</dt>
                    <dd className="font-bold text-[#0F5132]">
                      {fmtMinor(result.solvency.projected_equity_12m_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Projected D/E (90d / 12m)</dt>
                    <dd className="font-semibold">
                      {fmtRatioFromBps(result.solvency.projected_dte_90d_bps)} /{' '}
                      {fmtRatioFromBps(result.solvency.projected_dte_12m_bps)}
                    </dd>
                  </div>
                </dl>
                <p className="text-[10px] text-[#94A3B8] pt-1">Internal management estimate</p>
              </div>

              {/* Revenue-at-Risk & Earnings Volatility */}
              <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-[#0F172A]">
                    Revenue-at-Risk &amp; Earnings Volatility
                  </h4>
                  <span className="text-[10px] font-semibold text-[#64748B]">
                    {result.revenue_earnings.sample_days}d sample
                  </span>
                </div>
                <dl className="space-y-2 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Mean Daily Revenue</dt>
                    <dd className="font-semibold">
                      {fmtMinor(result.revenue_earnings.mean_daily_revenue_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Daily Revenue Std Dev</dt>
                    <dd className="font-semibold">
                      {fmtMinor(result.revenue_earnings.revenue_stddev_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Annualized Rev. Volatility</dt>
                    <dd className="font-bold">
                      {fmtBpsPct(result.revenue_earnings.annualized_rev_volatility_bps)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Expected 30d Revenue</dt>
                    <dd className="font-bold text-[#0F5132]">
                      {fmtMinor(result.revenue_earnings.expected_30d_revenue_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">30d Revenue-at-Risk (95% / 99%)</dt>
                    <dd className="font-bold text-[#B91C1C]">
                      {fmtMinor(result.revenue_earnings.revenue_at_risk_30d_95_minor, currency)}
                    </dd>
                  </div>
                  <div className="border-t border-[#E2E8F0] pt-2 flex justify-between">
                    <dt className="text-[#64748B]">Mean Daily Gross Profit</dt>
                    <dd className="font-semibold">
                      {fmtMinor(result.revenue_earnings.mean_daily_gross_profit_minor, currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Earnings Std Dev / CV</dt>
                    <dd className="font-semibold">
                      {fmtMinor(result.revenue_earnings.earnings_stddev_minor, currency)} (
                      {fmtBpsPct(result.revenue_earnings.earnings_cv_bps)})
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">30d Earnings-at-Risk (95%)</dt>
                    <dd className="font-bold text-[#B91C1C]">
                      {fmtMinor(result.revenue_earnings.earnings_at_risk_30d_95_minor, currency)}
                    </dd>
                  </div>
                </dl>
                <p className="text-[10px] text-[#94A3B8] pt-1">Internal management estimate</p>
              </div>
            </div>
          )}

          {/* TAB 4: SUPPLIERS, INVENTORY & FX EXPOSURE */}
          {subTab === 'supply_inv_fx' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Supplier Concentration */}
                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Truck className="w-4 h-4 text-[#0F5132]" />
                      <h4 className="text-sm font-bold text-[#0F172A]">Supplier Concentration</h4>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-[4px] border text-[10px] font-bold ${tierBadgeClass(result.supplier_concentration.concentration_tier)}`}
                    >
                      {result.supplier_concentration.concentration_tier}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                    <div className="rounded-[7px] bg-[#F8FAFC] p-2 border border-[#E2E8F0]">
                      <span className="text-[10px] text-[#64748B] block">HHI Score</span>
                      <span className="font-bold">
                        {(result.supplier_concentration.hhi_bps / 10000).toFixed(3)}
                      </span>
                    </div>
                    <div className="rounded-[7px] bg-[#F8FAFC] p-2 border border-[#E2E8F0]">
                      <span className="text-[10px] text-[#64748B] block">Top-1 / Top-3 Share</span>
                      <span className="font-bold">
                        {fmtBpsPct(result.supplier_concentration.top1_share_bps)} /{' '}
                        {fmtBpsPct(result.supplier_concentration.top3_share_bps)}
                      </span>
                    </div>
                    <div className="rounded-[7px] bg-[#F8FAFC] p-2 border border-[#E2E8F0]">
                      <span className="text-[10px] text-[#64748B] block">Single-Source SKUs</span>
                      <span className="font-bold">
                        {result.supplier_concentration.single_source_sku_count}
                      </span>
                    </div>
                  </div>
                  {result.supplier_concentration.suppliers.length === 0 ? (
                    <p className="text-xs text-[#64748B] py-3 text-center">
                      No AP bills or purchase orders found for supplier concentration scoring.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                            <th className="py-1.5 font-semibold">Supplier</th>
                            <th className="py-1.5 font-semibold text-right">Share</th>
                            <th className="py-1.5 font-semibold text-right">Spend</th>
                            <th className="py-1.5 font-semibold text-right">SKUs</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9] tabular-nums">
                          {result.supplier_concentration.suppliers.slice(0, 8).map((s) => (
                            <tr key={s.supplier_id}>
                              <td className="py-1.5 font-medium text-[#0F172A]">{s.supplier_name}</td>
                              <td className="py-1.5 text-right font-semibold">
                                {fmtBpsPct(s.share_bps)}
                              </td>
                              <td className="py-1.5 text-right">{fmtMinor(s.spend_minor, currency)}</td>
                              <td className="py-1.5 text-right">{s.sku_count}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="text-[10px] text-[#94A3B8]">Internal management estimate</p>
                </div>

                {/* Inventory Risk Summary */}
                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <PackageCheck className="w-4 h-4 text-[#0F5132]" />
                      <h4 className="text-sm font-bold text-[#0F172A]">Inventory Risk Summary</h4>
                    </div>
                    <span className="text-[11px] font-semibold text-[#64748B] tabular-nums">
                      {result.inventory_risk.sku_count} SKUs tracked
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs tabular-nums">
                    <div className="rounded-[7px] bg-[#F8FAFC] p-2 border border-[#E2E8F0]">
                      <span className="text-[10px] text-[#64748B] block">Total Stock Value</span>
                      <span className="font-bold">
                        {fmtMinor(result.inventory_risk.total_stock_value_minor, currency)}
                      </span>
                    </div>
                    <div className="rounded-[7px] bg-[#FEF2F2] p-2 border border-[#FECACA]">
                      <span className="text-[10px] text-[#B91C1C] block">
                        Stockout Risk ({result.inventory_risk.stockout_risk_sku_count} SKUs)
                      </span>
                      <span className="font-bold text-[#B91C1C]">
                        {fmtMinor(result.inventory_risk.stockout_exposure_value_minor, currency)}
                      </span>
                    </div>
                    <div className="rounded-[7px] bg-[#FFF7ED] p-2 border border-[#FED7AA]">
                      <span className="text-[10px] text-[#C2410C] block">Dead-Stock + Expiry</span>
                      <span className="font-bold text-[#C2410C]">
                        {fmtMinor(
                          result.inventory_risk.dead_stock_value_minor +
                            result.inventory_risk.near_expiry_value_minor,
                          currency
                        )}
                      </span>
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-xs tabular-nums pt-1">
                    <div className="flex justify-between border-b border-[#F1F5F9] pb-1">
                      <dt className="text-[#64748B]">Excess Cover Value</dt>
                      <dd className="font-semibold">
                        {fmtMinor(result.inventory_risk.excess_stock_value_minor, currency)}
                      </dd>
                    </div>
                    <div className="flex justify-between border-b border-[#F1F5F9] pb-1">
                      <dt className="text-[#64748B]">Annualized Shrinkage</dt>
                      <dd className="font-semibold text-[#B91C1C]">
                        {fmtMinor(result.inventory_risk.annualized_shrinkage_loss_minor, currency)}
                      </dd>
                    </div>
                  </dl>
                  {result.inventory_risk.top_at_risk_skus.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                            <th className="py-1 font-semibold">Top At-Risk SKU</th>
                            <th className="py-1 font-semibold text-right">Stockout %</th>
                            <th className="py-1 font-semibold text-right">Risk Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9] tabular-nums">
                          {result.inventory_risk.top_at_risk_skus.slice(0, 6).map((sku) => (
                            <tr key={`${sku.branch_id}_${sku.sku_id}`}>
                              <td className="py-1 font-medium text-[#0F172A]">{sku.sku_name}</td>
                              <td className="py-1 text-right">{fmtBpsPct(sku.stockout_prob_bps)}</td>
                              <td className="py-1 text-right font-semibold text-[#C2410C]">
                                {fmtMinor(sku.total_risk_value_minor, currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="text-[10px] text-[#94A3B8]">Internal management estimate</p>
                </div>
              </div>

              {/* FX Exposure */}
              <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#0F172A]">
                      Foreign Exchange (FX) Exposure vs {result.fx_exposure.functional_currency}
                    </h4>
                    <p className="text-[11px] text-[#64748B]">
                      Net monetary exposure across Treasury wallets, open AR invoices &amp; open AP bills
                      at {fmtBpsPct(result.fx_exposure.shock_applied_bps)} shock — Internal management
                      estimate
                    </p>
                  </div>
                  <div className="text-xs tabular-nums text-right">
                    <span className="text-[#64748B] mr-2">
                      Net FX Position:{' '}
                      <strong className="text-[#0F172A]">
                        {fmtMinor(result.fx_exposure.total_net_fx_exposure_minor, currency)}
                      </strong>
                    </span>
                    <span className="text-[#B91C1C]">
                      Shock Impact:{' '}
                      <strong>
                        {fmtMinor(result.fx_exposure.fx_shock_pnl_impact_minor, currency)}
                      </strong>
                    </span>
                  </div>
                </div>
                {result.fx_exposure.currencies.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-3 text-center">
                    No open non-{currency} monetary positions detected.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                          <th className="py-2 font-semibold">Currency</th>
                          <th className="py-2 font-semibold text-right">Cash</th>
                          <th className="py-2 font-semibold text-right">AR Open</th>
                          <th className="py-2 font-semibold text-right">AP Open</th>
                          <th className="py-2 font-semibold text-right">Net Position</th>
                          <th className="py-2 font-semibold text-right">Spot Rate</th>
                          <th className="py-2 font-semibold text-right">{currency} Equiv.</th>
                          <th className="py-2 font-semibold text-right">Shock Impact</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9] tabular-nums">
                        {result.fx_exposure.currencies.map((fx) => (
                          <tr key={fx.currency}>
                            <td className="py-2 font-bold text-[#0F172A]">
                              {fx.currency}
                              {!fx.rate_verified && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded-[4px] bg-[#FEF3C7] text-[#B45309] text-[9px] font-bold">
                                  UNVERIFIED RATE
                                </span>
                              )}
                            </td>
                            <td className="py-2 text-right">{fmtMinor(fx.cash_minor, fx.currency)}</td>
                            <td className="py-2 text-right">{fmtMinor(fx.ar_minor, fx.currency)}</td>
                            <td className="py-2 text-right">{fmtMinor(fx.ap_minor, fx.currency)}</td>
                            <td className="py-2 text-right font-semibold">
                              {fmtMinor(fx.net_open_position_minor, fx.currency)}
                            </td>
                            <td className="py-2 text-right">
                              {fx.rate_micros > 0 ? (fx.rate_micros / 1_000_000).toFixed(4) : '0.0000'}
                            </td>
                            <td className="py-2 text-right">
                              {fmtMinor(fx.functional_equivalent_minor, currency)}
                            </td>
                            <td className="py-2 text-right font-bold text-[#B91C1C]">
                              {fmtMinor(fx.shock_impact_minor, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: EDITABLE STRESS TESTS */}
          {subTab === 'stress_tests' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4">
                {/* Editable Shock Controls */}
                <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-[#0F172A]">Editable Stress Shocks</h4>
                    <button
                      type="button"
                      onClick={() => {
                        const defs = dataset?.policy.default_shocks;
                        if (defs) {
                          setShocks(defs);
                          void handleRunStress(defs);
                        }
                      }}
                      className="text-[11px] font-semibold text-[#0F5132] hover:underline"
                    >
                      Reset Policy Defaults
                    </button>
                  </div>
                  <div className="space-y-2.5 text-xs">
                    {[
                      { key: 'revenue_shock_bps', label: 'Revenue Drop (%)', max: 8000 },
                      { key: 'cogs_shock_bps', label: 'COGS Inflation (%)', max: 8000 },
                      { key: 'ar_pd_shock_bps', label: 'AR PD Shock (+pp)', max: 6000 },
                      { key: 'ar_lgd_shock_bps', label: 'AR LGD Shock (+pp)', max: 5000 },
                      { key: 'fx_shock_bps', label: 'FX Depreciation Shock (%)', max: 6000 },
                      { key: 'outflow_surge_bps', label: 'Operating Outflow Surge (%)', max: 8000 },
                      {
                        key: 'supplier_disruption_bps',
                        label: 'Top-Supplier Disruption (%)',
                        max: 10000,
                      },
                    ].map((item) => {
                      const k = item.key as keyof RiskStressShocks;
                      const valBps = shocks[k];
                      return (
                        <label key={item.key} className="block space-y-1">
                          <div className="flex justify-between font-semibold text-[#334155]">
                            <span>{item.label}</span>
                            <span className="tabular-nums text-[#0F172A]">
                              {(valBps / 100).toFixed(1)}%
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="range"
                              min={0}
                              max={item.max}
                              step={100}
                              value={valBps}
                              onChange={(e) =>
                                setShocks((prev) => ({
                                  ...prev,
                                  [k]: Number(e.target.value),
                                }))
                              }
                              className="flex-1 accent-[#0F5132]"
                            />
                            <input
                              type="number"
                              min={0}
                              max={item.max}
                              step={50}
                              value={valBps}
                              aria-label={`${item.label} in bps`}
                              onChange={(e) =>
                                setShocks((prev) => ({
                                  ...prev,
                                  [k]: Math.max(0, Math.round(Number(e.target.value || 0))),
                                }))
                              }
                              className="w-20 px-2 py-1 rounded-[6px] border border-[#E2E8F0] text-right tabular-nums text-xs"
                            />
                          </div>
                        </label>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRunStress(shocks)}
                    disabled={computing}
                    className="w-full py-2 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold"
                  >
                    {computing ? 'Simulating in Web Worker...' : 'Run Stress Simulation'}
                  </button>
                </div>

                {/* Baseline vs Stressed Comparison */}
                <div className="space-y-4">
                  {stressResult && (
                    <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold text-[#0F172A]">
                            Baseline vs Stressed Outcomes (Internal Management Estimate)
                          </h4>
                          <p className="text-[11px] text-[#64748B]">
                            Est. Cash Survival Under Stress:{' '}
                            <strong className="text-[#0F172A]">
                              {stressResult.survival_days_under_stress !== null
                                ? `${stressResult.survival_days_under_stress} days`
                                : '—'}
                            </strong>
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-[5px] border text-[11px] font-bold ${tierBadgeClass(stressResult.stress_severity)}`}
                        >
                          Severity: {stressResult.stress_severity}
                        </span>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                              <th className="py-2 font-semibold">Metric</th>
                              <th className="py-2 font-semibold text-right">Baseline</th>
                              <th className="py-2 font-semibold text-right">Stressed</th>
                              <th className="py-2 font-semibold text-right">Impact Δ</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F1F5F9] tabular-nums">
                            <tr>
                              <td className="py-2 font-medium">Expected Credit Loss (EL)</td>
                              <td className="py-2 text-right">
                                {fmtMinor(stressResult.baseline.total_el_minor, currency)}
                              </td>
                              <td className="py-2 text-right font-semibold text-[#B91C1C]">
                                {fmtMinor(stressResult.stressed.total_el_minor, currency)}
                              </td>
                              <td className="py-2 text-right text-[#B91C1C]">
                                +{fmtMinor(stressResult.deltas.el_increase_minor, currency)}
                              </td>
                            </tr>
                            <tr>
                              <td className="py-2 font-medium">30-Day Expected Revenue</td>
                              <td className="py-2 text-right">
                                {fmtMinor(stressResult.baseline.expected_30d_revenue_minor, currency)}
                              </td>
                              <td className="py-2 text-right font-semibold">
                                {fmtMinor(stressResult.stressed.expected_30d_revenue_minor, currency)}
                              </td>
                              <td className="py-2 text-right text-[#B91C1C]">
                                {fmtMinor(stressResult.deltas.revenue_delta_minor, currency)}
                              </td>
                            </tr>
                            <tr>
                              <td className="py-2 font-medium">30-Day Expected Earnings</td>
                              <td className="py-2 text-right">
                                {fmtMinor(stressResult.baseline.expected_30d_earnings_minor, currency)}
                              </td>
                              <td className="py-2 text-right font-semibold">
                                {fmtMinor(stressResult.stressed.expected_30d_earnings_minor, currency)}
                              </td>
                              <td className="py-2 text-right text-[#B91C1C]">
                                {fmtMinor(stressResult.deltas.earnings_delta_minor, currency)}
                              </td>
                            </tr>
                            <tr>
                              <td className="py-2 font-medium">Cash &amp; Equivalents (30d Shocked)</td>
                              <td className="py-2 text-right">
                                {fmtMinor(stressResult.baseline.cash_and_equivalents_minor, currency)}
                              </td>
                              <td className="py-2 text-right font-semibold">
                                {fmtMinor(stressResult.stressed.cash_and_equivalents_minor, currency)}
                              </td>
                              <td className="py-2 text-right text-[#B91C1C]">
                                {fmtMinor(stressResult.deltas.cash_delta_minor, currency)}
                              </td>
                            </tr>
                            <tr>
                              <td className="py-2 font-medium">30d Cash-at-Risk (95%)</td>
                              <td className="py-2 text-right">
                                {fmtMinor(stressResult.baseline.cash_at_risk_30d_95_minor, currency)}
                              </td>
                              <td className="py-2 text-right font-semibold text-[#C2410C]">
                                {fmtMinor(stressResult.stressed.cash_at_risk_30d_95_minor, currency)}
                              </td>
                              <td className="py-2 text-right">—</td>
                            </tr>
                            <tr>
                              <td className="py-2 font-medium">Current Ratio / Debt-to-Equity</td>
                              <td className="py-2 text-right">
                                {fmtRatioFromBps(stressResult.baseline.current_ratio_bps)} /{' '}
                                {fmtRatioFromBps(stressResult.baseline.debt_to_equity_bps)}
                              </td>
                              <td className="py-2 text-right font-semibold">
                                {fmtRatioFromBps(stressResult.stressed.current_ratio_bps)} /{' '}
                                {fmtRatioFromBps(stressResult.stressed.debt_to_equity_bps)}
                              </td>
                              <td className="py-2 text-right">—</td>
                            </tr>
                            <tr>
                              <td className="py-2 font-medium">30d VaR (95%) / CVaR (95%)</td>
                              <td className="py-2 text-right">
                                {fmtMinor(stressResult.baseline.var_30d_95_minor, currency)} /{' '}
                                {fmtMinor(stressResult.baseline.cvar_30d_95_minor, currency)}
                              </td>
                              <td className="py-2 text-right font-semibold text-[#B91C1C]">
                                {fmtMinor(stressResult.stressed.var_30d_95_minor, currency)} /{' '}
                                {fmtMinor(stressResult.stressed.cvar_30d_95_minor, currency)}
                              </td>
                              <td className="py-2 text-right text-[#B91C1C]">
                                +{fmtMinor(stressResult.deltas.cvar_increase_minor, currency)}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      {!isReadOnlyRole && (
                        <Allow need="reports.view"><form
                          onSubmit={handleSaveScenario}
                          className="pt-3 border-t border-[#E2E8F0] flex flex-col sm:flex-row gap-2"
                        >
                          <input
                            type="text"
                            value={scenarioName}
                            onChange={(e) => setScenarioName(e.target.value)}
                            placeholder="Scenario name (e.g. Q3FX + Credit Downturn)"
                            className="flex-1 px-3 py-1.5 rounded-[7px] border border-[#E2E8F0] text-xs"
                          />
                          <input
                            type="text"
                            value={scenarioNotes}
                            onChange={(e) => setScenarioNotes(e.target.value)}
                            placeholder="Optional management notes"
                            className="flex-1 px-3 py-1.5 rounded-[7px] border border-[#E2E8F0] text-xs"
                          />
                          <button
                            type="submit"
                            disabled={savingScenario}
                            className="px-3.5 py-1.5 rounded-[7px] bg-[#0F172A] text-white text-xs font-bold whitespace-nowrap"
                          >
                            {savingScenario ? 'Saving...' : 'Save Scenario'}
                          </button>
                        </form></Allow>
                      )}
                    </div>
                  )}

                  {scenarios.length > 0 && (
                    <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
                      <h4 className="text-sm font-bold text-[#0F172A]">Saved Stress Scenarios</h4>
                      <div className="divide-y divide-[#F1F5F9]">
                        {scenarios.map((sc) => (
                          <div
                            key={sc.id}
                            className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <span className="font-bold text-[#0F172A]">{sc.name}</span>
                              {sc.notes && (
                                <span className="text-[#64748B] ml-2">{sc.notes}</span>
                              )}
                              <div className="text-[11px] text-[#64748B] tabular-nums">
                                Rev -{(sc.shocks.revenue_shock_bps / 100).toFixed(1)}% · COGS +
                                {(sc.shocks.cogs_shock_bps / 100).toFixed(1)}% · PD +
                                {(sc.shocks.ar_pd_shock_bps / 100).toFixed(1)}pp · Stressed EL{' '}
                                {fmtMinor(sc.comparison.stressed?.total_el_minor, currency)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setShocks(sc.shocks);
                                setStressResult(sc.comparison);
                              }}
                              className="px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-semibold"
                            >
                              Load Shocks
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: POLICY & EFFECTIVE-DATED PRIORS */}
          {subTab === 'policy_rules' && (
            <div className="space-y-4">
              {!isReadOnlyRole && (
                <Allow need="branches.manage"><form
                  onSubmit={handleSaveRule}
                  className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3"
                >
                  <h4 className="text-sm font-bold text-[#0F172A]">
                    Edit Effective-Dated Risk Prior / Threshold
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] block">Parameter</span>
                      <MazeSelect
                        value={editingRuleKey}
                        onChange={(e) => {
                          const nextKey = e.target.value as RiskRuleKey;
                          setEditingRuleKey(nextKey);
                          const match = rules.find((r) => r.rule_key === nextKey);
                          if (match) setEditingRuleVal(String(match.value_int));
                        }}
                        className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-[#F8FAFC]"
                      >
                        {(Object.keys(RULE_LABELS) as RiskRuleKey[]).map((k) => (
                          <option key={k} value={k}>
                            {RULE_LABELS[k]}
                          </option>
                        ))}
                      </MazeSelect>
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] block">Value (bps or count)</span>
                      <input
                        type="number"
                        min={0}
                        value={editingRuleVal}
                        onChange={(e) => setEditingRuleVal(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#E2E8F0] tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] block">Verification Status</span>
                      <MazeSelect
                        value={editingRuleStatus}
                        onChange={(e) =>
                          setEditingRuleStatus(
                            e.target.value === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION'
                          )
                        }
                        className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-[#F8FAFC]"
                      >
                        <option value="VERIFIED">VERIFIED</option>
                        <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                      </MazeSelect>
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569] block">Rationale / Note</span>
                      <input
                        type="text"
                        value={editingRuleNote}
                        onChange={(e) => setEditingRuleNote(e.target.value)}
                        placeholder="Approved by finance committee..."
                        className="w-full px-2.5 py-1.5 rounded-[7px] border border-[#E2E8F0]"
                      />
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={savingRule}
                    className="px-4 py-1.5 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold"
                  >
                    {savingRule ? 'Saving...' : 'Save Effective-Dated Rule'}
                  </button>
                </form></Allow>
              )}

              <div className="rounded-[10px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
                <h4 className="text-sm font-bold text-[#0F172A]">
                  Active Effective-Dated Risk Rules
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                        <th className="py-2 font-semibold">Rule Key</th>
                        <th className="py-2 font-semibold text-right">Value</th>
                        <th className="py-2 font-semibold">Effective From</th>
                        <th className="py-2 font-semibold">Verification</th>
                        <th className="py-2 font-semibold">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {rules.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 font-mono font-semibold text-[#0F172A]">{r.rule_key}</td>
                          <td className="py-2 text-right tabular-nums font-bold">
                            {r.unit === 'bps' ? `${r.value_int} bps (${fmtBpsPct(r.value_int)})` : r.value_int}
                          </td>
                          <td className="py-2 tabular-nums">{r.effective_from}</td>
                          <td className="py-2">
                            {r.verification_status === 'VERIFIED' ? (
                              <span className="inline-flex items-center gap-1 text-[#0F5132] font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" /> VERIFIED
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[#B45309] font-semibold">
                                <AlertTriangle className="w-3.5 h-3.5" /> NEEDS_VERIFICATION
                              </span>
                            )}
                          </td>
                          <td className="py-2 text-[#64748B]">{r.note || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
