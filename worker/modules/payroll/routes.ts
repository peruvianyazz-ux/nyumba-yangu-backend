import { canManageRole, isBranchBoundRole } from '../../../src/shared/orgRbac/assignableRoles.ts';
import { makeJournalId } from '../../../src/shared/accounting/posting.ts';
import {
  assertLeaveDecisionAllowed,
  assertPayChangeDecisionAllowed,
  buildLoanDisbursementJournalInput,
  buildP9AnnualTaxCard,
  buildPayrollAccrualJournalInput,
  buildPayrollPaymentJournalInput,
  buildStatutoryRemittanceJournalInput,
  buildStatutoryReturnExport,
  comparePayrollToBudget,
  computePayrollRun,
  PayrollEngineError,
  PAYROLL_ACCOUNT_CODES,
  periodYmFromDate,
  seedPayrollCoaAccounts,
  type AttendanceStatus,
  type DeductionCalcMode,
  type DeductionCategory,
  type HrAttendanceLogRow,
  type HrContractRow,
  type HrEmployeeDeductionRow,
  type HrEmployeeRow,
  type HrLeaveBalanceRow,
  type HrLeaveRequestRow,
  type HrLeaveTypeRow,
  type HrLoanAdvanceRow,
  type HrPayChangeRequestRow,
  type LoanType,
  type PayChangeType,
  type PayrollBudgetRow,
  type PayrollContractType,
  type PayrollDeductionTypeRow,
  type PayrollEmployeeStatus,
  type PayrollEmploymentType,
  type PayrollPayeBandRow,
  type PayrollPaymentMethod,
  type PayrollStatutoryRuleRow,
  type PayrollVerificationStatus,
  type StatutoryReturnType,
  type StatutoryRuleFamily,
  type StoredPayrollRunRow,
  type StoredPayslipRow,
} from '../../../src/shared/payroll/engine.ts';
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
import { postJournal } from '../accounting/posting.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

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

function assertBranchBelongsToBusiness(ctx: BusinessContext, branchId: unknown): string {
  return resolveTenantBranchId(ctx, branchId);
}

function isBranchRestrictedActor(ctx: BusinessContext): boolean {
  if (ctx.is_platform_admin) return false;
  if (ctx.role === 'owner' && ctx.assignments.length === 0) return false;
  const hasBroadScope = ctx.assignments.some(
    (a) =>
      a.active &&
      (a.scope_type === 'organisation' || a.scope_type === 'entity' || a.scope_type === 'business')
  );
  if (hasBroadScope) return false;
  return ctx.assignments.some((a) => a.active && a.scope_type === 'branch') || isBranchBoundRole(ctx.role);
}

function resolveOptionalBranchFilter(
  ctx: BusinessContext,
  requestedBranch: unknown,
  permission: string
): string | undefined {
  const raw = typeof requestedBranch === 'string' ? requestedBranch.trim() : '';
  if (raw) {
    const branchId = assertBranchBelongsToBusiness(ctx, raw);
    requirePermission(ctx, permission, branchId);
    return branchId;
  }
  if (isBranchRestrictedActor(ctx)) {
    const branchId = assertBranchBelongsToBusiness(ctx, undefined);
    requirePermission(ctx, permission, branchId);
    return branchId;
  }
  requirePermission(ctx, permission);
  return undefined;
}

function resolveRequestedBranch(
  ctx: BusinessContext,
  requestedBranch: unknown,
  permission: string
): string | undefined {
  const raw = typeof requestedBranch === 'string' ? requestedBranch.trim() : '';
  if (!raw) return undefined;
  const branchId = assertBranchBelongsToBusiness(ctx, raw);
  requirePermission(ctx, permission, branchId);
  return branchId;
}

function requireIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const b =
    typeof body.idempotency_key === 'string'
      ? body.idempotency_key.trim().slice(0, 128)
      : '';
  if (!b) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return b;
}

function makePayrollId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function parseMinor(rawMinor: unknown, rawKes?: unknown): number {
  if (rawMinor !== undefined && rawMinor !== null && rawMinor !== '') {
    const n = Number(rawMinor);
    if (!Number.isFinite(n)) return 0;
    return Math.trunc(n);
  }
  if (rawKes !== undefined && rawKes !== null && rawKes !== '') {
    const k = Number(rawKes);
    if (!Number.isFinite(k)) return 0;
    return Math.round(k * 100);
  }
  return 0;
}

