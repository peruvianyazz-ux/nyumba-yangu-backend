import assert from 'node:assert/strict';
import test from 'node:test';
import type { SponsoredSlotItem } from '../src/shared/adMarketplace/types.ts';
import type { SponsoredAd, VendorListing } from '../src/shared/types.ts';
import { buildMallFeed, type MallFeedBlock } from '../src/components/storefront/mallFeed.ts';

function listing(id: string, options: { paid?: boolean; offer?: boolean } = {}): VendorListing {
  return {
    id,
    vendor_uid: `vendor-${id}`,
    vendor_username: `user-${id}`,
    shop_name: `Shop ${id}`,
    county: 'Nairobi',
    town: 'Nairobi',
    exact_location: '',
    allow_message: true,
    product: `Product ${id}`,
    category: 'General',
    unit: 'piece',
    price: options.offer ? 120 : 100,
    promo_price: options.offer ? 90 : undefined,
    promo_label: options.offer ? 'Weekend offer' : undefined,
    units_remaining: 5,
    is_sponsored: options.paid || false,
    updated: '2026-12-19T00:00:00.000Z',
  };
}

function ad(id: string, tier: SponsoredAd['ad_tier'] = 'growth'): SponsoredAd {
  return {
    id,
    title: `Promotion ${id}`,
    description: 'Synthetic campaign',
    sponsor: `Sponsor ${id}`,
    link_url: 'https://example.invalid',
    image_url: '',
    active: true,
    status: 'active',
    ad_tier: tier,
    updated: '2026-12-19T00:00:00.000Z',
  };
}

function banner(id: string): SponsoredSlotItem {
  return {
    campaign_id: id,
    business_id: `business-${id}`,
    branch_id: `branch-${id}`,
    campaign_type: 'featured_store',
    placement_slot: 'featured_store_row',
    pricing_model: 'CPM',
    is_sponsored: true,
    sponsored_label: 'Featured Store',
    slot_rank: 1,
    creative_title: `Featured ${id}`,
    discount_pct: 0,
  };
}

function build(
  items: Array<VendorListing | SponsoredAd>,
  brandBanners: SponsoredSlotItem[] = [],
  filter: 'all' | 'promos-offers' = 'all',
  seed = 'fixed-seed',
  columns = 2
): MallFeedBlock[] {
  return buildMallFeed({ items, brandBanners, filter, seed, columns });
}

test('places one paid promotion after each three responsive product rows', () => {
  const items = [
    ...Array.from({ length: 12 }, (_, index) => listing(`p${index}`)),
    ad('paid-1'),
    ad('paid-2'),
  ];
  const blocks = build(items);
  const counts: number[] = [];
  let productsSincePromotion = 0;
  for (const block of blocks) {
    if (block.type === 'product') productsSincePromotion += 1;
    if (block.type === 'promoted-row') {
      counts.push(productsSincePromotion);
      productsSincePromotion = 0;
    }
  }
  assert.deepEqual(counts, [6, 6]);
});

test('unpaid offers use the offer card and never become promoted rows', () => {
  const offer = listing('offer-1', { offer: true });
  const blocks = build([offer]);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'product');
  if (blocks[0].type === 'product') assert.equal(blocks[0].variant, 'offer');
  assert.equal(blocks.some((block) => block.type === 'promoted-row'), false);
});

test('Promos & Offers contains only paid and offer items with a three-to-one paid lead', () => {
  const paid = Array.from({ length: 6 }, (_, index) => ad(`paid-${index}`));
  const offers = Array.from({ length: 2 }, (_, index) => listing(`offer-${index}`, { offer: true }));
  const blocks = build([...paid, ...offers, listing('ordinary')], [], 'promos-offers');
  assert.equal(blocks.length, 8);
  assert.equal(blocks.slice(0, 4).filter((block) =>
    block.type === 'product' && 'sponsor' in block.item
  ).length, 3);
  assert.equal(blocks.some((block) =>
    block.type === 'product' && 'product' in block.item && block.item.id === 'ordinary'
  ), false);
});

