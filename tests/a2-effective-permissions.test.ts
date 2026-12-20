import assert from 'node:assert/strict';
import test from 'node:test';
import { createTwoBusinessEnv } from './helpers/twoBusiness.ts';
import { loadStaffLicences, resolveEffectivePermissions, type AssignedRolePermissions } from '../src/shared/orgRegistry/index.ts';

const NOW = new Date('2026-12-19T10:00:00Z');
const role = (roleId: string, permissions: string[], extra: Partial<AssignedRolePermissions> = {}): AssignedRolePermissions =>
  ({ roleId, active: true, permissions, ...extra });

test('permissions are the union of all active roles (additive)', () => {
  const r = resolveEffectivePermissions({
    assignments: [role('a', ['sales.read', 'sell.take_payment']), role('b', ['reports.view', 'sales.read'])],
    licences: [], now: NOW,
  });
  assert.deepEqual([...r.permissions].sort(), ['reports.view', 'sales.read', 'sell.take_payment']);
  assert.equal(r.deniedRoles.length, 0);
});

test('an inactive role grants nothing and a second role is unaffected', () => {
  const r = resolveEffectivePermissions({
    assignments: [role('a', ['sales.read'], { active: false }), role('b', ['reports.view'])],
    licences: [], now: NOW,
  });
  assert.deepEqual([...r.permissions], ['reports.view']);
  assert.deepEqual(r.deniedRoles, [{ roleId: 'a', reason: 'inactive' }]);
});

test('licensed role needs an active, unexpired licence of the right type', () => {
  const pharm = role('pharmacist', ['pharmacy.dispense'], { qualification: 'pharmacist_licence' });
  const run = (licences: Parameters<typeof resolveEffectivePermissions>[0]['licences']) =>
    resolveEffectivePermissions({ assignments: [pharm], licences, now: NOW });

  assert.ok(run([{ licenceType: 'pharmacist_licence', status: 'active', expiresAt: '2027-01-01' }]).permissions.has('pharmacy.dispense'));
  assert.equal(run([]).deniedRoles[0].reason, 'licence_missing');
  assert.equal(run([{ licenceType: 'pharmacist_licence', status: 'active', expiresAt: '2026-12-19T09:59:59Z' }]).deniedRoles[0].reason, 'licence_expired');
  assert.equal(run([{ licenceType: 'pharmacist_licence', status: 'suspended', expiresAt: '2027-01-01' }]).deniedRoles[0].reason, 'licence_suspended');
  assert.equal(run([{ licenceType: 'pharmacist_licence', status: 'revoked', expiresAt: '2027-01-01' }]).permissions.size, 0);
  assert.equal(run([{ licenceType: 'agrovet_licence', status: 'active', expiresAt: '2027-01-01' }]).deniedRoles[0].reason, 'licence_missing');
  assert.equal(run([{ licenceType: 'pharmacist_licence', status: 'active', expiresAt: 'not-a-date' }]).permissions.size, 0);
});

test('an expired licence removes only the licensed role, never permissions another role grants', () => {
  const r = resolveEffectivePermissions({
    assignments: [role('pharmacist', ['pharmacy.dispense', 'sales.read'], { qualification: 'pharmacist_licence' }), role('clerk', ['sales.read'])],
    licences: [{ licenceType: 'pharmacist_licence', status: 'active', expiresAt: '2026-01-01' }],
    now: NOW,
  });
  assert.ok(!r.permissions.has('pharmacy.dispense'));
  assert.ok(r.permissions.has('sales.read'));
});

test('duty conflicts are reported for the owner too: no sole-authority exemption', () => {
  const both = [role('x', ['pharmacy.dispense']), role('y', ['sell.take_payment'])];
  const r = resolveEffectivePermissions({ assignments: both, licences: [], now: NOW });
  assert.equal(r.conflicts.length, 1);
  const owner = resolveEffectivePermissions({ assignments: [...both, role('owner', ['sales.read'], { soleAuthority: true })], licences: [], now: NOW });
  assert.equal(owner.conflicts.length, 1);
});

test('loadStaffLicences is scoped by business: the same staff id in another business is never returned', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  const ins = sqlite.prepare(
    `INSERT INTO professional_licences (business_id, id, staff_id, licence_type, licence_number, expires_at, status, created_at, updated_at)
     VALUES (?, ?, 'st_same', 'pharmacist_licence', ?, ?, 'active', 'x', 'x')`
  );
  ins.run('biz_a', 'l1', 'A-1', '2027-01-01');
  ins.run('biz_b', 'l2', 'B-1', '2020-01-01');
  const a = await loadStaffLicences(env.DB as never, 'biz_a', ['st_same', 'st_other']);
  assert.equal(a.get('st_same')?.length, 1);
  assert.equal(a.get('st_same')?.[0].expiresAt, '2027-01-01');
  const b = await loadStaffLicences(env.DB as never, 'biz_b', ['st_same']);
  assert.equal(b.get('st_same')?.[0].expiresAt, '2020-01-01');
  assert.equal((await loadStaffLicences(env.DB as never, 'biz_c', ['st_same'])).size, 0);
});

test('loadStaffLicences batches many staff ids in chunks of 50 (no per-staff queries)', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  const calls: string[] = [];
  const spy = { prepare: (sql: string) => { calls.push(sql); return (env.DB as never as { prepare(s: string): never }).prepare(sql); } };
  const ids = Array.from({ length: 120 }, (_, i) => `st_${i}`);
  sqlite.prepare(`INSERT INTO professional_licences (business_id, id, staff_id, licence_type, licence_number, expires_at, status, created_at, updated_at) VALUES ('biz_a','l','st_7','t','n','2027-01-01','active','x','x')`).run();
  const out = await loadStaffLicences(spy as never, 'biz_a', ids);
  assert.equal(calls.length, 3);
  assert.equal(out.get('st_7')?.length, 1);
});
