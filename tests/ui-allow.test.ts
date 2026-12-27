import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { holdsNeed } from '../src/components/Allow.tsx';
import { CANONICAL_PERMISSION_KEYS, CANONICAL_ROLE_PERMISSIONS } from '../src/shared/orgRbac/permissions.ts';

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

test('a read-only person gets no write controls, even for routes that only need reports.view', () => {
  const as = (keys: readonly string[]) => (key: string) => keys.includes(key);
  const auditor = as(CANONICAL_ROLE_PERMISSIONS.auditor);
  assert.equal(holdsNeed(auditor, 'reports.view'), false);
  assert.equal(holdsNeed(auditor, 'sync.read'), true);
  assert.equal(holdsNeed(as(CANONICAL_ROLE_PERMISSIONS.accountant), 'reports.view'), true);
  assert.equal(holdsNeed(as(CANONICAL_ROLE_PERMISSIONS.accountant), 'branches.manage'), false);
});

test('the business screen provides permissions to every gate inside it', () => {
  const app = readFileSync(join(root, 'BusinessApp.tsx'), 'utf8');
  const open = app.indexOf('<PermissionContext.Provider value={can}>');
  const close = app.lastIndexOf('</PermissionContext.Provider>');
  assert.ok(open > 0 && close > open);
  for (const match of app.matchAll(/<Allow need=/g)) assert.ok(match.index > open && match.index < close);
});
