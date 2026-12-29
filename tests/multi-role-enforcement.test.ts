import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkCandidateAssignment,
  resolveScopedPermissions,
  scopesOverlap,
  type ScopedRoleGrant,
} from '../src/shared/orgRegistry/multiRole.ts';

const NOW = new Date('2026-12-21T10:00:00Z');
const BR1 = { scopeType: 'branch' as const, scopeId: 'br_1' };
const BR2 = { scopeType: 'branch' as const, scopeId: 'br_2' };
const BUSINESS = { scopeType: 'business' as const, scopeId: 'biz_1' };
const ENTITY1 = { scopeType: 'entity' as const, scopeId: 'ent_1' };
const ENTITY2 = { scopeType: 'entity' as const, scopeId: 'ent_2' };

function grant(
  assignmentId: string,
  roleId: string,
  permissions: string[],
  scope: { scopeType: ScopedRoleGrant['scope']['scopeType']; scopeId: string },
  extra: Partial<ScopedRoleGrant> = {}
): ScopedRoleGrant {
  return { assignmentId, roleId, active: true, status: 'active', permissions, scope, ...extra };
}

test('permissions apply only within the scope they were granted for', () => {
  const grants = [
    grant('a1', 'cashier', ['sell.take_payment'], BR1),
    grant('a2', 'supervisor', ['shifts.manage'], BR2),
  ];
  const r = resolveScopedPermissions({ grants, licences: [], scope: BR1, now: NOW });
  assert.deepEqual([...r.permissions].sort(), ['sell.take_payment']);
});

test('an expired assignment grants nothing and needs no manual step', () => {
  const grants = [
    grant('a1', 'cashier', ['sell.take_payment'], BR1, { expiresAt: '2026-12-20T00:00:00Z' }),
    grant('a2', 'supervisor', ['shifts.manage'], BR1, { expiresAt: '2026-12-31T00:00:00Z' }),
  ];
  const r = resolveScopedPermissions({ grants, licences: [], scope: BR1, now: NOW });
  assert.deepEqual([...r.permissions].sort(), ['shifts.manage']);
});

test('an unreadable expiry is treated as expired', () => {
  const grants = [grant('a1', 'cashier', ['sell.take_payment'], BR1, { expiresAt: 'not-a-date' })];
  const r = resolveScopedPermissions({ grants, licences: [], scope: BR1, now: NOW });
  assert.equal(r.permissions.size, 0);
});

test('removing one assignment keeps the permissions of the other roles', () => {
  const all = [
    grant('a1', 'cashier', ['sell.take_payment'], BR1),
    grant('a2', 'supervisor', ['shifts.manage'], BR1),
  ];
  const remaining = all.filter((g) => g.assignmentId !== 'a1');
  const r = resolveScopedPermissions({ grants: remaining, licences: [], scope: BR1, now: NOW });
  assert.deepEqual([...r.permissions], ['shifts.manage']);
});

test('a new assignment that creates a duty conflict in the same scope is refused', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'], BR1)];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods'], BR1);
  const check = checkCandidateAssignment({ existing, candidate, licences: [], now: NOW });
  assert.equal(check.ok, false);
  if (!check.ok) {
    assert.equal(check.code, 'DUTY_CONFLICT');
    assert.deepEqual(check.conflicts.map((c) => [c.a, c.b]), [['purchase.po_create', 'stock.receive_goods']]);
  }
});

test('a conflict across a wide scope overlaps every branch and is refused', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'], BR1)];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods'], BUSINESS);
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, false);
});

test('entity and its branch overlap for separation-of-duty checks', () => {
  const branchEntities = { br_1: 'ent_1', br_2: 'ent_2' };
  assert.equal(scopesOverlap(ENTITY1, BR1, branchEntities), true);
  assert.equal(scopesOverlap(BR1, ENTITY1, branchEntities), true);
  assert.equal(scopesOverlap(ENTITY1, BR2, branchEntities), false);
  assert.equal(scopesOverlap(ENTITY1, BR1), true, 'unknown entity mapping must fail closed');

  const existing = [grant('a1', 'procurement', ['purchase.po_create'], ENTITY1)];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods'], BR1);
  assert.equal(checkCandidateAssignment({
    existing, candidate, licences: [], branchLegalEntityMap: branchEntities, now: NOW,
  }).ok, false);
  const separateEntityCandidate = grant('a3', 'stock_controller', ['stock.receive_goods'], BR2);
  assert.equal(checkCandidateAssignment({
    existing, candidate: separateEntityCandidate, licences: [], branchLegalEntityMap: branchEntities, now: NOW,
  }).ok, true);
});

test('roles in different branches do not conflict with each other', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'], BR1)];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods'], BR2);
  assert.equal(scopesOverlap(BR1, BR2), false);
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, true);
});

test('an expired existing grant is not charged to the candidate', () => {
  const existing = [
    grant('a1', 'procurement', ['purchase.po_create'], BR1, { expiresAt: '2026-12-01T00:00:00Z' }),
  ];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods'], BR1);
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, true);
});

test('any conflict in the resulting set is refused, even one that already existed', () => {
  const existing = [
    grant('a1', 'procurement', ['purchase.po_create'], BR1),
    grant('a2', 'stock_controller', ['stock.receive_goods'], BR1),
  ];
  const candidate = grant('a3', 'auditor', ['audit.view'], BR1);
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, false);
});

test('an inactive candidate is never refused', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'], BR1)];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods'], BR1, { active: false });
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, true);
});

test('the owner is not exempt from duty-conflict refusal', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'], BUSINESS)];
  const candidate = grant('a2', 'owner', ['stock.receive_goods'], BUSINESS, { soleAuthority: true });
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, false);
});

test('a candidate whose licence is missing grants nothing, so it cannot conflict', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'], BR1)];
  const candidate = grant('a2', 'pharmacist', ['stock.receive_goods'], BR1, {
    qualification: 'pharmacist_licence',
  });
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, true);
});
