import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  DollarSign,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  franchiseApi,
  type FranchiseInvoiceWithLines,
} from '../../lib/franchiseApi.ts';
import type {
  ConsolidatedFranchiseReport,
  FranchiseeRecord,
  FranchiseFeeScheduleRecord,
  FranchiseFeeType,
  FranchiseNetworkRecord,
} from '../../shared/franchise/engine.ts';

interface FranchiseConsoleProps {
  sessionToken: string;
  periodYm: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type FranchiseTab = 'network' | 'schedules' | 'invoices' | 'consolidated';

function fmtKesMinor(minor: number | null | undefined): string {
  const kes = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const FranchiseConsole: React.FC<FranchiseConsoleProps> = ({
  sessionToken,
  periodYm,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<FranchiseTab>('network');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [networks, setNetworks] = useState<FranchiseNetworkRecord[]>([]);
  const [franchisees, setFranchisees] = useState<FranchiseeRecord[]>([]);
  const [schedules, setSchedules] = useState<FranchiseFeeScheduleRecord[]>([]);
  const [invoices, setInvoices] = useState<FranchiseInvoiceWithLines[]>([]);
  const [report, setReport] = useState<ConsolidatedFranchiseReport | null>(null);

  // Franchisee Form
  const [frCode, setFrCode] = useState('');
  const [frName, setFrName] = useState('');
  const [frTerritory, setFrTerritory] = useState('');
  const [frContact, setFrContact] = useState('');

  // Fee Schedule Form
  const [schedCode, setSchedCode] = useState('');
  const [schedName, setSchedName] = useState('');
  const [schedType, setSchedType] = useState<FranchiseFeeType>('ROYALTY_PCT_REVENUE');
  const [schedRatePct, setSchedRatePct] = useState('5');
  const [schedFixedKes, setSchedFixedKes] = useState('0');
  const [schedFrom, setSchedFrom] = useState('2026-01-01');
  const [schedVerified, setSchedVerified] = useState(true);

  // Generate Royalty Invoice Form
  const [invFranchiseeId, setInvFranchiseeId] = useState('');
  const [invPeriod, setInvPeriod] = useState(periodYm);
  const [invSalesKes, setInvSalesKes] = useState('500000');
  const [invSubmitWorkflow, setInvSubmitWorkflow] = useState(false);
  const [payMethod, setPayMethod] = useState<'bank_transfer' | 'mpesa' | 'cash'>('bank_transfer');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, rep] = await Promise.all([
        franchiseApi.getOverview(sessionToken),
        franchiseApi.getConsolidatedReport({ period_ym: invPeriod || undefined }, sessionToken),
      ]);
      setNetworks(ov.networks || []);
      setFranchisees(ov.franchisees || []);
      setSchedules(ov.schedules || []);
      setInvoices(ov.invoices || []);
      setReport(rep.report || null);
      if (!invFranchiseeId && (ov.franchisees || []).length > 0) {
        setInvFranchiseeId(ov.franchisees[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load franchise data', 'err');
    } finally {
      setLoading(false);
    }
  }, [invFranchiseeId, invPeriod, onNotify, sessionToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveFranchisee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!frCode.trim() || !frName.trim()) return;
    setBusy(true);
    try {
      const res = await franchiseApi.saveFranchisee(
        {
          network_id: networks[0]?.id,
          franchisee_code: frCode.trim(),
          franchisee_name: frName.trim(),
          territory: frTerritory.trim() || undefined,
          contact_name: frContact.trim() || undefined,
          status: 'ACTIVE',
        },
        sessionToken
      );
      setFrCode('');
      setFrName('');
      setFrTerritory('');
      setFrContact('');
      setInvFranchiseeId(res.franchisee.id);
      onNotify(`Franchisee ${res.franchisee.franchisee_name} saved.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save franchisee', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedCode.trim() || !schedName.trim()) return;
    setBusy(true);
    try {
      await franchiseApi.saveFeeSchedule(
        {
          network_id: networks[0]?.id,
          schedule_code: schedCode.trim(),
          name: schedName.trim(),
          fee_type: schedType,
          rate_bps:
            schedType === 'ROYALTY_PCT_REVENUE' || schedType === 'MARKETING_FUND_PCT'
              ? Math.max(0, Math.round(Number(schedRatePct || 0) * 100))
              : 0,
          fixed_amount_minor: Math.max(0, Math.round(Number(schedFixedKes || 0) * 100)),
          effective_from: schedFrom || '2026-01-01',
          verification_status: schedVerified ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          active: true,
        },
        sessionToken
      );
      setSchedCode('');
      setSchedName('');
      onNotify('Effective-dated royalty/fee schedule saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save schedule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invFranchiseeId) return;
    setBusy(true);
    try {
      const res = await franchiseApi.generateInvoice(
        {
          franchisee_id: invFranchiseeId,
          period_ym: invPeriod,
          reported_sales_minor: Math.max(0, Math.round(Number(invSalesKes || 0) * 100)),
          submit_for_approval: invSubmitWorkflow,
        },
        sessionToken
      );
      onNotify(
        `Royalty invoice ${res.invoice.invoice_no} generated (${res.invoice.status}).`,
        'ok'
      );
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to generate royalty invoice', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueInvoice = async (invoiceId: string) => {
    setBusy(true);
    try {
      const res = await franchiseApi.issueInvoice(invoiceId, sessionToken);
      onNotify(
        `Invoice ${res.invoice.invoice_no} issued · GL Journal ${res.journal_id || 'posted'}.`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to issue invoice', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePayInvoice = async (invoiceId: string) => {
    setBusy(true);
    try {
      const res = await franchiseApi.payInvoice(
        invoiceId,
        { payment_method: payMethod },
        sessionToken
      );
      onNotify(
        `Invoice ${res.invoice.invoice_no} settled (${res.invoice.status}) · Journal ${res.journal_id || 'posted'}.`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record payment', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Franchise Management: Franchisor, Franchisees, Royalties &amp; Consolidation
          </h3>
          <p className="text-xs text-slate-500">
            Effective-dated royalty &amp; brand fee schedules, workflow-gated royalty invoices (1130/4035 GL), and consolidated network reporting.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'network', label: `Network & Franchisees (${franchisees.length})`, icon: Building2 },
            { id: 'schedules', label: `Fee Schedules (${schedules.length})`, icon: ShieldAlert },
            { id: 'invoices', label: `Royalty Invoices (${invoices.length})`, icon: FileSpreadsheet },
            { id: 'consolidated', label: 'Consolidated Report', icon: TrendingUp },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border flex items-center gap-1.5 ${
                tab === item.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: FRANCHISEES */}
      {tab === 'network' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {!isReadOnlyRole && (
            <Allow need="branches.manage"><form
              onSubmit={handleSaveFranchisee}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
            >
              <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" /> Add Franchisee
              </h4>
              <input
                type="text"
                placeholder="Franchisee Code (e.g. NBO-WEST)"
                value={frCode}
                onChange={(e) => setFrCode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                required
              />
              <input
                type="text"
                placeholder="Franchisee Name"
                value={frName}
                onChange={(e) => setFrName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                required
              />
              <input
                type="text"
                placeholder="Territory (e.g. Westlands, Nairobi)"
                value={frTerritory}
                onChange={(e) => setFrTerritory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
              <input
                type="text"
                placeholder="Primary Contact Name"
                value={frContact}
                onChange={(e) => setFrContact(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 rounded-lg bg-[#2EAB48] text-white text-xs font-bold hover:bg-[#248F3B] disabled:opacity-50"
              >
                Save Franchisee
              </button>
            </form></Allow>
          )}

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h4 className="text-xs font-bold text-slate-900">
              Franchise Network ({networks[0]?.name || 'Primary Network'})
            </h4>
            {franchisees.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No franchisees registered yet. Add your first franchisee outlet to generate royalty invoices.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {franchisees.map((fr) => (
                  <div key={fr.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900">
                        {fr.franchisee_name}{' '}
                        <span className="font-mono text-[10px] text-slate-500">
                          ({fr.franchisee_code})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Territory: {fr.territory || 'Unassigned'} · Contact: {fr.contact_name || '—'}
                      </p>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                      {fr.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: FEE SCHEDULES */}
      {tab === 'schedules' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {!isReadOnlyRole && (
            <Allow need="branches.manage"><form
              onSubmit={handleSaveSchedule}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
            >
              <h4 className="text-xs font-bold text-slate-900">
                Add Effective-Dated Royalty / Fee Schedule
              </h4>
              <input
                type="text"
                placeholder="Schedule Code (e.g. ROY_2026)"
                value={schedCode}
                onChange={(e) => setSchedCode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                required
              />
              <input
                type="text"
                placeholder="Schedule Name"
                value={schedName}
                onChange={(e) => setSchedName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                required
              />
              <MazeSelect
                value={schedType}
                onChange={(e) => setSchedType(e.target.value as FranchiseFeeType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="ROYALTY_PCT_REVENUE">Royalty (% of Revenue)</option>
                <option value="MARKETING_FUND_PCT">Marketing Fund (% of Revenue)</option>
                <option value="FIXED_MONTHLY_FEE">Fixed Monthly Fee (KES)</option>
                <option value="TECH_FEE">POS / ERP Tech Fee (KES)</option>
                <option value="INITIAL_FRANCHISE_FEE">Initial Franchise Fee (KES)</option>
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.01"
                  placeholder="Rate %"
                  value={schedRatePct}
                  onChange={(e) => setSchedRatePct(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Fixed KES"
                  value={schedFixedKes}
                  onChange={(e) => setSchedFixedKes(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>
              <input
                type="date"
                value={schedFrom}
                onChange={(e) => setSchedFrom(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={schedVerified}
                  onChange={(e) => setSchedVerified(e.target.checked)}
                />
                Mark Verified (uncheck for NEEDS_VERIFICATION)
              </label>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 rounded-lg bg-[#2EAB48] text-white text-xs font-bold hover:bg-[#248F3B] disabled:opacity-50"
              >
                Save Schedule
              </button>
            </form></Allow>
          )}

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h4 className="text-xs font-bold text-slate-900">Active &amp; Historical Fee Schedules</h4>
            <div className="divide-y divide-slate-100">
              {schedules.map((s) => (
                <div key={s.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900">{s.name}</span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          s.verification_status === 'VERIFIED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {s.verification_status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {s.schedule_code} · {s.fee_type} · Rate: {(s.rate_bps / 100).toFixed(2)}% · Fixed:{' '}
                      {fmtKesMinor(s.fixed_amount_minor)} · Effective from {s.effective_from}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ROYALTY INVOICES */}
      {tab === 'invoices' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <Allow need="purchases.create"><form
              onSubmit={handleGenerateInvoice}
              className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Franchisee
                </label>
                <MazeSelect
                  value={invFranchiseeId}
                  onChange={(e) => setInvFranchiseeId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  required
                >
                  <option value="">Select franchisee...</option>
                  {franchisees.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.franchisee_name} ({f.franchisee_code})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Period (YYYY-MM)
                </label>
                <input
                  type="text"
                  value={invPeriod}
                  onChange={(e) => setInvPeriod(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Reported Sales (KES)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={invSalesKes}
                  onChange={(e) => setInvSalesKes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 pb-2">
                <input
                  type="checkbox"
                  checked={invSubmitWorkflow}
                  onChange={(e) => setInvSubmitWorkflow(e.target.checked)}
                />
                Route via Approval Workflow
              </label>
              <button
                type="submit"
                disabled={busy || !invFranchiseeId}
                className="py-2 px-4 rounded-lg bg-[#2EAB48] text-white text-xs font-bold hover:bg-[#248F3B] disabled:opacity-50"
              >
                Generate Royalty Invoice
              </button>
            </form></Allow>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-900">Royalty &amp; Franchise Fee Invoices</h4>
              <MazeSelect
                value={payMethod}
                onChange={(e) =>
                  setPayMethod(e.target.value as 'bank_transfer' | 'mpesa' | 'cash')
                }
                className="px-2.5 py-1 rounded border border-slate-200 text-xs bg-white"
              >
                <option value="bank_transfer">Settle via Bank Transfer</option>
                <option value="mpesa">Settle via M-Pesa</option>
                <option value="cash">Settle via Cash</option>
              </MazeSelect>
            </div>

            {invoices.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No royalty invoices generated yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {invoices.map((inv) => {
                  const canIssue = inv.status === 'DRAFT' || inv.status === 'APPROVED';
                  const canPay = inv.status === 'ISSUED' || inv.status === 'PARTIAL';
                  return (
                    <div
                      key={inv.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900">{inv.invoice_no}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                            {inv.status}
                          </span>
                          {inv.issue_journal_id && (
                            <span className="text-[10px] font-mono text-emerald-700">
                              GL: {inv.issue_journal_id}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Period {inv.period_ym} · Reported Sales: {fmtKesMinor(inv.reported_sales_minor)} ·
                          Invoice Total: <strong className="text-slate-900">{fmtKesMinor(inv.total_minor)}</strong> ·
                          Paid: {fmtKesMinor(inv.paid_minor)}
                        </p>
                      </div>

                      {!isReadOnlyRole && (
                        <div className="flex items-center gap-2">
                          {canIssue && (
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleIssueInvoice(inv.id)}
                              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> Issue &amp; Post GL
                            </button></Allow>
                          )}
                          {canPay && (
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handlePayInvoice(inv.id)}
                              className="px-3 py-1.5 rounded-lg bg-[#2EAB48] text-white text-xs font-bold hover:bg-[#248F3B] flex items-center gap-1"
                            >
                              <DollarSign className="w-3.5 h-3.5" /> Record Settlement
                            </button></Allow>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: CONSOLIDATED REPORT */}
      {tab === 'consolidated' && report && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] text-slate-500">Active Franchisees</p>
              <p className="text-lg font-bold text-slate-900">
                {report.totals.active_franchisees} / {report.totals.total_franchisees}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] text-slate-500">Reported Network Sales</p>
              <p className="text-lg font-mono font-bold text-slate-900">
                {fmtKesMinor(report.totals.reported_sales_minor)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] text-slate-500">Total Royalties &amp; Fees Billed</p>
              <p className="text-lg font-mono font-bold text-slate-900">
                {fmtKesMinor(report.totals.billed_total_minor)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] text-slate-500">Collected / Outstanding</p>
              <p className="text-sm font-mono font-bold text-emerald-700">
                {fmtKesMinor(report.totals.collected_minor)} collected
              </p>
              <p className="text-[11px] font-mono text-amber-700">
                {fmtKesMinor(report.totals.outstanding_minor)} open ({(report.totals.collection_rate_bps / 100).toFixed(1)}%)
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 font-bold">Franchisee</th>
                  <th className="px-3 py-2 font-bold">Territory</th>
                  <th className="px-3 py-2 font-bold text-right">Reported Sales</th>
                  <th className="px-3 py-2 font-bold text-right">Billed Total</th>
                  <th className="px-3 py-2 font-bold text-right">Collected</th>
                  <th className="px-3 py-2 font-bold text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.by_franchisee.map((row) => (
                  <tr key={row.franchisee_id}>
                    <td className="px-3 py-2 font-semibold text-slate-900">
                      {row.franchisee_name} ({row.franchisee_code})
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.territory || '—'}</td>
                    <td className="px-3 py-2 text-right font-mono">
                      {fmtKesMinor(row.reported_sales_minor)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {fmtKesMinor(row.billed_total_minor)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-emerald-700">
                      {fmtKesMinor(row.collected_minor)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-amber-700">
                      {fmtKesMinor(row.outstanding_minor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
