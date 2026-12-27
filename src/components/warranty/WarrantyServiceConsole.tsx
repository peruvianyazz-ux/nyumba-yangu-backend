import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Link2,
  PackageCheck,
  Plus,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import { warrantyApi } from '../../lib/warrantyApi.ts';
import { validateImeiLuhn } from '../../shared/inventory/itemModel.ts';
import type { VendorSku } from '../../shared/types.ts';
import type {
  AccessoryCompatibilityType,
  RefurbConditionGrade,
  RepairLineType,
  RepairOrderStatus,
  SupplierClaimSettlementMethod,
  WarrantyBootstrapResponse,
  WarrantyPolicyRuleRecord,
} from '../../shared/warranty/types.ts';

type WarrantySubTab =
  | 'serials_refurb'
  | 'warranties_compat'
  | 'repairs'
  | 'supplier_claims'
  | 'reports_provisions';

interface WarrantyServiceConsoleProps {
  sessionToken: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const fmtKes = (minor: number | null | undefined): string =>
  `KES ${(Math.round(Number(minor || 0)) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtBps = (bps: number | null | undefined): string =>
  `${(Math.round(Number(bps || 0)) / 100).toFixed(2)}%`;

const todayIso = () => new Date().toISOString().slice(0, 10);

const REPAIR_STATUS_FLOW: RepairOrderStatus[] = [
  'INTAKE',
  'DIAGNOSED',
  'AWAITING_PARTS',
  'IN_REPAIR',
  'QA_READY',
  'COMPLETED',
  'CANCELLED',
];

export const WarrantyServiceConsole: React.FC<WarrantyServiceConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<WarrantySubTab>('serials_refurb');
  const [data, setData] = useState<WarrantyBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serialFilter, setSerialFilter] = useState('');

  // Capture Serial / IMEI state
  const [capMode, setCapMode] = useState<'RECEIPT' | 'SALE'>('RECEIPT');
  const [capSkuId, setCapSkuId] = useState('');
  const [capItemName, setCapItemName] = useState('');
  const [capSerialNo, setCapSerialNo] = useState('');
  const [capImei1, setCapImei1] = useState('');
  const [capImei2, setCapImei2] = useState('');
  const [capCostKes, setCapCostKes] = useState('0');
  const [capSupplierName, setCapSupplierName] = useState('');
  const [capReceiptNo, setCapReceiptNo] = useState('');
  const [capCustomerName, setCapCustomerName] = useState('');
  const [capCustomerPhone, setCapCustomerPhone] = useState('');
  const [capWarrantyMonths, setCapWarrantyMonths] = useState('12');
  const [capRegisterWarranty, setCapRegisterWarranty] = useState(true);

  // Refurbish grading state
  const [refSerialId, setRefSerialId] = useState('');
  const [refGrade, setRefGrade] = useState<RefurbConditionGrade>('GRADE_A');
  const [refCostKes, setRefCostKes] = useState('0');
  const [refResaleKes, setRefResaleKes] = useState('');
  const [refInspector, setRefInspector] = useState('');
  const [refNotes, setRefNotes] = useState('');

  // Manual warranty registration
  const [wRegSerialId, setWRegSerialId] = useState('');
  const [wRegCustomer, setWRegCustomer] = useState('');
  const [wRegPhone, setWRegPhone] = useState('');
  const [wRegMonths, setWRegMonths] = useState('12');

  // Replacement tracking
  const [repOrigSerialId, setRepOrigSerialId] = useState('');
  const [repNewSerialId, setRepNewSerialId] = useState('');
  const [repWarrantyId, setRepWarrantyId] = useState('');
  const [repDisposition, setRepDisposition] = useState<'RETURNED' | 'MAINTENANCE' | 'WRITTEN_OFF'>('RETURNED');
  const [repReason, setRepReason] = useState('');

  // Accessory compatibility links
  const [accPrimarySkuId, setAccPrimarySkuId] = useState('');
  const [accPrimaryName, setAccPrimaryName] = useState('');
  const [accChildSkuId, setAccChildSkuId] = useState('');
  const [accChildName, setAccChildName] = useState('');
  const [accType, setAccType] = useState<AccessoryCompatibilityType>('RECOMMENDED');
  const [accNotes, setAccNotes] = useState('');

  // Repair Order form
  const [roSerialId, setRoSerialId] = useState('');
  const [roItemName, setRoItemName] = useState('');
  const [roCustomer, setRoCustomer] = useState('');
  const [roPhone, setRoPhone] = useState('');
  const [roFault, setRoFault] = useState('');
  const [roTech, setRoTech] = useState('');
  const [roWarrantyId, setRoWarrantyId] = useState('');
  const [roCovered, setRoCovered] = useState(false);
  const [roPaymentMethod, setRoPaymentMethod] = useState('cash');
  const [roDraftLines, setRoDraftLines] = useState<
    Array<{
      line_type: RepairLineType;
      sku_id: string;
      description: string;
      qty: string;
      cost_kes: string;
      price_kes: string;
      deduct_stock: boolean;
    }>
  >([
    {
      line_type: 'LABOUR',
      sku_id: '',
      description: 'Bench diagnostics & repair labour',
      qty: '1',
      cost_kes: '800',
      price_kes: '1500',
      deduct_stock: false,
    },
  ]);

  // Supplier warranty claim form
  const [scSupplier, setScSupplier] = useState('');
  const [scSerialId, setScSerialId] = useState('');
  const [scItemName, setScItemName] = useState('');
  const [scDefect, setScDefect] = useState('');
  const [scExpectedKes, setScExpectedKes] = useState('');
  const [scSettleAmounts, setScSettleAmounts] = useState<Record<string, string>>({});
  const [scSettleMethods, setScSettleMethods] = useState<Record<string, SupplierClaimSettlementMethod>>({});

  // Rules verification editor
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await warrantyApi.getBootstrap(sessionToken);
      setData(res);
      const nextDrafts: Record<string, string> = {};
      for (const r of res.rules) {
        nextDrafts[r.id] = String(r.value_int);
      }
      setRuleDrafts(nextDrafts);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load warranty & repair data', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const skuLookup = useMemo(() => {
    const m = new Map<string, VendorSku>();
    for (const s of skus) m.set(s.id, s);
    return m;
  }, [skus]);

  const imei1Valid = useMemo(() => {
    const trimmed = capImei1.trim();
    return trimmed ? validateImeiLuhn(trimmed) : null;
  }, [capImei1]);

  const imei2Valid = useMemo(() => {
    const trimmed = capImei2.trim();
    return trimmed ? validateImeiLuhn(trimmed) : null;
  }, [capImei2]);

  const filteredSerials = useMemo(() => {
    const list = data?.serial_units || [];
    const q = serialFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.serial_no.toLowerCase().includes(q) ||
        (s.imei_1 || '').toLowerCase().includes(q) ||
        (s.item_name || s.sku_id).toLowerCase().includes(q) ||
        (s.customer_name || '').toLowerCase().includes(q)
    );
  }, [data?.serial_units, serialFilter]);

  const handleSelectCaptureSku = (skuId: string) => {
    setCapSkuId(skuId);
    const s = skuLookup.get(skuId);
    if (s) {
      setCapItemName(s.name);
      setCapCostKes(String(s.cost_price || 0));
    }
  };

  const handleCaptureSerial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    if (!capSkuId.trim() || !capSerialNo.trim()) {
      onNotify('Select or enter a SKU and serial number.', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await warrantyApi.captureSerial(sessionToken, {
        capture_mode: capMode,
        sku_id: capSkuId.trim(),
        item_name: capItemName.trim() || capSkuId.trim(),
        serial_no: capSerialNo.trim(),
        imei_1: capImei1.trim() || undefined,
        imei_2: capImei2.trim() || undefined,
        unit_cost_minor: Math.round(Number(capCostKes || 0) * 100),
        supplier_name: capMode === 'RECEIPT' ? capSupplierName.trim() || undefined : undefined,
        receipt_no: capMode === 'SALE' ? capReceiptNo.trim() || undefined : undefined,
        customer_name: capMode === 'SALE' ? capCustomerName.trim() || undefined : undefined,
        customer_phone: capMode === 'SALE' ? capCustomerPhone.trim() || undefined : undefined,
        warranty_months: Number(capWarrantyMonths || 12),
        register_warranty: capMode === 'SALE' ? capRegisterWarranty : false,
      });
      const r = res as { warranty_expiry_date?: string | null };
      onNotify(
        capMode === 'SALE' && r.warranty_expiry_date
          ? `Serial ${capSerialNo} sold & warranty active until ${r.warranty_expiry_date}`
          : `Serial ${capSerialNo} captured (${capMode})`,
        'ok'
      );
      setCapSerialNo('');
      setCapImei1('');
      setCapImei2('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to capture serial/IMEI', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRefurbGrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !refSerialId) return;
    setBusy(true);
    try {
      await warrantyApi.gradeRefurbishedUnit(sessionToken, {
        serial_unit_id: refSerialId,
        condition_grade: refGrade,
        refurb_cost_minor: Math.round(Number(refCostKes || 0) * 100),
        resale_price_minor: refResaleKes.trim() ? Math.round(Number(refResaleKes) * 100) : undefined,
        inspector_name: refInspector.trim() || undefined,
        checklist_notes: refNotes.trim() || undefined,
      });
      onNotify(`Refurbishment grade ${refGrade} recorded`, 'ok');
      setRefSerialId('');
      setRefNotes('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Refurb grading failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleManualWarranty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !wRegSerialId) return;
    setBusy(true);
    try {
      const res = await warrantyApi.saveWarrantyRegistration(sessionToken, {
        serial_unit_id: wRegSerialId,
        customer_name: wRegCustomer.trim() || undefined,
        customer_phone: wRegPhone.trim() || undefined,
        warranty_months: Number(wRegMonths || 12),
      });
      const r = res as { warranty_expiry_date?: string };
      onNotify(`Warranty registered through ${r.warranty_expiry_date || ''}`, 'ok');
      setWRegSerialId('');
      setWRegCustomer('');
      setWRegPhone('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Warranty registration failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleReplacement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !repOrigSerialId || !repNewSerialId) return;
    setBusy(true);
    try {
      await warrantyApi.createReplacement(sessionToken, {
        original_serial_unit_id: repOrigSerialId,
        replacement_serial_unit_id: repNewSerialId,
        warranty_registration_id: repWarrantyId || undefined,
        defective_disposition: repDisposition,
        replacement_reason: repReason.trim() || 'Warranty unit replacement',
      });
      onNotify('Replacement unit issued and ledger updated', 'ok');
      setRepOrigSerialId('');
      setRepNewSerialId('');
      setRepReason('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Replacement failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddAccessoryLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !accPrimarySkuId || !accChildSkuId) return;
    setBusy(true);
    try {
      await warrantyApi.saveAccessoryLink(sessionToken, {
        primary_sku_id: accPrimarySkuId.trim(),
        primary_sku_name: accPrimaryName.trim() || accPrimarySkuId.trim(),
        accessory_sku_id: accChildSkuId.trim(),
        accessory_sku_name: accChildName.trim() || accChildSkuId.trim(),
        compatibility_type: accType,
        notes: accNotes.trim() || undefined,
      });
      onNotify('Accessory compatibility link saved', 'ok');
      setAccChildSkuId('');
      setAccChildName('');
      setAccNotes('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save compatibility link', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAccessoryLink = async (id: string) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await warrantyApi.removeAccessoryLink(sessionToken, id);
      onNotify('Compatibility link removed', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove link', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRepair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await warrantyApi.createRepairOrder(sessionToken, {
        serial_unit_id: roSerialId || undefined,
        item_name: roItemName.trim(),
        customer_name: roCustomer.trim() || 'Walk-in Customer',
        customer_phone: roPhone.trim() || undefined,
        warranty_registration_id: roWarrantyId || undefined,
        is_warranty_covered: roCovered,
        fault_description: roFault.trim(),
        technician_name: roTech.trim() || undefined,
        payment_method: roPaymentMethod,
        lines: roDraftLines
          .filter((l) => l.description.trim())
          .map((l) => ({
            line_type: l.line_type,
            sku_id: l.sku_id.trim() || undefined,
            description: l.description.trim(),
            qty: Math.max(0.1, Number(l.qty || 1)),
            unit_cost_minor: Math.round(Number(l.cost_kes || 0) * 100),
            unit_price_minor: Math.round(Number(l.price_kes || 0) * 100),
            deduct_stock: l.deduct_stock,
          })),
      });
      onNotify('Repair order created', 'ok');
      setRoSerialId('');
      setRoItemName('');
      setRoCustomer('');
      setRoFault('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create repair order', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceRepairStatus = async (repairId: string, nextStatus: RepairOrderStatus) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await warrantyApi.updateRepairStatus(sessionToken, repairId, { status: nextStatus });
      onNotify(`Repair order moved to ${nextStatus}`, 'ok');
      await loadData();
      if (nextStatus === 'COMPLETED') {
        onRefreshErp?.();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update repair status', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSupplierClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await warrantyApi.createSupplierClaim(sessionToken, {
        supplier_name: scSupplier.trim(),
        serial_unit_id: scSerialId || undefined,
        item_name: scItemName.trim(),
        defect_summary: scDefect.trim(),
        expected_recovery_minor: Math.round(Number(scExpectedKes || 0) * 100),
        recognize_receivable: true,
      });
      onNotify('Supplier RMA claim submitted', 'ok');
      setScSupplier('');
      setScItemName('');
      setScDefect('');
      setScExpectedKes('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to submit supplier claim', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSettleClaim = async (claimId: string) => {
    if (isReadOnlyRole) return;
    const recoveredKes = Number(scSettleAmounts[claimId] || 0);
    if (recoveredKes <= 0) {
      onNotify('Enter a positive recovery amount in KES.', 'err');
      return;
    }
    setBusy(true);
    try {
      await warrantyApi.settleSupplierClaim(sessionToken, claimId, {
        settlement_method: scSettleMethods[claimId] || 'CREDIT_NOTE',
        recovered_minor: Math.round(recoveredKes * 100),
        close_claim: true,
      });
      onNotify('Supplier warranty claim settled & journal posted', 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to settle claim', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncWarrantyProvision = async () => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = (await warrantyApi.syncWarrantyProvision(sessionToken, {})) as {
        action?: string;
        amount_minor?: number;
        status?: string;
      };
      onNotify(
        `Prompt 13 Warranty Provision ${res.action || 'UPDATED'} (${fmtKes(res.amount_minor || 0)} · ${res.status || ''})`,
        'ok'
      );
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to sync warranty provision', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRule = async (rule: WarrantyPolicyRuleRecord) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const valInt = Math.max(0, Math.round(Number(ruleDrafts[rule.id] ?? rule.value_int)));
      await warrantyApi.saveRule(sessionToken, {
        id: rule.id,
        rule_key: rule.rule_key,
        value_int: valInt,
        unit: rule.unit,
        effective_from: todayIso(),
        verification_status: 'VERIFIED',
        notes: rule.notes || undefined,
      });
      onNotify(`Rule ${rule.rule_key} verified`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to verify rule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const inStockSerials = useMemo(
    () => (data?.serial_units || []).filter((s) => s.status === 'IN_STOCK'),
    [data?.serial_units]
  );

  const tabs: ReadonlyArray<{ id: WarrantySubTab; label: string }> = [
    { id: 'serials_refurb', label: 'Serials, IMEI & Refurb' },
    { id: 'warranties_compat', label: 'Warranties & Accessories' },
    { id: 'repairs', label: 'Repair Orders' },
    { id: 'supplier_claims', label: 'Supplier Claims' },
    { id: 'reports_provisions', label: 'Reports & Provisions' },
  ];

  const est = data?.reports.warranty_liability_estimate;
  const repAnalysis = data?.reports.repair_cost_analysis;

  return (
    <div className="space-y-5">
      {/* Header & Top Action Bar */}
      <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-[#0F172A]">
            Serial &amp; IMEI, Warranty, Repairs &amp; Refurbished Stock
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Capture serials/IMEIs at receipt and sale · Manage warranty claims, technician repairs, stock grading &amp; Prompt 13 provisions
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Key Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5">
          <p className="text-xs text-[#64748B]">Active Warranties</p>
          <p className="text-lg font-mono font-bold text-[#0F172A] mt-1 tabular-nums">
            {est?.active_warranties_count ?? 0}
          </p>
          <p className="text-[11px] text-[#64748B] mt-0.5">
            {est?.expiring_within_30d_count ?? 0} expiring in 30d
          </p>
        </div>
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5">
          <p className="text-xs text-[#64748B]">Open Repair Orders</p>
          <p className="text-lg font-mono font-bold text-[#0F172A] mt-1 tabular-nums">
            {repAnalysis?.open_orders ?? 0}
          </p>
          <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
            {repAnalysis?.completed_orders ?? 0} completed
          </p>
        </div>
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5">
          <p className="text-xs text-[#64748B]">Supplier Expected Recovery</p>
          <p className="text-lg font-mono font-bold text-[#0F172A] mt-1 tabular-nums">
            {fmtKes(est?.open_supplier_expected_recovery_minor)}
          </p>
          <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
            {fmtKes(repAnalysis?.supplier_recovered_minor)} recovered
          </p>
        </div>
        <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-3.5">
          <p className="text-xs text-[#64748B]">Net Warranty Liability Est.</p>
          <p className="text-lg font-mono font-bold text-[#0F5132] mt-1 tabular-nums">
            {fmtKes(est?.net_estimated_liability_minor)}
          </p>
          <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
            Active Provision: {fmtKes(est?.current_active_provision_remaining_minor)}
          </p>
        </div>
      </div>

      {/* Sub-tab Navigation */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1 p-1 bg-[#F1F5F9] rounded-[8px]">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`px-2.5 py-2 rounded-[6px] text-xs font-semibold min-w-0 text-center truncate transition-colors ${
              subTab === t.id
                ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs'
                : 'text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: SERIALS, IMEI & REFURBISHED STOCK */}
      {subTab === 'serials_refurb' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {/* Capture Serial / IMEI at Receipt or Sale */}
            <Allow need="sales.create|inventory.adjust"><form
              onSubmit={handleCaptureSerial}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0F172A]">Capture Serial &amp; IMEI</h3>
                <div className="flex items-center gap-1 p-0.5 bg-[#F1F5F9] rounded-[6px]">
                  <button
                    type="button"
                    onClick={() => setCapMode('RECEIPT')}
                    className={`px-2.5 py-1 rounded-[4px] text-xs font-semibold ${
                      capMode === 'RECEIPT' ? 'bg-[#FFFFFF] text-[#0F172A]' : 'text-[#64748B]'
                    }`}
                  >
                    At Receipt
                  </button>
                  <button
                    type="button"
                    onClick={() => setCapMode('SALE')}
                    className={`px-2.5 py-1 rounded-[4px] text-xs font-semibold ${
                      capMode === 'SALE' ? 'bg-[#FFFFFF] text-[#0F172A]' : 'text-[#64748B]'
                    }`}
                  >
                    At Sale
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Catalog SKU</label>
                  {skus.length > 0 ? (
                    <MazeSelect
                      value={capSkuId}
                      onChange={(e) => handleSelectCaptureSku(e.target.value)}
                      className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                    >
                      <option value="">Select product SKU...</option>
                      {skus.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.id})
                        </option>
                      ))}
                    </MazeSelect>
                  ) : (
                    <input
                      type="text"
                      value={capSkuId}
                      onChange={(e) => setCapSkuId(e.target.value)}
                      placeholder="e.g. sku_phone_01"
                      className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                    />
                  )}
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Item Name</label>
                  <input
                    type="text"
                    required
                    value={capItemName}
                    onChange={(e) => setCapItemName(e.target.value)}
                    placeholder="Device or appliance name"
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Serial No *</label>
                  <input
                    type="text"
                    required
                    value={capSerialNo}
                    onChange={(e) => setCapSerialNo(e.target.value)}
                    placeholder="SN-908812"
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">
                    IMEI 1 {imei1Valid?.valid === true ? '· Valid' : imei1Valid?.valid === false ? '· Checksum Error' : ''}
                  </label>
                  <input
                    type="text"
                    value={capImei1}
                    onChange={(e) => setCapImei1(e.target.value)}
                    placeholder="15 digits"
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">
                    IMEI 2 {imei2Valid?.valid === true ? '· Valid' : imei2Valid?.valid === false ? '· Checksum Error' : ''}
                  </label>
                  <input
                    type="text"
                    value={capImei2}
                    onChange={(e) => setCapImei2(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
              </div>

              {capMode === 'RECEIPT' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-[#475569] mb-1">Unit Cost (KES)</label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={capCostKes}
                      onChange={(e) => setCapCostKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#475569] mb-1">Supplier</label>
                    <input
                      type="text"
                      value={capSupplierName}
                      onChange={(e) => setCapSupplierName(e.target.value)}
                      placeholder="Distributor name"
                      className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#475569] mb-1">Warranty (Months)</label>
                    <input
                      type="number"
                      min="0"
                      value={capWarrantyMonths}
                      onChange={(e) => setCapWarrantyMonths(e.target.value)}
                      className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-[#475569] mb-1">Customer Name</label>
                      <input
                        type="text"
                        value={capCustomerName}
                        onChange={(e) => setCapCustomerName(e.target.value)}
                        placeholder="Customer name"
                        className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-[#475569] mb-1">Phone</label>
                      <input
                        type="text"
                        value={capCustomerPhone}
                        onChange={(e) => setCapCustomerPhone(e.target.value)}
                        placeholder="07xx..."
                        className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-[#475569] mb-1">Receipt No</label>
                      <input
                        type="text"
                        value={capReceiptNo}
                        onChange={(e) => setCapReceiptNo(e.target.value)}
                        placeholder="RCPT-..."
                        className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-[#0F172A]">
                      <input
                        type="checkbox"
                        checked={capRegisterWarranty}
                        onChange={(e) => setCapRegisterWarranty(e.target.checked)}
                      />
                      Auto-register warranty ({capWarrantyMonths} months)
                    </label>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="w-full py-2.5 px-4 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <PackageCheck className="w-3.5 h-3.5" />
                {capMode === 'RECEIPT' ? 'Capture Received Unit' : 'Capture Sold Unit & Warranty'}
              </button>
            </form></Allow>

            {/* Refurbished Stock Grading */}
            <Allow need="inventory.adjust"><form
              onSubmit={handleRefurbGrade}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3"
            >
              <h3 className="text-sm font-bold text-[#0F172A]">Refurbished Stock Grading</h3>
              <p className="text-xs text-[#64748B]">
                Grade returned or repaired serialized stock and post inventory write-downs via GL.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Serial Unit *</label>
                  <MazeSelect
                    required
                    value={refSerialId}
                    onChange={(e) => setRefSerialId(e.target.value)}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                  >
                    <option value="">Select serial unit...</option>
                    {(data?.serial_units || []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.serial_no} · {s.item_name || s.sku_id} ({s.status})
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Condition Grade *</label>
                  <MazeSelect
                    value={refGrade}
                    onChange={(e) => setRefGrade(e.target.value as RefurbConditionGrade)}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                  >
                    <option value="GRADE_A">Grade A (Like New / Mint)</option>
                    <option value="GRADE_B">Grade B (Light Wear / Tested)</option>
                    <option value="GRADE_C">Grade C (Cosmetic Wear / Functional)</option>
                    <option value="SALVAGE">Salvage (Spare Parts / Write-Off)</option>
                  </MazeSelect>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Refurb Cost (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={refCostKes}
                    onChange={(e) => setRefCostKes(e.target.value)}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Resale Price (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={refResaleKes}
                    onChange={(e) => setRefResaleKes(e.target.value)}
                    placeholder="Auto from policy"
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Inspector</label>
                  <input
                    type="text"
                    value={refInspector}
                    onChange={(e) => setRefInspector(e.target.value)}
                    placeholder="Technician name"
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                  />
                </div>
              </div>

              <div className="text-xs">
                <label className="block font-medium text-[#475569] mb-1">Inspection Checklist Notes</label>
                <input
                  type="text"
                  value={refNotes}
                  onChange={(e) => setRefNotes(e.target.value)}
                  placeholder="Battery health, screen condition, accessories included"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>

              <button
                type="submit"
                disabled={busy || isReadOnlyRole || !refSerialId}
                className="w-full py-2.5 px-4 rounded-[6px] bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-50 text-white text-xs font-semibold"
              >
                Save Refurbishment Grade &amp; Post Valuation
              </button>
            </form></Allow>
          </div>

          {/* Serialized Units Registry Table */}
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Tracked Serial &amp; IMEI Registry ({filteredSerials.length})
              </h3>
              <input
                type="text"
                value={serialFilter}
                onChange={(e) => setSerialFilter(e.target.value)}
                placeholder="Search serial, IMEI, customer, SKU..."
                className="px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] text-xs w-64"
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                    <th className="py-2.5 px-3 text-left font-semibold">Serial / IMEI</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Product</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Status &amp; Grade</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Party / Receipt</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Cost / Resale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {filteredSerials.map((s) => (
                    <tr key={s.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-2.5 px-3 font-mono text-[#0F172A]">
                        <div>{s.serial_no}</div>
                        {(s.imei_1 || s.imei_2) && (
                          <div className="text-[11px] text-[#64748B]">
                            {s.imei_1 || ''} {s.imei_2 ? `/ ${s.imei_2}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[#0F172A]">
                        <div className="font-medium">{s.item_name || s.sku_id}</div>
                        <div className="text-[11px] text-[#64748B]">{s.sku_id}</div>
                      </td>
                      <td className="py-2.5 px-3 text-[#475569]">
                        <span>{s.status}</span>
                        {s.refurb_grade ? (
                          <span className="text-[#64748B]"> · {s.refurb_grade}</span>
                        ) : s.condition_grade ? (
                          <span className="text-[#64748B]"> · {s.condition_grade}</span>
                        ) : null}
                      </td>
                      <td className="py-2.5 px-3 text-[#475569]">
                        <div>{s.customer_name || s.supplier_name || 'In Inventory'}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {s.receipt_no || s.sale_date || s.receipt_date || '—'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0F172A]">
                        <div>{fmtKes(s.unit_cost_minor)}</div>
                        {s.resale_price_minor > 0 && (
                          <div className="text-[11px] text-[#0F5132]">
                            Resale {fmtKes(s.resale_price_minor)}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredSerials.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#64748B]">
                        No serialized units recorded yet. Capture a serial or IMEI at receipt or sale above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: WARRANTIES, REPLACEMENTS & ACCESSORY COMPATIBILITY */}
      {subTab === 'warranties_compat' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
            {/* Manual Warranty Registration */}
            <Allow need="sales.create"><form
              onSubmit={handleManualWarranty}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-[#0F172A]">Register Warranty</h3>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Serial Unit *</label>
                <MazeSelect
                  required
                  value={wRegSerialId}
                  onChange={(e) => setWRegSerialId(e.target.value)}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                >
                  <option value="">Select serial unit...</option>
                  {(data?.serial_units || []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.serial_no} · {s.item_name || s.sku_id}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={wRegCustomer}
                  onChange={(e) => setWRegCustomer(e.target.value)}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Phone</label>
                  <input
                    type="text"
                    value={wRegPhone}
                    onChange={(e) => setWRegPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Months</label>
                  <input
                    type="number"
                    min="1"
                    value={wRegMonths}
                    onChange={(e) => setWRegMonths(e.target.value)}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy || isReadOnlyRole || !wRegSerialId}
                className="w-full py-2 px-4 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Register Warranty
              </button>
            </form></Allow>

            {/* Replacement Swap Tracking */}
            <Allow need="inventory.adjust"><form
              onSubmit={handleReplacement}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-[#0F172A]">Issue Unit Replacement</h3>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Defective Serial *</label>
                <MazeSelect
                  required
                  value={repOrigSerialId}
                  onChange={(e) => setRepOrigSerialId(e.target.value)}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                >
                  <option value="">Select defective serial...</option>
                  {(data?.serial_units || []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.serial_no} · {s.item_name || s.sku_id}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Replacement In-Stock Serial *</label>
                <MazeSelect
                  required
                  value={repNewSerialId}
                  onChange={(e) => setRepNewSerialId(e.target.value)}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                >
                  <option value="">Select replacement serial...</option>
                  {inStockSerials.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.serial_no} · {s.item_name || s.sku_id} ({fmtKes(s.unit_cost_minor)})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Warranty Reg</label>
                  <MazeSelect
                    value={repWarrantyId}
                    onChange={(e) => setRepWarrantyId(e.target.value)}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                  >
                    <option value="">Optional...</option>
                    {(data?.warranties || []).map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.serial_no} · {w.customer_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Defective Disposition</label>
                  <MazeSelect
                    value={repDisposition}
                    onChange={(e) => setRepDisposition(e.target.value as 'RETURNED' | 'MAINTENANCE' | 'WRITTEN_OFF')}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                  >
                    <option value="RETURNED">Returned / RMA</option>
                    <option value="MAINTENANCE">Send to Repair/Refurb</option>
                    <option value="WRITTEN_OFF">Write Off</option>
                  </MazeSelect>
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Reason</label>
                <input
                  type="text"
                  value={repReason}
                  onChange={(e) => setRepReason(e.target.value)}
                  placeholder="Dead on arrival / board failure"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <button
                type="submit"
                disabled={busy || isReadOnlyRole || !repOrigSerialId || !repNewSerialId}
                className="w-full py-2 px-4 rounded-[6px] bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Repeat className="w-3.5 h-3.5" />
                Swap Unit &amp; Post Relief
              </button>
            </form></Allow>

            {/* Accessory Compatibility Links */}
            <Allow need="inventory.adjust"><form
              onSubmit={handleAddAccessoryLink}
              className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-[#0F172A]">Accessory Compatibility Link</h3>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Primary Device SKU ID *</label>
                <input
                  type="text"
                  required
                  value={accPrimarySkuId}
                  onChange={(e) => setAccPrimarySkuId(e.target.value)}
                  placeholder="e.g. sku_inverter_5kva"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Primary Device Name</label>
                <input
                  type="text"
                  value={accPrimaryName}
                  onChange={(e) => setAccPrimaryName(e.target.value)}
                  placeholder="5kVA Hybrid Inverter"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Accessory SKU *</label>
                  <input
                    type="text"
                    required
                    value={accChildSkuId}
                    onChange={(e) => setAccChildSkuId(e.target.value)}
                    placeholder="sku_battery_lfp"
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Type</label>
                  <MazeSelect
                    value={accType}
                    onChange={(e) => setAccType(e.target.value as AccessoryCompatibilityType)}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                  >
                    <option value="RECOMMENDED">Recommended</option>
                    <option value="REQUIRED">Required</option>
                    <option value="SPARE_PART">Spare Part</option>
                    <option value="CABLE_ADAPTER">Cable / Adapter</option>
                    <option value="BATTERY_CHARGER">Battery / Charger</option>
                    <option value="CASE_PROTECTION">Case / Protection</option>
                  </MazeSelect>
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Accessory Name</label>
                <input
                  type="text"
                  value={accChildName}
                  onChange={(e) => setAccChildName(e.target.value)}
                  placeholder="48V 100Ah Lithium Battery / USB-C Cable"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="w-full py-2 px-4 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Link2 className="w-3.5 h-3.5" />
                Link Compatible Accessory
              </button>
            </form></Allow>
          </div>

          {/* Warranties Table */}
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Warranty Registrations &amp; Expiry ({data?.warranties.length ?? 0})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                    <th className="py-2.5 px-3 text-left font-semibold">Serial / IMEI</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Product</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Customer</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Start → Expiry</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Status &amp; Days Left</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {(data?.warranties || []).map((w) => (
                    <tr key={w.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-2.5 px-3 font-mono text-[#0F172A]">
                        <div>{w.serial_no}</div>
                        {w.imei_1 && <div className="text-[11px] text-[#64748B]">{w.imei_1}</div>}
                      </td>
                      <td className="py-2.5 px-3 text-[#0F172A]">{w.item_name}</td>
                      <td className="py-2.5 px-3 text-[#475569]">
                        {w.customer_name} {w.customer_phone ? `· ${w.customer_phone}` : ''}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#475569]">
                        {w.warranty_start_date} → {w.warranty_expiry_date} ({w.warranty_months}m)
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            w.effective_status === 'ACTIVE'
                              ? 'text-[#16A34A] font-semibold'
                              : w.effective_status === 'EXPIRED'
                              ? 'text-[#DC2626] font-semibold'
                              : 'text-[#475569] font-semibold'
                          }
                        >
                          {w.effective_status || w.status}
                        </span>
                        <span className="text-[#64748B]">
                          {' '}
                          · {w.days_remaining ?? 0}d
                        </span>
                      </td>
                    </tr>
                  ))}
                  {(data?.warranties || []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[#64748B]">
                        No warranty registrations yet. Capture a serial at sale or register one above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Compatibility Links & Replacements */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E2E8F0]">
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Accessory Compatibility Matrix ({data?.accessory_links.length ?? 0})
                </h3>
              </div>
              <div className="divide-y divide-[#F1F5F9]">
                {(data?.accessory_links || []).map((lnk) => (
                  <div key={lnk.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0F172A] truncate">
                        {lnk.primary_sku_name} → {lnk.accessory_sku_name}
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {lnk.compatibility_type} · {lnk.primary_sku_id} / {lnk.accessory_sku_id}
                      </p>
                    </div>
                    {!isReadOnlyRole && (
                      <Allow need="inventory.adjust"><button
                        type="button"
                        onClick={() => void handleRemoveAccessoryLink(lnk.id)}
                        className="p-1.5 rounded-[6px] text-[#64748B] hover:text-[#DC2626]"
                        aria-label="Remove accessory link"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button></Allow>
                    )}
                  </div>
                ))}
                {(data?.accessory_links || []).length === 0 && (
                  <p className="py-6 text-center text-xs text-[#64748B]">
                    No accessory compatibility links configured yet.
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E2E8F0]">
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Replacement History ({data?.replacements.length ?? 0})
                </h3>
              </div>
              <div className="divide-y divide-[#F1F5F9]">
                {(data?.replacements || []).map((rep) => (
                  <div key={rep.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-[#0F172A]">
                        {rep.original_serial_no} → {rep.replacement_serial_no}
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {rep.item_name} · {rep.replacement_date} · {rep.defective_disposition}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums text-[#0F172A] shrink-0">
                      {fmtKes(rep.replacement_cost_minor)}
                    </span>
                  </div>
                ))}
                {(data?.replacements || []).length === 0 && (
                  <p className="py-6 text-center text-xs text-[#64748B]">
                    No unit replacements recorded yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: REPAIR & SERVICE ORDERS */}
      {subTab === 'repairs' && (
        <div className="space-y-5">
          <Allow need="inventory.adjust"><form
            onSubmit={handleCreateRepair}
            className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0F172A]">New Repair / Service Order</h3>
              <label className="inline-flex items-center gap-2 font-medium text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={roCovered}
                  onChange={(e) => setRoCovered(e.target.checked)}
                />
                Warranty Covered (utilises Prompt 13 provision if active)
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium text-[#475569] mb-1">Serial Unit</label>
                <MazeSelect
                  value={roSerialId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setRoSerialId(id);
                    const found = (data?.serial_units || []).find((s) => s.id === id);
                    if (found) {
                      setRoItemName(found.item_name || found.sku_id);
                      if (found.customer_name) setRoCustomer(found.customer_name);
                      if (found.customer_phone) setRoPhone(found.customer_phone);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                >
                  <option value="">Walk-in / Non-serialized...</option>
                  {(data?.serial_units || []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.serial_no} · {s.item_name || s.sku_id}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Device / Item Name *</label>
                <input
                  type="text"
                  required
                  value={roItemName}
                  onChange={(e) => setRoItemName(e.target.value)}
                  placeholder="Device model"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Customer *</label>
                <input
                  type="text"
                  required
                  value={roCustomer}
                  onChange={(e) => setRoCustomer(e.target.value)}
                  placeholder="Customer name"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Warranty Registration</label>
                <MazeSelect
                  value={roWarrantyId}
                  onChange={(e) => {
                    setRoWarrantyId(e.target.value);
                    if (e.target.value) setRoCovered(true);
                  }}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                >
                  <option value="">None / Out of warranty</option>
                  {(data?.warranties || []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.serial_no} · exp {w.warranty_expiry_date}
                    </option>
                  ))}
                </MazeSelect>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-medium text-[#475569] mb-1">Fault Description *</label>
                <input
                  type="text"
                  required
                  value={roFault}
                  onChange={(e) => setRoFault(e.target.value)}
                  placeholder="Charging port intermittent / inverter fault code"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Technician</label>
                  <input
                    type="text"
                    value={roTech}
                    onChange={(e) => setRoTech(e.target.value)}
                    placeholder="Tech name"
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Payment</label>
                  <MazeSelect
                    value={roPaymentMethod}
                    onChange={(e) => setRoPaymentMethod(e.target.value)}
                    className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                  >
                    <option value="cash">Cash</option>
                    <option value="mpesa">M-Pesa</option>
                    <option value="bank">Bank / Card</option>
                    <option value="credit">Customer Credit</option>
                  </MazeSelect>
                </div>
              </div>
            </div>

            {/* Parts & Labour Lines */}
            <div className="space-y-2 border-t border-[#F1F5F9] pt-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#0F172A]">Parts &amp; Labour Lines</span>
                <button
                  type="button"
                  onClick={() =>
                    setRoDraftLines((prev) => [
                      ...prev,
                      {
                        line_type: 'PART',
                        sku_id: '',
                        description: '',
                        qty: '1',
                        cost_kes: '0',
                        price_kes: '0',
                        deduct_stock: true,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-[#0F5132] font-semibold hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Part / Labour
                </button>
              </div>
              {roDraftLines.map((ln, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <MazeSelect
                    value={ln.line_type}
                    onChange={(e) =>
                      setRoDraftLines((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, line_type: e.target.value as RepairLineType } : row
                        )
                      )
                    }
                    className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                  >
                    <option value="PART">Part</option>
                    <option value="LABOUR">Labour</option>
                    <option value="DIAGNOSTIC">Diagnostic</option>
                  </MazeSelect>
                  <input
                    type="text"
                    value={ln.description}
                    onChange={(e) =>
                      setRoDraftLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row))
                      )
                    }
                    placeholder="Part or labour description"
                    className="col-span-4 px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                  />
                  <input
                    type="text"
                    value={ln.sku_id}
                    onChange={(e) =>
                      setRoDraftLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, sku_id: e.target.value } : row))
                      )
                    }
                    placeholder="SKU (optional)"
                    className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                  />
                  <input
                    type="number"
                    min="0.1"
                    step="any"
                    value={ln.qty}
                    onChange={(e) =>
                      setRoDraftLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, qty: e.target.value } : row))
                      )
                    }
                    className="col-span-1 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono text-right"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={ln.cost_kes}
                    onChange={(e) =>
                      setRoDraftLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, cost_kes: e.target.value } : row))
                      )
                    }
                    placeholder="Cost"
                    className="col-span-1 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono text-right"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={ln.price_kes}
                    onChange={(e) =>
                      setRoDraftLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, price_kes: e.target.value } : row))
                      )
                    }
                    placeholder="Price"
                    className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono text-right"
                  />
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="py-2.5 px-5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5"
            >
              <Wrench className="w-3.5 h-3.5" />
              Create Repair Order
            </button>
          </form></Allow>

          {/* Repair Orders List */}
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Service &amp; Repair Queue ({data?.repair_orders.length ?? 0})
              </h3>
            </div>
            <div className="divide-y divide-[#F1F5F9]">
              {(data?.repair_orders || []).map((ro) => (
                <div key={ro.id} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="space-y-1 min-w-0">
                    <div className="font-bold text-[#0F172A]">
                      <span className="font-mono">{ro.ticket_no}</span> · {ro.item_name}
                    </div>
                    <p className="text-[#475569]">
                      {ro.customer_name} · {ro.fault_description}
                    </p>
                    <p className="text-[11px] text-[#64748B] font-mono tabular-nums">
                      Status: {ro.status} · {ro.is_warranty_covered ? 'Warranty Covered' : 'Customer Paid'} · Parts Cost{' '}
                      {fmtKes(ro.parts_cost_minor)} · Labour Cost {fmtKes(ro.labour_cost_minor)} · Billed{' '}
                      {fmtKes(ro.total_charge_minor)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {ro.status !== 'COMPLETED' && ro.status !== 'CANCELLED' && !isReadOnlyRole && (
                      <>
                        {REPAIR_STATUS_FLOW.filter(
                          (st) => st !== ro.status && st !== 'INTAKE' && st !== 'CANCELLED'
                        ).map((st) => (
                          <Allow key={st} need="inventory.adjust"><button
                            key={st}
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAdvanceRepairStatus(ro.id, st)}
                            className={`px-2.5 py-1.5 rounded-[6px] text-[11px] font-semibold whitespace-nowrap ${
                              st === 'COMPLETED'
                                ? 'bg-[#0F5132] text-white hover:bg-[#0B3D26]'
                                : 'border border-[#E2E8F0] text-[#0F172A] hover:bg-[#F8FAFC]'
                            }`}
                          >
                            {st === 'COMPLETED' ? 'Complete & Post GL' : st.replace('_', ' ')}
                          </button></Allow>
                        ))}
                      </>
                    )}
                    {ro.status === 'COMPLETED' && (
                      <span className="inline-flex items-center gap-1 text-[#16A34A] font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Posted
                      </span>
                    )}
                  </div>
                </div>
              ))}
              {(data?.repair_orders || []).length === 0 && (
                <p className="py-8 text-center text-xs text-[#64748B]">
                  No repair orders yet. Open a service ticket above.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SUPPLIER WARRANTY CLAIMS */}
      {subTab === 'supplier_claims' && (
        <div className="space-y-5">
          <Allow need="inventory.adjust"><form
            onSubmit={handleCreateSupplierClaim}
            className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3 text-xs"
          >
            <h3 className="text-sm font-bold text-[#0F172A]">Submit Supplier Warranty Claim (RMA)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium text-[#475569] mb-1">Supplier *</label>
                <input
                  type="text"
                  required
                  value={scSupplier}
                  onChange={(e) => setScSupplier(e.target.value)}
                  placeholder="Distributor / OEM"
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Serial Unit</label>
                <MazeSelect
                  value={scSerialId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setScSerialId(id);
                    const found = (data?.serial_units || []).find((s) => s.id === id);
                    if (found) {
                      setScItemName(found.item_name || found.sku_id);
                      if (found.supplier_name && !scSupplier) setScSupplier(found.supplier_name);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                >
                  <option value="">Optional...</option>
                  {(data?.serial_units || []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.serial_no} · {s.item_name || s.sku_id}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Item Name *</label>
                <input
                  type="text"
                  required
                  value={scItemName}
                  onChange={(e) => setScItemName(e.target.value)}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Expected Recovery (KES) *</label>
                <input
                  type="number"
                  required
                  min="1"
                  step="any"
                  value={scExpectedKes}
                  onChange={(e) => setScExpectedKes(e.target.value)}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block font-medium text-[#475569] mb-1">Defect Summary *</label>
              <input
                type="text"
                required
                value={scDefect}
                onChange={(e) => setScDefect(e.target.value)}
                placeholder="Manufacturer defect / dead cell / motherboard failure"
                className="w-full px-3 py-2 rounded-[6px] border border-[#E2E8F0]"
              />
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="py-2 px-4 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold"
            >
              Submit RMA &amp; Accrue Receivable
            </button>
          </form></Allow>

          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Supplier Warranty Claims &amp; Recoveries ({data?.supplier_claims.length ?? 0})
              </h3>
            </div>
            <div className="divide-y divide-[#F1F5F9]">
              {(data?.supplier_claims || []).map((cl) => (
                <div key={cl.id} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-bold text-[#0F172A]">
                      <span className="font-mono">{cl.rma_no}</span> · {cl.supplier_name} · {cl.item_name}
                    </div>
                    <p className="text-[#475569]">{cl.defect_summary}</p>
                    <p className="text-[11px] text-[#64748B] font-mono tabular-nums">
                      Status: {cl.status} · Expected {fmtKes(cl.expected_recovery_minor)} · Recovered{' '}
                      {fmtKes(cl.recovered_minor)}
                    </p>
                  </div>
                  {cl.status !== 'SETTLED' && cl.status !== 'WRITTEN_OFF' && !isReadOnlyRole && (
                    <div className="flex items-center gap-2 shrink-0">
                      <MazeSelect
                        value={scSettleMethods[cl.id] || 'CREDIT_NOTE'}
                        onChange={(e) =>
                          setScSettleMethods((p) => ({
                            ...p,
                            [cl.id]: e.target.value as SupplierClaimSettlementMethod,
                          }))
                        }
                        className="px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]"
                      >
                        <option value="CREDIT_NOTE">Credit Note (AP 2010)</option>
                        <option value="CASH_REFUND">Cash / Bank Refund</option>
                        <option value="REPLACEMENT_UNIT">Replacement Stock</option>
                      </MazeSelect>
                      <input
                        type="number"
                        min="1"
                        step="any"
                        placeholder="KES"
                        value={scSettleAmounts[cl.id] ?? String(cl.expected_recovery_minor / 100)}
                        onChange={(e) =>
                          setScSettleAmounts((p) => ({ ...p, [cl.id]: e.target.value }))
                        }
                        className="w-24 px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono text-right"
                      />
                      <Allow need="ledger.post"><button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSettleClaim(cl.id)}
                        className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold whitespace-nowrap"
                      >
                        Settle Recovery
                      </button></Allow>
                    </div>
                  )}
                </div>
              ))}
              {(data?.supplier_claims || []).length === 0 && (
                <p className="py-8 text-center text-xs text-[#64748B]">
                  No supplier warranty claims submitted yet.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: REPORTS & PROMPT 13 PROVISIONS */}
      {subTab === 'reports_provisions' && (
        <div className="space-y-5">
          {/* Warranty Liability Estimate & Prompt 13 Provision Sync */}
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Warranty Liability Estimate &amp; Prompt 13 Provisions
                </h3>
                <p className="text-xs text-[#64748B]">
                  Syncs estimated net warranty obligation directly through Prompt 13 provisions (Account 2450 / 5230).
                </p>
              </div>
              {!isReadOnlyRole && (
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={busy || !est || est.suggested_provision_adjustment_minor === 0}
                  onClick={() => void handleSyncWarrantyProvision()}
                  className="px-3.5 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Sync to Prompt 13 Provisions ({fmtKes(est?.suggested_provision_adjustment_minor)})
                </button></Allow>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="border border-[#E2E8F0] rounded-[6px] p-3">
                <p className="text-[#64748B]">Claim Rate Rule</p>
                <p className="font-mono font-bold text-[#0F172A] mt-1 tabular-nums">
                  {fmtBps(est?.expected_claim_rate_bps)}
                </p>
              </div>
              <div className="border border-[#E2E8F0] rounded-[6px] p-3">
                <p className="text-[#64748B]">Avg Claim Cost</p>
                <p className="font-mono font-bold text-[#0F172A] mt-1 tabular-nums">
                  {fmtKes(est?.avg_claim_cost_minor)}
                </p>
              </div>
              <div className="border border-[#E2E8F0] rounded-[6px] p-3">
                <p className="text-[#64748B]">Gross Liability</p>
                <p className="font-mono font-bold text-[#0F172A] mt-1 tabular-nums">
                  {fmtKes(est?.gross_estimated_liability_minor)}
                </p>
              </div>
              <div className="border border-[#E2E8F0] rounded-[6px] p-3">
                <p className="text-[#64748B]">Net Est. Liability</p>
                <p className="font-mono font-bold text-[#0F5132] mt-1 tabular-nums">
                  {fmtKes(est?.net_estimated_liability_minor)}
                </p>
              </div>
              <div className="border border-[#E2E8F0] rounded-[6px] p-3">
                <p className="text-[#64748B]">Active Provisions (2450)</p>
                <p className="font-mono font-bold text-[#0F172A] mt-1 tabular-nums">
                  {fmtKes(est?.current_active_provision_remaining_minor)}
                </p>
              </div>
            </div>
          </div>

          {/* Repair Cost Analysis & Failure Rates by Product */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-[#0F172A]">Repair Cost Analysis</h3>
              <div className="space-y-2">
                <div className="flex justify-between py-1 border-b border-[#F1F5F9]">
                  <span className="text-[#64748B]">Parts Cost</span>
                  <span className="font-mono tabular-nums">{fmtKes(repAnalysis?.parts_cost_minor)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1F5F9]">
                  <span className="text-[#64748B]">Labour Cost</span>
                  <span className="font-mono tabular-nums">{fmtKes(repAnalysis?.labour_cost_minor)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1F5F9] font-semibold">
                  <span>Total Repair Cost</span>
                  <span className="font-mono tabular-nums">{fmtKes(repAnalysis?.total_repair_cost_minor)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1F5F9]">
                  <span className="text-[#64748B]">Warranty Absorbed Cost</span>
                  <span className="font-mono tabular-nums text-[#D97706]">
                    {fmtKes(repAnalysis?.warranty_absorbed_cost_minor)}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1F5F9]">
                  <span className="text-[#64748B]">Customer Billed Revenue (Net)</span>
                  <span className="font-mono tabular-nums text-[#16A34A]">
                    {fmtKes(repAnalysis?.customer_billed_net_minor)}
                  </span>
                </div>
                <div className="flex justify-between py-1 font-bold">
                  <span>Net Service Margin (incl. Supplier Recoveries)</span>
                  <span className="font-mono tabular-nums">{fmtKes(repAnalysis?.net_service_margin_minor)}</span>
                </div>
              </div>
            </div>

            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E2E8F0]">
                <h3 className="text-sm font-bold text-[#0F172A]">Failure Rates by Product</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                      <th className="py-2 px-3 text-left font-semibold">Product</th>
                      <th className="py-2 px-3 text-right font-semibold">Units</th>
                      <th className="py-2 px-3 text-right font-semibold">Failed</th>
                      <th className="py-2 px-3 text-right font-semibold">Failure Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {(data?.reports.failure_rates_by_product || []).map((row) => (
                      <tr key={row.sku_id}>
                        <td className="py-2 px-3 text-[#0F172A]">{row.item_name}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {row.tracked_units_count}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {row.distinct_failed_units}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                          {fmtBps(row.failure_rate_bps)}
                        </td>
                      </tr>
                    ))}
                    {(data?.reports.failure_rates_by_product || []).length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-[#64748B]">
                          No serialized product telemetry available yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Effective-Dated Policy Rules */}
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Effective-Dated Warranty &amp; Refurb Policy Rules
              </h3>
              <p className="text-[11px] text-[#64748B]">
                Seeded rules start as NEEDS_VERIFICATION. Review and verify statutory tax/warranty defaults for your business.
              </p>
            </div>
            <div className="divide-y divide-[#F1F5F9]">
              {(data?.rules || []).map((rule) => (
                <div key={rule.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0F172A]">
                      {rule.rule_key} · {rule.verification_status}
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      {rule.notes} · Effective {rule.effective_from}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="number"
                      min="0"
                      value={ruleDrafts[rule.id] ?? String(rule.value_int)}
                      onChange={(e) =>
                        setRuleDrafts((p) => ({ ...p, [rule.id]: e.target.value }))
                      }
                      className="w-28 px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono text-right"
                    />
                    <span className="text-[#64748B] w-12">{rule.unit}</span>
                    {!isReadOnlyRole && (
                      <Allow need="ledger.post"><button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleVerifyRule(rule)}
                        className="px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] hover:bg-[#F8FAFC] font-semibold text-[#0F172A]"
                      >
                        Save &amp; Verify
                      </button></Allow>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
