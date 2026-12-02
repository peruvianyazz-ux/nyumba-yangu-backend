import { argon2idAsync } from '@noble/hashes/argon2.js';

export const ARGON2ID_PARAMS = {
  /** 4 MiB memory cost — Worker-safe within 128 MB isolate limits while enforcing strong memory-hardness */
  m: 4096,
  /** 3 iterations (~245ms async with cooperative event-loop yielding) */
  t: 3,
  /** Single-lane execution */
  p: 1,
  /** 256-bit digest */
  dkLen: 32,
  /** Yield back to the event loop every 4ms so concurrent HTTP requests stay responsive */
  asyncTick: 4,
} as const;

export const MAX_CONCURRENT_ARGON2 = 4;
export const MAX_ARGON2_QUEUE = 64;

const MAX_VERIFY_MEMORY_KIB = 65_536;
const MAX_VERIFY_TIME = 16;
const MAX_VERIFY_PARALLEL = 4;
const PHC_PREFIX = '$argon2id$';

const TEXT_ENCODER = new TextEncoder();
const DUMMY_PASSWORD = TEXT_ENCODER.encode('maze-dummy-timing-check');
const DUMMY_SALT = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

export class Argon2BusyError extends Error {
  status = 503;
  retryAfter = 2;
  constructor(message = 'Authentication service is temporarily busy. Please try again in a moment.') {
    super(message);
    this.name = 'Argon2BusyError';
  }
}

const ACTIVE_SLOT_TTL_MS = 30_000;
const WAITER_SLOT_TTL_MS = 2_000;
const MAX_ARGON2_WAIT_MS = 20_000;
const ARGON2_POLL_MS = 12;

const activeSlots = new Map<symbol, number>();
const waiterSlots = new Map<symbol, number>();

function pruneExpiredSlots(now: number): void {
  for (const [token, expiresAt] of activeSlots) {
    if (expiresAt <= now) activeSlots.delete(token);
  }
  for (const [token, expiresAt] of waiterSlots) {
    if (expiresAt <= now) waiterSlots.delete(token);
  }
}

async function withArgon2Gate<T>(task: () => Promise<T>): Promise<T> {
  const slotToken = Symbol('argon2_slot');
  let now = Date.now();
  pruneExpiredSlots(now);

  if (activeSlots.size >= MAX_CONCURRENT_ARGON2) {
    if (waiterSlots.size >= MAX_ARGON2_QUEUE) {
      throw new Argon2BusyError();
    }
    const waitStart = now;
    waiterSlots.set(slotToken, now + WAITER_SLOT_TTL_MS);
    try {
      while (activeSlots.size >= MAX_CONCURRENT_ARGON2) {
        if (Date.now() - waitStart >= MAX_ARGON2_WAIT_MS) {
          throw new Argon2BusyError();
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, ARGON2_POLL_MS);
        });
        now = Date.now();
        pruneExpiredSlots(now);
        waiterSlots.set(slotToken, now + WAITER_SLOT_TTL_MS);
      }
    } finally {
      waiterSlots.delete(slotToken);
    }
  }

  activeSlots.set(slotToken, Date.now() + ACTIVE_SLOT_TTL_MS);
  try {
    return await task();
  } finally {
    activeSlots.delete(slotToken);
  }
}

export function getArgon2GateStats(): { active: number; queued: number } {
  pruneExpiredSlots(Date.now());
  return { active: activeSlots.size, queued: waiterSlots.size };
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_ALPHABET.length; i += 1) {
  B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i;
}

export function bytesToBase64NoPad(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_ALPHABET[(triplet >>> 18) & 63];
    out += B64_ALPHABET[(triplet >>> 12) & 63];
    if (hasB1) out += B64_ALPHABET[(triplet >>> 6) & 63];
    if (hasB2) out += B64_ALPHABET[triplet & 63];
  }
  return out;
}

