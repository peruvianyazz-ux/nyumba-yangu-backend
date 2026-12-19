import { findConflicts, type DutyConflict } from './conflicts.ts';

export interface AssignedRolePermissions {
  roleId: string;
  active: boolean;
  permissions: readonly string[];
  /** Licence type the holder must have on record ('none' or empty = no licence needed). */
  qualification?: string | null;
  /** Sole authority roles (the owner) are exempt from separation-of-duty reporting. */
  soleAuthority?: boolean;
}

export interface LicenceRecord {
  licenceType: string;
  status: string;
  /** ISO date or timestamp. */
  expiresAt: string;
}

export type RoleDenialReason = 'inactive' | 'licence_missing' | 'licence_expired' | 'licence_suspended';

export interface EffectivePermissions {
  permissions: Set<string>;
  deniedRoles: Array<{ roleId: string; reason: RoleDenialReason }>;
  conflicts: DutyConflict[];
}

function needsLicence(q: string | null | undefined): q is string {
  const v = String(q ?? '').trim().toLowerCase();
  return v !== '' && v !== 'none';
}

/**
 * Additive effective permissions: the union of every usable role. A role is usable when it is active and,
 * if it requires a licence, an active unexpired licence of that type is on record. Licence checks can only
 * remove the permissions of the licensed role itself; they never take away what another role grants.
 * Duty conflicts are reported so the caller can refuse the assignment; they are not silently dropped.
 */
export function resolveEffectivePermissions(input: {
  assignments: readonly AssignedRolePermissions[];
  licences: readonly LicenceRecord[];
  now: Date;
}): EffectivePermissions {
  const nowMs = input.now.getTime();
  const permissions = new Set<string>();
  const deniedRoles: EffectivePermissions['deniedRoles'] = [];
  let anySole = false;

  for (const role of input.assignments) {
    if (!role.active) {
      deniedRoles.push({ roleId: role.roleId, reason: 'inactive' });
      continue;
    }
    if (needsLicence(role.qualification)) {
      const wanted = role.qualification.trim().toLowerCase();
      const ofType = input.licences.filter((l) => l.licenceType.trim().toLowerCase() === wanted);
      const usable = ofType.find(
        (l) => l.status === 'active' && Number.isFinite(Date.parse(l.expiresAt)) && Date.parse(l.expiresAt) > nowMs
      );
      if (!usable) {
        const reason: RoleDenialReason = ofType.length === 0
          ? 'licence_missing'
          : ofType.some((l) => l.status !== 'active')
            ? 'licence_suspended'
            : 'licence_expired';
        deniedRoles.push({ roleId: role.roleId, reason });
        continue;
      }
    }
    if (role.soleAuthority) anySole = true;
    for (const key of role.permissions) permissions.add(key);
  }

  return { permissions, deniedRoles, conflicts: anySole ? [] : findConflicts(permissions) };
}

const CHUNK = 50;

/**
 * Loads licences for many staff members in as few queries as possible (one per 50 staff).
 * Every query is scoped by business_id, so the same staff id in another business is never returned.
 */
export async function loadStaffLicences(
  db: { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }> } } },
  businessId: string,
  staffIds: readonly string[]
): Promise<Map<string, LicenceRecord[]>> {
  const out = new Map<string, LicenceRecord[]>();
  const ids = Array.from(new Set(staffIds.map((s) => String(s || '').trim()).filter(Boolean)));
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const marks = chunk.map(() => '?').join(',');
    const res = await db
      .prepare(
        `SELECT staff_id, licence_type, status, expires_at
         FROM professional_licences
         WHERE business_id = ? AND staff_id IN (${marks})`
      )
      .bind(businessId, ...chunk)
      .all<{ staff_id: string; licence_type: string; status: string; expires_at: string }>();
    for (const row of res.results || []) {
      const list = out.get(row.staff_id) ?? [];
      list.push({ licenceType: row.licence_type, status: row.status, expiresAt: row.expires_at });
      out.set(row.staff_id, list);
    }
  }
  return out;
}
