import { CORE_ROLES } from './roles.ts';
import { verticalRoleQualification } from './verticalRoles.ts';
import { loadStaffLicences, resolveEffectivePermissions, type LicenceRecord } from './effective.ts';

/**
 * Turns the licence gate on in the staff guard path (worker/modules/_shared/guards.ts).
 * OFF by default: with this false the guard path behaves exactly as before (prompt A-3b).
 * Flip only after tests/a3b-licence-gate.test.ts passes and the owner has approved.
 * Kept in code, not an environment variable, so enabling it is a reviewed change.
 */
export const LICENCE_GATE_ENABLED = false;

export interface GateableAssignment {
  id: string;
  role_id: string;
  active: boolean;
  permissions: string[];
}

/** Licence type a core role needs ('none' or unknown role = no licence needed). */
export function qualificationForRole(roleId: string): string {
  const role = CORE_ROLES.find((r) => r.id === roleId);
  if (role) return role.qualification;
  return verticalRoleQualification(roleId);
}

/**
 * Removes only the assignments of roles whose licence is missing, expired or suspended.
 * Other roles held by the same person are kept, so the licence check can only remove
 * the licensed role's permissions, never grant anything new.
 */
export function gateAssignmentsByLicence<T extends GateableAssignment>(
  assignments: readonly T[],
  licences: readonly LicenceRecord[],
  now: Date,
  qualificationOf: (roleId: string) => string = qualificationForRole
): { assignments: T[]; deniedRoleIds: string[] } {
  const result = resolveEffectivePermissions({
    assignments: assignments.map((a) => ({
      roleId: a.role_id,
      active: a.active,
      permissions: a.permissions,
      qualification: qualificationOf(a.role_id),
    })),
    licences,
    now,
  });
  const denied = new Set(
    result.deniedRoles
      .filter((d) => d.reason === 'licence_missing' || d.reason === 'licence_expired' || d.reason === 'licence_suspended')
      .map((d) => d.roleId)
  );
  return {
    assignments: assignments.filter((a) => !denied.has(a.role_id)),
    deniedRoleIds: Array.from(denied),
  };
}

/**
 * Loads the person's licences from their own business only, then gates the assignments.
 * Fails closed: if the licence read fails, licensed roles are removed rather than trusted.
 */
export async function applyLicenceGate<T extends GateableAssignment>(
  db: Parameters<typeof loadStaffLicences>[0],
  businessId: string,
  staffId: string,
  assignments: readonly T[],
  now: Date,
  qualificationOf: (roleId: string) => string = qualificationForRole
): Promise<{ assignments: T[]; deniedRoleIds: string[] }> {
  let licences: LicenceRecord[] = [];
  try {
    const byStaff = await loadStaffLicences(db, businessId, [staffId]);
    licences = byStaff.get(staffId) ?? [];
  } catch {
    licences = [];
  }
  return gateAssignmentsByLicence(assignments, licences, now, qualificationOf);
}
