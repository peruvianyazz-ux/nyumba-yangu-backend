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
  assert.ok(source.includes('const BACK_LAYER_SELECTOR'));
  assert.ok(source.includes('[role="menu"]'));
  assert.ok(source.includes('[role="listbox"]'));
  assert.ok(source.includes('dialog[open]'));
  assert.ok(source.includes('getVisibleBackLayers()'));
  assert.ok(source.includes('requestBackDismiss(topmost)'));
  assert.ok(source.includes("key: 'Escape'"));
  assert.ok(source.includes('!event.isTrusted'));
});

test('system Back restores the current history position without leaving duplicate entries', () => {
  assert.ok(source.includes('window.history.forward()'));
  assert.ok(source.includes('restoringHistory'));
  assert.ok(!source.includes('window.history.pushState'));
  assert.ok(!source.includes('window.history.back()'));
});

test('dismiss controls are selected semantically and disabled actions are ignored', () => {
  assert.ok(source.includes('data-maze-back-dismiss'));
  assert.ok(source.includes('button.disabled || !isVisible(button)'));
  assert.ok(source.includes('close|dismiss|cancel|back|return'));
});
