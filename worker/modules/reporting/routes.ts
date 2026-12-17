import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  buildReportingPackage,
  computeComparativeRange,
  MAX_REPORTING_RANGE_MONTHS,
  normalizePeriodYm,
  shiftPeriodYm,
  type CashCounterpartFlowRow,
  type CashFlowMethod,
  type CompareMode,
  type EntityAccountingPolicyRecord,
  type EntityNoteDisclosureRecord,
  type GlAccountMinorBalance,
  type ReportingFramework,
  type ReportingPolicyRuleRecord,
  type VerificationStatus,
} from '../../../src/shared/reporting/statementsAndRatios.ts';
import type { CoaAccount } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { ensureBusinessCoa } from '../accounting/posting.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;
const IDEMPOTENCY_TTL_SEC = 86_400;

function cleanText(val: unknown, maxLen = 300): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function cleanId(val: unknown, prefix: string): string {
  const raw =
    typeof val === 'string'
      ? val
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48)
      : '';
  if (raw) return raw;
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

function isIsoDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function requireConsolidatedReportingAccess(ctx: BusinessContext): void {
  resolveConsolidatedOrBranchScope(ctx, '__consolidated__');
}

function reportingEntityScope(ctx: BusinessContext): { restricted: boolean; entityIds: string[] } {
  const active = (ctx.assignments || []).filter((assignment) => assignment.active);
  const hasBusinessWideScope = active.some(
    (assignment) => assignment.scope_type === 'business' || assignment.scope_type === 'organisation'
  );
  const entityIds = Array.from(new Set(
    active.filter((assignment) => assignment.scope_type === 'entity').map((assignment) => assignment.scope_id)
  ));
  return { restricted: entityIds.length > 0 && !hasBusinessWideScope, entityIds };
}

function assertReportingEntityAccess(ctx: BusinessContext, entityId: string | null): void {
  const scope = reportingEntityScope(ctx);
  if (scope.restricted && (!entityId || !scope.entityIds.includes(entityId))) {
    throw new GuardError(403, 'FORBIDDEN', 'The requested legal entity is outside your assigned entity scope.');
  }
}

