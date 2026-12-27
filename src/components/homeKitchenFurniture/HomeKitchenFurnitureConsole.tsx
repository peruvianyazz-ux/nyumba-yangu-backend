import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BedDouble,
  CheckCircle2,
  Hammer,
  Layers,
  Package,
  Plus,
  RefreshCw,
  Ruler,
  Scissors,
  ShieldCheck,
  Sparkles,
  Truck,
  Utensils,
} from 'lucide-react';
import {
  homeKitchenFurnitureApi,
  type HomeKitchenFurnitureBootstrapResponse,
} from '../../lib/homeKitchenFurnitureApi.ts';
import {
  FURNITURE_STAGE_SEQUENCE,
  computeCurtainFabricRequirement,
  evaluateFabricRollCut,
  kesToMinorInt,
  minorIntToKes,
  resolveEffectiveHlkfPolicy,
} from '../../shared/homeKitchenFurniture/engine.ts';
import type {
  FabricRollSellMode,
  FurnitureCustomOrderRecord,
  FurnitureStage,
  HlkfPaymentMethod,
  HlkfPolicyRuleRecord,
  KitchenBreakageReason,
  KitchenBreakageResolution,
  LinenCustomOrderCategory,
  LinenCustomOrderStatus,
} from '../../shared/homeKitchenFurniture/types.ts';
import type { VendorSku } from '../../shared/types.ts';

export type HlkfSubTab =
  | 'rolls_offcuts'
  | 'bedding_orders'
  | 'kitchen_sets'
  | 'kitchen_breakage'
  | 'furniture_workshop'
  | 'furniture_delivery_warranty'
  | 'reports_policies';

