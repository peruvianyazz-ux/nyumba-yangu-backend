import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DICTIONARY,
  t,
  translateFromDictionary,
  UI_VOCABULARY_EN,
  type I18nDictionary,
  type I18nKey,
} from './i18n.ts';
import { saveMazeUiPreferences } from './uiPreferences.ts';

test('t() returns English and Kiswahili UI-10 strings and covers every key', () => {
  assert.equal(t('nav.mall', 'en'), 'Mall');
  assert.equal(t('nav.mall', 'sw'), 'Duka');
  assert.equal(t('store.addToBag', 'en'), 'Add to bag');
  assert.equal(t('store.addToBag', 'sw'), 'Ongeza kwenye kikapu');
  assert.equal(t('action.save', 'en'), 'Save');
  assert.equal(t('action.save', 'sw'), 'Hifadhi');

  const keys = Object.keys(UI_VOCABULARY_EN) as I18nKey[];
  assert.ok(keys.length > 0);
  for (const key of keys) {
    assert.ok(t(key, 'en').length > 0, `Expected non-empty English text for ${key}`);
    assert.ok(t(key, 'sw').length > 0, `Expected non-empty Swahili text for ${key}`);
  }
});

test('t() and translateFromDictionary() fall back to English when a Swahili key is missing or empty', () => {
  const partialDict: I18nDictionary<'greeting' | 'emptySw' | 'translated'> = {
    en: {
      greeting: 'Hello',
      emptySw: 'Fallback text',
      translated: 'Welcome',
    },
    sw: {
      emptySw: '',
      translated: 'Karibu',
    },
  };

  assert.equal(translateFromDictionary(partialDict, 'greeting', 'sw'), 'Hello');
  assert.equal(translateFromDictionary(partialDict, 'emptySw', 'sw'), 'Fallback text');
  assert.equal(translateFromDictionary(partialDict, 'translated', 'sw'), 'Karibu');

  // Verify live t() falls back to English if a Swahili dictionary key is removed.
  const originalSwMall = DICTIONARY.sw['nav.mall'];
  delete DICTIONARY.sw['nav.mall'];
  try {
    assert.equal(t('nav.mall', 'sw'), 'Mall');
  } finally {
    DICTIONARY.sw['nav.mall'] = originalSwMall;
  }
});

test('t() without explicit lang reads persisted language preference', () => {
  const storageValues = new Map<string, string>();
  const storage = {
    get length() { return storageValues.size; },
    clear: () => storageValues.clear(),
    getItem: (key: string) => storageValues.get(key) ?? null,
    key: (index: number) => [...storageValues.keys()][index] ?? null,
    removeItem: (key: string) => storageValues.delete(key),
    setItem: (key: string, value: string) => storageValues.set(key, value),
  } as Storage;

  const root = {
    dataset: {} as DOMStringMap,
    lang: '',
    style: { colorScheme: '' },
  } as unknown as HTMLElement;

  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: storage, addEventListener: () => undefined } as unknown as Window,
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { documentElement: root } as Document,
  });

  try {
    saveMazeUiPreferences({ language: 'sw' });
    assert.equal(t('store.checkout'), 'Lipa');
    saveMazeUiPreferences({ language: 'en' });
    assert.equal(t('store.checkout'), 'Checkout');
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalDocument) Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
