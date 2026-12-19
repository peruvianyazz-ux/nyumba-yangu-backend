import React from 'react';
import { ArrowUpRight, Store } from 'lucide-react';
import type { SponsoredSlotItem } from '../../shared/adMarketplace/types.ts';

export interface MallBrandBannerProps {
  banner: SponsoredSlotItem;
  onClick: () => void;
}

export const MallBrandBanner: React.FC<MallBrandBannerProps> = ({ banner, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={`Open featured placement: ${banner.creative_title}`}
    className="flex h-[68px] w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-[14px] border border-[#E5E5E7] bg-[#FFF1E6] px-2.5 text-left dark:border-[#2C2C2E] dark:bg-[#3A1D0B] sm:h-[72px] sm:px-3"
  >
    {banner.creative_image_url ? (
      <img src={banner.creative_image_url} alt="" loading="lazy" className="h-[52px] w-[64px] shrink-0 rounded-[9px] bg-white/70 object-cover dark:bg-black/20" />
    ) : (
      <span className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-[9px] bg-white/70 text-[#9A3412] dark:bg-black/20 dark:text-[#FDBA74]">
        <Store className="h-5 w-5" strokeWidth={1.5} />
      </span>
    )}
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[9px] font-bold uppercase tracking-wide text-[#9A3412] dark:text-[#FDBA74]">{banner.sponsored_label}</span>
      <span className="block truncate text-[12px] font-bold text-[#141414] dark:text-white">{banner.creative_title}</span>
      {banner.shop_name || banner.creative_description ? (
        <span className="block truncate text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">{banner.shop_name || banner.creative_description}</span>
      ) : null}
    </span>
    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-[#9A3412] dark:text-[#FDBA74]">
      {banner.cta_label || 'View'}
      <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
    </span>
  </button>
);
