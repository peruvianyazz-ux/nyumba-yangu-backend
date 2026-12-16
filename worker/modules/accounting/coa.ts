import {
  assertAccountCanBeDeleted,
  buildCoaFromTemplate,
  CoaValidationError,
  computeCoaHierarchyDepthOrder,
  exportCoaToCsv,
  isValidSystemRoleKey,
  normalizeTagsList,
  parseCoaCsv,
  resolveSystemRolesMap,
  SYSTEM_ROLE_DEFINITIONS,
  validateCoaAccountUpdate,
  validateNewCoaAccount,
  VERTICAL_COA_TEMPLATES,
  type SystemRoleKey,
} from '../../../src/shared/accounting/coaTemplates.ts';
import type { CoaAccountPostable } from '../../../src/shared/accounting/posting.ts';
import { normalizeBusinessVerticalId } from '../../../src/shared/businessVerticals.ts';
import type { CoaAccount, ErpAccountType, ErpNormalSide } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { ensureModuleSchemaReady } from '../_shared/schemaReadiness.ts';
import type { WorkerModule } from '../registry.ts';
import type { RuntimeEnvironmentInput } from '../../../src/shared/runtimeEnv.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const MAX_D1_BATCH_STATEMENTS = 100;
const IDEMPOTENCY_TTL_SEC = 86_400;

interface RawCoaRow {
  business_id: string;
  account_code: string;
  name: string;
  account_type: ErpAccountType;
  normal_side: ErpNormalSide;
  normal_balance?: ErpNormalSide | null;
  parent_code?: string | null;
  level?: number | null;
  subtype?: string | null;
  vertical_tag?: string | null;
  tags?: string | null;
  system_role?: string | null;
  is_system: number | boolean;
  active: number | boolean;
  is_postable?: number | boolean | null;
  updated_at?: string | null;
}

interface RawRoleRow {
  role_key: string;
  account_code: string;
}

async function executeD1Batches(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_D1_BATCH_STATEMENTS) {
    const chunk = statements.slice(i, i + MAX_D1_BATCH_STATEMENTS);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const stmt of chunk) {
        await stmt.run();
      }
    }
  }
}

export async function ensureCoaSchema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'accounting_coa',
    requiredTables: ['coa_accounts', 'coa_system_roles', 'sync_idempotency'],
    requiredColumns: [
      {
        table: 'coa_accounts',
        columns: ['normal_balance', 'parent_code', 'level', 'system_role', 'is_postable', 'updated_at'],
      },
    ],
    localBootstrap: async (targetDb) => {
      const baseTableSqls = [
        `CREATE TABLE IF NOT EXISTS coa_accounts (
          business_id TEXT NOT NULL,
          account_code TEXT NOT NULL,
          name TEXT NOT NULL,
          account_type TEXT NOT NULL,
          normal_side TEXT NOT NULL,
          subtype TEXT,
          vertical_tag TEXT,
          is_system INTEGER NOT NULL DEFAULT 1,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          PRIMARY KEY (business_id, account_code)
        )`,
        `CREATE TABLE IF NOT EXISTS sync_idempotency (
          business_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          table_name TEXT NOT NULL,
          row_key TEXT NOT NULL,
          status TEXT NOT NULL,
          result_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          PRIMARY KEY (business_id, idempotency_key)
        )`,
      ];
      for (const sql of baseTableSqls) {
        try {
          await targetDb.prepare(sql).run();
        } catch {
          // table already exists
        }
      }

      const alterSqls = [
        'ALTER TABLE coa_accounts ADD COLUMN normal_balance TEXT',
        'ALTER TABLE coa_accounts ADD COLUMN parent_code TEXT',
        'ALTER TABLE coa_accounts ADD COLUMN level INTEGER NOT NULL DEFAULT 3',
        "ALTER TABLE coa_accounts ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'",
        'ALTER TABLE coa_accounts ADD COLUMN system_role TEXT',
        'ALTER TABLE coa_accounts ADD COLUMN is_postable INTEGER NOT NULL DEFAULT 1',
        'ALTER TABLE coa_accounts ADD COLUMN updated_at TEXT',
      ];
      for (const sql of alterSqls) {
        try {
          await targetDb.prepare(sql).run();
        } catch {
          // column already exists
        }
      }

      const ddlSqls = [
        `CREATE TABLE IF NOT EXISTS coa_system_roles (
          business_id TEXT NOT NULL,
          role_key TEXT NOT NULL,
          account_code TEXT NOT NULL,
          verification_status TEXT NOT NULL DEFAULT 'VERIFIED',
          updated_at TEXT NOT NULL,
          PRIMARY KEY (business_id, role_key)
        )`,
        'CREATE INDEX IF NOT EXISTS idx_coa_accounts_biz_parent ON coa_accounts (business_id, parent_code, account_code)',
        'CREATE INDEX IF NOT EXISTS idx_coa_system_roles_biz_acct ON coa_system_roles (business_id, account_code)',
      ];
      for (const sql of ddlSqls) {
        try {
          await targetDb.prepare(sql).run();
        } catch {
          // table or index already exists
        }
      }
    },
  });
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

function extractIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  return typeof body.idempotency_key === 'string'
    ? body.idempotency_key.trim().slice(0, 128)
    : '';
}

function requireIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const key = extractIdempotencyKey(request, body);
  if (!key) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return key;
}

async function checkCoaIdempotency(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare(
      `SELECT result_json FROM sync_idempotency
       WHERE business_id = ? AND idempotency_key = ? AND table_name = 'coa_accounts'
       LIMIT 1`
    )
    .bind(businessId, idempotencyKey)
    .first<{ result_json: string | null }>()
    .catch(() => null);
  if (!row?.result_json) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return { ok: true, deduplicated: true };
  }
}

function makeIdempotencyInsert(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  rowKey: string,
  result: unknown,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  return db
    .prepare(
      `INSERT OR IGNORE INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, 'coa_accounts', ?, 'applied', ?, ?, ?)`
    )
    .bind(
      businessId,
      idempotencyKey,
      rowKey.slice(0, 96),
      JSON.stringify(result),
      nowIso,
      expiresAt
    );
}

function rethrowCoaError(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof CoaValidationError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

function normalizeCoaRow(raw: RawCoaRow): CoaAccount {
  const normalBalance =
    raw.normal_balance === 'DEBIT' || raw.normal_balance === 'CREDIT'
      ? raw.normal_balance
      : raw.normal_side;
  return {
    business_id: raw.business_id,
    account_code: raw.account_code,
    name: raw.name,
    account_type: raw.account_type,
    normal_side: raw.normal_side,
    normal_balance: normalBalance,
    parent_code: raw.parent_code ?? null,
    level:
      typeof raw.level === 'number' && Number.isFinite(raw.level)
        ? raw.level
        : raw.is_postable === 0
          ? 2
          : 3,
    subtype: raw.subtype || undefined,
    vertical_tag: raw.vertical_tag || undefined,
    tags: normalizeTagsList(raw.tags),
    system_role: raw.system_role || null,
    is_system: Boolean(raw.is_system),
    active: Boolean(raw.active),
    is_postable: raw.is_postable === undefined || raw.is_postable === null ? true : Boolean(raw.is_postable),
    updated_at: raw.updated_at || null,
  };
}

async function resolveBusinessTypeFromUsers(
  db: Env['DB'],
  businessId: string,
  hint?: string | null
): Promise<string | null> {
  if (hint && hint.trim()) return hint.trim();
  const userRow = await db
    .prepare('SELECT vendor_profile FROM users WHERE uid = ? LIMIT 1')
    .bind(businessId)
    .first<{ vendor_profile: string | null }>()
    .catch(() => null);
  if (!userRow?.vendor_profile) return null;
  try {
    const parsed = JSON.parse(userRow.vendor_profile) as { business_type?: unknown };
    return typeof parsed?.business_type === 'string' && parsed.business_type.trim()
      ? parsed.business_type.trim()
      : null;
  } catch {
    return null;
  }
}

export async function applyOnboardingCoaTemplate(
  db: Env['DB'],
  businessId: string,
  businessType?: string | null,
  opts?: {
    overwriteExistingNames?: boolean;
    overwriteRoles?: boolean;
  }
): Promise<{
  vertical: string;
  coa: CoaAccount[];
  system_roles: Record<SystemRoleKey, string>;
}> {
  await ensureCoaSchema(db);
  const { vertical, coa: tplAccounts, system_roles: tplRoles } = buildCoaFromTemplate(
    businessId,
    businessType
  );
  const nowIso = new Date().toISOString();

  const [existingRes, roleRes] = await Promise.all([
    db
      .prepare(
        `SELECT business_id, account_code, name, account_type, normal_side, normal_balance,
                parent_code, level, subtype, vertical_tag, tags, system_role,
                is_system, active, COALESCE(is_postable, 1) AS is_postable, updated_at
         FROM coa_accounts
         WHERE business_id = ?
         LIMIT 250`
      )
      .bind(businessId)
      .all<RawCoaRow>()
      .catch(() => ({ results: [] as RawCoaRow[] })),
    db
      .prepare(
        `SELECT role_key, account_code
         FROM coa_system_roles
         WHERE business_id = ?
         LIMIT 100`
      )
      .bind(businessId)
      .all<RawRoleRow>()
      .catch(() => ({ results: [] as RawRoleRow[] })),
  ]);

  const existingByCode = new Map((existingRes.results || []).map((r) => [r.account_code, r]));
  const stmts: D1Statement[] = [];

  for (const acct of tplAccounts) {
    const cur = existingByCode.get(acct.account_code);
    const tagsJson = JSON.stringify(acct.tags || []);
    if (!cur) {
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO coa_accounts (
              business_id, account_code, name, account_type, normal_side, normal_balance,
              parent_code, level, subtype, vertical_tag, tags, system_role,
              is_system, active, is_postable, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`
          )
          .bind(
            businessId,
            acct.account_code,
            acct.name,
            acct.account_type,
            acct.normal_side,
            acct.normal_balance || acct.normal_side,
            acct.parent_code ?? null,
            acct.level ?? 3,
            acct.subtype || null,
            acct.vertical_tag || vertical,
            tagsJson,
            acct.system_role || null,
            acct.is_postable === false ? 0 : 1,
            nowIso,
            nowIso
          )
      );
    } else if (opts?.overwriteExistingNames) {
      stmts.push(
        db
          .prepare(
            `UPDATE coa_accounts
             SET name = ?, normal_balance = ?, parent_code = ?, level = ?, subtype = ?,
                 vertical_tag = ?, tags = ?, system_role = ?, is_postable = ?, updated_at = ?
             WHERE business_id = ? AND account_code = ?`
          )
          .bind(
            acct.name,
            acct.normal_balance || acct.normal_side,
            acct.parent_code ?? null,
            acct.level ?? 3,
            acct.subtype || null,
            acct.vertical_tag || vertical,
            tagsJson,
            acct.system_role || null,
            acct.is_postable === false ? 0 : 1,
            nowIso,
            businessId,
            acct.account_code
          )
      );
    } else if (!cur.parent_code || !cur.normal_balance || cur.level == null) {
      stmts.push(
        db
          .prepare(
            `UPDATE coa_accounts
             SET normal_balance = COALESCE(normal_balance, ?),
                 parent_code = COALESCE(parent_code, ?),
                 level = COALESCE(level, ?),
                 tags = CASE WHEN tags IS NULL OR tags = '[]' OR tags = '' THEN ? ELSE tags END,
                 system_role = COALESCE(system_role, ?),
                 is_postable = COALESCE(is_postable, ?),
                 updated_at = ?
             WHERE business_id = ? AND account_code = ?`
          )
          .bind(
            acct.normal_balance || acct.normal_side,
            acct.parent_code ?? null,
            acct.level ?? 3,
            tagsJson,
            acct.system_role || null,
            acct.is_postable === false ? 0 : 1,
            nowIso,
            businessId,
            acct.account_code
          )
      );
    }
  }

  for (const [roleKey, accountCode] of Object.entries(tplRoles)) {
    if (opts?.overwriteRoles) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO coa_system_roles (
              business_id, role_key, account_code, verification_status, updated_at
            ) VALUES (?, ?, ?, 'VERIFIED', ?)
            ON CONFLICT(business_id, role_key) DO UPDATE SET
              account_code = excluded.account_code,
              updated_at = excluded.updated_at`
          )
          .bind(businessId, roleKey, accountCode, nowIso)
      );
    } else {
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO coa_system_roles (
              business_id, role_key, account_code, verification_status, updated_at
            ) VALUES (?, ?, ?, 'VERIFIED', ?)`
          )
          .bind(businessId, roleKey, accountCode, nowIso)
      );
    }
  }

  if (stmts.length > 0) {
    await executeD1Batches(db, stmts);
  }

  // Merge existing rows with seeded rows so owner-added custom accounts remain visible
  const merged = new Map<string, CoaAccount>();
  for (const row of existingRes.results || []) {
    merged.set(row.account_code, normalizeCoaRow(row));
  }
  for (const acct of tplAccounts) {
    const prev = merged.get(acct.account_code);
    if (!prev || opts?.overwriteExistingNames) {
      merged.set(acct.account_code, acct);
    } else {
      merged.set(acct.account_code, {
        ...prev,
        normal_balance: prev.normal_balance || acct.normal_balance || prev.normal_side,
        parent_code: prev.parent_code !== undefined && prev.parent_code !== null ? prev.parent_code : acct.parent_code,
        level: prev.level || acct.level,
        tags: prev.tags && prev.tags.length > 0 ? prev.tags : acct.tags,
        system_role: prev.system_role ?? acct.system_role ?? null,
        is_postable: prev.is_postable ?? acct.is_postable,
      });
    }
  }

  const explicitRoles: Record<string, string> = {};
  for (const r of roleRes.results || []) {
    explicitRoles[r.role_key] = r.account_code;
  }
  const ordered = computeCoaHierarchyDepthOrder(Array.from(merged.values()));
  const finalRoles = opts?.overwriteRoles
    ? tplRoles
    : resolveSystemRolesMap({ businessType: vertical, coa: ordered, explicitRoles });

  return {
    vertical,
    coa: ordered,
    system_roles: finalRoles,
  };
}

const INTERCOMPANY_ACCOUNT_CODES = ['1195', '2195'] as const;

async function topUpIntercompanyAccounts(
  db: Env['DB'],
  businessId: string,
  codes: readonly string[],
  businessType?: string | null
): Promise<RawCoaRow[]> {
  const { coa: tplAccounts } = buildCoaFromTemplate(businessId, businessType);
  const specs = tplAccounts.filter((a) => codes.includes(a.account_code));
  const nowIso = new Date().toISOString();
  const added: RawCoaRow[] = [];
  const stmts: D1Statement[] = [];
  for (const acct of specs) {
    const tagsJson = JSON.stringify(acct.tags || []);
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, tags, system_role,
            is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 1, 1, ?, ?)`
        )
        .bind(
          businessId,
          acct.account_code,
          acct.name,
          acct.account_type,
          acct.normal_side,
          acct.normal_balance || acct.normal_side,
          acct.parent_code ?? null,
          acct.level ?? 3,
          acct.subtype || null,
          acct.vertical_tag || 'core',
          tagsJson,
          nowIso,
          nowIso
        )
    );
    added.push({
      business_id: businessId,
      account_code: acct.account_code,
      name: acct.name,
      account_type: acct.account_type,
      normal_side: acct.normal_side,
      normal_balance: acct.normal_balance || acct.normal_side,
      parent_code: acct.parent_code ?? null,
      level: acct.level ?? 3,
      subtype: acct.subtype || null,
      vertical_tag: acct.vertical_tag || 'core',
      tags: tagsJson,
      system_role: null,
      is_system: 1,
      active: 1,
      is_postable: 1,
      updated_at: nowIso,
    } as unknown as RawCoaRow);
  }
  if (stmts.length > 0) await executeD1Batches(db, stmts);
  return added;
}

