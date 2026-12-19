import React from 'react';
import { ArrowRight } from 'lucide-react';
import offersBanner from '../../assets/images/mall_offers_banner_1796470955218.jpg';
import { MALL_LABELS } from '../../lib/mallFilters.ts';

export interface MallDealTilesProps {
  onExploreDeals: () => void;
}

export const MallDealTiles: React.FC<MallDealTilesProps> = ({ onExploreDeals }) => {
  return (
    <button
      type="button"
      onClick={onExploreDeals}
      title={MALL_LABELS.exploreDeals}
      aria-label="Explore deals and promotions"
      className="group relative block h-[104px] w-full overflow-hidden rounded-[16px] border border-[#E5E5E7] bg-[#F0F0F2] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:border-[#2C2C2E] dark:bg-[#141414] dark:focus-visible:ring-white sm:h-28"
    >
      <img src={offersBanner} alt="" aria-hidden="true" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      <span className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/35 to-transparent" aria-hidden="true" />
      <span className="absolute inset-y-0 left-0 flex items-center gap-3 px-4 sm:px-6">
        <span className="text-sm font-bold text-white sm:text-base">{MALL_LABELS.exploreDeals}</span>
        <ArrowRight className="h-5 w-5 text-white transition-transform group-hover:translate-x-1 motion-reduce:transition-none" aria-hidden="true" />
      </span>
    </button>
  );
};
