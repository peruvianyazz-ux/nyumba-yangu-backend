import {
  buildAbcAllocationJournalInput,
  buildCostCentreAllocationJournalInput,
  buildJobCostJournalInput,
  buildSegmentReportWithEliminations,
  buildStandardVarianceJournalInput,
  buildTransferPricingJournalInputs,
  computeAbcPoolAllocations,
  computeProfitabilityReport,
  computeStandardCostVariances,
  computeTransferPricingAmounts,
  normalizePeriodYmCost,
  resolveEffectiveCostRule,
  summarizeJobCosting,
  type AbcTargetType,
  type CostAccountingRuleRecord,
  type CostCentreRecord,
  type CostCentreType,
  type CostJobEntryRecord,
  type CostJobRecord,
  type GlTotalsMinor,
  type JobEntryType,
  type JobStatus,
  type SegmentInputRow,
  type TransferPricingMethod,
  type TransferPricingPolicyRecord,
  type VerificationStatus,
} from '../../../src/shared/costAccounting/engine.ts';
import {
  JournalPostingError,
  prepareJournalPosting,
  type AccountingPeriodRecord,
} from '../../../src/shared/accounting/posting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { loadBusinessCoaWithRoles } from '../accounting/coa.ts';
import { buildPostingD1Statements, ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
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
      ? val.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)
      : '';
  return raw || `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

function toInt(val: unknown, fallback = 0): number {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function toNullableInt(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function assertBranchBelongsToBusiness(ctx: BusinessContext, branchId: unknown): string {
  return resolveTenantBranchId(ctx, branchId);
}

function assertResourceBranch(authorizedBranchId: string, resourceBranchId: unknown, resourceName: string): void {
  const storedBranchId = typeof resourceBranchId === 'string' && resourceBranchId.trim() ? resourceBranchId.trim() : 'main';
  if (storedBranchId !== authorizedBranchId) {
    throw new GuardError(403, 'FORBIDDEN', `${resourceName} belongs to a different branch.`);
  }
}

async function assertCostAccountingSkuBranch(db: Env['DB'], businessId: string, skuId: string | null, branchId: string): Promise<void> {
  if (!skuId) return;
  const row = await db.prepare('SELECT branch_id FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1')
    .bind(businessId, skuId).first<{ branch_id: string | null }>();
  if (row) assertResourceBranch(branchId, row.branch_id, 'SKU');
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

function requireIdempotencyKey(request: Request, body: Record<string, unknown>): string {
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
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ result_json: string }>()
    .catch(() => null);
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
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

function mapRuleRow(r: Record<string, unknown>): CostAccountingRuleRecord {
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    rule_code: String(r.rule_code || ''),
    rule_value_text:
      r.rule_value_text !== null && r.rule_value_text !== undefined
        ? String(r.rule_value_text)
        : null,
    rule_value_bps:
      r.rule_value_bps !== null && r.rule_value_bps !== undefined
        ? toInt(r.rule_value_bps)
        : null,
    rule_value_minor:
      r.rule_value_minor !== null && r.rule_value_minor !== undefined
        ? toInt(r.rule_value_minor)
        : null,
    effective_from: String(r.effective_from || '2024-01-01'),
    effective_to: r.effective_to ? String(r.effective_to) : null,
    verification_status:
      String(r.verification_status || 'NEEDS_VERIFICATION') === 'VERIFIED'
        ? 'VERIFIED'
        : 'NEEDS_VERIFICATION',
    description: r.description ? String(r.description) : null,
  };
}

function mapCostCentreRow(r: Record<string, unknown>): CostCentreRecord {
  const ctype = String(r.centre_type || 'PROFIT').toUpperCase();
  const validType: CostCentreType =
    ctype === 'COST' || ctype === 'REVENUE' || ctype === 'INVESTMENT' || ctype === 'SERVICE'
      ? ctype
      : 'PROFIT';
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    legal_entity_id: String(r.legal_entity_id || ''),
    branch_id: String(r.branch_id || 'main'),
    department_id: r.department_id ? String(r.department_id) : null,
    code: String(r.code || ''),
    name: String(r.name || ''),
    centre_type: validType,
    manager_staff_id: r.manager_staff_id ? String(r.manager_staff_id) : null,
    overhead_account_code: String(r.overhead_account_code || '5238'),
    active: Number(r.active ?? 1) !== 0,
  };
}

function mapJobRow(r: Record<string, unknown>): CostJobRecord {
  const rawStatus = String(r.status || 'ACTIVE').toUpperCase();
  const status: JobStatus =
    rawStatus === 'PLANNED' ||
    rawStatus === 'ON_HOLD' ||
    rawStatus === 'COMPLETED' ||
    rawStatus === 'CLOSED'
      ? rawStatus
      : 'ACTIVE';
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    legal_entity_id: String(r.legal_entity_id || ''),
    branch_id: String(r.branch_id || 'main'),
    cost_centre_id: r.cost_centre_id ? String(r.cost_centre_id) : null,
    job_code: String(r.job_code || ''),
    name: String(r.name || ''),
    customer_id: r.customer_id ? String(r.customer_id) : null,
    status,
    contract_price_minor: toInt(r.contract_price_minor),
    budget_material_minor: toInt(r.budget_material_minor),
    budget_labour_minor: toInt(r.budget_labour_minor),
    budget_overhead_minor: toInt(r.budget_overhead_minor),
    wip_account_code: String(r.wip_account_code || '1345'),
    cogs_account_code: String(r.cogs_account_code || '5010'),
    revenue_account_code: String(r.revenue_account_code || '4020'),
    start_date: String(r.start_date || ''),
    end_date: r.end_date ? String(r.end_date) : null,
  };
}

function mapTpPolicyRow(r: Record<string, unknown>): TransferPricingPolicyRecord {
  const m = String(r.method || 'COST_PLUS_MARKUP').toUpperCase();
  const method: TransferPricingMethod =
    m === 'COST' || m === 'MARKET_PRICE' || m === 'NEGOTIATED' ? m : 'COST_PLUS_MARKUP';
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    code: String(r.code || ''),
    name: String(r.name || ''),
    method,
    markup_bps: toInt(r.markup_bps),
    effective_from: String(r.effective_from || '2024-01-01'),
    effective_to: r.effective_to ? String(r.effective_to) : null,
    verification_status:
      String(r.verification_status || 'NEEDS_VERIFICATION') === 'VERIFIED'
        ? 'VERIFIED'
        : 'NEEDS_VERIFICATION',
  };
}

async function fetchGlTotals(
  db: Env['DB'],
  businessId: string,
  periodYm: string,
  excludeInternalTransfers = true
): Promise<GlTotalsMinor> {
  const row = await db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN ca.account_type = 'REVENUE' AND (? = 0 OR jl.account_code != '4190')
          THEN (CASE WHEN jl.credit_minor > 0 OR jl.debit_minor > 0 THEN jl.credit_minor - jl.debit_minor
                     ELSE CAST(ROUND((jl.credit_kes - jl.debit_kes) * 100) AS INTEGER) END)
          ELSE 0 END), 0) AS revenue_minor,
        COALESCE(SUM(CASE WHEN ca.account_type = 'EXPENSE' AND COALESCE(ca.subtype, '') = 'cogs' AND (? = 0 OR jl.account_code != '5090')
          THEN (CASE WHEN jl.debit_minor > 0 OR jl.credit_minor > 0 THEN jl.debit_minor - jl.credit_minor
                     ELSE CAST(ROUND((jl.debit_kes - jl.credit_kes) * 100) AS INTEGER) END)
          ELSE 0 END), 0) AS cogs_minor,
        COALESCE(SUM(CASE WHEN ca.account_type = 'EXPENSE' AND COALESCE(ca.subtype, '') != 'cogs' AND (? = 0 OR jl.account_code != '5090')
          THEN (CASE WHEN jl.debit_minor > 0 OR jl.credit_minor > 0 THEN jl.debit_minor - jl.credit_minor
                     ELSE CAST(ROUND((jl.debit_kes - jl.credit_kes) * 100) AS INTEGER) END)
          ELSE 0 END), 0) AS opex_minor,
        COALESCE(SUM(CASE WHEN jl.debit_minor > 0 OR jl.credit_minor > 0 THEN jl.debit_minor ELSE CAST(ROUND(jl.debit_kes * 100) AS INTEGER) END), 0) AS total_debit_minor,
        COALESCE(SUM(CASE WHEN jl.debit_minor > 0 OR jl.credit_minor > 0 THEN jl.credit_minor ELSE CAST(ROUND(jl.credit_kes * 100) AS INTEGER) END), 0) AS total_credit_minor
       FROM journal_lines jl
       JOIN coa_accounts ca
         ON ca.business_id = jl.business_id AND ca.account_code = jl.account_code
       WHERE jl.business_id = ? AND jl.period_ym = ?`
    )
    .bind(
      excludeInternalTransfers ? 1 : 0,
      excludeInternalTransfers ? 1 : 0,
      excludeInternalTransfers ? 1 : 0,
      businessId,
      periodYm
    )
    .first<Record<string, unknown>>()
    .catch(() => null);

  const revenue = toInt(row?.revenue_minor);
  const cogs = toInt(row?.cogs_minor);
  const opex = toInt(row?.opex_minor);
  return {
    revenue_minor: revenue,
    cogs_minor: cogs,
    opex_minor: opex,
    net_profit_minor: revenue - cogs - opex,
    total_debit_minor: toInt(row?.total_debit_minor),
    total_credit_minor: toInt(row?.total_credit_minor),
  };
}

