import assert from 'node:assert/strict';
import test from 'node:test';
import { CORE_ROLES } from '../src/shared/orgRegistry/roles.ts';
import { SIZE_TEMPLATES, mergeIsAllowed } from '../src/shared/orgRegistry/sizes.ts';
import {
  checkCandidateAssignment,
  lifecycleEventType,
  liveReason,
  resolveScopedPermissions,
  type ScopedRoleGrant,
} from '../src/shared/orgRegistry/multiRole.ts';

const NOW = new Date('2026-12-21T10:00:00Z');
const BR1 = { scopeType: 'branch' as const, scopeId: 'br_1' };
const BIZ1 = 'biz_1';
const BIZ2 = 'biz_2';

function grant(
  assignmentId: string,
  roleId: string,
  permissions: string[],
  extra: Partial<ScopedRoleGrant> = {}
): ScopedRoleGrant {
  return {
    assignmentId,
    businessId: BIZ1,
    roleId,
    active: true,
    status: 'active',
    startsAt: null,
    expiresAt: null,
    permissions,
    scope: BR1,
    ...extra,
  };
}

function perms(grants: ScopedRoleGrant[], now = NOW): string[] {
  return [...resolveScopedPermissions({ grants, licences: [], scope: BR1, businessId: BIZ1, now }).permissions].sort();
}

const BIZ = { scopeType: 'business' as const, scopeId: 'biz_1' };
const ownerPerms: string[] = [...(CORE_ROLES.find((r) => r.id === 'owner')?.permissions ?? [])];

// 1. Existing assignments keep working
test('an existing assignment with no lifecycle fields keeps granting its permissions', () => {
  const legacy = grant('a1', 'cashier', ['sell.take_payment'], { startsAt: null, expiresAt: null, status: 'active' });
  assert.deepEqual(perms([legacy]), ['sell.take_payment']);
});

// 2. Future assignments
test('a future-dated assignment grants nothing before its start date', () => {
  const future = grant('a1', 'cashier', ['sell.take_payment'], { startsAt: '2027-01-01T00:00:00.000Z' });
  assert.equal(liveReason(future, NOW), 'not_started');
  assert.deepEqual(perms([future]), []);
});

test('a future-dated assignment grants from its start date', () => {
  const future = grant('a1', 'cashier', ['sell.take_payment'], { startsAt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(perms([future], new Date('2027-01-01T00:00:00.000Z')), ['sell.take_payment']);
});

// 3. Expired assignments
test('an expired assignment grants no permissions', () => {
  const expired = grant('a1', 'cashier', ['sell.take_payment'], { expiresAt: '2026-12-20T00:00:00.000Z' });
  assert.equal(liveReason(expired, NOW), 'expired');
  assert.deepEqual(perms([expired]), []);
});

test('an assignment whose expiry is unreadable grants no permissions', () => {
  const bad = grant('a1', 'cashier', ['sell.take_payment'], { expiresAt: 'soon' });
  assert.equal(liveReason(bad, NOW), 'bad_date');
  assert.deepEqual(perms([bad]), []);
});

// 4. Suspended and revoked assignments
test('a suspended assignment grants no permissions', () => {
  const suspended = grant('a1', 'cashier', ['sell.take_payment'], { status: 'suspended' });
  assert.equal(liveReason(suspended, NOW), 'suspended');
  assert.deepEqual(perms([suspended]), []);
});

test('a revoked assignment grants no permissions', () => {
  const revoked = grant('a1', 'cashier', ['sell.take_payment'], { status: 'revoked', active: false });
  assert.equal(liveReason(revoked, NOW), 'inactive');
  assert.deepEqual(perms([revoked]), []);
});

test('an unknown status grants no permissions', () => {
  const odd = grant('a1', 'cashier', ['sell.take_payment'], { status: 'pending' });
  assert.equal(liveReason(odd, NOW), 'bad_status');
  assert.deepEqual(perms([odd]), []);
});

// 5. One role ending does not remove another active role's permissions
test('an expired role does not remove permissions from another active role', () => {
  const grants = [
    grant('a1', 'cashier', ['sell.take_payment'], { expiresAt: '2026-12-20T00:00:00.000Z' }),
    grant('a2', 'supervisor', ['shifts.manage']),
  ];
  assert.deepEqual(perms(grants), ['shifts.manage']);
});

test('a revoked role does not remove permissions from another active role', () => {
  const grants = [
    grant('a1', 'cashier', ['sell.take_payment'], { status: 'revoked', active: false }),
    grant('a2', 'supervisor', ['shifts.manage']),
  ];
  assert.deepEqual(perms(grants), ['shifts.manage']);
});

// 6. Conflicting combinations, including the Owner
test('a conflicting combination is rejected for a non-owner', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'])];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods']);
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, false);
});

