import React from 'react';
import { ChevronRight, ShoppingBag } from 'lucide-react';
import type { VendorListing } from '../../shared/types.ts';
import { effectiveListingUnitPrice } from './mallFeed.ts';
import { ProductStudioImage, resolveProductThumbnailUrl } from '../ProductThumbnail.tsx';

export interface PromotedListingRowProps {
  item: VendorListing;
  onOpen: () => void;
  onAdd: () => void;
}

function formatKes(value: number): string {
  return `KSh ${Math.round(value).toLocaleString('en-KE')}`;
}

export const PromotedListingRow: React.FC<PromotedListingRowProps> = ({
  item,
  onOpen,
  onAdd,
}) => {
  const price = effectiveListingUnitPrice(item);
  const imageUrl = resolveProductThumbnailUrl({
    product: item.product,
    imageUrl: item.image_url || undefined,
  });

  return (
    <article className="flex min-h-[88px] w-full min-w-0 items-center gap-2 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-1)] p-2 sm:min-h-[92px] sm:gap-3 sm:p-2.5">
      <div className="relative h-[64px] w-[64px] shrink-0 overflow-hidden rounded-[10px] bg-[var(--surface-2)]">
        <button type="button" onClick={onOpen} aria-label={`View ${item.product}`} className="h-full w-full">
          <ProductStudioImage
            title={item.product}
            department={item.category}
            imageUrl={imageUrl || undefined}
            className="h-full w-full bg-transparent p-1"
          />
        </button>
        <span className="absolute left-1 top-1 rounded-[4px] bg-[var(--accent)] px-1 py-0.5 text-[8px] font-bold text-[var(--surface-1)]">
          Promoted
        </span>
      </div>

      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpen}
          className="block w-full truncate whitespace-nowrap text-left text-[11px] font-bold text-[var(--text-1)] sm:text-[12px]"
        >
          {item.product}
        </button>
        <p data-promoted-meta-row="store-rating" className="mt-0.5 truncate whitespace-nowrap text-[10px] text-[var(--text-2)]">
          {item.shop_name}
        </p>
        <div className="mt-1 flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap tabular-nums">
          <span className="shrink-0 text-[11px] font-bold text-[var(--text-1)]">
            {formatKes(price.effective)}
          </span>
          {price.hasDeal ? (
            <>
              <span className="min-w-0 truncate text-[9px] text-[var(--text-2)] line-through">
                {formatKes(price.regular)}
              </span>
              <span className="shrink-0 rounded-[4px] bg-[var(--red-surface)] px-1 py-0.5 text-[9px] font-bold text-[var(--red)]">
                -{price.discountPct}%
              </span>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={onAdd}
          aria-label={`Add ${item.product} to bag`}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--surface-1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <ShoppingBag className="h-4 w-4" strokeWidth={1.5} />
        </button>
        <button
          type="button"
          onClick={onOpen}
          aria-label={`View ${item.product} details`}
          className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-2)] hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <ChevronRight className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>
    </article>
  );
};
