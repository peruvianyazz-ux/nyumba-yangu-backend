import { computePromoSavings } from '../../shared/syncCore.ts';

export interface MallFeedItemLike {
  id: string;
  price: number | string;
  promo_price?: number | string | null;
  promo_discount_pct?: number | null;
  promo_label?: string | null;
  is_sponsored?: boolean;
  ad_tier?: string | null;
  sponsored_tier?: string | null;
  is_highest_tier?: boolean;
}

export type MallFeedBlock<
  TItem extends MallFeedItemLike = MallFeedItemLike,
  TBanner = unknown,
> =
  | { type: 'product'; item: TItem; variant: 'normal' | 'offer' | 'promoted-wide' }
  | { type: 'promoted-row'; item: TItem }
  | { type: 'brand-banner'; banner: TBanner };

export interface BuildMallFeedOptions<
  TItem extends MallFeedItemLike = MallFeedItemLike,
  TBanner = unknown,
> {
  items: TItem[];
  brandBanners: TBanner[];
  filter?: 'all' | 'promos' | 'deals' | string;
  seed: string | number;
}

export function effectiveListingUnitPrice(listing: MallFeedItemLike): {
  regular: number;
  effective: number;
  hasDeal: boolean;
  discountPct: number;
  savedAmount: number;
} {
  const s = computePromoSavings(listing.price, listing.promo_price);
  if (s.hasDiscount) {
    const pct =
      listing.promo_discount_pct && listing.promo_discount_pct > 0
        ? listing.promo_discount_pct
        : s.discountPct;
    return {
      regular: s.original,
      effective: s.current,
      hasDeal: true,
      discountPct: pct,
      savedAmount: s.savedAmount,
    };
  }
  return {
    regular: s.original,
    effective: s.original,
    hasDeal: false,
    discountPct: 0,
    savedAmount: 0,
  };
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function stableShuffle<T extends { id: string }>(
  items: T[],
  seed: string | number
): T[] {
  const seedKey = String(seed);
  return [...items].sort((a, b) => {
    const ha = hashString(`${seedKey}:${a.id}`);
    const hb = hashString(`${seedKey}:${b.id}`);
    if (ha !== hb) return ha - hb;
    return a.id.localeCompare(b.id);
  });
}

function isOfferItem(item: MallFeedItemLike): boolean {
  return effectiveListingUnitPrice(item).hasDeal || Boolean(item.promo_label?.trim());
}

function isHighestPaidTier(item: MallFeedItemLike): boolean {
  if (!item.is_sponsored) return false;
  if (item.is_highest_tier) return true;
  const tier = (item.ad_tier ?? item.sponsored_tier ?? '').toLowerCase();
  return tier === 'featured' || tier === 'highest' || tier === 'platinum';
}

function isPromosFilter(filter?: string): boolean {
  if (!filter) return false;
  const f = filter.toLowerCase();
  return f === 'promos' || f === 'deals' || f === 'promos & offers';
}

export function buildMallFeed<
  TItem extends MallFeedItemLike = MallFeedItemLike,
  TBanner = unknown,
>({
  items,
  brandBanners,
  filter = 'all',
  seed,
}: BuildMallFeedOptions<TItem, TBanner>): MallFeedBlock<TItem, TBanner>[] {
  if (!items || items.length === 0) {
    return [];
  }

  const blocks: MallFeedBlock<TItem, TBanner>[] = [];

  if (isPromosFilter(filter)) {
    const eligible = items.filter((item) => item.is_sponsored || isOfferItem(item));
    const paid = stableShuffle(
      eligible.filter((item) => Boolean(item.is_sponsored)),
      seed
    );
    const regularOffers = stableShuffle(
      eligible.filter((item) => !item.is_sponsored && isOfferItem(item)),
      seed
    );

    const mixed: TItem[] = [];
    let paidIdx = 0;
    let offerIdx = 0;
    while (paidIdx < paid.length || offerIdx < regularOffers.length) {
      for (let slot = 0; slot < 3 && paidIdx < paid.length; slot += 1) {
        mixed.push(paid[paidIdx++]);
      }
      if (offerIdx < regularOffers.length) {
        mixed.push(regularOffers[offerIdx++]);
      }
    }

    for (const item of mixed) {
      if (isHighestPaidTier(item)) {
        blocks.push({ type: 'product', item, variant: 'promoted-wide' });
      } else {
        blocks.push({
          type: 'product',
          item,
          variant: isOfferItem(item) ? 'offer' : 'normal',
        });
      }
    }
  } else {
    const paidItems = stableShuffle(
      items.filter((item) => Boolean(item.is_sponsored)),
      seed
    );
    const organicItems = items.filter((item) => !item.is_sponsored);

    let gridCount = 0;
    let paidCursor = 0;

    for (const item of organicItems) {
      blocks.push({
        type: 'product',
        item,
        variant: isOfferItem(item) ? 'offer' : 'normal',
      });
      gridCount += 1;
      if (gridCount % 6 === 0 && paidItems.length > 0) {
        const promoItem = paidItems[paidCursor % paidItems.length];
        paidCursor += 1;
        blocks.push({ type: 'promoted-row', item: promoItem });
      }
    }
  }

  if (brandBanners && brandBanners.length > 0 && blocks.length > 0) {
    brandBanners.forEach((banner, bannerIdx) => {
      const validIndices: number[] = [];
      for (let pos = 0; pos <= blocks.length; pos += 1) {
        const prev = pos > 0 ? blocks[pos - 1] : null;
        const next = pos < blocks.length ? blocks[pos] : null;
        const prevForbidden =
          prev !== null && (prev.type === 'promoted-row' || prev.type === 'brand-banner');
        const nextForbidden =
          next !== null && (next.type === 'promoted-row' || next.type === 'brand-banner');
        if (!prevForbidden && !nextForbidden) {
          validIndices.push(pos);
        }
      }
      if (validIndices.length > 0) {
        const pick = hashString(`${String(seed)}:banner:${bannerIdx}`) % validIndices.length;
        const insertAt = validIndices[pick];
        blocks.splice(insertAt, 0, { type: 'brand-banner', banner });
      }
    });
  }

  return blocks;
}
