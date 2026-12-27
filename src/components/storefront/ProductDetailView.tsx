import React, { useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Heart,
  MapPin,
  MessageCircle,
  Minus,
  Plus,
  Share2,
  ShieldAlert,
  Store,
  Truck,
} from 'lucide-react';
import type { MarketplaceStoreDirectoryEntry, VendorListing } from '../../shared/types.ts';
import { BUSINESS_VERTICALS, type VerticalCustomField } from '../../shared/businessVerticals.ts';
import { PriceTag, formatKshFromMinor } from './PriceTag.tsx';
import type { ProductActionKind } from './ProductCard.tsx';

export interface ProductDetailViewProps {
  listing: VendorListing;
  storeMeta?: MarketplaceStoreDirectoryEntry | null;
  actionKind?: ProductActionKind;
  isWishlisted?: boolean;
  selectedLocationLabel?: string | null;
  onBack: () => void;
  onToggleWishlist?: (id: string) => void;
  onShare?: (listing: VendorListing) => void;
  onVisitStore?: (storeSlug: string) => void;
  onMessageStore?: (listing: VendorListing) => void;
  onPrimaryAction: (listing: VendorListing, qty: number, activeVariant: string | null) => void;
  /** Optional extra tabs/content (e.g. Voucher / Message Shop) rendered below the main details. */
  extraContent?: React.ReactNode;
  reviewsContent?: React.ReactNode;
}

function resolveVerticalCustomFields(listing: VendorListing): readonly VerticalCustomField[] {
  const key = (listing.business_type || listing.category || '').trim().toLowerCase();
  if (!key) return [];
  const match = BUSINESS_VERTICALS.find(
    (v) =>
      v.id.toLowerCase() === key ||
      v.gridLabel.toLowerCase() === key
  );
  return match?.customFields ?? [];
}

function extractRealImages(listing: VendorListing): string[] {
  const candidates: string[] = [];
  if (listing.image_url && listing.image_url.trim()) {
    candidates.push(listing.image_url.trim());
  }
  const extra = (listing as unknown as { images?: unknown }).images;
  if (Array.isArray(extra)) {
    for (const item of extra) {
      if (typeof item === 'string' && item.trim() && !candidates.includes(item.trim())) {
        candidates.push(item.trim());
      }
    }
  }
  return candidates;
}

function extractRealVariants(listing: VendorListing): string[] {
  const rawVariants = (listing as unknown as { variants?: unknown }).variants;
  if (Array.isArray(rawVariants)) {
    const list = rawVariants
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
    if (list.length > 0) return list;
  }
  if (listing.specs && listing.specs.trim()) {
    const parts = listing.specs
      .split(/[,|/]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1) return parts.slice(0, 6);
  }
  return [];
}

function getActionLabel(actionKind: ProductActionKind, totalFormatted: string): string {
  switch (actionKind) {
    case 'book':
      return 'Book';
    case 'enquire':
      return 'Enquire';
    case 'request':
      return 'Request';
    case 'ticket':
      return `Get ticket · ${totalFormatted}`;
    case 'subscribe':
      return `Subscribe · ${totalFormatted}`;
    case 'bag':
    default:
      return `Add to cart · ${totalFormatted}`;
  }
}

function isWeighedUnit(unit: string | null | undefined): string | null {
  if (!unit) return null;
  const u = unit.trim().toLowerCase();
  if (u === 'kg' || u === 'g' || u === 'l' || u === 'litres' || u === 'litre' || u === 'ml') {
    return unit.trim();
  }
  return null;
}

