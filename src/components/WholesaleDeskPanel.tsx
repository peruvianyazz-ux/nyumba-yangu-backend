import { MazeSelect } from './MazeSelect.tsx';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Package,
  Plus,
  ShieldAlert,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { formatMoney, formatQty, todayIsoDate } from '../shared/summaryCore.ts';
import type { SalePaymentMethod, VendorSale, VendorSku } from '../shared/types.ts';
import {
  calculateWholesaleQuote,
  suggestDefaultWholesaleSku,
  summarizeVanDispatches,
  summarizeWholesaleExposure,
  type WholesaleVanDispatchRecord,
} from '../shared/wholesaleDesk.ts';

export type WholesaleDeskTab = 'quote' | 'van';

interface WholesaleDeskPanelProps {
  open: boolean;
  initialTab: WholesaleDeskTab;
  uid: string;
  skus: VendorSku[];
  sales: VendorSale[];
  onClose: () => void;
  onLoadQuoteToPos: (payload: {
    sku: VendorSku;
    qtyCases: number;
    discountedCasePrice: number;
    note: string;
    paymentMethod?: SalePaymentMethod;
    buyerName?: string;
    buyerPhone?: string;
    buyerKraPin?: string;
  }) => void;
  onOpenLedgerFilter: (filter: 'pending_bank' | 'credit_ledger') => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

function loadVanDispatches(uid: string): WholesaleVanDispatchRecord[] {
  try {
    const raw = localStorage.getItem(`maze_wholesale_vans_${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveVanDispatches(uid: string, records: WholesaleVanDispatchRecord[]) {
  try {
    localStorage.setItem(`maze_wholesale_vans_${uid}`, JSON.stringify(records));
  } catch {
    // ignore storage quota limits
  }
}

export const WholesaleDeskPanel: React.FC<WholesaleDeskPanelProps> = ({
  open,
  initialTab,
  uid,
  skus,
  sales,
  onClose,
  onLoadQuoteToPos,
  onOpenLedgerFilter,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<WholesaleDeskTab>(initialTab);
  const [selectedSkuId, setSelectedSkuId] = useState<string>('');
  const [qtyInput, setQtyInput] = useState<string>('10');
  const [customDiscount, setCustomDiscount] = useState<string>('');
  const [buyerName, setBuyerName] = useState<string>('');
  const [buyerPhone, setBuyerPhone] = useState<string>('');
  const [buyerKraPin, setBuyerKraPin] = useState<string>('');
  const [preferredMethod, setPreferredMethod] = useState<SalePaymentMethod>('mpesa');

  const [vanRecords, setVanRecords] = useState<WholesaleVanDispatchRecord[]>(() =>
    loadVanDispatches(uid)
  );
  const [vanRoute, setVanRoute] = useState('');
  const [vanPlate, setVanPlate] = useState('');
  const [vanRep, setVanRep] = useState('');
  const [vanSkuId, setVanSkuId] = useState('');
  const [vanCasesLoaded, setVanCasesLoaded] = useState('25');

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    const def = suggestDefaultWholesaleSku(skus);
    if (!selectedSkuId || !skus.some((s) => s.id === selectedSkuId)) {
      setSelectedSkuId(def?.id || '');
    }
    if (!vanSkuId || !skus.some((s) => s.id === vanSkuId)) {
      setVanSkuId(def?.id || '');
    }
  }, [skus, selectedSkuId, vanSkuId]);

  useEffect(() => {
    saveVanDispatches(uid, vanRecords);
  }, [uid, vanRecords]);

  const selectedSku = useMemo(
    () => skus.find((s) => s.id === selectedSkuId) || suggestDefaultWholesaleSku(skus),
    [skus, selectedSkuId]
  );

  const quote = useMemo(() => {
    if (!selectedSku) return null;
    const cf = selectedSku.custom_fields || {};
    const qty = Math.max(1, Number(qtyInput) || 1);
    const parsedCustom = customDiscount.trim() === '' ? null : Number(customDiscount);
    return calculateWholesaleQuote({
      baseCasePrice: Number(selectedSku.sell_price) || 0,
      costPerCase: Number(selectedSku.cost_price) || 0,
      qtyCases: qty,
      unitsPerCaseStr: cf.units_per_case || selectedSku.specs,
      minOrderQtyStr: cf.min_order_qty,
      tierBreaksStr: cf.bulk_tier_discount,
      customDiscountPct: parsedCustom,
      taxTyCd: selectedSku.tax_ty_cd,
    });
  }, [selectedSku, qtyInput, customDiscount]);

  const vanSummary = useMemo(() => summarizeVanDispatches(vanRecords), [vanRecords]);
  const exposure = useMemo(() => summarizeWholesaleExposure(sales), [sales]);

  if (!open) return null;

  const handleApplyQuote = () => {
    if (!selectedSku || !quote) {
      onNotify('Select a wholesale carton/bale SKU first.', 'err');
      return;
    }
    const tierNote = `${quote.appliedTierLabel} · ${quote.qtyCases} ${selectedSku.unit || 'carton'}(s) (${quote.totalRetailUnits} retail units)`;
    onLoadQuoteToPos({
      sku: selectedSku,
      qtyCases: quote.qtyCases,
      discountedCasePrice: quote.discountedCasePrice,
      note: tierNote,
      paymentMethod: preferredMethod,
      buyerName: buyerName.trim() || undefined,
      buyerPhone: buyerPhone.trim() || undefined,
      buyerKraPin: buyerKraPin.trim().toUpperCase() || undefined,
    });
    onClose();
  };

  const handleAddVanLoad = (e: React.FormEvent) => {
    e.preventDefault();
    const targetSku = skus.find((s) => s.id === vanSkuId) || selectedSku;
    if (!vanRoute.trim() || !targetSku) {
      onNotify('Enter a distribution route and choose a wholesale SKU.', 'err');
      return;
    }
    const loaded = Math.max(1, Math.round(Number(vanCasesLoaded) || 0));
    const rec: WholesaleVanDispatchRecord = {
      id: `van_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      date: todayIsoDate(),
      route: vanRoute.trim(),
      vehicle_plate: vanPlate.trim().toUpperCase() || 'DEPOT-VAN',
      rep_name: vanRep.trim() || 'Route Rep',
      sku_id: targetSku.id,
      sku_name: targetSku.name,
      cases_loaded: loaded,
      cases_sold: 0,
      unit_price: Number(targetSku.sell_price) || 0,
      status: 'en_route',
    };
    setVanRecords((prev) => [rec, ...prev]);
    setVanRoute('');
    setVanRep('');
    onNotify(`Dispatched ${loaded} ${targetSku.unit || 'cases'} on route ${rec.route}.`);
  };

  const updateVanCasesSold = (id: string, nextSoldRaw: number) => {
    setVanRecords((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const clamped = Math.min(r.cases_loaded, Math.max(0, Math.round(nextSoldRaw)));
        return { ...r, cases_sold: clamped };
      })
    );
  };

