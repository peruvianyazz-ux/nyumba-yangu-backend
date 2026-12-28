import { MallShelfFilters } from './taxonomy/MallShelfFilters.tsx';
import { MallExploreCategories } from './taxonomy/MallExploreCategories.tsx';
import { NO_SHELF_FILTER, facetsFromListings, matchesShelf, type MallFacet, type ShelfFilter } from '../shared/taxonomy/mallFacets.ts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { validateShopperIdentity } from '../shared/shopperIdentity';
import { addSavedOrderCodes, loadSavedOrderCodes, type SavedOrderCode } from '../lib/savedOrderCodes';
import { stockLevel, type StockLevel } from './storefront/stockLevel.ts';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BadgeCheck,
  Check,
  Compass,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Heart,
  Home,
  HeartPulse,
  MapPin,
  Navigation,
  MessageCircle,
  Minus,
  Plus,
  QrCode,
  Scissors,
  Search,
  Share2,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  Sparkles,
  Store,
  LayoutGrid,
  Tag,
  Ticket,
  Trash2,
  Truck,
  User,
  UtensilsCrossed,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { useCollapsingHeader } from '../lib/useCollapsingHeader.ts';
import { useOverscrollStretch } from '../lib/useOverscrollStretch.ts';
import {
  createMallNavStack,
  MALL_BACK_EVENT,
  MALL_RESTORE_SUBTAB_EVENT,
  MALL_SUBSCREEN_EVENT,
  windowHistoryAdapter,
  type MallNavScreen,
  type MallNavStack,
} from '../lib/mallNavStack.ts';
import {
  getCollapsibleBannerClassName,
  MallHeaderBrand,
} from './storefront/MallHeader.tsx';
import { MallFilterBar } from './storefront/MallFilterBar.tsx';
import { BusinessTypePickerModal } from './storefront/BusinessTypePickerModal.tsx';
import { MallDealTiles } from './storefront/MallDealTiles.tsx';
import { StorefrontSelect } from './storefront/StorefrontSelect.tsx';
import { MALL_SORT_OPTIONS, type MallSortValue } from '../lib/mallFilters.ts';
import { ProductCard, type ProductActionKind } from './storefront/ProductCard.tsx';
import { MallFeed } from './storefront/MallFeed.tsx';
import { ProductDetailView } from './storefront/ProductDetailView.tsx';
import { ProductReviewsPanel } from './storefront/ProductReviewsPanel.tsx';
import { SearchWidget } from './ui/SearchWidget.tsx';
import { getFocusableElements, handleFocusTrapKeyDown } from '../lib/focusTrap.ts';
import { loadWishlistIds, saveWishlistIds, toggleWishlistId } from '../lib/wishlist.ts';
import { PriceTag } from './storefront/PriceTag.tsx';
import {
  clearMarketplaceCart,
  loadMarketplaceCart,
  saveMarketplaceCart,
  type MarketplaceCartEntry,
} from '../lib/localCache.ts';
import { KENYA_COUNTIES, detectBrowserKenyanLocation, townsForCounty } from '../shared/kenyaLocations.ts';
import { computePromoSavings } from '../shared/syncCore.ts';
import type {
  AffiliateAttributionRecord,
  MarketplaceFulfillmentMode,
  MarketplaceOrder,
  MarketplaceOrderPaymentMethod,
  MarketplaceStoreDirectoryEntry,
  SponsoredAd,
  VendorListing,
} from '../shared/types.ts';
import { QrSvgGraphic } from './BusinessModals.tsx';
import { ProductStudioImage, resolveProductThumbnailUrl } from './ProductThumbnail.tsx';
import { SponsoredAdBanner } from './SponsoredAdBanner.tsx';
import { SponsoredSlotStrip } from './adMarketplace/SponsoredSlotStrip.tsx';
import { StoreAvatar } from './StoreIconPicker.tsx';

interface MarketplaceMallViewProps {
  initialStoreSlug?: string | null;
  defaultShopperName?: string;
  defaultShopperPhone?: string;
  isSignedIn?: boolean;
  sessionToken?: string | null;
  shopperUsername?: string;
  onNavigateStore?: (slug: string | null) => void;
  onBack?: () => void;
  onOpenLogin?: () => void;
  onOpenDownloads?: () => void;
  onMessageStore?: (listing: VendorListing) => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
  exploreContent?: React.ReactNode;
  onOpenChats?: () => void;
  initialTab?: 'home' | 'explore';
}

interface MallCollectionCategory {
  id: string;
  label: string;
  searchHint?: string;
  categoryFilter?: string;
  dealsOnly?: boolean;
  icon: React.ReactNode;
}

const MALL_COLLECTIONS: MallCollectionCategory[] = [
  {
    id: 'all',
    label: 'All',
    icon: <LayoutGrid className="w-4 h-4" strokeWidth={1.5} />,
  },
  {
    id: 'groceries',
    label: 'Groceries',
    categoryFilter: 'Pantry & Kitchen',
    icon: <ShoppingBasket className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'pharmacy',
    label: 'Pharmacy',
    searchHint: 'Pharmacy',
    icon: <HeartPulse className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'electronics',
    label: 'Electronics',
    searchHint: 'Electronics',
    icon: <Smartphone className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'fashion',
    label: 'Fashion',
    searchHint: 'Fashion',
    icon: <Shirt className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'hardware',
    label: 'Hardware',
    searchHint: 'Hardware',
    icon: <Wrench className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'food_cafe',
    label: 'Food & Cafe',
    searchHint: 'Food',
    icon: <UtensilsCrossed className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'solar_energy',
    label: 'Solar',
    searchHint: 'Solar',
    icon: <Zap className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'salon_pro',
    label: 'Salon',
    searchHint: 'Salon',
    icon: <Scissors className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'events_tickets',
    label: 'Events',
    searchHint: 'Ticket',
    icon: <Ticket className="w-4 h-4" strokeWidth={1.9} />,
  },
  {
    id: 'all_promos',
    label: 'Offers',
    dealsOnly: true,
    icon: <Tag className="w-4 h-4" strokeWidth={1.9} />,
  },
];

const SAVED_VOUCHERS_STORAGE_KEY = 'maze_mall_saved_vouchers_v1';
const LOYALTY_POINTS_STORAGE_KEY = 'maze_mall_loyalty_points_v1';

interface SavedLoyaltyVoucher {
  code: string;
  product: string;
  shopName: string;
  estTotalKes: number;
  discountPct: number;
  createdAt: string;
}