interface HomeKitchenFurnitureConsoleProps {
  sessionToken: string;
  businessUid: string;
  verticalName?: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  initialSubTab?: HlkfSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

function fmtKes(minor: number): string {
  const v = minorIntToKes(minor);
  return `KES ${v.toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function defaultTabForVertical(verticalName?: string): HlkfSubTab {
  if (verticalName === 'Kitchen') return 'kitchen_sets';
  if (verticalName === 'Furniture') return 'furniture_workshop';
  return 'rolls_offcuts';
}

const BED_SIZE_OPTIONS = [
  { label: '3x6 Single', dims: '90 x 190 cm' },
  { label: '4x6 Double', dims: '120 x 190 cm' },
  { label: '5x6 Queen', dims: '150 x 190 cm' },
  { label: '6x6 King', dims: '180 x 190 cm' },
  { label: '6x7 Super King', dims: '180 x 210 cm' },
  { label: '7x7 Imperial', dims: '210 x 210 cm' },
];

const FURNITURE_STAGE_LABELS: Record<FurnitureStage, string> = {
  DESIGN_QUOTE: '1. Design & Quote',
  DEPOSIT_PAID: '2. Deposit Paid',
  TIMBER_CUTTING: '3. Timber Cutting',
  JOINERY_FRAME: '4. Joinery & Frame',
  SANDING_FINISHING: '5. Sanding & Finish',
  UPHOLSTERY: '6. Upholstery',
  QC_INSPECTION: '7. QC Sign-Off',
  DELIVERY_SCHEDULED: '8. Delivery Scheduled',
  INSTALLED_COMPLETED: '9. Installed & Warranty',
  CANCELLED: 'Cancelled',
};

export const HomeKitchenFurnitureConsole: React.FC<HomeKitchenFurnitureConsoleProps> = ({
  sessionToken,
  verticalName,
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<HlkfSubTab>(
    () => initialSubTab || defaultTabForVertical(verticalName)
  );
  const [showAllVerticalTabs, setShowAllVerticalTabs] = useState(
    () => verticalName !== 'Home Accessories' && verticalName !== 'Kitchen' && verticalName !== 'Furniture'
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<HomeKitchenFurnitureBootstrapResponse | null>(null);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    } else if (verticalName === 'Kitchen' || verticalName === 'Furniture' || verticalName === 'Home Accessories') {
      setSubTab(defaultTabForVertical(verticalName));
    }
  }, [initialSubTab, requestedNonce, verticalName]);

  const loadBootstrap = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await homeKitchenFurnitureApi.bootstrap(sessionToken);
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load vertical workspace.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const policies = data?.policies || [];

  const effMinOffcutCm = useMemo(() => {
    const r = resolveEffectiveHlkfPolicy(policies, {
      branch_id: 'main',
      rule_key: 'OFFCUT_MIN_REUSABLE_CM',
      as_of_date: todayIso,
    });
    return r ? r.value_int : 50;
  }, [policies, todayIso]);

  const effHemCm = useMemo(() => {
    const r = resolveEffectiveHlkfPolicy(policies, {
      branch_id: 'main',
      rule_key: 'CURTAIN_HEM_ALLOWANCE_CM',
      as_of_date: todayIso,
    });
    return r ? r.value_int : 25;
  }, [policies, todayIso]);

  const effWarrantyMonths = useMemo(() => {
    const r = resolveEffectiveHlkfPolicy(policies, {
      branch_id: 'main',
      rule_key: 'FURNITURE_WARRANTY_DEFAULT_MONTHS',
      as_of_date: todayIso,
    });
    return r ? r.value_int : 12;
  }, [policies, todayIso]);

  // =========================================================================
  // HOME & LINEN STATE
  // =========================================================================
  const [rollName, setRollName] = useState('');
  const [rollFabricType, setRollFabricType] = useState('Blackout Velvet');
  const [rollColour, setRollColour] = useState('Warm Champagne');
  const [rollSellMode, setRollSellMode] = useState<FabricRollSellMode>('BOTH');
  const [rollWidthCm, setRollWidthCm] = useState('280');
  const [rollLengthMetres, setRollLengthMetres] = useState('30');
  const [rollCostPerMetreKes, setRollCostPerMetreKes] = useState('450');
  const [rollSellPerMetreKes, setRollSellPerMetreKes] = useState('950');
  const [rollSellPerRollKes, setRollSellPerRollKes] = useState('25000');
  const [rollBin, setRollBin] = useState('RACK-A1');

  const [cutRollId, setCutRollId] = useState('');
  const [cutLengthCm, setCutLengthCm] = useState('320');
  const [cutScrapCm, setCutScrapCm] = useState('15');
  const [cutCreateOffcut, setCutCreateOffcut] = useState(true);
  const [cutOffcutCm, setCutOffcutCm] = useState('0');
  const [cutOrderId, setCutOrderId] = useState('');
  const [cutCounterSale, setCutCounterSale] = useState(true);
  const [cutPayMethod, setCutPayMethod] = useState<HlkfPaymentMethod>('mpesa');
  const [cutCustomerName, setCutCustomerName] = useState('');

  useEffect(() => {
    if (!cutRollId && data?.rolls && data.rolls.length > 0) {
      const active = data.rolls.find((r) => r.remaining_length_cm > 0) || data.rolls[0];
      if (active) setCutRollId(active.id);
    }
  }, [cutRollId, data?.rolls]);

  const selectedCutRoll = useMemo(
    () => (data?.rolls || []).find((r) => r.id === cutRollId) || null,
    [cutRollId, data?.rolls]
  );

  const liveCutPreview = useMemo(() => {
    if (!selectedCutRoll) return null;
    try {
      return evaluateFabricRollCut({
        roll: selectedCutRoll,
        cut_length_cm: Number(cutLengthCm || 0),
        scrap_cm: Number(cutScrapCm || 0),
        create_offcut_roll: cutCreateOffcut,
        offcut_length_cm: Number(cutOffcutCm || 0),
        min_reusable_offcut_cm: effMinOffcutCm,
      });
    } catch {
      return null;
    }
  }, [cutCreateOffcut, cutLengthCm, cutOffcutCm, cutScrapCm, effMinOffcutCm, selectedCutRoll]);

  // Bedding Set form state
  const [bedName, setBedName] = useState('');
  const [bedSize, setBedSize] = useState('6x6 King');
  const [bedMaterial, setBedMaterial] = useState('Egyptian Cotton');
  const [bedThreadCount, setBedThreadCount] = useState('300');
  const [bedGsm, setBedGsm] = useState('180');
  const [bedPiecesCount, setBedPiecesCount] = useState('6');
  const [bedBreakdown, setBedBreakdown] = useState('1 Duvet Cover, 1 Fitted Sheet, 1 Flat Sheet, 4 Pillowcases');
  const [bedQty, setBedQty] = useState('10');
  const [bedCostKes, setBedCostKes] = useState('3200');
  const [bedSellKes, setBedSellKes] = useState('5800');

  // Custom Curtain / Linen Order form state
  const [lcoCategory, setLcoCategory] = useState<LinenCustomOrderCategory>('CURTAINS');
  const [lcoCustomer, setLcoCustomer] = useState('');
  const [lcoPhone, setLcoPhone] = useState('');
  const [lcoRollId, setLcoRollId] = useState('');
  const [lcoWidthCm, setLcoWidthCm] = useState('300');
  const [lcoDropCm, setLcoDropCm] = useState('250');
  const [lcoFullnessRatio, setLcoFullnessRatio] = useState('2.0');
  const [lcoPleat, setLcoPleat] = useState('Eyelet Rings');
  const [lcoPanels, setLcoPanels] = useState('2');
  const [lcoQuotedKes, setLcoQuotedKes] = useState('14500');
  const [lcoDepositKes, setLcoDepositKes] = useState('6000');
  const [lcoLabourKes, setLcoLabourKes] = useState('1800');
  const [lcoPayMethod, setLcoPayMethod] = useState<HlkfPaymentMethod>('mpesa');
  const [lcoDueDate, setLcoDueDate] = useState('');

  const liveCurtainCalc = useMemo(() => {
    const r = (data?.rolls || []).find((x) => x.id === lcoRollId);
    return computeCurtainFabricRequirement({
      window_width_cm: Number(lcoWidthCm || 200),
      window_drop_cm: Number(lcoDropCm || 240),
      fullness_ratio_bps: Math.round(Number(lcoFullnessRatio || 2) * 10_000),
      hem_allowance_cm: effHemCm,
      panels_count: Number(lcoPanels || 2),
      fabric_width_cm: r?.width_cm || 280,
    });
  }, [data?.rolls, effHemCm, lcoDropCm, lcoFullnessRatio, lcoPanels, lcoRollId, lcoWidthCm]);

  // =========================================================================
  // KITCHEN STATE
  // =========================================================================
  const [ksetName, setKsetName] = useState('');
  const [ksetCategory, setKsetCategory] = useState('Cookware Set');
  const [ksetMaterial, setKsetMaterial] = useState('Die-Cast Granite Non-Stick');
  const [ksetHeat, setKsetHeat] = useState('Gas & Induction Safe');
  const [ksetPriceKes, setKsetPriceKes] = useState('12500');
  const [ksetAssembledQty, setKsetAssembledQty] = useState('4');
  const [ksetComps, setKsetComps] = useState<
    Array<{
      component_sku_id: string;
      component_name: string;
      qty_per_set: string;
      unit_cost_kes: string;
      loose_sell_kes: string;
      is_breakable: boolean;
    }>
  >([
    { component_sku_id: '', component_name: '24cm Granite Casserole Pot + Glass Lid', qty_per_set: '1', unit_cost_kes: '2800', loose_sell_kes: '4500', is_breakable: true },
    { component_sku_id: '', component_name: '28cm Granite Sufuria + Lid', qty_per_set: '1', unit_cost_kes: '3400', loose_sell_kes: '5500', is_breakable: true },
    { component_sku_id: '', component_name: '26cm Non-Stick Frying Pan', qty_per_set: '1', unit_cost_kes: '2100', loose_sell_kes: '3800', is_breakable: false },
  ]);

  const liveKitchenSetCalc = useMemo(() => {
    let compCostKes = 0;
    let looseRetailKes = 0;
    for (const c of ksetComps) {
      const q = Math.max(0.01, Number(c.qty_per_set || 1));
      compCostKes += q * Number(c.unit_cost_kes || 0);
      looseRetailKes += q * Number(c.loose_sell_kes || 0);
    }
    const sell = Number(ksetPriceKes || 0);
    const marginKes = sell - compCostKes;
    const marginPct = sell > 0 ? Math.round((marginKes / sell) * 1000) / 10 : 0;
    return { compCostKes, looseRetailKes, marginKes, marginPct, bundleSavingsKes: Math.max(0, looseRetailKes - sell) };
  }, [ksetComps, ksetPriceKes]);

  // Kitchen Breakage state
  const [brkSetId, setBrkSetId] = useState('');
  const [brkSkuId, setBrkSkuId] = useState('');
  const [brkItemName, setBrkItemName] = useState('');
  const [brkQty, setBrkQty] = useState('1');
  const [brkReason, setBrkReason] = useState<KitchenBreakageReason>('SHOWROOM_HANDLING');
  const [brkResolution, setBrkResolution] = useState<KitchenBreakageResolution>('WRITE_OFF');
  const [brkReplacementSkuId, setBrkReplacementSkuId] = useState('');
  const [brkUnitCostKes, setBrkUnitCostKes] = useState('850');
  const [brkNotes, setBrkNotes] = useState('');

  // =========================================================================
  // FURNITURE CUSTOM MANUFACTURING STATE
  // =========================================================================
  const [furnCustomer, setFurnCustomer] = useState('');
  const [furnPhone, setFurnPhone] = useState('');
  const [furnPiece, setFurnPiece] = useState('');
  const [furnCategory, setFurnCategory] = useState('Sofa / Lounge');
  const [furnDims, setFurnDims] = useState('240cm x 160cm L-Shape');
  const [furnMaterial, setFurnMaterial] = useState('Mvule Hardwood');
  const [furnFinish, setFurnFinish] = useState('Natural Matte Lacquer');
  const [furnUpholstery, setFurnUpholstery] = useState('Stain-Guard Velvet');
  const [furnColour, setFurnColour] = useState('Emerald Green');
  const [furnQuotedKes, setFurnQuotedKes] = useState('85000');
  const [furnInstallFeeKes, setFurnInstallFeeKes] = useState('3500');
  const [furnDepositKes, setFurnDepositKes] = useState('35000');
  const [furnStdMatKes, setFurnStdMatKes] = useState('34000');
  const [furnStdLabKes, setFurnStdLabKes] = useState('14000');
  const [furnStdOhKes, setFurnStdOhKes] = useState('2500');
  const [furnWarrantyMonths, setFurnWarrantyMonths] = useState('12');
  const [furnAddress, setFurnAddress] = useState('');
  const [furnDueDate, setFurnDueDate] = useState('');

  useEffect(() => {
    setFurnWarrantyMonths(String(effWarrantyMonths));
  }, [effWarrantyMonths]);

  // Selected Furniture order for stage progression / delivery / completion
  const [selectedFurnId, setSelectedFurnId] = useState('');
  const [stageTarget, setStageTarget] = useState<FurnitureStage>('TIMBER_CUTTING');
  const [stageStaff, setStageStaff] = useState('Master Joiner');
  const [stageHours, setStageHours] = useState('4');
  const [stageRateKes, setStageRateKes] = useState('650');
  const [stageMatCostKes, setStageMatCostKes] = useState('0');
  const [stageOhKes, setStageOhKes] = useState('500');
  const [stageNotes, setStageNotes] = useState('');

  const [delivDate, setDelivDate] = useState(todayIso);
  const [delivSlot, setDelivSlot] = useState('09:00 - 12:00');
  const [delivAddress, setDelivAddress] = useState('');
  const [delivCrew, setDelivCrew] = useState('Nairobi Install Team A');
  const [delivCrewPhone, setDelivCrewPhone] = useState('');
  const [delivVehicle, setDelivVehicle] = useState('');
  const [podSignedBy, setPodSignedBy] = useState('');

  useEffect(() => {
    if (!selectedFurnId && data?.furniture_orders && data.furniture_orders.length > 0) {
      setSelectedFurnId(data.furniture_orders[0].id);
    }
  }, [data?.furniture_orders, selectedFurnId]);

  const selectedFurnOrder: FurnitureCustomOrderRecord | null = useMemo(
    () => (data?.furniture_orders || []).find((o) => o.id === selectedFurnId) || null,
    [data?.furniture_orders, selectedFurnId]
  );

  // =========================================================================
  // HANDLERS
  // =========================================================================
  const refreshAll = async () => {
    await loadBootstrap();
    onRefreshErp?.();
  };

  const handleCreateRoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rollName.trim()) return onNotify('Enter roll/fabric item name.', 'err');
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.createRoll(sessionToken, {
        item_name: rollName.trim(),
        fabric_type: rollFabricType.trim(),
        colour_pattern: rollColour.trim(),
        sell_mode: rollSellMode,
        width_cm: Number(rollWidthCm || 150),
        initial_length_cm: Math.round(Number(rollLengthMetres || 10) * 100),
        cost_per_metre_minor: kesToMinorInt(Number(rollCostPerMetreKes || 0)),
        sell_price_per_metre_minor: kesToMinorInt(Number(rollSellPerMetreKes || 0)),
        sell_price_per_roll_minor: kesToMinorInt(Number(rollSellPerRollKes || 0)),
        bin_location: rollBin.trim(),
      });
      setRollName('');
      setCutRollId(res.roll.id);
      onNotify(`Registered fabric roll ${res.roll.roll_code} (${(res.roll.initial_length_cm / 100).toFixed(1)}m).`, 'ok');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save roll.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCutRoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cutRollId) return onNotify('Select a fabric roll to cut from.', 'err');
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.cutRoll(sessionToken, cutRollId, {
        cut_length_cm: Number(cutLengthCm || 0),
        scrap_cm: Number(cutScrapCm || 0),
        create_offcut_roll: cutCreateOffcut,
        offcut_length_cm: Number(cutOffcutCm || 0),
        custom_order_id: cutOrderId || undefined,
        customer_name: cutCustomerName.trim() || undefined,
        record_counter_sale: cutCounterSale,
        payment_method: cutPayMethod,
      });
      const yieldPct = (res.cut_log.yield_bps / 100).toFixed(1);
      onNotify(
        `Cut ${res.cut_log.cut_length_cm}cm (${yieldPct}% yield)${res.offcut_roll ? ` · Offcut ${res.offcut_roll.roll_code} tagged` : ''}.`,
        'ok'
      );
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to cut roll.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBeddingSet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bedName.trim()) return onNotify('Enter bedding set name.', 'err');
    setSaving(true);
    try {
      const dims = BED_SIZE_OPTIONS.find((b) => b.label === bedSize)?.dims || '';
      const res = await homeKitchenFurnitureApi.saveBeddingSet(sessionToken, {
        name: bedName.trim(),
        bed_size: bedSize,
        dimensions_label: dims,
        material: bedMaterial,
        thread_count: Number(bedThreadCount || 0),
        gsm: Number(bedGsm || 0),
        pieces_count: Number(bedPiecesCount || 4),
        pieces_breakdown: bedBreakdown.trim(),
        stock_qty: Number(bedQty || 0),
        cost_minor: kesToMinorInt(Number(bedCostKes || 0)),
        sell_price_minor: kesToMinorInt(Number(bedSellKes || 0)),
      });
      setBedName('');
      onNotify(`Saved bedding size set ${res.bedding_set.set_code} (${res.bedding_set.bed_size}).`, 'ok');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save bedding set.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateLinenOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lcoCustomer.trim()) return onNotify('Enter customer name.', 'err');
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.createCustomOrder(sessionToken, {
        order_category: lcoCategory,
        customer_name: lcoCustomer.trim(),
        customer_phone: lcoPhone.trim() || undefined,
        roll_id: lcoRollId || undefined,
        width_cm: Number(lcoWidthCm || 0),
        drop_cm: Number(lcoDropCm || 0),
        fullness_ratio_bps: Math.round(Number(lcoFullnessRatio || 2) * 10_000),
        pleat_style: lcoPleat,
        hem_allowance_cm: effHemCm,
        panels_count: Number(lcoPanels || 2),
        quoted_total_minor: kesToMinorInt(Number(lcoQuotedKes || 0)),
        deposit_paid_minor: kesToMinorInt(Number(lcoDepositKes || 0)),
        actual_labour_cost_minor: kesToMinorInt(Number(lcoLabourKes || 0)),
        payment_method: lcoPayMethod,
        due_date: lcoDueDate || undefined,
      });
      setLcoCustomer('');
      setLcoPhone('');
      onNotify(`Created custom linen order ${res.order.order_no}.`, 'ok');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create custom order.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceLinenOrder = async (orderId: string, nextStatus: LinenCustomOrderStatus) => {
    setSaving(true);
    try {
      await homeKitchenFurnitureApi.updateCustomOrderStatus(sessionToken, orderId, {
        status: nextStatus,
        final_payment_method: 'mpesa',
      });
      onNotify(`Updated custom linen order to ${nextStatus}.`, 'ok');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update custom order.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateKitchenSet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ksetName.trim()) return onNotify('Enter kitchen set name.', 'err');
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.createKitchenSet(sessionToken, {
        name: ksetName.trim(),
        category_tag: ksetCategory,
        material: ksetMaterial,
        heat_compatibility: ksetHeat,
        set_sell_price_minor: kesToMinorInt(Number(ksetPriceKes || 0)),
        assembled_stock_qty: Number(ksetAssembledQty || 0),
        components: ksetComps.map((c) => ({
          component_sku_id: c.component_sku_id || undefined,
          component_name: c.component_name.trim() || 'Component',
          qty_per_set: Math.max(0.1, Number(c.qty_per_set || 1)),
          unit_cost_minor: kesToMinorInt(Number(c.unit_cost_kes || 0)),
          loose_sell_price_minor: kesToMinorInt(Number(c.loose_sell_kes || 0)),
          is_breakable: c.is_breakable,
        })),
      });
      setKsetName('');
      onNotify(`Created kitchen set ${res.kitchen_set.set_code} with component cost rollup.`, 'ok');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create kitchen set.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAssembleKitchenSet = async (setId: string, action: 'ASSEMBLE' | 'DISASSEMBLE') => {
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.assembleKitchenSet(sessionToken, setId, {
        action,
        qty: 1,
      });
      onNotify(
        `${action === 'ASSEMBLE' ? 'Assembled' : 'Unpacked'} 1 set (assembled stock: ${res.assembled_stock_qty}).`,
        'ok'
      );
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to adjust kitchen set stock.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleLogBreakage = async (e: React.FormEvent) => {
    e.preventDefault();
    const skuMatch = (data?.skus || []).find((s) => s.id === brkSkuId);
    const itemName = brkItemName.trim() || skuMatch?.name || '';
    if (!itemName) return onNotify('Select a SKU or enter broken item name.', 'err');
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.recordKitchenBreakage(sessionToken, {
        set_id: brkSetId || undefined,
        component_sku_id: brkSkuId || `adhoc_${Date.now()}`,
        item_name: itemName,
        qty_broken: Math.max(1, Number(brkQty || 1)),
        reason: brkReason,
        resolution_action: brkResolution,
        replacement_sku_id: brkResolution === 'STOCK_REPLACEMENT' && brkReplacementSkuId ? brkReplacementSkuId : undefined,
        replacement_qty: brkResolution === 'STOCK_REPLACEMENT' ? Math.max(1, Number(brkQty || 1)) : 0,
        unit_cost_minor: kesToMinorInt(Number(brkUnitCostKes || 0)),
        notes: brkNotes.trim() || undefined,
      });
      setBrkItemName('');
      setBrkNotes('');
      onNotify(`Logged breakage ${res.breakage_log.log_no} (${res.breakage_log.resolution_action}).`, 'ok');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to log breakage.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFurnitureOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!furnCustomer.trim() || !furnPiece.trim()) {
      return onNotify('Customer name and furniture piece name are required.', 'err');
    }
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.createFurnitureOrder(sessionToken, {
        customer_name: furnCustomer.trim(),
        customer_phone: furnPhone.trim() || undefined,
        piece_name: furnPiece.trim(),
        piece_category: furnCategory,
        dimensions_label: furnDims.trim(),
        primary_material: furnMaterial,
        finish_option: furnFinish,
        upholstery_option: furnUpholstery.trim() || undefined,
        upholstery_colour: furnColour.trim() || undefined,
        quoted_price_minor: kesToMinorInt(Number(furnQuotedKes || 0)),
        installation_fee_minor: kesToMinorInt(Number(furnInstallFeeKes || 0)),
        deposit_paid_minor: kesToMinorInt(Number(furnDepositKes || 0)),
        std_material_minor: kesToMinorInt(Number(furnStdMatKes || 0)),
        std_labour_minor: kesToMinorInt(Number(furnStdLabKes || 0)),
        std_overhead_minor: kesToMinorInt(Number(furnStdOhKes || 0)),
        warranty_months: Number(furnWarrantyMonths || effWarrantyMonths),
        delivery_address: furnAddress.trim() || undefined,
        due_date: furnDueDate || undefined,
      });
      setFurnCustomer('');
      setFurnPiece('');
      setSelectedFurnId(res.furniture_order.id);
      onNotify(
        `Created furniture workshop order ${res.furniture_order.order_no} with BOM & Job Costing project.`,
        'ok'
      );
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create furniture order.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceFurnitureStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFurnOrder) return onNotify('Select a furniture order first.', 'err');
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.advanceFurnitureStage(sessionToken, selectedFurnOrder.id, {
        to_stage: stageTarget,
        assigned_staff: stageStaff.trim() || 'Workshop Joiner',
        hours_milli: Math.round(Number(stageHours || 0) * 1000),
        hourly_rate_minor: kesToMinorInt(Number(stageRateKes || 0)),
        material_cost_minor: kesToMinorInt(Number(stageMatCostKes || 0)),
        overhead_cost_minor: kesToMinorInt(Number(stageOhKes || 0)),
        notes: stageNotes.trim() || undefined,
      });
      setStageMatCostKes('0');
      setStageNotes('');
      onNotify(
        `Moved ${selectedFurnOrder.order_no} → ${FURNITURE_STAGE_LABELS[res.stage]} (WIP +${fmtKes(res.wip_added_minor)}).`,
        'ok'
      );
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to log workshop stage.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleScheduleDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFurnOrder) return onNotify('Select a furniture order.', 'err');
    setSaving(true);
    try {
      await homeKitchenFurnitureApi.scheduleFurnitureDelivery(sessionToken, selectedFurnOrder.id, {
        scheduled_delivery_date: delivDate || todayIso,
        delivery_time_slot: delivSlot,
        delivery_address: delivAddress.trim() || selectedFurnOrder.delivery_address || 'Customer Site',
        installer_crew_name: delivCrew.trim() || 'Install Crew',
        installer_phone: delivCrewPhone.trim() || undefined,
        vehicle_reg: delivVehicle.trim() || undefined,
        installation_required: true,
      });
      onNotify(`Scheduled delivery & installation for ${selectedFurnOrder.order_no}.`, 'ok');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to schedule delivery.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCompleteFurniture = async (orderId: string) => {
    setSaving(true);
    try {
      const res = await homeKitchenFurnitureApi.completeFurnitureOrder(sessionToken, orderId, {
        installed_date: todayIso,
        pod_signed_by: podSignedBy.trim() || undefined,
        final_payment_method: 'mpesa',
      });
      onNotify(
        `Completed & installed! Variance: ${fmtKes(res.total_variance_minor)} · Warranty active until ${res.warranty_end_date}.`,
        'ok'
      );
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to complete furniture order.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyPolicy = async (rule: HlkfPolicyRuleRecord, newValueInt?: number) => {
    setSaving(true);
    try {
      await homeKitchenFurnitureApi.savePolicy(sessionToken, {
        id: rule.id,
        branch_id: rule.branch_id,
        rule_key: rule.rule_key,
        value_int: newValueInt !== undefined ? newValueInt : rule.value_int,
        unit: rule.unit,
        effective_from: rule.effective_from,
        verification_status: 'VERIFIED',
        notes: rule.notes || undefined,
      });
      onNotify(`Verified policy ${rule.rule_key}.`, 'ok');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to verify policy.', 'err');
    } finally {
      setSaving(false);
    }
  };

  // =========================================================================
  // VISIBLE TABS BASED ON VERTICAL
  // =========================================================================
  const allTabs: Array<{
    id: HlkfSubTab;
    label: string;
    vertical: 'Home Accessories' | 'Kitchen' | 'Furniture' | 'ALL';
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'rolls_offcuts', label: 'Rolls, Metres & Offcut Yield', vertical: 'Home Accessories', icon: Scissors },
    { id: 'bedding_orders', label: 'Bedding Sets & Custom Curtains', vertical: 'Home Accessories', icon: BedDouble },
    { id: 'kitchen_sets', label: 'Kitchen Sets & Component Costing', vertical: 'Kitchen', icon: Utensils },
    { id: 'kitchen_breakage', label: 'Breakage & Replacement Claims', vertical: 'Kitchen', icon: AlertTriangle },
    { id: 'furniture_workshop', label: 'Custom BOM, Finishes & WIP Stages', vertical: 'Furniture', icon: Hammer },
    { id: 'furniture_delivery_warranty', label: 'Delivery, Install & Warranties', vertical: 'Furniture', icon: Truck },
    { id: 'reports_policies', label: 'Profitability, Variances & Policies', vertical: 'ALL', icon: BarChart3 },
  ];

  const visibleTabs = showAllVerticalTabs
    ? allTabs
    : allTabs.filter((t) => t.vertical === 'ALL' || t.vertical === verticalName);

  const report = data?.report;

  const studioBadge =
    verticalName === 'Kitchen'
      ? { title: 'Kitchen Sets, Components & Breakage ERP', tag: 'Kitchen & Crockery', accent: 'bg-amber-50 text-amber-800 border-amber-200' }
      : verticalName === 'Furniture'
        ? { title: 'Furniture Custom Manufacturing, BOM, WIP & Warranty ERP', tag: 'Furniture Studio', accent: 'bg-teal-50 text-teal-800 border-teal-200' }
        : { title: 'Home & Linen: Curtain Rolls, Offcuts, Bedding Sets & Custom Orders', tag: 'Home & Linen', accent: 'bg-rose-50 text-rose-800 border-rose-200' };

  return (
    <div className="space-y-4">
      {/* Studio Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2.5 py-0.5 rounded border text-[11px] font-bold ${studioBadge.accent}`}>
                {studioBadge.tag}
              </span>
              <h2 className="text-base font-bold text-slate-900">{studioBadge.title}</h2>
            </div>
            <p className="text-xs text-slate-600">
              All ledger postings use integer minor units and balanced double-entry journals via Maze ERP Accounting.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAllVerticalTabs((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700"
            >
              {showAllVerticalTabs ? 'Focus Active Vertical' : 'Show All 3 Studios'}
            </button>
            <button
              type="button"
              onClick={() => void loadBootstrap()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Sync Studio</span>
            </button>
          </div>
        </div>

        {/* Sub-Tab Bar */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          {visibleTabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={
                  active
                    ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-bold shadow-xs'
                    : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700'
                }
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* =================================================================== */}
      {/* TAB 1: HOME & LINEN - FABRIC ROLLS, METRE CUTS & OFFCUT YIELD */}
      {/* =================================================================== */}
      {subTab === 'rolls_offcuts' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <KpiCard label="Active Rolls" value={String(report?.linen_yield_summary.active_rolls_count || 0)} />
            <KpiCard label="Usable Offcuts" value={String(report?.linen_yield_summary.usable_offcuts_count || 0)} tone="amber" />
            <KpiCard
              label="Total Stock Length"
              value={`${((report?.linen_yield_summary.total_remaining_cm || 0) / 100).toFixed(1)} m`}
            />
            <KpiCard
              label="Average Cut Yield"
              value={`${((report?.linen_yield_summary.avg_yield_bps ?? 10000) / 100).toFixed(1)}%`}
              tone="emerald"
            />
            <KpiCard
              label="Scrap Write-Off (5105)"
              value={fmtKes(report?.linen_yield_summary.total_scrap_loss_minor || 0)}
              tone="rose"
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Register Fabric Roll */}
            <Allow need="inventory.adjust"><form onSubmit={handleCreateRoll} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-rose-600" />
                  Register Curtain / Fabric Roll
                </h3>
                <span className="text-[11px] font-semibold text-slate-500">Roll or Metre Pricing</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <Field label="Fabric / Curtain Name *">
                  <input
                    type="text"
                    required
                    value={rollName}
                    onChange={(e) => setRollName(e.target.value)}
                    placeholder="e.g. Turkish Blackout Velvet 280cm"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <Field label="Fabric Type">
                  <input
                    type="text"
                    value={rollFabricType}
                    onChange={(e) => setRollFabricType(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <Field label="Colour / Pattern">
                  <input
                    type="text"
                    value={rollColour}
                    onChange={(e) => setRollColour(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <Field label="Sell Mode">
                  <MazeSelect
                    value={rollSellMode}
                    onChange={(e) => setRollSellMode(e.target.value as FabricRollSellMode)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="BOTH">Roll &amp; Metre</option>
                    <option value="METRE">By Metre Only</option>
                    <option value="ROLL">Full Roll Only</option>
                  </MazeSelect>
                </Field>
                <Field label="Roll Width (cm)">
                  <input
                    type="number"
                    min="40"
                    value={rollWidthCm}
                    onChange={(e) => setRollWidthCm(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <Field label="Initial Length (metres)">
                  <input
                    type="number"
                    step="0.1"
                    min="0.5"
                    value={rollLengthMetres}
                    onChange={(e) => setRollLengthMetres(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <Field label="Cost / Metre (KES)">
                  <input
                    type="number"
                    min="0"
                    value={rollCostPerMetreKes}
                    onChange={(e) => setRollCostPerMetreKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <Field label="Sell / Metre (KES)">
                  <input
                    type="number"
                    min="0"
                    value={rollSellPerMetreKes}
                    onChange={(e) => setRollSellPerMetreKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <Field label="Full Roll Price (KES)">
                  <input
                    type="number"
                    min="0"
                    value={rollSellPerRollKes}
                    onChange={(e) => setRollSellPerRollKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <Field label="Shelf / Rack Bin">
                  <input
                    type="text"
                    value={rollBin}
                    onChange={(e) => setRollBin(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-bold"
              >
                {saving ? 'Saving...' : 'Save Fabric Roll'}
              </button>
            </form></Allow>

            {/* Cut & Offcut Yield Desk */}
            <Allow need="inventory.adjust"><form onSubmit={handleCutRoll} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Scissors className="w-4 h-4 text-[#0F5132]" />
                  Cut Roll &amp; Offcut Yield Desk
                </h3>
                <span className="text-[11px] font-semibold text-slate-500">
                  Min reusable offcut: {effMinOffcutCm} cm
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <Field label="Source Roll / Offcut *" span2>
                  <MazeSelect
                    value={cutRollId}
                    onChange={(e) => setCutRollId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">-- Select roll --</option>
                    {(data?.rolls || []).map((r) => (
                      <option key={r.id} value={r.id}>
                        [{r.status}] {r.roll_code} · {r.item_name} ({(r.remaining_length_cm / 100).toFixed(2)}m left)
                      </option>
                    ))}
                  </MazeSelect>
                </Field>
                <Field label="Cut Length (cm)">
                  <input
                    type="number"
                    min="1"
                    value={cutLengthCm}
                    onChange={(e) => setCutLengthCm(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <Field label="Trimming Scrap (cm)">
                  <input
                    type="number"
                    min="0"
                    value={cutScrapCm}
                    onChange={(e) => setCutScrapCm(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <Field label="Link Custom Order (optional)">
                  <MazeSelect
                    value={cutOrderId}
                    onChange={(e) => setCutOrderId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">Counter / Walk-in Cut</option>
                    {(data?.linen_orders || []).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.order_no} · {o.customer_name}
                      </option>
                    ))}
                  </MazeSelect>
                </Field>
                <Field label="Customer Name">
                  <input
                    type="text"
                    value={cutCustomerName}
                    onChange={(e) => setCutCustomerName(e.target.value)}
                    placeholder="Optional walk-in name"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs pt-1">
                <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={cutCreateOffcut}
                    onChange={(e) => setCutCreateOffcut(e.target.checked)}
                  />
                  <span>Spin off explicit offcut piece (cm):</span>
                </label>
                {cutCreateOffcut && (
                  <input
                    type="number"
                    min="0"
                    value={cutOffcutCm}
                    onChange={(e) => setCutOffcutCm(e.target.value)}
                    className="w-24 px-2 py-1 rounded border border-slate-300 font-mono text-xs"
                    placeholder="0 = keep on roll"
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={cutCounterSale}
                    onChange={(e) => setCutCounterSale(e.target.checked)}
                  />
                  <span>Post immediate counter sale GL (4010 / 5010)</span>
                </label>
                {cutCounterSale && (
                  <MazeSelect
                    value={cutPayMethod}
                    onChange={(e) => setCutPayMethod(e.target.value as HlkfPaymentMethod)}
                    className="px-2 py-1 rounded border border-slate-300 bg-white"
                  >
                    <option value="mpesa">M-Pesa (1020)</option>
                    <option value="cash">Cash (1010)</option>
                    <option value="bank">Bank / PDQ (1030)</option>
                    <option value="credit">Credit (1100)</option>
                  </MazeSelect>
                )}
              </div>

              {liveCutPreview && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-500 block">Yield %</span>
                    <strong className="text-emerald-900">{(liveCutPreview.yield_bps / 100).toFixed(1)}%</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Remaining After</span>
                    <strong className="text-slate-900">{(liveCutPreview.remaining_after_cm / 100).toFixed(2)}m</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Material Cost</span>
                    <strong className="text-slate-900">{fmtKes(liveCutPreview.material_cost_minor)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Scrap Loss</span>
                    <strong className="text-rose-700">{fmtKes(liveCutPreview.scrap_loss_minor)}</strong>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={saving || isReadOnlyRole || !cutRollId}
                className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold"
              >
                {saving ? 'Recording Cut...' : 'Record Cut & Post Yield GL'}
              </button>
            </form></Allow>
          </div>

          {/* Rolls & Offcuts Registry Table */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Fabric Rolls &amp; Offcut Remnants ({data?.rolls.length || 0})
              </h3>
              <span className="text-xs text-slate-500">Cut Logs: {data?.cut_logs.length || 0}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2">Code</th>
                    <th className="px-3 py-2">Fabric &amp; Colour</th>
                    <th className="px-3 py-2">Mode</th>
                    <th className="px-3 py-2">Width</th>
                    <th className="px-3 py-2">Remaining / Init</th>
                    <th className="px-3 py-2">Cost/m</th>
                    <th className="px-3 py-2">Sell/m</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.rolls || []).map((r) => {
                    const pct = r.initial_length_cm > 0 ? Math.round((r.remaining_length_cm / r.initial_length_cm) * 100) : 0;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2 font-mono font-bold text-slate-900">{r.roll_code}</td>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900">{r.item_name}</div>
                          <div className="text-[11px] text-slate-500">
                            {r.fabric_type} · {r.colour_pattern || 'Standard'} · Bin {r.bin_location || 'Main'}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-semibold">{r.sell_mode}</td>
                        <td className="px-3 py-2 font-mono">{r.width_cm} cm</td>
                        <td className="px-3 py-2">
                          <div className="font-mono font-semibold">
                            {(r.remaining_length_cm / 100).toFixed(2)}m / {(r.initial_length_cm / 100).toFixed(1)}m
                          </div>
                          <div className="w-24 h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1">
                            <div className="h-full bg-[#0F5132]" style={{ width: `${Math.min(100, pct)}%` }} />
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono">{fmtKes(r.cost_per_metre_minor)}</td>
                        <td className="px-3 py-2 font-mono font-semibold">{fmtKes(r.sell_price_per_metre_minor)}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              r.status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700'
                                : r.status === 'OFFCUT'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {(data?.rolls || []).length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                        No fabric rolls registered yet. Add a curtain or upholstery roll above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: HOME & LINEN - BEDDING SIZE SETS & CUSTOM CURTAIN ORDERS */}
      {/* =================================================================== */}
      {subTab === 'bedding_orders' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Bedding Size Sets */}
            <Allow need="inventory.adjust"><form onSubmit={handleSaveBeddingSet} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <BedDouble className="w-4 h-4 text-rose-600" />
                Add Bedding Size Set (3x6 – 7x7)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <Field label="Bedding Set Name *">
                  <input
                    type="text"
                    required
                    value={bedName}
                    onChange={(e) => setBedName(e.target.value)}
                    placeholder="e.g. Satin Stripe Duvet Set"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <Field label="Bed Size">
                  <MazeSelect
                    value={bedSize}
                    onChange={(e) => setBedSize(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    {BED_SIZE_OPTIONS.map((b) => (
                      <option key={b.label} value={b.label}>
                        {b.label} ({b.dims})
                      </option>
                    ))}
                  </MazeSelect>
                </Field>
                <Field label="Fabric / Material">
                  <input
                    type="text"
                    value={bedMaterial}
                    onChange={(e) => setBedMaterial(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Field label="Thread Count">
                    <input
                      type="number"
                      min="0"
                      value={bedThreadCount}
                      onChange={(e) => setBedThreadCount(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                  <Field label="GSM">
                    <input
                      type="number"
                      min="0"
                      value={bedGsm}
                      onChange={(e) => setBedGsm(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                </div>
                <Field label="Pieces Breakdown" span2>
                  <input
                    type="text"
                    value={bedBreakdown}
                    onChange={(e) => setBedBreakdown(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:col-span-2">
                  <Field label="Pieces">
                    <input
                      type="number"
                      min="1"
                      value={bedPiecesCount}
                      onChange={(e) => setBedPiecesCount(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                  <Field label="Stock Qty">
                    <input
                      type="number"
                      min="0"
                      value={bedQty}
                      onChange={(e) => setBedQty(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                  <Field label="Cost / Sell (KES)">
                    <div className="flex gap-1">
                      <input
                        type="number"
                        value={bedCostKes}
                        onChange={(e) => setBedCostKes(e.target.value)}
                        className="w-1/2 px-1.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                        title="Cost KES"
                      />
                      <input
                        type="number"
                        value={bedSellKes}
                        onChange={(e) => setBedSellKes(e.target.value)}
                        className="w-1/2 px-1.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                        title="Sell KES"
                      />
                    </div>
                  </Field>
                </div>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-bold"
              >
                Save Bedding Size Set
              </button>
            </form></Allow>

            {/* Custom Curtain & Linen Order Builder */}
            <Allow need="sales.create"><form onSubmit={handleCreateLinenOrder} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Ruler className="w-4 h-4 text-[#0F5132]" />
                  Custom Order (Window Measurements &amp; Deposit)
                </h3>
                <span className="text-[11px] font-semibold text-slate-500">Hem allowance: {effHemCm} cm</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <Field label="Customer Name *">
                  <input
                    type="text"
                    required
                    value={lcoCustomer}
                    onChange={(e) => setLcoCustomer(e.target.value)}
                    placeholder="e.g. Amina Hassan"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <Field label="Phone">
                  <input
                    type="text"
                    value={lcoPhone}
                    onChange={(e) => setLcoPhone(e.target.value)}
                    placeholder="07xx xxx xxx"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <Field label="Category">
                  <MazeSelect
                    value={lcoCategory}
                    onChange={(e) => setLcoCategory(e.target.value as LinenCustomOrderCategory)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="CURTAINS">Custom Curtains / Sheers</option>
                    <option value="BEDDING">Custom Bedding / Quilts</option>
                    <option value="UPHOLSTERY_COVER">Sofa Cushion / Loose Covers</option>
                    <option value="OTHER">Other Tailored Linen</option>
                  </MazeSelect>
                </Field>
                <Field label="Fabric Roll">
                  <MazeSelect
                    value={lcoRollId}
                    onChange={(e) => setLcoRollId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">-- Select fabric roll --</option>
                    {(data?.rolls || []).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.roll_code} · {r.item_name} ({r.width_cm}cm wide)
                      </option>
                    ))}
                  </MazeSelect>
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:col-span-2">
                  <Field label="Width (cm)">
                    <input
                      type="number"
                      min="20"
                      value={lcoWidthCm}
                      onChange={(e) => setLcoWidthCm(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                  <Field label="Drop (cm)">
                    <input
                      type="number"
                      min="20"
                      value={lcoDropCm}
                      onChange={(e) => setLcoDropCm(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                  <Field label="Fullness ×">
                    <MazeSelect
                      value={lcoFullnessRatio}
                      onChange={(e) => setLcoFullnessRatio(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                    >
                      <option value="1.5">1.5x Standard</option>
                      <option value="2.0">2.0x Rich</option>
                      <option value="2.5">2.5x Luxury</option>
                      <option value="3.0">3.0x Sheer</option>
                    </MazeSelect>
                  </Field>
                </div>
                <Field label="Pleat & Panels">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={lcoPleat}
                      onChange={(e) => setLcoPleat(e.target.value)}
                      className="w-2/3 px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                    <input
                      type="number"
                      min="1"
                      value={lcoPanels}
                      onChange={(e) => setLcoPanels(e.target.value)}
                      className="w-1/3 px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                      title="Panels"
                    />
                  </div>
                </Field>
                <Field label="Due Date">
                  <input
                    type="date"
                    value={lcoDueDate}
                    onChange={(e) => setLcoDueDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:col-span-2">
                  <Field label="Quote Total (KES)">
                    <input
                      type="number"
                      min="1"
                      value={lcoQuotedKes}
                      onChange={(e) => setLcoQuotedKes(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                  <Field label="Deposit (2320 KES)">
                    <input
                      type="number"
                      min="0"
                      value={lcoDepositKes}
                      onChange={(e) => setLcoDepositKes(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                  <Field label="Tailoring Cost (KES)">
                    <input
                      type="number"
                      min="0"
                      value={lcoLabourKes}
                      onChange={(e) => setLcoLabourKes(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                  </Field>
                </div>
                <Field label="Deposit Method" span2>
                  <MazeSelect
                    value={lcoPayMethod}
                    onChange={(e) => setLcoPayMethod(e.target.value as HlkfPaymentMethod)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="mpesa">M-Pesa Till / Paybill (1020)</option>
                    <option value="cash">Cash (1010)</option>
                    <option value="bank">Bank / PDQ (1030)</option>
                  </MazeSelect>
                </Field>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 grid grid-cols-3 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-500 block">Drops Needed</span>
                  <strong>{liveCurtainCalc.drops_needed} drops</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Fabric Required</span>
                  <strong className="text-[#0F5132]">{(liveCurtainCalc.required_metres_milli / 1000).toFixed(2)} m</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Est. Pattern Yield</span>
                  <strong>{(liveCurtainCalc.estimated_yield_bps / 100).toFixed(1)}%</strong>
                </div>
              </div>

              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold"
              >
                Create Custom Order &amp; Post Deposit
              </button>
            </form></Allow>
          </div>

          {/* Bedding Size Sets Catalog Cards */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Bedding Size Sets Matrix ({data?.bedding_sets.length || 0})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {(data?.bedding_sets || []).map((b) => {
                const margin = b.sell_price_minor - b.cost_minor;
                return (
                  <div key={b.id} className="rounded-lg border border-slate-200 p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-bold text-[10px]">
                        {b.bed_size}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">{b.set_code}</span>
                    </div>
                    <p className="font-bold text-slate-900">{b.name}</p>
                    <p className="text-[11px] text-slate-600">
                      {b.material} · {b.thread_count > 0 ? `${b.thread_count}TC` : ''} {b.gsm > 0 ? `${b.gsm}GSM` : ''} · {b.pieces_count}-Pc
                    </p>
                    <p className="text-[11px] text-slate-500">{b.pieces_breakdown}</p>
                    <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between">
                      <span>Stock: <strong>{b.stock_qty}</strong></span>
                      <span className="font-mono font-bold text-[#0F5132]">
                        {fmtKes(b.sell_price_minor)} (GP {fmtKes(margin)})
                      </span>
                    </div>
                  </div>
                );
              })}
              {(data?.bedding_sets || []).length === 0 && (
                <p className="text-xs text-slate-500 col-span-full py-4 text-center">
                  No bedding sets added yet. Create 3x6–7x7 size sets above.
                </p>
              )}
            </div>
          </section>

          {/* Custom Linen Orders Table */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">
                Custom Curtain &amp; Linen Orders ({data?.linen_orders.length || 0})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2">Order #</th>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">Measurements</th>
                    <th className="px-3 py-2">Quoted</th>
                    <th className="px-3 py-2">Deposit / Bal</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Advance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.linen_orders || []).map((o) => (
                    <tr key={o.id}>
                      <td className="px-3 py-2 font-mono font-bold">{o.order_no}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{o.customer_name}</div>
                        <div className="text-[11px] text-slate-500">{o.order_category} · {o.fabric_name || 'Custom'}</div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {o.width_cm}×{o.drop_cm}cm · {(o.required_metres_milli / 1000).toFixed(2)}m ({o.pleat_style || 'Pleat'})
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold">{fmtKes(o.quoted_total_minor)}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        Dep: {fmtKes(o.deposit_paid_minor)}<br />
                        Bal: {fmtKes(o.balance_due_minor)}
                      </td>
                      <td className="px-3 py-2">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">{o.status}</span>
                      </td>
                      <td className="px-3 py-2">
                        {o.status !== 'COMPLETED' && o.status !== 'CANCELLED' && !isReadOnlyRole && (
                          <div className="flex flex-wrap gap-1">
                            {o.status !== 'READY' && (
                              <Allow need="sales.create"><button
                                type="button"
                                onClick={() => void handleAdvanceLinenOrder(o.id, 'READY')}
                                className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[10px] font-semibold"
                              >
                                Mark Ready
                              </button></Allow>
                            )}
                            <Allow need="sales.create"><button
                              type="button"
                              onClick={() => void handleAdvanceLinenOrder(o.id, 'COMPLETED')}
                              className="px-2 py-1 rounded bg-[#0F5132] text-white text-[10px] font-bold"
                            >
                              Complete &amp; Settle GL
                            </button></Allow>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(data?.linen_orders || []).length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        No custom curtain/linen orders yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: KITCHEN - SETS WITH COMPONENT-LEVEL STOCK & COSTING */}
      {/* =================================================================== */}
      {subTab === 'kitchen_sets' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard label="Kitchen Set Lines" value={String(report?.kitchen_sets_summary.sets_count || 0)} />
            <KpiCard label="Buildable From Parts" value={String(report?.kitchen_sets_summary.total_buildable_sets || 0)} tone="emerald" />
            <KpiCard label="Total Effective Sets" value={String(report?.kitchen_sets_summary.total_effective_sets || 0)} />
            <KpiCard label="Low Component Bottlenecks" value={String(report?.kitchen_sets_summary.low_component_sets_count || 0)} tone="amber" />
          </div>

          <Allow need="inventory.adjust"><form onSubmit={handleCreateKitchenSet} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Utensils className="w-4 h-4 text-amber-700" />
                Kitchen Set Builder (Component-Level Stock &amp; Cost Rollup)
              </h3>
              <button
                type="button"
                onClick={() =>
                  setKsetComps((prev) => [
                    ...prev,
                    { component_sku_id: '', component_name: '', qty_per_set: '1', unit_cost_kes: '500', loose_sell_kes: '900', is_breakable: true },
                  ])
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> Add Component
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <Field label="Set Name *" span2>
                <input
                  type="text"
                  required
                  value={ksetName}
                  onChange={(e) => setKsetName(e.target.value)}
                  placeholder="e.g. 10-Piece Die-Cast Granite Set"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Category">
                <input
                  type="text"
                  value={ksetCategory}
                  onChange={(e) => setKsetCategory(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Material / Coating">
                <input
                  type="text"
                  value={ksetMaterial}
                  onChange={(e) => setKsetMaterial(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Heat Rating">
                <input
                  type="text"
                  value={ksetHeat}
                  onChange={(e) => setKsetHeat(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Set Price / Pre-Pack Qty">
                <div className="flex gap-1">
                  <input
                    type="number"
                    value={ksetPriceKes}
                    onChange={(e) => setKsetPriceKes(e.target.value)}
                    className="w-2/3 px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    title="Set Sell KES"
                  />
                  <input
                    type="number"
                    value={ksetAssembledQty}
                    onChange={(e) => setKsetAssembledQty(e.target.value)}
                    className="w-1/3 px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    title="Assembled qty"
                  />
                </div>
              </Field>
            </div>

            <div className="space-y-2">
              {ksetComps.map((c, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-end text-xs bg-slate-50 p-2 rounded-lg border border-slate-200">
                  <Field label="Stock SKU (optional)">
                    <MazeSelect
                      value={c.component_sku_id}
                      onChange={(e) => {
                        const sku = (data?.skus || []).find((s) => s.id === e.target.value);
                        setKsetComps((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  component_sku_id: e.target.value,
                                  component_name: sku ? sku.name : row.component_name,
                                  unit_cost_kes: sku ? String(minorIntToKes(sku.cost_price_minor)) : row.unit_cost_kes,
                                  loose_sell_kes: sku ? String(minorIntToKes(sku.sell_price_minor)) : row.loose_sell_kes,
                                }
                              : row
                          )
                        );
                      }}
                      className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                    >
                      <option value="">Custom / Ad-hoc</option>
                      {(data?.skus || []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.total_stock_qty} in stock)
                        </option>
                      ))}
                    </MazeSelect>
                  </Field>
                  <Field label="Component Name *" span2>
                    <input
                      type="text"
                      value={c.component_name}
                      onChange={(e) =>
                        setKsetComps((prev) => prev.map((r, i) => (i === idx ? { ...r, component_name: e.target.value } : r)))
                      }
                      className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                    />
                  </Field>
                  <Field label="Qty / Set">
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      value={c.qty_per_set}
                      onChange={(e) =>
                        setKsetComps((prev) => prev.map((r, i) => (i === idx ? { ...r, qty_per_set: e.target.value } : r)))
                      }
                      className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                    />
                  </Field>
                  <Field label="Unit Cost (KES)">
                    <input
                      type="number"
                      min="0"
                      value={c.unit_cost_kes}
                      onChange={(e) =>
                        setKsetComps((prev) => prev.map((r, i) => (i === idx ? { ...r, unit_cost_kes: e.target.value } : r)))
                      }
                      className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                    />
                  </Field>
                  <div className="flex items-center justify-between gap-2">
                    <Field label="Loose Sell (KES)">
                      <input
                        type="number"
                        min="0"
                        value={c.loose_sell_kes}
                        onChange={(e) =>
                          setKsetComps((prev) => prev.map((r, i) => (i === idx ? { ...r, loose_sell_kes: e.target.value } : r)))
                        }
                        className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                      />
                    </Field>
                    {ksetComps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setKsetComps((prev) => prev.filter((_, i) => i !== idx))}
                        className="px-2 py-1.5 rounded text-rose-600 hover:bg-rose-50 font-bold"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs">
              <div className="flex flex-wrap gap-4">
                <span>Component Cost: <strong>KES {liveKitchenSetCalc.compCostKes.toLocaleString()}</strong></span>
                <span>Loose Retail Sum: <strong>KES {liveKitchenSetCalc.looseRetailKes.toLocaleString()}</strong></span>
                <span>Bundle Savings: <strong>KES {liveKitchenSetCalc.bundleSavingsKes.toLocaleString()}</strong></span>
                <span className="text-[#0F5132]">
                  Set Margin: <strong>KES {liveKitchenSetCalc.marginKes.toLocaleString()} ({liveKitchenSetCalc.marginPct}%)</strong>
                </span>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="px-4 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-bold"
              >
                Save Kitchen Set
              </button>
            </div>
          </form></Allow>

          {/* Existing Kitchen Sets List */}
          <div className="space-y-3">
            {(data?.kitchen_sets || []).map((ks) => (
              <section key={ks.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded">
                        {ks.set_code}
                      </span>
                      <h4 className="text-sm font-bold text-slate-900">{ks.name}</h4>
                      <span className="text-[11px] text-slate-500">
                        {ks.material || ks.category_tag} · {ks.heat_compatibility || 'Standard'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Set Sell: <strong>{fmtKes(ks.set_sell_price_minor)}</strong> · Component Cost:{' '}
                      <strong>{fmtKes(ks.total_component_cost_minor)}</strong> · Loose Sum:{' '}
                      <strong>{fmtKes(ks.total_loose_retail_minor)}</strong> · Margin:{' '}
                      <strong className="text-[#0F5132]">
                        {fmtKes(ks.set_margin_minor || 0)} ({((ks.set_margin_bps || 0) / 100).toFixed(1)}%)
                      </strong>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2.5 py-1 rounded bg-slate-100 font-semibold">
                      Assembled: {ks.assembled_stock_qty} · Buildable: {ks.buildable_sets ?? 0}
                    </span>
                    {!isReadOnlyRole && (
                      <>
                        <Allow need="inventory.adjust"><button
                          type="button"
                          onClick={() => void handleAssembleKitchenSet(ks.id, 'ASSEMBLE')}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0F5132] text-white font-bold"
                        >
                          + Assemble 1 Set
                        </button></Allow>
                        <Allow need="inventory.adjust"><button
                          type="button"
                          onClick={() => void handleAssembleKitchenSet(ks.id, 'DISASSEMBLE')}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold"
                        >
                          Unpack 1 to Loose
                        </button></Allow>
                      </>
                    )}
                  </div>
                </div>
                {ks.bottleneck_component && (ks.buildable_sets ?? 0) <= 1 && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
                    Component bottleneck: <strong>{ks.bottleneck_component}</strong> limits new set assembly.
                  </p>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-[10px] text-slate-600 uppercase">
                      <tr>
                        <th className="px-2.5 py-1.5">Component</th>
                        <th className="px-2.5 py-1.5">Qty / Set</th>
                        <th className="px-2.5 py-1.5">Unit Cost</th>
                        <th className="px-2.5 py-1.5">Loose Retail</th>
                        <th className="px-2.5 py-1.5">Fragile</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ks.components.map((c) => (
                        <tr key={c.id}>
                          <td className="px-2.5 py-1.5 font-medium">{c.component_name}</td>
                          <td className="px-2.5 py-1.5 font-mono">{c.qty_per_set} {c.unit}</td>
                          <td className="px-2.5 py-1.5 font-mono">{fmtKes(c.unit_cost_minor)}</td>
                          <td className="px-2.5 py-1.5 font-mono">{fmtKes(c.loose_sell_price_minor)}</td>
                          <td className="px-2.5 py-1.5">{c.is_breakable ? 'Breakable' : 'Standard'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
            {(data?.kitchen_sets || []).length === 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
                No kitchen sets defined yet. Build a cookware or dinnerware set above.
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: KITCHEN - BREAKAGE & REPLACEMENT TRACKING */}
      {/* =================================================================== */}
      {subTab === 'kitchen_breakage' && (
        <div className="space-y-4">
          <Allow need="inventory.adjust"><form onSubmit={handleLogBreakage} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              Log Kitchen Breakage &amp; Replacement Resolution
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <Field label="Related Kitchen Set (optional)">
                <MazeSelect
                  value={brkSetId}
                  onChange={(e) => setBrkSetId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Loose / Standalone Item</option>
                  {(data?.kitchen_sets || []).map((ks) => (
                    <option key={ks.id} value={ks.id}>{ks.set_code} · {ks.name}</option>
                  ))}
                </MazeSelect>
              </Field>
              <Field label="Component / Item SKU">
                <MazeSelect
                  value={brkSkuId}
                  onChange={(e) => {
                    const s = (data?.skus || []).find((x) => x.id === e.target.value);
                    setBrkSkuId(e.target.value);
                    if (s) {
                      setBrkItemName(s.name);
                      setBrkUnitCostKes(String(minorIntToKes(s.cost_price_minor)));
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">-- Enter item name manually --</option>
                  {(data?.skus || []).map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.total_stock_qty} qty)</option>
                  ))}
                </MazeSelect>
              </Field>
              <Field label="Broken Piece / Glass Lid Name *">
                <input
                  type="text"
                  value={brkItemName}
                  onChange={(e) => setBrkItemName(e.target.value)}
                  placeholder="e.g. 28cm Tempered Glass Lid"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Qty Broken & Unit Cost (KES)">
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min="1"
                    value={brkQty}
                    onChange={(e) => setBrkQty(e.target.value)}
                    className="w-1/3 px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                  <input
                    type="number"
                    min="1"
                    value={brkUnitCostKes}
                    onChange={(e) => setBrkUnitCostKes(e.target.value)}
                    className="w-2/3 px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
              </Field>
              <Field label="Breakage Cause">
                <MazeSelect
                  value={brkReason}
                  onChange={(e) => setBrkReason(e.target.value as KitchenBreakageReason)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="SHOWROOM_HANDLING">Showroom Handling</option>
                  <option value="TRANSIT_DAMAGE">Transit / Delivery Damage</option>
                  <option value="CUSTOMER_RETURN_DEFECT">Customer Return Defect</option>
                  <option value="SUPPLIER_DEFECT">Supplier Carton Defect</option>
                </MazeSelect>
              </Field>
              <Field label="GL Resolution Action">
                <MazeSelect
                  value={brkResolution}
                  onChange={(e) => setBrkResolution(e.target.value as KitchenBreakageResolution)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="WRITE_OFF">Write-Off Loss (Dr 5105 / Cr 1300)</option>
                  <option value="STOCK_REPLACEMENT">Replace From Stock (Dr 5105 / Cr 1300)</option>
                  <option value="SUPPLIER_CLAIM">Supplier Claim Receivable (Dr 1140 / Cr 1300)</option>
                </MazeSelect>
              </Field>
              {brkResolution === 'STOCK_REPLACEMENT' && (
                <Field label="Replacement SKU">
                  <MazeSelect
                    value={brkReplacementSkuId}
                    onChange={(e) => setBrkReplacementSkuId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">Same SKU</option>
                    {(data?.skus || []).map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </MazeSelect>
                </Field>
              )}
              <Field label="Incident Notes">
                <input
                  type="text"
                  value={brkNotes}
                  onChange={(e) => setBrkNotes(e.target.value)}
                  placeholder="Optional carton / staff note"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
            </div>
            <button
              type="submit"
              disabled={saving || isReadOnlyRole}
              className="px-4 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-bold"
            >
              Record Breakage &amp; Post Balanced Journal
            </button>
          </form></Allow>

          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">
                Breakage &amp; Replacement Ledger ({data?.breakage_logs.length || 0})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[10px] text-slate-600 uppercase">
                  <tr>
                    <th className="px-3 py-2">Log #</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2">Qty</th>
                    <th className="px-3 py-2">Cause</th>
                    <th className="px-3 py-2">Resolution</th>
                    <th className="px-3 py-2">Total Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.breakage_logs || []).map((b) => (
                    <tr key={b.id}>
                      <td className="px-3 py-2 font-mono font-bold">
                        {b.log_no}
                        {b.requires_manager_review && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[9px]">REVIEW</span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono">{b.incident_date}</td>
                      <td className="px-3 py-2 font-medium">{b.item_name}</td>
                      <td className="px-3 py-2 font-mono">{b.qty_broken}</td>
                      <td className="px-3 py-2">{b.reason}</td>
                      <td className="px-3 py-2 font-semibold">{b.resolution_action}</td>
                      <td className="px-3 py-2 font-mono font-bold text-rose-700">{fmtKes(b.total_cost_minor)}</td>
                    </tr>
                  ))}
                  {(data?.breakage_logs || []).length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        No breakage incidents logged.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 5: FURNITURE - CUSTOM MANUFACTURING, BOM, WIP & STAGES */}
      {/* =================================================================== */}
      {subTab === 'furniture_workshop' && (
        <div className="space-y-4">
          <Allow need="inventory.adjust"><form onSubmit={handleCreateFurnitureOrder} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Hammer className="w-4 h-4 text-teal-700" />
                New Custom Furniture Order (Auto BOM + WIP 1345 + Job Costing Project)
              </h3>
              <span className="text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
                Default Warranty: {effWarrantyMonths} months
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <Field label="Customer Name *">
                <input
                  type="text"
                  required
                  value={furnCustomer}
                  onChange={(e) => setFurnCustomer(e.target.value)}
                  placeholder="e.g. Dr. Kevin Mwangi"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Phone">
                <input
                  type="text"
                  value={furnPhone}
                  onChange={(e) => setFurnPhone(e.target.value)}
                  placeholder="07xx xxx xxx"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Piece Name *">
                <input
                  type="text"
                  required
                  value={furnPiece}
                  onChange={(e) => setFurnPiece(e.target.value)}
                  placeholder="e.g. 6-Seater Chesterfield L-Sofa"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Category">
                <MazeSelect
                  value={furnCategory}
                  onChange={(e) => setFurnCategory(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option>Sofa / Lounge</option>
                  <option>Bed Frame &amp; Headboard</option>
                  <option>Dining Table &amp; Chairs</option>
                  <option>Wardrobe &amp; Cabinetry</option>
                  <option>Office / Study Desk</option>
                </MazeSelect>
              </Field>
              <Field label="Primary Timber / Material">
                <MazeSelect
                  value={furnMaterial}
                  onChange={(e) => setFurnMaterial(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option>Mvule Hardwood</option>
                  <option>Solid Mahogany</option>
                  <option>Kiln-Dried Cypress</option>
                  <option>Oak Veneer &amp; Blockboard</option>
                  <option>Powder-Coated Steel &amp; Hardwood</option>
                </MazeSelect>
              </Field>
              <Field label="Finish Option">
                <MazeSelect
                  value={furnFinish}
                  onChange={(e) => setFurnFinish(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option>Natural Matte Lacquer</option>
                  <option>Walnut Satin Stain</option>
                  <option>Espresso Dark Stain</option>
                  <option>High-Gloss 2K PU</option>
                  <option>Clear Oil Rub</option>
                </MazeSelect>
              </Field>
              <Field label="Upholstery &amp; Colour">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={furnUpholstery}
                    onChange={(e) => setFurnUpholstery(e.target.value)}
                    placeholder="Fabric / Leather"
                    className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300"
                  />
                  <input
                    type="text"
                    value={furnColour}
                    onChange={(e) => setFurnColour(e.target.value)}
                    placeholder="Swatch colour"
                    className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300"
                  />
                </div>
              </Field>
              <Field label="Dimensions">
                <input
                  type="text"
                  value={furnDims}
                  onChange={(e) => setFurnDims(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </Field>
              <Field label="Quoted Price (KES)">
                <input
                  type="number"
                  min="1"
                  value={furnQuotedKes}
                  onChange={(e) => setFurnQuotedKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </Field>
              <Field label="Install Fee / Deposit (KES)">
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min="0"
                    value={furnInstallFeeKes}
                    onChange={(e) => setFurnInstallFeeKes(e.target.value)}
                    className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    title="Install Fee"
                  />
                  <input
                    type="number"
                    min="0"
                    value={furnDepositKes}
                    onChange={(e) => setFurnDepositKes(e.target.value)}
                    className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                    title="Deposit Paid"
                  />
                </div>
              </Field>
              <Field label="BOM Std Mat / Lab / OH (KES)">
                <div className="flex gap-1">
                  <input
                    type="number"
                    value={furnStdMatKes}
                    onChange={(e) => setFurnStdMatKes(e.target.value)}
                    className="w-1/3 px-1.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                    title="Std Material"
                  />
                  <input
                    type="number"
                    value={furnStdLabKes}
                    onChange={(e) => setFurnStdLabKes(e.target.value)}
                    className="w-1/3 px-1.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                    title="Std Labour"
                  />
                  <input
                    type="number"
                    value={furnStdOhKes}
                    onChange={(e) => setFurnStdOhKes(e.target.value)}
                    className="w-1/3 px-1.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                    title="Std Overhead"
                  />
                </div>
              </Field>
              <Field label="Delivery Address &amp; Due Date">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={furnAddress}
                    onChange={(e) => setFurnAddress(e.target.value)}
                    placeholder="Estate / Road"
                    className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300"
                  />
                  <input
                    type="date"
                    value={furnDueDate}
                    onChange={(e) => setFurnDueDate(e.target.value)}
                    className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
              </Field>
            </div>
            <button
              type="submit"
              disabled={saving || isReadOnlyRole}
              className="px-4 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-bold"
            >
              Create Custom Build (BOM + WIP Project + Deposit GL)
            </button>
          </form></Allow>

          {/* Workshop Orders & Stage Runner */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2 rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">
                  Active Workshop Manufacturing Queue ({data?.furniture_orders.length || 0})
                </h3>
              </div>
              <div className="divide-y divide-slate-100">
                {(data?.furniture_orders || []).map((fo) => {
                  const selected = fo.id === selectedFurnId;
                  const wipTotal = fo.actual_material_minor + fo.actual_labour_minor + fo.actual_overhead_minor;
                  return (
                    <div
                      key={fo.id}
                      onClick={() => setSelectedFurnId(fo.id)}
                      className={`p-3.5 cursor-pointer transition-colors ${
                        selected ? 'bg-teal-50/60 border-l-4 border-l-teal-600' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono text-xs font-bold text-teal-800 mr-2">{fo.order_no}</span>
                          <span className="text-sm font-bold text-slate-900">{fo.piece_name}</span>
                          <span className="text-xs text-slate-500 ml-2">({fo.customer_name})</span>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold">
                          {FURNITURE_STAGE_LABELS[fo.stage]}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1">
                        {fo.primary_material} · {fo.finish_option}
                        {fo.upholstery_option ? ` · ${fo.upholstery_option} (${fo.upholstery_colour || 'Custom'})` : ''}
                        {fo.dimensions_label ? ` · ${fo.dimensions_label}` : ''}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-3 text-[11px] font-mono">
                        <span>Quote: <strong>{fmtKes(fo.quoted_price_minor + fo.installation_fee_minor)}</strong></span>
                        <span>BOM Std: <strong>{fmtKes(fo.std_cost_minor)}</strong></span>
                        <span className="text-teal-800">Actual WIP: <strong>{fmtKes(wipTotal)}</strong></span>
                        <span>Bal Due: <strong>{fmtKes(fo.balance_due_minor)}</strong></span>
                      </div>
                    </div>
                  );
                })}
                {(data?.furniture_orders || []).length === 0 && (
                  <p className="p-6 text-center text-xs text-slate-500">
                    No custom furniture workshop orders yet. Create one above to start tracking BOM, WIP &amp; stages.
                  </p>
                )}
              </div>
            </div>

            {/* Stage Progression & WIP Costing Panel */}
            <Allow need="inventory.adjust"><form onSubmit={handleAdvanceFurnitureStage} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-[#0F5132]" />
                Log Stage Work &amp; WIP (1345)
              </h3>
              {selectedFurnOrder ? (
                <>
                  <div className="rounded-lg bg-slate-50 p-2.5 text-xs space-y-0.5">
                    <p className="font-bold text-slate-900">{selectedFurnOrder.order_no} · {selectedFurnOrder.piece_name}</p>
                    <p className="text-[11px] text-slate-600">
                      Current: <strong>{FURNITURE_STAGE_LABELS[selectedFurnOrder.stage]}</strong>
                    </p>
                    <p className="text-[11px] font-mono text-slate-500">
                      Mat: {fmtKes(selectedFurnOrder.actual_material_minor)} | Lab: {fmtKes(selectedFurnOrder.actual_labour_minor)} | OH: {fmtKes(selectedFurnOrder.actual_overhead_minor)}
                    </p>
                  </div>
                  <div className="space-y-2 text-xs">
                    <Field label="Next Production Stage">
                      <MazeSelect
                        value={stageTarget}
                        onChange={(e) => setStageTarget(e.target.value as FurnitureStage)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                      >
                        {FURNITURE_STAGE_SEQUENCE.filter((s) => s !== 'INSTALLED_COMPLETED').map((s) => (
                          <option key={s} value={s}>{FURNITURE_STAGE_LABELS[s]}</option>
                        ))}
                      </MazeSelect>
                    </Field>
                    <Field label="Joiner / Upholsterer">
                      <input
                        type="text"
                        value={stageStaff}
                        onChange={(e) => setStageStaff(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                      />
                    </Field>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Field label="Hours Worked">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={stageHours}
                          onChange={(e) => setStageHours(e.target.value)}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                        />
                      </Field>
                      <Field label="Rate/Hr (KES)">
                        <input
                          type="number"
                          min="0"
                          value={stageRateKes}
                          onChange={(e) => setStageRateKes(e.target.value)}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                        />
                      </Field>
                      <Field label="Material Used (KES)">
                        <input
                          type="number"
                          min="0"
                          value={stageMatCostKes}
                          onChange={(e) => setStageMatCostKes(e.target.value)}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                        />
                      </Field>
                      <Field label="Overhead (KES)">
                        <input
                          type="number"
                          min="0"
                          value={stageOhKes}
                          onChange={(e) => setStageOhKes(e.target.value)}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono"
                        />
                      </Field>
                    </div>
                    <Field label="Stage Notes">
                      <input
                        type="text"
                        value={stageNotes}
                        onChange={(e) => setStageNotes(e.target.value)}
                        placeholder="Timber batch, stain coat, QC pass..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                      />
                    </Field>
                  </div>
                  <button
                    type="submit"
                    disabled={saving || isReadOnlyRole || selectedFurnOrder.stage === 'INSTALLED_COMPLETED'}
                    className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold"
                  >
                    Advance Stage &amp; Post WIP Journal
                  </button>
                </>
              ) : (
                <p className="text-xs text-slate-500 py-4 text-center">Select a furniture order from the queue.</p>
              )}
            </form></Allow>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 6: FURNITURE - DELIVERY, INSTALLATION SCHEDULING & WARRANTY */}
      {/* =================================================================== */}
      {subTab === 'furniture_delivery_warranty' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Allow need="sales.create"><form onSubmit={handleScheduleDelivery} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-teal-700" />
                Delivery &amp; Site Installation Scheduler
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <Field label="Furniture Order *" span2>
                  <MazeSelect
                    value={selectedFurnId}
                    onChange={(e) => setSelectedFurnId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    {(data?.furniture_orders || []).map((fo) => (
                      <option key={fo.id} value={fo.id}>
                        {fo.order_no} · {fo.piece_name} ({fo.customer_name}) — {fo.stage}
                      </option>
                    ))}
                  </MazeSelect>
                </Field>
                <Field label="Delivery Date">
                  <input
                    type="date"
                    value={delivDate}
                    onChange={(e) => setDelivDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </Field>
                <Field label="Time Window">
                  <MazeSelect
                    value={delivSlot}
                    onChange={(e) => setDelivSlot(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option>09:00 - 12:00</option>
                    <option>12:00 - 15:00</option>
                    <option>15:00 - 18:00</option>
                  </MazeSelect>
                </Field>
                <Field label="Delivery / Site Address" span2>
                  <input
                    type="text"
                    value={delivAddress}
                    onChange={(e) => setDelivAddress(e.target.value)}
                    placeholder={selectedFurnOrder?.delivery_address || 'e.g. Karen Hardy Road, House 14'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <Field label="Installer Crew Lead">
                  <input
                    type="text"
                    value={delivCrew}
                    onChange={(e) => setDelivCrew(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                  />
                </Field>
                <Field label="Crew Phone / Truck Reg">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={delivCrewPhone}
                      onChange={(e) => setDelivCrewPhone(e.target.value)}
                      placeholder="07xx..."
                      className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300"
                    />
                    <input
                      type="text"
                      value={delivVehicle}
                      onChange={(e) => setDelivVehicle(e.target.value)}
                      placeholder="KDL 102B"
                      className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 font-mono uppercase"
                    />
                  </div>
                </Field>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole || !selectedFurnOrder}
                className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold"
              >
                Schedule Delivery &amp; Installation Crew
              </button>
            </form></Allow>

            {/* Final Sign-Off, Variance Posting & Warranty Activation */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#0F5132]" />
                Installation Sign-Off, Variance Posting &amp; Warranty Activation
              </h3>
              {selectedFurnOrder ? (
                <div className="space-y-3 text-xs">
                  <div className="rounded-lg bg-slate-50 p-3 space-y-1">
                    <p className="font-bold text-slate-900">
                      {selectedFurnOrder.order_no} · {selectedFurnOrder.piece_name}
                    </p>
                    <p className="text-slate-600">
                      Customer: {selectedFurnOrder.customer_name} · Warranty: {selectedFurnOrder.warranty_months} months
                    </p>
                    <p className="text-slate-600">
                      Scheduled: {selectedFurnOrder.scheduled_delivery_date || 'Not scheduled'} ({selectedFurnOrder.installer_crew_name || 'TBD'})
                    </p>
                    <p className="font-mono text-slate-700">
                      Balance Due at Handover: <strong>{fmtKes(selectedFurnOrder.balance_due_minor)}</strong>
                    </p>
                  </div>
                  <Field label="Proof-of-Delivery Signed By">
                    <input
                      type="text"
                      value={podSignedBy}
                      onChange={(e) => setPodSignedBy(e.target.value)}
                      placeholder={selectedFurnOrder.customer_name}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                    />
                  </Field>
                  <Allow need="inventory.adjust"><button
                    type="button"
                    disabled={
                      saving ||
                      isReadOnlyRole ||
                      selectedFurnOrder.stage === 'INSTALLED_COMPLETED' ||
                      selectedFurnOrder.stage === 'CANCELLED'
                    }
                    onClick={() => void handleCompleteFurniture(selectedFurnOrder.id)}
                    className="w-full py-2.5 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-bold"
                  >
                    {selectedFurnOrder.stage === 'INSTALLED_COMPLETED'
                      ? `Installed & Warranty Active until ${selectedFurnOrder.warranty_end_date}`
                      : 'Complete Install, Post BOM Variances (5112) & Activate Warranty'}
                  </button></Allow>
                </div>
              ) : (
                <p className="text-xs text-slate-500 py-6 text-center">Select a furniture order.</p>
              )}
            </div>
          </div>

          {/* Furniture Warranty Registry */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">
                Delivery Schedule &amp; Structural Warranty Tracker ({data?.furniture_orders.length || 0})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[10px] text-slate-600 uppercase">
                  <tr>
                    <th className="px-3 py-2">Order</th>
                    <th className="px-3 py-2">Piece &amp; Timber / Upholstery</th>
                    <th className="px-3 py-2">Delivery / Crew</th>
                    <th className="px-3 py-2">Warranty Period</th>
                    <th className="px-3 py-2">Warranty Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.furniture_orders || []).map((fo) => (
                    <tr key={fo.id}>
                      <td className="px-3 py-2 font-mono font-bold">{fo.order_no}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{fo.piece_name}</div>
                        <div className="text-[11px] text-slate-500">{fo.customer_name} · {fo.primary_material}</div>
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        {fo.scheduled_delivery_date ? `${fo.scheduled_delivery_date} (${fo.delivery_time_slot || ''})` : 'Pending'}<br />
                        <span className="text-slate-500">{fo.installer_crew_name || '—'}</span>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {fo.warranty_months} mos
                        {fo.warranty_start_date && fo.warranty_end_date && (
                          <div className="text-slate-500">{fo.warranty_start_date} → {fo.warranty_end_date}</div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            fo.warranty_status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {fo.warranty_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 7: REPORTS (CUSTOM-ORDER PROFITABILITY & MFG VARIANCES) + POLICIES */}
      {/* =================================================================== */}
      {subTab === 'reports_policies' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label="Custom Order Revenue"
              value={fmtKes(report?.custom_order_profitability.total_revenue_minor || 0)}
            />
            <KpiCard
              label="Custom Order Gross Profit"
              value={fmtKes(report?.custom_order_profitability.total_profit_minor || 0)}
              tone="emerald"
            />
            <KpiCard
              label="Avg Custom Margin"
              value={`${((report?.custom_order_profitability.avg_margin_bps || 0) / 100).toFixed(1)}%`}
            />
            <KpiCard
              label="Total Mfg Variance (5112)"
              value={fmtKes(report?.manufacturing_variances.total_variance_minor || 0)}
              tone={(report?.manufacturing_variances.alert_count || 0) > 0 ? 'rose' : 'amber'}
            />
          </div>

          {/* Custom-Order Profitability Report */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Custom-Order Profitability Report (Home &amp; Linen + Furniture)
              </h3>
              <span className="text-xs text-slate-500">
                {report?.custom_order_profitability.order_count || 0} orders
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[10px] text-slate-600 uppercase">
                  <tr>
                    <th className="px-3 py-2">Order #</th>
                    <th className="px-3 py-2">Vertical</th>
                    <th className="px-3 py-2">Customer &amp; Item</th>
                    <th className="px-3 py-2">Net Revenue</th>
                    <th className="px-3 py-2">Material</th>
                    <th className="px-3 py-2">Labour + OH + Scrap</th>
                    <th className="px-3 py-2">Gross Profit</th>
                    <th className="px-3 py-2">Margin %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(report?.custom_order_profitability.rows || []).map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono font-bold">{r.order_no}</td>
                      <td className="px-3 py-2 font-semibold">{r.domain === 'HOME_LINEN' ? 'Home & Linen' : 'Furniture'}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{r.customer_name}</div>
                        <div className="text-[11px] text-slate-500">{r.item_label}</div>
                      </td>
                      <td className="px-3 py-2 font-mono">{fmtKes(r.quoted_revenue_minor)}</td>
                      <td className="px-3 py-2 font-mono">{fmtKes(r.actual_material_minor)}</td>
                      <td className="px-3 py-2 font-mono">
                        {fmtKes(r.actual_labour_minor + r.actual_overhead_minor + r.scrap_cost_minor)}
                      </td>
                      <td className={`px-3 py-2 font-mono font-bold ${r.gross_profit_minor >= 0 ? 'text-[#0F5132]' : 'text-rose-700'}`}>
                        {fmtKes(r.gross_profit_minor)}
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold">{(r.margin_bps / 100).toFixed(1)}%</td>
                    </tr>
                  ))}
                  {(report?.custom_order_profitability.rows || []).length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                        No custom orders recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Manufacturing Variances Report */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Furniture Manufacturing Cost Variances (Alert Threshold:{' '}
                {((report?.variance_alert_threshold_bps || 500) / 100).toFixed(1)}%)
              </h3>
              <span className="text-xs text-slate-500">
                Alerts: {report?.manufacturing_variances.alert_count || 0}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[10px] text-slate-600 uppercase">
                  <tr>
                    <th className="px-3 py-2">Order</th>
                    <th className="px-3 py-2">Std Cost</th>
                    <th className="px-3 py-2">Actual WIP/COGS</th>
                    <th className="px-3 py-2">Mat Var</th>
                    <th className="px-3 py-2">Lab Var</th>
                    <th className="px-3 py-2">OH Var</th>
                    <th className="px-3 py-2">Total Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(report?.manufacturing_variances.rows || []).map((v) => (
                    <tr key={v.furniture_order_id}>
                      <td className="px-3 py-2">
                        <div className="font-mono font-bold">{v.order_no}</div>
                        <div className="text-[11px] text-slate-500">{v.piece_name} · {v.customer_name}</div>
                      </td>
                      <td className="px-3 py-2 font-mono">{fmtKes(v.std_cost_minor)}</td>
                      <td className="px-3 py-2 font-mono">{fmtKes(v.actual_cost_minor)}</td>
                      <td className="px-3 py-2 font-mono">
                        {fmtKes(v.material_price_var_minor + v.material_usage_var_minor)}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {fmtKes(v.labour_rate_var_minor + v.labour_efficiency_var_minor)}
                      </td>
                      <td className="px-3 py-2 font-mono">{fmtKes(v.overhead_var_minor)}</td>
                      <td className="px-3 py-2 font-mono font-bold">
                        <span className={v.is_unfavourable ? 'text-rose-700' : 'text-[#0F5132]'}>
                          {v.total_variance_minor > 0 ? '+' : ''}{fmtKes(v.total_variance_minor)}
                        </span>
                        {v.exceeds_alert_threshold && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[9px] font-bold">
                            OVER {((report?.variance_alert_threshold_bps || 500) / 100).toFixed(0)}%
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(report?.manufacturing_variances.rows || []).length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        No furniture manufacturing variances yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Effective-Dated Policy Rules */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-600" />
                Effective-Dated Vertical Policy &amp; Tax Rules
              </h3>
              <span className="text-[11px] text-slate-500">Seeded rules start as NEEDS_VERIFICATION</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[10px] text-slate-600 uppercase">
                  <tr>
                    <th className="px-3 py-2">Rule Key</th>
                    <th className="px-3 py-2">Value</th>
                    <th className="px-3 py-2">Effective From</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {policies.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2">
                        <div className="font-mono font-bold text-slate-900">{p.rule_key}</div>
                        <div className="text-[11px] text-slate-500">{p.notes}</div>
                      </td>
                      <td className="px-3 py-2 font-mono font-bold">
                        {p.value_int} {p.unit}
                      </td>
                      <td className="px-3 py-2 font-mono">{p.effective_from}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            p.verification_status === 'VERIFIED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {p.verification_status}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {p.verification_status !== 'VERIFIED' && !isReadOnlyRole && (
                          <Allow need="branches.manage"><button
                            type="button"
                            onClick={() => void handleVerifyPolicy(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0F5132] text-white text-[10px] font-bold"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Verify Rule
                          </button></Allow>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

const KpiCard: React.FC<{ label: string; value: string; tone?: 'slate' | 'emerald' | 'amber' | 'rose' }> = ({
  label,
  value,
  tone = 'slate',
}) => {
  const colour =
    tone === 'emerald'
      ? 'text-[#0F5132]'
      : tone === 'amber'
        ? 'text-amber-700'
        : tone === 'rose'
          ? 'text-rose-700'
          : 'text-slate-900';
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
      <p className="text-[11px] font-semibold text-slate-500">{label}</p>
      <p className={`text-base font-bold font-mono mt-1 ${colour}`}>{value}</p>
    </div>
  );
};

const Field: React.FC<{ label: string; span2?: boolean; children: React.ReactNode }> = ({
  label,
  span2,
  children,
}) => (
  <div className={span2 ? 'sm:col-span-2' : ''}>
    <label className="block text-[11px] font-semibold text-slate-600 mb-1">{label}</label>
    {children}
  </div>
);
