import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

test('button labels are never split letter by letter', () => {
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/button/.test(selector!)) assert.doesNotMatch(body!, /overflow-wrap:\s*anywhere|word-break:\s*break-all/, selector);
  }
  assert.doesNotMatch(css, /button\.whitespace-nowrap/, 'whitespace-nowrap must work on buttons');
});
