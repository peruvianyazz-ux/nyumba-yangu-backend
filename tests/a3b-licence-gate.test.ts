import assert from 'node:assert/strict';
import test from 'node:test';
import { LICENCE_GATE_ENABLED, gateAssignmentsByLicence, applyLicenceGate } from '../src/shared/orgRegistry/licenceGate.ts';
import { createTwoBusinessEnv } from './helpers/twoBusiness.ts';

const NOW = new Date('2026-12-20T10:00:00Z');
const qual = (roleId: string) => (roleId === 'pharmacist' ? 'pharmacist_licence' : 'none');
const a = (id: string, roleId: string, permissions: string[], active = true) => ({ id, role_id: roleId, active, permissions });

test('the licence gate ships OFF, so the guard path behaves as before', () => {
  assert.equal(LICENCE_GATE_ENABLED, false);
});

test('a licensed role with a current licence is kept', () => {
  const r = gateAssignmentsByLicence(
    [a('1', 'pharmacist', ['pharmacy.dispense'])],
    [{ licenceType: 'pharmacist_licence', status: 'active', expiresAt: '2027-06-01' }],
    NOW,
    qual
  );
  assert.equal(r.assignments.length, 1);
  assert.deepEqual(r.deniedRoleIds, []);
});

test('expired, suspended and missing licences remove only the licensed role', () => {
  const rows = [a('1', 'pharmacist', ['pharmacy.dispense']), a('2', 'cashier', ['sell.take_payment'])];
  const expired = gateAssignmentsByLicence(rows, [{ licenceType: 'pharmacist_licence', status: 'active', expiresAt: '2026-01-01' }], NOW, qual);
  const suspended = gateAssignmentsByLicence(rows, [{ licenceType: 'pharmacist_licence', status: 'suspended', expiresAt: '2027-01-01' }], NOW, qual);
  const missing = gateAssignmentsByLicence(rows, [], NOW, qual);
  for (const r of [expired, suspended, missing]) {
    assert.deepEqual(r.assignments.map((x) => x.role_id), ['cashier']);
    assert.deepEqual(r.deniedRoleIds, ['pharmacist']);
  }
});

test('the gate never adds permissions: an inactive role stays out and nothing new appears', () => {
  const rows = [a('1', 'cashier', ['sell.take_payment'], false)];
  const r = gateAssignmentsByLicence(rows, [], NOW, qual);
  assert.equal(r.assignments.length, 1);
  assert.equal(r.assignments[0].active, false);
});

test('a licence read that fails closes the licensed role (fail closed)', async () => {
  const brokenDb = { prepare() { throw new Error('no such table: professional_licences'); } };
  const r = await applyLicenceGate(brokenDb as never, 'biz_a', 'st_1', [a('1', 'pharmacist', ['pharmacy.dispense']), a('2', 'cashier', ['sell.take_payment'])], NOW, qual);
  assert.deepEqual(r.assignments.map((x) => x.role_id), ['cashier'], 'licensed role is removed when the read fails');
});

test('licences are read per business: a licence in another business does not count', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  sqlite.prepare(
    `INSERT INTO professional_licences (business_id, id, staff_id, licence_type, licence_number, expires_at, status, created_at, updated_at)
     VALUES ('biz_b', 'l9', 'st_1', 'pharmacist_licence', 'B-9', '2027-01-01', 'active', 'x', 'x')`
  ).run();
  const r = await applyLicenceGate(env.DB as never, 'biz_a', 'st_1', [a('1', 'pharmacist', ['pharmacy.dispense'])], NOW, qual);
  assert.deepEqual(r.assignments, [], 'biz_b licence must not satisfy biz_a');
  assert.deepEqual(r.deniedRoleIds, ['pharmacist']);
});
