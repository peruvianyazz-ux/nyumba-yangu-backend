import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Bus,
  Calculator,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  CreditCard,
  CalendarDays,
  ExternalLink,
  Flag,
  Lock,
  MapPin,
  MoreHorizontal,
  Megaphone,
  MessageCircle,
  Navigation,
  PauseCircle,
  Pencil,
  Phone,
  PlayCircle,
  Plus,
  ScanBarcode,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Store,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { MALL_RESTORE_SUBTAB_EVENT, notifyMallSubTabChange } from '../lib/mallNavStack.ts';
import { SearchWidget } from './ui/SearchWidget.tsx';
import {
  canShopperSeeFullPrice,
  formatDisplayDate,
  formatKes,
  formatMoney,
  formatQty,
  getStockAvailabilityBadge,
  isAdLive,
  mergeVerifiedCatalogItem,
  sortLiveAds,
  todayIsoDate,
} from '../shared/summaryCore.ts';
import { kesToMinor, minorToKes } from '../shared/priceIntelligence/engine.ts';
import type {
  BasketDemandItemV2,
  BasketOptimizeResponseV2,
  BasketPlanOptionV2,
} from '../shared/priceIntelligence/types.ts';
import { fetchPriceAlerts, runBasketOptimizeV2 } from '../lib/priceIntelligenceApi.ts';
import { UNITS } from '../shared/syncCore.ts';
import { api, clearCatalogCache } from '../lib/api.ts';
import {
  getCatalogUniverseStats,
  searchKenyaCatalog500k,
} from '../shared/kenyaCatalog500k.ts';
import {
  KENYA_COUNTIES,
  detectBrowserKenyanLocation,
  estimateDistanceBetweenLocationsKm,
  locationMatchScore,
  townsForCounty,
  type ConsumerLocationPreference,
} from '../shared/kenyaLocations.ts';
import { estimateKenyaCorridorFare, searchKenyaRoutes } from '../shared/kenyaTransportRoutes.ts';
import type {
  BasketTripDemandItem,
  CatalogSearchResponse,
  LocalEvent,
  MarketPriceEntry,
  Product,
  Purchase,
  ShoppingItem,
  ShoppingTrip,
  SponsoredAd,
  SponsoredAdStatus,
  TransportMode,
  VendorListing,
} from '../shared/types.ts';
import {
  MARKETPLACE_DEPARTMENTS,
  mapRawDepartment,
  useExtraKenyanCatalog,
  type MarketplaceDepartment,
} from '../lib/extraCatalog.ts';
import { BUSINESS_VERTICALS, formatCustomFieldBadges, getBusinessVertical } from '../shared/businessVerticals.ts';
import { getProductVisual } from '../lib/productVisuals.ts';
import { BarcodeComparisonSheet } from './BarcodeComparisonSheet.tsx';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { CategoryPickerButton } from './CategoryPickerButton.tsx';
import { BusinessCategoryIllustration } from './ui/BusinessCategoryIllustration.tsx';
import { EventsSection } from './EventsSection.tsx';
import { LocationSearchSelect } from './LocationSearchSelect.tsx';
import { ProductSearchPicker } from './ProductSearchPicker.tsx';
import {
  ProductPhotoField,
  ProductStudioImage,
  ProductThumbnail,
  resolveProductThumbnailUrl,
} from './ProductThumbnail.tsx';
import { SponsoredAdBanner } from './SponsoredAdBanner.tsx';
import { SponsoredSlotStrip } from './adMarketplace/SponsoredSlotStrip.tsx';
import { StoreAvatar } from './StoreIconPicker.tsx';
import { BasketOptimizerV2Panel } from './priceIntelligence/BasketOptimizerV2Panel.tsx';
import { PriceAlertsPanel } from './priceIntelligence/PriceAlertsPanel.tsx';
import { PriceHistoryAndFreshnessCard } from './priceIntelligence/PriceHistoryAndFreshnessCard.tsx';
import { VISUAL_BANNERS, MALL_CAMPAIGN_BANNERS } from '../lib/visualAssets.ts';

type MarketSubTab = 'landing' | 'market' | 'share' | 'vendors' | 'promotions' | 'events' | 'food';
const CATALOG_PAGE_SIZE = 40;

