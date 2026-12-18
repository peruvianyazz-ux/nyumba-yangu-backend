import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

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
  assert.ok(banner.includes("variant === 'compact_row' ? ("));
  assert.ok(banner.includes('liveAds.map((ad) =>'));
  assert.ok(banner.includes('{ad.promo_badge || (savings.hasDiscount'));
});

test('Promos & Offers combines live paid ads with ordinary discounted listings', () => {
  assert.ok(mall.includes('dealsOnly: undefined'));
  assert.ok(mall.includes('const promoListings = useMemo'));
  assert.ok(mall.includes('[...listings, ...flashDeals]'));
  assert.ok(mall.includes('return price.hasDeal || Boolean(item.promo_label?.trim())'));
  assert.ok(mall.includes('const livePaidAds = useMemo'));
  assert.ok(mall.includes('isAdLive(ad) && Number(ad.amount_kes || 0) > 0'));
  assert.ok(mall.includes("ad.ad_tier === 'featured'"));
  assert.ok(mall.includes('variant="default"'));
  assert.ok(mall.includes('variant="compact_row"'));
  assert.ok(mall.includes('!dealsOnly && rotatedAds.length > 0'));
});

test('equal-tier paid promotions rotate deterministically by day without losing tier priority', () => {
  assert.ok(mall.includes('function dailyPromotionShuffleKey(id: string, day: string): number'));
  assert.ok(mall.includes('const dayKey = new Date().toISOString().slice(0, 10)'));
  assert.ok(mall.includes('const tierPriority = (b.priority_rank || 1) - (a.priority_rank || 1)'));
  assert.ok(mall.includes('dailyPromotionShuffleKey(a.id, dayKey) - dailyPromotionShuffleKey(b.id, dayKey)'));
});

test('Market Prices is reachable from Maze Mall Explore and reuses the existing feature panel', () => {
  assert.ok(mall.includes('exploreContent?: React.ReactNode'));
  assert.ok(mall.includes('onClick={() => setShowExplore(true)}'));
  assert.ok(mall.includes('aria-label="Open Maze Mall Explore"'));
  assert.ok(mall.includes('onClick={() => setShowExplore(false)}'));
  assert.ok(app.includes('const marketPricesContent = session ? ('));
  assert.ok(app.includes('exploreContent={marketPricesContent}'));
  assert.ok(app.includes("{activeTab === 'prices' && marketPricesContent}"));
  assert.ok(app.includes('<MarketPricesView'));
});

test('Maze Mall has the requested five destinations in a fixed mobile bottom bar', () => {
  assert.ok(mall.includes('aria-label="Maze Mall navigation"'));
  assert.ok(mall.includes('Home'));
  assert.ok(mall.includes('Explore'));
  assert.ok(mall.includes('Chats'));
  assert.ok(mall.includes('Saved'));
  assert.ok(mall.includes('Cart'));
  assert.ok(mall.includes('onOpenChats?.()'));
  assert.ok(mall.includes('pb-[max(env(safe-area-inset-bottom),8px)]'));
});