export function base64NoPadToBytes(b64: string): Uint8Array | null {
  const clean = b64.replace(/=+$/, '');
  if (!clean || clean.length % 4 === 1) return null;
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = i + 2 < clean.length ? clean.charCodeAt(i + 2) : -1;
    const c3 = i + 3 < clean.length ? clean.charCodeAt(i + 3) : -1;
    if (c0 >= 128 || c1 >= 128 || (c2 >= 0 && c2 >= 128) || (c3 >= 0 && c3 >= 128)) {
      return null;
    }
    const v0 = B64_LOOKUP[c0];
    const v1 = B64_LOOKUP[c1];
    const v2 = c2 >= 0 ? B64_LOOKUP[c2] : 0;
    const v3 = c3 >= 0 ? B64_LOOKUP[c3] : 0;
    if (v0 < 0 || v1 < 0 || (c2 >= 0 && v2 < 0) || (c3 >= 0 && v3 < 0)) {
      return null;
    }
    const triplet = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outIdx++] = (triplet >>> 16) & 0xff;
    if (c2 >= 0) out[outIdx++] = (triplet >>> 8) & 0xff;
    if (c3 >= 0) out[outIdx++] = triplet & 0xff;
  }
  return out;
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function constantTimeEqualText(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isArgon2Hash(hash: string | null | undefined): boolean {
  return typeof hash === 'string' && hash.startsWith(PHC_PREFIX);
}

export interface ParsedArgon2Phc {
  version: number;
  m: number;
  t: number;
  p: number;
  salt: Uint8Array;
  digest: Uint8Array;
}

export function parseArgon2Phc(phc: string): ParsedArgon2Phc | null {
  if (typeof phc !== 'string' || !phc.startsWith(PHC_PREFIX)) return null;
  const parts = phc.split('$');
  // Expected: ['', 'argon2id', 'v=19', 'm=...,t=...,p=...', '<salt>', '<digest>']
  if (parts.length !== 6) return null;
  const verMatch = /^v=(\d+)$/.exec(parts[2]);
  if (!verMatch) return null;
  const version = Number.parseInt(verMatch[1], 10);
  if (version !== 19) return null;

  const paramMatch = /^m=(\d+),t=(\d+),p=(\d+)$/.exec(parts[3]);
  if (!paramMatch) return null;
  const m = Number.parseInt(paramMatch[1], 10);
  const t = Number.parseInt(paramMatch[2], 10);
  const p = Number.parseInt(paramMatch[3], 10);
  if (
    !Number.isInteger(m) ||
    !Number.isInteger(t) ||
    !Number.isInteger(p) ||
    m < 8 ||
    m > MAX_VERIFY_MEMORY_KIB ||
    t < 1 ||
    t > MAX_VERIFY_TIME ||
    p < 1 ||
    p > MAX_VERIFY_PARALLEL
  ) {
    return null;
  }

  const salt = base64NoPadToBytes(parts[4]);
  const digest = base64NoPadToBytes(parts[5]);
  if (!salt || !digest || salt.length < 8 || salt.length > 64 || digest.length < 16 || digest.length > 64) {
    return null;
  }

  return { version, m, t, p, salt, digest };
}

export async function hashPasswordArgon2id(
  password: string,
  opts?: { m?: number; t?: number; p?: number; dkLen?: number }
): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const m = opts?.m ?? ARGON2ID_PARAMS.m;
  const t = opts?.t ?? ARGON2ID_PARAMS.t;
  const p = opts?.p ?? ARGON2ID_PARAMS.p;
  const dkLen = opts?.dkLen ?? ARGON2ID_PARAMS.dkLen;
  const pwBytes = TEXT_ENCODER.encode(password || '');

  const digest = await withArgon2Gate(() =>
    argon2idAsync(pwBytes, salt, {
      m,
      t,
      p,
      dkLen,
      version: 0x13,
      asyncTick: ARGON2ID_PARAMS.asyncTick,
    })
  );

  return `$argon2id$v=19$m=${m},t=${t},p=${p}$${bytesToBase64NoPad(salt)}$${bytesToBase64NoPad(digest)}`;
}

export async function verifyPasswordHash(
  password: string,
  stored: { hash: string; salt?: string | null; iterations?: number | null },
  legacyPbkdf2HexFn: (password: string, saltHex: string, iterations: number) => Promise<string>
): Promise<{ ok: boolean; needsUpgrade: boolean }> {
  const storedHash = String(stored.hash || '');
  if (!storedHash) {
    return { ok: false, needsUpgrade: false };
  }

  if (isArgon2Hash(storedHash)) {
    const parsed = parseArgon2Phc(storedHash);
    if (!parsed) {
      return { ok: false, needsUpgrade: false };
    }
    const pwBytes = TEXT_ENCODER.encode(password || '');
    const candidate = await withArgon2Gate(() =>
      argon2idAsync(pwBytes, parsed.salt, {
        m: parsed.m,
        t: parsed.t,
        p: parsed.p,
        dkLen: parsed.digest.length,
        version: 0x13,
        asyncTick: ARGON2ID_PARAMS.asyncTick,
      })
    );
    const ok = constantTimeEqualBytes(candidate, parsed.digest);
    const needsUpgrade =
      ok &&
      (parsed.m < ARGON2ID_PARAMS.m ||
        parsed.t < ARGON2ID_PARAMS.t ||
        parsed.p < ARGON2ID_PARAMS.p);
    return { ok, needsUpgrade };
  }

  const saltHex = String(stored.salt || '');
  if (!saltHex) {
    return { ok: false, needsUpgrade: false };
  }
  const iterations = Number(stored.iterations || 100_000) || 100_000;
  const candidateHex = await legacyPbkdf2HexFn(password || '', saltHex, iterations);
  const ok = constantTimeEqualText(candidateHex, storedHash);
  return { ok, needsUpgrade: ok };
}

export async function dummyPasswordCheck(): Promise<void> {
  await withArgon2Gate(() =>
    argon2idAsync(DUMMY_PASSWORD, DUMMY_SALT, {
      m: ARGON2ID_PARAMS.m,
      t: ARGON2ID_PARAMS.t,
      p: ARGON2ID_PARAMS.p,
      dkLen: ARGON2ID_PARAMS.dkLen,
      version: 0x13,
      asyncTick: ARGON2ID_PARAMS.asyncTick,
    })
  );
}
