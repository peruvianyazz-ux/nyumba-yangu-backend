/**
 * The one rule for what a person may use through Iota. Tools and actions declare what they need,
 * and it is checked when they are offered, when they run and again when an action is confirmed.
 */
import type { IotaMode } from '../../../src/shared/iota.ts';
import { evaluatePermission } from '../../../src/shared/orgRbac/permissions.ts';
import type { BusinessContext } from '../_shared/guards.ts';

export interface Access {
  modes: IotaMode[];
  /** The same permission as the Maze screen that shows this (see UI_PERMISSIONS). */
  permission?: string;
}

export interface Subject {
  mode: IotaMode;
  business: BusinessContext | null;
}

/**
 * Products and sales carry no branch, so as in the app a person may see them when their role
 * grants the permission for the business or for one of their branches. evaluatePermission itself
 * refuses a branch that is not this business's.
 */
export function holds(business: BusinessContext | null, permission: string): boolean {
  if (!business) return false;
  return (
    evaluatePermission(business, permission).allowed ||
    business.branch_ids.some((branch) => evaluatePermission(business, permission, branch).allowed)
  );
}

export const allowed = (access: Access, subject: Subject): boolean =>
  access.modes.includes(subject.mode) && (!access.permission || holds(subject.business, access.permission));
