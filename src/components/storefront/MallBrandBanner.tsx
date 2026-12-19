import React from 'react';
import { ArrowUpRight, Store } from 'lucide-react';
import { parseHexColor, readableTextColor } from '../../lib/colorContrast.ts';
import type { SponsoredSlotItem } from '../../shared/adMarketplace/types.ts';

export interface MallBrandBannerProps {
  banner: SponsoredSlotItem;
  onClick: () => void;
}

// SponsoredSlotItem currently has no admin colour or top-brand flag; keep the banner on accessible Maze theme tokens and render only its supplied label.
export const MallBrandBanner: React.FC<MallBrandBannerProps> = ({ banner, onClick }) => {
  const brand = parseHexColor(banner.brand_color) ? (banner.brand_color as string) : null;
  const text = brand ? readableTextColor(brand) : null;
  const style = brand ? { backgroundColor: brand, color: text as string, borderColor: brand } : undefined;
  const t1 = brand ? 'text-inherit' : 'text-[var(--text-1)]';
  const t2 = brand ? 'text-inherit opacity-90' : 'text-[var(--text-2)]';
  return (
  <button
    style={style}
    type="button"
    onClick={onClick}
    aria-label={`Open featured placement: ${banner.creative_title}`}
    className={`flex h-[64px] w-full min-w-0 items-center gap-2 overflow-hidden rounded-[12px] border border-[var(--border-subtle)] ${brand ? '' : 'bg-[var(--surface-2)]'} px-2.5 text-left sm:h-[68px] sm:gap-2.5 sm:px-3`}
  >
    {banner.creative_image_url ? (
      <img
        src={banner.creative_image_url}
        alt=""
        loading="lazy"
        className="h-[48px] w-[58px] shrink-0 rounded-[8px] bg-[var(--surface-1)] object-cover sm:h-[52px] sm:w-[64px]"
      />
    ) : (
      <span className={`flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface-1)] ${t2}`}>
        <Store className="h-5 w-5" strokeWidth={1.5} />
      </span>
    )}
    <span className="min-w-0 flex-1">
      <span className={`block truncate whitespace-nowrap text-[9px] font-bold uppercase tracking-wide ${t2}`}>
        {banner.top_brand ? 'Our Top Brand' : banner.sponsored_label}
      </span>
      <span className={`block truncate whitespace-nowrap text-[12px] font-bold ${t1}`}>
        {banner.creative_title}
      </span>
      {banner.shop_name || banner.creative_description ? (
        <span className={`block truncate whitespace-nowrap text-[10px] ${t2}`}>
          {banner.shop_name || banner.creative_description}
        </span>
      ) : null}
    </span>
    <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[10px] font-semibold ${t2}`}>
      {banner.cta_label || 'View'}
      <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
    </span>
  </button>
  );
};
