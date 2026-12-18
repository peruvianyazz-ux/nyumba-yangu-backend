import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');

test('Mall discovery keeps All separate from business-type selection', () => {
  assert.ok(mall.includes("id: 'all',\n    label: 'All',\n    icon: <LayoutGrid"));
  assert.ok(mall.includes("items={MALL_COLLECTIONS.filter((col) => col.id === 'all').map"));
  assert.ok(mall.includes('aria-label="More business types"'));
  assert.ok(mall.includes('{BUSINESS_VERTICALS.map((vertical) => ('));
  assert.ok(mall.includes('Browse business types'));
  assert.ok(!mall.includes('<select\n                  aria-label="Filter by business type"'));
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
  assert.ok(mall.includes('const paid = stableShuffle(eligible.filter((item) => item.is_sponsored));'));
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
  assert.ok(mall.includes('compact'));
  assert.ok(slot.includes('compact?: boolean'));
  assert.ok(slot.includes('additionalSlots?: readonly AdPlacementSlot[]'));
  assert.ok(mall.includes("additionalSlots={['featured_store_row']}"));
  assert.ok(slot.includes("if ((slot === 'hero_banner' && additionalSlotKey.length === 0) || items.length === 0)"));
  assert.ok(slot.includes("data-sponsored-slot={[slot, ...additionalSlotKey.split('|').filter(Boolean)].join(',')}"));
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
  assert.ok(mall.includes("setSelectedCategory('All');\n                    setActiveAisleId('all');\n                    setDealsOnly(false);"));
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
  assert.ok(card.includes('bg-[#C94F03] text-white border border-[#FDBA74]'));
  assert.ok(card.includes('inset_0_1px_0_rgba(255,255,255,0.45)'));
});

test('Market Prices Explore uses the Mall orange treatment without decorative gradients', () => {
  const prices = fs.readFileSync(new URL('../src/components/MarketPricesView.tsx', import.meta.url), 'utf8');
  const picker = fs.readFileSync(new URL('../src/components/CategoryPickerButton.tsx', import.meta.url), 'utf8');
  assert.ok(prices.includes('accentTone="orange"'));
  assert.ok(prices.includes('bg-[#C94F03]'));
  assert.ok(prices.includes('inset_0_1px_0_rgba(255,255,255,0.45)'));
  assert.ok(!prices.includes('bg-gradient'));
  assert.ok(picker.includes("accentTone?: 'blue' | 'emerald' | 'orange'"));
  assert.ok(picker.includes("accentTone === 'orange'"));
  assert.ok(picker.includes("background: '#FFF1E6'"));
  assert.ok(picker.includes("borderColor: '#C94F03'"));
  assert.ok(!picker.includes('v.theme.primaryHex'));
});

test('Product detail primary action uses the orange directional finish', () => {
  const detail = fs.readFileSync(new URL('../src/components/storefront/ProductDetailView.tsx', import.meta.url), 'utf8');
  assert.ok(detail.includes('bg-[#C94F03] border border-[#FDBA74]'));
  assert.ok(detail.includes('inset_0_1px_0_rgba(255,255,255,0.45)'));
  assert.ok(detail.includes('crisp-studio-img'));
  assert.ok(detail.includes('referrerPolicy="no-referrer"'));
});

test('Mall discovery row places All, Verified Stores and business type above Promos & Offers', () => {
  const allIndex = mall.indexOf('<CategoryStrip');
  const verifiedIndex = mall.indexOf('<span>Verified Stores</span>');
  const businessTypeIndex = mall.indexOf('aria-label="More business types"');
  const offersIndex = mall.indexOf('<span>Promos &amp; Offers</span>');
  assert.ok(allIndex >= 0 && allIndex < verifiedIndex);
  assert.ok(verifiedIndex < businessTypeIndex);
  assert.ok(businessTypeIndex < offersIndex);
});

