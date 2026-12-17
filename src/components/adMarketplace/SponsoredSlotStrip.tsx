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
  surface: string;
  county?: string | null;
  town?: string | null;
  vertical?: string | null;
  query?: string | null;
  lat?: number | null;
  lng?: number | null;
  limit?: number;
  heading?: string;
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
  surface,
  county,
  town,
  vertical,
  query,
  lat,
  lng,
  limit = 4,
  heading,
  onSelectStoreSlug,
  onSelectSlot,
}) => {
  const [items, setItems] = useState<SponsoredSlotItem[]>([]);
  const impressedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (slot === 'hero_banner') {
      setItems([]);
      return;
    }
    let cancelled = false;
    fetchSponsoredPlacements({
      slot,
      county: county || undefined,
      town: town || undefined,
      vertical: vertical || undefined,
      query: query || undefined,
      lat: typeof lat === 'number' ? lat : undefined,
      lng: typeof lng === 'number' ? lng : undefined,
      limit,
    })
      .then((res) => {
        if (!cancelled && Array.isArray(res.slots)) {
          setItems(res.slots);
        }
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [slot, county, town, vertical, query, lat, lng, limit]);

  useEffect(() => {
    if (slot === 'hero_banner') return;
    for (const item of items) {
      if (impressedIdsRef.current.has(item.campaign_id)) continue;
      impressedIdsRef.current.add(item.campaign_id);
      logAdImpression({
        campaign_id: item.campaign_id,
        surface,
        placement_slot: item.placement_slot,
      }).catch(() => undefined);
    }
  }, [items, surface]);

  if (slot === 'hero_banner' || items.length === 0) {
    return null;
  }

  const sectionTitle =
    heading ||
    (slot === 'hero_banner'
      ? 'Sponsored Campaigns'
      : slot === 'featured_store_row'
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

  return (
    <section
      aria-label={sectionTitle}
      data-sponsored-slot={slot}
      className="rounded-xl border border-[#FCD34D]/80 bg-[#FFFBEB]/75 p-3 sm:p-4 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded bg-[#92400E] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
            <Megaphone className="w-3 h-3" />
            Sponsored
          </span>
          <h3 className="text-xs sm:text-sm font-bold text-[#0F172A]">{sectionTitle}</h3>
        </div>
        <span className="text-[11px] font-medium text-[#78350F]">
          Separate paid slot · Never alters cheapest-first order
        </span>
      </div>

      <div
        className={
          slot === 'hero_banner'
            ? 'grid grid-cols-1 md:grid-cols-2 gap-3'
            : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5'
        }
      >
        {items.map((item) => {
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
              className="group rounded-lg border border-[#FDE68A] bg-white p-3 text-left shadow-xs hover:border-[#D97706] hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-2"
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

                {item.creative_image_url && slot === 'hero_banner' && (
                  <img
                    src={item.creative_image_url}
                    alt={item.creative_title}
                    loading="lazy"
                    className="w-full h-28 object-cover rounded-md border border-[#E2E8F0]"
                  />
                )}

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
