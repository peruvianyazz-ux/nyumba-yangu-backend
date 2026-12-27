import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  Calculator,
  Flame,
  Fuel,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sun,
  Unlock,
  Wrench,
} from 'lucide-react';
import { energySolarApi } from '../../lib/energySolarApi.ts';
import {
  computePaybackRoiLcoe,
  kesToMinorInt,
  minorToKesDisplay,
} from '../../shared/energySolar/engine.ts';
import type {
  EnergyPaymentMethod,
  EnergySolarBootstrapPayload,
  LpgTransactionType,
} from '../../shared/energySolar/types.ts';
import type { EnergySolarSubTab } from './EnergySolarConsole.tsx';
import type { VerticalErpModuleId } from '../verticals/VerticalWorkspaceLauncher.tsx';

interface EnergySolarInlineWorkbenchProps {
  sessionToken: string;
  onOpenErpModule: (erpTab: VerticalErpModuleId, subTab?: EnergySolarSubTab) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;

export const EnergySolarInlineWorkbench: React.FC<EnergySolarInlineWorkbenchProps> = ({
  sessionToken,
  onOpenErpModule,
  onNotify,
}) => {
  const [data, setData] = useState<EnergySolarBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [quickMode, setQuickMode] = useState<'solar_roi' | 'lpg_swap' | 'payg_collect'>('solar_roi');

  // Quick Solar Payback / LCOE Estimator (100% client-side)
  const [estKwp, setEstKwp] = useState('5');
  const [estCapexKes, setEstCapexKes] = useState('580000');
  const [estYieldKwh, setEstYieldKwh] = useState('8200');
  const [estTariffKes, setEstTariffKes] = useState('26');

  // Quick LPG Cylinder Swap / Deposit state
  const [lpgCylId, setLpgCylId] = useState('');
  const [lpgTxType, setLpgTxType] = useState<LpgTransactionType>('SWAP_REFILL');
  const [lpgQty, setLpgQty] = useState('1');
  const [lpgCustomer, setLpgCustomer] = useState('');
  const [lpgMethod, setLpgMethod] = useState<EnergyPaymentMethod>('mpesa');
  const [saving, setSaving] = useState(false);

  // Quick PAYG Collection state
  const [paygPlanId, setPaygPlanId] = useState('');
  const [paygAmountKes, setPaygAmountKes] = useState('3500');
  const [paygMethod, setPaygMethod] = useState<EnergyPaymentMethod>('mpesa');
  const [lastToken, setLastToken] = useState<string | null>(null);

  const loadWorkbench = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await energySolarApi.bootstrap(sessionToken);
      setData(res);
    } catch {
      // Non-blocking while offline or before provisioning
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void loadWorkbench();
  }, [loadWorkbench]);

  useEffect(() => {
    if (data?.lpg_cylinders.length && !lpgCylId) {
      setLpgCylId(data.lpg_cylinders[0].id);
    }
  }, [data?.lpg_cylinders, lpgCylId]);

  useEffect(() => {
    if (data?.payg_plans.length && !paygPlanId) {
      const firstOpen = data.payg_plans.find((p) => p.balance_minor > 0) || data.payg_plans[0];
      setPaygPlanId(firstOpen.id);
    }
  }, [data?.payg_plans, paygPlanId]);

  const quickLcoe = useMemo(() => {
    const kwp = Math.max(0.1, Number(estKwp || 5));
    const capex = Math.max(0, Number(estCapexKes || 0));
    const annualYield = Math.max(1, Number(estYieldKwh || 1));
    const tariff = Math.max(0, Number(estTariffKes || 0));
    return computePaybackRoiLcoe({
      system_kwp: kwp,
      capex_kes: capex,
      annual_opex_kes: Math.round(capex * 0.015),
      replacement_kes: Math.round(capex * 0.2),
      replacement_year: 10,
      annual_yield_kwh: annualYield,
      degradation_pct: 0.5,
      discount_rate_pct: 10,
      project_life_years: 25,
      grid_tariff_kes_per_kwh: tariff,
      grid_escalation_pct: 3,
    });
  }, [estCapexKes, estKwp, estTariffKes, estYieldKwh]);

  const handleQuickLpgPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lpgCylId) {
      onNotify('Register an LPG cylinder SKU in LPG & Fuel Pumps first.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.recordLpgTransaction(
        {
          cylinder_id: lpgCylId,
          tx_type: lpgTxType,
          qty: Math.max(1, Math.trunc(Number(lpgQty || 1))),
          customer_name: lpgCustomer.trim() || 'Walk-in Counter',
          payment_method: lpgMethod,
          include_gas: lpgTxType === 'ISSUE_DEPOSIT' || lpgTxType === 'SWAP_REFILL',
        },
        sessionToken
      );
      onNotify(
        `Posted LPG ${lpgTxType.replace('_', ' ')} · Deposit liability now ${fmtKes(res.new_deposit_liability_minor)}.`,
        'ok'
      );
      setLpgCustomer('');
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to post LPG transaction.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickPaygCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paygPlanId) {
      onNotify('Create a PAYG solar plan first.', 'err');
      return;
    }
    const amtMinor = kesToMinorInt(Number(paygAmountKes || 0));
    if (amtMinor <= 0) {
      onNotify('Enter a positive payment amount.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.recordPaygPayment(
        {
          plan_id: paygPlanId,
          amount_minor: amtMinor,
          payment_method: paygMethod,
        },
        sessionToken
      );
      setLastToken(res.generated_token_code);
      onNotify(
        `Collected ${fmtKes(amtMinor)} · Token ${res.generated_token_code} (${res.lock_status}).`,
        'ok'
      );
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record PAYG payment.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickArrearsScan = async () => {
    setSaving(true);
    try {
      const res = await energySolarApi.evaluatePaygArrears({}, sessionToken);
      onNotify(
        `PAYG scan: ${res.newly_locked_count} locked, ${res.warning_count} warnings, late fees ${fmtKes(res.late_fee_total_minor)}.`,
        'ok'
      );
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to run PAYG arrears scan.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const rpt = data?.summary;
  const pol = data?.resolved_policy;
  const needsComplianceVerify =
    Boolean(pol?.has_unverified_rules) || (rpt?.unverified_licences_count ?? 0) > 0;
  const paygWatchList = (data?.payg_plans || []).filter(
    (p) => p.lock_status === 'LOCKED' || p.lock_status === 'ARREARS_WARNING' || p.balance_minor > 0
  );

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#0F5132] text-amber-300 flex items-center justify-center">
            <Sun className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Energy, Solar, LPG &amp; Forecourt Operations Desk
            </h3>
            <p className="text-[11px] text-slate-600">
              Solar BOM quotations, install projects &amp; warranties, PAYG unlock/arrears, LPG deposit liabilities (2310), fuel pump shifts &amp; LCOE calculator.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadWorkbench()}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Sync Desk ({rpt?.quotes_count ?? 0} quotes · {rpt?.active_projects_count ?? 0} projects ·{' '}
          {rpt?.payg_plans_count ?? 0} PAYG)
        </button>
      </div>

      {/* Live Energy KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-bold uppercase text-slate-500">Solar Pipeline &amp; Projects</p>
          <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
            {fmtKes(rpt?.quotes_pipeline_minor ?? 0)} · {rpt?.active_projects_count ?? 0} active
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-bold uppercase text-slate-500">PAYG Receivables &amp; Locks</p>
          <p className="text-base font-bold text-[#0F5132] font-mono tabular-nums">
            {fmtKes(rpt?.payg_outstanding_minor ?? 0)} · {rpt?.payg_locked_count ?? 0} locked
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-bold uppercase text-slate-500">LPG Deposits (2310) &amp; Stock</p>
          <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
            {fmtKes(rpt?.lpg_deposit_liability_minor ?? 0)} · {rpt?.lpg_full_cylinders_qty ?? 0}F /{' '}
            {rpt?.lpg_empty_cylinders_qty ?? 0}E
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-bold uppercase text-slate-500">Fuel Metered &amp; Variance</p>
          <p className="text-base font-bold text-amber-800 font-mono tabular-nums">
            {((rpt?.fuel_total_metered_ml ?? 0) / 1000).toLocaleString('en-KE', {
              maximumFractionDigits: 1,
            })}{' '}
            L · {fmtKes(rpt?.fuel_net_variance_minor ?? 0)}
          </p>
        </div>
      </div>

      {needsComplianceVerify && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
            <span>
              EPRA/KEBS/NEMA licences or Energy VAT/PAYG policy rules are marked{' '}
              <strong>NEEDS_VERIFICATION</strong>. Verify credentials &amp; rates under{' '}
              <strong>Compliance &amp; Policies</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenErpModule('energy_solar', 'overview_licences')}
            className="shrink-0 text-[11px] font-bold text-amber-900 underline"
          >
            Verify Now
          </button>
        </div>
      )}

      {/* Quick Inline Action Tabs */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setQuickMode('solar_roi')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold ${
              quickMode === 'solar_roi'
                ? 'bg-[#0F5132] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            Quick Payback &amp; LCOE Check
          </button>
          <button
            type="button"
            onClick={() => setQuickMode('lpg_swap')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold ${
              quickMode === 'lpg_swap'
                ? 'bg-[#0F5132] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            Quick LPG Deposit / Swap ({data?.lpg_cylinders.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setQuickMode('payg_collect')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold ${
              quickMode === 'payg_collect'
                ? 'bg-[#0F5132] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            PAYG Payment &amp; Unlock ({data?.payg_plans.length ?? 0})
          </button>
        </div>

        {quickMode === 'solar_roi' && (
          <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-500">System kWp</span>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={estKwp}
                  onChange={(e) => setEstKwp(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-500">System Capex (KES)</span>
                <input
                  type="number"
                  min="1000"
                  value={estCapexKes}
                  onChange={(e) => setEstCapexKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-500">Annual Yield (kWh)</span>
                <input
                  type="number"
                  min="100"
                  value={estYieldKwh}
                  onChange={(e) => setEstYieldKwh(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-500">Grid Tariff (KES/kWh)</span>
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  value={estTariffKes}
                  onChange={(e) => setEstTariffKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-4 font-mono">
                <span>
                  Payback:{' '}
                  <strong className="text-slate-900">
                    {quickLcoe.simple_payback_years !== null
                      ? `${quickLcoe.simple_payback_years} yrs`
                      : '> 25 yrs'}
                  </strong>
                </span>
                <span>
                  Lifetime ROI: <strong className="text-[#0F5132]">{quickLcoe.roi_pct}%</strong>
                </span>
                <span>
                  LCOE:{' '}
                  <strong className="text-amber-800">
                    KES {quickLcoe.lcoe_kes_per_kwh}/kWh
                  </strong>
                </span>
                <span>
                  25-Yr NPV:{' '}
                  <strong className="text-slate-900">
                    KES {quickLcoe.npv_kes.toLocaleString('en-KE')}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenErpModule('energy_solar', 'calculators')}
                className="text-[11px] font-bold text-[#0F5132] hover:underline"
              >
                Open Full 25-Yr LCOE &amp; Save Scenario →
              </button>
            </div>
          </div>
        )}

        {quickMode === 'lpg_swap' && (
          <form
            onSubmit={handleQuickLpgPost}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs"
          >
            <MazeSelect
              value={lpgCylId}
              onChange={(e) => setLpgCylId(e.target.value)}
              className="lg:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="">Select LPG Cylinder Brand / Size *</option>
              {(data?.lpg_cylinders || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.brand_name} {c.size_kg}kg ({c.full_qty}F / {c.empty_qty}E)
                </option>
              ))}
            </MazeSelect>
            <MazeSelect
              value={lpgTxType}
              onChange={(e) => setLpgTxType(e.target.value as LpgTransactionType)}
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="SWAP_REFILL">Cylinder Swap Refill</option>
              <option value="ISSUE_DEPOSIT">New Bottle Deposit (2310)</option>
              <option value="RETURN_REFUND">Return &amp; Refund (2310)</option>
            </MazeSelect>
            <input
              type="number"
              min="1"
              value={lpgQty}
              onChange={(e) => setLpgQty(e.target.value)}
              placeholder="Qty"
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
            />
            <input
              type="text"
              value={lpgCustomer}
              onChange={(e) => setLpgCustomer(e.target.value)}
              placeholder="Customer Name"
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            />
            <div className="flex gap-1.5">
              <MazeSelect
                value={lpgMethod}
                onChange={(e) => setLpgMethod(e.target.value as EnergyPaymentMethod)}
                className="w-full min-w-0 px-2 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank</option>
              </MazeSelect>
              <button
                type="submit"
                disabled={saving || !lpgCylId}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-bold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{saving ? '...' : 'Post'}</span>
              </button>
            </div>
          </form>
        )}

        {quickMode === 'payg_collect' && (
          <form
            onSubmit={handleQuickPaygCollect}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs"
          >
            <MazeSelect
              value={paygPlanId}
              onChange={(e) => setPaygPlanId(e.target.value)}
              className="lg:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="">Select PAYG Customer Plan *</option>
              {(data?.payg_plans || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.account_no} · {p.customer_name} ({fmtKes(p.balance_minor)} · {p.lock_status})
                </option>
              ))}
            </MazeSelect>
            <input
              type="number"
              min="1"
              value={paygAmountKes}
              onChange={(e) => setPaygAmountKes(e.target.value)}
              placeholder="KES Amount"
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
            />
            <MazeSelect
              value={paygMethod}
              onChange={(e) => setPaygMethod(e.target.value as EnergyPaymentMethod)}
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="mpesa">M-Pesa</option>
              <option value="cash">Cash</option>
              <option value="bank">Bank</option>
            </MazeSelect>
            <button
              type="submit"
              disabled={saving || !paygPlanId}
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-bold"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>Collect &amp; Unlock</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleQuickArrearsScan()}
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-amber-300 bg-white text-amber-900 font-bold hover:bg-amber-50"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Scan Arrears</span>
            </button>
          </form>
        )}

        {lastToken && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 flex items-center justify-between">
            <span>
              Generated PAYG Unlock Token:{' '}
              <strong className="font-mono tracking-wider">{lastToken}</strong>
            </span>
            <button
              type="button"
              onClick={() => setLastToken(null)}
              className="text-[11px] font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Live Watchlist Cards */}
      {data && (paygWatchList.length > 0 || data.fuel_reconciliations.length > 0 || data.projects.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900">
                PAYG Arrears &amp; Install Projects Watch
              </span>
              <button
                type="button"
                onClick={() => onOpenErpModule('energy_solar', 'payg_arrears')}
                className="text-[11px] font-bold text-[#0F5132] hover:underline"
              >
                Manage PAYG Plans
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {paygWatchList.slice(0, 3).map((p) => (
                <div key={p.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-slate-800">
                    <strong className="font-mono">{p.account_no}</strong> · {p.customer_name}
                  </span>
                  <span
                    className={`font-mono font-bold shrink-0 ${
                      p.lock_status === 'LOCKED'
                        ? 'text-rose-700'
                        : p.lock_status === 'ARREARS_WARNING'
                          ? 'text-amber-700'
                          : 'text-[#0F5132]'
                    }`}
                  >
                    {p.lock_status} · {fmtKes(p.balance_minor)}
                  </span>
                </div>
              ))}
              {paygWatchList.length === 0 && (
                <p className="text-[11px] text-slate-500 py-1">
                  No PAYG plans in arrears. Create solar instalment plans under PAYG Plans &amp; Arrears.
                </p>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900">
                Recent Forecourt Shifts &amp; Warranty Claims
              </span>
              <button
                type="button"
                onClick={() => onOpenErpModule('energy_solar', 'lpg_fuel')}
                className="text-[11px] font-bold text-[#0F5132] hover:underline"
              >
                LPG &amp; Forecourt
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {data.fuel_reconciliations.slice(0, 2).map((r) => (
                <div key={r.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-slate-800">
                    <strong className="font-mono">{r.shift_no}</strong> · {r.attendant_name} (
                    {(r.metered_ml / 1000).toFixed(1)}L)
                  </span>
                  <span
                    className={`font-mono font-bold shrink-0 ${
                      r.variance_minor < 0 ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {r.variance_status} {fmtKes(r.variance_minor)}
                  </span>
                </div>
              ))}
              {data.warranty_claims.slice(0, 1).map((c) => (
                <div key={c.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-slate-800">
                    <strong className="font-mono">{c.claim_no}</strong> · {c.issue_summary}
                  </span>
                  <span className="font-mono font-bold text-amber-700 shrink-0">{c.status}</span>
                </div>
              ))}
              {data.fuel_reconciliations.length === 0 && data.warranty_claims.length === 0 && (
                <p className="text-[11px] text-slate-500 py-1">
                  Log fuel pump shift meter readings or equipment warranty claims to monitor variances.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Deep-Link Shortcut Strip to all 6 Energy & Solar ERP Tabs */}
      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-amber-200/70">
        <button
          type="button"
          onClick={() => onOpenErpModule('energy_solar', 'quotes_projects')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0B3D26]"
        >
          <Sun className="w-3.5 h-3.5" />
          Solar BOM &amp; Projects
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('energy_solar', 'equipment_maintenance')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <Wrench className="w-3.5 h-3.5" />
          Equipment, Warranties &amp; O&amp;M
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('energy_solar', 'payg_arrears')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <BatteryCharging className="w-3.5 h-3.5" />
          PAYG &amp; Arrears
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('energy_solar', 'lpg_fuel')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <Fuel className="w-3.5 h-3.5" />
          LPG Deposits &amp; Fuel Shifts
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('energy_solar', 'calculators')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <Calculator className="w-3.5 h-3.5" />
          Payback, ROI &amp; LCOE
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('energy_solar', 'overview_licences')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          EPRA / KEBS &amp; Policies
        </button>
      </div>
    </div>
  );
};
