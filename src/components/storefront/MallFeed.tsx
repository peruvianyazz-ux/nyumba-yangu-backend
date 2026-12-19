import React from 'react';
import type { SponsoredAd, VendorListing } from '../../shared/types.ts';
import type { SponsoredSlotItem } from '../../shared/adMarketplace/types.ts';
import { SponsoredAdBanner } from '../SponsoredAdBanner.tsx';
import { SponsoredSlotStrip } from '../adMarketplace/SponsoredSlotStrip.tsx';
import { MallBrandBanner } from './MallBrandBanner.tsx';
import { PromotedListingRow } from './PromotedListingRow.tsx';
import {
  buildMallFeed,
  isSponsoredAd,
  type MallFeedFilter,
} from './mallFeed.ts';

export interface MallFeedProps {
  listings: VendorListing[];
  ads: SponsoredAd[];
  filter: MallFeedFilter;
  seed: string;
  columns: number;
  county?: string;
  town?: string;
  query?: string;
  renderProductCard: (item: VendorListing, label?: string) => React.ReactNode;
  onOpenListing: (item: VendorListing) => void;
  onAddListing: (item: VendorListing) => void;
  onMessageAd: (
    targetUid: string,
    targetUsername: string,
    topic?: string,
    meta?: { shop_name?: string; icon?: string; role?: 'consumer' | 'vendor' | 'admin' }
  ) => void;
  onOpenStore: (slug: string) => void;
}

export const MallFeed: React.FC<MallFeedProps> = ({
  listings,
  ads,
  filter,
  seed,
  columns,
  county,
  town,
  query,
  renderProductCard,
  onOpenListing,
  onAddListing,
  onMessageAd,
  onOpenStore,
}) => (
  <SponsoredSlotStrip
    slot="featured_event_slot"
    additionalSlots={['featured_store_row']}
    surface="maze_mall_brand_events"
    county={county}
    town={town}
    query={query}
    enabled={filter === 'all'}
    limit={4}
    onSelectStoreSlug={onOpenStore}
    renderFeed={(brandBanners: SponsoredSlotItem[], onSelectBanner) => {
      const blocks = buildMallFeed({
        items: [...listings, ...ads],
        brandBanners,
        filter,
        seed,
        columns,
      });

      if (blocks.length === 0) {
        return (
          <div className="rounded-[20px] bg-[#F0F0F2] p-12 text-center dark:bg-[#0A0A0A]">
            <p className="text-sm font-semibold text-[#141414] dark:text-white">No matching products found</p>
            <p className="mt-1 text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">Try clearing your search or selecting a different area or browsing Maze Mall.</p>
          </div>
        );
      }

      return (
        <div className="grid w-full min-w-0 grid-cols-2 gap-2.5 sm:gap-3.5 min-[769px]:grid-cols-[repeat(auto-fill,minmax(min(100%,208px),1fr))] min-[1600px]:mx-auto min-[1600px]:max-w-[1360px]">
          {blocks.map((block, index) => {
            if (block.type === 'brand-banner') {
              return (
                <div key={`brand-${block.banner.campaign_id}`} className="col-span-full min-w-0">
                  <MallBrandBanner banner={block.banner} onClick={() => onSelectBanner(block.banner)} />
                </div>
              );
            }

            if (block.type === 'promoted-row') {
              if (isSponsoredAd(block.item)) {
                return (
                  <div key={`promoted-ad-${block.item.id}`} className="col-span-full min-w-0">
                    <SponsoredAdBanner
                      ads={[block.item]}
                      variant="feed_row"
                      promotionLabel="Promoted"
                      themeIndex={index}
                      onMessageUser={onMessageAd}
                    />
                  </div>
                );
              }
              const listing = block.item;
              return (
                <div key={`promoted-listing-${listing.id}`} className="col-span-full min-w-0">
                  <PromotedListingRow
                    item={listing}
                    onOpen={() => onOpenListing(listing)}
                    onAdd={() => onAddListing(listing)}
                  />
                </div>
              );
            }

            if (isSponsoredAd(block.item)) {
              const featured = block.variant === 'promoted-wide';
              return (
                <div key={`ad-${block.item.id}`} className={featured ? 'col-span-full min-w-0' : 'min-w-0'}>
                  <SponsoredAdBanner
                    ads={[block.item]}
                    variant={featured ? 'row_break' : 'feed_card'}
                    promotionLabel="Promoted"
                    heading={featured ? 'Featured promotion' : undefined}
                    themeIndex={index}
                    onMessageUser={onMessageAd}
                  />
                </div>
              );
            }

            const label = block.item.is_sponsored
              ? 'Promoted'
              : block.variant === 'offer'
                ? block.item.promo_label?.trim() || 'Offer'
                : undefined;
            return (
              <div key={`listing-${block.item.id}`} className="min-w-0">
                {renderProductCard(block.item, label)}
              </div>
            );
          })}
        </div>
      );
    }}
  />
);
