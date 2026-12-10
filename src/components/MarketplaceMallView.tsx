import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BadgeCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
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
import { getProductVisual } from '../lib/productVisuals.ts';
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
import { resolveProductThumbnailUrl } from './ProductThumbnail.tsx';
import { StoreAvatar } from './StoreIconPicker.tsx';
import { useScrollCollapse } from '../hooks/useScrollCollapse.ts';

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
  return `KES ${Math.round(Number(val || 0)).toLocaleString()}`;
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
  savedAmount: number;
}> = ({ hasDeal, effective, regular, savedAmount }) => {
  if (!hasDeal) {
    return (
      <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
        <span className="text-sm sm:text-base font-bold text-[#0F172A]">
          {formatKesAmount(effective)}
        </span>
      </div>
    );
  }
  return (
    <div className="space-y-1 font-mono tabular-nums">
      <div className="flex flex-wrap items-baseline gap-1.5">
        <span className="text-sm sm:text-base font-extrabold text-[#E85D04]">
          {formatKesAmount(effective)}
        </span>
        {regular > effective && (
          <span className="text-[11px] sm:text-xs text-[#94A3B8] line-through font-normal">
            {formatKesAmount(regular)}
          </span>
        )}
      </div>
      {savedAmount > 0 && (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded-[5px] bg-[#ECFDF5] border border-[#BBF7D0] text-[#15803D] text-[10px] font-sans font-bold">
          Save {formatKesAmount(savedAmount)}
        </span>
      )}
    </div>
  );
};

function getStockPillBadge(listing: VendorListing, hasDeal: boolean): {
  label: string;
  className: string;
} {
  if (Number(listing.units_remaining ?? 0) <= 0) {
    return {
      label: 'Out of Stock',
      className: 'bg-[#475569] text-white',
    };
  }
  if (listing.units_remaining > 0 && listing.units_remaining <= 5) {
    return {
      label: 'Few Left',
      className: 'bg-[#EA580C] text-white',
    };
  }
  if (hasDeal) {
    return {
      label: 'In Stock',
      className: 'bg-[#15803D] text-white',
    };
  }
  return {
    label: 'In Stock',
    className: 'bg-[#15803D] text-white',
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
  onQuickAdd: () => void;
}> = ({ imageUrl, title, category, hasDeal, promoLabel, discountPct, stockBadge, onQuickAdd }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const resolved = resolveProductThumbnailUrl({ product: title, imageUrl: imageUrl || undefined });
  const visual = getProductVisual(title, category);
  const topLeftDealLabel =
    promoLabel && promoLabel.trim().length > 0 && promoLabel.trim().length <= 18
      ? promoLabel.trim()
      : "Today's Deal";

  return (
    <div className="relative h-28 sm:h-auto sm:aspect-square w-full bg-[#FCFBF8] p-1.5 sm:p-3 border-b border-[#EFECE6] flex items-center justify-center overflow-hidden">
      {hasDeal ? (
        <span className="absolute top-1.5 left-1.5 sm:top-2 sm:left-2 z-10 px-2 py-0.5 rounded-full bg-[#DC2626] text-white text-[10.5px] font-sans font-bold tracking-normal leading-tight shadow-xs max-w-[65%] truncate">
          {topLeftDealLabel}
        </span>
      ) : (
        <span
          className={`absolute top-1.5 left-1.5 sm:top-2 sm:left-2 z-10 px-2.5 py-0.5 rounded-full text-[10.5px] font-sans font-semibold tracking-normal leading-tight shadow-xs ${stockBadge.className}`}
        >
          {stockBadge.label}
        </span>
      )}

      {hasDeal && discountPct > 0 && (
        <span className="absolute top-1.5 right-1.5 sm:top-2 sm:right-2 z-10 px-2 py-0.5 rounded-full bg-[#E85D04] text-white text-[10px] font-sans font-bold tabular-nums shadow-xs">
          {discountPct}% off
        </span>
      )}

      {resolved && !imgFailed ? (
        <img
          src={resolved}
          alt={title}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
          className="crisp-studio-img w-full h-full object-contain"
        />
      ) : (
        <div className="w-full h-full rounded-[8px] bg-[#FAF5EE] border border-[#EDE5D8] flex flex-col items-center justify-center p-2 sm:p-4 text-center">
          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-[#FFFFFF] border border-[#E5E7EB] flex items-center justify-center text-[#0F5132] shadow-xs">
            <ShoppingBag className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />
          </div>
          <span className="mt-1 sm:mt-2 text-[10px] sm:text-xs font-medium text-[#6B7280] line-clamp-1 max-w-[16ch]">
            {category || visual.label || 'Kenyan Merchant'}
          </span>
        </div>
      )}

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onQuickAdd();
        }}
        aria-label={`Quick add ${title} to cart`}
        title="Quick add to cart"
        className="absolute bottom-1.5 right-1.5 sm:bottom-2.5 sm:right-2.5 z-10 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#E85D04] hover:bg-[#C2410C] text-white flex items-center justify-center transition-transform hover:scale-105 shadow-md"
      >
        <Plus className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={2.5} />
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
  const mallBannerCollapsed = useScrollCollapse({ threshold: 48 });

  // Search & Filter states
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [activeAisleId, setActiveAisleId] = useState<string | null>(null);
  const [selectedCounty, setSelectedCounty] = useState('All');
  const [selectedTown, setSelectedTown] = useState('');
  const [dealsOnly, setDealsOnly] = useState(false);
  const [promoBrowseExpanded, setPromoBrowseExpanded] = useState(false);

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

  const totalBagCount = useMemo(
    () => cart.reduce((sum, item) => sum + (item.qty >= 1 ? Math.round(item.qty) : 1), 0),
    [cart]
  );

  const bagTotals = useMemo(() => {
    const itemsTotal = bagGroups.reduce((sum, g) => sum + g.itemsSubtotalKes, 0);
    const deliveryTotal =
      fulfillmentMode === 'LOCAL_DELIVERY'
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
  }, [bagGroups, fulfillmentMode]);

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
          imageUrl: topFlash?.image_url || MALL_CAMPAIGN_BANNERS.flash,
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
          imageUrl: stores[0]?.banner_image_url || MALL_CAMPAIGN_BANNERS.bundles,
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

  const renderInlineRowAdBanner = (rowIdx: number, adPool: SponsoredAd[]) => {
    const themePalettes = [
      {
        bg: 'bg-gradient-to-r from-[#0284C7] via-[#0EA5E9] to-[#0369A1]',
        cta: 'bg-[#FFFFFF] text-[#0369A1] hover:bg-[#F0F9FF]',
        pill: 'bg-[#DC2626] text-white',
      },
      {
        bg: 'bg-gradient-to-r from-[#0D9488] via-[#14B8A6] to-[#0F5132]',
        cta: 'bg-[#FFFFFF] text-[#0F5132] hover:bg-[#ECFDF5]',
        pill: 'bg-[#F59E0B] text-[#0F172A]',
      },
      {
        bg: 'bg-gradient-to-r from-[#E85D04] via-[#EA580C] to-[#C2410C]',
        cta: 'bg-[#FFFFFF] text-[#C2410C] hover:bg-[#FFF7ED]',
        pill: 'bg-[#111827] text-white',
      },
      {
        bg: 'bg-gradient-to-r from-[#0F5132] via-[#15803D] to-[#166534]',
        cta: 'bg-[#FFFFFF] text-[#0F5132] hover:bg-[#ECFDF5]',
        pill: 'bg-[#F59E0B] text-[#0F172A]',
      },
    ];
    const theme = themePalettes[rowIdx % themePalettes.length];

    if (adPool.length > 0) {
      const ad = adPool[rowIdx % adPool.length];
      const matchedStore = stores.find(
        (s) => s.business_id === ad.owner_uid || s.shop_name === ad.sponsor
      );
      const savings = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
      const imgUrl = resolveAdBannerImage(
        ad.title,
        ad.description,
        ad.image_url || matchedStore?.banner_image_url
      );
      return (
        <div
          key={`row-ad-${ad.id}-${rowIdx}`}
          className={`rounded-[12px] ${theme.bg} text-white px-4 py-3.5 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 shadow-sm overflow-hidden`}
        >
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-[10px] overflow-hidden bg-white p-1 shrink-0 shadow-xs">
              <img
                src={imgUrl}
                alt={ad.title}
                referrerPolicy="no-referrer"
                className="crisp-studio-img w-full h-full object-cover rounded-[7px]"
              />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-sans font-bold uppercase tracking-wide ${theme.pill}`}>
                  {ad.promo_badge || (savings.hasDiscount ? `Save ${savings.discountPct}%` : 'Sponsored Offer')}
                </span>
                <span className="text-[11px] font-semibold text-white/90 truncate">
                  {ad.shop_name || ad.sponsor}
                  {ad.county ? ` · ${ad.county}` : ''}
                </span>
              </div>
              <h3 className="text-sm sm:text-base font-extrabold leading-snug text-white line-clamp-1">
                {ad.title}
              </h3>
              <p className="text-xs text-white/90 line-clamp-1">{ad.description}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {savings.hasPromo && (
              <div className="px-2.5 py-1 rounded-[8px] bg-black/20 font-mono tabular-nums flex items-baseline gap-1.5">
                <span className="text-sm font-extrabold text-white">
                  {formatKesAmount(savings.current)}
                </span>
                {savings.hasDiscount && (
                  <span className="text-[11px] text-white/75 line-through">
                    {formatKesAmount(savings.original)}
                  </span>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                if (matchedStore) openStore(matchedStore.store_slug);
                else {
                  setDealsOnly(true);
                  setQuery(ad.sponsor || '');
                }
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-extrabold whitespace-nowrap shadow-xs transition-colors ${theme.cta}`}
            >
              <span>Shop Offer</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      );
    }

    const dealPool = flashDeals.length > 0 ? flashDeals : [];
    const deal = dealPool.length > 0 ? dealPool[rowIdx % dealPool.length] : null;
    const store = !deal && stores.length > 0 ? stores[rowIdx % stores.length] : null;
    if (!deal && !store) return null;

    if (deal) {
      const pr = effectiveListingUnitPrice(deal);
      const slug = deal.store_slug || storeByUid.get(deal.vendor_uid)?.store_slug || deal.vendor_uid;
      const imgUrl = resolveAdBannerImage(deal.product, deal.category, deal.image_url);
      return (
        <div
          key={`row-deal-${deal.id}-${rowIdx}`}
          className={`rounded-[12px] ${theme.bg} text-white px-4 py-3.5 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 shadow-sm overflow-hidden`}
        >
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-[10px] overflow-hidden bg-white p-1 shrink-0 shadow-xs">
              <img
                src={imgUrl}
                alt={deal.product}
                referrerPolicy="no-referrer"
                className="crisp-studio-img w-full h-full object-contain rounded-[7px]"
              />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-sans font-bold uppercase tracking-wide ${theme.pill}`}>
                  {pr.discountPct > 0 ? `${pr.discountPct}% Off Deal` : (deal.promo_label || 'Store Offer')}
                </span>
                <span className="text-[11px] font-semibold text-white/90 truncate">
                  {deal.shop_name} · {deal.town}
                </span>
              </div>
              <h3 className="text-sm sm:text-base font-extrabold leading-snug text-white line-clamp-1">
                {deal.product}
              </h3>
              <p className="text-xs text-white/90 line-clamp-1">
                Direct merchant offer · Click &amp; Collect or Local Delivery
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="px-2.5 py-1 rounded-[8px] bg-black/20 font-mono tabular-nums flex items-baseline gap-1.5">
              <span className="text-sm font-extrabold text-white">
                {formatKesAmount(pr.effective)}
              </span>
              {pr.regular > pr.effective && (
                <span className="text-[11px] text-white/75 line-through">
                  {formatKesAmount(pr.regular)}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => openStore(slug)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-extrabold whitespace-nowrap shadow-xs transition-colors ${theme.cta}`}
            >
              <span>Visit Shop</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      );
    }

    if (store) {
      return (
        <div
          key={`row-store-${store.business_id}-${rowIdx}`}
          className={`rounded-[12px] ${theme.bg} text-white px-4 py-3.5 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 shadow-sm overflow-hidden`}
        >
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <StoreAvatar name={store.shop_name} icon={store.icon} size="md" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-sans font-bold uppercase tracking-wide ${theme.pill}`}>
                Verified Merchant Showcase
              </span>
              <h3 className="text-sm sm:text-base font-extrabold leading-snug text-white truncate">
                {store.shop_name} · {store.town}
              </h3>
              <p className="text-xs text-white/90 truncate">
                {store.business_type} · {store.listing_count} live catalog items
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openStore(store.store_slug)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-extrabold whitespace-nowrap shadow-xs transition-colors shrink-0 ${theme.cta}`}
          >
            <span>Open Storefront</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="min-h-screen bg-[#FBF9F5] text-[#0F172A]">
      {/* ---------------- (a) TOP UTILITY & DISCOVERY BAR (Naivas / Quickmart Supermarket Aesthetic) ---------------- */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#E2E8F0] shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        {/* Top Slim Supermarket Utility Strip — deep forest green */}
        <div
          className={`bg-[#0D4A2E] text-white text-[11px] sm:text-xs transition-all duration-200 overflow-hidden md:overflow-visible ${
            mallBannerCollapsed
              ? 'max-h-0 opacity-0 md:max-h-24 md:opacity-100'
              : 'max-h-32 opacity-100'
          }`}
        >
          <div className="max-w-[1320px] mx-auto px-3 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              {/* Click & Collect / Local Delivery Toggle */}
              <div
                role="group"
                aria-label="Fulfillment Mode"
                className="inline-flex items-center rounded-[7px] bg-[#093621] p-0.5 border border-[#196E47]"
              >
                <button
                  type="button"
                  onClick={() => setFulfillmentMode('CLICK_COLLECT')}
                  className={`px-2.5 py-0.5 rounded-[5px] font-semibold transition-colors ${
                    fulfillmentMode === 'CLICK_COLLECT'
                      ? 'bg-[#E85D04] text-white shadow-xs'
                      : 'text-emerald-100/85 hover:text-white'
                  }`}
                >
                  Click &amp; Collect
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillmentMode('LOCAL_DELIVERY')}
                  className={`px-2.5 py-0.5 rounded-[5px] font-semibold transition-colors ${
                    fulfillmentMode === 'LOCAL_DELIVERY'
                      ? 'bg-[#E85D04] text-white shadow-xs'
                      : 'text-emerald-100/85 hover:text-white'
                  }`}
                >
                  Local Delivery
                </button>
              </div>

              {/* Town / County Location Selector */}
              <div className="inline-flex items-center gap-1.5 text-emerald-50">
                <MapPin className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                <select
                  aria-label="Select County"
                  value={selectedCounty}
                  onChange={(e) => {
                    setSelectedCounty(e.target.value);
                    setSelectedTown('');
                    if (activeStoreSlug) exitStoreToMall();
                  }}
                  className="bg-transparent text-white font-semibold focus:outline-none cursor-pointer pr-1"
                >
                  <option value="All" className="text-[#0F172A]">
                    All 47 Counties
                  </option>
                  {Array.from(new Set([...counties, ...KENYA_COUNTIES.map((k) => k.name)])).map(
                    (c) => (
                      <option key={c} value={c} className="text-[#0F172A]">
                        {c}
                      </option>
                    )
                  )}
                </select>
                {selectedCounty !== 'All' && townOptions.length > 0 && (
                  <select
                    aria-label="Select Town"
                    value={selectedTown}
                    onChange={(e) => {
                      setSelectedTown(e.target.value);
                      if (activeStoreSlug) exitStoreToMall();
                    }}
                    className="bg-transparent text-[#FDE68A] font-semibold focus:outline-none cursor-pointer"
                  >
                    <option value="" className="text-[#0F172A]">
                      All Towns
                    </option>
                    {townOptions.map((t) => (
                      <option key={t} value={t} className="text-[#0F172A]">
                        {t}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-4">
              {onOpenDownloads && (
                <button
                  type="button"
                  onClick={onOpenDownloads}
                  className="inline-flex items-center gap-1 text-emerald-100 hover:text-white font-medium transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#FDE68A]" />
                  <span className="hidden xs:inline">Get App</span>
                </button>
              )}
              {onOpenLogin && (
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="inline-flex items-center gap-1 text-emerald-50 hover:text-white font-semibold transition-colors"
                >
                  <User className="w-3.5 h-3.5 text-emerald-200" />
                  <span className="max-w-[90px] truncate">
                    {isSignedIn && shopperUsername ? `@${shopperUsername}` : 'Sign In'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPlacedOrders(null);
                  setBagOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[5px] bg-[#E85D04] hover:bg-[#C2410C] text-white font-semibold font-mono tabular-nums transition-colors"
              >
                <ShoppingBag className="w-3 h-3" />
                <span>Cart ({totalBagCount})</span>
              </button>
            </div>
          </div>
        </div>

        {/* Main Header: Brand Row (collapses on mobile scroll-down) + Always-Pinned Search Bar */}
        <div className="max-w-[1320px] mx-auto px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap md:flex-nowrap items-center justify-between gap-2 sm:gap-5">
          <div
            className={`flex items-center justify-between w-full md:w-auto gap-2 shrink-0 transition-all duration-200 overflow-hidden md:overflow-visible ${
              mallBannerCollapsed
                ? 'max-h-0 opacity-0 md:max-h-20 md:opacity-100'
                : 'max-h-20 opacity-100'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="p-2 -ml-0.5 rounded-[8px] border border-[#E2E8F0] text-[#0F172A] hover:bg-[#F5F5F4] transition-colors shrink-0"
                  title="Back to Maze App"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={exitStoreToMall}
                className="flex items-center gap-2.5 text-left min-w-0"
              >
                <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-[9px] bg-[#0F5132] text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Store className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="leading-none min-w-0">
                  <span className="text-base sm:text-xl font-extrabold tracking-tight text-[#0F172A] block truncate">
                    Maze<span className="text-[#0F5132]">®</span>{' '}
                    <span className="text-[#E85D04]">Mall</span>
                  </span>
                  <span className="hidden sm:block text-[11px] font-semibold text-[#64748B] mt-0.5">
                    Verified Kenyan Stores &amp; Supermarkets
                  </span>
                </div>
              </button>
            </div>

            <div className="flex md:hidden items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setLoyaltyModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold min-h-[36px]"
              >
                <Award className="w-3.5 h-3.5 text-[#E85D04] shrink-0" />
                <span className="font-mono tabular-nums font-semibold">
                  {savedVouchers.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlacedOrders(null);
                  setBagOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] bg-[#E85D04] text-white text-xs font-semibold min-h-[36px] font-mono tabular-nums"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span className="px-1.5 py-0.5 rounded-[4px] bg-[#FFFFFF] text-[#E85D04] text-[10px] font-bold leading-none">
                  {totalBagCount}
                </span>
              </button>
            </div>
          </div>

          <div className="w-full md:flex-1 max-w-2xl flex items-center gap-1.5 min-w-0">
            <div className="relative flex items-center flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 pointer-events-none" />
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
                placeholder="Search products, services, promos, or stores..."
                className="w-full pl-10 pr-[5.75rem] py-2 rounded-[9px] border border-[#CBD5E1] bg-[#F8FAFC] focus:bg-[#FFFFFF] text-sm text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:border-[#0F5132] min-h-[42px] transition-colors"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-[4.35rem] p-1.5 rounded-[5px] text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60 transition-colors"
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
                className="absolute right-1.5 px-3.5 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold min-h-[32px] whitespace-nowrap shrink-0 transition-colors"
              >
                Find
              </button>
            </div>
            {mallBannerCollapsed && (
              <button
                type="button"
                onClick={() => {
                  setPlacedOrders(null);
                  setBagOpen(true);
                }}
                aria-label="Open Bag"
                className="md:hidden inline-flex items-center gap-1 px-2.5 min-h-[42px] rounded-[8px] bg-[#E85D04] text-white text-xs font-semibold font-mono tabular-nums shrink-0"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>{totalBagCount}</span>
              </button>
            )}
          </div>

          <div className="hidden md:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLoyaltyModalOpen(true)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] text-xs font-semibold transition-colors min-h-[42px]"
            >
              <Award className="w-4 h-4 text-[#E85D04] shrink-0" />
              <span>Vouchers:</span>
              <span className="font-mono tabular-nums font-bold">
                {savedVouchers.length} ({loyaltyPointsTotal} pts)
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPlacedOrders(null);
                setBagOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[#E85D04] hover:bg-[#C2410C] text-white text-xs sm:text-sm font-bold transition-colors min-h-[42px] font-mono tabular-nums shadow-xs"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>Bag</span>
              <span className="px-1.5 py-0.5 rounded-[5px] bg-[#FFFFFF] text-[#E85D04] text-[11px] font-bold leading-none">
                {totalBagCount}
              </span>
            </button>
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
                  {storeDetail.banner_image_url && (
                    <div className="h-44 sm:h-52 w-full bg-[#F6F6F4] overflow-hidden border-b border-[#E5E7EB]">
                      <img
                        src={storeDetail.banner_image_url}
                        alt={storeDetail.shop_name}
                        referrerPolicy="no-referrer"
                        className="crisp-studio-img w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
                    <div className="flex items-start gap-4 min-w-0">
                      <StoreAvatar name={storeDetail.shop_name} icon={storeDetail.icon} size="lg" />
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F5132]">
                          <BadgeCheck className="w-4 h-4" />
                          <span>Verified Merchant</span>
                          <span className="text-[#6B7280]">·</span>
                          <span className="text-[#6B7280]">
                            {storeDetail.town}, {storeDetail.county}
                          </span>
                        </div>
                        <h1 className="text-2xl sm:text-3xl font-semibold text-[#111827] tracking-tight mt-1">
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

                <div className="space-y-3 sm:space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base sm:text-lg font-semibold text-[#111827]">Store Catalog</h2>
                    <span className="text-xs font-semibold text-[#6B7280] font-mono tabular-nums">
                      {storeListings.length} items available
                    </span>
                  </div>

                  {storeListings.length === 0 ? (
                    <div className="rounded-[10px] border border-[#E5E7EB] bg-[#FFFFFF] p-10 text-center text-sm text-[#6B7280]">
                      This merchant has not published catalog items yet.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {chunkMallRows(storeListings, 6).map((rowItems, rowIdx, allRows) => (
                        <React.Fragment key={`store-row-${rowIdx}`}>
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-4">
                            {rowItems.map((item) => {
                              const pr = effectiveListingUnitPrice(item);
                              const stockBadge = getStockPillBadge(item, pr.hasDeal);
                              return (
                                <article
                                  key={item.id}
                                  className="group rounded-[12px] border border-[#EDE8DF] bg-[#FFFFFF] overflow-hidden flex flex-col justify-between transition-all hover:border-[#0F5132] hover:shadow-sm"
                                >
                                  <div>
                                    <ProductCardMedia
                                      imageUrl={item.image_url}
                                      title={item.product}
                                      category={item.category}
                                      hasDeal={pr.hasDeal}
                                      promoLabel={item.promo_label}
                                      discountPct={pr.discountPct}
                                      stockBadge={stockBadge}
                                      onQuickAdd={() => handleAddToBag(item)}
                                    />
                                    <div className="p-2.5 sm:p-3 space-y-1.5">
                                      <PromoPriceDisplay
                                        hasDeal={pr.hasDeal}
                                        effective={pr.effective}
                                        regular={pr.regular}
                                        savedAmount={pr.savedAmount}
                                      />
                                      <h3 className="text-xs sm:text-sm font-semibold text-[#111827] line-clamp-2 min-h-[2rem] sm:min-h-[2.5rem] leading-snug">
                                        {item.product}
                                      </h3>
                                      <div className="flex items-center justify-between gap-1.5">
                                        <div className="flex items-center gap-1 text-[10px] sm:text-xs text-[#6B7280] truncate min-w-0">
                                          <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#0F5132] shrink-0" />
                                          <span className="font-medium text-[#111827] truncate">
                                            {storeDetail.shop_name}
                                          </span>
                                        </div>
                                        {pr.hasDeal && (
                                          <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-sans font-semibold shrink-0 ${stockBadge.className}`}>
                                            {stockBadge.label}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="px-2.5 pb-2.5 sm:px-3 sm:pb-3">
                                    <button
                                      type="button"
                                      onClick={() => openClaimModal(item, 'voucher')}
                                      className="w-full py-1.5 px-2 sm:py-2 sm:px-3 rounded-[8px] border border-[#D1FAE5] bg-[#ECFDF5] hover:bg-[#0F5132] hover:border-[#0F5132] hover:text-white text-[#0F5132] text-xs font-semibold transition-colors min-h-[32px] sm:min-h-[36px] truncate"
                                    >
                                      Message
                                    </button>
                                  </div>
                                </article>
                              );
                            })}
                          </div>
                          {rowIdx < allRows.length - 1 &&
                            renderInlineRowAdBanner(rowIdx, storeAds.length > 0 ? storeAds : ads)}
                        </React.Fragment>
                      ))}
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

                {/* Quick Category Buttons + Deals Filter Strip */}
                <section className="flex flex-wrap items-center justify-between gap-2 border-y border-[#E5E7EB] py-3">
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 max-w-full">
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
                          className={`px-3.5 py-1.5 rounded-[7px] border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                            active
                              ? 'bg-[#0F5132] border-[#0F5132] text-white shadow-xs'
                              : 'bg-[#FFFFFF] border-[#E5E7EB] text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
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
                    className={`px-3.5 py-1.5 rounded-[7px] border text-xs font-bold inline-flex items-center gap-1.5 transition-colors min-h-[34px] shrink-0 whitespace-nowrap ${
                      dealsOnly
                        ? 'bg-[#DC2626] border-[#DC2626] text-white shadow-xs'
                        : 'bg-[#FFFFFF] border-[#DC2626] text-[#DC2626] hover:bg-[#FEF2F2]'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5" />
                    {dealsOnly ? 'Showing Flash Deals Only' : 'Filter Promo Deals'}
                  </button>
                </section>

                {/* Flash Deals Highlight Showcase Band (Vivid Kenyan Retail Red Showcase) */}
                {flashDeals.length > 0 && (
                  <section
                    id="mall-flash-strip"
                    className="rounded-[14px] bg-gradient-to-r from-[#DC2626] via-[#E11D48] to-[#B91C1C] p-4 sm:p-5 space-y-3 sm:space-y-4 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                          Flash Deals &amp; Price Drops
                        </h2>
                        <span className="px-2.5 py-0.5 rounded-full bg-white/20 text-white text-xs font-bold font-mono tabular-nums">
                          {flashDeals.length} active
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDealsOnly(true);
                          document.getElementById('mall-catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
                        }}
                        className="px-3.5 py-1.5 rounded-full bg-white text-[#DC2626] hover:bg-[#FFF1F2] text-xs font-extrabold whitespace-nowrap shadow-xs transition-colors"
                      >
                        See More Deals
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-4">
                      {flashDeals.slice(0, 12).map((deal) => {
                        const pr = effectiveListingUnitPrice(deal);
                        const stockBadge = getStockPillBadge(deal, true);
                        const storeSlug =
                          deal.store_slug ||
                          storeByUid.get(deal.vendor_uid)?.store_slug ||
                          deal.vendor_uid;
                        return (
                          <article
                            key={`deal_${deal.id}`}
                            className="group rounded-[12px] border border-white/80 bg-[#FFFFFF] overflow-hidden flex flex-col justify-between transition-transform hover:-translate-y-0.5 shadow-sm"
                          >
                            <div>
                              <ProductCardMedia
                                imageUrl={deal.image_url}
                                title={deal.product}
                                category={deal.category}
                                hasDeal={pr.hasDeal}
                                promoLabel={deal.promo_label}
                                discountPct={pr.discountPct}
                                stockBadge={stockBadge}
                                onQuickAdd={() => handleAddToBag(deal)}
                              />
                              <div className="p-2.5 sm:p-3 space-y-1.5">
                                <PromoPriceDisplay
                                  hasDeal={pr.hasDeal}
                                  effective={pr.effective}
                                  regular={pr.regular}
                                  savedAmount={pr.savedAmount}
                                />
                                <h3 className="text-xs sm:text-sm font-semibold text-[#0F172A] line-clamp-2 min-h-[2rem] sm:min-h-[2.5rem] leading-snug">
                                  {deal.product}
                                </h3>
                                <div className="flex items-center justify-between gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openStore(storeSlug)}
                                    className="flex items-center gap-1 text-[10px] sm:text-xs text-[#64748B] hover:text-[#0F5132] truncate text-left min-w-0"
                                  >
                                    <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#0F5132] shrink-0" />
                                    <span className="font-semibold text-[#0F172A] truncate">
                                      {deal.shop_name}
                                    </span>
                                  </button>
                                  <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-sans font-semibold shrink-0 ${stockBadge.className}`}>
                                    {stockBadge.label}
                                  </span>
                                </div>
                              </div>
                            </div>
                            <div className="px-2.5 pb-2.5 sm:px-3 sm:pb-3">
                              <button
                                type="button"
                                onClick={() => openClaimModal(deal, 'voucher')}
                                className="w-full py-1.5 px-2 sm:py-2 sm:px-3 rounded-[8px] border border-[#D1FAE5] bg-[#ECFDF5] hover:bg-[#0F5132] hover:border-[#0F5132] hover:text-white text-[#0F5132] text-xs font-semibold transition-colors min-h-[32px] sm:min-h-[36px] truncate"
                              >
                                Message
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

            {/* ---------------- (d) PRODUCT & SERVICE CATALOG GRID ---------------- */}
            <section id="mall-catalog-grid" className="space-y-3 sm:space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2 sm:gap-4">
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-[#0F172A]">
                    {query.trim()
                      ? `Matching Products & Services for "${query.trim()}"`
                      : dealsOnly
                        ? 'Discounted Store Offers'
                        : 'Merchant Catalog'}
                  </h2>
                  <p className="text-[11px] sm:text-xs text-[#64748B] mt-0.5">
                    Tap + to add to bag or Message to claim an in-store voucher
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#64748B] font-mono tabular-nums shrink-0">
                  {listings.length} items
                </span>
              </div>

              {loading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-4">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
                    <div
                      key={n}
                      className="rounded-[12px] border border-[#EDE8DF] bg-[#FFFFFF] h-56 sm:h-72"
                    />
                  ))}
                </div>
              ) : error ? (
                <div className="rounded-[12px] border border-[#DC2626]/30 bg-[#FFFFFF] p-8 text-center space-y-3">
                  <p className="text-sm font-semibold text-[#DC2626]">{error}</p>
                  <button
                    type="button"
                    onClick={() => void loadDirectory()}
                    className="px-4 py-2 rounded-[7px] bg-[#0F5132] text-white text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : listings.length === 0 ? (
                <div className="rounded-[12px] border border-[#EDE8DF] bg-[#FFFFFF] p-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-[#0F172A]">No matching products or services found</p>
                  <p className="text-xs text-[#64748B]">
                    Try clearing your search, county, aisle, or Promo Deals filter.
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
                    className="mt-2 px-4 py-2 rounded-[7px] bg-[#E85D04] text-white text-xs font-semibold"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {chunkMallRows(listings, 6).map((rowItems, rowIdx, allRows) => (
                    <React.Fragment key={`mall-row-${rowIdx}`}>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-4">
                        {rowItems.map((item) => {
                          const pr = effectiveListingUnitPrice(item);
                          const stockBadge = getStockPillBadge(item, pr.hasDeal);
                          const storeSlug =
                            item.store_slug ||
                            storeByUid.get(item.vendor_uid)?.store_slug ||
                            item.vendor_uid;
                          return (
                            <article
                              key={item.id}
                              className="group rounded-[12px] border border-[#EDE8DF] bg-[#FFFFFF] overflow-hidden flex flex-col justify-between transition-all hover:border-[#0F5132] hover:shadow-sm"
                            >
                              <div>
                                <ProductCardMedia
                                  imageUrl={item.image_url}
                                  title={item.product}
                                  category={item.category}
                                  hasDeal={pr.hasDeal}
                                  promoLabel={item.promo_label}
                                  discountPct={pr.discountPct}
                                  stockBadge={stockBadge}
                                  onQuickAdd={() => handleAddToBag(item)}
                                />
                                <div className="p-2.5 sm:p-3 space-y-1.5">
                                  <PromoPriceDisplay
                                    hasDeal={pr.hasDeal}
                                    effective={pr.effective}
                                    regular={pr.regular}
                                    savedAmount={pr.savedAmount}
                                  />
                                  <h3 className="text-xs sm:text-sm font-semibold text-[#0F172A] line-clamp-2 min-h-[2rem] sm:min-h-[2.5rem] leading-snug">
                                    {item.product}
                                  </h3>
                                  <div className="flex items-center justify-between gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openStore(storeSlug)}
                                      className="flex items-center gap-1 text-[10px] sm:text-xs text-[#64748B] hover:text-[#0F5132] truncate text-left min-w-0"
                                    >
                                      <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#0F5132] shrink-0" />
                                      <span className="font-semibold text-[#0F172A] truncate">
                                        {item.shop_name}
                                      </span>
                                    </button>
                                    {pr.hasDeal && (
                                      <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-sans font-semibold shrink-0 ${stockBadge.className}`}>
                                        {stockBadge.label}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className="px-2.5 pb-2.5 sm:px-3 sm:pb-3">
                                <button
                                  type="button"
                                  onClick={() => openClaimModal(item, 'voucher')}
                                  className="w-full py-1.5 px-2 sm:py-2 sm:px-3 rounded-[8px] border border-[#D1FAE5] bg-[#ECFDF5] hover:bg-[#0F5132] hover:border-[#0F5132] hover:text-white text-[#0F5132] text-xs font-semibold transition-colors min-h-[32px] sm:min-h-[36px] truncate"
                                >
                                  Message
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                      {(rowIdx < allRows.length - 1 || (allRows.length === 1 && ads.length > 0)) &&
                        renderInlineRowAdBanner(rowIdx, ads)}
                    </React.Fragment>
                  ))}
                </div>
              )}
            </section>

            {/* Verified Kenyan Stores Directory */}
            {stores.length > 0 && (
              <section id="mall-stores-directory" className="space-y-4 pt-5 border-t border-[#EAE4DA]">
                <div className="flex items-baseline justify-between gap-4">
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-[#0F172A]">
                      Verified Storefronts
                    </h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Open a store shelf for M-Pesa Till &amp; pickup hours
                    </p>
                  </div>
                  <span className="text-xs font-bold text-[#0F5132] font-mono tabular-nums">
                    {stores.length} shops
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {stores.slice(0, 9).map((st, stIdx) => {
                    const stCardTint = [
                      'bg-[#FFFFFF] border-[#E6DFD3] hover:border-[#0F5132]',
                      'bg-[#F8FDF9] border-[#CBEBD8] hover:border-[#15803D]',
                      'bg-[#FFFDF8] border-[#FDE2C8] hover:border-[#E85D04]',
                    ][stIdx % 3];
                    return (
                      <button
                        key={st.business_id}
                        type="button"
                        onClick={() => openStore(st.store_slug)}
                        className={`text-left rounded-[12px] border p-4 hover:shadow-sm transition-all flex items-start gap-3.5 ${stCardTint}`}
                      >
                        <StoreAvatar name={st.shop_name} icon={st.icon} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <h3 className="text-sm font-bold text-[#0F172A] truncate">
                              {st.shop_name}
                            </h3>
                            <BadgeCheck className="w-3.5 h-3.5 text-[#0F5132] shrink-0" />
                          </div>
                          <p className="text-xs text-[#64748B] truncate mt-0.5">
                            {st.business_type} · {st.town}, {st.county}
                          </p>
                          <p className="text-xs font-semibold text-[#0F172A] mt-2 font-mono tabular-nums">
                            {st.listing_count} items
                            {st.flash_deal_count > 0 ? ` · ${st.flash_deal_count} promos` : ''}
                            {st.local_delivery_enabled
                              ? ` · Delivery ${formatKesAmount(st.local_delivery_fee_kes)}`
                              : ' · Click & Collect'}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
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
                      <div className="grid grid-cols-2 gap-2">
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
                        savedAmount={effectiveListingUnitPrice(claimTarget).savedAmount}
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
