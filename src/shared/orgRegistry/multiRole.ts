import { findConflicts, type DutyConflict } from './conflicts.ts';
import {
  resolveEffectivePermissions,
  type AssignedRolePermissions,
  type EffectivePermissions,
  type LicenceRecord,
} from './effective.ts';

/**
 * Multi-role rules for one employee.
 * - Each role assignment carries its own scope, status, start date and expiry.
 * - Permissions are a union only within a scope; a grant applies only to the scope it was made for.
 *   Organisation and business scopes overlap every branch.
 * - A grant that is not live (inactive, suspended, revoked, not yet started, expired, or with an unreadable date) grants nothing.
 * - A write that would leave any duty conflict in an overlapping scope is refused. The owner is not exempt.
 *   Business size never changes this rule.
 * - Removing or expiring one assignment removes only its own permissions.
 * - Grants from another business never overlap, never conflict and never grant.
 */

export type AssignmentStatus = 'active' | 'suspended' | 'revoked';

export interface ScopeRef {
  scopeType: 'organisation' | 'entity' | 'business' | 'branch';
  scopeId: string;
}

export interface ScopedRoleGrant extends AssignedRolePermissions {
  /** Assignment id, used to tell the candidate apart from existing grants. */
  assignmentId: string;
  /** Business that owns this assignment. Grants from different businesses never interact. */
  businessId?: string;
  scope: ScopeRef;
  /** Lifecycle status. Anything other than 'active' grants nothing. */
  status?: AssignmentStatus | string;
  /** ISO timestamp before which the grant does not apply. Null or empty means it applies from the start. */
  startsAt?: string | null;
  /** ISO timestamp after which the grant stops applying. Null or empty means no expiry. */
  expiresAt?: string | null;
}

export type LiveReason = 'inactive' | 'suspended' | 'revoked' | 'not_started' | 'expired' | 'bad_date' | 'bad_status';

const WIDE_SCOPES = new Set<ScopeRef['scopeType']>(['organisation', 'business']);

/**
 * Two scopes overlap when they are the same, or when a wider scope covers the other.
 * Entity/branch overlap is resolved using the tenant's branch -> legal-entity map.
 * If that mapping is unavailable, treat the pair as overlapping (fail closed) so a
 * missing mapping can never permit conflicting duties.
 */
export function scopesOverlap(
  a: ScopeRef,
  b: ScopeRef,
  branchLegalEntityMap?: Readonly<Record<string, string>>
): boolean {
  if (a.scopeType === b.scopeType && a.scopeId === b.scopeId) return true;
  if (WIDE_SCOPES.has(a.scopeType) || WIDE_SCOPES.has(b.scopeType)) return true;
  if (a.scopeType === 'entity' && b.scopeType === 'branch') {
    const entityId = branchLegalEntityMap?.[b.scopeId];
    return entityId === undefined || entityId === a.scopeId;
  }
  if (a.scopeType === 'branch' && b.scopeType === 'entity') {
    const entityId = branchLegalEntityMap?.[a.scopeId];
    return entityId === undefined || entityId === b.scopeId;
  }
  return false;
}

/** Parses a stored timestamp. Empty is 'none'; unreadable is null and must be treated as failing. */
function parseBound(raw: string | null | undefined): number | 'none' | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return 'none';
  const t = Date.parse(String(raw));
  return Number.isFinite(t) ? t : null;
}

/** Why a grant grants nothing right now, or null when it is live. */
export function liveReason(grant: Pick<ScopedRoleGrant, 'active' | 'status' | 'startsAt' | 'expiresAt'>, now: Date): LiveReason | null {
  if (!grant.active) return 'inactive';
  const status = grant.status === undefined || grant.status === null ? '' : String(grant.status);
  if (status === 'suspended') return 'suspended';
  if (status === 'revoked') return 'revoked';
  if (status !== 'active') return 'bad_status';
  const nowMs = now.getTime();
  const start = parseBound(grant.startsAt);
  if (start === null) return 'bad_date';
  if (start !== 'none' && start > nowMs) return 'not_started';
  const end = parseBound(grant.expiresAt);
  if (end === null) return 'bad_date';
  if (end !== 'none' && end <= nowMs) return 'expired';
  return null;
}

