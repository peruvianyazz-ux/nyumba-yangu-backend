import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import { useProductCategories } from '../taxonomy/useProductCategories.ts';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Barcode,
  Boxes,
  Check,
  ClipboardCheck,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import {
  approveStocktakeSession,
  createStocktakeSession,
  createTransferOrder,
  dispatchTransferOrder,
  fetchStocktakeSessions,
  fetchTransferOrders,
  fetchWarehouseStock,
  mutateReservation,
  postStocktakeAdjustments,
  receiveTransferOrder,
  saveWarehouseUnit,
  submitStocktakeForReview,
  upsertReorderRule,
  type StocktakeSessionWithLines,
  type StockTransferOrderWithLines,
  type WarehouseBranchDto,
  type WarehouseSkuDto,
  type WarehouseUnitDto,
} from '../../lib/warehouseApi.ts';
import type {
  StockReservationRecord,
  StockReservationRefType,
  WarehouseReorderRuleRecord,
  WarehouseStockProjection,
} from '../../shared/warehouse/transfersAndStocktake.ts';
import { BarcodeCountScreen } from './BarcodeCountScreen.tsx';

interface WarehouseOperationsConsoleProps {
  sessionToken?: string | null;
  businessUid: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onRefreshErp?: () => void;
}

type WhTab = 'stock' | 'reservations' | 'transfers' | 'stocktakes';

