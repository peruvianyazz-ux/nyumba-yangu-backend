import {
  CANONICAL_ROLE_PERMISSIONS,
  evaluatePermission,
  type CanonicalRoleCode,
  type OrgScopeType,
  type ScopedRoleAssignment,
} from '../../../src/shared/orgRbac/permissions.ts';
import { assertTestAccountEnabledForAuth } from '../../../src/shared/testAccounts.ts';
import type { Env } from '../../index.ts';
import { verifyStaffToken } from './staffToken.ts';

const SESSION_COOKIE = 'maze_session';

const BASE_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const ALLOWED_STAFF_ROLES = new Set<BusinessRole>([
  'manager',
  'cashier',
  'accountant',
  'auditor',
]);

const ALLOWED_TENANT_ROLES = new Set<BusinessRole>([
  'owner',
  'manager',
  'cashier',
  'accountant',
  'auditor',
]);

export type BusinessRole =
  | 'admin'
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'accountant'
  | 'auditor';

export interface SessionIdentity {
  uid: string;
  username: string;
  role: string;
  admin: number;
  is_platform_admin: boolean;
  vendor_profile: string | null;
}

export interface PlatformAdminContext extends SessionIdentity {
  is_platform_admin: true;
  role: 'admin';
  staff_id: null;
}

export interface BusinessContext {
  uid: string;
  business_id: string;
  organisation_id: string;
  legal_entity_id: string;
  role: BusinessRole;
  is_platform_admin: boolean;
  branch_ids: string[];
  has_branch_registry: boolean;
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

/**
 * Effective staff identity for a request.
 * - x-staff-token (issued by verify-pin) wins: signature, expiry and owner are verified,
 *   and the staff id comes only from the token. Role is then read from the database.
 * - Without a token, the legacy x-staff-id / x-staff-role headers are still read for
 *   old tills, unless REQUIRE_STAFF_TOKEN=true, which rejects them.
 */
async function resolveStaffInputs(
  request: Request,
  env: Pick<Env, 'REQUIRE_STAFF_TOKEN'>,
  ownerUid: string
): Promise<{ staffId: string; staffRole: string; viaToken: boolean }> {
  const headerStaffId = String(request.headers.get('x-staff-id') || '').trim().slice(0, 96);
  const headerStaffRole = String(request.headers.get('x-staff-role') || '').trim().toLowerCase();
  const staffToken = String(request.headers.get('x-staff-token') || '').trim();

  if (staffToken) {
    const { token } = extractToken(request);
    const claims = token ? await verifyStaffToken(await sha256Hex(token), staffToken, ownerUid) : null;
    if (!claims) {
      throw new GuardError(401, 'STAFF_TOKEN_INVALID', 'Staff session expired. Enter your PIN again.');
    }
    if (headerStaffId && headerStaffId !== claims.sid) {
      throw new GuardError(403, 'STAFF_IDENTITY_MISMATCH', 'Staff header does not match the staff session.');
    }
    return { staffId: claims.sid, staffRole: '', viaToken: true };
  }

  if ((headerStaffId || headerStaffRole) && String(env.REQUIRE_STAFF_TOKEN || '').toLowerCase() === 'true') {
    throw new GuardError(401, 'STAFF_TOKEN_REQUIRED', 'Staff session required. Enter your PIN again.');
  }
  return { staffId: headerStaffId, staffRole: headerStaffRole, viaToken: false };
}

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /no such table/i.test(msg);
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

function normalizeTenantRole(raw: unknown): BusinessRole | null {
  const clean = String(raw || '').trim().toLowerCase() as BusinessRole;
  return ALLOWED_TENANT_ROLES.has(clean) ? clean : null;
}

export type RouteAccessMode =
  | 'public'
  | 'session'
  | 'platform_admin'
  | 'business'
  | 'business_or_platform_admin'
  | 'analytics_principal';

export type RouteBranchScopeMode = 'none' | 'branch' | 'consolidated';

export interface RouteAuthPolicy {
  access: RouteAccessMode;
  permission?: string;
  permissionsAny?: readonly string[];
  platformPermission?: string;
  branchScope?: RouteBranchScopeMode;
  allowStarBranch?: boolean;
  analyticsScope?: 'analytics:read' | 'analytics:ingest';
}

export interface AuthorizedRouteContext {
  access: RouteAccessMode;
  identity: SessionIdentity | null;
  platformAdmin: PlatformAdminContext | null;
  business: BusinessContext | null;
  businessId: string | null;
  branchId?: string;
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
  status: string;
  org_status?: string | null;
}

interface BranchMetaRow {
  id: string;
  legal_entity_id: string;
  active: number;
}

interface ShopStaffRow {
  id: string;
  shop_uid: string;
  role: string;
  active: number;
  status: string | null;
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

export async function requireSessionIdentity(
  request: Request,
  env: Env
): Promise<SessionIdentity> {
  const { token, viaCookie } = extractToken(request);
  if (!token) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  assertCsrfIfCookie(request, viaCookie);

  const digest = await sha256Hex(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const user = await env.DB.prepare(
    'SELECT u.uid, u.username, u.role, u.admin, u.vendor_profile, u.pending, u.approved FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ? LIMIT 1'
  )
    .bind(digest, nowSec)
    .first<SessionUserRow & { pending?: number; approved?: number }>();

  if (!user) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  assertTestAccountEnabledForAuth(user.uid, env);
  if (user.pending || user.approved === 0) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }

  return {
    uid: user.uid,
    username: user.username,
    role: user.role,
    admin: Number(user.admin || 0),
    is_platform_admin: Boolean(user.admin),
    vendor_profile: user.vendor_profile ?? null,
  };
}

export async function requirePlatformAdmin(
  request: Request,
  env: Env
): Promise<PlatformAdminContext> {
  const identity = await requireSessionIdentity(request, env);
  if (!identity.is_platform_admin) {
    throw new GuardError(403, 'FORBIDDEN', 'Platform admin privileges required.');
  }
  const staffIdHdr = String(request.headers.get('x-staff-id') || '').trim();
  const staffRoleHdr = String(request.headers.get('x-staff-role') || '').trim();
  const staffTokenHdr = String(request.headers.get('x-staff-token') || '').trim();
  if (staffIdHdr || staffRoleHdr || staffTokenHdr) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      'Tenant staff headers cannot be used on platform admin endpoints.'
    );
  }
  return {
    ...identity,
    is_platform_admin: true,
    role: 'admin',
    staff_id: null,
  };
}

