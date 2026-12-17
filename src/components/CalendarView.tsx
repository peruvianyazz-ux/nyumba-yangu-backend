import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Edit3,
  Package,
  Plus,
  Search,
  Share2,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import {
  CALENDAR_DOT_LEGEND,
  buildMonthCalendarSummary,
} from '../shared/calendarCore.ts';
import {
  formatDisplayDate,
  formatMoney,
  nextDueDate,
  productStats,
  todayIsoDate,
  tracksDepletion,
} from '../shared/summaryCore.ts';
import { CADENCES, CATEGORIES, SUBSCRIPTION_FREQUENCIES, UNITS } from '../shared/syncCore.ts';
import type {
  HouseholdData,
  LocalEvent,
  MarketPriceEntry,
  Product,
  Purchase,
  SubscriptionRecord,
  VendorListing,
} from '../shared/types.ts';
import { EventsSection } from './EventsSection.tsx';
import { ProductSearchPicker } from './ProductSearchPicker.tsx';
import { ProductPhotoField, ProductThumbnail, resolveProductThumbnailUrl } from './ProductThumbnail.tsx';
import { SHOWCASE_CATEGORY_TILES } from '../lib/visualAssets.ts';

type CalendarPanelTab = 'calendar' | 'products' | 'habits' | 'events';
type ShareChoice = 'private' | 'username' | 'anonymous';

