import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');

test('Mall discovery keeps All separate from business-type selection', () => {
  const filters = fs.readFileSync(new URL('../src/components/storefront/MallFilterBar.tsx', import.meta.url), 'utf8');
  const picker = fs.readFileSync(new URL('../src/components/storefront/BusinessTypePickerModal.tsx', import.meta.url), 'utf8');
  assert.ok(filters.includes("onSelectCategory('All')"));
  assert.ok(filters.includes('aria-label="Filter"'));
  assert.ok(filters.includes('<span>Filter</span>'));
  assert.ok(picker.includes('{MALL_LABELS.businessType}'));
  assert.ok(picker.includes('aria-modal="true"'));
  assert.ok(picker.includes('Search business types...'));
  assert.ok(picker.includes('<BusinessCategoryIllustration verticalId={item.id} size="xs" />'));
  assert.ok(!mall.includes('<select'));
});

test('Mall discovery uses requested verified-store, offers and section labels', () => {
  const filters = fs.readFileSync(new URL('../src/components/storefront/MallFilterBar.tsx', import.meta.url), 'utf8');
  assert.ok(filters.includes('{MALL_LABELS.verifiedStores}'));
  assert.ok(!filters.includes('{MALL_LABELS.promosAndOffers}'));
  assert.ok(mall.includes(": 'Maze Mall'"));
  assert.ok(!mall.includes('Showroom Offers'));
  assert.ok(!mall.includes("'Collection'"));
});

test('Mall feed uses a reusable composer and inserts paid rows at the responsive three-row cadence', () => {
  const feed = fs.readFileSync(new URL('../src/components/storefront/MallFeed.tsx', import.meta.url), 'utf8');
  const composer = fs.readFileSync(new URL('../src/components/storefront/mallFeed.ts', import.meta.url), 'utf8');
  assert.ok(mall.includes('<MallFeed'));
  assert.ok(mall.includes('columns={Math.min(mallGridColumns, 6)}'));
  assert.ok(composer.includes('Math.max(1, Math.round(columns)) * 3'));
  assert.ok(composer.includes("type: 'promoted-row'"));
});

test('unpaid offers retain the Offer chip while paid placements use Promoted', () => {
  const feed = fs.readFileSync(new URL('../src/components/storefront/MallFeed.tsx', import.meta.url), 'utf8');
  const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');
  const banner = fs.readFileSync(new URL('../src/components/SponsoredAdBanner.tsx', import.meta.url), 'utf8');
  assert.ok(feed.includes('renderProductCard(block.item)'));
  assert.ok(mall.includes("item.is_sponsored ? 'Promoted' : item.promo_label?.trim() || (pr.hasDeal ? 'Offer' : undefined)"));
  assert.ok(banner.includes("variant?: 'default' | 'row_break' | 'compact_row' | 'feed_row' | 'feed_card'"));
  assert.ok(banner.includes('promotionLabel'));
  assert.ok(banner.includes('feedCardMarkup'));
});

test('Promos & Offers uses a seeded three-to-one paid-first feed mix', () => {
  const composer = fs.readFileSync(new URL('../src/components/storefront/mallFeed.ts', import.meta.url), 'utf8');
  assert.ok(composer.includes("filter === 'promos-offers'"));
  assert.ok(composer.includes('for (let count = 0; count < 3'));
  assert.ok(composer.includes('stableShuffle(available.filter(isPaid)'));
  assert.ok(composer.includes('stableShuffle(\n      available.filter((item) => !isPaid(item) && isOffer(item))'));
});

test('Featured-tier paid campaigns retain the wide promotion template', () => {
  const composer = fs.readFileSync(new URL('../src/components/storefront/mallFeed.ts', import.meta.url), 'utf8');
  const feed = fs.readFileSync(new URL('../src/components/storefront/MallFeed.tsx', import.meta.url), 'utf8');
  assert.ok(composer.includes("item.ad_tier === 'featured'"));
  assert.ok(feed.includes("block.variant === 'promoted-wide'"));
  assert.ok(feed.includes("variant={featured ? 'row_break' : 'feed_card'}"));
});

