import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Edit3,
  Plus,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatDisplayDate,
  formatMoney,
  formatQty,
  lifespanDays,
  nextDueDate,
  parseIsoDate,
  purchaseAmount,
  todayIsoDate,
  tracksDepletion,
} from '../shared/summaryCore.ts';
import { SUBSCRIPTION_FREQUENCIES, UNITS } from '../shared/syncCore.ts';
import type {
  HouseholdData,
  MarketPriceEntry,
  Purchase,
  SubscriptionRecord,
  VendorListing,
} from '../shared/types.ts';
import { CONSUMER_GALLERY_BANNERS } from '../lib/visualAssets.ts';
import { ProductSearchPicker } from './ProductSearchPicker.tsx';
import { ProductPhotoField, ProductThumbnail, resolveProductThumbnailUrl } from './ProductThumbnail.tsx';

export interface PurchasePrefill {
  product: string;
  brand?: string;
  image_url?: string;
  date?: string;
}

type ShareChoice = 'private' | 'username' | 'anonymous';

interface PurchasesViewProps {
  data: HouseholdData;
  username: string;
  readOnly?: boolean;
  vendorListings?: VendorListing[];
  marketPrices?: MarketPriceEntry[];
  prefill?: PurchasePrefill | null;
  onClearPrefill?: () => void;
  onUpdateData: (updater: (prev: HouseholdData) => HouseholdData) => void;
  onShareMarketPrice: (payload: {
    product: string;
    brand?: string;
    qty: number;
    unit: string;
    store: string;
    price: number;
    anonymous: boolean;
    date?: string;
    entry_type?: 'purchase' | 'subscription';
    image_url?: string;
  }) => Promise<void>;
}

const PERIODS = ['All time', 'This month', 'Last 30 days', 'Last 90 days'] as const;

