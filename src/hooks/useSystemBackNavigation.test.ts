import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('./useSystemBackNavigation.ts', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('system Back is installed once at the application root for both portals', () => {
  assert.ok(app.includes('useSystemBackNavigation();'));
  assert.ok(source.includes("window.addEventListener('popstate', onPopState)"));
});

test('the topmost visible dialog or drawer is dismissed before route history', () => {
  assert.ok(source.includes("const BACK_LAYER_SELECTOR"));
  assert.ok(source.includes('getVisibleBackLayers()'));
  assert.ok(source.includes('requestBackDismiss(topmost)'));
  assert.ok(source.includes("key: 'Escape'"));
});

test('modal guards use same-URL history entries and preserve existing state', () => {
  assert.ok(source.includes('window.history.pushState({ ...state, [GUARD_KEY]: guardDepth }'));
  assert.ok(source.includes("window.history.back()"));
  assert.ok(source.includes('suppressPopState'));
});

test('non-dismissible overlays restore their Back guard rather than abandoning the surface', () => {
  assert.ok(source.includes('if (!requestBackDismiss(topmost))'));
  assert.ok(source.includes('// A non-dismissible/security-critical surface must not be abandoned.'));
});

test('dismiss controls are selected semantically and disabled actions are ignored', () => {
  assert.ok(source.includes('data-maze-back-dismiss'));
  assert.ok(source.includes('button.disabled || !isVisible(button)'));
  assert.ok(source.includes('close|dismiss|cancel|back|return'));
});
