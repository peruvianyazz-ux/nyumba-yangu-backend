import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, MapPin, Plus, RefreshCw, Truck, Users } from 'lucide-react';
import {
  createVanLoad,
  listCommissionRules,
  listCommissions,
  listSalesReps,
  listTerritories,
  listVanLoads,
  listVanRoutes,
  payCommissionEntry,
  reconcileVanLoad,
  recordVanSale,
  returnVanStock,
  upsertCommissionRule,
  upsertSalesRep,
  upsertTerritory,
  upsertVanRoute,
} from '../../lib/commerceApi.ts';
import type {
  CommissionBasis,
  CommissionEntryRecord,
  CommissionRuleRecord,
  SalesRepRecord,
  SalesTerritoryRecord,
  VanLoadRecord,
  VanRouteRecord,
} from '../../shared/commerce/types.ts';
import type { VendorSku } from '../../shared/types.ts';

interface CommerceVanRepsPanelProps {
  sessionToken: string;
  skus: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

function fmtKes(minor: number | null | undefined): string {
  const v = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const CommerceVanRepsPanel: React.FC<CommerceVanRepsPanelProps> = ({
  sessionToken,
  skus,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [territories, setTerritories] = useState<SalesTerritoryRecord[]>([]);
  const [reps, setReps] = useState<SalesRepRecord[]>([]);
  const [commRules, setCommRules] = useState<CommissionRuleRecord[]>([]);
  const [commissions, setCommissions] = useState<CommissionEntryRecord[]>([]);
  const [vanRoutes, setVanRoutes] = useState<VanRouteRecord[]>([]);
  const [vanLoads, setVanLoads] = useState<VanLoadRecord[]>([]);

  // Territory form
  const [terrCode, setTerrCode] = useState('');
  const [terrName, setTerrName] = useState('');
  const [terrCounty, setTerrCounty] = useState('');

  // Rep form
  const [repCode, setRepCode] = useState('');
  const [repName, setRepName] = useState('');
  const [repPhone, setRepPhone] = useState('');
  const [repTerritoryId, setRepTerritoryId] = useState('');

  // Commission rule form
  const [ruleName, setRuleName] = useState('');
  const [ruleRepId, setRuleRepId] = useState('');
  const [ruleRatePct, setRuleRatePct] = useState('2.5');
  const [ruleBasis, setRuleBasis] = useState<CommissionBasis>('NET_SALES');

  // Van route form
  const [routeCode, setRouteCode] = useState('');
  const [routeName, setRouteName] = useState('');
  const [routePlate, setRoutePlate] = useState('');
  const [routeRepId, setRouteRepId] = useState('');

  // Van load form
  const [loadRouteId, setLoadRouteId] = useState('');
  const [loadRepId, setLoadRepId] = useState('');
  const [loadSkuId, setLoadSkuId] = useState(skus[0]?.id || '');
  const [loadQty, setLoadQty] = useState('10');

  // Active van load action inputs
  const [sellQtyByLoad, setSellQtyByLoad] = useState<Record<string, string>>({});
  const [sellMethodByLoad, setSellMethodByLoad] = useState<Record<string, string>>({});
  const [retQtyByLoad, setRetQtyByLoad] = useState<Record<string, string>>({});
  const [dmgQtyByLoad, setDmgQtyByLoad] = useState<Record<string, string>>({});
  const [remitCashByLoad, setRemitCashByLoad] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [tRes, rRes, crRes, cRes, vrRes, vlRes] = await Promise.all([
        listTerritories(sessionToken),
        listSalesReps(sessionToken),
        listCommissionRules(sessionToken),
        listCommissions(sessionToken),
        listVanRoutes(sessionToken),
        listVanLoads(sessionToken),
      ]);
      setTerritories(tRes.territories || []);
      setReps(rRes.reps || []);
      setCommRules(crRes.rules || []);
      setCommissions(cRes.commissions || []);
      setVanRoutes(vrRes.routes || []);
      setVanLoads(vlRes.loads || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load territories & van sales.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!loadSkuId && skus[0]?.id) setLoadSkuId(skus[0].id);
  }, [loadSkuId, skus]);

  const handleCreateTerritory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await upsertTerritory(sessionToken, {
        territory_code: terrCode,
        name: terrName,
        county: terrCounty || undefined,
      });
      setTerrCode('');
      setTerrName('');
      setTerrCounty('');
      onNotify('Sales territory saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save territory.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await upsertSalesRep(sessionToken, {
        rep_code: repCode,
        full_name: repName,
        phone: repPhone || undefined,
        territory_id: repTerritoryId || null,
      });
      setRepCode('');
      setRepName('');
      setRepPhone('');
      onNotify('Sales representative saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save sales rep.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCommRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await upsertCommissionRule(sessionToken, {
        rule_name: ruleName,
        rep_id: ruleRepId || null,
        rate_bps: Math.round((Number(ruleRatePct) || 0) * 100),
        basis: ruleBasis,
      });
      setRuleName('');
      onNotify('Commission rule saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save commission rule.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePayCommission = async (id: string) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await payCommissionEntry(sessionToken, id, { payment_method: 'mpesa' });
      onNotify('Commission paid and posted to ledger.', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to pay commission.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await upsertVanRoute(sessionToken, {
        route_code: routeCode,
        name: routeName,
        vehicle_plate: routePlate || undefined,
        rep_id: routeRepId || null,
      });
      setRouteCode('');
      setRouteName('');
      setRoutePlate('');
      onNotify('Van route saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save van route.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateVanLoad = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    if (!loadRouteId || !loadRepId || !loadSkuId) {
      onNotify('Select route, rep, and SKU for van load.', 'err');
      return;
    }
    setBusy(true);
    try {
      await createVanLoad(sessionToken, {
        route_id: loadRouteId,
        rep_id: loadRepId,
        lines: [{ sku_id: loadSkuId, qty: Math.max(1, Number(loadQty) || 1) }],
      });
      onNotify('Van stock loaded and Dr 1330 / Cr 1300 posted.', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create van load.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleVanSell = async (load: VanLoadRecord) => {
    const firstLine = load.lines?.[0];
    if (!firstLine) return;
    const qty = Math.max(1, Number(sellQtyByLoad[load.id] || 1));
    const method = sellMethodByLoad[load.id] || 'cash';
    setBusy(true);
    try {
      await recordVanSale(sessionToken, load.id, {
        payment_method: method,
        lines: [{ sku_id: firstLine.sku_id, qty }],
      });
      onNotify(`Van sale recorded for ${load.load_no}.`, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Van sale failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleVanReturn = async (load: VanLoadRecord) => {
    const firstLine = load.lines?.[0];
    if (!firstLine) return;
    const returnedQty = Math.max(0, Number(retQtyByLoad[load.id] || 0));
    const damagedQty = Math.max(0, Number(dmgQtyByLoad[load.id] || 0));
    setBusy(true);
    try {
      await returnVanStock(sessionToken, load.id, {
        lines: [{ sku_id: firstLine.sku_id, returned_qty: returnedQty, damaged_qty: damagedQty }],
      });
      onNotify(`Van stock return processed for ${load.load_no}.`, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Van return failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleVanReconcile = async (load: VanLoadRecord) => {
    const remittedKes = Number(
      remitCashByLoad[load.id] ?? (load.cash_expected_minor / 100).toFixed(2)
    );
    setBusy(true);
    try {
      await reconcileVanLoad(sessionToken, load.id, {
        cash_remitted_minor: Math.max(0, Math.round(remittedKes * 100)),
      });
      onNotify(`Van route ${load.load_no} reconciled.`, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reconciliation failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border border-slate-200 bg-white px-4 py-3 rounded-lg">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Territories, Sales Representatives, Commissions &amp; Van Route Accounting
          </h3>
          <p className="text-xs text-slate-500">
            Assign territories and commission schedules, and track van stock from Load -&gt; Sell -&gt; Return -&gt; Reconcile.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Territories & Sales Reps */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-slate-600" />
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Sales Territories ({territories.length})
            </h4>
          </div>
          {!isReadOnlyRole && (
            <Allow need="branches.manage"><form onSubmit={handleCreateTerritory} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                value={terrCode}
                onChange={(e) => setTerrCode(e.target.value)}
                placeholder="Code (NRB-W)"
                required
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                value={terrName}
                onChange={(e) => setTerrName(e.target.value)}
                placeholder="Territory Name"
                required
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <div className="flex gap-1.5">
                <input
                  value={terrCounty}
                  onChange={(e) => setTerrCounty(e.target.value)}
                  placeholder="County"
                  className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </form></Allow>
          )}
          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 text-xs">
            {territories.map((t) => (
              <div key={t.id} className="py-1.5 flex items-center justify-between">
                <span>
                  <strong className="font-mono text-slate-800">{t.territory_code}</strong> — {t.name}
                </span>
                <span className="text-slate-500">{t.county || 'All counties'}</span>
              </div>
            ))}
            {territories.length === 0 && (
              <div className="py-3 text-center text-slate-400">No territories defined yet.</div>
            )}
          </div>
        </div>

        <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-600" />
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Sales Representatives ({reps.length})
            </h4>
          </div>
          {!isReadOnlyRole && (
            <Allow need="branches.manage"><form onSubmit={handleCreateRep} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input
                value={repCode}
                onChange={(e) => setRepCode(e.target.value)}
                placeholder="Code (REP-01)"
                required
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                value={repName}
                onChange={(e) => setRepName(e.target.value)}
                placeholder="Full Name"
                required
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <MazeSelect
                value={repTerritoryId}
                onChange={(e) => setRepTerritoryId(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1.5 text-xs bg-white"
              >
                <option value="">All Territories</option>
                {territories.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </MazeSelect>
              <div className="flex gap-1.5">
                <input
                  value={repPhone}
                  onChange={(e) => setRepPhone(e.target.value)}
                  placeholder="Phone"
                  className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </form></Allow>
          )}
          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 text-xs">
            {reps.map((r) => (
              <div key={r.id} className="py-1.5 flex items-center justify-between">
                <span>
                  <strong className="font-mono text-slate-800">{r.rep_code}</strong> — {r.full_name}
                </span>
                <span className="text-slate-500">{r.phone || '—'}</span>
              </div>
            ))}
            {reps.length === 0 && (
              <div className="py-3 text-center text-slate-400">No sales reps registered yet.</div>
            )}
          </div>
        </div>
      </div>

      {/* Commission Rules & Ledger */}
      <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
            Salesperson Commission Rules &amp; Payouts
          </h4>
          {!isReadOnlyRole && (
            <Allow need="branches.manage"><form onSubmit={handleCreateCommRule} className="flex flex-wrap items-center gap-2">
              <input
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="Rule Name"
                required
                className="rounded border border-slate-300 px-2.5 py-1 text-xs"
              />
              <MazeSelect
                value={ruleRepId}
                onChange={(e) => setRuleRepId(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1 text-xs bg-white"
              >
                <option value="">All Reps</option>
                {reps.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={ruleBasis}
                onChange={(e) => setRuleBasis(e.target.value as CommissionBasis)}
                className="rounded border border-slate-300 px-2 py-1 text-xs bg-white"
              >
                <option value="NET_SALES">Net Sales</option>
                <option value="GROSS_MARGIN">Gross Margin</option>
              </MazeSelect>
              <input
                type="number"
                step="0.1"
                value={ruleRatePct}
                onChange={(e) => setRuleRatePct(e.target.value)}
                className="w-20 rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                placeholder="%"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800"
              >
                Add Rule
              </button>
            </form></Allow>
          )}
        </div>
        <div className="text-[11px] text-slate-500">
          Active Rules:{' '}
          {commRules.map((cr) => `${cr.rule_name} (${(cr.rate_bps / 100).toFixed(2)}% ${cr.basis})`).join(' · ') || 'None'}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Rep</th>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="px-3 py-2 font-medium text-right">Base</th>
                <th className="px-3 py-2 font-medium text-right">Rate</th>
                <th className="px-3 py-2 font-medium text-right">Commission</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {commissions.map((c) => {
                const rep = reps.find((r) => r.id === c.rep_id);
                return (
                  <tr key={c.id}>
                    <td className="px-3 py-2 tabular-nums">{c.order_date}</td>
                    <td className="px-3 py-2 font-medium">{rep?.full_name || c.rep_id}</td>
                    <td className="px-3 py-2 text-slate-600">{c.source_type}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtKes(c.commissionable_minor)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{(c.rate_bps / 100).toFixed(2)}%</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">
                      {fmtKes(c.commission_minor)}
                    </td>
                    <td className="px-3 py-2">{c.status}</td>
                    <td className="px-3 py-2 text-right">
                      {c.status === 'ACCRUED' && !isReadOnlyRole && (
                        <Allow need="ledger.post"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handlePayCommission(c.id)}
                          className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Pay M-Pesa
                        </button></Allow>
                      )}
                    </td>
                  </tr>
                );
              })}
              {commissions.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-4 text-center text-slate-400">
                    No rep commission accruals yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Van Sales & Route Accounting */}
      <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Truck className="h-4 w-4 text-slate-600" />
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
            Van Sales &amp; Route Accounting (Load -&gt; Sell -&gt; Return -&gt; Reconcile)
          </h4>
        </div>

        {!isReadOnlyRole && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 bg-slate-50 p-3 rounded border border-slate-200">
            <Allow need="branches.manage"><form onSubmit={handleCreateRoute} className="space-y-2">
              <div className="text-xs font-medium text-slate-700">Register Van Route</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={routeCode}
                  onChange={(e) => setRouteCode(e.target.value)}
                  placeholder="Route Code (RT-01)"
                  required
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  value={routeName}
                  onChange={(e) => setRouteName(e.target.value)}
                  placeholder="Route Name"
                  required
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  value={routePlate}
                  onChange={(e) => setRoutePlate(e.target.value)}
                  placeholder="Vehicle Plate (KDA 123A)"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <MazeSelect
                  value={routeRepId}
                  onChange={(e) => setRouteRepId(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">Default Rep (Optional)</option>
                  {reps.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.full_name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                Save Route
              </button>
            </form></Allow>

            <Allow need="sales.create"><form onSubmit={handleCreateVanLoad} className="space-y-2">
              <div className="text-xs font-medium text-slate-700">Dispatch New Van Load</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={loadRouteId}
                  onChange={(e) => setLoadRouteId(e.target.value)}
                  required
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">Select Van Route</option>
                  {vanRoutes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.route_code} — {rt.name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={loadRepId}
                  onChange={(e) => setLoadRepId(e.target.value)}
                  required
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">Select Sales Rep</option>
                  {reps.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.full_name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={loadSkuId}
                  onChange={(e) => setLoadSkuId(e.target.value)}
                  required
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">Select SKU</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (Stock: {s.units_remaining})
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={loadQty}
                  onChange={(e) => setLoadQty(e.target.value)}
                  placeholder="Qty to Load"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
              >
                Load Stock onto Van
              </button>
            </form></Allow>
          </div>
        )}

        <div className="space-y-3">
          {vanLoads.map((ld) => {
            const firstLine = ld.lines?.[0];
            const remainingQty = firstLine
              ? firstLine.loaded_qty - firstLine.sold_qty - firstLine.returned_qty - firstLine.damaged_qty
              : 0;
            return (
              <div key={ld.id} className="border border-slate-200 rounded-md p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">{ld.load_no}</span>
                    <span className="ml-2 text-slate-500">{ld.load_date}</span>
                    <span className="ml-2 border border-slate-300 px-2 py-0.5 rounded text-[11px] font-medium">
                      {ld.status}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-4 tabular-nums text-slate-700">
                    <span>Loaded Cost: <strong>{fmtKes(ld.loaded_cost_minor)}</strong></span>
                    <span>Sold Rev: <strong>{fmtKes(ld.sold_revenue_minor)}</strong></span>
                    <span>Cash Expected: <strong>{fmtKes(ld.cash_expected_minor)}</strong></span>
                    {ld.status === 'RECONCILED' && (
                      <span>
                        Cash Var: <strong>{fmtKes(ld.cash_variance_minor)}</strong>
                      </span>
                    )}
                  </div>
                </div>
                {firstLine && (
                  <div className="text-slate-600 tabular-nums">
                    {firstLine.sku_name}: Loaded {firstLine.loaded_qty} · Sold {firstLine.sold_qty} · Returned{' '}
                    {firstLine.returned_qty} · Damaged {firstLine.damaged_qty} · Remaining {remainingQty}
                  </div>
                )}
                {!isReadOnlyRole && ld.status !== 'RECONCILED' && firstLine && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                    {(ld.status === 'LOADED' || ld.status === 'SELLING') && remainingQty > 0 && (
                      <>
                        <input
                          type="number"
                          min="1"
                          value={sellQtyByLoad[ld.id] ?? '1'}
                          onChange={(e) =>
                            setSellQtyByLoad((prev) => ({ ...prev, [ld.id]: e.target.value }))
                          }
                          className="w-16 rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                        />
                        <MazeSelect
                          value={sellMethodByLoad[ld.id] ?? 'cash'}
                          onChange={(e) =>
                            setSellMethodByLoad((prev) => ({ ...prev, [ld.id]: e.target.value }))
                          }
                          className="rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                        >
                          <option value="cash">Cash</option>
                          <option value="mpesa">M-Pesa</option>
                          <option value="credit">Credit (AR)</option>
                        </MazeSelect>
                        <Allow need="sales.create"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleVanSell(ld)}
                          className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          Record Sale
                        </button></Allow>
                      </>
                    )}
                    {ld.status !== 'RETURNED' && remainingQty > 0 && (
                      <>
                        <input
                          type="number"
                          min="0"
                          placeholder="Ret qty"
                          value={retQtyByLoad[ld.id] ?? String(remainingQty)}
                          onChange={(e) =>
                            setRetQtyByLoad((prev) => ({ ...prev, [ld.id]: e.target.value }))
                          }
                          className="w-16 rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                        />
                        <input
                          type="number"
                          min="0"
                          placeholder="Dmg"
                          value={dmgQtyByLoad[ld.id] ?? '0'}
                          onChange={(e) =>
                            setDmgQtyByLoad((prev) => ({ ...prev, [ld.id]: e.target.value }))
                          }
                          className="w-14 rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                        />
                        <Allow need="inventory.adjust"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleVanReturn(ld)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Return Unsold
                        </button></Allow>
                      </>
                    )}
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Remitted KES"
                      value={
                        remitCashByLoad[ld.id] ?? (ld.cash_expected_minor / 100).toFixed(2)
                      }
                      onChange={(e) =>
                        setRemitCashByLoad((prev) => ({ ...prev, [ld.id]: e.target.value }))
                      }
                      className="w-24 rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                    />
                    <Allow need="ledger.post"><button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleVanReconcile(ld)}
                      className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800"
                    >
                      Reconcile Route
                    </button></Allow>
                  </div>
                )}
              </div>
            );
          })}
          {vanLoads.length === 0 && (
            <div className="py-4 text-center text-xs text-slate-400">
              No van loads dispatched yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
