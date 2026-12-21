import assert from 'node:assert/strict';
import test from 'node:test';
import { CORE_ROLES } from '../src/shared/orgRegistry/roles.ts';
import { DUTY_CONFLICTS, findConflicts } from '../src/shared/orgRegistry/conflicts.ts';
import { mergeIsAllowed } from '../src/shared/orgRegistry/sizes.ts';
import { checkCandidateAssignment, type ScopedRoleGrant } from '../src/shared/orgRegistry/multiRole.ts';
import { resolveEffectivePermissions } from '../src/shared/orgRegistry/effective.ts';

const owner = CORE_ROLES.find((r) => r.id === 'owner');
if (!owner) throw new Error('owner role missing from registry');
const ownerPerms: readonly string[] = owner.permissions;

const REMOVED = [
  'purchase.po_create',
  'stock.receive_goods',
  'purchase.invoice_match',
  'stock.writeoff_request',
  'sell.take_payment',
  'till.blind_close',
  'people.credential_reset',
  'stock.count_blind',
];
const RETAINED = [
  'stock.writeoff_approve',
  'finance.reconcile',
  'finance.journal_write',
  'till.variance_view',
  'finance.capex_approve',
  'stock.cost_view',
];
// Executive authority, oversight, staff governance, configuration and approvals stay with the owner.
const KEPT_AUTHORITY = [
  'approvals.authorize',
  'staff.manage',
  'people.assign_roles',
  'people.terminate',
  'scope.manage',
  'branches.manage',
  'settings.price_master',
  'settings.role_assign',
  'settings.backup_export',
  'purchases.approve',
  'payables.settle',
  'sales.void',
  'sales.discount',
  'audit.view',
  'audit.export',
  'finance.period_close',
];

function grant(id: string, roleId: string, permissions: readonly string[], scopeId = 'biz_1'): ScopedRoleGrant {
  return {
    assignmentId: id,
    businessId: 'biz_1',
    roleId,
    active: true,
    status: 'active',
    startsAt: null,
    expiresAt: null,
    permissions: [...permissions],
    scope: { scopeType: 'business', scopeId },
  };
}

test('the owner bundle no longer holds any of the eight removed keys', () => {
  for (const k of REMOVED) assert.equal(ownerPerms.includes(k), false, k);
});

test('the owner bundle keeps the six retained keys and the executive authority', () => {
  for (const k of [...RETAINED, ...KEPT_AUTHORITY]) assert.equal(ownerPerms.includes(k), true, k);
});

test('each of the nine former owner conflicts is eliminated', () => {
  const nine: Array<[string, string]> = [
    ['purchase.po_create', 'stock.receive_goods'],
    ['purchase.po_create', 'purchase.invoice_match'],
    ['stock.receive_goods', 'purchase.invoice_match'],
    ['stock.writeoff_request', 'stock.writeoff_approve'],
    ['sell.take_payment', 'finance.reconcile'],
    ['sell.take_payment', 'finance.journal_write'],
    ['till.blind_close', 'till.variance_view'],
    ['people.credential_reset', 'finance.capex_approve'],
    ['stock.count_blind', 'stock.cost_view'],
  ];
  for (const [a, b] of nine) {
    assert.equal(ownerPerms.includes(a) && ownerPerms.includes(b), false, `${a} + ${b}`);
  }
  assert.deepEqual(findConflicts(ownerPerms), []);
});

test('the separation-of-duty rules are not weakened: all thirteen pairs are still defined', () => {
  assert.equal(DUTY_CONFLICTS.length, 13);
});

test('the owner bundle passes the conflict rule with no exemption', () => {
  assert.equal(checkCandidateAssignment({ existing: [], candidate: grant('o1', 'owner', ownerPerms), licences: [], now: new Date('2026-12-21T10:00:00Z') }).ok, true);
});

test('conflicts between independently assigned roles remain blocked, including with the owner', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  // Cashier (take payment) and accountant (reconcile) assigned separately: refused.
  const cashier = grant('c1', 'cashier', ['sell.take_payment']);
  const accountant = grant('a1', 'accountant', ['finance.reconcile']);
  assert.equal(checkCandidateAssignment({ existing: [cashier], candidate: accountant, licences: [], now }).ok, false);
  // Owner (who holds reconcile) plus a cashier who takes payment: refused.
  const ownerGrant = grant('o1', 'owner', ownerPerms);
  const cashier2 = grant('c2', 'cashier', ['sell.take_payment']);
  assert.equal(checkCandidateAssignment({ existing: [ownerGrant], candidate: cashier2, licences: [], now }).ok, false);
});

test('size templates: owner merges pass the rule, and a conflicting owner merge is refused', () => {
  assert.equal(mergeIsAllowed('owner', 'accountant').allowed, true);
  assert.equal(mergeIsAllowed('owner', 'operations_manager').allowed, true);
  assert.equal(mergeIsAllowed('owner', 'cashier').allowed, false);
});

test('the owner keeps till.variance_view; its visibility gate is planned, not yet enforced', () => {
  // till.variance_view stays planned until its route gate is implemented and tested.
  assert.equal(ownerPerms.includes('till.variance_view'), true);
});

// Full effective-union checks: a merge is the union of both bundles, so check the complete union and the
// assignment path, not only the merge helper.
function bundleOf(id: string): readonly string[] {
  const role = CORE_ROLES.find((r) => r.id === id);
  if (!role) throw new Error(`${id} missing from registry`);
  return role.permissions;
}

test('owner + accountant: the complete effective union has no duty conflict', () => {
  const union = new Set([...bundleOf('owner'), ...bundleOf('accountant')]);
  assert.deepEqual(findConflicts(union), []);
  const r = resolveEffectivePermissions({
    assignments: [
      { roleId: 'owner', active: true, permissions: [...bundleOf('owner')] },
      { roleId: 'accountant', active: true, permissions: [...bundleOf('accountant')] },
    ],
    licences: [],
    now: new Date('2026-12-21T10:00:00Z'),
  });
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.permissions.size, union.size);
});

test('owner + operations_manager: the complete effective union has no duty conflict', () => {
  const union = new Set([...bundleOf('owner'), ...bundleOf('operations_manager')]);
  assert.deepEqual(findConflicts(union), []);
  const r = resolveEffectivePermissions({
    assignments: [
      { roleId: 'owner', active: true, permissions: [...bundleOf('owner')] },
      { roleId: 'operations_manager', active: true, permissions: [...bundleOf('operations_manager')] },
    ],
    licences: [],
    now: new Date('2026-12-21T10:00:00Z'),
  });
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.permissions.size, union.size);
});

test('owner + accountant and owner + operations_manager pass the assignment write path as well', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  const ownerG = grant('o1', 'owner', [...bundleOf('owner')]);
  for (const other of ['accountant', 'operations_manager']) {
    const cand = grant(`x-${other}`, other, [...bundleOf(other)]);
    assert.equal(checkCandidateAssignment({ existing: [ownerG], candidate: cand, licences: [], now }).ok, true, other);
  }
});

test('owner + cashier is refused on the complete union, not only by the merge helper', () => {
  const union = new Set([...bundleOf('owner'), ...bundleOf('cashier')]);
  assert.equal(findConflicts(union).length > 0, true);
  const ownerG = grant('o1', 'owner', [...bundleOf('owner')]);
  const cashierG = grant('c1', 'cashier', [...bundleOf('cashier')]);
  assert.equal(checkCandidateAssignment({ existing: [ownerG], candidate: cashierG, licences: [], now: new Date('2026-12-21T10:00:00Z') }).ok, false);
});
