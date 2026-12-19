import type { SponsoredSlotItem } from '../../shared/adMarketplace/types.ts';
import type { SponsoredAd, VendorListing } from '../../shared/types.ts';
import { isAdLive } from '../../shared/summaryCore.ts';
import { computePromoSavings } from '../../shared/syncCore.ts';

export type MallFeedItem = VendorListing | SponsoredAd;
export type MallFeedBlock =
  | { type: 'product'; item: MallFeedItem; variant: 'normal' | 'offer' | 'promoted-wide' }
  | { type: 'promoted-row'; item: MallFeedItem }
  | { type: 'brand-banner'; banner: SponsoredSlotItem };

export type MallFeedFilter = 'all' | 'promos-offers';

export function isSponsoredAd(item: MallFeedItem): item is SponsoredAd {
  return 'sponsor' in item && 'link_url' in item;
}

export function effectiveListingUnitPrice(listing: VendorListing): {
  regular: number;
  effective: number;
  hasDeal: boolean;
  discountPct: number;
  savedAmount: number;
} {
  const savings = computePromoSavings(listing.price, listing.promo_price);
  if (savings.hasDiscount) {
    return {
      regular: savings.original,
      effective: savings.current,
      hasDeal: true,
      discountPct:
        listing.promo_discount_pct && listing.promo_discount_pct > 0
          ? listing.promo_discount_pct
          : savings.discountPct,
      savedAmount: savings.savedAmount,
    };
  }
  return {
    regular: savings.original || Number(listing.price || 0),
    effective: savings.current || Number(listing.price || 0),
    hasDeal: false,
    discountPct: 0,
    savedAmount: 0,
  };
}

export function hasLiveSponsoredAds(ads: readonly SponsoredAd[]): boolean {
  return ads.some((ad) => isAdLive(ad));
}

function itemKey(item: MallFeedItem): string {
  return `${isSponsoredAd(item) ? 'ad' : 'listing'}:${item.id}`;
}

export function stableShuffle<T>(
  items: readonly T[],
  seed: string,
  keyOf: (item: T) => string
): T[] {
  const score = (key: string): number => {
    let hash = 2166136261;
    for (const char of `${seed}:${key}`) {
      hash ^= char.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  };
  return [...items].sort((a, b) => {
    const difference = score(keyOf(a)) - score(keyOf(b));
    return difference || keyOf(a).localeCompare(keyOf(b));
  });
}

function isPaid(item: MallFeedItem): boolean {
  return isSponsoredAd(item) ? isAdLive(item) : item.is_sponsored === true;
}

function isOffer(item: MallFeedItem): boolean {
  return !isSponsoredAd(item) && (
    effectiveListingUnitPrice(item).hasDeal || Boolean(item.promo_label?.trim())
  );
}

function productBlock(item: MallFeedItem): MallFeedBlock {
  return {
    type: 'product',
    item,
    variant: isSponsoredAd(item) && item.ad_tier === 'featured'
      ? 'promoted-wide'
      : isOffer(item) && !isPaid(item)
        ? 'offer'
        : 'normal',
  };
}

function addBrandBanners(
  blocks: MallFeedBlock[],
  banners: readonly SponsoredSlotItem[],
  seed: string
): MallFeedBlock[] {
  if (blocks.length === 0 || banners.length === 0) return blocks;

  const eligibleGaps = Array.from({ length: blocks.length + 1 }, (_, gap) => gap)
    .filter((gap) =>
      blocks[gap - 1]?.type !== 'promoted-row' &&
      blocks[gap]?.type !== 'promoted-row'
    );
  const shuffledGaps = stableShuffle(eligibleGaps, seed, String);
  const shuffledBanners = stableShuffle(banners, seed, (banner) => banner.campaign_id);
  const placements = new Map<number, SponsoredSlotItem>();
  const occupiedGaps: number[] = [];

  for (const banner of shuffledBanners) {
    const gap = shuffledGaps.find((candidate) =>
      !placements.has(candidate) &&
      occupiedGaps.every((occupied) => Math.abs(occupied - candidate) > 1)
    );
    if (gap === undefined) break;
    placements.set(gap, banner);
    occupiedGaps.push(gap);
  }

  const result: MallFeedBlock[] = [];
  for (let gap = 0; gap <= blocks.length; gap += 1) {
    const banner = placements.get(gap);
    if (banner) result.push({ type: 'brand-banner', banner });
    if (gap < blocks.length) result.push(blocks[gap]);
  }
  return result;
}

export function buildMallFeed({
  items,
  brandBanners,
  filter,
  seed,
  columns = 2,
}: {
  items: readonly MallFeedItem[];
  brandBanners: readonly SponsoredSlotItem[];
  filter: MallFeedFilter;
  seed: string;
  columns?: number;
}): MallFeedBlock[] {
  const available = items.filter((item) => !isSponsoredAd(item) || isAdLive(item));

  if (filter === 'promos-offers') {
    const paid = stableShuffle(available.filter(isPaid), seed, itemKey);
    const offers = stableShuffle(
      available.filter((item) => !isPaid(item) && isOffer(item)),
      seed,
      itemKey
    );
    const mixed: MallFeedItem[] = [];
    let paidIndex = 0;
    let offerIndex = 0;

    while (paidIndex < paid.length || offerIndex < offers.length) {
      for (let count = 0; count < 3 && paidIndex < paid.length; count += 1) {
        mixed.push(paid[paidIndex++]);
      }
      if (offerIndex < offers.length) mixed.push(offers[offerIndex++]);
    }
    return addBrandBanners(mixed.map(productBlock), brandBanners, seed);
  }

  const organic = available.filter((item) => !isPaid(item));
  const paid = stableShuffle(available.filter(isPaid), seed, itemKey);
  const cadence = Math.max(1, Math.round(columns)) * 3;
  const blocks: MallFeedBlock[] = [];
  let paidIndex = 0;

  organic.forEach((item, index) => {
    blocks.push(productBlock(item));
    if ((index + 1) % cadence === 0 && paidIndex < paid.length) {
      blocks.push({ type: 'promoted-row', item: paid[paidIndex++] });
    }
  });

  const leftovers = paid.slice(paidIndex);
  if (organic.length === 0) {
    // Nothing to separate rows with: show every paid item.
    for (const item of leftovers) blocks.push({ type: 'promoted-row', item });
  } else {
    // Spread overflow promotions through the longest product runs; never two promoted rows in a row.
    // Overflow that cannot be separated stays available in the Promos & Offers filter.
    for (const item of leftovers) {
      let bestStart = -1;
      let bestLength = 1;
      let runStart = 0;
      for (let i = 0; i <= blocks.length; i += 1) {
        if (i === blocks.length || blocks[i].type === 'promoted-row') {
          const length = i - runStart;
          if (length > bestLength) {
            bestLength = length;
            bestStart = runStart;
          }
          runStart = i + 1;
        }
      }
      if (bestStart < 0) break;
      blocks.splice(bestStart + Math.floor(bestLength / 2), 0, { type: 'promoted-row', item });
    }
  }
  return addBrandBanners(blocks, brandBanners, seed);
}
