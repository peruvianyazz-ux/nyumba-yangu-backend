import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { searchKenyaCatalog500k } from './src/shared/kenyaCatalog500k.ts';
import { WEBHOOK_SIGNATURE_HEADER, WEBHOOK_TIMESTAMP_HEADER } from './src/shared/webhookAuth.ts';
import { estimateKenyaCorridorFare, searchKenyaRoutes } from './src/shared/kenyaTransportRoutes.ts';
import { LISTS, SEP, stripStaticProducts } from './src/shared/syncCore.ts';
import type { SyncChange, TransportMode } from './src/shared/types.ts';
import {
  Argon2BusyError,
} from './src/shared/passwordHash.ts';
import { normalizeShopperPhone } from './src/shared/shopperIdentity.ts';
import {
  assertTestAccountsAllowed,
  classifyRuntimeEnvironment,
  isCorsOriginAllowed,
  isEnvironmentConfigError,
  isSecuritySecretError,
  isTestAccountsDisabledError,
} from './src/shared/runtimeEnv.ts';
import {
  ApiError,
  decodePayload,
  encodePayload,
  HouseholdStore,
  IP_LOGIN_LIMIT,
  MAX_ENCRYPTED_BLOB_WIRE_BYTES,
  rateDigest,
  SIGNUP_IP_LIMIT,
  StorageError,
  type StoredUserRecord,
  tokenDigest,
  USER_LOGIN_LIMIT,
  WRONG_LOGIN,
} from './server/storage.ts';
import {
  signStaffToken,
  STAFF_TOKEN_TTL_SECONDS,
  verifyStaffToken,
} from './worker/modules/_shared/staffToken.ts';
import { CANONICAL_ROLE_PERMISSIONS } from './src/shared/orgRbac/permissions.ts';
import { canManageRole, isAssignableRole } from './src/shared/orgRbac/assignableRoles.ts';

const MAX_USERNAME_LEN = 64;
const MAX_PASSWORD_LEN = 200;
const MAX_CHANGES = 5000;
const SESSION_COOKIE = 'maze_session';

// F-02: budgets for anonymous marketplace checkout/claim traffic. These ride the
// shared fixed-window limiter (WINDOW_SECONDS = 300), so they are per-5-minute
// budgets. Calibrate against real checkout volumes before shipping; they are
// deliberately generous for normal shoppers and tight for spammers.
const MARKETPLACE_ORDER_IP_LIMIT = 12;
const MARKETPLACE_ORDER_PHONE_LIMIT = 3;
const MARKETPLACE_CLAIM_IP_LIMIT = 10;

const VALID_KINDS = new Set([
  'products',
  'purchases',
  'subscriptions',
  'plans',
  'shopping_items',
  'trips',
  'habits',
  'custom_categories',
  'custom_cadences',
  'habit_day',
  'month_field',
]);

let cachedStore: HouseholdStore | null = null;
function getStore(): HouseholdStore {
  if (!cachedStore) {
    cachedStore = HouseholdStore.create();
  }
  return cachedStore;
}

function clientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

type RequestDeviceMetadata = { device_id?: string; device_type?: string; device_name?: string; os?: string; os_version?: string; browser?: string; browser_version?: string; firmware?: string };
function deviceMetadataFromBody(body: Record<string, unknown>): RequestDeviceMetadata {
  const clean = (key: keyof RequestDeviceMetadata, max: number) => typeof body[key] === 'string' ? String(body[key]).trim().slice(0, max) : undefined;
  const id = clean('device_id', 64);
  return { ...(id && /^[a-f0-9-]{36}$/i.test(id) ? { device_id: id } : {}), device_type: clean('device_type', 24), device_name: clean('device_name', 80), os: clean('os', 40), os_version: clean('os_version', 32), browser: clean('browser', 40), browser_version: clean('browser_version', 32), firmware: clean('firmware', 64) };
}
function deviceLabelFromReq(req: Request, device?: RequestDeviceMetadata): string {
  if (device?.device_name || device?.device_type || device?.os) return [device.device_name, device.device_type, device.os && [device.os, device.os_version].filter(Boolean).join(' ')].filter(Boolean).join(' · ').slice(0, 80);
  const ua = (req.header('user-agent') || '').toLowerCase();
  if (ua.includes('android')) return 'Android · Web Browser';
  if (ua.includes('windows')) return 'Windows · Web Browser';
  if (ua.includes('iphone') || ua.includes('ipad')) return 'iOS · Safari';
  if (ua.includes('macintosh')) return 'macOS · Browser';
  if (ua.includes('linux')) return 'Linux · Browser';
  return 'Maze Web Session';
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie || '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  return req.secure || req.header('x-forwarded-proto') === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string, persistent: boolean): void {
  const https = isHttpsRequest(req);
  const attrs = [`${SESSION_COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly'];
  if (persistent) {
    attrs.push('Max-Age=2592000');
  }
  if (https) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const attrs = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (https) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const auth = req.header('authorization') || '';
  const space = auth.indexOf(' ');
  if (space > 0) {
    const scheme = auth.slice(0, space).toLowerCase();
    const val = auth.slice(space + 1).trim();
    if (scheme === 'bearer' && val) {
      return { token: val, viaCookie: false };
    }
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE]) {
    return { token: cookies[SESSION_COOKIE], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function assertCsrfIfCookie(req: Request, viaCookie: boolean): void {
  if (!viaCookie || req.method === 'GET' || req.method === 'HEAD') return;
  if (req.header('x-requested-with')) return;
  const origin = req.header('origin');
  const host = req.header('x-forwarded-host') || req.header('host');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return;
    } catch {
      // fall through
    }
  }
  throw new ApiError(403, 'Cross-site request blocked');
}

function requireText(body: Record<string, unknown>, field: string, maxLen = 254): string {
  const val = body[field];
  if (typeof val !== 'string' || val.trim().length < 1 || val.trim().length > maxLen) {
    throw new ApiError(400, `Missing or invalid ${field}`);
  }
  return val;
}

function requireCredentials(body: Record<string, unknown>): { username: string; password: string } {
  const username = body.username;
  const password = body.password;
  if (
    typeof username !== 'string' ||
    typeof password !== 'string' ||
    username.trim().length < 1 ||
    username.trim().length > MAX_USERNAME_LEN ||
    password.length < 1 ||
    password.length > MAX_PASSWORD_LEN
  ) {
    throw new ApiError(400, 'Enter a username and password');
  }
  return { username, password };
}

function requireThreadArg(body: Record<string, unknown>): string | null {
  const thread = body.thread;
  if (thread === undefined || thread === null) return null;
  if (typeof thread !== 'string' || thread.length > 64) {
    throw new ApiError(400, 'Invalid conversation');
  }
  return thread;
}

function validateSyncChange(change: unknown): SyncChange {
  if (!change || typeof change !== 'object' || Array.isArray(change)) {
    throw new ApiError(400, 'Invalid change');
  }
  const rec = change as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length !== 4 || !('kind' in rec && 'key' in rec && 'base' in rec && 'new' in rec)) {
    throw new ApiError(400, 'Invalid change');
  }
  const kind = rec.kind;
  const key = rec.key;
  const nextVal = rec.new;
  if (typeof kind !== 'string' || !VALID_KINDS.has(kind) || typeof key !== 'string') {
    throw new ApiError(400, 'Invalid change');
  }
  if (nextVal !== null && nextVal !== undefined) {
    if (kind in LISTS) {
      const idField = LISTS[kind as keyof typeof LISTS];
      if (!nextVal || typeof nextVal !== 'object' || Array.isArray(nextVal)) {
        throw new ApiError(400, 'Invalid change');
      }
      const val = (nextVal as Record<string, unknown>)[idField];
      if (typeof val !== 'string' || (kind === 'products' ? val.toLowerCase() : val) !== key) {
        throw new ApiError(400, 'Invalid change');
      }
    } else if (kind === 'habits' || kind === 'custom_categories' || kind === 'custom_cadences') {
      if (nextVal !== key) throw new ApiError(400, 'Invalid change');
    } else if (kind === 'habit_day') {
      const parts = key.split(SEP);
      if (nextVal !== true || parts.length !== 3 || !/^\d+$/.test(parts[2])) {
        throw new ApiError(400, 'Invalid change');
      }
    } else {
      const parts = key.split(SEP);
      if (parts.length !== 2 || parts[1] === 'habit_days') {
        throw new ApiError(400, 'Invalid change');
      }
    }
  }
  return {
    kind: kind as SyncChange['kind'],
    key,
    base: rec.base,
    new: rec.new,
  };
}

function wrap(
  fn: (req: Request, res: Response) => Promise<void>
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    Promise.resolve()
      .then(() => {
        classifyRuntimeEnvironment();
        return fn(req, res);
      })
      .catch((err) => {
        if (isSecuritySecretError(err)) {
          res.status(err.status).json({ error: err.message, code: err.code });
          return;
        }
        if (isTestAccountsDisabledError(err)) {
          res.status(err.status).json({ error: err.message, code: err.code });
          return;
        }
        if (isEnvironmentConfigError(err)) {
          res.status(err.status).json({ error: err.message, code: err.code });
          return;
        }
        if (err instanceof ApiError) {
          if (err.retry_after) {
            res.setHeader('Retry-After', String(err.retry_after));
          }
          const payload: Record<string, unknown> = { error: err.message };
          if (err.code) payload.code = err.code;
          if (err.retry_after) payload.retry_after = err.retry_after;
          res.status(err.status).json(payload);
          return;
        }
        if (err instanceof Argon2BusyError) {
          res.setHeader('Retry-After', String(err.retryAfter));
          res.status(err.status).json({ error: err.message, retry_after: err.retryAfter });
          return;
        }
        if (err instanceof StorageError) {
          console.warn('[storage]', err.message);
          res.status(503).json({ error: 'Online storage is unavailable. Please try again.' });
          return;
        }
        console.error('[api]', err);
        if (res.headersSent) {
          next(err);
          return;
        }
      res.status(500).json({ error: 'Something went wrong. Please try again.' });
    });
  };
}

async function gateRateLimit(req: Request, store: HouseholdStore, identifier: string) {
  const userKey = `u:${rateDigest(identifier.trim().toLowerCase())}`;
  const ipKey = `i:${rateDigest(clientIp(req))}`;
  const wait = await store.checkRateLimit([
    [userKey, USER_LOGIN_LIMIT],
    [ipKey, IP_LOGIN_LIMIT],
  ]);
  if (wait > 0) {
    throw new ApiError(
      429,
      `Too many wrong attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
      undefined,
      wait
    );
  }
  return { userKey, ipKey };
}