  const handleBillVanDispatch = (rec: WholesaleVanDispatchRecord) => {
    if (rec.cases_sold <= 0) {
      onNotify('Enter how many cases were sold on this route before billing in POS.', 'err');
      return;
    }
    const targetSku = skus.find((s) => s.id === rec.sku_id);
    if (!targetSku) {
      onNotify('The SKU for this van loadout is no longer in inventory.', 'err');
      return;
    }
    setVanRecords((prev) =>
      prev.map((r) =>
        r.id === rec.id ? { ...r, status: 'reconciled', billed_in_pos: true } : r
      )
    );
    onLoadQuoteToPos({
      sku: targetSku,
      qtyCases: rec.cases_sold,
      discountedCasePrice: rec.unit_price || targetSku.sell_price,
      note: `Van Route: ${rec.route} (${rec.vehicle_plate} · ${rec.rep_name}) · Returns: ${Math.max(0, rec.cases_loaded - rec.cases_sold)}`,
      paymentMethod: 'mpesa',
      buyerName: `${rec.rep_name} (${rec.route})`,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 w-full h-full flex flex-col bg-[#F8F8F8] dark:bg-black">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Wholesale & Distribution Desk"
        className="w-full max-w-5xl mx-auto flex-1 flex flex-col border-x border-slate-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] overflow-hidden text-slate-900 dark:text-white"
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Maze® Wholesale &amp; Distribution Workbench
            </p>
            <h2 className="text-base sm:text-lg font-bold truncate">
              Bulk Tier Quotes, MOQ Checks &amp; Van Route Loadouts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close wholesale desk"
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-nav & Dispatch Guardrail Bar */}
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('quote')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                activeTab === 'quote'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Bulk Tier &amp; B2B Quote
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('van')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                activeTab === 'van'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              Van Route Loadouts ({vanSummary.openRoutesCount})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {exposure.pendingBankClearanceCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onOpenLedgerFilter('pending_bank');
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 font-bold hover:bg-amber-100"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                {exposure.pendingBankClearanceCount} EFT Hold ({formatMoney(exposure.pendingBankClearanceTotal)})
              </button>
            )}
            {exposure.creditOutstandingCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onOpenLedgerFilter('credit_ledger');
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-100"
              >
                B2B Credit Due: {formatMoney(exposure.creditOutstandingTotal)}
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {skus.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center space-y-2">
              <Package className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-bold text-slate-800">No wholesale carton SKUs yet</p>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                Add at least one wholesale bale, carton, 50kg sack, or pallet in Cartons &amp; Tiers (or import from the catalog) to calculate tier quotes and load route vans.
              </p>
            </div>
          ) : activeTab === 'quote' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left: Inputs */}
              <div className="lg:col-span-7 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Wholesale Case / Bale / Pallet Line
                    </label>
                    <MazeSelect
                      aria-label="Select wholesale SKU"
                      value={selectedSku?.id || ''}
                      onChange={(e) => {
                        setSelectedSkuId(e.target.value);
                        setCustomDiscount('');
                      }}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900"
                    >
                      {skus.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} — {formatMoney(s.sell_price)}/{s.unit || 'carton'} ({formatQty(s.units_remaining)} in stock)
                        </option>
                      ))}
                    </MazeSelect>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Order Quantity ({selectedSku?.unit || 'carton'}s)
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={qtyInput}
                      onChange={(e) => setQtyInput(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Custom Tier Override % (Optional)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="60"
                      step="0.5"
                      value={customDiscount}
                      onChange={(e) => setCustomDiscount(e.target.value)}
                      placeholder="Auto from tier breaks"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>

                {/* Tier Quick Selectors */}
                {quote && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Volume Tier Pricing Breaks
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {quote.tiers.map((tier) => {
                        const active =
                          customDiscount.trim() === '' && quote.appliedTierLabel === tier.label;
                        return (
                          <button
                            key={tier.label}
                            type="button"
                            onClick={() => {
                              setCustomDiscount('');
                              setQtyInput(String(Math.max(tier.minCases, quote.moq)));
                            }}
                            className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                              active
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                            }`}
                          >
                            <p className="text-[11px] font-bold truncate">{tier.label}</p>
                            <p
                              className={`text-xs font-mono tabular-nums mt-0.5 ${
                                active ? 'text-amber-300' : 'text-slate-600'
                              }`}
                            >
                              {formatMoney(quote.baseCasePrice * (1 - tier.discountPct / 100))}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* B2B Buyer & eTIMS Details */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                    B2B Duka / Institutional Buyer Details (KRA eTIMS Ready)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Duka / Shop Name
                      </label>
                      <input
                        type="text"
                        value={buyerName}
                        onChange={(e) => setBuyerName(e.target.value)}
                        placeholder="e.g. Tumaini Mini Mart"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Buyer Phone
                      </label>
                      <input
                        type="tel"
                        value={buyerPhone}
                        onChange={(e) => setBuyerPhone(e.target.value)}
                        placeholder="07XX XXX XXX"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Buyer KRA PIN (B2B)
                      </label>
                      <input
                        type="text"
                        maxLength={11}
                        value={buyerKraPin}
                        onChange={(e) => setBuyerKraPin(e.target.value.toUpperCase())}
                        placeholder="P051..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono uppercase"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Settlement Mode:
                    </span>
                    {(
                      [
                        { id: 'mpesa', label: 'M-Pesa' },
                        { id: 'bank_transfer', label: 'PesaLink / EFT' },
                        { id: 'cash', label: 'Cash & Carry' },
                        { id: 'credit', label: 'Net Credit Terms' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPreferredMethod(m.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                          preferredMethod === m.id
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right: Live Proforma Summary */}
              {selectedSku && quote && (
                <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Wholesale Quote Summary
                        </p>
                        <h3 className="text-sm font-bold text-slate-900 mt-0.5">
                          {selectedSku.name}
                        </h3>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                          quote.moqMet
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {quote.moqMet ? `MOQ ${quote.moq} Met` : `Below MOQ (${quote.moq})`}
                      </span>
                    </div>

                    {!quote.moqMet && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-center gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>
                          Minimum Order Qty for this line is <strong>{quote.moq}</strong>{' '}
                          {selectedSku.unit || 'carton'}(s).
                        </span>
                      </div>
                    )}

                    <div className="space-y-1.5 text-xs border-y border-slate-200 py-3">
                      <div className="flex justify-between">
                        <span className="text-slate-600">Applied Tier ({quote.discountPct}% off)</span>
                        <span className="font-semibold text-slate-900">{quote.appliedTierLabel}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">Discounted Case Price</span>
                        <span className="font-bold font-mono tabular-nums text-slate-900">
                          {formatMoney(quote.discountedCasePrice)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">
                          Duka Unit Cost ({quote.unitsPerCase}/case)
                        </span>
                        <span className="font-mono tabular-nums text-slate-800">
                          {formatMoney(quote.dukaUnitEquivalentPrice)} / pc ({quote.totalRetailUnits} pcs)
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">
                          Taxable Ex-VAT + VAT ({quote.vatRatePct}%)
                        </span>
                        <span className="font-mono tabular-nums text-slate-700">
                          {formatMoney(quote.netExVat)} + {formatMoney(quote.vatAmount)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">Estimated Depot Gross Profit</span>
                        <span
                          className={`font-bold font-mono tabular-nums ${
                            quote.grossProfit >= 0 ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {formatMoney(quote.grossProfit)} ({quote.marginPct}%)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between pt-1">
                      <span className="text-xs font-bold uppercase text-slate-600">
                        Total Proforma (KES)
                      </span>
                      <span className="text-2xl font-extrabold font-mono tabular-nums text-slate-900">
                        {formatMoney(quote.totalRevenue)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleApplyQuote}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold py-2.5 px-4 transition-colors"
                  >
                    Load Quote into B2B POS
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Active Routes</p>
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {vanSummary.openRoutesCount} / {vanSummary.routeCount}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Cases Loaded</p>
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {formatQty(vanSummary.totalLoadedCases)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Sold / Returned</p>
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {formatQty(vanSummary.totalSoldCases)} / {formatQty(vanSummary.totalReturnCases)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-900 text-white p-3">
                  <p className="text-[11px] font-semibold text-amber-300">Route Sales Billed</p>
                  <p className="text-lg font-extrabold tabular-nums mt-0.5">
                    {formatMoney(vanSummary.soldRevenueValue)}
                  </p>
                </div>
              </div>

              {/* Dispatch Form */}
              <form
                onSubmit={handleAddVanLoad}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
              >
                <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Truck className="w-4 h-4 text-slate-700" />
                  Dispatch Sales Van / Lorry Manifest
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
                  <input
                    type="text"
                    value={vanRoute}
                    onChange={(e) => setVanRoute(e.target.value)}
                    placeholder="Route (e.g. Thika – Makongeni)"
                    className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                  />
                  <input
                    type="text"
                    value={vanPlate}
                    onChange={(e) => setVanPlate(e.target.value.toUpperCase())}
                    placeholder="Plate (e.g. KDK 412J)"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono uppercase"
                  />
                  <input
                    type="text"
                    value={vanRep}
                    onChange={(e) => setVanRep(e.target.value)}
                    placeholder="Driver / Sales Rep"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                  />
                  <input
                    type="number"
                    min="1"
                    value={vanCasesLoaded}
                    onChange={(e) => setVanCasesLoaded(e.target.value)}
                    placeholder="Cases Loaded"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono tabular-nums"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <MazeSelect
                    aria-label="Select SKU for van loadout"
                    value={vanSkuId || selectedSku?.id || ''}
                    onChange={(e) => setVanSkuId(e.target.value)}
                    className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold"
                  >
                    {skus.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({formatMoney(s.sell_price)}/{s.unit || 'carton'})
                      </option>
                    ))}
                  </MazeSelect>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-xs font-bold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Dispatch Van Load
                  </button>
                </div>
              </form>

              {/* Van Manifest Table */}
              {vanRecords.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  No van dispatches logged yet. Create a route loadout above to track cases loaded, sold, and returned at end of day.
                </p>
              ) : (
                <div className="space-y-2">
                  {vanRecords.map((rec) => {
                    const returnCases = Math.max(0, rec.cases_loaded - rec.cases_sold);
                    return (
                      <div
                        key={rec.id}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900">{rec.route}</span>
                            <span className="font-mono text-[11px] text-slate-600">
                              {rec.vehicle_plate} · {rec.rep_name}
                            </span>
                            {rec.status === 'reconciled' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                                <CheckCircle2 className="w-3 h-3" />
                                Reconciled
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-bold text-[10px]">
                                En Route
                              </span>
                            )}
                          </div>
                          <p className="text-slate-600 truncate">
                            {rec.sku_name} · Loaded <strong>{rec.cases_loaded}</strong> @{' '}
                            <span className="font-mono tabular-nums">
                              {formatMoney(rec.unit_price)}
                            </span>{' '}
                            · Returns: <strong>{returnCases}</strong>
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <label className="text-[11px] font-semibold text-slate-600">
                            Sold:
                            <input
                              type="number"
                              min="0"
                              max={rec.cases_loaded}
                              disabled={rec.status === 'reconciled'}
                              value={rec.cases_sold}
                              onChange={(e) => updateVanCasesSold(rec.id, Number(e.target.value))}
                              className="ml-1.5 w-16 rounded-lg border border-slate-300 px-2 py-1 font-mono tabular-nums text-slate-900 disabled:bg-slate-100"
                            />
                          </label>
                          {rec.status !== 'reconciled' && (
                            <button
                              type="button"
                              onClick={() => handleBillVanDispatch(rec)}
                              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold"
                            >
                              Bill Sold in POS
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Remove route record"
                            onClick={() =>
                              setVanRecords((prev) => prev.filter((item) => item.id !== rec.id))
                            }
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
