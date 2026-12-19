import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { VendorListing } from '../../shared/types.ts';
import type { SponsoredSlotItem } from '../../shared/adMarketplace/types.ts';
import { ProductCard, type ProductActionKind } from './ProductCard.tsx';
import { PromotedListingRow } from './PromotedListingRow.tsx';
import { MallBrandBanner } from './MallBrandBanner.tsx';
import { CategoryStrip } from './CategoryStrip.tsx';

const noop = () => {};

function sampleListing(): VendorListing {
  return {
    id: 'listing-1',
    vendor_uid: 'vendor-1',
    vendor_username: 'vendor-one',
    shop_name: 'Kilimani Timber',
    county: 'Nairobi',
    town: 'Nairobi',
    exact_location: '',
    allow_message: true,
    product: 'Nordic Oak Dining Table',
    category: 'Furniture',
    unit: 'piece',
    price: 120,
    promo_price: 90,
    promo_label: 'Weekend offer',
    units_remaining: 8,
    is_sponsored: true,
    updated: '2026-12-19T00:00:00.000Z',
  };
}

function sampleBanner(): SponsoredSlotItem {
  return {
    campaign_id: 'campaign-1',
    business_id: 'business-1',
    branch_id: 'branch-1',
    campaign_type: 'featured_store',
    placement_slot: 'featured_store_row',
    pricing_model: 'CPM',
    is_sponsored: true,
    sponsored_label: 'Featured Store',
    slot_rank: 1,
    creative_title: 'Kilimani Timber',
    shop_name: 'Kilimani Timber',
    cta_label: 'Visit store',
    discount_pct: 0,
  };
}

