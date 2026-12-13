// Native Web Crypto RS256 verification for Firebase Authentication ID tokens
// Works identically in Node.js (20+) and Cloudflare Workers without firebase-admin.

export interface VerifiedFirebaseClaims {
  uid: string;
  email: string | null;
  email_verified: boolean;
  phone_number: string | null;
  name: string | null;
  provider: 'google' | 'phone' | 'password';
}

interface JwkRsaKey {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

const DEFAULT_FIREBASE_PROJECT_ID = 'maze-nyumba-yangu';
const GOOGLE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedJwks: { keys: JwkRsaKey[]; expiresAt: number } | null = null;

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function decodeJwtPart<T>(part: string): T {
  const bytes = base64UrlToUint8Array(part);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

async function fetchGoogleFirebaseJwks(): Promise<JwkRsaKey[]> {
  const now = Date.now();
  if (cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }
  const res = await fetch(GOOGLE_JWK_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${res.status})`);
  }
  const data = (await res.json()) as { keys?: JwkRsaKey[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  const cc = res.headers.get('cache-control') || '';
  const match = cc.match(/max-age=(\d+)/i);
  const maxAgeSec = match ? Math.max(60, Math.min(21600, Number.parseInt(match[1], 10))) : 3600;
  cachedJwks = { keys, expiresAt: now + maxAgeSec * 1000 };
  return keys;
}

export interface VerifyFirebaseOptions {
  allowDefaultProjectFallback?: boolean;
}

export async function verifyFirebaseIdToken(
  idToken: string,
  expectedProjectId?: string,
  opts?: VerifyFirebaseOptions
): Promise<VerifiedFirebaseClaims> {
  const parts = String(idToken || '').trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Firebase ID token format');
  }
  const [headerPart, payloadPart, sigPart] = parts;
  const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerPart);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token signing algorithm');
  }

  const payload = decodeJwtPart<{
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    phone_number?: string;
    name?: string;
    firebase?: { sign_in_provider?: string };
  }>(payloadPart);

  const nowSec = Math.floor(Date.now() / 1000);
  const explicitProjectId = String(expectedProjectId || '').trim();
  const projectId =
    explicitProjectId ||
    (opts?.allowDefaultProjectFallback === false ? '' : DEFAULT_FIREBASE_PROJECT_ID);
  if (!projectId) {
    throw new Error('Firebase project ID is not configured for this environment');
  }
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    throw new Error('Firebase token audience mismatch');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Firebase token issuer mismatch');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Firebase token missing subject');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) {
    throw new Error('Firebase session expired. Please sign in again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Firebase token issued in the future');
  }

  let keys = await fetchGoogleFirebaseJwks();
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    cachedJwks = null;
    keys = await fetchGoogleFirebaseJwks();
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Firebase signing key not found');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk as JsonWebKey,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signedBytes = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signatureBytes = base64UrlToUint8Array(sigPart);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signatureBytes as unknown as BufferSource,
    signedBytes as unknown as BufferSource
  );
  if (!valid) {
    throw new Error('Invalid Firebase token signature');
  }

  const signInProvider = payload.firebase?.sign_in_provider || '';
  const provider: VerifiedFirebaseClaims['provider'] =
    signInProvider === 'phone'
      ? 'phone'
      : signInProvider === 'google.com'
        ? 'google'
        : payload.phone_number && !payload.email
          ? 'phone'
          : 'google';

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' && payload.email.trim() ? payload.email.trim().toLowerCase() : null,
    email_verified: Boolean(payload.email_verified),
    phone_number:
      typeof payload.phone_number === 'string' && payload.phone_number.trim()
        ? payload.phone_number.trim()
        : null,
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : null,
    provider,
  };
}
