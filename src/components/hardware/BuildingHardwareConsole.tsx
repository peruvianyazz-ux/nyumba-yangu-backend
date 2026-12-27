import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  CheckCircle2,
  ClipboardList,
  Layers,
  PackageCheck,
  RefreshCw,
  Ruler,
  Scissors,
  ShieldCheck,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';
import { hardwareApi } from '../../lib/hardwareApi.ts';
import {
  computeBoqLineEstimates,
  computeDimensionalLinePricingMinor,
  convertDimensionalQty,
} from '../../shared/hardware/engine.ts';
import type {
  CuttingDimensionMode,
  HardwareBootstrapResponse,
  HardwareDimensionType,
  HardwareRuleKey,
} from '../../shared/hardware/types.ts';
import type { VendorSku } from '../../shared/types.ts';

export type HardwareSubTab =
  | 'items_units'
  | 'cutting_offcuts'
  | 'contractors_boq'
  | 'quotes_deliveries'
  | 'suppliers'
  | 'billing_profit';

interface BuildingHardwareConsoleProps {
  sessionToken: string;
  businessUid: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  requestedSubTab?: HardwareSubTab | null;
  requestNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const fmtKes = (minor: number | null | undefined): string =>
  `KES ${(Math.round(Number(minor || 0)) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtQty = (milli: number | null | undefined): string =>
  (Math.round(Number(milli || 0)) / 1000).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  });

const fmtBps = (bps: number | null | undefined): string =>
  `${(Math.round(Number(bps || 0)) / 100).toFixed(2)}%`;

const todayIso = () => new Date().toISOString().slice(0, 10);

const DIMENSION_UNITS: Record<HardwareDimensionType, string[]> = {
  LENGTH: ['mm', 'cm', 'm', 'ft', 'in', 'length'],
  AREA: ['sqmm', 'sqcm', 'sqm', 'sqft', 'sheet'],
  VOLUME: ['ml', 'l', 'm3', 'cft', 'piece'],
  WEIGHT: ['g', 'kg', 'tonne', 'bag'],
  UNIT: ['piece', 'length', 'sheet', 'bag'],
};

export const BuildingHardwareConsole: React.FC<BuildingHardwareConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  requestedSubTab = null,
  requestNonce = 0,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<HardwareSubTab>(() => requestedSubTab || 'items_units');

  useEffect(() => {
    if (requestedSubTab) {
      setSubTab(requestedSubTab);
    }
  }, [requestedSubTab, requestNonce]);
  const [data, setData] = useState<HardwareBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Dimensional item form
  const [itemName, setItemName] = useState('');
  const [itemSkuId, setItemSkuId] = useState('');
  const [itemDimType, setItemDimType] = useState<HardwareDimensionType>('LENGTH');
  const [itemPricingUnit, setItemPricingUnit] = useState('m');
  const [itemPriceKes, setItemPriceKes] = useState('250');
  const [itemCostKes, setItemCostKes] = useState('180');
  const [itemStdLenMm, setItemStdLenMm] = useState('6000');
  const [itemStdWidMm, setItemStdWidMm] = useState('1220');
  const [itemStdThkMm, setItemStdThkMm] = useState('18');
  const [itemBagKg, setItemBagKg] = useState('50');
  const [itemDensity, setItemDensity] = useState('1600');
  const [itemCuttable, setItemCuttable] = useState(true);
  const [itemWastePct, setItemWastePct] = useState('5');

  // Interactive unit conversion calculator
  const [calcItemId, setCalcItemId] = useState('');
  const [calcInputQty, setCalcInputQty] = useState('2');
  const [calcInputUnit, setCalcInputUnit] = useState('length');

  // Stock piece & cutting form
  const [pcSkuId, setPcSkuId] = useState('');
  const [pcMode, setPcMode] = useState<CuttingDimensionMode>('1D_LENGTH');
  const [pcLenMm, setPcLenMm] = useState('6000');
  const [pcWidMm, setPcWidMm] = useState('1220');
  const [pcQty, setPcQty] = useState('3');
  const [pcCostKes, setPcCostKes] = useState('1200');
  const [pcBin, setPcBin] = useState('YARD-A1');

  const [cutSkuId, setCutSkuId] = useState('');
  const [cutMode, setCutMode] = useState<CuttingDimensionMode>('1D_LENGTH');
  const [cutLenMm, setCutLenMm] = useState('2200');
  const [cutWidMm, setCutWidMm] = useState('600');
  const [cutQty, setCutQty] = useState('4');
  const [cutKerfMm, setCutKerfMm] = useState('3');
  const [cutProjectId, setCutProjectId] = useState('');

  // Contractor form
  const [ctrCompany, setCtrCompany] = useState('');
  const [ctrContact, setCtrContact] = useState('');
  const [ctrPhone, setCtrPhone] = useState('');
  const [ctrPin, setCtrPin] = useState('');
  const [ctrNca, setCtrNca] = useState('');
  const [ctrLimitKes, setCtrLimitKes] = useState('250000');
  const [ctrTermsDays, setCtrTermsDays] = useState('30');
  const [ctrTags, setCtrTags] = useState('Residential, Westlands');
  const [ctrPayAmt, setCtrPayAmt] = useState<Record<string, string>>({});

  // BOQ form
  const [boqProjName, setBoqProjName] = useState('');
  const [boqContractorId, setBoqContractorId] = useState('');
  const [boqSite, setBoqSite] = useState('');
  const [boqTags, setBoqTags] = useState('Structural, Phase 1');
  const [boqSection, setBoqSection] = useState('Substructure');
  const [boqLineItemName, setBoqLineItemName] = useState('');
  const [boqLineSkuId, setBoqLineSkuId] = useState('');
  const [boqLineDim, setBoqLineDim] = useState<HardwareDimensionType>('LENGTH');
  const [boqLineUnit, setBoqLineUnit] = useState('m');
  const [boqLineQty, setBoqLineQty] = useState('120');
  const [boqLineWastePct, setBoqLineWastePct] = useState('5');
  const [boqLineCostKes, setBoqLineCostKes] = useState('180');
  const [boqLinePriceKes, setBoqLinePriceKes] = useState('250');
  const [boqDraftLines, setBoqDraftLines] = useState<
    Array<{
      section_name: string;
      sku_id?: string;
      item_name: string;
      dimension_type: HardwareDimensionType;
      unit: string;
      net_qty: number;
      wastage_bps: number;
      unit_cost_minor: number;
      unit_price_minor: number;
    }>
  >([]);

  // Direct Quotation form
  const [qteProjName, setQteProjName] = useState('');
  const [qteContractorId, setQteContractorId] = useState('');
  const [qteSkuId, setQteSkuId] = useState('');
  const [qteItemName, setQteItemName] = useState('');
  const [qteUnit, setQteUnit] = useState('m');
  const [qteQty, setQteQty] = useState('50');
  const [qtePriceKes, setQtePriceKes] = useState('250');
  const [qteCostKes, setQteCostKes] = useState('180');
  const [qteReserve, setQteReserve] = useState(true);

  // Delivery scheduling form
  const [delProjectName, setDelProjectName] = useState('');
  const [delContractorId, setDelContractorId] = useState('');
  const [delQuoteId, setDelQuoteId] = useState('');
  const [delDate, setDelDate] = useState(todayIso);
  const [delWindow, setDelWindow] = useState<'MORNING' | 'AFTERNOON' | 'FULL_DAY' | 'EXPRESS'>('MORNING');
  const [delAddress, setDelAddress] = useState('');
  const [delVehicle, setDelVehicle] = useState('');
  const [delDriver, setDelDriver] = useState('');
  const [delCostKes, setDelCostKes] = useState('2500');

  // Supplier price quote form
  const [supItemName, setSupItemName] = useState('');
  const [supSkuId, setSupSkuId] = useState('');
  const [supDim, setSupDim] = useState<HardwareDimensionType>('WEIGHT');
  const [supBaseUnit, setSupBaseUnit] = useState('kg');
  const [supName, setSupName] = useState('');
  const [supQuotedUnit, setSupQuotedUnit] = useState('bag');
  const [supQuotedPriceKes, setSupQuotedPriceKes] = useState('760');
  const [supConvToBase, setSupConvToBase] = useState('50');
  const [supLeadDays, setSupLeadDays] = useState('1');
  const [supDeliveryInc, setSupDeliveryInc] = useState(true);

  // Material Issue & Progress Claim forms
  const [issProjId, setIssProjId] = useState('');
  const [issSkuId, setIssSkuId] = useState('');
  const [issItemName, setIssItemName] = useState('');
  const [issUnit, setIssUnit] = useState('m');
  const [issQty, setIssQty] = useState('24');
  const [issCostKes, setIssCostKes] = useState('180');

  const [clmProjId, setClmProjId] = useState('');
  const [clmProjName, setClmProjName] = useState('');
  const [clmContractorId, setClmContractorId] = useState('');
  const [clmMilestone, setClmMilestone] = useState('Certificate 1 - Roofing & Trusses');
  const [clmContractKes, setClmContractKes] = useState('500000');
  const [clmCumPct, setClmCumPct] = useState('35');
  const [clmRetentionPct, setClmRetentionPct] = useState('5');
  const [clmPayMethod, setClmPayMethod] = useState<'credit' | 'mpesa' | 'bank' | 'cash'>('credit');

  // Policy / Tax quick verify
  const [taxRatePctInput, setTaxRatePctInput] = useState('16');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await hardwareApi.getBootstrap(sessionToken);
      setData(res);
      if (!calcItemId && res.dimensional_items[0]) {
        setCalcItemId(res.dimensional_items[0].id);
        setCalcInputUnit(res.dimensional_items[0].pricing_unit);
      }
      if (!pcSkuId && res.dimensional_items[0]) {
        setPcSkuId(res.dimensional_items[0].sku_id);
        setCutSkuId(res.dimensional_items[0].sku_id);
      }
      if (!issProjId && res.boqs[0]) {
        setIssProjId(res.boqs[0].project_id || res.boqs[0].id);
        setClmProjId(res.boqs[0].project_id || res.boqs[0].id);
        setClmProjName(res.boqs[0].project_name);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load hardware operations', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, onNotify, calcItemId, pcSkuId, issProjId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const dimItems = data?.dimensional_items || [];
  const selectedCalcItem = useMemo(
    () => dimItems.find((i) => i.id === calcItemId) || dimItems[0] || null,
    [dimItems, calcItemId]
  );

  const liveConversionPreview = useMemo(() => {
    if (!selectedCalcItem) return null;
    const qtyNum = Number(calcInputQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) return { error: 'Enter a positive quantity.' };
    try {
      const convertedQty = convertDimensionalQty({
        qty: qtyNum,
        fromUnit: calcInputUnit,
        toUnit: selectedCalcItem.pricing_unit,
        spec: selectedCalcItem,
      });
      const pricing = computeDimensionalLinePricingMinor({
        qty: qtyNum,
        inputUnit: calcInputUnit,
        item: selectedCalcItem,
        wastageBps: selectedCalcItem.default_wastage_bps,
      });
      return { convertedQty, pricing };
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Incompatible conversion unit' };
    }
  }, [selectedCalcItem, calcInputQty, calcInputUnit]);

  const handleSaveDimensionalItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) return;
    setBusy(true);
    try {
      await hardwareApi.saveDimensionalItem(sessionToken, {
        sku_id: itemSkuId || undefined,
        item_name: itemName.trim(),
        dimension_type: itemDimType,
        pricing_unit: itemPricingUnit.trim() || 'piece',
        base_unit: itemPricingUnit.trim() || 'piece',
        unit_price_minor: Math.max(0, Math.round(Number(itemPriceKes || 0) * 100)),
        unit_cost_minor: Math.max(0, Math.round(Number(itemCostKes || 0) * 100)),
        standard_length_mm: Math.max(0, Math.round(Number(itemStdLenMm || 0))),
        standard_width_mm: Math.max(0, Math.round(Number(itemStdWidMm || 0))),
        standard_thickness_mm: Math.max(0, Math.round(Number(itemStdThkMm || 0))),
        bag_weight_g: Math.max(0, Math.round(Number(itemBagKg || 0) * 1000)),
        density_kg_per_m3_x1000: Math.max(0, Math.round(Number(itemDensity || 0) * 1000)),
        cuttable: itemCuttable,
        default_wastage_bps: Math.max(0, Math.min(5000, Math.round(Number(itemWastePct || 0) * 100))),
      });
      setItemName('');
      onNotify('Dimensional material spec saved.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save material spec', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddStockPiece = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = dimItems.find((i) => i.sku_id === pcSkuId);
    if (!pcSkuId && !chosen) {
      onNotify('Create or select a dimensional material first.', 'err');
      return;
    }
    setBusy(true);
    try {
      await hardwareApi.addStockPiece(sessionToken, {
        sku_id: chosen?.sku_id || pcSkuId,
        item_name: chosen?.item_name || pcSkuId,
        dimension_mode: pcMode,
        length_mm: Math.max(1, Math.round(Number(pcLenMm || 0))),
        width_mm: pcMode === '2D_SHEET' ? Math.max(1, Math.round(Number(pcWidMm || 0))) : 0,
        qty: Math.max(1, Math.round(Number(pcQty || 1))),
        unit_cost_minor: Math.max(0, Math.round(Number(pcCostKes || 0) * 100)),
        location_bin: pcBin.trim() || undefined,
      });
      onNotify('Stock lengths/sheets added to cutting pool.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add stock pieces', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRunCuttingJob = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = dimItems.find((i) => i.sku_id === cutSkuId);
    if (!cutSkuId) {
      onNotify('Select a SKU for cutting allocation.', 'err');
      return;
    }
    setBusy(true);
    try {
      await hardwareApi.runCuttingJob(sessionToken, {
        sku_id: cutSkuId,
        item_name: chosen?.item_name || cutSkuId,
        project_id: cutProjectId.trim() || undefined,
        dimension_mode: cutMode,
        kerf_mm: Math.max(0, Math.round(Number(cutKerfMm || 3))),
        cuts: [
          {
            length_mm: Math.max(1, Math.round(Number(cutLenMm || 0))),
            width_mm: cutMode === '2D_SHEET' ? Math.max(1, Math.round(Number(cutWidMm || 0))) : 0,
            qty: Math.max(1, Math.round(Number(cutQty || 1))),
          },
        ],
      });
      onNotify('Cutting & offcut allocation completed.', 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cutting allocation failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctrCompany.trim()) return;
    setBusy(true);
    try {
      await hardwareApi.saveContractor(sessionToken, {
        company_name: ctrCompany.trim(),
        contact_name: ctrContact.trim() || undefined,
        phone: ctrPhone.trim() || undefined,
        kra_pin: ctrPin.trim() || undefined,
        nca_reg_no: ctrNca.trim() || undefined,
        credit_limit_minor: Math.max(0, Math.round(Number(ctrLimitKes || 0) * 100)),
        payment_terms_days: Math.max(0, Math.round(Number(ctrTermsDays || 30))),
        credit_enforced: true,
        project_tags: ctrTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setCtrCompany('');
      setCtrContact('');
      setCtrPhone('');
      onNotify('Contractor account saved.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save contractor', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleContractorPayment = async (contractorId: string) => {
    const rawKes = Number(ctrPayAmt[contractorId] || 0);
    if (!Number.isFinite(rawKes) || rawKes <= 0) {
      onNotify('Enter a positive payment amount.', 'err');
      return;
    }
    setBusy(true);
    try {
      await hardwareApi.recordContractorPayment(sessionToken, contractorId, {
        amount_minor: Math.round(rawKes * 100),
        payment_method: 'mpesa',
      });
      setCtrPayAmt((prev) => ({ ...prev, [contractorId]: '' }));
      onNotify('Contractor payment posted to AR & M-Pesa.', 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Payment failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddBoqDraftLine = () => {
    const name = boqLineItemName.trim();
    if (!name) return;
    const dimItem = dimItems.find((i) => i.sku_id === boqLineSkuId);
    setBoqDraftLines((prev) => [
      ...prev,
      {
        section_name: boqSection.trim() || 'General Works',
        sku_id: boqLineSkuId || undefined,
        item_name: name,
        dimension_type: dimItem?.dimension_type || boqLineDim,
        unit: boqLineUnit.trim() || dimItem?.pricing_unit || 'piece',
        net_qty: Math.max(0.01, Number(boqLineQty || 1)),
        wastage_bps: Math.max(0, Math.min(5000, Math.round(Number(boqLineWastePct || 5) * 100))),
        unit_cost_minor: Math.max(0, Math.round(Number(boqLineCostKes || 0) * 100)),
        unit_price_minor: Math.max(0, Math.round(Number(boqLinePriceKes || 0) * 100)),
      },
    ]);
    setBoqLineItemName('');
  };

  const handleCreateBoq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!boqProjName.trim() || boqDraftLines.length === 0) {
      onNotify('Project name and at least one BOQ material line are required.', 'err');
      return;
    }
    const ctr = (data?.contractors || []).find((c) => c.id === boqContractorId);
    setBusy(true);
    try {
      await hardwareApi.createBoq(sessionToken, {
        project_name: boqProjName.trim(),
        contractor_id: ctr?.id,
        contractor_name: ctr?.company_name,
        site_location: boqSite.trim() || undefined,
        project_tags: boqTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        status: 'APPROVED',
        lines: boqDraftLines,
      });
      setBoqProjName('');
      setBoqSite('');
      setBoqDraftLines([]);
      onNotify('Bill of Quantities created with wastage allowances.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create BOQ', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleBoqToQuote = async (boqId: string, reserveStock: boolean) => {
    setBusy(true);
    try {
      await hardwareApi.createQuotationFromBoq(sessionToken, boqId, { reserve_stock: reserveStock });
      onNotify(reserveStock ? 'Quotation created and stock reserved.' : 'Quotation created from BOQ.', 'ok');
      setSubTab('quotes_deliveries');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to generate quotation', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qteItemName.trim()) return;
    const ctr = (data?.contractors || []).find((c) => c.id === qteContractorId);
    setBusy(true);
    try {
      await hardwareApi.createQuotation(sessionToken, {
        project_name: qteProjName.trim() || 'Direct Hardware Quote',
        contractor_id: ctr?.id,
        contractor_name: ctr?.company_name,
        reserve_stock: qteReserve,
        lines: [
          {
            sku_id: qteSkuId || undefined,
            item_name: qteItemName.trim(),
            unit: qteUnit.trim() || 'piece',
            qty: Math.max(0.01, Number(qteQty || 1)),
            unit_price_minor: Math.max(0, Math.round(Number(qtePriceKes || 0) * 100)),
            unit_cost_minor: Math.max(0, Math.round(Number(qteCostKes || 0) * 100)),
          },
        ],
      });
      setQteItemName('');
      onNotify(qteReserve ? 'Quotation created & stock reserved.' : 'Quotation created.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create quotation', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleQuoteAction = async (
    quoteId: string,
    action: 'reserve' | 'release' | 'convert_credit' | 'convert_mpesa'
  ) => {
    setBusy(true);
    try {
      if (action === 'reserve') {
        await hardwareApi.reserveQuotationStock(sessionToken, quoteId);
        onNotify('Stock reserved for quotation.', 'ok');
      } else if (action === 'release') {
        await hardwareApi.releaseQuotationStock(sessionToken, quoteId);
        onNotify('Reserved stock released.', 'ok');
      } else {
        const payMethod = action === 'convert_credit' ? 'credit' : 'mpesa';
        await hardwareApi.convertQuotationToInvoice(sessionToken, quoteId, {
          payment_method: payMethod,
          issue_stock: true,
        });
        onNotify('Quotation converted to project invoice & posted to GL.', 'ok');
        onRefreshErp?.();
      }
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Quotation action failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleScheduleDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delAddress.trim()) return;
    const ctr = (data?.contractors || []).find((c) => c.id === delContractorId);
    const qte = (data?.quotations || []).find((q) => q.id === delQuoteId);
    setBusy(true);
    try {
      await hardwareApi.scheduleDelivery(sessionToken, {
        project_id: qte?.project_id || undefined,
        project_name: delProjectName.trim() || qte?.project_name || undefined,
        contractor_id: ctr?.id || qte?.contractor_id || undefined,
        contractor_name: ctr?.company_name || qte?.contractor_name || undefined,
        quotation_id: qte?.id,
        scheduled_date: delDate,
        time_window: delWindow,
        site_address: delAddress.trim(),
        vehicle_reg: delVehicle.trim() || undefined,
        driver_name: delDriver.trim() || undefined,
        delivery_cost_minor: Math.max(0, Math.round(Number(delCostKes || 0) * 100)),
      });
      setDelAddress('');
      onNotify('Site delivery scheduled.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to schedule delivery', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDeliveryStatus = async (
    deliveryId: string,
    status: 'IN_TRANSIT' | 'DELIVERED'
  ) => {
    setBusy(true);
    try {
      await hardwareApi.updateDeliveryStatus(sessionToken, deliveryId, {
        status,
        signed_by: status === 'DELIVERED' ? 'Site Foreman' : undefined,
      });
      onNotify(`Delivery marked ${status}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update delivery', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSupplierQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supItemName.trim() || !supName.trim()) return;
    setBusy(true);
    try {
      await hardwareApi.saveSupplierQuote(sessionToken, {
        sku_id: supSkuId || undefined,
        item_name: supItemName.trim(),
        dimension_type: supDim,
        base_unit: supBaseUnit.trim() || 'piece',
        supplier_name: supName.trim(),
        quoted_unit: supQuotedUnit.trim() || 'piece',
        quoted_price_minor: Math.max(0, Math.round(Number(supQuotedPriceKes || 0) * 100)),
        conversion_to_base_milli: Math.max(1, Math.round(Number(supConvToBase || 1) * 1000)),
        lead_time_days: Math.max(0, Math.round(Number(supLeadDays || 1))),
        delivery_included: supDeliveryInc,
      });
      setSupName('');
      onNotify('Supplier quote logged & normalized for comparison.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save supplier quote', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issProjId.trim() || !issItemName.trim()) return;
    setBusy(true);
    try {
      await hardwareApi.issueProjectMaterials(sessionToken, issProjId.trim(), {
        sku_id: issSkuId || undefined,
        item_name: issItemName.trim(),
        unit: issUnit.trim() || 'piece',
        qty: Math.max(0.01, Number(issQty || 1)),
        unit_cost_minor: Math.max(1, Math.round(Number(issCostKes || 0) * 100)),
      });
      setIssItemName('');
      onNotify('Material cost issued to Project WIP (1345).', 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to issue project material', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProgressClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clmProjId.trim() || !clmProjName.trim() || !clmMilestone.trim()) return;
    const ctr = (data?.contractors || []).find((c) => c.id === clmContractorId);
    setBusy(true);
    try {
      await hardwareApi.createProgressClaim(sessionToken, {
        project_id: clmProjId.trim(),
        project_name: clmProjName.trim(),
        contractor_id: ctr?.id,
        contractor_name: ctr?.company_name,
        milestone_title: clmMilestone.trim(),
        contract_value_minor: Math.max(100, Math.round(Number(clmContractKes || 0) * 100)),
        cumulative_pct_bps: Math.max(100, Math.min(10000, Math.round(Number(clmCumPct || 0) * 100))),
        retention_bps: Math.max(0, Math.min(3000, Math.round(Number(clmRetentionPct || 0) * 100))),
        payment_method: clmPayMethod,
      });
      onNotify('Progress billing claim invoiced & posted to GL.', 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Progress claim failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePayInvoice = async (invoiceId: string) => {
    setBusy(true);
    try {
      await hardwareApi.recordInvoicePayment(sessionToken, invoiceId, {
        payment_method: 'mpesa',
      });
      onNotify('Project invoice marked paid & settled to M-Pesa.', 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to settle invoice', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyTaxRule = async (taxCode: string, label: string) => {
    setBusy(true);
    try {
      await hardwareApi.saveTaxRule(sessionToken, {
        tax_code: taxCode,
        label,
        rate_bps: Math.max(0, Math.min(10000, Math.round(Number(taxRatePctInput || 0) * 100))),
        effective_from: todayIso(),
        verification_status: 'VERIFIED',
      });
      onNotify(`Tax rule ${taxCode} verified.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to verify tax rule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyPolicyRule = async (
    ruleKey: HardwareRuleKey,
    valInt: number,
    unit: string
  ) => {
    setBusy(true);
    try {
      await hardwareApi.savePolicyRule(sessionToken, {
        rule_key: ruleKey,
        value_int: valInt,
        unit,
        effective_from: todayIso(),
        verification_status: 'VERIFIED',
      });
      onNotify(`Policy rule ${ruleKey} marked VERIFIED.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to verify policy rule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const summary = data?.summary;
  const unverifiedRulesCount = useMemo(() => {
    const p = (data?.policy_rules || []).filter((r) => r.verification_status === 'NEEDS_VERIFICATION').length;
    const t = (data?.tax_rules || []).filter((r) => r.verification_status === 'NEEDS_VERIFICATION').length;
    return p + t;
  }, [data]);

  const TABS: Array<{ id: HardwareSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'items_units', label: 'Units & Pricing', icon: <Ruler className="w-3.5 h-3.5" /> },
    { id: 'cutting_offcuts', label: 'Cutting & Offcuts', icon: <Scissors className="w-3.5 h-3.5" /> },
    { id: 'contractors_boq', label: 'Contractors & BOQ', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'quotes_deliveries', label: 'Quotes & Delivery', icon: <Truck className="w-3.5 h-3.5" /> },
    { id: 'suppliers', label: 'Supplier Compare', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'billing_profit', label: 'Billing & Margin', icon: <TrendingUp className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Header & KPI Strip */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#0F5132]" />
              <h3 className="text-base font-bold text-slate-900">
                Building, Hardware &amp; Construction Operations
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Dimensional pricing, cutting &amp; offcuts, contractor credit, BOQs, stock reservations, site deliveries &amp; progress billing.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {unverifiedRulesCount > 0 && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span className="inline-flex items-center gap-2 font-medium">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              {unverifiedRulesCount} effective-dated tax/policy rule(s) are marked NEEDS_VERIFICATION (tax defaults to 0% until verified).
            </span>
            <button
              type="button"
              onClick={() => setSubTab('billing_profit')}
              className="font-semibold underline text-amber-950"
            >
              Review Rules
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-md border border-slate-200 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Contractor AR</p>
            <p className="text-base font-bold text-slate-900 tabular-nums mt-1">
              {fmtKes(summary?.open_contractor_ar_minor)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary?.active_contractors ?? 0} active contractors
            </p>
          </div>
          <div className="rounded-md border border-slate-200 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Active Quotes / Hold</p>
            <p className="text-base font-bold text-slate-900 tabular-nums mt-1">
              {summary?.active_quotes_count ?? 0} / {summary?.reserved_stock_items_count ?? 0}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Reserved SKU lines</p>
          </div>
          <div className="rounded-md border border-slate-200 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Reusable Offcuts</p>
            <p className="text-base font-bold text-[#0F5132] tabular-nums mt-1">
              {fmtKes(summary?.reusable_offcuts_value_minor)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary?.reusable_offcuts_count ?? 0} remnants in yard
            </p>
          </div>
          <div className="rounded-md border border-slate-200 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Project Invoiced</p>
            <p className="text-base font-bold text-slate-900 tabular-nums mt-1">
              {fmtKes(summary?.total_project_invoiced_minor)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary?.scheduled_deliveries_count ?? 0} deliveries active
            </p>
          </div>
          <div className="rounded-md border border-slate-200 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Project Gross Profit</p>
            <p className="text-base font-bold text-[#0F5132] tabular-nums mt-1">
              {fmtKes(summary?.total_project_gross_profit_minor)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Cost: {fmtKes(summary?.total_project_material_cost_minor)}
            </p>
          </div>
        </div>

        {/* Sub-tab bar */}
        <div className="flex flex-wrap gap-1.5 border-t border-slate-200 pt-3">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-md border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                subTab === t.id
                  ? 'bg-[#ECFDF5] border-[#0F5132] text-[#0F5132]'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </section>

      {/* TAB 1: DIMENSIONAL PRICING & UNIT CONVERTER */}
      {subTab === 'items_units' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Allow need="inventory.adjust"><form onSubmit={handleSaveDimensionalItem} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Configure Dimensional Material</h4>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">Link Catalog SKU (Optional)</label>
                <MazeSelect
                  value={itemSkuId}
                  onChange={(e) => {
                    setItemSkuId(e.target.value);
                    const found = skus.find((s) => s.id === e.target.value);
                    if (found && !itemName) setItemName(found.name);
                  }}
                  className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                >
                  <option value="">Custom Hardware Material</option>
                  {skus.slice(0, 60).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Material Name</label>
                <input
                  type="text"
                  required
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g. Cypress Timber 4x2, Y12 Rebar 6m, 18mm Marine Ply"
                  className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Dimension Type</label>
                  <MazeSelect
                    value={itemDimType}
                    onChange={(e) => {
                      const next = e.target.value as HardwareDimensionType;
                      setItemDimType(next);
                      setItemPricingUnit(DIMENSION_UNITS[next][0] || 'piece');
                    }}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="LENGTH">LENGTH</option>
                    <option value="AREA">AREA</option>
                    <option value="VOLUME">VOLUME</option>
                    <option value="WEIGHT">WEIGHT</option>
                    <option value="UNIT">UNIT</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Pricing Unit</label>
                  <MazeSelect
                    value={itemPricingUnit}
                    onChange={(e) => setItemPricingUnit(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    {DIMENSION_UNITS[itemDimType].map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Sell Price (KES / unit)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={itemPriceKes}
                    onChange={(e) => setItemPriceKes(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Cost Price (KES / unit)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={itemCostKes}
                    onChange={(e) => setItemCostKes(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Std Len (mm)</label>
                  <input
                    type="number"
                    value={itemStdLenMm}
                    onChange={(e) => setItemStdLenMm(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Std Wid (mm)</label>
                  <input
                    type="number"
                    value={itemStdWidMm}
                    onChange={(e) => setItemStdWidMm(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Thk (mm)</label>
                  <input
                    type="number"
                    value={itemStdThkMm}
                    onChange={(e) => setItemStdThkMm(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2 py-1.5 tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Bag Wt (kg)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={itemBagKg}
                    onChange={(e) => setItemBagKg(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Density (kg/m3)</label>
                  <input
                    type="number"
                    value={itemDensity}
                    onChange={(e) => setItemDensity(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Wastage %</label>
                  <input
                    type="number"
                    step="0.5"
                    value={itemWastePct}
                    onChange={(e) => setItemWastePct(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2 py-1.5 tabular-nums"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  checked={itemCuttable}
                  onChange={(e) => setItemCuttable(e.target.checked)}
                />
                <span className="font-medium text-slate-700">Cuttable stock (lengths / sheets)</span>
              </label>
            </div>
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 rounded-md bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold"
              >
                Save Dimensional Item
              </button>
            )}
          </form></Allow>

          <div className="lg:col-span-2 space-y-5">
            {/* Interactive Unit Conversion & Dimensional Pricing Calculator */}
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-[#0F5132]" />
                <h4 className="text-sm font-bold text-slate-900">Live Unit Conversion &amp; Price Calculator</h4>
              </div>
              {dimItems.length === 0 ? (
                <p className="text-xs text-slate-500">Add a dimensional material to test live unit conversions.</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <MazeSelect
                      value={selectedCalcItem?.id || ''}
                      onChange={(e) => {
                        const found = dimItems.find((i) => i.id === e.target.value);
                        setCalcItemId(e.target.value);
                        if (found) setCalcInputUnit(DIMENSION_UNITS[found.dimension_type][0] || found.pricing_unit);
                      }}
                      className="rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                    >
                      {dimItems.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.item_name} ({i.dimension_type} · {fmtKes(i.unit_price_minor)}/{i.pricing_unit})
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="number"
                      step="0.01"
                      value={calcInputQty}
                      onChange={(e) => setCalcInputQty(e.target.value)}
                      className="rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                    />
                    <MazeSelect
                      value={calcInputUnit}
                      onChange={(e) => setCalcInputUnit(e.target.value)}
                      className="rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                    >
                      {['mm', 'cm', 'm', 'ft', 'in', 'length', 'sqcm', 'sqm', 'sqft', 'sheet', 'ml', 'l', 'm3', 'cft', 'g', 'kg', 'tonne', 'bag', 'piece'].map(
                        (u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        )
                      )}
                    </MazeSelect>
                  </div>
                  {liveConversionPreview && 'error' in liveConversionPreview ? (
                    <p className="text-xs text-red-600">{liveConversionPreview.error}</p>
                  ) : liveConversionPreview?.pricing && selectedCalcItem ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-md bg-slate-50 border border-slate-200 p-3 text-xs">
                      <div>
                        <p className="text-slate-500">Converted Qty</p>
                        <p className="font-bold text-slate-900 tabular-nums">
                          {liveConversionPreview.convertedQty.toFixed(3)} {selectedCalcItem.pricing_unit}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">With {fmtBps(selectedCalcItem.default_wastage_bps)} Waste</p>
                        <p className="font-bold text-slate-900 tabular-nums">
                          {fmtQty(liveConversionPreview.pricing.grossPricingQtyMilli)} {selectedCalcItem.pricing_unit}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Est. Cost</p>
                        <p className="font-bold text-slate-900 tabular-nums">
                          {fmtKes(liveConversionPreview.pricing.lineCostMinor)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Sell Total (ex-tax)</p>
                        <p className="font-bold text-[#0F5132] tabular-nums">
                          {fmtKes(liveConversionPreview.pricing.lineSubtotalMinor)}
                        </p>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {/* Configured Dimensional Catalog Table */}
            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">Dimensional Catalog ({dimItems.length})</h4>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Material</th>
                      <th className="text-left px-3 py-2 font-semibold">Dim</th>
                      <th className="text-left px-3 py-2 font-semibold">Specs</th>
                      <th className="text-right px-3 py-2 font-semibold">Cost / Unit</th>
                      <th className="text-right px-3 py-2 font-semibold">Sell / Unit</th>
                      <th className="text-right px-3 py-2 font-semibold">Waste</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dimItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                          No dimensional materials configured yet.
                        </td>
                      </tr>
                    ) : (
                      dimItems.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {item.item_name}
                            {item.cuttable === 1 && (
                              <span className="ml-2 text-[10px] font-semibold uppercase text-[#0F5132]">
                                CUTTABLE
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-600">{item.dimension_type}</td>
                          <td className="px-3 py-2 text-slate-500 tabular-nums">
                            {item.standard_length_mm > 0 ? `${item.standard_length_mm}mm` : ''}
                            {item.standard_width_mm > 0 ? ` × ${item.standard_width_mm}mm` : ''}
                            {item.bag_weight_g > 0 ? ` · ${item.bag_weight_g / 1000}kg/bag` : ''}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                            {fmtKes(item.unit_cost_minor)}/{item.pricing_unit}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-semibold text-slate-900">
                            {fmtKes(item.unit_price_minor)}/{item.pricing_unit}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                            {fmtBps(item.default_wastage_bps)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CUTTING & OFFCUT ALLOCATION */}
      {subTab === 'cutting_offcuts' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Allow need="inventory.adjust"><form onSubmit={handleAddStockPiece} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Register Parent Stock Lengths / Sheets</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Material</label>
                  <MazeSelect
                    value={pcSkuId}
                    onChange={(e) => setPcSkuId(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Select Material...</option>
                    {dimItems.map((i) => (
                      <option key={i.id} value={i.sku_id}>
                        {i.item_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Cut Mode</label>
                  <MazeSelect
                    value={pcMode}
                    onChange={(e) => setPcMode(e.target.value as CuttingDimensionMode)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="1D_LENGTH">1D Length (Timber / Rebar / Pipe)</option>
                    <option value="2D_SHEET">2D Sheet (Plywood / Glass / Iron Sheet)</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Qty Pieces</label>
                  <input
                    type="number"
                    min="1"
                    max="40"
                    value={pcQty}
                    onChange={(e) => setPcQty(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Length (mm)</label>
                  <input
                    type="number"
                    value={pcLenMm}
                    onChange={(e) => setPcLenMm(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                {pcMode === '2D_SHEET' ? (
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Width (mm)</label>
                    <input
                      type="number"
                      value={pcWidMm}
                      onChange={(e) => setPcWidMm(e.target.value)}
                      className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Yard Bin</label>
                    <input
                      type="text"
                      value={pcBin}
                      onChange={(e) => setPcBin(e.target.value)}
                      className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Cost per Whole Piece (KES)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={pcCostKes}
                    onChange={(e) => setPcCostKes(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-md border border-slate-900 bg-slate-900 text-white text-xs font-semibold"
                >
                  Add to Yard Cutting Pool
                </button>
              )}
            </form></Allow>

            <Allow need="inventory.adjust"><form onSubmit={handleRunCuttingJob} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Run Cutting &amp; Offcut Allocation</h4>
              <p className="text-[11px] text-slate-500">
                Prioritizes matching reusable offcuts before consuming full stock. Recoverable remnants stay in inventory; scrap posts to GL 5105.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Material</label>
                  <MazeSelect
                    value={cutSkuId}
                    onChange={(e) => setCutSkuId(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Select Material...</option>
                    {dimItems.map((i) => (
                      <option key={i.id} value={i.sku_id}>
                        {i.item_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Cut Mode</label>
                  <MazeSelect
                    value={cutMode}
                    onChange={(e) => setCutMode(e.target.value as CuttingDimensionMode)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="1D_LENGTH">1D Length</option>
                    <option value="2D_SHEET">2D Sheet</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Saw Kerf (mm)</label>
                  <input
                    type="number"
                    value={cutKerfMm}
                    onChange={(e) => setCutKerfMm(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Cut Length (mm)</label>
                  <input
                    type="number"
                    value={cutLenMm}
                    onChange={(e) => setCutLenMm(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                {cutMode === '2D_SHEET' ? (
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Cut Width (mm)</label>
                    <input
                      type="number"
                      value={cutWidMm}
                      onChange={(e) => setCutWidMm(e.target.value)}
                      className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Project Tag / ID</label>
                    <input
                      type="text"
                      value={cutProjectId}
                      onChange={(e) => setCutProjectId(e.target.value)}
                      placeholder="Optional project ID"
                      className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Cut Pieces Needed</label>
                  <input
                    type="number"
                    min="1"
                    value={cutQty}
                    onChange={(e) => setCutQty(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-md bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold"
                >
                  Allocate Cuts &amp; Record Offcuts
                </button>
              )}
            </form></Allow>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h4 className="text-sm font-bold text-slate-900">
                  Yard Stock Pieces &amp; Offcuts ({data?.stock_pieces.length ?? 0})
                </h4>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Code</th>
                      <th className="text-left px-3 py-2 font-semibold">Material</th>
                      <th className="text-right px-3 py-2 font-semibold">Remaining</th>
                      <th className="text-right px-3 py-2 font-semibold">Value</th>
                      <th className="text-left px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.stock_pieces || []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-5 text-center text-slate-500">
                          No stock lengths or sheets registered yet.
                        </td>
                      </tr>
                    ) : (
                      (data?.stock_pieces || []).map((pc) => (
                        <tr key={pc.id}>
                          <td className="px-3 py-2 font-mono text-slate-800">{pc.piece_code}</td>
                          <td className="px-3 py-2">
                            {pc.item_name}
                            {pc.is_offcut === 1 && (
                              <span className="ml-1.5 text-[10px] font-semibold uppercase text-amber-700">
                                OFFCUT
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {pc.dimension_mode === '2D_SHEET'
                              ? `${pc.remaining_area_sqcm} cm²`
                              : `${pc.remaining_length_mm} mm`}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{fmtKes(pc.remaining_value_minor)}</td>
                          <td className="px-3 py-2 uppercase text-[11px] font-semibold text-slate-600">{pc.status}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h4 className="text-sm font-bold text-slate-900">Cutting Job History ({data?.cutting_jobs.length ?? 0})</h4>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Job</th>
                      <th className="text-right px-3 py-2 font-semibold">Cuts</th>
                      <th className="text-right px-3 py-2 font-semibold">Offcuts Kept</th>
                      <th className="text-right px-3 py-2 font-semibold">Scrap Loss</th>
                      <th className="text-right px-3 py-2 font-semibold">Waste %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.cutting_jobs || []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-5 text-center text-slate-500">
                          No cutting jobs recorded yet.
                        </td>
                      </tr>
                    ) : (
                      (data?.cutting_jobs || []).map((cj) => (
                        <tr key={cj.id}>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {cj.job_no} · {cj.item_name}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{cj.total_cuts_count}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-[#0F5132]">
                            {cj.offcuts_created_count} ({fmtKes(cj.offcut_recovered_minor)})
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-red-700">
                            {fmtKes(cj.wastage_value_minor)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{fmtBps(cj.wastage_pct_bps)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CONTRACTOR ACCOUNTS & BILLS OF QUANTITIES */}
      {subTab === 'contractors_boq' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Contractor Form */}
            <Allow need="ledger.post"><form onSubmit={handleSaveContractor} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Add Contractor Credit Account</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Contractor / Company Name</label>
                  <input
                    type="text"
                    required
                    value={ctrCompany}
                    onChange={(e) => setCtrCompany(e.target.value)}
                    placeholder="e.g. Rift Valley Builders Ltd"
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Contact Name</label>
                  <input
                    type="text"
                    value={ctrContact}
                    onChange={(e) => setCtrContact(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Phone</label>
                  <input
                    type="text"
                    value={ctrPhone}
                    onChange={(e) => setCtrPhone(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">KRA PIN (Optional)</label>
                  <input
                    type="text"
                    value={ctrPin}
                    onChange={(e) => setCtrPin(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">NCA Reg No (Optional)</label>
                  <input
                    type="text"
                    value={ctrNca}
                    onChange={(e) => setCtrNca(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Credit Limit (KES)</label>
                  <input
                    type="number"
                    value={ctrLimitKes}
                    onChange={(e) => setCtrLimitKes(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Terms (Days)</label>
                  <input
                    type="number"
                    value={ctrTermsDays}
                    onChange={(e) => setCtrTermsDays(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Project Tags (comma-separated)</label>
                  <input
                    type="text"
                    value={ctrTags}
                    onChange={(e) => setCtrTags(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-md bg-slate-900 text-white text-xs font-semibold"
                >
                  Save Contractor Account
                </button>
              )}
            </form></Allow>

            {/* BOQ Builder */}
            <Allow need="ledger.post"><form onSubmit={handleCreateBoq} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-[#0F5132]" />
                <h4 className="text-sm font-bold text-slate-900">Create Project Bill of Quantities (BOQ)</h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Project Name</label>
                  <input
                    type="text"
                    required
                    value={boqProjName}
                    onChange={(e) => setBoqProjName(e.target.value)}
                    placeholder="e.g. Kileleshwa Duplex Block A"
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Contractor</label>
                  <MazeSelect
                    value={boqContractorId}
                    onChange={(e) => setBoqContractorId(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Walk-in / Direct Client</option>
                    {(data?.contractors || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.company_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Site Location</label>
                  <input
                    type="text"
                    value={boqSite}
                    onChange={(e) => setBoqSite(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Project Tags</label>
                  <input
                    type="text"
                    value={boqTags}
                    onChange={(e) => setBoqTags(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
              </div>

              {/* Add BOQ Line */}
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-2 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={boqSection}
                    onChange={(e) => setBoqSection(e.target.value)}
                    placeholder="Section (e.g. Roofing)"
                    className="rounded-md border border-slate-200 bg-white px-2 py-1.5"
                  />
                  <MazeSelect
                    value={boqLineSkuId}
                    onChange={(e) => {
                      setBoqLineSkuId(e.target.value);
                      const found = dimItems.find((i) => i.sku_id === e.target.value);
                      if (found) {
                        setBoqLineItemName(found.item_name);
                        setBoqLineDim(found.dimension_type);
                        setBoqLineUnit(found.pricing_unit);
                        setBoqLineCostKes((found.unit_cost_minor / 100).toString());
                        setBoqLinePriceKes((found.unit_price_minor / 100).toString());
                        setBoqLineWastePct((found.default_wastage_bps / 100).toString());
                      }
                    }}
                    className="rounded-md border border-slate-200 bg-white px-2 py-1.5"
                  >
                    <option value="">Pick Catalog Material...</option>
                    {dimItems.map((i) => (
                      <option key={i.id} value={i.sku_id}>
                        {i.item_name}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="text"
                    value={boqLineItemName}
                    onChange={(e) => setBoqLineItemName(e.target.value)}
                    placeholder="Material line name"
                    className="sm:col-span-2 rounded-md border border-slate-200 bg-white px-2 py-1.5"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  <input
                    type="number"
                    step="0.01"
                    value={boqLineQty}
                    onChange={(e) => setBoqLineQty(e.target.value)}
                    placeholder="Net Qty"
                    className="rounded-md border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
                  />
                  <input
                    type="text"
                    value={boqLineUnit}
                    onChange={(e) => setBoqLineUnit(e.target.value)}
                    placeholder="Unit"
                    className="rounded-md border border-slate-200 bg-white px-2 py-1.5"
                  />
                  <input
                    type="number"
                    step="0.5"
                    value={boqLineWastePct}
                    onChange={(e) => setBoqLineWastePct(e.target.value)}
                    placeholder="Waste %"
                    className="rounded-md border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={boqLinePriceKes}
                    onChange={(e) => setBoqLinePriceKes(e.target.value)}
                    placeholder="Price KES"
                    className="rounded-md border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={handleAddBoqDraftLine}
                    className="rounded-md border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-800"
                  >
                    + Line
                  </button>
                </div>
                {boqDraftLines.length > 0 && (
                  <div className="divide-y divide-slate-200 border-t border-slate-200 pt-1">
                    {boqDraftLines.map((l, idx) => {
                      const est = computeBoqLineEstimates({
                        netQtyMilli: Math.round(l.net_qty * 1000),
                        wastageBps: l.wastage_bps,
                        unitCostMinor: l.unit_cost_minor,
                        unitPriceMinor: l.unit_price_minor,
                      });
                      return (
                        <div key={idx} className="py-1 flex items-center justify-between text-[11px]">
                          <span>
                            {l.section_name}: {l.item_name} ({l.net_qty} {l.unit} + {fmtBps(l.wastage_bps)} waste ={' '}
                            {fmtQty(est.grossQtyMilli)} {l.unit})
                          </span>
                          <span className="font-semibold tabular-nums">{fmtKes(est.estimatedTotalMinor)}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy || boqDraftLines.length === 0}
                  className="w-full py-2 rounded-md bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Save BOQ ({boqDraftLines.length} lines)
                </button>
              )}
            </form></Allow>
          </div>

          {/* Contractors Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h4 className="text-sm font-bold text-slate-900">Contractor Accounts &amp; Credit Utilization</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Contractor</th>
                    <th className="text-left px-3 py-2 font-semibold">Project Tags</th>
                    <th className="text-right px-3 py-2 font-semibold">Credit Limit</th>
                    <th className="text-right px-3 py-2 font-semibold">Used Balance</th>
                    <th className="text-right px-3 py-2 font-semibold">Available</th>
                    <th className="text-right px-3 py-2 font-semibold">Settle (KES)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.contractors || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-5 text-center text-slate-500">
                        No contractor accounts created yet.
                      </td>
                    </tr>
                  ) : (
                    (data?.contractors || []).map((c) => {
                      let tags: string[] = [];
                      try {
                        tags = JSON.parse(c.project_tags_json || '[]');
                      } catch {
                        tags = [];
                      }
                      const avail = Math.max(0, c.credit_limit_minor - c.credit_used_minor);
                      return (
                        <tr key={c.id}>
                          <td className="px-3 py-2">
                            <p className="font-semibold text-slate-900">{c.company_name}</p>
                            <p className="text-[11px] text-slate-500">
                              {c.contractor_code} · {c.status} · {c.payment_terms_days}d terms
                            </p>
                          </td>
                          <td className="px-3 py-2 text-slate-600">{tags.join(', ') || '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{fmtKes(c.credit_limit_minor)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-amber-800 font-semibold">
                            {fmtKes(c.credit_used_minor)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[#0F5132] font-semibold">
                            {fmtKes(avail)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {!isReadOnlyRole && c.credit_used_minor > 0 && (
                              <div className="inline-flex items-center gap-1">
                                <input
                                  type="number"
                                  placeholder="KES"
                                  value={ctrPayAmt[c.id] || ''}
                                  onChange={(e) =>
                                    setCtrPayAmt((prev) => ({ ...prev, [c.id]: e.target.value }))
                                  }
                                  className="w-24 rounded border border-slate-200 px-2 py-1 text-right tabular-nums"
                                />
                                <Allow need="ledger.post"><button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleContractorPayment(c.id)}
                                  className="px-2.5 py-1 rounded bg-[#0F5132] text-white font-semibold"
                                >
                                  Pay
                                </button></Allow>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* BOQ Register */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h4 className="text-sm font-bold text-slate-900">Bills of Quantities ({data?.boqs.length ?? 0})</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">BOQ / Project</th>
                    <th className="text-left px-3 py-2 font-semibold">Contractor</th>
                    <th className="text-right px-3 py-2 font-semibold">Est. Material Cost</th>
                    <th className="text-right px-3 py-2 font-semibold">Wastage Allowance</th>
                    <th className="text-right px-3 py-2 font-semibold">Est. Sell Total</th>
                    <th className="text-right px-3 py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.boqs || []).map((b) => (
                    <tr key={b.id}>
                      <td className="px-3 py-2">
                        <p className="font-semibold text-slate-900">
                          {b.boq_no} · {b.project_name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {b.lines?.length || 0} material lines · {b.status}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-slate-600">{b.contractor_name || 'Direct'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtKes(b.estimated_material_cost_minor)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                        {fmtKes(b.estimated_wastage_minor)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">
                        {fmtKes(b.estimated_sell_total_minor)}
                      </td>
                      <td className="px-3 py-2 text-right space-x-1.5">
                        {!isReadOnlyRole && b.status !== 'QUOTED' && (
                          <>
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleBoqToQuote(b.id, false)}
                              className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-800 font-semibold"
                            >
                              Quote
                            </button></Allow>
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleBoqToQuote(b.id, true)}
                              className="px-2.5 py-1 rounded bg-[#0F5132] text-white font-semibold"
                            >
                              Quote + Reserve
                            </button></Allow>
                          </>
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

      {/* TAB 4: QUOTATIONS, STOCK RESERVATIONS & SITE DELIVERIES */}
      {subTab === 'quotes_deliveries' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Allow need="ledger.post"><form onSubmit={handleCreateQuotation} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Create Hardware Quotation</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Project Name</label>
                  <input
                    type="text"
                    value={qteProjName}
                    onChange={(e) => setQteProjName(e.target.value)}
                    placeholder="Project or job name"
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Contractor</label>
                  <MazeSelect
                    value={qteContractorId}
                    onChange={(e) => setQteContractorId(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Walk-in / Cash</option>
                    {(data?.contractors || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.company_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Material (auto-converts units)</label>
                  <MazeSelect
                    value={qteSkuId}
                    onChange={(e) => {
                      setQteSkuId(e.target.value);
                      const found = dimItems.find((i) => i.sku_id === e.target.value);
                      if (found) {
                        setQteItemName(found.item_name);
                        setQteUnit(found.pricing_unit);
                        setQtePriceKes((found.unit_price_minor / 100).toString());
                        setQteCostKes((found.unit_cost_minor / 100).toString());
                      }
                    }}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Custom Item...</option>
                    {dimItems.map((i) => (
                      <option key={i.id} value={i.sku_id}>
                        {i.item_name} ({fmtKes(i.unit_price_minor)}/{i.pricing_unit})
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div className="sm:col-span-2">
                  <input
                    type="text"
                    required
                    value={qteItemName}
                    onChange={(e) => setQteItemName(e.target.value)}
                    placeholder="Line description"
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Qty &amp; Unit</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      value={qteQty}
                      onChange={(e) => setQteQty(e.target.value)}
                      className="w-1/2 rounded-md border border-slate-200 px-2 py-2 tabular-nums"
                    />
                    <input
                      type="text"
                      value={qteUnit}
                      onChange={(e) => setQteUnit(e.target.value)}
                      className="w-1/2 rounded-md border border-slate-200 px-2 py-2"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Unit Price (KES)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={qtePriceKes}
                    onChange={(e) => setQtePriceKes(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <label className="sm:col-span-2 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={qteReserve}
                    onChange={(e) => setQteReserve(e.target.checked)}
                  />
                  <span className="font-medium text-slate-700">Reserve stock immediately for quoted job</span>
                </label>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-md bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Save Quotation
                </button>
              )}
            </form></Allow>

            <Allow need="inventory.adjust"><form onSubmit={handleScheduleDelivery} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Schedule Site Material Delivery</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Link Quotation (Optional)</label>
                  <MazeSelect
                    value={delQuoteId}
                    onChange={(e) => setDelQuoteId(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Standalone Delivery</option>
                    {(data?.quotations || []).map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.quote_no} · {q.project_name || q.contractor_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Contractor</label>
                  <MazeSelect
                    value={delContractorId}
                    onChange={(e) => setDelContractorId(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Select Contractor...</option>
                    {(data?.contractors || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.company_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Delivery Date</label>
                  <input
                    type="date"
                    value={delDate}
                    onChange={(e) => setDelDate(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Window</label>
                  <MazeSelect
                    value={delWindow}
                    onChange={(e) => setDelWindow(e.target.value as 'MORNING' | 'AFTERNOON' | 'FULL_DAY' | 'EXPRESS')}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="MORNING">Morning</option>
                    <option value="AFTERNOON">Afternoon</option>
                    <option value="FULL_DAY">Full Day</option>
                    <option value="EXPRESS">Express</option>
                  </MazeSelect>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Site Address / Plot No.</label>
                  <input
                    type="text"
                    required
                    value={delAddress}
                    onChange={(e) => setDelAddress(e.target.value)}
                    placeholder="e.g. Plot 44, Ruaka Bypass Site Gate B"
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Truck / Pickup Reg</label>
                  <input
                    type="text"
                    value={delVehicle}
                    onChange={(e) => setDelVehicle(e.target.value)}
                    placeholder="e.g. KDL 412B"
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Driver &amp; Transport Cost (KES)</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={delDriver}
                      onChange={(e) => setDelDriver(e.target.value)}
                      placeholder="Driver"
                      className="w-1/2 rounded-md border border-slate-200 px-2 py-2"
                    />
                    <input
                      type="number"
                      value={delCostKes}
                      onChange={(e) => setDelCostKes(e.target.value)}
                      className="w-1/2 rounded-md border border-slate-200 px-2 py-2 tabular-nums"
                    />
                  </div>
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-md bg-slate-900 text-white text-xs font-semibold"
                >
                  Schedule Site Delivery
                </button>
              )}
            </form></Allow>
          </div>

          {/* Quotations Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h4 className="text-sm font-bold text-slate-900">Quotations &amp; Stock Reservations</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Quote / Project</th>
                    <th className="text-left px-3 py-2 font-semibold">Contractor</th>
                    <th className="text-left px-3 py-2 font-semibold">Stock Hold</th>
                    <th className="text-right px-3 py-2 font-semibold">Total</th>
                    <th className="text-right px-3 py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.quotations || []).map((q) => (
                    <tr key={q.id}>
                      <td className="px-3 py-2">
                        <p className="font-semibold text-slate-900">
                          {q.quote_no} · {q.project_name || 'Hardware Quote'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Valid until {q.valid_until} · {q.status}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-slate-600">{q.contractor_name || 'Walk-in'}</td>
                      <td className="px-3 py-2">
                        {q.stock_reserved === 1 ? (
                          <span className="font-semibold text-[#0F5132]">
                            RESERVED (exp {q.reservation_expires_at})
                          </span>
                        ) : (
                          <span className="text-slate-500">Unreserved</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">{fmtKes(q.total_minor)}</td>
                      <td className="px-3 py-2 text-right space-x-1.5">
                        {!isReadOnlyRole && q.status !== 'CONVERTED' && q.status !== 'CANCELLED' && (
                          <>
                            {q.stock_reserved === 0 ? (
                              <Allow need="inventory.adjust ledger.post"><button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuoteAction(q.id, 'reserve')}
                                className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold"
                              >
                                Reserve
                              </button></Allow>
                            ) : (
                              <Allow need="inventory.adjust ledger.post"><button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuoteAction(q.id, 'release')}
                                className="px-2 py-1 rounded border border-amber-300 bg-amber-50 text-amber-900 font-semibold"
                              >
                                Release Hold
                              </button></Allow>
                            )}
                            <Allow need="inventory.adjust ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleQuoteAction(q.id, 'convert_mpesa')}
                              className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold"
                            >
                              Invoice (M-Pesa)
                            </button></Allow>
                            {q.contractor_id && (
                              <Allow need="inventory.adjust ledger.post"><button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuoteAction(q.id, 'convert_credit')}
                                className="px-2 py-1 rounded bg-[#0F5132] text-white font-semibold"
                              >
                                Invoice (Credit)
                              </button></Allow>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Delivery Schedule Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h4 className="text-sm font-bold text-slate-900">Site Delivery Schedule ({data?.deliveries.length ?? 0})</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Delivery No / Date</th>
                    <th className="text-left px-3 py-2 font-semibold">Site Address</th>
                    <th className="text-left px-3 py-2 font-semibold">Truck / Driver</th>
                    <th className="text-right px-3 py-2 font-semibold">Cost</th>
                    <th className="text-left px-3 py-2 font-semibold">Status</th>
                    <th className="text-right px-3 py-2 font-semibold">Update</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.deliveries || []).map((d) => (
                    <tr key={d.id}>
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {d.delivery_no} · {d.scheduled_date} ({d.time_window})
                      </td>
                      <td className="px-3 py-2 text-slate-600">{d.site_address}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {d.vehicle_reg || '—'} {d.driver_name ? `· ${d.driver_name}` : ''}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtKes(d.delivery_cost_minor)}</td>
                      <td className="px-3 py-2 font-semibold text-slate-700">{d.status}</td>
                      <td className="px-3 py-2 text-right space-x-1.5">
                        {!isReadOnlyRole && d.status === 'SCHEDULED' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeliveryStatus(d.id, 'IN_TRANSIT')}
                            className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold"
                          >
                            Dispatch
                          </button></Allow>
                        )}
                        {!isReadOnlyRole && (d.status === 'SCHEDULED' || d.status === 'IN_TRANSIT') && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeliveryStatus(d.id, 'DELIVERED')}
                            className="px-2 py-1 rounded bg-[#0F5132] text-white font-semibold"
                          >
                            Mark Delivered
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

      {/* TAB 5: SUPPLIER PRICE COMPARISON */}
      {subTab === 'suppliers' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Allow need="inventory.adjust"><form onSubmit={handleSaveSupplierQuote} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Log Supplier Price Quote</h4>
            <p className="text-[11px] text-slate-500">
              Automatically normalizes across pack/unit sizes (e.g., 50kg bag → per kg, 6m bar → per m).
            </p>
            <div className="space-y-2.5 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">Material</label>
                <MazeSelect
                  value={supSkuId}
                  onChange={(e) => {
                    setSupSkuId(e.target.value);
                    const found = dimItems.find((i) => i.sku_id === e.target.value);
                    if (found) {
                      setSupItemName(found.item_name);
                      setSupDim(found.dimension_type);
                      setSupBaseUnit(found.pricing_unit);
                    }
                  }}
                  className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                >
                  <option value="">Custom Material...</option>
                  {dimItems.map((i) => (
                    <option key={i.id} value={i.sku_id}>
                      {i.item_name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <input
                type="text"
                required
                value={supItemName}
                onChange={(e) => setSupItemName(e.target.value)}
                placeholder="Item name (e.g. Bamburi Cement 32.5N)"
                className="w-full rounded-md border border-slate-200 px-2.5 py-2"
              />
              <input
                type="text"
                required
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                placeholder="Supplier Name (e.g. Athi River Depot)"
                className="w-full rounded-md border border-slate-200 px-2.5 py-2"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Quoted Unit</label>
                  <input
                    type="text"
                    value={supQuotedUnit}
                    onChange={(e) => setSupQuotedUnit(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Base Unit</label>
                  <input
                    type="text"
                    value={supBaseUnit}
                    onChange={(e) => setSupBaseUnit(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Quoted Price (KES)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={supQuotedPriceKes}
                    onChange={(e) => setSupQuotedPriceKes(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Base Units / Quote Unit</label>
                  <input
                    type="number"
                    step="0.01"
                    value={supConvToBase}
                    onChange={(e) => setSupConvToBase(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Lead Time (Days)</label>
                  <input
                    type="number"
                    value={supLeadDays}
                    onChange={(e) => setSupLeadDays(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <label className="flex items-center gap-2 pt-4">
                  <input
                    type="checkbox"
                    checked={supDeliveryInc}
                    onChange={(e) => setSupDeliveryInc(e.target.checked)}
                  />
                  <span>Delivery incl.</span>
                </label>
              </div>
            </div>
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 rounded-md bg-[#0F5132] text-white text-xs font-semibold"
              >
                Save &amp; Normalize Quote
              </button>
            )}
          </form></Allow>

          <div className="lg:col-span-2 space-y-4">
            {(data?.supplier_comparisons || []).length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                Log 2 or more supplier quotes for a material to compare normalized base-unit prices and savings.
              </div>
            ) : (
              (data?.supplier_comparisons || []).map((grp) => (
                <div key={grp.key} className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
                    <div>
                      <h5 className="text-sm font-bold text-slate-900">{grp.item_name}</h5>
                      <p className="text-[11px] text-slate-600">
                        Best: <span className="font-semibold text-[#0F5132]">{grp.best_supplier_name}</span> at{' '}
                        {fmtKes(grp.best_normalized_price_minor)}/{grp.base_unit}
                      </p>
                    </div>
                    <div className="text-xs font-semibold text-[#0F5132] tabular-nums">
                      Max Savings: {fmtKes(grp.potential_savings_minor)}/{grp.base_unit}
                    </div>
                  </div>
                  <div className="w-full min-w-0 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold">Rank / Supplier</th>
                        <th className="text-right px-3 py-2 font-semibold">Quoted</th>
                        <th className="text-right px-3 py-2 font-semibold">Normalized / {grp.base_unit}</th>
                        <th className="text-right px-3 py-2 font-semibold">Lead Time</th>
                        <th className="text-right px-3 py-2 font-semibold">Spread vs Best</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {grp.quotes.map((q) => (
                        <tr key={q.id}>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            #{q.rank} · {q.supplier_name}
                            {q.rank === 1 && (
                              <span className="ml-2 text-[10px] font-bold uppercase text-[#0F5132]">LOWEST</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                            {fmtKes(q.quoted_price_minor)} / {q.quoted_unit}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-semibold text-slate-900">
                            {fmtKes(q.normalized_base_price_minor)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                            {q.lead_time_days}d {q.delivery_included ? '· Delivered' : ''}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                            {q.rank === 1 ? 'Baseline' : `+${fmtBps(q.premium_vs_best_bps)}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 6: PROJECT BILLING, PROGRESS CLAIMS, MATERIAL COSTS & PROFITABILITY */}
      {subTab === 'billing_profit' && (
        <div className="space-y-5">
          {/* Project Profitability Report */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <PackageCheck className="w-4 h-4 text-[#0F5132]" />
                <h4 className="text-sm font-bold text-slate-900">
                  Project Material Costs &amp; Profitability Report
                </h4>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Project / Tags</th>
                    <th className="text-right px-3 py-2 font-semibold">BOQ Est. Cost</th>
                    <th className="text-right px-3 py-2 font-semibold">Actual Mat + Waste</th>
                    <th className="text-right px-3 py-2 font-semibold">Offcuts Saved</th>
                    <th className="text-right px-3 py-2 font-semibold">Invoiced (ex-VAT)</th>
                    <th className="text-right px-3 py-2 font-semibold">Gross Profit</th>
                    <th className="text-right px-3 py-2 font-semibold">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.project_profitability || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                        Create a BOQ, quote, or progress claim to track project material costs and margin.
                      </td>
                    </tr>
                  ) : (
                    (data?.project_profitability || []).map((p) => (
                      <tr key={p.project_id}>
                        <td className="px-3 py-2">
                          <p className="font-semibold text-slate-900">{p.project_name}</p>
                          <p className="text-[11px] text-slate-500">
                            {p.contractor_name || 'Direct'} {p.project_tags.length > 0 ? `· ${p.project_tags.join(', ')}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtKes(p.boq_estimated_cost_minor)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {fmtKes(p.total_material_and_direct_cost_minor)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#0F5132]">
                          {fmtKes(p.offcut_recovered_minor)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold">
                          {fmtKes(p.invoiced_subtotal_minor)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right tabular-nums font-bold ${
                            p.gross_profit_minor >= 0 ? 'text-[#0F5132]' : 'text-red-700'
                          }`}
                        >
                          {fmtKes(p.gross_profit_minor)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtBps(p.gross_margin_bps)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Issue Material to Project */}
            <Allow need="ledger.post"><form onSubmit={handleIssueMaterial} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Issue Materials to Project (WIP 1345)</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Project ID</label>
                  <input
                    type="text"
                    required
                    value={issProjId}
                    onChange={(e) => setIssProjId(e.target.value)}
                    placeholder="Project ID (or select from BOQ)"
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Material</label>
                  <MazeSelect
                    value={issSkuId}
                    onChange={(e) => {
                      setIssSkuId(e.target.value);
                      const found = dimItems.find((i) => i.sku_id === e.target.value);
                      if (found) {
                        setIssItemName(found.item_name);
                        setIssUnit(found.pricing_unit);
                        setIssCostKes((found.unit_cost_minor / 100).toString());
                      }
                    }}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Custom Material...</option>
                    {dimItems.map((i) => (
                      <option key={i.id} value={i.sku_id}>
                        {i.item_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <input
                  type="text"
                  required
                  value={issItemName}
                  onChange={(e) => setIssItemName(e.target.value)}
                  placeholder="Material name"
                  className="sm:col-span-2 rounded-md border border-slate-200 px-2.5 py-2"
                />
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Qty &amp; Unit</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      value={issQty}
                      onChange={(e) => setIssQty(e.target.value)}
                      className="w-1/2 rounded-md border border-slate-200 px-2 py-2 tabular-nums"
                    />
                    <input
                      type="text"
                      value={issUnit}
                      onChange={(e) => setIssUnit(e.target.value)}
                      className="w-1/2 rounded-md border border-slate-200 px-2 py-2"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Unit Cost (KES)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={issCostKes}
                    onChange={(e) => setIssCostKes(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-md bg-slate-900 text-white text-xs font-semibold"
                >
                  Issue Material to Project
                </button>
              )}
            </form></Allow>

            {/* Progress Billing Claim */}
            <Allow need="ledger.post"><form onSubmit={handleCreateProgressClaim} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Raise Project Progress Billing Claim</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Project ID</label>
                  <input
                    type="text"
                    required
                    value={clmProjId}
                    onChange={(e) => setClmProjId(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Project Name</label>
                  <input
                    type="text"
                    required
                    value={clmProjName}
                    onChange={(e) => setClmProjName(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Contractor</label>
                  <MazeSelect
                    value={clmContractorId}
                    onChange={(e) => setClmContractorId(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="">Direct Client</option>
                    {(data?.contractors || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.company_name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Milestone / Stage</label>
                  <input
                    type="text"
                    required
                    value={clmMilestone}
                    onChange={(e) => setClmMilestone(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Contract Sum (KES)</label>
                  <input
                    type="number"
                    value={clmContractKes}
                    onChange={(e) => setClmContractKes(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Cumulative Progress %</label>
                  <input
                    type="number"
                    step="0.5"
                    value={clmCumPct}
                    onChange={(e) => setClmCumPct(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Retention %</label>
                  <input
                    type="number"
                    step="0.5"
                    value={clmRetentionPct}
                    onChange={(e) => setClmRetentionPct(e.target.value)}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Settlement Method</label>
                  <MazeSelect
                    value={clmPayMethod}
                    onChange={(e) => setClmPayMethod(e.target.value as 'credit' | 'mpesa' | 'bank' | 'cash')}
                    className="w-full rounded-md border border-slate-200 px-2.5 py-2 bg-white"
                  >
                    <option value="credit">Contractor Credit (AR)</option>
                    <option value="mpesa">M-Pesa</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="cash">Cash</option>
                  </MazeSelect>
                </div>
              </div>
              {!isReadOnlyRole && (
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-md bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Issue Progress Billing Invoice
                </button>
              )}
            </form></Allow>
          </div>

          {/* Project Invoices Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h4 className="text-sm font-bold text-slate-900">Project Invoices &amp; Progress Claims ({data?.invoices.length ?? 0})</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Invoice / Kind</th>
                    <th className="text-left px-3 py-2 font-semibold">Project / Contractor</th>
                    <th className="text-right px-3 py-2 font-semibold">Retention</th>
                    <th className="text-right px-3 py-2 font-semibold">Total</th>
                    <th className="text-right px-3 py-2 font-semibold">Balance</th>
                    <th className="text-right px-3 py-2 font-semibold">Status / Settle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.invoices || []).map((inv) => (
                    <tr key={inv.id}>
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {inv.invoice_no} · {inv.billing_kind}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {inv.project_name || 'Hardware Supply'} {inv.contractor_name ? `(${inv.contractor_name})` : ''}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                        {fmtKes(inv.retention_minor)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">
                        {fmtKes(inv.total_minor)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-amber-800 font-semibold">
                        {fmtKes(inv.balance_minor)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {inv.status === 'PAID' ? (
                          <span className="font-semibold text-[#0F5132]">PAID</span>
                        ) : (
                          !isReadOnlyRole && (
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handlePayInvoice(inv.id)}
                              className="px-2.5 py-1 rounded bg-[#0F5132] text-white font-semibold"
                            >
                              Mark Paid
                            </button></Allow>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Effective-Dated Policy & Tax Rules Verification Panel */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#0F5132]" />
                <h4 className="text-sm font-bold text-slate-900">Effective-Dated Hardware Tax &amp; Policy Rules</h4>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-600">VAT Rate %:</span>
                <input
                  type="number"
                  step="0.5"
                  value={taxRatePctInput}
                  onChange={(e) => setTaxRatePctInput(e.target.value)}
                  className="w-16 rounded border border-slate-200 px-2 py-1 tabular-nums"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {(data?.tax_rules || []).map((tr) => (
                <div
                  key={tr.id}
                  className="rounded-md border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 overflow-hidden"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-900 break-words">
                      {tr.tax_code} · {fmtBps(tr.rate_bps)}
                    </p>
                    <p className="text-[11px] text-slate-500 break-words">
                      Eff {tr.effective_from} · {tr.verification_status}
                    </p>
                  </div>
                  {!isReadOnlyRole && (
                    <Allow need="branches.manage"><button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleVerifyTaxRule(tr.tax_code, tr.label)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold shrink-0 self-start sm:self-center whitespace-nowrap"
                    >
                      Apply &amp; Verify
                    </button></Allow>
                  )}
                </div>
              ))}
              {(data?.policy_rules || []).slice(0, 6).map((pr) => (
                <div
                  key={pr.id}
                  className="rounded-md border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 overflow-hidden"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-900 break-all">
                      {pr.rule_key} = {pr.value_int} {pr.unit}
                    </p>
                    <p className="text-[11px] text-slate-500 break-words">
                      Eff {pr.effective_from} · {pr.verification_status}
                    </p>
                  </div>
                  {!isReadOnlyRole && pr.verification_status !== 'VERIFIED' && (
                    <Allow need="branches.manage"><button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleVerifyPolicyRule(pr.rule_key, pr.value_int, pr.unit)}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold inline-flex items-center gap-1 shrink-0 self-start sm:self-center whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3 h-3 text-[#0F5132] shrink-0" />
                      Verify
                    </button></Allow>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
