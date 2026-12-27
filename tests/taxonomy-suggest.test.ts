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

test('suggests precise product categories and stays quiet when the product is ambiguous', () => {
  const suggest = categorySuggester(shop);
  assert.match(suggest('Pishori rice 2kg')!.id, /rice/);
  assert.match(suggest('Maize flour 2kg')!.id, /flour\.maize/);
  assert.equal(suggest('Xyzzy 9000'), null);
});

test('uses Kenyan and common retail aliases for dairy, snacks and cereals', () => {
  const suggest = categorySuggester(shop);
  assert.equal(suggest('Maziwa')?.id, 'shp.dairy-and-eggs');
  assert.equal(suggest('Brookside Fresh Milk 500ml')?.id, 'shp.dairy-and-eggs.fresh-milk');
  assert.equal(suggest('UHT milk 1 litre')?.id, 'shp.dairy-and-eggs.long-life-milk');
  assert.equal(suggest('Maziwa mala 500ml')?.id, 'shp.dairy-and-eggs.fermented-milk-and-yoghurt');
  assert.equal(suggest('Potato crisps 100g')?.id, 'shp.snacks-and-confectionery.crisps');
  assert.equal(suggest('Breakfast cereal corn flakes')?.id, 'shp.flour-cereals-and-grains.breakfast-cereals.cornflakes');
});

test('uses product description and structured details as supporting signals, not silent assignments', () => {
  const suggest = categorySuggester(shop);
  assert.equal(
    suggest({ name: 'Brookside 1L', brand: 'Brookside', description: 'UHT long-life milk' })?.id,
    'shp.dairy-and-eggs.long-life-milk'
  );
  assert.equal(suggest({ name: 'Everyday item', description: 'unclassified general goods' }), null);
});
