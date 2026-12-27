import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cpu,
  KeyRound,
  LifeBuoy,
  Network,
  Plus,
  Receipt,
  Router,
  Search,
  Webhook,
  Wifi,
} from 'lucide-react';
import { evaluateTicketSla, minorToKesDisplay } from '../../shared/isp/engine.ts';
import type {
  IspCpeRecord,
  IspDeferredScheduleRecord,
  IspHotspotVoucherRecord,
  IspHotspotWebhookPublicRecord,
  IspInvoiceRecord,
  IspPlanRecord,
  IspPopUtilisationRow,
  IspServiceTicketRecord,
  IspSubscriberRecord,
  IspSubscriberStatus,
} from '../../shared/isp/types.ts';

interface IspZoneSubscriberBoardProps {
  plans: IspPlanRecord[];
  subscribers: IspSubscriberRecord[];
  cpeInventory: IspCpeRecord[];
  invoices: IspInvoiceRecord[];
  deferredSchedules: IspDeferredScheduleRecord[];
  tickets: IspServiceTicketRecord[];
  popUtilisation: IspPopUtilisationRow[];
  webhooks: IspHotspotWebhookPublicRecord[];
  vouchers: IspHotspotVoucherRecord[];
  isReadOnlyRole?: boolean;
  onBillSubscriber: (subscriber: IspSubscriberRecord) => void;
  onCollectInvoice: (invoice: IspInvoiceRecord) => void;
  onAssignCpeForSubscriber: (subscriber: IspSubscriberRecord) => void;
  onOpenTicketForSubscriber: (subscriber: IspSubscriberRecord) => void;
  onChangeSubscriberStatus: (subscriberId: string, status: IspSubscriberStatus) => void;
  onManagePlansAndSubs: () => void;
  onOpenHotspotWebhooks: () => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;

const SUB_CARD_STYLE: Record<IspSubscriberStatus, string> = {
  ACTIVE: 'border-cyan-200 bg-white',
  PENDING_INSTALL: 'border-amber-300 bg-amber-50/40',
  SUSPENDED: 'border-sky-300 bg-sky-50/40',
  CHURNED: 'border-rose-200 bg-rose-50/35',
};

const SUB_STATUS_BADGE: Record<IspSubscriberStatus, string> = {
  ACTIVE: 'bg-emerald-100 text-emerald-900',
  PENDING_INSTALL: 'bg-amber-100 text-amber-900',
  SUSPENDED: 'bg-sky-100 text-sky-900',
  CHURNED: 'bg-rose-100 text-rose-800',
};

export const IspZoneSubscriberBoard: React.FC<IspZoneSubscriberBoardProps> = ({
  plans,
  subscribers,
  cpeInventory,
  invoices,
  deferredSchedules,
  tickets,
  popUtilisation,
  webhooks,
  vouchers,
  isReadOnlyRole = false,
  onBillSubscriber,
  onCollectInvoice,
  onAssignCpeForSubscriber,
  onOpenTicketForSubscriber,
  onChangeSubscriberStatus,
  onManagePlansAndSubs,
  onOpenHotspotWebhooks,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | IspSubscriberStatus>('ALL');
  const [selectedZone, setSelectedZone] = useState<string>('ALL');

  const plansById = useMemo(
    () => new Map(plans.map((p) => [p.id, p])),
    [plans]
  );

  const cpeBySubscriberId = useMemo(() => {
    const m = new Map<string, IspCpeRecord[]>();
    for (const c of cpeInventory) {
      if (!c.subscriber_id || c.status !== 'ASSIGNED') continue;
      const list = m.get(c.subscriber_id) || [];
      list.push(c);
      m.set(c.subscriber_id, list);
    }
    return m;
  }, [cpeInventory]);

  const openInvoicesBySubId = useMemo(() => {
    const m = new Map<string, IspInvoiceRecord[]>();
    for (const inv of invoices) {
      if (inv.balance_minor <= 0 || inv.status === 'VOID' || inv.status === 'PAID') continue;
      const list = m.get(inv.subscriber_id) || [];
      list.push(inv);
      m.set(inv.subscriber_id, list);
    }
    return m;
  }, [invoices]);

  const deferredRemainingBySubId = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of deferredSchedules) {
      if (s.status !== 'ACTIVE' || s.remaining_minor <= 0) continue;
      m.set(s.subscriber_id, (m.get(s.subscriber_id) || 0) + s.remaining_minor);
    }
    return m;
  }, [deferredSchedules]);

  const openTicketsBySubId = useMemo(() => {
    const m = new Map<string, IspServiceTicketRecord[]>();
    for (const t of tickets) {
      if (t.status === 'RESOLVED' || t.status === 'CLOSED') continue;
      const list = m.get(t.subscriber_id) || [];
      list.push(t);
      m.set(t.subscriber_id, list);
    }
    return m;
  }, [tickets]);

  const zones = useMemo(() => {
    const set = new Set<string>();
    for (const s of subscribers) {
      set.add((s.estate_zone || '').trim() || 'General Coverage');
    }
    return Array.from(set).sort();
  }, [subscribers]);

  const inStockCpe = useMemo(
    () => cpeInventory.filter((c) => c.status === 'IN_STOCK'),
    [cpeInventory]
  );

  const activeWebhooks = useMemo(
    () => webhooks.filter((w) => Number(w.active) === 1),
    [webhooks]
  );

  const q = search.trim().toLowerCase();

  const visibleZones = useMemo(
    () => zones.filter((z) => selectedZone === 'ALL' || z === selectedZone),
    [selectedZone, zones]
  );

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subscriber, PPPoE, account, ONT serial..."
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
            />
          </div>
          <MazeSelect
            value={selectedZone}
            onChange={(e) => setSelectedZone(e.target.value)}
            aria-label="Filter by Estate or Node Zone"
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
          >
            <option value="ALL">All Zones / Estates ({zones.length})</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </MazeSelect>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(['ALL', 'ACTIVE', 'PENDING_INSTALL', 'SUSPENDED', 'CHURNED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                statusFilter === st
                  ? 'bg-[#0891B2] text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {st === 'ALL' ? 'All Subscribers' : st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {/* POP Capacity Utilisation Strip */}
      {popUtilisation.length > 0 && (
        <div className="rounded-xl border border-cyan-200 bg-cyan-50/40 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
              <Network className="w-4 h-4 text-[#0891B2]" />
              Live POP / OLT Capacity &amp; Utilisation
            </span>
            <span className="text-[11px] text-slate-600">{popUtilisation.length} nodes reporting</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {popUtilisation.slice(0, 6).map((pop) => {
              const highLoad = pop.peak_utilisation_pct >= 80;
              return (
                <div key={pop.pop_node} className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-slate-900 truncate">{pop.pop_node}</span>
                    <span
                      className={`font-mono text-[11px] font-bold ${
                        highLoad ? 'text-rose-700' : 'text-[#0E7490]'
                      }`}
                    >
                      {pop.peak_utilisation_pct}% ({pop.peak_throughput_mbps}/{pop.capacity_mbps} Mbps)
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full ${highLoad ? 'bg-rose-600' : 'bg-[#0891B2]'}`}
                      style={{ width: `${Math.min(100, Math.max(0, pop.peak_utilisation_pct))}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 tabular-nums">
                    {pop.active_sessions} active sessions · Avg {pop.avg_utilisation_pct}%
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Empty State */}
      {subscribers.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
          <Wifi className="w-8 h-8 text-[#0891B2] mx-auto" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900">
              No Broadband Subscribers Registered Yet
            </h3>
            <p className="text-xs text-slate-600 max-w-md mx-auto">
              Create your bandwidth plans, onboard fiber/WISP subscribers, assign router or ONT
              serial numbers, and manage deferred billing and SLA tickets visually by estate zone.
            </p>
          </div>
          <Allow need="inventory.adjust"><button
            type="button"
            onClick={onManagePlansAndSubs}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0891B2] text-white text-xs font-bold hover:bg-[#0E7490]"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Bandwidth Plan &amp; Subscriber
          </button></Allow>
        </div>
      )}

      {/* Zone-by-Zone Subscriber Grid */}
      {visibleZones.map((zone) => {
        const zoneSubscribersAll = subscribers.filter(
          (s) => ((s.estate_zone || '').trim() || 'General Coverage') === zone
        );
        const zoneSubscribers = zoneSubscribersAll.filter((s) => {
          if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
          if (!q) return true;
          const plan = plansById.get(s.plan_id);
          const cpes = cpeBySubscriberId.get(s.id) || [];
          return (
            s.full_name.toLowerCase().includes(q) ||
            s.account_no.toLowerCase().includes(q) ||
            (s.pppoe_username || '').toLowerCase().includes(q) ||
            zone.toLowerCase().includes(q) ||
            (plan?.name || '').toLowerCase().includes(q) ||
            cpes.some(
              (c) =>
                c.serial_no.toLowerCase().includes(q) ||
                (c.mac_address || '').toLowerCase().includes(q)
            )
          );
        });

        const activeCount = zoneSubscribersAll.filter((s) => s.status === 'ACTIVE').length;
        const zoneArMinor = zoneSubscribersAll.reduce((sum, s) => {
          const invs = openInvoicesBySubId.get(s.id) || [];
          return sum + invs.reduce((acc, i) => acc + Number(i.balance_minor || 0), 0);
        }, 0);
        const zoneOpenTickets = zoneSubscribersAll.reduce(
          (sum, s) => sum + (openTicketsBySubId.get(s.id)?.length ?? 0),
          0
        );

        return (
          <section key={zone} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">{zone}</h3>
                <span className="px-2 py-0.5 rounded bg-cyan-50 text-[#0E7490] text-[10px] font-bold">
                  {zoneSubscribersAll.length} subscribers
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                <span className="font-semibold text-emerald-800">{activeCount} active</span>
                {zoneOpenTickets > 0 && (
                  <span className="font-semibold text-amber-700">{zoneOpenTickets} open tickets</span>
                )}
                <span className={`font-bold ${zoneArMinor > 0 ? 'text-rose-700' : 'text-slate-600'}`}>
                  Open AR: {fmtKes(zoneArMinor)}
                </span>
              </div>
            </div>

            {zoneSubscribers.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No subscribers in {zone} match the current filter.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {zoneSubscribers.map((sub) => {
                  const plan = plansById.get(sub.plan_id);
                  const assignedCpes = cpeBySubscriberId.get(sub.id) || [];
                  const primaryCpe = assignedCpes[0] || null;
                  const openInvs = openInvoicesBySubId.get(sub.id) || [];
                  const primaryOpenInv = openInvs[0] || null;
                  const openArMinor = openInvs.reduce(
                    (sum, inv) => sum + Number(inv.balance_minor || 0),
                    0
                  );
                  const deferredRemMinor = deferredRemainingBySubId.get(sub.id) || 0;
                  const subTickets = openTicketsBySubId.get(sub.id) || [];
                  const hasBreachedTicket = subTickets.some((t) => {
                    const sla = evaluateTicketSla(t);
                    return (
                      Boolean(t.response_breached) ||
                      Boolean(t.resolution_breached) ||
                      sla.response_breached ||
                      sla.resolution_breached
                    );
                  });

                  return (
                    <div
                      key={sub.id}
                      className={`rounded-lg border p-3 space-y-2.5 text-xs ${SUB_CARD_STYLE[sub.status]}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">
                            {sub.full_name}{' '}
                            <span className="font-mono text-[11px] font-normal text-slate-500">
                              ({sub.account_no})
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-600 truncate">
                            {plan ? `${plan.name} · ${plan.download_mbps}/${plan.upload_mbps} Mbps` : sub.connection_type}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            SUB_STATUS_BADGE[sub.status]
                          }`}
                        >
                          {sub.status}
                        </span>
                      </div>

                      <div className="space-y-1 text-[11px]">
                        <div className="flex items-center justify-between gap-2 text-slate-700">
                          <span className="font-mono truncate">
                            PPPoE: {sub.pppoe_username || 'Not set'}
                          </span>
                          <span className="text-slate-500 shrink-0">Bill day {sub.billing_day}</span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          {primaryCpe ? (
                            <span className="inline-flex items-center gap-1 font-mono text-slate-800 truncate">
                              <Router className="w-3 h-3 text-[#0891B2] shrink-0" />
                              {primaryCpe.serial_no} ({primaryCpe.device_type})
                            </span>
                          ) : (
                            <span className="text-amber-800 font-medium">No ONT / Router assigned</span>
                          )}
                          {subTickets.length > 0 && (
                            <span
                              className={`inline-flex items-center gap-0.5 font-bold shrink-0 ${
                                hasBreachedTicket ? 'text-rose-700' : 'text-amber-800'
                              }`}
                            >
                              <AlertTriangle className="w-3 h-3" />
                              {hasBreachedTicket ? 'SLA BREACH' : `${subTickets.length} ticket`}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between tabular-nums">
                          <span className="text-slate-700">
                            Plan: {plan ? `${fmtKes(plan.recurring_fee_minor)}/mo` : '—'}
                          </span>
                          {deferredRemMinor > 0 && (
                            <span className="text-[#0E7490] font-semibold">
                              2300 Def: {fmtKes(deferredRemMinor)}
                            </span>
                          )}
                        </div>

                        {openArMinor > 0 && (
                          <p className="text-rose-700 font-bold tabular-nums">
                            Open Balance: {fmtKes(openArMinor)} ({openInvs.length} inv)
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70">
                        {!isReadOnlyRole && (
                          <button
                            type="button"
                            onClick={() => onBillSubscriber(sub)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0891B2] text-white text-[11px] font-semibold hover:bg-[#0E7490]"
                          >
                            <Receipt className="w-3 h-3" />
                            Bill / Defer
                          </button>
                        )}
                        {primaryOpenInv && !isReadOnlyRole && (
                          <button
                            type="button"
                            onClick={() => onCollectInvoice(primaryOpenInv)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold hover:bg-slate-800"
                          >
                            <Activity className="w-3 h-3" />
                            Collect
                          </button>
                        )}
                        {!primaryCpe && !isReadOnlyRole && (
                          <button
                            type="button"
                            onClick={() => onAssignCpeForSubscriber(sub)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                          >
                            <Cpu className="w-3 h-3 text-[#0891B2]" />
                            Assign ONT
                          </button>
                        )}
                        {!isReadOnlyRole && (
                          <button
                            type="button"
                            onClick={() => onOpenTicketForSubscriber(sub)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                          >
                            <LifeBuoy className="w-3 h-3 text-amber-700" />
                            Ticket
                          </button>
                        )}
                        {!isReadOnlyRole && sub.status === 'ACTIVE' && (
                          <button
                            type="button"
                            onClick={() => onChangeSubscriberStatus(sub.id, 'SUSPENDED')}
                            className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                          >
                            Suspend
                          </button>
                        )}
                        {!isReadOnlyRole && sub.status !== 'ACTIVE' && sub.status !== 'CHURNED' && (
                          <button
                            type="button"
                            onClick={() => onChangeSubscriberStatus(sub.id, 'ACTIVE')}
                            className="px-2 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 text-[11px] font-semibold hover:bg-emerald-100"
                          >
                            Activate
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}

      {/* Hardware Stock & Provisioning Bridges Footer */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
              <Router className="w-4 h-4 text-[#0891B2]" />
              Available Router / ONT Stock Ready to Deploy ({inStockCpe.length})
            </span>
          </div>
          {inStockCpe.length === 0 ? (
            <p className="text-slate-500">
              No spare routers or ONTs in stock. Stock in serialized units under Router &amp; ONT Serials.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {inStockCpe.slice(0, 8).map((c) => (
                <span
                  key={c.id}
                  className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800"
                >
                  {c.serial_no} · {c.device_type}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-cyan-200 bg-cyan-50/35 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
              <Webhook className="w-4 h-4 text-[#0891B2]" />
              Hotspot Vouchers &amp; Vendor-Neutral Webhook Bridges
            </span>
            <button
              type="button"
              onClick={onOpenHotspotWebhooks}
              className="text-[11px] font-bold text-[#0891B2] hover:underline"
            >
              Manage Bridges &amp; Vouchers
            </button>
          </div>
          <p className="text-slate-600">
            <strong className="text-slate-900">{activeWebhooks.length}</strong> active HMAC-SHA256
            bridge{activeWebhooks.length === 1 ? '' : 's'} (MikroTik / RADIUS / Generic) ·{' '}
            <strong className="text-slate-900">
              {vouchers.filter((v) => v.status === 'UNUSED' || v.status === 'ACTIVE').length}
            </strong>{' '}
            live hotspot vouchers.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {activeWebhooks.slice(0, 4).map((w) => (
              <span
                key={w.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-cyan-200 text-[11px] font-semibold text-cyan-900"
              >
                <KeyRound className="w-3 h-3" />
                {w.endpoint_name} ({w.target_protocol})
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
