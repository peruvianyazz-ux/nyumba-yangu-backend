import { findConflicts, type DutyConflict } from './conflicts.ts';
import {
  resolveEffectivePermissions,
  type AssignedRolePermissions,
  type EffectivePermissions,
  type LicenceRecord,
} from './effective.ts';

/**
 * Multi-role rules for one employee (approved 21 Dec):
 * - each role assignment carries its own scope, status and optional expiry;
 * - permissions are a union only within a scope: a grant applies to the scope it was made for;
 * - a new assignment that creates a duty conflict with the employee's other usable grants is refused;
 * - removing one assignment removes only that assignment's permissions;
 * - an expired assignment grants nothing, with no manual step needed.
 */

export interface ScopeRef {
  scopeType: 'organisation' | 'entity' | 'business' | 'branch';
  scopeId: string;
}

export interface ScopedRoleGrant extends AssignedRolePermissions {
  /** Assignment id, used to tell the candidate apart from existing grants. */
  assignmentId: string;
  scope: ScopeRef;
  /** ISO timestamp after which the grant stops applying. Null or empty means no expiry. */
  expiresAt?: string | null;
}

const WIDE_SCOPES = new Set<ScopeRef['scopeType']>(['organisation', 'business']);

/** Two scopes overlap when they are the same, or when either is a wide scope that covers the other. */
export function scopesOverlap(a: ScopeRef, b: ScopeRef): boolean {
  if (a.scopeType === b.scopeType && a.scopeId === b.scopeId) return true;
  return WIDE_SCOPES.has(a.scopeType) || WIDE_SCOPES.has(b.scopeType);
}

function isExpired(grant: ScopedRoleGrant, nowMs: number): boolean {
  const raw = grant.expiresAt;
  if (raw === null || raw === undefined || String(raw).trim() === '') return false;
  const t = Date.parse(String(raw));
  // An unreadable expiry is treated as expired: a grant must never outlive a date we cannot read.
  return !Number.isFinite(t) || t <= nowMs;
}

/** Grants that apply to one scope: in that scope, not expired, and not withdrawn. */
function grantsForScope(grants: readonly ScopedRoleGrant[], scope: ScopeRef, nowMs: number): ScopedRoleGrant[] {
  return grants.filter(
    (g) => g.scope.scopeType === scope.scopeType && g.scope.scopeId === scope.scopeId && !isExpired(g, nowMs)
  );
}

/**
 * Effective permissions for one scope. Only grants made for that scope count. Licence and inactive
 * rules come from resolveEffectivePermissions, so a denied role still grants nothing.
 */
export function resolveScopedPermissions(input: {
  grants: readonly ScopedRoleGrant[];
  licences: readonly LicenceRecord[];
  scope: ScopeRef;
  now: Date;
}): EffectivePermissions {
  const nowMs = input.now.getTime();
  return resolveEffectivePermissions({
    assignments: grantsForScope(input.grants, input.scope, nowMs),
    licences: input.licences,
    now: input.now,
  });
}

export type AssignmentCheck =
  | { ok: true }
  | { ok: false; code: 'DUTY_CONFLICT'; conflicts: DutyConflict[] };

/**
 * Decides whether a candidate assignment may be saved. It is refused when it creates a duty conflict
 * that did not exist before, across every grant that overlaps its scope. Conflicts that already exist
 * are not charged to the candidate. A sole authority (the owner) is exempt, as in resolveEffectivePermissions.
 */
export function checkCandidateAssignment(input: {
  existing: readonly ScopedRoleGrant[];
  candidate: ScopedRoleGrant;
  licences: readonly LicenceRecord[];
  now: Date;
}): AssignmentCheck {
  const nowMs = input.now.getTime();
  if (!input.candidate.active || isExpired(input.candidate, nowMs)) return { ok: true };

  const overlapping = input.existing.filter(
    (g) => g.assignmentId !== input.candidate.assignmentId && scopesOverlap(g.scope, input.candidate.scope) && !isExpired(g, nowMs)
  );
  if (overlapping.some((g) => g.soleAuthority) || input.candidate.soleAuthority) return { ok: true };

  const before = resolveEffectivePermissions({ assignments: overlapping, licences: input.licences, now: input.now });
  const after = resolveEffectivePermissions({
    assignments: [...overlapping, input.candidate],
    licences: input.licences,
    now: input.now,
  });
  const beforeKeys = new Set(findConflicts(before.permissions).map((c) => `${c.a}|${c.b}`));
  const introduced = findConflicts(after.permissions).filter((c) => !beforeKeys.has(`${c.a}|${c.b}`));
  if (introduced.length === 0) return { ok: true };
  return { ok: false, code: 'DUTY_CONFLICT', conflicts: introduced };
}