interface CalendarViewProps {
  data: HouseholdData;
  username: string;
  readOnly?: boolean;
  events?: LocalEvent[];
  vendorListings?: VendorListing[];
  marketPrices?: MarketPriceEntry[];
  token?: string | null;
  userUid?: string;
  userAdmin?: boolean;
  resetSignal?: number;
  onOpenPlanner?: () => void;
  onEventsUpdated?: (next: LocalEvent[]) => void;
  onUpdateData: (updater: (prev: HouseholdData) => HouseholdData) => void;
  onQuickAddShopping: (productName: string, brand?: string, imageUrl?: string) => void;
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

const WEEKDAYS_SINGLE: ReadonlyArray<{ short: string; full: string }> = [
  { short: 'M', full: 'Monday' },
  { short: 'T', full: 'Tuesday' },
  { short: 'W', full: 'Wednesday' },
  { short: 'T', full: 'Thursday' },
  { short: 'F', full: 'Friday' },
  { short: 'S', full: 'Saturday' },
  { short: 'S', full: 'Sunday' },
];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const CalendarView: React.FC<CalendarViewProps> = ({
  data,
  username,
  readOnly = false,
  events = [],
  vendorListings = [],
  marketPrices = [],
  token = null,
  userUid,
  userAdmin = false,
  resetSignal = 0,
  onOpenPlanner,
  onEventsUpdated,
  onUpdateData,
  onQuickAddShopping,
  onShareMarketPrice,
}) => {
  const today = new Date();
  const [panelTab, setPanelTab] = useState<CalendarPanelTab>('calendar');
  const calendarSectionRef = useRef<HTMLElement | null>(null);
  const agendaSectionRef = useRef<HTMLDivElement | null>(null);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth()); // 0-based
  const [calendarViewMode, setCalendarViewMode] = useState<'month' | 'year'>('month');
  const [selectedDay, setSelectedDay] = useState(today.getDate());
  const [category, setCategory] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [habitSearch, setHabitSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<string | null>(null);

  useEffect(() => {
    if (resetSignal > 0) {
      setPanelTab('calendar');
    }
  }, [resetSignal]);

  const handleSelectPanelTab = (tab: CalendarPanelTab) => {
    setPanelTab(tab);
    if (tab === 'calendar' && typeof window !== 'undefined' && window.innerWidth < 1024) {
      window.requestAnimationFrame(() => {
        calendarSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  };

  const [newCategoryName, setNewCategoryName] = useState('');
  const [showNewCategoryInput, setShowNewCategoryInput] = useState(false);
  const [newCadenceName, setNewCadenceName] = useState('');
  const [showNewCadenceInput, setShowNewCadenceInput] = useState(false);

  const [productModal, setProductModal] = useState<{
    open: boolean;
    editingName: string | null;
    name: string;
    brand: string;
    category: string;
    cadence: string;
    image_url: string;
    error: string;
  }>({
    open: false,
    editingName: null,
    name: '',
    brand: '',
    category: 'Pantry & Kitchen',
    cadence: 'Monthly',
    image_url: '',
    error: '',
  });

  const [purchaseModal, setPurchaseModal] = useState<{
    open: boolean;
    product: string;
    brand: string;
    image_url: string;
    bought: string;
    qty: string;
    unit: string;
    unitPrice: string;
    store: string;
    note: string;
    shareChoice: ShareChoice;
    error: string;
    saving: boolean;
  }>({
    open: false,
    product: '',
    brand: '',
    image_url: '',
    bought: todayIsoDate(),
    qty: '1',
    unit: 'unit(s)',
    unitPrice: '',
    store: '',
    note: '',
    shareChoice: 'private',
    error: '',
    saving: false,
  });

  const [subModal, setSubModal] = useState<{
    open: boolean;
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

  const [depleteModal, setDepleteModal] = useState<{
    open: boolean;
    purchaseId: string;
    date: string;
    error: string;
  }>({
    open: false,
    purchaseId: '',
    date: todayIsoDate(),
    error: '',
  });

  const [newHabit, setNewHabit] = useState('');

  const monthSummary = useMemo(
    () => buildMonthCalendarSummary(data, events, viewYear, viewMonth),
    [data, events, viewYear, viewMonth]
  );
  const {
    monthKey,
    daysInMonth,
    firstWeekdayMon0,
    dayEvents,
    monthMomentsCount,
    monthPreviewMoments,
  } = monthSummary;
  const selectedIso = `${monthKey}-${String(selectedDay).padStart(2, '0')}`;

  const setDateFromIso = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return;
    const y = Number.parseInt(m[1], 10);
    const mo = Number.parseInt(m[2], 10) - 1;
    const d = Number.parseInt(m[3], 10);
    if (mo >= 0 && mo <= 11 && d >= 1 && d <= 31) {
      setViewYear(y);
      setViewMonth(mo);
      const maxD = new Date(y, mo + 1, 0).getDate();
      setSelectedDay(Math.min(d, maxD));
    }
  };

  const allCategories = useMemo(() => {
    const base = CATEGORIES.filter((c) => c !== 'All');
    const custom = Array.isArray(data.custom_categories) ? data.custom_categories : [];
    const seen = new Set(base.map((c) => c.toLowerCase()));
    const merged = ['All', ...base];
    for (const c of custom) {
      if (c && !seen.has(c.toLowerCase())) {
        seen.add(c.toLowerCase());
        merged.push(c);
      }
    }
    return merged;
  }, [data.custom_categories]);

  const allCadences = useMemo(() => {
    const custom = Array.isArray(data.custom_cadences) ? data.custom_cadences : [];
    const seen = new Set(CADENCES.map((c) => c.toLowerCase()));
    const merged: string[] = [...CADENCES];
    for (const c of custom) {
      if (c && !seen.has(c.toLowerCase())) {
        seen.add(c.toLowerCase());
        merged.push(c);
      }
    }
    return merged;
  }, [data.custom_cadences]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...data.products]
      .filter((p) => {
        if (category !== 'All' && p.category !== category) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.brand || '').toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data.products, category, search]);

  const filteredHabits = useMemo(() => {
    const q = habitSearch.trim().toLowerCase();
    if (!q) return data.habits;
    return data.habits.filter((h) => h.toLowerCase().includes(q));
  }, [data.habits, habitSearch]);

  const activeProduct = useMemo(() => {
    if (!selectedProduct) return null;
    return data.products.find((p) => p.name === selectedProduct) || null;
  }, [data.products, selectedProduct]);

  const activeStats = useMemo(
    () => (activeProduct ? productStats(data, activeProduct.name) : null),
    [data, activeProduct]
  );

  const openPurchasesForDeplete = useMemo(
    () =>
      data.purchases
        .filter((p) => tracksDepletion(data.products, p.product) && !p.depleted)
        .sort((a, b) => (b.bought || '').localeCompare(a.bought || '')),
    [data.purchases, data.products]
  );

  const monthHabitMap = data.months[monthKey]?.habit_days || {};

  // Daily habits progress computation (Red -> Orange -> Green)
  const dailyHabitsTotal = data.habits.length;
  const dailyHabitsDone = useMemo(
    () =>
      data.habits.filter((h) => (monthHabitMap[h] || []).includes(selectedDay)).length,
    [data.habits, monthHabitMap, selectedDay]
  );
  const dailyHabitPct =
    dailyHabitsTotal > 0 ? Math.round((dailyHabitsDone / dailyHabitsTotal) * 100) : 0;
  const habitBarColor =
    dailyHabitPct >= 80
      ? 'bg-[#16A34A]'
      : dailyHabitPct >= 40
        ? 'bg-[#D97706]'
        : 'bg-[#D92B2B]';
  const habitsOnTrack = dailyHabitsTotal > 0 && dailyHabitsDone === dailyHabitsTotal;

  const yearOptions = useMemo(() => {
    const baseY = today.getFullYear();
    return [baseY - 2, baseY - 1, baseY, baseY + 1, baseY + 2];
  }, []);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
    const maxD = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    setSelectedDay((d) => Math.min(d, maxD));
  };

  const toggleHabitDay = (habit: string) => {
    if (readOnly) return;
    onUpdateData((prev) => {
      const months = { ...prev.months };
      const curMonth = months[monthKey]
        ? { ...months[monthKey], habit_days: { ...months[monthKey].habit_days } }
        : { habit_days: {} };
      const list = new Set(curMonth.habit_days[habit] || []);
      if (list.has(selectedDay)) {
        list.delete(selectedDay);
      } else {
        list.add(selectedDay);
      }
      curMonth.habit_days[habit] = [...list].sort((a, b) => a - b);
      months[monthKey] = curMonth;
      return { ...prev, months };
    });
  };

  const handleAddHabit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const clean = newHabit.trim();
    if (!clean || data.habits.includes(clean)) return;
    onUpdateData((prev) => ({ ...prev, habits: [...prev.habits, clean] }));
    setNewHabit('');
  };

  const handleDeleteHabit = (habit: string) => {
    if (readOnly) return;
    onUpdateData((prev) => {
      const months = { ...prev.months };
      for (const mk of Object.keys(months)) {
        if (months[mk]?.habit_days?.[habit]) {
          const hd = { ...months[mk].habit_days };
          delete hd[habit];
          months[mk] = { ...months[mk], habit_days: hd };
        }
      }
      return { ...prev, habits: prev.habits.filter((h) => h !== habit), months };
    });
  };

  const handleAddCustomCategory = () => {
    const clean = newCategoryName.trim().slice(0, 40);
    if (!clean) return;
    if (!allCategories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      onUpdateData((prev) => ({
        ...prev,
        custom_categories: [...(prev.custom_categories || []), clean],
      }));
    }
    if (productModal.open) {
      setProductModal((s) => ({ ...s, category: clean }));
    } else {
      setCategory(clean);
    }
    setNewCategoryName('');
    setShowNewCategoryInput(false);
  };

  const handleAddCustomCadence = () => {
    const clean = newCadenceName.trim().slice(0, 40);
    if (!clean) return;
    if (!allCadences.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      onUpdateData((prev) => ({
        ...prev,
        custom_cadences: [...(prev.custom_cadences || []), clean],
      }));
    }
    if (productModal.open) {
      setProductModal((s) => ({ ...s, cadence: clean }));
    }
    setNewCadenceName('');
    setShowNewCadenceInput(false);
  };

  const openPurchaseModal = (prod?: string, brand?: string, imageUrl?: string) => {
    const targetName = prod || activeProduct?.name || '';
    const targetBrand = brand || activeProduct?.brand || '';
    const resolvedThumb =
      imageUrl ??
      resolveProductThumbnailUrl({
        product: targetName,
        brand: targetBrand,
        imageUrl: activeProduct?.name === targetName ? activeProduct?.image_url : undefined,
        products: data.products,
        purchases: data.purchases,
        vendorListings,
        marketPrices,
      });
    setPurchaseModal({
      open: true,
      product: targetName,
      brand: targetBrand,
      image_url: resolvedThumb || '',
      bought: selectedIso,
      qty: '1',
      unit: 'unit(s)',
      unitPrice: '',
      store: '',
      note: '',
      shareChoice: 'private',
      error: '',
      saving: false,
    });
  };

  const openSubscriptionModal = () => {
    setSubModal({
      open: true,
      name: '',
      frequency: 'Monthly',
      price: '',
      paid_date: selectedIso,
      next_due: nextDueDate(selectedIso, 'Monthly'),
      provider: '',
      note: '',
      shareChoice: 'private',
      error: '',
      saving: false,
    });
  };

  const openDepleteModal = () => {
    setDepleteModal({
      open: true,
      purchaseId: openPurchasesForDeplete[0]?.id || '',
      date: selectedIso,
      error: '',
    });
  };

  const handleSavePurchaseModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = purchaseModal.product.trim();
    const brand = purchaseModal.brand.trim();
    const qty = Number(purchaseModal.qty);
    const unitPrice = Number(purchaseModal.unitPrice || 0);
    const store = purchaseModal.store.trim();
    if (!product) {
      setPurchaseModal((s) => ({ ...s, error: 'Select or enter a product' }));
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setPurchaseModal((s) => ({ ...s, error: 'Quantity must be above 0' }));
      return;
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      setPurchaseModal((s) => ({ ...s, error: 'Enter a valid unit price' }));
      return;
    }
    if (purchaseModal.shareChoice !== 'private' && !store) {
      setPurchaseModal((s) => ({
        ...s,
        error: 'Enter a store name to share price with the community',
      }));
      return;
    }
    setPurchaseModal((s) => ({ ...s, saving: true, error: '' }));
    const resolvedThumb = resolveProductThumbnailUrl({
      product,
      brand,
      unit: purchaseModal.unit,
      imageUrl: purchaseModal.image_url,
      products: data.products,
      purchases: data.purchases,
      vendorListings,
      marketPrices,
    });
    const record: Purchase = {
      id: Math.random().toString(36).slice(2, 12),
      product,
      ...(brand ? { brand } : {}),
      ...(resolvedThumb ? { image_url: resolvedThumb } : {}),
      bought: purchaseModal.bought || selectedIso,
      qty,
      unit: purchaseModal.unit,
      unit_price: unitPrice,
      store,
      depleted: '',
      note: purchaseModal.note.trim(),
      by: username,
    };
    onUpdateData((prev) => ({
      ...prev,
      purchases: [record, ...prev.purchases],
      products: resolvedThumb
        ? prev.products.map((pr) =>
            pr.name.toLowerCase() === product.toLowerCase() && !pr.image_url
              ? { ...pr, image_url: resolvedThumb }
              : pr
          )
        : prev.products,
    }));
    if (purchaseModal.shareChoice !== 'private' && store) {
      await onShareMarketPrice({
        product,
        brand,
        qty,
        unit: purchaseModal.unit,
        store,
        price: unitPrice,
        anonymous: purchaseModal.shareChoice === 'anonymous',
        date: record.bought,
        entry_type: 'purchase',
        ...(resolvedThumb ? { image_url: resolvedThumb } : {}),
      }).catch(() => undefined);
    }
    setPurchaseModal((s) => ({ ...s, open: false, saving: false }));
  };

