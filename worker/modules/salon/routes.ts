import { isBranchBoundRole } from '../../../src/shared/orgRbac/assignableRoles.ts';
import {
  addDaysIsoDate,
  buildSalonAppointmentSaleJournalInput,
  buildSalonCommissionAccrualJournalInput,
  buildSalonConsumableCogsJournalInput,
  buildSalonDepositJournalInput,
  buildSalonNoShowForfeitureJournalInput,
  buildSalonPackagePurchaseJournalInput,
  computeAppointmentPricingTotals,
  computeCommissionMinor,
  computeEndTimeFromStartAndDuration,
  computeSalonProfitabilityReport,
  computeServiceConsumableCostMinor,
  computeTaxSplitMinor,
  parseTimeToMinutes,
  resolveEffectiveCommissionRule,
  resolveEffectiveSalonPolicy,
  resolveEffectiveSalonTaxRule,
  SalonDomainError,
} from '../../../src/shared/salon/engine.ts';
import type {
  SalonAppointmentDepositRecord,
  SalonAppointmentRecord,
  SalonAppointmentServiceRecord,
  SalonAppointmentStatus,
  SalonCommissionRuleRecord,
  SalonCommissionType,
  SalonCustomerPackageRecord,
  SalonDepositMethod,
  SalonPackageRecord,
  SalonPackageType,
  SalonPaymentMethod,
  SalonPolicyRuleKey,
  SalonPolicyRuleRecord,
  SalonScheduleStatus,
  SalonServiceConsumableInput,
  SalonServiceConsumableRecord,
  SalonServiceRecord,
  SalonStaffRecord,
  SalonStaffScheduleRecord,
  SalonStationRecord,
  SalonTaxRuleRecord,
  SalonVerificationStatus,
} from '../../../src/shared/salon/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import { ensureBusinessCoa } from '../accounting/posting.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  issueSkuStockForOperation,
  issueSkuStockForOperationsBatch,
  loadSkuValuationState,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import type { WorkerModule } from '../registry.ts';

const VALID_PAY_METHODS = new Set<SalonPaymentMethod>(['cash', 'mpesa', 'bank', 'credit']);
const VALID_DEPOSIT_METHODS = new Set<SalonDepositMethod>(['cash', 'mpesa', 'bank']);
const VALID_APPT_STATUSES = new Set<SalonAppointmentStatus>([
  'BOOKED',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);
const VALID_SCHEDULE_STATUSES = new Set<SalonScheduleStatus>(['AVAILABLE', 'ON_LEAVE', 'BLOCKED']);
const VALID_COMM_TYPES = new Set<SalonCommissionType>(['PERCENT_BPS', 'FLAT_MINOR']);
const VALID_PKG_TYPES = new Set<SalonPackageType>(['SESSION_PACK', 'MEMBERSHIP']);
const VALID_POLICY_KEYS = new Set<SalonPolicyRuleKey>([
  'DEFAULT_TAX_CODE',
  'DEFAULT_DEPOSIT_BPS',
  'NO_SHOW_FORFEIT_DEPOSIT',
  'DEFAULT_COMMISSION_BPS',
  'REBOOK_REMINDER_LEAD_DAYS',
  'OPEN_MINUTES_PER_DAY',
  'SERVICE_REVENUE_ACCOUNT',
  'DEFERRED_REVENUE_ACCOUNT',
  'COMMISSION_EXPENSE_ACCOUNT',
]);

function cleanIsoDate(val: unknown, fallback: string): string {
  const s = cleanText(val, 16) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function cleanInt(val: unknown, fallback = 0): number {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

function genSalonNo(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

function resolveSalonWriteBranch(ctx: Parameters<typeof resolveBranchId>[0], requested: unknown): string {
  if (requested === '*') {
    resolveConsolidatedOrBranchScope(ctx, '*', { allowStar: true });
    return '*';
  }
  return resolveBranchId(ctx, requested);
}

function scopeSalonIdempotencyKey(operation: string, branchId: string, key: string): string {
  return `salon:${operation}:${branchId}:${key}`;
}

async function assertSalonResourceBranch(
  db: Env['DB'],
  table:
    | 'salon_policy_rules'
    | 'salon_tax_rules'
    | 'salon_services'
    | 'salon_staff'
    | 'salon_stations'
    | 'salon_staff_schedules'
    | 'salon_commission_rules'
    | 'salon_packages'
    | 'salon_customer_packages',
  businessId: string,
  resourceId: string,
  branchId: string
): Promise<void> {
  if (!resourceId) return;
  const row = await db
    .prepare(`SELECT branch_id FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, resourceId)
    .first<{ branch_id: string }>();
  if (row && row.branch_id !== branchId) {
    throw new GuardError(403, 'FORBIDDEN', 'Salon resource is outside the selected branch.');
  }
}

async function ensureSalonCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((c) => c.account_code));
  const required: Array<
    [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE', 'DEBIT' | 'CREDIT', string, string]
  > = [
    ['1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', '2095', 'tax_liability'],
    ['2200', 'Staff Wages & Commission Liability', 'LIABILITY', 'CREDIT', '2095', 'payroll_liability'],
    ['2300', 'Unearned / Deferred Revenue', 'LIABILITY', 'CREDIT', '2295', 'deferred_revenue'],
    ['4020', 'Service, Route & Subscription Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['4025', 'Chair & Mobile Call-Out Service Fees', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['5010', 'Cost of Goods Sold (COGS)', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
    ['5215', 'Stylist & Technician Commission Expense', 'EXPENSE', 'DEBIT', '5210', 'operating_opex'],
  ];
  const missing = required.filter(([code]) => !existing.has(code));
  if (missing.length === 0) return;
  const nowIso = new Date().toISOString();
  await runBatches(
    db,
    missing.map(([code, name, acctType, side, parentCode, subtype]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'services', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureSalonDefaultsSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<void> {
  const existing = await db
    .prepare('SELECT id FROM salon_policy_rules WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (existing) return;

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = [];
  const defaults: Array<[string, SalonPolicyRuleKey, number, string | null, string, string]> = [
    ['taxcode', 'DEFAULT_TAX_CODE', 0, 'SALON_STD', 'code', 'Default tax rule code for salon services'],
    ['dep', 'DEFAULT_DEPOSIT_BPS', 0, null, 'bps', 'Default booking deposit percentage in bps (0 until verified)'],
    ['noshow', 'NO_SHOW_FORFEIT_DEPOSIT', 1, null, 'bool', 'Forfeit held deposit on NO_SHOW (1=yes, 0=no)'],
    ['comm', 'DEFAULT_COMMISSION_BPS', 0, null, 'bps', 'Fallback commission rate in bps (0 until verified)'],
    ['rebook', 'REBOOK_REMINDER_LEAD_DAYS', 28, null, 'days', 'Default days after visit for rebooking reminder job'],
    ['openmins', 'OPEN_MINUTES_PER_DAY', 600, null, 'mins', 'Standard operating minutes per chair per day'],
  ];
  for (const [suffix, key, valInt, valText, unit, notes] of defaults) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO salon_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(`spr_${businessId}_${suffix}`, businessId, key, valInt, valText, unit, notes, actorUid, nowIso, nowIso)
    );
  }
  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO salon_tax_rules (
          id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive, output_account_code,
          effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'SALON_STD', 'Standard Salon & Service Tax (Verify Rate)', 0, 1, '2100',
          '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
          'Placeholder 0 bps tax row; configure verified KRA VAT rate before production use', ?, ?, ?)`
      )
      .bind(`str_${businessId}_std`, businessId, actorUid, nowIso, nowIso)
  );
  await runBatches(db, stmts);
}

async function loadSalonPricingContext(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  asOfDate: string,
  requestedTaxCode?: string | null
) {
  const [policiesRes, taxRulesRes, commRulesRes] = await Promise.all([
    db
      .prepare('SELECT * FROM salon_policy_rules WHERE business_id = ? ORDER BY effective_from DESC LIMIT 50')
      .bind(businessId)
      .all<SalonPolicyRuleRecord>(),
    db
      .prepare('SELECT * FROM salon_tax_rules WHERE business_id = ? ORDER BY effective_from DESC LIMIT 40')
      .bind(businessId)
      .all<SalonTaxRuleRecord>(),
    db
      .prepare('SELECT * FROM salon_commission_rules WHERE business_id = ? AND active = 1 ORDER BY effective_from DESC LIMIT 120')
      .bind(businessId)
      .all<SalonCommissionRuleRecord>(),
  ]);

  const policies = policiesRes.results || [];
  const taxRules = taxRulesRes.results || [];
  const commissionRules = commRulesRes.results || [];

  const defaultTaxCodePolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'DEFAULT_TAX_CODE',
    as_of_date: asOfDate,
  });
  const taxCode =
    cleanText(requestedTaxCode, 32) ||
    cleanText(defaultTaxCodePolicy?.value_text, 32) ||
    'SALON_STD';
  const taxRule = resolveEffectiveSalonTaxRule(taxRules, {
    business_id: businessId,
    branch_id: branchId,
    tax_code: taxCode,
    as_of_date: asOfDate,
  });

  const depositPolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'DEFAULT_DEPOSIT_BPS',
    as_of_date: asOfDate,
  });
  const noShowForfeitPolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'NO_SHOW_FORFEIT_DEPOSIT',
    as_of_date: asOfDate,
  });
  const defaultCommissionPolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'DEFAULT_COMMISSION_BPS',
    as_of_date: asOfDate,
  });
  const rebookLeadPolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'REBOOK_REMINDER_LEAD_DAYS',
    as_of_date: asOfDate,
  });
  const openMinsPolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'OPEN_MINUTES_PER_DAY',
    as_of_date: asOfDate,
  });
  const serviceRevAcctPolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'SERVICE_REVENUE_ACCOUNT',
    as_of_date: asOfDate,
  });
  const deferredRevAcctPolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'DEFERRED_REVENUE_ACCOUNT',
    as_of_date: asOfDate,
  });
  const commExpAcctPolicy = resolveEffectiveSalonPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'COMMISSION_EXPENSE_ACCOUNT',
    as_of_date: asOfDate,
  });

  return {
    policies: policies.filter((rule) => rule.branch_id === branchId || rule.branch_id === '*'),
    taxRules: taxRules.filter((rule) => rule.branch_id === branchId || rule.branch_id === '*'),
    commissionRules: commissionRules.filter((rule) => rule.branch_id === branchId || rule.branch_id === '*'),
    taxCode,
    taxRateBps: Math.max(0, Math.round(Number(taxRule?.rate_bps ?? 0))),
    taxInclusive: Number(taxRule?.tax_inclusive ?? 1) === 1,
    taxOutputAccountCode: cleanText(taxRule?.output_account_code, 16) || '2100',
    defaultDepositBps: Math.max(0, Math.round(Number(depositPolicy?.value_int ?? 0))),
    noShowForfeitDeposit: Number(noShowForfeitPolicy?.value_int ?? 1) === 1,
    defaultCommissionBps: Math.max(0, Math.round(Number(defaultCommissionPolicy?.value_int ?? 0))),
    rebookLeadDays: Math.max(1, Math.round(Number(rebookLeadPolicy?.value_int ?? 28))),
    openMinutesPerDay: Math.max(60, Math.round(Number(openMinsPolicy?.value_int ?? 600))),
    serviceRevenueAccountCode: cleanText(serviceRevAcctPolicy?.value_text, 16) || '4020',
    deferredRevenueAccountCode: cleanText(deferredRevAcctPolicy?.value_text, 16) || '2300',
    commissionExpenseAccountCode: cleanText(commExpAcctPolicy?.value_text, 16) || '5215',
  };
}

function intervalsOverlap(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && startB < endA;
}

