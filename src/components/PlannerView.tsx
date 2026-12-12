import React, { useMemo, useState } from 'react';
import {
  Bus,
  Calendar,
  CalendarCheck2,
  CalendarDays,
  Check,
  CheckSquare,
  CreditCard,
  FolderKanban,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  ScanBarcode,
  Share2,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildPurchasesFromTripCompletion,
  computeTripBudgetBreakdown,
} from '../shared/canonicalProduct.ts';
import {
  detectBrowserKenyanLocation,
  KENYA_COUNTIES,
  townsForCounty,
  type ConsumerLocationPreference,
} from '../shared/kenyaLocations.ts';
import { estimateKenyaCorridorFare } from '../shared/kenyaTransportRoutes.ts';
import {
  formatDisplayDate,
  formatKes,
  formatMoney,
  formatQty,
  nextDueDate,
  overdueSubscriptions,
  restockSuggestions,
  todayIsoDate,
} from '../shared/summaryCore.ts';
import { UNITS } from '../shared/syncCore.ts';
import { LocationSearchSelect } from './LocationSearchSelect.tsx';
import type {
  HouseholdData,
  LocalEvent,
  MarketPriceEntry,
  PersonalPlan,
  Purchase,
  ShoppingItem,
  ShoppingTrip,
  SubscriptionRecord,
  TransportMode,
  VendorListing,
} from '../shared/types.ts';
import { BarcodeComparisonSheet } from './BarcodeComparisonSheet.tsx';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { EventsSection } from './EventsSection.tsx';
import { HouseholdProjectPlansWorkspace } from './planner/HouseholdProjectPlansWorkspace.tsx';
import { ProductSearchPicker } from './ProductSearchPicker.tsx';
import { ProductPhotoField, ProductThumbnail, resolveProductThumbnailUrl } from './ProductThumbnail.tsx';
import { CONSUMER_GALLERY_BANNERS } from '../lib/visualAssets.ts';

type PlannerTab = 'projects' | 'all' | 'items' | 'trips' | 'suggestions' | 'plans' | 'events';
type ShareChoice = 'private' | 'username' | 'anonymous';

