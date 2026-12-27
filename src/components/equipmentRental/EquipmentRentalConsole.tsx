import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  ClipboardCheck,
  Download,
  Gauge,
  Hammer,
  Landmark,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sliders,
  Wrench,
  X,
} from 'lucide-react';
import {
  equipmentRentalApi,
  type EquipmentRentalBootstrapResponse,
  type EquipmentRentalConsumableSku,
} from '../../lib/equipmentRentalApi.ts';
import {
  computeDueReturnIso,
  computeEquipmentRentalReports,
  computeLateReturnFeeMinor,
  findAvailabilityConflicts,
  kesToMinorInt,
  minorToKesDisplay,
  resolveEffectiveRentalPolicy,
  unitRateForEquipment,
} from '../../shared/equipmentRental/engine.ts';
import type {
  RentalConditionGrade,
  RentalContractRecord,
  RentalEquipmentRecord,
  RentalEquipmentStatus,
  RentalInspectionChecklist,
  RentalMaintenanceLogRecord,
  RentalMaintenanceStatus,
  RentalMaintenanceType,
  RentalMeterUnit,
  RentalPaymentMethod,
  RentalPolicyRuleKey,
  RentalRateUnit,
} from '../../shared/equipmentRental/types.ts';
import type { VendorSku } from '../../shared/types.ts';

export type EquipmentRentalSubTab =
  | 'register'
  | 'calendar'
  | 'contracts'
  | 'maintenance'
  | 'reports';

interface EquipmentRentalConsoleProps {
  sessionToken: string;
  businessUid: string;
  shopName?: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  initialSubTab?: EquipmentRentalSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
  onOpenFixedAssets?: () => void;
}

const EQUIPMENT_CATEGORIES = [
  'Power Tools',
  'Generators & Power',
  'Compressors & Welding',
  'Concrete & Compaction',
  'Lifting & Hoisting',
  'Surveying & Calibration',
  'Scaffolding & Ladders',
  'Safety & PPE',
] as const;

const EQUIPMENT_STATUS_STYLE: Record<RentalEquipmentStatus, string> = {
  AVAILABLE: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  RESERVED: 'bg-sky-50 text-sky-800 border-sky-200',
  RENTED_OUT: 'bg-orange-50 text-[#9A3412] border-orange-300',
  MAINTENANCE: 'bg-rose-50 text-rose-800 border-rose-200',
  RETIRED: 'bg-stone-100 text-stone-600 border-stone-300',
};

const POLICY_LABELS: Record<
  RentalPolicyRuleKey,
  { label: string; kind: 'text' | 'int'; unit: string }
> = {
  DEFAULT_RENTAL_TAX_TY_CD: { label: 'Default Hire VAT Tax Code', kind: 'text', unit: 'KRA Code' },
  DEFAULT_DAMAGE_TAX_TY_CD: { label: 'Damage & Late Fee VAT Code', kind: 'text', unit: 'KRA Code' },
  DEFAULT_DEPOSIT_PCT_BPS: { label: 'Fallback Deposit Ratio', kind: 'int', unit: 'bps (5000 = 50%)' },
  LATE_FEE_PCT_PER_DAY_BPS: { label: 'Daily Late Fee % of Daily Rate', kind: 'int', unit: 'bps (10000 = 100%)' },
  MAINTENANCE_ALERT_LEAD_HOURS: { label: 'Preventive Service Lead Alert', kind: 'int', unit: 'meter units' },
  DEPOSIT_LIABILITY_ACCOUNT_CODE: { label: 'Deposit Liability GL Account', kind: 'text', unit: 'COA Code' },
};

