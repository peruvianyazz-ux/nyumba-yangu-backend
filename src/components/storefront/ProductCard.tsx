import React, { useState } from 'react';
import {
  Calendar,
  Check,
  MessageCircle,
  Repeat,
  Send,
  ShoppingBag,
  Store,
  Heart,
  Ticket,
} from 'lucide-react';
import { PriceTag } from './PriceTag';

export type ProductActionKind =
  | 'bag'
  | 'book'
  | 'enquire'
  | 'ticket'
  | 'subscribe'
  | 'request';

export interface ProductCardProps {
  title: string;
  brand?: string | null;
  shopName: string;
  imageUrl?: string | null;
  /** Current price in minor units (cents). */
  amountMinor: number;
  /** Optional original price in minor units (cents). Discount % is computed only when oldAmountMinor > amountMinor. */
  oldAmountMinor?: number | null;
  unit?: string | null;
  offerTag?: string | null;
  actionKind?: ProductActionKind;
  justAdded?: boolean;
  onOpen: () => void;
  onAction: () => void;
  onShopClick?: () => void;
  onMessageStore?: () => void;
  isSaved?: boolean;
  onToggleWishlist?: () => void;
  className?: string;
}

const ACTION_CONFIG: Record<
  ProductActionKind,
  { label: string; Icon: React.ComponentType<{ className?: string; strokeWidth?: number }> }
> = {
  bag: { label: 'Add to bag', Icon: ShoppingBag },
  book: { label: 'Book', Icon: Calendar },
  enquire: { label: 'Enquire', Icon: MessageCircle },
  ticket: { label: 'Get ticket', Icon: Ticket },
  subscribe: { label: 'Subscribe', Icon: Repeat },
  request: { label: 'Request', Icon: Send },
};