export const costAccountingModule: WorkerModule = {
  name: 'cost-accounting',
  register(router) {
    // 1. Meta: branches, departments, cost centres, COA, effective-dated rules, transfer policies
    router.get('/api/v2/cost-accounting/meta', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const metaScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      if (metaScope !== '__consolidated__') {
        throw new GuardError(403, 'CONSOLIDATED_SCOPE_REQUIRED', 'Cost accounting metadata requires business, entity, or organisation scope.');
      }

      const [branchesRes, deptsRes, centresRes, rulesRes, policiesRes, coa] = await Promise.all([
        env.DB.prepare(
          `SELECT id, code, name, is_default, legal_entity_id
           FROM branches
           WHERE business_id = ? AND active = 1
           ORDER BY is_default DESC, name ASC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT id, branch_id, code, name
           FROM departments
           WHERE business_id = ? AND active = 1
           ORDER BY name ASC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM cost_centres
           WHERE business_id = ?
           ORDER BY code ASC
           LIMIT 200`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM cost_accounting_rules
           WHERE business_id = ?
           ORDER BY rule_code ASC, effective_from DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM transfer_pricing_policies
           WHERE business_id = ?
           ORDER BY code ASC, effective_from DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        ensureBusinessCoa(env.DB, businessId),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branches: branchesRes.results || [],
        departments: deptsRes.results || [],
        cost_centres: (centresRes.results || []).map(mapCostCentreRow),
        rules: (rulesRes.results || []).map(mapRuleRow),
        transfer_policies: (policiesRes.results || []).map(mapTpPolicyRow),
        coa: coa.map((c) => ({
          account_code: c.account_code,
          name: c.name,
          account_type: c.account_type,
          subtype: c.subtype || null,
          active: c.active,
          is_postable: c.is_postable,
        })),
      });
    });

    // 2. Upsert effective-dated cost accounting & regulatory rule
    router.post('/api/v2/cost-accounting/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      if (resolveConsolidatedOrBranchScope(ctx, null) !== '__consolidated__') {
        throw new GuardError(403, 'CONSOLIDATED_SCOPE_REQUIRED', 'Cost accounting rules require business, entity, or organisation scope.');
      }
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleCode = cleanText(body.rule_code, 80);
      if (!ruleCode) {
        throw new GuardError(400, 'INVALID_RULE', 'rule_code is required.');
      }
      const effectiveFrom = cleanText(body.effective_from, 10) || new Date().toISOString().slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus: VerificationStatus =
        String(body.verification_status || '').toUpperCase() === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';
      const ruleId = cleanId(body.id, 'car');
      const existingRule = await env.DB.prepare('SELECT business_id FROM cost_accounting_rules WHERE id = ? LIMIT 1')
        .bind(ruleId).first<{ business_id: string }>();
      if (existingRule && existingRule.business_id !== businessId) {
        throw new GuardError(404, 'RULE_NOT_FOUND', 'Cost accounting rule not found.');
      }
      const nowIso = new Date().toISOString();

      const ruleRecord: CostAccountingRuleRecord = {
        id: ruleId,
        business_id: businessId,
        legal_entity_id: cleanText(body.legal_entity_id, 64),
        rule_code: ruleCode,
        rule_value_text: cleanText(body.rule_value_text, 120),
        rule_value_bps: toNullableInt(body.rule_value_bps),
        rule_value_minor: toNullableInt(body.rule_value_minor),
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        description: cleanText(body.description, 300),
      };

      const payload = { ok: true, rule: ruleRecord };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO cost_accounting_rules (
            id, business_id, legal_entity_id, rule_code, rule_value_text,
            rule_value_bps, rule_value_minor, effective_from, effective_to,
            verification_status, description, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            rule_value_text = excluded.rule_value_text,
            rule_value_bps = excluded.rule_value_bps,
            rule_value_minor = excluded.rule_value_minor,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            description = excluded.description,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          ruleId,
          businessId,
          ruleRecord.legal_entity_id,
          ruleCode,
          ruleRecord.rule_value_text,
          ruleRecord.rule_value_bps,
          ruleRecord.rule_value_minor,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          ruleRecord.description,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'cost_accounting_rules',
          ruleId,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload, 201);
    });

    // 3. Create / update Cost Centre
    router.post('/api/v2/cost-accounting/cost-centres', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const code = cleanText(body.code, 32);
      const name = cleanText(body.name, 120);
      if (!code || !name) {
        throw new GuardError(400, 'INVALID_COST_CENTRE', 'code and name are required.');
      }

      const rawType = String(body.centre_type || 'PROFIT').toUpperCase();
      const centreType: CostCentreType =
        rawType === 'COST' ||
        rawType === 'REVENUE' ||
        rawType === 'INVESTMENT' ||
        rawType === 'SERVICE'
          ? rawType
          : 'PROFIT';
      const ccId = cleanId(body.id, 'cc');
      const legalEntityId =
        cleanText(body.legal_entity_id, 64) ||
        ctx.branch_legal_entity_map[branchId] ||
        ctx.legal_entity_id;
      const departmentId = cleanText(body.department_id, 64);
      if (departmentId) {
        const department = await env.DB.prepare('SELECT branch_id FROM departments WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, departmentId).first<{ branch_id: string | null }>();
        if (!department) throw new GuardError(404, 'DEPARTMENT_NOT_FOUND', 'Department not found.');
        if (department.branch_id) assertResourceBranch(branchId, department.branch_id, 'Department');
      }
      const existingCentre = await env.DB.prepare('SELECT branch_id FROM cost_centres WHERE business_id = ? AND code = ? LIMIT 1')
        .bind(businessId, code.toUpperCase()).first<{ branch_id: string }>();
      if (existingCentre) assertResourceBranch(branchId, existingCentre.branch_id, 'Existing cost centre');
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      const managerStaffId = cleanText(body.manager_staff_id, 64);
      const overheadAccount = cleanText(body.overhead_account_code, 16) || '5238';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const nowIso = new Date().toISOString();

      const costCentre: CostCentreRecord = {
        id: ccId,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        department_id: departmentId,
        code: code.toUpperCase(),
        name,
        centre_type: centreType,
        manager_staff_id: managerStaffId,
        overhead_account_code: overheadAccount,
        active: Boolean(active),
      };

      const payload = { ok: true, cost_centre: costCentre };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO cost_centres (
            id, business_id, legal_entity_id, branch_id, department_id, code, name,
            centre_type, manager_staff_id, overhead_account_code, active,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, code) DO UPDATE SET
            branch_id = excluded.branch_id,
            department_id = excluded.department_id,
            name = excluded.name,
            centre_type = excluded.centre_type,
            manager_staff_id = excluded.manager_staff_id,
            overhead_account_code = excluded.overhead_account_code,
            active = excluded.active,
            updated_at = excluded.updated_at`
        ).bind(
          ccId,
          businessId,
          legalEntityId,
          branchId,
          departmentId,
          costCentre.code,
          name,
          centreType,
          managerStaffId,
          overheadAccount,
          active,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'cost_centres', ccId, payload, nowIso),
      ]);

      return jsonResponse(payload, 201);
    });

    // 4. Cost Centre Overhead Reallocation (posts balanced journal via erpAccounting + posting.ts)
    router.post('/api/v2/cost-accounting/cost-centres/allocate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const fromId = cleanText(body.from_cost_centre_id, 64);
      const toId = cleanText(body.to_cost_centre_id, 64);
      const amountMinor = toInt(body.amount_minor);
      if (!fromId || !toId || fromId === toId || amountMinor <= 0) {
        throw new GuardError(
          400,
          'INVALID_ALLOCATION',
          'Distinct from_cost_centre_id, to_cost_centre_id, and positive amount_minor are required.'
        );
      }

      const [fromRow, toRow] = await Promise.all([
        env.DB.prepare('SELECT * FROM cost_centres WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, fromId)
          .first<Record<string, unknown>>(),
        env.DB.prepare('SELECT * FROM cost_centres WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, toId)
          .first<Record<string, unknown>>(),
      ]);

      if (!fromRow || !toRow) {
        throw new GuardError(404, 'COST_CENTRE_NOT_FOUND', 'Source or destination cost centre not found.');
      }
      assertResourceBranch(branchId, fromRow.branch_id, 'Source cost centre');
      assertResourceBranch(branchId, toRow.branch_id, 'Destination cost centre');
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const periodYm = periodYmFromDate(entryDate);
      const basis = cleanText(body.basis, 48) || 'DIRECT_HOURS';
      const allocationBps = Math.max(0, Math.min(10_000, toInt(body.allocation_bps, 0)));
      const allocId = cleanId(body.id, 'cca');
      const nowIso = new Date().toISOString();

      try {
        const journalInput = buildCostCentreAllocationJournalInput({
          business_id: businessId,
          legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
          branch_id: branchId,
          entry_date: entryDate,
          allocation_id: allocId,
          from_cost_centre_id: String(fromRow.code || fromId),
          to_cost_centre_id: String(toRow.code || toId),
          from_account_code:
            cleanText(body.from_account_code, 16) || String(fromRow.overhead_account_code || '5238'),
          to_account_code:
            cleanText(body.to_account_code, 16) || String(toRow.overhead_account_code || '5238'),
          amount_minor: amountMinor,
          memo:
            cleanText(body.memo, 180) ||
            `Cost centre reallocation ${String(fromRow.code)} -> ${String(toRow.code)} (${basis})`,
          created_by: ctx.staff_id || ctx.uid,
        });

        const payload = {
          ok: true,
          allocation: {
            id: allocId,
            business_id: businessId,
            branch_id: branchId,
            from_cost_centre_id: fromId,
            to_cost_centre_id: toId,
            period_ym: periodYm,
            basis,
            allocation_bps: allocationBps,
            amount_minor: amountMinor,
            journal_id: journalInput.id,
          },
        };

        const insertAllocStmt = env.DB.prepare(
          `INSERT INTO cost_centre_allocations (
            id, business_id, branch_id, from_cost_centre_id, to_cost_centre_id,
            period_ym, basis, allocation_bps, amount_minor, journal_id,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          allocId,
          businessId,
          branchId,
          fromId,
          toId,
          periodYm,
          basis,
          allocationBps,
          amountMinor,
          journalInput.id!,
          idempotencyKey,
          ctx.staff_id || ctx.uid,
          nowIso
        );

        await postJournal(env.DB, journalInput, idempotencyKey, {
          extraStatements: [
            insertAllocStmt,
            buildIdempotencyStmt(
              env.DB,
              businessId,
              idempotencyKey,
              'cost_centre_allocations',
              allocId,
              payload,
              nowIso
            ),
          ],
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        if (err instanceof JournalPostingError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }
    });

    // 5. Multi-dimensional Profitability & GL Reconciliation (Branch, Dept, Cost Centre, Product, Service, Employee, Customer, Supplier, Segment)
    router.get('/api/v2/cost-accounting/profitability', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = normalizePeriodYmCost(url.searchParams.get('period_ym'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      if (branchScope !== '__consolidated__') {
        throw new GuardError(403, 'CONSOLIDATED_SCOPE_REQUIRED', 'Profitability reporting requires business, entity, or organisation scope until all source ledgers can be branch-filtered.');
      }
      const datePrefix = `${periodYm}%`;

      const [
        glTotals,
        rulesRes,
        branchesAggRes,
        ccRes,
        ccAllocRes,
        deptsRes,
        payrollDeptRes,
        productAggRes,
        serviceAggRes,
        employeeSalesRes,
        payrollEmpRes,
        customerAggRes,
        supplierRestockRes,
        supplierBillRes,
        tpRes,
      ] = await Promise.all([
        fetchGlTotals(env.DB, businessId, periodYm, true),
        env.DB.prepare(
          `SELECT * FROM cost_accounting_rules
           WHERE business_id = ?
           ORDER BY rule_code ASC, effective_from DESC
           LIMIT 50`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        // Branch profitability from GL journal lines joined to COA + branches
        env.DB.prepare(
          `SELECT
            COALESCE(NULLIF(jl.branch_id, ''), 'main') AS branch_id,
            COALESCE(MAX(b.name), COALESCE(NULLIF(jl.branch_id, ''), 'Main Branch')) AS branch_name,
            COALESCE(MAX(b.code), 'MAIN') AS branch_code,
            COALESCE(SUM(CASE WHEN ca.account_type = 'REVENUE' AND jl.account_code != '4190'
              THEN (CASE WHEN jl.credit_minor > 0 OR jl.debit_minor > 0 THEN jl.credit_minor - jl.debit_minor
                         ELSE CAST(ROUND((jl.credit_kes - jl.debit_kes) * 100) AS INTEGER) END)
              ELSE 0 END), 0) AS revenue_minor,
            COALESCE(SUM(CASE WHEN ca.account_type = 'EXPENSE' AND COALESCE(ca.subtype, '') = 'cogs' AND jl.account_code != '5090'
              THEN (CASE WHEN jl.debit_minor > 0 OR jl.credit_minor > 0 THEN jl.debit_minor - jl.credit_minor
                         ELSE CAST(ROUND((jl.debit_kes - jl.credit_kes) * 100) AS INTEGER) END)
              ELSE 0 END), 0) AS cogs_minor,
            COALESCE(SUM(CASE WHEN ca.account_type = 'EXPENSE' AND COALESCE(ca.subtype, '') != 'cogs' AND jl.account_code != '5090'
              THEN (CASE WHEN jl.debit_minor > 0 OR jl.credit_minor > 0 THEN jl.debit_minor - jl.credit_minor
                         ELSE CAST(ROUND((jl.debit_kes - jl.credit_kes) * 100) AS INTEGER) END)
              ELSE 0 END), 0) AS opex_minor,
            COALESCE(SUM(CASE WHEN jl.account_code = '4190'
              THEN (CASE WHEN jl.credit_minor > 0 OR jl.debit_minor > 0 THEN jl.credit_minor - jl.debit_minor
                         ELSE CAST(ROUND((jl.credit_kes - jl.debit_kes) * 100) AS INTEGER) END)
              ELSE 0 END), 0) AS internal_rev_minor,
            COALESCE(SUM(CASE WHEN jl.account_code = '5090'
              THEN (CASE WHEN jl.debit_minor > 0 OR jl.credit_minor > 0 THEN jl.debit_minor - jl.credit_minor
                         ELSE CAST(ROUND((jl.debit_kes - jl.credit_kes) * 100) AS INTEGER) END)
              ELSE 0 END), 0) AS internal_cost_minor,
            COUNT(DISTINCT jl.journal_id) AS tx_count
           FROM journal_lines jl
           JOIN coa_accounts ca ON ca.business_id = jl.business_id AND ca.account_code = jl.account_code
           LEFT JOIN branches b ON b.business_id = jl.business_id AND b.id = jl.branch_id
           WHERE jl.business_id = ? AND jl.period_ym = ?
           GROUP BY COALESCE(NULLIF(jl.branch_id, ''), 'main')
           LIMIT 100`
        )
          .bind(businessId, periodYm)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM cost_centres WHERE business_id = ? AND active = 1 ORDER BY code ASC LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM cost_centre_allocations
           WHERE business_id = ? AND period_ym = ?
           ORDER BY created_at DESC
           LIMIT 200`
        )
          .bind(businessId, periodYm)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT id, branch_id, code, name FROM departments WHERE business_id = ? AND active = 1 LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT department,
                  COALESCE(SUM(employer_total_cost_minor), 0) AS payroll_cost_minor,
                  COUNT(*) AS headcount
           FROM payroll_payslips
           WHERE business_id = ? AND period_ym = ?
           GROUP BY department
           LIMIT 100`
        )
          .bind(businessId, periodYm)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        // Product profitability (non-service SKUs)
        env.DB.prepare(
          `SELECT
            vsl.sku_id AS key_id,
            MAX(vsl.sku_name) AS label,
            MAX(COALESCE(sku.category, 'Retail')) AS sublabel,
            COALESCE(SUM(CASE WHEN vs.rcpt_ty_cd = 'R' THEN -vsl.total_minor ELSE vsl.total_minor END), 0) AS revenue_minor,
            COALESCE(SUM(CASE WHEN vs.rcpt_ty_cd = 'R' THEN -CAST(ROUND(vsl.qty * vsl.cost_price_minor) AS INTEGER)
                              ELSE CAST(ROUND(vsl.qty * vsl.cost_price_minor) AS INTEGER) END), 0) AS cogs_minor,
            COALESCE(SUM(CASE WHEN vs.rcpt_ty_cd = 'R' THEN -CAST(ROUND(vsl.qty * 1000) AS INTEGER)
                              ELSE CAST(ROUND(vsl.qty * 1000) AS INTEGER) END), 0) AS units_milli,
            COUNT(DISTINCT vs.id) AS tx_count
           FROM vendor_sale_lines vsl
           JOIN vendor_sales vs ON vs.business_id = vsl.business_id AND vs.id = vsl.sale_id
           LEFT JOIN vendor_skus sku ON sku.business_id = vsl.business_id AND sku.id = vsl.sku_id
           WHERE vsl.business_id = ?
             AND vsl.deleted_at IS NULL
             AND vs.deleted_at IS NULL
             AND vs.sale_date LIKE ?
             AND COALESCE(sku.item_mode, 'product') != 'service'
           GROUP BY vsl.sku_id
           ORDER BY revenue_minor DESC
           LIMIT 150`
        )
          .bind(businessId, datePrefix)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        // Service profitability (service SKUs)
        env.DB.prepare(
          `SELECT
            vsl.sku_id AS key_id,
            MAX(vsl.sku_name) AS label,
            MAX(COALESCE(sku.category, 'Service')) AS sublabel,
            COALESCE(SUM(CASE WHEN vs.rcpt_ty_cd = 'R' THEN -vsl.total_minor ELSE vsl.total_minor END), 0) AS revenue_minor,
            COALESCE(SUM(CASE WHEN vs.rcpt_ty_cd = 'R' THEN -CAST(ROUND(vsl.qty * vsl.cost_price_minor) AS INTEGER)
                              ELSE CAST(ROUND(vsl.qty * vsl.cost_price_minor) AS INTEGER) END), 0) AS cogs_minor,
            COALESCE(SUM(CASE WHEN vs.rcpt_ty_cd = 'R' THEN -CAST(ROUND(vsl.qty * 1000) AS INTEGER)
                              ELSE CAST(ROUND(vsl.qty * 1000) AS INTEGER) END), 0) AS units_milli,
            COUNT(DISTINCT vs.id) AS tx_count
           FROM vendor_sale_lines vsl
           JOIN vendor_sales vs ON vs.business_id = vsl.business_id AND vs.id = vsl.sale_id
           JOIN vendor_skus sku ON sku.business_id = vsl.business_id AND sku.id = vsl.sku_id
           WHERE vsl.business_id = ?
             AND vsl.deleted_at IS NULL
             AND vs.deleted_at IS NULL
             AND vs.sale_date LIKE ?
             AND sku.item_mode = 'service'
           GROUP BY vsl.sku_id
           ORDER BY revenue_minor DESC
           LIMIT 150`
        )
          .bind(businessId, datePrefix)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        // Employee POS sales & gross profit
        env.DB.prepare(
          `SELECT
            COALESCE(NULLIF(cashier_id, ''), NULLIF(cashier_name, ''), 'owner') AS emp_key,
            COALESCE(MAX(NULLIF(cashier_name, '')), 'Owner / Counter') AS emp_name,
            COALESCE(SUM(CASE WHEN rcpt_ty_cd = 'R' THEN -total_minor ELSE total_minor END), 0) AS revenue_minor,
            COALESCE(SUM(CASE WHEN rcpt_ty_cd = 'R' THEN -(total_minor - profit_minor) ELSE (total_minor - profit_minor) END), 0) AS cogs_minor,
            COUNT(*) AS tx_count
           FROM vendor_sales
           WHERE business_id = ? AND deleted_at IS NULL AND sale_date LIKE ?
           GROUP BY COALESCE(NULLIF(cashier_id, ''), NULLIF(cashier_name, ''), 'owner')
           LIMIT 100`
        )
          .bind(businessId, datePrefix)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        // Employee payroll costs
        env.DB.prepare(
          `SELECT employee_id, employee_name, department, employer_total_cost_minor
           FROM payroll_payslips
           WHERE business_id = ? AND period_ym = ?
           LIMIT 150`
        )
          .bind(businessId, periodYm)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        // Customer profitability (POS + AR invoices)
        env.DB.prepare(
          `SELECT
            COALESCE(NULLIF(customer_phone, ''), NULLIF(customer_name, ''), 'walk-in') AS cust_key,
            COALESCE(MAX(NULLIF(customer_name, '')), 'Walk-in Retail Customers') AS cust_name,
            MAX(customer_phone) AS sublabel,
            COALESCE(SUM(CASE WHEN rcpt_ty_cd = 'R' THEN -total_minor ELSE total_minor END), 0) AS revenue_minor,
            COALESCE(SUM(CASE WHEN rcpt_ty_cd = 'R' THEN -(total_minor - profit_minor) ELSE (total_minor - profit_minor) END), 0) AS cogs_minor,
            COUNT(*) AS tx_count
           FROM vendor_sales
           WHERE business_id = ? AND deleted_at IS NULL AND sale_date LIKE ?
           GROUP BY COALESCE(NULLIF(customer_phone, ''), NULLIF(customer_name, ''), 'walk-in')
           ORDER BY revenue_minor DESC
           LIMIT 150`
        )
          .bind(businessId, datePrefix)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        // Supplier spend & restocks
        env.DB.prepare(
          `SELECT
            COALESCE(NULLIF(supplier, ''), 'Direct Cash Purchase') AS sup_key,
            COALESCE(SUM(total_cost_minor - input_vat_amount_minor), 0) AS net_spend_minor,
            COALESCE(SUM(total_cost_minor), 0) AS gross_spend_minor,
            COUNT(*) AS tx_count
           FROM vendor_restocks
           WHERE business_id = ? AND deleted_at IS NULL AND restock_date LIKE ?
           GROUP BY COALESCE(NULLIF(supplier, ''), 'Direct Cash Purchase')
           ORDER BY net_spend_minor DESC
           LIMIT 120`
        )
          .bind(businessId, datePrefix)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        // Supplier AP bills
        env.DB.prepare(
          `SELECT
            COALESCE(MAX(s.name), b.supplier_id) AS sup_name,
            COALESCE(SUM(b.subtotal_minor), 0) AS net_bill_minor,
            COUNT(*) AS tx_count
           FROM ap_bills b
           LEFT JOIN ap_suppliers s ON s.business_id = b.business_id AND s.id = b.supplier_id
           WHERE b.business_id = ? AND b.bill_date LIKE ? AND b.status != 'VOID'
           GROUP BY b.supplier_id
           LIMIT 120`
        )
          .bind(businessId, datePrefix)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM branch_transfer_pricings
           WHERE business_id = ? AND period_ym = ?
           ORDER BY entry_date DESC, created_at DESC
           LIMIT 100`
        )
          .bind(businessId, periodYm)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
      ]);

      const rules = (rulesRes.results || []).map(mapRuleRow);
      const segThresholdRule = resolveEffectiveCostRule(
        rules,
        'SEGMENT_MATERIALITY_THRESHOLD_BPS',
        `${periodYm}-28`
      );
      const materialityBps = segThresholdRule?.rule_value_bps ?? 1000;

      // Branch report
      const branchRowsRaw = (branchesAggRes.results || []).map((r) => ({
        key: String(r.branch_id || 'main'),
        label: String(r.branch_name || r.branch_id || 'Main Branch'),
        sublabel: String(r.branch_code || 'MAIN'),
        branch_id: String(r.branch_id || 'main'),
        revenue_minor: toInt(r.revenue_minor),
        cogs_minor: toInt(r.cogs_minor),
        direct_cost_minor: toInt(r.cogs_minor) + toInt(r.opex_minor),
        allocated_overhead_minor: 0,
        tx_count: toInt(r.tx_count),
      }));
      const branchReport = computeProfitabilityReport({
        dimension: 'BRANCH',
        rows: branchRowsRaw,
        gl: glTotals,
      });

      // Cost Centre reallocation net delta per cost centre
      const allocList = ccAllocRes.results || [];
      const allocNetByCc = new Map<string, number>();
      for (const a of allocList) {
        const amt = toInt(a.amount_minor);
        const fromCc = String(a.from_cost_centre_id || '');
        const toCc = String(a.to_cost_centre_id || '');
        allocNetByCc.set(fromCc, (allocNetByCc.get(fromCc) || 0) - amt);
        allocNetByCc.set(toCc, (allocNetByCc.get(toCc) || 0) + amt);
      }
      const centres = (ccRes.results || []).map(mapCostCentreRow);
      const costCentreReport = computeProfitabilityReport({
        dimension: 'COST_CENTRE',
        rows: [
          ...centres.map((cc) => ({
            key: cc.id,
            label: `${cc.code} · ${cc.name}`,
            sublabel: `${cc.centre_type} · Branch ${cc.branch_id} · Explicit allocations only`,
            branch_id: cc.branch_id,
            // Do not invent revenue/COGS shares when journal lines are not tagged to this centre.
            revenue_minor: 0,
            cogs_minor: 0,
            direct_cost_minor: 0,
            allocated_overhead_minor: allocNetByCc.get(cc.id) || 0,
            tx_count: 0,
          })),
          {
            key: 'unallocated_gl_activity',
            label: 'Unallocated / not dimension-tagged',
            sublabel: 'GL activity not assigned to a cost centre',
            branch_id: 'unallocated',
            revenue_minor: glTotals.revenue_minor,
            cogs_minor: glTotals.cogs_minor,
            direct_cost_minor: glTotals.cogs_minor + glTotals.opex_minor,
            allocated_overhead_minor: 0,
            tx_count: branchRowsRaw.reduce((sum, row) => sum + row.tx_count, 0),
          },
        ],
        gl: glTotals,
      });

      // Department report (combines defined departments + payroll cost by department)
      const payrollByDept = new Map<string, { cost: number; count: number }>();
      for (const p of payrollDeptRes.results || []) {
        const deptName = String(p.department || 'Operations');
        payrollByDept.set(deptName.toLowerCase(), {
          cost: toInt(p.payroll_cost_minor),
          count: toInt(p.headcount),
        });
      }
      const deptRows = (deptsRes.results || []).map((d) => {
        const dName = String(d.name || 'Department');
        const pay = payrollByDept.get(dName.toLowerCase()) || { cost: 0, count: 0 };
        return {
          key: String(d.id),
          label: dName,
          sublabel: `${String(d.code || '')} · Payroll ${pay.count} staff · ${pay.cost} minor units · GL activity unallocated`,
          branch_id: String(d.branch_id || 'main'),
          // Payroll is shown as context, not treated as a GL allocation without matching dimension tags.
          revenue_minor: 0,
          cogs_minor: 0,
          direct_cost_minor: 0,
          allocated_overhead_minor: 0,
          tx_count: pay.count,
        };
      });
      if (deptRows.length === 0 && payrollDeptRes.results) {
        for (const p of payrollDeptRes.results) {
          const dName = String(p.department || 'Operations');
          deptRows.push({
            key: dName,
            label: dName,
            sublabel: `${toInt(p.headcount)} staff · Payroll ${toInt(p.payroll_cost_minor)} minor units · GL activity unallocated`,
            branch_id: 'main',
            revenue_minor: 0,
            cogs_minor: 0,
            direct_cost_minor: 0,
            allocated_overhead_minor: 0,
            tx_count: toInt(p.headcount),
          });
        }
      }
      deptRows.push({
        key: 'unallocated_gl_activity',
        label: 'Unallocated / not dimension-tagged',
        sublabel: 'GL revenue, COGS and operating costs not assigned to a department',
        branch_id: 'unallocated',
        revenue_minor: glTotals.revenue_minor,
        cogs_minor: glTotals.cogs_minor,
        direct_cost_minor: glTotals.cogs_minor + glTotals.opex_minor,
        allocated_overhead_minor: 0,
        tx_count: branchRowsRaw.reduce((sum, row) => sum + row.tx_count, 0),
      });
      const departmentReport = computeProfitabilityReport({
        dimension: 'DEPARTMENT',
        rows: deptRows,
        gl: glTotals,
      });

      // Product & Service reports
      const productReport = computeProfitabilityReport({
        dimension: 'PRODUCT',
        rows: (productAggRes.results || []).map((r) => ({
          key: String(r.key_id || ''),
          label: String(r.label || r.key_id || 'SKU'),
          sublabel: r.sublabel ? String(r.sublabel) : null,
          revenue_minor: toInt(r.revenue_minor),
          cogs_minor: toInt(r.cogs_minor),
          direct_cost_minor: toInt(r.cogs_minor),
          units_sold_milli: toInt(r.units_milli),
          tx_count: toInt(r.tx_count),
        })),
        gl: glTotals,
      });

      const serviceReport = computeProfitabilityReport({
        dimension: 'SERVICE',
        rows: (serviceAggRes.results || []).map((r) => ({
          key: String(r.key_id || ''),
          label: String(r.label || r.key_id || 'Service'),
          sublabel: r.sublabel ? String(r.sublabel) : null,
          revenue_minor: toInt(r.revenue_minor),
          cogs_minor: toInt(r.cogs_minor),
          direct_cost_minor: toInt(r.cogs_minor),
          units_sold_milli: toInt(r.units_milli),
          tx_count: toInt(r.tx_count),
        })),
        gl: glTotals,
      });

      // Employee profitability (POS margin vs payroll employer cost)
      const empMap = new Map<
        string,
        {
          key: string;
          label: string;
          sublabel: string | null;
          revenue_minor: number;
          cogs_minor: number;
          payroll_cost_minor: number;
          tx_count: number;
        }
      >();
      for (const s of employeeSalesRes.results || []) {
        const key = String(s.emp_key || 'owner');
        empMap.set(key, {
          key,
          label: String(s.emp_name || key),
          sublabel: 'POS Cashier',
          revenue_minor: toInt(s.revenue_minor),
          cogs_minor: toInt(s.cogs_minor),
          payroll_cost_minor: 0,
          tx_count: toInt(s.tx_count),
        });
      }
      for (const p of payrollEmpRes.results || []) {
        const empId = String(p.employee_id || '');
        const empName = String(p.employee_name || empId);
        const existing =
          empMap.get(empId) ||
          Array.from(empMap.values()).find(
            (e) => e.label.toLowerCase() === empName.toLowerCase()
          );
        if (existing) {
          existing.payroll_cost_minor += toInt(p.employer_total_cost_minor);
          existing.sublabel = String(p.department || existing.sublabel || '');
        } else {
          empMap.set(empId, {
            key: empId,
            label: empName,
            sublabel: String(p.department || 'Staff'),
            revenue_minor: 0,
            cogs_minor: 0,
            payroll_cost_minor: toInt(p.employer_total_cost_minor),
            tx_count: 0,
          });
        }
      }
      const employeeReport = computeProfitabilityReport({
        dimension: 'EMPLOYEE',
        rows: Array.from(empMap.values()).map((e) => ({
          key: e.key,
          label: e.label,
          sublabel: e.sublabel,
          revenue_minor: e.revenue_minor,
          cogs_minor: e.cogs_minor,
          direct_cost_minor: e.cogs_minor + e.payroll_cost_minor,
          tx_count: e.tx_count,
        })),
        gl: glTotals,
      });

      // Customer profitability
      const customerReport = computeProfitabilityReport({
        dimension: 'CUSTOMER',
        rows: (customerAggRes.results || []).map((c) => ({
          key: String(c.cust_key || 'walk-in'),
          label: String(c.cust_name || 'Walk-in'),
          sublabel: c.sublabel ? String(c.sublabel) : null,
          revenue_minor: toInt(c.revenue_minor),
          cogs_minor: toInt(c.cogs_minor),
          direct_cost_minor: toInt(c.cogs_minor),
          tx_count: toInt(c.tx_count),
        })),
        gl: glTotals,
      });

      // Supplier profitability / procurement spend concentration
      const supplierMap = new Map<
        string,
        { key: string; label: string; spend_minor: number; tx_count: number }
      >();
      for (const s of supplierRestockRes.results || []) {
        const label = String(s.sup_key || 'Direct Cash');
        supplierMap.set(label.toLowerCase(), {
          key: label,
          label,
          spend_minor: toInt(s.net_spend_minor),
          tx_count: toInt(s.tx_count),
        });
      }
      for (const b of supplierBillRes.results || []) {
        const label = String(b.sup_name || 'Supplier');
        const prev = supplierMap.get(label.toLowerCase());
        if (prev) {
          prev.spend_minor += toInt(b.net_bill_minor);
          prev.tx_count += toInt(b.tx_count);
        } else {
          supplierMap.set(label.toLowerCase(), {
            key: label,
            label,
            spend_minor: toInt(b.net_bill_minor),
            tx_count: toInt(b.tx_count),
          });
        }
      }
      const supplierReport = computeProfitabilityReport({
        dimension: 'SUPPLIER',
        rows: Array.from(supplierMap.values()).map((s) => ({
          key: s.key,
          label: s.label,
          sublabel: 'Net Procurement / COGS Spend',
          revenue_minor: 0,
          cogs_minor: s.spend_minor,
          direct_cost_minor: s.spend_minor,
          tx_count: s.tx_count,
        })),
        gl: glTotals,
      });

      // Segment reporting with inter-branch transfer eliminations
      const segmentInputs: SegmentInputRow[] = (branchesAggRes.results || []).map((b) => ({
        segment_id: String(b.branch_id || 'main'),
        segment_name: String(b.branch_name || b.branch_id || 'Main Branch'),
        external_revenue_minor: toInt(b.revenue_minor),
        internal_transfer_revenue_minor: toInt(b.internal_rev_minor),
        external_cogs_minor: toInt(b.cogs_minor),
        internal_transfer_cost_minor: toInt(b.internal_cost_minor),
        opex_minor: toInt(b.opex_minor),
        assets_minor: 0,
      }));
      const segmentReport = buildSegmentReportWithEliminations({
        segments: segmentInputs,
        gl: glTotals,
        materialityThresholdBps: materialityBps,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        gl_totals: glTotals,
        reports: {
          branch: branchReport,
          department: departmentReport,
          cost_centre: costCentreReport,
          product: productReport,
          service: serviceReport,
          employee: employeeReport,
          customer: customerReport,
          supplier: supplierReport,
        },
        cost_centre_allocations: allocList,
        segment_report: segmentReport,
        transfers: tpRes.results || [],
      });
    });

    // 6. Job & Project Costing
    router.get('/api/v2/cost-accounting/jobs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const jobIdFilter = cleanText(url.searchParams.get('job_id'), 64);

      const [jobsRes, entriesRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM cost_jobs WHERE business_id = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'} ORDER BY updated_at DESC LIMIT 100`
        )
          .bind(...(branchScope === '__consolidated__' ? [businessId] : [businessId, branchScope]))
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        jobIdFilter
          ? env.DB.prepare(
              `SELECT * FROM cost_job_entries
               WHERE business_id = ? AND job_id = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}
               ORDER BY entry_date DESC, created_at DESC
               LIMIT 200`
            )
              .bind(...(branchScope === '__consolidated__' ? [businessId, jobIdFilter] : [businessId, jobIdFilter, branchScope]))
              .all<Record<string, unknown>>()
              .catch(() => ({ results: [] }))
          : env.DB.prepare(
              `SELECT * FROM cost_job_entries
               WHERE business_id = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}
               ORDER BY entry_date DESC, created_at DESC
               LIMIT 250`
            )
              .bind(...(branchScope === '__consolidated__' ? [businessId] : [businessId, branchScope]))
              .all<Record<string, unknown>>()
              .catch(() => ({ results: [] })),
      ]);

      const jobs = (jobsRes.results || []).map(mapJobRow);
      const entries: CostJobEntryRecord[] = (entriesRes.results || []).map((e) => ({
        id: String(e.id || ''),
        job_id: String(e.job_id || ''),
        entry_type: String(e.entry_type || 'MATERIAL') as JobEntryType,
        entry_date: String(e.entry_date || ''),
        period_ym: String(e.period_ym || ''),
        qty_milli: toInt(e.qty_milli, 1000),
        unit_cost_minor: toInt(e.unit_cost_minor),
        amount_minor: toInt(e.amount_minor),
        description: String(e.description || ''),
        journal_id: e.journal_id ? String(e.journal_id) : null,
      }));

      const summaries = jobs.map((job) => summarizeJobCosting(job, entries));
      return jsonResponse({
        ok: true,
        business_id: businessId,
        jobs: summaries,
        entries,
      });
    });

    router.post('/api/v2/cost-accounting/jobs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const jobCode = cleanText(body.job_code, 32);
      const name = cleanText(body.name, 140);
      if (!jobCode || !name) {
        throw new GuardError(400, 'INVALID_JOB', 'job_code and name are required.');
      }
      const jobId = cleanId(body.id, 'job');
      const nowIso = new Date().toISOString();
      const rawStatus = String(body.status || 'ACTIVE').toUpperCase();
      const status: JobStatus =
        rawStatus === 'PLANNED' ||
        rawStatus === 'ON_HOLD' ||
        rawStatus === 'COMPLETED' ||
        rawStatus === 'CLOSED'
          ? rawStatus
          : 'ACTIVE';
      const legalEntityId =
        cleanText(body.legal_entity_id, 64) ||
        ctx.branch_legal_entity_map[branchId] ||
        ctx.legal_entity_id;

      const existingJob = await env.DB.prepare('SELECT branch_id FROM cost_jobs WHERE business_id = ? AND job_code = ? LIMIT 1')
        .bind(businessId, jobCode.toUpperCase()).first<{ branch_id: string }>();
      if (existingJob) assertResourceBranch(branchId, existingJob.branch_id, 'Existing cost job');
      const customerId = cleanText(body.customer_id, 64);
      if (customerId) {
        const customer = await env.DB.prepare('SELECT branch_id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, customerId).first<{ branch_id: string | null }>();
        if (!customer) throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
        assertResourceBranch(branchId, customer.branch_id, 'Customer');
      }
      const costCentreId = cleanText(body.cost_centre_id, 64);
      if (costCentreId) {
        const costCentre = await env.DB.prepare('SELECT branch_id FROM cost_centres WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, costCentreId).first<{ branch_id: string }>();
        if (!costCentre) throw new GuardError(404, 'COST_CENTRE_NOT_FOUND', 'Cost centre not found.');
        assertResourceBranch(branchId, costCentre.branch_id, 'Cost centre');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const jobRecord: CostJobRecord = {
        id: jobId,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        cost_centre_id: costCentreId,
        job_code: jobCode.toUpperCase(),
        name,
        customer_id: customerId,
        status,
        contract_price_minor: Math.max(0, toInt(body.contract_price_minor)),
        budget_material_minor: Math.max(0, toInt(body.budget_material_minor)),
        budget_labour_minor: Math.max(0, toInt(body.budget_labour_minor)),
        budget_overhead_minor: Math.max(0, toInt(body.budget_overhead_minor)),
        wip_account_code: cleanText(body.wip_account_code, 16) || '1345',
        cogs_account_code: cleanText(body.cogs_account_code, 16) || '5010',
        revenue_account_code: cleanText(body.revenue_account_code, 16) || '4020',
        start_date: cleanText(body.start_date, 10) || nowIso.slice(0, 10),
        end_date: cleanText(body.end_date, 10),
      };

      const payload = { ok: true, job: jobRecord };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO cost_jobs (
            id, business_id, legal_entity_id, branch_id, cost_centre_id, job_code, name,
            customer_id, status, contract_price_minor, budget_material_minor,
            budget_labour_minor, budget_overhead_minor, wip_account_code,
            cogs_account_code, revenue_account_code, start_date, end_date,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, job_code) DO UPDATE SET
            name = excluded.name,
            cost_centre_id = excluded.cost_centre_id,
            customer_id = excluded.customer_id,
            status = excluded.status,
            contract_price_minor = excluded.contract_price_minor,
            budget_material_minor = excluded.budget_material_minor,
            budget_labour_minor = excluded.budget_labour_minor,
            budget_overhead_minor = excluded.budget_overhead_minor,
            end_date = excluded.end_date,
            updated_at = excluded.updated_at`
        ).bind(
          jobId,
          businessId,
          legalEntityId,
          branchId,
          jobRecord.cost_centre_id,
          jobRecord.job_code,
          name,
          jobRecord.customer_id,
          status,
          jobRecord.contract_price_minor,
          jobRecord.budget_material_minor,
          jobRecord.budget_labour_minor,
          jobRecord.budget_overhead_minor,
          jobRecord.wip_account_code,
          jobRecord.cogs_account_code,
          jobRecord.revenue_account_code,
          jobRecord.start_date,
          jobRecord.end_date,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'cost_jobs', jobId, payload, nowIso),
      ]);

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/cost-accounting/jobs/:id/entries', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const jobId = String(params.id || '').trim();
      const idempotencyKey = requireIdempotencyKey(request, body);

      const jobRow = await env.DB.prepare(
        'SELECT * FROM cost_jobs WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, jobId)
        .first<Record<string, unknown>>();
      if (!jobRow) {
        throw new GuardError(404, 'JOB_NOT_FOUND', `Job ${jobId} not found.`);
      }
      const job = mapJobRow(jobRow);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id || job.branch_id);
      assertResourceBranch(branchId, job.branch_id, 'Cost job');
      requirePermission(ctx, 'ledger.post', branchId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const rawType = String(body.entry_type || 'MATERIAL').toUpperCase();
      if (
        !['MATERIAL', 'LABOUR', 'OVERHEAD', 'SUBCONTRACT', 'REVENUE', 'WIP_CLOSE'].includes(rawType)
      ) {
        throw new GuardError(400, 'INVALID_ENTRY_TYPE', 'Unsupported job entry_type.');
      }
      const entryType = rawType as JobEntryType;
      const qtyMilli = Math.max(1, toInt(body.qty_milli, 1000));
      const unitCostMinor = Math.max(0, toInt(body.unit_cost_minor, 0));
      const amountMinor = toInt(body.amount_minor) || Math.round((qtyMilli * unitCostMinor) / 1000);
      if (amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'Job entry amount_minor must be positive.');
      }

      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const periodYm = periodYmFromDate(entryDate);
      const description =
        cleanText(body.description, 200) || `${entryType} posting for ${job.job_code}`;
      const entryId = cleanId(body.id, 'cje');
      const nowIso = new Date().toISOString();

      try {
        const journalInput = buildJobCostJournalInput({
          business_id: businessId,
          legal_entity_id: job.legal_entity_id,
          branch_id: branchId,
          job_id: job.id,
          job_code: job.job_code,
          entry_id: entryId,
          entry_type: entryType,
          entry_date: entryDate,
          amount_minor: amountMinor,
          wip_account_code: job.wip_account_code,
          cogs_account_code: job.cogs_account_code,
          revenue_account_code: job.revenue_account_code,
          counterpart_account_code: cleanText(body.counterpart_account_code, 16) || undefined,
          memo: `Job ${job.job_code} · ${description}`,
          created_by: ctx.staff_id || ctx.uid,
        });

        const payload = {
          ok: true,
          entry: {
            id: entryId,
            job_id: job.id,
            entry_type: entryType,
            entry_date: entryDate,
            period_ym: periodYm,
            qty_milli: qtyMilli,
            unit_cost_minor: unitCostMinor,
            amount_minor: amountMinor,
            description,
            journal_id: journalInput.id,
          },
        };

        const insertEntryStmt = env.DB.prepare(
          `INSERT INTO cost_job_entries (
            id, business_id, branch_id, job_id, entry_type, entry_date, period_ym,
            qty_milli, unit_cost_minor, amount_minor, description, journal_id,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          entryId,
          businessId,
          branchId,
          job.id,
          entryType,
          entryDate,
          periodYm,
          qtyMilli,
          unitCostMinor,
          amountMinor,
          description,
          journalInput.id!,
          idempotencyKey,
          ctx.staff_id || ctx.uid,
          nowIso
        );

        const touchJobStmt = env.DB.prepare(
          `UPDATE cost_jobs SET updated_at = ? WHERE business_id = ? AND id = ?`
        ).bind(nowIso, businessId, job.id);

        await postJournal(env.DB, journalInput, idempotencyKey, {
          extraStatements: [
            insertEntryStmt,
            touchJobStmt,
            buildIdempotencyStmt(
              env.DB,
              businessId,
              idempotencyKey,
              'cost_job_entries',
              entryId,
              payload,
              nowIso
            ),
          ],
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        if (err instanceof JournalPostingError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }
    });

    // 7. Activity-Based Costing (ABC)
    router.get('/api/v2/cost-accounting/abc', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = normalizePeriodYmCost(url.searchParams.get('period_ym'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const [poolsRes, allocsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM abc_activity_pools
           WHERE business_id = ? AND period_ym = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}
           ORDER BY code ASC
           LIMIT 100`
        )
          .bind(...(branchScope === '__consolidated__' ? [businessId, periodYm] : [businessId, periodYm, branchScope]))
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM abc_allocations
           WHERE business_id = ? AND period_ym = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}
           ORDER BY created_at DESC
           LIMIT 250`
        )
          .bind(...(branchScope === '__consolidated__' ? [businessId, periodYm] : [businessId, periodYm, branchScope]))
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        pools: poolsRes.results || [],
        allocations: allocsRes.results || [],
      });
    });

    router.post('/api/v2/cost-accounting/abc/pools', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const code = cleanText(body.code, 32);
      const name = cleanText(body.name, 120);
      const driverName = cleanText(body.driver_name, 80);
      if (!code || !name || !driverName) {
        throw new GuardError(400, 'INVALID_ABC_POOL', 'code, name, and driver_name are required.');
      }

      const poolId = cleanId(body.id, 'abcp');
      const periodYm = normalizePeriodYmCost(cleanText(body.period_ym, 7));
      const poolCostMinor = Math.max(0, toInt(body.pool_cost_minor));
      const totalDriverMilli = Math.max(0, toInt(body.total_driver_qty_milli));
      const overheadAcct = cleanText(body.overhead_account_code, 16) || '5238';
      const nowIso = new Date().toISOString();

      const existingPool = await env.DB.prepare('SELECT branch_id FROM abc_activity_pools WHERE business_id = ? AND code = ? AND period_ym = ? LIMIT 1')
        .bind(businessId, code.toUpperCase(), periodYm).first<{ branch_id: string }>();
      if (existingPool) assertResourceBranch(branchId, existingPool.branch_id, 'Existing ABC pool');
      const poolCostCentreId = cleanText(body.cost_centre_id, 64);
      if (poolCostCentreId) {
        const costCentre = await env.DB.prepare('SELECT branch_id FROM cost_centres WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, poolCostCentreId).first<{ branch_id: string }>();
        if (!costCentre) throw new GuardError(404, 'COST_CENTRE_NOT_FOUND', 'Cost centre not found.');
        assertResourceBranch(branchId, costCentre.branch_id, 'Cost centre');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const pool = {
        id: poolId,
        business_id: businessId,
        branch_id: branchId,
        cost_centre_id: poolCostCentreId,
        code: code.toUpperCase(),
        name,
        driver_name: driverName,
        driver_unit: cleanText(body.driver_unit, 24) || 'units',
        pool_cost_minor: poolCostMinor,
        total_driver_qty_milli: totalDriverMilli,
        overhead_account_code: overheadAcct,
        period_ym: periodYm,
        active: 1,
      };

      const payload = { ok: true, pool };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO abc_activity_pools (
            id, business_id, branch_id, cost_centre_id, code, name, driver_name, driver_unit,
            pool_cost_minor, total_driver_qty_milli, overhead_account_code, period_ym, active,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(business_id, code, period_ym) DO UPDATE SET
            name = excluded.name,
            driver_name = excluded.driver_name,
            driver_unit = excluded.driver_unit,
            pool_cost_minor = excluded.pool_cost_minor,
            total_driver_qty_milli = excluded.total_driver_qty_milli,
            overhead_account_code = excluded.overhead_account_code,
            updated_at = excluded.updated_at`
        ).bind(
          poolId,
          businessId,
          branchId,
          pool.cost_centre_id,
          pool.code,
          name,
          driverName,
          pool.driver_unit,
          poolCostMinor,
          totalDriverMilli,
          overheadAcct,
          periodYm,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'abc_activity_pools', poolId, payload, nowIso),
      ]);

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/cost-accounting/abc/allocate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const poolId = cleanText(body.pool_id, 64);
      if (!poolId) {
        throw new GuardError(400, 'INVALID_ABC_ALLOCATION', 'pool_id is required.');
      }

      const poolRow = await env.DB.prepare(
        'SELECT * FROM abc_activity_pools WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, poolId)
        .first<Record<string, unknown>>();
      if (!poolRow) {
        throw new GuardError(404, 'ABC_POOL_NOT_FOUND', `ABC pool ${poolId} not found.`);
      }

      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id || poolRow.branch_id);
      assertResourceBranch(branchId, poolRow.branch_id, 'ABC activity pool');
      requirePermission(ctx, 'ledger.post', branchId);
      const poolCostCentreId = cleanText(poolRow.cost_centre_id, 64);
      if (poolCostCentreId) {
        const costCentre = await env.DB.prepare('SELECT branch_id FROM cost_centres WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, poolCostCentreId).first<{ branch_id: string }>();
        if (!costCentre) throw new GuardError(404, 'COST_CENTRE_NOT_FOUND', 'ABC pool cost centre not found.');
        assertResourceBranch(branchId, costCentre.branch_id, 'ABC pool cost centre');
      }
      const rawTargets = Array.isArray(body.targets) ? body.targets : [];
      if (rawTargets.length === 0 || rawTargets.length > 50) {
        throw new GuardError(400, 'INVALID_TARGETS', 'Provide 1 to 50 allocation targets.');
      }

      const validTargetTypes = new Set(['PRODUCT', 'SERVICE', 'JOB', 'CUSTOMER', 'DEPARTMENT']);
      const targets = rawTargets.map((t) => {
        const rec = (t || {}) as Record<string, unknown>;
        const tt = String(rec.target_type || 'PRODUCT').toUpperCase();
        return {
          target_type: (validTargetTypes.has(tt) ? tt : 'PRODUCT') as AbcTargetType,
          target_id: cleanText(rec.target_id, 64) || 'unknown',
          target_name: cleanText(rec.target_name, 120) || 'Unnamed Target',
          driver_qty_milli: Math.max(0, toInt(rec.driver_qty_milli)),
        };
      });

      const targetIdsByType = {
        JOB: [...new Set(targets.filter((t) => t.target_type === 'JOB').map((t) => t.target_id))],
        PRODUCT: [...new Set(targets.filter((t) => t.target_type === 'PRODUCT').map((t) => t.target_id))],
        CUSTOMER: [...new Set(targets.filter((t) => t.target_type === 'CUSTOMER').map((t) => t.target_id))],
        DEPARTMENT: [...new Set(targets.filter((t) => t.target_type === 'DEPARTMENT').map((t) => t.target_id))],
      };
      const loadTargetRows = async <T>(
        table: string,
        ids: string[]
      ): Promise<T[]> => {
        if (ids.length === 0) return [];
        const placeholders = ids.map(() => '?').join(', ');
        const res = await env.DB.prepare(
          `SELECT id, branch_id FROM ${table} WHERE business_id = ? AND id IN (${placeholders})`
        ).bind(businessId, ...ids).all<T>();
        return res.results || [];
      };
      const [jobRows, productRows, customerRows, departmentRows] = await Promise.all([
        loadTargetRows<{ id: string; branch_id: string }>('cost_jobs', targetIdsByType.JOB),
        loadTargetRows<{ id: string; branch_id: string | null }>('vendor_skus', targetIdsByType.PRODUCT),
        loadTargetRows<{ id: string; branch_id: string | null }>('ar_customers', targetIdsByType.CUSTOMER),
        loadTargetRows<{ id: string; branch_id: string | null }>('departments', targetIdsByType.DEPARTMENT),
      ]);
      const jobsById = new Map(jobRows.map((row) => [row.id, row]));
      const productsById = new Map(productRows.map((row) => [row.id, row]));
      const customersById = new Map(customerRows.map((row) => [row.id, row]));
      const departmentsById = new Map(departmentRows.map((row) => [row.id, row]));

      for (const target of targets) {
        if (target.target_type === 'JOB') {
          const job = jobsById.get(target.target_id);
          if (!job) throw new GuardError(404, 'JOB_NOT_FOUND', 'ABC allocation job target not found.');
          assertResourceBranch(branchId, job.branch_id, 'ABC allocation job target');
        } else if (target.target_type === 'PRODUCT') {
          const product = productsById.get(target.target_id);
          if (product) assertResourceBranch(branchId, product.branch_id, 'SKU');
        } else if (target.target_type === 'CUSTOMER') {
          const customer = customersById.get(target.target_id);
          if (!customer) throw new GuardError(404, 'CUSTOMER_NOT_FOUND', 'ABC allocation customer target not found.');
          assertResourceBranch(branchId, customer.branch_id, 'ABC allocation customer target');
        } else if (target.target_type === 'DEPARTMENT') {
          const department = departmentsById.get(target.target_id);
          if (!department) throw new GuardError(404, 'DEPARTMENT_NOT_FOUND', 'ABC allocation department target not found.');
          if (department.branch_id) assertResourceBranch(branchId, department.branch_id, 'ABC allocation department target');
        }
      }

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const poolCostMinor =
        body.pool_cost_minor !== undefined
          ? Math.max(0, toInt(body.pool_cost_minor))
          : toInt(poolRow.pool_cost_minor);
      const evaluation = computeAbcPoolAllocations({
        pool_cost_minor: poolCostMinor,
        targets,
      });
      if (evaluation.total_allocated_minor <= 0) {
        throw new GuardError(
          400,
          'ZERO_ALLOCATION',
          'Pool cost and driver quantities must result in a positive allocation.'
        );
      }

      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const periodYm = String(poolRow.period_ym || periodYmFromDate(entryDate));
      const nowIso = new Date().toISOString();

      try {
        const journalInput = buildAbcAllocationJournalInput({
          business_id: businessId,
          legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
          branch_id: branchId,
          pool_id: poolId,
          pool_code: String(poolRow.code || poolId),
          entry_date: entryDate,
          source_overhead_account_code: String(poolRow.overhead_account_code || '5238'),
          target_expense_account_code: cleanText(body.target_expense_account_code, 16) || '5010',
          allocations: evaluation.allocations,
          created_by: ctx.staff_id || ctx.uid,
        });

        const insertStmts: D1Statement[] = evaluation.allocations.map((a, idx) => {
          const allocId = cleanId(undefined, 'abca');
          const lineKey = `${idempotencyKey}:${idx}`;
          return env.DB.prepare(
            `INSERT INTO abc_allocations (
              id, business_id, branch_id, pool_id, target_type, target_id, target_name,
              period_ym, driver_qty_milli, allocated_minor, journal_id,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            allocId,
            businessId,
            branchId,
            poolId,
            a.target_type,
            a.target_id,
            a.target_name,
            periodYm,
            a.driver_qty_milli,
            a.allocated_minor,
            journalInput.id!,
            lineKey,
            ctx.staff_id || ctx.uid,
            nowIso
          );
        });

        const updatePoolStmt = env.DB.prepare(
          `UPDATE abc_activity_pools
           SET total_driver_qty_milli = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(evaluation.total_driver_qty_milli, nowIso, businessId, poolId);

        const payload = {
          ok: true,
          pool_id: poolId,
          journal_id: journalInput.id,
          evaluation,
        };

        await postJournal(env.DB, journalInput, idempotencyKey, {
          extraStatements: [
            ...insertStmts,
            updatePoolStmt,
            buildIdempotencyStmt(
              env.DB,
              businessId,
              idempotencyKey,
              'abc_allocations',
              poolId,
              payload,
              nowIso
            ),
          ],
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        if (err instanceof JournalPostingError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }
    });

    // 8. Standard Cost Cards & 8-Way Variance Analysis
    router.get('/api/v2/cost-accounting/standard-costs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = normalizePeriodYmCost(url.searchParams.get('period_ym'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const [cardsRes, varsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM standard_cost_cards
           WHERE business_id = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}
           ORDER BY sku_name ASC, effective_from DESC
           LIMIT 150`
        )
          .bind(...(branchScope === '__consolidated__' ? [businessId] : [businessId, branchScope]))
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM standard_cost_variances
           WHERE business_id = ? AND period_ym = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}
           ORDER BY created_at DESC
           LIMIT 150`
        )
          .bind(...(branchScope === '__consolidated__' ? [businessId, periodYm] : [businessId, periodYm, branchScope]))
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        cards: cardsRes.results || [],
        variances: varsRes.results || [],
      });
    });

    router.post('/api/v2/cost-accounting/standard-costs/cards', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const skuId = cleanText(body.sku_id, 64);
      const skuName = cleanText(body.sku_name, 140);
      if (!skuId || !skuName) {
        throw new GuardError(400, 'INVALID_CARD', 'sku_id and sku_name are required.');
      }

      await assertCostAccountingSkuBranch(env.DB, businessId, skuId, branchId);
      const cardId = cleanId(body.id, 'scc');
      const nowIso = new Date().toISOString();
      const effectiveFrom = cleanText(body.effective_from, 10) || nowIso.slice(0, 10);

      const existingCard = await env.DB.prepare('SELECT business_id, branch_id FROM standard_cost_cards WHERE id = ? LIMIT 1')
        .bind(cardId).first<{ business_id: string; branch_id: string }>();
      if (existingCard && existingCard.business_id !== businessId) {
        throw new GuardError(404, 'CARD_NOT_FOUND', 'Standard cost card not found.');
      }
      if (existingCard) assertResourceBranch(branchId, existingCard.branch_id, 'Existing standard cost card');
      const cardCostCentreId = cleanText(body.cost_centre_id, 64);
      if (cardCostCentreId) {
        const costCentre = await env.DB.prepare('SELECT branch_id FROM cost_centres WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, cardCostCentreId).first<{ branch_id: string }>();
        if (!costCentre) throw new GuardError(404, 'COST_CENTRE_NOT_FOUND', 'Cost centre not found.');
        assertResourceBranch(branchId, costCentre.branch_id, 'Cost centre');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const card = {
        id: cardId,
        business_id: businessId,
        branch_id: branchId,
        sku_id: skuId,
        sku_name: skuName,
        cost_centre_id: cardCostCentreId,
        effective_from: effectiveFrom,
        effective_to: cleanText(body.effective_to, 10),
        std_material_qty_milli: Math.max(0, toInt(body.std_material_qty_milli, 1000)),
        std_material_price_minor: Math.max(0, toInt(body.std_material_price_minor)),
        std_labour_hours_milli: Math.max(0, toInt(body.std_labour_hours_milli)),
        std_labour_rate_minor: Math.max(0, toInt(body.std_labour_rate_minor)),
        std_var_oh_rate_minor: Math.max(0, toInt(body.std_var_oh_rate_minor)),
        std_fixed_oh_rate_minor: Math.max(0, toInt(body.std_fixed_oh_rate_minor)),
        std_budgeted_units_milli: Math.max(1000, toInt(body.std_budgeted_units_milli, 1000)),
      };

      const payload = { ok: true, card };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO standard_cost_cards (
            id, business_id, branch_id, sku_id, sku_name, cost_centre_id,
            effective_from, effective_to, std_material_qty_milli, std_material_price_minor,
            std_labour_hours_milli, std_labour_rate_minor, std_var_oh_rate_minor,
            std_fixed_oh_rate_minor, std_budgeted_units_milli, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            sku_name = excluded.sku_name,
            std_material_qty_milli = excluded.std_material_qty_milli,
            std_material_price_minor = excluded.std_material_price_minor,
            std_labour_hours_milli = excluded.std_labour_hours_milli,
            std_labour_rate_minor = excluded.std_labour_rate_minor,
            std_var_oh_rate_minor = excluded.std_var_oh_rate_minor,
            std_fixed_oh_rate_minor = excluded.std_fixed_oh_rate_minor,
            std_budgeted_units_milli = excluded.std_budgeted_units_milli,
            updated_at = excluded.updated_at`
        ).bind(
          card.id,
          businessId,
          branchId,
          card.sku_id,
          card.sku_name,
          card.cost_centre_id,
          card.effective_from,
          card.effective_to,
          card.std_material_qty_milli,
          card.std_material_price_minor,
          card.std_labour_hours_milli,
          card.std_labour_rate_minor,
          card.std_var_oh_rate_minor,
          card.std_fixed_oh_rate_minor,
          card.std_budgeted_units_milli,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'standard_cost_cards', card.id, payload, nowIso),
      ]);

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/cost-accounting/standard-costs/variances', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const cardId = cleanText(body.card_id, 64);
      if (!cardId) {
        throw new GuardError(400, 'INVALID_CARD_ID', 'card_id is required.');
      }

      const cardRow = await env.DB.prepare(
        'SELECT * FROM standard_cost_cards WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, cardId)
        .first<Record<string, unknown>>();

      if (!cardRow) {
        throw new GuardError(404, 'CARD_NOT_FOUND', `Standard cost card ${cardId} not found.`);
      }

      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id || cardRow.branch_id);
      assertResourceBranch(branchId, cardRow.branch_id, 'Standard cost card');
      requirePermission(ctx, 'ledger.post', branchId);
      const branchEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
      const rulesRes = await env.DB.prepare(
        `SELECT * FROM cost_accounting_rules
         WHERE business_id = ? AND rule_code = 'STANDARD_COST_VARIANCE_ALERT_BPS'
           AND (legal_entity_id IS NULL OR legal_entity_id = ?)
         ORDER BY effective_from DESC
         LIMIT 20`
      )
        .bind(businessId, branchEntityId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] }));
      const jobId = cleanText(body.job_id, 64);
      if (jobId) {
        const jobRow = await env.DB.prepare('SELECT branch_id FROM cost_jobs WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, jobId).first<{ branch_id: string }>();
        if (!jobRow) throw new GuardError(404, 'JOB_NOT_FOUND', 'Cost job not found.');
        assertResourceBranch(branchId, jobRow.branch_id, 'Cost job');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const periodYm = periodYmFromDate(entryDate);
      const rules = (rulesRes.results || []).map(mapRuleRow);
      const alertRule = resolveEffectiveCostRule(rules, 'STANDARD_COST_VARIANCE_ALERT_BPS', entryDate);
      const alertBps = alertRule?.rule_value_bps ?? 500;

      const breakdown = computeStandardCostVariances({
        card: {
          sku_id: String(cardRow.sku_id),
          sku_name: String(cardRow.sku_name),
          std_material_qty_milli: toInt(cardRow.std_material_qty_milli),
          std_material_price_minor: toInt(cardRow.std_material_price_minor),
          std_labour_hours_milli: toInt(cardRow.std_labour_hours_milli),
          std_labour_rate_minor: toInt(cardRow.std_labour_rate_minor),
          std_var_oh_rate_minor: toInt(cardRow.std_var_oh_rate_minor),
          std_fixed_oh_rate_minor: toInt(cardRow.std_fixed_oh_rate_minor),
          std_budgeted_units_milli: toInt(cardRow.std_budgeted_units_milli, 1000),
        },
        actual: {
          actual_units_milli: Math.max(0, toInt(body.actual_units_milli)),
          actual_material_qty_milli: Math.max(0, toInt(body.actual_material_qty_milli)),
          actual_material_price_minor: Math.max(0, toInt(body.actual_material_price_minor)),
          actual_labour_hours_milli: Math.max(0, toInt(body.actual_labour_hours_milli)),
          actual_labour_rate_minor: Math.max(0, toInt(body.actual_labour_rate_minor)),
          actual_var_oh_minor: Math.max(0, toInt(body.actual_var_oh_minor)),
          actual_fixed_oh_minor: Math.max(0, toInt(body.actual_fixed_oh_minor)),
        },
        alertThresholdBps: alertBps,
      });

      const varId = cleanId(body.id, 'stdv');
      const nowIso = new Date().toISOString();
      const postToGl = body.post_journal !== false && breakdown.total_variance_minor !== 0;

      try {
        let journalId: string | null = null;
        if (postToGl) {
          const journalInput = buildStandardVarianceJournalInput({
            business_id: businessId,
            legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branch_id: branchId,
            variance_id: varId,
            sku_id: String(cardRow.sku_id),
            entry_date: entryDate,
            breakdown,
            variance_account_code: cleanText(body.variance_account_code, 16) || '5112',
            offset_account_code: cleanText(body.offset_account_code, 16) || '1300',
            memo:
              cleanText(body.memo, 180) ||
              `Standard cost variance · ${String(cardRow.sku_name)} (${breakdown.classification})`,
            created_by: ctx.staff_id || ctx.uid,
          });
          journalId = journalInput.id!;

          const payload = {
            ok: true,
            variance: {
              id: varId,
              card_id: cardId,
              sku_id: String(cardRow.sku_id),
              period_ym: periodYm,
              journal_id: journalId,
              ...breakdown,
            },
          };

          const insertVarStmt = env.DB.prepare(
            `INSERT INTO standard_cost_variances (
              id, business_id, branch_id, card_id, sku_id, job_id, period_ym,
              actual_units_milli, material_price_var_minor, material_usage_var_minor,
              labour_rate_var_minor, labour_efficiency_var_minor, var_oh_spend_var_minor,
              var_oh_eff_var_minor, fixed_oh_budget_var_minor, fixed_oh_volume_var_minor,
              total_variance_minor, journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            varId,
            businessId,
            branchId,
            cardId,
            String(cardRow.sku_id),
            jobId,
            periodYm,
            Math.max(0, toInt(body.actual_units_milli)),
            breakdown.material_price_var_minor,
            breakdown.material_usage_var_minor,
            breakdown.labour_rate_var_minor,
            breakdown.labour_efficiency_var_minor,
            breakdown.var_oh_spend_var_minor,
            breakdown.var_oh_eff_var_minor,
            breakdown.fixed_oh_budget_var_minor,
            breakdown.fixed_oh_volume_var_minor,
            breakdown.total_variance_minor,
            journalId,
            idempotencyKey,
            ctx.staff_id || ctx.uid,
            nowIso
          );

          await postJournal(env.DB, journalInput, idempotencyKey, {
            extraStatements: [
              insertVarStmt,
              buildIdempotencyStmt(
                env.DB,
                businessId,
                idempotencyKey,
                'standard_cost_variances',
                varId,
                payload,
                nowIso
              ),
            ],
          });
          return jsonResponse(payload, 201);
        }

        const payload = {
          ok: true,
          variance: {
            id: varId,
            card_id: cardId,
            sku_id: String(cardRow.sku_id),
            period_ym: periodYm,
            journal_id: null,
            ...breakdown,
          },
        };

        await runBatch(env.DB, [
          env.DB.prepare(
            `INSERT INTO standard_cost_variances (
              id, business_id, branch_id, card_id, sku_id, job_id, period_ym,
              actual_units_milli, material_price_var_minor, material_usage_var_minor,
              labour_rate_var_minor, labour_efficiency_var_minor, var_oh_spend_var_minor,
              var_oh_eff_var_minor, fixed_oh_budget_var_minor, fixed_oh_volume_var_minor,
              total_variance_minor, journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
          ).bind(
            varId,
            businessId,
            branchId,
            cardId,
            String(cardRow.sku_id),
            jobId,
            periodYm,
            Math.max(0, toInt(body.actual_units_milli)),
            breakdown.material_price_var_minor,
            breakdown.material_usage_var_minor,
            breakdown.labour_rate_var_minor,
            breakdown.labour_efficiency_var_minor,
            breakdown.var_oh_spend_var_minor,
            breakdown.var_oh_eff_var_minor,
            breakdown.fixed_oh_budget_var_minor,
            breakdown.fixed_oh_volume_var_minor,
            breakdown.total_variance_minor,
            idempotencyKey,
            ctx.staff_id || ctx.uid,
            nowIso
          ),
          buildIdempotencyStmt(
            env.DB,
            businessId,
            idempotencyKey,
            'standard_cost_variances',
            varId,
            payload,
            nowIso
          ),
        ]);

        return jsonResponse(payload, 201);
      } catch (err) {
        if (err instanceof JournalPostingError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }
    });

    // 9. Transfer Pricing Policies & Inter-Branch Transfer Posting
    router.get('/api/v2/cost-accounting/transfer-pricing', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = normalizePeriodYmCost(url.searchParams.get('period_ym'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const [policiesRes, transfersRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM transfer_pricing_policies
           WHERE business_id = ?
           ORDER BY code ASC, effective_from DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT * FROM branch_transfer_pricings
           WHERE business_id = ? AND period_ym = ?${branchScope === '__consolidated__' ? '' : ' AND (from_branch_id = ? OR to_branch_id = ?)'}
           ORDER BY entry_date DESC, created_at DESC
           LIMIT 150`
        )
          .bind(...(branchScope === '__consolidated__' ? [businessId, periodYm] : [businessId, periodYm, branchScope, branchScope]))
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        policies: branchScope === '__consolidated__' ? (policiesRes.results || []).map(mapTpPolicyRow) : [],
        transfers: transfersRes.results || [],
      });
    });

    router.post('/api/v2/cost-accounting/transfer-pricing/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      if (resolveConsolidatedOrBranchScope(ctx, null) !== '__consolidated__') {
        throw new GuardError(403, 'CONSOLIDATED_SCOPE_REQUIRED', 'Transfer pricing policies require business, entity, or organisation scope.');
      }
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const code = cleanText(body.code, 32);
      const name = cleanText(body.name, 120);
      if (!code || !name) {
        throw new GuardError(400, 'INVALID_POLICY', 'code and name are required.');
      }

      const rawMethod = String(body.method || 'COST_PLUS_MARKUP').toUpperCase();
      const method: TransferPricingMethod =
        rawMethod === 'COST' || rawMethod === 'MARKET_PRICE' || rawMethod === 'NEGOTIATED'
          ? rawMethod
          : 'COST_PLUS_MARKUP';
      const policyId = cleanId(body.id, 'tpp');
      const effectiveFrom = cleanText(body.effective_from, 10) || new Date().toISOString().slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 10);
      const markupBps = Math.max(0, toInt(body.markup_bps));
      const verificationStatus: VerificationStatus =
        String(body.verification_status || '').toUpperCase() === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();

      const policy: TransferPricingPolicyRecord = {
        id: policyId,
        business_id: businessId,
        legal_entity_id: cleanText(body.legal_entity_id, 64),
        code: code.toUpperCase(),
        name,
        method,
        markup_bps: markupBps,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
      };

      const payload = { ok: true, policy };

      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO transfer_pricing_policies (
            id, business_id, legal_entity_id, code, name, method, markup_bps,
            effective_from, effective_to, verification_status, notes,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, code, effective_from) DO UPDATE SET
            name = excluded.name,
            method = excluded.method,
            markup_bps = excluded.markup_bps,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          policyId,
          businessId,
          policy.legal_entity_id,
          policy.code,
          name,
          method,
          markupBps,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          cleanText(body.notes, 300),
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'transfer_pricing_policies',
          policyId,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/cost-accounting/transfer-pricing/post', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const fromBranchId = assertBranchBelongsToBusiness(ctx, body.from_branch_id);
      const toBranchId = assertBranchBelongsToBusiness(ctx, body.to_branch_id);
      if (fromBranchId === toBranchId) {
        throw new GuardError(
          400,
          'SAME_BRANCH',
          'from_branch_id and to_branch_id must be distinct branches.'
        );
      }
      requirePermission(ctx, 'ledger.post', fromBranchId);
      requirePermission(ctx, 'ledger.post', toBranchId);
      const fromEntityId = ctx.branch_legal_entity_map[fromBranchId] || ctx.legal_entity_id;
      const toEntityId = ctx.branch_legal_entity_map[toBranchId] || ctx.legal_entity_id;
      const transferSkuId = cleanText(body.sku_id, 64);
      await assertCostAccountingSkuBranch(env.DB, businessId, transferSkuId, fromBranchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const baseCostMinor = Math.max(0, toInt(body.base_cost_minor));
      if (baseCostMinor <= 0) {
        throw new GuardError(400, 'INVALID_COST', 'base_cost_minor must be positive.');
      }

      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const periodYm = periodYmFromDate(entryDate);
      const policyId = cleanText(body.policy_id, 64);

      const [{ coa }, periodRow, dupRow, rulesRes, policyRow] = await Promise.all([
        loadBusinessCoaWithRoles(env.DB, businessId),
        env.DB.prepare(
          `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
           FROM accounting_periods
           WHERE business_id = ? AND period_ym = ?
           LIMIT 1`
        )
          .bind(businessId, periodYm)
          .first<AccountingPeriodRecord>()
          .catch(() => null),
        env.DB.prepare(
          `SELECT id FROM journal_entries
           WHERE business_id = ? AND idempotency_key IN (?, ?, ?)
           LIMIT 1`
        )
          .bind(businessId, idempotencyKey, `${idempotencyKey}:from`, `${idempotencyKey}:to`)
          .first<{ id: string }>()
          .catch(() => null),
        env.DB.prepare(
          `SELECT * FROM cost_accounting_rules
           WHERE business_id = ? AND rule_code IN ('INTERBRANCH_TRANSFER_TAX_BPS', 'TRANSFER_PRICING_MARKUP_CAP_BPS')
             AND (legal_entity_id IS NULL OR legal_entity_id = ? OR legal_entity_id = ?)
           ORDER BY effective_from DESC
           LIMIT 40`
        )
          .bind(businessId, fromEntityId, toEntityId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        policyId
          ? env.DB.prepare(
              'SELECT * FROM transfer_pricing_policies WHERE business_id = ? AND id = ? AND (legal_entity_id IS NULL OR legal_entity_id = ? OR legal_entity_id = ?) LIMIT 1'
            )
              .bind(businessId, policyId, fromEntityId, toEntityId)
              .first<Record<string, unknown>>()
          : Promise.resolve(null),
      ]);

      if (policyId && !policyRow) {
        throw new GuardError(404, 'TRANSFER_POLICY_NOT_FOUND', 'Transfer pricing policy not found for the authorised legal entity.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (dupRow) {
        throw new GuardError(409, 'DUPLICATE_IDEMPOTENCY_KEY', 'Transfer pricing request already applied.');
      }

      const rules = (rulesRes.results || []).map(mapRuleRow);
      const taxRule = resolveEffectiveCostRule(rules, 'INTERBRANCH_TRANSFER_TAX_BPS', entryDate);
      const capRule = resolveEffectiveCostRule(rules, 'TRANSFER_PRICING_MARKUP_CAP_BPS', entryDate);

      const method: TransferPricingMethod = policyRow
        ? mapTpPolicyRow(policyRow).method
        : ((String(body.method || 'COST_PLUS_MARKUP').toUpperCase() as TransferPricingMethod) ||
            'COST_PLUS_MARKUP');
      const markupBps = policyRow
        ? mapTpPolicyRow(policyRow).markup_bps
        : Math.max(0, toInt(body.markup_bps));
      const taxRateBps =
        body.tax_rate_bps !== undefined
          ? Math.max(0, toInt(body.tax_rate_bps))
          : taxRule?.rule_value_bps ?? 0;

      const amounts = computeTransferPricingAmounts({
        base_cost_minor: baseCostMinor,
        method,
        markup_bps: markupBps,
        negotiated_or_market_price_minor: toNullableInt(body.negotiated_or_market_price_minor),
        markup_cap_bps: capRule?.rule_value_bps ?? null,
        tax_rate_bps: taxRateBps,
      });

      const transferId = cleanId(body.id, 'btp');
      const description =
        cleanText(body.description, 200) || `Inter-branch transfer ${fromBranchId} -> ${toBranchId}`;
      const qtyMilli = Math.max(1, toInt(body.qty_milli, 1000));
      const nowIso = new Date().toISOString();

      try {
        const { fromBranchEntry, toBranchEntry } = buildTransferPricingJournalInputs({
          business_id: businessId,
          legal_entity_id: ctx.legal_entity_id,
          transfer_id: transferId,
          entry_date: entryDate,
          from_branch_id: fromBranchId,
          to_branch_id: toBranchId,
          base_cost_minor: amounts.base_cost_minor,
          transfer_price_minor: amounts.transfer_price_minor,
          tax_minor: amounts.tax_minor,
          total_minor: amounts.total_minor,
          memo: description,
          created_by: ctx.staff_id || ctx.uid,
        });

        const fromValidated = prepareJournalPosting({
          input: fromBranchEntry,
          idempotencyKey: `${idempotencyKey}:from`,
          coa,
          period: periodRow,
          duplicateKeyExists: false,
        });

        const toValidated = prepareJournalPosting({
          input: toBranchEntry,
          idempotencyKey: `${idempotencyKey}:to`,
          coa,
          period: periodRow,
          duplicateKeyExists: false,
        });

        const transferRecord = {
          id: transferId,
          business_id: businessId,
          from_branch_id: fromBranchId,
          to_branch_id: toBranchId,
          policy_id: policyId,
          sku_id: transferSkuId,
          description,
          entry_date: entryDate,
          period_ym: periodYm,
          qty_milli: qtyMilli,
          base_cost_minor: amounts.base_cost_minor,
          transfer_price_minor: amounts.transfer_price_minor,
          markup_minor: amounts.markup_minor,
          tax_rate_bps: amounts.tax_rate_bps,
          tax_minor: amounts.tax_minor,
          total_minor: amounts.total_minor,
          capped_by_rule: amounts.capped_by_rule,
          from_journal_id: fromValidated.entry.id,
          to_journal_id: toValidated.entry.id,
          eliminated_on_consolidation: 1,
        };

        const payload = { ok: true, transfer: transferRecord };

        const insertTpStmt = env.DB.prepare(
          `INSERT INTO branch_transfer_pricings (
            id, business_id, from_branch_id, to_branch_id, policy_id, sku_id, description,
            entry_date, period_ym, qty_milli, base_cost_minor, transfer_price_minor,
            markup_minor, tax_rate_bps, tax_minor, total_minor, from_journal_id, to_journal_id,
            eliminated_on_consolidation, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        ).bind(
          transferId,
          businessId,
          fromBranchId,
          toBranchId,
          policyId,
          transferRecord.sku_id,
          description,
          entryDate,
          periodYm,
          qtyMilli,
          amounts.base_cost_minor,
          amounts.transfer_price_minor,
          amounts.markup_minor,
          amounts.tax_rate_bps,
          amounts.tax_minor,
          amounts.total_minor,
          fromValidated.entry.id,
          toValidated.entry.id,
          idempotencyKey,
          ctx.staff_id || ctx.uid,
          nowIso
        );

        await runBatch(env.DB, [
          ...buildPostingD1Statements(env.DB, fromValidated, { recordSyncIdempotency: false }),
          ...buildPostingD1Statements(env.DB, toValidated, { recordSyncIdempotency: false }),
          insertTpStmt,
          buildIdempotencyStmt(
            env.DB,
            businessId,
            idempotencyKey,
            'branch_transfer_pricings',
            transferId,
            payload,
            nowIso
          ),
        ]);

        return jsonResponse(payload, 201);
      } catch (err) {
        if (err instanceof JournalPostingError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }
    });
  },
};
