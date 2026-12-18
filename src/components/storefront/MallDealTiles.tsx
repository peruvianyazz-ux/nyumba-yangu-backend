import React from 'react';
import offersBanner from '../../assets/images/mall_offers_banner_1796470955218.jpg';
import flashBanner from '../../assets/images/mall_flash_banner_1796470956353.jpg';
import bundlesBanner from '../../assets/images/mall_bundles_banner_1796470956232.jpg';
import { MALL_LABELS } from '../../lib/mallFilters.ts';

export interface MallDealTilesProps {
  onExploreDeals: () => void;
}

const DEAL_TILES = [
  { id: 'offers', image: offersBanner, alt: 'Offers' },
  { id: 'flash', image: flashBanner, alt: 'Flash deals' },
  { id: 'bundles', image: bundlesBanner, alt: 'Bundles' },
] as const;

export const MallDealTiles: React.FC<MallDealTilesProps> = ({ onExploreDeals }) => {
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      {DEAL_TILES.map((tile) => (
        <button
          key={tile.id}
          type="button"
          onClick={onExploreDeals}
          title={MALL_LABELS.exploreDeals}
          className="group relative h-16 sm:h-20 rounded-[14px] overflow-hidden bg-[#F0F0F2] dark:bg-[#141414] border border-[#E5E5E7] dark:border-[#2C2C2E] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white"
        >
          <img
            src={tile.image}
            alt={tile.alt}
            loading="lazy"
            className="w-full h-full object-cover"
          />
          <span className="absolute inset-x-0 bottom-0 px-2.5 py-1 bg-black/65 text-white text-[11px] sm:text-xs font-semibold truncate whitespace-nowrap block">
            {MALL_LABELS.exploreDeals}
          </span>
        </button>
      ))}
    </div>
  );
};