export const PurchasesView: React.FC<PurchasesViewProps> = ({
  data,
  username,
  readOnly = false,
  vendorListings = [],
  marketPrices = [],
  prefill,
  onClearPrefill,
  onUpdateData,
  onShareMarketPrice,
}) => {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('All time');
  const [entryFilter, setEntryFilter] = useState<'all' | 'purchases' | 'subscriptions'>('all');
  const [search, setSearch] = useState('');
  const [recordMenuOpen, setRecordMenuOpen] = useState(false);

  const [modal, setModal] = useState<{
    open: boolean;
    editingId: string | null;
    product: string;
    brand: string;
    image_url: string;
    bought: string;
    qty: string;
    unit: string;
    unitPrice: string;
    store: string;
    depleted: string;
    note: string;
    shareChoice: ShareChoice;
    error: string;
    saving: boolean;
  }>({
    open: false,
    editingId: null,
    product: '',
    brand: '',
    image_url: '',
    bought: todayIsoDate(),
    qty: '1',
    unit: 'unit(s)',
    unitPrice: '',
    store: '',
    depleted: '',
    note: '',
    shareChoice: 'private',
    error: '',
    saving: false,
  });

  const [subModal, setSubModal] = useState<{
    open: boolean;
    editingId: string | null;
    name: string;
    frequency: string;
    price: string;
    paid_date: string;
    next_due: string;
    provider: string;
    note: string;
    shareChoice: ShareChoice;
    error: string;
    saving: boolean;
  }>({
    open: false,
    editingId: null,
    name: '',
    frequency: 'Monthly',
    price: '',
    paid_date: todayIsoDate(),
    next_due: nextDueDate(todayIsoDate(), 'Monthly'),
    provider: '',
    note: '',
    shareChoice: 'private',
    error: '',
    saving: false,
  });

  const [quickShareModal, setQuickShareModal] = useState<{
    open: boolean;
    product: string;
    brand?: string;
    image_url?: string;
    qty: number;
    unit: string;
    store: string;
    price: number;
    date: string;
    entryType: 'purchase' | 'subscription';
    anonymous: boolean;
    saving: boolean;
  } | null>(null);

  React.useEffect(() => {
    if (prefill && !readOnly) {
      const catProd = data.products.find((p) => p.name === prefill.product);
      const targetName = prefill.product || data.products[0]?.name || '';
      const targetBrand = prefill.brand || catProd?.brand || '';
      const resolvedPrefillThumb =
        resolveProductThumbnailUrl({
          product: targetName,
          brand: targetBrand,
          imageUrl: prefill.image_url || catProd?.image_url,
          products: data.products,
          purchases: data.purchases,
          vendorListings,
          marketPrices,
        }) || '';
      setModal({
        open: true,
        editingId: null,
        product: targetName,
        brand: targetBrand,
        image_url: resolvedPrefillThumb,
        bought: prefill.date || todayIsoDate(),
        qty: '1',
        unit: 'unit(s)',
        unitPrice: '',
        store: '',
        depleted: '',
        note: '',
        shareChoice: 'private',
        error: '',
        saving: false,
      });
      onClearPrefill?.();
    }
  }, [prefill, readOnly, data.products, data.purchases, vendorListings, marketPrices, onClearPrefill]);

  const inPeriod = (iso: string) => {
    if (period === 'All time') return true;
    const today = new Date();
    const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const dt = parseIsoDate(iso);
    if (!dt) return false;
    if (period === 'This month') return iso.startsWith(thisMonth);
    if (period === 'Last 30 days') return today.getTime() - dt.getTime() <= 30 * 86_400_000;
    if (period === 'Last 90 days') return today.getTime() - dt.getTime() <= 90 * 86_400_000;
    return true;
  };

  const filteredPurchases = useMemo(() => {
    if (entryFilter === 'subscriptions') return [];
    const q = search.trim().toLowerCase();
    return [...data.purchases]
      .filter((p) => {
        if (!inPeriod(p.bought)) return false;
        if (!q) return true;
        return (
          p.product.toLowerCase().includes(q) ||
          (p.brand || '').toLowerCase().includes(q) ||
          (p.store || '').toLowerCase().includes(q) ||
          (p.note || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.bought || '').localeCompare(a.bought || '') || b.id.localeCompare(a.id));
  }, [data.purchases, period, entryFilter, search]);

  const filteredSubscriptions = useMemo(() => {
    if (entryFilter === 'purchases') return [];
    const q = search.trim().toLowerCase();
    return [...(data.subscriptions || [])]
      .filter((s) => {
        if (!inPeriod(s.paid_date)) return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          (s.provider || '').toLowerCase().includes(q) ||
          (s.frequency || '').toLowerCase().includes(q) ||
          (s.note || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.paid_date || '').localeCompare(a.paid_date || '') || b.id.localeCompare(a.id));
  }, [data.subscriptions, period, entryFilter, search]);

  const totalShown = useMemo(
    () =>
      filteredPurchases.reduce((sum, p) => sum + purchaseAmount(p), 0) +
      filteredSubscriptions.reduce((sum, s) => sum + (s.price || 0), 0),
    [filteredPurchases, filteredSubscriptions]
  );

  const openNewPurchaseModal = () => {
    setRecordMenuOpen(false);
    setModal({
      open: true,
      editingId: null,
      product: '',
      brand: '',
      image_url: '',
      bought: todayIsoDate(),
      qty: '1',
      unit: 'unit(s)',
      unitPrice: '',
      store: '',
      depleted: '',
      note: '',
      shareChoice: 'private',
      error: '',
      saving: false,
    });
  };

  const openNewSubModal = () => {
    setRecordMenuOpen(false);
    const today = todayIsoDate();
    setSubModal({
      open: true,
      editingId: null,
      name: '',
      frequency: 'Monthly',
      price: '',
      paid_date: today,
      next_due: nextDueDate(today, 'Monthly'),
      provider: '',
      note: '',
      shareChoice: 'private',
      error: '',
      saving: false,
    });
  };

  const openEditModal = (p: Purchase) => {
    setModal({
      open: true,
      editingId: p.id,
      product: p.product,
      brand: p.brand || '',
      image_url: p.image_url || '',
      bought: p.bought || todayIsoDate(),
      qty: String(p.qty ?? 1),
      unit: p.unit || 'unit(s)',
      unitPrice: String(p.unit_price ?? 0),
      store: p.store || '',
      depleted: p.depleted || '',
      note: p.note || '',
      shareChoice: 'private',
      error: '',
      saving: false,
    });
  };

  const openEditSubModal = (s: SubscriptionRecord) => {
    setSubModal({
      open: true,
      editingId: s.id,
      name: s.name,
      frequency: s.frequency || 'Monthly',
      price: String(s.price ?? 0),
      paid_date: s.paid_date || todayIsoDate(),
      next_due: s.next_due || nextDueDate(s.paid_date || todayIsoDate(), s.frequency || 'Monthly'),
      provider: s.provider || '',
      note: s.note || '',
      shareChoice: 'private',
      error: '',
      saving: false,
    });
  };

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = modal.product.trim();
    const brand = modal.brand.trim();
    const qty = Number(modal.qty);
    const unitPrice = Number(modal.unitPrice || 0);
    const store = modal.store.trim();
    const allowsDepletion = tracksDepletion(data.products, product);

    if (!product) {
      setModal((s) => ({ ...s, error: 'Select or enter a product' }));
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setModal((s) => ({ ...s, error: 'Quantity must be above 0' }));
      return;
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      setModal((s) => ({ ...s, error: 'Enter a valid unit price' }));
      return;
    }
    if (modal.shareChoice !== 'private' && !store) {
      setModal((s) => ({ ...s, error: 'Enter a store name to share price with the community' }));
      return;
    }

    setModal((s) => ({ ...s, saving: true, error: '' }));

    const resolvedThumb = modal.image_url.trim()
      ? modal.image_url.trim()
      : !modal.editingId
        ? resolveProductThumbnailUrl({
            product,
            brand,
            unit: modal.unit,
            products: data.products,
            purchases: data.purchases,
            vendorListings,
            marketPrices,
          })
        : undefined;

    const record: Purchase = {
      id: modal.editingId || Math.random().toString(36).slice(2, 12),
      product,
      ...(brand ? { brand } : {}),
      ...(resolvedThumb ? { image_url: resolvedThumb } : {}),
      bought: modal.bought,
      qty,
      unit: modal.unit,
      unit_price: unitPrice,
      store,
      depleted: allowsDepletion ? modal.depleted : '',
      note: modal.note.trim(),
      by: username,
    };

    onUpdateData((prev) => {
      const purchases = modal.editingId
        ? prev.purchases.map((item) => (item.id === modal.editingId ? record : item))
        : [record, ...prev.purchases];
      const products = resolvedThumb
        ? prev.products.map((pr) =>
            pr.name.toLowerCase() === product.toLowerCase() && !pr.image_url
              ? { ...pr, image_url: resolvedThumb }
              : pr
          )
        : prev.products;
      return { ...prev, purchases, products };
    });

    if (modal.shareChoice !== 'private' && store) {
      await onShareMarketPrice({
        product,
        brand,
        qty,
        unit: modal.unit,
        store,
        price: unitPrice,
        anonymous: modal.shareChoice === 'anonymous',
        date: modal.bought || todayIsoDate(),
        entry_type: 'purchase',
        ...(resolvedThumb ? { image_url: resolvedThumb } : {}),
      }).catch(() => undefined);
    }

    setModal((s) => ({ ...s, open: false, saving: false }));
  };

  const handleSaveSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = subModal.name.trim();
    const price = Number(subModal.price || 0);
    if (!name) {
      setSubModal((s) => ({ ...s, error: 'Enter a subscription name' }));
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setSubModal((s) => ({ ...s, error: 'Enter a valid price' }));
      return;
    }
    setSubModal((s) => ({ ...s, saving: true, error: '' }));

    const record: SubscriptionRecord = {
      id: subModal.editingId || Math.random().toString(36).slice(2, 12),
      name,
      frequency: subModal.frequency || 'Monthly',
      price,
      paid_date: subModal.paid_date || todayIsoDate(),
      next_due:
        subModal.next_due ||
        nextDueDate(subModal.paid_date || todayIsoDate(), subModal.frequency || 'Monthly'),
      provider: subModal.provider.trim() || undefined,
      note: subModal.note.trim() || undefined,
      by: username,
    };

    onUpdateData((prev) => {
      const list = prev.subscriptions || [];
      const subscriptions = subModal.editingId
        ? list.map((item) => (item.id === subModal.editingId ? record : item))
        : [record, ...list];
      return { ...prev, subscriptions };
    });

    if (subModal.shareChoice !== 'private') {
      await onShareMarketPrice({
        product: `${name} (${subModal.frequency} plan)`,
        brand: subModal.provider.trim() || undefined,
        qty: 1,
        unit: 'unit(s)',
        store: subModal.provider.trim() || 'Subscription Provider',
        price,
        anonymous: subModal.shareChoice === 'anonymous',
        date: record.paid_date,
        entry_type: 'subscription',
      }).catch(() => undefined);
    }

    setSubModal((s) => ({ ...s, open: false, saving: false }));
  };

  const markDepletedToday = (p: Purchase) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      purchases: prev.purchases.map((item) =>
        item.id === p.id ? { ...item, depleted: todayIsoDate() } : item
      ),
    }));
  };

  const deletePurchase = (id: string) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      purchases: prev.purchases.filter((item) => item.id !== id),
    }));
  };

  const deleteSubscription = (id: string) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      subscriptions: (prev.subscriptions || []).filter((item) => item.id !== id),
    }));
  };

  const showDepletedInput = tracksDepletion(data.products, modal.product);

  return (
    <div className="space-y-5">
      {/* Vibrant Spend & Receipt Studio Editorial Hero */}
      <div className="relative overflow-hidden rounded-3xl border border-blue-400/25 bg-[#0F172A] shadow-md shadow-[#1F5FCF]/10">
        <img
          src={CONSUMER_GALLERY_BANNERS.cartAisle}
          alt="Supermarket trolley with groceries, eggs, and household essentials"
          className="absolute inset-0 h-full w-full object-cover object-center opacity-80"
          referrerPolicy="no-referrer"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0F172A]/95 via-[#152B56]/86 to-[#1E3A8A]/45" />

        <div className="relative z-10 p-4 sm:p-6 flex flex-col gap-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-sky-300">
                Receipts &amp; Spend Studio
              </p>
              <h2 className="mt-1 text-lg sm:text-xl font-extrabold text-white tracking-tight">
                Purchases &amp; Subscriptions
              </h2>
              <p className="mt-0.5 text-xs text-blue-100/90 tabular-nums">
                {filteredPurchases.length} purchases · {filteredSubscriptions.length} subscriptions · Filtered Total{' '}
                {formatMoney(totalShown)}
              </p>
            </div>

            {!readOnly && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openNewPurchaseModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] shadow-sm border border-blue-300/40 min-h-[40px] whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Record Purchase
                </button>
                <button
                  type="button"
                  onClick={openNewSubModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-white/30 bg-white/95 text-[#1F5FCF] text-xs font-semibold hover:bg-white shadow-sm min-h-[40px] whitespace-nowrap shrink-0"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Record Subscription
                </button>
                <div className="relative hidden sm:block">
                  <button
                    type="button"
                    onClick={() => setRecordMenuOpen((v) => !v)}
                    aria-label="More record options"
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full border border-white/25 bg-white/15 text-white text-xs font-semibold hover:bg-white/25 backdrop-blur-md min-h-[40px]"
                  >
                    Quick Menu
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  {recordMenuOpen && (
                    <div className="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-2xl shadow-xl py-1 z-30">
                      <button
                        type="button"
                        onClick={openNewPurchaseModal}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-blue-50 flex items-center gap-2"
                      >
                        <Plus className="w-3.5 h-3.5 text-[#1F5FCF]" />
                        Record Purchase
                      </button>
                      <button
                        type="button"
                        onClick={openNewSubModal}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-emerald-50 flex items-center gap-2 border-t border-slate-100"
                      >
                        <CreditCard className="w-3.5 h-3.5 text-[#16A34A]" />
                        Record Subscription
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Frosted Glass Ledger Surface */}
      <div className="bento-glass p-4 sm:p-6">
        {/* 3-Tile Multi-Tonal Apple-Glass Summary Strip */}
        <div className="maze-bento-grid">
          <div className="rounded-2xl bg-gradient-to-br from-[#0F172A] via-[#152B56] to-[#1B428A] text-white p-4 shadow-md shadow-[#1F5FCF]/15 border border-blue-400/20">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-200">
              Filtered Spend
            </p>
            <p className="mt-1.5 text-xl font-extrabold font-mono tabular-nums">
              {formatMoney(totalShown)}
            </p>
          </div>
          <div className="rounded-2xl bg-[#EEF4FC]/95 border border-[#C9DCF8] p-4 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#1F5FCF]">
              Purchases Logged
            </p>
            <p className="mt-1.5 text-xl font-extrabold text-slate-900 font-mono tabular-nums">
              {filteredPurchases.length}
            </p>
          </div>
          <div className="rounded-2xl bg-[#ECF9F0]/95 border border-[#BCE6C6] p-4 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#248F3B]">
              Recurring Subscriptions
            </p>
            <p className="mt-1.5 text-xl font-extrabold text-slate-900 font-mono tabular-nums">
              {filteredSubscriptions.length}
            </p>
          </div>
        </div>

        {/* Apple-Bubble Filters */}
        <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all' as const, label: 'All Entries' },
                { id: 'purchases' as const, label: 'Purchases' },
                { id: 'subscriptions' as const, label: 'Subscriptions' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setEntryFilter(f.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                  entryFilter === f.id
                    ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white shadow-xs'
                    : 'bg-white/80 border-slate-200/80 text-slate-700 hover:bg-white'
                }`}
              >
                {f.label}
              </button>
            ))}
            <span className="text-slate-300 mx-1 hidden sm:inline">|</span>
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition-all ${
                  period === p
                    ? 'bg-[#0F172A] border-[#0F172A] text-white shadow-xs'
                    : 'bg-white/80 border-slate-200/80 text-slate-700 hover:bg-white'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="relative sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter purchases or subscriptions..."
              className="w-full min-h-[42px] rounded-full border border-slate-200/90 bg-white/85 backdrop-blur-md pl-10 pr-8 py-1.5 text-sm shadow-xs focus:border-[#1F5FCF] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

      {/* Subscriptions Section */}
      {filteredSubscriptions.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700 mb-2">
            Subscriptions ({filteredSubscriptions.length})
          </h3>
          <div className="border border-emerald-200 rounded-xl divide-y divide-emerald-100 bg-emerald-50/30">
            {filteredSubscriptions.map((s) => (
              <div
                key={s.id}
                className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{s.name}</span>
                    <span className="px-2 py-0.5 rounded-xl bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                      {s.frequency}
                    </span>
                    {s.provider && <span className="text-xs text-slate-500">· {s.provider}</span>}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    Paid {formatDisplayDate(s.paid_date)} · Next due {formatDisplayDate(s.next_due)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {formatMoney(s.price)}
                  </span>
                  {!readOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setQuickShareModal({
                            open: true,
                            product: `${s.name} (${s.frequency} plan)`,
                            brand: s.provider,
                            qty: 1,
                            unit: 'unit(s)',
                            store: s.provider || 'Subscription Provider',
                            price: s.price,
                            date: s.paid_date,
                            entryType: 'subscription',
                            anonymous: false,
                            saving: false,
                          })
                        }
                        title="Share subscription price"
                        className="p-2 text-slate-500 hover:text-[#1F5FCF] rounded-lg"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditSubModal(s)}
                        aria-label="Edit subscription"
                        className="p-2 text-slate-500 hover:text-[#1F5FCF] rounded-lg"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSubscription(s.id)}
                        aria-label="Delete subscription"
                        className="p-2 text-slate-400 hover:text-[#D92B2B] rounded-lg"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Purchases Table / Rows */}
      <div className="mt-5 border-t border-slate-100 divide-y divide-slate-100">
        {filteredPurchases.length === 0 && filteredSubscriptions.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm text-slate-500">No entries match your current filter.</p>
            {!readOnly && (
              <div className="mt-3 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={openNewPurchaseModal}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Record Purchase
                </button>
                <button
                  type="button"
                  onClick={openNewSubModal}
                  className="px-4 py-2 rounded-xl border border-emerald-300 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                >
                  Record Subscription
                </button>
              </div>
            )}
          </div>
        ) : (
          filteredPurchases.map((p) => {
            const total = purchaseAmount(p);
            const life = lifespanDays(data.products, p);
            const canDeplete = tracksDepletion(data.products, p.product);
            const matchedCat = data.products.find((pr) => pr.name === p.product)?.category;
            const rowThumb = resolveProductThumbnailUrl({
              product: p.product,
              brand: p.brand,
              unit: p.unit,
              imageUrl: p.image_url,
              products: data.products,
              purchases: data.purchases,
              vendorListings,
              marketPrices,
            });

            return (
              <div
                key={p.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-blue-50/40 px-2 rounded-xl transition-colors"
              >
                <div className="min-w-0 flex-1 flex items-start gap-3">
                  <ProductThumbnail
                    title={p.product}
                    department={matchedCat}
                    imageUrl={rowThumb}
                    size="sm"
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-sm font-semibold text-slate-900">{p.product}</span>
                      {p.brand && <span className="text-xs font-medium text-slate-500">· {p.brand}</span>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                      <span>Bought {formatDisplayDate(p.bought)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatQty(p.qty)} {p.unit || 'unit(s)'} × {formatMoney(p.unit_price)}
                      </span>
                      {p.store && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{p.store}</span>
                        </>
                      )}
                      {canDeplete && p.depleted && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#D92B2B] font-medium">
                            Depleted {formatDisplayDate(p.depleted)}
                            {life !== null ? ` (${life}d)` : ''}
                          </span>
                        </>
                      )}
                    </div>
                    {p.note && <p className="mt-1 text-xs text-slate-500">{p.note}</p>}
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {formatMoney(total)}
                  </span>
                  {!readOnly && (
                    <div className="flex items-center gap-1">
                      {p.store && (
                        <button
                          type="button"
                          onClick={() =>
                            setQuickShareModal({
                              open: true,
                              product: p.product,
                              brand: p.brand,
                              image_url: rowThumb || undefined,
                              qty: p.qty,
                              unit: p.unit || 'unit(s)',
                              store: p.store,
                              price: p.unit_price,
                              date: p.bought || todayIsoDate(),
                              entryType: 'purchase',
                              anonymous: false,
                              saving: false,
                            })
                          }
                          title="Share price to Community Market"
                          className="p-2 text-slate-500 hover:text-[#1F5FCF] rounded-lg min-h-[36px] min-w-[36px] flex items-center justify-center"
                        >
                          <Share2 className="w-4 h-4" />
                        </button>
                      )}
                      {canDeplete && !p.depleted && (
                        <button
                          type="button"
                          onClick={() => markDepletedToday(p)}
                          title="Mark depleted when this item runs out"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-[#D92B2B] transition-colors min-h-[36px]"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Depleted
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        aria-label="Edit purchase"
                        className="p-2 text-slate-500 hover:text-[#1F5FCF] rounded-lg min-h-[36px] min-w-[36px] flex items-center justify-center"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePurchase(p.id)}
                        aria-label="Delete purchase"
                        className="p-2 text-slate-400 hover:text-[#D92B2B] rounded-lg min-h-[36px] min-w-[36px] flex items-center justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
      </div>

      {/* Add / Edit Purchase Modal */}
      {modal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSavePurchase}
            className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {modal.editingId ? 'Edit Purchase' : 'Record Purchase'}
              </h3>
              <button
                type="button"
                onClick={() => setModal((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {modal.error && (
                <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {modal.error}
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Product</label>
                <ProductSearchPicker
                  products={data.products}
                  purchases={data.purchases}
                  vendorListings={vendorListings}
                  marketPrices={marketPrices}
                  value={modal.product}
                  required
                  onChange={(name, match) =>
                    setModal((s) => ({
                      ...s,
                      product: name,
                      brand: match ? match.brand || s.brand : s.brand,
                      image_url: match ? match.image_url || s.image_url : s.image_url,
                      depleted: tracksDepletion(data.products, name) ? s.depleted : '',
                    }))
                  }
                />
                {modal.product.trim() && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    {showDepletedInput
                      ? 'Tracks depletion dates for restock reminders.'
                      : 'Durable or non-depleting category — depletion date skipped.'}
                  </p>
                )}
              </div>

              <ProductPhotoField
                title={modal.product || 'Purchase Item'}
                department={data.products.find((pr) => pr.name === modal.product)?.category}
                imageUrl={modal.image_url}
                resolvedFallbackUrl={resolveProductThumbnailUrl({
                  product: modal.product,
                  brand: modal.brand,
                  unit: modal.unit,
                  products: data.products,
                  purchases: data.purchases,
                  vendorListings,
                  marketPrices,
                })}
                onChange={(nextUrl) => setModal((s) => ({ ...s, image_url: nextUrl }))}
                onError={(msg) => setModal((s) => ({ ...s, error: msg }))}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Brand (Optional)
                  </label>
                  <input
                    type="text"
                    value={modal.brand}
                    onChange={(e) => setModal((s) => ({ ...s, brand: e.target.value }))}
                    placeholder="e.g. Brookside, Jogoo"
                    maxLength={60}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Store / Market
                  </label>
                  <input
                    type="text"
                    value={modal.store}
                    onChange={(e) => setModal((s) => ({ ...s, store: e.target.value }))}
                    placeholder="e.g. Naivas, Quickmart, Mama Mboga"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    value={modal.qty}
                    onChange={(e) => setModal((s) => ({ ...s, qty: e.target.value }))}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                  <select
                    value={modal.unit}
                    onChange={(e) => setModal((s) => ({ ...s, unit: e.target.value }))}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-2.5 py-2 text-sm bg-white"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Unit Price (Ksh)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={modal.unitPrice}
                    onChange={(e) => setModal((s) => ({ ...s, unitPrice: e.target.value }))}
                    placeholder="0"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Date Bought
                  </label>
                  <input
                    type="date"
                    value={modal.bought}
                    onChange={(e) => setModal((s) => ({ ...s, bought: e.target.value }))}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                {showDepletedInput && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Date Depleted (Optional)
                    </label>
                    <input
                      type="date"
                      value={modal.depleted}
                      onChange={(e) => setModal((s) => ({ ...s, depleted: e.target.value }))}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Note (Optional)
                </label>
                <input
                  type="text"
                  value={modal.note}
                  onChange={(e) => setModal((s) => ({ ...s, note: e.target.value }))}
                  placeholder="Pack size, discount, or quality note"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {!modal.editingId && (
                <div className="p-3.5 rounded-xl bg-[#F5F7FA] border border-slate-200 space-y-2">
                  <p className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                    <Share2 className="w-4 h-4 text-[#1F5FCF]" />
                    Community Market Price Sharing
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'private' as const, label: 'Keep Private' },
                        { id: 'username' as const, label: `As ${username}` },
                        { id: 'anonymous' as const, label: 'Anonymously' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setModal((s) => ({ ...s, shareChoice: opt.id }))}
                        className={`px-2 py-2 rounded-xl border text-xs font-semibold truncate ${
                          modal.shareChoice === opt.id
                            ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModal((s) => ({ ...s, open: false }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modal.saving}
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-60"
              >
                {modal.saving ? 'Saving...' : 'Save Purchase'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Subscription Modal */}
      {subModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveSubscription}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {subModal.editingId ? 'Edit Subscription' : 'Record Subscription'}
              </h3>
              <button
                type="button"
                onClick={() => setSubModal((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {subModal.error && (
              <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {subModal.error}
              </p>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Subscription Name
              </label>
              <input
                type="text"
                value={subModal.name}
                onChange={(e) => setSubModal((s) => ({ ...s, name: e.target.value }))}
                placeholder="e.g. Zuku Fiber, Showmax, Gym"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Renewal Frequency
                </label>
                <select
                  value={subModal.frequency}
                  onChange={(e) => {
                    const freq = e.target.value;
                    setSubModal((s) => ({
                      ...s,
                      frequency: freq,
                      next_due: nextDueDate(s.paid_date, freq),
                    }));
                  }}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-2.5 text-sm bg-white"
                >
                  {SUBSCRIPTION_FREQUENCIES.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Price (Ksh)
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={subModal.price}
                  onChange={(e) => setSubModal((s) => ({ ...s, price: e.target.value }))}
                  placeholder="0"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Date Paid</label>
                <input
                  type="date"
                  value={subModal.paid_date}
                  onChange={(e) => {
                    const pd = e.target.value;
                    setSubModal((s) => ({
                      ...s,
                      paid_date: pd,
                      next_due: nextDueDate(pd, s.frequency),
                    }));
                  }}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Next Due Date
                </label>
                <input
                  type="date"
                  value={subModal.next_due}
                  onChange={(e) => setSubModal((s) => ({ ...s, next_due: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Provider / Store (Optional)
              </label>
              <input
                type="text"
                value={subModal.provider}
                onChange={(e) => setSubModal((s) => ({ ...s, provider: e.target.value }))}
                placeholder="e.g. Safaricom"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            {!subModal.editingId && (
              <div className="p-3 rounded-xl bg-[#F5F7FA] border border-slate-200 space-y-2">
                <p className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                  <Share2 className="w-3.5 h-3.5 text-[#1F5FCF]" />
                  Community Market Price Sharing
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'private' as const, label: 'Keep Private' },
                      { id: 'username' as const, label: `As ${username}` },
                      { id: 'anonymous' as const, label: 'Anonymously' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSubModal((s) => ({ ...s, shareChoice: opt.id }))}
                      className={`px-2 py-2 rounded-xl border text-xs font-semibold truncate ${
                        subModal.shareChoice === opt.id
                          ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubModal((s) => ({ ...s, open: false }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={subModal.saving}
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-60"
              >
                {subModal.saving ? 'Saving...' : 'Save Subscription'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Share Existing Entry Modal */}
      {quickShareModal?.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Share Price to Community Market</h3>
            <div className="flex items-center gap-2.5">
              <ProductThumbnail
                title={quickShareModal.product}
                department={data.products.find((pr) => pr.name === quickShareModal.product)?.category}
                imageUrl={resolveProductThumbnailUrl({
                  product: quickShareModal.product,
                  brand: quickShareModal.brand,
                  unit: quickShareModal.unit,
                  imageUrl: quickShareModal.image_url,
                  products: data.products,
                  purchases: data.purchases,
                  vendorListings,
                  marketPrices,
                })}
                size="sm"
              />
              <p className="text-xs text-slate-600 min-w-0">
                {quickShareModal.product} · {formatMoney(quickShareModal.price)} at{' '}
                {quickShareModal.store}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setQuickShareModal((s) => (s ? { ...s, anonymous: false } : s))}
                className={`py-2 px-3 rounded-xl border text-xs font-semibold ${
                  !quickShareModal.anonymous
                    ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                With Username ({username})
              </button>
              <button
                type="button"
                onClick={() => setQuickShareModal((s) => (s ? { ...s, anonymous: true } : s))}
                className={`py-2 px-3 rounded-xl border text-xs font-semibold ${
                  quickShareModal.anonymous
                    ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                Anonymously
              </button>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setQuickShareModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={quickShareModal.saving}
                onClick={async () => {
                  setQuickShareModal((s) => (s ? { ...s, saving: true } : s));
                  await onShareMarketPrice({
                    product: quickShareModal.product,
                    brand: quickShareModal.brand,
                    qty: quickShareModal.qty,
                    unit: quickShareModal.unit,
                    store: quickShareModal.store,
                    price: quickShareModal.price,
                    anonymous: quickShareModal.anonymous,
                    date: quickShareModal.date,
                    entry_type: quickShareModal.entryType,
                    ...(quickShareModal.image_url ? { image_url: quickShareModal.image_url } : {}),
                  }).catch(() => undefined);
                  setQuickShareModal(null);
                }}
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold"
              >
                {quickShareModal.saving ? 'Sharing...' : 'Share Price'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
