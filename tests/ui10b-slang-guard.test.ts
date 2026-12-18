import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { t, UI_VOCABULARY_EN } from '../src/lib/i18n.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORBIDDEN_RE = /\b(Deni|Marikiti|Gikomba|Sokoni)\b/;

const EXPLICIT_EXCEPTIONS = new Set([
  // Comments only:
  'src/components/BusinessErpPanel.tsx:3194',
]);

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

test('user-visible UI, docs, and seed files contain no Deni, Marikiti, Gikomba, or Sokoni outside explicit exceptions', () => {
  const targets = [
    ...walkTsFiles(path.join(ROOT, 'src', 'components')),
    path.join(ROOT, 'src', 'shared', 'appDocumentation.ts'),
    path.join(ROOT, 'src', 'shared', 'kenyaCatalog500k.ts'),
    path.join(ROOT, 'src', 'shared', 'pitchSeedData.ts'),
    path.join(ROOT, 'src', 'shared', 'businessVerticals.ts'),
    path.join(ROOT, 'src', 'lib', 'erpExports.ts'),
    path.join(ROOT, 'src', 'shared', 'syncCore.ts'),
  ];

  const violations: string[] = [];
  for (const file of targets) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const ref = `${rel}:${idx + 1}`;
      if (EXPLICIT_EXCEPTIONS.has(ref)) return;
      if (line.trim().startsWith('//') || line.trim().startsWith('/*') || line.trim().startsWith('{/*')) return;
      if (FORBIDDEN_RE.test(line)) {
        violations.push(`${ref}: ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(violations, [], `Unexpected slang in user-visible files:\n${violations.join('\n')}`);
});

test('i18n vocabulary hides Deni/Marikiti/Gikomba/Sokoni in English and shows Swahili only when lang=sw', () => {
  for (const key of Object.keys(UI_VOCABULARY_EN) as Array<keyof typeof UI_VOCABULARY_EN>) {
    assert.doesNotMatch(t(key, 'en'), FORBIDDEN_RE, `English key ${key} must not contain slang`);
  }
  assert.match(t('vocab.creditDebt', 'sw'), /Deni/);
  assert.match(t('vocab.wholesaleMarket', 'sw'), /Marikiti/);
  assert.match(t('vocab.market', 'sw'), /Soko/);
});
