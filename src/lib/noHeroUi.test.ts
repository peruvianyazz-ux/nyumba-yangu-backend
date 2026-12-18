import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

test('Maze page headers stay compact and do not render hero/banner imagery', () => {
  const sourceChecks = [
    ['src/components/CalendarView.tsx', 'VISUAL_BANNERS.homePantry'],
    ['src/components/CalendarView.tsx', 'CONSUMER_GALLERY_BANNERS.freshGroceryAisles'],
    ['src/components/PurchasesView.tsx', 'CONSUMER_GALLERY_BANNERS.cartAisle'],
    ['src/components/PlannerView.tsx', 'CONSUMER_GALLERY_BANNERS.luxuryShoppingBags'],
    ['src/components/SummaryView.tsx', 'CONSUMER_GALLERY_BANNERS.boutiqueBags'],
    ['src/components/DownloadsView.tsx', 'VISUAL_BANNERS.'],
  ] as const;

  for (const [file, expression] of sourceChecks) {
    assert.equal(read(file).includes(expression), false, `${file} must not render ${expression}`);
  }

  const mall = read('src/components/MarketplaceMallView.tsx');
  assert.equal(mall.includes('storeDetail.banner_image_url'), false, 'store covers are not rendered as page headers');

  const businessErp = read('src/components/BusinessErpPanel.tsx');
  assert.equal(businessErp.includes('handleUploadStoreBanner'), false, 'store cover uploads are not offered');
  assert.equal(businessErp.includes('banner_image_url:'), false, 'other storefront settings must not overwrite legacy cover data');
  assert.match(businessErp, /Existing cover-image data is preserved/);

  const sponsoredSlot = read('src/components/adMarketplace/SponsoredSlotStrip.tsx');
  assert.match(sponsoredSlot, /slot === 'hero_banner' && additionalSlotKey\.length === 0/);
  const adConsole = read('src/components/adMarketplace/AdMarketplaceConsole.tsx');
  assert.doesNotMatch(adConsole, /value: 'banner'|value: 'hero_banner'/);

  const css = read('src/index.css');
  assert.doesNotMatch(css, /@supports selector\(div:has\(> img\)\)/);

  const design = read('DESIGN.md');
  assert.match(design, /No hero banners/);
});
