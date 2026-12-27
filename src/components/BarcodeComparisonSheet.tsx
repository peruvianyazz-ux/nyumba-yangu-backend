import { MazeSelect } from './MazeSelect.tsx';
import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  MapPin,
  MessageCircle,
  Plus,
  ScanBarcode,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { canShopperSeeFullPrice, formatKes } from '../shared/summaryCore.ts';
import type { ConsumerLocationPreference } from '../shared/kenyaLocations.ts';
import { compareCatalogAndVendorPrices } from '../shared/canonicalProduct.ts';
import type {
  ExtraCatalogItem,
  MarketPriceEntry,
  Product,
  ShoppingTrip,
  VendorListing,
} from '../shared/types.ts';
import { formatCustomFieldBadges, getBusinessVertical } from '../shared/businessVerticals.ts';
import { ProductThumbnail, resolveProductThumbnailUrl } from './ProductThumbnail.tsx';
import { StoreAvatar } from './StoreIconPicker.tsx';

interface BarcodeComparisonSheetProps {
  open: boolean;
  barcode?: string;
  queryName?: string;
  brand?: string;
  unit?: string;
  vendorListings: VendorListing[];
  marketPrices: MarketPriceEntry[];
  extraCatalog?: ExtraCatalogItem[];
  householdProducts?: Product[];
  trips: ShoppingTrip[];
  consumerLocation?: ConsumerLocationPreference | null;
  onClose: () => void;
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
      image_url?: string;
    }
  ) => void;
  onMessageUser?: (targetUid: string, targetUsername: string, topic?: string) => void;
  onScanAnother?: () => void;
  onVerifyPrice?: (prefill: {
    product: string;
    brand?: string;
    barcode?: string;
    unit: string;
    price?: number;
    store?: string;
  }) => void;
}

