import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const css = fs.readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');

function themeBlock(dark: boolean): string {
  const pattern = dark
    ? /html\[data-maze-theme="dark"\]\s*\{([\s\S]*?)\n\}/
    : /:root\s*\{([\s\S]*?)\n\}/;
  return css.match(pattern)?.[1] ?? '';
}

function token(block: string, name: string): string {
  const match = block.match(new RegExp('(?:^|\\n)\\s*--' + name + ':\\s*(#[0-9a-f]{6})\\s*;', 'i'));
  assert.ok(match, 'Missing or non-hex token --' + name);
  return match[1];
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

for (const dark of [false, true]) {
  test((dark ? 'dark' : 'light') + ' theme token contrast meets WCAG thresholds', () => {
    const block = themeBlock(dark);
    assert.ok(block.trim(), 'Theme token block was not found');
    const get = (name: string) => token(block, name);
    const surfaces = ['maze-canvas', 'maze-surface', 'maze-surface-muted']
      .map((name) => ({ name, color: get(name) }));
    const checks: Array<{ label: string; fg: string; bg: string; minimum: number }> = [];

    for (const surface of surfaces) {
      checks.push(
        { label: 'primary text on ' + surface.name, fg: get('maze-text'), bg: surface.color, minimum: 4.5 },
        { label: 'muted text on ' + surface.name, fg: get('maze-text-muted'), bg: surface.color, minimum: 4.5 },
        { label: 'button/accent ink on ' + surface.name, fg: get('maze-accent'), bg: surface.color, minimum: 4.5 },
        { label: 'border on ' + surface.name, fg: get('maze-border'), bg: surface.color, minimum: 3 },
      );
    }

    for (const name of ['maze-cat-red', 'maze-cat-blue', 'maze-cat-yellow', 'maze-cat-green',
      'maze-success', 'maze-warning', 'maze-danger', 'maze-info']) {
      for (const surface of surfaces) {
        checks.push({ label: name + ' icon/chip ink on ' + surface.name, fg: get(name), bg: surface.color, minimum: 3 });
      }
    }

    checks.push(
      { label: 'sent message text on sent bubble', fg: get('maze-msg-sent-text'), bg: get('maze-msg-sent-bg'), minimum: 4.5 },
      { label: 'received message text on received bubble', fg: get('maze-msg-received-text'), bg: get('maze-msg-received-bg'), minimum: 4.5 },
      { label: 'sent bubble boundary on card surface', fg: get('maze-msg-sent-bg'), bg: get('maze-surface'), minimum: 3 },
      { label: 'received bubble boundary on card surface', fg: get('maze-msg-received-bg'), bg: get('maze-surface'), minimum: 3 },
    );

    const failures = checks.flatMap(({ label, fg, bg, minimum }) => {
      const ratio = contrast(fg, bg);
      return ratio >= minimum ? [] : [label + ': ' + ratio.toFixed(2) + ':1; requires ' + minimum + ':1'];
    });
    assert.deepEqual(failures, [], failures.join('\n'));
  });
}
