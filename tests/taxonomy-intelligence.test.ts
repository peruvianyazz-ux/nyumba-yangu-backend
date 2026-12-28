import assert from 'node:assert/strict';
import test from 'node:test';
import {
  categorySuggester,
  normalizeCategoryText,
  rankCategoryCandidates,
  searchCategories,
} from '../src/shared/taxonomy/browse.ts';
import type { TaxonomyCategory } from '../src/shared/taxonomy/types.ts';

const categories: TaxonomyCategory[] = [
  { id: 'grains', parent_id: null, name: 'Grains and cereals', sort: 1, item_type: null, regulatory_group: null, aliases: ['cereals'] },
  { id: 'rice', parent_id: 'grains', name: 'Rice', sort: 1, item_type: null, regulatory_group: null, aliases: ['mchele'] },
  { id: 'pishori', parent_id: 'rice', name: 'Pishori', sort: 1, item_type: null, regulatory_group: null, aliases: ['pishori rice', 'mchele wa pishori'] },
  { id: 'pulses', parent_id: 'grains', name: 'Pulses', sort: 2, item_type: null, regulatory_group: null, aliases: ['legumes'] },
  { id: 'green-grams', parent_id: 'pulses', name: 'Green grams', sort: 1, item_type: null, regulatory_group: null, aliases: ['ndengu', 'mung beans'] },
  { id: 'vegetables', parent_id: null, name: 'Vegetables', sort: 2, item_type: null, regulatory_group: null, aliases: ['mboga'] },
];

test('normalizes accents, punctuation, ampersands and repeated whitespace', () => {
  assert.equal(normalizeCategoryText('  Café & TEA—Shop  '), 'cafe and tea shop');
});

test('search finds standard names and Kenyan aliases independent of punctuation', () => {
  assert.deepEqual(searchCategories(categories, 'MCHELE-WA-PISHORI').map((c) => c.id), ['pishori']);
  assert.deepEqual(searchCategories(categories, 'NDENGU').map((c) => c.id), ['green-grams']);
});

test('specific child category outranks broad parent for an existing seller listing', () => {
  const ranked = rankCategoryCandidates(categories, {
    name: 'Mwea Pishori Rice 2kg',
    brand: 'Mwea',
    specs: 'Premium aromatic long-grain rice',
  });
  assert.equal(ranked[0]?.category.id, 'pishori');
  assert.notEqual(ranked[0]?.confidence, 'low');
  assert.ok(ranked[0].matchedFields.includes('name'));
});

test('Kiswahili and local product names can classify an existing listing', () => {
  const best = rankCategoryCandidates(categories, { name: 'Ndengu kilo moja' })[0];
  assert.equal(best?.category.id, 'green-grams');
  assert.notEqual(best?.confidence, 'low');
});

test('brand-only evidence is too weak to reclassify a seller product', () => {
  const best = rankCategoryCandidates(categories, { name: 'Everyday household item', brand: 'Rice' })[0];
  assert.equal(best?.confidence, 'low');
  assert.equal(categorySuggester(categories)({ name: 'Everyday household item', brand: 'Rice' }), null);
});

test('unmatched and weakly matched products remain unclassified', () => {
  assert.deepEqual(rankCategoryCandidates(categories, { name: 'General product 123' }), []);
  assert.equal(categorySuggester(categories)({ name: 'Miscellaneous item' }), null);
});

test('ranking is deterministic and returns bounded alternatives', () => {
  const first = rankCategoryCandidates(categories, { name: 'Mchele wa Pishori' }, 2);
  const second = rankCategoryCandidates(categories, { name: 'Mchele wa Pishori' }, 2);
  assert.deepEqual(first, second);
  assert.ok(first.length <= 2);
});