export const BarcodeComparisonSheet: React.FC<BarcodeComparisonSheetProps> = ({
  open,
  barcode,
  queryName,
  brand,
  unit,
  vendorListings,
  marketPrices,
  extraCatalog = [],
  householdProducts = [],
  trips,
  consumerLocation = null,
  onClose,
  onAddToTrip,
  onMessageUser,
  onScanAnother,
  onVerifyPrice,
}) => {
  const activeTrips = useMemo(() => trips.filter((t) => !t.done), [trips]);
  const [selectedTripId, setSelectedTripId] = useState<string>(activeTrips[0]?.id || trips[0]?.id || '');
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);

  const comparison = useMemo(() => {
    if (!open) return null;
    return compareCatalogAndVendorPrices({
      barcode,
      queryName,
      brand,
      unit,
      vendorListings,
      marketPrices,
      extraCatalog,
      householdProducts,
    });
  }, [open, barcode, queryName, brand, unit, vendorListings, marketPrices, extraCatalog, householdProducts]);

  if (!open || !comparison) return null;

  const { canonicalHeader, storeOffers, crowdOffers, catalogMatches } = comparison;
  const effectiveTripId =
    selectedTripId && trips.some((t) => t.id === selectedTripId)
      ? selectedTripId
      : activeTrips[0]?.id || trips[0]?.id || '';

  const primaryListingImageUrl =
    storeOffers.find((o) => Boolean(o.listing.image_url))?.listing.image_url ||
    crowdOffers.find((o) => Boolean(o.entry.image_url))?.entry.image_url ||
    catalogMatches.find((c) => Boolean(c.image_url))?.image_url ||
    resolveProductThumbnailUrl({
      product: canonicalHeader.title,
      brand: canonicalHeader.brand,
      unit: canonicalHeader.unit,
      barcode: canonicalHeader.barcode,
      canonicalKey: canonicalHeader.canonicalKey,
      vendorListings,
      marketPrices,
      products: householdProducts,
      extraCatalog,
    });

  const triggerAddToTrip = (priceOverride?: number, listingOverride?: VendorListing) => {
    if (!onAddToTrip) return;
    const estPrice =
      typeof priceOverride === 'number' && priceOverride > 0
        ? priceOverride
        : canonicalHeader.lowestVendorPrice ||
          catalogMatches[0]?.ref_price ||
          crowdOffers[0]?.entry.price ||
          0;
    const specsNote = listingOverride?.specs || canonicalHeader.specs;
    const itemImageUrl = listingOverride?.image_url || primaryListingImageUrl;
    onAddToTrip(effectiveTripId, {
      product: canonicalHeader.title,
      brand: canonicalHeader.brand || undefined,
      unit: canonicalHeader.unit || 'unit(s)',
      est_price: estPrice,
      qty: 1,
      ...(listingOverride?.shop_name ? { preferred_shop: listingOverride.shop_name } : {}),
      ...(listingOverride?.id ? { vendor_listing_id: listingOverride.id } : {}),
      ...(specsNote ? { specs_note: specsNote } : {}),
      ...(itemImageUrl ? { image_url: itemImageUrl } : {}),
    });
    setAddedFeedback(
      listingOverride?.shop_name
        ? `Added to Planner (${listingOverride.shop_name})`
        : 'Added to shopping trip in Planner'
    );
    setTimeout(() => setAddedFeedback(null), 2600);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Price and stock comparison for ${canonicalHeader.title}`}
    >
      <div className="bento-glass w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-white/90">
        {/* Canonical Product Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 flex items-start justify-between gap-3 bg-white/80 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <ProductThumbnail
              title={canonicalHeader.title}
              department={canonicalHeader.department}
              imageUrl={primaryListingImageUrl}
              size="lg"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200/80">
                  Live Store Radar
                </span>
                {canonicalHeader.barcode && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono border border-slate-200">
                    EAN: {canonicalHeader.barcode}
                  </span>
                )}
              </div>
              <h3 className="mt-1 text-base sm:text-lg font-bold text-slate-900 truncate">
                {canonicalHeader.title}
              </h3>
              <p className="text-xs text-slate-600 truncate">
                {[canonicalHeader.brand, canonicalHeader.unit, canonicalHeader.department]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {canonicalHeader.specs && (
                <p className="mt-0.5 text-[11px] font-medium text-slate-700 truncate">
                  Specs: {canonicalHeader.specs}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {onVerifyPrice && (
              <button
                type="button"
                onClick={() => {
                  const suggestedPrice =
                    canonicalHeader.lowestVendorPrice ||
                    catalogMatches[0]?.verified_price ||
                    catalogMatches[0]?.ref_price ||
                    crowdOffers[0]?.entry.price ||
                    undefined;
                  onVerifyPrice({
                    product: canonicalHeader.title,
                    brand: canonicalHeader.brand || undefined,
                    barcode: canonicalHeader.barcode || barcode || undefined,
                    unit: canonicalHeader.unit || 'unit(s)',
                    price: suggestedPrice || undefined,
                    store: storeOffers[0]?.listing.shop_name || crowdOffers[0]?.entry.store || undefined,
                  });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                Verify Price
              </button>
            )}
            {onScanAnother && (
              <button
                type="button"
                onClick={onScanAnother}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ScanBarcode className="w-3.5 h-3.5 text-[#1F5FCF]" />
                Scan
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close price comparison"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Summary Strip + Add to Shopping Trip Bar */}
        <div className="px-5 py-3 bg-gradient-to-r from-amber-50/90 via-white/80 to-sky-50/90 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="text-xs text-slate-700">
            {canonicalHeader.lowestVendorPrice !== null ? (
              <span>
                Cheapest nearby:{' '}
                <strong className="text-sm text-emerald-700 tabular-nums">
                  {formatKes(canonicalHeader.lowestVendorPrice)}
                </strong>{' '}
                · {canonicalHeader.inStockStoreCount} store
                {canonicalHeader.inStockStoreCount === 1 ? '' : 's'} in stock
              </span>
            ) : (
              <span>
                {crowdOffers.length > 0
                  ? `${crowdOffers.length} community price report${crowdOffers.length === 1 ? '' : 's'} found`
                  : 'No live local shop stock match for this item yet'}
              </span>
            )}
          </div>

          {onAddToTrip && (
            <div className="flex items-center gap-2 flex-wrap">
              {trips.length > 0 && (
                <MazeSelect
                  value={effectiveTripId}
                  onChange={(e) => setSelectedTripId(e.target.value)}
                  aria-label="Select shopping trip"
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-800 max-w-[180px]"
                >
                  {trips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} ({t.date})
                    </option>
                  ))}
                </MazeSelect>
              )}
              <button
                type="button"
                onClick={() => triggerAddToTrip()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1F5FCF] hover:bg-[#194EB0] text-white text-xs font-bold shadow-xs transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add to Shopping Trip
              </button>
            </div>
          )}
        </div>

        {addedFeedback && (
          <div className="mx-5 mt-3 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 flex items-center gap-2 shrink-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{addedFeedback}</span>
          </div>
        )}

        {/* Store-by-Store Live Price & Stock Table + Community Reports */}
        <div className="p-5 overflow-y-auto space-y-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
                <ShoppingBag className="w-3.5 h-3.5 text-[#2EAB48]" />
                Nearby Business Stock ({storeOffers.length})
              </h4>
              <span className="text-[11px] text-slate-500">Sorted cheapest first</span>
            </div>

            {storeOffers.length === 0 ? (
              <div className="rounded-2xl bg-slate-50/90 border border-slate-200/90 p-4 text-xs text-slate-600">
                No registered Maze® Business shop currently lists this barcode or product name in live inventory.
              </div>
            ) : (
              <div className="space-y-2.5">
                {storeOffers.map((offer, idx) => {
                  const { listing } = offer;
                  const vertical = getBusinessVertical(listing.business_type || listing.category);
                  const customBadges = formatCustomFieldBadges(listing.custom_fields, vertical.id, 6);
                  const toneClasses =
                    offer.stockTone === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : offer.stockTone === 'warn'
                        ? 'bg-amber-50 text-amber-900 border-amber-200'
                        : 'bg-red-50 text-red-800 border-red-200';

                  const priceVis = canShopperSeeFullPrice(listing, consumerLocation);
                  const effectiveOfferPrice =
                    listing.promo_price && listing.promo_price > 0 ? listing.promo_price : listing.price;

                  return (
                    <div
                      key={listing.id}
                      className={`rounded-2xl border p-3.5 bg-white/95 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        idx === 0 && offer.inStock
                          ? 'border-emerald-300 ring-1 ring-emerald-200/70'
                          : 'border-slate-200/90'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <ProductThumbnail
                          title={listing.product}
                          department={vertical.id}
                          imageUrl={listing.image_url || primaryListingImageUrl}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <StoreAvatar
                              icon={listing.vendor_icon}
                              name={listing.shop_name}
                              role="vendor"
                              size="xs"
                              verified
                            />
                            <p className="text-sm font-bold text-slate-900 break-words whitespace-normal leading-snug">
                              {listing.shop_name}
                            </p>
                            <span
                              className="px-2 py-0.5 rounded-md border text-[10px] font-bold"
                              style={{
                                backgroundColor: vertical.theme.tintBgCss,
                                borderColor: vertical.theme.tintBorderCss,
                                color: vertical.theme.tintTextHex,
                              }}
                            >
                              {vertical.shortLabel}
                            </span>
                            {listing.item_mode && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                                {listing.item_mode}
                              </span>
                            )}
                            {idx === 0 && offer.inStock && priceVis.visible && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                                BEST PRICE
                              </span>
                            )}
                            {(listing.promo_price || listing.promo_label) && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold">
                                <Tag className="w-2.5 h-2.5" />
                                {listing.promo_label || 'OFFER'}
                              </span>
                            )}
                            {offer.matchType === 'exact_barcode' && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 text-[10px] font-semibold">
                                Exact Barcode
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 flex items-center gap-1 truncate mt-0.5">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>
                              {[listing.exact_location, listing.town, listing.county]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </p>
                          {customBadges.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {customBadges.map((badge) => (
                                <span
                                  key={badge.key}
                                  className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium"
                                >
                                  <span className="text-slate-500">{badge.label}:</span> {badge.value}
                                </span>
                              ))}
                            </div>
                          )}
                          {listing.specs && (
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              Specs: {listing.specs}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <div className="text-left sm:text-right">
                          {priceVis.visible ? (
                            <p className="text-sm font-extrabold text-slate-900 tabular-nums">
                              {formatKes(effectiveOfferPrice)}{' '}
                              <span className="text-[11px] font-normal text-slate-500">
                                / {listing.unit}
                              </span>
                              {listing.promo_price && listing.promo_price > 0 && listing.price > listing.promo_price && (
                                <span className="block text-[10px] text-slate-400 line-through">
                                  {formatKes(listing.price)}
                                </span>
                              )}
                            </p>
                          ) : listing.promo_price && listing.promo_price > 0 ? (
                            <p className="text-sm font-extrabold text-amber-700 tabular-nums">
                              Offer {formatKes(listing.promo_price)}
                              <span className="block text-[10px] font-normal text-slate-500">
                                Shelf price local/hidden
                              </span>
                            </p>
                          ) : (
                            <p className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5">
                              <Lock className="w-3 h-3" />
                              In-store price
                            </p>
                          )}
                          <span
                            className={`inline-block mt-0.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${toneClasses}`}
                          >
                            {offer.stockLabel}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {onAddToTrip && (priceVis.visible || (listing.promo_price && listing.promo_price > 0)) && (
                            <button
                              type="button"
                              onClick={() => triggerAddToTrip(effectiveOfferPrice, listing)}
                              title={`Add from ${listing.shop_name} to Shopping Trip`}
                              className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-blue-50 text-[#1F5FCF]"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          )}
                          {onMessageUser && listing.allow_message && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onMessageUser(
                                  listing.vendor_uid,
                                  listing.vendor_username,
                                  `Stock inquiry: ${canonicalHeader.title} (${
                                    priceVis.visible ? formatKes(effectiveOfferPrice) : 'Price & Stock check'
                                  })`
                                );
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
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
            )}
          </div>

          {crowdOffers.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-amber-600" />
                Community Crowd Reports ({crowdOffers.length})
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {crowdOffers.slice(0, 6).map(({ entry }) => {
                  const entryThumb = resolveProductThumbnailUrl({
                    product: entry.product,
                    brand: entry.brand,
                    unit: String(entry.unit || ''),
                    barcode: entry.barcode,
                    imageUrl: entry.image_url || primaryListingImageUrl,
                    vendorListings,
                    marketPrices,
                    products: householdProducts,
                    extraCatalog,
                  });
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-slate-200/90 bg-white/85 px-3 py-2.5 flex items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ProductThumbnail
                          title={entry.product}
                          department={canonicalHeader.department}
                          imageUrl={entryThumb}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{entry.store}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {entry.product} · {entry.date}
                          </p>
                        </div>
                      </div>
                      <span className="font-bold text-slate-900 tabular-nums shrink-0">
                        {formatKes(entry.price)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {catalogMatches.length > 0 && storeOffers.length === 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Kenyan Retail Reference Guide
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {catalogMatches.slice(0, 4).map((item) => {
                  const catalogThumb = resolveProductThumbnailUrl({
                    product: item.name,
                    brand: item.brand,
                    unit: item.unit,
                    barcode: item.barcode,
                    canonicalKey: item.canonical_key,
                    imageUrl: item.image_url || primaryListingImageUrl,
                    vendorListings,
                    marketPrices,
                    products: householdProducts,
                    extraCatalog,
                  });
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 bg-white/85 px-3 py-2.5 flex items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ProductThumbnail
                          title={item.name}
                          department={item.department}
                          imageUrl={catalogThumb}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{item.name}</p>
                          <p className="text-[11px] text-slate-500 truncate">{item.store_hint}</p>
                        </div>
                      </div>
                      <span className="font-bold text-slate-900 tabular-nums shrink-0">
                        ~{formatKes(item.ref_price)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