export async function loadBusinessCoaWithRoles(
  db: Env['DB'],
  businessId: string,
  businessTypeHint?: string | null
): Promise<{
  business_type: string;
  coa: CoaAccountPostable[];
  system_roles: Record<SystemRoleKey, string>;
}> {
  await ensureCoaSchema(db);
  const [businessType, rawRes, roleRes] = await Promise.all([
    resolveBusinessTypeFromUsers(db, businessId, businessTypeHint),
    db
      .prepare(
        `SELECT business_id, account_code, name, account_type, normal_side, normal_balance,
                parent_code, level, subtype, vertical_tag, tags, system_role,
                is_system, active, COALESCE(is_postable, 1) AS is_postable, updated_at
         FROM coa_accounts
         WHERE business_id = ?
         ORDER BY account_code ASC
         LIMIT 250`
      )
      .bind(businessId)
      .all<RawCoaRow>()
      .catch(() => ({ results: [] as RawCoaRow[] })),
    db
      .prepare(
        `SELECT role_key, account_code
         FROM coa_system_roles
         WHERE business_id = ?
         LIMIT 100`
      )
      .bind(businessId)
      .all<RawRoleRow>()
      .catch(() => ({ results: [] as RawRoleRow[] })),
  ]);

  const rawRows = rawRes.results || [];
  const existingCodes = new Set(rawRows.map((r) => r.account_code));
  const hasCoreBaseCoa =
    existingCodes.has('1010') && existingCodes.has('2010') && existingCodes.has('4010');
  if (rawRows.length === 0 || !hasCoreBaseCoa) {
    const applied = await applyOnboardingCoaTemplate(db, businessId, businessType);
    return {
      business_type: applied.vertical,
      coa: applied.coa as CoaAccountPostable[],
      system_roles: applied.system_roles,
    };
  }

  // Charts created before the intercompany accounts joined the template lack 1195/2195, which the
  // treasury intercompany route posts to. Add just those two (idempotent) instead of re-applying
  // the whole template to a chart the owner may have customised.
  const missingIntercompany = INTERCOMPANY_ACCOUNT_CODES.filter((code) => !existingCodes.has(code));
  if (missingIntercompany.length > 0) {
    const topped = await topUpIntercompanyAccounts(db, businessId, missingIntercompany, businessType);
    rawRows.push(...topped);
  }

  const normalized = computeCoaHierarchyDepthOrder(rawRows.map(normalizeCoaRow));
  const explicitRoles: Record<string, string> = {};
  for (const r of roleRes.results || []) {
    explicitRoles[r.role_key] = r.account_code;
  }
  const vertical = normalizeBusinessVerticalId(businessType);
  const systemRoles = resolveSystemRolesMap({
    businessType: vertical,
    coa: normalized,
    explicitRoles,
  });

  return {
    business_type: vertical,
    coa: normalized as CoaAccountPostable[],
    system_roles: systemRoles,
  };
}

