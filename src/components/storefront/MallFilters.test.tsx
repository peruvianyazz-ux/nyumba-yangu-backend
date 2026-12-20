import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BUSINESS_VERTICALS } from '../../shared/businessVerticals.ts';
import {
  filterBusinessVerticals,
  getBusinessVerticalOptions,
  getPopularBusinessVerticalOptions,
  MALL_LABELS,
} from '../../lib/mallFilters.ts';
import { MallFilterBar } from './MallFilterBar.tsx';

describe('mallFilters and MarketplaceMallView contract', () => {
  it('exposes exact required label strings', () => {
    assert.equal(MALL_LABELS.all, 'All');
    assert.equal(MALL_LABELS.verifiedStores, 'Verified stores');
    assert.equal(MALL_LABELS.promosAndOffers, 'Promos & Offers');
    assert.equal(MALL_LABELS.mallTitle, 'Maze Mall');
    assert.equal(MALL_LABELS.exploreDeals, 'Explore deals');
  });

  it('picker lists exact BUSINESS_VERTICALS ids and filters by query', () => {
    const options = getBusinessVerticalOptions();
    assert.deepStrictEqual(
      options.map((o) => o.id),
      BUSINESS_VERTICALS.map((v) => v.id)
    );
    const popular = getPopularBusinessVerticalOptions();
    assert.ok(popular.length >= 3 && popular.length <= 4);

    const filtered = filterBusinessVerticals(options, 'pharmacy');
    assert.ok(filtered.some((o) => o.id === 'Pharmacy & Chemists'));
  });

  it('MallFilterBar renders exact filter labels and item count', () => {
    const html = renderToStaticMarkup(
      React.createElement(MallFilterBar, {
        selectedCategory: 'All',
        onSelectCategory: () => {},
        onOpenBusinessTypePicker: () => {},
        storesCount: 12,
        storesDropdownOpen: false,
        onToggleStoresDropdown: () => {},
        dealsOnly: false,
        onToggleDealsOnly: () => {},
        itemCount: 24,
      })
    );
    assert.equal((html.match(/>All</g) || []).length, 1, 'All appears only once in the filter bar');
    // The picker shows the visible label 'Filter' and names itself 'Filter by business type' (title). Owner to confirm the wording.
    assert.ok(html.includes('Filter by business type'));
    assert.ok(html.includes('Verified stores'));
    assert.ok(html.includes('Promos &amp; Offers') || html.includes('Promos & Offers'));
    assert.ok(html.includes('24') && html.includes('items'));
    assert.ok(!html.includes('<select'));
  });

  it('MarketplaceMallView has no <select> and no Showroom offers text, and wires Explore deals to dealsOnly', () => {
    const mallPath = path.resolve('src/components/MarketplaceMallView.tsx');
    const source = fs.readFileSync(mallPath, 'utf8');
    assert.ok(!/<select[\s>]/i.test(source), 'MarketplaceMallView.tsx must not contain <select>');
    assert.ok(!/showroom offers/i.test(source), 'MarketplaceMallView.tsx must not contain Showroom offers');
    assert.ok(source.includes('onExploreDeals'), 'MarketplaceMallView.tsx must wire MallDealTiles onExploreDeals');
    assert.ok(source.includes('setDealsOnly(true)'), 'onExploreDeals must set dealsOnly(true)');
  });
});
