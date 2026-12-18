import type { VendorListing } from '../../shared/types.ts';

export type StorefrontActionKind = 'add_to_cart' | 'affiliate' | 'out_of_stock';

export interface StorefrontListing {
  id: string;
  title: string;
  brand: string | null;
  shopName: string;
  shopVerified: boolean;
  imageUrl: string | null;
  /** Prices in minor units, ready for PriceTag.amountMinor. */
  priceMinor: number;
  oldPriceMinor: number | null;
  unit: string | null;
  badge: string | null;
  offerTag: string | null;
  actionKind: StorefrontActionKind;
}

/**
 * Pure mapper from VendorListing (MarketplaceMallView) to StorefrontListing.
 * Does not mutate the input or alter API/listing types.
 */
export function toStorefrontListing(listing: VendorListing): StorefrontListing {
  const hasPromo =
    typeof listing.promo_price === 'number' &&
    Number.isFinite(listing.promo_price) &&
    listing.promo_price > 0 &&
    listing.promo_price < listing.price;

  // VendorListing prices are whole KSh; PriceTag consumes minor units.
  const priceMinor = Math.round((hasPromo ? (listing.promo_price as number) : listing.price) * 100);
  const oldPriceMinor = hasPromo ? Math.round(listing.price * 100) : null;

  let actionKind: StorefrontActionKind = 'add_to_cart';
  if (listing.listing_type === 'affiliate' || Boolean(listing.affiliate_url)) {
    actionKind = 'affiliate';
  } else if (listing.listing_type !== 'partner' && listing.platform_controlled_stock !== false && listing.units_remaining <= 0) {
    actionKind = 'out_of_stock';
  }

  let badge: string | null = null;
  const stockIsPlatformControlled = listing.listing_type !== 'partner' && listing.platform_controlled_stock !== false;
  if (stockIsPlatformControlled && listing.units_remaining <= 0) {
    badge = 'Out of stock';
  } else if (stockIsPlatformControlled && listing.units_remaining <= 5) {
    badge = 'Few left';
  } else if (listing.is_sponsored) {
    badge = 'Sponsored';
  }

  let offerTag: string | null = null;
  if (listing.promo_label && listing.promo_label.trim().length > 0) {
    offerTag = listing.promo_label.trim();
  } else if (
    typeof listing.promo_discount_pct === 'number' &&
    Number.isFinite(listing.promo_discount_pct) &&
    listing.promo_discount_pct > 0
  ) {
    offerTag = `-${Math.round(listing.promo_discount_pct)}%`;
  }

  return {
    id: listing.id,
    title: listing.product,
    brand: listing.brand?.trim() ? listing.brand.trim() : null,
    shopName: listing.shop_name,
    shopVerified: Boolean(listing.verified_b2b_supplier),
    imageUrl: listing.image_url?.trim() ? listing.image_url.trim() : null,
    priceMinor,
    oldPriceMinor,
    unit: listing.unit?.trim() ? listing.unit.trim() : null,
    badge,
    offerTag,
    actionKind,
  };
}
