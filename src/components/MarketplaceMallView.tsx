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
  Flame,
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
    accentBg: 'bg-emerald-50',
    accentText: 'text-[#059669]',
    accentBorder: 'border-emerald-200 hover:border-[#059669]',
    icon: <ShoppingBasket className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'pharmacy',
    label: 'Pharmacy',
    sublabel: 'Chemist & care',
    searchHint: 'Pharmacy',
    accentBg: 'bg-blue-50',
    accentText: 'text-[#1F5FCF]',
    accentBorder: 'border-blue-200 hover:border-[#1F5FCF]',
    icon: <HeartPulse className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'electronics',
    label: 'Electronics',
    sublabel: 'Phones & tech',
    searchHint: 'Electronics',
    accentBg: 'bg-blue-50',
    accentText: 'text-[#1F5FCF]',
    accentBorder: 'border-blue-200 hover:border-[#1F5FCF]',
    icon: <Smartphone className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'fashion',
    label: 'Fashion',
    sublabel: 'Apparel & shoes',
    searchHint: 'Fashion',
    accentBg: 'bg-orange-50',
    accentText: 'text-[#F97316]',
    accentBorder: 'border-orange-200 hover:border-[#F97316]',
    icon: <Shirt className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'hardware',
    label: 'Hardware',
    sublabel: 'Tools & paint',
    searchHint: 'Hardware',
    accentBg: 'bg-orange-50',
    accentText: 'text-[#F97316]',
    accentBorder: 'border-orange-200 hover:border-[#F97316]',
    icon: <Wrench className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'food_cafe',
    label: 'Food & Cafe',
    sublabel: 'Meals & bakery',
    searchHint: 'Food',
    accentBg: 'bg-red-50',
    accentText: 'text-[#DC2626]',
    accentBorder: 'border-red-200 hover:border-[#DC2626]',
    icon: <UtensilsCrossed className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'solar_energy',
    label: 'Solar & Energy',
    sublabel: 'LPG & inverters',
    searchHint: 'Solar',
    accentBg: 'bg-emerald-50',
    accentText: 'text-[#059669]',
    accentBorder: 'border-emerald-200 hover:border-[#059669]',
    icon: <Zap className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'salon_pro',
    label: 'Salon & Pro',
    sublabel: 'Beauty & spa',
    searchHint: 'Salon',
    accentBg: 'bg-blue-50',
    accentText: 'text-[#1F5FCF]',
    accentBorder: 'border-blue-200 hover:border-[#1F5FCF]',
    icon: <Scissors className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'events_tickets',
    label: 'Events & Tickets',
    sublabel: 'Live passes',
    searchHint: 'Ticket',
    accentBg: 'bg-red-50',
    accentText: 'text-[#DC2626]',
    accentBorder: 'border-red-200 hover:border-[#DC2626]',
    icon: <Ticket className="w-5 h-5" strokeWidth={2} />,
  },
  {
    id: 'all_promos',
    label: 'All Promos',
    sublabel: 'Flash discounts',
    dealsOnly: true,
    accentBg: 'bg-red-50',
    accentText: 'text-[#DC2626]',
    accentBorder: 'border-red-200 hover:border-[#DC2626]',
    icon: <Flame className="w-5 h-5" strokeWidth={2} />,
  },
];

