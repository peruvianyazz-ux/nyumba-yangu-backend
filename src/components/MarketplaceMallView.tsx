import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  MapPin,
  Minus,
  Plus,
  QrCode,
  Search,
  Share2,
  ShoppingBag,
  Store,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  clearMarketplaceCart,
  loadMarketplaceCart,
  saveMarketplaceCart,
  type MarketplaceCartEntry,
} from '../lib/localCache.ts';
import { getProductVisual } from '../lib/productVisuals.ts';
import { KENYA_COUNTIES, townsForCounty } from '../shared/kenyaLocations.ts';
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
  onNavigateStore?: (slug: string | null) => void;
  onBack?: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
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
} {
  const regular = Math.max(0, Number(listing.price || 0));
  const promo =
    typeof listing.promo_price === 'number' && listing.promo_price > 0 && listing.promo_price < regular
      ? listing.promo_price
      : 0;
  if (promo > 0) {
    const pct =
      listing.promo_discount_pct && listing.promo_discount_pct > 0
        ? listing.promo_discount_pct
        : Math.max(1, Math.round(((regular - promo) / regular) * 100));
    return { regular, effective: promo, hasDeal: true, discountPct: pct };
  }
  return { regular, effective: regular, hasDeal: false, discountPct: 0 };
}

const ProductVisualBox: React.FC<{
  imageUrl?: string | null;
  title: string;
  category?: string;
  aspectClass?: string;
}> = ({ imageUrl, title, category, aspectClass = 'aspect-[4/3]' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const resolved = resolveProductThumbnailUrl({ product: title, imageUrl: imageUrl || undefined });
  const visual = getProductVisual(title, category);

  if (resolved && !imgFailed) {
    return (
      <div className={`${aspectClass} w-full bg-slate-100 overflow-hidden`}>
        <img
          src={resolved}
          alt={title}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
        />
      </div>
    );
  }

  return (
    <div
      className={`${aspectClass} w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-200/70 flex flex-col items-center justify-center p-4 text-center`}
    >
      <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700">
        <ShoppingBag className="w-5 h-5 text-slate-500" />
      </div>
      <span className="mt-2 text-xs font-medium text-slate-500 line-clamp-1 max-w-[18ch]">
        {category || visual.label || 'Kenyan Merchant'}
      </span>
    </div>
  );
};

export const MarketplaceMallView: React.FC<MarketplaceMallViewProps> = ({
  initialStoreSlug = null,
  defaultShopperName = '',
  defaultShopperPhone = '',
  onNavigateStore,
  onBack,
  onNotify,
}) => {
  const [activeStoreSlug, setActiveStoreSlug] = useState<string | null>(initialStoreSlug || null);
  useEffect(() => {
    setActiveStoreSlug(initialStoreSlug || null);
  }, [initialStoreSlug]);

  // Search & Filter states
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedCounty, setSelectedCounty] = useState('All');
  const [selectedTown, setSelectedTown] = useState('');
  const [dealsOnly, setDealsOnly] = useState(false);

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

  // Voucher Claim Modal
  const [claimTarget, setClaimTarget] = useState<VendorListing | null>(null);
  const [claimName, setClaimName] = useState(defaultShopperName);
  const [claimPhone, setClaimPhone] = useState(defaultShopperPhone);
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [issuedClaim, setIssuedClaim] = useState<AffiliateAttributionRecord | null>(null);
  const [copiedCode, setCopiedCode] = useState('');

  useEffect(() => {
    saveMarketplaceCart(cart);
  }, [cart]);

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

  const openClaimModal = (listing: VendorListing) => {
    setClaimTarget(listing);
    setClaimError('');
    setIssuedClaim(null);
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

  const heroFeature = useMemo(() => {
    if (ads.length > 0) {
      const topAd = ads[0];
      const matchedStore = stores.find(
        (s) => s.business_id === topAd.owner_uid || s.shop_name === topAd.sponsor
      );
      return {
        eyebrow: 'Featured Merchant Spotlight',
        title: topAd.title,
        subtitle: topAd.description,
        ctaLabel: matchedStore ? `Visit ${matchedStore.shop_name}` : 'Browse Deals',
        onAction: () => {
          if (matchedStore) openStore(matchedStore.store_slug);
          else setDealsOnly(true);
        },
        imageUrl: topAd.image_url || matchedStore?.banner_image_url,
        meta: [topAd.sponsor, topAd.county, topAd.promo_badge].filter(Boolean).join(' · '),
      };
    }
    const firstStore = stores[0];
    return {
      eyebrow: 'Kenya Multi-Vendor Marketplace',
      title: 'Shop verified Kenyan shops, compare live prices & pay merchants directly',
      subtitle:
        'Order for Click & Collect or local rider delivery, or claim instant in-store promo codes redeemable at any Maze® POS counter.',
      ctaLabel: firstStore ? `Explore ${firstStore.shop_name}` : 'Filter Flash Deals',
      onAction: () => {
        if (firstStore) openStore(firstStore.store_slug);
        else setDealsOnly(true);
      },
      imageUrl: firstStore?.banner_image_url,
      meta: `${stores.length} Verified Shops · ${listings.length} Live Products`,
    };
  }, [ads, stores, listings.length]);

  const currentMiniPageUrl = useMemo(() => {
    if (typeof window === 'undefined' || !storeDetail) return '';
    return `${window.location.origin}/store/${storeDetail.store_slug}`;
  }, [storeDetail]);

  const navCategories = useMemo(() => {
    const base = ['All', ...categories];
    return Array.from(new Set(base)).slice(0, 8);
  }, [categories]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Top Bar Contract: Zone 1 Wordmark — Zone 2 Concise Links — Zone 3 Primary Action */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1 */}
          <div className="flex items-center gap-3 shrink-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="p-2 -ml-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                title="Back to Maze App"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={exitStoreToMall}
              className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              Maze® Mall
            </button>
          </div>

          {/* Zone 2 */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => {
                setDealsOnly(false);
                setSelectedCategory('All');
                if (activeStoreSlug) exitStoreToMall();
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              All Shops
            </button>
            <button
              type="button"
              onClick={() => {
                setDealsOnly(true);
                if (activeStoreSlug) exitStoreToMall();
              }}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                dealsOnly && !activeStoreSlug ? 'text-slate-900 font-semibold' : ''
              }`}
            >
              Flash Deals
            </button>
            <button
              type="button"
              onClick={() => {
                const el = document.getElementById('mall-stores-directory');
                el?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Stores Directory
            </button>
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Back to App
              </button>
            )}
          </nav>

          {/* Zone 3 */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setPlacedOrders(null);
                setBagOpen(true);
              }}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>Bag</span>
              <span className="tabular-nums">({totalBagCount})</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-10">
        {activeStoreSlug ? (
          /* ---------------- STORE MINI-PAGE VIEW (/store/:slug) ---------------- */
          <section className="space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <button
                type="button"
                onClick={exitStoreToMall}
                className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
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
                  className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-2 transition-colors"
                >
                  {copiedSlugUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Share2 className="w-3.5 h-3.5" />}
                  {copiedSlugUrl ? 'Link Copied' : `Share /store/${storeDetail.store_slug}`}
                </button>
              )}
            </div>

            {loading ? (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                Loading storefront...
              </div>
            ) : error || !storeDetail ? (
              <div className="rounded-xl border border-red-200 bg-white p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-red-700">
                  {error || 'Storefront could not be loaded.'}
                </p>
                <button
                  type="button"
                  onClick={exitStoreToMall}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                >
                  Browse All Merchants
                </button>
              </div>
            ) : (
              <>
                {/* Store Header Banner */}
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  {storeDetail.banner_image_url && (
                    <div className="h-40 sm:h-52 w-full bg-slate-100 overflow-hidden">
                      <img
                        src={storeDetail.banner_image_url}
                        alt={storeDetail.shop_name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div className="flex items-start gap-4 min-w-0">
                      <StoreAvatar
                        name={storeDetail.shop_name}
                        icon={storeDetail.icon}
                        size="lg"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-500">
                          {storeDetail.business_type} · {storeDetail.town}, {storeDetail.county}
                        </p>
                        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight mt-1">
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
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500 tabular-nums">
                          <span>{storeDetail.listing_count} active products</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {storeDetail.local_delivery_enabled
                              ? `Local Delivery (${formatKesAmount(
                                  storeDetail.local_delivery_fee_kes
                                )})`
                              : 'Click & Collect at Counter'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {storeDetail.has_daraja_stk
                              ? 'Direct M-Pesa STK Push'
                              : 'Pay Merchant at Counter / Delivery'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Store Sponsored Promos if any */}
                {storeAds.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {storeAds.map((ad) => (
                      <div
                        key={ad.id}
                        className="rounded-xl border border-slate-200 bg-white p-5 space-y-1.5"
                      >
                        <p className="text-xs font-medium text-emerald-700">
                          {[ad.tier_label || ad.department || 'Merchant Promo', ad.promo_badge]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <h3 className="text-base font-semibold text-slate-900">{ad.title}</h3>
                        <p className="text-sm text-slate-600">{ad.description}</p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Store Catalog Grid */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-slate-900">Store Catalog</h2>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {storeListings.length} items available
                    </span>
                  </div>

                  {storeListings.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                      This merchant has not published catalog items yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                      {storeListings.map((item) => {
                        const pr = effectiveListingUnitPrice(item);
                        return (
                          <article
                            key={item.id}
                            className="group rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between transition-shadow hover:shadow-sm"
                          >
                            <div>
                              <ProductVisualBox
                                imageUrl={item.image_url}
                                title={item.product}
                                category={item.category}
                              />
                              <div className="p-4 space-y-1.5">
                                <p className="text-xs text-slate-500 truncate">
                                  {item.category} · {item.unit}
                                  {item.units_remaining > 0 ? ` · ${item.units_remaining} left` : ''}
                                </p>
                                <h3 className="text-base font-semibold text-slate-900 line-clamp-1">
                                  {item.product}
                                </h3>
                                <div className="flex items-baseline gap-2 pt-1 tabular-nums">
                                  <span className="text-base font-bold text-slate-900">
                                    {formatKesAmount(pr.effective)}
                                  </span>
                                  {pr.hasDeal && (
                                    <>
                                      <span className="text-xs text-slate-400 line-through">
                                        {formatKesAmount(pr.regular)}
                                      </span>
                                      <span className="text-xs font-semibold text-emerald-700">
                                        -{pr.discountPct}%
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="px-4 pb-4 flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleAddToBag(item)}
                                className="flex-1 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors min-h-[40px]"
                              >
                                Add to Bag
                              </button>
                              <button
                                type="button"
                                onClick={() => openClaimModal(item)}
                                className="py-2 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors min-h-[40px] whitespace-nowrap"
                              >
                                Claim Voucher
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
          /* ---------------- MAIN MALL DIRECTORY VIEW ---------------- */
          <>
            {/* Section 1: Hero Spotlight Banner (1 dominant focal anchor) */}
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
                <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-center space-y-4">
                  <p className="text-xs font-medium text-emerald-700">{heroFeature.eyebrow}</p>
                  <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                    {heroFeature.title}
                  </h1>
                  <p className="text-sm sm:text-base text-slate-600 max-w-2xl leading-relaxed">
                    {heroFeature.subtitle}
                  </p>
                  {heroFeature.meta && (
                    <p className="text-xs text-slate-500">{heroFeature.meta}</p>
                  )}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={heroFeature.onAction}
                      className="px-5 py-2.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-sm font-semibold transition-colors min-h-[44px]"
                    >
                      {heroFeature.ctaLabel}
                    </button>
                  </div>
                </div>
                <div className="lg:col-span-5 bg-slate-100 min-h-[220px] lg:min-h-full">
                  {heroFeature.imageUrl ? (
                    <img
                      src={heroFeature.imageUrl}
                      alt={heroFeature.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full min-h-[220px] bg-gradient-to-br from-emerald-50 via-white to-slate-100 flex flex-col items-center justify-center p-6 text-center">
                      <Store className="w-10 h-10 text-emerald-700" />
                      <p className="mt-3 text-sm font-semibold text-slate-800">
                        Direct Merchant Settlement
                      </p>
                      <p className="mt-1 text-xs text-slate-500 max-w-[26ch]">
                        M-Pesa Till / Paybill goes straight to the shop owner
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Section 2: Search & Filter Controls */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-5 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search products, brands, or Kenyan shops..."
                    className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-slate-400 min-h-[42px]"
                  />
                </div>
                <div className="md:col-span-3">
                  <select
                    aria-label="Filter by County"
                    value={selectedCounty}
                    onChange={(e) => {
                      setSelectedCounty(e.target.value);
                      setSelectedTown('');
                    }}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-700 bg-white min-h-[42px]"
                  >
                    <option value="All">All 47 Counties</option>
                    {Array.from(new Set([...counties, ...KENYA_COUNTIES.map((k) => k.name)])).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <select
                    aria-label="Filter by Town"
                    value={selectedTown}
                    disabled={selectedCounty === 'All'}
                    onChange={(e) => setSelectedTown(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-700 bg-white disabled:bg-slate-50 disabled:text-slate-400 min-h-[42px]"
                  >
                    <option value="">All Towns</option>
                    {townOptions.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={() => setDealsOnly((cur) => !cur)}
                    className={`w-full px-3 py-2.5 rounded-lg border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors min-h-[42px] ${
                      dealsOnly
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5" />
                    Deals Only
                  </button>
                </div>
              </div>

              {/* Interactive Category Tabs */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {navCategories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[36px] ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Section 3: Flash Deals Strip */}
            {flashDeals.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-baseline justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">Flash Deals &amp; Offers</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Live merchant discounts redeemable online or at the POS counter
                    </p>
                  </div>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {flashDeals.length} active deals
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                  {flashDeals.slice(0, 8).map((deal) => {
                    const pr = effectiveListingUnitPrice(deal);
                    return (
                      <article
                        key={`deal_${deal.id}`}
                        className="group rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
                      >
                        <div>
                          <ProductVisualBox
                            imageUrl={deal.image_url}
                            title={deal.product}
                            category={deal.category}
                          />
                          <div className="p-4 space-y-1.5">
                            <p className="text-xs text-emerald-700 font-medium truncate">
                              -{pr.discountPct}% Off
                              {deal.promo_ends_at ? ` · Ends ${deal.promo_ends_at}` : ''}
                            </p>
                            <h3 className="text-sm font-semibold text-slate-900 line-clamp-1">
                              {deal.product}
                            </h3>
                            <p className="text-xs text-slate-500 truncate">
                              <button
                                type="button"
                                onClick={() =>
                                  openStore(deal.store_slug || deal.vendor_uid)
                                }
                                className="hover:text-slate-900 hover:underline text-left"
                              >
                                {deal.shop_name}
                              </button>{' '}
                              · {deal.town}
                            </p>
                            <div className="flex items-baseline gap-2 pt-1 tabular-nums">
                              <span className="text-base font-bold text-slate-900">
                                {formatKesAmount(pr.effective)}
                              </span>
                              <span className="text-xs text-slate-400 line-through">
                                {formatKesAmount(pr.regular)}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="px-4 pb-4 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleAddToBag(deal)}
                            className="flex-1 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold min-h-[38px]"
                          >
                            Add to Bag
                          </button>
                          <button
                            type="button"
                            onClick={() => openClaimModal(deal)}
                            className="py-2 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium min-h-[38px]"
                          >
                            Claim
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Section 4: Featured Verified Kenyan Stores */}
            {stores.length > 0 && (
              <section id="mall-stores-directory" className="space-y-4">
                <div className="flex items-baseline justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">Verified Stores Directory</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Open any merchant mini-page for shareable links and direct pickup or delivery
                    </p>
                  </div>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {stores.length} shops
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {stores.slice(0, 9).map((st) => (
                    <button
                      key={st.business_id}
                      type="button"
                      onClick={() => openStore(st.store_slug)}
                      className="text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-slate-300 transition-colors flex items-start gap-3.5"
                    >
                      <StoreAvatar name={st.shop_name} icon={st.icon} size="md" />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-slate-900 truncate">
                          {st.shop_name}
                        </h3>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {st.business_type} · {st.town}, {st.county}
                        </p>
                        <p className="text-xs text-slate-600 mt-2 tabular-nums">
                          {st.listing_count} items
                          {st.flash_deal_count > 0 ? ` · ${st.flash_deal_count} deals` : ''}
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

            {/* Section 5: Responsive Product Catalog Grid */}
            <section className="space-y-4">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="text-xl font-bold text-slate-900">
                  {dealsOnly ? 'Discounted Catalog' : 'Live Merchant Catalog'}
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  {listings.length} products
                </span>
              </div>

              {loading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="rounded-xl border border-slate-200 bg-white h-72 animate-pulse"
                    />
                  ))}
                </div>
              ) : error ? (
                <div className="rounded-xl border border-red-200 bg-white p-8 text-center space-y-3">
                  <p className="text-sm font-medium text-red-700">{error}</p>
                  <button
                    type="button"
                    onClick={() => void loadDirectory()}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : listings.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-800">
                    No matching products found
                  </p>
                  <p className="text-xs text-slate-500">
                    Try clearing your county, category, or Deals Only filter.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setSelectedCategory('All');
                      setSelectedCounty('All');
                      setSelectedTown('');
                      setDealsOnly(false);
                    }}
                    className="mt-2 px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {listings.map((item) => {
                    const pr = effectiveListingUnitPrice(item);
                    const storeSlug =
                      item.store_slug ||
                      storeByUid.get(item.vendor_uid)?.store_slug ||
                      item.vendor_uid;
                    return (
                      <article
                        key={item.id}
                        className="group rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between transition-shadow hover:shadow-sm"
                      >
                        <div>
                          <ProductVisualBox
                            imageUrl={item.image_url}
                            title={item.product}
                            category={item.category}
                          />
                          <div className="p-4 space-y-1.5">
                            <p className="text-xs text-slate-500 truncate">
                              {item.category} · {item.town}, {item.county}
                            </p>
                            <h3 className="text-base font-semibold text-slate-900 line-clamp-1">
                              {item.product}
                            </h3>
                            <p className="text-xs text-slate-600 truncate">
                              <button
                                type="button"
                                onClick={() => openStore(storeSlug)}
                                className="font-medium hover:text-slate-900 hover:underline"
                              >
                                {item.shop_name}
                              </button>
                              <span aria-hidden="true"> · </span>
                              <span>{item.unit}</span>
                              {item.units_remaining > 0
                                ? ` · ${item.units_remaining} in stock`
                                : ' · Check availability'}
                            </p>
                            <div className="flex items-baseline gap-2 pt-1 tabular-nums">
                              <span className="text-base font-bold text-slate-900">
                                {formatKesAmount(pr.effective)}
                              </span>
                              {pr.hasDeal && (
                                <>
                                  <span className="text-xs text-slate-400 line-through">
                                    {formatKesAmount(pr.regular)}
                                  </span>
                                  <span className="text-xs font-semibold text-emerald-700">
                                    -{pr.discountPct}%
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="px-4 pb-4 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleAddToBag(item)}
                            className="flex-1 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors min-h-[40px]"
                          >
                            + Add to Bag
                          </button>
                          <button
                            type="button"
                            onClick={() => openClaimModal(item)}
                            className="py-2 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors min-h-[40px] whitespace-nowrap"
                          >
                            Claim In-Store Voucher
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* ---------------- MULTI-VENDOR BAG SLIDE-OVER DRAWER ---------------- */}
      {bagOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-white h-full flex flex-col border-l border-slate-200">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Shopping Bag ({totalBagCount})
                </h2>
                <p className="text-xs text-slate-500">
                  Orders split cleanly per merchant with direct settlement
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBagOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                aria-label="Close bag"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {placedOrders ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-1">
                    <p className="text-sm font-bold text-emerald-900">
                      Order(s) Submitted Successfully
                    </p>
                    <p className="text-xs text-emerald-800">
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
                          className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900"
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
                    className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold"
                  >
                    Continue Shopping
                  </button>
                </div>
              ) : bagGroups.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <ShoppingBag className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">Your shopping bag is empty</p>
                  <p className="text-xs text-slate-500">
                    Add products from any Kenyan shop in Maze® Mall to check out.
                  </p>
                </div>
              ) : (
                <>
                  {/* Grouped Vendor Sections */}
                  {bagGroups.map((group) => (
                    <div
                      key={group.business_id}
                      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900">{group.shop_name}</span>
                        <span className="text-slate-500 tabular-nums">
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
                                <p className="text-sm font-medium text-slate-900 truncate">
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
                                  className="w-7 h-7 rounded border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50"
                                  aria-label="Decrease quantity"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-8 text-center text-xs font-semibold tabular-nums">
                                  {item.qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(item.business_id, item.sku_id, 1)}
                                  className="w-7 h-7 rounded border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50"
                                  aria-label="Increase quantity"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeCartItem(item.business_id, item.sku_id)}
                                  className="p-1.5 text-slate-400 hover:text-red-600"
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

                  {/* Fulfillment & Direct Payment Form */}
                  <form id="mall-checkout-form" onSubmit={handleCheckoutSubmit} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        Fulfillment Option
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setFulfillmentMode('CLICK_COLLECT')}
                          className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                            fulfillmentMode === 'CLICK_COLLECT'
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Store className="w-3.5 h-3.5" />
                          Click &amp; Collect
                        </button>
                        <button
                          type="button"
                          onClick={() => setFulfillmentMode('LOCAL_DELIVERY')}
                          className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                            fulfillmentMode === 'LOCAL_DELIVERY'
                              ? 'border-slate-900 bg-slate-900 text-white'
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
                      <label className="block text-xs font-semibold text-slate-700">
                        Direct Merchant Payment
                      </label>
                      <div className="space-y-2">
                        {bagTotals.anyStkSupported && (
                          <button
                            type="button"
                            onClick={() => setPaymentMethod('VENDOR_MPESA_STK')}
                            className={`w-full text-left p-3 rounded-lg border text-xs ${
                              paymentMethod === 'VENDOR_MPESA_STK'
                                ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            <p className="font-semibold">
                              Direct Vendor M-Pesa STK Push
                            </p>
                            <p className="text-[11px] opacity-80 mt-0.5">
                              Prompt sent straight from the merchant&apos;s own Paybill/Till
                            </p>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('CASH_ON_PICKUP_DELIVERY')}
                          className={`w-full text-left p-3 rounded-lg border text-xs ${
                            paymentMethod === 'CASH_ON_PICKUP_DELIVERY'
                              ? 'border-slate-900 bg-slate-50 text-slate-900'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <p className="font-semibold">Pay at Shop Counter or on Delivery</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Reserve inventory with an ORD code and settle directly with Cash or M-Pesa Till
                          </p>
                        </button>
                      </div>
                    </div>

                    {checkoutError && (
                      <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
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
                    <span>Items Subtotal ({bagGroups.length} merchant{bagGroups.length > 1 ? 's' : ''})</span>
                    <span>{formatKesAmount(bagTotals.itemsTotal)}</span>
                  </div>
                  {fulfillmentMode === 'LOCAL_DELIVERY' && (
                    <div className="flex justify-between text-slate-600">
                      <span>Delivery Fees</span>
                      <span>{formatKesAmount(bagTotals.deliveryTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold text-slate-900 pt-1 border-t border-slate-200">
                    <span>Total Due to Merchants</span>
                    <span>{formatKesAmount(bagTotals.grandTotal)}</span>
                  </div>
                </div>
                <button
                  type="submit"
                  form="mall-checkout-form"
                  disabled={checkoutBusy}
                  className="w-full py-3 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-60 text-white text-sm font-semibold transition-colors min-h-[44px]"
                >
                  {checkoutBusy ? 'Submitting Order...' : 'Confirm & Generate Order Code'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- INSTANT PROMO VOUCHER CLAIM MODAL ---------------- */}
      {claimTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-emerald-700" />
                <h3 className="text-sm font-bold text-slate-900">In-Store Promo Voucher</h3>
              </div>
              <button
                type="button"
                onClick={() => setClaimTarget(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5">
              {issuedClaim ? (
                <div className="text-center space-y-4">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500">
                      {claimTarget.shop_name} · {claimTarget.town}
                    </p>
                    <h4 className="text-base font-bold text-slate-900">{claimTarget.product}</h4>
                  </div>

                  <div className="flex justify-center">
                    <QrSvgGraphic
                      value={issuedClaim.code}
                      label="Present at Shop POS Counter"
                      sizePx={148}
                    />
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 py-2.5 px-4 flex items-center justify-between">
                    <span className="font-mono text-lg font-bold tracking-wider text-slate-900">
                      {issuedClaim.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(issuedClaim.code, 'Voucher code')}
                      className="text-xs font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedCode === issuedClaim.code ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    Present this code at the cashier POS counter to lock in your Maze® Mall rate
                    and KRA eTIMS receipt.
                  </p>

                  <button
                    type="button"
                    onClick={() => setClaimTarget(null)}
                    className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <form onSubmit={handleClaimVoucher} className="space-y-4">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                    <p className="text-xs text-slate-500">{claimTarget.shop_name}</p>
                    <p className="text-sm font-semibold text-slate-900">{claimTarget.product}</p>
                    <p className="text-xs text-emerald-700 font-semibold tabular-nums">
                      Voucher Price:{' '}
                      {formatKesAmount(effectiveListingUnitPrice(claimTarget).effective)}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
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
                    <label className="block text-xs font-medium text-slate-600 mb-1">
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
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {claimError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={claimBusy}
                    className="w-full py-2.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-60 text-white text-sm font-semibold min-h-[42px]"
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