async function execBatches(db: Env['DB'], stmts: D1Statement[]): Promise<void> {
  if (stmts.length === 0) return;
  for (let i = 0; i < stmts.length; i += 100) {
    const chunk = stmts.slice(i, i + 100);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

async function checkSyncIdempotency(
  db: Env['DB'],
  businessId: string,
  tableName: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare(
      `SELECT result_json FROM sync_idempotency
       WHERE business_id = ? AND idempotency_key = ? AND table_name = ?
       LIMIT 1`
    )
    .bind(businessId, idempotencyKey, tableName)
    .first<{ result_json: string | null }>()
    .catch(() => null);
  if (!row) return null;
  if (row.result_json) {
    try {
      return JSON.parse(row.result_json) as Record<string, unknown>;
    } catch {
      return { deduplicated: true };
    }
  }
  return { deduplicated: true };
}

function buildSyncIdempotencyStmt(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: Record<string, unknown>,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + 86_400;
  return db
    .prepare(
      `INSERT OR IGNORE INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)`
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

function rethrowPayrollError(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof PayrollEngineError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

export async function ensurePayrollSeed(
  db: Env['DB'],
  businessId: string,
  nowIso: string
): Promise<void> {
  const existing = await db
    .prepare('SELECT id FROM payroll_statutory_rules WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (existing) return;

  const stmts: D1Statement[] = [];
  for (const acc of seedPayrollCoaAccounts(businessId)) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?)`
        )
        .bind(
          businessId,
          acc.account_code,
          acc.name,
          acc.account_type,
          acc.normal_side,
          acc.normal_balance || acc.normal_side,
          acc.parent_code || null,
          acc.level || 3,
          acc.subtype || 'payroll',
          acc.vertical_tag || 'core',
          JSON.stringify(acc.tags || ['core', 'payroll']),
          nowIso,
          nowIso
        )
    );
  }

  const leaveSeeds: Array<{ code: string; name: string; isPaid: number; note: string }> = [
    {
      code: 'ANNUAL',
      name: 'Annual Leave (Verify Entitlement)',
      isPaid: 1,
      note: 'Placeholder 0 days. Verify Employment Act statutory entitlement before approving.',
    },
    {
      code: 'SICK',
      name: 'Sick Leave (Verify Entitlement)',
      isPaid: 1,
      note: 'Placeholder 0 days. Verify statutory sick leave rules before approving.',
    },
    {
      code: 'UNPAID',
      name: 'Unpaid Leave',
      isPaid: 0,
      note: 'Unpaid leave days prorate monthly basic pay.',
    },
  ];
  for (const lt of leaveSeeds) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO hr_leave_types (
            id, business_id, code, name, annual_entitlement_days_milli, is_paid,
            carry_forward_max_days_milli, verification_status, active, note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 0, ?, 0, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
        )
        .bind(
          `lt_${lt.code.toLowerCase()}_${businessId}`,
          businessId,
          lt.code,
          lt.name,
          lt.isPaid,
          lt.note,
          nowIso,
          nowIso
        )
    );
  }

  const statSeeds: Array<{
    id: string;
    code: string;
    name: string;
    family: StatutoryRuleFamily;
    taxDed: number;
    note: string;
  }> = [
    {
      id: `psr_paye_pers_${businessId}`,
      code: 'PAYE_PERSONAL_RELIEF',
      name: 'PAYE Personal Relief (Verify Monthly Minor)',
      family: 'PAYE_RELIEF',
      taxDed: 0,
      note: 'Placeholder (0 minor). Verify statutory monthly personal relief and mark VERIFIED.',
    },
    {
      id: `psr_paye_ins_${businessId}`,
      code: 'PAYE_INSURANCE_RELIEF',
      name: 'PAYE Insurance Relief (Verify % & Cap)',
      family: 'PAYE_RELIEF',
      taxDed: 0,
      note: 'Placeholder (0 bps / 0 cap). Verify statutory insurance relief rate and cap.',
    },
    {
      id: `psr_paye_ahlr_${businessId}`,
      code: 'PAYE_HOUSING_LEVY_RELIEF',
      name: 'PAYE Affordable Housing Relief (Verify Rule)',
      family: 'PAYE_RELIEF',
      taxDed: 0,
      note: 'Placeholder (0 bps / 0 cap). Verify housing levy tax deductibility or relief.',
    },
    {
      id: `psr_nssf_t1_${businessId}`,
      code: 'NSSF_TIER_1',
      name: 'NSSF Tier I (Verify LEL & Rate)',
      family: 'NSSF',
      taxDed: 1,
      note: 'Placeholder (0 bps / 0 limits). Verify NSSF Act Tier I limit and rate.',
    },
    {
      id: `psr_nssf_t2_${businessId}`,
      code: 'NSSF_TIER_2',
      name: 'NSSF Tier II (Verify UEL & Rate)',
      family: 'NSSF',
      taxDed: 1,
      note: 'Placeholder (0 bps / 0 limits). Verify NSSF Act Tier II limit and rate.',
    },
    {
      id: `psr_shif_${businessId}`,
      code: 'SHIF',
      name: 'SHIF Contribution (Verify Rate & Minimum)',
      family: 'SHIF',
      taxDed: 1,
      note: 'Placeholder (0 bps / 0 floor). Verify SHIF rate, minimum floor, and tax deductibility.',
    },
    {
      id: `psr_ahl_${businessId}`,
      code: 'HOUSING_LEVY',
      name: 'Affordable Housing Levy (Verify Employee & Employer Rate)',
      family: 'HOUSING_LEVY',
      taxDed: 1,
      note: 'Placeholder (0 bps). Verify Affordable Housing Act rate and tax deductibility.',
    },
    {
      id: `psr_nita_${businessId}`,
      code: 'NITA_LEVY',
      name: 'NITA Training Levy (Verify Employer Monthly Levy)',
      family: 'NITA',
      taxDed: 0,
      note: 'Placeholder (0 minor). Verify NITA employer levy per employee.',
    },
  ];
  for (const s of statSeeds) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO payroll_statutory_rules (
            id, business_id, rule_code, rule_name, rule_family, rule_version,
            rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor,
            relief_pct_bps, relief_cap_minor, employer_rate_bps, employer_fixed_minor,
            is_tax_deductible, effective_from, effective_to, verification_status,
            active, note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'placeholder-v1-2025-01-01', 0, 0, 0, NULL, 0, 0, 0, 0, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, 'seed:payroll', ?, ?)`
        )
        .bind(s.id, businessId, s.code, s.name, s.family, s.taxDed, s.note, nowIso, nowIso)
    );
  }

  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO payroll_paye_bands (
          id, business_id, rule_version, band_order, lower_minor, upper_minor, rate_bps,
          effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
        ) VALUES (?, ?, 'placeholder-v1-2025-01-01', 1, 0, NULL, 0, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder PAYE band (0 bps). Configure effective-dated KRA PAYE bands and mark VERIFIED.', 'seed:payroll', ?, ?)`
      )
      .bind(`payeb_1_${businessId}`, businessId, nowIso, nowIso)
  );

  await execBatches(db, stmts);
}

async function loadPayrollComputationInputs(
  db: Env['DB'],
  businessId: string,
  periodYm: string,
  branchFilter?: string
) {
  const [
    employeesRes,
    contractsRes,
    rulesRes,
    bandsRes,
    dedTypesRes,
    empDedsRes,
    loansRes,
    attRes,
    leaveRes,
  ] = await Promise.all([
    branchFilter
      ? db
          .prepare(
            `SELECT * FROM hr_employees
             WHERE business_id = ? AND branch_id = ?
             ORDER BY full_name ASC
             LIMIT 200`
          )
          .bind(businessId, branchFilter)
          .all<HrEmployeeRow>()
      : db
          .prepare(
            `SELECT * FROM hr_employees
             WHERE business_id = ?
             ORDER BY full_name ASC
             LIMIT 200`
          )
          .bind(businessId)
          .all<HrEmployeeRow>(),
    branchFilter
      ? db
          .prepare(
            `SELECT * FROM hr_contracts
             WHERE business_id = ? AND branch_id = ?
             ORDER BY start_date DESC, created_at DESC
             LIMIT 300`
          )
          .bind(businessId, branchFilter)
          .all<HrContractRow>()
      : db
          .prepare(
            `SELECT * FROM hr_contracts
             WHERE business_id = ?
             ORDER BY start_date DESC, created_at DESC
             LIMIT 300`
          )
          .bind(businessId)
          .all<HrContractRow>(),
    db
      .prepare(
        `SELECT * FROM payroll_statutory_rules
         WHERE business_id = ?
         ORDER BY rule_code ASC, effective_from DESC
         LIMIT 100`
      )
      .bind(businessId)
      .all<PayrollStatutoryRuleRow>(),
    db
      .prepare(
        `SELECT * FROM payroll_paye_bands
         WHERE business_id = ?
         ORDER BY effective_from DESC, band_order ASC
         LIMIT 100`
      )
      .bind(businessId)
      .all<PayrollPayeBandRow>(),
    db
      .prepare(
        `SELECT * FROM payroll_deduction_types
         WHERE business_id = ?
         ORDER BY code ASC
         LIMIT 100`
      )
      .bind(businessId)
      .all<PayrollDeductionTypeRow>(),
    branchFilter
      ? db
          .prepare(
            `SELECT * FROM hr_employee_deductions
             WHERE business_id = ? AND active = 1
               AND employee_id IN (
                 SELECT id FROM hr_employees WHERE business_id = ? AND branch_id = ?
               )
             LIMIT 500`
          )
          .bind(businessId, businessId, branchFilter)
          .all<HrEmployeeDeductionRow>()
      : db
          .prepare(
            `SELECT * FROM hr_employee_deductions
             WHERE business_id = ? AND active = 1
             LIMIT 500`
          )
          .bind(businessId)
          .all<HrEmployeeDeductionRow>(),
    branchFilter
      ? db
          .prepare(
            `SELECT * FROM hr_loans_advances
             WHERE business_id = ? AND branch_id = ? AND status = 'ACTIVE' AND balance_minor > 0
             ORDER BY disbursement_date ASC
             LIMIT 200`
          )
          .bind(businessId, branchFilter)
          .all<HrLoanAdvanceRow>()
      : db
          .prepare(
            `SELECT * FROM hr_loans_advances
             WHERE business_id = ? AND status = 'ACTIVE' AND balance_minor > 0
             ORDER BY disbursement_date ASC
             LIMIT 200`
          )
          .bind(businessId)
          .all<HrLoanAdvanceRow>(),
    branchFilter
      ? db
          .prepare(
            `SELECT * FROM hr_attendance_logs
             WHERE business_id = ? AND branch_id = ? AND period_ym = ?
             ORDER BY work_date DESC
             LIMIT 500`
          )
          .bind(businessId, branchFilter, periodYm)
          .all<HrAttendanceLogRow>()
      : db
          .prepare(
            `SELECT * FROM hr_attendance_logs
             WHERE business_id = ? AND period_ym = ?
             ORDER BY work_date DESC
             LIMIT 500`
          )
          .bind(businessId, periodYm)
          .all<HrAttendanceLogRow>(),
    branchFilter
      ? db
          .prepare(
            `SELECT lr.employee_id, lr.days_milli, lt.is_paid
             FROM hr_leave_requests lr
             JOIN hr_leave_types lt ON lt.id = lr.leave_type_id AND lt.business_id = lr.business_id
             WHERE lr.business_id = ? AND lr.branch_id = ? AND lr.status = 'APPROVED'
               AND substr(lr.start_date, 1, 7) = ?
             LIMIT 300`
          )
          .bind(businessId, branchFilter, periodYm)
          .all<{ employee_id: string; days_milli: number; is_paid: number }>()
      : db
          .prepare(
            `SELECT lr.employee_id, lr.days_milli, lt.is_paid
             FROM hr_leave_requests lr
             JOIN hr_leave_types lt ON lt.id = lr.leave_type_id AND lt.business_id = lr.business_id
             WHERE lr.business_id = ? AND lr.status = 'APPROVED'
               AND substr(lr.start_date, 1, 7) = ?
             LIMIT 300`
          )
          .bind(businessId, periodYm)
          .all<{ employee_id: string; days_milli: number; is_paid: number }>(),
  ]);

  const unpaidLeaveByEmployeeMilli: Record<string, number> = {};
  for (const lr of leaveRes.results || []) {
    if (Number(lr.is_paid) === 0) {
      unpaidLeaveByEmployeeMilli[lr.employee_id] =
        (unpaidLeaveByEmployeeMilli[lr.employee_id] || 0) + Number(lr.days_milli || 0);
    }
  }

  return {
    employees: employeesRes.results || [],
    contracts: contractsRes.results || [],
    rules: rulesRes.results || [],
    bands: bandsRes.results || [],
    deductionTypes: dedTypesRes.results || [],
    employeeDeductions: empDedsRes.results || [],
    activeLoans: loansRes.results || [],
    attendanceLogs: attRes.results || [],
    unpaidLeaveByEmployeeMilli,
  };
}

export const payrollModule: WorkerModule = {
  name: 'payroll_hr',
  register(router) {
    // 1. Overview
    router.get('/api/v2/payroll/overview', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchFilter = resolveOptionalBranchFilter(
        ctx,
        url.searchParams.get('branch_id'),
        'reports.view'
      );
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm =
        (url.searchParams.get('period_ym') || '').trim() || periodYmFromDate();
      const leaveYear = Number.parseInt(periodYm.slice(0, 4), 10) || new Date().getUTCFullYear();
      const nowIso = new Date().toISOString();

      await ensurePayrollSeed(env.DB, businessId, nowIso);

      const [
        inputs,
        payChangesRes,
        leaveTypesRes,
        leaveBalancesRes,
        leaveRequestsRes,
        allLoansRes,
        runsRes,
        payslipsRes,
        budgetsRes,
      ] = await Promise.all([
        loadPayrollComputationInputs(env.DB, businessId, periodYm, branchFilter),
        (branchFilter
          ? env.DB
              .prepare(
                `SELECT * FROM hr_pay_change_requests
                 WHERE business_id = ? AND branch_id = ?
                 ORDER BY created_at DESC
                 LIMIT 100`
              )
              .bind(businessId, branchFilter)
          : env.DB
              .prepare(
                `SELECT * FROM hr_pay_change_requests
                 WHERE business_id = ?
                 ORDER BY created_at DESC
                 LIMIT 100`
              )
              .bind(businessId)
        ).all<HrPayChangeRequestRow>(),
        env.DB
          .prepare(
            `SELECT * FROM hr_leave_types
             WHERE business_id = ?
             ORDER BY code ASC
             LIMIT 50`
          )
          .bind(businessId)
          .all<HrLeaveTypeRow>(),
        (branchFilter
          ? env.DB
              .prepare(
                `SELECT * FROM hr_leave_balances
                 WHERE business_id = ? AND branch_id = ? AND leave_year = ?
                 LIMIT 300`
              )
              .bind(businessId, branchFilter, leaveYear)
          : env.DB
              .prepare(
                `SELECT * FROM hr_leave_balances
                 WHERE business_id = ? AND leave_year = ?
                 LIMIT 300`
              )
              .bind(businessId, leaveYear)
        ).all<HrLeaveBalanceRow>(),
        (branchFilter
          ? env.DB
              .prepare(
                `SELECT * FROM hr_leave_requests
                 WHERE business_id = ? AND branch_id = ?
                 ORDER BY created_at DESC
                 LIMIT 100`
              )
              .bind(businessId, branchFilter)
          : env.DB
              .prepare(
                `SELECT * FROM hr_leave_requests
                 WHERE business_id = ?
                 ORDER BY created_at DESC
                 LIMIT 100`
              )
              .bind(businessId)
        ).all<HrLeaveRequestRow>(),
        (branchFilter
          ? env.DB
              .prepare(
                `SELECT * FROM hr_loans_advances
                 WHERE business_id = ? AND branch_id = ?
                 ORDER BY created_at DESC
                 LIMIT 150`
              )
              .bind(businessId, branchFilter)
          : env.DB
              .prepare(
                `SELECT * FROM hr_loans_advances
                 WHERE business_id = ?
                 ORDER BY created_at DESC
                 LIMIT 150`
              )
              .bind(businessId)
        ).all<HrLoanAdvanceRow>(),
        (branchFilter
          ? env.DB
              .prepare(
                `SELECT * FROM payroll_runs
                 WHERE business_id = ? AND branch_id = ?
                 ORDER BY period_ym DESC, created_at DESC
                 LIMIT 48`
              )
              .bind(businessId, branchFilter)
          : env.DB
              .prepare(
                `SELECT * FROM payroll_runs
                 WHERE business_id = ?
                 ORDER BY period_ym DESC, created_at DESC
                 LIMIT 48`
              )
              .bind(businessId)
        ).all<StoredPayrollRunRow>(),
        (branchFilter
          ? env.DB
              .prepare(
                `SELECT * FROM payroll_payslips
                 WHERE business_id = ? AND branch_id = ? AND period_ym = ?
                 ORDER BY employee_name ASC
                 LIMIT 200`
              )
              .bind(businessId, branchFilter, periodYm)
          : env.DB
              .prepare(
                `SELECT * FROM payroll_payslips
                 WHERE business_id = ? AND period_ym = ?
                 ORDER BY employee_name ASC
                 LIMIT 200`
              )
              .bind(businessId, periodYm)
        ).all<StoredPayslipRow>(),
        (branchFilter
          ? env.DB
              .prepare(
                `SELECT * FROM hr_payroll_budgets
                 WHERE business_id = ? AND branch_id = ? AND period_ym = ?
                 ORDER BY department ASC
                 LIMIT 50`
              )
              .bind(businessId, branchFilter, periodYm)
          : env.DB
              .prepare(
                `SELECT * FROM hr_payroll_budgets
                 WHERE business_id = ? AND period_ym = ?
                 ORDER BY department ASC
                 LIMIT 50`
              )
              .bind(businessId, periodYm)
        ).all<PayrollBudgetRow>(),
      ]);

      const payslips = payslipsRes.results || [];
      const budgets = budgetsRes.results || [];
      const budgetComparison = comparePayrollToBudget({
        periodYm,
        budgets,
        payslips,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        leave_year: leaveYear,
        employees: inputs.employees,
        contracts: inputs.contracts,
        pay_change_requests: payChangesRes.results || [],
        leave_types: leaveTypesRes.results || [],
        leave_balances: leaveBalancesRes.results || [],
        leave_requests: leaveRequestsRes.results || [],
        attendance_logs: inputs.attendanceLogs,
        statutory_rules: inputs.rules,
        paye_bands: inputs.bands,
        deduction_types: inputs.deductionTypes,
        employee_deductions: inputs.employeeDeductions,
        loans: allLoansRes.results || [],
        payroll_runs: runsRes.results || [],
        payslips,
        budgets,
        budget_comparison: budgetComparison,
      });
    });

    // 2. Create / update employee
    router.post('/api/v2/payroll/employees', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'staff.manage', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'hr_employees', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const fullName = String(body.full_name || '').trim().slice(0, 120);
      let employeeCode = String(body.employee_code || '').trim().toUpperCase().slice(0, 32);
      if (!fullName) {
        throw new GuardError(400, 'INVALID_EMPLOYEE', 'full_name is required.');
      }

      const explicitId =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 64)
          : '';
      if (explicitId) {
        const existingEmp = await env.DB
          .prepare('SELECT id, business_id, branch_id FROM hr_employees WHERE id = ? LIMIT 1')
          .bind(explicitId)
          .first<{ id: string; business_id: string; branch_id: string }>();
        if (existingEmp) {
          if (existingEmp.business_id !== businessId) {
            throw new GuardError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
          }
          const existingBranch = assertBranchBelongsToBusiness(ctx, existingEmp.branch_id);
          requirePermission(ctx, 'staff.manage', existingBranch);
          if (existingBranch !== branchId) {
            throw new GuardError(403, 'FORBIDDEN', 'Employee belongs to a different branch.');
          }
        }
      }

      const staffId =
        typeof body.staff_id === 'string' && body.staff_id.trim()
          ? body.staff_id.trim().slice(0, 64)
          : null;
      let linkedEmployee: { id: string; branch_id: string; employee_code: string } | null = null;
      if (staffId) {
        const staffRow = await env.DB
          .prepare('SELECT id FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
          .bind(businessId, staffId)
          .first<{ id: string }>();
        if (!staffRow) {
          throw new GuardError(404, 'STAFF_NOT_FOUND', 'Referenced staff member not found.');
        }
        linkedEmployee = await env.DB
          .prepare('SELECT id, branch_id, employee_code FROM hr_employees WHERE business_id = ? AND staff_id = ? LIMIT 1')
          .bind(businessId, staffId)
          .first<{ id: string; branch_id: string; employee_code: string }>();
        if (linkedEmployee && explicitId && explicitId !== linkedEmployee.id) {
          throw new GuardError(
            409,
            'STAFF_ALREADY_LINKED',
            'This staff member already has an ERP employee record. Open that employee record instead of creating another.'
          );
        }
        if (linkedEmployee && linkedEmployee.branch_id !== branchId) {
          throw new GuardError(
            409,
            'EMPLOYEE_BRANCH_CONFLICT',
            'This employee is already assigned to another branch. Change the branch assignment explicitly before updating payroll details.'
          );
        }
      }

      const targetEmployeeId = explicitId || linkedEmployee?.id || '';
      const existingEmployee = targetEmployeeId
        ? await env.DB
            .prepare('SELECT * FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, targetEmployeeId)
            .first<Record<string, unknown>>()
        : null;
      const existingText = (key: string): string | null => {
        const value = body[key];
        if (typeof value === 'string') return value.trim() ? value.trim() : null;
        const stored = existingEmployee?.[key];
        return typeof stored === 'string' ? stored : null;
      };
      employeeCode = employeeCode || String(existingEmployee?.employee_code || '').trim().toUpperCase().slice(0, 32);
      if (!employeeCode) {
        throw new GuardError(400, 'INVALID_EMPLOYEE', 'employee_code is required for a new HR-only employee.');
      }
      const effectiveStaffId = staffId || (typeof existingEmployee?.staff_id === 'string' ? existingEmployee.staff_id : null);
      const nationalIdRaw = existingText('national_id');
      const nationalId = nationalIdRaw ? nationalIdRaw.toUpperCase().slice(0, 32) : null;
      if (nationalId) {
        const duplicateNationalId = await env.DB
          .prepare('SELECT id FROM hr_employees WHERE business_id = ? AND upper(trim(national_id)) = ? LIMIT 1')
          .bind(businessId, nationalId)
          .first<{ id: string }>();
        if (duplicateNationalId && duplicateNationalId.id !== targetEmployeeId) {
          throw new GuardError(
            409,
            'DUPLICATE_NATIONAL_ID',
            'That national ID is already registered to another employee in this business.'
          );
        }
      }

      const duplicateCode = await env.DB
        .prepare('SELECT id FROM hr_employees WHERE business_id = ? AND upper(trim(employee_code)) = upper(trim(?)) LIMIT 1')
        .bind(businessId, employeeCode)
        .first<{ id: string }>();
      if (duplicateCode && duplicateCode.id !== targetEmployeeId) {
        throw new GuardError(
          409,
          'DUPLICATE_EMPLOYEE_CODE',
          'That employee code is already assigned to another employee in this business.'
        );
      }

      const userUidRaw = existingText('user_uid');
      const userUid = userUidRaw ? userUidRaw.slice(0, 64) : null;
      if (userUid && userUid !== businessId && userUid !== ctx.uid) {
        const memberRole = await env.DB
          .prepare(
            'SELECT id FROM role_assignments WHERE business_id = ? AND subject_uid = ? AND active = 1 AND status = \'active\' AND (starts_at IS NULL OR starts_at <= ?) AND (expires_at IS NULL OR expires_at > ?) LIMIT 1'
          )
          .bind(businessId, userUid, new Date().toISOString(), new Date().toISOString())
          .first<{ id: string }>();
        if (!memberRole) {
          throw new GuardError(403, 'FORBIDDEN', 'user_uid does not belong to this business.');
        }
      }

      const id = targetEmployeeId || makePayrollId('emp');
      const empType = String(body.employment_type || existingEmployee?.employment_type || 'PERMANENT').toUpperCase() as PayrollEmploymentType;
      const payMethod = String(body.payment_method || existingEmployee?.payment_method || 'MPESA').toUpperCase() as PayrollPaymentMethod;
      const status = String(body.status || existingEmployee?.status || 'ACTIVE').toUpperCase() as PayrollEmployeeStatus;
      const verStatus: PayrollVerificationStatus =
        body.verification_status === 'VERIFIED' || (!body.verification_status && existingEmployee?.verification_status === 'VERIFIED')
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';
      const hireDate =
        typeof body.hire_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.hire_date.trim())
          ? body.hire_date.trim()
          : (typeof existingEmployee?.hire_date === 'string' ? existingEmployee.hire_date : new Date().toISOString().slice(0, 10));
      const nowIso = new Date().toISOString();

      const resultPayload = { employee_id: id, employee_code: employeeCode };
      await execBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hr_employees (
              id, business_id, branch_id, staff_id, user_uid, employee_code, full_name,
              national_id, kra_pin, nssf_no, shif_no, phone, email, department, job_title,
              employment_type, payment_method, bank_name, bank_account_no, mpesa_phone,
              hire_date, termination_date, status, verification_status, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              branch_id = excluded.branch_id,
              staff_id = COALESCE(excluded.staff_id, hr_employees.staff_id),
              user_uid = COALESCE(excluded.user_uid, hr_employees.user_uid),
              full_name = excluded.full_name,
              national_id = COALESCE(excluded.national_id, hr_employees.national_id),
              kra_pin = COALESCE(excluded.kra_pin, hr_employees.kra_pin),
              nssf_no = COALESCE(excluded.nssf_no, hr_employees.nssf_no),
              shif_no = COALESCE(excluded.shif_no, hr_employees.shif_no),
              phone = COALESCE(excluded.phone, hr_employees.phone),
              email = COALESCE(excluded.email, hr_employees.email),
              department = excluded.department,
              job_title = excluded.job_title,
              employment_type = excluded.employment_type,
              payment_method = excluded.payment_method,
              bank_name = COALESCE(excluded.bank_name, hr_employees.bank_name),
              bank_account_no = COALESCE(excluded.bank_account_no, hr_employees.bank_account_no),
              mpesa_phone = COALESCE(excluded.mpesa_phone, hr_employees.mpesa_phone),
              hire_date = excluded.hire_date,
              termination_date = COALESCE(excluded.termination_date, hr_employees.termination_date),
              status = excluded.status,
              verification_status = excluded.verification_status,
              updated_at = excluded.updated_at
            WHERE hr_employees.business_id = excluded.business_id`
          )
          .bind(
            id,
            businessId,
            branchId,
            effectiveStaffId,
            userUid,
            employeeCode,
            fullName,
            nationalId,
            existingText('kra_pin')?.toUpperCase().slice(0, 20) || null,
            existingText('nssf_no')?.slice(0, 32) || null,
            existingText('shif_no')?.slice(0, 32) || null,
            existingText('phone')?.slice(0, 32) || null,
            existingText('email')?.slice(0, 120) || null,
            String(body.department || existingEmployee?.department || 'Operations').trim().slice(0, 64) || 'Operations',
            String(body.job_title || existingEmployee?.job_title || 'Staff').trim().slice(0, 80) || 'Staff',
            ['PERMANENT', 'CONTRACT', 'CASUAL', 'INTERN'].includes(empType) ? empType : 'PERMANENT',
            ['BANK', 'MPESA', 'CASH'].includes(payMethod) ? payMethod : 'MPESA',
            existingText('bank_name')?.slice(0, 80) || null,
            existingText('bank_account_no')?.slice(0, 48) || null,
            existingText('mpesa_phone')?.slice(0, 32) || null,
            hireDate,
            existingText('termination_date')?.slice(0, 10) || null,
            ['ACTIVE', 'SUSPENDED', 'TERMINATED'].includes(status) ? status : 'ACTIVE',
            verStatus,
            ctx.staff_id || ctx.uid,
            nowIso,
            nowIso
          ),
        buildSyncIdempotencyStmt(env.DB, businessId, idempotencyKey, 'hr_employees', id, resultPayload, nowIso),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    // 3. Create employment contract (self-submitted contracts stay PENDING_APPROVAL)
    router.post('/api/v2/payroll/contracts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'staff.manage');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'hr_contracts', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const employeeId = String(body.employee_id || '').trim();
      const employee = await env.DB
        .prepare('SELECT * FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, employeeId)
        .first<HrEmployeeRow>();
      if (!employee) {
        throw new GuardError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
      }
      if (requestedBranch && employee.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Employee belongs to a different branch.');
      }
      const branchId = assertBranchBelongsToBusiness(ctx, employee.branch_id);
      requirePermission(ctx, 'staff.manage', branchId);

      const actorUid = ctx.staff_id || ctx.uid;
      const isSelf =
        actorUid === employee.id ||
        (employee.user_uid && employee.user_uid === ctx.uid) ||
        (employee.staff_id && ctx.staff_id && employee.staff_id === ctx.staff_id);

      const requestedActive = body.activate === true;
      const finalStatus = requestedActive && !isSelf ? 'ACTIVE' : 'PENDING_APPROVAL';

      const id = makePayrollId('ctr');
      const contractNo =
        String(body.contract_no || '').trim().toUpperCase().slice(0, 40) ||
        `CTR-${Date.now().toString().slice(-6)}`;
      const contractType = String(body.contract_type || 'PERMANENT').toUpperCase() as PayrollContractType;
      const startDate =
        typeof body.start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.start_date.trim())
          ? body.start_date.trim()
          : new Date().toISOString().slice(0, 10);
      const basicMinor = Math.max(0, parseMinor(body.basic_salary_minor, body.basic_salary_kes));
      const housingMinor = Math.max(0, parseMinor(body.housing_allowance_minor, body.housing_allowance_kes));
      const transportMinor = Math.max(0, parseMinor(body.transport_allowance_minor, body.transport_allowance_kes));
      const otherTaxMinor = Math.max(0, parseMinor(body.other_taxable_allowance_minor, body.other_taxable_allowance_kes));
      const nonTaxMinor = Math.max(0, parseMinor(body.non_taxable_allowance_minor, body.non_taxable_allowance_kes));
      const workingDays = Math.max(1, Math.min(31, Math.trunc(Number(body.working_days_per_month || 26))));
      const otRateMinor = Math.max(0, parseMinor(body.overtime_hourly_rate_minor, body.overtime_hourly_rate_kes));
      const nowIso = new Date().toISOString();

      const stmts: D1Statement[] = [];
      if (finalStatus === 'ACTIVE') {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE hr_contracts SET status = 'SUPERSEDED', updated_at = ?
               WHERE business_id = ? AND employee_id = ? AND status = 'ACTIVE'`
            )
            .bind(nowIso, businessId, employeeId)
        );
      }

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO hr_contracts (
              id, business_id, branch_id, employee_id, contract_no, contract_type,
              start_date, end_date, pay_frequency, basic_salary_minor, housing_allowance_minor,
              transport_allowance_minor, other_taxable_allowance_minor, non_taxable_allowance_minor,
              working_days_per_month, overtime_hourly_rate_minor, status,
              requested_by_uid, approved_by_uid, approved_at, note, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            businessId,
            branchId,
            employeeId,
            contractNo,
            ['PERMANENT', 'FIXED_TERM', 'CASUAL', 'CONSULTANCY'].includes(contractType)
              ? contractType
              : 'PERMANENT',
            startDate,
            typeof body.end_date === 'string' && body.end_date.trim() ? body.end_date.trim().slice(0, 10) : null,
            ['MONTHLY', 'WEEKLY', 'DAILY'].includes(String(body.pay_frequency || 'MONTHLY').toUpperCase())
              ? String(body.pay_frequency || 'MONTHLY').toUpperCase()
              : 'MONTHLY',
            basicMinor,
            housingMinor,
            transportMinor,
            otherTaxMinor,
            nonTaxMinor,
            workingDays,
            otRateMinor,
            finalStatus,
            actorUid,
            finalStatus === 'ACTIVE' ? actorUid : null,
            finalStatus === 'ACTIVE' ? nowIso : null,
            typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null,
            nowIso,
            nowIso
          )
      );

      let payChangeId: string | null = null;
      if (finalStatus === 'PENDING_APPROVAL') {
        payChangeId = makePayrollId('pcr');
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO hr_pay_change_requests (
                id, business_id, branch_id, employee_id, contract_id, effective_date, change_type,
                previous_basic_minor, new_basic_minor, previous_housing_minor, new_housing_minor,
                previous_transport_minor, new_transport_minor, previous_other_taxable_minor, new_other_taxable_minor,
                previous_non_taxable_minor, new_non_taxable_minor, reason, status,
                requested_by_uid, requested_by_employee_id, idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'CONTRACT_ACTIVATION', 0, ?, 0, ?, 0, ?, 0, ?, 0, ?, ?, 'PENDING', ?, ?, ?, ?, ?)`
            )
            .bind(
              payChangeId,
              businessId,
              branchId,
              employeeId,
              id,
              startDate,
              basicMinor,
              housingMinor,
              transportMinor,
              otherTaxMinor,
              nonTaxMinor,
              String(body.note || `Activate contract ${contractNo}`).trim().slice(0, 200),
              actorUid,
              isSelf ? employeeId : null,
              `${idempotencyKey}:pcr`,
              nowIso,
              nowIso
            )
        );
      }

      const resultPayload = {
        contract_id: id,
        contract_no: contractNo,
        status: finalStatus,
        pay_change_request_id: payChangeId,
      };
      stmts.push(
        buildSyncIdempotencyStmt(env.DB, businessId, idempotencyKey, 'hr_contracts', id, resultPayload, nowIso)
      );
      await execBatches(env.DB, stmts);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    // 4. Request pay change (always PENDING for maker-checker approval)
    router.post('/api/v2/payroll/pay-changes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'staff.manage');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'hr_pay_change_requests', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const employeeId = String(body.employee_id || '').trim();
      const contractId = String(body.contract_id || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 240);
      if (!employeeId || !contractId || !reason) {
        throw new GuardError(
          400,
          'INVALID_PAY_CHANGE',
          'employee_id, contract_id, and reason are required.'
        );
      }

      const [employee, contract] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, employeeId)
          .first<HrEmployeeRow>(),
        env.DB
          .prepare('SELECT * FROM hr_contracts WHERE business_id = ? AND id = ? AND employee_id = ? LIMIT 1')
          .bind(businessId, contractId, employeeId)
          .first<HrContractRow>(),
      ]);

      if (!employee || !contract) {
        throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Employee contract not found.');
      }
      if (requestedBranch && (employee.branch_id !== requestedBranch || contract.branch_id !== requestedBranch)) {
        throw new GuardError(403, 'FORBIDDEN', 'Employee contract belongs to a different branch.');
      }
      const branchId = assertBranchBelongsToBusiness(ctx, employee.branch_id);
      requirePermission(ctx, 'staff.manage', branchId);
      if (contract.branch_id && contract.branch_id !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Contract branch does not match employee branch.');
      }

      const changeType = String(body.change_type || 'SALARY_REVISION').toUpperCase() as PayChangeType;
      const effectiveDate =
        typeof body.effective_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_date.trim())
          ? body.effective_date.trim()
          : new Date().toISOString().slice(0, 10);

      const newBasic =
        body.new_basic_minor !== undefined || body.new_basic_kes !== undefined
          ? Math.max(0, parseMinor(body.new_basic_minor, body.new_basic_kes))
          : contract.basic_salary_minor;
      const newHousing =
        body.new_housing_minor !== undefined || body.new_housing_kes !== undefined
          ? Math.max(0, parseMinor(body.new_housing_minor, body.new_housing_kes))
          : contract.housing_allowance_minor;
      const newTransport =
        body.new_transport_minor !== undefined || body.new_transport_kes !== undefined
          ? Math.max(0, parseMinor(body.new_transport_minor, body.new_transport_kes))
          : contract.transport_allowance_minor;
      const newOtherTax =
        body.new_other_taxable_minor !== undefined || body.new_other_taxable_kes !== undefined
          ? Math.max(0, parseMinor(body.new_other_taxable_minor, body.new_other_taxable_kes))
          : contract.other_taxable_allowance_minor;
      const newNonTax =
        body.new_non_taxable_minor !== undefined || body.new_non_taxable_kes !== undefined
          ? Math.max(0, parseMinor(body.new_non_taxable_minor, body.new_non_taxable_kes))
          : contract.non_taxable_allowance_minor;

      const actorUid = ctx.staff_id || ctx.uid;
      const isSelf =
        actorUid === employee.id ||
        (employee.user_uid && employee.user_uid === ctx.uid) ||
        (employee.staff_id && ctx.staff_id && employee.staff_id === ctx.staff_id);

      const id = makePayrollId('pcr');
      const nowIso = new Date().toISOString();
      const resultPayload = { pay_change_request_id: id, status: 'PENDING' };

      await execBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hr_pay_change_requests (
              id, business_id, branch_id, employee_id, contract_id, effective_date, change_type,
              previous_basic_minor, new_basic_minor, previous_housing_minor, new_housing_minor,
              previous_transport_minor, new_transport_minor, previous_other_taxable_minor, new_other_taxable_minor,
              previous_non_taxable_minor, new_non_taxable_minor, reason, status,
              requested_by_uid, requested_by_employee_id, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            businessId,
            branchId,
            employeeId,
            contractId,
            effectiveDate,
            ['CONTRACT_ACTIVATION', 'SALARY_REVISION', 'ALLOWANCE_CHANGE', 'BONUS'].includes(changeType)
              ? changeType
              : 'SALARY_REVISION',
            contract.basic_salary_minor,
            newBasic,
            contract.housing_allowance_minor,
            newHousing,
            contract.transport_allowance_minor,
            newTransport,
            contract.other_taxable_allowance_minor,
            newOtherTax,
            contract.non_taxable_allowance_minor,
            newNonTax,
            reason,
            actorUid,
            isSelf ? employeeId : null,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'hr_pay_change_requests',
          id,
          resultPayload,
          nowIso
        ),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    // 5. Decide pay change (employees cannot approve their own pay changes)
    router.post('/api/v2/payroll/pay-changes/:id/decide', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      if (!canManageRole(ctx.role, 'cashier')) {
        throw new GuardError(403, 'ROLE_ABOVE_CLEARANCE', 'Only the owner or authorised HR may decide employee pay changes.');
      }
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'staff.manage');
      const idempotencyKey = requireIdempotencyKey(request, body);
      const reqId = String(params.id || '').trim();

      const decision = String(body.decision || '').trim().toUpperCase();
      if (decision !== 'APPROVE' && decision !== 'REJECT') {
        throw new GuardError(400, 'INVALID_DECISION', 'decision must be APPROVE or REJECT.');
      }

      const reqRow = await env.DB
        .prepare('SELECT * FROM hr_pay_change_requests WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, reqId)
        .first<HrPayChangeRequestRow>();
      if (!reqRow) {
        throw new GuardError(404, 'PAY_CHANGE_NOT_FOUND', 'Pay change request not found.');
      }
      if (requestedBranch && reqRow.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Pay change request belongs to a different branch.');
      }
      const reqBranch = assertBranchBelongsToBusiness(ctx, reqRow.branch_id);
      requirePermission(ctx, 'staff.manage', reqBranch);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'hr_pay_change_decisions', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const employee = await env.DB
        .prepare('SELECT id, user_uid, staff_id FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, reqRow.employee_id)
        .first<Pick<HrEmployeeRow, 'id' | 'user_uid' | 'staff_id'>>();

      try {
        assertPayChangeDecisionAllowed({
          actorUid: ctx.uid,
          actorStaffId: ctx.staff_id,
          allowOwnerForOtherEmployee:
            (ctx.role === 'owner' || ctx.role === 'admin') && !ctx.staff_id,
          request: reqRow,
          employee,
        });
      } catch (err) {
        rethrowPayrollError(err);
      }

      const nowIso = new Date().toISOString();
      const nextStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const actorUid = ctx.staff_id || ctx.uid;
      const decisionNote =
        typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null;

      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `UPDATE hr_pay_change_requests
             SET status = ?, decided_by_uid = ?, decided_at = ?, decision_note = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND status = 'PENDING'`
          )
          .bind(nextStatus, actorUid, nowIso, decisionNote, nowIso, businessId, reqId),
      ];

      if (decision === 'APPROVE') {
        if (reqRow.change_type === 'CONTRACT_ACTIVATION') {
          stmts.push(
            env.DB
              .prepare(
                `UPDATE hr_contracts SET status = 'SUPERSEDED', updated_at = ?
                 WHERE business_id = ? AND employee_id = ? AND status = 'ACTIVE' AND id != ?`
              )
              .bind(nowIso, businessId, reqRow.employee_id, reqRow.contract_id)
          );
        }
        stmts.push(
          env.DB
            .prepare(
              `UPDATE hr_contracts
               SET basic_salary_minor = ?,
                   housing_allowance_minor = ?,
                   transport_allowance_minor = ?,
                   other_taxable_allowance_minor = ?,
                   non_taxable_allowance_minor = ?,
                   status = 'ACTIVE',
                   approved_by_uid = ?,
                   approved_at = ?,
                   updated_at = ?
               WHERE business_id = ? AND id = ?`
            )
            .bind(
              reqRow.new_basic_minor,
              reqRow.new_housing_minor,
              reqRow.new_transport_minor,
              reqRow.new_other_taxable_minor,
              reqRow.new_non_taxable_minor,
              actorUid,
              nowIso,
              nowIso,
              businessId,
              reqRow.contract_id
            )
        );
      }

      const resultPayload = {
        pay_change_request_id: reqId,
        status: nextStatus,
        contract_id: reqRow.contract_id,
      };
      stmts.push(
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'hr_pay_change_decisions',
          reqId,
          resultPayload,
          nowIso
        )
      );
      await execBatches(env.DB, stmts);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: reqRow.branch_id,
        eventType: `PAY_CHANGE_${nextStatus}`,
        entityType: 'hr_pay_change_request',
        entityId: reqId,
        actorUid,
        actorRole: ctx.role,
        payload: {
          employee_id: reqRow.employee_id,
          contract_id: reqRow.contract_id,
          previous_basic_minor: reqRow.previous_basic_minor,
          new_basic_minor: reqRow.new_basic_minor,
          decision_note: decisionNote,
        },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload });
    });

    // 6. Leave Types, Balances & Requests
    router.post('/api/v2/payroll/leave/types', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'staff.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireIdempotencyKey(request, body);

      const code = String(body.code || '').trim().toUpperCase().slice(0, 24);
      const name = String(body.name || '').trim().slice(0, 80);
      if (!code || !name) {
        throw new GuardError(400, 'INVALID_LEAVE_TYPE', 'code and name are required.');
      }
      const explicitLeaveTypeId =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 64)
          : '';
      if (explicitLeaveTypeId) {
        const existingLt = await env.DB
          .prepare('SELECT id, business_id FROM hr_leave_types WHERE id = ? LIMIT 1')
          .bind(explicitLeaveTypeId)
          .first<{ id: string; business_id: string }>();
        if (existingLt && existingLt.business_id !== businessId) {
          throw new GuardError(404, 'LEAVE_TYPE_NOT_FOUND', 'Leave type not found.');
        }
      }
      const id = explicitLeaveTypeId || `lt_${code.toLowerCase()}_${businessId}`;
      const annualMilli = Math.max(
        0,
        body.annual_entitlement_days_milli !== undefined
          ? Math.trunc(Number(body.annual_entitlement_days_milli))
          : Math.round(Number(body.annual_entitlement_days || 0) * 1000)
      );
      const carryMilli = Math.max(
        0,
        body.carry_forward_max_days_milli !== undefined
          ? Math.trunc(Number(body.carry_forward_max_days_milli))
          : Math.round(Number(body.carry_forward_max_days || 0) * 1000)
      );
      const isPaid = body.is_paid === false || body.is_paid === 0 ? 0 : 1;
      const verStatus: PayrollVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();

      await env.DB
        .prepare(
          `INSERT INTO hr_leave_types (
            id, business_id, code, name, annual_entitlement_days_milli, is_paid,
            carry_forward_max_days_milli, verification_status, active, note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(business_id, code) DO UPDATE SET
            name = excluded.name,
            annual_entitlement_days_milli = excluded.annual_entitlement_days_milli,
            is_paid = excluded.is_paid,
            carry_forward_max_days_milli = excluded.carry_forward_max_days_milli,
            verification_status = excluded.verification_status,
            note = excluded.note,
            updated_at = excluded.updated_at`
        )
        .bind(
          id,
          businessId,
          code,
          name,
          annualMilli,
          isPaid,
          carryMilli,
          verStatus,
          typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null,
          nowIso,
          nowIso
        )
        .run();

      return jsonResponse({ ok: true, business_id: businessId, leave_type_id: id }, 201);
    });

    router.post('/api/v2/payroll/leave/balances', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'staff.manage');
      requireIdempotencyKey(request, body);

      const employeeId = String(body.employee_id || '').trim();
      const leaveTypeId = String(body.leave_type_id || '').trim();
      const leaveYear = Math.trunc(Number(body.leave_year || new Date().getUTCFullYear()));
      const entitledMilli = Math.max(
        0,
        body.entitled_days_milli !== undefined
          ? Math.trunc(Number(body.entitled_days_milli))
          : Math.round(Number(body.entitled_days || 0) * 1000)
      );
      const accruedMilli = Math.max(
        0,
        body.accrued_days_milli !== undefined
          ? Math.trunc(Number(body.accrued_days_milli))
          : entitledMilli
      );
      if (!employeeId || !leaveTypeId) {
        throw new GuardError(400, 'INVALID_LEAVE_BALANCE', 'employee_id and leave_type_id are required.');
      }

      const [employee, leaveType] = await Promise.all([
        env.DB
          .prepare('SELECT id, branch_id FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, employeeId)
          .first<Pick<HrEmployeeRow, 'id' | 'branch_id'>>(),
        env.DB
          .prepare('SELECT id FROM hr_leave_types WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, leaveTypeId)
          .first<{ id: string }>(),
      ]);
      if (!employee) {
        throw new GuardError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
      }
      if (!leaveType) {
        throw new GuardError(404, 'LEAVE_TYPE_NOT_FOUND', 'Leave type not found.');
      }
      if (requestedBranch && employee.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Employee belongs to a different branch.');
      }
      const branchId = assertBranchBelongsToBusiness(ctx, employee.branch_id);
      requirePermission(ctx, 'staff.manage', branchId);

      const existing = await env.DB
        .prepare(
          `SELECT * FROM hr_leave_balances
           WHERE business_id = ? AND employee_id = ? AND leave_type_id = ? AND leave_year = ?
           LIMIT 1`
        )
        .bind(businessId, employeeId, leaveTypeId, leaveYear)
        .first<HrLeaveBalanceRow>();

      const takenMilli = existing ? existing.taken_days_milli : 0;
      const pendingMilli = existing ? existing.pending_days_milli : 0;
      const remainingMilli = accruedMilli - takenMilli;
      const id = existing?.id || makePayrollId('lb');
      const nowIso = new Date().toISOString();

      await env.DB
        .prepare(
          `INSERT INTO hr_leave_balances (
            id, business_id, branch_id, employee_id, leave_type_id, leave_year,
            entitled_days_milli, accrued_days_milli, taken_days_milli, pending_days_milli,
            remaining_days_milli, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, employee_id, leave_type_id, leave_year) DO UPDATE SET
            entitled_days_milli = excluded.entitled_days_milli,
            accrued_days_milli = excluded.accrued_days_milli,
            remaining_days_milli = excluded.accrued_days_milli - hr_leave_balances.taken_days_milli,
            updated_at = excluded.updated_at`
        )
        .bind(
          id,
          businessId,
          branchId,
          employeeId,
          leaveTypeId,
          leaveYear,
          entitledMilli,
          accruedMilli,
          takenMilli,
          pendingMilli,
          remainingMilli,
          nowIso
        )
        .run();

      return jsonResponse({ ok: true, business_id: businessId, leave_balance_id: id }, 201);
    });

    router.post('/api/v2/payroll/leave/requests', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'shifts.manage');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'hr_leave_requests', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const employeeId = String(body.employee_id || '').trim();
      const leaveTypeId = String(body.leave_type_id || '').trim();
      const startDate = String(body.start_date || '').trim().slice(0, 10);
      const endDate = String(body.end_date || startDate).trim().slice(0, 10);
      const daysMilli =
        body.days_milli !== undefined
          ? Math.trunc(Number(body.days_milli))
          : Math.round(Number(body.days || 1) * 1000);

      if (!employeeId || !leaveTypeId || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || daysMilli <= 0) {
        throw new GuardError(
          400,
          'INVALID_LEAVE_REQUEST',
          'employee_id, leave_type_id, start_date, and positive days are required.'
        );
      }

      const [employee, leaveType] = await Promise.all([
        env.DB
          .prepare('SELECT id, branch_id FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, employeeId)
          .first<Pick<HrEmployeeRow, 'id' | 'branch_id'>>(),
        env.DB
          .prepare('SELECT id FROM hr_leave_types WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, leaveTypeId)
          .first<{ id: string }>(),
      ]);
      if (!employee) {
        throw new GuardError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
      }
      if (!leaveType) {
        throw new GuardError(404, 'LEAVE_TYPE_NOT_FOUND', 'Leave type not found.');
      }
      if (requestedBranch && employee.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Employee belongs to a different branch.');
      }
      const branchId = assertBranchBelongsToBusiness(ctx, employee.branch_id);
      requirePermission(ctx, 'shifts.manage', branchId);

      const id = makePayrollId('lr');
      const nowIso = new Date().toISOString();
      const resultPayload = { leave_request_id: id, status: 'PENDING' };

      await execBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hr_leave_requests (
              id, business_id, branch_id, employee_id, leave_type_id,
              start_date, end_date, days_milli, reason, status,
              requested_by_uid, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)`
          )
          .bind(
            id,
            businessId,
            branchId,
            employeeId,
            leaveTypeId,
            startDate,
            endDate,
            daysMilli,
            typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : null,
            ctx.staff_id || ctx.uid,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        buildSyncIdempotencyStmt(env.DB, businessId, idempotencyKey, 'hr_leave_requests', id, resultPayload, nowIso),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    router.post('/api/v2/payroll/leave/requests/:id/decide', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      if (!canManageRole(ctx.role, 'cashier')) {
        throw new GuardError(403, 'ROLE_ABOVE_CLEARANCE', 'Only the owner or authorised HR may decide employee leave requests.');
      }
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'staff.manage');
      const idempotencyKey = requireIdempotencyKey(request, body);
      const reqId = String(params.id || '').trim();

      const decision = String(body.decision || '').trim().toUpperCase();
      if (decision !== 'APPROVE' && decision !== 'REJECT') {
        throw new GuardError(400, 'INVALID_DECISION', 'decision must be APPROVE or REJECT.');
      }

      const lr = await env.DB
        .prepare('SELECT * FROM hr_leave_requests WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, reqId)
        .first<HrLeaveRequestRow>();
      if (!lr) throw new GuardError(404, 'LEAVE_NOT_FOUND', 'Leave request not found.');
      if (requestedBranch && lr.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Leave request belongs to a different branch.');
      }
      const lrBranch = assertBranchBelongsToBusiness(ctx, lr.branch_id);
      requirePermission(ctx, 'staff.manage', lrBranch);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'hr_leave_decisions', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const employee = await env.DB
        .prepare('SELECT id, user_uid, staff_id FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, lr.employee_id)
        .first<Pick<HrEmployeeRow, 'id' | 'user_uid' | 'staff_id'>>();

      try {
        assertLeaveDecisionAllowed({
          actorUid: ctx.uid,
          actorStaffId: ctx.staff_id,
          request: lr,
          employee,
        });
      } catch (err) {
        rethrowPayrollError(err);
      }

      const nextStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const leaveYear = Number.parseInt(lr.start_date.slice(0, 4), 10) || new Date().getUTCFullYear();

      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `UPDATE hr_leave_requests
             SET status = ?, decided_by_uid = ?, decided_at = ?, decision_note = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND status = 'PENDING'`
          )
          .bind(
            nextStatus,
            actorUid,
            nowIso,
            typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null,
            nowIso,
            businessId,
            reqId
          ),
      ];

      if (decision === 'APPROVE') {
        const balId = makePayrollId('lb');
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO hr_leave_balances (
                id, business_id, branch_id, employee_id, leave_type_id, leave_year,
                entitled_days_milli, accrued_days_milli, taken_days_milli, pending_days_milli,
                remaining_days_milli, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, ?)
              ON CONFLICT(business_id, employee_id, leave_type_id, leave_year) DO UPDATE SET
                taken_days_milli = hr_leave_balances.taken_days_milli + excluded.taken_days_milli,
                remaining_days_milli = hr_leave_balances.accrued_days_milli - (hr_leave_balances.taken_days_milli + excluded.taken_days_milli),
                updated_at = excluded.updated_at`
            )
            .bind(
              balId,
              businessId,
              lr.branch_id || 'main',
              lr.employee_id,
              lr.leave_type_id,
              leaveYear,
              lr.days_milli,
              -lr.days_milli,
              nowIso
            )
        );
      }

      const resultPayload = { leave_request_id: reqId, status: nextStatus };
      stmts.push(
        buildSyncIdempotencyStmt(env.DB, businessId, idempotencyKey, 'hr_leave_decisions', reqId, resultPayload, nowIso)
      );
      await execBatches(env.DB, stmts);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload });
    });

    // 7. Manual Attendance & POS Shift Sync
    router.post('/api/v2/payroll/attendance', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'shifts.manage');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'hr_attendance_logs', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const employeeId = String(body.employee_id || '').trim();
      const workDate = String(body.work_date || '').trim().slice(0, 10);
      if (!employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
        throw new GuardError(400, 'INVALID_ATTENDANCE', 'employee_id and work_date (YYYY-MM-DD) are required.');
      }

      const employee = await env.DB
        .prepare('SELECT id, branch_id FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, employeeId)
        .first<Pick<HrEmployeeRow, 'id' | 'branch_id'>>();
      if (!employee) {
        throw new GuardError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
      }
      if (requestedBranch && employee.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Employee belongs to a different branch.');
      }
      const branchId = assertBranchBelongsToBusiness(ctx, employee.branch_id);
      requirePermission(ctx, 'shifts.manage', branchId);

      const workedMinutes = Math.max(0, Math.trunc(Number(body.worked_minutes ?? 480)));
      const overtimeMinutes = Math.max(0, Math.trunc(Number(body.overtime_minutes ?? 0)));
      const status = String(body.status || 'PRESENT').toUpperCase() as AttendanceStatus;
      const id = makePayrollId('att');
      const periodYm = periodYmFromDate(workDate);
      const nowIso = new Date().toISOString();
      const resultPayload = { attendance_id: id, work_date: workDate, period_ym: periodYm };

      await execBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hr_attendance_logs (
              id, business_id, branch_id, employee_id, work_date, period_ym, source,
              pos_shift_id, clock_in_at, clock_out_at, worked_minutes, overtime_minutes,
              status, note, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'MANUAL', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            businessId,
            branchId,
            employeeId,
            workDate,
            periodYm,
            typeof body.clock_in_at === 'string' ? body.clock_in_at : null,
            typeof body.clock_out_at === 'string' ? body.clock_out_at : null,
            workedMinutes,
            overtimeMinutes,
            ['PRESENT', 'ABSENT', 'LEAVE_PAID', 'LEAVE_UNPAID', 'HALF_DAY', 'HOLIDAY'].includes(status)
              ? status
              : 'PRESENT',
            typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null,
            idempotencyKey,
            ctx.staff_id || ctx.uid,
            nowIso,
            nowIso
          ),
        buildSyncIdempotencyStmt(env.DB, businessId, idempotencyKey, 'hr_attendance_logs', id, resultPayload, nowIso),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    router.post('/api/v2/payroll/attendance/sync-shifts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchFilter = resolveOptionalBranchFilter(ctx, body.branch_id, 'shifts.manage');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const periodYm = String(body.period_ym || periodYmFromDate()).trim().slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(periodYm)) {
        throw new GuardError(400, 'INVALID_PERIOD', 'period_ym must be YYYY-MM.');
      }

      const [employeesRes, shiftsRes] = await Promise.all([
        (branchFilter
          ? env.DB
              .prepare(
                'SELECT id, staff_id, full_name, branch_id FROM hr_employees WHERE business_id = ? AND branch_id = ? LIMIT 200'
              )
              .bind(businessId, branchFilter)
          : env.DB
              .prepare(
                'SELECT id, staff_id, full_name, branch_id FROM hr_employees WHERE business_id = ? LIMIT 200'
              )
              .bind(businessId)
        ).all<Pick<HrEmployeeRow, 'id' | 'staff_id' | 'full_name' | 'branch_id'>>(),
        // Note: existing register_shifts schema uses tenant_id instead of business_id.
        env.DB
          .prepare(
            `SELECT id, opened_by_id, opened_by_name, opened_at, closed_at
             FROM register_shifts
             WHERE tenant_id = ? AND substr(opened_at, 1, 7) = ?
             ORDER BY opened_at DESC
             LIMIT 200`
          )
          .bind(businessId, periodYm)
          .all<{
            id: string;
            opened_by_id: string | null;
            opened_by_name: string;
            opened_at: string;
            closed_at: string | null;
          }>()
          .catch(() => ({ results: [] })),
      ]);

      const employees = employeesRes.results || [];
      const byStaffId = new Map<string, Pick<HrEmployeeRow, 'id' | 'branch_id'>>();
      const byName = new Map<string, Pick<HrEmployeeRow, 'id' | 'branch_id'>>();
      for (const e of employees) {
        if (e.staff_id) byStaffId.set(e.staff_id, e);
        byName.set(e.full_name.trim().toLowerCase(), e);
      }

      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      let matched = 0;
      let skippedUnmatched = 0;

      for (const sh of shiftsRes.results || []) {
        const emp =
          (sh.opened_by_id && byStaffId.get(sh.opened_by_id)) ||
          byName.get(String(sh.opened_by_name || '').trim().toLowerCase()) ||
          null;
        if (!emp) {
          skippedUnmatched += 1;
          continue;
        }
        matched += 1;
        const startMs = Date.parse(sh.opened_at);
        const endMs = sh.closed_at ? Date.parse(sh.closed_at) : startMs + 8 * 3600 * 1000;
        const workedMins = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
          ? Math.min(1440, Math.round((endMs - startMs) / 60000))
          : 480;
        const overtimeMins = Math.max(0, workedMins - 480);
        const workDate = sh.opened_at.slice(0, 10);

        stmts.push(
          env.DB
            .prepare(
              `INSERT OR IGNORE INTO hr_attendance_logs (
                id, business_id, branch_id, employee_id, work_date, period_ym, source,
                pos_shift_id, clock_in_at, clock_out_at, worked_minutes, overtime_minutes,
                status, note, idempotency_key, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'POS_SHIFT', ?, ?, ?, ?, ?, 'PRESENT', ?, ?, ?, ?, ?)`
            )
            .bind(
              `att_sh_${sh.id}_${emp.id}`,
              businessId,
              emp.branch_id || 'main',
              emp.id,
              workDate,
              periodYm,
              sh.id,
              sh.opened_at,
              sh.closed_at,
              workedMins,
              overtimeMins,
              `Synced from POS shift ${sh.id}`,
              `shift_sync:${sh.id}:${emp.id}:${idempotencyKey.slice(0, 20)}`,
              ctx.staff_id || ctx.uid,
              nowIso,
              nowIso
            )
        );
      }

      await execBatches(env.DB, stmts);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        shifts_scanned: (shiftsRes.results || []).length,
        synced_count: matched,
        unmatched_count: skippedUnmatched,
      });
    });

    // 8. Statutory Rules & PAYE Bands (effective-dated)
    router.post('/api/v2/payroll/statutory/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireIdempotencyKey(request, body);

      const ruleCode = String(body.rule_code || '').trim().toUpperCase().slice(0, 48);
      const ruleName = String(body.rule_name || ruleCode).trim().slice(0, 120);
      const ruleFamily = String(body.rule_family || 'OTHER_STATUTORY').toUpperCase() as StatutoryRuleFamily;
      const effectiveFrom = String(body.effective_from || '').trim().slice(0, 10);
      if (!ruleCode || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(400, 'INVALID_STATUTORY_RULE', 'rule_code and effective_from are required.');
      }

      const ruleVersion =
        String(body.rule_version || '').trim().slice(0, 64) ||
        `${ruleCode.toLowerCase()}-${effectiveFrom}-${Date.now().toString(36).slice(-4)}`;
      const explicitRuleId =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 64)
          : '';
      if (explicitRuleId) {
        const existingRule = await env.DB
          .prepare('SELECT id, business_id FROM payroll_statutory_rules WHERE id = ? LIMIT 1')
          .bind(explicitRuleId)
          .first<{ id: string; business_id: string }>();
        if (existingRule && existingRule.business_id !== businessId) {
          throw new GuardError(404, 'STATUTORY_RULE_NOT_FOUND', 'Statutory rule not found.');
        }
      }
      const id = explicitRuleId || makePayrollId('psr');
      const verStatus: PayrollVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();

      await env.DB
        .prepare(
          `INSERT INTO payroll_statutory_rules (
            id, business_id, rule_code, rule_name, rule_family, rule_version,
            rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor,
            relief_pct_bps, relief_cap_minor, employer_rate_bps, employer_fixed_minor,
            is_tax_deductible, effective_from, effective_to, verification_status,
            active, note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, rule_code, rule_version) DO UPDATE SET
            rule_name = excluded.rule_name,
            rate_bps = excluded.rate_bps,
            fixed_minor = excluded.fixed_minor,
            lower_limit_minor = excluded.lower_limit_minor,
            upper_limit_minor = excluded.upper_limit_minor,
            relief_pct_bps = excluded.relief_pct_bps,
            relief_cap_minor = excluded.relief_cap_minor,
            employer_rate_bps = excluded.employer_rate_bps,
            employer_fixed_minor = excluded.employer_fixed_minor,
            is_tax_deductible = excluded.is_tax_deductible,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at`
        )
        .bind(
          id,
          businessId,
          ruleCode,
          ruleName,
          ['PAYE_RELIEF', 'NSSF', 'SHIF', 'HOUSING_LEVY', 'NITA', 'OTHER_STATUTORY'].includes(ruleFamily)
            ? ruleFamily
            : 'OTHER_STATUTORY',
          ruleVersion,
          Math.max(0, Math.trunc(Number(body.rate_bps || 0))),
          Math.max(0, parseMinor(body.fixed_minor, body.fixed_kes)),
          Math.max(0, parseMinor(body.lower_limit_minor, body.lower_limit_kes)),
          body.upper_limit_minor === null || body.upper_limit_minor === '' && body.upper_limit_kes === ''
            ? null
            : body.upper_limit_minor !== undefined || body.upper_limit_kes !== undefined
              ? Math.max(0, parseMinor(body.upper_limit_minor, body.upper_limit_kes))
              : null,
          Math.max(0, Math.trunc(Number(body.relief_pct_bps || 0))),
          Math.max(0, parseMinor(body.relief_cap_minor, body.relief_cap_kes)),
          Math.max(0, Math.trunc(Number(body.employer_rate_bps || 0))),
          Math.max(0, parseMinor(body.employer_fixed_minor, body.employer_fixed_kes)),
          body.is_tax_deductible === true || body.is_tax_deductible === 1 ? 1 : 0,
          effectiveFrom,
          typeof body.effective_to === 'string' && body.effective_to.trim()
            ? body.effective_to.trim().slice(0, 10)
            : null,
          verStatus,
          body.active === false || body.active === 0 ? 0 : 1,
          typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        )
        .run();

      return jsonResponse({ ok: true, business_id: businessId, rule_id: id, rule_version: ruleVersion }, 201);
    });

    router.post('/api/v2/payroll/statutory/paye-bands', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireIdempotencyKey(request, body);

      const effectiveFrom = String(body.effective_from || '').trim().slice(0, 10);
      const bands = Array.isArray(body.bands) ? (body.bands as Array<Record<string, unknown>>) : [];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom) || bands.length === 0) {
        throw new GuardError(400, 'INVALID_PAYE_BANDS', 'effective_from and non-empty bands array are required.');
      }

      const ruleVersion =
        String(body.rule_version || '').trim().slice(0, 64) ||
        `paye-${effectiveFrom}-${Date.now().toString(36).slice(-4)}`;
      const verStatus: PayrollVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const effectiveTo =
        typeof body.effective_to === 'string' && body.effective_to.trim()
          ? body.effective_to.trim().slice(0, 10)
          : null;
      const nowIso = new Date().toISOString();

      const stmts: D1Statement[] = [
        env.DB
          .prepare('DELETE FROM payroll_paye_bands WHERE business_id = ? AND rule_version = ?')
          .bind(businessId, ruleVersion),
      ];

      bands.forEach((b, idx) => {
        const order = Math.max(1, Math.trunc(Number(b.band_order || idx + 1)));
        const lowerMinor = Math.max(0, parseMinor(b.lower_minor, b.lower_kes));
        const upperRaw = b.upper_minor ?? b.upper_kes;
        const upperMinor =
          upperRaw === null || upperRaw === undefined || upperRaw === ''
            ? null
            : Math.max(lowerMinor, parseMinor(b.upper_minor, b.upper_kes));
        const rateBps = Math.max(0, Math.trunc(Number(b.rate_bps || 0)));

        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO payroll_paye_bands (
                id, business_id, rule_version, band_order, lower_minor, upper_minor, rate_bps,
                effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
            )
            .bind(
              `payeb_${ruleVersion}_${order}_${businessId}`,
              businessId,
              ruleVersion,
              order,
              lowerMinor,
              upperMinor,
              rateBps,
              effectiveFrom,
              effectiveTo,
              verStatus,
              typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null,
              ctx.staff_id || ctx.uid,
              nowIso,
              nowIso
            )
        );
      });

      await execBatches(env.DB, stmts);

      return jsonResponse({ ok: true, business_id: businessId, rule_version: ruleVersion, bands_count: bands.length }, 201);
    });

    // 9. Voluntary Deduction Types & Employee Assignments
    router.post('/api/v2/payroll/deduction-types', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireIdempotencyKey(request, body);

      const code = String(body.code || '').trim().toUpperCase().slice(0, 32);
      const name = String(body.name || '').trim().slice(0, 100);
      if (!code || !name) {
        throw new GuardError(400, 'INVALID_DEDUCTION_TYPE', 'code and name are required.');
      }
      const category = String(body.category || 'OTHER').toUpperCase() as DeductionCategory;
      const calcMode = String(body.calc_mode || 'FIXED_MINOR').toUpperCase() as DeductionCalcMode;
      const id = makePayrollId('pdt');
      const nowIso = new Date().toISOString();

      await env.DB
        .prepare(
          `INSERT INTO payroll_deduction_types (
            id, business_id, code, name, category, calc_mode, default_amount_minor,
            default_rate_bps, is_tax_deductible, liability_account_code, active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(business_id, code) DO UPDATE SET
            name = excluded.name,
            category = excluded.category,
            calc_mode = excluded.calc_mode,
            default_amount_minor = excluded.default_amount_minor,
            default_rate_bps = excluded.default_rate_bps,
            is_tax_deductible = excluded.is_tax_deductible,
            liability_account_code = excluded.liability_account_code,
            updated_at = excluded.updated_at`
        )
        .bind(
          id,
          businessId,
          code,
          name,
          ['SACCO', 'HELB', 'PENSION', 'WELFARE', 'UNION', 'OTHER'].includes(category) ? category : 'OTHER',
          ['FIXED_MINOR', 'PCT_OF_BASIC_BPS', 'PCT_OF_GROSS_BPS'].includes(calcMode) ? calcMode : 'FIXED_MINOR',
          Math.max(0, parseMinor(body.default_amount_minor, body.default_amount_kes)),
          Math.max(0, Math.trunc(Number(body.default_rate_bps || 0))),
          body.is_tax_deductible === true || body.is_tax_deductible === 1 ? 1 : 0,
          String(body.liability_account_code || PAYROLL_ACCOUNT_CODES.OTHER_DEDUCTIONS_PAYABLE).trim().slice(0, 16),
          nowIso,
          nowIso
        )
        .run();

      return jsonResponse({ ok: true, business_id: businessId, deduction_type_id: id }, 201);
    });

    router.post('/api/v2/payroll/employee-deductions', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'staff.manage');
      requireIdempotencyKey(request, body);

      const employeeId = String(body.employee_id || '').trim();
      const deductionTypeId = String(body.deduction_type_id || '').trim();
      if (!employeeId || !deductionTypeId) {
        throw new GuardError(400, 'INVALID_ASSIGNMENT', 'employee_id and deduction_type_id are required.');
      }

      const [employee, deductionType] = await Promise.all([
        env.DB
          .prepare('SELECT id, branch_id FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, employeeId)
          .first<Pick<HrEmployeeRow, 'id' | 'branch_id'>>(),
        env.DB
          .prepare('SELECT id FROM payroll_deduction_types WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, deductionTypeId)
          .first<{ id: string }>(),
      ]);
      if (!employee) {
        throw new GuardError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
      }
      if (!deductionType) {
        throw new GuardError(404, 'DEDUCTION_TYPE_NOT_FOUND', 'Deduction type not found.');
      }
      if (requestedBranch && employee.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Employee belongs to a different branch.');
      }
      const empBranch = assertBranchBelongsToBusiness(ctx, employee.branch_id);
      requirePermission(ctx, 'staff.manage', empBranch);

      const id = makePayrollId('hed');
      const nowIso = new Date().toISOString();
      const effectiveFrom =
        typeof body.effective_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_from.trim())
          ? body.effective_from.trim()
          : nowIso.slice(0, 10);

      await env.DB
        .prepare(
          `INSERT INTO hr_employee_deductions (
            id, business_id, employee_id, deduction_type_id, amount_minor, rate_bps,
            effective_from, effective_to, active, note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .bind(
          id,
          businessId,
          employeeId,
          deductionTypeId,
          Math.max(0, parseMinor(body.amount_minor, body.amount_kes)),
          Math.max(0, Math.trunc(Number(body.rate_bps || 0))),
          effectiveFrom,
          typeof body.effective_to === 'string' && body.effective_to.trim() ? body.effective_to.trim().slice(0, 10) : null,
          typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null,
          nowIso,
          nowIso
        )
        .run();

      return jsonResponse({ ok: true, business_id: businessId, employee_deduction_id: id }, 201);
    });

    // 10. Staff Loans & Salary Advances
    router.post('/api/v2/payroll/loans', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'hr_loans_advances', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const employeeId = String(body.employee_id || '').trim();
      const principalMinor = parseMinor(body.principal_minor, body.principal_kes);
      const installmentMinor = parseMinor(body.monthly_installment_minor, body.monthly_installment_kes);
      if (!employeeId || principalMinor <= 0 || installmentMinor <= 0) {
        throw new GuardError(
          400,
          'INVALID_LOAN',
          'employee_id, positive principal, and positive monthly_installment are required.'
        );
      }

      const employee = await env.DB
        .prepare('SELECT id, branch_id, full_name FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, employeeId)
        .first<Pick<HrEmployeeRow, 'id' | 'branch_id' | 'full_name'>>();
      if (!employee) {
        throw new GuardError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
      }
      if (requestedBranch && employee.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Employee belongs to a different branch.');
      }
      const branchId = assertBranchBelongsToBusiness(ctx, employee.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);

      const loanType = String(body.loan_type || 'SALARY_ADVANCE').toUpperCase() as LoanType;
      const interestBps = Math.max(0, Math.trunc(Number(body.interest_rate_bps || 0)));
      const totalRepayableMinor =
        principalMinor + Math.floor((principalMinor * interestBps + 5000) / 10_000);
      const disbursementDate =
        typeof body.disbursement_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.disbursement_date.trim())
          ? body.disbursement_date.trim()
          : new Date().toISOString().slice(0, 10);
      const startPeriod =
        typeof body.start_recovery_period_ym === 'string' && /^\d{4}-\d{2}$/.test(body.start_recovery_period_ym.trim())
          ? body.start_recovery_period_ym.trim()
          : periodYmFromDate(disbursementDate);
      const disbursementAccount =
        String(body.disbursement_account_code || PAYROLL_ACCOUNT_CODES.MPESA).trim().slice(0, 16) ||
        PAYROLL_ACCOUNT_CODES.MPESA;

      const id = makePayrollId('hln');
      const nowIso = new Date().toISOString();
      const autoDisburse = body.disburse_now === true;

      let journalId: string | null = null;
      const loanStatus = autoDisburse ? 'ACTIVE' : 'PENDING';

      const insertLoanStmt = env.DB
        .prepare(
          `INSERT INTO hr_loans_advances (
            id, business_id, branch_id, employee_id, loan_type, principal_minor,
            interest_rate_bps, total_repayable_minor, monthly_installment_minor, balance_minor,
            disbursement_date, start_recovery_period_ym, disbursement_account_code,
            receivable_account_code, status, requested_by_uid, approved_by_uid,
            disbursement_journal_id, note, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          id,
          businessId,
          branchId,
          employeeId,
          loanType === 'STAFF_LOAN' ? 'STAFF_LOAN' : 'SALARY_ADVANCE',
          principalMinor,
          interestBps,
          totalRepayableMinor,
          installmentMinor,
          totalRepayableMinor,
          disbursementDate,
          startPeriod,
          disbursementAccount,
          PAYROLL_ACCOUNT_CODES.STAFF_LOANS_RECEIVABLE,
          loanStatus,
          ctx.staff_id || ctx.uid,
          autoDisburse ? ctx.staff_id || ctx.uid : null,
          null,
          typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null,
          idempotencyKey,
          nowIso,
          nowIso
        );

      if (autoDisburse) {
        const jrnId = makeJournalId('j_loan');
        journalId = jrnId;
        const jrnInput = buildLoanDisbursementJournalInput({
          journalId: jrnId,
          businessId,
          legalEntityId: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
          branchId,
          loanId: id,
          employeeName: employee.full_name,
          entryDate: disbursementDate,
          principalMinor,
          disbursementAccountCode: disbursementAccount,
          createdBy: ctx.staff_id || ctx.uid,
        });
        const updateLoanJrnStmt = env.DB
          .prepare('UPDATE hr_loans_advances SET disbursement_journal_id = ? WHERE id = ? AND business_id = ?')
          .bind(jrnId, id, businessId);
        await postJournal(env.DB, jrnInput, `${idempotencyKey}:jrn`, {
          extraStatements: [insertLoanStmt, updateLoanJrnStmt],
        });
      } else {
        await execBatches(env.DB, [insertLoanStmt]);
      }

      const resultPayload = { loan_id: id, status: loanStatus, disbursement_journal_id: journalId };
      await execBatches(env.DB, [
        buildSyncIdempotencyStmt(env.DB, businessId, idempotencyKey, 'hr_loans_advances', id, resultPayload, nowIso),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    router.post('/api/v2/payroll/loans/:id/disburse', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'ledger.post');
      if (!requestedBranch) {
        requirePermission(ctx, 'ledger.post');
      }
      const idempotencyKey = requireIdempotencyKey(request, body);
      const loanId = String(params.id || '').trim();

      const loan = await env.DB
        .prepare('SELECT * FROM hr_loans_advances WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, loanId)
        .first<HrLoanAdvanceRow>();
      if (!loan) throw new GuardError(404, 'LOAN_NOT_FOUND', 'Loan/advance not found.');
      if (requestedBranch && loan.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Loan/advance belongs to a different branch.');
      }
      const loanBranch = assertBranchBelongsToBusiness(ctx, loan.branch_id);
      requirePermission(ctx, 'ledger.post', loanBranch);
      if (loan.disbursement_journal_id) {
        return jsonResponse({
          ok: true,
          deduplicated: true,
          loan_id: loanId,
          disbursement_journal_id: loan.disbursement_journal_id,
        });
      }

      const employee = await env.DB
        .prepare('SELECT full_name FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, loan.employee_id)
        .first<{ full_name: string }>();

      const jrnId = makeJournalId('j_loan');
      const entryDate =
        typeof body.entry_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.entry_date.trim())
          ? body.entry_date.trim()
          : loan.disbursement_date;
      const acctCode =
        String(body.disbursement_account_code || loan.disbursement_account_code || PAYROLL_ACCOUNT_CODES.MPESA)
          .trim()
          .slice(0, 16);

      const jrnInput = buildLoanDisbursementJournalInput({
        journalId: jrnId,
        businessId,
        legalEntityId: ctx.branch_legal_entity_map[loan.branch_id] || ctx.legal_entity_id,
        branchId: loan.branch_id,
        loanId,
        employeeName: employee?.full_name || loan.employee_id,
        entryDate,
        principalMinor: loan.principal_minor,
        disbursementAccountCode: acctCode,
        createdBy: ctx.staff_id || ctx.uid,
      });

      const nowIso = new Date().toISOString();
      const updateStmt = env.DB
        .prepare(
          `UPDATE hr_loans_advances
           SET status = 'ACTIVE', approved_by_uid = ?, disbursement_journal_id = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        )
        .bind(ctx.staff_id || ctx.uid, jrnId, nowIso, businessId, loanId);

      await postJournal(env.DB, jrnInput, idempotencyKey, {
        extraStatements: [updateStmt],
      });

      return jsonResponse({ ok: true, business_id: businessId, loan_id: loanId, disbursement_journal_id: jrnId });
    });

    router.post('/api/v2/payroll/loans/:id/repay', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'ledger.post');
      if (!requestedBranch) {
        requirePermission(ctx, 'ledger.post');
      }
      const idempotencyKey = requireIdempotencyKey(request, body);
      const loanId = String(params.id || '').trim();

      const loan = await env.DB
        .prepare('SELECT * FROM hr_loans_advances WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, loanId)
        .first<HrLoanAdvanceRow>();
      if (!loan) throw new GuardError(404, 'LOAN_NOT_FOUND', 'Loan/advance not found.');
      if (requestedBranch && loan.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Loan/advance belongs to a different branch.');
      }
      const loanBranch = assertBranchBelongsToBusiness(ctx, loan.branch_id);
      requirePermission(ctx, 'ledger.post', loanBranch);

      const amountMinor = Math.min(
        loan.balance_minor,
        Math.max(0, parseMinor(body.amount_minor, body.amount_kes))
      );
      if (amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_REPAYMENT', 'Positive repayment amount required.');
      }

      const repaymentDate =
        typeof body.repayment_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.repayment_date.trim())
          ? body.repayment_date.trim()
          : new Date().toISOString().slice(0, 10);
      const periodYm = periodYmFromDate(repaymentDate);
      const settlementCode =
        String(body.settlement_account_code || PAYROLL_ACCOUNT_CODES.MPESA).trim().slice(0, 16);
      const jrnId = makeJournalId('j_lrep');
      const repId = makePayrollId('lrep');
      const nextBalance = Math.max(0, loan.balance_minor - amountMinor);
      const nextStatus = nextBalance <= 0 ? 'SETTLED' : 'ACTIVE';
      const nowIso = new Date().toISOString();

      await postJournal(
        env.DB,
        {
          id: jrnId,
          business_id: businessId,
          branch_id: loan.branch_id,
          entry_date: repaymentDate,
          source_type: 'PAYROLL',
          source_id: repId,
          memo: `Manual staff loan repayment (${loan.id})`,
          currency: 'KES',
          fx_rate: 1,
          created_by: ctx.staff_id || ctx.uid,
          lines: [
            {
              account_code: settlementCode,
              debit_minor: amountMinor,
              credit_minor: 0,
              line_memo: `Loan repayment received`,
            },
            {
              account_code: loan.receivable_account_code || PAYROLL_ACCOUNT_CODES.STAFF_LOANS_RECEIVABLE,
              debit_minor: 0,
              credit_minor: amountMinor,
              line_memo: `Reduce staff loan receivable`,
            },
          ],
        },
        idempotencyKey,
        {
          extraStatements: [
            env.DB
              .prepare(
                `INSERT INTO hr_loan_repayments (
                  id, business_id, loan_id, employee_id, payroll_run_id, payslip_id,
                  period_ym, repayment_date, amount_minor, source, journal_id, idempotency_key, created_at
                ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, 'MANUAL_REPAYMENT', ?, ?, ?)`
              )
              .bind(
                repId,
                businessId,
                loan.id,
                loan.employee_id,
                periodYm,
                repaymentDate,
                amountMinor,
                jrnId,
                idempotencyKey,
                nowIso
              ),
            env.DB
              .prepare(
                `UPDATE hr_loans_advances
                 SET balance_minor = ?, status = ?, updated_at = ?
                 WHERE business_id = ? AND id = ?`
              )
              .bind(nextBalance, nextStatus, nowIso, businessId, loan.id),
          ],
        }
      );

      return jsonResponse({
        ok: true,
        business_id: businessId,
        loan_id: loan.id,
        repaid_minor: amountMinor,
        balance_minor: nextBalance,
        status: nextStatus,
        journal_id: jrnId,
      });
    });

    // 11. Payroll Runs (Preview, Create Draft, Approve, Post Journal, Pay, Statutory Remittance)
    router.post('/api/v2/payroll/runs/preview', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchFilter = resolveOptionalBranchFilter(ctx, body.branch_id, 'reports.view');
      const periodYm = String(body.period_ym || periodYmFromDate()).trim().slice(0, 7);
      const payDate =
        typeof body.pay_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.pay_date.trim())
          ? body.pay_date.trim()
          : `${periodYm}-28`;

      await ensurePayrollSeed(env.DB, businessId, new Date().toISOString());
      const inputs = await loadPayrollComputationInputs(env.DB, businessId, periodYm, branchFilter);
      const summary = computePayrollRun({
        periodYm,
        payDate,
        employees: inputs.employees,
        contracts: inputs.contracts,
        rules: inputs.rules,
        payeBands: inputs.bands,
        deductionTypes: inputs.deductionTypes,
        employeeDeductions: inputs.employeeDeductions,
        activeLoans: inputs.activeLoans,
        attendanceLogs: inputs.attendanceLogs,
        unpaidLeaveByEmployeeMilli: inputs.unpaidLeaveByEmployeeMilli,
      });

      return jsonResponse({ ok: true, business_id: businessId, preview: summary });
    });

    router.post('/api/v2/payroll/runs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchFilter = resolveOptionalBranchFilter(ctx, body.branch_id, 'staff.manage');
      const branchId = branchFilter ?? assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'staff.manage', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const dup = await checkSyncIdempotency(env.DB, businessId, 'payroll_runs', idempotencyKey);
      if (dup) return jsonResponse({ ok: true, deduplicated: true, ...dup });

      const periodYm = String(body.period_ym || periodYmFromDate()).trim().slice(0, 7);
      const payDate =
        typeof body.pay_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.pay_date.trim())
          ? body.pay_date.trim()
          : `${periodYm}-28`;
      const nowIso = new Date().toISOString();

      await ensurePayrollSeed(env.DB, businessId, nowIso);
      const inputs = await loadPayrollComputationInputs(env.DB, businessId, periodYm, branchFilter);
      const summary = computePayrollRun({
        periodYm,
        payDate,
        employees: inputs.employees,
        contracts: inputs.contracts,
        rules: inputs.rules,
        payeBands: inputs.bands,
        deductionTypes: inputs.deductionTypes,
        employeeDeductions: inputs.employeeDeductions,
        activeLoans: inputs.activeLoans,
        attendanceLogs: inputs.attendanceLogs,
        unpaidLeaveByEmployeeMilli: inputs.unpaidLeaveByEmployeeMilli,
      });

      if (summary.employee_count === 0) {
        throw new GuardError(
          400,
          'NO_ACTIVE_CONTRACTS',
          'No active employees with approved contracts found for this payroll period.'
        );
      }

      const runId = makePayrollId('pr');
      const runNo = `PR-${periodYm.replace('-', '')}-${runId.slice(-4).toUpperCase()}`;
      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO payroll_runs (
              id, business_id, branch_id, run_no, period_ym, pay_date, status, employee_count,
              total_gross_minor, total_taxable_minor, total_paye_minor,
              total_nssf_employee_minor, total_nssf_employer_minor, total_shif_minor,
              total_housing_levy_employee_minor, total_housing_levy_employer_minor, total_nita_minor,
              total_other_deductions_minor, total_loan_recovery_minor, total_net_pay_minor,
              total_employer_cost_minor, statutory_snapshot_json, prepared_by_uid,
              idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            runId,
            businessId,
            branchId,
            runNo,
            periodYm,
            payDate,
            summary.employee_count,
            summary.total_gross_minor,
            summary.total_taxable_minor,
            summary.total_paye_minor,
            summary.total_nssf_employee_minor,
            summary.total_nssf_employer_minor,
            summary.total_shif_minor,
            summary.total_housing_levy_employee_minor,
            summary.total_housing_levy_employer_minor,
            summary.total_nita_minor,
            summary.total_other_deductions_minor,
            summary.total_loan_recovery_minor,
            summary.total_net_pay_minor,
            summary.total_employer_cost_minor,
            JSON.stringify({
              rule_versions: summary.rule_versions,
              has_unverified_rules: summary.has_unverified_rules,
            }),
            ctx.staff_id || ctx.uid,
            idempotencyKey,
            nowIso,
            nowIso
          ),
      ];

      for (const ps of summary.payslips) {
        const psId = makePayrollId('ps');
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO payroll_payslips (
                id, business_id, branch_id, payroll_run_id, employee_id, contract_id,
                period_ym, pay_date, employee_name, employee_code, department,
                kra_pin, nssf_no, shif_no, days_worked_milli, unpaid_leave_days_milli, overtime_minutes,
                basic_pay_minor, housing_allowance_minor, transport_allowance_minor,
                other_allowances_minor, overtime_pay_minor, gross_pay_minor,
                nssf_employee_minor, nssf_employer_minor, shif_minor,
                housing_levy_employee_minor, housing_levy_employer_minor, nita_minor,
                taxable_pay_minor, gross_tax_minor, personal_relief_minor,
                insurance_relief_minor, housing_levy_relief_minor, paye_minor,
                other_deductions_minor, loan_recovery_minor, total_deductions_minor,
                net_pay_minor, employer_total_cost_minor, rule_versions_json, lines_json, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              psId,
              businessId,
              ps.branch_id,
              runId,
              ps.employee_id,
              ps.contract_id,
              ps.period_ym,
              ps.pay_date,
              ps.employee_name,
              ps.employee_code,
              ps.department,
              ps.kra_pin,
              ps.nssf_no,
              ps.shif_no,
              ps.days_worked_milli,
              ps.unpaid_leave_days_milli,
              ps.overtime_minutes,
              ps.basic_pay_minor,
              ps.housing_allowance_minor,
              ps.transport_allowance_minor,
              ps.other_allowances_minor,
              ps.overtime_pay_minor,
              ps.gross_pay_minor,
              ps.nssf_employee_minor,
              ps.nssf_employer_minor,
              ps.shif_minor,
              ps.housing_levy_employee_minor,
              ps.housing_levy_employer_minor,
              ps.nita_minor,
              ps.taxable_pay_minor,
              ps.gross_tax_minor,
              ps.personal_relief_minor,
              ps.insurance_relief_minor,
              ps.housing_levy_relief_minor,
              ps.paye_minor,
              ps.other_deductions_minor,
              ps.loan_recovery_minor,
              ps.total_deductions_minor,
              ps.net_pay_minor,
              ps.employer_total_cost_minor,
              JSON.stringify(ps.rule_versions),
              JSON.stringify({
                custom_deduction_lines: ps.custom_deduction_lines,
                loan_recovery_lines: ps.loan_recovery_lines,
              }),
              nowIso
            )
        );
      }

      const resultPayload = {
        payroll_run_id: runId,
        run_no: runNo,
        status: 'DRAFT',
        employee_count: summary.employee_count,
        total_net_pay_minor: summary.total_net_pay_minor,
      };
      stmts.push(
        buildSyncIdempotencyStmt(env.DB, businessId, idempotencyKey, 'payroll_runs', runId, resultPayload, nowIso)
      );
      await execBatches(env.DB, stmts);

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload, run: summary }, 201);
    });

    router.post('/api/v2/payroll/runs/:id/approve', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'ledger.post');
      if (!requestedBranch) {
        requirePermission(ctx, 'ledger.post');
      }
      requireIdempotencyKey(request, body);
      const runId = String(params.id || '').trim();

      const run = await env.DB
        .prepare('SELECT * FROM payroll_runs WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, runId)
        .first<StoredPayrollRunRow>();
      if (!run) throw new GuardError(404, 'RUN_NOT_FOUND', 'Payroll run not found.');
      if (requestedBranch && run.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Payroll run belongs to a different branch.');
      }
      const runBranch = assertBranchBelongsToBusiness(ctx, run.branch_id);
      requirePermission(ctx, 'ledger.post', runBranch);
      if (run.status !== 'DRAFT') {
        throw new GuardError(409, 'RUN_NOT_DRAFT', `Payroll run is already ${run.status}.`);
      }

      const nowIso = new Date().toISOString();
      await env.DB
        .prepare(
          `UPDATE payroll_runs
           SET status = 'APPROVED', approved_by_uid = ?, approved_at = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        )
        .bind(ctx.staff_id || ctx.uid, nowIso, nowIso, businessId, runId)
        .run();

      return jsonResponse({ ok: true, business_id: businessId, payroll_run_id: runId, status: 'APPROVED' });
    });

    router.post('/api/v2/payroll/runs/:id/post', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'ledger.post');
      if (!requestedBranch) {
        requirePermission(ctx, 'ledger.post');
      }
      const idempotencyKey = requireIdempotencyKey(request, body);
      const runId = String(params.id || '').trim();

      const [run, slipsRes] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM payroll_runs WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, runId)
          .first<StoredPayrollRunRow>(),
        env.DB
          .prepare('SELECT * FROM payroll_payslips WHERE business_id = ? AND payroll_run_id = ? LIMIT 200')
          .bind(businessId, runId)
          .all<StoredPayslipRow>(),
      ]);

      if (!run) throw new GuardError(404, 'RUN_NOT_FOUND', 'Payroll run not found.');
      if (requestedBranch && run.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Payroll run belongs to a different branch.');
      }
      const runBranch = assertBranchBelongsToBusiness(ctx, run.branch_id);
      requirePermission(ctx, 'ledger.post', runBranch);
      if (run.accrual_journal_id) {
        return jsonResponse({
          ok: true,
          deduplicated: true,
          payroll_run_id: runId,
          accrual_journal_id: run.accrual_journal_id,
          status: run.status,
        });
      }
      if (run.status !== 'APPROVED' && run.status !== 'DRAFT') {
        throw new GuardError(409, 'INVALID_RUN_STATUS', `Cannot post payroll run in status ${run.status}.`);
      }

      const nowIso = new Date().toISOString();
      const jrnId = makeJournalId('j_pr');
      const accrualInput = buildPayrollAccrualJournalInput({
        journalId: jrnId,
        businessId,
        legalEntityId: ctx.branch_legal_entity_map[run.branch_id] || ctx.legal_entity_id,
        branchId: run.branch_id,
        payrollRunId: run.id,
        runNo: run.run_no,
        periodYm: run.period_ym,
        entryDate: run.pay_date,
        totalGrossMinor: run.total_gross_minor,
        totalPayeMinor: run.total_paye_minor,
        totalNssfEmployeeMinor: run.total_nssf_employee_minor,
        totalNssfEmployerMinor: run.total_nssf_employer_minor,
        totalShifMinor: run.total_shif_minor,
        totalHousingLevyEmployeeMinor: run.total_housing_levy_employee_minor,
        totalHousingLevyEmployerMinor: run.total_housing_levy_employer_minor,
        totalNitaMinor: run.total_nita_minor,
        totalOtherDeductionsMinor: run.total_other_deductions_minor,
        totalLoanRecoveryMinor: run.total_loan_recovery_minor,
        totalNetPayMinor: run.total_net_pay_minor,
        createdBy: ctx.staff_id || ctx.uid,
      });

      const extraStatements: D1Statement[] = [
        env.DB
          .prepare(
            `UPDATE payroll_runs
             SET status = 'POSTED',
                 accrual_journal_id = ?,
                 approved_by_uid = COALESCE(approved_by_uid, ?),
                 approved_at = COALESCE(approved_at, ?),
                 posted_by_uid = ?,
                 posted_at = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(
            jrnId,
            ctx.staff_id || ctx.uid,
            nowIso,
            ctx.staff_id || ctx.uid,
            nowIso,
            nowIso,
            businessId,
            run.id
          ),
      ];

      // Record loan repayments from payslips atomically
      for (const ps of slipsRes.results || []) {
        if (!ps.loan_recovery_minor || ps.loan_recovery_minor <= 0) continue;
        let parsedLines: {
          loan_recovery_lines?: Array<{ loan_id: string; recovered_minor: number }>;
        } = {};
        try {
          parsedLines = JSON.parse(ps.lines_json || '{}');
        } catch {
          parsedLines = {};
        }
        for (const lr of parsedLines.loan_recovery_lines || []) {
          if (!lr.loan_id || lr.recovered_minor <= 0) continue;
          const repId = makePayrollId('lrep');
          extraStatements.push(
            env.DB
              .prepare(
                `INSERT INTO hr_loan_repayments (
                  id, business_id, loan_id, employee_id, payroll_run_id, payslip_id,
                  period_ym, repayment_date, amount_minor, source, journal_id, idempotency_key, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAYROLL_DEDUCTION', ?, ?, ?)`
              )
              .bind(
                repId,
                businessId,
                lr.loan_id,
                ps.employee_id,
                run.id,
                ps.id,
                run.period_ym,
                run.pay_date,
                lr.recovered_minor,
                jrnId,
                `pr_rep:${run.id}:${ps.id}:${lr.loan_id}`,
                nowIso
              )
          );
          extraStatements.push(
            env.DB
              .prepare(
                `UPDATE hr_loans_advances
                 SET balance_minor = MAX(0, balance_minor - ?),
                     status = CASE WHEN balance_minor - ? <= 0 THEN 'SETTLED' ELSE status END,
                     updated_at = ?
                 WHERE business_id = ? AND branch_id = ? AND id = ?`
              )
              .bind(
                lr.recovered_minor,
                lr.recovered_minor,
                nowIso,
                businessId,
                ps.branch_id,
                lr.loan_id
              )
          );
        }
      }

      await postJournal(env.DB, accrualInput, idempotencyKey, { extraStatements });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        payroll_run_id: run.id,
        status: 'POSTED',
        accrual_journal_id: jrnId,
      });
    });

    router.post('/api/v2/payroll/runs/:id/pay', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'ledger.post');
      if (!requestedBranch) {
        requirePermission(ctx, 'ledger.post');
      }
      const idempotencyKey = requireIdempotencyKey(request, body);
      const runId = String(params.id || '').trim();

      const run = await env.DB
        .prepare('SELECT * FROM payroll_runs WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, runId)
        .first<StoredPayrollRunRow>();
      if (!run) throw new GuardError(404, 'RUN_NOT_FOUND', 'Payroll run not found.');
      if (requestedBranch && run.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Payroll run belongs to a different branch.');
      }
      const runBranch = assertBranchBelongsToBusiness(ctx, run.branch_id);
      requirePermission(ctx, 'ledger.post', runBranch);
      if (run.payment_journal_id) {
        return jsonResponse({
          ok: true,
          deduplicated: true,
          payroll_run_id: runId,
          payment_journal_id: run.payment_journal_id,
          status: run.status,
        });
      }
      if (run.status !== 'POSTED') {
        throw new GuardError(409, 'RUN_NOT_POSTED', 'Post payroll accrual journal before disbursing net pay.');
      }

      const settlementAccount =
        String(body.settlement_account_code || PAYROLL_ACCOUNT_CODES.BANK).trim().slice(0, 16);
      const entryDate =
        typeof body.entry_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.entry_date.trim())
          ? body.entry_date.trim()
          : run.pay_date;
      const jrnId = makeJournalId('j_ppay');
      const nowIso = new Date().toISOString();

      const payInput = buildPayrollPaymentJournalInput({
        journalId: jrnId,
        businessId,
        legalEntityId: ctx.branch_legal_entity_map[run.branch_id] || ctx.legal_entity_id,
        branchId: run.branch_id,
        payrollRunId: run.id,
        runNo: run.run_no,
        periodYm: run.period_ym,
        entryDate,
        netPayMinor: run.total_net_pay_minor,
        settlementAccountCode: settlementAccount,
        createdBy: ctx.staff_id || ctx.uid,
      });

      await postJournal(env.DB, payInput, idempotencyKey, {
        extraStatements: [
          env.DB
            .prepare(
              `UPDATE payroll_runs SET status = 'PAID', payment_journal_id = ?, updated_at = ?
               WHERE business_id = ? AND id = ?`
            )
            .bind(jrnId, nowIso, businessId, run.id),
        ],
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        payroll_run_id: run.id,
        status: 'PAID',
        payment_journal_id: jrnId,
      });
    });

    router.post('/api/v2/payroll/runs/:id/remit-statutory', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = resolveRequestedBranch(ctx, body.branch_id, 'ledger.post');
      if (!requestedBranch) {
        requirePermission(ctx, 'ledger.post');
      }
      const idempotencyKey = requireIdempotencyKey(request, body);
      const runId = String(params.id || '').trim();

      const run = await env.DB
        .prepare('SELECT * FROM payroll_runs WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, runId)
        .first<StoredPayrollRunRow>();
      if (!run) throw new GuardError(404, 'RUN_NOT_FOUND', 'Payroll run not found.');
      if (requestedBranch && run.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Payroll run belongs to a different branch.');
      }
      const runBranch = assertBranchBelongsToBusiness(ctx, run.branch_id);
      requirePermission(ctx, 'ledger.post', runBranch);

      const returnType = String(body.return_type || 'PAYE').toUpperCase() as StatutoryReturnType;
      const amountMap: Record<StatutoryReturnType, number> = {
        PAYE: run.total_paye_minor,
        NSSF: run.total_nssf_employee_minor + run.total_nssf_employer_minor,
        SHIF: run.total_shif_minor,
        HOUSING_LEVY: run.total_housing_levy_employee_minor + run.total_housing_levy_employer_minor,
        NITA: run.total_nita_minor,
      };
      const amountMinor = amountMap[returnType] ?? 0;
      const settlementCode =
        String(body.settlement_account_code || PAYROLL_ACCOUNT_CODES.BANK).trim().slice(0, 16);
      const entryDate =
        typeof body.entry_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.entry_date.trim())
          ? body.entry_date.trim()
          : new Date().toISOString().slice(0, 10);

      const jrnId = makeJournalId('j_stat');
      try {
        const remitInput = buildStatutoryRemittanceJournalInput({
          journalId: jrnId,
          businessId,
          legalEntityId: ctx.branch_legal_entity_map[run.branch_id] || ctx.legal_entity_id,
          branchId: run.branch_id,
          payrollRunId: run.id,
          periodYm: run.period_ym,
          entryDate,
          returnType,
          amountMinor,
          settlementAccountCode: settlementCode,
          createdBy: ctx.staff_id || ctx.uid,
        });
        await postJournal(env.DB, remitInput, idempotencyKey);
      } catch (err) {
        rethrowPayrollError(err);
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        payroll_run_id: run.id,
        return_type: returnType,
        amount_minor: amountMinor,
        journal_id: jrnId,
      });
    });

    // 12. Payslips, P9 Tax Cards, Statutory Return Exports, Budgets
    router.get('/api/v2/payroll/payslips', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchFilter = resolveOptionalBranchFilter(
        ctx,
        url.searchParams.get('branch_id'),
        'reports.view'
      );
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const runId = (url.searchParams.get('run_id') || '').trim();
      const employeeId = (url.searchParams.get('employee_id') || '').trim();
      const periodYm = (url.searchParams.get('period_ym') || '').trim();

      let sql = 'SELECT * FROM payroll_payslips WHERE business_id = ?';
      const binds: unknown[] = [businessId];
      if (branchFilter) {
        sql += ' AND branch_id = ?';
        binds.push(branchFilter);
      }
      if (runId) {
        sql += ' AND payroll_run_id = ?';
        binds.push(runId);
      }
      if (employeeId) {
        sql += ' AND employee_id = ?';
        binds.push(employeeId);
      }
      if (periodYm) {
        sql += ' AND period_ym = ?';
        binds.push(periodYm);
      }
      sql += ' ORDER BY period_ym DESC, employee_name ASC LIMIT 200';

      const res = await env.DB.prepare(sql).bind(...binds).all<StoredPayslipRow>();
      return jsonResponse({ ok: true, business_id: businessId, payslips: res.results || [] });
    });

    router.get('/api/v2/payroll/p9', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const requestedBranch = resolveRequestedBranch(
        ctx,
        url.searchParams.get('branch_id'),
        'reports.view'
      );
      if (!requestedBranch) {
        requirePermission(ctx, 'reports.view');
      }
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const employeeId = (url.searchParams.get('employee_id') || '').trim();
      const year =
        Number.parseInt(url.searchParams.get('year') || '', 10) || new Date().getUTCFullYear();

      if (!employeeId) {
        throw new GuardError(400, 'MISSING_EMPLOYEE', 'employee_id is required for P9 report.');
      }

      const [employee, slipsRes, bizUser] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM hr_employees WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, employeeId)
          .first<HrEmployeeRow>(),
        env.DB
          .prepare(
            `SELECT * FROM payroll_payslips
             WHERE business_id = ? AND employee_id = ? AND substr(period_ym, 1, 4) = ?
             ORDER BY period_ym ASC
             LIMIT 48`
          )
          .bind(businessId, employeeId, String(year))
          .all<StoredPayslipRow>(),
        env.DB
          .prepare('SELECT shop_name, kra_pin FROM users WHERE uid = ? LIMIT 1')
          .bind(businessId)
          .first<{ shop_name?: string | null; kra_pin?: string | null }>()
          .catch(() => null),
      ]);

      if (!employee) throw new GuardError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found.');
      if (requestedBranch && employee.branch_id !== requestedBranch) {
        throw new GuardError(403, 'FORBIDDEN', 'Employee belongs to a different branch.');
      }
      const empBranch = assertBranchBelongsToBusiness(ctx, employee.branch_id);
      requirePermission(ctx, 'reports.view', empBranch);

      const p9 = buildP9AnnualTaxCard({
        year,
        employee,
        employerName: bizUser?.shop_name || ctx.username || 'Employer',
        employerKraPin: bizUser?.kra_pin || null,
        payslips: slipsRes.results || [],
      });

      return jsonResponse({ ok: true, business_id: businessId, p9 });
    });

    router.get('/api/v2/payroll/returns/export', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchFilter = resolveOptionalBranchFilter(
        ctx,
        url.searchParams.get('branch_id'),
        'reports.view'
      );
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = (url.searchParams.get('period_ym') || '').trim() || periodYmFromDate();
      const returnType = String(url.searchParams.get('return_type') || 'PAYE').toUpperCase() as StatutoryReturnType;

      if (!['PAYE', 'NSSF', 'SHIF', 'HOUSING_LEVY', 'NITA'].includes(returnType)) {
        throw new GuardError(400, 'INVALID_RETURN_TYPE', 'return_type must be PAYE, NSSF, SHIF, HOUSING_LEVY, or NITA.');
      }

      const slipsRes = branchFilter
        ? await env.DB
            .prepare(
              `SELECT * FROM payroll_payslips
               WHERE business_id = ? AND branch_id = ? AND period_ym = ?
               ORDER BY employee_code ASC
               LIMIT 300`
            )
            .bind(businessId, branchFilter, periodYm)
            .all<StoredPayslipRow>()
        : await env.DB
            .prepare(
              `SELECT * FROM payroll_payslips
               WHERE business_id = ? AND period_ym = ?
               ORDER BY employee_code ASC
               LIMIT 300`
            )
            .bind(businessId, periodYm)
            .all<StoredPayslipRow>();

      const exp = buildStatutoryReturnExport({
        returnType,
        periodYm,
        payslips: slipsRes.results || [],
      });

      return jsonResponse({ ok: true, business_id: businessId, export: exp });
    });

    router.post('/api/v2/payroll/budgets', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      requireIdempotencyKey(request, body);

      const periodYm = String(body.period_ym || periodYmFromDate()).trim().slice(0, 7);
      const department = String(body.department || 'ALL').trim().slice(0, 64) || 'ALL';
      const budgetGrossMinor = Math.max(0, parseMinor(body.budget_gross_minor, body.budget_gross_kes));
      const budgetCostMinor = Math.max(
        budgetGrossMinor,
        parseMinor(body.budget_employer_cost_minor, body.budget_employer_cost_kes)
      );
      const budgetHeadcount = Math.max(0, Math.trunc(Number(body.budget_headcount || 0)));
      const id = makePayrollId('pbd');
      const nowIso = new Date().toISOString();

      await env.DB
        .prepare(
          `INSERT INTO hr_payroll_budgets (
            id, business_id, branch_id, period_ym, department,
            budget_gross_minor, budget_employer_cost_minor, budget_headcount,
            note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, period_ym, department) DO UPDATE SET
            budget_gross_minor = excluded.budget_gross_minor,
            budget_employer_cost_minor = excluded.budget_employer_cost_minor,
            budget_headcount = excluded.budget_headcount,
            note = excluded.note,
            updated_at = excluded.updated_at`
        )
        .bind(
          id,
          businessId,
          branchId,
          periodYm,
          department,
          budgetGrossMinor,
          budgetCostMinor,
          budgetHeadcount,
          typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null,
          ctx.staff_id || ctx.uid,
          nowIso,
          nowIso
        )
        .run();

      return jsonResponse({ ok: true, business_id: businessId, budget_id: id }, 201);
    });

    router.get('/api/v2/payroll/budget-comparison', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchFilter = resolveOptionalBranchFilter(
        ctx,
        url.searchParams.get('branch_id'),
        'reports.view'
      );
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = (url.searchParams.get('period_ym') || '').trim() || periodYmFromDate();

      const [budgetsRes, slipsRes] = await Promise.all([
        (branchFilter
          ? env.DB
              .prepare(
                'SELECT * FROM hr_payroll_budgets WHERE business_id = ? AND branch_id = ? AND period_ym = ? LIMIT 100'
              )
              .bind(businessId, branchFilter, periodYm)
          : env.DB
              .prepare(
                'SELECT * FROM hr_payroll_budgets WHERE business_id = ? AND period_ym = ? LIMIT 100'
              )
              .bind(businessId, periodYm)
        ).all<PayrollBudgetRow>(),
        (branchFilter
          ? env.DB
              .prepare(
                `SELECT period_ym, department, gross_pay_minor, employer_total_cost_minor
                 FROM payroll_payslips
                 WHERE business_id = ? AND branch_id = ? AND period_ym = ?
                 LIMIT 300`
              )
              .bind(businessId, branchFilter, periodYm)
          : env.DB
              .prepare(
                `SELECT period_ym, department, gross_pay_minor, employer_total_cost_minor
                 FROM payroll_payslips
                 WHERE business_id = ? AND period_ym = ?
                 LIMIT 300`
              )
              .bind(businessId, periodYm)
        ).all<Pick<StoredPayslipRow, 'period_ym' | 'department' | 'gross_pay_minor' | 'employer_total_cost_minor'>>(),
      ]);

      const comparison = comparePayrollToBudget({
        periodYm,
        budgets: budgetsRes.results || [],
        payslips: slipsRes.results || [],
      });

      return jsonResponse({ ok: true, business_id: businessId, comparison });
    });
  },
};
