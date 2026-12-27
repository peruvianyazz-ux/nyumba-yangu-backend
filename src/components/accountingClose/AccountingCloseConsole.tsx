import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Landmark,
  Layers,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import {
  accountingCloseApi,
  type CloseOverviewResponse,
  type EquityAccountSummaryRow,
  type ProvisionRow,
  type SuspenseJournalRow,
} from '../../lib/accountingCloseApi.ts';
import type {
  EquityTxType,
  PriorPeriodAdjustmentType,
  ProvisionKind,
  ScheduleCadence,
  ScheduleType,
} from '../../shared/accountingClose/closeEngine.ts';
import type { AccountingPeriodStatus } from '../../shared/accounting/posting.ts';
import type { CoaAccount } from '../../shared/types.ts';

interface AccountingCloseConsoleProps {
  sessionToken: string;
  periodYm: string;
  coa: CoaAccount[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type CloseTab =
  | 'periods'
  | 'prior_period'
  | 'schedules'
  | 'provisions'
  | 'equity'
  | 'suspense';

function fmtMinorKes(minor: number): string {
  const kes = Number(minor || 0) / 100;
  return `KES ${kes.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const AccountingCloseConsole: React.FC<AccountingCloseConsoleProps> = ({
  sessionToken,
  periodYm,
  coa,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<CloseTab>('periods');
  const [overview, setOverview] = useState<CloseOverviewResponse | null>(null);
  const [equityAccounts, setEquityAccounts] = useState<EquityAccountSummaryRow[]>([]);
  const [suspenseRows, setSuspenseRows] = useState<SuspenseJournalRow[]>([]);
  const [includeClearedSuspense, setIncludeClearedSuspense] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Daily / Monthly / Annual close inputs
  const [dailyDate, setDailyDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dailyNotes, setDailyNotes] = useState('');
  const [releaseOnMonthlyClose, setReleaseOnMonthlyClose] = useState(true);
  const [forceOverride, setForceOverride] = useState(false);
  const [annualYear, setAnnualYear] = useState(() => Number(periodYm.slice(0, 4)) || new Date().getUTCFullYear());

  // Prior-period adjustment form
  const [ppaTargetYm, setPpaTargetYm] = useState(() => periodYm);
  const [ppaDate, setPpaDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [ppaType, setPpaType] = useState<PriorPeriodAdjustmentType>('RETAINED_EARNINGS_RESTATEMENT');
  const [ppaDebit, setPpaDebit] = useState('3020');
  const [ppaCredit, setPpaCredit] = useState('2010');
  const [ppaAmountKes, setPpaAmountKes] = useState('');
  const [ppaDesc, setPpaDesc] = useState('');

  // Schedule form (Accrual / Prepayment / Deferred Revenue)
  const [schType, setSchType] = useState<ScheduleType>('PREPAYMENT');
  const [schTitle, setSchTitle] = useState('');
  const [schCounterparty, setSchCounterparty] = useState('');
  const [schTotalKes, setSchTotalKes] = useState('');
  const [schPeriods, setSchPeriods] = useState('12');
  const [schStartYm, setSchStartYm] = useState(() => periodYm);
  const [schCadence, setSchCadence] = useState<ScheduleCadence>('monthly');
  const [schSourceAcct, setSchSourceAcct] = useState('1360');
  const [schRecogAcct, setSchRecogAcct] = useState('5230');
  const [schSettleAcct, setSchSettleAcct] = useState('1030');

  // Provision form
  const [provKind, setProvKind] = useState<ProvisionKind>('PROVISION');
  const [provTitle, setProvTitle] = useState('');
  const [provCategory, setProvCategory] = useState('Warranty / Legal');
  const [provProbPct, setProvProbPct] = useState('75');
  const [provAmountKes, setProvAmountKes] = useState('');
  const [provDate, setProvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [activeMoveProv, setActiveMoveProv] = useState<ProvisionRow | null>(null);
  const [moveType, setMoveType] = useState<'UTILISE' | 'RELEASE'>('UTILISE');
  const [moveAmtKes, setMoveAmtKes] = useState('');
  const [moveCounterAcct, setMoveCounterAcct] = useState('1030');
  const [moveMemo, setMoveMemo] = useState('');

  // Equity form
  const [eqTxType, setEqTxType] = useState<EquityTxType>('CAPITAL_CONTRIBUTION');
  const [eqStakeholder, setEqStakeholder] = useState('');
  const [eqCounterAcct, setEqCounterAcct] = useState('1030');
  const [eqAmtKes, setEqAmtKes] = useState('');
  const [eqDate, setEqDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [eqMemo, setEqMemo] = useState('');

  // Suspense park & clear form
  const [parkDirection, setParkDirection] = useState<'INFLOW' | 'OUTFLOW'>('INFLOW');
  const [parkCounterAcct, setParkCounterAcct] = useState('1020');
  const [parkAmtKes, setParkAmtKes] = useState('');
  const [parkRef, setParkRef] = useState('');
  const [parkMemo, setParkMemo] = useState('');
  const [clearingRow, setClearingRow] = useState<SuspenseJournalRow | null>(null);
  const [clearDate, setClearDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [clearAllocs, setClearAllocs] = useState<
    Array<{ account_code: string; amount_kes: string; line_memo: string }>
  >([{ account_code: '4010', amount_kes: '', line_memo: '' }]);

  const loadAll = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const [ov, eq, susp] = await Promise.all([
        accountingCloseApi.getOverview(sessionToken, periodYm),
        accountingCloseApi.getEquity(sessionToken).catch(() => null),
        accountingCloseApi.listSuspense(sessionToken, includeClearedSuspense).catch(() => null),
      ]);
      setOverview(ov);
      if (eq) setEquityAccounts(eq.equity_accounts);
      if (susp) setSuspenseRows(susp.suspense_journals);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load close overview', 'err');
    } finally {
      setLoading(false);
    }
  }, [includeClearedSuspense, onNotify, periodYm, sessionToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleScheduleTypeChange = (nextType: ScheduleType) => {
    setSchType(nextType);
    if (nextType === 'PREPAYMENT') {
      setSchSourceAcct('1360');
      setSchRecogAcct('5230');
      setSchSettleAcct('1030');
    } else if (nextType === 'DEFERRED_REVENUE') {
      setSchSourceAcct('2300');
      setSchRecogAcct('4020');
      setSchSettleAcct('1020');
    } else {
      setSchSourceAcct('2250');
      setSchRecogAcct('5230');
      setSchSettleAcct('');
    }
  };

  const handleDailyClose = async () => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await accountingCloseApi.runDailyClose(sessionToken, {
        close_date: dailyDate,
        notes: dailyNotes || undefined,
        force_override: forceOverride,
      });
      onNotify(`Daily close completed for ${dailyDate}`, 'ok');
      setDailyNotes('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Daily close failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleMonthlyTransition = async (targetStatus: AccountingPeriodStatus) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await accountingCloseApi.runMonthlyClose(sessionToken, {
        period_ym: periodYm,
        target_status: targetStatus,
        release_due_schedules: releaseOnMonthlyClose && targetStatus !== 'OPEN',
        force_override: forceOverride,
      });
      onNotify(`Period ${periodYm} transitioned to ${targetStatus}`, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Monthly period close failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAnnualClose = async () => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await accountingCloseApi.runAnnualClose(sessionToken, {
        fiscal_year: annualYear,
        force_override: forceOverride,
      });
      onNotify(
        `FY${annualYear} closed to Retained Earnings; opened FY${res.annual_close.next_fiscal_year} (${res.annual_close.opened_next_period_ym})`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Annual close failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePpa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    const minor = Math.round(Number(ppaAmountKes || 0) * 100);
    if (minor <= 0) {
      onNotify('Enter a positive amount in KES.', 'err');
      return;
    }
    setBusy(true);
    try {
      await accountingCloseApi.createPriorPeriodAdjustment(sessionToken, {
        target_period_ym: ppaTargetYm,
        adjustment_date: ppaDate,
        adjustment_type: ppaType,
        debit_account_code: ppaDebit,
        credit_account_code: ppaCredit,
        amount_minor: minor,
        description: ppaDesc,
      });
      onNotify(`Prior-period adjustment posted for ${ppaTargetYm}`, 'ok');
      setPpaAmountKes('');
      setPpaDesc('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Prior-period adjustment failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    const minor = Math.round(Number(schTotalKes || 0) * 100);
    if (minor <= 0) {
      onNotify('Enter a positive schedule amount.', 'err');
      return;
    }
    setBusy(true);
    try {
      await accountingCloseApi.createSchedule(sessionToken, {
        schedule_type: schType,
        title: schTitle,
        counterparty: schCounterparty || undefined,
        source_account_code: schSourceAcct,
        recognition_account_code: schRecogAcct,
        settlement_account_code: schSettleAcct || undefined,
        total_minor: minor,
        periods_total: Math.max(1, Math.trunc(Number(schPeriods || 1))),
        start_period_ym: schStartYm,
        cadence: schCadence,
      });
      onNotify(`${schType} schedule created`, 'ok');
      setSchTitle('');
      setSchCounterparty('');
      setSchTotalKes('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create schedule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleReleaseDue = async (scheduleId?: string) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const res = await accountingCloseApi.releaseDueSchedules(sessionToken, {
        as_of_date: today,
        schedule_id: scheduleId,
      });
      onNotify(
        `Released ${res.released_count} schedule line(s)${
          res.skipped_locked_count > 0 ? ` (${res.skipped_locked_count} skipped due to locked period)` : ''
        }`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Schedule release failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    const minor = Math.round(Number(provAmountKes || 0) * 100);
    if (minor <= 0) {
      onNotify('Enter a positive provision amount.', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await accountingCloseApi.createProvision(sessionToken, {
        kind: provKind,
        title: provTitle,
        category: provCategory,
        probability_bps: Math.round(Number(provProbPct || 0) * 100),
        amount_minor: minor,
        effective_date: provDate,
      });
      onNotify(`Provision saved (${res.status})`, 'ok');
      setProvTitle('');
      setProvAmountKes('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create provision', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMoveProv || isReadOnlyRole) return;
    const minor = Math.round(Number(moveAmtKes || 0) * 100);
    if (minor <= 0) {
      onNotify('Enter a positive movement amount.', 'err');
      return;
    }
    setBusy(true);
    try {
      await accountingCloseApi.moveProvision(sessionToken, activeMoveProv.id, {
        movement_type: moveType,
        amount_minor: minor,
        counterpart_account_code: moveCounterAcct,
        movement_date: new Date().toISOString().slice(0, 10),
        memo: moveMemo || undefined,
      });
      onNotify(`Provision ${moveType.toLowerCase()} posted`, 'ok');
      setActiveMoveProv(null);
      setMoveAmtKes('');
      setMoveMemo('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Provision movement failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePostEquity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    const minor = Math.round(Number(eqAmtKes || 0) * 100);
    if (minor <= 0) {
      onNotify('Enter a positive equity amount.', 'err');
      return;
    }
    setBusy(true);
    try {
      await accountingCloseApi.postEquityTransaction(sessionToken, {
        tx_type: eqTxType,
        stakeholder_name: eqStakeholder || undefined,
        counterpart_account_code: eqCounterAcct,
        amount_minor: minor,
        tx_date: eqDate,
        memo: eqMemo || undefined,
      });
      onNotify(`Equity transaction (${eqTxType}) posted`, 'ok');
      setEqAmtKes('');
      setEqStakeholder('');
      setEqMemo('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Equity posting failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleParkSuspense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    const minor = Math.round(Number(parkAmtKes || 0) * 100);
    if (minor <= 0) {
      onNotify('Enter a positive suspense amount.', 'err');
      return;
    }
    setBusy(true);
    try {
      await accountingCloseApi.parkSuspense(sessionToken, {
        entry_date: new Date().toISOString().slice(0, 10),
        source_id: parkRef || `susp_${Date.now()}`,
        counterpart_account_code: parkCounterAcct,
        direction: parkDirection,
        amount_minor: minor,
        memo: parkMemo || 'Unclassified receipt/payment in suspense',
      });
      onNotify('Parked transaction to Suspense (2990)', 'ok');
      setParkAmtKes('');
      setParkRef('');
      setParkMemo('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to park suspense item', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleClearSuspense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clearingRow || isReadOnlyRole) return;
    const allocations = clearAllocs
      .map((a) => ({
        account_code: a.account_code,
        amount_minor: Math.round(Number(a.amount_kes || 0) * 100),
        line_memo: a.line_memo || undefined,
      }))
      .filter((a) => a.amount_minor > 0);
    if (allocations.length === 0) {
      onNotify('Add at least one positive allocation line.', 'err');
      return;
    }
    setBusy(true);
    try {
      await accountingCloseApi.clearSuspense(sessionToken, clearingRow.id, {
        clear_date: clearDate,
        allocations,
      });
      onNotify(`Cleared suspense journal ${clearingRow.id}`, 'ok');
      setClearingRow(null);
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to clear suspense item', 'err');
    } finally {
      setBusy(false);
    }
  };

  const currentPeriodRecord = overview?.periods.find((p) => p.period_ym === periodYm);
  const currentPeriodStatus: AccountingPeriodStatus = currentPeriodRecord?.status || 'OPEN';
  const checklist = overview?.checklist;

  const tabs: Array<{ id: CloseTab; label: string; icon: React.ReactNode }> = [
    { id: 'periods', label: 'Period Close & Checklist', icon: <CalendarCheck className="w-3.5 h-3.5" /> },
    { id: 'prior_period', label: 'Prior-Period Adj', icon: <Clock className="w-3.5 h-3.5" /> },
    { id: 'schedules', label: 'Accruals, Prepay & Deferred Rev', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'provisions', label: 'Provisions & Contingencies', icon: <ShieldAlert className="w-3.5 h-3.5" /> },
    { id: 'equity', label: 'Equity Accounts', icon: <Landmark className="w-3.5 h-3.5" /> },
    { id: 'suspense', label: 'Suspense Clearing', icon: <Scale className="w-3.5 h-3.5" /> },
  ];

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Period Close, Schedules, Provisions, Equity &amp; Suspense Clearing
          </h3>
          <p className="text-xs text-slate-500">
            All postings execute through the double-entry GL engine (`postJournal`) and enforce period locks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold border ${
              currentPeriodStatus === 'LOCKED'
                ? 'bg-red-50 text-red-700 border-red-200'
                : currentPeriodStatus === 'SOFT_LOCKED'
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
            }`}
          >
            {periodYm}: {currentPeriodStatus}
          </span>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="px-5 pt-3 border-b border-slate-200 flex flex-wrap gap-1.5 bg-slate-50">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-2 rounded-t-lg text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition ${
              tab === t.id
                ? 'bg-white text-slate-900 border-slate-900'
                : 'text-slate-600 border-transparent hover:text-slate-900'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      <div className="p-5 space-y-5">
        {/* TAB 1: PERIOD CLOSE & CHECKLIST */}
        {tab === 'periods' && (
          <div className="space-y-5">
            {checklist && (
              <div className="rounded-lg border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Closing Checklist — {checklist.period_ym}
                    </h4>
                    <p className="text-xs text-slate-500">
                      {checklist.ready_to_close
                        ? 'Zero blocking items; ready for soft-close or lock.'
                        : `${checklist.blocker_count} blocking item(s) detected.`}
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={forceOverride}
                      onChange={(e) => setForceOverride(e.target.checked)}
                    />
                    Owner/Admin override blockers
                  </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {checklist.items.map((item) => (
                    <div
                      key={item.key}
                      className={`rounded-lg border p-3 text-xs flex items-start justify-between gap-3 ${
                        item.status === 'PASS'
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : item.status === 'BLOCK'
                            ? 'border-red-200 bg-red-50/50'
                            : 'border-amber-200 bg-amber-50/50'
                      }`}
                    >
                      <div>
                        <p className="font-semibold text-slate-900">{item.label}</p>
                        <p className="text-slate-600 mt-0.5">{item.detail}</p>
                      </div>
                      <span className="inline-flex items-center gap-1 font-mono font-bold shrink-0">
                        {item.status === 'PASS' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-600" />
                        )}
                        {item.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Daily Close */}
              <div className="rounded-lg border border-slate-200 p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-900">Daily Close (Z / Cash &amp; Bank)</h4>
                <input
                  type="date"
                  value={dailyDate}
                  onChange={(e) => setDailyDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono"
                />
                <input
                  type="text"
                  value={dailyNotes}
                  onChange={(e) => setDailyNotes(e.target.value)}
                  placeholder="Optional handover notes"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || isReadOnlyRole}
                  onClick={() => void handleDailyClose()}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  Close Day ({dailyDate})
                </button></Allow>
                <div className="space-y-1 max-h-36 overflow-y-auto text-[11px] text-slate-600">
                  {(overview?.daily_closes || []).slice(0, 5).map((dc) => (
                    <div key={dc.id} className="flex justify-between py-1 border-b border-slate-100 font-mono">
                      <span>{dc.close_date}</span>
                      <span>{fmtMinorKes(dc.gross_sales_minor)} ({dc.sales_count} tx)</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Monthly Close */}
              <div className="rounded-lg border border-slate-200 p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-900">Monthly Close ({periodYm})</h4>
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={releaseOnMonthlyClose}
                    onChange={(e) => setReleaseOnMonthlyClose(e.target.checked)}
                  />
                  Auto-release due accruals/prepayments/deferred revenue first
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy || isReadOnlyRole}
                    onClick={() => void handleMonthlyTransition('OPEN')}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1"
                  >
                    <Unlock className="w-3.5 h-3.5" /> Open
                  </button></Allow>
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy || isReadOnlyRole}
                    onClick={() => void handleMonthlyTransition('SOFT_LOCKED')}
                    className="px-2.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    Soft Close
                  </button></Allow>
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy || isReadOnlyRole}
                    onClick={() => void handleMonthlyTransition('LOCKED')}
                    className="px-2.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                  >
                    <Lock className="w-3.5 h-3.5" /> Lock
                  </button></Allow>
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto text-[11px]">
                  {(overview?.periods || []).slice(0, 6).map((p) => (
                    <div key={p.period_ym} className="flex justify-between py-1 border-b border-slate-100 font-mono">
                      <span>{p.period_ym}</span>
                      <span className="font-semibold">{p.status}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Annual Close */}
              <div className="rounded-lg border border-slate-200 p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-900">Annual Close &amp; Roll Retained Earnings</h4>
                <input
                  type="number"
                  min={2000}
                  max={2100}
                  value={annualYear}
                  onChange={(e) => setAnnualYear(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono"
                />
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || isReadOnlyRole}
                  onClick={() => void handleAnnualClose()}
                  className="w-full px-3 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold"
                >
                  Close FY{annualYear} → Roll to 3020 &amp; Open {annualYear + 1}
                </button></Allow>
                <div className="space-y-1 max-h-36 overflow-y-auto text-[11px] text-slate-600">
                  {(overview?.annual_closes || []).map((ac) => (
                    <div key={ac.id} className="py-1 border-b border-slate-100 font-mono">
                      FY{ac.fiscal_year}: Net {fmtMinorKes(ac.net_profit_minor)} → Opened {ac.opened_next_period_ym}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Close Policy Rules */}
            {(overview?.close_rules || []).length > 0 && (
              <div className="rounded-lg border border-slate-200 p-4">
                <h4 className="text-xs font-bold text-slate-900 mb-2">
                  Effective-Dated Close Rules
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-slate-500 border-b border-slate-200">
                        <th className="py-1.5 pr-3">Rule</th>
                        <th className="py-1.5 pr-3">Value</th>
                        <th className="py-1.5 pr-3">Effective From</th>
                        <th className="py-1.5 pr-3">Status</th>
                        <th className="py-1.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(overview?.close_rules || []).map((r) => (
                        <tr key={r.id}>
                          <td className="py-1.5 pr-3 font-medium text-slate-800">{r.rule_name}</td>
                          <td className="py-1.5 pr-3 font-mono">{r.numeric_value}</td>
                          <td className="py-1.5 pr-3 font-mono">{r.effective_from}</td>
                          <td className="py-1.5 pr-3">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                r.verification_status === 'VERIFIED'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {r.verification_status}
                            </span>
                          </td>
                          <td className="py-1.5 text-right">
                            {r.verification_status !== 'VERIFIED' && !isReadOnlyRole && (
                              <Allow need="ledger.post"><button
                                type="button"
                                onClick={() =>
                                  void accountingCloseApi
                                    .verifyCloseRule(sessionToken, {
                                      id: r.id,
                                      rule_code: r.rule_code,
                                      rule_name: r.rule_name,
                                      numeric_value: r.numeric_value,
                                      effective_from: r.effective_from,
                                      verification_status: 'VERIFIED',
                                    })
                                    .then(() => {
                                      onNotify(`Verified ${r.rule_code}`, 'ok');
                                      return loadAll();
                                    })
                                }
                                className="text-xs font-semibold text-emerald-700 hover:underline"
                              >
                                Mark Verified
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
          </div>
        )}

        {/* TAB 2: PRIOR-PERIOD ADJUSTMENTS */}
        {tab === 'prior_period' && (
          <div className="space-y-4">
            <Allow need="ledger.post"><form onSubmit={handleCreatePpa} className="grid grid-cols-1 md:grid-cols-6 gap-3 rounded-lg border border-slate-200 p-4 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">Affected Period</label>
                <input
                  type="month"
                  value={ppaTargetYm}
                  onChange={(e) => setPpaTargetYm(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Posting Date</label>
                <input
                  type="date"
                  value={ppaDate}
                  onChange={(e) => setPpaDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Type</label>
                <MazeSelect
                  value={ppaType}
                  onChange={(e) => setPpaType(e.target.value as PriorPeriodAdjustmentType)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="RETAINED_EARNINGS_RESTATEMENT">Retained Earnings Restatement (3020)</option>
                  <option value="PRIOR_PERIOD_CORRECTION">Prior-Period Correction</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Debit Account</label>
                <MazeSelect
                  value={ppaDebit}
                  onChange={(e) => setPpaDebit(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  {coa.map((c) => (
                    <option key={c.account_code} value={c.account_code}>
                      {c.account_code} · {c.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Credit Account</label>
                <MazeSelect
                  value={ppaCredit}
                  onChange={(e) => setPpaCredit(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  {coa.map((c) => (
                    <option key={c.account_code} value={c.account_code}>
                      {c.account_code} · {c.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Amount (KES)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={ppaAmountKes}
                  onChange={(e) => setPpaAmountKes(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div className="md:col-span-5">
                <input
                  type="text"
                  required
                  value={ppaDesc}
                  onChange={(e) => setPpaDesc(e.target.value)}
                  placeholder="Reason / audit reference for prior-period adjustment"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
              >
                Post Adjustment
              </button>
            </form></Allow>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-600 border-b border-slate-200">
                    <th className="py-2 px-3">Target Period</th>
                    <th className="py-2 px-3">Post Date</th>
                    <th className="py-2 px-3">Dr → Cr</th>
                    <th className="py-2 px-3">Description</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3">Journal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.prior_period_adjustments || []).map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 px-3 font-mono">{row.target_period_ym}</td>
                      <td className="py-2 px-3 font-mono">{row.adjustment_date}</td>
                      <td className="py-2 px-3 font-mono">
                        {row.debit_account_code} → {row.credit_account_code}
                      </td>
                      <td className="py-2 px-3">{row.description}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtMinorKes(row.amount_minor)}</td>
                      <td className="py-2 px-3 font-mono text-slate-500">{row.journal_id}</td>
                    </tr>
                  ))}
                  {(overview?.prior_period_adjustments || []).length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-500">
                        No prior-period adjustments recorded.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: ACCRUALS, PREPAYMENTS & DEFERRED REVENUE */}
        {tab === 'schedules' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-600">
                Schedules amortize evenly in integer minor units and release automatically on schedule or via manual run.
              </p>
              <Allow need="ledger.post"><button
                type="button"
                disabled={busy || isReadOnlyRole}
                onClick={() => void handleReleaseDue()}
                className="px-3 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold inline-flex items-center gap-1"
              >
                <Play className="w-3.5 h-3.5" /> Release Due Lines Now
              </button></Allow>
            </div>

            <Allow need="ledger.post"><form onSubmit={handleCreateSchedule} className="grid grid-cols-1 md:grid-cols-5 gap-3 rounded-lg border border-slate-200 p-4 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">Schedule Type</label>
                <MazeSelect
                  value={schType}
                  onChange={(e) => handleScheduleTypeChange(e.target.value as ScheduleType)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="PREPAYMENT">Prepayment (1360 → Expense)</option>
                  <option value="ACCRUAL">Accrual (Expense → 2250)</option>
                  <option value="DEFERRED_REVENUE">Deferred Revenue (2300 → Revenue)</option>
                </MazeSelect>
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-600 mb-1">Title *</label>
                <input
                  type="text"
                  required
                  value={schTitle}
                  onChange={(e) => setSchTitle(e.target.value)}
                  placeholder="e.g. Annual Shop Insurance / Annual Fiber Plan"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Total (KES) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={schTotalKes}
                  onChange={(e) => setSchTotalKes(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Periods &amp; Start</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={schPeriods}
                    onChange={(e) => setSchPeriods(e.target.value)}
                    className="w-16 px-2 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="month"
                    value={schStartYm}
                    onChange={(e) => setSchStartYm(e.target.value)}
                    className="flex-1 px-2 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Schedule Account</label>
                <input
                  type="text"
                  value={schSourceAcct}
                  onChange={(e) => setSchSourceAcct(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Recognition P&amp;L Acct</label>
                <input
                  type="text"
                  value={schRecogAcct}
                  onChange={(e) => setSchRecogAcct(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Settlement Acct (Optional)</label>
                <input
                  type="text"
                  value={schSettleAcct}
                  onChange={(e) => setSchSettleAcct(e.target.value)}
                  placeholder={schType === 'ACCRUAL' ? 'N/A for Accrual' : '1030'}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Cadence</label>
                <MazeSelect
                  value={schCadence}
                  onChange={(e) => setSchCadence(e.target.value as ScheduleCadence)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                </MazeSelect>
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Create Schedule
                </button>
              </div>
            </form></Allow>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-600 border-b border-slate-200">
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3">Title</th>
                    <th className="py-2 px-3">Accounts</th>
                    <th className="py-2 px-3 text-right">Recognized / Total</th>
                    <th className="py-2 px-3">Next Release</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.schedules || []).map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 px-3 font-mono font-semibold">{s.schedule_type}</td>
                      <td className="py-2 px-3">{s.title}</td>
                      <td className="py-2 px-3 font-mono">
                        {s.source_account_code} / {s.recognition_account_code}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {fmtMinorKes(s.recognized_minor)} / {fmtMinorKes(s.total_minor)} ({s.periods_recognized}/{s.periods_total})
                      </td>
                      <td className="py-2 px-3 font-mono">{s.next_release_date}</td>
                      <td className="py-2 px-3 font-mono">{s.status}</td>
                      <td className="py-2 px-3 text-right">
                        {s.status === 'ACTIVE' && !isReadOnlyRole && (
                          <Allow need="ledger.post"><button
                            type="button"
                            onClick={() => void handleReleaseDue(s.id)}
                            className="text-emerald-700 font-semibold hover:underline"
                          >
                            Release Due
                          </button></Allow>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(overview?.schedules || []).length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-4 text-center text-slate-500">
                        No accrual, prepayment, or deferred revenue schedules yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: PROVISIONS & CONTINGENCIES */}
        {tab === 'provisions' && (
          <div className="space-y-4">
            <Allow need="ledger.post"><form onSubmit={handleCreateProvision} className="grid grid-cols-1 md:grid-cols-6 gap-3 rounded-lg border border-slate-200 p-4 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">Classification</label>
                <MazeSelect
                  value={provKind}
                  onChange={(e) => setProvKind(e.target.value as ProvisionKind)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="PROVISION">Provision (Recognized &gt;50%)</option>
                  <option value="CONTINGENT_LIABILITY">Contingent Liability (Disclosure)</option>
                  <option value="CONTINGENT_ASSET">Contingent Asset (Disclosure)</option>
                </MazeSelect>
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-600 mb-1">Title *</label>
                <input
                  type="text"
                  required
                  value={provTitle}
                  onChange={(e) => setProvTitle(e.target.value)}
                  placeholder="e.g. Warranty Reserve / Supplier Dispute"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Category</label>
                <input
                  type="text"
                  value={provCategory}
                  onChange={(e) => setProvCategory(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Prob % / Amount (KES)</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={provProbPct}
                    onChange={(e) => setProvProbPct(e.target.value)}
                    className="w-16 px-2 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={provAmountKes}
                    onChange={(e) => setProvAmountKes(e.target.value)}
                    className="flex-1 px-2 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div className="flex items-end gap-2">
                <input
                  type="date"
                  value={provDate}
                  onChange={(e) => setProvDate(e.target.value)}
                  className="w-32 px-2 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="flex-1 px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
                >
                  Create
                </button>
              </div>
            </form></Allow>

            {activeMoveProv && (
              <Allow need="ledger.post"><form onSubmit={handleMoveProvision} className="rounded-lg border border-amber-200 bg-amber-50/40 p-4 grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
                <div className="md:col-span-5 flex justify-between items-center font-bold text-slate-900">
                  <span>
                    Move Provision: {activeMoveProv.title} (Remaining: {fmtMinorKes(activeMoveProv.remaining_minor)})
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveMoveProv(null)}
                    className="text-slate-600 underline font-normal"
                  >
                    Cancel
                  </button>
                </div>
                <MazeSelect
                  value={moveType}
                  onChange={(e) => {
                    const next = e.target.value as 'UTILISE' | 'RELEASE';
                    setMoveType(next);
                    setMoveCounterAcct(next === 'UTILISE' ? '1030' : activeMoveProv.expense_account_code);
                  }}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="UTILISE">Utilise (Settle Obligation)</option>
                  <option value="RELEASE">Release (Unused to P&amp;L)</option>
                </MazeSelect>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  placeholder="Amount KES"
                  value={moveAmtKes}
                  onChange={(e) => setMoveAmtKes(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono bg-white"
                />
                <input
                  type="text"
                  value={moveCounterAcct}
                  onChange={(e) => setMoveCounterAcct(e.target.value)}
                  placeholder="Counterpart Acct (e.g. 1030 / 5230)"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono bg-white"
                />
                <input
                  type="text"
                  value={moveMemo}
                  onChange={(e) => setMoveMemo(e.target.value)}
                  placeholder="Movement memo"
                  className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-2 rounded-lg bg-[#2EAB48] text-white font-semibold"
                >
                  Post {moveType}
                </button>
              </form></Allow>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-600 border-b border-slate-200">
                    <th className="py-2 px-3">Kind</th>
                    <th className="py-2 px-3">Title</th>
                    <th className="py-2 px-3 text-right">Initial</th>
                    <th className="py-2 px-3 text-right">Utilised</th>
                    <th className="py-2 px-3 text-right">Released</th>
                    <th className="py-2 px-3 text-right">Remaining</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.provisions || []).map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 px-3 font-mono">{p.kind}</td>
                      <td className="py-2 px-3">{p.title}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtMinorKes(p.initial_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtMinorKes(p.utilised_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtMinorKes(p.released_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">{fmtMinorKes(p.remaining_minor)}</td>
                      <td className="py-2 px-3 font-mono">{p.status}</td>
                      <td className="py-2 px-3 text-right">
                        {p.status === 'ACTIVE' && p.remaining_minor > 0 && !isReadOnlyRole && (
                          <Allow need="ledger.post"><button
                            type="button"
                            onClick={() => {
                              setActiveMoveProv(p);
                              setMoveType('UTILISE');
                              setMoveCounterAcct('1030');
                              setMoveAmtKes((p.remaining_minor / 100).toFixed(2));
                            }}
                            className="text-slate-900 font-semibold hover:underline"
                          >
                            Utilise / Release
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

        {/* TAB 5: EQUITY ACCOUNTS */}
        {tab === 'equity' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {equityAccounts.map((acct) => (
                <div key={acct.account_code} className="rounded-lg border border-slate-200 p-3 text-xs">
                  <p className="font-mono text-slate-500">{acct.account_code}</p>
                  <p className="font-semibold text-slate-900 truncate">{acct.name}</p>
                  <p className="text-sm font-mono font-bold text-slate-900 mt-1">
                    {fmtMinorKes(acct.net_minor)}
                  </p>
                </div>
              ))}
            </div>

            <Allow need="ledger.post"><form onSubmit={handlePostEquity} className="grid grid-cols-1 md:grid-cols-6 gap-3 rounded-lg border border-slate-200 p-4 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">Equity Action</label>
                <MazeSelect
                  value={eqTxType}
                  onChange={(e) => {
                    const next = e.target.value as EquityTxType;
                    setEqTxType(next);
                    setEqCounterAcct(
                      next === 'RESERVE_TRANSFER' || next === 'RESERVE_RELEASE' ? '3020' : '1030'
                    );
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="CAPITAL_CONTRIBUTION">Capital Contribution (3010)</option>
                  <option value="OWNER_DRAWING">Owner Drawings (3100)</option>
                  <option value="RESERVE_TRANSFER">Transfer to Reserves (3030)</option>
                  <option value="RESERVE_RELEASE">Release from Reserves (3030)</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Stakeholder</label>
                <input
                  type="text"
                  value={eqStakeholder}
                  onChange={(e) => setEqStakeholder(e.target.value)}
                  placeholder="Shareholder / Owner"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Counterpart Acct</label>
                <input
                  type="text"
                  value={eqCounterAcct}
                  onChange={(e) => setEqCounterAcct(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Amount (KES)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={eqAmtKes}
                  onChange={(e) => setEqAmtKes(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Date</label>
                <input
                  type="date"
                  value={eqDate}
                  onChange={(e) => setEqDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div className="flex items-end gap-2">
                <input
                  type="text"
                  value={eqMemo}
                  onChange={(e) => setEqMemo(e.target.value)}
                  placeholder="Memo"
                  className="flex-1 px-2 py-2 rounded-lg border border-slate-200"
                />
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
                >
                  Post
                </button>
              </div>
            </form></Allow>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-600 border-b border-slate-200">
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3">Stakeholder</th>
                    <th className="py-2 px-3">Accounts</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3">Memo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.equity_transactions || []).map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2 px-3 font-mono">{tx.tx_date}</td>
                      <td className="py-2 px-3 font-mono">{tx.tx_type}</td>
                      <td className="py-2 px-3">{tx.stakeholder_name || '—'}</td>
                      <td className="py-2 px-3 font-mono">
                        {tx.equity_account_code} / {tx.counterpart_account_code}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{fmtMinorKes(tx.amount_minor)}</td>
                      <td className="py-2 px-3">{tx.memo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 6: SUSPENSE CLEARING */}
        {tab === 'suspense' && (
          <div className="space-y-4">
            <Allow need="ledger.post"><form onSubmit={handleParkSuspense} className="grid grid-cols-1 md:grid-cols-6 gap-3 rounded-lg border border-slate-200 p-4 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">Direction</label>
                <MazeSelect
                  value={parkDirection}
                  onChange={(e) => setParkDirection(e.target.value as 'INFLOW' | 'OUTFLOW')}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="INFLOW">Unclassified Receipt (Cr 2990)</option>
                  <option value="OUTFLOW">Unclassified Payment (Dr 2990)</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Bank / Cash / M-Pesa</label>
                <input
                  type="text"
                  value={parkCounterAcct}
                  onChange={(e) => setParkCounterAcct(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Amount (KES)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={parkAmtKes}
                  onChange={(e) => setParkAmtKes(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Reference</label>
                <input
                  type="text"
                  value={parkRef}
                  onChange={(e) => setParkRef(e.target.value)}
                  placeholder="M-Pesa / Bank Ref"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Memo</label>
                <input
                  type="text"
                  value={parkMemo}
                  onChange={(e) => setParkMemo(e.target.value)}
                  placeholder="Park to Suspense 2990"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
                >
                  Park to Suspense
                </button>
              </div>
            </form></Allow>

            {clearingRow && (
              <Allow need="ledger.post"><form onSubmit={handleClearSuspense} className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="font-bold text-slate-900">
                    Clear Suspense Entry {clearingRow.id} ({fmtMinorKes(clearingRow.total_debit_minor || Math.round(clearingRow.total_debit_kes * 100))})
                  </span>
                  <button
                    type="button"
                    onClick={() => setClearingRow(null)}
                    className="text-slate-600 underline"
                  >
                    Cancel
                  </button>
                </div>
                <div className="flex flex-wrap gap-3 items-center">
                  <label className="font-medium text-slate-700">
                    Clear Date:
                    <input
                      type="date"
                      value={clearDate}
                      onChange={(e) => setClearDate(e.target.value)}
                      className="ml-2 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono bg-white"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setClearAllocs((prev) => [
                        ...prev,
                        { account_code: '4010', amount_kes: '', line_memo: '' },
                      ])
                    }
                    className="text-emerald-800 font-semibold hover:underline"
                  >
                    + Split Allocation Line
                  </button>
                </div>
                {clearAllocs.map((alloc, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2">
                    <MazeSelect
                      value={alloc.account_code}
                      onChange={(e) =>
                        setClearAllocs((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, account_code: e.target.value } : row))
                        )
                      }
                      className="col-span-5 px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                    >
                      {coa.map((c) => (
                        <option key={c.account_code} value={c.account_code}>
                          {c.account_code} · {c.name}
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="Amount KES"
                      value={alloc.amount_kes}
                      onChange={(e) =>
                        setClearAllocs((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, amount_kes: e.target.value } : row))
                        )
                      }
                      className="col-span-3 px-2.5 py-2 rounded-lg border border-slate-200 font-mono bg-white"
                    />
                    <input
                      type="text"
                      placeholder="Classification memo"
                      value={alloc.line_memo}
                      onChange={(e) =>
                        setClearAllocs((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, line_memo: e.target.value } : row))
                        )
                      }
                      className="col-span-4 px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                ))}
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                >
                  Post Suspense Clearance Journal
                </button>
              </form></Allow>
            )}

            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">
                Suspense Register (`2990`)
              </span>
              <label className="inline-flex items-center gap-1.5 text-slate-600">
                <input
                  type="checkbox"
                  checked={includeClearedSuspense}
                  onChange={(e) => setIncludeClearedSuspense(e.target.checked)}
                />
                Show cleared entries
              </label>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-600 border-b border-slate-200">
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Journal ID</th>
                    <th className="py-2 px-3">Memo</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {suspenseRows.map((row) => {
                    const amtMinor =
                      Number(row.total_debit_minor || 0) > 0
                        ? Number(row.total_debit_minor)
                        : Math.round(Number(row.total_debit_kes || 0) * 100);
                    const cleared = Boolean(row.suspense_cleared_by_journal_id);
                    return (
                      <tr key={row.id}>
                        <td className="py-2 px-3 font-mono">{row.entry_date}</td>
                        <td className="py-2 px-3 font-mono">{row.id}</td>
                        <td className="py-2 px-3">{row.memo}</td>
                        <td className="py-2 px-3 text-right font-mono">{fmtMinorKes(amtMinor)}</td>
                        <td className="py-2 px-3 font-mono">
                          {cleared ? `CLEARED (${row.suspense_cleared_by_journal_id})` : 'OPEN'}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {!cleared && !row.reversed_by_journal_id && !isReadOnlyRole && (
                            <button
                              type="button"
                              onClick={() => {
                                setClearingRow(row);
                                setClearAllocs([
                                  {
                                    account_code: '4010',
                                    amount_kes: (amtMinor / 100).toFixed(2),
                                    line_memo: row.memo,
                                  },
                                ]);
                              }}
                              className="text-emerald-700 font-semibold hover:underline"
                            >
                              Classify &amp; Clear
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {suspenseRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-500">
                        No open suspense entries.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