function safeExternalLink(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function chunkGridRows<T>(items: T[], size = 6): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

interface MarketPricesViewProps {
  prices: MarketPriceEntry[];
  vendorListings: VendorListing[];
  ads: SponsoredAd[];
  events?: LocalEvent[];
  token?: string | null;
  userUid?: string;
  trips?: ShoppingTrip[];
  products: Product[];
  purchases: Purchase[];
  plannerItems: ShoppingItem[];
  username: string;
  isAdmin: boolean;
  consumerLocation?: ConsumerLocationPreference | null;
  onChangeConsumerLocation?: (loc: ConsumerLocationPreference | null) => void;
  onOpenPlanner?: () => void;
  onEventsUpdated?: (next: LocalEvent[]) => void;
  onAddToTrip?: (
    tripId: string,
    item: {
      product: string;
      brand?: string;
      unit: string;
      est_price: number;
      qty: number;
      preferred_shop?: string;
      vendor_listing_id?: string;
      specs_note?: string;
      destination_county?: string;
      destination_town?: string;
      image_url?: string;
    }
  ) => void;
  onSharePrice: (payload: {
    product: string;
    brand?: string;
    barcode?: string;
    qty: number;
    unit: string;
    store: string;
    price: number;
    anonymous: boolean;
    date?: string;
    entry_type?: 'purchase' | 'subscription';
    county?: string;
    department?: string;
    image_url?: string;
  }) => Promise<void>;
  onUpdatePrice?: (payload: {
    id: string;
    product: string;
    brand?: string;
    qty: number;
    unit: string;
    store: string;
    price: number;
    anonymous: boolean;
    date?: string;
    image_url?: string;
  }) => Promise<void>;
  onDeletePrice: (id: string, reason?: string) => Promise<void>;
  onReportPrice?: (id: string, reason: string) => Promise<void>;
  onMessageUser?: (
    targetUid: string,
    targetUsername: string,
    topic?: string,
    meta?: { shop_name?: string; icon?: string; role?: 'consumer' | 'vendor' | 'admin' }
  ) => void;
  onSaveAd: (ad: Record<string, unknown>) => Promise<void>;
  onToggleAd: (id: string) => Promise<void>;
  onModerateAd?: (id: string, status: SponsoredAdStatus) => Promise<void>;
  onDeleteAd: (id: string) => Promise<void>;
}

const MODERATION_REASONS = [
  'Promotional / Spam',
  'False or Misleading Price',
  'Inappropriate Content',
  'Duplicate / Off-Topic',
] as const;

const REPORT_REASONS = [
  'False or Misleading Price',
  'Contains Personal Info / Phone Number',
  'Spam or Advertising',
  'Inappropriate Content',
] as const;

export const MarketPricesView: React.FC<MarketPricesViewProps> = ({
  prices,
  vendorListings,
  ads,
  events = [],
  token = null,
  userUid,
  trips = [],
  products,
  purchases,
  plannerItems,
  username,
  isAdmin,
  consumerLocation = null,
  onChangeConsumerLocation,
  onOpenPlanner,
  onEventsUpdated,
  onAddToTrip,
  onSharePrice,
  onUpdatePrice,
  onDeletePrice,
  onReportPrice,
  onMessageUser,
  onSaveAd,
  onToggleAd,
  onModerateAd,
  onDeleteAd,
}) => {
  const [subTab, setSubTabState] = useState<MarketSubTab>('landing');
  const setSubTab = (next: MarketSubTab) => {
    setSubTabState(next);
    notifyMallSubTabChange(next);
  };
  const setCatalogMode = (mode: 'estimates' | 'published') => {
    setSubTabState('market');
    setCrowdOnly(mode === 'published');
    notifyMallSubTabChange(mode === 'published' ? 'market:user-published' : 'market:estimates');
  };
  useEffect(() => {
    const onRestore = (ev: Event) => {
      const next = (ev as CustomEvent<string>).detail;
      if (next === 'market:user-published') {
        setSubTabState('market');
        setCrowdOnly(true);
        return;
      }
      if (next === 'market:estimates') {
        setSubTabState('market');
        setCrowdOnly(false);
        return;
      }
      if (next === 'landing' || next === 'market' || next === 'share' || next === 'vendors' || next === 'promotions' || next === 'events' || next === 'food') {
        setSubTabState(next);
      }
    };
    window.addEventListener(MALL_RESTORE_SUBTAB_EVENT, onRestore);
    return () => window.removeEventListener(MALL_RESTORE_SUBTAB_EVENT, onRestore);
  }, []);
  const [businessTypeMenuOpen, setBusinessTypeMenuOpen] = useState(false);
  const businessTypeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [search, setSearch] = useState('');
  const [exploreSearch, setExploreSearch] = useState('');
  const [department, setDepartment] = useState<MarketplaceDepartment>('All');
  const [crowdOnly, setCrowdOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [vendorSearch, setVendorSearch] = useState('');
  const [vendorDealsOnly, setVendorDealsOnly] = useState(false);
  const [vendorSortBy, setVendorSortBy] = useState<
    'recommended' | 'lowest_price' | 'biggest_discount' | 'nearest_store'
  >('recommended');
  const [quickViewListing, setQuickViewListing] = useState<VendorListing | null>(null);
  const [countyFilter, setCountyFilter] = useState('All');
  const [townFilter, setTownFilter] = useState('');
  const [locScope, setLocScope] = useState<'near_me' | 'county_only' | 'all_kenya'>(() =>
    consumerLocation ? 'near_me' : 'all_kenya'
  );
  const [gpsRadiusKm, setGpsRadiusKm] = useState<10 | 25 | 50 | 0>(25);
  const [manualLocOpen, setManualLocOpen] = useState(false);
  const [manualCounty, setManualCounty] = useState(consumerLocation?.county || 'Nairobi');
  const [manualTown, setManualTown] = useState(
    consumerLocation?.town || townsForCounty(consumerLocation?.county || 'Nairobi')[0] || 'Nairobi CBD'
  );
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [selectedTripId, setSelectedTripId] = useState('');
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerTarget, setScannerTarget] = useState<'radar' | 'share' | 'verify'>('radar');
  const [catalogRefreshSeq, setCatalogRefreshSeq] = useState(0);
  const [promoSearch, setPromoSearch] = useState('');
  const [verifyModal, setVerifyModal] = useState<{
    open: boolean;
    product: string;
    brand: string;
    barcode: string;
    unit: string;
    store: string;
    price: string;
    department: string;
    county: string;
    image_url: string;
    also_share_crowd: boolean;
    saving: boolean;
    error: string;
    success: string;
  }>({
    open: false,
    product: '',
    brand: '',
    barcode: '',
    unit: 'unit(s)',
    store: '',
    price: '',
    department: 'Shopping',
    county: consumerLocation?.county || '',
    image_url: '',
    also_share_crowd: true,
    saving: false,
    error: '',
    success: '',
  });
  const [radarState, setRadarState] = useState<{
    open: boolean;
    barcode?: string;
    queryName?: string;
    brand?: string;
    unit?: string;
  }>({ open: false });
  const { items: extraCatalog, loading: extraCatalogLoading } = useExtraKenyanCatalog();
  const [routeOriginCounty, setRouteOriginCounty] = useState(consumerLocation?.county || 'Nairobi');
  const [routeOriginTown, setRouteOriginTown] = useState(
    consumerLocation?.town || townsForCounty(consumerLocation?.county || 'Nairobi')[0] || 'Nairobi CBD'
  );
  const [routeDestCounty, setRouteDestCounty] = useState('Mombasa');
  const [routeDestTown, setRouteDestTown] = useState('Mombasa CBD');
  const [routeMode, setRouteMode] = useState<TransportMode | ''>('');

  const universeStats = useMemo(() => getCatalogUniverseStats(), []);
  const [catalogSearchRes, setCatalogSearchRes] = useState<CatalogSearchResponse>(() =>
    searchKenyaCatalog500k({ page: 1, limit: CATALOG_PAGE_SIZE })
  );
  const [catalogFetching, setCatalogFetching] = useState(false);

  const openTrips = useMemo(() => trips.filter((t) => !t.done), [trips]);
  const defaultTripId = useMemo(() => {
    if (selectedTripId && openTrips.some((t) => t.id === selectedTripId)) {
      return selectedTripId;
    }
    return openTrips[0]?.id || '';
  }, [selectedTripId, openTrips]);
  const activeTripItemCount = useMemo(
    () => plannerItems.filter((i) => !i.picked).length,
    [plannerItems]
  );

  const [basketOptimizerOpen, setBasketOptimizerOpen] = useState(false);
  const [basketOptimizing, setBasketOptimizing] = useState(false);
  const [basketCustomItemsText, setBasketCustomItemsText] = useState('');
  const [basketTransportMode, setBasketTransportMode] = useState<TransportMode>('matatu');
  const [basketResult, setBasketResult] = useState<BasketOptimizeResponseV2 | null>(null);
  const [basketError, setBasketError] = useState('');
  const [priceAlertsOpen, setPriceAlertsOpen] = useState(false);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);

  useEffect(() => {
    void fetchPriceAlerts(token)
      .then((res) => setUnreadAlertsCount(res.unread_count || 0))
      .catch(() => undefined);
  }, [token]);

  useEffect(() => {
    if (subTab !== 'market' && subTab !== 'promotions') return;
    const targetId = subTab === 'promotions' ? 'market-prices-promotions' : 'market-prices-market';
    document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [subTab]);

  const effectiveCatalogCounty =
    countyFilter !== 'All'
      ? countyFilter
      : locScope === 'county_only' && consumerLocation?.county
        ? consumerLocation.county
        : undefined;

  useEffect(() => {
    if (consumerLocation) {
      setManualCounty(consumerLocation.county);
      setManualTown(consumerLocation.town || townsForCounty(consumerLocation.county)[0] || '');
      setRouteOriginCounty(consumerLocation.county);
      setRouteOriginTown(consumerLocation.town || townsForCounty(consumerLocation.county)[0] || '');
    }
  }, [consumerLocation]);

  useEffect(() => {
    if (!quickViewListing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQuickViewListing(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickViewListing]);

  const handleUseGpsLocation = async () => {
    setGpsError('');
    setGpsLoading(true);
    try {
      const detected = await detectBrowserKenyanLocation();
      const pref: ConsumerLocationPreference = {
        county: detected.county,
        town: detected.town,
        source: 'gps',
        updatedAt: new Date().toISOString(),
        lat: detected.lat,
        lng: detected.lng,
      };
      onChangeConsumerLocation?.(pref);
      setRouteOriginCounty(detected.county);
      setRouteOriginTown(detected.town);
      setLocScope('near_me');
      setGpsRadiusKm(25);
      setManualLocOpen(false);
    } catch (err) {
      setGpsError(
        err instanceof Error
          ? err.message
          : 'Location permission denied or unavailable. Choose your County & Town manually.'
      );
      setManualLocOpen(true);
    } finally {
      setGpsLoading(false);
    }
  };

  const handleSaveManualLocation = () => {
    setGpsError('');
    const pref: ConsumerLocationPreference = {
      county: manualCounty,
      town: manualTown || townsForCounty(manualCounty)[0] || '',
      source: 'manual',
      updatedAt: new Date().toISOString(),
    };
    onChangeConsumerLocation?.(pref);
    setLocScope('near_me');
    setGpsRadiusKm(25);
    setManualLocOpen(false);
  };

  const triggerQuickAddToTrip = (
    key: string,
    item: {
      product: string;
      brand?: string;
      unit: string;
      est_price: number;
      qty: number;
      preferred_shop?: string;
      vendor_listing_id?: string;
      specs_note?: string;
      destination_county?: string;
      destination_town?: string;
      image_url?: string;
    }
  ) => {
    if (!onAddToTrip) return;
    onAddToTrip(defaultTripId, item);
    if (item.vendor_listing_id) {
      const matchedListing = vendorListings.find((v) => v.id === item.vendor_listing_id);
      void api.trackMarketSignal(token, {
        kind: 'trip_add',
        vendor_uid: matchedListing?.vendor_uid,
        product: item.product,
        county: item.destination_county || consumerLocation?.county,
        town: item.destination_town || consumerLocation?.town,
      });
    }
    setJustAddedKey(key);
    window.setTimeout(() => {
      setJustAddedKey((cur) => (cur === key ? null : cur));
    }, 1800);
  };

  const buildDemandItemsForOptimizer = (customOverrideText?: string): BasketTripDemandItem[] => {
    const rawCustom = (customOverrideText !== undefined ? customOverrideText : basketCustomItemsText)
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawCustom.length > 0) {
      return rawCustom.map((line, idx) => {
        const matchQty = line.match(/^(.*?)\s*[x*]\s*(\d+(?:\.\d+)?)$/i);
        const product = matchQty ? matchQty[1].trim() : line;
        const qty = matchQty ? Math.max(1, Number(matchQty[2] || 1)) : 1;
        return {
          id: `custom_${idx}`,
          product,
          qty,
        };
      });
    }
    const tripSpecific = defaultTripId
      ? plannerItems.filter((i) => !i.picked && i.trip_id === defaultTripId)
      : [];
    const sourceItems =
      tripSpecific.length > 0 ? tripSpecific : plannerItems.filter((i) => !i.picked);
    return sourceItems.map((it) => ({
      id: it.id,
      product: it.product,
      brand: it.brand,
      qty: Math.max(1, Number(it.qty || 1)),
      unit: it.unit,
      est_price: Number(it.est_price || 0) || undefined,
    }));
  };

  const handleRunBasketOptimizer = async (customOverrideText?: string) => {
    const demand = buildDemandItemsForOptimizer(customOverrideText);
    setBasketError('');
    if (demand.length === 0) {
      setBasketResult(null);
      setBasketError(
        'Your active shopping list has no pending items yet. Enter items below (one per line) to compare single-store vs 2-store splits.'
      );
      return;
    }
    setBasketOptimizing(true);
    try {
      const maxDist = gpsRadiusKm > 0 ? gpsRadiusKm : 100;
      const itemsV2: BasketDemandItemV2[] = demand.map((d, idx) => ({
        id: d.id || `item_${idx + 1}`,
        product: d.product,
        brand: d.brand,
        unit: d.unit,
        qty: d.qty,
        baseline_unit_price_minor: d.est_price ? kesToMinor(d.est_price) : null,
        allow_substitutes: true,
      }));
      const res = await runBasketOptimizeV2({
        token,
        items: itemsV2,
        origin: consumerLocation
          ? { county: consumerLocation.county, town: consumerLocation.town }
          : { county: 'Nairobi', town: 'Nairobi CBD' },
        transport_mode: basketTransportMode,
        max_distance_km: maxDist,
        fallbackContext: { vendorListings, ads },
      });
      setBasketResult(res);
    } catch (err) {
      setBasketError(err instanceof Error ? err.message : 'Unable to optimize basket right now');
    } finally {
      setBasketOptimizing(false);
    }
  };

  const handleApplyBasketOptionToTrip = (option: BasketPlanOptionV2) => {
    if (!onAddToTrip) return;
    option.lines.forEach((line, idx) => {
      const matchedListing = vendorListings.find((v) => v.id === line.matched_listing_id);
      onAddToTrip(defaultTripId, {
        product: line.matched_product || line.demand_product,
        brand: matchedListing?.brand,
        unit: line.unit || 'unit(s)',
        est_price: minorToKes(line.unit_price_minor),
        qty: line.qty,
        preferred_shop: matchedListing?.shop_name || line.shop_name || option.primary_shop_name,
        vendor_listing_id: line.matched_listing_id,
        destination_county: matchedListing?.county || line.county || option.primary_county,
        destination_town: matchedListing?.town || line.town || option.primary_town,
        image_url: matchedListing?.image_url,
      });
      if (idx === 0) {
        setJustAddedKey(`opt_${option.rank}`);
      }
    });
    setBasketOptimizerOpen(false);
  };

  useEffect(() => {
    const activeQuery = (subTab === 'vendors' ? vendorSearch : subTab === 'promotions' ? promoSearch : search).trim();
    if (activeQuery.length < 3) return;
    const timer = window.setTimeout(() => {
      void api.trackMarketSignal(token, {
        kind: 'search',
        query: activeQuery,
        county: countyFilter !== 'All' ? countyFilter : consumerLocation?.county,
        town: consumerLocation?.town,
      });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [search, vendorSearch, promoSearch, subTab, countyFilter, consumerLocation?.county, consumerLocation?.town, token]);

  useEffect(() => {
    if (crowdOnly || subTab !== 'market') return;
    let cancelled = false;
    const immediate = searchKenyaCatalog500k({
      q: search,
      department,
      county: effectiveCatalogCounty,
      page,
      limit: CATALOG_PAGE_SIZE,
    });
    setCatalogSearchRes(immediate);

    const timer = window.setTimeout(async () => {
      setCatalogFetching(true);
      try {
        const res = await api.searchCatalog({
          q: search.trim() || undefined,
          department: department === 'All' ? undefined : department,
          county: effectiveCatalogCounty,
          page,
          limit: CATALOG_PAGE_SIZE,
        });
        if (!cancelled && res && Array.isArray(res.items)) {
          setCatalogSearchRes(res);
        }
      } catch {
        // Offline / fallback already rendered via searchKenyaCatalog500k
      } finally {
        if (!cancelled) setCatalogFetching(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, department, effectiveCatalogCounty, page, crowdOnly, subTab, catalogRefreshSeq]);

  // Share tab state: selectable planner picked items + recent logged purchases + manual entry
  const pickedPlannerCandidates = useMemo(
    () =>
      plannerItems
        .filter((i) => i.picked && (i.est_price || 0) > 0)
        .map((i) => ({
          key: `plan:${i.id}`,
          source: 'Planner (Done)',
          product: i.product,
          brand: i.brand || '',
          qty: i.qty || 1,
          unit: i.unit || 'unit(s)',
          store: '',
          price: i.est_price || 0,
          date: todayIsoDate(),
          image_url: i.image_url || '',
        })),
    [plannerItems]
  );

  const loggedPurchaseCandidates = useMemo(
    () =>
      purchases.slice(0, 30).map((p) => ({
        key: `pur:${p.id}`,
        source: 'Logged Purchase',
        product: p.product,
        brand: p.brand || '',
        qty: p.qty || 1,
        unit: p.unit || 'unit(s)',
        store: p.store || '',
        price: p.unit_price || 0,
        date: p.bought || todayIsoDate(),
        image_url: p.image_url || '',
      })),
    [purchases]
  );

  const shareCandidates = useMemo(
    () => [...pickedPlannerCandidates, ...loggedPurchaseCandidates],
    [pickedPlannerCandidates, loggedPurchaseCandidates]
  );

  const [selectedCandidateKeys, setSelectedCandidateKeys] = useState<Set<string>>(new Set());
  const [candidateStores, setCandidateStores] = useState<Record<string, string>>({});
  const [bulkShareAnonymous, setBulkShareAnonymous] = useState(false);
  const [bulkSharing, setBulkSharing] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState('');

  const [shareForm, setShareForm] = useState({
    product: '',
    brand: '',
    barcode: '',
    qty: '1',
    unit: 'unit(s)',
    store: '',
    price: '',
    anonymous: false,
    date: todayIsoDate(),
    image_url: '',
    error: '',
    saving: false,
    success: '',
  });

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editPriceEntry, setEditPriceEntry] = useState<{
    id: string;
    product: string;
    brand: string;
    qty: string;
    unit: string;
    store: string;
    price: string;
    anonymous: boolean;
    date: string;
    image_url: string;
    saving: boolean;
    error: string;
  } | null>(null);

  const [modModal, setModModal] = useState<{
    entry: MarketPriceEntry | null;
    reasonPreset: string;
    customNote: string;
    saving: boolean;
    error: string;
  }>({
    entry: null,
    reasonPreset: MODERATION_REASONS[0],
    customNote: '',
    saving: false,
    error: '',
  });

  const [reportModal, setReportModal] = useState<{
    entry: MarketPriceEntry | null;
    reasonPreset: string;
    customNote: string;
    saving: boolean;
    error: string;
  }>({
    entry: null,
    reasonPreset: REPORT_REASONS[0],
    customNote: '',
    saving: false,
    error: '',
  });

  const [adsModalOpen, setAdsModalOpen] = useState(false);
  const [adForm, setAdForm] = useState({
    id: '',
    title: '',
    description: '',
    sponsor: '',
    link_url: '',
    image_url: '',
    active: true,
    saving: false,
    error: '',
  });

  const productCatMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const pr of products) {
      map.set(pr.name.toLowerCase(), pr.category);
    }
    return map;
  }, [products]);

  const filteredPrices = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = prices.filter((p) => {
      const cat = productCatMap.get(p.product.toLowerCase());
      const dept = mapRawDepartment(cat, p.product);
      if (department !== 'All' && dept !== department) return false;
      if (countyFilter !== 'All') {
        const hay = `${p.store} ${p.product} ${p.brand || ''}`.toLowerCase();
        if (!hay.includes(countyFilter.toLowerCase())) return false;
      }
      if (locScope === 'county_only' && consumerLocation?.county && countyFilter === 'All') {
        if (
          locationMatchScore(
            [p.store, p.product, p.brand || ''],
            consumerLocation.county,
            consumerLocation.town
          ) === 0
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        p.product.toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        p.store.toLowerCase().includes(q) ||
        p.display_name.toLowerCase().includes(q)
      );
    });
    if (locScope === 'near_me' && consumerLocation?.county) {
      return [...matched].sort((a, b) => {
        const sa = locationMatchScore(
          [a.store, a.product, a.brand || ''],
          consumerLocation.county,
          consumerLocation.town
        );
        const sb = locationMatchScore(
          [b.store, b.product, b.brand || ''],
          consumerLocation.county,
          consumerLocation.town
        );
        return sb - sa;
      });
    }
    return matched;
  }, [prices, search, department, productCatMap, countyFilter, locScope, consumerLocation]);

  type DirectoryCatalogRow = {
    id: string;
    name: string;
    department: Exclude<MarketplaceDepartment, 'All'>;
    brand: string;
    barcode?: string;
    unit: string;
    specs?: string;
    ref_price: number | null;
    store_hint: string;
    county?: string;
    is_new?: boolean;
    image_url?: string;
    verified?: boolean;
    verified_price?: number;
    verified_source?: 'business' | 'barcode' | 'crowd';
    verified_count?: number;
    verified_store?: string;
    verified_county?: string;
    verified_updated?: string;
  };

  const departmentCounts = useMemo(() => {
    const counts = { All: universeStats.total + prices.length } as Record<MarketplaceDepartment, number>;
    for (const v of BUSINESS_VERTICALS) {
      const k = v.id as MarketplaceDepartment;
      counts[k] = (catalogSearchRes.department_counts?.[v.id] ?? universeStats.departmentCounts[v.id] ?? 0);
    }
    for (const p of prices) {
      const dept = mapRawDepartment(productCatMap.get(p.product.toLowerCase()), p.product);
      counts[dept] = (counts[dept] || 0) + 1;
    }
    return counts;
  }, [prices, productCatMap, catalogSearchRes.department_counts, universeStats]);

  const paginatedCatalogRows = useMemo<DirectoryCatalogRow[]>(() => {
    if (crowdOnly) return [];
    const list: DirectoryCatalogRow[] = [];
    const seen = new Set<string>();
    const q = search.trim().toLowerCase();

    // 1. Live newly logged / scanned items on page 1 (from vendor shelves & verified barcode shares)
    if (page === 1) {
      for (const v of vendorListings) {
        const dept = mapRawDepartment(v.business_type || v.category, v.product);
        if (department !== 'All' && dept !== department) continue;
        if (countyFilter !== 'All' && v.county !== countyFilter) continue;
        if (q && !`${v.product} ${v.brand || ''} ${v.barcode || ''} ${v.shop_name} ${v.town}`.toLowerCase().includes(q)) {
          continue;
        }
        const priceVis = canShopperSeeFullPrice(v, consumerLocation);
        if (!priceVis.visible && !v.promo_price) continue;
        const key = `${v.product.trim().toLowerCase()}|${(v.brand || '').toLowerCase()}|${v.unit}`;
        if (!v.product.trim() || seen.has(key)) continue;
        seen.add(key);
        const livePrice = v.promo_price && v.promo_price > 0 ? v.promo_price : v.price;
        list.push({
          id: `vdir:${v.id}`,
          name: v.product,
          department: dept,
          brand: v.brand || '',
          ...(v.barcode ? { barcode: v.barcode } : {}),
          unit: v.unit || 'unit(s)',
          ...(v.specs ? { specs: v.specs } : {}),
          ref_price: livePrice,
          store_hint: `${v.shop_name} · ${v.town}`,
          county: v.county,
          is_new: true,
          ...(v.image_url ? { image_url: v.image_url } : {}),
          verified: true,
          verified_price: livePrice,
          verified_source: 'business',
          verified_count: 1,
          verified_store: v.shop_name,
          verified_county: v.county,
          verified_updated: v.updated ? v.updated.slice(0, 10) : todayIsoDate(),
        });
        if (list.length >= 6) break;
      }

      for (const mp of prices) {
        if (!mp.barcode && !mp.verified) continue;
        const dept = mapRawDepartment(productCatMap.get(mp.product.toLowerCase()), mp.product);
        if (department !== 'All' && dept !== department) continue;
        if (q && !`${mp.product} ${mp.brand || ''} ${mp.barcode || ''} ${mp.store}`.toLowerCase().includes(q)) {
          continue;
        }
        const key = `${mp.product.trim().toLowerCase()}|${(mp.brand || '').toLowerCase()}|${mp.unit || 'unit(s)'}`;
        if (!mp.product.trim() || seen.has(key)) continue;
        seen.add(key);
        list.push({
          id: `mpdir:${mp.id}`,
          name: mp.product,
          department: dept,
          brand: mp.brand || '',
          ...(mp.barcode ? { barcode: mp.barcode } : {}),
          unit: mp.unit || 'unit(s)',
          ref_price: mp.price,
          store_hint: mp.store,
          is_new: true,
          ...(mp.image_url ? { image_url: mp.image_url } : {}),
          verified: true,
          verified_price: mp.price,
          verified_source: mp.barcode ? 'barcode' : 'crowd',
          verified_count: 1,
          verified_store: mp.store,
          verified_updated: mp.date || todayIsoDate(),
        });
        if (list.length >= 10) break;
      }
    }

    // 2. Catalog items enriched with live verified store/barcode/crowd updates
    for (const rawItem of catalogSearchRes.items) {
      const item = mergeVerifiedCatalogItem(rawItem, [], vendorListings, prices);
      const key = `${item.name.trim().toLowerCase()}|${(item.brand || '').toLowerCase()}|${item.unit}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        id: item.id,
        name: item.name,
        department: mapRawDepartment(item.department, item.name),
        brand: item.brand || '',
        ...(item.barcode ? { barcode: item.barcode } : {}),
        unit: item.unit || 'unit(s)',
        ...(item.specs ? { specs: item.specs } : {}),
        ref_price:
          typeof item.verified_price === 'number'
            ? item.verified_price
            : typeof item.ref_price === 'number'
              ? item.ref_price
              : null,
        store_hint: item.verified_store || item.store_hint || 'Kenyan Market',
        ...(item.verified_county || item.county ? { county: item.verified_county || item.county } : {}),
        is_new: true,
        ...(item.image_url ? { image_url: item.image_url } : {}),
        ...(item.verified ? { verified: true } : {}),
        ...(typeof item.verified_price === 'number' ? { verified_price: item.verified_price } : {}),
        ...(item.verified_source ? { verified_source: item.verified_source } : {}),
        ...(typeof item.verified_count === 'number' ? { verified_count: item.verified_count } : {}),
        ...(item.verified_store ? { verified_store: item.verified_store } : {}),
        ...(item.verified_county ? { verified_county: item.verified_county } : {}),
        ...(item.verified_updated ? { verified_updated: item.verified_updated } : {}),
      });
    }

    // 3. Household logged products fallback on page 1
    if (page === 1) {
      for (const p of products) {
        const dept = mapRawDepartment(p.category, p.name);
        if (department !== 'All' && dept !== department) continue;
        if (q && !`${p.name} ${p.brand || ''} ${p.category}`.toLowerCase().includes(q)) continue;
        const key = `${p.name.trim().toLowerCase()}|${(p.brand || '').toLowerCase()}|unit(s)`;
        if (!p.name.trim() || seen.has(key)) continue;
        seen.add(key);
        list.push({
          id: `base:${p.name}`,
          name: p.name,
          department: dept,
          brand: p.brand || '',
          unit: 'unit(s)',
          ref_price: null,
          store_hint: p.category || 'Household Log',
          is_new: false,
          ...(p.image_url ? { image_url: p.image_url } : {}),
        });
        if (list.length >= CATALOG_PAGE_SIZE + 8) break;
      }
    }

    return list;
  }, [crowdOnly, page, search, products, department, countyFilter, consumerLocation, catalogSearchRes.items, vendorListings, prices, productCatMap]);

  const totalCatalogMatches = catalogSearchRes.total || paginatedCatalogRows.length;
  const totalCatalogPages = Math.max(1, catalogSearchRes.total_pages || Math.ceil(totalCatalogMatches / CATALOG_PAGE_SIZE));
  const safePage = Math.min(page, totalCatalogPages);

  const routeFareEstimate = useMemo(
    () =>
      estimateKenyaCorridorFare({
        originCounty: routeOriginCounty,
        originTown: routeOriginTown,
        destinationCounty: routeDestCounty,
        destinationTown: routeDestTown,
        mode: routeMode || undefined,
      }),
    [routeOriginCounty, routeOriginTown, routeDestCounty, routeDestTown, routeMode]
  );

  const matchingRoutes = useMemo(
    () =>
      searchKenyaRoutes({
        originCounty: routeOriginCounty,
        destinationCounty: routeDestCounty,
        mode: routeMode || undefined,
        limit: 6,
      }),
    [routeOriginCounty, routeDestCounty, routeMode]
  );

  const vendorCounties = useMemo(() => {
    const set = new Set(vendorListings.map((v) => v.county).filter(Boolean));
    for (const c of KENYA_COUNTIES) set.add(c.name);
    return ['All', ...Array.from(set).sort()];
  }, [vendorListings]);

  const vendorTownOptions = useMemo(() => {
    const set = new Set<string>();
    if (countyFilter !== 'All') {
      for (const t of townsForCounty(countyFilter)) {
        if (t) set.add(t);
      }
      for (const v of vendorListings) {
        if (v.county === countyFilter && v.town) set.add(v.town);
      }
    } else {
      for (const v of vendorListings) {
        if (v.town) set.add(v.town);
      }
    }
    return Array.from(set).sort();
  }, [vendorListings, countyFilter]);

  const filteredVendors = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase();
    const tq = townFilter.trim().toLowerCase();
    const matched = vendorListings.filter((v) => {
      if (countyFilter !== 'All' && v.county !== countyFilter) return false;
      if (
        tq &&
        !v.town.toLowerCase().includes(tq) &&
        !(v.exact_location || '').toLowerCase().includes(tq)
      ) {
        return false;
      }
      if (
        locScope === 'county_only' &&
        consumerLocation?.county &&
        countyFilter === 'All' &&
        v.county.toLowerCase() !== consumerLocation.county.toLowerCase()
      ) {
        return false;
      }
      if (locScope === 'near_me' && consumerLocation && gpsRadiusKm > 0 && countyFilter === 'All') {
        const dist = estimateDistanceBetweenLocationsKm(consumerLocation, {
          county: v.county,
          town: v.town,
        });
        if (dist !== null) {
          if (dist > gpsRadiusKm) return false;
        } else if (
          consumerLocation.county &&
          v.county.toLowerCase() !== consumerLocation.county.toLowerCase()
        ) {
          return false;
        }
      }
      const dept = mapRawDepartment(v.business_type || v.category, v.product);
      if (department !== 'All' && dept !== department) return false;
      const isDeal =
        (typeof v.promo_price === 'number' && v.promo_price > 0 && v.promo_price < v.price) ||
        Boolean(v.promo_label && v.promo_label.trim());
      if (vendorDealsOnly && !isDeal) return false;
      if (!q) return true;
      const customVals = v.custom_fields ? Object.values(v.custom_fields).join(' ') : '';
      return (
        v.product.toLowerCase().includes(q) ||
        (v.brand || '').toLowerCase().includes(q) ||
        (v.specs || '').toLowerCase().includes(q) ||
        (v.promo_label || '').toLowerCase().includes(q) ||
        (v.business_type || '').toLowerCase().includes(q) ||
        (v.item_mode || '').toLowerCase().includes(q) ||
        customVals.toLowerCase().includes(q) ||
        v.shop_name.toLowerCase().includes(q) ||
        v.county.toLowerCase().includes(q) ||
        v.town.toLowerCase().includes(q) ||
        v.exact_location.toLowerCase().includes(q)
      );
    });

    const effectivePriceOf = (item: VendorListing) =>
      typeof item.promo_price === 'number' && item.promo_price > 0 ? item.promo_price : item.price;

    const discountPctOf = (item: VendorListing) => {
      if (typeof item.promo_price === 'number' && item.promo_price > 0 && item.price > item.promo_price) {
        return ((item.price - item.promo_price) / item.price) * 100;
      }
      return 0;
    };

    const compareProximity = (a: VendorListing, b: VendorListing) => {
      if (!consumerLocation) {
        return `${a.county} ${a.town} ${a.shop_name}`.localeCompare(
          `${b.county} ${b.town} ${b.shop_name}`
        );
      }
      const distA = estimateDistanceBetweenLocationsKm(consumerLocation, {
        county: a.county,
        town: a.town,
      });
      const distB = estimateDistanceBetweenLocationsKm(consumerLocation, {
        county: b.county,
        town: b.town,
      });
      if (distA !== null && distB !== null && Math.abs(distA - distB) > 0.2) {
        return distA - distB;
      }
      if (distA !== null && distB === null) return -1;
      if (distA === null && distB !== null) return 1;
      const sa = locationMatchScore(
        [a.town, a.county, a.exact_location, a.shop_name],
        consumerLocation.county,
        consumerLocation.town
      );
      const sb = locationMatchScore(
        [b.town, b.county, b.exact_location, b.shop_name],
        consumerLocation.county,
        consumerLocation.town
      );
      return sb - sa;
    };

    if (vendorSortBy === 'lowest_price') {
      return [...matched].sort((a, b) => {
        const visA = canShopperSeeFullPrice(a, consumerLocation).visible || Boolean(a.promo_price);
        const visB = canShopperSeeFullPrice(b, consumerLocation).visible || Boolean(b.promo_price);
        if (visA !== visB) return visA ? -1 : 1;
        return effectivePriceOf(a) - effectivePriceOf(b);
      });
    }

    if (vendorSortBy === 'biggest_discount') {
      return [...matched].sort((a, b) => {
        const diffPct = discountPctOf(b) - discountPctOf(a);
        if (Math.abs(diffPct) > 0.01) return diffPct;
        const savA = Math.max(0, a.price - effectivePriceOf(a));
        const savB = Math.max(0, b.price - effectivePriceOf(b));
        if (savB !== savA) return savB - savA;
        return effectivePriceOf(a) - effectivePriceOf(b);
      });
    }

    if (vendorSortBy === 'nearest_store' || (locScope === 'near_me' && consumerLocation?.county)) {
      return [...matched].sort(compareProximity);
    }

    return matched;
  }, [
    vendorListings,
    vendorSearch,
    vendorDealsOnly,
    vendorSortBy,
    countyFilter,
    townFilter,
    department,
    locScope,
    consumerLocation,
    gpsRadiusKm,
  ]);

  const liveTransportOperators = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendorListings.filter((v) => {
      const isTransport =
        v.category === 'Travelling & Transport' ||
        v.business_type === 'Travelling & Transport';
      if (!isTransport) return false;
      if (countyFilter !== 'All' && v.county !== countyFilter) return false;
      if (!q) return true;
      const sacco = String(v.custom_fields?.sacco_name || '').toLowerCase();
      const route = String(v.custom_fields?.route_corridor || '').toLowerCase();
      const stage = String(v.custom_fields?.boarding_stage || '').toLowerCase();
      return (
        v.shop_name.toLowerCase().includes(q) ||
        sacco.includes(q) ||
        route.includes(q) ||
        stage.includes(q) ||
        v.product.toLowerCase().includes(q) ||
        (v.brand || '').toLowerCase().includes(q) ||
        (v.specs || '').toLowerCase().includes(q) ||
        v.county.toLowerCase().includes(q) ||
        v.town.toLowerCase().includes(q)
      );
    });
  }, [vendorListings, search, countyFilter]);

  const activeAds = useMemo(() => sortLiveAds(ads.filter((a) => isAdLive(a))), [ads]);

  const promoVendorOffers = useMemo(
    () =>
      vendorListings.filter(
        (v) =>
          (typeof v.promo_price === 'number' && v.promo_price > 0) ||
          Boolean(v.promo_label && v.promo_label.trim())
      ),
    [vendorListings]
  );

  const filteredPromoAds = useMemo(() => {
    const q = promoSearch.trim().toLowerCase();
    const tq = townFilter.trim().toLowerCase();
    return activeAds.filter((a) => {
      if (countyFilter !== 'All' && a.county && a.county !== countyFilter) return false;
      if (
        tq &&
        !(a.town || '').toLowerCase().includes(tq) &&
        !(a.exact_location || '').toLowerCase().includes(tq)
      ) {
        return false;
      }
      if (
        locScope === 'county_only' &&
        consumerLocation?.county &&
        countyFilter === 'All' &&
        a.county &&
        a.county.toLowerCase() !== consumerLocation.county.toLowerCase()
      ) {
        return false;
      }
      if (
        locScope === 'near_me' &&
        consumerLocation &&
        gpsRadiusKm > 0 &&
        countyFilter === 'All' &&
        (a.county || a.town)
      ) {
        const dist = estimateDistanceBetweenLocationsKm(consumerLocation, {
          county: a.county,
          town: a.town,
        });
        if (dist !== null && dist > gpsRadiusKm) return false;
      }
      if (!q) return true;
      return `${a.title} ${a.description} ${a.shop_name || a.sponsor} ${a.offer_policy || ''} ${a.county || ''} ${a.town || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [activeAds, promoSearch, countyFilter, townFilter, locScope, consumerLocation, gpsRadiusKm]);

  const filteredPromoSkuOffers = useMemo(() => {
    const q = promoSearch.trim().toLowerCase();
    const tq = townFilter.trim().toLowerCase();
    return promoVendorOffers.filter((v) => {
      if (countyFilter !== 'All' && v.county !== countyFilter) return false;
      if (
        tq &&
        !v.town.toLowerCase().includes(tq) &&
        !(v.exact_location || '').toLowerCase().includes(tq)
      ) {
        return false;
      }
      if (
        locScope === 'county_only' &&
        consumerLocation?.county &&
        countyFilter === 'All' &&
        v.county.toLowerCase() !== consumerLocation.county.toLowerCase()
      ) {
        return false;
      }
      if (locScope === 'near_me' && consumerLocation && gpsRadiusKm > 0 && countyFilter === 'All') {
        const dist = estimateDistanceBetweenLocationsKm(consumerLocation, {
          county: v.county,
          town: v.town,
        });
        if (dist !== null) {
          if (dist > gpsRadiusKm) return false;
        } else if (
          consumerLocation.county &&
          v.county.toLowerCase() !== consumerLocation.county.toLowerCase()
        ) {
          return false;
        }
      }
      const dept = mapRawDepartment(v.business_type || v.category, v.product);
      if (department !== 'All' && dept !== department) return false;
      if (!q) return true;
      return `${v.product} ${v.brand || ''} ${v.promo_label || ''} ${v.shop_name} ${v.town} ${v.county}`
        .toLowerCase()
        .includes(q);
    });
  }, [
    promoVendorOffers,
    promoSearch,
    countyFilter,
    townFilter,
    locScope,
    consumerLocation,
    gpsRadiusKm,
    department,
  ]);

  const totalPromoCount = activeAds.length + promoVendorOffers.length;

  const toggleCandidate = (key: string) => {
    setSelectedCandidateKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleBulkShareSelected = async () => {
    setBulkFeedback('');
    const chosen = shareCandidates.filter((c) => selectedCandidateKeys.has(c.key));
    if (chosen.length === 0) {
      setBulkFeedback('Select at least one item to share.');
      return;
    }
    for (const item of chosen) {
      const storeVal = (candidateStores[item.key] ?? item.store).trim();
      if (!storeVal) {
        setBulkFeedback(`Enter a store name for "${item.product}" or unselect it to keep private.`);
        return;
      }
    }
    setBulkSharing(true);
    let okCount = 0;
    try {
      for (const item of chosen) {
        const storeVal = (candidateStores[item.key] ?? item.store).trim();
        const thumb = resolveProductThumbnailUrl({
          product: item.product,
          brand: item.brand,
          unit: item.unit,
          imageUrl: item.image_url,
          vendorListings,
          products,
          marketPrices: prices,
          purchases,
          extraCatalog,
        });
        await onSharePrice({
          product: item.product,
          brand: item.brand,
          qty: item.qty,
          unit: item.unit,
          store: storeVal,
          price: item.price,
          anonymous: bulkShareAnonymous,
          date: item.date,
          entry_type: 'purchase',
          ...(thumb ? { image_url: thumb } : {}),
        });
        okCount += 1;
      }
      setSelectedCandidateKeys(new Set());
      setBulkFeedback(`Shared ${okCount} item(s) to the Community Marketplace.`);
      setSubTab('market');
    } catch (err) {
      setBulkFeedback(err instanceof Error ? err.message : 'Could not share selected items');
    } finally {
      setBulkSharing(false);
    }
  };

  const handleManualShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = shareForm.product.trim();
    const brand = shareForm.brand.trim();
    const store = shareForm.store.trim();
    const qty = Number(shareForm.qty);
    const price = Number(shareForm.price);

    if (!product) {
      setShareForm((s) => ({ ...s, error: 'Choose or enter a product' }));
      return;
    }
    if (!store) {
      setShareForm((s) => ({ ...s, error: 'Enter a store or market name' }));
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setShareForm((s) => ({ ...s, error: 'Quantity must be above 0' }));
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setShareForm((s) => ({ ...s, error: 'Enter a valid price in Ksh' }));
      return;
    }

    const thumb = resolveProductThumbnailUrl({
      product,
      brand,
      unit: shareForm.unit,
      imageUrl: shareForm.image_url,
      vendorListings,
      products,
      marketPrices: prices,
      purchases,
      extraCatalog,
    });
    setShareForm((s) => ({ ...s, saving: true, error: '', success: '' }));
    try {
      await onSharePrice({
        product,
        brand,
        ...(shareForm.barcode.trim() ? { barcode: shareForm.barcode.trim() } : {}),
        qty,
        unit: shareForm.unit,
        store,
        price,
        anonymous: shareForm.anonymous,
        date: shareForm.date || todayIsoDate(),
        ...(consumerLocation?.county ? { county: consumerLocation.county } : {}),
        department: productCatMap.get(product.toLowerCase()) || undefined,
        ...(thumb ? { image_url: thumb } : {}),
      });
      clearCatalogCache();
      setCatalogRefreshSeq((n) => n + 1);
      setShareForm({
        product: '',
        brand: '',
        barcode: '',
        qty: '1',
        unit: 'unit(s)',
        store: '',
        price: '',
        anonymous: false,
        date: todayIsoDate(),
        image_url: '',
        error: '',
        saving: false,
        success: 'Price shared & Kenyan Market Directory updated!',
      });
    } catch (err) {
      setShareForm((s) => ({
        ...s,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not share price',
      }));
    }
  };

  const openVerifyModalWith = (prefill: {
    product?: string;
    brand?: string;
    barcode?: string;
    unit?: string;
    store?: string;
    price?: number | null;
    department?: string;
    county?: string;
    image_url?: string;
  }) => {
    setVerifyModal({
      open: true,
      product: prefill.product || '',
      brand: prefill.brand || '',
      barcode: prefill.barcode || '',
      unit: prefill.unit || 'unit(s)',
      store: prefill.store || '',
      price: typeof prefill.price === 'number' && prefill.price > 0 ? String(prefill.price) : '',
      department: prefill.department || 'Shopping',
      county: prefill.county || consumerLocation?.county || '',
      image_url: prefill.image_url || '',
      also_share_crowd: true,
      saving: false,
      error: '',
      success: '',
    });
  };

  const handleVerifyDirectorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = verifyModal.product.trim();
    const store = verifyModal.store.trim();
    const price = Number(verifyModal.price);
    if (!product) {
      setVerifyModal((m) => ({ ...m, error: 'Product name is required.' }));
      return;
    }
    if (!store) {
      setVerifyModal((m) => ({ ...m, error: 'Store or branch name is required.' }));
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setVerifyModal((m) => ({ ...m, error: 'Enter a valid verified price in KES.' }));
      return;
    }
    setVerifyModal((m) => ({ ...m, saving: true, error: '', success: '' }));
    try {
      await api.verifyCatalogProduct(token || null, {
        product,
        brand: verifyModal.brand.trim() || undefined,
        barcode: verifyModal.barcode.trim() || undefined,
        unit: verifyModal.unit || 'unit(s)',
        store,
        price,
        department: verifyModal.department || 'Shopping',
        county: verifyModal.county.trim() || undefined,
        also_share_crowd: verifyModal.also_share_crowd,
        image_url: verifyModal.image_url || undefined,
      });
      clearCatalogCache();
      setCatalogRefreshSeq((n) => n + 1);
      setVerifyModal((m) => ({
        ...m,
        saving: false,
        success: 'Verified! Kenyan Market Directory updated immediately.',
      }));
      window.setTimeout(() => {
        setVerifyModal((m) => ({ ...m, open: false, success: '' }));
      }, 1000);
    } catch (err) {
      setVerifyModal((m) => ({
        ...m,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not verify price right now.',
      }));
    }
  };

  const handleOwnDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeletePrice(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveEditPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPriceEntry || !onUpdatePrice) return;
    const product = editPriceEntry.product.trim();
    const store = editPriceEntry.store.trim();
    const qty = Number(editPriceEntry.qty);
    const price = Number(editPriceEntry.price);
    if (!product || !store) {
      setEditPriceEntry((s) => (s ? { ...s, error: 'Product and store name are required' } : s));
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setEditPriceEntry((s) => (s ? { ...s, error: 'Quantity must be greater than 0' } : s));
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setEditPriceEntry((s) => (s ? { ...s, error: 'Enter a valid price in Ksh' } : s));
      return;
    }
    setEditPriceEntry((s) => (s ? { ...s, saving: true, error: '' } : s));
    try {
      await onUpdatePrice({
        id: editPriceEntry.id,
        product,
        brand: editPriceEntry.brand.trim() || undefined,
        qty,
        unit: editPriceEntry.unit || 'unit(s)',
        store,
        price,
        anonymous: editPriceEntry.anonymous,
        date: editPriceEntry.date || todayIsoDate(),
        image_url: editPriceEntry.image_url || '',
      });
      setEditPriceEntry(null);
    } catch (err) {
      setEditPriceEntry((s) =>
        s
          ? {
              ...s,
              saving: false,
              error: err instanceof Error ? err.message : 'Could not update market price',
            }
          : s
      );
    }
  };

  const handleAdminModerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modModal.entry) return;
    const reasonText = modModal.customNote.trim()
      ? `${modModal.reasonPreset}: ${modModal.customNote.trim()}`
      : modModal.reasonPreset;

    setModModal((s) => ({ ...s, saving: true, error: '' }));
    try {
      await onDeletePrice(modModal.entry.id, reasonText);
      setModModal({
        entry: null,
        reasonPreset: MODERATION_REASONS[0],
        customNote: '',
        saving: false,
        error: '',
      });
    } catch (err) {
      setModModal((s) => ({
        ...s,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not remove listing',
      }));
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportModal.entry || !onReportPrice) return;
    const reasonText = reportModal.customNote.trim()
      ? `${reportModal.reasonPreset}: ${reportModal.customNote.trim()}`
      : reportModal.reasonPreset;
    setReportModal((s) => ({ ...s, saving: true, error: '' }));
    try {
      await onReportPrice(reportModal.entry.id, reasonText);
      setReportModal({
        entry: null,
        reasonPreset: REPORT_REASONS[0],
        customNote: '',
        saving: false,
        error: '',
      });
    } catch (err) {
      setReportModal((s) => ({
        ...s,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not submit report',
      }));
    }
  };

  const resetAdForm = () => {
    setAdForm({
      id: '',
      title: '',
      description: '',
      sponsor: '',
      link_url: '',
      image_url: '',
      active: true,
      saving: false,
      error: '',
    });
  };

  const handleAdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adForm.title.trim() || !adForm.description.trim() || !adForm.sponsor.trim()) {
      setAdForm((s) => ({
        ...s,
        error: 'Title, description, and sponsor / store name are required',
      }));
      return;
    }
    setAdForm((s) => ({ ...s, saving: true, error: '' }));
    try {
      await onSaveAd({
        id: adForm.id || undefined,
        title: adForm.title.trim(),
        description: adForm.description.trim(),
        sponsor: adForm.sponsor.trim(),
        link_url: adForm.link_url.trim(),
        image_url: adForm.image_url.trim(),
        active: adForm.active,
      });
      resetAdForm();
    } catch (err) {
      setAdForm((s) => ({
        ...s,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not save promotion',
      }));
    }
  };

  return (

    <div id="market-prices-main" className="space-y-4 sm:space-y-5 overflow-x-clip min-w-0">
      {subTab === 'landing' && <section aria-label="Explore Maze Mall" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button type="button" onClick={() => setSubTab('vendors')} className="group relative flex min-h-[132px] min-w-0 items-end overflow-hidden rounded-2xl border border-[var(--maze-border)] bg-[#141414] p-4 text-left text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)] sm:min-h-[160px]">
          <img src={VISUAL_BANNERS.freshMarket} alt="" aria-hidden="true" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none" />
          <span className="absolute inset-0 bg-black/50" aria-hidden="true" />
          <span className="relative z-10 flex w-full items-center justify-between gap-3"><span className="text-lg font-bold">Market Prices</span><ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" /></span>
        </button>
        <button type="button" onClick={() => setSubTab('events')} className="group relative flex min-h-[132px] min-w-0 items-end overflow-hidden rounded-2xl border border-[var(--maze-border)] bg-[#141414] p-4 text-left text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)] sm:min-h-[160px]">
          <img src={VISUAL_BANNERS.businessStore} alt="" aria-hidden="true" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none" />
          <span className="absolute inset-0 bg-black/50" aria-hidden="true" />
          <span className="relative z-10 flex w-full items-center justify-between gap-3"><span className="text-lg font-bold">Events</span><ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" /></span>
        </button>
        <button type="button" onClick={() => { setDepartment('Fast Food & Restaurant Food' as MarketplaceDepartment); setSubTab('food'); }} className="group relative flex min-h-[132px] min-w-0 items-end overflow-hidden rounded-2xl border border-[var(--maze-border)] bg-[#141414] p-4 text-left text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)] sm:min-h-[160px]">
          <img src={MALL_CAMPAIGN_BANNERS.bundles} alt="" aria-hidden="true" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none" />
          <span className="absolute inset-0 bg-black/50" aria-hidden="true" />
          <span className="relative z-10 flex w-full items-center justify-between gap-3"><span className="text-lg font-bold">Food</span><ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" /></span>
        </button>
        <button type="button" onClick={() => setSubTab('promotions')} className="group relative flex min-h-[132px] min-w-0 items-end overflow-hidden rounded-2xl border border-[var(--maze-border)] bg-[#141414] p-4 text-left text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)] sm:min-h-[160px]">
          <img src={MALL_CAMPAIGN_BANNERS.offers} alt="" aria-hidden="true" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none" />
          <span className="absolute inset-0 bg-black/50" aria-hidden="true" />
          <span className="relative z-10 flex w-full items-center justify-between gap-3"><span className="text-lg font-bold">Promos &amp; Offers</span><ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" /></span>
        </button>
      </section>}
      {subTab !== 'landing' && <button type="button" onClick={() => { if (window.history.state?.mallNavIndex > 0) window.history.back(); else setSubTab('landing'); }} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[var(--maze-border)] bg-[var(--maze-surface)] px-4 text-sm font-semibold text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)]"><ArrowRight className="h-4 w-4 rotate-180" aria-hidden="true" />Back to Explore</button>}
      {(subTab === 'vendors' || subTab === 'market' || subTab === 'share') && (
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-[var(--maze-border)] bg-[var(--maze-surface)] p-2">
          <button type="button" onClick={() => setSubTab('vendors')} aria-pressed={subTab === 'vendors'} className={`inline-flex min-h-11 items-center justify-center rounded-xl px-3 text-sm font-semibold ${subTab === 'vendors' ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)]'}`}>Vendor prices</button>
          <button type="button" onClick={() => setCatalogMode('estimates')} aria-pressed={subTab === 'market' || subTab === 'share'} className={`inline-flex min-h-11 items-center justify-center rounded-xl px-3 text-sm font-semibold ${subTab === 'market' || subTab === 'share' ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)]'}`}>Catalog</button>
        </div>
      )}
      {subTab !== 'landing' && (
        <div className="grid min-w-0 grid-cols-2 gap-2 rounded-2xl border border-[var(--maze-border)] bg-[var(--maze-surface)] p-2">
          <div className="min-w-0">
            <SearchWidget
              variant="storefront"
              mode="inline"
              value={exploreSearch}
              onChange={(value) => {
                setExploreSearch(value);
                if (subTab === 'vendors' || subTab === 'food') setVendorSearch(value);
                else if (subTab === 'promotions') setPromoSearch(value);
                else setSearch(value);
              }}
              placeholder="Search product"
              label="Search product"
              ariaLabel="Search product"
              clearButtonLabel="Clear product search"
              className="w-full min-w-0"
            />
          </div>
          <button type="button" onClick={() => { setScannerTarget('radar'); setScannerOpen(true); }} className="inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] px-2 text-sm font-semibold text-[var(--maze-text)] hover:bg-black/5 dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-accent)]">
            <ScanBarcode className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">Scan barcode</span>
          </button>
        </div>
      )}
      {/* LIVE SHELF PRICES STOREFRONT (Vendor Prices) */}
      {(subTab === 'vendors' || subTab === 'food') && (
        <section
          aria-label="Maze Supermarket Vendor Prices"
          className="rounded-xl bg-[var(--maze-surface)] text-[var(--maze-text)] border border-[var(--maze-border)] overflow-x-clip shadow-xs"
        >
          {/* Tier 2 Search + Location Controls: Desktop 1-row bar (>=768px) & Mobile stacked search + scroll pills (<768px) */}
          <div className="bg-[var(--maze-surface-muted)] text-[var(--maze-text)] px-3 sm:px-5 py-2.5 sm:py-3 rounded-t-xl space-y-2">
            {/* Desktop (>=768px): All Counties, All Towns, Search Bar, and Basket Pill on one row */}
            <div className="hidden md:flex items-center gap-2.5">
              <div className="inline-flex items-center rounded-lg bg-[var(--maze-surface)] text-[var(--maze-text)] px-2.5 h-10 shrink-0 border border-[var(--maze-border)]">
                <MapPin className="w-3.5 h-3.5 text-[var(--maze-text-muted)] mr-1.5 shrink-0" />
                <select
                  value={countyFilter}
                  onChange={(e) => {
                    setCountyFilter(e.target.value);
                    setTownFilter('');
                  }}
                  aria-label="Filter vendor prices by county"
                  className="bg-transparent text-xs font-semibold text-[var(--maze-text)] focus:outline-none cursor-pointer pr-1 max-w-[130px] truncate"
                >
                  {vendorCounties.map((c) => (
                    <option key={c} value={c}>
                      {c === 'All' ? 'All Counties' : c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="inline-flex items-center rounded-lg bg-[var(--maze-surface)] text-[var(--maze-text)] px-2.5 h-10 shrink-0 border border-[#A3A3A3]/40">
                <select
                  value={townFilter}
                  onChange={(e) => setTownFilter(e.target.value)}
                  aria-label="Filter vendor prices by town"
                  className="bg-transparent text-xs font-semibold text-[var(--maze-text)] focus:outline-none cursor-pointer pr-1 max-w-[130px] truncate"
                >
                  <option value="">All Towns</option>
                  {vendorTownOptions.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex-1 min-w-0">
                <SearchWidget
                  variant="storefront"
                  mode="inline"
                  value={vendorSearch}
                  onChange={setVendorSearch}
                  placeholder="Search live shelf prices, brands, promos, or dukas..."
                  label="Search shelf prices"
                  ariaLabel="Search live shelf prices, brands, promos, or dukas"
                  clearButtonLabel="Clear vendor search"
                  className="w-full"
                  triggerClassName="!bg-[var(--maze-surface)] !text-[var(--maze-text)] !border-white/80 dark:!bg-[var(--maze-surface-muted)] dark:!text-[var(--maze-text)] dark:!border-[var(--maze-border)]"
                  expandedClassName="!bg-[var(--maze-surface)] !text-[var(--maze-text)] !border-white/80 dark:!bg-[var(--maze-surface-muted)] dark:!text-[var(--maze-text)] dark:!border-[var(--maze-border)]"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  if (onOpenPlanner) {
                    onOpenPlanner();
                  } else {
                    setBasketOptimizerOpen(true);
                    void handleRunBasketOptimizer();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-full bg-[var(--maze-accent)] hover:bg-[#000000] border border-[#A3A3A3] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors tabular-nums shadow-xs"
              >
                <ShoppingCart className="w-4 h-4" />
                <span>Basket</span>
                <span className="px-1.5 py-0.5 rounded-full bg-[var(--maze-accent)] text-white text-[10px] font-bold leading-none">
                  {activeTripItemCount}
                </span>
              </button>
            </div>

            {/* Mobile (<768px): Stacked Search Input + Horizontal-Scrolling Location/Filter Pills */}
            <div className="md:hidden space-y-2">
              <SearchWidget
                variant="storefront"
                mode="inline"
                value={vendorSearch}
                onChange={setVendorSearch}
                placeholder="Search products, stores, or towns..."
                label="Search products, stores, or towns"
                ariaLabel="Search products, stores, or towns"
                clearButtonLabel="Clear vendor search"
                className="w-full"
                triggerClassName="w-full justify-start !bg-[var(--maze-surface)] !text-[var(--maze-text)] !border-white/80 dark:!bg-[var(--maze-surface-muted)] dark:!text-[var(--maze-text)] dark:!border-[var(--maze-border)]"
                expandedClassName="!bg-[var(--maze-surface)] !text-[var(--maze-text)] !border-white/80 dark:!bg-[var(--maze-surface-muted)] dark:!text-[var(--maze-text)] dark:!border-[var(--maze-border)]"
              />

              <details className="rounded-xl border border-white/25 bg-[var(--maze-surface)]/10 p-2">
  <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-2 text-xs font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
    <span>Location &amp; filters</span><ChevronDown className="h-4 w-4" aria-hidden="true" />
  </summary>
  <div className="grid grid-cols-2 items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleUseGpsLocation}
                  disabled={gpsLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[var(--maze-surface)] text-[var(--maze-text)] text-xs font-semibold min-w-0 disabled:opacity-60"
                >
                  <Navigation className="w-3 h-3 text-[var(--maze-accent)]" />
                  <span>
                    {gpsLoading
                      ? 'Locating...'
                      : consumerLocation
                        ? consumerLocation.town || consumerLocation.county
                        : 'Near Me'}
                  </span>
                </button>

                <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[var(--maze-surface)]/95 text-[var(--maze-text)] text-xs font-semibold min-w-0">
                  <MapPin className="w-3 h-3 text-[var(--maze-accent)] min-w-0" />
                  <select
                    value={countyFilter}
                    onChange={(e) => {
                      setCountyFilter(e.target.value);
                      setTownFilter('');
                    }}
                    aria-label="Filter vendor prices by county"
                    className="bg-transparent text-xs font-semibold text-[var(--maze-text)] focus:outline-none max-w-[110px]"
                  >
                    {vendorCounties.map((c) => (
                      <option key={c} value={c}>
                        {c === 'All' ? 'All Counties' : c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inline-flex items-center px-2.5 py-1.5 rounded-full bg-[var(--maze-surface)]/95 text-[var(--maze-text)] text-xs font-semibold min-w-0">
                  <select
                    value={townFilter}
                    onChange={(e) => setTownFilter(e.target.value)}
                    aria-label="Filter vendor prices by town"
                    className="bg-transparent text-xs font-semibold text-[var(--maze-text)] focus:outline-none max-w-[105px]"
                  >
                    <option value="">All Towns</option>
                    {vendorTownOptions.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  aria-pressed={vendorDealsOnly}
                  onClick={() => setVendorDealsOnly((prev) => !prev)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold min-w-0 transition-colors ${
                    vendorDealsOnly
                      ? 'bg-[var(--maze-accent)] text-white border border-[#A3A3A3]'
                      : 'bg-[var(--maze-surface)]/20 text-white border border-white/40'
                  }`}
                >
                  <Tag className="w-3 h-3" />
                  <span>Deals Only</span>
                </button>

                <button
                  type="button"
                  onClick={() => setManualLocOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[var(--maze-surface)]/20 text-white border border-white/40 text-xs font-semibold min-w-0"
                >
                  <Pencil className="w-3 h-3" />
                  <span>{consumerLocation ? 'Area' : 'Set Area'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setBasketOptimizerOpen(true);
                    void handleRunBasketOptimizer();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[var(--maze-surface)]/20 text-white border border-white/40 text-xs font-semibold min-w-0"
                >
                  <Calculator className="w-3 h-3" />
                  <span>Optimize</span>
                </button>
              </div>
</details>
            </div>
          </div>

          {/* Horizontal Category Strip + Storefront Tools Bar */}
          <div className="bg-[var(--maze-surface)] border-b border-[var(--maze-border)] px-3 sm:px-5 pt-1.5 pb-2.5 space-y-2">
            {/* Single-Row Horizontal Category Strip (never wraps on touch devices) */}
            <div className="flex min-w-0 items-center justify-between gap-3 py-2">
              <CategoryPickerButton department={department} departmentCounts={departmentCounts} accentTone="orange" onSelect={(nextDept) => { setDepartment(nextDept); setPage(1); }} />
              <span className="text-xs font-semibold text-[var(--maze-text-muted)] tabular-nums">{department === 'All' ? 'All categories' : department}</span>
            </div>

            {/* Sub-Tabs & Desktop Utility Controls */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 pt-1.5 border-t border-[var(--maze-border)] text-[11px]">
              <div className="grid grid-cols-2 sm:grid-cols-4 md:flex md:flex-wrap items-stretch gap-1 rounded-lg bg-[var(--maze-surface-muted)] p-1 border border-[var(--maze-border)] w-full sm:w-auto">
                {(
                  [
                    { id: 'vendors' as const, label: `Shelves (${filteredVendors.length})` },
                    {
                      id: 'promotions' as const,
                      label: totalPromoCount > 0 ? `Promos (${totalPromoCount})` : 'Promos',
                    },
                    { id: 'market' as const, label: 'Catalog' },
                    { id: 'share' as const, label: 'Share Price' },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setSubTab(btn.id)}
                    className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors min-w-0 truncate text-center ${
                      subTab === btn.id
                        ? 'bg-[var(--maze-accent)] text-white border border-[#A3A3A3] shadow-xs'
                        : 'text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] hover:bg-[var(--maze-surface)]'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      resetAdForm();
                      setAdsModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-orange-200 text-orange-800 bg-orange-50 hover:bg-orange-100 font-semibold whitespace-nowrap shrink-0"
                  >
                    <Megaphone className="w-3 h-3" />
                    Ads
                  </button>
                )}
              </div>

              <div className="hidden md:flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  aria-pressed={vendorDealsOnly}
                  onClick={() => setVendorDealsOnly((prev) => !prev)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-bold whitespace-nowrap transition-colors ${
                    vendorDealsOnly
                      ? 'bg-[var(--maze-accent)] border-[var(--maze-accent)] text-white'
                      : 'bg-[var(--maze-surface)] border-[#A3A3A3] text-[var(--maze-accent)] hover:bg-[#F0F0F2]'
                  }`}
                >
                  <Tag className="w-3 h-3" />
                  Active Deals Only
                </button>
                <button
                  type="button"
                  onClick={handleUseGpsLocation}
                  disabled={gpsLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)] font-semibold whitespace-nowrap disabled:opacity-60"
                >
                  <Navigation className="w-3 h-3 text-[var(--maze-accent)]" />
                  {gpsLoading
                    ? 'Locating...'
                    : consumerLocation
                      ? `${consumerLocation.town || consumerLocation.county}`
                      : 'Near Me'}
                </button>
                <button
                  type="button"
                  onClick={() => setManualLocOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)] font-semibold whitespace-nowrap"
                >
                  <Pencil className="w-3 h-3 text-[var(--maze-text-muted)]" />
                  {consumerLocation ? 'Area' : 'Set Area'}
                </button>
                {openTrips.length > 0 && onAddToTrip && (
                  <select
                    value={defaultTripId}
                    onChange={(e) => setSelectedTripId(e.target.value)}
                    aria-label="Target trip for quick add"
                    className="h-[26px] max-w-[130px] rounded-lg border border-orange-200 bg-orange-50 px-2 text-[11px] font-semibold text-orange-900"
                  >
                    {openTrips.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setBasketOptimizerOpen(true);
                    void handleRunBasketOptimizer();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-700 hover:text-white font-semibold whitespace-nowrap transition-colors"
                >
                  <Calculator className="w-3 h-3" />
                  Optimize
                </button>
                <button
                  type="button"
                  onClick={() => setPriceAlertsOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 hover:bg-amber-600 hover:text-white font-semibold whitespace-nowrap transition-colors"
                >
                  <Bell className="w-3 h-3" />
                  Alerts
                  {unreadAlertsCount > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-bold tabular-nums">
                      {unreadAlertsCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {gpsError && (
              <p className="text-[11px] font-medium text-[#9A3412] bg-[#F0F0F2] border border-[#A3A3A3] rounded-lg px-3 py-1.5">
                {gpsError}
              </p>
            )}

            {manualLocOpen && (
              <div className="pt-2 border-t border-[var(--maze-border)] flex flex-wrap items-center gap-2">
                <select
                  value={manualCounty}
                  onChange={(e) => {
                    const c = e.target.value;
                    setManualCounty(c);
                    setManualTown(townsForCounty(c)[0] || '');
                  }}
                  aria-label="Choose your County"
                  className="min-h-[34px] rounded-lg border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs font-medium"
                >
                  {KENYA_COUNTIES.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.name} County
                    </option>
                  ))}
                </select>
                <LocationSearchSelect
                  value={manualTown}
                  county={manualCounty}
                  onChange={(nextTown, matchedCounty) => {
                    setManualTown(nextTown);
                    if (matchedCounty) setManualCounty(matchedCounty);
                  }}
                  size="compact"
                  ariaLabel="Choose your Town"
                  placeholder="Search town or area..."
                  className="min-w-[180px] flex-1 sm:flex-none"
                />
                <button
                  type="button"
                  onClick={handleSaveManualLocation}
                  className="px-3.5 py-1.5 rounded-lg bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[#000000] min-h-[34px]"
                >
                  Save Location
                </button>
              </div>
            )}
          </div>

          {/* 2. COMPACT SUPERMARKET GRID (#F4F5F7 CANVAS + PURE WHITE CARDS) */}
          <div className="p-2.5 sm:p-4 bg-[#F4F5F7] space-y-3.5">
            {/* Slim Single-Line Utility & Sort Bar */}
            <div className="flex items-center justify-between text-xs sm:text-sm gap-2 px-0.5">
              <span className="font-medium text-[var(--maze-text-muted)] tabular-nums">
                Showing <strong className="text-[var(--maze-text)]">{filteredVendors.length}</strong> items
              </span>
              <label className="inline-flex items-center gap-1.5 text-[var(--maze-text-muted)] shrink-0">
                <span className="text-xs font-medium text-[var(--maze-text-muted)]">Sort by:</span>
                <select
                  value={vendorSortBy}
                  onChange={(e) =>
                    setVendorSortBy(
                      e.target.value as
                        | 'recommended'
                        | 'lowest_price'
                        | 'biggest_discount'
                        | 'nearest_store'
                    )
                  }
                  aria-label="Sort shelf products"
                  className="rounded-lg border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--maze-text)] focus:outline-none focus:border-[var(--maze-accent)] cursor-pointer"
                >
                  <option value="recommended">Recommended</option>
                  <option value="lowest_price">Lowest Price</option>
                  <option value="biggest_discount">Biggest Discount</option>
                  <option value="nearest_store">Nearest Store</option>
                </select>
              </label>
            </div>

            <SponsoredSlotStrip
              slot="sponsored_product_slot"
              surface="market_prices"
              county={countyFilter !== 'All' ? countyFilter : consumerLocation?.county}
              town={townFilter || consumerLocation?.town}
              query={vendorSearch || undefined}
              heading="Sponsored Offers"
            />

            {filteredVendors.length === 0 ? (
              <div className="py-12 text-center bg-[var(--maze-surface)] rounded-xl border border-[var(--maze-border)]">
                <Store className="w-9 h-9 text-[var(--maze-text-muted)] mx-auto mb-2.5" />
                <p className="text-sm font-semibold text-[var(--maze-text)]">
                  No matching products found on live vendor shelves.
                </p>
                <p className="text-xs text-[var(--maze-text-muted)] mt-1">
                  Try clearing your search, switching county/town filters, or turning off Active Deals Only.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {chunkGridRows(filteredVendors, 18).map((batchVendors, batchIdx, allBatches) => {
                  const rotatedAds =
                    activeAds.length > 0
                      ? Array.from({ length: Math.min(3, activeAds.length) }, (_, offset) =>
                          activeAds[(batchIdx * 2 + offset) % activeAds.length]
                        )
                      : [];
                  const rotatedPromoListings =
                    promoVendorOffers.length > 0
                      ? Array.from(
                          { length: Math.min(4, promoVendorOffers.length) },
                          (_, offset) =>
                            promoVendorOffers[(batchIdx * 2 + offset) % promoVendorOffers.length]
                        )
                      : [];
                  const showPromoBand =
                    (activeAds.length > 0 || promoVendorOffers.length > 0) &&
                    (batchIdx < allBatches.length - 1 ||
                      (allBatches.length === 1 && filteredVendors.length >= 6));

                  return (
                    <React.Fragment key={`vendor-batch-${batchIdx}`}>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3.5">
                        {batchVendors.map((v) => {
                          const vertical = getBusinessVertical(v.business_type || v.category);
                          const priceVis = canShopperSeeFullPrice(v, consumerLocation);
                          const hasPromoPrice =
                            typeof v.promo_price === 'number' && v.promo_price > 0;
                          const hasDiscount = hasPromoPrice && v.price > v.promo_price!;
                          const discountPct = hasDiscount
                            ? Math.round(((v.price - v.promo_price!) / v.price) * 100)
                            : 0;
                          const effectivePrice = hasPromoPrice ? v.promo_price! : v.price;
                          const rawBadge = getStockAvailabilityBadge(
                            v.units_remaining,
                            v.initial_stock,
                            v.stock_display_mode || 'exact',
                            { safetyBuffer: v.safety_buffer }
                          );

                          let pillLabel = 'In Stock';
                          let pillClasses = 'bg-[#DCFCE7] text-[#15803D]';
                          if (discountPct > 0) {
                            pillLabel = `${discountPct}% Off`;
                            pillClasses = 'bg-[#F0F0F2] text-[var(--maze-price)]';
                          } else if (v.promo_label?.trim() || hasPromoPrice) {
                            pillLabel = v.promo_label?.trim() || 'Deal';
                            pillClasses = 'bg-[#F0F0F2] text-[var(--maze-price)]';
                          } else if (rawBadge.tier === 'out') {
                            pillLabel = 'Out of Stock';
                            pillClasses = 'bg-[#FEE2E2] text-[#B91C1C]';
                          } else if (rawBadge.tier === 'critical' || rawBadge.tier === 'moderate') {
                            pillLabel = 'Few Left';
                            pillClasses = 'bg-[#FEE2E2] text-[#B91C1C]';
                          }

                          const vendorThumb = resolveProductThumbnailUrl({
                            product: v.product,
                            brand: v.brand,
                            unit: v.unit,
                            barcode: v.barcode,
                            canonicalKey: v.canonical_key,
                            imageUrl: v.image_url,
                            vendorListingId: v.id,
                            vendorListings,
                            products,
                            marketPrices: prices,
                            purchases,
                            extraCatalog,
                          });

                          return (
                            <article
                              key={v.id}
                              onClick={() => setQuickViewListing(v)}
                              className="bg-[var(--maze-surface)] border border-[var(--maze-border)] rounded-xl hover:shadow-md hover:border-[var(--maze-border)] transition-all overflow-hidden flex flex-col cursor-pointer group min-w-0"
                            >
                              {/* Compact Image Stage: h-28 mobile / sm:h-32 desktop */}
                              <div className="relative h-28 sm:h-32 w-full p-2 bg-[var(--maze-surface)] border-b border-[var(--maze-border)] flex items-center justify-center overflow-hidden">
                                <span
                                  className={`absolute top-1.5 left-1.5 z-10 text-[10px] px-2 py-0.5 font-semibold rounded-full truncate max-w-[75%] ${pillClasses}`}
                                >
                                  {pillLabel}
                                </span>

                                <ProductStudioImage
                                  title={v.product}
                                  department={vertical.id}
                                  imageUrl={vendorThumb}
                                  className="w-full h-full p-0 bg-transparent"
                                />

                                {onAddToTrip && (priceVis.visible || hasPromoPrice) && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      triggerQuickAddToTrip(`ven:${v.id}`, {
                                        product: v.product,
                                        brand: v.brand || undefined,
                                        unit: v.unit || 'unit(s)',
                                        est_price: effectivePrice,
                                        qty: 1,
                                        preferred_shop: v.shop_name,
                                        vendor_listing_id: v.id,
                                        destination_county: v.county,
                                        destination_town: v.town,
                                        ...(vendorThumb ? { image_url: vendorThumb } : {}),
                                        ...(v.specs ? { specs_note: v.specs } : {}),
                                      });
                                    }}
                                    aria-label={`Add ${v.product} to Trip`}
                                    title="Add to Trip"
                                    className={`absolute bottom-1.5 right-1.5 z-10 w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shadow-sm hover:scale-105 transition-transform ${
                                      justAddedKey === `ven:${v.id}`
                                        ? 'bg-[#15803D] text-white'
                                        : 'bg-[var(--maze-accent)] text-white'
                                    }`}
                                  >
                                    {justAddedKey === `ven:${v.id}` ? (
                                      <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                                    ) : (
                                      <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
                                    )}
                                  </button>
                                )}
                              </div>

                              {/* Tight Card Body: Price Row + 2-Line Title + 1-Line Store Footer */}
                              <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between min-w-0">
                                <div className="space-y-1">
                                  <div className="flex items-baseline gap-1.5 flex-wrap tabular-nums">
                                    {priceVis.visible || hasPromoPrice ? (
                                      <>
                                        <span className="text-sm sm:text-base font-bold text-[var(--maze-text)]">
                                          {formatMoney(effectivePrice)}
                                        </span>
                                        {hasDiscount && (
                                          <span className="text-[11px] text-[var(--maze-text-muted)] line-through">
                                            {formatMoney(v.price)}
                                          </span>
                                        )}
                                      </>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--maze-price)]">
                                        <Lock className="w-3 h-3" />
                                        In-store price
                                      </span>
                                    )}
                                  </div>

                                  <h3 className="text-xs sm:text-sm font-medium text-[var(--maze-text)] leading-snug line-clamp-2 min-h-[2.4em] group-hover:text-[var(--maze-accent)] transition-colors">
                                    {v.product}
                                    {v.brand ? (
                                      <span className="text-[var(--maze-text-muted)] font-normal"> · {v.brand}</span>
                                    ) : null}
                                  </h3>
                                </div>

                                <div className="text-[11px] text-[var(--maze-text-muted)] truncate pt-1 border-t border-[var(--maze-border)] flex items-center gap-1">
                                  <Store className="w-3 h-3 shrink-0 text-[var(--maze-text-muted)]" />
                                  <span className="truncate">
                                    {v.shop_name}
                                    {v.town || v.county ? ` · ${v.town || v.county}` : ''}
                                  </span>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>

                      {showPromoBand && (
                        <SponsoredAdBanner
                          ads={rotatedAds}
                          promoListings={rotatedPromoListings}
                          variant="row_break"
                          themeIndex={0}
                          onMessageUser={onMessageUser}
                          onSelectPromoListing={(lst) => setQuickViewListing(lst)}
                          onQuickAddPromoListing={
                            onAddToTrip
                              ? (lst) => {
                                  const eff =
                                    typeof lst.promo_price === 'number' && lst.promo_price > 0
                                      ? lst.promo_price
                                      : lst.price;
                                  triggerQuickAddToTrip(`promo:${lst.id}`, {
                                    product: lst.product,
                                    brand: lst.brand || undefined,
                                    unit: lst.unit || 'unit(s)',
                                    est_price: eff,
                                    qty: 1,
                                    preferred_shop: lst.shop_name,
                                    vendor_listing_id: lst.id,
                                    destination_county: lst.county,
                                    destination_town: lst.town,
                                    ...(lst.image_url ? { image_url: lst.image_url } : {}),
                                    ...(lst.specs ? { specs_note: lst.specs } : {}),
                                  });
                                }
                              : undefined
                          }
                        />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Community Marketplace Body (Market, Share & Promotions) */}
      {subTab !== 'vendors' && subTab !== 'food' && subTab !== 'events' && subTab !== 'landing' && (() => {
        const activeDeptCfg = department !== 'All' ? getBusinessVertical(department) : null;
        return (
          <div className="bg-[var(--maze-surface)] text-[var(--maze-text)] border border-[var(--maze-border)] rounded-2xl overflow-x-clip min-w-0 p-3 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[var(--maze-border)]">
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-[var(--maze-text)] tracking-tight">
                  {activeDeptCfg ? `${activeDeptCfg.shortLabel} · Market Prices` : 'Market Directory'}
                </h2>
                <p className="text-xs text-[var(--maze-text-muted)] mt-0.5 tabular-nums">
                  {vendorListings.length} store shelves · {prices.length} community prices
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={() => setCatalogMode('estimates')} aria-pressed={subTab === 'market' && !crowdOnly} className={`px-3 py-1.5 rounded-[6px] border text-xs font-semibold min-h-[34px] whitespace-nowrap shrink-0 transition-colors ${subTab === 'market' && !crowdOnly ? 'bg-[var(--maze-accent)] border-[var(--maze-accent)] text-white' : 'bg-[var(--maze-surface)] border-[var(--maze-border)] text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)]'}`}>Market Estimates</button>
                <button type="button" onClick={() => setCatalogMode('published')} aria-pressed={subTab === 'market' && crowdOnly} className={`px-3 py-1.5 rounded-[6px] border text-xs font-semibold min-h-[34px] whitespace-nowrap shrink-0 transition-colors ${subTab === 'market' && crowdOnly ? 'bg-[var(--maze-accent)] border-[var(--maze-accent)] text-white' : 'bg-[var(--maze-surface)] border-[var(--maze-border)] text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)]'}`}>User Published</button>
                <button type="button" onClick={() => setSubTab('share')} className="px-3 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-semibold text-[var(--maze-text)] min-h-[34px] whitespace-nowrap shrink-0 hover:bg-[var(--maze-surface-muted)]">Share a price</button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      resetAdForm();
                      setAdsModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#E2E8F0]/60 min-h-[34px] whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Megaphone className="w-3.5 h-3.5 text-[var(--maze-accent)]" strokeWidth={1.75} />
                    Manage Ads
                  </button>
                )}
              </div>
            </div>

          {/* Location Strip & Category Filter Bar (Market & Promotions) */}
          {(subTab === 'market' || subTab === 'promotions') && (
            <div className="mt-4 space-y-3">
              {/* Consumer Location Access & One-Click Trip Target Strip */}
              <div className="rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] p-3 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--maze-text)]">
                      <MapPin className="w-4 h-4 text-[#0F5132] shrink-0" />
                      {consumerLocation ? (
                        <span>
                          Your Area:{' '}
                          <span className="text-[#0F5132]">
                            {consumerLocation.town ? `${consumerLocation.town}, ` : ''}
                            {consumerLocation.county}
                          </span>
                          <span className="text-[11px] font-medium text-[var(--maze-text-muted)] ml-1">
                            ({consumerLocation.source === 'gps' ? 'GPS' : 'Manual'})
                          </span>
                        </span>
                      ) : (
                        <span>Tailor prices to your Kenyan location</span>
                      )}
                    </span>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleUseGpsLocation}
                        disabled={gpsLoading}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[var(--maze-accent)] text-white text-[11px] font-semibold hover:bg-[#000000] disabled:opacity-60 whitespace-nowrap"
                      >
                        <Navigation className="w-3 h-3" />
                        {gpsLoading ? 'Locating...' : 'Use GPS Location'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setManualLocOpen((v) => !v)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)] text-[11px] font-semibold hover:bg-[#F6F6F4] whitespace-nowrap"
                      >
                        <Pencil className="w-3 h-3" />
                        {consumerLocation ? 'Change Area' : 'Set Manually'}
                      </button>
                      {consumerLocation && onChangeConsumerLocation && (
                        <button
                          type="button"
                          onClick={() => {
                            onChangeConsumerLocation(null);
                            setLocScope('all_kenya');
                          }}
                          title="Clear saved area"
                          className="p-1.5 rounded-[6px] text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] hover:bg-[var(--maze-surface)]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {consumerLocation && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="inline-flex items-center rounded-[6px] bg-[var(--maze-surface)] p-0.5 border border-[var(--maze-border)]">
                          {(
                            [
                              { id: 'near_me' as const, label: 'Near Me' },
                              { id: 'county_only' as const, label: `Only ${consumerLocation.county}` },
                              { id: 'all_kenya' as const, label: 'All Kenya' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setLocScope(opt.id);
                                setPage(1);
                              }}
                              className={`px-2.5 py-1 rounded-[4px] text-[11px] font-semibold whitespace-nowrap transition-colors ${
                                locScope === opt.id
                                  ? 'bg-[var(--maze-accent)] text-white'
                                  : 'text-[var(--maze-text-muted)] hover:text-[var(--maze-text)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        {locScope === 'near_me' && (
                          <div className="inline-flex items-center rounded-[6px] bg-[var(--maze-surface)] p-0.5 border border-[var(--maze-border)]">
                            {(
                              [
                                { km: 10 as const, label: '10 km' },
                                { km: 25 as const, label: '25 km' },
                                { km: 50 as const, label: '50 km' },
                                { km: 0 as const, label: 'Any km' },
                              ] as const
                            ).map((r) => (
                              <button
                                key={r.km}
                                type="button"
                                onClick={() => setGpsRadiusKm(r.km)}
                                className={`px-2 py-1 rounded-[4px] text-[10px] font-semibold whitespace-nowrap transition-colors ${
                                  gpsRadiusKm === r.km
                                    ? 'bg-[var(--maze-accent)] text-white'
                                    : 'text-[var(--maze-text)] hover:bg-[#F6F6F4]'
                                }`}
                              >
                                {r.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {onAddToTrip && (
                      <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--maze-text-muted)]">
                        <span className="font-semibold hidden sm:inline">1-Click Trip:</span>
                        {openTrips.length > 0 ? (
                          <select
                            value={defaultTripId}
                            onChange={(e) => setSelectedTripId(e.target.value)}
                            aria-label="Target trip for quick add"
                            className="min-h-[30px] max-w-[170px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-[11px] font-semibold text-[var(--maze-text)]"
                          >
                            {openTrips.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.title}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="px-2.5 py-1 rounded-[4px] bg-[var(--maze-surface)] border border-[var(--maze-border)] text-[var(--maze-text)] font-semibold whitespace-nowrap">
                            Auto-creates Trip + Fare
                          </span>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setBasketOptimizerOpen(true);
                        void handleRunBasketOptimizer();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[var(--maze-accent)] hover:bg-[#000000] text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                    >
                      <Calculator className="w-3.5 h-3.5" />
                      Optimize Basket
                    </button>
                  </div>
                </div>

                {gpsError && (
                  <p className="text-[11px] font-medium text-[#141414] bg-[#FDE68A] border border-[#FCD34D] rounded-[6px] px-3 py-1.5">
                    {gpsError}
                  </p>
                )}

                {manualLocOpen && (
                  <div className="pt-2 border-t border-[var(--maze-border)] flex flex-wrap items-center gap-2">
                    <select
                      value={manualCounty}
                      onChange={(e) => {
                        const c = e.target.value;
                        setManualCounty(c);
                        setManualTown(townsForCounty(c)[0] || '');
                      }}
                      aria-label="Choose your County"
                      className="min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs font-medium text-[var(--maze-text)]"
                    >
                      {KENYA_COUNTIES.map((c) => (
                        <option key={c.code} value={c.name}>
                          {c.name} County
                        </option>
                      ))}
                    </select>
                    <LocationSearchSelect
                      value={manualTown}
                      county={manualCounty}
                      onChange={(nextTown, matchedCounty) => {
                        setManualTown(nextTown);
                        if (matchedCounty) setManualCounty(matchedCounty);
                      }}
                      size="compact"
                      ariaLabel="Choose your Town"
                      placeholder="Search town or area..."
                      className="min-w-[180px] flex-1 sm:flex-none"
                    />
                    <button
                      type="button"
                      onClick={handleSaveManualLocation}
                      className="px-3.5 py-1.5 rounded-[6px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[#000000] min-h-[34px]"
                    >
                      Save Location
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <CategoryPickerButton
                  department={department}
                  departmentCounts={departmentCounts}
                  accentTone="orange"
                  onSelect={(nextDept) => {
                    setDepartment(nextDept);
                    setPage(1);
                  }}
                />
                
              </div>
            </div>
          )}

          {/* SUB-TAB 1: COMMUNITY MARKET PRICES & 1,500+ KENYAN PRODUCT DIRECTORY */}
          {subTab === 'market' && (
            <>
              <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-lg">
                  <Search className="w-4 h-4 text-[var(--maze-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search product, brand, or scan barcode..."
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] pl-9 pr-24 py-2 text-sm text-[var(--maze-text)] placeholder:text-[var(--maze-text-muted)] focus:border-[var(--maze-accent)] focus:outline-none"
                  />
                  <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    {search && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setPage(1);
                        }}
                        aria-label="Clear search"
                        className="p-1 text-[var(--maze-text-muted)] hover:text-[var(--maze-text)]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      title="Scan Barcode to compare store prices"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] bg-[var(--maze-accent)] hover:bg-[#000000] text-white text-[11px] font-semibold transition-colors"
                    >
                      <ScanBarcode className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Scan</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <select
                    value={countyFilter}
                    onChange={(e) => {
                      setCountyFilter(e.target.value);
                      setPage(1);
                    }}
                    aria-label="Filter by Kenyan county"
                    className="min-h-[38px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 text-xs font-semibold text-[var(--maze-text)]"
                  >
                    {vendorCounties.map((c) => (
                      <option key={c} value={c}>
                        {c === 'All' ? 'All Counties' : c}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setCrowdOnly((v) => !v);
                      setPage(1);
                    }}
                    className={`px-3.5 py-2 rounded-[6px] border text-xs font-semibold transition-colors whitespace-nowrap font-mono tabular-nums ${
                      crowdOnly
                        ? 'bg-[var(--maze-accent)] border-[var(--maze-accent)] text-white'
                        : 'bg-[var(--maze-surface)] border-[var(--maze-border)] text-[var(--maze-text)] hover:bg-[#F6F6F4]'
                    }`}
                  >
                    {crowdOnly ? `Showing Crowd Posts (${filteredPrices.length})` : `Crowd Verified (${filteredPrices.length})`}
                  </button>
                </div>
              </div>

              {/* Travelling & Transport Fare Explorer (Shown when Travelling & Transport department is active) */}
              {department === 'Travelling & Transport' && !crowdOnly && (
                <div className="mt-4 rounded-[8px] border border-[var(--maze-border)] bg-[#F6F6F4] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--maze-text)] flex items-center gap-1.5">
                      <Bus className="w-4 h-4 text-[#0F5132]" />
                      Route &amp; Fare Estimator
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleUseGpsLocation}
                        disabled={gpsLoading}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[var(--maze-surface)] border border-[var(--maze-border)] text-[11px] font-semibold text-[#0F5132] hover:bg-[#ECFDF5] disabled:opacity-60"
                      >
                        <Navigation className="w-3 h-3" />
                        {gpsLoading ? 'Locating...' : 'Use GPS'}
                      </button>
                      <span className="text-[11px] font-semibold text-[var(--maze-text)] font-mono tabular-nums">
                        ~{routeFareEstimate.distanceKm} km · One-Way:{' '}
                        <strong className="text-[#0F5132]">{formatKes(routeFareEstimate.oneWayFareKes)}</strong>{' '}
                        ({formatKes(routeFareEstimate.fareMinKes)}–{formatKes(routeFareEstimate.fareMaxKes)})
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <select
                      value={routeOriginCounty}
                      onChange={(e) => {
                        setRouteOriginCounty(e.target.value);
                        setRouteOriginTown(townsForCounty(e.target.value)[0] || '');
                      }}
                      aria-label="Origin County"
                      className="min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs text-[var(--maze-text)]"
                    >
                      {KENYA_COUNTIES.map((c) => (
                        <option key={c.code} value={c.name}>
                          From: {c.name}
                        </option>
                      ))}
                    </select>
                    <LocationSearchSelect
                      value={routeOriginTown}
                      county={routeOriginCounty}
                      onChange={(nextTown, matchedCounty) => {
                        setRouteOriginTown(nextTown);
                        if (matchedCounty) setRouteOriginCounty(matchedCounty);
                      }}
                      size="compact"
                      ariaLabel="Origin Town"
                      placeholder="From town / stage..."
                    />
                    <select
                      value={routeDestCounty}
                      onChange={(e) => {
                        setRouteDestCounty(e.target.value);
                        setRouteDestTown(townsForCounty(e.target.value)[0] || '');
                      }}
                      aria-label="Destination County"
                      className="min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs text-[var(--maze-text)]"
                    >
                      {KENYA_COUNTIES.map((c) => (
                        <option key={c.code} value={c.name}>
                          To: {c.name}
                        </option>
                      ))}
                    </select>
                    <LocationSearchSelect
                      value={routeDestTown}
                      county={routeDestCounty}
                      onChange={(nextTown, matchedCounty) => {
                        setRouteDestTown(nextTown);
                        if (matchedCounty) setRouteDestCounty(matchedCounty);
                      }}
                      size="compact"
                      ariaLabel="Destination Town"
                      placeholder="To town / stage..."
                    />
                    <select
                      value={routeMode}
                      onChange={(e) => setRouteMode(e.target.value as TransportMode | '')}
                      aria-label="Transport Mode"
                      className="col-span-2 sm:col-span-1 min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs text-[var(--maze-text)]"
                    >
                      <option value="">Any Mode</option>
                      <option value="matatu">Matatu</option>
                      <option value="bus">Bus</option>
                      <option value="shuttle">Shuttle</option>
                      <option value="sgr">SGR Train</option>
                      <option value="boda">Boda Boda</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--maze-text-muted)]">
                    <span className="truncate">
                      Recommended: <strong className="text-[var(--maze-text)]">{routeFareEstimate.operatorHint}</strong>
                    </span>
                    {onAddToTrip && (
                      <button
                        type="button"
                        onClick={() =>
                          onAddToTrip(defaultTripId, {
                            product: `${routeOriginTown} to ${routeDestTown} (${String(routeFareEstimate.mode).toUpperCase()} Fare)`,
                            unit: 'trip',
                            est_price: routeFareEstimate.oneWayFareKes,
                            qty: 2,
                            specs_note: `${routeFareEstimate.operatorHint} · ~${routeFareEstimate.distanceKm} km`,
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[var(--maze-price)] font-mono tabular-nums"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Round-Trip Fare ({formatKes(routeFareEstimate.oneWayFareKes * 2)}) to Trip
                      </button>
                    )}
                  </div>

                  {matchingRoutes.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                      {matchingRoutes.map((rt) => (
                        <div
                          key={rt.id}
                          className="rounded-[8px] bg-[var(--maze-surface)] border border-[var(--maze-border)] px-3 py-2 text-xs flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[var(--maze-text)] truncate flex items-center gap-1">
                              {rt.origin_town} <ArrowRight className="w-3 h-3 shrink-0" /> {rt.destination_town}
                            </p>
                            <p className="text-[10px] text-[var(--maze-text-muted)] truncate">
                              {rt.mode.toUpperCase()} · {rt.operator_hint}
                            </p>
                          </div>
                          <span className="font-mono font-bold text-[#0F5132] shrink-0 tabular-nums">
                            {formatKes(rt.fare_typical_kes)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Live Verified SACCO & Transport Operators */}
                  <div className="pt-2 border-t border-[var(--maze-border)] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-[var(--maze-text)] flex items-center gap-1.5">
                        <Store className="w-3.5 h-3.5 text-[#0F5132]" />
                        SACCO &amp; Transport Operators ({liveTransportOperators.length})
                      </h4>
                      <span className="text-[11px] text-[var(--maze-text-muted)]">
                        Filter by SACCO, bus company, or route corridor
                      </span>
                    </div>

                    {liveTransportOperators.length === 0 ? (
                      <div className="rounded-[8px] bg-[var(--maze-surface)] border border-[var(--maze-border)] px-3 py-2.5 text-xs text-[var(--maze-text-muted)]">
                        No live transport operators match your current search or county filter yet.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {liveTransportOperators.map((op) => {
                          const saccoName = String(op.custom_fields?.sacco_name || op.shop_name || op.brand || 'Transport Operator');
                          const routeCorridor = String(op.custom_fields?.route_corridor || op.product);
                          const estDuration = String(op.custom_fields?.est_duration || op.custom_fields?.eta || '').trim();
                          const departureTime = String(op.custom_fields?.departure_time || '').trim();
                          const stage = String(op.custom_fields?.boarding_stage || '').trim();
                          const seatsLeft = Math.max(0, Number(op.units_remaining || 0));
                          const opThumb = resolveProductThumbnailUrl({
                            product: op.product,
                            brand: op.brand,
                            imageUrl: op.image_url,
                            vendorListingId: op.id,
                            vendorListings,
                            products,
                            marketPrices: prices,
                            purchases,
                          });
                          return (
                            <div
                              key={op.id}
                              className="rounded-[8px] bg-[var(--maze-surface)] border border-[var(--maze-border)] p-3 flex flex-col justify-between gap-2.5"
                            >
                              <div className="space-y-1">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-2 min-w-0">
                                    <ProductThumbnail
                                      title={saccoName}
                                      department="Travelling & Transport"
                                      imageUrl={opThumb}
                                      size="sm"
                                    />
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-[var(--maze-text)] leading-snug break-words">
                                        {saccoName}
                                      </p>
                                      <p className="text-[11px] font-semibold text-[#0F5132] leading-snug break-words">
                                        {routeCorridor}
                                      </p>
                                    </div>
                                  </div>
                                  <span className="font-mono text-xs font-bold text-[var(--maze-text)] tabular-nums shrink-0">
                                    {formatKes(op.price)}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--maze-text-muted)]">
                                  <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] font-mono font-semibold text-[#0F5132] tabular-nums">
                                    {seatsLeft > 0 ? `${seatsLeft} seats left` : 'Full'}
                                  </span>
                                  {estDuration && (
                                    <span className="px-2 py-0.5 rounded-[4px] bg-[#F6F6F4] border border-[var(--maze-border)] text-[var(--maze-text)] font-medium">
                                      Est. {estDuration}
                                    </span>
                                  )}
                                  {departureTime && (
                                    <span className="px-2 py-0.5 rounded-[4px] bg-[#F6F6F4] border border-[var(--maze-border)] text-[var(--maze-text)] font-medium">
                                      Dep {departureTime}
                                    </span>
                                  )}
                                </div>

                                <p className="text-[10px] text-[var(--maze-text-muted)] break-words leading-snug">
                                  {stage ? `${stage} · ` : ''}
                                  {op.town}, {op.county}
                                </p>
                              </div>

                              <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-[var(--maze-border)]">
                                {onAddToTrip ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerQuickAddToTrip(`trv:${op.id}`, {
                                        product: `${saccoName}: ${routeCorridor}`,
                                        brand: saccoName,
                                        unit: op.unit || 'seat',
                                        est_price: op.price,
                                        qty: 1,
                                        preferred_shop: op.shop_name,
                                        vendor_listing_id: op.id,
                                        destination_county: op.county,
                                        destination_town: op.town,
                                        ...(opThumb ? { image_url: opThumb } : {}),
                                        ...(estDuration ? { specs_note: `Est. ${estDuration}` } : {}),
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[var(--maze-accent)] text-white text-[11px] font-semibold hover:bg-[var(--maze-price)]"
                                  >
                                    {justAddedKey === `trv:${op.id}` ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        Added
                                      </>
                                    ) : (
                                      <>
                                        <Plus className="w-3 h-3" />
                                        Add to Trip
                                      </>
                                    )}
                                  </button>
                                ) : (
                                  <span />
                                )}
                                {op.allow_message !== false && op.vendor_uid !== userUid && onMessageUser && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onMessageUser(
                                        op.vendor_uid,
                                        op.vendor_username,
                                        `Route inquiry (${saccoName}): ${routeCorridor}`,
                                        {
                                          shop_name: op.shop_name,
                                          icon: op.vendor_icon,
                                          role: 'vendor',
                                        }
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[var(--maze-accent)] text-white text-[11px] font-semibold hover:bg-[#000000]"
                                  >
                                    <MessageCircle className="w-3 h-3" />
                                    Book / Ask
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Crowd-Shared Price Listings */}
              {filteredPrices.length > 0 && (
                <div className="mt-5 space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <h3 className="text-sm font-semibold text-[var(--maze-text)] tabular-nums">
                      Crowd-Verified Store Prices ({filteredPrices.length})
                    </h3>
                  </div>

                  <div className="space-y-2">
                    {filteredPrices.map((entry) => {
                      const matchedCat = productCatMap.get(entry.product.toLowerCase());
                      const visual = getProductVisual(entry.product, matchedCat);
                      const canManageEntry = Boolean(entry.is_mine || isAdmin);
                      const isEditingThis = editPriceEntry?.id === entry.id;
                      const entryThumb = resolveProductThumbnailUrl({
                        product: entry.product,
                        brand: entry.brand,
                        unit: entry.unit,
                        imageUrl: entry.image_url,
                        vendorListings,
                        products,
                        marketPrices: prices,
                        purchases,
                        extraCatalog,
                      });
                      return (
                        <div
                          key={entry.id}
                          className="p-3 sm:p-3.5 rounded-[8px] border border-[var(--maze-border)] bg-[var(--maze-surface)] space-y-3 hover:border-[var(--maze-accent)]/40 transition-colors"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0 flex-1 flex items-center gap-3">
                              <ProductThumbnail
                                title={entry.product}
                                department={matchedCat}
                                imageUrl={entryThumb}
                                size="md"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-sm font-semibold text-[var(--maze-text)]">
                                    {entry.product}
                                  </span>
                                  {entry.brand && (
                                    <span className="text-xs font-medium text-[var(--maze-text-muted)]">
                                      · {entry.brand}
                                    </span>
                                  )}
                                  <span className="text-xs text-[var(--maze-text-muted)] font-mono tabular-nums">
                                    ({formatQty(entry.qty)} {entry.unit})
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded-[4px] border text-[10px] font-semibold ${visual.badgeClass}`}
                                  >
                                    {visual.department}
                                  </span>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--maze-text-muted)]">
                                  <span className="font-semibold text-[var(--maze-text)]">{entry.store}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    By{' '}
                                    <strong className="font-medium text-[var(--maze-text)]">
                                      {entry.display_name}
                                    </strong>
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatDisplayDate(entry.date)}</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 flex-wrap">
                              <span className="font-mono text-sm font-bold text-[var(--maze-text)] tabular-nums">
                                {formatMoney(entry.price)}
                              </span>

                              <div className="flex items-center gap-1.5 flex-wrap">
                                {onAddToTrip && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerQuickAddToTrip(`mp:${entry.id}`, {
                                        product: entry.product,
                                        brand: entry.brand || undefined,
                                        unit: entry.unit || 'unit(s)',
                                        est_price: entry.price,
                                        qty: Math.max(1, Number(entry.qty) || 1),
                                        preferred_shop: entry.store,
                                        ...(entryThumb ? { image_url: entryThumb } : {}),
                                      })
                                    }
                                    title="Add to Shopping Trip in Planner"
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[var(--maze-price)] min-h-[34px]"
                                  >
                                    {justAddedKey === `mp:${entry.id}` ? (
                                      <>
                                        <Check className="w-3.5 h-3.5" />
                                        Added
                                      </>
                                    ) : (
                                      <>
                                        <Plus className="w-3.5 h-3.5" />
                                        Trip
                                      </>
                                    )}
                                  </button>
                                )}

                                {!entry.anonymous &&
                                  !entry.is_mine &&
                                  entry.allow_message !== false &&
                                  entry.owner_uid &&
                                  entry.owner_uid !== userUid &&
                                  onMessageUser && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onMessageUser(
                                          entry.owner_uid!,
                                          entry.display_name,
                                          `Market inquiry: ${entry.product} at ${entry.store}`,
                                          { role: 'consumer' }
                                        )
                                      }
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] text-xs font-semibold text-[#0F5132] hover:bg-[#D1FAE5] min-h-[34px]"
                                    >
                                      <MessageCircle className="w-3.5 h-3.5" />
                                      Message
                                    </button>
                                  )}

                                {canManageEntry && onUpdatePrice && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditPriceEntry(
                                        isEditingThis
                                          ? null
                                          : {
                                              id: entry.id,
                                              product: entry.product,
                                              brand: entry.brand || '',
                                              qty: String(entry.qty || 1),
                                              unit: entry.unit || 'unit(s)',
                                              store: entry.store,
                                              price: String(entry.price),
                                              anonymous: Boolean(entry.anonymous),
                                              date: entry.date || todayIsoDate(),
                                              image_url: entry.image_url || '',
                                              saving: false,
                                              error: '',
                                            }
                                      )
                                    }
                                    title="Edit price listing"
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-medium text-[var(--maze-text)] hover:bg-[#F6F6F4] min-h-[34px]"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    {isEditingThis ? 'Close' : 'Edit'}
                                  </button>
                                )}

                                {canManageEntry && (
                                  <>
                                    {confirmDeleteId === entry.id ? (
                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          disabled={deletingId === entry.id}
                                          onClick={() => handleOwnDelete(entry.id)}
                                          className="px-3 py-1.5 rounded-[6px] bg-[#DC2626] text-white text-xs font-semibold hover:bg-[#B91C1C]"
                                        >
                                          {deletingId === entry.id ? '...' : 'Confirm'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteId(null)}
                                          className="px-2.5 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs text-[var(--maze-text-muted)]"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(entry.id)}
                                        title="Delete price listing"
                                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-medium text-[var(--maze-text-muted)] hover:text-[#DC2626] hover:border-[#FECACA] hover:bg-[#FEF2F2] min-h-[34px]"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        Delete
                                      </button>
                                    )}
                                  </>
                                )}

                                {!entry.is_mine && onReportPrice && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReportModal({
                                        entry,
                                        reasonPreset: REPORT_REASONS[0],
                                        customNote: '',
                                        saving: false,
                                        error: '',
                                      })
                                    }
                                    title="Report listing"
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-medium text-[var(--maze-text-muted)] hover:text-[var(--maze-accent)] hover:border-[#A3A3A3] hover:bg-[#F0F0F2] min-h-[34px]"
                                  >
                                    <Flag className="w-3.5 h-3.5" />
                                    Report
                                  </button>
                                )}

                                {isAdmin && !entry.is_mine && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setModModal({
                                        entry,
                                        reasonPreset: MODERATION_REASONS[0],
                                        customNote: '',
                                        saving: false,
                                        error: '',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border border-[#A3A3A3] bg-[#F0F0F2] text-xs font-medium text-[var(--maze-accent)] hover:bg-[#F0F0F2] min-h-[34px]"
                                  >
                                    <ShieldAlert className="w-3.5 h-3.5" />
                                    Moderate
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          {isEditingThis && editPriceEntry && (
                            <form
                              onSubmit={handleSaveEditPrice}
                              className="pt-3 border-t border-[var(--maze-border)] grid grid-cols-1 sm:grid-cols-6 gap-2.5"
                            >
                              {editPriceEntry.error && (
                                <p className="sm:col-span-6 text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-[6px] px-2.5 py-1.5">
                                  {editPriceEntry.error}
                                </p>
                              )}
                              <input
                                type="text"
                                value={editPriceEntry.product}
                                onChange={(e) =>
                                  setEditPriceEntry((s) => (s ? { ...s, product: e.target.value } : s))
                                }
                                placeholder="Product"
                                className="sm:col-span-2 min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs"
                              />
                              <input
                                type="text"
                                value={editPriceEntry.brand}
                                onChange={(e) =>
                                  setEditPriceEntry((s) => (s ? { ...s, brand: e.target.value } : s))
                                }
                                placeholder="Brand"
                                className="sm:col-span-1 min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs"
                              />
                              <input
                                type="text"
                                value={editPriceEntry.store}
                                onChange={(e) =>
                                  setEditPriceEntry((s) => (s ? { ...s, store: e.target.value } : s))
                                }
                                placeholder="Store / Market"
                                className="sm:col-span-1 min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs"
                              />
                              <div className="sm:col-span-1 flex gap-1.5">
                                <input
                                  type="number"
                                  step="any"
                                  min="0.01"
                                  value={editPriceEntry.qty}
                                  onChange={(e) =>
                                    setEditPriceEntry((s) => (s ? { ...s, qty: e.target.value } : s))
                                  }
                                  className="w-16 min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2 text-xs font-mono tabular-nums"
                                />
                                <select
                                  value={editPriceEntry.unit}
                                  onChange={(e) =>
                                    setEditPriceEntry((s) => (s ? { ...s, unit: e.target.value } : s))
                                  }
                                  className="flex-1 min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-1.5 text-xs"
                                >
                                  {UNITS.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={editPriceEntry.price}
                                onChange={(e) =>
                                  setEditPriceEntry((s) => (s ? { ...s, price: e.target.value } : s))
                                }
                                placeholder="Price (KES)"
                                className="sm:col-span-1 min-h-[36px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs font-mono tabular-nums"
                              />
                              <div className="sm:col-span-6">
                                <ProductPhotoField
                                  title={editPriceEntry.product || 'Market Item'}
                                  department={productCatMap.get(editPriceEntry.product.trim().toLowerCase())}
                                  imageUrl={editPriceEntry.image_url}
                                  resolvedFallbackUrl={entryThumb}
                                  onChange={(url) =>
                                    setEditPriceEntry((s) => (s ? { ...s, image_url: url } : s))
                                  }
                                  onError={(msg) =>
                                    setEditPriceEntry((s) => (s ? { ...s, error: msg } : s))
                                  }
                                />
                              </div>
                              <div className="sm:col-span-6 flex flex-wrap items-center justify-between gap-2">
                                <label className="inline-flex items-center gap-1.5 text-xs text-[var(--maze-text-muted)] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={editPriceEntry.anonymous}
                                    onChange={(e) =>
                                      setEditPriceEntry((s) =>
                                        s ? { ...s, anonymous: e.target.checked } : s
                                      )
                                    }
                                    className="h-3.5 w-3.5 rounded-[4px] border-[var(--maze-border)] text-[#0F5132]"
                                  />
                                  Post Anonymously
                                </label>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditPriceEntry(null)}
                                    className="px-3 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-semibold text-[var(--maze-text)]"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="submit"
                                    disabled={editPriceEntry.saving}
                                    className="px-3.5 py-1.5 rounded-[6px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[#000000] disabled:opacity-50"
                                  >
                                    {editPriceEntry.saving ? 'Saving...' : 'Save Changes'}
                                  </button>
                                </div>
                              </div>
                            </form>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Kenyan Product Directory (544,710+ Authentic Items Across 15 Departments, Paginated 40/page) */}
              {!crowdOnly && (
                <div className="mt-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--maze-text)] font-mono tabular-nums">
                        Kenyan Market Directory ({totalCatalogMatches.toLocaleString()} matches ·{' '}
                        {(catalogSearchRes.catalog_universe_total || universeStats.total).toLocaleString()} total)
                        {extraCatalogLoading || catalogFetching ? ' · Updating...' : ''}
                      </h3>
                      <p className="text-[11px] text-[var(--maze-text-muted)] mt-0.5">
                        Catalog estimates update live as businesses log products or barcodes are scanned &amp; verified.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openVerifyModalWith({})}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] text-[11px] font-semibold text-[#0F5132] hover:bg-[#D1FAE5]"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-[#0F5132]" />
                        Log / Verify Product
                      </button>
                      {totalCatalogPages > 1 && (
                        <span className="text-xs font-semibold text-[var(--maze-text-muted)] font-mono tabular-nums">
                          Page {safePage} of {totalCatalogPages.toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>

                  {paginatedCatalogRows.length === 0 ? (
                    <div className="py-10 text-center rounded-[10px] bg-[var(--maze-surface)] border border-[#EDE8DF]">
                      <p className="text-sm text-[var(--maze-text-muted)]">
                        No market items match your filter. Switch to &ldquo;Share Prices&rdquo; to post one.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {chunkGridRows(paginatedCatalogRows, 18).map((rowCatalogItems, rowIdx, allRows) => {
                        const rotatedAds =
                          activeAds.length > 0
                            ? Array.from({ length: Math.min(3, activeAds.length) }, (_, offset) =>
                                activeAds[(rowIdx * 2 + offset) % activeAds.length]
                              )
                            : [];
                        const rotatedPromoListings =
                          promoVendorOffers.length > 0
                            ? Array.from(
                                { length: Math.min(4, promoVendorOffers.length) },
                                (_, offset) =>
                                  promoVendorOffers[(rowIdx * 2 + offset) % promoVendorOffers.length]
                              )
                            : [];
                        return (
                          <React.Fragment key={`cat-row-${rowIdx}`}>
                            <div className="maze-bento-grid">
                              {rowCatalogItems.map((item) => {
                                const visual = getProductVisual(item.name, item.department);
                                const itemThumb = resolveProductThumbnailUrl({
                                  product: item.name,
                                  brand: item.brand,
                                  unit: item.unit,
                                  barcode: item.barcode,
                                  imageUrl: item.image_url,
                                  vendorListings,
                                  products,
                                  marketPrices: prices,
                                  purchases,
                                  extraCatalog,
                                });
                                const sourceLabel =
                                  item.verified_source === 'business'
                                    ? 'Business Verified'
                                    : item.verified_source === 'barcode'
                                      ? 'Barcode Verified'
                                      : 'Crowd Verified';
                                return (
                                  <div
                                    key={item.id}
                                    className={`p-3 rounded-[10px] border flex flex-col justify-between gap-2.5 transition-all min-w-0 shadow-xs ${
                                      item.verified
                                        ? 'bg-[#F8FDF9] border-[#A7F3D0] hover:border-[var(--maze-accent)]'
                                        : 'bg-[var(--maze-surface)] border-[#EDE8DF] hover:border-[var(--maze-accent)]/40'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <ProductThumbnail
                                        title={item.name}
                                        department={item.department}
                                        imageUrl={itemThumb}
                                        size="md"
                                      />
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <p className="text-sm font-semibold text-[var(--maze-text)] truncate">
                                            {item.name}
                                          </p>
                                          {item.verified ? (
                                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#15803D] text-[10px] font-sans font-semibold text-white shrink-0">
                                              <ShieldCheck className="w-2.5 h-2.5" />
                                              {sourceLabel}
                                              {item.verified_count && item.verified_count > 1 ? ` ×${item.verified_count}` : ''}
                                            </span>
                                          ) : (
                                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-[#F0F0F2] border border-[#A3A3A3] text-[10px] font-sans font-semibold text-[var(--maze-price)] shrink-0">
                                              Unverified Est.
                                            </span>
                                          )}
                                        </div>
                                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--maze-text-muted)]">
                                          <span
                                            className={`px-2 py-0.5 rounded-[4px] border text-[10px] font-semibold ${visual.badgeClass}`}
                                          >
                                            {item.department}
                                          </span>
                                          {item.brand && (
                                            <span className="font-medium text-[var(--maze-text)] truncate max-w-[110px]">
                                              {item.brand}
                                            </span>
                                          )}
                                          <span className="text-[var(--maze-text-muted)]">·</span>
                                          <span className="truncate max-w-[140px]">
                                            {item.verified_store || item.store_hint}
                                          </span>
                                          {item.verified_updated && (
                                            <span className="text-[10px] text-[var(--maze-text-muted)]">
                                              ({item.verified_updated})
                                            </span>
                                          )}
                                        </div>
                                        {item.specs && (
                                          <p className="mt-0.5 text-[10px] text-[var(--maze-text-muted)] truncate">
                                            {item.specs}
                                          </p>
                                        )}
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--maze-border)]">
                                      {item.ref_price !== null ? (
                                        <span className="font-mono text-xs sm:text-sm font-bold text-[var(--maze-text)] tabular-nums">
                                          {item.verified ? '' : '~'}
                                          {formatMoney(item.ref_price)}
                                          <span className="text-[10px] font-normal text-[var(--maze-text-muted)]">
                                            /{item.unit}
                                          </span>
                                        </span>
                                      ) : (
                                        <span className="text-[11px] font-medium text-[var(--maze-text-muted)]">
                                          Unlisted Ref.
                                        </span>
                                      )}
                                      <div className="flex items-center gap-1 flex-wrap">
                                        {onAddToTrip && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              triggerQuickAddToTrip(`cat:${item.id}`, {
                                                product: item.name,
                                                brand: item.brand || undefined,
                                                unit: item.unit || 'unit(s)',
                                                est_price: item.ref_price ?? 0,
                                                qty: 1,
                                                ...(item.verified_store ? { preferred_shop: item.verified_store } : {}),
                                                ...(itemThumb ? { image_url: itemThumb } : {}),
                                                ...(item.specs ? { specs_note: item.specs } : {}),
                                              })
                                            }
                                            className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-[6px] bg-[var(--maze-accent)] text-[11px] font-semibold text-white hover:bg-[var(--maze-price)] transition-colors"
                                          >
                                            {justAddedKey === `cat:${item.id}` ? (
                                              <>
                                                <Check className="w-3 h-3" />
                                                Added
                                              </>
                                            ) : (
                                              <>
                                                <Plus className="w-3 h-3" />
                                                Trip
                                              </>
                                            )}
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setRadarState({
                                              open: true,
                                              barcode: item.barcode || undefined,
                                              queryName: item.name,
                                              brand: item.brand || undefined,
                                              unit: item.unit || undefined,
                                            })
                                          }
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-semibold text-[#0F5132] hover:bg-[#D1FAE5] transition-colors"
                                        >
                                          Compare
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openVerifyModalWith({
                                              product: item.name,
                                              brand: item.brand || undefined,
                                              barcode: item.barcode || undefined,
                                              unit: item.unit || 'unit(s)',
                                              store: item.verified_store || item.store_hint || '',
                                              price: item.ref_price,
                                              department: item.department,
                                              county: item.verified_county || item.county,
                                              image_url: itemThumb,
                                            })
                                          }
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[var(--maze-surface)] border border-[var(--maze-border)] text-[11px] font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] transition-colors"
                                        >
                                          <Tag className="w-3 h-3" />
                                          {item.verified ? 'Update' : 'Verify'}
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                            {(activeAds.length > 0 || promoVendorOffers.length > 0) &&
                              (rowIdx < allRows.length - 1 ||
                                (allRows.length === 1 && paginatedCatalogRows.length >= 6)) && (
                              <SponsoredAdBanner
                                ads={rotatedAds}
                                promoListings={rotatedPromoListings}
                                variant="row_break"
                                themeIndex={0}
                                onMessageUser={onMessageUser}
                                onSelectPromoListing={(lst) => setQuickViewListing(lst)}
                                onQuickAddPromoListing={
                                  onAddToTrip
                                    ? (lst) => {
                                        const eff =
                                          typeof lst.promo_price === 'number' && lst.promo_price > 0
                                            ? lst.promo_price
                                            : lst.price;
                                        triggerQuickAddToTrip(`catpromo:${lst.id}`, {
                                          product: lst.product,
                                          brand: lst.brand || undefined,
                                          unit: lst.unit || 'unit(s)',
                                          est_price: eff,
                                          qty: 1,
                                          preferred_shop: lst.shop_name,
                                          vendor_listing_id: lst.id,
                                          destination_county: lst.county,
                                          destination_town: lst.town,
                                          ...(lst.image_url ? { image_url: lst.image_url } : {}),
                                          ...(lst.specs ? { specs_note: lst.specs } : {}),
                                        });
                                      }
                                    : undefined
                                }
                              />
                            )}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  )}

                  {totalCatalogPages > 1 && (
                    <div className="pt-2 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 px-3.5 py-2 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] disabled:opacity-45"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        Previous
                      </button>
                      <span className="text-xs font-semibold text-[var(--maze-text-muted)] font-mono tabular-nums">
                        Showing {(safePage - 1) * CATALOG_PAGE_SIZE + 1}–
                        {Math.min(safePage * CATALOG_PAGE_SIZE, totalCatalogMatches)} of{' '}
                        {totalCatalogMatches.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= totalCatalogPages}
                        onClick={() => setPage((p) => Math.min(totalCatalogPages, p + 1))}
                        className="inline-flex items-center gap-1 px-3.5 py-2 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] disabled:opacity-45"
                      >
                        Next
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {crowdOnly && filteredPrices.length === 0 && (
                <div className="mt-5 py-12 text-center rounded-[8px] bg-[#F6F6F4] border border-[var(--maze-border)]">
                  <p className="text-sm text-[var(--maze-text-muted)]">
                    No crowd-shared market prices match your search. Switch to &ldquo;Share Prices&rdquo; to post one.
                  </p>
                </div>
              )}
            </>
          )}

        {/* SUB-TAB 2: SHARE PRICES (From Planner / Purchases with unselect OR Manual Entry) */}
        {subTab === 'share' && (
          <div className="mt-5 space-y-4">
            <div className="rounded-[8px] border border-[#A3A3A3] bg-[#F0F0F2] px-3.5 py-2.5 text-xs text-[#9A3412]">
              Community Privacy Rule: Share only product names, brands, stores, and prices. Never post personal phone numbers, home addresses, or private household details.
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 6 cols: Select from Planner Done or Logged Purchases */}
            <div className="lg:col-span-6 p-4 rounded-[8px] border border-[var(--maze-border)] bg-[#F6F6F4] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--maze-text)]">
                    Share from Your Purchases &amp; Planner
                  </h3>
                  <p className="text-xs text-[var(--maze-text-muted)]">
                    Tick items to publish, or leave unchecked to keep private.
                  </p>
                </div>
                {shareCandidates.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedCandidateKeys.size === shareCandidates.length) {
                        setSelectedCandidateKeys(new Set());
                      } else {
                        setSelectedCandidateKeys(new Set(shareCandidates.map((c) => c.key)));
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4]"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    {selectedCandidateKeys.size === shareCandidates.length
                      ? 'Unselect All'
                      : 'Select All'}
                  </button>
                )}
              </div>

              {bulkFeedback && (
                <p className="text-xs font-medium text-[#0F5132] bg-[#ECFDF5] border border-[#A7F3D0] rounded-[6px] px-3 py-2">
                  {bulkFeedback}
                </p>
              )}

              {shareCandidates.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--maze-text-muted)]">
                  No purchases or priced picked planner items yet. Use the manual form on the right!
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                  {shareCandidates.map((c) => {
                    const checked = selectedCandidateKeys.has(c.key);
                    const storeVal = candidateStores[c.key] ?? c.store;
                    const candThumb = resolveProductThumbnailUrl({
                      product: c.product,
                      brand: c.brand,
                      unit: c.unit,
                      imageUrl: c.image_url,
                      vendorListings,
                      products,
                      marketPrices: prices,
                      purchases,
                      extraCatalog,
                    });
                    return (
                      <div
                        key={c.key}
                        className="p-3 rounded-[8px] bg-[var(--maze-surface)] border border-[var(--maze-border)] space-y-2"
                      >
                        <label className="flex items-start justify-between gap-2 cursor-pointer">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCandidate(c.key)}
                              className="h-4 w-4 rounded-[4px] border-[var(--maze-border)] text-[#0F5132] shrink-0"
                            />
                            <ProductThumbnail
                              title={c.product}
                              department={productCatMap.get(c.product.toLowerCase())}
                              imageUrl={candThumb}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[var(--maze-text)] truncate">
                                {c.product} {c.brand ? `· ${c.brand}` : ''}
                              </p>
                              <p className="text-[11px] text-[var(--maze-text-muted)] font-mono tabular-nums">
                                {c.source} · {formatQty(c.qty)} {c.unit} · {formatDisplayDate(c.date)}
                              </p>
                            </div>
                          </div>
                          <span className="font-mono text-xs font-bold text-[var(--maze-text)] shrink-0 tabular-nums">
                            {formatMoney(c.price)}
                          </span>
                        </label>
                        {checked && (
                          <input
                            type="text"
                            value={storeVal}
                            onChange={(e) =>
                              setCandidateStores((prev) => ({ ...prev, [c.key]: e.target.value }))
                            }
                            placeholder="Store name (required to publish)"
                            className="w-full min-h-[34px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="pt-2 border-t border-[var(--maze-border)] space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBulkShareAnonymous(false)}
                    className={`py-2 px-2.5 rounded-[6px] border text-xs font-semibold ${
                      !bulkShareAnonymous
                        ? 'bg-[var(--maze-accent)] border-[var(--maze-accent)] text-white'
                        : 'bg-[var(--maze-surface)] border-[var(--maze-border)] text-[var(--maze-text)]'
                    }`}
                  >
                    Share as {username}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkShareAnonymous(true)}
                    className={`py-2 px-2.5 rounded-[6px] border text-xs font-semibold ${
                      bulkShareAnonymous
                        ? 'bg-[var(--maze-accent)] border-[var(--maze-accent)] text-white'
                        : 'bg-[var(--maze-surface)] border-[var(--maze-border)] text-[var(--maze-text)]'
                    }`}
                  >
                    Share Anonymously
                  </button>
                </div>
                <button
                  type="button"
                  disabled={bulkSharing || selectedCandidateKeys.size === 0}
                  onClick={handleBulkShareSelected}
                  className="w-full min-h-[40px] rounded-[6px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[#000000] disabled:opacity-50"
                >
                  {bulkSharing
                    ? 'Publishing...'
                    : `Publish ${selectedCandidateKeys.size} Selected Price(s)`}
                </button>
              </div>
            </div>

            {/* Right 6 cols: Manual Price Entry */}
            <form
              onSubmit={handleManualShareSubmit}
              className="lg:col-span-6 p-4 sm:p-5 rounded-[8px] border border-[var(--maze-border)] bg-[#F6F6F4] space-y-3.5"
            >
              <h3 className="text-sm font-semibold text-[var(--maze-text)] flex items-center gap-1.5">
                <Share2 className="w-4 h-4 text-[#0F5132]" />
                Share a Price Manually
              </h3>
              {shareForm.error && (
                <p className="text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-[6px] px-3 py-2">
                  {shareForm.error}
                </p>
              )}
              {shareForm.success && (
                <p className="text-xs text-[#0F5132] bg-[#ECFDF5] border border-[#A7F3D0] rounded-[6px] px-3 py-2">
                  {shareForm.success}
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">Product</label>
                <ProductSearchPicker
                  products={products}
                  purchases={purchases}
                  vendorListings={vendorListings}
                  marketPrices={prices}
                  value={shareForm.product}
                  required
                  onChange={(name, match) =>
                    setShareForm((s) => ({
                      ...s,
                      product: name,
                      brand: match ? match.brand || s.brand : s.brand,
                      image_url: match ? match.image_url || s.image_url : s.image_url,
                    }))
                  }
                />
              </div>

              <ProductPhotoField
                title={shareForm.product || 'Market Item'}
                department={productCatMap.get(shareForm.product.trim().toLowerCase())}
                imageUrl={shareForm.image_url}
                resolvedFallbackUrl={resolveProductThumbnailUrl({
                  product: shareForm.product,
                  brand: shareForm.brand,
                  unit: shareForm.unit,
                  vendorListings,
                  products,
                  marketPrices: prices,
                  purchases,
                  extraCatalog,
                })}
                onChange={(url) => setShareForm((s) => ({ ...s, image_url: url }))}
                onError={(msg) => setShareForm((s) => ({ ...s, error: msg }))}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                    Brand (Optional)
                  </label>
                  <input
                    type="text"
                    value={shareForm.brand}
                    onChange={(e) => setShareForm((s) => ({ ...s, brand: e.target.value }))}
                    placeholder="e.g. Tuzo, Jogoo"
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                    Store / Market *
                  </label>
                  <input
                    type="text"
                    value={shareForm.store}
                    onChange={(e) => setShareForm((s) => ({ ...s, store: e.target.value }))}
                    placeholder="e.g. Naivas, Carrefour"
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                  Barcode / EAN (Optional — verifies item in Kenyan Market Directory)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={shareForm.barcode}
                    onChange={(e) => setShareForm((s) => ({ ...s, barcode: e.target.value }))}
                    placeholder="Scan or enter EAN/UPC barcode..."
                    className="flex-1 min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 text-sm font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setScannerTarget('share');
                      setScannerOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] shrink-0"
                  >
                    <ScanBarcode className="w-4 h-4 text-[#0F5132]" />
                    Scan
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">Qty</label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    value={shareForm.qty}
                    onChange={(e) => setShareForm((s) => ({ ...s, qty: e.target.value }))}
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">Unit</label>
                  <select
                    value={shareForm.unit}
                    onChange={(e) => setShareForm((s) => ({ ...s, unit: e.target.value }))}
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2 text-sm"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                    Price (Ksh)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={shareForm.price}
                    onChange={(e) => setShareForm((s) => ({ ...s, price: e.target.value }))}
                    placeholder="0"
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setShareForm((s) => ({ ...s, anonymous: false }))}
                  className={`py-2 px-2.5 rounded-[6px] border text-xs font-semibold ${
                    !shareForm.anonymous
                      ? 'bg-[var(--maze-accent)] border-[var(--maze-accent)] text-white'
                      : 'bg-[var(--maze-surface)] border-[var(--maze-border)] text-[var(--maze-text)]'
                  }`}
                >
                  With Username ({username})
                </button>
                <button
                  type="button"
                  onClick={() => setShareForm((s) => ({ ...s, anonymous: true }))}
                  className={`py-2 px-2.5 rounded-[6px] border text-xs font-semibold ${
                    shareForm.anonymous
                      ? 'bg-[var(--maze-accent)] border-[var(--maze-accent)] text-white'
                      : 'bg-[var(--maze-surface)] border-[var(--maze-border)] text-[var(--maze-text)]'
                  }`}
                >
                  Anonymously
                </button>
              </div>

              <button
                type="submit"
                disabled={shareForm.saving}
                className="w-full min-h-[40px] rounded-[6px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[#000000] disabled:opacity-60"
              >
                {shareForm.saving ? 'Publishing...' : 'Publish Price to Community'}
              </button>
            </form>
            </div>
          </div>
        )}

        {/* SUB-TAB 4: PROMOTIONS & OFFERS DIRECTORY */}
        {subTab === 'promotions' && (
          <div className="mt-4 space-y-5">
            <div className="rounded-[12px] bg-[var(--maze-accent)] p-4 sm:p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
              <div className="space-y-1">
                <h3 className="text-sm sm:text-base font-extrabold text-white">
                  Business Promotions &amp; Live Store Offers
                </h3>
                <p className="text-xs text-white/90">
                  Direct promotions and SKU offers published by Kenyan shops for in-store pickup.
                </p>
              </div>
              <div className="relative w-full sm:w-64 shrink-0">
                <Search className="w-4 h-4 text-[var(--maze-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={promoSearch}
                  onChange={(e) => setPromoSearch(e.target.value)}
                  placeholder="Filter deals, shops, towns..."
                  className="w-full min-h-[38px] rounded-[8px] border border-white/60 bg-[var(--maze-surface)] text-[var(--maze-text)] pl-9 pr-3 text-xs focus:border-[var(--maze-accent)] focus:outline-none"
                />
              </div>
            </div>

            {filteredPromoAds.length === 0 && filteredPromoSkuOffers.length === 0 ? (
              <div className="py-12 text-center rounded-[12px] bg-[var(--maze-surface)] border border-[#EDE8DF] space-y-2">
                <Megaphone className="w-8 h-8 text-[var(--maze-accent)] mx-auto" />
                <p className="text-sm font-semibold text-[var(--maze-text)]">
                  No promotions or special offers match this filter yet.
                </p>
                <p className="text-xs text-[var(--maze-text-muted)] max-w-md mx-auto">
                  Verified businesses can publish Store Promotions in Maze® Business &rarr; Market &amp; Ads or attach Promo Prices directly on inventory SKUs.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {filteredPromoAds.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-sm font-extrabold text-[var(--maze-text)] px-1 tabular-nums">
                      Published Business Campaigns ({filteredPromoAds.length})
                    </h4>
                    <div className="maze-bento-grid">
                      {filteredPromoAds.map((ad, idx) => {
                        const extUrl = safeExternalLink(ad.link_url);
                        const cardAccent = [
                          'bg-[#FFFDF9] border-[#F0F0F2] hover:border-[var(--maze-accent)]',
                          'bg-[#F8FDF9] border-[#CBEBD8] hover:border-[var(--maze-accent)]',
                          'bg-[#F0F9FF] border-[#BAE6FD] hover:border-[#0284C7]',
                        ][idx % 3];
                        return (
                          <div
                            key={ad.id}
                            className={`rounded-[12px] border p-4 flex flex-col justify-between gap-3 transition-all shadow-xs ${cardAccent}`}
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[var(--maze-accent)] text-white text-[10px] font-sans font-bold">
                                  Business Offer
                                </span>
                                {ad.updated && (
                                  <span className="text-[10px] font-mono tabular-nums text-[var(--maze-text-muted)]">
                                    {ad.updated.slice(0, 10)}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-start gap-3">
                                <ProductThumbnail
                                  title={`${ad.title} ${ad.description}`}
                                  imageUrl={ad.image_url}
                                  size="lg"
                                />
                                <div className="min-w-0 flex-1">
                                  <h5 className="text-sm font-bold text-[var(--maze-text)] leading-snug break-words">
                                    {ad.title}
                                  </h5>
                                  <p className="text-xs font-semibold text-[#0F5132] mt-0.5 truncate">
                                    {ad.shop_name || ad.sponsor}
                                  </p>
                                  {(ad.county || ad.town || ad.exact_location) && (
                                    <p className="text-[11px] text-[var(--maze-text-muted)] flex items-start gap-1 mt-0.5">
                                      <MapPin className="w-3 h-3 text-[var(--maze-text-muted)] shrink-0 mt-0.5" />
                                      <span className="truncate">
                                        {[ad.exact_location, ad.town, ad.county].filter(Boolean).join(' · ')}
                                      </span>
                                    </p>
                                  )}
                                </div>
                              </div>
                              <p className="text-xs text-[var(--maze-text)] leading-relaxed whitespace-pre-wrap">
                                {ad.description}
                              </p>
                              {(ad.offer_policy || ad.payment_method) && (
                                <div className="rounded-[8px] bg-[var(--maze-surface)]/85 border border-[var(--maze-border)] p-2.5 space-y-1 text-[11px] text-[var(--maze-text-muted)]">
                                  {ad.offer_policy && (
                                    <p className="flex items-start gap-1.5">
                                      <ShieldCheck className="w-3.5 h-3.5 text-[#0F5132] shrink-0 mt-0.5" />
                                      <span>{ad.offer_policy}</span>
                                    </p>
                                  )}
                                  {ad.payment_method && (
                                    <p className="flex items-start gap-1.5">
                                      <CreditCard className="w-3.5 h-3.5 text-[var(--maze-text-muted)] shrink-0 mt-0.5" />
                                      <span>{ad.payment_method}</span>
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--maze-border)]">
                              {extUrl ? (
                                <a
                                  href={extUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4]"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  View Link
                                </a>
                              ) : (
                                <span className="text-[11px] text-[var(--maze-text-muted)]">
                                  {ad.contact_info || 'Direct in-store offer'}
                                </span>
                              )}

                              {ad.owner_uid && ad.owner_username && ad.owner_uid !== userUid && onMessageUser && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onMessageUser(
                                      ad.owner_uid!,
                                      ad.owner_username!,
                                      `Promotion inquiry: ${ad.title}`,
                                      {
                                        shop_name: ad.shop_name || ad.sponsor,
                                        role: 'vendor',
                                      }
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] bg-[var(--maze-accent)] hover:bg-[#000000] text-white text-xs font-semibold"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                  Message Shop
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {filteredPromoSkuOffers.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-sm font-extrabold text-[var(--maze-text)] px-1 tabular-nums">
                      Discounted Shelf Offers ({filteredPromoSkuOffers.length})
                    </h4>
                    <div className="maze-bento-grid">
                      {filteredPromoSkuOffers.map((v) => {
                        const vertical = getBusinessVertical(v.business_type || v.category);
                        const dealPrice = v.promo_price && v.promo_price > 0 ? v.promo_price : v.price;
                        const stockBadge = getStockAvailabilityBadge(
                          v.units_remaining,
                          v.initial_stock,
                          v.stock_display_mode || 'exact',
                          { safetyBuffer: v.safety_buffer }
                        );
                        const cleanStockLabel =
                          stockBadge.tier === 'out'
                            ? 'Out of Stock'
                            : stockBadge.tier === 'exact'
                              ? `${stockBadge.label.replace(/^Stock left:\s*/i, '')} left`
                              : stockBadge.tier === 'critical' || stockBadge.tier === 'moderate'
                                ? 'Few Left'
                                : 'In Stock';
                        const thumb = resolveProductThumbnailUrl({
                          product: v.product,
                          brand: v.brand,
                          unit: v.unit,
                          barcode: v.barcode,
                          imageUrl: v.image_url,
                          vendorListingId: v.id,
                          vendorListings,
                          products,
                          marketPrices: prices,
                          purchases,
                          extraCatalog,
                        });
                        const distPromoKm = consumerLocation
                          ? estimateDistanceBetweenLocationsKm(consumerLocation, {
                              county: v.county,
                              town: v.town,
                            })
                          : null;
                        return (
                          <div
                            key={`promo:${v.id}`}
                            className="rounded-[12px] border border-[#FECACA] bg-[var(--maze-surface)] p-4 flex flex-col justify-between gap-3 hover:border-[#DC2626] hover:shadow-sm transition-all"
                          >
                            <div className="space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#DC2626] text-white text-[10px] font-sans font-bold">
                                  {v.promo_label || "Today's Deal"}
                                </span>
                                <div className="text-right shrink-0 space-y-0.5 tabular-nums">
                                  {v.promo_price && v.promo_price > 0 && v.price > v.promo_price ? (
                                    <>
                                      <div className="flex items-baseline justify-end gap-1.5">
                                        <span className="font-mono text-sm font-extrabold text-[var(--maze-accent)]">
                                          {formatMoney(dealPrice)}
                                        </span>
                                        <span className="font-mono text-[10px] text-[#94A3B8] line-through">
                                          {formatMoney(v.price)}
                                        </span>
                                      </div>
                                      <span className="inline-block text-[10px] font-sans font-bold text-[#15803D]">
                                        Save {formatMoney(Math.max(0, v.price - dealPrice))}
                                      </span>
                                    </>
                                  ) : (
                                    <span className="font-mono text-sm font-bold text-[#0F5132]">
                                      {formatMoney(dealPrice)}
                                      <span className="text-[11px] font-normal text-[var(--maze-text-muted)]">/{v.unit}</span>
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-start gap-3">
                                <ProductThumbnail
                                  title={v.product}
                                  department={vertical.id}
                                  imageUrl={thumb}
                                  size="md"
                                />
                                <div className="min-w-0 flex-1">
                                  <h5 className="text-sm font-semibold text-[var(--maze-text)] leading-snug break-words">
                                    {v.product}
                                  </h5>
                                  <p className="text-xs font-semibold text-[#0F5132] mt-0.5 truncate">
                                    {v.shop_name}
                                  </p>
                                  <p className="text-[11px] text-[var(--maze-text-muted)] flex flex-wrap items-center gap-1">
                                    <MapPin className="w-3 h-3 text-[var(--maze-text-muted)] shrink-0" />
                                    <span className="truncate">
                                      {v.exact_location}, {v.town}, {v.county}
                                    </span>
                                    {distPromoKm !== null && (
                                      <span className="px-1.5 py-0.5 rounded-[4px] bg-[#F6F6F4] border border-[var(--maze-border)] text-[var(--maze-text)] font-mono text-[10px] font-semibold">
                                        ~{distPromoKm} km
                                      </span>
                                    )}
                                  </p>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--maze-border)]">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-sans font-semibold tracking-normal leading-tight ${
                                  stockBadge.tier === 'out'
                                    ? 'bg-[#475569] text-white'
                                    : stockBadge.tier === 'critical' || stockBadge.tier === 'moderate'
                                      ? 'bg-[var(--maze-price)] text-white'
                                      : 'bg-[#15803D] text-white'
                                }`}
                              >
                                {cleanStockLabel}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {onAddToTrip && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerQuickAddToTrip(`promo:${v.id}`, {
                                        product: v.product,
                                        brand: v.brand || undefined,
                                        unit: v.unit || 'unit(s)',
                                        est_price: dealPrice,
                                        qty: 1,
                                        preferred_shop: v.shop_name,
                                        vendor_listing_id: v.id,
                                        destination_county: v.county,
                                        destination_town: v.town,
                                        ...(thumb ? { image_url: thumb } : {}),
                                        ...(v.specs ? { specs_note: v.specs } : {}),
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[7px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[var(--maze-price)]"
                                  >
                                    {justAddedKey === `promo:${v.id}` ? (
                                      <>
                                        <Check className="w-3.5 h-3.5" />
                                        Added
                                      </>
                                    ) : (
                                      <>
                                        <Plus className="w-3.5 h-3.5" />
                                        Trip
                                      </>
                                    )}
                                  </button>
                                )}
                                {v.allow_message !== false && v.vendor_uid !== userUid && onMessageUser && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onMessageUser(
                                        v.vendor_uid,
                                        v.vendor_username,
                                        `Offer inquiry (${v.shop_name}): ${v.product} at ${formatMoney(dealPrice)}`,
                                        {
                                          shop_name: v.shop_name,
                                          icon: v.vendor_icon,
                                          role: 'vendor',
                                        }
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[#000000]"
                                  >
                                    <MessageCircle className="w-3.5 h-3.5" />
                                    Message
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        </div>
        );
      })()}

      {/* Expandable Sponsored Promotions Grid (Market & Share Views) */}
      {subTab !== 'vendors' && subTab !== 'promotions' && subTab !== 'events' && subTab !== 'food' && subTab !== 'landing' && activeAds.length > 0 && (
        <SponsoredAdBanner
          ads={activeAds}
          heading="Sponsored Offers"
          accent="blue"
          onMessageUser={onMessageUser}
        />
      )}

      {/* Upcoming Local Events Strip */}
      {subTab === 'events' && <div id="market-prices-events" className="scroll-mt-24">
      <EventsSection
        events={events.filter((event) => !exploreSearch.trim() || `${event.title} ${event.venue} ${event.description}`.toLowerCase().includes(exploreSearch.trim().toLowerCase()))}
        token={token}
        userUid={userUid}
        username={username}
        userAdmin={isAdmin}
        isAuthenticated={Boolean(username)}
        compact
        accent="orange"
        onEventsUpdated={(next) => onEventsUpdated?.(next)}
      />
      </div>

      <BarcodeScannerModal
        open={scannerOpen}
        accent="blue"
        onClose={() => {
          setScannerOpen(false);
          setScannerTarget('radar');
        }}
        onDetected={(barcode) => {
          setScannerOpen(false);
          if (scannerTarget === 'share') {
            setShareForm((s) => ({ ...s, barcode }));
            setScannerTarget('radar');
            return;
          }
          if (scannerTarget === 'verify') {
            setVerifyModal((m) => ({ ...m, barcode }));
            setScannerTarget('radar');
            return;
          }
          setRadarState({ open: true, barcode });
        }}
      />

      <BarcodeComparisonSheet
        open={radarState.open}
        barcode={radarState.barcode}
        queryName={radarState.queryName}
        brand={radarState.brand}
        unit={radarState.unit}
        vendorListings={vendorListings}
        marketPrices={prices}
        extraCatalog={extraCatalog}
        householdProducts={products}
        trips={trips}
        consumerLocation={consumerLocation}
        onClose={() => setRadarState({ open: false })}
        onAddToTrip={onAddToTrip}
        onMessageUser={onMessageUser}
        onVerifyPrice={(prefill) => {
          setRadarState({ open: false });
          openVerifyModalWith(prefill);
        }}
        onScanAnother={() => {
          setRadarState({ open: false });
          setScannerTarget('radar');
          setScannerOpen(true);
        }}
      />

      {/* Basket Optimiser v2 & Price Alerts Modals */}
      <BasketOptimizerV2Panel
        open={basketOptimizerOpen}
        onClose={() => setBasketOptimizerOpen(false)}
        itemsCount={buildDemandItemsForOptimizer().length}
        customItemsText={basketCustomItemsText}
        onChangeCustomItemsText={setBasketCustomItemsText}
        originLabel={
          consumerLocation
            ? `${consumerLocation.town}, ${consumerLocation.county}`
            : 'Nairobi CBD, Nairobi'
        }
        transportMode={basketTransportMode}
        onChangeTransportMode={(mode) => setBasketTransportMode(mode)}
        loading={basketOptimizing}
        error={basketError}
        result={basketResult}
        onRunOptimize={() => void handleRunBasketOptimizer()}
        onApplyOption={onAddToTrip ? handleApplyBasketOptionToTrip : undefined}
      />

      <PriceAlertsPanel
        open={priceAlertsOpen}
        onClose={() => setPriceAlertsOpen(false)}
        token={token}
        vendorListings={vendorListings}
        county={consumerLocation?.county || (countyFilter !== 'All' ? countyFilter : null)}
        town={consumerLocation?.town || null}
        onUnreadCountChange={(cnt) => setUnreadAlertsCount(cnt)}
      />

      {/* Admin Moderation Modal */}
      {modModal.entry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/60 p-4">
          <form
            onSubmit={handleAdminModerate}
            className="w-full max-w-md bg-[var(--maze-surface)] rounded-[8px] border border-[var(--maze-border)] flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-[var(--maze-border)] flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-[var(--maze-text)] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[var(--maze-accent)]" />
                Remove &amp; Notify Author
              </h3>
              <button
                type="button"
                onClick={() => setModModal((s) => ({ ...s, entry: null }))}
                className="text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {modModal.error && (
                <p className="text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-[6px] px-3 py-2">
                  {modModal.error}
                </p>
              )}

              <div className="p-3 rounded-[6px] bg-[#F6F6F4] border border-[var(--maze-border)] text-xs text-[var(--maze-text-muted)] space-y-1">
                <p className="font-semibold text-[var(--maze-text)] font-mono tabular-nums">
                  {modModal.entry.product} · {formatMoney(modModal.entry.price)}
                </p>
                <p>
                  Store: {modModal.entry.store} · Posted by {modModal.entry.display_name}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                  Removal Reason (Sent privately to author&apos;s Support Chat)
                </label>
                <select
                  value={modModal.reasonPreset}
                  onChange={(e) => setModModal((s) => ({ ...s, reasonPreset: e.target.value }))}
                  className="w-full min-h-[42px] rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm bg-[var(--maze-surface)]"
                >
                  {MODERATION_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                  Additional Note (Optional)
                </label>
                <textarea
                  rows={3}
                  value={modModal.customNote}
                  onChange={(e) => setModModal((s) => ({ ...s, customNote: e.target.value }))}
                  placeholder="Explain why this price post was removed..."
                  className="w-full rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="p-4 border-t border-[var(--maze-border)] flex justify-end gap-2 shrink-0 bg-[var(--maze-surface)] rounded-b-[8px]">
              <button
                type="button"
                onClick={() => setModModal((s) => ({ ...s, entry: null }))}
                className="px-4 py-2 rounded-[6px] border border-[var(--maze-border)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modModal.saving}
                className="px-4 py-2 rounded-[6px] bg-[#DC2626] text-white text-xs font-semibold hover:bg-[#B91C1C] disabled:opacity-60 min-h-[40px]"
              >
                {modModal.saving ? 'Removing...' : 'Remove & Send Notice'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Ads Manager Modal */}
      {adsModalOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/60 p-3 sm:p-4">
          <form
            onSubmit={handleAdSubmit}
            className="w-full max-w-2xl bg-[var(--maze-surface)] rounded-[8px] border border-[var(--maze-border)] flex flex-col max-h-[92vh]"
          >
            <div className="px-5 py-4 border-b border-[var(--maze-border)] flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-[var(--maze-text)]">Sponsored Promotions Manager</h3>
                <p className="text-xs text-[var(--maze-text-muted)]">
                  Approve vendor ad requests, pause, edit, or publish promotions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdsModalOpen(false)}
                className="text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] p-1 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-5 flex-1 min-h-0">
              {ads.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--maze-text)] tabular-nums">
                    Promotions &amp; Vendor Submissions ({ads.length})
                  </h4>
                  <div className="border border-[var(--maze-border)] rounded-[8px] divide-y divide-[#E5E7EB]">
                    {ads.map((ad) => {
                      const live = isAdLive(ad);
                      const statusLabel =
                        ad.status === 'suspended'
                          ? 'Suspended'
                          : ad.status === 'unpaid'
                            ? 'Unpaid Draft'
                            : ad.status === 'pending'
                              ? 'Pending Approval'
                              : live
                                ? 'Live / Published'
                                : 'Paused';
                      return (
                      <div
                        key={ad.id}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-[11px] font-semibold ${
                                live
                                  ? 'text-[#0F5132]'
                                  : ad.status === 'suspended'
                                    ? 'text-[#DC2626]'
                                    : ad.status === 'pending' || ad.status === 'unpaid'
                                      ? 'text-[var(--maze-accent)]'
                                      : 'text-[var(--maze-text-muted)]'
                              }`}
                            >
                              {statusLabel}
                            </span>
                            <span className="text-sm font-semibold text-[var(--maze-text)] truncate">
                              {ad.title}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--maze-text-muted)] truncate">
                            {ad.shop_name || ad.sponsor}
                            {ad.town ? ` · ${ad.town}` : ''}
                            {ad.mpesa_receipt ? ` · M-Pesa: ${ad.mpesa_receipt}` : ''}
                          </p>
                          {(ad.offer_policy || ad.payment_method) && (
                            <p className="text-[11px] text-[var(--maze-text-muted)] truncate mt-0.5">
                              {[ad.offer_policy, ad.payment_method].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onModerateAd
                                ? onModerateAd(ad.id, live ? 'suspended' : 'published')
                                : onToggleAd(ad.id)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[var(--maze-border)] text-xs font-medium text-[var(--maze-text)] hover:bg-[#F6F6F4] min-h-[34px]"
                          >
                            {live ? (
                              <>
                                <PauseCircle className="w-3.5 h-3.5 text-[var(--maze-accent)]" />
                                Suspend
                              </>
                            ) : (
                              <>
                                <PlayCircle className="w-3.5 h-3.5 text-[#0F5132]" />
                                Publish
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setAdForm({
                                id: ad.id,
                                title: ad.title,
                                description: ad.description,
                                sponsor: ad.sponsor,
                                link_url: ad.link_url,
                                image_url: ad.image_url,
                                active: ad.active,
                                saving: false,
                                error: '',
                              })
                            }
                            className="px-2.5 py-1.5 rounded-[6px] border border-[var(--maze-border)] text-xs font-medium text-[#0F5132] hover:bg-[#ECFDF5] min-h-[34px]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteAd(ad.id)}
                            aria-label="Delete ad"
                            className="p-1.5 rounded-[6px] border border-[var(--maze-border)] text-[var(--maze-text-muted)] hover:text-[#DC2626] hover:border-[#FECACA] min-h-[34px] min-w-[34px] flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-3 pt-1">
                <h4 className="text-xs font-semibold text-[var(--maze-text)]">
                  {adForm.id ? 'Edit Promotion' : 'Publish New Promotion'}
                </h4>

                {adForm.error && (
                  <p className="text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-[6px] px-3 py-2">
                    {adForm.error}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                      Ad Headline
                    </label>
                    <input
                      type="text"
                      value={adForm.title}
                      onChange={(e) => setAdForm((s) => ({ ...s, title: e.target.value }))}
                      maxLength={80}
                      placeholder="e.g. Weekend Sugar & Flour Offer"
                      className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                      Sponsor / Store Name
                    </label>
                    <input
                      type="text"
                      value={adForm.sponsor}
                      onChange={(e) => setAdForm((s) => ({ ...s, sponsor: e.target.value }))}
                      maxLength={60}
                      placeholder="e.g. Naivas Supermarket"
                      className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={adForm.description}
                    onChange={(e) => setAdForm((s) => ({ ...s, description: e.target.value }))}
                    maxLength={220}
                    placeholder="Short promotional copy (max 220 characters)"
                    className="w-full rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                      Link URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={adForm.link_url}
                      onChange={(e) => setAdForm((s) => ({ ...s, link_url: e.target.value }))}
                      placeholder="https://..."
                      className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                      Image URL (Optional)
                    </label>
                    <input
                      type="text"
                      value={adForm.image_url}
                      onChange={(e) => setAdForm((s) => ({ ...s, image_url: e.target.value }))}
                      placeholder="https://... or upload/take photo below"
                      className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <ProductPhotoField
                  title={adForm.title || adForm.sponsor || 'Sponsored Ad'}
                  imageUrl={adForm.image_url}
                  label="Ad Banner Photo (Upload, Take Photo, or 4K URL)"
                  onChange={(url) => setAdForm((s) => ({ ...s, image_url: url }))}
                  onError={(msg) => setAdForm((s) => ({ ...s, error: msg }))}
                />

                <label className="flex items-center gap-2 text-xs font-medium text-[var(--maze-text)] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={adForm.active}
                    onChange={(e) => setAdForm((s) => ({ ...s, active: e.target.checked }))}
                    className="h-4 w-4 rounded-[4px] border-[var(--maze-border)] text-[#0F5132]"
                  />
                  <span>Publish immediately as Active</span>
                </label>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-3.5 border-t border-[var(--maze-border)] flex flex-wrap items-center justify-end gap-2 shrink-0 bg-[var(--maze-surface)] rounded-b-[8px]">
              <button
                type="button"
                onClick={resetAdForm}
                className="px-3.5 py-2 rounded-[6px] border border-[var(--maze-border)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] min-h-[40px]"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setAdsModalOpen(false)}
                className="px-3.5 py-2 rounded-[6px] border border-[var(--maze-border)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] min-h-[40px]"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={adForm.saving}
                className="px-4 py-2 rounded-[6px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[#000000] disabled:opacity-60 min-h-[40px] whitespace-nowrap"
              >
                {adForm.saving ? 'Saving...' : adForm.id ? 'Save Ad' : 'Publish Ad'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Community Report Price Modal */}
      {reportModal.entry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/60 p-4">
          <form
            onSubmit={handleReportSubmit}
            className="w-full max-w-md bg-[var(--maze-surface)] rounded-[8px] border border-[var(--maze-border)] flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-[var(--maze-border)] flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-[var(--maze-text)] flex items-center gap-2">
                <Flag className="w-4 h-4 text-[var(--maze-accent)]" />
                Report Price Listing
              </h3>
              <button
                type="button"
                onClick={() => setReportModal((s) => ({ ...s, entry: null }))}
                className="text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              {reportModal.error && (
                <p className="text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-[6px] px-3 py-2">
                  {reportModal.error}
                </p>
              )}
              <div className="p-3 rounded-[6px] bg-[#F6F6F4] border border-[var(--maze-border)] text-xs text-[var(--maze-text-muted)] space-y-1">
                <p className="font-semibold text-[var(--maze-text)] font-mono tabular-nums">
                  {reportModal.entry.product} · {formatMoney(reportModal.entry.price)}
                </p>
                <p>
                  Store: {reportModal.entry.store} · By {reportModal.entry.display_name}
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                  Reason for Report
                </label>
                <select
                  value={reportModal.reasonPreset}
                  onChange={(e) => setReportModal((s) => ({ ...s, reasonPreset: e.target.value }))}
                  className="w-full min-h-[42px] rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm bg-[var(--maze-surface)]"
                >
                  {REPORT_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--maze-text)] mb-1">
                  Additional Details (Optional)
                </label>
                <textarea
                  rows={2}
                  value={reportModal.customNote}
                  onChange={(e) => setReportModal((s) => ({ ...s, customNote: e.target.value }))}
                  placeholder="Describe the issue..."
                  className="w-full rounded-[6px] border border-[var(--maze-border)] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="p-4 border-t border-[var(--maze-border)] flex justify-end gap-2 shrink-0 bg-[var(--maze-surface)] rounded-b-[8px]">
              <button
                type="button"
                onClick={() => setReportModal((s) => ({ ...s, entry: null }))}
                className="px-4 py-2 rounded-[6px] border border-[var(--maze-border)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reportModal.saving}
                className="px-4 py-2 rounded-[6px] bg-[var(--maze-accent)] text-white text-xs font-semibold hover:bg-[var(--maze-price)] disabled:opacity-60 min-h-[40px]"
              >
                {reportModal.saving ? 'Reporting...' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Verify / Update Kenyan Market Directory Modal */}
      {verifyModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Verify or Update Kenyan Market Directory Price"
        >
          <form
            onSubmit={handleVerifyDirectorySubmit}
            className="w-full max-w-lg bg-[var(--maze-surface)] rounded-[8px] border border-[var(--maze-border)] flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-[var(--maze-border)] flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-[var(--maze-text)] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0F5132]" />
                  Verify Kenyan Market Price
                </h3>
                <p className="text-xs text-[var(--maze-text-muted)] mt-0.5">
                  Replaces unverified reference estimates with a real shop or barcode-scanned price.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVerifyModal((m) => ({ ...m, open: false }))}
                aria-label="Close verify price modal"
                className="text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3.5 text-xs">
              {verifyModal.error && (
                <p className="text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-[6px] px-3 py-2">
                  {verifyModal.error}
                </p>
              )}
              {verifyModal.success && (
                <p className="text-xs text-[#0F5132] bg-[#ECFDF5] border border-[#A7F3D0] rounded-[6px] px-3 py-2">
                  {verifyModal.success}
                </p>
              )}

              <div>
                <label className="block font-semibold text-[var(--maze-text)] mb-1">Product Name *</label>
                <input
                  type="text"
                  value={verifyModal.product}
                  onChange={(e) => setVerifyModal((m) => ({ ...m, product: e.target.value }))}
                  placeholder="e.g. Pembe Maize Meal 2kg"
                  required
                  className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Brand (Optional)</label>
                  <input
                    type="text"
                    value={verifyModal.brand}
                    onChange={(e) => setVerifyModal((m) => ({ ...m, brand: e.target.value }))}
                    placeholder="e.g. Pembe, Tuzo"
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Barcode / EAN (Optional)</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={verifyModal.barcode}
                      onChange={(e) => setVerifyModal((m) => ({ ...m, barcode: e.target.value }))}
                      placeholder="616..."
                      className="flex-1 min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 text-sm font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setScannerTarget('verify');
                        setScannerOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 min-h-[40px] rounded-[6px] border border-[var(--maze-border)] bg-[#F6F6F4] font-semibold text-[var(--maze-text)] hover:bg-[#E5E7EB]/60 shrink-0"
                    >
                      <ScanBarcode className="w-4 h-4 text-[#0F5132]" />
                      Scan
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Verified Price (KES) *</label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    value={verifyModal.price}
                    onChange={(e) => setVerifyModal((m) => ({ ...m, price: e.target.value }))}
                    placeholder="185"
                    required
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 text-sm font-mono font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Unit</label>
                  <select
                    value={verifyModal.unit}
                    onChange={(e) => setVerifyModal((m) => ({ ...m, unit: e.target.value }))}
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-2.5 text-sm bg-[var(--maze-surface)]"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Department</label>
                  <select
                    value={verifyModal.department}
                    onChange={(e) => setVerifyModal((m) => ({ ...m, department: e.target.value }))}
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-2.5 text-sm bg-[var(--maze-surface)]"
                  >
                    {BUSINESS_VERTICALS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.shortLabel}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Shop / Branch *</label>
                  <input
                    type="text"
                    value={verifyModal.store}
                    onChange={(e) => setVerifyModal((m) => ({ ...m, store: e.target.value }))}
                    placeholder="e.g. Magunas Nyeri / Mama Njeri Shop"
                    required
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">County</label>
                  <select
                    value={verifyModal.county}
                    onChange={(e) => setVerifyModal((m) => ({ ...m, county: e.target.value }))}
                    className="w-full min-h-[40px] rounded-[6px] border border-[var(--maze-border)] px-2.5 text-sm bg-[var(--maze-surface)]"
                  >
                    <option value="">Select County...</option>
                    {KENYA_COUNTIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <ProductPhotoField
                title={verifyModal.product || 'Catalog Item'}
                department={verifyModal.department}
                imageUrl={verifyModal.image_url}
                resolvedFallbackUrl={resolveProductThumbnailUrl({
                  product: verifyModal.product,
                  brand: verifyModal.brand,
                  unit: verifyModal.unit,
                  barcode: verifyModal.barcode,
                  vendorListings,
                  products,
                  marketPrices: prices,
                  purchases,
                  extraCatalog,
                })}
                label="Verified Catalog Photo (Optional)"
                onChange={(url) => setVerifyModal((m) => ({ ...m, image_url: url }))}
                onError={(msg) => setVerifyModal((m) => ({ ...m, error: msg }))}
              />

              <label className="inline-flex items-center gap-2 text-xs text-[var(--maze-text-muted)] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={verifyModal.also_share_crowd}
                  onChange={(e) =>
                    setVerifyModal((m) => ({ ...m, also_share_crowd: e.target.checked }))
                  }
                  className="rounded-[4px] border-[var(--maze-border)] text-[#0F5132]"
                />
                Also publish price report to Community Market Prices feed
              </label>
            </div>

            <div className="p-4 border-t border-[var(--maze-border)] flex justify-end gap-2 shrink-0 bg-[var(--maze-surface)] rounded-b-[8px]">
              <button
                type="button"
                onClick={() => setVerifyModal((m) => ({ ...m, open: false }))}
                className="px-4 py-2 rounded-[6px] border border-[var(--maze-border)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[#F6F6F4] min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={verifyModal.saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[var(--maze-accent)] hover:bg-[#000000] text-white text-xs font-semibold disabled:opacity-60 min-h-[40px]"
              >
                <ShieldCheck className="w-4 h-4" />
                {verifyModal.saving ? 'Saving...' : 'Verify & Update Directory'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 3. PRODUCT & STORE QUICK-VIEW MODAL */}
      {quickViewListing && (() => {
        const qv = quickViewListing;
        const vertical = getBusinessVertical(qv.business_type || qv.category);
        const customBadges = formatCustomFieldBadges(qv.custom_fields, vertical.id, 12);
        const priceVis = canShopperSeeFullPrice(qv, consumerLocation);
        const hasPromoPrice = typeof qv.promo_price === 'number' && qv.promo_price > 0;
        const hasDiscount = hasPromoPrice && qv.price > qv.promo_price!;
        const discountPct = hasDiscount
          ? Math.round(((qv.price - qv.promo_price!) / qv.price) * 100)
          : 0;
        const effectivePrice = hasPromoPrice ? qv.promo_price! : qv.price;
        const rawBadge = getStockAvailabilityBadge(
          qv.units_remaining,
          qv.initial_stock,
          qv.stock_display_mode || 'exact',
          { safetyBuffer: qv.safety_buffer }
        );
        const stockLabel =
          rawBadge.tier === 'out'
            ? 'Out of Stock'
            : rawBadge.tier === 'exact'
              ? `${rawBadge.label.replace(/^Stock left:\s*/i, '')} left`
              : rawBadge.tier === 'critical' || rawBadge.tier === 'moderate'
                ? 'Few Left'
                : 'In Stock';
        const distanceKm = consumerLocation
          ? estimateDistanceBetweenLocationsKm(consumerLocation, {
              county: qv.county,
              town: qv.town,
            })
          : null;
        const qvThumb = resolveProductThumbnailUrl({
          product: qv.product,
          brand: qv.brand,
          unit: qv.unit,
          barcode: qv.barcode,
          canonicalKey: qv.canonical_key,
          imageUrl: qv.image_url,
          vendorListingId: qv.id,
          vendorListings,
          products,
          marketPrices: prices,
          purchases,
          extraCatalog,
        });

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 backdrop-blur-[2px] p-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Product quick view: ${qv.product}`}
            onClick={() => setQuickViewListing(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl bg-[var(--maze-surface)] rounded-[12px] border border-[var(--maze-border)] overflow-hidden flex flex-col max-h-[90vh] shadow-xl"
            >
              {/* Modal Top Bar */}
              <div className="px-5 py-3.5 border-b border-[var(--maze-border)] flex items-center justify-between gap-3 bg-[var(--maze-surface)] shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="px-2.5 py-0.5 rounded-[5px] border text-[11px] font-bold shrink-0"
                    style={{
                      backgroundColor: vertical.theme.tintBgCss,
                      borderColor: vertical.theme.tintBorderCss,
                      color: vertical.theme.tintTextHex,
                    }}
                  >
                    {vertical.shortLabel}
                  </span>
                  {qv.item_mode && (
                    <span className="px-2.5 py-0.5 rounded-[5px] bg-[#F8FAFC] border border-[var(--maze-border)] text-[var(--maze-text)] text-[11px] font-semibold truncate">
                      {qv.item_mode}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setQuickViewListing(null)}
                  aria-label="Close product quick view"
                  className="p-1.5 rounded-[8px] text-[#64748B] hover:text-[var(--maze-text)] hover:bg-[#F8FAFC] transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-5">
                {/* Left: Full-Resolution Studio Image Stage */}
                <div className="relative rounded-[10px] border border-[var(--maze-border)] bg-[var(--maze-surface)] p-4 flex items-center justify-center min-h-[240px]">
                  {(discountPct > 0 || qv.promo_label) && (
                    <span className="absolute top-3 left-3 z-10 px-2 py-0.5 rounded-[5px] bg-[#DC2626] text-white text-[11px] font-mono font-bold tabular-nums">
                      {discountPct > 0 ? `-${discountPct}% OFF` : qv.promo_label}
                    </span>
                  )}
                  <span
                    className={`absolute top-3 right-3 z-10 px-2.5 py-0.5 rounded-[5px] text-[11px] font-sans font-semibold tracking-normal leading-tight ${
                      rawBadge.tier === 'out'
                        ? 'bg-[#475569] text-white'
                        : rawBadge.tier === 'critical'
                          ? 'bg-[var(--maze-price)] text-white'
                          : rawBadge.tier === 'moderate'
                            ? 'bg-[#141414] text-white'
                            : 'bg-[#15803D] text-white'
                    }`}
                  >
                    {stockLabel}
                  </span>
                  <ProductStudioImage
                    title={qv.product}
                    department={vertical.id}
                    imageUrl={qvThumb}
                    svgPx={108}
                    className="h-56 w-full p-2 bg-[var(--maze-surface)]"
                    imgClassName="h-full w-full object-contain crisp-studio-img"
                  />
                </div>

                {/* Right: Specs, Store Address, Contact & Actions */}
                <div className="flex flex-col justify-between gap-4 min-w-0">
                  <div className="space-y-3">
                    <div>
                      <h3 className="text-lg font-bold text-[var(--maze-text)] leading-snug">
                        {qv.product}
                      </h3>
                      {qv.brand && (
                        <p className="text-xs font-medium text-[#64748B] mt-0.5">
                          Brand: <span className="text-[var(--maze-text)] font-semibold">{qv.brand}</span>
                          {qv.unit ? ` · Unit: ${qv.unit}` : ''}
                        </p>
                      )}
                    </div>

                    {/* Price Display */}
                    <div className="space-y-1.5 font-mono tabular-nums">
                      {priceVis.visible || hasPromoPrice ? (
                        hasDiscount ? (
                          <>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2.5 py-0.5 rounded-[5px] bg-[#DC2626] text-white text-xl font-bold">
                                {formatMoney(effectivePrice)}
                              </span>
                              <span className="text-xs font-medium text-[#64748B]">/{qv.unit}</span>
                              <span className="text-sm text-[var(--maze-text-muted)] line-through">
                                {formatMoney(qv.price)}
                              </span>
                            </div>
                            <span className="inline-flex items-center px-2 py-0.5 rounded-[5px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] text-xs font-bold">
                              Save {formatMoney(Math.max(0, qv.price - effectivePrice))} (-{discountPct}%)
                            </span>
                          </>
                        ) : (
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <span className="text-2xl font-bold text-[var(--maze-text)]">
                              {formatMoney(effectivePrice)}
                            </span>
                            <span className="text-xs font-medium text-[#64748B]">/{qv.unit}</span>
                          </div>
                        )
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#F0F0F2] border border-[#A3A3A3] text-xs font-semibold text-[var(--maze-price)]">
                          <Lock className="w-3.5 h-3.5" />
                          {priceVis.reason || 'In-store price'}
                        </span>
                      )}
                    </div>

                    {/* Complete Specifications */}
                    {(customBadges.length > 0 || qv.specs || qv.barcode) && (
                      <div className="rounded-[9px] border border-[var(--maze-border)] bg-[#F8FAFC] p-3 space-y-2">
                        <p className="text-xs font-bold text-[var(--maze-text)]">
                          Specifications
                        </p>
                        {customBadges.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {customBadges.map((badge) => (
                              <span
                                key={badge.key}
                                className="px-2 py-0.5 rounded-[5px] bg-[var(--maze-surface)] border border-[var(--maze-border)] text-[11px] font-medium text-[var(--maze-text)]"
                              >
                                <span className="text-[#64748B]">{badge.label}:</span>{' '}
                                <span className="font-semibold text-[var(--maze-text)]">{badge.value}</span>
                              </span>
                            ))}
                          </div>
                        )}
                        {qv.specs && (
                          <p className="text-xs text-[#334155] leading-relaxed">{qv.specs}</p>
                        )}
                        {qv.barcode && (
                          <p className="text-[11px] font-mono text-[#64748B]">
                            Barcode / EAN: {qv.barcode}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Verified Store & Full Street Address */}
                    <div className="rounded-[9px] border border-[#A7F3D0] bg-[#ECFDF5]/80 p-3 space-y-1.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-[#0F5132]">
                        <StoreAvatar
                          icon={qv.vendor_icon}
                          name={qv.shop_name}
                          size="xs"
                          verified
                          role="vendor"
                        />
                        <span className="truncate">{qv.shop_name}</span>
                      </div>
                      <p className="flex items-start gap-1.5 text-xs text-[var(--maze-text)]">
                        <MapPin className="w-3.5 h-3.5 text-[#0F5132] shrink-0 mt-0.5" />
                        <span>
                          {qv.exact_location ? `${qv.exact_location}, ` : ''}
                          {qv.town}, {qv.county} County
                          {distanceKm !== null ? ` (~${distanceKm} km away)` : ''}
                        </span>
                      </p>
                      {qv.contact_info && (
                        <p className="flex items-center gap-1.5 text-xs font-mono font-semibold text-[var(--maze-text)]">
                          <Phone className="w-3.5 h-3.5 text-[#0F5132] shrink-0" />
                          <span>{qv.contact_info}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Quick-View Primary Action Buttons */}
                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[var(--maze-border)]">
                    {onAddToTrip && (priceVis.visible || hasPromoPrice) && (
                      <button
                        type="button"
                        onClick={() =>
                          triggerQuickAddToTrip(`ven:${qv.id}`, {
                            product: qv.product,
                            brand: qv.brand || undefined,
                            unit: qv.unit || 'unit(s)',
                            est_price: effectivePrice,
                            qty: 1,
                            preferred_shop: qv.shop_name,
                            vendor_listing_id: qv.id,
                            destination_county: qv.county,
                            destination_town: qv.town,
                            ...(qvThumb ? { image_url: qvThumb } : {}),
                            ...(qv.specs ? { specs_note: qv.specs } : {}),
                          })
                        }
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-[8px] text-xs font-bold transition-colors min-h-[42px] ${
                          justAddedKey === `ven:${qv.id}`
                            ? 'bg-[var(--maze-accent)] text-white'
                            : 'bg-[var(--maze-accent)] hover:bg-[var(--maze-price)] text-white'
                        }`}
                      >
                        {justAddedKey === `ven:${qv.id}` ? (
                          <>
                            <Check className="w-4 h-4" />
                            Added to Trip
                          </>
                        ) : (
                          <>
                            <Plus className="w-4 h-4" />
                            Add to Trip
                          </>
                        )}
                      </button>
                    )}
                    {qv.allow_message !== false && qv.vendor_uid !== userUid && onMessageUser && (
                      <button
                        type="button"
                        onClick={() => {
                          onMessageUser(
                            qv.vendor_uid,
                            qv.vendor_username,
                            `Vendor inquiry (${qv.shop_name}): ${qv.product}`,
                            {
                              shop_name: qv.shop_name,
                              icon: qv.vendor_icon,
                              role: 'vendor',
                            }
                          );
                          setQuickViewListing(null);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-[8px] bg-[var(--maze-accent)] hover:bg-[#000000] text-white text-xs font-bold transition-colors min-h-[42px]"
                      >
                        <MessageCircle className="w-4 h-4" />
                        Message Vendor
                      </button>
                    )}
                  </div>
                </div>

                {/* Full-width Price Intelligence v2 Card inside Quick View */}
                <div className="sm:col-span-2 pt-2 border-t border-[var(--maze-border)]">
                  <PriceHistoryAndFreshnessCard
                    canonicalId={qv.canonical_id || qv.canonical_key || null}
                    productName={qv.product}
                    county={qv.county}
                    town={qv.town}
                    currentPriceKes={effectivePrice}
                    token={token}
                    vendorListings={vendorListings}
                    marketPrices={prices}
                    ads={ads}
                    onAlertCreated={() => {
                      void fetchPriceAlerts(token)
                        .then((r) => setUnreadAlertsCount(r.unread_count || 0))
                        .catch(() => undefined);
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
