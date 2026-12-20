import assert from 'node:assert/strict';
import test from 'node:test';
import { checkOwnerCompanyPassword, ownerStaffId } from '../worker/modules/_shared/ownerSetup.ts';

test('owner company password needs 12+ characters with a letter and a digit', () => {
  assert.equal(checkOwnerCompanyPassword('Short1', 'OWN-ABC').ok, false);
  assert.equal(checkOwnerCompanyPassword('abcdefghijklmnop', 'OWN-ABC').ok, false);
  assert.equal(checkOwnerCompanyPassword('123456789012', 'OWN-ABC').ok, false);
  assert.equal(checkOwnerCompanyPassword('MazeOwner2026', 'OWN-ABC').ok, true);
});

test('owner company password rejects spaces, very long input and the company ID', () => {
  assert.deepEqual(checkOwnerCompanyPassword('Maze Owner 2026', 'OWN-ABC'), { ok: false, code: 'PASSWORD_HAS_SPACES', message: 'The password cannot contain spaces.' });
  assert.equal(checkOwnerCompanyPassword('a1'.repeat(65), 'OWN-ABC').ok, false);
  const withId = checkOwnerCompanyPassword('own-abc-2026xx', 'OWN-ABC');
  assert.equal(withId.ok, false);
  if (!withId.ok) assert.equal(withId.code, 'PASSWORD_CONTAINS_ID');
});

test('owner staff id is deterministic per business', () => {
  assert.equal(ownerStaffId('biz1'), 'owner_biz1');
  assert.equal(ownerStaffId('biz1'), ownerStaffId('biz1'));
  assert.notEqual(ownerStaffId('biz1'), ownerStaffId('biz2'));
});