export function assertPlatformAdmin(
  ctx: Pick<BusinessContext, 'is_platform_admin' | 'role'> | PlatformAdminContext
): void {
  if (!ctx.is_platform_admin || ctx.role !== 'admin') {
    throw new GuardError(403, 'FORBIDDEN', 'Platform admin privileges required.');
  }
}

export async function resolveStaffActorForBusiness(
  db: Env['DB'],
  request: Request,
  user: Pick<SessionIdentity, 'uid' | 'role' | 'admin'>,
  opts?: { fallbackStaffId?: string | null; env?: Pick<Env, 'REQUIRE_STAFF_TOKEN'> }
): Promise<{
  actorUid: string;
  actorRole: BusinessRole;
  staffId: string | null;
  isStaffActor: boolean;
}> {
  if (user.role !== 'vendor') {
    throw new GuardError(403, 'FORBIDDEN', 'Business account required');
  }

  const inputs = await resolveStaffInputs(request, opts?.env ?? {}, user.uid);
  const fallbackStaffId = String(opts?.fallbackStaffId || '').trim().slice(0, 96);
  const staffIdHdr = inputs.staffId || (inputs.viaToken ? '' : fallbackStaffId);
  const staffRoleHdr = inputs.staffRole;

  if (staffRoleHdr && !ALLOWED_STAFF_ROLES.has(staffRoleHdr as BusinessRole)) {
    throw new GuardError(403, 'FORBIDDEN', 'Invalid or disallowed staff role header.');
  }

  if (staffIdHdr) {
    let hasShopStaffTable = true;
    const shopStaffRow = await db
      .prepare('SELECT id, shop_uid, role, active, status FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
      .bind(user.uid, staffIdHdr)
      .first<ShopStaffRow>()
      .catch((err) => {
        if (isMissingTableError(err)) {
          hasShopStaffTable = false;
          return null;
        }
        throw err;
      });

    if (
      shopStaffRow &&
      (Number(shopStaffRow.active) !== 1 ||
        (shopStaffRow.status && shopStaffRow.status.toLowerCase() !== 'active'))
    ) {
      throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff membership is inactive or revoked.');
    }

    const assignRows = await db
      .prepare(
        `SELECT id, role_id, active
         FROM role_assignments
         WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?)
         LIMIT 50`
      )
      .bind(user.uid, staffIdHdr, staffIdHdr)
      .all<{ id: string; role_id: string; active: number }>()
      .catch((err) => {
        if (isMissingTableError(err)) return { results: [] as Array<{ id: string; role_id: string; active: number }> };
        throw err;
      });

    const allAssigns = assignRows.results || [];
    const activeAssigns = allAssigns.filter((r) => Number(r.active) === 1);
    if (allAssigns.length > 0 && activeAssigns.length === 0) {
      throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff role assignment has been revoked.');
    }

    if (hasShopStaffTable && !shopStaffRow) {
      if (allAssigns.length > 0) {
        throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff membership no longer exists or has been revoked.');
      }
      throw new GuardError(
        403,
        'STAFF_NOT_FOUND',
        'Staff member is not active or does not belong to this business.'
      );
    }

    if (!shopStaffRow && activeAssigns.length === 0) {
      throw new GuardError(
        403,
        'STAFF_NOT_FOUND',
        'Staff member is not active or does not belong to this business.'
      );
    }

    const dbRole =
      normalizeTenantRole(activeAssigns[0]?.role_id) ||
      normalizeTenantRole(shopStaffRow?.role);

    if (!dbRole) {
      throw new GuardError(403, 'FORBIDDEN', 'Staff role configuration is invalid.');
    }

    if (staffRoleHdr && staffRoleHdr !== dbRole) {
      throw new GuardError(
        403,
        'ROLE_ESCALATION_DENIED',
        'Client staff role header does not match verified server staff role.'
      );
    }

    return {
      actorUid: staffIdHdr,
      actorRole: dbRole,
      staffId: staffIdHdr,
      isStaffActor: true,
    };
  }

  const userAssignsRes = await db
    .prepare(
      `SELECT id, role_id, active
       FROM role_assignments
       WHERE business_id = ? AND subject_uid = ?
       LIMIT 50`
    )
    .bind(user.uid, user.uid)
    .all<{ id: string; role_id: string; active: number }>()
    .catch((err) => {
      if (isMissingTableError(err)) return { results: [] as Array<{ id: string; role_id: string; active: number }> };
      throw err;
    });

  const allUserAssigns = userAssignsRes.results || [];
  const activeUserAssigns = allUserAssigns.filter((r) => Number(r.active) === 1);
  if (allUserAssigns.length > 0 && activeUserAssigns.length === 0) {
    throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Business role assignment has been revoked.');
  }

  const baseRole =
    activeUserAssigns.length > 0
      ? normalizeTenantRole(activeUserAssigns[0]?.role_id)
      : 'owner';
  if (!baseRole) {
    throw new GuardError(403, 'FORBIDDEN', 'Business role configuration is invalid.');
  }

  if (staffRoleHdr) {
    if (baseRole !== 'owner' && staffRoleHdr !== baseRole) {
      throw new GuardError(
        403,
        'ROLE_ESCALATION_DENIED',
        'Cannot escalate beyond verified server role.'
      );
    }
    return {
      actorUid: user.uid,
      actorRole: staffRoleHdr as BusinessRole,
      staffId: null,
      isStaffActor: true,
    };
  }

  return {
    actorUid: user.uid,
    actorRole: baseRole,
    staffId: null,
    isStaffActor: false,
  };
}

export async function requireBusiness(
  request: Request,
  env: Env
): Promise<BusinessContext> {
  const user = await requireSessionIdentity(request, env);

  if (user.role !== 'vendor') {
    throw new GuardError(403, 'FORBIDDEN', 'Business account required');
  }

  const profileBranchIds = resolveBranchIds(user.vendor_profile);
  const staffInputs = await resolveStaffInputs(request, env, user.uid);
  const staffIdHdr = staffInputs.staffId;
  const staffRoleHdr = staffInputs.staffRole;

  if (staffRoleHdr && !ALLOWED_STAFF_ROLES.has(staffRoleHdr as BusinessRole)) {
    throw new GuardError(403, 'FORBIDDEN', 'Invalid or disallowed x-staff-role header.');
  }

  let organisationId = `org_${user.uid}`;
  let legalEntityId = `ent_${user.uid}`;
  let branchIds = [...profileBranchIds];
  let hasBranchRegistry = false;
  const branchLegalEntityMap: Record<string, string> = {};
  let assignments: ScopedRoleAssignment[] = [];
  let permissionsSource: 'db' | 'legacy_fallback' = 'legacy_fallback';
  let role: BusinessRole = 'owner';
  const isPlatformAdmin = false;

  try {
    const subjectUid = staffIdHdr || user.uid;
    let hasShopStaffTable = true;
    const [bizRow, branchRes, assignRes, shopStaffRow] = await Promise.all([
      env.DB.prepare(
        `SELECT b.id, b.organisation_id, b.legal_entity_id, b.status, o.status AS org_status
         FROM businesses b
         LEFT JOIN organisations o ON o.id = b.organisation_id
         WHERE b.id = ? LIMIT 1`
      )
        .bind(user.uid)
        .first<BusinessMetaRow>()
        .catch(async (err) => {
          if (isMissingTableError(err)) {
            return env.DB.prepare(
              'SELECT id, organisation_id, legal_entity_id, status FROM businesses WHERE id = ? LIMIT 1'
            )
              .bind(user.uid)
              .first<BusinessMetaRow>()
              .catch((innerErr) => {
                if (isMissingTableError(innerErr)) return null;
                throw innerErr;
              });
          }
          throw err;
        }),
      env.DB.prepare(
        'SELECT id, legal_entity_id, active FROM branches WHERE business_id = ? ORDER BY is_default DESC, id ASC LIMIT 50'
      )
        .bind(user.uid)
        .all<BranchMetaRow>()
        .catch((err) => {
          if (isMissingTableError(err)) return { results: [] as BranchMetaRow[] };
          throw err;
        }),
      env.DB.prepare(
        `SELECT ra.id, ra.business_id, ra.subject_uid, ra.subject_type, ra.staff_id,
                ra.role_id, ra.scope_type, ra.scope_id, ra.active, rp.permission_key
         FROM role_assignments ra
         LEFT JOIN role_permissions rp ON rp.role_id = ra.role_id
         WHERE ra.business_id = ? AND (ra.subject_uid = ? OR (? != '' AND ra.staff_id = ?))
         LIMIT 200`
      )
        .bind(user.uid, subjectUid, staffIdHdr, staffIdHdr)
        .all<AssignmentJoinedRow>()
        .catch((err) => {
          if (isMissingTableError(err)) return { results: [] as AssignmentJoinedRow[] };
          throw err;
        }),
      staffIdHdr
        ? env.DB.prepare(
            'SELECT id, shop_uid, role, active, status FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1'
          )
            .bind(user.uid, staffIdHdr)
            .first<ShopStaffRow>()
            .catch((err) => {
              if (isMissingTableError(err)) {
                hasShopStaffTable = false;
                return null;
              }
              throw err;
            })
        : Promise.resolve(null),
    ]);

    if (bizRow) {
      const bizStatus = String(bizRow.status || 'ACTIVE').trim().toUpperCase();
      const orgStatus = String(bizRow.org_status || 'ACTIVE').trim().toUpperCase();
      if (
        bizStatus === 'REVOKED' ||
        bizStatus === 'DELETED' ||
        bizStatus === 'INACTIVE' ||
        bizStatus === 'SUSPENDED' ||
        orgStatus === 'REVOKED' ||
        orgStatus === 'DELETED' ||
        orgStatus === 'INACTIVE' ||
        orgStatus === 'SUSPENDED'
      ) {
        throw new GuardError(403, 'BUSINESS_INACTIVE', 'Business account is inactive or revoked.');
      }
      organisationId = bizRow.organisation_id;
      legalEntityId = bizRow.legal_entity_id;
    }

    const allDbBranches = branchRes.results || [];
    if (allDbBranches.length > 0) {
      hasBranchRegistry = true;
      const activeBranches = allDbBranches.filter((b) => Number(b.active) === 1);
      branchIds = activeBranches.map((br) => br.id);
      for (const br of activeBranches) {
        branchLegalEntityMap[br.id] = br.legal_entity_id || legalEntityId;
      }
    }

    const allAssignRows = assignRes.results || [];
    const activeAssignRows = allAssignRows.filter((r) => Number(r.active) === 1);

    if (staffIdHdr) {
      if (
        shopStaffRow &&
        (Number(shopStaffRow.active) !== 1 ||
          (shopStaffRow.status && shopStaffRow.status.toLowerCase() !== 'active'))
      ) {
        throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff membership is inactive or revoked.');
      }

      if (allAssignRows.length > 0 && activeAssignRows.length === 0) {
        throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff role assignment has been revoked.');
      }

      if (hasShopStaffTable && !shopStaffRow) {
        if (allAssignRows.length > 0) {
          throw new GuardError(
            403,
            'MEMBERSHIP_REVOKED',
            'Staff membership no longer exists or has been revoked.'
          );
        }
        throw new GuardError(
          403,
          'STAFF_NOT_FOUND',
          'Staff member is not active or does not belong to this business.'
        );
      }

      if (!shopStaffRow && activeAssignRows.length === 0) {
        throw new GuardError(
          403,
          'STAFF_NOT_FOUND',
          'Staff member is not active or does not belong to this business.'
        );
      }

      const verifiedStaffRole =
        normalizeTenantRole(activeAssignRows[0]?.role_id) ||
        normalizeTenantRole(shopStaffRow?.role);

      if (!verifiedStaffRole) {
        throw new GuardError(403, 'FORBIDDEN', 'Staff role configuration is invalid.');
      }

      if (staffRoleHdr && staffRoleHdr !== verifiedStaffRole) {
        throw new GuardError(
          403,
          'ROLE_ESCALATION_DENIED',
          'Client staff role header does not match verified server staff role.'
        );
      }

      role = verifiedStaffRole;
    } else {
      if (allAssignRows.length > 0 && activeAssignRows.length === 0) {
        throw new GuardError(
          403,
          'MEMBERSHIP_REVOKED',
          'Business role assignment has been revoked.'
        );
      }

      const dbUserRole =
        activeAssignRows.length > 0
          ? normalizeTenantRole(activeAssignRows[0]?.role_id)
          : 'owner';
      if (!dbUserRole) {
        throw new GuardError(403, 'FORBIDDEN', 'Business role configuration is invalid.');
      }

      if (staffRoleHdr) {
        if (dbUserRole !== 'owner' && staffRoleHdr !== dbUserRole) {
          throw new GuardError(
            403,
            'ROLE_ESCALATION_DENIED',
            'Cannot escalate beyond verified server role.'
          );
        }
        role = staffRoleHdr as BusinessRole;
      } else {
        role = dbUserRole;
      }
    }

    const grouped = new Map<string, ScopedRoleAssignment>();
    for (const row of activeAssignRows) {
      if (staffRoleHdr && !staffIdHdr && row.role_id !== role) {
        continue;
      }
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
          active: true,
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
    } else {
      const rpRes = await env.DB.prepare(
        'SELECT permission_key FROM role_permissions WHERE role_id = ? LIMIT 100'
      )
        .bind(role)
        .all<{ permission_key: string }>()
        .catch((err) => {
          if (isMissingTableError(err)) return { results: [] as Array<{ permission_key: string }> };
          throw err;
        });
      const dbPerms = (rpRes.results || []).map((r) => r.permission_key);
      assignments = [buildFallbackAssignment(user.uid, subjectUid, role, staffIdHdr || null, dbPerms)];
      permissionsSource = dbPerms.length > 0 ? 'db' : 'legacy_fallback';
    }
  } catch (err) {
    if (err instanceof GuardError) {
      throw err;
    }
    if (!isMissingTableError(err)) {
      throw err;
    }
    if (staffIdHdr) {
      throw new GuardError(
        403,
        'STAFF_NOT_FOUND',
        'Staff member cannot be verified without RBAC tables.'
      );
    }
    role = staffRoleHdr ? (staffRoleHdr as BusinessRole) : 'owner';
    assignments = [buildFallbackAssignment(user.uid, user.uid, role, null)];
    permissionsSource = 'legacy_fallback';
  }

  return {
    uid: user.uid,
    business_id: user.uid,
    organisation_id: organisationId,
    legal_entity_id: legalEntityId,
    role,
    is_platform_admin: isPlatformAdmin,
    branch_ids: branchIds,
    has_branch_registry: hasBranchRegistry,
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

/**
 * Resolves and enforces the tenant business_id from verified server-side context.
 * Never trusts client-supplied cross-tenant business IDs — even for platform admins.
 */
export function resolveTenantBusinessId(
  ctx: Pick<BusinessContext, 'business_id'>,
  requested: unknown
): string {
  const clean = typeof requested === 'string' ? requested.trim() : '';
  if (clean && clean !== ctx.business_id) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      'Tenancy violation: cannot access data for another business.'
    );
  }
  return ctx.business_id;
}

/**
 * Explicitly resolves a target business_id ONLY on designated platform-admin routes.
 */
export function resolvePlatformTargetBusinessId(
  ctx:
    | PlatformAdminContext
    | Pick<BusinessContext, 'business_id' | 'is_platform_admin' | 'role'>
    | (Pick<PlatformAdminContext, 'uid' | 'is_platform_admin' | 'role'> & { business_id?: string }),
  requested: unknown
): string {
  assertPlatformAdmin(ctx);
  const clean = typeof requested === 'string' ? requested.trim() : '';
  const fallback =
    'business_id' in ctx && typeof ctx.business_id === 'string' && ctx.business_id
      ? ctx.business_id
      : 'uid' in ctx && typeof ctx.uid === 'string'
        ? ctx.uid
        : '';
  return clean || fallback;
}

async function extractRequestScopeInputs(
  request: Request
): Promise<{ businessId?: string; branchId?: string }> {
  const url = new URL(request.url);
  let businessId = url.searchParams.get('business_id') ?? undefined;
  let branchId = url.searchParams.get('branch_id') ?? undefined;

  if (
    request.method !== 'GET' &&
    request.method !== 'HEAD' &&
    (businessId === undefined || branchId === undefined)
  ) {
    const contentType = String(request.headers.get('content-type') || '').toLowerCase();
    const looksJson = !contentType || contentType.includes('application/json');
    if (looksJson && request.body) {
      try {
        const text = await request.clone().text();
        if (text.trim().startsWith('{')) {
          const parsed = JSON.parse(text) as Record<string, unknown>;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            if (businessId === undefined && typeof parsed.business_id === 'string') {
              businessId = parsed.business_id;
            }
            if (branchId === undefined && typeof parsed.branch_id === 'string') {
              branchId = parsed.branch_id;
            }
          }
        }
      } catch {
        // Ignore unparseable/non-JSON bodies here; route handler will validate payload shape.
      }
    }
  }

  return { businessId, branchId };
}

