import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  getCollapsibleBannerClassName,
  getMallHeaderLayoutClasses,
  MALL_HEADER_HEIGHT_CLASS,
  MALL_HEADER_MOTTO,
  MALL_HEADER_TITLE,
} from '../../lib/mallHeaderLayout.ts';

test('MallHeader layout height does not change between expanded and collapsed states', () => {
  const expanded = getMallHeaderLayoutClasses(false);
  const collapsed = getMallHeaderLayoutClasses(true);

  assert.equal(expanded.barClassName, collapsed.barClassName);
  assert.ok(expanded.barClassName.includes(MALL_HEADER_HEIGHT_CLASS));
  assert.ok(collapsed.barClassName.includes(MALL_HEADER_HEIGHT_CLASS));
  assert.ok(!collapsed.barClassName.includes('transition-[height]'));

  // Collapse uses transform/opacity rather than changing layout height
  assert.ok(expanded.brandBlockClassName.includes('translate-y-0'));
  assert.ok(collapsed.brandBlockClassName.includes('translate-y-[4px]'));
  assert.ok(expanded.mottoClassName.includes('opacity-100'));
  assert.ok(collapsed.mottoClassName.includes('opacity-0'));
  assert.ok(collapsed.mottoClassName.includes('motion-reduce:transition-none'));
});

test('MallHeader uses requested logo asset, title, motto, tokens and reduced motion', () => {
  assert.equal(MALL_HEADER_TITLE, 'Maze Mall');
  assert.equal(MALL_HEADER_MOTTO, 'Shop Smart. Live Better');

  const source = fs.readFileSync(new URL('./MallHeader.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes("import mazeLogo from '../../assets/brand/maze-m.png'"));
  assert.ok(source.includes('var(--maze-surface-muted)'));
  assert.ok(source.includes('var(--maze-text)'));
  assert.ok(source.includes('var(--maze-border)'));
  assert.ok(source.includes('motion-reduce:transition-none'));
  assert.ok(!/#[0-9A-Fa-f]{3,8}/.test(source), 'MallHeader must use design tokens, not hard-coded hex colours');
});

test('getCollapsibleBannerClassName collapses with transform and opacity and respects reduced motion', () => {
  const expanded = getCollapsibleBannerClassName(false);
  const collapsed = getCollapsibleBannerClassName(true);

  assert.ok(expanded.includes('opacity-100'));
  assert.ok(collapsed.includes('opacity-0'));
  assert.ok(collapsed.includes('scale-y-95'));
  assert.ok(collapsed.includes('motion-reduce:transition-none'));
});
