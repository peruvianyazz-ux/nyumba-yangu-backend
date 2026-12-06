import { DOCUMENT_KINDS, type DocumentKind, type SignedUrlTokenClaims } from './types.ts';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const DEFAULT_SIGNED_URL_TTL_SEC = 300;
export const MAX_SIGNED_URL_TTL_SEC = 3600;
export const MAX_INLINE_FALLBACK_BYTES = 950 * 1024; // Safe under D1 1 MB row limit when VAULT_R2 is absent

const MIME_EXTENSIONS: Record<string, string> = {
  'image/webp': '.webp',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'application/pdf': '.pdf',
  'text/csv': '.csv',
  'text/plain': '.txt',
  'text/html': '.html',
  'application/json': '.json',
  'application/octet-stream': '.bin',
};

export function isValidDocumentKind(raw: unknown): raw is DocumentKind {
  return typeof raw === 'string' && (DOCUMENT_KINDS as readonly string[]).includes(raw);
}

export function sanitizeMimeType(raw: unknown): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .split(';')[0]
    .trim()
    .slice(0, 80);
  if (!clean || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(clean)) {
    return 'application/octet-stream';
  }
  return clean;
}

export function extensionForMime(mimeType: string): string {
  const clean = sanitizeMimeType(mimeType);
  return MIME_EXTENSIONS[clean] || '.bin';
}

export function sanitizeSegment(raw: unknown, fallback: string, maxLen = 64): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .slice(0, maxLen);
  return clean || fallback;
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildContentHashR2Key(opts: {
  businessId: string;
  kind: DocumentKind;
  contentHash: string;
  mimeType: string;
}): string {
  const cleanHash = String(opts.contentHash || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-f0-9]/g, '');
  if (cleanHash.length < 16) {
    throw new Error('Valid SHA-256 contentHash is required to build content-addressed R2 key.');
  }
  const ext = extensionForMime(opts.mimeType);
  const shard = cleanHash.slice(0, 2);
  const biz = sanitizeSegment(opts.businessId, 'platform', 96);
  return `tenants/${biz}/${opts.kind}/${shard}/${cleanHash}${ext}`;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = String(b64 || '').trim();
  if (!clean) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64Url: string): Uint8Array {
  const padded =
    b64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64Url.length + 3) % 4);
  return base64ToBytes(padded);
}

async function importSigningKey(secret: string): Promise<CryptoKey> {
  const clean = String(secret || '').trim();
  if (!clean) {
    throw new Error('R2 signed URL secret is required.');
  }
  return globalThis.crypto.subtle.importKey(
    'raw',
    textEncoder.encode(clean),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signStorageUrlToken(
  claims: Omit<SignedUrlTokenClaims, 'v'>,
  secret: string
): Promise<string> {
  const normalized: SignedUrlTokenClaims = {
    v: 1,
    doc_id: String(claims.doc_id || '').trim(),
    business_id: String(claims.business_id || '').trim(),
    r2_key: String(claims.r2_key || '').trim(),
    exp: Math.trunc(Number(claims.exp || 0)),
  };
  const payloadB64 = toBase64Url(textEncoder.encode(JSON.stringify(normalized)));
  const key = await importSigningKey(secret);
  const sigBuf = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    textEncoder.encode(payloadB64)
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyStorageUrlToken(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<SignedUrlTokenClaims | null> {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const key = await importSigningKey(secret);
    const sigBytes = fromBase64Url(sigB64);
    const sigCopy = new Uint8Array(sigBytes.length);
    sigCopy.set(sigBytes);
    const valid = await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      sigCopy,
      textEncoder.encode(payloadB64)
    );
    if (!valid) return null;

    const claims = JSON.parse(
      textDecoder.decode(fromBase64Url(payloadB64))
    ) as Partial<SignedUrlTokenClaims>;
    if (
      claims.v !== 1 ||
      typeof claims.doc_id !== 'string' ||
      !claims.doc_id ||
      typeof claims.business_id !== 'string' ||
      !claims.business_id ||
      typeof claims.r2_key !== 'string' ||
      !claims.r2_key ||
      typeof claims.exp !== 'number' ||
      claims.exp < nowSec
    ) {
      return null;
    }
    return claims as SignedUrlTokenClaims;
  } catch {
    return null;
  }
}

export async function buildSignedStorageUrl(opts: {
  baseUrl?: string;
  documentId: string;
  businessId: string;
  r2Key: string;
  secret: string;
  expiresInSec?: number;
  nowSec?: number;
}): Promise<{ url: string; token: string; expires_at: string; expires_in_sec: number }> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(
    30,
    Math.min(
      MAX_SIGNED_URL_TTL_SEC,
      Math.trunc(Number(opts.expiresInSec || DEFAULT_SIGNED_URL_TTL_SEC))
    )
  );
  const exp = nowSec + ttl;
  const token = await signStorageUrlToken(
    {
      doc_id: opts.documentId,
      business_id: opts.businessId,
      r2_key: opts.r2Key,
      exp,
    },
    opts.secret
  );
  const cleanBase = String(opts.baseUrl || '').trim().replace(/\/+$/, '');
  const pathWithQuery = `/api/v2/storage/signed?token=${encodeURIComponent(token)}`;
  return {
    url: cleanBase ? `${cleanBase}${pathWithQuery}` : pathWithQuery,
    token,
    expires_at: new Date(exp * 1000).toISOString(),
    expires_in_sec: ttl,
  };
}
