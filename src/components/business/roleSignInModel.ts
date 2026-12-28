// Pure logic for the staff company sign-in (A-3ui, replaces the PIN panel). No React, no network.
// Server contract: POST /api/business/staff/company-login (worker/index.ts). PINs are retired.
import type { I18nKey } from '../../lib/i18n.ts';

export interface CompanyLoginBody {
  company_id: string;
  password: string;
}

export type CompanyLoginValidation =
  | { ok: true; body: CompanyLoginBody }
  | { ok: false; messageKey: I18nKey };

/** Format issued by the IT administrator: three letters, a dash, three characters (no 0, O, 1 or I). */
export const COMPANY_ID_PATTERN = /^[A-Z]{3}-[A-HJ-NP-Z2-9]{3}$/;

/** Normalizes typing and pasted IDs, inserting the separator after the three-letter role code. */
export function formatCompanyIdInput(input: string): string {
  const compact = input.toUpperCase().replace(/[^A-Z2-9]/g, '').replace(/[OI]/g, '').slice(0, 6);
  return compact.length > 3 ? `${compact.slice(0, 3)}-${compact.slice(3)}` : compact;
}

/** Account-level controls belong to the household account holder or the business owner. */
export function canManageSensitiveAccountSettings(
  sessionRole: string,
  isPlatformAdmin: boolean,
  staffRole: string | null | undefined
): boolean {
  return isPlatformAdmin || sessionRole === 'admin' || sessionRole === 'consumer' || (sessionRole === 'vendor' && staffRole === 'owner');
}

/** Checks the form before any request. Returns the exact company-login body when valid. */
export function validateCompanyLogin(input: { companyId: string; password: string }): CompanyLoginValidation {
  const companyId = input.companyId.trim().toUpperCase();
  if (!COMPANY_ID_PATTERN.test(companyId)) return { ok: false, messageKey: 'signin.error.company_id' };
  if (!input.password) return { ok: false, messageKey: 'signin.error.password' };
  return { ok: true, body: { company_id: companyId, password: input.password } };
}

/**
 * Maps a company-login failure to a message. An unknown company ID and a wrong password both
 * return 401, so the screen never says which one it was.
 */
export function companyLoginMessageKey(status: number): I18nKey {
  if (status === 401) return 'signin.error.generic';
  if (status === 423) return 'signin.error.paused';
  if (status === 429) return 'signin.error.cooldown';
  if (status === 403) return 'signin.error.contract_ended';
  return 'signin.error.other';
}

/** Roles that the till lock understands (BusinessApp restores these from sessionStorage). */
// Everyone but the owner and general manager gets only what their permissions allow.
const FULL_VIEW_ROLES = new Set(['owner', 'manager', 'admin']);

/** True when the staff member should be locked to a counter view after sign-in. */
export function shouldLockToCounter(role: string): boolean {
  return Boolean(role) && !FULL_VIEW_ROLES.has(role);
}