async function assertNoAppointmentConflict(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    appointmentDate: string;
    startTime: string;
    endTime: string;
    staffId: string;
    stationId?: string | null;
    excludeAppointmentId?: string;
  }
): Promise<void> {
  const existingRes = await db
    .prepare(
      `SELECT id, staff_id, station_id, start_time, end_time, appointment_no
       FROM salon_appointments
       WHERE business_id = ? AND branch_id = ? AND appointment_date = ?
         AND status NOT IN ('CANCELLED', 'NO_SHOW', 'COMPLETED')
       LIMIT 100`
    )
    .bind(opts.businessId, opts.branchId, opts.appointmentDate)
    .all<{
      id: string;
      staff_id: string;
      station_id: string | null;
      start_time: string;
      end_time: string;
      appointment_no: string;
    }>();

  const reqStart = parseTimeToMinutes(opts.startTime);
  const reqEnd = parseTimeToMinutes(opts.endTime);

  for (const row of existingRes.results || []) {
    if (opts.excludeAppointmentId && row.id === opts.excludeAppointmentId) continue;
    const rowStart = parseTimeToMinutes(row.start_time);
    const rowEnd = parseTimeToMinutes(row.end_time);
    if (!intervalsOverlap(reqStart, reqEnd, rowStart, rowEnd)) continue;

    if (row.staff_id === opts.staffId) {
      throw new GuardError(
        409,
        'STAFF_SLOT_CONFLICT',
        `Stylist is already booked (${row.start_time}-${row.end_time}, ${row.appointment_no}).`
      );
    }
    if (opts.stationId && row.station_id && row.station_id === opts.stationId) {
      throw new GuardError(
        409,
        'STATION_SLOT_CONFLICT',
        `Chair/station is already booked (${row.start_time}-${row.end_time}, ${row.appointment_no}).`
      );
    }
  }
}

