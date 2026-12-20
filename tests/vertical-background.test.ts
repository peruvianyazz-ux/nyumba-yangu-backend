import assert from 'node:assert/strict';
import test from 'node:test';
import { BUSINESS_VERTICALS, verticalBackgroundImage } from '../src/shared/businessVerticals.ts';

test('no category has a background photo yet, so every category falls back to the placeholder', () => {
  for (const v of BUSINESS_VERTICALS) assert.equal(verticalBackgroundImage(v.id), null, v.id);
});

test('an unknown category has no background', () => {
  assert.equal(verticalBackgroundImage('Not a category'), null);
});
