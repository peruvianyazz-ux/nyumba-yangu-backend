import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');

test('Mall discovery keeps All separate from business-type selection', () => {
  assert.ok(mall.includes("id: 'all',\n    label: 'All',\n    icon: <LayoutGrid"));
  assert.ok(mall.includes("items={MALL_COLLECTIONS.filter((col) => col.id === 'all').map"));
  assert.ok(mall.includes('aria-label="Filter by business type"'));
  assert.ok(mall.includes('<option value="All">All business types</option>'));
});

test('Mall discovery uses requested verified-store, offers and section labels', () => {
  assert.ok(mall.includes('<span>Verified Stores</span>'));
  assert.ok(mall.includes('Verified Stores ({stores.length})'));
  assert.ok(mall.includes('<span>Promos &amp; Offers</span>'));
  assert.ok(mall.includes("? 'Promos & Offers'"));
  assert.ok(mall.includes(": 'Maze Mall'"));
  assert.ok(!mall.includes('Showroom Offers'));
  assert.ok(!mall.includes("'Collection'"));
});

test('Mall paid promotions use a compact row after three responsive product rows', () => {
  assert.ok(mall.includes('mallGridColumns * 3'));
  assert.ok(mall.includes('variant="compact_row"'));
  assert.ok(mall.includes('promoListings={[]}'));
});

test('unpaid listing offers are not re-labelled as sponsored in the interstitial promotion row', () => {
  const banner = fs.readFileSync(new URL('../src/components/SponsoredAdBanner.tsx', import.meta.url), 'utf8');
  assert.ok(banner.includes("variant?: 'default' | 'row_break' | 'compact_row'"));
  assert.ok(banner.includes('const compactRowMarkup = ('));
  assert.ok(banner.includes('liveAds.map((ad) =>'));
  assert.ok(banner.includes("variant === 'compact_row' ? (\n        compactRowMarkup"));
  assert.ok(banner.includes('{ad.promo_badge || (savings.hasDiscount'));
});
