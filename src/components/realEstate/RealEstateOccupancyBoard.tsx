import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useMemo, useState } from 'react';
import {
  Building2,
  CalendarClock,
  Droplets,
  Home,
  KeyRound,
  Receipt,
  Search,
  Send,
  Tag,
  Wrench,
} from 'lucide-react';
import { minorToKesDisplay } from '../../shared/realEstate/engine.ts';
import type {
  RealEstateInvoiceRecord,
  RealEstateLeaseRecord,
  RealEstateOccupancyStatus,
  RealEstatePropertyRecord,
  RealEstateTenantRecord,
  RealEstateUnitRecord,
} from '../../shared/realEstate/types.ts';

interface RealEstateOccupancyBoardProps {
  properties: RealEstatePropertyRecord[];
  units: RealEstateUnitRecord[];
  leases: RealEstateLeaseRecord[];
  tenants: RealEstateTenantRecord[];
  invoices: RealEstateInvoiceRecord[];
  leaseExpiryAlertDays?: number;
  isReadOnlyRole?: boolean;
  onStartLeaseForUnit: (unit: RealEstateUnitRecord) => void;
  onCollectInvoiceForUnit: (invoice: RealEstateInvoiceRecord) => void;
  onSendSmsReminder: (invoiceId: string) => void;
  onLogMeterForUnit: (unit: RealEstateUnitRecord) => void;
  onLogMaintenanceForUnit: (unit: RealEstateUnitRecord) => void;
  onManageProperties: () => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;

const UNIT_CARD_STYLE: Record<RealEstateOccupancyStatus, string> = {
  OCCUPIED: 'border-emerald-200 bg-white',
  VACANT: 'border-amber-300 bg-amber-50/40',
  RESERVED: 'border-sky-200 bg-sky-50/40',
  MAINTENANCE: 'border-rose-200 bg-rose-50/40',
  LISTING_ONLY: 'border-indigo-200 bg-indigo-50/35',
};

const UNIT_STATUS_TEXT: Record<RealEstateOccupancyStatus, string> = {
  OCCUPIED: 'bg-emerald-100 text-emerald-900',
  VACANT: 'bg-amber-100 text-amber-900',
  RESERVED: 'bg-sky-100 text-sky-900',
  MAINTENANCE: 'bg-rose-100 text-rose-900',
  LISTING_ONLY: 'bg-indigo-100 text-indigo-900',
};

export const RealEstateOccupancyBoard: React.FC<RealEstateOccupancyBoardProps> = ({
  properties,
  units,
  leases,
  tenants,
  invoices,
  leaseExpiryAlertDays = 60,
  isReadOnlyRole = false,
  onStartLeaseForUnit,
  onCollectInvoiceForUnit,
  onSendSmsReminder,
  onLogMeterForUnit,
  onLogMaintenanceForUnit,
  onManageProperties,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | RealEstateOccupancyStatus>('ALL');
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('ALL');

  const tenantsById = useMemo(() => {
    const m = new Map<string, RealEstateTenantRecord>();
    for (const t of tenants) m.set(t.id, t);
    return m;
  }, [tenants]);

  const activeLeaseByUnitId = useMemo(() => {
    const m = new Map<string, RealEstateLeaseRecord>();
    for (const l of leases) {
      if (l.status === 'ACTIVE') {
        m.set(l.unit_id, l);
      }
    }
    return m;
  }, [leases]);

  const openInvoicesByUnitId = useMemo(() => {
    const m = new Map<string, RealEstateInvoiceRecord[]>();
    for (const inv of invoices) {
      if (inv.status === 'PAID' || inv.status === 'VOID' || inv.balance_minor <= 0) continue;
      const list = m.get(inv.unit_id) || [];
      list.push(inv);
      m.set(inv.unit_id, list);
    }
    return m;
  }, [invoices]);

  const todayMs = Date.now();

  const filteredProperties = useMemo(() => {
    return properties.filter((p) => {
      if (selectedPropertyId !== 'ALL' && p.id !== selectedPropertyId) return false;
      return true;
    });
  }, [properties, selectedPropertyId]);

  const saleListings = useMemo(
    () =>
      properties.filter(
        (p) => p.listing_mode === 'SALE_LISTING_ONLY' || p.listing_mode === 'MIXED'
      ),
    [properties]
  );

  const q = search.trim().toLowerCase();

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search unit, tenant, estate..."
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
            />
          </div>
          <MazeSelect
            value={selectedPropertyId}
            onChange={(e) => setSelectedPropertyId(e.target.value)}
            aria-label="Filter by Property"
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
          >
            <option value="ALL">All Estates / Properties ({properties.length})</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </MazeSelect>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(['ALL', 'VACANT', 'OCCUPIED', 'MAINTENANCE', 'RESERVED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                statusFilter === st
                  ? 'bg-[#0F5132] text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {st === 'ALL' ? 'All Units' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Empty State */}
      {properties.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
          <Building2 className="w-8 h-8 text-[#0F5132] mx-auto" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900">
              No Estates or Rental Units Registered Yet
            </h3>
            <p className="text-xs text-slate-600 max-w-md mx-auto">
              Add your apartment blocks, commercial stalls, or sale-only properties to manage
              occupancy, leases, meter billing, and landlord remittances visually.
            </p>
          </div>
          <Allow need="ledger.post"><button
            type="button"
            onClick={onManageProperties}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-bold hover:bg-[#0B3D26]"
          >
            <Home className="w-3.5 h-3.5" />
            Register Property &amp; Units
          </button></Allow>
        </div>
      )}

      {/* Property-by-Property Stacking Grid */}
      {filteredProperties.map((prop) => {
        if (prop.listing_mode === 'SALE_LISTING_ONLY') return null;

        const propUnits = units.filter((u) => {
          if (u.property_id !== prop.id) return false;
          if (statusFilter !== 'ALL' && u.occupancy_status !== statusFilter) return false;
          if (!q) return true;
          const lease = activeLeaseByUnitId.get(u.id);
          const tenant = lease ? tenantsById.get(lease.tenant_id) : undefined;
          return (
            u.unit_name.toLowerCase().includes(q) ||
            u.unit_code.toLowerCase().includes(q) ||
            prop.name.toLowerCase().includes(q) ||
            (tenant?.full_name || '').toLowerCase().includes(q)
          );
        });

        const totalUnitsForProp = units.filter((u) => u.property_id === prop.id);
        const occupiedCount = totalUnitsForProp.filter((u) => u.occupancy_status === 'OCCUPIED').length;
        const vacantCount = totalUnitsForProp.filter((u) => u.occupancy_status === 'VACANT').length;
        const occPct =
          totalUnitsForProp.length > 0
            ? Math.round((occupiedCount / totalUnitsForProp.length) * 100)
            : 0;
        const propArrearsMinor = totalUnitsForProp.reduce((sum, u) => {
          const invs = openInvoicesByUnitId.get(u.id) || [];
          return sum + invs.reduce((s, inv) => s + Number(inv.balance_minor || 0), 0);
        }, 0);

        return (
          <section
            key={prop.id}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900">{prop.name}</h3>
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-700">
                    {prop.property_type}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  {prop.county || 'Kenya'}
                  {prop.town ? ` · ${prop.town}` : ''}
                  {prop.lr_title_ref ? ` · Title: ${prop.lr_title_ref}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                <span className="font-semibold text-emerald-800">
                  {occPct}% occupied ({occupiedCount}/{totalUnitsForProp.length})
                </span>
                <span className="font-semibold text-amber-700">{vacantCount} vacant</span>
                <span
                  className={`font-bold ${
                    propArrearsMinor > 0 ? 'text-rose-700' : 'text-slate-600'
                  }`}
                >
                  Arrears: {fmtKes(propArrearsMinor)}
                </span>
              </div>
            </div>

            {propUnits.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No units match the current filter for {prop.name}.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {propUnits.map((u) => {
                  const lease = activeLeaseByUnitId.get(u.id);
                  const tenant = lease ? tenantsById.get(lease.tenant_id) : undefined;
                  const openInvs = openInvoicesByUnitId.get(u.id) || [];
                  const primaryOpenInv = openInvs[0] || null;
                  const unitArrearsMinor = openInvs.reduce(
                    (s, inv) => s + Number(inv.balance_minor || 0),
                    0
                  );

                  let daysLeft: number | null = null;
                  if (lease?.end_date) {
                    const endMs = Date.parse(`${lease.end_date.slice(0, 10)}T00:00:00Z`);
                    if (!Number.isNaN(endMs)) {
                      daysLeft = Math.ceil((endMs - todayMs) / 86_400_000);
                    }
                  }
                  const isExpiringSoon = daysLeft !== null && daysLeft <= leaseExpiryAlertDays;

                  return (
                    <div
                      key={u.id}
                      className={`rounded-lg border p-3 space-y-2.5 text-xs ${
                        UNIT_CARD_STYLE[u.occupancy_status]
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">
                            {u.unit_name}{' '}
                            <span className="font-mono text-[11px] font-normal text-slate-500">
                              ({u.unit_code})
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-600">
                            {u.unit_type}
                            {u.bedrooms > 0 ? ` · ${u.bedrooms} bed` : ''}
                            {u.area_sqft > 0 ? ` · ${u.area_sqft} sqft` : ''}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            UNIT_STATUS_TEXT[u.occupancy_status]
                          }`}
                        >
                          {u.occupancy_status}
                        </span>
                      </div>

                      <div className="space-y-1 text-[11px]">
                        {tenant && lease ? (
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800 truncate">
                              Tenant: {tenant.full_name}
                            </span>
                            {isExpiringSoon && (
                              <span className="inline-flex items-center gap-0.5 text-amber-800 font-bold shrink-0">
                                <CalendarClock className="w-3 h-3" />
                                {daysLeft !== null && daysLeft <= 0
                                  ? 'Expired'
                                  : `${daysLeft}d left`}
                              </span>
                            )}
                          </div>
                        ) : (
                          <p className="text-amber-800 font-medium">
                            Ready for tenant onboarding &amp; deposit hold (2310)
                          </p>
                        )}

                        <div className="flex items-center justify-between tabular-nums text-slate-700">
                          <span>
                            Rent {fmtKes(lease?.monthly_rent_minor ?? u.monthly_rent_minor)}
                            {(lease?.service_charge_minor ?? u.service_charge_minor) > 0
                              ? ` + Svc ${fmtKes(lease?.service_charge_minor ?? u.service_charge_minor)}`
                              : ''}
                          </span>
                          {lease && (
                            <span className="text-slate-500">
                              Dep: {fmtKes(lease.deposit_held_minor)}
                            </span>
                          )}
                        </div>

                        {unitArrearsMinor > 0 && (
                          <p className="text-rose-700 font-bold tabular-nums">
                            Open Arrears: {fmtKes(unitArrearsMinor)} ({openInvs.length} inv)
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70">
                        {u.occupancy_status === 'VACANT' && !isReadOnlyRole && (
                          <button
                            type="button"
                            onClick={() => onStartLeaseForUnit(u)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0F5132] text-white text-[11px] font-semibold hover:bg-[#0B3D26]"
                          >
                            <KeyRound className="w-3 h-3" />
                            Start Lease
                          </button>
                        )}
                        {primaryOpenInv && !isReadOnlyRole && (
                          <>
                            <button
                              type="button"
                              onClick={() => onCollectInvoiceForUnit(primaryOpenInv)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold hover:bg-slate-800"
                            >
                              <Receipt className="w-3 h-3" />
                              Collect Rent
                            </button>
                            <button
                              type="button"
                              onClick={() => onSendSmsReminder(primaryOpenInv.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                            >
                              <Send className="w-3 h-3" />
                              SMS
                            </button>
                          </>
                        )}
                        {!isReadOnlyRole && (
                          <>
                            <button
                              type="button"
                              onClick={() => onLogMeterForUnit(u)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                            >
                              <Droplets className="w-3 h-3 text-sky-700" />
                              Meter
                            </button>
                            <button
                              type="button"
                              onClick={() => onLogMaintenanceForUnit(u)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                            >
                              <Wrench className="w-3 h-3 text-slate-600" />
                              Maint
                            </button>
                          </>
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

      {/* Sale-Only Listings Showcase */}
      {saleListings.length > 0 && (
        <section className="rounded-xl border border-indigo-200 bg-indigo-50/35 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-indigo-950 flex items-center gap-1.5">
              <Tag className="w-4 h-4 text-indigo-700" />
              Active Property Sale Listings (Non-Ledger Listings Only)
            </h3>
            <span className="text-[11px] font-bold text-indigo-800">
              {saleListings.length} listings
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
            {saleListings.map((p) => (
              <div key={p.id} className="rounded-lg border border-indigo-200 bg-white p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">{p.name}</span>
                  <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-900 text-[10px] font-bold">
                    {p.listing_status}
                  </span>
                </div>
                <p className="text-slate-600">
                  {p.property_type} · {p.county || 'Kenya'} {p.town ? `(${p.town})` : ''}
                </p>
                <p className="font-mono font-bold text-indigo-800 tabular-nums">
                  Asking: {fmtKes(p.asking_price_minor)}
                </p>
                {p.lr_title_ref && (
                  <p className="text-[11px] text-slate-500 font-mono">Title: {p.lr_title_ref}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
