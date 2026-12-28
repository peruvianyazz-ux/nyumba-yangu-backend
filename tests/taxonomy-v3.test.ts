import assert from 'node:assert/strict';
import test from 'node:test';
import { GLOBAL_TAXONOMY, validateTaxonomy } from '../src/shared/taxonomy/globalTaxonomy.ts';

test('standard taxonomy v3 covers all 21 business verticals and has a valid tree', () => {
  assert.equal(new Set(GLOBAL_TAXONOMY.categories.map((row) => row[2])).size, 21);
  assert.equal(GLOBAL_TAXONOMY.categories.length, 1199);
  assert.deepEqual(validateTaxonomy(), []);
});

test('taxonomy v3 has broad English and Kiswahili seller vocabulary coverage', () => {
  const locales = new Set(GLOBAL_TAXONOMY.aliases.map((row) => row[1]));
  assert.ok(locales.has('en'));
  assert.ok(locales.has('sw'));
  assert.ok(GLOBAL_TAXONOMY.aliases.length >= 200);
  const ids = new Set(GLOBAL_TAXONOMY.categories.map((row) => row[0]));
  assert.ok(GLOBAL_TAXONOMY.aliases.every(([id, , alias]) => ids.has(id) && alias.trim().length > 0));
});

test('ambiguous aliases within one vertical are rejected', () => {
  const categories = [
    ['a', null, 'Shopping', 'Food', 1, null, null],
    ['b', 'a', 'Shopping', 'Milk', 1, null, null],
    ['c', 'a', 'Shopping', 'Dairy', 2, null, null],
  ] as const;
  const aliases = [['b', 'en', 'milk products'], ['c', 'en', 'milk products']] as const;
  const problems = validateTaxonomy({
    categories: categories as unknown as typeof GLOBAL_TAXONOMY.categories,
    aliases: aliases as unknown as typeof GLOBAL_TAXONOMY.aliases,
  });
  assert.ok(problems.some((problem) => problem.includes('ambiguous alias')));
});