async function checkedUser(req: Request, store: HouseholdStore, body: Record<string, unknown>) {
  const { username, password } = requireCredentials(body);
  const { userKey, ipKey } = await gateRateLimit(req, store, username);
  const { user, error } = await store.verifyCredentials(username, password, true);
  if (!user) {
    if (error === WRONG_LOGIN) {
      await store.recordFailures([userKey, ipKey]);
    }
    throw new ApiError(401, error || WRONG_LOGIN);
  }
  await store.clearFailure(userKey);
  return user;
}

async function requireSession(
  req: Request
): Promise<{ store: HouseholdStore; user: StoredUserRecord; token: string; body: Record<string, unknown> }> {
  const { token, viaCookie } = extractToken(req);
  if (!token) {
    throw new ApiError(401, 'Please sign in again');
  }
  assertCsrfIfCookie(req, viaCookie);
  const store = getStore();
  const user = await store.userForToken(token);
  if (!user || user.pending || user.approved === false) {
    throw new ApiError(401, 'Please sign in again');
  }
  if ((await store.tokenScope(token, user.role)) === 'signin') {
    throw new ApiError(403, 'Sign in with your company ID and password to continue.', 'SIGNIN_REQUIRED');
  }
  const body =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
  return { store, user, token, body };
}

/**
 * F-02: resolve the session user behind an optional marketplace request without
 * hard-failing anonymous storefront shoppers. A stale or missing token simply
 * downgrades the caller to the throttled guest flow; cookie-based requests still
 * go through the same CSRF check as every other mutating route.
 */
async function resolveOptionalSessionUser(
  req: Request,
  store: HouseholdStore
): Promise<StoredUserRecord | null> {
  const { token, viaCookie } = extractToken(req);
  if (!token) return null;
  assertCsrfIfCookie(req, viaCookie);
  const user = await store.userForToken(token);
  if (!user || user.pending || user.approved === false) return null;
  return user;
}

/**
 * F-02: guest-budget gate for the anonymous marketplace endpoints. Applied only
 * when no valid session backs the request, so logged-in callers are unaffected.
 * Counts every gated attempt (success or failure) to bound order-row writes and
 * vendor M-Pesa STK pushes triggered by anonymous checkout spam.
 */
async function gateMarketplaceGuest(
  req: Request,
  store: HouseholdStore,
  body: Record<string, unknown>,
  opts: { phoneBudget: boolean; ipLimit: number; phoneLimit: number }
): Promise<void> {
  const ipKey = `mktord:ip:${rateDigest(clientIp(req))}`;
  const phoneKey = `mktord:phone:${rateDigest(normalizeShopperPhone(body.shopper_phone))}`;
  const checks: Array<[string, number]> = opts.phoneBudget
    ? [
        [ipKey, opts.ipLimit],
        [phoneKey, opts.phoneLimit],
      ]
    : [[ipKey, opts.ipLimit]];
  const wait = await store.checkRateLimit(checks);
  if (wait > 0) {
    throw new ApiError(
      429,
      'Too many requests. Please slow down briefly and try again.',
      undefined,
      wait
    );
  }
  const keys = opts.phoneBudget ? [ipKey, phoneKey] : [ipKey];
  await store.recordFailures(keys);
}

const app = express();
app.set('trust proxy', 1);
app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      (req as { rawBody?: string }).rawBody = Buffer.isBuffer(buf) ? buf.toString('utf8') : '';
    },
  })
);

// F-07: webhook HMAC signature headers + raw body for the callback handlers.
function extractWebhookAuth(req: Request): {
  rawBody?: string;
  timestamp?: string | null;
  signature?: string | null;
} {
  return {
    rawBody: (req as Request & { rawBody?: string }).rawBody,
    timestamp: req.header(WEBHOOK_TIMESTAMP_HEADER) || null,
    signature: req.header(WEBHOOK_SIGNATURE_HEADER) || null,
  };
}

function resolveNodeRequestOrigin(
  req?: Pick<Request, 'secure' | 'header'>
): string | null {
  if (!req) return null;
  const rawHost = String(req.header('host') || '').trim();
  if (!rawHost || /[\s/@?#\\]/.test(rawHost)) {
    return null;
  }
  const proto = isHttpsRequest(req as Request) ? 'https' : 'http';
  try {
    const parsed = new URL(`${proto}://${rawHost}`);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash ||
      parsed.origin === 'null'
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isAllowedNodeCorsOrigin(
  origin: string | undefined,
  req?: Pick<Request, 'secure' | 'header'>,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return isCorsOriginAllowed({
    origin,
    requestOrigin: resolveNodeRequestOrigin(req),
    allowedOrigins: env.ALLOWED_ORIGINS,
    runtimeInput: {
      ENVIRONMENT: env.ENVIRONMENT,
      NODE_ENV: env.NODE_ENV,
      VERCEL: env.VERCEL,
    },
  });
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const origin = req.header('origin');
  if (isAllowedNodeCorsOrigin(origin, req)) {
    res.setHeader('Access-Control-Allow-Origin', origin!);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Requested-With, X-Store-Key, X-File-Mime, Idempotency-Key, X-Staff-Role, X-Business-Id'
    );
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.all(
  /^\/api\/v2\/commerce\/.*/,
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const result = await store.handleCommerceRequest(
      user,
      req.method.toUpperCase(),
      req.path,
      (req.query || {}) as Record<string, unknown>,
      body
    );
    res.status(result.status).json(result.payload);
  })
);

app.use((req, res, next) => {
  if (req.path === '/api/v2' || req.path.startsWith('/api/v2/')) {
    res.status(501).json({
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'This v2 API route is served only by Cloudflare Workers.',
      },
    });
    return;
  }
  next();
});

// ---------- Health & Session Restoration ----------
app.get(
  '/api/ping',
  wrap(async (_req, res) => {
    res.json({ ok: true });
  })
);

app.get(
  '/api/firebase-config',
  wrap(async (_req, res) => {
    const runtimeEnv = classifyRuntimeEnvironment();
    let fallback: {
      apiKey?: string;
      authDomain?: string;
      projectId?: string;
      appId?: string;
      storageBucket?: string;
      messagingSenderId?: string;
      firestoreDatabaseId?: string;
    } = {};
    if (runtimeEnv.isProduction) {
      try {
        const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
        if (fs.existsSync(cfgPath)) {
          fallback = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        }
      } catch {
        // ignore missing fallback file
      }
    }
    const apiKey = (process.env.FIREBASE_API_KEY || fallback.apiKey || '').trim();
    const authDomain = (process.env.FIREBASE_AUTH_DOMAIN || fallback.authDomain || '').trim();
    const projectId = (process.env.FIREBASE_PROJECT_ID || fallback.projectId || '').trim();
    if (runtimeEnv.isStagingOrPreview && projectId === 'maze-nyumba-yangu') {
      res.status(500).json({
        error: 'Production Firebase configuration cannot be served in staging or preview.',
        code: 'INVALID_ENVIRONMENT_CONFIG',
      });
      return;
    }
    const matchesFallbackProject = Boolean(projectId && fallback.projectId && projectId === fallback.projectId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      apiKey,
      authDomain,
      projectId,
      ...(matchesFallbackProject && fallback.appId ? { appId: fallback.appId } : {}),
      ...(matchesFallbackProject && fallback.storageBucket
        ? { storageBucket: fallback.storageBucket }
        : {}),
      ...(matchesFallbackProject && fallback.messagingSenderId
        ? { messagingSenderId: fallback.messagingSenderId }
        : {}),
      ...(matchesFallbackProject && fallback.firestoreDatabaseId
        ? { firestoreDatabaseId: fallback.firestoreDatabaseId }
        : {}),
    });
  })
);

app.get(
  '/api/session',
  wrap(async (req, res) => {
    const { token } = extractToken(req);
    if (!token) {
      res.status(401).json({ error: 'Not signed in' });
      return;
    }
    const store = getStore();
    let user: StoredUserRecord | null = null;
    try {
      user = await store.userForToken(token);
    } catch (err) {
      if (isTestAccountsDisabledError(err)) {
        clearSessionCookie(req, res);
      }
      throw err;
    }
    if (!user || user.pending || user.approved === false) {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Please sign in again' });
      return;
    }
    const signinOnly = (await store.tokenScope(token, user.role)) === 'signin';
    res.json({
      token,
      username: user.username,
      uid: user.uid,
      admin: Boolean(user.admin),
      role: user.role || (user.admin ? 'admin' : 'consumer'),
      email: user.email,
      phone_number: user.phone_number || null,
      auth_provider: user.auth_provider || 'password',
      has_local_password: user.has_local_password !== false,
      msg_visible: Boolean(user.msg_visible),
      vendor_profile: user.vendor_profile || null,
      vault_envelope: signinOnly ? null : await store.vaultEnvelopeForUid(user.uid),
      ...(signinOnly ? { signin_only: true } : {}),
    });
  })
);