function fmtKes(minor: number): string {
  return `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function toLocalDatetimeInput(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function addDaysIso(dateStr: string, deltaDays: number): string {
  const ms = Date.parse(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return new Date().toISOString().slice(0, 10);
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

export const EquipmentRentalConsole: React.FC<EquipmentRentalConsoleProps> = ({
  sessionToken,
  shopName,
  skus = [],
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
  onOpenFixedAssets,
}) => {
  const [subTab, setSubTab] = useState<EquipmentRentalSubTab>(initialSubTab || 'register');
  const [data, setData] = useState<EquipmentRentalBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab, requestedNonce]);

  const loadData = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await equipmentRentalApi.bootstrap(sessionToken);
      setData(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load equipment rental workspace.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Report Window State (default last 30 days through today)
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [windowStart, setWindowStart] = useState<string>(() => addDaysIso(new Date().toISOString().slice(0, 10), -29));
  const [windowEnd, setWindowEnd] = useState<string>(() => new Date().toISOString().slice(0, 10));

  const leadHours = useMemo(() => {
    if (!data) return 25;
    const rule = resolveEffectiveRentalPolicy(data.policies, {
      branch_id: 'main',
      rule_key: 'MAINTENANCE_ALERT_LEAD_HOURS',
      as_of_date: todayStr,
    });
    return rule?.value_int ?? 25;
  }, [data, todayStr]);

  const lateFeeBps = useMemo(() => {
    if (!data) return 10_000;
    const rule = resolveEffectiveRentalPolicy(data.policies, {
      branch_id: 'main',
      rule_key: 'LATE_FEE_PCT_PER_DAY_BPS',
      as_of_date: todayStr,
    });
    return rule?.value_int ?? 10_000;
  }, [data, todayStr]);

  const reports = useMemo(() => {
    return computeEquipmentRentalReports({
      equipment: data?.equipment || [],
      contracts: data?.contracts || [],
      consumables: data?.consumables || [],
      maintenance_logs: data?.maintenance_logs || [],
      fixed_assets: data?.fixed_assets || [],
      lead_hours: leadHours,
      window_start_date: windowStart,
      window_end_date: windowEnd,
    });
  }, [data, leadHours, windowEnd, windowStart]);

  const equipmentById = useMemo(
    () => new Map((data?.equipment || []).map((e) => [e.id, e])),
    [data?.equipment]
  );
  const fixedAssetById = useMemo(
    () => new Map((data?.fixed_assets || []).map((f) => [f.id, f])),
    [data?.fixed_assets]
  );
  const alertByEqId = useMemo(
    () => new Map(reports.maintenance_alerts.map((a) => [a.equipment_id, a])),
    [reports.maintenance_alerts]
  );

  // Merge catalog skus fallback if worker didn't return any
  const consumableSkuOptions: EquipmentRentalConsumableSku[] = useMemo(() => {
    if (data?.consumable_skus && data.consumable_skus.length > 0) return data.consumable_skus;
    return skus.map((s) => ({
      id: s.id,
      sku_code: s.sku_code,
      name: s.name,
      category: s.category,
      unit: s.unit,
      cost_price_minor: Math.round((s.cost_price || 0) * 100),
      sell_price_minor: Math.round((s.sell_price || 0) * 100),
      tax_ty_cd: s.tax_ty_cd || 'B',
      stock_qty: s.units_remaining || 0,
    }));
  }, [data?.consumable_skus, skus]);

  // ---------------------------------------------------------------------------
  // Tab 1: Equipment Register Form State
  // ---------------------------------------------------------------------------
  const [eqSearch, setEqSearch] = useState('');
  const [eqStatusFilter, setEqStatusFilter] = useState<string>('ALL');
  const [editingEqId, setEditingEqId] = useState<string>('');
  const [eqName, setEqName] = useState('');
  const [eqSerial, setEqSerial] = useState('');
  const [eqCode, setEqCode] = useState('');
  const [eqCategory, setEqCategory] = useState<string>('Power Tools');
  const [eqBrand, setEqBrand] = useState('');
  const [eqHourlyKes, setEqHourlyKes] = useState('350');
  const [eqDailyKes, setEqDailyKes] = useState('1800');
  const [eqWeeklyKes, setEqWeeklyKes] = useState('9500');
  const [eqDepositKes, setEqDepositKes] = useState('5000');
  const [eqTaxTy, setEqTaxTy] = useState('B');
  const [eqMeterUnit, setEqMeterUnit] = useState<RentalMeterUnit>('HOURS');
  const [eqMeterReading, setEqMeterReading] = useState('0');
  const [eqMaintIntervalMeter, setEqMaintIntervalMeter] = useState('100');
  const [eqMaintIntervalDays, setEqMaintIntervalDays] = useState('90');
  const [eqPurchaseCostKes, setEqPurchaseCostKes] = useState('45000');
  const [eqCreateFa, setEqCreateFa] = useState(true);
  const [eqLifeMonths, setEqLifeMonths] = useState('48');
  const [eqDepMethod, setEqDepMethod] = useState<'STRAIGHT_LINE' | 'REDUCING_BALANCE' | 'UNITS_OF_PRODUCTION'>('STRAIGHT_LINE');
  const [eqFundingAcct, setEqFundingAcct] = useState('1030');
  const [eqCondition, setEqCondition] = useState<RentalConditionGrade>('EXCELLENT');

  // Quick Fixed Asset Link Modal
  const [linkFaEquip, setLinkFaEquip] = useState<RentalEquipmentRecord | null>(null);
  const [linkExistingFaId, setLinkExistingFaId] = useState('');
  const [linkCostKes, setLinkCostKes] = useState('');
  const [linkLifeMonths, setLinkLifeMonths] = useState('48');

  const resetEquipmentForm = () => {
    setEditingEqId('');
    setEqName('');
    setEqSerial('');
    setEqCode('');
    setEqBrand('');
    setEqHourlyKes('350');
    setEqDailyKes('1800');
    setEqWeeklyKes('9500');
    setEqDepositKes('5000');
    setEqMeterReading('0');
    setEqPurchaseCostKes('45000');
    setEqCreateFa(true);
    setEqCondition('EXCELLENT');
  };

  const handleEditEquipment = (eq: RentalEquipmentRecord) => {
    setEditingEqId(eq.id);
    setEqName(eq.name);
    setEqSerial(eq.serial_no);
    setEqCode(eq.equipment_code);
    setEqCategory(eq.category);
    setEqBrand(eq.brand_model || '');
    setEqHourlyKes(String(minorToKesDisplay(eq.hourly_rate_minor)));
    setEqDailyKes(String(minorToKesDisplay(eq.daily_rate_minor)));
    setEqWeeklyKes(String(minorToKesDisplay(eq.weekly_rate_minor)));
    setEqDepositKes(String(minorToKesDisplay(eq.deposit_minor)));
    setEqTaxTy(eq.tax_ty_cd || 'B');
    setEqMeterUnit(eq.meter_unit);
    setEqMeterReading(String(eq.current_meter_reading));
    setEqMaintIntervalMeter(String(eq.maintenance_interval_meter));
    setEqMaintIntervalDays(String(eq.maintenance_interval_days));
    setEqPurchaseCostKes(String(minorToKesDisplay(eq.purchase_cost_minor)));
    setEqCreateFa(false);
    setEqCondition(eq.condition_grade);
    setSubTab('register');
  };

  const handleSaveEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eqName.trim() || !eqSerial.trim()) {
      onNotify('Equipment name and serial number are required.', 'err');
      return;
    }
    setBusy(true);
    try {
      await equipmentRentalApi.saveEquipment(sessionToken, {
        id: editingEqId || undefined,
        equipment_code: eqCode.trim() || undefined,
        name: eqName.trim(),
        serial_no: eqSerial.trim(),
        category: eqCategory,
        brand_model: eqBrand.trim() || null,
        hourly_rate_minor: kesToMinorInt(Number(eqHourlyKes || 0)),
        daily_rate_minor: kesToMinorInt(Number(eqDailyKes || 0)),
        weekly_rate_minor: kesToMinorInt(Number(eqWeeklyKes || 0)),
        deposit_minor: kesToMinorInt(Number(eqDepositKes || 0)),
        tax_ty_cd: eqTaxTy,
        meter_unit: eqMeterUnit,
        current_meter_reading: Number(eqMeterReading || 0),
        maintenance_interval_meter: Number(eqMaintIntervalMeter || 100),
        maintenance_interval_days: Math.max(0, Math.trunc(Number(eqMaintIntervalDays || 90))),
        purchase_cost_minor: kesToMinorInt(Number(eqPurchaseCostKes || 0)),
        condition_grade: eqCondition,
        create_fixed_asset: !editingEqId && eqCreateFa && Number(eqPurchaseCostKes || 0) > 0,
        useful_life_months: Math.max(1, Math.trunc(Number(eqLifeMonths || 48))),
        depreciation_method: eqDepMethod,
        funding_account_code: eqFundingAcct,
      });
      onNotify(
        editingEqId
          ? `Updated ${eqName} (${eqSerial}).`
          : `Registered ${eqName} (${eqSerial})${eqCreateFa ? ' & linked to Fixed Assets' : ''}.`,
        'ok'
      );
      resetEquipmentForm();
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save equipment.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleLinkFixedAssetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkFaEquip) return;
    setBusy(true);
    try {
      await equipmentRentalApi.linkFixedAsset(sessionToken, linkFaEquip.id, {
        fixed_asset_id: linkExistingFaId || undefined,
        cost_minor: linkExistingFaId ? undefined : kesToMinorInt(Number(linkCostKes || 0)),
        useful_life_months: Math.max(1, Math.trunc(Number(linkLifeMonths || 48))),
      });
      onNotify(`Linked ${linkFaEquip.name} to Fixed Asset register.`, 'ok');
      setLinkFaEquip(null);
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to link Fixed Asset.', 'err');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Tab 2: Availability Calendar State (14-Day Grid)
  // ---------------------------------------------------------------------------
  const [calStartDate, setCalStartDate] = useState<string>(() => todayStr);
  const [calCategory, setCalCategory] = useState<string>('ALL');
  const [calInspectInfo, setCalInspectInfo] = useState<{
    equipmentName: string;
    date: string;
    detail: string;
  } | null>(null);

  const calendarDays = useMemo(
    () => Array.from({ length: 14 }, (_, idx) => addDaysIso(calStartDate, idx)),
    [calStartDate]
  );

  // ---------------------------------------------------------------------------
  // Tab 3: Rental Contracts, Consumables & Return Inspection State
  // ---------------------------------------------------------------------------
  const [cntEqId, setCntEqId] = useState<string>('');
  const [cntMode, setCntMode] = useState<'ACTIVE_OUT' | 'RESERVED'>('ACTIVE_OUT');
  const [cntRateUnit, setCntRateUnit] = useState<RentalRateUnit>('DAY');
  const [cntRateQty, setCntRateQty] = useState('2');
  const [cntStartAt, setCntStartAt] = useState<string>(() => toLocalDatetimeInput());
  const [cntCustName, setCntCustName] = useState('');
  const [cntCustPhone, setCntCustPhone] = useState('');
  const [cntCustIdNo, setCntCustIdNo] = useState('');
  const [cntSiteLoc, setCntSiteLoc] = useState('');
  const [cntDepositKes, setCntDepositKes] = useState('');
  const [cntDepositMethod, setCntDepositMethod] = useState<RentalPaymentMethod>('mpesa');
  const [cntPayRef, setCntPayRef] = useState('');
  const [cntCheckoutMeter, setCntCheckoutMeter] = useState('');
  const [cntStatusFilter, setCntStatusFilter] = useState<string>('ACTIVE');

  // Consumables staged on new contract
  const [stagedConsumables, setStagedConsumables] = useState<
    Array<{ sku_id: string | null; item_name: string; unit: string; qty: number; unit_price_minor: number; unit_cost_minor: number; tax_ty_cd: string }>
  >([]);
  const [conPickSkuId, setConPickSkuId] = useState('');
  const [conCustomName, setConCustomName] = useState('');
  const [conQty, setConQty] = useState('1');
  const [conPriceKes, setConPriceKes] = useState('');

  // Auto-select first available equipment when data loads
  useEffect(() => {
    if (!cntEqId && data?.equipment?.length) {
      const avail = data.equipment.find((e) => e.status === 'AVAILABLE') || data.equipment[0];
      if (avail) {
        setCntEqId(avail.id);
        setCntDepositKes(String(minorToKesDisplay(avail.deposit_minor)));
        setCntCheckoutMeter(String(avail.current_meter_reading));
      }
    }
  }, [cntEqId, data?.equipment]);

  const selectedContractEquipment = equipmentById.get(cntEqId) || null;

  const contractStartIso = useMemo(() => {
    const parsed = new Date(cntStartAt);
    return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
  }, [cntStartAt]);

  const contractDueIso = useMemo(() => {
    try {
      return computeDueReturnIso(contractStartIso, cntRateUnit, Math.max(1, Number(cntRateQty || 1)));
    } catch {
      return contractStartIso;
    }
  }, [cntRateQty, cntRateUnit, contractStartIso]);

  const liveContractConflicts = useMemo(() => {
    if (!selectedContractEquipment || !data) return [];
    try {
      return findAvailabilityConflicts({
        equipment: selectedContractEquipment,
        contracts: data.contracts,
        maintenance_logs: data.maintenance_logs,
        start_at: contractStartIso,
        end_at: contractDueIso,
      });
    } catch {
      return [];
    }
  }, [contractDueIso, contractStartIso, data, selectedContractEquipment]);

  const estimatedUnitRateMinor = selectedContractEquipment
    ? unitRateForEquipment(selectedContractEquipment, cntRateUnit)
    : 0;
  const estimatedHireTotalMinor =
    estimatedUnitRateMinor * Math.max(1, Math.trunc(Number(cntRateQty || 1)));
  const estimatedConsumablesTotalMinor = stagedConsumables.reduce(
    (s, c) => s + Math.round(c.qty * c.unit_price_minor),
    0
  );

  const handleSelectEquipmentForContract = (eqId: string) => {
    setCntEqId(eqId);
    const eq = equipmentById.get(eqId);
    if (eq) {
      setCntDepositKes(String(minorToKesDisplay(eq.deposit_minor)));
      setCntCheckoutMeter(String(eq.current_meter_reading));
    }
  };

  const handleAddStagedConsumable = () => {
    const qty = Math.max(0.1, Number(conQty || 1));
    if (conPickSkuId) {
      const sku = consumableSkuOptions.find((s) => s.id === conPickSkuId);
      if (!sku) return;
      const priceMinor =
        conPriceKes.trim() !== '' ? kesToMinorInt(Number(conPriceKes)) : sku.sell_price_minor;
      setStagedConsumables((prev) => [
        ...prev,
        {
          sku_id: sku.id,
          item_name: sku.name,
          unit: sku.unit || 'unit(s)',
          qty,
          unit_price_minor: priceMinor,
          unit_cost_minor: sku.cost_price_minor,
          tax_ty_cd: sku.tax_ty_cd || 'B',
        },
      ]);
      setConPickSkuId('');
      setConPriceKes('');
      setConQty('1');
      return;
    }
    if (!conCustomName.trim()) {
      onNotify('Select a stock SKU or enter a consumable name.', 'err');
      return;
    }
    setStagedConsumables((prev) => [
      ...prev,
      {
        sku_id: null,
        item_name: conCustomName.trim(),
        unit: 'unit(s)',
        qty,
        unit_price_minor: kesToMinorInt(Number(conPriceKes || 0)),
        unit_cost_minor: 0,
        tax_ty_cd: selectedContractEquipment?.tax_ty_cd || 'B',
      },
    ]);
    setConCustomName('');
    setConPriceKes('');
    setConQty('1');
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cntEqId || !cntCustName.trim()) {
      onNotify('Select equipment and enter customer name.', 'err');
      return;
    }
    if (liveContractConflicts.length > 0) {
      onNotify(`Booking conflict: ${liveContractConflicts[0].label}`, 'err');
      return;
    }
    setBusy(true);
    try {
      const depMinor = kesToMinorInt(Number(cntDepositKes || 0));
      const res = await equipmentRentalApi.createContract(sessionToken, {
        equipment_id: cntEqId,
        customer_name: cntCustName.trim(),
        customer_phone: cntCustPhone.trim() || undefined,
        customer_id_no: cntCustIdNo.trim() || undefined,
        site_location: cntSiteLoc.trim() || undefined,
        rate_unit: cntRateUnit,
        rate_qty: Math.max(1, Math.trunc(Number(cntRateQty || 1))),
        unit_rate_minor: estimatedUnitRateMinor,
        start_at: contractStartIso,
        due_return_at: contractDueIso,
        deposit_required_minor: depMinor,
        deposit_held_minor: depMinor,
        deposit_method: cntDepositMethod,
        payment_reference: cntPayRef.trim() || undefined,
        status: cntMode,
        checkout_meter_reading: Number(cntCheckoutMeter || 0),
        consumables: stagedConsumables,
      });
      onNotify(
        `Contract ${res.contract.contract_no} (${res.contract.status}) saved. Deposit held: ${fmtKes(res.contract.deposit_held_minor)}.`,
        'ok'
      );
      setCntCustName('');
      setCntCustPhone('');
      setCntCustIdNo('');
      setCntSiteLoc('');
      setCntPayRef('');
      setStagedConsumables([]);
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create rental contract.', 'err');
    } finally {
      setBusy(false);
    }
  };

  // Return Inspection Drawer State
  const [returnTarget, setReturnTarget] = useState<RentalContractRecord | null>(null);
  const [retActualAt, setRetActualAt] = useState(() => toLocalDatetimeInput());
  const [retInspector, setRetInspector] = useState('Workshop Lead');
  const [retMeter, setRetMeter] = useState('');
  const [retCondition, setRetCondition] = useState<RentalConditionGrade>('GOOD');
  const [retDamageKes, setRetDamageKes] = useState('0');
  const [retCleaningKes, setRetCleaningKes] = useState('0');
  const [retLateKes, setRetLateKes] = useState('0');
  const [retDamageNotes, setRetDamageNotes] = useState('');
  const [retReqMaint, setRetReqMaint] = useState(false);
  const [retSettleMethod, setRetSettleMethod] = useState<RentalPaymentMethod>('mpesa');
  const [retChecklist, setRetChecklist] = useState<RentalInspectionChecklist>({
    power_test_ok: true,
    safety_guards_ok: true,
    cables_hoses_ok: true,
    accessories_complete: true,
    clean_condition: true,
  });

  // Add Consumable to Existing Contract State
  const [addConTarget, setAddConTarget] = useState<RentalContractRecord | null>(null);
  const [addConSkuId, setAddConSkuId] = useState('');
  const [addConName, setAddConName] = useState('');
  const [addConQty, setAddConQty] = useState('1');
  const [addConPriceKes, setAddConPriceKes] = useState('');

  const openReturnModal = (c: RentalContractRecord) => {
    const eq = equipmentById.get(c.equipment_id);
    const nowInput = toLocalDatetimeInput();
    const nowIso = new Date().toISOString();
    const lateCalc = computeLateReturnFeeMinor({
      due_return_at: c.due_return_at,
      actual_return_at: nowIso,
      daily_rate_minor: eq?.daily_rate_minor ?? c.unit_rate_minor,
      late_fee_pct_per_day_bps: lateFeeBps,
    });
    setReturnTarget(c);
    setRetActualAt(nowInput);
    setRetMeter(String(eq?.current_meter_reading ?? c.checkout_meter_reading));
    setRetCondition('GOOD');
    setRetDamageKes('0');
    setRetCleaningKes('0');
    setRetLateKes(String(minorToKesDisplay(lateCalc.suggested_late_fee_minor)));
    setRetDamageNotes('');
    setRetReqMaint(false);
    setRetSettleMethod(c.deposit_method || 'mpesa');
    setRetChecklist({
      power_test_ok: true,
      safety_guards_ok: true,
      cables_hoses_ok: true,
      accessories_complete: true,
      clean_condition: true,
    });
  };

  const returnSettlementPreview = useMemo(() => {
    if (!returnTarget) return null;
    const unsettledCons = (data?.consumables || [])
      .filter((con) => con.contract_id === returnTarget.id && !con.settled)
      .reduce((s, con) => s + con.total_minor, 0);
    const extraMinor =
      kesToMinorInt(Number(retDamageKes || 0)) +
      kesToMinorInt(Number(retCleaningKes || 0)) +
      kesToMinorInt(Number(retLateKes || 0));
    const totalCharges = returnTarget.rental_total_minor + unsettledCons + extraMinor;
    const held = returnTarget.deposit_held_minor;
    const applied = Math.min(held, totalCharges);
    const refunded = Math.max(0, held - applied);
    const balanceDue = Math.max(0, totalCharges - applied);
    return {
      rental_total_minor: returnTarget.rental_total_minor,
      unsettled_consumables_minor: unsettledCons,
      extra_fees_minor: extraMinor,
      total_charges_minor: totalCharges,
      deposit_held_minor: held,
      deposit_applied_minor: applied,
      deposit_refunded_minor: refunded,
      balance_due_minor: balanceDue,
    };
  }, [data?.consumables, retCleaningKes, retDamageKes, retLateKes, returnTarget]);

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    setBusy(true);
    try {
      const actualIso = new Date(retActualAt).toISOString();
      const res = await equipmentRentalApi.returnContract(sessionToken, returnTarget.id, {
        actual_return_at: actualIso,
        return_meter_reading: Number(retMeter || returnTarget.checkout_meter_reading),
        condition_grade: retCondition,
        requires_maintenance: retReqMaint || retCondition === 'NEEDS_REPAIR',
        damage_fee_minor: kesToMinorInt(Number(retDamageKes || 0)),
        cleaning_fee_minor: kesToMinorInt(Number(retCleaningKes || 0)),
        late_fee_minor: kesToMinorInt(Number(retLateKes || 0)),
        settlement_method: retSettleMethod,
        inspector_name: retInspector.trim() || 'Workshop Lead',
        damage_notes: retDamageNotes.trim() || undefined,
        checklist: retChecklist,
      });
      onNotify(
        `Returned ${returnTarget.contract_no}. Refunded: ${fmtKes(res.settlement.deposit_refunded_minor)} · Balance due: ${fmtKes(res.settlement.balance_due_minor)}.`,
        'ok'
      );
      setReturnTarget(null);
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Return inspection failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchContract = async (c: RentalContractRecord) => {
    const eq = equipmentById.get(c.equipment_id);
    setBusy(true);
    try {
      await equipmentRentalApi.dispatchContract(sessionToken, c.id, {
        checkout_meter_reading: eq?.current_meter_reading ?? c.checkout_meter_reading,
      });
      onNotify(`Dispatched ${c.contract_no} out on hire.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to dispatch reservation.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleExtendContractPlusOne = async (c: RentalContractRecord) => {
    setBusy(true);
    try {
      const res = await equipmentRentalApi.extendContract(sessionToken, c.id, {
        add_qty: 1,
      });
      onNotify(
        `Extended ${c.contract_no} to ${res.rate_qty} ${res.rate_unit}(s). New hire total: ${fmtKes(res.rental_total_minor)}.`,
        'ok'
      );
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to extend rental.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelContract = async (c: RentalContractRecord) => {
    setBusy(true);
    try {
      const res = await equipmentRentalApi.cancelContract(sessionToken, c.id, {
        refund_method: c.deposit_method,
      });
      onNotify(
        `Cancelled ${c.contract_no} and refunded ${fmtKes(res.deposit_refunded_minor)} from Deposits Held (2310).`,
        'ok'
      );
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to cancel contract.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddConsumableToContract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addConTarget) return;
    const sku = addConSkuId ? consumableSkuOptions.find((s) => s.id === addConSkuId) : null;
    if (!sku && !addConName.trim()) {
      onNotify('Select a stock SKU or enter a consumable name.', 'err');
      return;
    }
    setBusy(true);
    try {
      await equipmentRentalApi.addConsumable(sessionToken, addConTarget.id, {
        sku_id: sku?.id || null,
        item_name: sku ? sku.name : addConName.trim(),
        unit: sku?.unit || 'unit(s)',
        qty: Math.max(0.1, Number(addConQty || 1)),
        unit_price_minor:
          addConPriceKes.trim() !== ''
            ? kesToMinorInt(Number(addConPriceKes))
            : sku?.sell_price_minor ?? 0,
        unit_cost_minor: sku?.cost_price_minor ?? 0,
        tax_ty_cd: sku?.tax_ty_cd || 'B',
      });
      onNotify(`Added consumable to ${addConTarget.contract_no}.`, 'ok');
      setAddConTarget(null);
      setAddConSkuId('');
      setAddConName('');
      setAddConQty('1');
      setAddConPriceKes('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add consumable.', 'err');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Tab 4: Maintenance & Meter Logs State
  // ---------------------------------------------------------------------------
  const [mtrEqId, setMtrEqId] = useState('');
  const [mtrValue, setMtrValue] = useState('');
  const [mtrNotes, setMtrNotes] = useState('');

  const [mntEqId, setMntEqId] = useState('');
  const [mntType, setMntType] = useState<RentalMaintenanceType>('PREVENTIVE');
  const [mntStatus, setMntStatus] = useState<RentalMaintenanceStatus>('COMPLETED');
  const [mntDesc, setMntDesc] = useState('');
  const [mntVendor, setMntVendor] = useState('In-House Workshop');
  const [mntPartsKes, setMntPartsKes] = useState('0');
  const [mntLaborKes, setMntLaborKes] = useState('0');
  const [mntPayMethod, setMntPayMethod] = useState<RentalPaymentMethod>('cash');
  const [mntMeter, setMntMeter] = useState('');
  const [mntDate, setMntDate] = useState(() => todayStr);

  useEffect(() => {
    if (data?.equipment?.length) {
      if (!mtrEqId) {
        setMtrEqId(data.equipment[0].id);
        setMtrValue(String(data.equipment[0].current_meter_reading));
      }
      if (!mntEqId) {
        setMntEqId(data.equipment[0].id);
        setMntMeter(String(data.equipment[0].current_meter_reading));
      }
    }
  }, [data?.equipment, mntEqId, mtrEqId]);

  const handleLogMeter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mtrEqId) return;
    setBusy(true);
    try {
      await equipmentRentalApi.logMeter(sessionToken, {
        equipment_id: mtrEqId,
        reading_value: Number(mtrValue || 0),
        notes: mtrNotes.trim() || undefined,
      });
      onNotify('Meter reading logged.', 'ok');
      setMtrNotes('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to log meter.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mntEqId || !mntDesc.trim()) {
      onNotify('Select equipment and describe the maintenance task.', 'err');
      return;
    }
    setBusy(true);
    try {
      await equipmentRentalApi.saveMaintenance(sessionToken, {
        equipment_id: mntEqId,
        maintenance_type: mntType,
        status: mntStatus,
        description: mntDesc.trim(),
        vendor_name: mntVendor.trim() || undefined,
        parts_cost_minor: kesToMinorInt(Number(mntPartsKes || 0)),
        labor_cost_minor: kesToMinorInt(Number(mntLaborKes || 0)),
        payment_method: mntPayMethod,
        meter_at_service: Number(mntMeter || 0),
        scheduled_date: mntDate,
        completed_date: mntStatus === 'COMPLETED' ? mntDate : undefined,
      });
      onNotify(
        mntStatus === 'COMPLETED'
          ? 'Maintenance completed & posted to GL 5235.'
          : 'Maintenance work order scheduled.',
        'ok'
      );
      setMntDesc('');
      setMntPartsKes('0');
      setMntLaborKes('0');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save maintenance.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteMaintenanceRow = async (m: RentalMaintenanceLogRecord) => {
    const eq = equipmentById.get(m.equipment_id);
    setBusy(true);
    try {
      await equipmentRentalApi.saveMaintenance(sessionToken, {
        id: m.id,
        equipment_id: m.equipment_id,
        maintenance_type: m.maintenance_type,
        status: 'COMPLETED',
        description: m.description,
        vendor_name: m.vendor_name || undefined,
        parts_cost_minor: m.parts_cost_minor,
        labor_cost_minor: m.labor_cost_minor,
        payment_method: m.payment_method,
        meter_at_service: eq?.current_meter_reading ?? m.meter_at_service,
        completed_date: todayStr,
      });
      onNotify('Maintenance work order marked COMPLETED.', 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update maintenance.', 'err');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Tab 5: Policy Edit & CSV Export
  // ---------------------------------------------------------------------------
  const [polEdits, setPolEdits] = useState<
    Record<string, { value_int: string; text_value: string; verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION' }>
  >({});

  useEffect(() => {
    if (!data?.policies) return;
    const next: typeof polEdits = {};
    for (const p of data.policies) {
      next[p.id] = {
        value_int: String(p.value_int),
        text_value: p.text_value || '',
        verification_status: p.verification_status,
      };
    }
    setPolEdits(next);
  }, [data?.policies]);

  const handleSavePolicyRow = async (pId: string) => {
    const row = data?.policies.find((p) => p.id === pId);
    const edit = polEdits[pId];
    if (!row || !edit) return;
    setBusy(true);
    try {
      await equipmentRentalApi.savePolicy(sessionToken, {
        id: row.id,
        branch_id: row.branch_id,
        rule_key: row.rule_key,
        value_int: Math.max(0, Math.trunc(Number(edit.value_int || 0))),
        text_value: edit.text_value || null,
        effective_from: row.effective_from,
        verification_status: edit.verification_status,
      });
      onNotify(`Saved rental policy ${row.rule_key}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save policy.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    const lines = [
      'equipment_code,serial_no,name,category,status,utilisation_pct,rented_hours,hire_revenue_kes,damage_late_kes,consumables_kes,maintenance_cost_kes,asset_basis_kes,carrying_nbv_kes,net_yield_pct',
      ...reports.utilisation.map((u) => {
        const y = reports.yield.find((yr) => yr.equipment_id === u.equipment_id);
        return [
          u.equipment_code,
          u.serial_no,
          `"${u.name.replace(/"/g, '""')}"`,
          `"${u.category.replace(/"/g, '""')}"`,
          u.status,
          u.utilisation_pct,
          u.rented_hours,
          minorToKesDisplay(y?.rental_revenue_minor || 0),
          minorToKesDisplay(y?.damage_late_fee_minor || 0),
          minorToKesDisplay(y?.consumables_revenue_minor || 0),
          minorToKesDisplay(y?.maintenance_cost_minor || 0),
          minorToKesDisplay(y?.asset_basis_minor || 0),
          minorToKesDisplay(y?.carrying_amount_minor || 0),
          y?.net_yield_pct || 0,
        ].join(',');
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maze-tools-rental-report-${windowStart}-to-${windowEnd}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  // Filtered equipment & contracts
  const filteredEquipment = useMemo(() => {
    const q = eqSearch.trim().toLowerCase();
    return (data?.equipment || []).filter((eq) => {
      if (eqStatusFilter !== 'ALL' && eq.status !== eqStatusFilter) return false;
      if (!q) return true;
      return (
        eq.name.toLowerCase().includes(q) ||
        eq.serial_no.toLowerCase().includes(q) ||
        eq.equipment_code.toLowerCase().includes(q) ||
        eq.category.toLowerCase().includes(q)
      );
    });
  }, [data?.equipment, eqSearch, eqStatusFilter]);

  const filteredContracts = useMemo(() => {
    return (data?.contracts || []).filter((c) => {
      if (cntStatusFilter === 'ACTIVE') return c.status === 'ACTIVE_OUT' || c.status === 'RESERVED';
      if (cntStatusFilter === 'ALL') return true;
      return c.status === cntStatusFilter;
    });
  }, [cntStatusFilter, data?.contracts]);

  return (
    <div className="space-y-4">
      {/* Custom Workshop & Equipment Hire Header — Tailored for Utilities & Tools (#292524 + #C2410C) */}
      <section className="rounded-[10px] overflow-hidden border border-[#44403C] bg-[#292524] text-white shadow-xs">
        <div
          className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
          style={{
            background:
              'linear-gradient(125deg, #292524 0%, #431407 58%, #9A3412 100%)',
          }}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EA580C] text-[10px] font-bold uppercase tracking-wider text-white">
                <Hammer className="w-3 h-3" />
                Workshop &amp; Tool Hire ERP
              </span>
              <span className="text-[11px] font-mono text-[#FDBA74]">
                GL 2310 Deposits · 4025 Hire · 5235 Service · 1500 Fixed Assets
              </span>
            </div>
            <h2 className="text-lg font-bold tracking-tight">
              {shopName ? `${shopName} — ` : ''}Tools &amp; Equipment Rental Desk
            </h2>
            <p className="text-xs text-stone-200 max-w-3xl">
              Serialized power tools &amp; site plant, hour/day/week tariffs, live booking calendar, liability deposits (2310), return inspections, consumables, meter maintenance &amp; asset yield.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenFixedAssets && (
              <button
                type="button"
                onClick={onOpenFixedAssets}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] border border-orange-300/40 bg-black/25 hover:bg-black/40 text-xs font-semibold text-orange-100"
              >
                <Landmark className="w-3.5 h-3.5" />
                Depreciation &amp; Fixed Assets
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadData()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] bg-white text-[#292524] hover:bg-orange-50 text-xs font-bold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync Fleet
            </button>
          </div>
        </div>

        {/* Live Fleet & Financial KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-stone-700/80 bg-[#1C1917] text-xs">
          <div className="p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-stone-400 font-semibold">
              Fleet On Hire / Ready
            </p>
            <p className="text-base font-bold font-mono tabular-nums mt-0.5 text-white">
              {reports.totals.rented_out_count} out · {reports.totals.available_count} ready
            </p>
            <p className="text-[11px] text-stone-400">
              {reports.totals.reserved_count} reserved · {reports.totals.equipment_count} total units
            </p>
          </div>
          <div className="p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-stone-400 font-semibold">
              Deposits Held (2310 Liability)
            </p>
            <p className="text-base font-bold font-mono tabular-nums mt-0.5 text-[#FDBA74]">
              {fmtKes(reports.totals.active_deposits_held_minor)}
            </p>
            <p className="text-[11px] text-stone-400">Refundable custody balance</p>
          </div>
          <div className="p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-stone-400 font-semibold">
              Hire + Fees + Consumables
            </p>
            <p className="text-base font-bold font-mono tabular-nums mt-0.5 text-emerald-300">
              {fmtKes(
                reports.totals.total_hire_revenue_minor +
                  reports.totals.total_damage_late_minor +
                  reports.totals.total_consumables_minor
              )}
            </p>
            <p className="text-[11px] text-stone-400">
              Fees: {fmtKes(reports.totals.total_damage_late_minor)}
            </p>
          </div>
          <div className="p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-stone-400 font-semibold">
              Utilisation &amp; Net Asset Yield
            </p>
            <p className="text-base font-bold font-mono tabular-nums mt-0.5 text-white">
              {reports.totals.avg_utilisation_pct}% util · {reports.totals.fleet_net_yield_pct}% yield
            </p>
            <p className="text-[11px] text-stone-400">
              Accum. Dep: {fmtKes(reports.totals.total_accumulated_dep_minor)}
            </p>
          </div>
          <div className="p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-stone-400 font-semibold">
              Service &amp; Meter Alerts
            </p>
            <p
              className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                reports.totals.overdue_maintenance_count > 0
                  ? 'text-rose-400'
                  : reports.totals.due_soon_maintenance_count > 0
                    ? 'text-amber-300'
                    : 'text-emerald-300'
              }`}
            >
              {reports.totals.overdue_maintenance_count} overdue ·{' '}
              {reports.totals.due_soon_maintenance_count} due soon
            </p>
            <p className="text-[11px] text-stone-400">
              Maint Spend: {fmtKes(reports.totals.total_maintenance_cost_minor)}
            </p>
          </div>
        </div>
      </section>

      {/* Sub-Navigation Tabs */}
      <nav
        aria-label="Tools & Equipment Rental Sections"
        className="flex flex-wrap items-center gap-1.5 bg-white p-1.5 rounded-[10px] border border-stone-200"
      >
        {(
          [
            { id: 'register', label: 'Equipment Register & Assets', icon: Hammer },
            { id: 'calendar', label: 'Availability Calendar', icon: Calendar },
            { id: 'contracts', label: 'Contracts, Deposits & Returns', icon: ClipboardCheck },
            { id: 'maintenance', label: 'Maintenance & Meters', icon: Wrench },
            { id: 'reports', label: 'Utilisation, Yield & Policies', icon: BarChart3 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] text-xs font-bold min-h-[38px] transition-colors ${
                active
                  ? 'bg-[#C2410C] text-white shadow-xs'
                  : 'text-stone-700 hover:bg-orange-50 hover:text-[#9A3412]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {tab.id === 'maintenance' &&
                reports.totals.overdue_maintenance_count + reports.totals.due_soon_maintenance_count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                      active ? 'bg-black/25 text-white' : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {reports.totals.overdue_maintenance_count +
                      reports.totals.due_soon_maintenance_count}
                  </span>
                )}
            </button>
          );
        })}
      </nav>

      {/* ===================================================================== */}
      {/* TAB 1: EQUIPMENT REGISTER, SERIAL NUMBERS, RATES & FIXED ASSET LINKS */}
      {/* ===================================================================== */}
      {subTab === 'register' && (
        <div className="grid grid-cols-1 xl:grid-cols-[380px_1fr] gap-4 items-start">
          {/* Register / Edit Form */}
          <Allow need="inventory.adjust"><form
            onSubmit={handleSaveEquipment}
            className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-200">
              <h3 className="text-sm font-bold text-stone-900">
                {editingEqId ? 'Edit Equipment Unit' : 'Register Serialized Tool / Plant'}
              </h3>
              {editingEqId && (
                <button
                  type="button"
                  onClick={resetEquipmentForm}
                  className="text-[11px] font-semibold text-[#C2410C] hover:underline"
                >
                  New Unit
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block font-semibold text-stone-700 mb-1">Tool / Equipment Name *</label>
                <input
                  type="text"
                  required
                  value={eqName}
                  onChange={(e) => setEqName(e.target.value)}
                  placeholder="e.g. Bosch GBH 2-26 Rotary Hammer / 5kVA Generator"
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Serial Number *</label>
                  <input
                    type="text"
                    required
                    value={eqSerial}
                    onChange={(e) => setEqSerial(e.target.value.toUpperCase())}
                    placeholder="SN-BOSCH-8821"
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 font-mono uppercase text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Asset / Fleet Tag</label>
                  <input
                    type="text"
                    value={eqCode}
                    onChange={(e) => setEqCode(e.target.value.toUpperCase())}
                    placeholder="Auto (EQ-...)"
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 font-mono uppercase text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Category</label>
                  <MazeSelect
                    value={eqCategory}
                    onChange={(e) => setEqCategory(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white text-xs"
                  >
                    {EQUIPMENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Brand / Model</label>
                  <input
                    type="text"
                    value={eqBrand}
                    onChange={(e) => setEqBrand(e.target.value)}
                    placeholder="e.g. Makita / Honda GX"
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 text-xs"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-orange-200 bg-orange-50/50 p-2.5 space-y-2">
                <p className="text-[11px] font-bold text-[#9A3412] uppercase tracking-wide">
                  Rental Tariffs &amp; Refundable Deposit (KES)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">Hourly (KES)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={eqHourlyKes}
                      onChange={(e) => setEqHourlyKes(e.target.value)}
                      className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">Daily (KES)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={eqDailyKes}
                      onChange={(e) => setEqDailyKes(e.target.value)}
                      className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">Weekly (KES)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={eqWeeklyKes}
                      onChange={(e) => setEqWeeklyKes(e.target.value)}
                      className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">Deposit Held (KES)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={eqDepositKes}
                      onChange={(e) => setEqDepositKes(e.target.value)}
                      className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">Tax Code</label>
                    <MazeSelect
                      value={eqTaxTy}
                      onChange={(e) => setEqTaxTy(e.target.value)}
                      className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white font-mono"
                    >
                      <option value="B">B (16% VAT)</option>
                      <option value="A">A (Zero-Rated)</option>
                      <option value="C">C (Exempt)</option>
                    </MazeSelect>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Meter Unit</label>
                  <MazeSelect
                    value={eqMeterUnit}
                    onChange={(e) => setEqMeterUnit(e.target.value as RentalMeterUnit)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="HOURS">Run Hours (hrs)</option>
                    <option value="CYCLES">Work Cycles</option>
                    <option value="KM">Distance (km)</option>
                    <option value="DAYS">Rental Days</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Current Meter</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={eqMeterReading}
                    onChange={(e) => setEqMeterReading(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-700 mb-1">Service / Meter</label>
                  <input
                    type="number"
                    min="0"
                    value={eqMaintIntervalMeter}
                    onChange={(e) => setEqMaintIntervalMeter(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-700 mb-1">Service Days</label>
                  <input
                    type="number"
                    min="0"
                    value={eqMaintIntervalDays}
                    onChange={(e) => setEqMaintIntervalDays(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-700 mb-1">Condition</label>
                  <MazeSelect
                    value={eqCondition}
                    onChange={(e) => setEqCondition(e.target.value as RentalConditionGrade)}
                    className="w-full px-2 py-1.5 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="EXCELLENT">EXCELLENT</option>
                    <option value="GOOD">GOOD</option>
                    <option value="FAIR">FAIR</option>
                    <option value="NEEDS_REPAIR">NEEDS_REPAIR</option>
                  </MazeSelect>
                </div>
              </div>

              <div className="rounded-lg border border-stone-200 bg-stone-50 p-2.5 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-stone-700 mb-1">Purchase Cost (KES)</label>
                    <input
                      type="number"
                      min="0"
                      value={eqPurchaseCostKes}
                      onChange={(e) => setEqPurchaseCostKes(e.target.value)}
                      className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-stone-700 mb-1">Useful Life (Mo)</label>
                    <input
                      type="number"
                      min="1"
                      value={eqLifeMonths}
                      onChange={(e) => setEqLifeMonths(e.target.value)}
                      className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white font-mono"
                    />
                  </div>
                </div>
                {!editingEqId && (
                  <>
                    <label className="flex items-center gap-2 text-[11px] font-semibold text-stone-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={eqCreateFa}
                        onChange={(e) => setEqCreateFa(e.target.checked)}
                        className="rounded border-stone-300 text-[#C2410C]"
                      />
                      Capitalize into Fixed Assets (GL 1500) &amp; Depreciate
                    </label>
                    {eqCreateFa && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <MazeSelect
                          value={eqDepMethod}
                          onChange={(e) => setEqDepMethod(e.target.value as typeof eqDepMethod)}
                          className="px-2 py-1.5 rounded border border-stone-300 bg-white text-[11px]"
                        >
                          <option value="STRAIGHT_LINE">Straight-Line</option>
                          <option value="REDUCING_BALANCE">Reducing Balance</option>
                          <option value="UNITS_OF_PRODUCTION">Units of Production</option>
                        </MazeSelect>
                        <MazeSelect
                          value={eqFundingAcct}
                          onChange={(e) => setEqFundingAcct(e.target.value)}
                          className="px-2 py-1.5 rounded border border-stone-300 bg-white text-[11px]"
                        >
                          <option value="1030">Bank (1030)</option>
                          <option value="1010">Cash Till (1010)</option>
                          <option value="3010">Owner Capital (3010)</option>
                        </MazeSelect>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] disabled:opacity-50 text-white font-bold min-h-[42px]"
            >
              <Plus className="w-4 h-4" />
              <span>{busy ? 'Saving...' : editingEqId ? 'Update Equipment Unit' : 'Register Equipment Unit'}</span>
            </button>
          </form></Allow>

          {/* Serialized Fleet Directory */}
          <div className="space-y-3">
            <div className="rounded-[10px] border border-stone-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={eqSearch}
                  onChange={(e) => setEqSearch(e.target.value)}
                  placeholder="Search by tool name, serial number, code or category..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg border border-stone-200 text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {['ALL', 'AVAILABLE', 'RENTED_OUT', 'RESERVED', 'MAINTENANCE'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setEqStatusFilter(st)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
                      eqStatusFilter === st
                        ? 'bg-[#292524] border-[#292524] text-white'
                        : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    {st.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {filteredEquipment.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-stone-300 bg-white p-8 text-center text-xs text-stone-600">
                No serialized equipment registered yet. Add drills, generators, compactors, welding sets, or scaffolding on the left.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredEquipment.map((eq) => {
                  const fa = eq.fixed_asset_id ? fixedAssetById.get(eq.fixed_asset_id) : null;
                  const alert = alertByEqId.get(eq.id);
                  const meterPct =
                    eq.next_maintenance_meter > 0
                      ? Math.min(100, Math.round((eq.current_meter_reading / eq.next_maintenance_meter) * 100))
                      : 0;
                  return (
                    <article
                      key={eq.id}
                      className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-3 hover:border-[#C2410C]/60 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-[#292524] text-white font-mono text-[10px] font-bold">
                              SN: {eq.serial_no}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-stone-100 text-stone-700 font-mono text-[10px] font-semibold">
                              {eq.equipment_code}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-bold ${EQUIPMENT_STATUS_STYLE[eq.status]}`}
                            >
                              {eq.status.replace('_', ' ')}
                            </span>
                          </div>
                          <h4 className="text-sm font-bold text-stone-900 mt-1.5 truncate">
                            {eq.name}
                          </h4>
                          <p className="text-[11px] text-stone-500">
                            {eq.category}
                            {eq.brand_model ? ` · ${eq.brand_model}` : ''} · Condition:{' '}
                            <strong className="text-stone-700">{eq.condition_grade}</strong>
                          </p>
                        </div>
                      </div>

                      {/* Hour / Day / Week Tariffs */}
                      <div className="grid grid-cols-4 gap-1.5 text-center rounded-lg bg-stone-50 border border-stone-200 p-2 text-[11px]">
                        <div>
                          <span className="block text-[10px] text-stone-500">Hour</span>
                          <span className="font-mono font-bold text-stone-900">
                            {minorToKesDisplay(eq.hourly_rate_minor).toLocaleString()}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-stone-500">Day</span>
                          <span className="font-mono font-bold text-[#C2410C]">
                            {minorToKesDisplay(eq.daily_rate_minor).toLocaleString()}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-stone-500">Week</span>
                          <span className="font-mono font-bold text-stone-900">
                            {minorToKesDisplay(eq.weekly_rate_minor).toLocaleString()}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-stone-500">Deposit</span>
                          <span className="font-mono font-bold text-stone-800">
                            {minorToKesDisplay(eq.deposit_minor).toLocaleString()}
                          </span>
                        </div>
                      </div>

                      {/* Meter & Maintenance Progress */}
                      <div className="space-y-1 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-stone-600">
                            <Gauge className="w-3.5 h-3.5 text-[#C2410C]" />
                            Meter: <strong className="font-mono text-stone-900">{eq.current_meter_reading}</strong> / {eq.next_maintenance_meter} {eq.meter_unit}
                          </span>
                          {alert && (
                            <span
                              className={`font-semibold ${
                                alert.alert_level === 'OVERDUE'
                                  ? 'text-rose-700'
                                  : alert.alert_level === 'DUE_SOON'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {alert.alert_level === 'OK' ? `Next: ${eq.next_maintenance_date || 'Scheduled'}` : alert.reason}
                            </span>
                          )}
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-stone-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              alert?.alert_level === 'OVERDUE'
                                ? 'bg-rose-600'
                                : alert?.alert_level === 'DUE_SOON'
                                  ? 'bg-amber-500'
                                  : 'bg-[#0F5132]'
                            }`}
                            style={{ width: `${meterPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Fixed Asset & Depreciation Link */}
                      <div className="rounded-lg border border-stone-200 bg-stone-50/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        {fa ? (
                          <div>
                            <p className="font-semibold text-stone-800">
                              Fixed Asset: <span className="font-mono">{fa.asset_code || fa.id}</span> ({fa.depreciation_method.replace('_', ' ')})
                            </p>
                            <p className="text-stone-600 font-mono">
                              NBV: {fmtKes(fa.carrying_amount_minor)} · Dep: {fmtKes(fa.accumulated_dep_minor)}
                            </p>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span className="text-stone-600">
                              Cost: <strong className="font-mono">{fmtKes(eq.purchase_cost_minor)}</strong> · Not linked to Fixed Assets
                            </span>
                            {!isReadOnlyRole && (
                              <Allow need="ledger.post"><button
                                type="button"
                                onClick={() => {
                                  setLinkFaEquip(eq);
                                  setLinkExistingFaId('');
                                  setLinkCostKes(String(minorToKesDisplay(eq.purchase_cost_minor)));
                                }}
                                className="px-2 py-1 rounded bg-stone-900 text-white font-semibold hover:bg-stone-800 shrink-0"
                              >
                                Capitalize / Link Asset
                              </button></Allow>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Card Actions */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-stone-100 text-xs">
                        {!isReadOnlyRole && eq.status !== 'RETIRED' && (
                          <Allow need="sales.create"><button
                            type="button"
                            onClick={() => {
                              handleSelectEquipmentForContract(eq.id);
                              setSubTab('contracts');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] text-white font-bold"
                          >
                            Rent / Reserve
                          </button></Allow>
                        )}
                        {!isReadOnlyRole && (
                          <>
                            <Allow need="inventory.adjust"><button
                              type="button"
                              onClick={() => {
                                setMntEqId(eq.id);
                                setMntMeter(String(eq.current_meter_reading));
                                setSubTab('maintenance');
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 font-semibold"
                            >
                              Service / Meter
                            </button></Allow>
                            <Allow need="inventory.adjust"><button
                              type="button"
                              onClick={() => handleEditEquipment(eq)}
                              className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 font-semibold"
                            >
                              Edit
                            </button></Allow>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: AVAILABILITY CALENDAR (14-DAY INTERACTIVE TIMELINE)            */}
      {/* ===================================================================== */}
      {subTab === 'calendar' && (
        <section className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-stone-900">
                14-Day Equipment Availability Calendar
              </h3>
              <p className="text-xs text-stone-600">
                Click any green slot to jump straight to booking; click occupied slots to inspect active contract or maintenance windows.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <MazeSelect
                aria-label="Filter calendar by category"
                value={calCategory}
                onChange={(e) => setCalCategory(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white font-semibold"
              >
                <option value="ALL">All Categories</option>
                {EQUIPMENT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </MazeSelect>
              <button
                type="button"
                onClick={() => setCalStartDate(addDaysIso(calStartDate, -7))}
                className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 font-semibold"
              >
                Prev 7d
              </button>
              <button
                type="button"
                onClick={() => setCalStartDate(todayStr)}
                className="px-2.5 py-1.5 rounded-lg bg-[#292524] text-white font-semibold"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setCalStartDate(addDaysIso(calStartDate, 7))}
                className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 font-semibold"
              >
                Next 7d
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-400" /> Available
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#C2410C]" /> Active Out
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-sky-600" /> Reserved
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-rose-600" /> Maintenance
            </span>
          </div>

          <div className="overflow-x-auto border border-stone-200 rounded-lg">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-stone-100 border-b border-stone-200">
                  <th className="py-2 px-3 text-left font-bold text-stone-800 min-w-[200px] sticky left-0 bg-stone-100">
                    Unit &amp; Serial
                  </th>
                  {calendarDays.map((d) => (
                    <th
                      key={d}
                      className={`py-2 px-1.5 text-center font-mono text-[10px] min-w-[54px] ${
                        d === todayStr ? 'bg-orange-100 text-[#9A3412] font-bold' : 'text-stone-600'
                      }`}
                    >
                      {d.slice(5)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {(data?.equipment || [])
                  .filter((eq) => calCategory === 'ALL' || eq.category === calCategory)
                  .map((eq) => (
                    <tr key={eq.id}>
                      <td className="py-2 px-3 sticky left-0 bg-white border-r border-stone-200">
                        <p className="font-bold text-stone-900 truncate max-w-[190px]">{eq.name}</p>
                        <p className="text-[10px] font-mono text-stone-500">
                          {eq.serial_no} · {eq.status}
                        </p>
                      </td>
                      {calendarDays.map((day) => {
                        const dayStart = `${day}T00:00:00.000Z`;
                        const dayEnd = `${day}T23:59:59.999Z`;
                        const pseudoEq: RentalEquipmentRecord = { ...eq, status: eq.status === 'RETIRED' ? 'RETIRED' : 'AVAILABLE' };
                        const conflicts = findAvailabilityConflicts({
                          equipment: pseudoEq,
                          contracts: data?.contracts || [],
                          maintenance_logs: data?.maintenance_logs || [],
                          start_at: dayStart,
                          end_at: dayEnd,
                        });
                        const first = conflicts[0];
                        const isMaint = first?.kind === 'MAINTENANCE' || eq.status === 'MAINTENANCE';
                        const isReserved =
                          first?.kind === 'CONTRACT' && first.label.includes('(RESERVED');
                        const isOut = first?.kind === 'CONTRACT' && !isReserved;
                        const cellCls = isMaint
                          ? 'bg-rose-600 text-white hover:bg-rose-700'
                          : isOut
                            ? 'bg-[#C2410C] text-white hover:bg-[#9A3412]'
                            : isReserved
                              ? 'bg-sky-600 text-white hover:bg-sky-700'
                              : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100';
                        const cellText = isMaint
                          ? 'MNT'
                          : isOut
                            ? 'OUT'
                            : isReserved
                              ? 'RSV'
                              : 'OK';

                        return (
                          <td key={day} className="p-1 text-center">
                            <Allow need="sales.create"><button
                              type="button"
                              onClick={() => {
                                if (!first && !isMaint && !isReadOnlyRole) {
                                  handleSelectEquipmentForContract(eq.id);
                                  setCntStartAt(`${day}T08:00`);
                                  setCntMode(day > todayStr ? 'RESERVED' : 'ACTIVE_OUT');
                                  setSubTab('contracts');
                                } else {
                                  setCalInspectInfo({
                                    equipmentName: `${eq.name} (${eq.serial_no})`,
                                    date: day,
                                    detail: first?.label || `Unit status: ${eq.status}`,
                                  });
                                }
                              }}
                              title={first?.label || `Book ${eq.name} on ${day}`}
                              className={`w-full py-1.5 rounded text-[10px] font-mono font-bold transition-colors ${cellCls}`}
                            >
                              {cellText}
                            </button></Allow>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          {calInspectInfo && (
            <div className="rounded-lg border border-orange-200 bg-orange-50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <p className="text-stone-900">
                <strong>{calInspectInfo.equipmentName}</strong> on{' '}
                <span className="font-mono">{calInspectInfo.date}</span>: {calInspectInfo.detail}
              </p>
              <button
                type="button"
                onClick={() => setCalInspectInfo(null)}
                className="text-stone-500 hover:text-stone-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: RENTAL CONTRACTS, DEPOSITS (2310), CONSUMABLES & RETURNS       */}
      {/* ===================================================================== */}
      {subTab === 'contracts' && (
        <div className="grid grid-cols-1 xl:grid-cols-[410px_1fr] gap-4 items-start">
          {/* New Rental Contract / Checkout Form */}
          <Allow need="sales.create"><form
            onSubmit={handleCreateContract}
            className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-200">
              <h3 className="text-sm font-bold text-stone-900">
                New Rental Contract &amp; Deposit Hold
              </h3>
              <span className="px-2 py-0.5 rounded bg-orange-100 text-[#9A3412] font-mono text-[10px] font-bold">
                GL 2310
              </span>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block font-semibold text-stone-700 mb-1">Serialized Equipment Unit *</label>
                <MazeSelect
                  required
                  value={cntEqId}
                  onChange={(e) => handleSelectEquipmentForContract(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white font-medium"
                >
                  <option value="">-- Select Tool / Plant --</option>
                  {(data?.equipment || []).map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      [{eq.serial_no}] {eq.name} ({eq.status})
                    </option>
                  ))}
                </MazeSelect>
              </div>

              {liveContractConflicts.length > 0 && (
                <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-rose-800 text-[11px] font-semibold flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{liveContractConflicts[0].label}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Contract Mode</label>
                  <MazeSelect
                    value={cntMode}
                    onChange={(e) => setCntMode(e.target.value as 'ACTIVE_OUT' | 'RESERVED')}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="ACTIVE_OUT">Checkout Now (ACTIVE OUT)</option>
                    <option value="RESERVED">Future Booking (RESERVED)</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Rate Basis</label>
                  <MazeSelect
                    value={cntRateUnit}
                    onChange={(e) => setCntRateUnit(e.target.value as RentalRateUnit)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="HOUR">
                      Hourly ({selectedContractEquipment ? fmtKes(selectedContractEquipment.hourly_rate_minor) : '—'})
                    </option>
                    <option value="DAY">
                      Daily ({selectedContractEquipment ? fmtKes(selectedContractEquipment.daily_rate_minor) : '—'})
                    </option>
                    <option value="WEEK">
                      Weekly ({selectedContractEquipment ? fmtKes(selectedContractEquipment.weekly_rate_minor) : '—'})
                    </option>
                  </MazeSelect>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Duration Qty</label>
                  <input
                    type="number"
                    min="1"
                    value={cntRateQty}
                    onChange={(e) => setCntRateQty(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-stone-700 mb-1">Start Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    value={cntStartAt}
                    onChange={(e) => setCntStartAt(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
              </div>

              <p className="text-[11px] text-stone-600 font-mono bg-stone-50 px-2.5 py-1.5 rounded border border-stone-200">
                Due Return: {new Date(contractDueIso).toLocaleString('en-KE')} · Hire Fee:{' '}
                <strong>{fmtKes(estimatedHireTotalMinor)}</strong>
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Customer / Contractor *</label>
                  <input
                    type="text"
                    required
                    value={cntCustName}
                    onChange={(e) => setCntCustName(e.target.value)}
                    placeholder="e.g. Kamau Builders Ltd"
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Phone</label>
                  <input
                    type="tel"
                    value={cntCustPhone}
                    onChange={(e) => setCntCustPhone(e.target.value)}
                    placeholder="07xx xxx xxx"
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">ID / Company Reg No</label>
                  <input
                    type="text"
                    value={cntCustIdNo}
                    onChange={(e) => setCntCustIdNo(e.target.value)}
                    placeholder="ID 28491022"
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Site Location</label>
                  <input
                    type="text"
                    value={cntSiteLoc}
                    onChange={(e) => setCntSiteLoc(e.target.value)}
                    placeholder="e.g. Westlands Site B"
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Deposit (KES)</label>
                  <input
                    type="number"
                    min="0"
                    value={cntDepositKes}
                    onChange={(e) => setCntDepositKes(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Deposit Method</label>
                  <MazeSelect
                    value={cntDepositMethod}
                    onChange={(e) => setCntDepositMethod(e.target.value as RentalPaymentMethod)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="mpesa">M-Pesa (1020)</option>
                    <option value="cash">Cash (1010)</option>
                    <option value="bank">Bank (1030)</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Out Meter</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={cntCheckoutMeter}
                    onChange={(e) => setCntCheckoutMeter(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
              </div>

              {/* Consumables Sold Alongside */}
              <div className="rounded-lg border border-stone-200 bg-stone-50 p-2.5 space-y-2">
                <p className="text-[11px] font-bold text-stone-800 flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-[#C2410C]" />
                  Consumables Sold Alongside (Blades, Bits, Fuel, PPE)
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  <MazeSelect
                    value={conPickSkuId}
                    onChange={(e) => setConPickSkuId(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white text-[11px]"
                  >
                    <option value="">-- Pick Catalog Stock SKU (or type custom below) --</option>
                    {consumableSkuOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} · {fmtKes(s.sell_price_minor)} ({s.stock_qty} in stock)
                      </option>
                    ))}
                  </MazeSelect>
                  {!conPickSkuId && (
                    <input
                      type="text"
                      value={conCustomName}
                      onChange={(e) => setConCustomName(e.target.value)}
                      placeholder="Custom consumable e.g. 230mm Diamond Blade"
                      className="w-full px-2 py-1.5 rounded border border-stone-300 bg-white text-[11px]"
                    />
                  )}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      value={conQty}
                      onChange={(e) => setConQty(e.target.value)}
                      placeholder="Qty"
                      className="w-20 px-2 py-1.5 rounded border border-stone-300 bg-white font-mono text-[11px]"
                    />
                    <input
                      type="number"
                      min="0"
                      value={conPriceKes}
                      onChange={(e) => setConPriceKes(e.target.value)}
                      placeholder="Price KES (optional override)"
                      className="flex-1 px-2 py-1.5 rounded border border-stone-300 bg-white font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={handleAddStagedConsumable}
                      className="px-2.5 py-1.5 rounded bg-stone-900 text-white font-bold text-[11px]"
                    >
                      + Add
                    </button>
                  </div>
                </div>
                {stagedConsumables.length > 0 && (
                  <ul className="space-y-1 pt-1 border-t border-stone-200 text-[11px]">
                    {stagedConsumables.map((c, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {c.qty} × {c.item_name} ({fmtKes(Math.round(c.qty * c.unit_price_minor))})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setStagedConsumables((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-rose-700 font-semibold"
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                    <li className="font-bold text-stone-900 font-mono">
                      Consumables Subtotal: {fmtKes(estimatedConsumablesTotalMinor)}
                    </li>
                  </ul>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || isReadOnlyRole || liveContractConflicts.length > 0}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] disabled:opacity-50 text-white font-bold min-h-[42px]"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>
                {busy
                  ? 'Saving...'
                  : cntMode === 'RESERVED'
                    ? 'Create Reservation & Hold Deposit'
                    : 'Checkout Tool & Hold Deposit (2310)'}
              </span>
            </button>
          </form></Allow>

          {/* Contracts Register */}
          <div className="space-y-3">
            <div className="rounded-[10px] border border-stone-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {[
                  { id: 'ACTIVE', label: 'Active & Reserved' },
                  { id: 'RETURNED_SETTLED', label: 'Returned & Settled' },
                  { id: 'CANCELLED', label: 'Cancelled' },
                  { id: 'ALL', label: 'All Contracts' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCntStatusFilter(f.id)}
                    className={`px-2.5 py-1.5 rounded-lg font-bold border ${
                      cntStatusFilter === f.id
                        ? 'bg-[#292524] border-[#292524] text-white'
                        : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-stone-500 font-mono">
                {filteredContracts.length} contracts
              </span>
            </div>

            {filteredContracts.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-stone-300 bg-white p-8 text-center text-xs text-stone-600">
                No contracts in this filter. Create a checkout or reservation on the left.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredContracts.map((c) => {
                  const eq = equipmentById.get(c.equipment_id);
                  const contractConsumables = (data?.consumables || []).filter(
                    (con) => con.contract_id === c.id
                  );
                  const returnInsp = (data?.inspections || []).find(
                    (i) => i.contract_id === c.id && i.inspection_type === 'RETURN'
                  );
                  const isOverdue =
                    c.status === 'ACTIVE_OUT' && Date.parse(c.due_return_at) < Date.now();
                  return (
                    <article
                      key={c.id}
                      className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-stone-900">
                              {c.contract_no}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                c.status === 'ACTIVE_OUT'
                                  ? 'bg-orange-100 text-[#9A3412]'
                                  : c.status === 'RESERVED'
                                    ? 'bg-sky-100 text-sky-800'
                                    : c.status === 'RETURNED_SETTLED'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-stone-200 text-stone-700'
                              }`}
                            >
                              {c.status.replace('_', ' ')}
                            </span>
                            {isOverdue && (
                              <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                                OVERDUE RETURN
                              </span>
                            )}
                          </div>
                          <p className="font-bold text-stone-900 text-sm mt-1">
                            {eq ? `${eq.name} (${eq.serial_no})` : c.equipment_id}
                          </p>
                          <p className="text-stone-600">
                            Customer: <strong>{c.customer_name}</strong>
                            {c.customer_phone ? ` · ${c.customer_phone}` : ''}
                            {c.site_location ? ` · Site: ${c.site_location}` : ''}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <p className="font-bold text-stone-900">
                            Hire: {fmtKes(c.rental_total_minor)} ({c.rate_qty} {c.rate_unit})
                          </p>
                          <p className="text-[#C2410C] font-semibold">
                            Deposit Held (2310): {fmtKes(c.deposit_held_minor)}
                          </p>
                          {c.consumables_total_minor > 0 && (
                            <p className="text-stone-600">
                              Consumables: {fmtKes(c.consumables_total_minor)} ({contractConsumables.length})
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-[11px] text-stone-600 font-mono">
                        <span>Start: {new Date(c.start_at).toLocaleString('en-KE')}</span>
                        <span>Due: {new Date(c.due_return_at).toLocaleString('en-KE')}</span>
                        <span>Out Meter: {c.checkout_meter_reading}</span>
                        {c.return_meter_reading !== null && c.return_meter_reading !== undefined && (
                          <span>Return Meter: {c.return_meter_reading}</span>
                        )}
                      </div>

                      {c.status === 'RETURNED_SETTLED' && (
                        <div className="rounded-lg bg-emerald-50/60 border border-emerald-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span>
                            Settled: Applied <strong>{fmtKes(c.deposit_applied_minor)}</strong> · Refunded{' '}
                            <strong>{fmtKes(c.deposit_refunded_minor)}</strong>
                            {c.damage_fee_minor + c.cleaning_fee_minor + c.late_fee_minor > 0
                              ? ` · Damage/Clean/Late Fees: ${fmtKes(c.damage_fee_minor + c.cleaning_fee_minor + c.late_fee_minor)}`
                              : ''}
                          </span>
                          {returnInsp && (
                            <span className="font-mono text-emerald-900">
                              Inspection: {returnInsp.condition_grade} by {returnInsp.inspector_name}
                            </span>
                          )}
                        </div>
                      )}

                      {!isReadOnlyRole && (c.status === 'RESERVED' || c.status === 'ACTIVE_OUT') && (
                        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-stone-100">
                          {c.status === 'RESERVED' && (
                            <Allow need="sales.create"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDispatchContract(c)}
                              className="px-3 py-1.5 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white font-bold"
                            >
                              Dispatch Checkout
                            </button></Allow>
                          )}
                          <Allow need="sales.create"><button
                            type="button"
                            disabled={busy}
                            onClick={() => openReturnModal(c)}
                            className="px-3 py-1.5 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] text-white font-bold"
                          >
                            Return Inspection &amp; Settle
                          </button></Allow>
                          <Allow need="sales.create"><button
                            type="button"
                            disabled={busy}
                            onClick={() => setAddConTarget(c)}
                            className="px-3 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 font-semibold text-stone-800"
                          >
                            + Add Consumable
                          </button></Allow>
                          <Allow need="sales.create"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleExtendContractPlusOne(c)}
                            className="px-3 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 font-semibold text-stone-800"
                          >
                            Extend +1 {c.rate_unit}
                          </button></Allow>
                          {c.status === 'RESERVED' && (
                            <Allow need="sales.create"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCancelContract(c)}
                              className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 font-semibold text-rose-800"
                            >
                              Cancel &amp; Refund Deposit
                            </button></Allow>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: MAINTENANCE SCHEDULES, OVERDUE ALERTS & METER LOGS             */}
      {/* ===================================================================== */}
      {subTab === 'maintenance' && (
        <div className="space-y-4">
          {/* Due / Overdue Service Alert Strip */}
          {reports.maintenance_alerts.filter((a) => a.alert_level !== 'OK').length > 0 && (
            <div className="rounded-[10px] border border-amber-300 bg-amber-50/70 p-4 space-y-2">
              <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-700" />
                Preventive Maintenance &amp; Calibration Alerts
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {reports.maintenance_alerts
                  .filter((a) => a.alert_level !== 'OK')
                  .map((a) => {
                    const eq = equipmentById.get(a.equipment_id);
                    if (!eq) return null;
                    return (
                      <div
                        key={a.equipment_id}
                        className="rounded-lg border border-amber-200 bg-white p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-stone-900 truncate">
                            {eq.name} ({eq.serial_no})
                          </p>
                          <p
                            className={`text-[11px] font-semibold ${
                              a.alert_level === 'OVERDUE' ? 'text-rose-700' : 'text-amber-700'
                            }`}
                          >
                            {a.alert_level}: {a.reason}
                          </p>
                        </div>
                        <Allow need="inventory.adjust"><button
                          type="button"
                          onClick={() => {
                            setMntEqId(eq.id);
                            setMntMeter(String(eq.current_meter_reading));
                            setMntDesc(`Scheduled ${eq.maintenance_interval_meter} ${eq.meter_unit} preventive service`);
                          }}
                          className="px-2.5 py-1 rounded bg-[#292524] text-white text-[11px] font-bold shrink-0"
                        >
                          Log Service
                        </button></Allow>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            {/* Schedule / Complete Maintenance Form */}
            <Allow need="inventory.adjust"><form
              onSubmit={handleSaveMaintenance}
              className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-stone-900 pb-2 border-b border-stone-200">
                Schedule or Post Maintenance Work Order (GL 5235)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-stone-700 mb-1">Equipment Unit *</label>
                  <MazeSelect
                    value={mntEqId}
                    onChange={(e) => {
                      setMntEqId(e.target.value);
                      const eq = equipmentById.get(e.target.value);
                      if (eq) setMntMeter(String(eq.current_meter_reading));
                    }}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    {(data?.equipment || []).map((eq) => (
                      <option key={eq.id} value={eq.id}>
                        [{eq.serial_no}] {eq.name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Service Type</label>
                  <MazeSelect
                    value={mntType}
                    onChange={(e) => setMntType(e.target.value as RentalMaintenanceType)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="PREVENTIVE">PREVENTIVE</option>
                    <option value="REPAIR">REPAIR</option>
                    <option value="CALIBRATION">CALIBRATION</option>
                    <option value="INSPECTION">INSPECTION</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Work Order Status</label>
                  <MazeSelect
                    value={mntStatus}
                    onChange={(e) => setMntStatus(e.target.value as RentalMaintenanceStatus)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="COMPLETED">COMPLETED (Post GL 5235)</option>
                    <option value="IN_PROGRESS">IN PROGRESS (Workshop Hold)</option>
                    <option value="SCHEDULED">SCHEDULED</option>
                  </MazeSelect>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-stone-700 mb-1">Service Scope / Fault Notes *</label>
                <input
                  type="text"
                  required
                  value={mntDesc}
                  onChange={(e) => setMntDesc(e.target.value)}
                  placeholder="e.g. Replace carbon brushes, oil filter & safety chuck calibration"
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Parts (KES)</label>
                  <input
                    type="number"
                    min="0"
                    value={mntPartsKes}
                    onChange={(e) => setMntPartsKes(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Labor (KES)</label>
                  <input
                    type="number"
                    min="0"
                    value={mntLaborKes}
                    onChange={(e) => setMntLaborKes(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Meter Reading</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={mntMeter}
                    onChange={(e) => setMntMeter(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Technician / Vendor</label>
                  <input
                    type="text"
                    value={mntVendor}
                    onChange={(e) => setMntVendor(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Payment</label>
                  <MazeSelect
                    value={mntPayMethod}
                    onChange={(e) => setMntPayMethod(e.target.value as RentalPaymentMethod)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="cash">Cash (1010)</option>
                    <option value="mpesa">M-Pesa (1020)</option>
                    <option value="bank">Bank (1030)</option>
                    <option value="credit">Vendor Payable (2010)</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Service Date</label>
                  <input
                    type="date"
                    value={mntDate}
                    onChange={(e) => setMntDate(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="w-full py-2.5 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] disabled:opacity-50 text-white font-bold"
              >
                {busy ? 'Saving...' : 'Save Maintenance Work Order'}
              </button>
            </form></Allow>

            {/* Quick Meter Logger + Maintenance History */}
            <div className="space-y-4">
              <Allow need="inventory.adjust"><form
                onSubmit={handleLogMeter}
                className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-2.5 text-xs"
              >
                <h3 className="text-sm font-bold text-stone-900">Quick Meter Reading Check</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <MazeSelect
                    value={mtrEqId}
                    onChange={(e) => {
                      setMtrEqId(e.target.value);
                      const eq = equipmentById.get(e.target.value);
                      if (eq) setMtrValue(String(eq.current_meter_reading));
                    }}
                    className="px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    {(data?.equipment || []).map((eq) => (
                      <option key={eq.id} value={eq.id}>
                        {eq.name} ({eq.serial_no})
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    required
                    value={mtrValue}
                    onChange={(e) => setMtrValue(e.target.value)}
                    placeholder="New Meter Reading"
                    className="px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                  <button
                    type="submit"
                    disabled={busy || isReadOnlyRole}
                    className="px-3 py-2 rounded-lg bg-[#292524] hover:bg-stone-800 text-white font-bold"
                  >
                    Log Meter
                  </button>
                </div>
                <input
                  type="text"
                  value={mtrNotes}
                  onChange={(e) => setMtrNotes(e.target.value)}
                  placeholder="Optional inspection or hour-meter note"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200"
                />
              </form></Allow>

              <div className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-2.5 text-xs">
                <h3 className="text-sm font-bold text-stone-900">
                  Maintenance Work Orders ({data?.maintenance_logs.length ?? 0})
                </h3>
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {(data?.maintenance_logs || []).map((m) => {
                    const eq = equipmentById.get(m.equipment_id);
                    return (
                      <div
                        key={m.id}
                        className="rounded-lg border border-stone-200 p-2.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-stone-900">
                            {eq ? `${eq.name} (${eq.serial_no})` : m.equipment_id} ·{' '}
                            <span className="text-[#C2410C]">{m.maintenance_type}</span>
                          </p>
                          <p className="text-stone-600">{m.description}</p>
                          <p className="text-[11px] font-mono text-stone-500">
                            Date: {m.completed_date || m.scheduled_date} · Cost:{' '}
                            {fmtKes(m.total_cost_minor)} · Meter: {m.meter_at_service}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              m.status === 'COMPLETED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {m.status}
                          </span>
                          {!isReadOnlyRole && m.status !== 'COMPLETED' && (
                            <Allow need="inventory.adjust"><button
                              type="button"
                              onClick={() => void handleCompleteMaintenanceRow(m)}
                              className="px-2 py-1 rounded bg-[#0F5132] text-white text-[10px] font-bold"
                            >
                              Mark Done
                            </button></Allow>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {(data?.maintenance_logs.length ?? 0) === 0 && (
                    <p className="text-stone-500 text-center py-4">No maintenance logs recorded yet.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: UTILISATION, RENTAL YIELD, MAINTENANCE COST & POLICIES         */}
      {/* ===================================================================== */}
      {subTab === 'reports' && (
        <div className="space-y-4">
          <div className="rounded-[10px] border border-stone-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-stone-800">Report Window:</span>
              <input
                type="date"
                aria-label="Report start date"
                value={windowStart}
                onChange={(e) => setWindowStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 font-mono"
              />
              <span>to</span>
              <input
                type="date"
                aria-label="Report end date"
                value={windowEnd}
                onChange={(e) => setWindowEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 font-mono"
              />
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#292524] hover:bg-stone-800 text-white font-bold"
            >
              <Download className="w-3.5 h-3.5" />
              Export Reports CSV
            </button>
          </div>

          {/* 1. Fleet Utilisation Report */}
          <section className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-stone-900">1. Equipment Utilisation Report</h3>
            <div className="overflow-x-auto border border-stone-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-stone-50 border-b border-stone-200 text-stone-700">
                  <tr>
                    <th className="py-2 px-3 text-left">Unit &amp; Serial</th>
                    <th className="py-2 px-3 text-left">Status</th>
                    <th className="py-2 px-3 text-right">Contracts</th>
                    <th className="py-2 px-3 text-right">Rented Hours</th>
                    <th className="py-2 px-3 text-right">Meter Logged</th>
                    <th className="py-2 px-3 text-right">Utilisation %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {reports.utilisation.map((row) => (
                    <tr key={row.equipment_id}>
                      <td className="py-2 px-3 font-semibold text-stone-900">
                        {row.name}{' '}
                        <span className="font-mono text-stone-500">({row.serial_no})</span>
                      </td>
                      <td className="py-2 px-3 font-mono">{row.status}</td>
                      <td className="py-2 px-3 text-right font-mono">{row.contract_count}</td>
                      <td className="py-2 px-3 text-right font-mono">{row.rented_hours} hrs</td>
                      <td className="py-2 px-3 text-right font-mono">{row.meter_units_logged}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-[#C2410C]">
                        {row.utilisation_pct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 2. Rental Yield & Asset Return Report */}
          <section className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-stone-900">
              2. Rental Yield &amp; Fixed Asset Carrying Return
            </h3>
            <div className="overflow-x-auto border border-stone-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-stone-50 border-b border-stone-200 text-stone-700">
                  <tr>
                    <th className="py-2 px-3 text-left">Unit</th>
                    <th className="py-2 px-3 text-right">Cost Basis</th>
                    <th className="py-2 px-3 text-right">Accum. Dep</th>
                    <th className="py-2 px-3 text-right">NBV</th>
                    <th className="py-2 px-3 text-right">Hire Rev</th>
                    <th className="py-2 px-3 text-right">Fees + Cons.</th>
                    <th className="py-2 px-3 text-right">Net Operating</th>
                    <th className="py-2 px-3 text-right">Net Yield %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {reports.yield.map((row) => (
                    <tr key={row.equipment_id}>
                      <td className="py-2 px-3 font-semibold text-stone-900">
                        {row.name} <span className="font-mono text-stone-500">({row.serial_no})</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{fmtKes(row.asset_basis_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtKes(row.accumulated_dep_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtKes(row.carrying_amount_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtKes(row.rental_revenue_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono">
                        {fmtKes(row.damage_late_fee_minor + row.consumables_revenue_minor)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                        {fmtKes(row.net_operating_income_minor)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-[#C2410C]">
                        {row.net_yield_pct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3. Maintenance Cost Report */}
          <section className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-stone-900">3. Maintenance Cost Analysis</h3>
            <div className="overflow-x-auto border border-stone-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-stone-50 border-b border-stone-200 text-stone-700">
                  <tr>
                    <th className="py-2 px-3 text-left">Unit</th>
                    <th className="py-2 px-3 text-right">Preventive</th>
                    <th className="py-2 px-3 text-right">Repairs</th>
                    <th className="py-2 px-3 text-right">Parts Cost</th>
                    <th className="py-2 px-3 text-right">Labor Cost</th>
                    <th className="py-2 px-3 text-right">Total Maint</th>
                    <th className="py-2 px-3 text-right">Maint % of Hire</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {reports.maintenance_costs.map((row) => (
                    <tr key={row.equipment_id}>
                      <td className="py-2 px-3 font-semibold text-stone-900">
                        {row.name} <span className="font-mono text-stone-500">({row.serial_no})</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{row.preventive_count}</td>
                      <td className="py-2 px-3 text-right font-mono">{row.repair_count}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtKes(row.parts_cost_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono">{fmtKes(row.labor_cost_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-rose-700">
                        {fmtKes(row.total_maintenance_cost_minor)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {row.maintenance_pct_of_hire_revenue}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 4. Effective-Dated Rental Policy Rules */}
          <section className="rounded-[10px] border border-stone-200 bg-white p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
                <Sliders className="w-4 h-4 text-[#C2410C]" />
                Effective-Dated Rental Policy Rules
              </h3>
              <span className="text-[11px] text-stone-500">
                Verify seed rules before finalizing statutory rates
              </span>
            </div>
            <div className="space-y-2">
              {(data?.policies || []).map((p) => {
                const meta = POLICY_LABELS[p.rule_key];
                const edit = polEdits[p.id];
                if (!edit) return null;
                return (
                  <div
                    key={p.id}
                    className="rounded-lg border border-stone-200 p-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-stone-900">{meta?.label || p.rule_key}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            edit.verification_status === 'VERIFIED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {edit.verification_status}
                        </span>
                      </div>
                      <p className="text-[11px] text-stone-500">
                        Effective from {p.effective_from} · {meta?.unit}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {meta?.kind === 'text' ? (
                        <input
                          type="text"
                          value={edit.text_value}
                          onChange={(e) =>
                            setPolEdits((prev) => ({
                              ...prev,
                              [p.id]: { ...edit, text_value: e.target.value },
                            }))
                          }
                          className="w-24 px-2 py-1 rounded border border-stone-300 font-mono"
                        />
                      ) : (
                        <input
                          type="number"
                          value={edit.value_int}
                          onChange={(e) =>
                            setPolEdits((prev) => ({
                              ...prev,
                              [p.id]: { ...edit, value_int: e.target.value },
                            }))
                          }
                          className="w-24 px-2 py-1 rounded border border-stone-300 font-mono"
                        />
                      )}
                      <MazeSelect
                        value={edit.verification_status}
                        onChange={(e) =>
                          setPolEdits((prev) => ({
                            ...prev,
                            [p.id]: {
                              ...edit,
                              verification_status: e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION',
                            },
                          }))
                        }
                        className="px-2 py-1 rounded border border-stone-300 bg-white text-[11px]"
                      >
                        <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                        <option value="VERIFIED">VERIFIED</option>
                      </MazeSelect>
                      {!isReadOnlyRole && (
                        <Allow need="branches.manage"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSavePolicyRow(p.id)}
                          className="px-2.5 py-1 rounded bg-[#292524] text-white font-bold"
                        >
                          Save
                        </button></Allow>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: RETURN INSPECTION & DEPOSIT LIABILITY SETTLEMENT (2310)        */}
      {/* ===================================================================== */}
      {returnTarget && returnSettlementPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setReturnTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-xl border border-stone-200 bg-white overflow-hidden max-h-[92vh] flex flex-col"
          >
            <div className="px-5 py-3.5 bg-[#292524] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">
                  Return Inspection &amp; Settlement · {returnTarget.contract_no}
                </h3>
                <p className="text-[11px] text-orange-200">
                  {equipmentById.get(returnTarget.equipment_id)?.name} · Customer: {returnTarget.customer_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="p-1.5 rounded-lg text-stone-300 hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <Allow need="sales.create"><form onSubmit={handleReturnSubmit} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Inspector Name</label>
                  <input
                    type="text"
                    value={retInspector}
                    onChange={(e) => setRetInspector(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Return Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    value={retActualAt}
                    onChange={(e) => setRetActualAt(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">
                    Return Meter (Out: {returnTarget.checkout_meter_reading})
                  </label>
                  <input
                    type="number"
                    min={returnTarget.checkout_meter_reading}
                    step="0.1"
                    value={retMeter}
                    onChange={(e) => setRetMeter(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-stone-200 bg-stone-50 p-3 space-y-2">
                <p className="font-bold text-stone-800">Return Condition &amp; Safety Checklist</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(
                    [
                      ['power_test_ok', 'Power / Load Test OK'],
                      ['safety_guards_ok', 'Guards & Shields Intact'],
                      ['cables_hoses_ok', 'Cables & Hoses Safe'],
                      ['accessories_complete', 'Keys / Cases Complete'],
                      ['clean_condition', 'Returned Clean'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(retChecklist[key])}
                        onChange={(e) =>
                          setRetChecklist((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="rounded border-stone-300 text-[#C2410C]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Grade</label>
                  <MazeSelect
                    value={retCondition}
                    onChange={(e) => {
                      const val = e.target.value as RentalConditionGrade;
                      setRetCondition(val);
                      if (val === 'NEEDS_REPAIR') setRetReqMaint(true);
                    }}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 bg-white"
                  >
                    <option value="EXCELLENT">EXCELLENT</option>
                    <option value="GOOD">GOOD</option>
                    <option value="FAIR">FAIR</option>
                    <option value="NEEDS_REPAIR">NEEDS_REPAIR</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Damage Fee (KES)</label>
                  <input
                    type="number"
                    min="0"
                    value={retDamageKes}
                    onChange={(e) => setRetDamageKes(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Cleaning Fee</label>
                  <input
                    type="number"
                    min="0"
                    value={retCleaningKes}
                    onChange={(e) => setRetCleaningKes(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Late Fee (KES)</label>
                  <input
                    type="number"
                    min="0"
                    value={retLateKes}
                    onChange={(e) => setRetLateKes(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-stone-300 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                <input
                  type="text"
                  value={retDamageNotes}
                  onChange={(e) => setRetDamageNotes(e.target.value)}
                  placeholder="Damage / missing accessory notes (optional)"
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-300"
                />
                <MazeSelect
                  value={retSettleMethod}
                  onChange={(e) => setRetSettleMethod(e.target.value as RentalPaymentMethod)}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                >
                  <option value="mpesa">Settle / Refund via M-Pesa (1020)</option>
                  <option value="cash">Settle / Refund via Cash (1010)</option>
                  <option value="bank">Settle / Refund via Bank (1030)</option>
                  <option value="credit">Balance to Customer AR (1100)</option>
                </MazeSelect>
              </div>

              <label className="flex items-center gap-2 font-semibold text-rose-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={retReqMaint}
                  onChange={(e) => setRetReqMaint(e.target.checked)}
                  className="rounded border-stone-300 text-rose-600"
                />
                Hold equipment in MAINTENANCE &amp; auto-open repair work order
              </label>

              {/* Settlement Breakdown */}
              <div className="rounded-lg border border-orange-200 bg-orange-50/70 p-3 space-y-1 font-mono tabular-nums">
                <div className="flex justify-between">
                  <span>Hire Fee + Unsettled Consumables + Damage/Late Fees:</span>
                  <strong>{fmtKes(returnSettlementPreview.total_charges_minor)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Security Deposit Held Liability (2310):</span>
                  <strong>{fmtKes(returnSettlementPreview.deposit_held_minor)}</strong>
                </div>
                <div className="flex justify-between pt-1 border-t border-orange-200 text-sm">
                  <span>
                    {returnSettlementPreview.deposit_refunded_minor > 0
                      ? 'Refund Due to Customer:'
                      : 'Additional Balance to Collect:'}
                  </span>
                  <strong className="text-[#9A3412]">
                    {returnSettlementPreview.deposit_refunded_minor > 0
                      ? fmtKes(returnSettlementPreview.deposit_refunded_minor)
                      : fmtKes(returnSettlementPreview.balance_due_minor)}
                  </strong>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReturnTarget(null)}
                  className="px-4 py-2 rounded-lg border border-stone-200 font-semibold text-stone-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#C2410C] hover:bg-[#9A3412] text-white font-bold"
                >
                  {busy ? 'Posting...' : 'Complete Return & Post Settlement GL'}
                </button>
              </div>
            </form></Allow>
          </div>
        </div>
      )}

      {/* MODAL: ADD CONSUMABLE TO EXISTING CONTRACT */}
      {addConTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setAddConTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-stone-200 bg-white overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#292524] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                Add Consumable · {addConTarget.contract_no}
              </h3>
              <button type="button" onClick={() => setAddConTarget(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <Allow need="sales.create"><form onSubmit={handleAddConsumableToContract} className="p-4 space-y-3 text-xs">
              <MazeSelect
                value={addConSkuId}
                onChange={(e) => setAddConSkuId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
              >
                <option value="">-- Pick Catalog SKU (or enter custom below) --</option>
                {consumableSkuOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {fmtKes(s.sell_price_minor)} ({s.stock_qty} avail)
                  </option>
                ))}
              </MazeSelect>
              {!addConSkuId && (
                <input
                  type="text"
                  value={addConName}
                  onChange={(e) => setAddConName(e.target.value)}
                  placeholder="Consumable name (e.g. 5L Diesel Fuel / Welding Rods)"
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-300"
                />
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={addConQty}
                  onChange={(e) => setAddConQty(e.target.value)}
                  placeholder="Qty"
                  className="px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  value={addConPriceKes}
                  onChange={(e) => setAddConPriceKes(e.target.value)}
                  placeholder="Unit Price KES (optional)"
                  className="px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddConTarget(null)}
                  className="px-3 py-2 rounded-lg border border-stone-200 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#C2410C] text-white font-bold"
                >
                  Add to Contract
                </button>
              </div>
            </form></Allow>
          </div>
        </div>
      )}

      {/* MODAL: LINK OR CAPITALIZE FIXED ASSET */}
      {linkFaEquip && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setLinkFaEquip(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-stone-200 bg-white overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#292524] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                Link Fixed Asset &amp; Depreciation · {linkFaEquip.serial_no}
              </h3>
              <button type="button" onClick={() => setLinkFaEquip(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <Allow need="ledger.post"><form onSubmit={handleLinkFixedAssetSubmit} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-stone-700 mb-1">
                  Link Existing Fixed Asset (or leave blank to capitalize new)
                </label>
                <MazeSelect
                  value={linkExistingFaId}
                  onChange={(e) => setLinkExistingFaId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-300 bg-white"
                >
                  <option value="">-- Capitalize New Fixed Asset (GL 1500) --</option>
                  {(data?.fixed_assets || []).map((fa) => (
                    <option key={fa.id} value={fa.id}>
                      {fa.asset_code || fa.id} · {fa.name} (NBV {fmtKes(fa.carrying_amount_minor)})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              {!linkExistingFaId && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Cost (KES) *</label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={linkCostKes}
                      onChange={(e) => setLinkCostKes(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Useful Life (Months)</label>
                    <input
                      type="number"
                      min="1"
                      value={linkLifeMonths}
                      onChange={(e) => setLinkLifeMonths(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-stone-300 font-mono"
                    />
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setLinkFaEquip(null)}
                  className="px-3 py-2 rounded-lg border border-stone-200 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#C2410C] text-white font-bold"
                >
                  Save Asset Link
                </button>
              </div>
            </form></Allow>
          </div>
        </div>
      )}
    </div>
  );
};
