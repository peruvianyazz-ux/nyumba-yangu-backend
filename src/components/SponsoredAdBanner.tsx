import React, { useState } from 'react';
import {
  ChevronRight,
  CreditCard,
  ExternalLink,
  MapPin,
  MessageCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import { formatKes, isAdLive, sortLiveAds } from '../shared/summaryCore.ts';
import { computePromoSavings, getAdTierSpec } from '../shared/syncCore.ts';
import type { SponsoredAd } from '../shared/types.ts';
import { isCustomVendorUploadUrl, ProductThumbnail } from './ProductThumbnail.tsx';

interface SponsoredAdBannerProps {
  ads: SponsoredAd[];
  heading?: string;
  accent?: 'blue' | 'green';
  variant?: 'default' | 'row_break';
  themeIndex?: number;
  onMessageUser?: (targetUid: string, targetUsername: string, topic?: string) => void;
}

const ROW_BREAK_THEMES = [
  {
    shell: 'bg-gradient-to-r from-[#0284C7] via-[#0369A1] to-[#0E7490] text-white border-[#0369A1]',
    kicker: 'bg-[#DC2626] text-white',
    sub: 'text-sky-100',
    cta: 'bg-[#FFFFFF] text-[#0369A1] hover:bg-[#F0F9FF]',
    priceBg: 'bg-[#FFFFFF] text-[#DC2626]',
    oldPrice: 'text-sky-200',
  },
  {
    shell: 'bg-gradient-to-r from-[#0D9488] via-[#0F766E] to-[#0F5132] text-white border-[#0F766E]',
    kicker: 'bg-[#E85D04] text-white',
    sub: 'text-teal-100',
    cta: 'bg-[#FFFFFF] text-[#0F5132] hover:bg-[#ECFDF5]',
    priceBg: 'bg-[#FFFFFF] text-[#DC2626]',
    oldPrice: 'text-teal-200',
  },
  {
    shell: 'bg-gradient-to-r from-[#E85D04] via-[#EA580C] to-[#DC2626] text-white border-[#C2410C]',
    kicker: 'bg-[#0F172A] text-white',
    sub: 'text-orange-100',
    cta: 'bg-[#FFFFFF] text-[#C2410C] hover:bg-[#FFF7ED]',
    priceBg: 'bg-[#FFFFFF] text-[#DC2626]',
    oldPrice: 'text-orange-200',
  },
  {
    shell: 'bg-gradient-to-r from-[#0F5132] via-[#15803D] to-[#166534] text-white border-[#0F5132]',
    kicker: 'bg-[#FBBF24] text-[#0F172A]',
    sub: 'text-emerald-100',
    cta: 'bg-[#FFFFFF] text-[#0F5132] hover:bg-[#ECFDF5]',
    priceBg: 'bg-[#FFFFFF] text-[#DC2626]',
    oldPrice: 'text-emerald-200',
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
  heading,
  accent = 'blue',
  variant = 'default',
  themeIndex = 0,
  onMessageUser,
}) => {
  const [selectedAd, setSelectedAd] = useState<SponsoredAd | null>(null);

  const liveAds = sortLiveAds(ads.filter((ad) => isAdLive(ad)));
  if (liveAds.length === 0) return null;

  const isGreen = accent === 'green';
  const primaryBtnClass = isGreen
    ? 'bg-[#0F5132] hover:bg-[#0B3D26] text-white'
    : 'bg-[#0F5132] hover:bg-[#0B3D26] text-white';
  const accentTextClass = 'text-[#0F5132]';
  const selectedImg =
    selectedAd && isCustomVendorUploadUrl(selectedAd.image_url) ? selectedAd.image_url.trim() : null;
  const selectedLink = selectedAd ? safeExternalUrl(selectedAd.link_url) : null;

  return (
    <section className="space-y-2.5" aria-label={heading || 'Sponsored vendor offers'}>
      {heading && (
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#0F172A]">{heading}</h3>
          <span className="text-[11px] text-[#64748B]">Tap an offer for full details</span>
        </div>
      )}

      {variant === 'row_break' ? (
        <div className={liveAds.length === 1 ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 md:grid-cols-2 gap-3'}>
          {liveAds.map((ad, idx) => {
            const theme = ROW_BREAK_THEMES[(themeIndex + idx) % ROW_BREAK_THEMES.length];
            const sav = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
            const locationText = [ad.town, ad.county].filter(Boolean).join(', ');
            return (
              <button
                key={ad.id}
                type="button"
                onClick={() => setSelectedAd(ad)}
                className={`w-full text-left rounded-[12px] border p-3.5 sm:p-4 flex items-center justify-between gap-3.5 shadow-xs transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F5132] ${theme.shell}`}
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-[10px] bg-white p-1 shrink-0 flex items-center justify-center overflow-hidden shadow-xs">
                    <ProductThumbnail
                      title={`${ad.title} ${ad.description}`}
                      imageUrl={ad.image_url}
                      size="md"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-sans font-bold">
                      <span className={`px-2 py-0.5 rounded-[5px] tracking-wide ${theme.kicker}`}>
                        {ad.promo_badge || 'Sponsored Offer'}
                      </span>
                      <span className="truncate opacity-95">
                        {ad.shop_name || ad.sponsor}
                        {locationText ? ` · ${locationText}` : ''}
                      </span>
                    </div>
                    <p className="text-sm sm:text-base font-extrabold leading-snug line-clamp-1">
                      {ad.title}
                    </p>
                    {sav.hasPromo ? (
                      <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                        <span className={`px-2 py-0.5 rounded-[5px] text-xs font-extrabold ${theme.priceBg}`}>
                          {formatKes(sav.current)}
                        </span>
                        {sav.hasDiscount && (
                          <span className={`text-xs line-through ${theme.oldPrice}`}>
                            {formatKes(sav.original)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <p className={`text-xs line-clamp-1 ${theme.sub}`}>
                        {ad.offer_policy || ad.description}
                      </p>
                    )}
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 shadow-xs transition-colors ${theme.cta}`}
                >
                  <span>Shop Offer</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </button>
            );
          })}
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
                  ? 'text-white bg-[#E85D04] px-2 py-0.5 rounded-[5px] font-sans'
                  : 'text-[#64748B] font-sans';
            const cardTint =
              idx % 2 === 0
                ? 'bg-[#FFFDF9] border-[#FDE68A]/80 hover:border-[#E85D04]'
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
                        {tier.id === 'starter' ? 'Sponsored' : tier.label}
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
                    <p className="mt-0.5 text-sm font-bold text-[#0F172A] truncate">{ad.title}</p>
                    {(() => {
                      const sav = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
                      if (!sav.hasPromo) return null;
                      return (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                          <span className="px-2 py-0.5 rounded-[5px] bg-[#DC2626] text-white text-xs font-bold">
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
              {selectedImg && (
                <div className="rounded-[8px] overflow-hidden border border-[#E5E7EB] bg-[#F6F6F4]">
                  <img
                    src={selectedImg}
                    alt={selectedAd.title}
                    className="w-full h-48 sm:h-56 object-cover"
                    referrerPolicy="no-referrer"
                  />
                </div>
              )}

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

                {selectedAd.mpesa_receipt && (
                  <p className="text-[11px] text-[#6B7280] font-mono">
                    Verified Ad Ref: {selectedAd.mpesa_receipt}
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
