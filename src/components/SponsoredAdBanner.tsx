import React, { useState } from 'react';
import {
  ChevronRight,
  CreditCard,
  ExternalLink,
  MapPin,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Store,
  Tag,
  X,
} from 'lucide-react';
import { formatKes, isAdLive, sortLiveAds } from '../shared/summaryCore.ts';
import { computePromoSavings, getAdTierSpec } from '../shared/syncCore.ts';
import type { SponsoredAd, VendorListing } from '../shared/types.ts';
import {
  ProductStudioImage,
  ProductThumbnail,
  resolveRenderableMediaUrl,
} from './ProductThumbnail.tsx';

interface SponsoredAdBannerProps {
  ads: SponsoredAd[];
  promoListings?: VendorListing[];
  heading?: string;
  accent?: 'blue' | 'green';
  variant?: 'default' | 'row_break' | 'compact_row' | 'feed_row' | 'feed_card';
  promotionLabel?: string;
  themeIndex?: number;
  onMessageUser?: (
    targetUid: string,
    targetUsername: string,
    topic?: string,
    meta?: { shop_name?: string; icon?: string; role?: 'consumer' | 'vendor' | 'admin' }
  ) => void;
  onSelectPromoListing?: (listing: VendorListing) => void;
  onQuickAddPromoListing?: (listing: VendorListing) => void;
}

const ROW_BREAK_CARD_ACCENTS = [
  {
    border: 'border-[#FED7AA] hover:border-[#C94F03] dark:border-[#7C2D12] dark:hover:border-[#FDBA74]',
    headerBg: 'bg-[#FFF1E6] dark:bg-[#3A1D0B]',
    badge: 'bg-[#C94F03] text-white',
    cta: 'bg-[#C94F03] border border-[#FDBA74] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] hover:bg-[#B84300] text-white',
  },
] as const;

function safeExternalUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

