import { liveReason } from '../../../src/shared/orgRegistry/multiRole.ts';
import { contractEnded } from '../../../src/shared/staffContract.ts';
import { SESSION_IDLE_CLAUSE, touchSessionActivity } from './sessionPolicy.ts';
import { firstWithSessionScope, staffTokenState } from './sessionScope.ts';
import { ASSIGNABLE_ROLES, isBranchBoundRole } from '../../../src/shared/orgRbac/assignableRoles.ts';
import {
  CANONICAL_ROLE_PERMISSIONS,
  evaluatePermission,
  type CanonicalRoleCode,
  type OrgScopeType,
  type ScopedRoleAssignment,
} from '../../../src/shared/orgRbac/permissions.ts';
import { assertTestAccountEnabledForAuth, assertTestAccountProductionActivated } from '../../../src/shared/testAccounts.ts';
import type { Env } from '../../index.ts';
import {
  getRoutePolicy,
  ROUTE_POLICIES,
  type RoutePolicy,
} from './routePolicies.ts';
import { verifyStaffToken } from './staffToken.ts';
import { ensureBusinessHierarchyForOwner } from './businessHierarchy.ts';
import { LICENCE_GATE_ENABLED, applyLicenceGate } from '../../../src/shared/orgRegistry/licenceGate.ts';

const SESSION_COOKIE = 'maze_session';

const BASE_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const ALLOWED_STAFF_ROLES = new Set<BusinessRole>(
  ASSIGNABLE_ROLES.map((r) => r.id as BusinessRole).filter((id) => id !== 'owner')
);

const ALLOWED_TENANT_ROLES = new Set<BusinessRole>(ASSIGNABLE_ROLES.map((r) => r.id as BusinessRole));

export type BusinessRole =
  | 'admin'
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'accountant'
  | 'auditor'
  // The other core job roles (see assignableRoles.ts). Checks that name a role never match these.
  | (string & {});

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
 * - Client-supplied x-staff-id / x-staff-role headers never establish identity.
 */
async function resolveStaffInputs(
  request: Request,
  env: Pick<Env, 'REQUIRE_STAFF_TOKEN'>,
  ownerUid: string
): Promise<{ staffId: string; staffRole: string; viaToken: boolean; tokenCv: number | null }> {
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
    // A verified signed token is authoritative; ignore any accompanying client role header.
    return { staffId: claims.sid, staffRole: '', viaToken: true, tokenCv: claims.cv ?? null };
  }

  // Client-supplied staff IDs and roles are never an identity source.
  // Older clients must complete the existing PIN flow and send its signed token.
  if (headerStaffId || headerStaffRole) {
    throw new GuardError(401, 'STAFF_TOKEN_REQUIRED', 'Staff session required. Enter your PIN again.');
  }
  return { staffId: '', staffRole: '', viaToken: false, tokenCv: null };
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

function normalizeRoleAssignmentCode(raw: unknown, allowAdmin: boolean): BusinessRole | null {
  const clean = String(raw || '').trim().toLowerCase() as BusinessRole;
  if (clean === 'admin') {
    return allowAdmin ? 'admin' : null;
  }
  return ALLOWED_TENANT_ROLES.has(clean) ? clean : null;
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
  credentials_version?: number | null;
  contract_end?: string | null;
}

/**
 * Loads a staff row including credentials_version. Falls back to the legacy column set
 * (version 1) only when the column does not exist yet.
 */