test('admin campaign placements are reused in the feed without duplicate fetches or empty slots', () => {
  const feed = fs.readFileSync(new URL('../src/components/storefront/MallFeed.tsx', import.meta.url), 'utf8');
  const slot = fs.readFileSync(new URL('../src/components/adMarketplace/SponsoredSlotStrip.tsx', import.meta.url), 'utf8');
  assert.ok(feed.includes("slot=\"featured_event_slot\""));
  assert.ok(feed.includes("additionalSlots={['featured_store_row']}"));
  assert.ok(feed.includes('renderFeed={(brandBanners: SponsoredSlotItem[], onSelectBanner) => {'));
  assert.ok(feed.includes('<MallBrandBanner'));
  assert.ok(slot.includes('renderFeed?:'));
  assert.ok(slot.includes('enabled?: boolean'));
  assert.ok(slot.includes('logAdImpression'));
  assert.ok(slot.includes('logAdClick'));
  assert.ok(slot.includes('if (renderFeed) {'));
  assert.ok(slot.includes('data-sponsored-slot='));
});

test('Mall no longer renders the oversized welcome hero introduction', () => {
  assert.ok(!mall.includes('Oversized welcome hero introduction'));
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
test('Mall product cards use compact media, one-line content and tokenized actions', () => {
  const card = fs.readFileSync(new URL('../src/components/storefront/ProductCard.tsx', import.meta.url), 'utf8');
  assert.ok(card.includes('aspect-[4/3]'));
  assert.ok(card.includes('max-h-[112px]'));
  assert.ok(card.includes('truncate whitespace-nowrap'));
  assert.ok(card.includes('absolute right-2 top-2'));
  assert.ok(card.includes('StockDot'));
  assert.ok(!card.includes('In Stock'));
  assert.ok(card.includes('bg-[var(--maze-price)]'));
  assert.ok(card.includes('bg-[var(--accent)] text-[var(--surface-1)]'));
  assert.ok(card.includes('motion-reduce:transition-none'));
});

test('Market Prices uses neutral category controls without orange or decorative gradients', () => {
  const prices = fs.readFileSync(new URL('../src/components/MarketPricesView.tsx', import.meta.url), 'utf8');
  const picker = fs.readFileSync(new URL('../src/components/CategoryPickerButton.tsx', import.meta.url), 'utf8');
  assert.ok(prices.includes('accentTone="neutral"'));
  assert.ok(!prices.includes('accentTone="orange"'));
  assert.ok(!prices.includes('#C94F03'));
  assert.ok(!prices.includes('bg-gradient'));
  assert.ok(picker.includes("accentTone?: 'blue' | 'emerald' | 'neutral'"));
  assert.ok(picker.includes("accentTone?: 'blue' | 'emerald' | 'neutral'"));
  assert.ok(picker.includes('tone-${accentTone}'));
  assert.ok(picker.includes('maze-category-trigger'));
  assert.ok(picker.includes('Search marketplace categories'));
  assert.ok(picker.includes('filteredVerticals'));
  assert.ok(!picker.includes('#C94F03'));
  assert.ok(!picker.includes('vertical.heroImage'));
});

test('Product detail primary action uses the orange directional finish', () => {
  const detail = fs.readFileSync(new URL('../src/components/storefront/ProductDetailView.tsx', import.meta.url), 'utf8');
  assert.ok(detail.includes('bg-[#C94F03] border border-[#FDBA74]'));
  assert.ok(detail.includes('inset_0_1px_0_rgba(255,255,255,0.45)'));
  assert.ok(detail.includes('crisp-studio-img'));
  assert.ok(detail.includes('referrerPolicy="no-referrer"'));
});

test('Mall discovery row places All, Verified Stores and business type above Promos & Offers', () => {
  const filters = fs.readFileSync(new URL('../src/components/storefront/MallFilterBar.tsx', import.meta.url), 'utf8');
  const allIndex = filters.indexOf("onSelectCategory('All')");
  const verifiedIndex = filters.indexOf('{MALL_LABELS.verifiedStores}');
  const filterIndex = filters.indexOf('aria-label="Filter"');
  assert.ok(allIndex >= 0 && allIndex < filterIndex);
  assert.ok(filterIndex > 0);
  assert.ok(verifiedIndex >= 0);
  assert.ok(!filters.includes('{MALL_LABELS.promosAndOffers}'));
});

test('Mall cart and store primary actions use the neutral specular finish', () => {
  assert.ok(mall.includes('maze-specular'));
  assert.ok(mall.includes('bg-[var(--maze-accent)]'));
  assert.ok(mall.includes('Confirm Order'));
  assert.ok(mall.includes('Message Shop'));
  const layout = fs.readFileSync(new URL('../src/lib/mallHeaderLayout.ts', import.meta.url), 'utf8');
  assert.ok(layout.includes("MALL_HEADER_MOTTO = 'Shop Smart. Live Better'"));
  assert.ok(mall.includes('onClick={() => handleMessageSpecificStore(storeDetail)}'));
  assert.ok(mall.includes('text-white dark:text-[#141414]'));
});


test('Mall business categories are disclosed pictorially instead of permanently occupying the discovery row', () => {
  const filters = fs.readFileSync(new URL('../src/components/storefront/MallFilterBar.tsx', import.meta.url), 'utf8');
  const picker = fs.readFileSync(new URL('../src/components/storefront/BusinessTypePickerModal.tsx', import.meta.url), 'utf8');
  assert.ok(filters.includes('aria-label="Filter"'));
  assert.ok(picker.includes('<BusinessCategoryIllustration verticalId={item.id} size="xs" />'));
  assert.ok(picker.includes('item.label'));
  assert.ok(picker.includes('max-h-[82vh]'));
  assert.ok(picker.includes('overflow-y-auto'));
});

test('Explore exposes Market Prices, Events, Food, Promos and a pictorial Explore deals destination', () => {
  const prices = fs.readFileSync(new URL('../src/components/MarketPricesView.tsx', import.meta.url), 'utf8');
  assert.ok(prices.includes('aria-label="Explore Maze Mall"'));
  assert.ok(prices.includes('src={VISUAL_BANNERS.freshMarket}'));
  assert.ok(prices.includes('src="/assets/event-backdrop.webp"'));
  assert.ok(prices.includes('src={MALL_CAMPAIGN_BANNERS.bundles}'));
  assert.ok(prices.includes('src={MALL_CAMPAIGN_BANNERS.offers}'));
  assert.ok(prices.includes('<ArrowRight'));
  assert.ok(!prices.includes('overflow-x-auto'));
  assert.ok(prices.includes('Market Prices</span>'));
  assert.ok(prices.includes('Events</span>'));
  assert.ok(prices.includes('Food</span>'));
  assert.ok(prices.includes('Promos &amp; Offers</span>'));
  assert.ok(prices.includes("setSubTab('promotions')"));
  assert.ok(prices.includes("setDepartment('Food'); setSubTab('food')"));
  assert.ok(prices.includes("setSubTab('events')"));
  assert.ok(prices.includes('>Vendor prices</button>'));
  assert.ok(prices.includes('>Catalog</button>'));
  assert.ok(prices.includes('>Market Estimates</button>'));
  assert.ok(prices.includes('>User Published</button>'));
  assert.ok(prices.includes('placeholder="Search product"'));
  assert.ok(prices.includes('Scan barcode'));
  assert.ok(prices.includes('market:user-published'));
  assert.ok(prices.includes('market:estimates'));
});

test('compact local event cards use a reduced vertical footprint', () => {
  const events = fs.readFileSync(new URL('../src/components/EventsSection.tsx', import.meta.url), 'utf8');
  assert.ok(events.includes("compact ? 'min-h-[176px]' : 'min-h-[264px]'"));
  assert.ok(events.includes("accent?: 'blue' | 'green' | 'neutral'"));
});

test('leaving Maze Mall uses its explicit return route instead of unrelated browser history', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('mallReturnPathRef'));
  assert.ok(app.includes('mazeMallEntry: true'));
  assert.ok(app.includes('mazeMallReturnPath: currentPath'));
  assert.ok(app.includes("window.history.replaceState({}, '', fallbackPath)"));
  assert.ok(!app.includes('window.history.back()'));
  assert.ok(!app.includes("window.history.pushState({}, '', target);"));
});

