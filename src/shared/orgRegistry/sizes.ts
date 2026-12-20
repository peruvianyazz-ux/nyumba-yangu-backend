import { CORE_ROLES } from './roles.ts';
import { findConflicts } from './conflicts.ts';

export type BusinessSize = 'essential' | 'professional' | 'enterprise';
export interface SizeTemplate {
  id: BusinessSize;
  title: string;
  /** Roles active by default. */
  roles: readonly string[];
  /** Role merges a small business may choose; each merge is validated against the duty conflicts. */
  mergeable: ReadonlyArray<readonly [string, string]>;
}

export const SIZE_TEMPLATES: readonly SizeTemplate[] = [
  { id: 'essential', title: 'Essential (one owner, one or two staff)', roles: ['owner', 'cashier'],
    // owner merges were removed: the owner bundle already carries 9 duty conflicts, so every owner merge is refused.
    mergeable: [['cashier', 'sales_attendant']] },
  { id: 'professional', title: 'Professional (a shop or small chain)', roles: ['owner', 'accountant', 'branch_manager', 'supervisor', 'cashier', 'sales_attendant', 'stock_controller'],
    mergeable: [['branch_manager', 'supervisor'], ['supervisor', 'sales_attendant'], ['procurement', 'operations_manager'], ['customer_service', 'sales_attendant']] },
  { id: 'enterprise', title: 'Enterprise (multi-branch)', roles: CORE_ROLES.map((r) => r.id),
    mergeable: [['customer_service', 'sales_attendant']] },
];

/**
 * A merge is allowed only when the union of the two roles' permissions has no duty conflict.
 * No exemption applies to the owner, and business size is not an input, so it cannot relax this check.
 */
export function mergeIsAllowed(a: string, b: string): { allowed: boolean; reasons: string[] } {
  const ra = CORE_ROLES.find((r) => r.id === a);
  const rb = CORE_ROLES.find((r) => r.id === b);
  if (!ra || !rb) return { allowed: false, reasons: ['unknown role'] };
  const conflicts = findConflicts([...ra.permissions, ...rb.permissions]);
  return { allowed: conflicts.length === 0, reasons: conflicts.map((c) => c.reason) };
}