test('Mall cart and store primary actions use the orange directional specular finish', () => {
  assert.ok(mall.includes('bg-[#C94F03] border border-[#FDBA74]'));
  assert.ok(mall.includes('Confirm Order'));
  assert.ok(mall.includes('Message Shop'));
  assert.ok(mall.includes('Shop smarter. Live better.'));
  assert.ok(mall.includes('onClick={() => handleMessageSpecificStore(storeDetail)}'));
  assert.ok(mall.includes('bg-[#C94F03] border border-[#FDBA74] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45)'));
  assert.ok(mall.includes('inset_0_1px_0_rgba(255,255,255,0.45)'));
});


test('Mall business categories are disclosed pictorially instead of permanently occupying the discovery row', () => {
  assert.ok(mall.includes('MoreHorizontal'));
  assert.ok(mall.includes('<BusinessCategoryIllustration verticalId={vertical.id} size="sm" />'));
  assert.ok(mall.includes('vertical.shortLabel'));
  assert.ok(mall.includes('max-h-[min(60vh,440px)]'));
});

test('Explore exposes Market Prices, Events, Food, Promos and a pictorial Explore deals destination', () => {
  const prices = fs.readFileSync(new URL('../src/components/MarketPricesView.tsx', import.meta.url), 'utf8');
  assert.ok(prices.includes('aria-label="Explore Maze Mall"'));
  assert.ok(prices.includes('aria-label="More business types"'));
  assert.ok(prices.includes('{BUSINESS_VERTICALS.map((vertical) => <button'));
  assert.ok(prices.includes('<BusinessCategoryIllustration verticalId={vertical.id} size="sm" />'));
  assert.ok(prices.includes('<details className="rounded-xl border border-white/25'));
  assert.ok(!prices.includes('overflow-x-auto'));
  assert.ok(prices.includes('Market Prices</span>'));
  assert.ok(prices.includes('Events</span>'));
  assert.ok(prices.includes('Food</span>'));
  assert.ok(prices.includes('Promos &amp; Offers</span>'));
  assert.ok(prices.includes('>Explore deals</span>'));
  assert.ok(prices.includes("setSubTab('promotions')"));
  assert.ok(prices.includes("setDepartment('Food'); setSubTab('market')"));
});

test('compact local event cards use a reduced vertical footprint', () => {
  const events = fs.readFileSync(new URL('../src/components/EventsSection.tsx', import.meta.url), 'utf8');
  assert.ok(events.includes("compact ? 'min-h-[176px]' : 'min-h-[264px]'"));
  assert.ok(events.includes("accent?: 'blue' | 'green' | 'orange'"));
});

test('leaving Maze Mall returns through browser history when the Mall entry was pushed', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('mallReturnPathRef'));
  assert.ok(app.includes('mazeMallEntry: true'));
  assert.ok(app.includes('window.history.back()'));
  assert.ok(!app.includes("window.history.pushState({}, '', target);"));
});


test('Maze brand lockup keeps the official mark, Maze Mall name and slogan together on mobile', () => {
  assert.ok(mall.includes('src="/icon.png" alt="Maze logo"'));
  assert.ok(mall.includes('whitespace-nowrap text-sm font-extrabold'));
  assert.ok(mall.includes('whitespace-nowrap text-[10px] font-medium'));
  assert.ok(mall.includes('Shop smarter. Live better.'));
});

test('desktop navigation preserves whole words instead of compressing labels into fragments', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('hidden lg:flex flex-none items-center gap-1 whitespace-nowrap'));
  assert.ok(app.includes('inline-flex shrink-0 items-center gap-1.5'));
  assert.ok(app.includes('[word-break:keep-all]'));
});

test('mobile SKU card follows image-left, name-centre and spacious disclosure-right hierarchy', () => {
  const business = fs.readFileSync(new URL('../src/components/BusinessApp.tsx', import.meta.url), 'utf8');
  assert.ok(business.includes('Mobile SKU header: image left, name centre, generous disclosure control right'));
  assert.ok(business.includes('className="maze-oled-button inline-flex h-12 w-12 shrink-0'));
  assert.ok(business.includes('Status, tax and margin badges align to the card edge'));
  assert.ok(business.includes('min-h-10 items-center gap-2 rounded-lg'));
  assert.ok(!business.includes('bg-indigo-50 text-indigo-700 border border-indigo-200'));
});