function hasAnalyticsApiKeyHeader(request: Request): boolean {
  if (String(request.headers.get('x-analytics-key') || '').trim()) {
    return true;
  }
  const auth = String(request.headers.get('authorization') || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token.startsWith('mza_')) return true;
  }
  return false;
}

/**
 * Single central authorization entry point for module routes.
 * Enforces default deny when no policy (or no permission on a business policy) is declared,
 * verifies authenticated identity, separates platform privileges from tenant roles,
 * checks verified business + active staff/membership, validates branch scope, and enforces RBAC permission.
 */
export async function authorizeRoute(
  request: Request,
  env: Env,
  policy: RouteAuthPolicy | null | undefined,
  opts?: { requestedBusinessId?: unknown; requestedBranchId?: unknown }
): Promise<AuthorizedRouteContext> {
  if (!policy || typeof policy !== 'object' || !policy.access) {
    throw new GuardError(
      403,
      'AUTHZ_POLICY_MISSING',
      'Access denied: route authorization policy is not declared.'
    );
  }

  if (policy.access === 'public') {
    return {
      access: 'public',
      identity: null,
      platformAdmin: null,
      business: null,
      businessId: null,
    };
  }

  if (policy.access === 'session') {
    const identity = await requireSessionIdentity(request, env);
    return {
      access: 'session',
      identity,
      platformAdmin: null,
      business: null,
      businessId: null,
    };
  }

  if (policy.access === 'platform_admin') {
    const admin = await requirePlatformAdmin(request, env);
    if (policy.platformPermission) {
      const check = evaluatePermission(
        {
          uid: admin.uid,
          business_id: admin.uid,
          organisation_id: '',
          legal_entity_id: '',
          role: 'admin',
          is_platform_admin: true,
          branch_ids: [],
        },
        policy.platformPermission
      );
      if (!check.allowed) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          check.reason || `Platform admin lacks permission '${policy.platformPermission}'.`
        );
      }
    }
    return {
      access: 'platform_admin',
      identity: admin,
      platformAdmin: admin,
      business: null,
      businessId: null,
    };
  }

  if (policy.access === 'analytics_principal') {
    if (hasAnalyticsApiKeyHeader(request)) {
      return {
        access: 'analytics_principal',
        identity: null,
        platformAdmin: null,
        business: null,
        businessId: null,
      };
    }
    return authorizeRoute(
      request,
      env,
      {
        access: 'business_or_platform_admin',
        permission: policy.analyticsScope === 'analytics:ingest' ? 'branches.manage' : 'reports.view',
        branchScope: policy.branchScope ?? 'branch',
        allowStarBranch: policy.allowStarBranch,
      },
      opts
    );
  }

  const requiredPerms = [
    ...(policy.permission ? [policy.permission] : []),
    ...(policy.permissionsAny || []),
  ]
    .map((p) => p.trim())
    .filter(Boolean);

  if (requiredPerms.length === 0) {
    throw new GuardError(
      403,
      'AUTHZ_PERMISSION_REQUIRED',
      'Access denied: business route declares no required permission.'
    );
  }

  if (policy.access === 'business_or_platform_admin') {
    const identity = await requireSessionIdentity(request, env);
    if (identity.is_platform_admin) {
      const admin = await requirePlatformAdmin(request, env);
      return {
        access: 'platform_admin',
        identity: admin,
        platformAdmin: admin,
        business: null,
        businessId: null,
      };
    }
  } else if (policy.access !== 'business') {
    throw new GuardError(
      403,
      'AUTHZ_POLICY_MISSING',
      'Access denied: unsupported route authorization mode.'
    );
  }

  const biz = await requireBusiness(request, env);
  const scopeInputs =
    opts?.requestedBusinessId !== undefined || opts?.requestedBranchId !== undefined
      ? {
          businessId:
            typeof opts?.requestedBusinessId === 'string' ? opts.requestedBusinessId : undefined,
          branchId:
            typeof opts?.requestedBranchId === 'string' ? opts.requestedBranchId : undefined,
        }
      : await extractRequestScopeInputs(request);

  const businessId = resolveTenantBusinessId(biz, scopeInputs.businessId);
  const rawBranch = typeof scopeInputs.branchId === 'string' ? scopeInputs.branchId.trim() : '';
  const branchScope = policy.branchScope ?? 'none';

  let permBranchId: string | undefined;
  if (branchScope === 'consolidated') {
    const resolvedScope = resolveConsolidatedOrBranchScope(biz, rawBranch, {
      allowStar: policy.allowStarBranch,
    });
    permBranchId = resolvedScope === '__consolidated__' ? undefined : resolvedScope;
  } else if (branchScope === 'branch') {
    if (policy.allowStarBranch && rawBranch === '*') {
      permBranchId = undefined;
    } else {
      permBranchId = resolveTenantBranchId(biz, rawBranch || undefined);
    }
  } else if (rawBranch) {
    if (policy.allowStarBranch && rawBranch === '*') {
      permBranchId = undefined;
    } else {
      resolveTenantBranchId(biz, rawBranch);
      permBranchId = undefined;
    }
  }

  const allowed = requiredPerms.some(
    (perm) => evaluatePermission(biz, perm, permBranchId).allowed
  );
  if (!allowed) {
    requirePermission(biz, requiredPerms[0], permBranchId);
  }

  return {
    access: 'business',
    identity: null,
    platformAdmin: null,
    business: biz,
    businessId,
    branchId: permBranchId,
  };
}