// ---------- Authentication, Signup, Recovery & Sessions ----------
app.post(
  '/api/sign-in',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const { username, password } = requireCredentials(body);
    const store = getStore();
    const { userKey, ipKey } = await gateRateLimit(req, store, username);
    try {
      const device = deviceMetadataFromBody(body);\n      const result = await store.signIn(username, password, deviceLabelFromReq(req, device), body.dashboard_only === true, device);
      await store.clearFailure(userKey);
      if (body.web_cookie !== false) {
        setSessionCookie(req, res, result.token, body.remember !== false);
      }
      res.json(result);
    } catch (err) {
      if (err instanceof ApiError && err.message === WRONG_LOGIN) {
        await store.recordFailures([userKey, ipKey]);
      }
      throw err;
    }
  })
);

app.post(
  '/api/auth/firebase',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const idToken = requireText(body, 'id_token', 8192);
    const role = body.role === 'vendor' ? 'vendor' : 'consumer';
    const store = getStore();
    const device = deviceMetadataFromBody(body);\n    const result = await store.authenticateOrCreateFirebaseUser(
      {
        id_token: idToken,
        role,
        vendor_profile: 'vendor_profile' in body ? body.vendor_profile : undefined,
        dashboard_only: body.dashboard_only === true,
      },
      deviceLabelFromReq(req, device),
      device
    );
    if (body.web_cookie !== false) {
      setSessionCookie(req, res, result.token, body.remember !== false);
    }
    res.json(result);
  })
);

app.post(
  '/api/signup',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    if (body.accepted_terms === false) {
      throw new ApiError(400, 'Please accept the Terms of Service and Privacy Policy');
    }
    const username = requireText(body, 'username', MAX_USERNAME_LEN);
    const email = requireText(body, 'email', 254);
    const password = requireText(body, 'password', MAX_PASSWORD_LEN);
    const role = body.role === 'vendor' ? 'vendor' : 'consumer';
    const store = getStore();
    const ipKey = `s:${rateDigest(clientIp(req))}`;
    const wait = await store.checkRateLimit([[ipKey, SIGNUP_IP_LIMIT]]);
    if (wait > 0) {
      throw new ApiError(
        429,
        `Too many sign-up attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
        undefined,
        wait
      );
    }
    await store.recordFailures([ipKey]);
    res.json(
      await store.startSignup(
        username,
        email,
        password,
        role,
        body.vendor_profile,
        body.vault_envelope
      )
    );
  })
);

app.post(
  '/api/set-email',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const store = getStore();
    const user = await checkedUser(req, store, body);
    const email = requireText(body, 'email', 254);
    res.json(await store.setEmailForExistingUser(user, email));
  })
);

app.post(
  '/api/resend-code',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const store = getStore();
    const user = await checkedUser(req, store, body);
    res.json(await store.resendVerificationCode(user));
  })
);

app.post(
  '/api/verify-email',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const store = getStore();
    const user = await checkedUser(req, store, body);
    const code = requireText(body, 'code', 20);
    const device = deviceMetadataFromBody(body);\n    const result = await store.confirmEmailCode(user, code, deviceLabelFromReq(req, device), body.dashboard_only === true, device);
    if (body.web_cookie !== false) {
      setSessionCookie(req, res, result.token, body.remember !== false);
    }
    res.json(result);
  })
);

app.post(
  '/api/forgot-password/start',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const identifier = requireText(body, 'identifier', 254);
    const store = getStore();
    const ipKey = `rp:${rateDigest(clientIp(req))}`;
    const wait = await store.checkRateLimit([[ipKey, SIGNUP_IP_LIMIT]]);
    if (wait > 0) {
      throw new ApiError(
        429,
        `Too many reset attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
        undefined,
        wait
      );
    }
    await store.recordFailures([ipKey]);
    res.json(await store.startPasswordReset(identifier));
  })
);

