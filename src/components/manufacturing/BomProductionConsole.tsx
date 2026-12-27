import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cog,
  Factory,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import {
  completeProductionOrder,
  createBom,
  createProductionOrder,
  getManufacturingRules,
  issueProductionMaterials,
  listBoms,
  listProductionOrders,
  recordProductionLabour,
} from '../../lib/manufacturingApi.ts';
import { getEngineSwitches, toggleEngineSwitch } from '../../lib/projectsApi.ts';
import type {
  BillOfMaterialsRecord,
  ProductionCostVarianceRecord,
  ProductionOrderRecord,
} from '../../shared/manufacturing/bomEngine.ts';
import type { OperationsEngineRuleRecord } from '../../shared/engineSwitches.ts';
import type { VendorSku } from '../../shared/types.ts';

interface BomProductionConsoleProps {
  sessionToken: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type MfgTab = 'boms' | 'production_orders' | 'rules';

function fmtKesMinor(minor: number | null | undefined): string {
  const kes = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusBadge(status: string): string {
  if (status === 'ACTIVE' || status === 'COMPLETED' || status === 'CLOSED') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (status === 'RELEASED' || status === 'IN_PROGRESS') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export const BomProductionConsole: React.FC<BomProductionConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<MfgTab>('production_orders');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [boms, setBoms] = useState<BillOfMaterialsRecord[]>([]);
  const [orders, setOrders] = useState<
    Array<ProductionOrderRecord & { variances?: ProductionCostVarianceRecord[] }>
  >([]);
  const [rules, setRules] = useState<OperationsEngineRuleRecord[]>([]);

  // Create BOM Form
  const [bomName, setBomName] = useState('');
  const [fgSkuId, setFgSkuId] = useState(skus[0]?.id || '');
  const [rawSkuId, setRawSkuId] = useState(skus[1]?.id || skus[0]?.id || '');
  const [rawQtyPerBatch, setRawQtyPerBatch] = useState('2');
  const [stdLabHours, setStdLabHours] = useState('1');
  const [stdLabRateKes, setStdLabRateKes] = useState('500');

  // Create Production Order Form
  const [poBomId, setPoBomId] = useState('');
  const [poQty, setPoQty] = useState('10');

  // Labour recording target
  const [labOrderId, setLabOrderId] = useState('');
  const [labStaff, setLabStaff] = useState('Workshop Lead');
  const [labHours, setLabHours] = useState('1.5');
  const [labRateKes, setLabRateKes] = useState('500');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sw, b, o, r] = await Promise.all([
        getEngineSwitches(sessionToken),
        listBoms(sessionToken),
        listProductionOrders(sessionToken),
        getManufacturingRules(sessionToken),
      ]);
      setEngineEnabled(sw.effective?.BOM_PRODUCTION?.enabled ?? true);
      setBoms(b);
      setOrders(o);
      setRules(r.rules || []);
      if (!poBomId && b.length > 0) setPoBomId(b[0].id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load manufacturing data', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, onNotify, poBomId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!fgSkuId && skus.length > 0) setFgSkuId(skus[0].id);
    if (!rawSkuId && skus.length > 1) setRawSkuId(skus[1].id);
    else if (!rawSkuId && skus.length > 0) setRawSkuId(skus[0].id);
  }, [skus, fgSkuId, rawSkuId]);

