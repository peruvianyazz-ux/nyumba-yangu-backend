import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PromotedListingRow } from './PromotedListingRow.tsx';
import { MallFilterBar } from './MallFilterBar.tsx';

const noop = () => {};
const listing = (over: Record<string, unknown>) =>
  ({ id: 'l1', product: 'Rice 2kg', shop_name: 'Duka', category: 'Food', price: 400, ...over }) as never;

describe('PromotedListingRow', () => {
  it('shows tag, red price, strike-through and OFF pill only for a real discount', () => {
    const deal = renderToStaticMarkup(
      <PromotedListingRow item={listing({ promo_price: 306, price: 340 })} onOpen={noop} onAdd={noop} />
    );
    assert.ok(deal.includes('Promoted'));
    assert.ok(deal.includes('data-discount-pill="true"') && deal.includes('% OFF'));
    assert.ok(deal.includes('line-through') && deal.includes('text-[var(--maze-price)]'));
    const plain = renderToStaticMarkup(<PromotedListingRow item={listing({})} onOpen={noop} onAdd={noop} />);
    assert.ok(!plain.includes('data-discount-pill') && !plain.includes('line-through'));
  });

  it('shows the rating line only with valid rating props', () => {
    const withR = renderToStaticMarkup(
      <PromotedListingRow item={listing({})} onOpen={noop} onAdd={noop} ratingAverage={4.7} ratingCount={198} />
    );
    assert.ok(withR.includes('(198') && withR.includes('reviews'));
    const without = renderToStaticMarkup(<PromotedListingRow item={listing({})} onOpen={noop} onAdd={noop} ratingAverage={4.7} />);
    assert.ok(!without.includes('data-rating'));
  });

  it('has a dark circular open button with an accessible name', () => {
    const html = renderToStaticMarkup(<PromotedListingRow item={listing({})} onOpen={noop} onAdd={noop} />);
    assert.ok(html.includes('aria-label="Open Rice 2kg"') && html.includes('bg-[#141414]'));
  });
});

describe('MallFilterBar chips', () => {
  const props = {
    selectedCategory: 'All', onSelectCategory: noop, onOpenBusinessTypePicker: noop, storesCount: 0,
    storesDropdownOpen: false, onToggleStoresDropdown: noop, itemCount: 0, dealsOnly: false, onToggleDealsOnly: noop,
  };
  it('renders Promos & Offers as a selected black chip when dealsOnly', () => {
    const on = renderToStaticMarkup(<MallFilterBar {...props} dealsOnly />);
    assert.ok(on.includes('data-chip="promos"') && on.includes('aria-pressed="true"') && on.includes('Promos &amp; Offers'));
    const off = renderToStaticMarkup(<MallFilterBar {...props} sortControl={<span>sort</span>} />);
    assert.ok(off.includes('data-chip="sort"'));
  });
});
