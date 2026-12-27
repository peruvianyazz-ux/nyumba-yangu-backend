import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterSearchableOptions } from './SearchableSelect.tsx';

describe('SearchableSelect option filtering', () => {
  const options = [
    { value: 'ke', label: 'Kenya', searchText: '+254' },
    { value: 'ug', label: 'Uganda', searchText: '+256' },
    { value: 'tz', label: 'Tanzania', searchText: '+255' },
  ];

  it('matches labels without case sensitivity', () => {
    assert.deepEqual(filterSearchableOptions(options, 'KEN', { emptyLabel: 'Choose', includeEmpty: false }).map((option) => option.value), ['ke']);
  });

  it('matches secondary search text such as international dialling codes', () => {
    assert.deepEqual(filterSearchableOptions(options, '+25', { emptyLabel: 'Choose', includeEmpty: false }).map((option) => option.value), ['ke', 'ug', 'tz']);
  });

  it('keeps the empty choice available and first when requested', () => {
    const filtered = filterSearchableOptions(options, 'ken', { emptyLabel: 'Any country', includeEmpty: true });
    assert.deepEqual(filtered.map((option) => option.value), ['', 'ke']);
  });
});
