import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calculator,
  CheckCircle2,
  GitCompare,
  Layers,
  Plus,
  RefreshCw,
  Scale,
  Settings2,
} from 'lucide-react';
import {
  budgetsCapitalApi,
  type BudgetMetaResponse,
  type SaveBudgetLineInput,
  type StoredCapitalProjectRow,
} from '../../lib/budgetsCapitalApi.ts';
import {
  BUDGET_TYPES,
  resolveEffectiveBudgetRule,
  type ActivityDriverType,
  type BudgetCapitalRuleRecord,
  type BudgetDirection,
  type BudgetHeaderRecord,
  type BudgetMode,
  type BudgetType,
  type BudgetVarianceSummary,
  type ForecastMethod,
  type VarianceFlag,
  type VerificationStatus,
} from '../../shared/finance/budgets.ts';
import {
  calculateCapmCostOfEquityBps,
  calculateWaccBps,
  compareCapitalProjects,
  evaluateCapitalProject,
  majorToMinorInt,
  minorToMajorNumber,
  runScenarioAnalysis,
  runSensitivityAnalysis,
  type CapitalProjectInput,
  type ScenarioDefinition,
} from '../../shared/finance/capital.ts';
import { periodYmFromDate } from '../../shared/erpAccounting.ts';

interface BudgetsAndCapitalConsoleProps {
  sessionToken: string;
  periodYm: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type ConsoleTab = 'budgets' | 'capital' | 'rules';

const BUDGET_TYPE_LABELS: Record<BudgetType, string> = {
  ANNUAL: 'Annual Master',
  MONTHLY: 'Monthly Operating',
  DEPARTMENT: 'Department',
  BRANCH: 'Branch',
  PRODUCT: 'Product / SKU',
  PAYROLL: 'Payroll & HR',
  CAPEX: 'Capital Expenditure',
  PROCUREMENT: 'Procurement / AP',
  MARKETING: 'Marketing & Promos',
  CASH_FLOW: 'Cash Flow',
};

function fmtAmt(minor: number, currency = 'KES'): string {
  const major = minorToMajorNumber(minor);
  return `${currency} ${major.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtBpsPct(bps: number | null): string {
  if (bps === null) return '—';
  return `${(bps / 100).toFixed(2)}%`;
}

function flagBadgeClass(flag: VarianceFlag): string {
  if (flag === 'FAVOURABLE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (flag === 'UNFAVOURABLE') return 'bg-red-50 text-red-700 border-red-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function parseProjectToInput(row: StoredCapitalProjectRow): CapitalProjectInput {
  let flows: number[] = [];
  try {
    const parsed = JSON.parse(row.cash_flows_json);
    if (Array.isArray(parsed)) {
      flows = parsed.map((v) => Math.trunc(Number(v || 0)));
    }
  } catch {
    flows = [];
  }
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    currency: row.currency,
    initialOutlayMinor: row.initial_outlay_minor,
    salvageValueMinor: row.salvage_value_minor,
    periodicCashFlowsMinor: flows,
    discountRateBps: row.discount_rate_bps,
    financeRateBps: row.finance_rate_bps,
    reinvestRateBps: row.reinvest_rate_bps,
  };
}

function parseProjectScenarios(row: StoredCapitalProjectRow): ScenarioDefinition[] {
  if (!row.scenarios_json) return [];
  try {
    const parsed = JSON.parse(row.scenarios_json);
    return Array.isArray(parsed) ? (parsed as ScenarioDefinition[]) : [];
  } catch {
    return [];
  }
}

export const BudgetsAndCapitalConsole: React.FC<BudgetsAndCapitalConsoleProps> = ({
  sessionToken,
  periodYm,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const effectiveYm = periodYm || periodYmFromDate();
  const [tab, setTab] = useState<ConsoleTab>('budgets');
  const [meta, setMeta] = useState<BudgetMetaResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Budgets state
  const [budgets, setBudgets] = useState<BudgetHeaderRecord[]>([]);
  const [filterYear, setFilterYear] = useState<number>(() =>
    Number.parseInt(effectiveYm.slice(0, 4), 10) || new Date().getUTCFullYear()
  );
  const [filterType, setFilterType] = useState<BudgetType | ''>('');
  const [selectedBudgetId, setSelectedBudgetId] = useState<string>('');
  const [variance, setVariance] = useState<BudgetVarianceSummary | null>(null);
  const [alertRuleStatus, setAlertRuleStatus] =
    useState<VerificationStatus>('NEEDS_VERIFICATION');
  const [varLoading, setVarLoading] = useState(false);

  // New / Edit Budget Form
  const [showBudgetForm, setShowBudgetForm] = useState(false);
  const [bName, setBName] = useState('');
  const [bType, setBType] = useState<BudgetType>('ANNUAL');
  const [bMode, setBMode] = useState<BudgetMode>('FLEXIBLE');
  const [bBranch, setBBranch] = useState('main');
  const [bDept, setBDept] = useState('');
  const [bYear, setBYear] = useState<number>(filterYear);
  const [bPeriod, setBPeriod] = useState(effectiveYm);
  const [bForecastMethod, setBForecastMethod] = useState<ForecastMethod>('REMAINING_BUDGET');
  const [bComment, setBComment] = useState('');
  const [bLines, setBLines] = useState<
    Array<{
      line_code: string;
      line_name: string;
      account_code: string;
      direction: BudgetDirection;
      budget_mode: BudgetMode;
      fixed_kes: string;
      variable_kes: string;
      activity_driver_type: ActivityDriverType;
      budget_driver_qty: string;
      actual_driver_qty: string;
      actual_override_kes: string;
    }>
  >([
    {
      line_code: 'REV-01',
      line_name: 'Operating Revenue',
      account_code: '4010',
      direction: 'INFLOW',
      budget_mode: 'FIXED',
      fixed_kes: '1000000',
      variable_kes: '0',
      activity_driver_type: 'REVENUE',
      budget_driver_qty: '1000',
      actual_driver_qty: '1000',
      actual_override_kes: '',
    },
    {
      line_code: 'OPEX-01',
      line_name: 'Variable Operating Spend',
      account_code: '5230',
      direction: 'OUTFLOW',
      budget_mode: 'FLEXIBLE',
      fixed_kes: '120000',
      variable_kes: '280000',
      activity_driver_type: 'UNITS',
      budget_driver_qty: '1000',
      actual_driver_qty: '1150',
      actual_override_kes: '',
    },
  ]);
  const [savingBudget, setSavingBudget] = useState(false);

  // Commentary edit state
  const [cmtLineId, setCmtLineId] = useState<string>('');
  const [cmtText, setCmtText] = useState('');
  const [cmtRootCause, setCmtRootCause] = useState('');
  const [cmtAction, setCmtAction] = useState('');
  const [cmtForecastKes, setCmtForecastKes] = useState('');
  const [cmtActualDriver, setCmtActualDriver] = useState('');
  const [savingCmt, setSavingCmt] = useState(false);

  // Post Budget Event Journal modal state
  const [showPostModal, setShowPostModal] = useState(false);
  const [postDate, setPostDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [postDebit, setPostDebit] = useState('5230');
  const [postCredit, setPostCredit] = useState('1030');
  const [postAmtKes, setPostAmtKes] = useState('');
  const [postMemo, setPostMemo] = useState('');
  const [postSource, setPostSource] = useState<'EXPENSE' | 'FIXED_ASSET_ACQ' | 'ACCRUAL' | 'MANUAL'>('EXPENSE');
  const [postingJournal, setPostingJournal] = useState(false);

  // Capital Projects state
  const [projects, setProjects] = useState<StoredCapitalProjectRow[]>([]);
  const [rules, setRules] = useState<BudgetCapitalRuleRecord[]>([]);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [showProjForm, setShowProjForm] = useState(false);
  const [pCode, setPCode] = useState('CAP-01');
  const [pName, setPName] = useState('');
  const [pOutlayKes, setPOutlayKes] = useState('500000');
  const [pSalvageKes, setPSalvageKes] = useState('50000');
  const [pFlowsCsv, setPFlowsCsv] = useState('160000, 185000, 210000, 230000');
  const [pDiscountPct, setPDiscountPct] = useState('14');
  const [pFinancePct, setPFinancePct] = useState('12');
  const [pReinvestPct, setPReinvestPct] = useState('10');
  const [pCommentary, setPCommentary] = useState('');
  const [savingProj, setSavingProj] = useState(false);

  // WACC & CAPM Helper Inputs (initialized from effective-dated rules, never hardcoded constants)
  const [rfPct, setRfPct] = useState('0');
  const [betaVal, setBetaVal] = useState('1.1');
  const [erpPct, setErpPct] = useState('0');
  const [eqValKes, setEqValKes] = useState('700000');
  const [debtValKes, setDebtValKes] = useState('300000');
  const [kdPrePct, setKdPrePct] = useState('12');
  const [taxPct, setTaxPct] = useState('0');

  // Rule Editor State
  const [ruleCodeEdit, setRuleCodeEdit] = useState('CORPORATE_TAX_SHIELD_RATE_BPS');
  const [ruleBpsEdit, setRuleBpsEdit] = useState('0');
  const [ruleMinorEdit, setRuleMinorEdit] = useState('');
  const [ruleEffectiveFrom, setRuleEffectiveFrom] = useState('2026-01-01');
  const [ruleStatusEdit, setRuleStatusEdit] = useState<VerificationStatus>('VERIFIED');
  const [savingRule, setSavingRule] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [metaRes, budRes, capRes] = await Promise.all([
        budgetsCapitalApi.getMeta(sessionToken),
        budgetsCapitalApi.listBudgets(
          {
            fiscal_year: filterYear,
            ...(filterType ? { budget_type: filterType } : {}),
          },
          sessionToken
        ),
        budgetsCapitalApi.listCapitalProjects(sessionToken),
      ]);
      setMeta(metaRes);
      setBudgets(budRes.budgets || []);
      setProjects(capRes.projects || []);
      const loadedRules = capRes.rules || metaRes.rules || [];
      setRules(loadedRules);

      const today = new Date().toISOString().slice(0, 10);
      const rfRule = resolveEffectiveBudgetRule(loadedRules, 'RISK_FREE_RATE_BPS', today);
      const erpRule = resolveEffectiveBudgetRule(loadedRules, 'EQUITY_MARKET_RISK_PREMIUM_BPS', today);
      const taxRule = resolveEffectiveBudgetRule(loadedRules, 'CORPORATE_TAX_SHIELD_RATE_BPS', today);
      const hurdleRule = resolveEffectiveBudgetRule(loadedRules, 'DEFAULT_WACC_HURDLE_BPS', today);
      if (rfRule?.rule_value_bps !== null && rfRule?.rule_value_bps !== undefined) {
        setRfPct((rfRule.rule_value_bps / 100).toString());
      }
      if (erpRule?.rule_value_bps !== null && erpRule?.rule_value_bps !== undefined) {
        setErpPct((erpRule.rule_value_bps / 100).toString());
      }
      if (taxRule?.rule_value_bps !== null && taxRule?.rule_value_bps !== undefined) {
        setTaxPct((taxRule.rule_value_bps / 100).toString());
      }
      if (hurdleRule?.rule_value_bps) {
        setPDiscountPct((hurdleRule.rule_value_bps / 100).toString());
      }

      if (!selectedBudgetId && budRes.budgets?.length > 0) {
        setSelectedBudgetId(budRes.budgets[0].id);
      }
      if (capRes.projects?.length > 0) {
        setSelectedCompareIds((prev) =>
          prev.length > 0 ? prev : capRes.projects.slice(0, 3).map((p) => p.id)
        );
        setActiveProjectId((prev) => prev || capRes.projects[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load budgets & capital module', 'err');
    } finally {
      setLoading(false);
    }
  }, [filterType, filterYear, onNotify, selectedBudgetId, sessionToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadVariance = useCallback(
    async (budgetId: string) => {
      if (!budgetId) {
        setVariance(null);
        return;
      }
      setVarLoading(true);
      try {
        const res = await budgetsCapitalApi.getBudgetVariance(budgetId, effectiveYm, sessionToken);
        setVariance(res.summary);
        setAlertRuleStatus(res.alert_rule_verification_status);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to compute variance', 'err');
      } finally {
        setVarLoading(false);
      }
    },
    [effectiveYm, onNotify, sessionToken]
  );

  useEffect(() => {
    if (selectedBudgetId) {
      void loadVariance(selectedBudgetId);
    }
  }, [selectedBudgetId, loadVariance]);

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bName.trim()) return;
    setSavingBudget(true);
    try {
      const linesPayload: SaveBudgetLineInput[] = bLines.map((ln) => {
        const fixedMinor = majorToMinorInt(Number(ln.fixed_kes || 0));
        const varMinor = majorToMinorInt(Number(ln.variable_kes || 0));
        return {
          branch_id: bBranch,
          department_id: bDept || null,
          period_ym: bType === 'MONTHLY' ? bPeriod : `${bYear}-00`,
          line_code: ln.line_code.trim() || 'L001',
          line_name: ln.line_name.trim() || 'Budget Line',
          account_code: ln.account_code.trim() || null,
          direction: ln.direction,
          budget_mode: ln.budget_mode,
          static_budget_minor: fixedMinor + varMinor,
          fixed_amount_minor: fixedMinor,
          variable_amount_minor: varMinor,
          activity_driver_type: ln.activity_driver_type,
          budget_driver_qty: Number(ln.budget_driver_qty || 0),
          actual_driver_qty: Number(ln.actual_driver_qty || 0),
          actual_override_minor: ln.actual_override_kes.trim()
            ? majorToMinorInt(Number(ln.actual_override_kes))
            : null,
        };
      });
      const res = await budgetsCapitalApi.saveBudget(
        {
          branch_id: bBranch,
          department_id: bDept || null,
          name: bName.trim(),
          budget_type: bType,
          budget_mode: bMode,
          fiscal_year: bYear,
          period_ym: bType === 'MONTHLY' ? bPeriod : null,
          forecast_method: bForecastMethod,
          management_commentary: bComment.trim() || null,
          lines: linesPayload,
        },
        sessionToken
      );
      onNotify(`Saved budget "${res.budget.name}"`, 'ok');
      setShowBudgetForm(false);
      setSelectedBudgetId(res.budget.id);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save budget', 'err');
    } finally {
      setSavingBudget(false);
    }
  };

  const handleSaveCommentary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBudgetId) return;
    setSavingCmt(true);
    try {
      await budgetsCapitalApi.saveCommentary(
        selectedBudgetId,
        {
          ...(cmtLineId ? { budget_line_id: cmtLineId } : {}),
          management_commentary: cmtText.trim() || null,
          variance_root_cause: cmtRootCause.trim() || null,
          corrective_action: cmtAction.trim() || null,
          forecast_override_minor: cmtForecastKes.trim()
            ? majorToMinorInt(Number(cmtForecastKes))
            : null,
          actual_driver_qty: cmtActualDriver.trim() ? Number(cmtActualDriver) : null,
        },
        sessionToken
      );
      onNotify('Commentary & forecast updated', 'ok');
      setCmtLineId('');
      setCmtText('');
      setCmtRootCause('');
      setCmtAction('');
      setCmtForecastKes('');
      setCmtActualDriver('');
      await loadVariance(selectedBudgetId);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save commentary', 'err');
    } finally {
      setSavingCmt(false);
    }
  };

  const handlePostBudgetJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBudgetId) return;
    const amtMinor = majorToMinorInt(Number(postAmtKes || 0));
    if (amtMinor <= 0) {
      onNotify('Enter a positive amount to post.', 'err');
      return;
    }
    setPostingJournal(true);
    try {
      const res = await budgetsCapitalApi.postBudgetEvent(
        selectedBudgetId,
        {
          entry_date: postDate,
          debit_account_code: postDebit,
          credit_account_code: postCredit,
          amount_minor: amtMinor,
          memo: postMemo.trim() || 'Budget actual journal posting',
          source_type: postSource,
        },
        sessionToken
      );
      onNotify(`Balanced journal ${res.journal_id} posted`, 'ok');
      setShowPostModal(false);
      setPostAmtKes('');
      setPostMemo('');
      await loadVariance(selectedBudgetId);
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Journal posting failed', 'err');
    } finally {
      setPostingJournal(false);
    }
  };

  // CAPM & WACC reactive calculation (client-side)
  const capmResult = useMemo(
    () =>
      calculateCapmCostOfEquityBps({
        riskFreeRateBps: Math.round(Number(rfPct || 0) * 100),
        betaMilli: Math.round(Number(betaVal || 1) * 1000),
        equityMarketRiskPremiumBps: Math.round(Number(erpPct || 0) * 100),
      }),
    [betaVal, erpPct, rfPct]
  );

  const waccResult = useMemo(
    () =>
      calculateWaccBps({
        equityValueMinor: majorToMinorInt(Number(eqValKes || 0)),
        debtValueMinor: majorToMinorInt(Number(debtValKes || 0)),
        costOfEquityBps: capmResult.costOfEquityBps,
        preTaxCostOfDebtBps: Math.round(Number(kdPrePct || 0) * 100),
        taxRateBps: Math.round(Number(taxPct || 0) * 100),
      }),
    [capmResult.costOfEquityBps, debtValKes, eqValKes, kdPrePct, taxPct]
  );

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pName.trim()) return;
    const flows = pFlowsCsv
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n))
      .map((n) => majorToMinorInt(n));
    if (flows.length === 0) {
      onNotify('Provide comma-separated periodic cash flows.', 'err');
      return;
    }
    setSavingProj(true);
    try {
      const res = await budgetsCapitalApi.saveCapitalProject(
        {
          code: pCode.trim() || 'CAP',
          name: pName.trim(),
          initial_outlay_minor: majorToMinorInt(Number(pOutlayKes || 0)),
          salvage_value_minor: majorToMinorInt(Number(pSalvageKes || 0)),
          periodic_cash_flows_minor: flows,
          discount_rate_bps: Math.round(Number(pDiscountPct || 0) * 100),
          finance_rate_bps: Math.round(Number(pFinancePct || 0) * 100),
          reinvest_rate_bps: Math.round(Number(pReinvestPct || 0) * 100),
          tax_rate_bps: Math.round(Number(taxPct || 0) * 100),
          risk_free_rate_bps: Math.round(Number(rfPct || 0) * 100),
          beta_milli: Math.round(Number(betaVal || 1) * 1000),
          market_risk_premium_bps: Math.round(Number(erpPct || 0) * 100),
          equity_value_minor: majorToMinorInt(Number(eqValKes || 0)),
          debt_value_minor: majorToMinorInt(Number(debtValKes || 0)),
          pre_tax_cost_of_debt_bps: Math.round(Number(kdPrePct || 0) * 100),
          management_commentary: pCommentary.trim() || null,
        },
        sessionToken
      );
      onNotify(`Saved capital project "${res.project.name}"`, 'ok');
      setShowProjForm(false);
      setActiveProjectId(res.project.id);
      setSelectedCompareIds((prev) => Array.from(new Set([...prev, res.project.id])));
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save project', 'err');
    } finally {
      setSavingProj(false);
    }
  };

  const handleApproveProject = async (project: StoredCapitalProjectRow, postJournalFlag: boolean) => {
    try {
      const res = await budgetsCapitalApi.approveCapitalProject(
        project.id,
        {
          post_journal: postJournalFlag,
          amount_minor: project.initial_outlay_minor,
          asset_account_code: '1500',
          funding_account_code: '1030',
        },
        sessionToken
      );
      onNotify(
        res.journal_id
          ? `Project approved & capitalized (Journal ${res.journal_id})`
          : 'Capital project approved',
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Project approval failed', 'err');
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRule(true);
    try {
      await budgetsCapitalApi.saveRule(
        {
          rule_code: ruleCodeEdit,
          rule_value_bps: ruleBpsEdit.trim() ? Math.trunc(Number(ruleBpsEdit)) : null,
          rule_value_minor: ruleMinorEdit.trim() ? Math.trunc(Number(ruleMinorEdit)) : null,
          effective_from: ruleEffectiveFrom,
          verification_status: ruleStatusEdit,
        },
        sessionToken
      );
      onNotify(`Saved effective-dated rule ${ruleCodeEdit}`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rule', 'err');
    } finally {
      setSavingRule(false);
    }
  };

  const projectInputs = useMemo(
    () => projects.map(parseProjectToInput),
    [projects]
  );

  const comparison = useMemo(() => {
    const selected = projectInputs.filter((p) => selectedCompareIds.includes(p.id));
    if (selected.length === 0) return null;
    return compareCapitalProjects(selected);
  }, [projectInputs, selectedCompareIds]);

  const activeProjectRow = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0] || null,
    [activeProjectId, projects]
  );

  const activeProjectEval = useMemo(() => {
    if (!activeProjectRow) return null;
    const inp = parseProjectToInput(activeProjectRow);
    return {
      input: inp,
      appraisal: evaluateCapitalProject(inp),
      sensitivity: runSensitivityAnalysis(inp),
      scenarios: runScenarioAnalysis(inp, parseProjectScenarios(activeProjectRow)),
    };
  }, [activeProjectRow]);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Budgets, Flexible Variance &amp; Capital Investment Appraisal
          </h3>
          <p className="text-xs text-slate-500">
            10-dimension budgets (Actual - Budget variance &amp; year-end forecast) + NPV, IRR, MIRR,
            Payback, PI, CAPM/WACC, Sensitivity &amp; Investment Comparison
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('budgets')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              tab === 'budgets' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" /> Budgets &amp; Variance
          </button>
          <button
            type="button"
            onClick={() => setTab('capital')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              tab === 'capital' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" /> Capital Comparison
          </button>
          <button
            type="button"
            onClick={() => setTab('rules')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              tab === 'rules' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" /> Policy Rules
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* =========================== TAB 1: BUDGETS & VARIANCE =========================== */}
      {tab === 'budgets' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                value={filterYear}
                onChange={(e) => setFilterYear(Number(e.target.value) || 2026)}
                className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono"
              />
              <MazeSelect
                value={filterType}
                onChange={(e) => setFilterType(e.target.value as BudgetType | '')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="">All 10 Budget Types</option>
                {BUDGET_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {BUDGET_TYPE_LABELS[t]}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={selectedBudgetId}
                onChange={(e) => setSelectedBudgetId(e.target.value)}
                className="min-w-[220px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white font-semibold"
              >
                {budgets.length === 0 && <option value="">No budgets saved for {filterYear}</option>}
                {budgets.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({BUDGET_TYPE_LABELS[b.budget_type]} · {b.budget_mode})
                  </option>
                ))}
              </MazeSelect>
            </div>

            {!isReadOnlyRole && (
              <div className="flex items-center gap-2">
                {selectedBudgetId && (
                  <Allow need="ledger.post"><button
                    type="button"
                    onClick={() => setShowPostModal(true)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Post Budget Journal
                  </button></Allow>
                )}
                <Allow need="ledger.post"><button
                  type="button"
                  onClick={() => setShowBudgetForm((v) => !v)}
                  className="px-3 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> New Budget
                </button></Allow>
              </div>
            )}
          </div>

          {showBudgetForm && (
            <Allow need="ledger.post"><form
              onSubmit={handleSaveBudget}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-sm text-slate-900">Create Budget (Fixed or Flexible)</h4>
                <button
                  type="button"
                  onClick={() => setShowBudgetForm(false)}
                  className="text-slate-500 hover:text-slate-800"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-slate-600 mb-1">Budget Name *</label>
                  <input
                    required
                    value={bName}
                    onChange={(e) => setBName(e.target.value)}
                    placeholder="e.g. FY2026 Nairobi Branch Flexible Ops"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Budget Type</label>
                  <MazeSelect
                    value={bType}
                    onChange={(e) => setBType(e.target.value as BudgetType)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {BUDGET_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {BUDGET_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Mode</label>
                  <MazeSelect
                    value={bMode}
                    onChange={(e) => setBMode(e.target.value as BudgetMode)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="FIXED">Fixed Budget</option>
                    <option value="FLEXIBLE">Flexible Budget</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Branch</label>
                  <MazeSelect
                    value={bBranch}
                    onChange={(e) => setBBranch(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="main">main</option>
                    {(meta?.branches || []).map((br) => (
                      <option key={br.id} value={br.id}>
                        {br.name} ({br.code})
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Forecast Method</label>
                  <MazeSelect
                    value={bForecastMethod}
                    onChange={(e) => setBForecastMethod(e.target.value as ForecastMethod)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="REMAINING_BUDGET">YTD + Remaining Budget</option>
                    <option value="RUN_RATE">YTD Run-Rate (x12)</option>
                    <option value="MANUAL_OVERRIDE">Manual Override</option>
                  </MazeSelect>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">Department</label>
                  <input
                    value={bDept}
                    onChange={(e) => setBDept(e.target.value)}
                    placeholder="Optional dept code/id"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Fiscal Year</label>
                  <input
                    type="number"
                    value={bYear}
                    onChange={(e) => setBYear(Number(e.target.value) || 2026)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Month (if Monthly)</label>
                  <input
                    value={bPeriod}
                    onChange={(e) => setBPeriod(e.target.value)}
                    placeholder="YYYY-MM"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Budget Lines (KES Major Units)</span>
                  <button
                    type="button"
                    onClick={() =>
                      setBLines((prev) => [
                        ...prev,
                        {
                          line_code: `L0${prev.length + 1}`,
                          line_name: 'New Budget Line',
                          account_code: '5230',
                          direction: 'OUTFLOW',
                          budget_mode: bMode,
                          fixed_kes: '50000',
                          variable_kes: '0',
                          activity_driver_type: 'NONE',
                          budget_driver_qty: '1',
                          actual_driver_qty: '1',
                          actual_override_kes: '',
                        },
                      ])
                    }
                    className="text-[#2EAB48] font-semibold hover:underline"
                  >
                    + Add Line
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 pr-2">Code</th>
                        <th className="py-1.5 pr-2">Line Name</th>
                        <th className="py-1.5 pr-2">GL Acct</th>
                        <th className="py-1.5 pr-2">Dir</th>
                        <th className="py-1.5 pr-2">Mode</th>
                        <th className="py-1.5 pr-2">Fixed</th>
                        <th className="py-1.5 pr-2">Variable</th>
                        <th className="py-1.5 pr-2">Bud Qty</th>
                        <th className="py-1.5 pr-2">Act Qty</th>
                        <th className="py-1.5">Actual Override</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {bLines.map((ln, idx) => (
                        <tr key={idx}>
                          <td className="py-1 pr-1">
                            <input
                              value={ln.line_code}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, line_code: e.target.value } : r))
                                )
                              }
                              className="w-20 px-2 py-1 rounded border border-slate-200 font-mono"
                            />
                          </td>
                          <td className="py-1 pr-1">
                            <input
                              value={ln.line_name}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, line_name: e.target.value } : r))
                                )
                              }
                              className="w-40 px-2 py-1 rounded border border-slate-200"
                            />
                          </td>
                          <td className="py-1 pr-1">
                            <input
                              value={ln.account_code}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, account_code: e.target.value } : r))
                                )
                              }
                              className="w-20 px-2 py-1 rounded border border-slate-200 font-mono"
                            />
                          </td>
                          <td className="py-1 pr-1">
                            <MazeSelect
                              value={ln.direction}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, direction: e.target.value as BudgetDirection } : r
                                  )
                                )
                              }
                              className="px-1.5 py-1 rounded border border-slate-200 bg-white"
                            >
                              <option value="INFLOW">INFLOW</option>
                              <option value="OUTFLOW">OUTFLOW</option>
                            </MazeSelect>
                          </td>
                          <td className="py-1 pr-1">
                            <MazeSelect
                              value={ln.budget_mode}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, budget_mode: e.target.value as BudgetMode } : r
                                  )
                                )
                              }
                              className="px-1.5 py-1 rounded border border-slate-200 bg-white"
                            >
                              <option value="FIXED">FIXED</option>
                              <option value="FLEXIBLE">FLEXIBLE</option>
                            </MazeSelect>
                          </td>
                          <td className="py-1 pr-1">
                            <input
                              type="number"
                              value={ln.fixed_kes}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, fixed_kes: e.target.value } : r))
                                )
                              }
                              className="w-24 px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </td>
                          <td className="py-1 pr-1">
                            <input
                              type="number"
                              value={ln.variable_kes}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, variable_kes: e.target.value } : r))
                                )
                              }
                              className="w-24 px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </td>
                          <td className="py-1 pr-1">
                            <input
                              type="number"
                              value={ln.budget_driver_qty}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, budget_driver_qty: e.target.value } : r
                                  )
                                )
                              }
                              className="w-20 px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </td>
                          <td className="py-1 pr-1">
                            <input
                              type="number"
                              value={ln.actual_driver_qty}
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, actual_driver_qty: e.target.value } : r
                                  )
                                )
                              }
                              className="w-20 px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </td>
                          <td className="py-1">
                            <input
                              type="number"
                              value={ln.actual_override_kes}
                              placeholder="Auto GL"
                              onChange={(e) =>
                                setBLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, actual_override_kes: e.target.value } : r
                                  )
                                )
                              }
                              className="w-24 px-2 py-1 rounded border border-slate-200 font-mono text-right"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 mb-1">Management Commentary</label>
                <textarea
                  rows={2}
                  value={bComment}
                  onChange={(e) => setBComment(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  placeholder="Assumptions, volume drivers, and operating context..."
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={savingBudget}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  {savingBudget ? 'Saving...' : 'Save Budget'}
                </button>
              </div>
            </form></Allow>
          )}

          {varLoading && (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              Computing flexible budget adjustments &amp; actual-minus-budget variances...
            </div>
          )}

          {!varLoading && variance && (
            <div className="space-y-4">
              {alertRuleStatus === 'NEEDS_VERIFICATION' && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Variance alert threshold rule is marked <strong>NEEDS_VERIFICATION</strong>. Review
                    and verify in the Policy Rules tab.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Flexible Inflows (Actual vs Budget)</p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-1">
                    {fmtAmt(variance.total_actual_inflow_minor, variance.budget.currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Budget: {fmtAmt(variance.total_flex_inflow_minor, variance.budget.currency)}
                  </p>
                  <span
                    className={`inline-block mt-2 px-2 py-0.5 rounded border text-[11px] font-semibold ${flagBadgeClass(
                      variance.inflow_variance_flag
                    )}`}
                  >
                    {fmtAmt(variance.inflow_variance_minor, variance.budget.currency)} (
                    {fmtBpsPct(variance.inflow_variance_bps)}) · {variance.inflow_variance_flag}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Flexible Outflows (Actual vs Budget)</p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-1">
                    {fmtAmt(variance.total_actual_outflow_minor, variance.budget.currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Budget: {fmtAmt(variance.total_flex_outflow_minor, variance.budget.currency)}
                  </p>
                  <span
                    className={`inline-block mt-2 px-2 py-0.5 rounded border text-[11px] font-semibold ${flagBadgeClass(
                      variance.outflow_variance_flag
                    )}`}
                  >
                    {fmtAmt(variance.outflow_variance_minor, variance.budget.currency)} (
                    {fmtBpsPct(variance.outflow_variance_bps)}) · {variance.outflow_variance_flag}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Net Variance (Actual - Budget)</p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-1">
                    {fmtAmt(variance.net_variance_minor, variance.budget.currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Net Actual {fmtAmt(variance.net_actual_minor, variance.budget.currency)} vs{' '}
                    {fmtAmt(variance.net_budget_minor, variance.budget.currency)}
                  </p>
                  <span
                    className={`inline-block mt-2 px-2 py-0.5 rounded border text-[11px] font-semibold ${flagBadgeClass(
                      variance.net_variance_flag
                    )}`}
                  >
                    {fmtBpsPct(variance.net_variance_bps)} · {variance.net_variance_flag}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Year-End Net Forecast</p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-1">
                    {fmtAmt(variance.year_end_net_forecast_minor, variance.budget.currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    FY Variance: {fmtAmt(variance.year_end_net_forecast_variance_minor, variance.budget.currency)}
                  </p>
                  <span className="inline-block mt-2 text-[11px] text-slate-500">
                    Elapsed {variance.elapsed_months}/12 months · {variance.budget.forecast_method}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="p-3">Line</th>
                      <th className="p-3 text-right">Static Budget</th>
                      <th className="p-3 text-right">Flex Budget</th>
                      <th className="p-3 text-right">Actual</th>
                      <th className="p-3 text-right">Variance (A - B)</th>
                      <th className="p-3 text-right">% Var</th>
                      <th className="p-3">Flag</th>
                      <th className="p-3 text-right">YE Forecast</th>
                      <th className="p-3">Commentary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {variance.lines.map((row) => (
                      <tr key={row.line.id} className="hover:bg-slate-50/70">
                        <td className="p-3">
                          <div className="font-semibold text-slate-900">
                            {row.line.line_code} · {row.line.line_name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {row.line.direction} · {row.line.budget_mode}
                            {row.line.account_code ? ` · GL ${row.line.account_code}` : ''}
                            {row.line.budget_mode === 'FLEXIBLE'
                              ? ` · Driver ${row.line.actual_driver_qty}/${row.line.budget_driver_qty}`
                              : ''}
                          </div>
                        </td>
                        <td className="p-3 text-right font-mono tabular-nums">
                          {fmtAmt(row.static_budget_minor, variance.budget.currency)}
                        </td>
                        <td className="p-3 text-right font-mono tabular-nums">
                          {fmtAmt(row.flexible_budget_minor, variance.budget.currency)}
                        </td>
                        <td className="p-3 text-right font-mono tabular-nums font-semibold">
                          {fmtAmt(row.actual_minor, variance.budget.currency)}
                        </td>
                        <td className="p-3 text-right font-mono tabular-nums">
                          {fmtAmt(row.variance_minor, variance.budget.currency)}
                        </td>
                        <td className="p-3 text-right font-mono tabular-nums">
                          {fmtBpsPct(row.variance_bps)}
                        </td>
                        <td className="p-3">
                          <span
                            className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${flagBadgeClass(
                              row.variance_flag
                            )}`}
                          >
                            {row.variance_flag}
                          </span>
                        </td>
                        <td className="p-3 text-right font-mono tabular-nums">
                          {fmtAmt(row.year_end_forecast_minor, variance.budget.currency)}
                        </td>
                        <td className="p-3 max-w-[220px]">
                          <p className="text-[11px] text-slate-700 truncate">
                            {row.line.management_commentary || '—'}
                          </p>
                          {!isReadOnlyRole && (
                            <Allow need="ledger.post"><button
                              type="button"
                              onClick={() => {
                                setCmtLineId(row.line.id);
                                setCmtText(row.line.management_commentary || '');
                                setCmtRootCause(row.line.variance_root_cause || '');
                                setCmtAction(row.line.corrective_action || '');
                                setCmtActualDriver(String(row.line.actual_driver_qty));
                              }}
                              className="text-[11px] text-[#2EAB48] font-semibold hover:underline"
                            >
                              Edit Note / Driver
                            </button></Allow>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {!isReadOnlyRole && (
                <Allow need="ledger.post"><form
                  onSubmit={handleSaveCommentary}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900">
                      Management Commentary &amp; Forecast Override{' '}
                      {cmtLineId ? `(Line ${cmtLineId})` : '(Budget Header)'}
                    </h4>
                    {cmtLineId && (
                      <button
                        type="button"
                        onClick={() => setCmtLineId('')}
                        className="text-slate-500 hover:underline"
                      >
                        Switch to Header
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      value={cmtText}
                      onChange={(e) => setCmtText(e.target.value)}
                      placeholder="Management commentary..."
                      className="px-3 py-2 rounded-lg border border-slate-200"
                    />
                    <input
                      value={cmtRootCause}
                      onChange={(e) => setCmtRootCause(e.target.value)}
                      placeholder="Variance root cause..."
                      className="px-3 py-2 rounded-lg border border-slate-200"
                    />
                    <input
                      value={cmtAction}
                      onChange={(e) => setCmtAction(e.target.value)}
                      placeholder="Corrective action..."
                      className="px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="number"
                      value={cmtForecastKes}
                      onChange={(e) => setCmtForecastKes(e.target.value)}
                      placeholder="Forecast override (KES)"
                      className="w-48 px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                    {cmtLineId && (
                      <input
                        type="number"
                        value={cmtActualDriver}
                        onChange={(e) => setCmtActualDriver(e.target.value)}
                        placeholder="Actual activity driver qty"
                        className="w-48 px-3 py-2 rounded-lg border border-slate-200 font-mono"
                      />
                    )}
                    <button
                      type="submit"
                      disabled={savingCmt}
                      className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                    >
                      {savingCmt ? 'Saving...' : 'Save Commentary'}
                    </button>
                  </div>
                </form></Allow>
              )}
            </div>
          )}

