import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  BUDGET_TYPES,
  buildBudgetEventJournalInput,
  evaluateBudgetVariance,
  resolveEffectiveBudgetRule,
  type ActivityDriverType,
  type BudgetCapitalRuleRecord,
  type BudgetDirection,
  type BudgetHeaderRecord,
  type BudgetLineRecord,
  type BudgetMode,
  type BudgetStatus,
  type BudgetType,
  type CashFlowSection,
  type ForecastMethod,
  type VerificationStatus,
} from '../../../src/shared/finance/budgets.ts';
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
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;
const IDEMPOTENCY_TTL_SEC = 86_400;

function cleanText(val: unknown, maxLen = 400): string | null {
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

function toIntMinor(val: unknown, fallback = 0): number {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function toNullableIntMinor(val: unknown): number | null {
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

function resolveLegalEntityForBranch(ctx: BusinessContext, branchId: string, requested: unknown): string {
  const mappedEntityId = ctx.branch_legal_entity_map[branchId];
  const requestedEntityId = cleanText(requested, 64) || mappedEntityId || ctx.legal_entity_id;
  if (mappedEntityId && requestedEntityId !== mappedEntityId) {
    throw new GuardError(403, 'FORBIDDEN', 'Legal entity is outside the selected branch.');
  }
  return requestedEntityId;
}

type DepartmentBranchCheck = {
  departmentId: unknown;
  branchId: string;
  branchError?: unknown;
};

async function assertDepartmentsBelongToBranches(
  db: Env['DB'],
  businessId: string,
  checks: DepartmentBranchCheck[]
): Promise<void> {
  const uniqueIds = [...new Set(
    checks
      .filter((check) => !check.branchError)
      .map((check) => cleanText(check.departmentId, 64))
      .filter(Boolean)
  )];
  const departmentsById = new Map<string, { branch_id: string | null }>();

  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const chunk = uniqueIds.slice(offset, offset + 80);
    const result = await db.prepare(
      `SELECT id, branch_id FROM departments
       WHERE business_id = ? AND id IN (${chunk.map(() => '?').join(', ')})`
    ).bind(businessId, ...chunk).all<{ id: string; branch_id: string | null }>();
    for (const row of result.results || []) departmentsById.set(row.id, row);
  }

  // Validate in original line order so the first invalid line keeps the same error contract.
  for (const check of checks) {
    if (check.branchError) throw check.branchError;
    const id = cleanText(check.departmentId, 64);
    if (!id) continue;
    const row = departmentsById.get(id);
    if (!row) throw new GuardError(404, 'DEPARTMENT_NOT_FOUND', 'Department not found in this business.');
    if (row.branch_id && row.branch_id !== check.branchId) {
      throw new GuardError(403, 'FORBIDDEN', 'Department is outside the selected branch.');
    }
  }
}

async function assertDepartmentBelongsToBranch(
  db: Env['DB'],
  businessId: string,
  departmentId: unknown,
  branchId: string
): Promise<void> {
  return assertDepartmentsBelongToBranches(db, businessId, [{ departmentId, branchId }]);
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

function normalizeBudgetType(raw: unknown): BudgetType {
  const s = String(raw || 'MONTHLY').trim().toUpperCase();
  return (BUDGET_TYPES as readonly string[]).includes(s) ? (s as BudgetType) : 'MONTHLY';
}

function normalizeBudgetMode(raw: unknown): BudgetMode {
  return String(raw || '').trim().toUpperCase() === 'FLEXIBLE' ? 'FLEXIBLE' : 'FIXED';
}

function normalizeDirection(raw: unknown): BudgetDirection {
  return String(raw || '').trim().toUpperCase() === 'INFLOW' ? 'INFLOW' : 'OUTFLOW';
}

function normalizeStatus(raw: unknown): BudgetStatus {
  const s = String(raw || 'DRAFT').trim().toUpperCase();
  if (s === 'SUBMITTED' || s === 'APPROVED' || s === 'LOCKED') return s;
  return 'DRAFT';
}

function normalizeForecastMethod(raw: unknown): ForecastMethod {
  const s = String(raw || 'REMAINING_BUDGET').trim().toUpperCase();
  if (s === 'RUN_RATE' || s === 'MANUAL_OVERRIDE') return s;
  return 'REMAINING_BUDGET';
}

function normalizeDriverType(raw: unknown): ActivityDriverType {
  const s = String(raw || 'NONE').trim().toUpperCase();
  if (s === 'REVENUE' || s === 'UNITS' || s === 'HEADCOUNT' || s === 'TRANSACTIONS') return s;
  return 'NONE';
}

function normalizeCashFlowSection(raw: unknown): CashFlowSection | null {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'OPERATING' || s === 'INVESTING' || s === 'FINANCING') return s;
  return null;
}

function mapRuleRow(r: Record<string, unknown>): BudgetCapitalRuleRecord {
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    rule_code: String(r.rule_code || ''),
    rule_value_text: r.rule_value_text !== null && r.rule_value_text !== undefined ? String(r.rule_value_text) : null,
    rule_value_bps: r.rule_value_bps !== null && r.rule_value_bps !== undefined ? Math.trunc(Number(r.rule_value_bps)) : null,
    rule_value_minor: r.rule_value_minor !== null && r.rule_value_minor !== undefined ? Math.trunc(Number(r.rule_value_minor)) : null,
    effective_from: String(r.effective_from || '2024-01-01'),
    effective_to: r.effective_to ? String(r.effective_to) : null,
    verification_status:
      String(r.verification_status || 'NEEDS_VERIFICATION') === 'VERIFIED'
        ? 'VERIFIED'
        : 'NEEDS_VERIFICATION',
    description: r.description ? String(r.description) : null,
  };
}

function mapBudgetHeader(r: Record<string, unknown>): BudgetHeaderRecord {
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    legal_entity_id: String(r.legal_entity_id || ''),
    branch_id: String(r.branch_id || 'main'),
    department_id: r.department_id ? String(r.department_id) : null,
    name: String(r.name || ''),
    budget_type: normalizeBudgetType(r.budget_type),
    budget_mode: normalizeBudgetMode(r.budget_mode),
    fiscal_year: Math.trunc(Number(r.fiscal_year || 2026)),
    period_ym: r.period_ym ? String(r.period_ym) : null,
    currency: String(r.currency || 'KES'),
    status: normalizeStatus(r.status),
    forecast_method: normalizeForecastMethod(r.forecast_method),
    forecast_override_minor: toNullableIntMinor(r.forecast_override_minor),
    total_budget_minor: toIntMinor(r.total_budget_minor),
    management_commentary: r.management_commentary ? String(r.management_commentary) : null,
    variance_root_cause: r.variance_root_cause ? String(r.variance_root_cause) : null,
    corrective_action: r.corrective_action ? String(r.corrective_action) : null,
    commented_by: r.commented_by ? String(r.commented_by) : null,
    commented_at: r.commented_at ? String(r.commented_at) : null,
    approved_by: r.approved_by ? String(r.approved_by) : null,
    approved_at: r.approved_at ? String(r.approved_at) : null,
    created_by: String(r.created_by || ''),
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
  };
}

