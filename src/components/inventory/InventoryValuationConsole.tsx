import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Boxes,
  CheckCircle2,
  Layers,
  PackageCheck,
  RefreshCw,
  Scale,
  Settings2,
  Ship,
  TrendingDown,
} from 'lucide-react';
import {
  inventoryValuationApi,
  type InventoryMovementRow,
  type InventoryPoliciesResponse,
  type InventorySkuSummaryRow,
} from '../../lib/inventoryValuationApi.ts';
import type {
  InventoryValuationMethod,
  LandedCostBasis,
  SkuValuationState,
  StockAdjustmentReasonCode,
} from '../../shared/inventory/valuation.ts';
import type { VendorSku } from '../../shared/types.ts';

interface InventoryValuationConsoleProps {
  sessionToken: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type InvTab = 'overview' | 'policies' | 'operations' | 'transit_consignment';

const METHODS: InventoryValuationMethod[] = [
  'WEIGHTED_AVERAGE',
  'FIFO',
  'MOVING_AVERAGE',
  'SPECIFIC_IDENTIFICATION',
  'STANDARD_COST',
];

const ADJ_REASONS: StockAdjustmentReasonCode[] = [
  'CYCLE_COUNT_GAIN',
  'CYCLE_COUNT_LOSS',
  'DAMAGE',
  'SPOILAGE_EXPIRY',
  'THEFT_SHRINKAGE',
  'OPENING_BALANCE',
  'REVALUATION',
  'OTHER',
];

function fmtMinorKes(minor: number | null | undefined): string {
  const kes = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function kesToMinor(val: string): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export const InventoryValuationConsole: React.FC<InventoryValuationConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<InvTab>('overview');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [policiesData, setPoliciesData] = useState<InventoryPoliciesResponse | null>(null);
  const [summaries, setSummaries] = useState<InventorySkuSummaryRow[]>([]);
  const [movements, setMovements] = useState<InventoryMovementRow[]>([]);
  const [selectedSkuId, setSelectedSkuId] = useState<string>(() => skus[0]?.id || '');
  const [skuValuation, setSkuValuation] = useState<SkuValuationState | null>(null);
  const [skuMovements, setSkuMovements] = useState<InventoryMovementRow[]>([]);

  // Policy form
  const [polCategory, setPolCategory] = useState('*');
  const [polMethod, setPolMethod] = useState<InventoryValuationMethod>('WEIGHTED_AVERAGE');
  const [polEffectiveFrom, setPolEffectiveFrom] = useState(todayIso);
  const [polReason, setPolReason] = useState('');

  // Standard cost form
  const [stdSkuId, setStdSkuId] = useState<string>(() => skus[0]?.id || '');
  const [stdCostKes, setStdCostKes] = useState('');
  const [stdEffectiveFrom, setStdEffectiveFrom] = useState(todayIso);
  const [stdReason, setStdReason] = useState('');

  // Receipt / Issue / Adjustment / NRV / Landed Cost
  const [opSkuId, setOpSkuId] = useState<string>(() => skus[0]?.id || '');
  const [opDate, setOpDate] = useState(todayIso);
  const [rcptQty, setRcptQty] = useState('10');
  const [rcptUnitCostKes, setRcptUnitCostKes] = useState('100');
  const [rcptLandedKes, setRcptLandedKes] = useState('0');
  const [rcptLot, setRcptLot] = useState('');

  const [issQty, setIssQty] = useState('2');
  const [issLot, setIssLot] = useState('');

  const [adjDelta, setAdjDelta] = useState('-1');
  const [adjReasonCode, setAdjReasonCode] = useState<StockAdjustmentReasonCode>('CYCLE_COUNT_LOSS');
  const [adjNote, setAdjNote] = useState('');

  const [nrvSellKes, setNrvSellKes] = useState('');
  const [nrvCostToSellKes, setNrvCostToSellKes] = useState('0');
  const [nrvNote, setNrvNote] = useState('');

  const [landedBasis, setLandedBasis] = useState<LandedCostBasis>('VALUE');
  const [landedFreightKes, setLandedFreightKes] = useState('0');
  const [landedCustomsKes, setLandedCustomsKes] = useState('0');
  const [landedHandlingKes, setLandedHandlingKes] = useState('0');
  const [landedBaseValKes, setLandedBaseValKes] = useState('1000');
  const [landedQty, setLandedQty] = useState('10');

  // GIT & Consignment
  const [gitSupplier, setGitSupplier] = useState('');
  const [gitRef, setGitRef] = useState('');
  const [gitQty, setGitQty] = useState('10');
  const [gitCostKes, setGitCostKes] = useState('100');
  const [gitReceiveId, setGitReceiveId] = useState('');
  const [gitReceiveQty, setGitReceiveQty] = useState('10');
  const [gitShortQty, setGitShortQty] = useState('0');

  const [cnsAction, setCnsAction] = useState<
    'OUT_DISPATCH' | 'OUT_SALE' | 'OUT_RETURN' | 'IN_RECEIPT' | 'IN_SALE' | 'IN_RETURN'
  >('OUT_DISPATCH');
  const [cnsId, setCnsId] = useState('');
  const [cnsCounterparty, setCnsCounterparty] = useState('');
  const [cnsQty, setCnsQty] = useState('5');
  const [cnsRemitKes, setCnsRemitKes] = useState('100');

  useEffect(() => {
    if (!selectedSkuId && skus.length > 0) setSelectedSkuId(skus[0].id);
    if (!stdSkuId && skus.length > 0) setStdSkuId(skus[0].id);
    if (!opSkuId && skus.length > 0) setOpSkuId(skus[0].id);
  }, [opSkuId, selectedSkuId, skus, stdSkuId]);

  const skuNameFor = (skuId: string): string => {
    const match = skus.find((s) => s.id === skuId);
    return match ? `${match.name} (${match.sku_code})` : skuId;
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [polRes, valRes] = await Promise.all([
        inventoryValuationApi.getPolicies(sessionToken),
        inventoryValuationApi.getValuation(sessionToken),
      ]);
      setPoliciesData(polRes);
      setSummaries(valRes.sku_summaries || []);
      setMovements(valRes.recent_movements || []);

      const targetSku = selectedSkuId || valRes.sku_summaries?.[0]?.sku_id || skus[0]?.id || '';
      if (targetSku) {
        setSelectedSkuId(targetSku);
        const detail = await inventoryValuationApi.getValuation(sessionToken, {
          skuId: targetSku,
        });
        setSkuValuation(detail.valuation || null);
        setSkuMovements(detail.movements || []);
      } else {
        setSkuValuation(null);
        setSkuMovements([]);
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load inventory valuation data',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify, selectedSkuId, sessionToken, skus]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const inspectSku = async (skuId: string) => {
    setSelectedSkuId(skuId);
    if (!skuId) return;
    try {
      const detail = await inventoryValuationApi.getValuation(sessionToken, { skuId });
      setSkuValuation(detail.valuation || null);
      setSkuMovements(detail.movements || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to inspect SKU valuation', 'err');
    }
  };

  const runAction = async (fn: () => Promise<void>, successMsg: string) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await fn();
      onNotify(successMsg, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Operation failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Sub-Tabs */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            IAS 2 Inventory Costing · Effective-Dated Policies &amp; Subledger
          </p>
          <h3 className="text-lg font-bold text-slate-900 mt-0.5">
            Inventory Valuation, Cost Layers, Landed Cost &amp; GIT
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
            {(
              [
                { id: 'overview', label: 'Valuation & Layers', icon: Layers },
                { id: 'policies', label: 'Policies & Std Cost', icon: Settings2 },
                { id: 'operations', label: 'Receipts, COGS & NRV', icon: Scale },
                { id: 'transit_consignment', label: 'GIT & Consignment', icon: Ship },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-2.5 py-2 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 min-w-0 transition-colors ${
                    tab === t.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Effective Policy Banner */}
      {policiesData && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Default Active Valuation Method</p>
            <p className="text-base font-bold text-slate-900 mt-1">
              {policiesData.effective.method.replace(/_/g, ' ')}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Source: {policiesData.effective.source} · As of {policiesData.as_of_date}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Tracked Cost Layer SKUs</p>
            <p className="text-base font-mono font-bold text-slate-900 mt-1">
              {summaries.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Total Carrying Value:{' '}
              {fmtMinorKes(summaries.reduce((s, r) => s + Number(r.total_value_minor || 0), 0))}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Recent Subledger Movements</p>
            <p className="text-base font-mono font-bold text-slate-900 mt-1">
              {movements.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Standard Cost Rules: {policiesData.standard_costs.length}
            </p>
          </div>
        </div>
      )}

      {/* ---------------- OVERVIEW & LAYERS TAB ---------------- */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Boxes className="w-4 h-4 text-slate-500" />
                SKU Carrying Value Summary
              </h4>
            </div>
            <div className="flex items-center gap-2">
              <MazeSelect
                value={selectedSkuId}
                onChange={(e) => void inspectSku(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="">Select SKU to inspect…</option>
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.sku_code})
                  </option>
                ))}
                {summaries
                  .filter((sum) => !skus.some((s) => s.id === sum.sku_id))
                  .map((sum) => (
                    <option key={sum.sku_id} value={sum.sku_id}>
                      {sum.sku_id} ({sum.category})
                    </option>
                  ))}
              </MazeSelect>
            </div>
            {summaries.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No active cost layers recorded yet. Post a receipt or opening balance adjustment to
                seed cost layers.
              </p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-2.5 text-left font-semibold">SKU</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Qty</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Carrying Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summaries.map((s) => (
                      <tr
                        key={s.sku_id}
                        onClick={() => void inspectSku(s.sku_id)}
                        className={`cursor-pointer hover:bg-slate-50 ${
                          selectedSkuId === s.sku_id ? 'bg-emerald-50/50' : ''
                        }`}
                      >
                        <td className="py-2 px-2.5 font-medium text-slate-900">
                          {skuNameFor(s.sku_id)}
                          <span className="block text-[10px] text-slate-500">
                            {s.active_layers} layer(s)
                          </span>
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {s.total_qty}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold">
                          {fmtMinorKes(s.total_value_minor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  {selectedSkuId ? skuNameFor(selectedSkuId) : 'SKU Layer Inspector'}
                </h4>
                {skuValuation && (
                  <p className="text-xs text-slate-500">
                    Method: {skuValuation.method} · On Hand: {skuValuation.qty_on_hand} · Avg Unit:{' '}
                    {fmtMinorKes(skuValuation.avg_unit_cost_minor)} · Total:{' '}
                    {fmtMinorKes(skuValuation.total_value_minor)}
                  </p>
                )}
              </div>
            </div>

            {skuValuation && skuValuation.layers.length > 0 ? (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-2.5 text-left font-semibold">Receipt Date</th>
                      <th className="py-2 px-2.5 text-left font-semibold">Lot / Batch</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Remaining</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Unit Cost</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Landed</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Carrying Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {skuValuation.layers.map((lyr) => (
                      <tr key={lyr.id}>
                        <td className="py-2 px-2.5 font-mono text-slate-700">{lyr.receipt_date}</td>
                        <td className="py-2 px-2.5 text-slate-600">
                          {lyr.lot_or_serial || lyr.batch_no || lyr.layer_type}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {lyr.remaining_qty}/{lyr.original_qty}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {fmtMinorKes(lyr.unit_cost_minor)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {fmtMinorKes(lyr.landed_addon_minor)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold">
                          {fmtMinorKes(lyr.remaining_value_minor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-3">
                Select a SKU with active receipts to view its individual cost layers.
              </p>
            )}

            <div className="space-y-2">
              <h5 className="text-xs font-bold text-slate-700">
                {selectedSkuId ? 'SKU Movement History' : 'Recent Movements'}
              </h5>
              <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-64 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-2.5 text-left font-semibold">Date</th>
                      <th className="py-2 px-2.5 text-left font-semibold">Type</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Qty Δ</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Amount</th>
                      <th className="py-2 px-2.5 text-left font-semibold">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selectedSkuId ? skuMovements : movements).slice(0, 30).map((mv) => (
                      <tr key={mv.id}>
                        <td className="py-1.5 px-2.5 font-mono text-slate-600">{mv.movement_date}</td>
                        <td className="py-1.5 px-2.5 font-semibold text-slate-800">{mv.movement_type}</td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                          {mv.qty_delta > 0 ? `+${mv.qty_delta}` : mv.qty_delta}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                          {fmtMinorKes(mv.total_cost_minor)}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-500 truncate max-w-[180px]">
                          {mv.reason_note || mv.reason_code || mv.journal_id || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ---------------- POLICIES & STANDARD COST TAB ---------------- */}
      {tab === 'policies' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              Effective-Dated Valuation Policy
            </h4>
            <Allow need="inventory.adjust"><form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(
                  async () => {
                    await inventoryValuationApi.savePolicy(sessionToken, {
                      category: polCategory.trim() || '*',
                      method: polMethod,
                      effective_from: polEffectiveFrom,
                      reason: polReason.trim() || 'Policy configuration update',
                      verification_status: 'VERIFIED',
                    });
                    setPolReason('');
                  },
                  `Saved ${polMethod} valuation policy for ${polCategory || '*'}`
                );
              }}
              className="space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">
                    Category (* for all)
                  </label>
                  <input
                    type="text"
                    value={polCategory}
                    onChange={(e) => setPolCategory(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Method</label>
                  <MazeSelect
                    value={polMethod}
                    onChange={(e) => setPolMethod(e.target.value as InventoryValuationMethod)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Effective From</label>
                  <input
                    type="date"
                    value={polEffectiveFrom}
                    onChange={(e) => setPolEffectiveFrom(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Reason / Audit Note</label>
                  <input
                    type="text"
                    value={polReason}
                    onChange={(e) => setPolReason(e.target.value)}
                    placeholder="IAS 2 policy adoption"
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                >
                  {busy ? 'Saving…' : 'Save Valuation Policy'}
                </button>
              )}
            </form></Allow>

            {policiesData && policiesData.policies.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-2.5 text-left font-semibold">Category</th>
                      <th className="py-2 px-2.5 text-left font-semibold">Method</th>
                      <th className="py-2 px-2.5 text-left font-semibold">Effective</th>
                      <th className="py-2 px-2.5 text-left font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {policiesData.policies.map((p) => (
                      <tr key={p.id}>
                        <td className="py-1.5 px-2.5 font-mono">{p.category}</td>
                        <td className="py-1.5 px-2.5 font-semibold">{p.method}</td>
                        <td className="py-1.5 px-2.5 font-mono">{p.effective_from}</td>
                        <td className="py-1.5 px-2.5">
                          <span
                            className={`text-[11px] font-semibold ${
                              p.verification_status === 'VERIFIED'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {p.verification_status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              SKU Standard Costs (PPV Variance Tracking)
            </h4>
            <Allow need="inventory.adjust"><form
              onSubmit={(e) => {
                e.preventDefault();
                if (!stdSkuId) {
                  onNotify('Select or enter a SKU ID first.', 'err');
                  return;
                }
                void runAction(
                  async () => {
                    await inventoryValuationApi.saveStandardCost(sessionToken, {
                      sku_id: stdSkuId,
                      standard_cost_minor: kesToMinor(stdCostKes),
                      effective_from: stdEffectiveFrom,
                      reason: stdReason.trim() || 'Standard cost revision',
                      verification_status: 'VERIFIED',
                    });
                    setStdCostKes('');
                    setStdReason('');
                  },
                  'Saved effective-dated standard cost'
                );
              }}
              className="space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">SKU</label>
                  <MazeSelect
                    value={stdSkuId}
                    onChange={(e) => setStdSkuId(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Select SKU…</option>
                    {skus.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.sku_code})
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">
                    Standard Cost (KES)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={stdCostKes}
                    onChange={(e) => setStdCostKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Effective From</label>
                  <input
                    type="date"
                    value={stdEffectiveFrom}
                    onChange={(e) => setStdEffectiveFrom(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Reason</label>
                  <input
                    type="text"
                    value={stdReason}
                    onChange={(e) => setStdReason(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                >
                  {busy ? 'Saving…' : 'Set Standard Cost'}
                </button>
              )}
            </form></Allow>

            {policiesData && policiesData.standard_costs.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-2.5 text-left font-semibold">SKU</th>
                      <th className="py-2 px-2.5 text-right font-semibold">Standard Cost</th>
                      <th className="py-2 px-2.5 text-left font-semibold">Effective</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {policiesData.standard_costs.map((sc) => (
                      <tr key={sc.id}>
                        <td className="py-1.5 px-2.5">{skuNameFor(sc.sku_id)}</td>
                        <td className="py-1.5 px-2.5 text-right font-mono font-semibold">
                          {fmtMinorKes(sc.standard_cost_minor)}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono">{sc.effective_from}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ---------------- OPERATIONS TAB (RECEIPTS, COGS, LANDED COST, NRV, ADJUSTMENTS) ---------------- */}
      {tab === 'operations' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-600 mb-1">Target SKU</label>
              <MazeSelect
                value={opSkuId}
                onChange={(e) => setOpSkuId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">Select SKU…</option>
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.sku_code})
                  </option>
                ))}
              </MazeSelect>
            </div>
            <div>
              <label className="block font-medium text-slate-600 mb-1">Posting Date</label>
              <input
                type="date"
                value={opDate}
                onChange={(e) => setOpDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Post Receipt */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <PackageCheck className="w-4 h-4 text-emerald-600" />
                Post Inventory Receipt (Cost Layer)
              </h4>
              <Allow need="purchases.create"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!opSkuId) return onNotify('Select a SKU first.', 'err');
                  void runAction(
                    () =>
                      inventoryValuationApi
                        .postReceipt(sessionToken, {
                          sku_id: opSkuId,
                          receipt_date: opDate,
                          qty: Number(rcptQty || 0),
                          unit_cost_minor: kesToMinor(rcptUnitCostKes),
                          landed_addon_minor: kesToMinor(rcptLandedKes),
                          ...(rcptLot.trim() ? { lot_or_serial: rcptLot.trim() } : {}),
                        })
                        .then(() => undefined),
                    'Posted inventory receipt & updated cost layers'
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
              >
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Qty</label>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={rcptQty}
                    onChange={(e) => setRcptQty(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Unit Cost (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={rcptUnitCostKes}
                    onChange={(e) => setRcptUnitCostKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Landed Add-on (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={rcptLandedKes}
                    onChange={(e) => setRcptLandedKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Lot / Serial (Opt)</label>
                  <input
                    type="text"
                    value={rcptLot}
                    onChange={(e) => setRcptLot(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                {!isReadOnlyRole && (
                  <button
                    type="submit"
                    disabled={busy}
                    className="col-span-2 px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                  >
                    Post Receipt to Ledger
                  </button>
                )}
              </form></Allow>
            </section>

            {/* Post Issue / COGS */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-slate-600" />
                Post Inventory Issue / COGS
              </h4>
              <Allow need="inventory.adjust"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!opSkuId) return onNotify('Select a SKU first.', 'err');
                  void runAction(
                    () =>
                      inventoryValuationApi
                        .postIssue(sessionToken, {
                          sku_id: opSkuId,
                          issue_date: opDate,
                          qty: Number(issQty || 0),
                          ...(issLot.trim() ? { lot_or_serial: issLot.trim() } : {}),
                        })
                        .then(() => undefined),
                    'Posted inventory issue & COGS journal'
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
              >
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Issue Qty</label>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={issQty}
                    onChange={(e) => setIssQty(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Specific Lot (Opt)</label>
                  <input
                    type="text"
                    value={issLot}
                    onChange={(e) => setIssLot(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                {!isReadOnlyRole && (
                  <button
                    type="submit"
                    disabled={busy}
                    className="col-span-2 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                  >
                    Issue Stock &amp; Recognize COGS
                  </button>
                )}
              </form></Allow>
            </section>

            {/* Landed Cost Allocation */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">
                Allocate Landed Costs (Freight / Customs)
              </h4>
              <Allow need="purchases.create"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!opSkuId) return onNotify('Select a SKU first.', 'err');
                  void runAction(
                    () =>
                      inventoryValuationApi
                        .postLandedCosts(sessionToken, {
                          allocation_date: opDate,
                          basis: landedBasis,
                          freight_minor: kesToMinor(landedFreightKes),
                          customs_minor: kesToMinor(landedCustomsKes),
                          handling_minor: kesToMinor(landedHandlingKes),
                          lines: [
                            {
                              sku_id: opSkuId,
                              qty: Math.max(0.01, Number(landedQty || 1)),
                              base_value_minor: kesToMinor(landedBaseValKes),
                            },
                          ],
                        })
                        .then(() => undefined),
                    'Allocated landed cost across cost layers'
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs"
              >
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Basis</label>
                  <MazeSelect
                    value={landedBasis}
                    onChange={(e) => setLandedBasis(e.target.value as LandedCostBasis)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="VALUE">VALUE</option>
                    <option value="QTY">QTY</option>
                    <option value="WEIGHT">WEIGHT</option>
                    <option value="EQUAL">EQUAL</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Line Qty</label>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={landedQty}
                    onChange={(e) => setLandedQty(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Base Val (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={landedBaseValKes}
                    onChange={(e) => setLandedBaseValKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Freight (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={landedFreightKes}
                    onChange={(e) => setLandedFreightKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Customs (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={landedCustomsKes}
                    onChange={(e) => setLandedCustomsKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Handling (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={landedHandlingKes}
                    onChange={(e) => setLandedHandlingKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                {!isReadOnlyRole && (
                  <button
                    type="submit"
                    disabled={busy}
                    className="col-span-3 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                  >
                    Allocate Landed Cost
                  </button>
                )}
              </form></Allow>
            </section>

            {/* Stock Adjustment & NRV Write-Down */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <TrendingDown className="w-4 h-4 text-amber-600" />
                Stock Adjustment &amp; NRV Write-Down
              </h4>
              <Allow need="inventory.adjust"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!opSkuId) return onNotify('Select a SKU first.', 'err');
                  void runAction(
                    () =>
                      inventoryValuationApi
                        .postAdjustment(sessionToken, {
                          sku_id: opSkuId,
                          entry_date: opDate,
                          qty_delta: Number(adjDelta || 0),
                          reason_code: adjReasonCode,
                          reason_note: adjNote.trim() || adjReasonCode,
                        })
                        .then(() => undefined),
                    'Posted governed stock adjustment'
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs border-b border-slate-100 pb-4"
              >
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Qty Δ</label>
                  <input
                    type="number"
                    step="any"
                    value={adjDelta}
                    onChange={(e) => setAdjDelta(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Reason Code</label>
                  <MazeSelect
                    value={adjReasonCode}
                    onChange={(e) => setAdjReasonCode(e.target.value as StockAdjustmentReasonCode)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {ADJ_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Reason Note</label>
                  <input
                    type="text"
                    required
                    value={adjNote}
                    onChange={(e) => setAdjNote(e.target.value)}
                    placeholder="Cycle count diff"
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                {!isReadOnlyRole && (
                  <button
                    type="submit"
                    disabled={busy}
                    className="col-span-3 px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 font-semibold"
                  >
                    Post Stock Adjustment
                  </button>
                )}
              </form></Allow>

              <Allow need="inventory.adjust"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!opSkuId) return onNotify('Select a SKU first.', 'err');
                  void runAction(
                    () =>
                      inventoryValuationApi
                        .postWriteDown(sessionToken, {
                          sku_id: opSkuId,
                          entry_date: opDate,
                          estimated_selling_price_per_unit_minor: kesToMinor(nrvSellKes),
                          estimated_costs_to_sell_per_unit_minor: kesToMinor(nrvCostToSellKes),
                          reason_note: nrvNote.trim() || 'IAS 2 NRV assessment',
                        })
                        .then(() => undefined),
                    'Assessed & posted NRV write-down'
                  );
                }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs"
              >
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Est. Sell (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={nrvSellKes}
                    onChange={(e) => setNrvSellKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Costs to Sell</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={nrvCostToSellKes}
                    onChange={(e) => setNrvCostToSellKes(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">NRV Note</label>
                  <input
                    type="text"
                    value={nrvNote}
                    onChange={(e) => setNrvNote(e.target.value)}
                    disabled={isReadOnlyRole}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                {!isReadOnlyRole && (
                  <button
                    type="submit"
                    disabled={busy}
                    className="col-span-3 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                  >
                    Evaluate &amp; Post NRV Write-Down
                  </button>
                )}
              </form></Allow>
            </section>
          </div>
        </div>
      )}

      {/* ---------------- GIT & CONSIGNMENT TAB ---------------- */}
      {tab === 'transit_consignment' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              Goods in Transit (GIT Dispatch &amp; Receive)
            </h4>
            <Allow need="purchases.create"><form
              onSubmit={(e) => {
                e.preventDefault();
                if (!opSkuId) return onNotify('Select a SKU first.', 'err');
                void runAction(
                  async () => {
                    const res = await inventoryValuationApi.postGitDispatch(sessionToken, {
                      sku_id: opSkuId,
                      supplier_name: gitSupplier.trim(),
                      shipment_ref: gitRef.trim() || undefined,
                      dispatch_date: opDate,
                      qty: Number(gitQty || 0),
                      unit_cost_minor: kesToMinor(gitCostKes),
                    });
                    if (typeof res.git_id === 'string') setGitReceiveId(res.git_id);
                  },
                  'Dispatched shipment into Goods in Transit (1310)'
                );
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs border-b border-slate-100 pb-4"
            >
              <div>
                <label className="block font-medium text-slate-600 mb-1">SKU</label>
                <MazeSelect
                  value={opSkuId}
                  onChange={(e) => setOpSkuId(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Select SKU…</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.sku_code})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Supplier Name *</label>
                <input
                  type="text"
                  required
                  value={gitSupplier}
                  onChange={(e) => setGitSupplier(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Qty</label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={gitQty}
                  onChange={(e) => setGitQty(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Unit Cost (KES)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={gitCostKes}
                  onChange={(e) => setGitCostKes(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-slate-600 mb-1">Shipment Ref (Opt)</label>
                <input
                  type="text"
                  value={gitRef}
                  onChange={(e) => setGitRef(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="col-span-2 px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Dispatch Goods in Transit
                </button>
              )}
            </form></Allow>

            <Allow need="purchases.create"><form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(
                  () =>
                    inventoryValuationApi
                      .postGitReceive(sessionToken, {
                        git_id: gitReceiveId.trim(),
                        receive_date: opDate,
                        qty_received: Number(gitReceiveQty || 0),
                        qty_short: Number(gitShortQty || 0),
                      })
                      .then(() => undefined),
                  'Received GIT shipment into warehouse inventory'
                );
              }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs"
            >
              <div>
                <label className="block font-medium text-slate-600 mb-1">GIT ID *</label>
                <input
                  type="text"
                  required
                  value={gitReceiveId}
                  onChange={(e) => setGitReceiveId(e.target.value)}
                  placeholder="git_..."
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Qty Received</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={gitReceiveQty}
                  onChange={(e) => setGitReceiveQty(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Qty Short</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={gitShortQty}
                  onChange={(e) => setGitShortQty(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="col-span-3 px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                >
                  Receive GIT into Warehouse Valuation
                </button>
              )}
            </form></Allow>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              Consignment Stock (Consignor / Consignee)
            </h4>
            <Allow need="inventory.adjust"><form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(
                  async () => {
                    const res = await inventoryValuationApi.postConsignment(sessionToken, {
                      action: cnsAction,
                      ...(cnsId.trim() ? { consignment_id: cnsId.trim() } : {}),
                      ...(opSkuId ? { sku_id: opSkuId } : {}),
                      ...(cnsCounterparty.trim() ? { counterparty_name: cnsCounterparty.trim() } : {}),
                      qty: Number(cnsQty || 0),
                      ...(cnsAction === 'IN_RECEIPT'
                        ? { agreed_remit_minor: kesToMinor(cnsRemitKes) }
                        : {}),
                      entry_date: opDate,
                    });
                    if (typeof res.consignment_id === 'string') setCnsId(res.consignment_id);
                  },
                  `Recorded consignment action: ${cnsAction}`
                );
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
            >
              <div>
                <label className="block font-medium text-slate-600 mb-1">Action</label>
                <MazeSelect
                  value={cnsAction}
                  onChange={(e) => setCnsAction(e.target.value as typeof cnsAction)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="OUT_DISPATCH">OUT_DISPATCH (Consign out)</option>
                  <option value="OUT_SALE">OUT_SALE (Consignee sold)</option>
                  <option value="OUT_RETURN">OUT_RETURN (Returned)</option>
                  <option value="IN_RECEIPT">IN_RECEIPT (Memo stock received)</option>
                  <option value="IN_SALE">IN_SALE (Sold consignor stock)</option>
                  <option value="IN_RETURN">IN_RETURN (Returned to consignor)</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">SKU</label>
                <MazeSelect
                  value={opSkuId}
                  onChange={(e) => setOpSkuId(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Select SKU…</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.sku_code})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Counterparty Name</label>
                <input
                  type="text"
                  value={cnsCounterparty}
                  onChange={(e) => setCnsCounterparty(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Consignment ID (for follow-up)</label>
                <input
                  type="text"
                  value={cnsId}
                  onChange={(e) => setCnsId(e.target.value)}
                  placeholder="cns_..."
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Qty</label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={cnsQty}
                  onChange={(e) => setCnsQty(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Agreed Remit / Unit (KES)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={cnsRemitKes}
                  onChange={(e) => setCnsRemitKes(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="col-span-2 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                >
                  Submit Consignment Entry
                </button>
              )}
            </form></Allow>
          </section>
        </div>
      )}
    </div>
  );
};
