import test from 'node:test';
import assert from 'node:assert/strict';
import { stockLevel } from './stockLevel.ts';

test('stockLevel classifies out / low / in', () => {
  assert.equal(stockLevel(0), 'out');
  assert.equal(stockLevel(-3), 'out');
  assert.equal(stockLevel(null), 'out');
  assert.equal(stockLevel(undefined), 'out');
  assert.equal(stockLevel(Number.NaN), 'out');
  assert.equal(stockLevel(1), 'low');
  assert.equal(stockLevel(5), 'low');
  assert.equal(stockLevel(6), 'in');
  assert.equal(stockLevel(10, 10), 'low');
  assert.equal(stockLevel(11, 10), 'in');
});
