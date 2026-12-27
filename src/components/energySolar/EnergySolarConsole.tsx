import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  Flame,
  Fuel,
  Gauge,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Unlock,
  Wrench,
} from 'lucide-react';
import { energySolarApi } from '../../lib/energySolarApi.ts';
import {
  computePaybackRoiLcoe,
  computeSolarBomQuoteTotals,
  kesToMinorInt,
  minorToKesDisplay,
} from '../../shared/energySolar/engine.ts';
import type {
  EnergyEquipmentType,
  EnergyLicenceCategory,
  EnergyLcoeAssumptions,
  EnergyMaintenanceFrequency,
  EnergyPaymentMethod,
  EnergyPolicyRuleKey,
  EnergyPolicyVerificationStatus,
  EnergyRegulatorAuthority,
  EnergySolarBootstrapPayload,
  EnergyVisitPaymentMethod,
  EnergyWarrantyResolutionType,
  FuelGrade,
  LpgSizeKg,
  LpgTransactionType,
  SolarBomComponentType,
  SolarQuoteBomLineInput,
  SolarSystemType,
} from '../../shared/energySolar/types.ts';

export type EnergySolarSubTab =
  | 'overview_licences'
  | 'quotes_projects'
  | 'equipment_maintenance'
  | 'payg_arrears'
  | 'lpg_fuel'
  | 'calculators';

