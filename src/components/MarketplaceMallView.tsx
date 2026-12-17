import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  HeartPulse,
  MapPin,
  Menu,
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
import { MALL_CAMPAIGN_BANNERS, resolveAdBannerImage } from '../lib/visualAssets.ts';
import { KENYA_COUNTIES, townsForCounty } from '../shared/kenyaLocations.ts';
import { computePromoSavings, type PromoSavingsBreakdown } from '../shared/syncCore.ts';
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
import { ProductStudioImage, resolveProductThumbnailUrl, resolveRenderableMediaUrl } from './ProductThumbnail.tsx';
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

interface MallAisleCategory {
  id: string;
  label: string;
  sublabel: string;
  searchHint?: string;
  categoryFilter?: string;
  dealsOnly?: boolean;
  tileBg: string;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  icon: React.ReactNode;
}

const MALL_AISLE_CATEGORIES: MallAisleCategory[] = [
  {
    id: 'groceries',
    label: 'Groceries',
    sublabel: 'Fresh & pantry',
    categoryFilter: 'Pantry & Kitchen',
    tileBg: 'bg-[#FAF5EE] hover:bg-[#F3E9DB]',
    accentBg: 'bg-[#0F5132]',
    accentText: 'text-white',
    accentBorder: 'border-[#E6D5C1] hover:border-[#0F5132]',
    icon: <ShoppingBasket className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'pharmacy',
    label: 'Pharmacy',
    sublabel: 'Chemist & care',
    searchHint: 'Pharmacy',
    tileBg: 'bg-[#ECFDF5] hover:bg-[#DCFCE7]',
    accentBg: 'bg-[#15803D]',
    accentText: 'text-white',
    accentBorder: 'border-[#BBF7D0] hover:border-[#15803D]',
    icon: <HeartPulse className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'electronics',
    label: 'Electronics',
    sublabel: 'Phones & tech',
    searchHint: 'Electronics',
    tileBg: 'bg-[#EFF6FF] hover:bg-[#DBEAFE]',
    accentBg: 'bg-[#0284C7]',
    accentText: 'text-white',
    accentBorder: 'border-[#BFDBFE] hover:border-[#0284C7]',
    icon: <Smartphone className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'fashion',
    label: 'Fashion',
    sublabel: 'Apparel & shoes',
    searchHint: 'Fashion',
    tileBg: 'bg-[#FFF3E6] hover:bg-[#FFEDD5]',
    accentBg: 'bg-[#E85D04]',
    accentText: 'text-white',
    accentBorder: 'border-[#FED7AA] hover:border-[#E85D04]',
    icon: <Shirt className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'hardware',
    label: 'Hardware',
    sublabel: 'Tools & paint',
    searchHint: 'Hardware',
    tileBg: 'bg-[#FEF3C7]/80 hover:bg-[#FDE68A]/70',
    accentBg: 'bg-[#B45309]',
    accentText: 'text-white',
    accentBorder: 'border-[#FCD34D] hover:border-[#B45309]',
    icon: <Wrench className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'food_cafe',
    label: 'Food & Cafe',
    sublabel: 'Meals & bakery',
    searchHint: 'Food',
    tileBg: 'bg-[#FFF1F2] hover:bg-[#FFE4E6]',
    accentBg: 'bg-[#DC2626]',
    accentText: 'text-white',
    accentBorder: 'border-[#FECDD3] hover:border-[#DC2626]',
    icon: <UtensilsCrossed className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'solar_energy',
    label: 'Solar & Energy',
    sublabel: 'LPG & inverters',
    searchHint: 'Solar',
    tileBg: 'bg-[#F0FDFA] hover:bg-[#CCFBF1]',
    accentBg: 'bg-[#0D9488]',
    accentText: 'text-white',
    accentBorder: 'border-[#99F6E4] hover:border-[#0D9488]',
    icon: <Zap className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'salon_pro',
    label: 'Salon & Pro',
    sublabel: 'Beauty & spa',
    searchHint: 'Salon',
    tileBg: 'bg-[#FDF2F8] hover:bg-[#FCE7F3]',
    accentBg: 'bg-[#BE185D]',
    accentText: 'text-white',
    accentBorder: 'border-[#FBCFE8] hover:border-[#BE185D]',
    icon: <Scissors className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'events_tickets',
    label: 'Events & Tickets',
    sublabel: 'Live passes',
    searchHint: 'Ticket',
    tileBg: 'bg-[#FAF5EE] hover:bg-[#F3E8D8]',
    accentBg: 'bg-[#C2410C]',
    accentText: 'text-white',
    accentBorder: 'border-[#FDBA74] hover:border-[#C2410C]',
    icon: <Ticket className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'all_promos',
    label: 'All Promos',
    sublabel: 'Price discounts',
    dealsOnly: true,
    tileBg: 'bg-[#FEF2F2] hover:bg-[#FEE2E2]',
    accentBg: 'bg-[#DC2626]',
    accentText: 'text-white',
    accentBorder: 'border-[#FCA5A5] hover:border-[#DC2626]',
    icon: <Tag className="w-5 h-5" strokeWidth={2} />,
  },
];

function chunkMallRows<T>(items: T[], size = 6): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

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
  return `Ksh ${Math.round(Number(val || 0)).toLocaleString('en-US')}`;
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

const PromoPriceDisplay: React.FC<{
  hasDeal: boolean;
  effective: number;
  regular: number;
}> = ({ hasDeal, effective, regular }) => {
  return (
    <div className="flex items-baseline gap-1.5 flex-wrap tabular-nums">
      <span className="text-sm sm:text-base font-bold text-gray-900">
        {formatKesAmount(effective)}
      </span>
      {hasDeal && regular > effective && (
        <span className="text-[11px] text-gray-400 line-through">
          {formatKesAmount(regular)}
        </span>
      )}
    </div>
  );
};

function getStockPillBadge(listing: VendorListing): {
  label: string;
  className: string;
} {
  if (listing.listing_type === 'affiliate') {
    return {
      label: 'External Affiliate',
      className: 'bg-[#F1F5F9] text-[#334155]',
    };
  }
  if (listing.listing_type === 'partner' || listing.platform_controlled_stock === false) {
    return {
      label: 'Partner Availability',
      className: 'bg-[#FEF3C7] text-[#92400E]',
    };
  }
  if (Number(listing.units_remaining ?? 0) <= 0) {
    return {
      label: 'Out of Stock',
      className: 'bg-[#FEE2E2] text-[#B91C1C]',
    };
  }
  if (listing.units_remaining > 0 && listing.units_remaining <= 5) {
    return {
      label: 'Few Left',
      className: 'bg-[#FEE2E2] text-[#B91C1C]',
    };
  }
  return {
    label: 'In Stock',
    className: 'bg-[#DCFCE7] text-[#15803D]',
  };
}