export const ProductCard: React.FC<ProductCardProps> = ({
  title,
  brand,
  shopName,
  imageUrl,
  amountMinor,
  oldAmountMinor,
  unit,
  offerTag,
  actionKind = 'bag',
  justAdded = false,
  onOpen,
  onAction,
  onShopClick,
  onMessageStore,
  isSaved = false,
  onToggleWishlist,
  className = '',
}) => {
  const [imgState, setImgState] = useState<'loading' | 'loaded' | 'error'>(
    imageUrl ? 'loading' : 'error'
  );

  const hasValidOldPrice =
    typeof oldAmountMinor === 'number' &&
    Number.isFinite(oldAmountMinor) &&
    oldAmountMinor > 0 &&
    Number.isFinite(amountMinor) &&
    oldAmountMinor > amountMinor;

  const discountPct = hasValidOldPrice
    ? Math.round(((oldAmountMinor - amountMinor) / oldAmountMinor) * 100)
    : 0;

  const { label: actionLabel, Icon: ActionIcon } =
    ACTION_CONFIG[actionKind] ?? ACTION_CONFIG.bag;

  const cleanBrand = typeof brand === 'string' && brand.trim().length > 0 ? brand.trim() : null;
  const cleanOffer =
    typeof offerTag === 'string' && offerTag.trim().length > 0 ? offerTag.trim() : null;

  return (
    <article
      className={`group rounded-[20px] bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] p-2.5 sm:p-3 shadow-none flex flex-col justify-between cursor-pointer transition-colors motion-reduce:transition-none [@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:border-[#141414]/20 dark:[@media(hover:hover)]:hover:border-white/20 motion-reduce:hover:translate-y-0 min-w-0 ${className}`.trim()}
    >
      <div className="space-y-2 min-w-0">
        {/* Top row: optional discount micro-badge top-left + optional offer tag top-right */}
        {(discountPct > 0 || cleanOffer || onToggleWishlist) && (
          <div className="flex items-center justify-between gap-2 min-w-0">
            {discountPct > 0 ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#BE123C] text-white text-[10px] font-semibold tracking-wide tabular-nums shrink-0">
                -{discountPct}%
              </span>
            ) : (
              <span />
            )}
            {cleanOffer ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FFE4E6] text-[#BE123C] dark:bg-[#4C0519] dark:text-[#FDA4AF] text-[10px] font-semibold truncate max-w-[120px]">
                {cleanOffer}
              </span>
            ) : null}
            {onToggleWishlist ? (
              <button type="button" onClick={onToggleWishlist} aria-pressed={isSaved}
                aria-label={isSaved ? `Remove ${title} from wishlist` : `Save ${title} to wishlist`}
                className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${isSaved ? 'bg-[#FFE4E6] text-[#BE123C] dark:bg-[#4C0519] dark:text-[#FDA4AF]' : 'bg-white/80 dark:bg-[#141414] text-[#7A7A7E]'}`}>
                <Heart className={`w-3.5 h-3.5 ${isSaved ? 'fill-current' : ''}`} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        )}

        {/* Centred image: 110px mobile, 150px desktop, #E5E5EA fallback, shimmer or plain name tile */}
        <button type="button" onClick={onOpen} aria-label={`View ${title}`} className="relative h-[100px] sm:h-[132px] w-full rounded-[14px] bg-[#E5E5EA] dark:bg-[#1C1C1E] flex items-center justify-center overflow-hidden p-2">
          {imageUrl && imgState !== 'error' ? (
            <>
              {imgState === 'loading' && (
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-[#E5E5EA] dark:bg-[#1C1C1E] animate-pulse motion-reduce:animate-none"
                />
              )}
              <img
                src={imageUrl}
                alt={title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={() => setImgState('loaded')}
                onError={() => setImgState('error')}
                className={`crisp-studio-img w-full h-full object-contain transition-opacity duration-300 motion-reduce:transition-none ${
                  imgState === 'loaded' ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </>
          ) : (
            <span className="px-2 text-center text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA] line-clamp-2">
              {title}
            </span>
          )}
        </button>

        {/* Metadata: brand, title, shop line (all min-w-0 + truncate, zero SKUs) */}
        <div className="space-y-0.5 min-w-0">
          {cleanBrand ? (
            <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-[#7A7A7E] dark:text-[#B4B4BA] truncate">
              {cleanBrand}
            </p>
          ) : null}
          <h3 className="text-[14px] sm:text-[15px] font-bold text-[#141414] dark:text-white leading-snug truncate">
            <button type="button" onClick={onOpen} className="text-left w-full truncate focus-visible:underline">{title}</button>
          </h3>
          <div className="flex items-center gap-1 min-w-0 text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA]">
            <Store className="w-3 h-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {onShopClick ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onShopClick();
                }}
                className="truncate text-left hover:text-[#141414] dark:hover:text-white focus-visible:outline-none focus-visible:underline min-w-0"
              >
                {shopName}
              </button>
            ) : (
              <span className="truncate min-w-0">{shopName}</span>
            )}
            {onMessageStore ? (
              <button type="button" onClick={onMessageStore} aria-label={`Message ${shopName}`} title={`Message ${shopName}`}
                className="p-1 rounded-full text-[#7A7A7E] hover:text-[#141414] dark:text-neutral-400 dark:hover:text-white shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white">
                <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Bottom row: PriceTag on left, 34px circular action button on right */}
      <div className="pt-2.5 mt-0.5 flex items-center justify-between gap-2 min-w-0">
        <PriceTag
          amountMinor={amountMinor}
          oldAmountMinor={hasValidOldPrice ? oldAmountMinor : undefined}
          unit={unit}
          className="min-w-0 text-sm sm:text-[15px]"
        />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onAction();
          }}
          aria-label={justAdded ? 'Added' : actionLabel}
          title={justAdded ? 'Added' : actionLabel}
          className="w-[34px] h-[34px] rounded-full shrink-0 flex items-center justify-center bg-[#E85D04] text-white border border-[#FDBA74] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] dark:bg-[#E85D04] dark:text-white transition-colors motion-reduce:transition-none [@media(hover:hover)]:hover:bg-[#C94F03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white focus-visible:ring-offset-2"
        >
          {justAdded ? (
            <Check className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <ActionIcon className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
          )}
        </button>
      </div>
    </article>
  );
};
