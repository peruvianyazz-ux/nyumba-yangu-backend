import crypto from 'node:crypto';

export const STAFF_TOKEN_TTL_SECONDS = 12 * 60 * 60;

export interface StaffTokenClaims {
  sid: string;
  uid: string;
  exp: number;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

function signingSecret(sessionDigest: string): string {
  const serverKey = String(process.env.MAZE_LICENSE_SECRET || 'maze-local-staff-token-key');
  return `${serverKey}:${sessionDigest}`;
}

export async function signStaffToken(
  sessionDigest: string,
  claims: StaffTokenClaims
): Promise<string> {
  const payload = toBase64Url(
    JSON.stringify({
      sid: String(claims.sid),
      uid: String(claims.uid),
      exp: Number(claims.exp),
    })
  );
  const sig = toBase64Url(
    crypto.createHmac('sha256', signingSecret(sessionDigest)).update(payload).digest()
  );
  return `${payload}.${sig}`;
}

export async function verifyStaffToken(
  sessionDigest: string,
  staffToken: string,
  expectedUid?: string
): Promise<StaffTokenClaims | null> {
  const parts = String(staffToken || '').trim().split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', signingSecret(sessionDigest))
    .update(payload)
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = fromBase64Url(sig);
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(payload).toString('utf8')) as Partial<StaffTokenClaims>;
    if (
      typeof parsed.sid !== 'string' ||
      !parsed.sid ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp)
    ) {
      return null;
    }
    if (expectedUid && parsed.uid !== expectedUid) {
      return null;
    }
    if (parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      sid: parsed.sid,
      uid: parsed.uid,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}