/**
 * Resolves and enforces branch membership and RBAC scope for the active tenant context.
 */
export function resolveTenantBranchId(
  ctx: Pick<
    BusinessContext,
    'branch_ids' | 'has_branch_registry' | 'assignments' | 'branch_legal_entity_map' | 'legal_entity_id' | 'organisation_id' | 'business_id'
  >,
  requested: unknown
): string {
  if (ctx.has_branch_registry && ctx.branch_ids.length === 0) {
    throw new GuardError(403, 'FORBIDDEN', 'No active branches exist for this business.');
  }

  const activeAssigns = (ctx.assignments || []).filter((a) => a.active);
  const broadAssigns = activeAssigns.filter((a) => a.scope_type !== 'branch');
  const branchAssigns = activeAssigns.filter((a) => a.scope_type === 'branch');

  const rawRequested =
    typeof requested === 'string' && requested.trim()
      ? requested.trim().slice(0, 48)
      : '';

  const clean =
    rawRequested ||
    (broadAssigns.length === 0 && branchAssigns.length > 0
      ? branchAssigns[0].scope_id
      : ctx.branch_ids[0] || 'main');

  if (
    ctx.has_branch_registry
      ? !ctx.branch_ids.includes(clean)
      : ctx.branch_ids.length > 0 && !ctx.branch_ids.includes(clean)
  ) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      `Branch '${clean}' does not belong to this business.`
    );
  }

  if (activeAssigns.length > 0) {
    const allowedByOrgOrBiz = broadAssigns.some(
      (a) =>
        (a.scope_type === 'organisation' && a.scope_id === ctx.organisation_id) ||
        (a.scope_type === 'business' && a.scope_id === ctx.business_id)
    );
    if (!allowedByOrgOrBiz) {
      const targetEntity = ctx.branch_legal_entity_map[clean] || ctx.legal_entity_id;
      const allowedByEntity = broadAssigns.some(
        (a) => a.scope_type === 'entity' && a.scope_id === targetEntity
      );
      const allowedByBranch = branchAssigns.some((a) => a.scope_id === clean);
      if (!allowedByEntity && !allowedByBranch) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          `Branch '${clean}' is outside your assigned branch scope.`
        );
      }
    }
  }

  return clean;
}