function mapBudgetLine(r: Record<string, unknown>): BudgetLineRecord {
  return {
    id: String(r.id || ''),
    business_id: String(r.business_id || ''),
    budget_id: String(r.budget_id || ''),
    branch_id: String(r.branch_id || 'main'),
    department_id: r.department_id ? String(r.department_id) : null,
    period_ym: String(r.period_ym || ''),
    line_code: String(r.line_code || ''),
    line_name: String(r.line_name || ''),
    account_code: r.account_code ? String(r.account_code) : null,
    sku_id: r.sku_id ? String(r.sku_id) : null,
    cash_flow_section: normalizeCashFlowSection(r.cash_flow_section),
    direction: normalizeDirection(r.direction),
    budget_mode: normalizeBudgetMode(r.budget_mode),
    static_budget_minor: toIntMinor(r.static_budget_minor),
    fixed_amount_minor: toIntMinor(r.fixed_amount_minor),
    variable_amount_minor: toIntMinor(r.variable_amount_minor),
    activity_driver_type: normalizeDriverType(r.activity_driver_type),
    budget_driver_qty: Number(r.budget_driver_qty || 0),
    actual_driver_qty: Number(r.actual_driver_qty || 0),
    actual_override_minor: toNullableIntMinor(r.actual_override_minor),
    forecast_override_minor: toNullableIntMinor(r.forecast_override_minor),
    management_commentary: r.management_commentary ? String(r.management_commentary) : null,
    variance_root_cause: r.variance_root_cause ? String(r.variance_root_cause) : null,
    corrective_action: r.corrective_action ? String(r.corrective_action) : null,
    commented_by: r.commented_by ? String(r.commented_by) : null,
    commented_at: r.commented_at ? String(r.commented_at) : null,
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
  };
}

