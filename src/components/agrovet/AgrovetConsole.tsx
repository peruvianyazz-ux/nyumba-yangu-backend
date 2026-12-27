import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sprout,
  Truck,
  Users,
} from 'lucide-react';
import { agrovetApi } from '../../lib/agrovetApi.ts';
import {
  computeSeasonalDemandView,
  diffDaysIso,
  kesToMinorInt,
  minorToKesDisplay,
} from '../../shared/agrovet/engine.ts';
import type {
  AgrovetBatchRecord,
  AgrovetBootstrapPayload,
  AgrovetCashMethod,
  AgrovetFertiliserForm,
  AgrovetFertiliserStage,
  AgrovetIntakePaymentMethod,
  AgrovetLegalityStatus,
  AgrovetPolicyRuleKey,
  AgrovetProductCategory,
  AgrovetProductRecord,
  AgrovetRecallNotifStatus,
  AgrovetSalePaymentMethod,
  AgrovetSeasonWindow,
  AgrovetSeedAltitudeZone,
  AgrovetStorageCondition,
  AgrovetVerificationStatus,
  AgrovetWriteoffReason,
} from '../../shared/agrovet/types.ts';

export type AgrovetSubTab =
  | 'products_batches'
  | 'sales_traceability'
  | 'recalls'
  | 'farmers_credit'
  | 'seasonal_demand'
  | 'policies';

interface AgrovetConsoleProps {
  sessionToken?: string | null;
  shopName?: string;
  isReadOnlyRole?: boolean;
  initialSubTab?: AgrovetSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const SEASON_LABELS: Record<AgrovetSeasonWindow, string> = {
  LONG_RAINS_MAM: 'Long Rains (Mar-May)',
  SHORT_RAINS_OND: 'Short Rains (Oct-Dec)',
  DRY_IRRIGATION: 'Dry / Irrigation',
  ALL_YEAR: 'All Year',
};

const STORAGE_LABELS: Record<AgrovetStorageCondition, string> = {
  AMBIENT_DRY: 'Ambient Dry Store',
  COOL_DRY_15_25C: 'Cool Dry (15-25C)',
  COLD_CHAIN_2_8C: 'Cold Chain (2-8C)',
  LOCKED_CHEMICAL_STORE: 'Locked Chemical Store',
  FLAMMABLE_BUNKER: 'Flammable Bunker',
};

const CATEGORY_LABELS: Record<AgrovetProductCategory, string> = {
  SEED: 'Certified Seed',
  FERTILIZER: 'Fertiliser',
  AGROCHEMICAL: 'Agrochemical / Crop Protection',
  VET_MEDICINE: 'Veterinary Medicine',
  ANIMAL_FEED: 'Animal Feed & Minerals',
  EQUIPMENT_IRRIGATION: 'Tools & Irrigation',
};

export const AgrovetConsole: React.FC<AgrovetConsoleProps> = ({
  sessionToken,
  shopName,
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<AgrovetSubTab>(
    initialSubTab || 'products_batches'
  );
  const [data, setData] = useState<AgrovetBootstrapPayload | null>(null);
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
      const res = await agrovetApi.bootstrap(sessionToken);
      setData(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load Agrovet & Farm ERP workspace.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // --- Filters ---
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogCatFilter, setCatalogCatFilter] = useState<'ALL' | AgrovetProductCategory>('ALL');
  const [batchStatusFilter, setBatchStatusFilter] = useState<string>('ALL');
  const [traceSearch, setTraceSearch] = useState('');
  const [seasonFilter, setSeasonFilter] = useState<'ALL' | AgrovetSeasonWindow>('ALL');

  // --- 1A. Product Catalogue Form (empty user-supplied registration defaults) ---
  const [editProductId, setEditProductId] = useState<string>('');
  const [prodCode, setProdCode] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState<AgrovetProductCategory>('SEED');
  const [prodUnit, setProdUnit] = useState('2kg bag');
  const [prodPackSize, setProdPackSize] = useState('');
  const [prodBrand, setProdBrand] = useState('');
  const [prodRegBody, setProdRegBody] = useState('');
  const [prodRegNo, setProdRegNo] = useState('');
  const [prodLegality, setProdLegality] = useState<AgrovetLegalityStatus>('UNVERIFIED');
  const [prodVerification, setProdVerification] =
    useState<AgrovetVerificationStatus>('NEEDS_VERIFICATION');
  const [prodRestricted, setProdRestricted] = useState(false);
  const [prodPermitReq, setProdPermitReq] = useState(false);
  const [prodRestrictionNote, setProdRestrictionNote] = useState('');
  const [prodStorageCond, setProdStorageCond] =
    useState<AgrovetStorageCondition>('COOL_DRY_15_25C');
  const [prodStorageInst, setProdStorageInst] = useState('');
  // Seed specs
  const [seedCrop, setSeedCrop] = useState('');
  const [seedVariety, setSeedVariety] = useState('');
  const [seedMaturityDays, setSeedMaturityDays] = useState('');
  const [seedAltitude, setSeedAltitude] = useState<AgrovetSeedAltitudeZone>('MID_ALTITUDE');
  const [seedGermPct, setSeedGermPct] = useState('');
  const [seedRateKgAcre, setSeedRateKgAcre] = useState('10');
  // Fertiliser specs
  const [fertNpk, setFertNpk] = useState('');
  const [fertForm, setFertForm] = useState<AgrovetFertiliserForm>('GRANULAR');
  const [fertBagKg, setFertBagKg] = useState('50');
  const [fertStage, setFertStage] = useState<AgrovetFertiliserStage>('PLANTING');
  // Active & season
  const [prodActiveIng, setProdActiveIng] = useState('');
  const [prodTarget, setProdTarget] = useState('');
  const [prodPhiNote, setProdPhiNote] = useState('');
  const [prodSeason, setProdSeason] = useState<AgrovetSeasonWindow>('LONG_RAINS_MAM');
  const [prodCostKes, setProdCostKes] = useState('520');
  const [prodPriceKes, setProdPriceKes] = useState('680');
  const [prodApplyVat, setProdApplyVat] = useState(false);
  const [prodReorderQty, setProdReorderQty] = useState('15');

  const resetProductForm = () => {
    setEditProductId('');
    setProdCode('');
    setProdName('');
    setProdCategory('SEED');
    setProdUnit('2kg bag');
    setProdPackSize('');
    setProdBrand('');
    setProdRegBody('');
    setProdRegNo('');
    setProdLegality('UNVERIFIED');
    setProdVerification('NEEDS_VERIFICATION');
    setProdRestricted(false);
    setProdPermitReq(false);
    setProdRestrictionNote('');
    setProdStorageCond('COOL_DRY_15_25C');
    setProdStorageInst('');
    setSeedCrop('');
    setSeedVariety('');
    setSeedMaturityDays('');
    setSeedAltitude('MID_ALTITUDE');
    setSeedGermPct('');
    setSeedRateKgAcre('10');
    setFertNpk('');
    setFertForm('GRANULAR');
    setFertBagKg('50');
    setFertStage('PLANTING');
    setProdActiveIng('');
    setProdTarget('');
    setProdPhiNote('');
    setProdSeason('LONG_RAINS_MAM');
    setProdCostKes('520');
    setProdPriceKes('680');
    setProdApplyVat(false);
    setProdReorderQty('15');
  };

  const loadProductIntoForm = (p: AgrovetProductRecord) => {
    setEditProductId(p.id);
    setProdCode(p.product_code);
    setProdName(p.product_name);
    setProdCategory(p.category);
    setProdUnit(p.unit_name);
    setProdPackSize(p.pack_size_label || '');
    setProdBrand(p.manufacturer_or_brand || '');
    setProdRegBody(p.registration_body || '');
    setProdRegNo(p.registration_no || '');
    setProdLegality(p.legality_status);
    setProdVerification(p.verification_status);
    setProdRestricted(Boolean(p.restricted_flag));
    setProdPermitReq(Boolean(p.permit_required));
    setProdRestrictionNote(p.restriction_note || '');
    setProdStorageCond(p.storage_condition);
    setProdStorageInst(p.storage_instructions || '');
    setSeedCrop(p.seed_crop || '');
    setSeedVariety(p.seed_variety || '');
    setSeedMaturityDays(p.seed_maturity_days ? String(p.seed_maturity_days) : '');
    setSeedAltitude(p.seed_altitude_zone || 'MID_ALTITUDE');
    setSeedGermPct(p.seed_germination_pct ? String(p.seed_germination_pct) : '');
    setSeedRateKgAcre(String((p.seed_rate_kg_per_acre_x100 || 0) / 100));
    setFertNpk(p.npk_ratio || '');
    setFertForm(p.fertiliser_form || 'GRANULAR');
    setFertBagKg(String((p.bag_weight_kg_x100 || 0) / 100));
    setFertStage(p.application_stage || 'PLANTING');
    setProdActiveIng(p.active_ingredient || '');
    setProdTarget(p.target_species_or_crop || '');
    setProdPhiNote(p.withdrawal_phi_note || '');
    setProdSeason(p.preferred_season);
    setProdCostKes(String(minorToKesDisplay(p.default_cost_minor)));
    setProdPriceKes(String(minorToKesDisplay(p.default_price_minor)));
    setProdApplyVat(Boolean(p.apply_vat));
    setProdReorderQty(String(p.reorder_level_qty));
  };

  // --- 1B. Batch Intake & Write-Off State ---
  const [batProductId, setBatProductId] = useState('');
  const [batNo, setBatNo] = useState('');
  const [batLotNo, setBatLotNo] = useState('');
  const [batSupplier, setBatSupplier] = useState('');
  const [batMfgDate, setBatMfgDate] = useState('');
  const [batExpiryDate, setBatExpiryDate] = useState('');
  const [batStorageLoc, setBatStorageLoc] = useState('');
  const [batQty, setBatQty] = useState('40');
  const [batCostKes, setBatCostKes] = useState('');
  const [batPriceKes, setBatPriceKes] = useState('');
  const [batMethod, setBatMethod] = useState<AgrovetIntakePaymentMethod>('mpesa');

  const [writeoffBatchId, setWriteoffBatchId] = useState('');
  const [writeoffQty, setWriteoffQty] = useState('1');
  const [writeoffReason, setWriteoffReason] = useState<AgrovetWriteoffReason>('EXPIRED');

  // --- 2. Batch-to-Customer Traceable Sale State ---
  const [saleBatchId, setSaleBatchId] = useState('');
  const [saleFarmerId, setSaleFarmerId] = useState('');
  const [saleCustName, setSaleCustName] = useState('');
  const [saleCustPhone, setSaleCustPhone] = useState('');
  const [saleCustIdNo, setSaleCustIdNo] = useState('');
  const [salePermitNote, setSalePermitNote] = useState('');
  const [saleQty, setSaleQty] = useState('1');
  const [salePriceKes, setSalePriceKes] = useState('');
  const [saleMethod, setSaleMethod] = useState<AgrovetSalePaymentMethod>('mpesa');
  const [saleSeason, setSaleSeason] = useState<AgrovetSeasonWindow>('LONG_RAINS_MAM');
  const [saleHarvestDate, setSaleHarvestDate] = useState('');

  // --- 3. Recalls State ---
  const [recallBatchId, setRecallBatchId] = useState('');
  const [recallSource, setRecallSource] = useState('SUPPLIER_NOTICE');
  const [recallReason, setRecallReason] = useState('');
  const [selectedRecallId, setSelectedRecallId] = useState('');
  const [notifRefundKesMap, setNotifRefundKesMap] = useState<Record<string, string>>({});

  // --- 4. Farmers & Seasonal Harvest Credit State ---
  const [farmerName, setFarmerName] = useState('');
  const [farmerPhone, setFarmerPhone] = useState('');
  const [farmerIdRef, setFarmerIdRef] = useState('');
  const [farmerWard, setFarmerWard] = useState('');
  const [farmerAcres, setFarmerAcres] = useState('2.5');
  const [farmerCrops, setFarmerCrops] = useState('Maize, Beans');
  const [farmerSeason, setFarmerSeason] = useState<AgrovetSeasonWindow>('LONG_RAINS_MAM');
  const [farmerHarvestDate, setFarmerHarvestDate] = useState('');
  const [farmerCreditLimitKes, setFarmerCreditLimitKes] = useState('35000');

  const [repayCreditId, setRepayCreditId] = useState('');
  const [repayAmtKes, setRepayAmtKes] = useState('');
  const [repayMethod, setRepayMethod] = useState<AgrovetCashMethod>('mpesa');
  const [repayRef, setRepayRef] = useState('');

  // --- 5. Planting Plans State ---
  const [planProductId, setPlanProductId] = useState('');
  const [planSeasonWindow, setPlanSeasonWindow] =
    useState<AgrovetSeasonWindow>('LONG_RAINS_MAM');
  const [planCrop, setPlanCrop] = useState('Maize');
  const [planAcres, setPlanAcres] = useState('50');
  const [planQty, setPlanQty] = useState('100');

  // --- 6. Policy Edit State ---
  const [polRuleKey, setPolRuleKey] = useState<AgrovetPolicyRuleKey>(
    'AGROVET_NEAR_EXPIRY_ALERT_DAYS'
  );
  const [polValInt, setPolValInt] = useState('45');
  const [polTextVal, setPolTextVal] = useState('');
  const [polEffFrom, setPolEffFrom] = useState(new Date().toISOString().slice(0, 10));
  const [polVerStatus, setPolVerStatus] = useState<AgrovetVerificationStatus>('VERIFIED');
  const [polNotes, setPolNotes] = useState('');

  // Default selections when bootstrap arrives
  useEffect(() => {
    if (!data) return;
    if (data.products.length > 0 && !batProductId) {
      setBatProductId(data.products[0].id);
      setPlanProductId(data.products[0].id);
    }
    if (data.batches.length > 0 && !saleBatchId) {
      const firstSellable =
        data.batches.find((b) => b.status === 'ACTIVE' || b.status === 'NEAR_EXPIRY') ||
        data.batches[0];
      setSaleBatchId(firstSellable.id);
    }
    if (data.recalls.length > 0 && !selectedRecallId) {
      setSelectedRecallId(data.recalls[0].id);
    }
    if (data.seasonal_credits.length > 0 && !repayCreditId) {
      const firstOpen =
        data.seasonal_credits.find((c) => c.balance_minor > 0) || data.seasonal_credits[0];
      setRepayCreditId(firstOpen.id);
      setRepayAmtKes(String(minorToKesDisplay(firstOpen.balance_minor)));
    }
  }, [data, batProductId, planProductId, saleBatchId, selectedRecallId, repayCreditId]);

  const productMap = useMemo(
    () => new Map((data?.products || []).map((p) => [p.id, p])),
    [data?.products]
  );
  const batchMap = useMemo(
    () => new Map((data?.batches || []).map((b) => [b.id, b])),
    [data?.batches]
  );
  const farmerMap = useMemo(
    () => new Map((data?.farmers || []).map((f) => [f.id, f])),
    [data?.farmers]
  );

  const selectedBatchForSale = batchMap.get(saleBatchId) || null;
  const selectedProductForSale = selectedBatchForSale
    ? productMap.get(selectedBatchForSale.product_id) || null
    : null;

  const isSelectedBatchBlocked = Boolean(
    selectedBatchForSale &&
      (selectedBatchForSale.status === 'RECALLED' ||
        selectedBatchForSale.status === 'QUARANTINED' ||
        selectedBatchForSale.status === 'EXPIRED' ||
        selectedBatchForSale.status === 'EXHAUSTED' ||
        Boolean(selectedBatchForSale.recall_id))
  );

  const isSelectedProductRestricted = Boolean(
    selectedProductForSale &&
      (Number(selectedProductForSale.restricted_flag || 0) === 1 ||
        Number(selectedProductForSale.permit_required || 0) === 1 ||
        selectedProductForSale.legality_status === 'RESTRICTED_USER_FLAGGED')
  );

  const filteredProducts = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return (data?.products || []).filter((p) => {
      if (catalogCatFilter !== 'ALL' && p.category !== catalogCatFilter) return false;
      if (!q) return true;
      return (
        p.product_name.toLowerCase().includes(q) ||
        p.product_code.toLowerCase().includes(q) ||
        (p.registration_no || '').toLowerCase().includes(q) ||
        (p.seed_variety || '').toLowerCase().includes(q) ||
        (p.npk_ratio || '').toLowerCase().includes(q) ||
        (p.active_ingredient || '').toLowerCase().includes(q)
      );
    });
  }, [data?.products, catalogSearch, catalogCatFilter]);

