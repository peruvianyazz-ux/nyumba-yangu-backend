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
  onMessageUser?: (targetUid: string, targetUsername: string, topic?: string) => void;
}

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
  onMessageUser,
}) => {
  const [selectedAd, setSelectedAd] = useState<SponsoredAd | null>(null);

  const liveAds = sortLiveAds(ads.filter((ad) => isAdLive(ad)));
  if (liveAds.length === 0) return null;

  const isGreen = accent === 'green';
  const primaryBtnClass = isGreen
    ? 'bg-[#2EAB48] hover:bg-[#248F3B] text-white'
    : 'bg-[#1F5FCF] hover:bg-[#194EB0] text-white';
  const accentTextClass = isGreen ? 'text-[#2EAB48]' : 'text-[#1F5FCF]';
  const selectedImg =
    selectedAd && isCustomVendorUploadUrl(selectedAd.image_url) ? selectedAd.image_url.trim() : null;
  const selectedLink = selectedAd ? safeExternalUrl(selectedAd.link_url) : null;

  return (
    <section className="space-y-2.5" aria-label={heading || 'Sponsored vendor offers'}>
      {heading && (
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">{heading}</h3>
          <span className="text-[11px] text-slate-500">Tap an offer for full details</span>
        </div>
      )}

      <div
        className={liveAds.length === 1 ? 'grid grid-cols-1 gap-3.5' : 'maze-bento-grid'}
      >
        {liveAds.map((ad) => {
          const locationText = [ad.town, ad.county ? `${ad.county} County` : '']
            .filter(Boolean)
            .join(', ');
          const tier = getAdTierSpec(ad.ad_tier);
          const tierClass =
            tier.id === 'featured'
              ? 'text-purple-700 bg-purple-100 px-1.5 py-0.5 rounded'
              : tier.id === 'growth'
                ? 'text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded'
                : 'text-[#D97706]';

          return (
            <button
              key={ad.id}
              type="button"
              onClick={() => setSelectedAd(ad)}
              className="bento-glass w-full text-left p-3.5 sm:p-4 flex items-center justify-between gap-3.5 hover:shadow-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2EAB48]"
            >
              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                <ProductThumbnail
                  title={`${ad.title} ${ad.description}`}
                  imageUrl={ad.image_url}
                  size="lg"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500">
                    <span className={`font-semibold uppercase tracking-wide ${tierClass}`}>
                      {tier.id === 'starter' ? 'Sponsored' : tier.label}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-700 truncate">
                      {ad.shop_name || ad.sponsor}
                    </span>
                    {locationText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{locationText}</span>
                      </>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm font-bold text-slate-900 truncate">{ad.title}</p>
                  {(() => {
                    const sav = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
                    if (!sav.hasPromo) return null;
                    return (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span className="px-2 py-0.5 rounded-md bg-gradient-to-r from-[#DC2626] to-[#F97316] text-white text-xs font-black shadow-xs">
                          {formatKes(sav.current)}
                        </span>
                        {sav.hasDiscount && (
                          <>
                            <span className="text-[11px] text-slate-400 line-through">
                              {formatKes(sav.original)}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-[#059669] text-[10px] font-extrabold">
                              Save {formatKes(sav.savedAmount)} (-{sav.discountPct}%)
                            </span>
                          </>
                        )}
                      </div>
                    );
                  })()}
                  <p className="mt-0.5 text-xs text-slate-600 truncate">
                    {ad.offer_policy || ad.description}
                  </p>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 whitespace-nowrap ${accentTextClass}`}
              >
                <span className="hidden sm:inline">View</span>
                <ChevronRight className="w-4 h-4" />
              </span>
            </button>
          );
        })}
      </div>

      {/* Expandable Offer Details Modal */}
      {selectedAd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Sponsored offer: ${selectedAd.title}`}
        >
          <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <ProductThumbnail
                  title={`${selectedAd.title} ${selectedAd.description}`}
                  imageUrl={selectedAd.image_url}
                  size="md"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                    <span className="font-bold uppercase tracking-wide text-[#D97706]">
                      Sponsored Offer
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-700 truncate">
                      {selectedAd.shop_name || selectedAd.sponsor}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 truncate mt-0.5">
                    {selectedAd.title}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAd(null)}
                aria-label="Close offer details"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-sm text-slate-700">
              {selectedImg && (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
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
                  <div className="rounded-xl border border-orange-200 bg-orange-50/70 px-3.5 py-2.5 flex flex-wrap items-center gap-2 tabular-nums">
                    <span className="px-2.5 py-0.5 rounded-md bg-gradient-to-r from-[#DC2626] to-[#F97316] text-white text-sm font-black shadow-xs">
                      {formatKes(modalSav.current)}
                    </span>
                    {modalSav.hasDiscount && (
                      <>
                        <span className="text-xs text-slate-400 line-through">
                          {formatKes(modalSav.original)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-[#059669] text-[11px] font-extrabold">
                          Save {formatKes(modalSav.savedAmount)} (-{modalSav.discountPct}%)
                        </span>
                      </>
                    )}
                  </div>
                );
              })()}

              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                {selectedAd.description}
              </p>

              <div className="rounded-xl bg-[#F5F7FA] border border-slate-200 p-3.5 space-y-2 text-xs">
                {(selectedAd.county || selectedAd.town || selectedAd.exact_location) && (
                  <p className="flex items-start gap-2 text-slate-700">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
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
                  <p className="flex items-start gap-2 text-slate-700">
                    <ShieldCheck className="w-4 h-4 text-[#2EAB48] shrink-0 mt-0.5" />
                    <span>
                      <strong>Offer Policy:</strong> {selectedAd.offer_policy}
                    </span>
                  </p>
                )}

                {selectedAd.payment_method && (
                  <p className="flex items-start gap-2 text-slate-700">
                    <CreditCard className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                    <span>
                      <strong>Accepted Payment:</strong> {selectedAd.payment_method}
                    </span>
                  </p>
                )}

                {selectedAd.contact_info && (
                  <p className="text-slate-600">
                    <strong>Shop Contact:</strong> {selectedAd.contact_info}
                  </p>
                )}

                {selectedAd.mpesa_receipt && (
                  <p className="text-[11px] text-slate-500 font-mono">
                    Verified Ad Ref: {selectedAd.mpesa_receipt}
                  </p>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-end gap-2 shrink-0">
              {selectedLink && (
                <a
                  href={selectedLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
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
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold min-h-[40px] ${primaryBtnClass}`}
                >
                  <MessageCircle className="w-4 h-4" />
                  Learn More · Private Chat
                </button>
              )}

              <button
                type="button"
                onClick={() => setSelectedAd(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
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
