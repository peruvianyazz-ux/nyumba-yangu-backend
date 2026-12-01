import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIFTEEN_DEPARTMENTS,
  getCatalogUniverseStats,
  getKenyaCatalogItemById,
  searchKenyaCatalog500k,
} from './kenyaCatalog500k.ts';

test('catalog universe exceeds 500,000 authentic Kenyan items across all 15 departments', () => {
  const stats = getCatalogUniverseStats();
  assert.ok(stats.total >= 500_000, `Expected >= 500,000 items, got ${stats.total}`);
  assert.equal(FIFTEEN_DEPARTMENTS.length, 15);
  for (const dept of FIFTEEN_DEPARTMENTS) {
    assert.ok((stats.departmentCounts[dept] || 0) > 0, `Department ${dept} should be populated`);
  }
});

test('searchKenyaCatalog500k finds "rice pishori" and "pishori rice" identically via canonical token normalization', () => {
  const res1 = searchKenyaCatalog500k({ q: 'rice pishori', department: 'Shopping', limit: 10 });
  const res2 = searchKenyaCatalog500k({ q: 'pishori rice', department: 'Shopping', limit: 10 });
  assert.ok(res1.items.length > 0, 'Should match rice pishori');
  assert.ok(res2.items.length > 0, 'Should match pishori rice');
  assert.equal(res1.items[0].canonical_key, res2.items[0].canonical_key);
});

test('searchKenyaCatalog500k returns authentic items with specs across Transport, Food, Groceries, and Services', () => {
  const trv = searchKenyaCatalog500k({ q: 'Nairobi Mombasa', department: 'Travelling & Transport', limit: 5 });
  assert.ok(trv.items.length > 0);
  assert.ok((trv.items[0].specs || '').length > 0);

  const food = searchKenyaCatalog500k({ q: 'Choma', department: 'Food', limit: 5 });
  assert.ok(food.items.length > 0);

  const groc = searchKenyaCatalog500k({ q: 'Eggs', department: 'Groceries', limit: 5 });
  assert.ok(groc.items.length > 0);

  const srv = searchKenyaCatalog500k({ q: 'Salon', department: 'Services', limit: 5 });
  assert.ok(srv.items.length > 0);

  const hydrated = getKenyaCatalogItemById(trv.items[0].id);
  assert.ok(hydrated);
  assert.equal(hydrated.id, trv.items[0].id);
});