          {showPostModal && (
            <div className="fixed inset-0 z-50 w-full h-full flex flex-col overflow-y-auto bg-[#F8F8F8] dark:bg-black p-4 sm:p-8">
              <Allow need="ledger.post"><form
                onSubmit={handlePostBudgetJournal}
                className="w-full max-w-2xl mx-auto my-auto rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] p-5 sm:p-6 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm text-slate-900">
                    Post Balanced Budget / Capex Journal
                  </h4>
                  <button
                    type="button"
                    onClick={() => setShowPostModal(false)}
                    className="text-slate-500"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 mb-1">Entry Date</label>
                    <input
                      type="date"
                      value={postDate}
                      onChange={(e) => setPostDate(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Event Type</label>
                    <MazeSelect
                      value={postSource}
                      onChange={(e) =>
                        setPostSource(
                          e.target.value as 'EXPENSE' | 'FIXED_ASSET_ACQ' | 'ACCRUAL' | 'MANUAL'
                        )
                      }
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="EXPENSE">Budgeted Expense</option>
                      <option value="FIXED_ASSET_ACQ">Capex Acquisition</option>
                      <option value="ACCRUAL">Accrual</option>
                      <option value="MANUAL">Manual</option>
                    </MazeSelect>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 mb-1">Debit Account</label>
                    <input
                      value={postDebit}
                      onChange={(e) => setPostDebit(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Credit Account</label>
                    <input
                      value={postCredit}
                      onChange={(e) => setPostCredit(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Amount (KES) *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={postAmtKes}
                    onChange={(e) => setPostAmtKes(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Memo</label>
                  <input
                    value={postMemo}
                    onChange={(e) => setPostMemo(e.target.value)}
                    placeholder="e.g. Monthly marketing campaign spend"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="submit"
                    disabled={postingJournal}
                    className="px-4 py-2 rounded-lg bg-[#2EAB48] text-white font-semibold"
                  >
                    {postingJournal ? 'Posting...' : 'Post Balanced Journal'}
                  </button>
                </div>
              </form></Allow>
            </div>
          )}
        </div>
      )}

      {/* =========================== TAB 2: CAPITAL COMPARISON & APPRAISAL =========================== */}
      {tab === 'capital' && (
        <div className="space-y-5">
          {/* WACC & CAPM Helper */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-[#2EAB48]" />
                <h4 className="text-sm font-bold text-slate-900">
                  CAPM &amp; WACC Hurdle Rate Calculator
                </h4>
              </div>
              <div className="text-xs font-mono">
                Ke: <strong>{fmtBpsPct(capmResult.costOfEquityBps)}</strong> · After-tax Kd:{' '}
                <strong>{fmtBpsPct(waccResult.afterTaxCostOfDebtBps)}</strong> · WACC:{' '}
                <strong className="text-[#2EAB48]">{fmtBpsPct(waccResult.waccBps)}</strong>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">Risk-Free (%)</label>
                <input
                  type="number"
                  step="0.01"
                  value={rfPct}
                  onChange={(e) => setRfPct(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Beta</label>
                <input
                  type="number"
                  step="0.05"
                  value={betaVal}
                  onChange={(e) => setBetaVal(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Market ERP (%)</label>
                <input
                  type="number"
                  step="0.01"
                  value={erpPct}
                  onChange={(e) => setErpPct(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Equity Value</label>
                <input
                  type="number"
                  value={eqValKes}
                  onChange={(e) => setEqValKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Debt Value</label>
                <input
                  type="number"
                  value={debtValKes}
                  onChange={(e) => setDebtValKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Pre-tax Kd (%)</label>
                <input
                  type="number"
                  step="0.01"
                  value={kdPrePct}
                  onChange={(e) => setKdPrePct(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Tax Shield (%)</label>
                <input
                  type="number"
                  step="0.01"
                  value={taxPct}
                  onChange={(e) => setTaxPct(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                />
              </div>
            </div>
            {!isReadOnlyRole && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Allow need="ledger.post"><button
                  type="button"
                  onClick={() => setPDiscountPct((waccResult.waccBps / 100).toFixed(2))}
                  className="text-xs font-semibold text-[#2EAB48] hover:underline"
                >
                  Apply Computed WACC ({fmtBpsPct(waccResult.waccBps)}) to New Project Form
                </button></Allow>
                <Allow need="ledger.post"><button
                  type="button"
                  onClick={() => setShowProjForm((v) => !v)}
                  className="px-3 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> New Capital Project
                </button></Allow>
              </div>
            )}
          </div>

          {showProjForm && (
            <Allow need="ledger.post"><form
              onSubmit={handleSaveProject}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 text-xs"
            >
              <h4 className="font-bold text-sm text-slate-900">Add Capital Investment Project</h4>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <input
                  required
                  value={pCode}
                  onChange={(e) => setPCode(e.target.value)}
                  placeholder="Code (e.g. CAP-02)"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="Project Name (e.g. Cold-Chain Van)"
                  className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-200"
                />
                <input
                  type="number"
                  value={pOutlayKes}
                  onChange={(e) => setPOutlayKes(e.target.value)}
                  placeholder="Initial Outlay (KES)"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <input
                  value={pFlowsCsv}
                  onChange={(e) => setPFlowsCsv(e.target.value)}
                  placeholder="Period 1..N CFs (comma separated)"
                  className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  value={pSalvageKes}
                  onChange={(e) => setPSalvageKes(e.target.value)}
                  placeholder="Salvage Value"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  value={pDiscountPct}
                  onChange={(e) => setPDiscountPct(e.target.value)}
                  placeholder="Discount %"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.01"
                    value={pFinancePct}
                    onChange={(e) => setPFinancePct(e.target.value)}
                    placeholder="Fin %"
                    className="px-2 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={pReinvestPct}
                    onChange={(e) => setPReinvestPct(e.target.value)}
                    placeholder="Reinv %"
                    className="px-2 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <input
                value={pCommentary}
                onChange={(e) => setPCommentary(e.target.value)}
                placeholder="Investment thesis & strategic rationale..."
                className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowProjForm(false)}
                  className="px-3 py-2 rounded-lg border border-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProj}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  {savingProj ? 'Saving...' : 'Save Project'}
                </button>
              </div>
            </form></Allow>
          )}

          {/* Investment Comparison Matrix */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-slate-700" />
                <h4 className="text-sm font-bold text-slate-900">
                  Side-by-Side Investment Comparison Screen
                </h4>
              </div>
              {comparison?.crossoverRateBps !== null && comparison?.crossoverRateBps !== undefined && (
                <span className="text-xs font-mono text-slate-600">
                  Fisher Crossover Rate (Top 2): <strong>{fmtBpsPct(comparison.crossoverRateBps)}</strong>
                </span>
              )}
            </div>

            {projects.length === 0 ? (
              <p className="text-xs text-slate-500">
                Create two or more capital projects above to compare NPV, IRR, MIRR, Payback, PI, and EAA.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2 text-xs">
                  {projects.map((p) => {
                    const checked = selectedCompareIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setSelectedCompareIds((prev) =>
                            checked ? prev.filter((x) => x !== p.id) : [...prev, p.id]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg border font-medium ${
                          checked
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {p.code} · {p.name}
                      </button>
                    );
                  })}
                </div>

                {comparison && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="p-2.5">Project</th>
                          <th className="p-2.5 text-right">Outlay</th>
                          <th className="p-2.5 text-right">Rate</th>
                          <th className="p-2.5 text-right">NPV</th>
                          <th className="p-2.5 text-right">IRR</th>
                          <th className="p-2.5 text-right">MIRR</th>
                          <th className="p-2.5 text-right">Payback</th>
                          <th className="p-2.5 text-right">Disc. Payback</th>
                          <th className="p-2.5 text-right">PI</th>
                          <th className="p-2.5 text-right">EAA</th>
                          <th className="p-2.5">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {comparison.projects.map((pr) => {
                          const rawRow = projects.find((x) => x.id === pr.id);
                          const isTop = comparison.recommendedProjectId === pr.id;
                          return (
                            <tr key={pr.id} className={isTop ? 'bg-emerald-50/40' : ''}>
                              <td className="p-2.5">
                                <button
                                  type="button"
                                  onClick={() => setActiveProjectId(pr.id)}
                                  className="font-semibold text-slate-900 hover:underline text-left"
                                >
                                  {pr.code} · {pr.name}
                                </button>
                                {isTop && (
                                  <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                                    Top EAA
                                  </span>
                                )}
                              </td>
                              <td className="p-2.5 text-right font-mono">
                                {fmtAmt(Math.abs(pr.cashFlowSeriesMinor[0] || 0), pr.currency)}
                              </td>
                              <td className="p-2.5 text-right font-mono">
                                {fmtBpsPct(pr.discountRateBps)}
                              </td>
                              <td
                                className={`p-2.5 text-right font-mono font-bold ${
                                  pr.npvMinor >= 0 ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                {fmtAmt(pr.npvMinor, pr.currency)}
                              </td>
                              <td className="p-2.5 text-right font-mono">
                                {fmtBpsPct(pr.irr.irrBps)}
                              </td>
                              <td className="p-2.5 text-right font-mono">
                                {fmtBpsPct(pr.mirr.mirrBps)}
                              </td>
                              <td className="p-2.5 text-right font-mono">
                                {pr.paybackPeriods !== null ? `${pr.paybackPeriods}y` : '—'}
                              </td>
                              <td className="p-2.5 text-right font-mono">
                                {pr.discountedPaybackPeriods !== null
                                  ? `${pr.discountedPaybackPeriods}y`
                                  : '—'}
                              </td>
                              <td className="p-2.5 text-right font-mono">
                                {pr.profitabilityIndex !== null
                                  ? `${pr.profitabilityIndex.toFixed(2)}x`
                                  : '—'}
                              </td>
                              <td className="p-2.5 text-right font-mono">
                                {pr.equivalentAnnualAnnuityMinor !== null
                                  ? fmtAmt(pr.equivalentAnnualAnnuityMinor, pr.currency)
                                  : '—'}
                              </td>
                              <td className="p-2.5">
                                {!isReadOnlyRole && rawRow && rawRow.status !== 'APPROVED' && (
                                  <Allow need="ledger.post"><button
                                    type="button"
                                    onClick={() => void handleApproveProject(rawRow, true)}
                                    className="px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold"
                                  >
                                    Approve &amp; Post
                                  </button></Allow>
                                )}
                                {rawRow?.status === 'APPROVED' && (
                                  <span className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
                                    <CheckCircle2 className="w-3 h-3" /> Approved
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Sensitivity & Scenario Analysis for Active Project */}
          {activeProjectEval && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-slate-700" />
                  <h4 className="text-sm font-bold text-slate-900">
                    Sensitivity Analysis (Tornado &amp; Switching Value) — {activeProjectEval.appraisal.code}
                  </h4>
                </div>
                <div className="w-full min-w-0 overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-1.5">Variable</th>
                      <th className="py-1.5 text-right">-20% NPV</th>
                      <th className="py-1.5 text-right">+20% NPV</th>
                      <th className="py-1.5 text-right">Breakeven Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeProjectEval.sensitivity.tornado.map((row) => {
                      const lowPt = row.points[0];
                      const highPt = row.points[row.points.length - 1];
                      return (
                        <tr key={row.variable}>
                          <td className="py-2 font-medium text-slate-800">{row.label}</td>
                          <td className="py-2 text-right font-mono">
                            {lowPt ? fmtAmt(lowPt.npvMinor, activeProjectEval.appraisal.currency) : '—'}
                          </td>
                          <td className="py-2 text-right font-mono">
                            {highPt ? fmtAmt(highPt.npvMinor, activeProjectEval.appraisal.currency) : '—'}
                          </td>
                          <td className="py-2 text-right font-mono">
                            {fmtBpsPct(row.switchingDeltaBps)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <h4 className="text-sm font-bold text-slate-900">
                  Scenario Analysis — Expected NPV &amp; Dispersion
                </h4>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-slate-500">Expected NPV</p>
                    <p className="font-mono font-bold text-slate-900 mt-1">
                      {fmtAmt(
                        activeProjectEval.scenarios.expectedNpvMinor,
                        activeProjectEval.appraisal.currency
                      )}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-slate-500">Std Dev (σ)</p>
                    <p className="font-mono font-bold text-slate-900 mt-1">
                      {fmtAmt(
                        activeProjectEval.scenarios.stdDevNpvMinor,
                        activeProjectEval.appraisal.currency
                      )}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-slate-500">Coeff. of Var.</p>
                    <p className="font-mono font-bold text-slate-900 mt-1">
                      {activeProjectEval.scenarios.coefficientOfVariation ?? '—'}
                    </p>
                  </div>
                </div>
                <div className="w-full min-w-0 overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-1.5">Scenario</th>
                      <th className="py-1.5 text-right">Prob</th>
                      <th className="py-1.5 text-right">NPV</th>
                      <th className="py-1.5 text-right">IRR</th>
                      <th className="py-1.5 text-right">PI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeProjectEval.scenarios.items.map((sc) => (
                      <tr key={sc.name}>
                        <td className="py-2 font-medium text-slate-800">{sc.name}</td>
                        <td className="py-2 text-right font-mono">{fmtBpsPct(sc.probabilityBps)}</td>
                        <td className="py-2 text-right font-mono">
                          {fmtAmt(sc.npvMinor, activeProjectEval.appraisal.currency)}
                        </td>
                        <td className="py-2 text-right font-mono">{fmtBpsPct(sc.irrBps)}</td>
                        <td className="py-2 text-right font-mono">
                          {sc.profitabilityIndex !== null ? `${sc.profitabilityIndex.toFixed(2)}x` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =========================== TAB 3: EFFECTIVE-DATED RULES =========================== */}
      {tab === 'rules' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3">Rule Code</th>
                  <th className="p-3">Effective From</th>
                  <th className="p-3 text-right">BPS</th>
                  <th className="p-3 text-right">Minor</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td className="p-3 font-mono font-semibold text-slate-900">{r.rule_code}</td>
                    <td className="p-3 font-mono">{r.effective_from}</td>
                    <td className="p-3 text-right font-mono">{r.rule_value_bps ?? '—'}</td>
                    <td className="p-3 text-right font-mono">{r.rule_value_minor ?? '—'}</td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                          r.verification_status === 'VERIFIED'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {r.verification_status}
                      </span>
                    </td>
                    <td className="p-3 text-slate-600">{r.description || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!isReadOnlyRole && (
            <Allow need="ledger.post"><form
              onSubmit={handleSaveRule}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold text-slate-900">Update / Verify Effective-Dated Rule</h4>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <MazeSelect
                  value={ruleCodeEdit}
                  onChange={(e) => setRuleCodeEdit(e.target.value)}
                  className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                >
                  <option value="CORPORATE_TAX_SHIELD_RATE_BPS">CORPORATE_TAX_SHIELD_RATE_BPS</option>
                  <option value="RISK_FREE_RATE_BPS">RISK_FREE_RATE_BPS</option>
                  <option value="EQUITY_MARKET_RISK_PREMIUM_BPS">EQUITY_MARKET_RISK_PREMIUM_BPS</option>
                  <option value="DEFAULT_WACC_HURDLE_BPS">DEFAULT_WACC_HURDLE_BPS</option>
                  <option value="BUDGET_VARIANCE_ALERT_THRESHOLD_BPS">
                    BUDGET_VARIANCE_ALERT_THRESHOLD_BPS
                  </option>
                  <option value="CAPEX_APPROVAL_THRESHOLD_MINOR">CAPEX_APPROVAL_THRESHOLD_MINOR</option>
                </MazeSelect>
                <input
                  type="date"
                  value={ruleEffectiveFrom}
                  onChange={(e) => setRuleEffectiveFrom(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  value={ruleBpsEdit}
                  onChange={(e) => setRuleBpsEdit(e.target.value)}
                  placeholder="Value BPS"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <MazeSelect
                  value={ruleStatusEdit}
                  onChange={(e) => setRuleStatusEdit(e.target.value as VerificationStatus)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
              </div>
              <div className="flex items-center justify-between">
                <input
                  type="number"
                  value={ruleMinorEdit}
                  onChange={(e) => setRuleMinorEdit(e.target.value)}
                  placeholder="Value Minor (if threshold)"
                  className="w-56 px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <button
                  type="submit"
                  disabled={savingRule}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  {savingRule ? 'Saving...' : 'Save Rule'}
                </button>
              </div>
            </form></Allow>
          )}
        </div>
      )}
    </div>
  );
};
