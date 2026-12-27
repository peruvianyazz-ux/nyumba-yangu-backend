import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Coins,
  Leaf,
  RefreshCw,
  Scale,
  Sprout,
  Tag,
  Trash2,
  TrendingUp,
  Usb,
} from 'lucide-react';
import { produceApi } from '../../lib/produceApi.ts';
import {
  connectBluetoothWeighingScale,
  connectSerialWeighingScale,
  listPairedScaleDevices,
  type ActiveScaleConnection,
} from '../../lib/produceScale.ts';
import {
  computeMarketPriceComparison,
  computeVariableWeightPriceMinor,
  parseWeightScaleFrame,
} from '../../shared/produce/engine.ts';
import type {
  ProduceBootstrapResponse,
  ProducePaymentMode,
  ScaleWeightReading,
} from '../../shared/produce/types.ts';
import type { VendorSku } from '../../shared/types.ts';

interface ProduceGroceriesConsoleProps {
  sessionToken: string;
  businessUid: string;
  skus?: VendorSku[];
  county?: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp: () => void;
}

type ProduceSubTab =
  | 'scale_items'
  | 'sourcing_freshness'
  | 'repricing'
  | 'wastage'
  | 'settlements'
  | 'market_prices';

const fmtKes = (minor: number): string =>
  `KES ${(Math.round(Number(minor || 0)) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const todayIso = () => new Date().toISOString().slice(0, 10);

export const ProduceGroceriesConsole: React.FC<ProduceGroceriesConsoleProps> = ({
  sessionToken,
  businessUid,
  skus = [],
  county = 'Nairobi',
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<ProduceSubTab>('scale_items');
  const [data, setData] = useState<ProduceBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Hardware scale live state
  const scaleConnRef = useRef<ActiveScaleConnection | null>(null);
  const [scaleConnectedName, setScaleConnectedName] = useState<string | null>(null);
  const [scaleReading, setScaleReading] = useState<ScaleWeightReading | null>(null);
  const [manualScaleFrame, setManualScaleFrame] = useState('ST,GS,+  1.500kg');
  const [calcSkuId, setCalcSkuId] = useState('');
  const [calcGradeCode, setCalcGradeCode] = useState('GRADE_1');
  const [calcTareGrams, setCalcTareGrams] = useState('0');

  // Variable-weight item setup form
  const [varSkuId, setVarSkuId] = useState('');
  const [varSkuName, setVarSkuName] = useState('');
  const [varPriceKes, setVarPriceKes] = useState('120');
  const [varCostKes, setVarCostKes] = useState('75');
  const [varTareGrams, setVarTareGrams] = useState('25');
  const [varGradeCode, setVarGradeCode] = useState('GRADE_1');
  const [varShelfDays, setVarShelfDays] = useState('5');
  const [varOriginRegion, setVarOriginRegion] = useState('Kiambu');

  // New produce grade form
  const [newGradeCode, setNewGradeCode] = useState('');
  const [newGradeLabel, setNewGradeLabel] = useState('');
  const [newGradeMultPct, setNewGradeMultPct] = useState('100');
  const [newGradeShelf, setNewGradeShelf] = useState('4');

  // Farm-to-shop sourcing batch form
  const [batSkuId, setBatSkuId] = useState('');
  const [batItemName, setBatItemName] = useState('');
  const [batGradeCode, setBatGradeCode] = useState('GRADE_1');
  const [batFarmer, setBatFarmer] = useState('');
  const [batCounty, setBatCounty] = useState(county || 'Kiambu');
  const [batMarketSource, setBatMarketSource] = useState('Wakulima Wholesale');
  const [batHarvestDate, setBatHarvestDate] = useState(todayIso);
  const [batIntakeDate, setBatIntakeDate] = useState(todayIso);
  const [batGrossKg, setBatGrossKg] = useState('50');
  const [batTareKg, setBatTareKg] = useState('2');
  const [batCostKgKes, setBatCostKgKes] = useState('70');
  const [batTransportKes, setBatTransportKes] = useState('350');
  const [batPaymentMode, setBatPaymentMode] = useState<ProducePaymentMode>('CREDIT');

  // Quick daily repricing edits map (sku_id -> new price in KES string)
  const [repriceDrafts, setRepriceDrafts] = useState<Record<string, string>>({});
  const [repriceReason, setRepriceReason] = useState('Morning market floor update');
  const [repriceDate, setRepriceDate] = useState(todayIso);

  // Wastage capture form (GL 5105)
  const [wstBatchId, setWstBatchId] = useState('');
  const [wstSkuId, setWstSkuId] = useState('');
  const [wstItemName, setWstItemName] = useState('');
  const [wstReasonCode, setWstReasonCode] = useState('SPOILAGE');
  const [wstWeightKg, setWstWeightKg] = useState('1.5');
  const [wstUnitCostKes, setWstUnitCostKes] = useState('');
  const [wstDate, setWstDate] = useState(todayIso);
  const [wstNotes, setWstNotes] = useState('');

  // Supplier settlement form
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [setMethod, setSetMethod] = useState<'cash' | 'mpesa' | 'bank'>('mpesa');
  const [setRef, setSetRef] = useState('');
  const [setDeductionKes, setSetDeductionKes] = useState('0');
  const [setDate, setSetDate] = useState(todayIso);

  // Market price comparison form
  const [mktSkuId, setMktSkuId] = useState('');
  const [mktProduct, setMktProduct] = useState('');
  const [mktMarketName, setMktMarketName] = useState('Wakulima Market');
  const [mktCounty, setMktCounty] = useState(county || 'Nairobi');
  const [mktQty, setMktQty] = useState('1');
  const [mktUnit, setMktUnit] = useState('kg');
  const [mktPriceKes, setMktPriceKes] = useState('');
  const [mktOurPriceKes, setMktOurPriceKes] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await produceApi.getBootstrap(sessionToken);
      setData(res);
      const nextDrafts: Record<string, string> = {};
      for (const item of res.variable_items) {
        nextDrafts[item.sku_id] = (item.price_per_kg_minor / 100).toFixed(2);
      }
      setRepriceDrafts(nextDrafts);
      if (!calcSkuId && res.variable_items[0]) {
        setCalcSkuId(res.variable_items[0].sku_id);
        setCalcTareGrams(String(res.variable_items[0].tare_grams || 0));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load produce workspace', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, onNotify, calcSkuId]);

  useEffect(() => {
    void loadData();
    return () => {
      void scaleConnRef.current?.disconnect();
    };
  }, [loadData]);

  const pairedScales = useMemo(
    () => listPairedScaleDevices(businessUid || 'guest'),
    [businessUid, scaleConnectedName]
  );

  const handleConnectSerialScale = async () => {
    try {
      await scaleConnRef.current?.disconnect();
      const conn = await connectSerialWeighingScale({
        uid: businessUid || 'guest',
        onReading: (r) => setScaleReading(r),
        onError: (msg) => onNotify(msg, 'err'),
      });
      scaleConnRef.current = conn;
      setScaleConnectedName(conn.device.name);
      onNotify(`Connected serial scale: ${conn.device.name}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Serial scale connection failed', 'err');
    }
  };

  const handleConnectBluetoothScale = async () => {
    try {
      await scaleConnRef.current?.disconnect();
      const conn = await connectBluetoothWeighingScale({
        uid: businessUid || 'guest',
        onReading: (r) => setScaleReading(r),
        onError: (msg) => onNotify(msg, 'err'),
      });
      scaleConnRef.current = conn;
      setScaleConnectedName(conn.device.name);
      onNotify(`Connected Bluetooth scale: ${conn.device.name}`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bluetooth scale connection failed', 'err');
    }
  };

  const handleDisconnectScale = async () => {
    await scaleConnRef.current?.disconnect();
    scaleConnRef.current = null;
    setScaleConnectedName(null);
  };

  const selectedCalcItem = useMemo(
    () => data?.variable_items.find((i) => i.sku_id === calcSkuId) || data?.variable_items[0] || null,
    [data, calcSkuId]
  );

  const selectedCalcGrade = useMemo(
    () => data?.grades.find((g) => g.grade_code === calcGradeCode) || null,
    [data, calcGradeCode]
  );

  const scalePricePreview = useMemo(() => {
    if (!scaleReading || !selectedCalcItem) return null;
    return computeVariableWeightPriceMinor({
      grossWeightGrams: scaleReading.grams,
      tareGrams: Math.max(0, Number(calcTareGrams || selectedCalcItem.tare_grams || 0)),
      pricePerKgMinor: selectedCalcItem.price_per_kg_minor,
      gradeMultiplierBps: selectedCalcGrade?.price_multiplier_bps ?? 10000,
    });
  }, [scaleReading, selectedCalcItem, selectedCalcGrade, calcTareGrams]);

  const handleSaveVariableItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const skuIdClean = varSkuId.trim() || `prod_${varSkuName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      await produceApi.saveVariableItem(sessionToken, {
        sku_id: skuIdClean,
        sku_name: varSkuName.trim(),
        price_per_kg_minor: Math.round(Number(varPriceKes || 0) * 100),
        cost_per_kg_minor: Math.round(Number(varCostKes || 0) * 100),
        tare_grams: Math.max(0, Math.round(Number(varTareGrams || 0))),
        default_grade_code: varGradeCode,
        default_shelf_life_days: Math.max(1, Math.round(Number(varShelfDays || 5))),
        origin_region: varOriginRegion.trim() || undefined,
      });
      onNotify(`Saved per-kg item "${varSkuName.trim()}"`, 'ok');
      setVarSkuId('');
      setVarSkuName('');
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save variable-weight item', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await produceApi.saveGrade(sessionToken, {
        grade_code: newGradeCode.trim().toUpperCase(),
        label: newGradeLabel.trim(),
        price_multiplier_bps: Math.round(Number(newGradeMultPct || 100) * 100),
        shelf_life_days: Math.max(1, Math.round(Number(newGradeShelf || 4))),
        effective_from: todayIso(),
        verification_status: 'VERIFIED',
      });
      onNotify(`Saved grade ${newGradeCode.trim().toUpperCase()}`, 'ok');
      setNewGradeCode('');
      setNewGradeLabel('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save grade', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const skuIdClean = batSkuId.trim() || `prod_${batItemName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      const res = await produceApi.recordSourcingBatch(sessionToken, {
        sku_id: skuIdClean,
        item_name: batItemName.trim(),
        grade_code: batGradeCode,
        farmer_or_farm_name: batFarmer.trim(),
        origin_county: batCounty.trim(),
        market_source: batMarketSource.trim() || undefined,
        harvest_date: batHarvestDate,
        intake_date: batIntakeDate,
        gross_weight_grams: Math.round(Number(batGrossKg || 0) * 1000),
        tare_grams: Math.round(Number(batTareKg || 0) * 1000),
        cost_per_kg_minor: Math.round(Number(batCostKgKes || 0) * 100),
        transport_cost_minor: Math.round(Number(batTransportKes || 0) * 100),
        payment_mode: batPaymentMode,
      });
      onNotify(
        `Recorded sourcing batch ${res.batch.batch_no}${res.intake_journal_id ? ` · GL ${res.intake_journal_id}` : ''}`,
        'ok'
      );
      setBatFarmer('');
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record farm batch', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyDailyReprice = async () => {
    if (isReadOnlyRole || !data) return;
    const changes = data.variable_items
      .map((item) => {
        const draftKes = Number(repriceDrafts[item.sku_id] ?? item.price_per_kg_minor / 100);
        const newMinor = Math.round(draftKes * 100);
        return {
          sku_id: item.sku_id,
          item_name: item.sku_name,
          grade_code: item.default_grade_code,
          new_price_per_kg_minor: newMinor,
          changed: newMinor !== item.price_per_kg_minor && newMinor >= 0,
        };
      })
      .filter((c) => c.changed);

    if (changes.length === 0) {
      onNotify('No price changes detected in draft.', 'err');
      return;
    }

    setBusy(true);
    try {
      const res = await produceApi.applyDailyReprice(sessionToken, {
        effective_date: repriceDate,
        reason: repriceReason,
        changes: changes.map(({ changed: _c, ...rest }) => ({ ...rest, sync_to_listing: true })),
      });
      onNotify(
        `Updated ${res.updated_count} produce prices (${res.synced_listings} marketplace listings synced).`,
        'ok'
      );
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Daily repricing failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordWastage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await produceApi.recordWastage(sessionToken, {
        batch_id: wstBatchId || null,
        sku_id: wstSkuId || undefined,
        item_name: wstItemName || undefined,
        reason_code: wstReasonCode,
        wastage_date: wstDate,
        weight_grams: Math.round(Number(wstWeightKg || 0) * 1000),
        unit_cost_per_kg_minor: wstUnitCostKes ? Math.round(Number(wstUnitCostKes) * 100) : undefined,
        notes: wstNotes.trim() || undefined,
      });
      onNotify(
        `Wastage posted to GL 5105 (${fmtKes(res.wastage.loss_value_minor)}) · Journal ${res.journal_id || 'n/a'}`,
        'ok'
      );
      setWstWeightKg('1.0');
      setWstNotes('');
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record wastage', 'err');
    } finally {
      setBusy(false);
    }
  };

  const unpaidBatches = useMemo(
    () => (data?.batches || []).filter((b) => Number(b.balance_minor || 0) > 0),
    [data]
  );

  const selectedSettleBatches = useMemo(
    () => unpaidBatches.filter((b) => selectedBatchIds.includes(b.id)),
    [unpaidBatches, selectedBatchIds]
  );

  const selectedSettleTotalMinor = useMemo(
    () => selectedSettleBatches.reduce((sum, b) => sum + Number(b.balance_minor || 0), 0),
    [selectedSettleBatches]
  );

  const handleSettleSuppliers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || selectedSettleBatches.length === 0) return;
    setBusy(true);
    try {
      const res = await produceApi.recordSupplierSettlement(sessionToken, {
        farmer_or_farm_name: selectedSettleBatches[0].farmer_or_farm_name,
        supplier_id: selectedSettleBatches[0].supplier_id,
        settlement_date: setDate,
        payment_method: setMethod,
        payment_reference: setRef.trim() || undefined,
        deduction_minor: Math.round(Number(setDeductionKes || 0) * 100),
        allocations: selectedSettleBatches.map((b) => ({
          batch_id: b.id,
          amount_minor: Number(b.balance_minor),
        })),
      });
      onNotify(
        `Settled ${res.settlement.settlement_no} (${fmtKes(res.settlement.net_paid_minor)}) · GL ${res.journal_id || 'n/a'}`,
        'ok'
      );
      setSelectedBatchIds([]);
      setSetRef('');
      setSetDeductionKes('0');
      await loadData();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Supplier settlement failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordMarketPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await produceApi.recordMarketPriceComparison(sessionToken, {
        sku_id: mktSkuId || null,
        product_name: mktProduct.trim(),
        market_name: mktMarketName.trim(),
        county: mktCounty.trim() || undefined,
        qty: Math.max(0.01, Number(mktQty || 1)),
        unit: mktUnit.trim() || 'kg',
        market_price_minor: Math.round(Number(mktPriceKes || 0) * 100),
        our_price_per_kg_minor: mktOurPriceKes ? Math.round(Number(mktOurPriceKes) * 100) : undefined,
        recorded_date: todayIso(),
      });
      onNotify(
        `Fed market_prices (${res.market_price_id}) · Position: ${res.position.replace('_', ' ')}`,
        'ok'
      );
      setMktProduct('');
      setMktPriceKes('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save market comparison', 'err');
    } finally {
      setBusy(false);
    }
  };

  const nearExpiryCount = useMemo(
    () =>
      (data?.freshness_alerts || []).filter(
        (f) => f.freshness_status === 'NEAR_EXPIRY' || f.freshness_status === 'EXPIRED'
      ).length,
    [data]
  );

  const marketCompPreview = useMemo(() => {
    const mktMinor = Math.round(Number(mktPriceKes || 0) * 100);
    const ourMinor = Math.round(Number(mktOurPriceKes || 0) * 100);
    if (mktMinor <= 0 || ourMinor <= 0) return null;
    return computeMarketPriceComparison({
      ourPricePerKgMinor: ourMinor,
      marketPriceMinor: mktMinor,
      qty: Number(mktQty || 1),
    });
  }, [mktPriceKes, mktOurPriceKes, mktQty]);

  return (
    <div className="space-y-4">
      {/* Header Summary Strip */}
      <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sprout className="w-5 h-5 text-[#0F5132]" />
            <h3 className="text-sm sm:text-base font-bold text-[#0F172A]">
              Groceries &amp; Fresh Produce Desk
            </h3>
          </div>
          <p className="text-xs text-[#64748B] mt-0.5">
            Weighing scale (Serial/BT), per-kg pricing, grades, farm-to-shop batches, freshness, GL 5105 wastage &amp; market feed.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] font-mono tabular-nums">
            {data?.variable_items.length ?? 0} per-kg items
          </span>
          <span
            className={`px-2.5 py-1 rounded-[6px] border font-semibold tabular-nums ${
              nearExpiryCount > 0
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {nearExpiryCount} shelf-life alerts
          </span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] hover:bg-[#F5F5F4] font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ['scale_items', 'Scale & Per-Kg Items', Scale],
            ['sourcing_freshness', 'Farm Sourcing & Freshness', Leaf],
            ['repricing', 'Daily Quick Repricing', Tag],
            ['wastage', 'Wastage (5105)', Trash2],
            ['settlements', 'Supplier Settlement', Coins],
            ['market_prices', 'Market Price Feed', TrendingUp],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`px-3 py-1.5 rounded-[6px] border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              subTab === id
                ? 'bg-[#0F5132] border-[#0F5132] text-white'
                : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* 1. SCALE & VARIABLE-WEIGHT ITEMS */}
      {subTab === 'scale_items' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Live Weighing Scale Integration */}
          <section className="lg:col-span-5 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                Weighing Scale (Serial &amp; Bluetooth)
              </h4>
              {scaleConnectedName && (
                <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {scaleConnectedName}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleConnectSerialScale()}
                className="px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-semibold text-[#0F172A] inline-flex items-center justify-center gap-1.5"
              >
                <Usb className="w-3.5 h-3.5 text-[#0F5132]" />
                Connect Serial Scale
              </button>
              <button
                type="button"
                onClick={() => void handleConnectBluetoothScale()}
                className="px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-semibold text-[#0F172A] inline-flex items-center justify-center gap-1.5"
              >
                <Bluetooth className="w-3.5 h-3.5 text-sky-600" />
                Connect BT Scale
              </button>
            </div>

            {scaleConnectedName && (
              <button
                type="button"
                onClick={() => void handleDisconnectScale()}
                className="text-[11px] font-semibold text-rose-700 hover:underline"
              >
                Disconnect live scale stream
              </button>
            )}

            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#0F172A] text-white p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>Live / Parsed Scale Display</span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    scaleReading?.stable ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  {scaleReading ? (scaleReading.stable ? 'STABLE' : 'MOTION') : 'READY'}
                </span>
              </div>
              <div className="text-2xl font-mono font-bold tabular-nums">
                {scaleReading ? `${scaleReading.kg.toFixed(3)} kg` : '0.000 kg'}
                <span className="text-xs font-normal text-slate-400 ml-2">
                  ({scaleReading?.grams ?? 0} g)
                </span>
              </div>
            </div>

            {/* Scale frame parser / bench test */}
            <div className="flex gap-2">
              <input
                type="text"
                value={manualScaleFrame}
                onChange={(e) => setManualScaleFrame(e.target.value)}
                placeholder="e.g. ST,GS,+ 1.450kg or 850 g"
                className="flex-1 px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  const parsed = parseWeightScaleFrame(manualScaleFrame);
                  if (!parsed) {
                    onNotify('Could not parse scale weight frame.', 'err');
                    return;
                  }
                  setScaleReading(parsed);
                }}
                className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
              >
                Read Frame
              </button>
            </div>

            {/* Variable-weight price calculator */}
            <div className="pt-2 border-t border-[#E2E8F0] space-y-2 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <MazeSelect
                  value={calcSkuId}
                  onChange={(e) => {
                    const sid = e.target.value;
                    setCalcSkuId(sid);
                    const found = data?.variable_items.find((i) => i.sku_id === sid);
                    if (found) {
                      setCalcTareGrams(String(found.tare_grams || 0));
                      setCalcGradeCode(found.default_grade_code || 'GRADE_1');
                    }
                  }}
                  className="sm:col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="">Select produce item...</option>
                  {(data?.variable_items || []).map((it) => (
                    <option key={it.sku_id} value={it.sku_id}>
                      {it.sku_name} ({fmtKes(it.price_per_kg_minor)}/kg)
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  min="0"
                  value={calcTareGrams}
                  onChange={(e) => setCalcTareGrams(e.target.value)}
                  placeholder="Tare g"
                  className="px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <MazeSelect
                value={calcGradeCode}
                onChange={(e) => setCalcGradeCode(e.target.value)}
                className="w-full px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
              >
                {(data?.grades || []).map((g) => (
                  <option key={g.id} value={g.grade_code}>
                    {g.label} ({(g.price_multiplier_bps / 100).toFixed(0)}%)
                  </option>
                ))}
              </MazeSelect>
              {scalePricePreview && (
                <div className="rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] p-2.5 flex items-center justify-between">
                  <span className="text-[#065F46] font-medium">
                    Net {scalePricePreview.netKg.toFixed(3)} kg @ {fmtKes(scalePricePreview.effectivePricePerKgMinor)}/kg
                  </span>
                  <span className="font-mono font-bold text-[#0F5132]">
                    {fmtKes(scalePricePreview.lineTotalMinor)}
                  </span>
                </div>
              )}
              {pairedScales.length > 0 && (
                <p className="text-[11px] text-[#64748B]">
                  Saved scales: {pairedScales.map((s) => s.name).join(', ')}
                </p>
              )}
            </div>
          </section>

          {/* Variable-Weight Item Setup & Grades */}
          <section className="lg:col-span-7 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-4">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
              Variable-Weight Produce Items &amp; Grades
            </h4>

            <Allow need="inventory.adjust"><form onSubmit={handleSaveVariableItem} className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="col-span-2">
                <label className="block font-medium text-[#475569] mb-1">Catalog SKU (optional)</label>
                <MazeSelect
                  value={varSkuId}
                  onChange={(e) => {
                    const sid = e.target.value;
                    setVarSkuId(sid);
                    const found = skus.find((s) => s.id === sid);
                    if (found) {
                      setVarSkuName(found.name);
                      setVarPriceKes(String(found.sell_price || 0));
                      setVarCostKes(String(found.cost_price || 0));
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="">New / Custom Produce SKU</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.sku_code})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-[#475569] mb-1">Produce Name *</label>
                <input
                  type="text"
                  required
                  value={varSkuName}
                  onChange={(e) => setVarSkuName(e.target.value)}
                  placeholder="e.g. Tomatoes (Grade 1)"
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Price / kg (KES) *</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={varPriceKes}
                  onChange={(e) => setVarPriceKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Cost / kg (KES)</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={varCostKes}
                  onChange={(e) => setVarCostKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Tare (grams)</label>
                <input
                  type="number"
                  min="0"
                  value={varTareGrams}
                  onChange={(e) => setVarTareGrams(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Shelf Life (days)</label>
                <input
                  type="number"
                  min="1"
                  value={varShelfDays}
                  onChange={(e) => setVarShelfDays(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Default Grade</label>
                <MazeSelect
                  value={varGradeCode}
                  onChange={(e) => setVarGradeCode(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  {(data?.grades || []).map((g) => (
                    <option key={g.id} value={g.grade_code}>
                      {g.grade_code}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Origin Region</label>
                <input
                  type="text"
                  value={varOriginRegion}
                  onChange={(e) => setVarOriginRegion(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div className="col-span-2 flex items-end justify-end">
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="px-4 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold"
                >
                  Save Per-Kg Item
                </button>
              </div>
            </form></Allow>

            {/* Grades inline manager */}
            <Allow need="inventory.adjust"><form onSubmit={handleSaveGrade} className="pt-3 border-t border-[#E2E8F0] grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              <input
                type="text"
                required
                value={newGradeCode}
                onChange={(e) => setNewGradeCode(e.target.value)}
                placeholder="Grade Code (e.g. EXPORT)"
                className="px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
              />
              <input
                type="text"
                required
                value={newGradeLabel}
                onChange={(e) => setNewGradeLabel(e.target.value)}
                placeholder="Grade Label"
                className="col-span-2 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0]"
              />
              <input
                type="number"
                value={newGradeMultPct}
                onChange={(e) => setNewGradeMultPct(e.target.value)}
                placeholder="Price %"
                className="px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
              />
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min="1"
                  value={newGradeShelf}
                  onChange={(e) => setNewGradeShelf(e.target.value)}
                  placeholder="Days"
                  className="w-16 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="flex-1 px-2.5 py-1.5 rounded-[6px] border border-[#0F5132] text-[#0F5132] font-semibold hover:bg-[#ECFDF5]"
                >
                  + Grade
                </button>
              </div>
            </form></Allow>

            <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px]">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                  <tr>
                    <th className="py-2 px-3 text-left font-semibold">Item</th>
                    <th className="py-2 px-3 text-left font-semibold">Grade</th>
                    <th className="py-2 px-3 text-right font-semibold">Price/kg</th>
                    <th className="py-2 px-3 text-right font-semibold">Tare</th>
                    <th className="py-2 px-3 text-right font-semibold">Shelf Life</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {(data?.variable_items || []).map((it) => (
                    <tr key={it.sku_id}>
                      <td className="py-2 px-3 font-medium text-[#0F172A]">{it.sku_name}</td>
                      <td className="py-2 px-3 font-mono text-[#475569]">{it.default_grade_code}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{fmtKes(it.price_per_kg_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{it.tare_grams} g</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{it.default_shelf_life_days} d</td>
                    </tr>
                  ))}
                  {(data?.variable_items || []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-[#64748B]">
                        No variable-weight produce items configured yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* 2. FARM-TO-SHOP SOURCING & FRESHNESS */}
      {subTab === 'sourcing_freshness' && (
        <div className="space-y-4">
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
              Record Farm-to-Shop Sourcing Batch
            </h4>
            <Allow need="purchases.create"><form onSubmit={handleCreateBatch} className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div>
                <label className="block font-medium text-[#475569] mb-1">Produce SKU</label>
                <MazeSelect
                  value={batSkuId}
                  onChange={(e) => {
                    const sid = e.target.value;
                    setBatSkuId(sid);
                    const found = data?.variable_items.find((i) => i.sku_id === sid);
                    if (found) {
                      setBatItemName(found.sku_name);
                      setBatGradeCode(found.default_grade_code);
                      if (found.cost_per_kg_minor > 0) {
                        setBatCostKgKes(String(found.cost_per_kg_minor / 100));
                      }
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="">Custom Item</option>
                  {(data?.variable_items || []).map((it) => (
                    <option key={it.sku_id} value={it.sku_id}>
                      {it.sku_name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Item Name *</label>
                <input
                  type="text"
                  required
                  value={batItemName}
                  onChange={(e) => setBatItemName(e.target.value)}
                  placeholder="e.g. Red Onions"
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Farmer / Cooperative *</label>
                <input
                  type="text"
                  required
                  value={batFarmer}
                  onChange={(e) => setBatFarmer(e.target.value)}
                  placeholder="e.g. Nyandarua Growers Co-op"
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Origin County *</label>
                <input
                  type="text"
                  required
                  value={batCounty}
                  onChange={(e) => setBatCounty(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Grade</label>
                <MazeSelect
                  value={batGradeCode}
                  onChange={(e) => setBatGradeCode(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  {(data?.grades || []).map((g) => (
                    <option key={g.id} value={g.grade_code}>
                      {g.label}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Harvest Date *</label>
                <input
                  type="date"
                  required
                  value={batHarvestDate}
                  onChange={(e) => setBatHarvestDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Intake Date *</label>
                <input
                  type="date"
                  required
                  value={batIntakeDate}
                  onChange={(e) => setBatIntakeDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Market / Hub</label>
                <input
                  type="text"
                  value={batMarketSource}
                  onChange={(e) => setBatMarketSource(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Gross Weight (kg) *</label>
                <input
                  type="number"
                  step="any"
                  min="0.1"
                  required
                  value={batGrossKg}
                  onChange={(e) => setBatGrossKg(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Crate Tare (kg)</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={batTareKg}
                  onChange={(e) => setBatTareKg(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Farm Cost / kg (KES) *</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={batCostKgKes}
                  onChange={(e) => setBatCostKgKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Transport + Payment</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min="0"
                    value={batTransportKes}
                    onChange={(e) => setBatTransportKes(e.target.value)}
                    placeholder="Trans KES"
                    className="w-20 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                  <MazeSelect
                    value={batPaymentMode}
                    onChange={(e) => setBatPaymentMode(e.target.value as ProducePaymentMode)}
                    className="flex-1 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                  >
                    <option value="CREDIT">Credit (AP)</option>
                    <option value="MPESA">M-Pesa</option>
                    <option value="CASH">Cash</option>
                    <option value="BANK">Bank</option>
                  </MazeSelect>
                </div>
              </div>
              <div className="col-span-2 sm:col-span-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold"
                >
                  Receive Farm Batch &amp; Post Journal
                </button>
              </div>
            </form></Allow>
          </section>

          {/* Freshness & Shelf-Life Board */}
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
              Freshness, Shelf-Life &amp; FEFO Lots
            </h4>
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px]">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                  <tr>
                    <th className="py-2 px-3 text-left font-semibold">Batch</th>
                    <th className="py-2 px-3 text-left font-semibold">Produce / Farm</th>
                    <th className="py-2 px-3 text-left font-semibold">Harvest / Expiry</th>
                    <th className="py-2 px-3 text-right font-semibold">Remaining</th>
                    <th className="py-2 px-3 text-left font-semibold">Freshness</th>
                    <th className="py-2 px-3 text-right font-semibold">Balance Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {(data?.batches || []).map((b) => {
                    const alert = data?.freshness_alerts.find((a) => a.batch_id === b.id);
                    const status = alert?.freshness_status || b.freshness_status;
                    return (
                      <tr key={b.id}>
                        <td className="py-2 px-3 font-mono font-semibold text-[#0F172A]">{b.batch_no}</td>
                        <td className="py-2 px-3">
                          <div className="font-medium text-[#0F172A]">{b.item_name} ({b.grade_code})</div>
                          <div className="text-[11px] text-[#64748B]">{b.farmer_or_farm_name} · {b.origin_county}</div>
                        </td>
                        <td className="py-2 px-3 font-mono text-[#475569]">
                          {b.harvest_date} → {b.expiry_date}
                          {alert ? ` (${alert.days_remaining}d)` : ''}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {(b.remaining_grams / 1000).toFixed(2)} kg
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              status === 'EXPIRED'
                                ? 'bg-rose-100 text-rose-800'
                                : status === 'NEAR_EXPIRY'
                                  ? 'bg-amber-100 text-amber-800'
                                  : status === 'EXHAUSTED'
                                    ? 'bg-slate-100 text-slate-600'
                                    : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {status}
                            {alert && alert.recommended_markdown_bps > 0 && status === 'NEAR_EXPIRY'
                              ? ` (-${(alert.recommended_markdown_bps / 100).toFixed(0)}%)`
                              : ''}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {fmtKes(b.balance_minor)}
                        </td>
                      </tr>
                    );
                  })}
                  {(data?.batches || []).length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-[#64748B]">
                        No sourcing batches logged yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* 3. DAILY QUICK REPRICING */}
      {subTab === 'repricing' && (
        <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                Daily Quick Repricing Screen
              </h4>
              <p className="text-xs text-[#64748B]">
                Adjust morning &amp; afternoon produce prices per kg across POS and storefront listings in one batch.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                value={repriceDate}
                onChange={(e) => setRepriceDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
              />
              <input
                type="text"
                value={repriceReason}
                onChange={(e) => setRepriceReason(e.target.value)}
                placeholder="Reason (e.g. Wakulima morning rate)"
                className="px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] w-52"
              />
              <Allow need="inventory.adjust"><button
                type="button"
                disabled={busy || isReadOnlyRole}
                onClick={() => void handleApplyDailyReprice()}
                className="px-4 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold"
              >
                Apply Price Changes
              </button></Allow>
            </div>
          </div>

          <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px]">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                <tr>
                  <th className="py-2 px-3 text-left font-semibold">Produce Item</th>
                  <th className="py-2 px-3 text-right font-semibold">Current / kg</th>
                  <th className="py-2 px-3 text-right font-semibold">New Price / kg (KES)</th>
                  <th className="py-2 px-3 text-right font-semibold">Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {(data?.variable_items || []).map((it) => {
                  const curKes = it.price_per_kg_minor / 100;
                  const draftVal = repriceDrafts[it.sku_id] ?? curKes.toFixed(2);
                  const draftNum = Number(draftVal || 0);
                  const pct = curKes > 0 ? ((draftNum - curKes) / curKes) * 100 : 0;
                  return (
                    <tr key={it.sku_id}>
                      <td className="py-2 px-3 font-medium text-[#0F172A]">
                        {it.sku_name} <span className="font-mono text-[#64748B]">({it.default_grade_code})</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{fmtKes(it.price_per_kg_minor)}</td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={draftVal}
                          onChange={(e) =>
                            setRepriceDrafts((prev) => ({ ...prev, [it.sku_id]: e.target.value }))
                          }
                          className="w-28 px-2 py-1 rounded-[6px] border border-[#E2E8F0] font-mono text-right"
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            pct > 0.1
                              ? 'text-emerald-700 font-semibold'
                              : pct < -0.1
                                ? 'text-rose-700 font-semibold'
                                : 'text-[#64748B]'
                          }
                        >
                          {pct > 0 ? `+${pct.toFixed(1)}%` : `${pct.toFixed(1)}%`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {(data?.price_changes || []).length > 0 && (
            <div className="pt-2 space-y-2">
              <h5 className="text-xs font-semibold text-[#475569]">Recent Daily Price Changes</h5>
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px]">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                    <tr>
                      <th className="py-1.5 px-3 text-left">Date</th>
                      <th className="py-1.5 px-3 text-left">Item</th>
                      <th className="py-1.5 px-3 text-right">Old</th>
                      <th className="py-1.5 px-3 text-right">New</th>
                      <th className="py-1.5 px-3 text-left">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {(data?.price_changes || []).slice(0, 10).map((pc) => (
                      <tr key={pc.id}>
                        <td className="py-1.5 px-3 font-mono">{pc.effective_date}</td>
                        <td className="py-1.5 px-3">{pc.item_name}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{fmtKes(pc.old_price_per_kg_minor)}</td>
                        <td className="py-1.5 px-3 text-right font-mono font-semibold">{fmtKes(pc.new_price_per_kg_minor)}</td>
                        <td className="py-1.5 px-3 text-[#64748B]">{pc.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 4. WASTAGE & SHRINKAGE (GL 5105) */}
      {subTab === 'wastage' && (
        <div className="space-y-4">
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                Wastage &amp; Shrinkage Capture (Posts to Account 5105)
              </h4>
            </div>
            <Allow need="inventory.adjust"><form onSubmit={handleRecordWastage} className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="col-span-2">
                <label className="block font-medium text-[#475569] mb-1">Sourcing Batch (FEFO)</label>
                <MazeSelect
                  value={wstBatchId}
                  onChange={(e) => {
                    const bid = e.target.value;
                    setWstBatchId(bid);
                    const b = data?.batches.find((x) => x.id === bid);
                    if (b) {
                      setWstSkuId(b.sku_id);
                      setWstItemName(b.item_name);
                      setWstUnitCostKes(String(b.cost_per_kg_minor / 100));
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="">Select batch (or enter SKU manually)...</option>
                  {(data?.batches || [])
                    .filter((b) => b.remaining_grams > 0)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batch_no} · {b.item_name} ({(b.remaining_grams / 1000).toFixed(2)} kg left)
                      </option>
                    ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Reason Code *</label>
                <MazeSelect
                  value={wstReasonCode}
                  onChange={(e) => setWstReasonCode(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  {(data?.wastage_reasons || []).map((r) => (
                    <option key={r.id} value={r.reason_code}>
                      {r.label} ({r.shrinkage_account_code})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Wastage Date</label>
                <input
                  type="date"
                  value={wstDate}
                  onChange={(e) => setWstDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              {!wstBatchId && (
                <>
                  <div>
                    <label className="block font-medium text-[#475569] mb-1">SKU ID *</label>
                    <input
                      type="text"
                      required={!wstBatchId}
                      value={wstSkuId}
                      onChange={(e) => setWstSkuId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#475569] mb-1">Item Name *</label>
                    <input
                      type="text"
                      required={!wstBatchId}
                      value={wstItemName}
                      onChange={(e) => setWstItemName(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="block font-medium text-[#475569] mb-1">Lost Weight (kg) *</label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={wstWeightKg}
                  onChange={(e) => setWstWeightKg(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Unit Cost / kg (KES)</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={wstUnitCostKes}
                  onChange={(e) => setWstUnitCostKes(e.target.value)}
                  placeholder="Auto from batch"
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-[#475569] mb-1">Notes</label>
                <input
                  type="text"
                  value={wstNotes}
                  onChange={(e) => setWstNotes(e.target.value)}
                  placeholder="e.g. Heat bruising in crate #4"
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div className="col-span-2 sm:col-span-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="px-4 py-2 rounded-[6px] bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-semibold"
                >
                  Record Wastage &amp; Post to 5105
                </button>
              </div>
            </form></Allow>
          </section>

          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
              Wastage &amp; Shrinkage Ledger
            </h4>
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px]">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                  <tr>
                    <th className="py-2 px-3 text-left">Date</th>
                    <th className="py-2 px-3 text-left">Item</th>
                    <th className="py-2 px-3 text-left">Reason</th>
                    <th className="py-2 px-3 text-right">Weight</th>
                    <th className="py-2 px-3 text-right">Loss (GL 5105)</th>
                    <th className="py-2 px-3 text-left">Journal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {(data?.wastage_events || []).map((w) => (
                    <tr key={w.id}>
                      <td className="py-2 px-3 font-mono">{w.wastage_date}</td>
                      <td className="py-2 px-3 font-medium">{w.item_name}</td>
                      <td className="py-2 px-3 font-mono text-[#475569]">{w.reason_code}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{(w.weight_grams / 1000).toFixed(2)} kg</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-rose-700 font-semibold">
                        {fmtKes(w.loss_value_minor)}
                      </td>
                      <td className="py-2 px-3 font-mono text-[#64748B]">
                        {w.shrinkage_account_code} · {w.journal_id || '—'}
                      </td>
                    </tr>
                  ))}
                  {(data?.wastage_events || []).length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-[#64748B]">
                        No wastage events recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* 5. SUPPLIER SETTLEMENT */}
      {subTab === 'settlements' && (
        <div className="space-y-4">
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
              Settle Unpaid Produce Sourcing Batches
            </h4>
            <Allow need="purchases.approve"><form onSubmit={handleSettleSuppliers} className="space-y-3 text-xs">
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px] max-h-60">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                    <tr>
                      <th className="py-2 px-3 text-left">Select</th>
                      <th className="py-2 px-3 text-left">Batch</th>
                      <th className="py-2 px-3 text-left">Farmer / Farm</th>
                      <th className="py-2 px-3 text-right">Total Cost</th>
                      <th className="py-2 px-3 text-right">Balance Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {unpaidBatches.map((b) => {
                      const checked = selectedBatchIds.includes(b.id);
                      return (
                        <tr key={b.id}>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedBatchIds((prev) =>
                                  e.target.checked ? [...prev, b.id] : prev.filter((id) => id !== b.id)
                                )
                              }
                            />
                          </td>
                          <td className="py-2 px-3 font-mono">{b.batch_no}</td>
                          <td className="py-2 px-3">{b.farmer_or_farm_name} ({b.item_name})</td>
                          <td className="py-2 px-3 text-right font-mono">{fmtKes(b.total_cost_minor)}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-amber-800">
                            {fmtKes(b.balance_minor)}
                          </td>
                        </tr>
                      );
                    })}
                    {unpaidBatches.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-4 text-center text-[#64748B]">
                          All farm sourcing batches are settled.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 items-end">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Settlement Date</label>
                  <input
                    type="date"
                    value={setDate}
                    onChange={(e) => setSetDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Method</label>
                  <MazeSelect
                    value={setMethod}
                    onChange={(e) => setSetMethod(e.target.value as 'cash' | 'mpesa' | 'bank')}
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                  >
                    <option value="mpesa">M-Pesa (1020)</option>
                    <option value="cash">Cash (1010)</option>
                    <option value="bank">Bank (1030)</option>
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">M-Pesa / Bank Ref</label>
                  <input
                    type="text"
                    value={setRef}
                    onChange={(e) => setSetRef(e.target.value)}
                    placeholder="e.g. TJ891X..."
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">Deduction (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={setDeductionKes}
                    onChange={(e) => setSetDeductionKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole || selectedSettleBatches.length === 0}
                  className="px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold"
                >
                  Settle {fmtKes(selectedSettleTotalMinor)}
                </button>
              </div>
            </form></Allow>
          </section>

          {(data?.settlements || []).length > 0 && (
            <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                Recent Produce Supplier Payouts
              </h4>
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px]">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                    <tr>
                      <th className="py-2 px-3 text-left">Settlement #</th>
                      <th className="py-2 px-3 text-left">Farmer / Farm</th>
                      <th className="py-2 px-3 text-left">Method</th>
                      <th className="py-2 px-3 text-right">Net Paid</th>
                      <th className="py-2 px-3 text-left">Journal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {(data?.settlements || []).map((s) => (
                      <tr key={s.id}>
                        <td className="py-2 px-3 font-mono font-semibold">{s.settlement_no}</td>
                        <td className="py-2 px-3">{s.farmer_or_farm_name}</td>
                        <td className="py-2 px-3 uppercase font-mono">{s.payment_method}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">{fmtKes(s.net_paid_minor)}</td>
                        <td className="py-2 px-3 font-mono text-[#64748B]">{s.journal_id || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* 6. MARKET PRICE COMPARISON INPUT (FEEDS market_prices) */}
      {subTab === 'market_prices' && (
        <div className="space-y-4">
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
              Market Price Comparison Input (Feeds market_prices Table)
            </h4>
            <Allow need="reports.view"><form onSubmit={handleRecordMarketPrice} className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div>
                <label className="block font-medium text-[#475569] mb-1">Compare Shop SKU</label>
                <MazeSelect
                  value={mktSkuId}
                  onChange={(e) => {
                    const sid = e.target.value;
                    setMktSkuId(sid);
                    const it = data?.variable_items.find((x) => x.sku_id === sid);
                    if (it) {
                      setMktProduct(it.sku_name);
                      setMktOurPriceKes(String(it.price_per_kg_minor / 100));
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white"
                >
                  <option value="">Custom Product</option>
                  {(data?.variable_items || []).map((it) => (
                    <option key={it.sku_id} value={it.sku_id}>
                      {it.sku_name} ({fmtKes(it.price_per_kg_minor)}/kg)
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={mktProduct}
                  onChange={(e) => setMktProduct(e.target.value)}
                  placeholder="e.g. Tomatoes"
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Observed Market / Store *</label>
                <input
                  type="text"
                  required
                  value={mktMarketName}
                  onChange={(e) => setMktMarketName(e.target.value)}
                  placeholder="e.g. Wakulima Market"
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">County</label>
                <input
                  type="text"
                  value={mktCounty}
                  onChange={(e) => setMktCounty(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Qty &amp; Unit</label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    value={mktQty}
                    onChange={(e) => setMktQty(e.target.value)}
                    className="w-20 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                  />
                  <input
                    type="text"
                    value={mktUnit}
                    onChange={(e) => setMktUnit(e.target.value)}
                    className="flex-1 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0]"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Market Price (KES) *</label>
                <input
                  type="number"
                  step="any"
                  min="1"
                  required
                  value={mktPriceKes}
                  onChange={(e) => setMktPriceKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">Our Shop Price / kg (KES)</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={mktOurPriceKes}
                  onChange={(e) => setMktOurPriceKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] font-mono"
                />
              </div>
              <div className="flex items-end justify-end">
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="w-full px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold"
                >
                  Save &amp; Feed Market Index
                </button>
              </div>
            </form></Allow>

            {marketCompPreview && (
              <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-xs flex items-center justify-between">
                <span>
                  Normalized market price: <strong className="font-mono">{fmtKes(marketCompPreview.normalizedMarketPerUnitMinor)}/{mktUnit}</strong>
                </span>
                <span className="font-mono font-bold">
                  {marketCompPreview.position.replace('_', ' ')} ({(marketCompPreview.varianceBps / 100).toFixed(1)}%)
                </span>
              </div>
            )}
          </section>

          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
              Recorded Market Benchmarks
            </h4>
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px]">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                  <tr>
                    <th className="py-2 px-3 text-left">Date</th>
                    <th className="py-2 px-3 text-left">Product</th>
                    <th className="py-2 px-3 text-left">Market</th>
                    <th className="py-2 px-3 text-right">Market Price</th>
                    <th className="py-2 px-3 text-right">Our Price</th>
                    <th className="py-2 px-3 text-right">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {(data?.market_comparisons || []).map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 px-3 font-mono">{c.recorded_date}</td>
                      <td className="py-2 px-3 font-medium">{c.product_name}</td>
                      <td className="py-2 px-3 text-[#475569]">{c.market_name} {c.county ? `(${c.county})` : ''}</td>
                      <td className="py-2 px-3 text-right font-mono">
                        {fmtKes(c.market_price_minor)} / {c.qty} {c.unit}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{fmtKes(c.our_price_per_kg_minor)}</td>
                      <td className="py-2 px-3 text-right font-mono font-semibold">
                        {(c.variance_bps / 100).toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                  {(data?.market_comparisons || []).length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-[#64748B]">
                        No market price comparisons fed yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
