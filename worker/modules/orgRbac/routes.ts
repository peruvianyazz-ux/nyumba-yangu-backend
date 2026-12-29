import { canManageRole } from '../../../src/shared/orgRbac/assignableRoles.ts';
import type {
  BranchRecord,
  BusinessRecord,
  DepartmentRecord,
  LegalEntityRecord,
  OrgScopeType,
  OrganisationRecord,
  ScopedRoleAssignment,
  TerminalRecord,
  WarehouseRecord,
} from '../../../src/shared/orgRbac/permissions.ts';
import { qualificationForRole } from '../../../src/shared/orgRegistry/licenceGate.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import { CANONICAL_PERMISSION_KEYS, evaluatePermission } from '../../../src/shared/orgRbac/permissions.ts';
import { PERMISSION_REGISTRY } from '../../../src/shared/orgRegistry/permissions.ts';
import { VERTICAL_PRESETS } from '../../../src/shared/orgRegistry/verticals.ts';
import { normalizeBusinessVerticalId } from '../../../src/shared/businessVerticals.ts';
import { loadStaffLicences } from '../../../src/shared/orgRegistry/effective.ts';
import {
  checkCandidateAssignment,
  lifecycleEventType,
  type AssignmentStatus,
  type ScopedRoleGrant,
} from '../../../src/shared/orgRegistry/multiRole.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import type { WorkerModule } from '../registry.ts';

const IDEMPOTENCY_TTL_SEC = 86_400;
const VALID_SCOPES = new Set<OrgScopeType>(['organisation', 'entity', 'business', 'branch']);
const ASSIGNMENT_STATUSES = new Set<string>(['active', 'suspended', 'revoked']);

interface LifecycleRow {
  id: string;
  active: number;
  status: string;
  starts_at: string | null;
  expires_at: string | null;
}

interface OtherGrantRow extends LifecycleRow {
  role_id: string;
  scope_type: OrgScopeType;
  scope_id: string;
}

/** Optional timestamp input. Stored as a normalised ISO string so that stored values compare correctly. */
function parseOptionalInstant(value: unknown, field: string): string | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const t = Date.parse(String(value));
  if (!Number.isFinite(t)) {
    throw new GuardError(400, 'INVALID_DATE', `${field} must be a valid date-time.`);
  }
  return new Date(t).toISOString();
}

type D1Statement = ReturnType<Env['DB']['prepare']>;

interface IdempotencyRow {
  result_json: string;
}

interface RoleRow {
  id: string;
  business_id: string | null;
  code: string;
  name: string;
  description: string | null;
  is_system: number;
}

interface RolePermissionRow {
  role_id: string;
  permission_key: string;
}

interface AssignmentDbRow {
  id: string;
  business_id: string;
  subject_uid: string;
  subject_type: 'user' | 'staff';
  staff_id: string | null;
  role_id: string;
  scope_type: OrgScopeType;
  scope_id: string;
  active: number;
  created_at: string;
  updated_at: string;
}

interface StaffDbRow {
  id: string;
  business_id: string;
  name: string;
  role: string;
  active: number;
  created: string;
}

function cleanId(val: unknown, maxLen = 48): string {
  return String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, maxLen);
}

