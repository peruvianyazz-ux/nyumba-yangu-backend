import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  FileText,
  Gauge,
  Grid3X3,
  Home,
  KeyRound,
  Landmark,
  Plus,
  Receipt,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Tag,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import { RealEstateOccupancyBoard } from './RealEstateOccupancyBoard.tsx';
import { RealEstateLandlordStatementPreview } from './RealEstateLandlordStatementPreview.tsx';
import {
  realEstateApi,
  type RealEstateBootstrapResponse,
} from '../../lib/realEstateApi.ts';
import {
  computeRealEstateReports,
  kesToMinorInt,
  minorToKesDisplay,
} from '../../shared/realEstate/engine.ts';
import type {
  ArrearsReminderChannel,
  MaintenanceCategory,
  MaintenanceChargeTo,
  MaintenancePriority,
  RealEstateDepositMovementType,
  RealEstateListingMode,
  RealEstateListingStatus,
  RealEstateMaintenancePaymentMethod,
  RealEstateOccupancyStatus,
  RealEstatePaymentMethod,
  RealEstatePolicyRuleKey,
  RealEstatePolicyVerificationStatus,
  RealEstatePropertyType,
  RealEstateUnitType,
  RealEstateUtilityType,
  ServiceChargeAllocationMethod,
} from '../../shared/realEstate/types.ts';

export type RealEstateSubTab =
  | 'occupancy_board'
  | 'properties'
  | 'leases'
  | 'billing'
  | 'maintenance_landlords'
  | 'reports_tax';

