import { makeJournalId } from '../../../src/shared/accounting/posting.ts';
import {
  addDaysIso,
  buildEnergyFuelShiftJournal,
  buildEnergyLpgTransactionJournal,
  buildEnergyMaintenanceVisitJournal,
  buildEnergyPaygCollectionJournal,
  buildEnergyPaygOriginationJournal,
  buildEnergyProjectBillingJournal,
  buildEnergyProjectLabourJournal,
  buildEnergyWarrantyClaimJournal,
  computeEnergyReports,
  computeFuelShiftReconciliation,
  computeSolarBomQuoteTotals,
  EnergyDomainError,
  evaluatePaygArrears,
  generatePaygScheduleMinor,
  resolveEffectiveEnergyPolicy,
} from '../../../src/shared/energySolar/engine.ts';
import type {
  EnergyEquipmentRecord,
  EnergyEquipmentType,
  EnergyFuelPumpRecord,
  EnergyFuelShiftReconRecord,
  EnergyInstallLabourLogRecord,
  EnergyInstallMilestoneRecord,
  EnergyInstallProjectRecord,
  EnergyLcoeScenarioRecord,
  EnergyLicenceCategory,
  EnergyLpgCylinderRecord,
  EnergyLpgTransactionRecord,
  EnergyMaintenanceContractRecord,
  EnergyMaintenanceFrequency,
  EnergyMaintenanceVisitRecord,
  EnergyPaygInstallmentRecord,
  EnergyPaygPaymentRecord,
  EnergyPaygPlanRecord,
  EnergyPaymentMethod,
  EnergyPolicyRuleKey,
  EnergyPolicyRuleRecord,
  EnergyPolicyVerificationStatus,
  EnergyRegulatorAuthority,
  EnergyRegulatorLicenceRecord,
  EnergyVisitPaymentMethod,
  EnergyWarrantyClaimRecord,
  EnergyWarrantyResolutionType,
  FuelGrade,
  InstallProjectStatus,
  LpgSizeKg,
  LpgTransactionType,
  LpgValveType,
  SolarBomComponentType,
  SolarQuoteBomLineInput,
  SolarQuoteBomLineRecord,
  SolarQuoteRecord,
  SolarSystemType,
} from '../../../src/shared/energySolar/types.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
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
  if (err instanceof EnergyDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

type EnergySolarReplayTable =
  | 'energy_solar_quotes'
  | 'energy_install_projects'
  | 'energy_install_milestones'
  | 'energy_install_labour_logs'
  | 'energy_equipment_register'
  | 'energy_warranty_claims'
  | 'energy_maintenance_contracts'
  | 'energy_maintenance_visits'
  | 'energy_payg_plans'
  | 'energy_payg_payments'
  | 'energy_lpg_cylinders'
  | 'energy_lpg_transactions'
  | 'energy_fuel_pumps'
  | 'energy_fuel_shift_reconciliations'
  | 'energy_lcoe_scenarios'
  | 'energy_regulator_licences'
  | 'energy_policy_rules';

async function checkEnergySolarBranchReplay(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  requestIdempotencyKey: string,
  expectedTable: EnergySolarReplayTable
): Promise<Record<string, unknown> | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  const scopedKey = `${branchId}:${requestIdempotencyKey}`;
  const keys = scopedKey === requestIdempotencyKey ? [scopedKey] : [scopedKey, requestIdempotencyKey];

  for (const key of keys) {
    const row = await db
      .prepare(
        'SELECT table_name, row_key, result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
      )
      .bind(businessId, key, nowSec)
      .first<{ table_name: string; row_key: string; result_json: string }>()
      .catch(() => null);
    if (!row) continue;
    if (row.table_name !== expectedTable) {
      throw new GuardError(409, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency key was already used for a different Energy & Solar operation.');
    }

    const resource = await db
      .prepare(`SELECT branch_id FROM ${expectedTable} WHERE business_id = ? AND id = ? LIMIT 1`)
      .bind(businessId, row.row_key)
      .first<{ branch_id: string }>()
      .catch(() => null);
    if (!resource || resource.branch_id !== branchId) {
      throw new GuardError(403, 'FORBIDDEN', 'Idempotency key belongs to a different Energy & Solar branch.');
    }

    try {
      const parsed = JSON.parse(row.result_json) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : null;
    } catch {
      throw new GuardError(409, 'IDEMPOTENCY_REPLAY_INVALID', 'Stored Energy & Solar idempotency result is invalid.');
    }
  }
  return null;
}

async function checkEnergySolarConsolidatedReplay(
  db: Env['DB'],
  businessId: string,
  requestIdempotencyKey: string,
  expectedTable: 'energy_payg_plans',
  expectedRowKey: string
): Promise<Record<string, unknown> | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  const scopedKey = `consolidated:payg-arrears:${requestIdempotencyKey}`;
  const keys = [scopedKey, requestIdempotencyKey];

  for (const key of keys) {
    const row = await db
      .prepare(
        'SELECT table_name, row_key, result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
      )
      .bind(businessId, key, nowSec)
      .first<{ table_name: string; row_key: string; result_json: string }>()
      .catch(() => null);
    if (!row) continue;
    if (row.table_name !== expectedTable || row.row_key !== expectedRowKey) {
      throw new GuardError(409, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency key was already used for a different Energy PAYG operation.');
    }
    try {
      const parsed = JSON.parse(row.result_json) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : null;
    } catch {
      throw new GuardError(409, 'IDEMPOTENCY_REPLAY_INVALID', 'Stored PAYG arrears idempotency result is invalid.');
    }
  }
  return null;
}


const VALID_PAY_METHODS = new Set<EnergyPaymentMethod>(['mpesa', 'cash', 'bank']);
const VALID_VISIT_METHODS = new Set<EnergyVisitPaymentMethod>(['invoice', 'mpesa', 'cash', 'bank']);
const VALID_SYSTEM_TYPES = new Set<SolarSystemType>([
  'ON_GRID',
  'HYBRID',
  'OFF_GRID',
  'SOLAR_PUMP',
  'SOLAR_HEATER',
]);
const VALID_BOM_TYPES = new Set<SolarBomComponentType>([
  'PANEL',
  'INVERTER',
  'BATTERY',
  'CHARGE_CONTROLLER',
  'MOUNTING_BOS',
  'CABLE_PROTECTION',
  'LABOUR',
  'OTHER',
]);
const VALID_EQUIP_TYPES = new Set<EnergyEquipmentType>([
  'PANEL',
  'INVERTER',
  'BATTERY',
  'CHARGE_CONTROLLER',
  'SOLAR_PUMP',
  'FUEL_DISPENSER',
  'LPG_SCALE',
  'OTHER',
]);
const VALID_PROJECT_STATUSES = new Set<InstallProjectStatus>([
  'PLANNED',
  'MOBILIZED',
  'IN_PROGRESS',
  'COMMISSIONED',
  'HANDED_OVER',
  'ON_HOLD',
]);
const VALID_MAINT_FREQ = new Set<EnergyMaintenanceFrequency>([
  'MONTHLY',
  'QUARTERLY',
  'BIANNUAL',
  'ANNUAL',
]);
const VALID_LPG_SIZES = new Set<LpgSizeKg>(['3KG', '6KG', '13KG', '22_5KG', '50KG']);
const VALID_LPG_VALVES = new Set<LpgValveType>(['STANDARD', 'COMPACT', 'INDUSTRIAL']);
const VALID_LPG_TX = new Set<LpgTransactionType>([
  'ISSUE_DEPOSIT',
  'SWAP_REFILL',
  'RETURN_REFUND',
  'RESTOCK_FULL',
]);
const VALID_FUEL_GRADES = new Set<FuelGrade>(['PMS', 'AGO', 'IK', 'AUTOGAS']);
const VALID_AUTHORITIES = new Set<EnergyRegulatorAuthority>([
  'EPRA',
  'KEBS',
  'NEMA',
  'KRA',
  'COUNTY_FIRE',
  'OTHER',
]);
const VALID_LICENCE_CATS = new Set<EnergyLicenceCategory>([
  'SOLAR_T1',
  'SOLAR_T2',
  'SOLAR_T3',
  'SOLAR_VENDOR',
  'SOLAR_CONTRACTOR',
  'PETROLEUM_RETAIL',
  'LPG_RETAIL',
  'LPG_BULK_FILLING',
  'METER_CALIBRATION',
  'EIA_NEMA',
  'OTHER',
]);
const VALID_POLICY_KEYS = new Set<EnergyPolicyRuleKey>([
  'ENERGY_SOLAR_VAT_RATE_BPS',
  'ENERGY_SOLAR_VAT_TAX_TY_CD',
  'ENERGY_FUEL_VAT_RATE_BPS',
  'ENERGY_LPG_VAT_RATE_BPS',
  'PAYG_GRACE_DAYS',
  'PAYG_ARREARS_LOCKOUT_DAYS',
  'PAYG_LATE_FEE_BPS',
  'LPG_DEFAULT_6KG_DEPOSIT_MINOR',
  'LPG_DEFAULT_13KG_DEPOSIT_MINOR',
  'LPG_DEFAULT_50KG_DEPOSIT_MINOR',
  'FUEL_PUMP_VARIANCE_TOLERANCE_BPS',
  'WARRANTY_PROVISION_BPS',
]);

function parsePayMethod(val: unknown, fallback: EnergyPaymentMethod = 'mpesa'): EnergyPaymentMethod {
  const s = String(val || fallback).trim().toLowerCase() as EnergyPaymentMethod;
  return VALID_PAY_METHODS.has(s) ? s : fallback;
}

function parseVisitMethod(
  val: unknown,
  fallback: EnergyVisitPaymentMethod = 'invoice'
): EnergyVisitPaymentMethod {
  const s = String(val || fallback).trim().toLowerCase() as EnergyVisitPaymentMethod;
  return VALID_VISIT_METHODS.has(s) ? s : fallback;
}

function addMonthsIso(isoDate: string, months: number): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return isoDate.slice(0, 10);
  d.setUTCMonth(d.getUTCMonth() + Math.max(0, Math.round(months)));
  return d.toISOString().slice(0, 10);
}

function nextFrequencyDate(fromDate: string, freq: EnergyMaintenanceFrequency): string {
  if (freq === 'MONTHLY') return addMonthsIso(fromDate, 1);
  if (freq === 'QUARTERLY') return addMonthsIso(fromDate, 3);
  if (freq === 'BIANNUAL') return addMonthsIso(fromDate, 6);
  return addMonthsIso(fromDate, 12);
}

async function ensureEnergyCoaAndPolicySeeds(db: Env['DB'], businessId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['1120', 'PAYG Solar Installment Receivables', 'ASSET', 'DEBIT', '1100', 'receivable'],
    ['1210', 'LPG Cylinders, Fuel & Solar Kit Stock', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['1345', 'Solar Installation WIP Inventory', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['2310', 'LPG Cylinder Deposit Liability', 'LIABILITY', 'CREDIT', '2300', 'deposit'],
    ['2400', 'Solar Equipment Warranty Reserve', 'LIABILITY', 'CREDIT', '2300', 'provision'],
    ['4025', 'Solar Installation & Maintenance Revenue', 'REVENUE', 'CREDIT', '4000', 'operating_revenue'],
    ['4026', 'Fuel & LPG Forecourt Revenue', 'REVENUE', 'CREDIT', '4000', 'operating_revenue'],
    ['4027', 'PAYG Finance & Late Fee Revenue', 'REVENUE', 'CREDIT', '4000', 'operating_revenue'],
    ['5025', 'Solar BOM & Installation COGS', 'EXPENSE', 'DEBIT', '5000', 'cogs'],
    ['5235', 'Fuel Pump Variance & Warranty Cost', 'EXPENSE', 'DEBIT', '5200', 'operating_expense'],
  ];

  const stmts: D1Statement[] = accts.map(([code, name, type, side, parentCode, subtype]) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, parent_code, subtype, vertical_tag, is_system, active, is_postable, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'energy', 1, 1, 1, ?)`
      )
      .bind(businessId, code, name, type, side, parentCode, subtype, nowIso)
  );

  const policySeeds: Array<[EnergyPolicyRuleKey, number, string | null, string]> = [
    ['ENERGY_SOLAR_VAT_RATE_BPS', 0, null, 'Placeholder solar VAT rate in bps (NEEDS_VERIFICATION)'],
    ['ENERGY_SOLAR_VAT_TAX_TY_CD', 0, 'C', 'Placeholder solar eTIMS tax classification code (NEEDS_VERIFICATION)'],
    ['ENERGY_FUEL_VAT_RATE_BPS', 0, null, 'Placeholder petroleum fuel VAT rate in bps (NEEDS_VERIFICATION)'],
    ['ENERGY_LPG_VAT_RATE_BPS', 0, null, 'Placeholder LPG VAT rate in bps (NEEDS_VERIFICATION)'],
    ['PAYG_GRACE_DAYS', 3, null, 'PAYG arrears grace window in days (NEEDS_VERIFICATION)'],
    ['PAYG_ARREARS_LOCKOUT_DAYS', 7, null, 'PAYG days overdue before automatic lockout (NEEDS_VERIFICATION)'],
    ['PAYG_LATE_FEE_BPS', 0, null, 'PAYG late fee in bps on overdue principal (NEEDS_VERIFICATION)'],
    ['LPG_DEFAULT_6KG_DEPOSIT_MINOR', 0, null, 'Default 6kg cylinder deposit in minor units (NEEDS_VERIFICATION)'],
    ['LPG_DEFAULT_13KG_DEPOSIT_MINOR', 0, null, 'Default 13kg cylinder deposit in minor units (NEEDS_VERIFICATION)'],
    ['LPG_DEFAULT_50KG_DEPOSIT_MINOR', 0, null, 'Default 50kg cylinder deposit in minor units (NEEDS_VERIFICATION)'],
    ['FUEL_PUMP_VARIANCE_TOLERANCE_BPS', 50, null, 'Fuel shift cash/meter variance tolerance in bps (NEEDS_VERIFICATION)'],
    ['WARRANTY_PROVISION_BPS', 200, null, 'Solar equipment warranty provision rate in bps (NEEDS_VERIFICATION)'],
  ];

  for (const [key, valInt, textVal, note] of policySeeds) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO energy_policy_rules (
            id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, ?, ?, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
        )
        .bind(`enpol_${key.toLowerCase()}_${businessId}`, businessId, key, valInt, textVal, note, nowIso, nowIso)
    );
  }
  await runBatches(db, stmts);
}

async function loadEnergyPolicyRules(
  db: Env['DB'],
  businessId: string
): Promise<EnergyPolicyRuleRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, text_value, effective_from,
              effective_to, verification_status, active, notes, updated_by, created_at, updated_at
       FROM energy_policy_rules
       WHERE business_id IN (?, '*')
       ORDER BY effective_from DESC
       LIMIT 120`
    )
    .bind(businessId)
    .all<EnergyPolicyRuleRecord>()
    .catch(() => ({ results: [] as EnergyPolicyRuleRecord[] }));
  return res.results || [];
}