app.post(
  '/api/forgot-password/envelope',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const identifier = requireText(body, 'identifier', 254);
    const code = requireText(body, 'code', 20);
    const store = getStore();
    const ipKey = `rp:${rateDigest(clientIp(req))}`;
    const wait = await store.checkRateLimit([[ipKey, SIGNUP_IP_LIMIT]]);
    if (wait > 0) {
      throw new ApiError(
        429,
        `Too many reset attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
        undefined,
        wait
      );
    }
    await store.recordFailures([ipKey]);
    res.json(await store.issuePasswordResetEnvelope(identifier, code));
  })
);

app.post(
  '/api/forgot-password/confirm',
  wrap(async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const identifier = requireText(body, 'identifier', 254);
    const resetToken = typeof body.reset_token === 'string' ? body.reset_token.trim() : '';
    const code = resetToken ? '' : requireText(body, 'code', 20);
    const newPassword = requireText(body, 'new_password', MAX_PASSWORD_LEN);
    const wrappedDekPw = typeof body.wrapped_dek_pw === 'string' ? body.wrapped_dek_pw : undefined;
    const store = getStore();
    res.json(
      await store.confirmPasswordReset(identifier, code, newPassword, {
        resetToken: resetToken || undefined,
        wrappedDekPw,
      })
    );
  })
);

app.post(
  '/api/change-password',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const currentPassword =
      user.has_local_password === false
        ? typeof body.current_password === 'string'
          ? body.current_password
          : ''
        : requireText(body, 'current_password', MAX_PASSWORD_LEN);
    const newPassword = requireText(body, 'new_password', MAX_PASSWORD_LEN);
    const wrappedDekPw = typeof body.wrapped_dek_pw === 'string' ? body.wrapped_dek_pw : undefined;
    const newToken = await store.changePassword(
      user,
      currentPassword,
      newPassword,
      deviceLabelFromReq(req),
      wrappedDekPw
    );
    if (parseCookies(req)[SESSION_COOKIE] || body.web_cookie) {
      setSessionCookie(req, res, newToken, true);
    }
    res.json({ ok: true, token: newToken });
  })
);

app.post(
  '/api/username',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const nextName = requireText(body, 'new_username', 64);
    const username = await store.renameUsername(user, nextName);
    res.json({ username });
  })
);

app.post(
  '/api/profile/settings',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    if ((body.enable_vendor === true || 'vendor_profile' in body) && user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Household accounts cannot be promoted to Business accounts. Sign in or register with a separate Business account.', 'BUSINESS_ACCOUNT_REQUIRED');
    }
    res.json(
      await store.updateProfileSettings(user, {
        msg_visible: typeof body.msg_visible === 'boolean' ? body.msg_visible : undefined,
        vendor_profile: 'vendor_profile' in body ? body.vendor_profile : undefined,
        enable_vendor: typeof body.enable_vendor === 'boolean' ? body.enable_vendor : undefined,
      })
    );
  })
);

app.get(
  '/api/sessions',
  wrap(async (req, res) => {
    const { store, user, token } = await requireSession(req);
    res.json({ sessions: await store.listActiveSessions(user, token) });
  })
);

app.post(
  '/api/sessions/revoke',
  wrap(async (req, res) => {
    const { store, user, token, body } = await requireSession(req);
    const sessionId = requireText(body, 'id', 64);
    await store.revokeSessionById(user, sessionId, token);
    res.json({ ok: true, sessions: await store.listActiveSessions(user, token) });
  })
);

app.post(
  '/api/account/delete',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const password = typeof body.password === 'string' ? body.password : '';
    const confirm = typeof body.confirm === 'string' ? body.confirm : undefined;
    const firebaseIdToken =
      typeof body.firebase_id_token === 'string' ? body.firebase_id_token : undefined;
    if (user.has_local_password !== false && !password) {
      throw new ApiError(400, 'Enter your current password to confirm account deletion');
    }
    await store.deleteOwnAccount(user.username, password, { confirm, firebaseIdToken });
    clearSessionCookie(req, res);
    res.json({ ok: true });
  })
);

app.post(
  '/api/sign-out',
  wrap(async (req, res) => {
    const { token, viaCookie } = extractToken(req);
    assertCsrfIfCookie(req, viaCookie);
    if (token) {
      const store = getStore();
      await store.revokeToken(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  })
);

// ---------- Offline-First Household Sync ----------
app.post(
  '/api/sync',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    let rawChanges: unknown;
    if (typeof body.changes_z === 'string') {
      rawChanges = decodePayload(body.changes_z);
    } else if ('changes' in body) {
      rawChanges = body.changes;
    } else {
      throw new ApiError(400, 'Missing list of changes');
    }
    if (!Array.isArray(rawChanges) || rawChanges.length > MAX_CHANGES) {
      throw new ApiError(400, 'Invalid list of changes');
    }

    const clientRev = body.rev;
    const clientPolTs = body.policies_updated;
    if (rawChanges.length === 0 && typeof clientRev === 'number' && Number.isInteger(clientRev)) {
      const meta = await store.syncMeta(user.uid);
      if (meta.rev === clientRev) {
        const reply: Record<string, unknown> = { changed: false, rev: meta.rev };
        if (clientPolTs !== undefined && clientPolTs !== null && meta.policies.updated !== clientPolTs) {
          if (body.compressed) {
            reply.policies_z = encodePayload(meta.policies, true);
          } else {
            reply.policies = meta.policies;
          }
        }
        res.json(reply);
        return;
      }
    }

    const validated = rawChanges.map(validateSyncChange);
    const merged = await store.syncChanges(user.uid, validated);
    const policies = await store.getPolicies();

    if (body.compressed) {
      const compact = stripStaticProducts(merged.data);
      res.json({
        changed: true,
        rev: merged.rev,
        data_z: encodePayload(compact, true),
        policies_z: encodePayload(policies, true),
        conflicts: merged.conflicts,
      });
      return;
    }
    res.json({
      changed: true,
      rev: merged.rev,
      data: merged.data,
      policies,
      conflicts: merged.conflicts,
    });
  })
);

// ---------- Zero-Knowledge E2EE Vault & R2 Binary Attachments ----------
app.post(
  '/api/vault/envelope',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.initializeVaultEnvelope(user.uid, body));
  })
);

app.post(
  '/api/vault/disable',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(
      await store.disableVaultEnvelope(user, {
        password: typeof body.password === 'string' ? body.password : undefined,
        confirm: typeof body.confirm === 'string' ? body.confirm : undefined,
        firebaseIdToken:
          typeof body.firebase_id_token === 'string' ? body.firebase_id_token : undefined,
      })
    );
  })
);

app.post(
  '/api/vault/pull',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.pullEncryptedVault(user.uid));
  })
);

app.post(
  '/api/vault/push',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const vaultCiphertext = requireText(body, 'vault_ciphertext', 8_000_000);
    const expectedVersion =
      typeof body.expected_version === 'number' && Number.isInteger(body.expected_version)
        ? body.expected_version
        : 0;
    const result = await store.pushEncryptedVault(user.uid, vaultCiphertext, expectedVersion);
    if (result.conflict) {
      res.status(409).json({
        error: 'Vault updated on another device',
        code: 'vault_conflict',
        vault_ciphertext: result.vault_ciphertext,
        version: result.version,
        updated_at: result.updated_at,
      });
      return;
    }
    res.json({ ok: true, version: result.version, updated_at: result.updated_at });
  })
);

app.get(
  '/api/vault/files',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json({ files: await store.listEncryptedFiles(user.uid) });
  })
);

app.put(
  '/api/vault/files/:fileId',
  express.raw({
    type: ['application/octet-stream', '*/*'],
    limit: MAX_ENCRYPTED_BLOB_WIRE_BYTES,
  }),
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const fileId = String(req.params.fileId || '');
    const mimeType = String(req.header('x-file-mime') || 'image/webp');
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const meta = await store.putEncryptedFile(user.uid, fileId, mimeType, buf);
    res.json({ ok: true, file: meta });
  })
);

app.get(
  '/api/vault/files/:fileId',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const fileId = String(req.params.fileId || '');
    const buf = await store.getEncryptedFile(user.uid, fileId);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(buf);
  })
);

app.delete(
  '/api/vault/files/:fileId',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const fileId = String(req.params.fileId || '');
    await store.deleteEncryptedFile(user.uid, fileId);
    res.json({ ok: true });
  })
);

// ---------- Community Market Prices, Vendor Feed & Sponsored Ads ----------
function formatMarketReply(
  feed: Awaited<ReturnType<HouseholdStore['marketFeed']>>,
  compressed: boolean
) {
  if (!feed.changed) return feed;
  if (compressed) {
    return {
      changed: true,
      rev: feed.rev,
      prices_z: encodePayload({ entries: feed.prices }, true),
      ads_z: encodePayload({ ads: feed.ads }, true),
    };
  }
  return feed;
}

app.get(
  '/api/market/prices',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const revQ = req.query.rev;
    const clientRev = typeof revQ === 'string' && /^\d+$/.test(revQ) ? Number.parseInt(revQ, 10) : null;
    const compressed = req.query.compressed === '1' || req.query.compressed === 'true';
    const feed = await store.marketFeed(user, clientRev, false);
    res.json(formatMarketReply(feed, compressed));
  })
);

app.post(
  '/api/market/prices',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    if (body.action === 'delete') {
      const result = await store.deleteMarketPrice(
        user,
        String(body.id || ''),
        typeof body.reason === 'string' ? body.reason : undefined
      );
      res.json({ ok: true, ...result });
      return;
    }
    if (body.action === 'fetch' || (!('product' in body) && 'rev' in body)) {
      const clientRev =
        typeof body.rev === 'number' && Number.isInteger(body.rev) ? body.rev : null;
      const feed = await store.marketFeed(user, clientRev, false);
      res.json(formatMarketReply(feed, Boolean(body.compressed)));
      return;
    }
    const result = await store.shareMarketPrice(user, body);
    res.json({ ok: true, ...result });
  })
);

app.post(
  '/api/market/prices/update',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.updateMarketPrice(user, body));
  })
);

app.post(
  '/api/market/prices/delete',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const id = requireText(body, 'id', 64);
    const reason = typeof body.reason === 'string' ? body.reason : undefined;
    const result = await store.deleteMarketPrice(user, id, reason);
    res.json({ ok: true, ...result });
  })
);

app.delete(
  '/api/market/prices/:id',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const id = String(req.params.id || '');
    const reason = typeof body.reason === 'string' ? body.reason : undefined;
    const result = await store.deleteMarketPrice(user, id, reason);
    res.json({ ok: true, ...result });
  })
);

app.post(
  '/api/market/prices/report',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const id = requireText(body, 'id', 64);
    const reason = requireText(body, 'reason', 300);
    res.json(await store.reportMarketPrice(user, id, reason));
  })
);

app.get(
  '/api/market/vendors',
  wrap(async (req, res) => {
    const { store } = await requireSession(req);
    const revQ = req.query.rev;
    const clientRev = typeof revQ === 'string' && /^\d+$/.test(revQ) ? Number.parseInt(revQ, 10) : null;
    const compressed = req.query.compressed === '1' || req.query.compressed === 'true';
    const filter = {
      q: typeof req.query.q === 'string' ? req.query.q.trim() : '',
      canonicalKey: typeof req.query.canonical_key === 'string' ? req.query.canonical_key.trim() : '',
      category: typeof req.query.category === 'string' ? req.query.category.trim() : '',
      county: typeof req.query.county === 'string' ? req.query.county.trim() : '',
      town: typeof req.query.town === 'string' ? req.query.town.trim() : '',
      b2bOnly: req.query.b2b_only === '1' || req.query.b2b_only === 'true',
      limit: typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined,
      offset: typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : undefined,
    };
    const feed = await store.getVendorFeed(clientRev, filter);
    res.setHeader('Cache-Control', 'private, max-age=15');
    if (!feed.changed) {
      res.json(feed);
      return;
    }
    if (compressed) {
      res.json({
        changed: true,
        rev: feed.rev,
        vendors_z: encodePayload({ listings: feed.listings }, true),
      });
      return;
    }
    res.json(feed);
  })
);

app.post(
  '/api/market/intent',
  wrap(async (req, res) => {
    const { store, body } = await requireSession(req);
    res.json(await store.recordMarketIntentBatch(body.events));
  })
);

app.get(
  '/api/catalog/search',
  wrap(async (req, res) => {
    const store = getStore();
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const department = typeof req.query.department === 'string' ? req.query.department.trim() : '';
    const county = typeof req.query.county === 'string' ? req.query.county.trim() : '';
    const canonicalKey =
      typeof req.query.canonical_key === 'string' ? req.query.canonical_key.trim() : '';
    const page = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) || 1 : 1;
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) || 40 : 40;
    res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=30');
    res.json(await store.searchCatalogWithVerified({ q, department, county, canonicalKey, page, limit }));
  })
);

app.post(
  '/api/catalog/verify',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.verifyCatalogProduct(user, body));
  })
);

app.post(
  '/api/market/signal',
  wrap(async (req, res) => {
    const store = getStore();
    const body = (req.body || {}) as Record<string, unknown>;
    const kind = body.kind === 'trip_add' || body.kind === 'view' ? body.kind : 'search';
    res.json(
      await store.recordMarketSignal(null, {
        kind,
        query: typeof body.query === 'string' ? body.query : undefined,
        county: typeof body.county === 'string' ? body.county : undefined,
        town: typeof body.town === 'string' ? body.town : undefined,
        vendor_uid: typeof body.vendor_uid === 'string' ? body.vendor_uid : undefined,
        product: typeof body.product === 'string' ? body.product : undefined,
      })
    );
  })
);

app.post(
  '/api/consumer/basket-optimize',
  wrap(async (req, res) => {
    const store = getStore();
    let user: StoredUserRecord | null = null;
    try {
      const auth = await requireSession(req);
      user = auth.user;
    } catch {
      user = null;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    res.json(await store.optimizeConsumerBasketRoute(user, body));
  })
);

app.get(
  '/api/routes',
  wrap(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const originCounty =
      typeof req.query.origin_county === 'string' ? req.query.origin_county.trim() : '';
    const originTown = typeof req.query.origin_town === 'string' ? req.query.origin_town.trim() : '';
    const destinationCounty =
      typeof req.query.destination_county === 'string' ? req.query.destination_county.trim() : '';
    const destinationTown =
      typeof req.query.destination_town === 'string' ? req.query.destination_town.trim() : '';
    const mode = typeof req.query.mode === 'string' ? req.query.mode.trim() : '';
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) || 30 : 30;
    const routes = searchKenyaRoutes({ q, originCounty, destinationCounty, mode, limit });
    const estimate =
      originCounty || originTown || destinationCounty || destinationTown
        ? estimateKenyaCorridorFare({
            originCounty,
            originTown,
            destinationCounty,
            destinationTown,
            mode: (mode || undefined) as TransportMode | undefined,
          })
        : null;
    res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=900');
    res.json({ routes, estimate });
  })
);

// ---------- Local Community Events Endpoints ----------
app.get(
  '/api/events',
  wrap(async (req, res) => {
    const store = getStore();
    const county = typeof req.query.county === 'string' ? req.query.county : undefined;
    res.setHeader('Cache-Control', 'public, max-age=10, s-maxage=15');
    res.json({ events: await store.listEvents(county) });
  })
);

app.post(
  '/api/events',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const event = await store.saveEvent(user, body);
    res.json({ ok: true, event });
  })
);

app.post(
  '/api/events/:id/tickets',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const event = await store.logEventTickets(user, String(req.params.id || ''), body);
    res.json({ ok: true, event });
  })
);

app.delete(
  '/api/events/:id',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.deleteEvent(user, String(req.params.id || '')));
  })
);

app.post(
  '/api/events/feature-request',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.requestEventFeature(user, body, resolveRequestBaseUrl(req)));
  })
);

app.get(
  '/api/events/:id/status',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(
      await store.getEventStatus(user, String(req.params.id || ''), resolveRequestBaseUrl(req))
    );
  })
);

// ---------- Maze Business & POS Endpoints ----------
app.get(
  '/api/business/state',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const since = typeof req.query.since === 'string' ? req.query.since : undefined;
    res.json(await store.getBusinessStateIfChanged(user, since));
  })
);

app.post(
  '/api/business/skus/bulk',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, 'inventory.adjust');
    res.json(await store.bulkSaveVendorSkus(user, body.upserts, body.delete_ids));
  })
);

app.post(
  '/api/business/restocks',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, 'purchases.create');
    res.json(
      await store.recordVendorRestocks(
        user,
        body.items,
        typeof body.date === 'string' ? body.date : undefined
      )
    );
  })
);

app.post(
  '/api/business/restocks/manage',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, 'purchases.create', typeof body.branch_id === 'string' ? body.branch_id : 'main');
    res.json(await store.manageVendorRestock(user, body));
  })
);

app.get(
  '/api/business/b2b-restock-orders',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.listB2bRestockOrders(user));
  })
);

app.post(
  '/api/business/b2b-restock-orders',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    res.json(await store.createB2bRestockOrder(user, body));
  })
);

app.post(
  '/api/business/b2b-restock-orders/status',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    res.json(await store.updateB2bRestockOrderStatus(user, body));
  })
);

app.post(
  '/api/business/b2b-restock-orders/supplier-action',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    res.json(await store.supplierActionB2bRestockOrder(user, body));
  })
);

app.post(
  '/api/business/b2b-restock-orders/receive',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    res.json(await store.receiveB2bRestockOrder(user, body));
  })
);

app.post(
  '/api/business/b2b-restock-orders/followup',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    res.json(await store.resolveB2bShortDeliveryFollowup(user, body));
  })
);

app.post(
  '/api/business/sales',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, 'sales.create');
    res.json(
      await store.recordVendorSales(
        user,
        body.items,
        typeof body.date === 'string' ? body.date : undefined,
        body.audit_events,
        typeof body.redeem_code === 'string' ? body.redeem_code : undefined,
        typeof body.b2b_order_id === 'string' ? body.b2b_order_id : undefined
      )
    );
  })
);

app.post(
  '/api/business/sales/batch',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, 'sales.create');
    res.json(await store.recordCompactSalesBatch(user, body));
  })
);

app.post(
  '/api/business/license/refresh',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.refreshBusinessLicense(user, body));
  })
);

app.post(
  '/api/business/subscription/checkout',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(await store.checkoutBusinessSubscription(user, body, resolveRequestBaseUrl(req)));
  })
);

app.post(
  '/api/business/billing/etims-addon',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(await store.checkoutEtimsAddon(user, body, resolveRequestBaseUrl(req)));
  })
);

app.get(
  '/api/business/subscription/payments',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(await store.listBusinessSubscriptionPayments(user));
  })
);

app.get(
  '/api/business/subscription/payment-status/:id',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(
      await store.getBusinessSubscriptionPaymentStatus(
        user,
        String(req.params.id || ''),
        resolveRequestBaseUrl(req)
      )
    );
  })
);

app.post(
  '/api/business/sales/manage',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, body.action === 'delete' ? 'sales.void' : 'sales.create');
    res.json(await store.manageVendorSale(user, body));
  })
);

app.post(
  '/api/business/shifts/open',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, 'shifts.manage');
    res.json(await store.openRegisterShift(user, body));
  })
);

app.post(
  '/api/business/shifts/movement',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, 'shifts.manage');
    res.json(await store.recordShiftMovement(user, body));
  })
);

app.post(
  '/api/business/shifts/close',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodePermission(req, store, user, 'shifts.manage');
    res.json(await store.closeRegisterShift(user, body));
  })
);

app.post(
  '/api/business/pos-audit',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.logPosAuditEvents(user, body));
  })
);

app.post(
  '/api/business/dispatches',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.saveVendorDispatch(user, body));
  })
);

app.post(
  '/api/business/dispatches/manage',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.manageVendorDispatch(user, body));
  })
);

app.get(
  '/api/business/staff',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    await assertNodePermission(req, store, user, 'staff.manage');
    res.json({ staff: await store.listStaff(user) });
  })
);

app.post(
  '/api/business/staff/save',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const actingRole = await assertNodePermission(req, store, user, 'staff.manage');
    const actor = actingRole || 'owner';
    const action = body.action === 'delete' ? 'delete' : 'save';
    const targetId = String(body.id || '').trim();
    const existing = targetId
      ? (await store.listStaff(user)).find((member) => member.id === targetId)
      : undefined;
    const sessionToken = extractToken(req).token;
    const staffToken = String(req.header('x-staff-token') || '').trim();
    const actorClaims = sessionToken && staffToken
      ? await verifyStaffToken(tokenDigest(sessionToken), staffToken, user.uid)
      : null;
    if (action === 'delete') {
      if (actorClaims?.sid === targetId) {
        throw new ApiError(403, 'You cannot remove your own staff account.', 'OWN_STAFF_ACCOUNT');
      }
      if (existing && !canManageRole(actor, existing.role)) {
        throw new ApiError(403, 'You cannot remove someone at or above your own role.', 'ROLE_ABOVE_CLEARANCE');
      }
    } else {
      const requestedRole = String(body.role || 'cashier').trim().toLowerCase();
      if (!isAssignableRole(requestedRole)) {
        throw new ApiError(400, 'Unknown staff role.', 'INVALID_ROLE');
      }
      if (!canManageRole(actor, requestedRole) || (existing && !canManageRole(actor, existing.role))) {
        throw new ApiError(403, 'You cannot assign or change a role at or above your own.', 'ROLE_ABOVE_CLEARANCE');
      }
    }
    res.json({ staff: await store.saveStaffMember(user, body) });
  })
);

app.post(
  '/api/business/staff/verify-pin',
  wrap(async (req, res) => {
    const { store, user, token, body } = await requireSession(req);
    if (typeof body.password === 'string' && body.password.length > 0) {
      res.json(await store.verifyStaffPin(user, body));
      return;
    }
    const pin = String(body.pin || '').trim();
    if (!/^\d{4}$/.test(pin)) {
      throw new ApiError(400, 'Enter a 4-digit PIN');
    }
    const pinKey = `staffpin:${user.uid}`;
    const pinWait = await store.checkRateLimit([[pinKey, 10]]);
    if (pinWait > 0) {
      throw new ApiError(
        429,
        `Too many wrong PIN attempts. Try again in about ${Math.floor(pinWait / 60) + 1} min.`,
        undefined,
        pinWait
      );
    }
    try {
      const verified = await store.verifyStaffPin(user, { pin });
      await store.clearFailure(pinKey);
      const staffTokenExp = Math.floor(Date.now() / 1000) + STAFF_TOKEN_TTL_SECONDS;
      const staffToken = await signStaffToken(tokenDigest(token), {
        sid: verified.staff!.id,
        uid: user.uid,
        exp: staffTokenExp,
        cv: Math.max(1, Number(verified.staff!.credentials_version || 1)),
      });
      res.json({
        ...verified,
        staff_token: staffToken,
        staff_token_expires_at: new Date(staffTokenExp * 1000).toISOString(),
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await store.recordFailures([pinKey]);
      }
      throw err;
    }
  })
);

app.post(
  '/api/business/ads',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.vendorSubmitAd(user, body));
  })
);

app.post(
  '/api/business/ads/manage',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.manageVendorAd(user, body));
  })
);

app.post(
  '/api/business/ads/publish-request',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.requestAdPublish(user, body, resolveRequestBaseUrl(req)));
  })
);

app.get(
  '/api/business/ads/:id/status',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(
      await store.getVendorAdStatus(user, String(req.params.id || ''), resolveRequestBaseUrl(req))
    );
  })
);

// Safaricom Daraja M-Pesa Express Webhook Callback (unauthenticated)
app.post(
  '/api/mpesa/callback',
  wrap(async (req, res) => {
    const store = getStore();
    const body = (req.body || {}) as Record<string, unknown>;
    const callbackToken = typeof req.query.cb_token === 'string' ? req.query.cb_token : null;
    res.json(await store.handleMpesaCallback(body, { purpose: '', callbackToken }));
  })
);

app.post(
  '/api/mpesa/platform-callback/:purpose',
  wrap(async (req, res) => {
    const store = getStore();
    const body = (req.body || {}) as Record<string, unknown>;
    const callbackToken = typeof req.query.cb_token === 'string' ? req.query.cb_token : null;
    res.json(
      await store.handleMpesaCallback(body, {
        purpose: String(req.params.purpose || ''),
        callbackToken,
      })
    );
  })
);

function resolveRequestBaseUrl(req: express.Request): string {
  const proto = req.protocol === 'https' ? 'https' : 'http';
  const rawHost = String(req.get('host') || '').trim();
  if (!rawHost || !/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)) {
    return '';
  }
  return `${proto}://${rawHost}`;
}

app.get(
  '/api/business/mpesa/config',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json({ config: await store.getMerchantDarajaConfig(user, resolveRequestBaseUrl(req)) });
  })
);

