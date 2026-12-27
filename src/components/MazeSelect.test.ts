import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { flattenMazeSelectOptions, mazeSelectText } from './MazeSelect.tsx';

describe('MazeSelect option compatibility', () => {
  it('flattens dynamic options and optgroups without losing values or disabled state', () => {
    const options = flattenMazeSelectOptions([
      React.createElement('option', { key: 'a', value: 'a' }, 'Alpha'),
      React.createElement('optgroup', { key: 'g', label: 'Group' },
        React.createElement('option', { value: 'b', disabled: true }, 'Beta')
      ),
    ]);
    assert.deepEqual(options.map(({ value, label, disabled, group }) => ({ value, label, disabled, group })), [
      { value: 'a', label: 'Alpha', disabled: false, group: undefined },
      { value: 'b', label: 'Beta', disabled: true, group: 'Group' },
    ]);
  });

  it('extracts searchable text from nested option content', () => {
    assert.equal(mazeSelectText(['Product ', React.createElement('strong', null, 'code 123')]), 'Product  code 123');
  });
});