test('a conflicting combination involving the Owner is rejected', () => {
  // The owner keeps finance.reconcile, so a cashier who can take payments conflicts with the owner.
  const existing = [grant('a1', 'owner', ownerPerms, { scope: BIZ })];
  const cashierLike = grant('a2', 'cashier', ['sell.take_payment', 'till.blind_close'], { scope: BIZ });
  const check = checkCandidateAssignment({ existing, candidate: cashierLike, licences: [], now: NOW });
  assert.equal(check.ok, false);
  // The owner keeps stock.cost_view, so a counter holding stock.count_blind conflicts with the owner.
  const counter = grant('a3', 'stock_controller', ['stock.count_blind'], { scope: BIZ });
  assert.equal(checkCandidateAssignment({ existing, candidate: counter, licences: [], now: NOW }).ok, false);
});

test('the Owner bundle, as revised on 21 Dec, is accepted on its own with no duty conflicts', () => {
  const check = checkCandidateAssignment({ existing: [], candidate: grant('a1', 'owner', ownerPerms), licences: [], now: NOW });
  assert.equal(check.ok, true);
});

test('a future-dated conflicting assignment is refused before it starts', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'])];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods'], { startsAt: '2027-06-01T00:00:00.000Z' });
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, false);
});

test('a withdrawn or expired candidate is never refused', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'])];
  const suspended = grant('a2', 'stock_controller', ['stock.receive_goods'], { status: 'suspended' });
  const expired = grant('a3', 'stock_controller', ['stock.receive_goods'], { expiresAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(checkCandidateAssignment({ existing, candidate: suspended, licences: [], now: NOW }).ok, true);
  assert.equal(checkCandidateAssignment({ existing, candidate: expired, licences: [], now: NOW }).ok, true);
});

test('an expired or revoked existing grant is not counted against a new assignment', () => {
  const existing = [
    grant('a1', 'procurement', ['purchase.po_create'], { expiresAt: '2026-12-01T00:00:00.000Z' }),
    grant('a2', 'procurement', ['purchase.po_create'], { status: 'revoked', active: false }),
  ];
  const candidate = grant('a3', 'stock_controller', ['stock.receive_goods']);
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, true);
});

// 7. Business size cannot bypass conflicts
test('every size template merge pair passes the same refusal rule', () => {
  for (const t of SIZE_TEMPLATES) {
    for (const [a, b] of t.mergeable) {
      assert.equal(mergeIsAllowed(a, b).allowed, true, `${t.id}: ${a} + ${b} must pass the conflict rule`);
    }
  }
});

test('owner merges pass only where the rule passes: a cashier merge with the owner is refused', () => {
  assert.equal(mergeIsAllowed('owner', 'accountant').allowed, true);
  assert.equal(mergeIsAllowed('owner', 'operations_manager').allowed, true);
  assert.equal(mergeIsAllowed('owner', 'cashier').allowed, false);
});

test('merge decisions depend only on the two roles, never on the business size', () => {
  // mergeIsAllowed takes two role ids and no size argument, so the template cannot change its result.
  assert.equal(mergeIsAllowed.length, 2);
  const direct = mergeIsAllowed('cashier', 'sales_attendant');
  for (const t of SIZE_TEMPLATES) {
    assert.deepEqual(mergeIsAllowed('cashier', 'sales_attendant'), direct, t.id);
  }
});

// 8. Cross-business isolation
test('an assignment in another business does not refuse a candidate here', () => {
  const existing = [grant('a1', 'procurement', ['purchase.po_create'], { businessId: BIZ2 })];
  const candidate = grant('a2', 'stock_controller', ['stock.receive_goods'], { businessId: BIZ1 });
  assert.equal(checkCandidateAssignment({ existing, candidate, licences: [], now: NOW }).ok, true);
});

test('an assignment in another business grants nothing here', () => {
  const grants = [grant('a1', 'supervisor', ['shifts.manage'], { businessId: BIZ2 })];
  assert.deepEqual(perms(grants), []);
});

// 9. Status transitions are recorded as events
test('lifecycle events cover create, suspend, revoke, reactivate and update', () => {
  assert.equal(lifecycleEventType(null, { status: 'active' }), 'created');
  assert.equal(lifecycleEventType({ status: 'active' }, { status: 'suspended' }), 'suspended');
  assert.equal(lifecycleEventType({ status: 'active' }, { status: 'revoked' }), 'revoked');
  assert.equal(lifecycleEventType({ status: 'suspended' }, { status: 'active' }), 'reactivated');
  assert.equal(lifecycleEventType({ status: 'active' }, { status: 'active' }), 'updated');
});
