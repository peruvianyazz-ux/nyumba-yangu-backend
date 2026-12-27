import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Lock,
  Package,
  RefreshCw,
  ShieldAlert,
  Sprout,
  Users,
} from 'lucide-react';
import { agrovetApi } from '../../lib/agrovetApi.ts';
import { kesToMinorInt, minorToKesDisplay } from '../../shared/agrovet/engine.ts';
import type {
  AgrovetBootstrapPayload,
  AgrovetCashMethod,
  AgrovetIntakePaymentMethod,
  AgrovetSalePaymentMethod,
} from '../../shared/agrovet/types.ts';
import type { AgrovetSubTab } from './AgrovetConsole.tsx';
import type { VerticalErpModuleId } from '../verticals/VerticalWorkspaceLauncher.tsx';

interface AgrovetInlineWorkbenchProps {
  sessionToken: string;
  onOpenErpModule: (erpTab: VerticalErpModuleId, subTab?: AgrovetSubTab) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;

export const AgrovetInlineWorkbench: React.FC<AgrovetInlineWorkbenchProps> = ({
  sessionToken,
  onOpenErpModule,
  onNotify,
}) => {
  const [data, setData] = useState<AgrovetBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [quickMode, setQuickMode] = useState<'batch_sale' | 'receive_batch' | 'harvest_repay'>(
    'batch_sale'
  );

  // Quick Batch Sale state
  const [saleBatchId, setSaleBatchId] = useState('');
  const [saleFarmerId, setSaleFarmerId] = useState('');
  const [saleCustomer, setSaleCustomer] = useState('');
  const [salePermitNote, setSalePermitNote] = useState('');
  const [saleQty, setSaleQty] = useState('1');
  const [saleMethod, setSaleMethod] = useState<AgrovetSalePaymentMethod>('mpesa');
  const [saleHarvestDate, setSaleHarvestDate] = useState('');

  // Quick Batch Intake state
  const [inProductId, setInProductId] = useState('');
  const [inBatchNo, setInBatchNo] = useState('');
  const [inExpiry, setInExpiry] = useState('');
  const [inQty, setInQty] = useState('25');
  const [inMethod, setInMethod] = useState<AgrovetIntakePaymentMethod>('mpesa');

  // Quick Harvest Repayment state
  const [repayCreditId, setRepayCreditId] = useState('');
  const [repayAmtKes, setRepayAmtKes] = useState('');
  const [repayMethod, setRepayMethod] = useState<AgrovetCashMethod>('mpesa');

  const loadWorkbench = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await agrovetApi.bootstrap(sessionToken);
      setData(res);
    } catch {
      // Non-blocking while offline or provisioning
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void loadWorkbench();
  }, [loadWorkbench]);

  useEffect(() => {
    if (!data) return;
    if (data.batches.length > 0 && !saleBatchId) {
      const firstSellable =
        data.batches.find((b) => b.status === 'ACTIVE' || b.status === 'NEAR_EXPIRY') ||
        data.batches[0];
      setSaleBatchId(firstSellable.id);
    }
    if (data.products.length > 0 && !inProductId) {
      setInProductId(data.products[0].id);
    }
    if (data.seasonal_credits.length > 0 && !repayCreditId) {
      const firstOpen =
        data.seasonal_credits.find((c) => c.balance_minor > 0) || data.seasonal_credits[0];
      setRepayCreditId(firstOpen.id);
      setRepayAmtKes(String(minorToKesDisplay(firstOpen.balance_minor)));
    }
  }, [data, saleBatchId, inProductId, repayCreditId]);

  const productMap = useMemo(
    () => new Map((data?.products || []).map((p) => [p.id, p])),
    [data?.products]
  );
  const farmerMap = useMemo(
    () => new Map((data?.farmers || []).map((f) => [f.id, f])),
    [data?.farmers]
  );
  const selectedBatch = useMemo(
    () => (data?.batches || []).find((b) => b.id === saleBatchId) || null,
    [data?.batches, saleBatchId]
  );
  const selectedProduct = selectedBatch ? productMap.get(selectedBatch.product_id) || null : null;

  const isBatchBlocked = Boolean(
    selectedBatch &&
      (selectedBatch.status === 'RECALLED' ||
        selectedBatch.status === 'QUARANTINED' ||
        selectedBatch.status === 'EXPIRED' ||
        selectedBatch.status === 'EXHAUSTED' ||
        Boolean(selectedBatch.recall_id))
  );

  const handleQuickSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleBatchId) {
      onNotify('Select an active batch first.', 'err');
      return;
    }
    const farmer = saleFarmerId ? farmerMap.get(saleFarmerId) : null;
    const cust = saleCustomer.trim() || farmer?.full_name || '';
    if (!cust) {
      onNotify('Enter buyer name or select a farmer.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await agrovetApi.recordSale(
        {
          batch_id: saleBatchId,
          qty: Math.max(1, Math.trunc(Number(saleQty || 1))),
          payment_method: saleMethod,
          farmer_id: farmer?.id || undefined,
          customer_name: cust,
          customer_phone: farmer?.phone || undefined,
          customer_id_no: farmer?.national_id_or_ref || undefined,
          permit_ref_note: salePermitNote.trim() || undefined,
          expected_harvest_date:
            saleMethod === 'seasonal_credit'
              ? saleHarvestDate || farmer?.expected_harvest_date || undefined
              : undefined,
        },
        sessionToken
      );
      onNotify(
        `Sale ${res.sale.sale_no} posted (${fmtKes(res.sale.total_minor)}) · Batch ${res.sale.batch_no}.`,
        'ok'
      );
      setSaleCustomer('');
      setSalePermitNote('');
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record batch sale.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickIntake = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inProductId || !inBatchNo.trim() || !inExpiry) {
      onNotify('Select product, batch number, and expiry date.', 'err');
      return;
    }
    const prod = productMap.get(inProductId);
    setSaving(true);
    try {
      const res = await agrovetApi.receiveBatch(
        {
          product_id: inProductId,
          batch_no: inBatchNo.trim(),
          expiry_date: inExpiry,
          initial_qty: Math.max(1, Math.trunc(Number(inQty || 1))),
          unit_cost_minor: prod?.default_cost_minor || 0,
          unit_price_minor: prod?.default_price_minor || 0,
          payment_method: inMethod,
        },
        sessionToken
      );
      onNotify(
        `Received batch ${res.batch.batch_no} (${res.batch.initial_qty} units) into stock.`,
        'ok'
      );
      setInBatchNo('');
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch intake failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayCreditId) {
      onNotify('Select an open seasonal harvest credit.', 'err');
      return;
    }
    const amtMinor = kesToMinorInt(Number(repayAmtKes || 0));
    if (amtMinor <= 0) {
      onNotify('Enter a positive repayment amount.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await agrovetApi.repayCredit(
        repayCreditId,
        {
          amount_minor: amtMinor,
          payment_method: repayMethod,
        },
        sessionToken
      );
      onNotify(
        `Repayment ${res.payment.receipt_no} recorded · Remaining ${fmtKes(res.credit_balance_minor)}.`,
        'ok'
      );
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Repayment failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const summary = data?.summary;
  const watchlistAlerts = useMemo(() => {
    if (!data) return [];
    const alerts: Array<{ id: string; label: string; detail: string; target: AgrovetSubTab }> = [];
    for (const r of data.recalls.filter((x) => x.status === 'ACTIVE').slice(0, 3)) {
      alerts.push({
        id: `rec_${r.id}`,
        label: `Recalled Batch ${r.batch_no}`,
        detail: `${r.affected_customers_count} buyer(s) · ${r.recall_reason}`,
        target: 'recalls',
      });
    }
    for (const b of data.batches
      .filter((x) => x.status === 'NEAR_EXPIRY' || x.status === 'EXPIRED')
      .slice(0, 3)) {
      const p = productMap.get(b.product_id);
      alerts.push({
        id: `exp_${b.id}`,
        label: `${b.status}: ${b.batch_no}`,
        detail: `${p?.product_name || 'Input'} · Exp ${b.expiry_date} (${b.remaining_qty} left)`,
        target: 'products_batches',
      });
    }
    for (const c of data.seasonal_credits
      .filter((x) => x.status === 'HARVEST_DUE' || x.status === 'OVERDUE')
      .slice(0, 3)) {
      const f = farmerMap.get(c.farmer_id);
      alerts.push({
        id: `crd_${c.id}`,
        label: `${c.status}: ${c.credit_no}`,
        detail: `${f?.full_name || c.farmer_id} · Harvest ${c.expected_harvest_date} · ${fmtKes(c.balance_minor)}`,
        target: 'farmers_credit',
      });
    }
    return alerts.slice(0, 5);
  }, [data, productMap, farmerMap]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 uppercase tracking-wide">
            <Sprout className="w-3.5 h-3.5" />
            <span>Agrovet & Farm Inputs Operations</span>
          </div>
          <h3 className="text-base font-semibold text-slate-900 mt-0.5">
            Counter Batch Traceability, Recalls & Harvest Credit Desk
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadWorkbench()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenErpModule('agrovet', 'products_batches')}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 whitespace-nowrap"
          >
            <span>Open Full Agrovet ERP</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Live Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3 border-t border-slate-200">
        <div>
          <p className="text-[11px] uppercase text-slate-500">Batch Stock Value (1210)</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
            {summary ? fmtKes(summary.stock_value_minor) : 'KES 0'}
          </p>
        </div>
        <div>
          <p className="text-[11px] uppercase text-slate-500">Expiry & Recall Watch</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
            {summary
              ? `${summary.near_expiry_batches_count} near-exp · ${summary.recalled_batches_count} recalled`
              : '0 near-exp'}
          </p>
        </div>
        <div>
          <p className="text-[11px] uppercase text-slate-500">Farmer Harvest Credit (1125)</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
            {summary ? fmtKes(summary.seasonal_credit_outstanding_minor) : 'KES 0'}
          </p>
        </div>
        <div>
          <p className="text-[11px] uppercase text-slate-500">Unverified Reg. Products</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
            {summary ? `${summary.unverified_products_count} / ${summary.products_count}` : '0'}
          </p>
        </div>
      </div>

      {/* Quick Action Tabs + Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-slate-200">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setQuickMode('batch_sale')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                quickMode === 'batch_sale'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Quick Batch Sale
            </button>
            <button
              type="button"
              onClick={() => setQuickMode('receive_batch')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                quickMode === 'receive_batch'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Receive Batch Intake
            </button>
            <button
              type="button"
              onClick={() => setQuickMode('harvest_repay')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                quickMode === 'harvest_repay'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Harvest Credit Repay
            </button>
          </div>

          {quickMode === 'batch_sale' && (
            <form onSubmit={(e) => void handleQuickSale(e)} className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={saleBatchId}
                  onChange={(e) => setSaleBatchId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="">-- Select Batch (FEFO) --</option>
                  {(data?.batches || []).map((b) => {
                    const p = productMap.get(b.product_id);
                    return (
                      <option key={b.id} value={b.id}>
                        {b.batch_no} · {p?.product_name || 'Item'} ({b.remaining_qty} left · {b.status})
                      </option>
                    );
                  })}
                </MazeSelect>
                <MazeSelect
                  value={saleFarmerId}
                  onChange={(e) => {
                    setSaleFarmerId(e.target.value);
                    const f = farmerMap.get(e.target.value);
                    if (f) {
                      setSaleCustomer(f.full_name);
                      if (f.expected_harvest_date) setSaleHarvestDate(f.expected_harvest_date);
                    }
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="">Walk-in Customer</option>
                  {(data?.farmers || []).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.full_name} ({f.farmer_no})
                    </option>
                  ))}
                </MazeSelect>
              </div>

              {isBatchBlocked && selectedBatch && (
                <div className="text-xs text-rose-700 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    Batch {selectedBatch.batch_no} is {selectedBatch.status} and blocked from sale.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <input
                  value={saleCustomer}
                  onChange={(e) => setSaleCustomer(e.target.value)}
                  placeholder="Buyer Name *"
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded col-span-2 sm:col-span-1"
                />
                <input
                  type="number"
                  min="1"
                  value={saleQty}
                  onChange={(e) => setSaleQty(e.target.value)}
                  placeholder="Qty"
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
                <MazeSelect
                  value={saleMethod}
                  onChange={(e) => setSaleMethod(e.target.value as AgrovetSalePaymentMethod)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank</option>
                  <option value="seasonal_credit">Seasonal Credit</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={saving || isBatchBlocked || !saleBatchId}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                >
                  Sell Batch
                </button>
              </div>

              {(selectedProduct?.restricted_flag === 1 ||
                selectedProduct?.permit_required === 1 ||
                saleMethod === 'seasonal_credit') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(selectedProduct?.restricted_flag === 1 ||
                    selectedProduct?.permit_required === 1) && (
                    <input
                      value={salePermitNote}
                      onChange={(e) => setSalePermitNote(e.target.value)}
                      placeholder="Buyer ID / Permit Note *"
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                    />
                  )}
                  {saleMethod === 'seasonal_credit' && (
                    <input
                      type="date"
                      value={saleHarvestDate}
                      onChange={(e) => setSaleHarvestDate(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  )}
                </div>
              )}
            </form>
          )}

          {quickMode === 'receive_batch' && (
            <form onSubmit={(e) => void handleQuickIntake(e)} className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <MazeSelect
                value={inProductId}
                onChange={(e) => setInProductId(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white col-span-2 sm:col-span-3"
              >
                <option value="">-- Select Product --</option>
                {(data?.products || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.product_code} · {p.product_name}
                  </option>
                ))}
              </MazeSelect>
              <input
                value={inBatchNo}
                onChange={(e) => setInBatchNo(e.target.value)}
                placeholder="Batch No *"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
              <input
                type="date"
                value={inExpiry}
                onChange={(e) => setInExpiry(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
              <input
                type="number"
                min="1"
                value={inQty}
                onChange={(e) => setInQty(e.target.value)}
                placeholder="Qty"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
              <MazeSelect
                value={inMethod}
                onChange={(e) => setInMethod(e.target.value as AgrovetIntakePaymentMethod)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="credit">Supplier Credit</option>
              </MazeSelect>
              <button
                type="submit"
                disabled={saving || !inProductId}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-50 col-span-1 sm:col-span-2 whitespace-nowrap"
              >
                Receive Batch Stock
              </button>
            </form>
          )}

          {quickMode === 'harvest_repay' && (
            <form onSubmit={(e) => void handleQuickRepay(e)} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <MazeSelect
                value={repayCreditId}
                onChange={(e) => {
                  setRepayCreditId(e.target.value);
                  const c = (data?.seasonal_credits || []).find((x) => x.id === e.target.value);
                  if (c) setRepayAmtKes(String(minorToKesDisplay(c.balance_minor)));
                }}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white sm:col-span-2"
              >
                <option value="">-- Open Harvest Credit --</option>
                {(data?.seasonal_credits || [])
                  .filter((c) => c.balance_minor > 0)
                  .map((c) => {
                    const f = farmerMap.get(c.farmer_id);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.credit_no} · {f?.full_name || c.farmer_id} ({fmtKes(c.balance_minor)})
                      </option>
                    );
                  })}
              </MazeSelect>
              <input
                type="number"
                min="1"
                value={repayAmtKes}
                onChange={(e) => setRepayAmtKes(e.target.value)}
                placeholder="Amount KES"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
              <div className="flex gap-1.5">
                <MazeSelect
                  value={repayMethod}
                  onChange={(e) => setRepayMethod(e.target.value as AgrovetCashMethod)}
                  className="px-2 py-1.5 text-xs border border-slate-300 rounded bg-white flex-1"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={saving || !repayCreditId}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  Post
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Expiry, Recall & Harvest Credit Watchlist */}
        <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-slate-200 pt-3 lg:pt-0 lg:pl-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
            <span>Expiry, Recall & Harvest Alerts</span>
            <button
              type="button"
              onClick={() => onOpenErpModule('agrovet', 'seasonal_demand')}
              className="text-[11px] font-medium text-emerald-700 hover:underline whitespace-nowrap"
            >
              Planting-Cycle Demand
            </button>
          </div>
          {watchlistAlerts.length === 0 ? (
            <p className="text-xs text-slate-500">
              No active recalls, near-expiry lots, or harvest-due credit alerts.
            </p>
          ) : (
            <div className="space-y-1.5">
              {watchlistAlerts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onOpenErpModule('agrovet', a.target)}
                  className="w-full text-left px-2.5 py-1.5 rounded border border-slate-200 hover:bg-slate-50 flex items-start justify-between gap-2"
                >
                  <div>
                    <div className="text-xs font-medium text-slate-900 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                      <span>{a.label}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">{a.detail}</div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                </button>
              ))}
            </div>
          )}

          {/* Direct Navigation Links */}
          <div className="grid grid-cols-3 gap-1.5 pt-2">
            <button
              type="button"
              onClick={() => onOpenErpModule('agrovet', 'products_batches')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <Package className="w-3 h-3" />
              <span>Batches</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('agrovet', 'recalls')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <ShieldAlert className="w-3 h-3" />
              <span>Recalls</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('agrovet', 'farmers_credit')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <Users className="w-3 h-3" />
              <span>Farmers</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('agrovet', 'sales_traceability')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <span>Trace Sales</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('agrovet', 'seasonal_demand')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <Calendar className="w-3 h-3" />
              <span>Seasons</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('agrovet', 'policies')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <span>Policies</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
