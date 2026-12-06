import type { Env } from '../../index.ts';

const SESSION_COOKIE = 'maze_session';

const BASE_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export type BusinessRole =
  | 'admin'
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'accountant'
  | 'auditor';

export interface BusinessContext {
  uid: string;
  business_id: string;
  role: BusinessRole;
  branch_ids: string[];
  username: string;
}

export interface StandardErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export class GuardError extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    headers: Record<string, string> = {}
  ) {
    super(message);
    this.name = 'GuardError';
    this.status = status;
    this.code = code;
    this.headers = headers;
  }

  toResponse(): Response {
    return errorResponse(this.status, this.code, this.message, this.headers);
  }
}

export function errorBody(code: string, message: string): StandardErrorBody {
  return {
    error: {
      code,
      message,
    },
  };
}

export function jsonResponse(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...BASE_SECURITY_HEADERS,
      ...headers,
    },
  });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {}
): Response {
  return jsonResponse(errorBody(code, message), status, headers);
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.get('cookie') || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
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

function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const val = auth.slice(7).trim();
    if (val) return { token: val, viaCookie: false };
  }
  const cookieToken = parseCookies(req)[SESSION_COOKIE];
  if (cookieToken) return { token: cookieToken, viaCookie: true };
  return { token: null, viaCookie: false };
}

function assertCsrfIfCookie(req: Request, viaCookie: boolean): void {
  if (!viaCookie || req.method === 'GET' || req.method === 'HEAD') return;
  if (req.headers.get('x-requested-with')) return;
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (origin && host) {
    try {
      if (new URL(origin).host === host) return;
    } catch {
      // Fall through to 403
    }
  }
  throw new GuardError(403, 'CSRF_BLOCKED', 'Cross-site request blocked');
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function resolveBranchIds(vendorProfileRaw: string | null): string[] {
  if (!vendorProfileRaw) return ['main'];
  try {
    const parsed = JSON.parse(vendorProfileRaw) as { branch_ids?: unknown };
    if (Array.isArray(parsed?.branch_ids)) {
      const clean = parsed.branch_ids
        .map((b) => String(b || '').trim().slice(0, 48))
        .filter(Boolean);
      if (clean.length > 0) return Array.from(new Set(clean));
    }
  } catch {
    // Ignore malformed vendor_profile JSON and fall back to default branch
  }
  return ['main'];
}

function resolveEffectiveRole(
  userRole: string,
  isAdmin: boolean,
  request: Request
): BusinessRole {
  const staffHeader = String(request.headers.get('x-staff-role') || '')
    .trim()
    .toLowerCase();
  // Never allow x-staff-role to escalate beyond the authenticated session role.
  if (
    staffHeader === 'manager' ||
    staffHeader === 'cashier' ||
    staffHeader === 'accountant' ||
    staffHeader === 'auditor'
  ) {
    return staffHeader;
  }
  if (isAdmin) return 'admin';
  if (userRole === 'vendor') return 'owner';
  throw new GuardError(403, 'FORBIDDEN', 'Business account required');
}

interface SessionUserRow {
  uid: string;
  username: string;
  role: string;
  admin: number;
  vendor_profile: string | null;
}

export async function requireBusiness(
  request: Request,
  env: Env
): Promise<BusinessContext> {
  const { token, viaCookie } = extractToken(request);
  if (!token) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  assertCsrfIfCookie(request, viaCookie);

  const digest = await sha256Hex(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const user = await env.DB.prepare(
    'SELECT u.uid, u.username, u.role, u.admin, u.vendor_profile FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ? AND u.pending = 0 AND u.approved = 1'
  )
    .bind(digest, nowSec)
    .first<SessionUserRow>();

  if (!user) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }

  const isAdmin = Boolean(user.admin);
  if (user.role !== 'vendor' && !isAdmin) {
    throw new GuardError(403, 'FORBIDDEN', 'Business account required');
  }

  const role = resolveEffectiveRole(user.role, isAdmin, request);
  const branch_ids = resolveBranchIds(user.vendor_profile);

  return {
    uid: user.uid,
    business_id: user.uid,
    role,
    branch_ids,
    username: user.username,
  };
}

function isReadOnlyPermissionKey(key: string): boolean {
  const norm = key.trim().toLowerCase();
  return (
    norm === 'read' ||
    norm.endsWith(':read') ||
    norm.endsWith('.read') ||
    norm.includes(':read:') ||
    norm.startsWith('reports:')
  );
}

/**
 * Permission stub: currently checks ctx.role only.
 * branchId is accepted for forward-compatibility with per-branch ACLs.
 */
export function requirePermission(
  ctx: BusinessContext,
  key: string,
  _branchId?: string
): void {
  const normKey = key.trim().toLowerCase();
  if (!normKey) {
    throw new GuardError(403, 'FORBIDDEN', 'Missing permission key');
  }

  if (ctx.role === 'admin') {
    return;
  }

  if (ctx.role === 'owner') {
    if (normKey.startsWith('admin:') || normKey.startsWith('platform:')) {
      throw new GuardError(403, 'FORBIDDEN', `Role '${ctx.role}' lacks permission '${key}'`);
    }
    return;
  }

  if (ctx.role === 'manager') {
    if (
      normKey.startsWith('admin:') ||
      normKey.startsWith('platform:') ||
      normKey.startsWith('owner:') ||
      normKey.startsWith('billing:')
    ) {
      throw new GuardError(403, 'FORBIDDEN', `Role '${ctx.role}' lacks permission '${key}'`);
    }
    return;
  }

  if (ctx.role === 'cashier') {
    const allowed =
      isReadOnlyPermissionKey(normKey) ||
      normKey.startsWith('pos:') ||
      normKey.startsWith('sales:') ||
      normKey.startsWith('shifts:');
    if (!allowed || normKey.includes(':void') || normKey.includes(':delete')) {
      throw new GuardError(403, 'FORBIDDEN', `Role '${ctx.role}' lacks permission '${key}'`);
    }
    return;
  }

  if (ctx.role === 'accountant' || ctx.role === 'auditor') {
    if (!isReadOnlyPermissionKey(normKey)) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        `Read-only role '${ctx.role}' lacks permission '${key}'`
      );
    }
    return;
  }

  throw new GuardError(403, 'FORBIDDEN', `Role '${ctx.role}' lacks permission '${key}'`);
}
