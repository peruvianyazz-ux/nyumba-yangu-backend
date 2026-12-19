import {
  addDaysIsoDate,
  buildFleetCommissionAccrualJournalInput,
  buildFleetCommissionPayoutJournalInput,
  buildFleetFuelJournalInput,
  buildFleetServiceJournalInput,
  buildFleetStageLevyJournalInput,
  buildFleetTicketJournalInput,
  buildFleetTicketVoidJournalInput,
  computeComplianceAlerts,
  computeDriverCommissionMinor,
  computeFleetAnalyticsReport,
  computeFuelEfficiencyMetrics,
  computeTaxSplitMinor,
  FleetDomainError,
  generateSeatLayout,
  resolveEffectiveDriverCommissionRule,
  resolveEffectiveFleetPolicy,
  resolveEffectiveFleetTaxRule,
  resolveStageFareMinor,
} from '../../../src/shared/fleet/engine.ts';
import type {
  FleetBoardingStatus,
  FleetCommissionEntryRecord,
  FleetCommissionRuleRecord,
  FleetCommissionType,
  FleetDriverRecord,
  FleetDriverStatus,
  FleetFareBand,
  FleetFareTableRecord,
  FleetFuelLogRecord,
  FleetFuelType,
  FleetMaintenanceScheduleRecord,
  FleetOfflineBatchSyncResult,
  FleetPaymentMethod,
  FleetPayoutMethod,
  FleetPolicyRuleKey,
  FleetPolicyRuleRecord,
  FleetRouteRecord,
  FleetRouteStopRecord,
  FleetServiceLogRecord,
  FleetTaxRuleRecord,
  FleetTicketRecord,
  FleetTripDirection,
  FleetTripRecord,
  FleetTripStatus,
  FleetTyreRecord,
  FleetTyreStatus,
  FleetVehicleClass,
  FleetVehicleRecord,
  FleetVehicleStatus,
  FleetVerificationStatus,
} from '../../../src/shared/fleet/types.ts';
import { CURATED_KENYA_ROUTES } from '../../../src/shared/kenyaTransportRoutes.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
} from '../_shared/guards.ts';
import { ensureBusinessCoa } from '../accounting/posting.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  buildJournalStatementsForBusinessBatchSettled,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type BusinessJournalBuildInput,
  type BusinessJournalBuildResult,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

const VALID_VEHICLE_CLASSES = new Set<FleetVehicleClass>([
  'SHUTTLE_7',
  'SHUTTLE_11',
  'MATATU_14',
  'MINIBUS_33',
  'COACH_45',
  'VAN_CARGO',
  'BODA',
]);
const VALID_FUEL_TYPES = new Set<FleetFuelType>(['DIESEL', 'PETROL', 'ELECTRIC', 'HYBRID']);
const VALID_VEHICLE_STATUSES = new Set<FleetVehicleStatus>(['ACTIVE', 'MAINTENANCE', 'RETIRED']);
const VALID_DRIVER_STATUSES = new Set<FleetDriverStatus>([
  'ACTIVE',
  'ON_LEAVE',
  'SUSPENDED',
  'INACTIVE',
]);
const VALID_TYRE_STATUSES = new Set<FleetTyreStatus>([
  'IN_SERVICE',
  'SPARE',
  'RETREADING',
  'RETIRED',
]);
const VALID_FARE_BANDS = new Set<FleetFareBand>([
  'STANDARD',
  'PEAK',
  'OFF_PEAK',
  'WEEKEND',
  'HOLIDAY',
  'PARCEL',
]);
const VALID_TRIP_DIRS = new Set<FleetTripDirection>(['OUTBOUND', 'RETURN']);
const VALID_TRIP_STATUSES = new Set<FleetTripStatus>([
  'SCHEDULED',
  'BOARDING',
  'DEPARTED',
  'COMPLETED',
  'CANCELLED',
]);
const VALID_BOARDING_STATUSES = new Set<FleetBoardingStatus>([
  'BOOKED',
  'BOARDED',
  'ALIGHTED',
  'NO_SHOW',
  'VOID',
]);
const VALID_PAY_METHODS = new Set<FleetPaymentMethod>(['cash', 'mpesa', 'bank', 'credit']);
const VALID_PAYOUT_METHODS = new Set<FleetPayoutMethod>(['cash', 'mpesa', 'bank']);
const VALID_COMM_TYPES = new Set<FleetCommissionType>([
  'PERCENT_BPS',
  'FLAT_PER_TRIP_MINOR',
  'FLAT_PER_SEAT_MINOR',
]);
const VALID_POLICY_KEYS = new Set<FleetPolicyRuleKey>([
  'INSURANCE_ALERT_DAYS',
  'LICENCE_ALERT_DAYS',
  'NTSA_INSPECTION_ALERT_DAYS',
  'SERVICE_ALERT_KM',
  'SERVICE_ALERT_DAYS',
  'DEFAULT_TAX_CODE',
  'DEFAULT_COMMISSION_BPS',
  'FUEL_TARGET_KM_PER_LITRE_X100',
  'ROUTE_REVENUE_ACCOUNT',
  'PARCEL_REVENUE_ACCOUNT',
  'FUEL_EXPENSE_ACCOUNT',
  'MAINT_EXPENSE_ACCOUNT',
  'STAGE_LEVY_ACCOUNT',
  'COMMISSION_EXPENSE_ACCOUNT',
]);