function loadSavedVouchers(): SavedLoyaltyVoucher[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SAVED_VOUCHERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSavedLoyaltyPoints(fallbackVoucherCount: number): number {
  if (typeof window === 'undefined') return Math.max(0, fallbackVoucherCount * 50);
  try {
    const raw = localStorage.getItem(LOYALTY_POINTS_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
    }
  } catch {
    // ignore storage issues
  }
  return Math.max(0, fallbackVoucherCount * 50);
}


function extractSkuIdFromListing(listing: VendorListing): string {
  const raw = String(listing.id || '');
  if (raw.startsWith(`${listing.vendor_uid}:`)) {
    return raw.slice(listing.vendor_uid.length + 1);
  }
  const idx = raw.indexOf(':');
  return idx >= 0 ? raw.slice(idx + 1) : raw;
}

function formatKesAmount(val: number): string {
  return `KSh ${Math.round(Number(val || 0)).toLocaleString('en-US')}`;
}

function effectiveListingUnitPrice(listing: VendorListing): {
  regular: number;
  effective: number;
  hasDeal: boolean;
  discountPct: number;
  savedAmount: number;
} {
  const s = computePromoSavings(listing.price, listing.promo_price);
  if (s.hasDiscount) {
    const pct =
      listing.promo_discount_pct && listing.promo_discount_pct > 0
        ? listing.promo_discount_pct
        : s.discountPct;
    return {
      regular: s.original,
      effective: s.current,
      hasDeal: true,
      discountPct: pct,
      savedAmount: s.savedAmount,
    };
  }
  return {
    regular: s.original,
    effective: s.original,
    hasDeal: false,
    discountPct: 0,
    savedAmount: 0,
  };
}

function getStockStatusMeta(listing: VendorListing): {
  label: string;
  inStock: boolean;
  dotColor: string;
  level: StockLevel;
} {
  if (listing.listing_type === 'affiliate') {
    return { label: 'Partner Link', inStock: true, dotColor: 'bg-[#22C55E]', level: 'in' };
  }
  if (listing.listing_type === 'partner' || listing.platform_controlled_stock === false) {
    return { label: 'Available in store', inStock: true, dotColor: 'bg-[#22C55E]', level: 'in' };
  }
  const rem = Number(listing.units_remaining ?? 0);
  if (rem <= 0) {
    return { label: 'Out of stock', inStock: false, dotColor: 'bg-[#BE123C]', level: 'out' };
  }
  return {
    label: `In stock, ${rem} available`,
    inStock: true,
    dotColor: 'bg-[#22C55E]',
    level: stockLevel(rem),
  };
}

function buildStoreInquiryListing(
  store: MarketplaceStoreDirectoryEntry,
  sampleListing?: VendorListing
): VendorListing {
  if (sampleListing) return sampleListing;
  return {
    id: `${store.business_id}:store-inquiry`,
    vendor_uid: store.business_id,
    vendor_username: store.store_slug,
    vendor_icon: store.icon,
    business_type: store.business_type,
    shop_name: store.shop_name,
    county: store.county,
    town: store.town,
    exact_location: store.exact_location,
    contact_info: store.contact_info,
    allow_message: true,
    product: `${store.shop_name} — General Store Inquiry`,
    category: store.business_type || 'General',
    unit: 'inquiry',
    price: 0,
    store_slug: store.store_slug,
    units_remaining: 1,
    updated: new Date().toISOString(),
  };
}

export const MarketplaceMallView: React.FC<MarketplaceMallViewProps> = ({
  initialStoreSlug = null,
  defaultShopperName = '',
  defaultShopperPhone = '',
  isSignedIn = false,
  sessionToken = null,
  shopperUsername = '',
  onNavigateStore,
  onBack,
  onOpenLogin,
  onOpenDownloads,
  onMessageStore,
  onNotify,
  exploreContent,
  onOpenChats,
  initialTab = 'home',
}) => {
  const [activeStoreSlug, setActiveStoreSlug] = useState<string | null>(initialStoreSlug || null);
  const [activeMallTab, setActiveMallTab] = useState<'home' | 'explore' | 'chats' | 'saved' | 'cart'>(initialTab);
  useEffect(() => {
    setActiveStoreSlug(initialStoreSlug || null);
  }, [initialStoreSlug]);

  // Search, Filter, Wishlist & Sort state
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [activeAisleId, setActiveAisleId] = useState<string>('all');
  const [selectedCounty, setSelectedCounty] = useState('All');
  const [selectedTown, setSelectedTown] = useState('');
  const [dealsOnly, setDealsOnly] = useState(false);
  const [wishlistOnly, setWishlistOnly] = useState(false);
  const [shelf, setShelf] = useState(NO_SHELF_FILTER);
  const [facets, setFacets] = useState<MallFacet[]>([]);
  const [storeShelf, setStoreShelf] = useState(NO_SHELF_FILTER);
  const [wishlistIds, setWishlistIds] = useState<string[]>(() => loadWishlistIds());
  const [mallSortBy, setMallSortBy] = useState<
    'recommended' | 'lowest_price' | 'biggest_discount' | 'nearest_store'
  >('recommended');
  const [justAddedListingId, setJustAddedListingId] = useState<string | null>(null);

  // Adaptive header UI state
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const [storesDropdownOpen, setStoresDropdownOpen] = useState(false);
  const [businessTypePickerOpen, setBusinessTypePickerOpen] = useState(false);
  const headerCollapsed = useCollapsingHeader();
  const [storeSearchInput, setStoreSearchInput] = useState('');
  const [storeSearchApplied, setStoreSearchApplied] = useState('');

  const storesDropdownRef = useRef<HTMLDivElement | null>(null);
  const locationPickerRef = useRef<HTMLDivElement | null>(null);


  const [mallGridColumns, setMallGridColumns] = useState(2);
  useEffect(() => {
    const container = document.getElementById('mall-catalog-grid');
    const updateColumns = () => {
      const width = container?.clientWidth || window.innerWidth;
      const columns = window.innerWidth <= 768
        ? 2
        : Math.max(3, Math.min(6, Math.floor((width + 14) / 222)));
      setMallGridColumns(columns);
    };
    updateColumns();
    const observer = container && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(updateColumns)
      : null;
    if (container) observer?.observe(container);
    window.addEventListener('resize', updateColumns, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateColumns);
    };
  }, []);

  // Storefront data
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stores, setStores] = useState<MarketplaceStoreDirectoryEntry[]>([]);
  const [listings, setListings] = useState<VendorListing[]>([]);
  const [flashDeals, setFlashDeals] = useState<VendorListing[]>([]);
  const [ads, setAds] = useState<SponsoredAd[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [counties, setCounties] = useState<string[]>([]);

  // Active store mini-page data
  const [storeDetail, setStoreDetail] = useState<MarketplaceStoreDirectoryEntry | null>(null);
  const [storeListings, setStoreListings] = useState<VendorListing[]>([]);
  const [storeAds, setStoreAds] = useState<SponsoredAd[]>([]);
  const [copiedSlugUrl, setCopiedSlugUrl] = useState(false);

  // Bag & Checkout Drawer
  const [cart, setCart] = useState<MarketplaceCartEntry[]>(() => loadMarketplaceCart());
  const [bagOpen, setBagOpen] = useState(false);
  const cartDrawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!bagOpen || typeof document === 'undefined') return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const container = cartDrawerRef.current;
    const focusables = getFocusableElements(container);
    if (focusables.length > 0) focusables[0].focus();
    const onKeyDown = (event: KeyboardEvent) => {
      handleFocusTrapKeyDown(event, cartDrawerRef.current, () => setBagOpen(false));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
    };
  }, [bagOpen]);

  const [shopperName, setShopperName] = useState(defaultShopperName);
  const [shopperPhone, setShopperPhone] = useState(defaultShopperPhone);
  const [fulfillmentMode, setFulfillmentMode] = useState<MarketplaceFulfillmentMode>('CLICK_COLLECT');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [paymentMethod, setPaymentMethod] =
    useState<MarketplaceOrderPaymentMethod>('CASH_ON_PICKUP_DELIVERY');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [placedOrders, setPlacedOrders] = useState<MarketplaceOrder[] | null>(null);
  const [savedCodes, setSavedCodes] = useState<SavedOrderCode[]>(() => loadSavedOrderCodes());

  // Loyalty & Vouchers + Full-Screen Product Detail Page (PDP)
  const [savedVouchers, setSavedVouchers] = useState<SavedLoyaltyVoucher[]>(() =>
    loadSavedVouchers()
  );
  const [loyaltyPointsTotal, setLoyaltyPointsTotal] = useState<number>(() =>
    loadSavedLoyaltyPoints(loadSavedVouchers().length)
  );
  const [loyaltyModalOpen, setLoyaltyModalOpen] = useState(false);
  const [claimTarget, setClaimTarget] = useState<VendorListing | null>(null);
  const [claimTab, setClaimTab] = useState<'details' | 'voucher' | 'message'>('details');
  const [pdpQty, setPdpQty] = useState(1);
  const [pdpDescExpanded, setPdpDescExpanded] = useState(false);
  const [pdpVariantIdx, setPdpVariantIdx] = useState(0);
  const [claimName, setClaimName] = useState(defaultShopperName);
  const [claimPhone, setClaimPhone] = useState(defaultShopperPhone);
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [issuedClaim, setIssuedClaim] = useState<AffiliateAttributionRecord | null>(null);
  const [copiedCode, setCopiedCode] = useState('');
  const [guestInquiryText, setGuestInquiryText] = useState('');
  const overscroll = useOverscrollStretch({
    disabled: Boolean(claimTarget) || bagOpen || businessTypePickerOpen || loyaltyModalOpen || locationPickerOpen || storesDropdownOpen,
  });
  const mallNavRef = useRef<MallNavStack | null>(null);
  const applyMallNavScreen = useCallback((screen: MallNavScreen) => {
    setClaimTarget(null);
    setBusinessTypePickerOpen(false);
    setLocationPickerOpen(false);
    setStoresDropdownOpen(false);
    setLoyaltyModalOpen(false);
    setBagOpen(false);
    if (screen.kind === 'home') { setActiveMallTab('home'); setActiveStoreSlug(null); return; }
    if (screen.kind === 'explore') { setActiveMallTab('explore'); setActiveStoreSlug(null); return; }
    if (screen.kind === 'store') { setActiveMallTab('home'); setActiveStoreSlug(screen.storeSlug); return; }
    if (screen.kind === 'business-type-picker') { setBusinessTypePickerOpen(true); return; }
    if (screen.kind === 'filters') {
      if (screen.panel === 'location') setLocationPickerOpen(true);
      else if (screen.panel === 'stores') setStoresDropdownOpen(true);
      else if (screen.panel === 'loyalty') setLoyaltyModalOpen(true);
      else if (screen.panel === 'cart') setBagOpen(true);
      return;
    }
    if (screen.kind === 'market-prices-sub') {
      setActiveMallTab('explore');
      window.dispatchEvent(new CustomEvent<string>(MALL_RESTORE_SUBTAB_EVENT, { detail: screen.subTab }));
      return;
    }
    if (screen.kind === 'product') {
      const found = listings.find((l) => l.id === screen.listingId) || storeListings.find((l) => l.id === screen.listingId);
      if (found) { setClaimTarget(found); setClaimTab(screen.tab || 'details'); }
    }
  }, [listings, storeListings]);
  useEffect(() => {
    const adapter = windowHistoryAdapter();
    if (!adapter) return;
    if (!mallNavRef.current) {
      const initScreen: MallNavScreen = initialStoreSlug
        ? { kind: 'store', storeSlug: initialStoreSlug }
        : initialTab === 'explore' ? { kind: 'explore' } : { kind: 'home' };
      mallNavRef.current = createMallNavStack(adapter, initScreen, window.location.pathname);
    }
    const onPopState = (ev: PopStateEvent) => {
      const next = mallNavRef.current?.handlePopState(ev.state);
      if (next) applyMallNavScreen(next);
    };
    const onSubScreen = (ev: Event) => {
      const detail = (ev as CustomEvent<MallNavScreen>).detail;
      if (detail) mallNavRef.current?.push(detail);
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener(MALL_SUBSCREEN_EVENT, onSubScreen);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener(MALL_SUBSCREEN_EVENT, onSubScreen);
    };
  }, [applyMallNavScreen, initialStoreSlug, initialTab]);
  const handleMallBack = useCallback(() => {
    const nav = mallNavRef.current;
    if (!nav) { onBack?.(); return; }
    const result = nav.back();
    if (result.leftMall) { onBack?.(); return; }
    if (result.screen) applyMallNavScreen(result.screen);
  }, [applyMallNavScreen, onBack]);

  useEffect(() => {
    const onRequestedBack = () => handleMallBack();
    window.addEventListener(MALL_BACK_EVENT, onRequestedBack);
    return () => window.removeEventListener(MALL_BACK_EVENT, onRequestedBack);
  }, [handleMallBack]);

  useEffect(() => {
    saveMarketplaceCart(cart);
  }, [cart]);

  useEffect(() => {
    saveWishlistIds(wishlistIds);
  }, [wishlistIds]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_VOUCHERS_STORAGE_KEY, JSON.stringify(savedVouchers));
    } catch {
      // ignore
    }
  }, [savedVouchers]);

  useEffect(() => {
    try {
      localStorage.setItem(LOYALTY_POINTS_STORAGE_KEY, String(Math.max(0, loyaltyPointsTotal)));
    } catch {
      // ignore
    }
  }, [loyaltyPointsTotal]);

  // Close popovers on outside click
  useEffect(() => {
    const handleClickOutside = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (storesDropdownOpen && storesDropdownRef.current && !storesDropdownRef.current.contains(target)) {
        setStoresDropdownOpen(false);
      }
      if (locationPickerOpen && locationPickerRef.current && !locationPickerRef.current.contains(target)) {
        setLocationPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [storesDropdownOpen, locationPickerOpen]);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.fetchMarketplaceStorefront({
        q: query.trim() || undefined,
        category: selectedCategory !== 'All' ? selectedCategory : undefined,
        county: selectedCounty !== 'All' ? selectedCounty : undefined,
        town: selectedTown.trim() || undefined,
        department: shelf.department || undefined,
        shelf: shelf.category || undefined,
        brand: shelf.brand || undefined,
      });
      setFacets(res.facets || []);
      setStores(res.stores || []);
      setListings(res.listings || []);
      setFlashDeals(res.flash_deals || []);
      setAds(res.ads || []);
      setCategories(res.categories || []);
      setCounties(res.counties || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load storefront catalog.');
    } finally {
      setLoading(false);
    }
  }, [query, selectedCategory, selectedCounty, selectedTown, shelf]);

  const loadStoreMiniPage = useCallback(async (slug: string) => {
    setStoreShelf(NO_SHELF_FILTER);
    setLoading(true);
    setError('');
    try {
      const res = await api.fetchMarketplaceStore(slug);
      setStoreDetail(res.store);
      setStoreListings(res.listings || []);
      setStoreAds(res.ads || []);
    } catch (err) {
      setStoreDetail(null);
      setStoreListings([]);
      setError(err instanceof Error ? err.message : 'Storefront not found.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeStoreSlug) {
      void loadStoreMiniPage(activeStoreSlug);
    } else {
      setStoreDetail(null);
      const timer = window.setTimeout(() => {
        void loadDirectory();
      }, 140);
      return () => window.clearTimeout(timer);
    }
  }, [activeStoreSlug, loadStoreMiniPage, loadDirectory]);

  const storeByUid = useMemo(() => {
    const map = new Map<string, MarketplaceStoreDirectoryEntry>();
    for (const st of stores) map.set(st.business_id, st);
    if (storeDetail) map.set(storeDetail.business_id, storeDetail);
    return map;
  }, [stores, storeDetail]);

  const openStore = (slug: string) => {
    setStoresDropdownOpen(false);
    setClaimTarget(null);
    setActiveStoreSlug(slug);
    mallNavRef.current?.push({ kind: 'store', storeSlug: slug }, `/store/${encodeURIComponent(slug)}`);
    onNavigateStore?.(slug);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const exitStoreToMall = () => {
    setActiveStoreSlug(null);
    mallNavRef.current?.push({ kind: 'home' }, '/marketplace');
    onNavigateStore?.(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCopyText = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedCode(val);
      onNotify?.(`${label} copied`, 'ok');
      window.setTimeout(() => setCopiedCode((cur) => (cur === val ? '' : cur)), 2200);
    } catch {
      onNotify?.('Copy unavailable in this browser', 'err');
    }
  };

  const toggleWishlist = (listingId: string) => {
    setWishlistIds((prev) => {
      const { next, added } = toggleWishlistId(prev, listingId);
      onNotify?.(added ? 'Saved to Wishlist' : 'Removed from Wishlist', 'ok');
      return next;
    });
  };

  const handleAddToBag = (listing: VendorListing, qtyToAdd = 1) => {
    const skuId = extractSkuIdFromListing(listing);
    const storeMeta = storeByUid.get(listing.vendor_uid);
    const slug = listing.store_slug || storeMeta?.store_slug || listing.vendor_uid;
    const pricing = effectiveListingUnitPrice(listing);
    const safeQty = Math.max(1, Math.round(qtyToAdd));

    setCart((prev) => {
      const idx = prev.findIndex(
        (c) => c.business_id === listing.vendor_uid && c.sku_id === skuId
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          qty: Number((next[idx].qty + safeQty).toFixed(2)),
          promo_price_kes: pricing.hasDeal ? pricing.effective : next[idx].promo_price_kes,
        };
        return next;
      }
      return [
        ...prev,
        {
          business_id: listing.vendor_uid,
          shop_name: listing.shop_name,
          store_slug: slug,
          sku_id: skuId,
          listing_id: listing.id,
          product_name: listing.product,
          unit: listing.unit || 'unit',
          qty: safeQty,
          unit_price_kes: pricing.regular,
          promo_price_kes: pricing.hasDeal ? pricing.effective : undefined,
          image_url: listing.image_url,
          local_delivery_enabled: storeMeta?.local_delivery_enabled,
          local_delivery_fee_kes: storeMeta?.local_delivery_fee_kes,
          has_daraja_stk: storeMeta?.has_daraja_stk,
          mpesa_till_or_paybill: storeMeta?.mpesa_till_or_paybill,
        },
      ];
    });
    onNotify?.(`Added ${safeQty > 1 ? `${safeQty}× ` : ''}${listing.product} to cart`, 'ok');
    setJustAddedListingId(listing.id);
    window.setTimeout(() => {
      setJustAddedListingId((cur) => (cur === listing.id ? null : cur));
    }, 1500);
  };

  const updateCartQty = (businessId: string, skuId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.business_id === businessId && item.sku_id === skuId
            ? { ...item, qty: Math.max(0, Number((item.qty + delta).toFixed(2))) }
            : item
        )
        .filter((item) => item.qty > 0)
    );
  };

  const removeCartItem = (businessId: string, skuId: string) => {
    setCart((prev) =>
      prev.filter((item) => !(item.business_id === businessId && item.sku_id === skuId))
    );
  };

  const bagGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        business_id: string;
        shop_name: string;
        store_slug: string;
        has_daraja_stk: boolean;
        mpesa_till_or_paybill?: string;
        local_delivery_enabled: boolean;
        local_delivery_fee_kes: number;
        items: MarketplaceCartEntry[];
        itemsSubtotalKes: number;
      }
    >();

    for (const entry of cart) {
      const liveStore = storeByUid.get(entry.business_id);
      const cur = map.get(entry.business_id) || {
        business_id: entry.business_id,
        shop_name: entry.shop_name,
        store_slug: entry.store_slug,
        has_daraja_stk: Boolean(liveStore?.has_daraja_stk ?? entry.has_daraja_stk),
        mpesa_till_or_paybill: liveStore?.mpesa_till_or_paybill || entry.mpesa_till_or_paybill,
        local_delivery_enabled: Boolean(
          liveStore?.local_delivery_enabled ?? entry.local_delivery_enabled
        ),
        local_delivery_fee_kes: Math.max(
          0,
          Number(liveStore?.local_delivery_fee_kes ?? entry.local_delivery_fee_kes ?? 0)
        ),
        items: [],
        itemsSubtotalKes: 0,
      };
      const unitEff =
        entry.promo_price_kes && entry.promo_price_kes < entry.unit_price_kes
          ? entry.promo_price_kes
          : entry.unit_price_kes;
      cur.items.push(entry);
      cur.itemsSubtotalKes = Math.round((cur.itemsSubtotalKes + unitEff * entry.qty) * 100) / 100;
      map.set(entry.business_id, cur);
    }
    return Array.from(map.values());
  }, [cart, storeByUid]);

  // STRICT LOCAL DELIVERY RULE: Only allow local delivery when EVERY merchant in the bag explicitly offers it.
  const canOfferLocalDelivery =
    bagGroups.length > 0 && bagGroups.every((group) => group.local_delivery_enabled);

  const pickupOnlyStoresInBag = useMemo(
    () => bagGroups.filter((group) => !group.local_delivery_enabled),
    [bagGroups]
  );

  useEffect(() => {
    if (!canOfferLocalDelivery && fulfillmentMode === 'LOCAL_DELIVERY') {
      setFulfillmentMode('CLICK_COLLECT');
    }
  }, [canOfferLocalDelivery, fulfillmentMode]);

  const totalBagCount = useMemo(
    () => cart.reduce((sum, item) => sum + (item.qty >= 1 ? Math.round(item.qty) : 1), 0),
    [cart]
  );

  const bagTotals = useMemo(() => {
    const itemsTotal = bagGroups.reduce((sum, g) => sum + g.itemsSubtotalKes, 0);
    const deliveryTotal =
      fulfillmentMode === 'LOCAL_DELIVERY' && canOfferLocalDelivery
        ? bagGroups.reduce(
            (sum, g) => sum + (g.local_delivery_enabled ? g.local_delivery_fee_kes : 0),
            0
          )
        : 0;
    const anyStkSupported = bagGroups.some((g) => g.has_daraja_stk);
    return {
      itemsTotal,
      deliveryTotal,
      grandTotal: Math.round((itemsTotal + deliveryTotal) * 100) / 100,
      anyStkSupported,
    };
  }, [bagGroups, fulfillmentMode, canOfferLocalDelivery]);

  useEffect(() => {
    if (!bagTotals.anyStkSupported && paymentMethod === 'VENDOR_MPESA_STK') {
      setPaymentMethod('CASH_ON_PICKUP_DELIVERY');
    }
  }, [bagTotals.anyStkSupported, paymentMethod]);

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckoutError('');
    if (!bagGroups.length) {
      setCheckoutError('Your bag is empty.');
      return;
    }
    const identity = validateShopperIdentity(shopperName, shopperPhone);
    if (!identity.ok) {
      setCheckoutError(identity.error ?? 'Enter your name and mobile number.');
      return;
    }
    const cleanPhone = identity.phone;
    if (fulfillmentMode === 'LOCAL_DELIVERY' && !canOfferLocalDelivery) {
      setCheckoutError(
        'Local delivery is only available when all selected businesses support local delivery. Use Click & Collect.'
      );
      return;
    }
    if (fulfillmentMode === 'LOCAL_DELIVERY' && !deliveryAddress.trim()) {
      setCheckoutError('Enter your delivery estate, building, or drop-off point.');
      return;
    }
    setCheckoutBusy(true);
    try {
      const res = await api.createMarketplaceOrders({
        shopper_name: identity.name,
        shopper_phone: cleanPhone,
        fulfillment_mode: canOfferLocalDelivery ? fulfillmentMode : 'CLICK_COLLECT',
        payment_method: paymentMethod,
        delivery_address:
          fulfillmentMode === 'LOCAL_DELIVERY' && canOfferLocalDelivery
            ? deliveryAddress.trim()
            : undefined,
        source_surface: activeStoreSlug ? 'store_mini_page' : 'marketplace_mall',
        groups: bagGroups.map((g) => ({
          business_id: g.business_id,
          items: g.items.map((i) => ({ sku_id: i.sku_id, qty: i.qty })),
        })),
      });
      const orderItemLines = bagGroups.reduce((sum, g) => sum + g.items.length, 0);
      const earnedOrderPts = Math.max(0, orderItemLines * 10);
      setPlacedOrders(res.orders || []);
      setSavedCodes(
        addSavedOrderCodes(
          (res.orders || []).map((o) => ({ code: o.order_code, shop: o.shop_name, createdAt: new Date().toISOString() }))
        )
      );
      clearMarketplaceCart();
      setCart([]);
      if (earnedOrderPts > 0) {
        setLoyaltyPointsTotal((prev) => prev + earnedOrderPts);
      }
      onNotify?.(
        earnedOrderPts > 0
          ? `Placed ${res.orders.length} store order(s) (+${earnedOrderPts} Loyalty Pts)`
          : `Placed ${res.orders.length} store order(s)`,
        'ok'
      );
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Unable to submit order.');
    } finally {
      setCheckoutBusy(false);
    }
  };

  const openProductDetail = (
    listing: VendorListing,
    initialTab: 'details' | 'voucher' | 'message' = 'details'
  ) => {
    setClaimTarget(listing);
    setClaimTab(initialTab);
    mallNavRef.current?.push({ kind: 'product', listingId: listing.id, tab: initialTab });
    setPdpQty(1);
    setPdpDescExpanded(false);
    setPdpVariantIdx(0);
    setClaimError('');
    setIssuedClaim(null);
    const storeMeta = storeByUid.get(listing.vendor_uid);
    const storeDeliverySupported = Boolean(storeMeta?.local_delivery_enabled);
    setGuestInquiryText(
      `Hi ${listing.shop_name}, is ${listing.product} available for ${
        storeDeliverySupported ? 'Local Delivery or Click & Collect' : 'Click & Collect'
      }?`
    );
  };

  const handleMessageSpecificStore = (
    store: MarketplaceStoreDirectoryEntry,
    optionalListing?: VendorListing
  ) => {
    setStoresDropdownOpen(false);
    const targetListing =
      optionalListing ||
      buildStoreInquiryListing(
        store,
        listings.find((l) => l.vendor_uid === store.business_id) ||
          storeListings.find((l) => l.vendor_uid === store.business_id)
      );
    if (onMessageStore && isSignedIn) {
      setClaimTarget(null);
      onMessageStore(targetListing);
      return;
    }
    openProductDetail(targetListing, 'message');
  };

  const handleClaimVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimTarget) return;
    setClaimError('');
    setClaimBusy(true);
    try {
      const pricing = effectiveListingUnitPrice(claimTarget);
      const res = await api.claimMarketplaceVoucher({
        business_id: claimTarget.vendor_uid,
        sku_id: extractSkuIdFromListing(claimTarget),
        sku_name: claimTarget.product,
        promo_title: claimTarget.promo_label || claimTarget.product,
        shopper_name: claimName.trim() || 'Shopper',
        shopper_phone: claimPhone.trim() || undefined,
        discount_pct: pricing.discountPct,
        discount_kes: Math.max(0, pricing.regular - pricing.effective),
        est_total_kes: pricing.effective,
        source_surface: activeStoreSlug ? 'store_mini_page' : 'marketplace_mall',
      });
      setIssuedClaim(res.claim);
      const isNewVoucher = !savedVouchers.some((v) => v.code === res.claim.code);
      setSavedVouchers((prev) => [
        {
          code: res.claim.code,
          product: claimTarget.product,
          shopName: claimTarget.shop_name,
          estTotalKes: pricing.effective,
          discountPct: pricing.discountPct,
          createdAt: new Date().toISOString(),
        },
        ...prev.filter((v) => v.code !== res.claim.code).slice(0, 19),
      ]);
      if (isNewVoucher) {
        setLoyaltyPointsTotal((prev) => prev + 50);
      }
      onNotify?.(
        isNewVoucher
          ? `Voucher ${res.claim.code} claimed (+50 Loyalty Pts)`
          : `Voucher ${res.claim.code} ready`,
        'ok'
      );
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Unable to generate in-store voucher.');
    } finally {
      setClaimBusy(false);
    }
  };

  const townOptions = useMemo(
    () => (selectedCounty !== 'All' ? townsForCounty(selectedCounty) : []),
    [selectedCounty]
  );

  // Dynamic category collections merged with curated category tiles
  const handleSelectCollection = (aisle: MallCollectionCategory) => {
    if (aisle.id === 'all') {
      setActiveAisleId('all');
      setSelectedCategory('All');
      setQuery('');
      setDealsOnly(false);
      return;
    }
    if (activeAisleId === aisle.id) {
      setActiveAisleId('all');
      setSelectedCategory('All');
      setQuery('');
      setDealsOnly(false);
      return;
    }
    setActiveAisleId(aisle.id);
    if (aisle.dealsOnly) {
      setDealsOnly(true);
      setSelectedCategory('All');
      setQuery('');
    } else if (aisle.categoryFilter) {
      setDealsOnly(false);
      setSelectedCategory(aisle.categoryFilter);
      setQuery('');
    } else if (aisle.searchHint) {
      setDealsOnly(false);
      setSelectedCategory('All');
      setQuery(aisle.searchHint);
    }
  };

  const currentMiniPageUrl = useMemo(() => {
    if (typeof window === 'undefined' || !storeDetail) return '';
    return `${window.location.origin}/store/${storeDetail.store_slug}`;
  }, [storeDetail]);

  const sortMallItems = useCallback(
    (source: VendorListing[], filter: ShelfFilter) => {
      const filtered = source.filter(
        (item) =>
          (!wishlistOnly || wishlistIds.includes(item.id)) && matchesShelf(item, filter)
      );
      if (mallSortBy === 'lowest_price') {
        return [...filtered].sort(
          (a, b) => effectiveListingUnitPrice(a).effective - effectiveListingUnitPrice(b).effective
        );
      }
      if (mallSortBy === 'biggest_discount') {
        return [...filtered].sort((a, b) => {
          const pa = effectiveListingUnitPrice(a);
          const pb = effectiveListingUnitPrice(b);
          if (pb.discountPct !== pa.discountPct) return pb.discountPct - pa.discountPct;
          if (pb.savedAmount !== pa.savedAmount) return pb.savedAmount - pa.savedAmount;
          return pa.effective - pb.effective;
        });
      }
      if (mallSortBy === 'nearest_store') {
        const targetTown = selectedTown.trim().toLowerCase();
        const targetCounty = selectedCounty !== 'All' ? selectedCounty.toLowerCase() : '';
        return [...filtered].sort((a, b) => {
          const score = (item: VendorListing) => {
            let s = 0;
            if (targetTown && item.town?.toLowerCase().includes(targetTown)) s += 10;
            if (targetCounty && item.county?.toLowerCase() === targetCounty) s += 5;
            return s;
          };
          const diff = score(b) - score(a);
          if (diff !== 0) return diff;
          return `${a.county} ${a.town} ${a.shop_name}`.localeCompare(
            `${b.county} ${b.town} ${b.shop_name}`
          );
        });
      }
      return filtered;
    },
    [mallSortBy, selectedCounty, selectedTown, wishlistOnly, wishlistIds]
  );

  const sortedListings = useMemo(
    () => sortMallItems(listings, shelf),
    [listings, shelf, sortMallItems]
  );
  const sortedStoreListings = useMemo(
    () => sortMallItems(storeListings, storeShelf),
    [storeListings, storeShelf, sortMallItems]
  );

  const filteredVerifiedStores = useMemo(() => {
    const term = (storeSearchApplied || storeSearchInput).trim().toLowerCase();
    if (!term) return stores;
    return stores.filter((st) =>
      `${st.shop_name} ${st.town} ${st.county} ${st.business_type} ${st.exact_location}`
        .toLowerCase()
        .includes(term)
    );
  }, [stores, storeSearchApplied, storeSearchInput]);

  const handlePromoAdMessage = useCallback(
    (
      targetUid: string,
      targetUsername: string,
      topic?: string,
      meta?: { shop_name?: string; icon?: string; role?: 'consumer' | 'vendor' | 'admin' }
    ) => {
      const matched =
        listings.find((l) => l.vendor_uid === targetUid) ||
        storeListings.find((l) => l.vendor_uid === targetUid) ||
        flashDeals.find((l) => l.vendor_uid === targetUid);
      if (matched) {
        if (onMessageStore && isSignedIn) {
          onMessageStore(matched);
        } else {
          openProductDetail(matched, 'message');
        }
        return;
      }
      const matchedStore = stores.find((s) => s.business_id === targetUid);
      if (matchedStore) {
        handleMessageSpecificStore(matchedStore);
        return;
      }
      onNotify?.(
        `Open store ${meta?.shop_name || targetUsername} to send an inquiry${topic ? ` (${topic})` : ''}`,
        'ok'
      );
    },
    [listings, storeListings, flashDeals, stores, onMessageStore, isSignedIn, onNotify]
  );

  const locationPillLabel = useMemo(() => {
    if (selectedCounty === 'All') return 'Kenya • All Areas';
    return selectedTown ? `${selectedCounty} • ${selectedTown}` : selectedCounty;
  }, [selectedCounty, selectedTown]);

  const renderProductCard = (item: VendorListing, storeNameOverride?: string) => {
    const pr = effectiveListingUnitPrice(item);
    const stockMeta = getStockStatusMeta(item);
    const isSaved = wishlistIds.includes(item.id);
    const justAdded = justAddedListingId === item.id;
    const storeMeta = storeByUid.get(item.vendor_uid);
    const storeSlug = item.store_slug || storeMeta?.store_slug || item.vendor_uid;
    const resolvedThumb = resolveProductThumbnailUrl({
      product: item.product,
      imageUrl: item.image_url || undefined,
    });
    const displayShopName = storeNameOverride || item.shop_name;
    const amountMinor = Math.round(pr.effective * 100);
    const oldAmountMinor = pr.hasDeal && pr.regular > pr.effective ? Math.round(pr.regular * 100) : undefined;
    const offerTag = item.is_sponsored ? 'Promoted' : item.promo_label?.trim() || (pr.hasDeal ? 'Offer' : undefined);

    return (
      <ProductCard
        key={item.id}
        title={item.product}
        brand={item.shelf_category || item.category}
        shopName={displayShopName}
        imageUrl={resolvedThumb || undefined}
        amountMinor={amountMinor}
        oldAmountMinor={oldAmountMinor}
        unit={item.unit}
        offerTag={offerTag}
        stockLevel={stockMeta.label === 'Partner Link' ? null : stockMeta.level}
        ratingAverage={item.rating_average ?? null}
        ratingCount={item.rating_count ?? null}
        actionKind="bag"
        justAdded={justAdded}
        isSaved={isSaved}
        onToggleWishlist={() => toggleWishlist(item.id)}
        onOpen={() => openProductDetail(item, 'details')}
        onAction={() => handleAddToBag(item, 1)}
        onShopClick={() => openStore(storeSlug)}
        onMessageStore={() => {
          if (onMessageStore && isSignedIn) onMessageStore(item);
          else openProductDetail(item, 'message');
        }}
      />
    );
  };

  return (
    <div data-header-collapsed={headerCollapsed ? 'true' : 'false'} className="min-h-[100dvh] [overflow-anchor:none] bg-[#F8F8F8] dark:bg-black text-[#141414] dark:text-neutral-100 font-sans antialiased">
      {/* ---------------- GLOBAL ADAPTIVE HEADER ---------------- */}
      <header
        aria-label="Storefront navigation"
        className="sticky top-0 z-30 border-b border-[var(--maze-border)] bg-[#F8F8F8]/95 pt-[env(safe-area-inset-top)] backdrop-blur dark:bg-black/95"
      >
        <div className="mx-auto flex w-full max-w-[1920px] flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2 sm:px-5 lg:px-8">
          {/* Left: Back (optional) + Marketplace Wordmark + Delivery Area Pill */}
          <div className="order-1 flex min-w-0 max-w-full items-center gap-2 sm:gap-3">
            {onBack && (
              <button
                type="button"
                onClick={handleMallBack}
                className="w-9 h-9 rounded-full bg-[var(--maze-surface-muted)] hover:opacity-85 flex items-center justify-center text-[var(--maze-text)] transition-opacity motion-reduce:transition-none shrink-0"
                title="Close Maze Mall"
                aria-label="Close Maze Mall"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <div className="hidden shrink-0 sm:block"><MallHeaderBrand collapsed={headerCollapsed} onHomeClick={exitStoreToMall} /></div>

            {/* Location Selector Pill */}
            <div className="relative z-30 min-w-0 max-w-[46vw] sm:max-w-none" ref={locationPickerRef}>
              <button
                type="button"
                onClick={() => { setStoresDropdownOpen(false); setBusinessTypePickerOpen(false); setLocationPickerOpen((o) => !o); }}
                className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full bg-[var(--maze-surface-muted)] hover:bg-black/5 dark:hover:bg-neutral-800 text-xs font-medium text-[#141414] dark:text-neutral-200 transition-colors max-w-[175px] sm:max-w-[215px]"
              >
                <MapPin className="w-3.5 h-3.5 text-[var(--maze-text-muted)] shrink-0" />
                <span className="truncate">{locationPillLabel}</span>
                <ChevronDown className="w-3 h-3 text-[#7A7A7E] shrink-0" />
              </button>

              {locationPickerOpen && (
                <div className="absolute left-0 top-full z-[80] mt-2 w-72 max-w-[calc(100vw-24px)] rounded-[20px] border border-[var(--maze-border)] bg-[var(--maze-surface)] p-4 shadow-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[var(--maze-text)]">
                      Browse Area
                    </p>
                    <button
                      type="button"
                      onClick={() => setLocationPickerOpen(false)}
                      className="p-1 rounded-full text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                      aria-label="Close location selector"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const detected = await detectBrowserKenyanLocation();
                        setSelectedCounty(detected.county);
                        setSelectedTown(detected.town || '');
                        setLocationPickerOpen(false);
                      } catch (error) {
                        onNotify?.(error instanceof Error ? error.message : 'GPS location unavailable. Choose County and Town manually.', 'err');
                      }
                    }}
                    className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] px-3 text-xs font-semibold text-[var(--maze-text)] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Navigation className="h-3.5 w-3.5" aria-hidden="true" />GPS
                  </button>
                  <div className="space-y-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--maze-text-muted)] mb-1">
                        County
                      </label>
                      <StorefrontSelect
                        ariaLabel="Select County"
                        value={selectedCounty}
                        options={[
                          { value: 'All', label: 'All Counties' },
                          ...Array.from(
                            new Set([...counties, ...KENYA_COUNTIES.map((k) => k.name)])
                          ).map((c) => ({ value: c, label: c })),
                        ]}
                        onChange={(value) => {
                          setSelectedCounty(value);
                          setSelectedTown('');
                          if (activeStoreSlug) exitStoreToMall();
                        }}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--maze-text-muted)] mb-1">
                        Town / Estate
                      </label>
                      <StorefrontSelect
                        ariaLabel="Select Town"
                        value={selectedTown}
                        options={[
                          { value: '', label: 'All Towns' },
                          ...townOptions.map((town) => ({ value: town, label: town })),
                        ]}
                        onChange={(value) => {
                          setSelectedTown(value);
                          if (activeStoreSlug) exitStoreToMall();
                        }}
                        className="w-full"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCounty('All');
                        setSelectedTown('');
                        setLocationPickerOpen(false);
                      }}
                      className="text-xs font-medium text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                    >
                      Reset area
                    </button>
                    <button
                      type="button"
                      onClick={() => setLocationPickerOpen(false)}
                      className="px-3.5 py-1.5 rounded-full bg-[var(--maze-accent)] border border-[#A3A3A3] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] text-white text-xs font-semibold hover:bg-[#000000]"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Center: Desktop/Tablet Pill-Shaped Global Search Bar (>= 768px) */}
          <div className="order-2 hidden min-w-0 flex-1 justify-center px-2 md:flex">
            <SearchWidget
              variant="storefront"
              mode="inline"
              value={query}
              onChange={(next) => {
                setQuery(next);
                if (activeStoreSlug) exitStoreToMall();
              }}
              onSubmit={() => void loadDirectory()}
              placeholder="Search products, brands, or stores..."
              label="Search products, brands, stores"
              ariaLabel="Search products, brands, or stores"
              clearButtonLabel="Clear search"
              className="w-full min-w-0"
              trailingAction={
                <button
                  type="button"
                  onClick={() => void loadDirectory()}
                  className="inline-flex h-9 min-w-[68px] shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-[#141414] px-3 text-xs font-semibold leading-none text-white dark:bg-white dark:text-black"
                >
                  Search
                </button>
              }
            />
          </div>

          {/* Right: Search (mobile), Wishlist, Vouchers, Cart trigger, Account */}
          <div className="order-1 ml-auto flex shrink-0 items-center justify-end gap-1.5 sm:gap-2 md:order-3">

            <button
              type="button"
              onClick={() => {
                if (activeStoreSlug) exitStoreToMall();
                setWishlistOnly((w) => !w);
              }}
              aria-label="Toggle saved wishlist items"
              title="Wishlist"
              className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                wishlistOnly
                  ? 'bg-[#F0F0F2] text-[var(--maze-accent)] border border-[#A3A3A3] dark:bg-[#141414] dark:text-[#A3A3A3]'
                  : 'bg-[var(--maze-surface-muted)] text-[var(--maze-text)] hover:bg-black/10 dark:hover:bg-neutral-800'
              }`}
            >
              <Heart className={`w-4 h-4 ${wishlistOnly ? 'fill-current' : ''}`} />
              {wishlistIds.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-[9px] font-bold flex items-center justify-center tabular-nums">
                  {wishlistIds.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setLoyaltyModalOpen(true)}
              aria-label="Vouchers and points"
              title="Vouchers & Points"
              className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[var(--maze-surface-muted)] text-xs font-medium text-[#141414] dark:text-neutral-200 hover:bg-black/10 dark:hover:bg-neutral-800 transition-colors"
            >
              <Award className="w-3.5 h-3.5 text-[#7A7A7E]" />
              <span>Vouchers</span>
              {savedVouchers.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-[10px] font-semibold tabular-nums">
                  {savedVouchers.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setPlacedOrders(null);
                setBagOpen(true);
              }}
              aria-label={`Open shopping cart with ${totalBagCount} items`}
              className="relative inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[var(--maze-accent)] border border-[#A3A3A3] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] text-white text-xs font-semibold tabular-nums transition-colors hover:bg-[#000000]"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cart</span>
              <span className="px-1.5 py-0.2 rounded-full bg-white/20 dark:bg-black/15 text-[10px] font-bold leading-tight">
                {totalBagCount}
              </span>
            </button>

            {onOpenLogin && (
              <button
                type="button"
                onClick={onOpenLogin}
                className="hidden md:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-[var(--maze-surface-muted)] hover:bg-black/10 dark:hover:bg-neutral-800 text-xs font-semibold text-[var(--maze-text)] transition-colors"
              >
                <User className="w-3.5 h-3.5 text-[#7A7A7E]" />
                <span className="max-w-[90px] truncate">
                  {isSignedIn && shopperUsername ? `@${shopperUsername}` : 'Sign in'}
                </span>
              </button>
            )}
          </div>

          {/* Mobile: full-width search row with black Search button */}
          <div className="order-4 w-full min-w-0 md:hidden">
            <SearchWidget
              variant="storefront"
              mode="inline"
              value={query}
              onChange={(next) => {
                setQuery(next);
                if (activeStoreSlug) exitStoreToMall();
              }}
              onSubmit={() => void loadDirectory()}
              placeholder="Search products, brands or stores…"
              label="Search products, brands, stores"
              ariaLabel="Search products, brands, or stores"
              clearButtonLabel="Clear search"
              className="w-full min-w-0"
              trailingAction={
                <button
                  type="button"
                  onClick={() => void loadDirectory()}
                  className="inline-flex h-9 min-w-[68px] shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-[#141414] px-3 text-xs font-semibold text-white"
                >
                  Search
                </button>
              }
            />
          </div>
        </div>
      </header>

      {/* ---------------- MAIN CONTAINER ---------------- */}
      <main style={overscroll.style} className="w-full max-w-[1920px] mx-auto px-3.5 sm:px-6 2xl:px-10 py-3 sm:py-5 pb-24 space-y-5">
        {activeMallTab === 'explore' ? (
          <section className="min-w-0 space-y-5">
            <MallExploreCategories
              facets={facets}
              onSelect={(department, category = '') => {
                setShelf({ department, category, brand: '' });
                setSelectedCategory('All');
                setActiveAisleId('all');
                setQuery('');
                setDealsOnly(false);
                setWishlistOnly(false);
                setActiveStoreSlug(null);
                setActiveMallTab('home');
                mallNavRef.current?.push({ kind: 'home' }, '/marketplace');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
            {exploreContent || (
              <div className="rounded-[20px] border border-[#E5E5E7] bg-white p-6 text-sm text-[#7A7A7E] dark:border-[#2C2C2E] dark:bg-[#0A0A0A]">
                Market Prices will appear here.
              </div>
            )}
          </section>
        ) : null}
        {activeMallTab !== 'explore' && (
        activeStoreSlug ? (
          /* ---------------- STORE MINI-PAGE VIEW (/store/:slug) ---------------- */
          <section className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={exitStoreToMall}
                className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[var(--maze-text)] hover:opacity-75 transition-opacity"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Marketplace
              </button>

              {storeDetail && (
                <div className="flex flex-wrap items-center gap-2">


                  <button
                    type="button"
                    onClick={() => handleMessageSpecificStore(storeDetail)}
                    className="maze-specular inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[var(--maze-accent)] border border-[#A3A3A3] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45)] text-white dark:text-[#141414] text-xs font-semibold hover:bg-[#000000] dark:hover:bg-white"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Message Shop
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleCopyText(currentMiniPageUrl, 'Storefront link');
                      setCopiedSlugUrl(true);
                      window.setTimeout(() => setCopiedSlugUrl(false), 2200);
                    }}
                    className="px-3.5 py-2 rounded-full bg-[var(--maze-surface-muted)] text-xs font-semibold text-[var(--maze-text)] inline-flex items-center gap-1.5"
                  >
                    {copiedSlugUrl ? (
                      <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                    ) : (
                      <Share2 className="w-3.5 h-3.5 text-[#7A7A7E]" />
                    )}
                    {copiedSlugUrl ? 'Link Copied' : `Share /store/${storeDetail.store_slug}`}
                  </button>
                </div>
              )}
            </div>

            {loading ? (
              <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-12 text-center text-sm text-[#7A7A7E]">
                Loading storefront...
              </div>
            ) : error || !storeDetail ? (
              <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-10 text-center space-y-3">
                <p className="text-sm font-semibold text-[#BE123C]">
                  {error || 'Storefront could not be loaded.'}
                </p>
                <button
                  type="button"
                  onClick={exitStoreToMall}
                  className="px-4 py-2 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-xs font-semibold"
                >
                  Browse All Merchants
                </button>
              </div>
            ) : (
              <>
                <div className="rounded-[24px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-5 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-5">
                  <div className="flex items-start gap-4 min-w-0">
                    <StoreAvatar name={storeDetail.shop_name} icon={storeDetail.icon} size="md" />
                    <div className="min-w-0 space-y-1.5">
                      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--maze-text-muted)]">
                        <BadgeCheck className="w-4 h-4 text-[#22C55E]" />
                        <span className="text-[var(--maze-text)] font-semibold">
                          Verified Shop
                        </span>
                        <span>·</span>
                        <span>
                          {storeDetail.town}, {storeDetail.county}
                        </span>
                      </div>
                      <h1 className="text-xl sm:text-2xl font-bold text-[var(--maze-text)] tracking-tight">
                        {storeDetail.shop_name}
                      </h1>
                      <p className="text-xs sm:text-sm text-[var(--maze-text-muted)]">
                        {[
                          storeDetail.exact_location,
                          storeDetail.contact_info,
                          storeDetail.mpesa_till_or_paybill
                            ? `M-Pesa ${storeDetail.mpesa_till_or_paybill}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <div className="pt-1 flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-3 py-1 rounded-full bg-white dark:bg-[#141414] text-[var(--maze-text)] font-medium tabular-nums">
                          {storeDetail.listing_count} items
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-medium ${
                            storeDetail.local_delivery_enabled
                              ? 'bg-white dark:bg-[#141414] text-[var(--maze-text)]'
                              : 'bg-white/70 dark:bg-[#141414] text-[var(--maze-text-muted)]'
                          }`}
                        >
                          {storeDetail.local_delivery_enabled ? (
                            <>
                              <Truck className="w-3.5 h-3.5 text-[#22C55E]" />
                              Local Delivery ({formatKesAmount(storeDetail.local_delivery_fee_kes)})
                            </>
                          ) : (
                            <>
                              <Store className="w-3.5 h-3.5" />
                              Click &amp; Collect Only
                            </>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {storeAds.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {storeAds.map((ad) => {
                      const adSav = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
                      return (
                        <div
                          key={ad.id}
                          className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-5 space-y-2"
                        >
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#BE123C]">
                            {[ad.tier_label || ad.department || 'Store Offer', ad.promo_badge]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          <h3 className="text-base font-bold text-[var(--maze-text)]">
                            {ad.title}
                          </h3>
                          {adSav.hasPromo && (
                            <div className="flex flex-wrap items-center gap-2 tabular-nums">
                              <span className="text-sm font-bold text-[var(--maze-text)]">
                                {formatKesAmount(adSav.current)}
                              </span>
                              {adSav.hasDiscount && (
                                <>
                                  <span className="text-xs text-[#7A7A7E] line-through">
                                    {formatKesAmount(adSav.original)}
                                  </span>
                                  <span className="px-2.5 py-0.5 rounded-full bg-[#FFE4E6] text-[#BE123C] text-[11px] font-semibold">
                                    Save {formatKesAmount(adSav.savedAmount)}
                                  </span>
                                </>
                              )}
                            </div>
                          )}
                          <p className="text-xs text-[var(--maze-text-muted)]">
                            {ad.description}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-bold tracking-tight text-[var(--maze-text)]">
                      Catalog ({sortedStoreListings.length})
                    </h2>
                    <div className="flex items-center gap-2.5">
                      <StorefrontSelect
                        ariaLabel="Sort store catalog"
                        value={mallSortBy}
                        options={MALL_SORT_OPTIONS}
                        onChange={(value) => setMallSortBy(value as MallSortValue)}
                      />
                    </div>
                  </div>

                  <MallShelfFilters facets={facetsFromListings(storeListings)} value={storeShelf} onChange={setStoreShelf} />

                  {sortedStoreListings.length === 0 ? (
                    <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-12 text-center text-sm text-[#7A7A7E]">
                      This shop has not published items yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 min-[1800px]:grid-cols-7 gap-[12px] sm:gap-[18px] lg:gap-[20px] xl:gap-[24px]">
                      {sortedStoreListings.map((item) =>
                        renderProductCard(item, storeDetail.shop_name)
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        ) : (
          /* ---------------- MAIN SCANDINAVIAN MARKETPLACE MALL ---------------- */
          <>
            {/* Mall section heading */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--maze-text-muted)] truncate">
                    {selectedCategory !== 'All' ? selectedCategory : 'Marketplace'}
                  </p>
                  <div className="flex items-baseline gap-2 min-w-0">
                    <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--maze-text)] truncate">
                      {activeAisleId !== 'all'
                        ? MALL_COLLECTIONS.find((c) => c.id === activeAisleId)?.label || 'Maze Mall'
                        : 'Maze Mall'}
                    </h2>
                    <span className="text-xs font-medium text-[var(--maze-text-muted)] tabular-nums shrink-0">
                      {sortedListings.length} {sortedListings.length === 1 ? 'item' : 'items'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onOpenDownloads && (
                    <button
                      type="button"
                      onClick={onOpenDownloads}
                      className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Get App
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDealsOnly(false);
                      setWishlistOnly(false);
                      setActiveAisleId('all');
                      setSelectedCategory('All');
                      setQuery('');
                    }}
                    className="text-xs font-medium text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                  >
                    See all
                  </button>
                </div>
              </div>
            </section>

            <div className={getCollapsibleBannerClassName(headerCollapsed)}>
              <MallDealTiles onExploreDeals={() => { setActiveMallTab('explore'); mallNavRef.current?.push({ kind: 'explore' }); }} />
            </div>

            <MallFilterBar
              selectedCategory={selectedCategory}
              onSelectCategory={(category) => {
                setActiveAisleId('all');
                setSelectedCategory(category);
                setQuery('');
                setDealsOnly(false);
                setWishlistOnly(false);
              }}
              onOpenBusinessTypePicker={() => {
                setLocationPickerOpen(false);
                setStoresDropdownOpen(false);
                setBusinessTypePickerOpen(true);
                mallNavRef.current?.push({ kind: 'business-type-picker' });
              }}
              storesCount={stores.length}
              storesDropdownOpen={storesDropdownOpen}
              onToggleStoresDropdown={() => {
                setLocationPickerOpen(false);
                setBusinessTypePickerOpen(false);
                setStoresDropdownOpen((o) => {
                  const next = !o;
                  if (next) mallNavRef.current?.push({ kind: 'filters', panel: 'stores' });
                  return next;
                });
              }}
              dealsOnly={dealsOnly}
              onToggleDealsOnly={() => {
                const next = !dealsOnly;
                setDealsOnly(next);
                if (next) {
                  setSelectedCategory('All');
                  setActiveAisleId('all');
                  setQuery('');
                }
              }}
              sortControl={
                <StorefrontSelect
                  ariaLabel="Sort listings"
                  value={mallSortBy}
                  options={MALL_SORT_OPTIONS}
                  onChange={(value) => setMallSortBy(value as MallSortValue)}
                />
              }
              itemCount={sortedListings.length}
              verifiedStoresDropdown={
                storesDropdownOpen && (
                  <div className="relative z-40" ref={storesDropdownRef}>
                    <div className="absolute left-0 top-full z-[80] mt-2 w-[min(92vw,420px)] max-w-[calc(100vw-24px)] rounded-[20px] border border-[var(--maze-border)] bg-[var(--maze-surface)] p-4 shadow-xl space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[var(--maze-text)]">
                            Verified Stores ({stores.length})
                          </p>
                          <p className="text-[11px] text-[var(--maze-text-muted)]">
                            Search a shop to view its items or message directly
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setStoresDropdownOpen(false)}
                          className="p-1.5 rounded-full text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                          aria-label="Close verified storefronts"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Search Bar + Explicit Search Button */}
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1 min-w-0">
                          <Search className="w-3.5 h-3.5 text-[#7A7A7E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={storeSearchInput}
                            onChange={(e) => {
                              setStoreSearchInput(e.target.value);
                              setStoreSearchApplied(e.target.value);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                setStoreSearchApplied(storeSearchInput);
                              }
                            }}
                            placeholder="Search verified shop name or town..."
                            className="w-full h-9 pl-8 pr-3 rounded-full bg-[var(--maze-surface-muted)] text-xs text-[var(--maze-text)] placeholder:text-[#7A7A7E] focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setStoreSearchApplied(storeSearchInput)}
                          className="h-9 px-3.5 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-xs font-semibold shrink-0"
                        >
                          Search
                        </button>
                      </div>

                      {/* Scrollable Shops List */}
                      <div className="max-h-72 overflow-y-auto divide-y divide-black/5 dark:divide-neutral-900">
                        {filteredVerifiedStores.length === 0 ? (
                          <div className="py-8 text-center text-xs text-[#7A7A7E]">
                            No verified shops match &ldquo;{storeSearchApplied || storeSearchInput}&rdquo;.
                          </div>
                        ) : (
                          filteredVerifiedStores.slice(0, 60).map((st) => (
                            <div
                              key={st.business_id}
                              className="py-2.5 flex items-center justify-between gap-2.5"
                            >
                              <button
                                type="button"
                                onClick={() => openStore(st.store_slug)}
                                className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
                              >
                                <StoreAvatar name={st.shop_name} icon={st.icon} size="sm" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1">
                                    <span className="text-xs font-semibold text-[var(--maze-text)] truncate group-hover:underline">
                                      {st.shop_name}
                                    </span>
                                    <BadgeCheck className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                                  </div>
                                  <p className="text-[11px] text-[var(--maze-text-muted)] truncate tabular-nums">
                                    {st.town}, {st.county} · {st.listing_count} items ·{' '}
                                    {st.local_delivery_enabled ? 'Local Delivery' : 'Pickup Only'}
                                  </p>
                                </div>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleMessageSpecificStore(st)}
                                aria-label={`Message ${st.shop_name}`}
                                title={`Message ${st.shop_name}`}
                                className="w-8 h-8 rounded-full bg-[var(--maze-surface-muted)] hover:bg-[#141414] hover:text-white dark:hover:bg-white dark:hover:text-black text-[#141414] dark:text-neutral-200 flex items-center justify-center shrink-0 transition-colors"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                )
              }
            />

            <BusinessTypePickerModal
              open={businessTypePickerOpen}
              selectedCategory={selectedCategory}
              onSelect={(category) => {
                setActiveAisleId('all');
                setSelectedCategory(category);
                setQuery('');
                setDealsOnly(false);
                setWishlistOnly(false);
              }}
              onClose={() => setBusinessTypePickerOpen(false)}
            />

            <SponsoredSlotStrip
              slot="hero_banner"
              surface="maze_mall"
              county={selectedCounty !== 'All' ? selectedCounty : undefined}
              town={selectedTown || undefined}
              query={query.trim() || undefined}
              onSelectStoreSlug={openStore}
            />

            {/* Screen 2: Product Discovery Grid */}
            <section id="mall-catalog-grid" className="space-y-4">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--maze-text)]">
                  {wishlistOnly
                    ? 'Saved Wishlist'
                    : query.trim()
                      ? `Results for "${query.trim()}"`
                      : dealsOnly
                        ? 'Promos & Offers'
                        : 'Discover Products'}
                </h2>
                {(query.trim() ||
                  dealsOnly ||
                  wishlistOnly ||
                  selectedCategory !== 'All' ||
                  selectedCounty !== 'All' ||
                  shelf.department) && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setSelectedCategory('All');
                      setActiveAisleId('all');
                      setSelectedCounty('All');
                      setSelectedTown('');
                      setDealsOnly(false);
                      setWishlistOnly(false);
                      setShelf(NO_SHELF_FILTER);
                    }}
                    className="text-xs font-medium text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              <MallShelfFilters facets={facets} value={shelf} onChange={setShelf} />

              {loading ? (
                <div className="grid w-full min-w-0 grid-cols-2 gap-2.5 sm:gap-3.5 min-[769px]:grid-cols-[repeat(auto-fill,minmax(min(100%,208px),1fr))] min-[1600px]:mx-auto min-[1600px]:max-w-[1360px]">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <div
                      key={n}
                      className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] h-64 sm:h-72 animate-pulse"
                    />
                  ))}
                </div>
              ) : error ? (
                <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-10 text-center space-y-3">
                  <p className="text-sm font-semibold text-[#BE123C]">{error}</p>
                  <button
                    type="button"
                    onClick={() => void loadDirectory()}
                    className="px-5 py-2 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : sortedListings.length === 0 && ads.length === 0 ? (
                <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-12 text-center space-y-3">
                  <p className="text-sm font-semibold text-[var(--maze-text)]">
                    No matching products found
                  </p>
                  <p className="text-xs text-[var(--maze-text-muted)]">
                    Try clearing your search or selecting a different area or browsing Maze Mall.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setSelectedCategory('All');
                      setActiveAisleId('all');
                      setSelectedCounty('All');
                      setSelectedTown('');
                      setDealsOnly(false);
                      setWishlistOnly(false);
                    }}
                    className="mt-1 px-5 py-2 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-xs font-semibold"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <MallFeed
                  listings={sortedListings}
                  ads={ads}
                  filter={dealsOnly ? 'promos-offers' : 'all'}
                  seed="maze-mall"
                  columns={Math.min(mallGridColumns, 6)}
                  county={selectedCounty !== 'All' ? selectedCounty : undefined}
                  town={selectedTown || undefined}
                  query={query.trim() || undefined}
                  renderProductCard={renderProductCard}
                  onOpenListing={(item) => openProductDetail(item, 'details')}
                  onAddListing={(item) => handleAddToBag(item, 1)}
                  onMessageAd={handlePromoAdMessage}
                  onOpenStore={openStore}
                />
              )}
            </section>
          </>
        )
        )}
</main>

      <nav
        aria-label="Maze Mall bottom navigation"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-[#E5E5E7] bg-white/95 px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] backdrop-blur-sm dark:border-[#2C2C2E] dark:bg-[#0A0A0A]/95"
      >
        <div className="mx-auto grid max-w-[620px] grid-cols-5 gap-1">
          {([
            { id: 'home', label: 'Home', Icon: Home },
            { id: 'explore', label: 'Explore', Icon: Compass },
            { id: 'chats', label: 'Chats', Icon: MessageCircle },
            { id: 'saved', label: 'Saved', Icon: Heart },
            { id: 'cart', label: 'Cart', Icon: ShoppingBag },
          ] as const).map(({ id, label, Icon }) => {
            const active = activeMallTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  if (id === 'home') {
                    setActiveMallTab('home');
                    setWishlistOnly(false);
                    setQuery('');
                    setSelectedCategory('All');
                    setActiveAisleId('all');
                    setDealsOnly(false);
                    if (activeStoreSlug) exitStoreToMall();
                    return;
                  }
                  if (id === 'explore') {
                    setActiveMallTab('explore');
                    mallNavRef.current?.push({ kind: 'explore' });
                    return;
                  }
                  if (id === 'chats') {
                    if (!isSignedIn) onOpenLogin?.();
                    else if (onOpenChats) onOpenChats();
                    else onNotify?.('Open a store to start a conversation.');
                    return;
                  }
                  if (id === 'saved') {
                    setActiveMallTab('saved');
                    setWishlistOnly(true);
                    if (activeStoreSlug) exitStoreToMall();
                    return;
                  }
                  setActiveMallTab('cart');
                  if (activeStoreSlug) exitStoreToMall();
                  setPlacedOrders(null);
                  setBagOpen(true);
                }}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[10px] px-1 text-[10px] font-semibold transition-colors motion-reduce:transition-none ${
                  active
                    ? 'text-[var(--maze-accent)] dark:text-[#A3A3A3]'
                    : 'text-[var(--maze-text-muted)]'
                }`}
              >
                <span className={`relative flex h-6 w-7 items-center justify-center rounded-[7px] ${
                  active ? 'bg-[var(--maze-accent-soft)]' : ''
                }`}>
                  <Icon className="h-[18px] w-[18px]" strokeWidth={1.5} />
                  {id === 'cart' && totalBagCount > 0 ? (
                    <span className="absolute -right-1.5 -top-1 min-w-[14px] rounded-full bg-[var(--maze-accent)] px-1 text-[8px] leading-[14px] text-white tabular-nums">{totalBagCount}</span>
                  ) : null}
                </span>
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* ---------------- SCREEN 3: FULL-SCREEN PRODUCT DETAIL PAGE (PDP) ---------------- */}
      {claimTarget && (() => {
        const storeMeta = storeByUid.get(claimTarget.vendor_uid);
        const isService =
          (claimTarget.business_type || '').toLowerCase().includes('service') ||
          (claimTarget.category || '').toLowerCase().includes('service');
        const isRental =
          (claimTarget.business_type || '').toLowerCase().includes('real estate') ||
          (claimTarget.category || '').toLowerCase().includes('rental') ||
          (claimTarget.category || '').toLowerCase().includes('property');
        const isRestricted =
          (claimTarget.business_type || '').toLowerCase().includes('pharmacy') ||
          (claimTarget.category || '').toLowerCase().includes('pharmacy');
        const derivedActionKind: ProductActionKind = isRestricted
          ? 'request'
          : isService
            ? 'book'
            : isRental
              ? 'enquire'
              : 'bag';

        return (
          <ProductDetailView
            listing={claimTarget}
            storeMeta={storeMeta}
            actionKind={derivedActionKind}
            isWishlisted={wishlistIds.includes(claimTarget.id)}
            selectedLocationLabel={selectedCounty !== 'All' ? selectedCounty : undefined}
            onBack={handleMallBack}
            onToggleWishlist={toggleWishlist}
            onShare={(lst) => {
              const slug =
                lst.store_slug || storeByUid.get(lst.vendor_uid)?.store_slug || lst.vendor_uid;
              const shareUrl =
                typeof window !== 'undefined' ? `${window.location.origin}/store/${slug}` : '';
              void handleCopyText(shareUrl, 'Product link');
            }}
            onVisitStore={(slug) => openStore(slug)}
            onMessageStore={(lst) => {
              if (onMessageStore && isSignedIn) {
                setClaimTarget(null);
                onMessageStore(lst);
              } else {
                setClaimTab('message');
              }
            }}
            onPrimaryAction={(lst, qty) => {
              if (derivedActionKind === 'request' || derivedActionKind === 'enquire' || derivedActionKind === 'book') {
                if (onMessageStore && isSignedIn) {
                  setClaimTarget(null);
                  onMessageStore(lst);
                } else {
                  setClaimTab('message');
                }
                return;
              }
              handleAddToBag(lst, qty);
              setClaimTarget(null);
              setBagOpen(true);
            }}
            reviewsContent={
              <ProductReviewsPanel
                listingId={claimTarget.id}
                token={sessionToken}
                onRequireLogin={onOpenLogin}
              />
            }
            extraContent={
              <div className="pt-2 space-y-3">
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-full bg-[var(--maze-surface-muted)]">
                  <button
                    type="button"
                    onClick={() => setClaimTab('details')}
                    className={`py-2 rounded-full text-xs font-semibold transition-colors ${
                      claimTab === 'details'
                        ? 'bg-white dark:bg-black text-[var(--maze-text)]'
                        : 'text-[#7A7A7E]'
                    }`}
                  >
                    Overview
                  </button>
                  <button
                    type="button"
                    onClick={() => setClaimTab('voucher')}
                    className={`py-2 rounded-full text-xs font-semibold transition-colors ${
                      claimTab === 'voucher'
                        ? 'bg-white dark:bg-black text-[var(--maze-text)]'
                        : 'text-[#7A7A7E]'
                    }`}
                  >
                    Voucher
                  </button>
                  <button
                    type="button"
                    onClick={() => setClaimTab('message')}
                    className={`py-2 rounded-full text-xs font-semibold transition-colors ${
                      claimTab === 'message'
                        ? 'bg-white dark:bg-black text-[var(--maze-text)]'
                        : 'text-[#7A7A7E]'
                    }`}
                  >
                    Message Shop
                  </button>
                </div>

                {claimTab === 'voucher' && (
                  <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-4 space-y-3">
                    {issuedClaim ? (
                      <div className="text-center space-y-3">
                        <div className="flex justify-center">
                          <QrSvgGraphic
                            value={issuedClaim.code}
                            label="Present at Shop POS Counter"
                            sizePx={136}
                          />
                        </div>
                        <div className="rounded-[12px] bg-white dark:bg-[#141414] py-2 px-3.5 flex items-center justify-between">
                          <span className="font-mono text-base font-bold text-[var(--maze-text)]">
                            {issuedClaim.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyText(issuedClaim.code, 'Voucher code')}
                            className="text-xs font-semibold text-[var(--maze-text)] inline-flex items-center gap-1"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            {copiedCode === issuedClaim.code ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <p className="text-[11px] text-[var(--maze-text-muted)]">
                          Present this voucher code at {claimTarget.shop_name} counter (+50 Loyalty Points).
                        </p>
                      </div>
                    ) : (
                      <form onSubmit={handleClaimVoucher} className="space-y-3">
                        <p className="text-xs text-[var(--maze-text-muted)]">
                          Lock in this price for in-store pickup (+50 Loyalty Points).
                        </p>
                        {claimError && <p className="text-xs text-[#BE123C]">{claimError}</p>}
                        <button
                          type="submit"
                          disabled={claimBusy}
                          className="w-full h-11 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-xs font-semibold"
                        >
                          {claimBusy ? 'Issuing Voucher...' : 'Issue Counter Voucher'}
                        </button>
                      </form>
                    )}
                  </div>
                )}

                {claimTab === 'message' && (
                  <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-4 space-y-3">
                    <textarea
                      rows={3}
                      value={guestInquiryText}
                      onChange={(e) => setGuestInquiryText(e.target.value)}
                      className="w-full rounded-[12px] bg-white dark:bg-[#141414] px-3 py-2 text-xs text-[var(--maze-text)] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyText(guestInquiryText, 'Inquiry message')}
                      className="w-full h-10 rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] text-xs font-semibold"
                    >
                      Copy Inquiry
                    </button>
                  </div>
                )}
              </div>
            }
          />
        );
      })()}

      {/* ---------------- SLIDE-OVER CART & CHECKOUT DRAWER ---------------- */}
      {bagOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]"
          onClick={(event) => {
            if (event.target === event.currentTarget) setBagOpen(false);
          }}
        >
          <div
            ref={cartDrawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Shopping cart"
            className="w-full sm:max-w-lg bg-[#F8F8F8] dark:bg-black h-full flex flex-col border-l border-black/10 dark:border-neutral-900"
          >
            <div className="px-6 py-4 bg-[var(--maze-surface)] border-b border-black/5 dark:border-neutral-900 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-[var(--maze-text)]">
                  Cart (<span className="tabular-nums">{totalBagCount}</span>)
                </h2>
                <p className="text-xs text-[var(--maze-text-muted)]">
                  Orders settle directly with each merchant
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBagOpen(false)}
                className="w-9 h-9 rounded-full bg-[var(--maze-surface-muted)] flex items-center justify-center text-[var(--maze-text)]"
                aria-label="Close cart"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {!placedOrders && savedCodes.length > 0 && (
                <section aria-label="Order codes" className="rounded-[20px] bg-[var(--maze-surface)] p-5 space-y-3">
                  <h3 className="text-sm font-bold text-[var(--maze-text)]">Order codes</h3>
                  <p className="text-xs text-[var(--maze-text-muted)]">Show a code at the shop to claim your order.</p>
                  <ul className="space-y-2">
                    {savedCodes.map((c) => (
                      <li key={c.code} className="flex items-center justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block font-mono text-sm font-bold text-[var(--maze-text)]">{c.code}</span>
                          <span className="block truncate text-xs text-[var(--maze-text-muted)]">{c.shop}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(c.code, 'Order code')}
                          className="shrink-0 rounded-full bg-[var(--maze-surface-muted)] px-3 py-1.5 text-xs font-semibold text-[var(--maze-text)]"
                        >
                          {copiedCode === c.code ? 'Copied' : 'Copy'}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {placedOrders ? (
                <div className="space-y-4">
                  <div className="rounded-[20px] bg-[var(--maze-surface)] border border-[#22C55E]/30 p-5 space-y-1">
                    <div className="flex items-center gap-2 text-sm font-bold text-[var(--maze-text)]">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#22C55E]" />
                      Order(s) Placed
                    </div>
                    <p className="text-xs text-[var(--maze-text-muted)]">
                      Present your order code at the shop counter or await local dispatch.
                    </p>
                  </div>

                  {placedOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="rounded-[20px] bg-[var(--maze-surface)] p-5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-xs text-[var(--maze-text-muted)]">
                            {ord.shop_name} ·{' '}
                            {ord.fulfillment_mode === 'LOCAL_DELIVERY'
                              ? 'Local Delivery'
                              : 'Click & Collect'}
                          </p>
                          <p className="text-lg font-mono font-bold text-[var(--maze-text)] mt-0.5">
                            {ord.order_code}
                          </p>
                          <p className="text-xs text-[var(--maze-text-muted)] mt-1">
                            {ord.payment_status === 'STK_PENDING_VENDOR_DIRECT'
                              ? 'M-Pesa STK prompt sent directly from merchant Paybill/Till.'
                              : 'Pay directly at counter or upon delivery.'}
                          </p>
                        </div>
                        <QrSvgGraphic
                          value={ord.order_code}
                          label={`Order QR ${ord.order_code}`}
                          sizePx={84}
                        />
                      </div>

                      <div className="border-t border-black/5 dark:border-neutral-900 pt-2.5 flex items-center justify-between text-xs tabular-nums">
                        <span className="text-[var(--maze-text-muted)]">
                          {ord.items.length} item(s) · {formatKesAmount(ord.total_kes)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(ord.order_code, 'Order code')}
                          className="inline-flex items-center gap-1 font-semibold text-[var(--maze-text)] hover:underline"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedCode === ord.order_code ? 'Copied' : 'Copy Code'}
                        </button>
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => {
                      setPlacedOrders(null);
                      setBagOpen(false);
                    }}
                    className="w-full py-3 rounded-full bg-[var(--maze-accent)] border border-[#A3A3A3] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] text-white text-sm font-semibold hover:bg-[#000000]"
                  >
                    Continue Shopping
                  </button>
                </div>
              ) : bagGroups.length === 0 ? (
                <div className="py-20 text-center space-y-2">
                  <ShoppingBag className="w-8 h-8 text-[#7A7A7E] mx-auto" />
                  <p className="text-sm font-semibold text-[var(--maze-text)]">
                    Your cart is empty
                  </p>
                  <p className="text-xs text-[var(--maze-text-muted)]">
                    Tap the bag icon on any product to add it to your cart.
                  </p>
                </div>
              ) : (
                <>
                  {bagGroups.map((group) => (
                    <div
                      key={group.business_id}
                      className="rounded-[20px] bg-[var(--maze-surface)] overflow-hidden"
                    >
                      <div className="px-4 py-3 bg-[var(--maze-surface-muted)] flex items-center justify-between text-xs">
                        <span className="font-semibold text-[var(--maze-text)]">
                          {group.shop_name}
                        </span>
                        <span className="font-semibold text-[var(--maze-text)] tabular-nums">
                          {formatKesAmount(group.itemsSubtotalKes)}
                        </span>
                      </div>
                      <div className="divide-y divide-black/5 dark:divide-neutral-900">
                        {group.items.map((item) => {
                          const eff =
                            item.promo_price_kes && item.promo_price_kes < item.unit_price_kes
                              ? item.promo_price_kes
                              : item.unit_price_kes;
                          return (
                            <div
                              key={`${item.business_id}:${item.sku_id}`}
                              className="p-3.5 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-[var(--maze-text)] truncate">
                                  {item.product_name}
                                </p>
                                <p className="text-xs text-[var(--maze-text-muted)] tabular-nums mt-0.5">
                                  {formatKesAmount(eff)} / {item.unit}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(item.business_id, item.sku_id, -1)}
                                  className="w-7 h-7 rounded-full bg-[var(--maze-surface-muted)] flex items-center justify-center text-[var(--maze-text)]"
                                  aria-label="Decrease quantity"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-7 text-center text-xs font-semibold tabular-nums">
                                  {item.qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(item.business_id, item.sku_id, 1)}
                                  className="w-7 h-7 rounded-full bg-[var(--maze-surface-muted)] flex items-center justify-center text-[var(--maze-text)]"
                                  aria-label="Increase quantity"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeCartItem(item.business_id, item.sku_id)}
                                  className="p-1.5 text-[#7A7A7E] hover:text-[#BE123C]"
                                  aria-label="Remove item"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="px-4 py-2 bg-[#F8F8F8] dark:bg-black/40 text-[11px] text-[var(--maze-text-muted)] flex items-center justify-between tabular-nums">
                        <span>Delivery availability</span>
                        <span>
                          {group.local_delivery_enabled
                            ? `Local delivery ${formatKesAmount(group.local_delivery_fee_kes)}`
                            : 'Click & Collect only'}
                        </span>
                      </div>
                    </div>
                  ))}

                  <form id="mall-checkout-form" onSubmit={handleCheckoutSubmit} className="space-y-4">
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-[var(--maze-text)]">
                        Fulfillment Option
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setFulfillmentMode('CLICK_COLLECT')}
                          className={`p-3 rounded-[14px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                            fulfillmentMode === 'CLICK_COLLECT'
                              ? 'bg-[var(--maze-accent)] text-[var(--maze-surface)]'
                              : 'bg-[#F0F0F2] text-[#141414] dark:bg-[#141414] dark:text-neutral-200'
                          }`}
                        >
                          <Store className="w-3.5 h-3.5" />
                          Click &amp; Collect
                        </button>
                        <button
                          type="button"
                          disabled={!canOfferLocalDelivery}
                          onClick={() => {
                            if (canOfferLocalDelivery) setFulfillmentMode('LOCAL_DELIVERY');
                          }}
                          className={`p-3 rounded-[14px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                            !canOfferLocalDelivery
                              ? 'bg-[#F0F0F2] text-[#7A7A7E]/60 dark:bg-[#141414] dark:text-neutral-600 cursor-not-allowed'
                              : fulfillmentMode === 'LOCAL_DELIVERY'
                                ? 'bg-[var(--maze-accent)] text-[var(--maze-surface)]'
                                : 'bg-[#F0F0F2] text-[#141414] dark:bg-[#141414] dark:text-neutral-200'
                          }`}
                        >
                          <Truck className="w-3.5 h-3.5" />
                          Local Delivery
                        </button>
                      </div>
                      {!canOfferLocalDelivery && pickupOnlyStoresInBag.length > 0 && (
                        <p className="text-[11px] text-[var(--maze-text-muted)]">
                          Local delivery is unavailable because{' '}
                          <span className="font-semibold text-[#141414] dark:text-neutral-200">
                            {pickupOnlyStoresInBag.map((g) => g.shop_name).join(', ')}
                          </span>{' '}
                          only supports Click &amp; Collect.
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[var(--maze-text-muted)] mb-1">
                          Your Name *
                        </label>
                        <input
                          type="text"
                          required
                          autoComplete="name"
                          value={shopperName}
                          onChange={(e) => setShopperName(e.target.value)}
                          placeholder="e.g. Wanjiku Kamau"
                          className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-sm text-[var(--maze-text)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[var(--maze-text-muted)] mb-1">
                          M-Pesa Phone *
                        </label>
                        <input
                          type="tel"
                          required
                          value={shopperPhone}
                          onChange={(e) => setShopperPhone(e.target.value)}
                          placeholder="0712345678"
                          className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-sm font-mono text-[var(--maze-text)] focus:outline-none"
                        />
                      </div>
                    </div>

                    {fulfillmentMode === 'LOCAL_DELIVERY' && canOfferLocalDelivery && (
                      <div>
                        <label className="block text-xs font-medium text-[var(--maze-text-muted)] mb-1">
                          Delivery Estate / Drop-off Point *
                        </label>
                        <input
                          type="text"
                          required
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          placeholder="e.g. Kilimani, Denis Pritt Rd, Apt 4B"
                          className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-sm text-[var(--maze-text)] focus:outline-none"
                        />
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-[var(--maze-text)]">
                        Payment Option
                      </label>
                      <div className="space-y-2">
                        {bagTotals.anyStkSupported && (
                          <button
                            type="button"
                            onClick={() => setPaymentMethod('VENDOR_MPESA_STK')}
                            className={`w-full text-left p-3.5 rounded-[14px] text-xs transition-colors ${
                              paymentMethod === 'VENDOR_MPESA_STK'
                                ? 'bg-[var(--maze-accent)] text-[var(--maze-surface)]'
                                : 'bg-white dark:bg-[#141414] text-[var(--maze-text)]'
                            }`}
                          >
                            <p className="font-semibold">Direct M-Pesa STK Push</p>
                            <p className="text-[11px] opacity-75 mt-0.5">
                              Prompt sent straight from the merchant&apos;s Paybill or Till
                            </p>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('CASH_ON_PICKUP_DELIVERY')}
                          className={`w-full text-left p-3.5 rounded-[14px] text-xs transition-colors ${
                            paymentMethod === 'CASH_ON_PICKUP_DELIVERY'
                              ? 'bg-[var(--maze-accent)] text-[var(--maze-surface)]'
                              : 'bg-white dark:bg-[#141414] text-[var(--maze-text)]'
                          }`}
                        >
                          <p className="font-semibold">Pay at Shop Counter or Delivery</p>
                          <p className="text-[11px] opacity-75 mt-0.5">
                            Reserve items with an order code and settle directly
                          </p>
                        </button>
                      </div>
                    </div>

                    {checkoutError && (
                      <div className="rounded-[14px] bg-[#FFE4E6] px-3.5 py-2.5 text-xs text-[#BE123C]">
                        {checkoutError}
                      </div>
                    )}
                  </form>
                </>
              )}
            </div>

            {!placedOrders && bagGroups.length > 0 && (
              <div className="p-5 border-t border-black/5 dark:border-neutral-900 bg-[var(--maze-surface)] space-y-3">
                <div className="space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between text-[var(--maze-text-muted)]">
                    <span>
                      Subtotal ({bagGroups.length} shop{bagGroups.length > 1 ? 's' : ''})
                    </span>
                    <PriceTag amountMinor={Math.round(bagTotals.itemsTotal * 100)} />
                  </div>
                  {fulfillmentMode === 'LOCAL_DELIVERY' && canOfferLocalDelivery && (
                    <div className="flex justify-between text-[var(--maze-text-muted)]">
                      <span>Delivery Fees</span>
                      <span>{formatKesAmount(bagTotals.deliveryTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold text-[var(--maze-text)] pt-1.5 border-t border-black/5 dark:border-neutral-900">
                    <span>Total</span>
                    <span>{formatKesAmount(bagTotals.grandTotal)}</span>
                  </div>
                </div>
                <button
                  type="submit"
                  form="mall-checkout-form"
                  disabled={checkoutBusy}
                  className="maze-specular w-full py-3 rounded-full bg-[var(--maze-accent)] border border-[#A3A3A3] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45)] text-white dark:text-[#141414] text-sm font-semibold hover:bg-[#000000] dark:hover:bg-white disabled:opacity-50"
                >
                  {checkoutBusy ? 'Placing Order...' : 'Confirm Order'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- LOYALTY POINTS & VOUCHERS FULL-SCREEN VIEW ---------------- */}
      {loyaltyModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Shopper Loyalty Points and Vouchers"
          className="fixed inset-0 z-50 bg-[#F8F8F8] dark:bg-black flex flex-col overflow-hidden"
        >
          <div className="px-6 py-4 bg-[var(--maze-surface)] border-b border-black/5 dark:border-neutral-900 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[var(--maze-surface-muted)] flex items-center justify-center text-[var(--maze-text)]">
                <Award className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[var(--maze-text)]">
                  Loyalty Points &amp; Claimed Vouchers
                </h3>
                <p className="text-xs text-[var(--maze-text-muted)] tabular-nums">
                  {loyaltyPointsTotal} pts · {savedVouchers.length} claimed voucher(s)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLoyaltyModalOpen(false)}
              className="w-9 h-9 rounded-full bg-[var(--maze-surface-muted)] flex items-center justify-center text-[var(--maze-text)]"
              aria-label="Close vouchers"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            <div className="max-w-2xl mx-auto space-y-3">
              {savedVouchers.length === 0 ? (
                <div className="rounded-[20px] bg-[var(--maze-surface)] p-12 text-center space-y-2">
                  <QrCode className="w-8 h-8 text-[#7A7A7E] mx-auto" />
                  <p className="text-sm font-semibold text-[var(--maze-text)]">
                    No claimed vouchers yet
                  </p>
                  <p className="text-xs text-[var(--maze-text-muted)]">
                    Open any product and tap Claim Store Voucher (+50 pts) or place an order (+10
                    pts per item).
                  </p>
                </div>
              ) : (
                savedVouchers.map((v) => (
                  <div
                    key={v.code}
                    className="rounded-[20px] bg-[var(--maze-surface)] p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-bold text-[var(--maze-text)]">
                        {v.code}
                      </p>
                      <p className="text-xs font-semibold text-[#141414] dark:text-neutral-200 truncate">
                        {v.product}
                      </p>
                      <p className="text-[11px] text-[var(--maze-text-muted)] tabular-nums truncate">
                        {v.shopName} · {formatKesAmount(v.estTotalKes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(v.code, 'Voucher code')}
                      className="px-4 py-2 rounded-full bg-[var(--maze-surface-muted)] text-xs font-semibold text-[var(--maze-text)] shrink-0"
                    >
                      {copiedCode === v.code ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
