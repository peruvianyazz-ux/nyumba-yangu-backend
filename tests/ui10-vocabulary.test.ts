import test from 'node:test';
import assert from 'node:assert/strict';
import { t, UI_VOCABULARY_EN } from '../src/lib/i18n';

const FORBIDDEN_EN_RE = /\b(Deni|Marikiti|Gikomba|Sokoni)\b/;

test('English vocabulary never contains Deni, Marikiti, Gikomba, or Sokoni', () => {
  for (const key of Object.keys(UI_VOCABULARY_EN) as Array<keyof typeof UI_VOCABULARY_EN>) {
    const val = t(key, 'en');
    assert.doesNotMatch(val, FORBIDDEN_EN_RE, `Key ${key} in English contains forbidden term: ${val}`);
  }
});

test('Swahili vocabulary returns Swahili wording when lang=sw', () => {
  assert.match(t('vocab.creditDebt', 'sw'), /Deni/);
  assert.match(t('vocab.wholesaleMarket', 'sw'), /Soko/);
  assert.match(t('vocab.market', 'sw'), /Soko/);
});
