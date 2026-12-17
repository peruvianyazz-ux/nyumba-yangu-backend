import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();

test('consumer page photography is kept out of hero/banner presentation', () => {
  const css = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  const placements = [
    ['src/components/CalendarView.tsx', 'Organized East African home pantry with fresh produce and kitchen staples'],
    ['src/components/CalendarView.tsx', 'Fresh grocery aisles and organized household shelves'],
    ['src/components/PurchasesView.tsx', 'Supermarket trolley with groceries, eggs, and household essentials'],
    ['src/components/PlannerView.tsx', 'Shopping trips, errands and planned household purchases'],
    ['src/components/SummaryView.tsx', 'Household spending summary and A4 statement overview'],
    ['src/components/DownloadsView.tsx', 'Maze Household Pantry & Budget workspace'],
    ['src/components/DownloadsView.tsx', 'Maze Business POS and Inventory workspace'],
  ] as const;

  for (const [file, alt] of placements) {
    const component = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(component.includes(`alt="${alt}"`), `${file} still identifies the expected image`);
    assert.ok(css.includes(`[alt="${alt}"]`), `${alt} has an explicit compact-panel treatment`);
  }

  const erp = fs.readFileSync(
    path.join(root, 'src/components/BusinessErpPanel.tsx'),
    'utf8'
  );
  assert.match(erp, /Compact storefront identity/);
  assert.match(erp, /Existing cover-image data is preserved/);
  assert.doesNotMatch(erp, /alt="Storefront banner preview"/);

  const mall = fs.readFileSync(
    path.join(root, 'src/components/MarketplaceMallView.tsx'),
    'utf8'
  );
  assert.match(mall, /storeDetail\.banner_image_url/);
  assert.ok(css.includes('> div[class~="h-44"]'), 'shop cover image is not rendered as a page header');

  const adConsole = fs.readFileSync(
    path.join(root, 'src/components/adMarketplace/AdMarketplaceConsole.tsx'),
    'utf8'
  );
  assert.doesNotMatch(adConsole, /value: 'banner'|value: 'hero_banner'/);
  assert.match(adConsole, /page banners are not offered/);

  const sponsoredSlot = fs.readFileSync(
    path.join(root, 'src/components/adMarketplace/SponsoredSlotStrip.tsx'),
    'utf8'
  );
  assert.match(sponsoredSlot, /slot === 'hero_banner' \|\| items\.length === 0/);
  const design = fs.readFileSync(path.join(root, 'DESIGN.md'), 'utf8');
  assert.match(design, /No hero banners/);
});
