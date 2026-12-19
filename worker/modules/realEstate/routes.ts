import { makeJournalId } from '../../../src/shared/accounting/posting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import type { JobRecord } from '../../../src/shared/jobs/types.ts';
import {
  computeLineTaxMinor,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  allocateServiceChargePoolMinor,
  buildDepositApplyJournalInput,
  buildDepositHoldJournalInput,
  buildDepositRefundJournalInput,
  buildLandlordPayoutJournalInput,
  buildLandlordStatementJournalInput,
  buildMaintenanceJournalInput,
  buildRentalIncomeTaxJournalInput,
  buildRentInvoiceJournalInput,
  buildRentPaymentJournalInput,
  computeLandlordStatementNumbers,
  computeMeterUtilityCharge,
  computeRentalIncomeTax,
  RealEstateDomainError,
  resolveEffectiveRealEstatePolicy,
} from '../../../src/shared/realEstate/engine.ts';
import type {
  ArrearsReminderChannel,
  MaintenanceCategory,
  MaintenanceChargeTo,
  MaintenancePriority,
  MaintenanceStatus,
  RealEstateArrearsReminderRecord,
  RealEstateDepositMovementRecord,
  RealEstateInvoiceRecord,
  RealEstateLandlordRecord,
  RealEstateLandlordStatementRecord,
  RealEstateLeaseRecord,
  RealEstateListingMode,
  RealEstateListingStatus,
  RealEstateMaintenancePaymentMethod,
  RealEstateMaintenanceRequestRecord,
  RealEstateMeterReadingRecord,
  RealEstateOccupancyStatus,
  RealEstatePaymentMethod,
  RealEstatePaymentRecord,
  RealEstatePolicyRuleKey,
  RealEstatePolicyRuleRecord,
  RealEstatePolicyVerificationStatus,
  RealEstatePropertyRecord,
  RealEstatePropertyType,
  RealEstateServiceChargePoolRecord,
  RealEstateTaxAssessmentRecord,
  RealEstateTenantRecord,
  RealEstateUnitRecord,
  RealEstateUnitType,
  RealEstateUtilityType,
  ServiceChargeAllocationMethod,
} from '../../../src/shared/realEstate/types.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  buildJournalStatementsForBusinessBatch,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

function genCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