app.post(
  '/api/business/mpesa/config',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json({
      ok: true,
      config: await store.saveMerchantDarajaConfig(user, body, resolveRequestBaseUrl(req)),
    });
  })
);

app.post(
  '/api/business/mpesa/stk-push',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.initiateShopPosStkPush(user, body, resolveRequestBaseUrl(req)));
  })
);

app.get(
  '/api/business/mpesa/stk-status/:checkoutId',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.getShopPosStkStatus(user, String(req.params.checkoutId || '')));
  })
);

app.post(
  '/api/business/mpesa/qr',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json({ ok: true, qr: await store.generateShopPosMpesaQr(user, body) });
  })
);

app.get(
  '/api/business/mpesa/unclaimed',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const includeClaimed = req.query.all === '1' || req.query.all === 'true';
    res.json(await store.getShopUnclaimedMpesaC2b(user, includeClaimed));
  })
);

app.post(
  '/api/business/mpesa/c2b-simulate',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.simulateSandboxC2bPayment(user, body));
  })
);

app.get(
  '/api/business/reports/z-report',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const start = typeof req.query.start === 'string' ? req.query.start.slice(0, 10) : undefined;
    const end = typeof req.query.end === 'string' ? req.query.end.slice(0, 10) : undefined;
    res.json(await store.getShopZReport(user, start, end));
  })
);

