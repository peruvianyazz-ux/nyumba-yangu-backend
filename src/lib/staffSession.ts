// Holds the short-lived staff token the server issues after a staff company ID/password sign-in (including the owner).
// Kept in sessionStorage (this tab only, gone when the tab closes) so a page reload while the till is
// locked keeps working. The token is bound to the owner's login session on the server and only ever
// carries that staff member's own permissions.

const KEY_PREFIX = 'maze_staff_token_';
const ROLE_KEY_PREFIX = 'maze_staff_role_';
let memory: { uid: string; token: string; role?: string } | null = null;

export const STAFF_TOKEN_INVALID_EVENT = 'maze:staff-token-invalid';

function storage(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function setStaffToken(uid: string, token: string | null, role?: string): void {
  if (!token) {
    clearStaffToken(uid);
    return;
  }
  memory = { uid, token, ...(role ? { role } : {}) };
  try {
    const st = storage();
    st?.setItem(`${KEY_PREFIX}${uid}`, token);
    if (role) st?.setItem(`${ROLE_KEY_PREFIX}${uid}`, role);
  } catch {
    // storage blocked: the in-memory copy still works for this page load
  }
}

export function clearStaffToken(uid?: string): void {
  if (!uid || memory?.uid === uid) memory = null;
  const st = storage();
  if (!st) return;
  try {
    if (uid) {
      st.removeItem(`${KEY_PREFIX}${uid}`);
      st.removeItem(`${ROLE_KEY_PREFIX}${uid}`);
      return;
    }
    for (let i = st.length - 1; i >= 0; i -= 1) {
      const k = st.key(i);
      if (k && (k.startsWith(KEY_PREFIX) || k.startsWith(ROLE_KEY_PREFIX))) st.removeItem(k);
    }
  } catch {
    // ignore
  }
}

/** Returns the server-issued role captured at company sign-in; used only to shape the UI. */
export function loadStaffRole(uid: string): string | null {
  if (memory?.uid === uid && memory.role) return memory.role;
  try {
    return storage()?.getItem(`${ROLE_KEY_PREFIX}${uid}`) || null;
  } catch {
    return null;
  }
}

export function loadStaffToken(uid: string): string | null {
  if (memory?.uid === uid) return memory.token;
  try {
    const t = storage()?.getItem(`${KEY_PREFIX}${uid}`) || null;
    if (t) memory = { uid, token: t };
    return t;
  } catch {
    return null;
  }
}

/** Token for whoever is currently on the till (there is one business per signed-in tab). */
export function currentStaffToken(): string | null {
  if (memory) return memory.token;
  const st = storage();
  if (!st) return null;
  try {
    for (let i = 0; i < st.length; i += 1) {
      const k = st.key(i);
      if (k && k.startsWith(KEY_PREFIX)) {
        const t = st.getItem(k);
        if (t) return t;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export function isStaffTokenErrorCode(code: unknown): boolean {
  return typeof code === 'string' && code.startsWith('STAFF_TOKEN_');
}

/** A rejected staff token must send the till back to the PIN screen, never sign the owner out. */
export function reportStaffTokenRejected(message: string): void {
  clearStaffToken();
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(STAFF_TOKEN_INVALID_EVENT, { detail: { message } }));
  } catch {
    // ignore
  }
}
