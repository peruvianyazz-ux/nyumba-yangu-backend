import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterSearchableOptions } from './SearchableSelect.tsx';

const customers = [
  { value: 'c1', label: 'Amina Wanjiku · 0712000111', searchText: '0712000111' },
  { value: 'c2', label: 'Brian Otieno · 0722000222', searchText: '0722000222' },
  { value: 'c3', label: 'Cecilia Mwangi', searchText: '' },
];

describe('filterSearchableOptions', () => {
  it('lists every option with the empty option first when no query is typed', () => {
    const out = filterSearchableOptions(customers, '', { emptyLabel: 'Walk-in', includeEmpty: true });
    assert.deepEqual(out.map((o) => o.value), ['', 'c1', 'c2', 'c3']);
    assert.equal(out[0].label, 'Walk-in');
  });

  it('matches names case-insensitively', () => {
    const out = filterSearchableOptions(customers, '  BRIAN ', { emptyLabel: 'Walk-in', includeEmpty: true });
    assert.deepEqual(out.map((o) => o.value), ['', 'c2']);
  });

  it('matches phone numbers held in searchText', () => {
    const out = filterSearchableOptions(customers, '0712', { emptyLabel: 'Walk-in', includeEmpty: true });
    assert.deepEqual(out.map((o) => o.value), ['', 'c1']);
  });

  it('omits the empty option when includeEmpty is false, and returns nothing for no match', () => {
    assert.deepEqual(
      filterSearchableOptions(customers, 'mwangi', { emptyLabel: 'Walk-in', includeEmpty: false }).map((o) => o.value),
      ['c3']
    );
    assert.deepEqual(filterSearchableOptions(customers, 'zzz', { emptyLabel: 'Walk-in', includeEmpty: true }).map((o) => o.value), ['']);
  });
});
