import React from 'react';
import { ArrowRight, ShoppingBag, Star } from 'lucide-react';
import type { VendorListing } from '../../shared/types.ts';
import { effectiveListingUnitPrice } from './mallFeed.ts';
import { ProductStudioImage, resolveProductThumbnailUrl } from '../ProductThumbnail.tsx';

export interface PromotedListingRowProps {
  item: VendorListing;
  onOpen: () => void;
  onAdd: () => void;
  /** Optional review summary; nothing renders unless both are valid. */
  ratingAverage?: number | null;
  ratingCount?: number | null;
}

function formatKes(value: number): string {
  return `KSh ${Math.round(value).toLocaleString('en-KE')}`;
}

export const PromotedListingRow: React.FC<PromotedListingRowProps> = ({
  item,
  onOpen,
  onAdd,
  ratingAverage,
  ratingCount,
}) => {
  const price = effectiveListingUnitPrice(item);
  const imageUrl = resolveProductThumbnailUrl({
    product: item.product,
    imageUrl: item.image_url || undefined,
  });
  const place = [item.town, item.county].filter(Boolean)[0] || '';
  const showRating =
    Number.isFinite(ratingAverage) && (ratingAverage as number) > 0 && Number.isInteger(ratingCount) && (ratingCount as number) > 0;

  return (
    <article
      data-promoted-banner="true"
      className="flex min-h-[104px] w-full min-w-0 items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[linear-gradient(135deg,#FFF8DC,#FFF0B3)] p-3 shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-[var(--surface-1)]"
    >
      <div className="relative h-[84px] w-[84px] shrink-0 overflow-hidden rounded-xl bg-white/70 dark:bg-[var(--surface-2)]">
        <button type="button" onClick={onOpen} aria-label={`View ${item.product}`} className="h-full w-full">
          <ProductStudioImage
            title={item.product}
            department={item.category}
            imageUrl={imageUrl || undefined}
            className="h-full w-full bg-transparent p-1"
          />
        </button>
      </div>

      <div className="min-w-0 flex-1">
        <span className="inline-block rounded-md bg-[#FACC15] px-1.5 py-0.5 text-[10px] font-bold text-[#141414]">Promoted</span>
        <button
          type="button"
          onClick={onOpen}
          className="mt-1 block w-full truncate whitespace-nowrap text-left text-[13px] font-bold text-[#141414] dark:text-[var(--text-1)]"
        >
          {item.product}
        </button>
        <p data-promoted-meta-row="store-rating" className="mt-0.5 flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[11px] text-[#525252] dark:text-[var(--text-2)]">
          <span className="min-w-0 truncate">{item.shop_name}{place ? ` \u2022 ${place}` : ''}</span>
        </p>
        {showRating ? (
          <p data-rating="true" className="mt-0.5 flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-[#141414] dark:text-[var(--text-1)]">
            <Star className="h-3 w-3 fill-current text-[var(--maze-stock-low)]" strokeWidth={1.5} aria-hidden="true" />
            {(ratingAverage as number).toFixed(1)} <span className="font-normal text-[#525252] dark:text-[var(--text-2)]">({ratingCount} reviews)</span>
          </p>
        ) : null}
        <div className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 tabular-nums">
          <span className="shrink-0 text-[15px] font-bold text-[var(--maze-price)]">{formatKes(price.effective)}</span>
          {price.hasDeal ? (
            <>
              <span className="text-[11px] text-[#525252] line-through dark:text-[var(--text-2)]">{formatKes(price.regular)}</span>
              <span data-discount-pill="true" className="shrink-0 rounded-full bg-[#FFE4E8] px-2 py-0.5 text-[10px] font-bold text-[#BE123C]">
                {price.discountPct}% OFF
              </span>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-center gap-2">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Open ${item.product}`}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[#141414] text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <ArrowRight className="h-4 w-4" strokeWidth={2} />
        </button>
        <button
          type="button"
          onClick={onAdd}
          aria-label={`Add ${item.product} to bag`}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-white text-[#141414] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:bg-[var(--surface-2)] dark:text-[var(--text-1)]"
        >
          <ShoppingBag className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>
    </article>
  );
};