test('Market Prices Back to Explore targets its parent screen explicitly', () => {
  const market = fs.readFileSync(new URL('../src/components/MarketPricesView.tsx', import.meta.url), 'utf8');
  assert.ok(market.includes('window.dispatchEvent(new Event(MALL_BACK_EVENT))'));
  assert.ok(market.includes("setSubTabState('landing')"));
  assert.ok(!market.includes('window.history.back()'));
});


test('consumer main-tab navigation records and restores explicit Maze tab history', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('mazeAppTab: activeTab'));
  assert.ok(app.includes('mazeAppTab: nextTab'));
  assert.ok(app.includes('const historyTab = historyState?.mazeAppTab'));
  assert.ok(app.includes('isMainTab(historyTab)'));
  assert.ok(app.includes('setActiveTab(historyTab)'));
  assert.ok(app.includes("onClick={() => selectMainTab('finance')}"));
  assert.ok(app.includes("onClick={() => selectMainTab('summary')}"));
});

test('closing Downloads replaces its route instead of leaving a stale history entry', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const closeDownloads = app.slice(app.indexOf('const closeDownloads ='), app.indexOf('const openMarketplaceMall ='));
  assert.ok(closeDownloads.includes('window.history.replaceState('));
  assert.ok(closeDownloads.includes('mazeAppTab: activeTab'));
  assert.ok(!closeDownloads.includes('window.history.pushState'));
});


