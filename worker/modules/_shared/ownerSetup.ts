/**
 * Owner first-time setup: the owner chooses the company password and receives the company ID.
 * Pure rules only (no database), so they are unit-tested directly.
 */
export const OWNER_PASSWORD_MIN_LENGTH = 12;
export const OWNER_PASSWORD_MAX_LENGTH = 128;

export type OwnerPasswordCheck =
  | { ok: true }
  | { ok: false; code: 'PASSWORD_TOO_SHORT' | 'PASSWORD_TOO_LONG' | 'PASSWORD_NEEDS_LETTER_AND_DIGIT' | 'PASSWORD_CONTAINS_ID' | 'PASSWORD_HAS_SPACES'; message: string };

export function checkOwnerCompanyPassword(password: string, companyId: string): OwnerPasswordCheck {
  if (/\s/.test(password)) return { ok: false, code: 'PASSWORD_HAS_SPACES', message: 'The password cannot contain spaces.' };
  if (password.length < OWNER_PASSWORD_MIN_LENGTH) {
    return { ok: false, code: 'PASSWORD_TOO_SHORT', message: `Use at least ${OWNER_PASSWORD_MIN_LENGTH} characters.` };
  }
  if (password.length > OWNER_PASSWORD_MAX_LENGTH) {
    return { ok: false, code: 'PASSWORD_TOO_LONG', message: `Use at most ${OWNER_PASSWORD_MAX_LENGTH} characters.` };
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return { ok: false, code: 'PASSWORD_NEEDS_LETTER_AND_DIGIT', message: 'Use both letters and numbers.' };
  }
  const alnum = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (companyId && alnum(password).includes(alnum(companyId))) {
    return { ok: false, code: 'PASSWORD_CONTAINS_ID', message: 'The password cannot contain the company ID.' };
  }
  return { ok: true };
}

/** Deterministic staff row id for the business owner, so the setup is idempotent per business. */
export function ownerStaffId(businessUid: string): string {
  return `owner_${businessUid}`;
}
