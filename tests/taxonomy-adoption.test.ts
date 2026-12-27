import assert from 'node:assert/strict';
import test from 'node:test';
import { sortGroups } from '../src/shared/taxonomy/browse.ts';
import type { TaxonomyCategory } from '../src/shared/taxonomy/types.ts';

const category = (id: string, name: string, parent_id: string | null = null) =>
  ({ id, parent_id, name, sort: 0, item_type: null, regulatory_group: null, aliases: [] }) as unknown as TaxonomyCategory;

test('guided sorting groups by suggestion and keeps unclear names for the person', () => {
  const list = [category('grains', 'Grains'), category('rice', 'Rice', 'grains'), category('soap', 'Soap')];
  const groups = sortGroups(
    [
      { id: '1', name: 'Mystery item' },
      { id: '2', name: 'Bar soap' },
      { id: '3', name: 'Pishori rice 2kg' },
      { id: '4', name: 'Brown rice' },
    ],
    list
  );
  assert.deepEqual(
    groups.map((g) => [g.category?.id ?? null, g.ids]),
    [
      ['rice', ['3', '4']],
      ['soap', ['2']],
      [null, ['1']],
    ]
  );
});