// Per-merchant isolated Daraja callback webhook (token maps strictly to 1 business UID; handles STK + C2B)
app.post(
  '/api/mpesa/shop-callback/:token',
  wrap(async (req, res) => {
    const store = getStore();
    const body = (req.body || {}) as Record<string, unknown>;
    const callbackToken = typeof req.query.cb_token === 'string' ? req.query.cb_token : null;
    res.json(
      await store.handleTenantDarajaCallback(
        String(req.params.token || ''),
        body,
        callbackToken,
        extractWebhookAuth(req)
      )
    );
  })
);

app.post(
  '/api/mpesa/c2b/:token',
  wrap(async (req, res) => {
    const store = getStore();
    const body = (req.body || {}) as Record<string, unknown>;
    const callbackToken = typeof req.query.cb_token === 'string' ? req.query.cb_token : null;
    res.json(
      await store.handleTenantDarajaCallback(
        String(req.params.token || ''),
        body,
        callbackToken,
        extractWebhookAuth(req)
      )
    );
  })
);

app.get(
  '/api/business/card/config',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json({ config: await store.getMerchantCardEcrConfig(user, resolveRequestBaseUrl(req)) });
  })
);

app.post(
  '/api/business/card/config',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json({
      ok: true,
      config: await store.saveMerchantCardEcrConfig(user, body, resolveRequestBaseUrl(req)),
    });
  })
);

app.post(
  '/api/business/card/ecr-push',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.initiateShopCardEcrCharge(user, body, resolveRequestBaseUrl(req)));
  })
);

app.get(
  '/api/business/card/ecr-status/:attemptId',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.getShopCardEcrStatus(user, String(req.params.attemptId || '')));
  })
);

// Per-merchant isolated Cloud Card ECR webhook callback (token maps strictly to 1 business UID)
app.post(
  '/api/card/ecr-callback/:token',
  wrap(async (req, res) => {
    const store = getStore();
    const body = (req.body || {}) as Record<string, unknown>;
    const callbackToken = typeof req.query.cb_token === 'string' ? req.query.cb_token : null;
    res.json(
      await store.handleTenantCardEcrCallback(
        String(req.params.token || ''),
        body,
        callbackToken,
        extractWebhookAuth(req)
      )
    );
  })
);

// F-07: per-merchant webhook token rotation (session-authenticated, owner-only)
app.post(
  '/api/business/webhooks/rotate',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    const rail = body.rail === 'card_ecr' ? 'card_ecr' : 'daraja';
    res.json(await store.rotateMerchantWebhookToken(user, rail, resolveRequestBaseUrl(req)));
  })
);

app.get(
  '/api/business/pos/status',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const state = await store.getBusinessState(user);
    res.json({ pos: state.pos });
  })
);

app.post(
  '/api/business/pos/key',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(await store.generatePosKey(user));
  })
);

// External POS or automated store connector endpoint (authenticates via x-store-key / Bearer maze_pos_...)
app.post(
  '/api/business/pos/sync',
  wrap(async (req, res) => {
    const store = getStore();
    const headerKey = req.header('x-store-key') || '';
    const authHeader = req.header('authorization') || '';
    const bearerKey = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const rawKey = headerKey || bearerKey;
    const body = (req.body || {}) as Record<string, unknown>;
    res.json(await store.processPosSync(rawKey, body.events));
  })
);

app.get(
  '/api/business/intent-stats',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.getVendorIntentStats(user.uid));
  })
);

app.get(
  '/api/business/etims/config',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(await store.getEtimsState(user));
  })
);

app.post(
  '/api/business/etims/config',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(await store.saveEtimsConfig(user, body));
  })
);

app.post(
  '/api/business/etims/init-device',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(await store.initEtimsDevice(user, body));
  })
);

app.post(
  '/api/business/etims/test-connection',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNodeOwnerOnly(req, store, user);
    res.json(await store.testEtimsConnection(user, body));
  })
);

app.post(
  '/api/business/etims/fiscalize',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.fiscalizeEtimsReceipt(user, body));
  })
);

app.post(
  '/api/business/etims/credit-note',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.issueEtimsCreditNote(user, body));
  })
);

app.post(
  '/api/business/etims/queue/sync',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.syncEtimsQueue(user, body));
  })
);

// ---------- Messaging (Support + Peer Search & Direct Messages) ----------
app.get(
  '/api/messages/search',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ users: await store.searchMessageableUsers(user, q) });
  })
);

app.post(
  '/api/messages/send',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.sendMessages(user, requireThreadArg(body), body.messages));
  })
);

app.post(
  '/api/messages/thread',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.getThreadMessages(user, requireThreadArg(body)));
  })
);

app.post(
  '/api/messages/read',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.markThreadRead(user, requireThreadArg(body)));
  })
);

app.post(
  '/api/messages/threads',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json({ threads: await store.listChatThreads(user) });
  })
);

app.post(
  '/api/messages/mark',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json({ mark: await store.getMessageMark(user) });
  })
);

// ---------- Admin Endpoints (Strictly account metadata & public moderation ONLY; zero private inspection) ----------
app.get(
  '/api/admin/overview',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.adminOverview(user));
  })
);

app.post(
  '/api/admin/accounts',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const qRaw = body.q ?? req.query.q;
    const filterRaw = body.filter ?? req.query.filter;
    const limitRaw = body.limit ?? req.query.limit;
    const offsetRaw = body.offset ?? req.query.offset;
    const q = typeof qRaw === 'string' ? qRaw : undefined;
    const filter = typeof filterRaw === 'string' ? filterRaw : undefined;
    const limit = typeof limitRaw === 'number' ? limitRaw : typeof limitRaw === 'string' ? Number.parseInt(limitRaw, 10) : undefined;
    const offset = typeof offsetRaw === 'number' ? offsetRaw : typeof offsetRaw === 'string' ? Number.parseInt(offsetRaw, 10) : undefined;
    res.json(await store.adminAccounts(user, { q, filter, limit, offset }));
  })
);

app.post(
  '/api/admin/accounts/manage',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.adminManageAccount(user, body));
  })
);

app.post(
  '/api/admin/moderation',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.adminModerateContent(user, body));
  })
);

app.get(
  '/api/admin/ads',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json({ ads: await store.adminListAds(user) });
  })
);

app.post(
  '/api/admin/ads',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const action = body.action || ('title' in body || 'ad' in body ? 'save' : 'list');
    if (action === 'list') {
      res.json({ ads: await store.adminListAds(user) });
      return;
    }
    if (action === 'save') {
      const payload =
        body.ad && typeof body.ad === 'object' && !Array.isArray(body.ad)
          ? (body.ad as Record<string, unknown>)
          : body;
      res.json(await store.adminSaveAd(user, payload));
      return;
    }
    if (action === 'toggle') {
      res.json(await store.adminToggleAd(user, String(body.id || '')));
      return;
    }
    if (action === 'delete') {
      res.json(await store.adminDeleteAd(user, String(body.id || '')));
      return;
    }
    throw new ApiError(400, 'Unknown ads action');
  })
);

app.post(
  '/api/admin/ads/:id/moderate',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(
      await store.adminModerateAd(user, String(req.params.id || ''), String(body.status || ''))
    );
  })
);

app.post(
  '/api/admin/demo-seed',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.adminDemoSeed(user, String(body.action || 'status')));
  })
);

app.get(
  '/api/admin/test-accounts',
  wrap(async (req, res) => {
    assertTestAccountsAllowed();
    const { store, user } = await requireSession(req);
    res.json(await store.adminGetTestAccounts(user));
  })
);

app.post(
  '/api/admin/test-accounts',
  wrap(async (req, res) => {
    assertTestAccountsAllowed();
    const { store, user, body } = await requireSession(req);
    res.json(await store.adminManageTestAccounts(user, String(body.action || 'launch')));
  })
);

app.post(
  '/api/admin/import-legacy',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(
      await store.adminImportLegacy(
        user,
        String(body.upstash_url || ''),
        String(body.upstash_token || '')
      )
    );
  })
);

app.get(
  '/api/policies',
  wrap(async (_req, res) => {
    const store = getStore();
    res.json({ policies: await store.getPolicies() });
  })
);

app.get(
  '/api/pricing',
  wrap(async (_req, res) => {
    const store = getStore();
    res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
    res.json({ pricing: await store.getPricingConfig() });
  })
);

app.get(
  '/api/admin/policies',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    if (!user.admin) throw new ApiError(403, 'Not allowed');
    res.json({ policies: await store.getPolicies() });
  })
);

