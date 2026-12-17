import assert from 'node:assert/strict';
import test from 'node:test';
import {
  initializeMazeUiPreferences,
  readMazeUiPreferences,
  saveMazeUiPreferences,
  subscribeMazeUiPreferences,
} from './uiPreferences.ts';

test('UI preferences persist, follow system theme, and synchronize across tabs safely', () => {
  const storageValues = new Map<string, string>();
  const windowListeners = new Map<string, EventListener>();
  const mediaListeners = new Map<string, (event: MediaQueryListEvent) => void>();
  let systemPrefersDark = true;

  const storage = {
    get length() { return storageValues.size; },
    clear: () => storageValues.clear(),
    getItem: (key: string) => storageValues.get(key) ?? null,
    key: (index: number) => [...storageValues.keys()][index] ?? null,
    removeItem: (key: string) => storageValues.delete(key),
    setItem: (key: string, value: string) => storageValues.set(key, value),
  } as Storage;

  const systemQuery = {
    get matches() { return systemPrefersDark; },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (type: string, listener: (event: MediaQueryListEvent) => void) => {
      mediaListeners.set(type, listener);
    },
    removeEventListener: (type: string) => mediaListeners.delete(type),
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;

  const fakeWindow = {
    localStorage: storage,
    matchMedia: () => systemQuery,
    addEventListener: (type: string, listener: EventListener) => windowListeners.set(type, listener),
  } as unknown as Window;

  const root = {
    dataset: {} as DOMStringMap,
    lang: '',
    style: { colorScheme: '' },
  } as unknown as HTMLElement;
  const fakeDocument = { documentElement: root } as Document;

  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument });

  try {
    assert.deepEqual(readMazeUiPreferences(), { theme: 'light', language: 'en' });

    // Restricted webviews may not implement matchMedia; startup must still work.
    Object.defineProperty(fakeWindow, 'matchMedia', { configurable: true, value: undefined });
    assert.doesNotThrow(() => initializeMazeUiPreferences());
    assert.equal(root.dataset.mazeTheme, 'light');
    assert.equal(root.dataset.theme, 'light');

    Object.defineProperty(fakeWindow, 'matchMedia', { configurable: true, value: () => systemQuery });
    initializeMazeUiPreferences();
    assert.equal(root.dataset.mazeTheme, 'light');
    assert.equal(root.dataset.theme, 'light');
    assert.equal(root.lang, 'en');
    assert.equal(root.style.colorScheme, 'light');

    let notifications = 0;
    const unsubscribe = subscribeMazeUiPreferences(() => { notifications += 1; });
    const saved = saveMazeUiPreferences({ theme: 'dark', language: 'sw' });
    assert.deepEqual(saved, { theme: 'dark', language: 'sw' });
    assert.equal(storage.getItem('maze_ui_preferences_v1'), JSON.stringify(saved));
    assert.equal(root.dataset.mazeTheme, 'dark');
    assert.equal(root.dataset.theme, 'dark');
    assert.equal(root.lang, 'sw');
    assert.equal(notifications, 1);

    // An update from another tab invalidates the local cache and refreshes the document.
    const externalValue = JSON.stringify({ theme: 'light', language: 'en' });
    storage.setItem('maze_ui_preferences_v1', externalValue);
    const storageListener = windowListeners.get('storage');
    assert.ok(storageListener);
    storageListener({
      type: 'storage',
      key: 'maze_ui_preferences_v1',
      newValue: externalValue,
      storageArea: storage,
    } as StorageEvent);
    assert.deepEqual(readMazeUiPreferences(), { theme: 'light', language: 'en' });
    assert.equal(root.dataset.mazeTheme, 'light');
    assert.equal(root.dataset.theme, 'light');
    assert.equal(notifications, 2);

    // Device theme changes apply only when the saved preference is "system".
    saveMazeUiPreferences({ theme: 'system' });
    assert.equal(root.dataset.mazeTheme, 'dark');
    assert.equal(root.dataset.theme, 'dark');
    systemPrefersDark = false;
    mediaListeners.get('change')?.({ matches: false } as MediaQueryListEvent);
    assert.equal(root.dataset.mazeTheme, 'light');
    assert.equal(root.dataset.theme, 'light');

    // Invalid stored values are safely normalized to supported preferences (light default).
    const invalidValue = JSON.stringify({ theme: 'neon', language: 'fr' });
    storage.setItem('maze_ui_preferences_v1', invalidValue);
    storageListener({
      type: 'storage',
      key: 'maze_ui_preferences_v1',
      newValue: invalidValue,
      storageArea: storage,
    } as StorageEvent);
    assert.deepEqual(readMazeUiPreferences(), { theme: 'light', language: 'en' });
    assert.equal(root.lang, 'en');

    saveMazeUiPreferences({ theme: 'system' });
    assert.equal(root.dataset.mazeTheme, 'light');
    assert.equal(root.dataset.theme, 'light');

    unsubscribe();
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalDocument) Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
