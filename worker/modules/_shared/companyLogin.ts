// Company ID and password for staff (step 1 of the company-login build).
// Pure functions only: no database, no network. Used by worker/index.ts routes.
//
// Rules from the owner (20 Dec 2026):
// - Company ID is [___-___]: a 3-character role code, then 3 unique characters.
// - Rate limit ladder: 5 wrong passwords, then a cooldown; 3 more, a longer cooldown;
//   3 more, a permanent lock that only the IT admin (or the owner, for an IT admin) can clear.
// Assumption to confirm: a correct password resets the ladder to the start.

/** Characters without look-alikes (no 0, O, 1, I). */
export const COMPANY_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
export const PASSWORD_LENGTH = 12;

/** Role code prefixes. Roles not listed fall back to their first three letters. */
export const ROLE_CODES: Readonly<Record<string, string>> = {
  owner: 'OWN',
  it_admin: 'ITA',
  manager: 'MGR',
  operations_manager: 'OPS',
  accountant: 'ACC',
  auditor: 'AUD',
  supervisor: 'SUP',
  cashier: 'CAS',
  procurement: 'PRO',
  stock_controller: 'STK',
  sales_attendant: 'SAL',
};

export function roleCodeFor(role: string): string {
  const code = ROLE_CODES[role] ?? role.replace(/[^a-z]/gi, '').slice(0, 3).toUpperCase().padEnd(3, 'X');
  return code;
}

/** Generates [___-___] from an injected random source (crypto in production, fixed in tests). */
export function generateCompanyId(roleCode: string, randomIndex: (max: number) => number): string {
  if (!/^[A-Z]{3}$/.test(roleCode)) throw new Error('role code must be three capital letters');
  let suffix = '';
  for (let i = 0; i < 3; i += 1) suffix += COMPANY_ID_ALPHABET[randomIndex(COMPANY_ID_ALPHABET.length)];
  return `${roleCode}-${suffix}`;
}

export function generatePassword(randomIndex: (max: number) => number): string {
  let out = '';
  for (let i = 0; i < PASSWORD_LENGTH; i += 1) out += PASSWORD_ALPHABET[randomIndex(PASSWORD_ALPHABET.length)];
  return out;
}

export const COMPANY_ID_PATTERN = /^[A-Z]{3}-[A-Z0-9]{3}$/;

/** Uniform random index below max, without modulo bias (rejection sampling). */
export function secureRandomIndex(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  for (;;) {
    const bytes = new Uint32Array(1);
    crypto.getRandomValues(bytes);
    if (bytes[0] < limit) return bytes[0] % max;
  }
}

/** Normalises what the person typed: spaces removed, upper case. */
export function normaliseCompanyId(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, '').toUpperCase() : '';
}

export interface LockState {
  /** 0 = first ladder (5 tries), 1 = second (3 tries), 2 = third (3 tries). */
  stage: number;
  failed: number;
  lockedUntil: number | null;
  permanent: boolean;
}

export const LADDER = {
  stageLimits: [5, 3, 3] as const,
  /** Cooldown in seconds after stage 0 and stage 1 are used up. */
  cooldownSeconds: [15 * 60, 60 * 60] as const,
};

export const FRESH_LOCK_STATE: LockState = { stage: 0, failed: 0, lockedUntil: null, permanent: false };

/** Why a sign-in cannot be tried right now, or null when it can. */
export function blockReason(state: LockState, nowSec: number): { code: 'PERMANENT' } | { code: 'COOLDOWN'; retryAfter: number } | null {
  if (state.permanent) return { code: 'PERMANENT' };
  if (state.lockedUntil !== null && state.lockedUntil > nowSec) {
    return { code: 'COOLDOWN', retryAfter: state.lockedUntil - nowSec };
  }
  return null;
}

/** Applies one wrong password. Returns the new state. */
export function afterWrongPassword(state: LockState, nowSec: number): LockState {
  if (state.permanent) return state;
  const failed = state.failed + 1;
  const limit = LADDER.stageLimits[state.stage];
  if (failed < limit) return { ...state, failed, lockedUntil: null };
  if (state.stage >= LADDER.stageLimits.length - 1) {
    return { stage: state.stage, failed, lockedUntil: null, permanent: true };
  }
  return {
    stage: state.stage + 1,
    failed: 0,
    lockedUntil: nowSec + LADDER.cooldownSeconds[state.stage],
    permanent: false,
  };
}

/** A correct password returns the ladder to the start. */
export function afterCorrectPassword(state: LockState): LockState {
  if (state.permanent) return state;
  return FRESH_LOCK_STATE;
}
