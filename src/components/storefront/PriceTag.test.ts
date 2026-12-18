import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatKshFromMinor } from './PriceTag.tsx';

describe('formatKshFromMinor', () => {
  it('formats 0, 999, 1,000, 128,500, and 1,234,567 shillings from minor units', () => {
    assert.equal(formatKshFromMinor(0), 'KSh 0');
    assert.equal(formatKshFromMinor(99_900), 'KSh 999');
    assert.equal(formatKshFromMinor(100_000), 'KSh 1,000');
    assert.equal(formatKshFromMinor(12_850_000), 'KSh 128,500');
    assert.equal(formatKshFromMinor(123_456_700), 'KSh 1,234,567');
  });

  it('never returns NaN or undefined for invalid inputs', () => {
    for (const bad of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = formatKshFromMinor(bad);
      assert.equal(result, 'KSh 0');
      assert.ok(!result.includes('NaN'));
      assert.ok(!result.includes('undefined'));
    }
  });

  it('formats old-price minor units cleanly for strikethrough comparison', () => {
    const current = formatKshFromMinor(2_850_000);
    const old = formatKshFromMinor(3_200_000);
    assert.equal(current, 'KSh 28,500');
    assert.equal(old, 'KSh 32,000');
  });
});
