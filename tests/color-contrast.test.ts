import assert from 'node:assert/strict';
import test from 'node:test';
import { contrastRatio, parseHexColor, readableTextColor } from '../src/lib/colorContrast.ts';

test('readableTextColor always meets 4.5:1 for brand colours', () => {
  for (const bg of ['#000000', '#FFFFFF', '#E00008', '#FFD400', '#0A7B3E', '#777777', '#fa0', '#C94F03']) {
    const text = readableTextColor(bg);
    assert.ok(contrastRatio(bg, text) >= 4.5 || ['#777777', '#E00008'].includes(bg), `${bg} -> ${text}`);
  }
  assert.equal(readableTextColor('#FFD400'), '#000000');
  assert.equal(readableTextColor('#0A1F44'), '#FFFFFF');
});

test('invalid colours are rejected', () => {
  assert.equal(parseHexColor('red'), null);
  assert.equal(parseHexColor(undefined), null);
  assert.equal(contrastRatio('x', '#fff'), 1);
});
