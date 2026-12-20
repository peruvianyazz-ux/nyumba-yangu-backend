// Pure logic for the business role sign-in panel (A-3ui). No React, no network.
// Server contract: docs/maze/business-dashboard-contract.md (verify-pin and signin-options).
import type { I18nKey } from '../../lib/i18n.ts';

export interface SignInStaffOption {
  id: string;
  name: string;
  roles: string[];
}

export interface VerifyPinBody {
  staff_id: string;
  pin: string;
  requested_role?: string;
}

export type RoleSignInValidation =
  | { ok: true; body: VerifyPinBody }
  | { ok: false; messageKey: I18nKey };

const PIN_PATTERN = /^\d{4}$/;

/** Checks the form before any request. Returns the exact verify-pin body when valid. */
export function validateRoleSignIn(input: {
  staffId: string;
  pin: string;
  role: string;
  heldRoles: readonly string[];
}): RoleSignInValidation {
  const staffId = input.staffId.trim();
  if (!staffId) return { ok: false, messageKey: 'signin.error.pick_staff' };
  const pin = input.pin.trim();
  if (!PIN_PATTERN.test(pin)) return { ok: false, messageKey: 'signin.error.pin_digits' };
  const role = input.role.trim();
  // With more than one role the person must say which one they are working in.
  if (input.heldRoles.length > 1 && !role) return { ok: false, messageKey: 'signin.error.pick_role' };
  const body: VerifyPinBody = { staff_id: staffId, pin };
  if (role) body.requested_role = role;
  return { ok: true, body };
}

/** Roles the chosen person may pick from, taken from the server's sign-in options. */
export function rolesForStaff(options: readonly SignInStaffOption[], staffId: string): string[] {
  const match = options.find((o) => o.id === staffId);
  return match ? [...match.roles] : [];
}

/**
 * Maps a verify-pin failure to a message. A wrong ID, an inactive person and a wrong PIN all
 * return the same 401, so the screen never says which one it was.
 */
export function verifyPinMessageKey(status: number): I18nKey {
  if (status === 401) return 'signin.error.generic';
  if (status === 403) return 'signin.error.role_not_assigned';
  if (status === 429) return 'signin.error.rate_limited';
  return 'signin.error.other';
}
