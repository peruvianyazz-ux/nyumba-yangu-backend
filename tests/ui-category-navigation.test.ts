import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { BUSINESS_VERTICALS } from '../src/shared/businessVerticals.ts';

const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('business category selection is searchable and presents every vertical in compact rows', () => {
  const source = read('../src/components/BusinessTypeSelectorGrid.tsx');
  assert.equal(BUSINESS_VERTICALS.length, 21);
  assert.match(source, /BUSINESS_VERTICALS\.filter/);
  assert.match(source, /Search all 21 business categories/);
  assert.match(source, /aria-pressed=\{isActive\}/);
  assert.match(source, /min-h-\[38px\]/);
  assert.doesNotMatch(source, /activeVertical\.heroImage/);
});

test('taxonomy category browser exposes nested categories and searchable full paths', () => {
  const source = read('../src/components/taxonomy/CategoryBrowser.tsx');
  assert.match(source, /CategoryTreeRow/);
  assert.match(source, /aria-expanded=\{isExpanded\}/);
  assert.match(source, /categoryPath\(index, category\.id\)/);
  assert.match(source, /Search names, aliases or category path/);
  assert.match(source, /onPick\(category\.id\)/);
});

test('store aisle category assignment supports search and selecting all visible matches', () => {
  const source = read('../src/components/taxonomy/StoreAisleManager.tsx');
  assert.match(source, /toggleVisible/);
  assert.match(source, /Select visible/);
  assert.match(source, /Unselect visible/);
  assert.match(source, /categoryPath\(index, category\.id\)/);
  assert.match(source, /tx-category-choice/);
});

test('market category picker has searchable compact vertical options', () => {
  const source = read('../src/components/CategoryPickerButton.tsx');
  assert.match(source, /Search marketplace categories/);
  assert.match(source, /filteredVerticals/);
  assert.match(source, /maze-category-option/);
  assert.doesNotMatch(source, /vertical\.heroImage/);
});

test('Mall Explore uses compact department and subcategory controls', () => {
  const source = read('../src/components/taxonomy/MallExploreCategories.tsx');
  assert.match(source, /maze-mall-category-heading/);
  assert.match(source, /maze-mall-category-option/);
  assert.match(source, /onSelect\(department\.id, id\)/);
});


test('seller categoriser reviews existing SKU suggestions in a custom confirmation dialog', () => {
  const source = read('../src/components/taxonomy/ProductCategoriser.tsx');
  assert.match(source, /createCategoryRanker/);
  assert.match(source, /for \(const product of products\)/);
  assert.match(source, /reviewingSuggestions/);
  assert.match(source, /aria-label="Review category suggestions"/);
  assert.match(source, /Confirm \$\{reviewingSuggestions\.length\} classifications/);
  assert.doesNotMatch(source, /window\.confirm/);
  const app = read('../src/components/BusinessApp.tsx');
  assert.match(app, /<ProductCategoriser[\s\S]*?products=\{skus\}/);
});


test('inventory mobile product cards use compact controls, a slightly larger thumbnail and consistent delete targets', () => {
  const app = read('../src/components/BusinessApp.tsx');
  assert.match(app, /className="flex w-\[96px\] shrink-0 flex-col items-center gap-1\.5"/);
  assert.match(app, /size="md"/);
  assert.match(app, /maze-icon-action inline-flex items-center justify-center/);
  assert.match(app, /min-h-9 rounded-\[8px\].*px-3 text-\[11px\]/);
  const rowCategory = read('../src/components/taxonomy/RowCategory.tsx');
  assert.match(rowCategory, /min-h-9 max-w-full/);
  const css = read('../src/index.css');
  assert.match(css, /\.cat-chips button \{[^}]*min-height: 36px/);
  assert.match(css, /button:has\(> svg\.lucide-trash-2\)/);
});
