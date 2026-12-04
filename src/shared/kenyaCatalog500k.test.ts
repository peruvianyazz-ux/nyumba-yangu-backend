import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CATALOG_DEPARTMENTS,
  FIFTEEN_DEPARTMENTS,
  getCatalogUniverseStats,
  getKenyaCatalogItemById,
  searchKenyaCatalog500k,
} from './kenyaCatalog500k.ts';

test('catalog universe exceeds 500,000 authentic Kenyan items across all 20 departments', () => {
  const stats = getCatalogUniverseStats();
  assert.ok(stats.total >= 500_000, `Expected >= 500,000 items, got ${stats.total}`);
  assert.equal(CATALOG_DEPARTMENTS.length, 20);
  assert.equal(FIFTEEN_DEPARTMENTS, CATALOG_DEPARTMENTS);
  for (const dept of CATALOG_DEPARTMENTS) {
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

test('searchKenyaCatalog500k returns authentic items with specs across Transport, Food, Groceries, Services, ISPs, Energy, Agrovet, and Pharmacy', () => {
  const trv = searchKenyaCatalog500k({ q: 'Nairobi Mombasa', department: 'Travelling & Transport', limit: 5 });
  assert.ok(trv.items.length > 0);
  assert.ok((trv.items[0].specs || '').length > 0);

  const food = searchKenyaCatalog500k({ q: 'Choma', department: 'Food', limit: 5 });
  assert.ok(food.items.length > 0);

  const groc = searchKenyaCatalog500k({ q: 'Eggs', department: 'Groceries', limit: 5 });
  assert.ok(groc.items.length > 0);

  const srv = searchKenyaCatalog500k({ q: 'Salon', department: 'Services', limit: 5 });
  assert.ok(srv.items.length > 0);

  const ispFiber = searchKenyaCatalog500k({ q: 'Fiber', department: 'ISPs', limit: 5 });
  assert.ok(ispFiber.items.length > 0, 'Expected Fiber matches in ISPs department');
  const ispHotspot = searchKenyaCatalog500k({ q: 'Hotspot', department: 'ISPs', limit: 5 });
  assert.ok(ispHotspot.items.length > 0, 'Expected Hotspot matches in ISPs department');

  const engPetrol = searchKenyaCatalog500k({ q: 'Petrol', department: 'Energy', limit: 5 });
  assert.ok(engPetrol.items.length > 0, 'Expected Petrol matches in Energy department');
  const engSolar = searchKenyaCatalog500k({ q: 'Solar', department: 'Energy', limit: 5 });
  assert.ok(engSolar.items.length > 0, 'Expected Solar matches in Energy department');

  const whsBale = searchKenyaCatalog500k({ q: 'Maize Meal', department: 'Wholesalers & Distributors', limit: 5 });
  assert.ok(whsBale.items.length > 0, 'Expected Maize Meal wholesale matches');

  const agro = searchKenyaCatalog500k({ q: 'DAP', department: 'Agrovet & Farm', limit: 5 });
  assert.ok(agro.items.length > 0, 'Expected DAP fertilizer matches in Agrovet & Farm department');

  const pharm = searchKenyaCatalog500k({ q: 'Paracetamol', department: 'Pharmacy & Chemists', limit: 5 });
  assert.ok(pharm.items.length > 0, 'Expected Paracetamol matches in Pharmacy & Chemists department');

  const hydrated = getKenyaCatalogItemById(trv.items[0].id);
  assert.ok(hydrated);
  assert.equal(hydrated.id, trv.items[0].id);
});