/**
 * Resolves either consolidated multi-branch view (only for org/business/entity-scoped actors)
 * or a single validated branch for branch-restricted actors.
 */
export function resolveConsolidatedOrBranchScope(
  ctx: BusinessContext,
  requested: unknown,
  opts?: { allowStar?: boolean }
): string {
  const raw = typeof requested === 'string' ? requested.trim() : '';
  if (!raw || raw === '__consolidated__' || (opts?.allowStar && raw === '*')) {
    const activeAssigns = ctx.assignments.filter((a) => a.active);
    const hasBroadScope = activeAssigns.some((a) => a.scope_type !== 'branch');
    if (
      ctx.role === 'cashier' ||
      (activeAssigns.length > 0 && !hasBroadScope)
    ) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        'Role is restricted to assigned branch views.'
      );
    }
    return '__consolidated__';
  }
  return resolveTenantBranchId(ctx, raw);
}

/**
 * Central tenant-scoped repository enforcing business_id & branch scope on every query.
 */
export class TenantRepository {
  readonly db: Env['DB'];
  readonly ctx: BusinessContext;
  readonly businessId: string;

  constructor(db: Env['DB'], ctx: BusinessContext, requestedBusinessId?: unknown) {
    this.db = db;
    this.ctx = ctx;
    this.businessId = resolveTenantBusinessId(ctx, requestedBusinessId);
  }

