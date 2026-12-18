import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProductCard, type ProductActionKind } from './ProductCard.tsx';
import { CategoryStrip } from './CategoryStrip.tsx';

const noop = () => {};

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

  it('formats KSh 128,500, truncates long titles with min-w-0, and includes focus-visible ring', () => {
    const longTitle =
      'Extraordinarily Long Handcrafted Solid Oak Dining Table With Extension Leaves For Twelve Guests';
    const html = renderToStaticMarkup(
      <ProductCard
        title={longTitle}
        brand="Furniture"
        shopName="Kilimani Timber & Joinery Workshop"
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
});
