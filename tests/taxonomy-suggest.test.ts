import assert from 'node:assert/strict';
import test from 'node:test';
import { categorySuggester } from '../src/shared/taxonomy/browse.ts';
import { GLOBAL_TAXONOMY } from '../src/shared/taxonomy/globalTaxonomy.ts';

const shop = GLOBAL_TAXONOMY.categories
  .filter((c) => c[2] === 'Shopping')
  .map(([id, parent_id, , name, sort]) => ({
    id,
    parent_id,
    name,
    sort,
    item_type: null,
    regulatory_group: null,
    aliases: GLOBAL_TAXONOMY.aliases.filter((a) => a[0] === id).map((a) => a[2]),
  }));

test('suggests a category from the product name, and stays quiet when unsure', () => {
  const suggest = categorySuggester(shop);
  for (const name of ['Pishori rice 2kg', 'Maize flour 2kg', 'Fresh milk 500ml', 'Bar soap 800g', 'Green grams 1kg', 'Exercise book', 'Xyzzy 9000']) {
    console.log(name, '->', suggest(name)?.id ?? null);
  }
  assert.match(suggest('Pishori rice 2kg')!.id, /rice/);
  assert.match(suggest('Maize flour 2kg')!.id, /flour\.maize/);
  assert.equal(suggest('Xyzzy 9000'), null);
});