async function loadBudgetRules(
  db: Env['DB'],
  businessId: string
): Promise<BudgetCapitalRuleRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, legal_entity_id, rule_code, rule_value_text, rule_value_bps,
              rule_value_minor, effective_from, effective_to, verification_status, description
       FROM budget_capital_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 100`
    )
    .bind(businessId)
    .all<Record<string, unknown>>()
    .catch(() => ({ results: [] as Record<string, unknown>[] }));
  return (res.results || []).map(mapRuleRow);
}

/**
 * Bounded D1 actuals lookup per budget type.
 * Every query is strictly scoped by business_id, period range, and LIMIT <= 250.
 */
async function loadActualsForBudgetLines(
  db: Env['DB'],
  businessId: string,
  budget: BudgetHeaderRecord,
  lines: readonly BudgetLineRecord[],
  asOfPeriodYm: string
): Promise<Record<string, number>> {
  const actuals: Record<string, number> = {};
  if (lines.length === 0) return actuals;

  const yearStartYm = `${budget.fiscal_year}-01`;
  const maxPeriodYm = budget.budget_type === 'MONTHLY' && budget.period_ym ? budget.period_ym : asOfPeriodYm;
  const minPeriodYm = budget.budget_type === 'MONTHLY' && budget.period_ym ? budget.period_ym : yearStartYm;

  const accountCodes = Array.from(
    new Set(lines.map((l) => l.account_code).filter((v): v is string => Boolean(v)))
  );
  const skuIds = Array.from(
    new Set(lines.map((l) => l.sku_id).filter((v): v is string => Boolean(v)))
  );

  const [glRes, coaRes, skuRes, payRes, apRes, capexRes] = await Promise.all([
    accountCodes.length > 0
      ? db
          .prepare(
            `SELECT period_ym, branch_id, account_code,
                    COALESCE(SUM(CASE WHEN COALESCE(debit_minor, 0) != 0 OR COALESCE(credit_minor, 0) != 0 THEN COALESCE(debit_minor, 0) ELSE CAST(ROUND(COALESCE(debit_kes, 0) * 100) AS INTEGER) END), 0) AS debit_minor,
                    COALESCE(SUM(CASE WHEN COALESCE(debit_minor, 0) != 0 OR COALESCE(credit_minor, 0) != 0 THEN COALESCE(credit_minor, 0) ELSE CAST(ROUND(COALESCE(credit_kes, 0) * 100) AS INTEGER) END), 0) AS credit_minor
             FROM journal_lines
             WHERE business_id = ? AND period_ym >= ? AND period_ym <= ?
             GROUP BY period_ym, branch_id, account_code
             LIMIT 250`
          )
          .bind(businessId, minPeriodYm, maxPeriodYm)
          .all<{
            period_ym: string;
            branch_id: string | null;
            account_code: string;
            debit_minor: number;
            credit_minor: number;
          }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    accountCodes.length > 0
      ? db
          .prepare(
            'SELECT account_code, normal_side FROM coa_accounts WHERE business_id = ? LIMIT 250'
          )
          .bind(businessId)
          .all<{ account_code: string; normal_side: string }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    skuIds.length > 0 && budget.budget_type === 'PRODUCT'
      ? db
          .prepare(
            `SELECT substr(vs.sale_date, 1, 7) AS period_ym, vsl.branch_id, vsl.sku_id,
                    SUM(vsl.total_minor) AS rev_minor,
                    SUM(CAST(ROUND(vsl.cost_price_minor * vsl.qty) AS INTEGER)) AS cost_minor
             FROM vendor_sale_lines vsl
             JOIN vendor_sales vs ON vs.business_id = vsl.business_id AND vs.id = vsl.sale_id
             WHERE vsl.business_id = ? AND vsl.deleted_at IS NULL AND vs.deleted_at IS NULL
               AND substr(vs.sale_date, 1, 7) >= ? AND substr(vs.sale_date, 1, 7) <= ?
             GROUP BY substr(vs.sale_date, 1, 7), vsl.branch_id, vsl.sku_id
             LIMIT 250`
          )
          .bind(businessId, minPeriodYm, maxPeriodYm)
          .all<{
            period_ym: string;
            branch_id: string;
            sku_id: string;
            rev_minor: number;
            cost_minor: number;
          }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    budget.budget_type === 'PAYROLL'
      ? db
          .prepare(
            `SELECT period_ym, branch_id, department,
                    SUM(gross_pay_minor) AS gross_minor,
                    SUM(employer_total_cost_minor) AS emp_cost_minor
             FROM payroll_payslips
             WHERE business_id = ? AND period_ym >= ? AND period_ym <= ?
             GROUP BY period_ym, branch_id, department
             LIMIT 200`
          )
          .bind(businessId, minPeriodYm, maxPeriodYm)
          .all<{
            period_ym: string;
            branch_id: string;
            department: string;
            gross_minor: number;
            emp_cost_minor: number;
          }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    budget.budget_type === 'PROCUREMENT'
      ? db
          .prepare(
            `SELECT substr(bill_date, 1, 7) AS period_ym, branch_id,
                    SUM(total_minor) AS total_minor
             FROM ap_bills
             WHERE business_id = ? AND status != 'VOID'
               AND substr(bill_date, 1, 7) >= ? AND substr(bill_date, 1, 7) <= ?
             GROUP BY substr(bill_date, 1, 7), branch_id
             LIMIT 200`
          )
          .bind(businessId, minPeriodYm, maxPeriodYm)
          .all<{ period_ym: string; branch_id: string; total_minor: number }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    budget.budget_type === 'CAPEX'
      ? db
          .prepare(
            `SELECT substr(purchase_date, 1, 7) AS period_ym, COALESCE(branch_id, 'main') AS branch_id,
                    SUM(cost_minor) AS cost_minor
             FROM fixed_assets
             WHERE business_id = ? AND status != 'DISPOSED'
               AND substr(purchase_date, 1, 7) >= ? AND substr(purchase_date, 1, 7) <= ?
             GROUP BY substr(purchase_date, 1, 7), COALESCE(branch_id, 'main')
             LIMIT 200`
          )
          .bind(businessId, minPeriodYm, maxPeriodYm)
          .all<{ period_ym: string; branch_id: string; cost_minor: number }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
  ]);

  const normalSideByAcct = new Map<string, string>();
  for (const c of coaRes.results || []) {
    normalSideByAcct.set(c.account_code, c.normal_side);
  }

  for (const line of lines) {
    if (line.actual_override_minor !== null && line.actual_override_minor !== undefined) {
      actuals[line.id] = line.actual_override_minor;
      continue;
    }

    const matchAnnualLine =
      budget.budget_type === 'ANNUAL' || line.period_ym.endsWith('-00') || line.period_ym === String(budget.fiscal_year);
    const periodMatches = (rowYm: string) =>
      matchAnnualLine
        ? rowYm >= yearStartYm && rowYm <= asOfPeriodYm
        : rowYm === line.period_ym;
    const branchMatches = (rowBr: string | null) =>
      !line.branch_id || line.branch_id === 'ALL' || (rowBr || 'main') === line.branch_id;

    if (line.account_code) {
      const normal = normalSideByAcct.get(line.account_code) || (line.direction === 'INFLOW' ? 'CREDIT' : 'DEBIT');
      let sum = 0;
      for (const r of glRes.results || []) {
        if (r.account_code !== line.account_code) continue;
        if (!periodMatches(r.period_ym)) continue;
        if (!branchMatches(r.branch_id)) continue;
        if (budget.budget_type === 'CASH_FLOW') {
          sum += line.direction === 'INFLOW' ? Number(r.debit_minor || 0) : Number(r.credit_minor || 0);
        } else {
          sum +=
            normal === 'CREDIT'
              ? Number(r.credit_minor || 0) - Number(r.debit_minor || 0)
              : Number(r.debit_minor || 0) - Number(r.credit_minor || 0);
        }
      }
      actuals[line.id] = Math.trunc(sum);
      continue;
    }

    if (budget.budget_type === 'PRODUCT' && line.sku_id) {
      let sum = 0;
      for (const r of skuRes.results || []) {
        if (r.sku_id !== line.sku_id) continue;
        if (!periodMatches(r.period_ym)) continue;
        if (!branchMatches(r.branch_id)) continue;
        sum += line.direction === 'INFLOW' ? Number(r.rev_minor || 0) : Number(r.cost_minor || 0);
      }
      actuals[line.id] = Math.trunc(sum);
      continue;
    }

    if (budget.budget_type === 'PAYROLL') {
      let sum = 0;
      for (const r of payRes.results || []) {
        if (!periodMatches(r.period_ym)) continue;
        if (!branchMatches(r.branch_id)) continue;
        if (line.department_id && line.department_id !== 'ALL' && r.department !== line.department_id) {
          continue;
        }
        sum += Number(r.emp_cost_minor || r.gross_minor || 0);
      }
      actuals[line.id] = Math.trunc(sum);
      continue;
    }

    if (budget.budget_type === 'PROCUREMENT') {
      let sum = 0;
      for (const r of apRes.results || []) {
        if (!periodMatches(r.period_ym)) continue;
        if (!branchMatches(r.branch_id)) continue;
        sum += Number(r.total_minor || 0);
      }
      actuals[line.id] = Math.trunc(sum);
      continue;
    }

    if (budget.budget_type === 'CAPEX') {
      let sum = 0;
      for (const r of capexRes.results || []) {
        if (!periodMatches(r.period_ym)) continue;
        if (!branchMatches(r.branch_id)) continue;
        sum += Number(r.cost_minor || 0);
      }
      actuals[line.id] = Math.trunc(sum);
      continue;
    }

    actuals[line.id] = 0;
  }

  return actuals;
}

export const budgetsCapitalModule: WorkerModule = {
  name: 'budgets-capital',
  register(router) {
    // 1. Metadata: branches, departments, COA, effective-dated rules
    router.get('/api/v2/budgets/meta', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      resolveConsolidatedOrBranchScope(ctx, '__consolidated__');

      const [branchRes, deptRes, rules, coa] = await Promise.all([
        env.DB.prepare(
          'SELECT id, code, name, is_default, active FROM branches WHERE business_id = ? AND active = 1 ORDER BY is_default DESC, name ASC LIMIT 50'
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          'SELECT id, branch_id, code, name, active FROM departments WHERE business_id = ? AND active = 1 ORDER BY name ASC LIMIT 100'
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
        loadBudgetRules(env.DB, businessId),
        ensureBusinessCoa(env.DB, businessId),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branches: branchRes.results || [],
        departments: deptRes.results || [],
        rules,
        coa: coa.map((c) => ({
          account_code: c.account_code,
          name: c.name,
          account_type: c.account_type,
          active: c.active,
          is_postable: c.is_postable !== false && c.is_postable !== 0,
        })),
      });
    });

    // 2. Save / verify effective-dated budget & capital rule
    router.post('/api/v2/budgets/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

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
      const ruleId = cleanId(body.id, 'bcr');
      const nowIso = new Date().toISOString();

      const rule: BudgetCapitalRuleRecord = {
        id: ruleId,
        business_id: businessId,
        legal_entity_id: cleanText(body.legal_entity_id, 64),
        rule_code: ruleCode,
        rule_value_text: cleanText(body.rule_value_text, 200),
        rule_value_bps: toNullableIntMinor(body.rule_value_bps),
        rule_value_minor: toNullableIntMinor(body.rule_value_minor),
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        description: cleanText(body.description, 400),
      };

      const payload = { ok: true, rule };
      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO budget_capital_rules (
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
          rule.id,
          rule.business_id,
          rule.legal_entity_id,
          rule.rule_code,
          rule.rule_value_text,
          rule.rule_value_bps,
          rule.rule_value_minor,
          rule.effective_from,
          rule.effective_to,
          rule.verification_status,
          rule.description || null,
          ctx.uid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStmt(env.DB, businessId, idemKey, 'budget_capital_rules', rule.id, payload, nowIso),
      ]);

      return jsonResponse(payload);
    });

    // 3. List budgets
    router.get('/api/v2/budgets', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const fiscalYear = url.searchParams.get('fiscal_year');
      const budgetType = url.searchParams.get('budget_type');
      const requestedBranch = url.searchParams.get('branch_id');
      const branchScope = resolveConsolidatedOrBranchScope(ctx, requestedBranch);
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const clauses = ['business_id = ?'];
      const binds: unknown[] = [businessId];
      if (fiscalYear && /^\d{4}$/.test(fiscalYear)) {
        clauses.push('fiscal_year = ?');
        binds.push(Number.parseInt(fiscalYear, 10));
      }
      if (budgetType) {
        clauses.push('budget_type = ?');
        binds.push(normalizeBudgetType(budgetType));
      }
      if (branchScope !== '__consolidated__') {
        clauses.push('branch_id = ?');
        binds.push(branchScope);
      }

      const res = await env.DB.prepare(
        `SELECT * FROM budgets WHERE ${clauses.join(' AND ')} ORDER BY fiscal_year DESC, updated_at DESC LIMIT 100`
      )
        .bind(...binds)
        .all<Record<string, unknown>>();

      return jsonResponse({
        ok: true,
        budgets: (res.results || []).map(mapBudgetHeader),
      });
    });

    // 4. Create / update budget + lines
    router.post('/api/v2/budgets', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const legalEntityId = resolveLegalEntityForBranch(ctx, branchId, body.legal_entity_id);
      await assertDepartmentBelongsToBranch(env.DB, businessId, body.department_id, branchId);
      const budgetId = cleanId(body.id, 'bud');
      const existingBudget = await env.DB.prepare('SELECT business_id, branch_id FROM budgets WHERE id = ? LIMIT 1').bind(budgetId).first<{ business_id: string; branch_id: string }>();
      if (existingBudget && existingBudget.business_id !== businessId) throw new GuardError(409, 'RESOURCE_ID_CONFLICT', 'Budget ID is already in use.');
      if (existingBudget) assertBranchBelongsToBusiness(ctx, existingBudget.branch_id);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const name = cleanText(body.name, 160);
      if (!name) {
        throw new GuardError(400, 'INVALID_BUDGET', 'Budget name is required.');
      }

      const budgetType = normalizeBudgetType(body.budget_type);
      const budgetMode = normalizeBudgetMode(body.budget_mode);
      const fiscalYear = Math.max(2020, Math.min(2100, toIntMinor(body.fiscal_year, new Date().getUTCFullYear())));
      const periodYm = cleanText(body.period_ym, 7);
      const status = normalizeStatus(body.status);
      const forecastMethod = normalizeForecastMethod(body.forecast_method);
      const nowIso = new Date().toISOString();

      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length > 200) {
        throw new GuardError(400, 'TOO_MANY_LINES', 'Maximum 200 lines per budget.');
      }
      const departmentChecks: DepartmentBranchCheck[] = rawLines.map((raw) => {
        const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        try {
          const lineBranch = assertBranchBelongsToBusiness(ctx, rec.branch_id || branchId);
          return {
            departmentId: rec.department_id || body.department_id,
            branchId: lineBranch,
          };
        } catch (branchError) {
          return {
            departmentId: rec.department_id || body.department_id,
            branchId,
            branchError,
          };
        }
      });
      await assertDepartmentsBelongToBranches(env.DB, businessId, departmentChecks);

      let totalBudgetMinor = 0;
      const lineRecords: BudgetLineRecord[] = rawLines.map((raw, idx) => {
        const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const lineBranch = assertBranchBelongsToBusiness(ctx, rec.branch_id || branchId);
        if (lineBranch !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Budget lines must belong to the budget branch.');
        }
        const lMode = normalizeBudgetMode(rec.budget_mode || budgetMode);
        const fixedMinor = toIntMinor(rec.fixed_amount_minor);
        const variableMinor = toIntMinor(rec.variable_amount_minor);
        const staticMinor =
          rec.static_budget_minor !== undefined && rec.static_budget_minor !== null
            ? toIntMinor(rec.static_budget_minor)
            : fixedMinor + variableMinor;
        totalBudgetMinor += staticMinor;

        return {
          id: cleanId(rec.id, 'bl'),
          business_id: businessId,
          budget_id: budgetId,
          branch_id: lineBranch,
          department_id: cleanText(rec.department_id, 64) || cleanText(body.department_id, 64),
          period_ym: cleanText(rec.period_ym, 7) || periodYm || `${fiscalYear}-01`,
          line_code: cleanText(rec.line_code, 40) || `L${String(idx + 1).padStart(3, '0')}`,
          line_name: cleanText(rec.line_name, 160) || `Budget Line ${idx + 1}`,
          account_code: cleanText(rec.account_code, 24),
          sku_id: cleanText(rec.sku_id, 64),
          cash_flow_section: normalizeCashFlowSection(rec.cash_flow_section),
          direction: normalizeDirection(rec.direction),
          budget_mode: lMode,
          static_budget_minor: staticMinor,
          fixed_amount_minor: fixedMinor,
          variable_amount_minor: variableMinor,
          activity_driver_type: normalizeDriverType(rec.activity_driver_type),
          budget_driver_qty: Number(rec.budget_driver_qty || 0),
          actual_driver_qty: Number(rec.actual_driver_qty || 0),
          actual_override_minor: toNullableIntMinor(rec.actual_override_minor),
          forecast_override_minor: toNullableIntMinor(rec.forecast_override_minor),
          management_commentary: cleanText(rec.management_commentary, 1000),
          variance_root_cause: cleanText(rec.variance_root_cause, 500),
          corrective_action: cleanText(rec.corrective_action, 500),
          commented_by: cleanText(rec.management_commentary, 1000) ? ctx.uid : null,
          commented_at: cleanText(rec.management_commentary, 1000) ? nowIso : null,
          created_at: nowIso,
          updated_at: nowIso,
        };
      });

      const header: BudgetHeaderRecord = {
        id: budgetId,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        department_id: cleanText(body.department_id, 64),
        name,
        budget_type: budgetType,
        budget_mode: budgetMode,
        fiscal_year: fiscalYear,
        period_ym: periodYm,
        currency: (cleanText(body.currency, 8) || 'KES').toUpperCase(),
        status,
        forecast_method: forecastMethod,
        forecast_override_minor: toNullableIntMinor(body.forecast_override_minor),
        total_budget_minor: totalBudgetMinor,
        management_commentary: cleanText(body.management_commentary, 2000),
        variance_root_cause: cleanText(body.variance_root_cause, 1000),
        corrective_action: cleanText(body.corrective_action, 1000),
        commented_by: cleanText(body.management_commentary, 2000) ? ctx.uid : null,
        commented_at: cleanText(body.management_commentary, 2000) ? nowIso : null,
        approved_by: status === 'APPROVED' ? ctx.uid : null,
        approved_at: status === 'APPROVED' ? nowIso : null,
        created_by: ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO budgets (
            id, business_id, legal_entity_id, branch_id, department_id, name,
            budget_type, budget_mode, fiscal_year, period_ym, currency, status,
            forecast_method, forecast_override_minor, total_budget_minor,
            management_commentary, variance_root_cause, corrective_action,
            commented_by, commented_at, approved_by, approved_at,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            department_id = excluded.department_id,
            name = excluded.name,
            budget_type = excluded.budget_type,
            budget_mode = excluded.budget_mode,
            fiscal_year = excluded.fiscal_year,
            period_ym = excluded.period_ym,
            status = excluded.status,
            forecast_method = excluded.forecast_method,
            forecast_override_minor = excluded.forecast_override_minor,
            total_budget_minor = excluded.total_budget_minor,
            management_commentary = excluded.management_commentary,
            variance_root_cause = excluded.variance_root_cause,
            corrective_action = excluded.corrective_action,
            commented_by = COALESCE(excluded.commented_by, budgets.commented_by),
            commented_at = COALESCE(excluded.commented_at, budgets.commented_at),
            approved_by = COALESCE(excluded.approved_by, budgets.approved_by),
            approved_at = COALESCE(excluded.approved_at, budgets.approved_at),
            updated_at = excluded.updated_at`
        ).bind(
          header.id,
          header.business_id,
          header.legal_entity_id,
          header.branch_id,
          header.department_id,
          header.name,
          header.budget_type,
          header.budget_mode,
          header.fiscal_year,
          header.period_ym,
          header.currency,
          header.status,
          header.forecast_method,
          header.forecast_override_minor,
          header.total_budget_minor,
          header.management_commentary,
          header.variance_root_cause,
          header.corrective_action,
          header.commented_by,
          header.commented_at,
          header.approved_by,
          header.approved_at,
          header.created_by,
          header.created_at,
          header.updated_at
        ),
        env.DB.prepare('DELETE FROM budget_lines WHERE business_id = ? AND budget_id = ?').bind(
          businessId,
          header.id
        ),
      ];

      for (const ln of lineRecords) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO budget_lines (
              id, business_id, budget_id, branch_id, department_id, period_ym,
              line_code, line_name, account_code, sku_id, cash_flow_section,
              direction, budget_mode, static_budget_minor, fixed_amount_minor,
              variable_amount_minor, activity_driver_type, budget_driver_qty,
              actual_driver_qty, actual_override_minor, forecast_override_minor,
              management_commentary, variance_root_cause, corrective_action,
              commented_by, commented_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            ln.id,
            ln.business_id,
            ln.budget_id,
            ln.branch_id,
            ln.department_id,
            ln.period_ym,
            ln.line_code,
            ln.line_name,
            ln.account_code,
            ln.sku_id,
            ln.cash_flow_section,
            ln.direction,
            ln.budget_mode,
            ln.static_budget_minor,
            ln.fixed_amount_minor,
            ln.variable_amount_minor,
            ln.activity_driver_type,
            ln.budget_driver_qty,
            ln.actual_driver_qty,
            ln.actual_override_minor,
            ln.forecast_override_minor,
            ln.management_commentary,
            ln.variance_root_cause,
            ln.corrective_action,
            ln.commented_by,
            ln.commented_at,
            ln.created_at,
            ln.updated_at
          )
        );
      }

      const payload = { ok: true, budget: header, lines: lineRecords };
      stmts.push(
        buildIdempotencyStmt(env.DB, businessId, idemKey, 'budgets', header.id, payload, nowIso)
      );
      await runBatch(env.DB, stmts);

      return jsonResponse(payload);
    });

    // 5. Compute budget variance (actual - budget), favourable/unfavourable, % variance, year-end forecast
    router.get('/api/v2/budgets/:id/variance', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const budgetId = String(params.id || '').trim();
      const asOfPeriodYm =
        cleanText(url.searchParams.get('as_of_period_ym'), 7) || periodYmFromDate();

      const headerRow = await env.DB.prepare(
        'SELECT * FROM budgets WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, budgetId)
        .first<Record<string, unknown>>();
      if (!headerRow) {
        throw new GuardError(404, 'BUDGET_NOT_FOUND', 'Budget not found.');
      }

      const budget = mapBudgetHeader(headerRow);
      const branchId = assertBranchBelongsToBusiness(ctx, budget.branch_id);
      requirePermission(ctx, 'reports.view', branchId);

      const [linesRes, rules, journalLinksRes] = await Promise.all([
        env.DB.prepare(
          'SELECT * FROM budget_lines WHERE business_id = ? AND budget_id = ? AND branch_id = ? ORDER BY period_ym ASC, line_code ASC LIMIT 200'
        )
          .bind(businessId, budget.id, budget.branch_id)
          .all<Record<string, unknown>>(),
        loadBudgetRules(env.DB, businessId),
        env.DB.prepare(
          'SELECT id, budget_line_id, journal_id, event_type, amount_minor, entry_date, created_at FROM budget_journal_links WHERE business_id = ? AND budget_id = ? ORDER BY entry_date DESC LIMIT 50'
        )
          .bind(businessId, budget.id)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
      ]);

      const lines = (linesRes.results || []).map(mapBudgetLine);
      const alertRule = resolveEffectiveBudgetRule(
        rules,
        'BUDGET_VARIANCE_ALERT_THRESHOLD_BPS',
        `${asOfPeriodYm}-28`,
        budget.legal_entity_id
      );
      const alertThresholdBps = alertRule?.rule_value_bps ?? 1000;

      const actualsByLineId = await loadActualsForBudgetLines(
        env.DB,
        businessId,
        budget,
        lines,
        asOfPeriodYm
      );

      const summary = evaluateBudgetVariance({
        budget,
        lines,
        actualsByLineId,
        asOfPeriodYm,
        alertThresholdBps,
      });

      return jsonResponse({
        ok: true,
        summary,
        alert_rule_verification_status: alertRule?.verification_status || 'NEEDS_VERIFICATION',
        journal_links: journalLinksRes.results || [],
      });
    });

    // 6. Save management commentary, root cause, corrective action, forecast override, or workflow status
    router.post('/api/v2/budgets/:id/commentary', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);

      const budgetId = String(params.id || '').trim();
      const existing = await env.DB.prepare(
        'SELECT * FROM budgets WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, budgetId)
        .first<Record<string, unknown>>();
      if (!existing) {
        throw new GuardError(404, 'BUDGET_NOT_FOUND', 'Budget not found.');
      }
      const branchId = assertBranchBelongsToBusiness(ctx, existing.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const lineId = cleanText(body.budget_line_id, 64);
      if (lineId) {
        const line = await env.DB.prepare('SELECT branch_id FROM budget_lines WHERE business_id = ? AND budget_id = ? AND id = ? LIMIT 1').bind(businessId, budgetId, lineId).first<{ branch_id: string }>();
        if (!line) throw new GuardError(404, 'BUDGET_LINE_NOT_FOUND', 'Budget line not found.');
        assertBranchBelongsToBusiness(ctx, line.branch_id);
        if (line.branch_id !== branchId) throw new GuardError(403, 'FORBIDDEN', 'Budget line is outside the budget branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const nowIso = new Date().toISOString();
      const commentary = cleanText(body.management_commentary, 2000);
      const rootCause = cleanText(body.variance_root_cause, 1000);
      const correctiveAction = cleanText(body.corrective_action, 1000);
      const forecastOverride = toNullableIntMinor(body.forecast_override_minor);
      const actualOverride = toNullableIntMinor(body.actual_override_minor);
      const actualDriverQty =
        body.actual_driver_qty !== undefined && body.actual_driver_qty !== null
          ? Number(body.actual_driver_qty)
          : null;

      const stmts: D1Statement[] = [];
      if (lineId) {
        stmts.push(
          env.DB.prepare(
            `UPDATE budget_lines
             SET management_commentary = COALESCE(?, management_commentary),
                 variance_root_cause = COALESCE(?, variance_root_cause),
                 corrective_action = COALESCE(?, corrective_action),
                 forecast_override_minor = CASE WHEN ? IS NOT NULL THEN ? ELSE forecast_override_minor END,
                 actual_override_minor = CASE WHEN ? IS NOT NULL THEN ? ELSE actual_override_minor END,
                 actual_driver_qty = CASE WHEN ? IS NOT NULL THEN ? ELSE actual_driver_qty END,
                 commented_by = ?,
                 commented_at = ?,
                 updated_at = ?
             WHERE business_id = ? AND budget_id = ? AND id = ?`
          ).bind(
            commentary,
            rootCause,
            correctiveAction,
            forecastOverride,
            forecastOverride,
            actualOverride,
            actualOverride,
            actualDriverQty,
            actualDriverQty,
            ctx.uid,
            nowIso,
            nowIso,
            businessId,
            budgetId,
            lineId
          )
        );
      } else {
        const nextStatus = body.status ? normalizeStatus(body.status) : normalizeStatus(existing.status);
        const nextMethod = body.forecast_method
          ? normalizeForecastMethod(body.forecast_method)
          : normalizeForecastMethod(existing.forecast_method);
        stmts.push(
          env.DB.prepare(
            `UPDATE budgets
             SET status = ?,
                 forecast_method = ?,
                 forecast_override_minor = CASE WHEN ? IS NOT NULL THEN ? ELSE forecast_override_minor END,
                 management_commentary = COALESCE(?, management_commentary),
                 variance_root_cause = COALESCE(?, variance_root_cause),
                 corrective_action = COALESCE(?, corrective_action),
                 commented_by = ?,
                 commented_at = ?,
                 approved_by = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_by END,
                 approved_at = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_at END,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(
            nextStatus,
            nextMethod,
            forecastOverride,
            forecastOverride,
            commentary,
            rootCause,
            correctiveAction,
            ctx.uid,
            nowIso,
            nextStatus,
            ctx.uid,
            nextStatus,
            nowIso,
            nowIso,
            businessId,
            budgetId
          )
        );
      }

      const payload = { ok: true, budget_id: budgetId, budget_line_id: lineId, updated_at: nowIso };
      stmts.push(
        buildIdempotencyStmt(env.DB, businessId, idemKey, 'budget_commentary', budgetId, payload, nowIso)
      );
      await runBatch(env.DB, stmts);

      return jsonResponse(payload);
    });

    // 7. Post a balanced financial journal tied to a budget/capex event via src/shared/erpAccounting.ts
    router.post('/api/v2/budgets/:id/post-event', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);

      const budgetId = String(params.id || '').trim();
      const budgetRow = await env.DB.prepare(
        'SELECT * FROM budgets WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, budgetId)
        .first<Record<string, unknown>>();
      if (!budgetRow) {
        throw new GuardError(404, 'BUDGET_NOT_FOUND', 'Budget not found.');
      }

      const branchId = assertBranchBelongsToBusiness(ctx, budgetRow.branch_id);
      if (body.branch_id && assertBranchBelongsToBusiness(ctx, body.branch_id) !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Budget event branch must match the budget branch.');
      }
      requirePermission(ctx, 'ledger.post', branchId);
      const lineId = cleanText(body.budget_line_id, 64);
      if (lineId) {
        const line = await env.DB.prepare('SELECT branch_id FROM budget_lines WHERE business_id = ? AND budget_id = ? AND id = ? LIMIT 1').bind(businessId, budgetId, lineId).first<{ branch_id: string }>();
        if (!line) throw new GuardError(404, 'BUDGET_LINE_NOT_FOUND', 'Budget line not found.');
        assertBranchBelongsToBusiness(ctx, line.branch_id);
        if (line.branch_id !== branchId) throw new GuardError(403, 'FORBIDDEN', 'Budget line is outside the selected branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
      const amountMinor = toIntMinor(body.amount_minor);
      if (amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be a positive integer.');
      }

      const debitAccount = cleanText(body.debit_account_code, 24) || '5230';
      const creditAccount = cleanText(body.credit_account_code, 24) || '1030';
      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const memo =
        cleanText(body.memo, 200) || `Budget actual posting: ${String(budgetRow.name || budgetId)}`;
      const sourceType =
        body.source_type === 'FIXED_ASSET_ACQ' ||
        body.source_type === 'ACCRUAL' ||
        body.source_type === 'MANUAL'
          ? body.source_type
          : 'EXPENSE';

      const journalInput = buildBudgetEventJournalInput({
        business_id: businessId,
        legal_entity_id: String(budgetRow.legal_entity_id || ctx.legal_entity_id),
        branch_id: branchId,
        budget_id: budgetId,
        budget_line_id: lineId,
        entry_date: entryDate,
        debit_account_code: debitAccount,
        credit_account_code: creditAccount,
        amount_minor: amountMinor,
        memo,
        source_type: sourceType,
        created_by: ctx.uid,
      });

      const nowIso = new Date().toISOString();
      const linkId = cleanId(undefined, 'bjl');
      const linkStmt = env.DB.prepare(
        `INSERT INTO budget_journal_links (
          id, business_id, budget_id, budget_line_id, journal_id,
          event_type, amount_minor, entry_date, idempotency_key, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        linkId,
        businessId,
        budgetId,
        lineId,
        journalInput.id,
        sourceType,
        amountMinor,
        entryDate,
        idemKey,
        ctx.uid,
        nowIso
      );

      const posted = await postJournal(env.DB, journalInput, idemKey, {
        extraStatements: [linkStmt],
      });

      const payload = {
        ok: true,
        journal_id: posted.entry.id,
        total_debit_minor: posted.total_debit_minor,
        total_credit_minor: posted.total_credit_minor,
      };
      await runBatch(env.DB, [
        buildIdempotencyStmt(env.DB, businessId, idemKey, 'budget_journal_links', linkId, payload, nowIso),
      ]);

      return jsonResponse(payload);
    });

    // 8. List capital investment projects (heavy NPV/IRR/sensitivity/scenario math runs client-side)
    router.get('/api/v2/capital/projects', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const projectQuery = branchScope === '__consolidated__'
        ? env.DB.prepare('SELECT * FROM capital_projects WHERE business_id = ? ORDER BY updated_at DESC LIMIT 100').bind(businessId)
        : env.DB.prepare('SELECT * FROM capital_projects WHERE business_id = ? AND branch_id = ? ORDER BY updated_at DESC LIMIT 100').bind(businessId, branchScope);

      const [projRes, allRules] = await Promise.all([
        projectQuery
          .all<Record<string, unknown>>(),
        loadBudgetRules(env.DB, businessId),
      ]);
      const branchEntityId = branchScope === '__consolidated__'
        ? null
        : ctx.branch_legal_entity_map[branchScope] || ctx.legal_entity_id;
      const rules = branchEntityId
        ? allRules.filter((rule) => !rule.legal_entity_id || rule.legal_entity_id === branchEntityId)
        : allRules;

      return jsonResponse({
        ok: true,
        projects: projRes.results || [],
        rules,
      });
    });

    // 9. Create / update capital project
    router.post('/api/v2/capital/projects', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const legalEntityId = resolveLegalEntityForBranch(ctx, branchId, body.legal_entity_id);
      await assertDepartmentBelongsToBranch(env.DB, businessId, body.department_id, branchId);
      const linkedBudgetId = cleanText(body.budget_id, 64);
      if (linkedBudgetId) {
        const linkedBudget = await env.DB.prepare('SELECT branch_id FROM budgets WHERE business_id = ? AND id = ? LIMIT 1').bind(businessId, linkedBudgetId).first<{ branch_id: string }>();
        if (!linkedBudget) throw new GuardError(404, 'BUDGET_NOT_FOUND', 'Linked budget not found in this business.');
        assertBranchBelongsToBusiness(ctx, linkedBudget.branch_id);
        if (linkedBudget.branch_id !== branchId) throw new GuardError(403, 'FORBIDDEN', 'Linked budget is outside the project branch.');
      }
      const id = cleanId(body.id, 'cap');
      const existingProject = await env.DB.prepare('SELECT business_id, branch_id FROM capital_projects WHERE id = ? LIMIT 1').bind(id).first<{ business_id: string; branch_id: string }>();
      if (existingProject && existingProject.business_id !== businessId) throw new GuardError(409, 'RESOURCE_ID_CONFLICT', 'Capital project ID is already in use.');
      if (existingProject) assertBranchBelongsToBusiness(ctx, existingProject.branch_id);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const name = cleanText(body.name, 160);
      if (!name) {
        throw new GuardError(400, 'INVALID_PROJECT', 'Project name is required.');
      }

      const code = cleanText(body.code, 40) || id.toUpperCase();
      const rawFlows = Array.isArray(body.periodic_cash_flows_minor)
        ? body.periodic_cash_flows_minor.slice(0, 50).map((v) => toIntMinor(v))
        : [];
      if (rawFlows.length === 0) {
        throw new GuardError(400, 'INVALID_CASH_FLOWS', 'At least one periodic cash flow is required.');
      }
      const scenariosJson = Array.isArray(body.scenarios)
        ? JSON.stringify(body.scenarios.slice(0, 10))
        : null;
      const nowIso = new Date().toISOString();

      const project = {
        id,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        department_id: cleanText(body.department_id, 64),
        budget_id: cleanText(body.budget_id, 64),
        code,
        name,
        category: cleanText(body.category, 64) || 'EXPANSION',
        status: cleanText(body.status, 24) || 'EVALUATING',
        currency: (cleanText(body.currency, 8) || 'KES').toUpperCase(),
        initial_outlay_minor: Math.max(0, toIntMinor(body.initial_outlay_minor)),
        salvage_value_minor: toIntMinor(body.salvage_value_minor),
        project_life_periods: rawFlows.length,
        discount_rate_bps: toIntMinor(body.discount_rate_bps),
        finance_rate_bps: toIntMinor(body.finance_rate_bps, toIntMinor(body.discount_rate_bps)),
        reinvest_rate_bps: toIntMinor(body.reinvest_rate_bps, toIntMinor(body.discount_rate_bps)),
        tax_rate_bps: toIntMinor(body.tax_rate_bps),
        risk_free_rate_bps: toIntMinor(body.risk_free_rate_bps),
        beta_milli: toIntMinor(body.beta_milli, 1000),
        market_risk_premium_bps: toIntMinor(body.market_risk_premium_bps),
        equity_value_minor: Math.max(0, toIntMinor(body.equity_value_minor)),
        debt_value_minor: Math.max(0, toIntMinor(body.debt_value_minor)),
        pre_tax_cost_of_debt_bps: toIntMinor(body.pre_tax_cost_of_debt_bps),
        cash_flows_json: JSON.stringify(rawFlows),
        scenarios_json: scenariosJson,
        management_commentary: cleanText(body.management_commentary, 2000),
        created_by: ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, project };
      await runBatch(env.DB, [
        env.DB.prepare(
          `INSERT INTO capital_projects (
            id, business_id, legal_entity_id, branch_id, department_id, budget_id,
            code, name, category, status, currency, initial_outlay_minor, salvage_value_minor,
            project_life_periods, discount_rate_bps, finance_rate_bps, reinvest_rate_bps,
            tax_rate_bps, risk_free_rate_bps, beta_milli, market_risk_premium_bps,
            equity_value_minor, debt_value_minor, pre_tax_cost_of_debt_bps,
            cash_flows_json, scenarios_json, management_commentary,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            department_id = excluded.department_id,
            budget_id = excluded.budget_id,
            name = excluded.name,
            category = excluded.category,
            status = excluded.status,
            initial_outlay_minor = excluded.initial_outlay_minor,
            salvage_value_minor = excluded.salvage_value_minor,
            project_life_periods = excluded.project_life_periods,
            discount_rate_bps = excluded.discount_rate_bps,
            finance_rate_bps = excluded.finance_rate_bps,
            reinvest_rate_bps = excluded.reinvest_rate_bps,
            tax_rate_bps = excluded.tax_rate_bps,
            risk_free_rate_bps = excluded.risk_free_rate_bps,
            beta_milli = excluded.beta_milli,
            market_risk_premium_bps = excluded.market_risk_premium_bps,
            equity_value_minor = excluded.equity_value_minor,
            debt_value_minor = excluded.debt_value_minor,
            pre_tax_cost_of_debt_bps = excluded.pre_tax_cost_of_debt_bps,
            cash_flows_json = excluded.cash_flows_json,
            scenarios_json = excluded.scenarios_json,
            management_commentary = excluded.management_commentary,
            updated_at = excluded.updated_at`
        ).bind(
          project.id,
          project.business_id,
          project.legal_entity_id,
          project.branch_id,
          project.department_id,
          project.budget_id,
          project.code,
          project.name,
          project.category,
          project.status,
          project.currency,
          project.initial_outlay_minor,
          project.salvage_value_minor,
          project.project_life_periods,
          project.discount_rate_bps,
          project.finance_rate_bps,
          project.reinvest_rate_bps,
          project.tax_rate_bps,
          project.risk_free_rate_bps,
          project.beta_milli,
          project.market_risk_premium_bps,
          project.equity_value_minor,
          project.debt_value_minor,
          project.pre_tax_cost_of_debt_bps,
          project.cash_flows_json,
          project.scenarios_json,
          project.management_commentary,
          project.created_by,
          project.created_at,
          project.updated_at
        ),
        buildIdempotencyStmt(env.DB, businessId, idemKey, 'capital_projects', project.id, payload, nowIso),
      ]);

      return jsonResponse(payload);
    });

    // 10. Approve capital project & optionally post initial capex capitalisation journal
    router.post('/api/v2/capital/projects/:id/approve', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idemKey = requireIdempotencyKey(request, body);
      const projectId = String(params.id || '').trim();
      const row = await env.DB.prepare(
        'SELECT * FROM capital_projects WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, projectId)
        .first<Record<string, unknown>>();
      if (!row) {
        throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Capital project not found.');
      }

      const branchId = assertBranchBelongsToBusiness(ctx, row.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      if (row.budget_id) {
        const linkedBudget = await env.DB.prepare('SELECT branch_id FROM budgets WHERE business_id = ? AND id = ? LIMIT 1').bind(businessId, row.budget_id).first<{ branch_id: string }>();
        if (!linkedBudget) throw new GuardError(409, 'INVALID_PROJECT_BUDGET', 'Linked budget is not available in this business.');
        assertBranchBelongsToBusiness(ctx, linkedBudget.branch_id);
        if (linkedBudget.branch_id !== branchId) throw new GuardError(403, 'FORBIDDEN', 'Linked budget is outside the project branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
      const nowIso = new Date().toISOString();
      const postCapexJournal = Boolean(body.post_journal);
      const outlayMinor = toIntMinor(body.amount_minor, toIntMinor(row.initial_outlay_minor));
      let journalId: string | null = null;

      const updateProjectStmt = env.DB.prepare(
        `UPDATE capital_projects
         SET status = 'APPROVED',
             approved_journal_id = COALESCE(?, approved_journal_id),
             approved_by = ?,
             approved_at = ?,
             updated_at = ?
         WHERE business_id = ? AND id = ?`
      );

      if (postCapexJournal && outlayMinor > 0) {
        const debitAcct = cleanText(body.asset_account_code, 24) || '1500';
        const creditAcct = cleanText(body.funding_account_code, 24) || '1030';
        const entryDate = cleanText(body.entry_date, 10) || nowIso.slice(0, 10);
        const jInput = buildBudgetEventJournalInput({
          business_id: businessId,
          legal_entity_id: String(row.legal_entity_id || ctx.legal_entity_id),
          branch_id: branchId,
          budget_id: String(row.budget_id || projectId),
          budget_line_id: projectId,
          entry_date: entryDate,
          debit_account_code: debitAcct,
          credit_account_code: creditAcct,
          amount_minor: outlayMinor,
          memo: `Capital project approved: ${String(row.name || projectId)}`,
          source_type: 'FIXED_ASSET_ACQ',
          created_by: ctx.uid,
        });
        const posted = await postJournal(env.DB, jInput, idemKey, {
          extraStatements: [
            updateProjectStmt.bind(jInput.id, ctx.uid, nowIso, nowIso, businessId, projectId),
          ],
        });
        journalId = posted.entry.id;
      } else {
        await updateProjectStmt.bind(null, ctx.uid, nowIso, nowIso, businessId, projectId).run();
      }

      const payload = { ok: true, project_id: projectId, status: 'APPROVED', journal_id: journalId };
      await runBatch(env.DB, [
        buildIdempotencyStmt(env.DB, businessId, idemKey, 'capital_projects', projectId, payload, nowIso),
      ]);

      return jsonResponse(payload);
    });
  },
};
