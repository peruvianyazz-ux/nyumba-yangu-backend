import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMallFeed, type MallFeedItemLike } from './mallFeed';

function makeItem(id: string, overrides: Partial<MallFeedItemLike> = {}): MallFeedItemLike {
  return {
    id,
    price: 1000,
    promo_price: null,
    promo_discount_pct: null,
    promo_label: null,
    is_sponsored: false,
    ...overrides,
  };
}

test('buildMallFeed: empty and one-item inputs', () => {
  assert.deepEqual(
    buildMallFeed({ items: [], brandBanners: [], filter: 'all', seed: '2026-12-19' }),
    []
  );
  assert.deepEqual(
    buildMallFeed({ items: [], brandBanners: [{ id: 'b1' }], filter: 'all', seed: '2026-12-19' }),
    []
  );

  const single = makeItem('p1');
  const res = buildMallFeed({
    items: [single],
    brandBanners: [],
    filter: 'all',
    seed: '2026-12-19',
  });
  assert.equal(res.length, 1);
  assert.deepEqual(res[0], { type: 'product', item: single, variant: 'normal' });
});

test('buildMallFeed: inserts one promoted-row after every 3 grid rows (6 products)', () => {
  const organic = Array.from({ length: 13 }, (_, i) => makeItem(`org-${i + 1}`));
  const sponsored = [
    makeItem('sp-1', { is_sponsored: true }),
    makeItem('sp-2', { is_sponsored: true }),
  ];

  const blocks = buildMallFeed({
    items: [...organic, ...sponsored],
    brandBanners: [],
    filter: 'all',
    seed: 'seed-1',
  });

  const promotedIndices = blocks
    .map((b, idx) => (b.type === 'promoted-row' ? idx : -1))
    .filter((idx) => idx !== -1);

  assert.deepEqual(promotedIndices, [6, 13]);
  assert.equal(blocks.filter((b) => b.type === 'product').length, 13);
});

test('buildMallFeed: unpaid offer has variant "offer" and is never promoted-row or promoted-wide', () => {
  const unpaidOffer = makeItem('offer-1', {
    price: 1200,
    promo_price: 900,
    promo_label: 'Offer',
    is_sponsored: false,
  });

  const blocks = buildMallFeed({
    items: [unpaidOffer],
    brandBanners: [],
    filter: 'all',
    seed: 'seed-2',
  });

  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'product');
  if (blocks[0].type === 'product') {
    assert.equal(blocks[0].variant, 'offer');
  }
});

test('buildMallFeed: Promos & Offers filter shuffles eligible items with promoted 3:1 majority at top', () => {
  const paid = Array.from({ length: 6 }, (_, i) =>
    makeItem(`paid-${i + 1}`, { is_sponsored: true, price: 2000, promo_price: 1500 })
  );
  const offers = Array.from({ length: 6 }, (_, i) =>
    makeItem(`offer-${i + 1}`, { is_sponsored: false, price: 1000, promo_price: 800 })
  );
  const plain = [makeItem('plain-1', { is_sponsored: false, price: 500 })];

  const blocks = buildMallFeed({
    items: [...plain, ...offers, ...paid],
    brandBanners: [],
    filter: 'promos',
    seed: 'seed-promos',
  });

  assert.equal(blocks.length, 12);
  assert.ok(blocks.every((b) => b.type === 'product'));
  assert.ok(!blocks.some((b) => b.type === 'product' && b.item.id === 'plain-1'));

  const firstFour = blocks.slice(0, 4).map((b) => (b.type === 'product' ? b.item.is_sponsored : false));
  const paidInFirstFour = firstFour.filter(Boolean).length;
  assert.equal(paidInFirstFour, 3);
});

test('buildMallFeed: highest paid tier keeps promoted-wide variant in Promos & Offers filter', () => {
  const highest = makeItem('top-1', { is_sponsored: true, ad_tier: 'featured' });
  const regularPaid = makeItem('reg-1', { is_sponsored: true, ad_tier: 'standard' });

  const blocks = buildMallFeed({
    items: [highest, regularPaid],
    brandBanners: [],
    filter: 'promos',
    seed: 'seed-tier',
  });

  const topBlock = blocks.find((b) => b.type === 'product' && b.item.id === 'top-1');
  const regBlock = blocks.find((b) => b.type === 'product' && b.item.id === 'reg-1');

  assert.equal(topBlock?.type, 'product');
  if (topBlock?.type === 'product') {
    assert.equal(topBlock.variant, 'promoted-wide');
  }
  assert.equal(regBlock?.type, 'product');
  if (regBlock?.type === 'product') {
    assert.equal(regBlock.variant, 'normal');
  }
});

test('buildMallFeed: zero banners gives zero brand-banner blocks', () => {
  const items = Array.from({ length: 12 }, (_, i) => makeItem(`p-${i + 1}`));
  const blocks = buildMallFeed({
    items,
    brandBanners: [],
    filter: 'all',
    seed: 'seed-no-banner',
  });
  assert.equal(blocks.filter((b) => b.type === 'brand-banner').length, 0);
});

test('buildMallFeed: brand banners are never adjacent to promoted-row or another brand-banner', () => {
  const items = [
    ...Array.from({ length: 18 }, (_, i) => makeItem(`org-${i + 1}`)),
    makeItem('sp-1', { is_sponsored: true }),
    makeItem('sp-2', { is_sponsored: true }),
  ];
  const banners = [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }];

  const blocks = buildMallFeed({
    items,
    brandBanners: banners,
    filter: 'all',
    seed: 'seed-banner-rules',
  });

  const bannerBlocks = blocks.filter((b) => b.type === 'brand-banner');
  assert.equal(bannerBlocks.length, 3);

  for (let i = 0; i < blocks.length; i += 1) {
    if (blocks[i].type === 'brand-banner') {
      const prev = i > 0 ? blocks[i - 1] : null;
      const next = i < blocks.length - 1 ? blocks[i + 1] : null;
      assert.notEqual(prev?.type, 'promoted-row');
      assert.notEqual(prev?.type, 'brand-banner');
      assert.notEqual(next?.type, 'promoted-row');
      assert.notEqual(next?.type, 'brand-banner');
    }
  }
});

test('buildMallFeed: deterministic for a given seed', () => {
  const items = [
    ...Array.from({ length: 12 }, (_, i) => makeItem(`org-${i + 1}`, { promo_price: i % 2 === 0 ? 800 : null })),
    makeItem('sp-1', { is_sponsored: true }),
    makeItem('sp-2', { is_sponsored: true }),
  ];
  const banners = [{ id: 'b1' }, { id: 'b2' }];

  const run1 = buildMallFeed({ items, brandBanners: banners, filter: 'all', seed: '2026-12-19' });
  const run2 = buildMallFeed({ items, brandBanners: banners, filter: 'all', seed: '2026-12-19' });
  assert.deepEqual(run1, run2);
});
