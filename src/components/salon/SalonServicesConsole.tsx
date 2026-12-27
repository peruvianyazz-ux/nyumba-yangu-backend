import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  Layers,
  Plus,
  RefreshCw,
  Scissors,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { salonApi } from '../../lib/salonApi.ts';
import type {
  SalonBootstrapResponse,
  SalonCommissionType,
  SalonCustomerHistoryResponse,
  SalonDepositMethod,
  SalonPackageType,
  SalonPaymentMethod,
  SalonScheduleStatus,
  SalonServiceConsumableInput,
} from '../../shared/salon/types.ts';
import type { VendorSku } from '../../shared/types.ts';

interface SalonServicesConsoleProps {
  sessionToken: string;
  businessUid: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp: () => void;
}

type SalonSubTab =
  | 'appointments'
  | 'catalogue'
  | 'staff_stations'
  | 'packages_history'
  | 'analytics_rules';

const fmtKes = (minor: number): string =>
  `KES ${(Math.round(Number(minor || 0)) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtPct = (bps: number): string => `${(Number(bps || 0) / 100).toFixed(1)}%`;
const todayIso = () => new Date().toISOString().slice(0, 10);

export const SalonServicesConsole: React.FC<SalonServicesConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<SalonSubTab>('appointments');
  const [data, setData] = useState<SalonBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Appointment booking form
  const [aptCustName, setAptCustName] = useState('');
  const [aptCustPhone, setAptCustPhone] = useState('');
  const [aptStaffId, setAptStaffId] = useState('');
  const [aptStationId, setAptStationId] = useState('');
  const [aptDate, setAptDate] = useState(todayIso);
  const [aptStartTime, setAptStartTime] = useState('10:00');
  const [aptServiceIds, setAptServiceIds] = useState<string[]>([]);
  const [aptDepositKes, setAptDepositKes] = useState('0');
  const [aptDepositMethod, setAptDepositMethod] = useState<SalonDepositMethod>('mpesa');

  // Completion / deposit / reschedule controls per appointment
  const [completeMethod, setCompleteMethod] = useState<Record<string, SalonPaymentMethod>>({});
  const [completePkgId, setCompletePkgId] = useState<Record<string, string>>({});
  const [depositAmtKes, setDepositAmtKes] = useState<Record<string, string>>({});
  const [reschedDate, setReschedDate] = useState<Record<string, string>>({});
  const [reschedTime, setReschedTime] = useState<Record<string, string>>({});

  // Service catalogue form
  const [srvName, setSrvName] = useState('');
  const [srvCategory, setSrvCategory] = useState('Hair & Styling');
  const [srvDuration, setSrvDuration] = useState('60');
  const [srvPriceKes, setSrvPriceKes] = useState('1500');
  const [srvCommPct, setSrvCommPct] = useState('25');
  const [srvRebookDays, setSrvRebookDays] = useState('28');
  const [srvConsSkuId, setSrvConsSkuId] = useState('');
  const [srvConsName, setSrvConsName] = useState('');
  const [srvConsQty, setSrvConsQty] = useState('50');
  const [srvConsUnit, setSrvConsUnit] = useState('ml');
  const [srvConsCostKes, setSrvConsCostKes] = useState('3');
  const [srvConsumables, setSrvConsumables] = useState<SalonServiceConsumableInput[]>([]);

  // Staff / Station / Schedule / Commission forms
  const [stfName, setStfName] = useState('');
  const [stfRole, setStfRole] = useState('Senior Stylist');
  const [stfPhone, setStfPhone] = useState('');
  const [stfCommPct, setStfCommPct] = useState('25');
  const [stfHourlyKes, setStfHourlyKes] = useState('250');

  const [stnCode, setStnCode] = useState('');
  const [stnName, setStnName] = useState('');
  const [stnType, setStnType] = useState('CHAIR');
  const [stnOverheadKes, setStnOverheadKes] = useState('100');

  const [schStaffId, setSchStaffId] = useState('');
  const [schStationId, setSchStationId] = useState('');
  const [schDate, setSchDate] = useState(todayIso);
  const [schStart, setSchStart] = useState('08:30');
  const [schEnd, setSchEnd] = useState('18:30');
  const [schStatus, setSchStatus] = useState<SalonScheduleStatus>('AVAILABLE');

  const [cmrStaffId, setCmrStaffId] = useState('*');
  const [cmrServiceId, setCmrServiceId] = useState('*');
  const [cmrType, setCmrType] = useState<SalonCommissionType>('PERCENT_BPS');
  const [cmrRatePct, setCmrRatePct] = useState('30');
  const [cmrFlatKes, setCmrFlatKes] = useState('0');

  // Packages & customer lookup
  const [pkgName, setPkgName] = useState('');
  const [pkgType, setPkgType] = useState<SalonPackageType>('SESSION_PACK');
  const [pkgServiceId, setPkgServiceId] = useState('');
  const [pkgSessions, setPkgSessions] = useState('5');
  const [pkgPriceKes, setPkgPriceKes] = useState('6000');
  const [pkgCreditKes, setPkgCreditKes] = useState('7500');
  const [pkgValidDays, setPkgValidDays] = useState('90');

  const [sellPkgId, setSellPkgId] = useState('');
  const [sellCustName, setSellCustName] = useState('');
  const [sellCustPhone, setSellCustPhone] = useState('');
  const [sellPayMethod, setSellPayMethod] = useState<SalonPaymentMethod>('mpesa');

  const [histPhone, setHistPhone] = useState('');
  const [histResult, setHistResult] = useState<SalonCustomerHistoryResponse | null>(null);

  // Tax rule form
  const [taxCode, setTaxCode] = useState('SALON_STD');
  const [taxLabel, setTaxLabel] = useState('Standard Salon VAT');
  const [taxRatePct, setTaxRatePct] = useState('16');
  const [taxInclusive, setTaxInclusive] = useState(true);
  const [taxEffFrom, setTaxEffFrom] = useState(todayIso);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await salonApi.getBootstrap(sessionToken);
      setData(res);
      if (!aptStaffId && res.staff.length > 0) setAptStaffId(res.staff[0].id);
      if (!schStaffId && res.staff.length > 0) setSchStaffId(res.staff[0].id);
      if (!sellPkgId && res.packages.length > 0) setSellPkgId(res.packages[0].id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load salon workspace', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, aptStaffId, schStaffId, sellPkgId, onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleBookAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    if (!aptCustName.trim() || !aptStaffId || aptServiceIds.length === 0) {
      onNotify('Enter customer name, stylist, and at least one service.', 'err');
      return;
    }
    setBusy(true);
    try {
      const depMinor = Math.max(0, Math.round(Number(aptDepositKes || 0) * 100));
      await salonApi.bookAppointment(sessionToken, {
        customer_name: aptCustName.trim(),
        customer_phone: aptCustPhone.trim() || undefined,
        staff_id: aptStaffId,
        station_id: aptStationId || null,
        service_ids: aptServiceIds,
        appointment_date: aptDate,
        start_time: aptStartTime,
        deposit_paid_minor: depMinor,
        deposit_payment_method: aptDepositMethod,
      });
      setAptCustName('');
      setAptCustPhone('');
      setAptServiceIds([]);
      setAptDepositKes('0');
      onNotify('Appointment booked.');
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Booking failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteAppointment = async (apptId: string) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await salonApi.completeAppointment(sessionToken, {
        appointment_id: apptId,
        payment_method: completeMethod[apptId] || 'mpesa',
        customer_package_id: completePkgId[apptId] || undefined,
      });
      onNotify(
        `Completed! Sale ${res.vendor_sale_id} & journals posted${res.rebook_reminder_job_id ? ' + rebooking reminder queued' : ''}.`
      );
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Completion failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCollectDeposit = async (apptId: string) => {
    if (isReadOnlyRole) return;
    const amtMinor = Math.round(Number(depositAmtKes[apptId] || 0) * 100);
    if (amtMinor <= 0) {
      onNotify('Enter a positive deposit amount.', 'err');
      return;
    }
    setBusy(true);
    try {
      await salonApi.collectDeposit(sessionToken, {
        appointment_id: apptId,
        amount_minor: amtMinor,
        payment_method: 'mpesa',
      });
      setDepositAmtKes((prev) => ({ ...prev, [apptId]: '' }));
      onNotify('Deposit recorded and posted to Deferred Revenue (2300).');
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Deposit failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleReschedule = async (apptId: string) => {
    if (isReadOnlyRole) return;
    const nextDate = reschedDate[apptId];
    const nextTime = reschedTime[apptId];
    if (!nextDate || !nextTime) {
      onNotify('Choose new date and start time to reschedule.', 'err');
      return;
    }
    setBusy(true);
    try {
      await salonApi.rescheduleAppointment(sessionToken, {
        appointment_id: apptId,
        appointment_date: nextDate,
        start_time: nextTime,
      });
      onNotify('Appointment rescheduled.');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reschedule failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleNoShow = async (apptId: string) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await salonApi.updateAppointmentStatus(sessionToken, {
        appointment_id: apptId,
        status: 'NO_SHOW',
      });
      onNotify('Appointment marked as No-Show.');
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddConsumable = () => {
    const selectedSku = skus.find(
      (s) => s.id === srvConsSkuId || s.sku_code === srvConsSkuId || s.name === srvConsSkuId
    );
    const name = selectedSku?.name || srvConsName.trim();
    if (!name) {
      onNotify('Select an inventory SKU or enter a consumable name.', 'err');
      return;
    }
    const qtyMilli = Math.max(1, Math.round(Number(srvConsQty || 0) * 1000));
    const unitCostMinor = selectedSku
      ? Math.round(Number(selectedSku.cost_price || 0) * 100)
      : Math.max(0, Math.round(Number(srvConsCostKes || 0) * 100));
    setSrvConsumables((prev) => [
      ...prev,
      {
        material_sku_id: selectedSku?.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        material_sku_code: selectedSku?.sku_code || 'BACKBAR',
        material_sku_name: name,
        unit: srvConsUnit || selectedSku?.unit || 'ml',
        qty_per_service_milli: qtyMilli,
        std_unit_cost_minor: unitCostMinor,
      },
    ]);
    setSrvConsName('');
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !srvName.trim()) return;
    setBusy(true);
    try {
      await salonApi.saveService(sessionToken, {
        name: srvName.trim(),
        category: srvCategory.trim() || 'Hair & Styling',
        duration_mins: Math.max(5, Math.round(Number(srvDuration || 60))),
        price_minor: Math.max(0, Math.round(Number(srvPriceKes || 0) * 100)),
        default_commission_bps: Math.max(0, Math.round(Number(srvCommPct || 0) * 100)),
        rebook_interval_days: Math.max(0, Math.round(Number(srvRebookDays || 28))),
        consumables: srvConsumables,
      });
      setSrvName('');
      setSrvConsumables([]);
      onNotify('Salon service saved.');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save service failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !stfName.trim()) return;
    setBusy(true);
    try {
      await salonApi.saveStaff(sessionToken, {
        staff_name: stfName.trim(),
        role_title: stfRole.trim() || 'Stylist',
        phone: stfPhone.trim() || undefined,
        base_commission_bps: Math.max(0, Math.round(Number(stfCommPct || 0) * 100)),
        hourly_cost_minor: Math.max(0, Math.round(Number(stfHourlyKes || 0) * 100)),
      });
      setStfName('');
      setStfPhone('');
      onNotify('Stylist added.');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save stylist failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !stnCode.trim() || !stnName.trim()) return;
    setBusy(true);
    try {
      await salonApi.saveStation(sessionToken, {
        station_code: stnCode.trim().toUpperCase(),
        station_name: stnName.trim(),
        station_type: stnType,
        hourly_overhead_minor: Math.max(0, Math.round(Number(stnOverheadKes || 0) * 100)),
      });
      setStnCode('');
      setStnName('');
      onNotify('Chair / station saved.');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save station failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !schStaffId) return;
    setBusy(true);
    try {
      await salonApi.saveSchedule(sessionToken, {
        staff_id: schStaffId,
        station_id: schStationId || null,
        schedule_date: schDate,
        start_time: schStart,
        end_time: schEnd,
        status: schStatus,
      });
      onNotify('Staff calendar shift saved.');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save shift failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCommissionRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await salonApi.saveCommissionRule(sessionToken, {
        staff_id: cmrStaffId || '*',
        service_id: cmrServiceId || '*',
        commission_type: cmrType,
        rate_bps: cmrType === 'PERCENT_BPS' ? Math.round(Number(cmrRatePct || 0) * 100) : 0,
        flat_minor: cmrType === 'FLAT_MINOR' ? Math.round(Number(cmrFlatKes || 0) * 100) : 0,
        effective_from: todayIso(),
        verification_status: 'VERIFIED',
      });
      onNotify('Commission rule saved.');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save commission rule failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !pkgName.trim()) return;
    setBusy(true);
    try {
      await salonApi.savePackage(sessionToken, {
        name: pkgName.trim(),
        package_type: pkgType,
        service_id: pkgServiceId || null,
        total_sessions: Math.max(0, Math.round(Number(pkgSessions || 0))),
        price_minor: Math.max(0, Math.round(Number(pkgPriceKes || 0) * 100)),
        credit_value_minor: Math.max(0, Math.round(Number(pkgCreditKes || 0) * 100)),
        validity_days: Math.max(1, Math.round(Number(pkgValidDays || 90))),
      });
      setPkgName('');
      onNotify('Package / membership created.');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save package failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSellPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !sellPkgId || !sellCustName.trim() || !sellCustPhone.trim()) return;
    setBusy(true);
    try {
      await salonApi.sellCustomerPackage(sessionToken, {
        package_id: sellPkgId,
        customer_name: sellCustName.trim(),
        customer_phone: sellCustPhone.trim(),
        payment_method: sellPayMethod,
      });
      setSellCustName('');
      setSellCustPhone('');
      onNotify('Package sold and posted to Deferred Revenue (2300).');
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Package sale failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleLookupHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!histPhone.trim()) return;
    setBusy(true);
    try {
      const res = await salonApi.getCustomerHistory(sessionToken, {
        customer_phone: histPhone.trim(),
      });
      setHistResult(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lookup failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTaxRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await salonApi.saveTaxRule(sessionToken, {
        tax_code: taxCode.trim() || 'SALON_STD',
        label: taxLabel.trim() || 'Salon VAT',
        rate_bps: Math.max(0, Math.round(Number(taxRatePct || 0) * 100)),
        tax_inclusive: taxInclusive,
        effective_from: taxEffFrom,
        verification_status: 'VERIFIED',
      });
      onNotify('Salon tax rule updated.');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save tax rule failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const analytics = data?.analytics;

  return (
    <div className="space-y-4">
      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Scissors className="w-5 h-5 text-[#0F5132]" />
            <h3 className="text-base font-bold text-[#0F172A]">
              Salon &amp; Professional Services ERP
            </h3>
          </div>
          <p className="text-xs text-[#64748B] mt-0.5">
            Bookings, staff calendars, deposits, packages, backbar consumption, commissions, rebooking jobs &amp; profitability
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] hover:bg-[#F5F5F4] inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {analytics && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-3">
            <p className="text-[11px] font-medium text-[#64748B]">Completed Revenue</p>
            <p className="text-base font-bold text-[#0F172A] tabular-nums mt-0.5">
              {fmtKes(analytics.total_revenue_minor)}
            </p>
            <p className="text-[11px] text-[#64748B]">
              {analytics.completed_appointments} completed / {analytics.total_appointments} total
            </p>
          </div>
          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-3">
            <p className="text-[11px] font-medium text-[#64748B]">Net Service Profit</p>
            <p className="text-base font-bold text-[#0F5132] tabular-nums mt-0.5">
              {fmtKes(analytics.total_net_profit_minor)}
            </p>
            <p className="text-[11px] text-[#64748B]">After consumables, commission &amp; chair</p>
          </div>
          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-3">
            <p className="text-[11px] font-medium text-[#64748B]">Stylist Commissions</p>
            <p className="text-base font-bold text-[#0F172A] tabular-nums mt-0.5">
              {fmtKes(analytics.total_commission_minor)}
            </p>
            <p className="text-[11px] text-[#64748B]">
              Consumables: {fmtKes(analytics.total_cogs_minor)}
            </p>
          </div>
          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-3">
            <p className="text-[11px] font-medium text-[#64748B]">No-Show Rate</p>
            <p className="text-base font-bold text-[#0F172A] tabular-nums mt-0.5">
              {fmtPct(analytics.no_show_rate_bps)}
            </p>
            <p className="text-[11px] text-[#64748B]">
              {analytics.no_show_appointments} no-shows tracked
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-2">
        {[
          { id: 'appointments', label: 'Appointments & POS', icon: CalendarClock },
          { id: 'catalogue', label: 'Services & Backbar', icon: Scissors },
          { id: 'staff_stations', label: 'Staff, Chairs & Commissions', icon: Users },
          { id: 'packages_history', label: 'Packages & Client History', icon: Layers },
          { id: 'analytics_rules', label: 'Profitability & Tax Rules', icon: TrendingUp },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as SalonSubTab)}
              className={`px-3 py-1.5 rounded-[6px] text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                active
                  ? 'bg-[#0F5132] border-[#0F5132] text-white'
                  : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#0F172A] hover:bg-[#ECFDF5]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {subTab === 'appointments' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Allow need="sales.create"><form
            onSubmit={handleBookAppointment}
            className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-3"
          >
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-[#0F5132]" /> Book Appointment
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Client Name *"
                value={aptCustName}
                onChange={(e) => setAptCustName(e.target.value)}
                className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                required
              />
              <input
                type="text"
                placeholder="Client Phone (SMS reminder)"
                value={aptCustPhone}
                onChange={(e) => setAptCustPhone(e.target.value)}
                className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <MazeSelect
                value={aptStaffId}
                onChange={(e) => setAptStaffId(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                required
              >
                <option value="">Select Stylist *</option>
                {(data?.staff || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.staff_name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={aptStationId}
                onChange={(e) => setAptStationId(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="">Chair / Station (Optional)</option>
                {(data?.stations || []).map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.station_code} · {st.station_name}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="date"
                value={aptDate}
                onChange={(e) => setAptDate(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="time"
                value={aptStartTime}
                onChange={(e) => setAptStartTime(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <p className="text-[11px] font-semibold text-[#64748B] mb-1">Select Services</p>
              <div className="max-h-36 overflow-y-auto space-y-1 border border-[#E2E8F0] rounded-[6px] p-2">
                {(data?.services || []).map((s) => {
                  const checked = aptServiceIds.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className="flex items-center justify-between text-xs cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setAptServiceIds((prev) =>
                              e.target.checked
                                ? [...prev, s.id]
                                : prev.filter((id) => id !== s.id)
                            );
                          }}
                        />
                        <span>
                          {s.name} ({s.duration_mins}m)
                        </span>
                      </span>
                      <span className="font-mono tabular-nums">{fmtKes(s.price_minor)}</span>
                    </label>
                  );
                })}
                {(data?.services || []).length === 0 && (
                  <p className="text-[11px] text-[#64748B]">Add services in Services &amp; Backbar first.</p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="number"
                min="0"
                placeholder="Deposit KES"
                value={aptDepositKes}
                onChange={(e) => setAptDepositKes(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <MazeSelect
                value={aptDepositMethod}
                onChange={(e) => setAptDepositMethod(e.target.value as SalonDepositMethod)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank/Card</option>
              </MazeSelect>
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="w-full py-2 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0B3D26] disabled:opacity-50"
            >
              Confirm Booking
            </button>
          </form></Allow>

          <div className="lg:col-span-2 bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A]">
              Appointments Queue ({data?.appointments.length || 0})
            </h4>
            <div className="space-y-2 max-h-[540px] overflow-y-auto">
              {(data?.appointments || []).map((a) => {
                const activeCustPkgs = (data?.customer_packages || []).filter(
                  (cp) =>
                    cp.status === 'ACTIVE' &&
                    (!a.customer_phone || cp.customer_phone === a.customer_phone)
                );
                const editable =
                  a.status !== 'COMPLETED' &&
                  a.status !== 'CANCELLED' &&
                  a.status !== 'NO_SHOW';

                return (
                  <div
                    key={a.id}
                    className="border border-[#E2E8F0] rounded-[6px] p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-[#0F172A]">
                          {a.appointment_no} · {a.customer_name}{' '}
                          {a.customer_phone ? `(${a.customer_phone})` : ''}
                        </p>
                        <p className="text-[11px] text-[#64748B]">
                          {a.appointment_date} {a.start_time}-{a.end_time} ({a.duration_mins}m) · Stylist:{' '}
                          {a.staff_name}
                          {a.station_code ? ` · Chair: ${a.station_code}` : ''}
                        </p>
                        <p className="text-[11px] text-[#0F172A] mt-0.5">
                          {(a.services || []).map((s) => s.service_name).join(', ')}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="inline-block px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] text-[#0F5132] text-[10px] font-bold">
                          {a.status}
                        </span>
                        <p className="text-xs font-bold text-[#0F172A] tabular-nums mt-1">
                          Total: {fmtKes(a.total_minor)}
                        </p>
                        <p className="text-[11px] text-[#64748B] tabular-nums">
                          Deposit: {fmtKes(a.deposit_paid_minor)} · Due: {fmtKes(a.balance_due_minor)}
                        </p>
                      </div>
                    </div>

                    {editable && !isReadOnlyRole && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E2E8F0]">
                        <input
                          type="number"
                          min="1"
                          placeholder="Deposit KES"
                          value={depositAmtKes[a.id] || ''}
                          onChange={(e) =>
                            setDepositAmtKes((p) => ({ ...p, [a.id]: e.target.value }))
                          }
                          className="w-24 px-2 py-1 text-[11px] border border-[#E2E8F0] rounded-[4px]"
                        />
                        <Allow need="sales.create"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCollectDeposit(a.id)}
                          className="px-2 py-1 rounded-[4px] border border-[#E2E8F0] text-[11px] font-semibold hover:bg-[#F5F5F4]"
                        >
                          + Deposit
                        </button></Allow>

                        <input
                          type="date"
                          value={reschedDate[a.id] || a.appointment_date}
                          onChange={(e) =>
                            setReschedDate((p) => ({ ...p, [a.id]: e.target.value }))
                          }
                          className="px-1.5 py-1 text-[11px] border border-[#E2E8F0] rounded-[4px]"
                        />
                        <input
                          type="time"
                          value={reschedTime[a.id] || a.start_time}
                          onChange={(e) =>
                            setReschedTime((p) => ({ ...p, [a.id]: e.target.value }))
                          }
                          className="px-1.5 py-1 text-[11px] border border-[#E2E8F0] rounded-[4px]"
                        />
                        <Allow need="sales.create"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReschedule(a.id)}
                          className="px-2 py-1 rounded-[4px] border border-[#E2E8F0] text-[11px] font-semibold hover:bg-[#F5F5F4]"
                        >
                          Reschedule
                        </button></Allow>

                        {activeCustPkgs.length > 0 && (
                          <MazeSelect
                            value={completePkgId[a.id] || ''}
                            onChange={(e) =>
                              setCompletePkgId((p) => ({ ...p, [a.id]: e.target.value }))
                            }
                            className="px-2 py-1 text-[11px] border border-[#E2E8F0] rounded-[4px]"
                          >
                            <option value="">No Package</option>
                            {activeCustPkgs.map((cp) => (
                              <option key={cp.id} value={cp.id}>
                                {cp.package_name} ({cp.remaining_sessions} sess / {fmtKes(cp.balance_minor)})
                              </option>
                            ))}
                          </MazeSelect>
                        )}

                        <MazeSelect
                          value={completeMethod[a.id] || 'mpesa'}
                          onChange={(e) =>
                            setCompleteMethod((p) => ({
                              ...p,
                              [a.id]: e.target.value as SalonPaymentMethod,
                            }))
                          }
                          className="px-2 py-1 text-[11px] border border-[#E2E8F0] rounded-[4px]"
                        >
                          <option value="mpesa">M-Pesa</option>
                          <option value="cash">Cash</option>
                          <option value="bank">Bank/Card</option>
                          <option value="credit">Credit</option>
                        </MazeSelect>

                        <Allow need="sales.create"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCompleteAppointment(a.id)}
                          className="px-2.5 py-1 rounded-[4px] bg-[#0F5132] text-white text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Complete &amp; Post
                        </button></Allow>

                        <Allow need="sales.create"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleNoShow(a.id)}
                          className="px-2 py-1 rounded-[4px] border border-red-200 text-red-700 text-[11px] font-semibold hover:bg-red-50"
                        >
                          No-Show
                        </button></Allow>
                      </div>
                    )}
                  </div>
                );
              })}
              {(data?.appointments || []).length === 0 && (
                <p className="text-xs text-[#64748B]">No appointments booked yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'catalogue' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Allow need="inventory.adjust"><form
            onSubmit={handleSaveService}
            className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-3"
          >
            <h4 className="text-sm font-bold text-[#0F172A]">Add Service &amp; Backbar Products</h4>
            <input
              type="text"
              placeholder="Service Name (e.g. Knotless Braids)"
              value={srvName}
              onChange={(e) => setSrvName(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Category"
                value={srvCategory}
                onChange={(e) => setSrvCategory(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="5"
                placeholder="Duration (mins)"
                value={srvDuration}
                onChange={(e) => setSrvDuration(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="0"
                placeholder="Price (KES)"
                value={srvPriceKes}
                onChange={(e) => setSrvPriceKes(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="0"
                max="100"
                placeholder="Commission %"
                value={srvCommPct}
                onChange={(e) => setSrvCommPct(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="0"
                placeholder="Rebook reminder (days)"
                value={srvRebookDays}
                onChange={(e) => setSrvRebookDays(e.target.value)}
                className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
            </div>

            <div className="border-t border-[#E2E8F0] pt-2 space-y-2">
              <p className="text-[11px] font-semibold text-[#64748B]">
                Product Consumption per Service
              </p>
              {skus.length > 0 && (
                <MazeSelect
                  value={srvConsSkuId}
                  onChange={(e) => setSrvConsSkuId(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                >
                  <option value="">-- Optional: Pick Inventory SKU --</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.sku_code})
                    </option>
                  ))}
                </MazeSelect>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                <input
                  type="text"
                  placeholder="Or item name"
                  value={srvConsName}
                  onChange={(e) => setSrvConsName(e.target.value)}
                  className="sm:col-span-3 px-2 py-1 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Qty"
                  value={srvConsQty}
                  onChange={(e) => setSrvConsQty(e.target.value)}
                  className="px-2 py-1 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
                <input
                  type="text"
                  placeholder="Unit (ml)"
                  value={srvConsUnit}
                  onChange={(e) => setSrvConsUnit(e.target.value)}
                  className="px-2 py-1 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Cost/unit"
                  value={srvConsCostKes}
                  onChange={(e) => setSrvConsCostKes(e.target.value)}
                  className="px-2 py-1 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
              <button
                type="button"
                onClick={handleAddConsumable}
                className="px-2.5 py-1 rounded-[4px] border border-[#E2E8F0] text-[11px] font-semibold hover:bg-[#F5F5F4]"
              >
                + Add Consumable ({srvConsumables.length})
              </button>
            </div>

            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="w-full py-2 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0B3D26] disabled:opacity-50"
            >
              Save Service
            </button>
          </form></Allow>

          <div className="lg:col-span-2 bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2">
            <h4 className="text-sm font-bold text-[#0F172A]">
              Service Catalogue ({data?.services.length || 0})
            </h4>
            <div className="space-y-2 max-h-[480px] overflow-y-auto">
              {(data?.services || []).map((s) => (
                <div
                  key={s.id}
                  className="border border-[#E2E8F0] rounded-[6px] p-3 flex flex-wrap justify-between gap-2"
                >
                  <div>
                    <p className="text-xs font-bold text-[#0F172A]">
                      {s.name} <span className="text-[#64748B]">({s.category})</span>
                    </p>
                    <p className="text-[11px] text-[#64748B] flex items-center gap-2 mt-0.5">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {s.duration_mins} mins
                      </span>
                      <span>· Comm: {fmtPct(s.default_commission_bps)}</span>
                      <span>· Rebook: {s.rebook_interval_days}d</span>
                    </p>
                    {(s.consumables || []).length > 0 && (
                      <p className="text-[11px] text-[#0F5132] mt-1">
                        Backbar:{' '}
                        {(s.consumables || [])
                          .map(
                            (c) =>
                              `${c.material_sku_name} (${(c.qty_per_service_milli / 1000).toFixed(2)} ${c.unit})`
                          )
                          .join(', ')}
                      </p>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-bold text-[#0F172A] tabular-nums">
                      {fmtKes(s.price_minor)}
                    </p>
                    <p className="text-[11px] text-[#64748B] tabular-nums">
                      Est. backbar: {fmtKes(s.std_consumable_cost_minor)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'staff_stations' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Allow need="branches.manage"><form
            onSubmit={handleSaveStaff}
            className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2.5"
          >
            <h4 className="text-sm font-bold text-[#0F172A]">Stylists &amp; Staff</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Stylist Name *"
                value={stfName}
                onChange={(e) => setStfName(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                required
              />
              <input
                type="text"
                placeholder="Role (e.g. Barber)"
                value={stfRole}
                onChange={(e) => setStfRole(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="text"
                placeholder="Phone"
                value={stfPhone}
                onChange={(e) => setStfPhone(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="0"
                placeholder="Base Comm %"
                value={stfCommPct}
                onChange={(e) => setStfCommPct(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="0"
                placeholder="Hourly Labour Cost (KES)"
                value={stfHourlyKes}
                onChange={(e) => setStfHourlyKes(e.target.value)}
                className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
            >
              Add Stylist
            </button>
            <div className="pt-2 space-y-1">
              {(data?.staff || []).map((st) => (
                <div key={st.id} className="text-xs flex justify-between border-t border-[#E2E8F0] pt-1">
                  <span>
                    {st.staff_name} ({st.role_title})
                  </span>
                  <span className="text-[#64748B] tabular-nums">
                    Comm {fmtPct(st.base_commission_bps)} · {fmtKes(st.hourly_cost_minor)}/hr
                  </span>
                </div>
              ))}
            </div>
          </form></Allow>

          <Allow need="branches.manage"><form
            onSubmit={handleSaveStation}
            className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2.5"
          >
            <h4 className="text-sm font-bold text-[#0F172A]">Chairs &amp; Treatment Stations</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Station Code (e.g. CHAIR-1)"
                value={stnCode}
                onChange={(e) => setStnCode(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                required
              />
              <input
                type="text"
                placeholder="Station Name"
                value={stnName}
                onChange={(e) => setStnName(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                required
              />
              <MazeSelect
                value={stnType}
                onChange={(e) => setStnType(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="CHAIR">Styling Chair</option>
                <option value="BARBER">Barber Chair</option>
                <option value="WASH">Wash Basin</option>
                <option value="NAIL_DESK">Nail Desk</option>
                <option value="SPA_ROOM">Spa / Treatment Room</option>
              </MazeSelect>
              <input
                type="number"
                min="0"
                placeholder="Hourly Overhead KES"
                value={stnOverheadKes}
                onChange={(e) => setStnOverheadKes(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
            >
              Add Chair / Station
            </button>
            <div className="pt-2 space-y-1">
              {(data?.stations || []).map((st) => (
                <div key={st.id} className="text-xs flex justify-between border-t border-[#E2E8F0] pt-1">
                  <span>
                    {st.station_code} · {st.station_name} ({st.station_type})
                  </span>
                  <span className="text-[#64748B] tabular-nums">
                    Overhead {fmtKes(st.hourly_overhead_minor)}/hr
                  </span>
                </div>
              ))}
            </div>
          </form></Allow>

          <Allow need="sales.create"><form
            onSubmit={handleSaveSchedule}
            className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2.5"
          >
            <h4 className="text-sm font-bold text-[#0F172A]">Staff Calendar &amp; Shift Roster</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={schStaffId}
                onChange={(e) => setSchStaffId(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                required
              >
                <option value="">Select Stylist *</option>
                {(data?.staff || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.staff_name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={schStationId}
                onChange={(e) => setSchStationId(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="">Any Chair</option>
                {(data?.stations || []).map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.station_code}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="date"
                value={schDate}
                onChange={(e) => setSchDate(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <MazeSelect
                value={schStatus}
                onChange={(e) => setSchStatus(e.target.value as SalonScheduleStatus)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="AVAILABLE">Available</option>
                <option value="ON_LEAVE">On Leave</option>
                <option value="BLOCKED">Blocked</option>
              </MazeSelect>
              <input
                type="time"
                value={schStart}
                onChange={(e) => setSchStart(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="time"
                value={schEnd}
                onChange={(e) => setSchEnd(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
            >
              Save Roster Slot
            </button>
            <div className="pt-2 space-y-1 max-h-36 overflow-y-auto">
              {(data?.schedules || []).map((sch) => (
                <div key={sch.id} className="text-xs flex justify-between border-t border-[#E2E8F0] pt-1">
                  <span>
                    {sch.schedule_date} · {sch.staff_name} ({sch.start_time}-{sch.end_time})
                  </span>
                  <span className="text-[#0F5132] font-semibold">{sch.status}</span>
                </div>
              ))}
            </div>
          </form></Allow>

          <Allow need="branches.manage"><form
            onSubmit={handleSaveCommissionRule}
            className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2.5"
          >
            <h4 className="text-sm font-bold text-[#0F172A]">
              Commission Structure (Per Staff &amp; Service)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={cmrStaffId}
                onChange={(e) => setCmrStaffId(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="*">All Stylists (*)</option>
                {(data?.staff || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.staff_name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={cmrServiceId}
                onChange={(e) => setCmrServiceId(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="*">All Services (*)</option>
                {(data?.services || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={cmrType}
                onChange={(e) => setCmrType(e.target.value as SalonCommissionType)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="PERCENT_BPS">Percentage (%)</option>
                <option value="FLAT_MINOR">Flat KES</option>
              </MazeSelect>
              {cmrType === 'PERCENT_BPS' ? (
                <input
                  type="number"
                  min="0"
                  max="100"
                  placeholder="Rate %"
                  value={cmrRatePct}
                  onChange={(e) => setCmrRatePct(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
              ) : (
                <input
                  type="number"
                  min="0"
                  placeholder="Flat KES"
                  value={cmrFlatKes}
                  onChange={(e) => setCmrFlatKes(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
              )}
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
            >
              Save Commission Rule
            </button>
            <div className="pt-2 space-y-1 max-h-36 overflow-y-auto">
              {(data?.commission_rules || []).map((cr) => (
                <div key={cr.id} className="text-xs flex justify-between border-t border-[#E2E8F0] pt-1">
                  <span>
                    Staff: {cr.staff_id === '*' ? 'All' : cr.staff_id} · Service:{' '}
                    {cr.service_id === '*' ? 'All' : cr.service_id}
                  </span>
                  <span className="font-mono tabular-nums">
                    {cr.commission_type === 'FLAT_MINOR'
                      ? fmtKes(cr.flat_minor)
                      : fmtPct(cr.rate_bps)}
                  </span>
                </div>
              ))}
            </div>
          </form></Allow>
        </div>
      )}

      {subTab === 'packages_history' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Allow need="inventory.adjust"><form
            onSubmit={handleSavePackage}
            className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2.5"
          >
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-[#0F5132]" /> Create Package / Membership
            </h4>
            <input
              type="text"
              placeholder="Package Name (e.g. 5x Silk Press)"
              value={pkgName}
              onChange={(e) => setPkgName(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={pkgType}
                onChange={(e) => setPkgType(e.target.value as SalonPackageType)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="SESSION_PACK">Session Pack</option>
                <option value="MEMBERSHIP">Wallet Membership</option>
              </MazeSelect>
              <MazeSelect
                value={pkgServiceId}
                onChange={(e) => setPkgServiceId(e.target.value)}
                className="px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              >
                <option value="">Any Service</option>
                {(data?.services || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="number"
                min="0"
                placeholder="Sessions"
                value={pkgSessions}
                onChange={(e) => setPkgSessions(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="1"
                placeholder="Valid Days"
                value={pkgValidDays}
                onChange={(e) => setPkgValidDays(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="0"
                placeholder="Sale Price KES"
                value={pkgPriceKes}
                onChange={(e) => setPkgPriceKes(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <input
                type="number"
                min="0"
                placeholder="Credit Value KES"
                value={pkgCreditKes}
                onChange={(e) => setPkgCreditKes(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="w-full py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
            >
              Save Package
            </button>
          </form></Allow>

          <Allow need="sales.create"><form
            onSubmit={handleSellPackage}
            className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2.5"
          >
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-[#0F5132]" /> Issue Package to Client
            </h4>
            <MazeSelect
              value={sellPkgId}
              onChange={(e) => setSellPkgId(e.target.value)}
              className="w-full px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              required
            >
              <option value="">Select Package *</option>
              {(data?.packages || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {fmtKes(p.price_minor)}
                </option>
              ))}
            </MazeSelect>
            <input
              type="text"
              placeholder="Client Name *"
              value={sellCustName}
              onChange={(e) => setSellCustName(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              required
            />
            <input
              type="text"
              placeholder="Client Phone *"
              value={sellCustPhone}
              onChange={(e) => setSellCustPhone(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              required
            />
            <MazeSelect
              value={sellPayMethod}
              onChange={(e) => setSellPayMethod(e.target.value as SalonPaymentMethod)}
              className="w-full px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
            >
              <option value="mpesa">M-Pesa</option>
              <option value="cash">Cash</option>
              <option value="bank">Bank/Card</option>
            </MazeSelect>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="w-full py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
            >
              Sell Package (Post 2300)
            </button>
            <div className="pt-2 space-y-1 max-h-40 overflow-y-auto">
              {(data?.customer_packages || []).map((cp) => (
                <div key={cp.id} className="text-xs border-t border-[#E2E8F0] pt-1 flex justify-between">
                  <span>
                    {cp.customer_name} · {cp.package_name}
                  </span>
                  <span className="font-mono tabular-nums">
                    {cp.remaining_sessions} sess · {fmtKes(cp.balance_minor)}
                  </span>
                </div>
              ))}
            </div>
          </form></Allow>

          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2.5">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <History className="w-4 h-4 text-[#0F5132]" /> Customer Service History
            </h4>
            <form onSubmit={handleLookupHistory} className="flex gap-1.5">
              <input
                type="text"
                placeholder="Search phone (e.g. 0712...)"
                value={histPhone}
                onChange={(e) => setHistPhone(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 rounded-[6px] bg-[#0F172A] text-white text-xs font-semibold"
              >
                Lookup
              </button>
            </form>
            {histResult && (
              <div className="space-y-2 text-xs">
                <div className="bg-[#F5F5F4] rounded-[6px] p-2 flex justify-between">
                  <span>Visits: {histResult.visit_count} · No-Shows: {histResult.no_show_count}</span>
                  <span className="font-bold tabular-nums">
                    {fmtKes(histResult.lifetime_spend_minor)}
                  </span>
                </div>
                <div className="space-y-1 max-h-52 overflow-y-auto">
                  {histResult.appointments.map((a) => (
                    <div key={a.id} className="border border-[#E2E8F0] rounded-[4px] p-2 flex justify-between">
                      <span>
                        {a.appointment_date} · {a.staff_name} ({a.status})
                      </span>
                      <span className="font-mono tabular-nums">{fmtKes(a.total_minor)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'analytics_rules' && (
        <div className="space-y-4">
          {analytics && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2">
                <h4 className="text-sm font-bold text-[#0F172A]">Chair / Station Utilisation</h4>
                <div className="space-y-1.5">
                  {analytics.station_utilization.map((u) => (
                    <div key={u.station_id} className="text-xs border-t border-[#E2E8F0] pt-1.5 flex justify-between">
                      <span>
                        {u.station_code} · {u.station_name} ({u.booked_mins}/{u.available_mins}m)
                      </span>
                      <span className="font-mono tabular-nums">
                        {fmtPct(u.utilization_bps)} · {fmtKes(u.revenue_per_hour_minor)}/hr
                      </span>
                    </div>
                  ))}
                  {analytics.station_utilization.length === 0 && (
                    <p className="text-xs text-[#64748B]">Add chairs/stations to track utilization.</p>
                  )}
                </div>
              </div>

              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2">
                <h4 className="text-sm font-bold text-[#0F172A]">Profitability by Stylist</h4>
                <div className="space-y-1.5">
                  {analytics.by_stylist.map((r) => (
                    <div key={r.key} className="text-xs border-t border-[#E2E8F0] pt-1.5 flex justify-between">
                      <span>
                        {r.label} ({r.appointments_count} appts, {r.total_mins}m)
                      </span>
                      <span className="font-mono tabular-nums">
                        Rev {fmtKes(r.revenue_minor)} · Profit {fmtKes(r.net_profit_minor)} ({fmtPct(r.margin_bps)})
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2">
                <h4 className="text-sm font-bold text-[#0F172A]">Profitability by Service</h4>
                <div className="space-y-1.5">
                  {analytics.by_service.map((r) => (
                    <div key={r.key} className="text-xs border-t border-[#E2E8F0] pt-1.5 flex justify-between">
                      <span>
                        {r.label} ({r.appointments_count}x)
                      </span>
                      <span className="font-mono tabular-nums">
                        Rev {fmtKes(r.revenue_minor)} · Profit {fmtKes(r.net_profit_minor)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2">
                <h4 className="text-sm font-bold text-[#0F172A]">
                  Profitability by Appointment Length &amp; Chair
                </h4>
                <div className="space-y-1.5">
                  {analytics.by_appointment_length.map((r) => (
                    <div key={r.key} className="text-xs border-t border-[#E2E8F0] pt-1.5 flex justify-between">
                      <span>
                        {r.label} ({r.appointments_count}x)
                      </span>
                      <span className="font-mono tabular-nums">
                        {fmtKes(r.revenue_per_minute_minor)}/min · Profit {fmtKes(r.net_profit_minor)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Allow need="branches.manage"><form
              onSubmit={handleSaveTaxRule}
              className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2.5"
            >
              <h4 className="text-sm font-bold text-[#0F172A]">
                Effective-Dated Salon Tax Rules
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={taxCode}
                  onChange={(e) => setTaxCode(e.target.value)}
                  placeholder="Tax Code"
                  className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
                <input
                  type="text"
                  value={taxLabel}
                  onChange={(e) => setTaxLabel(e.target.value)}
                  placeholder="Label"
                  className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={taxRatePct}
                  onChange={(e) => setTaxRatePct(e.target.value)}
                  placeholder="Rate %"
                  className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
                <input
                  type="date"
                  value={taxEffFrom}
                  onChange={(e) => setTaxEffFrom(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={taxInclusive}
                  onChange={(e) => setTaxInclusive(e.target.checked)}
                />
                Tax Inclusive Pricing
              </label>
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
              >
                Verify &amp; Save Tax Rule
              </button>
            </form></Allow>

            <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 space-y-2">
              <h4 className="text-sm font-bold text-[#0F172A]">
                Active Rules &amp; Verification Status
              </h4>
              <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                {(data?.tax_rules || []).map((tr) => (
                  <div
                    key={tr.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-t border-[#E2E8F0] pt-1.5"
                  >
                    <span className="min-w-0 flex-1 break-words">
                      {tr.tax_code} ({tr.effective_from})
                    </span>
                    <span className="font-mono tabular-nums shrink-0 whitespace-nowrap text-slate-700">
                      {fmtPct(tr.rate_bps)} · {tr.verification_status}
                    </span>
                  </div>
                ))}
                {(data?.policies || []).map((pr) => (
                  <div
                    key={pr.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-t border-[#E2E8F0] pt-1.5"
                  >
                    <span className="min-w-0 flex-1 break-all font-mono">{pr.rule_key}</span>
                    <span className="font-mono tabular-nums shrink-0 whitespace-nowrap text-slate-700">
                      {pr.value_text || pr.value_int} ({pr.unit}) · {pr.verification_status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
