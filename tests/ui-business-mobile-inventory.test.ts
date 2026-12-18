import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const businessApp = fs.readFileSync(
  new URL('../src/components/BusinessApp.tsx', import.meta.url),
  'utf8'
);

test('mobile inventory SKU details are collapsed by default and remain expandable', () => {
  const mobileStart = businessApp.indexOf('/* Mobile Stacked Inventory Cards (< 768px) */');
  const desktopStart = businessApp.indexOf('/* Desktop Inventory Table (>= 768px) */', mobileStart);
  assert.notEqual(mobileStart, -1, 'mobile SKU card section exists');
  assert.ok(desktopStart > mobileStart, 'desktop SKU table remains a separate responsive view');
  const mobileCards = businessApp.slice(mobileStart, desktopStart);
  assert.match(mobileCards, /expandedMobileSkuIds\\[row\\.id\\] && \\(/);
  assert.match(mobileCards, /aria-expanded=\\{Boolean\\(expandedMobileSkuIds/);
  assert.match(mobileCards, /aria-controls=/);
  assert.match(mobileCards, /Show SKU details/);
  assert.match(mobileCards, /Hide SKU details/);
  assert.match(mobileCards, /handleSaveSingleSku\\(row\\.id\\)/);
});

test('new mobile SKU drafts open their detail editor so the creation flow remains usable', () => {
  assert.match(businessApp, /setExpandedMobileSkuIds/);
  assert.match(businessApp, /\\[newId\\]: true/);
});