export const ProductDetailView: React.FC<ProductDetailViewProps> = ({
  listing,
  storeMeta,
  actionKind = 'bag',
  isWishlisted = false,
  selectedLocationLabel,
  onBack,
  onToggleWishlist,
  onShare,
  onVisitStore,
  onMessageStore,
  onPrimaryAction,
  extraContent,
  reviewsContent,
}) => {
  const images = extractRealImages(listing);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const variants = extractRealVariants(listing);
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);
  const [qty, setQty] = useState(1);

  const [descOpen, setDescOpen] = useState(true);
  const [specsOpen, setSpecsOpen] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);

  const hasPromo =
    typeof listing.promo_price === 'number' &&
    Number.isFinite(listing.promo_price) &&
    listing.promo_price > 0 &&
    listing.promo_price < listing.price;

  const effectivePrice = hasPromo ? (listing.promo_price as number) : listing.price;
  const priceMinor = Math.round(effectivePrice * 100);
  const oldPriceMinor = hasPromo ? Math.round(listing.price * 100) : null;
  const savedMinor = hasPromo ? Math.round((listing.price - effectivePrice) * 100) : 0;

  const storeSlug = listing.store_slug || storeMeta?.store_slug || listing.vendor_uid;
  const isVerifiedShop = Boolean(listing.verified_b2b_supplier);
  const areaLine = [listing.exact_location, listing.town, listing.county]
    .filter((v, i, arr) => Boolean(v && v.trim()) && arr.indexOf(v) === i)
    .join(', ');

  const showStockCount =
    listing.listing_type !== 'partner' && listing.platform_controlled_stock !== false;
  const inStock = !showStockCount || listing.units_remaining > 0;

  const customFields = resolveVerticalCustomFields(listing);
  const hasDeliverySettings = Boolean(storeMeta?.local_delivery_enabled);

  const weighedUnit = isWeighedUnit(listing.unit);
  const priceUnitSuffix =
    actionKind === 'enquire'
      ? '/ month'
      : actionKind === 'book'
        ? listing.unit || '/ session'
        : weighedUnit
          ? `/ ${weighedUnit}`
          : undefined;

  const totalFormatted = formatKshFromMinor(priceMinor * qty);
  const primaryLabel = getActionLabel(actionKind, totalFormatted);
  const activeVariant = variants.length > 0 ? variants[activeVariantIdx] ?? variants[0] : null;
  const activeImage = images[activeImageIdx] ?? images[0] ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={listing.product}
      className="fixed inset-0 z-50 bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto"
    >
      {/* Desktop & Tablet (>=768px) Header with Breadcrumb */}
      <header className="hidden md:block sticky top-0 z-20 bg-[#F8F8F8]/95 dark:bg-black/95 backdrop-blur-md border-b border-[#E5E5E7] dark:border-[#2C2C2E]">
        <div className="max-w-[1200px] mx-auto px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to catalog"
              className="inline-flex items-center gap-2 text-xs font-semibold text-[#141414] dark:text-white hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white rounded-full pr-2"
            >
              <span className="w-8 h-8 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center shrink-0">
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
              </span>
              <span>Back</span>
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-[#7A7A7E] dark:text-[#B4B4BA] truncate">
              <span>Marketplace</span>
              <span aria-hidden="true">/</span>
              <span>{listing.category || 'Catalog'}</span>
              <span aria-hidden="true">/</span>
              <span className="text-[#141414] dark:text-white font-medium truncate">
                {listing.product}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onShare && (
              <button
                type="button"
                onClick={() => onShare(listing)}
                aria-label="Share product"
                className="w-9 h-9 rounded-full bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center text-[#141414] dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white"
              >
                <Share2 className="w-4 h-4" strokeWidth={1.5} />
              </button>
            )}
            {onToggleWishlist && (
              <button
                type="button"
                onClick={() => onToggleWishlist(listing.id)}
                aria-label={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
                className={`w-9 h-9 rounded-full flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white ${
                  isWishlisted
                    ? 'bg-[#FFE4E6] text-[#BE123C] dark:bg-[#4C0519] dark:text-[#FDA4AF]'
                    : 'bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white'
                }`}
              >
                <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} strokeWidth={1.5} />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 md:px-6 pt-3 md:pt-6 pb-28 md:pb-12">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 lg:gap-10 items-start">
          {/* Left Column (55% -> 7/12 cols on md+): Sticky Gallery */}
          <div className="md:col-span-7 md:sticky md:top-20 space-y-3">
            <div className="relative rounded-[24px] bg-[#F0F0F2] dark:bg-[#141414] aspect-square md:aspect-[4/3] max-h-[520px] w-full flex items-center justify-center overflow-hidden">
              {/* Mobile (<768px) Floating Safe-Area Controls */}
              <div className="md:hidden absolute inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-10 flex items-center justify-between pointer-events-none">
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="Back to catalog"
                  className="pointer-events-auto w-10 h-10 rounded-full bg-white/95 dark:bg-[#141414]/95 text-[#141414] dark:text-white border border-[#E5E5E7] dark:border-[#2C2C2E] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                </button>

                <div className="pointer-events-auto flex items-center gap-2">
                  {onToggleWishlist && (
                    <button
                      type="button"
                      onClick={() => onToggleWishlist(listing.id)}
                      aria-label={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
                      className={`w-10 h-10 rounded-full border border-[#E5E5E7] dark:border-[#2C2C2E] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] ${
                        isWishlisted
                          ? 'bg-[#FFE4E6] text-[#BE123C] dark:bg-[#4C0519] dark:text-[#FDA4AF]'
                          : 'bg-white/95 dark:bg-[#141414]/95 text-[#141414] dark:text-white'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} strokeWidth={1.5} />
                    </button>
                  )}
                  {onShare && (
                    <button
                      type="button"
                      onClick={() => onShare(listing)}
                      aria-label="Share product"
                      className="w-10 h-10 rounded-full bg-white/95 dark:bg-[#141414]/95 text-[#141414] dark:text-white border border-[#E5E5E7] dark:border-[#2C2C2E] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
                    >
                      <Share2 className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              </div>

              {activeImage ? (
                <img
                  src={activeImage}
                  alt={listing.product}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="crisp-studio-img w-full h-full object-contain p-6 md:p-10"
                />
              ) : (
                <div className="flex flex-col items-center justify-center text-[#7A7A7E] dark:text-[#B4B4BA] p-8">
                  <Store className="w-12 h-12 mb-2" strokeWidth={1.5} />
                  <span className="text-xs font-medium">{listing.category || 'Product'}</span>
                </div>
              )}
            </div>

            {/* Thumbnail Strip ONLY when >1 real image exists */}
            {images.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {images.map((src, idx) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setActiveImageIdx(idx)}
                    aria-label={`View image ${idx + 1} of ${images.length}`}
                    className={`w-16 h-16 rounded-[12px] bg-[#F0F0F2] dark:bg-[#141414] overflow-hidden shrink-0 border ${
                      activeImageIdx === idx
                        ? 'ring-2 ring-[#141414] dark:ring-white border-transparent'
                        : 'border-[#E5E5E7] dark:border-[#2C2C2E]'
                    }`}
                  >
                    <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="crisp-studio-img w-full h-full object-contain p-1.5" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Column (45% -> 5/12 cols on md+): Details, Storefront, Variants, Accordions, Inline CTA */}
          <div className="md:col-span-5 space-y-5 min-w-0">
            {/* Brand + Promo Pill */}
            {(listing.brand || hasPromo || listing.promo_label) && (
              <div className="flex flex-wrap items-center gap-2">
                {listing.brand && (
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#7A7A7E] dark:text-[#B4B4BA]">
                    {listing.brand}
                  </span>
                )}
                {(hasPromo || listing.promo_label) && (
                  <span className="px-2.5 py-1 rounded-full bg-[#FFE4E6] text-[#BE123C] dark:bg-[#4C0519] dark:text-[#FDA4AF] text-[11px] font-semibold tabular-nums">
                    {hasPromo
                      ? `Save ${formatKshFromMinor(savedMinor)}`
                      : listing.promo_label}
                  </span>
                )}
              </div>
            )}

            {/* Title Left, PriceTag Right */}
            <div className="flex items-start justify-between gap-4">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#141414] dark:text-white leading-snug min-w-0">
                {listing.product}
              </h1>
              <div className="text-right shrink-0">
                <PriceTag
                  amountMinor={priceMinor}
                  oldAmountMinor={oldPriceMinor}
                  unit={priceUnitSuffix}
                  className="text-lg sm:text-xl justify-end"
                />
              </div>
            </div>

            {/* ActionKind-specific metadata */}
            {actionKind === 'book' && listing.unit && (
              <p className="text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">
                Duration: <span className="text-[#141414] dark:text-white font-semibold">{listing.unit}</span>
              </p>
            )}

            {actionKind === 'request' && (
              <div className="rounded-[12px] bg-[#FEF3C7] dark:bg-[#451A03] px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[#B45309] dark:text-[#FCD34D]">
                <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span>
                  Restricted item · {listing.shop_name} licence verification required before fulfilment.
                </span>
              </div>
            )}

            {/* Verified Storefront Card */}
            <div className="rounded-[20px] bg-[#FFFFFF] dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-[12px] bg-[#F0F0F2] dark:bg-[#141414] flex items-center justify-center shrink-0 text-[#141414] dark:text-white">
                  <Store className="w-5 h-5" strokeWidth={1.5} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <p className="text-sm font-semibold text-[#141414] dark:text-white truncate">
                      {listing.shop_name}
                    </p>
                    {isVerifiedShop && (
                      <BadgeCheck
                        className="w-4 h-4 text-[#15803D] dark:text-[#86EFAC] shrink-0"
                        strokeWidth={1.5}
                        aria-label="Verified store"
                      />
                    )}
                  </div>
                  {areaLine && (
                    <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] truncate">
                      {areaLine}
                    </p>
                  )}
                  {listing.store_aisle && (
                    <p className="text-xs font-semibold text-[#141414] dark:text-white">
                      Find it in {listing.store_aisle}{listing.store_aisle_code ? ` · ${listing.store_aisle_code}` : ''}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onMessageStore && (
                  <button
                    type="button"
                    onClick={() => onMessageStore(listing)}
                    aria-label={`Message ${listing.shop_name}`}
                    className="w-9 h-9 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-white flex items-center justify-center hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
                  >
                    <MessageCircle className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                )}
                {onVisitStore && (
                  <button
                    type="button"
                    onClick={() => onVisitStore(storeSlug)}
                    className="px-3.5 py-2 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs font-semibold text-[#141414] dark:text-white hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
                  >
                    Visit Store
                  </button>
                )}
              </div>
            </div>

            {/* Variant Swatches ONLY when real variants exist */}
            {variants.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">
                  Variant:{' '}
                  <span className="font-semibold text-[#141414] dark:text-white">
                    {activeVariant}
                  </span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {variants.map((opt, idx) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setActiveVariantIdx(idx)}
                      className={`min-w-[48px] h-12 px-3 rounded-[12px] text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] ${
                        activeVariantIdx === idx
                          ? 'ring-2 ring-[#141414] dark:ring-white bg-[#FFFFFF] dark:bg-[#141414] text-[#141414] dark:text-white'
                          : 'bg-[#F0F0F2] dark:bg-[#141414] text-[#141414] dark:text-[#B4B4BA]'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Stock Line with Green Dot */}
            <div className="flex items-center gap-2 text-xs font-medium text-[#141414] dark:text-white tabular-nums">
              <span
                className={`w-2 h-2 rounded-full ${
                  inStock ? 'bg-[#15803D] dark:bg-[#86EFAC]' : 'bg-[#DC2626]'
                }`}
                aria-hidden="true"
              />
              <span>
                {inStock ? 'In stock' : 'Out of stock'}
                {inStock && showStockCount ? ` · ${listing.units_remaining} available` : ''}
              </span>
            </div>

            {/* Inline Desktop Action Bar (>=768px) */}
            <div className="hidden md:flex items-center gap-3 pt-1">
              {actionKind !== 'request' && (
                <div className="inline-flex items-center h-12 rounded-full bg-[#F0F0F2] dark:bg-[#141414] px-2">
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    aria-label="Decrease quantity"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#141414] dark:text-white"
                  >
                    <Minus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                  <span className="min-w-[2.5rem] px-1 text-center text-sm font-semibold tabular-nums text-[#141414] dark:text-white">
                    {weighedUnit ? `${qty} ${weighedUnit}` : qty}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQty((q) => q + 1)}
                    aria-label="Increase quantity"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#141414] dark:text-white"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={!inStock && actionKind === 'bag'}
                onClick={() => onPrimaryAction(listing, qty, activeVariant)}
                className="flex-1 h-12 rounded-full bg-[#C94F03] border border-[#FDBA74] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] text-white text-sm font-semibold hover:bg-[#B84300] disabled:opacity-50 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C94F03]"
              >
                {primaryLabel}
              </button>
            </div>

            {/* Accordions */}
            <div className="divide-y divide-[#E5E5E7] dark:divide-[#2C2C2E] border-y border-[#E5E5E7] dark:border-[#2C2C2E]">
              {/* Description Accordion */}
              <div>
                <button
                  type="button"
                  aria-expanded={descOpen}
                  aria-controls="pdp-desc-panel"
                  onClick={() => setDescOpen((v) => !v)}
                  className="w-full py-3.5 flex items-center justify-between text-left text-sm font-semibold text-[#141414] dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
                >
                  <span>Description</span>
                  {descOpen ? (
                    <ChevronUp className="w-4 h-4 text-[#7A7A7E]" strokeWidth={1.5} />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#7A7A7E]" strokeWidth={1.5} />
                  )}
                </button>
                {descOpen && (
                  <div id="pdp-desc-panel" className="pb-4 text-xs sm:text-sm text-[#7A7A7E] dark:text-[#B4B4BA] leading-relaxed">
                    Sold by {listing.shop_name}
                    {areaLine ? ` in ${areaLine}` : ''}.
                    {listing.specs ? ` ${listing.specs}.` : ''}
                  </div>
                )}
              </div>

              {/* Specifications Accordion (hidden when no customFields) */}
              {customFields.length > 0 && (
                <div>
                  <button
                    type="button"
                    aria-expanded={specsOpen}
                    aria-controls="pdp-specs-panel"
                    onClick={() => setSpecsOpen((v) => !v)}
                    className="w-full py-3.5 flex items-center justify-between text-left text-sm font-semibold text-[#141414] dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
                  >
                    <span>Specifications</span>
                    {specsOpen ? (
                      <ChevronUp className="w-4 h-4 text-[#7A7A7E]" strokeWidth={1.5} />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#7A7A7E]" strokeWidth={1.5} />
                    )}
                  </button>
                  {specsOpen && (
                    <div id="pdp-specs-panel" className="pb-4 space-y-2">
                      {customFields.map((field) => (
                        <div key={field.key} className="flex items-center justify-between text-xs gap-4">
                          <span className="text-[#7A7A7E] dark:text-[#B4B4BA]">{field.label}</span>
                          <span className="font-medium text-[#141414] dark:text-white text-right">
                            {field.placeholder || 'Standard'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Delivery and Returns Accordion (hidden when shop has no delivery/pickup settings) */}
              {hasDeliverySettings && (
                <div>
                  <button
                    type="button"
                    aria-expanded={deliveryOpen}
                    aria-controls="pdp-delivery-panel"
                    onClick={() => setDeliveryOpen((v) => !v)}
                    className="w-full py-3.5 flex items-center justify-between text-left text-sm font-semibold text-[#141414] dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
                  >
                    <span>Delivery &amp; Returns</span>
                    {deliveryOpen ? (
                      <ChevronUp className="w-4 h-4 text-[#7A7A7E]" strokeWidth={1.5} />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#7A7A7E]" strokeWidth={1.5} />
                    )}
                  </button>
                  {deliveryOpen && (
                    <div id="pdp-delivery-panel" className="pb-4 space-y-2 text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">
                      <div className="flex items-center gap-2 text-[#141414] dark:text-white">
                        <MapPin className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        <span>
                          Delivery area: {selectedLocationLabel || listing.town || listing.county || 'Local area'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Truck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        <span>
                          {storeMeta?.local_delivery_enabled
                            ? `Local delivery (${formatKshFromMinor(
                                Math.round((storeMeta.local_delivery_fee_kes || 0) * 100)
                              )})`
                            : 'Click & Collect counter pickup'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {extraContent}
            {reviewsContent}
          </div>
        </div>
      </main>

      {/* Mobile (<768px) Sticky Bottom Bar: 35% stepper, 65% primary action */}
      <div className="md:hidden fixed inset-x-0 bottom-0 z-30 bg-[#FFFFFF]/95 dark:bg-[#0A0A0A]/95 backdrop-blur-md border-t border-[#E5E5E7] dark:border-[#2C2C2E] px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-2.5">
          {actionKind !== 'request' ? (
            <div className="w-[35%] inline-flex items-center justify-between h-12 rounded-full bg-[#F0F0F2] dark:bg-[#141414] px-2">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                aria-label="Decrease quantity"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#141414] dark:text-white"
              >
                <Minus className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
              <span className="text-xs font-semibold tabular-nums text-[#141414] dark:text-white">
                {weighedUnit ? `${qty} ${weighedUnit}` : qty}
              </span>
              <button
                type="button"
                onClick={() => setQty((q) => q + 1)}
                aria-label="Increase quantity"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#141414] dark:text-white"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          ) : null}

          <button
            type="button"
            disabled={!inStock && actionKind === 'bag'}
            onClick={() => onPrimaryAction(listing, qty, activeVariant)}
            className={`${
              actionKind === 'request' ? 'w-full' : 'w-[65%]'
            } h-12 rounded-full bg-[#141414] dark:bg-white text-white dark:text-[#141414] text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]`}
          >
            {primaryLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