interface EnergySolarConsoleProps {
  sessionToken?: string | null;
  shopName?: string;
  isReadOnlyRole?: boolean;
  initialSubTab?: EnergySolarSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtKesInt = (kes: number): string =>
  `KES ${Math.round(kes).toLocaleString('en-KE')}`;

export const EnergySolarConsole: React.FC<EnergySolarConsoleProps> = ({
  sessionToken,
  shopName,
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<EnergySolarSubTab>(
    initialSubTab || 'quotes_projects'
  );
  const [data, setData] = useState<EnergySolarBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, requestedNonce]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await energySolarApi.bootstrap(sessionToken);
      setData(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load Energy & Solar ERP console.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // --- Quote BOM Builder State ---
  const [qtCustomer, setQtCustomer] = useState('');
  const [qtPhone, setQtPhone] = useState('');
  const [qtSite, setQtSite] = useState('');
  const [qtSysType, setQtSysType] = useState<SolarSystemType>('HYBRID');
  const [qtLabourKes, setQtLabourKes] = useState('28000');
  const [qtDiscountKes, setQtDiscountKes] = useState('0');
  const [qtApplyVat, setQtApplyVat] = useState(false);
  const [bomDraft, setBomDraft] = useState<
    Array<{
      component_type: SolarBomComponentType;
      item_name: string;
      brand_model: string;
      rated_wp: string;
      inverter_kva: string;
      battery_kwh: string;
      voltage_v: string;
      chemistry: string;
      mppt_spec: string;
      warranty_months: string;
      qty: string;
      unit_cost_kes: string;
      unit_price_kes: string;
    }>
  >([
    {
      component_type: 'PANEL',
      item_name: 'Monocrystalline Half-Cut Solar Panel 550W',
      brand_model: 'Jinko / JA Solar 550Wp',
      rated_wp: '550',
      inverter_kva: '0',
      battery_kwh: '0',
      voltage_v: '42',
      chemistry: 'Mono-PERC',
      mppt_spec: '',
      warranty_months: '144',
      qty: '8',
      unit_cost_kes: '11500',
      unit_price_kes: '15500',
    },
    {
      component_type: 'INVERTER',
      item_name: '5kVA / 48V Hybrid MPPT Inverter',
      brand_model: 'Deye / Sunsynk 5kW',
      rated_wp: '0',
      inverter_kva: '5',
      battery_kwh: '0',
      voltage_v: '48',
      chemistry: '',
      mppt_spec: 'Dual MPPT 150-425V',
      warranty_months: '60',
      qty: '1',
      unit_cost_kes: '92000',
      unit_price_kes: '125000',
    },
    {
      component_type: 'BATTERY',
      item_name: '5.12kWh 51.2V LiFePO4 Lithium Battery',
      brand_model: 'Dyness / Pylontech 100Ah',
      rated_wp: '0',
      inverter_kva: '0',
      battery_kwh: '5.12',
      voltage_v: '51',
      chemistry: 'LiFePO4',
      mppt_spec: '',
      warranty_months: '84',
      qty: '1',
      unit_cost_kes: '118000',
      unit_price_kes: '158000',
    },
  ]);

  const quotePreview = useMemo(() => {
    try {
      const inputs: SolarQuoteBomLineInput[] = bomDraft.map((row) => ({
        component_type: row.component_type,
        item_name: row.item_name || 'Component',
        brand_model: row.brand_model || null,
        rated_wp: Number(row.rated_wp || 0),
        inverter_kva: Number(row.inverter_kva || 0),
        battery_kwh: Number(row.battery_kwh || 0),
        voltage_v: Number(row.voltage_v || 0),
        chemistry: row.chemistry || null,
        mppt_spec: row.mppt_spec || null,
        warranty_months: Number(row.warranty_months || 12),
        qty: Math.max(1, Number(row.qty || 1)),
        unit_cost_minor: kesToMinorInt(Number(row.unit_cost_kes || 0)),
        unit_price_minor: kesToMinorInt(Number(row.unit_price_kes || 0)),
      }));
      return computeSolarBomQuoteTotals({
        bom_lines: inputs,
        labour_minor: kesToMinorInt(Number(qtLabourKes || 0)),
        discount_minor: kesToMinorInt(Number(qtDiscountKes || 0)),
        solar_vat_rate_bps: qtApplyVat
          ? data?.resolved_policy.energy_solar_vat_rate_bps || 0
          : 0,
      });
    } catch {
      return null;
    }
  }, [bomDraft, qtLabourKes, qtDiscountKes, qtApplyVat, data?.resolved_policy]);

  // --- Labour Log State ---
  const [labProjId, setLabProjId] = useState('');
  const [labTech, setLabTech] = useState('');
  const [labDesc, setLabDesc] = useState('Roof mounting & DC string wiring');
  const [labHours, setLabHours] = useState('8');
  const [labRateKes, setLabRateKes] = useState('950');

  // --- Equipment & Warranty State ---
  const [eqSerial, setEqSerial] = useState('');
  const [eqType, setEqType] = useState<EnergyEquipmentType>('INVERTER');
  const [eqBrand, setEqBrand] = useState('');
  const [eqSpec, setEqSpec] = useState('');
  const [eqCustomer, setEqCustomer] = useState('');
  const [eqWarrantyMonths, setEqWarrantyMonths] = useState('60');
  const [eqCommissionDate, setEqCommissionDate] = useState(
    new Date().toISOString().slice(0, 10)
  );

  // Warranty claim state
  const [clmEquipId, setClmEquipId] = useState('');
  const [clmIssue, setClmIssue] = useState('');
  const [clmResolution, setClmResolution] = useState<EnergyWarrantyResolutionType>('REPLACE');
  const [clmCostKes, setClmCostKes] = useState('0');

  // Maintenance Contract state
  const [mcSite, setMcSite] = useState('');
  const [mcCustomer, setMcCustomer] = useState('');
  const [mcFreq, setMcFreq] = useState<EnergyMaintenanceFrequency>('QUARTERLY');
  const [mcFeeKes, setMcFeeKes] = useState('8500');
  const [mcSlaHours, setMcSlaHours] = useState('24');

  // Maintenance visit state
  const [vsContractId, setVsContractId] = useState('');
  const [vsTech, setVsTech] = useState('');
  const [vsFindings, setVsFindings] = useState('PV strings cleaned, inverter firmware checked');
  const [vsKwh, setVsKwh] = useState('18.4 kWh/day');
  const [vsPayMethod, setVsPayMethod] = useState<EnergyVisitPaymentMethod>('mpesa');

  // --- PAYG & Arrears State ---
  const [pgCustomer, setPgCustomer] = useState('');
  const [pgPhone, setPgPhone] = useState('');
  const [pgSerial, setPgSerial] = useState('');
  const [pgLockId, setPgLockId] = useState('');
  const [pgPrincipalKes, setPgPrincipalKes] = useState('45000');
  const [pgDepositKes, setPgDepositKes] = useState('9000');
  const [pgCostKes, setPgCostKes] = useState('31000');
  const [pgCount, setPgCount] = useState('12');
  const [pgIntervalDays, setPgIntervalDays] = useState('30');
  const [pgStartDate, setPgStartDate] = useState(new Date().toISOString().slice(0, 10));

  const [pgPayPlanId, setPgPayPlanId] = useState('');
  const [pgPayAmtKes, setPgPayAmtKes] = useState('3000');
  const [pgPayMethod, setPgPayMethod] = useState<EnergyPaymentMethod>('mpesa');
  const [pgPayRef, setPgPayRef] = useState('');
  const [arrearsAsOfDate, setArrearsAsOfDate] = useState(
    new Date().toISOString().slice(0, 10)
  );

  // --- LPG & Fuel State ---
  const [lpgBrand, setLpgBrand] = useState('K-Gas');
  const [lpgSize, setLpgSize] = useState<LpgSizeKg>('13KG');
  const [lpgFullQty, setLpgFullQty] = useState('40');
  const [lpgEmptyQty, setLpgEmptyQty] = useState('12');
  const [lpgDepositKes, setLpgDepositKes] = useState('3500');
  const [lpgRefillKes, setLpgRefillKes] = useState('3100');
  const [lpgCostKes, setLpgCostKes] = useState('2650');

  const [lpgTxCylId, setLpgTxCylId] = useState('');
  const [lpgTxType, setLpgTxType] = useState<LpgTransactionType>('ISSUE_DEPOSIT');
  const [lpgTxQty, setLpgTxQty] = useState('1');
  const [lpgTxCustomer, setLpgTxCustomer] = useState('');
  const [lpgTxPayMethod, setLpgTxPayMethod] = useState<EnergyPaymentMethod>('mpesa');

  const [pumpCode, setPumpCode] = useState('PUMP-1');
  const [nozzleCode, setNozzleCode] = useState('N1');
  const [pumpGrade, setPumpGrade] = useState<FuelGrade>('PMS');
  const [pumpTank, setPumpTank] = useState('Tank 1');
  const [pumpMeterLitres, setPumpMeterLitres] = useState('12500');
  const [pumpPriceKes, setPumpPriceKes] = useState('180.66');
  const [pumpCostKes, setPumpCostKes] = useState('166.00');

  const [reconPumpId, setReconPumpId] = useState('');
  const [reconAttendant, setReconAttendant] = useState('');
  const [reconClosingLitres, setReconClosingLitres] = useState('');
  const [reconTestLitres, setReconTestLitres] = useState('0');
  const [reconCashKes, setReconCashKes] = useState('0');
  const [reconMpesaKes, setReconMpesaKes] = useState('0');
  const [reconCardKes, setReconCardKes] = useState('0');
  const [reconCreditKes, setReconCreditKes] = useState('0');

  // --- Licence & Policy State ---
  const [licAuth, setLicAuth] = useState<EnergyRegulatorAuthority>('EPRA');
  const [licCat, setLicCat] = useState<EnergyLicenceCategory>('SOLAR_T2');
  const [licNum, setLicNum] = useState('NEEDS_VERIFICATION');
  const [licHolder, setLicHolder] = useState(shopName || '');
  const [licExpiry, setLicExpiry] = useState('');
  const [licStatus, setLicStatus] = useState<EnergyPolicyVerificationStatus>('NEEDS_VERIFICATION');

  const [polKey, setPolKey] = useState<EnergyPolicyRuleKey>('PAYG_LATE_FEE_BPS');
  const [polValInt, setPolValInt] = useState('250');
  const [polTextVal, setPolTextVal] = useState('');
  const [polEffFrom, setPolEffFrom] = useState(new Date().toISOString().slice(0, 10));
  const [polStatus, setPolStatus] = useState<EnergyPolicyVerificationStatus>('NEEDS_VERIFICATION');

  // --- Payback / ROI / LCOE Calculator State (100% client-side computation) ---
  const [calcName, setCalcName] = useState('5kWp Hybrid Solar + 5kWh LiFePO4');
  const [calcAssumptions, setCalcAssumptions] = useState<EnergyLcoeAssumptions>({
    system_kwp: 5,
    capex_kes: 465000,
    annual_opex_kes: 12000,
    replacement_kes: 145000,
    replacement_year: 10,
    annual_yield_kwh: 7800,
    degradation_pct: 0.5,
    discount_rate_pct: 10,
    project_life_years: 25,
    grid_tariff_kes_per_kwh: 28.5,
    grid_escalation_pct: 3,
  });

  const lcoeResult = useMemo(() => computePaybackRoiLcoe(calcAssumptions), [calcAssumptions]);

  // Sync default selectors when data loads
  useEffect(() => {
    if (!data) return;
    if (!labProjId && data.projects[0]?.id) setLabProjId(data.projects[0].id);
    if (!clmEquipId && data.equipment[0]?.id) setClmEquipId(data.equipment[0].id);
    if (!vsContractId && data.maintenance_contracts[0]?.id) {
      setVsContractId(data.maintenance_contracts[0].id);
    }
    if (!pgPayPlanId && data.payg_plans[0]?.id) setPgPayPlanId(data.payg_plans[0].id);
    if (!lpgTxCylId && data.lpg_cylinders[0]?.id) setLpgTxCylId(data.lpg_cylinders[0].id);
    if (!reconPumpId && data.fuel_pumps[0]?.id) {
      setReconPumpId(data.fuel_pumps[0].id);
      setReconClosingLitres(String((data.fuel_pumps[0].current_meter_ml / 1000) + 120));
    }
  }, [data, labProjId, clmEquipId, vsContractId, pgPayPlanId, lpgTxCylId, reconPumpId]);

  const handleSaveQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qtCustomer.trim()) {
      onNotify('Enter customer name for the solar quotation.', 'err');
      return;
    }
    setSaving(true);
    try {
      const bomLines: SolarQuoteBomLineInput[] = bomDraft.map((row) => ({
        component_type: row.component_type,
        item_name: row.item_name.trim() || 'Solar Component',
        brand_model: row.brand_model.trim() || null,
        rated_wp: Number(row.rated_wp || 0),
        inverter_kva: Number(row.inverter_kva || 0),
        battery_kwh: Number(row.battery_kwh || 0),
        voltage_v: Number(row.voltage_v || 0),
        chemistry: row.chemistry.trim() || null,
        mppt_spec: row.mppt_spec.trim() || null,
        warranty_months: Number(row.warranty_months || 12),
        qty: Math.max(1, Number(row.qty || 1)),
        unit_cost_minor: kesToMinorInt(Number(row.unit_cost_kes || 0)),
        unit_price_minor: kesToMinorInt(Number(row.unit_price_kes || 0)),
      }));
      const res = await energySolarApi.createQuote(
        {
          customer_name: qtCustomer.trim(),
          customer_phone: qtPhone.trim() || undefined,
          site_location: qtSite.trim() || undefined,
          system_type: qtSysType,
          bom_lines: bomLines,
          labour_minor: kesToMinorInt(Number(qtLabourKes || 0)),
          discount_minor: kesToMinorInt(Number(qtDiscountKes || 0)),
          apply_vat: qtApplyVat,
        },
        sessionToken
      );
      onNotify(`Saved solar quotation ${res.quote.quote_no}.`, 'ok');
      setQtCustomer('');
      setQtPhone('');
      setQtSite('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save quotation.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleConvertQuote = async (quoteId: string) => {
    setSaving(true);
    try {
      const res = await energySolarApi.convertQuoteToProject(quoteId, {}, sessionToken);
      onNotify(`Created installation project ${res.project.project_no}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to convert quote.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleBillMilestone = async (
    projectId: string,
    milestoneId: string,
    markCommissioned: boolean
  ) => {
    setSaving(true);
    try {
      const res = await energySolarApi.billProjectMilestone(
        projectId,
        milestoneId,
        { mark_commissioned: markCommissioned },
        sessionToken
      );
      onNotify(
        `Milestone billed (${fmtKes(res.billed_total_minor)})${res.journal_id ? ` · Journal ${res.journal_id}` : ''}.`,
        'ok'
      );
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to bill milestone.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleLogLabour = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labProjId || !labTech.trim()) {
      onNotify('Select a project and enter technician name.', 'err');
      return;
    }
    setSaving(true);
    try {
      await energySolarApi.logProjectLabour(
        labProjId,
        {
          technician_name: labTech.trim(),
          task_description: labDesc.trim() || 'Installation labour',
          hours: Number(labHours || 1),
          hourly_rate_minor: kesToMinorInt(Number(labRateKes || 0)),
        },
        sessionToken
      );
      onNotify('Logged technician labour to project WIP (1345).', 'ok');
      setLabTech('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to log labour.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleRegisterEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eqSerial.trim() || !eqBrand.trim()) {
      onNotify('Enter serial number and brand/model.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.registerEquipment(
        {
          serial_no: eqSerial.trim(),
          equipment_type: eqType,
          brand_model: eqBrand.trim(),
          rated_spec: eqSpec.trim() || undefined,
          customer_name: eqCustomer.trim() || undefined,
          warranty_months: Number(eqWarrantyMonths || 24),
          commission_date: eqCommissionDate || undefined,
        },
        sessionToken
      );
      onNotify(`Registered equipment serial ${res.equipment.serial_no}.`, 'ok');
      setEqSerial('');
      setEqBrand('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to register equipment.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleFileClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clmEquipId || !clmIssue.trim()) {
      onNotify('Select equipment and describe warranty issue.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.fileWarrantyClaim(
        clmEquipId,
        {
          issue_summary: clmIssue.trim(),
          resolution_type: clmResolution,
          claim_cost_minor: kesToMinorInt(Number(clmCostKes || 0)),
        },
        sessionToken
      );
      onNotify(`Warranty claim ${res.claim.claim_no} recorded.`, 'ok');
      setClmIssue('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to file warranty claim.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMaintContract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcSite.trim() || !mcCustomer.trim()) {
      onNotify('Enter site name and customer name.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.createMaintenanceContract(
        {
          site_name: mcSite.trim(),
          customer_name: mcCustomer.trim(),
          frequency: mcFreq,
          fee_minor: kesToMinorInt(Number(mcFeeKes || 0)),
          sla_response_hours: Number(mcSlaHours || 24),
        },
        sessionToken
      );
      onNotify(`Created O&M contract ${res.contract.contract_no}.`, 'ok');
      setMcSite('');
      setMcCustomer('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save contract.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleLogVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vsContractId || !vsTech.trim() || !vsFindings.trim()) {
      onNotify('Select contract, technician, and service findings.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.logMaintenanceVisit(
        vsContractId,
        {
          technician_name: vsTech.trim(),
          findings: vsFindings.trim(),
          kwh_generation_check: vsKwh.trim() || undefined,
          payment_method: vsPayMethod,
        },
        sessionToken
      );
      onNotify(`Logged O&M visit ${res.visit.visit_no}.`, 'ok');
      setVsTech('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to log visit.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCreatePaygPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pgCustomer.trim()) {
      onNotify('Enter customer name for PAYG plan.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.createPaygPlan(
        {
          customer_name: pgCustomer.trim(),
          customer_phone: pgPhone.trim() || undefined,
          equipment_serial: pgSerial.trim() || undefined,
          device_lock_id: pgLockId.trim() || undefined,
          principal_minor: kesToMinorInt(Number(pgPrincipalKes || 0)),
          deposit_minor: kesToMinorInt(Number(pgDepositKes || 0)),
          cost_minor: kesToMinorInt(Number(pgCostKes || 0)),
          installment_count: Number(pgCount || 12),
          interval_days: Number(pgIntervalDays || 30),
          start_date: pgStartDate || undefined,
        },
        sessionToken
      );
      onNotify(
        `Originated PAYG plan ${res.plan.account_no} (${res.plan.last_token_code || 'Active'}).`,
        'ok'
      );
      setPgCustomer('');
      setPgPhone('');
      setPgSerial('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create PAYG plan.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordPaygPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pgPayPlanId || Number(pgPayAmtKes || 0) <= 0) {
      onNotify('Select a PAYG plan and positive payment amount.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.recordPaygPayment(
        {
          plan_id: pgPayPlanId,
          amount_minor: kesToMinorInt(Number(pgPayAmtKes || 0)),
          payment_method: pgPayMethod,
          payment_reference: pgPayRef.trim() || undefined,
        },
        sessionToken
      );
      onNotify(
        `Receipt ${res.payment.receipt_no} recorded · Token ${res.generated_token_code} · Status ${res.lock_status}.`,
        'ok'
      );
      setPgPayRef('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to post PAYG payment.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleEvaluateArrears = async () => {
    setSaving(true);
    try {
      const res = await energySolarApi.evaluatePaygArrears(
        { as_of_date: arrearsAsOfDate },
        sessionToken
      );
      onNotify(
        `Arrears check complete: ${res.updated_plans_count} plan(s) updated, ${res.newly_locked_count} locked, ${res.warning_count} in warning.`,
        'ok'
      );
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to evaluate PAYG arrears.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLpgCylinder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lpgBrand.trim()) {
      onNotify('Enter LPG brand name.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.saveLpgCylinder(
        {
          brand_name: lpgBrand.trim(),
          size_kg: lpgSize,
          full_qty: Number(lpgFullQty || 0),
          empty_qty: Number(lpgEmptyQty || 0),
          deposit_per_cylinder_minor: kesToMinorInt(Number(lpgDepositKes || 0)),
          refill_price_minor: kesToMinorInt(Number(lpgRefillKes || 0)),
          refill_cost_minor: kesToMinorInt(Number(lpgCostKes || 0)),
        },
        sessionToken
      );
      onNotify(`Saved LPG SKU ${res.cylinder.brand_name} ${res.cylinder.size_kg}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save LPG cylinder.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleLpgTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lpgTxCylId) {
      onNotify('Select an LPG cylinder SKU.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.recordLpgTransaction(
        {
          cylinder_id: lpgTxCylId,
          tx_type: lpgTxType,
          qty: Math.max(1, Number(lpgTxQty || 1)),
          customer_name: lpgTxCustomer.trim() || undefined,
          payment_method: lpgTxPayMethod,
        },
        sessionToken
      );
      onNotify(
        `LPG tx ${res.transaction.tx_no} posted · Deposit Liability: ${fmtKes(res.new_deposit_liability_minor)}.`,
        'ok'
      );
      setLpgTxCustomer('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to post LPG transaction.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveFuelPump = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pumpCode.trim()) {
      onNotify('Enter pump code.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.saveFuelPump(
        {
          pump_code: pumpCode.trim(),
          nozzle_code: nozzleCode.trim() || 'N1',
          fuel_grade: pumpGrade,
          tank_name: pumpTank.trim() || 'Tank 1',
          current_meter_litres: Number(pumpMeterLitres || 0),
          unit_price_minor: kesToMinorInt(Number(pumpPriceKes || 0)),
          cost_price_minor: kesToMinorInt(Number(pumpCostKes || 0)),
        },
        sessionToken
      );
      onNotify(`Saved nozzle ${res.pump.pump_code}/${res.pump.nozzle_code}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save fuel pump.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleReconcileFuelShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconPumpId || !reconAttendant.trim()) {
      onNotify('Select pump nozzle and enter attendant name.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await energySolarApi.reconcileFuelShift(
        {
          pump_id: reconPumpId,
          attendant_name: reconAttendant.trim(),
          closing_meter_litres: Number(reconClosingLitres || 0),
          test_return_litres: Number(reconTestLitres || 0),
          cash_collected_minor: kesToMinorInt(Number(reconCashKes || 0)),
          mpesa_collected_minor: kesToMinorInt(Number(reconMpesaKes || 0)),
          card_collected_minor: kesToMinorInt(Number(reconCardKes || 0)),
          credit_collected_minor: kesToMinorInt(Number(reconCreditKes || 0)),
        },
        sessionToken
      );
      onNotify(
        `Shift ${res.reconciliation.shift_no} closed (${res.reconciliation.variance_status} · Variance ${fmtKes(res.reconciliation.variance_minor)}).`,
        'ok'
      );
      setReconAttendant('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reconcile pump shift.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveScenario = async () => {
    if (!calcName.trim()) {
      onNotify('Enter scenario name.', 'err');
      return;
    }
    setSaving(true);
    try {
      await energySolarApi.saveLcoeScenario(
        {
          scenario_name: calcName.trim(),
          system_kwp_x100: Math.round(calcAssumptions.system_kwp * 100),
          capex_minor: kesToMinorInt(calcAssumptions.capex_kes),
          annual_opex_minor: kesToMinorInt(calcAssumptions.annual_opex_kes),
          replacement_minor: kesToMinorInt(calcAssumptions.replacement_kes),
          replacement_year: calcAssumptions.replacement_year,
          annual_yield_kwh: calcAssumptions.annual_yield_kwh,
          degradation_bps: Math.round(calcAssumptions.degradation_pct * 100),
          discount_rate_bps: Math.round(calcAssumptions.discount_rate_pct * 100),
          project_life_years: calcAssumptions.project_life_years,
          grid_tariff_minor_per_kwh: kesToMinorInt(calcAssumptions.grid_tariff_kes_per_kwh),
          grid_escalation_bps: Math.round(calcAssumptions.grid_escalation_pct * 100),
          computed_payback_years_x100: Math.round((lcoeResult.simple_payback_years || 0) * 100),
          computed_roi_pct_bps: Math.round(lcoeResult.roi_pct * 100),
          computed_lcoe_minor_per_kwh: kesToMinorInt(lcoeResult.lcoe_kes_per_kwh),
          computed_npv_minor: kesToMinorInt(lcoeResult.npv_kes),
        },
        sessionToken
      );
      onNotify(`Saved LCOE & Payback scenario "${calcName.trim()}".`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save scenario.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLicence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!licHolder.trim()) {
      onNotify('Enter licence holder name.', 'err');
      return;
    }
    setSaving(true);
    try {
      await energySolarApi.saveLicence(
        {
          authority: licAuth,
          licence_category: licCat,
          licence_number: licNum.trim() || 'NEEDS_VERIFICATION',
          holder_name: licHolder.trim(),
          expiry_date: licExpiry || undefined,
          verification_status: licStatus,
        },
        sessionToken
      );
      onNotify('Saved regulator licence record.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save licence.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await energySolarApi.savePolicyRule(
        {
          rule_key: polKey,
          value_int: Number(polValInt || 0),
          text_value: polTextVal.trim() || null,
          effective_from: polEffFrom,
          verification_status: polStatus,
        },
        sessionToken
      );
      onNotify(`Updated effective-dated policy ${polKey}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update policy rule.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const summary = data?.summary;
  const subTabs: Array<{
    id: EnergySolarSubTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'quotes_projects', label: 'Solar BOM Quotes & Projects', icon: Sun },
    { id: 'equipment_maintenance', label: 'Equipment, Warranty & O&M', icon: Wrench },
    { id: 'payg_arrears', label: 'PAYG Plans & Arrears', icon: Lock },
    { id: 'lpg_fuel', label: 'LPG Deposits (2310) & Fuel Pumps', icon: Fuel },
    { id: 'calculators', label: 'Payback, ROI & LCOE', icon: Calculator },
    { id: 'overview_licences', label: 'Compliance & Policies', icon: ShieldCheck },
  ];

  return (
    <div className="space-y-4">
      {/* Header Strip */}
      <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Energy, Solar Engineering, PAYG, LPG &amp; Forecourt ERP
            </h3>
            {data?.resolved_policy.has_unverified_rules && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-amber-300 bg-amber-50 text-[11px] font-semibold text-amber-800">
                <AlertTriangle className="w-3 h-3" />
                Regulatory/Tax Rules: NEEDS_VERIFICATION
              </span>
            )}
          </div>
          <p className="text-xs text-[#64748B]">
            Solar BOM quoting, project milestones, warranty claims, PAYG arrears lockout, LPG deposit liability (2310), fuel shift reconciliation &amp; LCOE financial analysis.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Energy Ledger</span>
        </button>
      </div>

      {/* Live KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">Solar Quote Pipeline</p>
          <p className="text-sm font-bold text-[#0F172A] font-mono tabular-nums mt-0.5">
            {fmtKes(summary?.quotes_pipeline_minor || 0)}
          </p>
          <p className="text-[11px] text-[#64748B]">{summary?.quotes_count || 0} quotes</p>
        </div>
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">Active Solar Projects</p>
          <p className="text-sm font-bold text-[#0F5132] font-mono tabular-nums mt-0.5">
            {summary?.active_projects_count || 0} Active
          </p>
          <p className="text-[11px] text-[#64748B]">
            Billed {fmtKes(summary?.project_billed_minor || 0)}
          </p>
        </div>
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">PAYG Receivables (1120)</p>
          <p className="text-sm font-bold text-[#0F172A] font-mono tabular-nums mt-0.5">
            {fmtKes(summary?.payg_outstanding_minor || 0)}
          </p>
          <p className="text-[11px] text-amber-700 font-semibold">
            {summary?.payg_locked_count || 0} locked · {summary?.payg_arrears_warning_count || 0} warning
          </p>
        </div>
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">LPG Deposit Liability (2310)</p>
          <p className="text-sm font-bold text-[#0F172A] font-mono tabular-nums mt-0.5">
            {fmtKes(summary?.lpg_deposit_liability_minor || 0)}
          </p>
          <p className="text-[11px] text-[#64748B]">
            {summary?.lpg_full_cylinders_qty || 0} full · {summary?.lpg_empty_cylinders_qty || 0} empty
          </p>
        </div>
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">Fuel Metered &amp; Variance</p>
          <p className="text-sm font-bold text-[#0F172A] font-mono tabular-nums mt-0.5">
            {((summary?.fuel_total_metered_ml || 0) / 1000).toLocaleString('en-KE', {
              maximumFractionDigits: 1,
            })}{' '}
            L
          </p>
          <p className="text-[11px] text-[#64748B]">
            Var {fmtKes(summary?.fuel_net_variance_minor || 0)}
          </p>
        </div>
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
          <p className="text-[11px] font-semibold text-[#64748B]">Warranty &amp; O&amp;M</p>
          <p className="text-sm font-bold text-[#0F172A] font-mono tabular-nums mt-0.5">
            {summary?.active_maintenance_contracts_count || 0} Contracts
          </p>
          <p className="text-[11px] text-[#64748B]">
            {summary?.open_warranty_claims_count || 0} open claims
          </p>
        </div>
      </div>

      {/* Sub-Tabs Navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-2">
        {subTabs.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#0F172A] text-white'
                  : 'border border-[#E2E8F0] bg-[#FFFFFF] text-[#334155] hover:bg-[#F8FAFC]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUBTAB 1: SOLAR BOM QUOTES & INSTALLATION PROJECTS */}
      {subTab === 'quotes_projects' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* BOM Quotation Builder */}
            <Allow need="inventory.adjust"><form
              onSubmit={handleSaveQuote}
              className="xl:col-span-7 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
                  <Sun className="w-4 h-4 text-amber-600" />
                  <span>Solar System BOM Quotation Builder</span>
                </h4>
                <button
                  type="button"
                  onClick={() =>
                    setBomDraft((prev) => [
                      ...prev,
                      {
                        component_type: 'MOUNTING_BOS',
                        item_name: 'Aluminium Roof Rails & DC Surge Arrestors',
                        brand_model: 'BOS Kit',
                        rated_wp: '0',
                        inverter_kva: '0',
                        battery_kwh: '0',
                        voltage_v: '0',
                        chemistry: '',
                        mppt_spec: '',
                        warranty_months: '24',
                        qty: '1',
                        unit_cost_kes: '18000',
                        unit_price_kes: '26000',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add BOM Line</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                <input
                  type="text"
                  required
                  placeholder="Customer / Organization *"
                  value={qtCustomer}
                  onChange={(e) => setQtCustomer(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <input
                  type="text"
                  placeholder="Phone (e.g. 0712...)"
                  value={qtPhone}
                  onChange={(e) => setQtPhone(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <input
                  type="text"
                  placeholder="Site Location (e.g. Karen)"
                  value={qtSite}
                  onChange={(e) => setQtSite(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <MazeSelect
                  value={qtSysType}
                  onChange={(e) => setQtSysType(e.target.value as SolarSystemType)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="HYBRID">Hybrid Solar + Battery</option>
                  <option value="OFF_GRID">Off-Grid Solar</option>
                  <option value="ON_GRID">On-Grid Commercial Tie</option>
                  <option value="SOLAR_PUMP">Solar Borehole Pump</option>
                  <option value="SOLAR_HEATER">Solar Water Heating</option>
                </MazeSelect>
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {bomDraft.map((row, idx) => (
                  <div
                    key={idx}
                    className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 space-y-2 text-xs"
                  >
                    <div className="grid grid-cols-12 gap-2">
                      <MazeSelect
                        value={row.component_type}
                        onChange={(e) =>
                          setBomDraft((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? { ...r, component_type: e.target.value as SolarBomComponentType }
                                : r
                            )
                          )
                        }
                        className="col-span-3 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                      >
                        <option value="PANEL">Solar Panel (Wp)</option>
                        <option value="INVERTER">Inverter (kVA)</option>
                        <option value="BATTERY">Battery (kWh)</option>
                        <option value="CHARGE_CONTROLLER">MPPT Controller</option>
                        <option value="MOUNTING_BOS">Mounting &amp; BOS</option>
                        <option value="CABLE_PROTECTION">DC/AC Protection</option>
                        <option value="OTHER">Other Kit</option>
                      </MazeSelect>
                      <input
                        type="text"
                        placeholder="Component Name"
                        value={row.item_name}
                        onChange={(e) =>
                          setBomDraft((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, item_name: e.target.value } : r))
                          )
                        }
                        className="col-span-5 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                      />
                      <input
                        type="text"
                        placeholder="Brand / Model"
                        value={row.brand_model}
                        onChange={(e) =>
                          setBomDraft((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, brand_model: e.target.value } : r
                            )
                          )
                        }
                        className="col-span-4 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                      />
                    </div>
                    <div className="grid grid-cols-12 gap-2 items-center">
                      {row.component_type === 'PANEL' && (
                        <input
                          type="number"
                          placeholder="Wp"
                          title="Panel Wattage (Wp)"
                          value={row.rated_wp}
                          onChange={(e) =>
                            setBomDraft((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, rated_wp: e.target.value } : r))
                            )
                          }
                          className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white font-mono"
                        />
                      )}
                      {row.component_type === 'INVERTER' && (
                        <input
                          type="number"
                          step="0.1"
                          placeholder="kVA"
                          title="Inverter Rating (kVA)"
                          value={row.inverter_kva}
                          onChange={(e) =>
                            setBomDraft((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, inverter_kva: e.target.value } : r
                              )
                            )
                          }
                          className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white font-mono"
                        />
                      )}
                      {row.component_type === 'BATTERY' && (
                        <input
                          type="number"
                          step="0.1"
                          placeholder="kWh"
                          title="Battery Energy (kWh)"
                          value={row.battery_kwh}
                          onChange={(e) =>
                            setBomDraft((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, battery_kwh: e.target.value } : r
                              )
                            )
                          }
                          className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white font-mono"
                        />
                      )}
                      {row.component_type !== 'PANEL' &&
                        row.component_type !== 'INVERTER' &&
                        row.component_type !== 'BATTERY' && (
                          <input
                            type="text"
                            placeholder="Spec / MPPT"
                            value={row.mppt_spec}
                            onChange={(e) =>
                              setBomDraft((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, mppt_spec: e.target.value } : r
                                )
                              )
                            }
                            className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                          />
                        )}
                      <input
                        type="number"
                        placeholder="V"
                        title="System Voltage (V)"
                        value={row.voltage_v}
                        onChange={(e) =>
                          setBomDraft((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, voltage_v: e.target.value } : r))
                          )
                        }
                        className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white font-mono"
                      />
                      <input
                        type="number"
                        min="1"
                        placeholder="Qty"
                        value={row.qty}
                        onChange={(e) =>
                          setBomDraft((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r))
                          )
                        }
                        className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white font-mono"
                      />
                      <input
                        type="number"
                        min="0"
                        placeholder="Cost KES"
                        title="Unit Cost KES"
                        value={row.unit_cost_kes}
                        onChange={(e) =>
                          setBomDraft((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, unit_cost_kes: e.target.value } : r
                            )
                          )
                        }
                        className="col-span-3 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white font-mono"
                      />
                      <input
                        type="number"
                        min="0"
                        placeholder="Price KES"
                        title="Unit Selling Price KES"
                        value={row.unit_price_kes}
                        onChange={(e) =>
                          setBomDraft((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, unit_price_kes: e.target.value } : r
                            )
                          )
                        }
                        className="col-span-3 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white font-mono"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                    Install Labour (KES)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={qtLabourKes}
                    onChange={(e) => setQtLabourKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                    Discount (KES)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={qtDiscountKes}
                    onChange={(e) => setQtDiscountKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-[#334155]">
                  <input
                    type="checkbox"
                    checked={qtApplyVat}
                    onChange={(e) => setQtApplyVat(e.target.checked)}
                  />
                  <span>
                    Apply Policy VAT ({((data?.resolved_policy.energy_solar_vat_rate_bps || 0) / 100).toFixed(1)}%)
                  </span>
                </label>
              </div>

              {quotePreview && (
                <div className="rounded-[6px] border border-emerald-200 bg-emerald-50/70 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <p className="font-bold text-[#0F5132]">
                      System Sizing: {(quotePreview.total_panel_wp / 1000).toFixed(2)} kWp Solar ·{' '}
                      {(quotePreview.total_inverter_kva_x100 / 100).toFixed(1)} kVA Inverter ·{' '}
                      {(quotePreview.total_battery_kwh_x100 / 100).toFixed(2)} kWh Storage
                    </p>
                    <p className="text-[#334155] font-mono">
                      BOM Cost {fmtKes(quotePreview.total_cost_minor)} · Gross Margin{' '}
                      {(quotePreview.margin_bps / 100).toFixed(1)}% · Total Quote{' '}
                      <strong>{fmtKes(quotePreview.total_minor)}</strong>
                    </p>
                  </div>
                  {!isReadOnlyRole && (
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-3.5 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D25] text-white text-xs font-semibold"
                    >
                      {saving ? 'Saving...' : 'Issue BOM Quotation'}
                    </button>
                  )}
                </div>
              )}
            </form></Allow>

            {/* Saved Quotes & Convert to Project */}
            <div className="xl:col-span-5 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#0F172A]">
                Recent Solar BOM Quotations ({data?.quotes.length || 0})
              </h4>
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {(data?.quotes || []).length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No solar BOM quotations yet. Build one using the panel/inverter/battery configurator.
                  </p>
                ) : (
                  (data?.quotes || []).map((q) => (
                    <div
                      key={q.id}
                      className="rounded-[6px] border border-[#E2E8F0] p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#0F172A]">
                          {q.quote_no} · {q.customer_name}
                        </span>
                        <span className="px-2 py-0.5 rounded-[4px] bg-slate-100 text-[10px] font-bold text-slate-700">
                          {q.status}
                        </span>
                      </div>
                      <p className="text-[#64748B] font-mono text-[11px]">
                        {(q.total_panel_wp / 1000).toFixed(2)} kWp ·{' '}
                        {(q.total_inverter_kva_x100 / 100).toFixed(1)} kVA ·{' '}
                        {(q.total_battery_kwh_x100 / 100).toFixed(2)} kWh ·{' '}
                        <strong>{fmtKes(q.total_minor)}</strong>
                      </p>
                      {q.status !== 'CONVERTED' && !isReadOnlyRole && (
                        <Allow need="inventory.adjust"><button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleConvertQuote(q.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[#0F172A] text-white text-[11px] font-semibold hover:bg-slate-800"
                        >
                          <ClipboardCheck className="w-3 h-3" />
                          <span>Convert to Installation Project</span>
                        </button></Allow>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Installation Projects, Milestones & Technician Labour */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-8 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#0F172A]">
                Installation Projects &amp; Milestone Billing ({data?.projects.length || 0})
              </h4>
              <div className="space-y-3">
                {(data?.projects || []).length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    Convert a solar quotation or create a project to track milestones and technician labour.
                  </p>
                ) : (
                  (data?.projects || []).map((proj) => {
                    const projMilestones = (data?.milestones || []).filter(
                      (m) => m.project_id === proj.id
                    );
                    return (
                      <div
                        key={proj.id}
                        className="rounded-[6px] border border-[#E2E8F0] p-3 space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-bold text-[#0F172A]">
                              {proj.project_no} · {proj.project_name}
                            </p>
                            <p className="text-[11px] text-[#64748B]">
                              {proj.customer_name} · {proj.site_location || 'Site N/A'} · Contract{' '}
                              {fmtKes(proj.contract_value_minor)} · Billed {fmtKes(proj.billed_minor)} ·
                              Labour {fmtKes(proj.labour_cost_minor)}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-[4px] bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-[#0F5132]">
                              {proj.status}
                            </span>
                            <span className="px-2 py-0.5 rounded-[4px] bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800">
                              EPRA: {proj.epra_compliance_status}
                            </span>
                          </div>
                        </div>
                        <div className="space-y-1.5 pl-2 border-l-2 border-[#E2E8F0]">
                          {projMilestones.map((ms) => (
                            <div
                              key={ms.id}
                              className="flex flex-wrap items-center justify-between gap-2 py-1"
                            >
                              <span>
                                #{ms.milestone_seq} {ms.title} ·{' '}
                                <strong className="font-mono">{fmtKes(ms.total_minor)}</strong>
                              </span>
                              {ms.status === 'BILLED' ? (
                                <span className="text-[11px] font-semibold text-[#0F5132]">
                                  Billed ({ms.journal_id || 'Posted'})
                                </span>
                              ) : (
                                !isReadOnlyRole && (
                                  <div className="flex gap-1.5">
                                    <Allow need="ledger.post"><button
                                      type="button"
                                      disabled={saving}
                                      onClick={() =>
                                        void handleBillMilestone(proj.id, ms.id, ms.milestone_seq === projMilestones.length)
                                      }
                                      className="px-2.5 py-1 rounded-[5px] bg-[#0F5132] text-white text-[11px] font-semibold hover:bg-[#0B3D25]"
                                    >
                                      Bill Milestone (4025)
                                    </button></Allow>
                                  </div>
                                )
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <Allow need="ledger.post"><form
              onSubmit={handleLogLabour}
              className="xl:col-span-4 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A]">
                Log Installation Technician Labour (WIP 1345)
              </h4>
              <MazeSelect
                value={labProjId}
                onChange={(e) => setLabProjId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="">Select Installation Project</option>
                {(data?.projects || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.project_no} · {p.customer_name}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="text"
                placeholder="Technician Name *"
                value={labTech}
                onChange={(e) => setLabTech(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
              />
              <input
                type="text"
                placeholder="Task Description"
                value={labDesc}
                onChange={(e) => setLabDesc(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  placeholder="Hours"
                  value={labHours}
                  onChange={(e) => setLabHours(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Hourly Rate KES"
                  value={labRateKes}
                  onChange={(e) => setLabRateKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2 rounded-[6px] bg-[#0F172A] text-white font-semibold hover:bg-slate-800"
                >
                  Post Labour WIP Journal
                </button>
              )}
            </form></Allow>
          </div>
        </div>
      )}

      {/* SUBTAB 2: EQUIPMENT, WARRANTY & MAINTENANCE CONTRACTS */}
      {subTab === 'equipment_maintenance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Register Equipment */}
            <Allow need="inventory.adjust"><form
              onSubmit={handleRegisterEquipment}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-[#0F5132]" />
                <span>Equipment &amp; Warranty Serial Register</span>
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Serial No *"
                  value={eqSerial}
                  onChange={(e) => setEqSerial(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <MazeSelect
                  value={eqType}
                  onChange={(e) => setEqType(e.target.value as EnergyEquipmentType)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="INVERTER">Inverter</option>
                  <option value="BATTERY">Lithium / Solar Battery</option>
                  <option value="PANEL">Solar Panel</option>
                  <option value="CHARGE_CONTROLLER">MPPT Charge Controller</option>
                  <option value="SOLAR_PUMP">Solar Borehole Pump</option>
                  <option value="FUEL_DISPENSER">Fuel Pump Dispenser</option>
                  <option value="LPG_SCALE">LPG Digital Scale</option>
                </MazeSelect>
                <input
                  type="text"
                  required
                  placeholder="Brand & Model *"
                  value={eqBrand}
                  onChange={(e) => setEqBrand(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <input
                  type="text"
                  placeholder="Rated Spec (e.g. 5kVA / 48V)"
                  value={eqSpec}
                  onChange={(e) => setEqSpec(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <input
                  type="text"
                  placeholder="Customer Name"
                  value={eqCustomer}
                  onChange={(e) => setEqCustomer(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min="0"
                    placeholder="Warranty Mo"
                    value={eqWarrantyMonths}
                    onChange={(e) => setEqWarrantyMonths(e.target.value)}
                    className="px-2 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                  <input
                    type="date"
                    value={eqCommissionDate}
                    onChange={(e) => setEqCommissionDate(e.target.value)}
                    className="px-2 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F5132] text-white font-semibold hover:bg-[#0B3D25]"
                >
                  Register Equipment Serial
                </button>
              )}
            </form></Allow>

            {/* File Warranty Claim */}
            <Allow need="ledger.post"><form
              onSubmit={handleFileClaim}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <span>Warranty Claims &amp; Reserve Utilization (2400)</span>
              </h4>
              <MazeSelect
                value={clmEquipId}
                onChange={(e) => setClmEquipId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="">Select Registered Equipment Serial</option>
                {(data?.equipment || []).map((eq) => (
                  <option key={eq.id} value={eq.id}>
                    {eq.serial_no} · {eq.brand_model} ({eq.status})
                  </option>
                ))}
              </MazeSelect>
              <input
                type="text"
                placeholder="Fault / Issue Summary *"
                value={clmIssue}
                onChange={(e) => setClmIssue(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <MazeSelect
                  value={clmResolution}
                  onChange={(e) => setClmResolution(e.target.value as EnergyWarrantyResolutionType)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="REPLACE">Replace from Stock (1210)</option>
                  <option value="REPAIR">Bench Repair Payout</option>
                  <option value="CREDIT">Supplier RMA Credit</option>
                  <option value="PENDING">Open Investigation</option>
                </MazeSelect>
                <input
                  type="number"
                  min="0"
                  placeholder="Claim Cost KES"
                  value={clmCostKes}
                  onChange={(e) => setClmCostKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F172A] text-white font-semibold hover:bg-slate-800"
                >
                  Post Warranty Claim
                </button>
              )}
            </form></Allow>
          </div>

          {/* Maintenance Contracts & Visits */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Allow need="inventory.adjust"><form
              onSubmit={handleSaveMaintContract}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A]">
                O&amp;M Maintenance Contracts ({data?.maintenance_contracts.length || 0})
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Site / Plant Name *"
                  value={mcSite}
                  onChange={(e) => setMcSite(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <input
                  type="text"
                  required
                  placeholder="Customer Name *"
                  value={mcCustomer}
                  onChange={(e) => setMcCustomer(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <MazeSelect
                  value={mcFreq}
                  onChange={(e) => setMcFreq(e.target.value as EnergyMaintenanceFrequency)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="MONTHLY">Monthly Inspection</option>
                  <option value="QUARTERLY">Quarterly O&amp;M</option>
                  <option value="BIANNUAL">Bi-Annual O&amp;M</option>
                  <option value="ANNUAL">Annual Audit</option>
                </MazeSelect>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min="0"
                    placeholder="Fee KES"
                    value={mcFeeKes}
                    onChange={(e) => setMcFeeKes(e.target.value)}
                    className="px-2 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                  <input
                    type="number"
                    min="1"
                    placeholder="SLA hrs"
                    value={mcSlaHours}
                    onChange={(e) => setMcSlaHours(e.target.value)}
                    className="px-2 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F5132] text-white font-semibold"
                >
                  Create Maintenance Contract
                </button>
              )}
              <div className="space-y-1.5 max-h-40 overflow-y-auto pt-2">
                {(data?.maintenance_contracts || []).map((c) => (
                  <div
                    key={c.id}
                    className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-2 flex items-center justify-between"
                  >
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {c.contract_no} · {c.site_name}
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {c.frequency} · Next visit {c.next_service_date} · {fmtKes(c.fee_minor)}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-[4px] bg-emerald-50 text-[10px] font-bold text-[#0F5132]">
                      {c.status}
                    </span>
                  </div>
                ))}
              </div>
            </form></Allow>

            <Allow need="ledger.post"><form
              onSubmit={handleLogVisit}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A]">
                Log O&amp;M Service Visit &amp; Bill Fee (4025)
              </h4>
              <MazeSelect
                value={vsContractId}
                onChange={(e) => setVsContractId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="">Select Maintenance Contract</option>
                {(data?.maintenance_contracts || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.contract_no} · {c.site_name} ({c.customer_name})
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Technician Name *"
                  value={vsTech}
                  onChange={(e) => setVsTech(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <MazeSelect
                  value={vsPayMethod}
                  onChange={(e) => setVsPayMethod(e.target.value as EnergyVisitPaymentMethod)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="mpesa">M-Pesa (1020)</option>
                  <option value="cash">Cash (1010)</option>
                  <option value="bank">Bank (1030)</option>
                  <option value="invoice">Invoice AR (1100)</option>
                </MazeSelect>
              </div>
              <input
                type="text"
                placeholder="kWh Yield / String Voltage Check"
                value={vsKwh}
                onChange={(e) => setVsKwh(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
              />
              <input
                type="text"
                required
                placeholder="Service Findings & Actions *"
                value={vsFindings}
                onChange={(e) => setVsFindings(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
              />
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F172A] text-white font-semibold"
                >
                  Complete Visit &amp; Post Journal
                </button>
              )}
            </form></Allow>
          </div>
        </div>
      )}

      {/* SUBTAB 3: PAYG INSTALMENT PLANS & AUTOMATIC ARREARS */}
      {subTab === 'payg_arrears' && (
        <div className="space-y-4">
          <div className="rounded-[8px] border border-amber-200 bg-amber-50/70 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <p className="font-bold text-amber-900">
                Automatic PAYG Arrears &amp; Lockout Engine
              </p>
              <p className="text-amber-800">
                Grace window: {data?.resolved_policy.payg_grace_days ?? 3} days · Lockout threshold:{' '}
                {data?.resolved_policy.payg_arrears_lockout_days ?? 7} days · Late fee:{' '}
                {((data?.resolved_policy.payg_late_fee_bps ?? 0) / 100).toFixed(2)}%
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={arrearsAsOfDate}
                onChange={(e) => setArrearsAsOfDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-[6px] border border-amber-300 bg-white font-mono text-xs"
              />
              {!isReadOnlyRole && (
                <Allow need="inventory.adjust"><button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleEvaluateArrears()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-amber-700 hover:bg-amber-800 text-white font-semibold"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Run Arrears &amp; Lockout Scan</span>
                </button></Allow>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Allow need="ledger.post"><form
              onSubmit={handleCreatePaygPlan}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
                <BatteryCharging className="w-4 h-4 text-[#0F5132]" />
                <span>Originate PAYG Solar Plan (1120)</span>
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Customer Full Name *"
                  value={pgCustomer}
                  onChange={(e) => setPgCustomer(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <input
                  type="text"
                  placeholder="Phone (07...)"
                  value={pgPhone}
                  onChange={(e) => setPgPhone(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <input
                  type="text"
                  placeholder="Kit / Inverter Serial No"
                  value={pgSerial}
                  onChange={(e) => setPgSerial(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="text"
                  placeholder="PAYG Device Lock ID"
                  value={pgLockId}
                  onChange={(e) => setPgLockId(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Kit Price KES
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={pgPrincipalKes}
                    onChange={(e) => setPgPrincipalKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Down Deposit KES
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={pgDepositKes}
                    onChange={(e) => setPgDepositKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Hardware Cost KES
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={pgCostKes}
                    onChange={(e) => setPgCostKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                      Inst. Count
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={pgCount}
                      onChange={(e) => setPgCount(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                      Every (Days)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={pgIntervalDays}
                      onChange={(e) => setPgIntervalDays(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                  Start Date
                </label>
                <input
                  type="date"
                  value={pgStartDate}
                  onChange={(e) => setPgStartDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F5132] text-white font-semibold"
                >
                  Create PAYG Plan &amp; Post 1120
                </button>
              )}
            </form></Allow>

            <Allow need="ledger.post"><form
              onSubmit={handleRecordPaygPayment}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-[#0F5132]" />
                <span>Collect PAYG Instalment &amp; Generate Unlock Token</span>
              </h4>
              <MazeSelect
                value={pgPayPlanId}
                onChange={(e) => setPgPayPlanId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="">Select PAYG Customer Account</option>
                {(data?.payg_plans || []).map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.account_no} · {pl.customer_name} · Bal {fmtKes(pl.balance_minor)} ({pl.lock_status})
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min="1"
                  placeholder="Amount KES"
                  value={pgPayAmtKes}
                  onChange={(e) => setPgPayAmtKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <MazeSelect
                  value={pgPayMethod}
                  onChange={(e) => setPgPayMethod(e.target.value as EnergyPaymentMethod)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="mpesa">M-Pesa (1020)</option>
                  <option value="cash">Cash (1010)</option>
                  <option value="bank">Bank (1030)</option>
                </MazeSelect>
                <input
                  type="text"
                  placeholder="M-Pesa Ref"
                  value={pgPayRef}
                  onChange={(e) => setPgPayRef(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F172A] text-white font-semibold"
                >
                  Receive Payment &amp; Unlock Kit
                </button>
              )}

              <div className="space-y-1.5 max-h-48 overflow-y-auto pt-2">
                {(data?.payg_plans || []).map((pl) => (
                  <div
                    key={pl.id}
                    className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-2 flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {pl.account_no} · {pl.customer_name}
                      </p>
                      <p className="text-[11px] text-[#64748B] font-mono">
                        Bal {fmtKes(pl.balance_minor)} · Token {pl.last_token_code || '—'} ·{' '}
                        {pl.arrears_days}d overdue
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[10px] font-bold ${
                        pl.lock_status === 'LOCKED'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : pl.lock_status === 'ARREARS_WARNING'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-emerald-50 text-[#0F5132] border border-emerald-200'
                      }`}
                    >
                      {pl.lock_status === 'LOCKED' ? (
                        <Lock className="w-3 h-3" />
                      ) : (
                        <Unlock className="w-3 h-3" />
                      )}
                      {pl.lock_status}
                    </span>
                  </div>
                ))}
              </div>
            </form></Allow>
          </div>
        </div>
      )}

      {/* SUBTAB 4: LPG CYLINDER DEPOSITS (2310) & FUEL PUMP SHIFT RECON */}
      {subTab === 'lpg_fuel' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* LPG Cylinders Stock & Deposit Rate */}
            <Allow need="inventory.adjust"><form
              onSubmit={handleSaveLpgCylinder}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-orange-600" />
                <span>LPG Cylinder Stock &amp; Deposit Liability Setup (2310)</span>
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Brand (e.g. K-Gas)"
                  value={lpgBrand}
                  onChange={(e) => setLpgBrand(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <MazeSelect
                  value={lpgSize}
                  onChange={(e) => setLpgSize(e.target.value as LpgSizeKg)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="6KG">6 KG</option>
                  <option value="13KG">13 KG</option>
                  <option value="50KG">50 KG</option>
                  <option value="22_5KG">22.5 KG</option>
                  <option value="3KG">3 KG</option>
                </MazeSelect>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                  <input
                    type="number"
                    min="0"
                    placeholder="Full"
                    title="Full cylinders on hand"
                    value={lpgFullQty}
                    onChange={(e) => setLpgFullQty(e.target.value)}
                    className="px-2 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                  <input
                    type="number"
                    min="0"
                    placeholder="Empty"
                    title="Empty shells on hand"
                    value={lpgEmptyQty}
                    onChange={(e) => setLpgEmptyQty(e.target.value)}
                    className="px-2 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <input
                  type="number"
                  min="0"
                  placeholder="Deposit KES"
                  value={lpgDepositKes}
                  onChange={(e) => setLpgDepositKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Refill Price KES"
                  value={lpgRefillKes}
                  onChange={(e) => setLpgRefillKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Refill Cost KES"
                  value={lpgCostKes}
                  onChange={(e) => setLpgCostKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F5132] text-white font-semibold"
                >
                  Save Cylinder SKU
                </button>
              )}

              <div className="space-y-1.5 pt-2">
                {(data?.lpg_cylinders || []).map((c) => (
                  <div
                    key={c.id}
                    className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-2 flex items-center justify-between"
                  >
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {c.brand_name} ({c.size_kg}) · Full {c.full_qty} / Empty {c.empty_qty}
                      </p>
                      <p className="text-[11px] text-[#64748B] font-mono">
                        Deposits Held: {c.issued_customer_deposits_qty} · Liability 2310:{' '}
                        <strong>{fmtKes(c.total_deposit_liability_minor)}</strong>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </form></Allow>

            {/* LPG Deposit / Swap / Refund Transaction */}
            <Allow need="ledger.post"><form
              onSubmit={handleLpgTransaction}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A]">
                Issue Deposit / Swap Refill / Refund Deposit (2310)
              </h4>
              <MazeSelect
                value={lpgTxCylId}
                onChange={(e) => setLpgTxCylId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="">Select LPG Cylinder Brand &amp; Size</option>
                {(data?.lpg_cylinders || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.brand_name} {c.size_kg} (Full {c.full_qty} · Dep {fmtKes(c.deposit_per_cylinder_minor)})
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <MazeSelect
                  value={lpgTxType}
                  onChange={(e) => setLpgTxType(e.target.value as LpgTransactionType)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="ISSUE_DEPOSIT">Issue New Cylinder (+2310)</option>
                  <option value="SWAP_REFILL">Swap Empty Refill (4026)</option>
                  <option value="RETURN_REFUND">Refund Deposit (-2310)</option>
                  <option value="RESTOCK_FULL">Restock Filled Cylinders</option>
                </MazeSelect>
                <input
                  type="number"
                  min="1"
                  placeholder="Qty"
                  value={lpgTxQty}
                  onChange={(e) => setLpgTxQty(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <MazeSelect
                  value={lpgTxPayMethod}
                  onChange={(e) => setLpgTxPayMethod(e.target.value as EnergyPaymentMethod)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="mpesa">M-Pesa (1020)</option>
                  <option value="cash">Cash (1010)</option>
                  <option value="bank">Bank (1030)</option>
                </MazeSelect>
              </div>
              <input
                type="text"
                placeholder="Customer / Dealer Name"
                value={lpgTxCustomer}
                onChange={(e) => setLpgTxCustomer(e.target.value)}
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
              />
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F172A] text-white font-semibold"
                >
                  Post LPG Transaction &amp; Journal
                </button>
              )}
            </form></Allow>
          </div>

          {/* Fuel Pump & Meter Shift Reconciliation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Allow need="inventory.adjust"><form
              onSubmit={handleSaveFuelPump}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
                <Gauge className="w-4 h-4 text-[#0F5132]" />
                <span>Fuel Forecourt Dispenser &amp; Nozzles</span>
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Pump Code"
                  value={pumpCode}
                  onChange={(e) => setPumpCode(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Nozzle"
                  value={nozzleCode}
                  onChange={(e) => setNozzleCode(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <MazeSelect
                  value={pumpGrade}
                  onChange={(e) => setPumpGrade(e.target.value as FuelGrade)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="PMS">Super Petrol (PMS)</option>
                  <option value="AGO">Diesel (AGO)</option>
                  <option value="IK">Kerosene (IK)</option>
                  <option value="AUTOGAS">Autogas</option>
                </MazeSelect>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Opening Meter (L)"
                  value={pumpMeterLitres}
                  onChange={(e) => setPumpMeterLitres(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Pump Price/L KES"
                  value={pumpPriceKes}
                  onChange={(e) => setPumpPriceKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Landed Cost/L KES"
                  value={pumpCostKes}
                  onChange={(e) => setPumpCostKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F5132] text-white font-semibold"
                >
                  Save Dispenser Nozzle
                </button>
              )}
            </form></Allow>

            <Allow need="ledger.post"><form
              onSubmit={handleReconcileFuelShift}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A]">
                Close Pump Shift &amp; Meter Reconciliation (4026 / 5235)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={reconPumpId}
                  onChange={(e) => setReconPumpId(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="">Select Dispenser Nozzle</option>
                  {(data?.fuel_pumps || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.pump_code}/{p.nozzle_code} ({p.fuel_grade}) · Open {(p.current_meter_ml / 1000).toFixed(2)}L
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="text"
                  required
                  placeholder="Pump Attendant Name *"
                  value={reconAttendant}
                  onChange={(e) => setReconAttendant(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="Closing Meter (Litres) *"
                  value={reconClosingLitres}
                  onChange={(e) => setReconClosingLitres(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Test Return (Litres)"
                  value={reconTestLitres}
                  onChange={(e) => setReconTestLitres(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Cash Collected KES"
                  value={reconCashKes}
                  onChange={(e) => setReconCashKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="M-Pesa Collected KES"
                  value={reconMpesaKes}
                  onChange={(e) => setReconMpesaKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Card / Fuel Card KES"
                  value={reconCardKes}
                  onChange={(e) => setReconCardKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Fleet Credit (1100) KES"
                  value={reconCreditKes}
                  onChange={(e) => setReconCreditKes(e.target.value)}
                  className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#0F172A] text-white font-semibold"
                >
                  Reconcile Shift &amp; Post Journal
                </button>
              )}
              {(data?.fuel_reconciliations || []).slice(0, 4).map((r) => (
                <div
                  key={r.id}
                  className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-1.5 flex items-center justify-between text-[11px]"
                >
                  <span>
                    {r.shift_no} · {r.attendant_name} · {(r.metered_ml / 1000).toFixed(1)}L
                  </span>
                  <span className="font-mono font-bold">
                    {r.variance_status} ({fmtKes(r.variance_minor)})
                  </span>
                </div>
              ))}
            </form></Allow>
          </div>
        </div>
      )}

      {/* SUBTAB 5: PAYBACK PERIOD, ROI & LCOE CALCULATORS */}
      {subTab === 'calculators' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-5 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs">
              <h4 className="font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
                <Calculator className="w-4 h-4 text-[#0F5132]" />
                <span>Editable Solar Financial Assumptions (Client-Side Engine)</span>
              </h4>
              <input
                type="text"
                value={calcName}
                onChange={(e) => setCalcName(e.target.value)}
                placeholder="Scenario Name"
                className="w-full px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-semibold"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    System Size (kWp)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={calcAssumptions.system_kwp}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({ ...p, system_kwp: Number(e.target.value || 0) }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Initial Capex (KES)
                  </label>
                  <input
                    type="number"
                    value={calcAssumptions.capex_kes}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({ ...p, capex_kes: Number(e.target.value || 0) }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Annual Yield (kWh/yr)
                  </label>
                  <input
                    type="number"
                    value={calcAssumptions.annual_yield_kwh}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({
                        ...p,
                        annual_yield_kwh: Number(e.target.value || 1),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Annual O&amp;M Opex (KES)
                  </label>
                  <input
                    type="number"
                    value={calcAssumptions.annual_opex_kes}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({
                        ...p,
                        annual_opex_kes: Number(e.target.value || 0),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Grid / Diesel Tariff (KES/kWh)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={calcAssumptions.grid_tariff_kes_per_kwh}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({
                        ...p,
                        grid_tariff_kes_per_kwh: Number(e.target.value || 0),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Tariff Escalation (%/yr)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={calcAssumptions.grid_escalation_pct}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({
                        ...p,
                        grid_escalation_pct: Number(e.target.value || 0),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Discount Rate / WACC (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={calcAssumptions.discount_rate_pct}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({
                        ...p,
                        discount_rate_pct: Number(e.target.value || 0),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Panel Degradation (%/yr)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={calcAssumptions.degradation_pct}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({
                        ...p,
                        degradation_pct: Number(e.target.value || 0),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Mid-Life Replacement (KES)
                  </label>
                  <input
                    type="number"
                    value={calcAssumptions.replacement_kes}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({
                        ...p,
                        replacement_kes: Number(e.target.value || 0),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                    Project Life (Years)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={calcAssumptions.project_life_years}
                    onChange={(e) =>
                      setCalcAssumptions((p) => ({
                        ...p,
                        project_life_years: Math.max(1, Number(e.target.value || 25)),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <Allow need="reports.view"><button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveScenario()}
                  className="w-full py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D25] text-white font-semibold"
                >
                  Save LCOE &amp; Payback Scenario
                </button></Allow>
              )}
            </div>

            <div className="xl:col-span-7 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-[8px] border border-emerald-200 bg-emerald-50/70 p-3">
                  <p className="text-[11px] font-semibold text-[#0F5132]">Simple Payback</p>
                  <p className="text-base font-bold text-[#0F172A] font-mono">
                    {lcoeResult.simple_payback_years != null
                      ? `${lcoeResult.simple_payback_years} yrs`
                      : 'N/A'}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    Disc: {lcoeResult.discounted_payback_years ?? 'N/A'} yrs
                  </p>
                </div>
                <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
                  <p className="text-[11px] font-semibold text-[#64748B]">Lifecycle ROI</p>
                  <p className="text-base font-bold text-[#0F5132] font-mono">
                    {lcoeResult.roi_pct}%
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    {lcoeResult.annualized_roi_pct}% / yr
                  </p>
                </div>
                <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
                  <p className="text-[11px] font-semibold text-[#64748B]">Solar LCOE</p>
                  <p className="text-base font-bold text-[#0F172A] font-mono">
                    KES {lcoeResult.lcoe_kes_per_kwh}/kWh
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    vs Grid KES {calcAssumptions.grid_tariff_kes_per_kwh}
                  </p>
                </div>
                <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3">
                  <p className="text-[11px] font-semibold text-[#64748B]">Project NPV</p>
                  <p className="text-base font-bold text-[#0F172A] font-mono">
                    {fmtKesInt(lcoeResult.npv_kes)}
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    {lcoeResult.lifetime_generation_kwh.toLocaleString()} kWh total
                  </p>
                </div>
              </div>

              <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3 overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-[11px] font-mono tabular-nums">
                  <thead className="text-[#64748B] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="py-1.5 pr-2">Yr</th>
                      <th className="py-1.5 pr-2">Yield kWh</th>
                      <th className="py-1.5 pr-2">Tariff</th>
                      <th className="py-1.5 pr-2">Savings</th>
                      <th className="py-1.5 pr-2">Costs</th>
                      <th className="py-1.5 pr-2">Cum. Cash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lcoeResult.year_rows.map((r) => (
                      <tr key={r.year} className="border-b border-slate-100">
                        <td className="py-1 pr-2 font-bold">{r.year}</td>
                        <td className="py-1 pr-2">{r.generation_kwh.toLocaleString()}</td>
                        <td className="py-1 pr-2">{r.grid_tariff_kes}</td>
                        <td className="py-1 pr-2 text-[#0F5132]">
                          {r.annual_savings_kes.toLocaleString()}
                        </td>
                        <td className="py-1 pr-2 text-amber-700">
                          {r.annual_cost_kes.toLocaleString()}
                        </td>
                        <td
                          className={`py-1 pr-2 font-bold ${
                            r.cumulative_cashflow_kes >= 0 ? 'text-[#0F5132]' : 'text-red-700'
                          }`}
                        >
                          {r.cumulative_cashflow_kes.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 6: REGULATOR LICENCES & EFFECTIVE POLICY RULES */}
      {subTab === 'overview_licences' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Allow need="branches.manage"><form
            onSubmit={handleSaveLicence}
            className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
          >
            <h4 className="font-bold uppercase tracking-wide text-[#0F172A] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#0F5132]" />
              <span>EPRA / KEBS / NEMA Regulator Licences</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={licAuth}
                onChange={(e) => setLicAuth(e.target.value as EnergyRegulatorAuthority)}
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="EPRA">EPRA</option>
                <option value="KEBS">KEBS</option>
                <option value="NEMA">NEMA</option>
                <option value="KRA">KRA</option>
                <option value="COUNTY_FIRE">County Fire &amp; Safety</option>
              </MazeSelect>
              <MazeSelect
                value={licCat}
                onChange={(e) => setLicCat(e.target.value as EnergyLicenceCategory)}
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="SOLAR_T1">EPRA Solar Technician T1</option>
                <option value="SOLAR_T2">EPRA Solar Technician T2</option>
                <option value="SOLAR_T3">EPRA Solar Technician T3</option>
                <option value="SOLAR_CONTRACTOR">EPRA Solar Contractor</option>
                <option value="PETROLEUM_RETAIL">Petroleum Retail Station</option>
                <option value="LPG_RETAIL">LPG Cylinder Retail</option>
                <option value="METER_CALIBRATION">Pump Meter Calibration</option>
              </MazeSelect>
              <input
                type="text"
                placeholder="Licence Number (NEEDS_VERIFICATION if pending)"
                value={licNum}
                onChange={(e) => setLicNum(e.target.value)}
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
              />
              <input
                type="text"
                required
                placeholder="Licence Holder Name *"
                value={licHolder}
                onChange={(e) => setLicHolder(e.target.value)}
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0]"
              />
              <input
                type="date"
                value={licExpiry}
                onChange={(e) => setLicExpiry(e.target.value)}
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
              />
              <MazeSelect
                value={licStatus}
                onChange={(e) =>
                  setLicStatus(e.target.value as EnergyPolicyVerificationStatus)
                }
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                <option value="VERIFIED">VERIFIED</option>
              </MazeSelect>
            </div>
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-[6px] bg-[#0F5132] text-white font-semibold"
              >
                Save Regulator Licence
              </button>
            )}
            <div className="space-y-1.5 pt-2">
              {(data?.licences || []).map((l) => (
                <div
                  key={l.id}
                  className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-2 flex items-center justify-between"
                >
                  <div>
                    <p className="font-bold text-[#0F172A]">
                      {l.authority} {l.licence_category} · {l.licence_number}
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      {l.holder_name} · Exp {l.expiry_date || 'N/A'}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-[4px] text-[10px] font-bold ${
                      l.verification_status === 'VERIFIED'
                        ? 'bg-emerald-50 text-[#0F5132] border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {l.verification_status}
                  </span>
                </div>
              ))}
            </div>
          </form></Allow>

          <Allow need="branches.manage"><form
            onSubmit={handleSavePolicy}
            className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
          >
            <h4 className="font-bold uppercase tracking-wide text-[#0F172A]">
              Effective-Dated Energy Policy &amp; Tax Rules
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={polKey}
                onChange={(e) => setPolKey(e.target.value as EnergyPolicyRuleKey)}
                className="sm:col-span-2 px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white font-mono"
              >
                <option value="ENERGY_SOLAR_VAT_RATE_BPS">ENERGY_SOLAR_VAT_RATE_BPS</option>
                <option value="ENERGY_FUEL_VAT_RATE_BPS">ENERGY_FUEL_VAT_RATE_BPS</option>
                <option value="ENERGY_LPG_VAT_RATE_BPS">ENERGY_LPG_VAT_RATE_BPS</option>
                <option value="PAYG_GRACE_DAYS">PAYG_GRACE_DAYS</option>
                <option value="PAYG_ARREARS_LOCKOUT_DAYS">PAYG_ARREARS_LOCKOUT_DAYS</option>
                <option value="PAYG_LATE_FEE_BPS">PAYG_LATE_FEE_BPS</option>
                <option value="LPG_DEFAULT_6KG_DEPOSIT_MINOR">LPG_DEFAULT_6KG_DEPOSIT_MINOR</option>
                <option value="LPG_DEFAULT_13KG_DEPOSIT_MINOR">LPG_DEFAULT_13KG_DEPOSIT_MINOR</option>
                <option value="LPG_DEFAULT_50KG_DEPOSIT_MINOR">LPG_DEFAULT_50KG_DEPOSIT_MINOR</option>
                <option value="FUEL_PUMP_VARIANCE_TOLERANCE_BPS">
                  FUEL_PUMP_VARIANCE_TOLERANCE_BPS
                </option>
                <option value="WARRANTY_PROVISION_BPS">WARRANTY_PROVISION_BPS</option>
              </MazeSelect>
              <input
                type="number"
                placeholder="Integer Value (bps / days / minor)"
                value={polValInt}
                onChange={(e) => setPolValInt(e.target.value)}
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
              />
              <input
                type="text"
                placeholder="Optional Text Code"
                value={polTextVal}
                onChange={(e) => setPolTextVal(e.target.value)}
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
              />
              <input
                type="date"
                value={polEffFrom}
                onChange={(e) => setPolEffFrom(e.target.value)}
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
              />
              <MazeSelect
                value={polStatus}
                onChange={(e) =>
                  setPolStatus(e.target.value as EnergyPolicyVerificationStatus)
                }
                className="px-2.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                <option value="VERIFIED">VERIFIED</option>
              </MazeSelect>
            </div>
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-[6px] bg-[#0F172A] text-white font-semibold"
              >
                Update Effective-Dated Rule
              </button>
            )}
            <div className="space-y-1 max-h-48 overflow-y-auto pt-2">
              {(data?.policies || []).map((r) => (
                <div
                  key={r.id}
                  className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[11px]"
                >
                  <span className="font-mono min-w-0 flex-1 break-all">
                    {r.rule_key} = {r.text_value || r.value_int} (eff {r.effective_from})
                  </span>
                  <span
                    className={`font-bold shrink-0 self-start sm:self-center whitespace-nowrap ${
                      r.verification_status === 'VERIFIED' ? 'text-[#0F5132]' : 'text-amber-700'
                    }`}
                  >
                    {r.verification_status === 'VERIFIED' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 inline" />
                    ) : (
                      'NEEDS_VERIFICATION'
                    )}
                  </span>
                </div>
              ))}
            </div>
          </form></Allow>
        </div>
      )}
    </div>
  );
};