const SAVED_VOUCHERS_STORAGE_KEY = 'maze_mall_saved_vouchers_v1';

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
      <div className="flex items-baseline gap-1.5 tabular-nums">
        <span className="text-sm sm:text-lg font-black text-slate-900">
          {formatKesAmount(effective)}
        </span>
      </div>
    );
  }
  return (
    <div className="space-y-1 tabular-nums">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center px-1.5 sm:px-2 py-0.5 rounded-md bg-gradient-to-r from-[#DC2626] via-[#EA580C] to-[#F97316] text-white text-xs sm:text-base font-black shadow-xs">
          {formatKesAmount(effective)}
        </span>
        {regular > effective && (
          <span className="text-[11px] sm:text-xs text-slate-400 line-through font-medium">
            {formatKesAmount(regular)}
          </span>
        )}
      </div>
      {savedAmount > 0 && (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[#059669] text-[10px] font-extrabold">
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
  if (listing.units_remaining > 0 && listing.units_remaining <= 5) {
    return {
      label: 'Few Left',
      className: 'bg-[#F97316] text-white',
    };
  }
  if (hasDeal) {
    return {
      label: 'Maze Deal',
      className: 'bg-[#059669] text-white',
    };
  }
  return {
    label: 'In Stock',
    className: 'bg-[#059669] text-white',
  };
}

const ProductStudioImageBox: React.FC<{
  imageUrl?: string | null;
  title: string;
  category?: string;
  hasDeal: boolean;
  discountPct: number;
  stockBadge: { label: string; className: string };
  onQuickAdd: () => void;
}> = ({ imageUrl, title, category, hasDeal, discountPct, stockBadge, onQuickAdd }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const resolved = resolveProductThumbnailUrl({ product: title, imageUrl: imageUrl || undefined });
  const visual = getProductVisual(title, category);

  return (
    <div className="relative h-28 sm:h-auto sm:aspect-square w-full bg-white p-1.5 sm:p-3 border-b border-slate-100 flex items-center justify-center overflow-hidden">
      {/* Top-left Green Pill Badge ("Maze Deal" / "In Stock" / "Few Left") */}
      <span
        className={`absolute top-1.5 left-1.5 sm:top-2.5 sm:left-2.5 z-10 px-1.5 sm:px-2.5 py-0.5 rounded-full text-[9px] sm:text-[10px] font-extrabold tracking-wide uppercase shadow-xs ${stockBadge.className}`}
      >
        {stockBadge.label}
      </span>

      {/* Top-right Red Discount Badge ("-15% OFF") */}
      {hasDeal && discountPct > 0 && (
        <span className="absolute top-1.5 right-1.5 sm:top-2.5 sm:right-2.5 z-10 px-1.5 sm:px-2.5 py-0.5 rounded-full bg-[#DC2626] text-white text-[9px] sm:text-[10px] font-extrabold tracking-wide uppercase shadow-xs tabular-nums">
          -{discountPct}% OFF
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
          className="crisp-studio-img w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="w-full h-full rounded-xl bg-slate-50 border border-slate-100 flex flex-col items-center justify-center p-2 sm:p-4 text-center">
          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-[#059669]">
            <ShoppingBag className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />
          </div>
          <span className="mt-1 sm:mt-2 text-[10px] sm:text-xs font-medium text-slate-500 line-clamp-1 max-w-[16ch]">
            {category || visual.label || 'Kenyan Merchant'}
          </span>
        </div>
      )}

      {/* Bottom-right floating Orange Circular + Quick-Add Button */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onQuickAdd();
        }}
        aria-label={`Quick add ${title} to cart`}
        title="Quick add to cart"
        className="absolute bottom-1.5 right-1.5 sm:bottom-2.5 sm:right-2.5 z-10 w-7 h-7 sm:w-10 sm:h-10 rounded-full bg-[#F97316] hover:bg-[#EA580C] active:scale-95 text-white shadow-md flex items-center justify-center transition-all"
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

  // Search & Filter states
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [activeAisleId, setActiveAisleId] = useState<string | null>(null);
  const [selectedCounty, setSelectedCounty] = useState('All');
  const [selectedTown, setSelectedTown] = useState('');
  const [dealsOnly, setDealsOnly] = useState(false);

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
      setPlacedOrders(res.orders || []);
      clearMarketplaceCart();
      setCart([]);
      onNotify?.(`Placed ${res.orders.length} store order(s)`, 'ok');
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
      onNotify?.(`Voucher ${res.claim.code} claimed (+50 Loyalty Pts)`, 'ok');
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

  // Two stacked Sponsored Promo Cards powered by M-Pesa Express Ads (with graceful verified deal fallback)
  const sponsoredPromoPair = useMemo(() => {
    const cards: Array<{
      id: string;
      eyebrow: string;
      title: string;
      subtitle: string;
      badge: string;
      imageUrl: string;
      gradientClass: string;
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
        eyebrow: ad.tier_label || 'M-Pesa Express Ad · Sponsored',
        title: ad.title,
        subtitle: ad.description || `${ad.sponsor} · ${ad.county}`,
        badge:
          ad.promo_badge ||
          (savings.hasDiscount
            ? `Save KES ${Math.round(savings.savedAmount).toLocaleString()}`
            : idx === 0
            ? 'HOT OFFER'
            : 'VERIFIED DEAL'),
        imageUrl: resolveAdBannerImage(ad.title, ad.description, ad.image_url || matchedStore?.banner_image_url),
        gradientClass:
          idx === 0
            ? 'from-[#DC2626] via-[#EA580C] to-[#F97316]'
            : 'from-[#059669] via-[#047857] to-[#1F5FCF]',
        ctaClass:
          idx === 0 ? 'bg-white text-[#DC2626] hover:bg-orange-50' : 'bg-white text-[#059669] hover:bg-emerald-50',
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
          eyebrow: 'M-Pesa Express Ads · Storefront Boost',
          title: topFlash
            ? `${topFlash.product} — Save ${topFlashPricing!.discountPct}%`
            : 'Weekend Supermarket & Pantry Saver Deals',
          subtitle: topFlash
            ? `${topFlash.shop_name} · ${topFlash.town}`
            : 'Verified Kenyan retailers · Direct M-Pesa Till/Paybill',
          badge: 'FLASH PROMO',
          imageUrl: topFlash?.image_url || MALL_CAMPAIGN_BANNERS.flash,
          gradientClass: 'from-[#DC2626] via-[#EA580C] to-[#F97316]',
          ctaClass: 'bg-white text-[#DC2626] hover:bg-orange-50',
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
          eyebrow: 'Click & Collect or Rider Delivery',
          title: stores[0]
            ? `Shop Direct at ${stores[0].shop_name}`
            : 'Zero-Custody Direct Checkout Across 47 Counties',
          subtitle: stores[0]
            ? `${stores[0].town}, ${stores[0].county} · ${stores[0].listing_count} live items`
            : 'Compare retail shelves, reserve orders & pay merchants directly',
          badge: 'VERIFIED SHOP',
          imageUrl: stores[0]?.banner_image_url || MALL_CAMPAIGN_BANNERS.bundles,
          gradientClass: 'from-[#059669] via-[#047857] to-[#1F5FCF]',
          ctaClass: 'bg-white text-[#059669] hover:bg-emerald-50',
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

  // 3-Column Featured Deals & Campaign Carousel
  const campaignSlides = useMemo(
    () => [
      {
        id: 'offers',
        eyebrow: 'Verified Store Promos',
        title: 'All Offers in One Place',
        subtitle: 'Compare live retail discounts and claim instant CLM counter vouchers.',
        ctaLabel: 'Browse All Offers',
        ctaClass: 'bg-[#DC2626] hover:bg-[#B91C1C] text-white',
        accentRing: 'border-red-200 bg-gradient-to-br from-red-50 via-white to-orange-50',
        imageUrl: MALL_CAMPAIGN_BANNERS.offers,
        onAction: () => {
          setDealsOnly(true);
          setActiveAisleId('all_promos');
          document.getElementById('mall-catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
        },
      },
      {
        id: 'bundles',
        eyebrow: 'Home, Hostel & Family Packs',
        title: 'Campus & Weekend Bundles',
        subtitle: 'Stock unga, cooking oil, dairy & home care with Click & Collect ready.',
        ctaLabel: 'Shop Bundles',
        ctaClass: 'bg-[#F97316] hover:bg-[#EA580C] text-white',
        accentRing: 'border-orange-200 bg-gradient-to-br from-orange-50 via-white to-amber-50',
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
        eyebrow: 'Limited-Time Price Drops',
        title: 'Flash Deals',
        subtitle: 'Up to 35% off electronics, solar kits, pharmacy & fresh produce today.',
        ctaLabel: 'Grab Flash Deals',
        ctaClass: 'bg-[#059669] hover:bg-[#047857] text-white',
        accentRing: 'border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-blue-50',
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

  const loyaltyPointsTotal = useMemo(
    () => savedVouchers.length * 50 + cart.length * 10,
    [savedVouchers.length, cart.length]
  );

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-slate-900">
      {/* ---------------- (a) TOP UTILITY & DISCOVERY BAR (Naivas/Quickmart-inspired) ---------------- */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 shadow-xs">
        {/* Top Slim Utility Strip */}
        <div className="bg-slate-900 text-white text-[11px] sm:text-xs">
          <div className="max-w-[1320px] mx-auto px-3 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              {/* Orange Click & Collect / Local Delivery Pill Toggle */}
              <div
                role="group"
                aria-label="Fulfillment Mode"
                className="inline-flex items-center rounded-full bg-slate-800 p-0.5 border border-slate-700"
              >
                <button
                  type="button"
                  onClick={() => setFulfillmentMode('CLICK_COLLECT')}
                  className={`px-2.5 py-0.5 rounded-full font-bold transition-colors ${
                    fulfillmentMode === 'CLICK_COLLECT'
                      ? 'bg-[#F97316] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Click &amp; Collect
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillmentMode('LOCAL_DELIVERY')}
                  className={`px-2.5 py-0.5 rounded-full font-bold transition-colors ${
                    fulfillmentMode === 'LOCAL_DELIVERY'
                      ? 'bg-[#F97316] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Local Delivery
                </button>
              </div>

              {/* Town / County Location Selector */}
              <div className="inline-flex items-center gap-1 text-slate-200">
                <MapPin className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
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
                  <option value="All" className="text-slate-900">
                    All 47 Counties
                  </option>
                  {Array.from(new Set([...counties, ...KENYA_COUNTIES.map((k) => k.name)])).map(
                    (c) => (
                      <option key={c} value={c} className="text-slate-900">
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
                    className="bg-transparent text-emerald-300 font-semibold focus:outline-none cursor-pointer"
                  >
                    <option value="" className="text-slate-900">
                      All Towns
                    </option>
                    {townOptions.map((t) => (
                      <option key={t} value={t} className="text-slate-900">
                        {t}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3 sm:gap-4">
              {onOpenDownloads && (
                <button
                  type="button"
                  onClick={onOpenDownloads}
                  className="inline-flex items-center gap-1 text-slate-200 hover:text-[#F97316] font-medium transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#059669]" />
                  <span>Download Maze App</span>
                </button>
              )}
              {onOpenLogin && (
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="inline-flex items-center gap-1 text-slate-200 hover:text-white font-semibold transition-colors"
                >
                  <User className="w-3.5 h-3.5 text-[#1F5FCF]" />
                  <span>{isSignedIn && shopperUsername ? `@${shopperUsername}` : 'Shopper Login'}</span>
                </button>
              )}
              {/* Live Multi-Store Cart Counter Badge (Orange) */}
              <button
                type="button"
                onClick={() => {
                  setPlacedOrders(null);
                  setBagOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F97316] hover:bg-[#EA580C] text-white font-extrabold tabular-nums transition-colors"
              >
                <ShoppingBag className="w-3 h-3" />
                <span>Cart ({totalBagCount})</span>
              </button>
            </div>
          </div>
        </div>

        {/* Main Header: Maze® Mall Logo + Wide Pill Universal Search Bar + Shopper Loyalty Points / Vouchers Badge */}
        <div className="max-w-[1320px] mx-auto px-3 sm:px-6 py-3 flex flex-wrap md:flex-nowrap items-center justify-between gap-3 sm:gap-5">
          <div className="flex items-center gap-2.5 shrink-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="p-2 -ml-1 rounded-full border border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-50 transition-colors"
                title="Back to Maze App"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={exitStoreToMall}
              className="flex items-center gap-2 text-left group"
            >
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#059669] to-[#1F5FCF] text-white flex items-center justify-center shadow-xs shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div className="leading-none">
                <span className="text-lg sm:text-xl font-black tracking-tight text-slate-900">
                  Maze<span className="text-[#059669]">®</span>{' '}
                  <span className="text-[#F97316]">Mall</span>
                </span>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mt-0.5">
                  Direct Kenya Marketplace
                </span>
              </div>
            </button>
          </div>

          {/* Wide Pill-Shaped Universal Product, Promo & Store Search Bar */}
          <div className="order-3 md:order-2 w-full md:flex-1 max-w-2xl">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute left-4 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (activeStoreSlug) exitStoreToMall();
                }}
                placeholder="Search products, flash promos, brands or verified Kenyan stores..."
                className="w-full pl-11 pr-24 py-2.5 rounded-full border border-slate-300 bg-slate-50/70 focus:bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#059669] focus:ring-2 focus:ring-[#059669]/15 min-h-[44px]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-16 p-1 text-slate-400 hover:text-slate-700"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadDirectory()}
                className="absolute right-1.5 px-4 py-1.5 rounded-full bg-[#059669] hover:bg-[#047857] text-white text-xs font-bold min-h-[34px]"
              >
                Find
              </button>
            </div>
          </div>

          {/* Shopper Loyalty Points / Vouchers Badge + Cart CTA */}
          <div className="order-2 md:order-3 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLoyaltyModalOpen(true)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-full border border-blue-200 bg-blue-50/80 hover:bg-blue-100/70 text-[#1F5FCF] text-xs font-bold transition-colors min-h-[40px]"
            >
              <Award className="w-4 h-4 text-[#F97316] shrink-0" />
              <span className="hidden sm:inline">Vouchers &amp; Points:</span>
              <span className="tabular-nums font-extrabold">
                {savedVouchers.length} ({loyaltyPointsTotal} pts)
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPlacedOrders(null);
                setBagOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F97316] hover:bg-[#EA580C] text-white text-xs sm:text-sm font-extrabold shadow-xs transition-colors min-h-[40px] tabular-nums"
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="hidden sm:inline">Bag</span>
              <span className="px-1.5 py-0.2 rounded-full bg-white text-[#F97316] text-[11px] font-black">
                {totalBagCount}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1320px] mx-auto px-2.5 sm:px-6 py-3 sm:py-6 space-y-5 sm:space-y-8">
        {activeStoreSlug ? (
          /* ---------------- STORE MINI-PAGE VIEW (/store/:slug) ---------------- */
          <section className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <button
                type="button"
                onClick={exitStoreToMall}
                className="inline-flex items-center gap-2 text-sm font-bold text-[#059669] hover:text-[#047857]"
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
                  className="px-4 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-2 transition-colors"
                >
                  {copiedSlugUrl ? (
                    <Check className="w-3.5 h-3.5 text-[#059669]" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5 text-[#1F5FCF]" />
                  )}
                  {copiedSlugUrl ? 'Link Copied' : `Share /store/${storeDetail.store_slug}`}
                </button>
              )}
            </div>

            {loading ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                Loading storefront...
              </div>
            ) : error || !storeDetail ? (
              <div className="rounded-2xl border border-red-200 bg-white p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-[#DC2626]">
                  {error || 'Storefront could not be loaded.'}
                </p>
                <button
                  type="button"
                  onClick={exitStoreToMall}
                  className="px-5 py-2.5 rounded-full bg-[#059669] text-white text-xs font-bold"
                >
                  Browse All Merchants
                </button>
              </div>
            ) : (
              <>
                <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                  {storeDetail.banner_image_url && (
                    <div className="h-44 sm:h-56 w-full bg-slate-100 overflow-hidden">
                      <img
                        src={storeDetail.banner_image_url}
                        alt={storeDetail.shop_name}
                        referrerPolicy="no-referrer"
                        className="crisp-studio-img w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div className="flex items-start gap-4 min-w-0">
                      <StoreAvatar name={storeDetail.shop_name} icon={storeDetail.icon} size="lg" />
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#059669]">
                          <BadgeCheck className="w-4 h-4" />
                          <span>Verified Merchant</span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-600">
                            {storeDetail.town}, {storeDetail.county}
                          </span>
                        </div>
                        <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight mt-1">
                          {storeDetail.shop_name}
                        </h1>
                        <p className="text-sm text-slate-600 mt-1">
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
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#059669] font-bold tabular-nums">
                            {storeDetail.listing_count} live items
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-orange-50 text-[#F97316] font-bold">
                            {storeDetail.local_delivery_enabled
                              ? `Delivery (${formatKesAmount(storeDetail.local_delivery_fee_kes)})`
                              : 'Click & Collect at Counter'}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-blue-50 text-[#1F5FCF] font-bold">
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
                          className="rounded-2xl border border-orange-200 bg-gradient-to-r from-orange-50 via-white to-emerald-50 p-4 sm:p-5 space-y-1.5"
                        >
                          <p className="text-xs font-extrabold uppercase tracking-wide text-[#DC2626]">
                            {[ad.tier_label || ad.department || 'Merchant Promo', ad.promo_badge]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          <h3 className="text-base font-bold text-slate-900">{ad.title}</h3>
                          {adSav.hasPromo && (
                            <div className="flex flex-wrap items-center gap-1.5 py-0.5 tabular-nums">
                              <span className="px-2 py-0.5 rounded-md bg-gradient-to-r from-[#DC2626] to-[#F97316] text-white text-sm font-black shadow-xs">
                                {formatKesAmount(adSav.current)}
                              </span>
                              {adSav.hasDiscount && (
                                <>
                                  <span className="text-xs text-slate-400 line-through font-medium">
                                    {formatKesAmount(adSav.original)}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-[#059669] text-[10px] font-extrabold">
                                    Save {formatKesAmount(adSav.savedAmount)} (-{adSav.discountPct}%)
                                  </span>
                                </>
                              )}
                            </div>
                          )}
                          <p className="text-sm text-slate-600">{ad.description}</p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-3 sm:space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-900">Store Catalog</h2>
                    <span className="text-xs font-semibold text-slate-500 tabular-nums">
                      {storeListings.length} items available
                    </span>
                  </div>

                  {storeListings.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                      This merchant has not published catalog items yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-4">
                      {storeListings.map((item) => {
                        const pr = effectiveListingUnitPrice(item);
                        const stockBadge = getStockPillBadge(item, pr.hasDeal);
                        return (
                          <article
                            key={item.id}
                            className="group rounded-xl sm:rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between transition-all hover:border-[#059669]/60 hover:shadow-md"
                          >
                            <div>
                              <ProductStudioImageBox
                                imageUrl={item.image_url}
                                title={item.product}
                                category={item.category}
                                hasDeal={pr.hasDeal}
                                discountPct={pr.discountPct}
                                stockBadge={stockBadge}
                                onQuickAdd={() => handleAddToBag(item)}
                              />
                              <div className="p-2 sm:p-3 space-y-1 sm:space-y-1.5">
                                <PromoPriceDisplay
                                  hasDeal={pr.hasDeal}
                                  effective={pr.effective}
                                  regular={pr.regular}
                                  savedAmount={pr.savedAmount}
                                />
                                <h3 className="text-xs sm:text-sm font-bold text-slate-900 line-clamp-2 min-h-[2rem] sm:min-h-[2.5rem] leading-snug">
                                  {item.product}
                                </h3>
                                <div className="flex items-center gap-1 text-[10px] sm:text-xs text-slate-600 truncate">
                                  <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#059669] shrink-0" />
                                  <span className="font-semibold text-slate-800 truncate">
                                    {storeDetail.shop_name}
                                  </span>
                                  <span className="hidden sm:inline">·</span>
                                  <span className="hidden sm:inline truncate">{storeDetail.town}</span>
                                </div>
                              </div>
                            </div>
                            <div className="px-2 pb-2 sm:px-3 sm:pb-3">
                              <button
                                type="button"
                                onClick={() => openClaimModal(item, 'voucher')}
                                className="w-full py-1.5 px-2 sm:py-2 sm:px-3 rounded-lg sm:rounded-xl border border-[#1F5FCF]/30 bg-blue-50/70 hover:bg-[#1F5FCF] hover:text-white text-[#1F5FCF] text-[10px] sm:text-xs font-bold transition-colors min-h-[30px] sm:min-h-[36px] truncate"
                              >
                                Claim Voucher / Message Store
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        ) : (
          /* ---------------- MAIN MAZE MALL 4K-CRISP DIRECTORY ---------------- */
          <>
            {/* ---------------- (b) TOP CATEGORIES GRID (LEFT 2/3) + STACKED SPONSORED PROMO BANNERS (RIGHT 1/3) ---------------- */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-5 items-stretch">
              {/* Left 2/3: Clean 2-row visual category icon grid (horizontal scroll strip on phone so more products fit on screen) */}
              <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-3 sm:p-5 flex flex-col justify-between space-y-2.5 sm:space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h1 className="text-base sm:text-xl font-black tracking-tight text-slate-900">
                      Shop Every Kenyan Aisle &amp; Service
                    </h1>
                    <p className="text-[11px] sm:text-xs text-slate-500">
                      Zero-custody direct checkout · Pay shops via Cash, M-Pesa Till or STK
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
                      }}
                      className="px-3 py-1 rounded-full border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Show All
                    </button>
                  )}
                </div>

                <div className="flex overflow-x-auto pb-1 sm:pb-0 sm:grid sm:grid-cols-5 gap-2 sm:gap-3">
                  {MALL_AISLE_CATEGORIES.map((aisle) => {
                    const isActive = activeAisleId === aisle.id;
                    return (
                      <button
                        key={aisle.id}
                        type="button"
                        onClick={() => handleSelectAisle(aisle)}
                        className={`group min-w-[92px] sm:min-w-0 shrink-0 rounded-xl border p-2 sm:p-3 text-left transition-all flex flex-col justify-between min-h-[72px] sm:min-h-[96px] ${
                          aisle.accentBorder
                        } ${
                          isActive
                            ? 'ring-2 ring-[#F97316] bg-orange-50/40 border-[#F97316]'
                            : 'bg-white hover:shadow-xs'
                        }`}
                      >
                        <div
                          className={`w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl flex items-center justify-center ${aisle.accentBg} ${aisle.accentText}`}
                        >
                          {aisle.icon}
                        </div>
                        <div className="mt-1.5 sm:mt-2.5">
                          <p className="text-[11px] sm:text-xs font-extrabold text-slate-900 leading-tight truncate">
                            {aisle.label}
                          </p>
                          <p className="hidden sm:block text-[10px] text-slate-500 truncate mt-0.5">
                            {aisle.sublabel}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right 1/3: Two Stacked Vibrant Sponsored Promo Cards (M-Pesa Express Ads) */}
              <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-col gap-2.5 sm:gap-3.5 justify-between">
                {sponsoredPromoPair.map((card) => (
                  <div
                    key={card.id}
                    className={`relative flex-1 rounded-2xl bg-gradient-to-br ${card.gradientClass} text-white p-3.5 sm:p-4 overflow-hidden flex items-center justify-between gap-2.5 min-h-[112px] sm:min-h-[146px] shadow-xs`}
                  >
                    <div className="min-w-0 flex-1 space-y-1 z-10">
                      <span className="inline-block px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-xs text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider">
                        {card.badge}
                      </span>
                      <p className="text-[10px] font-semibold text-white/85 truncate">
                        {card.eyebrow}
                      </p>
                      <h2 className="text-xs sm:text-base font-black leading-snug line-clamp-2">
                        {card.title}
                      </h2>
                      {card.savings && card.savings.hasPromo && (
                        <div className="inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-white/95 px-2 py-1 text-slate-900 shadow-xs tabular-nums">
                          <span className="text-xs sm:text-sm font-black text-[#DC2626]">
                            {formatKesAmount(card.savings.current)}
                          </span>
                          {card.savings.hasDiscount && (
                            <>
                              <span className="text-[10px] text-slate-400 line-through">
                                {formatKesAmount(card.savings.original)}
                              </span>
                              <span className="px-1.5 py-0.2 rounded bg-emerald-100 text-[#059669] text-[9px] font-extrabold">
                                Save {formatKesAmount(card.savings.savedAmount)}
                              </span>
                            </>
                          )}
                        </div>
                      )}
                      <p className="text-[10px] sm:text-[11px] text-white/90 line-clamp-1">{card.subtitle}</p>
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={card.onShop}
                          className={`inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-extrabold transition-colors shadow-xs ${card.ctaClass}`}
                        >
                          <span>Shop Deal</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="w-20 h-20 sm:w-28 sm:h-28 rounded-xl overflow-hidden border border-white/25 bg-white shrink-0 shadow-sm">
                      <img
                        src={card.imageUrl}
                        alt={card.title}
                        referrerPolicy="no-referrer"
                        className="crisp-studio-img w-full h-full object-cover"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* ---------------- (c) 3-COLUMN FEATURED DEALS & CAMPAIGN CAROUSEL ---------------- */}
            <section className="space-y-2.5 sm:space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#F97316]" />
                  <h2 className="text-sm sm:text-lg font-black text-slate-900">
                    Featured Campaigns &amp; Bundles
                  </h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Previous campaign slide"
                    onClick={() =>
                      setCampaignSlideIdx(
                        (i) => (i - 1 + campaignSlides.length) % campaignSlides.length
                      )
                    }
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next campaign slide"
                    onClick={() =>
                      setCampaignSlideIdx((i) => (i + 1) % campaignSlides.length)
                    }
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex overflow-x-auto snap-x snap-mandatory pb-1 md:pb-0 md:grid md:grid-cols-3 gap-3 sm:gap-4">
                {orderedCampaignSlides.map((slide) => (
                  <div
                    key={slide.id}
                    className={`min-w-[265px] sm:min-w-[300px] md:min-w-0 snap-start shrink-0 rounded-2xl border p-3.5 sm:p-4 flex items-center justify-between gap-3 overflow-hidden transition-all hover:shadow-sm ${slide.accentRing}`}
                  >
                    <div className="min-w-0 flex-1 space-y-1 sm:space-y-1.5">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600">
                        {slide.eyebrow}
                      </p>
                      <h3 className="text-sm sm:text-base font-black text-slate-900 leading-tight">
                        {slide.title}
                      </h3>
                      <p className="text-[11px] sm:text-xs text-slate-600 line-clamp-2">{slide.subtitle}</p>
                      <div className="pt-0.5 sm:pt-1">
                        <button
                          type="button"
                          onClick={slide.onAction}
                          className={`inline-flex items-center gap-1 px-3 py-1 sm:px-3.5 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-extrabold transition-colors ${slide.ctaClass}`}
                        >
                          <span>{slide.ctaLabel}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="w-20 h-20 sm:w-28 sm:h-28 rounded-xl overflow-hidden border border-white bg-white shadow-xs shrink-0">
                      <img
                        src={slide.imageUrl}
                        alt={slide.title}
                        className="crisp-studio-img w-full h-full object-cover"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Quick Category Pills + Deals Filter Strip */}
            <section className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-200 py-2 sm:py-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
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
                      className={`px-3 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-colors min-h-[30px] sm:min-h-[34px] ${
                        active
                          ? 'bg-[#059669] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
                className={`px-3 sm:px-4 py-1 sm:py-1.5 rounded-full border text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors min-h-[30px] sm:min-h-[34px] shrink-0 ${
                  dealsOnly
                    ? 'bg-[#DC2626] border-[#DC2626] text-white'
                    : 'bg-white border-red-200 text-[#DC2626] hover:bg-red-50'
                }`}
              >
                <Tag className="w-3.5 h-3.5" />
                {dealsOnly ? 'Showing Flash Deals Only' : 'Filter Promo Deals'}
              </button>
            </section>

            {/* Flash Deals Highlight Row */}
            {flashDeals.length > 0 && (
              <section id="mall-flash-strip" className="space-y-3 sm:space-y-4">
                <div className="flex items-baseline justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-[#DC2626] text-white text-[10px] font-black uppercase">
                      Live Promos
                    </span>
                    <h2 className="text-base sm:text-xl font-black text-slate-900">
                      Flash Deals &amp; Price Drops
                    </h2>
                  </div>
                  <span className="text-xs font-bold text-[#DC2626] tabular-nums">
                    {flashDeals.length} active offers
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-4">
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
                        className="group rounded-xl sm:rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between transition-all hover:border-[#F97316]/70 hover:shadow-md"
                      >
                        <div>
                          <ProductStudioImageBox
                            imageUrl={deal.image_url}
                            title={deal.product}
                            category={deal.category}
                            hasDeal={pr.hasDeal}
                            discountPct={pr.discountPct}
                            stockBadge={stockBadge}
                            onQuickAdd={() => handleAddToBag(deal)}
                          />
                          <div className="p-2 sm:p-3 space-y-1 sm:space-y-1.5">
                            <PromoPriceDisplay
                              hasDeal={pr.hasDeal}
                              effective={pr.effective}
                              regular={pr.regular}
                              savedAmount={pr.savedAmount}
                            />
                            <h3 className="text-xs sm:text-sm font-bold text-slate-900 line-clamp-2 min-h-[2rem] sm:min-h-[2.5rem] leading-snug">
                              {deal.product}
                            </h3>
                            <button
                              type="button"
                              onClick={() => openStore(storeSlug)}
                              className="w-full flex items-center gap-1 text-[10px] sm:text-xs text-slate-600 hover:text-[#059669] truncate text-left"
                            >
                              <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#059669] shrink-0" />
                              <span className="font-bold text-slate-800 truncate">
                                {deal.shop_name}
                              </span>
                              <span className="hidden sm:inline">·</span>
                              <span className="hidden sm:inline truncate">{deal.town}</span>
                            </button>
                          </div>
                        </div>
                        <div className="px-2 pb-2 sm:px-3 sm:pb-3">
                          <button
                            type="button"
                            onClick={() => openClaimModal(deal, 'voucher')}
                            className="w-full py-1.5 px-2 sm:py-2 sm:px-3 rounded-lg sm:rounded-xl border border-[#1F5FCF]/30 bg-blue-50/70 hover:bg-[#1F5FCF] hover:text-white text-[#1F5FCF] text-[10px] sm:text-xs font-bold transition-colors min-h-[30px] sm:min-h-[36px] truncate"
                          >
                            Claim Voucher / Message Store
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {/* ---------------- (d) CRISP STUDIO PRODUCT CARDS CATALOG GRID ---------------- */}
            <section id="mall-catalog-grid" className="space-y-3 sm:space-y-4">
              <div className="flex items-baseline justify-between gap-4">
                <div>
                  <h2 className="text-base sm:text-xl font-black text-slate-900">
                    {dealsOnly ? 'Discounted Store Offers' : 'Live Merchant Catalog'}
                  </h2>
                  <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
                    4K-crisp studio shelf · Tap Orange + to quick-add or claim an in-store voucher
                  </p>
                </div>
                <span className="text-xs font-bold text-slate-500 tabular-nums shrink-0">
                  {listings.length} products
                </span>
              </div>

              {loading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-4">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
                    <div
                      key={n}
                      className="rounded-xl sm:rounded-2xl border border-slate-200 bg-white h-56 sm:h-72 animate-pulse"
                    />
                  ))}
                </div>
              ) : error ? (
                <div className="rounded-2xl border border-red-200 bg-white p-8 text-center space-y-3">
                  <p className="text-sm font-semibold text-[#DC2626]">{error}</p>
                  <button
                    type="button"
                    onClick={() => void loadDirectory()}
                    className="px-5 py-2 rounded-full bg-[#059669] text-white text-xs font-bold"
                  >
                    Retry
                  </button>
                </div>
              ) : listings.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-2">
                  <p className="text-sm font-bold text-slate-800">No matching products found</p>
                  <p className="text-xs text-slate-500">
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
                    }}
                    className="mt-2 px-5 py-2 rounded-full bg-[#F97316] text-white text-xs font-bold"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-4">
                  {listings.map((item) => {
                    const pr = effectiveListingUnitPrice(item);
                    const stockBadge = getStockPillBadge(item, pr.hasDeal);
                    const storeSlug =
                      item.store_slug ||
                      storeByUid.get(item.vendor_uid)?.store_slug ||
                      item.vendor_uid;
                    return (
                      <article
                        key={item.id}
                        className="group rounded-xl sm:rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between transition-all hover:border-[#059669]/60 hover:shadow-md"
                      >
                        <div>
                          <ProductStudioImageBox
                            imageUrl={item.image_url}
                            title={item.product}
                            category={item.category}
                            hasDeal={pr.hasDeal}
                            discountPct={pr.discountPct}
                            stockBadge={stockBadge}
                            onQuickAdd={() => handleAddToBag(item)}
                          />
                          <div className="p-2 sm:p-3 space-y-1 sm:space-y-1.5">
                            <PromoPriceDisplay
                              hasDeal={pr.hasDeal}
                              effective={pr.effective}
                              regular={pr.regular}
                              savedAmount={pr.savedAmount}
                            />
                            <h3 className="text-xs sm:text-sm font-bold text-slate-900 line-clamp-2 min-h-[2rem] sm:min-h-[2.5rem] leading-snug">
                              {item.product}
                            </h3>
                            <button
                              type="button"
                              onClick={() => openStore(storeSlug)}
                              className="w-full flex items-center gap-1 text-[10px] sm:text-xs text-slate-600 hover:text-[#059669] truncate text-left"
                            >
                              <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#059669] shrink-0" />
                              <span className="font-bold text-slate-800 truncate">
                                {item.shop_name}
                              </span>
                              <span className="hidden sm:inline text-slate-400">·</span>
                              <span className="hidden sm:inline truncate">{item.town}</span>
                            </button>
                          </div>
                        </div>
                        <div className="px-2 pb-2 sm:px-3 sm:pb-3">
                          <button
                            type="button"
                            onClick={() => openClaimModal(item, 'voucher')}
                            className="w-full py-1.5 px-2 sm:py-2 sm:px-3 rounded-lg sm:rounded-xl border border-[#1F5FCF]/30 bg-blue-50/70 hover:bg-[#1F5FCF] hover:text-white text-[#1F5FCF] text-[10px] sm:text-xs font-bold transition-colors min-h-[30px] sm:min-h-[36px] truncate"
                          >
                            Claim Voucher / Message Store
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Verified Kenyan Stores Directory */}
            {stores.length > 0 && (
              <section id="mall-stores-directory" className="space-y-4 pt-2 border-t border-slate-200">
                <div className="flex items-baseline justify-between gap-4">
                  <div>
                    <h2 className="text-lg sm:text-xl font-black text-slate-900">
                      Verified Kenyan Storefronts
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Tap any store for its dedicated /store/slug shelf, M-Pesa Till &amp; pickup hours
                    </p>
                  </div>
                  <span className="text-xs font-bold text-[#059669] tabular-nums">
                    {stores.length} shops
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {stores.slice(0, 9).map((st) => (
                    <button
                      key={st.business_id}
                      type="button"
                      onClick={() => openStore(st.store_slug)}
                      className="text-left rounded-2xl border border-slate-200 bg-white p-4 hover:border-[#059669] transition-all flex items-start gap-3.5 hover:shadow-xs"
                    >
                      <StoreAvatar name={st.shop_name} icon={st.icon} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-sm font-extrabold text-slate-900 truncate">
                            {st.shop_name}
                          </h3>
                          <BadgeCheck className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                        </div>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {st.business_type} · {st.town}, {st.county}
                        </p>
                        <p className="text-xs font-semibold text-slate-700 mt-2 tabular-nums">
                          {st.listing_count} items
                          {st.flash_deal_count > 0 ? ` · ${st.flash_deal_count} promos` : ''}
                          {st.local_delivery_enabled
                            ? ` · Delivery ${formatKesAmount(st.local_delivery_fee_kes)}`
                            : ' · Click & Collect'}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {/* ---------------- MULTI-VENDOR BAG SLIDE-OVER DRAWER ---------------- */}
      {bagOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-white h-full flex flex-col border-l border-slate-200">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-black text-slate-900">
                  Multi-Store Cart ({totalBagCount})
                </h2>
                <p className="text-xs text-slate-500">
                  Orders split cleanly per merchant with zero-custody direct settlement
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBagOpen(false)}
                className="p-2 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                aria-label="Close bag"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {placedOrders ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-1">
                    <p className="text-sm font-bold text-[#059669]">
                      Order(s) Submitted Successfully
                    </p>
                    <p className="text-xs text-emerald-900">
                      Show your order code at the merchant counter or await delivery dispatch.
                    </p>
                  </div>

                  {placedOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-xs text-slate-500">
                            {ord.shop_name} ·{' '}
                            {ord.fulfillment_mode === 'LOCAL_DELIVERY'
                              ? 'Local Delivery'
                              : 'Click & Collect'}
                          </p>
                          <p className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                            {ord.order_code}
                          </p>
                          <p className="text-xs text-slate-600 mt-1">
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

                      <div className="border-t border-slate-100 pt-2.5 flex items-center justify-between text-xs">
                        <span className="text-slate-500 tabular-nums">
                          {ord.items.length} line(s) · Total {formatKesAmount(ord.total_kes)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(ord.order_code, 'Order code')}
                          className="inline-flex items-center gap-1 font-bold text-[#059669] hover:underline"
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
                    className="w-full py-2.5 rounded-xl bg-[#059669] text-white text-sm font-bold"
                  >
                    Continue Shopping
                  </button>
                </div>
              ) : bagGroups.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <ShoppingBag className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-bold text-slate-700">Your shopping cart is empty</p>
                  <p className="text-xs text-slate-500">
                    Tap the Orange + button on any product to add it to your bag.
                  </p>
                </div>
              ) : (
                <>
                  {bagGroups.map((group) => (
                    <div
                      key={group.business_id}
                      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-900">{group.shop_name}</span>
                        <span className="font-semibold text-[#059669] tabular-nums">
                          Subtotal {formatKesAmount(group.itemsSubtotalKes)}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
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
                                <p className="text-sm font-bold text-slate-900 truncate">
                                  {item.product_name}
                                </p>
                                <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                                  {formatKesAmount(eff)} / {item.unit}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(item.business_id, item.sku_id, -1)}
                                  className="w-7 h-7 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50"
                                  aria-label="Decrease quantity"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-8 text-center text-xs font-bold tabular-nums">
                                  {item.qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(item.business_id, item.sku_id, 1)}
                                  className="w-7 h-7 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50"
                                  aria-label="Increase quantity"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeCartItem(item.business_id, item.sku_id)}
                                  className="p-1.5 text-slate-400 hover:text-[#DC2626]"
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
                        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 text-[11px] text-slate-600 flex items-center justify-between tabular-nums">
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
                      <label className="block text-xs font-bold text-slate-700">
                        Fulfillment Option
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setFulfillmentMode('CLICK_COLLECT')}
                          className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                            fulfillmentMode === 'CLICK_COLLECT'
                              ? 'border-[#F97316] bg-[#F97316] text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Store className="w-3.5 h-3.5" />
                          Click &amp; Collect
                        </button>
                        <button
                          type="button"
                          onClick={() => setFulfillmentMode('LOCAL_DELIVERY')}
                          className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                            fulfillmentMode === 'LOCAL_DELIVERY'
                              ? 'border-[#F97316] bg-[#F97316] text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Truck className="w-3.5 h-3.5" />
                          Local Delivery
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Your Name
                        </label>
                        <input
                          type="text"
                          value={shopperName}
                          onChange={(e) => setShopperName(e.target.value)}
                          placeholder="e.g. Wanjiku Kamau"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          M-Pesa Phone *
                        </label>
                        <input
                          type="tel"
                          required
                          value={shopperPhone}
                          onChange={(e) => setShopperPhone(e.target.value)}
                          placeholder="0712345678"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono"
                        />
                      </div>
                    </div>

                    {fulfillmentMode === 'LOCAL_DELIVERY' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Delivery Estate / Drop-off Point *
                        </label>
                        <input
                          type="text"
                          required
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          placeholder="e.g. Kilimani, Denis Pritt Rd, Apt 4B"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
                        />
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-slate-700">
                        Direct Merchant Payment
                      </label>
                      <div className="space-y-2">
                        {bagTotals.anyStkSupported && (
                          <button
                            type="button"
                            onClick={() => setPaymentMethod('VENDOR_MPESA_STK')}
                            className={`w-full text-left p-3 rounded-xl border text-xs ${
                              paymentMethod === 'VENDOR_MPESA_STK'
                                ? 'border-[#059669] bg-emerald-50 text-emerald-950'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            <p className="font-bold">Direct Vendor M-Pesa STK Push</p>
                            <p className="text-[11px] opacity-80 mt-0.5">
                              Prompt sent straight from the merchant&apos;s own Paybill/Till
                            </p>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('CASH_ON_PICKUP_DELIVERY')}
                          className={`w-full text-left p-3 rounded-xl border text-xs ${
                            paymentMethod === 'CASH_ON_PICKUP_DELIVERY'
                              ? 'border-[#1F5FCF] bg-blue-50/60 text-slate-900'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <p className="font-bold">Pay at Shop Counter or on Delivery</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Reserve inventory with an ORD code and settle directly with Cash or M-Pesa Till
                          </p>
                        </button>
                      </div>
                    </div>

                    {checkoutError && (
                      <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
                        {checkoutError}
                      </div>
                    )}
                  </form>
                </>
              )}
            </div>

            {!placedOrders && bagGroups.length > 0 && (
              <div className="p-5 border-t border-slate-200 bg-slate-50 space-y-3">
                <div className="space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between text-slate-600">
                    <span>
                      Items Subtotal ({bagGroups.length} merchant{bagGroups.length > 1 ? 's' : ''})
                    </span>
                    <span>{formatKesAmount(bagTotals.itemsTotal)}</span>
                  </div>
                  {fulfillmentMode === 'LOCAL_DELIVERY' && (
                    <div className="flex justify-between text-slate-600">
                      <span>Delivery Fees</span>
                      <span>{formatKesAmount(bagTotals.deliveryTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-black text-slate-900 pt-1 border-t border-slate-200">
                    <span>Total Due to Merchants</span>
                    <span>{formatKesAmount(bagTotals.grandTotal)}</span>
                  </div>
                </div>
                <button
                  type="submit"
                  form="mall-checkout-form"
                  disabled={checkoutBusy}
                  className="w-full py-3 rounded-xl bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-sm font-extrabold transition-colors min-h-[44px]"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-blue-50 to-emerald-50">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-[#F97316]" />
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Shopper Loyalty Points &amp; Vouchers
                  </h3>
                  <p className="text-[11px] text-slate-600 tabular-nums">
                    Balance: <strong>{loyaltyPointsTotal} pts</strong> · {savedVouchers.length}{' '}
                    claimed code(s)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLoyaltyModalOpen(false)}
                className="p-1.5 rounded-full text-slate-500 hover:bg-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[70vh] overflow-y-auto space-y-3">
              {savedVouchers.length === 0 ? (
                <div className="text-center py-8 space-y-2">
                  <QrCode className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-bold text-slate-800">No claimed vouchers yet</p>
                  <p className="text-xs text-slate-500">
                    Tap &ldquo;Claim Voucher / Message Store&rdquo; on any product to lock in store pricing and earn 50 Loyalty Points per voucher.
                  </p>
                </div>
              ) : (
                savedVouchers.map((v) => (
                  <div
                    key={v.code}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-black text-[#059669]">{v.code}</p>
                      <p className="text-xs font-bold text-slate-900 truncate">{v.product}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {v.shopName} · {formatKesAmount(v.estTotalKes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(v.code, 'Voucher code')}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-100 shrink-0"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#059669]" />
                <h3 className="text-sm font-black text-slate-900">
                  Direct Checkout &amp; Store Contact
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setClaimTarget(null)}
                className="p-1.5 rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mode Switcher Tabs: Claim Voucher vs Message Store */}
            {!issuedClaim && (
              <div className="grid grid-cols-2 border-b border-slate-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setClaimTab('voucher')}
                  className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                    claimTab === 'voucher'
                      ? 'border-[#059669] text-[#059669] bg-emerald-50/40'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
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
                      ? 'border-[#1F5FCF] text-[#1F5FCF] bg-blue-50/40'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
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
                    <p className="text-xs font-bold text-[#059669]">
                      {claimTarget.shop_name} · {claimTarget.town}
                    </p>
                    <h4 className="text-base font-black text-slate-900">{claimTarget.product}</h4>
                  </div>

                  <div className="flex justify-center">
                    <QrSvgGraphic
                      value={issuedClaim.code}
                      label="Present at Shop POS Counter"
                      sizePx={148}
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 py-2.5 px-4 flex items-center justify-between">
                    <span className="font-mono text-lg font-black tracking-wider text-slate-900">
                      {issuedClaim.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(issuedClaim.code, 'Voucher code')}
                      className="text-xs font-bold text-[#059669] hover:underline inline-flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedCode === issuedClaim.code ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    Present this code at the cashier POS counter to lock in your Maze® Mall rate
                    and KRA eTIMS receipt (+50 Loyalty Points added).
                  </p>

                  <button
                    type="button"
                    onClick={() => setClaimTarget(null)}
                    className="w-full py-2.5 rounded-xl bg-[#059669] text-white text-sm font-bold"
                  >
                    Done
                  </button>
                </div>
              ) : claimTab === 'message' ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#059669]">
                      <Store className="w-3.5 h-3.5" />
                      <span>{claimTarget.shop_name}</span>
                      <span>·</span>
                      <span>{claimTarget.town}</span>
                    </div>
                    <p className="text-sm font-bold text-slate-900">{claimTarget.product}</p>
                    <p className="text-xs font-semibold text-slate-600 tabular-nums">
                      Price: {formatKesAmount(effectiveListingUnitPrice(claimTarget).effective)}
                      {claimTarget.contact_info ? ` · Store Contact: ${claimTarget.contact_info}` : ''}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Direct Store Inquiry Message
                    </label>
                    <textarea
                      rows={3}
                      value={guestInquiryText}
                      onChange={(e) => setGuestInquiryText(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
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
                        className="w-full py-2.5 rounded-xl bg-[#1F5FCF] hover:bg-[#194FB0] text-white text-sm font-bold flex items-center justify-center gap-2 min-h-[42px]"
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
                      className="w-full py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5"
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
                      className="w-full py-2 rounded-xl text-xs font-bold text-[#059669] hover:bg-emerald-50"
                    >
                      Visit Store Mini-Page (/store/...)
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleClaimVoucher} className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                    <p className="text-xs font-bold text-[#059669]">{claimTarget.shop_name}</p>
                    <p className="text-sm font-bold text-slate-900">{claimTarget.product}</p>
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
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Your Name
                    </label>
                    <input
                      type="text"
                      value={claimName}
                      onChange={(e) => setClaimName(e.target.value)}
                      placeholder="Optional name for cashier lookup"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={claimPhone}
                      onChange={(e) => setClaimPhone(e.target.value)}
                      placeholder="07XXXXXXXX"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono"
                    />
                  </div>

                  {claimError && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
                      {claimError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={claimBusy}
                    className="w-full py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-sm font-extrabold min-h-[42px]"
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