const ProductCardMedia: React.FC<{
  imageUrl?: string | null;
  title: string;
  category?: string;
  hasDeal: boolean;
  promoLabel?: string;
  discountPct: number;
  stockBadge: { label: string; className: string };
  justAdded?: boolean;
  onQuickAdd: () => void;
}> = ({
  imageUrl,
  title,
  category,
  hasDeal,
  promoLabel,
  discountPct,
  stockBadge,
  justAdded = false,
  onQuickAdd,
}) => {
  const resolved = resolveProductThumbnailUrl({ product: title, imageUrl: imageUrl || undefined });

  let badgeLabel = stockBadge.label;
  let badgeClass = stockBadge.className;
  if (discountPct > 0) {
    badgeLabel = `${discountPct}% Off`;
    badgeClass = 'bg-[#FFEDD5] text-[#C2410C]';
  } else if (hasDeal || (promoLabel && promoLabel.trim())) {
    badgeLabel = promoLabel?.trim() || 'Deal';
    badgeClass = 'bg-[#FFEDD5] text-[#C2410C]';
  }

  return (
    <div className="maze-mall-card-media relative h-28 sm:h-32 w-full bg-[#F0F0F2] p-2 border-b border-[#E5E5E7] flex items-center justify-center overflow-hidden">
      <span
        className={`absolute top-1.5 left-1.5 z-10 text-[10px] px-2 py-0.5 font-semibold rounded-full truncate max-w-[75%] ${badgeClass}`}
      >
        {badgeLabel}
      </span>

      <ProductStudioImage
        title={title}
        department={category}
        imageUrl={resolved || undefined}
        className="w-full h-full p-0 bg-transparent"
      />

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onQuickAdd();
        }}
        aria-label={`Quick add ${title} to cart`}
        title="Quick add to cart"
        className={`absolute bottom-1.5 right-1.5 z-10 w-7 h-7 sm:w-8 sm:h-8 rounded-full text-white flex items-center justify-center shadow-sm hover:scale-105 transition-transform ${
          justAdded ? 'bg-[#15803D]' : 'bg-[#E03A26]'
        }`}
      >
        {justAdded ? (
          <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
        ) : (
          <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
        )}
      </button>
    </div>
  );
};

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

  // Search, Filter & Sort states
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [activeAisleId, setActiveAisleId] = useState<string | null>(null);
  const [selectedCounty, setSelectedCounty] = useState('All');
  const [selectedTown, setSelectedTown] = useState('');
  const [dealsOnly, setDealsOnly] = useState(false);
  const [promoBrowseExpanded, setPromoBrowseExpanded] = useState(false);
  const [mallSortBy, setMallSortBy] = useState<
    'recommended' | 'lowest_price' | 'biggest_discount' | 'nearest_store'
  >('recommended');
  const [mallMobileMenuOpen, setMallMobileMenuOpen] = useState(false);
  const [mallMoreOpen, setMallMoreOpen] = useState(false);
  const [verifiedStoresOpen, setVerifiedStoresOpen] = useState(false);
  const [verifiedStoreSearch, setVerifiedStoreSearch] = useState('');
  const [verifiedStoreResults, setVerifiedStoreResults] = useState<MarketplaceStoreDirectoryEntry[]>([]);
  const [justAddedListingId, setJustAddedListingId] = useState<string | null>(null);

  const isSearchOrFilterActive = Boolean(
    query.trim() ||
      activeAisleId ||
      selectedCategory !== 'All' ||
      dealsOnly ||
      selectedCounty !== 'All' ||
      selectedTown.trim()
  );

  useEffect(() => {
    if (!isSearchOrFilterActive) {
      setPromoBrowseExpanded(false);
    }
  }, [isSearchOrFilterActive]);

  // Campaign Carousel state
  const [campaignSlideIdx, setCampaignSlideIdx] = useState(0);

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

  // Loyalty & Vouchers Drawer + Claim/Message Store Modal
  const [savedVouchers, setSavedVouchers] = useState<SavedLoyaltyVoucher[]>(() =>
    loadSavedVouchers()
  );
  const [loyaltyPointsTotal, setLoyaltyPointsTotal] = useState<number>(() =>
    loadSavedLoyaltyPoints(loadSavedVouchers().length)
  );
  const [loyaltyModalOpen, setLoyaltyModalOpen] = useState(false);
  const [claimTarget, setClaimTarget] = useState<VendorListing | null>(null);
  const [claimTab, setClaimTab] = useState<'voucher' | 'message'>('voucher');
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
      localStorage.setItem(SAVED_VOUCHERS_STORAGE_KEY, JSON.stringify(savedVouchers));
    } catch {
      // ignore quota issues
    }
  }, [savedVouchers]);

  useEffect(() => {
    try {
      localStorage.setItem(LOYALTY_POINTS_STORAGE_KEY, String(Math.max(0, loyaltyPointsTotal)));
    } catch {
      // ignore quota issues
    }
  }, [loyaltyPointsTotal]);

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

  useEffect(() => {
    if (!verifiedStoresOpen) return;
    const term = verifiedStoreSearch.trim();
    if (!term) {
      setVerifiedStoreResults(stores);
      return;
    }
    const timer = window.setTimeout(() => {
      void api.fetchMarketplaceStorefront({
        q: term,
        county: selectedCounty !== 'All' ? selectedCounty : undefined,
        town: selectedTown.trim() || undefined,
      }).then((res) => setVerifiedStoreResults(res.stores || []))
        .catch(() => setVerifiedStoreResults([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [verifiedStoresOpen, verifiedStoreSearch, selectedCounty, selectedTown, stores]);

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
      }, 150);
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

  const messageVerifiedStore = async (store: MarketplaceStoreDirectoryEntry) => {
    let listing =
      listings.find((item) => item.store_slug === store.store_slug || item.vendor_uid === store.business_id) ||
      flashDeals.find((item) => item.store_slug === store.store_slug || item.vendor_uid === store.business_id);
    if (!listing) {
      try {
        const detail = await api.fetchMarketplaceStore(store.store_slug);
        listing = detail.listings?.[0];
      } catch {
        listing = undefined;
      }
    }
    if (!listing) {
      onNotify?.('This shop has not published a product you can message about yet.', 'err');
      return;
    }
    onMessageStore?.(listing);
  };

  const handleAddToBag = (listing: VendorListing) => {
    const skuId = extractSkuIdFromListing(listing);
    const storeMeta = storeByUid.get(listing.vendor_uid);
    const slug = listing.store_slug || storeMeta?.store_slug || listing.vendor_uid;
    const pricing = effectiveListingUnitPrice(listing);

    setCart((prev) => {
      const idx = prev.findIndex(
        (c) => c.business_id === listing.vendor_uid && c.sku_id === skuId
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          qty: Number((next[idx].qty + 1).toFixed(2)),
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
          qty: 1,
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
    onNotify?.(`Added ${listing.product} to Bag`, 'ok');
    setJustAddedListingId(listing.id);
    window.setTimeout(() => {
      setJustAddedListingId((cur) => (cur === listing.id ? null : cur));
    }, 1600);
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

  const canUseLocalDelivery = bagGroups.length > 0 && bagGroups.every((group) => group.local_delivery_enabled);

  useEffect(() => {
    if (!canUseLocalDelivery && fulfillmentMode === 'LOCAL_DELIVERY') {
      setFulfillmentMode('CLICK_COLLECT');
    }
  }, [canUseLocalDelivery, fulfillmentMode]);

  const totalBagCount = useMemo(
    () => cart.reduce((sum, item) => sum + (item.qty >= 1 ? Math.round(item.qty) : 1), 0),
    [cart]
  );

  const bagTotals = useMemo(() => {
    const itemsTotal = bagGroups.reduce((sum, g) => sum + g.itemsSubtotalKes, 0);
    const deliveryTotal =
      fulfillmentMode === 'LOCAL_DELIVERY' && canUseLocalDelivery
        ? bagGroups.reduce((sum, g) => sum + g.local_delivery_fee_kes, 0)
        : 0;
    const anyStkSupported = bagGroups.some((g) => g.has_daraja_stk);
    return {
      itemsTotal,
      deliveryTotal,
      grandTotal: Math.round((itemsTotal + deliveryTotal) * 100) / 100,
      anyStkSupported,
    };
  }, [bagGroups, canUseLocalDelivery, fulfillmentMode]);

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
      setCheckoutError('Enter a valid Kenya mobile number for order tracking / M-Pesa STK.');
      return;
    }
    if (fulfillmentMode === 'LOCAL_DELIVERY' && !canUseLocalDelivery) {
      setFulfillmentMode('CLICK_COLLECT');
      setCheckoutError('Local delivery is not available from every shop in your bag. Choose Click & Collect.');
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
        fulfillment_mode: fulfillmentMode,
        payment_method: paymentMethod,
        delivery_address: fulfillmentMode === 'LOCAL_DELIVERY' ? deliveryAddress.trim() : undefined,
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

  const openClaimModal = (listing: VendorListing, initialTab: 'voucher' | 'message' = 'voucher') => {
    setClaimTarget(listing);
    setClaimTab(initialTab);
    setClaimError('');
    setIssuedClaim(null);
    setGuestInquiryText(
      `Hi ${listing.shop_name}, is ${listing.product} available for ${
        fulfillmentMode === 'LOCAL_DELIVERY' ? 'Local Delivery' : 'Click & Collect'
      }?`
    );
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

  // Two stacked Sponsored Promo Cards powered by M-Pesa Express Ads (vibrant Ocean Blue & Teal supermarket banners)
  const sponsoredPromoPair = useMemo(() => {
    const cards: Array<{
      id: string;
      title: string;
      subtitle: string;
      badge: string;
      badgeClass: string;
      cardBgClass: string;
      imageUrl: string;
      ctaClass: string;
      savings?: PromoSavingsBreakdown;
      onShop: () => void;
    }> = [];

    ads.slice(0, 2).forEach((ad, idx) => {
      const matchedStore = stores.find(
        (s) => s.business_id === ad.owner_uid || s.shop_name === ad.sponsor
      );
      const savings = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
      cards.push({
        id: ad.id,
        title: ad.title,
        subtitle: ad.description || `${ad.sponsor} · ${ad.county}`,
        badge:
          ad.promo_badge ||
          (savings.hasDiscount
            ? `Save ${savings.discountPct}% · KES ${Math.round(savings.savedAmount).toLocaleString()}`
            : idx === 0
            ? 'Featured Offer'
            : 'Verified Deal'),
        badgeClass: idx === 0 ? 'bg-[#DC2626] text-white' : 'bg-[#F59E0B] text-[#0F172A]',
        cardBgClass:
          idx === 0
            ? 'bg-gradient-to-br from-[#0284C7] via-[#0EA5E9] to-[#0369A1] text-white border-[#0369A1]'
            : 'bg-gradient-to-br from-[#0D9488] via-[#14B8A6] to-[#0F5132] text-white border-[#0F5132]',
        imageUrl: resolveAdBannerImage(ad.title, ad.description, ad.image_url || matchedStore?.banner_image_url),
        ctaClass:
          idx === 0
            ? 'bg-[#FFFFFF] hover:bg-[#F0F9FF] text-[#0369A1]'
            : 'bg-[#FFFFFF] hover:bg-[#ECFDF5] text-[#0F5132]',
        savings: savings.hasPromo ? savings : undefined,
        onShop: () => {
          if (matchedStore) openStore(matchedStore.store_slug);
          else {
            setDealsOnly(true);
            setQuery(ad.sponsor || '');
          }
        },
      });
    });

    if (cards.length < 2) {
      const topFlash = flashDeals[0];
      const topFlashPricing = topFlash ? effectiveListingUnitPrice(topFlash) : null;
      const fallbacks = [
        {
          id: 'fallback_flash_promo',
          title: topFlash
            ? `${topFlash.product} — Save ${topFlashPricing!.discountPct}%`
            : 'Weekend Supermarket & Pantry Saver Deals',
          subtitle: topFlash
            ? `${topFlash.shop_name} · ${topFlash.town}`
            : 'Verified Kenyan retailers · Direct M-Pesa Till/Paybill',
          badge: 'Promo',
          badgeClass: 'bg-[#DC2626] text-white',
          cardBgClass: 'bg-gradient-to-br from-[#0284C7] via-[#0EA5E9] to-[#0369A1] text-white border-[#0369A1]',
          imageUrl:
            resolveRenderableMediaUrl(topFlash?.image_url) || MALL_CAMPAIGN_BANNERS.flash,
          ctaClass: 'bg-[#FFFFFF] hover:bg-[#F0F9FF] text-[#0369A1]',
          savings:
            topFlashPricing && topFlashPricing.hasDeal
              ? computePromoSavings(topFlashPricing.regular, topFlashPricing.effective)
              : undefined,
          onShop: () => {
            if (topFlash?.store_slug) openStore(topFlash.store_slug);
            else setDealsOnly(true);
          },
        },
        {
          id: 'fallback_store_promo',
          title: stores[0]
            ? `Shop Direct at ${stores[0].shop_name}`
            : 'Direct Checkout Across 47 Counties',
          subtitle: stores[0]
            ? `${stores[0].town}, ${stores[0].county} · ${stores[0].listing_count} live items`
            : 'Compare retail shelves, reserve orders & pay merchants directly',
          badge: 'Verified Shop',
          badgeClass: 'bg-[#F59E0B] text-[#0F172A]',
          cardBgClass: 'bg-gradient-to-br from-[#0D9488] via-[#14B8A6] to-[#0F5132] text-white border-[#0F5132]',
          imageUrl:
            resolveRenderableMediaUrl(stores[0]?.banner_image_url) || MALL_CAMPAIGN_BANNERS.bundles,
          ctaClass: 'bg-[#FFFFFF] hover:bg-[#ECFDF5] text-[#0F5132]',
          onShop: () => {
            if (stores[0]) openStore(stores[0].store_slug);
            else {
              const el = document.getElementById('mall-stores-directory');
              el?.scrollIntoView({ behavior: 'smooth' });
            }
          },
        },
      ];
      while (cards.length < 2) {
        cards.push(fallbacks[cards.length]);
      }
    }

    return cards;
  }, [ads, stores, flashDeals]);

  // 3-Column Featured Deals Carousel (colorful Kenyan retail circular surfaces)
  const campaignSlides = useMemo(
    () => [
      {
        id: 'offers',
        title: 'All Offers in One Place',
        subtitle: 'Compare live retail discounts and claim instant CLM counter vouchers.',
        ctaLabel: 'Browse All Offers',
        cardTint: 'bg-[#FFF1F2] border-[#FECACA] hover:border-[#DC2626]',
        ctaClass: 'bg-[#DC2626] hover:bg-[#B91C1C] text-white',
        imageUrl: MALL_CAMPAIGN_BANNERS.offers,
        onAction: () => {
          setDealsOnly(true);
          setActiveAisleId('all_promos');
          document.getElementById('mall-catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
        },
      },
      {
        id: 'bundles',
        title: 'Campus & Weekend Bundles',
        subtitle: 'Stock unga, cooking oil, dairy & home care with Click & Collect ready.',
        ctaLabel: 'Shop Bundles',
        cardTint: 'bg-[#FFF7ED] border-[#FED7AA] hover:border-[#E85D04]',
        ctaClass: 'bg-[#E85D04] hover:bg-[#C2410C] text-white',
        imageUrl: MALL_CAMPAIGN_BANNERS.bundles,
        onAction: () => {
          setDealsOnly(false);
          setSelectedCategory('Pantry & Kitchen');
          setActiveAisleId('groceries');
          document.getElementById('mall-catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
        },
      },
      {
        id: 'flash',
        title: 'Flash Deals',
        subtitle: 'Discounts on electronics, solar kits, pharmacy & fresh produce today.',
        ctaLabel: 'Grab Flash Deals',
        cardTint: 'bg-[#ECFDF5] border-[#A7F3D0] hover:border-[#0F5132]',
        ctaClass: 'bg-[#0F5132] hover:bg-[#0B3D26] text-white',
        imageUrl: MALL_CAMPAIGN_BANNERS.flash,
        onAction: () => {
          setDealsOnly(true);
          setActiveAisleId('all_promos');
          document.getElementById('mall-flash-strip')?.scrollIntoView({ behavior: 'smooth' });
        },
      },
    ],
    []
  );

  const orderedCampaignSlides = useMemo(() => {
    const len = campaignSlides.length;
    return [0, 1, 2].map((offset) => campaignSlides[(campaignSlideIdx + offset) % len]);
  }, [campaignSlides, campaignSlideIdx]);

  const handleSelectAisle = (aisle: MallAisleCategory) => {
    if (activeAisleId === aisle.id) {
      setActiveAisleId(null);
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

  const navCategories = useMemo(() => {
    const base = ['All', ...categories];
    return Array.from(new Set(base)).slice(0, 10);
  }, [categories]);

  const sortMallItems = useCallback(
    (source: VendorListing[]) => {
      if (mallSortBy === 'lowest_price') {
        return [...source].sort(
          (a, b) => effectiveListingUnitPrice(a).effective - effectiveListingUnitPrice(b).effective
        );
      }
      if (mallSortBy === 'biggest_discount') {
        return [...source].sort((a, b) => {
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
        return [...source].sort((a, b) => {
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
      return source;
    },
    [mallSortBy, selectedCounty, selectedTown]
  );

  const sortedListings = useMemo(() => sortMallItems(listings), [listings, sortMallItems]);
  const sortedStoreListings = useMemo(
    () => sortMallItems(storeListings),
    [storeListings, sortMallItems]
  );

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
          openClaimModal(matched, 'message');
        }
        return;
      }
      onNotify?.(`Open store ${meta?.shop_name || targetUsername} to send an inquiry${topic ? ` (${topic})` : ''}`, 'ok');
    },
    [listings, storeListings, flashDeals, onMessageStore, isSignedIn, onNotify]
  );

  return (
    <div className="maze-mall-scandinavian min-h-screen bg-[#F8F8F8] text-[#141414]">
      {/* ADAPTIVE HEADER: Mobile (<768px) compact bar + drawer + stacked search/filters; Desktop (>=768px) clean 2-tier header */}
      <header className="sticky top-0 z-30 bg-white border-b border-gray-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {/* Tier 1: Brand + Primary Nav (>=768px) OR Brand + Bag + Hamburger (<768px) */}
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="p-1.5 rounded-lg border border-gray-200 text-gray-800 hover:bg-gray-100 transition-colors shrink-0"
                title="Back to Maze App"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={exitStoreToMall}
              className="flex items-center gap-2 text-left min-w-0"
            >
              <div className="w-8 h-8 rounded-[9px] bg-[#E03A26] text-white flex items-center justify-center shrink-0">
                <Store className="w-4 h-4" />
              </div>
              <div className="leading-none min-w-0">
                <span className="text-sm sm:text-base font-extrabold tracking-tight text-gray-900 block truncate">
                  Maze<span className="text-[#E03A26]">®</span> Mall
                </span>
                <span className="hidden xl:block text-[10px] font-medium text-gray-500 mt-0.5">
                  Merchant Catalogue
                </span>
              </div>
            </button>
          </div>

          {/* Desktop Primary Nav (>=768px) */}
          <nav className="hidden md:flex items-center gap-1 lg:gap-1.5" aria-label="Mall navigation">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold text-gray-700 hover:bg-gray-100 hover:text-gray-900 whitespace-nowrap"
              >
                Prices
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setDealsOnly(false);
                if (activeStoreSlug) exitStoreToMall();
                document.getElementById('mall-catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className={`px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold whitespace-nowrap ${
                !dealsOnly && !activeStoreSlug
                  ? 'bg-[#E03A26] text-white shadow-xs'
                  : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
              }`}
            >
              Mall Catalog
            </button>
            <button
              type="button"
              onClick={() => {
                setDealsOnly(true);
                if (activeStoreSlug) exitStoreToMall();
                document.getElementById('mall-catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className={`px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold whitespace-nowrap ${
                dealsOnly
                  ? 'bg-[#E03A26] text-white shadow-xs'
                  : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
              }`}
            >
              Promos
            </button>
            <button
              type="button"
              onClick={() => {
                if (activeStoreSlug) exitStoreToMall();
                window.setTimeout(() => {
                  document.getElementById('mall-stores-directory')?.scrollIntoView({ behavior: 'smooth' });
                }, 60);
              }}
              className="px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold text-gray-700 hover:bg-gray-100 hover:text-gray-900 whitespace-nowrap"
            >
              Stores
            </button>
            <button
              type="button"
              onClick={() => setLoyaltyModalOpen(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold text-gray-700 hover:bg-gray-100 hover:text-gray-900 whitespace-nowrap"
            >
              <Award className="w-3.5 h-3.5 text-[#E03A26]" />
              <span>Vouchers</span>
              {savedVouchers.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-[#FFEDD5] text-[#C2410C] text-[10px] font-bold tabular-nums">
                  {savedVouchers.length}
                </span>
              )}
            </button>

            {/* Desktop More ▾ Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setMallMoreOpen((p) => !p)}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs lg:text-sm font-semibold whitespace-nowrap ${
                  mallMoreOpen
                    ? 'bg-gray-900 text-white'
                    : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                }`}
              >
                <span>More</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${mallMoreOpen ? 'rotate-180' : ''}`} />
              </button>
              {mallMoreOpen && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-xl bg-white border border-gray-200 shadow-lg py-2 px-2 z-50 space-y-1.5">
                  <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    Fulfillment Mode
                  </p>
                  <div className="grid grid-cols-2 gap-1 px-1">
                    <button
                      type="button"
                      onClick={() => {
                        setFulfillmentMode('CLICK_COLLECT');
                        setMallMoreOpen(false);
                      }}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold ${
                        fulfillmentMode === 'CLICK_COLLECT'
                          ? 'bg-[#E03A26] text-white'
                          : 'bg-gray-100 text-gray-700'
                      }`}
                    >
                      Click &amp; Collect
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFulfillmentMode('LOCAL_DELIVERY');
                        setMallMoreOpen(false);
                      }}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold ${
                        fulfillmentMode === 'LOCAL_DELIVERY'
                          ? 'bg-[#E03A26] text-white'
                          : 'bg-gray-100 text-gray-700'
                      }`}
                    >
                      Local Delivery
                    </button>
                  </div>
                  <div className="border-t border-gray-100 pt-1" />
                  {onOpenDownloads && (
                    <button
                      type="button"
                      onClick={() => {
                        setMallMoreOpen(false);
                        onOpenDownloads();
                      }}
                      className="w-full px-2.5 py-1.5 text-left rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 flex items-center gap-2"
                    >
                      <Download className="w-3.5 h-3.5 text-gray-500" />
                      <span>Get Mobile &amp; Desktop App</span>
                    </button>
                  )}
                  {onOpenLogin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMallMoreOpen(false);
                        onOpenLogin();
                      }}
                      className="w-full px-2.5 py-1.5 text-left rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 flex items-center gap-2"
                    >
                      <User className="w-3.5 h-3.5 text-gray-500" />
                      <span>{isSignedIn && shopperUsername ? `@${shopperUsername}` : 'Sign In / Account'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </nav>

          {/* Right Strip: Desktop Account + Mobile Bag & Hamburger */}
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenLogin && (
              <button
                type="button"
                onClick={onOpenLogin}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-semibold hover:bg-gray-800 transition-colors"
              >
                <User className="w-3.5 h-3.5" />
                <span className="max-w-[85px] truncate">
                  {isSignedIn && shopperUsername ? `@${shopperUsername}` : 'Sign In'}
                </span>
              </button>
            )}

            {/* Mobile (<768px): Basket / Bag Pill */}
            <button
              type="button"
              onClick={() => {
                setPlacedOrders(null);
                setBagOpen(true);
              }}
              className="md:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#E03A26] text-white text-xs font-bold shadow-xs tabular-nums"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Bag</span>
              <span className="px-1.5 py-0.2 rounded-full bg-white/25 text-white text-[10px]">
                {totalBagCount}
              </span>
            </button>

            {/* Mobile (<768px): Hamburger Toggle */}
            <button
              type="button"
              onClick={() => setMallMobileMenuOpen((p) => !p)}
              aria-label={mallMobileMenuOpen ? 'Close navigation drawer' : 'Open navigation drawer'}
              aria-expanded={mallMobileMenuOpen}
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-gray-200 bg-white text-gray-800"
            >
              {mallMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer (<768px) */}
        {mallMobileMenuOpen && (
          <div className="md:hidden border-t border-gray-200 bg-white px-3 py-3 space-y-2.5 shadow-lg">
            <div className="grid grid-cols-2 gap-2">
              {onBack && (
                <button
                  type="button"
                  onClick={() => {
                    setMallMobileMenuOpen(false);
                    onBack();
                  }}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gray-50 border border-gray-200 text-xs font-semibold text-gray-800"
                >
                  <ArrowLeft className="w-4 h-4 text-[#E03A26]" />
                  <span>Live Prices</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMallMobileMenuOpen(false);
                  setLoyaltyModalOpen(true);
                }}
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gray-50 border border-gray-200 text-xs font-semibold text-gray-800"
              >
                <Award className="w-4 h-4 text-[#E03A26]" />
                <span>Vouchers ({savedVouchers.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMallMobileMenuOpen(false);
                  setDealsOnly((d) => !d);
                  if (activeStoreSlug) exitStoreToMall();
                }}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold ${
                  dealsOnly
                    ? 'bg-[#E03A26] border-[#E03A26] text-white'
                    : 'bg-gray-50 border-gray-200 text-gray-800'
                }`}
              >
                <Tag className="w-4 h-4" />
                <span>Promo Deals</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMallMobileMenuOpen(false);
                  if (activeStoreSlug) exitStoreToMall();
                  window.setTimeout(() => {
                    document.getElementById('mall-stores-directory')?.scrollIntoView({ behavior: 'smooth' });
                  }, 60);
                }}
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gray-50 border border-gray-200 text-xs font-semibold text-gray-800"
              >
                <Store className="w-4 h-4 text-[#E03A26]" />
                <span>All Stores</span>
              </button>
            </div>
            <div className="flex items-center gap-2 pt-1 border-t border-gray-100">
              {onOpenLogin && (
                <button
                  type="button"
                  onClick={() => {
                    setMallMobileMenuOpen(false);
                    onOpenLogin();
                  }}
                  className="flex-1 px-3 py-2 rounded-xl bg-gray-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <User className="w-3.5 h-3.5" />
                  <span>{isSignedIn && shopperUsername ? `@${shopperUsername}` : 'Sign In'}</span>
                </button>
              )}
              {onOpenDownloads && (
                <button
                  type="button"
                  onClick={() => {
                    setMallMobileMenuOpen(false);
                    onOpenDownloads();
                  }}
                  className="flex-1 px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-800 inline-flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-[#E03A26]" />
                  <span>Get App</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Tier 2 Search & Location Bar: Desktop 1-row (All Counties, All Towns, Search, Bag) & Mobile stacked Search + scrolling pills */}
        <div className="bg-[#E03A26] text-white">
          <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-2.5">
            {/* Desktop (>=768px): All Counties, All Towns, Search Bar, and Bag Pill on one aligned row */}
            <div className="hidden md:flex items-center gap-2.5">
              <div className="inline-flex items-center rounded-lg bg-white text-gray-900 px-2.5 h-10 shrink-0">
                <MapPin className="w-3.5 h-3.5 text-[#E03A26] mr-1.5 shrink-0" />
                <select
                  aria-label="Select County"
                  value={selectedCounty}
                  onChange={(e) => {
                    setSelectedCounty(e.target.value);
                    setSelectedTown('');
                    if (activeStoreSlug) exitStoreToMall();
                  }}
                  className="bg-transparent text-xs font-semibold text-gray-900 focus:outline-none cursor-pointer pr-1 max-w-[130px] truncate"
                >
                  <option value="All">All Counties</option>
                  {Array.from(new Set([...counties, ...KENYA_COUNTIES.map((k) => k.name)])).map(
                    (c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div className="inline-flex items-center rounded-lg bg-white text-gray-900 px-2.5 h-10 shrink-0">
                <select
                  aria-label="Select Town"
                  value={selectedTown}
                  onChange={(e) => {
                    setSelectedTown(e.target.value);
                    if (activeStoreSlug) exitStoreToMall();
                  }}
                  className="bg-transparent text-xs font-semibold text-gray-900 focus:outline-none cursor-pointer pr-1 max-w-[130px] truncate"
                >
                  <option value="">All Towns</option>
                  {townOptions.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative flex items-center flex-1 min-w-0">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  inputMode="search"
                  enterKeyHint="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPromoBrowseExpanded(false);
                    if (activeStoreSlug) exitStoreToMall();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      setPromoBrowseExpanded(false);
                      void loadDirectory();
                    }
                  }}
                  placeholder="Search merchant catalogue, products, services, or promos..."
                  className="w-full h-10 pl-9 pr-20 rounded-lg bg-white text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-14 p-1 rounded text-gray-400 hover:text-gray-700"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPromoBrowseExpanded(false);
                    void loadDirectory();
                  }}
                  className="absolute right-1.5 px-3 py-1 rounded-md bg-[#E03A26] hover:bg-[#C8321F] text-white text-xs font-bold whitespace-nowrap"
                >
                  Find
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setPlacedOrders(null);
                  setBagOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-full bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors tabular-nums shadow-xs"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>Basket</span>
                <span className="px-1.5 py-0.5 rounded-full bg-[#E03A26] text-white text-[10px] font-bold leading-none">
                  {totalBagCount}
                </span>
              </button>
            </div>

            {/* Mobile (<768px): Stacked Search Input + Horizontal-Scrolling Location/Filter Pills */}
            <div className="md:hidden space-y-2">
              <div className="relative flex items-center w-full">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  inputMode="search"
                  enterKeyHint="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPromoBrowseExpanded(false);
                    if (activeStoreSlug) exitStoreToMall();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      setPromoBrowseExpanded(false);
                      void loadDirectory();
                    }
                  }}
                  placeholder="Search merchant products, stores..."
                  className="w-full h-10 pl-9 pr-16 rounded-lg bg-white text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-12 p-1 rounded text-gray-400 hover:text-gray-700"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPromoBrowseExpanded(false);
                    void loadDirectory();
                  }}
                  className="absolute right-1.5 px-2.5 py-1 rounded-md bg-[#E03A26] text-white text-xs font-bold"
                >
                  Go
                </button>
              </div>

              <div className="flex overflow-x-auto whitespace-nowrap gap-1.5 pb-0.5 no-scrollbar items-center">
                <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white text-gray-900 text-xs font-semibold shrink-0">
                  <MapPin className="w-3 h-3 text-[#E03A26] shrink-0" />
                  <select
                    aria-label="Select County"
                    value={selectedCounty}
                    onChange={(e) => {
                      setSelectedCounty(e.target.value);
                      setSelectedTown('');
                      if (activeStoreSlug) exitStoreToMall();
                    }}
                    className="bg-transparent text-xs font-semibold text-gray-900 focus:outline-none max-w-[115px]"
                  >
                    <option value="All">All Counties</option>
                    {Array.from(new Set([...counties, ...KENYA_COUNTIES.map((k) => k.name)])).map(
                      (c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      )
                    )}
                  </select>
                </label>

                <label className="inline-flex items-center px-2.5 py-1.5 rounded-full bg-white text-gray-900 text-xs font-semibold shrink-0">
                  <select
                    aria-label="Select Town"
                    value={selectedTown}
                    onChange={(e) => {
                      setSelectedTown(e.target.value);
                      if (activeStoreSlug) exitStoreToMall();
                    }}
                    className="bg-transparent text-xs font-semibold text-gray-900 focus:outline-none max-w-[105px]"
                  >
                    <option value="">All Towns</option>
                    {townOptions.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => setDealsOnly((cur) => !cur)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold shrink-0 ${
                    dealsOnly
                      ? 'bg-gray-900 text-white'
                      : 'bg-white/20 text-white border border-white/40'
                  }`}
                >
                  <Tag className="w-3 h-3" />
                  <span>Deals Only</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setFulfillmentMode((m) =>
                      m === 'CLICK_COLLECT' ? 'LOCAL_DELIVERY' : 'CLICK_COLLECT'
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/20 text-white border border-white/40 text-xs font-semibold shrink-0"
                >
                  <Truck className="w-3 h-3" />
                  <span>{fulfillmentMode === 'LOCAL_DELIVERY' ? 'Local Delivery' : 'Click & Collect'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-[1320px] mx-auto px-2.5 sm:px-6 py-4 sm:py-6 space-y-5 sm:space-y-6">
        {activeStoreSlug ? (
          /* ---------------- STORE MINI-PAGE VIEW (/store/:slug) ---------------- */
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <button
                type="button"
                onClick={exitStoreToMall}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F5132] hover:underline"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Maze® Mall
              </button>
              {storeDetail && (
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyText(currentMiniPageUrl, 'Storefront link');
                    setCopiedSlugUrl(true);
                    window.setTimeout(() => setCopiedSlugUrl(false), 2200);
                  }}
                  className="px-3.5 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F6F6F4] text-xs font-semibold text-[#111827] inline-flex items-center gap-2 transition-colors"
                >
                  {copiedSlugUrl ? (
                    <Check className="w-3.5 h-3.5 text-[#0F5132]" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5 text-[#0F5132]" />
                  )}
                  {copiedSlugUrl ? 'Link Copied' : `Share /store/${storeDetail.store_slug}`}
                </button>
              )}
            </div>

            {loading ? (
              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-10 text-center text-sm text-[#6B7280]">
                Loading storefront...
              </div>
            ) : error || !storeDetail ? (
              <div className="rounded-[8px] border border-[#DC2626]/30 bg-[#FFFFFF] p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-[#DC2626]">
                  {error || 'Storefront could not be loaded.'}
                </p>
                <button
                  type="button"
                  onClick={exitStoreToMall}
                  className="px-4 py-2 rounded-[6px] bg-[#0F5132] text-white text-xs font-semibold"
                >
                  Browse All Merchants
                </button>
              </div>
            ) : (
              <>
                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] overflow-hidden">
                  <div className="p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-start gap-4 min-w-0">
                      <StoreAvatar name={storeDetail.shop_name} icon={storeDetail.icon} size="md" />
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F5132]">
                          <BadgeCheck className="w-4 h-4" />
                          <span>Verified Merchant</span>
                          <span className="text-[#6B7280]">·</span>
                          <span className="text-[#6B7280]">
                            {storeDetail.town}, {storeDetail.county}
                          </span>
                        </div>
                        <h1 className="text-base sm:text-lg font-semibold text-[#111827] tracking-tight mt-1">
                          {storeDetail.shop_name}
                        </h1>
                        <p className="text-sm text-[#6B7280] mt-1">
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
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                          <span className="px-2.5 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#BBF7D0] text-[#0F5132] font-semibold font-mono tabular-nums">
                            {storeDetail.listing_count} items
                          </span>
                          <span className="px-2.5 py-0.5 rounded-[4px] bg-[#FFF7ED] border border-[#FED7AA] text-[#E85D04] font-semibold">
                            {storeDetail.local_delivery_enabled
                              ? `Delivery (${formatKesAmount(storeDetail.local_delivery_fee_kes)})`
                              : 'Click & Collect at Counter'}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-[4px] bg-[#F6F6F4] border border-[#E5E7EB] text-[#111827] font-semibold">
                            {storeDetail.has_daraja_stk
                              ? 'Direct M-Pesa STK Push'
                              : 'Pay Direct at Counter / Delivery'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {storeAds.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                    {storeAds.map((ad) => {
                      const adSav = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
                      return (
                        <div
                          key={ad.id}
                          className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 sm:p-5 space-y-1.5"
                        >
                          <p className="text-xs font-semibold text-[#DC2626]">
                            {[ad.tier_label || ad.department || 'Store Offer', ad.promo_badge]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          <h3 className="text-base font-semibold text-[#111827]">{ad.title}</h3>
                          {adSav.hasPromo && (
                            <div className="flex flex-wrap items-center gap-1.5 py-0.5 font-mono tabular-nums">
                              <span className="px-2 py-0.5 rounded-[4px] bg-[#DC2626] text-white text-sm font-semibold">
                                {formatKesAmount(adSav.current)}
                              </span>
                              {adSav.hasDiscount && (
                                <>
                                  <span className="text-xs text-[#6B7280] line-through font-normal">
                                    {formatKesAmount(adSav.original)}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#BBF7D0] text-[#0F5132] text-[10px] font-semibold">
                                    Save {formatKesAmount(adSav.savedAmount)} (-{adSav.discountPct}%)
                                  </span>
                                </>
                              )}
                            </div>
                          )}
                          <p className="text-sm text-[#6B7280]">{ad.description}</p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base sm:text-lg font-bold text-gray-900">Store Catalog</h2>
                    <div className="flex items-center gap-3 text-xs sm:text-sm">
                      <span className="font-medium text-gray-600 tabular-nums">
                        Showing <strong className="text-gray-900">{sortedStoreListings.length}</strong> items
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-gray-600 shrink-0">
                        <span className="text-xs font-medium text-gray-500">Sort by:</span>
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
                          className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs font-semibold text-gray-800 focus:outline-none focus:border-[#E03A26] cursor-pointer"
                        >
                          <option value="recommended">Recommended</option>
                          <option value="lowest_price">Lowest Price</option>
                          <option value="biggest_discount">Biggest Discount</option>
                          <option value="nearest_store">Nearest Store</option>
                        </select>
                      </label>
                    </div>
                  </div>

                  {sortedStoreListings.length === 0 ? (
                    <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-500">
                      This merchant has not published catalog items yet.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {chunkMallRows(sortedStoreListings, 18).map((batchItems, batchIdx, allBatches) => {
                        const adSource = storeAds.length > 0 ? storeAds : ads;
                        const rotatedAds =
                          adSource.length > 0
                            ? Array.from({ length: Math.min(3, adSource.length) }, (_, offset) =>
                                adSource[(batchIdx * 2 + offset) % adSource.length]
                              )
                            : [];
                        const storePromoPool = sortedStoreListings.filter(
                          (item) =>
                            effectiveListingUnitPrice(item).hasDeal ||
                            Boolean(item.promo_label && item.promo_label.trim())
                        );
                        const rotatedPromoListings =
                          storePromoPool.length > 0
                            ? Array.from(
                                { length: Math.min(4, storePromoPool.length) },
                                (_, offset) =>
                                  storePromoPool[(batchIdx * 2 + offset) % storePromoPool.length]
                              )
                            : [];
                        const showPromoBand =
                          (rotatedAds.length > 0 || rotatedPromoListings.length > 0) &&
                          (batchIdx < allBatches.length - 1 ||
                            (allBatches.length === 1 && sortedStoreListings.length >= 6));

                        return (
                          <React.Fragment key={`store-batch-${batchIdx}`}>
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3.5">
                              {batchItems.map((item) => {
                                const pr = effectiveListingUnitPrice(item);
                                const stockBadge = getStockPillBadge(item);
                                return (
                                  <article
                                    key={item.id}
                                    onClick={() => openClaimModal(item, 'voucher')}
                                    className="maze-mall-card group rounded-[20px] border border-[#E5E5E7] bg-[#F0F0F2] overflow-hidden flex flex-col cursor-pointer hover:border-[#C4C4C7] transition-all min-w-0"
                                  >
                                    <ProductCardMedia
                                      imageUrl={item.image_url}
                                      title={item.product}
                                      category={item.business_type || item.category}
                                      hasDeal={pr.hasDeal}
                                      promoLabel={item.promo_label}
                                      discountPct={pr.discountPct}
                                      stockBadge={stockBadge}
                                      justAdded={justAddedListingId === item.id}
                                      onQuickAdd={() => handleAddToBag(item)}
                                    />
                                    <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between min-w-0">
                                      <div className="space-y-1">
                                        <PromoPriceDisplay
                                          hasDeal={pr.hasDeal}
                                          effective={pr.effective}
                                          regular={pr.regular}
                                        />
                                        <h3 className="text-xs sm:text-sm font-medium text-gray-800 leading-snug line-clamp-2 min-h-[2.4em] group-hover:text-[#E03A26] transition-colors">
                                          {item.product}
                                        </h3>
                                      </div>
                                      <div className="text-[11px] text-gray-500 truncate pt-1 border-t border-gray-100 flex items-center gap-1">
                                        <Store className="w-3 h-3 shrink-0 text-gray-400" />
                                        <span className="truncate">
                                          {storeDetail.shop_name}
                                          {storeDetail.town ? ` · ${storeDetail.town}` : ''}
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
                                themeIndex={batchIdx}
                                onMessageUser={handlePromoAdMessage}
                                onSelectPromoListing={(lst) => openClaimModal(lst, 'voucher')}
                                onQuickAddPromoListing={(lst) => handleAddToBag(lst)}
                              />
                            )}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        ) : (
          /* ---------------- MAIN MAZE MALL DIRECTORY ---------------- */
          <>
            {/* Compact Rolled-Up Search & Filter Bar when user searches/filters */}
            {isSearchOrFilterActive && (
              <section
                aria-label="Active search results controls"
                className="rounded-[10px] border border-[#BBF7D0] bg-[#FFFFFF] px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-wrap items-center justify-between gap-2 shadow-xs"
              >
                <div className="min-w-0 flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#15803D] text-white font-semibold whitespace-nowrap shrink-0">
                    <Search className="w-3.5 h-3.5" />
                    {query.trim()
                      ? `Results for "${query.trim()}"`
                      : dealsOnly
                        ? 'Flash Deals Filter'
                        : selectedCategory !== 'All'
                          ? selectedCategory
                          : selectedCounty !== 'All'
                            ? `${selectedTown ? `${selectedTown}, ` : ''}${selectedCounty}`
                            : 'Filtered Results'}
                  </span>
                  <span className="text-[#334155] font-medium">
                    {listings.length} item{listings.length === 1 ? '' : 's'}
                    {stores.length > 0 ? ` · ${stores.length} store${stores.length === 1 ? '' : 's'}` : ''}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPromoBrowseExpanded((v) => !v)}
                    className="px-3 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-semibold text-[#0F172A] whitespace-nowrap transition-colors"
                  >
                    {promoBrowseExpanded ? 'Hide Departments' : 'Departments & Circulars'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setSelectedCategory('All');
                      setActiveAisleId(null);
                      setSelectedCounty('All');
                      setSelectedTown('');
                      setDealsOnly(false);
                      setPromoBrowseExpanded(false);
                    }}
                    className="px-3 py-1.5 rounded-[7px] bg-[#E85D04] hover:bg-[#C2410C] text-white text-xs font-semibold whitespace-nowrap transition-colors"
                  >
                    Clear Filters
                  </button>
                </div>
              </section>
            )}

            {/* Upper Promotional & Department Sections — automatically rolled up while searching/filtering */}
            {(!isSearchOrFilterActive || promoBrowseExpanded) && (
              <>
                {/* ---------------- (b) CATEGORIES GRID (LEFT 2/3) + STACKED PROMO BANNERS (RIGHT 1/3) ---------------- */}
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4 items-stretch">
                  <div className="lg:col-span-8 rounded-[10px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 sm:p-5 flex flex-col justify-between space-y-3 sm:space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h1 className="text-base sm:text-lg font-bold tracking-tight text-[#0F172A]">
                          Shop by Supermarket Department
                        </h1>
                        <p className="text-[11px] sm:text-xs text-[#64748B]">
                          Direct store pricing with M-Pesa Till, STK Push &amp; Counter Pickup
                        </p>
                      </div>
                      {(activeAisleId || dealsOnly || selectedCategory !== 'All' || query) && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveAisleId(null);
                            setSelectedCategory('All');
                            setQuery('');
                            setDealsOnly(false);
                            setPromoBrowseExpanded(false);
                          }}
                          className="px-3 py-1 rounded-[7px] border border-[#E5E7EB] text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
                        >
                          Show All
                        </button>
                      )}
                    </div>

                    <div className="flex overflow-x-auto pb-1 sm:pb-0 sm:grid sm:grid-cols-5 gap-2 sm:gap-2.5">
                      {MALL_AISLE_CATEGORIES.map((aisle) => {
                        const isActive = activeAisleId === aisle.id;
                        return (
                          <button
                            key={aisle.id}
                            type="button"
                            onClick={() => handleSelectAisle(aisle)}
                            className={`group min-w-[96px] sm:min-w-0 shrink-0 rounded-[12px] border p-2.5 sm:p-3 text-left transition-all flex flex-col justify-between min-h-[82px] sm:min-h-[100px] ${
                              isActive
                                ? 'bg-[#FFF3E6] border-[#E85D04] ring-1 ring-[#E85D04]/40 shadow-xs'
                                : `${aisle.tileBg} ${aisle.accentBorder}`
                            }`}
                          >
                            <div
                              className={`w-9 h-9 sm:w-10 sm:h-10 rounded-[10px] flex items-center justify-center transition-transform group-hover:scale-105 shadow-xs ${aisle.accentBg} ${aisle.accentText}`}
                            >
                              {aisle.icon}
                            </div>
                            <div className="mt-1.5 sm:mt-2">
                              <p className="text-[11px] sm:text-xs font-bold text-[#0F172A] leading-tight truncate">
                                {aisle.label}
                              </p>
                              <p className="hidden sm:block text-[10px] text-[#475569] truncate mt-0.5">
                                {aisle.sublabel}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right 1/3: Two Stacked Vibrant Supermarket Flyer Promo Cards */}
                  <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-col gap-2.5 sm:gap-3 justify-between">
                    {sponsoredPromoPair.map((card) => (
                      <div
                        key={card.id}
                        className={`relative flex-1 rounded-[12px] border p-3.5 sm:p-4 overflow-hidden flex items-center justify-between gap-3 min-h-[120px] sm:min-h-[146px] shadow-sm transition-transform hover:-translate-y-0.5 ${card.cardBgClass}`}
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-sans font-bold uppercase tracking-wide shadow-xs ${card.badgeClass}`}>
                            {card.badge}
                          </span>
                          <h2 className="text-xs sm:text-sm font-extrabold leading-snug line-clamp-2 text-white">
                            {card.title}
                          </h2>
                          {card.savings && card.savings.hasPromo && (
                            <div className="inline-flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                              <span className="px-1.5 py-0.5 rounded-[5px] bg-black/25 text-white text-xs font-bold">
                                {formatKesAmount(card.savings.current)}
                              </span>
                              {card.savings.hasDiscount && (
                                <span className="text-[11px] text-white/80 line-through">
                                  {formatKesAmount(card.savings.original)}
                                </span>
                              )}
                            </div>
                          )}
                          <p className="text-[11px] text-white/85 line-clamp-1">{card.subtitle}</p>
                          <div className="pt-0.5">
                            <button
                              type="button"
                              onClick={card.onShop}
                              className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap shadow-xs transition-colors ${card.ctaClass}`}
                            >
                              <span>Shop Deal</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-[10px] overflow-hidden bg-white shrink-0 p-1 shadow-sm">
                          <img
                            src={card.imageUrl}
                            alt={card.title}
                            referrerPolicy="no-referrer"
                            className="crisp-studio-img w-full h-full object-cover rounded-[7px]"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* ---------------- (c) 3-COLUMN FEATURED OFFERS CAROUSEL ---------------- */}
                <section className="space-y-2.5 sm:space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] tracking-tight">
                      Weekly Supermarket Circulars &amp; Featured Offers
                    </h2>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Previous campaign slide"
                        onClick={() =>
                          setCampaignSlideIdx(
                            (i) => (i - 1 + campaignSlides.length) % campaignSlides.length
                          )
                        }
                        className="w-7 h-7 sm:w-8 sm:h-8 rounded-full border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#FFF7ED] flex items-center justify-center text-[#0F172A]"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next campaign slide"
                        onClick={() =>
                          setCampaignSlideIdx((i) => (i + 1) % campaignSlides.length)
                        }
                        className="w-7 h-7 sm:w-8 sm:h-8 rounded-full border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#FFF7ED] flex items-center justify-center text-[#0F172A]"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex overflow-x-auto snap-x snap-mandatory pb-1 md:pb-0 md:grid md:grid-cols-3 gap-3 sm:gap-4">
                    {orderedCampaignSlides.map((slide) => (
                      <div
                        key={slide.id}
                        className={`w-[calc(100vw-2.25rem)] max-w-[330px] sm:w-[300px] md:w-auto md:min-w-0 snap-start shrink-0 min-w-0 rounded-[12px] border p-3.5 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3 overflow-hidden transition-colors shadow-xs ${slide.cardTint}`}
                      >
                        <div className="min-w-0 flex-1 space-y-1.5 overflow-hidden">
                          <h3 className="text-sm sm:text-base font-extrabold text-[#0F172A] leading-tight truncate">
                            {slide.title}
                          </h3>
                          <p className="text-[11px] sm:text-xs text-[#475569] line-clamp-2 break-words">{slide.subtitle}</p>
                          <div className="pt-0.5">
                            <button
                              type="button"
                              onClick={slide.onAction}
                              className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors shadow-xs ${slide.ctaClass}`}
                            >
                              <span>{slide.ctaLabel}</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-[10px] overflow-hidden border border-white/80 bg-[#FFFFFF] shrink-0 p-1 shadow-xs">
                          <img
                            src={slide.imageUrl}
                            alt={slide.title}
                            className="crisp-studio-img w-full h-full object-cover rounded-[7px]"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Single-Row Horizontal Category Strip (never wraps into multiple rows) */}
                <section className="flex items-center justify-between gap-2 border-y border-gray-200 py-1 bg-white px-2 rounded-xl">
                  <div className="flex overflow-x-auto whitespace-nowrap gap-2 py-2 no-scrollbar flex-1 min-w-0">
                    {navCategories.map((cat) => {
                      const active = selectedCategory === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => {
                            setSelectedCategory(cat);
                            setActiveAisleId(null);
                          }}
                          className={`px-3.5 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'bg-[#E03A26] border-[#E03A26] text-white shadow-xs'
                              : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDealsOnly((cur) => !cur)}
                    className={`hidden sm:inline-flex px-3 py-1.5 rounded-full border text-xs font-bold items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap ${
                      dealsOnly
                        ? 'bg-[#E03A26] border-[#E03A26] text-white'
                        : 'bg-white border-red-200 text-[#E03A26] hover:bg-red-50'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5" />
                    {dealsOnly ? 'Flash Deals Only' : 'Promo Deals'}
                  </button>
                </section>

                {/* Flash Deals Highlight Showcase Band */}
                {flashDeals.length > 0 && (
                  <section
                    id="mall-flash-strip"
                    className="rounded-xl bg-gradient-to-r from-[#E03A26] via-[#DC2626] to-[#B91C1C] p-3.5 sm:p-4 space-y-3 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm sm:text-base font-extrabold tracking-tight text-white">
                          Flash Deals &amp; Price Drops
                        </h2>
                        <span className="px-2 py-0.5 rounded-full bg-white/20 text-white text-[11px] font-bold tabular-nums">
                          {flashDeals.length} active
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDealsOnly(true);
                          document.getElementById('mall-catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
                        }}
                        className="px-3 py-1 rounded-full bg-white text-[#E03A26] hover:bg-red-50 text-xs font-extrabold whitespace-nowrap shadow-xs transition-colors"
                      >
                        See More Deals
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3.5">
                      {flashDeals.slice(0, 12).map((deal) => {
                        const pr = effectiveListingUnitPrice(deal);
                        const stockBadge = getStockPillBadge(deal);
                        const storeSlug =
                          deal.store_slug ||
                          storeByUid.get(deal.vendor_uid)?.store_slug ||
                          deal.vendor_uid;
                        return (
                          <article
                            key={`deal_${deal.id}`}
                            onClick={() => openClaimModal(deal, 'voucher')}
                            className="group rounded-xl border border-white/80 bg-white overflow-hidden flex flex-col cursor-pointer hover:shadow-md transition-all min-w-0"
                          >
                            <ProductCardMedia
                              imageUrl={deal.image_url}
                              title={deal.product}
                              category={deal.business_type || deal.category}
                              hasDeal={pr.hasDeal}
                              promoLabel={deal.promo_label}
                              discountPct={pr.discountPct}
                              stockBadge={stockBadge}
                              justAdded={justAddedListingId === deal.id}
                              onQuickAdd={() => handleAddToBag(deal)}
                            />
                            <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between min-w-0">
                              <div className="space-y-1">
                                <PromoPriceDisplay
                                  hasDeal={pr.hasDeal}
                                  effective={pr.effective}
                                  regular={pr.regular}
                                />
                                <h3 className="text-xs sm:text-sm font-medium text-gray-800 leading-snug line-clamp-2 min-h-[2.4em] group-hover:text-[#E03A26] transition-colors">
                                  {deal.product}
                                </h3>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openStore(storeSlug);
                                }}
                                className="w-full text-left text-[11px] text-gray-500 hover:text-[#E03A26] truncate pt-1 border-t border-gray-100 flex items-center gap-1"
                              >
                                <Store className="w-3 h-3 shrink-0 text-gray-400" />
                                <span className="truncate">
                                  {deal.shop_name}
                                  {deal.town ? ` · ${deal.town}` : ''}
                                </span>
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                )}
              </>
            )}

            <SponsoredSlotStrip
              slot="hero_banner"
              surface="maze_mall"
              county={selectedCounty !== 'All' ? selectedCounty : undefined}
              town={selectedTown || undefined}
              query={query.trim() || undefined}
              onSelectStoreSlug={openStore}
            />

            {/* ---------------- (d) MERCHANT CATALOG GRID ---------------- */}
            <section id="mall-catalog-grid" className="space-y-3">
              {/* Compact Utility & Sort Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-gray-900">
                    {query.trim()
                      ? `Results for "${query.trim()}"`
                      : dealsOnly
                        ? 'Discounted Store Offers'
                        : 'Merchant Catalogue'}
                  </h2>
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto text-xs sm:text-sm">
                  <span className="font-medium text-gray-600 tabular-nums">
                    Showing <strong className="text-gray-900">{sortedListings.length}</strong> items
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-gray-600 shrink-0">
                    <span className="text-xs font-medium text-gray-500">Sort by:</span>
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
                      aria-label="Sort merchant catalogue"
                      className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs font-semibold text-gray-800 focus:outline-none focus:border-[#E03A26] cursor-pointer"
                    >
                      <option value="recommended">Recommended</option>
                      <option value="lowest_price">Lowest Price</option>
                      <option value="biggest_discount">Biggest Discount</option>
                      <option value="nearest_store">Nearest Store</option>
                    </select>
                  </label>
                </div>
              </div>

              {loading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3.5">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
                    <div
                      key={n}
                      className="rounded-xl border border-gray-200 bg-white h-52 sm:h-56"
                    />
                  ))}
                </div>
              ) : error ? (
                <div className="rounded-xl border border-red-200 bg-white p-8 text-center space-y-3">
                  <p className="text-sm font-semibold text-[#DC2626]">{error}</p>
                  <button
                    type="button"
                    onClick={() => void loadDirectory()}
                    className="px-4 py-2 rounded-lg bg-[#E03A26] text-white text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : sortedListings.length === 0 ? (
                <div className="rounded-xl border border-gray-200 bg-white p-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-gray-900">No matching products or services found</p>
                  <p className="text-xs text-gray-500">
                    Try clearing your search, county, category, or Promo Deals filter.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setSelectedCategory('All');
                      setActiveAisleId(null);
                      setSelectedCounty('All');
                      setSelectedTown('');
                      setDealsOnly(false);
                      setPromoBrowseExpanded(false);
                    }}
                    className="mt-2 px-4 py-2 rounded-lg bg-[#E03A26] text-white text-xs font-semibold"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {chunkMallRows(sortedListings, 18).map((batchItems, batchIdx, allBatches) => {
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
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3.5">
                          {batchItems.map((item) => {
                            const pr = effectiveListingUnitPrice(item);
                            const stockBadge = getStockPillBadge(item);
                            const storeSlug =
                              item.store_slug ||
                              storeByUid.get(item.vendor_uid)?.store_slug ||
                              item.vendor_uid;
                            return (
                              <article
                                key={item.id}
                                onClick={() => openClaimModal(item, 'voucher')}
                                className="group rounded-xl border border-[#E5E7EB] bg-white overflow-hidden flex flex-col cursor-pointer hover:shadow-md hover:border-gray-300 transition-all min-w-0"
                              >
                                <ProductCardMedia
                                  imageUrl={item.image_url}
                                  title={item.product}
                                  category={item.business_type || item.category}
                                  hasDeal={pr.hasDeal}
                                  promoLabel={item.promo_label}
                                  discountPct={pr.discountPct}
                                  stockBadge={stockBadge}
                                  justAdded={justAddedListingId === item.id}
                                  onQuickAdd={() => handleAddToBag(item)}
                                />
                                <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between min-w-0">
                                  <div className="space-y-1">
                                    <PromoPriceDisplay
                                      hasDeal={pr.hasDeal}
                                      effective={pr.effective}
                                      regular={pr.regular}
                                    />
                                    <h3 className="text-xs sm:text-sm font-medium text-gray-800 leading-snug line-clamp-2 min-h-[2.4em] group-hover:text-[#E03A26] transition-colors">
                                      {item.product}
                                    </h3>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openStore(storeSlug);
                                    }}
                                    className="w-full text-left text-[11px] text-gray-500 hover:text-[#E03A26] truncate pt-1 border-t border-gray-100 flex items-center gap-1"
                                  >
                                    <Store className="w-3 h-3 shrink-0 text-gray-400" />
                                    <span className="truncate">
                                      {item.shop_name}
                                      {item.town ? ` · ${item.town}` : ''}
                                    </span>
                                  </button>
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
                            themeIndex={batchIdx}
                            onMessageUser={handlePromoAdMessage}
                            onSelectPromoListing={(lst) => openClaimModal(lst, 'voucher')}
                            onQuickAddPromoListing={(lst) => handleAddToBag(lst)}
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

            {/* Verified Storefronts — collapsed by default, searchable at scale */}
            {stores.length > 0 && (
              <section id="mall-stores-directory" className="maze-mall-card space-y-3 p-3 sm:p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-bold tracking-tight text-[#141414]">Verified Storefronts</h2>
                    <p className="text-xs text-[#7A7A7E] mt-0.5">Find a verified shop and browse its products.</p>
                  </div>
                  <button
                    type="button"
                    aria-expanded={verifiedStoresOpen}
                    aria-controls="mall-verified-store-list"
                    onClick={() => setVerifiedStoresOpen((open) => !open)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#141414] px-3 py-2 text-xs font-semibold text-white hover:bg-black shrink-0"
                  >
                    <Store className="h-3.5 w-3.5" />
                    {stores.length.toLocaleString()} shops
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${verifiedStoresOpen ? 'rotate-180' : ''}`} />
                  </button>
                </div>
                {verifiedStoresOpen && (
                  <div id="mall-verified-store-list" className="space-y-3">
                    <label className="flex min-w-0 items-center gap-2 rounded-xl border border-[#E5E5E7] bg-white px-3 py-2.5">
                      <Search className="h-4 w-4 shrink-0 text-[#7A7A7E]" />
                      <input
                        type="search"
                        value={verifiedStoreSearch}
                        onChange={(event) => setVerifiedStoreSearch(event.target.value)}
                        placeholder="Search verified shops"
                        aria-label="Search verified shops"
                        className="min-w-0 flex-1 bg-transparent text-sm text-[#141414] outline-none placeholder:text-[#A1A1AA]"
                      />
                      {verifiedStoreSearch && (
                        <button type="button" onClick={() => setVerifiedStoreSearch('')} aria-label="Clear shop search" className="rounded-md p-1 text-[#7A7A7E] hover:bg-[#F0F0F2]">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </label>
                    <div className="max-h-[min(60vh,520px)] overflow-y-auto overscroll-contain divide-y divide-[#E5E5E7] rounded-xl border border-[#E5E5E7] bg-white">
                      {verifiedStoreResults.length === 0 && verifiedStoreSearch.trim() ? (
                        <p className="px-4 py-8 text-center text-sm text-[#7A7A7E]">No verified shops match that search.</p>
                      ) : (
                        (verifiedStoreSearch.trim() ? verifiedStoreResults : stores).map((store) => (
                          <div key={store.business_id} className="flex min-w-0 items-center gap-2 p-3">
                            <button
                              type="button"
                              onClick={() => { setVerifiedStoresOpen(false); openStore(store.store_slug); }}
                              className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left hover:bg-[#F8F8F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141414]"
                            >
                              <StoreAvatar name={store.shop_name} icon={store.icon} size="md" />
                              <span className="min-w-0 flex-1">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="truncate text-sm font-semibold text-[#141414]">{store.shop_name}</span>
                                  <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
                                </span>
                                <span className="block truncate text-xs text-[#7A7A7E]">{store.business_type} · {store.town}, {store.county}</span>
                                <span className="mt-1 block text-[11px] font-medium text-[#52525B] tabular-nums">{store.listing_count} products</span>
                              </span>
                              <ChevronRight className="h-4 w-4 shrink-0 text-[#7A7A7E]" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void messageVerifiedStore(store)}
                              disabled={!onMessageStore}
                              aria-label={`Message ${store.shop_name}`}
                              title={`Message ${store.shop_name}`}
                              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E5E5E7] bg-[#F8F8F8] text-[#141414] transition-colors hover:bg-[#F0F0F2] disabled:opacity-40"
                            >
                              <MessageCircle className="h-4 w-4" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* ---------------- MULTI-VENDOR BAG SLIDE-OVER DRAWER ---------------- */}
      {bagOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/60 backdrop-blur-[2px]">
          <div className="w-full max-w-lg bg-[#FFFFFF] h-full flex flex-col border-l border-[#E5E7EB] shadow-2xl">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[#111827]">
                  Multi-Store Cart (<span className="font-mono tabular-nums">{totalBagCount}</span>)
                </h2>
                <p className="text-xs text-[#6B7280]">
                  Orders split per merchant with direct settlement
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBagOpen(false)}
                className="p-2 rounded-[6px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F6F6F4]"
                aria-label="Close bag"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {placedOrders ? (
                <div className="space-y-4">
                  <div className="rounded-[8px] border border-[#BBF7D0] bg-[#ECFDF5] p-4 space-y-1">
                    <p className="text-sm font-semibold text-[#0F5132]">
                      Order(s) Submitted Successfully
                    </p>
                    <p className="text-xs text-[#0F5132]">
                      Show your order code at the merchant counter or await delivery dispatch.
                    </p>
                  </div>

                  {placedOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-xs text-[#6B7280]">
                            {ord.shop_name} ·{' '}
                            {ord.fulfillment_mode === 'LOCAL_DELIVERY'
                              ? 'Local Delivery'
                              : 'Click & Collect'}
                          </p>
                          <p className="text-lg font-mono font-semibold text-[#111827] mt-0.5">
                            {ord.order_code}
                          </p>
                          <p className="text-xs text-[#6B7280] mt-1">
                            {ord.payment_status === 'STK_PENDING_VENDOR_DIRECT'
                              ? 'M-Pesa STK prompt sent directly from merchant Paybill/Till. Check your phone to enter PIN.'
                              : 'Pay merchant directly at counter or upon delivery.'}
                          </p>
                        </div>
                        <QrSvgGraphic
                          value={ord.order_code}
                          label={`Order QR ${ord.order_code}`}
                          sizePx={84}
                        />
                      </div>

                      <div className="border-t border-[#E5E7EB] pt-2.5 flex items-center justify-between text-xs">
                        <span className="text-[#6B7280] font-mono tabular-nums">
                          {ord.items.length} line(s) · Total {formatKesAmount(ord.total_kes)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(ord.order_code, 'Order code')}
                          className="inline-flex items-center gap-1 font-semibold text-[#0F5132] hover:underline"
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
                    className="w-full py-2.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-sm font-semibold"
                  >
                    Continue Shopping
                  </button>
                </div>
              ) : bagGroups.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <ShoppingBag className="w-8 h-8 text-[#6B7280] mx-auto" />
                  <p className="text-sm font-semibold text-[#111827]">Your shopping cart is empty</p>
                  <p className="text-xs text-[#6B7280]">
                    Tap the + button on any product to add it to your bag.
                  </p>
                </div>
              ) : (
                <>
                  {bagGroups.map((group) => (
                    <div
                      key={group.business_id}
                      className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-[#F6F6F4] border-b border-[#E5E7EB] flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#111827]">{group.shop_name}</span>
                        <span className="font-semibold text-[#0F5132] font-mono tabular-nums">
                          Subtotal {formatKesAmount(group.itemsSubtotalKes)}
                        </span>
                      </div>
                      <div className="divide-y divide-[#E5E7EB]">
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
                                <p className="text-sm font-semibold text-[#111827] truncate">
                                  {item.product_name}
                                </p>
                                <p className="text-xs text-[#6B7280] font-mono tabular-nums mt-0.5">
                                  {formatKesAmount(eff)} / {item.unit}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(item.business_id, item.sku_id, -1)}
                                  className="w-7 h-7 rounded-[4px] border border-[#E5E7EB] flex items-center justify-center text-[#111827] hover:bg-[#F6F6F4]"
                                  aria-label="Decrease quantity"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-8 text-center text-xs font-semibold font-mono tabular-nums">
                                  {item.qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(item.business_id, item.sku_id, 1)}
                                  className="w-7 h-7 rounded-[4px] border border-[#E5E7EB] flex items-center justify-center text-[#111827] hover:bg-[#F6F6F4]"
                                  aria-label="Increase quantity"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeCartItem(item.business_id, item.sku_id)}
                                  className="p-1.5 text-[#6B7280] hover:text-[#DC2626]"
                                  aria-label="Remove item"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {fulfillmentMode === 'LOCAL_DELIVERY' && (
                        <div className="px-4 py-2 bg-[#F6F6F4] border-t border-[#E5E7EB] text-[11px] text-[#6B7280] flex items-center justify-between font-mono tabular-nums">
                          <span>Local rider delivery</span>
                          <span>
                            {group.local_delivery_enabled
                              ? formatKesAmount(group.local_delivery_fee_kes)
                              : 'Pickup only (Click & Collect)'}
                          </span>
                        </div>
                      )}
                    </div>
                  ))}

                  <form id="mall-checkout-form" onSubmit={handleCheckoutSubmit} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-[#111827]">
                        Fulfillment Option
                      </label>
                      <div className={canUseLocalDelivery ? "grid grid-cols-2 gap-2" : "grid grid-cols-1 gap-2"}>
                        <button
                          type="button"
                          onClick={() => setFulfillmentMode('CLICK_COLLECT')}
                          className={`p-2.5 rounded-[6px] border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                            fulfillmentMode === 'CLICK_COLLECT'
                              ? 'border-[#E85D04] bg-[#E85D04] text-white'
                              : 'border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] hover:bg-[#F6F6F4]'
                          }`}
                        >
                          <Store className="w-3.5 h-3.5" />
                          Click &amp; Collect
                        </button>
                        {canUseLocalDelivery && (
                        <button
                          type="button"
                          onClick={() => setFulfillmentMode('LOCAL_DELIVERY')}
                          className={`p-2.5 rounded-[6px] border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                            fulfillmentMode === 'LOCAL_DELIVERY'
                              ? 'border-[#E85D04] bg-[#E85D04] text-white'
                              : 'border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] hover:bg-[#F6F6F4]'
                          }`}
                        >
                          <Truck className="w-3.5 h-3.5" />
                          Local Delivery
                        </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#6B7280] mb-1">
                          Your Name
                        </label>
                        <input
                          type="text"
                          value={shopperName}
                          onChange={(e) => setShopperName(e.target.value)}
                          placeholder="e.g. Wanjiku Kamau"
                          className="w-full px-3 py-2 rounded-[6px] border border-[#E5E7EB] text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#6B7280] mb-1">
                          M-Pesa Phone *
                        </label>
                        <input
                          type="tel"
                          required
                          value={shopperPhone}
                          onChange={(e) => setShopperPhone(e.target.value)}
                          placeholder="0712345678"
                          className="w-full px-3 py-2 rounded-[6px] border border-[#E5E7EB] text-sm font-mono"
                        />
                      </div>
                    </div>

                    {fulfillmentMode === 'LOCAL_DELIVERY' && (
                      <div>
                        <label className="block text-xs font-medium text-[#6B7280] mb-1">
                          Delivery Estate / Drop-off Point *
                        </label>
                        <input
                          type="text"
                          required
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          placeholder="e.g. Kilimani, Denis Pritt Rd, Apt 4B"
                          className="w-full px-3 py-2 rounded-[6px] border border-[#E5E7EB] text-sm"
                        />
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-[#111827]">
                        Direct Merchant Payment
                      </label>
                      <div className="space-y-2">
                        {bagTotals.anyStkSupported && (
                          <button
                            type="button"
                            onClick={() => setPaymentMethod('VENDOR_MPESA_STK')}
                            className={`w-full text-left p-3 rounded-[6px] border text-xs ${
                              paymentMethod === 'VENDOR_MPESA_STK'
                                ? 'border-[#0F5132] bg-[#ECFDF5] text-[#111827]'
                                : 'border-[#E5E7EB] bg-[#FFFFFF] text-[#111827]'
                            }`}
                          >
                            <p className="font-semibold">Direct Vendor M-Pesa STK Push</p>
                            <p className="text-[11px] text-[#6B7280] mt-0.5">
                              Prompt sent straight from the merchant&apos;s own Paybill/Till
                            </p>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('CASH_ON_PICKUP_DELIVERY')}
                          className={`w-full text-left p-3 rounded-[6px] border text-xs ${
                            paymentMethod === 'CASH_ON_PICKUP_DELIVERY'
                              ? 'border-[#0F5132] bg-[#ECFDF5] text-[#111827]'
                              : 'border-[#E5E7EB] bg-[#FFFFFF] text-[#111827]'
                          }`}
                        >
                          <p className="font-semibold">Pay at Shop Counter or on Delivery</p>
                          <p className="text-[11px] text-[#6B7280] mt-0.5">
                            Reserve inventory with an ORD code and settle directly with Cash or M-Pesa Till
                          </p>
                        </button>
                      </div>
                    </div>

                    {checkoutError && (
                      <div className="rounded-[6px] border border-[#DC2626]/30 bg-[#FEF2F2] px-3 py-2 text-xs text-[#DC2626]">
                        {checkoutError}
                      </div>
                    )}
                  </form>
                </>
              )}
            </div>

            {!placedOrders && bagGroups.length > 0 && (
              <div className="p-5 border-t border-[#E5E7EB] bg-[#F6F6F4] space-y-3">
                <div className="space-y-1 text-xs font-mono tabular-nums">
                  <div className="flex justify-between text-[#6B7280]">
                    <span>
                      Items Subtotal ({bagGroups.length} merchant{bagGroups.length > 1 ? 's' : ''})
                    </span>
                    <span>{formatKesAmount(bagTotals.itemsTotal)}</span>
                  </div>
                  {fulfillmentMode === 'LOCAL_DELIVERY' && (
                    <div className="flex justify-between text-[#6B7280]">
                      <span>Delivery Fees</span>
                      <span>{formatKesAmount(bagTotals.deliveryTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-semibold text-[#111827] pt-1 border-t border-[#E5E7EB]">
                    <span>Total Due to Merchants</span>
                    <span>{formatKesAmount(bagTotals.grandTotal)}</span>
                  </div>
                </div>
                <button
                  type="submit"
                  form="mall-checkout-form"
                  disabled={checkoutBusy}
                  className="w-full py-3 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-60 text-white text-sm font-semibold transition-colors min-h-[44px]"
                >
                  {checkoutBusy ? 'Submitting Order...' : 'Confirm & Generate Order Code'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- SHOPPER LOYALTY POINTS & SAVED VOUCHERS MODAL ---------------- */}
      {loyaltyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F6F6F4]">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-[#E85D04]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#111827]">
                    Shopper Loyalty Points &amp; Vouchers
                  </h3>
                  <p className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                    Balance: <strong>{loyaltyPointsTotal} pts</strong> · {savedVouchers.length}{' '}
                    claimed code(s)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLoyaltyModalOpen(false)}
                className="p-1.5 rounded-[6px] text-[#6B7280] hover:bg-[#FFFFFF]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[70vh] overflow-y-auto space-y-3">
              {savedVouchers.length === 0 ? (
                <div className="text-center py-8 space-y-2">
                  <QrCode className="w-8 h-8 text-[#6B7280] mx-auto" />
                  <p className="text-sm font-semibold text-[#111827]">No claimed vouchers yet</p>
                  <p className="text-xs text-[#6B7280]">
                    Tap Claim on any product to get a counter voucher (+50 pts) or place an order (+10 pts per item).
                  </p>
                </div>
              ) : (
                savedVouchers.map((v) => (
                  <div
                    key={v.code}
                    className="rounded-[6px] border border-[#E5E7EB] bg-[#F6F6F4] p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold text-[#0F5132]">{v.code}</p>
                      <p className="text-xs font-semibold text-[#111827] truncate">{v.product}</p>
                      <p className="text-[11px] text-[#6B7280] font-mono tabular-nums truncate">
                        {v.shopName} · {formatKesAmount(v.estTotalKes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(v.code, 'Voucher code')}
                      className="px-3 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-xs font-semibold text-[#111827] hover:bg-[#F6F6F4] shrink-0"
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

      {/* ---------------- 1-TAP CLAIM VOUCHER / MESSAGE STORE MODAL ---------------- */}
      {claimTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#0F5132]" />
                <h3 className="text-sm font-semibold text-[#111827]">
                  Direct Checkout &amp; Store Contact
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setClaimTarget(null)}
                className="p-1.5 rounded-[6px] text-[#6B7280] hover:bg-[#F6F6F4]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!issuedClaim && (
              <div className="grid grid-cols-2 border-b border-[#E5E7EB] text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setClaimTab('voucher')}
                  className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                    claimTab === 'voucher'
                      ? 'border-[#0F5132] text-[#0F5132] bg-[#ECFDF5]'
                      : 'border-transparent text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Claim POS Voucher
                </button>
                <button
                  type="button"
                  onClick={() => setClaimTab('message')}
                  className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                    claimTab === 'message'
                      ? 'border-[#0F5132] text-[#0F5132] bg-[#ECFDF5]'
                      : 'border-transparent text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  Message Store
                </button>
              </div>
            )}

            <div className="p-5">
              {issuedClaim ? (
                <div className="text-center space-y-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[#0F5132]">
                      {claimTarget.shop_name} · {claimTarget.town}
                    </p>
                    <h4 className="text-base font-semibold text-[#111827]">{claimTarget.product}</h4>
                  </div>

                  <div className="flex justify-center">
                    <QrSvgGraphic
                      value={issuedClaim.code}
                      label="Present at Shop POS Counter"
                      sizePx={148}
                    />
                  </div>

                  <div className="rounded-[6px] border border-[#E5E7EB] bg-[#F6F6F4] py-2.5 px-4 flex items-center justify-between">
                    <span className="font-mono text-lg font-semibold tracking-wider text-[#111827]">
                      {issuedClaim.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(issuedClaim.code, 'Voucher code')}
                      className="text-xs font-semibold text-[#0F5132] hover:underline inline-flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedCode === issuedClaim.code ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  <p className="text-xs text-[#6B7280] leading-relaxed">
                    Present this code at the cashier POS counter to lock in your Maze® Mall rate
                    and KRA eTIMS receipt (+50 Loyalty Points added).
                  </p>

                  <button
                    type="button"
                    onClick={() => setClaimTarget(null)}
                    className="w-full py-2.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-sm font-semibold"
                  >
                    Done
                  </button>
                </div>
              ) : claimTab === 'message' ? (
                <div className="space-y-4">
                  <div className="rounded-[6px] border border-[#E5E7EB] bg-[#F6F6F4] p-3.5 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F5132]">
                      <Store className="w-3.5 h-3.5" />
                      <span>{claimTarget.shop_name}</span>
                      <span>·</span>
                      <span>{claimTarget.town}</span>
                    </div>
                    <p className="text-sm font-semibold text-[#111827]">{claimTarget.product}</p>
                    <p className="text-xs font-medium text-[#6B7280] font-mono tabular-nums">
                      Price: {formatKesAmount(effectiveListingUnitPrice(claimTarget).effective)}
                      {claimTarget.contact_info ? ` · Store Contact: ${claimTarget.contact_info}` : ''}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#111827] mb-1">
                      Direct Store Inquiry Message
                    </label>
                    <textarea
                      rows={3}
                      value={guestInquiryText}
                      onChange={(e) => setGuestInquiryText(e.target.value)}
                      className="w-full px-3 py-2 rounded-[6px] border border-[#E5E7EB] text-sm"
                    />
                  </div>

                  <div className="space-y-2">
                    {onMessageStore && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = claimTarget;
                          setClaimTarget(null);
                          onMessageStore(target);
                        }}
                        className="w-full py-2.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-sm font-semibold flex items-center justify-center gap-2 min-h-[42px]"
                      >
                        <MessageCircle className="w-4 h-4" />
                        {isSignedIn
                          ? 'Open Encrypted Maze Chat with Store'
                          : 'Sign In & Message Store in Maze Chat'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(
                          `${guestInquiryText}${claimTarget.contact_info ? ` (Tel: ${claimTarget.contact_info})` : ''}`,
                          'Inquiry & store contact'
                        )
                      }
                      className="w-full py-2.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F6F6F4] text-[#111827] text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy Inquiry &amp; Store Contact
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const slug =
                          claimTarget.store_slug ||
                          storeByUid.get(claimTarget.vendor_uid)?.store_slug ||
                          claimTarget.vendor_uid;
                        setClaimTarget(null);
                        openStore(slug);
                      }}
                      className="w-full py-2 rounded-[6px] text-xs font-semibold text-[#0F5132] hover:bg-[#ECFDF5]"
                    >
                      Visit Store Mini-Page (/store/...)
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleClaimVoucher} className="space-y-4">
                  <div className="rounded-[6px] border border-[#E5E7EB] bg-[#F6F6F4] p-3 space-y-1">
                    <p className="text-xs font-semibold text-[#0F5132]">{claimTarget.shop_name}</p>
                    <p className="text-sm font-semibold text-[#111827]">{claimTarget.product}</p>
                    <div className="pt-1">
                      <PromoPriceDisplay
                        hasDeal={effectiveListingUnitPrice(claimTarget).hasDeal}
                        effective={effectiveListingUnitPrice(claimTarget).effective}
                        regular={effectiveListingUnitPrice(claimTarget).regular}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#111827] mb-1">
                      Your Name
                    </label>
                    <input
                      type="text"
                      value={claimName}
                      onChange={(e) => setClaimName(e.target.value)}
                      placeholder="Optional name for cashier lookup"
                      className="w-full px-3 py-2 rounded-[6px] border border-[#E5E7EB] text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#111827] mb-1">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={claimPhone}
                      onChange={(e) => setClaimPhone(e.target.value)}
                      placeholder="07XXXXXXXX"
                      className="w-full px-3 py-2 rounded-[6px] border border-[#E5E7EB] text-sm font-mono"
                    />
                  </div>

                  {claimError && (
                    <div className="rounded-[6px] border border-[#DC2626]/30 bg-[#FEF2F2] px-3 py-2 text-xs text-[#DC2626]">
                      {claimError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={claimBusy}
                    className="w-full py-2.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-60 text-white text-sm font-semibold min-h-[42px]"
                  >
                    {claimBusy ? 'Issuing Voucher...' : 'Generate In-Store CLM Code'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
