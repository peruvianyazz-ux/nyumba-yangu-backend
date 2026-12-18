import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');

test('Mall discovery keeps All separate from business-type selection', () => {
  assert.ok(mall.includes("id: 'all',\n    label: 'All',\n    icon: <LayoutGrid"));
  assert.ok(mall.includes("items={MALL_COLLECTIONS.filter((col) => col.id === 'all').map"));
  assert.ok(mall.includes('aria-label="Filter by business type"'));
  assert.ok(mall.includes('MALL_COLLECTIONS.filter((col) => col.id !== \'all\' && !col.dealsOnly)'));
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

test('Promos & Offers keeps paid placements ahead while mixing organic offers', () => {
  assert.ok(mall.includes('if (!dealsOnly) return ordered;'));
  assert.ok(mall.includes('const eligible = ordered.filter((item) =>'));
  assert.ok(!mall.includes('dealsOnly: dealsOnly || undefined'));
  assert.ok(mall.includes('const paid = stableShuffle(ordered.filter((item) => item.is_sponsored));'));
  assert.ok(mall.includes('for (let slot = 0; slot < 2 && paidIndex < paid.length; slot += 1)'));
  assert.ok(mall.includes('if (offerIndex < regularOffers.length) mixed.push(regularOffers[offerIndex++]);'));
});

test('Featured-tier paid campaigns retain the larger promotion spotlight template', () => {
  assert.ok(mall.includes("ad.ad_tier === 'featured'"));
  assert.ok(mall.includes('ads={featuredAds}'));
  assert.ok(mall.includes('variant="row_break"'));
  assert.ok(mall.includes('ads={compactAds}'));
  assert.ok(mall.includes('variant="compact_row"'));
});

test('optional featured brand and event campaigns render as compact placements only when active items exist', () => {
  const slot = fs.readFileSync(new URL('../src/components/adMarketplace/SponsoredSlotStrip.tsx', import.meta.url), 'utf8');
  assert.ok(mall.includes('slot="featured_event_slot"'));
  assert.ok(mall.includes('heading="Featured Brands & Events"'));
  assert.ok(mall.includes('const productRows = chunkMallRows(batchItems, mallGridColumns);'));
  assert.ok(mall.includes('rowIdx === brandBannerRowIndex'));
  assert.ok(mall.includes('compact'));
  assert.ok(slot.includes('compact?: boolean'));
  assert.ok(slot.includes('if (slot === \'hero_banner\' || items.length === 0)'));
  assert.ok(slot.includes('data-sponsored-slot={slot}'));
  assert.ok(slot.includes('Sponsored'));
  assert.ok(slot.includes('bg-[#C94F03]'));
});
test('Mall no longer renders the oversized welcome hero introduction', () => {
  assert.ok(!mall.includes('Collapsible Scandinavian Welcome Experience'));
  assert.ok(!mall.includes('CONSUMER_GALLERY_BANNERS'));
});

test('Maze Mall bottom navigation exposes Home, Explore, Chats, Saved and Cart', () => {
  for (const label of ["label: 'Home'", "label: 'Explore'", "label: 'Chats'", "label: 'Saved'", "label: 'Cart'"]) {
    assert.ok(mall.includes(label), `missing Mall navigation item: ${label}`);
  }
  assert.ok(mall.includes('aria-label="Maze Mall bottom navigation"'));
  assert.ok(mall.includes('fixed inset-x-0 bottom-0 z-40'));
  assert.ok(mall.includes('pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]'));
  assert.ok(mall.includes('exploreContent'));
  assert.ok(mall.includes('onOpenChats'));
});

test('Market Prices is embedded as Maze Mall Explore content and reuses its existing data/actions', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('const mallExploreContent = session ? ('));
  assert.ok(app.includes('exploreContent={mallExploreContent}'));
  assert.ok(app.includes('onOpenChats={() => {'));
  assert.ok(app.includes('{activeTab === \'prices\' && mallExploreContent}'));
  assert.ok(app.includes('onUpdatePrice={handleUpdateMarketPrice}'));
  assert.ok(app.includes('onReportPrice={handleReportMarketPrice}'));
});
test('Mall product cards use tighter media spacing and the requested orange directional action finish', () => {
  const card = fs.readFileSync(new URL('../src/components/storefront/ProductCard.tsx', import.meta.url), 'utf8');
  assert.ok(card.includes('h-[100px] sm:h-[132px]'));
  assert.ok(card.includes('bg-[#E85D04] text-white border border-[#FDBA74]'));
  assert.ok(card.includes('inset_0_1px_0_rgba(255,255,255,0.45)'));
  assert.ok(card.includes('crisp-studio-img'));
  assert.ok(card.includes('referrerPolicy="no-referrer"'));
  assert.ok(card.includes('decoding="async"'));
});

test('Mall visual system uses the responsive six-column storefront grid and flat brand-safe promotion surfaces', () => {
  const banner = fs.readFileSync(new URL('../src/components/SponsoredAdBanner.tsx', import.meta.url), 'utf8');
  const card = fs.readFileSync(new URL('../src/components/storefront/ProductCard.tsx', import.meta.url), 'utf8');
  assert.ok(mall.includes('width >= 1280 ? 6 : width >= 1024 ? 5 : width >= 768 ? 4 : width >= 640 ? 3 : 2'));
  assert.ok(mall.includes('grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6'));
  assert.ok(card.includes('bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E]'));
  assert.ok(!banner.includes('bg-gradient'));
  assert.ok(!banner.includes('#7E22CE'));
  assert.ok(!banner.includes('#E9D5FF'));
});

test('Market Prices shortcuts enter Maze Mall directly on the Explore tab', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("openMarketplaceMall = useCallback((slug: string | null = null, initialTab: 'home' | 'explore' = 'home')"));
  assert.ok(app.includes("openMarketplaceMall(null, 'explore')"));
  assert.ok(app.includes('initialTab={mallInitialTab}'));
  assert.ok(mall.includes("initialTab = 'home'"));
});

test('Promos & Offers clears the business-type filter so all paid and ordinary offers can appear', () => {
  assert.ok(mall.includes('const next = !dealsOnly;'));
  assert.ok(mall.includes("setSelectedCategory('All');\n                      setActiveAisleId('all');\n                      setQuery('');"));
});