test('OLED primary controls use a subtle specular rim without gradients and retain visible keyboard focus', () => {
  const tokens = fs.readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  assert.ok(tokens.includes('.maze-oled-button {'));
  assert.ok(tokens.includes('inset 0 1px 0 rgba(255, 255, 255, 0.22)'));
  assert.ok(tokens.includes('background-color: rgba(20, 20, 20, 0.94)'));
  assert.ok(tokens.includes('background-color: rgba(0, 0, 0, 0.94)'));
  assert.ok(tokens.includes('backdrop-filter: blur(10px)'));
  assert.ok(tokens.includes('.maze-oled-button:focus-visible'));
  assert.ok(tokens.includes('prefers-reduced-transparency: reduce'));
});


test('business type picker uses distinct pictorial category drawings, not vendor logos or generic native selectors', () => {
  const illustrations = fs.readFileSync(new URL('../src/components/ui/BusinessCategoryIllustration.tsx', import.meta.url), 'utf8');
  for (const category of ['Electronics', 'Food', 'Pharmacy & Chemists', 'Fashion', 'Building & Construction', 'Real Estate']) {
    assert.ok(illustrations.includes(`'${category}'`) || illustrations.includes(`${category}:`), `missing category illustration: ${category}`);
  }
  assert.ok(illustrations.includes('Laptop'));
  assert.ok(illustrations.includes('ShoppingBasket'));
  assert.ok(illustrations.includes('strokeWidth={1.5}'));
  assert.ok(illustrations.includes('aria-hidden="true"'));
});


test('Maze brand guide exists and defers platform-specific visual authority to DESIGN.md', () => {
  const brand = fs.readFileSync(new URL('../docs/brand-guidelines.md', import.meta.url), 'utf8');
  assert.ok(brand.includes('Shop smarter. Live better.'));
  assert.ok(brand.includes('DESIGN.md'));
  assert.ok(brand.includes('Do not redraw, approximate, stretch, recolor'));
});


test('Business SKU bulk controls and event publishing surfaces remain legible in both themes', () => {
  const business = fs.readFileSync(new URL('../src/components/BusinessApp.tsx', import.meta.url), 'utf8');
  const start = business.indexOf('{selectedSkuIds.length > 0 && (');
  const end = business.indexOf('/* Desktop Inventory', start);
  const skuControls = business.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.ok(skuControls.includes('bg-[var(--maze-surface)]'));
  assert.ok(skuControls.includes('text-[var(--maze-text)]'));
  assert.ok(!skuControls.includes('bg-indigo-'));
  const events = fs.readFileSync(new URL('../src/components/EventsSection.tsx', import.meta.url), 'utf8');
  assert.ok(events.includes('bg-[var(--maze-surface)]'));
  assert.ok(events.includes('text-[var(--maze-text-muted)]'));
});


test('Mall header keeps search controls dimensionally stable and dropdowns mutually exclusive', () => {
  const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');
  assert.ok(mall.includes('md:grid-cols-[minmax(220px,auto)_minmax(0,1fr)_auto]'));
  assert.ok(mall.includes('triggerClassName="!h-11 !min-h-11 !w-11 !min-w-11 !p-0 shrink-0"'));
  assert.ok(mall.includes('inline-flex h-9 min-w-[68px] shrink-0 items-center justify-center whitespace-nowrap'));
  assert.ok(mall.includes('setStoresDropdownOpen(false); setBusinessTypeMenuOpen(false); setLocationPickerOpen'));
  assert.ok(mall.includes('setLocationPickerOpen(false); setBusinessTypeMenuOpen(false); setStoresDropdownOpen'));
  assert.ok(mall.includes('setLocationPickerOpen(false); setStoresDropdownOpen(false); setBusinessTypeMenuOpen'));
  assert.ok(mall.includes('z-[80]'));
  assert.ok(mall.includes('z-[90]'));
  assert.ok(!mall.includes('\\\\n              triggerClassName='));
});