  const handleSaveSubModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = subModal.name.trim();
    const price = Number(subModal.price || 0);
    if (!name) {
      setSubModal((s) => ({ ...s, error: 'Enter a subscription name (e.g. Zuku Fiber, Netflix)' }));
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setSubModal((s) => ({ ...s, error: 'Enter a valid subscription price' }));
      return;
    }
    setSubModal((s) => ({ ...s, saving: true, error: '' }));
    const rec: SubscriptionRecord = {
      id: Math.random().toString(36).slice(2, 12),
      name,
      frequency: subModal.frequency || 'Monthly',
      price,
      paid_date: subModal.paid_date || selectedIso,
      next_due: subModal.next_due || nextDueDate(subModal.paid_date || selectedIso, subModal.frequency),
      provider: subModal.provider.trim() || undefined,
      note: subModal.note.trim() || undefined,
      by: username,
    };
    onUpdateData((prev) => ({
      ...prev,
      subscriptions: [rec, ...(prev.subscriptions || [])],
    }));

    if (subModal.shareChoice !== 'private') {
      await onShareMarketPrice({
        product: `${name} (${subModal.frequency} plan)`,
        brand: subModal.provider.trim() || undefined,
        qty: 1,
        unit: 'unit(s)',
        store: subModal.provider.trim() || 'Subscription Provider',
        price,
        anonymous: subModal.shareChoice === 'anonymous',
        date: rec.paid_date,
        entry_type: 'subscription',
      }).catch(() => undefined);
    }
    setSubModal((s) => ({ ...s, open: false, saving: false }));
  };

  const handleSaveDepleteModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!depleteModal.purchaseId) {
      setDepleteModal((s) => ({ ...s, error: 'Select a purchase to mark depleted' }));
      return;
    }
    onUpdateData((prev) => ({
      ...prev,
      purchases: prev.purchases.map((p) =>
        p.id === depleteModal.purchaseId ? { ...p, depleted: depleteModal.date || selectedIso } : p
      ),
    }));
    setDepleteModal((s) => ({ ...s, open: false }));
  };

  const saveProductModal = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = productModal.name.trim();
    const cleanBrand = productModal.brand.trim();
    if (!cleanName) {
      setProductModal((s) => ({ ...s, error: 'Enter a product name' }));
      return;
    }
    const conflict = data.products.find(
      (p) =>
        p.name.toLowerCase() === cleanName.toLowerCase() &&
        p.name.toLowerCase() !== (productModal.editingName || '').toLowerCase()
    );
    if (conflict) {
      setProductModal((s) => ({ ...s, error: 'A product with that name already exists' }));
      return;
    }

    const explicitThumb = productModal.image_url.trim();
    const resolvedThumb =
      explicitThumb ||
      (!productModal.editingName
        ? resolveProductThumbnailUrl({
            product: cleanName,
            brand: cleanBrand,
            products: data.products,
            purchases: data.purchases,
            vendorListings,
            marketPrices,
          }) || ''
        : '');
    const updatedProd: Product = {
      name: cleanName,
      category: productModal.category,
      cadence: productModal.cadence,
      ...(cleanBrand ? { brand: cleanBrand } : {}),
      ...(resolvedThumb ? { image_url: resolvedThumb } : {}),
    };

    onUpdateData((prev) => {
      const products = productModal.editingName
        ? prev.products.map((p) => (p.name === productModal.editingName ? updatedProd : p))
        : [updatedProd, ...prev.products];
      const matchKey = (productModal.editingName || cleanName).toLowerCase();
      return {
        ...prev,
        products,
        purchases: resolvedThumb
          ? prev.purchases.map((pur) =>
              pur.product.toLowerCase() === matchKey && !pur.image_url
                ? { ...pur, image_url: resolvedThumb }
                : pur
            )
          : prev.purchases,
        shopping_items: resolvedThumb
          ? prev.shopping_items.map((it) =>
              it.product.toLowerCase() === matchKey && !it.image_url
                ? { ...it, image_url: resolvedThumb }
                : it
            )
          : prev.shopping_items,
      };
    });
    setSelectedProduct(cleanName);
    setProductModal((s) => ({ ...s, open: false }));
  };

  const selectedDayInfo = dayEvents.get(selectedDay) || {
    purchases: [],
    depletions: [],
    trips: [],
    subscriptions: [],
    localEvents: [],
  };

  const showProductsSection = panelTab === 'calendar' || panelTab === 'products';
  const showCalendarSection = panelTab === 'calendar';
  const showHabitsSection = panelTab === 'calendar' || panelTab === 'habits';

  return (
    <div className="space-y-4">
      {/* Compact household ledger controls */}
      <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3 sm:p-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748B]">Pantry &amp; Household Ledger</p>
              <h2 className="mt-1 text-base sm:text-lg font-semibold text-[#111827] tracking-tight">{MONTH_NAMES[viewMonth]} {viewYear} Household Overview</h2>
              <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
                {data.products.length} tracked items · {data.purchases.length} purchases logged ·{' '}
                {(data.subscriptions || []).length} recurring bills · {dailyHabitsDone}/{dailyHabitsTotal} habits today
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'calendar' as const, label: 'Calendar', icon: <CalendarDays className="w-3.5 h-3.5" /> },
                  { id: 'products' as const, label: 'Product', icon: <Package className="w-3.5 h-3.5" /> },
                  { id: 'habits' as const, label: 'Habits', icon: <Check className="w-3.5 h-3.5" /> },
                  { id: 'events' as const, label: 'Events', icon: <CalendarDays className="w-3.5 h-3.5 text-amber-600" /> },
                ] as const
              ).map((btn) => (
                <button key={btn.id} type="button" onClick={() => handleSelectPanelTab(btn.id)} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border text-xs font-semibold min-h-[36px] transition-colors ${
                  panelTab === btn.id ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white shadow-sm' : 'bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
                }`}>
                  {btn.icon}{btn.label}
                  {btn.id === 'events' && events.length > 0 && <span className="ml-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">{events.length}</span>}
                </button>
              ))}
            </div>
          </div>
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E2E8F0]">
              <button type="button" onClick={() => openPurchaseModal()} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] shadow-sm min-h-[38px]"><Plus className="w-3.5 h-3.5" />Record Purchase</button>
              <button type="button" onClick={openSubscriptionModal} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white text-[#1F5FCF] text-xs font-semibold hover:bg-[#F8FAFC] min-h-[38px]"><CreditCard className="w-3.5 h-3.5" />Record Subscription</button>
              <button type="button" onClick={openDepleteModal} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-red-200 bg-white text-[#D92B2B] text-xs font-semibold hover:bg-red-50 min-h-[38px]">Mark Depleted</button>
              <button type="button" onClick={() => setProductModal({ open: true, editingName: null, name: '', brand: '', category: allCategories.find((c) => c !== 'All') || 'Pantry & Kitchen', cadence: allCadences[0] || 'Monthly', image_url: '', error: '' })} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-white text-[#334155] text-xs font-semibold hover:bg-[#F8FAFC] min-h-[38px]"><Plus className="w-3.5 h-3.5" />New Product</button>
            </div>
          )}
        </div>
      </div>

      {panelTab === 'events' ? (
        <EventsSection
          events={events}
          token={token}
          userUid={userUid}
          username={username}
          userAdmin={userAdmin}
          isAuthenticated={Boolean(username)}
          accent="blue"
          onEventsUpdated={(next) => onEventsUpdated?.(next)}
        />
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start lg:items-stretch">
        {/* Product Catalog (isolated on mobile when Product tab is active; always beside Calendar on desktop) */}
        {showProductsSection && (
          <section
            className={`${
              panelTab === 'products'
                ? 'flex lg:col-span-12'
                : 'hidden lg:flex lg:col-span-5'
            } bento-glass p-4 sm:p-5 flex-col`}
          >
            {/* Compact product catalogue controls */}
            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#64748B]">Pantry Aisles &amp; Stock</p>
                  <h2 className="text-sm sm:text-base font-semibold text-[#111827] tracking-tight mt-0.5">Product Catalog</h2>
                  <p className="text-xs text-[#64748B] mt-0.5 tabular-nums">{filteredProducts.length} of {data.products.length} items · Active date: {formatDisplayDate(selectedIso)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-[6px] bg-white border border-[#E2E8F0] px-3 py-1.5 text-[11px] font-semibold text-[#475569]">
                    <span>Date:</span>
                    <input type="date" aria-label="Product action date" value={selectedIso} onChange={(e) => setDateFromIso(e.target.value)} className="bg-transparent text-xs font-mono text-[#111827] focus:outline-none" />
                  </label>
                  {!readOnly && <button type="button" onClick={() => setProductModal({ open: true, editingName: null, name: '', brand: '', category: allCategories.find((c) => c !== 'All') || 'Pantry & Kitchen', cadence: allCadences[0] || 'Monthly', image_url: '', error: '' })} className="inline-flex items-center gap-1 px-3.5 py-2 rounded-[6px] bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] whitespace-nowrap shrink-0 min-h-[36px]"><Plus className="w-3.5 h-3.5" />New Product</button>}
                </div>
              </div>
            </div>

            <div className="mt-4 maze-bento-grid-sm">
              {SHOWCASE_CATEGORY_TILES.map((tile) => {
                const isTileActive =
                  category === tile.categoryFilter &&
                  search.trim().toLowerCase() === tile.searchQuery.toLowerCase();
                return (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={() => {
                      if (isTileActive) {
                        setCategory('All');
                        setSearch('');
                      } else {
                        setCategory(tile.categoryFilter);
                        setSearch(tile.searchQuery);
                      }
                    }}
                    className={`group text-left rounded-xl border p-2 transition-all flex items-center gap-2 ${
                      isTileActive
                        ? 'ring-2 ring-[#1F5FCF] border-[#1F5FCF] bg-blue-50/70 shadow-xs'
                        : tile.cardBg
                    }`}
                  >
                    <ProductThumbnail
                      title={tile.sampleProduct}
                      department={tile.categoryFilter}
                      imageUrl={resolveProductThumbnailUrl({
                        product: tile.sampleProduct,
                        products: data.products,
                        purchases: data.purchases,
                        vendorListings,
                        marketPrices,
                      })}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-slate-900 truncate leading-tight">
                        {tile.title}
                      </p>
                      <p className="text-[10px] text-slate-600 truncate mt-0.5">{tile.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products or brand..."
                className="w-full min-h-[42px] rounded-full border border-slate-200/90 bg-white/85 backdrop-blur-md pl-10 pr-8 py-1.5 text-sm shadow-xs focus:border-[#1F5FCF] focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/20"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5 pb-1">
              {allCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-all border ${
                    category === cat
                      ? 'bg-[#0F172A] border-[#0F172A] text-white shadow-xs'
                      : 'bg-white/80 backdrop-blur-sm border-slate-200/80 text-slate-700 hover:bg-white hover:border-slate-300'
                  }`}
                >
                  {cat}
                </button>
              ))}
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setShowNewCategoryInput((v) => !v)}
                  className="px-3.5 py-1.5 rounded-full border border-dashed border-blue-300 bg-blue-50/70 text-xs font-semibold text-[#1F5FCF] hover:bg-blue-100/70"
                >
                  + New Category
                </button>
              )}
            </div>

            {showNewCategoryInput && !readOnly && (
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="Custom category name (e.g. Baby Care)"
                  className="flex-1 min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddCustomCategory}
                  className="px-3 py-1.5 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold"
                >
                  Save
                </button>
              </div>
            )}

            {activeProduct && activeStats && (() => {
              const activeThumb = resolveProductThumbnailUrl({
                product: activeProduct.name,
                brand: activeProduct.brand,
                imageUrl: activeProduct.image_url,
                products: data.products,
                purchases: data.purchases,
                vendorListings,
                marketPrices,
              });
              return (
              <div className="mt-3 p-3.5 rounded-xl bg-gradient-to-br from-[#F5F8FE] to-white border border-blue-200/80 shadow-xs">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0">
                    <ProductThumbnail
                      title={activeProduct.name}
                      department={activeProduct.category}
                      imageUrl={activeThumb}
                      size="card"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{activeProduct.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        {activeProduct.brand ? `${activeProduct.brand} · ` : ''}
                        {activeProduct.category} · {activeProduct.cadence}
                      </p>
                    </div>
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        setProductModal({
                          open: true,
                          editingName: activeProduct.name,
                          name: activeProduct.name,
                          brand: activeProduct.brand || '',
                          category: activeProduct.category,
                          cadence: activeProduct.cadence,
                          image_url: activeProduct.image_url || '',
                          error: '',
                        })
                      }
                      className="p-1.5 text-slate-500 hover:text-[#1F5FCF] rounded-lg"
                      title="Edit product details"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                  <span>Logged: {activeStats.count}×</span>
                  <span>
                    Last price: {activeStats.lastPrice ? formatMoney(activeStats.lastPrice) : '—'}
                  </span>
                  <span>
                    Avg life:{' '}
                    {activeStats.avgLife !== null ? `${Math.round(activeStats.avgLife)}d` : '—'}
                  </span>
                </div>
                {!readOnly && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        openPurchaseModal(activeProduct.name, activeProduct.brand, activeThumb)
                      }
                      className="px-3 py-1.5 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0]"
                    >
                      Record Purchase ({formatDisplayDate(selectedIso)})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onQuickAddShopping(activeProduct.name, activeProduct.brand, activeThumb)
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      Add to Shop
                    </button>
                  </div>
                )}
              </div>
              );
            })()}

            <div className="mt-3 border-t border-slate-100 divide-y divide-slate-100 flex-1 min-h-[260px] max-h-[540px] overflow-y-auto pr-1">
              {filteredProducts.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No matching products found.
                </p>
              ) : (
                filteredProducts.map((p) => {
                  const isSelected = p.name === selectedProduct;
                  const rowThumb = resolveProductThumbnailUrl({
                    product: p.name,
                    brand: p.brand,
                    imageUrl: p.image_url,
                    products: data.products,
                    purchases: data.purchases,
                    vendorListings,
                    marketPrices,
                  });
                  return (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => setSelectedProduct(isSelected ? null : p.name)}
                      className={`w-full text-left py-2.5 px-2.5 flex items-center gap-3 transition-colors rounded-xl ${
                        isSelected ? 'bg-blue-50/80 ring-1 ring-blue-200' : 'hover:bg-slate-50'
                      }`}
                    >
                      <ProductThumbnail
                        title={p.name}
                        department={p.category}
                        imageUrl={rowThumb}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {p.name}
                          {p.brand ? (
                            <span className="text-slate-500 font-normal"> · {p.brand}</span>
                          ) : null}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {p.category} · {p.cadence}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* Calendar Card (Glassmorphic Ocean-Teal + Warm Golden Aura) */}
        {showCalendarSection && (
          <section
            ref={calendarSectionRef}
            aria-label="Purchase, Subscription and Restock Calendar"
            className="maze-calendar-paper lg:col-span-7 relative overflow-hidden p-3 sm:p-5 flex flex-col"
          >
            {/* Main Frosted Glass Calendar Frame */}
            <div className="maze-calendar-frame relative z-10 px-3 py-4 sm:px-6 sm:py-5">
              {/* Top Colored-Dot Legend (Bought · Depleted · Trip / Plan + Sub · Event) */}
              <div
                aria-label="Calendar dot color legend"
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pb-3 mb-3.5 border-b border-white/15"
              >
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
                  {CALENDAR_DOT_LEGEND.map((item) => (
                    <span
                      key={item.kind}
                      className={`inline-flex items-center gap-1.5 ${
                        item.primary
                          ? 'text-[11px] font-semibold text-white/95'
                          : 'text-[11px] font-medium text-white/80'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full shrink-0 ${item.dotClass}`}
                      />
                      <span>{item.label}</span>
                    </span>
                  ))}
                </div>
              </div>

              {/* Meta Year Row & Month Step Controls */}
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-[0.1em] text-white/75 tabular-nums whitespace-nowrap shrink-0">
                  <label className="relative inline-flex items-center gap-0.5 cursor-pointer hover:text-white rounded px-1 py-0.5 hover:bg-white/10 transition-colors">
                    <span>{viewYear}</span>
                    <ChevronDown className="w-3 h-3 opacity-75" />
                    <select
                      aria-label="Select year"
                      value={viewYear}
                      onChange={(e) => {
                        const y = Number.parseInt(e.target.value, 10);
                        setViewYear(y);
                        const maxD = new Date(y, viewMonth + 1, 0).getDate();
                        setSelectedDay((d) => Math.min(d, maxD));
                      }}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer [color-scheme:dark]"
                    >
                      {yearOptions.map((y) => (
                        <option key={y} value={y} className="bg-[#0D2B36] text-white">
                          {y}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="whitespace-nowrap">/ YOUR MONTH</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    aria-label="Previous month"
                    className="w-9 h-9 min-h-[38px] min-w-[38px] rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      setViewYear(now.getFullYear());
                      setViewMonth(now.getMonth());
                      setSelectedDay(now.getDate());
                    }}
                    className="px-2.5 py-1 rounded-full border border-white/22 bg-white/10 text-[11px] font-semibold text-[#E6CB88] hover:bg-white/20 hover:text-white min-h-[32px] transition-colors"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    aria-label="Next month"
                    className="w-9 h-9 min-h-[38px] min-w-[38px] rounded-full text-white/85 hover:text-white hover:bg-white/15 flex items-center justify-center transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-end">
                <div className="inline-flex rounded-lg border border-[#E5E5E7] bg-[#F0F0F2] p-1" role="group" aria-label="Calendar view">
                  <button type="button" aria-pressed={calendarViewMode === 'month'} onClick={() => setCalendarViewMode('month')} className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${calendarViewMode === 'month' ? 'bg-[#141414] text-white' : 'text-[#7A7A7E] hover:text-[#141414]'}`}>Month</button>
                  <button type="button" aria-pressed={calendarViewMode === 'year'} onClick={() => setCalendarViewMode('year')} className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${calendarViewMode === 'year' ? 'bg-[#141414] text-white' : 'text-[#7A7A7E] hover:text-[#141414]'}`}>Year</button>
                </div>
              </div>

              {/* Editorial Month Title (interactive dropdown trigger) + Tabular Month Number */}
              <div className="mt-1.5 flex items-baseline justify-between gap-3">
                <label className="relative inline-flex items-center gap-2 cursor-pointer group">
                  <h2 className="text-3xl sm:text-[34px] font-light tracking-tight text-white leading-tight group-hover:text-[#E6CB88] transition-colors">
                    {MONTH_NAMES[viewMonth]}
                  </h2>
                  <ChevronDown className="w-4 h-4 text-white/60 group-hover:text-[#E6CB88] transition-colors mt-1" />
                  <select
                    aria-label="Select month"
                    value={viewMonth}
                    onChange={(e) => {
                      const m = Number.parseInt(e.target.value, 10);
                      setViewMonth(m);
                      const maxD = new Date(viewYear, m + 1, 0).getDate();
                      setSelectedDay((d) => Math.min(d, maxD));
                    }}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer [color-scheme:dark]"
                  >
                    {MONTH_NAMES.map((name, idx) => (
                      <option key={name} value={idx} className="bg-[#0D2B36] text-white">
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="text-2xl sm:text-[30px] font-light text-white/75 tabular-nums leading-none">
                  {String(viewMonth + 1).padStart(2, '0')}
                </span>
              </div>

              {/* Warm Golden Weekday Capsule Bar */}
              <div className="maze-calendar-weekdays mt-4 mb-3 rounded-lg bg-[#F0F0F2] text-[#141414] py-2.5 px-1 grid grid-cols-7 text-center text-xs font-semibold tracking-wider">
                {WEEKDAYS_SINGLE.map((w, idx) => (
                  <div key={`${w.full}-${idx}`} aria-label={w.full}>
                    {w.short}
                  </div>
                ))}
              </div>

              {calendarViewMode === 'year' ? (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {MONTH_NAMES.map((name, monthIndex) => {
                    const summary = buildMonthCalendarSummary(data, events, viewYear, monthIndex);
                    return (
                      <button key={name} type="button" onClick={() => { setViewMonth(monthIndex); setSelectedDay(1); setCalendarViewMode('month'); }} className="min-h-[84px] rounded-lg border border-[#E5E5E7] bg-[#F0F0F2] px-3 py-3 text-left transition-colors hover:bg-[#E8E8EA]">
                        <span className="block text-sm font-bold text-[#141414]">{name.slice(0, 3)}</span>
                        <span className="mt-2 block text-[11px] text-[#7A7A7E] tabular-nums">{summary.monthMomentsCount} activities</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {Array.from({ length: firstWeekdayMon0 }).map((_, idx) => {
                  const previousMonthDays = new Date(viewYear, viewMonth, 0).getDate();
                  const day = previousMonthDays - firstWeekdayMon0 + idx + 1;
                  return (
                    <button
                      key={`previous-${idx}`}
                      type="button"
                      onClick={() => { shiftMonth(-1); setSelectedDay(day); }}
                      aria-label={`Select ${day} from previous month`}
                      className="min-h-[46px] sm:min-h-[52px] flex items-center justify-center text-sm font-semibold text-[#C4C4C7] hover:bg-[#F0F0F2]"
                    >
                      {day}
                    </button>
                  );
                })}
                {Array.from({ length: daysInMonth }, (_, idx) => idx + 1).map((day) => {
                  const ev = dayEvents.get(day);
                  const hasCommunityEvent = Boolean(ev?.localEvents.length);
                  const hasAnyDot = Boolean(
                    ev?.purchases.length ||
                      ev?.subscriptions.length ||
                      ev?.depletions.length ||
                      ev?.trips.length ||
                      hasCommunityEvent
                  );
                  const isSelected = day === selectedDay;
                  const isToday =
                    viewYear === today.getFullYear() &&
                    viewMonth === today.getMonth() &&
                    day === today.getDate();

                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setSelectedDay(day)}
                      aria-pressed={isSelected}
                      aria-current={isToday ? 'date' : undefined}
                      className={`min-h-[46px] sm:min-h-[52px] rounded-[14px] flex flex-col items-center justify-center gap-1 py-1 px-0.5 transition-all ${
                        isSelected
                          ? 'bg-[#141414] text-white font-bold'
                          : isToday
                            ? 'bg-[#F0F0F2] text-[#141414] font-semibold ring-1 ring-[#D4D4D8]'
                            : 'text-[#141414] hover:bg-[#F0F0F2] font-normal'
                      }`}
                    >
                      <span className="text-sm sm:text-[15px] tabular-nums leading-none">
                        {day}
                      </span>
                      <div
                        className={`flex items-center justify-center gap-1 min-h-[10px] ${
                          isSelected && hasAnyDot
                            ? 'bg-[#303030] px-1.5 py-0.5 rounded-full'
                            : ''
                        }`}
                      >
                        {ev?.purchases.length ? (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]"
                            title={`Bought (${ev.purchases.length})`}
                          />
                        ) : null}
                        {ev?.depletions.length ? (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-[#F87171]"
                            title={`Depleted (${ev.depletions.length})`}
                          />
                        ) : null}
                        {ev?.trips.length ? (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-[#FBBF24]"
                            title={`Trip / Plan (${ev.trips.length})`}
                          />
                        ) : null}
                        {ev?.subscriptions.length ? (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-[#34D399]"
                            title={`Subscription (${ev.subscriptions.length})`}
                          />
                        ) : null}
                        {hasCommunityEvent ? (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-[#E879F9]"
                            title={`Event (${ev?.localEvents.length})`}
                          />
                        ) : null}
                      </div>
                    </button>
                  );
                })}
                {Array.from({ length: (7 - ((firstWeekdayMon0 + daysInMonth) % 7)) % 7 }).map((_, idx) => (
                  <button
                    key={`next-${idx}`}
                    type="button"
                    onClick={() => { shiftMonth(1); setSelectedDay(idx + 1); }}
                    aria-label={`Select ${idx + 1} from next month`}
                    className="min-h-[46px] sm:min-h-[52px] flex items-center justify-center text-sm font-semibold text-[#C4C4C7] hover:bg-[#F0F0F2]"
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>


              )}
              {/* Card Bottom Footer Summary + View Agenda Trigger */}
              <div className="mt-4 pt-3 border-t border-white/12 flex items-center justify-between gap-2 text-xs">
                <span className="text-white/75 tabular-nums">
                  {monthMomentsCount} {monthMomentsCount === 1 ? 'moment' : 'moments'} in{' '}
                  {MONTH_NAMES[viewMonth].slice(0, 3)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    agendaSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                  }
                  className="inline-flex items-center gap-1 font-medium text-[#E6CB88] hover:text-white transition-colors min-h-[34px] px-1"
                >
                  <span>View agenda</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Frosted Agenda Strips Directly Below Calendar Card */}
            <div ref={agendaSectionRef} className="relative z-10 mt-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-white/85">
                  Agenda · {formatDisplayDate(selectedIso)}
                </h3>
                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openPurchaseModal()}
                      className="text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg px-2.5 py-1 min-h-[34px] transition-colors"
                    >
                      + Purchase
                    </button>
                    <button type="button" onClick={openSubscriptionModal} className="text-xs font-semibold text-[#047857] bg-[#D1FAE5] hover:bg-[#A7F3D0] rounded-lg px-2.5 py-1 min-h-[34px] transition-colors">+ Subscription</button>
                    <button type="button" onClick={openDepleteModal} className="text-xs font-semibold text-[#BE123C] bg-[#FFE4E6] hover:bg-[#FECDD3] rounded-lg px-2.5 py-1 min-h-[34px] transition-colors">+ Depleted</button>
                    <button type="button" onClick={() => onOpenPlanner?.()} className="text-xs font-semibold text-[#92400E] bg-[#FEF3C7] hover:bg-[#FDE68A] rounded-lg px-2.5 py-1 min-h-[34px] transition-colors">+ Trip</button>
                    <button type="button" onClick={() => handleSelectPanelTab('events')} className="text-xs font-semibold text-[#BE123C] bg-[#FCE7F3] hover:bg-[#FBCFE8] rounded-lg px-2.5 py-1 min-h-[34px] transition-colors">+ Event</button>
                    <button
                      type="button"
                      onClick={openSubscriptionModal}
                      className="text-xs font-semibold text-[#6EE7B7] hover:text-white hover:bg-white/10 rounded-lg px-2 py-1 min-h-[34px] transition-colors"
                    >
                      + Sub
                    </button>
                    <button
                      type="button"
                      onClick={openDepleteModal}
                      className="text-xs font-semibold text-[#FCA5A5] hover:text-white hover:bg-white/10 rounded-lg px-2 py-1 min-h-[34px] transition-colors"
                    >
                      + Depleted
                    </button>
                  </div>
                )}
              </div>

              {selectedDayInfo.purchases.length === 0 &&
              selectedDayInfo.subscriptions.length === 0 &&
              selectedDayInfo.depletions.length === 0 &&
              selectedDayInfo.trips.length === 0 &&
              selectedDayInfo.localEvents.length === 0 ? (
                <div className="space-y-2">
                  <div className="rounded-2xl border border-white/18 bg-white/10 backdrop-blur-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-white/80">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-base font-light text-white/75 tabular-nums w-6 shrink-0">
                        {String(selectedDay).padStart(2, '0')}
                      </span>
                      <span className="truncate">
                        No bought, depleted, or trip/plan entries on {formatDisplayDate(selectedIso)}.
                      </span>
                    </div>
                  </div>
                  {monthPreviewMoments.slice(0, 3).map((m) => {
                    const dotColor =
                      m.kind === 'bought'
                        ? 'bg-[#38BDF8]'
                        : m.kind === 'depleted'
                          ? 'bg-[#F87171]'
                          : m.kind === 'trip'
                            ? 'bg-[#FBBF24]'
                            : m.kind === 'subscription'
                              ? 'bg-[#34D399]'
                              : 'bg-[#E879F9]';
                    return (
                      <button
                        key={`preview-${m.day}-${m.kind}-${m.title}`}
                        type="button"
                        onClick={() => setSelectedDay(m.day)}
                        className="w-full text-left rounded-2xl border border-white/16 bg-white/8 hover:bg-white/15 backdrop-blur-xl px-4 py-3 flex items-center justify-between gap-3 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="text-lg font-light text-white/90 tabular-nums w-6 shrink-0">
                            {String(m.day).padStart(2, '0')}
                          </span>
                          <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                          <span className="text-xs sm:text-sm font-medium text-white truncate">
                            {m.title}
                          </span>
                        </div>
                        <span className="text-xs font-medium text-[#E6CB88] tabular-nums shrink-0">
                          {m.meta}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2 text-xs">
                  {selectedDayInfo.purchases.map((p) => {
                    const matchedCat = data.products.find((pr) => pr.name === p.product)?.category;
                    const dayThumb = resolveProductThumbnailUrl({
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
                        key={`b-${p.id}`}
                        className="rounded-2xl border border-white/18 bg-white/10 backdrop-blur-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-white shadow-[0_6px_20px_rgba(6,20,28,0.2)]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-base font-light text-white/90 tabular-nums w-6 shrink-0">
                            {String(selectedDay).padStart(2, '0')}
                          </span>
                          <span className="w-2 h-2 rounded-full bg-[#38BDF8] shrink-0" title="Bought" />
                          <ProductThumbnail
                            title={p.product}
                            department={matchedCat}
                            imageUrl={dayThumb}
                            size="sm"
                          />
                          <span className="font-medium text-white truncate">
                            Bought: {p.product}
                            {p.brand ? ` (${p.brand})` : ''}
                            {p.store ? ` · ${p.store}` : ''}
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-[#E6CB88] shrink-0">
                          {formatMoney((p.qty || 0) * (p.unit_price || 0))}
                        </span>
                      </div>
                    );
                  })}
                  {selectedDayInfo.depletions.map((p) => {
                    const matchedCat = data.products.find((pr) => pr.name === p.product)?.category;
                    const depleteThumb = resolveProductThumbnailUrl({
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
                        key={`d-${p.id}`}
                        className="rounded-2xl border border-red-300/25 bg-red-500/15 backdrop-blur-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-white"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-base font-light text-white/90 tabular-nums w-6 shrink-0">
                            {String(selectedDay).padStart(2, '0')}
                          </span>
                          <span className="w-2 h-2 rounded-full bg-[#F87171] shrink-0" title="Depleted" />
                          <ProductThumbnail
                            title={p.product}
                            department={matchedCat}
                            imageUrl={depleteThumb}
                            size="sm"
                          />
                          <span className="font-medium text-white truncate">
                            Depleted: {p.product}
                            {p.brand ? ` (${p.brand})` : ''}
                          </span>
                        </div>
                        <span className="shrink-0 font-medium text-[#FCA5A5]">Restock</span>
                      </div>
                    );
                  })}
                  {selectedDayInfo.trips.map((t) => (
                    <div
                      key={`t-${t.id}`}
                      className="rounded-2xl border border-amber-300/25 bg-amber-400/12 backdrop-blur-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-white"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-base font-light text-white/90 tabular-nums w-6 shrink-0">
                          {String(selectedDay).padStart(2, '0')}
                        </span>
                        <span className="w-2 h-2 rounded-full bg-[#FBBF24] shrink-0" title="Trip / Plan" />
                        <span className="font-medium text-white truncate">Trip / Plan: {t.title}</span>
                      </div>
                      <span className="shrink-0 font-medium text-[#E6CB88]">
                        {t.done ? 'Completed' : 'Planned'}
                      </span>
                    </div>
                  ))}
                  {selectedDayInfo.subscriptions.map((s) => (
                    <div
                      key={`s-${s.id}`}
                      className="rounded-2xl border border-emerald-300/25 bg-emerald-500/12 backdrop-blur-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-white"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-base font-light text-white/90 tabular-nums w-6 shrink-0">
                          {String(selectedDay).padStart(2, '0')}
                        </span>
                        <span className="w-2 h-2 rounded-full bg-[#34D399] shrink-0" title="Subscription" />
                        <span className="font-medium text-white truncate">
                          Subscription Paid: {s.name} ({s.frequency})
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-[#6EE7B7] shrink-0">
                        {formatMoney(s.price)}
                      </span>
                    </div>
                  ))}
                  {selectedDayInfo.localEvents.map((ev) => (
                    <div
                      key={`ev-${ev.id}`}
                      className="rounded-2xl border border-fuchsia-300/25 bg-fuchsia-500/12 backdrop-blur-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-white"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-base font-light text-white/90 tabular-nums w-6 shrink-0">
                          {String(selectedDay).padStart(2, '0')}
                        </span>
                        <span className="w-2 h-2 rounded-full bg-[#E879F9] shrink-0" title="Event" />
                        <span className="font-medium text-white truncate">
                          Event: {ev.title}
                          {ev.venue ? ` · ${ev.venue}` : ''}
                        </span>
                      </div>
                      <span className="shrink-0 font-medium text-[#E6CB88]">
                        {ev.event_time || 'Scheduled'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Shopping Habits Tracker — isolated on mobile when Habits tab is active; full width below on desktop */}
        {showHabitsSection && (
          <section
            className={`${
              panelTab === 'calendar' ? 'hidden lg:block' : 'block'
            } lg:col-span-12 bento-glass p-4 sm:p-5`}
          >
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Shopping Habits</h2>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {dailyHabitsDone}/{dailyHabitsTotal} completed on{' '}
                      {formatDisplayDate(selectedIso)}
                    </p>
                  </div>
                  {/* Inline date picker inside Habits for direct mobile/Android date switching */}
                  <label className="text-[11px] font-semibold text-slate-500">
                    Date:
                    <input
                      type="date"
                      aria-label="Habit check-in date"
                      value={selectedIso}
                      onChange={(e) => setDateFromIso(e.target.value)}
                      className="ml-1.5 min-h-[36px] rounded-xl border border-slate-300 px-2 py-1 text-xs font-mono text-slate-800"
                    />
                  </label>
                </div>

                {/* Red -> Orange -> Green progressive progress bar */}
                <div className="mb-3">
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 rounded-full ${habitBarColor}`}
                      style={{ width: `${dailyHabitPct}%` }}
                    />
                  </div>
                  {habitsOnTrack && (
                    <p className="mt-1.5 text-xs font-semibold text-[#16A34A]">
                      Shopping habits on track
                    </p>
                  )}
                </div>

                {/* Habit search input */}
                <div className="relative mb-3">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={habitSearch}
                    onChange={(e) => setHabitSearch(e.target.value)}
                    placeholder="Search habits..."
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-8 py-1 text-xs focus:border-[#16A34A] focus:outline-none"
                  />
                  {habitSearch && (
                    <button
                      type="button"
                      onClick={() => setHabitSearch('')}
                      aria-label="Clear habit search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div
                  className={
                    filteredHabits.length === 0
                      ? ''
                      : 'grid grid-cols-1 md:grid-cols-2 gap-x-6 divide-y divide-slate-100 md:divide-y-0'
                  }
                >
                  {filteredHabits.length === 0 ? (
                    <p className="py-5 text-center text-xs text-slate-500">
                      No matching habits found.
                    </p>
                  ) : (
                    filteredHabits.map((habit) => {
                      const daysTicked = monthHabitMap[habit] || [];
                      const tickedToday = daysTicked.includes(selectedDay);
                      const pct = Math.min(100, Math.round((daysTicked.length / daysInMonth) * 100));

                      return (
                        <div
                          key={habit}
                          className="py-2.5 flex items-center justify-between gap-3 md:border-b md:border-slate-100"
                        >
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleHabitDay(habit)}
                            className="flex items-center gap-3 text-left min-w-0 flex-1 min-h-[40px]"
                          >
                            <span
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                tickedToday
                                  ? 'bg-[#16A34A] border-[#16A34A] text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {tickedToday && <Check className="w-3.5 h-3.5" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-slate-800 truncate">{habit}</p>
                              <div className="mt-1 flex items-center gap-2">
                                <div className="h-1.5 flex-1 max-w-[160px] rounded-full bg-slate-100 overflow-hidden">
                                  <div
                                    className="h-full bg-[#16A34A] rounded-full"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span className="text-xs text-slate-500 tabular-nums">
                                  {daysTicked.length}/{daysInMonth}d
                                </span>
                              </div>
                            </div>
                          </button>
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => handleDeleteHabit(habit)}
                              aria-label={`Remove habit ${habit}`}
                              className="p-2 text-slate-400 hover:text-[#D92B2B] rounded-lg"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {!readOnly && (
                  <form
                    onSubmit={handleAddHabit}
                    className="mt-3 pt-3 border-t border-slate-100 flex gap-2"
                  >
                    <input
                      type="text"
                      value={newHabit}
                      onChange={(e) => setNewHabit(e.target.value)}
                      placeholder="Add a custom household habit..."
                      className="flex-1 min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm focus:border-[#16A34A] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      Add Habit
                    </button>
                  </form>
                )}
              </section>
            )}
      </div>
      )}

      {/* Add / Edit Product Modal (supports Custom Categories & Custom Restock Cadences) */}
      {productModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={saveProductModal}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {productModal.editingName ? 'Edit Product Details' : 'New Product'}
              </h3>
              <button
                type="button"
                onClick={() => setProductModal((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {productModal.error && (
              <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {productModal.error}
              </p>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Product Name</label>
              <input
                type="text"
                value={productModal.name}
                disabled={Boolean(productModal.editingName)}
                onChange={(e) => setProductModal((s) => ({ ...s, name: e.target.value }))}
                placeholder="e.g. White Maize Flour (Unga)"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Brand (Optional)
              </label>
              <input
                type="text"
                value={productModal.brand}
                onChange={(e) => setProductModal((s) => ({ ...s, brand: e.target.value }))}
                placeholder="e.g. Jogoo, Brookside, Fresh Fri"
                maxLength={60}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700">Category</label>
                  <button
                    type="button"
                    onClick={() => setShowNewCategoryInput((v) => !v)}
                    className="text-[11px] font-semibold text-[#1F5FCF] hover:underline"
                  >
                    + Custom
                  </button>
                </div>
                <select
                  value={productModal.category}
                  onChange={(e) => setProductModal((s) => ({ ...s, category: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-2.5 py-2 text-sm bg-white"
                >
                  {allCategories
                    .filter((c) => c !== 'All')
                    .map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                </select>
                {showNewCategoryInput && (
                  <div className="mt-1.5 flex gap-1.5">
                    <input
                      type="text"
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      placeholder="New category"
                      className="flex-1 min-h-[34px] rounded-lg border border-slate-300 px-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomCategory}
                      className="px-2.5 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold"
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Restock Cadence
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowNewCadenceInput((v) => !v)}
                    className="text-[11px] font-semibold text-[#1F5FCF] hover:underline"
                  >
                    + Custom
                  </button>
                </div>
                <select
                  value={productModal.cadence}
                  onChange={(e) => setProductModal((s) => ({ ...s, cadence: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-2.5 py-2 text-sm bg-white"
                >
                  {allCadences.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {showNewCadenceInput && (
                  <div className="mt-1.5 flex gap-1.5">
                    <input
                      type="text"
                      value={newCadenceName}
                      onChange={(e) => setNewCadenceName(e.target.value)}
                      placeholder="e.g. Every 10 days"
                      className="flex-1 min-h-[34px] rounded-lg border border-slate-300 px-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomCadence}
                      className="px-2.5 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold"
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>
            </div>

            <ProductPhotoField
              title={productModal.name || 'Item'}
              department={productModal.category}
              imageUrl={productModal.image_url}
              resolvedFallbackUrl={resolveProductThumbnailUrl({
                product: productModal.name,
                brand: productModal.brand,
                products: data.products,
                purchases: data.purchases,
                vendorListings,
                marketPrices,
              })}
              onChange={(nextUrl) => setProductModal((s) => ({ ...s, image_url: nextUrl }))}
              onError={(msg) => setProductModal((s) => ({ ...s, error: msg }))}
            />

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductModal((s) => ({ ...s, open: false }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0]"
              >
                Save Product
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Purchase Modal (with Share Choice: Private / Username / Anonymous) */}
      {purchaseModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSavePurchaseModal}
            className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Record Purchase</h3>
              <button
                type="button"
                onClick={() => setPurchaseModal((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3.5">
              {purchaseModal.error && (
                <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {purchaseModal.error}
                </p>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Product</label>
                <ProductSearchPicker
                  products={data.products}
                  purchases={data.purchases}
                  vendorListings={vendorListings}
                  marketPrices={marketPrices}
                  value={purchaseModal.product}
                  required
                  onChange={(name, match) =>
                    setPurchaseModal((s) => ({
                      ...s,
                      product: name,
                      brand: match ? match.brand || s.brand : s.brand,
                      image_url: match ? match.image_url || s.image_url : s.image_url,
                    }))
                  }
                />
              </div>
              <ProductPhotoField
                title={purchaseModal.product || 'Purchase Item'}
                department={data.products.find((pr) => pr.name === purchaseModal.product)?.category}
                imageUrl={purchaseModal.image_url}
                resolvedFallbackUrl={resolveProductThumbnailUrl({
                  product: purchaseModal.product,
                  brand: purchaseModal.brand,
                  unit: purchaseModal.unit,
                  products: data.products,
                  purchases: data.purchases,
                  vendorListings,
                  marketPrices,
                })}
                onChange={(nextUrl) => setPurchaseModal((s) => ({ ...s, image_url: nextUrl }))}
                onError={(msg) => setPurchaseModal((s) => ({ ...s, error: msg }))}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Brand</label>
                  <input
                    type="text"
                    value={purchaseModal.brand}
                    onChange={(e) => setPurchaseModal((s) => ({ ...s, brand: e.target.value }))}
                    placeholder="Optional"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Store</label>
                  <input
                    type="text"
                    value={purchaseModal.store}
                    onChange={(e) => setPurchaseModal((s) => ({ ...s, store: e.target.value }))}
                    placeholder="e.g. Naivas, Quickmart"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    value={purchaseModal.qty}
                    onChange={(e) => setPurchaseModal((s) => ({ ...s, qty: e.target.value }))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                  <select
                    value={purchaseModal.unit}
                    onChange={(e) => setPurchaseModal((s) => ({ ...s, unit: e.target.value }))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-2 text-sm bg-white"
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
                    value={purchaseModal.unitPrice}
                    onChange={(e) => setPurchaseModal((s) => ({ ...s, unitPrice: e.target.value }))}
                    placeholder="0"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono tabular-nums"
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
                    value={purchaseModal.bought}
                    onChange={(e) => setPurchaseModal((s) => ({ ...s, bought: e.target.value }))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={purchaseModal.note}
                    onChange={(e) => setPurchaseModal((s) => ({ ...s, note: e.target.value }))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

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
                      onClick={() => setPurchaseModal((s) => ({ ...s, shareChoice: opt.id }))}
                      className={`px-2 py-2 rounded-xl border text-xs font-semibold truncate ${
                        purchaseModal.shareChoice === opt.id
                          ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="p-4 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPurchaseModal((s) => ({ ...s, open: false }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={purchaseModal.saving}
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-60"
              >
                {purchaseModal.saving ? 'Saving...' : 'Save Purchase'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Subscription Modal */}
      {subModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveSubModal}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Record Subscription</h3>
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
                placeholder="e.g. Zuku Fiber, KPLC Token Plan, Showmax"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                placeholder="e.g. Safaricom, Zuku"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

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

      {/* Mark Depleted Modal */}
      {depleteModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveDepleteModal}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#D92B2B]">Mark Item Depleted</h3>
              <button
                type="button"
                onClick={() => setDepleteModal((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {depleteModal.error && (
              <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {depleteModal.error}
              </p>
            )}

            {openPurchasesForDeplete.length === 0 ? (
              <p className="text-xs text-slate-500">
                No active consumable purchases are awaiting depletion.
              </p>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Select Active Purchase
                  </label>
                  <div className="flex items-center gap-2.5">
                    {(() => {
                      const selPurchase = openPurchasesForDeplete.find(
                        (p) => p.id === depleteModal.purchaseId
                      );
                      if (!selPurchase) return null;
                      const selCat = data.products.find((pr) => pr.name === selPurchase.product)?.category;
                      const selThumb = resolveProductThumbnailUrl({
                        product: selPurchase.product,
                        brand: selPurchase.brand,
                        unit: selPurchase.unit,
                        imageUrl: selPurchase.image_url,
                        products: data.products,
                        purchases: data.purchases,
                        vendorListings,
                        marketPrices,
                      });
                      return (
                        <ProductThumbnail
                          title={selPurchase.product}
                          department={selCat}
                          imageUrl={selThumb}
                          size="sm"
                        />
                      );
                    })()}
                    <select
                      value={depleteModal.purchaseId}
                      onChange={(e) => setDepleteModal((s) => ({ ...s, purchaseId: e.target.value }))}
                      className="flex-1 min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                    >
                      {openPurchasesForDeplete.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.product} {p.brand ? `(${p.brand})` : ''} — Bought {p.bought}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Depleted Date
                  </label>
                  <input
                    type="date"
                    value={depleteModal.date}
                    onChange={(e) => setDepleteModal((s) => ({ ...s, date: e.target.value }))}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
              </>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDepleteModal((s) => ({ ...s, open: false }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              {openPurchasesForDeplete.length > 0 && (
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#D92B2B] text-white text-xs font-semibold hover:bg-red-700"
                >
                  Mark Depleted
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