test('Maze brand lockup keeps the official mark, Maze Mall name and slogan together on mobile', () => {
  const header = fs.readFileSync(new URL('../src/components/storefront/MallHeader.tsx', import.meta.url), 'utf8');
  const layout = fs.readFileSync(new URL('../src/lib/mallHeaderLayout.ts', import.meta.url), 'utf8');
  assert.ok(mall.includes('<MallHeaderBrand'));
  assert.ok(header.includes("import mazeLogo from '../../assets/brand/maze-m.png'"));
  assert.ok(header.includes('alt="Maze logo"'));
  assert.ok(header.includes('whitespace-nowrap truncate text-sm font-extrabold'));
  assert.ok(layout.includes('whitespace-nowrap truncate text-[10px] font-medium'));
  assert.ok(layout.includes('Shop Smart. Live Better'));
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
  assert.ok(business.includes('className="maze-oled-button inline-flex h-10 w-10 shrink-0'));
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


test('Mall header keeps search controls stable and all disclosure panels mutually exclusive', () => {
  const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');
  const layout = fs.readFileSync(new URL('../src/lib/mallHeaderLayout.ts', import.meta.url), 'utf8');
  assert.ok(layout.includes('md:grid-cols-[minmax(220px,auto)_minmax(0,1fr)_auto]'));
  assert.ok(mall.includes('sticky top-0 z-30'));
  assert.ok(mall.includes('whitespace-nowrap px-3 py-1.5 rounded-full'));
  assert.ok(mall.includes('inline-flex h-9 min-w-[68px] shrink-0 items-center justify-center whitespace-nowrap'));
  assert.ok(mall.includes('setStoresDropdownOpen(false); setBusinessTypePickerOpen(false); setLocationPickerOpen'));
  assert.ok(mall.includes('setLocationPickerOpen(false);\n                setStoresDropdownOpen(false);\n                setBusinessTypePickerOpen(true)'));
  assert.ok(mall.includes('setLocationPickerOpen(false);\n                setBusinessTypePickerOpen(false);\n                setStoresDropdownOpen'));
  assert.ok(mall.includes('className="relative z-40" ref={storesDropdownRef}'));
  assert.ok(mall.includes('z-[80]'));
  assert.ok(mall.includes('max-w-[calc(100vw-24px)]'));
});