  const filteredBatches = useMemo(() => {
    return (data?.batches || []).filter((b) => {
      if (batchStatusFilter !== 'ALL' && b.status !== batchStatusFilter) return false;
      return true;
    });
  }, [data?.batches, batchStatusFilter]);

  const filteredSales = useMemo(() => {
    const q = traceSearch.trim().toLowerCase();
    return (data?.sales || []).filter((s) => {
      if (!q) return true;
      const prod = productMap.get(s.product_id);
      return (
        s.batch_no.toLowerCase().includes(q) ||
        s.lot_no.toLowerCase().includes(q) ||
        s.customer_name.toLowerCase().includes(q) ||
        (s.customer_phone || '').toLowerCase().includes(q) ||
        s.sale_no.toLowerCase().includes(q) ||
        (prod?.product_name || '').toLowerCase().includes(q)
      );
    });
  }, [data?.sales, traceSearch, productMap]);

  const seasonalDemandRows = useMemo(() => {
    if (!data) return [];
    return computeSeasonalDemandView({
      products: data.products,
      batches: data.batches,
      farmers: data.farmers,
      sales: data.sales,
      planting_plans: data.planting_plans,
      policy: data.resolved_policy,
      seasonFilter,
    });
  }, [data, seasonFilter]);

  // --- Action Handlers ---
  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prodName.trim()) {
      onNotify('Enter agricultural product name.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await agrovetApi.saveProduct(
        {
          id: editProductId || undefined,
          product_code: prodCode.trim() || undefined,
          product_name: prodName.trim(),
          category: prodCategory,
          unit_name: prodUnit.trim() || 'bag',
          pack_size_label: prodPackSize.trim() || undefined,
          manufacturer_or_brand: prodBrand.trim() || undefined,
          registration_body: prodRegBody.trim(),
          registration_no: prodRegNo.trim(),
          legality_status: prodLegality,
          verification_status: prodVerification,
          restricted_flag: prodRestricted,
          permit_required: prodPermitReq,
          restriction_note: prodRestrictionNote.trim() || undefined,
          storage_condition: prodStorageCond,
          storage_instructions: prodStorageInst.trim() || undefined,
          seed_crop: prodCategory === 'SEED' ? seedCrop.trim() || undefined : undefined,
          seed_variety: prodCategory === 'SEED' ? seedVariety.trim() || undefined : undefined,
          seed_maturity_days:
            prodCategory === 'SEED' && seedMaturityDays
              ? Number(seedMaturityDays)
              : undefined,
          seed_altitude_zone: prodCategory === 'SEED' ? seedAltitude : undefined,
          seed_germination_pct:
            prodCategory === 'SEED' && seedGermPct ? Number(seedGermPct) : undefined,
          seed_rate_kg_per_acre_x100:
            prodCategory === 'SEED'
              ? Math.round(Number(seedRateKgAcre || 0) * 100)
              : 0,
          npk_ratio: prodCategory === 'FERTILIZER' ? fertNpk.trim() || undefined : undefined,
          fertiliser_form: prodCategory === 'FERTILIZER' ? fertForm : undefined,
          bag_weight_kg_x100:
            prodCategory === 'FERTILIZER' || prodCategory === 'SEED'
              ? Math.round(Number(fertBagKg || 0) * 100)
              : 0,
          application_stage: prodCategory === 'FERTILIZER' ? fertStage : undefined,
          active_ingredient: prodActiveIng.trim() || undefined,
          target_species_or_crop: prodTarget.trim() || undefined,
          withdrawal_phi_note: prodPhiNote.trim() || undefined,
          preferred_season: prodSeason,
          default_cost_minor: kesToMinorInt(Number(prodCostKes || 0)),
          default_price_minor: kesToMinorInt(Number(prodPriceKes || 0)),
          apply_vat: prodApplyVat,
          reorder_level_qty: Math.max(0, Math.trunc(Number(prodReorderQty || 5))),
        },
        sessionToken
      );
      onNotify(
        `Saved ${res.product.product_name} (${res.product.product_code}).`,
        'ok'
      );
      resetProductForm();
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save product.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleReceiveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batProductId || !batNo.trim() || !batExpiryDate) {
      onNotify('Select product, batch number, and expiry date.', 'err');
      return;
    }
    const prod = productMap.get(batProductId);
    setSaving(true);
    try {
      const res = await agrovetApi.receiveBatch(
        {
          product_id: batProductId,
          batch_no: batNo.trim(),
          lot_no: batLotNo.trim() || undefined,
          supplier_name: batSupplier.trim() || undefined,
          manufacture_date: batMfgDate || undefined,
          expiry_date: batExpiryDate,
          storage_condition: prod?.storage_condition || 'AMBIENT_DRY',
          storage_location: batStorageLoc.trim() || undefined,
          initial_qty: Math.max(1, Math.trunc(Number(batQty || 1))),
          unit_cost_minor:
            batCostKes !== ''
              ? kesToMinorInt(Number(batCostKes))
              : prod?.default_cost_minor || 0,
          unit_price_minor:
            batPriceKes !== ''
              ? kesToMinorInt(Number(batPriceKes))
              : prod?.default_price_minor || 0,
          payment_method: batMethod,
        },
        sessionToken
      );
      onNotify(
        `Received batch ${res.batch.batch_no} (${res.batch.initial_qty} units) · Inventory 1210 posted.`,
        'ok'
      );
      setBatNo('');
      setBatLotNo('');
      setBatSupplier('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to receive batch.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleBatchToggleQuarantine = async (b: AgrovetBatchRecord) => {
    if (b.status === 'RECALLED') return;
    setSaving(true);
    try {
      const next = b.status === 'QUARANTINED' ? 'ACTIVE' : 'QUARANTINED';
      await agrovetApi.setBatchStatus(b.id, { status: next }, sessionToken);
      onNotify(`Batch ${b.batch_no} marked ${next}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update batch status.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleWriteoffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!writeoffBatchId) {
      onNotify('Select a batch to write off.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await agrovetApi.writeOffBatch(
        writeoffBatchId,
        {
          qty: Math.max(1, Math.trunc(Number(writeoffQty || 1))),
          reason_code: writeoffReason,
        },
        sessionToken
      );
      onNotify(
        `Wrote off ${res.writeoff.qty} units (${fmtKes(res.writeoff.loss_value_minor)}) -> 5105/1210.`,
        'ok'
      );
      setWriteoffBatchId('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch write-off failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleBatchId) {
      onNotify('Select a batch before completing sale.', 'err');
      return;
    }
    const farmer = saleFarmerId ? farmerMap.get(saleFarmerId) : null;
    const custName = saleCustName.trim() || farmer?.full_name || '';
    if (!custName) {
      onNotify('Enter customer name or select a farmer.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await agrovetApi.recordSale(
        {
          batch_id: saleBatchId,
          qty: Math.max(1, Math.trunc(Number(saleQty || 1))),
          unit_price_minor:
            salePriceKes !== '' ? kesToMinorInt(Number(salePriceKes)) : undefined,
          payment_method: saleMethod,
          farmer_id: farmer?.id || undefined,
          customer_name: custName,
          customer_phone: saleCustPhone.trim() || farmer?.phone || undefined,
          customer_id_no: saleCustIdNo.trim() || farmer?.national_id_or_ref || undefined,
          permit_ref_note: salePermitNote.trim() || undefined,
          expected_harvest_date:
            saleMethod === 'seasonal_credit'
              ? saleHarvestDate || farmer?.expected_harvest_date || undefined
              : undefined,
          season_code: saleSeason,
        },
        sessionToken
      );
      onNotify(
        `Sale ${res.sale.sale_no} recorded from batch ${res.sale.batch_no} · ${fmtKes(res.sale.total_minor)}.`,
        'ok'
      );
      setSaleCustName('');
      setSaleCustPhone('');
      setSalePermitNote('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record sale.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleInitiateRecall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recallBatchId || !recallReason.trim()) {
      onNotify('Select batch and enter recall reason.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await agrovetApi.initiateRecall(
        {
          batch_id: recallBatchId,
          recall_reason: recallReason.trim(),
          recall_source: recallSource.trim() || 'SUPPLIER_NOTICE',
        },
        sessionToken
      );
      onNotify(
        `Recall ${res.recall.recall_no} active · Batch ${res.recall.batch_no} blocked & ${res.affected_notifications.length} sale(s) flagged.`,
        'ok'
      );
      setRecallReason('');
      setSelectedRecallId(res.recall.id);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Recall launch failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateNotif = async (
    recallId: string,
    notifId: string,
    status: AgrovetRecallNotifStatus,
    qtyBought: number,
    unitPriceMinor: number
  ) => {
    setSaving(true);
    try {
      const defaultRefundKes = minorToKesDisplay(qtyBought * unitPriceMinor);
      const refundInput = notifRefundKesMap[notifId];
      const refundMinor =
        status === 'RETURNED_REPLACED'
          ? kesToMinorInt(Number(refundInput !== undefined ? refundInput : defaultRefundKes))
          : 0;
      await agrovetApi.updateRecallNotification(
        recallId,
        notifId,
        {
          status,
          returned_qty: status === 'RETURNED_REPLACED' ? qtyBought : 0,
          refund_minor: refundMinor,
        },
        sessionToken
      );
      onNotify(`Updated recall customer trace status -> ${status}.`, 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed updating recall trace.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveFarmer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!farmerName.trim()) {
      onNotify('Farmer full name is required.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await agrovetApi.saveFarmer(
        {
          full_name: farmerName.trim(),
          phone: farmerPhone.trim() || undefined,
          national_id_or_ref: farmerIdRef.trim() || undefined,
          ward_location: farmerWard.trim() || undefined,
          farm_size_acres_x100: Math.round(Number(farmerAcres || 1) * 100),
          primary_crops: farmerCrops.trim() || undefined,
          preferred_season: farmerSeason,
          expected_harvest_date: farmerHarvestDate || undefined,
          credit_limit_minor: kesToMinorInt(Number(farmerCreditLimitKes || 0)),
        },
        sessionToken
      );
      onNotify(`Saved farmer ${res.farmer.full_name} (${res.farmer.farmer_no}).`, 'ok');
      setFarmerName('');
      setFarmerPhone('');
      setFarmerIdRef('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed saving farmer.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleRepayCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayCreditId) {
      onNotify('Select a seasonal credit account.', 'err');
      return;
    }
    const amtMinor = kesToMinorInt(Number(repayAmtKes || 0));
    if (amtMinor <= 0) {
      onNotify('Enter a repayment amount above KES 0.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await agrovetApi.repayCredit(
        repayCreditId,
        {
          amount_minor: amtMinor,
          payment_method: repayMethod,
          payment_reference: repayRef.trim() || undefined,
        },
        sessionToken
      );
      onNotify(
        `Receipt ${res.payment.receipt_no} posted · Remaining balance ${fmtKes(res.credit_balance_minor)}.`,
        'ok'
      );
      setRepayRef('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Seasonal repayment failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleEvaluateCredits = async () => {
    setSaving(true);
    try {
      const res = await agrovetApi.evaluateCredits({}, sessionToken);
      onNotify(
        `Scanned harvest credit schedules: ${res.updated_count} credit(s) transitioned.`,
        'ok'
      );
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to scan harvest credits.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePlantingPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planProductId || !planCrop.trim()) {
      onNotify('Select product and crop for seasonal demand plan.', 'err');
      return;
    }
    setSaving(true);
    try {
      await agrovetApi.savePlantingPlan(
        {
          season_window: planSeasonWindow,
          crop_name: planCrop.trim(),
          target_acres_x100: Math.round(Number(planAcres || 0) * 100),
          product_id: planProductId,
          planned_qty: Math.max(0, Math.trunc(Number(planQty || 0))),
        },
        sessionToken
      );
      onNotify('Seasonal planting demand plan saved.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save planting plan.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await agrovetApi.savePolicy(
        {
          rule_key: polRuleKey,
          value_int: Math.max(0, Math.trunc(Number(polValInt || 0))),
          text_value: polTextVal.trim() || null,
          effective_from: polEffFrom,
          verification_status: polVerStatus,
          notes: polNotes.trim() || undefined,
        },
        sessionToken
      );
      onNotify(`Saved effective-dated rule ${polRuleKey} (${polVerStatus}).`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save policy rule.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const summary = data?.summary;
  const activeRecallNotifications = useMemo(() => {
    if (!data) return [];
    const targetId = selectedRecallId || data.recalls[0]?.id || '';
    if (!targetId) return [];
    return data.recall_notifications.filter((n) => n.recall_id === targetId);
  }, [data, selectedRecallId]);

  const TABS: Array<{ id: AgrovetSubTab; label: string }> = [
    { id: 'products_batches', label: 'Inputs & Batch Lots' },
    { id: 'sales_traceability', label: 'Batch Sales & Traceability' },
    { id: 'recalls', label: 'Recalls & Customer Trace' },
    { id: 'farmers_credit', label: 'Farmers & Harvest Credit' },
    { id: 'seasonal_demand', label: 'Planting-Cycle Demand' },
    { id: 'policies', label: 'Policies & Tax Rules' },
  ];

  const todayStr = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 uppercase tracking-wide">
              <Sprout className="w-3.5 h-3.5" />
              <span>{shopName || 'Agrovet & Farm Inputs'}</span>
              <span>·</span>
              <span>Batch Traceability & Harvest Credit Ledger</span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
              Agrovet Seeds, Fertiliser, Vet Inputs & Seasonal Credit
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {summary && summary.unverified_products_count > 0 && (
              <button
                type="button"
                onClick={() => setSubTab('products_batches')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md whitespace-nowrap hover:bg-amber-100"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{summary.unverified_products_count} Product Reg. Pending</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md whitespace-nowrap hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Flat 4-metric KPI strip */}
        {summary && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4 pt-3 border-t border-slate-200">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-slate-500">
                Batch Stock Valuation (1210)
              </p>
              <p className="text-base font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {fmtKes(summary.stock_value_minor)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                {summary.active_batches_count} active · {summary.near_expiry_batches_count} near-expiry
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-slate-500">
                Recall & Expiry Alerts
              </p>
              <p className="text-base font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {summary.recalled_batches_count} recalled · {summary.expired_batches_count} expired
              </p>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                {summary.pending_recall_notifications_count} customer alerts pending
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-slate-500">
                Farmer Harvest Credit (1125)
              </p>
              <p className="text-base font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {fmtKes(summary.seasonal_credit_outstanding_minor)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                {summary.harvest_due_credits_count} harvest due · {summary.overdue_credits_count} overdue
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-slate-500">
                Traceable Input Sales (4028)
              </p>
              <p className="text-base font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {fmtKes(summary.total_sales_minor)}
              </p>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                {summary.sales_count} batch sales · {summary.farmers_count} farmers
              </p>
            </div>
          </div>
        )}

        {/* Sub-tab Strip */}
        <div className="flex flex-wrap gap-1.5 mt-4 pt-3 border-t border-slate-200">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                subTab === t.id
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Loading State */}
      {loading && !data && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 text-sm text-slate-600">
          Loading Agrovet inventory batches, farmer seasonal credits, and recall records...
        </div>
      )}

      {/* TAB 1: PRODUCTS & BATCH LOTS */}
      {data && subTab === 'products_batches' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Product Form */}
            <Allow need="inventory.adjust"><form
              onSubmit={(e) => void handleSaveProduct(e)}
              className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {editProductId ? 'Update Agricultural Input Product' : 'Register Agricultural Product'}
                </h3>
                {editProductId && (
                  <button
                    type="button"
                    onClick={resetProductForm}
                    className="text-xs text-slate-600 hover:text-slate-900 underline"
                  >
                    New Product
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-2">
                Registration numbers and legality flags start empty. Enter your own verified supplier/regulatory approval details for restricted products or veterinary inputs.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="text-xs text-slate-700">
                  Product Name *
                  <input
                    value={prodName}
                    onChange={(e) => setProdName(e.target.value)}
                    placeholder="e.g. Hybrid Maize Seed 2kg"
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                    disabled={isReadOnlyRole}
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Category
                  <MazeSelect
                    value={prodCategory}
                    onChange={(e) => setProdCategory(e.target.value as AgrovetProductCategory)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    disabled={isReadOnlyRole}
                  >
                    {(Object.keys(CATEGORY_LABELS) as AgrovetProductCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="text-xs text-slate-700">
                  Unit / Pack Label
                  <input
                    value={prodUnit}
                    onChange={(e) => setProdUnit(e.target.value)}
                    placeholder="e.g. 2kg bag / 50kg bag / 100ml vial"
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                    disabled={isReadOnlyRole}
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Manufacturer / Brand
                  <input
                    value={prodBrand}
                    onChange={(e) => setProdBrand(e.target.value)}
                    placeholder="Optional supplier/brand"
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                    disabled={isReadOnlyRole}
                  />
                </label>
              </div>

              {/* Conditional Seed Variety Fields */}
              {prodCategory === 'SEED' && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200">
                  <label className="text-xs text-slate-700">
                    Crop
                    <input
                      value={seedCrop}
                      onChange={(e) => setSeedCrop(e.target.value)}
                      placeholder="Maize / Beans / Tomato"
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Variety Code
                    <input
                      value={seedVariety}
                      onChange={(e) => setSeedVariety(e.target.value)}
                      placeholder="Variety"
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Altitude Zone
                    <MazeSelect
                      value={seedAltitude}
                      onChange={(e) => setSeedAltitude(e.target.value as AgrovetSeedAltitudeZone)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="HIGHLAND">Highland</option>
                      <option value="MID_ALTITUDE">Mid-Altitude</option>
                      <option value="DRYLAND">Dryland</option>
                      <option value="COASTAL">Coastal</option>
                      <option value="UNIVERSAL">Universal</option>
                    </MazeSelect>
                  </label>
                  <label className="text-xs text-slate-700">
                    Maturity (Days)
                    <input
                      type="number"
                      min="1"
                      value={seedMaturityDays}
                      onChange={(e) => setSeedMaturityDays(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Germination %
                    <input
                      type="number"
                      min="1"
                      max="100"
                      value={seedGermPct}
                      onChange={(e) => setSeedGermPct(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Seed Rate (kg/acre)
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={seedRateKgAcre}
                      onChange={(e) => setSeedRateKgAcre(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                </div>
              )}

              {/* Conditional Fertiliser Specs */}
              {prodCategory === 'FERTILIZER' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200">
                  <label className="text-xs text-slate-700">
                    NPK Ratio
                    <input
                      value={fertNpk}
                      onChange={(e) => setFertNpk(e.target.value)}
                      placeholder="e.g. 18-46-0"
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Form
                    <MazeSelect
                      value={fertForm}
                      onChange={(e) => setFertForm(e.target.value as AgrovetFertiliserForm)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="GRANULAR">Granular</option>
                      <option value="FOLIAR_LIQUID">Foliar Liquid</option>
                      <option value="WATER_SOLUBLE">Water Soluble</option>
                      <option value="ORGANIC">Organic</option>
                    </MazeSelect>
                  </label>
                  <label className="text-xs text-slate-700">
                    Bag Weight (kg)
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={fertBagKg}
                      onChange={(e) => setFertBagKg(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Stage
                    <MazeSelect
                      value={fertStage}
                      onChange={(e) => setFertStage(e.target.value as AgrovetFertiliserStage)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="PLANTING">Planting</option>
                      <option value="TOP_DRESSING">Top-Dressing</option>
                      <option value="FOLIAR_BLOOM">Foliar / Bloom</option>
                      <option value="ALL_STAGE">All Stage</option>
                    </MazeSelect>
                  </label>
                </div>
              )}

              {/* Storage, Season & User-Supplied Registration */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200">
                <label className="text-xs text-slate-700">
                  Storage Condition
                  <MazeSelect
                    value={prodStorageCond}
                    onChange={(e) =>
                      setProdStorageCond(e.target.value as AgrovetStorageCondition)
                    }
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    {(Object.keys(STORAGE_LABELS) as AgrovetStorageCondition[]).map((st) => (
                      <option key={st} value={st}>
                        {STORAGE_LABELS[st]}
                      </option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="text-xs text-slate-700">
                  Planting Window
                  <MazeSelect
                    value={prodSeason}
                    onChange={(e) => setProdSeason(e.target.value as AgrovetSeasonWindow)}
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    {(Object.keys(SEASON_LABELS) as AgrovetSeasonWindow[]).map((sw) => (
                      <option key={sw} value={sw}>
                        {SEASON_LABELS[sw]}
                      </option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="text-xs text-slate-700">
                  Active Ingredient / Note
                  <input
                    value={prodActiveIng}
                    onChange={(e) => setProdActiveIng(e.target.value)}
                    placeholder="Optional"
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200">
                <label className="text-xs text-slate-700">
                  Reg. Body (User Entered)
                  <input
                    value={prodRegBody}
                    onChange={(e) => setProdRegBody(e.target.value)}
                    placeholder="Leave blank if unentered"
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Reg. Number (User Entered)
                  <input
                    value={prodRegNo}
                    onChange={(e) => setProdRegNo(e.target.value)}
                    placeholder="Empty until verified"
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Legality Status
                  <MazeSelect
                    value={prodLegality}
                    onChange={(e) => setProdLegality(e.target.value as AgrovetLegalityStatus)}
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="UNVERIFIED">Unverified</option>
                    <option value="USER_DECLARED_PERMITTED">User Declared Permitted</option>
                    <option value="RESTRICTED_USER_FLAGGED">Restricted (User Flagged)</option>
                  </MazeSelect>
                </label>
                <label className="text-xs text-slate-700">
                  Verification Status
                  <MazeSelect
                    value={prodVerification}
                    onChange={(e) =>
                      setProdVerification(e.target.value as AgrovetVerificationStatus)
                    }
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                    <option value="VERIFIED">VERIFIED</option>
                  </MazeSelect>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 pt-1">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={prodRestricted}
                    onChange={(e) => setProdRestricted(e.target.checked)}
                  />
                  <span>Restricted Input Flag</span>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={prodPermitReq}
                    onChange={(e) => setProdPermitReq(e.target.checked)}
                  />
                  <span>Require Buyer ID / Permit Note on Sale</span>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={prodApplyVat}
                    onChange={(e) => setProdApplyVat(e.target.checked)}
                  />
                  <span>Apply Policy VAT</span>
                </label>
              </div>

              {(prodRestricted || prodPermitReq) && (
                <label className="block text-xs text-slate-700">
                  Restriction / Withdrawal Note
                  <input
                    value={prodRestrictionNote}
                    onChange={(e) => setProdRestrictionNote(e.target.value)}
                    placeholder="e.g. Record buyer National ID & protective handling advice"
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </label>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="text-xs text-slate-700">
                  Default Cost (KES)
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={prodCostKes}
                    onChange={(e) => setProdCostKes(e.target.value)}
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Default Price (KES)
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={prodPriceKes}
                    onChange={(e) => setProdPriceKes(e.target.value)}
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Reorder Qty
                  <input
                    type="number"
                    min="0"
                    value={prodReorderQty}
                    onChange={(e) => setProdReorderQty(e.target.value)}
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{editProductId ? 'Update Product' : 'Save Agricultural Product'}</span>
              </button>
            </form></Allow>

            {/* Batch Intake + Write-off Panel */}
            <div className="space-y-4">
              <Allow need="inventory.adjust"><form
                onSubmit={(e) => void handleReceiveBatch(e)}
                className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
              >
                <h3 className="text-sm font-semibold text-slate-900">
                  Receive Batch / Lot Intake (Dr 1210 Agrovet Inventory)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="text-xs text-slate-700 sm:col-span-2">
                    Agricultural Product *
                    <MazeSelect
                      value={batProductId}
                      onChange={(e) => setBatProductId(e.target.value)}
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                      disabled={isReadOnlyRole}
                    >
                      <option value="">-- Select Product --</option>
                      {data.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.product_code} · {p.product_name} ({p.unit_name})
                        </option>
                      ))}
                    </MazeSelect>
                  </label>
                  <label className="text-xs text-slate-700">
                    Batch Number *
                    <input
                      value={batNo}
                      onChange={(e) => setBatNo(e.target.value)}
                      placeholder="e.g. MZ-2026-B01"
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Lot Number
                    <input
                      value={batLotNo}
                      onChange={(e) => setBatLotNo(e.target.value)}
                      placeholder="e.g. LOT-88"
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Manufacture Date
                    <input
                      type="date"
                      value={batMfgDate}
                      onChange={(e) => setBatMfgDate(e.target.value)}
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Expiry Date *
                    <input
                      type="date"
                      value={batExpiryDate}
                      onChange={(e) => setBatExpiryDate(e.target.value)}
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Supplier
                    <input
                      value={batSupplier}
                      onChange={(e) => setBatSupplier(e.target.value)}
                      placeholder="Distributor / Depot"
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Storage Bay / Fridge Location
                    <input
                      value={batStorageLoc}
                      onChange={(e) => setBatStorageLoc(e.target.value)}
                      placeholder="e.g. Pallet B2 / Vaccine Fridge 1"
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <label className="text-xs text-slate-700">
                    Quantity *
                    <input
                      type="number"
                      min="1"
                      value={batQty}
                      onChange={(e) => setBatQty(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Unit Cost (KES)
                    <input
                      type="number"
                      min="0"
                      value={batCostKes}
                      onChange={(e) => setBatCostKes(e.target.value)}
                      placeholder="Default"
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Sell Price (KES)
                    <input
                      type="number"
                      min="0"
                      value={batPriceKes}
                      onChange={(e) => setBatPriceKes(e.target.value)}
                      placeholder="Default"
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Settlement
                    <MazeSelect
                      value={batMethod}
                      onChange={(e) =>
                        setBatMethod(e.target.value as AgrovetIntakePaymentMethod)
                      }
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="mpesa">M-Pesa</option>
                      <option value="bank">Bank</option>
                      <option value="cash">Cash</option>
                      <option value="credit">Supplier Credit (2010)</option>
                    </MazeSelect>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>Receive Batch into Stock</span>
                </button>
              </form></Allow>

              {/* Batch Expiry / Spoilage Write-Off Form */}
              <Allow need="inventory.adjust"><form
                onSubmit={(e) => void handleWriteoffSubmit(e)}
                className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5"
              >
                <h3 className="text-sm font-semibold text-slate-900">
                  Batch Expiry / Spoilage / Disposal Write-Off (Dr 5105 / Cr 1210)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="text-xs text-slate-700">
                    Batch
                    <MazeSelect
                      value={writeoffBatchId}
                      onChange={(e) => setWriteoffBatchId(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="">-- Select Batch --</option>
                      {data.batches
                        .filter((b) => b.remaining_qty > 0)
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.batch_no} ({b.remaining_qty} left · {b.status})
                          </option>
                        ))}
                    </MazeSelect>
                  </label>
                  <label className="text-xs text-slate-700">
                    Qty to Write Off
                    <input
                      type="number"
                      min="1"
                      value={writeoffQty}
                      onChange={(e) => setWriteoffQty(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </label>
                  <label className="text-xs text-slate-700">
                    Reason
                    <MazeSelect
                      value={writeoffReason}
                      onChange={(e) =>
                        setWriteoffReason(e.target.value as AgrovetWriteoffReason)
                      }
                      className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="EXPIRED">Expired</option>
                      <option value="DAMAGED">Damaged</option>
                      <option value="RECALLED_DISPOSAL">Recalled Disposal</option>
                      <option value="COLD_CHAIN_FAILURE">Cold-Chain Failure</option>
                    </MazeSelect>
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole || !writeoffBatchId}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 disabled:opacity-50"
                >
                  <span>Post Write-Off Journal</span>
                </button>
              </form></Allow>
            </div>
          </div>

          {/* Product Catalogue Table */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Agricultural Inputs Catalogue ({filteredProducts.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Search name, NPK, variety, reg no..."
                    className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded w-56"
                  />
                </div>
                <MazeSelect
                  value={catalogCatFilter}
                  onChange={(e) =>
                    setCatalogCatFilter(e.target.value as 'ALL' | AgrovetProductCategory)
                  }
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="ALL">All Categories</option>
                  {(Object.keys(CATEGORY_LABELS) as AgrovetProductCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </MazeSelect>
              </div>
            </div>

            {filteredProducts.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No agricultural products match the current filter. Register a seed, fertiliser, agrochemical, or veterinary product above.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                      <th className="py-2 pr-3">Product</th>
                      <th className="py-2 pr-3">Specifications & Storage</th>
                      <th className="py-2 pr-3">Registration / Restriction (User-Supplied)</th>
                      <th className="py-2 pr-3 text-right">Sell Price</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProducts.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{p.product_name}</div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {p.product_code} · {CATEGORY_LABELS[p.category]} · {p.unit_name}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          {p.category === 'SEED' && (
                            <div className="font-mono text-[11px]">
                              {p.seed_crop || 'Crop'} {p.seed_variety || ''} ·{' '}
                              {p.seed_maturity_days ? `${p.seed_maturity_days}d` : 'Maturity -'} ·{' '}
                              {p.seed_germination_pct ? `${p.seed_germination_pct}% germ` : ''} ·{' '}
                              {(p.seed_rate_kg_per_acre_x100 || 0) / 100} kg/acre
                            </div>
                          )}
                          {p.category === 'FERTILIZER' && (
                            <div className="font-mono text-[11px]">
                              NPK {p.npk_ratio || 'N/A'} · {p.fertiliser_form || 'Form -'} ·{' '}
                              {(p.bag_weight_kg_x100 || 0) / 100} kg bag ·{' '}
                              {p.application_stage || ''}
                            </div>
                          )}
                          {p.category !== 'SEED' && p.category !== 'FERTILIZER' && (
                            <div className="text-[11px]">
                              {p.active_ingredient || p.target_species_or_crop || 'Standard input'}
                            </div>
                          )}
                          <div className="text-[11px] text-slate-500">
                            {STORAGE_LABELS[p.storage_condition]} · {SEASON_LABELS[p.preferred_season]}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-1.5">
                            {p.verification_status === 'VERIFIED' ? (
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                            ) : (
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                            )}
                            <span className="font-mono text-[11px] text-slate-800">
                              {p.registration_no
                                ? `${p.registration_body ? `${p.registration_body} ` : ''}${p.registration_no}`
                                : 'No Reg. Entered'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {p.legality_status}
                            {Number(p.restricted_flag) === 1 ? ' · RESTRICTED' : ''}
                            {Number(p.permit_required) === 1 ? ' · PERMIT REQ.' : ''}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-900">
                          {fmtKes(p.default_price_minor)}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => loadProductIntoForm(p)}
                            className="px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                          >
                            Edit / Verify
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* FEFO Batch & Lot Ledger */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Batch & Lot Register — FEFO & Recall Locks ({filteredBatches.length})
              </h3>
              <MazeSelect
                value={batchStatusFilter}
                onChange={(e) => setBatchStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="NEAR_EXPIRY">Near Expiry</option>
                <option value="EXPIRED">Expired</option>
                <option value="RECALLED">Recalled (Blocked)</option>
                <option value="QUARANTINED">Quarantined (Blocked)</option>
                <option value="EXHAUSTED">Exhausted</option>
              </MazeSelect>
            </div>

            {filteredBatches.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No batches recorded yet. Receive a batch above to begin lot-level expiry and recall traceability.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                      <th className="py-2 pr-3">Batch / Lot</th>
                      <th className="py-2 pr-3">Product & Storage</th>
                      <th className="py-2 pr-3">Expiry</th>
                      <th className="py-2 pr-3 text-right">Remaining / Init</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredBatches.map((b) => {
                      const prod = productMap.get(b.product_id);
                      const daysLeft = diffDaysIso(todayStr, b.expiry_date);
                      return (
                        <tr key={b.id} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3 font-mono tabular-nums">
                            <div className="font-semibold text-slate-900">{b.batch_no}</div>
                            <div className="text-[11px] text-slate-500">
                              {b.lot_no || 'No lot'} · Rcvd {b.received_date}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-900">
                              {prod?.product_name || b.product_id}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {STORAGE_LABELS[b.storage_condition]}
                              {b.storage_location ? ` · ${b.storage_location}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums">
                            <div>{b.expiry_date}</div>
                            <div className="text-[11px] text-slate-500">
                              {daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d left`}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                            <span className="font-semibold text-slate-900">{b.remaining_qty}</span>
                            <span className="text-slate-400"> / {b.initial_qty}</span>
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-medium ${
                                b.status === 'RECALLED' || b.status === 'EXPIRED'
                                  ? 'text-rose-700'
                                  : b.status === 'NEAR_EXPIRY' || b.status === 'QUARANTINED'
                                    ? 'text-amber-700'
                                    : b.status === 'ACTIVE'
                                      ? 'text-emerald-700'
                                      : 'text-slate-500'
                              }`}
                            >
                              {b.status === 'RECALLED' && <Lock className="w-3 h-3" />}
                              {b.status === 'EXPIRED' && <Ban className="w-3 h-3" />}
                              {b.status === 'ACTIVE' && <CheckCircle2 className="w-3 h-3" />}
                              <span>{b.status}</span>
                            </span>
                          </td>
                          <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                            {b.status !== 'RECALLED' && !isReadOnlyRole && (
                              <>
                                <Allow need="inventory.adjust"><button
                                  type="button"
                                  onClick={() => void handleBatchToggleQuarantine(b)}
                                  className="px-2 py-1 text-[11px] border border-slate-300 rounded hover:bg-slate-100"
                                >
                                  {b.status === 'QUARANTINED' ? 'Release' : 'Quarantine'}
                                </button></Allow>
                                <Allow need="inventory.adjust"><button
                                  type="button"
                                  onClick={() => {
                                    setRecallBatchId(b.id);
                                    setSubTab('recalls');
                                  }}
                                  className="px-2 py-1 text-[11px] text-rose-700 border border-rose-200 bg-rose-50 rounded hover:bg-rose-100"
                                >
                                  Recall
                                </button></Allow>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: BATCH-TO-CUSTOMER SALES & TRACEABILITY */}
      {data && subTab === 'sales_traceability' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <Allow need="sales.create"><form
            onSubmit={(e) => void handleRecordSale(e)}
            className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              Batch-to-Customer Counter Sale (Traceable)
            </h3>

            <label className="block text-xs text-slate-700">
              Select Batch / Lot (FEFO Sorted) *
              <MazeSelect
                value={saleBatchId}
                onChange={(e) => {
                  setSaleBatchId(e.target.value);
                  const b = batchMap.get(e.target.value);
                  if (b) {
                    setSalePriceKes(String(minorToKesDisplay(b.unit_price_minor)));
                  }
                }}
                className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              >
                <option value="">-- Choose Batch --</option>
                {data.batches.map((b) => {
                  const prod = productMap.get(b.product_id);
                  return (
                    <option key={b.id} value={b.id}>
                      {b.batch_no} · {prod?.product_name || 'Item'} · Exp {b.expiry_date} · Qty {b.remaining_qty} [{b.status}]
                    </option>
                  );
                })}
              </MazeSelect>
            </label>

            {isSelectedBatchBlocked && selectedBatchForSale && (
              <div className="p-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded flex items-start gap-2">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Sale blocked: Batch <strong className="font-mono">{selectedBatchForSale.batch_no}</strong> is{' '}
                  <strong>{selectedBatchForSale.status}</strong> and cannot be sold.
                </span>
              </div>
            )}

            {isSelectedProductRestricted && selectedProductForSale && (
              <div className="p-2.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Restricted input ({selectedProductForSale.product_name}). Record buyer National ID or permit/prescription note before sale.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="text-xs text-slate-700 sm:col-span-2">
                Linked Farmer Customer (Required for Seasonal Credit)
                <MazeSelect
                  value={saleFarmerId}
                  onChange={(e) => {
                    setSaleFarmerId(e.target.value);
                    const f = farmerMap.get(e.target.value);
                    if (f) {
                      setSaleCustName(f.full_name);
                      setSaleCustPhone(f.phone || '');
                      setSaleCustIdNo(f.national_id_or_ref || '');
                      if (f.expected_harvest_date) setSaleHarvestDate(f.expected_harvest_date);
                      setSaleSeason(f.preferred_season);
                    }
                  }}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="">Walk-in / Unregistered Buyer</option>
                  {data.farmers.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.farmer_no} · {f.full_name} (Bal {fmtKes(f.outstanding_credit_minor)} / Limit {fmtKes(f.credit_limit_minor)})
                    </option>
                  ))}
                </MazeSelect>
              </label>

              <label className="text-xs text-slate-700">
                Customer Name *
                <input
                  value={saleCustName}
                  onChange={(e) => setSaleCustName(e.target.value)}
                  placeholder="Buyer / Farmer Name"
                  className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                />
              </label>
              <label className="text-xs text-slate-700">
                Phone (for Recall Trace)
                <input
                  value={saleCustPhone}
                  onChange={(e) => setSaleCustPhone(e.target.value)}
                  placeholder="07xx xxx xxx"
                  className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="text-xs text-slate-700">
                Buyer ID / Ref
                <input
                  value={saleCustIdNo}
                  onChange={(e) => setSaleCustIdNo(e.target.value)}
                  placeholder="National ID / Farmer ID"
                  className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="text-xs text-slate-700">
                Permit / Prescription Note
                <input
                  value={salePermitNote}
                  onChange={(e) => setSalePermitNote(e.target.value)}
                  placeholder={isSelectedProductRestricted ? 'Required for restricted item' : 'Optional'}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <label className="text-xs text-slate-700">
                Qty *
                <input
                  type="number"
                  min="1"
                  value={saleQty}
                  onChange={(e) => setSaleQty(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="text-xs text-slate-700">
                Unit Price (KES)
                <input
                  type="number"
                  min="0"
                  value={salePriceKes}
                  onChange={(e) => setSalePriceKes(e.target.value)}
                  placeholder="Batch price"
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="text-xs text-slate-700">
                Payment
                <MazeSelect
                  value={saleMethod}
                  onChange={(e) => setSaleMethod(e.target.value as AgrovetSalePaymentMethod)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank</option>
                  <option value="seasonal_credit">Seasonal Credit (1125)</option>
                </MazeSelect>
              </label>
              <label className="text-xs text-slate-700">
                Planting Season
                <MazeSelect
                  value={saleSeason}
                  onChange={(e) => setSaleSeason(e.target.value as AgrovetSeasonWindow)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  {(Object.keys(SEASON_LABELS) as AgrovetSeasonWindow[]).map((sw) => (
                    <option key={sw} value={sw}>
                      {SEASON_LABELS[sw]}
                    </option>
                  ))}
                </MazeSelect>
              </label>
            </div>

            {saleMethod === 'seasonal_credit' && (
              <label className="block text-xs text-slate-700">
                Expected Harvest Settlement Date *
                <input
                  type="date"
                  value={saleHarvestDate}
                  onChange={(e) => setSaleHarvestDate(e.target.value)}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
            )}

            <button
              type="submit"
              disabled={saving || isReadOnlyRole || isSelectedBatchBlocked}
              className="w-full py-2 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50"
            >
              Complete Traceable Batch Sale
            </button>
          </form></Allow>

          {/* Sales Traceability Table */}
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Batch-to-Customer Traceability Ledger ({filteredSales.length})
              </h3>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  value={traceSearch}
                  onChange={(e) => setTraceSearch(e.target.value)}
                  placeholder="Filter by batch, customer, phone..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded w-60"
                />
              </div>
            </div>

            {filteredSales.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No batch sales recorded yet. Every sale links a batch/lot to the customer so recalls trace buyers instantly.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                      <th className="py-2 pr-3">Sale & Date</th>
                      <th className="py-2 pr-3">Batch / Product</th>
                      <th className="py-2 pr-3">Buyer Traceability</th>
                      <th className="py-2 pr-3 text-right">Qty</th>
                      <th className="py-2 pr-3 text-right">Total</th>
                      <th className="py-2">Settlement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSales.map((s) => {
                      const prod = productMap.get(s.product_id);
                      return (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3 font-mono tabular-nums">
                            <div className="font-medium text-slate-900">{s.sale_no}</div>
                            <div className="text-[11px] text-slate-500">{s.sale_date}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-mono font-semibold text-slate-900">
                              {s.batch_no} {s.lot_no ? `/ ${s.lot_no}` : ''}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {prod?.product_name || s.product_id}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-900">{s.customer_name}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {s.customer_phone || 'No phone'}
                              {s.permit_ref_note ? ` · Permit: ${s.permit_ref_note}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                            {s.qty}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-medium text-slate-900">
                            {fmtKes(s.total_minor)}
                          </td>
                          <td className="py-2.5 text-xs text-slate-700 font-mono uppercase">
                            {s.payment_method}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: RECALL MANAGEMENT & AFFECTED CUSTOMER LIST */}
      {data && subTab === 'recalls' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <Allow need="inventory.adjust"><form
            onSubmit={(e) => void handleInitiateRecall(e)}
            className="xl:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              Launch Batch Recall & Block Sales
            </h3>
            <p className="text-xs text-slate-600">
              Launching a recall locks the batch as <strong className="font-mono">RECALLED</strong>, blocks all future POS sales, and compiles the affected customer list automatically.
            </p>
            <label className="block text-xs text-slate-700">
              Batch to Recall *
              <MazeSelect
                value={recallBatchId}
                onChange={(e) => setRecallBatchId(e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              >
                <option value="">-- Select Batch --</option>
                {data.batches
                  .filter((b) => b.status !== 'RECALLED')
                  .map((b) => {
                    const p = productMap.get(b.product_id);
                    return (
                      <option key={b.id} value={b.id}>
                        {b.batch_no} · {p?.product_name || 'Item'} ({b.remaining_qty} on hand)
                      </option>
                    );
                  })}
              </MazeSelect>
            </label>
            <label className="block text-xs text-slate-700">
              Notice Source
              <input
                value={recallSource}
                onChange={(e) => setRecallSource(e.target.value)}
                placeholder="SUPPLIER_NOTICE / LAB_TEST / CUSTOMER_REPORT"
                className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
              />
            </label>
            <label className="block text-xs text-slate-700">
              Recall Reason *
              <textarea
                rows={3}
                value={recallReason}
                onChange={(e) => setRecallReason(e.target.value)}
                placeholder="Describe contamination, low germination, mislabeling, or supplier notice"
                className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
              />
            </label>
            <button
              type="submit"
              disabled={saving || isReadOnlyRole || !recallBatchId}
              className="w-full py-2 text-xs font-medium text-white bg-rose-700 rounded-md hover:bg-rose-800 disabled:opacity-50"
            >
              Confirm Recall & Block Batch
            </button>
          </form></Allow>

          <div className="xl:col-span-8 space-y-4">
            {/* Active / Past Recalls List */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Batch Recall Events ({data.recalls.length})
              </h3>
              {data.recalls.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No recalls initiated.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                        <th className="py-2 pr-3">Recall No</th>
                        <th className="py-2 pr-3">Batch</th>
                        <th className="py-2 pr-3">Reason & Source</th>
                        <th className="py-2 pr-3 text-right">Affected Buyers</th>
                        <th className="py-2 pr-3 text-right">Qty Sold</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.recalls.map((r) => (
                        <tr
                          key={r.id}
                          onClick={() => setSelectedRecallId(r.id)}
                          className={`cursor-pointer ${
                            selectedRecallId === r.id ? 'bg-slate-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                            {r.recall_no}
                            <div className="text-[11px] text-slate-500">{r.recall_date}</div>
                          </td>
                          <td className="py-2.5 pr-3 font-mono font-semibold text-rose-700">
                            {r.batch_no}
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="text-slate-900">{r.recall_reason}</div>
                            <div className="text-[11px] text-slate-500">{r.recall_source}</div>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                            {r.affected_customers_count}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                            {r.affected_qty}
                          </td>
                          <td className="py-2.5 font-mono text-xs font-medium text-slate-800">
                            {r.status}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Affected Customer Notifications Table */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Affected Customers Requiring Notification & Return ({activeRecallNotifications.length})
              </h3>
              {activeRecallNotifications.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No customer sales recorded against the selected recalled batch.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                        <th className="py-2 pr-3">Customer / Farmer</th>
                        <th className="py-2 pr-3">Phone</th>
                        <th className="py-2 pr-3 text-right">Qty Bought</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Refund (KES)</th>
                        <th className="py-2 text-right">Trace Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeRecallNotifications.map((n) => {
                        const batch = data.batches.find(
                          (b) => b.recall_id === n.recall_id
                        );
                        const defaultRefundKes = minorToKesDisplay(
                          n.qty_bought * (batch?.unit_price_minor || 0)
                        );
                        return (
                          <tr key={n.id}>
                            <td className="py-2.5 pr-3 font-medium text-slate-900">
                              {n.customer_name}
                              <div className="text-[11px] text-slate-500">{n.notes}</div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-700">
                              {n.customer_phone || '-'}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                              {n.qty_bought}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-xs">{n.status}</td>
                            <td className="py-2.5 pr-3">
                              <input
                                type="number"
                                min="0"
                                value={
                                  notifRefundKesMap[n.id] !== undefined
                                    ? notifRefundKesMap[n.id]
                                    : String(defaultRefundKes)
                                }
                                onChange={(e) =>
                                  setNotifRefundKesMap((prev) => ({
                                    ...prev,
                                    [n.id]: e.target.value,
                                  }))
                                }
                                className="w-24 px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                              />
                            </td>
                            <td className="py-2.5 text-right space-x-1 whitespace-nowrap">
                              {!isReadOnlyRole && n.status !== 'RETURNED_REPLACED' && (
                                <>
                                  <Allow need="inventory.adjust"><button
                                    type="button"
                                    onClick={() =>
                                      void handleUpdateNotif(
                                        n.recall_id,
                                        n.id,
                                        'CONTACTED',
                                        n.qty_bought,
                                        batch?.unit_price_minor || 0
                                      )
                                    }
                                    className="px-2 py-1 text-[11px] border border-slate-300 rounded hover:bg-slate-100"
                                  >
                                    Contacted
                                  </button></Allow>
                                  <Allow need="inventory.adjust"><button
                                    type="button"
                                    onClick={() =>
                                      void handleUpdateNotif(
                                        n.recall_id,
                                        n.id,
                                        'RETURNED_REPLACED',
                                        n.qty_bought,
                                        batch?.unit_price_minor || 0
                                      )
                                    }
                                    className="px-2 py-1 text-[11px] text-emerald-700 border border-emerald-200 bg-emerald-50 rounded hover:bg-emerald-100"
                                  >
                                    Returned & Refund
                                  </button></Allow>
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: FARMERS & HARVEST CREDIT */}
      {data && subTab === 'farmers_credit' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Farmer Form */}
            <Allow need="sales.create"><form
              onSubmit={(e) => void handleSaveFarmer(e)}
              className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
            >
              <h3 className="text-sm font-semibold text-slate-900">
                Register Farmer Customer & Harvest Credit Line
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="text-xs text-slate-700">
                  Farmer Full Name *
                  <input
                    value={farmerName}
                    onChange={(e) => setFarmerName(e.target.value)}
                    placeholder="e.g. Mary Wanjiku"
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Phone Number
                  <input
                    value={farmerPhone}
                    onChange={(e) => setFarmerPhone(e.target.value)}
                    placeholder="07xx xxx xxx"
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  National ID / Member Ref
                  <input
                    value={farmerIdRef}
                    onChange={(e) => setFarmerIdRef(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Ward / Village
                  <input
                    value={farmerWard}
                    onChange={(e) => setFarmerWard(e.target.value)}
                    placeholder="e.g. Gilgil / Molo"
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Farm Size (Acres)
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    value={farmerAcres}
                    onChange={(e) => setFarmerAcres(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Primary Crops
                  <input
                    value={farmerCrops}
                    onChange={(e) => setFarmerCrops(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Preferred Planting Window
                  <MazeSelect
                    value={farmerSeason}
                    onChange={(e) => setFarmerSeason(e.target.value as AgrovetSeasonWindow)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    {(Object.keys(SEASON_LABELS) as AgrovetSeasonWindow[]).map((sw) => (
                      <option key={sw} value={sw}>
                        {SEASON_LABELS[sw]}
                      </option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="text-xs text-slate-700">
                  Expected Harvest Date
                  <input
                    type="date"
                    value={farmerHarvestDate}
                    onChange={(e) => setFarmerHarvestDate(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700 sm:col-span-2">
                  Seasonal Credit Limit (KES)
                  <input
                    type="number"
                    min="0"
                    value={farmerCreditLimitKes}
                    onChange={(e) => setFarmerCreditLimitKes(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Save Farmer Profile</span>
              </button>
            </form></Allow>

            {/* Seasonal Credit Repayment Form */}
            <Allow need="sales.create"><form
              onSubmit={(e) => void handleRepayCredit(e)}
              className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Seasonal Harvest Credit Settlement (Cr 1125)
                </h3>
                <Allow need="reports.view"><button
                  type="button"
                  onClick={() => void handleEvaluateCredits()}
                  disabled={saving}
                  className="px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap"
                >
                  Scan Harvest Due Dates
                </button></Allow>
              </div>
              <label className="block text-xs text-slate-700">
                Open Harvest Credit Account
                <MazeSelect
                  value={repayCreditId}
                  onChange={(e) => {
                    setRepayCreditId(e.target.value);
                    const c = data.seasonal_credits.find((x) => x.id === e.target.value);
                    if (c) setRepayAmtKes(String(minorToKesDisplay(c.balance_minor)));
                  }}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="">-- Select Credit --</option>
                  {data.seasonal_credits
                    .filter((c) => c.balance_minor > 0)
                    .map((c) => {
                      const f = farmerMap.get(c.farmer_id);
                      return (
                        <option key={c.id} value={c.id}>
                          {c.credit_no} · {f?.full_name || c.farmer_id} · Bal {fmtKes(c.balance_minor)} · Harvest {c.expected_harvest_date} [{c.status}]
                        </option>
                      );
                    })}
                </MazeSelect>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="text-xs text-slate-700">
                  Repayment Amount (KES)
                  <input
                    type="number"
                    min="1"
                    value={repayAmtKes}
                    onChange={(e) => setRepayAmtKes(e.target.value)}
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="text-xs text-slate-700">
                  Method
                  <MazeSelect
                    value={repayMethod}
                    onChange={(e) => setRepayMethod(e.target.value as AgrovetCashMethod)}
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="mpesa">M-Pesa</option>
                    <option value="cash">Cash</option>
                    <option value="bank">Bank / Co-op Deductions</option>
                  </MazeSelect>
                </label>
                <label className="text-xs text-slate-700">
                  Reference
                  <input
                    value={repayRef}
                    onChange={(e) => setRepayRef(e.target.value)}
                    placeholder="M-Pesa ref / Slip"
                    className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole || !repayCreditId}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
              >
                <span>Post Harvest Credit Repayment</span>
              </button>
            </form></Allow>
          </div>

          {/* Seasonal Credits Table */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Seasonal Credit Schedule Tied to Harvest Dates ({data.seasonal_credits.length})
            </h3>
            {data.seasonal_credits.length === 0 ? (
              <p className="text-xs text-slate-500">
                No seasonal harvest credits issued yet. Choose Seasonal Credit when recording a farmer input sale.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                      <th className="py-2 pr-3">Credit No</th>
                      <th className="py-2 pr-3">Farmer & Crop</th>
                      <th className="py-2 pr-3">Harvest Date / Due</th>
                      <th className="py-2 pr-3 text-right">Principal</th>
                      <th className="py-2 pr-3 text-right">Balance</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.seasonal_credits.map((c) => {
                      const f = farmerMap.get(c.farmer_id);
                      return (
                        <tr key={c.id}>
                          <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                            {c.credit_no}
                            <div className="text-[11px] text-slate-500">{c.issue_date}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-900">
                              {f?.full_name || c.farmer_id}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {c.crop_name || f?.primary_crops || '-'} · {SEASON_LABELS[c.season_code]}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums">
                            <div>Harvest {c.expected_harvest_date}</div>
                            <div className="text-[11px] text-slate-500">Due {c.due_date}</div>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                            {fmtKes(c.principal_minor)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {fmtKes(c.balance_minor)}
                          </td>
                          <td className="py-2.5 font-mono text-xs font-medium">
                            <span
                              className={
                                c.status === 'OVERDUE'
                                  ? 'text-rose-700'
                                  : c.status === 'HARVEST_DUE'
                                    ? 'text-amber-700'
                                    : c.status === 'SETTLED'
                                      ? 'text-emerald-700'
                                      : 'text-slate-800'
                              }
                            >
                              {c.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Farmers Directory */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Registered Farmers ({data.farmers.length})
            </h3>
            {data.farmers.length === 0 ? (
              <p className="text-xs text-slate-500">No farmers registered yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                      <th className="py-2 pr-3">Farmer</th>
                      <th className="py-2 pr-3">Acreage & Crops</th>
                      <th className="py-2 pr-3">Window / Harvest</th>
                      <th className="py-2 pr-3 text-right">Credit Limit</th>
                      <th className="py-2 text-right">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.farmers.map((f) => (
                      <tr key={f.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{f.full_name}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {f.farmer_no} · {f.phone || 'No phone'} · {f.ward_location || '-'}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-mono text-slate-900">
                            {(f.farm_size_acres_x100 / 100).toFixed(2)} acres
                          </div>
                          <div className="text-[11px] text-slate-500">{f.primary_crops || '-'}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700">
                          <div>{SEASON_LABELS[f.preferred_season]}</div>
                          <div>Harvest {f.expected_harvest_date || 'Unset'}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                          {fmtKes(f.credit_limit_minor)}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {fmtKes(f.outstanding_credit_minor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: SEASONAL PLANTING-CYCLE DEMAND */}
      {data && subTab === 'seasonal_demand' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Seasonal Planting-Cycle Demand & Restock Matrix
                </h3>
                <p className="text-xs text-slate-600">
                  Combines registered farmer acreage × seed/fertiliser dosage, planting plans, historical seasonal sales, and policy safety buffer ({(data.resolved_policy.seasonal_demand_safety_buffer_bps / 100).toFixed(1)}%).
                </p>
              </div>
              <MazeSelect
                value={seasonFilter}
                onChange={(e) =>
                  setSeasonFilter(e.target.value as 'ALL' | AgrovetSeasonWindow)
                }
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              >
                <option value="ALL">All Planting Windows</option>
                {(Object.keys(SEASON_LABELS) as AgrovetSeasonWindow[]).map((sw) => (
                  <option key={sw} value={sw}>
                    {SEASON_LABELS[sw]}
                  </option>
                ))}
              </MazeSelect>
            </div>

            {seasonalDemandRows.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                Add agricultural products and farmer profiles or planting plans to view seasonal restock demand.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                      <th className="py-2 pr-3">Input Product</th>
                      <th className="py-2 pr-3">Season Window</th>
                      <th className="py-2 pr-3 text-right">Available</th>
                      <th className="py-2 pr-3 text-right">Farmer Acreage</th>
                      <th className="py-2 pr-3 text-right">Planned</th>
                      <th className="py-2 pr-3 text-right">Buffered Need</th>
                      <th className="py-2 pr-3 text-right">Shortfall</th>
                      <th className="py-2 text-right">Est. Restock Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {seasonalDemandRows.map((row) => (
                      <tr key={row.product_id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{row.product_name}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {row.product_code} · {row.unit_name}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          {SEASON_LABELS[row.season_window]}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                          {row.available_stock_qty}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                          {row.farmer_acreage_demand_qty}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                          {row.explicit_planned_qty}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-medium">
                          {row.buffered_required_qty}
                        </td>
                        <td
                          className={`py-2.5 pr-3 text-right font-mono tabular-nums font-semibold ${
                            row.restock_shortfall_qty > 0 ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {row.restock_shortfall_qty}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {fmtKes(row.estimated_restock_cost_minor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <Allow need="inventory.adjust"><form
            onSubmit={(e) => void handleSavePlantingPlan(e)}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              Add Seasonal Planting-Cycle Demand Plan
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              <label className="text-xs text-slate-700">
                Product *
                <MazeSelect
                  value={planProductId}
                  onChange={(e) => setPlanProductId(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="">-- Select --</option>
                  {data.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.product_name}
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="text-xs text-slate-700">
                Season Window
                <MazeSelect
                  value={planSeasonWindow}
                  onChange={(e) => setPlanSeasonWindow(e.target.value as AgrovetSeasonWindow)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  {(Object.keys(SEASON_LABELS) as AgrovetSeasonWindow[]).map((sw) => (
                    <option key={sw} value={sw}>
                      {SEASON_LABELS[sw]}
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="text-xs text-slate-700">
                Target Crop *
                <input
                  value={planCrop}
                  onChange={(e) => setPlanCrop(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                />
              </label>
              <label className="text-xs text-slate-700">
                Target Acres
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={planAcres}
                  onChange={(e) => setPlanAcres(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="text-xs text-slate-700">
                Planned Stock Qty
                <input
                  type="number"
                  min="0"
                  value={planQty}
                  onChange={(e) => setPlanQty(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={saving || isReadOnlyRole}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Save Planting Plan</span>
            </button>
          </form></Allow>
        </div>
      )}

      {/* TAB 6: EFFECTIVE-DATED POLICIES & TAX RULES */}
      {data && subTab === 'policies' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <Allow need="branches.manage"><form
            onSubmit={(e) => void handleSavePolicy(e)}
            className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              Effective-Dated Tax, Expiry & Credit Policy Rule
            </h3>
            <p className="text-xs text-slate-600">
              All seeded Agrovet rates start as <strong className="font-mono">NEEDS_VERIFICATION</strong>. Confirm your store&apos;s applicable tax schedule, near-expiry alert threshold, and seasonal credit rules.
            </p>
            <label className="block text-xs text-slate-700">
              Rule Key
              <MazeSelect
                value={polRuleKey}
                onChange={(e) => setPolRuleKey(e.target.value as AgrovetPolicyRuleKey)}
                className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
              >
                <option value="AGROVET_INPUT_VAT_RATE_BPS">AGROVET_INPUT_VAT_RATE_BPS</option>
                <option value="AGROVET_INPUT_VAT_TAX_TY_CD">AGROVET_INPUT_VAT_TAX_TY_CD</option>
                <option value="AGROVET_VET_VAT_RATE_BPS">AGROVET_VET_VAT_RATE_BPS</option>
                <option value="AGROVET_NEAR_EXPIRY_ALERT_DAYS">AGROVET_NEAR_EXPIRY_ALERT_DAYS</option>
                <option value="REQUIRE_PERMIT_NOTE_FOR_RESTRICTED">REQUIRE_PERMIT_NOTE_FOR_RESTRICTED</option>
                <option value="HARVEST_CREDIT_GRACE_DAYS">HARVEST_CREDIT_GRACE_DAYS</option>
                <option value="HARVEST_CREDIT_MAX_LIMIT_MINOR">HARVEST_CREDIT_MAX_LIMIT_MINOR</option>
                <option value="SEASONAL_DEMAND_SAFETY_BUFFER_BPS">SEASONAL_DEMAND_SAFETY_BUFFER_BPS</option>
              </MazeSelect>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="text-xs text-slate-700">
                Integer Value (bps / days / minor)
                <input
                  type="number"
                  min="0"
                  value={polValInt}
                  onChange={(e) => setPolValInt(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="text-xs text-slate-700">
                Text Value (optional, e.g. D/A/C)
                <input
                  value={polTextVal}
                  onChange={(e) => setPolTextVal(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="text-xs text-slate-700">
                Effective From
                <input
                  type="date"
                  value={polEffFrom}
                  onChange={(e) => setPolEffFrom(e.target.value)}
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded font-mono"
                />
              </label>
              <label className="text-xs text-slate-700">
                Verification Status
                <MazeSelect
                  value={polVerStatus}
                  onChange={(e) =>
                    setPolVerStatus(e.target.value as AgrovetVerificationStatus)
                  }
                  className="mt-1 w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
              </label>
            </div>
            <label className="block text-xs text-slate-700">
              Notes / Justification
              <input
                value={polNotes}
                onChange={(e) => setPolNotes(e.target.value)}
                placeholder="Verified with KRA/accountant"
                className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
              />
            </label>
            <button
              type="submit"
              disabled={saving || isReadOnlyRole}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Save Effective-Dated Rule</span>
            </button>
          </form></Allow>

          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Active Effective-Dated Agrovet Rules ({data.policies.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                    <th className="py-2 pr-3">Rule Key</th>
                    <th className="py-2 pr-3 font-mono">Value</th>
                    <th className="py-2 pr-3">Effective From</th>
                    <th className="py-2">Verification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.policies.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-mono text-slate-900">
                        {r.rule_key}
                        {r.notes && (
                          <div className="font-sans text-[11px] text-slate-500">{r.notes}</div>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums">
                        {r.text_value ? r.text_value : r.value_int}
                      </td>
                      <td className="py-2 pr-3 font-mono">{r.effective_from}</td>
                      <td className="py-2">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium ${
                            r.verification_status === 'VERIFIED'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {r.verification_status === 'VERIFIED' ? (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          )}
                          <span>{r.verification_status}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
