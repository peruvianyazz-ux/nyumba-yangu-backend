import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Layers,
  RefreshCw,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import {
  reportingApi,
  type JournalFullDetailResponse,
  type ReportingBranchMeta,
  type ReportingDrilldownRow,
  type ReportingEntityMeta,
} from '../../lib/reportingApi.ts';
import {
  exportReportingPackageExcel,
  exportReportingPackagePdf,
} from '../../lib/reportingExports.ts';
import { periodYmFromDate } from '../../shared/erpAccounting.ts';
import {
  minorToMajorNumber,
  type CashFlowMethod,
  type ComparativeStatementLine,
  type CompareMode,
  type EntityAccountingPolicyRecord,
  type FinancialRatioItem,
  type NotePackItem,
  type RatioCategory,
  type ReportingFramework,
  type ReportingPackageResult,
  type ReportingPolicyRuleRecord,
  type VerificationStatus,
} from '../../shared/reporting/statementsAndRatios.ts';

interface ReportingPolicyRatiosConsoleProps {
  sessionToken: string;
  shopName: string;
  periodYm: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type ReportingSubTab = 'statements' | 'cash_flow' | 'notes' | 'ratios' | 'policy';

const FRAMEWORK_LABELS: Record<ReportingFramework, string> = {
  IFRS_SME: 'IFRS for SMEs',
  FULL_IFRS: 'Full IFRS',
  MANAGEMENT: 'Simple Management Reporting',
};

const RATIO_CATEGORY_LABELS: Record<'ALL' | RatioCategory, string> = {
  ALL: 'All Ratios',
  LIQUIDITY: 'Liquidity',
  PROFITABILITY: 'Profitability',
  EFFICIENCY: 'Efficiency',
  SOLVENCY: 'Solvency & Leverage',
  WORKING_CAPITAL: 'Working Capital & CCC',
};

function fmtAmt(minor: number, currency: string): string {
  const major = minorToMajorNumber(minor);
  return `${currency} ${major.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtVarBps(bps: number | null): string {
  if (bps === null) return '—';
  const pct = bps / 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function fmtRatioValue(r: FinancialRatioItem, val: number | null, currency: string): string {
  if (val === null) return 'N/A';
  if (r.unit === 'pct') return `${val.toFixed(2)}%`;
  if (r.unit === 'days') return `${val.toFixed(1)} d`;
  if (r.unit === 'minor') {
    return `${currency} ${val.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `${val.toFixed(2)}x`;
}

export const ReportingPolicyRatiosConsole: React.FC<ReportingPolicyRatiosConsoleProps> = ({
  sessionToken,
  shopName,
  periodYm,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const defaultYm = periodYm || periodYmFromDate();
  const [fromPeriodYm, setFromPeriodYm] = useState(defaultYm);
  const [toPeriodYm, setToPeriodYm] = useState(defaultYm);
  const [compareMode, setCompareMode] = useState<CompareMode>('PRIOR_PERIOD');
  const [legalEntityId, setLegalEntityId] = useState<string>('');
  const [branchId, setBranchId] = useState<string>('');
  const [frameworkOverride, setFrameworkOverride] = useState<ReportingFramework | ''>('');
  const [ifrs18Mode, setIfrs18Mode] = useState<'AUTO' | 'PREVIEW_ON' | 'STANDARD_OFF'>('AUTO');
  const [periodDaysInput, setPeriodDaysInput] = useState<string>('');
  const [cfDisplayMode, setCfDisplayMode] = useState<'BOTH' | CashFlowMethod>('BOTH');
  const [subTab, setSubTab] = useState<ReportingSubTab>('statements');
  const [ratioCat, setRatioCat] = useState<'ALL' | RatioCategory>('ALL');

  const [entities, setEntities] = useState<ReportingEntityMeta[]>([]);
  const [branches, setBranches] = useState<ReportingBranchMeta[]>([]);
  const [policies, setPolicies] = useState<EntityAccountingPolicyRecord[]>([]);
  const [rules, setRules] = useState<ReportingPolicyRuleRecord[]>([]);
  const [report, setReport] = useState<ReportingPackageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Policy edit state
  const [polEntityId, setPolEntityId] = useState('');
  const [polFramework, setPolFramework] = useState<ReportingFramework>('IFRS_SME');
  const [polIfrs18Preview, setPolIfrs18Preview] = useState(false);
  const [polIfrs18Date, setPolIfrs18Date] = useState('2027-01-01');
  const [polFiscalMonth, setPolFiscalMonth] = useState(1);
  const [polCurrency, setPolCurrency] = useState('KES');
  const [polCfMethod, setPolCfMethod] = useState<CashFlowMethod>('INDIRECT');
  const [polEffectiveFrom, setPolEffectiveFrom] = useState('2024-01-01');
  const [polVerification, setPolVerification] = useState<VerificationStatus>('NEEDS_VERIFICATION');
  const [polNotes, setPolNotes] = useState('');
  const [polSaving, setPolSaving] = useState(false);

  // Rule edit state
  const [ruleCode, setRuleCode] = useState('DAY_COUNT_BASIS');
  const [ruleText, setRuleText] = useState('ACTUAL_365');
  const [ruleInt, setRuleInt] = useState('365');
  const [ruleBps, setRuleBps] = useState('');
  const [ruleEffFrom, setRuleEffFrom] = useState('2024-01-01');
  const [ruleVerif, setRuleVerif] = useState<VerificationStatus>('NEEDS_VERIFICATION');
  const [ruleDesc, setRuleDesc] = useState('');
  const [ruleSaving, setRuleSaving] = useState(false);

  // Note disclosure editor
  const [editingNote, setEditingNote] = useState<NotePackItem | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteNarrative, setNoteNarrative] = useState('');
  const [noteVerif, setNoteVerif] = useState<VerificationStatus>('NEEDS_VERIFICATION');
  const [noteSaving, setNoteSaving] = useState(false);

  // Drilldown modal
  const [drillCtx, setDrillCtx] = useState<{
    title: string;
    accountCodes: string[];
    cumulative: boolean;
  } | null>(null);
  const [drillRows, setDrillRows] = useState<ReportingDrilldownRow[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);
  const [selectedJournal, setSelectedJournal] = useState<JournalFullDetailResponse | null>(null);
  const [journalLoading, setJournalLoading] = useState(false);

  useEffect(() => {
    if (periodYm && /^\d{4}-\d{2}$/.test(periodYm)) {
      setFromPeriodYm(periodYm);
      setToPeriodYm(periodYm);
    }
  }, [periodYm]);

  const loadStatements = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const daysVal = Number(periodDaysInput);
      const res = await reportingApi.getStatements(
        {
          from_period_ym: fromPeriodYm,
          to_period_ym: toPeriodYm,
          compare_mode: compareMode,
          legal_entity_id: legalEntityId || null,
          branch_id: branchId || null,
          framework_override: frameworkOverride || null,
          ifrs18_preview:
            ifrs18Mode === 'PREVIEW_ON'
              ? true
              : ifrs18Mode === 'STANDARD_OFF'
              ? false
              : null,
          period_days: Number.isFinite(daysVal) && daysVal > 0 ? Math.trunc(daysVal) : null,
        },
        sessionToken
      );
      setEntities(res.entities || []);
      setBranches(res.branches || []);
      setPolicies(res.policies || []);
      setRules(res.rules || []);
      setReport(res.report);

      if (!legalEntityId && res.report.legal_entity_id) {
        setLegalEntityId(res.report.legal_entity_id);
      }
      if (!polEntityId && res.report.legal_entity_id) {
        setPolEntityId(res.report.legal_entity_id);
      }
      const ap = res.report.active_policy;
      setPolFramework(ap.reporting_framework);
      setPolIfrs18Preview(ap.ifrs18_preview_enabled);
      setPolIfrs18Date(ap.ifrs18_effective_from);
      setPolFiscalMonth(ap.fiscal_year_start_month);
      setPolCurrency(ap.presentation_currency);
      setPolCfMethod(ap.cash_flow_default_method);
      setPolEffectiveFrom(ap.effective_from);
      setPolVerification(ap.verification_status);
      setPolNotes(ap.notes || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reporting statements.');
    } finally {
      setLoading(false);
    }
  }, [
    branchId,
    compareMode,
    frameworkOverride,
    fromPeriodYm,
    ifrs18Mode,
    legalEntityId,
    periodDaysInput,
    polEntityId,
    sessionToken,
    toPeriodYm,
  ]);