  const handleToggleEngine = async () => {
    setBusy(true);
    try {
      await toggleEngineSwitch(
        { engine_key: 'BOM_PRODUCTION', enabled: !engineEnabled, verification_status: 'VERIFIED' },
        sessionToken
      );
      onNotify(`BOM & Production engine ${!engineEnabled ? 'enabled' : 'disabled'}.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle engine', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBom = async (e: React.FormEvent) => {
    e.preventDefault();
    const fg = skus.find((s) => s.id === fgSkuId);
    const raw = skus.find((s) => s.id === rawSkuId);
    if (!fg || !raw || !bomName.trim()) {
      onNotify('Provide BOM name, finished SKU, and raw material SKU.', 'err');
      return;
    }
    setBusy(true);
    try {
      await createBom(
        {
          name: bomName.trim(),
          finished_sku_id: fg.id,
          finished_sku_code: fg.sku_code || fg.id,
          finished_sku_name: fg.name,
          output_qty: 1,
          output_unit: fg.unit || 'unit',
          components: [
            {
              material_sku_id: raw.id,
              material_sku_code: raw.sku_code || raw.id,
              material_sku_name: raw.name,
              unit: raw.unit || 'unit',
              qty_per_batch_milli: Math.max(1, Math.round(Number(rawQtyPerBatch || 1) * 1000)),
              scrap_bps: 0,
              std_unit_cost_minor: Math.round(Number(raw.cost_price || 0) * 100),
            },
          ],
          operations: [
            {
              operation_name: 'Primary Production',
              std_hours_milli: Math.max(0, Math.round(Number(stdLabHours || 0) * 1000)),
              labour_rate_minor_per_hr: Math.max(0, Math.round(Number(stdLabRateKes || 0) * 100)),
            },
          ],
        },
        sessionToken
      );
      setBomName('');
      onNotify('Bill of Materials created.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create BOM', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poBomId || Number(poQty || 0) <= 0) {
      onNotify('Select a BOM and planned quantity > 0.', 'err');
      return;
    }
    setBusy(true);
    try {
      await createProductionOrder(
        { bom_id: poBomId, planned_qty: Number(poQty) },
        sessionToken
      );
      onNotify('Production order created & exploded.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create production order', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueMaterials = async (orderId: string) => {
    setBusy(true);
    try {
      await issueProductionMaterials(orderId, {}, sessionToken);
      onNotify('Raw materials issued to WIP (1345) & GL posted.', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to issue materials', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordLabour = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labOrderId) return;
    setBusy(true);
    try {
      await recordProductionLabour(
        labOrderId,
        {
          staff_name: labStaff.trim() || 'Operator',
          operation_name: 'Assembly & Conversion',
          actual_hours_milli: Math.max(1, Math.round(Number(labHours || 1) * 1000)),
          actual_rate_minor: Math.max(1, Math.round(Number(labRateKes || 0) * 100)),
        },
        sessionToken
      );
      setLabOrderId('');
      onNotify('Labour & overhead absorbed into WIP.', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record labour', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteOrder = async (order: ProductionOrderRecord) => {
    setBusy(true);
    try {
      await completeProductionOrder(
        order.id,
        { produced_qty: Number(order.planned_qty), post_variance: true },
        sessionToken
      );
      onNotify(`Order ${order.order_no} completed: WIP -> Finished Goods + variances posted.`, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to complete production order', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Bill of Materials (BOM) &amp; Production Orders
          </h3>
          <p className="text-xs text-slate-500">
            Raw Materials (1300) -&gt; Work-in-Progress (1345) -&gt; Finished Goods (1300) with standard cost variances (5112).
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isReadOnlyRole && (
            <Allow need="branches.manage"><button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleEngine()}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                engineEnabled
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-slate-100 border-slate-300 text-slate-700'
              }`}
            >
              Production: {engineEnabled ? 'ON' : 'OFF'}
            </button></Allow>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-2">
        {(
          [
            { id: 'production_orders', label: `Production Orders (${orders.length})`, icon: Factory },
            { id: 'boms', label: `Bills of Materials (${boms.length})`, icon: Layers },
            { id: 'rules', label: `Costing Rules (${rules.length})`, icon: Cog },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold min-w-0 ${
                tab === item.id
                  ? 'bg-[#ECFDF5] border-[#0F5132] text-[#0F5132]'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'production_orders' && (
        <div className="space-y-4">
          {!isReadOnlyRole && engineEnabled && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleCreateOrder}
              className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
            >
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">BOM Recipe</label>
                <MazeSelect
                  value={poBomId}
                  onChange={(e) => setPoBomId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                >
                  {boms.length === 0 && <option value="">Create a BOM first</option>}
                  {boms.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bom_code} · {b.name} ({b.finished_sku_name})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Planned Qty</label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={poQty}
                  onChange={(e) => setPoQty(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy || boms.length === 0}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Release Order
              </button>
            </form></Allow>
          )}

          {labOrderId && !isReadOnlyRole && (
            <Allow need="ledger.post"><form
              onSubmit={handleRecordLabour}
              className="rounded-xl border border-amber-300 bg-amber-50 p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Worker / Team</label>
                <input
                  type="text"
                  value={labStaff}
                  onChange={(e) => setLabStaff(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Actual Hours</label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={labHours}
                  onChange={(e) => setLabHours(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Rate (KES/hr)</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={labRateKes}
                  onChange={(e) => setLabRateKes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
              </div>
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white">
                Post Labour to WIP
              </button>
              <button
                type="button"
                onClick={() => setLabOrderId('')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
            </form></Allow>
          )}

          <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
            {orders.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No production orders yet. Create a BOM and release an order.
              </div>
            ) : (
              orders.map((ord) => (
                <div key={ord.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900">{ord.order_no}</span>
                        <span className="text-xs font-semibold text-slate-700">{ord.finished_sku_name}</span>
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${statusBadge(ord.status)}`}>
                          {ord.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                        Qty {ord.produced_qty}/{ord.planned_qty} · Mat {fmtKesMinor(ord.actual_material_minor)} · Lab {fmtKesMinor(ord.actual_labour_minor)} · WIP {fmtKesMinor(ord.wip_balance_minor)} · Var {fmtKesMinor(ord.total_variance_minor)}
                      </p>
                    </div>
                    {!isReadOnlyRole && engineEnabled && ord.status !== 'COMPLETED' && ord.status !== 'CLOSED' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Allow need="inventory.adjust"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleIssueMaterials(ord.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Issue Raw Materials
                        </button></Allow>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setLabOrderId(ord.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                        >
                          <Wrench className="w-3.5 h-3.5" />
                          Record Labour
                        </button>
                        {Number(ord.wip_balance_minor) > 0 && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCompleteOrder(ord)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Complete to FG
                          </button></Allow>
                        )}
                      </div>
                    )}
                  </div>
                  {ord.variances && ord.variances.length > 0 && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] font-mono text-slate-700 flex flex-wrap gap-4">
                      <span>Mat Price Var: {fmtKesMinor(ord.variances[0].material_price_var_minor)}</span>
                      <span>Mat Usage Var: {fmtKesMinor(ord.variances[0].material_usage_var_minor)}</span>
                      <span>Lab Rate Var: {fmtKesMinor(ord.variances[0].labour_rate_var_minor)}</span>
                      <span>Lab Eff Var: {fmtKesMinor(ord.variances[0].labour_efficiency_var_minor)}</span>
                      <span>OH Var: {fmtKesMinor(ord.variances[0].overhead_var_minor)}</span>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'boms' && (
        <div className="space-y-4">
          {!isReadOnlyRole && engineEnabled && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleCreateBom}
              className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">BOM Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Standard Loaf Batch"
                  value={bomName}
                  onChange={(e) => setBomName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Finished SKU</label>
                <MazeSelect
                  value={fgSkuId}
                  onChange={(e) => setFgSkuId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                >
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Raw Material SKU</label>
                <MazeSelect
                  value={rawSkuId}
                  onChange={(e) => setRawSkuId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                >
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Qty / Unit</label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={rawQtyPerBatch}
                  onChange={(e) => setRawQtyPerBatch(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Std Labour Hrs / Rate</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.1"
                    value={stdLabHours}
                    onChange={(e) => setStdLabHours(e.target.value)}
                    className="w-1/2 rounded-lg border border-slate-200 px-2 py-2 text-xs"
                  />
                  <input
                    type="number"
                    step="1"
                    value={stdLabRateKes}
                    onChange={(e) => setStdLabRateKes(e.target.value)}
                    className="w-1/2 rounded-lg border border-slate-200 px-2 py-2 text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy || skus.length === 0}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Save BOM
              </button>
            </form></Allow>
          )}

          <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
            {boms.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No Bills of Materials defined yet.</div>
            ) : (
              boms.map((b) => (
                <div key={b.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">{b.bom_code} r{b.revision}</span>
                      <span className="text-xs font-semibold text-slate-800">{b.name}</span>
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${statusBadge(b.status)}`}>
                        {b.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                      Output: {b.output_qty} {b.output_unit} {b.finished_sku_name} · Std Mat {fmtKesMinor(b.std_batch_cost_minor)} · Std Lab {fmtKesMinor(b.std_labour_cost_minor)}
                    </p>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {b.components?.length || 0} component(s) · {b.operations?.length || 0} op(s)
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'rules' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="p-3 font-semibold">Rule Code</th>
                <th className="p-3 font-semibold">Value</th>
                <th className="p-3 font-semibold">Effective From</th>
                <th className="p-3 font-semibold">Verification</th>
                <th className="p-3 font-semibold">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="p-3 font-mono font-semibold text-slate-900">{r.rule_code}</td>
                  <td className="p-3 font-mono">{r.rule_value_text ?? r.rule_value_bps ?? '-'}</td>
                  <td className="p-3 font-mono">{r.effective_from}</td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded border text-[11px] font-semibold bg-amber-50 border-amber-200 text-amber-800">
                      {r.verification_status}
                    </span>
                  </td>
                  <td className="p-3 text-slate-600">{r.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
