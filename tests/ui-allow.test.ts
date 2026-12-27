import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { CANONICAL_PERMISSION_KEYS } from '../src/shared/orgRbac/permissions.ts';

const root = 'src/components';
const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx'));

test('every <Allow need> names real permission keys', () => {
  const known = new Set<string>(CANONICAL_PERMISSION_KEYS);
  let gates = 0;
  for (const file of files) {
    for (const [, need] of readFileSync(join(root, file), 'utf8').matchAll(/<Allow(?: key=\{[^>]*?\})? need="([^"]*)"/g)) {
      gates += 1;
      for (const key of need.split(/[ |]/)) assert.ok(known.has(key), `${file}: ${key}`);
    }
  }
  assert.ok(gates > 500, `only ${gates} gates found`);
});
