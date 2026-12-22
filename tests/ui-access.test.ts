import assert from 'node:assert/strict';
import test from 'node:test';
import { CANONICAL_ROLE_PERMISSIONS } from '../src/shared/orgRbac/permissions.ts';
import { UI_PERMISSIONS, canUse, type UiSurface } from '../src/shared/orgRbac/uiAccess.ts';

const visible = (perms: readonly string[] | null) =>
  (Object.keys(UI_PERMISSIONS) as UiSurface[]).filter((s) => canUse(perms, UI_PERMISSIONS[s])).sort();
const ALL = (Object.keys(UI_PERMISSIONS) as UiSurface[]).sort();

test('unknown or empty permissions keep the existing behaviour', () => {
  assert.deepEqual(visible(null), ALL);
  assert.deepEqual(visible([]), ALL);
});

test('each role sees only its surfaces', () => {
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.owner), ALL);
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.manager), ['market', 'roles', 'staff', 'summary']);
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.cashier), []);
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.accountant), ['summary']);
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.auditor), ['summary']);
});
