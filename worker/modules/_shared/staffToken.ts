// Short-lived staff token issued by POST /api/business/staff/verify-pin.
// Signed with a key derived from the owner's session digest, so it needs no new
// secret, ends when that session ends, and works only inside that session.

const STAFF_TOKEN_PREFIX = 'stf1.';
export const STAFF_TOKEN_TTL_SECONDS = 12 * 60 * 60;

export interface StaffTokenClaims {
  /** shop_staff.id */
  sid: string;
  /** Owner business uid the staff member belongs to */
  uid: string;
  /** Expiry, seconds since epoch */
  exp: number;
  /**
   * Credentials version of the shop_staff row at issue time. Optional so tokens issued
   * before this claim existed keep working until the staff credentials first change.
   */
  cv?: number;
}

const enc = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacKey(sessionDigest: string, usage: KeyUsage): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(`maze-staff-token:v1:${sessionDigest}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

export async function signStaffToken(sessionDigest: string, claims: StaffTokenClaims): Promise<string> {
  const payload = toBase64Url(enc.encode(JSON.stringify(claims)));
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(sessionDigest, 'sign'), enc.encode(payload));
  return `${STAFF_TOKEN_PREFIX}${payload}.${toBase64Url(new Uint8Array(mac))}`;
}

/** Returns the claims when signature, expiry and owner all check out; otherwise null. */
export async function verifyStaffToken(
  sessionDigest: string,
  token: string,
  expectedOwnerUid: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<StaffTokenClaims | null> {
  if (!token.startsWith(STAFF_TOKEN_PREFIX) || token.length > 1024) return null;
  const [payload, macPart, extra] = token.slice(STAFF_TOKEN_PREFIX.length).split('.');
  if (!payload || !macPart || extra !== undefined) return null;
  const mac = fromBase64Url(macPart);
  if (!mac) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(sessionDigest, 'verify'), mac, enc.encode(payload));
  if (!ok) return null;
  const raw = fromBase64Url(payload);
  if (!raw) return null;
  try {
    const c = JSON.parse(new TextDecoder().decode(raw)) as Partial<StaffTokenClaims>;
    if (typeof c.sid !== 'string' || typeof c.uid !== 'string' || typeof c.exp !== 'number') return null;
    if (c.uid !== expectedOwnerUid || c.exp <= nowSec) return null;
    const cv = Number.isInteger(c.cv) && (c.cv as number) >= 1 ? (c.cv as number) : undefined;
    return cv === undefined ? { sid: c.sid, uid: c.uid, exp: c.exp } : { sid: c.sid, uid: c.uid, exp: c.exp, cv };
  } catch {
    return null;
  }
}