/**
 * Whether a grant may come into effect later: it is not withdrawn and has not expired.
 * Used for conflict checks, so a future-dated assignment is considered before it starts.
 */
function isPotentiallyLive(grant: ScopedRoleGrant, now: Date): boolean {
  if (!grant.active || grant.status !== 'active') return false;
  const end = parseBound(grant.expiresAt);
  if (end === null) return false;
  return end === 'none' || end > now.getTime();
}

function sameBusiness(a: ScopedRoleGrant, b: ScopedRoleGrant): boolean {
  if (a.businessId === undefined || b.businessId === undefined) return true;
  return a.businessId === b.businessId;
}

/**
 * Effective permissions for one scope. Only live grants made for that scope, in that business, count.
 * Licence rules are applied by resolveEffectivePermissions, so a denied role still grants nothing.
 */
export function resolveScopedPermissions(input: {
  grants: readonly ScopedRoleGrant[];
  licences: readonly LicenceRecord[];
  scope: ScopeRef;
  businessId?: string;
  now: Date;
}): EffectivePermissions {
  const live = input.grants.filter(
    (g) =>
      g.scope.scopeType === input.scope.scopeType &&
      g.scope.scopeId === input.scope.scopeId &&
      (input.businessId === undefined || g.businessId === undefined || g.businessId === input.businessId) &&
      liveReason(g, input.now) === null
  );
  return resolveEffectivePermissions({ assignments: live, licences: input.licences, now: input.now });
}

export type AssignmentCheck =
  | { ok: true }
  | { ok: false; code: 'DUTY_CONFLICT'; conflicts: DutyConflict[] };

/**
 * Decides whether a candidate assignment may be saved. It is refused when any duty conflict exists among
 * the candidate and the subject's grants that overlap its scope and business. No exemption is made for the owner.
 * A candidate that can never become live (withdrawn or expired) is not refused, since it grants nothing.
 */
export function checkCandidateAssignment(input: {
  existing: readonly ScopedRoleGrant[];
  candidate: ScopedRoleGrant;
  licences: readonly LicenceRecord[];
  now: Date;
  branchLegalEntityMap?: Readonly<Record<string, string>>;
}): AssignmentCheck {
  const cand = input.candidate;
  if (!isPotentiallyLive(cand, input.now)) return { ok: true };

  const overlapping = input.existing.filter(
    (g) =>
      g.assignmentId !== cand.assignmentId &&
      sameBusiness(g, cand) &&
      scopesOverlap(g.scope, cand.scope, input.branchLegalEntityMap) &&
      isPotentiallyLive(g, input.now)
  );
  const after = resolveEffectivePermissions({
    assignments: [...overlapping, cand],
    licences: input.licences,
    now: input.now,
  });
  const conflicts = findConflicts(after.permissions);
  if (conflicts.length === 0) return { ok: true };
  return { ok: false, code: 'DUTY_CONFLICT', conflicts };
}

/** Event recorded for a write, given the state before it (null for a new assignment) and after it. */
export type LifecycleEventType = 'created' | 'updated' | 'suspended' | 'revoked' | 'reactivated';

export function lifecycleEventType(
  before: { status: string } | null,
  after: { status: string }
): LifecycleEventType {
  if (!before) return 'created';
  if (after.status === 'suspended' && before.status !== 'suspended') return 'suspended';
  if (after.status === 'revoked' && before.status !== 'revoked') return 'revoked';
  if (after.status === 'active' && (before.status === 'suspended' || before.status === 'revoked')) return 'reactivated';
  return 'updated';
}
