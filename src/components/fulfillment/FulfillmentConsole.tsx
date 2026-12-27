import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Truck,
} from 'lucide-react';
import {
  confirmPickList,
  createDeliveryNote,
  createPackList,
  createPickList,
  dispatchDeliveryNote,
  getFulfillmentRules,
  listDeliveryNotes,
  listPackLists,
  listPickLists,
  trackDeliveryNoteEvent,
} from '../../lib/fulfillmentApi.ts';
import { getEngineSwitches, toggleEngineSwitch } from '../../lib/projectsApi.ts';
import type {
  DeliveryNoteRecord,
  DispatchEventType,
  DispatchTrackingEventRecord,
  PackListRecord,
  PickListRecord,
} from '../../shared/fulfillment/engine.ts';
import type { OperationsEngineRuleRecord } from '../../shared/engineSwitches.ts';
import type { VendorSku } from '../../shared/types.ts';

interface FulfillmentConsoleProps {
  sessionToken: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type FulTab = 'pick_lists' | 'pack_lists' | 'delivery_notes' | 'rules';

function fmtKesMinor(minor: number | null | undefined): string {
  const kes = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusBadge(status: string): string {
  if (status === 'PICKED' || status === 'PACKED' || status === 'HANDED_OVER' || status === 'DELIVERED') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (status === 'IN_PROGRESS' || status === 'DISPATCHED' || status === 'IN_TRANSIT' || status === 'OUT_FOR_DELIVERY') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  if (status === 'CANCELLED' || status === 'FAILED_DELIVERY' || status === 'RETURNED') {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export const FulfillmentConsole: React.FC<FulfillmentConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<FulTab>('pick_lists');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [pickLists, setPickLists] = useState<PickListRecord[]>([]);
  const [packLists, setPackLists] = useState<PackListRecord[]>([]);
  const [deliveryNotes, setDeliveryNotes] = useState<
    Array<DeliveryNoteRecord & { events?: DispatchTrackingEventRecord[] }>
  >([]);
  const [rules, setRules] = useState<OperationsEngineRuleRecord[]>([]);

  // Pick List Create State
  const [pickCustomer, setPickCustomer] = useState('');
  const [pickSkuId, setPickSkuId] = useState(skus[0]?.id || '');
  const [pickQty, setPickQty] = useState('1');
  const [pickBin, setPickBin] = useState('');

  // Direct / From-Pack Delivery Note Create State
  const [dnPackId, setDnPackId] = useState('');
  const [dnRecipient, setDnRecipient] = useState('');
  const [dnPhone, setDnPhone] = useState('');
  const [dnAddress, setDnAddress] = useState('');
  const [dnDriver, setDnDriver] = useState('');
  const [dnVehicle, setDnVehicle] = useState('');

  // Dispatch tracking modal/inline state
  const [trackDnId, setTrackDnId] = useState('');
  const [trackEvent, setTrackEvent] = useState<DispatchEventType>('IN_TRANSIT');
  const [trackLocation, setTrackLocation] = useState('');
  const [trackSignedBy, setTrackSignedBy] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sw, pks, pcs, dns, rl] = await Promise.all([
        getEngineSwitches(sessionToken),
        listPickLists(sessionToken),
        listPackLists(sessionToken),
        listDeliveryNotes(sessionToken),
        getFulfillmentRules(sessionToken),
      ]);
      setEngineEnabled(sw.effective?.FULFILLMENT?.enabled ?? true);
      setPickLists(pks);
      setPackLists(pcs);
      setDeliveryNotes(dns);
      setRules(rl.rules || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load fulfillment data', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!pickSkuId && skus.length > 0) setPickSkuId(skus[0].id);
  }, [skus, pickSkuId]);

  const handleToggleEngine = async () => {
    setBusy(true);
    try {
      await toggleEngineSwitch(
        { engine_key: 'FULFILLMENT', enabled: !engineEnabled, verification_status: 'VERIFIED' },
        sessionToken
      );
      onNotify(`Fulfillment engine ${!engineEnabled ? 'enabled' : 'disabled'}.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update engine switch', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePick = async (e: React.FormEvent) => {
    e.preventDefault();
    const sku = skus.find((s) => s.id === pickSkuId);
    const qty = Number(pickQty || 0);
    if (!sku || qty <= 0) {
      onNotify('Select a SKU and enter quantity > 0', 'err');
      return;
    }
    setBusy(true);
    try {
      await createPickList(
        {
          customer_name: pickCustomer.trim() || undefined,
          lines: [
            {
              sku_id: sku.id,
              sku_code: sku.sku_code || sku.id,
              sku_name: sku.name,
              unit: sku.unit || 'unit',
              requested_qty: qty,
              bin_location: pickBin.trim() || undefined,
            },
          ],
        },
        sessionToken
      );
      setPickCustomer('');
      setPickQty('1');
      onNotify('Pick list created and stock reserved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create pick list', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPick = async (pick: PickListRecord) => {
    setBusy(true);
    try {
      const lines = (pick.lines || []).map((ln) => ({
        line_id: ln.id,
        picked_qty: Number(ln.requested_qty),
      }));
      await confirmPickList(pick.id, lines, sessionToken);
      onNotify(`Pick list ${pick.pick_no} confirmed.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to confirm pick', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePackFromPick = async (pickId: string) => {
    setBusy(true);
    try {
      await createPackList({ pick_list_id: pickId, package_count: 1, mark_packed: true }, sessionToken);
      onNotify('Pack list created from pick list.', 'ok');
      setTab('pack_lists');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create pack list', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateDeliveryNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dnRecipient.trim()) {
      onNotify('Recipient name is required.', 'err');
      return;
    }
    setBusy(true);
    try {
      const fallbackSku = skus[0];
      await createDeliveryNote(
        {
          pack_list_id: dnPackId || undefined,
          recipient_name: dnRecipient.trim(),
          recipient_phone: dnPhone.trim() || undefined,
          delivery_address: dnAddress.trim() || undefined,
          driver_name: dnDriver.trim() || undefined,
          vehicle_reg: dnVehicle.trim() || undefined,
          lines: dnPackId || !fallbackSku
            ? undefined
            : [
                {
                  sku_id: fallbackSku.id,
                  sku_code: fallbackSku.sku_code || fallbackSku.id,
                  sku_name: fallbackSku.name,
                  unit: fallbackSku.unit || 'unit',
                  qty_dispatched: 1,
                },
              ],
        },
        sessionToken
      );
      setDnRecipient('');
      setDnPhone('');
      setDnAddress('');
      onNotify('Delivery note created.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create delivery note', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchDn = async (dnId: string) => {
    setBusy(true);
    try {
      await dispatchDeliveryNote(dnId, { driver_name: dnDriver || undefined, vehicle_reg: dnVehicle || undefined }, sessionToken);
      onNotify('Dispatched & posted Goods-in-Transit GL journal.', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to dispatch delivery note', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleTrackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackDnId) return;
    setBusy(true);
    try {
      await trackDeliveryNoteEvent(
        trackDnId,
        {
          event_type: trackEvent,
          location_name: trackLocation.trim() || undefined,
          signed_by: trackSignedBy.trim() || undefined,
        },
        sessionToken
      );
      onNotify(`Dispatch updated: ${trackEvent}`, 'ok');
      setTrackDnId('');
      setTrackLocation('');
      setTrackSignedBy('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record tracking event', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Fulfillment, Picking, Packing &amp; Dispatch Tracking
          </h3>
          <p className="text-xs text-slate-500">
            Pick Lists, Pack Lists, Delivery Notes, GIT/COGS GL posting &amp; Proof of Delivery.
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
              Fulfillment: {engineEnabled ? 'ON' : 'OFF'}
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

      {/* Sub-navigation */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:flex lg:flex-wrap items-stretch gap-2">
        {(
          [
            { id: 'pick_lists', label: `Pick Lists (${pickLists.length})`, icon: ClipboardCheck },
            { id: 'pack_lists', label: `Pack Lists (${packLists.length})`, icon: Package },
            { id: 'delivery_notes', label: `Delivery Notes & Dispatch (${deliveryNotes.length})`, icon: Truck },
            { id: 'rules', label: `Effective Rules (${rules.length})`, icon: MapPin },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold min-w-0 ${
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

      {tab === 'pick_lists' && (
        <div className="space-y-4">
          {!isReadOnlyRole && engineEnabled && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleCreatePick}
              className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">SKU</label>
                <MazeSelect
                  value={pickSkuId}
                  onChange={(e) => setPickSkuId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                >
                  {skus.length === 0 && <option value="">No SKUs available</option>}
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.units_remaining} {s.unit})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Qty</label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={pickQty}
                  onChange={(e) => setPickQty(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Customer</label>
                <input
                  type="text"
                  placeholder="Optional customer"
                  value={pickCustomer}
                  onChange={(e) => setPickCustomer(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Bin / Aisle</label>
                <input
                  type="text"
                  placeholder="e.g. A1-R3"
                  value={pickBin}
                  onChange={(e) => setPickBin(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy || skus.length === 0}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Pick List
              </button>
            </form></Allow>
          )}

          <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
            {pickLists.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No pick lists created yet.</div>
            ) : (
              pickLists.map((pk) => (
                <div key={pk.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">{pk.pick_no}</span>
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${statusBadge(pk.status)}`}>
                        {pk.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {pk.customer_name || 'Walk-in / Internal'} · Date {pk.pick_date} · Qty {pk.total_picked_qty}/{pk.total_requested_qty}
                    </p>
                  </div>
                  {!isReadOnlyRole && engineEnabled && (
                    <div className="flex items-center gap-2">
                      {pk.status !== 'PICKED' && pk.status !== 'CANCELLED' && (
                        <Allow need="inventory.adjust"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmPick(pk)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Confirm Picked
                        </button></Allow>
                      )}
                      {pk.status === 'PICKED' && (
                        <Allow need="inventory.adjust"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCreatePackFromPick(pk.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                        >
                          <Package className="w-3.5 h-3.5" />
                          Pack Items
                        </button></Allow>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'pack_lists' && (
        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
          {packLists.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No pack lists yet. Confirm a pick list and click &ldquo;Pack Items&rdquo;.
            </div>
          ) : (
            packLists.map((pc) => (
              <div key={pc.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-900">{pc.pack_no}</span>
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${statusBadge(pc.status)}`}>
                      {pc.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {pc.customer_name || 'Standard Order'} · {pc.package_count} pkg(s) · {pc.lines?.length || 0} SKU line(s)
                  </p>
                </div>
                {pc.status === 'PACKED' && !isReadOnlyRole && (
                  <Allow need="inventory.adjust"><button
                    type="button"
                    onClick={() => {
                      setDnPackId(pc.id);
                      setDnRecipient(pc.customer_name || 'Customer');
                      setTab('delivery_notes');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold"
                  >
                    Create Delivery Note
                  </button></Allow>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'delivery_notes' && (
        <div className="space-y-4">
          {!isReadOnlyRole && engineEnabled && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleCreateDeliveryNote}
              className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Pack List</label>
                <MazeSelect
                  value={dnPackId}
                  onChange={(e) => setDnPackId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                >
                  <option value="">Direct (1st SKU fallback)</option>
                  {packLists.map((pc) => (
                    <option key={pc.id} value={pc.id}>
                      {pc.pack_no} ({pc.customer_name || 'Order'})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Recipient</label>
                <input
                  type="text"
                  required
                  placeholder="Recipient name"
                  value={dnRecipient}
                  onChange={(e) => setDnRecipient(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Address</label>
                <input
                  type="text"
                  placeholder="Delivery location"
                  value={dnAddress}
                  onChange={(e) => setDnAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Driver</label>
                <input
                  type="text"
                  placeholder="Driver name"
                  value={dnDriver}
                  onChange={(e) => setDnDriver(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Vehicle Reg</label>
                <input
                  type="text"
                  placeholder="KDA 123A"
                  value={dnVehicle}
                  onChange={(e) => setDnVehicle(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Create DN
              </button>
            </form></Allow>
          )}

          {trackDnId && !isReadOnlyRole && (
            <Allow need="inventory.adjust"><form
              onSubmit={handleTrackSubmit}
              className="rounded-xl border border-amber-300 bg-amber-50 p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Dispatch Event</label>
                <MazeSelect
                  value={trackEvent}
                  onChange={(e) => setTrackEvent(e.target.value as DispatchEventType)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="IN_TRANSIT">In Transit</option>
                  <option value="OUT_FOR_DELIVERY">Out for Delivery</option>
                  <option value="CHECKPOINT">Checkpoint Scan</option>
                  <option value="DELIVERED">Delivered (POD)</option>
                  <option value="FAILED_ATTEMPT">Failed Attempt</option>
                  <option value="RETURNED">Returned to Warehouse</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Location / Hub</label>
                <input
                  type="text"
                  placeholder="e.g. Westlands Hub"
                  value={trackLocation}
                  onChange={(e) => setTrackLocation(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Signed By (POD)</label>
                <input
                  type="text"
                  placeholder="Recipient signature name"
                  value={trackSignedBy}
                  onChange={(e) => setTrackSignedBy(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white"
              >
                Save Checkpoint
              </button>
              <button
                type="button"
                onClick={() => setTrackDnId('')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
            </form></Allow>
          )}

          <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
            {deliveryNotes.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No delivery notes created yet.</div>
            ) : (
              deliveryNotes.map((dn) => (
                <div key={dn.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900">{dn.dn_no}</span>
                        <span className="font-mono text-[11px] text-slate-500">TRK: {dn.tracking_code}</span>
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${statusBadge(dn.status)}`}>
                          {dn.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">
                        To: <span className="font-semibold">{dn.recipient_name}</span>
                        {dn.delivery_address ? ` · ${dn.delivery_address}` : ''}
                        {dn.vehicle_reg ? ` · Vehicle ${dn.vehicle_reg}` : ''}
                        {' · '}Cost <span className="font-mono tabular-nums">{fmtKesMinor(dn.total_cost_minor)}</span>
                      </p>
                    </div>
                    {!isReadOnlyRole && engineEnabled && (
                      <div className="flex items-center gap-2">
                        {dn.status === 'DRAFT' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDispatchDn(dn.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            Dispatch &amp; Post GIT
                          </button></Allow>
                        )}
                        {dn.status !== 'DRAFT' && dn.status !== 'RETURNED' && dn.status !== 'CANCELLED' && (
                          <button
                            type="button"
                            onClick={() => setTrackDnId(dn.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            Update Tracking / POD
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {dn.events && dn.events.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {dn.events.slice(0, 4).map((ev) => (
                        <span
                          key={ev.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-[11px] text-slate-600"
                        >
                          <span className="font-semibold">{ev.event_type}</span>
                          {ev.location_name ? `(${ev.location_name})` : ''}
                        </span>
                      ))}
                    </div>
                  )}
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
