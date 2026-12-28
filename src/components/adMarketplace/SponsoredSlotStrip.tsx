import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, MapPin, Megaphone, Sparkles, Store, Tag } from 'lucide-react';
import {
  fetchSponsoredPlacements,
  logAdClick,
  logAdImpression,
} from '../../lib/adMarketplaceApi.ts';
import type { AdPlacementSlot, SponsoredSlotItem } from '../../shared/adMarketplace/types.ts';

interface SponsoredSlotStripProps {
  slot: AdPlacementSlot;
  additionalSlots?: readonly AdPlacementSlot[];
  surface: string;
  county?: string | null;
  town?: string | null;
  vertical?: string | null;
  query?: string | null;
  lat?: number | null;
  lng?: number | null;
  limit?: number;
  heading?: string;
  compact?: boolean;
  enabled?: boolean;
  renderFeed?: (items: SponsoredSlotItem[], onSelect: (item: SponsoredSlotItem) => void) => React.ReactNode;
  onSelectStoreSlug?: (storeSlug: string) => void;
  onSelectSlot?: (item: SponsoredSlotItem) => void;
}

function formatKesFromMinor(minor: number | null | undefined): string {
  const num = Number(minor || 0) / 100;
  return `KES ${num.toLocaleString('en-KE', {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export const SponsoredSlotStrip: React.FC<SponsoredSlotStripProps> = ({
  slot,
  additionalSlots = [],
  surface,
  county,
  town,
  vertical,
  query,
  lat,
  lng,
  limit = 4,
  heading,
  compact = false,
  enabled = true,
  renderFeed,
  onSelectStoreSlug,
  onSelectSlot,
}) => {
  const [items, setItems] = useState<SponsoredSlotItem[]>([]);
  const impressedIdsRef = useRef<Set<string>>(new Set());

  const additionalSlotKey = additionalSlots.join('|');
  useEffect(() => {
    if (!enabled) {
      setItems([]);
      return;
    }
    const slots = [slot, ...additionalSlotKey.split('|').filter(Boolean) as AdPlacementSlot[]]
      .filter((value, index, all) => value !== 'hero_banner' && all.indexOf(value) === index);
    if (slots.length === 0) {
      setItems([]);
      return;
    }
    let cancelled = false;
    Promise.all(slots.map((placementSlot) => fetchSponsoredPlacements({
      slot: placementSlot,
      county: county || undefined,
      town: town || undefined,
      vertical: vertical || undefined,
      query: query || undefined,
      lat: typeof lat === 'number' ? lat : undefined,
      lng: typeof lng === 'number' ? lng : undefined,
      limit,
    })))
      .then((results) => {
        if (!cancelled) {
          const combined = results.flatMap((res) => Array.isArray(res.slots) ? res.slots : []);
          setItems(combined.sort((a, b) => a.slot_rank - b.slot_rank).slice(0, limit));
        }
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, slot, additionalSlotKey, county, town, vertical, query, lat, lng, limit]);

  useEffect(() => {
    if (!enabled || (slot === 'hero_banner' && additionalSlotKey.length === 0)) return;
    for (const item of items) {
      if (impressedIdsRef.current.has(item.campaign_id)) continue;
      impressedIdsRef.current.add(item.campaign_id);
      logAdImpression({
        campaign_id: item.campaign_id,
        surface,
        placement_slot: item.placement_slot,
      }).catch(() => undefined);
    }
  }, [enabled, items, surface]);

  const sectionTitle =
    heading ||
    (slot === 'featured_store_row'
      ? 'Featured Kenyan Stores'
      : slot === 'featured_event_slot'
        ? 'Promoted Events'
        : slot === 'geo_spotlight'
          ? 'Nearby Local Promotions'
          : 'Sponsored Offers');

  const handleCardClick = (item: SponsoredSlotItem) => {
    logAdClick({
      campaign_id: item.campaign_id,
      surface,
      placement_slot: item.placement_slot,
    }).catch(() => undefined);

    if (onSelectSlot) {
      onSelectSlot(item);
      return;
    }
    if (item.store_slug && onSelectStoreSlug) {
      onSelectStoreSlug(item.store_slug);
      return;
    }
    if (item.cta_url && /^https?:\/\//i.test(item.cta_url) && typeof window !== 'undefined') {
      window.location.assign(item.cta_url);
    }
  };

  if (renderFeed) {
    return (
      <section
        aria-label={sectionTitle}
        data-sponsored-slot={[slot, ...additionalSlotKey.split('|').filter(Boolean)].join(',')}
        className="w-full min-w-0"
      >
        {renderFeed(items, handleCardClick)}
      </section>
    );
  }

  if (!enabled || (slot === 'hero_banner' && additionalSlotKey.length === 0) || items.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={sectionTitle}
      data-sponsored-slot={[slot, ...additionalSlotKey.split('|').filter(Boolean)].join(',')}
      className={compact
        ? "w-full min-w-0 space-y-1.5"
        : "rounded-xl border border-[#FCD34D]/80 bg-[#FFFBEB]/75 p-3 sm:p-4 space-y-2.5"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={compact
            ? "inline-flex items-center rounded-[4px] bg-[#C94F03] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white"
            : "inline-flex items-center gap-1 rounded bg-[#92400E] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white"}>
            {!compact ? <Megaphone className="w-3 h-3" /> : null}
            Sponsored
          </span>
          <h3 className={compact ? "text-[11px] font-semibold text-[#7A7A7E] dark:text-[#B4B4BA]" : "text-xs sm:text-sm font-bold text-[#0F172A]"}>{sectionTitle}</h3>
        </div>
        {!compact && (
          <span className="text-[11px] font-medium text-[#78350F]">
            Separate paid slot · Never alters cheapest-first order
          </span>
        )}
      </div>

      <div className={compact ? "flex gap-2 overflow-x-auto no-scrollbar pb-1" : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"}>
        {items.map((item) => {
          if (compact) {
            return (
              <article
                key={item.campaign_id}
                role="button"
                tabIndex={0}
                aria-label={`Open featured item: ${item.creative_title}`}
                onClick={() => handleCardClick(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCardClick(item);
                  }
                }}
                className="flex min-w-[220px] max-w-[300px] flex-1 items-center gap-2 rounded-[12px] border border-[#E5E5E7] bg-white p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E85D04] focus-visible:ring-offset-2 dark:border-[#2C2C2E] dark:bg-[#0A0A0A]"
              >
                {item.creative_media_type === 'video' && item.creative_video_url ? (
                  <video
                    src={item.creative_video_url}
                    poster={item.creative_image_url || undefined}
                    controls
                    muted
                    playsInline
                    preload="metadata"
                    aria-label={item.creative_title}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                    className="h-[72px] w-[104px] shrink-0 rounded-[8px] object-cover bg-[#F0F0F2] dark:bg-[#141414]"
                  />
                ) : item.creative_image_url ? (
                  <img src={item.creative_image_url} alt={item.creative_title} loading="lazy" className="h-[72px] w-[104px] shrink-0 rounded-[8px] object-cover bg-[#F0F0F2] dark:bg-[#141414]" />
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[10px] font-semibold text-[#141414] dark:text-white">{item.creative_title}</span>
                  <span className="mt-0.5 block truncate text-[9px] text-[#7A7A7E] dark:text-[#B4B4BA]">{item.shop_name || item.sponsored_label}</span>
                  <span className="mt-1 block truncate text-[10px] font-bold text-[#C94F03] dark:text-[#FDBA74]">{item.cta_label || 'View feature'}</span>
                </span>
              </article>
            );
          }
          const hasPromoPrice =
            typeof item.promo_price_minor === 'number' && item.promo_price_minor > 0;
          const hasOrigPrice =
            typeof item.original_price_minor === 'number' && item.original_price_minor > 0;
          return (
            <article
              key={item.campaign_id}
              role="button"
              tabIndex={0}
              onClick={() => handleCardClick(item)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleCardClick(item);
                }
              }}
              className="group rounded-lg border border-[#F6B26B] bg-white p-3 text-left shadow-sm ring-1 ring-[#FFF1E6] hover:border-[#C94F03] hover:shadow-md transition-all cursor-pointer flex flex-col justify-between gap-2"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-bold text-[#92400E]">
                    <Sparkles className="w-2.5 h-2.5" />
                    {item.sponsored_label}
                  </span>
                  {item.discount_pct > 0 && (
                    <span className="rounded bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                      -{item.discount_pct}%
                    </span>
                  )}
                </div>

                {item.creative_media_type === 'video' && item.creative_video_url ? (
                  <video
                    src={item.creative_video_url}
                    poster={item.creative_image_url || undefined}
                    controls
                    muted
                    playsInline
                    preload="metadata"
                    aria-label={item.creative_title}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                    className="h-28 w-full rounded-md border border-[#F6B26B] bg-[#141414] object-cover"
                  />
                ) : item.creative_image_url ? (
                  <img src={item.creative_image_url} alt={item.creative_title} loading="lazy" className="h-28 w-full rounded-md border border-[#E2E8F0] object-cover" />
                ) : null}

                <h4 className="text-xs sm:text-sm font-bold text-[#0F172A] line-clamp-2 group-hover:text-[#0F5132]">
                  {item.creative_title}
                </h4>

                {item.creative_description && (
                  <p className="text-[11px] text-[#475569] line-clamp-2">
                    {item.creative_description}
                  </p>
                )}
              </div>

              <div className="pt-1.5 border-t border-[#F1F5F9] space-y-1">
                {hasPromoPrice && (
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-xs font-extrabold text-[#0F5132]">
                      {formatKesFromMinor(item.promo_price_minor)}
                    </span>
                    {hasOrigPrice && (
                      <span className="text-[10px] text-[#94A3B8] line-through">
                        {formatKesFromMinor(item.original_price_minor)}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                  <span className="inline-flex items-center gap-1 truncate">
                    {item.shop_name ? (
                      <>
                        <Store className="w-3 h-3 shrink-0" />
                        <span className="truncate">{item.shop_name}</span>
                      </>
                    ) : item.target_county ? (
                      <>
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {item.target_town ? `${item.target_town}, ` : ''}
                          {item.target_county}
                        </span>
                      </>
                    ) : (
                      <span>{item.target_vertical || 'Marketplace'}</span>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1 font-bold text-[#0F5132] shrink-0">
                    {item.promo_code ? (
                      <>
                        <Tag className="w-3 h-3" />
                        {item.promo_code}
                      </>
                    ) : (
                      <>
                        {item.cta_label || 'View'}
                        <ExternalLink className="w-3 h-3" />
                      </>
                    )}
                  </span>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