interface PlannerViewProps {
  data: HouseholdData;
  username: string;
  readOnly?: boolean;
  vendorListings?: VendorListing[];
  marketPrices?: MarketPriceEntry[];
  events?: LocalEvent[];
  token?: string | null;
  userUid?: string;
  userAdmin?: boolean;
  consumerLocation?: ConsumerLocationPreference | null;
  onEventsUpdated?: (next: LocalEvent[]) => void;
  onMessageUser?: (targetUid: string, targetUsername: string, topic?: string) => void;
  onUpdateData: (updater: (prev: HouseholdData) => HouseholdData) => void;
  onNotify?: (msg: string) => void;
  onShareMarketPrice?: (payload: {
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

export const PlannerView: React.FC<PlannerViewProps> = ({
  data,
  username,
  readOnly = false,
  vendorListings = [],
  marketPrices = [],
  events = [],
  token = null,
  userUid,
  userAdmin = false,
  consumerLocation = null,
  onEventsUpdated,
  onMessageUser,
  onUpdateData,
  onNotify,
  onShareMarketPrice,
}) => {
  const [tab, setTab] = useState<PlannerTab>('projects');
  const [selectedTripId, setSelectedTripId] = useState<string | 'all'>('all');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [radarState, setRadarState] = useState<{ open: boolean; barcode?: string }>({ open: false });
  const [tripGpsLoading, setTripGpsLoading] = useState(false);
  const [tripGpsError, setTripGpsError] = useState('');

  const defaultOriginCounty = consumerLocation?.county || 'Nairobi';
  const defaultOriginTown =
    consumerLocation?.town || townsForCounty(defaultOriginCounty)[0] || 'Nairobi CBD';
  const [tripForm, setTripForm] = useState<{
    open: boolean;
    editId: string | null;
    title: string;
    date: string;
    notes: string;
    origin_county: string;
    origin_town: string;
    destination_county: string;
    destination_town: string;
    transport_mode: TransportMode;
    est_fare_kes: string;
    round_trip: boolean;
    fareOverridden: boolean;
  }>({
    open: false,
    editId: null,
    title: '',
    date: todayIsoDate(),
    notes: '',
    origin_county: defaultOriginCounty,
    origin_town: defaultOriginTown,
    destination_county: defaultOriginCounty,
    destination_town: townsForCounty('Nairobi')[1] || 'Westlands',
    transport_mode: 'matatu',
    est_fare_kes: '50',
    round_trip: true,
    fareOverridden: false,
  });

  const openTripModal = (existing?: ShoppingTrip) => {
    const oC = existing?.origin_county || consumerLocation?.county || 'Nairobi';
    const oT =
      existing?.origin_town ||
      (existing ? townsForCounty(oC)[0] : consumerLocation?.town) ||
      townsForCounty(oC)[0] ||
      '';
    const dC = existing?.destination_county || oC;
    const dT = existing?.destination_town || townsForCounty(dC)[1] || townsForCounty(dC)[0] || '';
    const mode: TransportMode = existing?.transport_mode || 'matatu';
    const est = estimateKenyaCorridorFare({
      originCounty: oC,
      originTown: oT,
      destinationCounty: dC,
      destinationTown: dT,
      mode,
    });
    setTripForm({
      open: true,
      editId: existing?.id || null,
      title: existing?.title || '',
      date: existing?.date || todayIsoDate(),
      notes: existing?.notes || '',
      origin_county: oC,
      origin_town: oT,
      destination_county: dC,
      destination_town: dT,
      transport_mode: mode,
      est_fare_kes:
        existing?.est_fare_kes !== undefined
          ? String(existing.est_fare_kes)
          : String(est.oneWayFareKes),
      round_trip: existing ? existing.round_trip !== false : true,
      fareOverridden: Boolean(existing),
    });
  };

  const applyTripRoutePatch = (
    patch: Partial<{
      origin_county: string;
      origin_town: string;
      destination_county: string;
      destination_town: string;
      transport_mode: TransportMode;
    }>
  ) => {
    setTripForm((cur) => {
      const next = { ...cur, ...patch };
      if (patch.origin_county !== undefined && patch.origin_town === undefined) {
        next.origin_town = townsForCounty(patch.origin_county)[0] || '';
      }
      if (patch.destination_county !== undefined && patch.destination_town === undefined) {
        next.destination_town = townsForCounty(patch.destination_county)[0] || '';
      }
      if (!cur.fareOverridden) {
        const est = estimateKenyaCorridorFare({
          originCounty: next.origin_county,
          originTown: next.origin_town,
          destinationCounty: next.destination_county,
          destinationTown: next.destination_town,
          mode: next.transport_mode,
        });
        next.est_fare_kes = String(est.oneWayFareKes);
      }
      return next;
    });
  };

  const handleTripOriginGps = async () => {
    setTripGpsError('');
    setTripGpsLoading(true);
    try {
      const loc = await detectBrowserKenyanLocation();
      applyTripRoutePatch({ origin_county: loc.county, origin_town: loc.town });
    } catch (err) {
      setTripGpsError((err as Error).message || 'Unable to detect GPS location');
    } finally {
      setTripGpsLoading(false);
    }
  };

  const [planForm, setPlanForm] = useState({
    open: false,
    title: '',
    date: todayIsoDate(),
    notes: '',
  });

  const [itemForm, setItemForm] = useState({
    open: false,
    product: '',
    brand: '',
    image_url: '',
    qty: '1',
    unit: 'unit(s)',
    estPrice: '',
    tripId: '',
  });

  const [convertModal, setConvertModal] = useState<{
    open: boolean;
    store: string;
    date: string;
    shareChoice: ShareChoice;
    saving: boolean;
  }>({
    open: false,
    store: '',
    date: todayIsoDate(),
    shareChoice: 'private',
    saving: false,
  });

  const [tripCompleteModal, setTripCompleteModal] = useState<{
    open: boolean;
    trip: ShoppingTrip | null;
    date: string;
    defaultStore: string;
    includeFare: boolean;
    fareKes: string;
    shareChoice: ShareChoice;
    saving: boolean;
    entries: Array<{
      item: ShoppingItem;
      bought: boolean;
      qty: string;
      unitPrice: string;
      store: string;
    }>;
  }>({
    open: false,
    trip: null,
    date: todayIsoDate(),
    defaultStore: '',
    includeFare: true,
    fareKes: '0',
    shareChoice: 'private',
    saving: false,
    entries: [],
  });

  const overdueSubs = useMemo(() => overdueSubscriptions(data), [data]);
  const suggestions = useMemo(() => restockSuggestions(data), [data]);
  const todayIso = todayIsoDate();

  const visibleItems = useMemo(() => {
    if (selectedTripId === 'all') return data.shopping_items;
    return data.shopping_items.filter((i) => i.trip_id === selectedTripId);
  }, [data.shopping_items, selectedTripId]);

  const pickedCount = useMemo(
    () => visibleItems.filter((i) => i.picked).length,
    [visibleItems]
  );

  const allVisiblePicked = visibleItems.length > 0 && pickedCount === visibleItems.length;

  const estTotal = useMemo(
    () =>
      visibleItems.reduce((sum, i) => sum + Number(i.qty || 0) * Number(i.est_price || 0), 0),
    [visibleItems]
  );

  const toggleSelectAll = () => {
    if (readOnly || visibleItems.length === 0) return;
    const ids = new Set(visibleItems.map((i) => i.id));
    const targetState = !allVisiblePicked;
    onUpdateData((prev) => ({
      ...prev,
      shopping_items: prev.shopping_items.map((i) =>
        ids.has(i.id) ? { ...i, picked: targetState } : i
      ),
    }));
  };

  const deleteSelectedItems = () => {
    if (readOnly || pickedCount === 0) return;
    const pickedVisibleIds = new Set(visibleItems.filter((i) => i.picked).map((i) => i.id));
    onUpdateData((prev) => ({
      ...prev,
      shopping_items: prev.shopping_items.filter((i) => !pickedVisibleIds.has(i.id)),
    }));
  };

  const handleAddTrip = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tripForm.title.trim()) return;
    const fareNum = Math.max(0, Math.round(Number(tripForm.est_fare_kes || 0) || 0));
    if (tripForm.editId) {
      onUpdateData((prev) => ({
        ...prev,
        trips: prev.trips.map((t) =>
          t.id === tripForm.editId
            ? {
                ...t,
                title: tripForm.title.trim(),
                date: tripForm.date || todayIsoDate(),
                notes: tripForm.notes.trim(),
                origin_county: tripForm.origin_county,
                origin_town: tripForm.origin_town,
                destination_county: tripForm.destination_county,
                destination_town: tripForm.destination_town,
                transport_mode: tripForm.transport_mode,
                est_fare_kes: fareNum,
                round_trip: tripForm.round_trip,
              }
            : t
        ),
      }));
    } else {
      const trip: ShoppingTrip = {
        id: Math.random().toString(36).slice(2, 12),
        title: tripForm.title.trim(),
        date: tripForm.date || todayIsoDate(),
        notes: tripForm.notes.trim(),
        done: false,
        by: username,
        origin_county: tripForm.origin_county,
        origin_town: tripForm.origin_town,
        destination_county: tripForm.destination_county,
        destination_town: tripForm.destination_town,
        transport_mode: tripForm.transport_mode,
        est_fare_kes: fareNum,
        round_trip: tripForm.round_trip,
      };
      onUpdateData((prev) => ({ ...prev, trips: [trip, ...prev.trips] }));
    }
    setTripForm((s) => ({ ...s, open: false, editId: null }));
  };

  const openCompleteTripModal = (trip: ShoppingTrip) => {
    if (readOnly) return;
    const tripItems = data.shopping_items.filter((i) => i.trip_id === trip.id);
    const budget = computeTripBudgetBreakdown(trip, tripItems, vendorListings);
    const fallbackStore =
      tripItems.find((i) => i.preferred_shop)?.preferred_shop ||
      trip.destination_town ||
      trip.title;

    setTripCompleteModal({
      open: true,
      trip,
      date: todayIsoDate(),
      defaultStore: fallbackStore,
      includeFare: budget.effectiveFareKes > 0,
      fareKes: String(budget.effectiveFareKes),
      shareChoice: 'private',
      saving: false,
      entries: tripItems.map((item) => {
        const matchedVendor = item.vendor_listing_id
          ? vendorListings.find((v) => v.id === item.vendor_listing_id)
          : undefined;
        const unitPrice =
          Number(item.est_price) > 0
            ? Number(item.est_price)
            : matchedVendor?.price || 0;
        const resolvedThumb = resolveProductThumbnailUrl({
          product: item.product,
          brand: item.brand,
          imageUrl: item.image_url,
          vendorListingId: item.vendor_listing_id,
          vendorListings,
          products: data.products,
          marketPrices,
          purchases: data.purchases,
        });
        return {
          item: resolvedThumb && !item.image_url ? { ...item, image_url: resolvedThumb } : item,
          bought: true,
          qty: String(item.qty || 1),
          unitPrice: String(unitPrice),
          store: item.preferred_shop || fallbackStore,
        };
      }),
    });
  };

  const handleCompleteTripSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trip = tripCompleteModal.trip;
    if (!trip || readOnly) return;

    setTripCompleteModal((s) => ({ ...s, saving: true }));
    const boughtDate = tripCompleteModal.date || todayIsoDate();
    const fareAmountKes = Math.max(
      0,
      Math.round(Number(tripCompleteModal.fareKes || 0) || 0)
    );
    const fallbackStore = tripCompleteModal.defaultStore.trim() || trip.destination_town || trip.title;

    let resultLogged: Purchase[] = [];
    onUpdateData((prev) => {
      const res = buildPurchasesFromTripCompletion({
        trip,
        entries: tripCompleteModal.entries.map((row) => ({
          item: row.item,
          bought: row.bought,
          qty: Number(row.qty) || 1,
          unitPrice: Number(row.unitPrice) || 0,
          store: row.store,
        })),
        allShoppingItems: prev.shopping_items,
        boughtDate,
        fallbackStore,
        username,
        includeFareEntry: tripCompleteModal.includeFare && fareAmountKes > 0,
        fareAmountKes,
      });
      resultLogged = res.loggedPurchases;
      const thumbByName = new Map<string, string>();
      for (const lp of res.loggedPurchases) {
        if (lp.image_url && !lp.product.startsWith('Trip Transport Fare')) {
          thumbByName.set(lp.product.trim().toLowerCase(), lp.image_url);
        }
      }
      return {
        ...prev,
        trips: prev.trips.map((t) => (t.id === trip.id ? { ...t, done: true } : t)),
        shopping_items: res.remainingShoppingItems,
        purchases: [...res.loggedPurchases, ...prev.purchases],
        ...(thumbByName.size > 0
          ? {
              products: prev.products.map((pr) => {
                const matched = !pr.image_url ? thumbByName.get(pr.name.trim().toLowerCase()) : undefined;
                return matched ? { ...pr, image_url: matched } : pr;
              }),
            }
          : {}),
      };
    });

    if (tripCompleteModal.shareChoice !== 'private' && onShareMarketPrice) {
      for (const p of resultLogged) {
        if (p.unit_price > 0 && p.store && !p.product.startsWith('Trip Transport Fare')) {
          await onShareMarketPrice({
            product: p.product,
            brand: p.brand,
            qty: p.qty,
            unit: p.unit || 'unit(s)',
            store: p.store,
            price: p.unit_price,
            anonymous: tripCompleteModal.shareChoice === 'anonymous',
            date: boughtDate,
            entry_type: 'purchase',
            ...(p.image_url ? { image_url: p.image_url } : {}),
          }).catch(() => undefined);
        }
      }
    }

    setTripCompleteModal((s) => ({ ...s, open: false, trip: null, saving: false }));
  };