export const salonModule: WorkerModule = {
  name: 'salon',
  register(router) {
    // 1. Bootstrap Salon & Professional Services workspace
    router.get('/api/v2/salon/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOfDate = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());
      const actorUid = effectiveActorUid(ctx);

      const activeAssignments = ctx.assignments.filter((assignment) => assignment.active);
      const hasBroadScope = activeAssignments.some((assignment) => assignment.scope_type !== 'branch');
      const isBranchRestricted = isBranchBoundRole(ctx.role) || (activeAssignments.length > 0 && !hasBroadScope);
      if (!isBranchRestricted) {
        await ensureSalonDefaultsSeeded(env.DB, businessId, actorUid);
      }

      const [
        pricingCtx,
        servicesRes,
        consumablesRes,
        staffRes,
        stationsRes,
        schedulesRes,
        packagesRes,
        custPackagesRes,
        apptsRes,
        apptServicesRes,
        depositsRes,
      ] = await Promise.all([
        loadSalonPricingContext(env.DB, businessId, branchId, asOfDate),
        env.DB
          .prepare('SELECT * FROM salon_services WHERE business_id = ? AND branch_id = ? ORDER BY category ASC, name ASC LIMIT 120')
          .bind(businessId, branchId)
          .all<SalonServiceRecord>(),
        env.DB
          .prepare(`SELECT c.* FROM salon_service_consumables c
            INNER JOIN salon_services s ON s.business_id = c.business_id AND s.id = c.service_id
            WHERE c.business_id = ? AND s.branch_id = ? LIMIT 300`)
          .bind(businessId, branchId)
          .all<SalonServiceConsumableRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_staff WHERE business_id = ? AND branch_id = ? ORDER BY staff_name ASC LIMIT 80')
          .bind(businessId, branchId)
          .all<SalonStaffRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_stations WHERE business_id = ? AND branch_id = ? ORDER BY station_code ASC LIMIT 60')
          .bind(businessId, branchId)
          .all<SalonStationRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_staff_schedules WHERE business_id = ? AND branch_id = ? ORDER BY schedule_date DESC, start_time ASC LIMIT 120')
          .bind(businessId, branchId)
          .all<SalonStaffScheduleRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_packages WHERE business_id = ? AND branch_id = ? ORDER BY name ASC LIMIT 80')
          .bind(businessId, branchId)
          .all<SalonPackageRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_customer_packages WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 120')
          .bind(businessId, branchId)
          .all<SalonCustomerPackageRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_appointments WHERE business_id = ? AND branch_id = ? ORDER BY appointment_date DESC, start_time DESC LIMIT 120')
          .bind(businessId, branchId)
          .all<SalonAppointmentRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_appointment_services WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 300')
          .bind(businessId, branchId)
          .all<SalonAppointmentServiceRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_appointment_deposits WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 200')
          .bind(businessId, branchId)
          .all<SalonAppointmentDepositRecord>(),
      ]);

      const consByService = new Map<string, SalonServiceConsumableRecord[]>();
      for (const c of consumablesRes.results || []) {
        const list = consByService.get(c.service_id) || [];
        list.push(c);
        consByService.set(c.service_id, list);
      }

      const services = (servicesRes.results || []).map((s) => ({
        ...s,
        consumables: consByService.get(s.id) || [],
      }));

      const svcByAppt = new Map<string, SalonAppointmentServiceRecord[]>();
      for (const line of apptServicesRes.results || []) {
        const list = svcByAppt.get(line.appointment_id) || [];
        list.push(line);
        svcByAppt.set(line.appointment_id, list);
      }

      const depByAppt = new Map<string, SalonAppointmentDepositRecord[]>();
      for (const d of depositsRes.results || []) {
        const list = depByAppt.get(d.appointment_id) || [];
        list.push(d);
        depByAppt.set(d.appointment_id, list);
      }

      const appointments = (apptsRes.results || []).map((a) => ({
        ...a,
        services: svcByAppt.get(a.id) || [],
        deposits: depByAppt.get(a.id) || [],
      }));

      const analytics = computeSalonProfitabilityReport({
        appointments,
        appointmentServices: apptServicesRes.results || [],
        stations: stationsRes.results || [],
        schedules: schedulesRes.results || [],
        openMinutesPerDay: pricingCtx.openMinutesPerDay,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        policies: pricingCtx.policies,
        tax_rules: pricingCtx.taxRules,
        services,
        staff: staffRes.results || [],
        stations: stationsRes.results || [],
        schedules: schedulesRes.results || [],
        commission_rules: pricingCtx.commissionRules,
        packages: packagesRes.results || [],
        customer_packages: custPackagesRes.results || [],
        appointments,
        analytics,
      });
    });

    // 2. Save effective-dated policy rule
    router.post('/api/v2/salon/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveSalonWriteBranch(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);
      const idempotencyKey = scopeSalonIdempotencyKey('policies', branchId, requireIdempotencyKey(request, body));
      const id = cleanText(body.id, 64) || nextId('spr');
      await assertSalonResourceBranch(env.DB, 'salon_policy_rules', businessId, id, branchId);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleKey = cleanText(body.rule_key, 48) as SalonPolicyRuleKey | null;
      if (!ruleKey || !VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported salon policy rule_key.');
      }
      const nowIso = new Date().toISOString();
      const verificationStatus: SalonVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const policy: SalonPolicyRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: cleanInt(body.value_int, 0),
        value_text: cleanText(body.value_text, 64),
        unit: cleanText(body.unit, 16) || 'bps',
        effective_from: cleanIsoDate(body.effective_from, todayIsoDate()),
        effective_to: cleanText(body.effective_to, 16),
        verification_status: verificationStatus,
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 240),
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, policy };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO salon_policy_rules (
              id, business_id, branch_id, rule_key, value_int, value_text, unit,
              effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              branch_id = excluded.branch_id,
              value_int = excluded.value_int,
              value_text = excluded.value_text,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            policy.id,
            policy.business_id,
            policy.branch_id,
            policy.rule_key,
            policy.value_int,
            policy.value_text ?? null,
            policy.unit,
            policy.effective_from,
            policy.effective_to ?? null,
            policy.verification_status,
            policy.active,
            policy.notes ?? null,
            policy.created_by ?? null,
            policy.created_at,
            policy.updated_at
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_policy_rules', policy.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 3. Save effective-dated tax rule
    router.post('/api/v2/salon/tax-rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveSalonWriteBranch(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);
      const idempotencyKey = scopeSalonIdempotencyKey('tax-rules', branchId, requireIdempotencyKey(request, body));
      const taxRuleId = cleanText(body.id, 64) || nextId('str');
      await assertSalonResourceBranch(env.DB, 'salon_tax_rules', businessId, taxRuleId, branchId);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const taxCode = cleanText(body.tax_code, 32);
      const label = cleanText(body.label, 120);
      if (!taxCode || !label) {
        throw new GuardError(400, 'INVALID_TAX_RULE', 'tax_code and label are required.');
      }
      const rateBps = cleanInt(body.rate_bps, 0);
      if (rateBps < 0 || rateBps > 10000) {
        throw new GuardError(400, 'INVALID_RATE', 'rate_bps must be between 0 and 10000.');
      }
      const nowIso = new Date().toISOString();
      const verificationStatus: SalonVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const taxRule: SalonTaxRuleRecord = {
        id: taxRuleId,
        business_id: businessId,
        branch_id: branchId,
        tax_code: taxCode,
        label,
        rate_bps: rateBps,
        tax_inclusive: body.tax_inclusive === false || body.tax_inclusive === 0 ? 0 : 1,
        output_account_code: cleanText(body.output_account_code, 16) || '2100',
        effective_from: cleanIsoDate(body.effective_from, todayIsoDate()),
        effective_to: cleanText(body.effective_to, 16),
        verification_status: verificationStatus,
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 240),
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, tax_rule: taxRule };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO salon_tax_rules (
              id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive, output_account_code,
              effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              label = excluded.label,
              rate_bps = excluded.rate_bps,
              tax_inclusive = excluded.tax_inclusive,
              output_account_code = excluded.output_account_code,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            taxRule.id,
            taxRule.business_id,
            taxRule.branch_id,
            taxRule.tax_code,
            taxRule.label,
            taxRule.rate_bps,
            taxRule.tax_inclusive,
            taxRule.output_account_code,
            taxRule.effective_from,
            taxRule.effective_to ?? null,
            taxRule.verification_status,
            taxRule.active,
            taxRule.notes ?? null,
            taxRule.created_by ?? null,
            taxRule.created_at,
            taxRule.updated_at
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_tax_rules', taxRule.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 4. Create or update salon service + consumables
    router.post('/api/v2/salon/services', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const serviceId = cleanText(body.id, 64) || nextId('ssrv');
      const idempotencyKey = scopeSalonIdempotencyKey('services', branchId, requireIdempotencyKey(request, body));
      await assertSalonResourceBranch(env.DB, 'salon_services', businessId, serviceId, branchId);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const name = cleanText(body.name, 120);
      if (!name) {
        throw new GuardError(400, 'INVALID_SERVICE', 'Service name is required.');
      }
      const durationMins = Math.max(5, Math.min(720, cleanInt(body.duration_mins, 60)));
      const priceMinor = Math.max(0, cleanInt(body.price_minor, 0));
      const consumablesRaw = Array.isArray(body.consumables) ? body.consumables : [];
      const consumables: SalonServiceConsumableInput[] = consumablesRaw
        .slice(0, 25)
        .map((raw) => {
          const item = raw as Record<string, unknown>;
          return {
            material_sku_id: cleanText(item.material_sku_id, 64) || nextId('sku'),
            material_sku_code: cleanText(item.material_sku_code, 48) || 'BACKBAR',
            material_sku_name: cleanText(item.material_sku_name, 120) || 'Salon Consumable',
            unit: cleanText(item.unit, 16) || 'ml',
            qty_per_service_milli: Math.max(1, cleanInt(item.qty_per_service_milli, 1000)),
            std_unit_cost_minor: Math.max(0, cleanInt(item.std_unit_cost_minor, 0)),
            is_optional: Boolean(item.is_optional),
            notes: cleanText(item.notes, 160) || undefined,
          };
        });

      const stdConsumableCostMinor = computeServiceConsumableCostMinor(consumables);
      const nowIso = new Date().toISOString();
      const serviceCode = cleanText(body.service_code, 32) || genSalonNo('SRV');
      const verificationStatus: SalonVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

      const service: SalonServiceRecord = {
        id: serviceId,
        business_id: businessId,
        branch_id: branchId,
        service_code: serviceCode,
        name,
        category: cleanText(body.category, 64) || 'Hair & Styling',
        duration_mins: durationMins,
        price_minor: priceMinor,
        tax_code: cleanText(body.tax_code, 32) || 'SALON_STD',
        station_type: cleanText(body.station_type, 32) || 'CHAIR',
        default_commission_bps: Math.max(0, Math.min(10000, cleanInt(body.default_commission_bps, 0))),
        rebook_interval_days: Math.max(0, cleanInt(body.rebook_interval_days, 28)),
        std_consumable_cost_minor: stdConsumableCostMinor,
        active: body.active === false || body.active === 0 ? 0 : 1,
        verification_status: verificationStatus,
        notes: cleanText(body.notes, 240),
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO salon_services (
              id, business_id, branch_id, service_code, name, category, duration_mins, price_minor,
              tax_code, station_type, default_commission_bps, rebook_interval_days,
              std_consumable_cost_minor, active, verification_status, notes, created_by,
              idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              name = excluded.name,
              category = excluded.category,
              duration_mins = excluded.duration_mins,
              price_minor = excluded.price_minor,
              tax_code = excluded.tax_code,
              station_type = excluded.station_type,
              default_commission_bps = excluded.default_commission_bps,
              rebook_interval_days = excluded.rebook_interval_days,
              std_consumable_cost_minor = excluded.std_consumable_cost_minor,
              active = excluded.active,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            service.id,
            service.business_id,
            service.branch_id,
            service.service_code,
            service.name,
            service.category,
            service.duration_mins,
            service.price_minor,
            service.tax_code,
            service.station_type,
            service.default_commission_bps,
            service.rebook_interval_days,
            service.std_consumable_cost_minor,
            service.active,
            service.verification_status,
            service.notes ?? null,
            service.created_by ?? null,
            idempotencyKey,
            service.created_at,
            service.updated_at
          ),
        env.DB
          .prepare('DELETE FROM salon_service_consumables WHERE business_id = ? AND service_id = ?')
          .bind(businessId, service.id),
      ];

      const savedConsumables: SalonServiceConsumableRecord[] = [];
      for (const c of consumables) {
        const rec: SalonServiceConsumableRecord = {
          id: nextId('scon'),
          business_id: businessId,
          service_id: service.id,
          material_sku_id: c.material_sku_id,
          material_sku_code: c.material_sku_code,
          material_sku_name: c.material_sku_name,
          unit: c.unit,
          qty_per_service_milli: c.qty_per_service_milli,
          std_unit_cost_minor: c.std_unit_cost_minor,
          is_optional: c.is_optional ? 1 : 0,
          notes: c.notes ?? null,
          created_at: nowIso,
        };
        savedConsumables.push(rec);
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO salon_service_consumables (
                id, business_id, service_id, material_sku_id, material_sku_code, material_sku_name,
                unit, qty_per_service_milli, std_unit_cost_minor, is_optional, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              rec.id,
              rec.business_id,
              rec.service_id,
              rec.material_sku_id,
              rec.material_sku_code,
              rec.material_sku_name,
              rec.unit,
              rec.qty_per_service_milli,
              rec.std_unit_cost_minor,
              rec.is_optional,
              rec.notes ?? null,
              rec.created_at
            )
        );
      }

      service.consumables = savedConsumables;
      const result = { ok: true, service };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_services', service.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 5. Save staff member
    router.post('/api/v2/salon/staff', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const staffId = cleanText(body.id, 64) || nextId('sstf');
      const idempotencyKey = scopeSalonIdempotencyKey('staff', branchId, requireIdempotencyKey(request, body));
      await assertSalonResourceBranch(env.DB, 'salon_staff', businessId, staffId, branchId);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const staffName = cleanText(body.staff_name, 100);
      if (!staffName) {
        throw new GuardError(400, 'INVALID_STAFF', 'staff_name is required.');
      }
      const nowIso = new Date().toISOString();
      const staff: SalonStaffRecord = {
        id: staffId,
        business_id: businessId,
        branch_id: branchId,
        staff_code: cleanText(body.staff_code, 32) || genSalonNo('STF'),
        staff_name: staffName,
        role_title: cleanText(body.role_title, 64) || 'Stylist',
        phone: cleanText(body.phone, 24),
        base_commission_bps: Math.max(0, Math.min(10000, cleanInt(body.base_commission_bps, 0))),
        hourly_cost_minor: Math.max(0, cleanInt(body.hourly_cost_minor, 0)),
        active: body.active === false || body.active === 0 ? 0 : 1,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, staff };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO salon_staff (
              id, business_id, branch_id, staff_code, staff_name, role_title, phone,
              base_commission_bps, hourly_cost_minor, active, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              staff_name = excluded.staff_name,
              role_title = excluded.role_title,
              phone = excluded.phone,
              base_commission_bps = excluded.base_commission_bps,
              hourly_cost_minor = excluded.hourly_cost_minor,
              active = excluded.active,
              updated_at = excluded.updated_at`
          )
          .bind(
            staff.id,
            staff.business_id,
            staff.branch_id,
            staff.staff_code,
            staff.staff_name,
            staff.role_title,
            staff.phone ?? null,
            staff.base_commission_bps,
            staff.hourly_cost_minor,
            staff.active,
            idempotencyKey,
            effectiveActorUid(ctx),
            staff.created_at,
            staff.updated_at
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_staff', staff.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 6. Save chair / station
    router.post('/api/v2/salon/stations', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const stationId = cleanText(body.id, 64) || nextId('sstn');
      const idempotencyKey = scopeSalonIdempotencyKey('stations', branchId, requireIdempotencyKey(request, body));
      await assertSalonResourceBranch(env.DB, 'salon_stations', businessId, stationId, branchId);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const stationCode = cleanText(body.station_code, 32);
      const stationName = cleanText(body.station_name, 80);
      if (!stationCode || !stationName) {
        throw new GuardError(400, 'INVALID_STATION', 'station_code and station_name are required.');
      }
      const nowIso = new Date().toISOString();
      const station: SalonStationRecord = {
        id: stationId,
        business_id: businessId,
        branch_id: branchId,
        station_code: stationCode,
        station_name: stationName,
        station_type: cleanText(body.station_type, 32) || 'CHAIR',
        hourly_overhead_minor: Math.max(0, cleanInt(body.hourly_overhead_minor, 0)),
        active: body.active === false || body.active === 0 ? 0 : 1,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, station };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO salon_stations (
              id, business_id, branch_id, station_code, station_name, station_type,
              hourly_overhead_minor, active, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, station_code) DO UPDATE SET
              station_name = excluded.station_name,
              station_type = excluded.station_type,
              hourly_overhead_minor = excluded.hourly_overhead_minor,
              active = excluded.active,
              updated_at = excluded.updated_at`
          )
          .bind(
            station.id,
            station.business_id,
            station.branch_id,
            station.station_code,
            station.station_name,
            station.station_type,
            station.hourly_overhead_minor,
            station.active,
            idempotencyKey,
            effectiveActorUid(ctx),
            station.created_at,
            station.updated_at
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_stations', station.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 7. Save staff calendar schedule
    router.post('/api/v2/salon/schedules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeSalonIdempotencyKey('schedules', branchId, requireIdempotencyKey(request, body));

      const staffId = cleanText(body.staff_id, 64);
      if (!staffId) {
        throw new GuardError(400, 'INVALID_STAFF', 'staff_id is required.');
      }
      const staffRow = await env.DB
        .prepare('SELECT id, staff_name, branch_id FROM salon_staff WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
        .bind(businessId, branchId, staffId)
        .first<{ id: string; staff_name: string; branch_id: string }>();
      if (!staffRow) {
        throw new GuardError(404, 'STAFF_NOT_FOUND', 'Stylist/staff record not found for this business.');
      }

      let stationCode: string | null = null;
      const stationId = cleanText(body.station_id, 64);
      if (stationId) {
        const stRow = await env.DB
          .prepare('SELECT id, station_code, branch_id FROM salon_stations WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, stationId)
          .first<{ id: string; station_code: string; branch_id: string }>();
        if (!stRow) {
          throw new GuardError(404, 'STATION_NOT_FOUND', 'Chair/station not found.');
        }
        stationCode = stRow.station_code;
      }

      const statusRaw = (cleanText(body.status, 24) || 'AVAILABLE').toUpperCase() as SalonScheduleStatus;
      if (!VALID_SCHEDULE_STATUSES.has(statusRaw)) {
        throw new GuardError(400, 'INVALID_STATUS', 'Unsupported schedule status.');
      }

      const scheduleId = cleanText(body.id, 64) || nextId('ssch');
      await assertSalonResourceBranch(env.DB, 'salon_staff_schedules', businessId, scheduleId, branchId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      const nowIso = new Date().toISOString();
      const schedule: SalonStaffScheduleRecord = {
        id: scheduleId,
        business_id: businessId,
        branch_id: branchId,
        staff_id: staffRow.id,
        staff_name: staffRow.staff_name,
        station_id: stationId,
        station_code: stationCode,
        schedule_date: cleanIsoDate(body.schedule_date, todayIsoDate()),
        start_time: cleanText(body.start_time, 8) || '08:00',
        end_time: cleanText(body.end_time, 8) || '18:00',
        status: statusRaw,
        notes: cleanText(body.notes, 200),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, schedule };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO salon_staff_schedules (
              id, business_id, branch_id, staff_id, staff_name, station_id, station_code,
              schedule_date, start_time, end_time, status, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              station_id = excluded.station_id,
              station_code = excluded.station_code,
              schedule_date = excluded.schedule_date,
              start_time = excluded.start_time,
              end_time = excluded.end_time,
              status = excluded.status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            schedule.id,
            schedule.business_id,
            schedule.branch_id,
            schedule.staff_id,
            schedule.staff_name,
            schedule.station_id ?? null,
            schedule.station_code ?? null,
            schedule.schedule_date,
            schedule.start_time,
            schedule.end_time,
            schedule.status,
            schedule.notes ?? null,
            idempotencyKey,
            effectiveActorUid(ctx),
            schedule.created_at,
            schedule.updated_at
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_staff_schedules', schedule.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 8. Save effective-dated commission rule per staff & service
    router.post('/api/v2/salon/commission-rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveSalonWriteBranch(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);
      const ruleId = cleanText(body.id, 64) || nextId('scmr');
      const idempotencyKey = scopeSalonIdempotencyKey('commission-rules', branchId, requireIdempotencyKey(request, body));
      await assertSalonResourceBranch(env.DB, 'salon_commission_rules', businessId, ruleId, branchId);
      const staffId = cleanText(body.staff_id, 64);
      if (staffId && staffId !== '*') {
        const staff = await env.DB.prepare('SELECT id FROM salon_staff WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1').bind(businessId, branchId, staffId).first<{ id: string }>();
        if (!staff) throw new GuardError(404, 'STAFF_NOT_FOUND', 'Commission staff member not found in this branch.');
      }
      const serviceId = cleanText(body.service_id, 64);
      if (serviceId && serviceId !== '*') {
        const service = await env.DB.prepare('SELECT id FROM salon_services WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1').bind(businessId, branchId, serviceId).first<{ id: string }>();
        if (!service) throw new GuardError(404, 'SERVICE_NOT_FOUND', 'Commission service not found in this branch.');
      }

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const commType = (cleanText(body.commission_type, 24) || 'PERCENT_BPS').toUpperCase() as SalonCommissionType;
      if (!VALID_COMM_TYPES.has(commType)) {
        throw new GuardError(400, 'INVALID_COMMISSION_TYPE', 'commission_type must be PERCENT_BPS or FLAT_MINOR.');
      }
      const rateBps = Math.max(0, Math.min(10000, cleanInt(body.rate_bps, 0)));
      const flatMinor = Math.max(0, cleanInt(body.flat_minor, 0));
      const nowIso = new Date().toISOString();
      const verificationStatus: SalonVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

      const rule: SalonCommissionRuleRecord = {
        id: ruleId,
        business_id: businessId,
        branch_id: branchId,
        staff_id: cleanText(body.staff_id, 64) || '*',
        service_id: cleanText(body.service_id, 64) || '*',
        commission_type: commType,
        rate_bps: rateBps,
        flat_minor: flatMinor,
        effective_from: cleanIsoDate(body.effective_from, todayIsoDate()),
        effective_to: cleanText(body.effective_to, 16),
        verification_status: verificationStatus,
        active: body.active === false || body.active === 0 ? 0 : 1,
        notes: cleanText(body.notes, 200),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, commission_rule: rule };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO salon_commission_rules (
              id, business_id, branch_id, staff_id, service_id, commission_type, rate_bps, flat_minor,
              effective_from, effective_to, verification_status, active, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              staff_id = excluded.staff_id,
              service_id = excluded.service_id,
              commission_type = excluded.commission_type,
              rate_bps = excluded.rate_bps,
              flat_minor = excluded.flat_minor,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            rule.id,
            rule.business_id,
            rule.branch_id,
            rule.staff_id,
            rule.service_id,
            rule.commission_type,
            rule.rate_bps,
            rule.flat_minor,
            rule.effective_from,
            rule.effective_to ?? null,
            rule.verification_status,
            rule.active,
            rule.notes ?? null,
            idempotencyKey,
            effectiveActorUid(ctx),
            rule.created_at,
            rule.updated_at
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_commission_rules', rule.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 9. Create package or membership template
    router.post('/api/v2/salon/packages', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const packageId = cleanText(body.id, 64) || nextId('spkg');
      const idempotencyKey = scopeSalonIdempotencyKey('packages', branchId, requireIdempotencyKey(request, body));
      await assertSalonResourceBranch(env.DB, 'salon_packages', businessId, packageId, branchId);

      const name = cleanText(body.name, 120);
      if (!name) {
        throw new GuardError(400, 'INVALID_PACKAGE', 'Package name is required.');
      }
      const pkgType = (cleanText(body.package_type, 24) || 'SESSION_PACK').toUpperCase() as SalonPackageType;
      if (!VALID_PKG_TYPES.has(pkgType)) {
        throw new GuardError(400, 'INVALID_PACKAGE_TYPE', 'package_type must be SESSION_PACK or MEMBERSHIP.');
      }
      const priceMinor = Math.max(0, cleanInt(body.price_minor, 0));
      const creditValueMinor = Math.max(priceMinor, cleanInt(body.credit_value_minor, priceMinor));
      const nowIso = new Date().toISOString();

      let serviceName: string | null = cleanText(body.service_name, 120);
      const serviceId = cleanText(body.service_id, 64);
      if (serviceId && !serviceName) {
        const svc = await env.DB
          .prepare('SELECT name FROM salon_services WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, serviceId)
          .first<{ name: string }>();
        if (!svc) throw new GuardError(404, 'SERVICE_NOT_FOUND', 'Package service not found in this branch.');
        serviceName = svc.name;
      } else if (serviceId) {
        const svc = await env.DB.prepare('SELECT id FROM salon_services WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1').bind(businessId, branchId, serviceId).first<{ id: string }>();
        if (!svc) throw new GuardError(404, 'SERVICE_NOT_FOUND', 'Package service not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const pkg: SalonPackageRecord = {
        id: packageId,
        business_id: businessId,
        branch_id: branchId,
        package_code: cleanText(body.package_code, 32) || genSalonNo('PKG'),
        name,
        package_type: pkgType,
        service_id: serviceId,
        service_name: serviceName,
        total_sessions: Math.max(0, cleanInt(body.total_sessions, pkgType === 'SESSION_PACK' ? 5 : 0)),
        price_minor: priceMinor,
        credit_value_minor: creditValueMinor,
        validity_days: Math.max(1, cleanInt(body.validity_days, 90)),
        tax_code: cleanText(body.tax_code, 32) || 'SALON_STD',
        active: body.active === false || body.active === 0 ? 0 : 1,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, package: pkg };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO salon_packages (
              id, business_id, branch_id, package_code, name, package_type, service_id, service_name,
              total_sessions, price_minor, credit_value_minor, validity_days, tax_code, active,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              name = excluded.name,
              package_type = excluded.package_type,
              service_id = excluded.service_id,
              service_name = excluded.service_name,
              total_sessions = excluded.total_sessions,
              price_minor = excluded.price_minor,
              credit_value_minor = excluded.credit_value_minor,
              validity_days = excluded.validity_days,
              tax_code = excluded.tax_code,
              active = excluded.active,
              updated_at = excluded.updated_at`
          )
          .bind(
            pkg.id,
            pkg.business_id,
            pkg.branch_id,
            pkg.package_code,
            pkg.name,
            pkg.package_type,
            pkg.service_id ?? null,
            pkg.service_name ?? null,
            pkg.total_sessions,
            pkg.price_minor,
            pkg.credit_value_minor,
            pkg.validity_days,
            pkg.tax_code,
            pkg.active,
            idempotencyKey,
            effectiveActorUid(ctx),
            pkg.created_at,
            pkg.updated_at
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_packages', pkg.id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 10. Sell package / membership to customer (posts Deferred Revenue + VAT journal)
    router.post('/api/v2/salon/customer-packages', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = scopeSalonIdempotencyKey('customer-packages', branchId, requireIdempotencyKey(request, body));

      const packageId = cleanText(body.package_id, 64);
      const customerName = cleanText(body.customer_name, 100);
      const customerPhone = cleanText(body.customer_phone, 32);
      if (!packageId || !customerName || !customerPhone) {
        throw new GuardError(400, 'INVALID_PURCHASE', 'package_id, customer_name, and customer_phone are required.');
      }

      const payMethod = (cleanText(body.payment_method, 24) || 'mpesa').toLowerCase() as SalonPaymentMethod;
      if (!VALID_PAY_METHODS.has(payMethod)) {
        throw new GuardError(400, 'INVALID_PAYMENT_METHOD', 'Unsupported payment_method.');
      }

      const pkgRow = await env.DB
        .prepare('SELECT * FROM salon_packages WHERE business_id = ? AND branch_id = ? AND id = ? AND active = 1 LIMIT 1')
        .bind(businessId, branchId, packageId)
        .first<SalonPackageRecord>();
      if (!pkgRow) {
        throw new GuardError(404, 'PACKAGE_NOT_FOUND', 'Salon package/membership not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const saleDate = cleanIsoDate(body.purchase_date, todayIsoDate());
      const actor = effectiveActorUid(ctx);
      const activeAssignments = ctx.assignments.filter((assignment) => assignment.active);
      const hasBroadScope = activeAssignments.some((assignment) => assignment.scope_type !== 'branch');
      const isBranchRestricted = isBranchBoundRole(ctx.role) || (activeAssignments.length > 0 && !hasBroadScope);
      if (!isBranchRestricted) await ensureSalonDefaultsSeeded(env.DB, businessId, actor);
      const pricingCtx = await loadSalonPricingContext(env.DB, businessId, branchId, saleDate, pkgRow.tax_code);

      const taxSplit = computeTaxSplitMinor({
        amount_minor: pkgRow.price_minor,
        rate_bps: pricingCtx.taxRateBps,
        tax_inclusive: pricingCtx.taxInclusive,
      });

      const custPkgId = nextId('scpk');
      const nowIso = new Date().toISOString();
      const expiresAt = addDaysIsoDate(saleDate, pkgRow.validity_days).slice(0, 10);

      let journalId: string | null = null;
      const stmts: D1Statement[] = [];
      if (taxSplit.gross_minor > 0) {
        try {
          const plan = buildSalonPackagePurchaseJournalInput({
            businessId,
            legalEntityId,
            branchId,
            entryDate: saleDate,
            customerPackageId: custPkgId,
            packageName: pkgRow.name,
            paymentMethod: payMethod,
            priceMinor: taxSplit.gross_minor,
            taxMinor: taxSplit.tax_minor,
            deferredRevenueAccountCode: pricingCtx.deferredRevenueAccountCode,
            taxOutputAccountCode: pricingCtx.taxOutputAccountCode,
            createdBy: actor,
          });
          const jBuild = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            plan.journal_input,
            `${idempotencyKey}:pkg`
          );
          journalId = jBuild.journal_id;
          stmts.push(...jBuild.statements);
        } catch (err) {
          rethrowDomainError(err);
        }
      }

      const customerPackage: SalonCustomerPackageRecord = {
        id: custPkgId,
        business_id: businessId,
        branch_id: branchId,
        package_id: pkgRow.id,
        package_name: pkgRow.name,
        package_type: pkgRow.package_type,
        service_id: pkgRow.service_id ?? null,
        customer_id: cleanText(body.customer_id, 64),
        customer_name: customerName,
        customer_phone: customerPhone,
        total_sessions: pkgRow.total_sessions,
        remaining_sessions: pkgRow.total_sessions,
        purchase_price_minor: taxSplit.gross_minor,
        balance_minor: pkgRow.credit_value_minor > 0 ? pkgRow.credit_value_minor : taxSplit.gross_minor,
        tax_minor: taxSplit.tax_minor,
        expires_at: expiresAt,
        status: 'ACTIVE',
        purchase_journal_id: journalId,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, customer_package: customerPackage };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO salon_customer_packages (
              id, business_id, branch_id, package_id, package_name, package_type, service_id,
              customer_id, customer_name, customer_phone, total_sessions, remaining_sessions,
              purchase_price_minor, balance_minor, tax_minor, expires_at, status,
              purchase_journal_id, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            customerPackage.id,
            customerPackage.business_id,
            customerPackage.branch_id,
            customerPackage.package_id,
            customerPackage.package_name,
            customerPackage.package_type,
            customerPackage.service_id ?? null,
            customerPackage.customer_id ?? null,
            customerPackage.customer_name,
            customerPackage.customer_phone,
            customerPackage.total_sessions,
            customerPackage.remaining_sessions,
            customerPackage.purchase_price_minor,
            customerPackage.balance_minor,
            customerPackage.tax_minor,
            customerPackage.expires_at,
            customerPackage.status,
            customerPackage.purchase_journal_id ?? null,
            idempotencyKey,
            actor,
            customerPackage.created_at,
            customerPackage.updated_at
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'salon_customer_packages',
          customerPackage.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 11. Customer service & package history
    router.get('/api/v2/salon/customers/history', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const customerPhone = cleanText(url.searchParams.get('customer_phone'), 32);
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);
      if (!customerPhone && !customerId) {
        throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_phone or customer_id is required.');
      }

      const [apptsRes, pkgsRes] = await Promise.all([
        customerPhone
          ? env.DB
              .prepare(
                `SELECT * FROM salon_appointments
                 WHERE business_id = ? AND customer_phone = ? AND (? = '__consolidated__' OR branch_id = ?)
                 ORDER BY appointment_date DESC, start_time DESC LIMIT 80`
              )
              .bind(businessId, customerPhone, branchScope, branchScope)
              .all<SalonAppointmentRecord>()
          : env.DB
              .prepare(
                `SELECT * FROM salon_appointments
                 WHERE business_id = ? AND customer_id = ? AND (? = '__consolidated__' OR branch_id = ?)
                 ORDER BY appointment_date DESC, start_time DESC LIMIT 80`
              )
              .bind(businessId, customerId, branchScope, branchScope)
              .all<SalonAppointmentRecord>(),
        customerPhone
          ? env.DB
              .prepare(
                `SELECT * FROM salon_customer_packages
                 WHERE business_id = ? AND customer_phone = ? AND (? = '__consolidated__' OR branch_id = ?)
                 ORDER BY created_at DESC LIMIT 40`
              )
              .bind(businessId, customerPhone, branchScope, branchScope)
              .all<SalonCustomerPackageRecord>()
          : env.DB
              .prepare(
                `SELECT * FROM salon_customer_packages
                 WHERE business_id = ? AND customer_id = ? AND (? = '__consolidated__' OR branch_id = ?)
                 ORDER BY created_at DESC LIMIT 40`
              )
              .bind(businessId, customerId, branchScope, branchScope)
              .all<SalonCustomerPackageRecord>(),
      ]);

      const appointments = apptsRes.results || [];
      let lifetimeSpendMinor = 0;
      let visitCount = 0;
      let noShowCount = 0;
      for (const a of appointments) {
        if (a.status === 'COMPLETED') {
          visitCount += 1;
          lifetimeSpendMinor += Math.max(0, Math.round(Number(a.total_minor || 0)));
        } else if (a.status === 'NO_SHOW') {
          noShowCount += 1;
        }
      }

      return jsonResponse({
        ok: true,
        customer_phone: customerPhone,
        customer_id: customerId,
        visit_count: visitCount,
        no_show_count: noShowCount,
        lifetime_spend_minor: lifetimeSpendMinor,
        appointments,
        packages: pkgsRes.results || [],
      });
    });

    // 12. Book appointment (with optional booking deposit)
    router.post('/api/v2/salon/appointments', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
      const idempotencyKey = scopeSalonIdempotencyKey('appointments-create', branchId, requireIdempotencyKey(request, body));

      const customerName = cleanText(body.customer_name, 100);
      const staffId = cleanText(body.staff_id, 64);
      const serviceIds = Array.isArray(body.service_ids)
        ? body.service_ids.map((s) => cleanText(s, 64)).filter((s): s is string => Boolean(s))
        : [];
      if (!customerName || !staffId || serviceIds.length === 0) {
        throw new GuardError(400, 'INVALID_APPOINTMENT', 'customer_name, staff_id, and service_ids are required.');
      }

      const appointmentDate = cleanIsoDate(body.appointment_date, todayIsoDate());
      const startTime = cleanText(body.start_time, 8) || '09:00';
      const actor = effectiveActorUid(ctx);
      await ensureSalonCoaAccounts(env.DB, businessId);
      const activeAssignments = ctx.assignments.filter((assignment) => assignment.active);
      const hasBroadScope = activeAssignments.some((assignment) => assignment.scope_type !== 'branch');
      const isBranchRestricted = isBranchBoundRole(ctx.role) || (activeAssignments.length > 0 && !hasBroadScope);
      if (!isBranchRestricted) await ensureSalonDefaultsSeeded(env.DB, businessId, actor);

      const [staffRow, stationRow, servicesRes, consumablesRes, pricingCtx] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM salon_staff WHERE business_id = ? AND branch_id = ? AND id = ? AND active = 1 LIMIT 1')
          .bind(businessId, branchId, staffId)
          .first<SalonStaffRecord>(),
        body.station_id
          ? env.DB
              .prepare('SELECT * FROM salon_stations WHERE business_id = ? AND branch_id = ? AND id = ? AND active = 1 LIMIT 1')
              .bind(businessId, branchId, cleanText(body.station_id, 64))
              .first<SalonStationRecord>()
          : Promise.resolve(null),
        env.DB
          .prepare('SELECT * FROM salon_services WHERE business_id = ? AND branch_id = ? AND active = 1 LIMIT 120')
          .bind(businessId, branchId)
          .all<SalonServiceRecord>(),
        env.DB
          .prepare('SELECT c.* FROM salon_service_consumables c INNER JOIN salon_services s ON s.business_id = c.business_id AND s.id = c.service_id WHERE c.business_id = ? AND s.branch_id = ? LIMIT 300')
          .bind(businessId, branchId)
          .all<SalonServiceConsumableRecord>(),
        loadSalonPricingContext(env.DB, businessId, branchId, appointmentDate),
      ]);

      if (!staffRow) {
        throw new GuardError(404, 'STAFF_NOT_FOUND', 'Stylist not found or inactive.');
      }
      if (body.station_id && !stationRow) {
        throw new GuardError(404, 'STATION_NOT_FOUND', 'Chair/station not found or inactive.');
      }

      const svcMap = new Map<string, SalonServiceRecord>();
      for (const s of servicesRes.results || []) svcMap.set(s.id, s);

      const consMap = new Map<string, SalonServiceConsumableRecord[]>();
      for (const c of consumablesRes.results || []) {
        const list = consMap.get(c.service_id) || [];
        list.push(c);
        consMap.set(c.service_id, list);
      }

      const selectedServices: SalonServiceRecord[] = [];
      for (const sid of serviceIds.slice(0, 20)) {
        const s = svcMap.get(sid);
        if (!s) {
          throw new GuardError(404, 'SERVICE_NOT_FOUND', `Service ${sid} not found.`);
        }
        selectedServices.push(s);
      }

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      await ensureSalonCoaAccounts(env.DB, businessId);
      const durationMins = selectedServices.reduce((sum, s) => sum + Math.max(5, s.duration_mins), 0);
      const endTime = computeEndTimeFromStartAndDuration(startTime, durationMins);

      await assertNoAppointmentConflict(env.DB, {
        businessId,
        branchId,
        appointmentDate,
        startTime,
        endTime,
        staffId: staffRow.id,
        stationId: stationRow?.id || null,
      });

      const discountMinor = Math.max(0, cleanInt(body.discount_minor, 0));
      const pricing = computeAppointmentPricingTotals({
        service_prices_minor: selectedServices.map((s) => s.price_minor),
        discount_minor: discountMinor,
        package_redeemed_minor: 0,
        deposit_paid_minor: 0,
        tax_rate_bps: pricingCtx.taxRateBps,
        tax_inclusive: pricingCtx.taxInclusive,
      });

      const depositReqMinor =
        body.deposit_required_minor !== undefined
          ? Math.max(0, cleanInt(body.deposit_required_minor, 0))
          : Math.round((pricing.total_minor * pricingCtx.defaultDepositBps) / 10_000);

      const depositPaidMinor = Math.max(0, Math.min(pricing.total_minor, cleanInt(body.deposit_paid_minor, 0)));
      const depositMethod = (cleanText(body.deposit_payment_method, 24) || 'mpesa').toLowerCase() as SalonDepositMethod;
      if (depositPaidMinor > 0 && !VALID_DEPOSIT_METHODS.has(depositMethod)) {
        throw new GuardError(400, 'INVALID_PAYMENT_METHOD', 'deposit_payment_method must be cash, mpesa, or bank.');
      }

      const nowIso = new Date().toISOString();
      const apptId = nextId('sapt');
      const apptNo = genSalonNo('SAL');
      const stmts: D1Statement[] = [];
      let depositJournalId: string | null = null;
      const deposits: SalonAppointmentDepositRecord[] = [];

      if (depositPaidMinor > 0) {
        const depId = nextId('sdep');
        try {
          const depPlan = buildSalonDepositJournalInput({
            businessId,
            legalEntityId,
            branchId,
            entryDate: todayIsoDate(),
            appointmentId: apptId,
            appointmentNo: apptNo,
            depositId: depId,
            paymentMethod: depositMethod,
            amountMinor: depositPaidMinor,
            deferredRevenueAccountCode: pricingCtx.deferredRevenueAccountCode,
            createdBy: actor,
          });
          const jBuild = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            depPlan.journal_input,
            `${idempotencyKey}:dep`
          );
          depositJournalId = jBuild.journal_id;
          stmts.push(...jBuild.statements);
        } catch (err) {
          rethrowDomainError(err);
        }
        const depRec: SalonAppointmentDepositRecord = {
          id: depId,
          business_id: businessId,
          branch_id: branchId,
          appointment_id: apptId,
          payment_method: depositMethod,
          amount_minor: depositPaidMinor,
          payment_ref: cleanText(body.deposit_payment_ref, 64),
          status: 'HELD',
          journal_id: depositJournalId,
          created_at: nowIso,
        };
        deposits.push(depRec);
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO salon_appointment_deposits (
                id, business_id, branch_id, appointment_id, payment_method, amount_minor,
                payment_ref, status, journal_id, idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              depRec.id,
              depRec.business_id,
              depRec.branch_id,
              depRec.appointment_id,
              depRec.payment_method,
              depRec.amount_minor,
              depRec.payment_ref ?? null,
              depRec.status,
              depRec.journal_id ?? null,
              `${idempotencyKey}:dep`,
              actor,
              depRec.created_at
            )
        );
      }

      const apptLines: SalonAppointmentServiceRecord[] = [];
      let totalCommMinor = 0;
      let totalEstConsumableMinor = 0;

      for (const s of selectedServices) {
        const lineSplit = computeTaxSplitMinor({
          amount_minor: s.price_minor,
          rate_bps: pricingCtx.taxRateBps,
          tax_inclusive: pricingCtx.taxInclusive,
        });
        const commRule = resolveEffectiveCommissionRule(pricingCtx.commissionRules, {
          business_id: businessId,
          branch_id: branchId,
          staff_id: staffRow.id,
          service_id: s.id,
          as_of_date: appointmentDate,
        });
        const comm = computeCommissionMinor({
          net_service_minor: lineSplit.net_minor,
          rule: commRule,
          service_default_bps: s.default_commission_bps,
          staff_base_bps: staffRow.base_commission_bps,
          policy_default_bps: pricingCtx.defaultCommissionBps,
        });
        const consCost = computeServiceConsumableCostMinor(consMap.get(s.id) || []);
        totalCommMinor += comm.commission_minor;
        totalEstConsumableMinor += consCost;

        const lineRec: SalonAppointmentServiceRecord = {
          id: nextId('sasv'),
          business_id: businessId,
          branch_id: branchId,
          appointment_id: apptId,
          service_id: s.id,
          service_name: s.name,
          duration_mins: s.duration_mins,
          unit_price_minor: s.price_minor,
          tax_minor: lineSplit.tax_minor,
          line_total_minor: lineSplit.gross_minor,
          commission_bps: comm.commission_bps,
          commission_minor: comm.commission_minor,
          consumable_cost_minor: consCost,
          created_at: nowIso,
        };
        apptLines.push(lineRec);
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO salon_appointment_services (
                id, business_id, branch_id, appointment_id, service_id, service_name,
                duration_mins, unit_price_minor, tax_minor, line_total_minor,
                commission_bps, commission_minor, consumable_cost_minor, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              lineRec.id,
              lineRec.business_id,
              lineRec.branch_id,
              lineRec.appointment_id,
              lineRec.service_id,
              lineRec.service_name,
              lineRec.duration_mins,
              lineRec.unit_price_minor,
              lineRec.tax_minor,
              lineRec.line_total_minor,
              lineRec.commission_bps,
              lineRec.commission_minor,
              lineRec.consumable_cost_minor,
              lineRec.created_at
            )
        );
      }

      const staffLabourCostMinor = Math.round((staffRow.hourly_cost_minor * durationMins) / 60);
      const stationOverheadMinor = stationRow
        ? Math.round((stationRow.hourly_overhead_minor * durationMins) / 60)
        : 0;

      const appointment: SalonAppointmentRecord = {
        id: apptId,
        business_id: businessId,
        branch_id: branchId,
        warehouse_id: warehouseId,
        appointment_no: apptNo,
        customer_id: cleanText(body.customer_id, 64),
        customer_name: customerName,
        customer_phone: cleanText(body.customer_phone, 32),
        customer_email: cleanText(body.customer_email, 140),
        staff_id: staffRow.id,
        staff_name: staffRow.staff_name,
        station_id: stationRow?.id ?? null,
        station_code: stationRow?.station_code ?? null,
        appointment_date: appointmentDate,
        start_time: startTime,
        end_time: endTime,
        duration_mins: durationMins,
        status: depositPaidMinor > 0 ? 'CONFIRMED' : 'BOOKED',
        subtotal_minor: pricing.subtotal_minor,
        discount_minor: pricing.discount_minor,
        package_redeemed_minor: 0,
        tax_minor: pricing.tax_minor,
        total_minor: pricing.total_minor,
        deposit_required_minor: depositReqMinor,
        deposit_paid_minor: depositPaidMinor,
        balance_due_minor: Math.max(0, pricing.total_minor - depositPaidMinor),
        paid_minor: depositPaidMinor,
        product_cogs_minor: totalEstConsumableMinor,
        commission_minor: totalCommMinor,
        staff_labour_cost_minor: staffLabourCostMinor,
        station_overhead_minor: stationOverheadMinor,
        net_profit_minor:
          pricing.net_revenue_minor -
          totalEstConsumableMinor -
          totalCommMinor -
          staffLabourCostMinor -
          stationOverheadMinor,
        deposit_journal_id: depositJournalId,
        tax_code: pricingCtx.taxCode,
        tax_rate_bps: pricingCtx.taxRateBps,
        reschedule_count: 0,
        notes: cleanText(body.notes, 240),
        created_at: nowIso,
        updated_at: nowIso,
        services: apptLines,
        deposits,
      };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO salon_appointments (
              id, business_id, branch_id, warehouse_id, appointment_no, customer_id,
              customer_name, customer_phone, customer_email, staff_id, staff_name,
              station_id, station_code, appointment_date, start_time, end_time, duration_mins,
              status, subtotal_minor, discount_minor, package_redeemed_minor, tax_minor, total_minor,
              deposit_required_minor, deposit_paid_minor, balance_due_minor, paid_minor,
              product_cogs_minor, commission_minor, staff_labour_cost_minor, station_overhead_minor,
              net_profit_minor, deposit_journal_id, tax_code, tax_rate_bps, reschedule_count,
              notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            appointment.id,
            appointment.business_id,
            appointment.branch_id,
            appointment.warehouse_id,
            appointment.appointment_no,
            appointment.customer_id ?? null,
            appointment.customer_name,
            appointment.customer_phone ?? null,
            appointment.customer_email ?? null,
            appointment.staff_id,
            appointment.staff_name,
            appointment.station_id ?? null,
            appointment.station_code ?? null,
            appointment.appointment_date,
            appointment.start_time,
            appointment.end_time,
            appointment.duration_mins,
            appointment.status,
            appointment.subtotal_minor,
            appointment.discount_minor,
            appointment.package_redeemed_minor,
            appointment.tax_minor,
            appointment.total_minor,
            appointment.deposit_required_minor,
            appointment.deposit_paid_minor,
            appointment.balance_due_minor,
            appointment.paid_minor,
            appointment.product_cogs_minor,
            appointment.commission_minor,
            appointment.staff_labour_cost_minor,
            appointment.station_overhead_minor,
            appointment.net_profit_minor,
            appointment.deposit_journal_id ?? null,
            appointment.tax_code,
            appointment.tax_rate_bps,
            appointment.reschedule_count,
            appointment.notes ?? null,
            idempotencyKey,
            actor,
            appointment.created_at,
            appointment.updated_at
          )
      );

      const result = { ok: true, appointment };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_appointments', appointment.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 13. Reschedule appointment
    router.post('/api/v2/salon/appointments/reschedule', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const appointmentId = cleanText(body.appointment_id, 64);
      if (!appointmentId) {
        throw new GuardError(400, 'INVALID_APPOINTMENT', 'appointment_id is required.');
      }
      const appt = await env.DB
        .prepare('SELECT * FROM salon_appointments WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, appointmentId)
        .first<SalonAppointmentRecord>();
      if (!appt) {
        throw new GuardError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found.');
      }
      const branchId = resolveBranchId(ctx, appt.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeSalonIdempotencyKey('appointments-reschedule', branchId, rawIdempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (appt.status === 'COMPLETED' || appt.status === 'CANCELLED' || appt.status === 'NO_SHOW') {
        throw new GuardError(409, 'INVALID_STATE', `Cannot reschedule a ${appt.status} appointment.`);
      }

      const newDate = cleanIsoDate(body.appointment_date, appt.appointment_date);
      const newStart = cleanText(body.start_time, 8) || appt.start_time;
      const newEnd = computeEndTimeFromStartAndDuration(newStart, appt.duration_mins);

      let staffId = appt.staff_id;
      let staffName = appt.staff_name;
      if (body.staff_id && cleanText(body.staff_id, 64) !== appt.staff_id) {
        const staffRow = await env.DB
          .prepare('SELECT id, staff_name FROM salon_staff WHERE business_id = ? AND branch_id = ? AND id = ? AND active = 1 LIMIT 1')
          .bind(businessId, branchId, cleanText(body.staff_id, 64))
          .first<{ id: string; staff_name: string }>();
        if (!staffRow) throw new GuardError(404, 'STAFF_NOT_FOUND', 'Stylist not found.');
        staffId = staffRow.id;
        staffName = staffRow.staff_name;
      }

      let stationId = appt.station_id ?? null;
      let stationCode = appt.station_code ?? null;
      if (body.station_id !== undefined) {
        if (!body.station_id) {
          stationId = null;
          stationCode = null;
        } else {
          const stRow = await env.DB
            .prepare('SELECT id, station_code FROM salon_stations WHERE business_id = ? AND branch_id = ? AND id = ? AND active = 1 LIMIT 1')
            .bind(businessId, branchId, cleanText(body.station_id, 64))
            .first<{ id: string; station_code: string }>();
          if (!stRow) throw new GuardError(404, 'STATION_NOT_FOUND', 'Station not found.');
          stationId = stRow.id;
          stationCode = stRow.station_code;
        }
      }

      await assertNoAppointmentConflict(env.DB, {
        businessId,
        branchId: appt.branch_id,
        appointmentDate: newDate,
        startTime: newStart,
        endTime: newEnd,
        staffId,
        stationId,
        excludeAppointmentId: appt.id,
      });

      const nowIso = new Date().toISOString();
      const result = {
        ok: true,
        appointment_id: appt.id,
        appointment_date: newDate,
        start_time: newStart,
        end_time: newEnd,
        staff_id: staffId,
        staff_name: staffName,
        station_id: stationId,
        station_code: stationCode,
        reschedule_count: (appt.reschedule_count || 0) + 1,
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `UPDATE salon_appointments
             SET appointment_date = ?, start_time = ?, end_time = ?,
                 staff_id = ?, staff_name = ?, station_id = ?, station_code = ?,
                 rescheduled_from_date = ?, rescheduled_from_time = ?,
                 reschedule_count = reschedule_count + 1, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            newDate,
            newStart,
            newEnd,
            staffId,
            staffName,
            stationId,
            stationCode,
            appt.appointment_date,
            appt.start_time,
            nowIso,
            businessId,
            appt.id,
            branchId
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_appointments', appt.id, result, nowIso),
      ]);

      return jsonResponse(result);
    });

    // 14. Collect deposit on an existing appointment (Dr Cash/M-Pesa/Bank / Cr 2300)
    router.post('/api/v2/salon/appointments/deposit', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const appointmentId = cleanText(body.appointment_id, 64);
      const amountMinor = cleanInt(body.amount_minor, 0);
      const payMethod = (cleanText(body.payment_method, 24) || 'mpesa').toLowerCase() as SalonDepositMethod;
      if (!appointmentId || amountMinor <= 0 || !VALID_DEPOSIT_METHODS.has(payMethod)) {
        throw new GuardError(400, 'INVALID_DEPOSIT', 'appointment_id, positive amount_minor, and payment_method (cash/mpesa/bank) are required.');
      }

      const appt = await env.DB
        .prepare('SELECT * FROM salon_appointments WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, appointmentId)
        .first<SalonAppointmentRecord>();
      if (!appt) {
        throw new GuardError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found.');
      }
      const branchId = resolveBranchId(ctx, appt.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeSalonIdempotencyKey('appointments-deposit', branchId, rawIdempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (appt.status === 'COMPLETED' || appt.status === 'CANCELLED' || appt.status === 'NO_SHOW') {
        throw new GuardError(409, 'INVALID_STATE', `Cannot collect deposit on ${appt.status} appointment.`);
      }

      const actor = effectiveActorUid(ctx);
      await ensureSalonCoaAccounts(env.DB, businessId);
      const pricingCtx = await loadSalonPricingContext(env.DB, businessId, appt.branch_id, todayIsoDate());
      const legalEntityId = resolveLegalEntityId(ctx, appt.branch_id);
      const depId = nextId('sdep');
      const nowIso = new Date().toISOString();

      let journalId: string | null = null;
      const stmts: D1Statement[] = [];
      try {
        const depPlan = buildSalonDepositJournalInput({
          businessId,
          legalEntityId,
          branchId: appt.branch_id,
          entryDate: todayIsoDate(),
          appointmentId: appt.id,
          appointmentNo: appt.appointment_no,
          depositId: depId,
          paymentMethod: payMethod,
          amountMinor,
          deferredRevenueAccountCode: pricingCtx.deferredRevenueAccountCode,
          createdBy: actor,
        });
        const jBuild = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          depPlan.journal_input,
          `${idempotencyKey}:dep`
        );
        journalId = jBuild.journal_id;
        stmts.push(...jBuild.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      const newDepositPaid = Math.max(0, Number(appt.deposit_paid_minor || 0)) + amountMinor;
      const newBalanceDue = Math.max(0, appt.total_minor - appt.package_redeemed_minor - newDepositPaid);

      const deposit: SalonAppointmentDepositRecord = {
        id: depId,
        business_id: businessId,
        branch_id: appt.branch_id,
        appointment_id: appt.id,
        payment_method: payMethod,
        amount_minor: amountMinor,
        payment_ref: cleanText(body.payment_ref, 64),
        status: 'HELD',
        journal_id: journalId,
        created_at: nowIso,
      };
      const result = {
        ok: true,
        deposit,
        deposit_paid_minor: newDepositPaid,
        balance_due_minor: newBalanceDue,
      };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO salon_appointment_deposits (
              id, business_id, branch_id, appointment_id, payment_method, amount_minor,
              payment_ref, status, journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            deposit.id,
            deposit.business_id,
            deposit.branch_id,
            deposit.appointment_id,
            deposit.payment_method,
            deposit.amount_minor,
            deposit.payment_ref ?? null,
            deposit.status,
            deposit.journal_id ?? null,
            idempotencyKey,
            actor,
            deposit.created_at
          ),
        env.DB
          .prepare(
            `UPDATE salon_appointments
             SET deposit_paid_minor = ?, balance_due_minor = ?, paid_minor = ?,
                 status = CASE WHEN status = 'BOOKED' THEN 'CONFIRMED' ELSE status END,
                 deposit_journal_id = COALESCE(deposit_journal_id, ?),
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(newDepositPaid, newBalanceDue, newDepositPaid, journalId, nowIso, businessId, appt.id, branchId),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_appointment_deposits', deposit.id, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 15. Update appointment status (CONFIRMED, IN_PROGRESS, CANCELLED, NO_SHOW)
    router.post('/api/v2/salon/appointments/status', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const appointmentId = cleanText(body.appointment_id, 64);
      const nextStatus = (cleanText(body.status, 24) || '').toUpperCase() as SalonAppointmentStatus;
      if (!appointmentId || !VALID_APPT_STATUSES.has(nextStatus) || nextStatus === 'COMPLETED') {
        throw new GuardError(
          400,
          'INVALID_STATUS',
          'Use /appointments/complete to complete, or pass BOOKED/CONFIRMED/IN_PROGRESS/CANCELLED/NO_SHOW.'
        );
      }

      const appt = await env.DB
        .prepare('SELECT * FROM salon_appointments WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, appointmentId)
        .first<SalonAppointmentRecord>();
      if (!appt) {
        throw new GuardError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found.');
      }
      const branchId = resolveBranchId(ctx, appt.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeSalonIdempotencyKey('appointments-status', branchId, rawIdempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (appt.status === 'COMPLETED') {
        throw new GuardError(409, 'ALREADY_COMPLETED', 'Completed appointments cannot change status.');
      }

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let noShowJournalId: string | null = null;
      let forfeitedMinor = 0;

      if (nextStatus === 'NO_SHOW' && appt.deposit_paid_minor > 0) {
        await ensureSalonCoaAccounts(env.DB, businessId);
        const pricingCtx = await loadSalonPricingContext(env.DB, businessId, appt.branch_id, appt.appointment_date, appt.tax_code);
        const forfeitFlag =
          body.forfeit_deposit !== undefined
            ? Boolean(body.forfeit_deposit)
            : pricingCtx.noShowForfeitDeposit;

        if (forfeitFlag) {
          const heldRes = await env.DB
            .prepare(
              `SELECT COALESCE(SUM(amount_minor), 0) AS held_sum
               FROM salon_appointment_deposits
               WHERE business_id = ? AND branch_id = ? AND appointment_id = ? AND status = 'HELD'`
            )
            .bind(businessId, branchId, appt.id)
            .first<{ held_sum: number }>();
          forfeitedMinor = Math.max(0, Number(heldRes?.held_sum || 0));

          if (forfeitedMinor > 0) {
            try {
              const nsPlan = buildSalonNoShowForfeitureJournalInput({
                businessId,
                legalEntityId: resolveLegalEntityId(ctx, appt.branch_id),
                branchId: appt.branch_id,
                entryDate: todayIsoDate(),
                appointmentId: appt.id,
                appointmentNo: appt.appointment_no,
                forfeitedMinor,
                taxRateBps: pricingCtx.taxRateBps,
                taxInclusive: true,
                deferredRevenueAccountCode: pricingCtx.deferredRevenueAccountCode,
                serviceRevenueAccountCode: pricingCtx.serviceRevenueAccountCode,
                taxOutputAccountCode: pricingCtx.taxOutputAccountCode,
                createdBy: actor,
              });
              const jBuild = await buildJournalStatementsForBusiness(
                env.DB,
                businessId,
                nsPlan.journal_input,
                `${idempotencyKey}:noshow`
              );
              noShowJournalId = jBuild.journal_id;
              stmts.push(...jBuild.statements);
            } catch (err) {
              rethrowDomainError(err);
            }

            stmts.push(
              env.DB
                .prepare(
                  `UPDATE salon_appointment_deposits
                   SET status = 'FORFEITED'
                   WHERE business_id = ? AND branch_id = ? AND appointment_id = ? AND status = 'HELD'`
                )
                .bind(businessId, branchId, appt.id)
            );
          }
        }
      }

      stmts.push(
        env.DB
          .prepare(
            `UPDATE salon_appointments
             SET status = ?,
                 no_show_at = CASE WHEN ? = 'NO_SHOW' THEN ? ELSE no_show_at END,
                 no_show_journal_id = COALESCE(?, no_show_journal_id),
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(nextStatus, nextStatus, nowIso, noShowJournalId, nowIso, businessId, appt.id, branchId)
      );

      const result = {
        ok: true,
        appointment_id: appt.id,
        status: nextStatus,
        forfeited_deposit_minor: forfeitedMinor,
        no_show_journal_id: noShowJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_appointments', appt.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 16. Complete appointment -> converts to POS sale, deducts consumables, redeems package/deposit,
    //     posts balanced revenue/VAT/COGS/commission journals, and queues rebooking reminder job.
    router.post('/api/v2/salon/appointments/complete', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const appointmentId = cleanText(body.appointment_id, 64);
      if (!appointmentId) {
        throw new GuardError(400, 'INVALID_APPOINTMENT', 'appointment_id is required.');
      }

      const appt = await env.DB
        .prepare('SELECT * FROM salon_appointments WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, appointmentId)
        .first<SalonAppointmentRecord>();
      if (!appt) {
        throw new GuardError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found.');
      }
      const branchId = resolveBranchId(ctx, appt.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeSalonIdempotencyKey('appointments-complete', branchId, rawIdempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (appt.status === 'COMPLETED') {
        throw new GuardError(409, 'ALREADY_COMPLETED', 'Appointment is already completed.');
      }
      if (appt.status === 'CANCELLED' || appt.status === 'NO_SHOW') {
        throw new GuardError(409, 'INVALID_STATE', `Cannot complete a ${appt.status} appointment.`);
      }

      const payMethod = (cleanText(body.payment_method, 24) || 'mpesa').toLowerCase() as SalonPaymentMethod;
      if (!VALID_PAY_METHODS.has(payMethod)) {
        throw new GuardError(400, 'INVALID_PAYMENT_METHOD', 'Unsupported payment_method.');
      }

      const actor = effectiveActorUid(ctx);
      const completionDate = cleanIsoDate(body.completion_date, todayIsoDate());
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, appt.branch_id);

      await ensureSalonCoaAccounts(env.DB, businessId);
      const [linesRes, heldDepRes, pricingCtx] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM salon_appointment_services WHERE business_id = ? AND branch_id = ? AND appointment_id = ? LIMIT 30')
          .bind(businessId, branchId, appt.id)
          .all<SalonAppointmentServiceRecord>(),
        env.DB
          .prepare(
            `SELECT COALESCE(SUM(amount_minor), 0) AS held_sum
             FROM salon_appointment_deposits
             WHERE business_id = ? AND branch_id = ? AND appointment_id = ? AND status = 'HELD'`
          )
          .bind(businessId, branchId, appt.id)
          .first<{ held_sum: number }>(),
        loadSalonPricingContext(env.DB, businessId, appt.branch_id, completionDate, appt.tax_code),
      ]);

      const apptLines = linesRes.results || [];
      if (apptLines.length === 0) {
        throw new GuardError(400, 'NO_SERVICES', 'Appointment has no services attached.');
      }

      const discountMinor =
        body.discount_minor !== undefined
          ? Math.max(0, cleanInt(body.discount_minor, 0))
          : appt.discount_minor;
      const heldDepositMinor = Math.max(0, Number(heldDepRes?.held_sum || 0));

      const stmts: D1Statement[] = [];
      let packageRedeemedMinor = 0;
      const customerPackageId = cleanText(body.customer_package_id, 64);

      if (customerPackageId) {
        const custPkg = await env.DB
          .prepare('SELECT * FROM salon_customer_packages WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, customerPackageId)
          .first<SalonCustomerPackageRecord>();
        if (!custPkg) {
          throw new GuardError(404, 'CUSTOMER_PACKAGE_NOT_FOUND', 'Customer package/membership not found.');
        }
        if (custPkg.status !== 'ACTIVE') {
          throw new GuardError(409, 'PACKAGE_INACTIVE', `Customer package is ${custPkg.status}.`);
        }

        const preTotals = computeAppointmentPricingTotals({
          service_prices_minor: apptLines.map((l) => l.unit_price_minor),
          discount_minor: discountMinor,
          package_redeemed_minor: 0,
          deposit_paid_minor: 0,
          tax_rate_bps: pricingCtx.taxRateBps,
          tax_inclusive: pricingCtx.taxInclusive,
        });

        const sessionsToUse = Math.max(
          0,
          cleanInt(body.sessions_used, custPkg.package_type === 'SESSION_PACK' ? 1 : 0)
        );
        if (custPkg.package_type === 'SESSION_PACK' && custPkg.remaining_sessions < Math.max(1, sessionsToUse)) {
          throw new GuardError(409, 'INSUFFICIENT_PACKAGE_SESSIONS', 'Customer package has insufficient remaining sessions.');
        }

        const requestedRedeemMinor =
          body.package_redeem_minor !== undefined
            ? Math.max(0, cleanInt(body.package_redeem_minor, 0))
            : custPkg.package_type === 'SESSION_PACK' && custPkg.remaining_sessions > 0
              ? Math.min(
                  custPkg.balance_minor,
                  Math.round(custPkg.balance_minor / Math.max(1, custPkg.remaining_sessions)) *
                    Math.max(1, sessionsToUse)
                )
              : custPkg.balance_minor;

        packageRedeemedMinor = Math.min(preTotals.total_minor, custPkg.balance_minor, requestedRedeemMinor);
        const newRemainingSessions = Math.max(0, custPkg.remaining_sessions - sessionsToUse);
        const newBalanceMinor = Math.max(0, custPkg.balance_minor - packageRedeemedMinor);
        const newPkgStatus =
          (custPkg.package_type === 'SESSION_PACK' && newRemainingSessions <= 0) || newBalanceMinor <= 0
            ? 'EXHAUSTED'
            : 'ACTIVE';

        stmts.push(
          env.DB
            .prepare(
              `UPDATE salon_customer_packages
               SET remaining_sessions = ?, balance_minor = ?, status = ?, updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(newRemainingSessions, newBalanceMinor, newPkgStatus, nowIso, businessId, custPkg.id, branchId),
          env.DB
            .prepare(
              `INSERT INTO salon_package_redemptions (
                id, business_id, branch_id, customer_package_id, appointment_id,
                sessions_used, redeemed_minor, idempotency_key, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('spred'),
              businessId,
              appt.branch_id,
              custPkg.id,
              appt.id,
              sessionsToUse,
              packageRedeemedMinor,
              `${idempotencyKey}:pkgred`,
              nowIso
            )
        );
      }

      const totals = computeAppointmentPricingTotals({
        service_prices_minor: apptLines.map((l) => l.unit_price_minor),
        discount_minor: discountMinor,
        package_redeemed_minor: packageRedeemedMinor,
        deposit_paid_minor: heldDepositMinor,
        tax_rate_bps: pricingCtx.taxRateBps,
        tax_inclusive: pricingCtx.taxInclusive,
      });

      // Deduct backbar consumables for all services + any extra consumables
      const serviceIds = apptLines.map((l) => l.service_id);
      const consumablesRes = await env.DB
        .prepare('SELECT c.* FROM salon_service_consumables c INNER JOIN salon_services s ON s.business_id = c.business_id AND s.id = c.service_id WHERE c.business_id = ? AND s.branch_id = ? LIMIT 300')
        .bind(businessId, branchId)
        .all<SalonServiceConsumableRecord>();
      const consumablesByService = new Map<string, SalonServiceConsumableRecord[]>();
      for (const c of consumablesRes.results || []) {
        if (!serviceIds.includes(c.service_id)) continue;
        const list = consumablesByService.get(c.service_id) || [];
        list.push(c);
        consumablesByService.set(c.service_id, list);
      }

      const consumptionPlans = apptLines.flatMap((line) =>
        (consumablesByService.get(line.service_id) || []).map((item) => ({
          line,
          item,
          theoQty: item.qty_per_service_milli / 1000,
        }))
      );
      const issuePlanEntries = consumptionPlans
        .map((plan, planIndex) => ({ ...plan, planIndex }))
        .filter((plan) => plan.theoQty > 0);
      const issueBatch = await issueSkuStockForOperationsBatch(env.DB, {
        businessId,
        branchId: appt.branch_id,
        warehouseId: appt.warehouse_id,
        issueDate: completionDate,
        actorUid: actor,
        nowIso,
        issues: issuePlanEntries.map(({ item, theoQty }) => ({
          skuId: item.material_sku_id,
          qty: theoQty,
          issueId: `${appt.id}_${item.id}`,
          allowPartial: true,
        })),
      });
      stmts.push(...issueBatch.persist_statements);
      const issueResultByPlanIndex = new Map(
        issuePlanEntries.map((entry, index) => [entry.planIndex, issueBatch.results[index]])
      );

      let totalActualCogsMinor = 0;
      for (let planIndex = 0; planIndex < consumptionPlans.length; planIndex += 1) {
        const { line, item, theoQty } = consumptionPlans[planIndex];
        let actualQtyMilli = 0;
        let actualUnitCostMinor = item.std_unit_cost_minor;
        let actualTotalMinor = 0;
        const issueResult = issueResultByPlanIndex.get(planIndex);
        if (issueResult?.error) throw issueResult.error;

        if (issueResult && issueResult.qty_issued > 0.0001) {
          actualQtyMilli = Math.round(issueResult.qty_issued * 1000);
          actualUnitCostMinor = issueResult.unit_cost_minor || item.std_unit_cost_minor;
          actualTotalMinor = issueResult.total_cost_minor || 0;
        } else if (theoQty > 0 && item.std_unit_cost_minor > 0) {
          // Preserve the existing standard-cost fallback when no stock is available.
          actualQtyMilli = item.qty_per_service_milli;
          actualTotalMinor = Math.round((item.qty_per_service_milli * item.std_unit_cost_minor) / 1000);
        }
        totalActualCogsMinor += actualTotalMinor;

        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO salon_service_consumptions (
                id, business_id, branch_id, warehouse_id, appointment_id, appointment_date,
                service_id, material_sku_id, material_sku_code, material_sku_name, unit,
                theoretical_qty_milli, actual_qty_milli, unit_cost_minor, total_cost_minor, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('scns'),
              businessId,
              appt.branch_id,
              appt.warehouse_id,
              appt.id,
              completionDate,
              line.service_id,
              item.material_sku_id,
              item.material_sku_code,
              item.material_sku_name,
              item.unit,
              item.qty_per_service_milli,
              actualQtyMilli,
              actualUnitCostMinor,
              actualTotalMinor,
              nowIso
            )
        );
      }

      // Apply held deposits
      if (totals.deposit_applied_minor > 0) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE salon_appointment_deposits
               SET status = 'APPLIED'
               WHERE business_id = ? AND branch_id = ? AND appointment_id = ? AND status = 'HELD'`
            )
            .bind(businessId, branchId, appt.id)
        );
      }

      // Post balanced ERP journals
      let saleJournalId: string | null = null;
      let cogsJournalId: string | null = null;
      let commissionJournalId: string | null = null;

      try {
        if (totals.total_minor > 0) {
          const salePlan = buildSalonAppointmentSaleJournalInput({
            businessId,
            legalEntityId,
            branchId: appt.branch_id,
            entryDate: completionDate,
            appointmentId: appt.id,
            appointmentNo: appt.appointment_no,
            totalMinor: totals.total_minor,
            taxMinor: totals.tax_minor,
            depositAppliedMinor: totals.deposit_applied_minor,
            packageRedeemedMinor: totals.package_redeemed_minor,
            balancePaymentMethod: payMethod,
            balancePaidMinor: totals.balance_due_minor,
            serviceRevenueAccountCode: pricingCtx.serviceRevenueAccountCode,
            deferredRevenueAccountCode: pricingCtx.deferredRevenueAccountCode,
            taxOutputAccountCode: pricingCtx.taxOutputAccountCode,
            createdBy: actor,
          });
          const saleJ = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            salePlan.journal_input,
            `${idempotencyKey}:sale`
          );
          saleJournalId = saleJ.journal_id;
          stmts.push(...saleJ.statements);
        }

        if (totalActualCogsMinor > 0) {
          const cogsPlan = buildSalonConsumableCogsJournalInput({
            businessId,
            legalEntityId,
            branchId: appt.branch_id,
            entryDate: completionDate,
            appointmentId: appt.id,
            appointmentNo: appt.appointment_no,
            cogsMinor: totalActualCogsMinor,
            createdBy: actor,
          });
          const cogsJ = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            cogsPlan.journal_input,
            `${idempotencyKey}:cogs`
          );
          cogsJournalId = cogsJ.journal_id;
          stmts.push(...cogsJ.statements);
        }

        if (appt.commission_minor > 0) {
          const commPlan = buildSalonCommissionAccrualJournalInput({
            businessId,
            legalEntityId,
            branchId: appt.branch_id,
            entryDate: completionDate,
            appointmentId: appt.id,
            appointmentNo: appt.appointment_no,
            staffName: appt.staff_name,
            commissionMinor: appt.commission_minor,
            commissionExpenseAccountCode: pricingCtx.commissionExpenseAccountCode,
            createdBy: actor,
          });
          const commJ = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            commPlan.journal_input,
            `${idempotencyKey}:comm`
          );
          commissionJournalId = commJ.journal_id;
          stmts.push(...commJ.statements);
        }
      } catch (err) {
        rethrowDomainError(err);
      }

      // Record commission entries per service line
      for (const line of apptLines) {
        if (line.commission_minor <= 0) continue;
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO salon_commission_entries (
                id, business_id, branch_id, appointment_id, appointment_date,
                staff_id, staff_name, service_id, service_name,
                gross_service_minor, commission_bps, commission_minor,
                status, journal_id, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACCRUED', ?, ?)`
            )
            .bind(
              nextId('scme'),
              businessId,
              appt.branch_id,
              appt.id,
              completionDate,
              appt.staff_id,
              appt.staff_name,
              line.service_id,
              line.service_name,
              line.line_total_minor,
              line.commission_bps,
              line.commission_minor,
              commissionJournalId,
              nowIso
            )
        );
      }

      // Convert completed appointment into a POS sale (vendor_sales + vendor_sale_lines)
      const vendorSaleId = nextId('salpos');
      const netProfitMinor =
        totals.net_revenue_minor -
        totalActualCogsMinor -
        appt.commission_minor -
        appt.staff_labour_cost_minor -
        appt.station_overhead_minor;
      const cashMinor = payMethod === 'cash' ? totals.balance_due_minor : 0;
      const mpesaMinor = payMethod === 'mpesa' ? totals.balance_due_minor : 0;
      const bankMinor = payMethod === 'bank' ? totals.balance_due_minor : 0;
      const walletMinor = totals.deposit_applied_minor + totals.package_redeemed_minor;

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO vendor_sales (
              business_id, id, branch_id, receipt_no, sale_uuid, channel, sale_date, created_at,
              payment_method, payment_reference, cash_amount_minor, mpesa_amount_minor,
              card_amount_minor, wallet_amount_minor, bank_amount_minor,
              discount_amount_minor, taxable_amount_minor, tax_amount_minor, total_minor, profit_minor,
              customer_name, customer_phone, paid, cashier_id, cashier_name, note, rev, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'salon_service', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
          )
          .bind(
            businessId,
            vendorSaleId,
            appt.branch_id,
            appt.appointment_no,
            `${appt.id}_${idempotencyKey}`,
            completionDate,
            nowIso,
            payMethod,
            cleanText(body.payment_ref, 64),
            cashMinor,
            mpesaMinor,
            walletMinor,
            bankMinor,
            totals.discount_minor,
            totals.net_revenue_minor,
            totals.tax_minor,
            totals.total_minor,
            netProfitMinor,
            appt.customer_name,
            appt.customer_phone ?? null,
            payMethod === 'credit' ? 0 : 1,
            appt.staff_id,
            appt.staff_name,
            `Salon appointment ${appt.appointment_no}`,
            nowIso
          )
      );

      for (const line of apptLines) {
        const lineNet = line.line_total_minor - line.tax_minor;
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO vendor_sale_lines (
                business_id, id, sale_id, branch_id, sku_id, sku_name, qty,
                unit_price_minor, discount_amount_minor, cost_price_minor,
                taxable_amount_minor, tax_amount_minor, total_minor, profit_minor, rev, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?, ?, ?, ?, 1, ?)`
            )
            .bind(
              businessId,
              nextId('salln'),
              vendorSaleId,
              appt.branch_id,
              line.service_id,
              line.service_name,
              line.unit_price_minor,
              line.consumable_cost_minor + line.commission_minor,
              lineNet,
              line.tax_minor,
              line.line_total_minor,
              lineNet - line.consumable_cost_minor - line.commission_minor,
              nowIso
            )
        );
      }

      // Queue rebooking reminder job in D1 jobs table
      let rebookReminderJobId: string | null = null;
      const firstSvc = await env.DB
        .prepare('SELECT rebook_interval_days, name FROM salon_services WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, apptLines[0].service_id)
        .first<{ rebook_interval_days: number; name: string }>();
      const leadDays = Math.max(
        1,
        cleanInt(body.rebook_days, firstSvc?.rebook_interval_days || pricingCtx.rebookLeadDays)
      );
      if (appt.customer_phone || appt.customer_email) {
        const jobBus = new D1JobBus(env.DB);
        const runAt = addDaysIsoDate(completionDate, leadDays);
        if (appt.customer_phone) {
          const enq = await jobBus.enqueue({
            business_id: businessId,
            branch_id: appt.branch_id,
            type: 'notify_sms',
            idempotency_key: `salon_rebook_${appt.id}`,
            run_at: runAt,
            payload: {
              phone: appt.customer_phone,
              template: 'salon_rebooking_reminder',
              customer_name: appt.customer_name,
              service_name: firstSvc?.name || apptLines[0].service_name,
              stylist_name: appt.staff_name,
              appointment_id: appt.id,
              last_visit_date: completionDate,
            },
          });
          rebookReminderJobId = enq.job.id;
        } else if (appt.customer_email) {
          const enq = await jobBus.enqueue({
            business_id: businessId,
            branch_id: appt.branch_id,
            type: 'notify_email',
            idempotency_key: `salon_rebook_${appt.id}`,
            run_at: runAt,
            payload: {
              to: appt.customer_email,
              subject: `Time to refresh your ${firstSvc?.name || 'salon visit'}`,
              customer_name: appt.customer_name,
              stylist_name: appt.staff_name,
              appointment_id: appt.id,
              last_visit_date: completionDate,
            },
          });
          rebookReminderJobId = enq.job.id;
        }
      }

      const paidTotalMinor = totals.deposit_applied_minor + totals.package_redeemed_minor + totals.balance_due_minor;
      stmts.push(
        env.DB
          .prepare(
            `UPDATE salon_appointments
             SET status = 'COMPLETED',
                 discount_minor = ?,
                 package_redeemed_minor = ?,
                 tax_minor = ?,
                 total_minor = ?,
                 balance_due_minor = 0,
                 paid_minor = ?,
                 product_cogs_minor = ?,
                 net_profit_minor = ?,
                 vendor_sale_id = ?,
                 sale_journal_id = ?,
                 cogs_journal_id = ?,
                 commission_journal_id = ?,
                 rebook_reminder_job_id = ?,
                 completed_at = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            totals.discount_minor,
            totals.package_redeemed_minor,
            totals.tax_minor,
            totals.total_minor,
            paidTotalMinor,
            totalActualCogsMinor,
            netProfitMinor,
            vendorSaleId,
            saleJournalId,
            cogsJournalId,
            commissionJournalId,
            rebookReminderJobId,
            nowIso,
            nowIso,
            businessId,
            appt.id,
            branchId
          )
      );

      const result = {
        ok: true,
        appointment_id: appt.id,
        status: 'COMPLETED',
        vendor_sale_id: vendorSaleId,
        sale_journal_id: saleJournalId,
        cogs_journal_id: cogsJournalId,
        commission_journal_id: commissionJournalId,
        rebook_reminder_job_id: rebookReminderJobId,
        total_minor: totals.total_minor,
        tax_minor: totals.tax_minor,
        deposit_applied_minor: totals.deposit_applied_minor,
        package_redeemed_minor: totals.package_redeemed_minor,
        balance_collected_minor: totals.balance_due_minor,
        product_cogs_minor: totalActualCogsMinor,
        commission_minor: appt.commission_minor,
        net_profit_minor: netProfitMinor,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'salon_appointments', appt.id, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 17. Profitability & Chair/Station Utilisation Analytics
    router.get('/api/v2/salon/analytics', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOfDate = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());

      const [pricingCtx, apptsRes, apptServicesRes, stationsRes, schedulesRes] = await Promise.all([
        loadSalonPricingContext(env.DB, businessId, branchId, asOfDate),
        env.DB
          .prepare('SELECT * FROM salon_appointments WHERE business_id = ? AND branch_id = ? ORDER BY appointment_date DESC LIMIT 200')
          .bind(businessId, branchId)
          .all<SalonAppointmentRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_appointment_services WHERE business_id = ? AND branch_id = ? LIMIT 400')
          .bind(businessId, branchId)
          .all<SalonAppointmentServiceRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_stations WHERE business_id = ? AND branch_id = ? LIMIT 60')
          .bind(businessId, branchId)
          .all<SalonStationRecord>(),
        env.DB
          .prepare('SELECT * FROM salon_staff_schedules WHERE business_id = ? AND branch_id = ? LIMIT 120')
          .bind(businessId, branchId)
          .all<SalonStaffScheduleRecord>(),
      ]);

      const analytics = computeSalonProfitabilityReport({
        appointments: apptsRes.results || [],
        appointmentServices: apptServicesRes.results || [],
        stations: stationsRes.results || [],
        schedules: schedulesRes.results || [],
        openMinutesPerDay: pricingCtx.openMinutesPerDay,
      });

      return jsonResponse({ ok: true, business_id: businessId, branch_id: branchId, analytics });
    });
  },
};
