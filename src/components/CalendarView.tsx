import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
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
  Product,
  Purchase,
  ShoppingTrip,
  SubscriptionRecord,
} from '../shared/types.ts';
import { EventsSection } from './EventsSection.tsx';
import { ProductSearchPicker } from './ProductSearchPicker.tsx';
import { ProductThumbnail, resolveProductThumbnailUrl } from './ProductThumbnail.tsx';
import {
  CONSUMER_GALLERY_BANNERS,
  SHOWCASE_CATEGORY_TILES,
  VISUAL_BANNERS,
} from '../lib/visualAssets.ts';

type CalendarPanelTab = 'calendar' | 'products' | 'habits' | 'events';
type ShareChoice = 'private' | 'username' | 'anonymous';

interface CalendarViewProps {
  data: HouseholdData;
  username: string;
  readOnly?: boolean;
  events?: LocalEvent[];
  token?: string | null;
  userUid?: string;
  userAdmin?: boolean;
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

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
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
  token = null,
  userUid,
  userAdmin = false,
  onEventsUpdated,
  onUpdateData,
  onQuickAddShopping,
  onShareMarketPrice,
}) => {
  const today = new Date();
  const [panelTab, setPanelTab] = useState<CalendarPanelTab>('calendar');
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth()); // 0-based
  const [selectedDay, setSelectedDay] = useState(today.getDate());
  const [category, setCategory] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [habitSearch, setHabitSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<string | null>(null);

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

  const monthKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const selectedIso = `${monthKey}-${String(selectedDay).padStart(2, '0')}`;
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstWeekdayMon0 = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;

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

  const dayEvents = useMemo(() => {
    const map = new Map<
      number,
      {
        purchases: Purchase[];
        depletions: Purchase[];
        trips: ShoppingTrip[];
        subscriptions: SubscriptionRecord[];
      }
    >();
    const ensure = (d: number) => {
      if (!map.has(d))
        map.set(d, { purchases: [], depletions: [], trips: [], subscriptions: [] });
      return map.get(d)!;
    };

    for (const p of data.purchases) {
      if (p.bought?.startsWith(monthKey)) {
        const d = Number.parseInt(p.bought.slice(8, 10), 10);
        if (d >= 1 && d <= daysInMonth) ensure(d).purchases.push(p);
      }
      if (tracksDepletion(data.products, p.product) && p.depleted?.startsWith(monthKey)) {
        const d = Number.parseInt(p.depleted.slice(8, 10), 10);
        if (d >= 1 && d <= daysInMonth) ensure(d).depletions.push(p);
      }
    }
    for (const s of data.subscriptions || []) {
      if (s.paid_date?.startsWith(monthKey)) {
        const d = Number.parseInt(s.paid_date.slice(8, 10), 10);
        if (d >= 1 && d <= daysInMonth) ensure(d).subscriptions.push(s);
      }
    }
    for (const t of data.trips) {
      if (t.date?.startsWith(monthKey)) {
        const d = Number.parseInt(t.date.slice(8, 10), 10);
        if (d >= 1 && d <= daysInMonth) ensure(d).trips.push(t);
      }
    }
    return map;
  }, [data.purchases, data.trips, data.products, data.subscriptions, monthKey, daysInMonth]);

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
      imageUrl: purchaseModal.image_url,
      products: data.products,
      purchases: data.purchases,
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
    onUpdateData((prev) => ({ ...prev, purchases: [record, ...prev.purchases] }));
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

    const existingProd = productModal.editingName
      ? data.products.find((p) => p.name === productModal.editingName)
      : undefined;
    const preservedThumb = productModal.image_url || existingProd?.image_url || '';
    const updatedProd: Product = {
      name: cleanName,
      category: productModal.category,
      cadence: productModal.cadence,
      ...(cleanBrand ? { brand: cleanBrand } : {}),
      ...(preservedThumb ? { image_url: preservedThumb } : {}),
    };

    onUpdateData((prev) => {
      const products = productModal.editingName
        ? prev.products.map((p) => (p.name === productModal.editingName ? updatedProd : p))
        : [updatedProd, ...prev.products];
      return { ...prev, products };
    });
    setSelectedProduct(cleanName);
    setProductModal((s) => ({ ...s, open: false }));
  };

  const selectedDayInfo = dayEvents.get(selectedDay) || {
    purchases: [],
    depletions: [],
    trips: [],
    subscriptions: [],
  };

  const showProductsSection = panelTab === 'calendar' || panelTab === 'products';
  const showCalendarSection = panelTab === 'calendar';
  const showHabitsSection = panelTab === 'calendar' || panelTab === 'habits';

  return (
    <div className="space-y-4">
      {/* Editorial Pantry Showcase Hero & Quick Controls */}
      <div className="relative overflow-hidden rounded-3xl border border-[#194EB0]/25 bg-[#0F172A] shadow-md shadow-[#1F5FCF]/10">
        <img
          src={VISUAL_BANNERS.homePantry}
          alt="Organized East African home pantry with fresh produce and kitchen staples"
          className="absolute inset-0 h-full w-full object-cover object-center opacity-80"
          referrerPolicy="no-referrer"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0F172A]/94 via-[#152B56]/84 to-[#152B56]/35" />

        <div className="relative z-10 p-4 sm:p-5 flex flex-col gap-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-blue-200">
                Home Pantry &amp; Spend Studio
              </p>
              <h2 className="mt-1 text-lg sm:text-xl font-extrabold text-white tracking-tight">
                {MONTH_NAMES[viewMonth]} {viewYear} Household Pulse
              </h2>
              <p className="mt-0.5 text-xs text-blue-100/90 tabular-nums">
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
                  { id: 'events' as const, label: 'Events', icon: <CalendarDays className="w-3.5 h-3.5 text-amber-300" /> },
                ] as const
              ).map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setPanelTab(btn.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold min-h-[38px] transition-colors ${
                    panelTab === btn.id
                      ? 'bg-[#1F5FCF] border-blue-300/60 text-white shadow-sm'
                      : 'bg-white/12 border-white/25 text-white hover:bg-white/20 backdrop-blur-sm'
                  }`}
                >
                  {btn.icon}
                  {btn.label}
                  {btn.id === 'events' && events.length > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-bold">
                      {events.length}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/15">
              <button
                type="button"
                onClick={() => openPurchaseModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] shadow-sm min-h-[38px]"
              >
                <Plus className="w-3.5 h-3.5" />
                Record Purchase
              </button>
              <button
                type="button"
                onClick={openSubscriptionModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-white/30 bg-white/95 text-[#1F5FCF] text-xs font-semibold hover:bg-white min-h-[38px]"
              >
                <CreditCard className="w-3.5 h-3.5" />
                Record Subscription
              </button>
              <button
                type="button"
                onClick={openDepleteModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-200/80 bg-white/95 text-[#D92B2B] text-xs font-semibold hover:bg-red-50 min-h-[38px]"
              >
                Mark Depleted
              </button>
              <button
                type="button"
                onClick={() =>
                  setProductModal({
                    open: true,
                    editingName: null,
                    name: '',
                    brand: '',
                    category: allCategories.find((c) => c !== 'All') || 'Pantry & Kitchen',
                    cadence: allCadences[0] || 'Monthly',
                    image_url: '',
                    error: '',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-white/30 bg-white/15 text-white text-xs font-semibold hover:bg-white/25 backdrop-blur-sm min-h-[38px]"
              >
                <Plus className="w-3.5 h-3.5" />
                New Product
              </button>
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
        {/* Product Catalog */}
        {showProductsSection && (
          <section
            className={`${
              panelTab === 'products' ? 'lg:col-span-12' : 'lg:col-span-5'
            } bento-glass p-4 sm:p-5 flex flex-col`}
          >
            {/* Vibrant Grocery Aisle Showcase Header */}
            <div className="relative overflow-hidden rounded-2xl bg-[#0F172A] text-white p-4 shadow-sm border border-blue-400/20">
              <img
                src={CONSUMER_GALLERY_BANNERS.freshGroceryAisles}
                alt="Fresh grocery aisles and organized household shelves"
                className="absolute inset-0 w-full h-full object-cover object-center opacity-75"
                referrerPolicy="no-referrer"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#0F172A]/95 via-[#152B56]/86 to-[#1E3A8A]/45" />
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sky-300">
                    Pantry Aisles &amp; Stock
                  </p>
                  <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight mt-0.5">
                    Product Catalog
                  </h2>
                  <p className="text-xs text-blue-100/90 mt-0.5 tabular-nums">
                    {filteredProducts.length} of {data.products.length} items · Active date:{' '}
                    {formatDisplayDate(selectedIso)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-full bg-white/15 border border-white/25 backdrop-blur-md px-3 py-1 text-[11px] font-semibold text-white">
                    <span>Date:</span>
                    <input
                      type="date"
                      aria-label="Product action date"
                      value={selectedIso}
                      onChange={(e) => setDateFromIso(e.target.value)}
                      className="bg-transparent text-xs font-mono text-white focus:outline-none [color-scheme:dark]"
                    />
                  </label>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        setProductModal({
                          open: true,
                          editingName: null,
                          name: '',
                          brand: '',
                          category: allCategories.find((c) => c !== 'All') || 'Pantry & Kitchen',
                          cadence: allCadences[0] || 'Monthly',
                          image_url: '',
                          error: '',
                        })
                      }
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] whitespace-nowrap shrink-0 min-h-[36px] shadow-sm border border-blue-300/40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      New Product
                    </button>
                  )}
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

        {/* Calendar Card (Top Right alongside Product Catalog) */}
        {showCalendarSection && (
          <section className="lg:col-span-7 bento-glass p-4 sm:p-5 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Purchase, Subscription &amp; Restock Calendar
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Purchases · Subscriptions · Depletions · Trips
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => shiftMonth(-1)}
                      aria-label="Previous month"
                      className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 min-h-[38px] min-w-[38px] flex items-center justify-center"
                    >
                      <ChevronLeft className="w-4 h-4 text-slate-700" />
                    </button>

                    {/* Quick Month + Year selector beside toggle */}
                    <select
                      aria-label="Select month"
                      value={viewMonth}
                      onChange={(e) => {
                        const m = Number.parseInt(e.target.value, 10);
                        setViewMonth(m);
                        const maxD = new Date(viewYear, m + 1, 0).getDate();
                        setSelectedDay((d) => Math.min(d, maxD));
                      }}
                      className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-900"
                    >
                      {MONTH_NAMES.map((name, idx) => (
                        <option key={name} value={idx}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Select year"
                      value={viewYear}
                      onChange={(e) => {
                        const y = Number.parseInt(e.target.value, 10);
                        setViewYear(y);
                        const maxD = new Date(y, viewMonth + 1, 0).getDate();
                        setSelectedDay((d) => Math.min(d, maxD));
                      }}
                      className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-900 tabular-nums"
                    >
                      {yearOptions.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => shiftMonth(1)}
                      aria-label="Next month"
                      className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 min-h-[38px] min-w-[38px] flex items-center justify-center"
                    >
                      <ChevronRight className="w-4 h-4 text-slate-700" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const now = new Date();
                        setViewYear(now.getFullYear());
                        setViewMonth(now.getMonth());
                        setSelectedDay(now.getDate());
                      }}
                      className="ml-1 px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px]"
                    >
                      Today
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-slate-500 mb-1.5">
                  {WEEKDAYS.map((w) => (
                    <div key={w} className="py-1">
                      {w}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: firstWeekdayMon0 }).map((_, idx) => (
                    <div key={`pad-${idx}`} className="h-12 sm:h-14" />
                  ))}
                  {Array.from({ length: daysInMonth }, (_, idx) => idx + 1).map((day) => {
                    const ev = dayEvents.get(day);
                    const cellIso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                    const hasCommunityEvent = events.some((le) => le.event_date === cellIso);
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
                        className={`h-12 sm:h-14 rounded-xl border flex flex-col items-center justify-between py-1.5 px-1 transition-colors ${
                          isSelected
                            ? 'border-[#1F5FCF] bg-blue-50 text-[#1F5FCF]'
                            : isToday
                              ? 'border-slate-300 bg-slate-50 text-slate-900'
                              : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <span className="text-xs sm:text-sm font-semibold tabular-nums">{day}</span>
                        <div className="flex items-center gap-1 h-2">
                          {ev?.purchases.length ? (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-[#1F5FCF]"
                              title={`${ev.purchases.length} purchase(s)`}
                            />
                          ) : null}
                          {ev?.subscriptions.length ? (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-[#16A34A]"
                              title={`${ev.subscriptions.length} subscription(s)`}
                            />
                          ) : null}
                          {ev?.depletions.length ? (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-[#D92B2B]"
                              title={`${ev.depletions.length} depleted`}
                            />
                          ) : null}
                          {ev?.trips.length ? (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-amber-600"
                              title={`${ev.trips.length} trip(s)`}
                            />
                          ) : null}
                          {hasCommunityEvent ? (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-fuchsia-600"
                              title="Community event scheduled"
                            />
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Day Activity */}
                <div className="mt-5 pt-4 border-t border-slate-100">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h3 className="text-sm font-bold text-slate-900">
                      Activity on {formatDisplayDate(selectedIso)}
                    </h3>
                    {!readOnly && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openPurchaseModal()}
                          className="text-xs font-semibold text-[#1F5FCF] hover:underline"
                        >
                          + Purchase
                        </button>
                        <button
                          type="button"
                          onClick={openSubscriptionModal}
                          className="text-xs font-semibold text-[#16A34A] hover:underline"
                        >
                          + Subscription
                        </button>
                      </div>
                    )}
                  </div>

                  {selectedDayInfo.purchases.length === 0 &&
                  selectedDayInfo.subscriptions.length === 0 &&
                  selectedDayInfo.depletions.length === 0 &&
                  selectedDayInfo.trips.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">
                      No purchases, subscriptions, depletions, or trips on{' '}
                      {formatDisplayDate(selectedIso)}.
                    </p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {selectedDayInfo.purchases.map((p) => {
                        const matchedCat = data.products.find((pr) => pr.name === p.product)?.category;
                        const dayThumb = resolveProductThumbnailUrl({
                          product: p.product,
                          brand: p.brand,
                          imageUrl: p.image_url,
                          products: data.products,
                          purchases: data.purchases,
                        });
                        return (
                          <div
                            key={`b-${p.id}`}
                            className="flex items-center justify-between gap-2 py-1.5 px-3 rounded-xl bg-white/75 border border-white/80"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <ProductThumbnail
                                title={p.product}
                                department={matchedCat}
                                imageUrl={dayThumb}
                                size="sm"
                              />
                              <span className="font-medium text-slate-800 truncate">
                                Bought: {p.product}
                                {p.brand ? ` (${p.brand})` : ''}
                                {p.store ? ` · ${p.store}` : ''}
                              </span>
                            </div>
                            <span className="font-mono tabular-nums text-slate-900 shrink-0">
                              {formatMoney((p.qty || 0) * (p.unit_price || 0))}
                            </span>
                          </div>
                        );
                      })}
                      {selectedDayInfo.subscriptions.map((s) => (
                        <div
                          key={`s-${s.id}`}
                          className="flex items-center justify-between gap-2 py-1.5 px-3 rounded-xl bg-emerald-50/90 text-emerald-900"
                        >
                          <span className="font-medium truncate">
                            Subscription Paid: {s.name} ({s.frequency})
                          </span>
                          <span className="font-mono tabular-nums shrink-0">
                            {formatMoney(s.price)}
                          </span>
                        </div>
                      ))}
                      {selectedDayInfo.depletions.map((p) => {
                        const matchedCat = data.products.find((pr) => pr.name === p.product)?.category;
                        const depleteThumb = resolveProductThumbnailUrl({
                          product: p.product,
                          brand: p.brand,
                          imageUrl: p.image_url,
                          products: data.products,
                          purchases: data.purchases,
                        });
                        return (
                          <div
                            key={`d-${p.id}`}
                            className="flex items-center justify-between gap-2 py-1.5 px-3 rounded-xl bg-red-50/75 text-[#D92B2B]"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <ProductThumbnail
                                title={p.product}
                                department={matchedCat}
                                imageUrl={depleteThumb}
                                size="sm"
                              />
                              <span className="font-medium truncate">
                                Depleted: {p.product}
                                {p.brand ? ` (${p.brand})` : ''}
                              </span>
                            </div>
                            <span className="shrink-0 font-medium">Restock</span>
                          </div>
                        );
                      })}
                      {selectedDayInfo.trips.map((t) => (
                        <div
                          key={`t-${t.id}`}
                          className="flex items-center justify-between gap-2 py-1.5 px-3 rounded-xl bg-amber-50/85 text-amber-800"
                        >
                          <span className="font-medium truncate">Trip: {t.title}</span>
                          <span className="shrink-0">{t.done ? 'Completed' : 'Planned'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

        {/* Shopping Habits Tracker — spans symmetrically below Product Catalog & Calendar on desktop */}
        {showHabitsSection && (
          <section className="lg:col-span-12 bento-glass p-4 sm:p-5">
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
              <div className="grid grid-cols-3 gap-3">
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
                  <select
                    value={depleteModal.purchaseId}
                    onChange={(e) => setDepleteModal((s) => ({ ...s, purchaseId: e.target.value }))}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  >
                    {openPurchasesForDeplete.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.product} {p.brand ? `(${p.brand})` : ''} — Bought {p.bought}
                      </option>
                    ))}
                  </select>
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
