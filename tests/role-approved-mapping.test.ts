import assert from 'node:assert/strict';
import test from 'node:test';
import { ADMIN_ROLES, CORE_ROLES } from '../src/shared/orgRegistry/roles.ts';
import { PERMISSION_KEYS } from '../src/shared/orgRegistry/permissions.ts';

// Pins the owner-approved mapping (docs/maze/ROLE_DECISIONS.md, 21 Dec 2026). A later edit that grants
// one of these back must fail here and be approved again.
const core = (id: string) => {
  const r = CORE_ROLES.find((x) => x.id === id);
  assert.ok(r, `core role ${id} exists`);
  return r;
};

test('the core job-role catalogue is 12 roles; HR is an administrative role, not a core job role', () => {
  assert.equal(CORE_ROLES.length, 12);
  assert.equal(CORE_ROLES.some((r) => r.id === 'hr_manager'), false);
  assert.deepEqual(ADMIN_ROLES.map((r) => r.id), ['hr_manager']);
});

test('no role uses PIN authentication', () => {
  for (const r of [...CORE_ROLES, ...ADMIN_ROLES]) assert.notEqual(r.auth, 'pin' as never, r.id);
});

test('the approved corrections hold', () => {
  assert.equal(core('operations_manager').permissions.includes('sales.discount'), false, 'no unrestricted discount for ops manager');
  assert.equal(core('branch_manager').permissions.includes('sales.void'), false, 'no unrestricted void for branch manager');
  assert.equal(core('procurement').permissions.includes('purchases.create'), false, 'procurement uses po_create, not purchases.create');
  assert.equal(core('accountant').permissions.includes('payables.settle'), false, 'accountant does not settle payments by default');
  assert.equal(core('customer_service').permissions.includes('finance.margin_view'), false, 'customer service sees no finance');
  assert.equal(core('cashier').permissions.includes('sales.void'), false, 'cashier cannot void');
  assert.deepEqual([...core('supervisor').permissions].sort(), ['approvals.authorize', 'shifts.manage'].sort());
  assert.equal(core('it_admin').permissions.includes('staff.manage'), false, 'IT does not manage employment');
  assert.equal(core('it_admin').permissions.includes('sync.write'), false, 'IT cannot push broad business sync data');
  assert.equal(core('it_admin').permissions.includes('sync.read'), false, 'IT cannot inspect broad sync jobs');
  assert.equal(core('it_admin').permissions.includes('devices.read'), true, 'IT can inspect registered devices');
  assert.equal(core('it_admin').permissions.includes('devices.register'), true, 'IT can register approved devices');
  assert.equal(core('it_admin').permissions.includes('devices.revoke'), true, 'IT can revoke a compromised device');
  assert.equal(core('it_admin').permissions.includes('sync.diagnostics'), true, 'IT can inspect aggregate sync health');
  assert.equal(core('it_admin').permissions.includes('security.monitor'), true, 'IT can inspect staff security events');
  assert.equal(core('it_admin').permissions.includes('integrations.health'), true, 'IT can inspect integration readiness without secrets');
  assert.equal(core('owner').permissions.includes('migration.write'), false, 'owner has no platform administration');
  assert.equal(core('owner').permissions.includes('admin.catalog'), false, 'owner has no platform administration');
});

test('every key in every bundle is in the registry, and the approved new keys exist', () => {
  for (const r of [...CORE_ROLES, ...ADMIN_ROLES]) for (const k of r.permissions) assert.ok(PERMISSION_KEYS.has(k), `${r.id}: ${k}`);
  for (const k of ['people.add_employee', 'people.add_contractor', 'people.assign_roles', 'people.terminate', 'contracts.manage', 'payables.settle',
    'approvals.authorize', 'customers.manage', 'agrovet.dispense', 'vet.service', 'compliance.certify', 'scope.manage', 'devices.read', 'devices.register', 'devices.revoke', 'sync.diagnostics', 'security.monitor', 'integrations.health']) {
    assert.ok(PERMISSION_KEYS.has(k), k);
  }
  assert.equal(PERMISSION_KEYS.has('approvals.override_pin'), false, 'renamed to approvals.authorize');
});
