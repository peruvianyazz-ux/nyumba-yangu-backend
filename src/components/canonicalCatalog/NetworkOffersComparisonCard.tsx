import React from 'react';
import { ExternalLink, ShieldCheck, Store, Truck } from 'lucide-react';
import type { PresentedNetworkOffer } from '../../shared/canonicalCatalog/types.ts';

interface NetworkOffersComparisonCardProps {
  standardName: string;
  gtin?: string | null;
  brand?: string | null;
  manufacturer?: string | null;
  unitOfMeasure?: string;
  regulatoryClassName?: string | null;
  offers: PresentedNetworkOffer[];
}

function formatKesMinor(minor: number): string {
  return `KES ${(Number(minor || 0) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export const NetworkOffersComparisonCard: React.FC<NetworkOffersComparisonCardProps> = ({
  standardName,
  gtin,
  brand,
  manufacturer,
  unitOfMeasure,
  regulatoryClassName,
  offers,
}) => {
  const directOffers = offers.filter((o) => o.listing_type === 'direct_vendor');
  const partnerOffers = offers.filter((o) => o.listing_type === 'partner');
  const affiliateOffers = offers.filter((o) => o.listing_type === 'affiliate');

  const renderOfferRow = (
    offer: PresentedNetworkOffer & { is_sponsored?: boolean; last_price_verified_at?: string | null }
  ) => {
    const effectiveMinor =
      offer.promo_price_minor !== null && offer.promo_price_minor < offer.price_minor
        ? offer.promo_price_minor
        : offer.price_minor;
    const stampIso = offer.last_price_verified_at || offer.updated_at;
    const stampText = stampIso
      ? new Date(stampIso).toLocaleString('en-KE', {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : 'Unknown';

    return (
      <div
        key={offer.id}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 border-b border-slate-100 last:border-b-0"
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
            <span className="truncate">{offer.shop_name}</span>
            <span className="text-xs font-normal text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="text-xs font-medium text-slate-600">
              {offer.listing_type === 'direct_vendor'
                ? 'Direct Vendor'
                : offer.listing_type === 'partner'
                  ? 'Partner Merchant'
                  : 'Affiliate Referral'}
            </span>
            {offer.is_sponsored && (
              <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                Sponsored
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 truncate">
            Seller listing: {offer.seller_description}
          </p>
          <p className="text-xs text-slate-500">
            {[offer.county, offer.town].filter(Boolean).join(', ') || 'Kenya'}
            {' · '}
            {offer.stock_disclosure_label}
            {' · '}
            Updated {stampText}
          </p>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
          <div className="text-right tabular-nums">
            <p className="text-sm font-bold text-slate-900">{formatKesMinor(effectiveMinor)}</p>
            {offer.promo_price_minor !== null && offer.promo_price_minor < offer.price_minor && (
              <p className="text-xs text-slate-400 line-through">
                {formatKesMinor(offer.price_minor)}
              </p>
            )}
          </div>

          {offer.external_offer_url && offer.listing_type !== 'direct_vendor' ? (
            <a
              href={offer.external_offer_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Visit Merchant
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          ) : (
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
              {offer.can_checkout_on_platform ? 'Platform Checkout' : 'External Fulfilment'}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="space-y-1 border-b border-slate-100 pb-3">
        <h4 className="text-base font-bold text-slate-900">{standardName}</h4>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          {brand && <span>Brand: {brand}</span>}
          {manufacturer && (
            <>
              <span aria-hidden="true">·</span>
              <span>Manufacturer: {manufacturer}</span>
            </>
          )}
          {unitOfMeasure && (
            <>
              <span aria-hidden="true">·</span>
              <span>Unit: {unitOfMeasure}</span>
            </>
          )}
          {gtin && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">GTIN {gtin}</span>
            </>
          )}
          {regulatoryClassName && (
            <>
              <span aria-hidden="true">·</span>
              <span>{regulatoryClassName}</span>
            </>
          )}
        </div>
      </div>

      {offers.length === 0 ? (
        <p className="text-xs text-slate-500 py-4">
          No active direct vendor, partner, or affiliate offers linked to this canonical product yet.
        </p>
      ) : (
        <div className="space-y-5">
          {directOffers.length > 0 && (
            <section className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                <Store className="w-3.5 h-3.5" />
                <span>Direct Vendors ({directOffers.length})</span>
                <span className="text-slate-400" aria-hidden="true">
                  ·
                </span>
                <span className="font-normal text-slate-500">Seller POS-managed inventory</span>
              </div>
              <div className="divide-y divide-slate-100">{directOffers.map(renderOfferRow)}</div>
            </section>
          )}

          {partnerOffers.length > 0 && (
            <section className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
                <Truck className="w-3.5 h-3.5" />
                <span>Partner Network ({partnerOffers.length})</span>
                <span className="text-slate-400" aria-hidden="true">
                  ·
                </span>
                <span className="font-normal text-slate-500">
                  Partner-reported availability only — not platform-controlled inventory
                </span>
              </div>
              <div className="divide-y divide-slate-100">{partnerOffers.map(renderOfferRow)}</div>
            </section>
          )}

          {affiliateOffers.length > 0 && (
            <section className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Affiliate Links ({affiliateOffers.length})</span>
                <span className="text-slate-400" aria-hidden="true">
                  ·
                </span>
                <span className="font-normal text-slate-500">
                  External merchant offers — stock and fulfilment are not controlled by Maze
                </span>
              </div>
              <div className="divide-y divide-slate-100">{affiliateOffers.map(renderOfferRow)}</div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
