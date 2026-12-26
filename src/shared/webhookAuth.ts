/**
 * F-07 remediation: merchant payment webhook token lifecycle & HMAC request signing.
 *
 * Problem being fixed (audit F-06/F-07): webhook tokens rode in URL paths with a
 * 5-year TTL. URL paths leak into access logs, proxies and error trackers far
 * more readily than headers.
 *
 * This module provides:
 * 1. Hardened TTL constants: tokens live for months (90 days), refreshed on
 *    legitimate merchant activity, instead of 5 years.
 * 2. Rotation: a merchant can rotate a rail token at any time; the previous
 *    token keeps working for a short grace window (48h) so in-flight provider
 *    callbacks registered with the old URL are not broken mid-transition.
 * 3. HMAC-signed request headers for merchant-controlled senders: when a rail
 *    uses `auth_mode: 'hmac'`, the callback URL carries only a non-secret
 *    *handle* in the path, and the secret token is used as an HMAC-SHA256 key
 *    over `${timestamp}.${rawBody}` sent in `x-maze-timestamp` /
 *    `x-maze-signature` headers. Providers that cannot attach headers (e.g.
 *    Safaricom Daraja) must keep `auth_mode: 'token'` — the direct STK flows
 *    enforce that and the runbook documents it.
 */

export type WebhookAuthMode = 'token' | 'hmac';

/** Webhook token lifetime: 90 days (was 5 years). Refreshed on merchant activity. */
export const WEBHOOK_TOKEN_TTL_SECONDS = 90 * 86_400;

/** Grace window during which the previous token still resolves after a rotation. */
export const WEBHOOK_GRACE_SECONDS = 48 * 3600;

/** Allowed clock skew for the HMAC timestamp header (anti-replay window). */
export const WEBHOOK_SIG_TOLERANCE_SECONDS = 300;

export const WEBHOOK_TIMESTAMP_HEADER = 'x-maze-timestamp';
export const WEBHOOK_SIGNATURE_HEADER = 'x-maze-signature';

export function sanitizeWebhookAuthMode(raw: unknown): WebhookAuthMode {
  return raw === 'hmac' ? 'hmac' : 'token';
}

/** Non-secret URL handle: identifies the merchant's webhook endpoint without being a credential. */
export function generateWebhookHandle(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function toHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message));
  return toHex(sig);
}

/**
 * Builds the HMAC request headers a merchant-controlled sender must attach:
 *   x-maze-timestamp: <unix seconds>
 *   x-maze-signature: v1=<hex(HMAC-SHA256(token, `${timestamp}.${rawBody}`))>
 */
export async function buildWebhookSignatureHeaders(
  secret: string,
  rawBody: string,
  timestampSeconds?: number
): Promise<Record<string, string>> {
  const ts = Math.floor(
    typeof timestampSeconds === 'number' && Number.isFinite(timestampSeconds)
      ? timestampSeconds
      : Date.now() / 1000
  );
  const sig = await hmacSha256Hex(String(secret || ''), `${ts}.${rawBody}`);
  return {
    [WEBHOOK_TIMESTAMP_HEADER]: String(ts),
    [WEBHOOK_SIGNATURE_HEADER]: `v1=${sig}`,
  };
}

export interface WebhookSignatureInput {
  secret: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  rawBody: string;
  /** Test hook; defaults to now. */
  nowSeconds?: number;
}

/**
 * Verifies an HMAC-signed webhook request. Returns false for:
 * - missing/non-numeric timestamp, or timestamps outside the ±5 min window
 *   (replay protection),
 * - signatures not in `v1=<hex>` form,
 * - signature mismatch (constant-time comparison).
 */
export async function verifyWebhookSignature(input: WebhookSignatureInput): Promise<boolean> {
  const tsRaw = String(input.timestampHeader || '').trim();
  const sigRaw = String(input.signatureHeader || '').trim();
  if (!tsRaw || !sigRaw) return false;

  const ts = Number(tsRaw);
  if (!Number.isFinite(ts) || !Number.isInteger(ts) || ts <= 0) return false;

  const now = Math.floor(
    typeof input.nowSeconds === 'number' && Number.isFinite(input.nowSeconds)
      ? input.nowSeconds
      : Date.now() / 1000
  );
  if (Math.abs(now - ts) > WEBHOOK_SIG_TOLERANCE_SECONDS) return false;

  const m = sigRaw.match(/^v1=([a-f0-9]{64})$/i);
  if (!m) return false;

  const expected = await hmacSha256Hex(String(input.secret || ''), `${ts}.${input.rawBody}`);
  return constantTimeEqualHex(m[1].toLowerCase(), expected);
}

/** True when a request carries our webhook signature headers (opt-in HMAC layer). */
export function hasWebhookSignatureHeaders(
  timestampHeader: string | null,
  signatureHeader: string | null
): boolean {
  return Boolean(String(timestampHeader || '').trim()) && Boolean(String(signatureHeader || '').trim());
}