export async function selectShopStaffRow(
  db: Env['DB'],
  shopUid: string,
  staffId: string
): Promise<ShopStaffRow | null> {
  try {
    return await db
      .prepare(
        'SELECT id, shop_uid, role, active, status, credentials_version, contract_end FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1'
      )
      .bind(shopUid, staffId)
      .first<ShopStaffRow>();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (/no such column/i.test(msg) && /contract_end/i.test(msg)) {
      return db
        .prepare('SELECT id, shop_uid, role, active, status, credentials_version FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
        .bind(shopUid, staffId)
        .first<ShopStaffRow>();
    }
    if (/no such column/i.test(msg) && /credentials_version/i.test(msg)) {
      return db
        .prepare('SELECT id, shop_uid, role, active, status FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
        .bind(shopUid, staffId)
        .first<ShopStaffRow>();
    }
    throw err;
  }
}

/**
 * A staff token is only valid while the staff member's credentials (PIN, role, active state)
 * are unchanged. Tokens without a cv claim are accepted only for rows still at version 1.
 */
export function assertStaffTokenCredentialsFresh(
  row: Pick<ShopStaffRow, 'credentials_version'>,
  tokenCv: number | null,
  viaToken: boolean
): void {
  if (!viaToken) return;
  const raw = Number(row.credentials_version ?? 1);
  const rowCv = Number.isInteger(raw) && raw >= 1 ? raw : 1;
  const ok = tokenCv === null ? rowCv === 1 : tokenCv === rowCv;
  if (!ok) {
    throw new GuardError(401, 'STAFF_TOKEN_REVOKED', 'Staff credentials changed. Enter your PIN again.');
  }
}

interface AssignmentLifecycleRow {
  id: string;
  role_id: string;
  active: number;
  status: string;
  starts_at: string | null;
  expires_at: string | null;
}

/** A role assignment row counts only when it is live now: active, status 'active', started and not expired. */
function isLiveAssignmentRow(row: { active: number; status: string; starts_at: string | null; expires_at: string | null }): boolean {
  // Map the column names explicitly: a missed start or expiry would silently stop being enforced.
  return (
    liveReason(
      { active: Number(row.active) === 1, status: row.status, startsAt: row.starts_at, expiresAt: row.expires_at },
      new Date()
    ) === null
  );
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
  status: string;
  starts_at: string | null;
  expires_at: string | null;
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
  const user = await firstWithSessionScope<SessionUserRow & { pending?: number; approved?: number; session_scope?: string }>(env.DB, `SELECT u.uid, u.username, u.role, u.admin, u.vendor_profile, u.pending, u.approved, s.scope AS session_scope FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ? ${SESSION_IDLE_CLAUSE} LIMIT 1`, [digest, nowSec, nowSec]);

  if (!user) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  if (user.session_scope === 'signin') {
    throw new GuardError(403, 'SIGNIN_REQUIRED', 'Sign in with your role to continue.');
  }
  const staffState = await staffTokenState(env.DB, request, digest, user.uid);
  if (staffState === 'missing') {
    throw new GuardError(403, 'SIGNIN_REQUIRED', 'Sign in with your role to continue.');
  }
  if (staffState === 'invalid') {
    throw new GuardError(401, 'STAFF_TOKEN_INVALID', 'Staff session expired. Sign in again.');
  }
  assertTestAccountEnabledForAuth(user.uid, env);
  await assertTestAccountProductionActivated(user.uid, env.DB, env);
  await touchSessionActivity(env.DB, digest, nowSec);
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
  const inputs = await resolveStaffInputs(request, opts?.env ?? {}, user.uid);
  const fallbackStaffId = String(opts?.fallbackStaffId || '').trim().slice(0, 96);
  const staffIdHdr = inputs.staffId || (inputs.viaToken ? '' : fallbackStaffId);
  const staffRoleHdr = inputs.staffRole;

  if (staffRoleHdr && !ALLOWED_STAFF_ROLES.has(staffRoleHdr as BusinessRole)) {
    throw new GuardError(403, 'ROLE_ESCALATION_DENIED', 'Invalid or disallowed staff role header.');
  }
  if (staffRoleHdr && !staffIdHdr) {
    throw new GuardError(403, 'ROLE_ESCALATION_DENIED', 'A staff role cannot be asserted without a verified staff identity.');
  }

  const isDbAdmin = Boolean(user.admin);

  if (staffIdHdr) {
    const shopStaffRow = await selectShopStaffRow(db, user.uid, staffIdHdr).catch((err) => {
      if (isMissingTableError(err)) return null;
      throw err;
    });

    if (!shopStaffRow) {
      throw new GuardError(
        403,
        'STAFF_NOT_FOUND',
        'Staff member is not active or does not belong to this business.'
      );
    }
    if (
      Number(shopStaffRow.active) !== 1 ||
      (shopStaffRow.status && shopStaffRow.status.toLowerCase() !== 'active')
    ) {
      throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff membership is inactive or revoked.');
    }
    if (contractEnded(shopStaffRow.contract_end)) {
      throw new GuardError(403, 'CONTRACT_ENDED', 'This contract has ended. Ask HR.');
    }
    assertStaffTokenCredentialsFresh(shopStaffRow, inputs.tokenCv, inputs.viaToken);

    const assignRows = await db
      .prepare(
        `SELECT id, role_id, active, status, starts_at, expires_at
         FROM role_assignments
         WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?)
         LIMIT 50`
      )
      .bind(user.uid, staffIdHdr, staffIdHdr)
      .all<AssignmentLifecycleRow>()
      .catch((err) => {
        if (isMissingTableError(err)) return { results: [] as Array<AssignmentLifecycleRow> };
        throw err;
      });

    const allAssigns = assignRows.results || [];
    const activeAssigns = allAssigns.filter((r) => isLiveAssignmentRow(r));
    if (allAssigns.length > 0 && activeAssigns.length === 0) {
      throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff role assignment has been revoked.');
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
      `SELECT id, role_id, active, status, starts_at, expires_at
       FROM role_assignments
       WHERE business_id = ? AND subject_uid = ?
       LIMIT 50`
    )
    .bind(user.uid, user.uid)
    .all<AssignmentLifecycleRow>()
    .catch((err) => {
      if (isMissingTableError(err)) return { results: [] as Array<AssignmentLifecycleRow> };
      throw err;
    });

  const allUserAssigns = userAssignsRes.results || [];
  const activeUserAssigns = allUserAssigns.filter((r) => isLiveAssignmentRow(r));
  if (allUserAssigns.length > 0 && activeUserAssigns.length === 0) {
    throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Business role assignment has been revoked.');
  }

  const baseRole =
    normalizeRoleAssignmentCode(activeUserAssigns[0]?.role_id, isDbAdmin) ||
    (isDbAdmin ? 'admin' : 'owner');

  if (staffRoleHdr) {
    if (baseRole !== 'owner' && baseRole !== 'admin' && staffRoleHdr !== baseRole) {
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

const authorizedBusinessContextRequestCache = new WeakMap<
  Request,
  WeakMap<Env, Promise<BusinessContext>>
>();

/**
 * Prime a one-use context handoff from authorizeRoute to the route handler.
 * The handler's first requireBusiness() reuses this exact request's result;
 * subsequent calls and all standalone calls revalidate normally.
 */
function authorizeBusinessContext(request: Request, env: Env): Promise<BusinessContext> {
  let envCache = authorizedBusinessContextRequestCache.get(request);
  if (!envCache) {
    envCache = new WeakMap<Env, Promise<BusinessContext>>();
    authorizedBusinessContextRequestCache.set(request, envCache);
  }
  const pending = resolveBusinessContext(request, env);
  envCache.set(env, pending);
  void pending.catch(() => {
    if (envCache?.get(env) === pending) envCache.delete(env);
  });
  return pending;
}

/**
 * Consume only the authorization-to-handler handoff for this exact request.
 * Direct calls and any later calls retain the original fresh-check behavior.
 */
export function requireBusiness(request: Request, env: Env): Promise<BusinessContext> {
  const envCache = authorizedBusinessContextRequestCache.get(request);
  const cached = envCache?.get(env);
  if (cached) {
    envCache?.delete(env);
    return cached;
  }
  return resolveBusinessContext(request, env);
}

/**
 * Account identity, password, device-session, deletion and personal-vault controls are
 * reserved to the household account holder or the business owner. Ordinary business
 * staff keep their operational permissions but cannot administer the owner account.
 */
export async function requireAccountOwner(
  request: Request,
  env: Env,
  identity: Pick<SessionIdentity, 'role' | 'admin'>
): Promise<void> {
  if (Boolean(identity.admin) || identity.role === 'consumer') return;
  if (identity.role !== 'vendor') {
    throw new GuardError(403, 'ACCOUNT_OWNER_REQUIRED', 'Only the account owner can change account security settings.');
  }
  const ctx = await requireBusiness(request, env);
  if (ctx.role !== 'owner') {
    throw new GuardError(403, 'ACCOUNT_OWNER_REQUIRED', 'Only the business owner can change account security settings.');
  }
}

async function resolveBusinessContext(
  request: Request,
  env: Env
): Promise<BusinessContext> {
  const user = await requireSessionIdentity(request, env);

  const isDbAdmin = Boolean(user.admin);
  if (user.role !== 'vendor' && !isDbAdmin) {
    throw new GuardError(403, 'FORBIDDEN', 'Business account required');
  }

  const hasStaffHeaders = ['x-staff-id', 'x-staff-role', 'x-staff-token'].some((name) =>
    Boolean(String(request.headers.get(name) || '').trim())
  );
  if (user.admin && hasStaffHeaders) {
    throw new GuardError(403, 'ROLE_ESCALATION_DENIED', 'Platform admins cannot use tenant staff headers.');
  }

  const profileBranchIds = resolveBranchIds(user.vendor_profile);
  const staffInputs = await resolveStaffInputs(request, env, user.uid);
  const staffIdHdr = staffInputs.staffId;
  const staffRoleHdr = staffInputs.staffRole;

  if (staffRoleHdr && !ALLOWED_STAFF_ROLES.has(staffRoleHdr as BusinessRole)) {
    throw new GuardError(403, 'ROLE_ESCALATION_DENIED', 'Invalid or disallowed x-staff-role header.');
  }
  if (staffRoleHdr && !staffIdHdr) {
    throw new GuardError(403, 'ROLE_ESCALATION_DENIED', 'A staff role cannot be asserted without a verified staff identity.');
  }

  let organisationId = `org_${user.uid}`;
  let legalEntityId = `ent_${user.uid}`;
  let branchIds = [...profileBranchIds];
  let hasBranchRegistry = false;
  const branchLegalEntityMap: Record<string, string> = {};
  let assignments: ScopedRoleAssignment[] = [];
  let permissionsSource: 'db' | 'legacy_fallback' = 'legacy_fallback';
  let role: BusinessRole = isDbAdmin ? 'admin' : 'owner';
  let isPlatformAdmin = isDbAdmin;

  try {
    const subjectUid = staffIdHdr || user.uid;
    const loadBusinessRow = () =>
      env.DB.prepare(
        'SELECT id, organisation_id, legal_entity_id, status FROM businesses WHERE id = ? LIMIT 1'
      )
        .bind(user.uid)
        .first<BusinessMetaRow>()
        .catch((err) => {
          if (isMissingTableError(err)) return null;
          throw err;
        });

    let bizRow = await loadBusinessRow();
    if (!bizRow) {
      // Migration 0023 backfilled only businesses that existed when it ran. Repair a newly
      // registered vendor once, on its first business request, rather than writing on every request.
      await ensureBusinessHierarchyForOwner(env.DB, user.uid);
      bizRow = await loadBusinessRow();
    }
    if (!bizRow) {
      throw new GuardError(403, 'BUSINESS_INACTIVE', 'Business account could not be verified.');
    }

    const [branchRes, assignRes, shopStaffRow] = await Promise.all([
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
                ra.role_id, ra.scope_type, ra.scope_id, ra.active, ra.status, ra.starts_at, ra.expires_at, rp.permission_key
         FROM role_assignments ra
         LEFT JOIN role_permissions rp ON rp.role_id = ra.role_id
         WHERE ra.business_id = ? AND (ra.subject_uid = ? OR (? != '' AND ra.staff_id = ?))
         LIMIT 5000`
      )
        .bind(user.uid, subjectUid, staffIdHdr, staffIdHdr)
        .all<AssignmentJoinedRow>()
        .catch((err) => {
          if (isMissingTableError(err)) return { results: [] as AssignmentJoinedRow[] };
          throw err;
        }),
      staffIdHdr
        ? selectShopStaffRow(env.DB, user.uid, staffIdHdr).catch((err) => {
            if (isMissingTableError(err)) return null;
            throw err;
          })
        : Promise.resolve(null),
    ]);

    const bizStatus = String(bizRow.status || 'ACTIVE').trim().toUpperCase();
    if (bizStatus !== 'ACTIVE') {
      throw new GuardError(403, 'BUSINESS_INACTIVE', 'Business account is not active.');
    }
    organisationId = bizRow.organisation_id;
    legalEntityId = bizRow.legal_entity_id;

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
    const activeAssignRows = allAssignRows.filter((r) => isLiveAssignmentRow(r));

    if (staffIdHdr) {
      if (!shopStaffRow) {
        throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff membership no longer exists.');
      }
      if (
        Number(shopStaffRow.active) !== 1 ||
        (shopStaffRow.status && shopStaffRow.status.toLowerCase() !== 'active')
      ) {
        throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff membership is inactive or revoked.');
      }
      if (contractEnded(shopStaffRow.contract_end)) {
        throw new GuardError(403, 'CONTRACT_ENDED', 'This contract has ended. Ask HR.');
      }
      assertStaffTokenCredentialsFresh(shopStaffRow, staffInputs.tokenCv, staffInputs.viaToken);

      if (allAssignRows.length > 0 && activeAssignRows.length === 0) {
        throw new GuardError(403, 'MEMBERSHIP_REVOKED', 'Staff role assignment has been revoked.');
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
      isPlatformAdmin = false;
    } else {
      if (allAssignRows.length > 0 && activeAssignRows.length === 0) {
        throw new GuardError(
          403,
          'MEMBERSHIP_REVOKED',
          'Business role assignment has been revoked.'
        );
      }

      const dbUserRole =
        normalizeRoleAssignmentCode(activeAssignRows[0]?.role_id, isDbAdmin) ||
        (isDbAdmin ? 'admin' : 'owner');

      if (staffRoleHdr) {
        if (dbUserRole !== 'owner' && dbUserRole !== 'admin' && staffRoleHdr !== dbUserRole) {
          throw new GuardError(
            403,
            'ROLE_ESCALATION_DENIED',
            'Cannot escalate beyond verified server role.'
          );
        }
        role = staffRoleHdr as BusinessRole;
        isPlatformAdmin = false;
      } else {
        role = dbUserRole;
        isPlatformAdmin = isDbAdmin && dbUserRole === 'admin';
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

    let licenceDenied = false;
    if (LICENCE_GATE_ENABLED && staffIdHdr && grouped.size > 0) {
      const gated = await applyLicenceGate(env.DB, user.uid, staffIdHdr, Array.from(grouped.values()), new Date());
      for (const row of Array.from(grouped.values())) {
        if (gated.deniedRoleIds.includes(row.role_id)) {
          grouped.delete(row.id);
          licenceDenied = true;
        }
      }
    }
    if (grouped.size > 0) {
      assignments = Array.from(grouped.values());
      permissionsSource = 'db';
    } else if (licenceDenied) {
      // A licence-denied role must not fall back to the role's default permissions.
      assignments = [];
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
    role = staffRoleHdr ? (staffRoleHdr as BusinessRole) : isDbAdmin ? 'admin' : 'owner';
    isPlatformAdmin = isDbAdmin && !staffRoleHdr;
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
  ctx: Pick<BusinessContext, 'business_id' | 'is_platform_admin' | 'role'>,
  requested: unknown
): string {
  assertPlatformAdmin(ctx);
  const clean = typeof requested === 'string' ? requested.trim() : '';
  return clean || ctx.business_id;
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
  const activeAssigns = ctx.assignments.filter((a) => a.active);
  const hasBroadScope = activeAssigns.some((a) => a.scope_type !== 'branch');
  const branchRestricted =
    isBranchBoundRole(ctx.role) || (activeAssigns.length > 0 && !hasBroadScope);

  // An omitted branch defaults to the actor's assigned branch; only an explicit
  // consolidated or wildcard request is denied for branch-restricted actors.
  if (!raw) {
    return branchRestricted ? resolveTenantBranchId(ctx, undefined) : '__consolidated__';
  }
  if (raw === '__consolidated__' || (opts?.allowStar && raw === '*')) {
    if (branchRestricted) {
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
 * Explicit allowlist: add a table only after confirming tenant ownership columns
 * and positive/cross-tenant/cross-branch tests. Never use this repository for
 * global, user-owned, or platform tables.
 */
const TENANT_SCOPED_TABLES = new Set([
  'partners',
  'ad_campaigns',
  'partner_feed_runs',
  'partner_commission_schedules',
  'partner_catalog_items',
  'partner_clicks',
  'partner_conversions',
  'partner_reconciliations',
]);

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

  private assertTenantTable(table: string): void {
    if (!TENANT_SCOPED_TABLES.has(table)) {
      throw new GuardError(400, 'UNSCOPED_TABLE', 'Table is not registered for tenant-scoped access.');
    }
  }

  resolveBranch(requestedBranchId?: unknown): string {
    return resolveTenantBranchId(this.ctx, requestedBranchId);
  }

  private effectiveBranch(requestedBranchId?: unknown): string | undefined {
    if (requestedBranchId !== undefined && requestedBranchId !== null && String(requestedBranchId).trim()) {
      return this.resolveBranch(requestedBranchId);
    }
    const active = (this.ctx.assignments || []).filter((a) => a.active);
    const hasBroad = active.some((a) => a.scope_type !== 'branch');
    if (isBranchBoundRole(this.ctx.role) || (active.length > 0 && !hasBroad)) {
      return this.resolveBranch();
    }
    return undefined;
  }

  requirePermission(key: string, branchId?: unknown): string | undefined {
    const cleanBranch =
      branchId !== undefined && branchId !== null && String(branchId).trim() !== ''
        ? this.resolveBranch(branchId)
        : undefined;
    requirePermission(this.ctx, key, cleanBranch);
    return cleanBranch;
  }

  async findScopedById<T extends object>(
    table: string,
    id: string,
    opts?: { idColumn?: string; branchId?: string }
  ): Promise<T | null> {
    this.assertTenantTable(table);
    const idCol =
      opts?.idColumn && /^[a-z_][a-z0-9_]*$/i.test(opts.idColumn)
        ? opts.idColumn
        : 'id';
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;

    const effectiveBranch = this.effectiveBranch(opts?.branchId);
    if (effectiveBranch) {
      const branch = effectiveBranch;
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

  async requireScopedById<T extends object>(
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

  /**
   * Lists only rows owned by this tenant. Pass branchId for branch-specific resources.
   * Identifiers are code-owned constants; values are always bound parameters.
   */
  async listScoped<T extends object>(
    table: string,
    opts?: {
      branchId?: string;
      filters?: Record<string, string | number | boolean | null>;
      limit?: number;
      orderBy?: string;
      direction?: 'ASC' | 'DESC';
    }
  ): Promise<T[]> {
    this.assertTenantTable(table);
    const limitRaw = Number(opts?.limit ?? 100);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.trunc(limitRaw))) : 100;
    const defaultDirection = opts?.direction === 'DESC' ? 'DESC' : 'ASC';
    const orderBy = (opts?.orderBy || 'id').split(',').map((term) => {
      const match = term.trim().match(/^([a-z_][a-z0-9_]*)(?:\s+(ASC|DESC))?$/i);
      if (!match) {
        throw new GuardError(400, 'INVALID_COLUMN', 'Invalid repository sort column.');
      }
      return `${match[1]} ${String(match[2] || defaultDirection).toUpperCase()}`;
    }).join(', ');
    const where: string[] = [];
    const bindings: unknown[] = [this.businessId];
    const effectiveBranch = this.effectiveBranch(opts?.branchId);
    if (effectiveBranch) {
      where.push('branch_id = ?');
      bindings.push(effectiveBranch);
    }
    for (const [column, value] of Object.entries(opts?.filters || {})) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(column) || ['business_id', 'branch_id'].includes(column)) {
        throw new GuardError(400, 'INVALID_COLUMN', 'Invalid repository filter column.');
      }
      where.push(`${column} = ?`);
      bindings.push(value);
    }
    bindings.push(limit);
    const result = await this.db.prepare(
      `SELECT * FROM ${table} WHERE business_id = ?${where.map((c) => ` AND ${c}`).join('')} ORDER BY ${orderBy} LIMIT ?`
    ).bind(...bindings).all<T>();
    return result.results || [];
  }

  /** Inserts a row while forcibly binding ownership to this tenant. */
  async insertScoped(
    table: string,
    values: Record<string, unknown>,
    opts?: { branchId?: string }
  ): Promise<void> {
    this.assertTenantTable(table);
    const entries = Object.entries(values).filter(([key]) => key !== 'business_id' && key !== 'branch_id');
    if (!entries.length || entries.some(([key]) => !/^[a-z_][a-z0-9_]*$/i.test(key))) {
      throw new GuardError(400, 'INVALID_COLUMN', 'Invalid repository insert columns.');
    }
    const branch = this.effectiveBranch(opts?.branchId);
    const extraColumns = [...(branch ? ['branch_id'] : []), ...entries.map(([key]) => key)];
    const bindings = [this.businessId, ...(branch ? [branch] : []), ...entries.map(([, value]) => value)];
    const extraPlaceholders = extraColumns.map(() => ', ?').join('');
    await this.db.prepare(
      `INSERT INTO ${table} (business_id${extraColumns.map((c) => `, ${c}`).join('')}) VALUES (?${extraPlaceholders})`
    ).bind(...bindings).run();
  }

  /** Updates only a row owned by this tenant; tenant and branch ownership cannot be changed. */
  async updateScopedById(
    table: string,
    id: string,
    patch: Record<string, unknown>,
    opts?: { idColumn?: string; branchId?: string }
  ): Promise<number> {
    this.assertTenantTable(table);
    const idColumn = opts?.idColumn || 'id';
    if (!/^[a-z_][a-z0-9_]*$/i.test(idColumn)) {
      throw new GuardError(400, 'INVALID_COLUMN', 'Invalid repository ID column.');
    }
    const entries = Object.entries(patch).filter(([key]) => !['id', idColumn, 'business_id', 'branch_id'].includes(key));
    if (!entries.length || entries.some(([key]) => !/^[a-z_][a-z0-9_]*$/i.test(key))) {
      throw new GuardError(400, 'INVALID_COLUMN', 'Invalid repository update columns.');
    }
    const effectiveBranch = this.effectiveBranch(opts?.branchId);
    const branchClause = effectiveBranch ? ' AND branch_id = ?' : '';
    const bindings = [...entries.map(([, value]) => value), this.businessId];
    if (effectiveBranch) bindings.push(effectiveBranch);
    bindings.push(String(id || '').trim());
    const result = await this.db.prepare(
      `UPDATE ${table} SET ${entries.map(([key]) => key + ' = ?').join(', ')} WHERE business_id = ?${branchClause} AND ${idColumn} = ?`
    ).bind(...bindings).run();
    return Number(result.meta?.changes || 0);
  }

  /** Deletes only a row owned by this tenant; optional branch scope is mandatory when supplied. */
  async deleteScopedById(
    table: string,
    id: string,
    opts?: { idColumn?: string; branchId?: string }
  ): Promise<number> {
    this.assertTenantTable(table);
    const idColumn = opts?.idColumn || 'id';
    if (!/^[a-z_][a-z0-9_]*$/i.test(idColumn)) {
      throw new GuardError(400, 'INVALID_COLUMN', 'Invalid repository ID column.');
    }
    const effectiveBranch = this.effectiveBranch(opts?.branchId);
    const branchClause = effectiveBranch ? ' AND branch_id = ?' : '';
    const bindings = effectiveBranch
      ? [this.businessId, effectiveBranch, String(id || '').trim()]
      : [this.businessId, String(id || '').trim()];
    const result = await this.db
      .prepare(`DELETE FROM ${table} WHERE business_id = ?${branchClause} AND ${idColumn} = ?`)
      .bind(...bindings)
      .run();
    return Number(result.meta?.changes || 0);
  }

  /** Resolves a child only when both it and its parent belong to this tenant. */
  async findRelatedScopedById<T extends object>(
    childTable: string,
    childId: string,
    parentTable: string,
    parentId: string,
    parentForeignKey: string,
    opts?: { idColumn?: string; parentIdColumn?: string; branchId?: string }
  ): Promise<T | null> {
    this.assertTenantTable(childTable);
    this.assertTenantTable(parentTable);
    for (const identifier of [parentForeignKey, opts?.idColumn || 'id', opts?.parentIdColumn || 'id']) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(identifier)) {
        throw new GuardError(400, 'INVALID_COLUMN', 'Invalid repository relation identifier.');
      }
    }
    const effectiveBranch = this.effectiveBranch(opts?.branchId);
    const parent = await this.findScopedById<Record<string, unknown>>(parentTable, parentId, {
      idColumn: opts?.parentIdColumn || 'id',
      branchId: effectiveBranch,
    });
    if (!parent) return null;
    const parentBranch =
      effectiveBranch ||
      (typeof parent.branch_id === 'string' && parent.branch_id.trim() ? parent.branch_id : undefined);
    const branchClause = parentBranch ? ' AND branch_id = ?' : '';
    const bindings = parentBranch
      ? [this.businessId, parentId, parentBranch, childId]
      : [this.businessId, parentId, childId];
    return this.db.prepare(
      `SELECT * FROM ${childTable} WHERE business_id = ? AND ${parentForeignKey} = ?${branchClause} AND ${opts?.idColumn || 'id'} = ? LIMIT 1`
    ).bind(...bindings).first<T>();
  }
}

export function createTenantRepository(
  env: Env,
  ctx: BusinessContext,
  requestedBusinessId?: unknown
): TenantRepository {
  return new TenantRepository(env.DB, ctx, requestedBusinessId);
}

export type RouteAuthorizationResult =
  | { kind: 'public'; policy: RoutePolicy }
  | { kind: 'session'; policy: RoutePolicy; identity: SessionIdentity }
  | { kind: 'platform_admin'; policy: RoutePolicy; admin: PlatformAdminContext }
  | { kind: 'delegated'; policy: RoutePolicy }
  | { kind: 'business'; policy: RoutePolicy; business: BusinessContext; branchId?: string };

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

async function peekJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return null;
  }
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('json') && !contentType.includes('text/')) {
    return null;
  }
  try {
    const raw = await request.clone().text();
    if (!raw || !raw.trim()) return null;
    return asPlainRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function hasDelegatedAltAuth(request: Request, altAuth: RoutePolicy['altAuth']): boolean {
  if (altAuth === 'analytics_api_key') {
    if (String(request.headers.get('x-analytics-key') || '').trim()) {
      return true;
    }
    const auth = String(request.headers.get('authorization') || '').trim();
    if (auth.toLowerCase().startsWith('bearer ') && auth.slice(7).trim().startsWith('mza_')) {
      return true;
    }
    return false;
  }
  if (altAuth === 'partner_postback') {
    return Boolean(
      String(request.headers.get('x-partner-signature') || '').trim() ||
        String(request.headers.get('x-partner-secret') || '').trim()
    );
  }
  return false;
}

export function assertRoutePolicyConfigured(
  method: string,
  path: string,
  policies: Record<string, RoutePolicy> = ROUTE_POLICIES
): RoutePolicy {
  const policy = getRoutePolicy(method, path, policies);
  if (!policy) {
    throw new GuardError(
      403,
      'AUTHZ_POLICY_MISSING',
      `Route '${method.toUpperCase()} ${path}' has no declared authorization policy.`
    );
  }
  if (policy.kind === 'business') {
    const single = typeof policy.permission === 'string' ? policy.permission.trim() : '';
    const anyPerms = Array.isArray(policy.anyPermission)
      ? policy.anyPermission.map((p) => String(p || '').trim()).filter(Boolean)
      : [];
    const allPerms = Array.isArray(policy.allPermissions)
      ? policy.allPermissions.map((p) => String(p || '').trim()).filter(Boolean)
      : [];
    if (policy.branchScope === 'resource') {
      if (!single || anyPerms.length > 0 || allPerms.length > 0) {
        throw new GuardError(
          403,
          'AUTHZ_POLICY_INVALID',
          `Resource-scoped route '${method.toUpperCase()} ${path}' must declare exactly one permission for its handler to enforce against the stored resource branch.`
        );
      }
    } else if (!single && anyPerms.length === 0 && allPerms.length === 0) {
      throw new GuardError(
        403,
        'AUTHZ_PERMISSION_REQUIRED',
        `Business route '${method.toUpperCase()} ${path}' must declare a required permission.`
      );
    }
  }
  return policy;
}

export async function authorizeRoute(
  request: Request,
  env: Env,
  route: { method: string; path: string; url?: URL },
  policies: Record<string, RoutePolicy> = ROUTE_POLICIES
): Promise<RouteAuthorizationResult> {
  const policy = assertRoutePolicyConfigured(route.method, route.path, policies);

  if (policy.kind === 'public') {
    return { kind: 'public', policy };
  }

  if (policy.kind === 'session') {
    const identity = await requireSessionIdentity(request, env);
    return { kind: 'session', policy, identity };
  }

  if (policy.kind === 'platform_admin') {
    const admin = await requirePlatformAdmin(request, env);
    return { kind: 'platform_admin', policy, admin };
  }

  if (policy.kind !== 'business') {
    throw new GuardError(
      403,
      'AUTHZ_POLICY_MISSING',
      `Route '${route.method.toUpperCase()} ${route.path}' has invalid authorization policy kind.`
    );
  }

  if (policy.altAuth && hasDelegatedAltAuth(request, policy.altAuth)) {
    return { kind: 'delegated', policy };
  }

  const ctx = await authorizeBusinessContext(request, env);
  const url = route.url ?? new URL(request.url);
  const body = await peekJsonObject(request);

  const requestedBusinessId = url.searchParams.get('business_id') ?? body?.business_id;
  if (policy.allowGlobalBusinessWildcard === 'star') {
    const cleanReq = typeof requestedBusinessId === 'string' ? requestedBusinessId.trim() : '';
    if (cleanReq === '*') {
      if (!ctx.is_platform_admin) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          'Only Platform Admins can access platform-wide (*) scope.'
        );
      }
    } else {
      resolveTenantBusinessId(ctx, requestedBusinessId);
    }
  } else if (policy.allowGlobalBusinessWildcard === 'any_for_admin') {
    if (!ctx.is_platform_admin) {
      resolveTenantBusinessId(ctx, requestedBusinessId);
    }
  } else {
    resolveTenantBusinessId(ctx, requestedBusinessId);
  }

  const rawBranch =
    url.searchParams.get('branch_id') ??
    body?.branch_id ??
    asPlainRecord(body?.assessment)?.branch_id ??
    asPlainRecord(body?.result)?.branch_id ??
    asPlainRecord(body?.twin)?.branch_id;
  const cleanRawBranch = typeof rawBranch === 'string' ? rawBranch.trim() : '';
  const isAdminStarBiz =
    policy.allowGlobalBusinessWildcard === 'star' &&
    typeof requestedBusinessId === 'string' &&
    requestedBusinessId.trim() === '*' &&
    ctx.is_platform_admin;

  let resolvedBranchId: string | undefined;
  let permBranchId: string | undefined;

  if (isAdminStarBiz && !cleanRawBranch) {
    resolvedBranchId = undefined;
    permBranchId = undefined;
  } else if (policy.branchScope === 'consolidated') {
    const scope = resolveConsolidatedOrBranchScope(ctx, rawBranch, {
      allowStar: Boolean(policy.allowStarBranch),
    });
    resolvedBranchId = scope;
    permBranchId = scope === '__consolidated__' ? undefined : scope;
  } else if (policy.branchScope === 'resource') {
    // The handler loads the tenant-owned resource and enforces policy.permission
    // against its stored branch before returning data, replaying idempotency, or mutating.
    if (cleanRawBranch) {
      resolvedBranchId = resolveTenantBranchId(ctx, cleanRawBranch);
    }
    permBranchId = undefined;
  } else if (policy.branchScope === 'branch') {
    if (policy.allowStarBranch && cleanRawBranch === '*') {
      resolveConsolidatedOrBranchScope(ctx, '*', { allowStar: true });
      resolvedBranchId = '*';
      permBranchId = undefined;
    } else {
      const branchId = resolveTenantBranchId(ctx, rawBranch);
      resolvedBranchId = branchId;
      permBranchId = branchId;
    }
  } else if (cleanRawBranch) {
    if (policy.allowStarBranch && cleanRawBranch === '*') {
      resolveConsolidatedOrBranchScope(ctx, '*', { allowStar: true });
      resolvedBranchId = '*';
      permBranchId = undefined;
    } else {
      const branchId = resolveTenantBranchId(ctx, cleanRawBranch);
      resolvedBranchId = branchId;
      permBranchId = branchId;
    }
  }

  if (policy.branchScope !== 'resource') {
    const allPerms = Array.isArray(policy.allPermissions) ? policy.allPermissions : [];
    for (const perm of allPerms) {
      requirePermission(ctx, perm, permBranchId);
    }

    const anyPerms = Array.isArray(policy.anyPermission) ? policy.anyPermission : [];
    if (anyPerms.length > 0) {
      const allowed = anyPerms.some(
        (perm) => evaluatePermission(ctx, perm, permBranchId).allowed
      );
      if (!allowed) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          `Role '${ctx.role}' lacks required permission (${anyPerms.join(' or ')})`
        );
      }
    }

    if (policy.permission) {
      requirePermission(ctx, policy.permission, permBranchId);
    }
  }

  return {
    kind: 'business',
    policy,
    business: ctx,
    branchId: resolvedBranchId,
  };
}
