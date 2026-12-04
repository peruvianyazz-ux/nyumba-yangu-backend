import type {
  ClockTamperCheckResult,
  SignedOfflineLicense,
  SignedOfflineLicensePayload,
} from './types.ts';

const DAY_MS = 86_400_000;
const CLOCK_SKEW_TOLERANCE_MS = 300_000; // 5 minutes tolerance for NTP drift

const textEncoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64Url: string): Uint8Array {
  const padded = b64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64Url.length + 3) % 4);
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

export function canonicalLicensePayloadString(payload: SignedOfflineLicensePayload): string {
  return JSON.stringify({
    v: 1,
    uid: String(payload.uid || ''),
    tier: payload.tier,
    max_tills: Math.max(1, Math.round(Number(payload.max_tills || 1))),
    max_branches: Math.max(1, Math.round(Number(payload.max_branches || 1))),
    issued_at_ms: Math.round(Number(payload.issued_at_ms || 0)),
    expires_at_ms: Math.round(Number(payload.expires_at_ms || 0)),
    grace_days: Math.max(0, Math.round(Number(payload.grace_days ?? 3))),
  });
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto subtle API unavailable');
  }
  return subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signOfflineLicense(
  payload: SignedOfflineLicensePayload,
  secret: string
): Promise<SignedOfflineLicense> {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) {
    throw new Error('License signing secret is required');
  }
  const normalized: SignedOfflineLicensePayload = {
    v: 1,
    uid: String(payload.uid || ''),
    tier: payload.tier,
    max_tills: Math.max(1, Math.round(Number(payload.max_tills || 1))),
    max_branches: Math.max(1, Math.round(Number(payload.max_branches || 1))),
    issued_at_ms: Math.round(Number(payload.issued_at_ms || Date.now())),
    expires_at_ms: Math.round(Number(payload.expires_at_ms || Date.now() + 30 * DAY_MS)),
    grace_days: Math.max(0, Math.round(Number(payload.grace_days ?? 3))),
  };
  const key = await importHmacKey(cleanSecret);
  const sigBuf = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    textEncoder.encode(canonicalLicensePayloadString(normalized))
  );
  return {
    payload: normalized,
    sig: toBase64Url(new Uint8Array(sigBuf)),
  };
}

export async function verifyOfflineLicenseSignature(
  license: SignedOfflineLicense | null | undefined,
  secret: string
): Promise<boolean> {
  if (!license || !license.payload || typeof license.sig !== 'string' || !license.sig) {
    return false;
  }
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) return false;
  try {
    const key = await importHmacKey(cleanSecret);
    const sigBytes = fromBase64Url(license.sig);
    const data = textEncoder.encode(canonicalLicensePayloadString(license.payload));
    const sigCopy = new Uint8Array(sigBytes.length);
    sigCopy.set(sigBytes);
    return await globalThis.crypto.subtle.verify('HMAC', key, sigCopy, data);
  } catch {
    return false;
  }
}

export function updateMonotonicLastSeen(currentLastSeenMs: number, nowMs = Date.now()): number {
  const prev = Number.isFinite(currentLastSeenMs) && currentLastSeenMs > 0 ? currentLastSeenMs : 0;
  const now = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : 0;
  return Math.max(prev, now);
}

export function evaluateOfflineLicenseState(opts: {
  license: SignedOfflineLicense | null | undefined;
  signatureValid?: boolean;
  nowMs?: number;
  lastSeenMs?: number;
  graceDays?: number;
}): ClockTamperCheckResult {
  const nowMs = Number.isFinite(opts.nowMs) ? Number(opts.nowMs) : Date.now();
  const lastSeenMs = Number.isFinite(opts.lastSeenMs) ? Number(opts.lastSeenMs) : 0;

  if (!opts.license || !opts.license.payload) {
    return {
      status: 'missing',
      allowed: false,
      days_remaining: 0,
      grace_days_remaining: 0,
      reason: 'No offline license cached. Connect once to issue a signed offline token.',
    };
  }

  if (opts.signatureValid === false) {
    return {
      status: 'invalid_signature',
      allowed: false,
      days_remaining: 0,
      grace_days_remaining: 0,
      reason: 'Offline license signature invalid. Reconnect to refresh your license.',
    };
  }

  if (lastSeenMs > 0 && nowMs + CLOCK_SKEW_TOLERANCE_MS < lastSeenMs) {
    return {
      status: 'clock_tampered',
      allowed: false,
      days_remaining: 0,
      grace_days_remaining: 0,
      reason:
        'System clock appears rolled back behind last verified checkout timestamp. Restore automatic date/time or reconnect.',
    };
  }

  const p = opts.license.payload;
  if (nowMs + CLOCK_SKEW_TOLERANCE_MS < p.issued_at_ms) {
    return {
      status: 'clock_tampered',
      allowed: false,
      days_remaining: 0,
      grace_days_remaining: 0,
      reason: 'Device clock is earlier than license issue timestamp. Sync device time.',
    };
  }

  const effectiveGraceDays = Math.max(
    0,
    Math.round(opts.graceDays ?? p.grace_days ?? 3)
  );
  const expiresAt = Number(p.expires_at_ms || 0);
  if (nowMs <= expiresAt) {
    return {
      status: 'valid',
      allowed: true,
      days_remaining: Math.max(1, Math.ceil((expiresAt - nowMs) / DAY_MS)),
      grace_days_remaining: effectiveGraceDays,
    };
  }

  const graceEndsAt = expiresAt + effectiveGraceDays * DAY_MS;
  if (nowMs <= graceEndsAt) {
    return {
      status: 'grace_period',
      allowed: true,
      days_remaining: 0,
      grace_days_remaining: Math.max(1, Math.ceil((graceEndsAt - nowMs) / DAY_MS)),
      reason: `Offline grace active (${Math.max(1, Math.ceil((graceEndsAt - nowMs) / DAY_MS))} day(s) left to reconnect).`,
    };
  }

  return {
    status: 'expired',
    allowed: false,
    days_remaining: 0,
    grace_days_remaining: 0,
    reason: 'Subscription & 3-day offline grace window expired. Reconnect to renew or refresh.',
  };
}