function cleanText(val: unknown, maxLen = 120): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new GuardError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  throw new GuardError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function extractIdempotencyKey(request: Request, body: Record<string, unknown>): string | null {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey =
    typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().slice(0, 128) : '';
  return bodyKey || null;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string | null
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<IdempotencyRow>();
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function buildIdempotencyStatement(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: unknown,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  return db
    .prepare(
      `INSERT INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(
      businessId,
      idempotencyKey,
      tableName,
      rowKey,
      'applied',
      JSON.stringify(result),
      nowIso,
      expiresAt
    );
}

async function runBatch(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(statements);
    return;
  }
  for (const s of statements) await s.run();
}

// Vertical roles form one global catalogue. A business may assign only the vertical roles of its own business type.
// Core roles are not vertical roles and are not affected.
async function assertRoleFitsBusinessType(env: Env, businessId: string, roleId: string): Promise<void> {
  const verticalRoleIds = new Set(VERTICAL_PRESETS.flatMap((p) => p.extraRoles.map((r) => r.id.toLowerCase())));
  if (!verticalRoleIds.has(roleId)) return;
  const row = await env.DB.prepare('SELECT business_type FROM businesses WHERE id = ? LIMIT 1')
    .bind(businessId)
    .first<{ business_type: string | null }>();
  const businessType = row?.business_type ? normalizeBusinessVerticalId(row.business_type) : '';
  const preset = VERTICAL_PRESETS.find((p) => p.id === businessType);
  if (!preset || !preset.extraRoles.some((r) => r.id.toLowerCase() === roleId)) {
    throw new GuardError(
      409,
      'ROLE_NOT_FOR_BUSINESS_TYPE',
      'This role belongs to a different business type and cannot be assigned in this business.'
    );
  }
}

// Group consolidation is the account owner's decision only. Staff (including anyone holding the owner role
// through an assignment) are refused, and so is any caller whose uid is not the business owner.
async function requireAccountOwner(ctx: BusinessContext, env: Env, businessId: string): Promise<void> {
  if (ctx.staff_id) {
    throw new GuardError(403, 'OWNER_ONLY', 'Only the business owner can change group consolidation');
  }
  const row = await env.DB.prepare('SELECT owner_uid FROM businesses WHERE id = ? LIMIT 1')
    .bind(businessId)
    .first<{ owner_uid: string }>();
  if (!row || row.owner_uid !== ctx.uid) {
    throw new GuardError(403, 'OWNER_ONLY', 'Only the business owner can change group consolidation');
  }
}

export const orgRbacModule: WorkerModule = {
  name: 'org_rbac',
  register(router) {
    // What the signed-in member may do here. The UI uses this to hide controls; the server still enforces every action.
    router.get('/api/v2/business/me/permissions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const rawBranch = url.searchParams.get('branch_id');
      const branchId = rawBranch ? resolveTenantBranchId(ctx, rawBranch) : undefined;
      const keys = new Set<string>([...CANONICAL_PERMISSION_KEYS, ...PERMISSION_REGISTRY.map((p) => p.key)]);
      // A branchless UI lookup is a navigation hint: include permissions granted on any active
      // branch the member can access. Every data/action route still checks its concrete branch.
      const targetBranches: Array<string | undefined> = branchId
        ? [branchId]
        : [undefined, ...ctx.branch_ids];
      const allowed = [...keys]
        .filter((key) => targetBranches.some((target) => evaluatePermission(ctx, key, target).allowed))
        .sort();
      return jsonResponse({
        business_id: ctx.business_id,
        branch_id: branchId ?? null,
        role: ctx.role,
        permissions: allowed,
      });
    });

    router.get('/api/v2/business/group/consolidation', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'group.consolidation_manage');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      await requireAccountOwner(ctx, env, businessId);
      const row = await env.DB.prepare(
        'SELECT consolidation_enabled, updated_by, updated_at FROM business_group_settings WHERE business_id = ? LIMIT 1'
      )
        .bind(businessId)
        .first<{ consolidation_enabled: number; updated_by: string | null; updated_at: string }>();
      return jsonResponse({
        business_id: businessId,
        consolidation_enabled: Boolean(row?.consolidation_enabled),
        updated_by: row?.updated_by ?? null,
        updated_at: row?.updated_at ?? null,
      });
    });

    router.post('/api/v2/business/group/consolidation', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      requirePermission(ctx, 'group.consolidation_manage');
      const businessId = resolveBusinessId(ctx, body.business_id);
      await requireAccountOwner(ctx, env, businessId);
      if (typeof body.enabled !== 'boolean') {
        return jsonResponse({ error: 'enabled must be true or false' }, 400);
      }
      const stamp = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO business_group_settings (business_id, consolidation_enabled, updated_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(business_id) DO UPDATE SET
           consolidation_enabled = excluded.consolidation_enabled,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
        .bind(businessId, body.enabled ? 1 : 0, ctx.uid, stamp)
        .run();
      await appendAuditEventD1(env.DB, {
        businessId,
        eventType: 'GROUP_CONSOLIDATION_CHANGED',
        entityType: 'business',
        entityId: businessId,
        actorUid: ctx.uid,
        actorRole: ctx.role,
        payload: { consolidation_enabled: body.enabled },
        createdAt: stamp,
      });
      return jsonResponse({ business_id: businessId, consolidation_enabled: body.enabled, updated_at: stamp });
    });

    router.get('/api/v2/business/org/structure', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const [orgRow, entitiesRes, bizRow, branchesRes, warehousesRes, departmentsRes, terminalsRes] =
        await Promise.all([
          env.DB.prepare(
            `SELECT o.id, o.owner_uid, o.name, o.status, o.created_at, o.updated_at
             FROM organisations o
             JOIN businesses b ON b.organisation_id = o.id
             WHERE b.id = ?
             LIMIT 1`
          )
            .bind(businessId)
            .first<OrganisationRecord>(),
          env.DB.prepare(
            `SELECT id, organisation_id, business_id, legal_name, kra_pin, registration_no,
                    tax_regime, verification_status, is_default, created_at, updated_at
             FROM legal_entities
             WHERE business_id = ?
             ORDER BY is_default DESC, legal_name ASC
             LIMIT 25`
          )
            .bind(businessId)
            .all<LegalEntityRecord>(),
          env.DB.prepare(
            `SELECT id, owner_uid, organisation_id, legal_entity_id, business_type,
                    display_name, default_branch_id, status, created_at, updated_at
             FROM businesses
             WHERE id = ?
             LIMIT 1`
          )
            .bind(businessId)
            .first<BusinessRecord>(),
          env.DB.prepare(
            `SELECT business_id, id, legal_entity_id, code, name, county, town, address, phone,
                    is_default, active, created_at, updated_at
             FROM branches
             WHERE business_id = ?
             ORDER BY is_default DESC, name ASC
             LIMIT 50`
          )
            .bind(businessId)
            .all<BranchRecord>(),
          env.DB.prepare(
            `SELECT business_id, id, branch_id, code, name, is_default, active, created_at, updated_at
             FROM warehouses
             WHERE business_id = ?
             ORDER BY is_default DESC, name ASC
             LIMIT 50`
          )
            .bind(businessId)
            .all<WarehouseRecord>(),
          env.DB.prepare(
            `SELECT business_id, id, branch_id, code, name, active, created_at, updated_at
             FROM departments
             WHERE business_id = ?
             ORDER BY name ASC
             LIMIT 50`
          )
            .bind(businessId)
            .all<DepartmentRecord>(),
          env.DB.prepare(
            `SELECT business_id, id, branch_id, department_id, code, name, device_id,
                    etims_scu_id, verification_status, active, created_at, updated_at
             FROM terminals
             WHERE business_id = ?
             ORDER BY name ASC
             LIMIT 50`
          )
            .bind(businessId)
            .all<TerminalRecord>(),
        ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        organisation: orgRow || null,
        legal_entities: entitiesRes.results || [],
        business: bizRow || null,
        branches: branchesRes.results || [],
        warehouses: warehousesRes.results || [],
        departments: departmentsRes.results || [],
        terminals: terminalsRes.results || [],
      });
    });

    router.post('/api/v2/business/org/branches', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawId = cleanId(body.id || body.code || body.name || '', 48).toLowerCase();
      const branchId = rawId || `br_${Date.now().toString(36)}`;
      if (!canManageRole(ctx.role, 'cashier')) {
        throw new GuardError(403, 'ROLE_ABOVE_CLEARANCE', 'Only the owner or authorised HR may create or administer branches.');
      }
      requirePermission(ctx, 'staff.manage');

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const name = cleanText(body.name, 120);
      if (!name) {
        throw new GuardError(400, 'MISSING_BRANCH_NAME', 'Branch name is required.');
      }

      const code =
        (cleanText(body.code, 24) || branchId).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const requestedEntityId = cleanText(body.legal_entity_id, 96) || ctx.legal_entity_id;

      const entityCheck = await env.DB.prepare(
        'SELECT id FROM legal_entities WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, requestedEntityId)
        .first<{ id: string }>();
      if (!entityCheck) {
        throw new GuardError(
          400,
          'INVALID_LEGAL_ENTITY',
          'legal_entity_id does not belong to this business.'
        );
      }

      const nowIso = new Date().toISOString();
      const county = cleanText(body.county, 64);
      const town = cleanText(body.town, 64);
      const address = cleanText(body.address, 160);
      const phone = cleanText(body.phone, 40);
      const isDefault = body.is_default === true || branchId === 'main' ? 1 : 0;
      const active = body.active === false || body.active === 0 ? 0 : 1;

      const branchRow: BranchRecord = {
        business_id: businessId,
        id: branchId,
        legal_entity_id: entityCheck.id,
        code: code || branchId.toUpperCase(),
        name,
        county,
        town,
        address,
        phone,
        is_default: isDefault,
        active,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO branches (
            business_id, id, legal_entity_id, code, name, county, town, address, phone,
            is_default, active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            legal_entity_id = excluded.legal_entity_id,
            code = excluded.code,
            name = excluded.name,
            county = excluded.county,
            town = excluded.town,
            address = excluded.address,
            phone = excluded.phone,
            is_default = excluded.is_default,
            active = excluded.active,
            updated_at = excluded.updated_at`
        ).bind(
          branchRow.business_id,
          branchRow.id,
          branchRow.legal_entity_id,
          branchRow.code,
          branchRow.name,
          branchRow.county,
          branchRow.town,
          branchRow.address,
          branchRow.phone,
          branchRow.is_default,
          branchRow.active,
          branchRow.created_at,
          branchRow.updated_at
        ),
        env.DB.prepare(
          `INSERT OR IGNORE INTO warehouses (
            business_id, id, branch_id, code, name, is_default, active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          businessId,
          branchId === 'main' ? 'default' : `wh_${branchId}`,
          branchId,
          `WH-${branchRow.code}`.slice(0, 24),
          `${name} Warehouse`,
          branchId === 'main' ? 1 : 0,
          1,
          nowIso,
          nowIso
        ),
      ];

      const responsePayload = {
        ok: true,
        business_id: businessId,
        branch: branchRow,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'branches',
            branchId,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/business/org/units', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      if (!canManageRole(ctx.role, 'cashier')) {
        throw new GuardError(403, 'ROLE_ABOVE_CLEARANCE', 'Only the owner or authorised HR may create or administer branch units.');
      }
      requirePermission(ctx, 'staff.manage');

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const unitType = String(body.unit_type || '').trim().toLowerCase();
      if (unitType !== 'warehouse' && unitType !== 'department' && unitType !== 'terminal') {
        throw new GuardError(
          400,
          'INVALID_UNIT_TYPE',
          "unit_type must be 'warehouse', 'department', or 'terminal'."
        );
      }
      const name = cleanText(body.name, 120);
      if (!name) {
        throw new GuardError(400, 'MISSING_UNIT_NAME', 'Unit name is required.');
      }

      const branchExists = await env.DB.prepare(
        'SELECT id FROM branches WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId)
        .first<{ id: string }>();
      if (!branchExists) {
        throw new GuardError(404, 'BRANCH_NOT_FOUND', `Branch '${branchId}' not found.`);
      }

      const unitId =
        cleanId(body.id || body.code || name, 48).toLowerCase() ||
        `${unitType.slice(0, 3)}_${Date.now().toString(36)}`;
      const code =
        (cleanText(body.code, 24) || unitId).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const nowIso = new Date().toISOString();

      const unitTable =
        unitType === 'warehouse'
          ? 'warehouses'
          : unitType === 'department'
            ? 'departments'
            : 'terminals';
      const existingUnit = await env.DB.prepare(
        `SELECT branch_id FROM ${unitTable} WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, unitId)
        .first<{ branch_id: string }>();
      if (existingUnit && existingUnit.branch_id !== branchId) {
        const existingBranch = resolveTenantBranchId(ctx, existingUnit.branch_id);
        requirePermission(ctx, 'branches.manage', existingBranch);
        throw new GuardError(
          403,
          'FORBIDDEN',
          `Cannot move existing ${unitType} '${unitId}' from branch '${existingBranch}' to '${branchId}'.`
        );
      }

      let unitRow: Record<string, unknown>;
      const stmts: D1Statement[] = [];

      if (unitType === 'warehouse') {
        const isDefault = body.is_default === true || unitId === 'default' ? 1 : 0;
        unitRow = {
          business_id: businessId,
          id: unitId,
          branch_id: branchId,
          code,
          name,
          is_default: isDefault,
          active,
          created_at: nowIso,
          updated_at: nowIso,
        };
        stmts.push(
          env.DB.prepare(
            `INSERT INTO warehouses (
              business_id, id, branch_id, code, name, is_default, active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              branch_id = excluded.branch_id,
              code = excluded.code,
              name = excluded.name,
              is_default = excluded.is_default,
              active = excluded.active,
              updated_at = excluded.updated_at`
          ).bind(businessId, unitId, branchId, code, name, isDefault, active, nowIso, nowIso)
        );
      } else if (unitType === 'department') {
        unitRow = {
          business_id: businessId,
          id: unitId,
          branch_id: branchId,
          code,
          name,
          active,
          created_at: nowIso,
          updated_at: nowIso,
        };
        stmts.push(
          env.DB.prepare(
            `INSERT INTO departments (
              business_id, id, branch_id, code, name, active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              branch_id = excluded.branch_id,
              code = excluded.code,
              name = excluded.name,
              active = excluded.active,
              updated_at = excluded.updated_at`
          ).bind(businessId, unitId, branchId, code, name, active, nowIso, nowIso)
        );
      } else {
        const departmentId = cleanText(body.department_id, 48);
        if (departmentId) {
          const deptRow = await env.DB.prepare(
            'SELECT id, branch_id FROM departments WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, departmentId)
            .first<{ id: string; branch_id: string }>();
          if (!deptRow) {
            throw new GuardError(
              404,
              'DEPARTMENT_NOT_FOUND',
              `Department '${departmentId}' not found for this business.`
            );
          }
          if (deptRow.branch_id !== branchId) {
            throw new GuardError(
              403,
              'FORBIDDEN',
              `Department '${departmentId}' belongs to branch '${deptRow.branch_id}'.`
            );
          }
        }
        const deviceId = cleanText(body.device_id, 96);
        if (deviceId) {
          const devRow = await env.DB.prepare(
            'SELECT branch_id FROM devices WHERE business_id = ? AND device_id = ? LIMIT 1'
          )
            .bind(businessId, deviceId)
            .first<{ branch_id: string }>();
          if (devRow && devRow.branch_id && devRow.branch_id !== branchId) {
            throw new GuardError(
              403,
              'FORBIDDEN',
              `Device '${deviceId}' belongs to branch '${devRow.branch_id}'.`
            );
          }
        }
        unitRow = {
          business_id: businessId,
          id: unitId,
          branch_id: branchId,
          department_id: departmentId,
          code,
          name,
          device_id: deviceId,
          etims_scu_id: null,
          verification_status: 'NEEDS_VERIFICATION',
          active,
          created_at: nowIso,
          updated_at: nowIso,
        };
        stmts.push(
          env.DB.prepare(
            `INSERT INTO terminals (
              business_id, id, branch_id, department_id, code, name, device_id,
              etims_scu_id, verification_status, active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'NEEDS_VERIFICATION', ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              branch_id = excluded.branch_id,
              department_id = excluded.department_id,
              code = excluded.code,
              name = excluded.name,
              device_id = excluded.device_id,
              active = excluded.active,
              updated_at = excluded.updated_at`
          ).bind(
            businessId,
            unitId,
            branchId,
            departmentId,
            code,
            name,
            deviceId,
            active,
            nowIso,
            nowIso
          )
        );
      }

      const responsePayload = {
        ok: true,
        business_id: businessId,
        unit_type: unitType,
        unit: unitRow,
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            `${unitType}s`,
            unitId,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      return jsonResponse(responsePayload);
    });

    router.get('/api/v2/business/rbac/roles', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'staff.manage');
      if (!canManageRole(ctx.role, 'cashier')) {
        throw new GuardError(403, 'ROLE_ABOVE_CLEARANCE', 'Only the owner or authorised HR may view staff role assignments.');
      }
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const [rolesRes, permsRes, assignRes, staffRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, business_id, code, name, description, is_system
           FROM roles
           WHERE business_id IS NULL OR business_id = ?
           ORDER BY is_system DESC, code ASC
           LIMIT 50`
        )
          .bind(businessId)
          .all<RoleRow>(),
        env.DB.prepare(
          `SELECT rp.role_id, rp.permission_key
           FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id
           WHERE r.business_id IS NULL OR r.business_id = ?
           LIMIT 300`
        )
          .bind(businessId)
          .all<RolePermissionRow>(),
        env.DB.prepare(
          `SELECT id, business_id, subject_uid, subject_type, staff_id, role_id,
                  scope_type, scope_id, active, created_at, updated_at
           FROM role_assignments
           WHERE business_id = ?
           ORDER BY updated_at DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<AssignmentDbRow>(),
        env.DB.prepare(
          `SELECT id, shop_uid AS business_id, name, role, active, created
           FROM shop_staff
           WHERE shop_uid = ?
           ORDER BY created DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<StaffDbRow>(),
      ]);

      const permsByRole = new Map<string, string[]>();
      for (const p of permsRes.results || []) {
        const list = permsByRole.get(p.role_id) || [];
        list.push(p.permission_key);
        permsByRole.set(p.role_id, list);
      }

      const roles = (rolesRes.results || []).map((r) => ({
        ...r,
        permissions: permsByRole.get(r.id) || [],
      }));

      const assignments: ScopedRoleAssignment[] = (assignRes.results || []).map((a) => ({
        id: a.id,
        business_id: a.business_id,
        subject_uid: a.subject_uid,
        subject_type: a.subject_type,
        staff_id: a.staff_id,
        role_id: a.role_id,
        scope_type: a.scope_type,
        scope_id: a.scope_id,
        active: Boolean(a.active),
        permissions: permsByRole.get(a.role_id) || [],
      }));

      return jsonResponse({
        ok: true,
        business_id: businessId,
        roles,
        assignments,
        staff: staffRes.results || [],
      });
    });

    router.post('/api/v2/business/rbac/assignments', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const scopeType = String(body.scope_type || 'business').trim().toLowerCase() as OrgScopeType;
      if (!VALID_SCOPES.has(scopeType)) {
        throw new GuardError(
          400,
          'INVALID_SCOPE_TYPE',
          "scope_type must be 'organisation', 'entity', 'business', or 'branch'."
        );
      }
      const scopeId = cleanText(body.scope_id, 96) || businessId;
      const verifiedBranchScopeId =
        scopeType === 'branch' ? resolveTenantBranchId(ctx, scopeId) : undefined;
      requirePermission(ctx, 'staff.manage', verifiedBranchScopeId);

      const idempotencyKey = extractIdempotencyKey(request, body);

      const subjectUid = cleanText(body.subject_uid, 96);
      const roleId = cleanText(body.role_id, 48)?.toLowerCase() || '';
      if (!subjectUid || !roleId) {
        throw new GuardError(400, 'MISSING_FIELDS', 'subject_uid and role_id are required.');
      }
      if (roleId === 'admin' && ctx.role !== 'admin') {
        throw new GuardError(403, 'FORBIDDEN', 'Only platform admins may assign admin role.');
      }
      if (!canManageRole(ctx.role, roleId)) {
        throw new GuardError(403, 'ROLE_ABOVE_CLEARANCE', 'You cannot assign a role at or above your own.');
      }
      if (ctx.staff_id && subjectUid === ctx.staff_id && ctx.role !== 'owner') {
        throw new GuardError(403, 'OWN_ROLE', 'You cannot change your own role.');
      }
      await assertRoleFitsBusinessType(env, businessId, roleId);

      const subjectType =
        String(body.subject_type || 'staff').trim().toLowerCase() === 'user' ? 'user' : 'staff';
      const staffId =
        typeof body.staff_id === 'string' && body.staff_id.trim()
          ? body.staff_id.trim().slice(0, 96)
          : subjectType === 'staff'
            ? subjectUid
            : null;
      const statusInput =
        body.status === undefined || body.status === null || String(body.status).trim() === ''
          ? null
          : String(body.status).trim().toLowerCase();
      if (statusInput !== null && !ASSIGNMENT_STATUSES.has(statusInput)) {
        throw new GuardError(400, 'INVALID_STATUS', 'Status must be active, suspended or revoked.');
      }
      const legacyActive = body.active === false || body.active === 0 ? 0 : 1;
      const status: AssignmentStatus =
        (statusInput as AssignmentStatus | null) ?? (legacyActive === 1 ? 'active' : 'revoked');
      if (body.active !== undefined && legacyActive !== (status === 'active' ? 1 : 0)) {
        throw new GuardError(400, 'CONFLICTING_STATUS', 'active and status disagree. Send status only.');
      }
      const active = status === 'active' ? 1 : 0;
      const startsAt = parseOptionalInstant(body.starts_at, 'starts_at');
      const expiresAt = parseOptionalInstant(body.expires_at, 'expires_at');
      if (startsAt && expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) {
        throw new GuardError(400, 'INVALID_WINDOW', 'expires_at must be after starts_at.');
      }

      const roleCheck = await env.DB.prepare(
        'SELECT id FROM roles WHERE id = ? AND (business_id IS NULL OR business_id = ?) LIMIT 1'
      )
        .bind(roleId, businessId)
        .first<{ id: string }>();
      if (!roleCheck) {
        throw new GuardError(400, 'INVALID_ROLE', `Role '${roleId}' not found.`);
      }

      // Enforce tenant scope ownership for scope_type + scope_id
      if (scopeType === 'business') {
        if (scopeId !== businessId) {
          throw new GuardError(403, 'FORBIDDEN', 'Tenancy violation on business scope.');
        }
      } else if (scopeType === 'branch') {
        const br = await env.DB.prepare(
          'SELECT id FROM branches WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, scopeId)
          .first<{ id: string }>();
        if (!br) {
          throw new GuardError(404, 'BRANCH_NOT_FOUND', `Branch '${scopeId}' not found.`);
        }
      } else if (scopeType === 'entity') {
        const ent = await env.DB.prepare(
          'SELECT id FROM legal_entities WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, scopeId)
          .first<{ id: string }>();
        if (!ent) {
          throw new GuardError(404, 'ENTITY_NOT_FOUND', `Legal entity '${scopeId}' not found.`);
        }
      } else if (scopeType === 'organisation') {
        const org = await env.DB.prepare(
          `SELECT b.organisation_id
           FROM businesses b
           WHERE b.id = ? AND b.organisation_id = ?
           LIMIT 1`
        )
          .bind(businessId, scopeId)
          .first<{ organisation_id: string }>();
        if (!org) {
          throw new GuardError(403, 'FORBIDDEN', 'Tenancy violation on organisation scope.');
        }
      }

      if (subjectType === 'staff') {
        const staffRow = await env.DB.prepare(
          'SELECT id FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, staffId || subjectUid)
          .first<{ id: string }>();
        if (!staffRow) {
          throw new GuardError(404, 'STAFF_NOT_FOUND', 'Staff member not found for this business.');
        }
      }

      const nowIso = new Date().toISOString();
      const assignmentId =
        cleanId(body.id, 64) ||
        `ra_${cleanId(subjectUid, 24)}_${cleanId(roleId, 16)}_${cleanId(scopeType, 10)}_${cleanId(scopeId, 16)}`;

      const existingAssignment = await env.DB.prepare(
        'SELECT business_id, subject_uid, role_id, scope_type, scope_id FROM role_assignments WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, assignmentId)
        .first<{
          business_id: string;
          subject_uid: string;
          role_id: string;
          scope_type: OrgScopeType;
          scope_id: string;
        }>();

      // Detect a primary-key collision owned by another tenant without reading its data.
      // The business_id predicate keeps this lookup visible to the tenant-scope SQL audit.
      if (!existingAssignment) {
        const foreignIdCollision = await env.DB.prepare(
          'SELECT 1 AS found FROM role_assignments WHERE id = ? AND business_id <> ? LIMIT 1'
        )
          .bind(assignmentId, businessId)
          .first<{ found: number }>();
        if (foreignIdCollision) {
          throw new GuardError(404, 'ASSIGNMENT_NOT_FOUND', 'Role assignment not found for this business.');
        }
      }

      if (existingAssignment && (
        existingAssignment.business_id !== businessId ||
        existingAssignment.subject_uid !== subjectUid ||
        existingAssignment.role_id !== roleId ||
        existingAssignment.scope_type !== scopeType ||
        existingAssignment.scope_id !== scopeId
      )) {
        throw new GuardError(
          404,
          'ASSIGNMENT_NOT_FOUND',
          'Role assignment ID does not match this business, subject, role and scope.'
        );
      }
      if (existingAssignment && existingAssignment.scope_type === 'branch') {
        const existingBr = resolveTenantBranchId(ctx, existingAssignment.scope_id);
        requirePermission(ctx, 'staff.manage', existingBr);
      }

      // Authorize before replay: cached responses must not disclose assignments the actor cannot manage.
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const permsRes = await env.DB.prepare(
        'SELECT permission_key FROM role_permissions WHERE role_id = ? LIMIT 100'
      )
        .bind(roleId)
        .all<{ permission_key: string }>();

      const assignment: ScopedRoleAssignment = {
        id: assignmentId,
        business_id: businessId,
        subject_uid: subjectUid,
        subject_type: subjectType,
        staff_id: staffId,
        role_id: roleId,
        scope_type: scopeType,
        scope_id: scopeId,
        active: Boolean(active),
        permissions: (permsRes.results || []).map((p) => p.permission_key),
      };

      const beforeRow = await env.DB.prepare(
        `SELECT id, active, status, starts_at, expires_at
         FROM role_assignments
         WHERE business_id = ? AND subject_uid = ? AND role_id = ? AND scope_type = ? AND scope_id = ?
         LIMIT 1`
      )
        .bind(businessId, subjectUid, roleId, scopeType, scopeId)
        .first<LifecycleRow>();
      const candidateId = beforeRow?.id ?? assignmentId;

      // Duty-conflict refusal, applied to every write: the result may not hold a duty conflict among this
      // subject's grants that overlap the scope. The owner is not exempt and business size does not matter.
      // Withdrawn, expired and other-business grants are not counted.
      const others =
        (
          await env.DB.prepare(
            `SELECT id, role_id, scope_type, scope_id, active, status, starts_at, expires_at
             FROM role_assignments
             WHERE business_id = ? AND subject_uid = ? AND NOT (role_id = ? AND scope_type = ? AND scope_id = ?)
             LIMIT 200`
          )
            .bind(businessId, subjectUid, roleId, scopeType, scopeId)
            .all<OtherGrantRow>()
        ).results || [];
      const otherRoleIds = Array.from(new Set(others.map((r) => r.role_id)));
      const otherPerms = new Map<string, string[]>();
      if (otherRoleIds.length > 0) {
        const marks = otherRoleIds.map(() => '?').join(',');
        const rp = await env.DB.prepare(
          `SELECT role_id, permission_key FROM role_permissions WHERE role_id IN (${marks}) LIMIT 5000`
        )
          .bind(...otherRoleIds)
          .all<RolePermissionRow>();
        for (const p of rp.results || []) {
          const list = otherPerms.get(p.role_id) ?? [];
          list.push(p.permission_key);
          otherPerms.set(p.role_id, list);
        }
      }
      const licences = staffId
        ? (await loadStaffLicences(env.DB, businessId, [staffId])).get(staffId) ?? []
        : [];
      const check = checkCandidateAssignment({
        existing: others.map(
          (r): ScopedRoleGrant => ({
            assignmentId: r.id,
            businessId,
            roleId: r.role_id,
            active: Number(r.active) === 1,
            status: r.status,
            startsAt: r.starts_at,
            expiresAt: r.expires_at,
            permissions: otherPerms.get(r.role_id) ?? [],
            qualification: qualificationForRole(r.role_id),
            scope: { scopeType: r.scope_type, scopeId: r.scope_id },
          })
        ),
        candidate: {
          assignmentId: candidateId,
          businessId,
          roleId,
          active: active === 1,
          status,
          startsAt,
          expiresAt,
          permissions: assignment.permissions,
          qualification: qualificationForRole(roleId),
          scope: { scopeType, scopeId },
        },
        licences,
        branchLegalEntityMap: ctx.branch_legal_entity_map,
        now: new Date(),
      });
      if (!check.ok) {
        const reasons = check.conflicts.map((c) => `${c.a} with ${c.b}`).join('; ');
        throw new GuardError(
          409,
          'DUTY_CONFLICT',
          `This role would combine conflicting duties for this person (${reasons}). Remove one of the conflicting roles first.`
        );
      }

      const eventType = lifecycleEventType(beforeRow ? { status: beforeRow.status } : null, { status });
      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO role_assignments (
            id, business_id, subject_uid, subject_type, staff_id, role_id,
            scope_type, scope_id, active, created_by, created_at, updated_at,
            status, starts_at, expires_at, status_changed_at, status_changed_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, subject_uid, role_id, scope_type, scope_id) DO UPDATE SET
            staff_id = excluded.staff_id,
            active = excluded.active,
            status = excluded.status,
            starts_at = excluded.starts_at,
            expires_at = excluded.expires_at,
            status_changed_at = CASE WHEN role_assignments.status <> excluded.status
              THEN excluded.status_changed_at ELSE role_assignments.status_changed_at END,
            status_changed_by = CASE WHEN role_assignments.status <> excluded.status
              THEN excluded.status_changed_by ELSE role_assignments.status_changed_by END,
            updated_at = excluded.updated_at`
        ).bind(
          candidateId,
          businessId,
          subjectUid,
          subjectType,
          staffId,
          roleId,
          scopeType,
          scopeId,
          active,
          ctx.uid,
          nowIso,
          nowIso,
          status,
          startsAt,
          expiresAt,
          nowIso,
          ctx.uid
        ),
        env.DB.prepare(
          `INSERT INTO role_assignment_events (
            id, business_id, assignment_id, subject_uid, role_id, event_type,
            from_status, to_status, starts_at, expires_at, actor_uid, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          `rae_${crypto.randomUUID()}`,
          businessId,
          candidateId,
          subjectUid,
          roleId,
          eventType,
          beforeRow?.status ?? null,
          status,
          startsAt,
          expiresAt,
          ctx.uid,
          nowIso
        ),
      ];

      const responsePayload = {
        ok: true,
        business_id: businessId,
        assignment,
        lifecycle: { status, starts_at: startsAt, expires_at: expiresAt },
      };
      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'role_assignments',
            assignment.id,
            responsePayload,
            nowIso
          )
        );
      }

      await runBatch(env.DB, stmts);
      return jsonResponse(responsePayload);
    });
  },
};