app.post(
  '/api/admin/policies',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    if (!user.admin) throw new ApiError(403, 'Not allowed');
    if (body.action === 'get' || (!body.action && Object.keys(body).length === 0)) {
      res.json({ policies: await store.getPolicies() });
      return;
    }
    const payload =
      body.policies && typeof body.policies === 'object' && !Array.isArray(body.policies)
        ? (body.policies as Record<string, unknown>)
        : body;
    res.json({ policies: await store.adminSavePolicies(user, payload) });
  })
);

app.post(
  '/api/admin/pricing',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    if (!user.admin) throw new ApiError(403, 'Not allowed');
    res.json(await store.adminSavePricing(user, body));
  })
);

app.get(
  '/api/admin/deep-summary',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.adminGetDeepSummary(user));
  })
);

app.get(
  '/api/admin/subscription-payments',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const payments = await store.adminListSubscriptionPayments(user, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      method: typeof req.query.method === 'string' ? req.query.method : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    res.json({ ok: true, payments });
  })
);

app.post(
  '/api/admin/subscription-payments/resolve',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.adminResolveSubscriptionPayment(user, body));
  })
);

app.post(
  '/api/admin/vendor-override',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.adminSetVendorOverride(user, body));
  })
);

app.post(
  '/api/admin/etims-override',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.adminSetVendorEtimsOverride(user, body));
  })
);

app.get(
  '/api/admin/platform-stk',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const profiles = await store.adminGetPlatformStkProfiles(user, resolveRequestBaseUrl(req));
    res.json({ ok: true, profiles });
  })
);

app.post(
  '/api/admin/platform-stk',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    const profiles = await store.adminSavePlatformStkProfile(
      user,
      body,
      resolveRequestBaseUrl(req)
    );
    res.json({ ok: true, profiles });
  })
);

app.delete(
  '/api/admin/platform-stk/:purpose',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const profiles = await store.adminDeletePlatformStkProfile(
      user,
      String(req.params.purpose || ''),
      resolveRequestBaseUrl(req)
    );
    res.json({ ok: true, profiles });
  })
);

interface ReleaseAssetInfo {
  tag: string;
  name: string;
  size: number;
  url: string;
  published_at: string;
}

interface ReleasesResponse {
  latestTag: string;
  portalUrl: string;
  githubReleasesUrl: string;
  android: ReleaseAssetInfo | null;
  businessAndroid: ReleaseAssetInfo | null;
  windowsExe: ReleaseAssetInfo | null;
  businessWindowsExe: ReleaseAssetInfo | null;
  windowsZip: ReleaseAssetInfo | null;
}

let cachedReleases: { expiresAt: number; data: ReleasesResponse } | null = null;

async function fetchLiveReleases(): Promise<ReleasesResponse> {
  const fallback: ReleasesResponse = {
    latestTag: 'V2.0.0',
    portalUrl: 'https://peruvianyazz-ux.github.io/maze-releases/',
    githubReleasesUrl: 'https://github.com/peruvianyazz-ux/maze-releases/releases',
    android: {
      tag: 'V2.0.0',
      name: 'maze.apk',
      size: 11_800_000,
      url: 'https://github.com/peruvianyazz-ux/maze-releases/releases/latest/download/maze.apk',
      published_at: '2026-11-29T12:11:40Z',
    },
    businessAndroid: {
      tag: 'V2.0.0',
      name: 'maze-business.apk',
      size: 11_800_000,
      url: 'https://github.com/peruvianyazz-ux/maze-releases/releases/latest/download/maze-business.apk',
      published_at: '2026-11-29T12:11:40Z',
    },
    windowsExe: {
      tag: 'V2.0.0',
      name: 'Maze-Setup.exe',
      size: 0,
      url: 'https://github.com/peruvianyazz-ux/maze-releases/releases/latest/download/Maze-Setup.exe',
      published_at: '2026-11-29T12:11:40Z',
    },
    businessWindowsExe: {
      tag: 'V2.0.0',
      name: 'Maze-Business-Setup.exe',
      size: 0,
      url: 'https://github.com/peruvianyazz-ux/maze-releases/releases/latest/download/Maze-Business-Setup.exe',
      published_at: '2026-11-29T12:11:40Z',
    },
    windowsZip: null,
  };

  if (cachedReleases && cachedReleases.expiresAt > Date.now()) {
    return cachedReleases.data;
  }

  try {
    const resp = await fetch(
      'https://api.github.com/repos/peruvianyazz-ux/maze-releases/releases?per_page=10',
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Maze-App-Server',
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!resp.ok) return cachedReleases?.data || fallback;
    const list = (await resp.json()) as Array<{
      tag_name?: string;
      draft?: boolean;
      prerelease?: boolean;
      published_at?: string;
      assets?: Array<{
        name?: string;
        size?: number;
        browser_download_url?: string;
      }>;
    }>;
    if (!Array.isArray(list) || list.length === 0) {
      return cachedReleases?.data || fallback;
    }

    const published = list.filter((r) => !r.draft && !r.prerelease);
    const source = published.length > 0 ? published : list;
    let android: ReleaseAssetInfo | null = null;
    let businessAndroid: ReleaseAssetInfo | null = null;
    let windowsExe: ReleaseAssetInfo | null = null;
    let businessWindowsExe: ReleaseAssetInfo | null = null;
    let windowsZip: ReleaseAssetInfo | null = null;

    for (const rel of source) {
      const tag = String(rel.tag_name || 'Latest');
      const publishedAt = String(rel.published_at || '');
      for (const asset of rel.assets || []) {
        const name = String(asset.name || '');
        const lower = name.toLowerCase();
        const url = String(asset.browser_download_url || '');
        const size = Number(asset.size || 0);
        if (!url) continue;
        const isBizAsset = lower.includes('business') || lower.includes('vendor');
        if (lower.endsWith('.apk')) {
          if (isBizAsset && !businessAndroid) {
            businessAndroid = { tag, name, size, url, published_at: publishedAt };
          } else if (!isBizAsset && !android) {
            android = { tag, name, size, url, published_at: publishedAt };
          }
        }
        if (lower.endsWith('.exe')) {
          if (isBizAsset && !businessWindowsExe) {
            businessWindowsExe = { tag, name, size, url, published_at: publishedAt };
          } else if (!isBizAsset && !windowsExe) {
            windowsExe = { tag, name, size, url, published_at: publishedAt };
          }
        }
        if (!windowsZip && lower.endsWith('.zip') && lower.includes('win')) {
          windowsZip = { tag, name, size, url, published_at: publishedAt };
        }
      }
      if (android && businessAndroid && windowsExe && businessWindowsExe && windowsZip) break;
    }

    const data: ReleasesResponse = {
      latestTag: String(source[0]?.tag_name || fallback.latestTag),
      portalUrl: fallback.portalUrl,
      githubReleasesUrl: fallback.githubReleasesUrl,
      android: android || fallback.android,
      businessAndroid: businessAndroid || fallback.businessAndroid,
      windowsExe: windowsExe || fallback.windowsExe,
      businessWindowsExe: businessWindowsExe || fallback.businessWindowsExe,
      windowsZip,
    };
    cachedReleases = { expiresAt: Date.now() + 5 * 60_000, data };
    return data;
  } catch {
    return cachedReleases?.data || fallback;
  }
}

app.get(
  '/api/releases',
  wrap(async (_req, res) => {
    res.json(await fetchLiveReleases());
  })
);

// ---------- Canonical WebP Media Upload & Serving ----------
app.post(
  '/api/media/upload',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.uploadCanonicalMedia(user, body));
  })
);

app.get(
  '/api/media/:id',
  wrap(async (req, res) => {
    const store = getStore();
    const media = await store.getCanonicalMedia(String(req.params.id || ''));
    if (!media) {
      res.status(404).json({ error: 'Media not found' });
      return;
    }
    res.setHeader('Content-Type', media.mime_type);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(media.bytes);
  })
);

const ALLOWED_STAFF_ROLES_NODE = new Set(['manager', 'cashier', 'accountant', 'auditor']);


async function assertNotReadOnlyStaffNode(
  req: express.Request,
  store: HouseholdStore,
  user: StoredUserRecord,
  options: { blockReadOnly?: boolean } = {}
): Promise<string | null> {
  const headerStaffRole = String(req.header('x-staff-role') || '').trim().toLowerCase();
  const headerStaffId = String(req.header('x-staff-id') || '').trim().slice(0, 96);
  const staffToken = String(req.header('x-staff-token') || '').trim();

  let staffIdHdr = headerStaffId;
  let roleHdr = headerStaffRole;
  let tokenCv: number | null = null;

  if (staffToken) {
    const { token } = extractToken(req);
    const claims = token ? await verifyStaffToken(tokenDigest(token), staffToken, user.uid) : null;
    if (!claims) {
      throw new ApiError(401, 'Staff session expired. Enter your PIN again.', 'STAFF_TOKEN_INVALID');
    }
    if (headerStaffId && headerStaffId !== claims.sid) {
      throw new ApiError(403, 'Staff header does not match the staff session.', 'STAFF_IDENTITY_MISMATCH');
    }
    staffIdHdr = claims.sid;
    roleHdr = '';
    tokenCv = claims.cv ?? null;
  } else if (headerStaffId || headerStaffRole) {
    throw new ApiError(401, 'Staff session required. Enter your PIN again.', 'STAFF_TOKEN_REQUIRED');
  }

  if (roleHdr && !ALLOWED_STAFF_ROLES_NODE.has(roleHdr)) {
    throw new ApiError(403, 'Invalid or disallowed staff role header.', 'ROLE_ESCALATION_DENIED');
  }

  if (staffIdHdr) {
    const staffList = await store.listStaff(user);
    const member = staffList.find((s) => s.id === staffIdHdr);
    if (!member) {
      throw new ApiError(403, 'Staff membership no longer exists.', 'MEMBERSHIP_REVOKED');
    }
    if (
      member.active === false ||
      (member.status && String(member.status).toLowerCase() !== 'active')
    ) {
      throw new ApiError(403, 'Staff membership is inactive or revoked.', 'MEMBERSHIP_REVOKED');
    }

    const dbRole = String(member.role || '').trim().toLowerCase();
    if (!isAssignableRole(dbRole)) {
      throw new ApiError(403, 'Staff role configuration is invalid.', 'FORBIDDEN');
    }
    if (roleHdr && roleHdr !== dbRole) {
      throw new ApiError(403, 'Client staff role header does not match verified server staff role.', 'ROLE_ESCALATION_DENIED');
    }

    const currentVersion = Math.max(1, Number(member.credentials_version || 1));
    const versionMatches = tokenCv === null ? currentVersion === 1 : tokenCv === currentVersion;
    if (!versionMatches) {
      throw new ApiError(401, 'Staff credentials changed. Enter your PIN again.', 'STAFF_TOKEN_REVOKED');
    }

    if (options.blockReadOnly !== false && !['admin', 'owner', 'manager', 'cashier'].includes(dbRole)) {
      if (dbRole === 'accountant' || dbRole === 'auditor') {
        throw new ApiError(403, 'Read-only Accountant/Auditor session cannot modify POS or ledger records.');
      }
      throw new ApiError(403, 'This staff role cannot modify POS or ledger records.', 'FORBIDDEN');
    }
    return dbRole;
  }

  if (options.blockReadOnly !== false && (roleHdr === 'accountant' || roleHdr === 'auditor')) {
    throw new ApiError(403, 'Read-only Accountant/Auditor session cannot modify POS or ledger records.');
  }
  return null;
}