function cleanIsoDate(val: unknown, fallback: string): string {
  const s = cleanText(val, 16) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function cleanOptionalIsoDate(val: unknown): string | null {
  const s = cleanText(val, 16) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function cleanInt(val: unknown, fallback = 0): number {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

function genFleetNo(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}


type FleetBranchOwnedTable =
  | 'fleet_maintenance_schedules'
  | 'fleet_trips'
  | 'fleet_policy_rules'
  | 'fleet_tax_rules'
  | 'fleet_vehicles'
  | 'fleet_drivers'
  | 'fleet_tyres'
  | 'fleet_routes'
  | 'fleet_fare_tables'
  | 'fleet_commission_rules';

async function assertFleetUpsertBranches(
  db: Env['DB'],
  ctx: Parameters<typeof resolveBranchId>[0],
  businessId: string,
  table: FleetBranchOwnedTable,
  ids: string[],
  targetBranchId: string
): Promise<void> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const chunk = uniqueIds.slice(offset, offset + 80);
    const existingRes = await db
      .prepare(
        `SELECT id, branch_id FROM ${table}
         WHERE business_id = ? AND id IN (${chunk.map(() => '?').join(', ')})`
      )
      .bind(businessId, ...chunk)
      .all<{ id: string; branch_id: string }>();
    const existingById = new Map(
      (existingRes.results || []).map((row) => [row.id, row])
    );

    for (const id of chunk) {
      const existing = existingById.get(id);
      if (!existing) continue;
      const storedBranchId = String(existing.branch_id || '');
      if (storedBranchId === '*') {
        if (targetBranchId !== '*') {
          throw new GuardError(404, 'FLEET_RESOURCE_NOT_FOUND', 'Fleet resource not found.');
        }
        continue;
      }
      const authorizedBranchId = resolveBranchId(ctx, storedBranchId);
      if (targetBranchId !== '*' && authorizedBranchId !== targetBranchId) {
        throw new GuardError(404, 'FLEET_RESOURCE_NOT_FOUND', 'Fleet resource not found.');
      }
    }
  }
}

async function assertFleetUpsertBranch(
  db: Env['DB'],
  ctx: Parameters<typeof resolveBranchId>[0],
  businessId: string,
  table: FleetBranchOwnedTable,
  id: string,
  targetBranchId: string
): Promise<void> {
  await assertFleetUpsertBranches(db, ctx, businessId, table, [id], targetBranchId);
}

function assertFleetParentBranch(
  ctx: Parameters<typeof resolveBranchId>[0],
  expectedBranchId: string,
  storedBranchId: unknown,
  resource: string,
  allowGlobal = false
): void {
  const cleanBranchId = cleanText(storedBranchId, 48);
  if (cleanBranchId === '*' && allowGlobal) return;
  if (!cleanBranchId || cleanBranchId === '*') {
    throw new GuardError(404, 'FLEET_RESOURCE_NOT_FOUND', `${resource} not found.`);
  }
  const authorizedBranchId = resolveBranchId(ctx, cleanBranchId);
  if (authorizedBranchId !== expectedBranchId) {
    throw new GuardError(404, 'FLEET_RESOURCE_NOT_FOUND', `${resource} not found.`);
  }
}

function assertFleetReferenceBranch(
  ctx: Parameters<typeof resolveBranchId>[0],
  expectedBranchId: string,
  storedBranchId: unknown,
  resource: string
): void {
  const cleanBranchId = cleanText(storedBranchId, 48);
  if (!cleanBranchId) {
    throw new GuardError(404, 'FLEET_RESOURCE_NOT_FOUND', `${resource} not found.`);
  }
  if (expectedBranchId === '*') {
    if (cleanBranchId !== '*') resolveBranchId(ctx, cleanBranchId);
    return;
  }
  assertFleetParentBranch(ctx, expectedBranchId, cleanBranchId, resource, true);
}

async function ensureFleetCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((c) => c.account_code));
  const required: Array<
    [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE', 'DEBIT' | 'CREDIT', string, string]
  > = [
    ['1350', 'Claimable Input VAT', 'ASSET', 'DEBIT', '1200', 'tax_receivable'],
    ['1520', 'PSV Fleet & Motor Vehicles', 'ASSET', 'DEBIT', '1500', 'fixed_asset'],
    ['2010', 'Accounts Payable (Suppliers)', 'LIABILITY', 'CREDIT', '2005', 'ap'],
    ['2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', '2095', 'tax_liability'],
    ['2200', 'Wages & Driver Commission Liability', 'LIABILITY', 'CREDIT', '2095', 'payroll_liability'],
    ['4020', 'Service, Route & Passenger Fare Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['4025', 'Waybill & Parcel Freight Revenue', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['4030', 'Ticket Refunds & Voided Fares', 'REVENUE', 'DEBIT', '4005', 'sales_returns'],
    ['5215', 'Driver & Crew Commission Expense', 'EXPENSE', 'DEBIT', '5210', 'operating_opex'],
    ['5220', 'Fuel, Fleet & Delivery Expense', 'EXPENSE', 'DEBIT', '5210', 'operating_opex'],
    ['5222', 'Fleet Maintenance, Repairs & Tyres', 'EXPENSE', 'DEBIT', '5220', 'operating_opex'],
    ['5225', 'SACCO Stage Levies & Route Tolls', 'EXPENSE', 'DEBIT', '5220', 'operating_opex'],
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
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'transport', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureFleetDefaultsSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<void> {
  const existing = await db
    .prepare('SELECT id FROM fleet_policy_rules WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (existing) return;

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = [];
  const defaults: Array<[string, FleetPolicyRuleKey, number, string | null, string, string]> = [
    ['ins_days', 'INSURANCE_ALERT_DAYS', 30, null, 'days', 'Motor insurance expiry warning lead days (NEEDS_VERIFICATION)'],
    ['lic_days', 'LICENCE_ALERT_DAYS', 30, null, 'days', 'Driver licence, PSV badge & TLB warning lead days (NEEDS_VERIFICATION)'],
    ['ntsa_days', 'NTSA_INSPECTION_ALERT_DAYS', 30, null, 'days', 'NTSA inspection & speed governor lead days (NEEDS_VERIFICATION)'],
    ['svc_km', 'SERVICE_ALERT_KM', 500, null, 'km', 'Maintenance warning threshold before next due km (NEEDS_VERIFICATION)'],
    ['svc_days', 'SERVICE_ALERT_DAYS', 14, null, 'days', 'Maintenance warning lead days (NEEDS_VERIFICATION)'],
    ['taxcode', 'DEFAULT_TAX_CODE', 0, 'FLEET_PSV_EXEMPT', 'code', 'Default tax rule code for passenger tickets (NEEDS_VERIFICATION)'],
    ['comm', 'DEFAULT_COMMISSION_BPS', 0, null, 'bps', 'Fallback driver commission rate in bps (0 until verified)'],
    ['fuel_tgt', 'FUEL_TARGET_KM_PER_LITRE_X100', 0, null, 'km_l_x100', 'Target fleet fuel efficiency km/L x100 (0 until verified)'],
  ];

  for (const [suffix, key, valInt, valText, unit, notes] of defaults) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO fleet_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(`fpr_${businessId}_${suffix}`, businessId, key, valInt, valText, unit, notes, actorUid, nowIso, nowIso)
    );
  }

  // Tax rule skeletons — rate_bps = 0 and marked NEEDS_VERIFICATION (never invent statutory rates)
  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO fleet_tax_rules (
          id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive,
          output_account_code, effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'FLEET_PSV_EXEMPT', 'PSV Passenger Fare Tax Rule (Verify Rate)', 0, 1, '2100', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Verify applicable KRA VAT status before relying on tax splits.', ?, ?, ?)`
      )
      .bind(`ftr_${businessId}_psv`, businessId, actorUid, nowIso, nowIso),
    db
      .prepare(
        `INSERT OR IGNORE INTO fleet_tax_rules (
          id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive,
          output_account_code, effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'FLEET_PARCEL_VAT', 'Waybill / Parcel Freight Tax Rule (Verify Rate)', 0, 1, '2100', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Verify applicable KRA VAT rate for parcel/freight transport.', ?, ?, ?)`
      )
      .bind(`ftr_${businessId}_parcel`, businessId, actorUid, nowIso, nowIso)
  );

  await runBatches(db, stmts);
}

async function loadFleetWorkspaceData(db: Env['DB'], businessId: string, branchId: string) {
  const [
    policiesRes,
    taxRes,
    vehiclesRes,
    driversRes,
    schedulesRes,
    serviceLogsRes,
    tyresRes,
    fuelLogsRes,
    routesRes,
    stopsRes,
    fareTablesRes,
    tripsRes,
    ticketsRes,
    commRulesRes,
    commEntriesRes,
  ] = await Promise.all([
    db
      .prepare(
        "SELECT * FROM fleet_policy_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 100"
      )
      .bind(businessId, branchId)
      .all<FleetPolicyRuleRecord>(),
    db
      .prepare(
        "SELECT * FROM fleet_tax_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 100"
      )
      .bind(businessId, branchId)
      .all<FleetTaxRuleRecord>(),
    db
      .prepare('SELECT * FROM fleet_vehicles WHERE business_id = ? AND branch_id = ? ORDER BY reg_plate ASC LIMIT 100')
      .bind(businessId, branchId)
      .all<FleetVehicleRecord>(),
    db
      .prepare('SELECT * FROM fleet_drivers WHERE business_id = ? AND branch_id = ? ORDER BY full_name ASC LIMIT 100')
      .bind(businessId, branchId)
      .all<FleetDriverRecord>(),
    db
      .prepare(
        'SELECT * FROM fleet_maintenance_schedules WHERE business_id = ? AND branch_id = ? AND active = 1 ORDER BY next_due_km ASC LIMIT 150'
      )
      .bind(businessId, branchId)
      .all<FleetMaintenanceScheduleRecord>(),
    db
      .prepare(
        'SELECT * FROM fleet_service_logs WHERE business_id = ? AND branch_id = ? ORDER BY service_date DESC, created_at DESC LIMIT 150'
      )
      .bind(businessId, branchId)
      .all<FleetServiceLogRecord>(),
    db
      .prepare('SELECT * FROM fleet_tyres WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 150')
      .bind(businessId, branchId)
      .all<FleetTyreRecord>(),
    db
      .prepare(
        'SELECT * FROM fleet_fuel_logs WHERE business_id = ? AND branch_id = ? ORDER BY fill_date DESC, odometer_km DESC LIMIT 200'
      )
      .bind(businessId, branchId)
      .all<FleetFuelLogRecord>(),
    db
      .prepare("SELECT * FROM fleet_routes WHERE business_id = ? AND (branch_id = ? OR branch_id = '*') ORDER BY name ASC LIMIT 100")
      .bind(businessId, branchId)
      .all<FleetRouteRecord>(),
    db
      .prepare(
        "SELECT * FROM fleet_route_stops WHERE business_id = ? AND route_id IN (SELECT id FROM fleet_routes WHERE business_id = ? AND (branch_id = ? OR branch_id = '*')) ORDER BY route_id ASC, stop_order ASC LIMIT 400"
      )
      .bind(businessId, businessId, branchId)
      .all<FleetRouteStopRecord>(),
    db
      .prepare(
        "SELECT ft.* FROM fleet_fare_tables ft WHERE ft.business_id = ? AND ft.active = 1 AND (ft.branch_id = ? OR (ft.branch_id = '*' AND EXISTS (SELECT 1 FROM fleet_routes r WHERE r.business_id = ft.business_id AND r.id = ft.route_id AND (r.branch_id = ? OR r.branch_id = '*')))) ORDER BY ft.effective_from DESC LIMIT 250"
      )
      .bind(businessId, branchId, branchId)
      .all<FleetFareTableRecord>(),
    db
      .prepare(
        'SELECT * FROM fleet_trips WHERE business_id = ? AND branch_id = ? ORDER BY trip_date DESC, departure_time DESC LIMIT 100'
      )
      .bind(businessId, branchId)
      .all<FleetTripRecord>(),
    db
      .prepare(
        'SELECT * FROM fleet_tickets WHERE business_id = ? AND branch_id = ? ORDER BY issued_at DESC, created_at DESC LIMIT 400'
      )
      .bind(businessId, branchId)
      .all<FleetTicketRecord>(),
    db
      .prepare(
        "SELECT * FROM fleet_commission_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 100"
      )
      .bind(businessId, branchId)
      .all<FleetCommissionRuleRecord>(),
    db
      .prepare(
        'SELECT * FROM fleet_commission_entries WHERE business_id = ? AND branch_id = ? ORDER BY entry_date DESC, created_at DESC LIMIT 250'
      )
      .bind(businessId, branchId)
      .all<FleetCommissionEntryRecord>(),
  ]);

  return {
    policies: policiesRes.results || [],
    tax_rules: taxRes.results || [],
    vehicles: vehiclesRes.results || [],
    drivers: driversRes.results || [],
    maintenance_schedules: schedulesRes.results || [],
    service_logs: serviceLogsRes.results || [],
    tyres: tyresRes.results || [],
    fuel_logs: fuelLogsRes.results || [],
    routes: routesRes.results || [],
    route_stops: stopsRes.results || [],
    fare_tables: fareTablesRes.results || [],
    trips: tripsRes.results || [],
    tickets: ticketsRes.results || [],
    commission_rules: commRulesRes.results || [],
    commission_entries: commEntriesRes.results || [],
  };
}

export const fleetModule: WorkerModule = {
  name: 'fleet-transport-sacco',
  register(router) {
    // 1. Bootstrap workspace & compute compliance alerts + analytics
    router.get('/api/v2/fleet/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      const asOfDate = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());
      const actorUid = effectiveActorUid(ctx);

      await ensureFleetCoaAccounts(env.DB, businessId);
      await ensureFleetDefaultsSeeded(env.DB, businessId, actorUid);

      const data = await loadFleetWorkspaceData(env.DB, businessId, branchId);
      const alerts = computeComplianceAlerts({
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        vehicles: data.vehicles,
        drivers: data.drivers,
        schedules: data.maintenance_schedules,
        policies: data.policies,
      });
      const report = computeFleetAnalyticsReport({
        as_of_date: asOfDate,
        vehicles: data.vehicles,
        routes: data.routes,
        trips: data.trips,
        tickets: data.tickets,
        fuel_logs: data.fuel_logs,
        service_logs: data.service_logs,
        tyres: data.tyres,
        commission_entries: data.commission_entries,
        alerts,
        policies: data.policies,
        tax_rules: data.tax_rules,
        commission_rules: data.commission_rules,
      });

      return jsonResponse({
        ok: true,
        as_of_date: asOfDate,
        ...data,
        alerts,
        report,
      });
    });

    // 2. Save effective-dated operational policy rule
    router.post('/api/v2/fleet/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = body.branch_id === '*' ? '*' : resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleKey = cleanText(body.rule_key, 48) as FleetPolicyRuleKey;
      if (!ruleKey || !VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported fleet policy rule_key.');
      }
      const valueInt = cleanInt(body.value_int, 0);
      const valueText = cleanText(body.value_text, 64);
      const unit = cleanText(body.unit, 24) || 'days';
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = cleanOptionalIsoDate(body.effective_to);
      const verificationStatus: FleetVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === 0 || body.active === false ? 0 : 1;
      const notes = cleanText(body.notes, 240);
      const id = cleanText(body.id, 64) || nextId('fpr');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_policy_rules', id, branchId);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      const policy: FleetPolicyRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: valueInt,
        value_text: valueText,
        unit,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        active,
        notes,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, policy };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fleet_policy_rules (
              id, business_id, branch_id, rule_key, value_int, value_text, unit,
              effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              branch_id = excluded.branch_id,
              value_int = excluded.value_int,
              value_text = excluded.value_text,
              unit = excluded.unit,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            ruleKey,
            valueInt,
            valueText,
            unit,
            effectiveFrom,
            effectiveTo,
            verificationStatus,
            active,
            notes,
            actorUid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_policy_rules',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 3. Save effective-dated fleet tax rule
    router.post('/api/v2/fleet/tax-rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = body.branch_id === '*' ? '*' : resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const taxCode = cleanText(body.tax_code, 32)?.toUpperCase();
      const label = cleanText(body.label, 80);
      if (!taxCode || !label) {
        throw new GuardError(400, 'INVALID_TAX_RULE', 'tax_code and label are required.');
      }
      const rateBps = Math.max(0, Math.min(10_000, cleanInt(body.rate_bps, 0)));
      const taxInclusive = body.tax_inclusive === false || body.tax_inclusive === 0 ? 0 : 1;
      const outputAcct = cleanText(body.output_account_code, 16) || '2100';
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = cleanOptionalIsoDate(body.effective_to);
      const verificationStatus: FleetVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === 0 || body.active === false ? 0 : 1;
      const notes = cleanText(body.notes, 240);
      const id = cleanText(body.id, 64) || nextId('ftr');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_tax_rules', id, branchId);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      const taxRule: FleetTaxRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        tax_code: taxCode,
        label,
        rate_bps: rateBps,
        tax_inclusive: taxInclusive,
        output_account_code: outputAcct,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        active,
        notes,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, tax_rule: taxRule };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fleet_tax_rules (
              id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive,
              output_account_code, effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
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
            id,
            businessId,
            branchId,
            taxCode,
            label,
            rateBps,
            taxInclusive,
            outputAcct,
            effectiveFrom,
            effectiveTo,
            verificationStatus,
            active,
            notes,
            actorUid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_tax_rules',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 4. Upsert Vehicle
    router.post('/api/v2/fleet/vehicles', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const regPlate = cleanText(body.reg_plate, 24)?.toUpperCase().replace(/\s+/g, ' ');
      const makeModel = cleanText(body.make_model, 80);
      if (!regPlate || !makeModel) {
        throw new GuardError(400, 'INVALID_VEHICLE', 'reg_plate and make_model are required.');
      }

      const rawClass = (cleanText(body.vehicle_class, 24) || 'MATATU_14') as FleetVehicleClass;
      const vehicleClass = VALID_VEHICLE_CLASSES.has(rawClass) ? rawClass : 'MATATU_14';
      const seatCapacity = Math.max(1, Math.min(100, cleanInt(body.seat_capacity, 14)));
      const seatLayoutJson =
        cleanText(body.seat_layout_json, 8000) ||
        JSON.stringify(generateSeatLayout(seatCapacity, vehicleClass));
      const rawFuel = (cleanText(body.fuel_type, 16) || 'DIESEL') as FleetFuelType;
      const fuelType = VALID_FUEL_TYPES.has(rawFuel) ? rawFuel : 'DIESEL';
      const tankLitres = Math.max(1, cleanInt(body.tank_capacity_litres, 65));
      const currentOdo = Math.max(0, cleanInt(body.current_odometer_km, 0));
      const targetEffX100 = Math.max(0, cleanInt(body.target_efficiency_x100, 0));
      const modelYear = body.model_year ? cleanInt(body.model_year, 2020) : null;
      const statusRaw = (cleanText(body.status, 16) || 'ACTIVE') as FleetVehicleStatus;
      const status = VALID_VEHICLE_STATUSES.has(statusRaw) ? statusRaw : 'ACTIVE';
      const verificationStatus: FleetVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const id = cleanText(body.id, 64) || nextId('fveh');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_vehicles', id, branchId);
      const nowIso = new Date().toISOString();

      const vehicle: FleetVehicleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        reg_plate: regPlate,
        vehicle_class: vehicleClass,
        make_model: makeModel,
        model_year: modelYear,
        seat_capacity: seatCapacity,
        seat_layout_json: seatLayoutJson,
        fuel_type: fuelType,
        tank_capacity_litres: tankLitres,
        current_odometer_km: currentOdo,
        target_efficiency_x100: targetEffX100,
        insurance_provider: cleanText(body.insurance_provider, 80),
        insurance_policy_no: cleanText(body.insurance_policy_no, 64),
        insurance_expiry_date: cleanOptionalIsoDate(body.insurance_expiry_date),
        ntsa_inspection_expiry_date: cleanOptionalIsoDate(body.ntsa_inspection_expiry_date),
        tlb_psv_expiry_date: cleanOptionalIsoDate(body.tlb_psv_expiry_date),
        speed_governor_expiry_date: cleanOptionalIsoDate(body.speed_governor_expiry_date),
        default_route_id: cleanText(body.default_route_id, 64),
        status,
        verification_status: verificationStatus,
        notes: cleanText(body.notes, 240),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, vehicle };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fleet_vehicles (
              id, business_id, branch_id, reg_plate, vehicle_class, make_model, model_year,
              seat_capacity, seat_layout_json, fuel_type, tank_capacity_litres, current_odometer_km,
              target_efficiency_x100, insurance_provider, insurance_policy_no, insurance_expiry_date,
              ntsa_inspection_expiry_date, tlb_psv_expiry_date, speed_governor_expiry_date,
              default_route_id, status, verification_status, notes, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              branch_id = excluded.branch_id,
              reg_plate = excluded.reg_plate,
              vehicle_class = excluded.vehicle_class,
              make_model = excluded.make_model,
              model_year = excluded.model_year,
              seat_capacity = excluded.seat_capacity,
              seat_layout_json = excluded.seat_layout_json,
              fuel_type = excluded.fuel_type,
              tank_capacity_litres = excluded.tank_capacity_litres,
              current_odometer_km = excluded.current_odometer_km,
              target_efficiency_x100 = excluded.target_efficiency_x100,
              insurance_provider = excluded.insurance_provider,
              insurance_policy_no = excluded.insurance_policy_no,
              insurance_expiry_date = excluded.insurance_expiry_date,
              ntsa_inspection_expiry_date = excluded.ntsa_inspection_expiry_date,
              tlb_psv_expiry_date = excluded.tlb_psv_expiry_date,
              speed_governor_expiry_date = excluded.speed_governor_expiry_date,
              default_route_id = excluded.default_route_id,
              status = excluded.status,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            regPlate,
            vehicleClass,
            makeModel,
            modelYear,
            seatCapacity,
            seatLayoutJson,
            fuelType,
            tankLitres,
            currentOdo,
            targetEffX100,
            vehicle.insurance_provider,
            vehicle.insurance_policy_no,
            vehicle.insurance_expiry_date,
            vehicle.ntsa_inspection_expiry_date,
            vehicle.tlb_psv_expiry_date,
            vehicle.speed_governor_expiry_date,
            vehicle.default_route_id,
            status,
            verificationStatus,
            vehicle.notes,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_vehicles',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 5. Upsert Driver
    router.post('/api/v2/fleet/drivers', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'staff.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const fullName = cleanText(body.full_name, 80);
      if (!fullName) {
        throw new GuardError(400, 'INVALID_DRIVER', 'full_name is required.');
      }
      const driverCode =
        cleanText(body.driver_code, 32)?.toUpperCase() || genFleetNo('DRV');
      const statusRaw = (cleanText(body.status, 16) || 'ACTIVE') as FleetDriverStatus;
      const status = VALID_DRIVER_STATUSES.has(statusRaw) ? statusRaw : 'ACTIVE';
      const defaultCommBps = Math.max(
        0,
        Math.min(10_000, cleanInt(body.default_commission_bps, 0))
      );
      const verificationStatus: FleetVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const id = cleanText(body.id, 64) || nextId('fdrv');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_drivers', id, branchId);
      const assignedVehicleId = cleanText(body.assigned_vehicle_id, 64);
      if (assignedVehicleId) {
        const vehicle = await env.DB
          .prepare('SELECT id FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, assignedVehicleId, branchId)
          .first<{ id: string }>();
        if (!vehicle) throw new GuardError(404, 'VEHICLE_NOT_FOUND', 'Vehicle not found.');
      }
      const nowIso = new Date().toISOString();

      const driver: FleetDriverRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        driver_code: driverCode,
        full_name: fullName,
        phone: cleanText(body.phone, 32),
        national_id_ref: cleanText(body.national_id_ref, 32),
        licence_no: cleanText(body.licence_no, 48),
        licence_class: cleanText(body.licence_class, 24),
        licence_expiry_date: cleanOptionalIsoDate(body.licence_expiry_date),
        psv_badge_no: cleanText(body.psv_badge_no, 48),
        psv_badge_expiry_date: cleanOptionalIsoDate(body.psv_badge_expiry_date),
        assigned_vehicle_id: assignedVehicleId,
        default_commission_bps: defaultCommBps,
        status,
        verification_status: verificationStatus,
        notes: cleanText(body.notes, 240),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, driver };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fleet_drivers (
              id, business_id, branch_id, driver_code, full_name, phone, national_id_ref,
              licence_no, licence_class, licence_expiry_date, psv_badge_no, psv_badge_expiry_date,
              assigned_vehicle_id, default_commission_bps, status, verification_status, notes,
              idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              branch_id = excluded.branch_id,
              driver_code = excluded.driver_code,
              full_name = excluded.full_name,
              phone = excluded.phone,
              national_id_ref = excluded.national_id_ref,
              licence_no = excluded.licence_no,
              licence_class = excluded.licence_class,
              licence_expiry_date = excluded.licence_expiry_date,
              psv_badge_no = excluded.psv_badge_no,
              psv_badge_expiry_date = excluded.psv_badge_expiry_date,
              assigned_vehicle_id = excluded.assigned_vehicle_id,
              default_commission_bps = excluded.default_commission_bps,
              status = excluded.status,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            driverCode,
            fullName,
            driver.phone,
            driver.national_id_ref,
            driver.licence_no,
            driver.licence_class,
            driver.licence_expiry_date,
            driver.psv_badge_no,
            driver.psv_badge_expiry_date,
            driver.assigned_vehicle_id,
            defaultCommBps,
            status,
            verificationStatus,
            driver.notes,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_drivers',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 6. Save Maintenance Schedule
    router.post('/api/v2/fleet/maintenance-schedules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const vehicleId = cleanText(body.vehicle_id, 64);
      const serviceType = cleanText(body.service_type, 80);
      if (!vehicleId || !serviceType) {
        throw new GuardError(400, 'INVALID_SCHEDULE', 'vehicle_id and service_type are required.');
      }
      const veh = await env.DB
        .prepare('SELECT id, current_odometer_km FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
        .bind(businessId, vehicleId, branchId)
        .first<{ id: string; current_odometer_km: number }>();
      if (!veh) throw new GuardError(404, 'VEHICLE_NOT_FOUND', 'Vehicle not found.');

      const intervalKm = Math.max(0, cleanInt(body.interval_km, 5000));
      const intervalDays = Math.max(0, cleanInt(body.interval_days, 90));
      const lastKm = Math.max(0, cleanInt(body.last_service_km, veh.current_odometer_km));
      const lastDate = cleanOptionalIsoDate(body.last_service_date) || todayIsoDate();
      const nextDueKm = cleanInt(body.next_due_km, lastKm + intervalKm);
      const nextDueDate =
        cleanOptionalIsoDate(body.next_due_date) ||
        (intervalDays > 0 ? addDaysIsoDate(lastDate, intervalDays) : null);
      const estCostMinor = Math.max(0, cleanInt(body.est_cost_minor, 0));
      const active = body.active === 0 || body.active === false ? 0 : 1;
      const id = cleanText(body.id, 64) || nextId('fmnt');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_maintenance_schedules', id, branchId);
      const nowIso = new Date().toISOString();

      const schedule: FleetMaintenanceScheduleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        vehicle_id: vehicleId,
        service_type: serviceType,
        interval_km: intervalKm,
        interval_days: intervalDays,
        last_service_km: lastKm,
        last_service_date: lastDate,
        next_due_km: nextDueKm,
        next_due_date: nextDueDate,
        est_cost_minor: estCostMinor,
        active,
        notes: cleanText(body.notes, 240),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, schedule };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fleet_maintenance_schedules (
              id, business_id, branch_id, vehicle_id, service_type, interval_km, interval_days,
              last_service_km, last_service_date, next_due_km, next_due_date, est_cost_minor,
              active, notes, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              service_type = excluded.service_type,
              interval_km = excluded.interval_km,
              interval_days = excluded.interval_days,
              last_service_km = excluded.last_service_km,
              last_service_date = excluded.last_service_date,
              next_due_km = excluded.next_due_km,
              next_due_date = excluded.next_due_date,
              est_cost_minor = excluded.est_cost_minor,
              active = excluded.active,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            vehicleId,
            serviceType,
            intervalKm,
            intervalDays,
            lastKm,
            lastDate,
            nextDueKm,
            nextDueDate,
            estCostMinor,
            active,
            schedule.notes,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_maintenance_schedules',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 7. Record Service / Maintenance History Log + Post Balanced Journal + Advance Schedule
    router.post('/api/v2/fleet/service-logs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const vehicleId = cleanText(body.vehicle_id, 64);
      const serviceType = cleanText(body.service_type, 80);
      if (!vehicleId || !serviceType) {
        throw new GuardError(400, 'INVALID_SERVICE', 'vehicle_id and service_type are required.');
      }

      const [veh, policiesRes] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, vehicleId, branchId)
          .first<FleetVehicleRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_policy_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetPolicyRuleRecord>(),
      ]);
      if (!veh) throw new GuardError(404, 'VEHICLE_NOT_FOUND', 'Vehicle not found.');

      const serviceDate = cleanIsoDate(body.service_date, todayIsoDate());
      const odometerKm = Math.max(0, cleanInt(body.odometer_km, veh.current_odometer_km));
      const partsMinor = Math.max(0, cleanInt(body.parts_cost_minor, 0));
      const labourMinor = Math.max(0, cleanInt(body.labour_cost_minor, 0));
      const taxMinor = Math.max(0, cleanInt(body.tax_minor, 0));
      const totalCostMinor = Math.max(
        partsMinor + labourMinor + taxMinor,
        cleanInt(body.total_cost_minor, 0)
      );
      const vatEligible = body.vat_eligible === 1 || body.vat_eligible === true ? 1 : 0;
      const payRaw = (cleanText(body.payment_method, 16) || 'cash') as FleetPaymentMethod;
      const payMethod = VALID_PAY_METHODS.has(payRaw) ? payRaw : 'cash';
      const scheduleId = cleanText(body.schedule_id, 64);
      const id = nextId('fsvc');
      const nowIso = new Date().toISOString();

      await ensureFleetCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      try {
        if (totalCostMinor > 0) {
          const policies = policiesRes.results || [];
          const maintAcct =
            resolveEffectiveFleetPolicy(policies, {
              business_id: businessId,
              branch_id: branchId,
              rule_key: 'MAINT_EXPENSE_ACCOUNT',
              as_of_date: serviceDate,
              fallback_text: '5222',
            }).value_text || '5222';
          const jSpec = buildFleetServiceJournalInput({
            businessId,
            legalEntityId,
            branchId,
            entryDate: serviceDate,
            serviceLogId: id,
            regPlate: veh.reg_plate,
            serviceType,
            paymentMethod: payMethod,
            totalCostMinor,
            taxMinor,
            vatEligible: vatEligible === 1,
            maintExpenseAccountCode: maintAcct,
            createdBy: actorUid,
          });
          const jBuild = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jSpec.journal_input,
            `${idempotencyKey}:svc`
          );
          journalId = jBuild.journal_id;
          stmts.push(...jBuild.statements);
        }
      } catch (err) {
        rethrowDomainError(err);
      }

      const log: FleetServiceLogRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        vehicle_id: vehicleId,
        schedule_id: scheduleId,
        service_date: serviceDate,
        odometer_km: odometerKm,
        service_type: serviceType,
        vendor_name: cleanText(body.vendor_name, 80),
        parts_cost_minor: partsMinor,
        labour_cost_minor: labourMinor,
        tax_minor: taxMinor,
        total_cost_minor: totalCostMinor,
        vat_eligible: vatEligible,
        payment_method: payMethod,
        journal_id: journalId,
        notes: cleanText(body.notes, 240),
        created_by: actorUid,
        created_at: nowIso,
      };
      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO fleet_service_logs (
              id, business_id, branch_id, vehicle_id, schedule_id, service_date, odometer_km,
              service_type, vendor_name, parts_cost_minor, labour_cost_minor, tax_minor, total_cost_minor,
              vat_eligible, payment_method, journal_id, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            businessId,
            branchId,
            vehicleId,
            scheduleId,
            serviceDate,
            odometerKm,
            serviceType,
            log.vendor_name,
            partsMinor,
            labourMinor,
            taxMinor,
            totalCostMinor,
            vatEligible,
            payMethod,
            journalId,
            log.notes,
            idempotencyKey,
            actorUid,
            nowIso
          )
      );

      if (odometerKm > Number(veh.current_odometer_km || 0)) {
        stmts.push(
          env.DB
            .prepare(
              'UPDATE fleet_vehicles SET current_odometer_km = ?, updated_at = ? WHERE business_id = ? AND id = ? AND branch_id = ?'
            )
            .bind(odometerKm, nowIso, businessId, vehicleId, branchId)
        );
      }

      if (scheduleId) {
        const sched = await env.DB
          .prepare(
            'SELECT * FROM fleet_maintenance_schedules WHERE business_id = ? AND id = ? AND branch_id = ? AND vehicle_id = ? LIMIT 1'
          )
          .bind(businessId, scheduleId, branchId, vehicleId)
          .first<FleetMaintenanceScheduleRecord>();
        if (!sched || sched.vehicle_id !== vehicleId) {
          throw new GuardError(404, 'SCHEDULE_NOT_FOUND', 'Maintenance schedule not found.');
        }
        assertFleetParentBranch(ctx, branchId, sched.branch_id, 'Maintenance schedule');
        if (sched) {
          const nextKm = odometerKm + Number(sched.interval_km || 0);
          const nextDate =
            Number(sched.interval_days || 0) > 0
              ? addDaysIsoDate(serviceDate, Number(sched.interval_days))
              : sched.next_due_date;
          stmts.push(
            env.DB
              .prepare(
                `UPDATE fleet_maintenance_schedules
                 SET last_service_km = ?, last_service_date = ?, next_due_km = ?, next_due_date = ?, updated_at = ?
                 WHERE business_id = ? AND id = ? AND branch_id = ? AND vehicle_id = ?`
              )
              .bind(odometerKm, serviceDate, nextKm, nextDate, nowIso, businessId, scheduleId, branchId, vehicleId)
          );
        }
      }

      const result = { ok: true, service_log: log };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_service_logs',
          id,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result, 201);
    });

    // 8. Tyre Lifecycle Tracking (Create / Rotate / Retread / Retire)
    router.post('/api/v2/fleet/tyres', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const vehicleId = cleanText(body.vehicle_id, 64);
      const serialNo = cleanText(body.serial_no, 48)?.toUpperCase();
      const brandSize = cleanText(body.brand_size, 64);
      if (!vehicleId || !serialNo || !brandSize) {
        throw new GuardError(
          400,
          'INVALID_TYRE',
          'vehicle_id, serial_no and brand_size are required.'
        );
      }

      const veh = await env.DB
        .prepare('SELECT id, reg_plate, current_odometer_km FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
        .bind(businessId, vehicleId, branchId)
        .first<{ id: string; reg_plate: string; current_odometer_km: number }>();
      if (!veh) throw new GuardError(404, 'VEHICLE_NOT_FOUND', 'Vehicle not found.');

      const existingId = cleanText(body.id, 64);
      const existing = existingId
        ? await env.DB
            .prepare('SELECT * FROM fleet_tyres WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, existingId)
            .first<FleetTyreRecord>()
        : null;
      if (existing) assertFleetParentBranch(ctx, branchId, existing.branch_id, 'Tyre');

      const installDate = cleanIsoDate(body.install_date, todayIsoDate());
      const installOdo = Math.max(0, cleanInt(body.install_odometer_km, veh.current_odometer_km));
      const currentOdo = Math.max(installOdo, cleanInt(body.current_odometer_km, veh.current_odometer_km));
      const treadX10 = Math.max(0, cleanInt(body.tread_depth_mm_x10, 100));
      const expectedLifeKm = Math.max(0, cleanInt(body.expected_life_km, 60000));
      const purchaseCostMinor = Math.max(0, cleanInt(body.purchase_cost_minor, 0));
      const retreadCount = Math.max(0, cleanInt(body.retread_count, 0));
      const statusRaw = (cleanText(body.status, 16) || 'IN_SERVICE') as FleetTyreStatus;
      const status = VALID_TYRE_STATUSES.has(statusRaw) ? statusRaw : 'IN_SERVICE';
      const payRaw = (cleanText(body.payment_method, 16) || 'cash') as FleetPaymentMethod;
      const payMethod = VALID_PAY_METHODS.has(payRaw) ? payRaw : 'cash';
      const wheelPos = cleanText(body.wheel_position, 32)?.toUpperCase() || 'FRONT_LEFT';
      const retiredDate =
        status === 'RETIRED'
          ? cleanOptionalIsoDate(body.retired_date) || todayIsoDate()
          : cleanOptionalIsoDate(body.retired_date);
      const id = existing?.id || existingId || nextId('ftyr');
      const nowIso = new Date().toISOString();

      await ensureFleetCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];
      let journalId = existing?.journal_id ?? null;

      try {
        if (!existing && purchaseCostMinor > 0) {
          const jSpec = buildFleetServiceJournalInput({
            businessId,
            legalEntityId,
            branchId,
            entryDate: installDate,
            serviceLogId: id,
            regPlate: veh.reg_plate,
            serviceType: `Tyre purchase (${brandSize} · ${serialNo})`,
            paymentMethod: payMethod,
            totalCostMinor: purchaseCostMinor,
            taxMinor: 0,
            vatEligible: false,
            sourceType: 'FLEET_TYRE_PURCHASE',
            createdBy: actorUid,
          });
          const jBuild = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jSpec.journal_input,
            `${idempotencyKey}:tyre`
          );
          journalId = jBuild.journal_id;
          stmts.push(...jBuild.statements);
        }
      } catch (err) {
        rethrowDomainError(err);
      }

      const tyre: FleetTyreRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        vehicle_id: vehicleId,
        serial_no: serialNo,
        brand_size: brandSize,
        wheel_position: wheelPos,
        install_date: installDate,
        install_odometer_km: installOdo,
        current_odometer_km: currentOdo,
        tread_depth_mm_x10: treadX10,
        expected_life_km: expectedLifeKm,
        purchase_cost_minor: purchaseCostMinor,
        retread_count: retreadCount,
        status,
        payment_method: payMethod,
        journal_id: journalId,
        retired_date: retiredDate,
        notes: cleanText(body.notes, 240),
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, tyre };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO fleet_tyres (
              id, business_id, branch_id, vehicle_id, serial_no, brand_size, wheel_position,
              install_date, install_odometer_km, current_odometer_km, tread_depth_mm_x10,
              expected_life_km, purchase_cost_minor, retread_count, status, payment_method,
              journal_id, retired_date, notes, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              vehicle_id = excluded.vehicle_id,
              wheel_position = excluded.wheel_position,
              current_odometer_km = excluded.current_odometer_km,
              tread_depth_mm_x10 = excluded.tread_depth_mm_x10,
              retread_count = excluded.retread_count,
              status = excluded.status,
              retired_date = excluded.retired_date,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            vehicleId,
            serialNo,
            brandSize,
            wheelPos,
            installDate,
            installOdo,
            currentOdo,
            treadX10,
            expectedLifeKm,
            purchaseCostMinor,
            retreadCount,
            status,
            payMethod,
            journalId,
            retiredDate,
            tyre.notes,
            idempotencyKey,
            tyre.created_at,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'fleet_tyres', id, result, nowIso)
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result, 201);
    });

    // 9. Record Fuel Fill Log + Compute Efficiency (km/L & cost/km) + Balanced Journal
    router.post('/api/v2/fleet/fuel-logs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const vehicleId = cleanText(body.vehicle_id, 64);
      if (!vehicleId) {
        throw new GuardError(400, 'INVALID_FUEL_LOG', 'vehicle_id is required.');
      }

      const [veh, prevFuel, policiesRes] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, vehicleId, branchId)
          .first<FleetVehicleRecord>(),
        env.DB
          .prepare(
            'SELECT odometer_km FROM fleet_fuel_logs WHERE business_id = ? AND vehicle_id = ? AND branch_id = ? ORDER BY odometer_km DESC LIMIT 1'
          )
          .bind(businessId, vehicleId, branchId)
          .first<{ odometer_km: number }>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_policy_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetPolicyRuleRecord>(),
      ]);
      if (!veh) throw new GuardError(404, 'VEHICLE_NOT_FOUND', 'Vehicle not found.');
      const driverId = cleanText(body.driver_id, 64);
      const tripId = cleanText(body.trip_id, 64);
      if (driverId) {
        const driver = await env.DB
          .prepare('SELECT id FROM fleet_drivers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, driverId, branchId)
          .first<{ id: string }>();
        if (!driver) throw new GuardError(404, 'DRIVER_NOT_FOUND', 'Driver not found.');
      }
      if (tripId) {
        const trip = await env.DB
          .prepare('SELECT vehicle_id, driver_id FROM fleet_trips WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, tripId, branchId)
          .first<{ vehicle_id: string; driver_id: string | null }>();
        if (!trip || trip.vehicle_id !== vehicleId || (driverId && trip.driver_id && trip.driver_id !== driverId)) {
          throw new GuardError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
        }
      }

      const fillDate = cleanIsoDate(body.fill_date, todayIsoDate());
      const litresMilli = Math.max(1, cleanInt(body.litres_milli, 0));
      const odometerKm = Math.max(0, cleanInt(body.odometer_km, veh.current_odometer_km));
      const fullTank = body.full_tank === 0 || body.full_tank === false ? 0 : 1;
      const totalCostMinor = Math.max(0, cleanInt(body.total_cost_minor, 0));
      const unitPriceMinor =
        cleanInt(body.unit_price_minor, 0) ||
        (litresMilli > 0 ? Math.round((totalCostMinor * 1000) / litresMilli) : 0);
      const taxMinor = Math.max(0, cleanInt(body.tax_minor, 0));
      const vatEligible = body.vat_eligible === 1 || body.vat_eligible === true ? 1 : 0;
      const payRaw = (cleanText(body.payment_method, 16) || 'mpesa') as FleetPaymentMethod;
      const payMethod = VALID_PAY_METHODS.has(payRaw) ? payRaw : 'mpesa';
      const rawFuel = (cleanText(body.fuel_type, 16) || veh.fuel_type) as FleetFuelType;
      const fuelType = VALID_FUEL_TYPES.has(rawFuel) ? rawFuel : veh.fuel_type;

      const prevOdo =
        body.prev_odometer_km !== undefined && body.prev_odometer_km !== null
          ? cleanInt(body.prev_odometer_km, 0)
          : prevFuel
            ? Number(prevFuel.odometer_km)
            : Number(veh.current_odometer_km || 0) > 0 &&
                odometerKm >= Number(veh.current_odometer_km || 0)
              ? Number(veh.current_odometer_km)
              : null;

      let metrics;
      try {
        metrics = computeFuelEfficiencyMetrics({
          prev_odometer_km: prevOdo,
          odometer_km: odometerKm,
          litres_milli: litresMilli,
          total_cost_minor: totalCostMinor,
          full_tank: fullTank === 1,
        });
      } catch (err) {
        rethrowDomainError(err);
      }

      const id = nextId('ffuel');
      const nowIso = new Date().toISOString();
      await ensureFleetCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      try {
        if (totalCostMinor > 0) {
          const fuelAcct =
            resolveEffectiveFleetPolicy(policiesRes.results || [], {
              business_id: businessId,
              branch_id: branchId,
              rule_key: 'FUEL_EXPENSE_ACCOUNT',
              as_of_date: fillDate,
              fallback_text: '5220',
            }).value_text || '5220';
          const jSpec = buildFleetFuelJournalInput({
            businessId,
            legalEntityId,
            branchId,
            entryDate: fillDate,
            fuelLogId: id,
            regPlate: veh.reg_plate,
            paymentMethod: payMethod,
            totalCostMinor,
            taxMinor,
            vatEligible: vatEligible === 1,
            fuelExpenseAccountCode: fuelAcct,
            createdBy: actorUid,
          });
          const jBuild = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jSpec.journal_input,
            `${idempotencyKey}:fuel`
          );
          journalId = jBuild.journal_id;
          stmts.push(...jBuild.statements);
        }
      } catch (err) {
        rethrowDomainError(err);
      }

      const fuelLog: FleetFuelLogRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        vehicle_id: vehicleId,
        driver_id: driverId,
        trip_id: tripId,
        fill_date: fillDate,
        station_name: cleanText(body.station_name, 80),
        fuel_type: fuelType,
        litres_milli: litresMilli,
        unit_price_minor: unitPriceMinor,
        tax_minor: taxMinor,
        total_cost_minor: totalCostMinor,
        vat_eligible: vatEligible,
        odometer_km: odometerKm,
        prev_odometer_km: prevOdo,
        distance_km: metrics.distance_km,
        efficiency_x100: metrics.efficiency_x100,
        cost_per_km_minor: metrics.cost_per_km_minor,
        full_tank: fullTank,
        payment_method: payMethod,
        journal_id: journalId,
        notes: cleanText(body.notes, 240),
        created_by: actorUid,
        created_at: nowIso,
      };
      const result = { ok: true, fuel_log: fuelLog };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO fleet_fuel_logs (
              id, business_id, branch_id, vehicle_id, driver_id, trip_id, fill_date, station_name,
              fuel_type, litres_milli, unit_price_minor, tax_minor, total_cost_minor, vat_eligible,
              odometer_km, prev_odometer_km, distance_km, efficiency_x100, cost_per_km_minor,
              full_tank, payment_method, journal_id, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            businessId,
            branchId,
            vehicleId,
            fuelLog.driver_id,
            fuelLog.trip_id,
            fillDate,
            fuelLog.station_name,
            fuelType,
            litresMilli,
            unitPriceMinor,
            taxMinor,
            totalCostMinor,
            vatEligible,
            odometerKm,
            prevOdo,
            metrics.distance_km,
            metrics.efficiency_x100,
            metrics.cost_per_km_minor,
            fullTank,
            payMethod,
            journalId,
            fuelLog.notes,
            idempotencyKey,
            actorUid,
            nowIso
          )
      );

      if (odometerKm > Number(veh.current_odometer_km || 0)) {
        stmts.push(
          env.DB
            .prepare(
              'UPDATE fleet_vehicles SET current_odometer_km = ?, updated_at = ? WHERE business_id = ? AND id = ? AND branch_id = ?'
            )
            .bind(odometerKm, nowIso, businessId, vehicleId, branchId)
        );
      }

      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_fuel_logs',
          id,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result, 201);
    });

    // 10. Save Route + Ordered Fare Stages
    router.post('/api/v2/fleet/routes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const routeCode = cleanText(body.route_code, 32)?.toUpperCase() || genFleetNo('RT');
      const name = cleanText(body.name, 100);
      const originCounty = cleanText(body.origin_county, 48);
      const originTown = cleanText(body.origin_town, 64);
      const destCounty = cleanText(body.destination_county, 48);
      const destTown = cleanText(body.destination_town, 64);
      if (!name || !originCounty || !originTown || !destCounty || !destTown) {
        throw new GuardError(
          400,
          'INVALID_ROUTE',
          'name, origin_county, origin_town, destination_county, destination_town are required.'
        );
      }

      const id = cleanText(body.id, 64) || nextId('frt');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_routes', id, branchId);
      const nowIso = new Date().toISOString();
      const route: FleetRouteRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        route_code: routeCode,
        curated_corridor_id: cleanText(body.curated_corridor_id, 64),
        name,
        origin_county: originCounty,
        origin_town: originTown,
        destination_county: destCounty,
        destination_town: destTown,
        mode: cleanText(body.mode, 24) || 'matatu',
        distance_km: Math.max(0, cleanInt(body.distance_km, 0)),
        est_duration_mins: Math.max(0, cleanInt(body.est_duration_mins, 0)),
        base_fare_minor: Math.max(0, cleanInt(body.base_fare_minor, 0)),
        parcel_base_fare_minor: Math.max(0, cleanInt(body.parcel_base_fare_minor, 0)),
        active: body.active === 0 || body.active === false ? 0 : 1,
        notes: cleanText(body.notes, 240),
        created_at: nowIso,
        updated_at: nowIso,
      };

      const rawStops = Array.isArray(body.stops)
        ? (body.stops as Array<Record<string, unknown>>)
        : [];
      const stops: FleetRouteStopRecord[] = [];
      if (rawStops.length > 0) {
        rawStops.slice(0, 40).forEach((s, idx) => {
          const stageName = cleanText(s.stage_name, 64);
          if (!stageName) return;
          stops.push({
            id: cleanText(s.id, 64) || nextId('fstp'),
            business_id: businessId,
            route_id: id,
            stop_order: cleanInt(s.stop_order, idx + 1),
            stage_name: stageName,
            county: cleanText(s.county, 48),
            town: cleanText(s.town, 64),
            distance_from_origin_km: Math.max(0, cleanInt(s.distance_from_origin_km, 0)),
            cumulative_mins: Math.max(0, cleanInt(s.cumulative_mins, 0)),
            boarding_allowed: s.boarding_allowed === 0 || s.boarding_allowed === false ? 0 : 1,
            alighting_allowed: s.alighting_allowed === 0 || s.alighting_allowed === false ? 0 : 1,
            created_at: nowIso,
          });
        });
      } else {
        stops.push(
          {
            id: nextId('fstp'),
            business_id: businessId,
            route_id: id,
            stop_order: 1,
            stage_name: originTown,
            county: originCounty,
            town: originTown,
            distance_from_origin_km: 0,
            cumulative_mins: 0,
            boarding_allowed: 1,
            alighting_allowed: 0,
            created_at: nowIso,
          },
          {
            id: nextId('fstp'),
            business_id: businessId,
            route_id: id,
            stop_order: 2,
            stage_name: destTown,
            county: destCounty,
            town: destTown,
            distance_from_origin_km: route.distance_km,
            cumulative_mins: route.est_duration_mins,
            boarding_allowed: 0,
            alighting_allowed: 1,
            created_at: nowIso,
          }
        );
      }

      const stopIds = [...new Set(stops.map((stop) => stop.id).filter(Boolean))];
      const existingStopsById = new Map<string, { route_id: string }>();
      if (stopIds.length > 0) {
        const existingStopsRes = await env.DB
          .prepare(
            `SELECT id, route_id FROM fleet_route_stops
             WHERE business_id = ? AND id IN (${stopIds.map(() => '?').join(', ')})`
          )
          .bind(businessId, ...stopIds)
          .all<{ id: string; route_id: string }>();
        for (const existingStop of existingStopsRes.results || []) {
          existingStopsById.set(existingStop.id, existingStop);
        }
      }
      for (const stop of stops) {
        const existingStop = existingStopsById.get(stop.id);
        if (existingStop && existingStop.route_id !== id) {
          throw new GuardError(404, 'ROUTE_STOP_NOT_FOUND', 'Route stop not found.');
        }
      }

      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO fleet_routes (
              id, business_id, branch_id, route_code, curated_corridor_id, name,
              origin_county, origin_town, destination_county, destination_town, mode,
              distance_km, est_duration_mins, base_fare_minor, parcel_base_fare_minor,
              active, notes, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              route_code = excluded.route_code,
              curated_corridor_id = excluded.curated_corridor_id,
              name = excluded.name,
              origin_county = excluded.origin_county,
              origin_town = excluded.origin_town,
              destination_county = excluded.destination_county,
              destination_town = excluded.destination_town,
              mode = excluded.mode,
              distance_km = excluded.distance_km,
              est_duration_mins = excluded.est_duration_mins,
              base_fare_minor = excluded.base_fare_minor,
              parcel_base_fare_minor = excluded.parcel_base_fare_minor,
              active = excluded.active,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            route.route_code,
            route.curated_corridor_id,
            route.name,
            route.origin_county,
            route.origin_town,
            route.destination_county,
            route.destination_town,
            route.mode,
            route.distance_km,
            route.est_duration_mins,
            route.base_fare_minor,
            route.parcel_base_fare_minor,
            route.active,
            route.notes,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        env.DB
          .prepare('DELETE FROM fleet_route_stops WHERE business_id = ? AND route_id = ?')
          .bind(businessId, id),
      ];

      for (const s of stops) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO fleet_route_stops (
                id, business_id, route_id, stop_order, stage_name, county, town,
                distance_from_origin_km, cumulative_mins, boarding_allowed, alighting_allowed, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              s.id,
              businessId,
              id,
              s.stop_order,
              s.stage_name,
              s.county,
              s.town,
              s.distance_from_origin_km,
              s.cumulative_mins,
              s.boarding_allowed,
              s.alighting_allowed,
              s.created_at
            )
        );
      }

      const result = { ok: true, route, stops };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_routes',
          id,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result, 201);
    });

    // 10b. Bulk import from existing Kenyan SACCO corridor data (CURATED_KENYA_ROUTES)
    router.post('/api/v2/fleet/routes/import-corridors', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const corridorIds = Array.isArray(body.corridor_ids)
        ? body.corridor_ids.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 20)
        : [];
      if (corridorIds.length === 0) {
        throw new GuardError(400, 'INVALID_IMPORT', 'corridor_ids array is required.');
      }

      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const stmts: D1Statement[] = [];
      const importedRoutes: FleetRouteRecord[] = [];
      const validCorridors = corridorIds.flatMap((cid) => {
        const corridor = CURATED_KENYA_ROUTES.find((item) => item.id === cid);
        return corridor ? [corridor] : [];
      });
      await assertFleetUpsertBranches(
        env.DB,
        ctx,
        businessId,
        'fleet_routes',
        validCorridors.map((corridor) => `frt_${businessId}_${corridor.id}`),
        branchId
      );

      for (const c of validCorridors) {
        const cid = c.id;
        const routeId = `frt_${businessId}_${cid}`;
        const stopOrigId = `fstp_${businessId}_${cid}_1`;
        const stopDestId = `fstp_${businessId}_${cid}_2`;
        const fareStdId = `ffr_${businessId}_${cid}_std`;
        const farePeakId = `ffr_${businessId}_${cid}_peak`;

        const rec: FleetRouteRecord = {
          id: routeId,
          business_id: businessId,
          branch_id: branchId,
          route_code: cid.toUpperCase(),
          curated_corridor_id: c.id,
          name: `${c.origin_town} → ${c.destination_town}`,
          origin_county: c.origin_county,
          origin_town: c.origin_town,
          destination_county: c.destination_county,
          destination_town: c.destination_town,
          mode: c.mode,
          distance_km: c.distance_km,
          est_duration_mins: c.est_duration_min,
          base_fare_minor: Math.round(c.fare_typical_kes * 100),
          parcel_base_fare_minor: 0,
          active: 1,
          notes: c.operator_hint ? `${c.operator_hint}${c.notes ? ` · ${c.notes}` : ''}` : c.notes || null,
          created_at: nowIso,
          updated_at: nowIso,
        };
        importedRoutes.push(rec);

        stmts.push(
          env.DB
            .prepare(
              `INSERT OR IGNORE INTO fleet_routes (
                id, business_id, branch_id, route_code, curated_corridor_id, name,
                origin_county, origin_town, destination_county, destination_town, mode,
                distance_km, est_duration_mins, base_fare_minor, parcel_base_fare_minor,
                active, notes, idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, ?)`
            )
            .bind(
              routeId,
              businessId,
              branchId,
              rec.route_code,
              rec.curated_corridor_id,
              rec.name,
              rec.origin_county,
              rec.origin_town,
              rec.destination_county,
              rec.destination_town,
              rec.mode,
              rec.distance_km,
              rec.est_duration_mins,
              rec.base_fare_minor,
              rec.notes,
              idempotencyKey,
              nowIso,
              nowIso
            ),
          env.DB
            .prepare(
              `INSERT OR IGNORE INTO fleet_route_stops (
                id, business_id, route_id, stop_order, stage_name, county, town,
                distance_from_origin_km, cumulative_mins, boarding_allowed, alighting_allowed, created_at
              ) VALUES (?, ?, ?, 1, ?, ?, ?, 0, 0, 1, 0, ?)`
            )
            .bind(stopOrigId, businessId, routeId, c.origin_town, c.origin_county, c.origin_town, nowIso),
          env.DB
            .prepare(
              `INSERT OR IGNORE INTO fleet_route_stops (
                id, business_id, route_id, stop_order, stage_name, county, town,
                distance_from_origin_km, cumulative_mins, boarding_allowed, alighting_allowed, created_at
              ) VALUES (?, ?, ?, 2, ?, ?, ?, ?, ?, 0, 1, ?)`
            )
            .bind(
              stopDestId,
              businessId,
              routeId,
              c.destination_town,
              c.destination_county,
              c.destination_town,
              c.distance_km,
              c.est_duration_min,
              nowIso
            ),
          env.DB
            .prepare(
              `INSERT OR IGNORE INTO fleet_fare_tables (
                id, business_id, branch_id, route_id, origin_stop_id, destination_stop_id,
                vehicle_class, fare_band, fare_minor, min_fare_minor, max_fare_minor,
                tax_code, effective_from, effective_to, verification_status, active, idempotency_key, created_at, updated_at
              ) VALUES (?, ?, '*', ?, ?, ?, '*', 'STANDARD', ?, ?, ?, NULL, ?, NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
            )
            .bind(
              fareStdId,
              businessId,
              routeId,
              stopOrigId,
              stopDestId,
              Math.round(c.fare_typical_kes * 100),
              Math.round(c.fare_min_kes * 100),
              Math.round(c.fare_max_kes * 100),
              today,
              idempotencyKey,
              nowIso,
              nowIso
            ),
          env.DB
            .prepare(
              `INSERT OR IGNORE INTO fleet_fare_tables (
                id, business_id, branch_id, route_id, origin_stop_id, destination_stop_id,
                vehicle_class, fare_band, fare_minor, min_fare_minor, max_fare_minor,
                tax_code, effective_from, effective_to, verification_status, active, idempotency_key, created_at, updated_at
              ) VALUES (?, ?, '*', ?, ?, ?, '*', 'PEAK', ?, ?, ?, NULL, ?, NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
            )
            .bind(
              farePeakId,
              businessId,
              routeId,
              stopOrigId,
              stopDestId,
              Math.round(c.fare_max_kes * 100),
              Math.round(c.fare_typical_kes * 100),
              Math.round(c.fare_max_kes * 100),
              today,
              idempotencyKey,
              nowIso,
              nowIso
            )
        );
      }

      const result = { ok: true, imported_count: importedRoutes.length, routes: importedRoutes };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_routes',
          `import_${corridorIds.join(',')}`,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result, 201);
    });

    // 11. Variable Effective-Dated Fare Table Row
    router.post('/api/v2/fleet/fare-tables', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = body.branch_id === '*' ? '*' : resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const routeId = cleanText(body.route_id, 64);
      if (!routeId) throw new GuardError(400, 'INVALID_FARE', 'route_id is required.');
      const parentRoute = await env.DB
        .prepare("SELECT id, branch_id FROM fleet_routes WHERE business_id = ? AND id = ? AND (branch_id = ? OR branch_id = '*') LIMIT 1")
        .bind(businessId, routeId, branchId)
        .first<{ id: string; branch_id: string }>();
      if (!parentRoute) throw new GuardError(404, 'ROUTE_NOT_FOUND', 'Route not found.');
      assertFleetParentBranch(ctx, branchId, parentRoute.branch_id, 'Route', true);
      const originStopId = cleanText(body.origin_stop_id, 64) || '*';
      const destinationStopId = cleanText(body.destination_stop_id, 64) || '*';
      for (const stopId of [originStopId, destinationStopId]) {
        if (stopId === '*') continue;
        const stop = await env.DB
          .prepare('SELECT id FROM fleet_route_stops WHERE business_id = ? AND route_id = ? AND id = ? LIMIT 1')
          .bind(businessId, routeId, stopId)
          .first<{ id: string }>();
        if (!stop) throw new GuardError(404, 'ROUTE_STOP_NOT_FOUND', 'Route stop not found.');
      }

      const bandRaw = (cleanText(body.fare_band, 16) || 'STANDARD') as FleetFareBand;
      const fareBand = VALID_FARE_BANDS.has(bandRaw) ? bandRaw : 'STANDARD';
      const fareMinor = Math.max(0, cleanInt(body.fare_minor, 0));
      const minFareMinor = Math.max(0, cleanInt(body.min_fare_minor, fareMinor));
      const maxFareMinor = Math.max(fareMinor, cleanInt(body.max_fare_minor, fareMinor));
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = cleanOptionalIsoDate(body.effective_to);
      const verificationStatus: FleetVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === 0 || body.active === false ? 0 : 1;
      const id = cleanText(body.id, 64) || nextId('ffr');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_fare_tables', id, branchId);
      const nowIso = new Date().toISOString();

      const fareRule: FleetFareTableRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        route_id: routeId,
        origin_stop_id: originStopId,
        destination_stop_id: destinationStopId,
        vehicle_class: cleanText(body.vehicle_class, 24) || '*',
        fare_band: fareBand,
        fare_minor: fareMinor,
        min_fare_minor: minFareMinor,
        max_fare_minor: maxFareMinor,
        tax_code: cleanText(body.tax_code, 32),
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        active,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, fare_rule: fareRule };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fleet_fare_tables (
              id, business_id, branch_id, route_id, origin_stop_id, destination_stop_id,
              vehicle_class, fare_band, fare_minor, min_fare_minor, max_fare_minor, tax_code,
              effective_from, effective_to, verification_status, active, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              origin_stop_id = excluded.origin_stop_id,
              destination_stop_id = excluded.destination_stop_id,
              vehicle_class = excluded.vehicle_class,
              fare_band = excluded.fare_band,
              fare_minor = excluded.fare_minor,
              min_fare_minor = excluded.min_fare_minor,
              max_fare_minor = excluded.max_fare_minor,
              tax_code = excluded.tax_code,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            routeId,
            fareRule.origin_stop_id,
            fareRule.destination_stop_id,
            fareRule.vehicle_class,
            fareBand,
            fareMinor,
            minFareMinor,
            maxFareMinor,
            fareRule.tax_code,
            effectiveFrom,
            effectiveTo,
            verificationStatus,
            active,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_fare_tables',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 12. Create / Update Scheduled Trip
    router.post('/api/v2/fleet/trips', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const routeId = cleanText(body.route_id, 64);
      const vehicleId = cleanText(body.vehicle_id, 64);
      if (!routeId || !vehicleId) {
        throw new GuardError(400, 'INVALID_TRIP', 'route_id and vehicle_id are required.');
      }

      const [route, vehicle] = await Promise.all([
        env.DB
          .prepare("SELECT id, branch_id FROM fleet_routes WHERE business_id = ? AND id = ? AND (branch_id = ? OR branch_id = '*') LIMIT 1")
          .bind(businessId, routeId, branchId)
          .first<{ id: string; branch_id: string }>(),
        env.DB
          .prepare('SELECT * FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, vehicleId, branchId)
          .first<FleetVehicleRecord>(),
      ]);
      if (!route) throw new GuardError(404, 'ROUTE_NOT_FOUND', 'Route not found.');
      assertFleetParentBranch(ctx, branchId, route.branch_id, 'Route', true);
      if (!vehicle) throw new GuardError(404, 'VEHICLE_NOT_FOUND', 'Vehicle not found.');
      const driverId = cleanText(body.driver_id, 64);
      if (driverId) {
        const driver = await env.DB
          .prepare('SELECT id FROM fleet_drivers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, driverId, branchId)
          .first<{ id: string }>();
        if (!driver) throw new GuardError(404, 'DRIVER_NOT_FOUND', 'Driver not found.');
      }

      const tripDate = cleanIsoDate(body.trip_date, todayIsoDate());
      const departureTime = cleanText(body.departure_time, 16) || '08:00';
      const etaTime = cleanText(body.eta_time, 16);
      const dirRaw = (cleanText(body.direction, 16) || 'OUTBOUND') as FleetTripDirection;
      const direction = VALID_TRIP_DIRS.has(dirRaw) ? dirRaw : 'OUTBOUND';
      const bandRaw = (cleanText(body.fare_band, 16) || 'STANDARD') as FleetFareBand;
      const fareBand = VALID_FARE_BANDS.has(bandRaw) ? bandRaw : 'STANDARD';
      const seatsTotal = Math.max(
        1,
        Math.min(100, cleanInt(body.seats_total, vehicle.seat_capacity))
      );
      const seatMapJson =
        cleanText(body.seat_map_json, 8000) ||
        vehicle.seat_layout_json ||
        JSON.stringify(generateSeatLayout(seatsTotal, vehicle.vehicle_class));
      const tripNo = cleanText(body.trip_no, 32)?.toUpperCase() || genFleetNo('TRP');
      const id = cleanText(body.id, 64) || nextId('ftrp');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_trips', id, branchId);
      const nowIso = new Date().toISOString();

      const trip: FleetTripRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        trip_no: tripNo,
        route_id: routeId,
        vehicle_id: vehicleId,
        driver_id: driverId,
        trip_date: tripDate,
        departure_time: departureTime,
        eta_time: etaTime,
        direction,
        fare_band: fareBand,
        seats_total: seatsTotal,
        seat_map_json: seatMapJson,
        start_odometer_km:
          body.start_odometer_km !== undefined && body.start_odometer_km !== null
            ? Math.max(0, cleanInt(body.start_odometer_km, vehicle.current_odometer_km))
            : vehicle.current_odometer_km,
        end_odometer_km:
          body.end_odometer_km !== undefined && body.end_odometer_km !== null
            ? Math.max(0, cleanInt(body.end_odometer_km, 0))
            : null,
        stage_levy_minor: Math.max(0, cleanInt(body.stage_levy_minor, 0)),
        other_expense_minor: Math.max(0, cleanInt(body.other_expense_minor, 0)),
        expense_journal_id: null,
        status: 'SCHEDULED',
        notes: cleanText(body.notes, 240),
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, trip };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fleet_trips (
              id, business_id, branch_id, trip_no, route_id, vehicle_id, driver_id,
              trip_date, departure_time, eta_time, direction, fare_band, seats_total, seat_map_json,
              start_odometer_km, end_odometer_km, stage_levy_minor, other_expense_minor,
              expense_journal_id, status, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            businessId,
            branchId,
            tripNo,
            routeId,
            vehicleId,
            trip.driver_id,
            tripDate,
            departureTime,
            etaTime,
            direction,
            fareBand,
            seatsTotal,
            seatMapJson,
            trip.start_odometer_km,
            trip.end_odometer_km,
            trip.stage_levy_minor,
            trip.other_expense_minor,
            null,
            trip.notes,
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'fleet_trips', id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 13. Update Trip Status / Odometer / Stage Levies + Post Stage Levy & Flat-Trip Commission Journals
    router.post('/api/v2/fleet/trips/status', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const tripId = cleanText(body.trip_id, 64);
      const statusRaw = cleanText(body.status, 16) as FleetTripStatus;
      if (!tripId || !statusRaw || !VALID_TRIP_STATUSES.has(statusRaw)) {
        throw new GuardError(400, 'INVALID_TRIP_STATUS', 'Valid trip_id and status are required.');
      }

      const [trip, policiesRes, commRulesRes] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM fleet_trips WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, tripId, branchId)
          .first<FleetTripRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_policy_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetPolicyRuleRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_commission_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetCommissionRuleRecord>(),
      ]);
      if (!trip) throw new GuardError(404, 'TRIP_NOT_FOUND', 'Trip not found.');

      const nowIso = new Date().toISOString();
      const startOdo =
        body.start_odometer_km !== undefined && body.start_odometer_km !== null
          ? Math.max(0, cleanInt(body.start_odometer_km, 0))
          : trip.start_odometer_km;
      const endOdo =
        body.end_odometer_km !== undefined && body.end_odometer_km !== null
          ? Math.max(0, cleanInt(body.end_odometer_km, 0))
          : trip.end_odometer_km;
      if (startOdo != null && endOdo != null && endOdo < startOdo) {
        throw new GuardError(
          400,
          'INVALID_ODOMETER',
          'end_odometer_km cannot be less than start_odometer_km.'
        );
      }

      const stageLevyMinor =
        body.stage_levy_minor !== undefined
          ? Math.max(0, cleanInt(body.stage_levy_minor, 0))
          : trip.stage_levy_minor;
      const otherExpMinor =
        body.other_expense_minor !== undefined
          ? Math.max(0, cleanInt(body.other_expense_minor, 0))
          : trip.other_expense_minor;
      const payRaw = (cleanText(body.payment_method, 16) || 'cash') as FleetPaymentMethod;
      const payMethod = VALID_PAY_METHODS.has(payRaw) ? payRaw : 'cash';

      await ensureFleetCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];
      let expenseJournalId = trip.expense_journal_id;

      try {
        if (
          !expenseJournalId &&
          stageLevyMinor + otherExpMinor > 0 &&
          (statusRaw === 'DEPARTED' || statusRaw === 'COMPLETED')
        ) {
          const levyAcct =
            resolveEffectiveFleetPolicy(policiesRes.results || [], {
              business_id: businessId,
              branch_id: branchId,
              rule_key: 'STAGE_LEVY_ACCOUNT',
              as_of_date: trip.trip_date,
              fallback_text: '5225',
            }).value_text || '5225';
          const jSpec = buildFleetStageLevyJournalInput({
            businessId,
            legalEntityId,
            branchId,
            entryDate: trip.trip_date,
            tripId: trip.id,
            tripNo: trip.trip_no,
            stageLevyMinor,
            otherExpenseMinor: otherExpMinor,
            paymentMethod: payMethod,
            stageLevyAccountCode: levyAcct,
            createdBy: actorUid,
          });
          const jBuild = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jSpec.journal_input,
            `${idempotencyKey}:levy`
          );
          expenseJournalId = jBuild.journal_id;
          stmts.push(...jBuild.statements);
        }

        // If completed and driver has FLAT_PER_TRIP_MINOR commission rule, accrue if not yet accrued for trip
        if (statusRaw === 'COMPLETED' && trip.driver_id) {
          const rule = resolveEffectiveDriverCommissionRule(commRulesRes.results || [], {
            business_id: businessId,
            branch_id: branchId,
            driver_id: trip.driver_id,
            route_id: trip.route_id,
            as_of_date: trip.trip_date,
          });
          if (rule && rule.commission_type === 'FLAT_PER_TRIP_MINOR') {
            const existingTripComm = await env.DB
              .prepare(
                "SELECT id FROM fleet_commission_entries WHERE business_id = ? AND trip_id = ? AND branch_id = ? AND ticket_id IS NULL AND status != 'REVERSED' LIMIT 1"
              )
              .bind(businessId, trip.id, branchId)
              .first<{ id: string }>();
            if (!existingTripComm) {
              const driver = await env.DB
                .prepare('SELECT id, full_name FROM fleet_drivers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
                .bind(businessId, trip.driver_id, branchId)
                .first<{ id: string; full_name: string }>();
              if (driver) {
                const comm = computeDriverCommissionMinor({
                  base_fare_minor: 0,
                  rule,
                });
                if (comm.commission_minor > 0) {
                  const ceId = nextId('fce');
                  const jComm = buildFleetCommissionAccrualJournalInput({
                    businessId,
                    legalEntityId,
                    branchId,
                    entryDate: trip.trip_date,
                    commissionEntryId: ceId,
                    tripId: trip.id,
                    driverName: driver.full_name,
                    commissionMinor: comm.commission_minor,
                    createdBy: actorUid,
                  });
                  const jBuild = await buildJournalStatementsForBusiness(
                    env.DB,
                    businessId,
                    jComm.journal_input,
                    `${idempotencyKey}:tripcomm:${ceId}`
                  );
                  stmts.push(...jBuild.statements);
                  stmts.push(
                    env.DB
                      .prepare(
                        `INSERT INTO fleet_commission_entries (
                          id, business_id, branch_id, driver_id, driver_name, trip_id, ticket_id,
                          entry_date, gross_fare_minor, commission_bps, commission_minor, status,
                          accrual_journal_id, payout_journal_id, paid_at, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?, 'ACCRUED', ?, NULL, NULL, ?)`
                      )
                      .bind(
                        ceId,
                        businessId,
                        branchId,
                        driver.id,
                        driver.full_name,
                        trip.id,
                        trip.trip_date,
                        comm.commission_bps,
                        comm.commission_minor,
                        jBuild.journal_id,
                        nowIso
                      )
                  );
                }
              }
            }
          }
        }
      } catch (err) {
        rethrowDomainError(err);
      }

      stmts.push(
        env.DB
          .prepare(
            `UPDATE fleet_trips
             SET status = ?, start_odometer_km = ?, end_odometer_km = ?,
                 stage_levy_minor = ?, other_expense_minor = ?, expense_journal_id = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            statusRaw,
            startOdo ?? null,
            endOdo ?? null,
            stageLevyMinor,
            otherExpMinor,
            expenseJournalId ?? null,
            nowIso,
            businessId,
            tripId,
            branchId
          )
      );

      if (endOdo != null) {
        stmts.push(
          env.DB
            .prepare(
              'UPDATE fleet_vehicles SET current_odometer_km = MAX(current_odometer_km, ?), updated_at = ? WHERE business_id = ? AND id = ? AND branch_id = ?'
            )
            .bind(endOdo, nowIso, businessId, trip.vehicle_id, branchId)
        );
      }

      const updated: FleetTripRecord = {
        ...trip,
        status: statusRaw,
        start_odometer_km: startOdo,
        end_odometer_km: endOdo,
        stage_levy_minor: stageLevyMinor,
        other_expense_minor: otherExpMinor,
        expense_journal_id: expenseJournalId,
        updated_at: nowIso,
      };
      const result = { ok: true, trip: updated };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_trips',
          tripId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result);
    });

    // Helper function logic inlined for ticket issuance (used by both single sell and offline batch sync)
    async function issueTicketStatements(opts: {
      db: Env['DB'];
      businessId: string;
      legalEntityId: string;
      branchId: string;
      actorUid: string;
      trip: FleetTripRecord;
      vehicle: FleetVehicleRecord;
      route: FleetRouteRecord;
      stops: FleetRouteStopRecord[];
      driver: FleetDriverRecord | null;
      policies: FleetPolicyRuleRecord[];
      taxRules: FleetTaxRuleRecord[];
      fareTables: FleetFareTableRecord[];
      commRules: FleetCommissionRuleRecord[];
      payload: Record<string, unknown>;
      issuedOffline: number;
      idempotencyKey: string;
      existingSeatsByTripSeat?: Map<string, { id: string; ticket_uuid: string }>;
      deferJournalBuild?: boolean;
    }): Promise<{
      ticket: FleetTicketRecord;
      stmts: D1Statement[];
      pendingJournals: BusinessJournalBuildInput[];
      journalSlots: Array<{ journalIndex: number; beforeStatementIndex: number }>;
    }> {
      const seatNo = cleanText(opts.payload.seat_no, 16);
      const passengerName = cleanText(opts.payload.passenger_name, 80);
      if (!seatNo || !passengerName) {
        throw new FleetDomainError('INVALID_TICKET', 'seat_no and passenger_name are required.');
      }

      const ticketUuid = cleanText(opts.payload.ticket_uuid, 80) || nextId('tuuid');
      const existingSeat = opts.existingSeatsByTripSeat
        ? opts.existingSeatsByTripSeat.get(JSON.stringify([opts.trip.id, seatNo])) || null
        : await opts.db
            .prepare(
              "SELECT id, ticket_uuid FROM fleet_tickets WHERE business_id = ? AND branch_id = ? AND trip_id = ? AND seat_no = ? AND boarding_status != 'VOID' LIMIT 1"
            )
            .bind(opts.businessId, opts.branchId, opts.trip.id, seatNo)
            .first<{ id: string; ticket_uuid: string }>();
      if (existingSeat && existingSeat.ticket_uuid !== ticketUuid) {
        throw new FleetDomainError(
          'SEAT_TAKEN',
          `Seat ${seatNo} on trip ${opts.trip.trip_no} is already booked.`,
          409
        );
      }

      const issuedAt = cleanText(opts.payload.issued_at, 40) || new Date().toISOString();
      const entryDate = cleanIsoDate(issuedAt.slice(0, 10), opts.trip.trip_date);
      const bandRaw = (cleanText(opts.payload.fare_band, 16) || opts.trip.fare_band) as FleetFareBand;
      const fareBand = VALID_FARE_BANDS.has(bandRaw) ? bandRaw : opts.trip.fare_band;

      const originStopId = cleanText(opts.payload.origin_stop_id, 64);
      const destStopId = cleanText(opts.payload.destination_stop_id, 64);
      const origStop = originStopId ? opts.stops.find((s) => s.id === originStopId) : undefined;
      const destStop = destStopId ? opts.stops.find((s) => s.id === destStopId) : undefined;
      const originStageName =
        cleanText(opts.payload.origin_stage_name, 64) ||
        origStop?.stage_name ||
        opts.route.origin_town;
      const destStageName =
        cleanText(opts.payload.destination_stage_name, 64) ||
        destStop?.stage_name ||
        opts.route.destination_town;

      const resolvedFare = resolveStageFareMinor({
        business_id: opts.businessId,
        branch_id: opts.branchId,
        fare_tables: opts.fareTables,
        route: opts.route,
        stops: opts.stops,
        origin_stop_id: originStopId,
        destination_stop_id: destStopId,
        vehicle_class: opts.vehicle.vehicle_class,
        fare_band: fareBand,
        as_of_date: entryDate,
      });

      const grossFareMinor =
        opts.payload.gross_fare_minor !== undefined && Number(opts.payload.gross_fare_minor) > 0
          ? cleanInt(opts.payload.gross_fare_minor, 0)
          : resolvedFare.fare_minor;
      if (grossFareMinor <= 0) {
        throw new FleetDomainError(
          'FARE_NOT_CONFIGURED',
          'No fare configured for this route/stage. Set a fare rule or specify gross_fare_minor.'
        );
      }

      const defaultTaxCode =
        resolveEffectiveFleetPolicy(opts.policies, {
          business_id: opts.businessId,
          branch_id: opts.branchId,
          rule_key: 'DEFAULT_TAX_CODE',
          as_of_date: entryDate,
          fallback_text: 'FLEET_PSV_EXEMPT',
        }).value_text || 'FLEET_PSV_EXEMPT';
      const taxCode =
        cleanText(opts.payload.tax_code, 32) ||
        resolvedFare.tax_code ||
        (fareBand === 'PARCEL' ? 'FLEET_PARCEL_VAT' : defaultTaxCode);
      const taxRule = resolveEffectiveFleetTaxRule(opts.taxRules, {
        business_id: opts.businessId,
        branch_id: opts.branchId,
        tax_code: taxCode,
        as_of_date: entryDate,
      });
      const split = computeTaxSplitMinor({
        amount_minor: grossFareMinor,
        rate_bps: taxRule ? Number(taxRule.rate_bps || 0) : 0,
        tax_inclusive: taxRule ? Number(taxRule.tax_inclusive) !== 0 : true,
      });

      const payRaw = (cleanText(opts.payload.payment_method, 16) || 'cash') as FleetPaymentMethod;
      const paymentMethod = VALID_PAY_METHODS.has(payRaw) ? payRaw : 'cash';
      const ticketId = nextId('ftkt');
      const ticketNo = cleanText(opts.payload.ticket_no, 32)?.toUpperCase() || genFleetNo('TKT');
      const nowIso = new Date().toISOString();

      const revAcct =
        resolveEffectiveFleetPolicy(opts.policies, {
          business_id: opts.businessId,
          branch_id: opts.branchId,
          rule_key: 'ROUTE_REVENUE_ACCOUNT',
          as_of_date: entryDate,
          fallback_text: '4020',
        }).value_text || '4020';
      const parcelRevAcct =
        resolveEffectiveFleetPolicy(opts.policies, {
          business_id: opts.businessId,
          branch_id: opts.branchId,
          rule_key: 'PARCEL_REVENUE_ACCOUNT',
          as_of_date: entryDate,
          fallback_text: '4025',
        }).value_text || '4025';

      const jSale = buildFleetTicketJournalInput({
        businessId: opts.businessId,
        legalEntityId: opts.legalEntityId,
        branchId: opts.branchId,
        entryDate,
        ticketId,
        ticketNo,
        fareBand,
        paymentMethod,
        grossFareMinor: split.gross_minor,
        netFareMinor: split.net_minor,
        taxMinor: split.tax_minor,
        revenueAccountCode: revAcct,
        parcelRevenueAccountCode: parcelRevAcct,
        taxOutputAccountCode: taxRule?.output_account_code || '2100',
        createdBy: opts.actorUid,
      });
      const pendingJournals: BusinessJournalBuildInput[] = [];
      const journalSlots: Array<{ journalIndex: number; beforeStatementIndex: number }> = [];
      const saleJournalKey = `${opts.idempotencyKey}:tkt:${ticketUuid}`;
      const saleJournalId = jSale.journal_input.id || nextId('jrn');
      jSale.journal_input.id = saleJournalId;
      const stmts: D1Statement[] = [];
      if (opts.deferJournalBuild) {
        journalSlots.push({ journalIndex: pendingJournals.length, beforeStatementIndex: 0 });
        pendingJournals.push({ journalInput: jSale.journal_input, idempotencyKey: saleJournalKey });
      } else {
        const saleBuild = await buildJournalStatementsForBusiness(
          opts.db,
          opts.businessId,
          jSale.journal_input,
          saleJournalKey
        );
        stmts.push(...saleBuild.statements);
      }

      const ticket: FleetTicketRecord = {
        id: ticketId,
        business_id: opts.businessId,
        branch_id: opts.branchId,
        trip_id: opts.trip.id,
        ticket_no: ticketNo,
        ticket_uuid: ticketUuid,
        route_id: opts.route.id,
        vehicle_id: opts.vehicle.id,
        origin_stop_id: originStopId,
        destination_stop_id: destStopId,
        origin_stage_name: originStageName,
        destination_stage_name: destStageName,
        seat_no: seatNo,
        passenger_name: passengerName,
        passenger_phone: cleanText(opts.payload.passenger_phone, 32),
        next_of_kin_name: cleanText(opts.payload.next_of_kin_name, 80),
        next_of_kin_phone: cleanText(opts.payload.next_of_kin_phone, 32),
        fare_band: fareBand,
        gross_fare_minor: split.gross_minor,
        tax_minor: split.tax_minor,
        net_fare_minor: split.net_minor,
        tax_code: taxCode,
        payment_method: paymentMethod,
        payment_ref: cleanText(opts.payload.payment_ref, 64),
        boarding_status: 'BOOKED',
        issued_offline: opts.issuedOffline,
        issued_at: issuedAt,
        journal_id: saleJournalId,
        void_journal_id: null,
        void_reason: null,
        created_by: opts.actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      stmts.push(
        opts.db
          .prepare(
            `INSERT INTO fleet_tickets (
              id, business_id, branch_id, trip_id, ticket_no, ticket_uuid, route_id, vehicle_id,
              origin_stop_id, destination_stop_id, origin_stage_name, destination_stage_name,
              seat_no, passenger_name, passenger_phone, next_of_kin_name, next_of_kin_phone,
              fare_band, gross_fare_minor, tax_minor, net_fare_minor, tax_code,
              payment_method, payment_ref, boarding_status, issued_offline, issued_at,
              journal_id, void_journal_id, void_reason, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'BOOKED', ?, ?, ?, NULL, NULL, ?, ?, ?, ?)`
          )
          .bind(
            ticketId,
            opts.businessId,
            opts.branchId,
            opts.trip.id,
            ticketNo,
            ticketUuid,
            opts.route.id,
            opts.vehicle.id,
            originStopId,
            destStopId,
            originStageName,
            destStageName,
            seatNo,
            passengerName,
            ticket.passenger_phone,
            ticket.next_of_kin_name,
            ticket.next_of_kin_phone,
            fareBand,
            split.gross_minor,
            split.tax_minor,
            split.net_minor,
            taxCode,
            paymentMethod,
            ticket.payment_ref,
            opts.issuedOffline,
            issuedAt,
            saleJournalId,
            ticketUuid,
            opts.actorUid,
            nowIso,
            nowIso
          )
      );

      // Driver commission accrual (PERCENT_BPS or FLAT_PER_SEAT_MINOR)
      if (opts.driver) {
        const commRule = resolveEffectiveDriverCommissionRule(opts.commRules, {
          business_id: opts.businessId,
          branch_id: opts.branchId,
          driver_id: opts.driver.id,
          route_id: opts.route.id,
          as_of_date: entryDate,
        });
        if (!commRule || commRule.commission_type !== 'FLAT_PER_TRIP_MINOR') {
          const policyDefaultBps = resolveEffectiveFleetPolicy(opts.policies, {
            business_id: opts.businessId,
            branch_id: opts.branchId,
            rule_key: 'DEFAULT_COMMISSION_BPS',
            as_of_date: entryDate,
            fallback_int: 0,
          }).value_int;
          const comm = computeDriverCommissionMinor({
            base_fare_minor: split.net_minor,
            seats_count: 1,
            rule: commRule,
            driver_default_bps: opts.driver.default_commission_bps,
            policy_default_bps: policyDefaultBps,
          });
          if (comm.commission_minor > 0) {
            const ceId = nextId('fce');
            const commExpAcct =
              resolveEffectiveFleetPolicy(opts.policies, {
                business_id: opts.businessId,
                branch_id: opts.branchId,
                rule_key: 'COMMISSION_EXPENSE_ACCOUNT',
                as_of_date: entryDate,
                fallback_text: '5215',
              }).value_text || '5215';
            const jComm = buildFleetCommissionAccrualJournalInput({
              businessId: opts.businessId,
              legalEntityId: opts.legalEntityId,
              branchId: opts.branchId,
              entryDate,
              commissionEntryId: ceId,
              tripId: opts.trip.id,
              driverName: opts.driver.full_name,
              commissionMinor: comm.commission_minor,
              commissionExpenseAccountCode: commExpAcct,
              createdBy: opts.actorUid,
            });
            const commissionJournalKey = `${opts.idempotencyKey}:comm:${ticketUuid}`;
            const commissionJournalId = jComm.journal_input.id || nextId('jrn');
            jComm.journal_input.id = commissionJournalId;
            if (opts.deferJournalBuild) {
              journalSlots.push({
                journalIndex: pendingJournals.length,
                beforeStatementIndex: stmts.length,
              });
              pendingJournals.push({
                journalInput: jComm.journal_input,
                idempotencyKey: commissionJournalKey,
              });
            } else {
              const commBuild = await buildJournalStatementsForBusiness(
                opts.db,
                opts.businessId,
                jComm.journal_input,
                commissionJournalKey
              );
              stmts.push(...commBuild.statements);
            }
            stmts.push(
              opts.db
                .prepare(
                  `INSERT INTO fleet_commission_entries (
                    id, business_id, branch_id, driver_id, driver_name, trip_id, ticket_id,
                    entry_date, gross_fare_minor, commission_bps, commission_minor, status,
                    accrual_journal_id, payout_journal_id, paid_at, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACCRUED', ?, NULL, NULL, ?)`
                )
                .bind(
                  ceId,
                  opts.businessId,
                  opts.branchId,
                  opts.driver.id,
                  opts.driver.full_name,
                  opts.trip.id,
                  ticketId,
                  entryDate,
                  split.net_minor,
                  comm.commission_bps,
                  comm.commission_minor,
                  commissionJournalId,
                  nowIso
                )
            );
          }
        }
      }

      return { ticket, stmts, pendingJournals, journalSlots };
    }

    // 14. Issue Single Ticket
    router.post('/api/v2/fleet/tickets', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const tripId = cleanText(body.trip_id, 64);
      if (!tripId) throw new GuardError(400, 'INVALID_TICKET', 'trip_id is required.');

      await ensureFleetCoaAccounts(env.DB, businessId);
      await ensureFleetDefaultsSeeded(env.DB, businessId, actorUid);

      const [trip, policiesRes, taxRes, fareRes, commRulesRes] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM fleet_trips WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, tripId, branchId)
          .first<FleetTripRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_policy_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetPolicyRuleRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_tax_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetTaxRuleRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_fare_tables WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 100"
          )
          .bind(businessId, branchId)
          .all<FleetFareTableRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_commission_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetCommissionRuleRecord>(),
      ]);
      if (!trip) throw new GuardError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
      const [statusVehicle, statusRoute, statusDriver] = await Promise.all([
        env.DB
          .prepare('SELECT id FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, trip.vehicle_id, branchId)
          .first<{ id: string }>(),
        env.DB
          .prepare("SELECT id, branch_id FROM fleet_routes WHERE business_id = ? AND id = ? AND (branch_id = ? OR branch_id = '*') LIMIT 1")
          .bind(businessId, trip.route_id, branchId)
          .first<{ id: string; branch_id: string }>(),
        trip.driver_id
          ? env.DB
              .prepare('SELECT id FROM fleet_drivers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
              .bind(businessId, trip.driver_id, branchId)
              .first<{ id: string }>()
          : Promise.resolve(null),
      ]);
      if (!statusVehicle || !statusRoute || (trip.driver_id && !statusDriver)) {
        throw new GuardError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
      }
      assertFleetParentBranch(ctx, branchId, statusRoute.branch_id, 'Route', true);
      if (trip.status === 'CANCELLED') {
        throw new GuardError(409, 'TRIP_CANCELLED', 'Cannot issue tickets on a cancelled trip.');
      }

      const [vehicle, route, stopsRes, driver] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, trip.vehicle_id, branchId)
          .first<FleetVehicleRecord>(),
        env.DB
          .prepare("SELECT * FROM fleet_routes WHERE business_id = ? AND id = ? AND (branch_id = ? OR branch_id = '*') LIMIT 1")
          .bind(businessId, trip.route_id, branchId)
          .first<FleetRouteRecord>(),
        env.DB
          .prepare(
            'SELECT * FROM fleet_route_stops WHERE business_id = ? AND route_id = ? ORDER BY stop_order ASC LIMIT 50'
          )
          .bind(businessId, trip.route_id)
          .all<FleetRouteStopRecord>(),
        trip.driver_id
          ? env.DB
              .prepare('SELECT * FROM fleet_drivers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
              .bind(businessId, trip.driver_id, branchId)
              .first<FleetDriverRecord>()
          : Promise.resolve(null),
      ]);
      if (!vehicle) throw new GuardError(404, 'VEHICLE_NOT_FOUND', 'Trip vehicle not found.');
      if (!route) throw new GuardError(404, 'ROUTE_NOT_FOUND', 'Trip route not found.');
      assertFleetParentBranch(ctx, branchId, route.branch_id, 'Route', true);
      if (trip.driver_id && !driver) throw new GuardError(404, 'DRIVER_NOT_FOUND', 'Trip driver not found.');

      let out;
      try {
        out = await issueTicketStatements({
          db: env.DB,
          businessId,
          legalEntityId,
          branchId,
          actorUid,
          trip,
          vehicle,
          route,
          stops: stopsRes.results || [],
          driver,
          policies: policiesRes.results || [],
          taxRules: taxRes.results || [],
          fareTables: fareRes.results || [],
          commRules: commRulesRes.results || [],
          payload: body,
          issuedOffline: body.issued_offline === 1 || body.issued_offline === true ? 1 : 0,
          idempotencyKey,
        });
      } catch (err) {
        rethrowDomainError(err);
      }

      const nowIso = new Date().toISOString();
      const result = { ok: true, ticket: out.ticket };
      out.stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_tickets',
          out.ticket.id,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, out.stmts);

      return jsonResponse(result, 201);
    });

    // 15. Idempotent Offline Ticket Batch Sync
    router.post('/api/v2/fleet/tickets/sync-batch', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const rawItems = Array.isArray(body.tickets)
        ? (body.tickets as Array<Record<string, unknown>>).slice(0, 50)
        : [];
      if (rawItems.length === 0) {
        return jsonResponse({ ok: true, synced_count: 0, conflict_count: 0, results: [] });
      }

      await ensureFleetCoaAccounts(env.DB, businessId);
      await ensureFleetDefaultsSeeded(env.DB, businessId, actorUid);

      const [policiesRes, taxRes, fareRes, commRulesRes] = await Promise.all([
        env.DB
          .prepare(
            "SELECT * FROM fleet_policy_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetPolicyRuleRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_tax_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetTaxRuleRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_fare_tables WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 120"
          )
          .bind(businessId, branchId)
          .all<FleetFareTableRecord>(),
        env.DB
          .prepare(
            "SELECT * FROM fleet_commission_rules WHERE business_id = ? AND active = 1 AND (branch_id = ? OR branch_id = '*') ORDER BY effective_from DESC LIMIT 50"
          )
          .bind(businessId, branchId)
          .all<FleetCommissionRuleRecord>(),
      ]);

      const normalizedItems = rawItems.map((item) => ({
        item,
        ticketUuid: cleanText(item.ticket_uuid, 80) || nextId('tuuid'),
        tripId: cleanText(item.trip_id, 64) || '',
        seatNo: cleanText(item.seat_no, 16) || '',
      }));
      const ticketUuids = [...new Set(normalizedItems.map((entry) => entry.ticketUuid))];
      let existingTicketsByUuid: Map<string, FleetTicketRecord> | null = null;
      try {
        const existingTicketsRes = await env.DB.prepare(
          `SELECT * FROM fleet_tickets
           WHERE business_id = ? AND ticket_uuid IN (${ticketUuids.map(() => '?').join(', ')})`
        ).bind(businessId, ...ticketUuids).all<FleetTicketRecord>();
        existingTicketsByUuid = new Map(
          (existingTicketsRes.results || []).map((ticket) => [ticket.ticket_uuid, ticket])
        );
      } catch {
        // Preserve per-ticket failure isolation if the optional bulk prefetch fails.
        existingTicketsByUuid = null;
      }

      const seatPairs = [...new Map(
        normalizedItems
          .filter((entry) => entry.tripId && entry.seatNo)
          .map((entry) => [
            JSON.stringify([entry.tripId, entry.seatNo]),
            { tripId: entry.tripId, seatNo: entry.seatNo },
          ])
      ).values()];
      const seatPairChunks: Array<Array<{ tripId: string; seatNo: string }>> = [];
      for (let i = 0; i < seatPairs.length; i += 40) {
        seatPairChunks.push(seatPairs.slice(i, i + 40));
      }
      let existingSeatsByTripSeat: Map<string, { id: string; ticket_uuid: string }> | undefined;
      try {
        const seatLookupResults = await Promise.all(seatPairChunks.map((chunk) =>
          env.DB.prepare(
            `SELECT id, ticket_uuid, trip_id, seat_no
             FROM fleet_tickets
             WHERE business_id = ? AND branch_id = ? AND boarding_status != 'VOID'
               AND (${chunk.map(() => '(trip_id = ? AND seat_no = ?)').join(' OR ')})`
          ).bind(
            businessId,
            branchId,
            ...chunk.flatMap((pair) => [pair.tripId, pair.seatNo])
          ).all<{ id: string; ticket_uuid: string; trip_id: string; seat_no: string }>()
        ));
        existingSeatsByTripSeat = new Map(
          seatLookupResults
            .flatMap((result) => result.results || [])
            .map((ticket) => [
              JSON.stringify([ticket.trip_id, ticket.seat_no]),
              { id: ticket.id, ticket_uuid: ticket.ticket_uuid },
            ])
        );
      } catch {
        // Fall back to the original per-ticket seat check on bulk-read failure.
        existingSeatsByTripSeat = undefined;
      }

      const tripCache = new Map<string, FleetTripRecord | null>();
      const vehicleCache = new Map<string, FleetVehicleRecord | null>();
      const routeCache = new Map<string, FleetRouteRecord | null>();
      const stopsCache = new Map<string, FleetRouteStopRecord[]>();
      const driverCache = new Map<string, FleetDriverRecord | null>();

      // Prefetch all trip metadata in bounded set-based reads for this <=50-ticket request.
      // If any optional bulk read fails, leave that cache empty so the existing per-resource
      // fallback below preserves the original per-ticket failure isolation.
      const tripIds = [...new Set(normalizedItems.map((entry) => entry.tripId).filter(Boolean))];
      const tripRowsById = new Map<string, FleetTripRecord>();
      let tripMetadataPrefetchSucceeded = false;
      if (tripIds.length > 0) {
        try {
          const tripRes = await env.DB
            .prepare(
              `SELECT * FROM fleet_trips
               WHERE business_id = ? AND branch_id = ?
                 AND id IN (${tripIds.map(() => '?').join(', ')})`
            )
            .bind(businessId, branchId, ...tripIds)
            .all<FleetTripRecord>();
          for (const trip of tripRes.results || []) tripRowsById.set(trip.id, trip);
          for (const tripId of tripIds) tripCache.set(tripId, tripRowsById.get(tripId) || null);
          tripMetadataPrefetchSucceeded = true;
        } catch {
          // Fall back to the existing cached per-trip lookup.
        }
      }

      if (tripMetadataPrefetchSucceeded) {
        const trips = [...tripRowsById.values()];
        const vehicleIds = [...new Set(trips.map((trip) => trip.vehicle_id).filter(Boolean))];
        const routeIds = [...new Set(trips.map((trip) => trip.route_id).filter(Boolean))];
        const driverIds = [...new Set(trips.map((trip) => trip.driver_id).filter((id): id is string => Boolean(id)))];

        if (vehicleIds.length > 0) {
          try {
            const vehicleRes = await env.DB
              .prepare(
                `SELECT * FROM fleet_vehicles
                 WHERE business_id = ? AND branch_id = ?
                   AND id IN (${vehicleIds.map(() => '?').join(', ')})`
              )
              .bind(businessId, branchId, ...vehicleIds)
              .all<FleetVehicleRecord>();
            const rows = new Map((vehicleRes.results || []).map((row) => [row.id, row]));
            for (const id of vehicleIds) vehicleCache.set(id, rows.get(id) || null);
          } catch {
            // Fall back to the existing cached per-vehicle lookup.
          }
        }

        if (routeIds.length > 0) {
          try {
            const routeRes = await env.DB
              .prepare(
                `SELECT * FROM fleet_routes
                 WHERE business_id = ? AND (branch_id = ? OR branch_id = '*')
                   AND id IN (${routeIds.map(() => '?').join(', ')})`
              )
              .bind(businessId, branchId, ...routeIds)
              .all<FleetRouteRecord>();
            const rows = new Map((routeRes.results || []).map((row) => [row.id, row]));
            for (const id of routeIds) routeCache.set(id, rows.get(id) || null);
          } catch {
            // Fall back to the existing cached per-route lookup.
          }

          try {
            const stopsRes = await env.DB
              .prepare(
                `SELECT * FROM (
                   SELECT fleet_route_stops.*,
                          ROW_NUMBER() OVER (PARTITION BY route_id ORDER BY stop_order ASC) AS route_stop_row_no
                   FROM fleet_route_stops
                   WHERE business_id = ?
                     AND route_id IN (${routeIds.map(() => '?').join(', ')})
                 )
                 WHERE route_stop_row_no <= 50
                 ORDER BY route_id ASC, stop_order ASC`
              )
              .bind(businessId, ...routeIds)
              .all<FleetRouteStopRecord>();
            const rowsByRoute = new Map<string, FleetRouteStopRecord[]>();
            for (const stop of stopsRes.results || []) {
              const rows = rowsByRoute.get(stop.route_id) || [];
              rows.push(stop);
              rowsByRoute.set(stop.route_id, rows);
            }
            for (const id of routeIds) stopsCache.set(id, rowsByRoute.get(id) || []);
          } catch {
            // Fall back to the existing cached per-route-stops lookup.
          }
        }

        if (driverIds.length > 0) {
          try {
            const driverRes = await env.DB
              .prepare(
                `SELECT * FROM fleet_drivers
                 WHERE business_id = ? AND branch_id = ?
                   AND id IN (${driverIds.map(() => '?').join(', ')})`
              )
              .bind(businessId, branchId, ...driverIds)
              .all<FleetDriverRecord>();
            const rows = new Map((driverRes.results || []).map((row) => [row.id, row]));
            for (const id of driverIds) driverCache.set(id, rows.get(id) || null);
          } catch {
            // Fall back to the existing cached per-driver lookup.
          }
        }
      }

      const claimedSeatsInBatch = new Set<string>();
      const resultsByIndex: Array<FleetOfflineBatchSyncResult | null> = new Array(normalizedItems.length).fill(null);
      const allStmts: D1Statement[] = [];
      const pendingTicketBuilds: Array<{
        resultIndex: number;
        ticketUuid: string;
        batchSeatKey: string;
        out: Awaited<ReturnType<typeof issueTicketStatements>>;
      }> = [];

      for (let normalizedIndex = 0; normalizedIndex < normalizedItems.length; normalizedIndex += 1) {
        const normalized = normalizedItems[normalizedIndex];
        const { item, ticketUuid, tripId, seatNo } = normalized;
        try {
          const existingByUuid = existingTicketsByUuid
            ? existingTicketsByUuid.get(ticketUuid)
            : await env.DB.prepare(
                'SELECT * FROM fleet_tickets WHERE business_id = ? AND ticket_uuid = ? LIMIT 1'
              ).bind(businessId, ticketUuid).first<FleetTicketRecord>();
          if (existingByUuid) {
            assertFleetParentBranch(ctx, branchId, existingByUuid.branch_id, 'Ticket');
            resultsByIndex[normalizedIndex] = {
              ticket_uuid: ticketUuid,
              status: 'SYNCED',
              ticket: existingByUuid,
        };
            continue;
          }

          const batchSeatKey = `${tripId}::${seatNo}`;

          if (!tripCache.has(tripId)) {
            tripCache.set(
              tripId,
              await env.DB
                .prepare('SELECT * FROM fleet_trips WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
                .bind(businessId, tripId, branchId)
                .first<FleetTripRecord>()
            );
          }
          const trip = tripCache.get(tripId) || null;
          if (!trip) {
            resultsByIndex[normalizedIndex] = {
              ticket_uuid: ticketUuid,
              status: 'FAILED',
              error_code: 'TRIP_NOT_FOUND',
              error_message: 'Trip not found.',
        };
            continue;
          }

          if (!vehicleCache.has(trip.vehicle_id)) {
            vehicleCache.set(
              trip.vehicle_id,
              await env.DB
                .prepare('SELECT * FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
                .bind(businessId, trip.vehicle_id, branchId)
                .first<FleetVehicleRecord>()
            );
          }
          if (!routeCache.has(trip.route_id)) {
            routeCache.set(
              trip.route_id,
              await env.DB
                .prepare("SELECT * FROM fleet_routes WHERE business_id = ? AND id = ? AND (branch_id = ? OR branch_id = '*') LIMIT 1")
                .bind(businessId, trip.route_id, branchId)
                .first<FleetRouteRecord>()
            );
          }
          if (!stopsCache.has(trip.route_id)) {
            const sr = await env.DB
              .prepare(
                'SELECT * FROM fleet_route_stops WHERE business_id = ? AND route_id = ? ORDER BY stop_order ASC LIMIT 50'
              )
              .bind(businessId, trip.route_id)
              .all<FleetRouteStopRecord>();
            stopsCache.set(trip.route_id, sr.results || []);
          }
          if (trip.driver_id && !driverCache.has(trip.driver_id)) {
            driverCache.set(
              trip.driver_id,
              await env.DB
                .prepare('SELECT * FROM fleet_drivers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
                .bind(businessId, trip.driver_id, branchId)
                .first<FleetDriverRecord>()
            );
          }

          const vehicle = vehicleCache.get(trip.vehicle_id) || null;
          const route = routeCache.get(trip.route_id) || null;
          if (!vehicle || !route || (trip.driver_id && !driverCache.get(trip.driver_id))) {
            resultsByIndex[normalizedIndex] = {
              ticket_uuid: ticketUuid,
              status: 'FAILED',
              error_code: 'ROUTE_OR_VEHICLE_MISSING',
              error_message: 'Trip vehicle or route missing.',
        };
            continue;
          }

          const out = await issueTicketStatements({
            db: env.DB,
            businessId,
            legalEntityId,
            branchId,
            actorUid,
            trip,
            vehicle,
            route,
            stops: stopsCache.get(trip.route_id) || [],
            driver: trip.driver_id ? driverCache.get(trip.driver_id) || null : null,
            policies: policiesRes.results || [],
            taxRules: taxRes.results || [],
            fareTables: fareRes.results || [],
            commRules: commRulesRes.results || [],
            payload: { ...item, ticket_uuid: ticketUuid },
            issuedOffline: 1,
            idempotencyKey: `${idempotencyKey}:batch`,
            existingSeatsByTripSeat,
            deferJournalBuild: true,
          });
          pendingTicketBuilds.push({ resultIndex: normalizedIndex, ticketUuid, batchSeatKey, out });
        } catch (err) {
          const code =
            err && typeof err === 'object' && 'code' in err
              ? String((err as { code: unknown }).code)
              : 'SYNC_ERROR';
          const message = err instanceof Error ? err.message : 'Failed to sync offline ticket.';
          resultsByIndex[normalizedIndex] = {
            ticket_uuid: ticketUuid,
            status: code === 'SEAT_TAKEN' ? 'CONFLICT' : 'FAILED',
            error_code: code,
            error_message: message,
        };
        }
      }

      const journalRequests = pendingTicketBuilds.flatMap(({ out }) => out.pendingJournals);
      let journalResults: BusinessJournalBuildResult[] = [];
      if (journalRequests.length > 0) {
        try {
          journalResults = await buildJournalStatementsForBusinessBatchSettled(
            env.DB,
            businessId,
            journalRequests
          );
        } catch {
          // If shared context cannot be loaded, retain per-ticket failure isolation
          // with the original single-journal builder as a bounded fallback.
          for (const pending of pendingTicketBuilds) {
            let ticketJournalFailed = false;
            let ticketJournalError: unknown = null;
            for (const entry of pending.out.pendingJournals) {
              if (ticketJournalFailed) {
                journalResults.push({ ok: false, error: ticketJournalError });
                continue;
              }
              try {
                const built = await buildJournalStatementsForBusiness(
                  env.DB,
                  businessId,
                  entry.journalInput,
                  entry.idempotencyKey
                );
                journalResults.push({ ok: true, ...built });
              } catch (error) {
                ticketJournalFailed = true;
                ticketJournalError = error;
                journalResults.push({ ok: false, error });
              }
            }
          }
        }
      }

      let journalOffset = 0;
      for (const pending of pendingTicketBuilds) {
        const journalCount = pending.out.pendingJournals.length;
        const ticketJournalResults = journalResults.slice(journalOffset, journalOffset + journalCount);
        journalOffset += journalCount;
        if (claimedSeatsInBatch.has(pending.batchSeatKey)) {
          resultsByIndex[pending.resultIndex] = {
            ticket_uuid: pending.ticketUuid,
            status: 'CONFLICT',
            error_code: 'SEAT_TAKEN',
            error_message: 'Seat already claimed in sync batch.',
          };
          continue;
        }

        const failedJournal = ticketJournalResults.find((result) => !result.ok);
        if (failedJournal && !failedJournal.ok) {
          const error = failedJournal.error;
          const code =
            error && typeof error === 'object' && 'code' in error
              ? String((error as { code: unknown }).code)
              : 'SYNC_ERROR';
          resultsByIndex[pending.resultIndex] = {
            ticket_uuid: pending.ticketUuid,
            status: code === 'SEAT_TAKEN' ? 'CONFLICT' : 'FAILED',
            error_code: code,
            error_message: error instanceof Error ? error.message : 'Failed to prepare ticket journals.',
          };
          continue;
        }

        const ticketStatements = [...pending.out.stmts];
        for (const slot of [...pending.out.journalSlots].sort(
          (left, right) => right.beforeStatementIndex - left.beforeStatementIndex
        )) {
          const built = ticketJournalResults[slot.journalIndex];
          if (built?.ok) {
            ticketStatements.splice(slot.beforeStatementIndex, 0, ...built.statements);
          }
        }

        claimedSeatsInBatch.add(pending.batchSeatKey);
        allStmts.push(...ticketStatements);
        resultsByIndex[pending.resultIndex] = {
          ticket_uuid: pending.ticketUuid,
          status: 'SYNCED',
          ticket: pending.out.ticket,
        };
      }

      const results = resultsByIndex.filter(
        (result): result is FleetOfflineBatchSyncResult => result !== null
      );

      const nowIso = new Date().toISOString();
      const responseObj = {
        ok: true,
        synced_count: results.filter((r) => r.status === 'SYNCED').length,
        conflict_count: results.filter((r) => r.status === 'CONFLICT').length,
        failed_count: results.filter((r) => r.status === 'FAILED').length,
        results,
      };
      allStmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_tickets',
          `batch_${rawItems.length}`,
          responseObj,
          nowIso
        )
      );
      await runBatches(env.DB, allStmts);

      return jsonResponse(responseObj);
    });

    // 16. Update Ticket Boarding Status
    router.post('/api/v2/fleet/tickets/boarding', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const ticketId = cleanText(body.ticket_id, 64);
      const statusRaw = cleanText(body.boarding_status, 16) as FleetBoardingStatus;
      if (!ticketId || !statusRaw || !VALID_BOARDING_STATUSES.has(statusRaw) || statusRaw === 'VOID') {
        throw new GuardError(400, 'INVALID_BOARDING_STATUS', 'Valid ticket_id and boarding_status required.');
      }

      const ticket = await env.DB
        .prepare('SELECT * FROM fleet_tickets WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, ticketId)
        .first<FleetTicketRecord>();
      if (!ticket) throw new GuardError(404, 'TICKET_NOT_FOUND', 'Ticket not found.');
      const branchId = resolveBranchId(ctx, ticket.branch_id);
      if (body.branch_id != null && resolveBranchId(ctx, body.branch_id) !== branchId) {
        throw new GuardError(404, 'TICKET_NOT_FOUND', 'Ticket not found.');
      }
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      if (ticket.boarding_status === 'VOID') {
        throw new GuardError(409, 'TICKET_VOIDED', 'Cannot update boarding status on a voided ticket.');
      }

      const nowIso = new Date().toISOString();
      const updated: FleetTicketRecord = { ...ticket, boarding_status: statusRaw, updated_at: nowIso };
      const result = { ok: true, ticket: updated };
      await runBatches(env.DB, [
        env.DB
          .prepare('UPDATE fleet_tickets SET boarding_status = ?, updated_at = ? WHERE business_id = ? AND id = ? AND branch_id = ?')
          .bind(statusRaw, nowIso, businessId, ticketId, branchId),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'fleet_tickets', ticketId, result, nowIso),
      ]);
      return jsonResponse(result);
    });

    // 17. Void Ticket + Post Balanced Reversal Journal + Reverse Commission Accrual
    router.post('/api/v2/fleet/tickets/void', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.void');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ticketId = cleanText(body.ticket_id, 64);
      const voidReason = cleanText(body.void_reason, 180) || 'Passenger cancellation / refund';
      if (!ticketId) throw new GuardError(400, 'INVALID_VOID', 'ticket_id is required.');

      const ticket = await env.DB
        .prepare('SELECT * FROM fleet_tickets WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
        .bind(businessId, ticketId, branchId)
        .first<FleetTicketRecord>();
      if (!ticket) throw new GuardError(404, 'TICKET_NOT_FOUND', 'Ticket not found.');
      const parentTrip = await env.DB
        .prepare('SELECT id FROM fleet_trips WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
        .bind(businessId, ticket.trip_id, branchId)
        .first<{ id: string }>();
      if (!parentTrip) throw new GuardError(404, 'TICKET_NOT_FOUND', 'Ticket not found.');
      if (ticket.boarding_status === 'VOID') {
        throw new GuardError(409, 'ALREADY_VOIDED', 'Ticket is already voided.');
      }

      const voidDate = cleanIsoDate(body.void_date, todayIsoDate());
      const nowIso = new Date().toISOString();
      await ensureFleetCoaAccounts(env.DB, businessId);

      const stmts: D1Statement[] = [];
      let voidJournalId: string | null = null;
      try {
        const jVoid = buildFleetTicketVoidJournalInput({
          businessId,
          legalEntityId,
          branchId: ticket.branch_id || branchId,
          entryDate: voidDate,
          ticketId: ticket.id,
          ticketNo: ticket.ticket_no,
          paymentMethod: ticket.payment_method,
          grossFareMinor: ticket.gross_fare_minor,
          netFareMinor: ticket.net_fare_minor,
          taxMinor: ticket.tax_minor,
          createdBy: actorUid,
        });
        const voidBuild = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jVoid.journal_input,
          `${idempotencyKey}:void`
        );
        voidJournalId = voidBuild.journal_id;
        stmts.push(...voidBuild.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      stmts.push(
        env.DB
          .prepare(
            `UPDATE fleet_tickets
             SET boarding_status = 'VOID', void_journal_id = ?, void_reason = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(voidJournalId, voidReason, nowIso, businessId, ticketId, branchId),
        env.DB
          .prepare(
            "UPDATE fleet_commission_entries SET status = 'REVERSED' WHERE business_id = ? AND ticket_id = ? AND branch_id = ? AND status = 'ACCRUED'"
          )
          .bind(businessId, ticketId, branchId)
      );

      const updated: FleetTicketRecord = {
        ...ticket,
        boarding_status: 'VOID',
        void_journal_id: voidJournalId,
        void_reason: voidReason,
        updated_at: nowIso,
      };
      const result = { ok: true, ticket: updated };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_tickets',
          ticketId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result);
    });

    // 18. Save Effective-Dated Driver Commission Rule
    router.post('/api/v2/fleet/commission-rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'staff.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = body.branch_id === '*' ? '*' : resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const typeRaw = (cleanText(body.commission_type, 24) || 'PERCENT_BPS') as FleetCommissionType;
      const commType = VALID_COMM_TYPES.has(typeRaw) ? typeRaw : 'PERCENT_BPS';
      const rateBps = Math.max(0, Math.min(10_000, cleanInt(body.rate_bps, 0)));
      const flatMinor = Math.max(0, cleanInt(body.flat_minor, 0));
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = cleanOptionalIsoDate(body.effective_to);
      const verificationStatus: FleetVerificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === 0 || body.active === false ? 0 : 1;
      const id = cleanText(body.id, 64) || nextId('fcr');
      await assertFleetUpsertBranch(env.DB, ctx, businessId, 'fleet_commission_rules', id, branchId);
      const driverId = cleanText(body.driver_id, 64) || '*';
      const routeId = cleanText(body.route_id, 64) || '*';
      if (driverId !== '*') {
        const driver = await env.DB
          .prepare('SELECT branch_id FROM fleet_drivers WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, driverId)
          .first<{ branch_id: string }>();
        if (!driver) throw new GuardError(404, 'DRIVER_NOT_FOUND', 'Driver not found.');
        assertFleetReferenceBranch(ctx, branchId, driver.branch_id, 'Driver');
      }
      if (routeId !== '*') {
        const route = await env.DB
          .prepare('SELECT branch_id FROM fleet_routes WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, routeId)
          .first<{ branch_id: string }>();
        if (!route) throw new GuardError(404, 'ROUTE_NOT_FOUND', 'Route not found.');
        assertFleetReferenceBranch(ctx, branchId, route.branch_id, 'Route');
      }
      const nowIso = new Date().toISOString();

      const rule: FleetCommissionRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        driver_id: driverId,
        route_id: routeId,
        commission_type: commType,
        rate_bps: rateBps,
        flat_minor: flatMinor,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        active,
        notes: cleanText(body.notes, 240),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, commission_rule: rule };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO fleet_commission_rules (
              id, business_id, branch_id, driver_id, route_id, commission_type, rate_bps, flat_minor,
              effective_from, effective_to, verification_status, active, notes, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              driver_id = excluded.driver_id,
              route_id = excluded.route_id,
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
            id,
            businessId,
            branchId,
            rule.driver_id,
            rule.route_id,
            commType,
            rateBps,
            flatMinor,
            effectiveFrom,
            effectiveTo,
            verificationStatus,
            active,
            rule.notes,
            idempotencyKey,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fleet_commission_rules',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // 19. Payout Accrued Driver Commissions
    router.post('/api/v2/fleet/commissions/payout', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;
      const actorUid = effectiveActorUid(ctx);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const driverId = cleanText(body.driver_id, 64);
      if (!driverId) throw new GuardError(400, 'INVALID_PAYOUT', 'driver_id is required.');
      const driver = await env.DB
        .prepare('SELECT id FROM fleet_drivers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
        .bind(businessId, driverId, branchId)
        .first<{ id: string }>();
      if (!driver) throw new GuardError(404, 'DRIVER_NOT_FOUND', 'Driver not found.');

      const payRaw = (cleanText(body.payment_method, 16) || 'mpesa') as FleetPayoutMethod;
      const payMethod = VALID_PAYOUT_METHODS.has(payRaw) ? payRaw : 'mpesa';
      const payoutDate = cleanIsoDate(body.payout_date, todayIsoDate());

      const accrued = await env.DB
        .prepare(
          "SELECT * FROM fleet_commission_entries WHERE business_id = ? AND driver_id = ? AND branch_id = ? AND status = 'ACCRUED' ORDER BY entry_date ASC LIMIT 200"
        )
        .bind(businessId, driverId, branchId)
        .all<FleetCommissionEntryRecord>();
      const rows = accrued.results || [];
      if (rows.length === 0) {
        throw new GuardError(400, 'NO_ACCRUED_COMMISSION', 'No unpaid accrued commissions for this driver.');
      }

      const payoutMinor = rows.reduce((sum, r) => sum + Number(r.commission_minor || 0), 0);
      if (payoutMinor <= 0) {
        throw new GuardError(400, 'ZERO_PAYOUT', 'Accrued commission balance is zero.');
      }

      await ensureFleetCoaAccounts(env.DB, businessId);
      const payoutRefId = nextId('fcpay');
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];

      try {
        const jPay = buildFleetCommissionPayoutJournalInput({
          businessId,
          legalEntityId,
          branchId,
          entryDate: payoutDate,
          payoutRefId,
          driverName: rows[0].driver_name,
          payoutMinor,
          paymentMethod: payMethod,
          createdBy: actorUid,
        });
        const payBuild = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jPay.journal_input,
          `${idempotencyKey}:payout`
        );
        stmts.push(...payBuild.statements);
        for (const r of rows) {
          stmts.push(
            env.DB
              .prepare(
                "UPDATE fleet_commission_entries SET status = 'PAID', payout_journal_id = ?, paid_at = ? WHERE business_id = ? AND id = ? AND branch_id = ?"
              )
              .bind(payBuild.journal_id, nowIso, businessId, r.id, branchId)
          );
        }
        const result = {
          ok: true,
          driver_id: driverId,
          driver_name: rows[0].driver_name,
          entries_paid: rows.length,
          payout_minor: payoutMinor,
          journal_id: payBuild.journal_id,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'fleet_commission_entries',
            payoutRefId,
            result,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result);
      } catch (err) {
        rethrowDomainError(err);
      }
    });
  },
};
