import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { VendorListing } from '../../shared/types.ts';
import { toStorefrontListing } from './listingModel.ts';

function makeListing(overrides: Partial<VendorListing> = {}): VendorListing {
  return {
    id: 'lst-1',
    vendor_uid: 'v-1',
    vendor_username: 'shop1',
    shop_name: 'Nairobi Fresh',
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Sarit Centre',
    allow_message: true,
    product: 'Basmati Rice 2kg',
    brand: 'Daawat',
    category: 'Pantry & Kitchen',
    unit: '/ pack',
    price: 45000,
    units_remaining: 12,
    updated: '2026-12-18T10:00:00Z',
    ...overrides,
  };
}

describe('toStorefrontListing', () => {
  it('maps in-stock direct vendor listing to add_to_cart', () => {
    const mapped = toStorefrontListing(makeListing({ verified_b2b_supplier: true }));
    assert.equal(mapped.id, 'lst-1');
    assert.equal(mapped.title, 'Basmati Rice 2kg');
    assert.equal(mapped.brand, 'Daawat');
    assert.equal(mapped.shopName, 'Nairobi Fresh');
    assert.equal(mapped.shopVerified, true);
    assert.equal(mapped.priceMinor, 4_500_000);
    assert.equal(mapped.oldPriceMinor, null);
    assert.equal(mapped.unit, '/ pack');
    assert.equal(mapped.badge, null);
    assert.equal(mapped.offerTag, null);
    assert.equal(mapped.actionKind, 'add_to_cart');
  });

  it('maps affiliate listing to affiliate actionKind', () => {
    const mapped = toStorefrontListing(
      makeListing({
        listing_type: 'affiliate',
        affiliate_url: 'https://example.com/item',
      }),
    );
    assert.equal(mapped.actionKind, 'affiliate');
  });

  it('maps depleted listing to out_of_stock actionKind and badge', () => {
    const mapped = toStorefrontListing(makeListing({ units_remaining: 0 }));
    assert.equal(mapped.actionKind, 'out_of_stock');
    assert.equal(mapped.badge, 'Out of stock');
  });

  it('maps promo price, oldPrice, and offerTag', () => {
    const mapped = toStorefrontListing(
      makeListing({
        price: 50000,
        promo_price: 40000,
        promo_discount_pct: 20,
        units_remaining: 3,
      }),
    );
    assert.equal(mapped.priceMinor, 4_000_000);
    assert.equal(mapped.oldPriceMinor, 5_000_000);
    assert.equal(mapped.offerTag, '-20%');
    assert.equal(mapped.badge, 'Few left');
  });
});


describe('stock ownership and currency contract', () => {
  it('does not deplete partner listings based on local stock', () => {
    const mapped = toStorefrontListing(makeListing({ listing_type: 'partner', units_remaining: 0 }));
    assert.equal(mapped.actionKind, 'add_to_cart');
    assert.notEqual(mapped.badge, 'Out of stock');
  });
  it('does not deplete externally managed listings based on local stock', () => {
    const mapped = toStorefrontListing(makeListing({ platform_controlled_stock: false, units_remaining: 0 }));
    assert.equal(mapped.actionKind, 'add_to_cart');
    assert.notEqual(mapped.badge, 'Out of stock');
  });
  it('converts whole-KSh prices to minor units for PriceTag', () => {
    const mapped = toStorefrontListing(makeListing({ price: 450, promo_price: 399 }));
    assert.equal(mapped.priceMinor, 39_900);
    assert.equal(mapped.oldPriceMinor, 45_000);
  });
});
