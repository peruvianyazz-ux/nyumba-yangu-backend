import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Coins,
  Globe2,
  Landmark,
  RefreshCw,
  Scale,
  TrendingUp,
} from 'lucide-react';
import {
  treasuryFxApi,
  type TreasuryFxOverviewResponse,
} from '../../lib/treasuryFxApi.ts';
import {
  microsToRate,
  type ConsolidatedStatementResult,
  type FxRateType,
  type IntercompanyTxKind,
  type VerificationStatus,
} from '../../shared/treasuryFx/engine.ts';
import type { CoaAccount } from '../../shared/types.ts';

interface TreasuryFxConsoleProps {
  sessionToken: string;
  shopName: string;
  periodYm: string;
  coa: CoaAccount[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type SubTab = 'treasury' | 'currencies_rates' | 'fx_reval' | 'consolidation';

function fmtMinor(minor: number | null | undefined, currency = 'KES'): string {
  const val = Math.trunc(Number(minor || 0)) / 100;
  return `${currency} ${val.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function toMinor(val: string): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export const TreasuryFxConsole: React.FC<TreasuryFxConsoleProps> = ({
  sessionToken,
  shopName,
  periodYm,
  coa,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('treasury');
  const [overview, setOverview] = useState<TreasuryFxOverviewResponse | null>(null);
  const [consolidated, setConsolidated] = useState<ConsolidatedStatementResult | null>(null);
  const [presCurOverride, setPresCurOverride] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Treasury Account Form
  const [tAcctName, setTAcctName] = useState('');
  const [tAcctCode, setTAcctCode] = useState('1030');
  const [tAcctKind, setTAcctKind] = useState<'CASH' | 'MPESA' | 'BANK' | 'FX_WALLET'>('BANK');
  const [tAcctCurrency, setTAcctCurrency] = useState('USD');
  const [tAcctBalance, setTAcctBalance] = useState('0');
  const [tAcctInst, setTAcctInst] = useState('');

  // Liquidity Item Form
  const [liqDir, setLiqDir] = useState<'INFLOW' | 'OUTFLOW'>('INFLOW');
  const [liqCat, setLiqCat] = useState('AR_COLLECTION');
  const [liqParty, setLiqParty] = useState('');
  const [liqDue, setLiqDue] = useState(() => new Date().toISOString().slice(0, 10));
  const [liqCur, setLiqCur] = useState('KES');
  const [liqAmt, setLiqAmt] = useState('');

  // Entity Currency Form
  const [entId, setEntId] = useState('');
  const [entLegalName, setEntLegalName] = useState('');
  const [entFuncCur, setEntFuncCur] = useState('KES');
  const [entPresCur, setEntPresCur] = useState('KES');
  const [entOwnPct, setEntOwnPct] = useState('100');

  // FX Rate Form
  const [rateBase, setRateBase] = useState('USD');
  const [rateQuote, setRateQuote] = useState('KES');
  const [rateVal, setRateVal] = useState('');
  const [rateType, setRateType] = useState<FxRateType>('SPOT');
  const [rateEffFrom, setRateEffFrom] = useState(() => `${periodYm}-01`);
  const [rateStatus, setRateStatus] = useState<VerificationStatus>('VERIFIED');
  const [rateNote, setRateNote] = useState('');

  // FX Journal Form
  const [fxJDate, setFxJDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [fxJCur, setFxJCur] = useState('USD');
  const [fxJRate, setFxJRate] = useState('');
  const [fxJDrAcct, setFxJDrAcct] = useState('1030');
  const [fxJCrAcct, setFxJCrAcct] = useState('4010');
  const [fxJAmt, setFxJAmt] = useState('');
  const [fxJMemo, setFxJMemo] = useState('');

  // Realised FX Settlement Form
  const [settleDir, setSettleDir] = useState<'RECEIVABLE_COLLECTION' | 'PAYABLE_PAYMENT'>('RECEIVABLE_COLLECTION');
  const [settleCur, setSettleCur] = useState('USD');
  const [settleAmt, setSettleAmt] = useState('');
  const [settleBookedRate, setSettleBookedRate] = useState('');
  const [settleActualRate, setSettleActualRate] = useState('');
  const [settleCashAcct, setSettleCashAcct] = useState('1030');
  const [settlePartyAcct, setSettlePartyAcct] = useState('1100');

  // Month-End Revaluation Form
  const [revalDate, setRevalDate] = useState(() => `${periodYm}-28`);
  const [revalAcct, setRevalAcct] = useState('1030');
  const [revalCur, setRevalCur] = useState('USD');
  const [revalForeignBal, setRevalForeignBal] = useState('');
  const [revalCarryingBal, setRevalCarryingBal] = useState('');
  const [revalClosingRate, setRevalClosingRate] = useState('');

  // Intercompany Form
  const [icDate, setIcDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [icSrcEnt, setIcSrcEnt] = useState('');
  const [icDstEnt, setIcDstEnt] = useState('');
  const [icSrcBranch, setIcSrcBranch] = useState('main');
  const [icDstBranch, setIcDstBranch] = useState('main');
  const [icKind, setIcKind] = useState<IntercompanyTxKind>('FUND_TRANSFER');
  const [icCur, setIcCur] = useState('KES');
  const [icRate, setIcRate] = useState('1');
  const [icAmt, setIcAmt] = useState('');
  const [icDesc, setIcDesc] = useState('');
  const [icElim, setIcElim] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, cons] = await Promise.all([
        treasuryFxApi.getOverview(periodYm, sessionToken),
        treasuryFxApi.getConsolidated(periodYm, presCurOverride || undefined, sessionToken),
      ]);
      setOverview(ov);
      setConsolidated(cons.consolidated);
      if (!entId && ov.entities.length > 0) {
        setEntId(ov.entities[0].id);
        setEntFuncCur(ov.entities[0].functional_currency);
        setEntPresCur(ov.entities[0].presentation_currency);
        setEntOwnPct(String((ov.entities[0].ownership_bps / 100).toFixed(2)));
      }
      if (!icSrcEnt && ov.entities.length > 0) {
        setIcSrcEnt(ov.entities[0].id);
        setIcDstEnt(ov.entities[1]?.id || ov.entities[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Treasury & FX data.', 'err');
    } finally {
      setLoading(false);
    }
  }, [periodYm, presCurOverride, sessionToken, onNotify, entId, icSrcEnt]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAction = async (fn: () => Promise<void>, successMsg: string) => {
    if (isReadOnlyRole) {
      onNotify('Read-only role cannot modify Treasury or FX ledger.', 'err');
      return;
    }
    setBusy(true);
    try {
      await fn();
      onNotify(successMsg, 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Operation failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const cashCoaAccounts = coa.filter((c) => c.is_postable !== false && c.account_type === 'ASSET');
  const monetaryCoaAccounts = coa.filter(
    (c) => c.is_postable !== false && (c.account_type === 'ASSET' || c.account_type === 'LIABILITY')
  );
  const postableCoa = coa.filter((c) => c.is_postable !== false);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-[#2EAB48]" />
            <span>Treasury, Multi-Currency FX &amp; Consolidation — {shopName}</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Period {periodYm} · Group Presentation Currency:{' '}
            <span className="font-semibold text-slate-700">
              {consolidated?.presentation_currency || overview?.presentation_currency || 'KES'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'treasury', label: 'Treasury & Liquidity', icon: Landmark },
              { id: 'currencies_rates', label: 'Entity Currencies & FX Rates', icon: Coins },
              { id: 'fx_reval', label: 'FX Journals & Revaluation', icon: ArrowLeftRight },
              { id: 'consolidation', label: 'Intercompany & Consolidation', icon: Building2 },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* ---------------- TAB 1: TREASURY & LIQUIDITY ---------------- */}
      {subTab === 'treasury' && overview && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Total Group Cash &amp; Bank Position</p>
              <p className="text-xl font-mono font-bold text-slate-900 mt-1">
                {fmtMinor(overview.treasury.total_cash_presentation_minor, overview.treasury.presentation_currency)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Available: {fmtMinor(overview.treasury.total_available_presentation_minor, overview.treasury.presentation_currency)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Currency Holdings</p>
              <div className="mt-1.5 space-y-1">
                {overview.treasury.positions_by_currency.map((c) => (
                  <div key={c.currency} className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700">
                      {c.currency} ({c.account_count} acct)
                    </span>
                    <span className="font-mono text-slate-900">
                      {fmtMinor(c.total_foreign_minor, c.currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">30-Day Net Liquidity Outlook</p>
              <p className="text-xl font-mono font-bold text-slate-900 mt-1">
                {fmtMinor(
                  overview.treasury.liquidity_buckets[2]?.projected_closing_cash_minor ??
                    overview.treasury.total_cash_presentation_minor,
                  overview.treasury.presentation_currency
                )}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Includes open AR inflows, AP outflows &amp; scheduled items
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Cash &amp; Bank Positions Across Accounts and Currencies</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Account</th>
                    <th className="py-2 pr-3">Kind</th>
                    <th className="py-2 pr-3">GL Code</th>
                    <th className="py-2 pr-3">Currency</th>
                    <th className="py-2 pr-3 text-right">Stored FX Rate</th>
                    <th className="py-2 pr-3 text-right">Foreign Balance</th>
                    <th className="py-2 text-right">
                      {overview.treasury.presentation_currency} Equivalent
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {overview.treasury.positions_by_account.map((row) => (
                    <tr key={row.account.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-medium text-slate-900">
                        {row.account.account_name}
                        {row.account.institution_name ? (
                          <span className="text-slate-400"> · {row.account.institution_name}</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-slate-600">{row.account.account_kind}</td>
                      <td className="py-2 pr-3 font-mono text-slate-600">{row.account.account_code}</td>
                      <td className="py-2 pr-3 font-semibold text-slate-800">{row.account.currency}</td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-600">
                        {row.fx_rate_micros > 0 ? microsToRate(row.fx_rate_micros).toFixed(4) : 'MISSING'}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-900">
                        {fmtMinor(row.account.current_balance_minor, row.account.currency)}
                      </td>
                      <td className="py-2 text-right font-mono font-semibold text-slate-900">
                        {fmtMinor(row.presentation_balance_minor, overview.treasury.presentation_currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-[#2EAB48]" />
              <span>Short-Term Liquidity Table (0 – 90 Days)</span>
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Window</th>
                    <th className="py-2 pr-3 text-right">Opening Cash</th>
                    <th className="py-2 pr-3 text-right">Inflows</th>
                    <th className="py-2 pr-3 text-right">Outflows</th>
                    <th className="py-2 pr-3 text-right">Net Flow</th>
                    <th className="py-2 pr-3 text-right">Projected Closing</th>
                    <th className="py-2 text-right">Items</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.treasury.liquidity_buckets.map((b) => (
                    <tr key={b.bucket_key} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-medium text-slate-900">{b.label}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtMinor(b.opening_cash_minor, overview.treasury.presentation_currency)}</td>
                      <td className="py-2 pr-3 text-right font-mono text-emerald-700">+{fmtMinor(b.inflows_minor, overview.treasury.presentation_currency)}</td>
                      <td className="py-2 pr-3 text-right font-mono text-rose-700">-{fmtMinor(b.outflows_minor, overview.treasury.presentation_currency)}</td>
                      <td className="py-2 pr-3 text-right font-mono font-semibold">{fmtMinor(b.net_cash_flow_minor, overview.treasury.presentation_currency)}</td>
                      <td className="py-2 pr-3 text-right font-mono font-bold text-slate-900">{fmtMinor(b.projected_closing_cash_minor, overview.treasury.presentation_currency)}</td>
                      <td className="py-2 text-right text-slate-500">{b.item_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {!isReadOnlyRole && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">Register Treasury Account</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <input value={tAcctName} onChange={(e) => setTAcctName(e.target.value)} placeholder="Account name (e.g. KCB USD Call)" className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input value={tAcctInst} onChange={(e) => setTAcctInst(e.target.value)} placeholder="Bank / Institution" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <MazeSelect value={tAcctKind} onChange={(e) => setTAcctKind(e.target.value as 'CASH' | 'MPESA' | 'BANK' | 'FX_WALLET')} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                    <option value="BANK">Bank Account</option>
                    <option value="MPESA">M-Pesa Till/Paybill</option>
                    <option value="FX_WALLET">FX Currency Wallet</option>
                    <option value="CASH">Cash Drawer</option>
                  </MazeSelect>
                  <MazeSelect value={tAcctCode} onChange={(e) => setTAcctCode(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                    {cashCoaAccounts.map((c) => (
                      <option key={c.account_code} value={c.account_code}>{c.account_code} · {c.name}</option>
                    ))}
                  </MazeSelect>
                  <input value={tAcctCurrency} onChange={(e) => setTAcctCurrency(e.target.value.toUpperCase())} placeholder="Currency (KES/USD/EUR)" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.01" value={tAcctBalance} onChange={(e) => setTAcctBalance(e.target.value)} placeholder="Current Balance" className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200" />
                </div>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || !tAcctName.trim()}
                  onClick={() =>
                    void handleAction(async () => {
                      await treasuryFxApi.saveTreasuryAccount({
                        account_name: tAcctName.trim(),
                        account_code: tAcctCode,
                        institution_name: tAcctInst.trim() || undefined,
                        account_kind: tAcctKind,
                        currency: tAcctCurrency,
                        current_balance_minor: toMinor(tAcctBalance),
                        verification_status: 'VERIFIED',
                      }, sessionToken);
                      setTAcctName('');
                      setTAcctBalance('0');
                    }, 'Treasury account saved.')
                  }
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Save Treasury Account
                </button></Allow>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">Schedule Short-Term Liquidity Item</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <MazeSelect value={liqDir} onChange={(e) => setLiqDir(e.target.value as 'INFLOW' | 'OUTFLOW')} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                    <option value="INFLOW">Inflow</option>
                    <option value="OUTFLOW">Outflow</option>
                  </MazeSelect>
                  <MazeSelect value={liqCat} onChange={(e) => setLiqCat(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                    <option value="AR_COLLECTION">AR Collection</option>
                    <option value="AP_PAYMENT">AP Payment</option>
                    <option value="PAYROLL">Payroll Run</option>
                    <option value="TAX_REMITTANCE">Tax Remittance</option>
                    <option value="FX_SETTLEMENT">FX Settlement</option>
                    <option value="OTHER">Other</option>
                  </MazeSelect>
                  <input value={liqParty} onChange={(e) => setLiqParty(e.target.value)} placeholder="Counterparty / Note" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="date" value={liqDue} onChange={(e) => setLiqDue(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input value={liqCur} onChange={(e) => setLiqCur(e.target.value.toUpperCase())} placeholder="Currency" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.01" value={liqAmt} onChange={(e) => setLiqAmt(e.target.value)} placeholder="Amount" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                </div>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || !liqParty.trim() || Number(liqAmt) <= 0}
                  onClick={() =>
                    void handleAction(async () => {
                      await treasuryFxApi.saveLiquidityItem({
                        direction: liqDir,
                        category: liqCat,
                        counterparty_name: liqParty.trim(),
                        due_date: liqDue,
                        currency: liqCur,
                        amount_minor: toMinor(liqAmt),
                      }, sessionToken);
                      setLiqParty('');
                      setLiqAmt('');
                    }, 'Liquidity forecast item scheduled.')
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#2EAB48] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Add Liquidity Item
                </button></Allow>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ---------------- TAB 2: ENTITY CURRENCIES & FX RATES ---------------- */}
      {subTab === 'currencies_rates' && overview && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Legal Entity Functional &amp; Presentation Currencies</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Legal Entity</th>
                    <th className="py-2 pr-3">Functional Currency</th>
                    <th className="py-2 pr-3">Presentation Currency</th>
                    <th className="py-2 pr-3 text-right">Parent Ownership</th>
                    <th className="py-2 pr-3 text-right">Minority Interest (NCI)</th>
                    <th className="py-2">Consolidated</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.entities.map((e) => (
                    <tr key={e.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-medium text-slate-900">{e.legal_name}</td>
                      <td className="py-2 pr-3 font-mono font-semibold">{e.functional_currency}</td>
                      <td className="py-2 pr-3 font-mono font-semibold">{e.presentation_currency}</td>
                      <td className="py-2 pr-3 text-right font-mono">{(e.ownership_bps / 100).toFixed(2)}%</td>
                      <td className="py-2 pr-3 text-right font-mono">{((10_000 - e.ownership_bps) / 100).toFixed(2)}%</td>
                      <td className="py-2">{e.is_consolidated ? 'Yes' : 'Excluded'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!isReadOnlyRole && (
              <div className="pt-2 border-t border-slate-100 grid grid-cols-1 md:grid-cols-6 gap-2 text-xs">
                <MazeSelect value={entId} onChange={(e) => setEntId(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                  <option value="">+ New Legal Entity</option>
                  {overview.entities.map((e) => (
                    <option key={e.id} value={e.id}>{e.legal_name}</option>
                  ))}
                </MazeSelect>
                {!entId && (
                  <input value={entLegalName} onChange={(e) => setEntLegalName(e.target.value)} placeholder="New Legal Entity Name" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                )}
                <input value={entFuncCur} onChange={(e) => setEntFuncCur(e.target.value.toUpperCase())} placeholder="Functional (e.g. KES)" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input value={entPresCur} onChange={(e) => setEntPresCur(e.target.value.toUpperCase())} placeholder="Presentation (e.g. KES)" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input type="number" step="0.01" min="0" max="100" value={entOwnPct} onChange={(e) => setEntOwnPct(e.target.value)} placeholder="Ownership %" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <Allow need="branches.manage"><button
                  type="button"
                  disabled={busy || (!entId && !entLegalName.trim())}
                  onClick={() =>
                    void handleAction(async () => {
                      await treasuryFxApi.saveEntityCurrency({
                        entity_id: entId || undefined,
                        legal_name: !entId ? entLegalName.trim() : undefined,
                        functional_currency: entFuncCur,
                        presentation_currency: entPresCur,
                        ownership_bps: Math.round(Number(entOwnPct || 100) * 100),
                      }, sessionToken);
                      setEntLegalName('');
                    }, 'Legal entity currency settings saved.')
                  }
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
                >
                  Save Entity
                </button></Allow>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Effective-Dated FX Rates</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Pair</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3 text-right">Rate</th>
                    <th className="py-2 pr-3">Effective From</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.rates.map((r) => (
                    <tr key={r.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-semibold text-slate-900">{r.base_currency} / {r.quote_currency}</td>
                      <td className="py-2 pr-3">{r.rate_type}</td>
                      <td className="py-2 pr-3 text-right font-mono">{microsToRate(r.rate_micros).toFixed(4)}</td>
                      <td className="py-2 pr-3 font-mono">{r.effective_from}{r.effective_to ? ` → ${r.effective_to}` : ''}</td>
                      <td className="py-2 pr-3">
                        <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${r.verification_status === 'VERIFIED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                          {r.verification_status}
                        </span>
                      </td>
                      <td className="py-2 text-slate-500">{r.source_note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!isReadOnlyRole && (
              <div className="pt-2 border-t border-slate-100 grid grid-cols-2 md:grid-cols-7 gap-2 text-xs">
                <input value={rateBase} onChange={(e) => setRateBase(e.target.value.toUpperCase())} placeholder="Base (USD)" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input value={rateQuote} onChange={(e) => setRateQuote(e.target.value.toUpperCase())} placeholder="Quote (KES)" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input type="number" step="0.0001" value={rateVal} onChange={(e) => setRateVal(e.target.value)} placeholder="Rate" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <MazeSelect value={rateType} onChange={(e) => setRateType(e.target.value as FxRateType)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                  <option value="SPOT">SPOT</option>
                  <option value="CLOSING">CLOSING</option>
                  <option value="AVERAGE">AVERAGE</option>
                </MazeSelect>
                <input type="date" value={rateEffFrom} onChange={(e) => setRateEffFrom(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <MazeSelect value={rateStatus} onChange={(e) => setRateStatus(e.target.value as VerificationStatus)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || Number(rateVal) <= 0}
                  onClick={() =>
                    void handleAction(async () => {
                      await treasuryFxApi.saveFxRate({
                        base_currency: rateBase,
                        quote_currency: rateQuote,
                        rate: Number(rateVal),
                        rate_type: rateType,
                        effective_from: rateEffFrom,
                        verification_status: rateStatus,
                        source_note: rateNote.trim() || undefined,
                      }, sessionToken);
                      setRateVal('');
                      setRateNote('');
                    }, 'Effective-dated FX rate saved.')
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#2EAB48] text-white font-semibold disabled:opacity-50"
                >
                  Add Rate
                </button></Allow>
                <input value={rateNote} onChange={(e) => setRateNote(e.target.value)} placeholder="Rate source note (e.g. CBK daily mean)" className="col-span-2 md:col-span-7 px-2.5 py-1.5 rounded-lg border border-slate-200" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- TAB 3: FX TRANSACTIONS, REALISED & REVALUATION ---------------- */}
      {subTab === 'fx_reval' && overview && (
        <div className="space-y-5">
          {!isReadOnlyRole && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">1. Per-Transaction FX Journal</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <input type="date" value={fxJDate} onChange={(e) => setFxJDate(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input value={fxJCur} onChange={(e) => setFxJCur(e.target.value.toUpperCase())} placeholder="Currency (USD)" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.0001" value={fxJRate} onChange={(e) => setFxJRate(e.target.value)} placeholder="Rate (blank=effective DB)" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.01" value={fxJAmt} onChange={(e) => setFxJAmt(e.target.value)} placeholder="Foreign Amount" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <MazeSelect value={fxJDrAcct} onChange={(e) => setFxJDrAcct(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                    {postableCoa.map((c) => (
                      <option key={c.account_code} value={c.account_code}>Dr {c.account_code} · {c.name}</option>
                    ))}
                  </MazeSelect>
                  <MazeSelect value={fxJCrAcct} onChange={(e) => setFxJCrAcct(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                    {postableCoa.map((c) => (
                      <option key={c.account_code} value={c.account_code}>Cr {c.account_code} · {c.name}</option>
                    ))}
                  </MazeSelect>
                  <input value={fxJMemo} onChange={(e) => setFxJMemo(e.target.value)} placeholder="Journal Memo" className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200" />
                </div>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || Number(fxJAmt) <= 0}
                  onClick={() =>
                    void handleAction(async () => {
                      const minor = toMinor(fxJAmt);
                      await treasuryFxApi.postFxJournal({
                        mode: 'FX_JOURNAL',
                        entry_date: fxJDate,
                        trans_currency: fxJCur,
                        functional_currency: overview.presentation_currency,
                        fx_rate: Number(fxJRate) > 0 ? Number(fxJRate) : undefined,
                        memo: fxJMemo.trim() || `FX journal in ${fxJCur}`,
                        lines: [
                          { account_code: fxJDrAcct, trans_debit_minor: minor, trans_credit_minor: 0 },
                          { account_code: fxJCrAcct, trans_debit_minor: 0, trans_credit_minor: minor },
                        ],
                      }, sessionToken);
                      setFxJAmt('');
                      setFxJMemo('');
                    }, 'Per-transaction FX journal posted.')
                  }
                  className="w-full py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Post FX Journal
                </button></Allow>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">2. Realised FX Settlement</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <MazeSelect value={settleDir} onChange={(e) => setSettleDir(e.target.value as 'RECEIVABLE_COLLECTION' | 'PAYABLE_PAYMENT')} className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200">
                    <option value="RECEIVABLE_COLLECTION">Receivable Collection (AR)</option>
                    <option value="PAYABLE_PAYMENT">Payable Payment (AP)</option>
                  </MazeSelect>
                  <input value={settleCur} onChange={(e) => setSettleCur(e.target.value.toUpperCase())} placeholder="Currency" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.01" value={settleAmt} onChange={(e) => setSettleAmt(e.target.value)} placeholder="Foreign Amount" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.0001" value={settleBookedRate} onChange={(e) => setSettleBookedRate(e.target.value)} placeholder="Booked Rate" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.0001" value={settleActualRate} onChange={(e) => setSettleActualRate(e.target.value)} placeholder="Settled Rate" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <MazeSelect value={settleCashAcct} onChange={(e) => setSettleCashAcct(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                    {cashCoaAccounts.map((c) => (
                      <option key={c.account_code} value={c.account_code}>Cash {c.account_code}</option>
                    ))}
                  </MazeSelect>
                  <MazeSelect value={settlePartyAcct} onChange={(e) => setSettlePartyAcct(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                    {monetaryCoaAccounts.map((c) => (
                      <option key={c.account_code} value={c.account_code}>AR/AP {c.account_code}</option>
                    ))}
                  </MazeSelect>
                </div>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || Number(settleAmt) <= 0 || Number(settleBookedRate) <= 0 || Number(settleActualRate) <= 0}
                  onClick={() =>
                    void handleAction(async () => {
                      await treasuryFxApi.postRealisedFxSettlement({
                        mode: 'FX_SETTLEMENT',
                        entry_date: fxJDate,
                        settlement_direction: settleDir,
                        trans_currency: settleCur,
                        trans_amount_minor: toMinor(settleAmt),
                        booked_rate: Number(settleBookedRate),
                        settled_rate: Number(settleActualRate),
                        cash_account_code: settleCashAcct,
                        counterparty_account_code: settlePartyAcct,
                      }, sessionToken);
                      setSettleAmt('');
                    }, 'Realised FX settlement posted.')
                  }
                  className="w-full py-1.5 rounded-lg bg-[#2EAB48] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Post Realised FX Gain/Loss
                </button></Allow>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">3. Month-End Unrealised Revaluation</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <input type="date" value={revalDate} onChange={(e) => setRevalDate(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input value={revalCur} onChange={(e) => setRevalCur(e.target.value.toUpperCase())} placeholder="Position Currency" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <MazeSelect value={revalAcct} onChange={(e) => setRevalAcct(e.target.value)} className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200">
                    {monetaryCoaAccounts.map((c) => (
                      <option key={c.account_code} value={c.account_code}>{c.account_code} · {c.name}</option>
                    ))}
                  </MazeSelect>
                  <input type="number" step="0.01" value={revalForeignBal} onChange={(e) => setRevalForeignBal(e.target.value)} placeholder="Foreign Balance" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.01" value={revalCarryingBal} onChange={(e) => setRevalCarryingBal(e.target.value)} placeholder="Carrying KES Bal" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                  <input type="number" step="0.0001" value={revalClosingRate} onChange={(e) => setRevalClosingRate(e.target.value)} placeholder="Closing Rate (blank=DB)" className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200" />
                </div>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || Number(revalForeignBal) === 0}
                  onClick={() =>
                    void handleAction(async () => {
                      await treasuryFxApi.runMonthEndRevaluation({
                        as_of_date: revalDate,
                        period_ym: periodYm,
                        functional_currency: overview.presentation_currency,
                        positions: [
                          {
                            account_code: revalAcct,
                            currency: revalCur,
                            foreign_balance_minor: toMinor(revalForeignBal),
                            carrying_functional_minor: toMinor(revalCarryingBal),
                            closing_rate: Number(revalClosingRate) > 0 ? Number(revalClosingRate) : undefined,
                          },
                        ],
                      }, sessionToken);
                      setRevalForeignBal('');
                      setRevalCarryingBal('');
                    }, 'Month-end unrealised FX revaluation posted.')
                  }
                  className="w-full py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Run Month-End Revaluation
                </button></Allow>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <h4 className="text-sm font-bold text-slate-900">FX Transactions &amp; Realised Gain/(Loss)</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-1.5 pr-2">Date</th>
                      <th className="py-1.5 pr-2">Type</th>
                      <th className="py-1.5 pr-2">Amount</th>
                      <th className="py-1.5 text-right">Realised FX</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.fx_transactions.map((t) => (
                      <tr key={t.id} className="border-b border-slate-100">
                        <td className="py-1.5 pr-2 font-mono">{t.tx_date}</td>
                        <td className="py-1.5 pr-2">{t.tx_type}</td>
                        <td className="py-1.5 pr-2 font-mono">{fmtMinor(t.trans_amount_minor, t.trans_currency)}</td>
                        <td className="py-1.5 text-right font-mono font-semibold">
                          {fmtMinor(t.realised_fx_delta_minor, t.functional_currency)}
                        </td>
                      </tr>
                    ))}
                    {overview.fx_transactions.length === 0 && (
                      <tr><td colSpan={4} className="py-4 text-center text-slate-400">No FX transactions recorded yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <h4 className="text-sm font-bold text-slate-900">Month-End Revaluation Runs (Unrealised)</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-1.5 pr-2">Period</th>
                      <th className="py-1.5 pr-2">As Of</th>
                      <th className="py-1.5 pr-2">Journal</th>
                      <th className="py-1.5 text-right">Unrealised Delta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.revaluations.map((r) => (
                      <tr key={r.id} className="border-b border-slate-100">
                        <td className="py-1.5 pr-2 font-mono">{r.period_ym}</td>
                        <td className="py-1.5 pr-2 font-mono">{r.as_of_date}</td>
                        <td className="py-1.5 pr-2 font-mono text-slate-500">{r.journal_id}</td>
                        <td className="py-1.5 text-right font-mono font-semibold">
                          {fmtMinor(r.total_unrealised_delta_minor, r.functional_currency)}
                        </td>
                      </tr>
                    ))}
                    {overview.revaluations.length === 0 && (
                      <tr><td colSpan={4} className="py-4 text-center text-slate-400">No revaluation runs recorded yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 4: INTERCOMPANY & CONSOLIDATION ---------------- */}
      {subTab === 'consolidation' && overview && consolidated && (
        <div className="space-y-5">
          {!isReadOnlyRole && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Post Intercompany Transaction (Auto Mirror + Elimination)</h4>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-xs">
                <input type="date" value={icDate} onChange={(e) => setIcDate(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <MazeSelect value={icKind} onChange={(e) => setIcKind(e.target.value as IntercompanyTxKind)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                  <option value="FUND_TRANSFER">Fund Transfer</option>
                  <option value="REVENUE_RECHARGE">Revenue Recharge</option>
                  <option value="EXPENSE_RECHARGE">Expense Recharge</option>
                  <option value="INVENTORY_TRANSFER">Inventory Transfer</option>
                </MazeSelect>
                <MazeSelect value={icSrcEnt} onChange={(e) => setIcSrcEnt(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                  {overview.entities.map((e) => (
                    <option key={e.id} value={e.id}>From: {e.legal_name}</option>
                  ))}
                </MazeSelect>
                <MazeSelect value={icDstEnt} onChange={(e) => setIcDstEnt(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200">
                  {overview.entities.map((e) => (
                    <option key={e.id} value={e.id}>To: {e.legal_name}</option>
                  ))}
                </MazeSelect>
                <input value={icSrcBranch} onChange={(e) => setIcSrcBranch(e.target.value)} placeholder="Source Branch" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input value={icDstBranch} onChange={(e) => setIcDstBranch(e.target.value)} placeholder="Target Branch" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input value={icCur} onChange={(e) => setIcCur(e.target.value.toUpperCase())} placeholder="Currency" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input type="number" step="0.0001" value={icRate} onChange={(e) => setIcRate(e.target.value)} placeholder="FX Rate" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input type="number" step="0.01" value={icAmt} onChange={(e) => setIcAmt(e.target.value)} placeholder="Amount" className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <input value={icDesc} onChange={(e) => setIcDesc(e.target.value)} placeholder="Description" className="col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200" />
                <label className="flex items-center gap-1.5 px-2 text-xs text-slate-700">
                  <input type="checkbox" checked={icElim} onChange={(e) => setIcElim(e.target.checked)} />
                  <span>Auto-Post Elimination</span>
                </label>
              </div>
              <Allow need="ledger.post"><button
                type="button"
                disabled={busy || !icSrcEnt || !icDstEnt || Number(icAmt) <= 0}
                onClick={() =>
                  void handleAction(async () => {
                    await treasuryFxApi.postIntercompanyTransaction({
                      tx_date: icDate,
                      source_entity_id: icSrcEnt,
                      target_entity_id: icDstEnt,
                      source_branch_id: icSrcBranch.trim() || 'main',
                      target_branch_id: icDstBranch.trim() || 'main',
                      tx_kind: icKind,
                      description: icDesc.trim() || 'Intercompany settlement',
                      trans_currency: icCur,
                      fx_rate: Number(icRate) > 0 ? Number(icRate) : undefined,
                      trans_amount_minor: toMinor(icAmt),
                      post_elimination: icElim,
                    }, sessionToken);
                    setIcAmt('');
                    setIcDesc('');
                  }, 'Intercompany mirror and elimination journals posted.')
                }
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
              >
                Post Intercompany &amp; Mirror Journals
              </button></Allow>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Scale className="w-4 h-4 text-[#2EAB48]" />
                  <span>Consolidated Financial Statements ({consolidated.entity_count} Entities · {consolidated.branch_count} Branches)</span>
                </h4>
              </div>
              <MazeSelect
                value={presCurOverride || consolidated.presentation_currency}
                onChange={(e) => setPresCurOverride(e.target.value)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-semibold"
              >
                {['KES', 'USD', 'EUR', 'UGX', 'TZS'].map((c) => (
                  <option key={c} value={c}>Present in {c}</option>
                ))}
              </MazeSelect>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Consolidated Revenue</p>
                <p className="text-base font-mono font-bold text-slate-900 mt-0.5">
                  {fmtMinor(consolidated.statements_minor.revenue_minor, consolidated.presentation_currency)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Group Net Profit</p>
                <p className="text-base font-mono font-bold text-slate-900 mt-0.5">
                  {fmtMinor(consolidated.statements_minor.net_profit_minor, consolidated.presentation_currency)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Parent: {fmtMinor(consolidated.statements_minor.parent_attributable_profit_minor, consolidated.presentation_currency)} · NCI: {fmtMinor(consolidated.statements_minor.minority_interest_profit_minor, consolidated.presentation_currency)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Consolidated Assets</p>
                <p className="text-base font-mono font-bold text-slate-900 mt-0.5">
                  {fmtMinor(consolidated.statements_minor.total_assets_minor, consolidated.presentation_currency)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Liabilities: {fmtMinor(consolidated.statements_minor.total_liabilities_minor, consolidated.presentation_currency)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Consolidated Equity &amp; Minority Interest</p>
                <p className="text-base font-mono font-bold text-slate-900 mt-0.5">
                  {fmtMinor(consolidated.statements_minor.total_equity_before_nci_minor, consolidated.presentation_currency)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Minority Interest (NCI): {fmtMinor(consolidated.statements_minor.minority_interest_equity_minor, consolidated.presentation_currency)} · Elim: {fmtMinor(consolidated.statements_minor.intercompany_eliminations_minor, consolidated.presentation_currency)}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 pr-3">Entity</th>
                    <th className="py-2 pr-3">Func → Pres</th>
                    <th className="py-2 pr-3 text-right">Parent % / NCI %</th>
                    <th className="py-2 pr-3 text-right">Revenue</th>
                    <th className="py-2 pr-3 text-right">Net Profit</th>
                    <th className="py-2 pr-3 text-right">Minority Profit (NCI)</th>
                    <th className="py-2 pr-3 text-right">Assets</th>
                    <th className="py-2 text-right">Minority Equity (NCI)</th>
                  </tr>
                </thead>
                <tbody>
                  {consolidated.entities.map((e) => (
                    <tr key={e.entity_id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-medium text-slate-900">{e.legal_name}</td>
                      <td className="py-2 pr-3 font-mono">{e.functional_currency} → {e.presentation_currency}</td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {(e.ownership_bps / 100).toFixed(0)}% / {(e.minority_bps / 100).toFixed(0)}%
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtMinor(e.revenue_presentation_minor, e.presentation_currency)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtMinor(e.net_profit_presentation_minor, e.presentation_currency)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtMinor(e.minority_profit_minor, e.presentation_currency)}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtMinor(e.assets_presentation_minor, e.presentation_currency)}</td>
                      <td className="py-2 text-right font-mono">{fmtMinor(e.minority_equity_minor, e.presentation_currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
            <h4 className="text-sm font-bold text-slate-900">Intercompany Register &amp; Mirror Journals</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-1.5 pr-2">Date</th>
                    <th className="py-1.5 pr-2">Kind</th>
                    <th className="py-1.5 pr-2">Entities / Branches</th>
                    <th className="py-1.5 pr-2 text-right">Amount</th>
                    <th className="py-1.5 pr-2">Source / Mirror / Elim</th>
                    <th className="py-1.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.intercompany_transactions.map((ic) => (
                    <tr key={ic.id} className="border-b border-slate-100">
                      <td className="py-1.5 pr-2 font-mono">{ic.tx_date}</td>
                      <td className="py-1.5 pr-2">{ic.tx_kind}</td>
                      <td className="py-1.5 pr-2">{ic.source_entity_id} ({ic.source_branch_id}) → {ic.target_entity_id} ({ic.target_branch_id})</td>
                      <td className="py-1.5 pr-2 text-right font-mono">{fmtMinor(ic.trans_amount_minor, ic.trans_currency)}</td>
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-slate-500">
                        {ic.source_journal_id} / {ic.mirror_journal_id} / {ic.elimination_journal_id || '—'}
                      </td>
                      <td className="py-1.5 font-semibold">{ic.status}</td>
                    </tr>
                  ))}
                  {overview.intercompany_transactions.length === 0 && (
                    <tr><td colSpan={6} className="py-4 text-center text-slate-400">No intercompany transactions recorded yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