  useEffect(() => {
    void loadStatements();
  }, [loadStatements]);

  const filteredBranches = useMemo(() => {
    if (!legalEntityId) return branches;
    return branches.filter((b) => b.legal_entity_id === legalEntityId);
  }, [branches, legalEntityId]);

  const openDrilldown = async (
    title: string,
    accountCodes: string[],
    cumulative: boolean
  ) => {
    const cleanCodes = accountCodes.filter(Boolean);
    if (cleanCodes.length === 0) {
      onNotify('No underlying ledger account codes linked to this subtotal.', 'err');
      return;
    }
    setDrillCtx({ title, accountCodes: cleanCodes, cumulative });
    setSelectedJournal(null);
    setDrillLoading(true);
    try {
      const res = await reportingApi.getDrilldown(
        {
          account_codes: cleanCodes,
          from_period_ym: fromPeriodYm,
          to_period_ym: toPeriodYm,
          cumulative,
          legal_entity_id: legalEntityId || null,
          branch_id: branchId || null,
          limit: 60,
        },
        sessionToken
      );
      setDrillRows(res.rows || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load drill-down lines.', 'err');
      setDrillRows([]);
    } finally {
      setDrillLoading(false);
    }
  };

  const openJournalDetail = async (journalId: string) => {
    setJournalLoading(true);
    try {
      const res = await reportingApi.getJournalDetail(journalId, sessionToken);
      setSelectedJournal(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to fetch journal detail.', 'err');
    } finally {
      setJournalLoading(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEntity = polEntityId || legalEntityId || entities[0]?.id;
    if (!targetEntity) {
      onNotify('Select a legal entity first.', 'err');
      return;
    }
    setPolSaving(true);
    try {
      await reportingApi.savePolicy(
        {
          legal_entity_id: targetEntity,
          reporting_framework: polFramework,
          ifrs18_preview_enabled: polIfrs18Preview,
          ifrs18_effective_from: polIfrs18Date,
          fiscal_year_start_month: polFiscalMonth,
          presentation_currency: polCurrency,
          cash_flow_default_method: polCfMethod,
          include_comparatives: true,
          effective_from: polEffectiveFrom,
          verification_status: polVerification,
          notes: polNotes || null,
        },
        sessionToken
      );
      onNotify('Entity accounting policy saved.', 'ok');
      await loadStatements();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save accounting policy.', 'err');
    } finally {
      setPolSaving(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuleSaving(true);
    try {
      await reportingApi.saveRule(
        {
          legal_entity_id: legalEntityId || null,
          rule_code: ruleCode,
          rule_value_text: ruleText || null,
          rule_value_int: ruleInt ? Math.trunc(Number(ruleInt)) : null,
          rule_value_bps: ruleBps ? Math.trunc(Number(ruleBps)) : null,
          effective_from: ruleEffFrom,
          verification_status: ruleVerif,
          description: ruleDesc || null,
        },
        sessionToken
      );
      onNotify(`Effective-dated rule ${ruleCode} saved.`, 'ok');
      await loadStatements();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rule.', 'err');
    } finally {
      setRuleSaving(false);
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNote || !report) return;
    setNoteSaving(true);
    try {
      await reportingApi.saveNoteDisclosure(
        {
          legal_entity_id: report.legal_entity_id,
          period_ym: report.to_period_ym,
          note_code: editingNote.note_code,
          title: noteTitle,
          framework: report.profit_and_loss.framework,
          narrative: noteNarrative,
          verification_status: noteVerif,
        },
        sessionToken
      );
      onNotify(`Saved ${editingNote.note_code} disclosure.`, 'ok');
      setEditingNote(null);
      await loadStatements();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save note disclosure.', 'err');
    } finally {
      setNoteSaving(false);
    }
  };

  const visibleRatios = useMemo(() => {
    if (!report) return [];
    if (ratioCat === 'ALL') return report.ratios;
    return report.ratios.filter((r) => r.category === ratioCat);
  }, [ratioCat, report]);

  const currency = report?.presentation_currency || 'KES';

  const renderStatementRows = (
    lines: readonly ComparativeStatementLine[],
    cumulativeDrill: boolean
  ) => (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500 text-left">
            <th className="py-2 pr-3 font-semibold">Line Item</th>
            <th className="py-2 px-2 font-semibold text-right">Current</th>
            <th className="py-2 px-2 font-semibold text-right">Comparative</th>
            <th className="py-2 px-2 font-semibold text-right">Variance</th>
            <th className="py-2 pl-2 font-semibold text-right">Var %</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map((l) => {
            const isEmph = Boolean(l.is_subtotal || l.is_total);
            const canDrill = l.account_codes.length > 0;
            return (
              <tr
                key={l.line_key}
                className={`${
                  l.is_total
                    ? 'bg-slate-900 text-white font-bold'
                    : l.is_subtotal
                    ? 'bg-slate-50 text-slate-900 font-semibold'
                    : 'text-slate-700 hover:bg-slate-50/80'
                }`}
              >
                <td className="py-2 pr-3">
                  <div
                    className="flex items-center gap-2"
                    style={{ paddingLeft: `${(l.indent || 0) * 12}px` }}
                  >
                    <span>{l.label}</span>
                    {l.note_ref && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 font-mono">
                        {l.note_ref}
                      </span>
                    )}
                  </div>
                </td>
                <td className={`py-2 px-2 text-right font-mono ${isEmph ? 'font-bold' : ''}`}>
                  {canDrill ? (
                    <button
                      type="button"
                      onClick={() => void openDrilldown(l.label, l.account_codes, cumulativeDrill)}
                      className={`underline decoration-dotted underline-offset-2 ${
                        l.is_total ? 'text-white hover:text-emerald-300' : 'text-slate-900 hover:text-emerald-700'
                      }`}
                      title={`Drill down to journals (${l.account_codes.join(', ')})`}
                    >
                      {fmtAmt(l.current_minor, currency)}
                    </button>
                  ) : (
                    fmtAmt(l.current_minor, currency)
                  )}
                </td>
                <td className="py-2 px-2 text-right font-mono opacity-85">
                  {fmtAmt(l.comparative_minor, currency)}
                </td>
                <td className="py-2 px-2 text-right font-mono">
                  {fmtAmt(l.variance_minor, currency)}
                </td>
                <td className="py-2 pl-2 text-right font-mono">
                  {fmtVarBps(l.variance_bps)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Filter & Control Toolbar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                Accounting Policies, Comparative Statements &amp; Ratio Library
              </h3>
              {report?.profit_and_loss.is_ifrs18_active && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                  IFRS 18 Presentation Active
                </span>
              )}
              {report && report.active_policy.verification_status === 'NEEDS_VERIFICATION' && (
                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[11px] font-semibold inline-flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  Policy NEEDS_VERIFICATION
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {report
                ? `${report.legal_entity_name} · ${FRAMEWORK_LABELS[report.profit_and_loss.framework]} · ${report.profit_and_loss.ifrs18_activation_reason}`
                : 'Configure reporting framework per legal entity, preview IFRS 18 categories (effective 2027-01-01), drill down to journals, and export statements.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadStatements()}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={!report}
              onClick={() => report && exportReportingPackagePdf({ shopName, report })}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5 text-rose-600" />
              Export PDF
            </button>
            <button
              type="button"
              disabled={!report}
              onClick={() => report && exportReportingPackageExcel({ shopName, report })}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              Export Excel
            </button>
          </div>
        </div>

        {/* Entity, Branch, Configurable Period, Comparative & IFRS 18 Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <label className="text-[11px] font-medium text-slate-600 flex flex-col gap-1">
            <span>Legal Entity</span>
            <MazeSelect
              value={legalEntityId}
              onChange={(e) => {
                setLegalEntityId(e.target.value);
                setPolEntityId(e.target.value);
                setBranchId('');
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
            >
              {entities.map((ent) => (
                <option key={ent.id} value={ent.id}>
                  {ent.legal_name}
                </option>
              ))}
            </MazeSelect>
          </label>

          <label className="text-[11px] font-medium text-slate-600 flex flex-col gap-1">
            <span>Branch Filter</span>
            <MazeSelect
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
            >
              <option value="">All Branches</option>
              {filteredBranches.map((br) => (
                <option key={br.id} value={br.id}>
                  {br.name} ({br.code})
                </option>
              ))}
            </MazeSelect>
          </label>

          <label className="text-[11px] font-medium text-slate-600 flex flex-col gap-1">
            <span>From Period</span>
            <input
              type="month"
              value={fromPeriodYm}
              onChange={(e) => setFromPeriodYm(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono"
            />
          </label>

          <label className="text-[11px] font-medium text-slate-600 flex flex-col gap-1">
            <span>To Period</span>
            <input
              type="month"
              value={toPeriodYm}
              onChange={(e) => setToPeriodYm(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono"
            />
          </label>

          <label className="text-[11px] font-medium text-slate-600 flex flex-col gap-1">
            <span>Comparative Basis</span>
            <MazeSelect
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value as CompareMode)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
            >
              <option value="PRIOR_PERIOD">Prior Period</option>
              <option value="PRIOR_YEAR">Prior Year Same Span</option>
            </MazeSelect>
          </label>

          <label className="text-[11px] font-medium text-slate-600 flex flex-col gap-1">
            <span>IFRS 18 Presentation</span>
            <MazeSelect
              value={ifrs18Mode}
              onChange={(e) =>
                setIfrs18Mode(e.target.value as 'AUTO' | 'PREVIEW_ON' | 'STANDARD_OFF')
              }
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
            >
              <option value="AUTO">Policy Auto (2027-01-01+)</option>
              <option value="PREVIEW_ON">Force IFRS 18 Preview</option>
              <option value="STANDARD_OFF">Standard Pre-2027 Layout</option>
            </MazeSelect>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px] text-slate-500">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5">
              <span>Framework View Override:</span>
              <MazeSelect
                value={frameworkOverride}
                onChange={(e) =>
                  setFrameworkOverride(e.target.value as ReportingFramework | '')
                }
                className="px-2 py-1 rounded border border-slate-200 bg-white text-xs text-slate-800"
              >
                <option value="">Use Entity Policy</option>
                <option value="IFRS_SME">IFRS for SMEs</option>
                <option value="FULL_IFRS">Full IFRS</option>
                <option value="MANAGEMENT">Simple Management</option>
              </MazeSelect>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span>Ratio Period Days:</span>
              <input
                type="number"
                min={1}
                max={732}
                placeholder={report ? `${report.period_days}` : 'Auto'}
                value={periodDaysInput}
                onChange={(e) => setPeriodDaysInput(e.target.value)}
                className="w-20 px-2 py-1 rounded border border-slate-200 bg-white text-xs font-mono"
              />
            </label>
          </div>
          {report && (
            <span className="font-mono">
              Current: {report.from_period_ym}..{report.to_period_ym} ({report.period_days}d) vs{' '}
              {report.compare_from_period_ym}..{report.compare_to_period_ym} (
              {report.comparative_period_days}d)
            </span>
          )}
        </div>
      </section>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5">
        {(
          [
            { id: 'statements', label: 'Comparative Statements & IFRS 18', icon: Layers },
            { id: 'cash_flow', label: 'Cash Flow (Direct & Indirect)', icon: BarChart3 },
            { id: 'notes', label: 'Notes Pack Skeleton', icon: BookOpen },
            { id: 'ratios', label: 'Ratio Library', icon: Search },
            { id: 'policy', label: 'Entity Policies & Effective Rules', icon: Settings2 },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                subTab === t.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-xs text-rose-800">
          {error}
        </div>
      ) : loading && !report ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          Computing comparative statements, cash flows, notes pack, and ratio analytics...
        </div>
      ) : report ? (
        <>
          {/* 1. COMPARATIVE STATEMENTS */}
          {subTab === 'statements' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Statement of Profit &amp; Loss (
                      {report.profit_and_loss.is_ifrs18_active
                        ? 'IFRS 18 Categories: Operating, Investing & Financing'
                        : FRAMEWORK_LABELS[report.profit_and_loss.framework]}
                      )
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Click any underlined monetary figure to drill down directly to posted journal lines.
                    </p>
                  </div>
                  <div className="text-right text-xs">
                    <span className="text-slate-500">Operating Profit: </span>
                    <span className="font-bold font-mono text-slate-900">
                      {fmtAmt(
                        report.profit_and_loss.current_summary_minor.operating_profit_minor,
                        currency
                      )}
                    </span>
                  </div>
                </div>
                {renderStatementRows(report.profit_and_loss.lines, false)}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Comparative Statement of Financial Position (Balance Sheet)
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Cumulative balances through {report.to_period_ym} vs {report.compare_to_period_ym}.
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                      report.balance_sheet.current_summary_minor.balanced
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {report.balance_sheet.current_summary_minor.balanced
                      ? 'Balanced (Assets = L + E)'
                      : `Imbalance: ${fmtAmt(
                          report.balance_sheet.current_summary_minor.imbalance_minor,
                          currency
                        )}`}
                  </span>
                </div>
                {renderStatementRows(report.balance_sheet.lines, true)}
              </div>
            </div>
          )}

          {/* 2. DIRECT & INDIRECT CASH FLOW */}
          {subTab === 'cash_flow' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-xs text-slate-600">
                  Both <strong>Indirect</strong> (profit-to-cash working capital bridge) and{' '}
                  <strong>Direct</strong> (cash ledger counterpart flows) statements are reconciled to ledger cash.
                </div>
                <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                  {(['BOTH', 'INDIRECT', 'DIRECT'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setCfDisplayMode(m)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                        cfDisplayMode === m
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m === 'BOTH' ? 'Side-by-Side' : m}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className={`grid gap-4 ${
                  cfDisplayMode === 'BOTH' ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'
                }`}
              >
                {(cfDisplayMode === 'BOTH' || cfDisplayMode === 'INDIRECT') && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900">
                        Indirect Method Cash Flow
                      </h4>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded font-mono font-semibold ${
                          report.cash_flow_indirect.current_summary_minor
                            .reconciliation_diff_minor === 0
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        Tie-out diff:{' '}
                        {fmtAmt(
                          report.cash_flow_indirect.current_summary_minor
                            .reconciliation_diff_minor,
                          currency
                        )}
                      </span>
                    </div>
                    {renderStatementRows(report.cash_flow_indirect.lines, false)}
                  </div>
                )}

                {(cfDisplayMode === 'BOTH' || cfDisplayMode === 'DIRECT') && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900">
                        Direct Method Cash Flow
                      </h4>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded font-mono font-semibold ${
                          report.cash_flow_direct.current_summary_minor
                            .reconciliation_diff_minor === 0
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        Tie-out diff:{' '}
                        {fmtAmt(
                          report.cash_flow_direct.current_summary_minor
                            .reconciliation_diff_minor,
                          currency
                        )}
                      </span>
                    </div>
                    {renderStatementRows(report.cash_flow_direct.lines, false)}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. NOTES PACK SKELETON */}
          {subTab === 'notes' && (
            <div className="space-y-3">
              {report.notes_pack.map((n) => (
                <div
                  key={n.note_code}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[11px] font-mono font-semibold">
                          {n.note_code}
                        </span>
                        <h4 className="text-sm font-bold text-slate-900">{n.title}</h4>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            n.verification_status === 'VERIFIED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {n.verification_status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1.5">{n.narrative}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {n.account_codes.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void openDrilldown(
                              `${n.note_code}: ${n.title}`,
                              n.account_codes,
                              Number(n.note_code.slice(-2)) >= 4
                            )
                          }
                          className="px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Drill-Down ({n.account_codes.length})
                        </button>
                      )}
                      {!isReadOnlyRole && (
                        <Allow need="ledger.post"><button
                          type="button"
                          onClick={() => {
                            setEditingNote(n);
                            setNoteTitle(n.title);
                            setNoteNarrative(n.narrative);
                            setNoteVerif(n.verification_status);
                          }}
                          className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800"
                        >
                          Edit Note
                        </button></Allow>
                      )}
                    </div>
                  </div>

                  {n.rows.length > 0 && (
                    <div className="border-t border-slate-100 pt-2 grid grid-cols-1 md:grid-cols-2 gap-1.5 text-xs">
                      {n.rows.map((r) => (
                        <button
                          key={r.account_code}
                          type="button"
                          onClick={() =>
                            void openDrilldown(
                              `${r.account_code} ${r.label}`,
                              [r.account_code],
                              Number(n.note_code.slice(-2)) >= 4
                            )
                          }
                          className="flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-50 hover:bg-slate-100 text-left"
                        >
                          <span className="text-slate-700 truncate pr-2">
                            <span className="font-mono font-semibold">{r.account_code}</span>{' '}
                            {r.label}
                          </span>
                          <span className="font-mono font-semibold text-slate-900 shrink-0">
                            {fmtAmt(r.current_minor, currency)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* 4. RATIO LIBRARY */}
          {subTab === 'ratios' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(Object.keys(RATIO_CATEGORY_LABELS) as Array<'ALL' | RatioCategory>).map(
                    (cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setRatioCat(cat)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                          ratioCat === cat
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {RATIO_CATEGORY_LABELS[cat]}
                      </button>
                    )
                  )}
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  Day-Count Basis: {report.effective_rules.day_count_basis}d · Period:{' '}
                  {report.period_days}d
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {visibleRatios.map((r) => (
                  <div
                    key={r.key}
                    className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 flex flex-col justify-between"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                            {RATIO_CATEGORY_LABELS[r.category]}
                          </span>
                          <h4 className="text-sm font-bold text-slate-900">{r.name}</h4>
                        </div>
                        <div className="text-right">
                          <div className="text-lg font-bold font-mono text-slate-900">
                            {fmtRatioValue(r, r.current_value, currency)}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            Comp: {fmtRatioValue(r, r.comparative_value, currency)}
                            {r.variance_value !== null
                              ? ` (${r.variance_value >= 0 ? '+' : ''}${r.variance_value.toFixed(2)})`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] font-mono bg-slate-50 border border-slate-100 rounded px-2 py-1 text-slate-700">
                        Formula: {r.formula}
                      </p>
                      <p className="text-xs text-slate-600">{r.definition}</p>
                      <p className="text-[11px] text-slate-500">{r.interpretation}</p>
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                      <span className="font-mono">
                        Num: {fmtAmt(r.numerator_minor, currency)} · Den:{' '}
                        {r.unit === 'minor' ? '1.00' : fmtAmt(r.denominator_minor, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void openDrilldown(
                            `${r.name} Accounts`,
                            r.drilldown_account_codes,
                            r.category === 'LIQUIDITY' || r.category === 'SOLVENCY'
                          )
                        }
                        className="font-semibold text-emerald-700 hover:underline"
                      >
                        Drill-Down →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. ACCOUNTING POLICY & EFFECTIVE-DATED RULES */}
          {subTab === 'policy' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Allow need="ledger.post"><form
                onSubmit={handleSavePolicy}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-slate-700" />
                  <h4 className="text-sm font-bold text-slate-900">
                    Legal Entity Accounting Policy
                  </h4>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-slate-600">Legal Entity</span>
                    <MazeSelect
                      value={polEntityId}
                      onChange={(e) => setPolEntityId(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      {entities.map((ent) => (
                        <option key={ent.id} value={ent.id}>
                          {ent.legal_name}
                        </option>
                      ))}
                    </MazeSelect>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-slate-600">Reporting Framework</span>
                    <MazeSelect
                      value={polFramework}
                      onChange={(e) => setPolFramework(e.target.value as ReportingFramework)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="IFRS_SME">IFRS for SMEs</option>
                      <option value="FULL_IFRS">Full IFRS</option>
                      <option value="MANAGEMENT">Simple Management Reporting</option>
                    </MazeSelect>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-slate-600">IFRS 18 Effective Date</span>
                    <input
                      type="date"
                      value={polIfrs18Date}
                      onChange={(e) => setPolIfrs18Date(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-slate-600">Default Cash Flow Method</span>
                    <MazeSelect
                      value={polCfMethod}
                      onChange={(e) => setPolCfMethod(e.target.value as CashFlowMethod)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="INDIRECT">Indirect Method</option>
                      <option value="DIRECT">Direct Method</option>
                    </MazeSelect>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-slate-600">Fiscal Year Start Month</span>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={polFiscalMonth}
                      onChange={(e) => setPolFiscalMonth(Number(e.target.value || 1))}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-slate-600">Presentation Currency</span>
                    <input
                      type="text"
                      maxLength={6}
                      value={polCurrency}
                      onChange={(e) => setPolCurrency(e.target.value.toUpperCase())}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-slate-600">Policy Effective From</span>
                    <input
                      type="date"
                      value={polEffectiveFrom}
                      onChange={(e) => setPolEffectiveFrom(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="font-medium text-slate-600">Verification Status</span>
                    <MazeSelect
                      value={polVerification}
                      onChange={(e) => setPolVerification(e.target.value as VerificationStatus)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                      <option value="VERIFIED">VERIFIED</option>
                    </MazeSelect>
                  </label>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={polIfrs18Preview}
                    onChange={(e) => setPolIfrs18Preview(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    Enable IFRS 18 Preview (Operating, Investing, Financing categories &amp; defined
                    subtotals prior to {polIfrs18Date})
                  </span>
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-medium text-slate-600">Policy Notes</span>
                  <textarea
                    rows={2}
                    value={polNotes}
                    onChange={(e) => setPolNotes(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200"
                  />
                </label>

                {!isReadOnlyRole && (
                  <button
                    type="submit"
                    disabled={polSaving}
                    className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    {polSaving ? 'Saving Policy...' : 'Save Accounting Policy'}
                  </button>
                )}

                {policies.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-1">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Stored Effective-Dated Policies ({policies.length})
                    </p>
                    {policies.map((p) => (
                      <div
                        key={p.id}
                        className="text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-1 bg-slate-50 rounded px-2.5 py-1.5"
                      >
                        <span className="min-w-0 flex-1 break-words">
                          {p.reporting_framework} · eff {p.effective_from} · IFRS18{' '}
                          {p.ifrs18_preview_enabled ? 'Preview On' : p.ifrs18_effective_from}
                        </span>
                        <span className="font-mono text-slate-600 shrink-0 self-start sm:self-center whitespace-nowrap">
                          {p.verification_status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </form></Allow>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h4 className="text-sm font-bold text-slate-900">
                  Effective-Dated Statutory &amp; Ratio Rules
                </h4>
                <p className="text-xs text-slate-500">
                  All statutory tax rates, IFRS 18 dates, and day-count bases are stored as
                  effective-dated DB rows (marked <span className="font-mono">NEEDS_VERIFICATION</span>{' '}
                  until reviewed).
                </p>

                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {rules.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs space-y-1 overflow-hidden"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                        <span className="font-mono font-semibold text-slate-900 min-w-0 flex-1 break-all">
                          {r.rule_code}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 self-start sm:self-center whitespace-nowrap ${
                            r.verification_status === 'VERIFIED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {r.verification_status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 flex flex-wrap gap-3 font-mono">
                        <span>eff: {r.effective_from}</span>
                        {r.rule_value_text && <span>text: {r.rule_value_text}</span>}
                        {r.rule_value_int !== null && <span>int: {r.rule_value_int}</span>}
                        {r.rule_value_bps !== null && <span>bps: {r.rule_value_bps}</span>}
                      </div>
                      {r.description && <p className="text-[11px] text-slate-500 break-words">{r.description}</p>}
                    </div>
                  ))}
                </div>

                {!isReadOnlyRole && (
                  <Allow need="ledger.post"><form onSubmit={handleSaveRule} className="pt-2 border-t border-slate-100 space-y-2 text-xs">
                    <p className="font-semibold text-slate-700">Add / Update Effective-Dated Rule</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder="Rule Code"
                        value={ruleCode}
                        onChange={(e) => setRuleCode(e.target.value)}
                        className="px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                      />
                      <input
                        type="date"
                        value={ruleEffFrom}
                        onChange={(e) => setRuleEffFrom(e.target.value)}
                        className="px-2.5 py-1.5 rounded border border-slate-200 font-mono"
                      />
                      <input
                        type="text"
                        placeholder="Text Value"
                        value={ruleText}
                        onChange={(e) => setRuleText(e.target.value)}
                        className="px-2.5 py-1.5 rounded border border-slate-200"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <input
                          type="number"
                          placeholder="Int (e.g. 365)"
                          value={ruleInt}
                          onChange={(e) => setRuleInt(e.target.value)}
                          className="px-2 py-1.5 rounded border border-slate-200 font-mono"
                        />
                        <input
                          type="number"
                          placeholder="Bps (e.g. 3000)"
                          value={ruleBps}
                          onChange={(e) => setRuleBps(e.target.value)}
                          className="px-2 py-1.5 rounded border border-slate-200 font-mono"
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <MazeSelect
                        value={ruleVerif}
                        onChange={(e) => setRuleVerif(e.target.value as VerificationStatus)}
                        className="px-2.5 py-1.5 rounded border border-slate-200 bg-white"
                      >
                        <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                        <option value="VERIFIED">VERIFIED</option>
                      </MazeSelect>
                      <input
                        type="text"
                        placeholder="Description / source citation"
                        value={ruleDesc}
                        onChange={(e) => setRuleDesc(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 rounded border border-slate-200"
                      />
                      <button
                        type="submit"
                        disabled={ruleSaving}
                        className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold disabled:opacity-50"
                      >
                        {ruleSaving ? 'Saving...' : 'Save Rule'}
                      </button>
                    </div>
                  </form></Allow>
                )}
              </div>
            </div>
          )}
        </>
      ) : null}

      {/* Note Disclosure Modal */}
      {editingNote && (
        <div className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto p-4 sm:p-8">
          <Allow need="ledger.post"><form
            onSubmit={handleSaveNote}
            className="bg-white dark:bg-[#0A0A0A] rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-2xl mx-auto my-auto w-full p-5 sm:p-6 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                Edit {editingNote.note_code} Disclosure
              </h4>
              <button
                type="button"
                onClick={() => setEditingNote(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold"
              required
            />
            <textarea
              rows={5}
              value={noteNarrative}
              onChange={(e) => setNoteNarrative(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              required
            />
            <div className="flex items-center justify-between">
              <MazeSelect
                value={noteVerif}
                onChange={(e) => setNoteVerif(e.target.value as VerificationStatus)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                <option value="VERIFIED">VERIFIED</option>
              </MazeSelect>
              <button
                type="submit"
                disabled={noteSaving}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
              >
                {noteSaving ? 'Saving...' : 'Save Disclosure'}
              </button>
            </div>
          </form></Allow>
        </div>
      )}

      {/* Journal Drill-Down Modal */}
      {drillCtx && (
        <div className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col">
          <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-5xl mx-auto w-full flex-1 flex flex-col">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Journal Drill-Down: {drillCtx.title}
                </h4>
                <p className="text-[11px] font-mono text-slate-500">
                  Accounts: {drillCtx.accountCodes.join(', ')} ·{' '}
                  {drillCtx.cumulative
                    ? `Cumulative <= ${toPeriodYm}`
                    : `${fromPeriodYm}..${toPeriodYm}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrillCtx(null);
                  setSelectedJournal(null);
                }}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-4">
              {selectedJournal ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-900">
                      Balanced Journal {selectedJournal.entry.id} ({selectedJournal.entry.entry_date})
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedJournal(null)}
                      className="text-xs font-semibold text-slate-700 hover:underline"
                    >
                      ← Back to Drill-Down Lines
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    {selectedJournal.entry.source_type} · {selectedJournal.entry.memo || 'No memo'}
                  </p>
                  <div className="w-full min-w-0 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left">
                        <th className="py-1">Account</th>
                        <th className="py-1">Branch</th>
                        <th className="py-1 text-right">Debit</th>
                        <th className="py-1 text-right">Credit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedJournal.lines.map((ln) => (
                        <tr key={ln.id}>
                          <td className="py-1.5">
                            <span className="font-mono font-semibold">{ln.account_code}</span>{' '}
                            {ln.account_name || ln.line_memo || ''}
                          </td>
                          <td className="py-1.5 font-mono text-slate-500">{ln.branch_id}</td>
                          <td className="py-1.5 text-right font-mono">
                            {ln.debit_minor ? fmtAmt(ln.debit_minor, currency) : '—'}
                          </td>
                          <td className="py-1.5 text-right font-mono">
                            {ln.credit_minor ? fmtAmt(ln.credit_minor, currency) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </div>
              ) : null}

              {drillLoading || journalLoading ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Loading matching general ledger entries...
                </p>
              ) : drillRows.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No posted journal lines found for this filter.
                </p>
              ) : (
                <div className="w-full min-w-0 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-2">Date</th>
                      <th className="py-2 pr-2">Account</th>
                      <th className="py-2 pr-2">Source / Memo</th>
                      <th className="py-2 pr-2">Branch</th>
                      <th className="py-2 px-2 text-right">Debit</th>
                      <th className="py-2 pl-2 text-right">Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {drillRows.map((row) => (
                      <tr key={row.line_id} className="hover:bg-slate-50">
                        <td className="py-2 pr-2 font-mono whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void openJournalDetail(row.journal_id)}
                            className="text-emerald-700 font-semibold hover:underline"
                          >
                            {row.entry_date}
                          </button>
                        </td>
                        <td className="py-2 pr-2">
                          <span className="font-mono font-semibold">{row.account_code}</span>{' '}
                          <span className="text-slate-600">{row.account_name || ''}</span>
                        </td>
                        <td className="py-2 pr-2 text-slate-700">
                          <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-100 mr-1">
                            {row.source_type}
                          </span>
                          {row.line_memo || row.journal_memo || '—'}
                        </td>
                        <td className="py-2 pr-2 font-mono text-slate-500">{row.branch_id}</td>
                        <td className="py-2 px-2 text-right font-mono">
                          {row.debit_minor ? fmtAmt(row.debit_minor, currency) : '—'}
                        </td>
                        <td className="py-2 pl-2 text-right font-mono">
                          {row.credit_minor ? fmtAmt(row.credit_minor, currency) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
