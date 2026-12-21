import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergeOrderCodes, parseOrderCodes, serializeOrderCodes, SAVED_ORDER_CODES_MAX } from './savedOrderCodes.ts';

describe('saved order codes', () => {
  it('round-trips through the compact format', () => {
    const list = [{ code: 'ORD-1', shop: 'Mama | Duka', createdAt: '2026-12-21T08:00:00.000Z' }];
    assert.deepEqual(parseOrderCodes(serializeOrderCodes(list)), [{ code: 'ORD-1', shop: 'Mama   Duka', createdAt: list[0].createdAt }]);
    assert.deepEqual(parseOrderCodes(null), []);
  });
  it('puts new codes first, removes duplicates and caps the list', () => {
    const old = Array.from({ length: SAVED_ORDER_CODES_MAX }, (_, i) => ({ code: `O${i}`, shop: 's', createdAt: 't' }));
    const merged = mergeOrderCodes(old, [{ code: 'NEW', shop: 's', createdAt: 't' }, { code: 'O3', shop: 's', createdAt: 't' }]);
    assert.equal(merged.length, SAVED_ORDER_CODES_MAX);
    assert.equal(merged[0].code, 'NEW');
    assert.equal(merged[1].code, 'O3');
    assert.equal(merged.filter((c) => c.code === 'O3').length, 1);
  });
});