function luminance(hex: string): number {
  const channels = hex.replace('#', '').match(/.{2}/g)?.map((part) => parseInt(part, 16) / 255);
  assert.ok(channels?.length === 3, `Expected a six-digit hex colour, received ${hex}`);
  const linear = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  );
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrastRatio(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function token(block: string, name: string): string {
  const match = block.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'));
  assert.ok(match, `Missing --${name} theme token`);
  return match[1];
}

describe('ProductCard', () => {
  const expectedLabels: Record<ProductActionKind, string> = {
    bag: 'Add to bag',
    book: 'Book',
    enquire: 'Enquire',
    ticket: 'Get ticket',
    subscribe: 'Subscribe',
    request: 'Request',
  };

  for (const [kind, label] of Object.entries(expectedLabels) as [ProductActionKind, string][]) {
    it(`renders aria-label "${label}" for actionKind="${kind}"`, () => {
      const html = renderToStaticMarkup(
        <ProductCard
          title="Nordic Oak Dining Table"
          brand="Furniture"
          shopName="Kilimani Timber"
          amountMinor={12850000}
          actionKind={kind}
          onOpen={noop}
          onAction={noop}
        />
      );
      assert.ok(html.includes(`aria-label="${label}"`), `Expected aria-label="${label}" in ${html}`);
    });
  }

  it('uses a compact 4:3 image, single-line title and store, and a dark round cart action', () => {
    const html = renderToStaticMarkup(
      <ProductCard
        title="Extraordinarily Long Handcrafted Solid Oak Dining Table With Extension Leaves"
        brand="Furniture"
        shopName="Kilimani Timber & Joinery Workshop"
        amountMinor={12850000}
        oldAmountMinor={15117600}
        offerTag="Offer"
        inStock
        onToggleWishlist={noop}
        onOpen={noop}
        onAction={noop}
      />
    );
    assert.ok(html.includes('aspect-[4/3]'));
    assert.ok(html.includes('absolute right-2 top-2'));
    assert.ok(html.includes('absolute left-2 top-2'));
    assert.ok(html.includes('data-product-meta-row="store-stock-rating"'));
    assert.ok(html.includes('max-h-[112px]'));
    assert.ok(html.includes('truncate whitespace-nowrap'));
    assert.ok(html.includes('data-stock-level="in"'));
    assert.ok(!html.includes('>In Stock<'));
    assert.ok(html.includes('bg-[var(--maze-price)]'));
    assert.ok(html.includes('aria-label="Save Extraordinarily Long Handcrafted Solid Oak Dining Table With Extension Leaves to wishlist"'));
    assert.ok(html.includes('bg-[var(--accent)] text-[var(--surface-1)]'));
    assert.ok(html.includes('rounded-full'));
  });

  it('formats KSh 128,500, calculates the discount, and keeps focus-visible rings', () => {
    const html = renderToStaticMarkup(
      <ProductCard
        title="Nordic Oak Dining Table"
        brand="Furniture"
        shopName="Kilimani Timber"
        amountMinor={12850000}
        oldAmountMinor={15117600}
        offerTag="Showroom Offer"
        onOpen={noop}
        onAction={noop}
      />
    );
    assert.ok(html.includes('KSh 128,500'));
    assert.ok(html.includes('-15%'));
    assert.ok(html.includes('min-w-0'));
    assert.ok(html.includes('truncate'));
    assert.ok(html.includes('focus-visible:ring-2'));
    assert.ok(!html.includes('SKU'));
  });

  it('preserves wishlist and store-message controls without nesting interactive elements', () => {
    const html = renderToStaticMarkup(
      <ProductCard title="Test item" shopName="Test shop" amountMinor={10000}
        isSaved onToggleWishlist={noop} onMessageStore={noop} onOpen={noop} onAction={noop} />
    );
    assert.ok(html.includes('aria-pressed="true"'));
    assert.ok(html.includes('Remove Test item from wishlist'));
    assert.ok(html.includes('Message Test shop'));
    assert.ok(!html.includes('role="button" aria-label="Test item"'));
  });
});

describe('PromotedListingRow', () => {
  it('renders the reference-style promoted banner with current, old and discounted prices', () => {
    const html = renderToStaticMarkup(
      <PromotedListingRow item={sampleListing()} onOpen={noop} onAdd={noop} />
    );
    assert.ok(html.includes('data-promoted-banner="true"'));
    assert.ok(html.includes('min-h-[104px]'));
    assert.ok(html.includes('Promoted'));
    assert.ok(html.includes('KSh 90'));
    assert.ok(html.includes('KSh 120'));
    assert.ok(html.includes('line-through'));
    assert.ok(html.includes('data-promoted-meta-row="store-rating"'));
    assert.ok(html.includes('25% OFF'));
    assert.ok(html.includes('Open Nordic Oak Dining Table'));
    assert.ok(html.includes('Add Nordic Oak Dining Table to bag'));
  });
});

describe('MallBrandBanner', () => {
  it('uses a thin theme-token banner and only the admin-provided campaign label', () => {
    const html = renderToStaticMarkup(
      <MallBrandBanner banner={sampleBanner()} onClick={noop} />
    );
    assert.ok(html.includes('h-[64px]'));
    assert.ok(html.includes('sm:h-[68px]'));
    assert.ok(html.includes('bg-[var(--surface-2)]'));
    assert.ok(html.includes('text-[var(--text-1)]'));
    assert.ok(html.includes('Featured Store'));
    assert.ok(!html.includes('Our Top Brand'));
  });
});

describe('Mall storefront layout and contrast', () => {
  it('uses two mobile columns and auto-fill columns from 769px, capped and centred only above 1600px', () => {
    const mallFeed = fs.readFileSync(new URL('./MallFeed.tsx', import.meta.url), 'utf8');
    assert.ok(mallFeed.includes('grid-cols-2'));
    assert.ok(mallFeed.includes('min-[769px]:grid-cols-[repeat(auto-fill,minmax(min(100%,208px),1fr))]'));
    assert.ok(mallFeed.includes('min-[1600px]:mx-auto'));
    assert.ok(mallFeed.includes('min-[1600px]:max-w-[1360px]'));
    const mallView = fs.readFileSync(new URL('../MarketplaceMallView.tsx', import.meta.url), 'utf8');
    assert.ok(mallView.includes('new ResizeObserver(updateColumns)'));
    assert.ok(mallView.includes('window.innerWidth <= 768'));
    assert.ok(mallView.includes('Math.floor((width + 14) / 222)'));
  });

  it('keeps light and dark text, offer and stock token pairs above 4.5:1 contrast', () => {
    const css = fs.readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
    const darkStart = css.indexOf('html[data-maze-theme="dark"]');
    assert.ok(darkStart > 0, 'Expected the Maze dark token block');
    const light = css.slice(css.indexOf(':root {'), darkStart);
    const dark = css.slice(darkStart);

    for (const theme of [light, dark]) {
      const surface1 = token(theme, 'surface-1');
      const surface2 = token(theme, 'surface-2');
      assert.ok(contrastRatio(token(theme, 'text-1'), surface1) >= 4.5);
      assert.ok(contrastRatio(token(theme, 'text-2'), surface1) >= 4.5);
      assert.ok(contrastRatio(token(theme, 'text-2'), surface2) >= 4.5);
      assert.ok(contrastRatio(token(theme, 'red'), token(theme, 'red-surface')) >= 4.5);
      assert.ok(contrastRatio(token(theme, 'green'), token(theme, 'green-surface')) >= 4.5);
      assert.ok(contrastRatio(token(theme, 'accent'), surface1) >= 4.5);
    }
  });
});

describe('CategoryStrip', () => {
  it('renders 48px 12px-radius tiles with tablet/desktop labels and focus-visible ring', () => {
    const html = renderToStaticMarkup(
      <CategoryStrip
        items={[
          { id: 'all', label: 'All', icon: <span>*</span> },
          { id: 'furniture', label: 'Furniture', icon: <span>F</span> },
        ]}
        activeId="all"
        onSelect={noop}
      />
    );
    assert.ok(html.includes('w-12 h-12 rounded-[12px]'));
    assert.ok(html.includes('hidden sm:block'));
    assert.ok(html.includes('focus-visible:ring-2'));
    assert.ok(html.includes('aria-selected="true"'));
  });

  it('renders a text-free stock dot for in, low and out levels', () => {
    for (const level of ['in', 'low', 'out'] as const) {
      const html = renderToStaticMarkup(
        <ProductCard title="Milk" shopName="Duka" amountMinor={10000} stockLevel={level} onOpen={noop} onAction={noop} />
      );
      assert.ok(html.includes(`data-stock-level="${level}"`));
      assert.ok(!html.includes('>In stock<') && !html.includes('>Few Left<') && !html.includes('>Out of stock<'));
    }
    const none = renderToStaticMarkup(<ProductCard title="Milk" shopName="Duka" amountMinor={10000} onOpen={noop} onAction={noop} />);
    assert.ok(!none.includes('data-stock-level'));
  });

  it('renders ratings only for valid average and count', () => {
    const base = { title: 'Milk', shopName: 'Duka', amountMinor: 10000, onOpen: noop, onAction: noop };
    const ok = renderToStaticMarkup(<ProductCard {...base} ratingAverage={4.66} ratingCount={198} />);
    assert.ok(ok.includes('data-rating="true"') && ok.includes('4.7') && ok.includes('(198)'));
    for (const [a, c] of [[null, 5], [4.5, 0], [0, 10], [Number.NaN, 3], [4.5, 2.5]] as const) {
      const html = renderToStaticMarkup(<ProductCard {...base} ratingAverage={a} ratingCount={c} />);
      assert.ok(!html.includes('data-rating'), `no rating for ${a}/${c}`);
    }
    assert.ok(ok.includes('whitespace-nowrap'));
  });

  it('shows a yellow Promoted tag for promoted listings and a red Offer tag otherwise', () => {
    const base = { title: 'Milk', shopName: 'Duka', amountMinor: 10000, onOpen: noop, onAction: noop };
    const promoted = renderToStaticMarkup(<ProductCard {...base} offerTag="Promoted" />);
    assert.ok(promoted.includes('bg-[#FACC15]') && promoted.includes('Promoted'));
    const offer = renderToStaticMarkup(<ProductCard {...base} offerTag="Offer" />);
    assert.ok(offer.includes('bg-[var(--maze-price)]') && !offer.includes('bg-[#FACC15]'));
  });
});