async function assertNodePermission(
  req: express.Request,
  store: HouseholdStore,
  user: StoredUserRecord,
  permissionKey: string,
  branchId = 'main'
): Promise<string | null> {
  // Validate the signed staff identity and current membership, then let the specific
  // permission decide what an accountant/auditor may do instead of blanket-denying writes.
  const actingRole = await assertNotReadOnlyStaffNode(req, store, user, { blockReadOnly: false });
  const role = actingRole || 'owner';
  // HR Manager is an administrative role outside the six legacy canonical roles.
  // Keep the legacy Node path aligned with the Worker role_permissions seed.
  const granted = role === 'hr_manager'
    ? ['staff.manage']
    : CANONICAL_ROLE_PERMISSIONS[role as keyof typeof CANONICAL_ROLE_PERMISSIONS] || [];
  if (!granted.includes(permissionKey)) {
    throw new ApiError(403, `Role '${role}' lacks permission '${permissionKey}' on branch '${branchId}'`, 'FORBIDDEN');
  }
  return actingRole;
}

async function assertNodeOwnerOnly(
  req: express.Request,
  store: HouseholdStore,
  user: StoredUserRecord
): Promise<void> {
  const actingRole = await assertNotReadOnlyStaffNode(req, store, user);
  if (actingRole) {
    throw new ApiError(403, 'Only the business owner can manage integration credentials or billing.', 'OWNER_ONLY');
  }
}

// ---------- Business Double-Entry ERP, Fixed Assets & Affiliate ROI ----------
app.get(
  '/api/business/erp/summary',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const periodYm = typeof req.query.period_ym === 'string' ? req.query.period_ym : undefined;
    res.json(await store.getBusinessErpSummary(user, periodYm));
  })
);

app.post(
  '/api/business/erp/manual-journal',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    res.json(await store.postManualErpJournal(user, body));
  })
);

app.get(
  '/api/business/erp/assets',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.listFixedAssets(user));
  })
);

app.post(
  '/api/business/erp/assets',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    res.json(await store.createFixedAsset(user, body));
  })
);

app.post(
  '/api/business/erp/depreciate',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    const periodYm = typeof body.period_ym === 'string' ? body.period_ym : undefined;
    res.json(await store.runMonthlyDepreciation(user, periodYm));
  })
);

app.get(
  '/api/business/erp/affiliate-roi',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.getBusinessAffiliateRoi(user));
  })
);

// ---------- Multi-Vendor E-Commerce Mall, Store Mini-Pages & POS Code Redemption ----------
app.get(
  '/api/marketplace/storefront',
  wrap(async (req, res) => {
    const store = getStore();
    res.json(
      await store.getMarketplaceStorefront({
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        county: typeof req.query.county === 'string' ? req.query.county : undefined,
        town: typeof req.query.town === 'string' ? req.query.town : undefined,
        dealsOnly: req.query.deals_only === '1',
      })
    );
  })
);

app.get(
  '/api/marketplace/store/:slug',
  wrap(async (req, res) => {
    const store = getStore();
    res.json(await store.getMarketplaceStoreBySlug(String(req.params.slug || '')));
  })
);

app.post(
  '/api/marketplace/orders',
  wrap(async (req, res) => {
    const store = getStore();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    // F-02: anonymous storefront checkout stays open, but is budgeted per IP and
    // per destination phone before any order rows are written or any vendor
    // Daraja STK push is initiated. Valid sessions skip the guest budgets.
    const shopper = await resolveOptionalSessionUser(req, store);
    if (!shopper) {
      await gateMarketplaceGuest(req, store, body, {
        phoneBudget: true,
        ipLimit: MARKETPLACE_ORDER_IP_LIMIT,
        phoneLimit: MARKETPLACE_ORDER_PHONE_LIMIT,
      });
    }
    res.json(await store.createMarketplaceOrders(body, resolveRequestBaseUrl(req)));
  })
);

app.post(
  '/api/marketplace/claims',
  wrap(async (req, res) => {
    const store = getStore();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    // F-02: same guest budgeting as order creation, IP-only because claims
    // cannot trigger payment prompts.
    const shopper = await resolveOptionalSessionUser(req, store);
    if (!shopper) {
      await gateMarketplaceGuest(req, store, body, {
        phoneBudget: false,
        ipLimit: MARKETPLACE_CLAIM_IP_LIMIT,
        phoneLimit: 0,
      });
    }
    res.json(await store.claimMarketplaceVoucher(body));
  })
);

app.get(
  '/api/business/orders',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    res.json(await store.listBusinessOrders(user));
  })
);

app.post(
  '/api/business/orders/status',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    await assertNotReadOnlyStaffNode(req, store, user);
    res.json(await store.updateBusinessOrderStatus(user, body));
  })
);

app.post(
  '/api/business/pos/redeem-code',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.redeemPosCode(user, body));
  })
);

// ---------- Super-Admin Double-Entry SaaS Platform ERP ----------
app.get(
  '/api/admin/erp/summary',
  wrap(async (req, res) => {
    const { store, user } = await requireSession(req);
    const periodYm = typeof req.query.period_ym === 'string' ? req.query.period_ym : undefined;
    res.json(await store.adminGetSaasErpSummary(user, periodYm));
  })
);

app.post(
  '/api/admin/erp/expenses',
  wrap(async (req, res) => {
    const { store, user, body } = await requireSession(req);
    res.json(await store.adminCreateSaasExpense(user, body));
  })
);

// ---------- Dev & Production Static Hosting ----------
function isTransientSocketError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ERR_STREAM_WRITE_AFTER_END' ||
    code === 'ERR_STREAM_DESTROYED'
  );
}

async function bootstrapLocalServer(): Promise<void> {
  const runtimeEnv = classifyRuntimeEnvironment();
  const httpServer = http.createServer(app);
  httpServer.on('clientError', (err, socket) => {
    if (isTransientSocketError(err) || !socket.writable) {
      socket.destroy();
      return;
    }
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });
  httpServer.on('error', (err) => {
    console.error('[server] HTTP server error:', err);
  });

  if (runtimeEnv.nodeEnv !== 'production' && !runtimeEnv.isProduction) {
    try {
      const viteCacheDir = path.resolve(process.cwd(), 'node_modules/.vite');
      if (fs.existsSync(viteCacheDir)) {
        for (const entry of fs.readdirSync(viteCacheDir, { withFileTypes: true })) {
          if (entry.name === 'lock' || entry.name.startsWith('deps_temp_')) {
            fs.rmSync(path.join(viteCacheDir, entry.name), { recursive: true, force: true });
          }
        }
      }
    } catch {
      // Ignore Vite cache cleanup failures
    }

    const viteModule = 'vite';
    const { createServer: createViteServer } = await import(viteModule);
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : { server: httpServer },
        watch: disableHmr
          ? null
          : {
              ignored: [
                '**/.git/**',
                '**/.wrangler/**',
                '**/dist/**',
                '**/migrations/**',
                '**/desktop/**',
                '**/public/assets/**',
                '**/scripts/**',
              ],
            },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { index: false }));
      app.get(/^(?!\/api\/).*/, (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  if (process.env.MAZE_NO_LISTEN !== '1') {
    const port =
      runtimeEnv.nodeEnv === 'production' || runtimeEnv.isProduction
        ? Number.parseInt(process.env.PORT || '3000', 10) || 3000
        : 3000;
    httpServer.listen(port, '0.0.0.0', () => {
      console.log(`Maze® server running at http://0.0.0.0:${port}`);
    });
  }
}

if (!process.env.VERCEL && process.env.MAZE_NO_LISTEN !== '1') {
  process.on('uncaughtException', (err) => {
    if (isTransientSocketError(err)) {
      return;
    }
    console.error('[server] uncaughtException:', err);
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    if (isTransientSocketError(reason)) {
      return;
    }
    console.error('[server] unhandledRejection:', reason);
  });
  bootstrapLocalServer().catch((err) => {
    console.error('[server] bootstrap failed:', err);
    process.exit(1);
  });
}

export default app;
