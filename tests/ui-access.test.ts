import assert from 'node:assert/strict';
import test from 'node:test';
import { CANONICAL_ROLE_PERMISSIONS } from '../src/shared/orgRbac/permissions.ts';
import { ASSIGNABLE_ROLES } from '../src/shared/orgRbac/assignableRoles.ts';
import { QUICK_ACTION_PERMISSIONS, UI_PERMISSIONS, canOpenBusinessTab, canUse, type UiSurface } from '../src/shared/orgRbac/uiAccess.ts';

const visible = (role: string, perms: readonly string[] | null) =>
  (Object.keys(UI_PERMISSIONS) as UiSurface[]).filter((s) =>
    canUse(perms, UI_PERMISSIONS[s]) &&
    (s !== 'itAdmin' || canOpenBusinessTab(role, true, 'it_admin', (key) => canUse(perms, key)))
  ).sort();
const ALL = (Object.keys(UI_PERMISSIONS) as UiSurface[]).sort();
const IT_ADMIN_PERMISSIONS = ASSIGNABLE_ROLES.find((role) => role.id === 'it_admin')?.permissions || [];

test('unknown or empty permissions fail closed', () => {
  assert.deepEqual(visible('unknown', null), []);
  assert.deepEqual(visible('unknown', []), []);
});

test('each role sees only its mapped primary workspaces and controls', () => {
  assert.deepEqual(visible('owner', CANONICAL_ROLE_PERMISSIONS.owner), ALL);
  assert.equal(canUse(CANONICAL_ROLE_PERMISSIONS.owner, 'people.credential_reset'), true, 'owner retains credential reset authority');
  assert.deepEqual(visible('manager', CANONICAL_ROLE_PERMISSIONS.manager), [
    'b2bInbox', 'erp', 'inventory', 'market', 'purchases', 'sales', 'summary',
  ]);
  assert.deepEqual(visible('cashier', CANONICAL_ROLE_PERMISSIONS.cashier), ['sales']);
  assert.deepEqual(visible('accountant', CANONICAL_ROLE_PERMISSIONS.accountant), ['erp', 'purchases', 'sales', 'summary']);
  assert.deepEqual(visible('auditor', CANONICAL_ROLE_PERMISSIONS.auditor), ['erp', 'sales', 'summary']);
  assert.deepEqual(visible('it_admin', IT_ADMIN_PERMISSIONS), ['itAdmin']);
});

test('finance-only roles do not receive device inventory access', () => {
  assert.equal(canUse(CANONICAL_ROLE_PERMISSIONS.accountant, 'devices.read'), false);
  assert.equal(canUse(CANONICAL_ROLE_PERMISSIONS.auditor, 'devices.read'), false);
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