  resolveBranch(requestedBranchId?: unknown): string {
    return resolveTenantBranchId(this.ctx, requestedBranchId);
  }

  requirePermission(key: string, branchId?: unknown): string | undefined {
    const cleanBranch =
      branchId !== undefined && branchId !== null && String(branchId).trim() !== ''
        ? this.resolveBranch(branchId)
        : undefined;
    requirePermission(this.ctx, key, cleanBranch);
    return cleanBranch;
  }

  async findScopedById<T extends Record<string, unknown>>(
    table: string,
    id: string,
    opts?: { idColumn?: string; branchId?: string }
  ): Promise<T | null> {
    if (!/^[a-z_][a-z0-9_]*$/i.test(table)) {
      throw new GuardError(400, 'INVALID_TABLE', 'Invalid repository table name.');
    }
    const idCol =
      opts?.idColumn && /^[a-z_][a-z0-9_]*$/i.test(opts.idColumn)
        ? opts.idColumn
        : 'id';
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;

    if (opts?.branchId) {
      const branch = this.resolveBranch(opts.branchId);
      return this.db
        .prepare(
          `SELECT * FROM ${table} WHERE business_id = ? AND branch_id = ? AND ${idCol} = ? LIMIT 1`
        )
        .bind(this.businessId, branch, cleanId)
        .first<T>();
    }

    return this.db
      .prepare(`SELECT * FROM ${table} WHERE business_id = ? AND ${idCol} = ? LIMIT 1`)
      .bind(this.businessId, cleanId)
      .first<T>();
  }

  async requireScopedById<T extends Record<string, unknown>>(
    table: string,
    id: string,
    opts?: {
      idColumn?: string;
      branchId?: string;
      notFoundCode?: string;
      notFoundMessage?: string;
    }
  ): Promise<T> {
    const row = await this.findScopedById<T>(table, id, opts);
    if (!row) {
      throw new GuardError(
        404,
        opts?.notFoundCode || 'NOT_FOUND',
        opts?.notFoundMessage || 'Record not found for this business.'
      );
    }
    return row;
  }
}

export function createTenantRepository(
  env: Env,
  ctx: BusinessContext,
  requestedBusinessId?: unknown
): TenantRepository {
  return new TenantRepository(env.DB, ctx, requestedBusinessId);
}