  const toggleTripDone = (id: string) => {
    if (readOnly) return;
    const target = data.trips.find((t) => t.id === id);
    if (!target) return;
    const hasItemsOrFare =
      data.shopping_items.some((i) => i.trip_id === id) ||
      Number(target.est_fare_kes || 0) > 0;
    if (!target.done && hasItemsOrFare) {
      openCompleteTripModal(target);
      return;
    }
    onUpdateData((prev) => ({
      ...prev,
      trips: prev.trips.map((t) => (t.id === id ? { ...t, done: !t.done } : t)),
    }));
  };

  const deleteTrip = (id: string) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      trips: prev.trips.filter((t) => t.id !== id),
      shopping_items: prev.shopping_items.map((i) =>
        i.trip_id === id ? { ...i, trip_id: null } : i
      ),
    }));
    if (selectedTripId === id) setSelectedTripId('all');
  };

  const handleAddPlan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!planForm.title.trim()) return;
    const plan: PersonalPlan = {
      id: Math.random().toString(36).slice(2, 12),
      title: planForm.title.trim(),
      date: planForm.date || todayIsoDate(),
      notes: planForm.notes.trim(),
      done: false,
      missed_dismissed: false,
      by: username,
    };
    onUpdateData((prev) => ({ ...prev, plans: [plan, ...(prev.plans || [])] }));
    setPlanForm({ open: false, title: '', date: todayIsoDate(), notes: '' });
  };

  const togglePlanDone = (id: string) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      plans: (prev.plans || []).map((pl) =>
        pl.id === id ? { ...pl, done: !pl.done, missed_dismissed: true } : pl
      ),
    }));
  };

  const dismissMissedPlan = (id: string) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      plans: (prev.plans || []).map((pl) =>
        pl.id === id ? { ...pl, missed_dismissed: true } : pl
      ),
    }));
  };

  const deletePlan = (id: string) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      plans: (prev.plans || []).filter((pl) => pl.id !== id),
    }));
  };

  const handlePayOverdueSubscription = (sub: SubscriptionRecord) => {
    if (readOnly) return;
    const paid = todayIsoDate();
    const renewed: SubscriptionRecord = {
      id: Math.random().toString(36).slice(2, 12),
      name: sub.name,
      frequency: sub.frequency,
      price: sub.price,
      paid_date: paid,
      next_due: nextDueDate(paid, sub.frequency),
      provider: sub.provider,
      note: sub.note,
      by: username,
    };
    onUpdateData((prev) => ({
      ...prev,
      subscriptions: [renewed, ...(prev.subscriptions || [])],
    }));
  };

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    const product = itemForm.product.trim();
    if (!product) return;
    const qty = Number(itemForm.qty || 1);
    const estPrice = Number(itemForm.estPrice || 0);
    const resolvedThumb = resolveProductThumbnailUrl({
      product,
      brand: itemForm.brand.trim() || undefined,
      unit: itemForm.unit,
      imageUrl: itemForm.image_url,
      vendorListings,
      products: data.products,
      marketPrices,
      purchases: data.purchases,
    });
    const item: ShoppingItem = {
      id: Math.random().toString(36).slice(2, 12),
      product,
      ...(itemForm.brand.trim() ? { brand: itemForm.brand.trim() } : {}),
      ...(resolvedThumb ? { image_url: resolvedThumb } : {}),
      qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
      unit: itemForm.unit,
      est_price: Number.isFinite(estPrice) && estPrice >= 0 ? estPrice : 0,
      trip_id: itemForm.tripId || (selectedTripId !== 'all' ? selectedTripId : null),
      picked: false,
      by: username,
    };
    onUpdateData((prev) => ({
      ...prev,
      shopping_items: [item, ...prev.shopping_items],
      ...(resolvedThumb
        ? {
            products: prev.products.map((pr) =>
              pr.name.toLowerCase() === product.toLowerCase() && !pr.image_url
                ? { ...pr, image_url: resolvedThumb }
                : pr
            ),
          }
        : {}),
    }));
    setItemForm({
      open: false,
      product: '',
      brand: '',
      image_url: '',
      qty: '1',
      unit: 'unit(s)',
      estPrice: '',
      tripId: '',
    });
  };

  const addRestockToList = (product: string, brand?: string) => {
    if (readOnly) return;
    const resolvedThumb = resolveProductThumbnailUrl({
      product,
      brand,
      vendorListings,
      products: data.products,
      marketPrices,
      purchases: data.purchases,
    });
    const item: ShoppingItem = {
      id: Math.random().toString(36).slice(2, 12),
      product,
      ...(brand ? { brand } : {}),
      ...(resolvedThumb ? { image_url: resolvedThumb } : {}),
      qty: 1,
      unit: 'unit(s)',
      est_price: 0,
      trip_id: selectedTripId !== 'all' ? selectedTripId : null,
      picked: false,
      by: username,
    };
    onUpdateData((prev) => ({ ...prev, shopping_items: [item, ...prev.shopping_items] }));
  };

  const togglePicked = (id: string) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      shopping_items: prev.shopping_items.map((i) =>
        i.id === id ? { ...i, picked: !i.picked } : i
      ),
    }));
  };

  const deleteItem = (id: string) => {
    if (readOnly) return;
    onUpdateData((prev) => ({
      ...prev,
      shopping_items: prev.shopping_items.filter((i) => i.id !== id),
    }));
  };

  const handleConvertPicked = async (e: React.FormEvent) => {
    e.preventDefault();
    const store = convertModal.store.trim();
    const bought = convertModal.date || todayIsoDate();
    const picked = visibleItems.filter((i) => i.picked);
    const pickedIds = new Set(picked.map((i) => i.id));
    if (picked.length === 0) return;

    setConvertModal((s) => ({ ...s, saving: true }));
    const newPurchases: Purchase[] = picked.map((i) => {
      const thumb = resolveProductThumbnailUrl({
        product: i.product,
        brand: i.brand,
        imageUrl: i.image_url,
        vendorListingId: i.vendor_listing_id,
        vendorListings,
        products: data.products,
        marketPrices,
        purchases: data.purchases,
      });
      return {
        id: Math.random().toString(36).slice(2, 12),
        product: i.product,
        ...(i.brand ? { brand: i.brand } : {}),
        ...(thumb ? { image_url: thumb } : {}),
        bought,
        qty: i.qty || 1,
        unit: i.unit || 'unit(s)',
        unit_price: i.est_price || 0,
        store,
        depleted: '',
        note: 'Converted from shopping list',
        by: username,
      };
    });

    onUpdateData((prev) => ({
      ...prev,
      shopping_items: prev.shopping_items.filter((i) => !pickedIds.has(i.id)),
      purchases: [...newPurchases, ...prev.purchases],
    }));

    if (convertModal.shareChoice !== 'private' && store && onShareMarketPrice) {
      for (const p of newPurchases) {
        if (p.unit_price > 0) {
          await onShareMarketPrice({
            product: p.product,
            brand: p.brand,
            qty: p.qty,
            unit: p.unit || 'unit(s)',
            store,
            price: p.unit_price,
            anonymous: convertModal.shareChoice === 'anonymous',
            date: bought,
            entry_type: 'purchase',
            ...(p.image_url ? { image_url: p.image_url } : {}),
          }).catch(() => undefined);
        }
      }
    }

    setConvertModal({
      open: false,
      store: '',
      date: todayIsoDate(),
      shareChoice: 'private',
      saving: false,
    });
  };

  const showTrips = tab === 'all' || tab === 'trips';
  const showSuggestions = tab === 'all' || tab === 'suggestions';
  const showItems = tab === 'all' || tab === 'items';
  const showPlans = tab === 'all' || tab === 'plans';

  const showEventsTab = tab === 'events';
  return (
    <div className="space-y-4">
      {/* Shopping Trips & Errands Hero */}
      <div className="relative rounded-3xl overflow-hidden shadow-md min-h-[188px] flex items-center">
        <img
          src={CONSUMER_GALLERY_BANNERS.luxuryShoppingBags}
          alt="Shopping trips, errands and planned household purchases"
          className="absolute inset-0 w-full h-full object-cover object-center"
          referrerPolicy="no-referrer"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0F172A]/95 via-[#152B56]/86 to-[#1E3A8A]/45"
        />
        <div className="relative z-10 w-full p-5 sm:p-6 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-sky-300">
                Shopping Lists &amp; Errand Trips
              </p>
              <h2 className="mt-1 text-xl sm:text-2xl font-bold text-white tracking-tight">
                Plan Store Visits &amp; Checklist Budgets
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-white/85 tabular-nums">
                {visibleItems.length} list items · {data.trips.length} shopping trips · {(data.plans || []).length} personal plans · {events.length} events
              </p>
            </div>
            {!readOnly && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold min-h-[42px] shadow-md transition-colors whitespace-nowrap"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  Scan Barcode
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPlanForm({ open: true, title: '', date: todayIsoDate(), notes: '' })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/95 hover:bg-white text-slate-900 text-xs font-bold min-h-[42px] shadow-sm transition-colors whitespace-nowrap"
                >
                  <CalendarCheck2 className="w-3.5 h-3.5 text-[#1F5FCF]" />
                  New Plan / Note
                </button>
                <button
                  type="button"
                  onClick={() => openTripModal()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#1F5FCF] hover:bg-[#194EB0] text-white text-xs font-bold min-h-[42px] shadow-md transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Trip
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {(
              [
                { id: 'projects' as const, label: 'Project Plans' },
                { id: 'all' as const, label: 'Lists & Trips' },
                { id: 'items' as const, label: 'Items' },
                { id: 'trips' as const, label: 'Trips' },
                { id: 'suggestions' as const, label: 'Suggestions' },
                { id: 'plans' as const, label: 'Personal Plans' },
                { id: 'events' as const, label: 'Events' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setTab(btn.id)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold min-h-[40px] border transition-all backdrop-blur-md ${
                  tab === btn.id
                    ? 'bg-[#1F5FCF] border-[#60A5FA]/60 text-white shadow-[0_4px_14px_rgba(31,95,207,0.45)]'
                    : 'bg-white/15 border-white/25 text-white hover:bg-white/25'
                }`}
              >
                {btn.id === 'projects' && <FolderKanban className="w-3.5 h-3.5" />}
                {btn.id === 'events' && <CalendarDays className="w-3.5 h-3.5" />}
                {btn.label}
                {btn.id === 'suggestions' && overdueSubs.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-300 text-amber-950 text-[10px] font-bold">
                    {overdueSubs.length}
                  </span>
                )}
                {btn.id === 'events' && events.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-300 text-amber-950 text-[10px] font-bold">
                    {events.length}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>

      {tab === 'projects' ? (
        <HouseholdProjectPlansWorkspace
          uid={userUid || username}
          username={username}
          token={token}
          readOnly={readOnly}
          vendorListings={vendorListings}
          consumerLocation={consumerLocation}
          onUpdateData={onUpdateData}
          onNotify={onNotify}
        />
      ) : showEventsTab ? (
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
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left column: Trips, Suggestions & Personal Plans */}
        {(showTrips || showSuggestions || showPlans) && (
          <div
            className={`${
              showItems ? 'lg:col-span-5' : 'lg:col-span-12'
            } space-y-6`}
          >
            {showTrips && (
              <section className="bento-glass p-4 sm:p-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Shopping Trips</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Plan store visits and assign items
                    </p>
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => openTripModal()}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] min-h-[40px] whitespace-nowrap shrink-0 shadow-xs"
                    >
                      <Plus className="w-4 h-4" />
                      New Trip
                    </button>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 md:flex md:flex-wrap items-stretch gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedTripId('all')}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold min-w-0 truncate text-center min-h-[36px] transition-colors ${
                      selectedTripId === 'all'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-white/80 border border-slate-200 text-slate-700 hover:bg-white'
                    }`}
                  >
                    All Items ({data.shopping_items.length})
                  </button>
                  {data.trips.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTripId(t.id)}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold min-w-0 truncate text-center min-h-[36px] transition-colors ${
                        selectedTripId === t.id
                          ? 'bg-slate-900 text-white shadow-xs'
                          : 'bg-white/80 border border-slate-200 text-slate-700 hover:bg-white'
                      }`}
                    >
                      {t.title}
                    </button>
                  ))}
                </div>

                <div className="mt-3 divide-y divide-slate-100">
                  {data.trips.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No shopping trips planned yet.
                    </p>
                  ) : (
                    data.trips.map((t) => {
                      const tripItems = data.shopping_items.filter((i) => i.trip_id === t.id);
                      const budget = computeTripBudgetBreakdown(t, tripItems, vendorListings);
                      const readiness = budget.readiness;
                      const badgeCls =
                        readiness.tone === 'ok'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : readiness.tone === 'warn'
                            ? 'bg-amber-50 text-amber-900 border-amber-200'
                            : readiness.tone === 'err'
                              ? 'bg-red-50 text-red-800 border-red-200'
                              : 'bg-slate-50 text-slate-600 border-slate-200';
                      return (
                        <div key={t.id} className="py-3 flex items-start justify-between gap-2">
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleTripDone(t.id)}
                            className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                          >
                            <span
                              className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                t.done
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {t.done && <Check className="w-3 h-3" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-sm font-medium truncate ${
                                  t.done ? 'line-through text-slate-400' : 'text-slate-900'
                                }`}
                              >
                                {t.title}
                              </p>
                              <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                                <Calendar className="w-3 h-3" />
                                {formatDisplayDate(t.date)}
                                {t.notes ? ` · ${t.notes}` : ''}
                              </p>
                              {budget.routeSummary && (
                                <p className="text-[11px] text-sky-800 font-medium flex items-center gap-1 mt-1 truncate">
                                  <Bus className="w-3 h-3 shrink-0 text-sky-600" />
                                  <span className="truncate">{budget.routeSummary}</span>
                                  {t.transport_mode && (
                                    <span className="uppercase text-[10px] px-1.5 py-0.2 rounded bg-sky-100 text-sky-800">
                                      {t.transport_mode}
                                    </span>
                                  )}
                                </p>
                              )}
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold ${badgeCls}`}
                                >
                                  {readiness.label}
                                </span>
                              </div>
                              <div className="mt-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50/90 border border-slate-200/80 text-[11px] text-slate-700 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 tabular-nums">
                                <span>Items ({tripItems.length}): {formatKes(budget.itemsEstKes)}</span>
                                {budget.effectiveFareKes > 0 && (
                                  <span>
                                    Fare ({budget.roundTrip ? 'Round-Trip' : 'One-Way'}):{' '}
                                    {formatKes(budget.effectiveFareKes)}
                                  </span>
                                )}
                                <strong className="text-[#1F5FCF]">
                                  Est. Total{budget.effectiveFareKes > 0 ? ' (incl. fare)' : ''}:{' '}
                                  {formatKes(budget.totalCashNeededKes)}
                                </strong>
                              </div>
                            </div>
                          </button>
                          {!readOnly && (
                            <div className="flex items-center gap-1 shrink-0">
                              {!t.done && (
                                <button
                                  type="button"
                                  onClick={() => openCompleteTripModal(t)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 shadow-xs whitespace-nowrap"
                                  title="Mark trip complete & auto-log bought items"
                                >
                                  <Check className="w-3 h-3" />
                                  Complete
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openTripModal(t)}
                                className="p-1.5 text-slate-400 hover:text-[#1F5FCF] rounded-lg"
                                aria-label="Edit trip & route fare"
                                title="Edit trip & route fare"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteTrip(t.id)}
                                className="p-1.5 text-slate-400 hover:text-[#D92B2B] rounded-lg"
                                aria-label="Delete trip"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            )}

            {/* Personal Plans / Events / Going-to / Errands with Notes & Dismissible Missed Orange Badge */}
            {showPlans && (
              <section className="bento-glass p-4 sm:p-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Personal Plans &amp; Schedules
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Events, errands, visits &amp; reminders with notes
                    </p>
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        setPlanForm({ open: true, title: '', date: todayIsoDate(), notes: '' })
                      }
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] min-h-[40px] shadow-xs"
                    >
                      <Plus className="w-4 h-4" />
                      Add Plan
                    </button>
                  )}
                </div>

                <div className="mt-3 divide-y divide-slate-100">
                  {(data.plans || []).length === 0 ? (
                    <p className="py-5 text-center text-xs text-slate-500">
                      No personal plans or events added yet.
                    </p>
                  ) : (
                    (data.plans || []).map((pl) => {
                      const isMissed =
                        Boolean(pl.date) &&
                        pl.date < todayIso &&
                        !pl.done &&
                        !pl.missed_dismissed;
                      return (
                        <div key={pl.id} className="py-2.5 flex items-start justify-between gap-2">
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => togglePlanDone(pl.id)}
                            className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                          >
                            <span
                              className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                pl.done
                                  ? 'bg-[#16A34A] border-[#16A34A] text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {pl.done && <Check className="w-3 h-3" />}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-sm font-medium ${
                                    pl.done ? 'line-through text-slate-400' : 'text-slate-900'
                                  }`}
                                >
                                  {pl.title}
                                </span>
                                {pl.done && (
                                  <span className="px-1.5 py-0.5 rounded-xl bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                                    Done
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500 mt-0.5">
                                {formatDisplayDate(pl.date)}
                                {pl.notes ? ` · ${pl.notes}` : ''}
                              </p>
                            </div>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            {isMissed && !readOnly && (
                              <button
                                type="button"
                                onClick={() => dismissMissedPlan(pl.id)}
                                title="Click to dismiss missed reminder"
                                className="px-2 py-1 rounded-xl bg-orange-100 border border-orange-300 text-orange-800 text-[11px] font-semibold hover:bg-orange-200"
                              >
                                Missed ×
                              </button>
                            )}
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={() => deletePlan(pl.id)}
                                aria-label="Delete plan"
                                className="p-1.5 text-slate-400 hover:text-[#D92B2B] rounded-lg"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            )}

            {/* Suggested Restocks & Overdue Subscriptions Pinned on Top */}
            {showSuggestions && (
              <section className="bento-glass p-4 sm:p-5">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Suggestions &amp; Due Renewals
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Overdue subscriptions &amp; items due within 7 days
                  </p>
                </div>

                <div className="mt-3 divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {overdueSubs
                    .filter((item) => item.overdue && item.subscription)
                    .map((item) => {
                      const sub = item.subscription!;
                      return (
                        <div
                          key={`sub-${sub.id}`}
                          className="py-2.5 flex items-center justify-between gap-2 bg-amber-50/40 px-2 rounded-lg"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <CreditCard className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {sub.name} ({sub.frequency})
                              </p>
                              <span className="px-1.5 py-0.5 rounded-xl bg-amber-100 border border-amber-300 text-amber-800 text-[10px] font-bold shrink-0">
                                Overdue
                              </span>
                            </div>
                            <p className="text-xs text-amber-800 mt-0.5 tabular-nums">
                              Was due {formatDisplayDate(sub.next_due)} · {formatMoney(sub.price)}
                            </p>
                          </div>
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => handlePayOverdueSubscription(sub)}
                              className="px-2.5 py-1.5 rounded-xl bg-amber-500 text-white text-xs font-semibold hover:bg-amber-600 whitespace-nowrap shrink-0"
                            >
                              Mark Paid
                            </button>
                          )}
                        </div>
                      );
                    })}

                  {overdueSubs.filter((item) => item.overdue).length === 0 &&
                  suggestions.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      Everything looks stocked and up to date for the next 7 days.
                    </p>
                  ) : (
                    suggestions
                      .filter((s) => !(s.kind === 'subscription' && s.overdue))
                      .map((s) => {
                        const matchedCat = data.products.find((pr) => pr.name === s.product)?.category;
                        return (
                          <div
                            key={s.product}
                            className="py-2.5 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0 flex items-center gap-2.5">
                              <ProductThumbnail
                                title={s.product}
                                department={matchedCat}
                                imageUrl={resolveProductThumbnailUrl({
                                  product: s.product,
                                  brand: s.brand,
                                  vendorListings,
                                  products: data.products,
                                  marketPrices,
                                  purchases: data.purchases,
                                })}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-900 truncate">
                                  {s.product}
                                  {s.brand ? <span className="text-slate-500"> · {s.brand}</span> : null}
                                </p>
                                <p
                                  className={`text-xs mt-0.5 ${
                                    s.overdue ? 'text-[#D92B2B] font-medium' : 'text-amber-700'
                                  }`}
                                >
                                  {s.overdue ? 'Overdue' : `Due ${formatDisplayDate(s.dueDate)}`} ·{' '}
                                  {s.reason}
                                </p>
                              </div>
                            </div>
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={() => addRestockToList(s.product, s.brand)}
                                className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                + Add
                              </button>
                            )}
                          </div>
                        );
                      })
                  )}
                </div>
              </section>
            )}
          </div>
        )}

        {/* Right 7 cols: Products to Shop Checklist with Select All */}
        {showItems && (
          <section
            className={`${
              showTrips || showSuggestions || showPlans ? 'lg:col-span-7' : 'lg:col-span-12'
            } bento-glass p-4 sm:p-6`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Products to Shop</h2>
                {(() => {
                  const activeTrip =
                    selectedTripId !== 'all'
                      ? data.trips.find((t) => t.id === selectedTripId)
                      : null;
                  if (!activeTrip) {
                    return (
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {visibleItems.length} items · Estimated {formatMoney(estTotal)}
                      </p>
                    );
                  }
                  const activeBudget = computeTripBudgetBreakdown(
                    activeTrip,
                    visibleItems,
                    vendorListings
                  );
                  return (
                    <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                      {visibleItems.length} items ({formatKes(activeBudget.itemsEstKes)})
                      {activeBudget.effectiveFareKes > 0
                        ? ` + Fare ${formatKes(activeBudget.effectiveFareKes)}`
                        : ''}
                      {' · '}
                      <strong className="text-[#1F5FCF]">
                        Est. Total: {formatKes(activeBudget.totalCashNeededKes)}
                      </strong>
                    </p>
                  );
                })()}
              </div>
              {!readOnly && (
                <div className="flex flex-wrap items-center gap-2">
                  {visibleItems.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAll}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold min-h-[40px] transition-colors ${
                        allVisiblePicked
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'border-slate-200 bg-white/85 text-slate-700 hover:bg-white'
                      }`}
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      {allVisiblePicked ? 'Unselect All' : 'Select All'}
                    </button>
                  )}
                  {pickedCount > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setConvertModal({
                            open: true,
                            store: '',
                            date: todayIsoDate(),
                            shareChoice: 'private',
                            saving: false,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 min-h-[40px] whitespace-nowrap shrink-0 shadow-xs"
                      >
                        <CheckSquare className="w-4 h-4" />
                        Buy {pickedCount} Picked
                      </button>
                      <button
                        type="button"
                        onClick={deleteSelectedItems}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-red-200 bg-red-50 text-[#D92B2B] text-xs font-semibold hover:bg-red-100 min-h-[40px]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete {pickedCount}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setItemForm({
                        open: true,
                        product: '',
                        brand: '',
                        image_url: '',
                        qty: '1',
                        unit: 'unit(s)',
                        estPrice: '',
                        tripId: selectedTripId !== 'all' ? selectedTripId : '',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] min-h-[40px] whitespace-nowrap shrink-0 shadow-xs"
                  >
                    <Plus className="w-4 h-4" />
                    Add Item
                  </button>
                </div>
              )}
            </div>

            <div className="mt-4 border-t border-slate-100 divide-y divide-slate-100">
              {visibleItems.length === 0 ? (
                <div className="py-12 text-center">
                  <ShoppingCart className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm text-slate-500">Your shopping list is clear.</p>
                </div>
              ) : (
                visibleItems.map((item) => {
                  const tripTitle = item.trip_id
                    ? data.trips.find((t) => t.id === item.trip_id)?.title
                    : null;
                  const matchedCat = data.products.find((pr) => pr.name === item.product)?.category;
                  return (
                    <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        disabled={readOnly}
                        onClick={() => togglePicked(item.id)}
                        className="flex items-center gap-3 text-left min-w-0 flex-1 min-h-[40px]"
                      >
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            item.picked
                              ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {item.picked && <Check className="w-3.5 h-3.5" />}
                        </span>
                        <ProductThumbnail
                          title={item.product}
                          department={matchedCat}
                          imageUrl={resolveProductThumbnailUrl({
                            product: item.product,
                            brand: item.brand,
                            imageUrl: item.image_url,
                            vendorListingId: item.vendor_listing_id,
                            vendorListings,
                            products: data.products,
                            marketPrices,
                            purchases: data.purchases,
                          })}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p
                            className={`text-sm font-medium truncate ${
                              item.picked ? 'line-through text-slate-400' : 'text-slate-900'
                            }`}
                          >
                            {item.product}
                            {item.brand ? (
                              <span className="text-slate-500 font-normal"> · {item.brand}</span>
                            ) : null}
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            {formatQty(item.qty)} {item.unit || 'unit(s)'}
                            {item.est_price ? ` · est. ${formatMoney(item.est_price)}` : ''}
                            {item.preferred_shop ? ` · ${item.preferred_shop}` : ''}
                            {tripTitle ? ` · ${tripTitle}` : ''}
                          </p>
                          {item.specs_note && (
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              Specs: {item.specs_note}
                            </p>
                          )}
                        </div>
                      </button>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => deleteItem(item.id)}
                          className="p-2 text-slate-400 hover:text-[#D92B2B] rounded-lg"
                          aria-label="Remove shopping item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}
      </div>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        accent="blue"
        title="Scan Item to Add to Trip"
        subtitle="Scan any barcode to compare nearby shop stock & add directly to your shopping trip."
        onClose={() => setScannerOpen(false)}
        onDetected={(barcode) => {
          setScannerOpen(false);
          setRadarState({ open: true, barcode });
        }}
      />

      <BarcodeComparisonSheet
        open={radarState.open}
        barcode={radarState.barcode}
        vendorListings={vendorListings}
        marketPrices={marketPrices}
        householdProducts={data.products}
        trips={data.trips}
        onClose={() => setRadarState({ open: false })}
        onAddToTrip={(tripId, item) => {
          const fallbackThumb = resolveProductThumbnailUrl({
            product: item.product,
            brand: item.brand,
            unit: item.unit,
            imageUrl: item.image_url,
            vendorListingId: item.vendor_listing_id,
            vendorListings,
            products: data.products,
            marketPrices,
            purchases: data.purchases,
          });
          onUpdateData((prev) => ({
            ...prev,
            shopping_items: [
              ...prev.shopping_items,
              {
                id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                product: item.product,
                ...(item.brand ? { brand: item.brand } : {}),
                qty: Math.max(1, item.qty || 1),
                unit: item.unit || 'unit(s)',
                est_price: Math.max(0, item.est_price || 0),
                trip_id: tripId || null,
                picked: false,
                by: username,
                ...(item.preferred_shop ? { preferred_shop: item.preferred_shop } : {}),
                ...(item.vendor_listing_id ? { vendor_listing_id: item.vendor_listing_id } : {}),
                ...(item.specs_note ? { specs_note: item.specs_note } : {}),
                ...(fallbackThumb ? { image_url: fallbackThumb } : {}),
              },
            ],
          }));
        }}
        onMessageUser={onMessageUser}
        onScanAnother={() => {
          setRadarState({ open: false });
          setScannerOpen(true);
        }}
      />

      {/* New / Edit Trip Modal with Kenyan Origin -> Destination Fare Budgeting */}
      {tripForm.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleAddTrip}
            className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {tripForm.editId ? 'Edit Trip & Route Cash Budget' : 'Plan Shopping Trip & Fare Budget'}
              </h3>
              <button
                type="button"
                onClick={() => setTripForm((s) => ({ ...s, open: false, editId: null }))}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Trip Title</label>
                <input
                  type="text"
                  required
                  value={tripForm.title}
                  onChange={(e) => setTripForm((s) => ({ ...s, title: e.target.value }))}
                  placeholder="e.g. Thrift & CBD Hardware Run"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  value={tripForm.date}
                  onChange={(e) => setTripForm((s) => ({ ...s, date: e.target.value }))}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-2.5 py-1.5 text-sm font-mono"
                />
              </div>
            </div>

            <div className="rounded-xl bg-sky-50/70 border border-sky-200/80 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-sky-900 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#1F5FCF]" />
                  Route &amp; Transport Fare Planner (Before Leaving Home)
                </p>
                <button
                  type="button"
                  onClick={handleTripOriginGps}
                  disabled={tripGpsLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-sky-300 text-[11px] font-semibold text-[#1F5FCF] hover:bg-sky-50 disabled:opacity-60"
                >
                  <Navigation className="w-3 h-3" />
                  {tripGpsLoading ? 'Locating...' : 'Use GPS'}
                </button>
              </div>
              {tripGpsError && (
                <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  {tripGpsError}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    From County
                  </label>
                  <select
                    value={tripForm.origin_county}
                    onChange={(e) => applyTripRoutePatch({ origin_county: e.target.value })}
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                  >
                    {KENYA_COUNTIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    From Town / Stage
                  </label>
                  <LocationSearchSelect
                    value={tripForm.origin_town}
                    county={tripForm.origin_county}
                    onChange={(nextTown, matchedCounty) =>
                      applyTripRoutePatch({
                        origin_town: nextTown,
                        ...(matchedCounty && !tripForm.origin_county ? { origin_county: matchedCounty } : {}),
                      })
                    }
                    size="compact"
                    allowCustom
                    ariaLabel="From Town or Stage"
                    placeholder="Search origin town / stage..."
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    To County
                  </label>
                  <select
                    value={tripForm.destination_county}
                    onChange={(e) => applyTripRoutePatch({ destination_county: e.target.value })}
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                  >
                    {KENYA_COUNTIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Destination Market / Town
                  </label>
                  <LocationSearchSelect
                    value={tripForm.destination_town}
                    county={tripForm.destination_county}
                    onChange={(nextTown, matchedCounty) =>
                      applyTripRoutePatch({
                        destination_town: nextTown,
                        ...(matchedCounty && !tripForm.destination_county
                          ? { destination_county: matchedCounty }
                          : {}),
                      })
                    }
                    size="compact"
                    allowCustom
                    ariaLabel="Destination Market or Town"
                    placeholder="Search destination market..."
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Transport Mode
                  </label>
                  <select
                    value={tripForm.transport_mode}
                    onChange={(e) =>
                      applyTripRoutePatch({ transport_mode: e.target.value as TransportMode })
                    }
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                  >
                    <option value="matatu">Matatu / Stage</option>
                    <option value="bus">Highway Bus</option>
                    <option value="shuttle">14-Seater Shuttle</option>
                    <option value="sgr">Madaraka Express (SGR)</option>
                    <option value="boda">Boda Boda</option>
                    <option value="tuktuk">Tuk-Tuk</option>
                    <option value="walk">Walking (KES 0)</option>
                    <option value="personal_car">Personal Car Fuel</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    One-Way Fare (KES)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={tripForm.est_fare_kes}
                    onChange={(e) =>
                      setTripForm((s) => ({
                        ...s,
                        est_fare_kes: e.target.value,
                        fareOverridden: true,
                      }))
                    }
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold tabular-nums"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 min-h-[36px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tripForm.round_trip}
                    onChange={(e) => setTripForm((s) => ({ ...s, round_trip: e.target.checked }))}
                    className="rounded border-slate-300 text-[#1F5FCF]"
                  />
                  Round-Trip (×2 Fare)
                </label>
              </div>
              <p className="text-[11px] text-sky-900 font-medium tabular-nums">
                Estimated Transport Cash:{' '}
                <strong>
                  {formatKes(
                    Math.max(0, Math.round(Number(tripForm.est_fare_kes || 0) || 0)) *
                      (tripForm.round_trip ? 2 : 1)
                  )}
                </strong>
                {tripForm.fareOverridden && (
                  <button
                    type="button"
                    onClick={() => {
                      const est = estimateKenyaCorridorFare({
                        originCounty: tripForm.origin_county,
                        originTown: tripForm.origin_town,
                        destinationCounty: tripForm.destination_county,
                        destinationTown: tripForm.destination_town,
                        mode: tripForm.transport_mode,
                      });
                      setTripForm((s) => ({
                        ...s,
                        est_fare_kes: String(est.oneWayFareKes),
                        fareOverridden: false,
                      }));
                    }}
                    className="ml-2 underline text-[#1F5FCF]"
                  >
                    Reset to Kenya corridor estimate
                  </button>
                )}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Notes (Optional)
              </label>
              <input
                type="text"
                value={tripForm.notes}
                onChange={(e) => setTripForm((s) => ({ ...s, notes: e.target.value }))}
                placeholder="Shop names, luggage, or budget notes"
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTripForm((s) => ({ ...s, open: false, editId: null }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold"
              >
                {tripForm.editId ? 'Update Trip' : 'Save Trip'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Personal Plan / Note Modal */}
      {planForm.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleAddPlan}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Add Personal Plan / Event</h3>
              <button
                type="button"
                onClick={() => setPlanForm((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                What are you planning?
              </label>
              <input
                type="text"
                required
                value={planForm.title}
                onChange={(e) => setPlanForm((s) => ({ ...s, title: e.target.value }))}
                placeholder="e.g. Visit family, Dentist appointment, Pay rent"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={planForm.date}
                onChange={(e) => setPlanForm((s) => ({ ...s, date: e.target.value }))}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
              <textarea
                rows={3}
                value={planForm.notes}
                onChange={(e) => setPlanForm((s) => ({ ...s, notes: e.target.value }))}
                placeholder="Time, venue, details, or reminders..."
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPlanForm((s) => ({ ...s, open: false }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold"
              >
                Save Plan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Shopping Item Modal */}
      {itemForm.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleAddItem}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-5 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Add Product to Shop</h3>
              <button
                type="button"
                onClick={() => setItemForm((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Product</label>
              <ProductSearchPicker
                products={data.products}
                purchases={data.purchases}
                vendorListings={vendorListings}
                marketPrices={marketPrices}
                value={itemForm.product}
                required
                onChange={(name, match) =>
                  setItemForm((s) => ({
                    ...s,
                    product: name,
                    brand: match ? match.brand || s.brand : s.brand,
                    image_url: match ? match.image_url || s.image_url : s.image_url,
                  }))
                }
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Brand (Optional)
              </label>
              <input
                type="text"
                value={itemForm.brand}
                onChange={(e) => setItemForm((s) => ({ ...s, brand: e.target.value }))}
                placeholder="Optional brand preference"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <ProductPhotoField
              title={itemForm.product || 'Shopping Item'}
              department={
                data.products.find(
                  (pr) => pr.name.toLowerCase() === itemForm.product.trim().toLowerCase()
                )?.category
              }
              imageUrl={itemForm.image_url}
              resolvedFallbackUrl={resolveProductThumbnailUrl({
                product: itemForm.product,
                brand: itemForm.brand,
                unit: itemForm.unit,
                vendorListings,
                products: data.products,
                marketPrices,
                purchases: data.purchases,
              })}
              onChange={(url) => setItemForm((s) => ({ ...s, image_url: url }))}
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={itemForm.qty}
                  onChange={(e) => setItemForm((s) => ({ ...s, qty: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                <select
                  value={itemForm.unit}
                  onChange={(e) => setItemForm((s) => ({ ...s, unit: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-2 py-2 text-sm bg-white"
                >
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Est. Ksh</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={itemForm.estPrice}
                  onChange={(e) => setItemForm((s) => ({ ...s, estPrice: e.target.value }))}
                  placeholder="0"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Assign to Trip (Optional)
              </label>
              <select
                value={itemForm.tripId}
                onChange={(e) => setItemForm((s) => ({ ...s, tripId: e.target.value }))}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-2.5 py-2 text-sm bg-white"
              >
                <option value="">Unassigned</option>
                {data.trips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.date})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setItemForm((s) => ({ ...s, open: false }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold"
              >
                Add to List
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Convert Picked Items Modal with Community Market Share Options */}
      {convertModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleConvertPicked}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Convert {pickedCount} Picked Items
              </h3>
              <button
                type="button"
                onClick={() => setConvertModal((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Creates logged purchases using each item&apos;s quantity and estimated unit price.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Store / Market
              </label>
              <input
                type="text"
                value={convertModal.store}
                onChange={(e) => setConvertModal((s) => ({ ...s, store: e.target.value }))}
                placeholder="e.g. Naivas"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Date Bought</label>
              <input
                type="date"
                value={convertModal.date}
                onChange={(e) => setConvertModal((s) => ({ ...s, date: e.target.value }))}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>

            {onShareMarketPrice && (
              <div className="p-3 rounded-xl bg-[#F5F7FA] border border-slate-200 space-y-2">
                <p className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                  <Share2 className="w-3.5 h-3.5 text-[#1F5FCF]" />
                  Share Prices to Community Market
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
                      onClick={() => setConvertModal((s) => ({ ...s, shareChoice: opt.id }))}
                      className={`px-2 py-2 rounded-xl border text-xs font-semibold truncate ${
                        convertModal.shareChoice === opt.id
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

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConvertModal((s) => ({ ...s, open: false }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={convertModal.saving}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
              >
                {convertModal.saving ? 'Saving...' : 'Log Purchases'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Complete Trip Checkout Modal: Uncheck Unbought Items & Auto-Log Purchases */}
      {tripCompleteModal.open && tripCompleteModal.trip && (() => {
        const boughtRows = tripCompleteModal.entries.filter((r) => r.bought);
        const itemsSpendKes = Math.round(
          boughtRows.reduce(
            (sum, r) =>
              sum + Math.max(0.01, Number(r.qty) || 1) * Math.max(0, Number(r.unitPrice) || 0),
            0
          )
        );
        const fareAmount = tripCompleteModal.includeFare
          ? Math.max(0, Math.round(Number(tripCompleteModal.fareKes || 0) || 0))
          : 0;
        const totalTripSpendKes = itemsSpendKes + fareAmount;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-3 sm:p-5">
            <form
              onSubmit={handleCompleteTripSubmit}
              className="w-full max-w-4xl bg-white rounded-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                    Complete Trip &amp; Record Log
                  </p>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
                    {tripCompleteModal.trip.title}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Uncheck any items you didn&apos;t buy. Checked items automatically record as Purchases with their stores and prices.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setTripCompleteModal((s) => ({ ...s, open: false, trip: null }))
                  }
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Default Store / Market (if item store blank)
                    </label>
                    <input
                      type="text"
                      value={tripCompleteModal.defaultStore}
                      onChange={(e) =>
                        setTripCompleteModal((s) => ({ ...s, defaultStore: e.target.value }))
                      }
                      placeholder="e.g. Naivas Westlands"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Trip Date
                    </label>
                    <input
                      type="date"
                      value={tripCompleteModal.date}
                      onChange={(e) =>
                        setTripCompleteModal((s) => ({ ...s, date: e.target.value }))
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800">
                      Products Added to Trip ({boughtRows.length}/{tripCompleteModal.entries.length} selected)
                    </span>
                    <span className="text-slate-500">
                      Verify store, quantity, unit price, and subtotal before logging
                    </span>
                  </div>
                  <div className="min-h-[220px] max-h-[44vh] overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/60">
                    {tripCompleteModal.entries.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">
                        No items assigned to this trip. You can still record transport fare or close the trip.
                      </p>
                    ) : (
                      tripCompleteModal.entries.map((row, idx) => {
                        const rowSubtotal = Math.round(
                          Math.max(0.01, Number(row.qty) || 1) *
                            Math.max(0, Number(row.unitPrice) || 0)
                        );
                        const matchedCat = data.products.find(
                          (pr) => pr.name === row.item.product
                        )?.category;
                        const rowThumb = resolveProductThumbnailUrl({
                          product: row.item.product,
                          brand: row.item.brand,
                          imageUrl: row.item.image_url,
                          vendorListingId: row.item.vendor_listing_id,
                          vendorListings,
                          products: data.products,
                          marketPrices,
                          purchases: data.purchases,
                        });
                        return (
                          <div
                            key={row.item.id}
                            className={`p-3.5 space-y-2.5 transition-colors ${
                              row.bought ? 'bg-white' : 'bg-slate-100/80 opacity-65'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                                <input
                                  type="checkbox"
                                  checked={row.bought}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setTripCompleteModal((s) => ({
                                      ...s,
                                      entries: s.entries.map((en, i) =>
                                        i === idx ? { ...en, bought: checked } : en
                                      ),
                                    }));
                                  }}
                                  className="mt-2 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                />
                                <ProductThumbnail
                                  title={row.item.product}
                                  department={matchedCat}
                                  imageUrl={rowThumb}
                                  size="sm"
                                />
                                <div className="min-w-0 flex-1">
                                  <p
                                    className={`text-sm font-semibold ${
                                      row.bought ? 'text-slate-900' : 'line-through text-slate-500'
                                    }`}
                                  >
                                    {row.item.product}
                                    {row.item.brand ? (
                                      <span className="font-normal text-slate-500">
                                        {' '}
                                        · {row.item.brand}
                                      </span>
                                    ) : null}
                                  </p>
                                  <p className="text-[11px] text-slate-500 mt-0.5">
                                    {row.bought ? 'Will log to Purchases' : 'Kept on shopping checklist'}
                                    {row.item.preferred_shop ? ` · Vendor: ${row.item.preferred_shop}` : ''}
                                    {row.item.specs_note ? ` · ${row.item.specs_note}` : ''}
                                  </p>
                                </div>
                              </label>
                              <div className="text-right shrink-0">
                                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                                  {formatKes(rowSubtotal)}
                                </span>
                                <p className="text-[10px] text-slate-500 tabular-nums">
                                  {row.qty || 1} {row.item.unit || 'unit(s)'}
                                </p>
                              </div>
                            </div>

                            {row.bought && (
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pl-7">
                                <div>
                                  <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                    Qty ({row.item.unit})
                                  </label>
                                  <input
                                    type="number"
                                    step="any"
                                    min="0.01"
                                    value={row.qty}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setTripCompleteModal((s) => ({
                                        ...s,
                                        entries: s.entries.map((en, i) =>
                                          i === idx ? { ...en, qty: val } : en
                                        ),
                                      }));
                                    }}
                                    className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 text-xs font-mono"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                    Unit Price (KES)
                                  </label>
                                  <input
                                    type="number"
                                    step="any"
                                    min="0"
                                    value={row.unitPrice}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setTripCompleteModal((s) => ({
                                        ...s,
                                        entries: s.entries.map((en, i) =>
                                          i === idx ? { ...en, unitPrice: val } : en
                                        ),
                                      }));
                                    }}
                                    className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 text-xs font-mono"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                    Store Name
                                  </label>
                                  <input
                                    type="text"
                                    value={row.store}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setTripCompleteModal((s) => ({
                                        ...s,
                                        entries: s.entries.map((en, i) =>
                                          i === idx ? { ...en, store: val } : en
                                        ),
                                      }));
                                    }}
                                    placeholder={tripCompleteModal.defaultStore || 'Store'}
                                    className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 text-xs"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tripCompleteModal.includeFare}
                        onChange={(e) =>
                          setTripCompleteModal((s) => ({ ...s, includeFare: e.target.checked }))
                        }
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      Log transport fare as purchase
                    </label>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-slate-600">Fare (KES):</span>
                      <input
                        type="number"
                        min="0"
                        step="10"
                        disabled={!tripCompleteModal.includeFare}
                        value={tripCompleteModal.fareKes}
                        onChange={(e) =>
                          setTripCompleteModal((s) => ({ ...s, fareKes: e.target.value }))
                        }
                        className="w-24 min-h-[32px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-mono font-bold disabled:opacity-50"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-emerald-200/80 text-xs tabular-nums">
                    <span className="text-slate-700">
                      Bought: <strong>{boughtRows.length}</strong>/{tripCompleteModal.entries.length}{' '}
                      items ({formatKes(itemsSpendKes)})
                    </span>
                    <strong className="text-sm text-emerald-900">
                      Total Logged: {formatKes(totalTripSpendKes)}
                    </strong>
                  </div>
                </div>

                {onShareMarketPrice && boughtRows.length > 0 && (
                  <div className="p-3 rounded-xl bg-[#F5F7FA] border border-slate-200 space-y-2">
                    <p className="text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1.5">
                      <Share2 className="w-3.5 h-3.5 text-[#1F5FCF]" />
                      Optionally Share Item Prices to Community Market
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
                          onClick={() =>
                            setTripCompleteModal((s) => ({ ...s, shareChoice: opt.id }))
                          }
                          className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold truncate ${
                            tripCompleteModal.shareChoice === opt.id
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

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/80 flex justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setTripCompleteModal((s) => ({ ...s, open: false, trip: null }))
                  }
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={tripCompleteModal.saving}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 min-h-[40px]"
                >
                  {tripCompleteModal.saving
                    ? 'Recording...'
                    : `Complete Trip & Log (${boughtRows.length})`}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
};