test('featured paid tier keeps the wide product template in Promos & Offers', () => {
  const blocks = build([ad('featured', 'featured')], [], 'promos-offers');
  assert.equal(blocks[0].type, 'product');
  if (blocks[0].type === 'product') assert.equal(blocks[0].variant, 'promoted-wide');
});

test('zero admin-created banners produce zero banner blocks', () => {
  const blocks = build([listing('p1')], []);
  assert.equal(blocks.filter((block) => block.type === 'brand-banner').length, 0);
});

test('banners are never adjacent to promoted rows or to another banner', () => {
  const items = [
    ...Array.from({ length: 12 }, (_, index) => listing(`p${index}`)),
    ad('paid-1'),
    ad('paid-2'),
  ];
  const blocks = build(items, [banner('b1'), banner('b2'), banner('b3')]);
  blocks.forEach((block, index) => {
    if (block.type !== 'brand-banner') return;
    assert.notEqual(blocks[index - 1]?.type, 'promoted-row');
    assert.notEqual(blocks[index + 1]?.type, 'promoted-row');
    assert.notEqual(blocks[index - 1]?.type, 'brand-banner');
    assert.notEqual(blocks[index + 1]?.type, 'brand-banner');
  });
});

test('the same seed and input produce identical feed order', () => {
  const items = [
    ...Array.from({ length: 12 }, (_, index) => listing(`p${index}`)),
    ad('paid-1'),
    ad('paid-2'),
  ];
  const banners = [banner('b1'), banner('b2')];
  const describe = (blocks: MallFeedBlock[]) => blocks.map((block) =>
    block.type === 'brand-banner'
      ? `banner:${block.banner.campaign_id}`
      : `${block.type}:${block.type === 'product' ? block.variant : ''}:${block.item.id}`
  );
  assert.deepEqual(
    describe(build(items, banners, 'all', 'stable')),
    describe(build(items, banners, 'all', 'stable'))
  );
});

test('empty and one-item inputs are safe', () => {
  assert.deepEqual(build([]), []);
  const blocks = build([listing('only')]);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'product');
});

test('responsive promotion cadence follows the actual column count', () => {
  const items = [...Array.from({ length: 18 }, (_, index) => listing(`p${index}`)), ad('paid')];
  const blocks = build(items, [], 'all', 'columns', 3);
  const paidIndex = blocks.findIndex((block) => block.type === 'promoted-row');
  assert.equal(paidIndex, 9);
});

test('overflow promotions are spread out and never adjacent', () => {
  const items = [
    ...Array.from({ length: 14 }, (_, index) => listing(`o${index}`)),
    ...Array.from({ length: 6 }, (_, index) => ad(`paid-${index}`)),
  ];
  const blocks = build(items);
  for (let i = 1; i < blocks.length; i += 1) {
    assert.ok(!(blocks[i].type === 'promoted-row' && blocks[i - 1].type === 'promoted-row'), `adjacent promoted rows at ${i}`);
  }
  assert.ok(blocks.filter((b) => b.type === 'promoted-row').length >= 2);
  assert.notEqual(blocks[blocks.length - 1].type === 'promoted-row' && blocks[blocks.length - 2].type === 'promoted-row', true);
});

test('Promos & Offers view also receives admin banners, never adjacent', () => {
  const banner = (id: string): SponsoredSlotItem => ({ campaign_id: id, creative_title: id, sponsored_label: 'Featured Store' } as SponsoredSlotItem);
  const items = [...Array.from({ length: 6 }, (_, i) => ad(`p${i}`)), ...Array.from({ length: 4 }, (_, i) => listing(`f${i}`, { offer: true }))];
  const blocks = build(items, [banner('b1'), banner('b2')], 'promos-offers');
  assert.equal(blocks.filter((b) => b.type === 'brand-banner').length, 2);
  for (let i = 1; i < blocks.length; i += 1) {
    assert.ok(!(blocks[i].type === 'brand-banner' && blocks[i - 1].type === 'brand-banner'));
  }
  assert.equal(build(items, [], 'promos-offers').filter((b) => b.type === 'brand-banner').length, 0);
});