async function assertReportingRecordIdBusiness(
  db: Env['DB'],
  table: 'entity_accounting_policies' | 'reporting_policy_rules' | 'entity_note_disclosures',
  recordId: string,
  businessId: string,
  ctx: BusinessContext,
  targetEntityId: string | null
): Promise<void> {
  const existing = await db
    .prepare(`SELECT business_id, legal_entity_id FROM ${table} WHERE id = ? LIMIT 1`)
    .bind(recordId)
    .first<{ business_id: string; legal_entity_id: string | null }>();
  if (existing && existing.business_id !== businessId) {
    throw new GuardError(409, 'ID_CONFLICT', 'A record with this id already exists.');
  }
  const entityScope = reportingEntityScope(ctx);
  if (
    existing && entityScope.restricted &&
    (!existing.legal_entity_id || existing.legal_entity_id !== targetEntityId || !entityScope.entityIds.includes(existing.legal_entity_id))
  ) {
    throw new GuardError(409, 'ID_CONFLICT', 'A record with this id already exists.');
  }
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

function extractIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey =
    typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().slice(0, 128) : '';
  if (!bodyKey) {
    throw new GuardError(
      400,
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency-Key header or idempotency_key is required.'
    );
  }
  return bodyKey;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  expectedTable: 'entity_accounting_policies' | 'reporting_policy_rules' | 'entity_note_disclosures',
  ctx: BusinessContext
): Promise<Record<string, unknown> | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT table_name, row_key, result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ table_name: string; row_key: string; result_json: string }>()
    .catch(() => null);
  if (!row) return null;
  if (row.table_name !== expectedTable) {
    throw new GuardError(409, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency key was already used for a different reporting operation.');
  }

  let replay: Record<string, unknown>;
  try {
    const parsed = JSON.parse(row.result_json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    replay = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  const stored = await db
    .prepare(`SELECT legal_entity_id FROM ${expectedTable} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, row.row_key)
    .first<{ legal_entity_id: string | null }>()
    .catch(() => null);
  const replayEntityId = stored?.legal_entity_id ?? cleanText(replay.legal_entity_id, 64);
  assertReportingEntityAccess(ctx, replayEntityId);
  if (reportingEntityScope(ctx).restricted && !replayEntityId) {
    throw new GuardError(403, 'FORBIDDEN', 'The reporting record is outside your assigned entity scope.');
  }
  return replay;
}

function buildIdempotencyStmt(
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
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)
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
      JSON.stringify(result),
      nowIso,
      expiresAt
    );
}

async function runBatch(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += 100) {
    const chunk = statements.slice(i, i + 100);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

function mapPolicyRow(r: Record<string, unknown>): EntityAccountingPolicyRecord {
  const fw = String(r.reporting_framework || 'IFRS_SME');
  const framework: ReportingFramework =
    fw === 'FULL_IFRS' || fw === 'MANAGEMENT' ? fw : 'IFRS_SME';
  const cf = String(r.cash_flow_default_method || 'INDIRECT');
  const cashMethod: CashFlowMethod = cf === 'DIRECT' ? 'DIRECT' : 'INDIRECT';
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    legal_entity_id: String(r.legal_entity_id || ''),
    reporting_framework: framework,
    ifrs18_preview_enabled: Number(r.ifrs18_preview_enabled ?? 0) === 1,
    ifrs18_effective_from: String(r.ifrs18_effective_from || '2027-01-01'),
    fiscal_year_start_month: Math.max(1, Math.min(12, Math.trunc(Number(r.fiscal_year_start_month ?? 1)))),
    presentation_currency: String(r.presentation_currency || 'KES').toUpperCase(),
    cash_flow_default_method: cashMethod,
    include_comparatives: Number(r.include_comparatives ?? 1) === 1,
    effective_from: String(r.effective_from || '2024-01-01'),
    effective_to: r.effective_to ? String(r.effective_to) : null,
    verification_status:
      String(r.verification_status || 'NEEDS_VERIFICATION') === 'VERIFIED'
        ? 'VERIFIED'
        : 'NEEDS_VERIFICATION',
    notes: r.notes ? String(r.notes) : null,
  };
}

function mapRuleRow(r: Record<string, unknown>): ReportingPolicyRuleRecord {
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    rule_code: String(r.rule_code || ''),
    rule_value_text: r.rule_value_text !== null && r.rule_value_text !== undefined ? String(r.rule_value_text) : null,
    rule_value_bps: r.rule_value_bps !== null && r.rule_value_bps !== undefined ? Math.trunc(Number(r.rule_value_bps)) : null,
    rule_value_int: r.rule_value_int !== null && r.rule_value_int !== undefined ? Math.trunc(Number(r.rule_value_int)) : null,
    rule_json: r.rule_json ? String(r.rule_json) : null,
    effective_from: String(r.effective_from || '2024-01-01'),
    effective_to: r.effective_to ? String(r.effective_to) : null,
    verification_status:
      String(r.verification_status || 'NEEDS_VERIFICATION') === 'VERIFIED'
        ? 'VERIFIED'
        : 'NEEDS_VERIFICATION',
    description: r.description ? String(r.description) : null,
  };
}

async function queryBalancesAggregated(
  db: Env['DB'],
  opts: {
    businessId: string;
    fromPeriodYm: string | null; // null => cumulative <= toPeriodYm
    toPeriodYm: string;
    legalEntityId: string | null;
    defaultEntityId: string | null;
    entityCount: number;
    branchId: string | null;
  }
): Promise<GlAccountMinorBalance[]> {
  const canUseAccountBalances =
    !opts.branchId &&
    (!opts.legalEntityId || (opts.entityCount <= 1 && opts.legalEntityId === opts.defaultEntityId));

  if (canUseAccountBalances) {
    const sql = opts.fromPeriodYm
      ? `SELECT account_code,
                COALESCE(SUM(
                  CASE
                    WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                    THEN COALESCE(debit_total_minor, 0)
                    ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER)
                  END
                ), 0) AS debit_total_minor,
                COALESCE(SUM(
                  CASE
                    WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                    THEN COALESCE(credit_total_minor, 0)
                    ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER)
                  END
                ), 0) AS credit_total_minor,
                COALESCE(SUM(
                  CASE
                    WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                    THEN COALESCE(net_balance_minor, 0)
                    ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
                  END
                ), 0) AS net_balance_minor
         FROM account_balances
         WHERE business_id = ? AND period_ym >= ? AND period_ym <= ?
         GROUP BY account_code
         LIMIT 250`
      : `SELECT account_code,
                COALESCE(SUM(
                  CASE
                    WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                    THEN COALESCE(debit_total_minor, 0)
                    ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER)
                  END
                ), 0) AS debit_total_minor,
                COALESCE(SUM(
                  CASE
                    WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                    THEN COALESCE(credit_total_minor, 0)
                    ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER)
                  END
                ), 0) AS credit_total_minor,
                COALESCE(SUM(
                  CASE
                    WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                    THEN COALESCE(net_balance_minor, 0)
                    ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
                  END
                ), 0) AS net_balance_minor
         FROM account_balances
         WHERE business_id = ? AND period_ym <= ?
         GROUP BY account_code
         LIMIT 250`;

    const binds = opts.fromPeriodYm
      ? [opts.businessId, opts.fromPeriodYm, opts.toPeriodYm]
      : [opts.businessId, opts.toPeriodYm];
    const res = await db
      .prepare(sql)
      .bind(...binds)
      .all<GlAccountMinorBalance>()
      .catch(() => ({ results: [] as GlAccountMinorBalance[] }));
    return res.results || [];
  }

  const whereClauses: string[] = ['jl.business_id = ?'];
  const binds: Array<string | number> = [opts.businessId];

  if (opts.fromPeriodYm) {
    whereClauses.push('je.period_ym >= ?');
    binds.push(opts.fromPeriodYm);
  }
  whereClauses.push('je.period_ym <= ?');
  binds.push(opts.toPeriodYm);

  if (opts.legalEntityId) {
    if (opts.defaultEntityId && opts.legalEntityId === opts.defaultEntityId) {
      whereClauses.push('(je.legal_entity_id = ? OR je.legal_entity_id IS NULL)');
      binds.push(opts.legalEntityId);
    } else {
      whereClauses.push('je.legal_entity_id = ?');
      binds.push(opts.legalEntityId);
    }
  }
  if (opts.branchId) {
    whereClauses.push('jl.branch_id = ?');
    binds.push(opts.branchId);
  }

  const lineDebitExpr = `CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN COALESCE(jl.debit_minor, 0) ELSE CAST(ROUND(COALESCE(jl.debit_kes, 0) * 100) AS INTEGER) END`;
  const lineCreditExpr = `CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN COALESCE(jl.credit_minor, 0) ELSE CAST(ROUND(COALESCE(jl.credit_kes, 0) * 100) AS INTEGER) END`;

  const res = await db
    .prepare(
      `SELECT jl.account_code AS account_code,
              COALESCE(SUM(${lineDebitExpr}), 0) AS debit_total_minor,
              COALESCE(SUM(${lineCreditExpr}), 0) AS credit_total_minor,
              COALESCE(SUM((${lineDebitExpr}) - (${lineCreditExpr})), 0) AS net_balance_minor
       FROM journal_lines jl
       INNER JOIN journal_entries je
         ON je.id = jl.journal_id AND je.business_id = jl.business_id
       WHERE ${whereClauses.join(' AND ')}
       GROUP BY jl.account_code
       LIMIT 250`
    )
    .bind(...binds)
    .all<GlAccountMinorBalance>()
    .catch(() => ({ results: [] as GlAccountMinorBalance[] }));
  return res.results || [];
}

async function queryDirectCashCounterparts(
  db: Env['DB'],
  opts: {
    businessId: string;
    fromPeriodYm: string;
    toPeriodYm: string;
    legalEntityId: string | null;
    defaultEntityId: string | null;
    branchId: string | null;
  }
): Promise<CashCounterpartFlowRow[]> {
  const cashWhere: string[] = [
    'jl.business_id = ?',
    'je.period_ym >= ?',
    'je.period_ym <= ?',
    "jl.account_code LIKE '10%'",
  ];
  const binds: Array<string | number> = [
    opts.businessId,
    opts.fromPeriodYm,
    opts.toPeriodYm,
  ];

  if (opts.legalEntityId) {
    if (opts.defaultEntityId && opts.legalEntityId === opts.defaultEntityId) {
      cashWhere.push('(je.legal_entity_id = ? OR je.legal_entity_id IS NULL)');
      binds.push(opts.legalEntityId);
    } else {
      cashWhere.push('je.legal_entity_id = ?');
      binds.push(opts.legalEntityId);
    }
  }
  if (opts.branchId) {
    cashWhere.push('jl.branch_id = ?');
    binds.push(opts.branchId);
  }

  const ncWhere: string[] = [
    'jl2.business_id = ?',
    "jl2.account_code NOT LIKE '10%'",
  ];
  binds.push(opts.businessId);
  if (opts.branchId) {
    ncWhere.push('jl2.branch_id = ?');
    binds.push(opts.branchId);
  }

  const cashDebitExpr = `CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN COALESCE(jl.debit_minor, 0) ELSE CAST(ROUND(COALESCE(jl.debit_kes, 0) * 100) AS INTEGER) END`;
  const cashCreditExpr = `CASE WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0 THEN COALESCE(jl.credit_minor, 0) ELSE CAST(ROUND(COALESCE(jl.credit_kes, 0) * 100) AS INTEGER) END`;
  const cpDebitExpr = `CASE WHEN COALESCE(jl2.debit_minor, 0) != 0 OR COALESCE(jl2.credit_minor, 0) != 0 THEN COALESCE(jl2.debit_minor, 0) ELSE CAST(ROUND(COALESCE(jl2.debit_kes, 0) * 100) AS INTEGER) END`;
  const cpCreditExpr = `CASE WHEN COALESCE(jl2.debit_minor, 0) != 0 OR COALESCE(jl2.credit_minor, 0) != 0 THEN COALESCE(jl2.credit_minor, 0) ELSE CAST(ROUND(COALESCE(jl2.credit_kes, 0) * 100) AS INTEGER) END`;

  const sql = `
    WITH cash_j AS (
      SELECT jl.journal_id,
             SUM((${cashDebitExpr}) - (${cashCreditExpr})) AS cash_delta_minor
      FROM journal_lines jl
      INNER JOIN journal_entries je
        ON je.id = jl.journal_id AND je.business_id = jl.business_id
      WHERE ${cashWhere.join(' AND ')}
      GROUP BY jl.journal_id
      HAVING cash_delta_minor != 0
    ),
    non_cash AS (
      SELECT jl2.journal_id,
             jl2.account_code,
             SUM((${cpCreditExpr}) - (${cpDebitExpr})) AS cp_net_minor
      FROM journal_lines jl2
      INNER JOIN cash_j cj ON cj.journal_id = jl2.journal_id
      WHERE ${ncWhere.join(' AND ')}
      GROUP BY jl2.journal_id, jl2.account_code
    ),
    j_totals AS (
      SELECT journal_id, SUM(cp_net_minor) AS net_sum
      FROM non_cash
      GROUP BY journal_id
    )
    SELECT nc.account_code AS counterpart_account_code,
           SUM(
             CASE
               WHEN jt.net_sum = cj.cash_delta_minor THEN nc.cp_net_minor
               WHEN jt.net_sum != 0 THEN CAST(ROUND((nc.cp_net_minor * 1.0 * cj.cash_delta_minor) / jt.net_sum) AS INTEGER)
               ELSE 0
             END
           ) AS cash_delta_minor
    FROM non_cash nc
    INNER JOIN cash_j cj ON cj.journal_id = nc.journal_id
    INNER JOIN j_totals jt ON jt.journal_id = nc.journal_id
    GROUP BY nc.account_code
    LIMIT 200
  `;

  const res = await db
    .prepare(sql)
    .bind(...binds)
    .all<CashCounterpartFlowRow>()
    .catch(() => ({ results: [] as CashCounterpartFlowRow[] }));
  return res.results || [];
}

async function loadEntityBranchMetadata(db: Env['DB'], businessId: string) {
  const [entitiesRes, branchesRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, legal_name, kra_pin, tax_regime, presentation_currency, is_default, verification_status
         FROM legal_entities
         WHERE business_id = ?
         ORDER BY is_default DESC, legal_name ASC
         LIMIT 50`
      )
      .bind(businessId)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT id, legal_entity_id, code, name, is_default, active
         FROM branches
         WHERE business_id = ? AND active = 1
         ORDER BY is_default DESC, name ASC
         LIMIT 100`
      )
      .bind(businessId)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
  ]);

  const entities = entitiesRes.results || [];
  const branches = branchesRes.results || [];
  const defaultEntity =
    entities.find((e) => Number(e.is_default ?? 0) === 1) || entities[0] || null;
  return { entities, branches, defaultEntity };
}

export const reportingModule: WorkerModule = {
  name: 'reporting',
  register(router) {
    // 1. GET /api/v2/reporting/policies
    router.get('/api/v2/reporting/policies', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      requireConsolidatedReportingAccess(ctx);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const entityScope = reportingEntityScope(ctx);
      const [meta, policiesRes, rulesRes] = await Promise.all([
        loadEntityBranchMetadata(env.DB, businessId),
        env.DB.prepare(
          `SELECT * FROM entity_accounting_policies
           WHERE business_id = ?
           ORDER BY legal_entity_id ASC, effective_from DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM reporting_policy_rules
           WHERE business_id = ?
           ORDER BY rule_code ASC, effective_from DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        entities: entityScope.restricted
          ? meta.entities.filter((entity) => entityScope.entityIds.includes(String(entity.id)))
          : meta.entities,
        branches: entityScope.restricted
          ? meta.branches.filter((branch) => entityScope.entityIds.includes(String(branch.legal_entity_id || '')))
          : meta.branches,
        policies: (policiesRes.results || [])
          .filter((row) => !entityScope.restricted || entityScope.entityIds.includes(String(row.legal_entity_id || '')))
          .map(mapPolicyRow),
        rules: (rulesRes.results || [])
          .filter((row) => !entityScope.restricted || !row.legal_entity_id || entityScope.entityIds.includes(String(row.legal_entity_id)))
          .map(mapRuleRow),
      });
    });

    // 2. POST /api/v2/reporting/policies
    router.post('/api/v2/reporting/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      requireConsolidatedReportingAccess(ctx);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const legalEntityId = cleanText(body.legal_entity_id, 64);
      if (!legalEntityId) {
        throw new GuardError(400, 'INVALID_ENTITY', 'legal_entity_id is required.');
      }

      const entityRow = await env.DB.prepare(
        `SELECT id FROM legal_entities WHERE id = ? AND business_id = ? LIMIT 1`
      )
        .bind(legalEntityId, businessId)
        .first<{ id: string }>();
      if (!entityRow) {
        throw new GuardError(404, 'ENTITY_NOT_FOUND', 'Legal entity not found for this business.');
      }
      assertReportingEntityAccess(ctx, legalEntityId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey, 'entity_accounting_policies', ctx);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const fwRaw = String(body.reporting_framework || 'IFRS_SME').toUpperCase();
      if (fwRaw !== 'IFRS_SME' && fwRaw !== 'FULL_IFRS' && fwRaw !== 'MANAGEMENT') {
        throw new GuardError(
          400,
          'INVALID_FRAMEWORK',
          'reporting_framework must be IFRS_SME, FULL_IFRS, or MANAGEMENT.'
        );
      }

      const cfRaw = String(body.cash_flow_default_method || 'INDIRECT').toUpperCase();
      if (cfRaw !== 'INDIRECT' && cfRaw !== 'DIRECT') {
        throw new GuardError(400, 'INVALID_CASH_FLOW_METHOD', 'cash_flow_default_method must be INDIRECT or DIRECT.');
      }

      const effectiveFrom = isIsoDate(body.effective_from)
        ? body.effective_from.trim()
        : '2024-01-01';
      const effectiveTo = isIsoDate(body.effective_to) ? body.effective_to.trim() : null;
      const ifrs18EffectiveFrom = isIsoDate(body.ifrs18_effective_from)
        ? body.ifrs18_effective_from.trim()
        : '2027-01-01';

      const fiscalMonth = Math.max(
        1,
        Math.min(12, Math.trunc(Number(body.fiscal_year_start_month ?? 1)))
      );
      const presentationCurrency = (
        cleanText(body.presentation_currency, 6) || 'KES'
      ).toUpperCase();
      const verificationStatus: VerificationStatus =
        String(body.verification_status || 'NEEDS_VERIFICATION') === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';
      const ifrs18Preview = body.ifrs18_preview_enabled ? 1 : 0;
      const includeComparatives = body.include_comparatives === false ? 0 : 1;
      const notes = cleanText(body.notes, 400);

      const nowIso = new Date().toISOString();
      const policyId = cleanId(body.id, 'pol');

      const existingSameEffective = await env.DB.prepare(
        `SELECT id FROM entity_accounting_policies
         WHERE business_id = ? AND legal_entity_id = ? AND effective_from = ?
         LIMIT 1`
      )
        .bind(businessId, legalEntityId, effectiveFrom)
        .first<{ id: string }>()
        .catch(() => null);

      const targetId = existingSameEffective?.id || policyId;
      await assertReportingRecordIdBusiness(env.DB, 'entity_accounting_policies', targetId, businessId, ctx, legalEntityId);
      const payload = { ok: true, policy_id: targetId, legal_entity_id: legalEntityId };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO entity_accounting_policies (
            id, business_id, legal_entity_id, reporting_framework,
            ifrs18_preview_enabled, ifrs18_effective_from, fiscal_year_start_month,
            presentation_currency, cash_flow_default_method, include_comparatives,
            effective_from, effective_to, verification_status, notes, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            reporting_framework = excluded.reporting_framework,
            ifrs18_preview_enabled = excluded.ifrs18_preview_enabled,
            ifrs18_effective_from = excluded.ifrs18_effective_from,
            fiscal_year_start_month = excluded.fiscal_year_start_month,
            presentation_currency = excluded.presentation_currency,
            cash_flow_default_method = excluded.cash_flow_default_method,
            include_comparatives = excluded.include_comparatives,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            notes = excluded.notes,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          targetId,
          businessId,
          legalEntityId,
          fwRaw,
          ifrs18Preview,
          ifrs18EffectiveFrom,
          fiscalMonth,
          presentationCurrency,
          cfRaw,
          includeComparatives,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          notes,
          ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'entity_accounting_policies',
          targetId,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload);
    });

    // 3. POST /api/v2/reporting/rules
    router.post('/api/v2/reporting/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      requireConsolidatedReportingAccess(ctx);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const ruleCode = cleanText(body.rule_code, 64);
      if (!ruleCode) {
        throw new GuardError(400, 'INVALID_RULE_CODE', 'rule_code is required.');
      }
      const legalEntityId = cleanText(body.legal_entity_id, 64);
      if (legalEntityId) {
        const entityRow = await env.DB.prepare(
          `SELECT id FROM legal_entities WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(legalEntityId, businessId)
          .first<{ id: string }>();
        if (!entityRow) {
          throw new GuardError(404, 'ENTITY_NOT_FOUND', 'Legal entity not found.');
        }
      }
      assertReportingEntityAccess(ctx, legalEntityId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey, 'reporting_policy_rules', ctx);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const effectiveFrom = isIsoDate(body.effective_from)
        ? body.effective_from.trim()
        : '2024-01-01';
      const effectiveTo = isIsoDate(body.effective_to) ? body.effective_to.trim() : null;
      const valueText = cleanText(body.rule_value_text, 120);
      const valueBps =
        body.rule_value_bps !== undefined && body.rule_value_bps !== null && body.rule_value_bps !== ''
          ? Math.trunc(Number(body.rule_value_bps))
          : null;
      const valueInt =
        body.rule_value_int !== undefined && body.rule_value_int !== null && body.rule_value_int !== ''
          ? Math.trunc(Number(body.rule_value_int))
          : null;
      const ruleJson = cleanText(body.rule_json, 2000);
      const description = cleanText(body.description, 300);
      const verificationStatus: VerificationStatus =
        String(body.verification_status || 'NEEDS_VERIFICATION') === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';

      const ruleId = cleanId(body.id, 'rpr');
      await assertReportingRecordIdBusiness(env.DB, 'reporting_policy_rules', ruleId, businessId, ctx, legalEntityId);
      const nowIso = new Date().toISOString();
      const payload = { ok: true, rule_id: ruleId, rule_code: ruleCode, legal_entity_id: legalEntityId };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO reporting_policy_rules (
            id, business_id, legal_entity_id, rule_code,
            rule_value_text, rule_value_bps, rule_value_int, rule_json,
            effective_from, effective_to, verification_status, description, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            legal_entity_id = excluded.legal_entity_id,
            rule_code = excluded.rule_code,
            rule_value_text = excluded.rule_value_text,
            rule_value_bps = excluded.rule_value_bps,
            rule_value_int = excluded.rule_value_int,
            rule_json = excluded.rule_json,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            description = excluded.description,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          ruleId,
          businessId,
          legalEntityId,
          ruleCode,
          valueText,
          valueBps,
          valueInt,
          ruleJson,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          description,
          ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'reporting_policy_rules',
          ruleId,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload);
    });

    // 4. POST /api/v2/reporting/notes
    router.post('/api/v2/reporting/notes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      requireConsolidatedReportingAccess(ctx);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const legalEntityId = cleanText(body.legal_entity_id, 64);
      const periodYm = normalizePeriodYm(
        typeof body.period_ym === 'string' ? body.period_ym : '',
        periodYmFromDate()
      );
      const noteCode = cleanText(body.note_code, 32);
      const title = cleanText(body.title, 160);
      const narrative = cleanText(body.narrative, 2500);
      if (!legalEntityId || !noteCode || !title || !narrative) {
        throw new GuardError(
          400,
          'INVALID_NOTE',
          'legal_entity_id, note_code, title, and narrative are required.'
        );
      }

      const entityRow = await env.DB.prepare(
        `SELECT id FROM legal_entities WHERE id = ? AND business_id = ? LIMIT 1`
      )
        .bind(legalEntityId, businessId)
        .first<{ id: string }>();
      if (!entityRow) {
        throw new GuardError(404, 'ENTITY_NOT_FOUND', 'Legal entity not found for this business.');
      }
      assertReportingEntityAccess(ctx, legalEntityId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey, 'entity_note_disclosures', ctx);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
      const fwRaw = String(body.framework || 'IFRS_SME').toUpperCase();
      const framework: ReportingFramework =
        fwRaw === 'FULL_IFRS' || fwRaw === 'MANAGEMENT' ? fwRaw : 'IFRS_SME';
      const verificationStatus: VerificationStatus =
        String(body.verification_status || 'NEEDS_VERIFICATION') === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';

      const noteId = cleanId(body.id, 'note');
      await assertReportingRecordIdBusiness(env.DB, 'entity_note_disclosures', noteId, businessId, ctx, legalEntityId);
      const nowIso = new Date().toISOString();
      const payload = { ok: true, note_code: noteCode, period_ym: periodYm, legal_entity_id: legalEntityId };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO entity_note_disclosures (
            id, business_id, legal_entity_id, period_ym, note_code,
            title, framework, narrative, verification_status, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, legal_entity_id, period_ym, note_code) DO UPDATE SET
            title = excluded.title,
            framework = excluded.framework,
            narrative = excluded.narrative,
            verification_status = excluded.verification_status,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          noteId,
          businessId,
          legalEntityId,
          periodYm,
          noteCode,
          title,
          framework,
          narrative,
          verificationStatus,
          ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'entity_note_disclosures',
          noteId,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload);
    });

    // 5. GET /api/v2/reporting/statements
    router.get('/api/v2/reporting/statements', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const defaultYm = periodYmFromDate();
      const rawFrom = url.searchParams.get('from_period_ym') || url.searchParams.get('period_ym') || defaultYm;
      const rawTo = url.searchParams.get('to_period_ym') || rawFrom;
      const fromPeriodYm = normalizePeriodYm(rawFrom, defaultYm);
      const toPeriodYm = normalizePeriodYm(rawTo, fromPeriodYm);
      const actualFrom = fromPeriodYm <= toPeriodYm ? fromPeriodYm : toPeriodYm;
      const actualTo = fromPeriodYm <= toPeriodYm ? toPeriodYm : fromPeriodYm;

      const compareModeRaw = String(url.searchParams.get('compare_mode') || 'PRIOR_PERIOD').toUpperCase();
      const compareMode: CompareMode =
        compareModeRaw === 'PRIOR_YEAR' ? 'PRIOR_YEAR' : 'PRIOR_PERIOD';
      const autoComp = computeComparativeRange(actualFrom, actualTo, compareMode);
      const compFromYm = normalizePeriodYm(
        url.searchParams.get('compare_from_period_ym'),
        autoComp.compareFromYm
      );
      const compToYm = normalizePeriodYm(
        url.searchParams.get('compare_to_period_ym'),
        autoComp.compareToYm
      );

      const priorToCurrYm = shiftPeriodYm(actualFrom, -1);
      const priorToCompYm = shiftPeriodYm(compFromYm, -1);

      const fwOverrideRaw = url.searchParams.get('framework_override');
      const frameworkOverride: ReportingFramework | null =
        fwOverrideRaw === 'IFRS_SME' ||
        fwOverrideRaw === 'FULL_IFRS' ||
        fwOverrideRaw === 'MANAGEMENT'
          ? fwOverrideRaw
          : null;

      const ifrs18Raw = url.searchParams.get('ifrs18_preview');
      const ifrs18PreviewOverride: boolean | null =
        ifrs18Raw === '1' || ifrs18Raw === 'true'
          ? true
          : ifrs18Raw === '0' || ifrs18Raw === 'false'
          ? false
          : null;

      const periodDaysParam = Number(url.searchParams.get('period_days') || 0);
      const periodDaysOverride =
        Number.isFinite(periodDaysParam) && periodDaysParam > 0 && periodDaysParam <= 732
          ? Math.trunc(periodDaysParam)
          : null;

      const [meta, coa, policiesRes, rulesRes] = await Promise.all([
        loadEntityBranchMetadata(env.DB, businessId),
        ensureBusinessCoa(env.DB, businessId),
        env.DB.prepare(
          `SELECT * FROM entity_accounting_policies
           WHERE business_id = ?
           ORDER BY effective_from DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM reporting_policy_rules
           WHERE business_id = ?
           ORDER BY effective_from DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
      ]);

      const entityScope = reportingEntityScope(ctx);
      const requestedEntityId = cleanText(url.searchParams.get('legal_entity_id'), 64);
      const effectiveEntityId = requestedEntityId || (entityScope.restricted ? entityScope.entityIds[0] || null : null);
      const defaultEntityId = meta.defaultEntity ? String(meta.defaultEntity.id) : null;
      let activeEntityId = effectiveEntityId || defaultEntityId || businessId;
      let activeEntityName = 'Primary Entity';

      if (effectiveEntityId) {
        assertReportingEntityAccess(ctx, effectiveEntityId);
        const found = meta.entities.find((e) => String(e.id) === effectiveEntityId);
        if (!found) {
          throw new GuardError(404, 'ENTITY_NOT_FOUND', 'Legal entity not found for this business.');
        }
        activeEntityId = String(found.id);
        activeEntityName = String(found.legal_name || 'Legal Entity');
      } else if (meta.defaultEntity) {
        activeEntityId = String(meta.defaultEntity.id);
        activeEntityName = String(meta.defaultEntity.legal_name || 'Primary Entity');
      }

      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const requestedBranchId = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'reports.view', requestedBranchId || undefined);
      if (requestedBranchId && !meta.branches.some((b) => String(b.id) === requestedBranchId)) {
        throw new GuardError(404, 'BRANCH_NOT_FOUND', 'Branch not found for this business.');
      }

      const branchEntityId = requestedBranchId
        ? String(meta.branches.find((b) => String(b.id) === requestedBranchId)?.legal_entity_id || '') || null
        : null;
      if (effectiveEntityId && branchEntityId && effectiveEntityId !== branchEntityId) {
        throw new GuardError(403, 'FORBIDDEN', 'The requested legal entity is outside the selected branch.');
      }
      if (!effectiveEntityId && branchEntityId) {
        activeEntityId = branchEntityId;
        const branchEntity = meta.entities.find((e) => String(e.id) === branchEntityId);
        activeEntityName = String(branchEntity?.legal_name || 'Legal Entity');
      }

      const entityCount = meta.entities.length;
      const queryOptsBase = {
        businessId,
        legalEntityId: requestedEntityId ? activeEntityId : entityCount > 1 ? activeEntityId : null,
        defaultEntityId,
        entityCount,
        branchId: requestedBranchId,
      };

      const [
        currPeriodBal,
        compPeriodBal,
        currCumBal,
        priorCurrCumBal,
        compCumBal,
        priorCompCumBal,
        currCashFlows,
        compCashFlows,
        notesRes,
      ] = await Promise.all([
        queryBalancesAggregated(env.DB, {
          ...queryOptsBase,
          fromPeriodYm: actualFrom,
          toPeriodYm: actualTo,
        }),
        queryBalancesAggregated(env.DB, {
          ...queryOptsBase,
          fromPeriodYm: compFromYm,
          toPeriodYm: compToYm,
        }),
        queryBalancesAggregated(env.DB, {
          ...queryOptsBase,
          fromPeriodYm: null,
          toPeriodYm: actualTo,
        }),
        queryBalancesAggregated(env.DB, {
          ...queryOptsBase,
          fromPeriodYm: null,
          toPeriodYm: priorToCurrYm,
        }),
        queryBalancesAggregated(env.DB, {
          ...queryOptsBase,
          fromPeriodYm: null,
          toPeriodYm: compToYm,
        }),
        queryBalancesAggregated(env.DB, {
          ...queryOptsBase,
          fromPeriodYm: null,
          toPeriodYm: priorToCompYm,
        }),
        queryDirectCashCounterparts(env.DB, {
          businessId,
          fromPeriodYm: actualFrom,
          toPeriodYm: actualTo,
          legalEntityId: queryOptsBase.legalEntityId,
          defaultEntityId,
          branchId: requestedBranchId,
        }),
        queryDirectCashCounterparts(env.DB, {
          businessId,
          fromPeriodYm: compFromYm,
          toPeriodYm: compToYm,
          legalEntityId: queryOptsBase.legalEntityId,
          defaultEntityId,
          branchId: requestedBranchId,
        }),
        env.DB.prepare(
          `SELECT * FROM entity_note_disclosures
           WHERE business_id = ? AND legal_entity_id = ? AND period_ym = ?
           LIMIT 50`
        )
          .bind(businessId, activeEntityId, actualTo)
          .all<EntityNoteDisclosureRecord>()
          .catch(() => ({ results: [] as EntityNoteDisclosureRecord[] })),
      ]);

      const entityPolicies = (policiesRes.results || []).filter(
        (row) => String(row.legal_entity_id || '') === activeEntityId
      );
      const entityRules = (rulesRes.results || []).filter(
        (row) => !row.legal_entity_id || String(row.legal_entity_id) === activeEntityId
      );

      const report = buildReportingPackage({
        business_id: businessId,
        legal_entity_id: activeEntityId,
        legal_entity_name: activeEntityName,
        branch_id: requestedBranchId,
        from_period_ym: actualFrom,
        to_period_ym: actualTo,
        compare_from_period_ym: compFromYm,
        compare_to_period_ym: compToYm,
        compare_mode: compareMode,
        coa: coa as unknown as Partial<CoaAccount>[],
        policies: entityPolicies.map(mapPolicyRow),
        rules: entityRules.map(mapRuleRow),
        note_disclosures: notesRes.results || [],
        current_period_balances: currPeriodBal,
        comparative_period_balances: compPeriodBal,
        current_cumulative_balances: currCumBal,
        prior_to_current_cumulative_balances: priorCurrCumBal,
        comparative_cumulative_balances: compCumBal,
        prior_to_comparative_cumulative_balances: priorCompCumBal,
        current_cash_flows: currCashFlows,
        comparative_cash_flows: compCashFlows,
        framework_override: frameworkOverride,
        ifrs18_preview_override: ifrs18PreviewOverride,
        period_days_override: periodDaysOverride,
      });

      const visibleEntities = requestedBranchId || entityScope.restricted
        ? meta.entities.filter((entity) => String(entity.id) === activeEntityId)
        : meta.entities;
      const visibleBranches = requestedBranchId
        ? meta.branches.filter((branch) => String(branch.id) === requestedBranchId)
        : entityScope.restricted
        ? meta.branches.filter((branch) => String(branch.legal_entity_id || '') === activeEntityId)
        : meta.branches;

      return jsonResponse({
        ok: true,
        max_range_months: MAX_REPORTING_RANGE_MONTHS,
        entities: visibleEntities,
        branches: visibleBranches,
        policies: entityPolicies.map(mapPolicyRow),
        rules: entityRules.map(mapRuleRow),
        report,
      });
    });

    // 6. GET /api/v2/reporting/drilldown
    router.get('/api/v2/reporting/drilldown', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const rawCodes = (url.searchParams.get('account_codes') || url.searchParams.get('account_code') || '').trim();
      const codes = Array.from(
        new Set(
          rawCodes
            .split(',')
            .map((c) => c.trim())
            .filter((c) => /^[a-zA-Z0-9_-]{1,16}$/.test(c))
        )
      ).slice(0, 30);

      if (codes.length === 0) {
        throw new GuardError(400, 'INVALID_ACCOUNT_CODES', 'At least one valid account_code is required.');
      }

      const defaultYm = periodYmFromDate();
      const fromPeriodYm = normalizePeriodYm(url.searchParams.get('from_period_ym'), defaultYm);
      const toPeriodYm = normalizePeriodYm(url.searchParams.get('to_period_ym'), fromPeriodYm);
      const cumulativeMode = url.searchParams.get('cumulative') === '1';

      const requestedEntityId = cleanText(url.searchParams.get('legal_entity_id'), 64);
      const requestedBranchId = cleanText(url.searchParams.get('branch_id'), 64);
      const limit = Math.max(1, Math.min(100, Math.trunc(Number(url.searchParams.get('limit') || 50))));
      const offset = Math.max(0, Math.trunc(Number(url.searchParams.get('offset') || 0)));

      const meta = await loadEntityBranchMetadata(env.DB, businessId);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, requestedBranchId);
      const scopedBranchId = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'reports.view', scopedBranchId || undefined);
      const defaultEntityId = meta.defaultEntity ? String(meta.defaultEntity.id) : null;

      const entityScope = reportingEntityScope(ctx);
      const effectiveEntityId = requestedEntityId || (entityScope.restricted ? entityScope.entityIds[0] || null : null);
      if (effectiveEntityId) {
        assertReportingEntityAccess(ctx, effectiveEntityId);
        const found = meta.entities.find((e) => String(e.id) === effectiveEntityId);
        if (!found) {
          throw new GuardError(404, 'ENTITY_NOT_FOUND', 'Legal entity not found.');
        }
      }
      const branchEntityId = scopedBranchId
        ? String(meta.branches.find((b) => String(b.id) === scopedBranchId)?.legal_entity_id || '')
        : '';
      if (effectiveEntityId && branchEntityId) {
        if (branchEntityId !== effectiveEntityId) {
          throw new GuardError(403, 'FORBIDDEN', 'The requested legal entity is outside the selected branch.');
        }
      }
      if (scopedBranchId && !meta.branches.some((b) => String(b.id) === scopedBranchId)) {
        throw new GuardError(404, 'BRANCH_NOT_FOUND', 'Branch not found.');
      }

      const placeholders = codes.map(() => '?').join(', ');
      const where: string[] = ['jl.business_id = ?', `jl.account_code IN (${placeholders})`];
      const binds: Array<string | number> = [businessId, ...codes];

      if (!cumulativeMode) {
        where.push('je.period_ym >= ?');
        binds.push(fromPeriodYm);
      }
      where.push('je.period_ym <= ?');
      binds.push(toPeriodYm);

      if (requestedEntityId) {
        if (defaultEntityId && requestedEntityId === defaultEntityId) {
          where.push('(je.legal_entity_id = ? OR je.legal_entity_id IS NULL)');
          binds.push(requestedEntityId);
        } else {
          where.push('je.legal_entity_id = ?');
          binds.push(requestedEntityId);
        }
      }
      if (scopedBranchId) {
        where.push('jl.branch_id = ?');
        binds.push(scopedBranchId);
      }
      const resolvedEntityId = effectiveEntityId || branchEntityId || null;
      if (resolvedEntityId) {
        where.push('je.legal_entity_id = ?');
        binds.push(resolvedEntityId);
      }

      const rowsRes = await env.DB.prepare(
        `SELECT jl.id AS line_id,
                jl.journal_id,
                jl.account_code,
                coa.name AS account_name,
                jl.branch_id,
                CASE
                  WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0
                  THEN COALESCE(jl.debit_minor, 0)
                  ELSE CAST(ROUND(COALESCE(jl.debit_kes, 0) * 100) AS INTEGER)
                END AS debit_minor,
                CASE
                  WHEN COALESCE(jl.debit_minor, 0) != 0 OR COALESCE(jl.credit_minor, 0) != 0
                  THEN COALESCE(jl.credit_minor, 0)
                  ELSE CAST(ROUND(COALESCE(jl.credit_kes, 0) * 100) AS INTEGER)
                END AS credit_minor,
                jl.line_memo,
                je.entry_date,
                je.period_ym,
                je.source_type,
                je.source_id,
                je.memo AS journal_memo,
                je.entry_kind,
                je.legal_entity_id
         FROM journal_lines jl
         INNER JOIN journal_entries je
           ON je.id = jl.journal_id AND je.business_id = jl.business_id
         LEFT JOIN coa_accounts coa
           ON coa.business_id = jl.business_id AND coa.account_code = jl.account_code
         WHERE ${where.join(' AND ')}
         ORDER BY je.entry_date DESC, je.created_at DESC, jl.id ASC
         LIMIT ? OFFSET ?`
      )
        .bind(...binds, limit, offset)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] }));

      return jsonResponse({
        ok: true,
        account_codes: codes,
        from_period_ym: fromPeriodYm,
        to_period_ym: toPeriodYm,
        cumulative: cumulativeMode,
        rows: rowsRes.results || [],
        limit,
        offset,
      });
    });
  },
};
