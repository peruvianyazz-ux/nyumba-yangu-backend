import { MazeSelect } from './MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { exportAdminSaasErpExcel } from '../lib/erpExports.ts';
import { PlatformSaasMetricsSection } from './admin/PlatformSaasMetricsSection.tsx';
import type { AdminSaasErpResponse } from '../shared/types.ts';

interface AdminSaasErpPanelProps {
  sessionToken: string | null;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

type StatementTab = 'pnl' | 'balance_sheet' | 'trial_balance';

function currentPeriodYm(): string {
  return new Date().toISOString().slice(0, 7);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function fmtKes(n: number): string {
  return Number(n || 0).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

const EXPENSE_ACCOUNT_LABELS: Record<'5210' | '5220' | '5230', string> = {
  '5210': '5210 · Infrastructure & API Costs',
  '5220': '5220 · Field Agent Commissions & Acquisition',
  '5230': '5230 · Admin & Operating Expenses',
};

export const AdminSaasErpPanel: React.FC<AdminSaasErpPanelProps> = ({
  sessionToken,
  onNotify,
}) => {
  const [periodYm, setPeriodYm] = useState<string>(currentPeriodYm);
  const [erp, setErp] = useState<AdminSaasErpResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statementTab, setStatementTab] = useState<StatementTab>('pnl');

  // Record Platform Expense form state
  const [categoryCode, setCategoryCode] = useState<'5210' | '5220' | '5230'>('5210');
  const [title, setTitle] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [amountKes, setAmountKes] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayIso);
  const [paymentMethod, setPaymentMethod] = useState('mpesa_b2b');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [submittingExpense, setSubmittingExpense] = useState(false);

  const loadErp = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.adminGetSaasErpSummary(sessionToken, periodYm);
      setErp(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load SaaS ERP ledger';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, [periodYm, sessionToken]);

  useEffect(() => {
    void loadErp();
  }, [loadErp]);

  const handleRecordExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(amountKes);
    if (!title.trim()) {
      onNotify?.('Enter an expense description before posting.', 'err');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      onNotify?.('Enter a valid KES amount greater than zero.', 'err');
      return;
    }
    setSubmittingExpense(true);
    try {
      await api.adminCreateSaasExpense(sessionToken, {
        category_code: categoryCode,
        title: title.trim(),
        vendor_name: vendorName.trim() || undefined,
        amount_kes: numericAmount,
        expense_date: expenseDate || undefined,
        payment_method: paymentMethod,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      setTitle('');
      setVendorName('');
      setAmountKes('');
      setReference('');
      setNotes('');
      onNotify?.('Platform expense posted to double-entry SaaS ledger.', 'ok');
      await loadErp();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to record platform expense', 'err');
    } finally {
      setSubmittingExpense(false);
    }
  };

  const handleExportWorkbook = () => {
    if (!erp) return;
    try {
      exportAdminSaasErpExcel(erp);
      onNotify?.(`Exported maze-admin-saas-erp-${erp.period_ym}.xlsx`, 'ok');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Excel export failed', 'err');
    }
  };

  if (loading && !erp) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 flex items-center justify-between gap-3">
          <div className="h-5 w-56 bg-slate-100 rounded" />
          <div className="h-9 w-44 bg-slate-100 rounded-lg" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="rounded-xl border border-slate-200 bg-white p-4 h-28" />
          ))}
        </div>
      </div>
    );
  }

  if (errorMsg && !erp) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Unable to load Platform SaaS ERP</h3>
            <p className="text-xs text-slate-600 mt-0.5">{errorMsg}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadErp()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  if (!erp) return null;

  const { revenue_streams, expense_totals, saas_unit_economics, statements, expenses } = erp;
  const pnl = statements.profit_and_loss;
  const bs = statements.balance_sheet;
  const tb = statements.trial_balance;

  const runwayDisplay =
    saas_unit_economics.platform_runway_months === null
      ? 'Profitable / Zero Burn'
      : `${saas_unit_economics.platform_runway_months.toFixed(1)} mo`;

  return (
    <div className="space-y-5">
      {/* Toolbar Header */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Maze Platform Double-Entry SaaS ERP
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Period {erp.period_ym} · IFRS-for-SMEs general ledger across subscriptions, marketplace sync, eTIMS add-ons, ads, and 4045 affiliate fees
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
            <span className="whitespace-nowrap">Period</span>
            <input
              type="month"
              value={periodYm}
              onChange={(e) => setPeriodYm(e.target.value || currentPeriodYm())}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900"
            />
          </label>
          <button
            type="button"
            onClick={() => void loadErp()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleExportWorkbook}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export .xlsx
          </button>
        </div>
      </div>

      {/* 4 Platform Liquidity & Unit Economics KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Platform Cash Balance</p>
          <p className="mt-1.5 text-2xl font-mono font-bold text-slate-900">
            KES {fmtKes(saas_unit_economics.platform_cash_balance_kes)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Closing cash &amp; M-Pesa settlement accounts
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Monthly Operating Burn</p>
          <p className="mt-1.5 text-2xl font-mono font-bold text-slate-900">
            KES {fmtKes(saas_unit_economics.monthly_burn_kes)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Net monthly outflow across 5210, 5220 &amp; 5230
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Platform Cash Runway</p>
          <p
            className={`mt-1.5 text-2xl font-mono font-bold ${
              saas_unit_economics.platform_runway_months === null ||
              saas_unit_economics.platform_runway_months >= 6
                ? 'text-emerald-700'
                : 'text-amber-700'
            }`}
          >
            {runwayDisplay}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Cash balance divided by monthly net burn
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Overall Churn &amp; Avg LTV</p>
          <p className="mt-1.5 text-2xl font-mono font-bold text-slate-900">
            {saas_unit_economics.overall_churn_rate_pct.toFixed(1)}%
            <span className="text-sm font-normal text-slate-400"> · </span>
            <span className="text-lg">KES {fmtKes(saas_unit_economics.avg_ltv_kes)}</span>
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Paid vendor churn rate and lifetime value
          </p>
        </div>
      </div>

      {/* Platform SaaS Metrics: MRR, ARR, Growth, CAC/LTV, GRR/NRR, Cohorts & Renewal Probability */}
      {erp.platform_metrics && (
        <PlatformSaasMetricsSection metrics={erp.platform_metrics} />
      )}

      {/* 6 SaaS Revenue & Deferred Liability Stream Cards */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              SaaS Revenue Streams &amp; Deferred Liability
            </h4>
            <p className="text-xs text-slate-500">
              Recognized platform income accounts (4010–4045) alongside unearned annual subscription balance (2310)
            </p>
          </div>
          <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
            Period Net Profit: KES {fmtKes(pnl.net_profit_kes)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 tabular-nums">
          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <p className="text-xs text-slate-500 font-mono">4010 · POS Subscription MRR</p>
            <p className="mt-1 text-lg font-mono font-bold text-slate-900">
              KES {fmtKes(revenue_streams.pos_subscription_mrr_kes)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <p className="text-xs text-slate-500 font-mono">4020 · Marketplace Sync Revenue</p>
            <p className="mt-1 text-lg font-mono font-bold text-slate-900">
              KES {fmtKes(revenue_streams.marketplace_sync_revenue_kes)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <p className="text-xs text-slate-500 font-mono">4030 · KRA eTIMS Add-On Revenue</p>
            <p className="mt-1 text-lg font-mono font-bold text-slate-900">
              KES {fmtKes(revenue_streams.etims_addon_revenue_kes)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <p className="text-xs text-slate-500 font-mono">4040 · Ad &amp; Event Promo Revenue</p>
            <p className="mt-1 text-lg font-mono font-bold text-slate-900">
              KES {fmtKes(revenue_streams.ad_event_promo_revenue_kes)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <p className="text-xs text-slate-500 font-mono">4045 · Affiliate Commission Revenue</p>
            <p className="mt-1 text-lg font-mono font-bold text-emerald-700">
              KES {fmtKes(revenue_streams.affiliate_commission_revenue_4045_kes)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <p className="text-xs text-slate-500 font-mono">2310 · Deferred Subscription Liability</p>
            <p className="mt-1 text-lg font-mono font-bold text-amber-700">
              KES {fmtKes(revenue_streams.deferred_subscription_liability_kes)}
            </p>
          </div>
        </div>
      </div>

      {/* Platform Operating Expenses & Posting Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-4">
          <div>
            <h4 className="text-sm font-bold text-slate-900">Record Platform Expense</h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Posts balanced debit to OPEX (5210/5220/5230) and credit to Platform Cash.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 tabular-nums">
            <div className="rounded-lg border border-slate-200 p-2.5">
              <p className="text-[11px] font-mono text-slate-500">5210 Infra</p>
              <p className="text-sm font-mono font-bold text-slate-900 mt-0.5">
                {fmtKes(expense_totals.infra_api_5210_kes)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-2.5">
              <p className="text-[11px] font-mono text-slate-500">5220 Agents</p>
              <p className="text-sm font-mono font-bold text-slate-900 mt-0.5">
                {fmtKes(expense_totals.agent_commissions_5220_kes)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-2.5">
              <p className="text-[11px] font-mono text-slate-500">5230 Admin</p>
              <p className="text-sm font-mono font-bold text-slate-900 mt-0.5">
                {fmtKes(expense_totals.admin_opex_5230_kes)}
              </p>
            </div>
          </div>

          <form onSubmit={handleRecordExpense} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Expense Account
              </label>
              <MazeSelect
                value={categoryCode}
                onChange={(e) => setCategoryCode(e.target.value as '5210' | '5220' | '5230')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="5210">{EXPENSE_ACCOUNT_LABELS['5210']}</option>
                <option value="5220">{EXPENSE_ACCOUNT_LABELS['5220']}</option>
                <option value="5230">{EXPENSE_ACCOUNT_LABELS['5230']}</option>
              </MazeSelect>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Description
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Cloudflare Workers / Field Commission"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Payee / Vendor
                </label>
                <input
                  type="text"
                  value={vendorName}
                  onChange={(e) => setVendorName(e.target.value)}
                  placeholder="Safaricom Daraja / Agent"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Amount (KES)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  step="0.01"
                  value={amountKes}
                  onChange={(e) => setAmountKes(e.target.value)}
                  placeholder="2500"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Method
                </label>
                <MazeSelect
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="mpesa_b2b">M-Pesa B2B / B2C</option>
                  <option value="bank_eft">Bank EFT / RTGS</option>
                  <option value="card">Corporate Card</option>
                  <option value="cash">Petty Cash</option>
                </MazeSelect>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reference
                </label>
                <input
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="Invoice / Receipt #"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional audit memo"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submittingExpense}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {submittingExpense ? 'Posting Expense...' : 'Post Platform Expense'}
            </button>
          </form>
        </div>

        {/* Platform Expense Audit Table */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Platform Expense Audit Register ({expenses.length})
              </h4>
              <p className="text-xs text-slate-500">
                Chronological platform infrastructure, agent commission, and administrative postings
              </p>
            </div>
          </div>

          {expenses.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center">
              <p className="text-xs font-medium text-slate-700">
                No platform expenses recorded for this period yet.
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Submit the form on the left to post your first infrastructure, agent commission, or OPEX entry.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500 font-semibold">
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Description &amp; Payee</th>
                    <th className="py-2 pr-3">Method / Ref</th>
                    <th className="py-2 text-right">Amount (KES)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">
                        {exp.expense_date}
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {exp.category_code}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-900">
                        <div className="font-medium">{exp.title}</div>
                        {(exp.vendor_name || exp.notes) && (
                          <div className="text-[11px] text-slate-500">
                            {[exp.vendor_name, exp.notes].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">
                        <span>{exp.payment_method}</span>
                        {exp.reference && (
                          <span className="font-mono text-slate-400"> · {exp.reference}</span>
                        )}
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {fmtKes(exp.amount_kes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* SaaS IFRS Financial Statements */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Platform IFRS Financial Statements
            </h4>
            <p className="text-xs text-slate-500">
              Derived directly from the incremental account balance rollup table for {erp.period_ym}
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {[
              { id: 'pnl' as const, label: 'Profit & Loss' },
              { id: 'balance_sheet' as const, label: 'Balance Sheet' },
              { id: 'trial_balance' as const, label: 'Trial Balance' },
            ].map((tabItem) => (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => setStatementTab(tabItem.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statementTab === tabItem.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tabItem.label}
              </button>
            ))}
          </div>
        </div>

        {statementTab === 'pnl' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500 font-semibold">
                  <th className="py-2 pr-3">Code</th>
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 text-right">Amount (KES)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pnl.revenue_lines.map((line) => (
                  <tr key={line.account_code} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-mono text-slate-600">{line.account_code}</td>
                    <td className="py-2 pr-3 text-slate-900 font-medium">{line.name}</td>
                    <td className="py-2 pr-3 text-slate-500">Revenue</td>
                    <td className="py-2 text-right font-mono text-emerald-700 font-semibold">
                      {fmtKes(line.balance)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <td colSpan={3} className="py-2 pr-3 text-slate-800">
                    Total Platform Revenue
                  </td>
                  <td className="py-2 text-right font-mono text-slate-900">
                    {fmtKes(pnl.total_revenue_kes)}
                  </td>
                </tr>
                {pnl.expense_lines.map((line) => (
                  <tr key={line.account_code} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-mono text-slate-600">{line.account_code}</td>
                    <td className="py-2 pr-3 text-slate-900 font-medium">{line.name}</td>
                    <td className="py-2 pr-3 text-slate-500">Operating Expense</td>
                    <td className="py-2 text-right font-mono text-slate-800">
                      ({fmtKes(line.balance)})
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold">
                  <td colSpan={3} className="py-2.5 pr-3 text-slate-900">
                    Net Platform Surplus / (Deficit)
                  </td>
                  <td
                    className={`py-2.5 text-right font-mono ${
                      pnl.net_profit_kes >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    KES {fmtKes(pnl.net_profit_kes)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {statementTab === 'balance_sheet' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600">
                Accounting Equation Check (Assets = Liabilities + Equity)
              </span>
              <span
                className={`inline-flex items-center gap-1.5 font-semibold ${
                  bs.balanced ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {bs.balanced ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5" />
                )}
                {bs.balanced
                  ? 'Balanced'
                  : `Out of balance by KES ${fmtKes(bs.imbalance_kes)}`}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500 font-semibold">
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Account</th>
                    <th className="py-2 pr-3">Section</th>
                    <th className="py-2 text-right">Balance (KES)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bs.asset_lines.map((line) => (
                    <tr key={line.account_code} className="hover:bg-slate-50">
                      <td className="py-2 pr-3 font-mono text-slate-600">{line.account_code}</td>
                      <td className="py-2 pr-3 text-slate-900 font-medium">{line.name}</td>
                      <td className="py-2 pr-3 text-slate-500">Asset</td>
                      <td className="py-2 text-right font-mono text-slate-900">
                        {fmtKes(line.balance)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-semibold">
                    <td colSpan={3} className="py-2 pr-3 text-slate-800">Total Assets</td>
                    <td className="py-2 text-right font-mono text-slate-900">
                      {fmtKes(bs.total_assets_kes)}
                    </td>
                  </tr>
                  {bs.liability_lines.map((line) => (
                    <tr key={line.account_code} className="hover:bg-slate-50">
                      <td className="py-2 pr-3 font-mono text-slate-600">{line.account_code}</td>
                      <td className="py-2 pr-3 text-slate-900 font-medium">{line.name}</td>
                      <td className="py-2 pr-3 text-slate-500">Liability</td>
                      <td className="py-2 text-right font-mono text-slate-900">
                        {fmtKes(line.balance)}
                      </td>
                    </tr>
                  ))}
                  {bs.equity_lines.map((line) => (
                    <tr key={line.account_code} className="hover:bg-slate-50">
                      <td className="py-2 pr-3 font-mono text-slate-600">{line.account_code}</td>
                      <td className="py-2 pr-3 text-slate-900 font-medium">{line.name}</td>
                      <td className="py-2 pr-3 text-slate-500">Equity</td>
                      <td className="py-2 text-right font-mono text-slate-900">
                        {fmtKes(line.balance)}
                      </td>
                    </tr>
                  ))}
                  <tr className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-mono text-slate-600">3099</td>
                    <td className="py-2 pr-3 text-slate-900 font-medium">
                      Retained &amp; Current Period Earnings
                    </td>
                    <td className="py-2 pr-3 text-slate-500">Equity</td>
                    <td className="py-2 text-right font-mono text-slate-900">
                      {fmtKes(bs.retained_current_earnings_kes)}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold">
                    <td colSpan={3} className="py-2.5 pr-3 text-slate-900">
                      Total Liabilities &amp; Equity
                    </td>
                    <td className="py-2.5 text-right font-mono text-slate-900">
                      {fmtKes(bs.total_liabilities_kes + bs.total_equity_kes)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {statementTab === 'trial_balance' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600">
                Double-Entry Parity Check (Total Debits = Total Credits)
              </span>
              <span
                className={`inline-flex items-center gap-1.5 font-semibold ${
                  tb.balanced ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {tb.balanced ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5" />
                )}
                {tb.balanced ? 'Trial Balance Reconciled' : 'Imbalance Detected'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500 font-semibold">
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Account</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3 text-right">Debit (KES)</th>
                    <th className="py-2 pr-3 text-right">Credit (KES)</th>
                    <th className="py-2 text-right">Net Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tb.lines.map((line) => (
                    <tr key={line.account_code} className="hover:bg-slate-50">
                      <td className="py-2 pr-3 font-mono text-slate-600">{line.account_code}</td>
                      <td className="py-2 pr-3 text-slate-900 font-medium">{line.name}</td>
                      <td className="py-2 pr-3 text-slate-500">{line.account_type}</td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-800">
                        {fmtKes(line.debit_total)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-800">
                        {fmtKes(line.credit_total)}
                      </td>
                      <td className="py-2 text-right font-mono font-semibold text-slate-900">
                        {fmtKes(line.balance)}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold">
                    <td colSpan={3} className="py-2.5 pr-3 text-slate-900">Totals</td>
                    <td className="py-2.5 pr-3 text-right font-mono text-slate-900">
                      {fmtKes(tb.total_debits_kes)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono text-slate-900">
                      {fmtKes(tb.total_credits_kes)}
                    </td>
                    <td className="py-2.5 text-right font-mono text-emerald-700">
                      {tb.balanced ? '0.00' : fmtKes(tb.total_debits_kes - tb.total_credits_kes)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Vertical Churn & LTV Unit Economics Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div>
          <h4 className="text-sm font-bold text-slate-900">
            Vertical Churn &amp; LTV Unit Economics (All Active Business Types)
          </h4>
          <p className="text-xs text-slate-500">
            Retention, paid conversion, and estimated lifetime value segmented by Kenyan business vertical
          </p>
        </div>

        {saas_unit_economics.churn_by_business_type.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            No vendor vertical cohort records available yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500 font-semibold">
                  <th className="py-2 pr-3">Business Vertical</th>
                  <th className="py-2 pr-3 text-right">Total Shops</th>
                  <th className="py-2 pr-3 text-right">Active Paid</th>
                  <th className="py-2 pr-3 text-right">Churned / Downgraded</th>
                  <th className="py-2 pr-3 text-right">Churn Rate</th>
                  <th className="py-2 text-right">Estimated LTV (KES)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {saas_unit_economics.churn_by_business_type.map((row) => (
                  <tr key={row.business_type} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-medium text-slate-900 capitalize">
                      {row.business_type.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono text-slate-700">
                      {row.total_vendors}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono text-emerald-700 font-semibold">
                      {row.active_paid}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono text-slate-700">
                      {row.churned_or_downgraded}
                    </td>
                    <td
                      className={`py-2 pr-3 text-right font-mono font-semibold ${
                        row.churn_pct > 20 ? 'text-amber-700' : 'text-slate-800'
                      }`}
                    >
                      {row.churn_pct.toFixed(1)}%
                    </td>
                    <td className="py-2 text-right font-mono font-semibold text-slate-900">
                      KES {fmtKes(row.ltv_kes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
