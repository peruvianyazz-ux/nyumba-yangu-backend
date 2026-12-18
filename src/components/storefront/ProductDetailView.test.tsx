import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MarketplaceStoreDirectoryEntry, VendorListing } from '../../shared/types.ts';
import { ProductDetailView } from './ProductDetailView.tsx';

function makeListing(overrides: Partial<VendorListing> = {}): VendorListing {
  return {
    id: 'lst-1',
    vendor_uid: 'shop-1',
    vendor_username: 'nairobi-essentials',
    shop_name: 'Nairobi Essentials',
    business_type: 'Shopping',
    product: 'Cordless Drill 18V',
    brand: 'Makita',
    category: 'Tools',
    unit: 'piece',
    price: 18500,
    promo_price: 14500,
    promo_discount_pct: 22,
    promo_label: 'Weekend Deal',
    units_remaining: 8,
    town: 'Westlands',
    county: 'Nairobi',
    exact_location: 'Sarit Centre',
    verified_b2b_supplier: true,
    allow_message: true,
    updated: '2026-12-18T00:00:00Z',
    image_url: '/img/drill.png',
    ...overrides,
  };
}

const baseStore: MarketplaceStoreDirectoryEntry = {
  business_id: 'shop-1',
  shop_name: 'Nairobi Essentials',
  store_slug: 'nairobi-essentials',
  business_type: 'Shopping',
  town: 'Westlands',
  county: 'Nairobi',
  exact_location: 'Sarit Centre',
  affiliate_opt_in: false,
  affiliate_commission_rate: 0,
  has_daraja_stk: true,
  listing_count: 10,
  flash_deal_count: 0,
  local_delivery_enabled: true,
  local_delivery_fee_kes: 250,
};

describe('ProductDetailView', () => {
  it('renders bag actionKind with promo pill, verified badge, and screen reader labels', () => {
    const html = renderToStaticMarkup(
      <ProductDetailView
        listing={makeListing()}
        storeMeta={baseStore}
        actionKind="bag"
        onBack={() => {}}
        onToggleWishlist={() => {}}
        onShare={() => {}}
        onVisitStore={() => {}}
        onMessageStore={() => {}}
        onPrimaryAction={() => {}}
      />
    );
    assert.match(html, /Save KSh 4,000/);
    assert.match(html, /Add to cart · KSh 14,500/);
    assert.match(html, /aria-label="Back to catalog"/);
    assert.match(html, /aria-label="Share product"/);
    assert.match(html, /aria-label="Add to wishlist"/);
    assert.match(html, /aria-label="Decrease quantity"/);
    assert.match(html, /aria-label="Increase quantity"/);
    assert.match(html, /aria-label="Verified store"/);
    assert.match(html, /In stock · 8 available/);
  });

  it('adapts to actionKind="book" (services) with duration and Book button', () => {
    const html = renderToStaticMarkup(
      <ProductDetailView
        listing={makeListing({ product: 'Haircut & Beard Trim', unit: '45 mins', business_type: 'Services' })}
        actionKind="book"
        onBack={() => {}}
        onPrimaryAction={() => {}}
      />
    );
    assert.match(html, /Duration:/);
    assert.match(html, /45 mins/);
    assert.match(html, />Book</);
  });

  it('adapts to actionKind="enquire" (rentals) with / month price and Enquire button', () => {
    const html = renderToStaticMarkup(
      <ProductDetailView
        listing={makeListing({ product: '2BR Apartment Kilimani', business_type: 'Real Estate', price: 65000, promo_price: undefined })}
        actionKind="enquire"
        onBack={() => {}}
        onPrimaryAction={() => {}}
      />
    );
    assert.match(html, /\/ month/);
    assert.match(html, />Enquire</);
  });

  it('adapts to actionKind="request" (restricted) with licence line and Request button (never Add to cart)', () => {
    const html = renderToStaticMarkup(
      <ProductDetailView
        listing={makeListing({ product: 'Amoxicillin 500mg', business_type: 'Pharmacy & Chemists' })}
        actionKind="request"
        onBack={() => {}}
        onPrimaryAction={() => {}}
      />
    );
    assert.match(html, /Restricted item/);
    assert.match(html, /licence verification required/);
    assert.match(html, />Request</);
    assert.doesNotMatch(html, /Add to cart/);
  });

  it('shows weighed quantity unit (kg) for weighed items', () => {
    const html = renderToStaticMarkup(
      <ProductDetailView
        listing={makeListing({ product: 'Basmati Rice', unit: 'kg', price: 320, promo_price: undefined })}
        actionKind="bag"
        onBack={() => {}}
        onPrimaryAction={() => {}}
      />
    );
    assert.match(html, /1 kg/);
    assert.match(html, /\/ kg/);
  });

  it('renders responsive layout classes for 320px mobile and 1280px desktop and keyboard-operable accordions', () => {
    const html = renderToStaticMarkup(
      <ProductDetailView
        listing={makeListing({ specs: 'Red, Blue' })}
        storeMeta={baseStore}
        selectedLocationLabel="Kilimani, Nairobi"
        onBack={() => {}}
        onPrimaryAction={() => {}}
      />
    );
    // 1280px desktop container & 55/45 split
    assert.match(html, /max-w-\[1200px\]/);
    assert.match(html, /md:col-span-7/);
    assert.match(html, /md:col-span-5/);
    // 320px mobile sticky bottom bar 35% / 65%
    assert.match(html, /w-\[35%\]/);
    assert.match(html, /w-\[65%\]/);
    // Keyboard-operable accordions
    assert.match(html, /aria-expanded="true" aria-controls="pdp-desc-panel"/);
    assert.match(html, /aria-expanded="false" aria-controls="pdp-specs-panel"/);
    assert.match(html, /aria-expanded="false" aria-controls="pdp-delivery-panel"/);
  });
});
