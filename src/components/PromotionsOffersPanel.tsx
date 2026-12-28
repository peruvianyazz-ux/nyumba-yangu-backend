import { MazeSelect } from './MazeSelect.tsx';
import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  ExternalLink,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  Store,
  Tag,
  X,
} from 'lucide-react';
import { formatDisplayDate, formatKes, isAdLive } from '../shared/summaryCore.ts';
import { computePromoSavings } from '../shared/syncCore.ts';
import { KENYA_COUNTIES, type ConsumerLocationPreference } from '../shared/kenyaLocations.ts';
import { BUSINESS_VERTICALS, getBusinessVertical } from '../shared/businessVerticals.ts';
import type { ShoppingTrip, SponsoredAd } from '../shared/types.ts';
import { resolveRenderableMediaUrl } from './ProductThumbnail.tsx';
import { StoreAvatar } from './StoreIconPicker.tsx';

interface PromotionsOffersPanelProps {
  ads: SponsoredAd[];
  consumerLocation?: ConsumerLocationPreference | null;
  trips?: ShoppingTrip[];
  defaultTripId?: string;
  userUid?: string;
  onAddToTrip?: (
    tripId: string,
    item: {
      product: string;
      brand?: string;
      unit: string;
      est_price: number;
      qty: number;
      preferred_shop?: string;
      specs_note?: string;
      destination_county?: string;
      destination_town?: string;
      image_url?: string;
    }
  ) => void;
  onMessageUser?: (
    targetUid: string,
    targetUsername: string,
    topic?: string,
    meta?: { shop_name?: string; icon?: string; role?: 'consumer' | 'vendor' | 'admin' }
  ) => void;
  onBrowseVendors?: () => void;
}

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const PromotionsOffersPanel: React.FC<PromotionsOffersPanelProps> = ({
  ads,
  consumerLocation = null,
  trips = [],
  defaultTripId = '',
  userUid,
  onAddToTrip,
  onMessageUser,
  onBrowseVendors,
}) => {
  const [query, setQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('All');
  const [countyFilter, setCountyFilter] = useState('All');
  const [dekutCorridorOnly, setDekutCorridorOnly] = useState(false);
  const [detailAd, setDetailAd] = useState<SponsoredAd | null>(null);
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  const openTrips = useMemo(() => trips.filter((t) => !t.done), [trips]);
  const resolvedTripId = defaultTripId || openTrips[0]?.id || trips[0]?.id || '';

  const liveAds = useMemo(() => {
    const nowIso = new Date().toISOString().slice(0, 10);
    return ads.filter((ad) => {
      if (!isAdLive(ad)) return false;
      if (ad.valid_until && /^\d{4}-\d{2}-\d{2}$/.test(ad.valid_until) && ad.valid_until < nowIso) {
        return false;
      }
      return true;
    });
  }, [ads]);

  const filteredPromos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return liveAds.filter((ad) => {
      if (deptFilter !== 'All') {
        const adDept = (ad.department || '').trim().toLowerCase();
        const vConfig = getBusinessVertical(deptFilter);
        const targetId = vConfig.id.toLowerCase();
        const targetShort = vConfig.shortLabel.toLowerCase();
        if (adDept !== deptFilter.toLowerCase() && adDept !== targetId && adDept !== targetShort) {
          return false;
        }
      }
      if (countyFilter !== 'All') {
        const hayLoc = `${ad.county || ''} ${ad.town || ''} ${ad.exact_location || ''} ${ad.title}`.toLowerCase();
        if (!hayLoc.includes(countyFilter.toLowerCase())) return false;
      }
      if (dekutCorridorOnly) {
        const corridorText = `${ad.county || ''} ${ad.town || ''} ${ad.exact_location || ''} ${ad.title} ${ad.description}`.toLowerCase();
        const isNyeriCorridor =
          corridorText.includes('nyeri') ||
          corridorText.includes('dekut') ||
          corridorText.includes('bomas') ||
          corridorText.includes('embassy') ||
          corridorText.includes("king'ong'o") ||
          corridorText.includes('kimathi');
        if (!isNyeriCorridor) return false;
      }
      if (!q) return true;
      const fullHay = `${ad.title} ${ad.description} ${ad.shop_name || ''} ${ad.sponsor} ${ad.county || ''} ${ad.town || ''} ${ad.department || ''} ${ad.promo_badge || ''}`.toLowerCase();
      return fullHay.includes(q);
    });
  }, [liveAds, query, deptFilter, countyFilter, dekutCorridorOnly]);

  const computeSavingsPct = (ad: SponsoredAd): number | null => {
    if (
      typeof ad.promo_price_kes === 'number' &&
      ad.promo_price_kes > 0 &&
      typeof ad.original_price_kes === 'number' &&
      ad.original_price_kes > ad.promo_price_kes
    ) {
      return Math.round(((ad.original_price_kes - ad.promo_price_kes) / ad.original_price_kes) * 100);
    }
    return null;
  };

  const handleAddPromoToTrip = (ad: SponsoredAd) => {
    if (!onAddToTrip) return;
    const estPrice =
      typeof ad.promo_price_kes === 'number' && ad.promo_price_kes > 0 ? ad.promo_price_kes : 0;
    onAddToTrip(resolvedTripId, {
      product: ad.title,
      brand: ad.shop_name || ad.sponsor,
      unit: 'offer',
      est_price: estPrice,
      qty: 1,
      preferred_shop: ad.shop_name || ad.sponsor,
      specs_note: ad.offer_policy || ad.description.slice(0, 90),
      ...(ad.county ? { destination_county: ad.county } : {}),
      ...(ad.town ? { destination_town: ad.town } : {}),
      ...(ad.image_url ? { image_url: ad.image_url } : {}),
    });
    setJustAddedId(ad.id);
    window.setTimeout(() => {
      setJustAddedId((cur) => (cur === ad.id ? null : cur));
    }, 1800);
  };

  return (
    <div className="mt-4 space-y-4">
      {/* Header Strip & Filters */}
      <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F6F6F4] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#111827] font-mono tabular-nums">
              Live Store Promotions &amp; Circulars ({filteredPromos.length})
            </h3>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Verified offers published by Maze® Business shops — add straight to your Shopping Trip or message the store.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setDekutCorridorOnly((v) => !v);
                if (!dekutCorridorOnly) setCountyFilter('All');
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                dekutCorridorOnly
                  ? 'bg-[#0F5132] border-[#0F5132] text-white'
                  : 'bg-[#FFFFFF] border-[#E5E7EB] text-[#0F5132] hover:bg-[#ECFDF5]'
              }`}
            >
              DeKUT / Nyeri Corridor
            </button>
            {consumerLocation?.county && (
              <button
                type="button"
                onClick={() => {
                  setDekutCorridorOnly(false);
                  setCountyFilter((cur) =>
                    cur === consumerLocation.county ? 'All' : consumerLocation.county
                  );
                }}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  countyFilter === consumerLocation.county && !dekutCorridorOnly
                    ? 'bg-[#0F5132] border-[#0F5132] text-white'
                    : 'bg-[#FFFFFF] border-[#E5E7EB] text-[#111827] hover:bg-[#F6F6F4]'
                }`}
              >
                <MapPin className="w-3 h-3" />
                {consumerLocation.county}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search offers, supermarkets, brands, or town..."
              className="w-full min-h-[40px] rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] pl-9 pr-8 text-xs sm:text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#0F5132] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear promo search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <MazeSelect
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            aria-label="Filter promotions by category"
            className="min-h-[40px] rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#111827]"
          >
            <option value="All">All Categories</option>
            {BUSINESS_VERTICALS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.shortLabel}
              </option>
            ))}
          </MazeSelect>

          <MazeSelect
            value={countyFilter}
            onChange={(e) => {
              setCountyFilter(e.target.value);
              if (e.target.value !== 'All') setDekutCorridorOnly(false);
            }}
            aria-label="Filter promotions by county"
            className="min-h-[40px] rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#111827]"
          >
            <option value="All">All Kenya Counties</option>
            {KENYA_COUNTIES.map((c) => (
              <option key={c.code} value={c.name}>
                {c.name} County
              </option>
            ))}
          </MazeSelect>
        </div>

        {/* 1-Tap Business Type Filter Bar (Defaults to All) */}
        <div
          className="grid grid-cols-2 sm:grid-cols-4 md:flex md:flex-wrap items-stretch gap-1.5 pt-0.5"
          role="tablist"
          aria-label="Filter promotions by business type"
        >
          <button
            type="button"
            role="tab"
            aria-selected={deptFilter === 'All'}
            onClick={() => setDeptFilter('All')}
            className={`px-2.5 py-1.5 rounded-[6px] border text-[11px] font-semibold min-w-0 truncate text-center transition-colors ${
              deptFilter === 'All'
                ? 'bg-[#0F5132] border-[#0F5132] text-white'
                : 'bg-[#FFFFFF] border-[#E5E7EB] text-[#111827] hover:bg-[#F6F6F4]'
            }`}
          >
            All Business Types
          </button>
          {BUSINESS_VERTICALS.map((v) => {
            const active = deptFilter === v.id;
            return (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDeptFilter(v.id)}
                className={`px-2.5 py-1.5 rounded-[6px] border text-[11px] font-semibold min-w-0 truncate text-center transition-colors ${
                  active
                    ? 'bg-[#0F5132] border-[#0F5132] text-white'
                    : 'bg-[#FFFFFF] border-[#E5E7EB] text-[#111827] hover:bg-[#F6F6F4]'
                }`}
              >
                {v.shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Promotions Grid */}
      {filteredPromos.length === 0 ? (
        <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-8 text-center space-y-2.5">
          <Tag className="w-8 h-8 text-[#E85D04] mx-auto" />
          <p className="text-sm font-semibold text-[#111827]">
            No live promotions match your current filter yet.
          </p>
          <p className="text-xs text-[#6B7280] max-w-md mx-auto">
            Registered shops publish weekly deals and Founding Partner offers from their Business Market tab.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {(dekutCorridorOnly || deptFilter !== 'All' || countyFilter !== 'All' || query) && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setDeptFilter('All');
                  setCountyFilter('All');
                  setDekutCorridorOnly(false);
                }}
                className="px-4 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-xs font-semibold text-[#111827] hover:bg-[#F6F6F4] whitespace-nowrap"
              >
                Reset Filters
              </button>
            )}
            {onBrowseVendors && (
              <button
                type="button"
                onClick={onBrowseVendors}
                className="px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold whitespace-nowrap"
              >
                Browse Vendor Shelves
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="maze-bento-grid">
          {filteredPromos.map((ad) => {
            const savingsPct = computeSavingsPct(ad);
            const vertical = ad.department ? getBusinessVertical(ad.department) : null;
            const shopLabel = ad.shop_name || ad.sponsor;
            const locationLabel = [ad.exact_location, ad.town, ad.county]
              .filter(Boolean)
              .join(' · ');

            const adImgSrc = resolveRenderableMediaUrl(ad.image_url);

            return (
              <article
                key={ad.id}
                className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] overflow-hidden hover:border-[#0F5132]/40 transition-colors flex flex-col justify-between min-w-0"
              >
                <div>
                  {(adImgSrc || (ad.media_type === 'video' && ad.video_url)) && (
                    <div className="relative h-36 w-full overflow-hidden bg-[#141414] border-b border-[#F6B26B]">
                      {ad.media_type === 'video' && ad.video_url ? (
                        <video src={ad.video_url} poster={adImgSrc || undefined} controls muted playsInline preload="metadata" aria-label={ad.title} className="w-full h-full object-cover" />
                      ) : adImgSrc ? (
                        <img src={adImgSrc} alt={ad.title} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                      ) : null}
                      {(ad.promo_badge || savingsPct) && (
                        <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-[4px] bg-[#DC2626] text-white font-mono text-[10px] font-bold">
                          {ad.promo_badge || `Save ${savingsPct}%`}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!adImgSrc && (ad.promo_badge || savingsPct) && (
                          <span className="px-2 py-0.5 rounded-[4px] bg-[#DC2626] text-white font-mono text-[10px] font-bold">
                            {ad.promo_badge || `Save ${savingsPct}%`}
                          </span>
                        )}
                        {vertical && (
                          <span
                            className="px-2 py-0.5 rounded-[4px] border text-[10px] font-semibold"
                            style={{
                              backgroundColor: vertical.theme.tintBgCss,
                              borderColor: vertical.theme.tintBorderCss,
                              color: vertical.theme.tintTextHex,
                            }}
                          >
                            {vertical.shortLabel}
                          </span>
                        )}
                      </div>
                      {ad.valid_until && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-[#6B7280]">
                          <CalendarClock className="w-3 h-3 text-[#E85D04]" />
                          Until {formatDisplayDate(ad.valid_until)}
                        </span>
                      )}
                    </div>

                    <div>
                      <h4 className="text-sm font-semibold text-[#111827] leading-snug break-words">
                        {ad.title}
                      </h4>
                      <p className="text-xs text-[#6B7280] mt-1 line-clamp-2 leading-relaxed">
                        {ad.description}
                      </p>
                    </div>

                    {(() => {
                      const sav = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
                      if (!sav.hasPromo) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 font-mono tabular-nums">
                          <span className="px-2 py-0.5 rounded-[4px] bg-[#DC2626] text-white text-sm font-bold">
                            {formatKes(sav.current)}
                          </span>
                          {sav.hasDiscount && (
                            <>
                              <span className="text-xs text-[#6B7280] line-through">
                                {formatKes(sav.original)}
                              </span>
                              <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] text-[10px] font-bold">
                                Save {formatKes(sav.savedAmount)} (-{sav.discountPct}%)
                              </span>
                            </>
                          )}
                        </div>
                      );
                    })()}

                    <div className="pt-1 space-y-1 text-xs">
                      <div className="flex items-center gap-1.5 font-semibold text-[#0F5132]">
                        <StoreAvatar
                          name={shopLabel}
                          size="xs"
                          verified
                          role="vendor"
                        />
                        <span className="truncate">{shopLabel}</span>
                      </div>
                      {locationLabel && (
                        <p className="text-[11px] text-[#6B7280] flex items-start gap-1">
                          <MapPin className="w-3 h-3 text-[#6B7280] shrink-0 mt-0.5" />
                          <span className="line-clamp-1">{locationLabel}</span>
                        </p>
                      )}
                      {ad.offer_policy && (
                        <p className="text-[11px] text-[#6B7280] line-clamp-1">
                          Policy: {ad.offer_policy}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="px-4 pb-4 pt-2 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {onAddToTrip && (
                      <button
                        type="button"
                        onClick={() => handleAddPromoToTrip(ad)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[#E85D04] hover:bg-[#C2410C] text-white text-[11px] font-semibold whitespace-nowrap shrink-0"
                      >
                        {justAddedId === ad.id ? (
                          <>
                            <Check className="w-3 h-3" />
                            Added
                          </>
                        ) : (
                          <>
                            <Plus className="w-3 h-3" />
                            Add Deal to Trip
                          </>
                        )}
                      </button>
                    )}
                    {ad.owner_uid && ad.owner_uid !== userUid && onMessageUser && (
                      <button
                        type="button"
                        onClick={() =>
                          onMessageUser(
                            ad.owner_uid!,
                            ad.owner_username || shopLabel,
                            `Promo inquiry: ${ad.title}`,
                            { shop_name: shopLabel, role: 'vendor' }
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[11px] font-semibold whitespace-nowrap shrink-0"
                      >
                        <MessageCircle className="w-3 h-3" />
                        Message Store
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailAd(ad)}
                    className="px-2.5 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-[11px] font-semibold text-[#111827] hover:bg-[#F6F6F4] whitespace-nowrap shrink-0"
                  >
                    Details
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Offer Detail Modal */}
      {detailAd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/60 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Promotion details for ${detailAd.title}`}
        >
          <div className="bg-[#FFFFFF] rounded-[8px] border border-[#E5E7EB] w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-start justify-between gap-3 bg-[#FFFFFF] shrink-0">
              <div className="min-w-0">
                <span className="inline-block px-2 py-0.5 rounded-[4px] bg-[#FFF7ED] border border-[#FED7AA] text-[10px] font-semibold text-[#C2410C]">
                  {detailAd.promo_badge || 'Verified Store Offer'}
                </span>
                <h3 className="text-base font-semibold text-[#111827] mt-1 break-words">
                  {detailAd.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailAd(null)}
                aria-label="Close offer details"
                className="p-1.5 rounded-[6px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F6F6F4] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs text-[#111827]">
              {detailAd.media_type === 'video' && detailAd.video_url ? (
                <video src={detailAd.video_url} poster={resolveRenderableMediaUrl(detailAd.image_url) || undefined} controls muted playsInline preload="metadata" aria-label={detailAd.title} className="w-full h-44 object-contain rounded-[8px] border border-[#F6B26B] bg-[#141414]" />
              ) : resolveRenderableMediaUrl(detailAd.image_url) ? (
                <img src={resolveRenderableMediaUrl(detailAd.image_url)!} alt={detailAd.title} className="w-full h-44 object-cover rounded-[8px] border border-[#E5E7EB]" referrerPolicy="no-referrer" />
              ) : null}

              {(() => {
                const detailSav = computePromoSavings(
                  detailAd.original_price_kes,
                  detailAd.promo_price_kes
                );
                if (!detailSav.hasPromo) return null;
                return (
                  <div className="rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold text-[#DC2626]">Flash Promo Price</p>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 font-mono tabular-nums">
                        <span className="px-2.5 py-0.5 rounded-[4px] bg-[#DC2626] text-white text-base font-bold">
                          {formatKes(detailSav.current)}
                        </span>
                        {detailSav.hasDiscount && (
                          <>
                            <span className="text-xs text-[#6B7280] line-through">
                              {formatKes(detailSav.original)}
                            </span>
                            <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] text-[11px] font-bold">
                              Save {formatKes(detailSav.savedAmount)} (-{detailSav.discountPct}%)
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    {detailAd.valid_until && (
                      <span className="text-[11px] font-mono font-semibold text-[#0F5132]">
                        Valid until {formatDisplayDate(detailAd.valid_until)}
                      </span>
                    )}
                  </div>
                );
              })()}

              <p className="text-sm text-[#111827] leading-relaxed whitespace-pre-wrap">
                {detailAd.description}
              </p>

              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F6F6F4] p-3.5 space-y-1.5">
                <p className="font-semibold text-[#111827] flex items-center gap-1.5">
                  <Store className="w-3.5 h-3.5 text-[#0F5132]" />
                  {detailAd.shop_name || detailAd.sponsor}
                </p>
                {(detailAd.exact_location || detailAd.town || detailAd.county) && (
                  <p className="text-[#6B7280]">
                    Location:{' '}
                    {[detailAd.exact_location, detailAd.town, detailAd.county]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                )}
                {detailAd.offer_policy && <p>Policy: {detailAd.offer_policy}</p>}
                {detailAd.payment_method && <p>Accepted Payment: {detailAd.payment_method}</p>}
                {detailAd.contact_info && <p>Contact: {detailAd.contact_info}</p>}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E5E7EB] bg-[#FFFFFF] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                {onAddToTrip && (
                  <button
                    type="button"
                    onClick={() => {
                      handleAddPromoToTrip(detailAd);
                      setDetailAd(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-[#E85D04] hover:bg-[#C2410C] text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Deal to Trip
                  </button>
                )}
                {detailAd.owner_uid && detailAd.owner_uid !== userUid && onMessageUser && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailAd;
                      setDetailAd(null);
                      onMessageUser(
                        target.owner_uid!,
                        target.owner_username || target.shop_name || target.sponsor,
                        `Promo inquiry: ${target.title}`,
                        { shop_name: target.shop_name || target.sponsor, role: 'vendor' }
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Message Store
                  </button>
                )}
              </div>
              {isSafeHttpUrl(detailAd.link_url) && (
                <a
                  href={detailAd.link_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-[6px] border border-[#E5E7EB] text-xs font-semibold text-[#111827] hover:bg-[#F6F6F4] whitespace-nowrap"
                >
                  Open Link
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
