import React, { useState } from 'react';
import { StockDot } from './StockDot.tsx';
import type { StockLevel } from './stockLevel.ts';
import {
  Calendar,
  Check,
  Heart,
  MessageCircle,
  Repeat,
  Send,
  ShoppingBag,
  Store,
  Ticket,
  Star,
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
  inStock?: boolean;
  /** Three-level stock dot. Takes precedence over inStock. */
  stockLevel?: StockLevel | null;
  /** Optional review summary; nothing renders unless both are valid. */
  ratingAverage?: number | null;
  ratingCount?: number | null;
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

export function isValidRating(average: number | null | undefined, count: number | null | undefined): boolean {
  return Number.isFinite(average) && (average as number) > 0 && Number.isInteger(count) && (count as number) > 0;
}

export const RatingBadge: React.FC<{ average: number; count: number }> = ({ average, count }) => (
  <span
    data-rating="true"
    className="ml-auto inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap font-semibold text-[var(--text-1)]"
    aria-label={`Rated ${average.toFixed(1)} from ${count} reviews`}
  >
    <Star className="h-3 w-3 fill-current text-[var(--maze-stock-low)]" strokeWidth={1.5} aria-hidden="true" />
    {average.toFixed(1)} <span className="font-normal text-[var(--text-2)]">({count})</span>
  </span>
);

export const ProductCard: React.FC<ProductCardProps> = ({
  title,
  brand,
  shopName,
  imageUrl,
  amountMinor,
  oldAmountMinor,
  unit,
  offerTag,
  inStock = false,
  stockLevel: stockLevelProp,
  ratingAverage,
  ratingCount,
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
  const hasRating = isValidRating(ratingAverage, ratingCount);
  const isPromoted = cleanOffer?.toLowerCase() === 'promoted';

  return (
    <article
      className={`group flex h-full min-w-0 flex-col rounded-[18px] border border-[var(--border-subtle)] bg-[var(--surface-1)] p-2.5 sm:p-3 shadow-none cursor-pointer transition-colors motion-reduce:transition-none [@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:border-[var(--text-2)] motion-reduce:hover:translate-y-0 ${className}`.trim()}
    >
      <div className="relative min-w-0">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`View ${title}`}
          className="relative block aspect-[4/3] max-h-[112px] w-full overflow-hidden rounded-[12px] bg-[var(--surface-2)] p-2"
        >
          {imageUrl && imgState !== 'error' ? (
            <>
              {imgState === 'loading' ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 animate-pulse bg-[var(--surface-2)] motion-reduce:animate-none"
                />
              ) : null}
              <img
                src={imageUrl}
                alt={title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={() => setImgState('loaded')}
                onError={() => setImgState('error')}
                className={`crisp-studio-img h-full w-full object-contain transition-opacity duration-200 motion-reduce:transition-none ${imgState === 'loaded' ? 'opacity-100' : 'opacity-0'}`}
              />
            </>
          ) : (
            <span className="block w-full truncate whitespace-nowrap text-center text-[11px] font-medium text-[var(--text-2)]">
              {title}
            </span>
          )}
        </button>

        {(discountPct > 0 || cleanOffer) ? (
          <div className="absolute left-2 top-2 flex max-w-[calc(100%-3.5rem)] min-w-0 items-center gap-1 overflow-hidden">
            {discountPct > 0 ? (
              <span className="shrink-0 rounded-[5px] bg-[var(--maze-price)] px-1.5 py-1 text-[9px] font-bold tabular-nums text-white dark:text-[#141414]">
                -{discountPct}%
              </span>
            ) : null}
            {cleanOffer ? (
              <span className={`min-w-0 truncate rounded-[5px] px-1.5 py-1 text-[9px] font-bold ${isPromoted ? 'bg-[#FACC15] text-[#141414]' : 'bg-[var(--maze-price)] text-white dark:text-[#141414]'}`}>
                {cleanOffer}
              </span>
            ) : null}
          </div>
        ) : null}

        {(stockLevelProp ?? (inStock ? 'in' : null)) ? (
          <StockDot level={(stockLevelProp ?? 'in') as StockLevel} className="absolute bottom-2 left-2" />
        ) : null}

        {onToggleWishlist ? (
          <button
            type="button"
            onClick={onToggleWishlist}
            aria-pressed={isSaved}
            aria-label={isSaved ? `Remove ${title} from wishlist` : `Save ${title} to wishlist`}
            className={`absolute right-2 top-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${isSaved ? 'bg-[var(--red-surface)] text-[var(--red)]' : 'bg-[var(--surface-1)] text-[var(--text-2)]'}`}
          >
            <Heart className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-2">
        {cleanBrand ? (
          <p className="truncate whitespace-nowrap text-[9px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            {cleanBrand}
          </p>
        ) : null}
        <h3 className="min-w-0 truncate whitespace-nowrap text-[12px] font-bold leading-tight text-[var(--text-1)] sm:text-[13px]">
          <button
            type="button"
            onClick={onOpen}
            className="block w-full truncate whitespace-nowrap text-left focus-visible:outline-none focus-visible:underline"
          >
            {title}
          </button>
        </h3>

        <div
          data-product-meta-row="store-stock-rating"
          className="flex min-w-0 items-center gap-1 whitespace-nowrap text-[10px] text-[var(--text-2)]"
        >
          <Store className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          {onShopClick ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onShopClick();
              }}
              className="min-w-0 truncate whitespace-nowrap text-left hover:text-[var(--text-1)] focus-visible:outline-none focus-visible:underline"
            >
              {shopName}
            </button>
          ) : (
            <span className="min-w-0 truncate whitespace-nowrap">{shopName}</span>
          )}
          {hasRating ? <RatingBadge average={ratingAverage as number} count={ratingCount as number} /> : null}
          {onMessageStore ? (
            <button
              type="button"
              onClick={onMessageStore}
              aria-label={`Message ${shopName}`}
              title={`Message ${shopName}`}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-2)] hover:text-[var(--text-1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="mt-auto flex min-w-0 items-center justify-between gap-2 pt-1.5">
          <div className="min-w-0 flex-1 overflow-hidden whitespace-nowrap [--text-3:var(--text-2)]">
            <PriceTag
              amountMinor={amountMinor}
              oldAmountMinor={hasValidOldPrice ? oldAmountMinor : undefined}
              unit={unit}
              className="min-w-0 !flex-nowrap whitespace-nowrap text-[12px] sm:text-[13px] [&>span]:min-w-0 [&>span]:truncate"
            />
          </div>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onAction();
            }}
            aria-label={justAdded ? 'Added' : actionLabel}
            title={justAdded ? 'Added' : actionLabel}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--accent)] text-[var(--surface-1)] transition-colors motion-reduce:transition-none [@media(hover:hover)]:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2"
          >
            {justAdded ? (
              <Check className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <ActionIcon className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </article>
  );
};
