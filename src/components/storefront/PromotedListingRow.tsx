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
    <article className="flex min-h-[88px] w-full min-w-0 items-center gap-2.5 rounded-[14px] border border-[#E5E5E7] bg-white p-2 dark:border-[#2C2C2E] dark:bg-[#0A0A0A] sm:min-h-[92px] sm:gap-3 sm:p-2.5">
      <button type="button" onClick={onOpen} aria-label={`View ${item.product}`} className="h-[64px] w-[64px] shrink-0 overflow-hidden rounded-[9px] bg-[#F0F0F2] dark:bg-[#141414]">
        <ProductStudioImage title={item.product} department={item.category} imageUrl={imageUrl || undefined} className="h-full w-full bg-transparent p-1" />
      </button>
      <div className="min-w-0 flex-1">
        <span className="inline-flex rounded-[4px] bg-[#C94F03] px-1.5 py-0.5 text-[9px] font-bold text-white">Promoted</span>
        <button type="button" onClick={onOpen} className="mt-0.5 block max-w-full truncate text-left text-[11px] font-bold text-[#141414] dark:text-white">{item.product}</button>
        <p className="truncate text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">{item.shop_name}</p>
        <div className="mt-0.5 flex min-w-0 items-baseline gap-1.5 tabular-nums">
          <span className="text-[11px] font-bold text-[#C94F03] dark:text-[#FDBA74]">{formatKes(price.effective)}</span>
          {price.hasDeal ? (
            <>
              <span className="truncate text-[9px] text-[#7A7A7E] line-through dark:text-[#B4B4BA]">{formatKes(price.regular)}</span>
              <span className="shrink-0 rounded-[4px] bg-[#FFE4E6] px-1 py-0.5 text-[9px] font-bold text-[#BE123C] dark:bg-[#4C0519] dark:text-[#FDA4AF]">-{price.discountPct}%</span>
            </>
          ) : null}
        </div>
      </div>
      <button type="button" onClick={onOpen} aria-label={`View ${item.product} details`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#7A7A7E] hover:bg-[#F0F0F2] dark:text-[#B4B4BA] dark:hover:bg-[#141414]">
        <ChevronRight className="h-4 w-4" strokeWidth={1.5} />
      </button>
      <button type="button" onClick={onAdd} aria-label={`Add ${item.product} to bag`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#C94F03] text-white hover:bg-[#B84300]">
        <ShoppingBag className="h-4 w-4" strokeWidth={1.5} />
      </button>
    </article>
  );
};