interface RealEstateConsoleProps {
  sessionToken: string;
  businessUid: string;
  shopName?: string;
  isReadOnlyRole?: boolean;
  initialSubTab?: RealEstateSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const PROPERTY_TYPE_OPTIONS: RealEstatePropertyType[] = [
  'RESIDENTIAL',
  'COMMERCIAL',
  'MIXED_USE',
  'LAND',
  'SHORT_STAY',
];

const UNIT_TYPE_OPTIONS: RealEstateUnitType[] = [
  'APARTMENT',
  'STUDIO',
  'BEDSITTER',
  'HOUSE',
  'OFFICE',
  'SHOP_RETAIL',
  'WAREHOUSE',
  'PARKING_BAY',
  'PLOT',
  'COMMON_SPACE',
];

const POLICY_LABELS: Record<
  RealEstatePolicyRuleKey,
  { label: string; unit: string; isText?: boolean; isTax?: boolean }
> = {
  RENTAL_TAX_RESIDENTIAL_BPS: { label: 'Residential Rental Tax Rate', unit: 'bps (100 = 1%)', isTax: true },
  RENTAL_TAX_COMMERCIAL_BPS: { label: 'Commercial Rental Tax / WHT Rate', unit: 'bps (100 = 1%)', isTax: true },
  RENTAL_TAX_ANNUAL_MIN_MINOR: { label: 'Annual Tax Min Threshold', unit: 'minor units (100 = 1 KES)', isTax: true },
  RENTAL_TAX_ANNUAL_MAX_MINOR: { label: 'Annual Tax Max Cap (0 = none)', unit: 'minor units', isTax: true },
  RENTAL_VAT_TAX_TY_CD: { label: 'Default Rent Tax Code (eTIMS)', unit: 'code (D=exempt, B=16%)', isText: true, isTax: true },
  DEFAULT_AGENT_COMMISSION_BPS: { label: 'Default Agent Commission', unit: 'bps (1000 = 10%)' },
  LEASE_EXPIRY_ALERT_DAYS: { label: 'Lease Expiry Alert Lead', unit: 'days' },
  ARREARS_REMINDER_GRACE_DAYS: { label: 'Arrears Reminder Grace', unit: 'days' },
  WATER_RATE_PER_UNIT_MINOR: { label: 'Default Water Rate / m3', unit: 'minor units (100 = 1 KES)' },
  ELECTRICITY_RATE_PER_UNIT_MINOR: { label: 'Default Power Rate / kWh', unit: 'minor units (100 = 1 KES)' },
  DEPOSIT_LIABILITY_ACCOUNT_CODE: { label: 'Deposit Liability Account', unit: 'COA code (2310)', isText: true },
};

const OCC_BADGE: Record<RealEstateOccupancyStatus, string> = {
  VACANT: 'bg-amber-50 text-amber-800 border-amber-200',
  OCCUPIED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  RESERVED: 'bg-sky-50 text-sky-800 border-sky-200',
  MAINTENANCE: 'bg-rose-50 text-rose-800 border-rose-200',
  LISTING_ONLY: 'bg-indigo-50 text-indigo-800 border-indigo-200',
};

function fmtKes(minor: number): string {
  return `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const RealEstateConsole: React.FC<RealEstateConsoleProps> = ({
  sessionToken,
  businessUid,
  shopName,
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<RealEstateSubTab>(initialSubTab || 'occupancy_board');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<RealEstateBootstrapResponse | null>(null);
  const [periodYm, setPeriodYm] = useState(() => new Date().toISOString().slice(0, 7));
  const [previewStatementId, setPreviewStatementId] = useState<string | null>(null);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, requestedNonce]);

  const loadData = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await realEstateApi.bootstrap(sessionToken, { period_ym: periodYm });
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Real Estate ERP', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, periodYm, sessionToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const reports = useMemo(() => {
    if (!data) return null;
    return computeRealEstateReports({
      properties: data.properties,
      units: data.units,
      tenants: data.tenants,
      leases: data.leases,
      invoices: data.invoices,
      payments: data.payments,
      maintenance: data.maintenance_requests,
      policy: data.policy,
      period_ym: periodYm,
      as_of_date: data.as_of_date,
    });
  }, [data, periodYm]);

  // --- Form states: Landlord ---
  const [llName, setLlName] = useState('');
  const [llPhone, setLlPhone] = useState('');
  const [llEmail, setLlEmail] = useState('');
  const [llPayoutMethod, setLlPayoutMethod] = useState<RealEstatePaymentMethod>('bank');
  const [llPayoutAcct, setLlPayoutAcct] = useState('');
  const [llCommPct, setLlCommPct] = useState('10');

  // --- Form states: Property / Sale Listing ---
  const [propName, setPropName] = useState('');
  const [propType, setPropType] = useState<RealEstatePropertyType>('RESIDENTIAL');
  const [propMode, setPropMode] = useState<RealEstateListingMode>('MANAGED_RENTAL');
  const [propLandlordId, setPropLandlordId] = useState('');
  const [propCounty, setPropCounty] = useState('Nairobi');
  const [propTown, setPropTown] = useState('');
  const [propTitleRef, setPropTitleRef] = useState('');
  const [propValuationKes, setPropValuationKes] = useState('0');
  const [propAskingKes, setPropAskingKes] = useState('0');
  const [propListingStatus, setPropListingStatus] = useState<RealEstateListingStatus>('FOR_SALE');
  const [propCommPct, setPropCommPct] = useState('10');

  // --- Form states: Unit / Space ---
  const [unitPropId, setUnitPropId] = useState('');
  const [unitName, setUnitName] = useState('');
  const [unitType, setUnitType] = useState<RealEstateUnitType>('APARTMENT');
  const [unitAreaSqft, setUnitAreaSqft] = useState('850');
  const [unitBedrooms, setUnitBedrooms] = useState('2');
  const [unitRentKes, setUnitRentKes] = useState('35000');
  const [unitSvcKes, setUnitSvcKes] = useState('3000');
  const [unitDepKes, setUnitDepKes] = useState('35000');
  const [unitValKes, setUnitValKes] = useState('0');
  const [unitWaterMeter, setUnitWaterMeter] = useState('');
  const [unitPowerMeter, setUnitPowerMeter] = useState('');

  // --- Form states: Tenant ---
  const [tenName, setTenName] = useState('');
  const [tenPhone, setTenPhone] = useState('');
  const [tenEmail, setTenEmail] = useState('');
  const [tenIdRef, setTenIdRef] = useState('');

  // --- Form states: Lease ---
  const [leaseUnitId, setLeaseUnitId] = useState('');
  const [leaseTenantId, setLeaseTenantId] = useState('');
  const [leaseStart, setLeaseStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaseEnd, setLeaseEnd] = useState(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [leaseBillingDay, setLeaseBillingDay] = useState('5');
  const [leaseRentKes, setLeaseRentKes] = useState('');
  const [leaseSvcKes, setLeaseSvcKes] = useState('');
  const [leaseDepPaidKes, setLeaseDepPaidKes] = useState('');
  const [leaseDepMethod, setLeaseDepMethod] = useState<RealEstatePaymentMethod>('mpesa');

  // --- Form states: Deposit Movement ---
  const [depLeaseId, setDepLeaseId] = useState('');
  const [depType, setDepType] = useState<RealEstateDepositMovementType>('HOLD');
  const [depAmountKes, setDepAmountKes] = useState('');
  const [depMethod, setDepMethod] = useState<RealEstatePaymentMethod>('mpesa');
  const [depInvoiceId, setDepInvoiceId] = useState('');

  // --- Form states: Payment Receipt ---
  const [payInvoiceId, setPayInvoiceId] = useState('');
  const [payAmountKes, setPayAmountKes] = useState('');
  const [payMethod, setPayMethod] = useState<RealEstatePaymentMethod>('mpesa');
  const [payRef, setPayRef] = useState('');

  // --- Form states: Meter Reading ---
  const [mtrUnitId, setMtrUnitId] = useState('');
  const [mtrType, setMtrType] = useState<RealEstateUtilityType>('WATER');
  const [mtrPrev, setMtrPrev] = useState('0');
  const [mtrCurr, setMtrCurr] = useState('');
  const [mtrRateKes, setMtrRateKes] = useState('150');
  const [mtrBillNow, setMtrBillNow] = useState(true);

  // --- Form states: Service Charge Pool ---
  const [scPropId, setScPropId] = useState('');
  const [scDesc, setScDesc] = useState('Security, Garbage & Common Lighting');
  const [scMethod, setScMethod] = useState<ServiceChargeAllocationMethod>('AREA_SQFT');
  const [scTotalKes, setScTotalKes] = useState('30000');

  // --- Form states: Maintenance ---
  const [mntPropId, setMntPropId] = useState('');
  const [mntUnitId, setMntUnitId] = useState('');
  const [mntTitle, setMntTitle] = useState('');
  const [mntCat, setMntCat] = useState<MaintenanceCategory>('PLUMBING');
  const [mntPrio, setMntPrio] = useState<MaintenancePriority>('MEDIUM');
  const [mntChargeTo, setMntChargeTo] = useState<MaintenanceChargeTo>('LANDLORD');
  const [mntVendor, setMntVendor] = useState('');
  const [mntCostKes, setMntCostKes] = useState('0');
  const [mntPayMethod, setMntPayMethod] = useState<RealEstateMaintenancePaymentMethod>('mpesa');
  const [mntCompleteNow, setMntCompleteNow] = useState(false);

  // --- Form states: Landlord Statement ---
  const [lsPropId, setLsPropId] = useState('');
  const [lsCommPct, setLsCommPct] = useState('10');

  // --- Form states: Policy editor ---
  const [polKey, setPolKey] = useState<RealEstatePolicyRuleKey>('RENTAL_TAX_RESIDENTIAL_BPS');
  const [polValInt, setPolValInt] = useState('750');
  const [polTextVal, setPolTextVal] = useState('');
  const [polEffectiveFrom, setPolEffectiveFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [polVerStatus, setPolVerStatus] = useState<RealEstatePolicyVerificationStatus>('VERIFIED');
  const [polNotes, setPolNotes] = useState('');

  useEffect(() => {
    if (!data) return;
    if (!unitPropId && data.properties[0]?.id) setUnitPropId(data.properties[0].id);
    if (!scPropId && data.properties[0]?.id) setScPropId(data.properties[0].id);
    if (!mntPropId && data.properties[0]?.id) setMntPropId(data.properties[0].id);
    if (!lsPropId) {
      const withLl = data.properties.find((p) => p.landlord_id);
      if (withLl) setLsPropId(withLl.id);
    }
    const firstVacant = data.units.find((u) => u.occupancy_status === 'VACANT');
    if (!leaseUnitId && firstVacant) {
      setLeaseUnitId(firstVacant.id);
      setLeaseRentKes(String(minorToKesDisplay(firstVacant.monthly_rent_minor)));
      setLeaseSvcKes(String(minorToKesDisplay(firstVacant.service_charge_minor)));
      setLeaseDepPaidKes(String(minorToKesDisplay(firstVacant.deposit_required_minor)));
    }
    if (!leaseTenantId && data.tenants[0]?.id) setLeaseTenantId(data.tenants[0].id);
    if (!depLeaseId && data.leases[0]?.id) setDepLeaseId(data.leases[0].id);
    if (!mtrUnitId && data.units[0]?.id) setMtrUnitId(data.units[0].id);
  }, [data, depLeaseId, leaseTenantId, leaseUnitId, lsPropId, mntPropId, mtrUnitId, scPropId, unitPropId]);

  const propsById = useMemo(
    () => new Map((data?.properties || []).map((p) => [p.id, p])),
    [data]
  );
  const unitsById = useMemo(
    () => new Map((data?.units || []).map((u) => [u.id, u])),
    [data]
  );
  const tenantsById = useMemo(
    () => new Map((data?.tenants || []).map((t) => [t.id, t])),
    [data]
  );
  const landlordsById = useMemo(
    () => new Map((data?.landlords || []).map((l) => [l.id, l])),
    [data]
  );

  const runAction = async (fn: () => Promise<void>, successMsg: string) => {
    if (isReadOnlyRole) {
      onNotify('Read-only auditor role cannot modify Real Estate records.', 'err');
      return;
    }
    setSaving(true);
    try {
      await fn();
      onNotify(successMsg, 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Operation failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLandlord = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.upsertLandlord(
        {
          full_name: llName,
          phone: llPhone || undefined,
          email: llEmail || undefined,
          payout_method: llPayoutMethod,
          payout_account: llPayoutAcct || undefined,
          default_commission_bps: Math.round(Number(llCommPct || 0) * 100),
        },
        sessionToken
      );
      setLlName('');
      setLlPhone('');
      setLlEmail('');
      setLlPayoutAcct('');
    }, 'Landlord saved');
  };

  const handleSaveProperty = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.upsertProperty(
        {
          name: propName,
          property_type: propType,
          listing_mode: propMode,
          landlord_id: propLandlordId || null,
          county: propCounty || undefined,
          town: propTown || undefined,
          lr_title_ref: propTitleRef || undefined,
          market_value_minor: kesToMinorInt(Number(propValuationKes || 0)),
          asking_price_minor: kesToMinorInt(Number(propAskingKes || 0)),
          listing_status: propMode === 'SALE_LISTING_ONLY' ? propListingStatus : 'NONE',
          default_agent_commission_bps: Math.round(Number(propCommPct || 0) * 100),
        },
        sessionToken
      );
      setPropName('');
      setPropTitleRef('');
    }, propMode === 'SALE_LISTING_ONLY' ? 'Sale listing saved (listings-only)' : 'Property registered');
  };

  const handleSaveUnit = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.upsertUnit(
        {
          property_id: unitPropId,
          unit_name: unitName,
          unit_type: unitType,
          area_sqft: Number(unitAreaSqft || 0),
          bedrooms: Number(unitBedrooms || 0),
          monthly_rent_minor: kesToMinorInt(Number(unitRentKes || 0)),
          service_charge_minor: kesToMinorInt(Number(unitSvcKes || 0)),
          deposit_required_minor: kesToMinorInt(Number(unitDepKes || 0)),
          valuation_minor: kesToMinorInt(Number(unitValKes || 0)),
          meter_water_no: unitWaterMeter || undefined,
          meter_power_no: unitPowerMeter || undefined,
        },
        sessionToken
      );
      setUnitName('');
      setUnitWaterMeter('');
      setUnitPowerMeter('');
    }, 'Unit / space added');
  };

  const handleSaveTenant = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.upsertTenant(
        {
          full_name: tenName,
          phone: tenPhone || undefined,
          email: tenEmail || undefined,
          national_id_ref: tenIdRef || undefined,
        },
        sessionToken
      );
      setTenName('');
      setTenPhone('');
      setTenEmail('');
      setTenIdRef('');
    }, 'Tenant added');
  };

  const handleCreateLease = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.createLease(
        {
          unit_id: leaseUnitId,
          tenant_id: leaseTenantId,
          start_date: leaseStart,
          end_date: leaseEnd,
          billing_day: Number(leaseBillingDay || 1),
          monthly_rent_minor: leaseRentKes ? kesToMinorInt(Number(leaseRentKes)) : undefined,
          service_charge_minor: leaseSvcKes ? kesToMinorInt(Number(leaseSvcKes)) : undefined,
          initial_deposit_paid_minor: leaseDepPaidKes
            ? kesToMinorInt(Number(leaseDepPaidKes))
            : 0,
          deposit_payment_method: leaseDepMethod,
        },
        sessionToken
      );
    }, 'Lease activated and security deposit recorded');
  };

  const handleDepositMovement = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.recordDepositMovement(
        {
          lease_id: depLeaseId,
          movement_type: depType,
          amount_minor: kesToMinorInt(Number(depAmountKes || 0)),
          payment_method: depMethod,
          invoice_id: depType === 'APPLY_TO_INVOICE' ? depInvoiceId || undefined : undefined,
        },
        sessionToken
      );
      setDepAmountKes('');
    }, 'Deposit liability movement posted (2310)');
  };

  const handleRunMonthlyRentJob = () => {
    void runAction(async () => {
      await realEstateApi.triggerRentInvoicingJob(
        { period_ym: periodYm, run_now: true, respect_billing_day: false },
        sessionToken
      );
    }, `Monthly rent invoicing job queued & executed for ${periodYm}`);
  };

  const handleRecordPayment = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.recordPayment(
        {
          invoice_id: payInvoiceId,
          amount_minor: kesToMinorInt(Number(payAmountKes || 0)),
          payment_method: payMethod,
          payment_reference: payRef || undefined,
        },
        sessionToken
      );
      setPayAmountKes('');
      setPayRef('');
    }, 'Rent payment receipt posted');
  };

  const handleRecordMeter = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.recordMeterReading(
        {
          unit_id: mtrUnitId,
          utility_type: mtrType,
          period_ym: periodYm,
          previous_reading: Number(mtrPrev || 0),
          current_reading: Number(mtrCurr || 0),
          rate_per_unit_minor: kesToMinorInt(Number(mtrRateKes || 0)),
          bill_now: mtrBillNow,
        },
        sessionToken
      );
      setMtrCurr('');
    }, mtrBillNow ? 'Meter reading recorded & billed to tenant' : 'Meter reading recorded');
  };

  const handleAllocateServiceCharge = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.allocateServiceCharge(
        {
          property_id: scPropId,
          period_ym: periodYm,
          description: scDesc,
          allocation_method: scMethod,
          total_pool_minor: kesToMinorInt(Number(scTotalKes || 0)),
        },
        sessionToken
      );
    }, 'Service charge pool allocated & billed');
  };

  const handleSendReminder = (invoiceId: string, channel: ArrearsReminderChannel) => {
    void runAction(async () => {
      await realEstateApi.sendArrearsReminder({ invoice_id: invoiceId, channel }, sessionToken);
    }, `Arrears reminder queued via ${channel}`);
  };

  const handleSaveMaintenance = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.upsertMaintenance(
        {
          property_id: mntPropId,
          unit_id: mntUnitId || null,
          title: mntTitle,
          category: mntCat,
          priority: mntPrio,
          charge_to: mntChargeTo,
          vendor_name: mntVendor || undefined,
          actual_cost_minor: kesToMinorInt(Number(mntCostKes || 0)),
          payment_method: mntPayMethod,
          status: mntCompleteNow ? 'COMPLETED' : 'OPEN',
        },
        sessionToken
      );
      setMntTitle('');
      setMntCostKes('0');
    }, mntCompleteNow ? 'Maintenance completed & expense journal posted (5235)' : 'Maintenance request logged');
  };

  const handleGenerateLandlordStatement = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.generateLandlordStatement(
        {
          property_id: lsPropId,
          period_ym: periodYm,
          commission_bps: Math.round(Number(lsCommPct || 0) * 100),
        },
        sessionToken
      );
    }, 'Landlord statement posted with agent commission');
  };

  const handleAssessTax = (postToLedger: boolean) => {
    void runAction(async () => {
      await realEstateApi.assessRentalIncomeTax(
        { period_ym: periodYm, post_to_ledger: postToLedger },
        sessionToken
      );
    }, postToLedger ? 'Rental income tax assessed & accrued to ledger' : 'Rental income tax assessment saved');
  };

  const handleSavePolicy = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await realEstateApi.upsertPolicyRule(
        {
          rule_key: polKey,
          value_int: Number(polValInt || 0),
          text_value: POLICY_LABELS[polKey].isText ? polTextVal : undefined,
          effective_from: polEffectiveFrom,
          verification_status: polVerStatus,
          notes: polNotes || undefined,
        },
        sessionToken
      );
      setPolNotes('');
    }, `Saved effective-dated rule ${polKey}`);
  };

  const openInvoices = useMemo(
    () => (data?.invoices || []).filter((i) => i.status !== 'PAID' && i.status !== 'VOID'),
    [data]
  );

  const saleListingProperties = useMemo(
    () =>
      (data?.properties || []).filter(
        (p) => p.listing_mode === 'SALE_LISTING_ONLY' || p.listing_mode === 'MIXED'
      ),
    [data]
  );

  const tabs: Array<{ id: RealEstateSubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'occupancy_board', label: 'Occupancy Board', icon: Grid3X3 },
    { id: 'properties', label: 'Properties, Units & Listings', icon: Building2 },
    { id: 'leases', label: 'Tenants, Leases & Deposits', icon: KeyRound },
    { id: 'billing', label: 'Rent Jobs, Meters & Arrears', icon: Receipt },
    { id: 'maintenance_landlords', label: 'Maintenance & Landlords', icon: Wrench },
    { id: 'reports_tax', label: 'NOI, Yield, Occupancy & Tax', icon: BarChart3 },
  ];

  return (
    <section className="space-y-4">
      {/* Header & KPI Ribbon */}
      <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 via-white to-slate-50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#0F5132] text-white flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  Real Estate &amp; Property Management ERP
                </h2>
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold uppercase">
                  {shopName || businessUid}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Properties &amp; units, leases, deposit liabilities (2310), job-automated rent billing, meters, service charges, maintenance, landlord statements &amp; NOI/yield/tax.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={periodYm}
              onChange={(e) => setPeriodYm(e.target.value)}
              aria-label="Accounting Period"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
            />
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">Occupancy Rate</p>
            <p className="text-base font-bold text-emerald-800 font-mono">
              {reports?.totals.occupancy_rate_pct ?? 0}%
            </p>
            <p className="text-[11px] text-slate-500">
              {reports?.totals.occupied_units_count ?? 0} / {reports?.totals.rentable_units_count ?? 0} units
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">Deposits Held (2310)</p>
            <p className="text-base font-bold text-slate-900 font-mono">
              {fmtKes(reports?.totals.deposits_held_minor ?? 0)}
            </p>
            <p className="text-[11px] text-slate-500">Refundable liability</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">Open Arrears</p>
            <p className="text-base font-bold text-rose-700 font-mono">
              {fmtKes(reports?.totals.total_arrears_minor ?? 0)}
            </p>
            <p className="text-[11px] text-slate-500">
              {reports?.arrears.length ?? 0} open invoices
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">NOI ({periodYm})</p>
            <p className="text-base font-bold text-emerald-900 font-mono">
              {fmtKes(reports?.totals.net_operating_income_minor ?? 0)}
            </p>
            <p className="text-[11px] text-slate-500">
              Net Yield {reports?.totals.net_rental_yield_pct ?? 0}%
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">Lease Expiry Alerts</p>
            <p className="text-base font-bold text-amber-700 font-mono">
              {(reports?.totals.expiring_leases_count ?? 0) + (reports?.totals.expired_leases_count ?? 0)}
            </p>
            <p className="text-[11px] text-slate-500">
              {reports?.totals.expired_leases_count ?? 0} expired · {reports?.totals.expiring_leases_count ?? 0} soon
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">Sale Listings Only</p>
            <p className="text-base font-bold text-indigo-800 font-mono">
              {reports?.totals.sale_listings_count ?? 0}
            </p>
            <p className="text-[11px] text-slate-500">No sale ledger posting</p>
          </div>
        </div>

        {/* Sub-tab switcher */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#0F5132] text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 0: VISUAL OCCUPANCY & UNIT BOARD */}
      {subTab === 'occupancy_board' && (
        <RealEstateOccupancyBoard
          properties={data?.properties || []}
          units={data?.units || []}
          leases={data?.leases || []}
          tenants={data?.tenants || []}
          invoices={data?.invoices || []}
          leaseExpiryAlertDays={data?.policy.lease_expiry_alert_days ?? 60}
          isReadOnlyRole={isReadOnlyRole}
          onStartLeaseForUnit={(u) => {
            setLeaseUnitId(u.id);
            setLeaseRentKes(String(minorToKesDisplay(u.monthly_rent_minor)));
            setLeaseSvcKes(String(minorToKesDisplay(u.service_charge_minor)));
            setLeaseDepPaidKes(String(minorToKesDisplay(u.deposit_required_minor)));
            setSubTab('leases');
          }}
          onCollectInvoiceForUnit={(inv) => {
            setPayInvoiceId(inv.id);
            setPayAmountKes(String(minorToKesDisplay(inv.balance_minor)));
            setSubTab('billing');
          }}
          onSendSmsReminder={(invId) => handleSendReminder(invId, 'SMS')}
          onLogMeterForUnit={(u) => {
            setMtrUnitId(u.id);
            setSubTab('billing');
          }}
          onLogMaintenanceForUnit={(u) => {
            setMntPropId(u.property_id);
            setMntUnitId(u.id);
            setSubTab('maintenance_landlords');
          }}
          onManageProperties={() => setSubTab('properties')}
        />
      )}

      {/* TAB 1: PROPERTIES, UNITS & LISTINGS */}
      {subTab === 'properties' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Landlord Register Form */}
            <Allow need="ledger.post"><form onSubmit={handleSaveLandlord} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#0F5132]" />
                Register Landlord / Property Owner
              </h3>
              <input
                type="text"
                required
                placeholder="Landlord Full Name"
                value={llName}
                onChange={(e) => setLlName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Phone (07...)"
                  value={llPhone}
                  onChange={(e) => setLlPhone(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={llEmail}
                  onChange={(e) => setLlEmail(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <MazeSelect
                  value={llPayoutMethod}
                  onChange={(e) => setLlPayoutMethod(e.target.value as RealEstatePaymentMethod)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="bank">Bank</option>
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                </MazeSelect>
                <input
                  type="text"
                  placeholder="Payout Account / Till"
                  value={llPayoutAcct}
                  onChange={(e) => setLlPayoutAcct(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  placeholder="Comm %"
                  value={llCommPct}
                  onChange={(e) => setLlCommPct(e.target.value)}
                  title="Default Agent Commission %"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-emerald-900 text-white font-bold"
              >
                Save Landlord ({data?.landlords.length ?? 0})
              </button>
            </form></Allow>

            {/* Property / Sale Listing Register Form */}
            <Allow need="ledger.post"><form onSubmit={handleSaveProperty} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-[#0F5132]" />
                Register Property / Sale Listing
              </h3>
              <input
                type="text"
                required
                placeholder="Property / Building / Estate Name"
                value={propName}
                onChange={(e) => setPropName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={propType}
                  onChange={(e) => setPropType(e.target.value as RealEstatePropertyType)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  {PROPERTY_TYPE_OPTIONS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={propMode}
                  onChange={(e) => setPropMode(e.target.value as RealEstateListingMode)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="MANAGED_RENTAL">Managed Rental</option>
                  <option value="MIXED">Mixed (Rental + Listing)</option>
                  <option value="SALE_LISTING_ONLY">For Sale (Listings Only)</option>
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={propLandlordId}
                  onChange={(e) => setPropLandlordId(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="">Self-Owned / Agency</option>
                  {(data?.landlords || []).map((l) => (
                    <option key={l.id} value={l.id}>{l.full_name}</option>
                  ))}
                </MazeSelect>
                <input
                  type="text"
                  placeholder="LR / Title Ref"
                  value={propTitleRef}
                  onChange={(e) => setPropTitleRef(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="County"
                  value={propCounty}
                  onChange={(e) => setPropCounty(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Town / Estate"
                  value={propTown}
                  onChange={(e) => setPropTown(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="number"
                  step="0.5"
                  placeholder="Agent %"
                  value={propCommPct}
                  onChange={(e) => setPropCommPct(e.target.value)}
                  title="Agent Commission %"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="number"
                  min="0"
                  placeholder="Valuation (KES)"
                  value={propValuationKes}
                  onChange={(e) => setPropValuationKes(e.target.value)}
                  title="Market Valuation KES (for Rental Yield)"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                {propMode !== 'MANAGED_RENTAL' ? (
                  <input
                    type="number"
                    min="0"
                    placeholder="Asking Price (KES)"
                    value={propAskingKes}
                    onChange={(e) => setPropAskingKes(e.target.value)}
                    title="Listing Asking Price KES"
                    className="px-2.5 py-2 rounded-lg border border-indigo-300 bg-indigo-50/40 font-mono"
                  />
                ) : (
                  <div className="px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[11px] text-slate-500 flex items-center">
                    Rental asset register
                  </div>
                )}
              </div>
              {propMode !== 'MANAGED_RENTAL' && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5">
                  <span>Listings-only mode: no sales ledger journals posted.</span>
                  <MazeSelect
                    value={propListingStatus}
                    onChange={(e) => setPropListingStatus(e.target.value as RealEstateListingStatus)}
                    className="px-1.5 py-0.5 rounded border border-indigo-300 bg-white font-semibold"
                  >
                    <option value="FOR_SALE">FOR_SALE</option>
                    <option value="UNDER_OFFER">UNDER_OFFER</option>
                    <option value="SOLD_OFFLINE">SOLD_OFFLINE</option>
                    <option value="WITHDRAWN">WITHDRAWN</option>
                  </MazeSelect>
                </div>
              )}
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-emerald-900 text-white font-bold"
              >
                Save Property ({data?.properties.length ?? 0})
              </button>
            </form></Allow>

            {/* Unit / Space Register Form */}
            <Allow need="ledger.post"><form onSubmit={handleSaveUnit} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Home className="w-4 h-4 text-[#0F5132]" />
                Add Unit / Space to Property
              </h3>
              <MazeSelect
                required
                value={unitPropId}
                onChange={(e) => setUnitPropId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              >
                <option value="">Select Property...</option>
                {(data?.properties || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.listing_mode})
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Unit Name (e.g. A101, Shop 4)"
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <MazeSelect
                  value={unitType}
                  onChange={(e) => setUnitType(e.target.value as RealEstateUnitType)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  {UNIT_TYPE_OPTIONS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min="0"
                  placeholder="Rent KES"
                  value={unitRentKes}
                  onChange={(e) => setUnitRentKes(e.target.value)}
                  title="Monthly Rent KES"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Svc Chg KES"
                  value={unitSvcKes}
                  onChange={(e) => setUnitSvcKes(e.target.value)}
                  title="Monthly Service Charge KES"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Deposit KES"
                  value={unitDepKes}
                  onChange={(e) => setUnitDepKes(e.target.value)}
                  title="Security Deposit Required KES"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min="0"
                  placeholder="Area sq ft"
                  value={unitAreaSqft}
                  onChange={(e) => setUnitAreaSqft(e.target.value)}
                  title="Area (sq ft)"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Beds"
                  value={unitBedrooms}
                  onChange={(e) => setUnitBedrooms(e.target.value)}
                  title="Bedrooms"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Value KES"
                  value={unitValKes}
                  onChange={(e) => setUnitValKes(e.target.value)}
                  title="Unit Valuation KES"
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Water Meter No"
                  value={unitWaterMeter}
                  onChange={(e) => setUnitWaterMeter(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Power Meter No"
                  value={unitPowerMeter}
                  onChange={(e) => setUnitPowerMeter(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <button
                type="submit"
                disabled={saving || !unitPropId}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-emerald-900 disabled:opacity-50 text-white font-bold"
              >
                Add Unit / Space ({data?.units.length ?? 0})
              </button>
            </form></Allow>
          </div>

          {/* Registered Properties & Estates */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Property Register ({data?.properties.length ?? 0})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Property</th>
                    <th className="py-2 pr-3">Mode</th>
                    <th className="py-2 pr-3">Type &amp; Location</th>
                    <th className="py-2 pr-3">Landlord / Owner</th>
                    <th className="py-2 pr-3 text-right">Units</th>
                    <th className="py-2 pr-3 text-right">Valuation / Asking</th>
                    <th className="py-2 text-right">Agent %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.properties || []).map((p) => {
                    const unitCount = (data?.units || []).filter((u) => u.property_id === p.id).length;
                    const landlord = p.landlord_id ? landlordsById.get(p.landlord_id) : undefined;
                    return (
                      <tr key={p.id}>
                        <td className="py-2 pr-3 font-semibold text-slate-900">
                          {p.name}{' '}
                          <span className="text-slate-400 font-mono">({p.property_code})</span>
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              p.listing_mode === 'SALE_LISTING_ONLY'
                                ? 'bg-indigo-100 text-indigo-900'
                                : p.listing_mode === 'MIXED'
                                  ? 'bg-sky-100 text-sky-900'
                                  : 'bg-emerald-100 text-emerald-900'
                            }`}
                          >
                            {p.listing_mode}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-slate-600">
                          {p.property_type} · {p.county || 'Kenya'}
                          {p.town ? ` (${p.town})` : ''}
                          {p.lr_title_ref ? ` · ${p.lr_title_ref}` : ''}
                        </td>
                        <td className="py-2 pr-3 text-slate-700">
                          {landlord?.full_name || 'Self-Owned / Agency'}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">{unitCount}</td>
                        <td className="py-2 pr-3 text-right font-mono">
                          {p.listing_mode === 'SALE_LISTING_ONLY'
                            ? `${fmtKes(p.asking_price_minor)} (List)`
                            : fmtKes(p.market_value_minor)}
                        </td>
                        <td className="py-2 text-right font-mono">
                          {(p.default_agent_commission_bps / 100).toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                  {(data?.properties || []).length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-5 text-center text-slate-500">
                        No properties registered yet. Add a managed rental or sale-only listing above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Units & Spaces Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Units &amp; Spaces Register ({data?.units.length ?? 0})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Unit</th>
                    <th className="py-2 pr-3">Property</th>
                    <th className="py-2 pr-3">Type / Area</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3 text-right">Monthly Rent</th>
                    <th className="py-2 pr-3 text-right">Service Charge</th>
                    <th className="py-2 pr-3 text-right">Deposit Req</th>
                    <th className="py-2">Meters</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.units || []).map((u) => {
                    const prop = propsById.get(u.property_id);
                    return (
                      <tr key={u.id}>
                        <td className="py-2 pr-3 font-semibold text-slate-900">
                          {u.unit_name} <span className="text-slate-400 font-mono">({u.unit_code})</span>
                        </td>
                        <td className="py-2 pr-3 text-slate-700">{prop?.name || u.property_id}</td>
                        <td className="py-2 pr-3 text-slate-600">
                          {u.unit_type} · {u.area_sqft} sqft
                        </td>
                        <td className="py-2 pr-3">
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${OCC_BADGE[u.occupancy_status]}`}>
                            {u.occupancy_status}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">{fmtKes(u.monthly_rent_minor)}</td>
                        <td className="py-2 pr-3 text-right font-mono">{fmtKes(u.service_charge_minor)}</td>
                        <td className="py-2 pr-3 text-right font-mono">{fmtKes(u.deposit_required_minor)}</td>
                        <td className="py-2 text-slate-500 font-mono">
                          {[u.meter_water_no && `W:${u.meter_water_no}`, u.meter_power_no && `P:${u.meter_power_no}`]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                      </tr>
                    );
                  })}
                  {(data?.units || []).length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-slate-500">
                        No units registered yet. Add a property and its units above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Sale Listings Only Panel */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/35 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-indigo-950 flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-indigo-700" />
                Property Sale Listings (Listings Only — No Sale Ledger / Conveyancing Posting)
              </h3>
              <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-900 text-[10px] font-bold">
                {saleListingProperties.length} listings
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
              {saleListingProperties.map((p) => (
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
                  <p className="font-mono font-bold text-indigo-800">
                    Asking: {fmtKes(p.asking_price_minor)}
                  </p>
                  {p.lr_title_ref && (
                    <p className="text-[11px] text-slate-500 font-mono">Title Ref: {p.lr_title_ref}</p>
                  )}
                </div>
              ))}
              {saleListingProperties.length === 0 && (
                <p className="text-xs text-slate-600 col-span-3">
                  Register a property with mode &ldquo;For Sale (Listings Only)&rdquo; above to showcase properties for sale without posting conveyancing journals.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TENANTS, LEASES & DEPOSITS */}
      {subTab === 'leases' && (
        <div className="space-y-4">
          {/* Lease Expiry Alerts Banner */}
          {(reports?.lease_expiry_alerts.length ?? 0) > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                <CalendarClock className="w-4 h-4" />
                Lease Expiry Alerts (Lead window: {data?.policy.lease_expiry_alert_days ?? 60} days)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {reports!.lease_expiry_alerts.map((al) => (
                  <div key={al.lease_id} className="rounded-lg border border-amber-200 bg-white p-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900">
                        {al.tenant_name} · {al.unit_name}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        {al.property_name} · Ends {al.end_date}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        al.severity === 'EXPIRED'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {al.severity === 'EXPIRED'
                        ? `Expired ${Math.abs(al.days_remaining)}d ago`
                        : `${al.days_remaining}d left`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Tenant Form */}
            <Allow need="ledger.post"><form onSubmit={handleSaveTenant} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#0F5132]" />
                Add Tenant
              </h3>
              <input
                type="text"
                required
                placeholder="Tenant Full Name"
                value={tenName}
                onChange={(e) => setTenName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <input
                type="text"
                placeholder="Phone Number (for SMS reminders)"
                value={tenPhone}
                onChange={(e) => setTenPhone(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <input
                type="email"
                placeholder="Email"
                value={tenEmail}
                onChange={(e) => setTenEmail(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <input
                type="text"
                placeholder="ID / Passport Ref"
                value={tenIdRef}
                onChange={(e) => setTenIdRef(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-emerald-900 text-white font-bold"
              >
                Save Tenant ({data?.tenants.length ?? 0})
              </button>
            </form></Allow>

            {/* Lease Creation Form */}
            <Allow need="ledger.post"><form onSubmit={handleCreateLease} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-[#0F5132]" />
                Activate Lease Agreement
              </h3>
              <MazeSelect
                required
                value={leaseUnitId}
                onChange={(e) => {
                  const uid = e.target.value;
                  setLeaseUnitId(uid);
                  const u = unitsById.get(uid);
                  if (u) {
                    setLeaseRentKes(String(minorToKesDisplay(u.monthly_rent_minor)));
                    setLeaseSvcKes(String(minorToKesDisplay(u.service_charge_minor)));
                    setLeaseDepPaidKes(String(minorToKesDisplay(u.deposit_required_minor)));
                  }
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              >
                <option value="">Select Vacant Unit...</option>
                {(data?.units || [])
                  .filter((u) => u.occupancy_status !== 'OCCUPIED' && u.occupancy_status !== 'LISTING_ONLY')
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {propsById.get(u.property_id)?.name} — {u.unit_name} ({fmtKes(u.monthly_rent_minor)})
                    </option>
                  ))}
              </MazeSelect>
              <MazeSelect
                required
                value={leaseTenantId}
                onChange={(e) => setLeaseTenantId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              >
                <option value="">Select Tenant...</option>
                {(data?.tenants || []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name} {t.phone ? `(${t.phone})` : ''}
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="date"
                  required
                  value={leaseStart}
                  onChange={(e) => setLeaseStart(e.target.value)}
                  title="Lease Start Date"
                  className="px-2 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="date"
                  required
                  value={leaseEnd}
                  onChange={(e) => setLeaseEnd(e.target.value)}
                  title="Lease End Date"
                  className="px-2 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={leaseBillingDay}
                  onChange={(e) => setLeaseBillingDay(e.target.value)}
                  title="Monthly Billing Day (1-28)"
                  className="px-2 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min="0"
                  placeholder="Rent KES"
                  value={leaseRentKes}
                  onChange={(e) => setLeaseRentKes(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Svc KES"
                  value={leaseSvcKes}
                  onChange={(e) => setLeaseSvcKes(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Deposit Paid KES"
                  value={leaseDepPaidKes}
                  onChange={(e) => setLeaseDepPaidKes(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div className="flex items-center gap-2">
                <MazeSelect
                  value={leaseDepMethod}
                  onChange={(e) => setLeaseDepMethod(e.target.value as RealEstatePaymentMethod)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                >
                  <option value="mpesa">M-Pesa Deposit</option>
                  <option value="bank">Bank Deposit</option>
                  <option value="cash">Cash Deposit</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={saving || !leaseUnitId || !leaseTenantId}
                  className="flex-1 py-2 rounded-lg bg-[#0F5132] hover:bg-emerald-900 disabled:opacity-50 text-white font-bold"
                >
                  Activate Lease
                </button>
              </div>
            </form></Allow>

            {/* Security Deposit Liability (2310) Controls */}
            <Allow need="ledger.post"><form onSubmit={handleDepositMovement} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Wallet className="w-4 h-4 text-[#0F5132]" />
                Security Deposits Held (Liability 2310)
              </h3>
              <MazeSelect
                required
                value={depLeaseId}
                onChange={(e) => setDepLeaseId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              >
                <option value="">Select Lease...</option>
                {(data?.leases || []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.lease_no} · {tenantsById.get(l.tenant_id)?.full_name} (Held: {fmtKes(l.deposit_held_minor)})
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={depType}
                  onChange={(e) => setDepType(e.target.value as RealEstateDepositMovementType)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="HOLD">Hold Deposit (+2310)</option>
                  <option value="APPLY_TO_INVOICE">Apply to Invoice Arrears</option>
                  <option value="APPLY_TO_DAMAGE">Apply to Damage Recovery</option>
                  <option value="REFUND">Refund Deposit (-2310)</option>
                </MazeSelect>
                <MazeSelect
                  value={depMethod}
                  onChange={(e) => setDepMethod(e.target.value as RealEstatePaymentMethod)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="bank">Bank</option>
                  <option value="cash">Cash</option>
                </MazeSelect>
              </div>
              {depType === 'APPLY_TO_INVOICE' && (
                <MazeSelect
                  required
                  value={depInvoiceId}
                  onChange={(e) => setDepInvoiceId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
                >
                  <option value="">Select Open Invoice...</option>
                  {openInvoices
                    .filter((i) => !depLeaseId || i.lease_id === depLeaseId)
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.invoice_no} · Bal {fmtKes(i.balance_minor)}
                      </option>
                    ))}
                </MazeSelect>
              )}
              <input
                type="number"
                required
                min="1"
                placeholder="Amount (KES)"
                value={depAmountKes}
                onChange={(e) => setDepAmountKes(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
              />
              <button
                type="submit"
                disabled={saving || !depLeaseId}
                className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold"
              >
                Post Deposit Movement (2310)
              </button>
            </form></Allow>
          </div>

          {/* Active & Historical Leases Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">Lease Agreements ({data?.leases.length ?? 0})</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Lease #</th>
                    <th className="py-2 pr-3">Tenant</th>
                    <th className="py-2 pr-3">Property / Unit</th>
                    <th className="py-2 pr-3">Term</th>
                    <th className="py-2 pr-3 text-right">Rent + Svc</th>
                    <th className="py-2 pr-3 text-right">Deposit Held (2310)</th>
                    <th className="py-2 pr-3">Last Billed</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.leases || []).map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 pr-3 font-mono font-bold text-slate-900">{l.lease_no}</td>
                      <td className="py-2 pr-3">{tenantsById.get(l.tenant_id)?.full_name || l.tenant_id}</td>
                      <td className="py-2 pr-3">
                        {propsById.get(l.property_id)?.name} · {unitsById.get(l.unit_id)?.unit_name}
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600">
                        {l.start_date} → {l.end_date}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {fmtKes(l.monthly_rent_minor + l.service_charge_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono font-bold text-emerald-800">
                        {fmtKes(l.deposit_held_minor)}
                      </td>
                      <td className="py-2 pr-3 font-mono">{l.last_billed_period_ym || '—'}</td>
                      <td className="py-2 pr-3">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-bold">
                          {l.status}
                        </span>
                      </td>
                      <td className="py-2">
                        {l.status === 'ACTIVE' && (
                          <Allow need="ledger.post"><button
                            type="button"
                            onClick={() =>
                              void runAction(async () => {
                                await realEstateApi.terminateLease(l.id, 'TERMINATED', sessionToken);
                              }, `Lease ${l.lease_no} terminated & unit vacated`)
                            }
                            className="px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold"
                          >
                            Terminate
                          </button></Allow>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {/* Tenants Directory & Security Deposit Ledger (2310) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Tenants Register ({data?.tenants.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs max-h-64 overflow-y-auto">
                {(data?.tenants || []).map((t) => {
                  const activeCount = (data?.leases || []).filter(
                    (l) => l.tenant_id === t.id && l.status === 'ACTIVE'
                  ).length;
                  return (
                    <div key={t.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">
                          {t.full_name}{' '}
                          <span className="font-mono text-[11px] text-slate-400">({t.tenant_code})</span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {[t.phone, t.email, t.national_id_ref && `ID:${t.national_id_ref}`]
                            .filter(Boolean)
                            .join(' · ') || 'No contact metadata'}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-700">
                        {activeCount} active lease{activeCount === 1 ? '' : 's'}
                      </span>
                    </div>
                  );
                })}
                {(data?.tenants || []).length === 0 && (
                  <p className="py-4 text-center text-slate-500">No tenants registered yet.</p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Deposit Liability Ledger (2310 · {data?.deposit_movements.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs max-h-64 overflow-y-auto">
                {(data?.deposit_movements || []).slice(0, 15).map((dm) => {
                  const lease = (data?.leases || []).find((l) => l.id === dm.lease_id);
                  const tenant = lease ? tenantsById.get(lease.tenant_id) : undefined;
                  return (
                    <div key={dm.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">
                          {dm.movement_type}{' '}
                          <span className="font-mono text-[11px] text-slate-500">
                            · {lease?.lease_no || dm.lease_id}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {tenant?.full_name || 'Tenant'} · {dm.entry_date} · {dm.payment_method.toUpperCase()}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-bold ${
                          dm.movement_type === 'HOLD' ? 'text-emerald-800' : 'text-amber-800'
                        }`}
                      >
                        {dm.movement_type === 'HOLD' ? '+' : '-'}
                        {fmtKes(dm.amount_minor)}
                      </span>
                    </div>
                  );
                })}
                {(data?.deposit_movements || []).length === 0 && (
                  <p className="py-4 text-center text-slate-500">
                    No deposit liability movements recorded yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: RENT JOBS, METERS, SERVICE CHARGE & ARREARS */}
      {subTab === 'billing' && (
        <div className="space-y-4">
          {/* Automated Monthly Rent Invoicing Job Bar & Queue History */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-[#0F5132]" />
                  Automated Monthly Rent Invoicing (`jobs` table)
                </h3>
                <p className="text-xs text-slate-600">
                  Queues a `real_estate_rent_invoicing` job for {periodYm}, generates idempotent invoices for all unbilled active leases, and posts balanced AR/Revenue journals.
                </p>
              </div>
              <Allow need="ledger.post"><button
                type="button"
                disabled={saving}
                onClick={handleRunMonthlyRentJob}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F5132] hover:bg-emerald-900 disabled:opacity-50 text-white text-xs font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                Run {periodYm} Rent Invoicing Job
              </button></Allow>
            </div>
            {(data?.rent_jobs || []).length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-emerald-200/70 text-[11px]">
                {(data?.rent_jobs || []).slice(0, 4).map((job) => (
                  <div
                    key={job.id}
                    className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 flex items-center gap-2"
                  >
                    <span className="font-mono font-bold text-slate-800">{job.type}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                        job.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-900'
                          : job.status === 'failed' || job.status === 'dead_letter'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {job.status}
                    </span>
                    <span className="text-slate-500 font-mono">
                      {(job.completed_at || job.next_run_at || job.created_at).slice(0, 16)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Payment Collection Form */}
            <Allow need="ledger.post"><form onSubmit={handleRecordPayment} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Receipt className="w-4 h-4 text-[#0F5132]" />
                Collect Rent / Utility Payment
              </h3>
              <MazeSelect
                required
                value={payInvoiceId}
                onChange={(e) => {
                  const id = e.target.value;
                  setPayInvoiceId(id);
                  const inv = openInvoices.find((i) => i.id === id);
                  if (inv) setPayAmountKes(String(minorToKesDisplay(inv.balance_minor)));
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              >
                <option value="">Select Open Invoice...</option>
                {openInvoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.invoice_no} · {tenantsById.get(i.tenant_id)?.full_name} · Bal {fmtKes(i.balance_minor)}
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="number"
                  required
                  min="1"
                  step="0.01"
                  placeholder="Amount KES"
                  value={payAmountKes}
                  onChange={(e) => setPayAmountKes(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <MazeSelect
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as RealEstatePaymentMethod)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="bank">Bank</option>
                  <option value="cash">Cash</option>
                </MazeSelect>
              </div>
              <input
                type="text"
                placeholder="M-Pesa / Bank Reference"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <button
                type="submit"
                disabled={saving || !payInvoiceId}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-emerald-900 disabled:opacity-50 text-white font-bold"
              >
                Post Rent Receipt
              </button>
            </form></Allow>

            {/* Meter Reading Utility Billing */}
            <Allow need="ledger.post"><form onSubmit={handleRecordMeter} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Gauge className="w-4 h-4 text-[#0F5132]" />
                Utility Billing from Meter Readings
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  required
                  value={mtrUnitId}
                  onChange={(e) => setMtrUnitId(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="">Select Unit...</option>
                  {(data?.units || []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {propsById.get(u.property_id)?.name} · {u.unit_name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={mtrType}
                  onChange={(e) => setMtrType(e.target.value as RealEstateUtilityType)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="WATER">WATER</option>
                  <option value="ELECTRICITY">ELECTRICITY</option>
                  <option value="GAS">GAS</option>
                  <option value="OTHER">OTHER</option>
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min="0"
                  placeholder="Prev Reading"
                  value={mtrPrev}
                  onChange={(e) => setMtrPrev(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  required
                  min="0"
                  placeholder="Curr Reading"
                  value={mtrCurr}
                  onChange={(e) => setMtrCurr(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Rate KES/unit"
                  value={mtrRateKes}
                  onChange={(e) => setMtrRateKes(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={mtrBillNow}
                  onChange={(e) => setMtrBillNow(e.target.checked)}
                />
                <span>Bill consumption immediately to active tenant invoice</span>
              </label>
              <button
                type="submit"
                disabled={saving || !mtrUnitId}
                className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold"
              >
                Save Meter Reading
              </button>
            </form></Allow>

            {/* Service Charge Pool Allocator */}
            <Allow need="ledger.post"><form onSubmit={handleAllocateServiceCharge} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Sliders className="w-4 h-4 text-[#0F5132]" />
                Service Charge Pool Allocation
              </h3>
              <MazeSelect
                required
                value={scPropId}
                onChange={(e) => setScPropId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              >
                <option value="">Select Property...</option>
                {(data?.properties || [])
                  .filter((p) => p.listing_mode !== 'SALE_LISTING_ONLY')
                  .map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
              </MazeSelect>
              <input
                type="text"
                required
                placeholder="Description (e.g. Estate Security & Lighting)"
                value={scDesc}
                onChange={(e) => setScDesc(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={scMethod}
                  onChange={(e) => setScMethod(e.target.value as ServiceChargeAllocationMethod)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="AREA_SQFT">Pro-Rata by Sq Ft</option>
                  <option value="EQUAL">Equal Split Across Units</option>
                  <option value="FIXED_UNIT">Weighted by Unit Svc Chg</option>
                </MazeSelect>
                <input
                  type="number"
                  required
                  min="1"
                  placeholder="Total Pool KES"
                  value={scTotalKes}
                  onChange={(e) => setScTotalKes(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={saving || !scPropId}
                className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold"
              >
                Allocate &amp; Bill Service Charge
              </button>
            </form></Allow>
          </div>

          {/* Arrears Tracking & Reminders */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-rose-600" />
                Arrears Tracking &amp; Reminders ({reports?.arrears.length ?? 0} open)
              </h3>
              <span className="text-xs font-mono font-bold text-rose-700">
                Total Outstanding: {fmtKes(reports?.totals.total_arrears_minor ?? 0)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Invoice</th>
                    <th className="py-2 pr-3">Tenant</th>
                    <th className="py-2 pr-3">Unit</th>
                    <th className="py-2 pr-3">Due Date</th>
                    <th className="py-2 pr-3">Aging Bucket</th>
                    <th className="py-2 pr-3 text-right">Balance</th>
                    <th className="py-2">Send Reminder</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(reports?.arrears || []).map((a) => (
                    <tr key={a.invoice_id}>
                      <td className="py-2 pr-3 font-mono font-bold">{a.invoice_no}</td>
                      <td className="py-2 pr-3">{a.tenant_name}</td>
                      <td className="py-2 pr-3">{a.property_name} · {a.unit_name}</td>
                      <td className="py-2 pr-3 font-mono">{a.due_date}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            a.days_overdue > 0
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          {a.bucket} ({a.days_overdue}d)
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right font-mono font-bold text-rose-700">
                        {fmtKes(a.balance_minor)}
                      </td>
                      <td className="py-2 flex flex-wrap items-center gap-1.5">
                        <Allow need="ledger.post"><button
                          type="button"
                          onClick={() => handleSendReminder(a.invoice_id, 'SMS')}
                          className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-50 font-semibold"
                        >
                          SMS Job
                        </button></Allow>
                        <Allow need="ledger.post"><button
                          type="button"
                          onClick={() => handleSendReminder(a.invoice_id, 'WHATSAPP')}
                          className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-50 font-semibold"
                        >
                          WhatsApp
                        </button></Allow>
                        <Allow need="ledger.post"><button
                          type="button"
                          onClick={() => handleSendReminder(a.invoice_id, 'EMAIL')}
                          className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-50 font-semibold"
                        >
                          Email Job
                        </button></Allow>
                      </td>
                    </tr>
                  ))}
                  {(reports?.arrears || []).length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No open arrears. Run monthly rent invoicing or bill meters above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Meter Readings Log & Service Charge / Reminder History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Utility Meter Readings ({data?.meter_readings.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs max-h-64 overflow-y-auto">
                {(data?.meter_readings || []).slice(0, 15).map((m) => {
                  const unit = unitsById.get(m.unit_id);
                  return (
                    <div key={m.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">
                          {unit?.unit_name || m.unit_id} · {m.utility_type} ({m.period_ym})
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {m.previous_reading} → {m.current_reading} ({m.consumption_units} units) ·{' '}
                          {fmtKes(m.total_charge_minor)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                          {m.status}
                        </span>
                        {m.status === 'RECORDED' && !isReadOnlyRole && (
                          <Allow need="ledger.post"><button
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              void runAction(async () => {
                                await realEstateApi.billMeterReading(m.id, undefined, sessionToken);
                              }, `Billed ${m.utility_type} reading to tenant invoice`)
                            }
                            className="px-2 py-1 rounded bg-[#0F5132] text-white text-[11px] font-semibold"
                          >
                            Bill Tenant
                          </button></Allow>
                        )}
                      </div>
                    </div>
                  );
                })}
                {(data?.meter_readings || []).length === 0 && (
                  <p className="py-4 text-center text-slate-500">No meter readings recorded yet.</p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Service Charge Allocations ({data?.service_charge_pools.length ?? 0})
                </h3>
                <div className="divide-y divide-slate-100 text-xs max-h-32 overflow-y-auto">
                  {(data?.service_charge_pools || []).slice(0, 8).map((sc) => (
                    <div key={sc.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">{sc.description}</p>
                        <p className="text-[11px] text-slate-500">
                          {propsById.get(sc.property_id)?.name || sc.property_id} · {sc.allocation_method} ·{' '}
                          {sc.allocated_units_count} units
                        </p>
                      </div>
                      <span className="font-mono font-bold text-slate-900">
                        {fmtKes(sc.total_pool_minor)}
                      </span>
                    </div>
                  ))}
                  {(data?.service_charge_pools || []).length === 0 && (
                    <p className="py-2 text-slate-500">No service charge pools allocated yet.</p>
                  )}
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">
                  Dispatched Arrears Reminders ({data?.reminders.length ?? 0})
                </h3>
                <div className="divide-y divide-slate-100 text-xs max-h-32 overflow-y-auto">
                  {(data?.reminders || []).slice(0, 8).map((rem) => (
                    <div key={rem.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 truncate">
                          {rem.channel} → {rem.recipient || tenantsById.get(rem.tenant_id)?.full_name}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {rem.sent_at.slice(0, 16)} · Bal {fmtKes(rem.balance_at_send_minor)}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 text-[10px] font-bold">
                        SENT
                      </span>
                    </div>
                  ))}
                  {(data?.reminders || []).length === 0 && (
                    <p className="py-2 text-slate-500">No arrears reminders dispatched yet.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: MAINTENANCE & LANDLORD STATEMENTS */}
      {subTab === 'maintenance_landlords' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Maintenance Request Form */}
            <Allow need="ledger.post"><form onSubmit={handleSaveMaintenance} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Wrench className="w-4 h-4 text-[#0F5132]" />
                Log / Complete Property Maintenance Request
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  required
                  value={mntPropId}
                  onChange={(e) => setMntPropId(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="">Select Property...</option>
                  {(data?.properties || []).map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={mntUnitId}
                  onChange={(e) => setMntUnitId(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="">Common Area / Whole Property</option>
                  {(data?.units || [])
                    .filter((u) => !mntPropId || u.property_id === mntPropId)
                    .map((u) => (
                      <option key={u.id} value={u.id}>{u.unit_name}</option>
                    ))}
                </MazeSelect>
              </div>
              <input
                type="text"
                required
                placeholder="Work Order Title (e.g. Borehole pump repair)"
                value={mntTitle}
                onChange={(e) => setMntTitle(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <MazeSelect
                  value={mntCat}
                  onChange={(e) => setMntCat(e.target.value as MaintenanceCategory)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="PLUMBING">PLUMBING</option>
                  <option value="ELECTRICAL">ELECTRICAL</option>
                  <option value="STRUCTURAL">STRUCTURAL</option>
                  <option value="PAINTING">PAINTING</option>
                  <option value="SECURITY">SECURITY</option>
                  <option value="CLEANING">CLEANING</option>
                  <option value="APPLIANCE">APPLIANCE</option>
                  <option value="OTHER">OTHER</option>
                </MazeSelect>
                <MazeSelect
                  value={mntPrio}
                  onChange={(e) => setMntPrio(e.target.value as MaintenancePriority)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="URGENT">URGENT</option>
                </MazeSelect>
                <MazeSelect
                  value={mntChargeTo}
                  onChange={(e) => setMntChargeTo(e.target.value as MaintenanceChargeTo)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="LANDLORD">Deduct from Landlord</option>
                  <option value="TENANT">Recover from Tenant</option>
                  <option value="MANAGEMENT">Management Opex</option>
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Contractor / Vendor"
                  value={mntVendor}
                  onChange={(e) => setMntVendor(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Cost KES"
                  value={mntCostKes}
                  onChange={(e) => setMntCostKes(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
                <MazeSelect
                  value={mntPayMethod}
                  onChange={(e) => setMntPayMethod(e.target.value as RealEstateMaintenancePaymentMethod)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="bank">Bank</option>
                  <option value="cash">Cash</option>
                  <option value="credit">Vendor Payable (AP)</option>
                </MazeSelect>
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={mntCompleteNow}
                  onChange={(e) => setMntCompleteNow(e.target.checked)}
                />
                <span>Mark COMPLETED now &amp; post Maintenance Journal (5235)</span>
              </label>
              <button
                type="submit"
                disabled={saving || !mntPropId}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-emerald-900 disabled:opacity-50 text-white font-bold"
              >
                Save Maintenance Work Order
              </button>
            </form></Allow>

            {/* Generate Landlord Statement with Agent Commission */}
            <Allow need="ledger.post"><form onSubmit={handleGenerateLandlordStatement} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[#0F5132]" />
                Generate Landlord Statement &amp; Agent Commission ({periodYm})
              </h3>
              <MazeSelect
                required
                value={lsPropId}
                onChange={(e) => setLsPropId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              >
                <option value="">Select Landlord-Managed Property...</option>
                {(data?.properties || [])
                  .filter((p) => Boolean(p.landlord_id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({landlordsById.get(p.landlord_id!)?.full_name || 'Landlord'})
                    </option>
                  ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  readOnly
                  value={`Period: ${periodYm}`}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 font-mono"
                />
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  placeholder="Agent Commission %"
                  value={lsCommPct}
                  onChange={(e) => setLsCommPct(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <p className="text-[11px] text-slate-600">
                Aggregates collected rent, deducts unbilled landlord maintenance (5235), recognizes Agent Commission Revenue (4028), and books net remittance to Landlord Payable (2210).
              </p>
              <button
                type="submit"
                disabled={saving || !lsPropId}
                className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold"
              >
                Generate &amp; Post Landlord Statement
              </button>
            </form></Allow>
          </div>

          {/* Landlord Statements Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">
              Landlord Statements ({data?.landlord_statements.length ?? 0})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Stmt #</th>
                    <th className="py-2 pr-3">Landlord / Property</th>
                    <th className="py-2 pr-3">Period</th>
                    <th className="py-2 pr-3 text-right">Gross Rent</th>
                    <th className="py-2 pr-3 text-right">Maint Ded</th>
                    <th className="py-2 pr-3 text-right">Agent Comm (4028)</th>
                    <th className="py-2 pr-3 text-right">Net Payable (2210)</th>
                    <th className="py-2">Status / Payout</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.landlord_statements || []).map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 pr-3 font-mono font-bold">{s.statement_no}</td>
                      <td className="py-2 pr-3">
                        {landlordsById.get(s.landlord_id)?.full_name} · {propsById.get(s.property_id)?.name}
                      </td>
                      <td className="py-2 pr-3 font-mono">{s.period_ym}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtKes(s.gross_rent_collected_minor)}</td>
                      <td className="py-2 pr-3 text-right font-mono text-rose-700">
                        -{fmtKes(s.maintenance_deduction_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-emerald-800">
                        {fmtKes(s.agent_commission_minor)} ({(s.commission_bps / 100).toFixed(1)}%)
                      </td>
                      <td className="py-2 pr-3 text-right font-mono font-bold">
                        {fmtKes(s.net_payable_minor)}
                      </td>
                      <td className="py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewStatementId((prev) => (prev === s.id ? null : s.id))
                            }
                            className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                          >
                            {previewStatementId === s.id ? 'Hide' : 'Preview'}
                          </button>
                          {s.status === 'SETTLED' ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                              SETTLED ({s.settlement_method})
                            </span>
                          ) : (
                            <Allow need="ledger.post"><button
                              type="button"
                              onClick={() =>
                                void runAction(async () => {
                                  await realEstateApi.settleLandlordStatement(
                                    s.id,
                                    { settlement_method: 'bank', settlement_reference: `PAY_${s.statement_no}` },
                                    sessionToken
                                  );
                                }, `Remittance settled for ${s.statement_no}`)
                              }
                              className="px-2 py-1 rounded bg-[#0F5132] text-white font-semibold"
                            >
                              Settle Bank Payout
                            </button></Allow>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {previewStatementId && (() => {
              const stmt = (data?.landlord_statements || []).find(
                (item) => item.id === previewStatementId
              );
              if (!stmt) return null;
              return (
                <RealEstateLandlordStatementPreview
                  statement={stmt}
                  landlord={landlordsById.get(stmt.landlord_id)}
                  property={propsById.get(stmt.property_id)}
                  agencyName={shopName}
                  onClose={() => setPreviewStatementId(null)}
                />
              );
            })()}
          </div>

          {/* Maintenance Log Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">
              Maintenance Work Orders ({data?.maintenance_requests.length ?? 0})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Ticket</th>
                    <th className="py-2 pr-3">Property / Unit</th>
                    <th className="py-2 pr-3">Issue</th>
                    <th className="py-2 pr-3">Charge To</th>
                    <th className="py-2 pr-3 text-right">Cost</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.maintenance_requests || []).map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 pr-3 font-mono font-bold">{m.request_no}</td>
                      <td className="py-2 pr-3">
                        {propsById.get(m.property_id)?.name}{' '}
                        {m.unit_id ? `· ${unitsById.get(m.unit_id)?.unit_name}` : ''}
                      </td>
                      <td className="py-2 pr-3">{m.title} ({m.category})</td>
                      <td className="py-2 pr-3 font-semibold">{m.charge_to}</td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtKes(m.actual_cost_minor)}</td>
                      <td className="py-2 pr-3">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-bold">
                          {m.status}
                        </span>
                      </td>
                      <td className="py-2">
                        {m.status !== 'COMPLETED' && m.status !== 'CANCELLED' && (
                          <Allow need="ledger.post"><button
                            type="button"
                            onClick={() =>
                              void runAction(async () => {
                                await realEstateApi.upsertMaintenance(
                                  {
                                    id: m.id,
                                    status: 'COMPLETED',
                                    actual_cost_minor: m.actual_cost_minor || m.estimated_cost_minor,
                                  },
                                  sessionToken
                                );
                              }, `Completed ${m.request_no}`)
                            }
                            className="px-2 py-1 rounded border border-emerald-300 text-emerald-800 hover:bg-emerald-50 font-semibold"
                          >
                            Complete
                          </button></Allow>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: NOI, YIELD, OCCUPANCY, CONFIGURABLE RENTAL TAX & POLICIES */}
      {subTab === 'reports_tax' && (
        <div className="space-y-4">
          {/* Property Performance Table: NOI, Rental Yield, Occupancy */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Landmark className="w-4 h-4 text-[#0F5132]" />
              Net Operating Income (NOI), Rental Yield &amp; Occupancy ({periodYm})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">Property</th>
                    <th className="py-2 pr-3 text-right">Occupancy</th>
                    <th className="py-2 pr-3 text-right">Valuation</th>
                    <th className="py-2 pr-3 text-right">Gross Op Inc</th>
                    <th className="py-2 pr-3 text-right">Maint Opex</th>
                    <th className="py-2 pr-3 text-right">NOI ({periodYm})</th>
                    <th className="py-2 pr-3 text-right">Gross Yield</th>
                    <th className="py-2 text-right">Net Yield</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(reports?.properties || []).map((r) => (
                    <tr key={r.property_id}>
                      <td className="py-2 pr-3 font-semibold text-slate-900">
                        {r.property_name}{' '}
                        <span className="text-[10px] text-slate-500">({r.listing_mode})</span>
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {r.occupancy_rate_pct}% ({r.occupied_units_count}/{r.rentable_units_count})
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{fmtKes(r.valuation_minor)}</td>
                      <td className="py-2 pr-3 text-right font-mono">
                        {fmtKes(r.invoiced_rent_minor + r.invoiced_service_utility_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-rose-700">
                        {fmtKes(r.maintenance_expense_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono font-bold text-emerald-800">
                        {fmtKes(r.noi_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{r.gross_rental_yield_pct}%</td>
                      <td className="py-2 text-right font-mono font-bold">{r.net_rental_yield_pct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Configurable Rental Income Tax & Effective-Dated Policy Rules */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Configurable Rental Income Tax ({periodYm})
                </h3>
                {reports?.tax_preview.verification_status === 'NEEDS_VERIFICATION' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                    <ShieldAlert className="w-3 h-3" />
                    NEEDS_VERIFICATION
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                    <CheckCircle2 className="w-3 h-3" />
                    VERIFIED
                  </span>
                )}
              </div>

              {reports?.tax_preview.needs_verification_warning && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{reports.tax_preview.needs_verification_warning}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 font-mono">
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                  <p className="text-[10px] text-slate-500">Residential Rent ({reports?.tax_preview.residential_rate_bps ?? 0} bps)</p>
                  <p className="font-bold text-slate-900">{fmtKes(reports?.tax_preview.residential_rent_minor ?? 0)}</p>
                  <p className="text-[11px] text-emerald-800">Tax: {fmtKes(reports?.tax_preview.residential_tax_minor ?? 0)}</p>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50">
                  <p className="text-[10px] text-slate-500">Commercial Rent ({reports?.tax_preview.commercial_rate_bps ?? 0} bps)</p>
                  <p className="font-bold text-slate-900">{fmtKes(reports?.tax_preview.commercial_rent_minor ?? 0)}</p>
                  <p className="text-[11px] text-emerald-800">Tax: {fmtKes(reports?.tax_preview.commercial_tax_minor ?? 0)}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="font-mono font-bold text-sm text-slate-900">
                  Total Rental Tax: {fmtKes(reports?.tax_preview.total_tax_minor ?? 0)}
                </div>
                <div className="flex gap-2">
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={saving}
                    onClick={() => handleAssessTax(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold"
                  >
                    Save Assessment
                  </button></Allow>
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={saving || (reports?.tax_preview.total_tax_minor ?? 0) <= 0}
                    onClick={() => handleAssessTax(true)}
                    className="px-3 py-1.5 rounded-lg bg-[#0F5132] hover:bg-emerald-900 disabled:opacity-50 text-white font-bold"
                  >
                    Accrue Tax (5245/2130)
                  </button></Allow>
                </div>
              </div>
            </div>

            {/* Effective-Dated Policy & Tax Rules Editor */}
            <Allow need="ledger.post"><form onSubmit={handleSavePolicy} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Sliders className="w-4 h-4 text-[#0F5132]" />
                Effective-Dated Policy &amp; Tax Rules (DB Rows)
              </h3>
              <MazeSelect
                value={polKey}
                onChange={(e) => {
                  const k = e.target.value as RealEstatePolicyRuleKey;
                  setPolKey(k);
                  const cur = data?.policy_rules.find((r) => r.rule_key === k);
                  if (cur) {
                    setPolValInt(String(cur.value_int));
                    setPolTextVal(cur.text_value || '');
                    setPolVerStatus(cur.verification_status);
                  }
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              >
                {(Object.keys(POLICY_LABELS) as RealEstatePolicyRuleKey[]).map((k) => (
                  <option key={k} value={k}>
                    {POLICY_LABELS[k].label} ({POLICY_LABELS[k].unit}) [{data?.policy.rule_statuses[k] || 'NEEDS_VERIFICATION'}]
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {POLICY_LABELS[polKey].isText ? (
                  <input
                    type="text"
                    placeholder="Text Value"
                    value={polTextVal}
                    onChange={(e) => setPolTextVal(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                ) : (
                  <input
                    type="number"
                    min="0"
                    placeholder="Value Int"
                    value={polValInt}
                    onChange={(e) => setPolValInt(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                )}
                <input
                  type="date"
                  value={polEffectiveFrom}
                  onChange={(e) => setPolEffectiveFrom(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-slate-300"
                />
                <MazeSelect
                  value={polVerStatus}
                  onChange={(e) => setPolVerStatus(e.target.value as RealEstatePolicyVerificationStatus)}
                  className="px-2 py-2 rounded-lg border border-slate-300 font-semibold"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
              </div>
              <input
                type="text"
                placeholder="Verification Note / Reference"
                value={polNotes}
                onChange={(e) => setPolNotes(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold"
              >
                Save Effective-Dated Rule
              </button>
            </form></Allow>
          </div>

          {/* Active Policy Rules & Statutory Tax Assessments Audit */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Effective-Dated Policy &amp; Rental Tax Rules ({data?.policy_rules.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs max-h-64 overflow-y-auto">
                {(data?.policy_rules || []).map((rule) => (
                  <div key={rule.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-mono font-bold text-slate-900">{rule.rule_key}</p>
                      <p className="text-[11px] text-slate-500">
                        From {rule.effective_from} · Value:{' '}
                        <strong className="font-mono text-slate-800">
                          {rule.text_value || rule.value_int}
                        </strong>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          rule.verification_status === 'VERIFIED'
                            ? 'bg-emerald-100 text-emerald-900'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {rule.verification_status}
                      </span>
                      <Allow need="ledger.post"><button
                        type="button"
                        onClick={() => {
                          setPolKey(rule.rule_key);
                          setPolValInt(String(rule.value_int));
                          setPolTextVal(rule.text_value || '');
                          setPolEffectiveFrom(rule.effective_from);
                          setPolVerStatus(rule.verification_status);
                        }}
                        className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 font-semibold"
                      >
                        Edit
                      </button></Allow>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Saved Rental Tax Assessments ({data?.tax_assessments.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs max-h-64 overflow-y-auto">
                {(data?.tax_assessments || []).map((ta) => (
                  <div key={ta.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-mono font-bold text-slate-900">
                        Period {ta.period_ym} · {fmtKes(ta.total_tax_minor)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Res {fmtKes(ta.residential_tax_minor)} · Com {fmtKes(ta.commercial_tax_minor)} ·{' '}
                        {ta.posted_to_ledger ? 'Posted (5245/2130)' : 'Preview / Saved'}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        ta.verification_status === 'VERIFIED'
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {ta.verification_status}
                    </span>
                  </div>
                ))}
                {(data?.tax_assessments || []).length === 0 && (
                  <p className="py-4 text-center text-slate-500">
                    No tax assessments saved yet. Verify tax rates above and run assessment.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
