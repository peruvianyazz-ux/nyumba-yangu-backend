import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Heart,
  HeartPulse,
  MapPin,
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
import {
  clearMarketplaceCart,
  loadMarketplaceCart,
  saveMarketplaceCart,
  type MarketplaceCartEntry,
} from '../lib/localCache.ts';
import { CONSUMER_GALLERY_BANNERS } from '../lib/visualAssets.ts';
import { KENYA_COUNTIES, townsForCounty } from '../shared/kenyaLocations.ts';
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
  shopperUsername?: string;
  onNavigateStore?: (slug: string | null) => void;
  onBack?: () => void;
  onOpenLogin?: () => void;
  onOpenDownloads?: () => void;
  onMessageStore?: (listing: VendorListing) => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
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
    icon: <Sparkles className="w-4 h-4" strokeWidth={1.9} />,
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
const WISHLIST_STORAGE_KEY = 'maze_mall_wishlist_v1';
const ONBOARDING_DISMISSED_KEY = 'maze_mall_welcome_dismissed_v1';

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

function loadWishlistIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(WISHLIST_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function loadWelcomeDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(ONBOARDING_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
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

function chunkMallRows<T>(items: T[], size = 12): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function getStockStatusMeta(listing: VendorListing): {
  label: string;
  inStock: boolean;
  dotColor: string;
} {
  if (listing.listing_type === 'affiliate') {
    return { label: 'Partner Link', inStock: true, dotColor: 'bg-[#22C55E]' };
  }
  if (listing.listing_type === 'partner' || listing.platform_controlled_stock === false) {
    return { label: 'Available in store', inStock: true, dotColor: 'bg-[#22C55E]' };
  }
  const rem = Number(listing.units_remaining ?? 0);
  if (rem <= 0) {
    return { label: 'Out of stock', inStock: false, dotColor: 'bg-[#BE123C]' };
  }
  return {
    label: `In stock, ${rem} available`,
    inStock: true,
    dotColor: 'bg-[#22C55E]',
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
  shopperUsername = '',
  onNavigateStore,
  onBack,
  onOpenLogin,
  onOpenDownloads,
  onMessageStore,
  onNotify,
}) => {
  const [activeStoreSlug, setActiveStoreSlug] = useState<string | null>(initialStoreSlug || null);
  useEffect(() => {
    setActiveStoreSlug(initialStoreSlug || null);
  }, [initialStoreSlug]);

  // Welcome / Onboarding Screen 1 state
  const [welcomeDismissed, setWelcomeDismissed] = useState<boolean>(() => loadWelcomeDismissed());
  const dismissWelcome = () => {
    setWelcomeDismissed(true);
    try {
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, '1');
    } catch {
      // ignore
    }
  };

  // Search, Filter, Wishlist & Sort state
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [activeAisleId, setActiveAisleId] = useState<string>('all');
  const [selectedCounty, setSelectedCounty] = useState('All');
  const [selectedTown, setSelectedTown] = useState('');
  const [dealsOnly, setDealsOnly] = useState(false);
  const [wishlistOnly, setWishlistOnly] = useState(false);
  const [wishlistIds, setWishlistIds] = useState<string[]>(() => loadWishlistIds());
  const [mallSortBy, setMallSortBy] = useState<
    'recommended' | 'lowest_price' | 'biggest_discount' | 'nearest_store'
  >('recommended');
  const [justAddedListingId, setJustAddedListingId] = useState<string | null>(null);

  // Adaptive header UI state
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const [storesDropdownOpen, setStoresDropdownOpen] = useState(false);
  const [storeSearchInput, setStoreSearchInput] = useState('');
  const [storeSearchApplied, setStoreSearchApplied] = useState('');

  const storesDropdownRef = useRef<HTMLDivElement | null>(null);
  const locationPickerRef = useRef<HTMLDivElement | null>(null);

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
  const [shopperName, setShopperName] = useState(defaultShopperName);
  const [shopperPhone, setShopperPhone] = useState(defaultShopperPhone);
  const [fulfillmentMode, setFulfillmentMode] = useState<MarketplaceFulfillmentMode>('CLICK_COLLECT');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [paymentMethod, setPaymentMethod] =
    useState<MarketplaceOrderPaymentMethod>('CASH_ON_PICKUP_DELIVERY');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [placedOrders, setPlacedOrders] = useState<MarketplaceOrder[] | null>(null);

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

  useEffect(() => {
    saveMarketplaceCart(cart);
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(wishlistIds));
    } catch {
      // ignore
    }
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
        dealsOnly: dealsOnly || undefined,
      });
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
  }, [query, selectedCategory, selectedCounty, selectedTown, dealsOnly]);

  const loadStoreMiniPage = useCallback(async (slug: string) => {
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
    onNavigateStore?.(slug);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const exitStoreToMall = () => {
    setActiveStoreSlug(null);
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
      const exists = prev.includes(listingId);
      const next = exists ? prev.filter((id) => id !== listingId) : [listingId, ...prev];
      onNotify?.(exists ? 'Removed from Wishlist' : 'Saved to Wishlist', 'ok');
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
    const cleanPhone = shopperPhone.trim();
    if (!cleanPhone || cleanPhone.replace(/\D/g, '').length < 9) {
      setCheckoutError('Enter a valid mobile number for order updates or M-Pesa STK.');
      return;
    }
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
        shopper_name: shopperName.trim() || 'Shopper',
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

  // Dynamic category collections merged with curated Scandinavian tiles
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
    (source: VendorListing[]) => {
      const filtered = wishlistOnly ? source.filter((item) => wishlistIds.includes(item.id)) : source;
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

  const sortedListings = useMemo(() => sortMallItems(listings), [listings, sortMallItems]);
  const sortedStoreListings = useMemo(
    () => sortMallItems(storeListings),
    [storeListings, sortMallItems]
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
    const isSaved = wishlistIds.includes(item.id);
    const justAdded = justAddedListingId === item.id;
    const storeMeta = storeByUid.get(item.vendor_uid);
    const storeSlug = item.store_slug || storeMeta?.store_slug || item.vendor_uid;
    const resolvedThumb = resolveProductThumbnailUrl({
      product: item.product,
      imageUrl: item.image_url || undefined,
    });
    const displayShopName = storeNameOverride || item.shop_name;

    return (
      <article
        key={item.id}
        onClick={() => openProductDetail(item, 'details')}
        className="group rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] border border-transparent hover:border-[#141414]/15 dark:hover:border-neutral-700 p-3 sm:p-4 flex flex-col justify-between cursor-pointer transition-colors min-w-0"
      >
        <div className="space-y-3 min-w-0">
          {/* Card top bar: discount/promo badge + wishlist heart */}
          <div className="flex items-center justify-between gap-2 min-h-[24px]">
            {pr.discountPct > 0 ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#BE123C] text-white text-[10px] font-semibold tracking-wide tabular-nums">
                -{pr.discountPct}%
              </span>
            ) : pr.hasDeal || (item.promo_label && item.promo_label.trim()) ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FFE4E6] text-[#BE123C] dark:bg-[#BE123C]/20 dark:text-[#FDA4AF] text-[10px] font-semibold truncate max-w-[140px]">
                {item.promo_label?.trim() || 'Offer'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-[#7A7A7E] dark:text-neutral-400">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    Number(item.units_remaining ?? 0) > 0 || item.listing_type !== 'direct_vendor'
                      ? 'bg-[#22C55E]'
                      : 'bg-[#BE123C]'
                  }`}
                />
                <span className="truncate">{item.category || 'Catalog'}</span>
              </span>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleWishlist(item.id);
              }}
              aria-label={isSaved ? `Remove ${item.product} from wishlist` : `Save ${item.product} to wishlist`}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                isSaved
                  ? 'bg-[#FFE4E6] text-[#BE123C] dark:bg-[#BE123C]/25 dark:text-[#FDA4AF]'
                  : 'bg-white/80 dark:bg-[#141414] text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${isSaved ? 'fill-current' : ''}`} />
            </button>
          </div>

          {/* Studio Photo Surface */}
          <div className="relative h-32 sm:h-40 w-full rounded-[14px] bg-white dark:bg-[#141414] flex items-center justify-center overflow-hidden p-3">
            <ProductStudioImage
              title={item.product}
              department={item.business_type || item.category}
              imageUrl={resolvedThumb || undefined}
              className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-105"
            />
          </div>

          {/* Store / Brand attribution + Product title (ZERO SKUs on card) */}
          <div className="space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openStore(storeSlug);
                }}
                className="text-[11px] font-medium text-[#7A7A7E] dark:text-neutral-400 hover:text-[#141414] dark:hover:text-white truncate text-left"
              >
                {displayShopName}
                {item.town ? ` · ${item.town}` : ''}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onMessageStore && isSignedIn) {
                    onMessageStore(item);
                  } else {
                    openProductDetail(item, 'message');
                  }
                }}
                aria-label={`Message ${displayShopName}`}
                title={`Message ${displayShopName}`}
                className="p-1 rounded-full text-[#7A7A7E] hover:text-[#141414] dark:text-neutral-400 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
              >
                <MessageCircle className="w-3.5 h-3.5" />
              </button>
            </div>
            <h3 className="text-[13px] sm:text-sm font-semibold text-[#141414] dark:text-white leading-snug line-clamp-2 min-h-[2.5em]">
              {item.product}
            </h3>
          </div>
        </div>

        {/* Footer: Price (tabular-nums KSh) + 34x34 Charcoal circular quick-add bag */}
        <div className="pt-3 mt-2 flex items-end justify-between gap-2">
          <div className="min-w-0 tabular-nums">
            <p className="text-sm sm:text-[15px] font-bold text-[#141414] dark:text-white tracking-tight truncate">
              {formatKesAmount(pr.effective)}
            </p>
            {pr.hasDeal && pr.regular > pr.effective && (
              <p className="text-[11px] text-[#7A7A7E] dark:text-neutral-500 line-through truncate">
                {formatKesAmount(pr.regular)}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleAddToBag(item, 1);
            }}
            aria-label={`Quick add ${item.product} to cart`}
            title="Add to cart"
            className={`w-[34px] h-[34px] rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 ${
              justAdded
                ? 'bg-[#22C55E] text-white'
                : 'bg-[#141414] text-white hover:bg-black dark:bg-white dark:text-black dark:hover:bg-neutral-200'
            }`}
          >
            {justAdded ? (
              <Check className="w-4 h-4" strokeWidth={2.2} />
            ) : (
              <ShoppingBag className="w-4 h-4" strokeWidth={2} />
            )}
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="min-h-screen bg-[#F8F8F8] dark:bg-black text-[#141414] dark:text-neutral-100 font-sans antialiased">
      {/* ---------------- GLOBAL ADAPTIVE SCANDINAVIAN HEADER ---------------- */}
      <header className="sticky top-0 z-30 bg-[#F8F8F8]/95 dark:bg-black/95 backdrop-blur-md border-b border-black/5 dark:border-neutral-900">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-12 h-16 flex items-center justify-between gap-3">
          {/* Left: Back (optional) + Marketplace Wordmark + Delivery Area Pill */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="w-9 h-9 rounded-full bg-[#F0F0F2] dark:bg-[#141414] hover:bg-black/10 dark:hover:bg-neutral-800 flex items-center justify-center text-[#141414] dark:text-white transition-colors shrink-0"
                title="Back to Maze App"
                aria-label="Back to Maze App"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={exitStoreToMall}
              className="hidden sm:inline-flex items-center gap-1.5 text-left shrink-0"
            >
              <span className="text-lg font-bold tracking-tight text-[#141414] dark:text-white">
                Maze<span className="text-[#7A7A7E] font-medium">.</span>
              </span>
            </button>

            {/* Location Selector Pill */}
            <div className="relative min-w-0" ref={locationPickerRef}>
              <button
                type="button"
                onClick={() => setLocationPickerOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F0F0F2] dark:bg-[#141414] hover:bg-black/5 dark:hover:bg-neutral-800 text-xs font-medium text-[#141414] dark:text-neutral-200 transition-colors max-w-[175px] sm:max-w-[215px]"
              >
                <MapPin className="w-3.5 h-3.5 text-[#7A7A7E] dark:text-neutral-400 shrink-0" />
                <span className="truncate">{locationPillLabel}</span>
                <ChevronDown className="w-3 h-3 text-[#7A7A7E] shrink-0" />
              </button>

              {locationPickerOpen && (
                <div className="absolute left-0 mt-2 w-72 rounded-[20px] bg-white dark:bg-[#0A0A0A] border border-black/10 dark:border-neutral-800 p-4 z-50 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[#141414] dark:text-white">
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
                  <div className="space-y-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[#7A7A7E] dark:text-neutral-400 mb-1">
                        County
                      </label>
                      <select
                        aria-label="Select County"
                        value={selectedCounty}
                        onChange={(e) => {
                          setSelectedCounty(e.target.value);
                          setSelectedTown('');
                          if (activeStoreSlug) exitStoreToMall();
                        }}
                        className="w-full px-3 py-2 rounded-[12px] bg-[#F0F0F2] dark:bg-[#141414] text-xs font-medium text-[#141414] dark:text-white focus:outline-none"
                      >
                        <option value="All">All Counties</option>
                        {Array.from(
                          new Set([...counties, ...KENYA_COUNTIES.map((k) => k.name)])
                        ).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#7A7A7E] dark:text-neutral-400 mb-1">
                        Town / Estate
                      </label>
                      <select
                        aria-label="Select Town"
                        value={selectedTown}
                        onChange={(e) => {
                          setSelectedTown(e.target.value);
                          if (activeStoreSlug) exitStoreToMall();
                        }}
                        className="w-full px-3 py-2 rounded-[12px] bg-[#F0F0F2] dark:bg-[#141414] text-xs font-medium text-[#141414] dark:text-white focus:outline-none"
                      >
                        <option value="">All Towns</option>
                        {townOptions.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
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
                      className="px-3.5 py-1.5 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Center: Desktop/Tablet Pill-Shaped Global Search Bar (>= 768px) */}
          <div className="hidden md:flex flex-1 max-w-[480px] mx-2">
            <div className="relative flex items-center w-full">
              <Search className="w-4 h-4 text-[#7A7A7E] absolute left-3.5 pointer-events-none" />
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (activeStoreSlug) exitStoreToMall();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void loadDirectory();
                  }
                }}
                placeholder="Search products, brands, or stores..."
                className="w-full h-10 pl-10 pr-20 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs sm:text-sm text-[#141414] dark:text-white placeholder:text-[#7A7A7E] dark:placeholder:text-neutral-500 focus:outline-none focus:ring-1 focus:ring-[#141414]/20 dark:focus:ring-neutral-700"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-14 p-1 rounded-full text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadDirectory()}
                className="absolute right-1.5 px-3 py-1 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-[11px] font-semibold"
              >
                Search
              </button>
            </div>
          </div>

          {/* Right: Search (mobile), Wishlist, Vouchers, Cart trigger, Account */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen((o) => !o)}
              aria-label="Toggle search"
              className="md:hidden w-9 h-9 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center text-[#141414] dark:text-white"
            >
              {mobileSearchOpen ? <X className="w-4 h-4" /> : <Search className="w-4 h-4" />}
            </button>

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
                  ? 'bg-[#FFE4E6] text-[#BE123C] dark:bg-[#BE123C]/25 dark:text-[#FDA4AF]'
                  : 'bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white hover:bg-black/10 dark:hover:bg-neutral-800'
              }`}
            >
              <Heart className={`w-4 h-4 ${wishlistOnly ? 'fill-current' : ''}`} />
              {wishlistIds.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-[9px] font-bold flex items-center justify-center tabular-nums">
                  {wishlistIds.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setLoyaltyModalOpen(true)}
              aria-label="Vouchers and points"
              title="Vouchers & Points"
              className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs font-medium text-[#141414] dark:text-neutral-200 hover:bg-black/10 dark:hover:bg-neutral-800 transition-colors"
            >
              <Award className="w-3.5 h-3.5 text-[#7A7A7E]" />
              <span>Vouchers</span>
              {savedVouchers.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-[10px] font-semibold tabular-nums">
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
              className="relative inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold tabular-nums transition-colors hover:bg-black dark:hover:bg-neutral-200"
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
                className="hidden lg:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-[#F0F0F2] dark:bg-[#141414] hover:bg-black/10 dark:hover:bg-neutral-800 text-xs font-semibold text-[#141414] dark:text-white transition-colors"
              >
                <User className="w-3.5 h-3.5 text-[#7A7A7E]" />
                <span className="max-w-[90px] truncate">
                  {isSignedIn && shopperUsername ? `@${shopperUsername}` : 'Sign in'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Expandable Search Bar (< 768px) */}
        {mobileSearchOpen && (
          <div className="md:hidden px-4 pb-3 border-t border-black/5 dark:border-neutral-900 pt-2.5">
            <div className="relative flex items-center w-full">
              <Search className="w-4 h-4 text-[#7A7A7E] absolute left-3.5 pointer-events-none" />
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (activeStoreSlug) exitStoreToMall();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void loadDirectory();
                  }
                }}
                placeholder="Search products, brands, or stores..."
                className="w-full h-10 pl-10 pr-20 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-sm text-[#141414] dark:text-white placeholder:text-[#7A7A7E] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void loadDirectory()}
                className="absolute right-1.5 px-3 py-1 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold"
              >
                Search
              </button>
            </div>
          </div>
        )}
      </header>

      {/* ---------------- MAIN CONTAINER ---------------- */}
      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-12 py-6 sm:py-8 space-y-8">
        {activeStoreSlug ? (
          /* ---------------- STORE MINI-PAGE VIEW (/store/:slug) ---------------- */
          <section className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={exitStoreToMall}
                className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#141414] dark:text-white hover:opacity-75 transition-opacity"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Marketplace
              </button>

              {storeDetail && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleMessageSpecificStore(storeDetail)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold"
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
                    className="px-3.5 py-2 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs font-semibold text-[#141414] dark:text-white inline-flex items-center gap-1.5"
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
                  className="px-4 py-2 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold"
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
                      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7A7A7E] dark:text-neutral-400">
                        <BadgeCheck className="w-4 h-4 text-[#22C55E]" />
                        <span className="text-[#141414] dark:text-white font-semibold">
                          Verified Shop
                        </span>
                        <span>·</span>
                        <span>
                          {storeDetail.town}, {storeDetail.county}
                        </span>
                      </div>
                      <h1 className="text-xl sm:text-2xl font-bold text-[#141414] dark:text-white tracking-tight">
                        {storeDetail.shop_name}
                      </h1>
                      <p className="text-xs sm:text-sm text-[#7A7A7E] dark:text-neutral-400">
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
                        <span className="px-3 py-1 rounded-full bg-white dark:bg-[#141414] text-[#141414] dark:text-white font-medium tabular-nums">
                          {storeDetail.listing_count} items
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-medium ${
                            storeDetail.local_delivery_enabled
                              ? 'bg-white dark:bg-[#141414] text-[#141414] dark:text-white'
                              : 'bg-white/70 dark:bg-[#141414] text-[#7A7A7E] dark:text-neutral-400'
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
                          <h3 className="text-base font-bold text-[#141414] dark:text-white">
                            {ad.title}
                          </h3>
                          {adSav.hasPromo && (
                            <div className="flex flex-wrap items-center gap-2 tabular-nums">
                              <span className="text-sm font-bold text-[#141414] dark:text-white">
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
                          <p className="text-xs text-[#7A7A7E] dark:text-neutral-400">
                            {ad.description}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-bold tracking-tight text-[#141414] dark:text-white">
                      Catalog ({sortedStoreListings.length})
                    </h2>
                    <div className="flex items-center gap-2.5">
                      <select
                        value={mallSortBy}
                        onChange={(e) =>
                          setMallSortBy(
                            e.target.value as
                              | 'recommended'
                              | 'lowest_price'
                              | 'biggest_discount'
                              | 'nearest_store'
                          )
                        }
                        aria-label="Sort store catalog"
                        className="rounded-full bg-[#F0F0F2] dark:bg-[#141414] px-3.5 py-2 text-xs font-semibold text-[#141414] dark:text-white focus:outline-none cursor-pointer"
                      >
                        <option value="recommended">Recommended</option>
                        <option value="lowest_price">Lowest Price</option>
                        <option value="biggest_discount">Biggest Discount</option>
                        <option value="nearest_store">Nearest Store</option>
                      </select>
                    </div>
                  </div>

                  {sortedStoreListings.length === 0 ? (
                    <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-12 text-center text-sm text-[#7A7A7E]">
                      This shop has not published items yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-5">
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
            {/* Screen 1: Collapsible Scandinavian Welcome Experience */}
            {!welcomeDismissed && !activeStoreSlug && !query.trim() && (
              <section className="relative rounded-[24px] overflow-hidden bg-[#141414] text-white min-h-[260px] sm:min-h-[300px] grid grid-cols-1 md:grid-cols-12">
                <img
                  src={CONSUMER_GALLERY_BANNERS.sunlitPromenade}
                  alt="Curated marketplace interiors"
                  className="absolute inset-0 w-full h-full object-cover opacity-55"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-black/20 md:bg-gradient-to-r md:from-black/80 md:via-black/45 md:to-transparent" />

                <div className="relative z-10 md:col-span-7 p-6 sm:p-10 flex flex-col justify-between gap-6">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/80">
                      Maze® Marketplace
                    </span>
                    <button
                      type="button"
                      onClick={dismissWelcome}
                      className="md:hidden text-xs font-medium text-white/80 hover:text-white"
                    >
                      Skip
                    </button>
                  </div>

                  <div className="space-y-2 max-w-md">
                    <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">
                      Maze® Mall.
                    </h1>
                    <p className="text-xs sm:text-sm text-white/85 leading-relaxed">
                      Curated local shops bringing everyday essentials, furniture, tech, and pantry
                      staples together in one quiet, fast marketplace.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {onOpenLogin && !isSignedIn && (
                      <button
                        type="button"
                        onClick={onOpenLogin}
                        className="px-6 py-2.5 rounded-full bg-white/15 backdrop-blur-md border border-white/25 text-white text-xs sm:text-sm font-semibold hover:bg-white/25 transition-colors"
                      >
                        Login
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={dismissWelcome}
                      className="px-6 py-2.5 rounded-full bg-[#141414] text-white text-xs sm:text-sm font-semibold border border-white/15 hover:bg-black transition-colors"
                    >
                      Get Started
                    </button>
                    {onOpenLogin && !isSignedIn && (
                      <button
                        type="button"
                        onClick={onOpenLogin}
                        className="text-xs text-white/80 hover:text-white underline underline-offset-4 ml-1"
                      >
                        Doesn&apos;t have an account? Register
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative z-10 hidden md:flex md:col-span-5 p-6 items-start justify-end">
                  <button
                    type="button"
                    onClick={dismissWelcome}
                    className="px-3.5 py-1.5 rounded-full bg-black/30 backdrop-blur-sm text-xs font-medium text-white/90 hover:text-white"
                  >
                    Skip
                  </button>
                </div>
              </section>
            )}

            {/* Screen 2: Collection Strip (48x48 12px-radius minimalist tiles) */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#141414] dark:text-white">
                  Collection
                </h2>
                <div className="flex items-center gap-2">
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

              <div className="flex overflow-x-auto no-scrollbar gap-3 pb-1">
                {MALL_COLLECTIONS.map((col) => {
                  const isActive = activeAisleId === col.id && !wishlistOnly;
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => {
                        setWishlistOnly(false);
                        handleSelectCollection(col);
                      }}
                      className="group flex flex-col items-center gap-1.5 shrink-0"
                    >
                      <span
                        className={`w-12 h-12 rounded-[12px] flex items-center justify-center transition-colors ${
                          isActive
                            ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                            : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'
                        }`}
                      >
                        {col.icon}
                      </span>
                      <span
                        className={`text-[11px] font-medium whitespace-nowrap ${
                          isActive
                            ? 'text-[#141414] dark:text-white font-semibold'
                            : 'text-[#7A7A7E] dark:text-neutral-400'
                        }`}
                      >
                        {col.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Toolbar Row: Verified Storefronts Dropdown + Category Pill + Deals + Sort */}
            <section className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {/* VERIFIED STOREFRONTS DROPDOWN BUTTON (scales cleanly to 1,000+ shops) */}
                <div className="relative" ref={storesDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setStoresDropdownOpen((o) => !o)}
                    aria-expanded={storesDropdownOpen}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition-colors ${
                      storesDropdownOpen
                        ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                        : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-white dark:hover:bg-neutral-800'
                    }`}
                  >
                    <Store className="w-3.5 h-3.5" />
                    <span>Verified Storefronts</span>
                    <span className="px-1.5 py-0.2 rounded-full bg-black/10 dark:bg-white/15 text-[10px] font-semibold tabular-nums">
                      {stores.length}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${
                        storesDropdownOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {storesDropdownOpen && (
                    <div className="absolute left-0 mt-2 w-[min(92vw,420px)] rounded-[20px] bg-white dark:bg-[#0A0A0A] border border-black/10 dark:border-neutral-800 p-4 z-40 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[#141414] dark:text-white">
                            Verified Storefronts ({stores.length})
                          </p>
                          <p className="text-[11px] text-[#7A7A7E] dark:text-neutral-400">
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
                            className="w-full h-9 pl-8 pr-3 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs text-[#141414] dark:text-white placeholder:text-[#7A7A7E] focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setStoreSearchApplied(storeSearchInput)}
                          className="h-9 px-3.5 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold shrink-0"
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
                                    <span className="text-xs font-semibold text-[#141414] dark:text-white truncate group-hover:underline">
                                      {st.shop_name}
                                    </span>
                                    <BadgeCheck className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                                  </div>
                                  <p className="text-[11px] text-[#7A7A7E] dark:text-neutral-400 truncate tabular-nums">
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
                                className="w-8 h-8 rounded-full bg-[#F0F0F2] dark:bg-[#141414] hover:bg-[#141414] hover:text-white dark:hover:bg-white dark:hover:text-black text-[#141414] dark:text-neutral-200 flex items-center justify-center shrink-0 transition-colors"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Department Selector */}
                {categories.length > 0 && (
                  <select
                    aria-label="Filter by department"
                    value={selectedCategory}
                    onChange={(e) => {
                      setSelectedCategory(e.target.value);
                      setActiveAisleId('all');
                    }}
                    className="h-9 px-3.5 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs font-medium text-[#141414] dark:text-neutral-200 focus:outline-none cursor-pointer"
                  >
                    <option value="All">All Departments</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => setDealsOnly((d) => !d)}
                  className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold transition-colors ${
                    dealsOnly
                      ? 'bg-[#FFE4E6] text-[#BE123C] dark:bg-[#BE123C]/25 dark:text-[#FDA4AF]'
                      : 'bg-[#F0F0F2] text-[#141414] dark:bg-[#141414] dark:text-neutral-200'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>Showroom Offers</span>
                </button>
              </div>

              {/* Sort & Count */}
              <div className="flex items-center gap-3 text-xs">
                <span className="text-[#7A7A7E] dark:text-neutral-400 tabular-nums">
                  <strong className="text-[#141414] dark:text-white">{sortedListings.length}</strong>{' '}
                  items
                </span>
                <select
                  value={mallSortBy}
                  onChange={(e) =>
                    setMallSortBy(
                      e.target.value as
                        | 'recommended'
                        | 'lowest_price'
                        | 'biggest_discount'
                        | 'nearest_store'
                    )
                  }
                  aria-label="Sort marketplace items"
                  className="h-9 px-3.5 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs font-medium text-[#141414] dark:text-neutral-200 focus:outline-none cursor-pointer"
                >
                  <option value="recommended">Recommended</option>
                  <option value="lowest_price">Lowest Price</option>
                  <option value="biggest_discount">Biggest Discount</option>
                  <option value="nearest_store">Nearest Store</option>
                </select>
              </div>
            </section>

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
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#141414] dark:text-white">
                  {wishlistOnly
                    ? 'Saved Wishlist'
                    : query.trim()
                      ? `Results for "${query.trim()}"`
                      : dealsOnly
                        ? 'Showroom Offers'
                        : 'Discover Products'}
                </h2>
                {(query.trim() ||
                  dealsOnly ||
                  wishlistOnly ||
                  selectedCategory !== 'All' ||
                  selectedCounty !== 'All') && (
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
                    className="text-xs font-medium text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              {loading ? (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-5">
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
                    className="px-5 py-2 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : sortedListings.length === 0 ? (
                <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-12 text-center space-y-3">
                  <p className="text-sm font-semibold text-[#141414] dark:text-white">
                    No matching products found
                  </p>
                  <p className="text-xs text-[#7A7A7E] dark:text-neutral-400">
                    Try clearing your search or selecting a different area or collection.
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
                    className="mt-1 px-5 py-2 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="space-y-6">
                  {chunkMallRows(sortedListings, 15).map((batchItems, batchIdx, allBatches) => {
                    const rotatedAds =
                      ads.length > 0
                        ? Array.from({ length: Math.min(3, ads.length) }, (_, offset) =>
                            ads[(batchIdx * 2 + offset) % ads.length]
                          )
                        : [];
                    const promoPool =
                      flashDeals.length > 0
                        ? flashDeals
                        : sortedListings.filter(
                            (l) =>
                              effectiveListingUnitPrice(l).hasDeal ||
                              Boolean(l.promo_label && l.promo_label.trim())
                          );
                    const rotatedPromoListings =
                      promoPool.length > 0
                        ? Array.from({ length: Math.min(4, promoPool.length) }, (_, offset) =>
                            promoPool[(batchIdx * 2 + offset) % promoPool.length]
                          )
                        : [];
                    const showPromoBand =
                      (rotatedAds.length > 0 || rotatedPromoListings.length > 0) &&
                      (batchIdx < allBatches.length - 1 ||
                        (allBatches.length === 1 && sortedListings.length >= 6));

                    return (
                      <React.Fragment key={`mall-batch-${batchIdx}`}>
                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-5">
                          {batchItems.map((item) => renderProductCard(item))}
                        </div>
                        {showPromoBand && (
                          <SponsoredAdBanner
                            ads={rotatedAds}
                            promoListings={rotatedPromoListings}
                            variant="row_break"
                            themeIndex={batchIdx}
                            onMessageUser={handlePromoAdMessage}
                            onSelectPromoListing={(lst) => openProductDetail(lst, 'details')}
                            onQuickAddPromoListing={(lst) => handleAddToBag(lst, 1)}
                          />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </section>

            <SponsoredSlotStrip
              slot="featured_store_row"
              surface="maze_mall_stores"
              county={selectedCounty !== 'All' ? selectedCounty : undefined}
              town={selectedTown || undefined}
              onSelectStoreSlug={openStore}
            />
          </>
        )}
      </main>

      {/* ---------------- SCREEN 3: FULL-SCREEN PRODUCT DETAIL PAGE (PDP) ---------------- */}
      {claimTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={claimTarget.product}
          className="fixed inset-0 z-50 bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto"
        >
          {/* Sticky PDP Header */}
          <div className="sticky top-0 z-20 bg-[#F8F8F8]/95 dark:bg-black/95 backdrop-blur-md border-b border-black/5 dark:border-neutral-900">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-12 h-16 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setClaimTarget(null)}
                className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#141414] dark:text-white"
              >
                <span className="w-9 h-9 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center">
                  <ArrowLeft className="w-4 h-4" />
                </span>
                <span className="hidden sm:inline">Back to Catalog</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const slug =
                      claimTarget.store_slug ||
                      storeByUid.get(claimTarget.vendor_uid)?.store_slug ||
                      claimTarget.vendor_uid;
                    const shareUrl =
                      typeof window !== 'undefined'
                        ? `${window.location.origin}/store/${slug}`
                        : '';
                    void handleCopyText(shareUrl, 'Product link');
                  }}
                  aria-label="Share product"
                  className="w-9 h-9 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center text-[#141414] dark:text-white"
                >
                  <Share2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleWishlist(claimTarget.id)}
                  aria-label="Toggle wishlist"
                  className={`w-9 h-9 rounded-full flex items-center justify-center ${
                    wishlistIds.includes(claimTarget.id)
                      ? 'bg-[#FFE4E6] text-[#BE123C] dark:bg-[#BE123C]/25 dark:text-[#FDA4AF]'
                      : 'bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white'
                  }`}
                >
                  <Heart
                    className={`w-4 h-4 ${wishlistIds.includes(claimTarget.id) ? 'fill-current' : ''}`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* PDP Split Body: 55% Gallery Left / 45% Details Right on Desktop */}
          <div className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-12 py-6 pb-28 md:pb-12">
            {(() => {
              const pricing = effectiveListingUnitPrice(claimTarget);
              const stockMeta = getStockStatusMeta(claimTarget);
              const storeMeta = storeByUid.get(claimTarget.vendor_uid);
              const storeSlug =
                claimTarget.store_slug || storeMeta?.store_slug || claimTarget.vendor_uid;
              const resolvedThumb = resolveProductThumbnailUrl({
                product: claimTarget.product,
                imageUrl: claimTarget.image_url || undefined,
              });
              const variantOptions = [
                claimTarget.unit || 'Standard',
                ...(claimTarget.specs
                  ? claimTarget.specs
                      .split(/[,|/]/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .slice(0, 3)
                  : []),
              ];

              return (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6 lg:gap-12 items-start">
                  {/* Left 55% (7 cols): Sticky Studio Gallery */}
                  <div className="md:col-span-7 md:sticky md:top-24 space-y-3">
                    <div className="rounded-[24px] bg-[#F0F0F2] dark:bg-[#0A0A0A] aspect-[4/3] sm:aspect-square max-h-[520px] w-full flex items-center justify-center p-8 sm:p-12 overflow-hidden">
                      <ProductStudioImage
                        title={claimTarget.product}
                        department={claimTarget.business_type || claimTarget.category}
                        imageUrl={resolvedThumb || undefined}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  </div>

                  {/* Right 45% (5 cols): Scrollable Details, Storefront Card, Variants, CTAs */}
                  <div className="md:col-span-5 space-y-5">
                    {/* Title & Price */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {pricing.hasDeal && (
                          <span className="px-3 py-1 rounded-full bg-[#FFE4E6] text-[#BE123C] dark:bg-[#BE123C]/20 dark:text-[#FDA4AF] text-[11px] font-semibold tabular-nums">
                            {claimTarget.promo_label?.trim() || 'Showroom Edit'} • Save{' '}
                            {formatKesAmount(pricing.savedAmount)}
                          </span>
                        )}
                        <span className="px-3 py-1 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-[11px] font-medium text-[#7A7A7E] dark:text-neutral-300">
                          {claimTarget.category || 'Marketplace'}
                        </span>
                      </div>

                      <div className="flex items-start justify-between gap-4">
                        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#141414] dark:text-white leading-tight">
                          {claimTarget.product}
                        </h1>
                        <div className="text-right shrink-0 tabular-nums">
                          <p className="text-xl sm:text-2xl font-bold text-[#141414] dark:text-white">
                            {formatKesAmount(pricing.effective)}
                          </p>
                          {pricing.hasDeal && pricing.regular > pricing.effective && (
                            <p className="text-xs text-[#7A7A7E] line-through">
                              {formatKesAmount(pricing.regular)}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Storefront Card with Visit Store + Small Message Button */}
                    <div className="rounded-[20px] bg-[#F0F0F2] dark:bg-[#0A0A0A] p-4 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <StoreAvatar
                          name={claimTarget.shop_name}
                          icon={claimTarget.vendor_icon || storeMeta?.icon}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <p className="text-sm font-semibold text-[#141414] dark:text-white truncate">
                              {claimTarget.shop_name}
                            </p>
                            <BadgeCheck className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                          </div>
                          <p className="text-[11px] text-[#7A7A7E] dark:text-neutral-400 truncate">
                            {claimTarget.town}, {claimTarget.county} ·{' '}
                            {storeMeta?.local_delivery_enabled
                              ? `Local Delivery (${formatKesAmount(storeMeta.local_delivery_fee_kes)})`
                              : 'Click & Collect'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (onMessageStore && isSignedIn) {
                              const target = claimTarget;
                              setClaimTarget(null);
                              onMessageStore(target);
                            } else {
                              setClaimTab('message');
                            }
                          }}
                          aria-label={`Message ${claimTarget.shop_name}`}
                          title={`Message ${claimTarget.shop_name}`}
                          className="w-9 h-9 rounded-full bg-white dark:bg-[#141414] text-[#141414] dark:text-white flex items-center justify-center hover:bg-black/5 dark:hover:bg-neutral-800"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openStore(storeSlug)}
                          className="px-3.5 py-2 rounded-full bg-white dark:bg-[#141414] text-xs font-semibold text-[#141414] dark:text-white hover:bg-black/5 dark:hover:bg-neutral-800"
                        >
                          Visit Store &rsaquo;
                        </button>
                      </div>
                    </div>

                    {/* Variant / Unit Swatches (48x48 12px radius feel) */}
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-[#7A7A7E] dark:text-neutral-400">
                        Option:{' '}
                        <span className="font-semibold text-[#141414] dark:text-white">
                          ({variantOptions[pdpVariantIdx] || claimTarget.unit})
                        </span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {variantOptions.map((opt, idx) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setPdpVariantIdx(idx)}
                            className={`min-w-[48px] h-12 px-3 rounded-[12px] text-xs font-semibold transition-colors ${
                              pdpVariantIdx === idx
                                ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                                : 'bg-[#F0F0F2] text-[#141414] dark:bg-[#141414] dark:text-neutral-200'
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Live Stock Indicator (#22C55E green dot) */}
                    <div className="flex items-center gap-2 text-xs font-medium text-[#141414] dark:text-neutral-200">
                      <span className={`w-2 h-2 rounded-full ${stockMeta.dotColor}`} />
                      <span>{stockMeta.label}</span>
                    </div>

                    {/* Collapsible Product Description */}
                    <div className="space-y-1.5 border-t border-black/5 dark:border-neutral-900 pt-4">
                      <p
                        className={`text-xs sm:text-sm text-[#7A7A7E] dark:text-neutral-400 leading-relaxed ${
                          pdpDescExpanded ? '' : 'line-clamp-3'
                        }`}
                      >
                        Sold directly by {claimTarget.shop_name} in {claimTarget.exact_location || claimTarget.town}.{' '}
                        {claimTarget.specs ? `${claimTarget.specs}. ` : ''}
                        {storeMeta?.local_delivery_enabled
                          ? `Eligible for Click & Collect or Local Delivery (${formatKesAmount(
                              storeMeta.local_delivery_fee_kes
                            )}).`
                          : 'Available for Click & Collect counter pickup.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setPdpDescExpanded((v) => !v)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#141414] dark:text-white"
                      >
                        <span>{pdpDescExpanded ? 'Show less' : 'Show more'}</span>
                        {pdpDescExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {/* Desktop Qty Stepper + Add to Cart CTA */}
                    <div className="hidden md:flex items-center gap-3 pt-2">
                      <div className="inline-flex items-center h-12 rounded-full bg-[#F0F0F2] dark:bg-[#141414] px-2">
                        <button
                          type="button"
                          onClick={() => setPdpQty((q) => Math.max(1, q - 1))}
                          aria-label="Decrease quantity"
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[#141414] dark:text-white"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-8 text-center text-sm font-semibold tabular-nums">
                          {pdpQty}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPdpQty((q) => q + 1)}
                          aria-label="Increase quantity"
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[#141414] dark:text-white"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          handleAddToBag(claimTarget, pdpQty);
                          setClaimTarget(null);
                          setBagOpen(true);
                        }}
                        className="flex-1 h-12 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-sm font-semibold hover:bg-black dark:hover:bg-neutral-200 transition-colors"
                      >
                        Add to cart · {formatKesAmount(pricing.effective * pdpQty)}
                      </button>
                    </div>

                    {/* Secondary Actions: Claim Counter Voucher / Direct Message Store */}
                    <div className="pt-2 space-y-3 border-t border-black/5 dark:border-neutral-900">
                      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-full bg-[#F0F0F2] dark:bg-[#141414]">
                        <button
                          type="button"
                          onClick={() => setClaimTab('details')}
                          className={`py-2 rounded-full text-xs font-semibold transition-colors ${
                            claimTab === 'details'
                              ? 'bg-white dark:bg-black text-[#141414] dark:text-white'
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
                              ? 'bg-white dark:bg-black text-[#141414] dark:text-white'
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
                              ? 'bg-white dark:bg-black text-[#141414] dark:text-white'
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
                                <span className="font-mono text-base font-bold text-[#141414] dark:text-white">
                                  {issuedClaim.code}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyText(issuedClaim.code, 'Voucher code')}
                                  className="text-xs font-semibold text-[#141414] dark:text-white inline-flex items-center gap-1"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                  {copiedCode === issuedClaim.code ? 'Copied' : 'Copy'}
                                </button>
                              </div>
                              <p className="text-[11px] text-[#7A7A7E] dark:text-neutral-400">
                                Present this voucher code at {claimTarget.shop_name} counter (+50
                                Loyalty Points).
                              </p>
                            </div>
                          ) : (
                            <form onSubmit={handleClaimVoucher} className="space-y-3">
                              <p className="text-xs text-[#7A7A7E] dark:text-neutral-400">
                                Lock in this price for in-store pickup (+50 Loyalty Points).
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={claimName}
                                  onChange={(e) => setClaimName(e.target.value)}
                                  placeholder="Your name (optional)"
                                  className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-xs text-[#141414] dark:text-white focus:outline-none"
                                />
                                <input
                                  type="tel"
                                  value={claimPhone}
                                  onChange={(e) => setClaimPhone(e.target.value)}
                                  placeholder="07XXXXXXXX"
                                  className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-xs font-mono text-[#141414] dark:text-white focus:outline-none"
                                />
                              </div>
                              {claimError && (
                                <p className="text-xs text-[#BE123C]">{claimError}</p>
                              )}
                              <button
                                type="submit"
                                disabled={claimBusy}
                                className="w-full py-2.5 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold disabled:opacity-50"
                              >
                                {claimBusy ? 'Issuing Voucher...' : 'Claim Store Voucher'}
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
                            className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-xs text-[#141414] dark:text-white focus:outline-none"
                          />
                          <div className="flex flex-col sm:flex-row gap-2">
                            {onMessageStore && (
                              <button
                                type="button"
                                onClick={() => {
                                  const target = claimTarget;
                                  setClaimTarget(null);
                                  onMessageStore(target);
                                }}
                                className="flex-1 py-2.5 px-4 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                {isSignedIn ? 'Open Chat with Shop' : 'Sign In & Message Shop'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyText(
                                  `${guestInquiryText}${
                                    claimTarget.contact_info
                                      ? ` (Tel: ${claimTarget.contact_info})`
                                      : ''
                                  }`,
                                  'Inquiry message'
                                )
                              }
                              className="py-2.5 px-4 rounded-full bg-white dark:bg-[#141414] text-xs font-semibold text-[#141414] dark:text-white inline-flex items-center justify-center gap-1.5"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              Copy Inquiry
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Mobile Sticky Bottom Bar on PDP */}
          {(() => {
            const pricing = effectiveListingUnitPrice(claimTarget);
            return (
              <div className="md:hidden fixed bottom-0 inset-x-0 bg-[#F8F8F8]/95 dark:bg-black/95 backdrop-blur-md border-t border-black/5 dark:border-neutral-900 px-4 py-3 flex items-center gap-3 z-30">
                <div className="inline-flex items-center h-11 rounded-full bg-[#F0F0F2] dark:bg-[#141414] px-1.5">
                  <button
                    type="button"
                    onClick={() => setPdpQty((q) => Math.max(1, q - 1))}
                    aria-label="Decrease quantity"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#141414] dark:text-white"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-7 text-center text-xs font-semibold tabular-nums">
                    {pdpQty}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPdpQty((q) => q + 1)}
                    aria-label="Increase quantity"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#141414] dark:text-white"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    handleAddToBag(claimTarget, pdpQty);
                    setClaimTarget(null);
                    setBagOpen(true);
                  }}
                  className="flex-1 h-11 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-xs font-semibold tabular-nums"
                >
                  Add to cart · {formatKesAmount(pricing.effective * pdpQty)}
                </button>
              </div>
            );
          })()}
        </div>
      )}

      {/* ---------------- SLIDE-OVER CART & CHECKOUT DRAWER ---------------- */}
      {bagOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]">
          <div className="w-full max-w-lg bg-[#F8F8F8] dark:bg-black h-full flex flex-col border-l border-black/10 dark:border-neutral-900">
            <div className="px-6 py-4 bg-white dark:bg-[#0A0A0A] border-b border-black/5 dark:border-neutral-900 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-[#141414] dark:text-white">
                  Cart (<span className="tabular-nums">{totalBagCount}</span>)
                </h2>
                <p className="text-xs text-[#7A7A7E] dark:text-neutral-400">
                  Orders settle directly with each merchant
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBagOpen(false)}
                className="w-9 h-9 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center text-[#141414] dark:text-white"
                aria-label="Close cart"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {placedOrders ? (
                <div className="space-y-4">
                  <div className="rounded-[20px] bg-white dark:bg-[#0A0A0A] border border-[#22C55E]/30 p-5 space-y-1">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#141414] dark:text-white">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#22C55E]" />
                      Order(s) Placed
                    </div>
                    <p className="text-xs text-[#7A7A7E] dark:text-neutral-400">
                      Present your order code at the shop counter or await local dispatch.
                    </p>
                  </div>

                  {placedOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="rounded-[20px] bg-white dark:bg-[#0A0A0A] p-5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-xs text-[#7A7A7E] dark:text-neutral-400">
                            {ord.shop_name} ·{' '}
                            {ord.fulfillment_mode === 'LOCAL_DELIVERY'
                              ? 'Local Delivery'
                              : 'Click & Collect'}
                          </p>
                          <p className="text-lg font-mono font-bold text-[#141414] dark:text-white mt-0.5">
                            {ord.order_code}
                          </p>
                          <p className="text-xs text-[#7A7A7E] dark:text-neutral-400 mt-1">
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
                        <span className="text-[#7A7A7E] dark:text-neutral-400">
                          {ord.items.length} item(s) · {formatKesAmount(ord.total_kes)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(ord.order_code, 'Order code')}
                          className="inline-flex items-center gap-1 font-semibold text-[#141414] dark:text-white hover:underline"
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
                    className="w-full py-3 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-sm font-semibold"
                  >
                    Continue Shopping
                  </button>
                </div>
              ) : bagGroups.length === 0 ? (
                <div className="py-20 text-center space-y-2">
                  <ShoppingBag className="w-8 h-8 text-[#7A7A7E] mx-auto" />
                  <p className="text-sm font-semibold text-[#141414] dark:text-white">
                    Your cart is empty
                  </p>
                  <p className="text-xs text-[#7A7A7E] dark:text-neutral-400">
                    Tap the bag icon on any product to add it to your cart.
                  </p>
                </div>
              ) : (
                <>
                  {bagGroups.map((group) => (
                    <div
                      key={group.business_id}
                      className="rounded-[20px] bg-white dark:bg-[#0A0A0A] overflow-hidden"
                    >
                      <div className="px-4 py-3 bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#141414] dark:text-white">
                          {group.shop_name}
                        </span>
                        <span className="font-semibold text-[#141414] dark:text-white tabular-nums">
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
                                <p className="text-sm font-semibold text-[#141414] dark:text-white truncate">
                                  {item.product_name}
                                </p>
                                <p className="text-xs text-[#7A7A7E] dark:text-neutral-400 tabular-nums mt-0.5">
                                  {formatKesAmount(eff)} / {item.unit}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(item.business_id, item.sku_id, -1)}
                                  className="w-7 h-7 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center text-[#141414] dark:text-white"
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
                                  className="w-7 h-7 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center text-[#141414] dark:text-white"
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
                      <div className="px-4 py-2 bg-[#F8F8F8] dark:bg-black/40 text-[11px] text-[#7A7A7E] dark:text-neutral-400 flex items-center justify-between tabular-nums">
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
                      <label className="block text-xs font-semibold text-[#141414] dark:text-white">
                        Fulfillment Option
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setFulfillmentMode('CLICK_COLLECT')}
                          className={`p-3 rounded-[14px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                            fulfillmentMode === 'CLICK_COLLECT'
                              ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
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
                                ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                                : 'bg-[#F0F0F2] text-[#141414] dark:bg-[#141414] dark:text-neutral-200'
                          }`}
                        >
                          <Truck className="w-3.5 h-3.5" />
                          Local Delivery
                        </button>
                      </div>
                      {!canOfferLocalDelivery && pickupOnlyStoresInBag.length > 0 && (
                        <p className="text-[11px] text-[#7A7A7E] dark:text-neutral-400">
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
                        <label className="block text-xs font-medium text-[#7A7A7E] dark:text-neutral-400 mb-1">
                          Your Name
                        </label>
                        <input
                          type="text"
                          value={shopperName}
                          onChange={(e) => setShopperName(e.target.value)}
                          placeholder="e.g. Wanjiku Kamau"
                          className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-sm text-[#141414] dark:text-white focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#7A7A7E] dark:text-neutral-400 mb-1">
                          M-Pesa Phone *
                        </label>
                        <input
                          type="tel"
                          required
                          value={shopperPhone}
                          onChange={(e) => setShopperPhone(e.target.value)}
                          placeholder="0712345678"
                          className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-sm font-mono text-[#141414] dark:text-white focus:outline-none"
                        />
                      </div>
                    </div>

                    {fulfillmentMode === 'LOCAL_DELIVERY' && canOfferLocalDelivery && (
                      <div>
                        <label className="block text-xs font-medium text-[#7A7A7E] dark:text-neutral-400 mb-1">
                          Delivery Estate / Drop-off Point *
                        </label>
                        <input
                          type="text"
                          required
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          placeholder="e.g. Kilimani, Denis Pritt Rd, Apt 4B"
                          className="w-full px-3.5 py-2.5 rounded-[12px] bg-white dark:bg-[#141414] text-sm text-[#141414] dark:text-white focus:outline-none"
                        />
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-[#141414] dark:text-white">
                        Payment Option
                      </label>
                      <div className="space-y-2">
                        {bagTotals.anyStkSupported && (
                          <button
                            type="button"
                            onClick={() => setPaymentMethod('VENDOR_MPESA_STK')}
                            className={`w-full text-left p-3.5 rounded-[14px] text-xs transition-colors ${
                              paymentMethod === 'VENDOR_MPESA_STK'
                                ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                                : 'bg-white dark:bg-[#141414] text-[#141414] dark:text-white'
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
                              ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                              : 'bg-white dark:bg-[#141414] text-[#141414] dark:text-white'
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
              <div className="p-5 border-t border-black/5 dark:border-neutral-900 bg-white dark:bg-[#0A0A0A] space-y-3">
                <div className="space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between text-[#7A7A7E] dark:text-neutral-400">
                    <span>
                      Subtotal ({bagGroups.length} shop{bagGroups.length > 1 ? 's' : ''})
                    </span>
                    <span>{formatKesAmount(bagTotals.itemsTotal)}</span>
                  </div>
                  {fulfillmentMode === 'LOCAL_DELIVERY' && canOfferLocalDelivery && (
                    <div className="flex justify-between text-[#7A7A7E] dark:text-neutral-400">
                      <span>Delivery Fees</span>
                      <span>{formatKesAmount(bagTotals.deliveryTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold text-[#141414] dark:text-white pt-1.5 border-t border-black/5 dark:border-neutral-900">
                    <span>Total</span>
                    <span>{formatKesAmount(bagTotals.grandTotal)}</span>
                  </div>
                </div>
                <button
                  type="submit"
                  form="mall-checkout-form"
                  disabled={checkoutBusy}
                  className="w-full py-3 rounded-full bg-[#141414] dark:bg-white text-white dark:text-black text-sm font-semibold disabled:opacity-50"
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
          <div className="px-6 py-4 bg-white dark:bg-[#0A0A0A] border-b border-black/5 dark:border-neutral-900 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center text-[#141414] dark:text-white">
                <Award className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#141414] dark:text-white">
                  Loyalty Points &amp; Claimed Vouchers
                </h3>
                <p className="text-xs text-[#7A7A7E] dark:text-neutral-400 tabular-nums">
                  {loyaltyPointsTotal} pts · {savedVouchers.length} claimed voucher(s)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLoyaltyModalOpen(false)}
              className="w-9 h-9 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center text-[#141414] dark:text-white"
              aria-label="Close vouchers"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            <div className="max-w-2xl mx-auto space-y-3">
              {savedVouchers.length === 0 ? (
                <div className="rounded-[20px] bg-white dark:bg-[#0A0A0A] p-12 text-center space-y-2">
                  <QrCode className="w-8 h-8 text-[#7A7A7E] mx-auto" />
                  <p className="text-sm font-semibold text-[#141414] dark:text-white">
                    No claimed vouchers yet
                  </p>
                  <p className="text-xs text-[#7A7A7E] dark:text-neutral-400">
                    Open any product and tap Claim Store Voucher (+50 pts) or place an order (+10
                    pts per item).
                  </p>
                </div>
              ) : (
                savedVouchers.map((v) => (
                  <div
                    key={v.code}
                    className="rounded-[20px] bg-white dark:bg-[#0A0A0A] p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-bold text-[#141414] dark:text-white">
                        {v.code}
                      </p>
                      <p className="text-xs font-semibold text-[#141414] dark:text-neutral-200 truncate">
                        {v.product}
                      </p>
                      <p className="text-[11px] text-[#7A7A7E] dark:text-neutral-400 tabular-nums truncate">
                        {v.shopName} · {formatKesAmount(v.estTotalKes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(v.code, 'Voucher code')}
                      className="px-4 py-2 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs font-semibold text-[#141414] dark:text-white shrink-0"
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