export const SponsoredAdBanner: React.FC<SponsoredAdBannerProps> = ({
  ads,
  promoListings = [],
  heading,
  accent = 'blue',
  variant = 'default',
  promotionLabel = 'Promoted',
  themeIndex = 0,
  onMessageUser,
  onSelectPromoListing,
  onQuickAddPromoListing,
}) => {
  const [selectedAd, setSelectedAd] = useState<SponsoredAd | null>(null);

  const liveAds = sortLiveAds(ads.filter((ad) => isAdLive(ad)));
  if (liveAds.length === 0 && promoListings.length === 0) return null;

  const primaryBtnClass =
    'bg-[#C94F03] border border-[#FDBA74] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] hover:bg-[#B84300] text-white';
  const accentTextClass = 'text-[#C94F03] dark:text-[#FDBA74]';
  const selectedImg = selectedAd ? resolveRenderableMediaUrl(selectedAd.image_url) : null;
  const selectedLink = selectedAd ? safeExternalUrl(selectedAd.link_url) : null;

  const compactRowMarkup = (
    <div className={variant === 'feed_row' ? 'w-full min-w-0' : 'flex gap-2.5 overflow-x-auto no-scrollbar pb-1'}>
      {liveAds.map((ad) => {
        const savings = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
        const tier = getAdTierSpec(ad.ad_tier);
        const location = [ad.town, ad.county].filter(Boolean).join(', ');
        return (
          <article
            key={ad.id}
            className={variant === 'feed_row' ? 'flex min-h-[88px] w-full min-w-0 overflow-hidden rounded-[14px] border border-[#F6B26B] bg-[var(--maze-surface)] shadow-sm ring-1 ring-[#FFF1E6] dark:border-[#7C2D12] dark:bg-[#0A0A0A]' : 'flex min-w-[260px] max-w-[340px] flex-1 overflow-hidden rounded-[14px] border border-[#E5E5E7] bg-[var(--maze-surface)] dark:border-[#2C2C2E] dark:bg-[#0A0A0A]'}
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-center justify-between gap-2 bg-[#FFF1E6] px-2.5 py-1.5 dark:bg-[#3A1D0B]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 rounded-[4px] bg-[#C94F03] px-1.5 py-0.5 text-[9px] font-bold text-white">{variant === 'feed_row' ? promotionLabel : 'Sponsored'}</span>
                  <span className="truncate text-[10px] font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                    {ad.promo_badge || (savings.hasDiscount ? `${savings.discountPct}% OFF` : tier.label)}
                  </span>
                </div>
                {location ? <span className="max-w-[110px] truncate text-[9px] text-[#7A7A7E] dark:text-[#B4B4BA]">{location}</span> : null}
              </div>
              <div className={`flex ${variant === 'feed_row' ? 'min-h-[64px]' : 'min-h-[76px]'} min-w-0 flex-1 items-center gap-2.5 p-2.5`}>
                {ad.media_type === 'video' && ad.video_url ? (
                  <video src={ad.video_url} poster={resolveRenderableMediaUrl(ad.image_url) || undefined} controls muted playsInline preload="metadata" aria-label={ad.title} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} className="h-[58px] w-[112px] shrink-0 rounded-[8px] bg-[#141414] object-cover" />
                ) : (
                  <div className="h-[58px] w-[58px] shrink-0 overflow-hidden rounded-[8px] bg-[#F0F0F2] dark:bg-[#141414]">
                    <ProductStudioImage title={ad.title} department={ad.department} imageUrl={ad.image_url} className="h-full w-full bg-transparent p-1" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <h4 className="line-clamp-1 text-[11px] font-bold text-[#141414] dark:text-white">{ad.title}</h4>
                  <p className="mt-0.5 line-clamp-1 text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">{ad.description}</p>
                  <p className="mt-1 truncate text-[10px] font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">{ad.shop_name || ad.sponsor}</p>
                  <div className="mt-0.5 flex items-baseline gap-1.5 tabular-nums">
                    {savings.hasPromo ? (
                      <>
                        <span className="text-[12px] font-bold text-[#141414] dark:text-white">{formatKes(savings.current)}</span>
                        {savings.hasDiscount ? (
                          <>
                            <span className="text-[10px] text-[#7A7A7E] line-through dark:text-[#B4B4BA]">{formatKes(savings.original)}</span>
                            {variant === 'feed_row' ? <span className="rounded-[4px] bg-[#FFE4E6] px-1 py-0.5 text-[9px] font-bold text-[#BE123C] dark:bg-[#4C0519] dark:text-[#FDA4AF]">-{savings.discountPct}%</span> : null}
                          </>
                        ) : null}
                      </>
                    ) : <span className="text-[10px] font-semibold text-[#7A7A7E] dark:text-[#B4B4BA]">{tier.label}</span>}
                  </div>
                </div>
                <button type="button" onClick={() => setSelectedAd(ad)} className="shrink-0 self-center rounded-[8px] bg-[#C94F03] border border-[#FDBA74] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] px-2.5 py-2 text-[10px] font-semibold text-white transition-colors hover:bg-[#B84300]">View</button>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );



  const feedCardMarkup = (
    <div className="min-w-0">
      {liveAds.map((ad) => {
        const savings = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
        const tier = getAdTierSpec(ad.ad_tier);
        return (
          <article key={ad.id} className="h-full overflow-hidden rounded-[20px] border border-[#E5E5E7] bg-white dark:border-[#2C2C2E] dark:bg-[#0A0A0A]">
            <button type="button" onClick={() => setSelectedAd(ad)} aria-label={`View promotion: ${ad.title}`} className="flex h-full w-full min-w-0 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C94F03]">
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F0F0F2] dark:bg-[#141414]">
                {ad.media_type === 'video' && ad.video_url ? (
                  <video src={ad.video_url} poster={resolveRenderableMediaUrl(ad.image_url) || undefined} controls muted playsInline preload="metadata" aria-label={ad.title} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} className="h-full w-full bg-[#141414] object-cover" />
                ) : <ProductStudioImage title={ad.title} department={ad.department} imageUrl={ad.image_url} className="h-full w-full bg-transparent p-1" />}
                <span className="absolute left-2 top-2 rounded-[4px] bg-[#C94F03] px-1.5 py-0.5 text-[9px] font-bold text-white">{promotionLabel}</span>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-2.5">
                <span className="truncate text-[9px] font-semibold text-[#9A3412] dark:text-[#FDBA74]">{ad.promo_badge || tier.label}</span>
                <h4 className="line-clamp-2 text-[12px] font-bold text-[#141414] dark:text-white">{ad.title}</h4>
                <p className="truncate text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">{ad.shop_name || ad.sponsor}</p>
                <div className="mt-auto flex flex-wrap items-baseline gap-1.5 pt-1 tabular-nums">
                  {savings.hasPromo ? <span className="text-[12px] font-bold text-[#C94F03] dark:text-[#FDBA74]">{formatKes(savings.current)}</span> : null}
                  {savings.hasDiscount ? (
                    <>
                      <span className="text-[10px] text-[#7A7A7E] line-through dark:text-[#B4B4BA]">{formatKes(savings.original)}</span>
                      <span className="rounded-[4px] bg-[#FFE4E6] px-1 py-0.5 text-[9px] font-bold text-[#BE123C] dark:bg-[#4C0519] dark:text-[#FDA4AF]">-{savings.discountPct}%</span>
                    </>
                  ) : null}
                </div>
              </div>
            </button>
          </article>
        );
      })}
    </div>
  );

  type CombinedPromoCard =
    | { kind: 'ad'; key: string; ad: SponsoredAd }
    | { kind: 'listing'; key: string; listing: VendorListing };

  const combinedRowBreakCards: CombinedPromoCard[] = [];
  if (variant === 'row_break') {
    for (const ad of liveAds) {
      combinedRowBreakCards.push({ kind: 'ad', key: `ad:${ad.id}`, ad });
    }
    for (const listing of promoListings) {
      if (combinedRowBreakCards.length >= 4) break;
      const alreadyDup = combinedRowBreakCards.some(
        (c) =>
          c.kind === 'ad' &&
          c.ad.title.toLowerCase() === listing.product.toLowerCase() &&
          (c.ad.shop_name || c.ad.sponsor).toLowerCase() === listing.shop_name.toLowerCase()
      );
      if (!alreadyDup) {
        combinedRowBreakCards.push({ kind: 'listing', key: `lst:${listing.id}`, listing });
      }
    }
  }

  const rowBreakGridCols =
    combinedRowBreakCards.length <= 1
      ? 'grid-cols-1 md:grid-cols-2'
      : combinedRowBreakCards.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : combinedRowBreakCards.length === 3
          ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
          : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';

  return (
    <section className="space-y-2.5" aria-label={heading || 'Featured store promotions'}>
      {heading && variant !== 'row_break' && (
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[var(--maze-text)]">{heading}</h3>
          <span className="text-[11px] text-[#64748B]">Tap an offer for full details</span>
        </div>
      )}

      {variant === 'feed_card' ? (
        feedCardMarkup
      ) : variant === 'compact_row' || variant === 'feed_row' ? (
        compactRowMarkup
      ) : variant === 'row_break' ? (
        <div className="rounded-2xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)] p-3 sm:p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#C94F03] text-white text-[11px] font-bold tracking-tight shrink-0">
                <Sparkles className="w-3 h-3" />
                Promotions Spotlight
              </span>
              <span className="text-xs sm:text-sm font-bold text-[var(--maze-text)] truncate">
                {heading || 'Featured Store Offers & Weekly Savings'}
              </span>
            </div>
            <span className="text-[11px] font-medium text-[var(--maze-text-muted)] tabular-nums">
              {combinedRowBreakCards.length} curated offer{combinedRowBreakCards.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className={`grid ${rowBreakGridCols} gap-3`}>
            {combinedRowBreakCards.map((entry, idx) => {
              const cardTheme = ROW_BREAK_CARD_ACCENTS[(themeIndex + idx) % ROW_BREAK_CARD_ACCENTS.length];
              if (entry.kind === 'ad') {
                const { ad } = entry;
                const sav = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
                const locationText = [ad.town, ad.county].filter(Boolean).join(', ');
                const tier = getAdTierSpec(ad.ad_tier);
                return (
                  <article
                    key={entry.key}
                    className={`bg-[var(--maze-surface)] text-[var(--maze-text)] rounded-xl border ${cardTheme.border} overflow-hidden flex flex-col justify-between shadow-xs hover:shadow-md transition-all`}
                  >
                    <div>
                      <div className={`px-3 py-2 border-b border-[var(--maze-border)] flex items-center justify-between gap-2 ${cardTheme.headerBg}`}>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[9.5px] font-bold uppercase tracking-wider shrink-0">
                            Sponsored
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide truncate ${cardTheme.badge}`}>
                            {ad.promo_badge || (sav.hasDiscount ? `${sav.discountPct}% OFF` : tier.label)}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-[var(--maze-text-muted)] truncate">
                          {locationText || 'Kenya Storefront'}
                        </span>
                      </div>

                      <div className="p-3 flex gap-3 items-start">
                        <div className="w-20 h-20 rounded-xl overflow-hidden border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] shrink-0">
                          {ad.media_type === 'video' && ad.video_url ? (
                            <video src={ad.video_url} poster={resolveRenderableMediaUrl(ad.image_url) || undefined} controls muted playsInline preload="metadata" aria-label={ad.title} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} className="h-full w-full bg-[#141414] object-cover" />
                          ) : <ProductStudioImage title={`${ad.title} ${ad.description}`} department={ad.department} imageUrl={ad.image_url} className="w-full h-full p-1 bg-[var(--maze-surface)]" />}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <h4 className="text-xs sm:text-sm font-bold text-[var(--maze-text)] leading-snug line-clamp-2">
                            {ad.title}
                          </h4>
                          <p className="text-[11px] text-[var(--maze-text-muted)] leading-relaxed line-clamp-2">
                            {ad.description}
                          </p>
                          {(ad.offer_policy || ad.payment_method) && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {ad.offer_policy && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--maze-surface-muted)] text-[10px] font-medium text-[var(--maze-text)] line-clamp-1 max-w-full">
                                  <ShieldCheck className="w-2.5 h-2.5 text-[#15803D] shrink-0" />
                                  <span className="truncate">{ad.offer_policy}</span>
                                </span>
                              )}
                              {ad.payment_method && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--maze-surface-muted)] text-[10px] font-medium text-[var(--maze-text)]">
                                  <CreditCard className="w-2.5 h-2.5 text-[#4B5563] shrink-0" />
                                  {ad.payment_method}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="px-3 py-2.5 border-t border-[var(--maze-border)] bg-[var(--maze-surface-muted)] flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        {sav.hasPromo ? (
                          <div className="flex items-baseline gap-1.5 flex-wrap tabular-nums">
                            <span className="text-sm sm:text-base font-bold text-[var(--maze-text)]">
                              {formatKes(sav.current)}
                            </span>
                            {sav.hasDiscount && (
                              <span className="text-[11px] text-[var(--maze-text-muted)] line-through">
                                {formatKes(sav.original)}
                              </span>
                            )}
                            {sav.hasDiscount && (
                              <span className="text-[10px] font-bold text-[#166534] bg-[#DCFCE7] dark:text-[#BBF7D0] dark:bg-[#14532D] px-1.5 py-0.5 rounded">
                                Save {formatKes(sav.savedAmount)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 text-[11px] font-semibold text-[#374151] truncate">
                            <Store className="w-3 h-3 text-[#E03A26] shrink-0" />
                            <span className="truncate">{ad.shop_name || ad.sponsor}</span>
                          </div>
                        )}
                        {sav.hasPromo && (
                          <p className="text-[10.5px] text-[var(--maze-text-muted)] truncate flex items-center gap-1 mt-0.5">
                            <Store className="w-3 h-3 text-[var(--maze-text-muted)] shrink-0" />
                            <span className="truncate">{ad.shop_name || ad.sponsor}</span>
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {ad.owner_uid && onMessageUser && (
                          <button
                            type="button"
                            onClick={() =>
                              onMessageUser(
                                ad.owner_uid!,
                                ad.owner_username || ad.sponsor,
                                `Offer inquiry (${ad.shop_name || ad.sponsor}): ${ad.title}`,
                                {
                                  shop_name: ad.shop_name || ad.sponsor,
                                  role: 'vendor',
                                }
                              )
                            }
                            aria-label={`Message ${ad.shop_name || ad.sponsor}`}
                            className="p-1.5 rounded-lg border border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedAd(ad)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${cardTheme.cta}`}
                        >
                          <span>View Offer</span>
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              }

              const { listing } = entry;
              const regularPrice = Number(listing.price || 0);
              const promoPrice =
                typeof listing.promo_price === 'number' && listing.promo_price > 0
                  ? listing.promo_price
                  : regularPrice;
              const sav = computePromoSavings(regularPrice, promoPrice);
              const discountPct =
                listing.promo_discount_pct && listing.promo_discount_pct > 0
                  ? listing.promo_discount_pct
                  : sav.discountPct;

              return (
                <article
                  key={entry.key}
                  className={`bg-[var(--maze-surface)] text-[var(--maze-text)] rounded-xl border ${cardTheme.border} overflow-hidden flex flex-col justify-between shadow-xs hover:shadow-md transition-all`}
                >
                  <div>
                    <div className={`px-3 py-2 border-b border-[var(--maze-border)] flex items-center justify-between gap-2 ${cardTheme.headerBg}`}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[9.5px] font-bold uppercase tracking-wider shrink-0">
                          Sponsored
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide truncate ${cardTheme.badge}`}>
                          {listing.promo_label?.trim() || (discountPct > 0 ? `${discountPct}% OFF DEAL` : 'Hot Promo')}
                        </span>
                      </div>
                      <span className="text-[11px] font-medium text-[var(--maze-text-muted)] truncate">
                        {[listing.town, listing.county].filter(Boolean).join(', ')}
                      </span>
                    </div>

                    <div className="p-3 flex gap-3 items-start">
                      <button
                        type="button"
                        onClick={() => onSelectPromoListing?.(listing)}
                        className="w-20 h-20 rounded-xl overflow-hidden border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] shrink-0 focus:outline-none"
                      >
                        <ProductStudioImage
                          title={listing.product}
                          department={listing.business_type || listing.category}
                          imageUrl={listing.image_url}
                          className="w-full h-full p-1 bg-[var(--maze-surface)]"
                        />
                      </button>
                      <div className="min-w-0 flex-1 space-y-1">
                        <button
                          type="button"
                          onClick={() => onSelectPromoListing?.(listing)}
                          className="text-left focus:outline-none"
                        >
                          <h4 className="text-xs sm:text-sm font-bold text-[var(--maze-text)] leading-snug line-clamp-2 hover:text-[#E03A26] transition-colors">
                            {listing.product}
                            {listing.brand ? ` · ${listing.brand}` : ''}
                          </h4>
                        </button>
                        <p className="text-[11px] text-[var(--maze-text-muted)] leading-relaxed line-clamp-2">
                          {listing.specs ||
                            `${listing.business_type || listing.category || 'Verified store'} offer · ${listing.exact_location || listing.town}`}
                        </p>
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {listing.promo_ends_at && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FFEDD5] text-[10px] font-semibold text-[#C2410C]">
                              <Tag className="w-2.5 h-2.5" />
                              Until {listing.promo_ends_at.slice(0, 10)}
                            </span>
                          )}
                          {listing.units_remaining > 0 && listing.units_remaining <= 5 && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FEE2E2] text-[10px] font-semibold text-[#B91C1C]">
                              {listing.units_remaining} left
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="px-3 py-2.5 border-t border-[var(--maze-border)] bg-[var(--maze-surface-muted)] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-1.5 flex-wrap tabular-nums">
                        <span className="text-sm sm:text-base font-bold text-[var(--maze-text)]">
                          {formatKes(sav.hasPromo ? sav.current : regularPrice)}
                        </span>
                        {sav.hasDiscount && (
                          <span className="text-[11px] text-[var(--maze-text-muted)] line-through">
                            {formatKes(sav.original)}
                          </span>
                        )}
                        {sav.hasDiscount && (
                          <span className="text-[10px] font-bold text-[#166534] bg-[#DCFCE7] dark:text-[#BBF7D0] dark:bg-[#14532D] px-1.5 py-0.5 rounded">
                            -{discountPct}%
                          </span>
                        )}
                      </div>
                      <p className="text-[10.5px] text-[var(--maze-text-muted)] truncate flex items-center gap-1 mt-0.5">
                        <Store className="w-3 h-3 text-[var(--maze-text-muted)] shrink-0" />
                        <span className="truncate">{listing.shop_name}</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onQuickAddPromoListing && (
                        <button
                          type="button"
                          onClick={() => onQuickAddPromoListing(listing)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${cardTheme.cta}`}
                        >
                          <span>Add Offer</span>
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      )}
                      {!onQuickAddPromoListing && onSelectPromoListing && (
                        <button
                          type="button"
                          onClick={() => onSelectPromoListing(listing)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${cardTheme.cta}`}
                        >
                          <span>View Offer</span>
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          className={liveAds.length === 1 ? 'grid grid-cols-1 gap-3.5' : 'maze-bento-grid'}
        >
          {liveAds.map((ad, idx) => {
            const locationText = [ad.town, ad.county ? `${ad.county} County` : '']
              .filter(Boolean)
              .join(', ');
            const tier = getAdTierSpec(ad.ad_tier);
            const tierClass =
              tier.id === 'featured'
                ? 'text-white bg-[#0F5132] px-2 py-0.5 rounded-[5px] font-sans'
                : tier.id === 'growth'
                  ? 'text-white bg-[#E03A26] px-2 py-0.5 rounded-[5px] font-sans'
                  : 'text-[#64748B] font-sans';
            const cardTint =
              idx % 2 === 0
                ? 'bg-[#FFFDF9] border-[#FDE68A]/80 hover:border-[#E03A26]'
                : 'bg-[#F8FDF9] border-[#BBF7D0]/80 hover:border-[#0F5132]';

            return (
              <button
                key={ad.id}
                type="button"
                onClick={() => setSelectedAd(ad)}
                className={`w-full text-left p-3.5 sm:p-4 rounded-[10px] border flex items-center justify-between gap-3.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F5132] ${cardTint}`}
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <ProductThumbnail
                    title={`${ad.title} ${ad.description}`}
                    imageUrl={ad.image_url}
                    size="lg"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#64748B]">
                      <span className={`font-semibold ${tierClass}`}>
                        {tier.id === 'starter' ? 'Sponsored' : `Sponsored · ${tier.label}`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#0F172A] truncate">
                        {ad.shop_name || ad.sponsor}
                      </span>
                      {locationText && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{locationText}</span>
                        </>
                      )}
                    </div>
                    <p className="mt-0.5 text-sm font-bold text-[var(--maze-text)] truncate">{ad.title}</p>
                    {(() => {
                      const sav = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
                      if (!sav.hasPromo) return null;
                      return (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                          <span className="px-2 py-0.5 rounded-[5px] bg-[#E03A26] text-white text-xs font-bold">
                            {formatKes(sav.current)}
                          </span>
                          {sav.hasDiscount && (
                            <>
                              <span className="text-[11px] text-[#64748B] line-through">
                                {formatKes(sav.original)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded-[5px] bg-[#15803D] text-white text-[10px] font-sans font-semibold">
                                Save {formatKes(sav.savedAmount)} (-{sav.discountPct}%)
                              </span>
                            </>
                          )}
                        </div>
                      );
                    })()}
                    <p className="mt-0.5 text-xs text-[#64748B] truncate">
                      {ad.offer_policy || ad.description}
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1 text-xs font-bold shrink-0 whitespace-nowrap ${accentTextClass}`}
                >
                  <span className="hidden sm:inline">View</span>
                  <ChevronRight className="w-4 h-4" />
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Expandable Offer Details Modal */}
      {selectedAd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/60 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Sponsored offer: ${selectedAd.title}`}
        >
          <div className="w-full max-w-lg bg-[#FFFFFF] rounded-[8px] border border-[#E5E7EB] flex flex-col max-h-[90vh] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <ProductThumbnail
                  title={`${selectedAd.title} ${selectedAd.description}`}
                  imageUrl={selectedAd.image_url}
                  size="md"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280]">
                    <span className="font-semibold text-[#C2410C]">
                      Sponsored Offer
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#111827] truncate">
                      {selectedAd.shop_name || selectedAd.sponsor}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-[#111827] truncate mt-0.5">
                    {selectedAd.title}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAd(null)}
                aria-label="Close offer details"
                className="p-1.5 rounded-[6px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F6F6F4] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-sm text-[#111827]">
              {selectedAd.media_type === 'video' && selectedAd.video_url ? (
                <div className="rounded-[8px] overflow-hidden border border-[#F6B26B] bg-[#141414]">
                  <video src={selectedAd.video_url} poster={selectedImg || undefined} controls muted playsInline preload="metadata" aria-label={selectedAd.title} className="w-full h-48 sm:h-56 object-contain" />
                </div>
              ) : selectedImg ? (
                <div className="rounded-[8px] overflow-hidden border border-[#E5E7EB] bg-[#F6F6F4]">
                  <img src={selectedImg} alt={selectedAd.title} className="w-full h-48 sm:h-56 object-cover" referrerPolicy="no-referrer" />
                </div>
              ) : null}

              {(() => {
                const modalSav = computePromoSavings(
                  selectedAd.original_price_kes,
                  selectedAd.promo_price_kes
                );
                if (!modalSav.hasPromo) return null;
                return (
                  <div className="rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2.5 flex flex-wrap items-center gap-2 font-mono tabular-nums">
                    <span className="px-2.5 py-0.5 rounded-[4px] bg-[#DC2626] text-white text-sm font-bold">
                      {formatKes(modalSav.current)}
                    </span>
                    {modalSav.hasDiscount && (
                      <>
                        <span className="text-xs text-[#6B7280] line-through">
                          {formatKes(modalSav.original)}
                        </span>
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] text-[11px] font-bold">
                          Save {formatKes(modalSav.savedAmount)} (-{modalSav.discountPct}%)
                        </span>
                      </>
                    )}
                  </div>
                );
              })()}

              <p className="text-sm text-[#111827] leading-relaxed whitespace-pre-wrap">
                {selectedAd.description}
              </p>

              <div className="rounded-[8px] bg-[#F6F6F4] border border-[#E5E7EB] p-3.5 space-y-2 text-xs">
                {(selectedAd.county || selectedAd.town || selectedAd.exact_location) && (
                  <p className="flex items-start gap-2 text-[#111827]">
                    <MapPin className="w-4 h-4 text-[#6B7280] shrink-0 mt-0.5" />
                    <span>
                      {[
                        selectedAd.exact_location,
                        selectedAd.town,
                        selectedAd.county ? `${selectedAd.county} County` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </p>
                )}

                {selectedAd.offer_policy && (
                  <p className="flex items-start gap-2 text-[#111827]">
                    <ShieldCheck className="w-4 h-4 text-[#0F5132] shrink-0 mt-0.5" />
                    <span>
                      <strong>Offer Policy:</strong> {selectedAd.offer_policy}
                    </span>
                  </p>
                )}

                {selectedAd.payment_method && (
                  <p className="flex items-start gap-2 text-[#111827]">
                    <CreditCard className="w-4 h-4 text-[#6B7280] shrink-0 mt-0.5" />
                    <span>
                      <strong>Accepted Payment:</strong> {selectedAd.payment_method}
                    </span>
                  </p>
                )}

                {selectedAd.contact_info && (
                  <p className="text-[#6B7280]">
                    <strong className="text-[#111827]">Shop Contact:</strong> {selectedAd.contact_info}
                  </p>
                )}

              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E5E7EB] bg-[#FFFFFF] flex flex-wrap items-center justify-end gap-2 shrink-0">
              {selectedLink && (
                <a
                  href={selectedLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-[#E5E7EB] text-xs font-semibold text-[#111827] hover:bg-[#F6F6F4] min-h-[40px]"
                >
                  Visit Link
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}

              {selectedAd.owner_uid && onMessageUser && (
                <button
                  type="button"
                  onClick={() => {
                    const targetUid = selectedAd.owner_uid!;
                    const targetName = selectedAd.owner_username || selectedAd.sponsor;
                    const topic = `Offer inquiry (${selectedAd.shop_name || selectedAd.sponsor}): ${selectedAd.title}`;
                    setSelectedAd(null);
                    onMessageUser(targetUid, targetName, topic);
                  }}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] text-xs font-semibold min-h-[40px] ${primaryBtnClass}`}
                >
                  <MessageCircle className="w-4 h-4" />
                  Learn More · Private Chat
                </button>
              )}

              <button
                type="button"
                onClick={() => setSelectedAd(null)}
                className="px-3.5 py-2 rounded-[6px] border border-[#E5E7EB] text-xs font-semibold text-[#111827] hover:bg-[#F6F6F4] min-h-[40px]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