function handleDomainError(err: unknown): never {
  if (err instanceof RealEstateDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

const REAL_ESTATE_BRANCH_TABLES = new Set([
  're_landlords', 're_properties', 're_units', 're_tenants', 're_leases',
  're_deposit_movements', 're_invoices', 're_payments', 're_meter_readings',
  're_service_charge_pools', 're_arrears_reminders', 're_maintenance_requests',
  're_landlord_statements', 're_tax_assessments', 're_policy_rules', 'jobs',
]);

const REAL_ESTATE_PARENT_LINKS: Record<string, Array<[string, string, string]>> = {
  re_properties: [['re_landlords', 'landlord_id', 'Landlord']],
  re_units: [['re_properties', 'property_id', 'Property']],
  re_leases: [['re_properties', 'property_id', 'Property'], ['re_units', 'unit_id', 'Unit'], ['re_tenants', 'tenant_id', 'Tenant']],
  re_deposit_movements: [['re_leases', 'lease_id', 'Lease'], ['re_tenants', 'tenant_id', 'Tenant'], ['re_invoices', 'invoice_id', 'Invoice']],
  re_invoices: [['re_leases', 'lease_id', 'Lease'], ['re_properties', 'property_id', 'Property'], ['re_units', 'unit_id', 'Unit'], ['re_tenants', 'tenant_id', 'Tenant']],
  re_payments: [['re_invoices', 'invoice_id', 'Invoice'], ['re_leases', 'lease_id', 'Lease'], ['re_tenants', 'tenant_id', 'Tenant']],
  re_meter_readings: [['re_properties', 'property_id', 'Property'], ['re_units', 'unit_id', 'Unit'], ['re_leases', 'lease_id', 'Lease'], ['re_invoices', 'invoice_id', 'Invoice']],
  re_service_charge_pools: [['re_properties', 'property_id', 'Property']],
  re_arrears_reminders: [['re_invoices', 'invoice_id', 'Invoice'], ['re_leases', 'lease_id', 'Lease'], ['re_tenants', 'tenant_id', 'Tenant']],
  re_maintenance_requests: [['re_properties', 'property_id', 'Property'], ['re_units', 'unit_id', 'Unit'], ['re_leases', 'lease_id', 'Lease'], ['re_invoices', 'invoice_id', 'Invoice']],
  re_landlord_statements: [['re_landlords', 'landlord_id', 'Landlord'], ['re_properties', 'property_id', 'Property']],
};

async function assertRealEstateResourceBranch(
  db: Env['DB'],
  businessId: string,
  table: string,
  resourceId: string | null | undefined,
  branchId: string,
  label: string,
  visited = new Set<string>(),
  mustExist = false
): Promise<void> {
  if (!resourceId) return;
  if (!REAL_ESTATE_BRANCH_TABLES.has(table)) {
    throw new GuardError(500, 'INVALID_RESOURCE_TABLE', 'Unsupported Real Estate resource table.');
  }
  const visitKey = `${table}:${resourceId}`;
  if (visited.has(visitKey)) return;
  visited.add(visitKey);
  const row = await db
    .prepare(`SELECT * FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, resourceId)
    .first<Record<string, unknown>>();
  if (!row) {
    if (mustExist) throw new GuardError(404, 'RESOURCE_NOT_FOUND', `${label} not found.`);
    return;
  }
  if (String(row.business_id || '') !== businessId) {
    throw new GuardError(403, 'FORBIDDEN', `${label} belongs to another business.`);
  }
  if (String(row.branch_id || 'main') !== branchId) {
    throw new GuardError(403, 'FORBIDDEN', `${label} belongs to another branch.`);
  }
  for (const [parentTable, parentColumn, parentLabel] of REAL_ESTATE_PARENT_LINKS[table] || []) {
    const parentId = typeof row[parentColumn] === 'string' ? String(row[parentColumn]) : '';
    if (parentId) {
      await assertRealEstateResourceBranch(db, businessId, parentTable, parentId, branchId, parentLabel, visited, true);
    }
  }
}

function scopeRealEstateIdempotencyKey(branchId: string, operation: string, key: string): string {
  const prefix = `real-estate:${branchId}:${operation}:`;
  return prefix + key;
}

const VALID_PAY_METHODS = new Set<RealEstatePaymentMethod>(['mpesa', 'cash', 'bank']);
function parsePaymentMethod(val: unknown, fallback: RealEstatePaymentMethod = 'mpesa'): RealEstatePaymentMethod {
  const s = String(val || fallback).trim().toLowerCase() as RealEstatePaymentMethod;
  return VALID_PAY_METHODS.has(s) ? s : fallback;
}

const VALID_MAINT_PAY_METHODS = new Set<RealEstateMaintenancePaymentMethod>(['mpesa', 'cash', 'bank', 'credit']);
function parseMaintPaymentMethod(
  val: unknown,
  fallback: RealEstateMaintenancePaymentMethod = 'mpesa'
): RealEstateMaintenancePaymentMethod {
  const s = String(val || fallback).trim().toLowerCase() as RealEstateMaintenancePaymentMethod;
  return VALID_MAINT_PAY_METHODS.has(s) ? s : fallback;
}

const VALID_PROPERTY_TYPES = new Set<RealEstatePropertyType>([
  'RESIDENTIAL',
  'COMMERCIAL',
  'MIXED_USE',
  'LAND',
  'SHORT_STAY',
]);

const VALID_LISTING_MODES = new Set<RealEstateListingMode>([
  'MANAGED_RENTAL',
  'SALE_LISTING_ONLY',
  'MIXED',
]);

const VALID_LISTING_STATUSES = new Set<RealEstateListingStatus>([
  'NONE',
  'FOR_SALE',
  'UNDER_OFFER',
  'SOLD_OFFLINE',
  'WITHDRAWN',
]);

const VALID_UNIT_TYPES = new Set<RealEstateUnitType>([
  'APARTMENT',
  'STUDIO',
  'BEDSITTER',
  'HOUSE',
  'OFFICE',
  'SHOP_RETAIL',
  'WAREHOUSE',
  'PARKING_BAY',
  'PLOT',
  'COMMON_SPACE',
]);

const VALID_OCCUPANCY_STATUSES = new Set<RealEstateOccupancyStatus>([
  'VACANT',
  'OCCUPIED',
  'RESERVED',
  'MAINTENANCE',
  'LISTING_ONLY',
]);

const VALID_UTILITY_TYPES = new Set<RealEstateUtilityType>([
  'WATER',
  'ELECTRICITY',
  'GAS',
  'OTHER',
]);

const VALID_ALLOC_METHODS = new Set<ServiceChargeAllocationMethod>([
  'EQUAL',
  'AREA_SQFT',
  'FIXED_UNIT',
]);

const VALID_MAINT_CATEGORIES = new Set<MaintenanceCategory>([
  'PLUMBING',
  'ELECTRICAL',
  'STRUCTURAL',
  'PAINTING',
  'SECURITY',
  'CLEANING',
  'APPLIANCE',
  'OTHER',
]);

const VALID_MAINT_PRIORITIES = new Set<MaintenancePriority>(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
const VALID_MAINT_CHARGE_TO = new Set<MaintenanceChargeTo>(['LANDLORD', 'TENANT', 'MANAGEMENT']);
const VALID_MAINT_STATUSES = new Set<MaintenanceStatus>([
  'OPEN',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
]);

const VALID_REMINDER_CHANNELS = new Set<ArrearsReminderChannel>([
  'SMS',
  'EMAIL',
  'WHATSAPP',
  'CALL',
]);

const VALID_POLICY_KEYS = new Set<RealEstatePolicyRuleKey>([
  'RENTAL_TAX_RESIDENTIAL_BPS',
  'RENTAL_TAX_COMMERCIAL_BPS',
  'RENTAL_TAX_ANNUAL_MIN_MINOR',
  'RENTAL_TAX_ANNUAL_MAX_MINOR',
  'RENTAL_VAT_TAX_TY_CD',
  'DEFAULT_AGENT_COMMISSION_BPS',
  'LEASE_EXPIRY_ALERT_DAYS',
  'ARREARS_REMINDER_GRACE_DAYS',
  'WATER_RATE_PER_UNIT_MINOR',
  'ELECTRICITY_RATE_PER_UNIT_MINOR',
  'DEPOSIT_LIABILITY_ACCOUNT_CODE',
]);

function monthBounds(periodYm: string): { periodStart: string; periodEnd: string } {
  const clean = /^\d{4}-\d{2}$/.test(periodYm)
    ? periodYm
    : new Date().toISOString().slice(0, 7);
  const [yStr, mStr] = clean.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    periodStart: `${clean}-01`,
    periodEnd: `${clean}-${String(lastDay).padStart(2, '0')}`,
  };
}

function clampDayDate(periodYm: string, day: number): string {
  const clean = /^\d{4}-\d{2}$/.test(periodYm)
    ? periodYm
    : new Date().toISOString().slice(0, 7);
  const [yStr, mStr] = clean.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const clamped = Math.max(1, Math.min(lastDay, Math.trunc(day)));
  return `${clean}-${String(clamped).padStart(2, '0')}`;
}

async function ensureRealEstateCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['1520', 'Managed Properties & Fit-Out Assets', 'ASSET', 'DEBIT', '1500', 'fixed_asset'],
    ['2130', 'Rental Income Tax Payable', 'LIABILITY', 'CREDIT', '2100', 'tax_liability'],
    ['2210', 'Landlord Remittances Payable', 'LIABILITY', 'CREDIT', '2200', 'payable'],
    ['2310', 'Tenant Security Deposits Held', 'LIABILITY', 'CREDIT', '2300', 'deposit'],
    ['4025', 'Rental Income Revenue', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['4026', 'Service Charge & Utility Recovery Revenue', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['4028', 'Property Management Commission Revenue', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['5235', 'Property Maintenance & Caretaker Fees', 'EXPENSE', 'DEBIT', '5230', 'fixed_opex'],
    ['5245', 'Rental Income Tax Expense', 'EXPENSE', 'DEBIT', '5230', 'fixed_opex'],
  ];
  const stmts: D1Statement[] = accts.map(([code, name, type, side, parentCode, subtype]) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, parent_code, subtype, vertical_tag, is_system, active, is_postable, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'real_estate', 1, 1, 1, ?)`
      )
      .bind(businessId, code, name, type, side, parentCode, subtype, nowIso)
  );
  await runBatches(db, stmts);
}

async function loadRealEstatePolicyRules(
  db: Env['DB'],
  businessId: string,
  branchId = 'main'
): Promise<RealEstatePolicyRuleRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, text_value, effective_from,
              effective_to, verification_status, active, notes, updated_by, created_at, updated_at
       FROM re_policy_rules
       WHERE business_id IN (?, '*') AND branch_id IN (?, '*')
       ORDER BY effective_from DESC
       LIMIT 100`
    )
    .bind(businessId, branchId)
    .all<RealEstatePolicyRuleRecord>()
    .catch(() => ({ results: [] as RealEstatePolicyRuleRecord[] }));
  return res.results || [];
}

async function loadTaxRateRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  const res = await db
    .prepare(
      `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
       FROM tax_rate_rules
       ORDER BY effective_from DESC
       LIMIT 50`
    )
    .all<TaxRateRuleRow>()
    .catch(() => ({ results: [] as TaxRateRuleRow[] }));
  return res.results || [];
}

/**
 * Automated monthly rent invoicing executor (invoked by `real_estate_rent_invoicing` job handler
 * and scheduled/manual triggers). Bounded to 50 leases per run for Cloudflare free-tier CPU safety.
 */
export async function runRealEstateMonthlyRentInvoicing(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId?: string;
    periodYm: string;
    issueDate?: string;
    leaseId?: string;
    source?: 'JOB_AUTO' | 'MANUAL';
    respectBillingDay?: boolean;
    actorUid: string;
    nowIso?: string;
  }
): Promise<{
  period_ym: string;
  invoiced_count: number;
  skipped_count: number;
  total_invoiced_minor: number;
  invoice_ids: string[];
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const periodYm = /^\d{4}-\d{2}$/.test(opts.periodYm)
    ? opts.periodYm
    : nowIso.slice(0, 7);
  const issueDate = (opts.issueDate || nowIso.slice(0, 10)).slice(0, 10);
  const { periodStart, periodEnd } = monthBounds(periodYm);
  const issueDay = Math.max(1, Math.min(31, Number(issueDate.slice(8, 10) || '1')));

  const [leasesRes, propsRes, unitsRes, tenantsRes, policyRules, taxRules] = await Promise.all([
    opts.leaseId
      ? db
          .prepare(
            `SELECT * FROM re_leases
             WHERE business_id = ? AND branch_id = ? AND id = ? AND status = 'ACTIVE'
             LIMIT 1`
          )
          .bind(opts.businessId, opts.branchId || 'main', opts.leaseId)
          .all<RealEstateLeaseRecord>()
      : db
          .prepare(
            `SELECT * FROM re_leases
             WHERE business_id = ? AND branch_id = ?
                AND status = 'ACTIVE'
               AND start_date <= ?
               AND end_date >= ?
               AND COALESCE(last_billed_period_ym, '') != ?
             ORDER BY billing_day ASC, lease_no ASC
             LIMIT 50`
          )
          .bind(opts.businessId, opts.branchId || 'main', periodEnd, periodStart, periodYm)
          .all<RealEstateLeaseRecord>(),
    db
      .prepare('SELECT * FROM re_properties WHERE business_id = ? AND branch_id = ? LIMIT 200')
      .bind(opts.businessId, opts.branchId || 'main')
      .all<RealEstatePropertyRecord>(),
    db
      .prepare('SELECT * FROM re_units WHERE business_id = ? AND branch_id = ? LIMIT 400')
      .bind(opts.businessId, opts.branchId || 'main')
      .all<RealEstateUnitRecord>(),
    db
      .prepare('SELECT * FROM re_tenants WHERE business_id = ? AND branch_id = ? LIMIT 400')
      .bind(opts.businessId, opts.branchId || 'main')
      .all<RealEstateTenantRecord>(),
    loadRealEstatePolicyRules(db, opts.businessId, opts.branchId || 'main'),
    loadTaxRateRules(db),
  ]);

  const propsById = new Map((propsRes.results || []).map((p) => [p.id, p]));
  const unitsById = new Map((unitsRes.results || []).map((u) => [u.id, u]));
  const tenantsById = new Map((tenantsRes.results || []).map((t) => [t.id, t]));

  const existingInvRes = await db
    .prepare(
      `SELECT lease_id FROM re_invoices
       WHERE business_id = ? AND branch_id = ? AND period_ym = ? AND invoice_kind = 'RENT' AND status != 'VOID'
       LIMIT 400`
    )
    .bind(opts.businessId, opts.branchId || 'main', periodYm)
    .all<{ lease_id: string }>();
  const alreadyInvoicedLeaseIds = new Set((existingInvRes.results || []).map((r) => r.lease_id));

  await ensureRealEstateCoaAccounts(db, opts.businessId);

  const policy = resolveEffectiveRealEstatePolicy(
    policyRules,
    opts.businessId,
    opts.branchId || 'main',
    issueDate
  );

  const statements: D1Statement[] = [];
  const invoiceIds: string[] = [];
  let invoicedCount = 0;
  let skippedCount = 0;
  let totalInvoicedMinor = 0;

  for (const lease of leasesRes.results || []) {
    if (alreadyInvoicedLeaseIds.has(lease.id)) {
      skippedCount += 1;
      continue;
    }
    if (opts.respectBillingDay && issueDay < Math.max(1, Math.min(28, lease.billing_day))) {
      skippedCount += 1;
      continue;
    }

    const prop = propsById.get(lease.property_id);
    const unit = unitsById.get(lease.unit_id);
    const tenant = tenantsById.get(lease.tenant_id);
    if (!prop || !unit || prop.listing_mode === 'SALE_LISTING_ONLY' || unit.occupancy_status === 'LISTING_ONLY') {
      skippedCount += 1;
      continue;
    }

    const rentMinor = Math.max(0, Math.trunc(lease.monthly_rent_minor));
    const serviceMinor = Math.max(0, Math.trunc(lease.service_charge_minor));
    if (rentMinor + serviceMinor <= 0) {
      skippedCount += 1;
      continue;
    }

    const taxCode = (lease.tax_ty_cd || policy.rental_vat_tax_ty_cd || 'D').trim().toUpperCase();
    const taxRule = resolveEffectiveTaxRule(taxRules, taxCode, issueDate);
    const taxRateBps = taxRule ? Math.max(0, Math.trunc(taxRule.rate_bps)) : 0;
    const taxMinor =
      taxRateBps > 0
        ? computeLineTaxMinor({
            qty: 1,
            unitPriceMinor: rentMinor + serviceMinor,
            rateBps: taxRateBps,
            taxInclusive: false,
          }).taxMinor
        : 0;
    const totalMinor = rentMinor + serviceMinor + taxMinor;

    const invoiceId = nextId('reinv');
    const invoiceNo = genCode('RINV');
    const dueDate = clampDayDate(
      periodYm,
      Math.max(1, Math.min(28, lease.billing_day || 1)) +
        Math.max(0, Math.min(15, policy.arrears_reminder_grace_days))
    );
    const invIdem = `re_rent:${lease.id}:${periodYm}`;
    const journalId = makeJournalId(`reinv_${lease.id}_${periodYm}`);

    const journalInput = buildRentInvoiceJournalInput({
      journal_id: journalId,
      business_id: opts.businessId,
      branch_id: lease.branch_id || opts.branchId || 'main',
      invoice_id: invoiceId,
      invoice_no: invoiceNo,
      tenant_name: tenant?.full_name || lease.tenant_id,
      unit_name: unit.unit_name || unit.unit_code,
      period_ym: periodYm,
      entry_date: issueDate,
      rent_minor: rentMinor,
      service_charge_minor: serviceMinor,
      utility_minor: 0,
      tax_minor: taxMinor,
      source_type: 'REAL_ESTATE_RENT_INVOICE',
      created_by: opts.actorUid,
    });

    if (journalInput) {
      const { statements: jStmts } = await buildJournalStatementsForBusiness(
        db,
        opts.businessId,
        journalInput,
        `j_${invIdem}`
      );
      statements.push(...jStmts);
    }

    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO re_invoices (
            id, business_id, branch_id, invoice_no, property_id, unit_id, lease_id, tenant_id,
            period_ym, issue_date, due_date, invoice_kind, source,
            rent_minor, service_charge_minor, utility_minor, tax_minor, total_minor,
            paid_minor, balance_minor, status, journal_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RENT', ?, ?, ?, 0, ?, ?, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          invoiceId,
          opts.businessId,
          lease.branch_id || 'main',
          invoiceNo,
          lease.property_id,
          lease.unit_id,
          lease.id,
          lease.tenant_id,
          periodYm,
          issueDate,
          dueDate,
          opts.source || 'JOB_AUTO',
          rentMinor,
          serviceMinor,
          taxMinor,
          totalMinor,
          totalMinor,
          journalInput ? journalId : null,
          `Monthly rent invoice for ${periodYm}`,
          invIdem,
          opts.actorUid,
          nowIso,
          nowIso
        ),
      db
        .prepare(
          `UPDATE re_leases
           SET last_billed_period_ym = ?, updated_at = ?
           WHERE id = ? AND business_id = ?`
        )
        .bind(periodYm, nowIso, lease.id, opts.businessId)
    );

    invoiceIds.push(invoiceId);
    invoicedCount += 1;
    totalInvoicedMinor += totalMinor;
  }

  if (statements.length > 0) {
    await runBatches(db, statements);
  }

  return {
    period_ym: periodYm,
    invoiced_count: invoicedCount,
    skipped_count: skippedCount,
    total_invoiced_minor: totalInvoicedMinor,
    invoice_ids: invoiceIds,
  };
}

export const realEstateModule: WorkerModule = {
  name: 'realEstate',
  register(router) {
    // 1. Bounded Bootstrap
    router.get('/api/v2/real-estate/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      const asOfDate = (url.searchParams.get('as_of_date') || todayIsoDate()).slice(0, 10);
      const periodYm = (url.searchParams.get('period_ym') || periodYmFromDate(asOfDate)).slice(0, 7);

      const [
        policyRules,
        taxRules,
        landlordsRes,
        propertiesRes,
        unitsRes,
        tenantsRes,
        leasesRes,
        depositsRes,
        invoicesRes,
        paymentsRes,
        metersRes,
        scPoolsRes,
        remindersRes,
        maintRes,
        statementsRes,
        taxAssessRes,
        jobsRes,
      ] = await Promise.all([
        loadRealEstatePolicyRules(env.DB, businessId, branchId),
        loadTaxRateRules(env.DB),
        env.DB.prepare('SELECT * FROM re_landlords WHERE business_id = ? AND branch_id = ? ORDER BY full_name ASC LIMIT 200')
          .bind(businessId, branchId)
          .all<RealEstateLandlordRecord>(),
        env.DB.prepare('SELECT * FROM re_properties WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 200')
          .bind(businessId, branchId)
          .all<RealEstatePropertyRecord>(),
        env.DB.prepare('SELECT * FROM re_units WHERE business_id = ? AND branch_id = ? ORDER BY unit_code ASC LIMIT 400')
          .bind(businessId, branchId)
          .all<RealEstateUnitRecord>(),
        env.DB.prepare('SELECT * FROM re_tenants WHERE business_id = ? AND branch_id = ? ORDER BY full_name ASC LIMIT 300')
          .bind(businessId, branchId)
          .all<RealEstateTenantRecord>(),
        env.DB.prepare('SELECT * FROM re_leases WHERE business_id = ? AND branch_id = ? ORDER BY end_date ASC LIMIT 300')
          .bind(businessId, branchId)
          .all<RealEstateLeaseRecord>(),
        env.DB.prepare('SELECT * FROM re_deposit_movements WHERE business_id = ? AND branch_id = ? ORDER BY entry_date DESC, created_at DESC LIMIT 200')
          .bind(businessId, branchId)
          .all<RealEstateDepositMovementRecord>(),
        env.DB.prepare('SELECT * FROM re_invoices WHERE business_id = ? AND branch_id = ? ORDER BY issue_date DESC, created_at DESC LIMIT 300')
          .bind(businessId, branchId)
          .all<RealEstateInvoiceRecord>(),
        env.DB.prepare('SELECT * FROM re_payments WHERE business_id = ? AND branch_id = ? ORDER BY payment_date DESC, created_at DESC LIMIT 300')
          .bind(businessId, branchId)
          .all<RealEstatePaymentRecord>(),
        env.DB.prepare('SELECT * FROM re_meter_readings WHERE business_id = ? AND branch_id = ? ORDER BY reading_date DESC, created_at DESC LIMIT 250')
          .bind(businessId, branchId)
          .all<RealEstateMeterReadingRecord>(),
        env.DB.prepare('SELECT * FROM re_service_charge_pools WHERE business_id = ? AND branch_id = ? ORDER BY period_ym DESC, created_at DESC LIMIT 150')
          .bind(businessId, branchId)
          .all<RealEstateServiceChargePoolRecord>(),
        env.DB.prepare('SELECT * FROM re_arrears_reminders WHERE business_id = ? AND branch_id = ? ORDER BY sent_at DESC LIMIT 150')
          .bind(businessId, branchId)
          .all<RealEstateArrearsReminderRecord>(),
        env.DB.prepare('SELECT * FROM re_maintenance_requests WHERE business_id = ? AND branch_id = ? ORDER BY reported_date DESC, created_at DESC LIMIT 200')
          .bind(businessId, branchId)
          .all<RealEstateMaintenanceRequestRecord>(),
        env.DB.prepare('SELECT * FROM re_landlord_statements WHERE business_id = ? AND branch_id = ? ORDER BY period_ym DESC, created_at DESC LIMIT 150')
          .bind(businessId, branchId)
          .all<RealEstateLandlordStatementRecord>(),
        env.DB.prepare('SELECT * FROM re_tax_assessments WHERE business_id = ? AND branch_id = ? ORDER BY period_ym DESC, created_at DESC LIMIT 60')
          .bind(businessId, branchId)
          .all<RealEstateTaxAssessmentRecord>(),
        env.DB.prepare(
          `SELECT * FROM jobs
           WHERE business_id = ? AND branch_id = ? AND type = 'real_estate_rent_invoicing'
           ORDER BY created_at DESC
           LIMIT 30`
        )
          .bind(businessId, branchId)
          .all<JobRecord>(),
      ]);

      const policy = resolveEffectiveRealEstatePolicy(policyRules, businessId, branchId, asOfDate);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        period_ym: periodYm,
        policy,
        policy_rules: policyRules,
        tax_rules: taxRules,
        landlords: landlordsRes.results || [],
        properties: propertiesRes.results || [],
        units: unitsRes.results || [],
        tenants: tenantsRes.results || [],
        leases: leasesRes.results || [],
        deposit_movements: depositsRes.results || [],
        invoices: invoicesRes.results || [],
        payments: paymentsRes.results || [],
        meter_readings: metersRes.results || [],
        service_charge_pools: scPoolsRes.results || [],
        reminders: remindersRes.results || [],
        maintenance_requests: maintRes.results || [],
        landlord_statements: statementsRes.results || [],
        tax_assessments: taxAssessRes.results || [],
        rent_jobs: jobsRes.results || [],
      });
    });

    // 2. Landlords Register CRUD
    router.post('/api/v2/real-estate/landlords', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'landlords', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_landlords', cleanText(body.id, 64), branchId, 'Landlord', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const fullName = cleanText(body.full_name, 120);
      if (!fullName) throw new GuardError(400, 'INVALID_LANDLORD', 'Landlord full_name is required.');

      const existingId = cleanText(body.id, 64);
      const id = existingId || nextId('reland');
      const landlordCode = cleanText(body.landlord_code, 32) || genCode('LLD');
      const payoutMethod = parsePaymentMethod(body.payout_method, 'bank');
      const commBps = Math.max(
        0,
        Math.min(10000, Math.trunc(Number(body.default_commission_bps || 0)))
      );
      const active = body.active === undefined ? 1 : body.active ? 1 : 0;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      if (existingId) {
        const cur = await env.DB.prepare(
          'SELECT id FROM re_landlords WHERE id = ? AND business_id = ? LIMIT 1'
        )
          .bind(existingId, businessId)
          .first<{ id: string }>();
        if (!cur) throw new GuardError(404, 'LANDLORD_NOT_FOUND', 'Landlord not found.');
      }

      const stmt = env.DB.prepare(
        `INSERT INTO re_landlords (
          id, business_id, branch_id, landlord_code, full_name, phone, email, kra_pin,
          payout_method, payout_account, default_commission_bps, notes, active, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          full_name = excluded.full_name,
          phone = excluded.phone,
          email = excluded.email,
          kra_pin = excluded.kra_pin,
          payout_method = excluded.payout_method,
          payout_account = excluded.payout_account,
          default_commission_bps = excluded.default_commission_bps,
          notes = excluded.notes,
          active = excluded.active,
          updated_at = excluded.updated_at`
      ).bind(
        id,
        businessId,
        branchId,
        landlordCode,
        fullName,
        cleanText(body.phone, 32),
        cleanText(body.email, 120),
        cleanText(body.kra_pin, 32),
        payoutMethod,
        cleanText(body.payout_account, 120),
        commBps,
        cleanText(body.notes, 300),
        active,
        actorUid,
        nowIso,
        nowIso
      );

      const saved = {
        id,
        business_id: businessId,
        branch_id: branchId,
        landlord_code: landlordCode,
        full_name: fullName,
        payout_method: payoutMethod,
        default_commission_bps: commBps,
      };
      const result = { ok: true, landlord: saved };
      await runBatches(env.DB, [
        stmt,
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_landlords', id, result, nowIso),
      ]);
      return jsonResponse(result, existingId ? 200 : 201);
    });

    // 3. Property Register (Managed Rentals + Sale Listings Only — no property sale ledger journals)
    router.post('/api/v2/real-estate/properties', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'properties', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_landlords', cleanText(body.landlord_id, 64), branchId, 'Landlord', new Set(), true);
      await assertRealEstateResourceBranch(env.DB, businessId, 're_properties', cleanText(body.id, 64), branchId, 'Property', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const name = cleanText(body.name, 140);
      if (!name) throw new GuardError(400, 'INVALID_PROPERTY', 'Property name is required.');

      const propTypeRaw = String(body.property_type || 'RESIDENTIAL').trim().toUpperCase() as RealEstatePropertyType;
      const propertyType: RealEstatePropertyType = VALID_PROPERTY_TYPES.has(propTypeRaw)
        ? propTypeRaw
        : 'RESIDENTIAL';

      const listingModeRaw = String(body.listing_mode || 'MANAGED_RENTAL').trim().toUpperCase() as RealEstateListingMode;
      const listingMode: RealEstateListingMode = VALID_LISTING_MODES.has(listingModeRaw)
        ? listingModeRaw
        : 'MANAGED_RENTAL';

      const defaultListingStatus: RealEstateListingStatus =
        listingMode === 'SALE_LISTING_ONLY' ? 'FOR_SALE' : 'NONE';
      const listingStatusRaw = String(body.listing_status || defaultListingStatus)
        .trim()
        .toUpperCase() as RealEstateListingStatus;
      const listingStatus: RealEstateListingStatus = VALID_LISTING_STATUSES.has(listingStatusRaw)
        ? listingStatusRaw
        : defaultListingStatus;

      const landlordId = cleanText(body.landlord_id, 64);
      if (landlordId) {
        const ll = await env.DB.prepare(
          'SELECT id FROM re_landlords WHERE id = ? AND business_id = ? LIMIT 1'
        )
          .bind(landlordId, businessId)
          .first<{ id: string }>();
        if (!ll) throw new GuardError(404, 'LANDLORD_NOT_FOUND', 'Selected landlord not found.');
      }

      const existingId = cleanText(body.id, 64);
      const id = existingId || nextId('reprop');
      const propertyCode = cleanText(body.property_code, 32) || genCode('PRP');
      const totalAreaSqft = Math.max(0, Math.trunc(Number(body.total_area_sqft || 0)));
      const marketValueMinor = Math.max(0, Math.trunc(Number(body.market_value_minor || 0)));
      const askingPriceMinor = Math.max(0, Math.trunc(Number(body.asking_price_minor || 0)));
      const defaultServiceMinor = Math.max(
        0,
        Math.trunc(Number(body.default_service_charge_minor || 0))
      );
      const defaultCommBps = Math.max(
        0,
        Math.min(10000, Math.trunc(Number(body.default_agent_commission_bps || 0)))
      );
      const active = body.active === undefined ? 1 : body.active ? 1 : 0;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      if (existingId) {
        const cur = await env.DB.prepare(
          'SELECT id FROM re_properties WHERE id = ? AND business_id = ? LIMIT 1'
        )
          .bind(existingId, businessId)
          .first<{ id: string }>();
        if (!cur) throw new GuardError(404, 'PROPERTY_NOT_FOUND', 'Property not found.');
      }

      const stmt = env.DB.prepare(
        `INSERT INTO re_properties (
          id, business_id, branch_id, landlord_id, property_code, name, property_type,
          listing_mode, county, town, address, lr_title_ref, total_area_sqft,
          market_value_minor, asking_price_minor, listing_status,
          default_service_charge_minor, default_agent_commission_bps,
          notes, active, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          landlord_id = excluded.landlord_id,
          name = excluded.name,
          property_type = excluded.property_type,
          listing_mode = excluded.listing_mode,
          county = excluded.county,
          town = excluded.town,
          address = excluded.address,
          lr_title_ref = excluded.lr_title_ref,
          total_area_sqft = excluded.total_area_sqft,
          market_value_minor = excluded.market_value_minor,
          asking_price_minor = excluded.asking_price_minor,
          listing_status = excluded.listing_status,
          default_service_charge_minor = excluded.default_service_charge_minor,
          default_agent_commission_bps = excluded.default_agent_commission_bps,
          notes = excluded.notes,
          active = excluded.active,
          updated_at = excluded.updated_at`
      ).bind(
        id,
        businessId,
        branchId,
        landlordId,
        propertyCode,
        name,
        propertyType,
        listingMode,
        cleanText(body.county, 64),
        cleanText(body.town, 64),
        cleanText(body.address, 200),
        cleanText(body.lr_title_ref, 80),
        totalAreaSqft,
        marketValueMinor,
        askingPriceMinor,
        listingStatus,
        defaultServiceMinor,
        defaultCommBps,
        cleanText(body.notes, 300),
        active,
        actorUid,
        nowIso,
        nowIso
      );

      const saved = await env.DB.prepare(
        'SELECT * FROM re_properties WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(id, businessId)
        .first<RealEstatePropertyRecord>()
        .catch(() => null);

      const result = {
        ok: true,
        listings_only_notice:
          listingMode === 'SALE_LISTING_ONLY'
            ? 'Property sale entries are tracked as listings only (no conveyance or sales ledger posting).'
            : null,
        property: saved || {
          id,
          business_id: businessId,
          branch_id: branchId,
          landlord_id: landlordId,
          property_code: propertyCode,
          name,
          property_type: propertyType,
          listing_mode: listingMode,
          listing_status: listingStatus,
          market_value_minor: marketValueMinor,
          asking_price_minor: askingPriceMinor,
        },
      };

      await runBatches(env.DB, [
        stmt,
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_properties', id, result, nowIso),
      ]);
      const finalRow = await env.DB.prepare(
        'SELECT * FROM re_properties WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(id, businessId)
        .first<RealEstatePropertyRecord>()
        .catch(() => null);
      if (finalRow) result.property = finalRow;

      return jsonResponse(result, existingId ? 200 : 201);
    });

    // 4. Units & Spaces Register
    router.post('/api/v2/real-estate/units', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'units', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_properties', cleanText(body.property_id, 64), branchId, 'Property', new Set(), true);
      await assertRealEstateResourceBranch(env.DB, businessId, 're_units', cleanText(body.id, 64), branchId, 'Unit', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const propertyId = cleanText(body.property_id, 64);
      const unitName = cleanText(body.unit_name, 120);
      if (!propertyId || !unitName) {
        throw new GuardError(400, 'INVALID_UNIT', 'property_id and unit_name are required.');
      }

      const prop = await env.DB.prepare(
        'SELECT * FROM re_properties WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(propertyId, businessId)
        .first<RealEstatePropertyRecord>();
      if (!prop) throw new GuardError(404, 'PROPERTY_NOT_FOUND', 'Property not found.');

      const unitTypeRaw = String(body.unit_type || 'APARTMENT').trim().toUpperCase() as RealEstateUnitType;
      const unitType: RealEstateUnitType = VALID_UNIT_TYPES.has(unitTypeRaw)
        ? unitTypeRaw
        : 'APARTMENT';

      const defaultStatus: RealEstateOccupancyStatus =
        prop.listing_mode === 'SALE_LISTING_ONLY' ? 'LISTING_ONLY' : 'VACANT';
      const occRaw = String(body.occupancy_status || defaultStatus)
        .trim()
        .toUpperCase() as RealEstateOccupancyStatus;
      const occupancyStatus: RealEstateOccupancyStatus =
        prop.listing_mode === 'SALE_LISTING_ONLY'
          ? 'LISTING_ONLY'
          : VALID_OCCUPANCY_STATUSES.has(occRaw)
          ? occRaw
          : defaultStatus;

      const existingId = cleanText(body.id, 64);
      const id = existingId || nextId('reunit');
      const unitCode = cleanText(body.unit_code, 32) || genCode('UNT');
      const areaSqft = Math.max(0, Math.trunc(Number(body.area_sqft || 0)));
      const bedrooms = Math.max(0, Math.trunc(Number(body.bedrooms || 0)));
      const monthlyRentMinor = Math.max(0, Math.trunc(Number(body.monthly_rent_minor || 0)));
      const serviceChargeMinor = Math.max(
        0,
        Math.trunc(Number(body.service_charge_minor ?? prop.default_service_charge_minor ?? 0))
      );
      const depositRequiredMinor = Math.max(0, Math.trunc(Number(body.deposit_required_minor || 0)));
      const valuationMinor = Math.max(0, Math.trunc(Number(body.valuation_minor || 0)));
      const listingPriceMinor = Math.max(0, Math.trunc(Number(body.listing_price_minor || 0)));
      const active = body.active === undefined ? 1 : body.active ? 1 : 0;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      if (existingId) {
        const cur = await env.DB.prepare(
          'SELECT id FROM re_units WHERE id = ? AND business_id = ? LIMIT 1'
        )
          .bind(existingId, businessId)
          .first<{ id: string }>();
        if (!cur) throw new GuardError(404, 'UNIT_NOT_FOUND', 'Unit not found.');
      }

      const stmt = env.DB.prepare(
        `INSERT INTO re_units (
          id, business_id, branch_id, property_id, unit_code, unit_name, unit_type,
          floor_label, area_sqft, bedrooms, occupancy_status,
          monthly_rent_minor, service_charge_minor, deposit_required_minor,
          valuation_minor, listing_price_minor, meter_water_no, meter_power_no,
          notes, active, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          unit_name = excluded.unit_name,
          unit_type = excluded.unit_type,
          floor_label = excluded.floor_label,
          area_sqft = excluded.area_sqft,
          bedrooms = excluded.bedrooms,
          occupancy_status = excluded.occupancy_status,
          monthly_rent_minor = excluded.monthly_rent_minor,
          service_charge_minor = excluded.service_charge_minor,
          deposit_required_minor = excluded.deposit_required_minor,
          valuation_minor = excluded.valuation_minor,
          listing_price_minor = excluded.listing_price_minor,
          meter_water_no = excluded.meter_water_no,
          meter_power_no = excluded.meter_power_no,
          notes = excluded.notes,
          active = excluded.active,
          updated_at = excluded.updated_at`
      ).bind(
        id,
        businessId,
        branchId,
        propertyId,
        unitCode,
        unitName,
        unitType,
        cleanText(body.floor_label, 40),
        areaSqft,
        bedrooms,
        occupancyStatus,
        monthlyRentMinor,
        serviceChargeMinor,
        depositRequiredMinor,
        valuationMinor,
        listingPriceMinor,
        cleanText(body.meter_water_no, 48),
        cleanText(body.meter_power_no, 48),
        cleanText(body.notes, 300),
        active,
        actorUid,
        nowIso,
        nowIso
      );

      const unitObj: Partial<RealEstateUnitRecord> = {
        id,
        business_id: businessId,
        branch_id: branchId,
        property_id: propertyId,
        unit_code: unitCode,
        unit_name: unitName,
        unit_type: unitType,
        occupancy_status: occupancyStatus,
        monthly_rent_minor: monthlyRentMinor,
        service_charge_minor: serviceChargeMinor,
        deposit_required_minor: depositRequiredMinor,
        valuation_minor: valuationMinor,
        listing_price_minor: listingPriceMinor,
      };
      const result = { ok: true, unit: unitObj };
      await runBatches(env.DB, [
        stmt,
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_units', id, result, nowIso),
      ]);
      const fullUnit = await env.DB.prepare(
        'SELECT * FROM re_units WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(id, businessId)
        .first<RealEstateUnitRecord>()
        .catch(() => null);
      if (fullUnit) result.unit = fullUnit;

      return jsonResponse(result, existingId ? 200 : 201);
    });

    // 5. Tenants Directory CRUD
    router.post('/api/v2/real-estate/tenants', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'tenants', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_tenants', cleanText(body.id, 64), branchId, 'Tenant', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const fullName = cleanText(body.full_name, 120);
      if (!fullName) throw new GuardError(400, 'INVALID_TENANT', 'Tenant full_name is required.');

      const existingId = cleanText(body.id, 64);
      const id = existingId || nextId('reten');
      const tenantCode = cleanText(body.tenant_code, 32) || genCode('TEN');
      const active = body.active === undefined ? 1 : body.active ? 1 : 0;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      if (existingId) {
        const cur = await env.DB.prepare(
          'SELECT id FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1'
        )
          .bind(existingId, businessId)
          .first<{ id: string }>();
        if (!cur) throw new GuardError(404, 'TENANT_NOT_FOUND', 'Tenant not found.');
      }

      const stmt = env.DB.prepare(
        `INSERT INTO re_tenants (
          id, business_id, branch_id, tenant_code, full_name, phone, email,
          national_id_ref, kra_pin, emergency_contact, notes, active, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          full_name = excluded.full_name,
          phone = excluded.phone,
          email = excluded.email,
          national_id_ref = excluded.national_id_ref,
          kra_pin = excluded.kra_pin,
          emergency_contact = excluded.emergency_contact,
          notes = excluded.notes,
          active = excluded.active,
          updated_at = excluded.updated_at`
      ).bind(
        id,
        businessId,
        branchId,
        tenantCode,
        fullName,
        cleanText(body.phone, 32),
        cleanText(body.email, 120),
        cleanText(body.national_id_ref, 40),
        cleanText(body.kra_pin, 32),
        cleanText(body.emergency_contact, 120),
        cleanText(body.notes, 300),
        active,
        actorUid,
        nowIso,
        nowIso
      );

      const result = {
        ok: true,
        tenant: {
          id,
          business_id: businessId,
          branch_id: branchId,
          tenant_code: tenantCode,
          full_name: fullName,
          phone: cleanText(body.phone, 32),
          email: cleanText(body.email, 120),
        },
      };
      await runBatches(env.DB, [
        stmt,
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_tenants', id, result, nowIso),
      ]);
      return jsonResponse(result, existingId ? 200 : 201);
    });

    // 6. Lease Agreements (Create / Activate; blocks SALE_LISTING_ONLY units)
    router.post('/api/v2/real-estate/leases', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'leases', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_units', cleanText(body.unit_id, 64), branchId, 'Unit', new Set(), true);
      await assertRealEstateResourceBranch(env.DB, businessId, 're_tenants', cleanText(body.tenant_id, 64), branchId, 'Tenant', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const unitId = cleanText(body.unit_id, 64);
      const tenantId = cleanText(body.tenant_id, 64);
      const startDate = cleanText(body.start_date, 10);
      const endDate = cleanText(body.end_date, 10);
      if (!unitId || !tenantId || !startDate || !endDate) {
        throw new GuardError(
          400,
          'INVALID_LEASE',
          'unit_id, tenant_id, start_date, and end_date are required.'
        );
      }
      if (endDate < startDate) {
        throw new GuardError(400, 'INVALID_LEASE_DATES', 'end_date cannot be earlier than start_date.');
      }

      const [unit, tenant] = await Promise.all([
        env.DB.prepare('SELECT * FROM re_units WHERE id = ? AND business_id = ? LIMIT 1')
          .bind(unitId, businessId)
          .first<RealEstateUnitRecord>(),
        env.DB.prepare('SELECT * FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1')
          .bind(tenantId, businessId)
          .first<RealEstateTenantRecord>(),
      ]);
      if (!unit) throw new GuardError(404, 'UNIT_NOT_FOUND', 'Unit not found.');
      if (!tenant) throw new GuardError(404, 'TENANT_NOT_FOUND', 'Tenant not found.');

      const prop = await env.DB.prepare(
        'SELECT * FROM re_properties WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(unit.property_id, businessId)
        .first<RealEstatePropertyRecord>();
      if (!prop) throw new GuardError(404, 'PROPERTY_NOT_FOUND', 'Property not found.');

      if (prop.listing_mode === 'SALE_LISTING_ONLY' || unit.occupancy_status === 'LISTING_ONLY') {
        throw new GuardError(
          400,
          'LISTING_ONLY_NO_LEASE',
          'Sale-listing-only properties and units cannot be leased or billed.'
        );
      }

      const activeOnUnit = await env.DB.prepare(
        `SELECT id, lease_no FROM re_leases
         WHERE business_id = ? AND branch_id = ? AND unit_id = ? AND status = 'ACTIVE'
         LIMIT 1`
      )
        .bind(businessId, branchId, unitId)
        .first<{ id: string; lease_no: string }>();
      if (activeOnUnit) {
        throw new GuardError(
          409,
          'UNIT_ALREADY_LEASED',
          `Unit already has an active lease (${activeOnUnit.lease_no}).`
        );
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const leaseId = nextId('rel');
      const leaseNo = cleanText(body.lease_no, 32) || genCode('LSE');
      const billingDay = Math.max(1, Math.min(28, Math.trunc(Number(body.billing_day || 1))));
      const monthlyRentMinor = Math.max(
        0,
        Math.trunc(Number(body.monthly_rent_minor ?? unit.monthly_rent_minor ?? 0))
      );
      const serviceChargeMinor = Math.max(
        0,
        Math.trunc(Number(body.service_charge_minor ?? unit.service_charge_minor ?? 0))
      );
      const depositRequiredMinor = Math.max(
        0,
        Math.trunc(Number(body.deposit_required_minor ?? unit.deposit_required_minor ?? 0))
      );
      const initialDepositMinor = Math.max(
        0,
        Math.trunc(Number(body.initial_deposit_paid_minor || 0))
      );
      const taxTyCd = (cleanText(body.tax_ty_cd, 4) || 'D').toUpperCase();
      const escalationBps = Math.max(0, Math.trunc(Number(body.escalation_pct_bps || 0)));

      await ensureRealEstateCoaAccounts(env.DB, businessId);
      const policyRules = await loadRealEstatePolicyRules(env.DB, businessId, branchId);
      const policy = resolveEffectiveRealEstatePolicy(policyRules, businessId, branchId, startDate);

      const statements: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO re_leases (
            id, business_id, branch_id, lease_no, property_id, unit_id, tenant_id,
            start_date, end_date, billing_day, monthly_rent_minor, service_charge_minor,
            deposit_required_minor, deposit_held_minor, tax_ty_cd, escalation_pct_bps,
            last_billed_period_ym, status, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'ACTIVE', ?, ?, ?, ?, ?)`
        ).bind(
          leaseId,
          businessId,
          branchId,
          leaseNo,
          prop.id,
          unit.id,
          tenant.id,
          startDate,
          endDate,
          billingDay,
          monthlyRentMinor,
          serviceChargeMinor,
          depositRequiredMinor,
          initialDepositMinor,
          taxTyCd,
          escalationBps,
          cleanText(body.notes, 300),
          idemKey,
          actorUid,
          nowIso,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE re_units
           SET occupancy_status = 'OCCUPIED', updated_at = ?
           WHERE id = ? AND business_id = ?`
        ).bind(nowIso, unit.id, businessId),
      ];

      let depositJournalId: string | null = null;
      if (initialDepositMinor > 0) {
        const moveId = nextId('redep');
        const payMethod = parsePaymentMethod(body.deposit_payment_method, 'mpesa');
        const jId = makeJournalId(`redep_${moveId}`);
        const jInput = buildDepositHoldJournalInput({
          journal_id: jId,
          business_id: businessId,
          branch_id: branchId,
          movement_id: moveId,
          lease_no: leaseNo,
          tenant_name: tenant.full_name,
          entry_date: startDate,
          amount_minor: initialDepositMinor,
          payment_method: payMethod,
          deposit_account_code: policy.deposit_liability_account_code,
          created_by: actorUid,
        });
        if (jInput) {
          const { statements: jStmts } = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `j_${idemKey}_dep`
          );
          statements.push(...jStmts);
          depositJournalId = jId;
        }
        statements.push(
          env.DB.prepare(
            `INSERT INTO re_deposit_movements (
              id, business_id, branch_id, lease_id, tenant_id, movement_type,
              amount_minor, payment_method, reference, invoice_id, entry_date,
              journal_id, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, 'HOLD', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`
          ).bind(
            moveId,
            businessId,
            branchId,
            leaseId,
            tenant.id,
            initialDepositMinor,
            payMethod,
            cleanText(body.deposit_reference, 80),
            startDate,
            depositJournalId,
            'Initial security deposit held on lease activation',
            `${idemKey}_dep`,
            actorUid,
            nowIso
          )
        );
      }

      const result = {
        ok: true,
        lease_id: leaseId,
        lease_no: leaseNo,
        deposit_held_minor: initialDepositMinor,
        deposit_journal_id: depositJournalId,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_leases', leaseId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        actorUid,
        actorRole: ctx.role,
        eventType: 'real_estate.lease.create',
        entityType: 're_leases',
        entityId: leaseId,
        payload: {
          lease_no: leaseNo,
          unit_id: unit.id,
          unit_name: unit.unit_name,
          tenant_id: tenant.id,
          tenant_name: tenant.full_name,
        },
        createdAt: nowIso,
      });
      return jsonResponse(result, 201);
    });

    // 7. Terminate Lease (frees unit to VACANT)
    router.post('/api/v2/real-estate/leases/:id/terminate', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'lease-terminate', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_leases', params.id, branchId, 'Lease', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const lease = await env.DB.prepare(
        'SELECT * FROM re_leases WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(params.id, businessId)
        .first<RealEstateLeaseRecord>();
      if (!lease) throw new GuardError(404, 'LEASE_NOT_FOUND', 'Lease not found.');

      const nowIso = new Date().toISOString();
      const targetStatus =
        String(body.status || 'TERMINATED').toUpperCase() === 'EXPIRED' ? 'EXPIRED' : 'TERMINATED';
      const result = { ok: true, lease_id: lease.id, status: targetStatus };

      await runBatches(env.DB, [
        env.DB.prepare(
          'UPDATE re_leases SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?'
        ).bind(targetStatus, nowIso, lease.id, businessId),
        env.DB.prepare(
          `UPDATE re_units SET occupancy_status = 'VACANT', updated_at = ?
           WHERE id = ? AND business_id = ? AND occupancy_status = 'OCCUPIED'`
        ).bind(nowIso, lease.unit_id, businessId),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_leases', lease.id, result, nowIso),
      ]);
      return jsonResponse(result);
    });

    // 8. Tenant Security Deposit Liability Movements (2310): Hold, Apply to Invoice/Damage, Refund
    router.post('/api/v2/real-estate/deposits', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'deposits', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_leases', cleanText(body.lease_id, 64), branchId, 'Lease', new Set(), true);
      await assertRealEstateResourceBranch(env.DB, businessId, 're_invoices', cleanText(body.invoice_id, 64), branchId, 'Invoice', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const leaseId = cleanText(body.lease_id, 64);
      const movementType = String(body.movement_type || 'HOLD').trim().toUpperCase();
      const amountMinor = Math.trunc(Number(body.amount_minor || 0));
      if (
        !leaseId ||
        amountMinor <= 0 ||
        !['HOLD', 'APPLY_TO_INVOICE', 'APPLY_TO_DAMAGE', 'REFUND'].includes(movementType)
      ) {
        throw new GuardError(
          400,
          'INVALID_DEPOSIT_MOVEMENT',
          'lease_id, valid movement_type, and positive amount_minor are required.'
        );
      }

      const lease = await env.DB.prepare(
        'SELECT * FROM re_leases WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(leaseId, businessId)
        .first<RealEstateLeaseRecord>();
      if (!lease) throw new GuardError(404, 'LEASE_NOT_FOUND', 'Lease not found.');

      const tenant = await env.DB.prepare(
        'SELECT * FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(lease.tenant_id, businessId)
        .first<RealEstateTenantRecord>();
      const tenantName = tenant?.full_name || lease.tenant_id;

      if (movementType !== 'HOLD' && lease.deposit_held_minor < amountMinor) {
        throw new GuardError(
          400,
          'INSUFFICIENT_DEPOSIT_HELD',
          `Cannot ${movementType} ${amountMinor} minor: only ${lease.deposit_held_minor} minor is held on lease ${lease.lease_no}.`
        );
      }

      const entryDate = (cleanText(body.entry_date, 10) || todayIsoDate()).slice(0, 10);
      const payMethod = parsePaymentMethod(body.payment_method, 'mpesa');
      const invoiceId = cleanText(body.invoice_id, 64);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const moveId = nextId('redep');

      await ensureRealEstateCoaAccounts(env.DB, businessId);
      const policyRules = await loadRealEstatePolicyRules(env.DB, businessId, branchId);
      const policy = resolveEffectiveRealEstatePolicy(policyRules, businessId, branchId, entryDate);

      const statements: D1Statement[] = [];
      let journalInput = null;
      const journalId = makeJournalId(`redep_${moveId}`);

      if (movementType === 'HOLD') {
        journalInput = buildDepositHoldJournalInput({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          movement_id: moveId,
          lease_no: lease.lease_no,
          tenant_name: tenantName,
          entry_date: entryDate,
          amount_minor: amountMinor,
          payment_method: payMethod,
          deposit_account_code: policy.deposit_liability_account_code,
          created_by: actorUid,
        });
      } else if (movementType === 'REFUND') {
        journalInput = buildDepositRefundJournalInput({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          movement_id: moveId,
          lease_no: lease.lease_no,
          tenant_name: tenantName,
          entry_date: entryDate,
          amount_minor: amountMinor,
          payment_method: payMethod,
          deposit_account_code: policy.deposit_liability_account_code,
          created_by: actorUid,
        });
      } else {
        if (movementType === 'APPLY_TO_INVOICE') {
          if (!invoiceId) {
            throw new GuardError(400, 'INVOICE_REQUIRED', 'invoice_id is required when applying deposit to invoice.');
          }
          const inv = await env.DB.prepare(
            'SELECT * FROM re_invoices WHERE id = ? AND business_id = ? AND lease_id = ? LIMIT 1'
          )
            .bind(invoiceId, businessId, lease.id)
            .first<RealEstateInvoiceRecord>();
          if (!inv) throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Lease invoice not found.');
          if (inv.balance_minor < amountMinor) {
            throw new GuardError(400, 'EXCEEDS_INVOICE_BALANCE', 'Amount exceeds invoice balance.');
          }
          const newPaid = inv.paid_minor + amountMinor;
          const newBal = Math.max(0, inv.total_minor - newPaid);
          const nextStatus = newBal === 0 ? 'PAID' : 'PARTIAL';
          statements.push(
            env.DB.prepare(
              `UPDATE re_invoices
               SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
               WHERE id = ? AND business_id = ?`
            ).bind(newPaid, newBal, nextStatus, nowIso, inv.id, businessId)
          );
        }
        journalInput = buildDepositApplyJournalInput({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          movement_id: moveId,
          lease_no: lease.lease_no,
          tenant_name: tenantName,
          entry_date: entryDate,
          amount_minor: amountMinor,
          apply_target: movementType === 'APPLY_TO_INVOICE' ? 'INVOICE' : 'DAMAGE',
          deposit_account_code: policy.deposit_liability_account_code,
          created_by: actorUid,
        });
      }

      if (journalInput) {
        const { statements: jStmts } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          journalInput,
          `j_${idemKey}`
        );
        statements.push(...jStmts);
      }

      const newDepositHeld =
        movementType === 'HOLD'
          ? lease.deposit_held_minor + amountMinor
          : lease.deposit_held_minor - amountMinor;

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_deposit_movements (
            id, business_id, branch_id, lease_id, tenant_id, movement_type,
            amount_minor, payment_method, reference, invoice_id, entry_date,
            journal_id, notes, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          moveId,
          businessId,
          branchId,
          lease.id,
          lease.tenant_id,
          movementType,
          amountMinor,
          payMethod,
          cleanText(body.reference, 80),
          invoiceId,
          entryDate,
          journalInput ? journalId : null,
          cleanText(body.notes, 300),
          idemKey,
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          'UPDATE re_leases SET deposit_held_minor = ?, updated_at = ? WHERE id = ? AND business_id = ?'
        ).bind(newDepositHeld, nowIso, lease.id, businessId)
      );

      const result = {
        ok: true,
        movement_id: moveId,
        lease_id: lease.id,
        deposit_held_minor: newDepositHeld,
        journal_id: journalInput ? journalId : null,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_deposit_movements', moveId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    // 9. Enqueue & optionally execute automated monthly rent invoicing job via `jobs` table
    router.post('/api/v2/real-estate/jobs/rent-invoicing', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'rent-invoicing', requireIdempotencyKey(request, body));
      await assertRealEstateResourceBranch(env.DB, businessId, 're_leases', cleanText(body.lease_id, 64), branchId, 'Lease', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const issueDate = (cleanText(body.issue_date, 10) || todayIsoDate()).slice(0, 10);
      const periodYm = (cleanText(body.period_ym, 7) || periodYmFromDate(issueDate)).slice(0, 7);
      const runNow = body.run_now !== false;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      const bus = new D1JobBus(env.DB);
      const enq = await bus.enqueue({
        business_id: businessId,
        branch_id: branchId,
        type: 'real_estate_rent_invoicing',
        idempotency_key: `re_rent_job:${periodYm}:${idemKey}`,
        payload: {
          period_ym: periodYm,
          issue_date: issueDate,
          respect_billing_day: Boolean(body.respect_billing_day),
          lease_id: cleanText(body.lease_id, 64),
          actor_uid: actorUid,
        },
        run_at: nowIso,
      });

      let runSummary: Awaited<ReturnType<typeof runRealEstateMonthlyRentInvoicing>> | null = null;
      if (runNow && enq.job.status !== 'completed') {
        runSummary = await runRealEstateMonthlyRentInvoicing(env.DB, {
          businessId,
          branchId,
          periodYm,
          issueDate,
          leaseId: cleanText(body.lease_id, 64) || undefined,
          respectBillingDay: Boolean(body.respect_billing_day),
          source: 'JOB_AUTO',
          actorUid: `job:real_estate_rent_invoicing:${actorUid}`,
          nowIso,
        });
        await bus.markCompleted({
          job: enq.job,
          output: {
            handler: 'real_estate_rent_invoicing',
            ...runSummary,
            status: 'COMPLETED',
            processed_at: nowIso,
          },
          nowIso,
        });
      }

      const result = {
        ok: true,
        job_id: enq.job.id,
        job_status: runNow ? 'completed' : enq.job.status,
        deduplicated: enq.deduplicated,
        summary: runSummary,
      };
      await runBatches(env.DB, [
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'jobs', enq.job.id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 10. Manual Rent / Charge Invoice
    router.post('/api/v2/real-estate/invoices', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'invoices', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_leases', cleanText(body.lease_id, 64), branchId, 'Lease', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const leaseId = cleanText(body.lease_id, 64);
      if (!leaseId) throw new GuardError(400, 'INVALID_INVOICE', 'lease_id is required.');

      const lease = await env.DB.prepare(
        'SELECT * FROM re_leases WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(leaseId, businessId)
        .first<RealEstateLeaseRecord>();
      if (!lease) throw new GuardError(404, 'LEASE_NOT_FOUND', 'Lease not found.');

      const [unit, tenant, taxRules, policyRules] = await Promise.all([
        env.DB.prepare('SELECT * FROM re_units WHERE id = ? AND business_id = ? LIMIT 1')
          .bind(lease.unit_id, businessId)
          .first<RealEstateUnitRecord>(),
        env.DB.prepare('SELECT * FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1')
          .bind(lease.tenant_id, businessId)
          .first<RealEstateTenantRecord>(),
        loadTaxRateRules(env.DB),
        loadRealEstatePolicyRules(env.DB, businessId, branchId),
      ]);

      const issueDate = (cleanText(body.issue_date, 10) || todayIsoDate()).slice(0, 10);
      const periodYm = (cleanText(body.period_ym, 7) || periodYmFromDate(issueDate)).slice(0, 7);
      const dueDate = (cleanText(body.due_date, 10) || issueDate).slice(0, 10);
      const rentMinor = Math.max(0, Math.trunc(Number(body.rent_minor ?? lease.monthly_rent_minor ?? 0)));
      const serviceMinor = Math.max(
        0,
        Math.trunc(Number(body.service_charge_minor ?? lease.service_charge_minor ?? 0))
      );
      const utilityMinor = Math.max(0, Math.trunc(Number(body.utility_minor || 0)));
      const policy = resolveEffectiveRealEstatePolicy(policyRules, businessId, branchId, issueDate);
      const taxCode = (cleanText(body.tax_ty_cd, 4) || lease.tax_ty_cd || policy.rental_vat_tax_ty_cd || 'D').toUpperCase();
      const taxRule = resolveEffectiveTaxRule(taxRules, taxCode, issueDate);
      const taxRateBps = taxRule ? Math.max(0, Math.trunc(taxRule.rate_bps)) : 0;
      const taxMinor =
        taxRateBps > 0
          ? computeLineTaxMinor({
              qty: 1,
              unitPriceMinor: rentMinor + serviceMinor + utilityMinor,
              rateBps: taxRateBps,
              taxInclusive: false,
            }).taxMinor
          : 0;
      const totalMinor = rentMinor + serviceMinor + utilityMinor + taxMinor;
      if (totalMinor <= 0) {
        throw new GuardError(400, 'ZERO_INVOICE', 'Invoice total must be greater than zero.');
      }

      await ensureRealEstateCoaAccounts(env.DB, businessId);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const invoiceId = nextId('reinv');
      const invoiceNo = cleanText(body.invoice_no, 32) || genCode('RINV');
      const journalId = makeJournalId(`reinv_${invoiceId}`);

      const jInput = buildRentInvoiceJournalInput({
        journal_id: journalId,
        business_id: businessId,
        branch_id: branchId,
        invoice_id: invoiceId,
        invoice_no: invoiceNo,
        tenant_name: tenant?.full_name || lease.tenant_id,
        unit_name: unit?.unit_name || lease.unit_id,
        period_ym: periodYm,
        entry_date: issueDate,
        rent_minor: rentMinor,
        service_charge_minor: serviceMinor,
        utility_minor: utilityMinor,
        tax_minor: taxMinor,
        created_by: actorUid,
      });

      const statements: D1Statement[] = [];
      if (jInput) {
        const { statements: jStmts } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `j_${idemKey}`
        );
        statements.push(...jStmts);
      }

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_invoices (
            id, business_id, branch_id, invoice_no, property_id, unit_id, lease_id, tenant_id,
            period_ym, issue_date, due_date, invoice_kind, source,
            rent_minor, service_charge_minor, utility_minor, tax_minor, total_minor,
            paid_minor, balance_minor, status, journal_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RENT', 'MANUAL', ?, ?, ?, ?, ?, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
        ).bind(
          invoiceId,
          businessId,
          branchId,
          invoiceNo,
          lease.property_id,
          lease.unit_id,
          lease.id,
          lease.tenant_id,
          periodYm,
          issueDate,
          dueDate,
          rentMinor,
          serviceMinor,
          utilityMinor,
          taxMinor,
          totalMinor,
          totalMinor,
          jInput ? journalId : null,
          cleanText(body.notes, 300),
          idemKey,
          actorUid,
          nowIso,
          nowIso
        )
      );

      const result = {
        ok: true,
        invoice_id: invoiceId,
        invoice_no: invoiceNo,
        total_minor: totalMinor,
        journal_id: jInput ? journalId : null,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_invoices', invoiceId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    // 11. Collect Rent / Invoice Payment
    router.post('/api/v2/real-estate/payments', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'payments', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_invoices', cleanText(body.invoice_id, 64), branchId, 'Invoice', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const invoiceId = cleanText(body.invoice_id, 64);
      const amountMinor = Math.trunc(Number(body.amount_minor || 0));
      if (!invoiceId || amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_PAYMENT', 'invoice_id and positive amount_minor are required.');
      }

      const inv = await env.DB.prepare(
        'SELECT * FROM re_invoices WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(invoiceId, businessId)
        .first<RealEstateInvoiceRecord>();
      if (!inv) throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
      if (inv.status === 'VOID' || inv.balance_minor <= 0) {
        throw new GuardError(409, 'INVOICE_NOT_PAYABLE', 'Invoice is already settled or void.');
      }
      if (amountMinor > inv.balance_minor) {
        throw new GuardError(
          400,
          'OVERPAYMENT_NOT_ALLOWED',
          `Payment (${amountMinor}) exceeds remaining invoice balance (${inv.balance_minor}).`
        );
      }

      const tenant = await env.DB.prepare(
        'SELECT full_name FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(inv.tenant_id, businessId)
        .first<{ full_name: string }>();

      const payDate = (cleanText(body.payment_date, 10) || todayIsoDate()).slice(0, 10);
      const payMethod = parsePaymentMethod(body.payment_method, 'mpesa');
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const payId = nextId('repay');
      const receiptNo = genCode('RRCP');
      const journalId = makeJournalId(`repay_${payId}`);

      await ensureRealEstateCoaAccounts(env.DB, businessId);
      const jInput = buildRentPaymentJournalInput({
        journal_id: journalId,
        business_id: businessId,
        branch_id: branchId,
        payment_id: payId,
        receipt_no: receiptNo,
        invoice_no: inv.invoice_no,
        tenant_name: tenant?.full_name || inv.tenant_id,
        entry_date: payDate,
        amount_minor: amountMinor,
        payment_method: payMethod,
        created_by: actorUid,
      });

      const statements: D1Statement[] = [];
      if (jInput) {
        const { statements: jStmts } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `j_${idemKey}`
        );
        statements.push(...jStmts);
      }

      const newPaid = inv.paid_minor + amountMinor;
      const newBal = Math.max(0, inv.total_minor - newPaid);
      const newStatus = newBal === 0 ? 'PAID' : 'PARTIAL';

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_payments (
            id, business_id, branch_id, receipt_no, invoice_id, lease_id, tenant_id,
            payment_date, amount_minor, payment_method, payment_reference,
            journal_id, notes, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          payId,
          businessId,
          branchId,
          receiptNo,
          inv.id,
          inv.lease_id,
          inv.tenant_id,
          payDate,
          amountMinor,
          payMethod,
          cleanText(body.payment_reference, 80),
          jInput ? journalId : null,
          cleanText(body.notes, 300),
          idemKey,
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE re_invoices
           SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
           WHERE id = ? AND business_id = ?`
        ).bind(newPaid, newBal, newStatus, nowIso, inv.id, businessId)
      );

      const result = {
        ok: true,
        payment_id: payId,
        receipt_no: receiptNo,
        invoice_id: inv.id,
        balance_minor: newBal,
        invoice_status: newStatus,
        journal_id: jInput ? journalId : null,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_payments', payId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    // 12. Utility Meter Readings & Billing
    router.post('/api/v2/real-estate/meters', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'meters', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_units', cleanText(body.unit_id, 64), branchId, 'Unit', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const unitId = cleanText(body.unit_id, 64);
      if (!unitId) throw new GuardError(400, 'INVALID_METER', 'unit_id is required.');

      const unit = await env.DB.prepare(
        'SELECT * FROM re_units WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(unitId, businessId)
        .first<RealEstateUnitRecord>();
      if (!unit) throw new GuardError(404, 'UNIT_NOT_FOUND', 'Unit not found.');

      const utilRaw = String(body.utility_type || 'WATER').trim().toUpperCase() as RealEstateUtilityType;
      const utilityType: RealEstateUtilityType = VALID_UTILITY_TYPES.has(utilRaw)
        ? utilRaw
        : 'WATER';
      const readingDate = (cleanText(body.reading_date, 10) || todayIsoDate()).slice(0, 10);
      const periodYm = (cleanText(body.period_ym, 7) || periodYmFromDate(readingDate)).slice(0, 7);

      const [policyRules, activeLease] = await Promise.all([
        loadRealEstatePolicyRules(env.DB, businessId, branchId),
        env.DB.prepare(
          `SELECT * FROM re_leases
           WHERE business_id = ? AND branch_id = ? AND unit_id = ? AND status = 'ACTIVE'
           ORDER BY start_date DESC
           LIMIT 1`
        )
          .bind(businessId, branchId, unit.id)
          .first<RealEstateLeaseRecord>(),
      ]);

      const policy = resolveEffectiveRealEstatePolicy(policyRules, businessId, branchId, readingDate);
      const defaultRateMinor =
        utilityType === 'WATER'
          ? policy.water_rate_per_unit_minor
          : utilityType === 'ELECTRICITY'
          ? policy.electricity_rate_per_unit_minor
          : 0;
      const rateMinor = Math.max(
        0,
        Math.trunc(Number(body.rate_per_unit_minor ?? defaultRateMinor))
      );

      let calc;
      try {
        calc = computeMeterUtilityCharge({
          previous_reading: Number(body.previous_reading || 0),
          current_reading: Number(body.current_reading || 0),
          rate_per_unit_minor: rateMinor,
        });
      } catch (err) {
        handleDomainError(err);
      }

      const billNow = Boolean(body.bill_now);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const readingId = nextId('remtr');
      const meterNo =
        cleanText(body.meter_no, 48) ||
        (utilityType === 'WATER' ? unit.meter_water_no : utilityType === 'ELECTRICITY' ? unit.meter_power_no : null);

      const statements: D1Statement[] = [];
      let billedInvoiceId: string | null = null;
      let journalId: string | null = null;
      let status: 'RECORDED' | 'BILLED' = 'RECORDED';

      if (billNow && calc.total_charge_minor > 0) {
        if (!activeLease) {
          throw new GuardError(
            400,
            'NO_ACTIVE_LEASE',
            'Cannot bill meter reading directly without an active lease on this unit.'
          );
        }
        const tenant = await env.DB.prepare(
          'SELECT full_name FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1'
        )
          .bind(activeLease.tenant_id, businessId)
          .first<{ full_name: string }>();

        await ensureRealEstateCoaAccounts(env.DB, businessId);
        billedInvoiceId = nextId('reinv');
        const invoiceNo = genCode('UTIL');
        journalId = makeJournalId(`reutil_${readingId}`);
        const jInput = buildRentInvoiceJournalInput({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          invoice_id: billedInvoiceId,
          invoice_no: invoiceNo,
          tenant_name: tenant?.full_name || activeLease.tenant_id,
          unit_name: unit.unit_name,
          period_ym: periodYm,
          entry_date: readingDate,
          rent_minor: 0,
          service_charge_minor: 0,
          utility_minor: calc.total_charge_minor,
          tax_minor: 0,
          source_type: 'REAL_ESTATE_UTILITY_BILLING',
          created_by: actorUid,
        });
        if (jInput) {
          const { statements: jStmts } = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `j_${idemKey}`
          );
          statements.push(...jStmts);
        }
        statements.push(
          env.DB.prepare(
            `INSERT INTO re_invoices (
              id, business_id, branch_id, invoice_no, property_id, unit_id, lease_id, tenant_id,
              period_ym, issue_date, due_date, invoice_kind, source,
              rent_minor, service_charge_minor, utility_minor, tax_minor, total_minor,
              paid_minor, balance_minor, status, journal_id, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UTILITY', 'UTILITY', 0, 0, ?, 0, ?, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
          ).bind(
            billedInvoiceId,
            businessId,
            branchId,
            invoiceNo,
            unit.property_id,
            unit.id,
            activeLease.id,
            activeLease.tenant_id,
            periodYm,
            readingDate,
            readingDate,
            calc.total_charge_minor,
            calc.total_charge_minor,
            calc.total_charge_minor,
            journalId,
            `${utilityType} utility (${calc.consumption_units} units @ ${rateMinor} minor)`,
            `${idemKey}_inv`,
            actorUid,
            nowIso,
            nowIso
          )
        );
        status = 'BILLED';
      }

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_meter_readings (
            id, business_id, branch_id, property_id, unit_id, lease_id, utility_type,
            meter_no, period_ym, reading_date, previous_reading, current_reading,
            consumption_units, rate_per_unit_minor, total_charge_minor,
            status, invoice_id, journal_id, notes, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          readingId,
          businessId,
          branchId,
          unit.property_id,
          unit.id,
          activeLease?.id ?? null,
          utilityType,
          meterNo,
          periodYm,
          readingDate,
          Math.max(0, Math.round(Number(body.previous_reading || 0))),
          Math.max(0, Math.round(Number(body.current_reading || 0))),
          calc.consumption_units,
          rateMinor,
          calc.total_charge_minor,
          status,
          billedInvoiceId,
          journalId,
          cleanText(body.notes, 300),
          idemKey,
          actorUid,
          nowIso
        )
      );

      const result = {
        ok: true,
        reading_id: readingId,
        consumption_units: calc.consumption_units,
        total_charge_minor: calc.total_charge_minor,
        status,
        invoice_id: billedInvoiceId,
        journal_id: journalId,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_meter_readings', readingId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/real-estate/meters/:id/bill', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'meter-bill', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_meter_readings', params.id, branchId, 'Meter reading', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const reading = await env.DB.prepare(
        'SELECT * FROM re_meter_readings WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(params.id, businessId)
        .first<RealEstateMeterReadingRecord>();
      if (!reading) throw new GuardError(404, 'METER_READING_NOT_FOUND', 'Meter reading not found.');
      if (reading.status === 'BILLED') {
        throw new GuardError(409, 'ALREADY_BILLED', 'Meter reading has already been billed.');
      }
      if (reading.total_charge_minor <= 0) {
        throw new GuardError(400, 'ZERO_UTILITY_CHARGE', 'Utility charge must be greater than zero to bill.');
      }

      const activeLease = reading.lease_id
        ? await env.DB.prepare('SELECT * FROM re_leases WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1')
            .bind(reading.lease_id, businessId, branchId)
            .first<RealEstateLeaseRecord>()
        : await env.DB.prepare(
            `SELECT * FROM re_leases WHERE business_id = ? AND branch_id = ? AND unit_id = ? AND status = 'ACTIVE' LIMIT 1`
          )
            .bind(businessId, branchId, reading.unit_id)
            .first<RealEstateLeaseRecord>();
      if (!activeLease) {
        throw new GuardError(400, 'NO_ACTIVE_LEASE', 'No active lease found on unit to bill utility reading.');
      }

      const [unit, tenant] = await Promise.all([
        env.DB.prepare('SELECT unit_name FROM re_units WHERE id = ? AND business_id = ? LIMIT 1')
          .bind(reading.unit_id, businessId)
          .first<{ unit_name: string }>(),
        env.DB.prepare('SELECT full_name FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1')
          .bind(activeLease.tenant_id, businessId)
          .first<{ full_name: string }>(),
      ]);

      await ensureRealEstateCoaAccounts(env.DB, businessId);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const issueDate = (cleanText(body.issue_date, 10) || todayIsoDate()).slice(0, 10);
      const invoiceId = nextId('reinv');
      const invoiceNo = genCode('UTIL');
      const journalId = makeJournalId(`reutil_${reading.id}`);

      const jInput = buildRentInvoiceJournalInput({
        journal_id: journalId,
        business_id: businessId,
        branch_id: branchId,
        invoice_id: invoiceId,
        invoice_no: invoiceNo,
        tenant_name: tenant?.full_name || activeLease.tenant_id,
        unit_name: unit?.unit_name || reading.unit_id,
        period_ym: reading.period_ym,
        entry_date: issueDate,
        rent_minor: 0,
        service_charge_minor: 0,
        utility_minor: reading.total_charge_minor,
        tax_minor: 0,
        source_type: 'REAL_ESTATE_UTILITY_BILLING',
        created_by: actorUid,
      });

      const statements: D1Statement[] = [];
      if (jInput) {
        const { statements: jStmts } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `j_${idemKey}`
        );
        statements.push(...jStmts);
      }

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_invoices (
            id, business_id, branch_id, invoice_no, property_id, unit_id, lease_id, tenant_id,
            period_ym, issue_date, due_date, invoice_kind, source,
            rent_minor, service_charge_minor, utility_minor, tax_minor, total_minor,
            paid_minor, balance_minor, status, journal_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UTILITY', 'UTILITY', 0, 0, ?, 0, ?, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
        ).bind(
          invoiceId,
          businessId,
          branchId,
          invoiceNo,
          reading.property_id,
          reading.unit_id,
          activeLease.id,
          activeLease.tenant_id,
          reading.period_ym,
          issueDate,
          issueDate,
          reading.total_charge_minor,
          reading.total_charge_minor,
          reading.total_charge_minor,
          jInput ? journalId : null,
          `${reading.utility_type} meter billing (${reading.consumption_units} units)`,
          `${idemKey}_inv`,
          actorUid,
          nowIso,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE re_meter_readings
           SET status = 'BILLED', invoice_id = ?, journal_id = ?, lease_id = ?
           WHERE id = ? AND business_id = ?`
        ).bind(invoiceId, jInput ? journalId : null, activeLease.id, reading.id, businessId)
      );

      const result = {
        ok: true,
        reading_id: reading.id,
        invoice_id: invoiceId,
        invoice_no: invoiceNo,
        total_charge_minor: reading.total_charge_minor,
        journal_id: jInput ? journalId : null,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_meter_readings', reading.id, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    // 13. Service Charge Pool Allocation across occupied/active-lease units
    router.post('/api/v2/real-estate/service-charges/allocate', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'service-charges', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_properties', cleanText(body.property_id, 64), branchId, 'Property', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const propertyId = cleanText(body.property_id, 64);
      const description = cleanText(body.description, 160);
      const totalPoolMinor = Math.trunc(Number(body.total_pool_minor || 0));
      if (!propertyId || !description || totalPoolMinor <= 0) {
        throw new GuardError(
          400,
          'INVALID_SERVICE_CHARGE',
          'property_id, description, and positive total_pool_minor are required.'
        );
      }

      const methodRaw = String(body.allocation_method || 'EQUAL')
        .trim()
        .toUpperCase() as ServiceChargeAllocationMethod;
      const allocMethod: ServiceChargeAllocationMethod = VALID_ALLOC_METHODS.has(methodRaw)
        ? methodRaw
        : 'EQUAL';
      const issueDate = (cleanText(body.issue_date, 10) || todayIsoDate()).slice(0, 10);
      const periodYm = (cleanText(body.period_ym, 7) || periodYmFromDate(issueDate)).slice(0, 7);

      const [prop, unitsRes, leasesRes, tenantsRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM re_properties WHERE id = ? AND business_id = ? LIMIT 1')
          .bind(propertyId, businessId)
          .first<RealEstatePropertyRecord>(),
        env.DB.prepare(
          `SELECT * FROM re_units
           WHERE business_id = ? AND branch_id = ? AND property_id = ? AND active = 1 AND occupancy_status != 'LISTING_ONLY'
           LIMIT 200`
        )
          .bind(businessId, branchId, propertyId)
          .all<RealEstateUnitRecord>(),
        env.DB.prepare(
          `SELECT * FROM re_leases
           WHERE business_id = ? AND branch_id = ? AND property_id = ? AND status = 'ACTIVE'
           LIMIT 200`
        )
          .bind(businessId, branchId, propertyId)
          .all<RealEstateLeaseRecord>(),
        env.DB.prepare('SELECT * FROM re_tenants WHERE business_id = ? AND branch_id = ? LIMIT 300')
          .bind(businessId, branchId)
          .all<RealEstateTenantRecord>(),
      ]);

      if (!prop) throw new GuardError(404, 'PROPERTY_NOT_FOUND', 'Property not found.');
      if (prop.listing_mode === 'SALE_LISTING_ONLY') {
        throw new GuardError(
          400,
          'LISTING_ONLY_NO_SERVICE_CHARGE',
          'Cannot allocate service charges to a sale-listing-only property.'
        );
      }

      const leaseByUnit = new Map((leasesRes.results || []).map((l) => [l.unit_id, l]));
      const unitsById = new Map((unitsRes.results || []).map((u) => [u.id, u]));
      const tenantsById = new Map((tenantsRes.results || []).map((t) => [t.id, t]));

      const activeTargets = (unitsRes.results || [])
        .filter((u) => leaseByUnit.has(u.id))
        .map((u) => ({
          unit_id: u.id,
          lease_id: leaseByUnit.get(u.id)!.id,
          area_sqft: u.area_sqft,
          service_charge_minor: u.service_charge_minor,
        }));

      if (activeTargets.length === 0) {
        throw new GuardError(
          400,
          'NO_ACTIVE_LEASES',
          'No active leased units in this property to allocate service charge pool.'
        );
      }

      const allocations = allocateServiceChargePoolMinor({
        total_pool_minor: totalPoolMinor,
        method: allocMethod,
        units: activeTargets,
      });

      await ensureRealEstateCoaAccounts(env.DB, businessId);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const poolId = nextId('rescp');
      const statements: D1Statement[] = [];
      const createdInvoiceIds: string[] = [];
      const invoiceBuilds: Array<{
        alloc: (typeof allocations)[number];
        lease: RealEstateLeaseRecord;
        unit: RealEstateUnitRecord;
        invoiceId: string;
        invoiceNo: string;
        journalId: string;
        jInput: ReturnType<typeof buildRentInvoiceJournalInput>;
      }> = [];

      for (const alloc of allocations) {
        if (alloc.allocated_minor <= 0 || !alloc.lease_id) continue;
        const lease = leaseByUnit.get(alloc.unit_id);
        const unit = unitsById.get(alloc.unit_id);
        if (!lease || !unit) continue;
        const tenant = tenantsById.get(lease.tenant_id);
        const invoiceId = nextId('reinv');
        const invoiceNo = genCode('SCHG');
        const journalId = makeJournalId(`resc_${poolId}_${unit.id}`);
        const jInput = buildRentInvoiceJournalInput({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          invoice_id: invoiceId,
          invoice_no: invoiceNo,
          tenant_name: tenant?.full_name || lease.tenant_id,
          unit_name: unit.unit_name,
          period_ym: periodYm,
          entry_date: issueDate,
          rent_minor: 0,
          service_charge_minor: alloc.allocated_minor,
          utility_minor: 0,
          tax_minor: 0,
          source_type: 'REAL_ESTATE_SERVICE_CHARGE',
          created_by: actorUid,
        });
        invoiceBuilds.push({ alloc, lease, unit, invoiceId, invoiceNo, journalId, jInput });
      }

      // Share the tenant COA, accounting-period and journal-idempotency reads
      // across all invoices in this service-charge allocation.
      const journalBuildInputs = invoiceBuilds.flatMap(({ jInput, unit }) =>
        jInput ? [{ journalInput: jInput, idempotencyKey: `j_${idemKey}_${unit.id}` }] : []
      );
      const builtJournals = await buildJournalStatementsForBusinessBatch(
        env.DB,
        businessId,
        journalBuildInputs
      );
      let journalIndex = 0;

      for (const build of invoiceBuilds) {
        const builtJournal = build.jInput ? builtJournals[journalIndex++] : null;
        if (builtJournal) statements.push(...builtJournal.statements);

        statements.push(
          env.DB.prepare(
            `INSERT INTO re_invoices (
              id, business_id, branch_id, invoice_no, property_id, unit_id, lease_id, tenant_id,
              period_ym, issue_date, due_date, invoice_kind, source,
              rent_minor, service_charge_minor, utility_minor, tax_minor, total_minor,
              paid_minor, balance_minor, status, journal_id, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SERVICE_CHARGE', 'SERVICE_CHARGE', 0, ?, 0, 0, ?, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
          ).bind(
            build.invoiceId,
            businessId,
            branchId,
            build.invoiceNo,
            prop.id,
            build.unit.id,
            build.lease.id,
            build.lease.tenant_id,
            periodYm,
            issueDate,
            issueDate,
            build.alloc.allocated_minor,
            build.alloc.allocated_minor,
            build.alloc.allocated_minor,
            build.jInput ? build.journalId : null,
            `${description} (${allocMethod})`,
            `${idemKey}_${build.unit.id}`,
            actorUid,
            nowIso,
            nowIso
          )
        );
        createdInvoiceIds.push(build.invoiceId);
      }

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_service_charge_pools (
            id, business_id, branch_id, property_id, period_ym, description,
            allocation_method, total_pool_minor, allocated_units_count, status,
            notes, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'BILLED', ?, ?, ?, ?)`
        ).bind(
          poolId,
          businessId,
          branchId,
          prop.id,
          periodYm,
          description,
          allocMethod,
          totalPoolMinor,
          createdInvoiceIds.length,
          cleanText(body.notes, 300),
          idemKey,
          actorUid,
          nowIso
        )
      );

      const result = {
        ok: true,
        pool_id: poolId,
        allocated_units_count: createdInvoiceIds.length,
        total_pool_minor: totalPoolMinor,
        allocations,
        invoice_ids: createdInvoiceIds,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_service_charge_pools', poolId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    // 14. Send Arrears Reminder (logs reminder + enqueues notify_sms/notify_email job via D1JobBus)
    router.post('/api/v2/real-estate/arrears/remind', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'arrears-remind', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_invoices', cleanText(body.invoice_id, 64), branchId, 'Invoice', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const invoiceId = cleanText(body.invoice_id, 64);
      if (!invoiceId) throw new GuardError(400, 'INVALID_REMINDER', 'invoice_id is required.');

      const inv = await env.DB.prepare(
        'SELECT * FROM re_invoices WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(invoiceId, businessId)
        .first<RealEstateInvoiceRecord>();
      if (!inv) throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');

      const tenant = await env.DB.prepare(
        'SELECT * FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(inv.tenant_id, businessId)
        .first<RealEstateTenantRecord>();
      if (!tenant) throw new GuardError(404, 'TENANT_NOT_FOUND', 'Tenant not found.');

      const chRaw = String(body.channel || 'SMS').trim().toUpperCase() as ArrearsReminderChannel;
      const channel: ArrearsReminderChannel = VALID_REMINDER_CHANNELS.has(chRaw) ? chRaw : 'SMS';
      const recipient =
        cleanText(body.recipient, 160) ||
        (channel === 'EMAIL' ? tenant.email || 'tenant@example.com' : tenant.phone || '0700000000');
      const balKes = (inv.balance_minor / 100).toLocaleString('en-KE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      const message =
        cleanText(body.message, 400) ||
        `Dear ${tenant.full_name}, reminder that rent invoice ${inv.invoice_no} (due ${inv.due_date}) has an outstanding balance of KES ${balKes}. Please settle promptly.`;

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      let jobId: string | null = null;
      if (channel === 'SMS' || channel === 'EMAIL') {
        const bus = new D1JobBus(env.DB);
        const enq = await bus.enqueue({
          business_id: businessId,
          branch_id: branchId,
          type: channel === 'EMAIL' ? 'notify_email' : 'notify_sms',
          idempotency_key: `re_rem:${idemKey}`,
          payload:
            channel === 'EMAIL'
              ? {
                  to: recipient,
                  subject: `Rent Arrears Reminder · ${inv.invoice_no}`,
                  body: message,
                  invoice_id: inv.id,
                }
              : {
                  phone: recipient,
                  template: 'real_estate_arrears',
                  message,
                  invoice_id: inv.id,
                },
          run_at: nowIso,
        });
        jobId = enq.job.id;
      }

      const remId = nextId('rerem');
      const result = {
        ok: true,
        reminder_id: remId,
        invoice_id: inv.id,
        channel,
        recipient,
        job_id: jobId,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO re_arrears_reminders (
            id, business_id, branch_id, invoice_id, lease_id, tenant_id,
            channel, recipient, message, balance_at_send_minor, job_id,
            idempotency_key, sent_by, sent_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          remId,
          businessId,
          branchId,
          inv.id,
          inv.lease_id,
          inv.tenant_id,
          channel,
          recipient,
          message,
          inv.balance_minor,
          jobId,
          idemKey,
          actorUid,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_arrears_reminders', remId, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 15. Maintenance Requests (Create / Update / Complete + Expense Journal 5235 + optional Tenant Recovery Invoice)
    router.post('/api/v2/real-estate/maintenance', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'maintenance', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_maintenance_requests', cleanText(body.id, 64), branchId, 'Maintenance request', new Set(), true);
      await assertRealEstateResourceBranch(env.DB, businessId, 're_properties', cleanText(body.property_id, 64), branchId, 'Property', new Set(), true);
      await assertRealEstateResourceBranch(env.DB, businessId, 're_units', cleanText(body.unit_id, 64), branchId, 'Unit', new Set(), true);
      await assertRealEstateResourceBranch(env.DB, businessId, 're_leases', cleanText(body.lease_id, 64), branchId, 'Lease', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const existingId = cleanText(body.id, 64);
      const propertyId = cleanText(body.property_id, 64);
      const title = cleanText(body.title, 160);
      if (!existingId && (!propertyId || !title)) {
        throw new GuardError(400, 'INVALID_MAINTENANCE', 'property_id and title are required.');
      }

      const existing = existingId
        ? await env.DB.prepare(
            'SELECT * FROM re_maintenance_requests WHERE id = ? AND business_id = ? LIMIT 1'
          )
            .bind(existingId, businessId)
            .first<RealEstateMaintenanceRequestRecord>()
        : null;
      if (existingId && !existing) {
        throw new GuardError(404, 'MAINTENANCE_NOT_FOUND', 'Maintenance request not found.');
      }

      const targetPropId = propertyId || existing!.property_id;
      const prop = await env.DB.prepare(
        'SELECT * FROM re_properties WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(targetPropId, businessId)
        .first<RealEstatePropertyRecord>();
      if (!prop) throw new GuardError(404, 'PROPERTY_NOT_FOUND', 'Property not found.');

      const unitId = cleanText(body.unit_id, 64) ?? existing?.unit_id ?? null;
      let leaseId = cleanText(body.lease_id, 64) ?? existing?.lease_id ?? null;
      if (!leaseId && unitId) {
        const activeLease = await env.DB.prepare(
          `SELECT id FROM re_leases WHERE business_id = ? AND branch_id = ? AND unit_id = ? AND status = 'ACTIVE' LIMIT 1`
        )
          .bind(businessId, branchId, unitId)
          .first<{ id: string }>();
        leaseId = activeLease?.id ?? null;
      }

      const catRaw = String(body.category || existing?.category || 'PLUMBING')
        .trim()
        .toUpperCase() as MaintenanceCategory;
      const category = VALID_MAINT_CATEGORIES.has(catRaw) ? catRaw : 'PLUMBING';

      const prioRaw = String(body.priority || existing?.priority || 'MEDIUM')
        .trim()
        .toUpperCase() as MaintenancePriority;
      const priority = VALID_MAINT_PRIORITIES.has(prioRaw) ? prioRaw : 'MEDIUM';

      const chargeToRaw = String(body.charge_to || existing?.charge_to || 'LANDLORD')
        .trim()
        .toUpperCase() as MaintenanceChargeTo;
      const chargeTo = VALID_MAINT_CHARGE_TO.has(chargeToRaw) ? chargeToRaw : 'LANDLORD';

      const statusRaw = String(body.status || existing?.status || 'OPEN')
        .trim()
        .toUpperCase() as MaintenanceStatus;
      const status = VALID_MAINT_STATUSES.has(statusRaw) ? statusRaw : 'OPEN';

      const payMethod = parseMaintPaymentMethod(
        body.payment_method ?? existing?.payment_method,
        'mpesa'
      );
      const reportedDate = (
        cleanText(body.reported_date, 10) ||
        existing?.reported_date ||
        todayIsoDate()
      ).slice(0, 10);
      const completedDate =
        status === 'COMPLETED'
          ? (cleanText(body.completed_date, 10) || todayIsoDate()).slice(0, 10)
          : null;
      const estMinor = Math.max(
        0,
        Math.trunc(Number(body.estimated_cost_minor ?? existing?.estimated_cost_minor ?? 0))
      );
      const actualMinor = Math.max(
        0,
        Math.trunc(Number(body.actual_cost_minor ?? existing?.actual_cost_minor ?? 0))
      );

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const reqId = existing?.id || nextId('remnt');
      const requestNo = existing?.request_no || genCode('MNT');
      const finalTitle = title || existing!.title;
      const vendorName = cleanText(body.vendor_name, 120) ?? existing?.vendor_name ?? null;

      const statements: D1Statement[] = [];
      let journalId = existing?.journal_id || null;
      let recoveryInvoiceId = existing?.invoice_id || null;

      if (status === 'COMPLETED' && actualMinor > 0 && !journalId) {
        await ensureRealEstateCoaAccounts(env.DB, businessId);
        journalId = makeJournalId(`remnt_${reqId}`);
        const jInput = buildMaintenanceJournalInput({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          request_id: reqId,
          request_no: requestNo,
          title: finalTitle,
          charge_to: chargeTo,
          entry_date: completedDate || reportedDate,
          actual_cost_minor: actualMinor,
          payment_method: payMethod,
          created_by: actorUid,
        });
        if (jInput) {
          const { statements: jStmts } = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `j_${idemKey}`
          );
          statements.push(...jStmts);
        } else {
          journalId = null;
        }

        // If tenant-recoverable & linked to active lease, also raise recoverable invoice (DR 1100 / CR 4026)
        if (chargeTo === 'TENANT' && leaseId && unitId && !recoveryInvoiceId) {
          const lease = await env.DB.prepare(
            'SELECT * FROM re_leases WHERE id = ? AND business_id = ? LIMIT 1'
          )
            .bind(leaseId, businessId)
            .first<RealEstateLeaseRecord>();
          if (lease) {
            const [unit, tenant] = await Promise.all([
              env.DB.prepare('SELECT unit_name FROM re_units WHERE id = ? AND business_id = ? LIMIT 1')
                .bind(lease.unit_id, businessId)
                .first<{ unit_name: string }>(),
              env.DB.prepare('SELECT full_name FROM re_tenants WHERE id = ? AND business_id = ? LIMIT 1')
                .bind(lease.tenant_id, businessId)
                .first<{ full_name: string }>(),
            ]);
            recoveryInvoiceId = nextId('reinv');
            const invNo = genCode('MREC');
            const recJId = makeJournalId(`remrec_${reqId}`);
            const entryDate = completedDate || reportedDate;
            const recJInput = buildRentInvoiceJournalInput({
              journal_id: recJId,
              business_id: businessId,
              branch_id: branchId,
              invoice_id: recoveryInvoiceId,
              invoice_no: invNo,
              tenant_name: tenant?.full_name || lease.tenant_id,
              unit_name: unit?.unit_name || lease.unit_id,
              period_ym: periodYmFromDate(entryDate),
              entry_date: entryDate,
              rent_minor: 0,
              service_charge_minor: actualMinor,
              utility_minor: 0,
              tax_minor: 0,
              source_type: 'REAL_ESTATE_MAINTENANCE',
              created_by: actorUid,
            });
            if (recJInput) {
              const { statements: rStmts } = await buildJournalStatementsForBusiness(
                env.DB,
                businessId,
                recJInput,
                `j_${idemKey}_rec`
              );
              statements.push(...rStmts);
            }
            statements.push(
              env.DB.prepare(
                `INSERT INTO re_invoices (
                  id, business_id, branch_id, invoice_no, property_id, unit_id, lease_id, tenant_id,
                  period_ym, issue_date, due_date, invoice_kind, source,
                  rent_minor, service_charge_minor, utility_minor, tax_minor, total_minor,
                  paid_minor, balance_minor, status, journal_id, notes, idempotency_key,
                  created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MAINTENANCE_RECOVERY', 'MAINTENANCE', 0, ?, 0, 0, ?, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
              ).bind(
                recoveryInvoiceId,
                businessId,
                branchId,
                invNo,
                lease.property_id,
                lease.unit_id,
                lease.id,
                lease.tenant_id,
                periodYmFromDate(entryDate),
                entryDate,
                entryDate,
                actualMinor,
                actualMinor,
                actualMinor,
                recJInput ? recJId : null,
                `Tenant maintenance recovery (${requestNo}: ${finalTitle})`,
                `${idemKey}_rec_inv`,
                actorUid,
                nowIso,
                nowIso
              )
            );
          }
        }
      }

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_maintenance_requests (
            id, business_id, branch_id, request_no, property_id, unit_id, lease_id,
            title, category, priority, reported_date, completed_date, vendor_name,
            estimated_cost_minor, actual_cost_minor, charge_to, payment_method, status,
            invoice_id, journal_id, landlord_statement_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            unit_id = excluded.unit_id,
            lease_id = excluded.lease_id,
            title = excluded.title,
            category = excluded.category,
            priority = excluded.priority,
            completed_date = excluded.completed_date,
            vendor_name = excluded.vendor_name,
            estimated_cost_minor = excluded.estimated_cost_minor,
            actual_cost_minor = excluded.actual_cost_minor,
            charge_to = excluded.charge_to,
            payment_method = excluded.payment_method,
            status = excluded.status,
            invoice_id = COALESCE(excluded.invoice_id, re_maintenance_requests.invoice_id),
            journal_id = COALESCE(excluded.journal_id, re_maintenance_requests.journal_id),
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          reqId,
          businessId,
          branchId,
          requestNo,
          prop.id,
          unitId,
          leaseId,
          finalTitle,
          category,
          priority,
          reportedDate,
          completedDate,
          vendorName,
          estMinor,
          actualMinor,
          chargeTo,
          payMethod,
          status,
          recoveryInvoiceId,
          journalId,
          cleanText(body.notes, 300) ?? existing?.notes ?? null,
          idemKey,
          actorUid,
          nowIso,
          nowIso
        )
      );

      const result = {
        ok: true,
        request_id: reqId,
        request_no: requestNo,
        status,
        journal_id: journalId,
        recovery_invoice_id: recoveryInvoiceId,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_maintenance_requests', reqId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, existing ? 200 : 201);
    });

    // 16. Landlord Statements with Agent Commission
    router.post('/api/v2/real-estate/landlord-statements', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'landlord-statements', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_properties', cleanText(body.property_id, 64), branchId, 'Property', new Set(), true);
      await assertRealEstateResourceBranch(env.DB, businessId, 're_landlords', cleanText(body.landlord_id, 64), branchId, 'Landlord', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const propertyId = cleanText(body.property_id, 64);
      const periodYm = (cleanText(body.period_ym, 7) || periodYmFromDate(todayIsoDate())).slice(0, 7);
      if (!propertyId) throw new GuardError(400, 'INVALID_STATEMENT', 'property_id is required.');

      const prop = await env.DB.prepare(
        'SELECT * FROM re_properties WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(propertyId, businessId)
        .first<RealEstatePropertyRecord>();
      if (!prop) throw new GuardError(404, 'PROPERTY_NOT_FOUND', 'Property not found.');

      const landlordId = cleanText(body.landlord_id, 64) || prop.landlord_id;
      if (!landlordId) {
        throw new GuardError(
          400,
          'NO_LANDLORD_LINKED',
          'Property has no linked landlord. Assign a landlord_id before generating a landlord statement.'
        );
      }

      const landlord = await env.DB.prepare(
        'SELECT * FROM re_landlords WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(landlordId, businessId)
        .first<RealEstateLandlordRecord>();
      if (!landlord) throw new GuardError(404, 'LANDLORD_NOT_FOUND', 'Landlord not found.');

      const [policyRules, invRes, payRes, maintRes] = await Promise.all([
        loadRealEstatePolicyRules(env.DB, businessId, branchId),
        env.DB.prepare(
          `SELECT * FROM re_invoices
           WHERE business_id = ? AND branch_id = ? AND property_id = ? AND period_ym = ? AND status != 'VOID'
           LIMIT 300`
        )
          .bind(businessId, branchId, prop.id, periodYm)
          .all<RealEstateInvoiceRecord>(),
        env.DB.prepare(
          `SELECT p.* FROM re_payments p
           JOIN re_invoices i ON i.id = p.invoice_id AND i.business_id = p.business_id
           WHERE p.business_id = ? AND p.branch_id = ? AND i.property_id = ? AND SUBSTR(p.payment_date, 1, 7) = ?
           LIMIT 300`
        )
          .bind(businessId, branchId, prop.id, periodYm)
          .all<RealEstatePaymentRecord>(),
        env.DB.prepare(
          `SELECT * FROM re_maintenance_requests
           WHERE business_id = ? AND branch_id = ? AND property_id = ? AND status = 'COMPLETED'
             AND charge_to = 'LANDLORD' AND landlord_statement_id IS NULL
           LIMIT 100`
        )
          .bind(businessId, branchId, prop.id)
          .all<RealEstateMaintenanceRequestRecord>(),
      ]);

      const entryDate = (cleanText(body.entry_date, 10) || todayIsoDate()).slice(0, 10);
      const policy = resolveEffectiveRealEstatePolicy(policyRules, businessId, branchId, entryDate);

      const collectedTotal = (payRes.results || []).reduce(
        (s, p) => s + Math.max(0, p.amount_minor),
        0
      );
      const invoicedRentSum = (invRes.results || []).reduce(
        (s, i) => s + Math.max(0, i.rent_minor),
        0
      );
      const invoicedSvcSum = (invRes.results || []).reduce(
        (s, i) => s + Math.max(0, i.service_charge_minor + i.utility_minor),
        0
      );
      const defaultGrossRent =
        body.gross_rent_collected_minor !== undefined
          ? Math.max(0, Math.trunc(Number(body.gross_rent_collected_minor || 0)))
          : collectedTotal > 0
          ? Math.min(collectedTotal, invoicedRentSum > 0 ? invoicedRentSum : collectedTotal)
          : invoicedRentSum;

      const defaultSvcCollected =
        body.service_charge_collected_minor !== undefined
          ? Math.max(0, Math.trunc(Number(body.service_charge_collected_minor || 0)))
          : Math.max(0, Math.min(collectedTotal - defaultGrossRent, invoicedSvcSum));

      const maintIdsToBind: string[] = [];
      const maintSum = (maintRes.results || []).reduce((s, m) => {
        if ((m.completed_date || m.reported_date).slice(0, 7) <= periodYm) {
          maintIdsToBind.push(m.id);
          return s + Math.max(0, m.actual_cost_minor);
        }
        return s;
      }, 0);
      const defaultMaintDeduction =
        body.maintenance_deduction_minor !== undefined
          ? Math.max(0, Math.trunc(Number(body.maintenance_deduction_minor || 0)))
          : maintSum;

      const commBps =
        body.commission_bps !== undefined
          ? Math.max(0, Math.min(10000, Math.trunc(Number(body.commission_bps || 0))))
          : prop.default_agent_commission_bps > 0
          ? prop.default_agent_commission_bps
          : landlord.default_commission_bps > 0
          ? landlord.default_commission_bps
          : policy.default_agent_commission_bps;

      const taxWithheldMinor = Math.max(0, Math.trunc(Number(body.rental_tax_withheld_minor || 0)));
      const nums = computeLandlordStatementNumbers({
        gross_rent_collected_minor: defaultGrossRent,
        service_charge_collected_minor: defaultSvcCollected,
        maintenance_deduction_minor: defaultMaintDeduction,
        commission_bps: commBps,
        rental_tax_withheld_minor: taxWithheldMinor,
      });

      await ensureRealEstateCoaAccounts(env.DB, businessId);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const stmtId = nextId('rells');
      const statementNo = genCode('LST');
      const accrualJournalId = makeJournalId(`rells_${stmtId}`);

      const jInput = buildLandlordStatementJournalInput({
        journal_id: accrualJournalId,
        business_id: businessId,
        branch_id: branchId,
        statement_id: stmtId,
        statement_no: statementNo,
        landlord_name: landlord.full_name,
        property_name: prop.name,
        period_ym: periodYm,
        entry_date: entryDate,
        gross_rent_collected_minor: nums.gross_rent_collected_minor,
        maintenance_deduction_minor: nums.maintenance_deduction_minor,
        agent_commission_minor: nums.agent_commission_minor,
        rental_tax_withheld_minor: nums.rental_tax_withheld_minor,
        net_payable_minor: nums.net_payable_minor,
        created_by: actorUid,
      });

      const statements: D1Statement[] = [];
      if (jInput) {
        const { statements: jStmts } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `j_${idemKey}`
        );
        statements.push(...jStmts);
      }

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_landlord_statements (
            id, business_id, branch_id, statement_no, landlord_id, property_id, period_ym,
            gross_rent_collected_minor, service_charge_collected_minor,
            maintenance_deduction_minor, commission_bps, agent_commission_minor,
            rental_tax_withheld_minor, net_payable_minor, status, accrual_journal_id,
            notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', ?, ?, ?, ?, ?, ?)`
        ).bind(
          stmtId,
          businessId,
          branchId,
          statementNo,
          landlord.id,
          prop.id,
          periodYm,
          nums.gross_rent_collected_minor,
          nums.service_charge_collected_minor,
          nums.maintenance_deduction_minor,
          nums.commission_bps,
          nums.agent_commission_minor,
          nums.rental_tax_withheld_minor,
          nums.net_payable_minor,
          jInput ? accrualJournalId : null,
          cleanText(body.notes, 300),
          idemKey,
          actorUid,
          nowIso,
          nowIso
        )
      );

      for (const mId of maintIdsToBind) {
        statements.push(
          env.DB.prepare(
            'UPDATE re_maintenance_requests SET landlord_statement_id = ?, updated_at = ? WHERE id = ? AND business_id = ?'
          ).bind(stmtId, nowIso, mId, businessId)
        );
      }

      const result = {
        ok: true,
        statement_id: stmtId,
        statement_no: statementNo,
        ...nums,
        accrual_journal_id: jInput ? accrualJournalId : null,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_landlord_statements', stmtId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/real-estate/landlord-statements/:id/settle', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'landlord-settle', requireIdempotencyKey(request, body));
            await assertRealEstateResourceBranch(env.DB, businessId, 're_landlord_statements', params.id, branchId, 'Landlord statement', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const stmtRow = await env.DB.prepare(
        'SELECT * FROM re_landlord_statements WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(params.id, businessId)
        .first<RealEstateLandlordStatementRecord>();
      if (!stmtRow) throw new GuardError(404, 'STATEMENT_NOT_FOUND', 'Landlord statement not found.');
      if (stmtRow.status === 'SETTLED') {
        throw new GuardError(409, 'ALREADY_SETTLED', 'Landlord statement has already been settled.');
      }

      const landlord = await env.DB.prepare(
        'SELECT full_name FROM re_landlords WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(stmtRow.landlord_id, businessId)
        .first<{ full_name: string }>();

      const settleDate = (cleanText(body.settlement_date, 10) || todayIsoDate()).slice(0, 10);
      const settleMethod = parsePaymentMethod(body.settlement_method, 'bank');
      const settleRef = cleanText(body.settlement_reference, 80);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const journalId = makeJournalId(`rellspay_${stmtRow.id}`);

      await ensureRealEstateCoaAccounts(env.DB, businessId);
      const jInput = buildLandlordPayoutJournalInput({
        journal_id: journalId,
        business_id: businessId,
        branch_id: branchId,
        statement_id: stmtRow.id,
        statement_no: stmtRow.statement_no,
        landlord_name: landlord?.full_name || stmtRow.landlord_id,
        entry_date: settleDate,
        net_payable_minor: stmtRow.net_payable_minor,
        settlement_method: settleMethod,
        created_by: actorUid,
      });

      const statements: D1Statement[] = [];
      if (jInput) {
        const { statements: jStmts } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `j_${idemKey}`
        );
        statements.push(...jStmts);
      }

      statements.push(
        env.DB.prepare(
          `UPDATE re_landlord_statements
           SET status = 'SETTLED',
               settlement_method = ?,
               settlement_reference = ?,
               settlement_date = ?,
               settlement_journal_id = ?,
               updated_at = ?
           WHERE id = ? AND business_id = ?`
        ).bind(
          settleMethod,
          settleRef,
          settleDate,
          jInput ? journalId : null,
          nowIso,
          stmtRow.id,
          businessId
        )
      );

      const result = {
        ok: true,
        statement_id: stmtRow.id,
        status: 'SETTLED',
        settlement_journal_id: jInput ? journalId : null,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_landlord_statements', stmtRow.id, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result);
    });

    // 17. Configurable Rental Income Tax Assessment (rates from effective-dated NEEDS_VERIFICATION policy rows)
    router.post('/api/v2/real-estate/tax/assess', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'tax-assess', requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const entryDate = (cleanText(body.entry_date, 10) || todayIsoDate()).slice(0, 10);
      const periodYm = (cleanText(body.period_ym, 7) || periodYmFromDate(entryDate)).slice(0, 7);

      const [policyRules, propsRes, invRes] = await Promise.all([
        loadRealEstatePolicyRules(env.DB, businessId, branchId),
        env.DB.prepare('SELECT id, property_type FROM re_properties WHERE business_id = ? AND branch_id = ? LIMIT 200')
          .bind(businessId, branchId)
          .all<{ id: string; property_type: string }>(),
        env.DB.prepare(
          `SELECT property_id, rent_minor FROM re_invoices
           WHERE business_id = ? AND branch_id = ? AND period_ym = ? AND status != 'VOID'
           LIMIT 300`
        )
          .bind(businessId, branchId, periodYm)
          .all<{ property_id: string; rent_minor: number }>(),
      ]);

      const propTypeMap = new Map((propsRes.results || []).map((p) => [p.id, p.property_type]));
      let autoResRent = 0;
      let autoComRent = 0;
      for (const inv of invRes.results || []) {
        const pt = propTypeMap.get(inv.property_id) || 'RESIDENTIAL';
        if (pt === 'COMMERCIAL') {
          autoComRent += Math.max(0, inv.rent_minor);
        } else {
          autoResRent += Math.max(0, inv.rent_minor);
        }
      }

      const residentialRentMinor =
        body.residential_rent_minor !== undefined
          ? Math.max(0, Math.trunc(Number(body.residential_rent_minor || 0)))
          : autoResRent;
      const commercialRentMinor =
        body.commercial_rent_minor !== undefined
          ? Math.max(0, Math.trunc(Number(body.commercial_rent_minor || 0)))
          : autoComRent;

      const policy = resolveEffectiveRealEstatePolicy(policyRules, businessId, branchId, entryDate);
      const calc = computeRentalIncomeTax({
        period_ym: periodYm,
        residential_rent_minor: residentialRentMinor,
        commercial_rent_minor: commercialRentMinor,
        policy,
      });

      const postToLedger = Boolean(body.post_to_ledger) && calc.total_tax_minor > 0;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const assessId = nextId('retax');
      const journalId = postToLedger ? makeJournalId(`retax_${assessId}`) : null;
      const statements: D1Statement[] = [];

      if (postToLedger && journalId) {
        await ensureRealEstateCoaAccounts(env.DB, businessId);
        const jInput = buildRentalIncomeTaxJournalInput({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          assessment_id: assessId,
          period_ym: periodYm,
          entry_date: entryDate,
          total_tax_minor: calc.total_tax_minor,
          created_by: actorUid,
        });
        if (jInput) {
          const { statements: jStmts } = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `j_${idemKey}`
          );
          statements.push(...jStmts);
        }
      }

      statements.push(
        env.DB.prepare(
          `INSERT INTO re_tax_assessments (
            id, business_id, branch_id, period_ym, residential_rent_minor, commercial_rent_minor,
            residential_rate_bps, commercial_rate_bps, annualized_residential_minor,
            annual_min_threshold_minor, annual_max_threshold_minor,
            residential_tax_minor, commercial_tax_minor, total_tax_minor,
            verification_status, posted_to_ledger, journal_id, notes, idempotency_key,
            created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          assessId,
          businessId,
          branchId,
          periodYm,
          calc.residential_rent_minor,
          calc.commercial_rent_minor,
          calc.residential_rate_bps,
          calc.commercial_rate_bps,
          calc.annualized_residential_minor,
          calc.annual_min_threshold_minor,
          calc.annual_max_threshold_minor,
          calc.residential_tax_minor,
          calc.commercial_tax_minor,
          calc.total_tax_minor,
          calc.verification_status,
          postToLedger ? 1 : 0,
          journalId,
          cleanText(body.notes, 300),
          idemKey,
          actorUid,
          nowIso
        )
      );

      const result = {
        ok: true,
        assessment_id: assessId,
        calculation: calc,
        posted_to_ledger: postToLedger,
        journal_id: journalId,
      };
      statements.push(
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_tax_assessments', assessId, result, nowIso)
      );
      await runBatches(env.DB, statements);
      return jsonResponse(result, 201);
    });

    // 18. Upsert Effective-Dated Real Estate Policy / Tax Rules
    router.post('/api/v2/real-estate/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeRealEstateIdempotencyKey(branchId, 'policies', requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const ruleKey = String(body.rule_key || '').trim().toUpperCase() as RealEstatePolicyRuleKey;
      if (!VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_POLICY_KEY', `Unsupported Real Estate policy rule_key '${ruleKey}'.`);
      }

      const effectiveFrom = (cleanText(body.effective_from, 10) || todayIsoDate()).slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 10);
      const valueInt = Math.max(0, Math.trunc(Number(body.value_int || 0)));
      const textValue = cleanText(body.text_value, 32);
      const verStatusRaw = String(body.verification_status || 'NEEDS_VERIFICATION')
        .trim()
        .toUpperCase() as RealEstatePolicyVerificationStatus;
      const verificationStatus: RealEstatePolicyVerificationStatus =
        verStatusRaw === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const id = nextId('repol');

      const stmt = env.DB.prepare(
        `INSERT INTO re_policy_rules (
          id, business_id, branch_id, rule_key, value_int, text_value,
          effective_from, effective_to, verification_status, active,
          notes, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
        ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
          value_int = excluded.value_int,
          text_value = excluded.text_value,
          effective_to = excluded.effective_to,
          verification_status = excluded.verification_status,
          active = 1,
          notes = excluded.notes,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`
      ).bind(
        id,
        businessId,
        branchId,
        ruleKey,
        valueInt,
        textValue,
        effectiveFrom,
        effectiveTo,
        verificationStatus,
        cleanText(body.notes, 300),
        actorUid,
        nowIso,
        nowIso
      );

      const result = {
        ok: true,
        rule_key: ruleKey,
        value_int: valueInt,
        text_value: textValue,
        effective_from: effectiveFrom,
        verification_status: verificationStatus,
      };
      await runBatches(env.DB, [
        stmt,
        buildIdempotencyStatement(env.DB, businessId, idemKey, 're_policy_rules', ruleKey, result, nowIso),
      ]);
      return jsonResponse(result);
    });
  },
};
