import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSaleResult } from '../src/shared/saleDelta.ts';
import type { VendorSale, VendorSku } from '../src/shared/types.ts';

const sku = (id: string, units: number) => ({ id, units_remaining: units }) as VendorSku;
const sale = (id: string) => ({ id }) as VendorSale;
const current = { skus: [sku('a', 5), sku('b', 5)], sales: [sale('old')] };

test('a reply with only the changes keeps the rest of the lists', () => {
  const next = mergeSaleResult(current, { delta: true, skus: [sku('b', 4)], sales: [sale('new')] });
  assert.deepEqual(next.skus.map((s) => [s.id, s.units_remaining]), [['a', 5], ['b', 4]]);
  assert.deepEqual(next.sales.map((s) => s.id), ['new', 'old']);
  // A retry of the same sale must not list it twice.
  assert.deepEqual(mergeSaleResult(next, { delta: true, skus: [], sales: [sale('new')] }).sales.length, 2);
});

test('a full reply replaces the lists as before', () => {
  const next = mergeSaleResult(current, { skus: [sku('c', 1)], sales: [] });
  assert.deepEqual([next.skus.map((s) => s.id), next.sales], [['c'], []]);
});

test('a voided line is removed from the list', () => {
  const next = mergeSaleResult(current, { delta: true, skus: [], sales: [], removed_sale_ids: ['old'] });
  assert.deepEqual([next.sales.length, next.skus.length], [0, 2]);
});