async function loadUsedAccountCodes(db: Env['DB'], businessId: string): Promise<string[]> {
  const [jlRes, balRes] = await Promise.all([
    db
      .prepare('SELECT DISTINCT account_code FROM journal_lines WHERE business_id = ? LIMIT 250')
      .bind(businessId)
      .all<{ account_code: string }>()
      .catch(() => ({ results: [] as Array<{ account_code: string }> })),
    db
      .prepare('SELECT DISTINCT account_code FROM account_balances WHERE business_id = ? LIMIT 250')
      .bind(businessId)
      .all<{ account_code: string }>()
      .catch(() => ({ results: [] as Array<{ account_code: string }> })),
  ]);
  const used = new Set<string>();
  for (const r of jlRes.results || []) used.add(r.account_code);
  for (const r of balRes.results || []) used.add(r.account_code);
  return Array.from(used).sort();
}

export const accountingCoaModule: WorkerModule = {
  name: 'accounting_coa',
  register(router) {
    router.get('/api/v2/accounting/coa/templates', async ({ request, env }) => {
      await requireBusiness(request, env);
      const templates = Object.values(VERTICAL_COA_TEMPLATES).map((tpl) => ({
        vertical: tpl.vertical,
        title: tpl.title,
        description: tpl.description,
        account_count: tpl.accounts.length,
        postable_count: tpl.accounts.filter((a) => a.is_postable).length,
        system_roles: tpl.system_roles,
        accounts: tpl.accounts,
      }));
      return jsonResponse({
        ok: true,
        templates,
        role_definitions: SYSTEM_ROLE_DEFINITIONS,
      });
    });

    router.get('/api/v2/accounting/coa/details', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const [{ business_type, coa, system_roles }, usedCodes] = await Promise.all([
        loadBusinessCoaWithRoles(env.DB, businessId),
        loadUsedAccountCodes(env.DB, businessId),
      ]);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        business_type,
        coa,
        system_roles,
        role_definitions: SYSTEM_ROLE_DEFINITIONS,
        used_codes: usedCodes,
      });
    });

    router.post('/api/v2/accounting/coa/accounts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const prior = await checkCoaIdempotency(env.DB, businessId, idempotencyKey);
      if (prior) {
        return jsonResponse({ ...prior, deduplicated: true }, 200);
      }

      try {
        const { coa, system_roles } = await loadBusinessCoaWithRoles(env.DB, businessId);
        const created = validateNewCoaAccount(
          {
            business_id: businessId,
            account_code: String(body.account_code || ''),
            name: String(body.name || ''),
            account_type: String(body.account_type || '') as ErpAccountType,
            normal_side:
              typeof body.normal_side === 'string'
                ? (body.normal_side as ErpNormalSide)
                : undefined,
            normal_balance:
              typeof body.normal_balance === 'string'
                ? (body.normal_balance as ErpNormalSide)
                : undefined,
            parent_code:
              typeof body.parent_code === 'string'
                ? body.parent_code
                : body.parent_code === null
                  ? null
                  : undefined,
            level: typeof body.level === 'number' ? body.level : undefined,
            is_postable:
              typeof body.is_postable === 'boolean' ? body.is_postable : undefined,
            active: typeof body.active === 'boolean' ? body.active : true,
            subtype: typeof body.subtype === 'string' ? body.subtype : undefined,
            vertical_tag:
              typeof body.vertical_tag === 'string' ? body.vertical_tag : undefined,
            tags: (Array.isArray(body.tags) || typeof body.tags === 'string'
              ? body.tags
              : []) as string[] | string,
            system_role:
              typeof body.system_role === 'string' ? body.system_role : null,
          },
          coa
        );

        const nowIso = new Date().toISOString();
        const stmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO coa_accounts (
              business_id, account_code, name, account_type, normal_side, normal_balance,
              parent_code, level, subtype, vertical_tag, tags, system_role,
              is_system, active, is_postable, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
          ).bind(
            businessId,
            created.account_code,
            created.name,
            created.account_type,
            created.normal_side,
            created.normal_balance || created.normal_side,
            created.parent_code ?? null,
            created.level ?? 3,
            created.subtype || null,
            created.vertical_tag || 'custom',
            JSON.stringify(created.tags || []),
            created.system_role || null,
            created.active ? 1 : 0,
            created.is_postable === false ? 0 : 1,
            nowIso,
            nowIso
          ),
        ];

        const nextRoles = { ...system_roles };
        if (created.system_role && isValidSystemRoleKey(created.system_role)) {
          nextRoles[created.system_role] = created.account_code;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO coa_system_roles (
                business_id, role_key, account_code, verification_status, updated_at
              ) VALUES (?, ?, ?, 'VERIFIED', ?)
              ON CONFLICT(business_id, role_key) DO UPDATE SET
                account_code = excluded.account_code,
                updated_at = excluded.updated_at`
            ).bind(businessId, created.system_role, created.account_code, nowIso)
          );
        }

        const payload = {
          ok: true,
          business_id: businessId,
          account: created,
          system_roles: nextRoles,
        };
        stmts.push(
          makeIdempotencyInsert(env.DB, businessId, idempotencyKey, created.account_code, payload, nowIso)
        );
        await executeD1Batches(env.DB, stmts);
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowCoaError(err);
      }
    });

    router.patch('/api/v2/accounting/coa/accounts/:code', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const accountCode = String(params.code || '').trim();

      const prior = await checkCoaIdempotency(env.DB, businessId, idempotencyKey);
      if (prior) {
        return jsonResponse({ ...prior, deduplicated: true }, 200);
      }

      try {
        const { coa, system_roles } = await loadBusinessCoaWithRoles(env.DB, businessId);
        const existing = coa.find((a) => a.account_code === accountCode);
        if (!existing) {
          throw new GuardError(404, 'ACCOUNT_NOT_FOUND', `Account '${accountCode}' not found.`);
        }

        const next = validateCoaAccountUpdate(
          existing,
          {
            name: typeof body.name === 'string' ? body.name : undefined,
            parent_code:
              'parent_code' in body
                ? typeof body.parent_code === 'string'
                  ? body.parent_code
                  : null
                : undefined,
            is_postable:
              typeof body.is_postable === 'boolean' ? body.is_postable : undefined,
            active: typeof body.active === 'boolean' ? body.active : undefined,
            subtype: typeof body.subtype === 'string' ? body.subtype : undefined,
            tags:
              'tags' in body
                ? (body.tags as string[] | string)
                : undefined,
            system_role:
              'system_role' in body
                ? typeof body.system_role === 'string'
                  ? body.system_role
                  : null
                : undefined,
          },
          coa,
          system_roles
        );

        const nowIso = new Date().toISOString();
        const stmts: D1Statement[] = [
          env.DB.prepare(
            `UPDATE coa_accounts
             SET name = ?, parent_code = ?, level = ?, is_postable = ?, active = ?,
                 subtype = ?, tags = ?, system_role = ?, updated_at = ?
             WHERE business_id = ? AND account_code = ?`
          ).bind(
            next.name,
            next.parent_code,
            next.level,
            next.is_postable ? 1 : 0,
            next.active ? 1 : 0,
            next.subtype || null,
            JSON.stringify(next.tags),
            next.system_role,
            nowIso,
            businessId,
            accountCode
          ),
        ];

        const nextRoles = { ...system_roles };
        if (next.system_role && isValidSystemRoleKey(next.system_role)) {
          nextRoles[next.system_role] = accountCode;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO coa_system_roles (
                business_id, role_key, account_code, verification_status, updated_at
              ) VALUES (?, ?, ?, 'VERIFIED', ?)
              ON CONFLICT(business_id, role_key) DO UPDATE SET
                account_code = excluded.account_code,
                updated_at = excluded.updated_at`
            ).bind(businessId, next.system_role, accountCode, nowIso)
          );
        }

        const updatedAccount: CoaAccount = {
          ...(existing as unknown as CoaAccount),
          name: next.name,
          parent_code: next.parent_code,
          level: next.level,
          is_postable: next.is_postable,
          active: next.active,
          subtype: next.subtype,
          tags: next.tags,
          system_role: next.system_role,
          updated_at: nowIso,
        };
        const payload = {
          ok: true,
          business_id: businessId,
          account: updatedAccount,
          system_roles: nextRoles,
        };
        stmts.push(
          makeIdempotencyInsert(env.DB, businessId, idempotencyKey, accountCode, payload, nowIso)
        );
        await executeD1Batches(env.DB, stmts);
        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowCoaError(err);
      }
    });

    router.delete('/api/v2/accounting/coa/accounts/:code', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const accountCode = String(params.code || '').trim();
      const idempotencyKey = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
      if (!idempotencyKey) {
        throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
      }

      const prior = await checkCoaIdempotency(env.DB, businessId, idempotencyKey);
      if (prior) {
        return jsonResponse({ ...prior, deduplicated: true }, 200);
      }

      try {
        const [{ coa, system_roles }, usedInJournals, usedInBalances] = await Promise.all([
          loadBusinessCoaWithRoles(env.DB, businessId),
          env.DB
            .prepare(
              'SELECT 1 AS hit FROM journal_lines WHERE business_id = ? AND account_code = ? LIMIT 1'
            )
            .bind(businessId, accountCode)
            .first<{ hit: number }>()
            .catch(() => null),
          env.DB
            .prepare(
              'SELECT 1 AS hit FROM account_balances WHERE business_id = ? AND account_code = ? LIMIT 1'
            )
            .bind(businessId, accountCode)
            .first<{ hit: number }>()
            .catch(() => null),
        ]);

        assertAccountCanBeDeleted(accountCode, {
          accounts: coa,
          usedInJournalsCount: usedInJournals ? 1 : 0,
          usedInBalancesCount: usedInBalances ? 1 : 0,
          systemRoles: system_roles,
        });

        const nowIso = new Date().toISOString();
        const payload = {
          ok: true,
          business_id: businessId,
          deleted_account_code: accountCode,
        };
        await executeD1Batches(env.DB, [
          env.DB
            .prepare('DELETE FROM coa_accounts WHERE business_id = ? AND account_code = ?')
            .bind(businessId, accountCode),
          makeIdempotencyInsert(env.DB, businessId, idempotencyKey, accountCode, payload, nowIso),
        ]);
        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowCoaError(err);
      }
    });

    router.put('/api/v2/accounting/coa/system-roles', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const prior = await checkCoaIdempotency(env.DB, businessId, idempotencyKey);
      if (prior) {
        return jsonResponse({ ...prior, deduplicated: true }, 200);
      }

      const rawMap: Record<string, string> = {};
      if (body.roles && typeof body.roles === 'object' && !Array.isArray(body.roles)) {
        for (const [k, v] of Object.entries(body.roles as Record<string, unknown>)) {
          if (typeof v === 'string' && v.trim()) {
            rawMap[k.trim()] = v.trim();
          }
        }
      } else if (typeof body.role_key === 'string' && typeof body.account_code === 'string') {
        rawMap[body.role_key.trim()] = body.account_code.trim();
      }

      const entries = Object.entries(rawMap);
      if (entries.length === 0) {
        throw new GuardError(400, 'INVALID_SYSTEM_ROLE', 'Provide roles map or role_key + account_code.');
      }

      const { coa, system_roles } = await loadBusinessCoaWithRoles(env.DB, businessId);
      const byCode = new Map(coa.map((a) => [a.account_code, a]));
      const roleDefByKey = new Map(SYSTEM_ROLE_DEFINITIONS.map((d) => [d.key, d]));

      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      const nextRoles = { ...system_roles };

      for (const [roleKey, targetCode] of entries) {
        if (!isValidSystemRoleKey(roleKey)) {
          throw new GuardError(400, 'INVALID_SYSTEM_ROLE', `Unknown system_role '${roleKey}'.`);
        }
        const acct = byCode.get(targetCode);
        if (!acct) {
          throw new GuardError(404, 'UNKNOWN_ACCOUNT', `Account '${targetCode}' does not exist.`);
        }
        if (!acct.active || acct.is_postable === false) {
          throw new GuardError(
            400,
            'INVALID_ROLE_TARGET',
            `System role '${roleKey}' requires an active, postable account ('${targetCode}' is inactive or a header).`
          );
        }
        const def = roleDefByKey.get(roleKey);
        if (def && acct.account_type !== def.account_type) {
          throw new GuardError(
            400,
            'ACCOUNT_TYPE_MISMATCH',
            `Role '${roleKey}' requires an ${def.account_type} account, but '${targetCode}' is ${acct.account_type}.`
          );
        }

        nextRoles[roleKey] = targetCode;
        stmts.push(
          env.DB.prepare(
            `INSERT INTO coa_system_roles (
              business_id, role_key, account_code, verification_status, updated_at
            ) VALUES (?, ?, ?, 'VERIFIED', ?)
            ON CONFLICT(business_id, role_key) DO UPDATE SET
              account_code = excluded.account_code,
              updated_at = excluded.updated_at`
          ).bind(businessId, roleKey, targetCode, nowIso)
        );
        stmts.push(
          env.DB.prepare(
            `UPDATE coa_accounts SET system_role = ?, updated_at = ?
             WHERE business_id = ? AND account_code = ?`
          ).bind(roleKey, nowIso, businessId, targetCode)
        );
      }

      const payload = {
        ok: true,
        business_id: businessId,
        system_roles: nextRoles,
      };
      stmts.push(
        makeIdempotencyInsert(env.DB, businessId, idempotencyKey, 'system_roles', payload, nowIso)
      );
      await executeD1Batches(env.DB, stmts);
      return jsonResponse(payload, 200);
    });

    router.post('/api/v2/accounting/coa/apply-template', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const prior = await checkCoaIdempotency(env.DB, businessId, idempotencyKey);
      if (prior) {
        return jsonResponse({ ...prior, deduplicated: true }, 200);
      }

      const requestedVertical =
        typeof body.business_type === 'string' && body.business_type.trim()
          ? body.business_type.trim()
          : await resolveBusinessTypeFromUsers(env.DB, businessId);
      const overwriteNames = body.overwrite_existing_names === true;
      const overwriteRoles = body.overwrite_roles !== false;

      const applied = await applyOnboardingCoaTemplate(env.DB, businessId, requestedVertical, {
        overwriteExistingNames: overwriteNames,
        overwriteRoles,
      });
      const nowIso = new Date().toISOString();
      const payload = {
        ok: true,
        business_id: businessId,
        business_type: applied.vertical,
        coa: applied.coa,
        system_roles: applied.system_roles,
      };
      await executeD1Batches(env.DB, [
        makeIdempotencyInsert(env.DB, businessId, idempotencyKey, `tpl:${applied.vertical}`, payload, nowIso),
      ]);
      return jsonResponse(payload, 200);
    });

    router.get('/api/v2/accounting/coa/export.csv', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const { business_type, coa, system_roles } = await loadBusinessCoaWithRoles(env.DB, businessId);
      const csv = exportCoaToCsv(coa, system_roles);
      const safeSlug = business_type.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="maze-coa-${safeSlug}.csv"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    });

    router.post('/api/v2/accounting/coa/import-csv', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const prior = await checkCoaIdempotency(env.DB, businessId, idempotencyKey);
      if (prior) {
        return jsonResponse({ ...prior, deduplicated: true }, 200);
      }

      const csvText = typeof body.csv_text === 'string' ? body.csv_text : '';
      if (!csvText.trim()) {
        throw new GuardError(400, 'INVALID_CSV', 'csv_text is required.');
      }

      const [{ coa: existingCoa }, usedCodes] = await Promise.all([
        loadBusinessCoaWithRoles(env.DB, businessId),
        loadUsedAccountCodes(env.DB, businessId),
      ]);
      const parsed = parseCoaCsv(csvText, businessId, existingCoa);
      if (parsed.errors.length > 0) {
        throw new GuardError(400, 'INVALID_CSV', parsed.errors.slice(0, 5).join(' '));
      }

      const usedSet = new Set(usedCodes);
      const existingByCode = new Map(existingCoa.map((a) => [a.account_code, a]));
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      let insertedCount = 0;
      let updatedCount = 0;

      for (const acct of parsed.accounts) {
        const prev = existingByCode.get(acct.account_code);
        if (prev && usedSet.has(acct.account_code)) {
          if (
            prev.account_type !== acct.account_type ||
            prev.normal_side !== acct.normal_side
          ) {
            throw new GuardError(
              409,
              'ACCOUNT_IN_USE',
              `Cannot change account_type or normal_balance of posted account '${acct.account_code}'.`
            );
          }
          if (acct.is_postable === false) {
            throw new GuardError(
              409,
              'ACCOUNT_IN_USE',
              `Cannot convert posted account '${acct.account_code}' into a non-postable header.`
            );
          }
        }

        if (prev) updatedCount += 1;
        else insertedCount += 1;

        stmts.push(
          env.DB.prepare(
            `INSERT INTO coa_accounts (
              business_id, account_code, name, account_type, normal_side, normal_balance,
              parent_code, level, subtype, vertical_tag, tags, system_role,
              is_system, active, is_postable, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, account_code) DO UPDATE SET
              name = excluded.name,
              account_type = excluded.account_type,
              normal_side = excluded.normal_side,
              normal_balance = excluded.normal_balance,
              parent_code = excluded.parent_code,
              level = excluded.level,
              subtype = excluded.subtype,
              tags = excluded.tags,
              system_role = COALESCE(excluded.system_role, coa_accounts.system_role),
              active = excluded.active,
              is_postable = excluded.is_postable,
              updated_at = excluded.updated_at`
          ).bind(
            businessId,
            acct.account_code,
            acct.name,
            acct.account_type,
            acct.normal_side,
            acct.normal_balance || acct.normal_side,
            acct.parent_code ?? null,
            acct.level ?? 3,
            acct.subtype || null,
            acct.vertical_tag || 'csv_import',
            JSON.stringify(acct.tags || []),
            acct.system_role || null,
            prev?.is_system ? 1 : 0,
            acct.active ? 1 : 0,
            acct.is_postable === false ? 0 : 1,
            nowIso,
            nowIso
          )
        );
      }

      for (const [roleKey, code] of Object.entries(parsed.system_roles)) {
        if (!code || !isValidSystemRoleKey(roleKey)) continue;
        stmts.push(
          env.DB.prepare(
            `INSERT INTO coa_system_roles (
              business_id, role_key, account_code, verification_status, updated_at
            ) VALUES (?, ?, ?, 'VERIFIED', ?)
            ON CONFLICT(business_id, role_key) DO UPDATE SET
              account_code = excluded.account_code,
              updated_at = excluded.updated_at`
          ).bind(businessId, roleKey, code, nowIso)
        );
      }

      const payload = {
        ok: true,
        business_id: businessId,
        imported_count: parsed.accounts.length,
        inserted_count: insertedCount,
        updated_count: updatedCount,
      };
      stmts.push(
        makeIdempotencyInsert(env.DB, businessId, idempotencyKey, 'csv_import', payload, nowIso)
      );
      await executeD1Batches(env.DB, stmts);

      const refreshed = await loadBusinessCoaWithRoles(env.DB, businessId);
      return jsonResponse({
        ...payload,
        coa: refreshed.coa,
        system_roles: refreshed.system_roles,
      });
    });
  },
};
