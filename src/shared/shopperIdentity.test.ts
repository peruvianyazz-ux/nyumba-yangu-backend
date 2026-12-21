import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeShopperPhone, validateShopperIdentity } from './shopperIdentity.ts';

describe('shopper identity', () => {
  it('normalises phone formats', () => {
    assert.equal(normalizeShopperPhone('+254 712 345 678'), '0712345678');
    assert.equal(normalizeShopperPhone('254112345678'), '0112345678');
    assert.equal(normalizeShopperPhone('712345678'), '0712345678');
  });
  it('accepts a real name and valid phone', () => {
    const r = validateShopperIdentity('  Wanjiku   Kamau ', '+254712345678');
    assert.deepEqual([r.ok, r.name, r.phone], [true, 'Wanjiku Kamau', '0712345678']);
  });
  it('rejects placeholder or missing names and bad phones', () => {
    assert.equal(validateShopperIdentity('', '0712345678').ok, false);
    assert.equal(validateShopperIdentity('Walk-in Shopper', '0712345678').ok, false);
    assert.equal(validateShopperIdentity('Guest', '0712345678').ok, false);
    assert.equal(validateShopperIdentity('12345', '0712345678').ok, false);
    assert.equal(validateShopperIdentity('Amina Hassan', '12345').ok, false);
    assert.equal(validateShopperIdentity('Amina Hassan', '0512345678').ok, false);
  });
});
