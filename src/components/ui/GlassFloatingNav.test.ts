import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function compositeRgba(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return [
    alpha * fg[0] + (1 - alpha) * bg[0],
    alpha * fg[1] + (1 - alpha) * bg[1],
    alpha * fg[2] + (1 - alpha) * bg[2],
  ];
}

function linearChannel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

test('GlassPanel and FloatingNav implement layering, sentinel, spacer, and reduced-transparency solids', () => {
  const glassSource = read('src/components/ui/GlassPanel.tsx');
  assert.match(glassSource, /export type GlassLevel = 1 \| 2 \| 3/);
  assert.match(glassSource, /maze-glass-l1/);
  assert.match(glassSource, /maze-glass-l2/);
  assert.match(glassSource, /maze-glass-l3/);
  assert.match(glassSource, /as\?: T/);

  const navSource = read('src/components/ui/FloatingNav.tsx');
  assert.match(navSource, /new IntersectionObserver/);
  assert.match(navSource, /h-\[8px\]/);
  assert.match(navSource, /data-floating-nav-sentinel/);
  assert.match(navSource, /data-floating-nav-spacer/);
  assert.match(navSource, /new ResizeObserver/);
  assert.equal(navSource.includes("addEventListener('scroll'"), false, 'must not attach per-frame scroll listeners');

  const css = read('src/index.css');
  assert.match(css, /--glass-bg-2:\s*rgba\(255,\s*255,\s*255,\s*0\.88\)/);
  assert.match(css, /--glass-bg-3:\s*rgba\(255,\s*255,\s*255,\s*0\.94\)/);
  assert.match(css, /--glass-blur-rest:\s*12px/);
  assert.match(css, /--glass-blur-scrolled:\s*24px/);
  assert.match(css, /\.maze-floating-nav\[data-scrolled="true"\]/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(css, /background-color:\s*var\(--surface-1\)\s*!important/);
});

test('FloatingNav text contrast meets >= 4.5:1 in both light and dark themes over both light and dark backgrounds', () => {
  const lightGlassBase: Rgb = [255, 255, 255];
  const darkGlassBase: Rgb = [14, 14, 16];
  const backdrops: Record<'light' | 'dark', Rgb> = {
    light: [255, 255, 255],
    dark: [0, 0, 0],
  };

  // Unscrolled FloatingNav uses level 2 (0.88 opacity); scrolled uses level 3 (0.94 opacity).
  const lightBarColors = ['#141414', '#4A4A4E', '#334155', '#0F172A', '#BE123C', '#0F5132'];
  for (const hex of lightBarColors) {
    for (const alpha of [0.88, 0.94]) {
      for (const [bgName, bgRgb] of Object.entries(backdrops)) {
        const bg = compositeRgba(lightGlassBase, alpha, bgRgb);
        const cr = contrastRatio(hexToRgb(hex), bg);
        assert.ok(
          cr >= 4.5,
          `Light theme ${hex} at alpha=${alpha} over ${bgName} backdrop has contrast ${cr.toFixed(2)}:1 (< 4.5:1)`
        );
      }
    }
  }

  const darkBarColors = ['#FFFFFF', '#D4D4D8', '#B4B4BA', '#FDA4AF', '#86EFAC'];
  for (const hex of darkBarColors) {
    for (const alpha of [0.88, 0.94]) {
      for (const [bgName, bgRgb] of Object.entries(backdrops)) {
        const bg = compositeRgba(darkGlassBase, alpha, bgRgb);
        const cr = contrastRatio(hexToRgb(hex), bg);
        assert.ok(
          cr >= 4.5,
          `Dark theme ${hex} at alpha=${alpha} over ${bgName} backdrop has contrast ${cr.toFixed(2)}:1 (< 4.5:1)`
        );
      }
    }
  }
});

test('Consumer and ERP shells mount FloatingNav and preserve every navigation item and aria-label', () => {
  const appSource = read('src/App.tsx');
  assert.match(appSource, /<FloatingNav\b/);
  assert.match(appSource, /aria-label="Primary navigation"/);
  assert.match(appSource, /aria-label="Primary sections"/);
  assert.match(appSource, /aria-label="Search Maze"/);
  assert.match(appSource, /aria-label="Open Mall"/);
  assert.match(appSource, /aria-label="Messages"/);
  assert.match(appSource, /aria-label="Install App"/);
  assert.match(appSource, /aria-label="Account Settings"/);
  for (const label of ['Calendar', 'Planner', 'Purchases', 'Finance', 'Mall', 'Business', 'More']) {
    assert.ok(appSource.includes(label), `Consumer nav item missing: ${label}`);
  }

  const businessSource = read('src/components/BusinessApp.tsx');
  assert.match(businessSource, /<FloatingNav\b/);
  assert.match(businessSource, /aria-label="Business navigation"/);
  assert.match(businessSource, /aria-label="Search Maze"/);
  assert.match(businessSource, /aria-label="Lock Counter to Cashier PIN"/);
  assert.match(businessSource, /aria-label="POS Sync"/);
  assert.match(businessSource, /aria-label="Messages"/);
  assert.match(businessSource, /SyncBadge/);
  assert.match(businessSource, /Household/);
});