export const energySolarModule: WorkerModule = {
  name: 'energySolar',
  register(router) {
    // 1. Bootstrap full Energy & Solar ERP workspace
    router.get('/api/v2/energy-solar/bootstrap', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const businessId = resolveBusinessId(auth, ctx.url.searchParams.get('business_id'));
        const branchId = resolveBranchId(auth, ctx.url.searchParams.get('branch_id'));
        requirePermission(auth, 'reports.view', branchId);

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);

        const [
          allPolicies,
          licencesRes,
          quotesRes,
          bomRes,
          projectsRes,
          milestonesRes,
          labourRes,
          equipRes,
          claimsRes,
          maintRes,
          visitsRes,
          paygPlansRes,
          paygInstRes,
          paygPayRes,
          lpgCylRes,
          lpgTxRes,
          pumpsRes,
          reconRes,
          lcoeRes,
        ] = await Promise.all([
          loadEnergyPolicyRules(ctx.env.DB, businessId),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_regulator_licences WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 80`
          )
            .bind(businessId, branchId)
            .all<EnergyRegulatorLicenceRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_solar_quotes WHERE business_id = ? AND branch_id = ? AND (project_id IS NULL OR project_id IN (SELECT id FROM energy_install_projects WHERE business_id = ? AND branch_id = ?)) ORDER BY created_at DESC LIMIT 150`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<SolarQuoteRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_solar_quote_bom_lines WHERE business_id = ? AND branch_id = ? AND quote_id IN (SELECT id FROM energy_solar_quotes WHERE business_id = ? AND branch_id = ?) ORDER BY line_seq ASC LIMIT 500`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<SolarQuoteBomLineRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_install_projects WHERE business_id = ? AND branch_id = ? AND (quote_id IS NULL OR quote_id IN (SELECT id FROM energy_solar_quotes WHERE business_id = ? AND branch_id = ?)) ORDER BY start_date DESC, created_at DESC LIMIT 150`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyInstallProjectRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_install_milestones WHERE business_id = ? AND branch_id = ? AND project_id IN (SELECT id FROM energy_install_projects WHERE business_id = ? AND branch_id = ?) ORDER BY milestone_seq ASC LIMIT 400`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyInstallMilestoneRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_install_labour_logs WHERE business_id = ? AND branch_id = ? AND project_id IN (SELECT id FROM energy_install_projects WHERE business_id = ? AND branch_id = ?) ORDER BY work_date DESC LIMIT 250`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyInstallLabourLogRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_equipment_register WHERE business_id = ? AND branch_id = ? AND (project_id IS NULL OR project_id IN (SELECT id FROM energy_install_projects WHERE business_id = ? AND branch_id = ?)) ORDER BY created_at DESC LIMIT 300`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyEquipmentRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_warranty_claims WHERE business_id = ? AND branch_id = ? AND equipment_id IN (SELECT id FROM energy_equipment_register WHERE business_id = ? AND branch_id = ?) ORDER BY claim_date DESC LIMIT 150`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyWarrantyClaimRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_maintenance_contracts WHERE business_id = ? AND branch_id = ? AND (project_id IS NULL OR project_id IN (SELECT id FROM energy_install_projects WHERE business_id = ? AND branch_id = ?)) ORDER BY next_service_date ASC LIMIT 150`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyMaintenanceContractRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_maintenance_visits WHERE business_id = ? AND branch_id = ? AND contract_id IN (SELECT id FROM energy_maintenance_contracts WHERE business_id = ? AND branch_id = ?) ORDER BY visit_date DESC LIMIT 250`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyMaintenanceVisitRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_payg_plans WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 200`
          )
            .bind(businessId, branchId)
            .all<EnergyPaygPlanRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_payg_installments WHERE business_id = ? AND branch_id = ? AND plan_id IN (SELECT id FROM energy_payg_plans WHERE business_id = ? AND branch_id = ?) ORDER BY installment_seq ASC LIMIT 600`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyPaygInstallmentRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_payg_payments WHERE business_id = ? AND branch_id = ? AND plan_id IN (SELECT id FROM energy_payg_plans WHERE business_id = ? AND branch_id = ?) ORDER BY payment_date DESC, created_at DESC LIMIT 250`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyPaygPaymentRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_lpg_cylinders WHERE business_id = ? AND branch_id = ? ORDER BY size_kg ASC, brand_name ASC LIMIT 100`
          )
            .bind(businessId, branchId)
            .all<EnergyLpgCylinderRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_lpg_transactions WHERE business_id = ? AND branch_id = ? AND cylinder_id IN (SELECT id FROM energy_lpg_cylinders WHERE business_id = ? AND branch_id = ?) ORDER BY created_at DESC LIMIT 250`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyLpgTransactionRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_fuel_pumps WHERE business_id = ? AND branch_id = ? ORDER BY pump_code ASC, nozzle_code ASC LIMIT 100`
          )
            .bind(businessId, branchId)
            .all<EnergyFuelPumpRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_fuel_shift_reconciliations WHERE business_id = ? AND branch_id = ? AND pump_id IN (SELECT id FROM energy_fuel_pumps WHERE business_id = ? AND branch_id = ?) ORDER BY shift_date DESC, created_at DESC LIMIT 250`
          )
            .bind(businessId, branchId, businessId, branchId)
            .all<EnergyFuelShiftReconRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_lcoe_scenarios WHERE business_id = ? AND branch_id = ? ORDER BY updated_at DESC LIMIT 50`
          )
            .bind(businessId, branchId)
            .all<EnergyLcoeScenarioRecord>(),
        ]);

        const policies = (allPolicies || []).filter(
          (rule) => rule.branch_id === branchId || rule.branch_id === 'main' || rule.branch_id === '*'
        );
        const resolvedPolicy = resolveEffectiveEnergyPolicy(policies, businessId, branchId);
        const quotes = quotesRes.results || [];
        const projects = projectsRes.results || [];
        const equipment = equipRes.results || [];
        const warrantyClaims = claimsRes.results || [];
        const maintenanceContracts = maintRes.results || [];
        const paygPlans = paygPlansRes.results || [];
        const lpgCylinders = lpgCylRes.results || [];
        const fuelPumps = pumpsRes.results || [];
        const fuelRecons = reconRes.results || [];
        const licences = licencesRes.results || [];

        const summary = computeEnergyReports({
          quotes,
          projects,
          equipment,
          warranty_claims: warrantyClaims,
          maintenance_contracts: maintenanceContracts,
          payg_plans: paygPlans,
          lpg_cylinders: lpgCylinders,
          fuel_pumps: fuelPumps,
          fuel_reconciliations: fuelRecons,
          licences,
          resolved_policy: resolvedPolicy,
          policies_count: policies.length,
        });

        return jsonResponse(
          {
            ok: true,
            resolved_policy: resolvedPolicy,
            policies,
            licences,
            quotes,
            bom_lines: bomRes.results || [],
            projects,
            milestones: milestonesRes.results || [],
            labour_logs: labourRes.results || [],
            equipment,
            warranty_claims: warrantyClaims,
            maintenance_contracts: maintenanceContracts,
            maintenance_visits: visitsRes.results || [],
            payg_plans: paygPlans,
            payg_installments: paygInstRes.results || [],
            payg_payments: paygPayRes.results || [],
            lpg_cylinders: lpgCylinders,
            lpg_transactions: lpgTxRes.results || [],
            fuel_pumps: fuelPumps,
            fuel_reconciliations: fuelRecons,
            lcoe_scenarios: lcoeRes.results || [],
            summary,
          },
          200
        );
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 2. Create Solar BOM Quotation
    router.post('/api/v2/energy-solar/quotes', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_solar_quotes'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const customerName = cleanText(body.customer_name, 140);
        if (!customerName) {
          throw new GuardError(400, 'MISSING_CUSTOMER', 'Customer name is required.');
        }

        const rawBom = Array.isArray(body.bom_lines) ? body.bom_lines : [];
        const bomInputs: SolarQuoteBomLineInput[] = rawBom.map((raw) => {
          const item = raw as Record<string, unknown>;
          const rawComp = String(item.component_type || 'OTHER').toUpperCase() as SolarBomComponentType;
          return {
            component_type: VALID_BOM_TYPES.has(rawComp) ? rawComp : 'OTHER',
            item_name: cleanText(item.item_name, 140) || 'Solar Component',
            brand_model: cleanText(item.brand_model, 120),
            rated_wp: Math.max(0, Math.round(Number(item.rated_wp || 0))),
            inverter_kva: Math.max(0, Number(item.inverter_kva || 0)),
            battery_kwh: Math.max(0, Number(item.battery_kwh || 0)),
            voltage_v: Math.max(0, Math.round(Number(item.voltage_v || 0))),
            chemistry: cleanText(item.chemistry, 60),
            mppt_spec: cleanText(item.mppt_spec, 80),
            warranty_months: Math.max(0, Math.round(Number(item.warranty_months ?? 12))),
            qty: Math.max(1, Math.trunc(Number(item.qty || 1))),
            unit_cost_minor: Math.max(0, Math.round(Number(item.unit_cost_minor || 0))),
            unit_price_minor: Math.max(0, Math.round(Number(item.unit_price_minor || 0))),
          };
        });

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const policies = await loadEnergyPolicyRules(ctx.env.DB, businessId);
        const resolved = resolveEffectiveEnergyPolicy(policies, businessId, branchId);

        const vatOverride =
          body.apply_vat === false
            ? 0
            : body.vat_rate_bps != null
              ? Math.max(0, Math.min(10000, Math.round(Number(body.vat_rate_bps))))
              : resolved.energy_solar_vat_rate_bps;

        const totals = computeSolarBomQuoteTotals({
          bom_lines: bomInputs,
          labour_minor: Number(body.labour_minor || 0),
          discount_minor: Number(body.discount_minor || 0),
          solar_vat_rate_bps: vatOverride,
        });

        const sysTypeRaw = String(body.system_type || 'HYBRID').toUpperCase() as SolarSystemType;
        const systemType = VALID_SYSTEM_TYPES.has(sysTypeRaw) ? sysTypeRaw : 'HYBRID';
        const nowIso = new Date().toISOString();
        const quoteId = nextId('enqt');
        const quoteNo = cleanText(body.quote_no, 40) || genCode('SQT');
        const actor = effectiveActorUid(auth);

        const quoteRecord: SolarQuoteRecord = {
          id: quoteId,
          business_id: businessId,
          branch_id: branchId,
          quote_no: quoteNo,
          customer_name: customerName,
          customer_phone: cleanText(body.customer_phone, 40),
          customer_email: cleanText(body.customer_email, 120),
          site_location: cleanText(body.site_location, 160),
          system_type: systemType,
          total_panel_wp: totals.total_panel_wp,
          total_inverter_kva_x100: totals.total_inverter_kva_x100,
          total_battery_kwh_x100: totals.total_battery_kwh_x100,
          bom_subtotal_minor: totals.bom_subtotal_minor,
          labour_minor: totals.labour_minor,
          discount_minor: totals.discount_minor,
          tax_minor: totals.tax_minor,
          total_minor: totals.total_minor,
          total_cost_minor: totals.total_cost_minor,
          margin_bps: totals.margin_bps,
          valid_until: cleanText(body.valid_until, 20) || addDaysIso(todayIsoDate(), 14),
          status: 'SENT',
          project_id: null,
          notes: cleanText(body.notes, 280),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const lineRecords: SolarQuoteBomLineRecord[] = totals.lines.map((l) => ({
          id: nextId('enbml'),
          business_id: businessId,
          branch_id: branchId,
          quote_id: quoteId,
          line_seq: l.line_seq,
          component_type: l.component_type,
          item_name: l.item_name,
          brand_model: l.brand_model || null,
          rated_wp: l.rated_wp || 0,
          inverter_kva_x100: l.inverter_kva_x100,
          battery_kwh_x100: l.battery_kwh_x100,
          voltage_v: l.voltage_v || 0,
          chemistry: l.chemistry || null,
          mppt_spec: l.mppt_spec || null,
          warranty_months: l.warranty_months || 12,
          qty: l.qty,
          unit_cost_minor: l.unit_cost_minor,
          unit_price_minor: l.unit_price_minor,
          line_cost_minor: l.line_cost_minor,
          line_total_minor: l.line_total_minor,
        }));

        const payload = { ok: true, quote: quoteRecord, bom_lines: lineRecords };
        const stmts: D1Statement[] = [
          ctx.env.DB.prepare(
            `INSERT INTO energy_solar_quotes (
              id, business_id, branch_id, quote_no, customer_name, customer_phone, customer_email,
              site_location, system_type, total_panel_wp, total_inverter_kva_x100, total_battery_kwh_x100,
              bom_subtotal_minor, labour_minor, discount_minor, tax_minor, total_minor, total_cost_minor,
              margin_bps, valid_until, status, project_id, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            quoteRecord.id,
            quoteRecord.business_id,
            quoteRecord.branch_id,
            quoteRecord.quote_no,
            quoteRecord.customer_name,
            quoteRecord.customer_phone,
            quoteRecord.customer_email,
            quoteRecord.site_location,
            quoteRecord.system_type,
            quoteRecord.total_panel_wp,
            quoteRecord.total_inverter_kva_x100,
            quoteRecord.total_battery_kwh_x100,
            quoteRecord.bom_subtotal_minor,
            quoteRecord.labour_minor,
            quoteRecord.discount_minor,
            quoteRecord.tax_minor,
            quoteRecord.total_minor,
            quoteRecord.total_cost_minor,
            quoteRecord.margin_bps,
            quoteRecord.valid_until,
            quoteRecord.status,
            quoteRecord.project_id,
            quoteRecord.notes,
            quoteRecord.idempotency_key,
            quoteRecord.created_by,
            quoteRecord.created_at,
            quoteRecord.updated_at
          ),
          ...lineRecords.map((l) =>
            ctx.env.DB.prepare(
              `INSERT INTO energy_solar_quote_bom_lines (
                id, business_id, branch_id, quote_id, line_seq, component_type, item_name, brand_model,
                rated_wp, inverter_kva_x100, battery_kwh_x100, voltage_v, chemistry, mppt_spec,
                warranty_months, qty, unit_cost_minor, unit_price_minor, line_cost_minor, line_total_minor
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              l.id,
              l.business_id,
              l.branch_id,
              l.quote_id,
              l.line_seq,
              l.component_type,
              l.item_name,
              l.brand_model,
              l.rated_wp,
              l.inverter_kva_x100,
              l.battery_kwh_x100,
              l.voltage_v,
              l.chemistry,
              l.mppt_spec,
              l.warranty_months,
              l.qty,
              l.unit_cost_minor,
              l.unit_price_minor,
              l.line_cost_minor,
              l.line_total_minor
            )
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_solar_quotes',
            quoteId,
            payload,
            nowIso
          ),
        ];

        await runBatches(ctx.env.DB, stmts);
        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          actorUid: actor,
          eventType: 'energy.quote.create',
          entityType: 'energy_solar_quote',
          entityId: quoteId,
          payload: { quote_no: quoteNo, total_minor: totals.total_minor },
        });
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 3. Convert Solar BOM Quote into Installation Project with Milestones
    router.post('/api/v2/energy-solar/quotes/:id/convert-to-project', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const quote = await ctx.env.DB.prepare(
          `SELECT * FROM energy_solar_quotes WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(ctx.params.id, businessId)
          .first<SolarQuoteRecord>();
        if (!quote) {
          throw new GuardError(404, 'QUOTE_NOT_FOUND', 'Solar quotation not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, quote.branch_id);
        if (requestedBranchId && requestedBranchId !== quote.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'Quotation belongs to a different Energy & Solar branch.');
        }
        requirePermission(auth, 'inventory.adjust', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_install_projects'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);
        if (quote.status === 'CONVERTED' && quote.project_id) {
          throw new GuardError(409, 'ALREADY_CONVERTED', 'Quotation was already converted to a project.');
        }

        const nowIso = new Date().toISOString();
        const startDate = cleanText(body.start_date, 20) || todayIsoDate();
        const projectId = nextId('enprj');
        const projectNo = cleanText(body.project_no, 40) || genCode('SPRJ');
        const actor = effectiveActorUid(auth);
        const kwpX100 = Math.max(0, Math.round(quote.total_panel_wp / 10));

        const project: EnergyInstallProjectRecord = {
          id: projectId,
          business_id: businessId,
          branch_id: branchId,
          project_no: projectNo,
          quote_id: quote.id,
          project_name:
            cleanText(body.project_name, 140) ||
            `${quote.customer_name} ${quote.system_type} (${(kwpX100 / 100).toFixed(2)} kWp)`,
          customer_name: quote.customer_name,
          customer_phone: quote.customer_phone,
          site_location: quote.site_location,
          lead_technician: cleanText(body.lead_technician, 120),
          system_kwp_x100: kwpX100,
          contract_value_minor: quote.total_minor,
          billed_minor: 0,
          materials_cost_minor: quote.total_cost_minor,
          labour_cost_minor: quote.labour_minor,
          status: 'PLANNED',
          start_date: startDate,
          target_completion_date:
            cleanText(body.target_completion_date, 20) || addDaysIso(startDate, 21),
          commissioned_date: null,
          epra_compliance_status: 'NEEDS_VERIFICATION',
          epra_cert_ref: cleanText(body.epra_cert_ref, 80) || 'NEEDS_VERIFICATION',
          wip_journal_id: null,
          notes: quote.notes,
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const netContractMinor = Math.max(0, quote.total_minor - quote.tax_minor);
        const m1Amt = Math.round(netContractMinor * 0.4);
        const m2Amt = Math.round(netContractMinor * 0.4);
        const m3Amt = Math.max(0, netContractMinor - m1Amt - m2Amt);
        const m1Tax = Math.round(quote.tax_minor * 0.4);
        const m2Tax = Math.round(quote.tax_minor * 0.4);
        const m3Tax = Math.max(0, quote.tax_minor - m1Tax - m2Tax);

        const defaultMilestones: EnergyInstallMilestoneRecord[] = [
          {
            id: nextId('enms'),
            business_id: businessId,
            branch_id: branchId,
            project_id: projectId,
            milestone_seq: 1,
            title: 'Deposit & Equipment Procurement (40%)',
            billing_pct_bps: 4000,
            amount_minor: m1Amt,
            tax_minor: m1Tax,
            total_minor: m1Amt + m1Tax,
            target_date: startDate,
            completed_date: null,
            status: 'PENDING',
            journal_id: null,
            notes: null,
            idempotency_key: `${idempotencyKey}_m1`,
            created_by: actor,
            created_at: nowIso,
            updated_at: nowIso,
          },
          {
            id: nextId('enms'),
            business_id: businessId,
            branch_id: branchId,
            project_id: projectId,
            milestone_seq: 2,
            title: 'Roof Mounting, Inverter & Battery Wiring (40%)',
            billing_pct_bps: 4000,
            amount_minor: m2Amt,
            tax_minor: m2Tax,
            total_minor: m2Amt + m2Tax,
            target_date: addDaysIso(startDate, 10),
            completed_date: null,
            status: 'PENDING',
            journal_id: null,
            notes: null,
            idempotency_key: `${idempotencyKey}_m2`,
            created_by: actor,
            created_at: nowIso,
            updated_at: nowIso,
          },
          {
            id: nextId('enms'),
            business_id: businessId,
            branch_id: branchId,
            project_id: projectId,
            milestone_seq: 3,
            title: 'Testing, Commissioning & Handover (20%)',
            billing_pct_bps: 2000,
            amount_minor: m3Amt,
            tax_minor: m3Tax,
            total_minor: m3Amt + m3Tax,
            target_date: addDaysIso(startDate, 21),
            completed_date: null,
            status: 'PENDING',
            journal_id: null,
            notes: null,
            idempotency_key: `${idempotencyKey}_m3`,
            created_by: actor,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ];

        const payload = { ok: true, project, milestones: defaultMilestones };
        const stmts: D1Statement[] = [
          ctx.env.DB.prepare(
            `UPDATE energy_solar_quotes SET status = 'CONVERTED', project_id = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(projectId, nowIso, quote.id, businessId, branchId),
          ctx.env.DB.prepare(
            `INSERT INTO energy_install_projects (
              id, business_id, branch_id, project_no, quote_id, project_name, customer_name, customer_phone,
              site_location, lead_technician, system_kwp_x100, contract_value_minor, billed_minor,
              materials_cost_minor, labour_cost_minor, status, start_date, target_completion_date,
              commissioned_date, epra_compliance_status, epra_cert_ref, wip_journal_id, notes,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            project.id,
            project.business_id,
            project.branch_id,
            project.project_no,
            project.quote_id,
            project.project_name,
            project.customer_name,
            project.customer_phone,
            project.site_location,
            project.lead_technician,
            project.system_kwp_x100,
            project.contract_value_minor,
            project.billed_minor,
            project.materials_cost_minor,
            project.labour_cost_minor,
            project.status,
            project.start_date,
            project.target_completion_date,
            project.commissioned_date,
            project.epra_compliance_status,
            project.epra_cert_ref,
            project.wip_journal_id,
            project.notes,
            project.idempotency_key,
            project.created_by,
            project.created_at,
            project.updated_at
          ),
          ...defaultMilestones.map((m) =>
            ctx.env.DB.prepare(
              `INSERT INTO energy_install_milestones (
                id, business_id, branch_id, project_id, milestone_seq, title, billing_pct_bps,
                amount_minor, tax_minor, total_minor, target_date, completed_date, status, journal_id,
                notes, idempotency_key, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              m.id,
              m.business_id,
              m.branch_id,
              m.project_id,
              m.milestone_seq,
              m.title,
              m.billing_pct_bps,
              m.amount_minor,
              m.tax_minor,
              m.total_minor,
              m.target_date,
              m.completed_date,
              m.status,
              m.journal_id,
              m.notes,
              m.idempotency_key,
              m.created_by,
              m.created_at,
              m.updated_at
            )
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_install_projects',
            projectId,
            payload,
            nowIso
          ),
        ];

        await runBatches(ctx.env.DB, stmts);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 4. Create Standalone Installation Project
    router.post('/api/v2/energy-solar/projects', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const quoteId = cleanText(body.quote_id, 60);
        if (quoteId) {
          const quote = await ctx.env.DB.prepare(
            'SELECT branch_id, status FROM energy_solar_quotes WHERE business_id = ? AND id = ? LIMIT 1'
          ).bind(businessId, quoteId).first<{ branch_id: string; status: string }>();
          if (!quote || quote.branch_id !== branchId) {
            throw new GuardError(404, 'QUOTE_NOT_FOUND', 'Solar quotation not found in this branch.');
          }
          if (quote.status === 'CONVERTED') {
            throw new GuardError(409, 'ALREADY_CONVERTED', 'Quotation was already converted to a project.');
          }
        }

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_install_projects'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const projectName = cleanText(body.project_name, 140);
        const customerName = cleanText(body.customer_name, 140);
        if (!projectName || !customerName) {
          throw new GuardError(400, 'MISSING_PROJECT_FIELDS', 'Project name and customer name are required.');
        }

        const nowIso = new Date().toISOString();
        const startDate = cleanText(body.start_date, 20) || todayIsoDate();
        const statusRaw = String(body.status || 'PLANNED').toUpperCase() as InstallProjectStatus;
        const actor = effectiveActorUid(auth);
        const project: EnergyInstallProjectRecord = {
          id: nextId('enprj'),
          business_id: businessId,
          branch_id: branchId,
          project_no: cleanText(body.project_no, 40) || genCode('SPRJ'),
          quote_id: quoteId,
          project_name: projectName,
          customer_name: customerName,
          customer_phone: cleanText(body.customer_phone, 40),
          site_location: cleanText(body.site_location, 160),
          lead_technician: cleanText(body.lead_technician, 120),
          system_kwp_x100: Math.max(0, Math.round(Number(body.system_kwp || 0) * 100)),
          contract_value_minor: Math.max(0, Math.round(Number(body.contract_value_minor || 0))),
          billed_minor: 0,
          materials_cost_minor: Math.max(0, Math.round(Number(body.materials_cost_minor || 0))),
          labour_cost_minor: 0,
          status: VALID_PROJECT_STATUSES.has(statusRaw) ? statusRaw : 'PLANNED',
          start_date: startDate,
          target_completion_date: cleanText(body.target_completion_date, 20) || addDaysIso(startDate, 21),
          commissioned_date: null,
          epra_compliance_status:
            body.epra_compliance_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          epra_cert_ref: cleanText(body.epra_cert_ref, 80) || 'NEEDS_VERIFICATION',
          wip_journal_id: null,
          notes: cleanText(body.notes, 280),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, project };
        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_install_projects (
              id, business_id, branch_id, project_no, quote_id, project_name, customer_name, customer_phone,
              site_location, lead_technician, system_kwp_x100, contract_value_minor, billed_minor,
              materials_cost_minor, labour_cost_minor, status, start_date, target_completion_date,
              commissioned_date, epra_compliance_status, epra_cert_ref, wip_journal_id, notes,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            project.id,
            project.business_id,
            project.branch_id,
            project.project_no,
            project.quote_id,
            project.project_name,
            project.customer_name,
            project.customer_phone,
            project.site_location,
            project.lead_technician,
            project.system_kwp_x100,
            project.contract_value_minor,
            project.billed_minor,
            project.materials_cost_minor,
            project.labour_cost_minor,
            project.status,
            project.start_date,
            project.target_completion_date,
            project.commissioned_date,
            project.epra_compliance_status,
            project.epra_cert_ref,
            project.wip_journal_id,
            project.notes,
            project.idempotency_key,
            project.created_by,
            project.created_at,
            project.updated_at
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_install_projects',
            project.id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 5. Add Milestone to Project
    router.post('/api/v2/energy-solar/projects/:id/milestones', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const project = await ctx.env.DB.prepare(
          `SELECT * FROM energy_install_projects WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(ctx.params.id, businessId)
          .first<EnergyInstallProjectRecord>();
        if (!project) {
          throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Installation project not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, project.branch_id);
        if (requestedBranchId && requestedBranchId !== project.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'Project belongs to a different Energy & Solar branch.');
        }
        requirePermission(auth, 'inventory.adjust', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_install_milestones'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const title = cleanText(body.title, 140);
        if (!title) throw new GuardError(400, 'MISSING_TITLE', 'Milestone title is required.');

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const policies = await loadEnergyPolicyRules(ctx.env.DB, businessId);
        const resolved = resolveEffectiveEnergyPolicy(policies, businessId, branchId);

        const countRow = await ctx.env.DB.prepare(
          `SELECT COALESCE(MAX(milestone_seq), 0) AS max_seq FROM energy_install_milestones WHERE project_id = ? AND business_id = ? AND branch_id = ?`
        )
          .bind(project.id, businessId, branchId)
          .first<{ max_seq: number }>();

        const amtMinor = Math.max(0, Math.round(Number(body.amount_minor || 0)));
        const vatBps = body.apply_vat === false ? 0 : resolved.energy_solar_vat_rate_bps;
        const taxMinor =
          body.tax_minor != null
            ? Math.max(0, Math.round(Number(body.tax_minor)))
            : Math.round((amtMinor * vatBps) / 10000);
        const nowIso = new Date().toISOString();
        const actor = effectiveActorUid(auth);

        const milestone: EnergyInstallMilestoneRecord = {
          id: nextId('enms'),
          business_id: businessId,
          branch_id: branchId,
          project_id: project.id,
          milestone_seq: Number(countRow?.max_seq || 0) + 1,
          title,
          billing_pct_bps: Math.max(0, Math.min(10000, Math.round(Number(body.billing_pct_bps || 0)))),
          amount_minor: amtMinor,
          tax_minor: taxMinor,
          total_minor: amtMinor + taxMinor,
          target_date: cleanText(body.target_date, 20) || todayIsoDate(),
          completed_date: null,
          status: 'PENDING',
          journal_id: null,
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, milestone };
        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_install_milestones (
              id, business_id, branch_id, project_id, milestone_seq, title, billing_pct_bps,
              amount_minor, tax_minor, total_minor, target_date, completed_date, status, journal_id,
              notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            milestone.id,
            milestone.business_id,
            milestone.branch_id,
            milestone.project_id,
            milestone.milestone_seq,
            milestone.title,
            milestone.billing_pct_bps,
            milestone.amount_minor,
            milestone.tax_minor,
            milestone.total_minor,
            milestone.target_date,
            milestone.completed_date,
            milestone.status,
            milestone.journal_id,
            milestone.notes,
            milestone.idempotency_key,
            milestone.created_by,
            milestone.created_at,
            milestone.updated_at
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_install_milestones',
            milestone.id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 6. Log Technician Labour on Project + Post WIP Journal
    router.post('/api/v2/energy-solar/projects/:id/labour', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const project = await ctx.env.DB.prepare(
          `SELECT * FROM energy_install_projects WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(ctx.params.id, businessId)
          .first<EnergyInstallProjectRecord>();
        if (!project) {
          throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Installation project not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, project.branch_id);
        if (requestedBranchId && requestedBranchId !== project.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'Project belongs to a different Energy & Solar branch.');
        }
        requirePermission(auth, 'ledger.post', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_install_labour_logs'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const techName = cleanText(body.technician_name, 120);
        const taskDesc = cleanText(body.task_description, 200) || 'Solar installation labour';
        const hours = Math.max(0.25, Number(body.hours || 1));
        const hoursX100 = Math.max(1, Math.round(hours * 100));
        const rateMinor = Math.max(0, Math.round(Number(body.hourly_rate_minor || 0)));
        const totalCostMinor =
          body.total_cost_minor != null
            ? Math.max(0, Math.round(Number(body.total_cost_minor)))
            : Math.round((hoursX100 * rateMinor) / 100);
        if (!techName || totalCostMinor <= 0) {
          throw new GuardError(400, 'INVALID_LABOUR', 'Technician name and positive labour cost required.');
        }

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const nowIso = new Date().toISOString();
        const workDate = cleanText(body.work_date, 20) || todayIsoDate();
        const actor = effectiveActorUid(auth);
        const logId = nextId('enlab');
        const journalInput = buildEnergyProjectLabourJournal({
          journal_id: makeJournalId('ENLAB'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: workDate,
          labour_log_id: logId,
          project_id: project.id,
          project_no: project.project_no,
          technician_name: techName,
          total_cost_minor: totalCostMinor,
          credit_account_code: body.paid_cash === true ? '1010' : '2200',
          created_by: actor,
        });

        let journalId: string | null = null;
        const jStmts: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `j_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          jStmts.push(...posted.statements);
        }

        const logRecord: EnergyInstallLabourLogRecord = {
          id: logId,
          business_id: businessId,
          branch_id: branchId,
          project_id: project.id,
          technician_name: techName,
          task_description: taskDesc,
          work_date: workDate,
          hours_x100: hoursX100,
          hourly_rate_minor: rateMinor,
          total_cost_minor: totalCostMinor,
          journal_id: journalId,
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
        };

        const payload = { ok: true, labour_log: logRecord, journal_id: journalId };
        await runBatches(ctx.env.DB, [
          ...jStmts,
          ctx.env.DB.prepare(
            `INSERT INTO energy_install_labour_logs (
              id, business_id, branch_id, project_id, technician_name, task_description, work_date,
              hours_x100, hourly_rate_minor, total_cost_minor, journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            logRecord.id,
            logRecord.business_id,
            logRecord.branch_id,
            logRecord.project_id,
            logRecord.technician_name,
            logRecord.task_description,
            logRecord.work_date,
            logRecord.hours_x100,
            logRecord.hourly_rate_minor,
            logRecord.total_cost_minor,
            logRecord.journal_id,
            logRecord.idempotency_key,
            logRecord.created_by,
            logRecord.created_at
          ),
          ctx.env.DB.prepare(
            `UPDATE energy_install_projects
             SET labour_cost_minor = labour_cost_minor + ?,
                 status = CASE WHEN status = 'PLANNED' THEN 'IN_PROGRESS' ELSE status END,
                 updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(totalCostMinor, nowIso, project.id, businessId, branchId),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_install_labour_logs',
            logId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 7. Complete & Bill Project Milestone (posts balanced AR / Solar Revenue / VAT + WIP COGS release)
    router.post('/api/v2/energy-solar/projects/:id/milestones/:milestoneId/bill', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const project = await ctx.env.DB.prepare(
          `SELECT * FROM energy_install_projects WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(ctx.params.id, businessId)
          .first<EnergyInstallProjectRecord>();
        if (!project) {
          throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Installation project not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, project.branch_id);
        if (requestedBranchId && requestedBranchId !== project.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'Project belongs to a different Energy & Solar branch.');
        }
        requirePermission(auth, 'ledger.post', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const milestone = await ctx.env.DB.prepare(
          `SELECT * FROM energy_install_milestones WHERE id = ? AND project_id = ? AND business_id = ? AND branch_id = ? LIMIT 1`
        )
          .bind(ctx.params.milestoneId, project.id, businessId, branchId)
          .first<EnergyInstallMilestoneRecord>();
        if (!milestone) {
          throw new GuardError(404, 'MILESTONE_NOT_FOUND', 'Project milestone not found in this branch.');
        }

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_install_milestones'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);
        if (milestone.status === 'BILLED') {
          throw new GuardError(409, 'ALREADY_BILLED', 'This milestone has already been billed.');
        }

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const nowIso = new Date().toISOString();
        const billDate = cleanText(body.completed_date, 20) || todayIsoDate();
        const actor = effectiveActorUid(auth);
        const wipReleaseMinor = Math.max(0, Math.round(Number(body.wip_cost_release_minor || 0)));

        const journalInput = buildEnergyProjectBillingJournal({
          journal_id: makeJournalId('ENBILL'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: billDate,
          milestone_id: milestone.id,
          project_id: project.id,
          project_no: project.project_no,
          milestone_title: milestone.title,
          amount_minor: milestone.amount_minor,
          tax_minor: milestone.tax_minor,
          wip_cost_release_minor: wipReleaseMinor,
          created_by: actor,
        });

        let journalId: string | null = null;
        const jStmts: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `j_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          jStmts.push(...posted.statements);
        }

        const markCommissioned = body.mark_commissioned === true;
        const nextStatus: InstallProjectStatus = markCommissioned
          ? 'COMMISSIONED'
          : project.status === 'PLANNED'
            ? 'IN_PROGRESS'
            : project.status;

        const payload = {
          ok: true,
          milestone_id: milestone.id,
          billed_total_minor: milestone.total_minor,
          journal_id: journalId,
          project_status: nextStatus,
        };

        await runBatches(ctx.env.DB, [
          ...jStmts,
          ctx.env.DB.prepare(
            `UPDATE energy_install_milestones
             SET status = 'BILLED', completed_date = ?, journal_id = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(billDate, journalId, nowIso, milestone.id, businessId, branchId),
          ctx.env.DB.prepare(
            `UPDATE energy_install_projects
             SET billed_minor = billed_minor + ?,
                 status = ?,
                 commissioned_date = COALESCE(?, commissioned_date),
                 updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(
            milestone.total_minor,
            nextStatus,
            markCommissioned ? billDate : null,
            nowIso,
            project.id,
            businessId,
            branchId
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_install_milestones',
            milestone.id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 200);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 8. Register Serialised Energy Equipment & Warranty
    router.post('/api/v2/energy-solar/equipment', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const projectId = cleanText(body.project_id, 60);
        if (projectId) {
          const project = await ctx.env.DB.prepare(
            'SELECT branch_id FROM energy_install_projects WHERE business_id = ? AND id = ? LIMIT 1'
          ).bind(businessId, projectId).first<{ branch_id: string }>();
          if (!project || project.branch_id !== branchId) {
            throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Installation project not found in this branch.');
          }
        }

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_equipment_register'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const serialNo = cleanText(body.serial_no, 80);
        const brandModel = cleanText(body.brand_model, 140);
        if (!serialNo || !brandModel) {
          throw new GuardError(400, 'MISSING_EQUIPMENT_FIELDS', 'Serial number and brand/model are required.');
        }

        const existingSerial = await ctx.env.DB.prepare(
          'SELECT id, branch_id FROM energy_equipment_register WHERE business_id = ? AND serial_no = ? LIMIT 1'
        ).bind(businessId, serialNo.toUpperCase()).first<{ id: string; branch_id: string }>();
        if (existingSerial) {
          if (existingSerial.branch_id !== branchId) {
            throw new GuardError(403, 'FORBIDDEN', 'Equipment serial is registered to a different branch.');
          }
          throw new GuardError(409, 'EQUIPMENT_ALREADY_REGISTERED', 'Equipment serial is already registered.');
        }

        const nowIso = new Date().toISOString();
        const typeRaw = String(body.equipment_type || 'INVERTER').toUpperCase() as EnergyEquipmentType;
        const warrantyMonths = Math.max(0, Math.round(Number(body.warranty_months ?? 24)));
        const commissionDate = cleanText(body.commission_date, 20);
        const warrantyExpiry =
          cleanText(body.warranty_expiry, 20) ||
          (commissionDate ? addMonthsIso(commissionDate, warrantyMonths) : null);
        const actor = effectiveActorUid(auth);

        const equipment: EnergyEquipmentRecord = {
          id: nextId('eneq'),
          business_id: businessId,
          branch_id: branchId,
          serial_no: serialNo.toUpperCase(),
          equipment_type: VALID_EQUIP_TYPES.has(typeRaw) ? typeRaw : 'OTHER',
          brand_model: brandModel,
          rated_spec: cleanText(body.rated_spec, 120),
          project_id: projectId,
          customer_name: cleanText(body.customer_name, 140),
          customer_phone: cleanText(body.customer_phone, 40),
          purchase_date: cleanText(body.purchase_date, 20) || todayIsoDate(),
          commission_date: commissionDate,
          warranty_months: warrantyMonths,
          warranty_expiry: warrantyExpiry,
          supplier_name: cleanText(body.supplier_name, 120),
          status: commissionDate ? 'UNDER_WARRANTY' : 'IN_STOCK',
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, equipment };
        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_equipment_register (
              id, business_id, branch_id, serial_no, equipment_type, brand_model, rated_spec,
              project_id, customer_name, customer_phone, purchase_date, commission_date,
              warranty_months, warranty_expiry, supplier_name, status, notes,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            equipment.id,
            equipment.business_id,
            equipment.branch_id,
            equipment.serial_no,
            equipment.equipment_type,
            equipment.brand_model,
            equipment.rated_spec,
            equipment.project_id,
            equipment.customer_name,
            equipment.customer_phone,
            equipment.purchase_date,
            equipment.commission_date,
            equipment.warranty_months,
            equipment.warranty_expiry,
            equipment.supplier_name,
            equipment.status,
            equipment.notes,
            equipment.idempotency_key,
            equipment.created_by,
            equipment.created_at,
            equipment.updated_at
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_equipment_register',
            equipment.id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 9. File / Resolve Warranty Claim on Registered Equipment
    router.post('/api/v2/energy-solar/equipment/:id/claims', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const equip = await ctx.env.DB.prepare(
          `SELECT * FROM energy_equipment_register WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(ctx.params.id, businessId)
          .first<EnergyEquipmentRecord>();
        if (!equip) {
          throw new GuardError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment serial record not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, equip.branch_id);
        if (requestedBranchId && requestedBranchId !== equip.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'Equipment belongs to a different Energy & Solar branch.');
        }
        requirePermission(auth, 'ledger.post', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_warranty_claims'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const issueSummary = cleanText(body.issue_summary, 240);
        if (!issueSummary) {
          throw new GuardError(400, 'MISSING_ISSUE', 'Warranty issue summary is required.');
        }

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const nowIso = new Date().toISOString();
        const claimDate = cleanText(body.claim_date, 20) || todayIsoDate();
        const actor = effectiveActorUid(auth);
        const claimId = nextId('enclm');
        const claimNo = genCode('WRM');
        const resType = String(body.resolution_type || 'PENDING').toUpperCase() as EnergyWarrantyResolutionType;
        const claimCostMinor = Math.max(0, Math.round(Number(body.claim_cost_minor || 0)));

        const journalInput = buildEnergyWarrantyClaimJournal({
          journal_id: makeJournalId('ENWRM'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: claimDate,
          claim_id: claimId,
          claim_no: claimNo,
          claim_cost_minor: claimCostMinor,
          draw_from_stock: resType === 'REPLACE',
          use_warranty_reserve: body.use_warranty_reserve !== false,
          created_by: actor,
        });

        let journalId: string | null = null;
        const jStmts: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `j_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          jStmts.push(...posted.statements);
        }

        const claim: EnergyWarrantyClaimRecord = {
          id: claimId,
          business_id: businessId,
          branch_id: branchId,
          claim_no: claimNo,
          equipment_id: equip.id,
          issue_summary: issueSummary,
          claim_date: claimDate,
          resolution_type: resType,
          replacement_serial_no: cleanText(body.replacement_serial_no, 80),
          claim_cost_minor: claimCostMinor,
          status: resType === 'PENDING' ? 'OPEN' : 'RESOLVED',
          journal_id: journalId,
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const nextEquipStatus = resType === 'REPLACE' ? 'REPLACED' : 'CLAIM_OPEN';
        const payload = { ok: true, claim, journal_id: journalId };
        await runBatches(ctx.env.DB, [
          ...jStmts,
          ctx.env.DB.prepare(
            `INSERT INTO energy_warranty_claims (
              id, business_id, branch_id, claim_no, equipment_id, issue_summary, claim_date,
              resolution_type, replacement_serial_no, claim_cost_minor, status, journal_id, notes,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            claim.id,
            claim.business_id,
            claim.branch_id,
            claim.claim_no,
            claim.equipment_id,
            claim.issue_summary,
            claim.claim_date,
            claim.resolution_type,
            claim.replacement_serial_no,
            claim.claim_cost_minor,
            claim.status,
            claim.journal_id,
            claim.notes,
            claim.idempotency_key,
            claim.created_by,
            claim.created_at,
            claim.updated_at
          ),
          ctx.env.DB.prepare(
            `UPDATE energy_equipment_register SET status = ?, updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(nextEquipStatus, nowIso, equip.id, businessId, branchId),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_warranty_claims',
            claim.id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 10. Create Solar / Energy Maintenance Contract
    router.post('/api/v2/energy-solar/maintenance', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const projectId = cleanText(body.project_id, 60);
        if (projectId) {
          const project = await ctx.env.DB.prepare(
            'SELECT branch_id FROM energy_install_projects WHERE business_id = ? AND id = ? LIMIT 1'
          ).bind(businessId, projectId).first<{ branch_id: string }>();
          if (!project || project.branch_id !== branchId) {
            throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Installation project not found in this branch.');
          }
        }

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_maintenance_contracts'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const siteName = cleanText(body.site_name, 140);
        const customerName = cleanText(body.customer_name, 140);
        if (!siteName || !customerName) {
          throw new GuardError(400, 'MISSING_MAINT_FIELDS', 'Site name and customer name are required.');
        }

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const policies = await loadEnergyPolicyRules(ctx.env.DB, businessId);
        const resolved = resolveEffectiveEnergyPolicy(policies, businessId, branchId);

        const nowIso = new Date().toISOString();
        const startDate = cleanText(body.start_date, 20) || todayIsoDate();
        const freqRaw = String(body.frequency || 'QUARTERLY').toUpperCase() as EnergyMaintenanceFrequency;
        const frequency = VALID_MAINT_FREQ.has(freqRaw) ? freqRaw : 'QUARTERLY';
        const feeMinor = Math.max(0, Math.round(Number(body.fee_minor || 0)));
        const vatBps = body.apply_vat === false ? 0 : resolved.energy_solar_vat_rate_bps;
        const taxMinor = Math.round((feeMinor * vatBps) / 10000);
        const actor = effectiveActorUid(auth);

        const contract: EnergyMaintenanceContractRecord = {
          id: nextId('enmc'),
          business_id: businessId,
          branch_id: branchId,
          contract_no: cleanText(body.contract_no, 40) || genCode('OM'),
          site_name: siteName,
          customer_name: customerName,
          customer_phone: cleanText(body.customer_phone, 40),
          project_id: projectId,
          frequency,
          fee_minor: feeMinor,
          tax_minor: taxMinor,
          sla_response_hours: Math.max(1, Math.round(Number(body.sla_response_hours || 24))),
          start_date: startDate,
          end_date: cleanText(body.end_date, 20) || addMonthsIso(startDate, 12),
          next_service_date: cleanText(body.next_service_date, 20) || nextFrequencyDate(startDate, frequency),
          status: 'ACTIVE',
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, contract };
        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_maintenance_contracts (
              id, business_id, branch_id, contract_no, site_name, customer_name, customer_phone,
              project_id, frequency, fee_minor, tax_minor, sla_response_hours, start_date, end_date,
              next_service_date, status, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            contract.id,
            contract.business_id,
            contract.branch_id,
            contract.contract_no,
            contract.site_name,
            contract.customer_name,
            contract.customer_phone,
            contract.project_id,
            contract.frequency,
            contract.fee_minor,
            contract.tax_minor,
            contract.sla_response_hours,
            contract.start_date,
            contract.end_date,
            contract.next_service_date,
            contract.status,
            contract.notes,
            contract.idempotency_key,
            contract.created_by,
            contract.created_at,
            contract.updated_at
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_maintenance_contracts',
            contract.id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 11. Log Maintenance Visit + Optional Service Billing Journal
    router.post('/api/v2/energy-solar/maintenance/:id/visits', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const contract = await ctx.env.DB.prepare(
          `SELECT * FROM energy_maintenance_contracts WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(ctx.params.id, businessId)
          .first<EnergyMaintenanceContractRecord>();
        if (!contract) {
          throw new GuardError(404, 'CONTRACT_NOT_FOUND', 'Maintenance contract not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, contract.branch_id);
        if (requestedBranchId && requestedBranchId !== contract.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'Maintenance contract belongs to a different branch.');
        }
        requirePermission(auth, 'ledger.post', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_maintenance_visits'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const techName = cleanText(body.technician_name, 120);
        const findings = cleanText(body.findings, 280);
        if (!techName || !findings) {
          throw new GuardError(400, 'MISSING_VISIT_FIELDS', 'Technician name and findings are required.');
        }

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const nowIso = new Date().toISOString();
        const visitDate = cleanText(body.visit_date, 20) || todayIsoDate();
        const actor = effectiveActorUid(auth);
        const visitId = nextId('envst');
        const payMethod = parseVisitMethod(body.payment_method, 'invoice');
        const billedMinor =
          body.billed_minor != null
            ? Math.max(0, Math.round(Number(body.billed_minor)))
            : contract.fee_minor;
        const taxMinor =
          body.billed_minor != null
            ? Math.max(0, Math.round(Number(body.tax_minor || 0)))
            : contract.tax_minor;

        const journalInput = buildEnergyMaintenanceVisitJournal({
          journal_id: makeJournalId('ENMNT'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: visitDate,
          visit_id: visitId,
          contract_no: contract.contract_no,
          billed_minor: billedMinor,
          tax_minor: taxMinor,
          payment_method: payMethod,
          created_by: actor,
        });

        let journalId: string | null = null;
        const jStmts: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `j_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          jStmts.push(...posted.statements);
        }

        const visit: EnergyMaintenanceVisitRecord = {
          id: visitId,
          business_id: businessId,
          branch_id: branchId,
          contract_id: contract.id,
          visit_no: genCode('OMV'),
          visit_date: visitDate,
          technician_name: techName,
          findings,
          kwh_generation_check: cleanText(body.kwh_generation_check, 80),
          payment_method: payMethod,
          billed_minor: billedMinor,
          tax_minor: taxMinor,
          total_minor: billedMinor + taxMinor,
          journal_id: journalId,
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
        };

        const nextDate = nextFrequencyDate(visitDate, contract.frequency);
        const payload = { ok: true, visit, journal_id: journalId, next_service_date: nextDate };
        await runBatches(ctx.env.DB, [
          ...jStmts,
          ctx.env.DB.prepare(
            `INSERT INTO energy_maintenance_visits (
              id, business_id, branch_id, contract_id, visit_no, visit_date, technician_name, findings,
              kwh_generation_check, payment_method, billed_minor, tax_minor, total_minor, journal_id,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            visit.id,
            visit.business_id,
            visit.branch_id,
            visit.contract_id,
            visit.visit_no,
            visit.visit_date,
            visit.technician_name,
            visit.findings,
            visit.kwh_generation_check,
            visit.payment_method,
            visit.billed_minor,
            visit.tax_minor,
            visit.total_minor,
            visit.journal_id,
            visit.idempotency_key,
            visit.created_by,
            visit.created_at
          ),
          ctx.env.DB.prepare(
            `UPDATE energy_maintenance_contracts SET next_service_date = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(nextDate, nowIso, contract.id, businessId, branchId),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_maintenance_visits',
            visitId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 12. Create PAYG Instalment Plan + Origination Journal (1120)
    router.post('/api/v2/energy-solar/payg/plans', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'ledger.post', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const equipmentSerial = cleanText(body.equipment_serial, 80);
        if (equipmentSerial) {
          const equipment = await ctx.env.DB.prepare(
            'SELECT branch_id FROM energy_equipment_register WHERE business_id = ? AND serial_no = ? LIMIT 1'
          ).bind(businessId, equipmentSerial.toUpperCase()).first<{ branch_id: string }>();
          if (equipment && equipment.branch_id !== branchId) {
            throw new GuardError(403, 'FORBIDDEN', 'PAYG equipment belongs to a different branch.');
          }
        }

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_payg_plans'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const customerName = cleanText(body.customer_name, 140);
        const principalMinor = Math.round(Number(body.principal_minor || 0));
        if (!customerName || principalMinor <= 0) {
          throw new GuardError(400, 'INVALID_PAYG_PLAN', 'Customer name and positive principal amount are required.');
        }

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const policies = await loadEnergyPolicyRules(ctx.env.DB, businessId);
        const startDate = cleanText(body.start_date, 20) || todayIsoDate();
        const resolved = resolveEffectiveEnergyPolicy(policies, businessId, branchId, startDate);

        const vatBps = body.apply_vat === false ? 0 : resolved.energy_solar_vat_rate_bps;
        const taxMinor =
          body.tax_minor != null
            ? Math.max(0, Math.round(Number(body.tax_minor)))
            : Math.round((principalMinor * vatBps) / 10000);
        const grossMinor = principalMinor + taxMinor;
        const depositMinor = Math.min(grossMinor, Math.max(0, Math.round(Number(body.deposit_minor || 0))));
        const financedMinor = Math.max(0, grossMinor - depositMinor);
        const count = Math.max(1, Math.min(120, Math.trunc(Number(body.installment_count || 12))));
        const intervalDays = Math.max(1, Math.min(366, Math.trunc(Number(body.interval_days || 30))));
        const graceDays =
          body.grace_days != null
            ? Math.max(0, Math.trunc(Number(body.grace_days)))
            : resolved.payg_grace_days;
        const lockoutDays =
          body.lockout_days != null
            ? Math.max(1, Math.trunc(Number(body.lockout_days)))
            : resolved.payg_arrears_lockout_days;
        const lateFeeBps =
          body.late_fee_bps != null
            ? Math.max(0, Math.trunc(Number(body.late_fee_bps)))
            : resolved.payg_late_fee_bps;

        const scheduleDrafts = generatePaygScheduleMinor({
          financed_minor: financedMinor,
          installment_count: count,
          interval_days: intervalDays,
          start_date: startDate,
        });

        const nowIso = new Date().toISOString();
        const planId = nextId('enpayg');
        const accountNo = cleanText(body.account_no, 40) || genCode('PAYG');
        const actor = effectiveActorUid(auth);
        const costMinor = Math.max(0, Math.round(Number(body.cost_minor || 0)));
        const depositMethod = parsePayMethod(body.deposit_method, 'mpesa');

        const journalInput = buildEnergyPaygOriginationJournal({
          journal_id: makeJournalId('ENPAYG'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: startDate,
          plan_id: planId,
          account_no: accountNo,
          principal_minor: principalMinor,
          deposit_minor: depositMinor,
          tax_minor: taxMinor,
          cost_minor: costMinor,
          deposit_method: depositMethod,
          warranty_provision_bps: resolved.warranty_provision_bps,
          created_by: actor,
        });

        let journalId: string | null = null;
        const jStmts: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `j_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          jStmts.push(...posted.statements);
        }

        const tokenCode = financedMinor === 0 ? `PAIDOFF-${accountNo}` : `TOK-${accountNo.slice(-4)}-${count}X`;
        const plan: EnergyPaygPlanRecord = {
          id: planId,
          business_id: businessId,
          branch_id: branchId,
          account_no: accountNo,
          customer_name: customerName,
          customer_phone: cleanText(body.customer_phone, 40),
          equipment_serial: equipmentSerial,
          device_lock_id: cleanText(body.device_lock_id, 80),
          principal_minor: principalMinor,
          deposit_minor: depositMinor,
          tax_minor: taxMinor,
          cost_minor: costMinor,
          financed_minor: financedMinor,
          installment_count: count,
          interval_days: intervalDays,
          installment_amount_minor: scheduleDrafts[0]?.principal_due_minor || 0,
          paid_minor: depositMinor,
          late_fee_accrued_minor: 0,
          balance_minor: financedMinor,
          grace_days: graceDays,
          lockout_days: lockoutDays,
          late_fee_bps: lateFeeBps,
          arrears_days: 0,
          lock_status: financedMinor === 0 ? 'PAID_OFF' : 'UNLOCKED',
          last_token_code: tokenCode,
          start_date: startDate,
          next_due_date: scheduleDrafts[0]?.due_date || null,
          last_arrears_eval_at: nowIso,
          origination_journal_id: journalId,
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const instRecords: EnergyPaygInstallmentRecord[] = scheduleDrafts.map((s) => ({
          id: nextId('enpinst'),
          business_id: businessId,
          branch_id: branchId,
          plan_id: planId,
          installment_seq: s.installment_seq,
          due_date: s.due_date,
          principal_due_minor: s.principal_due_minor,
          late_fee_minor: 0,
          paid_minor: 0,
          status: financedMinor === 0 ? 'PAID' : 'PENDING',
        }));

        const payload = { ok: true, plan, installments: instRecords, journal_id: journalId };
        await runBatches(ctx.env.DB, [
          ...jStmts,
          ctx.env.DB.prepare(
            `INSERT INTO energy_payg_plans (
              id, business_id, branch_id, account_no, customer_name, customer_phone, equipment_serial,
              device_lock_id, principal_minor, deposit_minor, tax_minor, cost_minor, financed_minor,
              installment_count, interval_days, installment_amount_minor, paid_minor, late_fee_accrued_minor,
              balance_minor, grace_days, lockout_days, late_fee_bps, arrears_days, lock_status,
              last_token_code, start_date, next_due_date, last_arrears_eval_at, origination_journal_id,
              notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            plan.id,
            plan.business_id,
            plan.branch_id,
            plan.account_no,
            plan.customer_name,
            plan.customer_phone,
            plan.equipment_serial,
            plan.device_lock_id,
            plan.principal_minor,
            plan.deposit_minor,
            plan.tax_minor,
            plan.cost_minor,
            plan.financed_minor,
            plan.installment_count,
            plan.interval_days,
            plan.installment_amount_minor,
            plan.paid_minor,
            plan.late_fee_accrued_minor,
            plan.balance_minor,
            plan.grace_days,
            plan.lockout_days,
            plan.late_fee_bps,
            plan.arrears_days,
            plan.lock_status,
            plan.last_token_code,
            plan.start_date,
            plan.next_due_date,
            plan.last_arrears_eval_at,
            plan.origination_journal_id,
            plan.notes,
            plan.idempotency_key,
            plan.created_by,
            plan.created_at,
            plan.updated_at
          ),
          ...instRecords.map((i) =>
            ctx.env.DB.prepare(
              `INSERT INTO energy_payg_installments (
                id, business_id, branch_id, plan_id, installment_seq, due_date, principal_due_minor,
                late_fee_minor, paid_minor, status
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              i.id,
              i.business_id,
              i.branch_id,
              i.plan_id,
              i.installment_seq,
              i.due_date,
              i.principal_due_minor,
              i.late_fee_minor,
              i.paid_minor,
              i.status
            )
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_payg_plans',
            planId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 13. Record PAYG Instalment Payment & Unlock Token
    router.post('/api/v2/energy-solar/payg/payments', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const planId = cleanText(body.plan_id, 60);
        const amountMinor = Math.round(Number(body.amount_minor || 0));
        if (!planId || amountMinor <= 0) {
          throw new GuardError(400, 'INVALID_PAYG_PAYMENT', 'Plan ID and positive payment amount are required.');
        }

        const plan = await ctx.env.DB.prepare(
          `SELECT * FROM energy_payg_plans WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(planId, businessId)
          .first<EnergyPaygPlanRecord>();
        if (!plan) {
          throw new GuardError(404, 'PAYG_PLAN_NOT_FOUND', 'PAYG instalment plan not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, plan.branch_id);
        if (requestedBranchId && requestedBranchId !== plan.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'PAYG plan belongs to a different branch.');
        }
        requirePermission(auth, 'ledger.post', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_payg_payments'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const instRes = await ctx.env.DB.prepare(
          `SELECT * FROM energy_payg_installments WHERE plan_id = ? AND business_id = ? AND branch_id = ? ORDER BY installment_seq ASC LIMIT 120`
        )
          .bind(planId, businessId, branchId)
          .all<EnergyPaygInstallmentRecord>();
        if (plan.balance_minor <= 0) {
          throw new GuardError(409, 'PAYG_ALREADY_PAID', 'PAYG plan is already fully settled.');
        }

        const appliedAmount = Math.min(plan.balance_minor, amountMinor);
        const lateFeeCap = Math.max(0, plan.late_fee_accrued_minor);
        // Allocate payment across open installments in sequence
        let remainingToAllocate = appliedAmount;
        let lateFeePortion = 0;
        const instUpdates: D1Statement[] = [];
        const updatedInstallments = (instRes.results || []).map((inst) => {
          const totalDue = inst.principal_due_minor + inst.late_fee_minor;
          const unpaid = Math.max(0, totalDue - inst.paid_minor);
          if (unpaid <= 0 || remainingToAllocate <= 0) {
            return inst;
          }
          const payHere = Math.min(unpaid, remainingToAllocate);
          remainingToAllocate -= payHere;
          const unpaidPrincipal = Math.max(0, inst.principal_due_minor - inst.paid_minor);
          if (payHere > unpaidPrincipal) {
            lateFeePortion += payHere - unpaidPrincipal;
          }
          const nextPaid = inst.paid_minor + payHere;
          const nextStatus: EnergyPaygInstallmentRecord['status'] =
            nextPaid >= totalDue ? 'PAID' : inst.status;
          instUpdates.push(
            ctx.env.DB.prepare(
              `UPDATE energy_payg_installments SET paid_minor = ?, status = ? WHERE id = ? AND business_id = ? AND branch_id = ? AND plan_id = ?`
            ).bind(nextPaid, nextStatus, inst.id, businessId, branchId, planId)
          );
          return { ...inst, paid_minor: nextPaid, status: nextStatus };
        });

        lateFeePortion = Math.min(lateFeeCap, lateFeePortion);
        const principalCollected = Math.max(0, appliedAmount - lateFeePortion);
        const newBalance = Math.max(0, plan.balance_minor - appliedAmount);
        const newLateFeeRemaining = Math.max(0, plan.late_fee_accrued_minor - lateFeePortion);

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const nowIso = new Date().toISOString();
        const paymentDate = cleanText(body.payment_date, 20) || todayIsoDate();
        const actor = effectiveActorUid(auth);
        const payId = nextId('enppay');
        const receiptNo = genCode('PAYG');
        const payMethod = parsePayMethod(body.payment_method, 'mpesa');

        const journalInput = buildEnergyPaygCollectionJournal({
          journal_id: makeJournalId('ENPAY'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: paymentDate,
          payment_id: payId,
          plan_id: plan.id,
          receipt_no: receiptNo,
          account_no: plan.account_no,
          principal_collected_minor: principalCollected,
          late_fee_collected_minor: lateFeePortion,
          payment_method: payMethod,
          created_by: actor,
        });

        let journalId: string | null = null;
        const jStmts: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `j_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          jStmts.push(...posted.statements);
        }

        const evalRes = evaluatePaygArrears({
          plans: [
            {
              ...plan,
              balance_minor: newBalance,
              late_fee_accrued_minor: newLateFeeRemaining,
            },
          ],
          installments: updatedInstallments,
          asOfDate: paymentDate,
        });
        const evalPatch = evalRes.plan_patches[0];
        const nextLockStatus =
          newBalance === 0
            ? 'PAID_OFF'
            : evalPatch
              ? evalPatch.lock_status
              : 'UNLOCKED';
        const nextArrearsDays = newBalance === 0 ? 0 : (evalPatch ? evalPatch.arrears_days : 0);
        const nextDue =
          updatedInstallments.find((i) => i.status !== 'PAID')?.due_date || null;
        const tokenCode =
          newBalance === 0
            ? `PAIDOFF-${plan.account_no}`
            : nextLockStatus === 'LOCKED'
              ? 'LOCKED-ARREARS'
              : `TOK-${plan.account_no.slice(-4)}-${Math.floor(1000 + Math.random() * 9000)}`;

        const payment: EnergyPaygPaymentRecord = {
          id: payId,
          business_id: businessId,
          branch_id: branchId,
          receipt_no: receiptNo,
          plan_id: plan.id,
          payment_date: paymentDate,
          amount_minor: appliedAmount,
          late_fee_portion_minor: lateFeePortion,
          payment_method: payMethod,
          payment_reference: cleanText(body.payment_reference, 80),
          generated_token_code: tokenCode,
          journal_id: journalId,
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
        };

        const payload = {
          ok: true,
          payment,
          new_balance_minor: newBalance,
          lock_status: nextLockStatus,
          generated_token_code: tokenCode,
          journal_id: journalId,
        };

        await runBatches(ctx.env.DB, [
          ...jStmts,
          ...instUpdates,
          ctx.env.DB.prepare(
            `INSERT INTO energy_payg_payments (
              id, business_id, branch_id, receipt_no, plan_id, payment_date, amount_minor,
              late_fee_portion_minor, payment_method, payment_reference, generated_token_code,
              journal_id, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            payment.id,
            payment.business_id,
            payment.branch_id,
            payment.receipt_no,
            payment.plan_id,
            payment.payment_date,
            payment.amount_minor,
            payment.late_fee_portion_minor,
            payment.payment_method,
            payment.payment_reference,
            payment.generated_token_code,
            payment.journal_id,
            payment.notes,
            payment.idempotency_key,
            payment.created_by,
            payment.created_at
          ),
          ctx.env.DB.prepare(
            `UPDATE energy_payg_plans
             SET paid_minor = paid_minor + ?,
                 late_fee_accrued_minor = ?,
                 balance_minor = ?,
                 arrears_days = ?,
                 lock_status = ?,
                 last_token_code = ?,
                 next_due_date = ?,
                 last_arrears_eval_at = ?,
                 updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(
            appliedAmount,
            newLateFeeRemaining,
            newBalance,
            nextArrearsDays,
            nextLockStatus,
            tokenCode,
            nextDue,
            nowIso,
            nowIso,
            plan.id,
            businessId,
            branchId
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_payg_payments',
            payId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 14. Automatic PAYG Arrears & Lockout Evaluator (bounded batch per business)
    router.post('/api/v2/energy-solar/payg/evaluate-arrears', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        if (resolveConsolidatedOrBranchScope(auth, null) !== '__consolidated__') {
          throw new GuardError(403, 'CONSOLIDATED_ACCESS_REQUIRED', 'PAYG arrears evaluation requires consolidated business access.');
        }
        requirePermission(auth, 'inventory.adjust');
        const body = await readJsonBody(ctx.request);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `consolidated:payg-arrears:${requestIdempotencyKey}`;
        const businessId = resolveBusinessId(auth, body.business_id);
        const asOfDate = cleanText(body.as_of_date, 20) || todayIsoDate();

        const replay = await checkEnergySolarConsolidatedReplay(
          ctx.env.DB, businessId, requestIdempotencyKey, 'energy_payg_plans', `eval_${asOfDate}`
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);
        const [plansRes, instRes] = await Promise.all([
          ctx.env.DB.prepare(
            `SELECT * FROM energy_payg_plans
             WHERE business_id = ? AND balance_minor > 0
             ORDER BY next_due_date ASC
             LIMIT 200`
          )
            .bind(businessId)
            .all<EnergyPaygPlanRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM energy_payg_installments
             WHERE business_id = ? AND status != 'PAID'
             ORDER BY due_date ASC
             LIMIT 800`
          )
            .bind(businessId)
            .all<EnergyPaygInstallmentRecord>(),
        ]);

        const evalRes = evaluatePaygArrears({
          plans: plansRes.results || [],
          installments: instRes.results || [],
          asOfDate,
        });

        const nowIso = new Date().toISOString();
        const stmts: D1Statement[] = [];
        const installmentBranchById = new Map(
          (instRes.results || []).map((row) => [row.id, row.branch_id] as const)
        );
        const planBranchById = new Map(
          (plansRes.results || []).map((row) => [row.id, row.branch_id] as const)
        );
        for (const instPatch of evalRes.installment_patches) {
          const installmentBranchId = installmentBranchById.get(instPatch.installment_id);
          if (!installmentBranchId) continue;
          stmts.push(
            ctx.env.DB.prepare(
              `UPDATE energy_payg_installments
               SET status = ?, late_fee_minor = ?
               WHERE id = ? AND business_id = ? AND branch_id = ?`
            ).bind(instPatch.status, instPatch.late_fee_minor, instPatch.installment_id, businessId, installmentBranchId)
          );
        }
        for (const patch of evalRes.plan_patches) {
          const planBranchId = planBranchById.get(patch.plan_id);
          if (!planBranchId) continue;
          stmts.push(
            ctx.env.DB.prepare(
              `UPDATE energy_payg_plans
               SET arrears_days = ?,
                   lock_status = ?,
                   late_fee_accrued_minor = ?,
                   balance_minor = ?,
                   next_due_date = ?,
                   last_token_code = ?,
                   last_arrears_eval_at = ?,
                   updated_at = ?
               WHERE id = ? AND business_id = ? AND branch_id = ?`
            ).bind(
              patch.arrears_days,
              patch.lock_status,
              patch.new_late_fee_accrued_minor,
              patch.new_balance_minor,
              patch.next_due_date,
              patch.last_token_code,
              nowIso,
              nowIso,
              patch.plan_id,
              businessId,
              planBranchId
            )
          );
        }

        const payload = {
          ok: true,
          as_of_date: asOfDate,
          evaluated_plans_count: (plansRes.results || []).length,
          updated_plans_count: evalRes.plan_patches.length,
          newly_locked_count: evalRes.newly_locked_count,
          warning_count: evalRes.warning_count,
          late_fee_total_minor: evalRes.late_fee_total_minor,
        };
        stmts.push(
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_payg_plans',
            `eval_${asOfDate}`,
            payload,
            nowIso
          )
        );

        await runBatches(ctx.env.DB, stmts);
        return jsonResponse(payload, 200);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 15. Upsert LPG Cylinder Catalogue & Deposit Terms
    router.post('/api/v2/energy-solar/lpg/cylinders', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_lpg_cylinders'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const brandName = cleanText(body.brand_name, 100);
        if (!brandName) {
          throw new GuardError(400, 'MISSING_LPG_BRAND', 'LPG cylinder brand is required.');
        }

        const sizeRaw = String(body.size_kg || '13KG').toUpperCase() as LpgSizeKg;
        const sizeKg = VALID_LPG_SIZES.has(sizeRaw) ? sizeRaw : '13KG';
        const valveRaw = String(body.valve_type || 'STANDARD').toUpperCase() as LpgValveType;
        const valveType = VALID_LPG_VALVES.has(valveRaw) ? valveRaw : 'STANDARD';

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const policies = await loadEnergyPolicyRules(ctx.env.DB, businessId);
        const resolved = resolveEffectiveEnergyPolicy(policies, businessId, branchId);
        const policyDepositFallback =
          sizeKg === '6KG'
            ? resolved.lpg_default_6kg_deposit_minor
            : sizeKg === '13KG'
              ? resolved.lpg_default_13kg_deposit_minor
              : sizeKg === '50KG'
                ? resolved.lpg_default_50kg_deposit_minor
                : 0;

        const nowIso = new Date().toISOString();
        const cylId = nextId('enlpg');
        const fullQty = Math.max(0, Math.trunc(Number(body.full_qty || 0)));
        const emptyQty = Math.max(0, Math.trunc(Number(body.empty_qty || 0)));
        const defectiveQty = Math.max(0, Math.trunc(Number(body.defective_qty || 0)));
        const depositPerCyl =
          body.deposit_per_cylinder_minor != null
            ? Math.max(0, Math.round(Number(body.deposit_per_cylinder_minor)))
            : policyDepositFallback;
        const refillPrice = Math.max(0, Math.round(Number(body.refill_price_minor || 0)));
        const refillCost = Math.max(0, Math.round(Number(body.refill_cost_minor || 0)));
        const kebsCert = cleanText(body.kebs_cert_ref, 80) || 'NEEDS_VERIFICATION';
        const verStatus: EnergyPolicyVerificationStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_lpg_cylinders (
              id, business_id, branch_id, brand_name, size_kg, valve_type,
              full_qty, empty_qty, defective_qty, deposit_per_cylinder_minor,
              refill_price_minor, refill_cost_minor, issued_customer_deposits_qty,
              total_deposit_liability_minor, kebs_cert_ref, verification_status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, brand_name, size_kg) DO UPDATE SET
              valve_type = excluded.valve_type,
              full_qty = excluded.full_qty,
              empty_qty = excluded.empty_qty,
              defective_qty = excluded.defective_qty,
              deposit_per_cylinder_minor = excluded.deposit_per_cylinder_minor,
              refill_price_minor = excluded.refill_price_minor,
              refill_cost_minor = excluded.refill_cost_minor,
              kebs_cert_ref = excluded.kebs_cert_ref,
              verification_status = excluded.verification_status,
              updated_at = excluded.updated_at`
          ).bind(
            cylId,
            businessId,
            branchId,
            brandName,
            sizeKg,
            valveType,
            fullQty,
            emptyQty,
            defectiveQty,
            depositPerCyl,
            refillPrice,
            refillCost,
            kebsCert,
            verStatus,
            nowIso,
            nowIso
          ),
        ]);

        const saved = await ctx.env.DB.prepare(
          `SELECT * FROM energy_lpg_cylinders WHERE business_id = ? AND branch_id = ? AND brand_name = ? AND size_kg = ? LIMIT 1`
        )
          .bind(businessId, branchId, brandName, sizeKg)
          .first<EnergyLpgCylinderRecord>();

        const payload = { ok: true, cylinder: saved };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_lpg_cylinders',
            saved?.id || cylId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 16. LPG Cylinder Deposit / Swap Refill / Refund Transaction (posts to 2310 Deposit Liability)
    router.post('/api/v2/energy-solar/lpg/transactions', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const cylinderId = cleanText(body.cylinder_id, 60);
        const txTypeRaw = String(body.tx_type || 'SWAP_REFILL').toUpperCase() as LpgTransactionType;
        const txType = VALID_LPG_TX.has(txTypeRaw) ? txTypeRaw : 'SWAP_REFILL';
        const qty = Math.max(1, Math.trunc(Number(body.qty || 1)));
        if (!cylinderId) {
          throw new GuardError(400, 'MISSING_CYLINDER', 'LPG cylinder SKU is required.');
        }

        const cyl = await ctx.env.DB.prepare(
          `SELECT * FROM energy_lpg_cylinders WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(cylinderId, businessId)
          .first<EnergyLpgCylinderRecord>();
        if (!cyl) {
          throw new GuardError(404, 'CYLINDER_NOT_FOUND', 'LPG cylinder record not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, cyl.branch_id);
        if (requestedBranchId && requestedBranchId !== cyl.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'LPG cylinder belongs to a different branch.');
        }
        requirePermission(auth, 'ledger.post', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_lpg_transactions'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const policies = await loadEnergyPolicyRules(ctx.env.DB, businessId);
        const resolved = resolveEffectiveEnergyPolicy(policies, businessId, branchId);

        const unitDepositMinor =
          body.unit_deposit_minor != null
            ? Math.max(0, Math.round(Number(body.unit_deposit_minor)))
            : cyl.deposit_per_cylinder_minor;
        const payMethod = parsePayMethod(body.payment_method, 'mpesa');
        const includeGasOnIssue = body.include_gas !== false;
        const lpgVatBps = body.apply_vat === false ? 0 : resolved.energy_lpg_vat_rate_bps;

        let fullDelta = 0;
        let emptyDelta = 0;
        let issuedDepQtyDelta = 0;
        let depositDeltaMinor = 0;
        let gasRevenueMinor = 0;
        let taxMinor = 0;
        let cogsMinor = 0;
        let totalCashMinor = 0;

        if (txType === 'ISSUE_DEPOSIT') {
          if (cyl.full_qty < qty) {
            throw new GuardError(409, 'INSUFFICIENT_FULL_CYLINDERS', 'Not enough full LPG cylinders in stock.');
          }
          fullDelta = -qty;
          issuedDepQtyDelta = qty;
          depositDeltaMinor = qty * unitDepositMinor;
          if (includeGasOnIssue) {
            gasRevenueMinor = qty * cyl.refill_price_minor;
            taxMinor = Math.round((gasRevenueMinor * lpgVatBps) / 10000);
            cogsMinor = qty * cyl.refill_cost_minor;
          }
          totalCashMinor = depositDeltaMinor + gasRevenueMinor + taxMinor;
        } else if (txType === 'SWAP_REFILL') {
          if (cyl.full_qty < qty) {
            throw new GuardError(409, 'INSUFFICIENT_FULL_CYLINDERS', 'Not enough full LPG cylinders for swap.');
          }
          fullDelta = -qty;
          emptyDelta = qty;
          gasRevenueMinor = qty * cyl.refill_price_minor;
          taxMinor = Math.round((gasRevenueMinor * lpgVatBps) / 10000);
          cogsMinor = qty * cyl.refill_cost_minor;
          totalCashMinor = gasRevenueMinor + taxMinor;
        } else if (txType === 'RETURN_REFUND') {
          const refundAmt = qty * unitDepositMinor;
          if (cyl.issued_customer_deposits_qty < qty || cyl.total_deposit_liability_minor < refundAmt) {
            throw new GuardError(
              409,
              'EXCESS_DEPOSIT_REFUND',
              'Refund quantity exceeds outstanding customer cylinder deposits held.'
            );
          }
          emptyDelta = qty;
          issuedDepQtyDelta = -qty;
          depositDeltaMinor = -refundAmt;
          totalCashMinor = -refundAmt;
        } else if (txType === 'RESTOCK_FULL') {
          fullDelta = qty;
          emptyDelta = -Math.min(cyl.empty_qty, qty);
          cogsMinor = qty * cyl.refill_cost_minor;
          totalCashMinor = -cogsMinor;
        }

        const nowIso = new Date().toISOString();
        const txDate = cleanText(body.tx_date, 20) || todayIsoDate();
        const actor = effectiveActorUid(auth);
        const txId = nextId('enlpgtx');
        const txNo = genCode('LPG');

        const journalInput = buildEnergyLpgTransactionJournal({
          journal_id: makeJournalId('ENLPG'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: txDate,
          tx_id: txId,
          tx_no: txNo,
          tx_type: txType,
          cylinder_label: `${cyl.brand_name} ${cyl.size_kg}`,
          deposit_amount_minor: Math.abs(depositDeltaMinor),
          gas_revenue_minor: gasRevenueMinor,
          tax_minor: taxMinor,
          cogs_minor: cogsMinor,
          payment_method: payMethod,
          created_by: actor,
        });

        let journalId: string | null = null;
        const jStmts: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `j_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          jStmts.push(...posted.statements);
        }

        const txRecord: EnergyLpgTransactionRecord = {
          id: txId,
          business_id: businessId,
          branch_id: branchId,
          tx_no: txNo,
          cylinder_id: cyl.id,
          tx_type: txType,
          customer_name: cleanText(body.customer_name, 140),
          customer_phone: cleanText(body.customer_phone, 40),
          qty,
          unit_deposit_minor: unitDepositMinor,
          deposit_delta_minor: depositDeltaMinor,
          gas_revenue_minor: gasRevenueMinor,
          tax_minor: taxMinor,
          total_cash_minor: totalCashMinor,
          payment_method: payMethod,
          journal_id: journalId,
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
        };

        const nextFullQty = Math.max(0, cyl.full_qty + fullDelta);
        const nextEmptyQty = Math.max(0, cyl.empty_qty + emptyDelta);
        const nextIssuedQty = Math.max(0, cyl.issued_customer_deposits_qty + issuedDepQtyDelta);
        const nextDepositLiability = Math.max(0, cyl.total_deposit_liability_minor + depositDeltaMinor);

        const payload = {
          ok: true,
          transaction: txRecord,
          new_deposit_liability_minor: nextDepositLiability,
          journal_id: journalId,
        };

        await runBatches(ctx.env.DB, [
          ...jStmts,
          ctx.env.DB.prepare(
            `INSERT INTO energy_lpg_transactions (
              id, business_id, branch_id, tx_no, cylinder_id, tx_type, customer_name, customer_phone,
              qty, unit_deposit_minor, deposit_delta_minor, gas_revenue_minor, tax_minor,
              total_cash_minor, payment_method, journal_id, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            txRecord.id,
            txRecord.business_id,
            txRecord.branch_id,
            txRecord.tx_no,
            txRecord.cylinder_id,
            txRecord.tx_type,
            txRecord.customer_name,
            txRecord.customer_phone,
            txRecord.qty,
            txRecord.unit_deposit_minor,
            txRecord.deposit_delta_minor,
            txRecord.gas_revenue_minor,
            txRecord.tax_minor,
            txRecord.total_cash_minor,
            txRecord.payment_method,
            txRecord.journal_id,
            txRecord.notes,
            txRecord.idempotency_key,
            txRecord.created_by,
            txRecord.created_at
          ),
          ctx.env.DB.prepare(
            `UPDATE energy_lpg_cylinders
             SET full_qty = ?,
                 empty_qty = ?,
                 issued_customer_deposits_qty = ?,
                 total_deposit_liability_minor = ?,
                 updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(
            nextFullQty,
            nextEmptyQty,
            nextIssuedQty,
            nextDepositLiability,
            nowIso,
            cyl.id,
            businessId,
            branchId
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_lpg_transactions',
            txId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 17. Register / Update Fuel Pump Dispenser Nozzle
    router.post('/api/v2/energy-solar/fuel/pumps', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_fuel_pumps'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const pumpCode = cleanText(body.pump_code, 40);
        const nozzleCode = cleanText(body.nozzle_code, 40) || 'N1';
        if (!pumpCode) {
          throw new GuardError(400, 'MISSING_PUMP_CODE', 'Pump code is required.');
        }

        const gradeRaw = String(body.fuel_grade || 'PMS').toUpperCase() as FuelGrade;
        const fuelGrade = VALID_FUEL_GRADES.has(gradeRaw) ? gradeRaw : 'PMS';
        const nowIso = new Date().toISOString();
        const pumpId = nextId('enpmp');
        const meterMl = Math.max(0, Math.round(Number(body.current_meter_litres || 0) * 1000));
        const unitPriceMinor = Math.max(0, Math.round(Number(body.unit_price_minor || 0)));
        const costPriceMinor = Math.max(0, Math.round(Number(body.cost_price_minor || 0)));
        const calCert = cleanText(body.epra_calibration_cert, 80) || 'NEEDS_VERIFICATION';
        const verStatus: EnergyPolicyVerificationStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_fuel_pumps (
              id, business_id, branch_id, pump_code, nozzle_code, fuel_grade, tank_name,
              current_meter_ml, unit_price_minor, cost_price_minor, epra_calibration_cert,
              verification_status, active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            ON CONFLICT(business_id, branch_id, pump_code, nozzle_code) DO UPDATE SET
              fuel_grade = excluded.fuel_grade,
              tank_name = excluded.tank_name,
              unit_price_minor = excluded.unit_price_minor,
              cost_price_minor = excluded.cost_price_minor,
              epra_calibration_cert = excluded.epra_calibration_cert,
              verification_status = excluded.verification_status,
              updated_at = excluded.updated_at`
          ).bind(
            pumpId,
            businessId,
            branchId,
            pumpCode.toUpperCase(),
            nozzleCode.toUpperCase(),
            fuelGrade,
            cleanText(body.tank_name, 80) || 'Tank 1',
            meterMl,
            unitPriceMinor,
            costPriceMinor,
            calCert,
            verStatus,
            nowIso,
            nowIso
          ),
        ]);

        const saved = await ctx.env.DB.prepare(
          `SELECT * FROM energy_fuel_pumps WHERE business_id = ? AND branch_id = ? AND pump_code = ? AND nozzle_code = ? LIMIT 1`
        )
          .bind(businessId, branchId, pumpCode.toUpperCase(), nozzleCode.toUpperCase())
          .first<EnergyFuelPumpRecord>();

        const payload = { ok: true, pump: saved };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_fuel_pumps',
            saved?.id || pumpId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 18. Fuel Pump & Meter Shift Reconciliation (posts balanced journal + pump variance)
    router.post('/api/v2/energy-solar/fuel/reconcile', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const pumpId = cleanText(body.pump_id, 60);
        const attendantName = cleanText(body.attendant_name, 120);
        if (!pumpId || !attendantName) {
          throw new GuardError(400, 'MISSING_RECON_FIELDS', 'Pump nozzle and attendant name are required.');
        }

        const pump = await ctx.env.DB.prepare(
          `SELECT * FROM energy_fuel_pumps WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(pumpId, businessId)
          .first<EnergyFuelPumpRecord>();
        if (!pump) {
          throw new GuardError(404, 'PUMP_NOT_FOUND', 'Fuel pump nozzle not found.');
        }
        const requestedBranchId = cleanText(body.branch_id, 64);
        const branchId = resolveBranchId(auth, pump.branch_id);
        if (requestedBranchId && requestedBranchId !== pump.branch_id) {
          throw new GuardError(403, 'FORBIDDEN', 'Fuel pump belongs to a different branch.');
        }
        requirePermission(auth, 'ledger.post', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_fuel_shift_reconciliations'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureEnergyCoaAndPolicySeeds(ctx.env.DB, businessId);
        const policies = await loadEnergyPolicyRules(ctx.env.DB, businessId);
        const shiftDate = cleanText(body.shift_date, 20) || todayIsoDate();
        const resolved = resolveEffectiveEnergyPolicy(policies, businessId, branchId, shiftDate);

        const openingMl =
          body.opening_meter_litres != null
            ? Math.max(0, Math.round(Number(body.opening_meter_litres) * 1000))
            : pump.current_meter_ml;
        const closingMl = Math.max(0, Math.round(Number(body.closing_meter_litres || 0) * 1000));
        const testMl = Math.max(0, Math.round(Number(body.test_return_litres || 0) * 1000));
        const unitPriceMinor =
          body.unit_price_minor != null
            ? Math.max(0, Math.round(Number(body.unit_price_minor)))
            : pump.unit_price_minor;
        const costPriceMinor =
          body.cost_price_minor != null
            ? Math.max(0, Math.round(Number(body.cost_price_minor)))
            : pump.cost_price_minor;

        const cashMinor = Math.max(0, Math.round(Number(body.cash_collected_minor || 0)));
        const mpesaMinor = Math.max(0, Math.round(Number(body.mpesa_collected_minor || 0)));
        const cardMinor = Math.max(0, Math.round(Number(body.card_collected_minor || 0)));
        const creditMinor = Math.max(0, Math.round(Number(body.credit_collected_minor || 0)));

        const computed = computeFuelShiftReconciliation({
          opening_meter_ml: openingMl,
          closing_meter_ml: closingMl,
          test_return_ml: testMl,
          unit_price_minor: unitPriceMinor,
          cost_price_minor: costPriceMinor,
          fuel_vat_rate_bps:
            body.apply_vat === false ? 0 : resolved.energy_fuel_vat_rate_bps,
          tolerance_bps: resolved.fuel_pump_variance_tolerance_bps,
          cash_collected_minor: cashMinor,
          mpesa_collected_minor: mpesaMinor,
          card_collected_minor: cardMinor,
          credit_collected_minor: creditMinor,
        });

        const nowIso = new Date().toISOString();
        const shiftId = nextId('enfs');
        const shiftNo = cleanText(body.shift_no, 40) || genCode('FSH');
        const actor = effectiveActorUid(auth);

        const journalInput = buildEnergyFuelShiftJournal({
          journal_id: makeJournalId('ENFUEL'),
          business_id: businessId,
          branch_id: branchId,
          entry_date: shiftDate,
          shift_id: shiftId,
          shift_no: shiftNo,
          pump_label: `${pump.pump_code}/${pump.nozzle_code} (${pump.fuel_grade})`,
          cash_collected_minor: cashMinor,
          mpesa_collected_minor: mpesaMinor,
          card_collected_minor: cardMinor,
          credit_collected_minor: creditMinor,
          expected_net_minor: computed.expected_net_minor,
          tax_minor: computed.tax_minor,
          expected_cogs_minor: computed.expected_cogs_minor,
          variance_minor: computed.variance_minor,
          created_by: actor,
        });

        let journalId: string | null = null;
        const jStmts: D1Statement[] = [];
        if (journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            ctx.env.DB,
            businessId,
            journalInput,
            `j_${idempotencyKey}`
          );
          journalId = posted.journal_id;
          jStmts.push(...posted.statements);
        }

        const recon: EnergyFuelShiftReconRecord = {
          id: shiftId,
          business_id: businessId,
          branch_id: branchId,
          shift_no: shiftNo,
          pump_id: pump.id,
          shift_date: shiftDate,
          attendant_name: attendantName,
          opening_meter_ml: openingMl,
          closing_meter_ml: closingMl,
          test_return_ml: testMl,
          metered_ml: computed.metered_ml,
          unit_price_minor: unitPriceMinor,
          cost_price_minor: costPriceMinor,
          expected_gross_minor: computed.expected_gross_minor,
          tax_minor: computed.tax_minor,
          expected_net_minor: computed.expected_net_minor,
          expected_cogs_minor: computed.expected_cogs_minor,
          cash_collected_minor: cashMinor,
          mpesa_collected_minor: mpesaMinor,
          card_collected_minor: cardMinor,
          credit_collected_minor: creditMinor,
          collected_total_minor: computed.collected_total_minor,
          variance_minor: computed.variance_minor,
          variance_status: computed.variance_status,
          journal_id: journalId,
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
        };

        const payload = { ok: true, reconciliation: recon, journal_id: journalId };
        await runBatches(ctx.env.DB, [
          ...jStmts,
          ctx.env.DB.prepare(
            `INSERT INTO energy_fuel_shift_reconciliations (
              id, business_id, branch_id, shift_no, pump_id, shift_date, attendant_name,
              opening_meter_ml, closing_meter_ml, test_return_ml, metered_ml, unit_price_minor,
              cost_price_minor, expected_gross_minor, tax_minor, expected_net_minor, expected_cogs_minor,
              cash_collected_minor, mpesa_collected_minor, card_collected_minor, credit_collected_minor,
              collected_total_minor, variance_minor, variance_status, journal_id, notes,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            recon.id,
            recon.business_id,
            recon.branch_id,
            recon.shift_no,
            recon.pump_id,
            recon.shift_date,
            recon.attendant_name,
            recon.opening_meter_ml,
            recon.closing_meter_ml,
            recon.test_return_ml,
            recon.metered_ml,
            recon.unit_price_minor,
            recon.cost_price_minor,
            recon.expected_gross_minor,
            recon.tax_minor,
            recon.expected_net_minor,
            recon.expected_cogs_minor,
            recon.cash_collected_minor,
            recon.mpesa_collected_minor,
            recon.card_collected_minor,
            recon.credit_collected_minor,
            recon.collected_total_minor,
            recon.variance_minor,
            recon.variance_status,
            recon.journal_id,
            recon.notes,
            recon.idempotency_key,
            recon.created_by,
            recon.created_at
          ),
          ctx.env.DB.prepare(
            `UPDATE energy_fuel_pumps SET current_meter_ml = ?, updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(closingMl, nowIso, pump.id, businessId, branchId),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_fuel_shift_reconciliations',
            shiftId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 19. Save Client-Computed LCOE / Payback / ROI Scenario (0 heavy math in Worker)
    router.post('/api/v2/energy-solar/lcoe-scenarios', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'reports.view', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_lcoe_scenarios'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const name = cleanText(body.scenario_name, 120);
        if (!name) {
          throw new GuardError(400, 'MISSING_SCENARIO_NAME', 'Scenario name is required.');
        }

        const nowIso = new Date().toISOString();
        const actor = effectiveActorUid(auth);
        const scenario: EnergyLcoeScenarioRecord = {
          id: nextId('enlcoe'),
          business_id: businessId,
          branch_id: branchId,
          scenario_name: name,
          system_kwp_x100: Math.max(1, Math.round(Number(body.system_kwp_x100 || 500))),
          capex_minor: Math.max(0, Math.round(Number(body.capex_minor || 0))),
          annual_opex_minor: Math.max(0, Math.round(Number(body.annual_opex_minor || 0))),
          replacement_minor: Math.max(0, Math.round(Number(body.replacement_minor || 0))),
          replacement_year: Math.max(1, Math.min(50, Math.trunc(Number(body.replacement_year || 10)))),
          annual_yield_kwh: Math.max(1, Math.round(Number(body.annual_yield_kwh || 7500))),
          degradation_bps: Math.max(0, Math.min(5000, Math.round(Number(body.degradation_bps || 50)))),
          discount_rate_bps: Math.max(0, Math.min(5000, Math.round(Number(body.discount_rate_bps || 1000)))),
          project_life_years: Math.max(1, Math.min(50, Math.trunc(Number(body.project_life_years || 25)))),
          grid_tariff_minor_per_kwh: Math.max(0, Math.round(Number(body.grid_tariff_minor_per_kwh || 2600))),
          grid_escalation_bps: Math.max(0, Math.min(5000, Math.round(Number(body.grid_escalation_bps || 300)))),
          computed_payback_years_x100: Math.round(Number(body.computed_payback_years_x100 || 0)),
          computed_roi_pct_bps: Math.round(Number(body.computed_roi_pct_bps || 0)),
          computed_lcoe_minor_per_kwh: Math.round(Number(body.computed_lcoe_minor_per_kwh || 0)),
          computed_npv_minor: Math.round(Number(body.computed_npv_minor || 0)),
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, scenario };
        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_lcoe_scenarios (
              id, business_id, branch_id, scenario_name, system_kwp_x100, capex_minor,
              annual_opex_minor, replacement_minor, replacement_year, annual_yield_kwh,
              degradation_bps, discount_rate_bps, project_life_years, grid_tariff_minor_per_kwh,
              grid_escalation_bps, computed_payback_years_x100, computed_roi_pct_bps,
              computed_lcoe_minor_per_kwh, computed_npv_minor, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            scenario.id,
            scenario.business_id,
            scenario.branch_id,
            scenario.scenario_name,
            scenario.system_kwp_x100,
            scenario.capex_minor,
            scenario.annual_opex_minor,
            scenario.replacement_minor,
            scenario.replacement_year,
            scenario.annual_yield_kwh,
            scenario.degradation_bps,
            scenario.discount_rate_bps,
            scenario.project_life_years,
            scenario.grid_tariff_minor_per_kwh,
            scenario.grid_escalation_bps,
            scenario.computed_payback_years_x100,
            scenario.computed_roi_pct_bps,
            scenario.computed_lcoe_minor_per_kwh,
            scenario.computed_npv_minor,
            scenario.notes,
            scenario.idempotency_key,
            scenario.created_by,
            scenario.created_at,
            scenario.updated_at
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_lcoe_scenarios',
            scenario.id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 20. Register / Update Regulator Licence (EPRA / KEBS / NEMA / KRA — defaults NEEDS_VERIFICATION)
    router.post('/api/v2/energy-solar/licences', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'branches.manage', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_regulator_licences'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const holderName = cleanText(body.holder_name, 140);
        if (!holderName) {
          throw new GuardError(400, 'MISSING_HOLDER', 'Licence holder name is required.');
        }
        const authRaw = String(body.authority || 'EPRA').toUpperCase() as EnergyRegulatorAuthority;
        const catRaw = String(body.licence_category || 'SOLAR_T2').toUpperCase() as EnergyLicenceCategory;
        const nowIso = new Date().toISOString();
        const actor = effectiveActorUid(auth);

        const licence: EnergyRegulatorLicenceRecord = {
          id: nextId('enlic'),
          business_id: businessId,
          branch_id: branchId,
          authority: VALID_AUTHORITIES.has(authRaw) ? authRaw : 'OTHER',
          licence_category: VALID_LICENCE_CATS.has(catRaw) ? catRaw : 'OTHER',
          licence_number: cleanText(body.licence_number, 80) || 'NEEDS_VERIFICATION',
          holder_name: holderName,
          issued_date: cleanText(body.issued_date, 20),
          expiry_date: cleanText(body.expiry_date, 20),
          verification_status:
            body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, licence };
        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_regulator_licences (
              id, business_id, branch_id, authority, licence_category, licence_number, holder_name,
              issued_date, expiry_date, verification_status, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            licence.id,
            licence.business_id,
            licence.branch_id,
            licence.authority,
            licence.licence_category,
            licence.licence_number,
            licence.holder_name,
            licence.issued_date,
            licence.expiry_date,
            licence.verification_status,
            licence.notes,
            licence.idempotency_key,
            licence.created_by,
            licence.created_at,
            licence.updated_at
          ),
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_regulator_licences',
            licence.id,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // 21. Upsert Effective-Dated Policy Rule
    router.post('/api/v2/energy-solar/policies', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'branches.manage', branchId);
        const requestIdempotencyKey = requireIdempotencyKey(ctx.request, body);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

        const replay = await checkEnergySolarBranchReplay(
          ctx.env.DB, businessId, branchId, requestIdempotencyKey, 'energy_policy_rules'
        );
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const ruleKey = String(body.rule_key || '').trim().toUpperCase() as EnergyPolicyRuleKey;
        if (!VALID_POLICY_KEYS.has(ruleKey)) {
          throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported Energy policy rule key.');
        }

        const nowIso = new Date().toISOString();
        const effectiveFrom = cleanText(body.effective_from, 20) || todayIsoDate();
        const effectiveTo = cleanText(body.effective_to, 20);
        const valueInt = Math.trunc(Number(body.value_int || 0));
        const textValue = cleanText(body.text_value, 40);
        const verStatus: EnergyPolicyVerificationStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
        const actor = effectiveActorUid(auth);
        const id = nextId('enpol');

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO energy_policy_rules (
              id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to,
              verification_status, active, notes, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
              value_int = excluded.value_int,
              text_value = excluded.text_value,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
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
            verStatus,
            cleanText(body.notes, 240),
            actor,
            nowIso,
            nowIso
          ),
        ]);

        const savedRule = await ctx.env.DB.prepare(
          'SELECT id FROM energy_policy_rules WHERE business_id = ? AND branch_id = ? AND rule_key = ? AND effective_from = ? LIMIT 1'
        ).bind(businessId, branchId, ruleKey, effectiveFrom).first<{ id: string }>();
        const persistedRuleId = savedRule?.id || id;
        const allPolicies = await loadEnergyPolicyRules(ctx.env.DB, businessId);
        const policies = allPolicies.filter(
          (rule) => rule.branch_id === branchId || rule.branch_id === 'main' || rule.branch_id === '*'
        );
        const resolved = resolveEffectiveEnergyPolicy(policies, businessId, branchId);
        const payload = { ok: true, branch_id: branchId, rule_id: persistedRuleId, resolved_policy: resolved, policies };

        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            idempotencyKey,
            'energy_policy_rules',
            persistedRuleId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 200);
      } catch (err) {
        handleDomainError(err);
      }
    });
  },
};
