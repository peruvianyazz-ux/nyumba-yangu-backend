import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(tsx|jsx)$/.test(entry.name) && !/\.test\.(tsx|jsx)$/.test(entry.name) ? [path] : [];
  });
}

describe('app-wide custom dropdown policy', () => {
  it('keeps native select markup confined to the MazeSelect form-serialization primitive', () => {
    const root = join(process.cwd(), 'src');
    const offenders = sourceFiles(root).flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      if (relative(root, path) === 'components/MazeSelect.tsx') return [];
      return /<select(?=[\s>])/.test(source) ? [relative(root, path)] : [];
    });
    assert.deepEqual(offenders, [], `Native select controls remain: ${offenders.join(', ')}`);
  });

  it('does not leave native datalist popups or list attributes in application source', () => {
    const root = join(process.cwd(), 'src');
    const offenders = sourceFiles(root).flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      return /<datalist\b|<(?:input|select|textarea)\b[^>]*\blist\s*=/s.test(source) ? [relative(root, path)] : [];
    });
    assert.deepEqual(offenders, [], `Native datalist controls remain: ${offenders.join(', ')}`);
  });
});
