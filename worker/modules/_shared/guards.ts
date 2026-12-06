import {
  CANONICAL_ROLE_PERMISSIONS,
  evaluatePermission,
  type CanonicalRoleCode,
  type OrgScopeType,
  type ScopedRoleAssignment,
} from '../../../src/shared/orgRbac/permissions.ts';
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
  organisation_id: string;
  legal_entity_id: string;
  role: BusinessRole;
  branch_ids: string[];
  branch_legal_entity_map: Record<string, string>;
  staff_id: string | null;
  assignments: ScopedRoleAssignment[];
  permissions_source: 'db' | 'legacy_fallback';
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

interface BusinessMetaRow {
  id: string;
  organisation_id: string;
  legal_entity_id: string;
}

interface BranchMetaRow {
  id: string;
  legal_entity_id: string;
}

interface AssignmentJoinedRow {
  id: string;
  business_id: string;
  subject_uid: string;
  subject_type: 'user' | 'staff';
  staff_id: string | null;
  role_id: string;
  scope_type: OrgScopeType;
  scope_id: string;
  active: number;
  permission_key: string | null;
}

function buildFallbackAssignment(
  businessId: string,
  subjectUid: string,
  role: BusinessRole,
  staffId: string | null,
  permissions?: readonly string[]
): ScopedRoleAssignment {
  const perms =
    permissions && permissions.length > 0
      ? [...permissions]
      : [...(CANONICAL_ROLE_PERMISSIONS[role as CanonicalRoleCode] || [])];
  return {
    id: `fallback_${role}_${subjectUid}`,
    business_id: businessId,
    subject_uid: subjectUid,
    subject_type: staffId ? 'staff' : 'user',
    staff_id: staffId,
    role_id: role,
    scope_type: 'business',
    scope_id: businessId,
    active: true,
    permissions: perms,
  };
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
  const profileBranchIds = resolveBranchIds(user.vendor_profile);
  const staffIdHdr = String(request.headers.get('x-staff-id') || '').trim().slice(0, 96);
  const staffRoleHdr = String(request.headers.get('x-staff-role') || '').trim().toLowerCase();
  const isStaffNarrowed =
    Boolean(staffIdHdr) ||
    staffRoleHdr === 'manager' ||
    staffRoleHdr === 'cashier' ||
    staffRoleHdr === 'accountant' ||
    staffRoleHdr === 'auditor';

  let organisationId = `org_${user.uid}`;
  let legalEntityId = `ent_${user.uid}`;
  let branchIds = [...profileBranchIds];
  const branchLegalEntityMap: Record<string, string> = {};
  let assignments: ScopedRoleAssignment[] = [];
  let permissionsSource: 'db' | 'legacy_fallback' = 'legacy_fallback';

  try {
    const subjectUid = staffIdHdr || user.uid;
    const [bizRow, branchRes, assignRes] = await Promise.all([
      env.DB.prepare(
        'SELECT id, organisation_id, legal_entity_id FROM businesses WHERE id = ? LIMIT 1'
      )
        .bind(user.uid)
        .first<BusinessMetaRow>(),
      env.DB.prepare(
        'SELECT id, legal_entity_id FROM branches WHERE business_id = ? AND active = 1 ORDER BY is_default DESC, id ASC LIMIT 50'
      )
        .bind(user.uid)
        .all<BranchMetaRow>(),
      env.DB.prepare(
        `SELECT ra.id, ra.business_id, ra.subject_uid, ra.subject_type, ra.staff_id,
                ra.role_id, ra.scope_type, ra.scope_id, ra.active, rp.permission_key
         FROM role_assignments ra
         LEFT JOIN role_permissions rp ON rp.role_id = ra.role_id
         WHERE ra.business_id = ? AND ra.subject_uid = ? AND ra.active = 1
         LIMIT 200`
      )
        .bind(user.uid, subjectUid)
        .all<AssignmentJoinedRow>(),
    ]);

    if (bizRow) {
      organisationId = bizRow.organisation_id;
      legalEntityId = bizRow.legal_entity_id;
    }

    const dbBranches = branchRes.results || [];
    if (dbBranches.length > 0) {
      const merged = new Set<string>(profileBranchIds);
      for (const br of dbBranches) {
        merged.add(br.id);
        branchLegalEntityMap[br.id] = br.legal_entity_id || legalEntityId;
      }
      branchIds = Array.from(merged);
    }

    const grouped = new Map<string, ScopedRoleAssignment>();
    for (const row of assignRes.results || []) {
      let existing = grouped.get(row.id);
      if (!existing) {
        existing = {
          id: row.id,
          business_id: row.business_id,
          subject_uid: row.subject_uid,
          subject_type: row.subject_type,
          staff_id: row.staff_id,
          role_id: row.role_id,
          scope_type: row.scope_type,
          scope_id: row.scope_id,
          active: Boolean(row.active),
          permissions: [],
        };
        grouped.set(row.id, existing);
      }
      if (row.permission_key) {
        existing.permissions.push(row.permission_key);
      }
    }

    if (grouped.size > 0) {
      assignments = Array.from(grouped.values());
      permissionsSource = 'db';
    } else if (isStaffNarrowed) {
      // Staff header narrowed without an explicit staff role_assignment row:
      // load permissions strictly for the requested non-escalating staff role.
      const rpRes = await env.DB.prepare(
        'SELECT permission_key FROM role_permissions WHERE role_id = ? LIMIT 100'
      )
        .bind(role)
        .all<{ permission_key: string }>();
      const dbPerms = (rpRes.results || []).map((r) => r.permission_key);
      assignments = [
        buildFallbackAssignment(user.uid, subjectUid, role, staffIdHdr || null, dbPerms),
      ];
      permissionsSource = dbPerms.length > 0 ? 'db' : 'legacy_fallback';
    } else {
      // Newly registered owner/admin before migration backfill ran for that user
      const rpRes = await env.DB.prepare(
        'SELECT permission_key FROM role_permissions WHERE role_id = ? LIMIT 100'
      )
        .bind(role)
        .all<{ permission_key: string }>();
      const dbPerms = (rpRes.results || []).map((r) => r.permission_key);
      assignments = [buildFallbackAssignment(user.uid, user.uid, role, null, dbPerms)];
      permissionsSource = dbPerms.length > 0 ? 'db' : 'legacy_fallback';
    }
  } catch {
    // Graceful fallback if org/RBAC migration 0023 has not yet been applied in a test env
    assignments = [buildFallbackAssignment(user.uid, staffIdHdr || user.uid, role, staffIdHdr || null)];
    permissionsSource = 'legacy_fallback';
  }

  return {
    uid: user.uid,
    business_id: user.uid,
    organisation_id: organisationId,
    legal_entity_id: legalEntityId,
    role,
    branch_ids: branchIds,
    branch_legal_entity_map: branchLegalEntityMap,
    staff_id: staffIdHdr || null,
    assignments,
    permissions_source: permissionsSource,
    username: user.username,
  };
}

export function requirePermission(
  ctx: BusinessContext,
  key: string,
  branchId?: string
): void {
  const result = evaluatePermission(ctx, key, branchId);
  if (!result.allowed) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      result.reason || `Role '${ctx.role}' lacks permission '${key}'`
    );
  }
}
