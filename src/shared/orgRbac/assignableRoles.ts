import { CORE_ROLES, ADMIN_ROLES } from '../orgRegistry/roles.ts';
import { CANONICAL_PERMISSION_KEYS } from './permissions.ts';

/**
 * Every job role a company can give a person, and who may give it.
 * The five original roles keep their existing permissions. The others hold only the approved keys that are
 * enforced today (docs/maze/ROLE_DECISIONS.md section 3.1); migration 0105 seeds the same grants.
 */
export interface AssignableRole {
  id: string;
  title: string;
  /** null for the five original roles, whose grants live in CANONICAL_ROLE_PERMISSIONS. */
  permissions: readonly string[] | null;
  /** Holders only work inside their branch. */
  branchBound: boolean;
}

const ORIGINAL: readonly AssignableRole[] = [
  { id: 'owner', title: 'Owner / Director', permissions: null, branchBound: false },
  { id: 'manager', title: 'Manager (general)', permissions: null, branchBound: false },
  { id: 'accountant', title: 'Accountant / Finance Controller', permissions: null, branchBound: false },
  { id: 'auditor', title: 'Auditor', permissions: null, branchBound: false },
  { id: 'cashier', title: 'Cashier / POS Operator', permissions: null, branchBound: true },
];

const enforced = new Set<string>(CANONICAL_PERMISSION_KEYS);
const ADDED: readonly AssignableRole[] = [...ADMIN_ROLES, ...CORE_ROLES]
  .filter((r) => !ORIGINAL.some((o) => o.id === r.id))
  .map((r) => ({
    id: r.id,
    title: r.title,
    permissions: r.permissions.filter((k) => enforced.has(k)),
    branchBound: r.scope !== 'business',
  }));

export const ASSIGNABLE_ROLES: readonly AssignableRole[] = [...ORIGINAL, ...ADDED];

const BY_ID = new Map(ASSIGNABLE_ROLES.map((r) => [r.id, r]));

export function isAssignableRole(id: unknown): id is string {
  return typeof id === 'string' && BY_ID.has(id);
}

export function roleTitle(id: string): string {
  return BY_ID.get(id)?.title ?? id;
}

export function isBranchBoundRole(id: string): boolean {
  return Boolean(BY_ID.get(id)?.branchBound);
}

/**
 * Whether `actor` may give, change, remove or issue sign-in details for `target`.
 * Nobody gives their own role or a higher one; only the owner handles owner authority.
 */
export function canManageRole(actor: string, target: string): boolean {
  // IT & Systems Administrator is a technical trust role: only the business owner may grant it.
  if (target === 'it_admin') return actor === 'owner';
  if (actor === 'owner' || actor === 'admin') return true;
  // The legacy generic manager is compatibility-only; its reassignment is owner-reviewed.
  if (actor === 'hr_manager') return target !== 'owner' && target !== 'hr_manager' && target !== 'admin' && target !== 'manager';
  return false;
}

/** Who may issue a company ID and password: the owner, HR and the IT admin (owner decision, 31 Dec 2026). */
export function canIssueCredentials(actor: string, target: string): boolean {
  if (actor === 'it_admin') return target !== 'owner' && target !== 'admin' && target !== 'it_admin';
  return canManageRole(actor, target);
}

export function manageableRoles(actor: string): AssignableRole[] {
  return ASSIGNABLE_ROLES.filter((r) => canManageRole(actor, r.id));
}
