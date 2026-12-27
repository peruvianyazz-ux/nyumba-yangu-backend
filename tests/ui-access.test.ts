import assert from 'node:assert/strict';
import test from 'node:test';
import { CANONICAL_ROLE_PERMISSIONS } from '../src/shared/orgRbac/permissions.ts';
import { QUICK_ACTION_PERMISSIONS, UI_PERMISSIONS, canUse, type UiSurface } from '../src/shared/orgRbac/uiAccess.ts';

const visible = (perms: readonly string[] | null) =>
  (Object.keys(UI_PERMISSIONS) as UiSurface[]).filter((s) => canUse(perms, UI_PERMISSIONS[s])).sort();
const ALL = (Object.keys(UI_PERMISSIONS) as UiSurface[]).sort();

test('unknown or empty permissions fail closed', () => {
  assert.deepEqual(visible(null), []);
  assert.deepEqual(visible([]), []);
});

test('each role sees only its mapped primary workspaces and controls', () => {
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.owner), ALL);
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.manager), [
    'b2bInbox', 'erp', 'inventory', 'market', 'purchases', 'roles', 'sales', 'staff', 'summary',
  ]);
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.cashier), ['sales']);
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.accountant), ['erp', 'purchases', 'sales', 'summary']);
  assert.deepEqual(visible(CANONICAL_ROLE_PERMISSIONS.auditor), ['erp', 'sales', 'summary']);
});

test('permission keys must match exactly', () => {
  assert.equal(canUse(['sales.read'], 'settings.api_credentials'), false);
  assert.equal(canUse(['settings.api_credentials'], 'settings.api_credentials'), true);
});

test('quick actions need both the workspace and the action permission', () => {
  const allowed = (perms: readonly string[]) =>
    Object.entries(QUICK_ACTION_PERMISSIONS)
      .filter(([, keys]) => keys.every((key) => canUse(perms, key)))
      .map(([kind]) => kind);
  assert.deepEqual(allowed([]), []);
  assert.deepEqual(allowed(CANONICAL_ROLE_PERMISSIONS.auditor), ['hardware_erp_desk', 'export_pdf']);
  assert.ok(allowed(CANONICAL_ROLE_PERMISSIONS.cashier).includes('pos_checkout'));
  assert.ok(!allowed(CANONICAL_ROLE_PERMISSIONS.cashier).includes('quick_sku'));
});