function fmtMinorKes(minor: number): string {
  const kes = Number(minor || 0) / 100;
  return `KES ${kes.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const WarehouseOperationsConsole: React.FC<WarehouseOperationsConsoleProps> = ({
  sessionToken,
  businessUid,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<WhTab>('stock');
  const [loading, setLoading] = useState(false);
  const [branches, setBranches] = useState<WarehouseBranchDto[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseUnitDto[]>([]);
  const [skus, setSkus] = useState<WarehouseSkuDto[]>([]);
  const [stockRows, setStockRows] = useState<WarehouseStockProjection[]>([]);
  const [rules, setRules] = useState<WarehouseReorderRuleRecord[]>([]);
  const [reservations, setReservations] = useState<StockReservationRecord[]>([]);
  const [transfers, setTransfers] = useState<StockTransferOrderWithLines[]>([]);
  const [stocktakes, setStocktakes] = useState<StocktakeSessionWithLines[]>([]);
  const [activeCountSessionId, setActiveCountSessionId] = useState<string | null>(null);

  // Add Warehouse form
  const [showNewWh, setShowNewWh] = useState(false);
  const [whBranch, setWhBranch] = useState('main');
  const [whCode, setWhCode] = useState('');
  const [whName, setWhName] = useState('');

  // Reorder Rule form
  const [showRuleForm, setShowRuleForm] = useState(false);
  const [ruleBranch, setRuleBranch] = useState('main');
  const [ruleWh, setRuleWh] = useState('default');
  const [ruleSku, setRuleSku] = useState('');
  const [ruleReorderPt, setRuleReorderPt] = useState('10');
  const [ruleReorderQty, setRuleReorderQty] = useState('25');

  // Reservation form
  const [resvBranch, setResvBranch] = useState('main');
  const [resvWh, setResvWh] = useState('default');
  const [resvSku, setResvSku] = useState('');
  const [resvQty, setResvQty] = useState('1');
  const [resvRefType, setResvRefType] = useState<StockReservationRefType>('SALES_ORDER');
  const [resvRefId, setResvRefId] = useState('');

  // Transfer Order form
  const [trfFromBranch, setTrfFromBranch] = useState('main');
  const [trfFromWh, setTrfFromWh] = useState('default');
  const [trfToBranch, setTrfToBranch] = useState('main');
  const [trfToWh, setTrfToWh] = useState('');
  const [trfSku, setTrfSku] = useState('');
  const [trfQty, setTrfQty] = useState('5');

  // Stocktake Session form
  const [stkBranch, setStkBranch] = useState('main');
  const [stkWh, setStkWh] = useState('default');
  const [stkType, setStkType] = useState<'CYCLE_COUNT' | 'FULL'>('CYCLE_COUNT');
  const [stkBlind, setStkBlind] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [whData, trfData, stkData] = await Promise.all([
        fetchWarehouseStock(sessionToken),
        fetchTransferOrders(sessionToken),
        fetchStocktakeSessions(sessionToken),
      ]);
      setBranches(whData.branches || []);
      setWarehouses(whData.warehouses || []);
      setSkus(whData.skus || []);
      setStockRows(whData.stock || []);
      setRules(whData.reorder_rules || []);
      setReservations(whData.reservations || []);
      setTransfers(trfData || []);
      setStocktakes(stkData || []);
      if (whData.skus?.length > 0) {
        const firstSku = whData.skus[0].id;
        setRuleSku((p) => p || firstSku);
        setResvSku((p) => p || firstSku);
        setTrfSku((p) => p || firstSku);
      }
      if (whData.warehouses?.length > 1) {
        setTrfToWh((p) => p || whData.warehouses[1].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load warehouse state', 'error');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeCountSession =
    stocktakes.find((s) => s.id === activeCountSessionId) || null;

  const lowStockCount = stockRows.filter((r) => r.needs_reorder).length;
  const inTransitCount = transfers.filter(
    (t) => t.status === 'IN_TRANSIT' || t.status === 'PARTIALLY_RECEIVED'
  ).length;

  const handleSaveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveWarehouseUnit(
        { branch_id: whBranch, code: whCode, name: whName },
        sessionToken
      );
      setWhCode('');
      setWhName('');
      setShowNewWh(false);
      onNotify('Warehouse created.', 'success');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create warehouse', 'error');
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await upsertReorderRule(
        {
          branch_id: ruleBranch,
          warehouse_id: ruleWh,
          sku_id: ruleSku,
          min_qty: Number(ruleReorderPt) || 0,
          reorder_point: Number(ruleReorderPt) || 0,
          reorder_qty: Number(ruleReorderQty) || 1,
          effective_from: new Date().toISOString().slice(0, 10),
          verification_status: 'NEEDS_VERIFICATION',
        },
        sessionToken
      );
      setShowRuleForm(false);
      onNotify('Reorder rule saved (NEEDS_VERIFICATION).', 'success');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save reorder rule', 'error');
    }
  };

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await mutateReservation(
        {
          action: 'RESERVE',
          branch_id: resvBranch,
          warehouse_id: resvWh,
          sku_id: resvSku,
          qty: Number(resvQty) || 1,
          reference_type: resvRefType,
          reference_id: resvRefId || `SO-${Date.now().toString().slice(-5)}`,
        },
        sessionToken
      );
      setResvRefId('');
      onNotify('Stock reserved.', 'success');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reservation failed', 'error');
    }
  };

  const handleReservationAction = async (id: string, action: 'RELEASE' | 'FULFILL') => {
    try {
      await mutateReservation({ action, reservation_id: id }, sessionToken);
      onNotify(`Reservation ${action.toLowerCase()}ed.`, 'success');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reservation update failed', 'error');
    }
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createTransferOrder(
        {
          from_branch_id: trfFromBranch,
          from_warehouse_id: trfFromWh,
          to_branch_id: trfToBranch,
          to_warehouse_id: trfToWh || 'default',
          lines: [{ sku_id: trfSku, qty_requested: Number(trfQty) || 1 }],
        },
        sessionToken
      );
      onNotify('Transfer order created as DRAFT.', 'success');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create transfer order', 'error');
    }
  };

  const handleDispatchTransfer = async (transferId: string) => {
    try {
      const res = await dispatchTransferOrder(transferId, undefined, sessionToken);
      onNotify(`Transfer dispatched (In Transit · Journal ${res.journal_id}).`, 'success');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Dispatch failed', 'error');
    }
  };

  const handleReceiveTransfer = async (
    trf: StockTransferOrderWithLines,
    partialOnly: boolean
  ) => {
    try {
      const recvLines = trf.lines
        .map((ln) => {
          const rem = Math.max(0, ln.qty_dispatched - ln.qty_received - ln.qty_short);
          if (rem <= 0) return null;
          const qty = partialOnly && rem > 1 ? Math.floor(rem / 2) : rem;
          return { line_id: ln.id, qty_received: qty, qty_short: 0 };
        })
        .filter((x): x is { line_id: string; qty_received: number; qty_short: number } =>
          Boolean(x)
        );
      const res = await receiveTransferOrder(trf.id, { lines: recvLines }, sessionToken);
      onNotify(`Transfer marked ${res.status}.`, 'success');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Receive failed', 'error');
    }
  };

  const { bySku: categoryBySku } = useProductCategories(sessionToken ?? null, businessUid);
  const [stkDepartment, setStkDepartment] = useState('');
  const stkDepartments = [...new Set([...categoryBySku.values()].map((c) => c.department))].sort();

  const handleCreateStocktake = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const sess = await createStocktakeSession(
        {
          branch_id: stkBranch,
          warehouse_id: stkWh,
          session_type: stkType,
          blind_count: stkBlind,
          ...(stkDepartment
            ? { sku_ids: [...categoryBySku.values()].filter((c) => c.department === stkDepartment).map((c) => c.sku_id) }
            : {}),
        },
        sessionToken
      );
      onNotify(`Started ${sess.session_no} (${sess.blind_count ? 'Blind' : 'Open'}).`, 'success');
      await loadAll();
      setActiveCountSessionId(sess.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to start stocktake', 'error');
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Boxes className="w-4 h-4 text-emerald-700" />
            Multi-Warehouse Stock Control, Transfers &amp; Blind Cycle Counts
          </h3>
          <p className="text-xs text-slate-500">
            Warehouses per branch, available-to-promise reservations, Goods-in-Transit &amp; inter-branch transfers, and maker-checker approved stocktakes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2 text-xs">
        <button
          type="button"
          onClick={() => setTab('stock')}
          className={`px-3 py-1.5 rounded-lg font-semibold ${
            tab === 'stock' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
          }`}
        >
          Stock &amp; Reorder ({lowStockCount} low)
        </button>
        <button
          type="button"
          onClick={() => setTab('reservations')}
          className={`px-3 py-1.5 rounded-lg font-semibold ${
            tab === 'reservations' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
          }`}
        >
          Reservations ({reservations.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('transfers')}
          className={`px-3 py-1.5 rounded-lg font-semibold ${
            tab === 'transfers' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
          }`}
        >
          Transfers ({inTransitCount} in transit)
        </button>
        <button
          type="button"
          onClick={() => setTab('stocktakes')}
          className={`px-3 py-1.5 rounded-lg font-semibold ${
            tab === 'stocktakes' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
          }`}
        >
          Stocktakes &amp; Cycle Counts ({stocktakes.length})
        </button>
      </div>

      {/* TAB 1: MULTI-WAREHOUSE STOCK & REORDER RULES */}
      {tab === 'stock' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-700">
                Active Warehouses ({warehouses.length}):
              </span>
              {warehouses.map((w) => (
                <span
                  key={w.id}
                  className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[11px]"
                >
                  {w.branch_id}/{w.code} ({w.name})
                </span>
              ))}
            </div>
            {!isReadOnlyRole && (
              <div className="flex items-center gap-2">
                <Allow need="branches.manage"><button
                  type="button"
                  onClick={() => setShowNewWh((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Warehouse
                </button></Allow>
                <Allow need="inventory.adjust"><button
                  type="button"
                  onClick={() => setShowRuleForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" /> Set Reorder Rule
                </button></Allow>
              </div>
            )}
          </div>

          {showNewWh && (
            <Allow need="branches.manage"><form
              onSubmit={handleSaveWarehouse}
              className="p-3 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-1 md:grid-cols-4 gap-2 text-xs"
            >
              <MazeSelect
                value={whBranch}
                onChange={(e) => setWhBranch(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
              >
                {branches.length === 0 && <option value="main">main</option>}
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.id})
                  </option>
                ))}
              </MazeSelect>
              <input
                type="text"
                required
                placeholder="Code (e.g. WH-WEST)"
                value={whCode}
                onChange={(e) => setWhCode(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono"
              />
              <input
                type="text"
                required
                placeholder="Warehouse Name"
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-emerald-700 text-white font-semibold"
              >
                Save Warehouse
              </button>
            </form></Allow>
          )}

          {showRuleForm && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleSaveRule}
              className="p-3 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-2 md:grid-cols-6 gap-2 text-xs"
            >
              <input
                type="text"
                value={ruleBranch}
                onChange={(e) => setRuleBranch(e.target.value)}
                placeholder="Branch ID"
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
              />
              <MazeSelect
                value={ruleWh}
                onChange={(e) => setRuleWh(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
              >
                <option value="default">default</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={ruleSku}
                onChange={(e) => setRuleSku(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
              >
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="number"
                min="0"
                step="any"
                value={ruleReorderPt}
                onChange={(e) => setRuleReorderPt(e.target.value)}
                placeholder="Reorder Point"
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono"
              />
              <input
                type="number"
                min="0"
                step="any"
                value={ruleReorderQty}
                onChange={(e) => setRuleReorderQty(e.target.value)}
                placeholder="Reorder Qty"
                className="px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
              >
                Save Rule
              </button>
            </form></Allow>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left font-semibold">Branch / Warehouse</th>
                  <th className="py-2 text-left font-semibold">SKU</th>
                  <th className="py-2 text-right font-semibold">On Hand</th>
                  <th className="py-2 text-right font-semibold">Reserved</th>
                  <th className="py-2 text-right font-semibold">Available</th>
                  <th className="py-2 text-right font-semibold">In Transit</th>
                  <th className="py-2 text-right font-semibold">Reorder Pt</th>
                  <th className="py-2 text-right font-semibold">Valuation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-4 text-center text-slate-500">
                      No multi-warehouse stock positions found yet.
                    </td>
                  </tr>
                ) : (
                  stockRows.map((row) => (
                    <tr
                      key={`${row.branch_id}:${row.warehouse_id}:${row.sku_id}`}
                      className={row.needs_reorder ? 'bg-amber-50/50' : ''}
                    >
                      <td className="py-2 font-mono text-slate-600">
                        {row.branch_id} / {row.warehouse_name || row.warehouse_id}
                      </td>
                      <td className="py-2 font-medium text-slate-900">
                        {row.sku_name}
                        {row.needs_reorder && (
                          <span className="ml-2 text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                            REORDER +{row.suggested_order_qty}
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">{row.on_hand_qty}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-amber-700">
                        {row.reserved_qty}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums font-bold text-slate-900">
                        {row.available_qty}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-blue-700">
                        {row.in_transit_in_qty}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                        {row.reorder_point}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">
                        {fmtMinorKes(row.stock_value_minor)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {rules.length > 0 && (
            <div className="text-[11px] text-slate-500">
              Active effective-dated reorder rules: {rules.length} (editable policies marked VERIFIED / NEEDS_VERIFICATION).
            </div>
          )}
        </div>
      )}

      {/* TAB 2: RESERVATIONS */}
      {tab === 'reservations' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleCreateReservation}
              className="p-3 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-2 md:grid-cols-7 gap-2 text-xs items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Branch</label>
                <input
                  type="text"
                  value={resvBranch}
                  onChange={(e) => setResvBranch(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Warehouse</label>
                <MazeSelect
                  value={resvWh}
                  onChange={(e) => setResvWh(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="default">default</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-slate-600 mb-1">SKU</label>
                <MazeSelect
                  value={resvSku}
                  onChange={(e) => setResvSku(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Qty</label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={resvQty}
                  onChange={(e) => setResvQty(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Ref #</label>
                <input
                  type="text"
                  value={resvRefId}
                  onChange={(e) => setResvRefId(e.target.value)}
                  placeholder="SO-1001"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold inline-flex items-center justify-center gap-1"
              >
                <Lock className="w-3.5 h-3.5" /> Reserve
              </button>
            </form></Allow>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left font-semibold">Reference</th>
                  <th className="py-2 text-left font-semibold">Location</th>
                  <th className="py-2 text-left font-semibold">SKU</th>
                  <th className="py-2 text-right font-semibold">Reserved</th>
                  <th className="py-2 text-right font-semibold">Fulfilled</th>
                  <th className="py-2 text-left font-semibold pl-3">Status</th>
                  <th className="py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reservations.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-4 text-center text-slate-500">
                      No active stock reservations.
                    </td>
                  </tr>
                ) : (
                  reservations.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 font-mono text-slate-800">
                        {r.reference_type} · {r.reference_id}
                      </td>
                      <td className="py-2 font-mono text-slate-500">
                        {r.branch_id}/{r.warehouse_id}
                      </td>
                      <td className="py-2 font-medium">{r.sku_id}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{r.qty_reserved}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{r.qty_fulfilled}</td>
                      <td className="py-2 pl-3 font-semibold text-amber-800">{r.status}</td>
                      <td className="py-2 text-right space-x-1.5">
                        {!isReadOnlyRole && (
                          <>
                            <Allow need="inventory.adjust"><button
                              type="button"
                              onClick={() => void handleReservationAction(r.id, 'FULFILL')}
                              className="px-2 py-0.5 rounded bg-emerald-700 text-white text-[11px] font-semibold"
                            >
                              Fulfill
                            </button></Allow>
                            <Allow need="inventory.adjust"><button
                              type="button"
                              onClick={() => void handleReservationAction(r.id, 'RELEASE')}
                              className="px-2 py-0.5 rounded border border-slate-300 text-slate-700 text-[11px] font-semibold"
                            >
                              Release
                            </button></Allow>
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: INTER-BRANCH & INTER-WAREHOUSE TRANSFERS */}
      {tab === 'transfers' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleCreateTransfer}
              className="p-3 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-2 md:grid-cols-7 gap-2 text-xs items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">From Branch</label>
                <input
                  type="text"
                  value={trfFromBranch}
                  onChange={(e) => setTrfFromBranch(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">From Warehouse</label>
                <MazeSelect
                  value={trfFromWh}
                  onChange={(e) => setTrfFromWh(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="default">default</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">To Branch</label>
                <input
                  type="text"
                  value={trfToBranch}
                  onChange={(e) => setTrfToBranch(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">To Warehouse</label>
                <MazeSelect
                  value={trfToWh}
                  onChange={(e) => setTrfToWh(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="default">default</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">SKU</label>
                <MazeSelect
                  value={trfSku}
                  onChange={(e) => setTrfSku(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Qty</label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={trfQty}
                  onChange={(e) => setTrfQty(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold inline-flex items-center justify-center gap-1"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> Draft Transfer
              </button>
            </form></Allow>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left font-semibold">Transfer #</th>
                  <th className="py-2 text-left font-semibold">Route</th>
                  <th className="py-2 text-left font-semibold">Scope</th>
                  <th className="py-2 text-right font-semibold">Qty (Req/Disp/Rcv)</th>
                  <th className="py-2 text-right font-semibold">GIT Value</th>
                  <th className="py-2 text-left font-semibold pl-3">State</th>
                  <th className="py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transfers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-4 text-center text-slate-500">
                      No transfer orders recorded yet.
                    </td>
                  </tr>
                ) : (
                  transfers.map((trf) => (
                    <tr key={trf.id}>
                      <td className="py-2 font-mono font-semibold text-slate-900">
                        {trf.transfer_no}
                      </td>
                      <td className="py-2 font-mono text-slate-600">
                        {trf.from_branch_id}/{trf.from_warehouse_id} → {trf.to_branch_id}/
                        {trf.to_warehouse_id}
                      </td>
                      <td className="py-2 text-slate-600">{trf.transfer_scope}</td>
                      <td className="py-2 text-right font-mono tabular-nums">
                        {trf.total_requested_qty} / {trf.total_dispatched_qty} /{' '}
                        {trf.total_received_qty}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">
                        {fmtMinorKes(trf.total_cost_minor)}
                      </td>
                      <td className="py-2 pl-3 font-semibold">{trf.status}</td>
                      <td className="py-2 text-right space-x-1.5">
                        {!isReadOnlyRole && trf.status === 'DRAFT' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            onClick={() => void handleDispatchTransfer(trf.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-700 text-white text-[11px] font-semibold"
                          >
                            <Truck className="w-3 h-3" /> Dispatch (GIT)
                          </button></Allow>
                        )}
                        {!isReadOnlyRole &&
                          (trf.status === 'IN_TRANSIT' ||
                            trf.status === 'PARTIALLY_RECEIVED') && (
                            <>
                              <Allow need="inventory.adjust"><button
                                type="button"
                                onClick={() => void handleReceiveTransfer(trf, true)}
                                className="px-2 py-1 rounded border border-slate-300 text-slate-700 text-[11px] font-semibold"
                              >
                                Partial Rcv
                              </button></Allow>
                              <Allow need="inventory.adjust"><button
                                type="button"
                                onClick={() => void handleReceiveTransfer(trf, false)}
                                className="px-2.5 py-1 rounded bg-emerald-700 text-white text-[11px] font-semibold"
                              >
                                Receive All
                              </button></Allow>
                            </>
                          )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: STOCKTAKE & CYCLE COUNTS (BLIND + APPROVAL + OFFLINE BARCODE) */}
      {tab === 'stocktakes' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleCreateStocktake}
              className="p-3 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2 text-xs items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Branch</label>
                <input
                  type="text"
                  value={stkBranch}
                  onChange={(e) => setStkBranch(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Warehouse</label>
                <MazeSelect
                  value={stkWh}
                  onChange={(e) => setStkWh(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="default">default</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Session Type</label>
                <MazeSelect
                  value={stkType}
                  onChange={(e) => setStkType(e.target.value as 'CYCLE_COUNT' | 'FULL')}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="CYCLE_COUNT">Cycle Count</option>
                  <option value="FULL">Full Stocktake</option>
                </MazeSelect>
              </div>
              <div>
                <label htmlFor="stk-category" className="block text-[11px] text-slate-600 mb-1">Category to count</label>
                <MazeSelect
                  id="stk-category"
                  value={stkDepartment}
                  onChange={(e) => setStkDepartment(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="">All products</option>
                  {stkDepartments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <label className="flex items-center gap-2 px-2 py-2 text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={stkBlind}
                  onChange={(e) => setStkBlind(e.target.checked)}
                />
                Blind Count
              </label>
              <button
                type="submit"
                className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold inline-flex items-center justify-center gap-1"
              >
                <ClipboardCheck className="w-3.5 h-3.5" /> Start Count
              </button>
            </form></Allow>
          )}

          {activeCountSession && (
            <BarcodeCountScreen
              session={activeCountSession}
              uid={businessUid}
              sessionToken={sessionToken}
              isReadOnlyRole={isReadOnlyRole}
              onNotify={onNotify}
              onSessionSynced={loadAll}
              onClose={() => setActiveCountSessionId(null)}
            />
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left font-semibold">Session #</th>
                  <th className="py-2 text-left font-semibold">Location</th>
                  <th className="py-2 text-left font-semibold">Mode</th>
                  <th className="py-2 text-right font-semibold">Gain / Loss</th>
                  <th className="py-2 text-left font-semibold pl-3">Status</th>
                  <th className="py-2 text-right font-semibold">Workflow</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stocktakes.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-slate-500">
                      No stocktake or cycle-count sessions yet.
                    </td>
                  </tr>
                ) : (
                  stocktakes.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 font-mono font-semibold text-slate-900">
                        {s.session_no}
                      </td>
                      <td className="py-2 font-mono text-slate-600">
                        {s.branch_id}/{s.warehouse_id}
                      </td>
                      <td className="py-2">
                        {s.session_type} · {s.blind_count ? 'Blind' : 'Open'}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">
                        {s.status === 'COUNTING' && s.blind_count
                          ? 'Hidden until review'
                          : `+${fmtMinorKes(s.total_gain_minor)} / -${fmtMinorKes(s.total_loss_minor)}`}
                      </td>
                      <td className="py-2 pl-3 font-semibold">{s.status}</td>
                      <td className="py-2 text-right space-x-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveCountSessionId(s.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 text-slate-700 text-[11px] font-semibold"
                        >
                          <Barcode className="w-3 h-3" /> Barcode Screen
                        </button>
                        {!isReadOnlyRole &&
                          (s.status === 'COUNTING' || s.status === 'VARIANCE_REVIEW') && (
                            <Allow need="inventory.adjust"><button
                              type="button"
                              onClick={async () => {
                                try {
                                  await submitStocktakeForReview(s.id, sessionToken);
                                  onNotify('Submitted for checker approval.', 'success');
                                  await loadAll();
                                } catch (err) {
                                  onNotify(
                                    err instanceof Error ? err.message : 'Submit failed',
                                    'error'
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-600 text-white text-[11px] font-semibold"
                            >
                              <Send className="w-3 h-3" /> Submit Review
                            </button></Allow>
                          )}
                        {!isReadOnlyRole && s.status === 'PENDING_APPROVAL' && (
                          <>
                            <Allow need="purchases.approve"><button
                              type="button"
                              onClick={async () => {
                                try {
                                  await approveStocktakeSession(
                                    s.id,
                                    { decision: 'APPROVE' },
                                    sessionToken
                                  );
                                  onNotify('Variance approved.', 'success');
                                  await loadAll();
                                } catch (err) {
                                  onNotify(
                                    err instanceof Error ? err.message : 'Approval blocked',
                                    'error'
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-700 text-white text-[11px] font-semibold"
                            >
                              <Check className="w-3 h-3" /> Approve
                            </button></Allow>
                            <Allow need="purchases.approve"><button
                              type="button"
                              onClick={async () => {
                                try {
                                  await approveStocktakeSession(
                                    s.id,
                                    { decision: 'REJECT' },
                                    sessionToken
                                  );
                                  onNotify('Stocktake rejected.', 'info');
                                  await loadAll();
                                } catch (err) {
                                  onNotify(
                                    err instanceof Error ? err.message : 'Reject failed',
                                    'error'
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-300 text-rose-700 text-[11px] font-semibold"
                            >
                              <X className="w-3 h-3" /> Reject
                            </button></Allow>
                          </>
                        )}
                        {!isReadOnlyRole && s.status === 'APPROVED' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await postStocktakeAdjustments(s.id, sessionToken);
                                onNotify(
                                  `Posted adjustments for ${res.adjusted_skus} SKU(s).`,
                                  'success'
                                );
                                await loadAll();
                                onRefreshErp?.();
                              } catch (err) {
                                onNotify(
                                  err instanceof Error ? err.message : 'Post failed',
                                  'error'
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold"
                          >
                            <ShieldCheck className="w-3 h-3" /> Post Adjustment
                          </button></Allow>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
