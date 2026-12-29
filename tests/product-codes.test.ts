import test from 'node:test';
import assert from 'node:assert/strict';
import { assignProductCodes, nextProductCode } from '../src/shared/productCodes.ts';

const item = (id: string, name: string, sku_code: string) => ({ id, name, sku_code });

test('every business type numbers with its own prefix', () => {
  assert.equal(nextProductCode('Services', []), 'SRV-001');
  assert.equal(nextProductCode('Services', ['SKU-009', 'SRV-004']), 'SRV-005');
  assert.equal(nextProductCode('Shopping', ['SKU-002']), 'SKU-003');
});

test('old app-made codes are renumbered, oldest first, and the old code is remembered', () => {
  const list = [
    item('c', 'Beard Fade', 'BEARD-FADE'),
    item('b', 'Braids', 'SKU-002'),
    item('a', 'Wash', ''),
  ];
  assignProductCodes(list, 'Services');
  assert.deepEqual(list.map((p) => p.sku_code), ['SRV-003', 'SRV-002', 'SRV-001']);
  assert.equal((list[1] as { previous_code?: string }).previous_code, 'SKU-002');
});

test('typed codes are kept, repeats are not, and a second run changes nothing', () => {
  const list = [
    item('c', 'Unga 2kg', 'sku-001'),
    item('b', 'Sugar', 'SKU-001'),
    item('a', 'Rice', 'MY-RICE-5'),
  ];
  assert.equal(assignProductCodes(list, 'Shopping').length, 1);
  assert.deepEqual(list.map((p) => p.sku_code), ['SKU-002', 'SKU-001', 'MY-RICE-5']);
  assert.equal(assignProductCodes(list, 'Shopping').length, 0);
});

test('a catalogue of 100,000 products is numbered quickly and without repeats', () => {
  const list = Array.from({ length: 100_000 }, (_, i) => item(`p${i}`, `Product ${i}`, ''));
  const started = Date.now();
  assignProductCodes(list, 'Shopping');
  assert.ok(Date.now() - started < 5000);
  assert.equal(new Set(list.map((p) => p.sku_code)).size, 100_000);
});
